/**
 * 阅读范围分类与对称策略（纯函数）。
 *
 * 分类只是「建议起点」，不是硬门禁：不改变工具权限、不限制工具调用，
 * 只决定随提示词附带的策略文案。调用方在 auto 分类结果可用时优先用模型给
 * 出的 contextScope；显式模式、无结果、非法值或失败时用这里的规则兜底。
 */

export type ContextScope = 'page' | 'document' | 'cross';

export function isContextScope(value: unknown): value is ContextScope {
  return value === 'page' || value === 'document' || value === 'cross';
}

/** 显式给了合法的模型分类就用它，否则按问题规则兜底（默认 document）。 */
export function resolveContextScope(decisionScope: unknown, question: string): ContextScope {
  return isContextScope(decisionScope) ? decisionScope : classifyContextScope(question);
}

const CROSS_SCOPE =
  /(跨篇|跨文献|跨页|比较|对比|综述|这几篇|这些(?:文献|论文|文章|研究)|多篇|各篇|不同(?:的)?(?:文献|论文|文章|研究)|分别(?:介绍|总结|比较|说明|讨论)|compare|comparison|across\s+(?:papers|documents)|literature\s+review)/i;

const PAGE_SCOPE =
  /(这页|这一页|本页|当前页|当前这一页|该页|此页|这(?:一)?段|本段|该段|这(?:一)?节|本(?:一)?节|上图|下图|上表|下表|图中|表中|这段文字|这句话|这里|此处|this\s+page|this\s+paragraph|above\s+(?:figure|table)|below\s+(?:figure|table))/i;

const DOCUMENT_SCOPE =
  /(全文|整篇|全篇|整本|通篇|这篇|本文|该文|这篇文章|这篇论文|这篇文献|方法|方法学|研究设计|找证据|证据|论证|结论|主要发现|结果|样本|数据|局限|贡献|whole\s+(?:paper|document)|full\s+text)/i;

/**
 * 规则兜底的范围分类。
 * - 显式跨篇/比较/综述信号优先（cross）；
 * - 页内指示（这页/本页/当前页/这段/上图/下表等）次之（page）；
 * - 全文/方法/找证据/论证等与默认归为 document。
 */
export function classifyContextScope(question: string): ContextScope {
  const text = String(question ?? '');
  if (CROSS_SCOPE.test(text)) return 'cross';
  if (PAGE_SCOPE.test(text)) return 'page';
  if (DOCUMENT_SCOPE.test(text)) return 'document';
  return 'document';
}

const SCOPE_LABEL: Record<ContextScope, string> = {
  page: '页内 / 当前页',
  document: '全文 / 单篇',
  cross: '跨篇 / 比较'
};

/**
 * 对称阅读范围策略：页内问题从当前页/上下文起步，全文/跨篇问题可主动检索/读多页，
 * 两者都无需额外许可；都要求按需读取、说明依据范围，并明确分类只是建议起点。
 */
export function buildReadingScopePolicy(
  scope: ContextScope,
  context?: { page?: number; name?: string }
): string {
  const page =
    typeof context?.page === 'number' && Number.isFinite(context.page) && context.page >= 1
      ? Math.floor(context.page)
      : 0;
  const pageLabel = page > 0 ? `第 ${page} 页` : '当前页';
  const start =
    scope === 'page'
      ? `- 建议起点（页内）：先使用已给的阅读上下文或读取${pageLabel}及其上下文；需要时也可主动检索或读多页，无需额外许可。`
      : scope === 'cross'
        ? '- 建议起点（跨篇/比较）：可主动检索并读取多篇文献的相关页，无需额外许可；不要只读一篇或一页就下跨篇结论。'
        : '- 建议起点（全文）：可主动检索或读取多页，无需额外许可；不要只读一页就下全文结论。';
  return [
    `【阅读范围建议：${SCOPE_LABEL[scope]}】`,
    start,
    '- 双向约束：不要只读一页就下全文结论，也不要只读一篇就下跨篇结论；同时不为引用把整篇读完，按需读取相关页即可。',
    '- 回答时说明依据范围（当前页 / 第 A–B 页 / 全文检索等）；分类只是建议起点，不硬锁工具，可按需要升级或降级。'
  ].join('\n');
}
