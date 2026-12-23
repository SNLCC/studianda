/**
 * 联网搜索的 Core 实现：provider 适配、筛选、缓存、限流、轮次上下文。
 *
 * 设计约束与未决（见 dev-notes/roadmap/ROADMAP.md §1.3、§2.6）：
 * - 不调用模型，只做确定性筛选与证据整理；
 * - provider key 只从 SecretStore 读取，错误信息不回显密钥；
 * - 结果带 anchorId，模型在句末用 [[cite:<anchorId>]] 引用；
 * - only-source / 用户关闭 / 未配置 / 超预算都返回可见错误。
 */
import { createHash } from 'node:crypto';
import {
  WEB_FETCH_BODY_MAX_CHARS,
  WEB_FETCH_TEXT_MAX_CHARS,
  WEB_FETCH_TRUNCATION_MARKER,
  isHttpUrl,
  normalizeWebUrl,
  webAnchorIdFor,
  type AgentTurnContextInput,
  type AgentTurnMode,
  type WebDateStatus,
  type WebFetchQuality,
  type WebFetchResponse,
  type WebSearchCheckResult,
  type WebSearchConfigRecord,
  type WebSearchHit,
  type WebSearchProviderId,
  type WebSearchResponse,
  type WebSearchStats
} from '@studianda/shared';
import { assertEndpointTransport, assertPlainEndpointUrl, isLocalOrLanHost } from './net-policy.js';
import { assertFetchTargetAllowed, WebFetchPolicyError, type HostResolver } from './web-fetch-policy.js';

export class WebSearchRuntimeError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'WebSearchRuntimeError';
    this.status = status;
    this.code = code;
  }
}

export interface RawWebResult {
  title: string;
  url: string;
  snippet: string;
  summary: string;
  publishedAt: string | null;
  score: number | null;
  authority: number;
  siteName: string;
  provider: WebSearchProviderId;
}

export interface WebSearchProvider {
  id: WebSearchProviderId;
  search(input: { query: string; count: number; oriQuestion?: string }): Promise<RawWebResult[]>;
  fetch(url: string): Promise<{ title: string; text: string } | null>;
}

export interface WebSearchProviderConfig extends WebSearchConfigRecord {
  apiKey: string;
}

export type WebSearchProviderFactory = (config: WebSearchProviderConfig) => WebSearchProvider;

interface TurnContext {
  mode: AgentTurnMode;
  searchEnabled: boolean;
  nativeWeb: boolean;
  turnId: string;
  expiresAt: number;
  searches: number;
  fetches: number;
}

interface CachedSearch {
  expiresAt: number;
  response: WebSearchResponse;
}

/** 搜索请求超时（设计目标 8s）。 */
export const WEB_SEARCH_TIMEOUT_MS = 8_000;
/** 抓取请求超时；保留现有 15s 以兼容较慢的 provider 页面。 */
export const WEB_FETCH_TIMEOUT_MS = 15_000;
const SEARCH_MAX = 2;
const FETCH_MAX = 2;
const RATE_PER_MINUTE = 5;
const RATE_PER_HOUR = 20;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 200;
const MAX_QUERIES = 3;
const MAX_RESULTS = 5;
const FUTURE_DATE_TOLERANCE_MS = 86_400_000;
const STALE_DATE_MS = 730 * 86_400_000;
const INVISIBLE_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const INVISIBLE_FORMAT = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/g;
const HORIZONTAL_SPACE = /[\t\f\v\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g;

/**
 * 清洗网页文本：去掉 NUL/控制字符与零宽/双向格式字符，统一换行与水平空白，
 * 压缩多余空行并做 NFC 规范化。保留段落分隔，供正文和摘要展示/核验使用。
 */
export function normalizeWebText(raw: unknown): string {
  const value = typeof raw === 'string' ? raw : String(raw ?? '');
  return value
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(INVISIBLE_CONTROL, '')
    .replace(INVISIBLE_FORMAT, '')
    .replace(HORIZONTAL_SPACE, ' ')
    .split('\n')
    .map((line) => line.trim().replace(/ {2,}/g, ' '))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 避免在代理对中间截断字符串。 */
function sliceSafe(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 0) return '';
  let end = maxChars;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return text.slice(0, end);
}

function safeText(value: unknown, limit = 400): string {
  const cleaned = normalizeWebText(String(value ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ');
  return sliceSafe(cleaned, limit);
}

/** 通用日期状态判定：未来日期（可能是预测/日历）、过期、缺失与无法解析分开标注。 */
export function webDateStatus(publishedAt: string | null | undefined, now: number): WebDateStatus {
  const value = typeof publishedAt === 'string' ? publishedAt.trim() : '';
  if (!value) return 'undated';
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return 'invalid';
  if (time > now + FUTURE_DATE_TOLERANCE_MS) return 'future';
  if (now - time > STALE_DATE_MS) return 'stale';
  return 'ok';
}

/** 轻量正文质量评估：只给通用信号（过短/可读文字占比低），不替模型判断真伪。 */
export function assessWebFetchQuality(text: string): WebFetchQuality {
  const chars = text.length;
  const reasons: string[] = [];
  if (chars < 200) reasons.push('正文较短');
  const sample = text.slice(0, 8000);
  if (sample.length >= 50) {
    const informative = (sample.match(/[\p{L}\p{N}]/gu) ?? []).length;
    if (informative / sample.length < 0.25) reasons.push('可读文字占比偏低');
  }
  return { level: reasons.length > 0 ? 'low' : 'ok', chars, reasons };
}

function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./i, '').toLowerCase(); } catch { return ''; }
}

export type SourceQuality = 'academic' | 'official' | 'media' | 'community' | 'unknown';

const ACADEMIC = /(^|\.)(edu|edu\.cn|ac\.[a-z]{2})$|\.(edu|ac\.[a-z]{2})$/;
const ACADEMIC_HOSTS = [
  'arxiv.org', 'pubmed.ncbi.nlm.nih.gov', 'nature.com', 'science.org', 'springer.com',
  'sciencedirect.com', 'ieee.org', 'acm.org', 'mdpi.com', 'plos.org', 'biorxiv.org',
  'ssrn.com', 'cnki.net', 'wanfangdata.com.cn', 'jstor.org'
];
const OFFICIAL_HOSTS = [
  'gov.cn', 'gov.uk', 'europa.eu', 'who.int', 'un.org', 'openai.com', 'anthropic.com',
  'deepseek.com', 'deepseek.ai', 'python.org', 'nodejs.org', 'github.com', 'microsoft.com',
  'google.com', 'apple.com', 'mozilla.org', 'w3.org'
];
const MEDIA_HOSTS = [
  'xinhuanet.com', 'news.cn', 'people.com.cn', 'thepaper.cn', 'caixin.com', 'reuters.com',
  'bloomberg.com', 'bbc.com', 'nytimes.com', 'wsj.com', 'ft.com', 'techcrunch.com',
  '36kr.com', 'jiqizhixin.com'
];
const COMMUNITY_HOSTS = ['zhihu.com', 'csdn.net', 'stackoverflow.com', 'reddit.com', 'medium.com', 'weibo.com', 'bilibili.com', 'juejin.cn', 'github.io'];

export function sourceQuality(url: string): SourceQuality {
  const host = hostOf(url);
  if (!host) return 'unknown';
  if (ACADEMIC.test(host) || ACADEMIC_HOSTS.some((item) => host === item || host.endsWith('.' + item))) return 'academic';
  if (OFFICIAL_HOSTS.some((item) => host === item || host.endsWith('.' + item))) return 'official';
  if (/^(docs|developer|api-docs|help|support)\./.test(host)) return 'official';
  if (MEDIA_HOSTS.some((item) => host === item || host.endsWith('.' + item))) return 'media';
  if (COMMUNITY_HOSTS.some((item) => host === item || host.endsWith('.' + item))) return 'community';
  return 'unknown';
}

const QUALITY_BONUS: Record<SourceQuality, number> = { academic: 0.12, official: 0.12, media: 0.05, community: 0, unknown: 0.02 };

function recencyBonus(publishedAt: string | null, now: number): number {
  if (!publishedAt) return 0;
  const time = Date.parse(publishedAt);
  if (!Number.isFinite(time)) return 0;
  const days = (now - time) / 86_400_000;
  if (time > now + FUTURE_DATE_TOLERANCE_MS) return -0.12;
  if (days <= 180) return 0.06;
  if (days > 730) return -0.06;
  return 0;
}

function rankScore(result: RawWebResult, now: number): number {
  const quality = sourceQuality(result.url);
  const providerScore = result.score === null ? 0.35 : result.provider === 'deepseek' ? Math.min(1, Math.max(0, result.score / 3)) : Math.min(1, Math.max(0, result.score));
  const authority = result.authority >= 0 ? result.authority / 4 : 0.4;
  return providerScore * 0.55 + authority * 0.25 + QUALITY_BONUS[quality] + recencyBonus(result.publishedAt, now);
}

/** 确定性筛选：去重、域名分层/时效/权威排序、同域最多 2 条、最多 5 条。 */
export function filterWebResults(
  raw: RawWebResult[],
  options: { now?: number; maxResults?: number } = {}
): { hits: WebSearchHit[]; dropped: number } {
  const now = options.now ?? Date.now();
  const maxResults = Math.min(MAX_RESULTS, Math.max(1, options.maxResults ?? MAX_RESULTS));
  const seenUrl = new Set<string>();
  const seenTitle = new Set<string>();
  const perDomain = new Map<string, number>();
  const kept: Array<{ result: RawWebResult; rank: number; quality: SourceQuality }> = [];
  for (const result of raw) {
    const url = String(result.url ?? '').trim();
    if (!isHttpUrl(url)) continue;
    const canonical = normalizeWebUrl(url);
    if (seenUrl.has(canonical)) continue;
    const title = safeText(result.title, 200);
    const titleKey = title.toLowerCase();
    if (!title || seenTitle.has(titleKey)) continue;
    if (result.score !== null && result.provider === 'deepseek' && result.score < 1) continue;
    if (result.score !== null && result.provider === 'tavily' && result.score < 0.25) continue;
    const host = hostOf(url);
    if (!host) continue;
    const used = perDomain.get(host) ?? 0;
    if (used >= 2) continue;
    seenUrl.add(canonical);
    seenTitle.add(titleKey);
    perDomain.set(host, used + 1);
    const quality = sourceQuality(url);
    kept.push({ result, rank: rankScore(result, now), quality });
  }
  kept.sort((a, b) => b.rank - a.rank || a.result.url.localeCompare(b.result.url));
  const hits: WebSearchHit[] = kept.slice(0, maxResults).map(({ result, quality }) => {
    const title = safeText(result.title, 200);
    const snippet = safeText(result.snippet || result.summary, 400);
    const summary = safeText(result.summary || result.snippet, 900);
    const siteName = safeText(result.siteName || hostOf(result.url), 120);
    const publishedAt = result.publishedAt ?? null;
    const dateStatus = webDateStatus(publishedAt, now);
    return {
      // 锚点基于返回给模型的规范化正文，避免原始摘要里的控制字符/截断差异造成锚点与正文不一致。
      anchorId: webAnchorIdFor(result.url, summary || snippet || title),
      title,
      url: result.url,
      siteName,
      snippet,
      summary,
      publishedAt,
      dateStatus,
      futureDated: dateStatus === 'future',
      undated: dateStatus === 'undated' || dateStatus === 'invalid',
      score: result.score,
      authority: result.authority,
      quality,
      provider: result.provider,
      verification: 'snippet'
    };
  });
  return { hits, dropped: Math.max(0, raw.length - hits.length) };
}

async function postJson(
  url: string,
  body: Record<string, unknown>,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<Record<string, unknown>> {
  try {
    assertEndpointTransport(url, '搜索服务地址');
    assertPlainEndpointUrl(new URL(url), '搜索服务地址');
  } catch (error) {
    throw new WebSearchRuntimeError(400, 'bad_endpoint', error instanceof Error ? error.message : '搜索服务地址不正确');
  }
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (error) {
    const message = error instanceof Error && /timeout|abort/i.test(error.name + error.message) ? '搜索服务超时' : '搜索服务连接失败';
    throw new WebSearchRuntimeError(502, 'provider_unreachable', message);
  }
  const text = await response.text();
  if (!response.ok) {
    throw new WebSearchRuntimeError(502, 'provider_error', '搜索服务返回 HTTP ' + response.status + (text ? '：' + text.slice(0, 160) : ''));
  }
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new WebSearchRuntimeError(502, 'provider_error', '搜索服务返回了无法解析的内容');
  }
}

function deepseekRoot(baseUrl: string): string {
  return (baseUrl.trim() || 'https://api.deepseek.com').replace(/\/+$/, '').replace(/\/v1$/, '');
}

class DeepSeekProvider implements WebSearchProvider {
  readonly id = 'deepseek' as const;
  private readonly root: string;
  constructor(private readonly config: WebSearchProviderConfig, private readonly timeoutMs = WEB_SEARCH_TIMEOUT_MS) {
    this.root = deepseekRoot(config.base_url);
  }
  private headers(): Record<string, string> { return { authorization: 'Bearer ' + this.config.apiKey }; }
  async search(input: { query: string; count: number; oriQuestion?: string }): Promise<RawWebResult[]> {
    const payload = await postJson(
      this.root + '/v1/tools/search',
      { query: input.query, count: input.count, ...(input.oriQuestion ? { ori_question: input.oriQuestion } : {}) },
      this.headers(),
      this.timeoutMs
    );
    const results = Array.isArray(payload.results) ? payload.results : [];
    return results.flatMap((item) => {
      const record = item as Record<string, unknown>;
      const url = typeof record.url === 'string' ? record.url : '';
      if (!isHttpUrl(url)) return [];
      return [{
        title: typeof record.title === 'string' ? record.title : '',
        url,
        snippet: typeof record.snippet === 'string' ? record.snippet : '',
        summary: typeof record.summary === 'string' ? record.summary : '',
        publishedAt: typeof record.date === 'string' ? record.date : null,
        score: typeof record.rerank_score === 'number' ? record.rerank_score : null,
        authority: typeof record.authority === 'number' ? record.authority : -1,
        siteName: typeof record.site_name === 'string' ? record.site_name : '',
        provider: 'deepseek' as const
      }];
    });
  }
  async fetch(url: string): Promise<{ title: string; text: string } | null> {
    const payload = await postJson(this.root + '/v1/tools/fetch', { url }, this.headers(), WEB_FETCH_TIMEOUT_MS);
    const text = typeof payload.content === 'string' ? payload.content : '';
    if (!text) return null;
    return { title: typeof payload.title === 'string' ? payload.title : hostOf(url), text };
  }
}

function tavilyRoot(baseUrl: string): string {
  return (baseUrl.trim() || 'https://api.tavily.com').replace(/\/+$/, '');
}

class TavilyProvider implements WebSearchProvider {
  readonly id = 'tavily' as const;
  private readonly root: string;
  constructor(private readonly config: WebSearchProviderConfig) { this.root = tavilyRoot(config.base_url); }
  /** 官方 OpenAPI 只声明 bearerAuth（Authorization: Bearer），请求体不再携带 api_key / api_keys。 */
  private headers(): Record<string, string> { return { authorization: 'Bearer ' + this.config.apiKey }; }
  async search(input: { query: string; count: number; oriQuestion?: string }): Promise<RawWebResult[]> {
    const payload = await postJson(this.root + '/search', {
      query: input.query,
      max_results: input.count,
      search_depth: 'basic',
      include_answer: false,
      // 官方文档：published_date 仅在 include_published_date=true（或 topic=news）时返回。
      include_published_date: true
    }, this.headers(), WEB_SEARCH_TIMEOUT_MS);
    const results = Array.isArray(payload.results) ? payload.results : [];
    return results.flatMap((item) => {
      const record = item as Record<string, unknown>;
      const url = typeof record.url === 'string' ? record.url : '';
      if (!isHttpUrl(url)) return [];
      const content = typeof record.content === 'string' ? record.content : '';
      return [{
        title: typeof record.title === 'string' ? record.title : '',
        url,
        snippet: content,
        summary: content,
        publishedAt: typeof record.published_date === 'string' ? record.published_date : null,
        score: typeof record.score === 'number' ? record.score : null,
        authority: -1,
        siteName: hostOf(url),
        provider: 'tavily' as const
      }];
    });
  }
  async fetch(url: string): Promise<{ title: string; text: string } | null> {
    const payload = await postJson(this.root + '/extract', { urls: [url] }, this.headers(), WEB_FETCH_TIMEOUT_MS);
    const results = Array.isArray(payload.results) ? payload.results : [];
    const first = results[0] as Record<string, unknown> | undefined;
    const text = first && typeof first.raw_content === 'string' ? first.raw_content : '';
    if (!text) return null;
    return { title: typeof first?.title === 'string' ? first.title : hostOf(url), text };
  }
}

export function createProvider(config: WebSearchProviderConfig): WebSearchProvider {
  // MiMo 的 web_search 只在对话请求内由服务商执行；没有可单独调用的搜索/抓取 API。
  if (config.provider === 'mimo') {
    throw new WebSearchRuntimeError(400, 'bad_request', 'MiMo 没有独立的搜索 API，只能通过高级模式在对话服务端联网');
  }
  return config.provider === 'tavily' ? new TavilyProvider(config) : new DeepSeekProvider(config);
}

function assessSufficiency(hits: WebSearchHit[], now: number): { level: 'ok' | 'weak' | 'empty'; reasons: string[] } {
  if (hits.length === 0) return { level: 'empty', reasons: ['没有找到可用结果；可以换一个更具体的 query，或直接说明检索不到。'] };
  const reasons: string[] = [];
  const official = hits.filter((hit) => hit.quality === 'official' || hit.quality === 'academic').length;
  const statuses = hits.map((hit) => hit.dateStatus ?? webDateStatus(hit.publishedAt, now));
  const future = statuses.filter((status) => status === 'future').length;
  const undated = statuses.filter((status) => status === 'undated').length;
  const invalid = statuses.filter((status) => status === 'invalid').length;
  const stale = statuses.filter((status) => status === 'stale').length;
  const missingDate = undated + invalid;
  if (hits.length < 3) reasons.push('可用结果偏少');
  if (official === 0) reasons.push('来源以媒体/社区/未知为主；涉及官方数据或文档时优先找官方或学术来源');
  if (future > 0) reasons.push('有 ' + future + ' 条日期晚于当前时间，可能是预测/日历数据，不要当作已发布事实');
  if (undated === hits.length) reasons.push('结果都没有发布日期，时效性未知');
  else if (invalid === hits.length) reasons.push('结果日期均无法解析，时效性未知');
  else {
    if (missingDate >= Math.ceil(hits.length / 2)) reasons.push('多数结果没有发布日期');
    if (invalid > 0) reasons.push('有 ' + invalid + ' 条发布日期无法解析，时效性未知');
  }
  if (stale > 0 && stale * 2 >= hits.length) reasons.push('多数结果发布日期较早（超过 2 年），可能不是最新信息');
  return { level: reasons.length === 0 ? 'ok' : 'weak', reasons };
}

export interface WebSearchRuntimeOptions {
  providerFactory?: WebSearchProviderFactory;
  now?: () => number;
  cacheTtlMs?: number;
  maxCache?: number;
  /** 抓取目标域名解析（测试注入，默认系统 DNS）。 */
  resolveHost?: HostResolver;
}

export class WebSearchRuntime {
  private readonly providerFactory: WebSearchProviderFactory;
  private readonly now: () => number;
  private readonly cacheTtlMs: number;
  private readonly maxCache: number;
  private readonly resolveHost?: HostResolver;
  private readonly cache = new Map<string, CachedSearch>();
  private readonly turns = new Map<string, TurnContext>();
  private readonly rate = new Map<string, number[]>();

  constructor(options: WebSearchRuntimeOptions = {}) {
    this.providerFactory = options.providerFactory ?? createProvider;
    this.now = options.now ?? Date.now;
    this.cacheTtlMs = options.cacheTtlMs ?? CACHE_TTL_MS;
    this.maxCache = options.maxCache ?? CACHE_MAX;
    this.resolveHost = options.resolveHost;
  }

  setTurnContext(input: AgentTurnContextInput): void {
    if (!input.agentName.trim()) throw new WebSearchRuntimeError(400, 'bad_request', 'agentName 不能为空');
    if (input.mode !== 'only-source' && input.mode !== 'source-first' && input.mode !== 'open') {
      throw new WebSearchRuntimeError(400, 'bad_request', '未知回答模式');
    }
    this.turns.set(input.agentName, {
      mode: input.mode,
      searchEnabled: Boolean(input.searchEnabled),
      nativeWeb: Boolean(input.nativeWeb),
      turnId: input.turnId || String(this.now()),
      expiresAt: this.now() + 10 * 60_000,
      searches: 0,
      fetches: 0
    });
  }

  getTurnContext(agentName: string): TurnContext | null {
    const context = this.turns.get(agentName);
    if (!context) return null;
    if (context.expiresAt < this.now()) { this.turns.delete(agentName); return null; }
    return context;
  }

  private assertAllowed(agentName: string, kind: 'search' | 'fetch'): void {
    const context = this.getTurnContext(agentName);
    if (context?.mode === 'only-source') throw new WebSearchRuntimeError(403, 'not_allowed_in_mode', 'only-source 模式不允许联网搜索');
    if (context && !context.searchEnabled) throw new WebSearchRuntimeError(403, 'web_disabled', '本轮已关闭联网搜索');
    // 本轮已由对话模型服务商在服务端联网（高级模式）时，禁止再走 Core 的独立搜索/抓取，避免双重计费。
    if (context?.nativeWeb) throw new WebSearchRuntimeError(403, 'native_web_active', '本轮已启用服务商服务端联网（高级模式），不能再调用 web.search / web.fetch');
    if (context) {
      if (kind === 'search' && context.searches >= SEARCH_MAX) throw new WebSearchRuntimeError(429, 'quota_exceeded', '本轮检索次数已用完');
      if (kind === 'fetch' && context.fetches >= FETCH_MAX) throw new WebSearchRuntimeError(429, 'quota_exceeded', '本轮抓取次数已用完');
    }
    const timestamps = (this.rate.get(agentName) ?? []).filter((time) => this.now() - time < 60 * 60_000);
    const lastMinute = timestamps.filter((time) => this.now() - time < 60_000).length;
    if (lastMinute >= RATE_PER_MINUTE) throw new WebSearchRuntimeError(429, 'rate_limited', '联网搜索太频繁，请稍后再试');
    if (timestamps.length >= RATE_PER_HOUR) throw new WebSearchRuntimeError(429, 'rate_limited', '联网搜索次数已达上限');
  }

  private record(agentName: string, kind: 'search' | 'fetch'): void {
    const timestamps = (this.rate.get(agentName) ?? []).filter((time) => this.now() - time < 60 * 60_000);
    timestamps.push(this.now());
    this.rate.set(agentName, timestamps);
    const context = this.getTurnContext(agentName);
    if (!context) return;
    if (kind === 'search') context.searches += 1;
    else context.fetches += 1;
  }

  private cacheKey(config: WebSearchProviderConfig, queries: string[], count: number): string {
    return config.provider + '|' + count + '|' + config.base_url + '|' + queries.join('\u0000');
  }

  private readCache(key: string): WebSearchResponse | null {
    const cached = this.cache.get(key);
    if (!cached) return null;
    if (cached.expiresAt < this.now()) { this.cache.delete(key); return null; }
    return cached.response;
  }

  private writeCache(key: string, response: WebSearchResponse): void {
    if (this.cache.size >= this.maxCache) {
      const first = this.cache.keys().next().value as string | undefined;
      if (first) this.cache.delete(first);
    }
    this.cache.set(key, { expiresAt: this.now() + this.cacheTtlMs, response });
  }

  async search(
    config: WebSearchProviderConfig,
    input: { agentName: string; queries: string[]; count?: number; question?: string }
  ): Promise<WebSearchResponse> {
    this.assertAllowed(input.agentName, 'search');
    const queries = [...new Set(input.queries.map((query) => String(query ?? '').trim()).filter(Boolean))].slice(0, MAX_QUERIES);
    if (queries.length === 0) throw new WebSearchRuntimeError(400, 'bad_request', 'queries 不能为空');
    for (const query of queries) {
      if (query.length > 128) throw new WebSearchRuntimeError(400, 'bad_request', '搜索词不能超过 128 字符');
    }
    const count = Math.min(12, Math.max(3, Math.trunc(input.count ?? config.max_results)));
    const cacheKey = this.cacheKey(config, queries, count);
    const cached = this.readCache(cacheKey);
    if (cached) return { ...cached, stats: { ...cached.stats, cache: true } };
    const startedAt = this.now();
    const provider = this.providerFactory(config);
    const raw: RawWebResult[] = [];
    for (const query of queries) {
      const results = await provider.search({ query, count, ...(input.question && config.send_original_question ? { oriQuestion: input.question.slice(0, 128) } : {}) });
      raw.push(...results);
    }
    const now = this.now();
    const filtered = filterWebResults(raw, { now });
    const quality = { academic: 0, official: 0, media: 0, community: 0, unknown: 0 };
    for (const hit of filtered.hits) quality[hit.quality] += 1;
    const sufficiency = assessSufficiency(filtered.hits, now);
    const stats: WebSearchStats = {
      fetched: raw.length,
      kept: filtered.hits.length,
      dropped: filtered.dropped,
      cache: false,
      ms: now - startedAt,
      quality,
      futureDated: filtered.hits.filter((hit) => hit.dateStatus === 'future').length,
      undated: filtered.hits.filter((hit) => hit.dateStatus === 'undated' || hit.dateStatus === 'invalid').length
    };
    const response: WebSearchResponse = {
      ok: true,
      queries,
      results: filtered.hits,
      stats,
      sufficiency,
      ...(sufficiency.reasons.length > 0 ? { hint: sufficiency.reasons.join('；') + '。' } : {})
    };
    this.writeCache(cacheKey, response);
    this.record(input.agentName, 'search');
    return response;
  }

  async fetch(config: WebSearchProviderConfig, input: { agentName: string; url: string }): Promise<WebFetchResponse> {
    this.assertAllowed(input.agentName, 'fetch');
    const rawUrl = String(input.url ?? '').trim();
    if (!isHttpUrl(rawUrl)) throw new WebSearchRuntimeError(400, 'bad_request', 'url 必须是 http(s) 地址');
    let parsed: URL;
    try { parsed = new URL(rawUrl); } catch { throw new WebSearchRuntimeError(400, 'bad_request', 'url 格式不正确'); }
    if (parsed.protocol !== 'https:' && !isLocalOrLanHost(parsed.hostname)) {
      throw new WebSearchRuntimeError(400, 'bad_request', '网页抓取只允许 https（本机/局域网除外）');
    }
    try {
      await assertFetchTargetAllowed({
        url: parsed,
        ...(this.resolveHost ? { resolveHost: this.resolveHost } : {})
      });
    } catch (error) {
      if (error instanceof WebFetchPolicyError) {
        throw new WebSearchRuntimeError(400, error.code, error.message);
      }
      throw error;
    }
    const provider = this.providerFactory(config);
    const result = await provider.fetch(rawUrl);
    if (!result) throw new WebSearchRuntimeError(404, 'not_found', '没有抓到网页正文');
    const normalized = normalizeWebText(result.text);
    if (!normalized) throw new WebSearchRuntimeError(404, 'not_found', '没有抓到有效网页正文');
    const truncated = normalized.length > WEB_FETCH_BODY_MAX_CHARS;
    let text = truncated
      ? sliceSafe(normalized, WEB_FETCH_BODY_MAX_CHARS) + WEB_FETCH_TRUNCATION_MARKER
      : normalized;
    text = sliceSafe(text, WEB_FETCH_TEXT_MAX_CHARS);
    // 哈希与锚点都基于实际返回给模型的最终正文（规范化/截断/标记之后），保证可回溯一致。
    const quality = assessWebFetchQuality(text);
    this.record(input.agentName, 'fetch');
    return {
      ok: true,
      url: rawUrl,
      title: safeText(result.title, 200),
      text,
      truncated,
      fetchedAt: new Date(this.now()).toISOString(),
      contentHash: 'sha256:' + createHash('sha256').update(text).digest('hex'),
      anchorId: webAnchorIdFor(rawUrl, text.slice(0, 200)),
      verification: 'fetched',
      quality,
      ...(quality.level === 'low'
        ? { hint: '抓取正文质量偏低（' + quality.reasons.join('；') + '），建议结合摘要、换官方来源或进一步核验，不要只据此处推断细节。' }
        : {})
    };
  }

  async check(config: WebSearchProviderConfig): Promise<WebSearchCheckResult> {
    const startedAt = this.now();
    try {
      const provider = this.providerFactory(config);
      const results = await provider.search({ query: 'DeepSeek 官方文档', count: 3 });
      return {
        ok: true,
        provider: config.provider,
        message: '连接成功，返回 ' + results.length + ' 条结果',
        latency_ms: this.now() - startedAt,
        ...(results[0]?.url ? { sample_url: results[0].url } : {})
      };
    } catch (error) {
      return { ok: false, provider: config.provider, message: error instanceof Error ? error.message : String(error), latency_ms: this.now() - startedAt };
    }
  }
}
