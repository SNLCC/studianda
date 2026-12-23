/**
 * 点击文献引用时的候选匹配文本。
 *
 * 工具结果里有两类文献引用：
 * - 行级/检索命中：quote 就是所引原文，可以直接在页内逐字查找；
 * - library.pages 的整页对象：anchor 绑定的是整页，前端只拿到正文开头 160 字作为
 *   quote。这 160 字只是摘录起点，不是回答所依据的具体句子。
 *
 * 第二类如果直接拿 quote 做精确匹配，就会稳定高亮页首几行。这里把它标出来，
 * 让点击定位只用回答里引用标记前的实际论述去页内找行，而不是把页首当引文。
 */
export interface CitationPageLine {
  text: string;
  bbox: number[];
}

/** 与阅读器引用定位共用的宽松匹配：忽略空白、标点、引号与英文大小写。 */
export function normalizeForCitationMatch(value: string): string {
  return String(value ?? '')
    .replace(/\s+/g, '')
    .replace(/[“”"'‘’「」『』（）()《》〈〉，。、；：！？,.;:!?—–\-·…~～]/g, '')
    .toLowerCase();
}

function addNeedle(needles: string[], raw: string): void {
  const value = String(raw ?? '')
    .replace(/[「」『』“”‘’"'\x60]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[，,。；;：:、\s]+|[，,。；;：:、\s]+$/g, '');
  if (value.length >= 6 && !needles.includes(value)) needles.push(value);
}

/** 从引用标记前的回答正文提取由近到远的检索句/分句。 */
export function citationHintNeedles(hint: string | undefined): string[] {
  const needles: string[] = [];
  const hintText = String(hint ?? '').trim();
  if (!hintText) return needles;
  addNeedle(needles, hintText.slice(-120));
  const sentences = hintText
    .split(/[。！？；!?;]/u)
    .map((part) => part.trim())
    .filter(Boolean);
  for (const sentence of sentences.reverse()) addNeedle(needles, sentence);
  const clauses = hintText
    .split(/[，,：:、]/u)
    .map((part) => part.trim())
    .filter((part) => part.length >= 8);
  for (const clause of clauses.reverse()) addNeedle(needles, clause);
  addNeedle(needles, hintText.slice(0, 120));
  return needles;
}

/**
 * 旧会话里的引用没有 wholePage 标记：如果 quote 恰好是页首 160 字（或等于整页正文），
 * 且页面不止一行，按整页摘录处理，避免历史消息继续高亮页首。
 */
export function isWholePageExcerptQuote(
  quote: string,
  pageLines: CitationPageLine[]
): boolean {
  if (pageLines.length < 2) return false;
  const raw = String(quote ?? '').replace(/\s+/g, ' ').trim();
  const normalizedQuote = normalizeForCitationMatch(raw);
  if (normalizedQuote.length < 60) return false;
  const normalizedPage = pageLines
    .map((line) => normalizeForCitationMatch(line.text))
    .join('');
  if (!normalizedPage.startsWith(normalizedQuote)) return false;
  // 页对象引用由 collectCitations 对折叠空白后的整页文字 slice(0, 160) 生成；
  // 短页的整页文字则会与 quote 完全相等。两种都不应被当成具体摘录。
  return raw.length >= 150 || normalizedQuote.length >= normalizedPage.length;
}

export interface CitationNeedlePlan {
  /** 只来自回答正文、按就近顺序排列的句子/分句。 */
  hintNeedles: string[];
  /** 交给服务端定位的候选；整页摘录不包含页首 quote。 */
  allNeedles: string[];
  /** 这条引用是否绑定整页（新数据显式标记，旧数据按页首摘录形状识别）。 */
  pageExcerpt: boolean;
  /** 精确匹配全部落空后是否允许跨页找回；整页摘录不用 quote 跨页猜。 */
  crossNeedle: string;
}

export function planCitationNeedles(input: {
  quote: string;
  hint?: string;
  wholePage?: boolean;
  pageLines: CitationPageLine[];
}): CitationNeedlePlan {
  const hintNeedles = citationHintNeedles(input.hint);
  const needles = [...hintNeedles];
  const pageExcerpt =
    input.wholePage === true ||
    isWholePageExcerptQuote(input.quote, input.pageLines);
  if (!pageExcerpt) addNeedle(needles, input.quote);
  return {
    hintNeedles,
    allNeedles: needles,
    pageExcerpt,
    crossNeedle: pageExcerpt ? (needles[0] ?? '') : (String(input.quote ?? '').trim() || needles[0] || '')
  };
}
