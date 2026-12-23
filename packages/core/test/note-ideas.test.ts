import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { Store, CURRENT_SCHEMA_VERSION } from '../src/store.js';

/**
 * 灵感记录（schema 44）：与笔记同表，kind='idea' + 处理状态 + 关联项目。
 *
 * 处理状态：inbox（收件箱）/ developing（打磨中）/ adopted（已立项）/ shelved（搁置）。
 * 灵感可关联到「项目」（论文/课题），关联即视为已立项；取消关联回到打磨中。
 */
const root = mkdtempSync(path.join(tmpdir(), 'studianda-note-ideas-'));
let sequence = 0;
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function freshDir(name: string): string {
  sequence += 1;
  return path.join(root, `${name}-${sequence}`);
}

function readVersion(dir: string): string {
  const db = new DatabaseSync(path.join(dir, 'reader.sqlite3'));
  try {
    const row = db
      .prepare("SELECT value FROM schema_meta WHERE key = 'schema_version'")
      .get() as { value?: string } | undefined;
    return String(row?.value ?? '');
  } finally {
    db.close();
  }
}

describe('灵感：存储与处理状态', () => {
  it('新灵感默认进收件箱；独立笔记列表不混入；四态计数', () => {
    const store = new Store(freshDir('inbox'));
    try {
      const idea = store.createNote({ documentId: '', page: 0, content: '一个想法', kind: 'idea' });
      expect(idea.kind).toBe('idea');
      expect(idea.ideaStatus).toBe('inbox');
      expect(idea.projectId).toBeUndefined();

      expect(store.listStandaloneNotes()).toHaveLength(0);
      const inbox = store.listIdeas('inbox');
      expect(inbox.items.map((note) => note.id)).toEqual([idea.id]);
      expect(inbox.counts).toEqual({ inbox: 1, developing: 0, adopted: 0, shelved: 0 });

      const note = store.createNote({ documentId: '', page: 0, content: '普通笔记' });
      expect(note.kind).toBe('note');
      expect(note.ideaStatus).toBeUndefined();
      expect(store.listStandaloneNotes().map((item) => item.id)).toEqual([note.id]);
    } finally {
      store.close();
    }
  });

  it('文档内灵感带页码与文献标题；仍出现在该文献的笔记面板', async () => {
    const store = new Store(freshDir('document'));
    try {
      const document = await store.importDocument(
        path.join(import.meta.dirname, 'fixtures/sample-paper.pdf')
      );
      const idea = store.createNote({
        documentId: document.id,
        page: 2,
        content: '读到这里的想法',
        kind: 'idea'
      });
      expect(store.listNotes(document.id).some((note) => note.id === idea.id)).toBe(true);

      const listed = store.listIdeas('inbox').items.find((note) => note.id === idea.id);
      expect(listed?.documentId).toBe(document.id);
      expect(listed?.page).toBe(2);
      expect(listed?.documentTitle).toBe(document.name);
    } finally {
      store.close();
    }
  });

  it('打磨 → 关联项目即已立项；取消关联回到打磨中；普通笔记不能设置', () => {
    const store = new Store(freshDir('project'));
    try {
      const idea = store.createNote({ documentId: '', page: 0, content: '可打磨的想法', kind: 'idea' });
      const developing = store.updateNote(idea.id, { ideaStatus: 'developing' });
      expect(developing.ideaStatus).toBe('developing');
      expect(store.listIdeas('developing').counts.developing).toBe(1);

      const project = store.createProject({ name: '论文选题甲', description: '来自灵感' });
      const linked = store.updateNote(idea.id, { projectId: project.id });
      expect(linked.projectId).toBe(project.id);
      expect(linked.ideaStatus).toBe('adopted');

      const adopted = store.listIdeas('adopted').items.find((item) => item.id === idea.id);
      expect(adopted?.projectName).toBe('论文选题甲');
      expect(store.listIdeas('', 50, project.id).items.map((item) => item.id)).toEqual([idea.id]);

      const unlinked = store.updateNote(idea.id, { projectId: null });
      expect(unlinked.projectId).toBeUndefined();
      expect(unlinked.ideaStatus).toBe('developing');

      const note = store.createNote({ documentId: '', page: 0, content: '普通笔记' });
      expect(() => store.updateNote(note.id, { ideaStatus: 'developing' })).toThrow('只有灵感');
      // 独立笔记同样可以关联项目（只改关联，不动灵感状态）。
      const noteLinked = store.updateNote(note.id, { projectId: project.id });
      expect(noteLinked.projectId).toBe(project.id);
      expect(noteLinked.ideaStatus).toBeUndefined();
      expect(store.listStandaloneNotes(false, project.id).map((item) => item.id)).toEqual([note.id]);
      expect(() => store.updateNote(idea.id, { projectId: 'not-a-project' })).toThrow('项目不存在');

      // 删除项目：关联灵感回退到收件箱并清掉关联；独立笔记只清关联。
      store.updateNote(idea.id, { projectId: project.id });
      store.deleteProject(project.id);
      expect(store.getNote(idea.id)?.ideaStatus).toBe('inbox');
      expect(store.getNote(idea.id)?.projectId).toBeUndefined();
      expect(store.getNote(note.id)?.projectId).toBeUndefined();
      expect(store.listStandaloneNotes(false, project.id)).toHaveLength(0);
      expect(store.listIdeas('inbox').counts.inbox).toBe(1);
    } finally {
      store.close();
    }
  });

  it('删除/恢复影响收件箱计数；彻底删除后记录消失', () => {
    const store = new Store(freshDir('trash'));
    try {
      const idea = store.createNote({ documentId: '', page: 0, content: '待丢弃', kind: 'idea' });
      expect(store.listIdeas('inbox').counts.inbox).toBe(1);
      store.deleteNote(idea.id);
      expect(store.listIdeas('inbox').counts.inbox).toBe(0);
      store.restoreNote(idea.id);
      expect(store.listIdeas('inbox').counts.inbox).toBe(1);
      store.purgeNote(idea.id);
      expect(store.listIdeas('').items).toHaveLength(0);
    } finally {
      store.close();
    }
  });

  it('v43 旧库升级：补 idea_project_id，旧状态 sorted→打磨中、converted→已立项', () => {
    const dir = freshDir('migrate');
    const opening = new Store(dir);
    const oldA = opening.createNote({ documentId: '', page: 0, content: '旧想法 A', kind: 'idea' });
    const oldB = opening.createNote({ documentId: '', page: 0, content: '旧想法 B', kind: 'idea' });
    const plain = opening.createNote({ documentId: '', page: 0, content: '普通笔记' });
    opening.close();

    // 造回 v43 的形状：没有 idea_project_id；两条灵感分别是旧版 sorted / converted。
    const db = new DatabaseSync(path.join(dir, 'reader.sqlite3'));
    db.exec('ALTER TABLE notes DROP COLUMN idea_project_id');
    db.prepare("UPDATE notes SET idea_status = 'sorted' WHERE id = ?").run(oldA.id);
    db.prepare("UPDATE notes SET idea_status = 'converted' WHERE id = ?").run(oldB.id);
    db.prepare("UPDATE schema_meta SET value = '43' WHERE key = 'schema_version'").run();
    db.close();

    const reopened = new Store(dir);
    try {
      expect(readVersion(dir)).toBe(String(CURRENT_SCHEMA_VERSION));
      expect(reopened.getNote(oldA.id)?.ideaStatus).toBe('developing');
      expect(reopened.getNote(oldB.id)?.ideaStatus).toBe('adopted');
      expect(reopened.getNote(plain.id)?.kind).toBe('note');
      expect(reopened.listStandaloneNotes().map((note) => note.id)).toEqual([plain.id]);
    } finally {
      reopened.close();
    }

    // 幂等：再开一次状态与数据不变。
    const again = new Store(dir);
    try {
      expect(readVersion(dir)).toBe(String(CURRENT_SCHEMA_VERSION));
      expect(again.getNote(oldA.id)?.ideaStatus).toBe('developing');
    } finally {
      again.close();
    }
  });
});
