import { randomUUID } from 'node:crypto';
import type { AgentCap, AgentScope, AgentScopeRepository, AgentScopeRequest } from './types.js';

const DEFAULT_TTL_MS = 8 * 60 * 60 * 1000;
const WRITE_TTL_MS = 2 * 60 * 60 * 1000;
const DEFAULT_CAPS: AgentCap[] = ['read'];
const ALLOWED_CAPS: AgentCap[] = ['read', 'write', 'organize'];

/** In-memory scope grants for the read-only Agent phase; persist in agent_grants later. */

function normalizeLocator(
  input: AgentScopeRequest['locator'],
  page: number | null,
  pageEnd: number | null,
  anchorQuote: string,
  anchorRects: string,
): AgentScope['locator'] {
  if (input && typeof input === 'object') {
    if (input.kind === 'document') return { kind: 'document' };
    if (input.kind === 'pages') {
      const start = Math.max(1, Math.floor(Number(input.start) || 1));
      const end = Math.max(start, Math.floor(Number(input.end) || start));
      return { kind: 'pages', start, end };
    }
    if (input.kind === 'section' && typeof input.title === 'string' && input.title.trim()) {
      const start = Math.max(1, Math.floor(Number(input.startPage) || 1));
      const end = Math.max(start, Math.floor(Number(input.endPage) || start));
      return {
        kind: 'section',
        title: input.title.trim().slice(0, 300),
        startPage: start,
        endPage: end,
        blockIds: Array.isArray(input.blockIds) ? input.blockIds.filter((id): id is string => typeof id === 'string').slice(0, 200) : [],
        resolvedBy: input.resolvedBy === 'search' || input.resolvedBy === 'blocks' || input.resolvedBy === 'structure' ? input.resolvedBy : 'structure',
        confidence: input.confidence === 'low' ? 'low' : 'high',
      };
    }
    if (input.kind === 'selection' && typeof input.documentId === 'string' && input.documentId.trim()) {
      return {
        kind: 'selection',
        documentId: input.documentId.trim(),
        page: Math.max(1, Math.floor(Number(input.page) || 1)),
        quote: typeof input.quote === 'string' ? input.quote.slice(0, 4000) : '',
        rects: typeof input.rects === 'string' ? input.rects.slice(0, 20000) : '',
      };
    }
  }
  if (page !== null) return { kind: 'pages', start: page, end: pageEnd ?? page };
  if (anchorQuote) return { kind: 'selection', documentId: '', page: page ?? 1, quote: anchorQuote, rects: anchorRects };
  return { kind: 'document' };
}

interface NormalizedScopeRequest {
  agentName: string;
  projectId: string | null;
  documentIds: string[];
  page: number | null;
  pageEnd: number | null;
  locator: AgentScope['locator'];
  anchorQuote: string;
  anchorRects: string;
  selection: string;
  caps: AgentCap[];
  ttlMs: number;
}

function normalizeScopeRequest(input: AgentScopeRequest): NormalizedScopeRequest {
  const agentName = String(input.agentName ?? '').trim();
  if (!agentName) throw new Error('agentName is required');
  const requested = Array.isArray(input.caps) && input.caps.length > 0 ? input.caps : DEFAULT_CAPS;
  const caps = requested.filter((cap): cap is AgentCap => ALLOWED_CAPS.includes(cap));
  if (caps.length === 0) throw new Error('No valid capabilities requested');
  // 写入/整理依赖读取；显式补上 read，避免调用方拿到半套能力。
  if ((caps.includes('write') || caps.includes('organize')) && !caps.includes('read')) caps.unshift('read');
  const ttlMs = caps.includes('write') || caps.includes('organize') ? WRITE_TTL_MS : DEFAULT_TTL_MS;
  const page = typeof input.page === 'number' && Number.isFinite(input.page) ? Math.max(1, Math.floor(input.page)) : null;
  const pageEnd = typeof input.pageEnd === 'number' && Number.isFinite(input.pageEnd) ? Math.max(1, Math.floor(input.pageEnd)) : page;
  const anchorQuote = typeof input.anchorQuote === 'string' ? input.anchorQuote.slice(0, 4000) : '';
  const anchorRects = typeof input.anchorRects === 'string' ? input.anchorRects.slice(0, 20000) : '';
  const locator = normalizeLocator(input.locator, page, pageEnd, anchorQuote, anchorRects);
  return {
    agentName,
    projectId: typeof input.projectId === 'string' && input.projectId.trim() ? input.projectId.trim() : null,
    documentIds: [...new Set((input.documentIds ?? []).filter((id): id is string => typeof id === 'string' && id.trim().length > 0))],
    page: locator.kind === 'pages' ? locator.start : locator.kind === 'section' ? locator.startPage : locator.kind === 'selection' ? locator.page : null,
    pageEnd: locator.kind === 'pages' ? locator.end : locator.kind === 'section' ? locator.endPage : locator.kind === 'selection' ? locator.page : null,
    locator,
    anchorQuote: locator.kind === 'selection' ? locator.quote : anchorQuote,
    anchorRects: locator.kind === 'selection' ? locator.rects : anchorRects,
    selection: typeof input.selection === 'string' ? input.selection.slice(0, 20000) : '',
    caps,
    ttlMs,
  };
}

function pageRangeOf(locator: AgentScope['locator']): { start: number; end: number } | null {
  if (locator.kind === 'pages') return { start: locator.start, end: locator.end };
  if (locator.kind === 'section') return { start: locator.startPage, end: locator.endPage };
  if (locator.kind === 'selection') return { start: locator.page, end: locator.page };
  return null;
}

/**
 * 只有能严格证明“请求已被现有 granted scope 完全覆盖”时才复用旧 scope。
 * 任何维度无法证明（更宽的文献/项目/页范围、更大权限、不同选区等）都返回 false，
 * 交由原有 request 逻辑处理；复用绝不放宽现有授权，也绝不把 granted 降级为 pending。
 */
function existingScopeCoversRequest(existing: AgentScope, requested: NormalizedScopeRequest): boolean {
  if (existing.agentName !== requested.agentName) return false;
  if (existing.status !== 'granted') return false;
  if (!requested.caps.every((cap) => existing.caps.includes(cap))) return false;

  // 项目：请求显式指定项目时必须与现有项目一致；现有 scope 限定项目时，
  // 未指定项目的请求（更宽）或其它项目也不能复用。
  if (requested.projectId !== null && existing.projectId !== requested.projectId) return false;
  if (existing.projectId !== null && requested.projectId !== existing.projectId) return false;

  const requestedDocuments = new Set(requested.documentIds);
  if (requested.locator.kind === 'selection' && requested.locator.documentId) {
    requestedDocuments.add(requested.locator.documentId);
  }
  if (existing.documentIds.length > 0) {
    // 文献列表优先于项目：现有授权只覆盖列举的文献，请求必须也是且为其子集。
    if (requestedDocuments.size === 0) return false;
    const covered = new Set(existing.documentIds);
    for (const id of requestedDocuments) if (!covered.has(id)) return false;
  } else if (existing.projectId !== null) {
    // AgentScopeStore 无法枚举项目成员文献：只有同项目的项目级请求能证明被覆盖；
    // 指定了文献的请求无法证明该文献属于项目，保守走原逻辑。
    if (requestedDocuments.size > 0) return false;
  }
  // documentIds 为空且无 projectId：全库授权，覆盖任何文献请求。

  const have = existing.locator;
  const want = requested.locator;
  const hasExplicitRestrictions = Boolean(existing.anchorQuote || existing.anchorRects || existing.selection);
  const sameRestrictions =
    existing.anchorQuote === requested.anchorQuote &&
    existing.anchorRects === requested.anchorRects &&
    existing.selection === requested.selection;

  if (have.kind === 'selection') {
    // 选区含引文/矩形等限制：只有规范化后的 locator 与附加限制完全一致才算覆盖。
    if (want.kind !== 'selection') return false;
    if (
      have.documentId !== want.documentId ||
      have.page !== want.page ||
      have.quote !== want.quote ||
      have.rects !== want.rects
    ) return false;
    return sameRestrictions;
  }
  if (hasExplicitRestrictions && !sameRestrictions) return false;
  if (have.kind === 'document') {
    // 整篇授权覆盖该文献上的任何页/节/选区请求（不指定页范围）。
    return true;
  }
  // pages/section 授权只按页范围计算覆盖：请求 document（无页限制）不算被覆盖。
  const coveredRange = pageRangeOf(have);
  const wantedRange = pageRangeOf(want);
  if (!coveredRange || !wantedRange) return false;
  return coveredRange.start <= wantedRange.start && wantedRange.end <= coveredRange.end;
}

export class AgentScopeStore {
  private readonly scopes = new Map<string, AgentScope>();

  constructor(private readonly repository?: AgentScopeRepository) {}

  request(input: AgentScopeRequest): AgentScope {
    return this.issue(input, 'granted');
  }

  /** 由 bridge/agent 发起，等待宿主 UI 批准；不会立即生效。 */
  requestPending(input: AgentScopeRequest): AgentScope {
    return this.issue(input, 'pending');
  }

  private issue(input: AgentScopeRequest, status: AgentScope['status']): AgentScope {
    const requested = normalizeScopeRequest(input);
    const existing = this.get(requested.agentName);
    // 已在现有 granted 覆盖内的请求（例如 QaChatPanel 的页级 scope.request）：
    // 直接复用现有授权，不创建 pending、不覆盖现有 scope、不改 created/expiresAt。
    if (existing && existingScopeCoversRequest(existing, requested)) return existing;
    const now = new Date();
    const scope: AgentScope = {
      status,
      id: randomUUID(),
      agentName: requested.agentName,
      projectId: requested.projectId,
      documentIds: requested.documentIds,
      page: requested.page,
      pageEnd: requested.pageEnd,
      locator: requested.locator,
      anchorQuote: requested.anchorQuote,
      anchorRects: requested.anchorRects,
      selection: requested.selection,
      caps: requested.caps,
      created: now.toISOString(),
      expiresAt: new Date(now.getTime() + requested.ttlMs).toISOString(),
    };
    this.scopes.set(scope.agentName, scope);
    this.repository?.save(scope);
    return scope;
  }

  approve(agentName: string, requestedCaps?: AgentCap[]): AgentScope | null {
    const key = String(agentName ?? '').trim();
    const scope = this.scopes.get(key) ?? this.repository?.get(key) ?? null;
    if (!scope) return null;
    if (Array.isArray(requestedCaps) && requestedCaps.length > 0) {
      const caps = requestedCaps.filter((cap): cap is AgentCap => ALLOWED_CAPS.includes(cap));
      if (caps.length > 0) {
        if ((caps.includes('write') || caps.includes('organize')) && !caps.includes('read')) caps.unshift('read');
        scope.caps = caps;
      }
    }
    scope.status = 'granted';
    this.scopes.set(scope.agentName, scope);
    this.repository?.save(scope);
    return scope;
  }

  list(): AgentScope[] {
    const all = new Map<string, AgentScope>();
    for (const scope of this.repository?.list() ?? []) all.set(scope.agentName, scope);
    for (const [key, scope] of this.scopes) all.set(key, scope);
    return [...all.values()];
  }

  revokeById(id: string): boolean {
    const scope = this.list().find((item) => item.id === id);
    if (!scope) return false;
    return this.revoke(scope.agentName);
  }

  /**
   * 当前范围：包括尚未批准的 pending 请求。
   *
   * MCP bridge 的 scope.request 需要轮询这个状态，才能在用户批准后让同一次
   * 工具调用直接返回 granted 并继续；真正执行工具前仍必须用 get() 要求 granted。
   */
  current(agentName: string): AgentScope | null {
    const key = String(agentName ?? '').trim();
    let scope = this.scopes.get(key) ?? this.repository?.get(key) ?? null;
    if (!scope) return null;
    if (scope.status === 'granted' && scope.expiresAt && Date.parse(scope.expiresAt) <= Date.now()) {
      this.scopes.delete(scope.agentName);
      this.repository?.delete(scope.agentName);
      return null;
    }
    if (scope.status === 'granted') this.scopes.set(scope.agentName, scope);
    return scope;
  }

  get(agentName: string): AgentScope | null {
    const scope = this.current(agentName);
    return scope?.status === 'granted' ? scope : null;
  }

  revoke(agentName: string): boolean {
    const key = String(agentName ?? '').trim();
    const existed = this.scopes.delete(key);
    const removed = this.repository?.delete(key) ?? false;
    return existed || removed;
  }

  pruneExpired(now = new Date().toISOString()): number {
    for (const [key, scope] of [...this.scopes]) {
      if (scope.expiresAt && Date.parse(scope.expiresAt) <= Date.parse(now)) this.scopes.delete(key);
    }
    return this.repository?.pruneExpired(now) ?? 0;
  }
}
