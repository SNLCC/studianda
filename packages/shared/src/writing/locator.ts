/**
 * 本次引用页码（CSL locator）规范化为纯文本：支持单页、连续页码范围和不连续多页。
 *
 * 例：
 * - `45-46` → `45-46`
 * - `12，15–18` → `12, 15-18`
 * - `12、15, 20～22` → `12, 15, 20-22`
 *
 * 只做分隔符/横线统一与空白整理，不改写页码内容或非页码定位（如「第 3 章」）。
 */
export function normalizePageLocator(raw: string): string {
  if (typeof raw !== 'string') return '';
  const normalized = raw.normalize('NFKC').trim();
  if (!normalized) return '';
  const unified = normalized
    .replace(/[，、；;,]/g, ',')
    // 各类连字符/短横线/波浪线（含全角、英文 en/em dash、日文波浪线等）统一为半角连字符。
    .replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D\u301C\u3030\uFF5E~～]/g, '-')
    // 数字之间的中文「至/到」也视为连续范围（如 12至15 → 12-15）。
    .replace(/(\d)\s*[至到]\s*(?=\d)/g, '$1-')
    .replace(/\s*-\s*/g, '-');
  const parts = unified
    .split(',')
    .map((part) => part.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
  return parts.join(', ');
}
