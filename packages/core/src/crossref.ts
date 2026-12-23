/**
 * DOI → Crossref 题录补全（合规说明）。
 *
 * 数据来源：Crossref 公开 REST API（https://api.crossref.org/works/{doi}）。
 * 许可与使用边界（据 Crossref 官方文档「REST API」与「Access and authentication」）：
 * - 无需注册或 API Key，公开池即可访问；
 * - Crossref 元数据绝大多数不受版权限制、可用于任意用途，但部分摘要可能受出版商/作者版权保护，
 *   因此这里只取题录字段（标题、责任者、刊名/出版社、出版地、年卷期页、类型），不取摘要；
 * - 可识别 User-Agent（含应用版本与项目地址，作为可识别的联系信息，绝不使用匿名 UA）；
 * - 只在用户明确点击「按 DOI 补全」时按需请求单条，不批量抓取、不自动轮询；
 *   不取摘要/全文，仅取题录字段；失败不改动文献，manual 手改值永不覆盖。
 * - 本模块自带 10 分钟内存缓存、429/5xx 指数退避（尊重 Retry-After）；
 *   2026-12-20 复核官方来源：Crossref「REST API / Access and authentication / Metadata Retrieval / Metadata License」。
 *
 * 本模块只做「查询 + 解析」，不直接写库：合并入文献由 Store.applyNetworkMetadata 按来源优先级
 * （network）完成——不覆盖 manual / zotero 的已有值，只补空或覆盖更低优先级的来源。
 */
import {
  normalizeCreators,
  type DocumentCreator,
  type DocumentType
} from '@studianda/shared';

/** Crossref 单条记录解析后的题录（字段缺失时省略）。 */
export interface CrossrefMetadata {
  doi: string;
  title?: string;
  creators?: DocumentCreator[];
  /** 期刊名（期刊论文）或出版社（图书等），按本地 publication 口径合并。 */
  publication?: string;
  /** 图书出版地（Crossref publisher-location，如「示例城」/「示例市」）。 */
  publisherPlace?: string;
  year?: string;
  volume?: string;
  issue?: string;
  pageRange?: string;
  /** 映射后的本地文献类型（Zotero itemType 风格，如 journalArticle / book）。 */
  docType?: DocumentType;
  /** Crossref 原始类型（调试/提示用，不落库）。 */
  crossrefType?: string;
}

export interface CrossrefLookupOptions {
  /** 测试注入；默认使用全局 fetch。 */
  fetchImpl?: typeof fetch;
  /** 覆盖 User-Agent；默认带应用名/版本与项目地址。 */
  userAgent?: string;
  timeoutMs?: number;
  /** 429/5xx 或瞬时网络错误的最大重试次数（默认 2，最多 5）。 */
  maxRetries?: number;
  /** 指数退避的基准毫秒数（默认 800；测试可注入更小值）。 */
  retryBaseDelayMs?: number;
  /** 测试注入的等待函数，默认 setTimeout。 */
  sleepImpl?: (ms: number) => Promise<void>;
  /** 是否读写本模块的 10 分钟内存缓存（默认 true；测试可关闭）。 */
  cache?: boolean;
}

const CROSSREF_WORKS_URL = 'https://api.crossref.org/works/';
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 800;
const RETRY_MAX_DELAY_MS = 8_000;
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX_ENTRIES = 64;
const RETRYABLE_HTTP_STATUS = new Set([429, 500, 502, 503, 504]);

/** 按 DOI 的短时内存缓存：只留在当前进程内，不落盘、不上传；DOI 相同即复用题录。 */
const lookupCache = new Map<string, { expiresAt: number; value: CrossrefMetadata }>();

/** 测试与“清空缓存”场景可显式清空；正常使用一般无需调用。 */
export function clearCrossrefLookupCache(): void {
  lookupCache.clear();
}

function cloneMetadata(value: CrossrefMetadata): CrossrefMetadata {
  return JSON.parse(JSON.stringify(value)) as CrossrefMetadata;
}

/** Retry-After 可为秒数或 HTTP 日期；解析失败时用指数退避值。结果封顶在 RETRY_MAX_DELAY_MS。 */
function retryAfterMs(header: string | null, fallbackMs: number): number {
  if (!header) return fallbackMs;
  const trimmed = header.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, RETRY_MAX_DELAY_MS);
  const at = Date.parse(trimmed);
  if (Number.isFinite(at)) return Math.min(Math.max(0, at - Date.now()), RETRY_MAX_DELAY_MS);
  return fallbackMs;
}

/**
 * 规范化用户输入/库里的 DOI：去掉 https://doi.org/、doi: 前缀与首尾空白/末尾标点，统一小写。
 * 不校验注册状态；格式不像 DOI 时返回空串，让调用方给出明确提示。
 */
export function normalizeDoiInput(raw: string): string {
  const value = String(raw ?? '')
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .replace(/[.,;:)\]}。，；]+$/g, '')
    .trim()
    .toLowerCase();
  return /^10\.\d{4,9}\/\S+$/.test(value) ? value : '';
}

/** Crossref type → 本地 Zotero 风格 itemType；未登记的类型返回 undefined（不猜）。 */
export function crossrefTypeToDocumentType(type: string): DocumentType | undefined {
  switch (type) {
    case 'journal-article':
      return 'journalArticle';
    case 'book':
    case 'monograph':
    case 'edited-book':
    case 'reference-book':
      return 'book';
    case 'book-chapter':
    case 'book-section':
    case 'book-part':
      return 'bookSection';
    case 'proceedings-article':
      return 'conferencePaper';
    case 'dissertation':
      return 'thesis';
    case 'report':
    case 'report-series':
      return 'report';
    case 'posted-content':
      return 'preprint';
    case 'dataset':
      return 'dataset';
    case 'standard':
    case 'standard-series':
      return 'standard';
    default:
      return undefined;
  }
}

function cleanText(raw: string): string {
  // Crossref 标题等字段可能带 JATS/HTML 内联标签；题录只保留纯文本。
  return raw
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function firstString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    const first = value.find((item) => typeof item === 'string' && item.trim());
    return typeof first === 'string' ? first : '';
  }
  return '';
}

function yearOf(message: Record<string, unknown>): string {
  for (const key of ['issued', 'published-print', 'published-online', 'published', 'created']) {
    const date = message[key];
    if (!date || typeof date !== 'object') continue;
    const parts = (date as { 'date-parts'?: unknown })['date-parts'];
    if (!Array.isArray(parts) || !Array.isArray(parts[0])) continue;
    const year = parts[0][0];
    if (typeof year === 'number' && Number.isFinite(year) && year > 0) return String(Math.trunc(year));
    if (typeof year === 'string' && /^\d{4}$/.test(year.trim())) return year.trim();
  }
  return '';
}

function creatorsOf(
  message: Record<string, unknown>,
  key: 'author' | 'editor' | 'translator'
): DocumentCreator[] {
  const list = Array.isArray(message[key]) ? (message[key] as unknown[]) : [];
  const role = key === 'author' ? 'author' : key === 'editor' ? 'editor' : 'translator';
  const out: DocumentCreator[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const family = cleanText(typeof record.family === 'string' ? record.family : '');
    const given = cleanText(typeof record.given === 'string' ? record.given : '');
    const literal = cleanText(typeof record.name === 'string' ? record.name : '');
    if (family) {
      out.push({ family, ...(given ? { given } : {}), role });
    } else if (literal) {
      // 机构作者只有 name：按字面名保存。
      out.push({ family: literal, literal, role });
    }
  }
  return out;
}

/**
 * 解析 Crossref `/works/{doi}` 响应里的 `message` 对象。
 * 只读取题录所需字段，忽略 abstract（可能有版权）等正文型字段。
 */
export function parseCrossrefWork(raw: unknown, fallbackDoi = ''): CrossrefMetadata {
  if (!raw || typeof raw !== 'object') throw new Error('Crossref 返回了无法解析的内容。');
  const message = raw as Record<string, unknown>;
  const crossrefType = typeof message.type === 'string' ? message.type.trim() : '';
  const doi =
    typeof message.DOI === 'string' && message.DOI.trim()
      ? message.DOI.trim().toLowerCase()
      : normalizeDoiInput(fallbackDoi);

  const titleRaw = cleanText(firstString(message.title));
  const title = titleRaw.slice(0, 500) || undefined;

  const creators = normalizeCreators([
    ...creatorsOf(message, 'author'),
    ...creatorsOf(message, 'editor'),
    ...creatorsOf(message, 'translator')
  ]);

  const containerTitle = cleanText(firstString(message['container-title'])).slice(0, 200);
  const publisher = cleanText(typeof message.publisher === 'string' ? message.publisher : '').slice(0, 200);
  const journalLike = [
    'journal-article',
    'proceedings-article',
    'magazine-article',
    'newspaper-article',
    'posted-content'
  ].includes(crossrefType);
  // 本地 publication 一列两用：期刊论文存刊名/会议名，图书类存出版社。
  const publication = journalLike ? containerTitle || publisher : publisher || containerTitle;

  const publisherPlace = cleanText(
    typeof message['publisher-location'] === 'string' ? message['publisher-location'] : ''
  ).slice(0, 120);

  const str = (value: unknown, max: number): string =>
    typeof value === 'string' ? cleanText(value).slice(0, max) : '';
  const volume = str(message.volume, 40);
  const issue = str(message.issue, 40);
  const pageRange = str(message.page, 60);
  const year = yearOf(message);
  const docType = crossrefTypeToDocumentType(crossrefType);

  return {
    doi,
    ...(title ? { title } : {}),
    ...(creators.length > 0 ? { creators } : {}),
    ...(publication ? { publication } : {}),
    ...(publisherPlace ? { publisherPlace } : {}),
    ...(year ? { year } : {}),
    ...(volume ? { volume } : {}),
    ...(issue ? { issue } : {}),
    ...(pageRange ? { pageRange } : {}),
    ...(docType ? { docType } : {}),
    ...(crossrefType ? { crossrefType } : {})
  };
}

/** 发起一次 Crossref 单条 DOI 查询（不写库；礼貌池标识 + 超时 + 指数退避 + 短时内存缓存）。 */
export async function lookupCrossref(
  rawDoi: string,
  options: CrossrefLookupOptions = {}
): Promise<CrossrefMetadata> {
  const doi = normalizeDoiInput(rawDoi);
  if (!doi) throw new Error('DOI 格式不正确（应类似 10.1000/xyz123）。');
  const useCache = options.cache !== false;
  if (useCache) {
    const hit = lookupCache.get(doi);
    if (hit && hit.expiresAt > Date.now()) return cloneMetadata(hit.value);
    if (hit) lookupCache.delete(doi);
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  // 可识别 UA 是证据链的一部分：带应用名、版本与项目地址（联系信息），不得改成匿名 UA。
  const userAgent =
    options.userAgent ??
    `Studianda/${process.env.STUDIANDA_VERSION?.trim() || '0.1'} (https://github.com/SNLCC/studianda)`;
  // 只发送 DOI，不附加 mailto 或任何用户联系方式。
  const url = `${CROSSREF_WORKS_URL}${encodeURIComponent(doi)}`;
  // 仅在用户点击的这一次查询内部重试：不排队、不后台轮询、不扩大为批量抓取。
  const maxRetries = Math.max(0, Math.min(5, Math.trunc(options.maxRetries ?? DEFAULT_MAX_RETRIES)));
  const baseDelay = Math.max(1, options.retryBaseDelayMs ?? RETRY_BASE_DELAY_MS);
  const sleep = options.sleepImpl ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let response!: Response;
  for (let attempt = 0; ; attempt += 1) {
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json', 'User-Agent': userAgent },
        signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
      });
    } catch (error) {
      const name = (error as { name?: string } | null)?.name ?? '';
      const timedOut = name === 'TimeoutError' || name === 'AbortError';
      if (!timedOut && attempt < maxRetries) {
        await sleep(Math.min(baseDelay * 2 ** attempt, RETRY_MAX_DELAY_MS));
        continue;
      }
      if (timedOut) {
        throw new Error('连接 Crossref 超时，请检查网络后重试。');
      }
      throw new Error(
        '无法连接 Crossref 服务：' + (error instanceof Error ? error.message : String(error))
      );
    }
    if (RETRYABLE_HTTP_STATUS.has(response.status) && attempt < maxRetries) {
      await sleep(retryAfterMs(response.headers.get('retry-after'), Math.min(baseDelay * 2 ** attempt, RETRY_MAX_DELAY_MS)));
      continue;
    }
    break;
  }
  if (response.status === 404) {
    throw new Error('Crossref 没有收录这个 DOI（可能尚未注册，或不是 Crossref 注册的 DOI）。');
  }
  if (response.status === 429) {
    throw new Error('Crossref 请求过于频繁，请稍后再试。');
  }
  if (!response.ok) {
    throw new Error(`Crossref 返回 HTTP ${response.status}，暂时无法补全题录。`);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('Crossref 返回的内容不是合法 JSON。');
  }
  const message =
    payload && typeof payload === 'object' && 'message' in payload
      ? (payload as { message?: unknown }).message
      : payload;
  const metadata = parseCrossrefWork(message, doi);
  if (useCache) {
    const now = Date.now();
    for (const [key, entry] of lookupCache) {
      if (entry.expiresAt <= now) lookupCache.delete(key);
    }
    while (lookupCache.size >= CACHE_MAX_ENTRIES) {
      const oldest = lookupCache.keys().next().value;
      if (typeof oldest !== 'string') break;
      lookupCache.delete(oldest);
    }
    lookupCache.set(doi, { expiresAt: now + CACHE_TTL_MS, value: cloneMetadata(metadata) });
  }
  return metadata;
}
