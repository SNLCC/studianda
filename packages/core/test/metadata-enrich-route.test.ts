import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { buildServer } from '../src/server.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';

const token = 'enrich-test-token';
const root = mkdtempSync(path.join(tmpdir(), 'studianda-enrich-route-'));
const store = new Store(root);
const secrets = new SecretStore();
const server = buildServer({ token, version: 'test', store, secrets });
let docId = '';

async function setupDocument() {
  const pdf = await PDFDocument.create();
  pdf.addPage([300, 400]).drawText('Enrich route fixture', { x: 40, y: 350, size: 16 });
  const file = path.join(root, 'fixture.pdf');
  writeFileSync(file, await pdf.save());
  docId = (await store.importDocument(file, '补全测试.pdf', true)).id;
  store.updateDocument(docId, { name: '用户手改的标题', publication: '手改出版社' });
}

function crossrefResponse() {
  return new Response(JSON.stringify({ message: {
    DOI: '10.5555/route.example',
    type: 'book',
    title: ['Crossref 返回的标题'],
    author: [{ given: 'Alex', family: 'Example' }],
    publisher: 'Crossref 返回的出版社',
    'published-print': { 'date-parts': [[2021]] },
    abstract: '不应读取的摘要'
  } }), { status: 200, headers: { 'content-type': 'application/json' } });
}

afterAll(async () => {
  await server.close();
  store.close();
  rmSync(root, { recursive: true, force: true });
});
afterEach(() => vi.unstubAllGlobals());

describe('POST /documents/:id/enrich-doi（最小取数 + 单次触发 + 失败不改）', () => {
  it('只按 DOI 请求 Crossref 一次，带可识别 UA、不发送邮箱；manual 字段不被覆盖', async () => {
    if (!docId) await setupDocument();
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> });
      return crossrefResponse();
    }));
    const response = await server.inject({
      method: 'POST',
      url: `/api/v1/documents/${docId}/enrich-doi`,
      headers: { 'x-studianda-token': token },
      // 即使旧客户端还传 mailto，服务端也不再转发。
      payload: { doi: 'https://doi.org/10.5555/ROUTE.EXAMPLE', mailto: 'should-not-send@example.com' }
    });
    expect(response.statusCode).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.crossref.org/works/10.5555%2Froute.example');
    expect(calls[0]!.url).not.toContain('mailto');
    expect(calls[0]!.url).not.toContain('example.com');
    expect(calls[0]!.headers['User-Agent']).toMatch(/^Studianda\/\S+ \(https:\/\/github\.com\/SNLCC\/studianda\)$/);
    expect(calls[0]!.headers.Accept).toBe('application/json');
    const doc = store.getDocument(docId)!;
    expect(doc.name).toBe('用户手改的标题'); // manual 永不覆盖
    expect(doc.publication).toBe('手改出版社');
    expect(doc.year).toBe('2021'); // 空字段才可补全
    expect(JSON.stringify(doc)).not.toContain('不应读取的摘要');
  });

  it('Crossref 失败返回中文错误且不修改文献；一次点击只发起一次请求（404 不重试）', async () => {
    if (!docId) await setupDocument();
    const before = JSON.stringify(store.getDocument(docId));
    const fetchMock = vi.fn(async () => new Response('not found', { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    const response = await server.inject({
      method: 'POST',
      url: `/api/v1/documents/${docId}/enrich-doi`,
      headers: { 'x-studianda-token': token },
      payload: { doi: '10.5555/missing-route' }
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toContain('没有收录');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(store.getDocument(docId))).toBe(before);
  });
});
