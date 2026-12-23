import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SecretStore } from '../src/secrets.js';
import { buildServer } from '../src/server.js';
import { Store } from '../src/store.js';

/**
 * 页边书签（schema 30）：
 * - 同一页允许多条；
 * - 剪裁/颜色/纹样是固定枚举，非法值拒绝；
 * - 页码必须在文献范围内；
 * - 只能操作自己文献的书签。
 */
const dataDir = mkdtempSync(path.join(tmpdir(), 'studianda-bookmarks-'));
const store = new Store(dataDir);
const secrets = new SecretStore();
const server = buildServer({ token: 'bookmark-token', version: 'test', store, secrets });
const headers = { 'x-studianda-token': 'bookmark-token' };
let documentId = '';

beforeAll(async () => {
  const pdf = await PDFDocument.create();
  for (let index = 0; index < 5; index += 1) pdf.addPage([300, 400]);
  const file = path.join(dataDir, 'book.pdf');
  writeFileSync(file, await pdf.save());
  documentId = (await store.importDocument(file)).id;
});

afterAll(async () => {
  await server.close();
  store.close();
  rmSync(dataDir, { recursive: true, force: true });
});

async function call(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  body?: Record<string, unknown>
): Promise<{ status: number; json: unknown }> {
  const response = await server.inject({
    method,
    url,
    headers,
    payload: body ?? {}
  });
  return { status: response.statusCode, json: response.json() };
}

describe('页边书签 API', () => {
  it('同一页可以有多条，按页与创建顺序返回', async () => {
    const first = await call('POST', `/api/v1/documents/${documentId}/bookmarks`, {
      page: 2,
      shape: 'A',
      color: 'celadon',
      pattern: 'ridge',
      label: '论证方法'
    });
    expect(first.status).toBe(200);
    const second = await call('POST', `/api/v1/documents/${documentId}/bookmarks`, {
      page: 2,
      shape: 'E',
      color: 'vermilion',
      pattern: 'line',
      label: '待查证'
    });
    expect(second.status).toBe(200);
    const third = await call('POST', `/api/v1/documents/${documentId}/bookmarks`, {
      page: 1,
      shape: 'C',
      color: 'indigo',
      pattern: 'wave'
    });
    expect(third.status).toBe(200);

    const listed = await call('GET', `/api/v1/documents/${documentId}/bookmarks`);
    expect(listed.status).toBe(200);
    const bookmarks = (listed.json as { bookmarks: Array<{ page: number; label: string }> })
      .bookmarks;
    expect(bookmarks.map((bookmark) => bookmark.page)).toEqual([1, 2, 2]);
  });

  it('可以改剪裁/颜色/纹样/标签', async () => {
    const listed = await call('GET', `/api/v1/documents/${documentId}/bookmarks`);
    const target = (listed.json as { bookmarks: Array<{ id: string; page: number }> }).bookmarks
      .find((bookmark) => bookmark.page === 1);
    expect(target).toBeTruthy();
    const updated = await call(
      'PATCH',
      `/api/v1/documents/${documentId}/bookmarks/${target!.id}`,
      { shape: 'D', color: 'amber', pattern: 'leaf', label: '想法' }
    );
    expect(updated.status).toBe(200);
    expect(updated.json).toMatchObject({
      page: 1,
      shape: 'D',
      color: 'amber',
      pattern: 'leaf',
      label: '想法'
    });
  });

  it('拒绝非法页码与非法样式', async () => {
    const badPage = await call('POST', `/api/v1/documents/${documentId}/bookmarks`, {
      page: 99
    });
    expect(badPage.status).toBe(400);
    const badShape = await call('POST', `/api/v1/documents/${documentId}/bookmarks`, {
      page: 1,
      shape: 'Z'
    });
    expect(badShape.status).toBe(400);
    const badColor = await call('POST', `/api/v1/documents/${documentId}/bookmarks`, {
      page: 1,
      color: 'red'
    });
    expect(badColor.status).toBe(400);
  });

  it('不存在的文献/书签返回 404', async () => {
    const missingDoc = await call('GET', '/api/v1/documents/not-a-doc/bookmarks');
    expect(missingDoc.status).toBe(404);
    const missingBookmark = await call(
      'DELETE',
      `/api/v1/documents/${documentId}/bookmarks/not-a-bookmark`
    );
    expect(missingBookmark.status).toBe(404);
  });

  it('删除后列表里不再出现', async () => {
    const listed = await call('GET', `/api/v1/documents/${documentId}/bookmarks`);
    const target = (listed.json as { bookmarks: Array<{ id: string }> }).bookmarks[0]!;
    const removed = await call(
      'DELETE',
      `/api/v1/documents/${documentId}/bookmarks/${target.id}`
    );
    expect(removed.status).toBe(200);
    const after = await call('GET', `/api/v1/documents/${documentId}/bookmarks`);
    expect(
      (after.json as { bookmarks: Array<{ id: string }> }).bookmarks.some(
        (bookmark) => bookmark.id === target.id
      )
    ).toBe(false);
  });

  it('彻底删除文献时书签一并清理', async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage([300, 400]);
    const file = path.join(dataDir, 'purged.pdf');
    writeFileSync(file, await pdf.save());
    const document = await store.importDocument(file);
    store.createBookmark(document.id, { page: 1, label: '临时' });
    store.deleteDocument(document.id);
    store.purgeDocument(document.id, document.name);
    expect(store.listBookmarks(document.id)).toEqual([]);
  });
});
