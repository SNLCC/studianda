import type { ApiClient } from '@studianda/api-client';
import type { ArgumentAdviceLookup } from '@studianda/shared';

/**
 * G6：写作助手实际展示论证建议卡时，把本轮审计信息写入当前稿件的 AI 使用账本。
 *
 * - 只在写作台持有明确稿件目标时调用；无稿件上下文（研究助手/阅读伙伴）不记；
 * - 每轮最终回答落盘时写入一次，结构化建议对象已去重（最多 3 条）；
 * - facts 仅保存契约版本、路线 id/版本、命中/未匹配计数、分层与声明口径、守卫代码；
 *   不保存对话全文、原文引文或材料正文；
 * - 与声明生成共用既有 AiUseEvent 账本机制；新 stage='argumentAdvice' 为向后兼容追加。
 */

export const ARGUMENT_ADVICE_LEDGER_SURFACE = 'writing_qa_panel';
export const ARGUMENT_ADVICE_LEDGER_USAGE = 'displayed_in_writing_assistant';

export interface ArgumentAdviceLedgerTarget {
  writingId: string;
}

export type ArgumentAdviceLedgerFacts = Record<string, string | number | boolean | string[]>;

export function buildArgumentAdviceLedgerFacts(
  advice: readonly ArgumentAdviceLookup[],
  guardCodes: readonly string[] = []
): ArgumentAdviceLedgerFacts {
  const matched = advice.filter(
    (item): item is Extract<ArgumentAdviceLookup, { matched: true }> => item.matched === true
  );
  const unmatched = advice.filter(
    (item): item is Extract<ArgumentAdviceLookup, { matched: false }> => item.matched === false
  );
  const unique = (values: string[]): string[] => [...new Set(values.filter(Boolean))];
  const routeIds = unique(matched.map((item) => item.route.routeId));
  const routeVersions = unique(matched.map((item) => String(item.route.version)));
  const routeRefs = unique(matched.map((item) => `${item.route.routeId}@v${item.route.version}`));
  const fallbacks = unique(unmatched.map((item) => item.fallback));
  const reasons = unique(unmatched.map((item) => item.reason));

  const sourceLayers: string[] = [];
  if (matched.some((item) => item.route.clusters.some((cluster) => Array.isArray(cluster.examples) && cluster.examples.length > 0))) {
    sourceLayers.push('instance_examples');
  }
  if (matched.length > 0) {
    sourceLayers.push('library_induction', 'agent_transfer_inference');
  }

  const disclosureCodes: string[] = [];
  if (matched.length > 0) disclosureCodes.push('agent_inference', 'not_proven_conclusion');
  if (unmatched.length > 0) {
    disclosureCodes.push('non_library_model', 'no_fabrication', 'general_argumentation_fallback');
  }

  return {
    contractVersion: 'argument-advice-v0',
    surface: ARGUMENT_ADVICE_LEDGER_SURFACE,
    usage: ARGUMENT_ADVICE_LEDGER_USAGE,
    adviceCount: advice.length,
    matchedCount: matched.length,
    unmatchedCount: unmatched.length,
    routeIds,
    routeVersions,
    routeRefs,
    fallbacks,
    reasons,
    sourceLayers,
    disclosureCodes,
    guardCodes: unique([...guardCodes])
  };
}

export async function recordArgumentAdviceAiUse(
  api: ApiClient | undefined,
  target: ArgumentAdviceLedgerTarget | null | undefined,
  input: {
    sessionId: string;
    messageId: string;
    advice: readonly ArgumentAdviceLookup[];
    guardCodes?: readonly string[];
  }
): Promise<boolean> {
  if (!api || typeof api.appendWritingAiEvent !== 'function' || !target?.writingId || input.advice.length === 0) return false;
  const facts = buildArgumentAdviceLedgerFacts(input.advice, input.guardCodes ?? []);
  await api.appendWritingAiEvent(target.writingId, {
    sessionId: input.sessionId.trim() || 'writing-qa-session',
    messageId: input.messageId,
    stage: 'argumentAdvice',
    targets: {},
    facts
  });
  return true;
}
