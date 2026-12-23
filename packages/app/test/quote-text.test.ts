import { describe, expect, it } from 'vitest';
import { normalizeQuoteText } from '../src/quote-text.js';

describe('normalizeQuoteText', () => {
  it('removes spaces inserted between Chinese characters by line wrapping', () => {
    expect(normalizeQuoteText('合成 样例 展示 断行\n并为 测试 用例 的一部分。')).toBe(
      '合成样例展示断行并为测试用例的一部分。'
    );
    expect(normalizeQuoteText('标点 ，\n也 要 紧 贴 前文 。')).toBe('标点，也要紧贴前文。');
  });

  it('keeps spaces between English words and joins hyphenated wraps', () => {
    expect(normalizeQuoteText('a long\nsentence split by scan')).toBe(
      'a long sentence split by scan'
    );
    expect(normalizeQuoteText('inter-\nnational cooperation')).toBe(
      'international cooperation'
    );
  });

  it('preserves paragraph structure with blank lines', () => {
    expect(normalizeQuoteText('第一段第一行\n第一段第二行。\n\n第二段。')).toBe(
      '第一段第一行第一段第二行。\n\n第二段。'
    );
  });

  it('collapses excessive blank lines and trims edge whitespace', () => {
    expect(normalizeQuoteText('\n\n第一段。\n\n\n\n第二段。\n\n')).toBe(
      '第一段。\n\n第二段。'
    );
  });

  it('keeps deliberate Latin spacing next to Chinese but drops the wrap space', () => {
    expect(normalizeQuoteText('标记为 “示例”\n(Example) ， 说明')).toBe(
      '标记为“示例”(Example)，说明'
    );
    expect(normalizeQuoteText('使用 Markdown 与内部引用')).toBe('使用 Markdown 与内部引用');
  });
});
