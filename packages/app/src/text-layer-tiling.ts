/**
 * 文本层选区覆盖修补（行内 tiling）。
 *
 * 为什么需要：扫描版 PDF 的隐藏 OCR 文字层经常把全角标点（、。，等）与字间空格
 * 写成「宽度只有墨迹宽度的独立文本项」（例如全角顿号在版面上占一个汉字宽，
 * OCR 项的 width 却只有 1~3pt），项与项之间还留有 2~5pt 的几何空隙。文本层
 * span 若严格按 PDF 项几何摆放，这些空隙不属于任何 span：拖拽选区时会看到
 * 「选中不完全」的空档、落在空隙里的字符选不中，selection.toString() 还会
 * 丢掉这些标点。上一次修复（canvas 量宽 + 保留原始空格）解决的是 span 与
 * PDF 项本身的对齐；这里修的是 PDF 项之间的覆盖空洞。
 *
 * 做法：同一行内，把每个 span 的盒子的可选中范围沿文字方向补齐到下一个
 * span 的起点（不缩小、只加 padding，不影响透明文字的定位）；行尾项若是
 * 窄标点，再按字号补出一个全角字宽的余量。padding 只扩大命中/选区范围，
 * 不改变字符推进（scaleX 数学保持不变）。
 */

/** 一行内一个可见文本 span 的几何输入（布局坐标系，文字方向为 x 正向）。 */
export interface TextLayerSpanGeometry {
  /** span 视觉左缘（未旋转时的项起点）。 */
  left: number;
  /**
   * span 当前视觉宽度：有 scaleX 时等于 PDF 项步进宽度（scaleX 已把文字
   * 归一化到它），无变换时等于文字自然量宽。padding 换算要用它做基准。
   */
  advance: number;
  /** 项字号（布局 px）；行尾窄标点的补齐余量按它估算。 */
  fontHeight: number;
  /** 当前生效的 scaleX；1 表示没有缩放。padding 从布局单位换算到样式值要除以它。 */
  scale: number;
}

/** 行尾补齐目标宽度的字号系数：全角标点在版面上约占 1~1.25 个字号宽度。 */
const TRAILING_CELL_FACTOR = 1.25;

/** 小于该宽度的行尾项才按全角字宽补齐：正常字词的行尾项 advance ≥ fontHeight。 */
const TRAILING_NARROW_LIMIT = 1;

/**
 * 计算一行内每个 span 需要追加的 padding-right（布局单位）。
 *
 * - 非末项：补齐到下一项的 left（空隙为正才补，绝不缩小既有覆盖）。
 * - 末项：窄项（advance < fontHeight，多为标点）按字号补出一个全角字宽，
 *   覆盖扫描版上标点字符格的右半部分；正常字词不补。
 *
 * 返回数组与输入一一对应；排序只影响计算，不改输入顺序。
 */
export function lineSpanPaddingRights(spans: readonly TextLayerSpanGeometry[]): number[] {
  const pads = new Array<number>(spans.length).fill(0);
  if (spans.length === 0) return pads;
  const order = spans
    .map((span, index) => ({ index, left: span.left }))
    .sort((a, b) => a.left - b.left || a.index - b.index);
  for (let position = 0; position < order.length; position++) {
    const current = spans[order[position]!.index]!;
    if (position + 1 < order.length) {
      const next = spans[order[position + 1]!.index]!;
      const gap = next.left - (current.left + current.advance);
      pads[order[position]!.index] = Math.max(0, gap);
      continue;
    }
    // 行尾项：只有窄项才补全角字宽余量，避免把正常行尾推得离谱。
    if (current.advance >= current.fontHeight * TRAILING_NARROW_LIMIT) continue;
    const target = current.left + Math.max(current.advance, current.fontHeight * TRAILING_CELL_FACTOR);
    pads[order[position]!.index] = Math.max(0, target - (current.left + current.advance));
  }
  return pads;
}
