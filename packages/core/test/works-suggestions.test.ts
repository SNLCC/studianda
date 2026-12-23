import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterAll, describe, expect, it } from 'vitest';
import type { WorkSuggestionList } from '@studianda/shared';
import { SecretStore } from '../src/secrets.js';
import { buildServer } from '../src/server.js';
import { Store } from '../src/store.js';

/**
 * P2-2：「疑似同一著作」建议——只发现未分组候选，不自动建组；可忽略、可一键归组。
 */
const root = mkdtempSync(path.join(tmpdir(), 'studianda-work-suggestions-'));
const token = 'works-suggestions-token';

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

let pdfSeq = 0;
async function makePdf(input: { text: string; author?: string }): Promise<string> {
  pdfSeq += 1;
  const pdf = await PDFDocument.create();
  pdf.addPage([320, 420]).drawText(input.text, { x: 40, y: 360, size: 14 });
  if (input.author) pdf.setAuthor(input.author);
  const file = path.join(root, 'pdfs', `${pdfSeq}.pdf`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, await pdf.save());
  return file;
}

function storeAt(name: string): { store: Store; server: ReturnType<typeof buildServer> } {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  const store = new Store(dir);
  const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
  return { store, server };
}

describe('疑似同一著作建议', () => {
  it('标题+第一作者相同 → 给建议但不自动建组；可忽略；可一键归组', async () => {
    const { store, server } = storeAt('suggest');
    try {
      const first = await store.importDocument(
        await makePdf({ text: 'FIRST', author: 'Ada Lovelace' }),
        '同一部书'
      );
      const second = await store.importDocument(
        await makePdf({ text: 'SECOND', author: 'Ada Lovelace' }),
        '同一部书',
        true
      );
      // 未选择「新版本」→ 两条都未分组，建议只提示、不改数据。
      expect(store.getDocument(first.id)?.workId).toBe('');
      expect(store.getDocument(second.id)?.workId).toBe('');
      const suggestions = store.listWorkSuggestions();
      expect(suggestions).toHaveLength(1);
      expect(suggestions[0]?.reason).toBe('titleAuthor');
      expect(suggestions[0]?.documents.map((document) => document.id).sort()).toEqual(
        [first.id, second.id].sort()
      );

      // HTTP：建议列表与忽略。
      const listResponse = await server.inject({
        method: 'GET',
        url: '/api/v1/works/suggestions',
        headers: { 'x-studianda-token': token }
      });
      expect(listResponse.statusCode).toBe(200);
      const payload = listResponse.json() as WorkSuggestionList;
      expect(payload.suggestions).toHaveLength(1);
      const key = payload.suggestions[0]!.key;
      const dismissResponse = await server.inject({
        method: 'POST',
        url: '/api/v1/works/suggestions/dismiss',
        headers: { 'x-studianda-token': token, 'content-type': 'application/json' },
        payload: { key }
      });
      expect(dismissResponse.statusCode).toBe(200);
      expect(store.listWorkSuggestions()).toHaveLength(0);
    } finally {
      await server.close();
      store.close();
    }
  });

  it('DOI 相同 → 建议；一键归组后建议消失且分组成立', async () => {
    const { store } = storeAt('suggest-doi-group');
    try {
      const first = await store.importDocument(
        await makePdf({ text: 'https://doi.org/10.5555/suggest.work A' }),
        '著作甲'
      );
      const second = await store.importDocument(
        await makePdf({ text: 'https://doi.org/10.5555/suggest.work B' }),
        '著作甲（另一版）',
        true
      );
      const suggestions = store.listWorkSuggestions();
      expect(suggestions).toHaveLength(1);
      expect(suggestions[0]?.reason).toBe('doi');
      const work = store.createWork(
        // 建议里第一条作为主版本
        suggestions[0]!.documents.map((document) => document.id),
        suggestions[0]!.documents[0]!.id
      );
      expect(work.documentCount).toBe(2);
      expect(store.listWorkSuggestions()).toHaveLength(0);
      expect(store.getDocument(first.id)?.workId).toBe(work.id);
      expect(store.getDocument(second.id)?.workId).toBe(work.id);
    } finally {
      store.close();
    }
  });
});
