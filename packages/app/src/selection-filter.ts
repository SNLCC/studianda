/**
 * 跨页文字选区的分拣与拼装。
 *
 * 阅读页的文本层就是原始 PDF 文字层：页码、页眉页脚、脚注都在里面，浏览器原生选区
 * 会把它们一起带走。这里把选区按页拆开，用「识别结果已经判出的框」把非正文部分分拣掉，
 * 再拼成一条批注的多个区间（`AnnotationSegment[]`）。
 *
 * 口径（与内容块识别同一套判定；实现说明见内部笔记 dev-notes/DOCUMENT-BLOCKS.md，不随仓库发布）：
 * - 页眉页脚 / 页边页码（`noise`）永久不进引文；
 * - 脚注（`footnote`）只在选区**同时覆盖正文**时剔除——用户单独选一段脚注仍要拿到原文；
 * - 没有剔除任何片段时直接用浏览器给的原始文字，保证与单页选区的引文逐字一致。
 *
 * 纯函数：不碰 DOM、不读全局状态。DOM 采集由 `selection-dom.ts` 负责，单测直接喂数据。
 */
import { normalizeQuoteText } from './quote-text.js';

/** 一段被选区覆盖的文本（通常来自一个文本项）；`rect` 是页面归一化坐标。 */
export interface SelectionChunk {
  text: string;
  /** 归一化页面坐标 [x0, y0, x1, y1]，左上原点。 */
  rect: [number, number, number, number];
  /** 落在页眉页脚/页码等噪声框（含用户忽略区）里：永远不进引文。 */
  noise?: boolean;
  /** 落在识别出的脚注块里：只在选区还覆盖正文时剔除。 */
  footnote?: boolean;
}

/** 一页上被选区覆盖的片段。 */
export interface SelectionPageChunks {
  /** PDF 物理页（1 起）。 */
  page: number;
  chunks: SelectionChunk[];
  /** 该页未经过滤的原始选区文字（用于保持与单页选区同一口径）。 */
  rawText: string;
}

/** 一条批注的一个原文区间。 */
export interface SelectionSegment {
  page: number;
  /** 该页上属于这段选区的归一化矩形（同一行会合并）。 */
  rects: number[][];
  quote: string;
}

export interface SelectionBuildResult {
  segments: SelectionSegment[];
  /** 各段拼起来的引文（页与页之间按句末标点决定换行/分段）。 */
  quote: string;
  /** 是否因为噪声/脚注做过剔除：界面可据此提示，避免"悄悄少了字"。 */
  filtered: boolean;
}

/** 判断片段是否落在排除框里的区域类型。 */
export interface SelectionZone {
  bbox: [number, number, number, number];
  /** `noise` 永久排除；`footnote` 仅在有正文时排除。 */
  kind: 'noise' | 'footnote';
}

function overlapArea(
  a: readonly number[],
  b: readonly number[]
): number {
  const width = Math.min(a[2]!, b[2]!) - Math.max(a[0]!, b[0]!);
  const height = Math.min(a[3]!, b[3]!) - Math.max(a[1]!, b[1]!);
  return width > 0 && height > 0 ? width * height : 0;
}

function area(rect: readonly number[]): number {
  return Math.max(0, rect[2]! - rect[0]!) * Math.max(0, rect[3]! - rect[1]!);
}

function centerInside(outer: readonly number[], inner: readonly number[]): boolean {
  const x = (inner[0]! + inner[2]!) / 2;
  const y = (inner[1]! + inner[3]!) / 2;
  return x >= outer[0]! && x <= outer[2]! && y >= outer[1]! && y <= outer[3]!;
}

/**
 * 给一个片段判定噪声/脚注。
 *
 * 用「中心点落在框内」或「与框的重叠面积超过自身一半」两条判据：前者覆盖正常情形，
 * 后者覆盖片段跨到框边上（行末标点被单独切出来）的情形。两者都不做字符级推断。
 */
export function classifyChunk(
  rect: readonly number[],
  zones: readonly SelectionZone[]
): { noise: boolean; footnote: boolean } {
  let noise = false;
  let footnote = false;
  const ownArea = area(rect);
  for (const zone of zones) {
    const hit =
      centerInside(zone.bbox, rect) ||
      (ownArea > 0 && overlapArea(rect, zone.bbox) / ownArea >= 0.5) ||
      (ownArea === 0 && centerInside(zone.bbox, rect));
    if (!hit) continue;
    if (zone.kind === 'noise') noise = true;
    else footnote = true;
  }
  return { noise, footnote };
}

function sameLine(a: readonly number[], b: readonly number[]): boolean {
  const height = Math.max(a[3]! - a[1]!, b[3]! - b[1]!, 0.0001);
  const centerA = (a[1]! + a[3]!) / 2;
  const centerB = (b[1]! + b[3]!) / 2;
  return Math.abs(centerA - centerB) <= height * 0.6;
}

/** 把片段按阅读顺序拼回行文本：同一行的文本项直接相接，行与行之间补换行。 */
export function chunksToText(chunks: readonly SelectionChunk[]): string {
  const sorted = [...chunks]
    .filter((chunk) => chunk.text.trim().length > 0)
    .sort((left, right) => left.rect[1] - right.rect[1] || left.rect[0] - right.rect[0]);
  const lines: SelectionChunk[][] = [];
  for (const chunk of sorted) {
    const current = lines[lines.length - 1];
    if (current && sameLine(current[0]!.rect, chunk.rect)) current.push(chunk);
    else lines.push([chunk]);
  }
  return lines
    .map((line) =>
      line
        .sort((left, right) => left.rect[0] - right.rect[0])
        .map((chunk) => chunk.text)
        .join('')
    )
    .filter((line) => line.trim().length > 0)
    .join('\n');
}

/**
 * 合并同一行的矩形：一行的多个文本项要画成一个高亮框，否则会看到断开的碎块。
 *
 * 与单页选区用的是同一组阈值（0.012 / 0.006），跨页与单页的高亮外观因此一致。
 */
export function mergeSelectionRects(
  rects: readonly (readonly number[])[]
): number[][] {
  const merged: Array<[number, number, number, number]> = [];
  for (const raw of rects) {
    const rect: [number, number, number, number] = [
      raw[0] ?? 0,
      raw[1] ?? 0,
      raw[2] ?? 0,
      raw[3] ?? 0
    ];
    if (rect[2] - rect[0] <= 0.002 || rect[3] - rect[1] <= 0.002) continue;
    const sameLineRect = merged.find(
      (item) =>
        Math.abs(item[1] - rect[1]) < 0.012 &&
        Math.abs(item[3] - rect[3]) < 0.012 &&
        rect[0] <= item[2] + 0.006 &&
        rect[2] >= item[0] - 0.006
    );
    if (sameLineRect) {
      sameLineRect[0] = Math.min(sameLineRect[0], rect[0]);
      sameLineRect[2] = Math.max(sameLineRect[2], rect[2]);
    } else {
      merged.push(rect);
    }
  }
  return merged;
}

/**
 * 页与页之间的连接：上一页以句末标点收尾就当新段（空行），否则按同段的硬换行。
 *
 * 跨页段落是很常见的情形（识别按页进行，被分页切开的自然段会成为两个块），
 * 这里不猜"它其实是一段"，只用标点这一条可解释的规则。
 */
export function joinPageQuotes(quotes: readonly string[]): string {
  return quotes.reduce((joined, quote) => {
    const text = quote.trim();
    if (!text) return joined;
    if (!joined) return text;
    const terminated = /[。．.！？!?；;：:…]$/.test(joined);
    return `${joined}${terminated ? '\n\n' : '\n'}${text}`;
  }, '');
}

/**
 * 由「每页的选区片段」生成批注区间与整段引文。
 *
 * 返回值里的 `segments` 直接写进 `CreateAnnotationInput.segments`（一条批注多段），
 * 服务端会据此派生 page / rects / quote，不需要客户端自己算镜像。
 */
export function buildSelection(
  pages: readonly SelectionPageChunks[]
): SelectionBuildResult {
  const usablePages = pages.filter((page) => page.chunks.length > 0);
  // 选区只要还覆盖正文，脚注就不并入引文；只选了脚注（或只选了噪声以外的脚注）时保留。
  const hasBody = usablePages.some((page) =>
    page.chunks.some((chunk) => !chunk.noise && !chunk.footnote)
  );
  const segments: SelectionSegment[] = [];
  let filtered = false;
  for (const page of usablePages) {
    const present = page.chunks.filter((chunk) => chunk.text.trim().length > 0);
    const kept = present.filter(
      (chunk) => !chunk.noise && !(hasBody && chunk.footnote)
    );
    if (kept.length === 0) {
      if (present.length > 0) filtered = true;
      continue;
    }
    const excluded = kept.length !== present.length;
    if (excluded) filtered = true;
    // 没有剔除、且这一页有浏览器给的原始选区文字时按原文（与单页选区逐字一致）；
    // 矩形框选没有「原始选区文字」，按片段重建。
    const text = excluded || !page.rawText.trim() ? chunksToText(kept) : page.rawText;
    const quote = normalizeQuoteText(text);
    if (!quote) {
      if (present.length > 0) filtered = true;
      continue;
    }
    segments.push({
      page: page.page,
      rects: mergeSelectionRects(kept.map((chunk) => chunk.rect)),
      quote
    });
  }
  return {
    segments,
    quote: joinPageQuotes(segments.map((segment) => segment.quote)),
    filtered
  };
}
