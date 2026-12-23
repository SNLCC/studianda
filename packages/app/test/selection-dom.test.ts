import { describe, expect, it } from 'vitest';
import { intersectRanges, rangesOverlap } from '../src/selection-dom.js';

/**
 * 用「位置数字」模拟 Range 边界：`compareBoundaryPoints` 只回答边界先后，
 * 与 DOM 的树序比较同构，足够锁住「交集取较晚起点、较早终点」这个方向性错误
 * （写反会变成并集：选中半页就把整页文字带进来）。
 */
class FakeDocument {
  createRange(): FakeRange {
    return new FakeRange(this);
  }
}

class FakeRange {
  startContainer: { ownerDocument: FakeDocument };
  endContainer: { ownerDocument: FakeDocument };
  startOffset = 0;
  endOffset = 0;

  constructor(ownerDocument: FakeDocument) {
    const container = { ownerDocument };
    this.startContainer = container;
    this.endContainer = container;
  }

  setStart(container: { ownerDocument: FakeDocument }, offset: number): void {
    this.startContainer = container;
    this.startOffset = offset;
  }

  setEnd(container: { ownerDocument: FakeDocument }, offset: number): void {
    this.endContainer = container;
    this.endOffset = offset;
  }

  get collapsed(): boolean {
    return this.startOffset === this.endOffset;
  }

  compareBoundaryPoints(how: number, other: FakeRange): number {
    // 常量名是「sourceRange 侧 → this 侧」，与直觉相反（已用 Chromium 实测校准）：
    // END_TO_START 比的是 this.start 与 sourceRange.end。
    const pairs: Record<number, [number, number]> = {
      // START_TO_START: this.start vs other.start
      0: [this.startOffset, other.startOffset],
      // START_TO_END: this.end vs other.start
      1: [this.endOffset, other.startOffset],
      // END_TO_END: this.end vs other.end
      2: [this.endOffset, other.endOffset],
      // END_TO_START: this.start vs other.end
      3: [this.startOffset, other.endOffset]
    };
    const pair = pairs[how];
    if (!pair) throw new Error(`unknown comparison: ${how}`);
    return pair[0] < pair[1] ? -1 : pair[0] > pair[1] ? 1 : 0;
  }
}

function makeRange(document: FakeDocument, start: number, end: number): Range {
  const value = document.createRange();
  value.setStart(value.startContainer, start);
  value.setEnd(value.endContainer, end);
  return value as unknown as Range;
}

describe('rangesOverlap / intersectRanges', () => {
  const document = new FakeDocument();

  it('相交判定：包含、部分重叠为真，端点相接与相离为假', () => {
    expect(rangesOverlap(makeRange(document, 0, 30), makeRange(document, 20, 50))).toBe(true);
    expect(rangesOverlap(makeRange(document, 10, 20), makeRange(document, 12, 18))).toBe(true);
    expect(rangesOverlap(makeRange(document, 0, 20), makeRange(document, 20, 40))).toBe(false);
    expect(rangesOverlap(makeRange(document, 0, 10), makeRange(document, 20, 30))).toBe(false);
  });

  it('交集取「较晚起点 + 较早终点」，与参数顺序无关', () => {
    const first = makeRange(document, 10, 20);
    const second = makeRange(document, 14, 30);
    const forward = intersectRanges(first, second) as unknown as FakeRange;
    expect(forward).not.toBeNull();
    expect([forward.startOffset, forward.endOffset]).toEqual([14, 20]);
    const backward = intersectRanges(second, first) as unknown as FakeRange;
    expect([backward.startOffset, backward.endOffset]).toEqual([14, 20]);
  });

  it('完全包含时取内层区间（页内片段不能被外层整页范围撑开）', () => {
    const page = makeRange(document, 0, 100);
    const selection = makeRange(document, 30, 40);
    for (const [a, b] of [
      [page, selection],
      [selection, page]
    ] as const) {
      const clipped = intersectRanges(a, b) as unknown as FakeRange;
      expect([clipped.startOffset, clipped.endOffset]).toEqual([30, 40]);
    }
  });

  it('不相交返回 null', () => {
    expect(intersectRanges(makeRange(document, 0, 10), makeRange(document, 20, 30))).toBeNull();
  });
});
