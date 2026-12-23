import { describe, expect, it } from 'vitest';
import { fuzzyQuoteLines } from '../src/citation.js';
import type { LayoutPage } from '../src/pdf-layout.js';

/**
 * 整页 OCR 锚点的占位 tokens 单测（不含自然语言叙述或文献样文）。
 * 目标：模糊定位选中与查询 token 最接近的页内行，而不是页首行。
 */
const OCR_PAGE: LayoutPage = {
  page: 280,
  width: 1,
  height: 1,
  lines: [
    { text: 'TESTLINE01 AAAAAA BBBBBB CCCCCC DDDDDD EEEEEE FFFFFF', bbox: [0.08, 0.16, 0.9, 0.2] },
    { text: 'TESTLINE02 GGGGGG HHHHHH IIIIII JJJJJJ KKKKKK LLLLLL', bbox: [0.08, 0.24, 0.9, 0.28] },
    { text: 'TESTLINE03 MMMMMM NNNNNN OOOOOO PPPPPP QQQQQQ RRRRRR', bbox: [0.08, 0.29, 0.9, 0.33] },
    { text: 'TESTLINE04 SSSSSS TTTTTT UUUUUU VVVVVV WWWWWW XXXXXX', bbox: [0.08, 0.62, 0.9, 0.66] },
    { text: 'TESTLINE05 YYYYYY ZZZZZZ A1B2C3 D4E5F6 G7H8I9 J1K2L3', bbox: [0.08, 0.67, 0.9, 0.71] }
  ]
};

describe('整页 OCR 锚点的转述定位', () => {
  it('回答在概括页内后段时，模糊定位选中那一行而不是页首行', () => {
    const located = fuzzyQuoteLines(
      OCR_PAGE,
      'TESTLINE04 SSSSSS TTTTTT UUUUUU VVVVVV WWWWWW XXXXXX',
      []
    );
    expect(located).toHaveLength(1);
    expect(located[0]?.text).toContain('SSSSSS');
    expect(located[0]?.bbox[1]).toBeGreaterThan(0.6);
  });

  it('回答在概括页内前段时仍定位到对应行，而不是一律回退页首', () => {
    const located = fuzzyQuoteLines(
      OCR_PAGE,
      'TESTLINE03 MMMMMM NNNNNN OOOOOO PPPPPP QQQQQQ RRRRRR',
      []
    );
    expect(located).toHaveLength(1);
    expect(located[0]?.text).toContain('MMMMMM');
    expect(located[0]?.bbox[1]).toBeGreaterThan(0.25);
    expect(located[0]?.bbox[1]).toBeLessThan(0.35);
  });
});
