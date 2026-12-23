import type {
  DocumentBlocks,
  DocumentStructureIndex,
  StructureIndexEntry
} from '@studianda/shared';

/**
 * 统一结构索引：把「版面识别出的章节」（与结构与内容块同源）和「生成的目录」合并成一张表。
 *
 * 背景：此前目录（导航节点）与结构/内容块各算各的，阅读范围又靠页面文本正则猜边界。
 * 这里先解决“目录页码 vs PDF 物理页”的对齐：目录页上的页码通常是印刷页码，与 PDF 页有偏移，
 * 直接拿来裁阅读范围会错位。做法是用目录标题去匹配版面章节标题，得到每条的偏移，取众数作为
 * 全书偏移；只有标题能在起始页核对的条目才给较高置信度。
 */

export interface NavigationNodeLike {
  page: number;
  label: string;
  kind?: string;
}

const MIN_TITLE_MATCH = 4;

function normalizeTitle(value: string): string {
  return value
    .replace(/\s+/g, '')
    .replace(/[、.．，,：:；;（）()【】\[\]\"'“”‘’]/g, '')
    .toLowerCase();
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function modeOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best: { value: number; count: number } | null = null;
  for (const [value, count] of counts) {
    if (!best || count > best.count || (count === best.count && Math.abs(value) < Math.abs(best.value))) {
      best = { value, count };
    }
  }
  return best?.value ?? null;
}

function titlesMatch(left: string, right: string): boolean {
  const a = normalizeTitle(left);
  const b = normalizeTitle(right);
  if (a.length < MIN_TITLE_MATCH || b.length < MIN_TITLE_MATCH) return false;
  return a.includes(b) || b.includes(a);
}

export function buildStructureIndex(input: {
  documentId: string;
  totalPages: number;
  blocks: Pick<DocumentBlocks, 'sections'>;
  navigation: readonly NavigationNodeLike[];
  /**
   * 版面章节识别不出来时的偏移提示（目录页码 + hint = 物理页）。
   * 调用方可用页面文本核对目录标题，得到“目录页→实际页”的偏移。
   */
  offsetHint?: number | null;
  /** 页眉 running head（页 → 页眉文本）；用于辅助判断页属于哪一节。 */
  runningHeads?: ReadonlyMap<number, string>;
}): DocumentStructureIndex {
  const totalPages = Math.max(1, Math.trunc(input.totalPages));
  const sections = input.blocks.sections
    .filter(
      (section) =>
        section.title.trim().length > 0 &&
        section.pageStart >= 1 &&
        section.pageEnd >= section.pageStart
    )
    .map((section) => ({
      ...section,
      pageStart: clamp(section.pageStart, 1, totalPages),
      pageEnd: clamp(section.pageEnd, 1, totalPages)
    }));
  const navigation = input.navigation.filter(
    (node) =>
      node.label.trim().length > 0 &&
      Number.isInteger(node.page) &&
      node.page >= 1 &&
      node.page <= totalPages
  );

  // 用目录标题匹配版面章节，收集“目录页 + offset = 物理页”的偏移样本。
  const offsets: number[] = [];
  const matchedSections = new Set<number>();
  const matchedNav = new Set<number>();
  navigation.forEach((node, navIndex) => {
    const section = sections.find((item) => titlesMatch(item.title, node.label));
    if (!section) return;
    offsets.push(section.pageStart - node.page);
    matchedSections.add(section.index);
    matchedNav.add(navIndex);
  });
  const offset = modeOf(offsets) ?? input.offsetHint ?? null;

  const entries: StructureIndexEntry[] = sections.map((section) => ({
    id: `s:${section.index}`,
    title: section.title,
    level: section.level,
    pageStart: section.pageStart,
    pageEnd: section.pageEnd,
    source: section.origin === 'outline' ? 'outline' : 'heading',
    confidence: matchedSections.has(section.index) ? 0.95 : section.origin === 'outline' ? 0.9 : 0.7,
    sectionIndex: section.index
  }));

  // 目录里有、版面章节里没有的条目：按对齐后的页码补进来；与已有条目重叠且标题不同时也保留，
  // 但置信度较低，消费方（阅读范围/导航）可以按 confidence 决定是否采信。
  navigation.forEach((node, navIndex) => {
    if (matchedNav.has(navIndex)) return;
    const corrected = clamp(node.page + (offset ?? 0), 1, totalPages);
    const overlapping = entries.find(
      (entry) => corrected >= entry.pageStart && corrected <= entry.pageEnd
    );
    if (overlapping && titlesMatch(overlapping.title, node.label)) return;
    const nextNavPage = navigation
      .slice(navIndex + 1)
      .map((item) => clamp(item.page + (offset ?? 0), 1, totalPages))
      .find((pageNumber) => pageNumber > corrected);
    entries.push({
      id: `toc:${navIndex}`,
      title: node.label,
      level: 1,
      pageStart: corrected,
      pageEnd: clamp((nextNavPage ?? totalPages + 1) - 1, corrected, totalPages),
      source: 'toc',
      confidence: offset === null ? 0.35 : 0.55
    });
  });

  // running head 印证：页眉章节名通常只在本书/本章出现，可作为标题之外的第二证据。
  if (input.runningHeads && input.runningHeads.size > 0) {
    const normalizeHead = (value: string): string =>
      value.replace(/\s+/g, '').replace(/[、.．，,：:；;（）()【】]/g, '');
    const stripNumber = (value: string): string =>
      value
        .replace(/^第[一二三四五六七八九十百零\d]+[章节篇部编卷]/, '')
        .replace(/^\d+(?:\.\d+)*/, '');
    const headMatches = (title: string, head: string): boolean => {
      const left = normalizeHead(title);
      const right = normalizeHead(head);
      if (left.length < 4 || right.length < 4) return false;
      if (left.includes(right) || right.includes(left)) return true;
      let prefix = 0;
      while (prefix < left.length && prefix < right.length && left[prefix] === right[prefix]) {
        prefix += 1;
      }
      if (prefix >= 5) return true;
      const a = stripNumber(left);
      const b = stripNumber(right);
      return a.length >= 3 && b.length >= 3 && (a.includes(b) || b.includes(a));
    };
    for (const entry of entries) {
      let matched = 0;
      let total = 0;
      for (let page = entry.pageStart; page <= entry.pageEnd; page += 1) {
        const head = input.runningHeads.get(page);
        if (!head) continue;
        total += 1;
        if (headMatches(entry.title, head)) matched += 1;
      }
      if (total > 0) entry.runningHeadCoverage = matched / total;
    }
  }
  entries.sort((left, right) => left.pageStart - right.pageStart || left.level - right.level);
  return {
    documentId: input.documentId,
    entries,
    offset,
    stats: {
      sections: sections.length,
      toc: navigation.length - matchedNav.size,
      merged: entries.length
    }
  };
}
/** 标题归一化：去空白/常见标点，用于起始页核对。 */
function normalizeForCheck(value: string): string {
  return value
    .replace(/\s+/g, '')
    .replace(/[、.．，,：:；;（）()【】\[\]\"'“”‘’]/g, '');
}

/**
 * 对索引做“起始页标题核对”和结构异常检测：
 * - 标题能在起始页找到（任意纵向位置）→ verified；找不到 → needs_review（只展示，不裁边界）；
 * - 跨度异常（超过同级中位数 3 倍且超过 20 页）、层级跳变 → anomalies；
 * - 统计 verified/needs_review 供界面显示。
 *
 * 这是“当前文档自检”，不是跨文献评测：每本书只对自己的页面文本负责。
 */
export function validateStructureIndex(
  index: DocumentStructureIndex,
  pageText: (page: number) => string,
  totalPages: number
): DocumentStructureIndex {
  const entries = index.entries.map((entry) => {
    const title = normalizeForCheck(entry.title);
    const startText = normalizeForCheck(pageText(entry.pageStart));
    const titleFound =
      title.length >= 3 && startText.includes(title.slice(0, Math.min(12, title.length)));
    // 标题可能被 OCR 拆行/放在上一页末，页眉 running head 覆盖率高时也视为可信。
    const verified = titleFound || (entry.runningHeadCoverage ?? 0) >= 0.5;
    return { ...entry, status: verified ? ('verified' as const) : ('needs_review' as const) };
  });
  const anomalies: NonNullable<DocumentStructureIndex['anomalies']> = [];
  for (const entry of entries) {
    if (entry.status === 'needs_review') {
      anomalies.push({
        code: 'missing_title',
        entryId: entry.id,
        page: entry.pageStart,
        message: `第 ${entry.pageStart} 页找不到标题「${entry.title.slice(0, 40)}」：该边界只展示，不用于裁阅读范围。`
      });
    }
  }
  const verified = entries.filter((entry) => entry.status === 'verified');
  const spans = verified
    .map((entry) => entry.pageEnd - entry.pageStart + 1)
    .sort((left, right) => left - right);
  const medianSpan = spans.length > 0 ? spans[Math.floor(spans.length / 2)]! : 0;
  if (verified.length >= 3 && medianSpan > 0) {
    for (const entry of verified) {
      const span = entry.pageEnd - entry.pageStart + 1;
      if (span > Math.max(medianSpan * 3, 20) && totalPages >= 20) {
        anomalies.push({
          code: 'span_outlier',
          entryId: entry.id,
          page: entry.pageStart,
          message: `第 ${entry.pageStart} 页起的「${entry.title.slice(0, 30)}」跨 ${span} 页，其余节中位 ${medianSpan} 页：可能是边界没识别准。`
        });
      }
    }
  }
  const sorted = [...entries].sort(
    (left, right) => left.pageStart - right.pageStart || left.level - right.level
  );
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1]!;
    const current = sorted[index]!;
    if (current.level > previous.level + 1) {
      anomalies.push({
        code: 'level_jump',
        entryId: current.id,
        page: current.pageStart,
        message: `第 ${current.pageStart} 页的「${current.title.slice(0, 30)}」层级从 ${previous.level} 跳到 ${current.level}。`
      });
    }
  }
  return {
    ...index,
    entries,
    anomalies,
    stats: {
      ...index.stats,
      verified: verified.length,
      needsReview: entries.length - verified.length
    }
  };
}
