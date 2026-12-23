import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  WEB_FETCH_APP_VERIFY_MAX_CHARS,
  WEB_FETCH_TRUNCATION_MARKER,
  WEB_FETCH_TEXT_MAX_CHARS,
  validateAnswerContract,
  webAnchorIdFor
} from '@studianda/shared';
import {
  filterWebResults,
  WebSearchRuntime,
  type RawWebResult,
  type WebSearchProvider,
  type WebSearchProviderConfig
} from '../src/web-search.js';

const config: WebSearchProviderConfig = {
  enabled: true,
  provider: 'deepseek',
  base_url: '',
  max_results: 8,
  send_original_question: true,
  native: false,
  has_key: true,
  apiKey: 'test-key'
};

const publicResolve = async (): Promise<string[]> => ['93.184.216.34'];

function rawResult(overrides: Partial<RawWebResult> = {}): RawWebResult {
  const url = overrides.url ?? 'https://paper.test/a';
  return {
    title: 'Title',
    url,
    snippet: '摘要内容',
    summary: '摘要内容',
    publishedAt: '2026-11-01T00:00:00Z',
    score: 2,
    authority: 3,
    siteName: new URL(url).hostname,
    provider: 'deepseek',
    ...overrides
  };
}

function runtimeWith(
  provider: WebSearchProvider,
  nowValue: number,
  resolveHost: (host: string) => Promise<string[]> = publicResolve
): WebSearchRuntime {
  return new WebSearchRuntime({ providerFactory: () => provider, now: () => nowValue, resolveHost });
}

describe('fetch text hardening', () => {
  it('normalizes controls/whitespace, caps text at the verifiable limit, and hashes the returned text', async () => {
    const url = 'https://paper.test/long';
    const nowValue = Date.parse('2026-12-04T00:00:00Z');
    const beyondLimit = '尾部唯一串_不应出现在模型结果中';
    const rawText = ' 第一段\u0000\u0001内容\u200B  \r\n\r\n\r\n第二段\t包含\u0007控制符  \n'
      + '甲'.repeat(WEB_FETCH_TEXT_MAX_CHARS + 1200)
      + beyondLimit + ' END';
    const runtime = runtimeWith({
      id: 'deepseek',
      async search() { return []; },
      async fetch() { return { title: ' 长页\u0000标题 ', text: rawText }; }
    }, nowValue);
    runtime.setTurnContext({ agentName: 'f', mode: 'open', searchEnabled: true, turnId: 'tf' });

    const page = await runtime.fetch(config, { agentName: 'f', url });
    expect(page.ok).toBe(true);
    expect(page.truncated).toBe(true);
    expect(page.text.length).toBe(WEB_FETCH_TEXT_MAX_CHARS);
    expect(page.text.endsWith(WEB_FETCH_TRUNCATION_MARKER)).toBe(true);
    expect(page.text).not.toContain(beyondLimit);
    expect(page.text).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B]/);
    expect(page.text).not.toContain('\r');
    expect(page.text).not.toContain('\t');
    expect(page.text).toContain('第一段内容\n\n第二段 包含控制符');
    expect(page.title).toBe('长页标题');
    expect(page.contentHash).toBe('sha256:' + createHash('sha256').update(page.text).digest('hex'));
    expect(page.anchorId).toBe(webAnchorIdFor(url, page.text.slice(0, 200)));
    expect(page.quality?.level).toBe('ok');
    expect(page.hint).toBeUndefined();

    // 返回给模型的全部正文都必须落在应用核验保留的 4000 字以内；
    // 旧实现返回 20000 字时，应用只核验前 4000 字，靠后的引文会被误报 web_quote_not_found。
    expect(WEB_FETCH_TEXT_MAX_CHARS).toBeLessThanOrEqual(WEB_FETCH_APP_VERIFY_MAX_CHARS);
    const appVerifiedText = page.text.slice(0, WEB_FETCH_APP_VERIFY_MAX_CHARS);
    expect(appVerifiedText).toBe(page.text);
    const bodyEnd = page.text.length - WEB_FETCH_TRUNCATION_MARKER.length;
    const quote = page.text.slice(bodyEnd - 80, bodyEnd - 40);
    const contract = validateAnswerContract({
      text: '抓取正文靠近末尾的位置给出的信息是 ' + quote + '[[cite:' + page.anchorId + ']]。',
      citations: [{ kind: 'web', url, title: page.title, quote, anchorId: page.anchorId, verification: 'fetched' }],
      webPages: { [url]: appVerifiedText }
    });
    expect(contract.violations).toEqual([]);
    expect(contract.metrics.webQuoteChecked).toBe(1);
    expect(contract.metrics.webQuoteVerified).toBe(1);
  });

  it('keeps short text unmarked, reports low quality with a hint, and rejects empty text', async () => {
    const runtime = runtimeWith({
      id: 'deepseek',
      async search() { return []; },
      async fetch(url) {
        return url.endsWith('/empty')
          ? { title: '空', text: '\u0000\u0001  \r\n' }
          : { title: '短页', text: ' \u0000短正文\u200B \r\n ' };
      }
    }, Date.parse('2026-12-04T00:00:00Z'));
    runtime.setTurnContext({ agentName: 's', mode: 'open', searchEnabled: true, turnId: 'ts' });

    const short = await runtime.fetch(config, { agentName: 's', url: 'https://paper.test/short' });
    expect(short.truncated).toBe(false);
    expect(short.text).toBe('短正文');
    expect(short.text).not.toContain(WEB_FETCH_TRUNCATION_MARKER);
    expect(short.quality).toMatchObject({ level: 'low', chars: 3 });
    expect(short.quality?.reasons).toContain('正文较短');
    expect(short.hint).toContain('质量偏低');
    expect(short.contentHash).toBe('sha256:' + createHash('sha256').update(short.text).digest('hex'));

    await expect(runtime.fetch(config, { agentName: 's', url: 'https://paper.test/empty' }))
      .rejects.toMatchObject({ status: 404, code: 'not_found' });
  });

  it('truncates without leaving a lone surrogate at the cap', async () => {
    const runtime = runtimeWith({
      id: 'deepseek',
      async search() { return []; },
      async fetch() { return { title: '表情页', text: 'A'.repeat(WEB_FETCH_TEXT_MAX_CHARS - 1) + '😀尾部内容' }; }
    }, Date.parse('2026-12-04T00:00:00Z'));
    runtime.setTurnContext({ agentName: 'e', mode: 'open', searchEnabled: true, turnId: 'te' });

    const page = await runtime.fetch(config, { agentName: 'e', url: 'https://paper.test/emoji' });
    expect(page.truncated).toBe(true);
    expect(page.text.length).toBeLessThanOrEqual(WEB_FETCH_TEXT_MAX_CHARS);
    expect(page.text.endsWith(WEB_FETCH_TRUNCATION_MARKER)).toBe(true);
    expect(page.text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    expect(page.contentHash).toBe('sha256:' + createHash('sha256').update(page.text).digest('hex'));
  });
});

describe('per-hit date signals and sufficiency', () => {
  const now = Date.parse('2026-12-04T00:00:00Z');

  it('labels future, undated, invalid, stale, and ok dates per hit', () => {
    const results = [
      rawResult({ url: 'https://future.test/a', title: 'Future', publishedAt: '2027-03-01T00:00:00Z' }),
      rawResult({ url: 'https://undated.test/a', title: 'Undated', publishedAt: null }),
      rawResult({ url: 'https://invalid.test/a', title: 'Invalid', publishedAt: 'not-a-date' }),
      rawResult({ url: 'https://stale.test/a', title: 'Stale', publishedAt: '2020-01-01T00:00:00Z' }),
      rawResult({ url: 'https://fresh.test/a', title: 'Fresh', publishedAt: '2026-11-20T00:00:00Z' })
    ];
    const { hits } = filterWebResults(results, { now });
    expect(hits).toHaveLength(5);
    const byHost = new Map(hits.map((hit) => [new URL(hit.url).hostname, hit]));
    expect(byHost.get('future.test')).toMatchObject({ dateStatus: 'future', futureDated: true, undated: false });
    expect(byHost.get('undated.test')).toMatchObject({ dateStatus: 'undated', futureDated: false, undated: true });
    expect(byHost.get('invalid.test')).toMatchObject({ dateStatus: 'invalid', futureDated: false, undated: true });
    expect(byHost.get('stale.test')).toMatchObject({ dateStatus: 'stale', futureDated: false, undated: false });
    expect(byHost.get('fresh.test')).toMatchObject({ dateStatus: 'ok', futureDated: false, undated: false });
  });

  it('computes a search hit anchor from the normalized summary actually returned', () => {
    const raw = rawResult({
      url: 'https://docs.test/clean',
      title: '标题\u0000',
      snippet: ' 短摘要 ',
      summary: ' 摘要\u0000  含   空白\r\n' + '超'.repeat(1000),
      publishedAt: '2026-11-01T00:00:00Z'
    });
    const { hits } = filterWebResults([raw], { now });
    const hit = hits[0]!;
    expect(hit.summary.length).toBe(900);
    expect(hit.summary).not.toContain('\u0000');
    expect(hit.summary).toContain('含 空白');
    expect(hit.anchorId).toBe(webAnchorIdFor(hit.url, hit.summary || hit.snippet || hit.title));
    expect(hit.title).toBe('标题');
  });

  it('reports future/invalid/stale sufficiency reasons and stats consistently', async () => {
    const provider: WebSearchProvider = {
      id: 'deepseek',
      async search() {
        return [
          rawResult({ url: 'https://a.test/future', title: '未来数据', publishedAt: '2027-01-01T00:00:00Z', authority: -1, score: 2.5 }),
          rawResult({ url: 'https://c.test/invalid', title: '坏日期', publishedAt: 'n/a', authority: -1, score: 2 }),
          rawResult({ url: 'https://d.test/stale1', title: '旧闻一', publishedAt: '2020-01-01T00:00:00Z', authority: -1, score: 2 }),
          rawResult({ url: 'https://e.test/stale2', title: '旧闻二', publishedAt: '2020-02-01T00:00:00Z', authority: -1, score: 2 }),
          rawResult({ url: 'https://f.test/stale3', title: '旧闻三', publishedAt: '2020-03-01T00:00:00Z', authority: -1, score: 2 })
        ];
      },
      async fetch() { return null; }
    };
    const runtime = runtimeWith(provider, now);
    runtime.setTurnContext({ agentName: 's', mode: 'open', searchEnabled: true, turnId: 'ts' });
    const result = await runtime.search(config, { agentName: 's', queries: ['测试'] });
    expect(result.stats.futureDated).toBe(1);
    expect(result.stats.undated).toBe(1);
    expect(result.stats.quality.unknown).toBe(5);
    expect(result.sufficiency.level).toBe('weak');
    const reasons = result.sufficiency.reasons.join('；');
    expect(reasons).toContain('日期晚于当前时间');
    expect(reasons).toContain('发布日期无法解析');
    expect(reasons).toContain('多数结果发布日期较早');
    expect(result.hint).toContain('日期晚于当前时间');
  });

  it('keeps ok sufficiency when dated authoritative results are sufficient', async () => {
    const provider: WebSearchProvider = {
      id: 'deepseek',
      async search() {
        return [
          rawResult({ url: 'https://docs.python.org/3/whatsnew', title: 'Python 文档', publishedAt: '2026-11-01T00:00:00Z', authority: 4, score: 2.5 }),
          rawResult({ url: 'https://arxiv.org/abs/2610.00001', title: '论文', publishedAt: '2026-10-01T00:00:00Z', authority: 4, score: 2.4 }),
          rawResult({ url: 'https://www.reuters.com/tech/x', title: '报道', publishedAt: '2026-11-20T00:00:00Z', authority: 3, score: 2.2 })
        ];
      },
      async fetch() { return null; }
    };
    const runtime = runtimeWith(provider, now);
    runtime.setTurnContext({ agentName: 'k', mode: 'open', searchEnabled: true, turnId: 'tk' });
    const result = await runtime.search(config, { agentName: 'k', queries: ['正常查询'] });
    expect(result.results).toHaveLength(3);
    expect(result.sufficiency).toEqual({ level: 'ok', reasons: [] });
    expect(result.hint).toBeUndefined();
  });
});

describe('quota, cache, dedupe, rate limits, and dangerous fetch URLs', () => {
  it('enforces separate search/fetch turn budgets and caches repeated queries', async () => {
    const now = Date.parse('2026-12-04T00:00:00Z');
    let searchCalls = 0;
    let fetchCalls = 0;
    const provider: WebSearchProvider = {
      id: 'deepseek',
      async search(input) {
        searchCalls += 1;
        return [rawResult({
          url: 'https://paper.test/' + encodeURIComponent(input.query),
          title: '结果 ' + input.query,
          publishedAt: '2026-11-01T00:00:00Z'
        })];
      },
      async fetch(url) {
        fetchCalls += 1;
        return { title: '页 ' + fetchCalls, text: '正文内容 ' + '内容'.repeat(200) + ' ' + url };
      }
    };
    const runtime = runtimeWith(provider, now);
    runtime.setTurnContext({ agentName: 'a', mode: 'open', searchEnabled: true, turnId: 'ta' });
    const first = await runtime.search(config, { agentName: 'a', queries: ['q1'] });
    const cached = await runtime.search(config, { agentName: 'a', queries: ['q1'] });
    expect(cached.stats.cache).toBe(true);
    expect(cached.results).toEqual(first.results);
    expect(searchCalls).toBe(1);
    await runtime.search(config, { agentName: 'a', queries: ['q2'] });
    await expect(runtime.search(config, { agentName: 'a', queries: ['q3'] }))
      .rejects.toMatchObject({ status: 429, code: 'quota_exceeded' });
    expect(searchCalls).toBe(2);

    const pageOne = await runtime.fetch(config, { agentName: 'a', url: 'https://paper.test/p1' });
    const pageTwo = await runtime.fetch(config, { agentName: 'a', url: 'https://paper.test/p2' });
    expect(pageOne.contentHash).not.toBe(pageTwo.contentHash);
    await expect(runtime.fetch(config, { agentName: 'a', url: 'https://paper.test/p3' }))
      .rejects.toMatchObject({ status: 429, code: 'quota_exceeded' });
    expect(fetchCalls).toBe(2);

    runtime.setTurnContext({ agentName: 'b', mode: 'only-source', searchEnabled: true, turnId: 'tb' });
    await expect(runtime.fetch(config, { agentName: 'b', url: 'https://paper.test/p' }))
      .rejects.toMatchObject({ status: 403, code: 'not_allowed_in_mode' });
    runtime.setTurnContext({ agentName: 'c', mode: 'open', searchEnabled: false, turnId: 'tc' });
    await expect(runtime.fetch(config, { agentName: 'c', url: 'https://paper.test/p' }))
      .rejects.toMatchObject({ status: 403, code: 'web_disabled' });
    expect(fetchCalls).toBe(2);
  });

  it('dedupes normalized URLs and keeps at most two results per domain', async () => {
    const provider: WebSearchProvider = {
      id: 'deepseek',
      async search() {
        return [
          rawResult({ url: 'https://dup.test/a?utm_source=x', title: '重复一', summary: '同一页面' }),
          rawResult({ url: 'https://dup.test/a', title: '重复二', summary: '同一页面' }),
          rawResult({ url: 'https://dup.test/b', title: '第二页', summary: '第二页内容' }),
          rawResult({ url: 'https://dup.test/c', title: '第三页', summary: '第三页内容' }),
          rawResult({ url: 'https://other.test/a', title: 'Another', summary: 'Another page' })
        ];
      },
      async fetch() { return null; }
    };
    const runtime = runtimeWith(provider, Date.parse('2026-12-04T00:00:00Z'));
    runtime.setTurnContext({ agentName: 'd', mode: 'open', searchEnabled: true, turnId: 'td' });
    const result = await runtime.search(config, { agentName: 'd', queries: ['去重'] });
    expect(result.stats.fetched).toBe(5);
    expect(result.results).toHaveLength(3);
    expect(result.results.filter((hit) => new URL(hit.url).hostname === 'dup.test')).toHaveLength(2);
    expect(result.results.map((hit) => hit.url)).toContain('https://other.test/a');
    expect(result.stats.dropped).toBe(2);
  });

  it('applies per-agent rate limits without turn context (2b semantics)', async () => {
    const now = Date.parse('2026-12-04T00:00:00Z');
    let calls = 0;
    const provider: WebSearchProvider = {
      id: 'deepseek',
      async search(input) {
        calls += 1;
        return [rawResult({ url: 'https://r.test/' + encodeURIComponent(input.query), title: 'R ' + input.query })];
      },
      async fetch() { return null; }
    };
    const runtime = runtimeWith(provider, now);
    for (let index = 0; index < 5; index += 1) {
      await expect(runtime.search(config, { agentName: 'external', queries: ['r' + index] }))
        .resolves.toMatchObject({ ok: true });
    }
    await expect(runtime.search(config, { agentName: 'external', queries: ['r6'] }))
      .rejects.toMatchObject({ status: 429, code: 'rate_limited' });
    expect(calls).toBe(5);
  });

  it('rejects dangerous and non-https fetch URLs before calling the provider', async () => {
    let calls = 0;
    const runtime = runtimeWith({
      id: 'deepseek',
      async search() { return []; },
      async fetch() { calls += 1; return { title: 'Should not fetch', text: 'secret' }; }
    }, Date.parse('2026-12-04T00:00:00Z'));
    runtime.setTurnContext({ agentName: 'u', mode: 'open', searchEnabled: true, turnId: 'tu' });
    for (const url of [
      'javascript:alert(1)',
      'data:text/html,<h1>hi</h1>',
      'file:///C:/secret.txt',
      'ftp://example.com/a'
    ]) {
      await expect(runtime.fetch(config, { agentName: 'u', url }))
        .rejects.toMatchObject({ status: 400, code: 'bad_request' });
    }
    await expect(runtime.fetch(config, { agentName: 'u', url: 'http://example.com/page' }))
      .rejects.toMatchObject({ status: 400, code: 'bad_request' });
    await expect(runtime.fetch(config, { agentName: 'u', url: 'https://127.0.0.1/secret' }))
      .rejects.toMatchObject({ status: 400, code: 'private_address' });
    expect(calls).toBe(0);
  });
});
