import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { TOKEN_HEADER } from '@studianda/shared';
import { buildServer } from '../src/server.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';

const root = mkdtempSync(path.join(tmpdir(), 'studianda-web-search-routes-'));
const token = 'web-search-token';
afterAll(() => {
  try { rmSync(root, { recursive: true, force: true }); } catch { /* Windows file lock */ }
});
afterEach(() => vi.unstubAllGlobals());

describe('web search routes', () => {
  it('saves config, enforces turn mode, and returns anchored results', async () => {
    const dir = path.join(root, 'library');
    const store = new Store(dir);
    const secrets = new SecretStore();
    const server = buildServer({ token, version: 'test', store, secrets, webSearchResolver: async () => ['93.184.216.34'] });
    const headers = { [TOKEN_HEADER]: token };
    try {
      const saved = await server.inject({
        method: 'PUT', url: '/api/v1/web-search/config', headers,
        payload: { enabled: true, provider: 'deepseek', max_results: 5, api_key: 'test-key' }
      });
      expect(saved.statusCode).toBe(200);
      expect(saved.json().has_key).toBe(true);

      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (String(url).endsWith('/v1/tools/search')) {
          return new Response(JSON.stringify({ results: [
            { title: 'DeepSeek 定价', url: 'https://docs.test/pricing', snippet: '价格说明', summary: '详细价格说明', rerank_score: 2.4, authority: 4, date: '2026-11-01T00:00:00Z' },
            { title: '重复页', url: 'https://docs.test/pricing?utm_source=x', snippet: '重复', summary: '重复', rerank_score: 2.1, authority: 4 },
          ] }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify({ content: '正文', title: '页面' }), { status: 200 });
      }));

      const open = await server.inject({
        method: 'POST', url: '/api/v1/agent/turn-context', headers,
        payload: { agentName: 'test-agent-reader', mode: 'open', searchEnabled: true, turnId: 't1' }
      });
      expect(open.statusCode).toBe(200);

      const searched = await server.inject({
        method: 'POST', url: '/api/v1/agent/web/search', headers,
        payload: { agentName: 'test-agent-reader', queries: ['DeepSeek API 价格'] }
      });
      expect(searched.statusCode).toBe(200);
      const data = searched.json().data;
      expect(data.results).toHaveLength(1);
      expect(data.results[0].anchorId.startsWith('w')).toBe(true);
      expect(data.results[0].url).toBe('https://docs.test/pricing');

      const fetched = await server.inject({
        method: 'POST', url: '/api/v1/agent/web/fetch', headers,
        payload: { agentName: 'test-agent-reader', url: 'https://docs.test/pricing' }
      });
      expect(fetched.statusCode).toBe(200);
      expect(fetched.json().data.text).toBe('正文');

      await server.inject({
        method: 'POST', url: '/api/v1/agent/turn-context', headers,
        payload: { agentName: 'test-agent-reader', mode: 'only-source', searchEnabled: true, turnId: 't2' }
      });
      const denied = await server.inject({
        method: 'POST', url: '/api/v1/agent/web/search', headers,
        payload: { agentName: 'test-agent-reader', queries: ['x'] }
      });
      expect(denied.statusCode).toBe(403);
      expect(denied.json().error).toBe('not_allowed_in_mode');
    } finally {
      await server.close();
    }
  });

  it('reuses the DeepSeek model-service key and ignores custom search base URLs', async () => {
    const dir = path.join(root, 'library-model-key');
    const store = new Store(dir);
    const secrets = new SecretStore();
    secrets.set('agent.provider.deepseek.api_key', 'model-key');
    store.updateSettings({
      'agent.providers': JSON.stringify([{
        id: 'deepseek',
        name: 'DeepSeek',
        base_url: 'https://api.deepseek.com',
        api_type: 'openai',
        auth_type: 'api_key',
        models: [{ id: 'deepseek-chat', name: 'deepseek-chat', capabilities: ['chat'] }],
      }]),
    });
    const server = buildServer({ token, version: 'test', store, secrets, webSearchResolver: async () => ['93.184.216.34'] });
    const headers = { [TOKEN_HEADER]: token };
    try {
      const saved = await server.inject({
        method: 'PUT', url: '/api/v1/web-search/config', headers,
        payload: { enabled: true, provider: 'deepseek', base_url: 'https://custom-search.test', max_results: 5 },
      });
      expect(saved.statusCode).toBe(200);
      expect(saved.json().has_key).toBe(true);
      // 用户不能改搜索地址：DeepSeek 跟随模型服务里的地址。
      expect(saved.json().base_url).toBe('https://api.deepseek.com');

      const calls: Array<{ url: string; authorization?: string }> = [];
      vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), authorization: (init?.headers as Record<string, string> | undefined)?.authorization });
        return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }));
      await server.inject({
        method: 'POST', url: '/api/v1/agent/turn-context', headers,
        payload: { agentName: 'model-key-agent', mode: 'open', searchEnabled: true, turnId: 't1' },
      });
      const searched = await server.inject({
        method: 'POST', url: '/api/v1/agent/web/search', headers,
        payload: { agentName: 'model-key-agent', queries: ['q'] },
      });
      expect(searched.statusCode).toBe(200);
      expect(calls[0]?.url.startsWith('https://api.deepseek.com/')).toBe(true);
      expect(calls[0]?.authorization).toBe('Bearer model-key');
    } finally {
      await server.close();
    }
  });

  it('rejects enabling without a key', async () => {
    const dir = path.join(root, 'library2');
    const store = new Store(dir);
    const server = buildServer({ token, version: 'test', store, secrets: new SecretStore() });
    try {
      const saved = await server.inject({
        method: 'PUT', url: '/api/v1/web-search/config', headers: { [TOKEN_HEADER]: token },
        payload: { enabled: true, provider: 'deepseek' }
      });
      expect(saved.statusCode).toBe(400);
    } finally {
      await server.close();
    }
  });

  it('persists native mode only for DeepSeek or MiMo without a search-provider key', async () => {
    const dir = path.join(root, 'library-native');
    const store = new Store(dir);
    const server = buildServer({ token, version: 'test', store, secrets: new SecretStore() });
    const headers = { [TOKEN_HEADER]: token };
    try {
      const deepseek = await server.inject({
        method: 'PUT', url: '/api/v1/web-search/config', headers,
        payload: { enabled: true, provider: 'deepseek', native: true }
      });
      expect(deepseek.statusCode).toBe(200);
      expect(deepseek.json().native).toBe(true);
      expect(deepseek.json().has_key).toBe(false);
      const mimo = await server.inject({
        method: 'PUT', url: '/api/v1/web-search/config', headers,
        payload: { enabled: true, provider: 'mimo', native: true }
      });
      expect(mimo.statusCode).toBe(200);
      expect(mimo.json().provider).toBe('mimo');
      expect(mimo.json().native).toBe(true);
      expect(mimo.json().has_key).toBe(false);
      const config = await server.inject({ method: 'GET', url: '/api/v1/web-search/config', headers });
      expect(config.json().provider).toBe('mimo');
      expect(config.json().native).toBe(true);
      // 高级模式由服务商在对话服务端联网：web.search/web.fetch 不可用，也没有单独的连接测试。
      const search = await server.inject({ method: 'POST', url: '/api/v1/agent/web/search', headers, payload: { agentName: 'pi', queries: ['x'] } });
      expect(search.statusCode).toBe(400);
      expect(search.json().message).toContain('高级模式');
      const test = await server.inject({ method: 'POST', url: '/api/v1/web-search/test', headers, payload: {} });
      expect(test.statusCode).toBe(400);
      expect(test.json().message).toContain('高级模式');
    } finally {
      await server.close();
    }
  });

  it('blocks Core web tools when nativeWeb is active but allows normal fallback for the same provider', async () => {
    const dir = path.join(root, 'library-native-gate');
    const store = new Store(dir);
    const server = buildServer({ token, version: 'test', store, secrets: new SecretStore() });
    const headers = { [TOKEN_HEADER]: token };
    try {
      const saved = await server.inject({
        method: 'PUT', url: '/api/v1/web-search/config', headers,
        payload: { enabled: true, provider: 'deepseek', native: true, api_key: 'test-key' }
      });
      expect(saved.statusCode).toBe(200);
      expect(saved.json().native).toBe(true);
      expect(saved.json().has_key).toBe(true);
      const fetchMock = vi.fn(async (url: string) => {
        if (String(url).endsWith('/v1/tools/search')) {
          return new Response(JSON.stringify({ results: [{ title: '普通搜索回退', url: 'https://docs.test/fallback', snippet: '回退到同一服务商', summary: '回退到同一服务商', rerank_score: 2.4 }] }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify({ content: '正文', title: '页面' }), { status: 200 });
      });
      vi.stubGlobal('fetch', fetchMock);
      await server.inject({
        method: 'POST', url: '/api/v1/agent/turn-context', headers,
        payload: { agentName: 'pi', mode: 'open', searchEnabled: true, nativeWeb: true, turnId: 'native-1' }
      });
      const blockedSearch = await server.inject({ method: 'POST', url: '/api/v1/agent/web/search', headers, payload: { agentName: 'pi', queries: ['x'] } });
      expect(blockedSearch.statusCode).toBe(403);
      expect(blockedSearch.json().error).toBe('native_web_active');
      const blockedFetch = await server.inject({ method: 'POST', url: '/api/v1/agent/web/fetch', headers, payload: { agentName: 'pi', url: 'https://docs.test/fallback' } });
      expect(blockedFetch.statusCode).toBe(403);
      expect(fetchMock).not.toHaveBeenCalled();

      // 当前模型与所选服务商不一致时，聊天会写 nativeWeb:false 并回退到同一 DeepSeek 服务商的普通搜索 API。
      await server.inject({
        method: 'POST', url: '/api/v1/agent/turn-context', headers,
        payload: { agentName: 'pi', mode: 'open', searchEnabled: true, nativeWeb: false, turnId: 'fallback-1' }
      });
      const fallback = await server.inject({ method: 'POST', url: '/api/v1/agent/web/search', headers, payload: { agentName: 'pi', queries: ['x'] } });
      expect(fallback.statusCode).toBe(200);
      expect(fallback.json().data.results[0].url).toBe('https://docs.test/fallback');
      expect(String(fetchMock.mock.calls[0]?.[0])).toBe('https://api.deepseek.com/v1/tools/search');
    } finally {
      await server.close();
    }
  });

  it('rejects native mode for Tavily and MiMo without native mode', async () => {
    const dir = path.join(root, 'library-native-provider');
    const store = new Store(dir);
    const server = buildServer({ token, version: 'test', store, secrets: new SecretStore() });
    const headers = { [TOKEN_HEADER]: token };
    const save = (payload: Record<string, unknown>) => server.inject({ method: 'PUT', url: '/api/v1/web-search/config', headers, payload });
    try {
      const tavilyNative = await save({ enabled: true, provider: 'tavily', native: true });
      expect(tavilyNative.statusCode).toBe(400);
      expect(tavilyNative.json().message).toContain('高级模式只支持 DeepSeek 或 MiMo');
      const mimoPlain = await save({ enabled: true, provider: 'mimo', native: false });
      expect(mimoPlain.statusCode).toBe(400);
      expect(mimoPlain.json().message).toContain('MiMo 没有独立的搜索 API');
      expect((await save({ enabled: true, provider: 'deepseek', native: true })).statusCode).toBe(200);
      // 从高级模式切换服务商时，不能把旧的高级模式标志带到 Tavily。
      const switched = await save({ enabled: true, provider: 'tavily' });
      expect(switched.statusCode).toBe(400);
      expect(switched.json().message).toContain('高级模式只支持 DeepSeek 或 MiMo');
    } finally {
      await server.close();
    }
  });
});
