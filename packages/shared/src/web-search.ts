/**
 * 联网搜索的共享契约（配置、结果、网页锚点、轮次上下文）。
 *
 * 这里不发起网络请求：Core 负责 provider 调用与筛选，bridge 只转发；
 * 前端用同一份类型渲染引用与设置。
 */

export const WEB_SEARCH_PROVIDERS = [
  { id: 'deepseek', label: 'DeepSeek', defaultBaseUrl: 'https://api.deepseek.com' },
  { id: 'tavily', label: 'Tavily', defaultBaseUrl: 'https://api.tavily.com' },
  // MiMo 没有独立的 Search/Fetch API，只能通过高级模式（服务端 web_search）使用。
  { id: 'mimo', label: 'MiMo', defaultBaseUrl: 'https://api.xiaomimimo.com/v1' }
] as const;

export type WebSearchProviderId = (typeof WEB_SEARCH_PROVIDERS)[number]['id'];

export function isWebSearchProviderId(value: unknown): value is WebSearchProviderId {
  return typeof value === 'string' && WEB_SEARCH_PROVIDERS.some((provider) => provider.id === value);
}

export function webSearchProvider(id: string): (typeof WEB_SEARCH_PROVIDERS)[number] | null {
  return WEB_SEARCH_PROVIDERS.find((provider) => provider.id === id) ?? null;
}

export interface WebSearchConfigRecord {
  enabled: boolean;
  provider: WebSearchProviderId;
  /** 空串表示使用 provider 默认地址。 */
  base_url: string;
  /** 单次检索返回条数（进入筛选前）。 */
  max_results: number;
  /** 是否允许把用户问题原文作为 ori_question 发给 provider（默认 true）。 */
  send_original_question: boolean;
  /** 高级模式：内置助手改用当前对话模型服务商的服务端联网工具（DeepSeek / MiMo）。 */
  native: boolean;
  has_key: boolean;
}

export interface WebSearchConfigUpdate {
  enabled?: boolean;
  provider?: WebSearchProviderId;
  base_url?: string;
  max_results?: number;
  send_original_question?: boolean;
  native?: boolean;
  api_key?: string;
  clear_api_key?: boolean;
}

export interface WebSearchCheckResult {
  ok: boolean;
  provider: WebSearchProviderId;
  message: string;
  latency_ms?: number;
  sample_url?: string;
}

export type WebSearchVerification = 'snippet' | 'fetched' | 'link-only';

export interface WebSearchHit {
  /** 稳定网页锚点：w + FNV-1a(url + quote)。 */
  anchorId: string;
  title: string;
  url: string;
  siteName: string;
  snippet: string;
  summary: string;
  publishedAt: string | null;
  /** provider 的相关性分数（归一化前）；没有则为 null。 */
  score: number | null;
  /** 来源权威性 0–4；未知 -1。 */
  authority: number;
  /** 机器可读的来源质量档：academic / official / media / community / unknown。 */
  quality: 'academic' | 'official' | 'media' | 'community' | 'unknown';
  provider: WebSearchProviderId;
  verification: WebSearchVerification;
  /**
   * 发布日期相对本次检索时刻的状态：
   * ok=正常已发布；future=晚于当前（可能是预测/日历）；stale=超过 2 年；undated=缺失；invalid=无法解析。
   */
  dateStatus?: WebDateStatus;
  /** 日期晚于当前时间；仅未来日期为 true（明确提醒不要当作已发布事实）。 */
  futureDated?: boolean;
  /** 缺少有效发布日期（缺失或无法解析）。 */
  undated?: boolean;
}

export type WebDateStatus = 'ok' | 'future' | 'stale' | 'undated' | 'invalid';

export interface WebSearchStats {
  fetched: number;
  kept: number;
  dropped: number;
  cache: boolean;
  ms: number;
  /** 筛选后来源质量分布（给模型判断证据强弱，不是答案）。 */
  quality: { academic: number; official: number; media: number; community: number; unknown: number };
  /** 日期晚于当前时间的结果数（可能是预测/日历数据）。 */
  futureDated: number;
  /** 没有有效发布日期（缺失或无法解析）的结果数。 */
  undated: number;
}

/** 通用证据充分性信号：只描述来源结构，不替模型下结论。 */
export interface WebSearchSufficiency {
  level: 'ok' | 'weak' | 'empty';
  reasons: string[];
}

export interface WebSearchResponse {
  ok: true;
  queries: string[];
  results: WebSearchHit[];
  stats: WebSearchStats;
  /** 通用充分性信号；模型据此决定是否换 query / 抓官方页 / 说明不足。 */
  sufficiency: WebSearchSufficiency;
  /** 给模型看的通用提示（检索不足/被截断时非空）。 */
  hint?: string;
}

export interface WebFetchResponse {
  ok: true;
  url: string;
  title: string;
  text: string;
  truncated: boolean;
  fetchedAt: string;
  contentHash: string;
  /** 抓取正文的稳定锚点（模型可用 [[cite:<anchorId>]] 引用）。 */
  anchorId: string;
  verification: 'fetched';
  /** 抓取正文质量信号（可选；正文过短/可读信息少时为 low）。 */
  quality?: WebFetchQuality;
  /** 低质量时给模型的通用提示。 */
  hint?: string;
}

export interface WebFetchQuality {
  level: 'ok' | 'low';
  chars: number;
  reasons: string[];
}

/**
 * 应用层（QaChatPanel/agent-citations）当前把抓取正文截到 4000 字用于契约核验。
 * 部署时 Core 返回不得超过这个上限，否则模型可见的尾部正文在核验时会被误报 `web_quote_not_found`。
 * 后续前端接线可改为直接 import 此常量。
 */
export const WEB_FETCH_APP_VERIFY_MAX_CHARS = 4000;

/** 返回给模型的抓取正文最终上限（含截断标记），与核验端保留上限对齐。 */
export const WEB_FETCH_TEXT_MAX_CHARS = WEB_FETCH_APP_VERIFY_MAX_CHARS;

/** 正文被截断时追加在末尾的可见标记；模型据此知道后续内容未返回。 */
export const WEB_FETCH_TRUNCATION_MARKER = '\n\n[网页正文已截断：仅返回开头部分，请勿推断未返回内容]';

/** 截断时保留的正文字符数（为可见截断标记预留空间，保证最终文本不超出上限）。 */
export const WEB_FETCH_BODY_MAX_CHARS = Math.max(0, WEB_FETCH_TEXT_MAX_CHARS - WEB_FETCH_TRUNCATION_MARKER.length);

export type AgentTurnMode = 'only-source' | 'source-first' | 'open';

export interface AgentTurnContextInput {
  agentName: string;
  mode: AgentTurnMode;
  searchEnabled: boolean;
  /** 本轮是否已启用当前对话模型服务商的服务端联网；启用时禁止再调用 Core 的 web.search / web.fetch。 */
  nativeWeb?: boolean;
  turnId: string;
}

/** 去掉追踪参数、hash 和尾斜杠，供去重与锚点使用。 */
export function normalizeWebUrl(rawUrl: string): string {
  const value = String(rawUrl ?? '').trim();
  if (!value) return '';
  let parsed: URL;
  try { parsed = new URL(value); } catch { return value; }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return value;
  parsed.hash = '';
  const drop = [...parsed.searchParams.keys()].filter((key) => /^(utm_|fbclid$|gclid$|spm$|ref$|from$)/i.test(key));
  for (const key of drop) parsed.searchParams.delete(key);
  parsed.hostname = parsed.hostname.toLowerCase();
  parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
  return parsed.toString().replace(/\/$/, '');
}

export function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch { return false; }
}

/** FNV-1a 32 位；同一 (规范化 url, quote) 永远得到同一 id。 */
export function webAnchorIdFor(url: string, quote: string): string {
  const seed = 'web\u0000' + normalizeWebUrl(url) + '\u0000' + String(quote ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return 'w' + hash.toString(36);
}
