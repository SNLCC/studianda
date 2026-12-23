/**
 * 进程内模型调用 usage 记账（纯内存：不落盘、不联网、不改变调用结果）。
 *
 * 目的：DeepSeek/Anthropic 的响应里带 token 用量（含前缀缓存命中与思考 token），
 * 旧实现直接丢弃，导致「这次调用花了多少、缓存命中多少」全应用不可见。这里把
 * `requestChatCompletion` 回读到的 usage 汇总成一份只读快照，随诊断包
 * （diagnostics.json 的 modelUsage 字段）导出，为后续 token 预算校准与思考模式
 * 开关的效果评估提供真实数据。
 *
 * 边界：
 * - 只在当前进程内累计；重启归零（诊断包语义是「本次会话现场」），不写数据库、
 *   不写文件、不发起网络请求；
 * - 只记录数字计数、用途标签与耗时，不记录 prompt/回答正文、URL、API Key；
 * - 不改变任何对外回答内容与错误行为。
 */
import type { ModelUsageReport, ModelUsageSummary } from '@studianda/shared';
import type { ModelUsage } from './model-client.js';

/** 逐次快照最多保留多少条（诊断包体积与内存都要可控）。 */
const RECENT_LIMIT = 50;

/** 用途标签长度上限（避免异常的调用方写超长 key）。 */
const MAX_TASK_CHARS = 60;

let since = new Date().toISOString();
let totals: ModelUsageSummary = emptySummary();
const byTask = new Map<string, ModelUsageSummary>();
let recent: ModelUsageReport['recent'] = [];

function emptySummary(): ModelUsageSummary {
  return {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheHitTokens: 0,
    cacheMissTokens: 0,
    reasoningTokens: 0
  };
}

function addCount(target: ModelUsageSummary, key: keyof ModelUsage, value: number | undefined): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return;
  target[key] = (target[key] ?? 0) + Math.floor(value);
}

function accumulate(target: ModelUsageSummary, usage: ModelUsage): void {
  target.calls += 1;
  addCount(target, 'inputTokens', usage.inputTokens);
  addCount(target, 'outputTokens', usage.outputTokens);
  addCount(target, 'cacheHitTokens', usage.cacheHitTokens);
  addCount(target, 'cacheMissTokens', usage.cacheMissTokens);
  addCount(target, 'reasoningTokens', usage.reasoningTokens);
}

function copySummary(source: ModelUsageSummary): ModelUsageSummary {
  return { ...source };
}

function normalizeTask(task: string | undefined): string {
  const value = String(task ?? '').trim();
  if (!value) return 'model.call';
  return value.slice(0, MAX_TASK_CHARS);
}

/** 记录一次成功调用的 usage；字段缺失就按 0 计（不猜测）。 */
export function recordModelUsage(input: {
  task?: string;
  latencyMs: number;
  usage: ModelUsage;
}): void {
  const task = normalizeTask(input.task);
  const latencyMs =
    Number.isFinite(input.latencyMs) && input.latencyMs >= 0 ? Math.round(input.latencyMs) : 0;
  const usage = input.usage;

  accumulate(totals, usage);
  const taskSummary = byTask.get(task) ?? emptySummary();
  accumulate(taskSummary, usage);
  byTask.set(task, taskSummary);

  const numbers = {
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
    cacheHitTokens: usage.cacheHitTokens ?? 0,
    cacheMissTokens: usage.cacheMissTokens ?? 0,
    reasoningTokens: usage.reasoningTokens ?? 0
  };
  recent = [{ at: new Date().toISOString(), task, latencyMs, ...numbers }, ...recent].slice(
    0,
    RECENT_LIMIT
  );
}

/** 当前进程的 usage 快照；没有调用时也返回零值（不返回 undefined）。 */
export function modelUsageReport(): ModelUsageReport {
  return {
    since,
    ...copySummary(totals),
    byTask: Object.fromEntries([...byTask.entries()].map(([task, value]) => [task, copySummary(value)])),
    recent: recent.map((entry) => ({ ...entry }))
  };
}

/** 清空记账（测试与「重新统计」用）。 */
export function resetModelUsage(sinceIso = new Date().toISOString()): void {
  since = sinceIso;
  totals = emptySummary();
  byTask.clear();
  recent = [];
}
