import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { TOKEN_HEADER } from '@studianda/shared';
import { buildServer } from '../src/server.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';

/**
 * 失败待办：同 source 只留最新、最多 10 条、7 天 TTL；重试按 source 分派回原链。
 *
 * 重试会真的起一个后台任务（没配模型时会失败并重新落一条待办），
 * 所以这里只断言"入队成功 + 旧待办被清"，不赌异步结果。
 */

const root = mkdtempSync(join(tmpdir(), 'studianda-structure-pending-'));
const store = new Store(root);
const token = 'structure-pending-token';
const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
const headers = { [TOKEN_HEADER]: token };

afterAll(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

describe('structure pending store', () => {
  it('keeps only the latest item per source and increments attempts', () => {
    const first = store.recordStructureFailure({ source: 'doc-1', stage: 'model', error: '第一次失败' });
    const second = store.recordStructureFailure({ source: 'doc-1', stage: 'validate', error: '第二次失败' });
    expect(second).toBe(first);
    const items = store.listStructurePending();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: first, stage: 'validate', error: '第二次失败', attempts: 2 });
  });

  it('reads and deletes one item', () => {
    const id = store.recordStructureFailure({ source: 'proposal:tag-merge', stage: 'modeling', error: 'x' });
    expect(store.getStructurePending(id)).toMatchObject({ source: 'proposal:tag-merge' });
    expect(store.deleteStructurePending(id)).toBe(true);
    expect(store.deleteStructurePending(id)).toBe(false);
    expect(store.getStructurePending(id)).toBeNull();
  });

  it('prunes items older than the TTL', () => {
    const id = store.recordStructureFailure({ source: 'old-item', stage: 'model', error: '很久以前' });
    expect(store.pruneStructurePending(Date.now() + 8 * 24 * 60 * 60 * 1000)).toBeGreaterThanOrEqual(1);
    expect(store.getStructurePending(id)).toBeNull();
  });
});

describe('structure pending routes', () => {
  it('dismisses an item and 404s the second time', async () => {
    const id = store.recordStructureFailure({ source: 'dismiss-me', stage: 'model', error: 'x' });
    const first = await server.inject({ method: 'POST', url: `/api/v1/structure/pending/${id}/dismiss`, headers });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ ok: true });

    const second = await server.inject({ method: 'POST', url: `/api/v1/structure/pending/${id}/dismiss`, headers });
    expect(second.statusCode).toBe(404);
  });

  it('re-enqueues a model retry and clears the old item', async () => {
    const id = store.recordStructureFailure({ source: 'model:type:理论建构型', stage: 'modeling', error: '模型超时' });
    const response = await server.inject({ method: 'POST', url: `/api/v1/structure/pending/${id}/retry`, headers });
    expect(response.statusCode).toBe(200);
    expect(typeof response.json().taskId).toBe('string');
    expect(store.getStructurePending(id)).toBeNull();
  });

  it('404s on an unknown item and 400s when the source cannot be retried', async () => {
    const missing = await server.inject({ method: 'POST', url: '/api/v1/structure/pending/nope/retry', headers });
    expect(missing.statusCode).toBe(404);

    const id = store.recordStructureFailure({ source: 'not-a-document', stage: 'input', error: '文件没了' });
    const failed = await server.inject({ method: 'POST', url: `/api/v1/structure/pending/${id}/retry`, headers });
    expect(failed.statusCode).toBe(400);
    // 失败不删旧待办：用户还能看到原因。
    expect(store.getStructurePending(id)).not.toBeNull();
  });
});
