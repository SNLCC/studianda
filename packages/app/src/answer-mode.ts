/**
 * 回答模式（Phase 5.1）：auto / only-source / source-first / open。
 *
 * - 规则只做信号与兜底，auto 的判定以模型为主（由宿主适配器调用 Core 的分类路由）。
 * - 模式指令随用户消息发给 agent；auto 判定结果通过隐藏注释返回，前端剥离后展示。
 */

import { isContextScope, type ContextScope } from './reading-range.js';

export type AnswerMode = 'auto' | 'only-source' | 'source-first' | 'open';
export type ResolvedAnswerMode = Exclude<AnswerMode, 'auto'>;

export const ANSWER_MODE_OPTIONS: Array<{ value: AnswerMode; label: string; hint: string }> = [
  { value: 'auto', label: '自动', hint: '按问题自动选择，显示判定结果' },
  { value: 'only-source', label: '仅文献', hint: '只依据文献回答，补充内容会被拒绝' },
  { value: 'source-first', label: '文献优先', hint: '以文献为主，推断/补充必须单列' },
  { value: 'open', label: '开放讨论', hint: '允许文献外补充与建议，引用仍按类型标注' }
];

export function answerModeLabel(mode: AnswerMode): string {
  return ANSWER_MODE_OPTIONS.find((item) => item.value === mode)?.label ?? '自动';
}

export function isAnswerMode(value: unknown): value is AnswerMode {
  return value === 'auto' || value === 'only-source' || value === 'source-first' || value === 'open';
}

export function isResolvedAnswerMode(value: unknown): value is ResolvedAnswerMode {
  return value === 'only-source' || value === 'source-first' || value === 'open';
}

export interface AnswerModeSignals {
  hasDocumentContext: boolean;
  hasProjectContext: boolean;
  pointsToLiterature: boolean;
  asksExternal: boolean;
  asksAdvice: boolean;
  explicitOnlySource: boolean;
  explicitOpen: boolean;
}

const POINTS_TO_LITERATURE =
  /(这篇|本文|该文|文献|论文|原文|第\s*\d+\s*页|图\s*\d+|表\s*\d+|引用|出处|证据|检索|查找|对比|综述|这几篇|这些论文|pdf|paper|文献库)/i;
const ASKS_EXTERNAL =
  /(文献外|论文外|文献(里|中)?没有|没有提到|补充|常识|之外|额外|通用|一般知识|背景知识|拓展|延伸)/;
const ASKS_ADVICE =
  /(建议|推荐|怎么看|你认为|你的(判断|看法)|方案|怎么|如何|怎样|选哪个|写作|润色|提纲|评价|下一步|安排)/;
const EXPLICIT_ONLY = /(只(能|允许)?(用|依据|根据|引用)文献|只引用|仅文献|不要编|必须有出处|全部要有引用)/;
const EXPLICIT_OPEN = /(文献外|论文外|没有的也|也可以不引用|允许补充|按你的判断|按你的想法)/;

export function inferAnswerModeSignals(
  question: string,
  context: { document?: boolean; project?: boolean } = {}
): AnswerModeSignals {
  const text = question ?? '';
  return {
    hasDocumentContext: Boolean(context.document),
    hasProjectContext: Boolean(context.project),
    pointsToLiterature: POINTS_TO_LITERATURE.test(text),
    asksExternal: ASKS_EXTERNAL.test(text),
    asksAdvice: ASKS_ADVICE.test(text),
    explicitOnlySource: EXPLICIT_ONLY.test(text),
    explicitOpen: EXPLICIT_OPEN.test(text)
  };
}

/** 规则兜底：只在模型判定不可用时使用，不主动放宽引用义务。 */
export function decideAnswerModeByRules(signals: AnswerModeSignals): ResolvedAnswerMode {
  if (signals.explicitOnlySource) return 'only-source';
  if (signals.explicitOpen) return 'open';
  if (signals.asksAdvice && !signals.pointsToLiterature) return 'open';
  if (signals.pointsToLiterature || signals.hasDocumentContext || signals.hasProjectContext) return 'source-first';
  if (signals.asksExternal) return 'open';
  return 'source-first';
}

/**
 * 解析模型返回的 JSON（允许包裹代码块或多余文字）。
 * contextScope 可选：仅接受 page/document/cross，非法值丢弃，不影响 mode/reason 解析。
 */
export function parseAnswerModeDecision(raw: unknown): { mode: ResolvedAnswerMode; reason: string; contextScope?: ContextScope } | null {
  if (typeof raw !== 'string') return null;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1)) as { mode?: unknown; reason?: unknown; contextScope?: unknown };
    if (!isResolvedAnswerMode(parsed.mode)) return null;
    const reason = typeof parsed.reason === 'string' ? parsed.reason.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
    const contextScope = isContextScope(parsed.contextScope) ? parsed.contextScope : undefined;
    return { mode: parsed.mode, reason, ...(contextScope ? { contextScope } : {}) };
  } catch {
    return null;
  }
}

const MODE_MARKER = /<!--\s*studianda-mode\s*:\s*(only-source|source-first|open)\s*(?::([\s\S]*?))?\s*-->/;

/** 从回答里取出 auto 判定，并返回剥离标记后的正文。 */
export function extractAnswerModeMarker(text: string): {
  text: string;
  decision: { mode: ResolvedAnswerMode; reason: string } | null;
} {
  const match = MODE_MARKER.exec(text ?? '');
  if (!match) return { text: text ?? '', decision: null };
  const reason = (match[2] ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return {
    text: (text ?? '').replace(MODE_MARKER, '').replace(/^\s*\n/, '').trimStart(),
    decision: { mode: match[1] as ResolvedAnswerMode, reason }
  };
}

/** 流式显示用：去掉完整标记和尚未闭合的标记开头，避免把注释闪给用户。 */
export function stripAnswerModeMarker(text: string): string {
  const source = text ?? '';
  const withoutComplete = source.replace(/<!--\s*studianda-mode\s*:[\s\S]*?-->/g, '');
  const partial = withoutComplete.search(/<!--\s*studianda-mode\s*:/);
  return (partial >= 0 ? withoutComplete.slice(0, partial) : withoutComplete).trimStart();
}

function modeRules(mode: ResolvedAnswerMode): string {
  const header =
    mode === 'only-source' ? '仅依据文献'
      : mode === 'source-first' ? '文献优先'
        : '开放讨论';
  return [
    '【本轮回答模式：' + header + '】',
    '- 文献事实：每句后必须能追溯到原文。工具结果里带 anchorId 的片段，在该句末尾写 [[cite:<anchorId>]]；没有 anchorId 时不要输出这个标记，改用「第 N 页」标注；没有锚点不得写成文献结论。',
    '- 引用只在正文句末标注：不要用 Markdown 引用块（「>」开头的整段照抄）另起一段展示原文；需要原文时把关键短句用行内引号嵌进分析句，再紧跟 [[cite:<anchorId>]]。用户明确要求逐字对照时也只摘一句短原文，不整段罗列。',
    '- 综合/对比：至少引用一个来源，并标「综合」。',
    '- 推断：标「推断」；文献外补充/建议：单独成段并标「补充 · 非文献内容」或「建议」，不得混入文献结论。',
    mode === 'only-source' ? '- 本轮不得使用文献之外的信息；缺少依据时直接说明。' : '',
    mode === 'source-first' ? '- 文献外内容仅在确有必要时补充，并明确标识。' : '',
    mode === 'open' ? '- 以通用讨论为主时，文献只作为依据；引用仍按类型标注。' : '',
    '- 不要声称「已全面覆盖/穷尽」。'
  ].filter(Boolean).join('\n');
}

/** 追加到用户消息后的回答契约（agent 唯一的模式指令入口）。 */
export function buildAnswerModeInstruction(mode: AnswerMode, signals: AnswerModeSignals): string {
  if (mode === 'auto') {
    return [
      '【回答模式：自动】',
      '先判断用户意图，再按判定结果作答。回答第一行先输出一个隐藏标记（只占第一行，随后会被界面移除），标记之后必须继续输出正文回答，不要只输出标记：',
      '<!--studianda-mode:<only-source|source-first|open>:<不超过30字理由>-->',
      '判定信号：文献指向=' + (signals.pointsToLiterature ? '是' : '否') +
        '；要求文献外内容=' + (signals.asksExternal ? '是' : '否') +
        '；要求建议/写作=' + (signals.asksAdvice ? '是' : '否') +
        '；有文献上下文=' + (signals.hasDocumentContext ? '是' : '否') +
        '；有项目上下文=' + (signals.hasProjectContext ? '是' : '否') +
        '；用户显式只用文献=' + (signals.explicitOnlySource ? '是' : '否') +
        '；用户显式允许补充=' + (signals.explicitOpen ? '是' : '否'),
      modeRules('source-first')
    ].join('\n');
  }
  return modeRules(mode);
}

