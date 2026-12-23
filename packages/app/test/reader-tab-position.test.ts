import { describe, expect, it } from 'vitest';
import {
  READER_DEFAULT_ZOOM,
  READER_PAGE_TOP_OFFSET,
  READER_ZOOM_MAX,
  READER_ZOOM_MIN,
  clampReaderPage,
  clampReaderZoom,
  createReaderTabPosition,
  readerScrollDelta,
  sameReaderTabPosition
} from '../src/reader-tab-position.js';

describe('clampReaderZoom', () => {
  it('clamps to the supported zoom range', () => {
    expect(clampReaderZoom(1.25)).toBe(1.25);
    expect(clampReaderZoom(READER_ZOOM_MIN - 1)).toBe(READER_ZOOM_MIN);
    expect(clampReaderZoom(READER_ZOOM_MAX + 1)).toBe(READER_ZOOM_MAX);
  });

  it('falls back to 100% for unusable values', () => {
    expect(clampReaderZoom(undefined)).toBe(READER_DEFAULT_ZOOM);
    expect(clampReaderZoom(null)).toBe(READER_DEFAULT_ZOOM);
    expect(clampReaderZoom(Number.NaN)).toBe(READER_DEFAULT_ZOOM);
    expect(clampReaderZoom('')).toBe(READER_DEFAULT_ZOOM);
  });

  it('rounds to two decimals so DOM percentages do not drift', () => {
    expect(clampReaderZoom(1.23456)).toBe(1.23);
  });
});

describe('clampReaderPage', () => {
  it('keeps the page inside the document', () => {
    expect(clampReaderPage(12, 300)).toBe(12);
    expect(clampReaderPage(0, 300)).toBe(1);
    expect(clampReaderPage(-4, 300)).toBe(1);
    expect(clampReaderPage(999, 300)).toBe(300);
  });

  it('truncates fractional pages and tolerates unknown page counts', () => {
    expect(clampReaderPage(7.9, 300)).toBe(7);
    expect(clampReaderPage(7, undefined)).toBe(1);
    expect(clampReaderPage('8', '20')).toBe(8);
    expect(clampReaderPage(Number.NaN, 20)).toBe(1);
  });
});

describe('createReaderTabPosition', () => {
  it('builds a normalized position', () => {
    expect(createReaderTabPosition(5, -123.456, 1.5)).toEqual({
      page: 5,
      offset: -123.5,
      zoom: 1.5
    });
  });

  it('accepts an offset on the page top used by page-only alignment', () => {
    expect(createReaderTabPosition(1, READER_PAGE_TOP_OFFSET, 1)).toEqual({
      page: 1,
      offset: READER_PAGE_TOP_OFFSET,
      zoom: READER_DEFAULT_ZOOM
    });
  });

  it('rejects unusable page/offset values', () => {
    expect(createReaderTabPosition(0, 0, 1)).toBeNull();
    expect(createReaderTabPosition(Number.NaN, 0, 1)).toBeNull();
    expect(createReaderTabPosition(2, Number.NaN, 1)).toBeNull();
    expect(createReaderTabPosition(2, Number.POSITIVE_INFINITY, 1)).toBeNull();
  });

  it('clamps zoom even when the rest of the position is valid', () => {
    expect(createReaderTabPosition(2, -30, 99)?.zoom).toBe(READER_ZOOM_MAX);
  });
});

describe('readerScrollDelta', () => {
  it('is the difference needed to put the page top back at the saved offset', () => {
    // 保存时页顶在阅读区顶部下方 8px：现在页顶在 300px 处，需要向下滚 292px。
    expect(readerScrollDelta({ offset: -8 }, 300)).toBe(308);
    expect(readerScrollDelta({ offset: -100 }, -100)).toBe(0);
  });

  it('never produces a non-finite scroll change', () => {
    expect(readerScrollDelta({ offset: -8 }, Number.NaN)).toBe(0);
  });
});

describe('sameReaderTabPosition', () => {
  it('treats sub-pixel scroll noise as the same position', () => {
    const saved = { page: 9, offset: -120, zoom: 1 };
    expect(sameReaderTabPosition(saved, { page: 9, offset: -120.3, zoom: 1 })).toBe(true);
    expect(sameReaderTabPosition(saved, { page: 9, offset: -125, zoom: 1 })).toBe(false);
  });

  it('detects page or zoom changes', () => {
    const saved = { page: 9, offset: -120, zoom: 1 };
    expect(sameReaderTabPosition(saved, { page: 10, offset: -120, zoom: 1 })).toBe(false);
    expect(sameReaderTabPosition(saved, { page: 9, offset: -120, zoom: 1.25 })).toBe(false);
  });

  it('only matches itself when one side is missing', () => {
    const saved = { page: 9, offset: -120, zoom: 1 };
    expect(sameReaderTabPosition(null, null)).toBe(true);
    expect(sameReaderTabPosition(saved, null)).toBe(false);
    expect(sameReaderTabPosition(undefined, saved)).toBe(false);
  });
});
