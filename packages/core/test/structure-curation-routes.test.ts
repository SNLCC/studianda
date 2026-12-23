import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { TOKEN_HEADER } from '@studianda/shared';
import { buildServer } from '../src/server.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';

/**
 * 裁决层的路由测试：这些接口只在页面里用（agent 工具面不暴露），
 * 但契约门禁管不到语义，所以每条至少验一遍"正常 200 / 坏参数 400 / 缺对象 404"。
 */

const root = mkdtempSync(join(tmpdir(), 'studianda-structure-curation-routes-'));
const store = new Store(root);
const token = 'structure-curation-token';
const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
const headers = { [TOKEN_HEADER]: token };

afterAll(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

function seed(slug: string, documentId: string, tags: string[], newType = ''): void {
  const result = store.saveStructureReport({
    slug,
    documentId,
    title: slug,
    authors: '张三',
    year: '2024',
    venue: '',
    boundary: 'single',
    status: 'ok',
    lowDecomposability: false,
    articleScore: 7,
    slotCount: 1,
    revision: 'rev-a',
    parserVersion: 'blocks/2',
    origin: 'agent',
    agentName: 'pi',
    generatedOn: '2026-12-13',
    tags,
    newType,
    markdown: `---\nslug: ${slug}\ntitle: ${slug}\nstatus: ok\ntags: [${tags.join(', ')}]\nnewType: ${newType}\n---\n\n# ${slug}\n`
  });
  expect(result.stage).toBe('committed');
}

seed('r1', 'd1', ['扎根理论', '编码'], '理论建构型');
seed('r2', 'd2', ['扎根理论', '编码']);

const post = (url: string, payload: Record<string, unknown> = {}) =>
  server.inject({ method: 'POST', url, headers, payload });

const get = (url: string) => server.inject({ method: 'GET', url, headers });

describe('curation routes', () => {
  it('serves the whole curation payload', async () => {
    const response = await get('/api/v1/structure/curation');
    expect(response.statusCode).toBe(200);
    const data = response.json();
    expect(Array.isArray(data.tags)).toBe(true);
    expect(Array.isArray(data.types)).toBe(true);
    expect(Array.isArray(data.map)).toBe(true);
    expect(Array.isArray(data.pairs)).toBe(true);
    expect(Array.isArray(data.anchors)).toBe(true);
    expect(Array.isArray(data.typeCandidates)).toBe(true);
    expect(data.typeCandidates.map((item: { name: string }) => item.name)).toContain('理论建构型');
  });

  it('queues tag pairs and records an independent decision', async () => {
    const suggested = await post('/api/v1/structure/pairs/suggest', { threshold: 2 });
    expect(suggested.statusCode).toBe(200);
    expect(suggested.json().written).toBeGreaterThanOrEqual(1);

    const pair = store.listStructurePairs().find((item) => item.decision === '')!;
    const decided = await post('/api/v1/structure/pairs/decision', { pairKey: pair.pairKey });
    expect(decided.statusCode).toBe(200);
    expect(decided.json()).toMatchObject({ decision: 'independent' });

    const bad = await post('/api/v1/structure/pairs/decision', { pairKey: 'x vs y' });
    expect(bad.statusCode).toBe(400);
  });

  it('merges a tag and rejects an unknown label', async () => {
    const merged = await post('/api/v1/structure/tags/merge', { mergedLabel: '编码', target: '扎根理论' });
    expect(merged.statusCode).toBe(200);
    expect(merged.json()).toMatchObject({ merged: '编码', now: '扎根理论' });

    const again = await post('/api/v1/structure/tags/merge', { mergedLabel: '编码', target: '扎根理论' });
    expect(again.json().idempotent).toBe(true);

    const bad = await post('/api/v1/structure/tags/merge', { mergedLabel: '不存在', target: '扎根理论' });
    expect(bad.statusCode).toBe(400);
  });

  it('rules a type: create then reject with a bad action', async () => {
    const created = await post('/api/v1/structure/types/ruling', { action: 'create', name: '理论建构型' });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toMatchObject({ action: 'create' });

    const duplicated = await post('/api/v1/structure/types/ruling', { action: 'create', name: '理论建构型' });
    expect(duplicated.statusCode).toBe(400);

    const badAction = await post('/api/v1/structure/types/ruling', { action: 'destroy', name: 'x' });
    expect(badAction.statusCode).toBe(400);

    const badTarget = await post('/api/v1/structure/types/ruling', {
      action: 'merge',
      name: '理论建构型',
      target: '不存在'
    });
    expect(badTarget.statusCode).toBe(400);
  });

  it('normalizes the closure map', async () => {
    const response = await post('/api/v1/structure/map/normalize');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ cycle: [] });
  });

  it('records an anchor and compares a blind score', async () => {
    const created = await post('/api/v1/structure/anchors', {
      id: 'anchor-1',
      title: '标杆',
      textType: '理论建构型',
      score: 8,
      rationale: '每一节都能看出承担了什么任务'
    });
    expect(created.statusCode).toBe(200);

    const tooShort = await post('/api/v1/structure/anchors', {
      id: 'anchor-2',
      title: '短理由',
      textType: '理论建构型',
      score: 5,
      rationale: '太短'
    });
    expect(tooShort.statusCode).toBe(400);

    const compared = await post('/api/v1/structure/anchors/compare', { anchorId: 'anchor-1', blindScore: 7 });
    expect(compared.statusCode).toBe(200);
    expect(compared.json()).toMatchObject({ diff: 1, pass: true });

    const missing = await post('/api/v1/structure/anchors/compare', { anchorId: 'nope', blindScore: 7 });
    expect(missing.statusCode).toBe(400);
  });
});
