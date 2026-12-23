/**
 * 窄阅读账本（页码级 provenance）：只记录「本轮真正读到过的 { documentId, page }」，
 * 不存任何页正文，也不落库；随消息保存在本地历史/Core meta 的可选 `reads` 字段。
 *
 * 纯函数模块：消息兼容归一化、会话已读合并、工具事件解析都在这里，便于单测。
 */
import { parseToolPayload, toolContentPayloads } from './agent-citations.js';

/** 一页读取记录（只有定位元数据，不含文本）。 */
export interface PageRead {
  documentId: string;
  page: number;
}

/** 单轮/单条消息最多保存的已读页条数（防止工具调用很多时历史无限膨胀）。 */
export const MAX_LEDGER_READS = 200;

function validPage(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 ? Math.floor(value) : null;
}

/** 校验/去重历史或 meta 里读回的 reads（旧消息没有该字段 → 空数组）。 */
export function normalizePageReads(value: unknown, max = MAX_LEDGER_READS): PageRead[] {
  if (!Array.isArray(value)) return [];
  const limit = Math.max(0, Math.floor(max));
  const out: PageRead[] = [];
  for (const item of value) {
    if (out.length >= limit) break;
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (typeof record.documentId !== 'string' || !record.documentId) continue;
    const page = validPage(record.page);
    if (page === null) continue;
    if (out.some((existing) => existing.documentId === record.documentId && existing.page === page)) continue;
    out.push({ documentId: record.documentId, page });
  }
  return out;
}

/** 合并多组已读页：按 documentId+page 去重、保留首次出现顺序，并封顶。 */
export function mergePageReads(...groups: Array<readonly PageRead[] | undefined | null>): PageRead[] {
  const merged: unknown[] = [];
  for (const group of groups) {
    if (!group) continue;
    for (const item of group) merged.push(item);
  }
  return normalizePageReads(merged);
}

/** 合并会话里各条消息保存的已读页（旧消息没有 reads 字段时自然跳过）。 */
export function collectReadsFromMessages(
  messages: ReadonlyArray<{ reads?: readonly PageRead[] }> | null | undefined
): PageRead[] {
  if (!Array.isArray(messages)) return [];
  return normalizePageReads(messages.flatMap((message) => (Array.isArray(message?.reads) ? message.reads : [])));
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function parsedObject(value: unknown): Record<string, unknown> | null {
  const direct = asObject(value);
  if (direct) return direct;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  try {
    return asObject(JSON.parse(trimmed));
  } catch {
    return null;
  }
}

interface ToolHints {
  labels: string[];
  actions: string[];
  documentId: string;
  /** library.search 的参数用单数 query；网页桥用 queries，避免无工具名时误判。 */
  hasQuery: boolean;
  page?: number;
  pageEnd?: number;
}

function readToolHints(record: Record<string, unknown>): ToolHints {
  const labels: string[] = [];
  const actions: string[] = [];
  let documentId = '';
  let hasQuery = false;
  let page: number | undefined;
  let pageEnd: number | undefined;
  const pushLabel = (value: unknown): void => {
    if (typeof value === 'string' && value.trim()) labels.push(value.trim());
  };
  for (const key of ['toolName', 'tool_name', 'tool', 'name', 'title']) pushLabel(record[key]);
  if (typeof record.action === 'string' && record.action.trim()) actions.push(record.action.trim());
  for (const candidate of [record.args, record.rawInput, record.input, record.arguments]) {
    const args = parsedObject(candidate);
    if (!args) continue;
    for (const key of ['tool', 'toolName', 'tool_name']) pushLabel(args[key]);
    if (typeof args.action === 'string' && args.action.trim()) actions.push(args.action.trim());
    if (typeof args.documentId === 'string' && args.documentId && !documentId) documentId = args.documentId;
    if (typeof args.query === 'string') hasQuery = true;
    if (typeof args.page === 'number' && Number.isFinite(args.page) && page === undefined) page = Math.floor(args.page);
    if (typeof args.pageEnd === 'number' && Number.isFinite(args.pageEnd) && pageEnd === undefined) pageEnd = Math.floor(args.pageEnd);
  }
  return { labels, actions, documentId, hasQuery, page, pageEnd };
}

const KNOWN_ACTIONS = new Set(['pages', 'search', 'ask', 'summary', 'ocr', 'translate']);

function actionFromLabels(labels: readonly string[]): string {
  const text = labels.join(' ').toLowerCase();
  // 只认 library.pages / library_search / compute.ocr 这类「工具+动作」组合，
  // 避免把人类可读标题里的 "Search library" 误当成 library.search。
  const match = /(?:library|compute)(?:[._:/\-\s]+)(pages|search|ask|summary|ocr|translate)\b/.exec(text);
  return match?.[1] ?? '';
}

/** 从工具事件里取出结果载荷（兼容 PI tool_execution_end 与 MCP 返回形状）。 */
function resultPayloads(event: Record<string, unknown>): unknown[] {
  const out: unknown[] = [];
  let hasSource = false;
  for (const key of ['result', 'rawOutput', 'content', 'structuredContent']) {
    const source = event[key];
    if (source === undefined || source === null) continue;
    hasSource = true;
    out.push(parseToolPayload(source));
    for (const payload of toolContentPayloads(source)) out.push(parseToolPayload(payload));
  }
  if (!hasSource) {
    if (event.data !== undefined) out.push(parseToolPayload(event.data));
    else out.push(event);
  }
  return out;
}

function addRead(out: PageRead[], documentId: string, page: number | null): void {
  if (!documentId) return;
  if (page === null || page < 1) return;
  if (out.some((item) => item.documentId === documentId && item.page === page)) return;
  out.push({ documentId, page });
}

function collectLibraryPages(value: unknown, fallbackDocumentId: string, out: PageRead[], depth = 0): void {
  if (!value || depth > 5) return;
  if (Array.isArray(value)) {
    for (const item of value) collectLibraryPages(item, fallbackDocumentId, out, depth + 1);
    return;
  }
  if (typeof value !== 'object') return;
  const record = value as Record<string, unknown>;
  const documentId = typeof record.documentId === 'string' && record.documentId ? record.documentId : fallbackDocumentId;
  if (Array.isArray(record.pages) && documentId) {
    let found = false;
    for (const item of record.pages) {
      if (typeof item === 'number') {
        const page = validPage(item);
        if (page !== null) {
          addRead(out, documentId, page);
          found = true;
        }
      } else if (item && typeof item === 'object') {
        const page = validPage((item as Record<string, unknown>).page);
        if (page !== null) {
          addRead(out, documentId, page);
          found = true;
        }
      }
    }
    if (found) return;
  }
  for (const key of ['data', 'result', 'results', 'items']) {
    if (key in record) collectLibraryPages(record[key], fallbackDocumentId, out, depth + 1);
  }
}

function isSearchHitLike(record: Record<string, unknown>): boolean {
  return typeof record.kind === 'string'
    || typeof record.snippet === 'string'
    || typeof record.match === 'string'
    || typeof record.title === 'string'
    || typeof record.anchorId === 'string'
    || typeof record.lineStart === 'number';
}

function collectSearchHits(value: unknown, fallbackDocumentId: string, out: PageRead[], requireHitShape: boolean): void {
  let records: unknown[] = [];
  if (Array.isArray(value)) {
    for (const item of value) {
      if (Array.isArray(item)) {
        collectSearchHits(item, fallbackDocumentId, out, requireHitShape);
        continue;
      }
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const record = item as Record<string, unknown>;
        if (Array.isArray(record.results) || Array.isArray(record.hits) || Array.isArray(record.items)) {
          collectSearchHits(record, fallbackDocumentId, out, requireHitShape);
          continue;
        }
      }
      records.push(item);
    }
  } else if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of ['results', 'hits', 'items']) {
      if (Array.isArray(record[key])) {
        records = records.concat(record[key] as unknown[]);
      }
    }
  }
  for (const item of records) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const hit = item as Record<string, unknown>;
    if (requireHitShape && !isSearchHitLike(hit)) continue;
    const page = validPage(hit.page);
    if (page === null) continue;
    const documentId = typeof hit.documentId === 'string' && hit.documentId ? hit.documentId : fallbackDocumentId;
    addRead(out, documentId, page);
  }
}

function collectComputePages(value: unknown, fallbackDocumentId: string, out: PageRead[], depth = 0): void {
  if (!value || depth > 5) return;
  if (Array.isArray(value)) {
    for (const item of value) collectComputePages(item, fallbackDocumentId, out, depth + 1);
    return;
  }
  if (typeof value !== 'object') return;
  const record = value as Record<string, unknown>;
  const documentId = typeof record.documentId === 'string' && record.documentId ? record.documentId : fallbackDocumentId;
  if (documentId) {
    if (Array.isArray(record.pages)) {
      for (const item of record.pages) {
        if (typeof item === 'number') addRead(out, documentId, validPage(item));
        else if (item && typeof item === 'object') addRead(out, documentId, validPage((item as Record<string, unknown>).page));
      }
    }
    if (Array.isArray(record.citations)) {
      for (const item of record.citations) {
        if (!item || typeof item !== 'object') continue;
        const citation = item as Record<string, unknown>;
        const citationDocumentId = typeof citation.documentId === 'string' && citation.documentId ? citation.documentId : documentId;
        addRead(out, citationDocumentId, validPage(citation.page));
      }
    }
  }
  for (const key of ['data', 'result', 'results', 'items']) {
    if (key in record) collectComputePages(record[key], fallbackDocumentId, out, depth + 1);
  }
}

function collectOcrReads(
  payloads: unknown[],
  args: { documentId: string; page?: number; pageEnd?: number; fallbackDocumentId: string },
  out: PageRead[]
): void {
  let status: string | null = null;
  let pageStart: number | null = null;
  let pageEnd: number | null = null;
  let responseDocumentId = '';
  const pageReads: PageRead[] = [];
  const visit = (value: unknown, depth: number): void => {
    if (!value || depth > 5) return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (typeof value !== 'object') return;
    const record = value as Record<string, unknown>;
    if (typeof record.status === 'string' && status === null) status = record.status;
    if (typeof record.documentId === 'string' && record.documentId && !responseDocumentId) responseDocumentId = record.documentId;
    if (typeof record.pageStart === 'number' && Number.isFinite(record.pageStart)) pageStart = Math.floor(record.pageStart);
    if (typeof record.pageEnd === 'number' && Number.isFinite(record.pageEnd)) pageEnd = Math.floor(record.pageEnd);
    const documentId = responseDocumentId || args.documentId || args.fallbackDocumentId;
    if (Array.isArray(record.pages)) {
      for (const item of record.pages) {
        if (item && typeof item === 'object') addRead(pageReads, documentId, validPage((item as Record<string, unknown>).page));
        else addRead(pageReads, documentId, validPage(item));
      }
    }
    for (const key of ['data', 'result', 'results', 'items', 'content']) {
      if (key in record) visit(record[key], depth + 1);
    }
  };
  for (const payload of payloads) visit(payload, 0);
  // approval_required / running / failed 等状态并没有真正读到页：不记入账本。
  if (status && status !== 'done') return;
  if (pageReads.length > 0) {
    for (const item of pageReads) addRead(out, item.documentId, item.page);
    return;
  }
  const documentId = responseDocumentId || args.documentId || args.fallbackDocumentId;
  const start = pageStart ?? args.page ?? null;
  const rawEnd = pageEnd ?? args.pageEnd ?? start;
  if (start !== null && start >= 1) {
    const end = Math.min(Math.max(start, rawEnd ?? start), start + 31);
    for (let page = start; page <= end; page += 1) addRead(out, documentId, page);
  }
}

/**
 * 从一次工具事件中解析实际读到的页（纯函数）。
 * - library.pages：返回页对象（含空文本页）；
 * - library.search：命中项带 page；
 * - compute.ask / compute.summary：pages:number[] 与 citations；
 * - compute.ocr：识别完成的页/页范围（未完成状态不计）。
 * 网页工具（web / 宿主机搜索）不产生文献读取记录。
 */
export function readPagesFromToolEvent(
  event: unknown,
  fallbackDocumentId: string,
  max = MAX_LEDGER_READS
): PageRead[] {
  const record = asObject(event);
  if (!record) return [];
  const hints = readToolHints(record);
  const labelText = hints.labels.join(' ').toLowerCase();
  const actionHints = hints.actions.map((item) => item.toLowerCase());
  const explicitAction = actionHints.find((item) => KNOWN_ACTIONS.has(item)) ?? '';
  const inferredAction = actionFromLabels(hints.labels);
  const action = explicitAction || inferredAction;
  const isLibrary = /library/.test(labelText)
    || (!/compute|structure|typeset|web/.test(labelText)
      && actionHints.some((item) => item === 'pages' || (item === 'search' && hints.hasQuery)));
  const isCompute = /compute/.test(labelText)
    || (!/library|structure|typeset|web/.test(labelText) && actionHints.some((item) => item === 'ask' || item === 'summary' || item === 'ocr'));
  if (!isLibrary && !isCompute) return [];

  const payloads = resultPayloads(record);
  const reads: PageRead[] = [];
  if (isLibrary) {
    if (action === 'pages') {
      for (const payload of payloads) collectLibraryPages(payload, fallbackDocumentId, reads);
    } else if (action === 'search') {
      for (const payload of payloads) collectSearchHits(payload, fallbackDocumentId, reads, false);
    } else if (action === '') {
      for (const payload of payloads) {
        collectLibraryPages(payload, fallbackDocumentId, reads);
        collectSearchHits(payload, fallbackDocumentId, reads, true);
      }
    }
  }
  if (isCompute) {
    if (action === 'ask' || action === 'summary') {
      for (const payload of payloads) collectComputePages(payload, fallbackDocumentId, reads);
    } else if (action === 'ocr') {
      collectOcrReads(payloads, {
        documentId: hints.documentId,
        page: hints.page,
        pageEnd: hints.pageEnd,
        fallbackDocumentId
      }, reads);
    } else if (action === '') {
      for (const payload of payloads) collectComputePages(payload, fallbackDocumentId, reads);
      collectOcrReads(payloads, {
        documentId: hints.documentId,
        page: hints.page,
        pageEnd: hints.pageEnd,
        fallbackDocumentId
      }, reads);
    }
  }
  return normalizePageReads(reads, max);
}
