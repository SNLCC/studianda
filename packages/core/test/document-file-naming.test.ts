import { existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { allocatePdfRelativePath, buildPdfFileStem, sanitizePdfNamePart } from '../src/document-file-name.js';
import { Store } from '../src/store.js';

const fixture = path.join(import.meta.dirname, 'fixtures', 'sample-paper.pdf');
const roots: string[] = [];
function tempDir(label: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), `studianda-pdf-name-${label}-`));
  roots.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('PDF 文件名生成', () => {
  it('清洗非法字符、保留中文与顺序', () => {
    expect(sanitizePdfNamePart('  A/B:C*D?  ')).toBe('A B C D');
    expect(buildPdfFileStem({ title: '标题', author: '作者', publication: '期刊' })).toBe(
      '标题-作者-期刊'
    );
    expect(buildPdfFileStem({ title: '标题', author: '', publication: '' })).toBe('标题');
    expect(
      buildPdfFileStem({
        title: '标题',
        author: '作者',
        publication: '期刊',
        year: '2024',
        volume: '12',
        issue: '3',
        pageRange: '123-145'
      })
    ).toBe('标题-作者-期刊-2024-12-3-123-145');
    expect(buildPdfFileStem({ title: '', author: '', publication: '', fallback: '旧文件名' })).toBe(
      '旧文件名'
    );
  });

  it('重名自动追加 -2/-3，保留已有文件不覆盖', () => {
    const dir = tempDir('alloc');
    const { mkdirSync, writeFileSync } = require('node:fs') as typeof import('node:fs');
    mkdirSync(path.join(dir, 'papers'), { recursive: true });
    writeFileSync(path.join(dir, 'papers', '标题-作者-期刊.pdf'), 'x');
    const next = allocatePdfRelativePath({
      dataDir: dir,
      parts: { title: '标题', author: '作者', publication: '期刊' }
    });
    expect(path.basename(next)).toBe('标题-作者-期刊-2.pdf');
  });
});

describe('导入与维护重命名', () => {
  it('新导入按题录取名，并能返回本地文件位置', async () => {
    const dir = tempDir('import');
    const store = new Store(dir);
    try {
      const document = await store.importDocument(fixture, '测试文献标题', true);
      expect(document.name).toBe('测试文献标题');
      const location = store.getDocumentFileLocation(document.id);
      expect(location.managedCopy).toBe(true);
      expect(location.exists).toBe(true);
      expect(location.relativePath.startsWith('papers')).toBe(true);
      expect(path.basename(location.relativePath)).toContain('测试文献标题');
      expect(path.basename(location.relativePath)).not.toMatch(/^[a-f0-9]{64}\.pdf$/);
      const updated = store.updateDocument(document.id, {
        year: '2024',
        volume: '12',
        issue: '3',
        pageRange: '123-145'
      });
      expect(updated?.year).toBe('2024');
      expect(updated?.volume).toBe('12');
      expect(updated?.issue).toBe('3');
      expect(updated?.pageRange).toBe('123-145');
    } finally {
      store.close();
    }
  });

  it('维护操作把历史 sha256 文件名改回题录名', async () => {
    const dir = tempDir('rename');
    const store = new Store(dir);
    try {
      const document = await store.importDocument(fixture, '待整理标题', true);
      const legacyRelative = path.join('papers', `${document.sha256}.pdf`);
      const current = store.getDocumentFileLocation(document.id);
      renameSync(current.path, path.join(dir, legacyRelative));
      const db = (store as unknown as { db: { prepare(sql: string): { run(...args: unknown[]): unknown } } }).db;
      db.prepare('UPDATE documents SET path = ? WHERE id = ?').run(legacyRelative, document.id);

      const report = store.renameStoredPdfFiles();
      expect(report.renamed).toBeGreaterThanOrEqual(1);
      const after = store.getDocumentFileLocation(document.id);
      expect(after.relativePath).not.toBe(legacyRelative);
      expect(path.basename(after.relativePath)).toContain('待整理标题');
      expect(existsSync(path.join(dir, legacyRelative))).toBe(false);
      expect(existsSync(after.path)).toBe(true);
    } finally {
      store.close();
    }
  });
});
