import { describe, expect, it } from 'vitest';
import { filterWebResults, sourceQuality, WebSearchRuntime, type RawWebResult, type WebSearchProvider } from '../src/web-search.js';

function raw(url: string, title: string, score = 2, authority = 3): RawWebResult {
  return {
    title,
    url,
    snippet: title + ' 摘要',
    summary: title + ' 长摘要'.repeat(10),
    publishedAt: '2026-06-01T00:00:00+00:00',
    score,
    authority,
    siteName: new URL(url).hostname,
    provider: 'deepseek'
  };
}

const config = {
  enabled: true,
  provider: 'deepseek' as const,
  base_url: '',
  max_results: 8,
  send_original_question: true,
  native: false,
  has_key: true,
  apiKey: 'test-key'
};

describe('filterWebResults', () => {
  it('dedupes, caps per domain, and emits stable web anchors', () => {
    const results = [
      raw('https://paper.test/a', 'A'),
      raw('https://paper.test/a?utm_source=x', 'A duplicate'),
      raw('https://paper.test/b', 'B'),
      raw('https://paper.test/c', 'C'),
      raw('https://paper.test/abs/2610.00001', 'Paper', 2.6, 4),
      raw('https://docs.test/pricing', 'Pricing', 2.2, 4),
      raw('https://community.test/question/1', 'Community', 1.8, -1)
    ];
    const filtered = filterWebResults(results, { now: Date.parse('2026-12-04') });
    expect(filtered.hits.length).toBeLessThanOrEqual(5);
    expect(filtered.hits.every((hit) => hit.anchorId.startsWith('w'))).toBe(true);
    expect(new Set(filtered.hits.map((hit) => hit.anchorId)).size).toBe(filtered.hits.length);
    const domains = filtered.hits.map((hit) => new URL(hit.url).hostname);
    expect(domains.filter((host) => host === 'paper.test').length).toBeLessThanOrEqual(2);
  });
});

describe('sourceQuality', () => {
  it('only treats listed hosts and their subdomains as official', () => {
    expect(sourceQuality('https://docs.deepseek.com/pricing')).toBe('official');
    expect(sourceQuality('https://www.deepseek.ai/')).toBe('official');
    expect(sourceQuality('https://www.gov.cn/')).toBe('unknown');
    expect(sourceQuality('https://openai.com/')).toBe('unknown');
    expect(sourceQuality('https://docs.python.org/3/')).toBe('unknown');
  });
});

function runtimeWith(
  provider: WebSearchProvider,
  now?: () => number,
  resolveHost?: (host: string) => Promise<string[]>
) {
  return new WebSearchRuntime({
    providerFactory: () => provider,
    ...(now ? { now } : {}),
    ...(resolveHost ? { resolveHost } : {})
  });
}

const publicResolve = async (): Promise<string[]> => ['93.184.216.34'];

describe('WebSearchRuntime', () => {
  it('reports sufficiency signals for weak/future-dated results', async () => {
    const now = Date.parse('2026-12-04T00:00:00Z');
    const runtime = new WebSearchRuntime({
      now: () => now,
      providerFactory: () => ({
        id: 'deepseek',
        async search() {
          return [
            { ...raw('https://paper.test/future', '未来数据'), publishedAt: '2027-01-01T00:00:00Z', score: 2.5, authority: -1 },
            { ...raw('https://community.test/question/2', '社区讨论'), publishedAt: null, score: 1.6, authority: -1 }
          ];
        },
        async fetch() { return null; }
      })
    });
    runtime.setTurnContext({ agentName: 's', mode: 'open', searchEnabled: true, turnId: 'ts' });
    const result = await runtime.search(config, { agentName: 's', queries: ['测试'] });
    expect(result.sufficiency.level).toBe('weak');
    expect(result.sufficiency.reasons.join('')).toContain('日期晚于当前时间');
    expect(result.stats.quality.unknown).toBe(2);
    expect(result.stats.futureDated).toBe(1);
    expect(result.stats.undated).toBe(1);
  });

  it('merges multiple queries, caches, and enforces mode/quota', async () => {
    let calls = 0;
    const provider: WebSearchProvider = {
      id: 'deepseek',
      async search(input) { calls += 1; return [raw('https://paper.test/' + input.query.replace(/\s+/g, '-'), input.query)]; },
      async fetch() { return { title: 'Page', text: '正文' }; }
    };
    const runtime = runtimeWith(provider, () => Date.parse('2026-12-04T00:00:00Z'));
    runtime.setTurnContext({ agentName: 'a', mode: 'open', searchEnabled: true, turnId: 't1' });
    const first = await runtime.search(config, { agentName: 'a', queries: ['问题一', '问题二'] });
    expect(first.results.length).toBeGreaterThan(0);
    expect(calls).toBe(2);
    const second = await runtime.search(config, { agentName: 'a', queries: ['问题一', '问题二'] });
    expect(second.stats.cache).toBe(true);
    expect(calls).toBe(2);
    await runtime.search(config, { agentName: 'a', queries: ['问题三'] });
    await expect(runtime.search(config, { agentName: 'a', queries: ['问题四'] })).rejects.toMatchObject({ status: 429 });

    runtime.setTurnContext({ agentName: 'b', mode: 'only-source', searchEnabled: true, turnId: 't2' });
    await expect(runtime.search(config, { agentName: 'b', queries: ['x'] })).rejects.toMatchObject({ status: 403, code: 'not_allowed_in_mode' });

    runtime.setTurnContext({ agentName: 'c', mode: 'open', searchEnabled: false, turnId: 't3' });
    await expect(runtime.search(config, { agentName: 'c', queries: ['x'] })).rejects.toMatchObject({ status: 403, code: 'web_disabled' });
  });

  it('fetches a page through the provider and hashes the text', async () => {
    const runtime = runtimeWith({
      id: 'deepseek',
      async search() { return []; },
      async fetch(url) { return { title: '示例页', text: '正文内容 ' + url }; }
    }, undefined, publicResolve);
    runtime.setTurnContext({ agentName: 'f', mode: 'open', searchEnabled: true, turnId: 'tf' });
    const page = await runtime.fetch(config, { agentName: 'f', url: 'https://paper.test/page' });
    expect(page.title).toBe('示例页');
    expect(page.contentHash.startsWith('sha256:')).toBe(true);
    expect(page.anchorId.startsWith('w')).toBe(true);
    expect(page.verification).toBe('fetched');
  });

  it('rejects private fetch targets before calling the provider', async () => {
    let calls = 0;
    const runtime = runtimeWith({
      id: 'deepseek',
      async search() { return []; },
      async fetch() { calls += 1; return { title: 'Page', text: '正文' }; }
    }, undefined, async (host) => host === 'intranet.test' ? ['10.0.0.5'] : ['93.184.216.34']);
    runtime.setTurnContext({ agentName: 'p', mode: 'open', searchEnabled: true, turnId: 'tp' });
    await expect(runtime.fetch(config, { agentName: 'p', url: 'https://intranet.test/a' }))
      .rejects.toMatchObject({ status: 400, code: 'private_address' });
    expect(calls).toBe(0);
  });

});
