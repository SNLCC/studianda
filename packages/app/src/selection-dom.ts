/**
 * 阅读页选区的 DOM 采集：把浏览器原生选区（可能跨页）拆成「每页若干文本片段」。
 *
 * 这里只做几何与文本采集，不做判断：把片段与页面上生效的排除框交给
 * `selection-filter.buildSelection`。这样纯逻辑可以单测，DOM 部分保持薄。
 *
 * 坐标口径与阅读页一致：每页自己的画布矩形（canvas）为基准，`0..1`、左上原点。
 * 不读 `textLayer` 的 transform：缩放预览时文本层会被整体 scale，用画布矩形归一化
 * 才和批注/高亮的坐标系对得上。
 */
import type {
  SelectionChunk,
  SelectionPageChunks,
  SelectionZone
} from './selection-filter.js';
import { classifyChunk } from './selection-filter.js';

/**
 * 阅读器里挂在 body 上的浮层（选区快捷菜单、批注编辑器、引用浮层等）。
 *
 * 这些浮层虽然 portal 到 body，React 事件仍会沿组件树冒泡到阅读区的
 * `onMouseUpCapture`；若不排除，点菜单按钮时 mouseup 会先把选区草稿清掉，
 * 按钮的 click 还没触发菜单就卸载了（表现为「点提问没有反应」）。
 */
export const READER_FLOATING_LAYER_SELECTOR = [
  '.kr-selection-actions',
  '.kr-annotation-editor',
  '.kr-annotation-editor-backdrop',
  '.kr-annotation-popover',
  '.kr-cite-pop',
  '.kr-modal-backdrop',
  '.kr-settings-backdrop',
  '.kr-mask-menu',
  '.kr-bookmarks-portal',
  '.kr-reading-assistant'
].join(', ');

export function isReaderFloatingLayerTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object' || !('closest' in target)) return false;
  const closest = (target as { closest?: (selector: string) => unknown }).closest;
  if (typeof closest !== 'function') return false;
  return Boolean(closest.call(target, READER_FLOATING_LAYER_SELECTOR));
}

/** 一页的文本层与它的画布（归一化基准）。 */
export interface TextLayerHandle {
  /** PDF 物理页（1 起）。 */
  page: number;
  layer: HTMLElement;
  canvas: HTMLCanvasElement | null;
}

/** 收集阅读区里所有已渲染的文本层（按 DOM 顺序 = 页序）。 */
export function collectTextLayers(container: HTMLElement | null): TextLayerHandle[] {
  if (!container) return [];
  const handles: TextLayerHandle[] = [];
  for (const element of container.querySelectorAll<HTMLElement>('.kr-pdf-page')) {
    const page = Number(element.dataset.page);
    const layer = element.querySelector<HTMLElement>('.kr-text-layer');
    if (!Number.isInteger(page) || page < 1 || !layer) continue;
    handles.push({
      page,
      layer,
      canvas: element.querySelector<HTMLCanvasElement>('canvas')
    });
  }
  return handles;
}

/** `Range.compareBoundaryPoints` 的四种比较方式（取值与 DOM 规范常量一致）。 */
const START_TO_START = 0;
const END_TO_END = 2;
const END_TO_START = 3;

/**
 * 两个 Range 是否在文档顺序上真的相交（端点相接不算）。
 *
 * 注意常量名的方向：`compareBoundaryPoints(how, sourceRange)` 里写的是
 * 「sourceRange 侧 → this 侧」，所以 `END_TO_START` 比较的是 **this.start 与
 * sourceRange.end**（与 MDN 上的自然语言描述相反）。这里若按字面理解写成 `> 0`，
 * 相交判断会恒为假——实测表现就是「跨页选区一个片段都采不到」。
 */
export function rangesOverlap(a: Range, b: Range): boolean {
  return (
    a.compareBoundaryPoints(END_TO_START, b) < 0 &&
    b.compareBoundaryPoints(END_TO_START, a) < 0
  );
}

/** 两个 Range 的交集；不相交返回 null。 */
export function intersectRanges(a: Range, b: Range): Range | null {
  if (!rangesOverlap(a, b)) return null;
  const doc = a.startContainer.ownerDocument ?? document;
  const out = doc.createRange();
  // 交集 = [较晚的起点, 较早的终点]。写反会得到并集：选中半页就会把整页文字都带进来。
  const aStartsFirst = a.compareBoundaryPoints(START_TO_START, b) <= 0;
  const start = aStartsFirst ? b : a;
  out.setStart(start.startContainer, start.startOffset);
  const aEndsLast = a.compareBoundaryPoints(END_TO_END, b) >= 0;
  const end = aEndsLast ? b : a;
  out.setEnd(end.endContainer, end.endOffset);
  return out;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function normalizedRect(
  rect: { left: number; top: number; right: number; bottom: number },
  box: { left: number; top: number; width: number; height: number }
): [number, number, number, number] {
  return [
    clamp01((rect.left - box.left) / Math.max(1, box.width)),
    clamp01((rect.top - box.top) / Math.max(1, box.height)),
    clamp01((rect.right - box.left) / Math.max(1, box.width)),
    clamp01((rect.bottom - box.top) / Math.max(1, box.height))
  ];
}

function chunkFromRange(
  range: Range,
  box: { left: number; top: number; width: number; height: number },
  zones: readonly SelectionZone[]
): SelectionChunk | null {
  const text = range.toString();
  if (!text.trim()) return null;
  const rects = [...range.getClientRects()].filter(
    (rect) => rect.width > 0 && rect.height > 0
  );
  if (rects.length === 0) return null;
  const union =
    rects.length === 1
      ? rects[0]!
      : {
          left: Math.min(...rects.map((rect) => rect.left)),
          top: Math.min(...rects.map((rect) => rect.top)),
          right: Math.max(...rects.map((rect) => rect.right)),
          bottom: Math.max(...rects.map((rect) => rect.bottom))
        };
  const normalized = normalizedRect(
    { left: union.left, top: union.top, right: union.right, bottom: union.bottom },
    box
  );
  const kind = classifyChunk(normalized, zones);
  return { text, rect: normalized, ...kind };
}

/** 逐文本节点把 Range 切成片段：每个文本项单独判定，保留字符级精度。 */
function chunksInRange(
  layer: HTMLElement,
  range: Range,
  box: { left: number; top: number; width: number; height: number },
  zones: readonly SelectionZone[]
): SelectionChunk[] {
  const doc = layer.ownerDocument ?? document;
  const chunks: SelectionChunk[] = [];
  const walker = doc.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    const nodeRange = doc.createRange();
    nodeRange.selectNodeContents(node);
    const clipped = intersectRanges(range, nodeRange);
    if (!clipped || clipped.collapsed) continue;
    const chunk = chunkFromRange(clipped, box, zones);
    if (chunk) chunks.push(chunk);
  }
  return chunks;
}

/**
 * 把跨页的文字选区拆成「每页片段」。
 *
 * 不先算「选区 ∩ 整页文本层」的大区间：直接逐页逐文本项裁剪——每个文本项与选区的
 * 交集只依赖一次 `intersectsNode` + 一次边界裁剪，少一层对「整页 Range 与选区谁先谁后」
 * 的判断，页间空隙和别的页签的文本层也不会干扰。
 *
 * 排除框由调用方按页给（识别出的噪声/脚注 + 用户忽略区）。没有原始选区文字的页
 * 由 `buildSelection` 按片段重建引文。
 */
export function collectSelectionPages(
  range: Range,
  layers: readonly TextLayerHandle[],
  zonesForPage: (page: number) => readonly SelectionZone[]
): SelectionPageChunks[] {
  const pages: SelectionPageChunks[] = [];
  for (const handle of layers) {
    const box = (handle.canvas ?? handle.layer).getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) continue;
    const chunks = chunksInRange(handle.layer, range, box, zonesForPage(handle.page));
    if (chunks.length === 0) continue;
    pages.push({ page: handle.page, rawText: '', chunks });
  }
  return pages;
}

/**
 * 框选（矩形）跨页采集：对每页取与框相交的文本项。
 *
 * 与文字选区只差采集方式：矩形框不依赖浏览器选区，按每页画布矩形换算成归一化框，
 * 再逐文本项判断中心是否落在框内。排序交给 `buildSelection`（框选天然没有阅读顺序）。
 */
export function collectBoxSelectionPages(
  box: { left: number; top: number; right: number; bottom: number },
  layers: readonly TextLayerHandle[],
  zonesForPage: (page: number) => readonly SelectionZone[]
): SelectionPageChunks[] {
  const pages: SelectionPageChunks[] = [];
  for (const handle of layers) {
    const pageBox = (handle.canvas ?? handle.layer).getBoundingClientRect();
    if (pageBox.width <= 0 || pageBox.height <= 0) continue;
    if (
      box.right <= pageBox.left ||
      box.left >= pageBox.right ||
      box.bottom <= pageBox.top ||
      box.top >= pageBox.bottom
    ) {
      continue;
    }
    const doc = handle.layer.ownerDocument ?? document;
    const zones = zonesForPage(handle.page);
    const chunks: SelectionChunk[] = [];
    const walker = doc.createTreeWalker(handle.layer, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const nodeRange = doc.createRange();
      nodeRange.selectNodeContents(node);
      let inBox = false;
      for (const rect of [...nodeRange.getClientRects()]) {
        if (rect.width <= 0 || rect.height <= 0) continue;
        const centerX = (rect.left + rect.right) / 2;
        const centerY = (rect.top + rect.bottom) / 2;
        if (
          centerX >= box.left &&
          centerX <= box.right &&
          centerY >= box.top &&
          centerY <= box.bottom
        ) {
          inBox = true;
          break;
        }
      }
      if (!inBox) continue;
      const chunk = chunkFromRange(nodeRange, pageBox, zones);
      if (chunk) chunks.push(chunk);
    }
    pages.push({ page: handle.page, rawText: '', chunks });
  }
  return pages;
}
