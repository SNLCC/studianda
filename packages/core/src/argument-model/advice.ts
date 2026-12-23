import type {
  ArgumentAdviceCluster,
  ArgumentAdviceExample,
  ArgumentAdviceLookup,
  ArgumentAdviceRoutePacket,
  ArgumentRouteRecord
} from '@studianda/shared';
import type { Store } from '../store.js';

/**
 * G6 论证建议交付契约 v0（只读守卫 + 路线包组装；探索性）。
 *
 * 取用条件（全部满足才可进入候选供 agent 参考）：
 * 1. 路线 status='reviewed' 且 quality='recommended'；
 * 2. 当前路线内容有 passed 的 holdout + adoption 评估（evaluation readiness.recommendable）；
 * 3. 路线节点引用的全部类型簇当前仍为 reviewed。
 * 只从 status='reviewed' 的实例步骤取示例锚点；候选/驳回步骤、未受控簇、仅记录路线一律不出现在包中。
 * 注意：此模块只定义契约与只读取数，不接实际 agent/写作助手；迁移到用户话题必须标为 agent 推断。
 */

export const ARGUMENT_ADVICE_CONTRACT_VERSION = 'argument-advice-v0' as const;
export const ARGUMENT_ADVICE_TRANSFER_NOTICE =
  '库内路线与簇是归纳性建议，不是已证成的结论；把路线套用到用户话题属于 agent 推断，必须标明迁移、不得冒充库内事实或可靠性结论。';
export const ARGUMENT_ADVICE_NO_MATCH_DISCLAIMER =
  '本机论证库中当前没有同时满足“已发布 + 可推荐 + 留出/采纳验证就绪 + 引用受控簇”的路线；请明说没有库内匹配，退回一般论证常识并标明“非库内模型”，不得编造路线、出处或材料。';

const MAX_EXAMPLES_PER_CLUSTER = 3;

function usedClusterIds(route: ArgumentRouteRecord): string[] {
  return [...new Set(route.nodes.map((node) => node.clusterId).filter((id): id is string => Boolean(id)))];
}

export interface ArgumentAdviceEligibility {
  eligible: boolean;
  reason?: string;
}

export function checkArgumentRouteAdviceEligibility(store: Store, routeId: string): ArgumentAdviceEligibility {
  const route = store.getArgumentRoute(routeId);
  if (!route) return { eligible: false, reason: '路线不存在' };
  if (route.status !== 'reviewed') return { eligible: false, reason: '路线尚未通过发布' };
  if (route.quality !== 'recommended') return { eligible: false, reason: '路线质量等级不是可推荐（仅记录项不进 agent 取用面）' };
  if (route.stale) {
    return { eligible: false, reason: `路线依赖已失效：${route.staleReason ?? '引用的簇或验证记录不再有效'}` };
  }
  let evaluationState;
  try {
    evaluationState = store.getArgumentRouteEvaluationState(routeId);
  } catch {
    return { eligible: false, reason: '无法读取路线的验证/采纳记录' };
  }
  if (!evaluationState.readiness.recommendable) {
    return { eligible: false, reason: '当前路线内容缺少通过的留出验证与库主采纳记录（结构门槛不足以进入 agent）' };
  }
  const clusterIds = usedClusterIds(route);
  if (clusterIds.length === 0) return { eligible: false, reason: '路线没有引用任何受控类型簇' };
  for (const clusterId of clusterIds) {
    const cluster = store.getArgumentCluster(clusterId);
    if (!cluster) return { eligible: false, reason: `路线引用的类型簇不存在：${clusterId}` };
    if (cluster.stale) return { eligible: false, reason: `路线引用的类型簇依赖已失效：${cluster.name}` };
    if (cluster.status !== 'reviewed') return { eligible: false, reason: `路线引用的类型簇当前未受控：${cluster.name}` };
  }
  return { eligible: true };
}

function buildClusterAdvice(store: Store, clusterId: string): ArgumentAdviceCluster | null {
  const cluster = store.getArgumentCluster(clusterId);
  if (!cluster || cluster.status !== 'reviewed' || cluster.stale) return null;
  const examples: ArgumentAdviceExample[] = [];
  for (const member of cluster.members) {
    if (examples.length >= MAX_EXAMPLES_PER_CLUSTER) break;
    const record = store.getArgumentRecord(member.documentId);
    const step = record?.steps.find((item) => item.id === member.stepId);
    // 仅取已审阅实例的锚点原文；步骤后来被退回/驳回则不作为示例。
    if (!record || !step || step.status !== 'reviewed') continue;
    const anchor = step.anchors[0];
    if (!anchor) continue;
    examples.push({
      documentId: member.documentId,
      ...(record.title ? { paperTitle: record.title } : {}),
      stepId: member.stepId,
      stepSummary: step.summary,
      ...(typeof anchor.page === 'number' ? { anchorPage: anchor.page } : {}),
      anchorQuote: anchor.quote
    });
  }
  return {
    clusterId: cluster.id,
    name: cluster.name,
    definition: cluster.definition,
    criticalQuestions: [...(cluster.profile?.criticalQuestions ?? [])],
    examples
  };
}

/** 组装一条路线的 agent 可读包；不满足取用条件返回 null（不抛错、不泄出未受控内容）。 */
export function buildArgumentAdviceRoutePacket(store: Store, routeId: string): ArgumentAdviceRoutePacket | null {
  if (!checkArgumentRouteAdviceEligibility(store, routeId).eligible) return null;
  const route = store.getArgumentRoute(routeId)!;
  const clusterIds = usedClusterIds(route);
  const clusters: ArgumentAdviceCluster[] = [];
  for (const clusterId of clusterIds) {
    const clusterAdvice = buildClusterAdvice(store, clusterId);
    if (!clusterAdvice) return null;
    clusters.push(clusterAdvice);
  }
  const instanceDocumentIds = [...new Set(clusters.flatMap((cluster) => cluster.examples.map((example) => example.documentId)))];
  return {
    routeId: route.id,
    version: route.version,
    name: route.name,
    definition: route.definition,
    questionType: route.questionType,
    targetType: route.targetType,
    scope: route.scope,
    nodes: route.nodes.map((node) => ({
      id: node.id,
      label: node.label,
      ...(node.role ? { role: node.role } : {}),
      ...(node.clusterId ? { clusterId: node.clusterId } : {}),
      ...(node.clusterName ? { clusterName: node.clusterName } : {})
    })),
    edges: route.edges.map((edge) => ({
      from: edge.from,
      to: edge.to,
      ...(edge.label ? { label: edge.label } : {}),
      ...(edge.groupType ? { groupType: edge.groupType } : {})
    })),
    materials: [...route.materials],
    criticalQuestions: [...route.criticalQuestions],
    failureModes: [...route.failureModes],
    conditions: [...route.conditions],
    clusters,
    evidenceDocumentCount: route.evidence.documentIds.length,
    provenance: {
      source: 'argument_route_library',
      routeId: route.id,
      routeVersion: route.version,
      clusterIds,
      instanceDocumentIds
    }
  };
}

/** 列出符合取用条件的全部路线包；可只取一条或按 targetType 精确过滤。 */
export function listArgumentAdviceRoutePackets(
  store: Store,
  options: { routeId?: string; targetType?: string } = {}
): ArgumentAdviceRoutePacket[] {
  const packets: ArgumentAdviceRoutePacket[] = [];
  if (options.routeId) {
    const packet = buildArgumentAdviceRoutePacket(store, options.routeId);
    if (packet && (!options.targetType || packet.targetType === options.targetType)) packets.push(packet);
    return packets;
  }
  const summaries = store
    .listArgumentRoutes()
    .filter((summary) => summary.status === 'reviewed' && summary.quality === 'recommended' && !summary.stale);
  for (const summary of summaries) {
    const packet = buildArgumentAdviceRoutePacket(store, summary.id);
    if (!packet) continue;
    if (options.targetType && packet.targetType !== options.targetType) continue;
    packets.push(packet);
  }
  return packets;
}

/** 单条建议查询：无匹配时返回明确的 fallback 包（要求明说没有库内匹配，不编造）。 */
export function lookupArgumentAdvice(
  store: Store,
  options: { routeId?: string; targetType?: string } = {}
): ArgumentAdviceLookup {
  const packet = listArgumentAdviceRoutePackets(store, options)[0];
  if (!packet) {
    return {
      matched: false,
      contractVersion: ARGUMENT_ADVICE_CONTRACT_VERSION,
      fallback: 'generalArgumentation',
      reason: 'no_eligible_route',
      disclaimer: ARGUMENT_ADVICE_NO_MATCH_DISCLAIMER
    };
  }
  return {
    matched: true,
    contractVersion: ARGUMENT_ADVICE_CONTRACT_VERSION,
    route: packet,
    transferNotice: ARGUMENT_ADVICE_TRANSFER_NOTICE
  };
}
