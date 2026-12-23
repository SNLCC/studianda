import { randomUUID } from 'node:crypto';
import type { ArgumentAdaptiveChunkSplitEvent, ArgumentRecord, ArgumentTaskStatus, DocumentBlocks } from '@studianda/shared';
import { isExtractableDocument } from '@studianda/shared';
import type { Store } from '../store.js';
import type { InferFn } from '../structure-model/infer.js';
import { handleJson, isProviderRejection } from '../structure-model/parse.js';
import { findRouteCycle, normalizeRouteEdgeGroup } from './route-graph.js';
import {
  planArgumentChunks,
  rebuildAdaptiveChunkPlan,
  splitChunkForAdaptiveRetry,
  type ArgumentBlockChunk,
  type ArgumentChunkPlan
} from './chunking.js';
import { mergeArgumentSegments, type ArgumentSegmentExtraction } from './merge.js';
import type { ArgumentExtractCheckpoint, ArgumentExtractWorkItem } from '../store/argument.js';
import {
  ARGUMENT_CLUSTER_INDUCT_SYSTEM,
  ARGUMENT_PROMPT_VERSION,
  ARGUMENT_ROUTE_INDUCT_SYSTEM,
  buildArgumentSegmentSystem,
  buildArgumentUser,
  buildClusterInductUser,
  buildRouteInductUser,
  type ReviewedClusterForRoute,
  type ReviewedStepForInduct
} from './prompt.js';
import { sanitizeGeneratedRecord } from './sanitize.js';

/**
 * 论证建模 P1（探索性最小切片）的抽取服务。
 *
 * - 只做实例层的一篇：加载块 → 调用对话模型 → 解析/净化/锚点校验 → 写 `argument_records` 候选；
 * - 长文按原文块确定性分段、逐段抽取（每段沿用重试 1 次/内容安全不重试），任何段最终失败则整次原子失败、不写部分记录；
 *   超大单块在块内确定性二次切块（每片保留原 blockId/hash）；全部分段成功后全局重编号、保守去重合并，并保存覆盖元数据；
 * - 任务持久化到 argument_tasks（done/total 表示已完成分段数）；已完成分段检查点落 argument_extract_checkpoints；
 *   重启时带 checkpoint 的 running extract 自动从已完成分段后继续（不重跑已完成段），没有 checkpoint 的旧 running 仍标 failed；
 * - 结果永远是 `candidate`；页面通过/驳回才改步骤状态；不产出簇/路线，不进 agent；
 * - 准入只拆论文：著作（docCategory=book）与超过 50 页的文献在入口同步拒绝，不建任务、不写记录、不调用模型；
 * - 同篇正在抽取时不重复启动；已存在记录时默认拒绝，显式 force=true 才归档旧记录并重新抽取（历史保留）。
 * - 不宣称试点可靠性门槛；这是探索性实现，提示词/字段还会随使用迭代。
 */

export interface ArgumentServiceOptions {
  store: Store;
  infer: InferFn;
  maxInputChars?: number;
  promptVersion?: string;
  minAdaptiveBudget?: number;
  maxAdaptiveDepth?: number;
  maxAdaptiveSplits?: number;
}

export interface ArgumentService {
  /** 抽取候选论证记录；已有记录时默认拒绝，force=true 时先归档旧记录再替换（历史保留在 argument_record_history）。 */
  startExtract(documentId: string, options?: { force?: boolean }): { taskId: string };
  /** P2：从已审阅环节归纳候选类型簇（异步；结果全为 candidate，须页面审阅）。 */
  startClusterInduct(): { taskId: string };
  /** P3：从已受控类型簇归纳候选论证路线（异步；结果全为 candidate / recordOnly，须页面审阅发布）。 */
  startRouteInduct(): { taskId: string };
  getTask(taskId: string): ArgumentTaskStatus | null;
}

const DEFAULT_MAX_INPUT = 36000;
const DEFAULT_MAX_ADAPTIVE_DEPTH = 3;
const DEFAULT_MAX_ADAPTIVE_SPLITS = 8;

function chunkLabel(chunk: ArgumentBlockChunk, total: number): string {
  const blockLabel = chunk.split
    ? `块 ${chunk.splitBlockId ?? chunk.blockIds[0] ?? ''} 片 ${chunk.pieceIndex ?? '?'}/${chunk.pieceCount ?? '?'}`
    : `块 ${chunk.blockIds.join('、')}`;
  return `第 ${chunk.index}/${total} 段（${blockLabel}）`;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return '论证抽取失败';
}

function isTimeoutFailure(error: unknown, message = errorMessage(error)): boolean {
  const name = error && typeof error === 'object' && 'name' in error ? String((error as { name?: unknown }).name ?? '') : '';
  return name === 'TimeoutError' || name === 'AbortError' || /模型请求超时|请求超时|timed?\s*out|timeout/i.test(message);
}

/** 模型/服务商拒绝类错误：不自动重试（重试只会把同一内容再送一遍）。 */
function isNonRetryableModelMessage(message: string): boolean {
  return isProviderRejection(message) || /content[_\s-]?filter|content[_\s-]?safety|内容安全|内容审核|数据安全/i.test(message);
}

/** 给页面可读的失败原因（真实试用：MiMo flash 偶发推理耗尽输出预算返回空正文/安全拒答文本）。 */
function friendlyArgumentTaskError(error: unknown): string {
  const message = errorMessage(error);
  const chunkMatch = /^(第 \d+\/\d+ 段（块 [^）]+） 抽取失败：)([\s\S]+)$/.exec(message);
  const prefix = chunkMatch?.[1] ?? '';
  const detail = chunkMatch?.[2] ?? message;
  if (isNonRetryableModelMessage(detail)) {
    return `${prefix}模型服务商拒绝了本次请求（内容安全/配额限制）；不会自动重试，也不会写入记录。请调整输入或更换对话模型。`;
  }
  if (/空内容|finish_reason|length|截断/i.test(detail)) {
    return `${prefix}${detail}；这通常是模型推理耗尽了输出预算，已自动重试 1 次。可重新发起或切换对话模型。`;
  }
  return message;
}

export function createArgumentService(options: ArgumentServiceOptions): ArgumentService {
  const { store, infer } = options;
  const maxInputChars = options.maxInputChars ?? DEFAULT_MAX_INPUT;
  const promptVersion = options.promptVersion ?? ARGUMENT_PROMPT_VERSION;
  const minAdaptiveBudget = Math.max(
    8,
    Math.min(
      maxInputChars,
      Math.floor(options.minAdaptiveBudget ?? Math.max(24, Math.min(8000, Math.floor(maxInputChars / 4))))
    )
  );
  const maxAdaptiveDepth = Math.max(0, Math.floor(options.maxAdaptiveDepth ?? DEFAULT_MAX_ADAPTIVE_DEPTH));
  const maxAdaptiveSplits = Math.max(0, Math.floor(options.maxAdaptiveSplits ?? DEFAULT_MAX_ADAPTIVE_SPLITS));
  const jobs = new Map<string, ArgumentTaskStatus>();
  const runningDocs = new Set<string>();
  const taskStore = store as unknown as {
    saveArgumentTask?: (task: ArgumentTaskStatus) => unknown;
    getArgumentTask?: (taskId: string) => ArgumentTaskStatus | null;
    listArgumentTasks?: (options: { kind?: 'extract' | 'cluster-induct' | 'route-induct'; status?: 'running' | 'done' | 'failed'; limit?: number }) => ArgumentTaskStatus[];
    interruptRunningArgumentTasks?: (reason: string) => unknown;
    pruneArgumentTasks?: () => unknown;
    archiveArgumentRecord?: (record: ArgumentRecord, reason: string) => unknown;
    saveArgumentExtractCheckpoint?: (checkpoint: ArgumentExtractCheckpoint) => unknown;
    getArgumentExtractCheckpoint?: (taskId: string) => ArgumentExtractCheckpoint | null;
    deleteArgumentExtractCheckpoint?: (taskId: string) => unknown;
    findArgumentExtractCheckpointForDocument?: (
      documentId: string
    ) => { taskId: string; checkpoint: ArgumentExtractCheckpoint } | null;
  };
  // 进程启动：没有 checkpoint 的上次 running 任务如实标为失败；带 checkpoint 的 extract 由启动后的异步恢复继续。
  taskStore.interruptRunningArgumentTasks?.('上次进程退出时任务中断（重启后不续跑）；请重新发起');
  // 任务记录 TTL：仅清理超过 30 天的 done/failed，running 永不在此列（已向上标为中断）。
  taskStore.pruneArgumentTasks?.();
  const persistTask = (task: ArgumentTaskStatus): void => {
    try {
      taskStore.saveArgumentTask?.(task);
    } catch {
      // 任务持久化失败不阻断内存任务本身（状态仍在 jobs 中）。
    }
  };

  const snapshot = (task: ArgumentTaskStatus): ArgumentTaskStatus => ({ ...task });

  /** 归纳调用：JSON 输出 + 空正文/解析失败自动重试 1 次；内容安全/配额拒绝不重试。 */
  const callModelWithRetry = async (
    task: ArgumentTaskStatus,
    system: string,
    user: string,
    maxTokens: number
  ): Promise<unknown> => {
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        task.stage = 'infer';
        const raw = await infer(system, user, { jsonObject: true, maxTokens });
        task.stage = 'validate';
        try {
          return handleJson(raw);
        } catch (error) {
          throw new Error(
            isProviderRejection(raw)
              ? '模型拒绝了本次请求（可能是内容安全或配额限制）'
              : `模型输出不是可解析的 JSON：${errorMessage(error)}`
          );
        }
      } catch (error) {
        lastError = error;
        const message = errorMessage(error);
        if (attempt >= 1 || isNonRetryableModelMessage(message)) throw error;
        task.stage = 'infer';
      }
    }
    throw lastError instanceof Error ? lastError : new Error('模型调用失败');
  };

  const run = async (
    task: ArgumentTaskStatus,
    documentId: string,
    replaceExisting: boolean,
    checkpoint?: ArgumentExtractCheckpoint,
    resumedFromTaskId?: string
  ): Promise<void> => {
    let activeReplaceExisting = replaceExisting;
    let oldTaskId = resumedFromTaskId;
    let pendingItems: ArgumentExtractWorkItem[] = [];
    try {
      persistTask(task);
      const blocks: DocumentBlocks = await store.getDocumentBlocks(documentId);
      const plan: ArgumentChunkPlan = planArgumentChunks(blocks.blocks, { maxChars: maxInputChars });
      if (plan.totalBlocks === 0 || plan.totalChars < 100) {
        throw new Error('这篇文献没有可用的原文文字块（可能未识别或文字层不足）；请先在阅读器识别文字后再拆论证');
      }
      let segments: ArgumentSegmentExtraction[] = [];
      let rootPlan: ArgumentChunkPlan = plan;
      let activePlan: ArgumentChunkPlan = plan;
      let adaptiveSplits: ArgumentAdaptiveChunkSplitEvent[] = [];
      if (checkpoint) {
        if (
          checkpoint.documentId !== documentId ||
          checkpoint.maxInputChars !== maxInputChars ||
          checkpoint.promptVersion !== promptVersion ||
          checkpoint.revision !== blocks.revision ||
          checkpoint.parserVersion !== blocks.parserVersion
        ) {
          throw new Error(
            '上次分段抽取的原文/识别版本、输入预算或提示词版本已变化，不能从检查点续跑；未写入候选，请重新发起'
          );
        }
        const checkpointRoot = checkpoint.rootPlan ?? checkpoint.plan;
        if (JSON.stringify(plan) !== JSON.stringify(checkpointRoot)) {
          throw new Error('上次分段抽取的分段计划与当前原文不一致，不能从检查点续跑；未写入候选，请重新发起');
        }
        if (!Array.isArray(checkpoint.segments) || !Array.isArray(checkpoint.plan?.chunks)) {
          throw new Error('分段抽取检查点损坏（分段数不匹配），不能续跑；未写入候选，请重新发起');
        }
        rootPlan = checkpointRoot;
        activePlan = checkpoint.plan;
        adaptiveSplits = Array.isArray(checkpoint.adaptiveSplits) ? checkpoint.adaptiveSplits : [];
        segments = checkpoint.segments;
        activeReplaceExisting = checkpoint.replaceExisting;
        for (let index = 0; index < segments.length; index += 1) {
          const saved = segments[index];
          if (!saved || !saved.record || !saved.chunk) {
            throw new Error(`分段抽取检查点损坏（第 ${index + 1} 段缺少记录或分段），不能续跑；未写入候选，请重新发起`);
          }
        }
        const savedPending = checkpoint.pending;
        if (Array.isArray(savedPending)) {
          for (const item of savedPending) {
            if (!item || !item.chunk || !Array.isArray(item.chunk.blocks)) {
              throw new Error('分段抽取检查点损坏（待执行分段无效），不能续跑；未写入候选，请重新发起');
            }
          }
          pendingItems = savedPending;
        }
        if (pendingItems.length === 0 && segments.length < activePlan.chunks.length) {
          pendingItems = activePlan.chunks.slice(segments.length).map((chunk) => ({
            chunk,
            budget: maxInputChars,
            depth: 0,
            path: String(chunk.index)
          }));
        }
        if (pendingItems.length === 0 && segments.length < activePlan.chunks.length) {
          throw new Error('分段抽取检查点损坏（缺少待执行分段），不能续跑；未写入候选，请重新发起');
        }
        if (segments.length + pendingItems.length !== activePlan.chunks.length) {
          throw new Error('分段抽取检查点损坏（分段总数不匹配），不能续跑；未写入候选，请重新发起');
        }
      } else {
        pendingItems = plan.chunks.map((chunk) => ({
          chunk,
          budget: maxInputChars,
          depth: 0,
          path: String(chunk.index)
        }));
      }
      const doc = store.getDocument(documentId);
      const title = doc?.name ?? '';
      const persistExtractCheckpoint = (): void => {
        try {
          taskStore.saveArgumentExtractCheckpoint?.({
            taskId: task.taskId,
            documentId,
            revision: blocks.revision,
            parserVersion: blocks.parserVersion,
            maxInputChars,
            promptVersion,
            replaceExisting: activeReplaceExisting,
            rootPlan,
            plan: activePlan,
            pending: pendingItems,
            adaptiveSplits,
            segments
          });
          if (oldTaskId && oldTaskId !== task.taskId) {
            taskStore.deleteArgumentExtractCheckpoint?.(oldTaskId);
            oldTaskId = undefined;
          }
        } catch {
          // 检查点写失败不阻断本次抽取；仅失去本次崩溃后续跑能力，任务仍会如实完成/失败。
        }
      };
      task.total = activePlan.chunks.length;
      task.done = segments.length;
      task.stage = segments.length < activePlan.chunks.length ? 'infer' : 'validate';
      if (adaptiveSplits.length > 0) task.adaptiveSplits = adaptiveSplits.length;
      delete task.resumable;
      delete task.error;
      persistExtractCheckpoint();
      persistTask(task);
      segmentLoop: while (pendingItems.length > 0) {
        const item = pendingItems[0]!;
        const chunk = item.chunk;
        const totalNow = segments.length + pendingItems.length;
        const label = chunkLabel(chunk, totalNow);
        const previousSegment = segments.length > 0 ? segments[segments.length - 1] : null;
        const previousSteps = previousSegment?.record.steps.slice(-3).map((step) => ({ summary: step.summary }));
        // 分段输入按块/二次切片构造；maxChars 取足以容纳本段预算，防止片段在构造时被截断。
        const built = buildArgumentUser({
          title,
          blocks: chunk.blocks,
          maxChars: Math.max(maxInputChars, chunk.promptChars + 1),
          ...(totalNow > 1
            ? { segment: { index: segments.length + 1, total: totalNow } }
            : {}),
          ...(previousSteps && previousSteps.length > 0 ? { previousSteps } : {})
        });
        if (built.truncated || built.usedBlocks !== chunk.blocks.length) {
          throw new Error(
            `${label} 输入构造异常：应送入 ${chunk.blocks.length} 块/片，实际送入 ${built.usedBlocks} 块${built.truncated ? '（被截断）' : ''}；整次抽取不写入部分结果`
          );
        }
        // 净化只看到本段实际送入的原块/切片；二次切片共享原块 id/hash 时只允许引用当前片内文字，
        // 最终整篇记录仍由调用方/测试在原完整块上通过 validateRecordAgainstBlocks（片内引文必然是原块子串）。
        const chunkDocumentBlocks: DocumentBlocks = {
          ...blocks,
          blocks: chunk.blocks as unknown as DocumentBlocks['blocks']
        };
        const system = buildArgumentSegmentSystem(segments.length + 1, totalNow);
        let sanitized: ReturnType<typeof sanitizeGeneratedRecord> | null = null;
        let lastError: unknown = null;
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            task.stage = 'infer';
            // 真实模型试用：输出预算 8000/16000 均可能被推理 token 吃满；每段沿用 32000 + 自动重试 1 次。
            // 预算只是上限，不用满不额外计费；分段会按段数线性增加调用成本/耗时。
            const raw = await infer(system, built.user, { jsonObject: true, maxTokens: 32000 });
            task.stage = 'validate';
            let parsed: unknown;
            try {
              parsed = handleJson(raw);
            } catch (error) {
              throw new Error(
                isProviderRejection(raw)
                  ? '模型拒绝了本次请求（可能是内容安全或配额限制）'
                  : `模型输出不是可解析的 JSON：${errorMessage(error)}`
              );
            }
            // 每段只允许引用本段原文块/切片；越段/虚构锚点会被净化器丢弃并记录到该段 warning。
            sanitized = sanitizeGeneratedRecord({
              raw: parsed,
              documentId,
              title,
              blocks: chunkDocumentBlocks,
              model: 'chat',
              promptVersion
            });
            break;
          } catch (error) {
            lastError = error;
            const message = errorMessage(error);
            // 同一预算重试后仍超时：把该叶子段按更低预算确定性再切分（不丢块/锚点，不重跑已完成段）。
            if (attempt >= 1 && isTimeoutFailure(error, message)) {
              const nextBudgetRaw = Math.min(Math.floor(item.budget / 2), chunk.promptChars - 1);
              const nextBudget = Math.max(minAdaptiveBudget, nextBudgetRaw);
              const canAdaptive =
                item.depth < maxAdaptiveDepth &&
                adaptiveSplits.length < maxAdaptiveSplits &&
                nextBudget >= minAdaptiveBudget &&
                nextBudget < item.budget;
              const children = canAdaptive
                ? splitChunkForAdaptiveRetry(chunk, {
                    budget: nextBudget,
                    parentPath: item.path,
                    parentDepth: item.depth
                  })
                : null;
              if (children && children.length >= 2) {
                adaptiveSplits.push({
                  parentPath: item.path,
                  parentBudget: item.budget,
                  parentDepth: item.depth,
                  reason: 'timeout',
                  childPaths: children.map((child) => child.adaptivePath ?? ''),
                  childBudgets: children.map((child) => child.adaptiveBudget ?? nextBudget),
                  childBlockIds: children.map((child) => [...child.blockIds]),
                  childPromptChars: children.map((child) => child.promptChars)
                });
                const childItems: ArgumentExtractWorkItem[] = children.map((child) => ({
                  chunk: child,
                  budget: child.adaptiveBudget ?? nextBudget,
                  depth: child.adaptiveDepth ?? item.depth + 1,
                  path: child.adaptivePath ?? `${item.path}.${child.index}`
                }));
                pendingItems.splice(0, 1, ...childItems);
                activePlan = rebuildAdaptiveChunkPlan(
                  rootPlan,
                  [...segments.map((saved) => saved.chunk), ...pendingItems.map((pending) => pending.chunk)],
                  adaptiveSplits
                );
                segments = segments.map((saved, index) => ({
                  ...saved,
                  chunk: activePlan.chunks[index]!
                }));
                pendingItems = pendingItems.map((pending, index) => ({
                  ...pending,
                  chunk: activePlan.chunks[segments.length + index]!
                }));
                task.total = activePlan.chunks.length;
                task.done = segments.length;
                task.adaptiveSplits = adaptiveSplits.length;
                task.stage = 'infer';
                persistExtractCheckpoint();
                persistTask(task);
                continue segmentLoop;
              }
            }
            // 每段独立重试：内容安全/配额类拒绝不重试；空正文/截断/解析或结构失败最多重试 1 次。
            if (attempt >= 1 || isNonRetryableModelMessage(message)) {
              throw new Error(`${label} 抽取失败：${message}`);
            }
            task.stage = 'infer';
          }
        }
        if (!sanitized) {
          throw new Error(`${label} 抽取失败：${errorMessage(lastError ?? '未知错误')}`);
        }
        segments.push({
          chunk: activePlan.chunks[segments.length] ?? chunk,
          record: sanitized.record,
          issues: sanitized.issues
        });
        pendingItems.shift();
        task.done = segments.length;
        task.stage = segments.length < activePlan.chunks.length ? 'infer' : 'validate';
        persistExtractCheckpoint();
        persistTask(task);
      }
      const merged = mergeArgumentSegments(activePlan, segments, {
        documentId,
        title,
        revision: blocks.revision,
        parserVersion: blocks.parserVersion,
        model: 'chat',
        promptVersion
      });
      task.stage = 'commit';
      if (activeReplaceExisting) {
        const existing = store.getArgumentRecord(documentId);
        if (existing) taskStore.archiveArgumentRecord?.(existing, '重新抽取替换旧记录');
      }
      store.saveArgumentRecord(merged.record);
      task.status = 'done';
      task.stage = 'done';
      task.done = activePlan.chunks.length;
      task.total = activePlan.chunks.length;
      delete task.resumable;
    } catch (error) {
      task.status = 'failed';
      task.stage = 'failed';
      task.error = friendlyArgumentTaskError(error);
      if (pendingItems.length > 0) task.resumable = true;
    } finally {
      runningDocs.delete(documentId);
      if (task.status === 'done' || (task.status === 'failed' && task.resumable !== true)) {
        try {
          taskStore.deleteArgumentExtractCheckpoint?.(task.taskId);
          if (oldTaskId && oldTaskId !== task.taskId) taskStore.deleteArgumentExtractCheckpoint?.(oldTaskId);
        } catch {
          // 清理检查点失败不改变任务已终结状态
        }
      }
      persistTask(task);
    }
  };

  const runClusterInduct = async (task: ArgumentTaskStatus, steps: ReviewedStepForInduct[]): Promise<void> => {
    try {
      persistTask(task);
      // 真实试用（10 篇、100 环节）：候选簇输出 completion 达 4,206 tokens，原 4,000 上限会截断；
      // 提到 16,000，并与抽取一样在空正文/解析失败时自动重试 1 次（内容安全/配额拒绝不重试）。
      const parsed = await callModelWithRetry(
        task,
        ARGUMENT_CLUSTER_INDUCT_SYSTEM,
        buildClusterInductUser(steps),
        16000
      );
      const source = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
      const validKeys = new Set(steps.map((step) => `${step.documentId}::${step.stepId}`));
      const rawClusters = Array.isArray(source.clusters) ? source.clusters : [];
      task.stage = 'commit';
      const createdClusterIds: string[] = [];
      for (const rawCluster of rawClusters) {
        if (!rawCluster || typeof rawCluster !== 'object' || Array.isArray(rawCluster)) continue;
        const cluster = rawCluster as Record<string, unknown>;
        const name = typeof cluster.name === 'string' ? cluster.name.trim() : '';
        const definition = typeof cluster.definition === 'string' ? cluster.definition.trim() : '';
        if (!name || !definition) continue;
        const rawMembers = Array.isArray(cluster.members) ? cluster.members : [];
        const members: Array<{ documentId: string; stepId: string }> = [];
        for (const item of rawMembers) {
          if (!item || typeof item !== 'object') continue;
          const member = item as Record<string, unknown>;
          const documentId = typeof member.documentId === 'string' ? member.documentId : '';
          const stepId = typeof member.stepId === 'string' ? member.stepId : '';
          if (validKeys.has(`${documentId}::${stepId}`)) members.push({ documentId, stepId });
        }
        const distinctPapers = new Set(members.map((member) => member.documentId)).size;
        // P2 草约门槛：至少 2 个实例且来自 2 篇不同文献；不足的候选丢弃（不凑数）。
        if (members.length < 2 || distinctPapers < 2) continue;
        const profileRaw =
          cluster.profile && typeof cluster.profile === 'object' && !Array.isArray(cluster.profile)
            ? (cluster.profile as Record<string, unknown>)
            : {};
        const pickList = (key: string): string[] => {
          // 真实模型可能把分面/批评性问题写在 profile 内或簇顶层；两处都接住。
          const rawList = Array.isArray(profileRaw[key]) ? profileRaw[key] : Array.isArray(cluster[key]) ? cluster[key] : [];
          return (rawList as unknown[]).map((value) => String(value).trim()).filter(Boolean);
        };
        const saved = store.createArgumentCluster({
          name,
          definition,
          inclusion: typeof cluster.inclusion === 'string' ? cluster.inclusion : '',
          exclusion: typeof cluster.exclusion === 'string' ? cluster.exclusion : '',
          profile: {
            dialecticalFunction: pickList('dialecticalFunction'),
            inferenceForm: pickList('inferenceForm'),
            materialKind: pickList('materialKind'),
            targetKind: pickList('targetKind'),
            criticalQuestions: pickList('criticalQuestions')
          },
          scope: `归纳自已审阅环节 ${steps.length} 条`,
          members
        });
        createdClusterIds.push(saved.id);
      }
      task.createdClusterIds = createdClusterIds;
      task.status = 'done';
      task.stage = 'done';
      task.done = 1;
    } catch (error) {
      task.status = 'failed';
      task.stage = 'failed';
      task.error = friendlyArgumentTaskError(error);
    } finally {
      runningDocs.delete('__clusters__');
      persistTask(task);
    }
  };

  const runRouteInduct = async (task: ArgumentTaskStatus, clusters: ReviewedClusterForRoute[]): Promise<void> => {
    try {
      persistTask(task);
      // 真实试用（10 篇扩样归纳）：4 条候选路线输出约 1.7k tokens；预算 12,000 + 自动重试 1 次。
      const parsed = await callModelWithRetry(
        task,
        ARGUMENT_ROUTE_INDUCT_SYSTEM,
        buildRouteInductUser(clusters),
        12000
      );
      const source = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
      const validClusterIds = new Set(clusters.map((cluster) => cluster.id));
      const clusterDocs = new Map(clusters.map((cluster) => [cluster.id, new Set(cluster.members.map((member) => member.documentId))]));
      const rawRoutes = Array.isArray(source.routes) ? source.routes : [];
      task.stage = 'commit';
      const createdRouteIds: string[] = [];
      for (const rawRoute of rawRoutes) {
        if (!rawRoute || typeof rawRoute !== 'object' || Array.isArray(rawRoute)) continue;
        const route = rawRoute as Record<string, unknown>;
        const name = typeof route.name === 'string' ? route.name.trim() : '';
        const definition = typeof route.definition === 'string' ? route.definition.trim() : '';
        if (!name || !definition) continue;
        const rawNodes = Array.isArray(route.nodes) ? route.nodes : [];
        const nodes: Array<{ id: string; clusterId: string; label: string; role?: string }> = [];
        for (const item of rawNodes) {
          if (!item || typeof item !== 'object') continue;
          const node = item as Record<string, unknown>;
          const id = typeof node.id === 'string' ? node.id.trim() : '';
          const clusterId = typeof node.clusterId === 'string' ? node.clusterId.trim() : '';
          const label = typeof node.label === 'string' ? node.label.trim() : '';
          if (!id || !label || !validClusterIds.has(clusterId)) continue;
          if (nodes.some((existing) => existing.id === id)) continue;
          nodes.push({ id, clusterId, label, ...(typeof node.role === 'string' && node.role.trim() ? { role: node.role.trim() } : {}) });
        }
        if (nodes.length < 2) continue;
        const rawEdges = Array.isArray(route.edges) ? route.edges : [];
        const edges: Array<{ from: string; to: string; label?: string; groupType: string }> = [];
        for (const item of rawEdges) {
          if (!item || typeof item !== 'object') continue;
          const edge = item as Record<string, unknown>;
          const from = typeof edge.from === 'string' ? edge.from : '';
          const to = typeof edge.to === 'string' ? edge.to : '';
          if (from === to || !nodes.some((node) => node.id === from) || !nodes.some((node) => node.id === to)) continue;
          // 组语义仅允许 SEQ/AND/OR（缺省 SEQ）；自由乱写的边直接丢弃，不假装是结构。
          const groupType = normalizeRouteEdgeGroup(edge.groupType);
          if (!groupType) continue;
          edges.push({
            from,
            to,
            ...(typeof edge.label === 'string' && edge.label.trim() ? { label: edge.label.trim() } : {}),
            groupType
          });
        }
        if (edges.length < 1) continue;
        // 路线必须为无环图；有环的候选整条丢弃（不自动改写模型图中的环）。
        if (findRouteCycle(nodes, edges)) continue;
        const usedClusterIds = [...new Set(nodes.map((node) => node.clusterId))];
        const documentIds = [...new Set(usedClusterIds.flatMap((id) => [...(clusterDocs.get(id) ?? [])]))];
        const list = (key: string): string[] =>
          Array.isArray(route[key]) ? (route[key] as unknown[]).map((value) => String(value).trim()).filter(Boolean) : [];
        const saved = store.createArgumentRoute({
          name,
          definition,
          questionType: typeof route.questionType === 'string' ? route.questionType : '',
          targetType: typeof route.targetType === 'string' ? route.targetType : '',
          scope: typeof route.scope === 'string' ? route.scope : '',
          nodes,
          edges,
          materials: list('materials'),
          criticalQuestions: list('criticalQuestions'),
          failureModes: list('failureModes'),
          conditions: list('conditions'),
          evidence: { documentIds, clusterIds: usedClusterIds }
        });
        createdRouteIds.push(saved.id);
      }
      task.createdRouteIds = createdRouteIds;
      task.status = 'done';
      task.stage = 'done';
      task.done = 1;
    } catch (error) {
      task.status = 'failed';
      task.stage = 'failed';
      task.error = friendlyArgumentTaskError(error);
    } finally {
      runningDocs.delete('__routes__');
      persistTask(task);
    }
  };

  /**
   * 启动后的异步恢复（setTimeout 0 不阻塞 server 监听）：
   * - 带合法 checkpoint 的 running extract 任务重新放入 jobs/runningDocs，并从完成的分段之后继续；
   * - 检查点损坏/缺失但任务仍为 running（例如旧版本遗留异常）如实标 failed，不假称可续跑。
   */
  const resumeRunningExtracts = (): void => {
    try {
      const running = taskStore.listArgumentTasks?.({ kind: 'extract', status: 'running' }) ?? [];
      for (const stored of running) {
        if (jobs.has(stored.taskId) || runningDocs.has(stored.documentId)) continue;
        const checkpoint = taskStore.getArgumentExtractCheckpoint?.(stored.taskId) ?? null;
        if (!checkpoint) {
          try {
            taskStore.deleteArgumentExtractCheckpoint?.(stored.taskId);
          } catch {
            // ignore
          }
          persistTask({
            ...stored,
            status: 'failed',
            stage: 'failed',
            error: '上次进程退出时任务中断且无可恢复检查点；请重新发起'
          });
          continue;
        }
        const active: ArgumentTaskStatus = { ...stored, status: 'running' };
        delete active.error;
        jobs.set(active.taskId, active);
        runningDocs.add(active.documentId);
        setTimeout(() => {
          void run(active, active.documentId, checkpoint.replaceExisting, checkpoint);
        }, 0);
      }
    } catch {
      // 恢复扫描失败不阻断服务启动；任务状态仍如实保留，不会假称完成。
    }
  };
  setTimeout(resumeRunningExtracts, 0);

  return {
    startExtract(documentId: string, options: { force?: boolean } = {}): { taskId: string } {
      if (!documentId || !documentId.trim()) throw new Error('documentId 不能为空');
      const doc = store.getDocument(documentId);
      if (!doc) throw new Error('文献不存在');
      if (!isExtractableDocument(doc)) {
        throw new Error('论证拆解只拆论文：著作与超过 50 页的文献不参与拆解');
      }
      const existing = store.getArgumentRecord(documentId);
      if (existing && options.force !== true) {
        throw new Error('该文献已有论证记录；如确需重新抽取，请显式确认（旧记录会归档保留，新结果先为候选）');
      }
      if (runningDocs.has(documentId)) throw new Error('该文献正在抽取中，请等待当前任务完成');
      const recoverable = taskStore.findArgumentExtractCheckpointForDocument?.(documentId) ?? null;
      const taskId = `argument-${randomUUID()}`;
      const recoveredSegments = recoverable?.checkpoint.segments?.length ?? 0;
      const recoveredTotal = recoverable?.checkpoint.plan?.chunks?.length ?? 1;
      const task: ArgumentTaskStatus = {
        taskId,
        documentId,
        status: 'running',
        stage: 'load',
        done: recoveredSegments,
        total: Math.max(1, recoveredTotal)
      };
      jobs.set(taskId, task);
      runningDocs.add(documentId);
      persistTask(task);
      void run(task, documentId, Boolean(existing), recoverable?.checkpoint, recoverable?.taskId);
      return { taskId };
    },
    startClusterInduct(): { taskId: string } {
      if (runningDocs.has('__clusters__')) throw new Error('已有候选簇归纳任务正在进行，请稍候');
      const steps = store.listReviewedArgumentSteps();
      if (steps.length < 2) throw new Error(`已审阅环节不足（当前 ${steps.length} 条），至少需要 2 条来自不同文献的已审阅环节才能归纳候选簇`);
      const taskId = `argument-clusters-${randomUUID()}`;
      const task: ArgumentTaskStatus = {
        taskId,
        documentId: '',
        kind: 'cluster-induct',
        status: 'running',
        stage: 'load',
        done: 0,
        total: 1
      };
      jobs.set(taskId, task);
      runningDocs.add('__clusters__');
      persistTask(task);
      void runClusterInduct(task, steps);
      return { taskId };
    },
    startRouteInduct(): { taskId: string } {
      if (runningDocs.has('__routes__')) throw new Error('已有候选路线归纳任务正在进行，请稍候');
      const summaries = store
        .listArgumentClusters()
        .filter((cluster) => cluster.status === 'reviewed' && !cluster.stale);
      const clusters: ReviewedClusterForRoute[] = [];
      for (const summary of summaries) {
        const cluster = store.getArgumentCluster(summary.id);
        if (cluster && cluster.status === 'reviewed' && !cluster.stale) {
          clusters.push({
            id: cluster.id,
            name: cluster.name,
            definition: cluster.definition,
            inclusion: cluster.inclusion,
            exclusion: cluster.exclusion,
            profile: cluster.profile,
            members: cluster.members
          });
        }
      }
      if (clusters.length < 2) {
        throw new Error(`已受控类型簇不足（当前 ${clusters.length} 个），至少需要 2 个受控类型簇才能归纳候选路线`);
      }
      const taskId = `argument-routes-${randomUUID()}`;
      const task: ArgumentTaskStatus = {
        taskId,
        documentId: '',
        kind: 'route-induct',
        status: 'running',
        stage: 'load',
        done: 0,
        total: 1
      };
      jobs.set(taskId, task);
      runningDocs.add('__routes__');
      persistTask(task);
      void runRouteInduct(task, clusters);
      return { taskId };
    },
    getTask(taskId: string): ArgumentTaskStatus | null {
      const task = jobs.get(taskId) ?? taskStore.getArgumentTask?.(taskId) ?? null;
      return task ? snapshot(task) : null;
    }
  };
}

/** 测试/诊断用：抽取记录状态（不参与产品逻辑）。 */
export function recordHasUsableSteps(record: ArgumentRecord): boolean {
  return Array.isArray(record.steps) && record.steps.length > 0;
}
