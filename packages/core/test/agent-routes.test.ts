import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterAll, describe, expect, it } from 'vitest';
import { TOKEN_HEADER } from '@studianda/shared';
import { buildServer } from '../src/server.js';
import { agentOcrApprovals } from '../src/server/agent-ocr.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';

const root = mkdtempSync(path.join(tmpdir(), 'studianda-agent-routes-'));
const token = 'agent-routes-token';
afterAll(() => rmSync(root, { recursive: true, force: true }));

async function makePdf(pageTexts: string[] = ['Agent route fixture']): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  for (const text of pageTexts) {
    const page = pdf.addPage([300, 400]);
    if (text) page.drawText(text, { x: 40, y: 350, size: 18 });
  }
  return pdf.save();
}

describe('agent scope, tools and changesets', () => {
  it('requires a scope, then serves scoped read tools', async () => {
    const dir = path.join(root, 'library');
    mkdirSync(dir, { recursive: true });
    const store = new Store(dir);
    const pdf = path.join(root, 'fixture.pdf');
    writeFileSync(pdf, await makePdf());
    const document = await store.importDocument(pdf, 'fixture.pdf', true);
    const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
    const headers = { [TOKEN_HEADER]: token };

    try {
      const denied = await server.inject({ method: 'GET', url: '/api/v1/agent/capabilities?agent=test', headers });
      expect(denied.statusCode).toBe(403);

      const requested = await server.inject({
        method: 'POST', url: '/api/v1/agent/scope/request', headers,
        payload: { agentName: 'test', documentIds: [document.id], caps: ['read', 'write', 'organize'] },
      });
      expect(requested.statusCode).toBe(200);
      expect(requested.json().status).toBe('pending');
      const requestId = requested.json().requestId as string;
      const approved = await server.inject({ method: 'POST', url: `/api/v1/agent/grants/${requestId}/approve`, headers });
      expect(approved.statusCode).toBe(200);
      expect(approved.json().grant.caps).toEqual(['read', 'write', 'organize']);

      const caps = await server.inject({ method: 'GET', url: '/api/v1/agent/capabilities?agent=test', headers });
      expect(caps.statusCode).toBe(200);
      expect(caps.json().capabilities.some((item: { tool: string; action: string }) => item.tool === 'library' && item.action === 'list')).toBe(true);

      const list = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'test', tool: 'library', action: 'list', args: {} },
      });
      expect(list.statusCode).toBe(200);
      expect(list.json().ok).toBe(true);
      expect(list.json().data.map((item: { id: string }) => item.id)).toEqual([document.id]);

      const get = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'test', tool: 'library', action: 'get', args: { documentId: document.id } },
      });
      expect(get.statusCode).toBe(200);
      expect(get.json().data.id).toBe(document.id);

      const pageLines = await store.getPageLines(document.id, 1);
      expect(pageLines.length).toBeGreaterThan(0);

      const searched = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'test', tool: 'library', action: 'search', args: { query: 'Agent' } }
      });
      expect(searched.statusCode).toBe(200);
      const hits = searched.json().data as Array<{ page?: number; lineStart?: number; lineEnd?: number }>;
      expect(hits.length).toBeGreaterThan(0);
      expect(hits[0]?.lineStart).toBeGreaterThanOrEqual(1);
      expect(hits[0]?.lineEnd).toBeGreaterThanOrEqual(hits[0]?.lineStart ?? 0);


      const outOfScope = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'test', tool: 'library', action: 'get', args: { documentId: 'other' } },
      });
      expect(outOfScope.statusCode).toBe(403);
      expect(outOfScope.json().error).toBe('not_in_scope');

      const preview = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'test', tool: 'organize', action: 'preview', args: { changeType: 'tags', targets: [{ documentId: document.id, tags: ['ai-tag'] }] } },
      });
      expect(preview.statusCode).toBe(200);
      expect(preview.json().data.changes[0].after.tags).toEqual(['ai-tag']);

      const apply = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'test', tool: 'organize', action: 'apply', args: { changeType: 'tags', targets: [{ documentId: document.id, tags: ['ai-tag'] }] } },
      });
      expect(apply.statusCode).toBe(200);
      const operationId = apply.json().data.operationId as string;
      expect(operationId).toBeTruthy();
      expect(store.getDocument(document.id)?.tags).toContain('ai-tag');

      const operations = await server.inject({ method: 'GET', url: '/api/v1/agent/operations', headers });
      expect(operations.statusCode).toBe(200);
      expect(operations.json().operations.some((item: { id: string }) => item.id === operationId)).toBe(true);

      const createdNote = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'test', tool: 'notes', action: 'create', args: { documentId: document.id, page: 1, content: 'undo me' } },
      });
      expect(createdNote.statusCode).toBe(200);
      const noteId = createdNote.json().data.id as string;
      const noteOps = await server.inject({ method: 'GET', url: '/api/v1/agent/operations', headers });
      const noteOp = noteOps.json().operations.find((item: { tool: string; action: string }) => item.tool === 'notes' && item.action === 'create');
      expect(noteOp).toBeTruthy();
      const undoNote = await server.inject({ method: 'POST', url: '/api/v1/agent/operations/' + noteOp.id + '/undo', headers });
      expect(undoNote.statusCode).toBe(200);
      const missing = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'test', tool: 'notes', action: 'get', args: { id: noteId } },
      });
      expect(missing.statusCode).toBe(404);
      const undo = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'test', tool: 'organize', action: 'undo', args: { operationId } },
      });
      expect(undo.statusCode).toBe(200);
      expect(store.getDocument(document.id)?.tags ?? []).not.toContain('ai-tag');

    } finally {
      await server.close();
      store.close();
    }
  });

  it('reports OCR coverage and page text sources, and enforces the granted page range for OCR', async () => {
    const dir = path.join(root, 'ocr-visibility');
    mkdirSync(dir, { recursive: true });
    const store = new Store(dir);
    const pdf = path.join(root, 'scanned.pdf');
    writeFileSync(pdf, await makePdf(['First page text', '']));
    const document = await store.importDocument(pdf, 'scanned.pdf', true);
    // 第 2 页是纯图页：写入一条 OCR 记录，模拟「扫描页已经识别过」。
    store.cacheOcrPage(document.id, 2, '第二页识别文字', []);
    const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
    const headers = { [TOKEN_HEADER]: token };
    const grant = async (agentName: string, page: number, pageEnd: number): Promise<void> => {
      const requested = await server.inject({
        method: 'POST', url: '/api/v1/agent/scope/request', headers,
        payload: { agentName, documentIds: [document.id], caps: ['read'], page, pageEnd },
      });
      expect(requested.statusCode).toBe(200);
      await server.inject({ method: 'POST', url: `/api/v1/agent/grants/${requested.json().requestId}/approve`, headers });
    };
    try {
      await grant('ocr-agent', 1, 2);
      const pages = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'ocr-agent', tool: 'library', action: 'pages', args: { documentId: document.id, page: 1, pages: 2 } },
      });
      expect(pages.statusCode).toBe(200);
      const data = pages.json().data as {
        pages: Array<{ page: number; textSource: string }>;
        ocr: { totalPages: number; ocrPages: number; pendingPages: number; status: string };
      };
      expect(data.pages.map((item) => [item.page, item.textSource])).toEqual([
        [1, 'native'],
        [2, 'ocr'],
      ]);
      expect(data.ocr).toMatchObject({ totalPages: 2, ocrPages: 1, pendingPages: 1, status: 'partial' });

      const get = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'ocr-agent', tool: 'library', action: 'get', args: { documentId: document.id } },
      });
      expect(get.json().data.ocr).toMatchObject({ ocrPages: 1, pendingPages: 1, status: 'partial' });

      const list = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'ocr-agent', tool: 'library', action: 'list', args: {} },
      });
      expect(list.json().data[0].ocr).toMatchObject({ pendingPages: 1, status: 'partial' });

      // 页范围授权是识别（尤其远端识别会外发页面图像）的边界：只批第 1 页时不能识别第 2 页。
      await grant('ocr-restricted', 1, 1);
      const denied = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'ocr-restricted', tool: 'compute', action: 'ocr', args: { documentId: document.id, page: 2 } },
      });
      expect(denied.statusCode).toBe(403);
      expect(denied.json().error).toBe('not_in_scope');
    } finally {
      await server.close();
      store.close();
    }
  });

  it('asks the user before a remote OCR range and never uploads when denied', async () => {
    const dir = path.join(root, 'ocr-approval');
    mkdirSync(dir, { recursive: true });
    const store = new Store(dir);
    // MinerU 轻量解析：需要 allow_remote；这一步只验证确认流程，拒绝时不会走到上传。
    store.updateSettings({ 'parsing.mode': 'mineru_agent', 'parsing.allow_remote': 'true' });
    const pdf = path.join(root, 'remote-ocr.pdf');
    writeFileSync(pdf, await makePdf(['First page text']));
    const document = await store.importDocument(pdf, 'remote-ocr.pdf', true);
    const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
    const headers = { [TOKEN_HEADER]: token };
    try {
      const requested = await server.inject({
        method: 'POST', url: '/api/v1/agent/scope/request', headers,
        payload: { agentName: 'ocr-remote', documentIds: [document.id], caps: ['read'] },
      });
      await server.inject({ method: 'POST', url: `/api/v1/agent/grants/${requested.json().requestId}/approve`, headers });

      // 策略 B1：工具调用立即返回「需要确认」，不占用宿主的 MCP 工具超时。
      const toolCall = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'ocr-remote', tool: 'compute', action: 'ocr', args: { documentId: document.id, page: 1 } },
      });
      expect(toolCall.statusCode).toBe(200);
      const firstCall = toolCall.json().data as { status: string; requestId: string };
      expect(firstCall.status).toBe('approval_required');

      const list = await server.inject({ method: 'GET', url: '/api/v1/agent/ocr-requests', headers });
      const pending = (list.json().requests as Array<Record<string, unknown>>)[0];
      expect(pending).toMatchObject({
        id: firstCall.requestId,
        agentName: 'ocr-remote',
        documentId: document.id,
        pageStart: 1,
        pageEnd: 1,
        pageCount: 1,
        mode: 'mineru_agent',
        engineLabel: 'MinerU 轻量解析',
        destination: 'mineru.net',
        status: 'pending',
      });
      const otherAgent = await server.inject({ method: 'GET', url: '/api/v1/agent/ocr-requests?agent=someone-else', headers });
      expect(otherAgent.json().requests).toHaveLength(0);

      const denied = await server.inject({
        method: 'POST', url: '/api/v1/agent/ocr-requests/' + String(pending?.id) + '/deny', headers,
      });
      expect(denied.statusCode).toBe(200);
      expect(denied.json().request.status).toBe('denied');

      // 助手在冷却期内重试：直接拿到 denied，不再弹新卡，也不会开始识别。
      const retry = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'ocr-remote', tool: 'compute', action: 'ocr', args: { documentId: document.id, page: 1 } },
      });
      expect(retry.statusCode).toBe(200);
      expect(retry.json().data.status).toBe('denied');
      const after = await server.inject({ method: 'GET', url: '/api/v1/agent/ocr-requests', headers });
      const afterRequests = after.json().requests as Array<{ status: string }>;
      expect(afterRequests).toHaveLength(1);
      expect(afterRequests[0]?.status).toBe('denied');
    } finally {
      agentOcrApprovals.reset();
      await server.close();
      store.close();
    }
  });

  it('cancels pending OCR requests when the host cancels the tool call', async () => {
    const dir = path.join(root, 'ocr-cancel');
    mkdirSync(dir, { recursive: true });
    const store = new Store(dir);
    store.updateSettings({ 'parsing.mode': 'mineru_agent', 'parsing.allow_remote': 'true' });
    const pdf = path.join(root, 'cancel-ocr.pdf');
    writeFileSync(pdf, await makePdf(['First page text']));
    const document = await store.importDocument(pdf, 'cancel-ocr.pdf', true);
    const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
    const headers = { [TOKEN_HEADER]: token };
    try {
      const requested = await server.inject({
        method: 'POST', url: '/api/v1/agent/scope/request', headers,
        payload: { agentName: 'ocr-cancel', documentIds: [document.id], caps: ['read'] },
      });
      await server.inject({ method: 'POST', url: `/api/v1/agent/grants/${requested.json().requestId}/approve`, headers });

      const call = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'ocr-cancel', tool: 'compute', action: 'ocr', args: { documentId: document.id, page: 1 } },
      });
      expect(call.json().data.status).toBe('approval_required');

      const cancelled = await server.inject({
        method: 'POST', url: '/api/v1/agent/ocr-requests/cancel', headers,
        payload: { agentName: 'ocr-cancel' },
      });
      expect(cancelled.statusCode).toBe(200);
      expect(cancelled.json().cancelled).toBe(1);

      const list = await server.inject({ method: 'GET', url: '/api/v1/agent/ocr-requests?agent=ocr-cancel', headers });
      const requests = list.json().requests as Array<{ status: string }>;
      expect(requests).toHaveLength(1);
      expect(requests[0]?.status).toBe('cancelled');

      const retry = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'ocr-cancel', tool: 'compute', action: 'ocr', args: { documentId: document.id, page: 1 } },
      });
      expect(retry.json().data.status).toBe('cancelled');
    } finally {
      agentOcrApprovals.reset();
      await server.close();
      store.close();
    }
  });

  it('runs remote OCR after approval and writes the result into page text', async () => {
    const dir = path.join(root, 'ocr-approved');
    mkdirSync(dir, { recursive: true });
    const store = new Store(dir);
    // 本机假视觉模型：确认不是唯一的门槛，批准后要真的把页面图像发出去并落库。
    const requests: string[] = [];
    const modelServer = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk) => { body += chunk; });
      request.on('end', () => {
        requests.push(body);
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ choices: [{ message: { content: '视觉识别出的整页文字' } }] }));
      });
    });
    await new Promise<void>((resolve) => modelServer.listen(0, '127.0.0.1', () => resolve()));
    const port = (modelServer.address() as AddressInfo).port;
    store.updateSettings({
      'parsing.mode': 'provider_vision',
      'agent.providers': JSON.stringify([{
        id: 'localvision',
        name: '本地视觉',
        base_url: 'http://127.0.0.1:' + port + '/v1',
        api_type: 'openai',
        auth_type: 'api_key',
        models: [{ id: 'vlm', name: 'vlm', capabilities: ['vision'] }],
      }]),
      'agent.model.tasks': JSON.stringify({ vision: 'localvision|vlm' }),
    });
    const pdf = path.join(root, 'approved-ocr.pdf');
    writeFileSync(pdf, await makePdf(['First page text']));
    const document = await store.importDocument(pdf, 'approved-ocr.pdf', true);
    const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
    const headers = { [TOKEN_HEADER]: token };
    try {
      const requested = await server.inject({
        method: 'POST', url: '/api/v1/agent/scope/request', headers,
        payload: { agentName: 'ocr-approved', documentIds: [document.id], caps: ['read'] },
      });
      await server.inject({ method: 'POST', url: `/api/v1/agent/grants/${requested.json().requestId}/approve`, headers });

      const toolCall = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'ocr-approved', tool: 'compute', action: 'ocr', args: { documentId: document.id, page: 1 } },
      });
      expect(toolCall.statusCode).toBe(200);
      const firstCall = toolCall.json().data as { status: string; requestId: string };
      expect(firstCall.status).toBe('approval_required');
      // 批准前没有任何上传。
      expect(requests).toHaveLength(0);

      const list = await server.inject({ method: 'GET', url: '/api/v1/agent/ocr-requests', headers });
      const pending = (list.json().requests as Array<Record<string, unknown>>)[0];
      expect(pending).toMatchObject({
        id: firstCall.requestId,
        mode: 'provider_vision',
        destination: '127.0.0.1:' + port,
        status: 'pending',
      });
      expect(String(pending?.engineLabel)).toContain('本地视觉');

      const approved = await server.inject({
        method: 'POST', url: '/api/v1/agent/ocr-requests/' + String(pending?.id) + '/approve', headers,
      });
      expect(approved.statusCode).toBe(200);

      // 批准后 Core 在后台识别，界面/助手轮询到 done。
      let done: Record<string, unknown> | undefined;
      for (let attempt = 0; attempt < 200 && !done; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        const status = await server.inject({ method: 'GET', url: '/api/v1/agent/ocr-requests', headers });
        done = (status.json().requests as Array<Record<string, unknown>>).find((request) => request.status === 'done');
      }
      expect(done).toMatchObject({ status: 'done', engine: expect.stringContaining('provider_vision') });
      expect(requests).toHaveLength(1);
      expect(requests[0]).toContain('data:image/png;base64,');

      // 助手再次调用同一页范围：直接返回缓存文字，不重复上传。
      const retry = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'ocr-approved', tool: 'compute', action: 'ocr', args: { documentId: document.id, page: 1 } },
      });
      expect(retry.statusCode).toBe(200);
      const data = retry.json().data as {
        status: string;
        approved: boolean;
        auto: boolean;
        engine: string;
        pages: Array<{ page: number; text: string }>;
      };
      expect(data.status).toBe('done');
      expect(data.approved).toBe(true);
      expect(data.auto).toBe(false);
      expect(data.engine).toContain('provider_vision');
      expect(data.pages).toEqual([{ page: 1, text: '视觉识别出的整页文字' }]);
      expect(requests).toHaveLength(1);

      const pages = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'ocr-approved', tool: 'library', action: 'pages', args: { documentId: document.id } },
      });
      expect((pages.json().data as { pages: Array<{ textSource: string; text: string }> }).pages[0]).toMatchObject({
        textSource: 'ocr',
        text: '视觉识别出的整页文字',
      });
    } finally {
      agentOcrApprovals.reset();
      await server.close();
      store.close();
      await new Promise<void>((resolve) => modelServer.close(() => resolve()));
    }
  });

  it('keeps reader, research assistant, and external MCP grants isolated', async () => {
    const dir = path.join(root, 'isolated-grants');
    mkdirSync(dir, { recursive: true });
    const store = new Store(dir);
    const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
    const headers = { [TOKEN_HEADER]: token };
    try {
      const request = async (agentName: string) => {
        const response = await server.inject({
          method: 'POST', url: '/api/v1/agent/scope/request', headers,
          payload: { agentName, caps: ['read'] },
        });
        expect(response.statusCode).toBe(200);
        return response.json().requestId as string;
      };
      const readerRequest = await request('test-agent-reader');
      const assistantRequest = await request('test-agent-workspace');
      const externalRequest = await request('studianda-mcp-bridge');

      const readerCaps = await server.inject({ method: 'GET', url: '/api/v1/agent/capabilities?agent=test-agent-reader', headers });
      expect(readerCaps.statusCode).toBe(403);
      const assistantCaps = await server.inject({ method: 'GET', url: '/api/v1/agent/capabilities?agent=test-agent-workspace', headers });
      expect(assistantCaps.statusCode).toBe(403);

      await server.inject({ method: 'POST', url: '/api/v1/agent/grants/' + readerRequest + '/approve', headers });
      const readerGranted = await server.inject({ method: 'GET', url: '/api/v1/agent/capabilities?agent=test-agent-reader', headers });
      expect(readerGranted.statusCode).toBe(200);
      const assistantStillPending = await server.inject({ method: 'GET', url: '/api/v1/agent/capabilities?agent=test-agent-workspace', headers });
      expect(assistantStillPending.statusCode).toBe(403);
      const externalStillPending = await server.inject({ method: 'GET', url: '/api/v1/agent/capabilities?agent=studianda-mcp-bridge', headers });
      expect(externalStillPending.statusCode).toBe(403);

      await server.inject({ method: 'POST', url: '/api/v1/agent/grants/' + assistantRequest + '/approve', headers });
      await server.inject({ method: 'POST', url: '/api/v1/agent/grants/' + externalRequest + '/approve', headers });
      const grants = await server.inject({ method: 'GET', url: '/api/v1/agent/grants', headers });
      expect(grants.statusCode).toBe(200);
      const names = (grants.json().grants as Array<{ agentName: string; status: string }>)
        .filter((grant) => grant.status === 'granted')
        .map((grant) => grant.agentName);
      expect(names).toEqual(expect.arrayContaining(['test-agent-reader', 'test-agent-workspace', 'studianda-mcp-bridge']));
    } finally {
      await server.close();
      store.close();
    }
  });

  it('persists a granted scope across Core restarts', async () => {
    const dir = path.join(root, 'restart');
    mkdirSync(dir, { recursive: true });
    const store = new Store(dir);
    const headers = { [TOKEN_HEADER]: token };
    const first = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
    try {
      const requested = await first.inject({
        method: 'POST', url: '/api/v1/agent/scope/request', headers,
        payload: { agentName: 'restart-agent', caps: ['read'] },
      });
      expect(requested.statusCode).toBe(200);
      const approved = await first.inject({ method: 'POST', url: `/api/v1/agent/grants/${requested.json().requestId}/approve`, headers });
      expect(approved.statusCode).toBe(200);
    } finally {
      await first.close();
    }
    const second = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
    try {
      const caps = await second.inject({ method: 'GET', url: '/api/v1/agent/capabilities?agent=restart-agent', headers });
      expect(caps.statusCode).toBe(200);
      expect(caps.json().scope.agentName).toBe('restart-agent');
    } finally {
      await second.close();
      store.close();
    }
  });

  it('validates the answer-mode request and falls back when no compute model is configured', async () => {
    const dir = path.join(root, 'answer-mode');
    mkdirSync(dir, { recursive: true });
    const store = new Store(dir);
    const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
    const headers = { [TOKEN_HEADER]: token };
    try {
      const empty = await server.inject({
        method: 'POST', url: '/api/v1/agent/answer-mode', headers,
        payload: { question: '   ' }
      });
      expect(empty.statusCode).toBe(400);

      const noModel = await server.inject({
        method: 'POST', url: '/api/v1/agent/answer-mode', headers,
        payload: { question: '这篇文献说了什么', signals: { pointsToLiterature: true } }
      });
      expect(noModel.statusCode).toBe(503);
      expect(noModel.json().error).toBe('model_unavailable');

      const emptyJudge = await server.inject({
        method: 'POST', url: '/api/v1/agent/claim-support', headers, payload: { items: [] }
      });
      expect(emptyJudge.statusCode).toBe(400);

      const noModelJudge = await server.inject({
        method: 'POST', url: '/api/v1/agent/claim-support', headers,
        payload: { items: [{ claim: '示例合成数据：共 128 条', quote: '示例合成数据：共 128 条测试记录' }] }
      });
      expect(noModelJudge.statusCode).toBe(503);
      expect(noModelJudge.json().error).toBe('model_unavailable');

    } finally {
      await server.close();
      store.close();
    }
  });

  it('权限自动判定接口缺少模型时回退人工审批，不自动放行', async () => {
    const dir = path.join(root, 'permission-fallback');
    mkdirSync(dir, { recursive: true });
    const store = new Store(dir);
    const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
    const headers = { [TOKEN_HEADER]: token };
    try {
      const result = await server.inject({
        method: 'POST',
        url: '/api/v1/agent/permission/evaluate',
        headers,
        payload: {
          userMessages: ['帮我阅读当前文献'],
          permission: { kind: 'scope', title: '整库写入权限', caps: ['read', 'write'] }
        }
      });
      expect(result.statusCode).toBe(200);
      expect(result.json()).toMatchObject({ ok: false, decision: 'review' });
      expect(result.json().reason).toContain('人工审批');
      const invalid = await server.inject({
        method: 'POST',
        url: '/api/v1/agent/permission/evaluate',
        headers,
        payload: { userMessages: [], permission: { kind: 'pi', title: '' } }
      });
      expect(invalid.statusCode).toBe(200);
      expect(invalid.json()).toMatchObject({ decision: 'review' });
    } finally {
      await server.close();
      store.close();
    }
  });
});
describe('agent：灵感工具', () => {
  it('kind=idea 写入收件箱、list 可按 kind/ideaStatus 过滤；文档范围不能写独立灵感', async () => {
    const dir = path.join(root, 'ideas');
    mkdirSync(dir, { recursive: true });
    const store = new Store(dir);
    const pdf = path.join(root, 'ideas-fixture.pdf');
    writeFileSync(pdf, await makePdf());
    const document = await store.importDocument(pdf, 'fixture.pdf', true);
    const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
    const headers = { [TOKEN_HEADER]: token };
    try {
      const requested = await server.inject({
        method: 'POST', url: '/api/v1/agent/scope/request', headers,
        payload: { agentName: 'test', documentIds: [document.id], caps: ['read', 'write'] }
      });
      const requestId = requested.json().requestId as string;
      await server.inject({ method: 'POST', url: `/api/v1/agent/grants/${requestId}/approve`, headers });

      const created = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: {
          agentName: 'test',
          tool: 'notes',
          action: 'create',
          args: { documentId: document.id, page: 1, content: '灵光一现', kind: 'idea' }
        }
      });
      expect(created.statusCode).toBe(200);
      const idea = created.json().data as { id: string; kind: string; ideaStatus: string; origin: string };
      expect(idea.kind).toBe('idea');
      expect(idea.ideaStatus).toBe('inbox');
      expect(idea.origin).toBe('ai');

      const listed = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'test', tool: 'notes', action: 'list', args: { kind: 'idea', ideaStatus: 'inbox' } }
      });
      expect(listed.statusCode).toBe(200);
      expect((listed.json().data as Array<{ id: string }>).some((note) => note.id === idea.id)).toBe(true);

      // 绑定文献范围的 agent 不能写独立灵感（scope 边界不因 kind 放开）。
      const standalone = await server.inject({
        method: 'POST', url: '/api/v1/agent/tools', headers,
        payload: { agentName: 'test', tool: 'notes', action: 'create', args: { content: '范围外独立灵感', kind: 'idea' } }
      });
      expect(standalone.statusCode).toBe(403);
      expect(standalone.json().error).toBe('not_in_scope');

      // 写入进「变更」并可撤销。
      const operations = await server.inject({ method: 'GET', url: '/api/v1/agent/operations', headers });
      const operation = (operations.json().operations as Array<{ id: string; tool: string; action: string }>)
        .find((item) => item.tool === 'notes' && item.action === 'create');
      expect(operation).toBeTruthy();
      const undone = await server.inject({
        method: 'POST', url: `/api/v1/agent/operations/${operation?.id}/undo`, headers
      });
      expect(undone.statusCode).toBe(200);
      expect(store.getNote(idea.id)).toBeNull();
    } finally {
      await server.close();
      store.close();
    }
  });
});

describe('agent scope reading position', () => {
  it('单文献 scope 返回 readingPosition，并随 currentPage 变化；多文献/全库为 null', async () => {
    const dir = path.join(root, 'reading-position');
    mkdirSync(dir, { recursive: true });
    const store = new Store(dir);
    const pdfOne = path.join(root, 'reading-a.pdf');
    const pdfTwo = path.join(root, 'reading-b.pdf');
    writeFileSync(pdfOne, await makePdf(['Page one', 'Page two', 'Page three']));
    writeFileSync(pdfTwo, await makePdf(['Another paper']));
    const first = await store.importDocument(pdfOne, 'reading-a.pdf', true);
    const second = await store.importDocument(pdfTwo, 'reading-b.pdf', true);
    store.updateDocument(first.id, { currentPage: 2 });
    const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
    const headers = { [TOKEN_HEADER]: token };

    try {
      const request = await server.inject({
        method: 'POST',
        url: '/api/v1/agent/scope/request',
        headers,
        payload: { agentName: 'reader', documentIds: [first.id], caps: ['read'] }
      });
      expect(request.statusCode).toBe(200);
      await server.inject({
        method: 'POST',
        url: `/api/v1/agent/grants/${request.json().requestId as string}/approve`,
        headers
      });

      const scoped = await server.inject({
        method: 'GET',
        url: '/api/v1/agent/scope?agent=reader',
        headers
      });
      expect(scoped.statusCode).toBe(200);
      expect(scoped.json().readingPosition).toEqual({
        documentId: first.id,
        page: 2,
        title: 'reading-a.pdf'
      });

      // 阅读器换页会把 current_page 落库：下一次 scope.get 应拿到新页码。
      store.updateDocument(first.id, { currentPage: 3 });
      const afterPageTurn = await server.inject({
        method: 'GET',
        url: '/api/v1/agent/scope?agent=reader',
        headers
      });
      expect(afterPageTurn.json().readingPosition.page).toBe(3);

      // 多文献 scope 没有唯一当前页。
      const multi = await server.inject({
        method: 'POST',
        url: '/api/v1/agent/scope/request',
        headers,
        payload: { agentName: 'multi', documentIds: [first.id, second.id], caps: ['read'] }
      });
      await server.inject({
        method: 'POST',
        url: `/api/v1/agent/grants/${multi.json().requestId as string}/approve`,
        headers
      });
      const multiScope = await server.inject({
        method: 'GET',
        url: '/api/v1/agent/scope?agent=multi',
        headers
      });
      expect(multiScope.json().readingPosition).toBeNull();

      // 全库 scope（不指定文献）同样为 null。
      const libraryWide = await server.inject({
        method: 'POST',
        url: '/api/v1/agent/scope/request',
        headers,
        payload: { agentName: 'library-wide', caps: ['read'] }
      });
      await server.inject({
        method: 'POST',
        url: `/api/v1/agent/grants/${libraryWide.json().requestId as string}/approve`,
        headers
      });
      const libraryScope = await server.inject({
        method: 'GET',
        url: '/api/v1/agent/scope?agent=library-wide',
        headers
      });
      expect(libraryScope.json().readingPosition).toBeNull();
    } finally {
      await server.close();
      store.close();
    }
  });

  it('auto-grants read-only scope for the built-in assistant only', async () => {
    const dir = path.join(root, 'auto-grant');
    mkdirSync(dir, { recursive: true });
    const store = new Store(dir);
    const pdf = path.join(root, 'auto-grant.pdf');
    writeFileSync(pdf, await makePdf());
    const document = await store.importDocument(pdf, 'auto-grant.pdf', true);
    const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
    const headers = { [TOKEN_HEADER]: token };

    try {
      // 内置助手（--internal）+ 只读：直接 granted，不再等用户批准。
      const internalRead = await server.inject({
        method: 'POST',
        url: '/api/v1/agent/scope/request',
        headers,
        payload: { agentName: 'pi', documentIds: [document.id], locator: { kind: 'document' }, caps: ['read'], internal: true }
      });
      expect(internalRead.statusCode).toBe(200);
      expect(internalRead.json().status).toBe('granted');
      expect(internalRead.json().scope.status).toBe('granted');
      const readScope = await server.inject({ method: 'GET', url: '/api/v1/agent/scope?agent=pi', headers });
      expect(readScope.statusCode).toBe(200);
      expect(readScope.json().scope.caps).toEqual(['read']);

      // 没有 internal 标记（外部 MCP 客户端）仍必须人工批准。
      const externalRead = await server.inject({
        method: 'POST',
        url: '/api/v1/agent/scope/request',
        headers,
        payload: { agentName: 'external', documentIds: [document.id], caps: ['read'] }
      });
      expect(externalRead.json().status).toBe('pending');
      // bridge 轮询必须能看到 pending，才能继续等待用户批准；批准后再变为 granted。
      const externalPending = await server.inject({ method: 'GET', url: '/api/v1/agent/scope?agent=external', headers });
      expect(externalPending.statusCode).toBe(200);
      expect(externalPending.json().scope.status).toBe('pending');
      expect(externalPending.json().scope.caps).toEqual(['read']);
      const pendingCaps = await server.inject({ method: 'GET', url: '/api/v1/agent/capabilities?agent=external', headers });
      expect(pendingCaps.statusCode).toBe(403);
      const approved = await server.inject({
        method: 'POST',
        url: `/api/v1/agent/grants/${externalRead.json().requestId as string}/approve`,
        headers
      });
      expect(approved.statusCode).toBe(200);
      const externalGranted = await server.inject({ method: 'GET', url: '/api/v1/agent/scope?agent=external', headers });
      expect(externalGranted.json().scope.status).toBe('granted');

      // 内置助手要写/整理：仍走人工批准。
      const internalWrite = await server.inject({
        method: 'POST',
        url: '/api/v1/agent/scope/request',
        headers,
        payload: { agentName: 'pi-workspace', documentIds: [document.id], caps: ['read', 'write'], internal: true }
      });
      expect(internalWrite.json().status).toBe('pending');
    } finally {
      await server.close();
      store.close();
    }
  });

  it('parses attachment PDFs on demand for the agent', async () => {
    const dir = path.join(root, 'pdf-attachment');
    mkdirSync(dir, { recursive: true });
    const store = new Store(dir);
    const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
    const headers = { [TOKEN_HEADER]: token };
    const attachmentId = '11111111-2222-3333-4444-555555555555';
    const attachmentDir = path.join(dir, 'chat-attachments', attachmentId);
    mkdirSync(attachmentDir, { recursive: true });
    writeFileSync(path.join(attachmentDir, 'paper.pdf'), await makePdf(['First page text', 'Second page text']));

    try {
      await server.inject({
        method: 'POST',
        url: '/api/v1/agent/scope/request',
        headers,
        payload: { agentName: 'pdf-agent', caps: ['read'], internal: true }
      });
      const parsed = await server.inject({
        method: 'POST',
        url: '/api/v1/agent/pdf',
        headers,
        payload: { agentName: 'pdf-agent', attachmentId, page: 1, pageEnd: 1 }
      });
      expect(parsed.statusCode).toBe(200);
      expect(parsed.json().totalPages).toBe(2);
      expect(parsed.json().pages).toHaveLength(1);
      expect(parsed.json().pages[0].text).toContain('First page text');
      expect(parsed.json().nextPage).toBe(2);

      // 非法 attachmentId 不能越界读文件。
      const escaped = await server.inject({
        method: 'POST',
        url: '/api/v1/agent/pdf',
        headers,
        payload: { agentName: 'pdf-agent', attachmentId: '../index.json' }
      });
      expect(escaped.statusCode).toBe(404);
    } finally {
      await server.close();
      store.close();
    }
  });

  it('reports local OCR unavailability for attachments instead of silently failing', async () => {
    const dir = path.join(root, 'ocr-attachment');
    mkdirSync(dir, { recursive: true });
    const store = new Store(dir);
    const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
    const headers = { [TOKEN_HEADER]: token };
    const attachmentId = '22222222-3333-4444-5555-666666666666';
    const attachmentDir = path.join(dir, 'chat-attachments', attachmentId);
    mkdirSync(attachmentDir, { recursive: true });
    writeFileSync(path.join(attachmentDir, 'scan.pdf'), await makePdf(['Scanned page']));
    const textAttachmentId = '33333333-4444-5555-6666-777777777777';
    mkdirSync(path.join(dir, 'chat-attachments', textAttachmentId), { recursive: true });
    writeFileSync(path.join(dir, 'chat-attachments', textAttachmentId, 'note.txt'), 'not a scan');

    try {
      await server.inject({
        method: 'POST',
        url: '/api/v1/agent/scope/request',
        headers,
        payload: { agentName: 'ocr-agent', caps: ['read'], internal: true }
      });
      // 文本附件不需要 OCR：明确 400，而不是走识别。
      const notNeeded = await server.inject({
        method: 'POST',
        url: '/api/v1/agent/ocr-attachment',
        headers,
        payload: { agentName: 'ocr-agent', attachmentId: textAttachmentId }
      });
      expect(notNeeded.statusCode).toBe(400);
      // 测试环境没有本机语言包：必须如实返回可操作错误，而不是静默失败。
      if (!process.env.STUDIANDA_OCR_LANG_PATH) {
        const unavailable = await server.inject({
          method: 'POST',
          url: '/api/v1/agent/ocr-attachment',
          headers,
          payload: { agentName: 'ocr-agent', attachmentId }
        });
        expect(unavailable.statusCode).toBe(422);
        expect((unavailable.json() as { error: string }).error).toBe('local_ocr_unavailable');
      }
    } finally {
      await server.close();
      store.close();
    }
  });
});
