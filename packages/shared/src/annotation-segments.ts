/**
 * 批注的「原文区间」（segments）：一条批注 = 一条评论 + 一到多个原文区间。
 *
 * 为什么需要它：
 * - 同一句话中间有不想划进去的文字（如夹注、页码、图表说明），一条批注要能覆盖
 *   不连续的区间；
 * - 两段批注其实是一回事时，可以合并成一条带多个区间的批注；
 * - 区间还可能跨页（PDF 原生批注不能跨页，但本应用存储可以，导出时再按页拆开）。
 *
 * 兼容口径（只此一份，存储、渲染、导出、导出 PDF 都从这里取规则）：
 * - `page / rects / quote` 三个旧字段保留为「主区间 / 合并视图」，旧客户端、旧接口和
 *   没有 segments 的老数据继续按单段工作；
 * - `segments` 为空或解析失败时，`annotationSegmentsOf` 用旧字段合成单段，绝不抛错；
 * - 写入侧用 `readAnnotationSegments` 做严格校验（坏数据整条拒绝，不静默丢弃区间）。
 *
 * 坐标口径与 rects 一致：0..1、左上原点、按页归一化；每段只属于一页。
 */

/** 一个原文区间。 */
export interface AnnotationSegment {
  /** 1-based 页码。 */
  page: number;
  /** 这一段在当页的归一化矩形（0..1、左上原点）；同一段可含多行/多栏。 */
  rects: number[][];
  /** 这一段选中的原文（OCR 校对后的文字也在这里）。 */
  quote: string;
}

/** 批注段拼接显示时的省略号：两段之间的原文没有划入，用省略号如实标出缺口。 */
export const ANNOTATION_SEGMENT_ELLIPSIS = '……' as const;

/** 归一化矩形：四个有限数字、左上/右下有序、落在 0..1 内。 */
export function isNormalizedAnnotationRect(value: unknown): value is [number, number, number, number] {
  if (!Array.isArray(value) || value.length !== 4) return false;
  if (!value.every((item) => typeof item === 'number' && Number.isFinite(item))) return false;
  const [x0, y0, x1, y1] = value as [number, number, number, number];
  return 0 <= x0 && x0 < x1 && x1 <= 1 && 0 <= y0 && y0 < y1 && y1 <= 1;
}

/** 宽松解析旧 `rects` 字段：坏数据跳过，返回能用的矩形（读取路径不抛错）。 */
export function parseAnnotationRects(raw: string): number[][] {
  const text = (raw ?? '').trim();
  if (!text) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((item) => isNormalizedAnnotationRect(item)) as number[][];
}

function parseRectList(value: unknown): number[][] | null {
  if (!Array.isArray(value)) return null;
  const rects: number[][] = [];
  for (const item of value) {
    if (!isNormalizedAnnotationRect(item)) return null;
    rects.push([...item]);
  }
  return rects;
}

/**
 * 严格解析存储里的 segments 文本。
 *
 * - 空串 → `[]`（旧批注没有区间记录）；
 * - JSON 坏 / 结构不合法 → `null`（调用方据此拒绝写入，或读取时回退旧字段）；
 * - 每段必须带整数页码（>=1）与矩形数组；quote 缺省按空串。
 */
export function readAnnotationSegments(raw: string): AnnotationSegment[] | null {
  const text = (raw ?? '').trim();
  if (!text) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const segments: AnnotationSegment[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const record = item as Record<string, unknown>;
    const page = record.page;
    if (typeof page !== 'number' || !Number.isInteger(page) || page < 1) return null;
    const rects = parseRectList(record.rects);
    if (rects === null) return null;
    const quote = record.quote;
    if (quote !== undefined && quote !== null && typeof quote !== 'string') return null;
    segments.push({ page, rects, quote: typeof quote === 'string' ? quote : '' });
  }
  return segments;
}

/** 序列化 segments 供落库：只保留约定字段，不把调用方的临时属性写进数据库。 */
export function writeAnnotationSegments(segments: AnnotationSegment[]): string {
  return JSON.stringify(
    segments.map((segment) => ({
      page: segment.page,
      rects: segment.rects.map((rect) => [...rect]),
      quote: segment.quote ?? ''
    }))
  );
}

/** 批注上可读出 segments 的最小形状（AnnotationRecord 与创建入参都满足）。 */
export interface AnnotationSegmentsSource {
  page?: number | null;
  rects?: string | null;
  quote?: string | null;
  segments?: string | null;
}

/**
 * 读取一条批注的区间列表，永不抛错。
 *
 * 有合法 segments 时直接返回；否则由 `page / rects / quote` 合成单段（旧数据与
 * 整页批注都走这里）。合成段的 rects 可能是空数组（整页批注没有页面位置）。
 */
export function annotationSegmentsOf(annotation: AnnotationSegmentsSource): AnnotationSegment[] {
  const stored = readAnnotationSegments(annotation.segments ?? '');
  if (stored && stored.length > 0) return stored;
  const page =
    typeof annotation.page === 'number' && Number.isInteger(annotation.page) && annotation.page >= 1
      ? annotation.page
      : 1;
  return [{ page, rects: parseAnnotationRects(annotation.rects ?? ''), quote: annotation.quote ?? '' }];
}

/** 这条批注覆盖的页码（去重、升序）。 */
export function annotationPages(annotation: AnnotationSegmentsSource): number[] {
  return [...new Set(annotationSegmentsOf(annotation).map((segment) => segment.page))].sort(
    (left, right) => left - right
  );
}

/** 这条批注是否落在某一页（跨页批注会有多页）。 */
export function annotationTouchesPage(annotation: AnnotationSegmentsSource, page: number): boolean {
  return annotationSegmentsOf(annotation).some((segment) => segment.page === page);
}

/** 某一页上属于这条批注的全部矩形（渲染 / 命中检测 / 定位都用它）。 */
export function annotationRectsOnPage(
  annotation: AnnotationSegmentsSource,
  page: number
): number[][] {
  return annotationSegmentsOf(annotation)
    .filter((segment) => segment.page === page)
    .flatMap((segment) => segment.rects);
}

/** 拼接各段原文作为展示/导出的引文；缺口用省略号如实标出，不伪造连续。 */
export function annotationQuoteText(
  segments: AnnotationSegment[],
  separator: string = ANNOTATION_SEGMENT_ELLIPSIS
): string {
  return segments
    .map((segment) => segment.quote.trim())
    .filter((quote) => quote.length > 0)
    .join(separator);
}

function segmentTop(segment: AnnotationSegment): number {
  return segment.rects.length > 0
    ? Math.min(...segment.rects.map((rect) => rect[1]!))
    : Number.POSITIVE_INFINITY;
}

function segmentLeft(segment: AnnotationSegment): number {
  return segment.rects.length > 0
    ? Math.min(...segment.rects.map((rect) => rect[0]!))
    : Number.POSITIVE_INFINITY;
}

function segmentKey(segment: AnnotationSegment): string {
  return `${segment.page}|${segment.quote}|${JSON.stringify(segment.rects)}`;
}

/**
 * 合并两条批注的区间（用于「并入另一条批注」）。
 *
 * - 完全相同的区间只保留一份（同一句被重复标注时不会叠两层高亮）；
 * - 按页码、再按页内位置排序，保证阅读顺序与原文一致；
 * - 不改写 quote 内容，合并后的展示引文由 `annotationQuoteText` 拼接。
 */
export function mergeAnnotationSegments(
  target: AnnotationSegment[],
  source: AnnotationSegment[]
): AnnotationSegment[] {
  const seen = new Set<string>();
  const merged: AnnotationSegment[] = [];
  for (const segment of [...target, ...source]) {
    const key = segmentKey(segment);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push({ page: segment.page, rects: segment.rects.map((rect) => [...rect]), quote: segment.quote });
  }
  merged.sort((left, right) => {
    if (left.page !== right.page) return left.page - right.page;
    const top = segmentTop(left) - segmentTop(right);
    if (top !== 0 && Number.isFinite(top)) return top;
    const horizontal = segmentLeft(left) - segmentLeft(right);
    if (horizontal !== 0 && Number.isFinite(horizontal)) return horizontal;
    return left.quote.localeCompare(right.quote);
  });
  return merged;
}
