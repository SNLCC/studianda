import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ArgumentClusterCreateInput,
  ArgumentClusterLogEntry,
  ArgumentClusterMember,
  ArgumentClusterMemberInput,
  ArgumentClusterProfile,
  ArgumentClusterRecord,
  ArgumentClusterSplitInput,
  ArgumentClusterStatus,
  ArgumentClusterSummary,
  ArgumentClusterUpdateInput,
  ArgumentRecord,
  ArgumentStep
} from '@studianda/shared';
import { withTransaction } from './transactions.js';
import { evaluateClusterPublishGate } from '../argument-model/gates.js';
import {
  clusterMemberIssues,
  clusterStaleInfo,
  decorateClusterDependencies,
  recordSourceIssues,
  summarizeDependencyReasons,
  type ArgumentSourceStampProvider
} from '../argument-model/dependencies.js';
import { migrateRouteClusterReferences } from './argument-routes.js';

/**
 * 论证建模 P2 类型层（schema 56，探索性）：环节类型簇、成员与演化日志。
 *
 * 状态机（简化）：candidate → reviewed（人工通过）→ 编辑/合并/拆分/成员变更 → candidate 重新审阅；
 * merged 的源簇保留为历史，成员迁入目标簇。只存本机；路线（P3）与 agent 取用未实现。
 */

interface ClusterRow {
  id: string;
  kind: string;
  name: string;
  definition: string;
  inclusion: string;
  exclusion: string;
  profile: string;
  scope: string;
  status: string;
  version: number;
  aliases: string;
  created: string;
  updated: string;
}

function normalizeStatus(value: unknown): ArgumentClusterStatus {
  return value === 'reviewed' || value === 'merged' || value === 'deprecated' ? value : 'candidate';
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeProfile(raw: unknown): ArgumentClusterProfile {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const source = raw as Record<string, unknown>;
  const out: ArgumentClusterProfile = {};
  for (const key of ['dialecticalFunction', 'inferenceForm', 'materialKind', 'targetKind', 'criticalQuestions'] as const) {
    const list = Array.isArray(source[key]) ? (source[key] as unknown[]).map((item) => String(item).trim()).filter(Boolean) : [];
    if (list.length > 0) out[key] = list;
  }
  if (typeof source.notes === 'string' && source.notes.trim()) out.notes = source.notes.trim();
  return out;
}

function getRow(db: DatabaseSync, id: string): ClusterRow | undefined {
  return db.prepare('SELECT * FROM argument_clusters WHERE id = ?').get(id) as unknown as ClusterRow | undefined;
}

function recordMap(db: DatabaseSync): Map<string, ArgumentRecord> {
  const map = new Map<string, ArgumentRecord>();
  const rows = db.prepare('SELECT document_id, payload FROM argument_records').all() as unknown as Array<{ document_id: string; payload: string }>;
  for (const row of rows) {
    try {
      map.set(row.document_id, JSON.parse(row.payload) as ArgumentRecord);
    } catch {
      // 损坏记录不阻断簇读取
    }
  }
  return map;
}

function enrichMember(
  input: ArgumentClusterMemberInput,
  records: Map<string, ArgumentRecord>
): ArgumentClusterMember {
  const record = records.get(input.documentId);
  const step: ArgumentStep | undefined = record?.steps.find((item) => item.id === input.stepId);
  const anchor = step?.anchors[0];
  return {
    documentId: input.documentId,
    stepId: input.stepId,
    ...(record?.title ? { paperTitle: record.title } : {}),
    ...(step ? { stepSummary: step.summary } : {}),
    ...(anchor ? { anchorQuote: anchor.quote, anchorPage: anchor.page } : {}),
    ...(step?.status ? { stepStatus: step.status } : {})
  };
}

function log(db: DatabaseSync, clusterId: string, action: string, detail: string): void {
  db.prepare('INSERT INTO argument_cluster_log(cluster_id, action, detail, actor) VALUES (?, ?, ?, ?)').run(
    clusterId,
    action,
    detail,
    'curator'
  );
}

/** 列出簇摘要（按更新时间倒序）。 */
export function listClusters(db: DatabaseSync, sourceStamp?: ArgumentSourceStampProvider): ArgumentClusterSummary[] {
  const rows = db.prepare('SELECT * FROM argument_clusters ORDER BY updated DESC, created DESC').all() as unknown as ClusterRow[];
  return rows.map((row) => {
    const members = db
      .prepare('SELECT document_id, step_id FROM argument_cluster_members WHERE cluster_id = ?')
      .all(row.id) as unknown as Array<{ document_id: string; step_id: string }>;
    const dependency = clusterStaleInfo(db, row.id, sourceStamp);
    return {
      id: row.id,
      name: row.name,
      definition: row.definition,
      status: normalizeStatus(row.status),
      version: row.version,
      memberCount: members.length,
      distinctPapers: new Set(members.map((m) => m.document_id)).size,
      ...(dependency.stale
        ? { stale: true, staleReason: summarizeDependencyReasons(dependency.reasons) }
        : {}),
      updated: row.updated
    };
  });
}

/** 读单个簇（含成员证据与当前记录对齐）；不存在返回 null。 */
export function getCluster(
  db: DatabaseSync,
  id: string,
  sourceStamp?: ArgumentSourceStampProvider
): ArgumentClusterRecord | null {
  const row = getRow(db, id);
  if (!row) return null;
  const records = recordMap(db);
  const memberRows = db
    .prepare('SELECT document_id, step_id FROM argument_cluster_members WHERE cluster_id = ? ORDER BY document_id, step_id')
    .all(id) as unknown as Array<{ document_id: string; step_id: string }>;
  const record: ArgumentClusterRecord = {
    id: row.id,
    kind: 'step',
    name: row.name,
    definition: row.definition,
    inclusion: row.inclusion,
    exclusion: row.exclusion,
    profile: parseJson<ArgumentClusterProfile>(row.profile, {}),
    scope: row.scope,
    status: normalizeStatus(row.status),
    version: row.version,
    aliases: parseJson<string[]>(row.aliases, []),
    members: memberRows.map((member) => enrichMember({ documentId: member.document_id, stepId: member.step_id }, records)),
    createdAt: row.created,
    updatedAt: row.updated
  };
  return decorateClusterDependencies(db, record, sourceStamp);
}

/** 已审阅环节清单（只包含 step.status==='reviewed'；用于候选簇归纳输入，不读未审步骤）。 */
export function listReviewedSteps(
  db: DatabaseSync,
  sourceStamp?: ArgumentSourceStampProvider
): Array<{
  documentId: string;
  stepId: string;
  paperTitle: string;
  summary: string;
  anchorQuote: string;
  anchorPage?: number;
  facets: ArgumentStep['facets'];
}> {
  const out: Array<{
    documentId: string;
    stepId: string;
    paperTitle: string;
    summary: string;
    anchorQuote: string;
    anchorPage?: number;
    facets: ArgumentStep['facets'];
  }> = [];
  const rows = db.prepare('SELECT document_id, payload FROM argument_records').all() as unknown as Array<{ document_id: string; payload: string }>;
  for (const row of rows) {
    let record: ArgumentRecord;
    try {
      record = JSON.parse(row.payload) as ArgumentRecord;
    } catch {
      continue;
    }
    if (recordSourceIssues(record, sourceStamp).length > 0) continue;
    for (const step of record.steps ?? []) {
      if (step.status !== 'reviewed') continue;
      const anchor = step.anchors[0];
      if (!anchor) continue;
      out.push({
        documentId: row.document_id,
        stepId: step.id,
        paperTitle: record.title,
        summary: step.summary,
        anchorQuote: anchor.quote,
        ...(anchor.page !== undefined ? { anchorPage: anchor.page } : {}),
        facets: step.facets
      });
    }
  }
  return out;
}

function validMembers(db: DatabaseSync, members: ArgumentClusterMemberInput[] | undefined): ArgumentClusterMemberInput[] {
  const records = recordMap(db);
  const out: ArgumentClusterMemberInput[] = [];
  const seen = new Set<string>();
  for (const member of members ?? []) {
    if (!member || typeof member.documentId !== 'string' || typeof member.stepId !== 'string') continue;
    const key = `${member.documentId}::${member.stepId}`;
    if (seen.has(key)) continue;
    const record = records.get(member.documentId);
    if (!record || !record.steps.some((step) => step.id === member.stepId)) {
      throw new Error(`成员步骤不存在：${member.documentId} / ${member.stepId}`);
    }
    seen.add(key);
    out.push({ documentId: member.documentId, stepId: member.stepId });
  }
  return out;
}

export function createCluster(
  db: DatabaseSync,
  input: ArgumentClusterCreateInput,
  sourceStamp?: ArgumentSourceStampProvider
): ArgumentClusterRecord {
  const name = String(input.name ?? '').trim();
  if (!name) throw new Error('簇名称不能为空');
  const members = validMembers(db, input.members);
  const id = `c_${randomUUID()}`;
  const now = new Date().toISOString();
  const profile = normalizeProfile(input.profile);
  return withTransaction(db, () => {
    db.prepare(
      `INSERT INTO argument_clusters(id, kind, name, definition, inclusion, exclusion, profile, scope, status, version, aliases, created, updated)
       VALUES (?, 'step', ?, ?, ?, ?, ?, ?, 'candidate', 1, '[]', ?, ?)`
    ).run(
      id,
      name,
      String(input.definition ?? '').trim(),
      String(input.inclusion ?? '').trim(),
      String(input.exclusion ?? '').trim(),
      JSON.stringify(profile),
      String(input.scope ?? '').trim(),
      now,
      now
    );
    const insertMember = db.prepare('INSERT OR IGNORE INTO argument_cluster_members(cluster_id, document_id, step_id) VALUES (?, ?, ?)');
    for (const member of members) insertMember.run(id, member.documentId, member.stepId);
    log(db, id, 'create', `创建候选簇「${name}」，成员 ${members.length} 条`);
    return getCluster(db, id, sourceStamp)!;
  });
}

/**
 * 更新簇字段或状态。
 * - 语义字段（名称/定义/纳入/排除/分面/范围）变化：版本 +1；若原为 reviewed 则回到 candidate（须重新审阅）；
 * - status='reviewed'（通过）：要求名称、定义非空且至少 1 条成员；status='deprecated' 直接标记；
 * - 其他状态值不接受（merged 只能由合并产生）。
 */
export function updateCluster(
  db: DatabaseSync,
  id: string,
  input: ArgumentClusterUpdateInput,
  sourceStamp?: ArgumentSourceStampProvider
): ArgumentClusterRecord {
  const row = getRow(db, id);
  if (!row) throw new Error('类型簇不存在');
  const semanticKeys = ['name', 'definition', 'inclusion', 'exclusion', 'profile', 'scope'] as const;
  let changed = false;
  const next = {
    name: input.name !== undefined ? String(input.name).trim() : row.name,
    definition: input.definition !== undefined ? String(input.definition).trim() : row.definition,
    inclusion: input.inclusion !== undefined ? String(input.inclusion).trim() : row.inclusion,
    exclusion: input.exclusion !== undefined ? String(input.exclusion).trim() : row.exclusion,
    profile: input.profile !== undefined ? JSON.stringify(normalizeProfile(input.profile)) : row.profile,
    scope: input.scope !== undefined ? String(input.scope).trim() : row.scope
  };
  for (const key of semanticKeys) {
    if (next[key] !== row[key]) changed = true;
  }
  if (input.name !== undefined && !next.name) throw new Error('簇名称不能为空');
  let status = normalizeStatus(row.status);
  let action = 'update';
  if (input.status !== undefined) {
    const requested = normalizeStatus(input.status);
    if (input.status !== requested && input.status !== 'deprecated') {
      throw new Error('不支持的簇状态');
    }
    if (requested === 'reviewed') {
      const memberRows = db
        .prepare('SELECT document_id, step_id FROM argument_cluster_members WHERE cluster_id = ?')
        .all(id) as unknown as Array<{ document_id: string; step_id: string }>;
      const gate = evaluateClusterPublishGate({
        name: next.name,
        definition: next.definition,
        members: memberRows.map((row) => ({ documentId: row.document_id, stepId: row.step_id }))
      });
      if (!gate.passed) {
        throw new Error(
          `通过为受控簇未达门槛：${gate.checks
            .filter((check) => !check.pass)
            .map((check) => `${check.label}（${check.detail}）`)
            .join('；')}`
        );
      }
      const dependencyIssues = clusterMemberIssues(
        db,
        memberRows.map((member) => ({ documentId: member.document_id, stepId: member.step_id })),
        sourceStamp
      );
      if (dependencyIssues.length > 0) {
        throw new Error(
          `通过为受控簇未达门槛：成员依赖未就绪（${summarizeDependencyReasons(dependencyIssues, 2)}）；请先重新审阅/校验对应实例`
        );
      }
      status = 'reviewed';
      action = 'approve';
    } else if (requested === 'deprecated') {
      status = 'deprecated';
      action = 'deprecate';
    } else {
      throw new Error('只有通过（reviewed）或废弃（deprecated）可由页面直接设置');
    }
  } else if (changed && row.status === 'reviewed') {
    status = 'candidate';
    action = 'update-reopen';
  }
  if (input.name === undefined && input.definition === undefined && row.status === 'reviewed' && status === 'reviewed' && !changed && input.status === 'reviewed') {
    throw new Error('该簇已经是受控状态');
  }
  const version = row.version + 1;
  const now = new Date().toISOString();
  return withTransaction(db, () => {
    db.prepare(
      `UPDATE argument_clusters SET name=?, definition=?, inclusion=?, exclusion=?, profile=?, scope=?, status=?, version=?, updated=? WHERE id=?`
    ).run(next.name, next.definition, next.inclusion, next.exclusion, next.profile, next.scope, status, version, now, id);
    log(db, id, action, changed ? '字段修改并生成新版本' : `状态变更 → ${status}`);
    return getCluster(db, id, sourceStamp)!;
  });
}

/** 合并 A → B：A 的成员迁入 B；A 置 merged 留作历史；B 版本 +1 并回到 candidate 重新审阅。 */
export function mergeClusters(
  db: DatabaseSync,
  sourceId: string,
  targetId: string,
  sourceStamp?: ArgumentSourceStampProvider
): ArgumentClusterRecord {
  if (sourceId === targetId) throw new Error('不能把簇合并到自身');
  const source = getRow(db, sourceId);
  const target = getRow(db, targetId);
  if (!source || !target) throw new Error('源簇或目标簇不存在');
  if (normalizeStatus(source.status) === 'merged' || normalizeStatus(target.status) === 'merged') {
    throw new Error('已合并的簇不能再次参与合并');
  }
  const now = new Date().toISOString();
  return withTransaction(db, () => {
    db.prepare(
      `INSERT OR IGNORE INTO argument_cluster_members(cluster_id, document_id, step_id)
       SELECT ?, document_id, step_id FROM argument_cluster_members WHERE cluster_id = ?`
    ).run(targetId, sourceId);
    db.prepare('DELETE FROM argument_cluster_members WHERE cluster_id = ?').run(sourceId);
    const targetAliases = parseJson<string[]>(target.aliases, []);
    if (!targetAliases.includes(source.name)) targetAliases.push(source.name);
    db.prepare('UPDATE argument_clusters SET status = ?, updated = ? WHERE id = ?').run('merged', now, sourceId);
    db.prepare(
      'UPDATE argument_clusters SET status = ?, version = ?, aliases = ?, updated = ? WHERE id = ?'
    ).run('candidate', target.version + 1, JSON.stringify(targetAliases), now, targetId);
    // 路线引用迁移：源簇并入目标簇后，所有引用源簇的节点改指目标簇；路线保留内容但回到候选待重审，
    // 以免旧的 reviewed/recommended 状态继续对应旧簇或悬空引用。
    const migratedRouteIds = migrateRouteClusterReferences(db, sourceId, targetId, now);
    log(db, sourceId, 'merge-source', `并入 ${targetId}（${target.name}）`);
    log(
      db,
      targetId,
      'merge-target',
      `接收 ${sourceId}（${source.name}）的成员；回到候选待重审` +
        (migratedRouteIds.length > 0 ? `；已将 ${migratedRouteIds.length} 条路线的簇引用迁移到本簇并降为候选待重审` : '')
    );
    return getCluster(db, targetId, sourceStamp)!;
  });
}

/** 拆分：从源簇选中成员移入新候选簇；源簇版本 +1 并回到 candidate。 */
export function splitCluster(
  db: DatabaseSync,
  sourceId: string,
  input: ArgumentClusterSplitInput,
  sourceStamp?: ArgumentSourceStampProvider
): ArgumentClusterRecord {
  const source = getRow(db, sourceId);
  if (!source) throw new Error('源簇不存在');
  const name = String(input?.name ?? '').trim();
  if (!name) throw new Error('新簇名称不能为空');
  const definition = String(input?.definition ?? '').trim();
  const chosen = validMembers(db, input.members);
  if (chosen.length === 0) throw new Error('拆分至少需要选择 1 条成员');
  const currentMembers = db
    .prepare('SELECT document_id, step_id FROM argument_cluster_members WHERE cluster_id = ?')
    .all(sourceId) as unknown as Array<{ document_id: string; step_id: string }>;
  const currentKeys = new Set(currentMembers.map((m) => `${m.document_id}::${m.step_id}`));
  for (const member of chosen) {
    if (!currentKeys.has(`${member.documentId}::${member.stepId}`)) {
      throw new Error(`成员不在源簇中：${member.documentId} / ${member.stepId}`);
    }
  }
  const id = `c_${randomUUID()}`;
  const now = new Date().toISOString();
  const profile = normalizeProfile(input.profile ?? parseJson(source.profile, {}));
  return withTransaction(db, () => {
    db.prepare(
      `INSERT INTO argument_clusters(id, kind, name, definition, inclusion, exclusion, profile, scope, status, version, aliases, created, updated)
       VALUES (?, 'step', ?, ?, ?, ?, ?, ?, 'candidate', 1, ?, ?, ?)`
    ).run(
      id,
      name,
      definition,
      String(input.inclusion ?? '').trim(),
      String(input.exclusion ?? '').trim(),
      JSON.stringify(profile),
      String(input.scope ?? source.scope ?? '').trim(),
      JSON.stringify([source.name]),
      now,
      now
    );
    const del = db.prepare('DELETE FROM argument_cluster_members WHERE cluster_id = ? AND document_id = ? AND step_id = ?');
    const ins = db.prepare('INSERT OR IGNORE INTO argument_cluster_members(cluster_id, document_id, step_id) VALUES (?, ?, ?)');
    for (const member of chosen) {
      del.run(sourceId, member.documentId, member.stepId);
      ins.run(id, member.documentId, member.stepId);
    }
    db.prepare('UPDATE argument_clusters SET status = ?, version = ?, updated = ? WHERE id = ?').run(
      'candidate',
      source.version + 1,
      now,
      sourceId
    );
    log(db, sourceId, 'split-source', `拆出 ${chosen.length} 条成员到新簇「${name}」(${id})；回到候选待重审`);
    log(db, id, 'split-new', `由 ${sourceId}（${source.name}）拆出；候选`);
    return getCluster(db, id, sourceStamp)!;
  });
}

export function deleteClusterForTests(db: DatabaseSync, id: string): boolean {
  const result = db.prepare('DELETE FROM argument_clusters WHERE id = ?').run(id);
  db.prepare('DELETE FROM argument_cluster_members WHERE cluster_id = ?').run(id);
  db.prepare('DELETE FROM argument_cluster_log WHERE cluster_id = ?').run(id);
  return Number(result.changes ?? 0) > 0;
}

export function clusterLog(db: DatabaseSync, id: string): ArgumentClusterLogEntry[] {
  return db
    .prepare('SELECT action, detail, created FROM argument_cluster_log WHERE cluster_id = ? ORDER BY id DESC')
    .all(id) as unknown as ArgumentClusterLogEntry[];
}
