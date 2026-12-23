import { describe, expect, it } from 'vitest';
import { buildReadingContextLine } from '../src/reading-context-prefix.js';

const base = { documentId: 'doc-1', name: '样例文献', page: 12, quote: '' };

describe('buildReadingContextLine', () => {
  it('写入 documentId、页码与章节标题', () => {
    const line = buildReadingContextLine(
      { ...base, sectionTitle: '第 3 章 方法' },
      { includeQuote: true }
    );
    expect(line).toContain('documentId: doc-1');
    expect(line).toContain('第 12 页（第 3 章 方法）');
    // 没有选文时不出现「选中文本」。
    expect(line).not.toContain('选中文本');
    // 不再写无条件的「可能需要查阅全文」；范围策略由 reading-range 按分类对称给出。
    expect(line).not.toContain('问题可能需要查阅全文');
    expect(line.endsWith('。')).toBe(true);
  });

  it('章节取不到时省略括号，不猜', () => {
    const line = buildReadingContextLine(base, { includeQuote: true });
    expect(line).toContain('第 12 页');
    expect(line).not.toContain('（）');
    expect(line).not.toContain('documentId: doc-1）第 12 页（');
  });

  it('includeQuote 为 true 且有待选文时带上原文', () => {
    const line = buildReadingContextLine(
      { ...base, quote: '示例文本说明了中介作用' },
      { includeQuote: true }
    );
    expect(line).toContain('选中文本：「示例文本说明了中介作用」');
  });

  it('includeQuote 为 false 时不带选文（界面关掉选文开关）', () => {
    const line = buildReadingContextLine(
      { ...base, quote: '示例文本说明了中介作用' },
      { includeQuote: false }
    );
    expect(line).not.toContain('选中文本');
  });
});
