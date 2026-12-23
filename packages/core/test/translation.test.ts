import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Store } from '../src/store.js';
import { SecretStore } from '../src/secrets.js';
import { buildServer } from '../src/server.js';
import { API_PREFIX, TOKEN_HEADER } from '@studianda/shared';
import {
  parseTranslationJson,
  buildAnchorSeeds,
  isTranslatableBlock,
  TranslationService
} from '../src/translation-service.js';
import {
  readTranslationConfig,
  saveTranslationConfig,
  TRANSLATION_CONFIG_KEY
} from '../src/translation-config.js';

const dirs: string[] = [];
function makeStore(): Store {
  const dir = mkdtempSync(path.join(tmpdir(), 'studianda-translation-'));
  dirs.push(dir);
  return new Store(dir);
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // 测试目录清理失败不影响断言。
    }
  }
});

describe('translation anchors and revisions', () => {
  it('reuses an anchor across re-recognition and keeps old revisions readable', () => {
    const store = makeStore();
    const [first] = store.saveTranslationAnchors('doc-1', 'zh-CN', [
      {
        page: 1,
        blockId: 'b0',
        segment: 0,
        kind: 'paragraph',
        sectionIndex: 0,
        sectionTitle: '第一节',
        source: 'The library is open.',
        bbox: [0.1, 0.1, 0.9, 0.2],
        lineBoxes: [{ text: 'The library is open.', bbox: [0.1, 0.1, 0.9, 0.2] }]
      }
    ]);
    expect(first).toBeDefined();
    const saved = store.saveTranslationSegment({
      anchor: first!,
      text: '图书馆开放。',
      engine: 'test-model',
      service: 'openai-compatible',
      targetLanguage: 'zh-CN'
    });
    const annotation = store.createAnnotation({
      documentId: 'doc-1',
      page: 1,
      quote: first!.source,
      rects: JSON.stringify([first!.bbox]),
      content: '这条批注写在译文上',
      translationAnchorId: first!.id,
      translationRevisionId: saved.revisionId,
      translationExcerpt: '图书馆开放。'
    });
    expect(annotation.translationAnchorId).toBe(first!.id);
    expect(annotation.translationExcerpt).toBe('图书馆开放。');
    const oldRevisionId = saved.revisionId;

    const edited = store.editTranslationSegment('doc-1', saved.segment.id, '图书馆开了。');
    expect(edited.revision).toBe(2);
    expect(edited.edited).toBe(true);
    const oldRevision = store.getTranslationRevision(oldRevisionId);
    expect(oldRevision?.text).toBe('图书馆开放。');
    const still = store.listAnnotations('doc-1')[0]!;
    expect(still.translationRevisionId).toBe(oldRevisionId);
    expect(still.translationExcerpt).toBe('图书馆开放。');

    const [again] = store.saveTranslationAnchors('doc-1', 'zh-CN', [
      {
        page: 1,
        blockId: 'b9',
        segment: 0,
        kind: 'paragraph',
        sectionIndex: 0,
        sectionTitle: '第一节',
        source: 'The library is open.',
        bbox: [0.1, 0.1, 0.9, 0.2],
        lineBoxes: [{ text: 'The library is open.', bbox: [0.1, 0.1, 0.9, 0.2] }]
      }
    ]);
    expect(again!.id).toBe(first!.id);
    expect(again!.blockId).toBe('b9');
    store.close();
  });

  it('keeps translation pages and counts', () => {
    const store = makeStore();
    const [a] = store.saveTranslationAnchors('doc-1', 'zh-CN', [
      {
        page: 2,
        blockId: 'b0',
        segment: 0,
        kind: 'paragraph',
        sectionIndex: 0,
        sectionTitle: '',
        source: 'First paragraph.',
        bbox: [0.1, 0.1, 0.9, 0.2],
        lineBoxes: []
      }
    ]);
    store.saveTranslationSegment({
      anchor: a!,
      text: '第一段。',
      engine: 'test',
      service: 'openai-compatible',
      targetLanguage: 'zh-CN'
    });
    store.saveTranslationPageRecord(
      {
        documentId: 'doc-1',
        page: 2,
        sourceHash: 'hash',
        engine: 'test',
        status: 'done',
        error: '',
        done: 1,
        total: 1,
        updated: new Date().toISOString()
      },
      'zh-CN'
    );
    expect(store.getTranslationCounts('doc-1')).toEqual({ anchors: 1, segments: 1, translated: 1 });
    expect(store.listTranslationPageRecords('doc-1')).toHaveLength(1);
    store.close();
  });
});


describe('translation job', () => {
  it('translates a page from recognized content blocks and stores anchors/revisions', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage([400, 600]);
    page.drawText('1 INTRODUCTION', { x: 40, y: 550, size: 16, font });
    page.drawText('The library is open to all readers.', { x: 40, y: 510, size: 11, font });
    page.drawText('A second paragraph follows here.', { x: 40, y: 490, size: 11, font });
    const file = path.join(tmpdir(), 'studianda-translation-' + Date.now() + '.pdf');
    writeFileSync(file, await pdf.save());
    const imported = await store.importDocument(file);
    saveTranslationConfig(store, {
      base_url: 'http://127.0.0.1:11434/v1',
      model: 'test-model',
      target_language: 'zh-CN'
    });
    const originalFetch = globalThis.fetch;
    const requests: Array<{ url: string; body: unknown }> = [];
    vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        messages?: Array<{ content?: string }>;
      };
      requests.push({ url: String(url), body });
      const user = body.messages?.[1]?.content ?? '';
      const start = user.indexOf('[');
      const items = JSON.parse(user.slice(start)) as Array<{ id: string; text: string }>;
      const payload = {
        choices: [
          {
            message: {
              content: JSON.stringify(items.map((item) => ({ id: item.id, text: '译：' + item.text })))
            }
          }
        ]
      };
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });
    try {
      const service = new TranslationService(store, secrets);
      const job = service.start(imported.id, { page: 1 });
      expect(job.status).toBe('running');
      let state = job;
      for (let index = 0; index < 80; index += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        state = service.getJob(imported.id);
        if (state.status !== 'running') break;
      }
      expect(state.status).toBe('done');
      expect(requests.length).toBeGreaterThan(0);
      expect(requests[0]!.url).toBe('http://127.0.0.1:11434/v1/chat/completions');
      const anchors = store.listTranslationAnchors(imported.id);
      const segments = store.listTranslationSegments(imported.id, 1);
      expect(anchors.length).toBeGreaterThan(0);
      expect(segments.length).toBeGreaterThan(0);
      expect(segments[0]!.text.startsWith('译：')).toBe(true);
      expect(segments[0]!.revision).toBe(1);
      expect(store.listTranslationPageRecords(imported.id)[0]?.status).toBe('done');
    } finally {
      vi.stubGlobal('fetch', originalFetch);
      store.close();
      rmSync(file, { force: true });
    }
  });
});


describe('translation HTTP routes', () => {
  it('exposes config, page anchors, and retranslates a segment', async () => {
    const store = makeStore();
    const secrets = new SecretStore();
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const firstPage = pdf.addPage([400, 600]);
    firstPage.drawText('1 INTRODUCTION', { x: 40, y: 550, size: 16, font });
    firstPage.drawText('The library is open to all readers.', { x: 40, y: 510, size: 11, font });
    const file = path.join(tmpdir(), 'studianda-translation-http-' + Date.now() + '.pdf');
    writeFileSync(file, await pdf.save());
    const imported = await store.importDocument(file);
    saveTranslationConfig(store, {
      base_url: 'http://127.0.0.1:11434/v1',
      model: 'test-model',
      target_language: 'zh-CN'
    });
    const token = 'test-token';
    const server = buildServer({ token, version: 'test', store, secrets });
    const headers = { [TOKEN_HEADER]: token };
    const originalFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        messages?: Array<{ content?: string }>;
      };
      const user = body.messages?.[1]?.content ?? '';
      const items = JSON.parse(user.slice(user.indexOf('['))) as Array<{
        id: string;
        text: string;
      }>;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify(
                  items.map((item) => ({ id: item.id, text: '译文：' + item.text }))
                )
              }
            }
          ]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });
    try {
      const config = await server.inject({
        method: 'GET',
        url: API_PREFIX + '/translation/config',
        headers
      });
      expect(config.statusCode).toBe(200);
      expect(config.json().configured).toBe(true);

      const pageBefore = await server.inject({
        method: 'GET',
        url: API_PREFIX + '/documents/' + imported.id + '/translation?page=1',
        headers
      });
      expect(pageBefore.statusCode).toBe(200);
      const anchors = pageBefore.json().anchors as Array<{ id: string }>;
      expect(anchors.length).toBeGreaterThan(0);

      const started = await server.inject({
        method: 'POST',
        url: API_PREFIX + '/documents/' + imported.id + '/translation',
        headers,
        payload: { page: 1, force: true }
      });
      expect(started.statusCode).toBe(200);
      let job = started.json() as { status: string };
      for (let index = 0; index < 80 && job.status === 'running'; index += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        const status = await server.inject({
          method: 'GET',
          url: API_PREFIX + '/documents/' + imported.id + '/translation/job',
          headers
        });
        job = status.json() as { status: string };
      }
      expect(job.status).toBe('done');

      const page = await server.inject({
        method: 'GET',
        url: API_PREFIX + '/documents/' + imported.id + '/translation?page=1',
        headers
      });
      const segments = page.json().segments as Array<{
        id: string;
        anchorId: string;
        revisionId: string;
        text: string;
      }>;
      expect(segments.length).toBeGreaterThan(0);
      const segment = segments[0]!;

      // 重译只追加新修订，不依赖译文批注/笔记功能。
      const retranslated = await server.inject({
        method: 'POST',
        url:
          API_PREFIX +
          '/documents/' +
          imported.id +
          '/translation/segments/' +
          segment.id +
          '/retranslate',
        headers,
        payload: {}
      });
      expect(retranslated.statusCode).toBe(200);
      const updated = retranslated.json() as { revision: number; text: string };
      expect(updated.revision).toBeGreaterThan(1);
      expect(updated.text).toBeTruthy();
    } finally {
      vi.stubGlobal('fetch', originalFetch);
      await server.close();
      store.close();
      rmSync(file, { force: true });
    }
  });
});


describe('scanned pages', () => {
  it('builds translation anchors from cached OCR lines when the PDF has no text layer', async () => {
    const store = makeStore();
    const pdf = await PDFDocument.create();
    pdf.addPage([400, 600]);
    const file = path.join(tmpdir(), 'studianda-translation-scan-' + Date.now() + '.pdf');
    writeFileSync(file, await pdf.save());
    const imported = await store.importDocument(file);
    store.cacheOcrPage(imported.id, 1, '第一行 OCR\n第二行 OCR', [
      { text: '第一行 OCR', bbox: [0.1, 0.1, 0.8, 0.14], confidence: 90 },
      { text: '第二行 OCR', bbox: [0.1, 0.16, 0.8, 0.2], confidence: 90 }
    ]);
    const seeds = await buildAnchorSeeds(store, imported.id, 1);
    expect(seeds.length).toBeGreaterThan(0);
    expect(seeds.some((seed) => seed.source.includes('OCR'))).toBe(true);
    expect(seeds[0]!.lineBoxes.length).toBeGreaterThan(0);
    store.close();
    rmSync(file, { force: true });
  });
});

describe('translation config and parsing', () => {
  it('saves non-secret config and reports configured only with a key or local endpoint', () => {
    const store = makeStore();
    const secrets = new SecretStore();
    saveTranslationConfig(store, {
      base_url: 'https://api.test/v1',
      model: 'test-model',
      target_language: 'zh-CN'
    });
    expect(store.getSettings()[TRANSLATION_CONFIG_KEY]).toContain('test-model');
    expect(readTranslationConfig(store, secrets).configured).toBe(false);
    secrets.set('translation.api_key', 'sk-test');
    expect(readTranslationConfig(store, secrets).configured).toBe(true);
    saveTranslationConfig(store, { base_url: 'http://127.0.0.1:11434/v1' });
    secrets.clear('translation.api_key');
    expect(readTranslationConfig(store, secrets).configured).toBe(true);
    expect(() => saveTranslationConfig(store, { base_url: 'http://paper.test/v1' })).toThrow(
      /https/
    );
    store.close();
  });

  it('parses id-keyed arrays, object maps, and positional arrays', () => {
    expect([...parseTranslationJson('[{"id":"a","text":"甲"}]', ['a'])]).toEqual([['a', '甲']]);
    expect([...parseTranslationJson('{"a":"甲"}', ['a'])]).toEqual([['a', '甲']]);
    expect([...parseTranslationJson('[{"text":"甲"},{"text":"乙"}]', ['a', 'b'])]).toEqual([
      ['a', '甲'],
      ['b', '乙']
    ]);
    expect(() => parseTranslationJson('not json', ['a'])).toThrow();
  });

  it('skips formulas and page numbers', () => {
    expect(isTranslatableBlock({
      id: 'b0',
      page: 1,
      kind: 'formula',
      section: -1,
      sectionId: '',
      text: 'x = y',
      bbox: [0, 0, 1, 1],
      lines: 1,
      lineStart: 1,
      lineEnd: 1,
      charStart: 0,
      charEnd: 5,
      hash: 'h0',
      precision: 'rect'
    })).toBe(false);
    expect(isTranslatableBlock({
      id: 'b1',
      page: 1,
      kind: 'paragraph',
      section: -1,
      sectionId: '',
      text: '12',
      bbox: [0, 0, 1, 1],
      lines: 1,
      lineStart: 2,
      lineEnd: 2,
      charStart: 6,
      charEnd: 8,
      hash: 'h1',
      precision: 'rect'
    })).toBe(false);
  });
});
