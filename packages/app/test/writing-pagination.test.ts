// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { paginateWritingPaper } from '../src/writing-pagination.js';

/**
 * 写作分页（v0.1.56）。
 *
 * happy-dom 没有真实排版：这里给元素 / Range 造一套「每行 20px、每行 10 字」的
 * 几何，专门验证分页器自己的行为：按行切段落、断点不丢字、超高块不吞掉。
 */
const LINE_HEIGHT = 20;
const CHARS_PER_LINE = 10;

let originalElementRect: typeof HTMLElement.prototype.getBoundingClientRect;
let originalRangeRect: (() => DOMRect) | undefined;

function fakeRect(top: number, height: number): DOMRect {
  return {
    x: 0,
    y: top,
    top,
    left: 0,
    right: 500,
    bottom: top + height,
    width: 500,
    height,
    toJSON: () => ({})
  } as DOMRect;
}

function linesOf(element: HTMLElement): number {
  const text = element.textContent ?? '';
  return Math.max(1, Math.ceil(text.length / CHARS_PER_LINE));
}

beforeEach(() => {
  originalElementRect = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      // 故意让 detached 元素量到 0：分页器必须把克隆挂进文档再测量。
      if (!this.isConnected) return fakeRect(0, 0);
      return fakeRect(0, linesOf(this) * LINE_HEIGHT);
    }
  );
  const rangePrototype = Range.prototype as Range & { getBoundingClientRect?: () => DOMRect };
  originalRangeRect = rangePrototype.getBoundingClientRect;
  rangePrototype.getBoundingClientRect = function (this: Range): DOMRect {
    const line = Math.floor(this.startOffset / CHARS_PER_LINE);
    return fakeRect(line * LINE_HEIGHT, LINE_HEIGHT);
  };
});

afterEach(() => {
  vi.restoreAllMocks();
  if (originalElementRect) {
    HTMLElement.prototype.getBoundingClientRect = originalElementRect;
  }
  const rangePrototype = Range.prototype as Range & { getBoundingClientRect?: () => DOMRect };
  if (originalRangeRect) rangePrototype.getBoundingClientRect = originalRangeRect;
  else Reflect.deleteProperty(rangePrototype, 'getBoundingClientRect');
  document.body.innerHTML = '';
});

function makeWrap(texts: string[]): HTMLElement {
  const wrap = document.createElement('div');
  const paper = document.createElement('div');
  paper.className = 'kr-paper';
  for (const text of texts) {
    const block = document.createElement('div');
    block.className = 'kr-paper__block kr-paper__paragraph';
    const span = document.createElement('span');
    span.textContent = text;
    block.appendChild(span);
    paper.appendChild(block);
  }
  wrap.appendChild(paper);
  document.body.appendChild(wrap);
  return wrap;
}

describe('写作分页：段落按行切', () => {
  it('长段落跨页后不丢字，页高按行填满', () => {
    const text = '甲'.repeat(95);
    const wrap = makeWrap([text]);
    const { pages } = paginateWritingPaper(wrap, {
      contentWidth: 500,
      contentHeight: LINE_HEIGHT * 3
    });
    // 分页器有 120px 下限：95 字 = 10 行，每页 6 行 → 2 页。
    expect(pages.length).toBe(2);
    const all = pages.flat().join('');
    expect(all.match(/甲/g)?.length).toBe(95);
  });

  it('段落 + 后续段落：断点落在行边界，后续内容跟着走', () => {
    const wrap = makeWrap(['乙'.repeat(60), '丙'.repeat(5)]);
    const { pages } = paginateWritingPaper(wrap, {
      contentWidth: 500,
      contentHeight: LINE_HEIGHT * 3
    });
    // 第一段 6 行刚好一页；第二段从第 2 页开始。
    expect(pages.length).toBe(2);
    expect(pages[0]!.join('')).toContain('乙');
    expect(pages[1]!.join('')).toContain('丙');
  });
});
