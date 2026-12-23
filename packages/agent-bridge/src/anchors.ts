/**
 * 可引用片段的稳定锚点 id（Phase 5.1b）。
 *
 * 工具结果里带 documentId + page + 原文片段的对象会补一个 `anchorId`；
 * 模型在句末引用 `[[cite:<anchorId>]]`，前端据此把上标绑定到引用列表。
 * 同一片段重复出现时 id 稳定（内容哈希），不用随机数。
 */

function normalizedText(text: string): string {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** FNV-1a 32 位；同一 (documentId, page, 片段) 永远得到同一 id。 */
export function anchorIdFor(documentId: string, page: number, text: string): string {
  const seed = documentId + '\u0000' + page + '\u0000' + normalizedText(text);
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return 'a' + hash.toString(36);
}

const CHILD_KEYS = ['pages', 'results', 'items', 'hits', 'data', 'content', 'documents', 'annotations', 'notes'];

/**
 * 递归补 anchorId。
 * - 片段来源字段与前端 `collectCitations` 保持一致：quote / snippet / text；
 * - 没带 documentId 的子对象继承父级（library.pages 的页对象、search 的命中项常见）。
 */
export function decorateAnchors(value: unknown, fallbackDocumentId = '', depth = 0): unknown {
  if (depth > 6) return value;
  if (Array.isArray(value)) return value.map((item) => decorateAnchors(item, fallbackDocumentId, depth + 1));
  if (!value || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>;
  const documentId = typeof record.documentId === 'string' && record.documentId
    ? record.documentId
    : fallbackDocumentId;
  const page = typeof record.page === 'number' && Number.isFinite(record.page) ? Math.trunc(record.page) : 0;
  const text = ['quote', 'snippet', 'text'].find(
    (key): key is string => typeof record[key] === 'string' && (record[key] as string).trim().length > 0
  );
  const next: Record<string, unknown> = { ...record };
  if (documentId && page > 0 && text) {
    if (typeof next.anchorId !== 'string' || !next.anchorId) {
      next.anchorId = anchorIdFor(documentId, page, String(record[text]));
    }
    // 子对象可能没带 documentId（library.pages 的页对象）；补上后前端才能把它变成可点击引用。
    if (typeof next.documentId !== 'string' || !next.documentId) next.documentId = documentId;
  }
  for (const key of CHILD_KEYS) {
    if (next[key] && typeof next[key] === 'object') {
      next[key] = decorateAnchors(next[key], documentId || fallbackDocumentId, depth + 1);
    }
  }
  return next;
}
