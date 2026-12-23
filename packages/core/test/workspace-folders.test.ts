import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterEach, describe, expect, it } from 'vitest';
import { Store } from '../src/store.js';

const cleanup: Array<() => void> = [];

function makeStore(): { store: Store; root: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'studianda-workspace-folders-'));
  const store = new Store(root);
  cleanup.push(() => {
    store.close();
    rmSync(root, { recursive: true, force: true });
  });
  return { store, root };
}

afterEach(() => {
  while (cleanup.length > 0) cleanup.pop()!();
});

async function importPdf(store: Store, root: string): Promise<string> {
  const pdf = await PDFDocument.create();
  pdf.addPage([200, 300]).drawText('folder test', { x: 20, y: 240, size: 12 });
  const file = path.join(root, 'fixture.pdf');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, await pdf.save());
  return (await store.importDocument(file, 'fixture.pdf', true)).id;
}

describe('稿件文件夹与项目内部文件夹 / 置顶', () => {
  it('稿件目录可创建、移动、重命名与删除；条目回到上一级或未分类', () => {
    const { store } = makeStore();
    const writing = store.createWritingManuscript({ title: '待投稿稿件' });
    const folder = store.createWritingFolder('投稿/待修');
    expect(folder).toMatchObject({ path: '投稿/待修', name: '待修', itemCount: 0 });
    expect(store.setWritingFolder(writing.id, '投稿/待修')).toBe(true);
    expect(store.listWritingManuscripts()[0]).toMatchObject({
      id: writing.id,
      folderPath: '投稿/待修'
    });
    expect(store.listWritingFolders()).toContainEqual(
      expect.objectContaining({ path: '投稿/待修', itemCount: 1 })
    );
    expect(store.listWritingFolders()).toContainEqual(
      expect.objectContaining({ path: '投稿', itemCount: 1 })
    );

    store.renameWritingFolder('投稿/待修', '投稿/已修');
    expect(store.listWritingManuscripts()[0]?.folderPath).toBe('投稿/已修');
    expect(store.listWritingFolders().map((item) => item.path)).toContain('投稿/已修');

    store.deleteWritingFolder('投稿/已修');
    expect(store.listWritingManuscripts()[0]?.folderPath).toBe('投稿');
    expect(store.setWritingFolder(writing.id, '')).toBe(true);
    expect(store.listWritingManuscripts()[0]?.folderPath).toBe('');
  });

  it('项目内可建文件夹并归类文献、灵感、笔记、稿件；置顶写入读取结果', async () => {
    const { store, root } = makeStore();
    const project = store.createProject({ name: '论文项目' });
    const documentId = await importPdf(store, root);
    store.addProjectDocument(project.id, documentId);
    const idea = store.createNote({ documentId: '', page: 0, content: '一个灵感', kind: 'idea' });
    store.updateNote(idea.id, { projectId: project.id });
    const note = store.createNote({ documentId: '', page: 0, content: '一条笔记', kind: 'note' });
    store.updateNote(note.id, { projectId: project.id });
    const writing = store.createWritingManuscript({ title: '一篇稿件' });
    store.setWritingProject(writing.id, project.id);

    store.createProjectFolder(project.id, '材料/访谈');
    store.setProjectItemMeta(project.id, 'document', documentId, { folderPath: '材料/访谈' });
    store.setProjectItemMeta(project.id, 'idea', idea.id, { folderPath: '材料/访谈', pinned: true });
    store.setProjectItemMeta(project.id, 'note', note.id, { folderPath: '材料/访谈' });
    store.setProjectItemMeta(project.id, 'writing', writing.id, { folderPath: '材料/访谈', pinned: true });

    expect(store.listProjectFolders(project.id)).toContainEqual(
      expect.objectContaining({ path: '材料/访谈', name: '访谈', itemCount: 4 })
    );
    expect(store.listProjectFolders(project.id)).toContainEqual(
      expect.objectContaining({ path: '材料', itemCount: 4 })
    );
    expect(store.listProjectDocuments(project.id)[0]).toMatchObject({
      projectFolderPath: '材料/访谈',
      projectPinned: false
    });
    expect(store.listIdeas('', 100, project.id).items[0]).toMatchObject({
      projectFolderPath: '材料/访谈',
      projectPinned: true
    });
    expect(store.listStandaloneNotes(false, project.id)[0]).toMatchObject({
      projectFolderPath: '材料/访谈',
      projectPinned: false
    });
    expect(store.listWritingManuscriptsByProject(project.id)[0]).toMatchObject({
      projectFolderPath: '材料/访谈',
      projectPinned: true
    });

    store.setProjectItemMeta(project.id, 'idea', idea.id, { pinned: false });
    expect(store.listIdeas('', 100, project.id).items[0]?.projectPinned).toBe(false);

    store.renameProjectFolder(project.id, '材料/访谈', '资料/访谈');
    expect(store.listProjectDocuments(project.id)[0]?.projectFolderPath).toBe('资料/访谈');
    store.deleteProjectFolder(project.id, '资料/访谈');
    expect(store.listProjectDocuments(project.id)[0]?.projectFolderPath).toBe('资料');
    expect(store.listProjectFolders(project.id).some((item) => item.path === '资料')).toBe(true);
  });

  it('项目内可关联外部 Word 稿件并归类、置顶；换项目或取消链接时清理项目内归属', () => {
    const { store, root } = makeStore();
    const project = store.createProject({ name: '项目一' });
    const other = store.createProject({ name: '项目二' });
    const file = path.join(root, '外部稿件.docx');
    writeFileSync(file, 'placeholder');
    const external = store.linkExternalWriting({ filePath: file, title: '外部稿件' });
    const readExternal = () => store.listExternalWritings().find((item) => item.id === external.id);

    store.setExternalWritingProject(external.id, project.id);
    store.setProjectItemMeta(project.id, 'external-writing', external.id, {
      folderPath: '材料/访谈',
      pinned: true
    });
    expect(readExternal()).toMatchObject({
      projectId: project.id,
      projectFolderPath: '材料/访谈',
      projectPinned: true
    });
    expect(store.listProjectFolders(project.id)).toContainEqual(
      expect.objectContaining({ path: '材料/访谈', itemCount: 1 })
    );

    store.renameProjectFolder(project.id, '材料/访谈', '资料/访谈');
    expect(readExternal()?.projectFolderPath).toBe('资料/访谈');
    expect(() =>
      store.setProjectItemMeta(other.id, 'external-writing', external.id, { folderPath: '错误归属' })
    ).toThrow('该条目不在项目里');

    // 换项目不沿用旧项目的文件夹 / 置顶归属。
    store.setExternalWritingProject(external.id, other.id);
    expect(readExternal()).toMatchObject({
      projectId: other.id,
      projectFolderPath: '',
      projectPinned: false
    });
    expect(
      store.listProjectFolders(project.id).find((folder) => folder.path === '资料/访谈')?.itemCount ?? 0
    ).toBe(0);

    // 回到原项目并重新归类后取消链接：外部链接删除，项目内归属一并清理。
    store.setExternalWritingProject(external.id, project.id);
    store.setProjectItemMeta(project.id, 'external-writing', external.id, {
      folderPath: '资料/访谈'
    });
    expect(readExternal()?.projectFolderPath).toBe('资料/访谈');
    expect(store.unlinkExternalWriting(external.id)).toBe(true);
    expect(readExternal()).toBeUndefined();
    expect(
      store.listProjectFolders(project.id).find((folder) => folder.path === '资料/访谈')?.itemCount ?? 0
    ).toBe(0);
  });
});
