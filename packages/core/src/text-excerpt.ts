/**
 * 文本锚点小工具（从 retrieval.ts 迁出，供本地全文检索与导出复用）。
 *
 * 只做字符串处理：不读文件、不调模型、不依赖检索/模型模块。
 */

/** 纯页码/罗马数字行：没有词法锚点时不能拿它当摘要。 */
const PAGE_NUMBER_LINE = /^[-–—]?(?:\d{1,4}|[ivxlcdm]{1,7}|第?\d{1,4}页?)[-–—]?$/i;

/** 跳过开头的页边纯页码行，返回第一行有内容的文字；找不到时退回第一行。 */
export function firstMeaningfulLine(text: string): string {
  const lines = String(text ?? '').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (PAGE_NUMBER_LINE.test(trimmed.replace(/\s+/g, ''))) continue;
    return trimmed;
  }
  return (lines[0] ?? '').trim();
}

/** 命中摘要：从第一行有效内容开始截取（避免 OCR 页首页码被当成命中内容）。 */
export function meaningfulSnippet(text: string, limit = 240): string {
  const source = String(text ?? '');
  const first = firstMeaningfulLine(source);
  if (!first) return '';
  const at = source.indexOf(first);
  return source.slice(at < 0 ? 0 : at, (at < 0 ? 0 : at) + limit).trim();
}

/**
 * 命中词所在的整行摘录：
 * 先按原样大小写不敏感匹配；查询被换行/空格拆开时，去掉空白后再定位。
 * 没命中时退回首行，只做前缀截断，不编造上下文。
 */
export function matchedExcerpt(text: string, query: string, limit = 240): string {
  const source = text ?? '';
  const needle = (query ?? '').trim();
  let span: [number, number] | null = null;
  if (needle) {
    const lowerSource = source.toLowerCase();
    const index = lowerSource.indexOf(needle.toLowerCase());
    if (index >= 0) {
      span = [index, index + needle.length];
    } else {
      const squashed = needle.replace(/\s+/g, '');
      if (squashed) {
        const positions: number[] = [];
        for (let index = 0; index < source.length; index += 1) {
          if (!/\s/u.test(source[index]!)) positions.push(index);
        }
        const squashedSource = positions.map((position) => source[position]!.toLowerCase()).join('');
        const squashedIndex = squashedSource.indexOf(squashed.toLowerCase());
        if (squashedIndex >= 0) {
          const start = positions[squashedIndex]!;
          const end = positions[Math.min(squashedIndex + squashed.length, positions.length) - 1]! + 1;
          span = [start, end];
        }
      }
    }
  }
  if (span) {
    const [start, end] = span;
    const left = source.lastIndexOf('\n', start - 1);
    const right = source.indexOf('\n', end);
    const lineStart = left < 0 ? 0 : left + 1;
    const lineEnd = right < 0 ? source.length : right;
    const excerpt = source.slice(lineStart, lineEnd).trim();
    if (excerpt.length <= limit) return excerpt;
    const centre = Math.floor((start + end) / 2) - lineStart;
    const half = Math.floor(limit / 2);
    return source
      .slice(lineStart + Math.max(0, centre - half), lineStart + centre + half)
      .trim();
  }
  // 没有逐字命中时，不能把 OCR 页首页码当成“命中行”返回给界面。
  return firstMeaningfulLine(source).slice(0, limit);
}
