import type { DatabaseSync } from 'node:sqlite';
import type {
  ArgumentRecordHistoryEntry,
  ArgumentRecord,
  ArgumentRecordStatus,
  ArgumentRecordSummary,
  ArgumentStepStatus,
  ArgumentTaskStatus,
  ArgumentAdaptiveChunkSplitEvent
} from '@studianda/shared';
import type { ArgumentBlockChunk, ArgumentChunkPlan } from '../argument-model/chunking.js';
import type { ArgumentSegmentExtraction } from '../argument-model/merge.js';

/**
 * 论证建模 P1（schema 55）存储域：实例层记录。
 *
 * 口径与未决（探索性最小切片，见 dev-notes/roadmap/ROADMAP.md §1.10、§2.2）：
 * - 表为权威：每篇文献一条 `argument_records`，payload 是完整 ArgumentRecord JSON；
 * - 记录只存本机 dataDir 的 SQLite，不随仓库/安装包分发；
 * - 类型簇/路线/任务/检查点等后续表见 store/argument-*.ts；agent 只读建议见 structure.advice；
 * - 本文件的读写在 schema 55 上幂等、无迁移回填（当前 schema 见 store.ts）。
 */

const DOC_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

function assertDocumentId(documentId: string): void {
  if (!DOC_ID_RE.test(documentId)) throw new Error('documentId 非法');
}

function normalizeStepStatus(value: unknown): ArgumentStepStatus {
  return value === 'reviewed' || value === 'rejected' ? value : 'candidate';
}

function normalizeRecordStatus(value: unknown): ArgumentRecordStatus {
  return value === 'reviewed' || value === 'not_applicable' ? value : 'candidate';
}

/** 记录级状态由步骤状态与原文不变式推导：有任一 candidate 不可能是 reviewed；所有 step 均 reviewed/rejected 且至少一条 reviewed 才可作为 reviewed。 */
export function deriveRecordStatus(record: ArgumentRecord): ArgumentRecordStatus {
  const steps = Array.isArray(record.steps) ? record.steps : [];
  if (steps.length === 0) return record.status === 'not_applicable' ? 'not_applicable' : 'candidate';
  const statuses = steps.map((step) => normalizeStepStatus(step.status));
  if (statuses.some((status) => status === 'candidate')) return 'candidate';
  return statuses.some((status) => status === 'reviewed') ? 'reviewed' : 'candidate';
}

function toSummary(title: string, status: ArgumentRecordStatus, payload: ArgumentRecord, updated: string): ArgumentRecordSummary {
  const steps = Array.isArray(payload.steps) ? payload.steps : [];
  let candidate = 0;
  let reviewed = 0;
  let rejected = 0;
  for (const step of steps) {
    const st = normalizeStepStatus(step.status);
    if (st === 'reviewed') reviewed += 1;
    else if (st === 'rejected') rejected += 1;
    else candidate += 1;
  }
  return {
    documentId: payload.documentId,
    title: title || payload.title || '（未命名文献）',
    status: normalizeRecordStatus(status),
    stepCount: steps.length,
    candidateCount: candidate,
    reviewedCount: reviewed,
    rejectedCount: rejected,
    updated,
    ...(payload.paperSummary ? { paperSummary: payload.paperSummary } : {})
  };
}

/** 列出记录摘要（按更新时间倒序）。 */
export function listRecords(db: DatabaseSync): ArgumentRecordSummary[] {
  const rows = db
    .prepare('SELECT document_id, payload, status, updated FROM argument_records ORDER BY updated DESC, document_id ASC')
    .all() as unknown as Array<{ document_id: string; payload: string; status: string; updated: string }>;
  const summaries: ArgumentRecordSummary[] = [];
  for (const row of rows) {
    try {
      const payload = JSON.parse(row.payload) as ArgumentRecord;
      summaries.push(
        toSummary(payload.title || '', normalizeRecordStatus(row.status), { ...payload, documentId: row.document_id }, row.updated)
      );
    } catch {
      // 损坏行不拖垮列表：跳过并在诊断中可见（P1 不做修复）。
    }
  }
  return summaries;
}

/** 读单篇完整记录；不存在返回 null。 */
export function getRecord(db: DatabaseSync, documentId: string): ArgumentRecord | null {
  try {
    assertDocumentId(documentId);
  } catch {
    return null;
  }
  const row = db.prepare('SELECT payload, status, updated FROM argument_records WHERE document_id = ?').get(documentId) as
    | { payload: string; status: string; updated: string }
    | undefined;
  if (!row) return null;
  try {
    const payload = JSON.parse(row.payload) as ArgumentRecord;
    return {
      ...payload,
      documentId,
      status: normalizeRecordStatus(row.status),
      updated: row.updated
    };
  } catch {
    return null;
  }
}

/** 写一整条记录（存在则覆盖，保留 created；更新 updated 为当前时间）。返回规范化后的记录。 */
export function saveRecord(db: DatabaseSync, record: ArgumentRecord): ArgumentRecord {
  assertDocumentId(record.documentId);
  const now = new Date().toISOString();
  const steps = (Array.isArray(record.steps) ? record.steps : []).map((step, index) => ({
    ...step,
    id: typeof step.id === 'string' && step.id.trim() ? step.id : `s${String(index + 1).padStart(2, '0')}`,
    status: normalizeStepStatus(step.status)
  }));
  const normalized: ArgumentRecord = {
    ...record,
    questions: Array.isArray(record.questions) ? record.questions : [],
    propositions: Array.isArray(record.propositions) ? record.propositions : [],
    materials: Array.isArray(record.materials) ? record.materials : [],
    steps,
    updated: now
  };
  normalized.status = deriveRecordStatus(normalized);
  const payload = JSON.stringify(normalized);
  db.prepare(
    `INSERT INTO argument_records(document_id, payload, status, updated)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(document_id) DO UPDATE SET payload = excluded.payload, status = excluded.status, updated = excluded.updated`
  ).run(record.documentId, payload, normalized.status, now);
  return normalized;
}

/** 删除记录（P1 仅用于测试/重置草稿，不在页面暴露）。 */
export function deleteRecord(db: DatabaseSync, documentId: string): boolean {
  assertDocumentId(documentId);
  const result = db.prepare('DELETE FROM argument_records WHERE document_id = ?').run(documentId);
  return Number(result.changes ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// 健壮性（schema 58）：任务持久化与重新抽取的历史归档。
// ---------------------------------------------------------------------------

interface TaskRow {
  task_id: string;
  kind: string;
  document_id: string;
  status: string;
  stage: string;
  done: number;
  total: number;
  error: string;
  created_cluster_ids: string;
  created_route_ids: string;
  resumable: number;
  adaptive_splits: number;
  created: string;
  updated: string;
}

/** 长文分段抽取检查点（仅 extract 任务；本地 SQLite 内部表，不随公开 task 状态返回）。 */
export interface ArgumentExtractCheckpoint {
  taskId: string;
  documentId: string;
  revision: string;
  parserVersion: string;
  maxInputChars: number;
  promptVersion: string;
  /** 原 startExtract 是否因已有记录而走重新抽取（force）；续跑完成时据此决定是否归档旧记录。 */
  replaceExisting: boolean;
  /** 初始分段计划（根计划）；旧检查点缺省时以 plan 为根计划。 */
  rootPlan?: ArgumentChunkPlan;
  /** 当前有效叶计划（已完成叶 + 待完成叶）；旧检查点即为根计划。 */
  plan: ArgumentChunkPlan;
  /** 尚未执行的叶工作项（按顺序）；旧检查点缺省时由 plan.chunks.slice(segments.length) 推导。 */
  pending?: ArgumentExtractWorkItem[];
  /** 已发生的超时自适应再切分事件（父子路径/预算/深度）。 */
  adaptiveSplits?: ArgumentAdaptiveChunkSplitEvent[];
  /** 已净化完成的局部记录/问题/警告，按段序前缀保存。 */
  segments: ArgumentSegmentExtraction[];
  updated?: string;
}

/** 待执行的叶分段（预算与深度用于超时自适应再切分；path 为树路径如 "2" / "2.1"）。 */
export interface ArgumentExtractWorkItem {
  chunk: ArgumentBlockChunk;
  budget: number;
  depth: number;
  path: string;
}

interface ExtractCheckpointRow {
  task_id: string;
  document_id: string;
  revision: string;
  parser_version: string;
  max_input_chars: number;
  prompt_version: string;
  replace_existing: number;
  plan_json: string;
  segments_json: string;
  root_plan_json: string;
  pending_json: string;
  adaptive_json: string;
  updated: string;
}

function taskFromRow(row: TaskRow): ArgumentTaskStatus {
  const parseList = (raw: string): string[] => {
    try {
      const value = JSON.parse(raw) as unknown;
      return Array.isArray(value) ? value.map((item) => String(item)) : [];
    } catch {
      return [];
    }
  };
  const kind = row.kind === 'cluster-induct' || row.kind === 'route-induct' ? row.kind : 'extract';
  return {
    taskId: row.task_id,
    documentId: row.document_id,
    kind,
    status: row.status === 'done' || row.status === 'failed' ? row.status : 'running',
    stage: (row.stage || 'load') as ArgumentTaskStatus['stage'],
    done: Number(row.done) || 0,
    total: Number(row.total) || 1,
    ...(row.error ? { error: row.error } : {}),
    ...(parseList(row.created_cluster_ids).length > 0 ? { createdClusterIds: parseList(row.created_cluster_ids) } : {}),
    ...(parseList(row.created_route_ids).length > 0 ? { createdRouteIds: parseList(row.created_route_ids) } : {}),
    ...(Number(row.resumable) === 1 ? { resumable: true } : {}),
    ...(Number(row.adaptive_splits) > 0 ? { adaptiveSplits: Number(row.adaptive_splits) } : {}),
    created: row.created,
    updated: row.updated
  };
}

/** 持久化/更新任务快照（状态变化即写；页面可跨卸载/跨进程重连）。 */
export function saveTask(db: DatabaseSync, task: ArgumentTaskStatus): ArgumentTaskStatus {
  const now = new Date().toISOString();
  const kind = task.kind ?? 'extract';
  const stage = String(task.stage || 'load');
  db.prepare(
    `INSERT INTO argument_tasks(task_id, kind, document_id, status, stage, done, total, error, created_cluster_ids, created_route_ids, resumable, adaptive_splits, created, updated)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(task_id) DO UPDATE SET
       kind = excluded.kind, document_id = excluded.document_id, status = excluded.status, stage = excluded.stage,
       done = excluded.done, total = excluded.total, error = excluded.error,
       created_cluster_ids = excluded.created_cluster_ids, created_route_ids = excluded.created_route_ids,
       resumable = excluded.resumable, adaptive_splits = excluded.adaptive_splits, updated = excluded.updated`
  ).run(
    task.taskId,
    kind,
    task.documentId ?? '',
    task.status,
    stage,
    task.done,
    task.total,
    task.error ?? '',
    JSON.stringify(task.createdClusterIds ?? []),
    JSON.stringify(task.createdRouteIds ?? []),
    task.resumable ? 1 : 0,
    Math.max(0, Math.floor(Number(task.adaptiveSplits ?? 0) || 0)),
    task.created ?? now,
    now
  );
  return getTask(db, task.taskId)!;
}

export function getTask(db: DatabaseSync, taskId: string): ArgumentTaskStatus | null {
  const row = db.prepare('SELECT * FROM argument_tasks WHERE task_id = ?').get(taskId) as unknown as TaskRow | undefined;
  return row ? taskFromRow(row) : null;
}

/** 列出任务（按更新时间倒序）；可筛选类型与状态。 */
export function listTasks(
  db: DatabaseSync,
  options: { kind?: 'extract' | 'cluster-induct' | 'route-induct'; status?: 'running' | 'done' | 'failed'; limit?: number } = {}
): ArgumentTaskStatus[] {
  const where: string[] = [];
  const params: string[] = [];
  if (options.kind) {
    where.push('kind = ?');
    params.push(options.kind);
  }
  if (options.status) {
    where.push('status = ?');
    params.push(options.status);
  }
  const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? 20)));
  const sql = `SELECT * FROM argument_tasks${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY updated DESC, created DESC LIMIT ${limit}`;
  return (db.prepare(sql).all(...params) as unknown as TaskRow[]).map(taskFromRow);
}

/**
 * 进程启动时调用：上次异常退出仍为 running、且没有可恢复 checkpoint 的任务如实标失败。
 * 带 checkpoint 的 extract 任务保留 running，由抽取服务在启动后异步续跑（不阻塞服务监听）。
 */
export function interruptRunningTasks(db: DatabaseSync, reason: string): number {
  const now = new Date().toISOString();
  const result = db
    .prepare(
      `UPDATE argument_tasks SET status = 'failed', stage = 'failed', error = ?, updated = ?
       WHERE status = 'running'
         AND NOT EXISTS (
           SELECT 1 FROM argument_extract_checkpoints c WHERE c.task_id = argument_tasks.task_id
         )`
    )
    .run(reason, now);
  return Number(result.changes ?? 0);
}

/** 保存/更新一次长文分段抽取的已完成检查点（覆盖同一 task_id 的旧快照；不暴露到公开 task API）。 */
export function saveExtractCheckpoint(db: DatabaseSync, checkpoint: ArgumentExtractCheckpoint): void {
  assertDocumentId(checkpoint.documentId);
  const now = new Date().toISOString();
  const rootPlan = checkpoint.rootPlan ?? checkpoint.plan;
  const pending =
    checkpoint.pending ??
    checkpoint.plan.chunks.slice(checkpoint.segments.length).map((chunk) => ({
      chunk,
      budget: checkpoint.maxInputChars,
      depth: 0,
      path: String(chunk.index)
    }));
  const adaptiveSplits = checkpoint.adaptiveSplits ?? checkpoint.plan.adaptiveEvents ?? [];
  db.prepare(
    `INSERT INTO argument_extract_checkpoints(
       task_id, document_id, revision, parser_version, max_input_chars, prompt_version,
       replace_existing, plan_json, segments_json, root_plan_json, pending_json, adaptive_json, updated
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(task_id) DO UPDATE SET
       document_id = excluded.document_id,
       revision = excluded.revision,
       parser_version = excluded.parser_version,
       max_input_chars = excluded.max_input_chars,
       prompt_version = excluded.prompt_version,
       replace_existing = excluded.replace_existing,
       plan_json = excluded.plan_json,
       segments_json = excluded.segments_json,
       root_plan_json = excluded.root_plan_json,
       pending_json = excluded.pending_json,
       adaptive_json = excluded.adaptive_json,
       updated = excluded.updated`
  ).run(
    checkpoint.taskId,
    checkpoint.documentId,
    String(checkpoint.revision ?? ''),
    String(checkpoint.parserVersion ?? ''),
    Math.max(1, Math.floor(Number(checkpoint.maxInputChars) || 36000)),
    String(checkpoint.promptVersion ?? ''),
    checkpoint.replaceExisting ? 1 : 0,
    JSON.stringify(checkpoint.plan),
    JSON.stringify(checkpoint.segments),
    JSON.stringify(rootPlan),
    JSON.stringify(pending),
    JSON.stringify(adaptiveSplits),
    now
  );
}

/** 读检查点；数据缺失/损坏返回 null（调用方不得把它当作可续跑）。 */
export function getExtractCheckpoint(db: DatabaseSync, taskId: string): ArgumentExtractCheckpoint | null {
  const row = db.prepare('SELECT * FROM argument_extract_checkpoints WHERE task_id = ?').get(taskId) as
    | ExtractCheckpointRow
    | undefined;
  if (!row) return null;
  try {
    const plan = JSON.parse(row.plan_json) as ArgumentChunkPlan;
    const segments = JSON.parse(row.segments_json) as ArgumentSegmentExtraction[];
    if (!plan || !Array.isArray(plan.chunks) || !Array.isArray(segments)) return null;
    const rootPlanRaw = row.root_plan_json ? JSON.parse(row.root_plan_json) : plan;
    const rootPlan =
      rootPlanRaw && Array.isArray((rootPlanRaw as ArgumentChunkPlan).chunks)
        ? (rootPlanRaw as ArgumentChunkPlan)
        : plan;
    let pending: ArgumentExtractWorkItem[] = [];
    try {
      const parsedPending = JSON.parse(row.pending_json || '[]') as unknown;
      if (Array.isArray(parsedPending)) pending = parsedPending as ArgumentExtractWorkItem[];
    } catch {
      pending = [];
    }
    if (pending.length === 0 && segments.length < plan.chunks.length) {
      pending = plan.chunks.slice(segments.length).map((chunk) => ({
        chunk,
        budget: Number(row.max_input_chars) || 36000,
        depth: 0,
        path: String(chunk.index)
      }));
    }
    let adaptiveSplits: ArgumentAdaptiveChunkSplitEvent[] = [];
    try {
      const parsedAdaptive = JSON.parse(row.adaptive_json || '[]') as unknown;
      if (Array.isArray(parsedAdaptive)) adaptiveSplits = parsedAdaptive as ArgumentAdaptiveChunkSplitEvent[];
    } catch {
      adaptiveSplits = [];
    }
    return {
      taskId: row.task_id,
      documentId: row.document_id,
      revision: row.revision,
      parserVersion: row.parser_version,
      maxInputChars: Number(row.max_input_chars) || 36000,
      promptVersion: row.prompt_version,
      replaceExisting: Number(row.replace_existing) === 1,
      rootPlan,
      plan,
      pending,
      adaptiveSplits,
      segments,
      updated: row.updated
    };
  } catch {
    return null;
  }
}

export function deleteExtractCheckpoint(db: DatabaseSync, taskId: string): boolean {
  const result = db.prepare('DELETE FROM argument_extract_checkpoints WHERE task_id = ?').run(taskId);
  return Number(result.changes ?? 0) > 0;
}

/** 找某篇文献最近的可恢复检查点（用户重新点抽取时从已完成叶子段续跑）。 */
export function findExtractCheckpointByDocument(
  db: DatabaseSync,
  documentId: string
): { taskId: string; checkpoint: ArgumentExtractCheckpoint } | null {
  assertDocumentId(documentId);
  const row = db
    .prepare('SELECT task_id FROM argument_extract_checkpoints WHERE document_id = ? ORDER BY updated DESC LIMIT 1')
    .get(documentId) as { task_id?: unknown } | undefined;
  if (!row || typeof row.task_id !== 'string') return null;
  const checkpoint = getExtractCheckpoint(db, row.task_id);
  return checkpoint ? { taskId: row.task_id, checkpoint } : null;
}

/**
 * 任务记录 TTL 清理：只删已终结（done/failed）且超过保留天数的任务；running 永不在此清理。
 * 默认保留 30 天，便于页面/排障回看最近任务；返回删除条数。
 */
export function pruneTasks(
  db: DatabaseSync,
  options: { olderThanDays?: number; now?: Date } = {}
): number {
  const days = Math.max(1, Math.floor(options.olderThanDays ?? 30));
  const cutoff = new Date((options.now ?? new Date()).getTime() - days * 24 * 60 * 60 * 1000).toISOString();
  db.prepare(
    `DELETE FROM argument_extract_checkpoints
     WHERE task_id IN (
       SELECT task_id FROM argument_tasks WHERE status IN ('done','failed') AND updated < ?
     )`
  ).run(cutoff);
  const result = db
    .prepare("DELETE FROM argument_tasks WHERE status IN ('done','failed') AND updated < ?")
    .run(cutoff);
  // 无对应任务的孤儿检查点不长期保留（不触碰仍有任务记录的 running 续跑点）。
  db.prepare(
    'DELETE FROM argument_extract_checkpoints WHERE task_id NOT IN (SELECT task_id FROM argument_tasks)'
  ).run();
  return Number(result.changes ?? 0);
}

/** 重新抽取前归档旧记录（只增；不覆盖既有历史）。 */
export function archiveRecord(db: DatabaseSync, record: ArgumentRecord, reason: string): void {
  assertDocumentId(record.documentId);
  const now = new Date().toISOString();
  const payload = { ...record, updated: now };
  db.prepare('INSERT INTO argument_record_history(document_id, payload, status, reason, archived) VALUES (?, ?, ?, ?, ?)').run(
    record.documentId,
    JSON.stringify(payload),
    record.status === 'reviewed' || record.status === 'not_applicable' ? record.status : 'candidate',
    reason,
    now
  );
}

export function listRecordHistory(db: DatabaseSync, documentId: string): ArgumentRecordHistoryEntry[] {
  assertDocumentId(documentId);
  const rows = db
    .prepare('SELECT id, document_id, payload, status, reason, archived FROM argument_record_history WHERE document_id = ? ORDER BY id DESC')
    .all(documentId) as unknown as Array<{ id: number; document_id: string; payload: string; status: string; reason: string; archived: string }>;
  const out: ArgumentRecordHistoryEntry[] = [];
  for (const row of rows) {
    try {
      out.push({
        id: Number(row.id),
        documentId: row.document_id,
        status: row.status,
        reason: row.reason,
        archived: row.archived,
        payload: { ...(JSON.parse(row.payload) as ArgumentRecord), documentId: row.document_id, updated: row.archived }
      });
    } catch {
      // 忽略损坏归档，不阻断列表
    }
  }
  return out;
}

/**
 * 恢复记录历史版本：把历史快照写回为当前记录的候选（所有 step 重置 candidate），恢复前先归档当前记录。
 * 路由层负责先按当前原文块校验历史快照（锚点/revision），此处只做存储事务；历史只增。
 */
export function restoreRecordVersion(db: DatabaseSync, documentId: string, historyId: number): ArgumentRecord {
  assertDocumentId(documentId);
  const entry = listRecordHistory(db, documentId).find((item) => item.id === historyId);
  if (!entry) throw new Error('该文献的历史版本不存在');
  const current = getRecord(db, documentId);
  if (current) archiveRecord(db, current, '恢复历史版本前归档');
  const restored: ArgumentRecord = {
    ...entry.payload,
    documentId,
    status: 'candidate',
    steps: (Array.isArray(entry.payload.steps) ? entry.payload.steps : []).map((step) => ({
      ...step,
      status: 'candidate' as const
    }))
  };
  delete restored.stale;
  delete restored.staleReason;
  return saveRecord(db, restored);
}
