import { describe, expect, it } from 'vitest';
import { lineSpanPaddingRights, type TextLayerSpanGeometry } from '../src/text-layer-tiling.js';

/** 构造一行的几何输入。 */
function line(items: Array<[left: number, advance: number, fontHeight?: number]>): TextLayerSpanGeometry[] {
  return items.map(([left, advance, fontHeight]) => ({
    left,
    advance,
    fontHeight: fontHeight ?? 7.2,
    scale: 1
  }));
}

describe('lineSpanPaddingRights', () => {
  it('空行返回空数组', () => {
    expect(lineSpanPaddingRights([])).toEqual([]);
  });

  it('项与项恰好衔接时不补 padding', () => {
    // 相邻项首尾相接的连续行：不产生额外 padding。
    expect(lineSpanPaddingRights(line([[50, 9], [59, 9], [68, 9]]))).toEqual([0, 0, 0]);
  });

  it('行内空隙补齐到下一项的 left（扫描版 OCR 的窄空格/标点场景）', () => {
    // 模拟扫描版 OCR 的几何：字词项到 309.6，空格项宽 1.57，标点项从 312.24 开始。
    const pads = lineSpanPaddingRights(line([[74.88, 234.72], [309.6, 1.57], [312.24, 1.68]]));
    expect(pads[0]).toBe(0);
    // 空格项：309.6+1.57=311.17 → 补到 312.24。
    expect(pads[1]).toBeCloseTo(1.07, 5);
    // 行尾标点是窄项：补出一个全角字宽（1.25 × 7.2 = 9）。
    expect(pads[2]).toBeCloseTo(312.24 + 9 - (312.24 + 1.68), 5);
  });

  it('句号与下一句之间的死区整段补齐', () => {
    // 句末：字词项(→98.89) → 窄空格(0.63) → 句号(100.56→103.2) → 空格(103.2→103.84) → 下一句(108.96)。
    const pads = lineSpanPaddingRights(line([[54.97, 43.92], [98.89, 0.63], [100.56, 2.64], [103.2, 0.64], [108.96, 205.44]]));
    expect(pads[0]).toBe(0);
    expect(pads[1]).toBeCloseTo(100.56 - 99.52, 5);
    expect(pads[2]).toBeCloseTo(103.2 - 103.2, 5);
    expect(pads[3]).toBeCloseTo(108.96 - 103.84, 5);
    // 末项是正常字词（advance ≫ fontHeight）：不补行尾余量。
    expect(pads[4]).toBe(0);
  });

  it('行尾窄标点按字号补齐，正常字词不补', () => {
    const pads = lineSpanPaddingRights(line([[100, 2.4], [103, 8.9]]));
    expect(pads[0]).toBeCloseTo(103 - 102.4, 5);
    expect(pads[1]).toBe(0);
    const narrowEnd = lineSpanPaddingRights(line([[100, 8.9], [109, 2.4]]));
    expect(narrowEnd[0]).toBeCloseTo(109 - 108.9, 5);
    // 行尾窄项：补到 109 + 1.25×7.2 = 118，即 118 - (109+2.4) = 6.6。
    expect(narrowEnd[1]).toBeCloseTo(1.25 * 7.2 - 2.4, 5);
  });

  it('相邻项重叠时不缩小覆盖（gap 为负不产生负 padding）', () => {
    const pads = lineSpanPaddingRights(line([[50, 12], [58, 9]]));
    expect(pads[0]).toBe(0);
    expect(pads[1]).toBe(0);
  });

  it('只补不缩：padding 永远非负', () => {
    const pads = lineSpanPaddingRights(line([[50, 9], [40, 9]])); // 乱序输入
    expect(pads.every((pad) => pad >= 0)).toBe(true);
  });

  it('scaleX 场景按 scale 换算由调用方负责：函数只返回布局单位', () => {
    const spans: TextLayerSpanGeometry[] = [
      { left: 50, advance: 20, fontHeight: 7.2, scale: 0.5 },
      { left: 80, advance: 20, fontHeight: 7.2, scale: 2 }
    ];
    const pads = lineSpanPaddingRights(spans);
    // 50+20=70 → 补到 80：布局单位 10（样式值 10/0.5=20px 由调用方换算）。
    expect(pads[0]).toBeCloseTo(10, 5);
    expect(pads[1]).toBe(0);
  });
});
