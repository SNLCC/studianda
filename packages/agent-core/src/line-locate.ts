/**
 * 引文 → 行号区间（纯函数，Phase 5.2 行元数据）。
 *
 * 工具结果里带 quote/snippet 的片段需要 lineStart/lineEnd 供：
 * - 前端引用上标/行级定位；
 * - 评测里的 lineHitRate；
 * - 模型判断引用是否精确到行。
 */

export interface LineRange {
  /** 1-based，闭区间。 */
  lineStart: number;
  lineEnd: number;
  lineCount: number;
}

function normalize(value: string): string {
  return String(value ?? '').replace(/\s+/g, '').toLowerCase();
}

/**
 * 在页面行数组里定位 quote 覆盖的行区间。
 * 先找单行完整包含；找不到时按连续行窗口拼接后再匹配；仍找不到返回 null。
 */
export function locateLineRange(lines: string[], quote: string): LineRange | null {
  const normalizedQuote = normalize(quote);
  if (!normalizedQuote || lines.length === 0) return null;
  const normalizedLines = lines.map((line) => normalize(line));

  for (let index = 0; index < normalizedLines.length; index += 1) {
    if (normalizedLines[index]!.includes(normalizedQuote)) {
      return { lineStart: index + 1, lineEnd: index + 1, lineCount: 1 };
    }
  }

  let best: LineRange | null = null;
  for (let start = 0; start < normalizedLines.length; start += 1) {
    let joined = '';
    for (let end = start; end < normalizedLines.length; end += 1) {
      joined += normalizedLines[end]!;
      if (joined.includes(normalizedQuote)) {
        const range = { lineStart: start + 1, lineEnd: end + 1, lineCount: end - start + 1 };
        if (!best || range.lineCount < best.lineCount) best = range;
        break;
      }
      if (joined.length > normalizedQuote.length * 2 + 40) break;
    }
    if (best?.lineCount === 2) break;
  }
  return best;
}
