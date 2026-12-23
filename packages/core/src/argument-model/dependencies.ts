import type { DatabaseSync } from 'node:sqlite';
import type {
  ArgumentClusterMemberInput,
  ArgumentClusterRecord,
  ArgumentClusterStatus,
  ArgumentRecord,
  ArgumentRouteRecord,
  ArgumentRouteStatus
} from '@studianda/shared';
import { BLOCKS_PARSER_VERSION } from '../blocks.js';

/**
 * 论证建模 G8：记录 → 类型簇 → 路线的依赖失效传播（只读计算，不改写人工审阅状态）。
 *
 * - 不从簇/路线里“偷偷删掉”失效成员或引用：仍保留原始快照供人复核；
 * - 读取时按当前记录、步骤状态与原文签名计算 stale/staleReason；
 * - 受控簇/已发布路线的 stale 必须在审阅通过、质量分级、验证登记与 agent 取用处被守卫；
 * - 簇合并时的路线引用迁移由 routes 存储在同一事务中完成（见 migrateRouteClusterReferences）。
 */

/** 返回当前原文/识别块签名（与 ArgumentRecord.revision 同口径）；null 表示当前不可读/文献已删除。 */
export type ArgumentSourceStampProvider = (documentId: string) => string | null;

const STEP_STATUS_LABEL: Record<string, string> = {
  candidate: '待审阅',
  reviewed: '已通过',
  rejected: '已驳回'
};

const CLUSTER_STATUS_LABEL: Record<ArgumentClusterStatus, string> = {
  candidate: '候选',
  reviewed: '受控',
  merged: '已合并',
  deprecated: '已废弃'
};

const ROUTE_STATUS_LABEL: Record<ArgumentRouteStatus, string> = {
  candidate: '候选',
  reviewed: '已发布',
  deprecated: '已废弃'
};

function parseRecord(raw: string): ArgumentRecord | null {
  try {
    return JSON.parse(raw) as ArgumentRecord;
  } catch {
    return null;
  }
}

/** 记录自身是否仍与当前原文/识别版本对得上（缺少版本字段的历史/测试记录不强行判定）。 */
export function recordSourceIssues(
  record: ArgumentRecord,
  sourceStamp?: ArgumentSourceStampProvider
): string[] {
  const issues: string[] = [];
  if (record.revision && sourceStamp) {
    const current = sourceStamp(record.documentId);
    if (!current) {
      issues.push('原文或识别块当前不可读（文献可能已删除或文件缺失）');
    } else if (record.revision !== current) {
      issues.push('原文或识别块已变化（revision 与当前不一致）');
    }
  }
  if (record.parserVersion && record.parserVersion !== BLOCKS_PARSER_VERSION) {
    issues.push(`内容块/解析版本已变化（记录 ${record.parserVersion}，当前 ${BLOCKS_PARSER_VERSION}）`);
  }
  return issues;
}

/** 成员步骤当前是否仍由“已审阅且来源有效”的记录支撑。 */
export function clusterMemberIssues(
  db: DatabaseSync,
  members: readonly ArgumentClusterMemberInput[],
  sourceStamp?: ArgumentSourceStampProvider
): string[] {
  const issues: string[] = [];
  if (members.length === 0) return ['没有任何成员实例（受控簇至少需要 3 条、3 篇）'];
  const recordCache = new Map<string, ArgumentRecord | null>();
  const loadRecord = (documentId: string): ArgumentRecord | null => {
    if (recordCache.has(documentId)) return recordCache.get(documentId) ?? null;
    const row = db.prepare('SELECT payload FROM argument_records WHERE document_id = ?').get(documentId) as
      | { payload: string }
      | undefined;
    const parsed = row ? parseRecord(row.payload) : null;
    recordCache.set(documentId, parsed);
    return parsed;
  };
  for (const member of members) {
    const record = loadRecord(member.documentId);
    const key = `${member.documentId}/${member.stepId}`;
    if (!record) {
      issues.push(`成员步骤所属记录不存在：${member.documentId}/${member.stepId}`);
      continue;
    }
    const step = record.steps.find((item) => item.id === member.stepId);
    if (!step) {
      issues.push(`成员步骤不存在：${member.documentId}/${member.stepId}`);
      continue;
    }
    if (step.status !== 'reviewed') {
      issues.push(
        `成员步骤已不再通过：${key}（当前${STEP_STATUS_LABEL[step.status ?? 'candidate'] ?? step.status ?? '待审阅'}）`
      );
    }
    for (const sourceIssue of recordSourceIssues(record, sourceStamp)) {
      issues.push(`成员来源失效：${key}（${sourceIssue}）`);
    }
  }
  return [...new Set(issues)];
}

/** 读取一条簇当前是否因成员/来源依赖而失效（仅对持久状态为 reviewed 的簇给出 stale）。 */
export function clusterStaleInfo(
  db: DatabaseSync,
  id: string,
  sourceStamp?: ArgumentSourceStampProvider
): { stale: boolean; reasons: string[] } {
  const row = db.prepare('SELECT status, name FROM argument_clusters WHERE id = ?').get(id) as
    | { status: string; name: string }
    | undefined;
  if (!row || row.status !== 'reviewed') return { stale: false, reasons: [] };
  const members = db
    .prepare('SELECT document_id, step_id FROM argument_cluster_members WHERE cluster_id = ?')
    .all(id) as unknown as Array<{ document_id: string; step_id: string }>;
  const issues = clusterMemberIssues(
    db,
    members.map((member) => ({ documentId: member.document_id, stepId: member.step_id })),
    sourceStamp
  );
  return { stale: issues.length > 0, reasons: issues };
}

/** 已加载的簇记录（含成员）当前依赖是否失效。 */
export function clusterRecordStaleInfo(
  db: DatabaseSync,
  cluster: Pick<ArgumentClusterRecord, 'status' | 'members'>,
  sourceStamp?: ArgumentSourceStampProvider
): { stale: boolean; reasons: string[] } {
  if (cluster.status !== 'reviewed') return { stale: false, reasons: [] };
  const issues = clusterMemberIssues(db, cluster.members, sourceStamp);
  return { stale: issues.length > 0, reasons: issues };
}

/** 给簇记录附加只读 stale 信息（不改变 status / version）。 */
export function decorateClusterDependencies(
  db: DatabaseSync,
  cluster: ArgumentClusterRecord,
  sourceStamp?: ArgumentSourceStampProvider
): ArgumentClusterRecord {
  const info = clusterRecordStaleInfo(db, cluster, sourceStamp);
  if (!info.stale) return cluster;
  return { ...cluster, stale: true, staleReason: info.reasons.join('；') };
}

/**
 * 路线依赖问题：
 * - 节点引用的簇已不存在/未受控/合并/废弃，或其成员步骤/来源已失效；
 * - 已发布路线的节点缺少受控簇引用；
 * - 已标可推荐但当前内容没有通过留出与采纳（options.recommendable=false）。
 */
export function routeDependencyIssues(
  db: DatabaseSync,
  route: Pick<ArgumentRouteRecord, 'nodes' | 'status' | 'quality'>,
  sourceStamp?: ArgumentSourceStampProvider,
  options: { recommendable?: boolean } = {}
): string[] {
  const issues: string[] = [];
  if (route.nodes.length === 0) issues.push('路线没有任何节点');
  for (const node of route.nodes) {
    if (!node.clusterId) {
      if (route.status === 'reviewed') issues.push(`节点「${node.label}」缺少受控簇引用`);
      continue;
    }
    const clusterRow = db.prepare('SELECT id, name, status FROM argument_clusters WHERE id = ?').get(node.clusterId) as
      | { id: string; name: string; status: string }
      | undefined;
    if (!clusterRow) {
      issues.push(`节点「${node.label}」引用的类型簇不存在（${node.clusterId}）`);
      continue;
    }
    const status = clusterRow.status as ArgumentClusterStatus;
    if (status !== 'reviewed') {
      issues.push(
        `节点「${node.label}」引用的类型簇「${clusterRow.name}」当前未受控（${CLUSTER_STATUS_LABEL[status] ?? status}）`
      );
      continue;
    }
    const dependency = clusterStaleInfo(db, clusterRow.id, sourceStamp);
    if (dependency.stale) {
      issues.push(
        `节点「${node.label}」引用的类型簇「${clusterRow.name}」依赖已失效（${dependency.reasons.slice(0, 2).join('；')}）`
      );
    }
  }
  if (route.status === 'reviewed' && route.quality === 'recommended' && options.recommendable === false) {
    issues.push('当前内容缺少通过的留出验证与库主采纳记录，不满足可推荐门槛');
  }
  return [...new Set(issues)];
}

/** 给路线记录附加只读 stale 信息。 */
export function decorateRouteDependencies(
  db: DatabaseSync,
  route: ArgumentRouteRecord,
  sourceStamp?: ArgumentSourceStampProvider,
  options: { recommendable?: boolean } = {}
): ArgumentRouteRecord {
  if (route.status !== 'reviewed') return route;
  const issues = routeDependencyIssues(db, route, sourceStamp, options);
  if (issues.length === 0) return route;
  return { ...route, stale: true, staleReason: issues.join('；') };
}

export function summarizeDependencyReasons(reasons: string[], max = 2): string {
  if (reasons.length === 0) return '';
  return reasons.length > max ? `${reasons.slice(0, max).join('；')}；另有 ${reasons.length - max} 项` : reasons.join('；');
}

export function routeStatusLabel(status: ArgumentRouteStatus): string {
  return ROUTE_STATUS_LABEL[status] ?? status;
}
