import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Store } from '../src/store.js';

const dir = mkdtempSync(path.join(tmpdir(), 'studianda-doc-search-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('document-scoped full-text search', () => {
  it('scans all chunks and ignores spaces between CJK characters', async () => {
    const store = new Store(dir);
    try {
      const document = await store.importDocument(
        path.join(import.meta.dirname, 'fixtures', 'sample-paper.pdf'),
        '检索测试',
        true
      );
      await store.savePageTextEdit(document.id, 1, '合 成 文 本 的 用 例 与 断 行 测 试');
      const result = store.searchDocumentText(document.id, '合成', 10);
      const hits = result.hits;
      expect(result.total).toBeGreaterThan(0);
      expect(hits.length).toBeGreaterThan(0);
      expect(hits[0]?.page).toBe(1);
      expect(hits[0]?.match).toContain('合');
      expect(hits[0]?.snippet).toContain('合');

      await store.savePageTextEdit(document.id, 2, '示例对象认为，示例文本之后仍是示例对象的问题。');
      const repeated = store.searchDocumentText(document.id, '对象', 20);
      expect(repeated.total).toBe(2);
      expect(repeated.hits.filter((hit) => hit.page === 2).length).toBe(2);
      expect(
        repeated.hits.every(
          (hit) =>
            hit.snippet.includes(hit.match ?? '') &&
            hit.snippet.indexOf(hit.match ?? '') <= 14
        )
      ).toBe(true);

      await store.savePageTextEdit(document.id, 3, 'Straße İstanbul 以及 对象 的论述');
      const mixed = store.searchDocumentText(document.id, '对象', 20);
      const mixedHit = mixed.hits.find((hit) => hit.page === 3);
      expect(mixedHit?.snippet).toContain('对象');

      const firstPage = store.searchDocumentText(document.id, '对象', 1, 0);
      const secondPage = store.searchDocumentText(document.id, '对象', 1, 1);
      expect(firstPage.total).toBe(3);
      expect(secondPage.total).toBe(3);
      expect(firstPage.hits[0]?.chunkId).not.toBe(secondPage.hits[0]?.chunkId);
    } finally {
      store.close();
    }
  });

  it('returns empty for a missing query', async () => {
    const store = new Store(dir);
    try {
      expect(store.searchDocumentText('missing-doc', 'anything')).toEqual({ hits: [], total: 0 });
    } finally {
      store.close();
    }
  });
});
