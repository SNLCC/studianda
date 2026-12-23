import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PDFDocument } from 'pdf-lib';
import { afterAll, describe, expect, it } from 'vitest';
import type { DocumentSummary } from '@studianda/shared';
import { documentToCslItem } from '../src/citation/writing.js';
import { Store } from '../src/store.js';

const root = mkdtempSync(path.join(tmpdir(), 'studianda-creators-'));

afterAll(() => {
  try {
    rmSync(root, { recursive: true, force: true });
  } catch {
    // Windows 上 SQLite 句柄释放稍晚时可能仍被占用；临时目录由系统清理。
  }
});

function storeAt(name: string): Store {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  return new Store(dir);
}

async function importPdf(store: Store, label: string): Promise<string> {
  const pdf = await PDFDocument.create();
  pdf.addPage([300, 400]).drawText(`Creators fixture ${label}`, { x: 40, y: 350, size: 16 });
  const file = path.join(root, 'pdfs', `${label}.pdf`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, await pdf.save());
  return (await store.importDocument(file, `${label}.pdf`, true)).id;
}

describe('题录责任者（schema_version 50）', () => {
  it('updateDocument 写入 creators，并把 author 同步为作者展示文本', async () => {
    const store = storeAt('update');
    const id = await importPdf(store, 'update');
    const updated = store.updateDocument(id, {
      creators: [
        { family: '张甲', given: '', literal: '', role: 'author' },
        { family: 'Example', given: 'Alex', role: 'author' },
        { family: '王丙', role: 'translator' },
        { family: '示例学术出版社', literal: '示例学术出版社', role: 'editor' }
      ]
    });
    expect(updated?.creators).toHaveLength(4);
    expect(updated?.author).toBe('张甲、Alex Example');
    // 译者与编辑不影响 author 展示文本，但仍在责任者列表里保留角色。
    expect(updated?.creators?.find((creator) => creator.role === 'translator')?.family).toBe('王丙');
    store.close();
  });

  it('旧库只有 author 文本时按文本回填一次 responsibility 列表', async () => {
    const store = storeAt('backfill');
    const id = await importPdf(store, 'backfill');
    store.close();
    const raw = new DatabaseSync(path.join(root, 'backfill', 'reader.sqlite3'));
    raw.prepare('UPDATE documents SET author = ?, creators_json = ? WHERE id = ?').run(
      '钱甲; Alex Example',
      '',
      id
    );
    raw.prepare("DELETE FROM schema_meta WHERE key = 'document_creators_backfilled'").run();
    raw.close();
    const reopened = new Store(path.join(root, 'backfill'));
    const document = reopened.getDocument(id);
    expect(document?.creators?.map((creator) => creator.literal ?? creator.family)).toEqual([
      '钱甲',
      'Alex Example'
    ]);
    expect(document?.creators?.every((creator) => creator.role === 'author')).toBe(true);
    reopened.close();
  });

  it('documentToCslItem 按角色映射 editor / translator 变量', () => {
    const document: DocumentSummary = {
      id: 'doc-1',
      name: '示例著作.pdf',
      pages: 10,
      currentPage: 1,
      created: '2026-01-01T00:00:00.000Z',
      author: '张甲',
      creators: [
        { family: '张甲', role: 'author' },
        { family: '王丙', role: 'translator' },
        { family: '示例学术出版社', literal: '示例学术出版社', role: 'editor' }
      ],
      publication: '示例出版社',
      pageRange: '',
      sizeBytes: 1,
      tags: [],
      deleted: false,
      fileState: { state: 'ok', detail: '', storageKind: 'copy' }
    };
    const item = documentToCslItem(document);
    expect(item?.type).toBe('book');
    expect(item?.author).toEqual([{ family: '张甲' }]);
    expect(item?.translator).toEqual([{ family: '王丙' }]);
    expect(item?.editor).toEqual([{ literal: '示例学术出版社' }]);
  });
});
