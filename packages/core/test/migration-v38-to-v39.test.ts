import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PDFDocument } from 'pdf-lib';
import { afterAll, describe, expect, it } from 'vitest';
import { Store, CURRENT_SCHEMA_VERSION } from '../src/store.js';

/**
 * schema 38 → 39：著作分组。
 *
 * 旧库升级只加表加列（works + documents.work_id/version_label），不动旧行；
 * 旧数据等价「未分组」。启动迁移还会幂等修复结构不一致（只解散失效分组，不删文献）。
 */
const root = mkdtempSync(path.join(tmpdir(), 'studianda-migration-v38-39-'));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

let pdfSeq = 0;
async function makePdf(label: string): Promise<string> {
  pdfSeq += 1;
  const pdf = await PDFDocument.create();
  pdf.addPage([320, 420]).drawText(`REPAIR FIXTURE ${label}`, { x: 40, y: 360, size: 14 });
  const file = path.join(root, 'pdfs', `${pdfSeq}.pdf`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, await pdf.save());
  return file;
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

function hasTable(dir: string, table: string): boolean {
  const db = new DatabaseSync(path.join(dir, 'reader.sqlite3'));
  try {
    const row = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(table) as { name?: string } | undefined;
    return row?.name === table;
  } finally {
    db.close();
  }
}

describe('schema 38 → 39 著作分组迁移', () => {
  it('旧库升级：建 works 表、补两列、旧文献等价未分组，重复启动幂等', async () => {
    const dir = path.join(root, 'upgrade');
    const opening = new Store(dir);
    const document = await opening.importDocument(
      path.join(import.meta.dirname, 'fixtures/sample-paper.pdf')
    );
    opening.close();

    // 造回 v38 的形状：没有 works 表与两列。
    const db = new DatabaseSync(path.join(dir, 'reader.sqlite3'));
    db.exec('DROP INDEX IF EXISTS document_work');
    db.exec('DROP TABLE IF EXISTS works');
    db.exec('ALTER TABLE documents DROP COLUMN work_id');
    db.exec('ALTER TABLE documents DROP COLUMN version_label');
    db.prepare("UPDATE schema_meta SET value = '38' WHERE key = 'schema_version'").run();
    db.close();

    const reopened = new Store(dir);
    try {
      expect(readVersion(dir)).toBe(String(CURRENT_SCHEMA_VERSION));
      expect(hasTable(dir, 'works')).toBe(true);
      const migrated = reopened.getDocument(document.id)!;
      expect(migrated.workId).toBe('');
      expect(migrated.versionLabel).toBe('');
      expect(migrated.workDocumentCount).toBe(0);
    } finally {
      reopened.close();
    }

    // 幂等：再开一次版本与数据不变。
    const again = new Store(dir);
    try {
      expect(readVersion(dir)).toBe(String(CURRENT_SCHEMA_VERSION));
      expect(again.getDocument(document.id)?.workId).toBe('');
      expect(again.checkWorks()).toHaveLength(0);
    } finally {
      again.close();
    }
  });

  it('启动迁移幂等修复不一致：成员不足的分组被解散，文献保留', async () => {
    const dir = path.join(root, 'repair');
    const opening = new Store(dir);
    const first = await opening.importDocument(await makePdf('A'), '修复用例 A');
    const second = await opening.importDocument(await makePdf('B'), '修复用例 B');
    const work = opening.createWork([first.id, second.id]);
    opening.close();

    // 模拟崩溃/外部改动：绕过 Store 直接软删成员，留下「成员不足 2 条」的分组。
    const db = new DatabaseSync(path.join(dir, 'reader.sqlite3'));
    db.prepare('UPDATE documents SET deleted = 1 WHERE id = ?').run(first.id);
    db.close();

    const reopened = new Store(dir);
    try {
      expect(reopened.getWork(work.id)).toBeNull();
      expect(reopened.getDocument(second.id)?.workId).toBe('');
      // 文献本身保留（在回收站里），只是失去分组。
      expect(reopened.listDocuments(true).some((document) => document.id === first.id)).toBe(true);
      expect(reopened.checkWorks()).toHaveLength(0);
    } finally {
      reopened.close();
    }
  });
});
