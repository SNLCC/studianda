/**
 * 阅读伙伴每轮提示词里的「当前阅读位置」前缀。
 *
 * 为什么单独抽出来：
 * - 以前前缀只有「文献标题 + 页码 + 选文」，没有 `documentId`，模型首轮可能先
 *   `library.list` / `search` 去猜是哪篇文献，多一次工具往返；
 * - 也没有章节标题，问「第 3 章的方法」时模型只能自己翻页定位。
 *
 * 现在把 `documentId` 写进前缀，章节标题可用时一并给出（拿不到就省略，不猜）。
 * 不再写「问题可能需要查阅全文，不只限于当前页」：范围策略由 reading-range.ts
 * 按页内/全文/跨篇对称给出，前缀只负责定位信息。
 * 抽成纯函数便于单测，也避免这段措辞散落在发送流程里。
 */
export interface ReadingContext {
  documentId: string;
  name: string;
  /** 当前阅读页（1 起）。 */
  page: number;
  /** 用户选中的原文；空串表示没有选文。 */
  quote: string;
  /** 当前页所属章节标题；取不到时省略。 */
  sectionTitle?: string;
}

export interface ReadingContextLineOptions {
  /** 是否把选文写进提示词（界面上关掉「选文」开关时为 false）。 */
  includeQuote: boolean;
}

export function buildReadingContextLine(
  context: ReadingContext,
  options: ReadingContextLineOptions
): string {
  const sectionTitle = (context.sectionTitle ?? '').trim();
  const location = `，当前阅读位置第 ${context.page} 页${
    sectionTitle ? `（${sectionTitle}）` : ''
  }`;
  const quote =
    options.includeQuote && context.quote ? `，选中文本：「${context.quote}」` : '';
  return `当前阅读文献《${context.name}》（documentId: ${context.documentId}）${location}${quote}。`;
}
