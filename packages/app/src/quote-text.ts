/**
 * 批注原文（quote）的空白与段落整理。
 *
 * 来源有两类：
 * - 数字版 PDF 的文本层选区：DOM 选区会把多行拼成一串，行与行之间可能带空格；
 * - 扫描页框选区域的 OCR：逐行识别结果由 reflowLines 合并成段，用空行分段。
 *
 * 目标：中文之间不保留「为了分行而塞进去」的空格，英文单词之间保留空格；
 * 段落结构用空行保留下来（展示端用 white-space: pre-wrap 还原），方便阅读与复制。
 */

/**
 * 中文语境下的「字」：汉字、CJK 标点、全角字符，以及中文排版常用的弯引号/省略号/间隔号。
 * 这些字符之间换行造成的空格都不是内容。
 */
const CJK_CLASS =
  '[\\u00b7\\u2010-\\u201f\\u2026\\u2e80-\\u9fff\\uf900-\\ufaff\\u3000-\\u303f\\uff00-\\uffef]';
const CJK_PUNCT_CLASS =
  '[\\u3000-\\u303f\\u2010-\\u201f\\u2026\\u00b7\\uff01-\\uff0f\\uff1a-\\uff20\\uff3b-\\uff40\\uff5b-\\uff65]';
const CJK_OPENING_CLASS =
  '[\\u2018\\u201c\\u3008\\u300a\\u300c\\u300e\\u3010\\u3014\\u3016\\uff08\\uff3b\\uff5b]';
const CJK_ONLY = new RegExp(`^${CJK_CLASS}$`, 'u');

function isCjk(char: string | undefined): boolean {
  return Boolean(char && CJK_ONLY.test(char));
}

/** 行内空白规范：全角/中文相邻的空格去掉，其余压缩为一个半角空格。 */
function normalizeLine(line: string): string {
  let text = line
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b\u200c\u200d\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  // 两个中文/全角字符之间的空格是排版换行造成的，不是内容。
  const betweenCjk = new RegExp(`(?<=${CJK_CLASS})\\s+(?=${CJK_CLASS})`, 'gu');
  let next = text.replace(betweenCjk, '');
  // 连续替换一次可能因为前后字符变化漏掉，循环到稳定（通常 1 次）。
  for (let guard = 0; guard < 4 && next !== text; guard += 1) {
    text = next;
    next = text.replace(betweenCjk, '');
  }
  // 中文标点前不留空格（含英文右括号后接全角逗号的情况）；开引号/开括号后同理。
  next = text
    .replace(new RegExp(`\\s+(?=${CJK_PUNCT_CLASS})`, 'gu'), '')
    .replace(new RegExp(`(?<=${CJK_OPENING_CLASS})\\s+`, 'gu'), '');
  return next;
}

function needsSpaceBetween(left: string, right: string): boolean {
  const tail = left[left.length - 1] ?? '';
  const head = right[0] ?? '';
  if (!tail || !head) return false;
  if (isCjk(tail) || isCjk(head)) return false;
  if (/[A-Za-z0-9]/.test(tail) && /[A-Za-z0-9]/.test(head)) return true;
  // 英文句末标点后接英文单词：保留一个空格；接中文则不保留。
  return /[.,;:!?%)\]]/.test(tail) && /[A-Za-z0-9]/.test(head);
}

/** 合并同一段内的硬换行：中文直接相接，英文按单词边界补空格。 */
function joinLines(left: string, right: string): string {
  if (!left) return right;
  if (!right) return left;
  if (left.endsWith('-') && /[a-z]/.test(right[0] ?? '')) {
    return `${left.slice(0, -1)}${right}`;
  }
  return needsSpaceBetween(left, right) ? `${left} ${right}` : `${left}${right}`;
}

export function normalizeQuoteText(input: string): string {
  const text = String(input ?? '').replace(/\r\n?/g, '\n');
  if (!text.trim()) return '';
  const paragraphs: string[] = [];
  let buffer = '';
  const flush = (): void => {
    if (buffer) paragraphs.push(buffer);
    buffer = '';
  };
  for (const raw of text.split('\n')) {
    const line = normalizeLine(raw);
    if (!line) {
      flush();
      continue;
    }
    buffer = joinLines(buffer, line);
  }
  flush();
  return paragraphs.join('\n\n');
}
