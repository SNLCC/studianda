/**
 * 阅读页签位置记录（纯逻辑，可在 node 下测试）。
 *
 * 只保存 `.kr-reader__scroll` 的 scrollTop 不够：页高会随窗口宽度/缩放变化，
 * 恢复时同一个 scrollTop 会落到别的页/别的行。这里用「页码 + 页面顶部相对阅读区
 * 顶部的偏移 + 缩放」记录位置：恢复时按当前布局重新算滚动差值，精确回到同一行。
 * Workspace 按页签保存一份，切页签/回主页/冻结后恢复。
 */
export interface ReaderTabPosition {
  /** 1-based 页码。 */
  page: number;
  /** 页面顶部相对阅读区顶部的偏移（px）；页面已经滚过一部分时为负数。 */
  offset: number;
  /** 阅读缩放倍数（READER_ZOOM_MIN – READER_ZOOM_MAX）。 */
  zoom: number;
}

export const READER_ZOOM_MIN = 0.6;
export const READER_ZOOM_MAX = 2.4;
export const READER_DEFAULT_ZOOM = 1;
/** 只按页对齐时的默认偏移：页面顶部留 8px，与阅读区既有对齐逻辑保持一致。 */
export const READER_PAGE_TOP_OFFSET = -8;

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** 缩放合法区间内取值；缺省/非数字退回 100%。 */
export function clampReaderZoom(value: unknown): number {
  if (value === null || value === undefined) return READER_DEFAULT_ZOOM;
  if (typeof value === 'string' && value.trim() === '') return READER_DEFAULT_ZOOM;
  const zoom = Number(value);
  if (!Number.isFinite(zoom)) return READER_DEFAULT_ZOOM;
  return roundTo(Math.min(READER_ZOOM_MAX, Math.max(READER_ZOOM_MIN, zoom)), 2);
}

/** 页码夹到 [1, pageCount]；页数未知时至少是第 1 页。 */
export function clampReaderPage(value: unknown, pageCount: unknown): number {
  const count = Number(pageCount);
  const max = Number.isFinite(count) && count >= 1 ? Math.trunc(count) : 1;
  const page = Number(value);
  if (!Number.isFinite(page)) return 1;
  return Math.min(max, Math.max(1, Math.trunc(page)));
}

/** 校验并整理一份位置记录；页码/偏移不可用时返回 null（调用方按页顶恢复）。 */
export function createReaderTabPosition(
  page: unknown,
  offset: unknown,
  zoom: unknown
): ReaderTabPosition | null {
  const pageNumber = Number(page);
  const pageOffset = Number(offset);
  if (!Number.isFinite(pageNumber) || pageNumber < 1) return null;
  if (!Number.isFinite(pageOffset)) return null;
  return {
    page: Math.trunc(pageNumber),
    offset: roundTo(pageOffset, 1),
    zoom: clampReaderZoom(zoom)
  };
}

/**
 * 让某一页的顶部对上记录位置所需的 scrollTop 增量。
 * pageTop 是这一页顶部相对阅读区顶部当前的偏移。
 */
export function readerScrollDelta(
  position: Pick<ReaderTabPosition, 'offset'>,
  pageTop: number
): number {
  if (!Number.isFinite(pageTop)) return 0;
  return pageTop - position.offset;
}

/** 两份位置是否一致（滚动/缩放事件很密集，用来避免重复回报）。 */
export function sameReaderTabPosition(
  a: ReaderTabPosition | null | undefined,
  b: ReaderTabPosition | null | undefined,
  tolerance = 0.5
): boolean {
  if (!a || !b) return a === b;
  return (
    a.page === b.page &&
    Math.abs(a.offset - b.offset) <= tolerance &&
    Math.abs(a.zoom - b.zoom) < 0.005
  );
}
