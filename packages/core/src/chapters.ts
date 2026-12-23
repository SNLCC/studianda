import type { StructureNode } from './structure.js';
import type { Store } from './store.js';

/**
 * 本地目录（doc_navigation）→ 章区间：与 `chapterOutline` 同一个"章"的语义。
 *
 * 本地目录可以是「按目录页生成/按标题规则生成/手动编辑」的结果；只有 2 条以上有效节点才算分章。
 * 第一条之前的页（封面/前言）并入第一章，避免"从第 1 页读"语义丢失。
 */
export function chapterOutlineFromNavigation(
  nodes: readonly { page: number; label: string; kind?: string }[],
  totalPages: number
): ChapterRange[] {
  if (!Array.isArray(nodes) || nodes.length < 2) return [];
  if (!Number.isInteger(totalPages) || totalPages < 2) return [];
  const seen = new Set<number>();
  const valid = nodes
    .filter(
      (node) =>
        Number.isInteger(node.page) && node.page >= 1 && node.page <= totalPages && node.label.trim()
    )
    .sort((left, right) => left.page - right.page)
    .filter((node) => {
      if (seen.has(node.page)) return false;
      seen.add(node.page);
      return true;
    })
    .slice(0, MAX_CHAPTERS);
  if (valid.length < 2) return [];
  const chapters: ChapterRange[] = [];
  valid.forEach((node, index) => {
    const next = valid[index + 1];
    const start = index === 0 ? 1 : node.page;
    const end = next ? Math.max(start, next.page - 1) : totalPages;
    if (end < start) return;
    chapters.push({
      title: node.label.replace(/\s+/g, ' ').trim().slice(0, TITLE_LIMIT) || `第 ${index + 1} 节`,
      page: start,
      endPage: Math.min(totalPages, end),
      level: 1,
      index: index + 1
    });
  });
  return chapters;
}

/**
 * 读本地目录：只有 `ready + enabled` 才返回（与规划门禁一致）；否则返回空数组，
 * 调用方回退到结构树（PDF 书签/标题规则），保持旧行为。
 */
export async function chaptersFromLocalNavigation(
  store: Store,
  documentId: string,
  totalPages: number
): Promise<ChapterRange[]> {
  try {
    if (
      typeof store.navigationStatus !== 'function' ||
      typeof store.planningNavigation !== 'function'
    ) {
      return [];
    }
    const status = store.navigationStatus(documentId);
    if (!status || status.state !== 'ready' || !status.enabled) return [];
    return chapterOutlineFromNavigation(store.planningNavigation(documentId), totalPages);
  } catch {
    return [];
  }
}

/**
 * 局部阅读规划用：把请求页扩展到本地目录里的「所在章」（并集用，不替代结构树）。
 *
 * 只返回目录节点覆盖到的章页；调用方再与结构树 `expandSections` 的结果取并集，
 * 保证"目录接入只可能多读、不会少读"。
 */
export function navigationSectionPages(
  nodes: readonly { page: number; label: string; kind?: string }[],
  pages: readonly number[],
  totalPages: number
): number[] {
  const chapters = chapterOutlineFromNavigation(nodes, totalPages);
  if (chapters.length === 0) return [];
  const result = new Set<number>();
  for (const page of pages) {
    const chapter = chapters.find((item) => page >= item.page && page <= item.endPage);
    if (!chapter) continue;
    for (let target = chapter.page; target <= chapter.endPage; target += 1) {
      result.add(target);
    }
  }
  return [...result].sort((left, right) => left - right);
}

/**
 * 著作的"章节计划"：不把整本书一次性丢给模型，而是用目录把阅读拆成章。
 *
 * 规则（全部确定性，不调模型、不联网）：
 * - 只有**单篇著作**、且本轮计划被判成 `document`、且用户没有显式选"整篇"时才改写；
 * - 目录来源：启用的本地目录优先（`chaptersFromLocalNavigation`），否则
 *   `store.getStructure`（内嵌书签 / 标题规则）；不足 2 章就放弃改写，按原计划读；
 * - 选章顺序：问题术语命中章节标题 → 当前页所在章 → 第一张未读章（默认第一章）；
 * - 改写结果是 `local` 计划 + 明确的页码范围，后续的分批、证据、覆盖台账、继续阅读全部沿用现有链路。
 *
 * 这样"整本书精读"仍在：读完一章，未读页进入「继续阅读」，一轮一轮读完；区别只是每轮有章界，
 * 提示里能说清"读的是第几章"，而不是一轮默默吃掉前 70 页。
 */
export interface ChapterRange {
  /** 章标题（已截断，仅用于展示）。 */
  title: string;
  /** 起始页（第一章从第 1 页起，把封面/前言并进第一章，避免漏读）。 */
  page: number;
  /** 结束页（含）。 */
  endPage: number;
  /** 目录层级（同级为章）。 */
  level: number;
  /** 章序号（从 1 开始，按页序）。 */
  index: number;
}

const TITLE_LIMIT = 60;
const MAX_CHAPTERS = 80;

/**
 * 目录 → 章区间。只取最浅一层作为"章"；若第一章之前还有页（封面/前言/版权页），并入第一章，
 * 保证"从第 1 页开始读"的语义不丢。
 */
export function chapterOutline(
  tree: readonly StructureNode[],
  totalPages: number
): ChapterRange[] {
  if (!Array.isArray(tree) || tree.length === 0) return [];
  if (!Number.isInteger(totalPages) || totalPages < 2) return [];
  const valid = tree.filter(
    (node) =>
      Number.isInteger(node.page) && node.page >= 1 && node.page <= totalPages && typeof node.title === 'string'
  );
  if (valid.length < 2) return [];
  const minLevel = Math.min(...valid.map((node) => node.level ?? 1));
  const top = valid
    .filter((node) => (node.level ?? 1) === minLevel)
    .sort((left, right) => left.page - right.page)
    .slice(0, MAX_CHAPTERS);
  if (top.length < 2) return [];
  const chapters: ChapterRange[] = [];
  top.forEach((node, index) => {
    const next = top[index + 1];
    const start = index === 0 ? 1 : node.page;
    const end = next ? Math.max(start, next.page - 1) : totalPages;
    if (end < start) return;
    chapters.push({
      title: (node.title ?? '').replace(/\s+/g, ' ').trim().slice(0, TITLE_LIMIT) || `第 ${index + 1} 节`,
      page: start,
      endPage: Math.min(totalPages, end),
      level: node.level ?? 1,
      index: index + 1
    });
  });
  return chapters;
}
