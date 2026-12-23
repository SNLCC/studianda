import type { ArgumentAdviceLookup } from '@studianda/shared';
import { guardArgumentAdviceReply, type ArgumentAdviceGuardResult } from '@studianda/shared';
import { parseToolPayload } from './agent-citations.js';

export { guardArgumentAdviceReply, type ArgumentAdviceGuardResult };

/**
 * G6 前端契约守卫（确定性、零模型调用）：
 * - 从工具事件/结果中提取 structure.advice 返回的 ArgumentAdviceLookup（兼容 MCP 文本包装、rawOutput 等）。
 * - 对最终助手回答做最小确定性校验：matched 时要求标出迁移推断/路线出处，未做到就在回答末尾追加可读核验提示；
 *   no-match 时若回答没有明说未匹配，就追加“未匹配”提示；没有任何 advice 结果却声称本机论证库已有路线时追加未核实提示。
 * 注意：这不是语义验证，不能保证模型自由文本的每个断言都真实；权威来源以结构化论证建议卡（ArgumentAdviceCards）为准。
 */

export function isArgumentAdviceLookup(value: unknown): value is ArgumentAdviceLookup {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  if (item.contractVersion !== 'argument-advice-v0') return false;
  if (item.matched === true) {
    const route = item.route as Record<string, unknown> | undefined;
    return Boolean(route && typeof route === 'object' && typeof route.routeId === 'string' && typeof route.name === 'string' && Array.isArray(route.nodes));
  }
  if (item.matched === false) {
    return item.fallback === 'generalArgumentation' && typeof item.reason === 'string' && typeof item.disclaimer === 'string';
  }
  return false;
}

function collect(value: unknown, out: ArgumentAdviceLookup[], depth: number): void {
  if (depth > 9 || out.length >= 8) return;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        collect(JSON.parse(trimmed) as unknown, out, depth + 1);
      } catch {
        // 普通文本，忽略
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collect(item, out, depth + 1);
    return;
  }
  if (!value || typeof value !== 'object') return;
  if (isArgumentAdviceLookup(value)) {
    out.push(value);
    return;
  }
  for (const item of Object.values(value as Record<string, unknown>)) collect(item, out, depth + 1);
}

/** 从内置助手（PI）的工具事件或 MCP 返回内容中提取所有论证建议契约对象（去重、限 3 条）。 */
export function extractArgumentAdviceLookups(event: unknown): ArgumentAdviceLookup[] {
  if (!event || typeof event !== 'object') return [];
  const record = event as Record<string, unknown>;
  const sources = [record.result, record.rawOutput, record.rawInput, record.args, record.content, record.structuredContent, event];
  const found: ArgumentAdviceLookup[] = [];
  for (const source of sources) {
    try {
      collect(parseToolPayload(source), found, 0);
    } catch {
      collect(source, found, 0);
    }
  }
  return dedupeAdviceLookups(found).slice(0, 3);
}

export function dedupeAdviceLookups(lookups: readonly ArgumentAdviceLookup[]): ArgumentAdviceLookup[] {
  const seen = new Set<string>();
  const out: ArgumentAdviceLookup[] = [];
  for (const lookup of lookups) {
    const key = lookup.matched ? `matched:${lookup.route.routeId}:${lookup.route.version}` : `no-match:${lookup.reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(lookup);
  }
  return out;
}

/** 从历史 meta 等不可信输入恢复建议对象：只保留合法契约对象、去重、最多 3 条。 */
export function normalizeArgumentAdviceLookups(value: unknown): ArgumentAdviceLookup[] {
  if (!Array.isArray(value)) return [];
  return dedupeAdviceLookups(value.filter(isArgumentAdviceLookup)).slice(0, 3);
}
