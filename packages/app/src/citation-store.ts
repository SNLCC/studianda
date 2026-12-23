import type { AgentCitation } from './agent-citations.js';

/**
 * 会话级引用归一化存储：消息只存 anchorId 列表，引用实体（含 quote）按会话 Map 存一份。
 *
 * - 新消息写入时自动迁移旧的内嵌 citations；
 * - 读取时按 citationIds 还原；无 anchorId 的引用用稳定回退键；
 * - 每次写入后按消息实际引用的 id 做 GC，避免会话历史裁剪后引用泄漏。
 */
export interface CitationMap {
  version: 1;
  byId: Record<string, AgentCitation>;
}

export interface CitationMessageLike {
  citations?: AgentCitation[];
  citationIds?: string[];
}

/**
 * 会话期间工具返回过的引用缓存上限。
 *
 * 模型能继续引用的是仍留在 PI 上下文里的工具结果，而不只是「已经出现在某条
 * 回答正文里的锚点」。因此缓存要独立于消息引用的 GC 保存；同时也不能无限增长，
 * 按最近收集顺序保留最近 max 条。
 */
export const MAX_CACHED_CITATIONS = 500;

export function emptyCitationMap(): CitationMap {
  return { version: 1, byId: {} };
}

/** 引用的稳定键：优先 anchorId；网页用 URL；文献引用用 documentId:page:quote 前缀兜底。 */
export function citationStorageId(citation: AgentCitation): string | null {
  const anyCitation = citation as unknown as Record<string, unknown>;
  if (typeof anyCitation.anchorId === 'string' && anyCitation.anchorId) return anyCitation.anchorId;
  if (anyCitation.kind === 'web' && typeof anyCitation.url === 'string' && anyCitation.url) return 'web:' + anyCitation.url;
  const documentId = typeof anyCitation.documentId === 'string' ? anyCitation.documentId : '';
  const page = typeof anyCitation.page === 'number' && Number.isFinite(anyCitation.page) ? anyCitation.page : 0;
  if (!documentId || page <= 0) return null;
  const quote = typeof anyCitation.quote === 'string' ? anyCitation.quote.slice(0, 80) : '';
  return documentId + ':' + page + ':' + quote;
}

/** 把消息里的内嵌 citations 收进 Map，并换成 citationIds。 */
export function normalizeMessages<T extends CitationMessageLike>(
  messages: T[],
  map: CitationMap
): { messages: Array<T & { citationIds?: string[] }>; map: CitationMap } {
  const byId: Record<string, AgentCitation> = { ...map.byId };
  const normalized = messages.map((message) => {
    const citations = Array.isArray(message.citations) ? message.citations : [];
    const ids: string[] = [];
    for (const citation of citations) {
      const id = citationStorageId(citation);
      if (!id) continue;
      byId[id] = citation;
      if (!ids.includes(id)) ids.push(id);
    }
    const next: T & { citationIds?: string[] } = { ...message };
    delete (next as CitationMessageLike).citations;
    if (ids.length > 0) next.citationIds = ids;
    else if (next.citationIds) delete next.citationIds;
    return next;
  });
  return { messages: normalized, map: { version: 1, byId } };
}

/** 把 citationIds 还原成 citations；旧消息自带 citations 时原样保留（用于懒迁移）。 */
export function resolveMessages<T extends CitationMessageLike>(
  messages: T[],
  map: CitationMap
): T[] {
  return messages.map((message) => {
    if (Array.isArray(message.citations) && message.citations.length > 0) return message;
    const ids = Array.isArray(message.citationIds) ? message.citationIds : [];
    if (ids.length === 0) return message;
    const citations = ids.map((id) => map.byId[id]).filter((item): item is AgentCitation => Boolean(item));
    return citations.length > 0 ? { ...message, citations } : message;
  });
}

/** 只保留当前消息仍引用的条目；返回新 Map。 */
export function gcCitationMap(messages: CitationMessageLike[], map: CitationMap): CitationMap {
  const keep = new Set<string>();
  for (const message of messages) {
    for (const id of message.citationIds ?? []) keep.add(id);
  }
  const byId: Record<string, AgentCitation> = {};
  for (const id of keep) {
    const citation = map.byId[id];
    if (citation) byId[id] = citation;
  }
  return { version: 1, byId };
}

/**
 * 把本轮工具结果里的引用并入会话级「已见来源」缓存。
 *
 * 与 gcCitationMap 的区别：GC 只服务消息正文的引用展示，不能反过来删掉模型后续
 * 仍可能引用的工具来源（失败轮、已成功但只在正文引用了一部分的轮次都一样）。
 * 相同 id 再次出现时刷新到最近位置；超过 max 时淘汰最久未收集的条目。
 */
export function mergeCitationCache(
  existing: CitationMap,
  found: readonly AgentCitation[],
  max = MAX_CACHED_CITATIONS
): CitationMap {
  const limit = Math.max(0, Math.floor(max));
  const byId: Record<string, AgentCitation> = { ...existing.byId };
  for (const citation of found) {
    const id = citationStorageId(citation);
    if (!id) continue;
    if (Object.prototype.hasOwnProperty.call(byId, id)) delete byId[id];
    byId[id] = citation;
  }
  const ids = Object.keys(byId);
  if (ids.length > limit) {
    for (const id of ids.slice(0, ids.length - limit)) delete byId[id];
  }
  return { version: 1, byId };
}
