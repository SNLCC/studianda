import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProvider, type WebSearchProviderConfig } from '../src/web-search.js';

const config: WebSearchProviderConfig = {
  enabled: true,
  provider: 'tavily',
  base_url: 'https://api.tavily.com',
  max_results: 5,
  send_original_question: true,
  native: false,
  has_key: true,
  apiKey: 'tvly-test-key'
};

afterEach(() => vi.unstubAllGlobals());

describe('Tavily provider official API contract', () => {
  it('sends bearer auth in headers and keeps API keys out of the request body', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init: init ?? {} });
      if (url.endsWith('/search')) {
        return new Response(JSON.stringify({ results: [{
          title: 'Example', url: 'https://example.com/page', content: '摘要', score: 0.8,
          published_date: '2026-12-01T00:00:00Z'
        }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ results: [{ url: 'https://example.com/page', title: 'Example', raw_content: '正文' }] }), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    }));
    const provider = createProvider(config);
    const hits = await provider.search({ query: 'test', count: 3 });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.publishedAt).toBe('2026-12-01T00:00:00Z');
    const search = calls[0]!;
    expect(search.url).toBe('https://api.tavily.com/search');
    expect((search.init.headers as Record<string, string>).authorization).toBe('Bearer tvly-test-key');
    const searchBody = JSON.parse(String(search.init.body)) as Record<string, unknown>;
    expect(searchBody.api_key).toBeUndefined();
    expect(searchBody.include_published_date).toBe(true);
    expect(searchBody.max_results).toBe(3);
    const page = await provider.fetch('https://example.com/page');
    expect(page?.text).toBe('正文');
    const extract = calls[1]!;
    expect(extract.url).toBe('https://api.tavily.com/extract');
    expect((extract.init.headers as Record<string, string>).authorization).toBe('Bearer tvly-test-key');
    const extractBody = JSON.parse(String(extract.init.body)) as Record<string, unknown>;
    expect(extractBody.api_keys).toBeUndefined();
    expect(extractBody.urls).toEqual(['https://example.com/page']);
  });
});
