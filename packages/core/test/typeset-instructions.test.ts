import { describe, expect, it } from 'vitest';
import { parseTypesetInstructions } from '../src/server/typeset-routes.js';

describe('parseTypesetInstructions', () => {
  it('parses margins, sizes, line spacing and indent from a Chinese 说明', () => {
    const text =
      '页边距：上2.5cm，下2.5cm，左3.0cm，右2.5cm。正文小四，1.5倍行距，首行缩进2字符。' +
      '一级标题三号，二级标题小三，三级标题四号。参考文献五号。';
    const { settings, hints } = parseTypesetInstructions(text);
    expect(settings.topMarginTw).toBe(Math.round(2.5 * 567));
    expect(settings.bottomMarginTw).toBe(Math.round(2.5 * 567));
    expect(settings.leftMarginTw).toBe(Math.round(3 * 567));
    expect(settings.rightMarginTw).toBe(Math.round(2.5 * 567));
    expect(settings.bodySizeHalfPts).toBe(24); // 小四 = 12pt
    expect(settings.bodyLineRule).toBe(1); // 1.5 倍
    expect(settings.bodyIndentChars).toBe(2);
    expect(settings.heading1HalfPts).toBe(32); // 三号 = 16pt
    expect(settings.heading2HalfPts).toBe(30); // 小三 = 15pt
    expect(settings.heading3HalfPts).toBe(28); // 四号 = 14pt
    expect(settings.bibliographyHalfPts).toBe(21); // 五号 = 10.5pt
    expect(hints.length).toBeGreaterThan(0);
  });

  it('supports 上下/左右 shorthands and mm units', () => {
    const { settings } = parseTypesetInstructions('页边距：上下25mm，左右30mm；正文12pt；两倍行距。');
    expect(settings.topMarginTw).toBe(Math.round(2.5 * 567));
    expect(settings.bottomMarginTw).toBe(Math.round(2.5 * 567));
    expect(settings.leftMarginTw).toBe(Math.round(3 * 567));
    expect(settings.rightMarginTw).toBe(Math.round(3 * 567));
    expect(settings.bodySizeHalfPts).toBe(24);
    expect(settings.bodyLineRule).toBe(2);
  });

  it('returns no fields when the document has no recognisable rules', () => {
    const result = parseTypesetInstructions('这是一段普通的说明文字，没有任何排版参数。');
    expect(result.settings).toEqual({});
    expect(result.hints).toEqual([]);
  });
});
