import { describe, expect, it } from 'vitest';
import { locateLineRange } from '../src/line-locate.js';

describe('locateLineRange', () => {
  const lines = ['标题', '示例合成数据：共 128 条测试记录，来自三处模拟来源。', '第二行内容', '跨行引文的第一段', '跨行引文的第二段'];

  it('locates a quote contained in one line', () => {
    expect(locateLineRange(lines, '来自三处模拟来源')).toEqual({ lineStart: 2, lineEnd: 2, lineCount: 1 });
  });

  it('locates a quote that spans consecutive lines', () => {
    expect(locateLineRange(lines, '跨行引文的第一段跨行引文的第二段')).toEqual({ lineStart: 4, lineEnd: 5, lineCount: 2 });
  });

  it('returns null when the quote is absent', () => {
    expect(locateLineRange(lines, '不存在的片段')).toBeNull();
    expect(locateLineRange([], '任意')).toBeNull();
  });
});
