import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ArgumentRouteCreateInput,
  ArgumentRouteEdge,
  ArgumentRouteEvaluationDecision,
  ArgumentRouteEvaluationInput,
  ArgumentRouteEvaluationKind,
  ArgumentRouteEvaluationReadiness,
  ArgumentRouteEvaluationRecord,
  ArgumentRouteEvaluationState,
  ArgumentRouteEvidence,
  ArgumentRouteHistoryEntry,
  ArgumentRouteNode,
  ArgumentRouteQuality,
  ArgumentRouteRecord,
  ArgumentRouteStatus,
  ArgumentRouteSummary,
  ArgumentRouteUpdateInput,
  ArgumentRouteValidationCheck,
  ArgumentRouteValidationGateResult,
  ArgumentRouteValidationHoldoutCoverage,
  ArgumentRouteValidationMetrics,
  ArgumentRouteValidationExternalEvidence,
  ArgumentRouteValidationReport,
  ArgumentRouteValidationReviewInput,
  ArgumentRouteValidationReviewStatus
} from '@studianda/shared';
import { withTransaction } from './transactions.js';
import { evaluateRoutePublishGate } from '../argument-model/gates.js';
import { findRouteCycle, normalizeRouteEdgeGroup } from '../argument-model/route-graph.js';
import {
  clusterStaleInfo,
  decorateRouteDependencies,
  routeDependencyIssues,
  summarizeDependencyReasons,
  type ArgumentSourceStampProvider
} from '../argument-model/dependencies.js';

/**
 * 论证建模 P3 路线层（schema 57，探索性）：论证路线的存储与状态机。
 * 仅在页面上候选/通过发布/质量分级/编辑/废弃；路线只是受控簇的组装，不自动生成 AND/OR；
 * 不接入 agent、不进入写作助手；只存本机。
 */

interface RouteRow {
  id: string;
  name: string;
  definition: string;
  question_type: string;
  target_type: string;
  scope: string;
  status: string;
  quality: string;
  version: number;
  nodes: string;
  edges: string;
  materials: string;
  critical_questions: string;
  failure_modes: string;
  conditions: string;
  evidence: string;
  created: string;
  updated: string;
}

function parse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normStatus(value: unknown): ArgumentRouteStatus {
  return value === 'reviewed' || value === 'deprecated' ? value : 'candidate';
}
function normQuality(value: unknown): ArgumentRouteQuality {
  return value === 'recommended' ? 'recommended' : 'recordOnly';
}

function clusterIndex(db: DatabaseSync): Map<string, { name: string; status: string }> {
  const rows = db.prepare('SELECT id, name, status FROM argument_clusters').all() as unknown as Array<{ id: string; name: string; status: string }>;
  return new Map(rows.map((row) => [row.id, { name: row.name, status: row.status }]));
}

function toRecord(row: RouteRow, clusters: Map<string, { name: string; status: string }>): ArgumentRouteRecord {
  const nodes = parse<ArgumentRouteNode[]>(row.nodes, []).map((node) => {
    const cluster = node.clusterId ? clusters.get(node.clusterId) : undefined;
    return {
      ...node,
      ...(cluster ? { clusterName: cluster.name, clusterStatus: cluster.status } : {})
    };
  });
  return {
    id: row.id,
    name: row.name,
    definition: row.definition,
    questionType: row.question_type,
    targetType: row.target_type,
    scope: row.scope,
    status: normStatus(row.status),
    quality: normQuality(row.quality),
    version: row.version,
    nodes,
    edges: parse<ArgumentRouteEdge[]>(row.edges, []),
    materials: parse<string[]>(row.materials, []),
    criticalQuestions: parse<string[]>(row.critical_questions, []),
    failureModes: parse<string[]>(row.failure_modes, []),
    conditions: parse<string[]>(row.conditions, []),
    evidence: parse<ArgumentRouteEvidence>(row.evidence, { documentIds: [], clusterIds: [] }),
    createdAt: row.created,
    updatedAt: row.updated
  };
}

function getRow(db: DatabaseSync, id: string): RouteRow | undefined {
  return db.prepare('SELECT * FROM argument_routes WHERE id = ?').get(id) as unknown as RouteRow | undefined;
}

/** 路线语义内容指纹：不包含状态/质量/版本/时间；用于将验证记录绑定到“被评估的这份路线内容”。 */
function contentKeyForRow(row: RouteRow): string {
  const payload = {
    name: row.name,
    definition: row.definition,
    questionType: row.question_type,
    targetType: row.target_type,
    scope: row.scope,
    nodes: parse<ArgumentRouteNode[]>(row.nodes, []),
    edges: parse<ArgumentRouteEdge[]>(row.edges, []),
    materials: parse<string[]>(row.materials, []),
    criticalQuestions: parse<string[]>(row.critical_questions, []),
    failureModes: parse<string[]>(row.failure_modes, []),
    conditions: parse<string[]>(row.conditions, [])
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

const EVALUATION_KINDS: readonly ArgumentRouteEvaluationKind[] = ['holdout', 'quality', 'adoption'];

function evaluationStateForRow(db: DatabaseSync, row: RouteRow): ArgumentRouteEvaluationState {
  const contentKey = contentKeyForRow(row);
  const rows = db
    .prepare(
      'SELECT id, route_id, route_version, content_key, kind, decision, holdout_papers, summary, evaluator, report_id, evidence_source, created FROM argument_route_evaluations WHERE route_id = ? ORDER BY id DESC'
    )
    .all(row.id) as unknown as Array<{
    id: number;
    route_id: string;
    route_version: number;
    content_key: string;
    kind: string;
    decision: string;
    holdout_papers: number;
    summary: string;
    evaluator: string;
    report_id: number | null;
    evidence_source: string;
    created: string;
  }>;
  const items: ArgumentRouteEvaluationRecord[] = rows.map((item) => ({
    id: Number(item.id),
    routeId: item.route_id,
    routeVersion: Number(item.route_version),
    contentKey: item.content_key,
    kind: (EVALUATION_KINDS.includes(item.kind as ArgumentRouteEvaluationKind)
      ? item.kind
      : 'quality') as ArgumentRouteEvaluationKind,
    decision: (item.decision === 'passed' ? 'passed' : 'failed') as ArgumentRouteEvaluationDecision,
    summary: item.summary,
    holdoutPapers: Number(item.holdout_papers) || 0,
    evaluator: item.evaluator,
    ...(item.report_id ? { reportId: Number(item.report_id) } : {}),
    evidenceSource: item.evidence_source === 'validation_report' ? 'validation_report' : 'manual',
    created: item.created
  }));
  const passedKinds = new Set(items.filter((item) => item.contentKey === contentKey && item.decision === 'passed').map((item) => item.kind));
  const readiness: ArgumentRouteEvaluationReadiness = {
    contentKey,
    holdout: passedKinds.has('holdout'),
    adoption: passedKinds.has('adoption'),
    quality: passedKinds.has('quality'),
    recommendable: passedKinds.has('holdout') && passedKinds.has('adoption')
  };
  return { items, readiness };
}

/** 可推荐证据门槛：当前内容指纹下必须有 passed 的留出验证与库主采纳（结构性检查之外）。 */
function assertRecommendationEvidence(
  db: DatabaseSync,
  routeId: string,
  row: RouteRow,
  sourceStamp?: ArgumentSourceStampProvider
): void {
  const dependencyIssues = routeDependencyIssues(db, toRecord(row, new Map()), sourceStamp);
  if (dependencyIssues.length > 0) {
    throw new Error(`可推荐依赖已失效：${summarizeDependencyReasons(dependencyIssues, 2)}；请先重新审阅受控簇/路线`);
  }
  const state = evaluationStateForRow(db, row);
  if (!state.readiness.recommendable) {
    const missing = [!state.readiness.holdout ? '留出验证通过记录' : '', !state.readiness.adoption ? '库主采纳通过记录' : ''].filter(Boolean);
    throw new Error(`可推荐未达门槛：当前路线内容缺少${missing.join('、')}；请先在「验证与采纳」中登记（结构门槛不等于质量验证）`);
  }
  void routeId;
}

export function listRoutes(db: DatabaseSync, sourceStamp?: ArgumentSourceStampProvider): ArgumentRouteSummary[] {
  const rows = db.prepare('SELECT * FROM argument_routes ORDER BY updated DESC, created DESC').all() as unknown as RouteRow[];
  const clusters = clusterIndex(db);
  return rows.map((row) => {
    const routeRecord = toRecord(row, clusters);
    const nodes = routeRecord.nodes;
    const evidence = parse<ArgumentRouteEvidence>(row.evidence, { documentIds: [], clusterIds: [] });
    const staleIssues =
      normStatus(row.status) === 'reviewed'
        ? routeDependencyIssues(db, routeRecord, sourceStamp, {
            recommendable: evaluationStateForRow(db, row).readiness.recommendable
          })
        : [];
    return {
      id: row.id,
      name: row.name,
      definition: row.definition,
      status: normStatus(row.status),
      quality: normQuality(row.quality),
      version: row.version,
      nodeCount: nodes.length,
      paperCount: Array.isArray(evidence.documentIds) ? evidence.documentIds.length : 0,
      questionType: row.question_type,
      ...(staleIssues.length > 0 ? { stale: true, staleReason: summarizeDependencyReasons(staleIssues) } : {}),
      updated: row.updated
    };
  });
}

function decorateRow(
  db: DatabaseSync,
  row: RouteRow,
  sourceStamp?: ArgumentSourceStampProvider
): ArgumentRouteRecord {
  const route = toRecord(row, clusterIndex(db));
  return decorateRouteDependencies(db, route, sourceStamp, {
    recommendable: evaluationStateForRow(db, row).readiness.recommendable
  });
}

export function getRoute(
  db: DatabaseSync,
  id: string,
  sourceStamp?: ArgumentSourceStampProvider
): ArgumentRouteRecord | null {
  const row = getRow(db, id);
  if (!row) return null;
  return decorateRow(db, row, sourceStamp);
}

function normalizeStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => String(item).trim()).filter(Boolean) : [];
}

function normalizeNodes(db: DatabaseSync, value: unknown): ArgumentRouteNode[] {
  if (!Array.isArray(value)) return [];
  const clusters = clusterIndex(db);
  const out: ArgumentRouteNode[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const node = raw as Record<string, unknown>;
    const id = typeof node.id === 'string' ? node.id.trim() : '';
    const label = typeof node.label === 'string' ? node.label.trim() : '';
    if (!id || !label || seen.has(id)) continue;
    const clusterId = typeof node.clusterId === 'string' ? node.clusterId.trim() : '';
    if (clusterId && !clusters.has(clusterId)) throw new Error(`路线节点引用了不存在的类型簇：${clusterId}`);
    seen.add(id);
    out.push({
      id,
      label,
      ...(clusterId ? { clusterId } : {}),
      ...(typeof node.role === 'string' && node.role.trim() ? { role: node.role.trim() } : {})
    });
  }
  return out;
}

function normalizeEdges(value: unknown, nodes: ArgumentRouteNode[]): ArgumentRouteEdge[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set(nodes.map((node) => node.id));
  const out: ArgumentRouteEdge[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const edge = raw as Record<string, unknown>;
    const from = typeof edge.from === 'string' ? edge.from.trim() : '';
    const to = typeof edge.to === 'string' ? edge.to.trim() : '';
    if (!ids.has(from) || !ids.has(to) || from === to) continue;
    // 组语义只接受 SEQ/AND/OR（缺省按 SEQ）；其它自由字符串的边直接丢弃，避免把模型乱写的组语义当结构。
    const groupType = normalizeRouteEdgeGroup(edge.groupType);
    if (!groupType) continue;
    out.push({
      from,
      to,
      ...(typeof edge.label === 'string' && edge.label.trim() ? { label: edge.label.trim() } : {}),
      groupType
    });
  }
  return out;
}

function normalizeEvidence(db: DatabaseSync, value: unknown): ArgumentRouteEvidence {
  const source = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const documentIds = normalizeStringList(source.documentIds);
  const clusters = clusterIndex(db);
  const clusterIds = normalizeStringList(source.clusterIds).filter((id) => clusters.has(id));
  const notes = typeof source.notes === 'string' && source.notes.trim() ? source.notes.trim() : undefined;
  return { documentIds, clusterIds, ...(notes ? { notes } : {}) };
}

export function createRoute(
  db: DatabaseSync,
  input: ArgumentRouteCreateInput,
  sourceStamp?: ArgumentSourceStampProvider
): ArgumentRouteRecord {
  const name = String(input?.name ?? '').trim();
  if (!name) throw new Error('路线名称不能为空');
  const nodes = normalizeNodes(db, (input as { nodes?: unknown }).nodes);
  const edges = normalizeEdges((input as { edges?: unknown }).edges, nodes);
  const cycle = findRouteCycle(nodes, edges);
  if (cycle) throw new Error(`路线图存在环，无法保存：${cycle.join(' → ')}（路线必须为无环图）`);
  const id = `r_${randomUUID()}`;
  const now = new Date().toISOString();
  return withTransaction(db, () => {
    db.prepare(
      `INSERT INTO argument_routes(id, name, definition, question_type, target_type, scope, status, quality, version, nodes, edges, materials, critical_questions, failure_modes, conditions, evidence, created, updated)
       VALUES (?, ?, ?, ?, ?, ?, 'candidate', 'recordOnly', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      name,
      String(input.definition ?? '').trim(),
      String(input.questionType ?? '').trim(),
      String(input.targetType ?? '').trim(),
      String(input.scope ?? '').trim(),
      JSON.stringify(nodes),
      JSON.stringify(edges),
      JSON.stringify(normalizeStringList(input.materials)),
      JSON.stringify(normalizeStringList(input.criticalQuestions)),
      JSON.stringify(normalizeStringList(input.failureModes)),
      JSON.stringify(normalizeStringList(input.conditions)),
      JSON.stringify(normalizeEvidence(db, (input as { evidence?: unknown }).evidence)),
      now,
      now
    );
    return getRoute(db, id, sourceStamp)!;
  });
}

/**
 * 更新路线：
 * - 语义字段（名称/定义/问题类型/目标类型/范围/节点/边/材料/批评性问题/失效点/条件）变化：
 *   版本 +1；若原为 reviewed 则回到 candidate 且 quality 重置 recordOnly（须重新审阅）；
 * - status='reviewed'（通过发布）：名称、定义非空；至少 2 个节点且每个带 clusterId 的节点必须引用受控（reviewed）簇；
 *   至少 1 条边；quality 可在同一次输入中设为 recordOnly/recommended；否则默认 recordOnly；
 * - status='deprecated'：允许；其他状态值不接受；
 * - 单独 quality='recommended'：仅当前已是 reviewed 且无未复审语义改动时允许；否则报错；
 * - 任意更新版本 +1。
 */
export function updateRoute(
  db: DatabaseSync,
  id: string,
  input: ArgumentRouteUpdateInput,
  sourceStamp?: ArgumentSourceStampProvider
): ArgumentRouteRecord {
  const row = getRow(db, id);
  if (!row) throw new Error('论证路线不存在');
  const oldNodes = parse<ArgumentRouteNode[]>(row.nodes, []);
  const oldEdges = parse<ArgumentRouteEdge[]>(row.edges, []);
  const oldEvidence = parse<ArgumentRouteEvidence>(row.evidence, { documentIds: [], clusterIds: [] });
  const evaluatedEvidence = input.evidence !== undefined ? normalizeEvidence(db, input.evidence) : oldEvidence;
  const next = {
    name: input.name !== undefined ? String(input.name).trim() : row.name,
    definition: input.definition !== undefined ? String(input.definition).trim() : row.definition,
    questionType: input.questionType !== undefined ? String(input.questionType).trim() : row.question_type,
    targetType: input.targetType !== undefined ? String(input.targetType).trim() : row.target_type,
    scope: input.scope !== undefined ? String(input.scope).trim() : row.scope,
    nodes: input.nodes !== undefined ? normalizeNodes(db, input.nodes) : oldNodes,
    edges:
      input.edges !== undefined
        ? normalizeEdges(input.edges, input.nodes !== undefined ? normalizeNodes(db, input.nodes) : oldNodes)
        : oldEdges,
    materials: input.materials !== undefined ? normalizeStringList(input.materials) : parse<string[]>(row.materials, []),
    criticalQuestions:
      input.criticalQuestions !== undefined ? normalizeStringList(input.criticalQuestions) : parse<string[]>(row.critical_questions, []),
    failureModes: input.failureModes !== undefined ? normalizeStringList(input.failureModes) : parse<string[]>(row.failure_modes, []),
    conditions: input.conditions !== undefined ? normalizeStringList(input.conditions) : parse<string[]>(row.conditions, [])
  };
  if (!next.name) throw new Error('路线名称不能为空');
  // 若同时改了节点，边按新节点重新校验
  if (input.nodes !== undefined && input.edges === undefined) {
    next.edges = normalizeEdges(oldEdges, next.nodes);
  }
  const cycle = findRouteCycle(next.nodes, next.edges);
  if (cycle) throw new Error(`路线图存在环，无法保存：${cycle.join(' → ')}（路线必须为无环图）`);
  const oldSnapshot = JSON.stringify({
    name: row.name,
    definition: row.definition,
    questionType: row.question_type,
    targetType: row.target_type,
    scope: row.scope,
    nodes: oldNodes,
    edges: oldEdges,
    materials: parse<string[]>(row.materials, []),
    criticalQuestions: parse<string[]>(row.critical_questions, []),
    failureModes: parse<string[]>(row.failure_modes, []),
    conditions: parse<string[]>(row.conditions, [])
  });
  const newSnapshot = JSON.stringify(next);
  const changed = oldSnapshot !== newSnapshot;
  let status = normStatus(row.status);
  let quality = normQuality(row.quality);
  let action = 'update';

  if (input.status !== undefined) {
    if (input.status !== 'reviewed' && input.status !== 'deprecated') throw new Error('只有通过发布（reviewed）或废弃（deprecated）可由页面直接设置');
    if (input.status === 'reviewed') {
      if (normStatus(row.status) === 'reviewed' && !changed && input.quality === undefined) throw new Error('该路线已经是受控状态');
      if (!next.name || !next.definition) throw new Error('通过发布需要名称与定义');
      if (next.nodes.length < 2) throw new Error('通过发布至少需要 2 个路线节点');
      if (next.edges.length < 1) throw new Error('通过发布至少需要 1 条路线边');
      const reviewedClusters = new Set(
        (db.prepare("SELECT id FROM argument_clusters WHERE status = 'reviewed'").all() as unknown as Array<{ id: string }>)
          .map((r) => r.id)
          .filter((clusterId) => !clusterStaleInfo(db, clusterId, sourceStamp).stale)
      );
      for (const node of next.nodes) {
        if (!node.clusterId) throw new Error(`路线节点「${node.label}」缺少受控类型簇引用`);
        if (!reviewedClusters.has(node.clusterId)) throw new Error(`路线节点引用的类型簇尚未受控：${node.clusterName ?? node.clusterId}`);
      }
      status = 'reviewed';
      quality = input.quality !== undefined ? normQuality(input.quality) : 'recordOnly';
      action = 'approve-publish';
      const gate = evaluateRoutePublishGate(
        {
          name: next.name,
          definition: next.definition,
          nodes: next.nodes as ArgumentRouteNode[],
          edges: next.edges as ArgumentRouteEdge[],
          evidence: evaluatedEvidence
        },
        { quality, reviewedClusterIds: reviewedClusters }
      );
      if (!gate.passed) {
        throw new Error(
          `路线发布未达门槛：${gate.checks
            .filter((check) => !check.pass)
            .map((check) => `${check.label}（${check.detail}）`)
            .join('；')}`
        );
      }
      if (quality === 'recommended') assertRecommendationEvidence(db, id, row, sourceStamp);
    } else {
      status = 'deprecated';
      action = 'deprecate';
    }
  } else if (changed) {
    if (normStatus(row.status) === 'reviewed') {
      status = 'candidate';
      quality = 'recordOnly';
      action = 'edit-reopen';
    }
  } else if (input.quality !== undefined) {
    if (normStatus(row.status) !== 'reviewed') throw new Error('只有已通过发布的路线可以调整质量等级');
    quality = normQuality(input.quality);
    action = input.quality === 'recommended' ? 'mark-recommended' : 'mark-recordOnly';
    if (quality === 'recommended') {
      const reviewedClusters = new Set(
        (db.prepare("SELECT id FROM argument_clusters WHERE status = 'reviewed'").all() as unknown as Array<{ id: string }>)
          .map((r) => r.id)
          .filter((clusterId) => !clusterStaleInfo(db, clusterId, sourceStamp).stale)
      );
      const gate = evaluateRoutePublishGate(
        {
          name: next.name,
          definition: next.definition,
          nodes: next.nodes as ArgumentRouteNode[],
          edges: next.edges as ArgumentRouteEdge[],
          evidence: evaluatedEvidence
        },
        { quality: 'recommended', reviewedClusterIds: reviewedClusters }
      );
      if (!gate.passed) {
        throw new Error(
          `可推荐未达门槛：${gate.checks
            .filter((check) => !check.pass)
            .map((check) => `${check.label}（${check.detail}）`)
            .join('；')}`
        );
      }
      assertRecommendationEvidence(db, id, row, sourceStamp);
    }
  } else if (input.status === undefined) {
    throw new Error('没有提供任何更新字段');
  }

  const version = row.version + 1;
  const now = new Date().toISOString();
  return withTransaction(db, () => {
    archiveRouteSnapshot(db, toRecord(row, new Map()), action);
    db.prepare(
      `UPDATE argument_routes SET name=?, definition=?, question_type=?, target_type=?, scope=?, status=?, quality=?, version=?, nodes=?, edges=?, materials=?, critical_questions=?, failure_modes=?, conditions=?, evidence=?, updated=? WHERE id=?`
    ).run(
      next.name,
      next.definition,
      next.questionType,
      next.targetType,
      next.scope,
      status,
      quality,
      version,
      JSON.stringify(next.nodes),
      JSON.stringify(next.edges),
      JSON.stringify(next.materials),
      JSON.stringify(next.criticalQuestions),
      JSON.stringify(next.failureModes),
      JSON.stringify(next.conditions),
      JSON.stringify(evaluatedEvidence),
      now,
      id
    );
    return getRoute(db, id, sourceStamp)!;
  });
}

function archiveRouteSnapshot(db: DatabaseSync, route: ArgumentRouteRecord, action: string): void {
  const now = new Date().toISOString();
  db.prepare('INSERT INTO argument_route_history(route_id, version, action, payload, archived) VALUES (?, ?, ?, ?, ?)').run(
    route.id,
    route.version,
    action,
    JSON.stringify(route),
    now
  );
}

/** 路线历史（最新在前）：每次更新/发布/质量切换/废弃/恢复前都会归档当时的旧版本。 */
export function listRouteHistory(db: DatabaseSync, routeId: string): ArgumentRouteHistoryEntry[] {
  const rows = db
    .prepare('SELECT id, route_id, version, action, payload, archived FROM argument_route_history WHERE route_id = ? ORDER BY id DESC')
    .all(routeId) as unknown as Array<{ id: number; route_id: string; version: number; action: string; payload: string; archived: string }>;
  const out: ArgumentRouteHistoryEntry[] = [];
  for (const row of rows) {
    try {
      out.push({
        id: Number(row.id),
        routeId: row.route_id,
        version: Number(row.version),
        action: row.action,
        archived: row.archived,
        payload: parse<ArgumentRouteRecord>(row.payload, {} as ArgumentRouteRecord)
      });
    } catch {
      // 忽略损坏的历史快照，不阻断列表
    }
  }
  return out;
}

/**
 * 恢复历史版本：把历史快照写回为“新版本 + candidate + recordOnly”（需重新审阅发布）；
 * 恢复前把当前版本也归档；不会删除或改写历史记录；引用的类型簇必须仍存在，恢复后的图必须无环。
 */
export function restoreRouteVersion(
  db: DatabaseSync,
  routeId: string,
  historyId: number,
  sourceStamp?: ArgumentSourceStampProvider
): ArgumentRouteRecord {
  const row = getRow(db, routeId);
  if (!row) throw new Error('论证路线不存在');
  const historyRow = db
    .prepare('SELECT id, route_id, version, action, payload, archived FROM argument_route_history WHERE id = ? AND route_id = ?')
    .get(historyId, routeId) as unknown as { id: number; payload: string } | undefined;
  if (!historyRow) throw new Error('该路线的历史版本不存在');
  const payload = parse<ArgumentRouteRecord>(historyRow.payload, {} as ArgumentRouteRecord);
  const restoredNodes = normalizeNodes(db, payload.nodes);
  const restoredEdges = normalizeEdges(payload.edges, restoredNodes);
  const cycle = findRouteCycle(restoredNodes, restoredEdges);
  if (cycle) throw new Error(`历史版本的路线图存在环，无法恢复：${cycle.join(' → ')}`);
  if (!payload.name || !String(payload.name).trim()) throw new Error('历史版本缺少路线名，无法恢复');
  const version = row.version + 1;
  const now = new Date().toISOString();
  return withTransaction(db, () => {
    archiveRouteSnapshot(db, toRecord(row, new Map()), 'restore');
    db.prepare(
      `UPDATE argument_routes SET name=?, definition=?, question_type=?, target_type=?, scope=?, status='candidate', quality='recordOnly', version=?, nodes=?, edges=?, materials=?, critical_questions=?, failure_modes=?, conditions=?, evidence=?, updated=? WHERE id=?`
    ).run(
      String(payload.name).trim(),
      String(payload.definition ?? '').trim(),
      String(payload.questionType ?? '').trim(),
      String(payload.targetType ?? '').trim(),
      String(payload.scope ?? '').trim(),
      version,
      JSON.stringify(restoredNodes),
      JSON.stringify(restoredEdges),
      JSON.stringify(normalizeStringList(payload.materials)),
      JSON.stringify(normalizeStringList(payload.criticalQuestions)),
      JSON.stringify(normalizeStringList(payload.failureModes)),
      JSON.stringify(normalizeStringList(payload.conditions)),
      JSON.stringify(normalizeEvidence(db, payload.evidence)),
      now,
      routeId
    );
    return getRoute(db, routeId, sourceStamp)!;
  });
}

/**
 * 簇合并 A→B 时迁移路线节点/证据中的簇引用：
 * - 引用 A 的节点改指 B，evidence.clusterIds 同步去重替换；
 * - 旧版本先归档；路线回到 candidate / recordOnly 并版本 +1（必须在新簇与路线重新通过后才可发布/取用）；
 * - 返回被迁移的路线 id 列表。
 */
export function migrateRouteClusterReferences(
  db: DatabaseSync,
  sourceId: string,
  targetId: string,
  now: string = new Date().toISOString()
): string[] {
  const rows = db.prepare('SELECT * FROM argument_routes').all() as unknown as RouteRow[];
  const migrated: string[] = [];
  for (const row of rows) {
    const nodes = parse<ArgumentRouteNode[]>(row.nodes, []);
    if (!nodes.some((node) => node.clusterId === sourceId)) continue;
    const nextNodes = nodes.map((node) => (node.clusterId === sourceId ? { ...node, clusterId: targetId } : node));
    const oldEvidence = parse<ArgumentRouteEvidence>(row.evidence, { documentIds: [], clusterIds: [] });
    const nextEvidence: ArgumentRouteEvidence = {
      ...oldEvidence,
      clusterIds: [...new Set((oldEvidence.clusterIds ?? []).map((id) => (id === sourceId ? targetId : id)))]
    };
    archiveRouteSnapshot(db, toRecord(row, new Map()), 'migrate-cluster-merge');
    db.prepare(
      `UPDATE argument_routes
       SET nodes=?, evidence=?, status='candidate', quality='recordOnly', version=?, updated=?
       WHERE id=?`
    ).run(JSON.stringify(nextNodes), JSON.stringify(nextEvidence), row.version + 1, now, row.id);
    migrated.push(row.id);
  }
  return migrated;
}

/** 当前路线的验证/采纳记录与可推荐就绪状态（按当前内容指纹计算）。 */
export function getRouteEvaluationState(db: DatabaseSync, routeId: string): ArgumentRouteEvaluationState {
  const row = getRow(db, routeId);
  if (!row) throw new Error('论证路线不存在');
  return evaluationStateForRow(db, row);
}

/** 登记一条验证/质量/采纳记录；绑定当前路线内容指纹与版本。通过类记录要求写明依据。 */
export function createRouteEvaluation(
  db: DatabaseSync,
  routeId: string,
  input: ArgumentRouteEvaluationInput,
  sourceStamp?: ArgumentSourceStampProvider
): ArgumentRouteEvaluationRecord {
  const row = getRow(db, routeId);
  if (!row) throw new Error('论证路线不存在');
  const kind = input?.kind;
  if (!kind || !EVALUATION_KINDS.includes(kind)) throw new Error('验证类型只能是 holdout / quality / adoption');
  const decision = input?.decision;
  if (decision !== 'passed' && decision !== 'failed') throw new Error('验证结论只能是 passed / failed');
  const summary = String(input.summary ?? '').trim();
  if (!summary) throw new Error('请写明验证/采纳依据（summary 不能为空）');
  if (decision === 'passed') {
    const dependencyIssues = routeDependencyIssues(db, toRecord(row, new Map()), sourceStamp);
    if (dependencyIssues.length > 0) {
      throw new Error(`路线当前依赖已失效，不能登记通过记录：${summarizeDependencyReasons(dependencyIssues, 2)}`);
    }
  }
  const contentKey = contentKeyForRow(row);
  let reportId: number | undefined;
  if (input.reportId !== undefined) {
    const parsedReportId = Number(input.reportId);
    if (!Number.isInteger(parsedReportId) || parsedReportId <= 0) throw new Error('reportId 必须是正整数');
    const reportRow = getReportRow(db, routeId, parsedReportId);
    if (!reportRow) throw new Error('该路线的验证报告不存在');
    const report = reportFromRow(db, reportRow);
    if (report.contentKey !== contentKey) {
      throw new Error('报告绑定的路线内容已变化，请重新生成并复核报告后再登记评估');
    }
    if (report.reviewStatus !== 'accepted') {
      throw new Error('验证报告尚未经库主复核采纳，不能作为评估依据');
    }
    if (decision === 'passed') {
      if (kind === 'holdout') {
        const gate = report.gates.find((item) => item.id === 'G2.routeHoldout');
        if (gate?.status !== 'pass') throw new Error('报告未包含通过的独立读者留出评估，不能登记 holdout 通过');
      } else if (kind === 'quality') {
        const gate = report.gates.find((item) => item.id === 'G3.qualityValidity');
        if (gate?.status !== 'pass') throw new Error('报告未包含通过的质量效度证据，不能登记 quality 通过');
      } else if (kind === 'adoption') {
        const failedCheck = report.structuralChecks.find((check) => !check.pass);
        if (failedCheck) throw new Error(`报告的自动检查未通过（${failedCheck.label}），不能登记 adoption 通过`);
        const hardGate = report.gates.find((item) => item.id === 'hard.anchorIntegrity');
        if (hardGate?.status !== 'pass') throw new Error('报告的锚点硬门槛未通过，不能登记 adoption 通过');
      }
    }
    reportId = parsedReportId;
  }
  const holdoutPapers = Math.max(0, Math.floor(Number(input.holdoutPapers ?? 0) || 0));
  if (kind === 'holdout' && decision === 'passed' && holdoutPapers < 1) {
    throw new Error('留出验证通过需至少 1 篇留出文献（holdoutPapers ≥ 1）');
  }
  const evaluator = String(input.evaluator ?? '').trim() || '本机库主';
  const now = new Date().toISOString();
  const result = db
    .prepare(
      'INSERT INTO argument_route_evaluations(route_id, route_version, content_key, kind, decision, holdout_papers, summary, evaluator, report_id, evidence_source, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
      routeId,
      row.version,
      contentKey,
      kind,
      decision,
      holdoutPapers,
      summary,
      evaluator,
      reportId ?? null,
      reportId ? 'validation_report' : 'manual',
      now
    );
  return {
    id: Number(result.lastInsertRowid),
    routeId,
    routeVersion: row.version,
    contentKey,
    kind,
    decision,
    summary,
    holdoutPapers,
    evaluator,
    ...(reportId ? { reportId } : {}),
    evidenceSource: reportId ? 'validation_report' : 'manual',
    created: now
  };
}

// ---------------------------------------------------------------------------
// G8 评估闭环（schema 61）：自动验证报告 + 库主复核 + 报告支撑的评估记录
// ---------------------------------------------------------------------------

interface ReportRow {
  id: number;
  route_id: string;
  route_version: number;
  content_key: string;
  threshold_version: string;
  decision: string;
  closure_status: string;
  report_json: string;
  generated_by: string;
  review_status: string;
  review_note: string;
  reviewed_by: string;
  reviewed_at: string;
  created: string;
}

interface ReportPayload {
  gates: ArgumentRouteValidationGateResult[];
  blockers: string[];
  structuralChecks: ArgumentRouteValidationCheck[];
  metrics: ArgumentRouteValidationMetrics;
  externalEvidence?: ArgumentRouteValidationExternalEvidence;
  holdoutCoverage?: ArgumentRouteValidationHoldoutCoverage | null;
}

const EMPTY_REPORT_METRICS: ArgumentRouteValidationMetrics = {
  clusterCount: 0,
  nodeCount: 0,
  edgeCount: 0,
  reviewedMemberCount: 0,
  distinctPapers: 0,
  checkedRecordCount: 0,
  anchorsChecked: 0,
  validAnchors: 0,
  invalidAnchors: 0,
  externalEvidenceProvided: false
};

function getReportRow(db: DatabaseSync, routeId: string, reportId: number): ReportRow | undefined {
  return db
    .prepare('SELECT * FROM argument_route_validation_reports WHERE id = ? AND route_id = ?')
    .get(reportId, routeId) as unknown as ReportRow | undefined;
}

function reportFromRow(db: DatabaseSync, row: ReportRow): ArgumentRouteValidationReport {
  const payload = parse<Partial<ReportPayload>>(row.report_json, {});
  const evaluationIds = (
    db
      .prepare('SELECT id FROM argument_route_evaluations WHERE report_id = ? ORDER BY id ASC')
      .all(row.id) as unknown as Array<{ id: number }>
  ).map((item) => Number(item.id));
  const reviewStatus: ArgumentRouteValidationReviewStatus =
    row.review_status === 'accepted' || row.review_status === 'rejected' ? row.review_status : 'pending';
  return {
    id: Number(row.id),
    routeId: row.route_id,
    routeVersion: Number(row.route_version),
    contentKey: row.content_key,
    thresholdVersion: row.threshold_version,
    decision: row.decision === 'go' ? 'go' : 'no-go',
    closureStatus:
      row.closure_status === 'pass' || row.closure_status === 'fail' ? row.closure_status : 'not_measured',
    generatedBy: row.generated_by,
    created: row.created,
    gates: Array.isArray(payload.gates) ? payload.gates : [],
    blockers: Array.isArray(payload.blockers) ? payload.blockers : [],
    structuralChecks: Array.isArray(payload.structuralChecks) ? payload.structuralChecks : [],
    metrics: { ...EMPTY_REPORT_METRICS, ...(payload.metrics ?? {}) },
    reviewStatus,
    ...(row.review_note ? { reviewNote: row.review_note } : {}),
    ...(row.reviewed_by ? { reviewedBy: row.reviewed_by } : {}),
    ...(row.reviewed_at ? { reviewedAt: row.reviewed_at } : {}),
    evaluationIds,
    ...(payload.externalEvidence ? { externalEvidence: payload.externalEvidence } : {}),
    ...(payload.holdoutCoverage !== undefined ? { holdoutCoverage: payload.holdoutCoverage } : {})
  };
}

export interface SaveRouteValidationReportInput {
  thresholdVersion: string;
  decision: 'go' | 'no-go';
  closureStatus: 'pass' | 'fail' | 'not_measured';
  gates: ArgumentRouteValidationGateResult[];
  blockers: string[];
  structuralChecks: ArgumentRouteValidationCheck[];
  metrics: ArgumentRouteValidationMetrics;
  externalEvidence?: ArgumentRouteValidationExternalEvidence;
  holdoutCoverage?: ArgumentRouteValidationHoldoutCoverage | null;
  generatedBy?: string;
}

/** 保存一次自动验证报告（始终绑定当前路线内容指纹；旧报告保留供审计）。 */
export function saveRouteValidationReport(
  db: DatabaseSync,
  routeId: string,
  input: SaveRouteValidationReportInput
): ArgumentRouteValidationReport {
  const row = getRow(db, routeId);
  if (!row) throw new Error('论证路线不存在');
  const contentKey = contentKeyForRow(row);
  const generatedBy = String(input.generatedBy ?? '').trim() || '本机自动验证';
  const now = new Date().toISOString();
  const payload: ReportPayload = {
    gates: input.gates,
    blockers: input.blockers,
    structuralChecks: input.structuralChecks,
    metrics: input.metrics,
    ...(input.externalEvidence ? { externalEvidence: input.externalEvidence } : {}),
    ...(input.holdoutCoverage !== undefined ? { holdoutCoverage: input.holdoutCoverage } : {})
  };
  const result = db
    .prepare(
      `INSERT INTO argument_route_validation_reports
       (route_id, route_version, content_key, threshold_version, decision, closure_status, report_json, generated_by, review_status, review_note, reviewed_by, reviewed_at, created)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', '', '', '', ?)`
    )
    .run(
      routeId,
      row.version,
      contentKey,
      input.thresholdVersion,
      input.decision,
      input.closureStatus,
      JSON.stringify(payload),
      generatedBy,
      now
    );
  return reportFromRow(db, getReportRow(db, routeId, Number(result.lastInsertRowid))!);
}

export function listRouteValidationReports(db: DatabaseSync, routeId: string): ArgumentRouteValidationReport[] {
  if (!getRow(db, routeId)) throw new Error('论证路线不存在');
  const rows = db
    .prepare('SELECT * FROM argument_route_validation_reports WHERE route_id = ? ORDER BY id DESC')
    .all(routeId) as unknown as ReportRow[];
  return rows.map((row) => reportFromRow(db, row));
}

/** 库主复核报告：只有当前路线内容指纹对应的 accepted 报告才能支撑评估记录。 */
export function reviewRouteValidationReport(
  db: DatabaseSync,
  routeId: string,
  reportId: number,
  input: ArgumentRouteValidationReviewInput
): ArgumentRouteValidationReport {
  const row = getRow(db, routeId);
  if (!row) throw new Error('论证路线不存在');
  const reportRow = getReportRow(db, routeId, reportId);
  if (!reportRow) throw new Error('该路线的验证报告不存在');
  const decision = input?.decision;
  if (decision !== 'accepted' && decision !== 'rejected') throw new Error('复核结论只能是 accepted / rejected');
  const report = reportFromRow(db, reportRow);
  if (report.contentKey !== contentKeyForRow(row)) {
    throw new Error('报告绑定的是旧路线内容，请重新生成并复核当前内容的报告');
  }
  if (decision === 'rejected' && report.reviewStatus === 'accepted' && report.evaluationIds.length > 0) {
    throw new Error('该报告已被评估记录引用，不能退回；请先重新生成当前报告并登记新评估');
  }
  const note = String(input.note ?? '').trim();
  const evaluator = String(input.evaluator ?? '').trim() || '本机库主';
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE argument_route_validation_reports
     SET review_status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?
     WHERE id = ? AND route_id = ?`
  ).run(decision, note, evaluator, now, reportId, routeId);
  return reportFromRow(db, getReportRow(db, routeId, reportId)!);
}

export function deleteRouteForTests(db: DatabaseSync, id: string): boolean {
  const result = db.prepare('DELETE FROM argument_routes WHERE id = ?').run(id);
  return Number(result.changes ?? 0) > 0;
}
