import { WEB_FETCH_TEXT_MAX_CHARS } from '@studianda/shared';
import type { AnswerContractResult } from '@studianda/shared';

export interface DocumentAgentCitation {
  kind?: 'document';
  documentId: string;
  page: number;
  quote: string;
  /** Phase 5.1b：工具结果里的稳定锚点 id（模型用 [[cite:<anchorId>]] 引用）。 */
  anchorId?: string;
  /** 行级定位（工具结果带行号时）。 */
  lineStart?: number;
  lineEnd?: number;
  /**
   * quote 只是整页正文的页首摘录（library.pages 的页对象），并非所引具体原文。
   * 点击跳转不能用它直接高亮页首，应优先按回答中引用标记前的论述定位。
   */
  wholePage?: boolean;
}

export interface WebAgentCitation {
  kind: 'web';
  url: string;
  title: string;
  siteName?: string;
  publishedAt?: string;
  quote: string;
  anchorId?: string;
  /** 弱核验层级：link-only < snippet < fetched。 */
  verification?: 'snippet' | 'fetched' | 'link-only';
  /** 抓取正文（仅 fetched 引用；用于契约核验，历史里限制长度）。 */
  fetchedText?: string;
}

export type AgentCitation = DocumentAgentCitation | WebAgentCitation;

/** 消息里最多保存多少条实际被正文引用的来源（展示上限之外的锚点按未解析处理）。 */
export const MAX_SAVED_CITATIONS = 60;

/**
 * 一轮生成过程中最多收集多少条工具返回的来源。
 *
 * 收集上限必须高于保存上限：回答正文里引用的锚点可能在工具结果顺序里排在
 * 第 61 位之后，收集阶段若按保存上限截断，这些锚点会直接丢失、被当成
 * 「本轮来源里找不到」。保存时再由 selectSavedCitations 按正文首次引用顺序
 * 截到 MAX_SAVED_CITATIONS。
 */
export const MAX_COLLECTED_CITATIONS = 200;

/** 运行时逐字核验最多读取多少页原文（控制异步请求量）。 */
export const MAX_VERIFIED_PAGES = 12;

const ANCHOR_MARKER = /\[\[cite:([A-Za-z0-9_-]{1,64})\]\]/g;

/**
 * 正文 [[cite:<anchorId>]] 的首次出现顺序（去重）。
 * 引用筛选、展示编号、页源核验共用这一份顺序，保证「正文先引用谁，谁就排前面」。
 */
export function citedAnchorIdsInText(text: string): string[] {
  const source = String(text ?? '');
  const order: string[] = [];
  ANCHOR_MARKER.lastIndex = 0;
  let match = ANCHOR_MARKER.exec(source);
  while (match) {
    const anchorId = match[1]!;
    if (!order.includes(anchorId)) order.push(anchorId);
    match = ANCHOR_MARKER.exec(source);
  }
  return order;
}

export function isWebCitation(citation: AgentCitation): citation is WebAgentCitation {
  return citation.kind === 'web';
}

export function parseToolPayload(value: unknown, depth = 0): unknown {
  if (depth > 5) return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return value;
    try { return parseToolPayload(JSON.parse(trimmed), depth + 1); } catch { return value; }
  }
  if (Array.isArray(value)) return value.map((item) => parseToolPayload(item, depth + 1));
  if (!value || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>;
  if (Array.isArray(record.content)) {
    const texts = record.content
      .map((item) => (item && typeof item === 'object' && typeof (item as Record<string, unknown>).text === 'string' ? (item as Record<string, unknown>).text as string : ''))
      .filter(Boolean);
    if (texts.length) return texts.map((text) => parseToolPayload(text, depth + 1));
  }
  if ('data' in record) return parseToolPayload(record.data, depth + 1);
  if ('result' in record) return parseToolPayload(record.result, depth + 1);
  return value;
}

export function collectCitations(value: unknown, fallbackDocumentId: string, out: AgentCitation[], depth = 0): void {
  // 收集上限要明显高于单条消息保存上限：长回答可能引用几十处，不能先在这里被截断。
  if (depth > 6 || out.length > 200) return;
  if (Array.isArray(value)) { for (const item of value) collectCitations(item, fallbackDocumentId, out, depth + 1); return; }
  if (!value || typeof value !== 'object') return;
  const record = value as Record<string, unknown>;
  const documentId = typeof record.documentId === 'string' ? record.documentId : fallbackDocumentId;
  const page = typeof record.page === 'number' ? Math.trunc(record.page) : 0;
  const text = [record.quote, record.snippet, record.text, record.content].find((item) => typeof item === 'string' && item.trim()) as string | undefined;
  // 网页结果：带 anchorId + url 的工具结果（Core web.search / web.fetch 的输出）。
  const webUrl = typeof record.url === 'string' && /^https?:\/\//i.test(record.url) ? record.url : '';
  const webAnchor = typeof record.anchorId === 'string' && record.anchorId.startsWith('w') ? record.anchorId : '';
  if (webUrl && webAnchor) {
    const quote = String(record.snippet ?? record.summary ?? record.quote ?? record.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const verification: WebAgentCitation['verification'] =
      record.verification === 'fetched' || record.verification === 'link-only' ? record.verification : 'snippet';
    // 与 Core 抓取返回给模型的正文上限同源，避免把实际可引用的后段文本截掉造成 web_quote_not_found。
    const fetchedText = typeof record.text === 'string' && record.text.trim() ? record.text.slice(0, WEB_FETCH_TEXT_MAX_CHARS) : undefined;
    if (!out.some((item) => isWebCitation(item) && item.anchorId === webAnchor)) {
      out.push({
        kind: 'web',
        url: webUrl,
        title: String(record.title ?? webUrl).slice(0, 200),
        ...(typeof record.siteName === 'string' ? { siteName: record.siteName } : {}),
        ...(typeof record.publishedAt === 'string' && record.publishedAt ? { publishedAt: record.publishedAt } : {}),
        quote,
        anchorId: webAnchor,
        verification,
        ...(fetchedText ? { fetchedText } : {})
      });
    }
  }
  if (page > 0 && documentId) {
    const quote = text ? text.replace(/\s+/g, ' ').trim().slice(0, 160) : '';
    const anchorId = typeof record.anchorId === 'string' && record.anchorId ? record.anchorId : undefined;
    const lineStart = typeof record.lineStart === 'number' ? record.lineStart : undefined;
    const lineEnd = typeof record.lineEnd === 'number' ? record.lineEnd : undefined;
    // 只有整页 text、没有 quote/snippet 的锚点来自 library.pages 的页对象。
    // 这类 anchor 的 quote 是页首摘录，不是回答依据的具体引文。
    const wholePage =
      !(typeof record.quote === 'string' && record.quote.trim()) &&
      !(typeof record.snippet === 'string' && record.snippet.trim()) &&
      typeof record.text === 'string' &&
      record.text.trim().length > 0;
    if (!out.some((item) => !isWebCitation(item) && item.documentId === documentId && item.page === page && item.quote === quote && item.anchorId === anchorId)) {
      out.push({ documentId, page, quote, anchorId, lineStart, lineEnd, ...(wholePage ? { wholePage: true } : {}) });
    }
  }
  for (const key of ['pages', 'results', 'items', 'data', 'content']) {
    if (key in record) collectCitations(record[key], documentId, out, depth + 1);
  }
}

/** 消息正文里 [[cite:<anchorId>]] 的出现顺序 → 上标序号。 */
export function citationNumberMap(text: string, citations: AgentCitation[]): Record<string, number> {
  const map: Record<string, number> = {};
  let next = 1;
  for (const anchorId of citedAnchorIdsInText(text)) {
    if (citations.some((item) => item.anchorId === anchorId)) map[anchorId] = next++;
  }
  return map;
}

/** 按 anchorId 找引用；没有 anchorId 的旧数据返回 undefined。 */
export function citationByAnchorId(citations: AgentCitation[], anchorId: string): AgentCitation | undefined {
  if (!anchorId) return undefined;
  return citations.find((item) => item.anchorId === anchorId);
}

/** 本轮正文实际引用到的一页原文（已按 documentId+page 去重）。 */
export interface CitedPageRef {
  documentId: string;
  page: number;
  /** 该页是否有带行号元数据的引文：只有 true 才值得读页行数组。 */
  checkLines: boolean;
}

/**
 * 逐字核验要读取的页：只取本轮正文真正引用到的文献锚点，按首次引用顺序去重，
 * 并封顶 maxPages（默认 12）。没有引文摘录的锚点无法做逐字核对，直接跳过；
 * 网页引用没有页文本，也跳过。
 */
export function citedDocumentPageRefs(
  text: string,
  citations: AgentCitation[],
  maxPages = MAX_VERIFIED_PAGES
): CitedPageRef[] {
  const limit = Math.max(1, Math.trunc(maxPages));
  const refs = new Map<string, CitedPageRef>();
  for (const anchorId of citedAnchorIdsInText(text)) {
    const hit = citationByAnchorId(citations, anchorId);
    if (!hit || isWebCitation(hit)) continue;
    if (!hit.documentId || !Number.isFinite(hit.page) || hit.page <= 0) continue;
    if (!String(hit.quote ?? '').trim()) continue;
    const key = hit.documentId + ':' + hit.page;
    const hasLines = typeof hit.lineStart === 'number' && typeof hit.lineEnd === 'number';
    const existing = refs.get(key);
    if (existing) {
      if (hasLines) existing.checkLines = true;
      continue;
    }
    if (refs.size >= limit) break;
    refs.set(key, { documentId: hit.documentId, page: hit.page, checkLines: hasLines });
  }
  return [...refs.values()];
}

/**
 * 消息保存的来源（证据卫生）：有行内锚点时只留正文实际引用到的条目（按首次引用顺序），
 * 最多 max 条；整条回答没有行内锚点时无从判断哪些被引用，退回本轮来源列表（同样封顶），
 * 避免旧式回答连来源列表都看不到。
 */
export function selectSavedCitations(
  text: string,
  citations: AgentCitation[],
  max = MAX_SAVED_CITATIONS
): AgentCitation[] {
  const limit = Math.max(0, Math.trunc(max));
  if (limit === 0) return [];
  const byAnchor = new Map<string, AgentCitation>();
  for (const citation of citations) {
    if (!citation.anchorId || byAnchor.has(citation.anchorId)) continue;
    byAnchor.set(citation.anchorId, citation);
  }
  const order = citedAnchorIdsInText(text);
  if (order.length > 0) {
    const referenced: AgentCitation[] = [];
    for (const anchorId of order) {
      const hit = byAnchor.get(anchorId);
      if (hit) referenced.push(hit);
    }
    return referenced.slice(0, limit);
  }
  return citations.slice(0, limit);
}

/**
 * 消息上的核验摘要（只存代码与计数，不存引文/页原文）。
 * 字段均为可选是为了兼容历史里已保存的旧消息。
 */
export interface AnswerVerificationSummary {
  codes: string[];
  unresolved: number;
  sourceChanged: number;
  misplaced: number;
  uncited: number;
  unsupported: number;
  /** 行号区间与引文对不上的条数。 */
  lineMismatch?: number;
  /** 规则判不了、交给抽样 judge 的条数。 */
  modelChecked?: number;
  modelUnsupported?: number;
  /** 网页引文在抓取正文中找不到的条数。 */
  webQuote?: number;
  /** 仅靠页码弱引用支撑的句数（单列，不计入严格引用覆盖率）。 */
  weakCited?: number;
  /** 句末/标注位置识别出的弱引用条数（含已读/未读）。 */
  weakCitations?: number;
  /** 弱引用页码不在读取记录中的条数（只提示，不改写回答）。 */
  pageNotRead?: number;
}

/** 契约核验结果 → 消息摘要；无违规时返回 undefined（不写空摘要）。 */
export function verificationSummaryFromContract(
  contract: AnswerContractResult
): AnswerVerificationSummary | undefined {
  const weakCitations = contract.metrics.weakPageCitations ?? 0;
  const weakCited = contract.metrics.weakCitedSentences ?? 0;
  const pageNotRead = contract.violations.filter((violation) => violation.code === 'page_not_read').length;
  if (contract.violations.length === 0 && weakCitations === 0) return undefined;
  return {
    codes: [...new Set(contract.violations.map((violation) => violation.code))],
    unresolved: contract.unresolvedAnchorIds.length,
    sourceChanged: contract.sourceChangedAnchorIds.length,
    misplaced: contract.misplacedAnchorIds.length,
    uncited: contract.uncitedSentences.length,
    unsupported: contract.metrics.semanticUnsupported,
    lineMismatch: contract.lineMismatchAnchorIds.length,
    webQuote: contract.webQuoteMismatchAnchorIds.length,
    ...(weakCitations > 0 ? { weakCitations, weakCited } : {}),
    ...(pageNotRead > 0 ? { pageNotRead } : {})
  };
}

/**
 * 合并同一消息的两次核验（结构核验先落定，页文本/行号核验后补）。
 * 计数取较大值：后一次核验只会因新增页数据发现更多问题，不会把已发现的问题抹掉。
 */
export function mergeVerification(
  base: AnswerVerificationSummary | undefined,
  extra: AnswerVerificationSummary | undefined
): AnswerVerificationSummary | undefined {
  if (!base) return extra;
  if (!extra) return base;
  const merged: AnswerVerificationSummary = {
    codes: [...new Set([...(base.codes ?? []), ...(extra.codes ?? [])])],
    unresolved: Math.max(base.unresolved ?? 0, extra.unresolved ?? 0),
    sourceChanged: Math.max(base.sourceChanged ?? 0, extra.sourceChanged ?? 0),
    misplaced: Math.max(base.misplaced ?? 0, extra.misplaced ?? 0),
    uncited: Math.max(base.uncited ?? 0, extra.uncited ?? 0),
    unsupported: Math.max(base.unsupported ?? 0, extra.unsupported ?? 0)
  };
  const lineMismatch = Math.max(base.lineMismatch ?? 0, extra.lineMismatch ?? 0);
  if (lineMismatch > 0) merged.lineMismatch = lineMismatch;
  const modelChecked = Math.max(base.modelChecked ?? 0, extra.modelChecked ?? 0);
  if (modelChecked > 0) merged.modelChecked = modelChecked;
  const modelUnsupported = Math.max(base.modelUnsupported ?? 0, extra.modelUnsupported ?? 0);
  if (modelUnsupported > 0) merged.modelUnsupported = modelUnsupported;
  const webQuote = Math.max(base.webQuote ?? 0, extra.webQuote ?? 0);
  if (webQuote > 0) merged.webQuote = webQuote;
  const weakCitations = Math.max(base.weakCitations ?? 0, extra.weakCitations ?? 0);
  if (weakCitations > 0) merged.weakCitations = weakCitations;
  const weakCited = Math.max(base.weakCited ?? 0, extra.weakCited ?? 0);
  if (weakCited > 0) merged.weakCited = weakCited;
  const pageNotRead = Math.max(base.pageNotRead ?? 0, extra.pageNotRead ?? 0);
  if (pageNotRead > 0) merged.pageNotRead = pageNotRead;
  return merged;
}

export function toolContentPayloads(value: unknown): unknown[] {
  const out: unknown[] = [];
  if (!Array.isArray(value)) return out;
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (record.type === 'content' && record.content && typeof record.content === 'object') {
      const content = record.content as Record<string, unknown>;
      if (content.type === 'text' && typeof content.text === 'string') out.push(parseToolPayload(content.text));
    } else if (record.type === 'text' && typeof record.text === 'string') {
      out.push(parseToolPayload(record.text));
    }
  }
  return out;
}

export function citationsFromToolEvent(event: unknown, fallbackDocumentId: string): AgentCitation[] {
  if (!event || typeof event !== 'object') return [];
  const record = event as Record<string, unknown>;
  const found: AgentCitation[] = [];
  const sources = [record.result, record.rawOutput, record.rawInput, record.args, record.content];
  for (const source of sources) {
    collectCitations(parseToolPayload(source), fallbackDocumentId, found);
    for (const payload of toolContentPayloads(source)) collectCitations(payload, fallbackDocumentId, found);
  }
  const structured = record.structuredContent;
  if (structured) {
    collectCitations(parseToolPayload(structured), fallbackDocumentId, found);
    for (const payload of toolContentPayloads(structured)) collectCitations(payload, fallbackDocumentId, found);
  }
  return found;
}

/**
 * 从 PI 持久化的会话消息里恢复工具返回过的来源。
 *
 * 应用更新前/本地存储被清理后，消息引用表里可能已没有旧工具结果的锚点，但 PI
 * 会话仍会把这些工具结果留在上下文里供模型引用。只读取 role=toolResult 的消息，
 * 不把模型回答或用户输入当作来源；结果由调用方去重、剥离抓取正文后写入会话缓存。
 */
export function citationsFromPiHistory(
  messages: unknown,
  fallbackDocumentId = ''
): AgentCitation[] {
  if (!Array.isArray(messages)) return [];
  const out: AgentCitation[] = [];
  for (const item of messages) {
    if (!item || typeof item !== 'object') continue;
    const message = item as Record<string, unknown>;
    if (message.role !== 'toolResult') continue;
    out.push(...citationsFromToolEvent(message, fallbackDocumentId));
  }
  return out;
}

/**
 * 复制网页引用并去掉抓取正文：正文只用于当轮核验，不随消息保存或写历史。
 */
export function stripFetchedText(citations: AgentCitation[]): AgentCitation[] {
  return citations.map((citation) => {
    if (!isWebCitation(citation) || !citation.fetchedText) return citation;
    const clone: WebAgentCitation = { ...citation };
    delete clone.fetchedText;
    return clone;
  });
}
