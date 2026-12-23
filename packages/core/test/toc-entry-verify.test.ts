import { describe, expect, it } from 'vitest';
import { correctEntryPage } from '../src/toc-pages.js';

/**
 * 目录页码逐条核对：全局 offset 在某一段之后可能失效（前置罗马页/正文/附录偏移不同），
 * 用标题在预测页附近回查实际页；找不到仍用预测页（后续标 needs_review）。
 */
const pages: Record<number, string> = {
  10: '一、导言\n正文',
  28: '别的内容',
  29: '仍然不是这一节',
  30: '三、制度化的价值系统\n正文',
  31: '正文'
};
const pageText = (page: number): string => pages[page] ?? '';

describe('correctEntryPage', () => {
  it('在预测页附近按标题回查，命中后修正页码', () => {
    expect(correctEntryPage('三、制度化的价值系统', 28, 100, pageText, new Set())).toEqual({
      page: 30,
      verified: true
    });
  });

  it('附近找不到时保留预测页，并标记未核实', () => {
    expect(correctEntryPage('完全不存在的标题', 28, 100, pageText, new Set())).toEqual({
      page: 28,
      verified: false
    });
  });

  it('跳过目录页本身，避免把目录标题当正文命中', () => {
    const result = correctEntryPage(
      '三、制度化的价值系统',
      28,
      100,
      (page) => (page === 28 ? '三、制度化的价值系统' : pageText(page)),
      new Set([28])
    );
    expect(result).toEqual({ page: 30, verified: true });
  });
});
