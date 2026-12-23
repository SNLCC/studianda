import { describe, expect, it } from 'vitest';
import {
  citationHintNeedles,
  isWholePageExcerptQuote,
  normalizeForCitationMatch,
  planCitationNeedles
} from '../src/citation-page-locate.js';

// 明确占位 tokens，不含任何自然语言句子或文献样文。
const PAGE_LINES = [
  { text: 'TESTPAGE01 TOKENAA TOKENAA TOKENAA TOKENAA TOKENAA TOKENAA TOKENAA TOKENAA TOKENAA TOKENAA', bbox: [0.08, 0.16, 0.9, 0.2] },
  { text: 'TESTPAGE02 TOKENBB TOKENBB TOKENBB TOKENBB TOKENBB TOKENBB TOKENBB TOKENBB TOKENBB TOKENBB', bbox: [0.08, 0.24, 0.9, 0.28] },
  { text: 'TESTPAGE03 TOKENCC TOKENCC TOKENCC TOKENCC TOKENCC TOKENCC TOKENCC TOKENCC TOKENCC TOKENCC', bbox: [0.08, 0.29, 0.9, 0.33] },
  { text: 'TESTPAGE04 TOKENDD TOKENDD TOKENDD TOKENDD TOKENDD TOKENDD TOKENDD TOKENDD TOKENDD TOKENDD', bbox: [0.08, 0.62, 0.9, 0.66] },
  { text: 'TESTPAGE05 TOKENEE TOKENEE TOKENEE TOKENEE TOKENEE TOKENEE TOKENEE TOKENEE TOKENEE TOKENEE', bbox: [0.08, 0.67, 0.9, 0.71] }
];

// 与 collectCitations 从 library.pages 页对象生成 quote 的方式一致：折叠空白后取前 160 字。
const WHOLE_PAGE_QUOTE = PAGE_LINES.map((line) => line.text).join(' ').slice(0, 160);

describe('citation page location planning', () => {
  it('整页对象的页首摘录不被当成具体引文参与精确高亮', () => {
    const hint = 'TESTHINT QUERY01 TOKENAA TOKENBB TOKENCC TOKENDD TOKENEE';
    expect(WHOLE_PAGE_QUOTE).toHaveLength(160);
    const plan = planCitationNeedles({
      quote: WHOLE_PAGE_QUOTE,
      hint,
      wholePage: true,
      pageLines: PAGE_LINES
    });
    expect(plan.pageExcerpt).toBe(true);
    expect(plan.hintNeedles.length).toBeGreaterThan(0);
    expect(plan.allNeedles).toEqual(plan.hintNeedles);
    expect(plan.allNeedles.some((needle) => needle === WHOLE_PAGE_QUOTE)).toBe(false);
    expect(plan.crossNeedle).toBe(plan.hintNeedles[0]);
  });

  it('旧历史消息里没有 wholePage 标记时仍能识别页首 160 字摘录', () => {
    expect(isWholePageExcerptQuote(WHOLE_PAGE_QUOTE, PAGE_LINES)).toBe(true);
    const plan = planCitationNeedles({
      quote: WHOLE_PAGE_QUOTE,
      hint: 'TESTHINT SPECIFIC NEEDLE',
      pageLines: PAGE_LINES
    });
    expect(plan.pageExcerpt).toBe(true);
    expect(plan.allNeedles).not.toContain(WHOLE_PAGE_QUOTE);
    expect(plan.allNeedles).toContain('TESTHINT SPECIFIC NEEDLE');
  });

  it('真正具体的原文引文仍保留 quote 精确高亮与跨页找回', () => {
    const specific = 'TESTSPECIFICQUOTE01';
    expect(isWholePageExcerptQuote(specific, PAGE_LINES)).toBe(false);
    const plan = planCitationNeedles({
      quote: specific,
      hint: 'TESTHINT SPECIFIC QUOTE',
      pageLines: PAGE_LINES
    });
    expect(plan.pageExcerpt).toBe(false);
    expect(plan.allNeedles).toContain(specific);
    expect(plan.crossNeedle).toBe(specific);
  });

  it('只缩短引文中的标点/空白差异，不误伤逐字定位', () => {
    expect(normalizeForCitationMatch('「TESTTOKEN——ALPHABETA」')).toBe('testtokenalphabeta');
    expect(citationHintNeedles('')).toEqual([]);
    expect(citationHintNeedles('SHORT')).toEqual([]);
  });
});
