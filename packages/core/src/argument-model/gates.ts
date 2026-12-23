import type {
  ArgumentClusterRecord,
  ArgumentRecord,
  ArgumentRouteRecord,
  DocumentBlocks
} from '@studianda/shared';
import { validateRecordAgainstBlocks } from './sanitize.js';
import { validateRouteGraph } from './route-graph.js';

/**
 * 论证建模（P1–P3 探索性实现）的可执行门槛与自动化验证口径。
 *
 * 这些是“结构与流程门槛”，不是语义可靠性结论：通过门槛只说明数据满足硬性规则，
 * 不证明模型抽取/归纳正确、路线有效或达到发布/agent 可引用资格。
 * 口径来自策略文档 §8 / §11 与标注手册 v0（受控簇 ≥3 篇；推荐路线需 ≥3 篇证据）。
 */
export const ARGUMENT_GATE_THRESHOLDS = {
  /** 记录：全部锚点（步骤/命题/材料/问题/形式逻辑前提）必须逐字有效且引用闭合 → 100%。 */
  anchorIntegrityRatio: 1,
  /** 记录：主干环节数量上限（手册建议 4–12；门禁只拒绝 >12 防过细，不强制下限超出 1）。 */
  recordMinSteps: 1,
  recordMaxSteps: 12,
  /** 受控簇：至少 3 条成员实例、来自 3 篇不同文献（策略 §3.4 受控簇门槛）。 */
  clusterReviewedMinMembers: 3,
  clusterReviewedMinPapers: 3,
  /** 发布路线：至少 2 个节点（全部引用受控簇）与 1 条有效边。 */
  routePublishMinNodes: 2,
  routePublishMinEdges: 1,
  /** 可推荐路线：至少 2 个受控簇、3 篇不同文献的证据（比仅记录更严）。 */
  routeRecommendedMinClusters: 2,
  routeRecommendedMinPapers: 3
} as const;

export interface GateCheck {
  id: string;
  label: string;
  pass: boolean;
  detail: string;
}

export interface GateResult {
  passed: boolean;
  checks: GateCheck[];
}

function result(checks: GateCheck[]): GateResult {
  return { passed: checks.every((check) => check.pass), checks };
}

/** 记录结构门禁（抽取落盘前后 / 自动化验证用）：锚点 100% + 引用闭合 + 步骤数上限。 */
export function evaluateRecordGate(record: ArgumentRecord, blocks: DocumentBlocks): GateResult {
  const issues = validateRecordAgainstBlocks(record, blocks);
  const allAnchors = [
    ...record.propositions.flatMap((item) => item.anchors ?? []),
    ...record.materials.map((item) => item.anchor),
    ...(record.questions ?? []).flatMap((item) => item.anchors ?? []),
    ...record.steps.flatMap((item) => item.anchors ?? []),
    ...record.steps.flatMap((item) =>
      item.lenses?.formal && Array.isArray((item.lenses.formal as { premises?: unknown }).premises)
        ? ((item.lenses.formal as { premises: Array<{ anchor?: unknown }> }).premises
            .map((premise) => premise.anchor)
            .filter(Boolean) as unknown[])
        : []
    )
  ];
  const blockMap = new Map(blocks.blocks.map((block) => [block.id, block]));
  let validAnchors = 0;
  for (const raw of allAnchors) {
    const anchor = raw as { blockId?: unknown; hash?: unknown; quote?: unknown };
    const block = typeof anchor.blockId === 'string' ? blockMap.get(anchor.blockId) : undefined;
    if (
      block &&
      typeof anchor.quote === 'string' &&
      anchor.quote.length >= 8 &&
      anchor.quote.length <= 200 &&
      block.text.includes(anchor.quote) &&
      (typeof anchor.hash !== 'string' || anchor.hash === block.hash)
    ) {
      validAnchors += 1;
    }
  }
  const anchorRatio = allAnchors.length === 0 ? 0 : validAnchors / allAnchors.length;
  const stepCount = record.steps.length;
  return result([
    {
      id: 'record.anchors',
      label: '锚点与引文 100% 逐字有效',
      pass: issues.every((issue) => !/锚点|引文|锚点块|hash/.test(issue)) && allAnchors.length > 0 && anchorRatio === 1,
      detail: `${validAnchors}/${allAnchors.length} 有效（门槛 ${ARGUMENT_GATE_THRESHOLDS.anchorIntegrityRatio * 100}%）`
    },
    {
      id: 'record.closure',
      label: '引用闭合（目标/材料/承接/问题/边）与摘要状态合法',
      pass: issues.length === 0,
      detail: issues.length === 0 ? '无结构异常' : `${issues.length} 项：${issues.slice(0, 2).join('；')}`
    },
    {
      id: 'record.stepCount',
      label: `主干环节数 ${ARGUMENT_GATE_THRESHOLDS.recordMinSteps}–${ARGUMENT_GATE_THRESHOLDS.recordMaxSteps}`,
      pass: stepCount >= ARGUMENT_GATE_THRESHOLDS.recordMinSteps && stepCount <= ARGUMENT_GATE_THRESHOLDS.recordMaxSteps,
      detail: `${stepCount} 个环节`
    }
  ]);
}

/** 受控簇门槛（P2）：通过前必须满足；页面/存储与自动化验证共用同一口径。 */
export function evaluateClusterPublishGate(cluster: Pick<ArgumentClusterRecord, 'name' | 'definition' | 'members'>): GateResult {
  const papers = new Set(cluster.members.map((member) => member.documentId)).size;
  const members = cluster.members.length;
  const t = ARGUMENT_GATE_THRESHOLDS;
  return result([
    { id: 'cluster.name', label: '簇名非空', pass: Boolean(cluster.name.trim()), detail: cluster.name.trim() || '（空）' },
    {
      id: 'cluster.definition',
      label: '定义非空（说明在论证中干什么）',
      pass: Boolean(cluster.definition.trim()),
      detail: cluster.definition.trim() ? cluster.definition.trim().slice(0, 60) : '（空）'
    },
    {
      id: 'cluster.members',
      label: `受控簇至少 ${t.clusterReviewedMinMembers} 条成员实例`,
      pass: members >= t.clusterReviewedMinMembers,
      detail: `${members} 条（门槛 ≥${t.clusterReviewedMinMembers}）`
    },
    {
      id: 'cluster.papers',
      label: `受控簇至少来自 ${t.clusterReviewedMinPapers} 篇不同文献`,
      pass: papers >= t.clusterReviewedMinPapers,
      detail: `${papers} 篇（门槛 ≥${t.clusterReviewedMinPapers}）`
    }
  ]);
}

/** 路线发布 / 可推荐门槛（P3）：所有节点须引用受控簇；可推荐另需 ≥3 篇证据。 */
export function evaluateRoutePublishGate(
  route: Pick<ArgumentRouteRecord, 'name' | 'definition' | 'nodes' | 'edges' | 'evidence'>,
  options: { quality?: ArgumentRouteRecord['quality']; reviewedClusterIds: Iterable<string>; published?: boolean }
): GateResult {
  const reviewed = new Set(options.reviewedClusterIds);
  const nodeIds = new Set(route.nodes.map((node) => node.id));
  const clusterIdsUsed = [...new Set(route.nodes.map((node) => node.clusterId).filter((id): id is string => Boolean(id)))];
  const missingClusterRef = route.nodes.filter((node) => !node.clusterId).length;
  const nonReviewed = clusterIdsUsed.filter((id) => !reviewed.has(id));
  const validEdges = route.edges.filter((edge) => nodeIds.has(edge.from) && nodeIds.has(edge.to) && edge.from !== edge.to).length;
  const graph = validateRouteGraph(route.nodes, route.edges);
  const t = ARGUMENT_GATE_THRESHOLDS;
  const checks: GateCheck[] = [
    { id: 'route.name', label: '路线名非空', pass: Boolean(route.name.trim()), detail: route.name.trim() || '（空）' },
    {
      id: 'route.definition',
      label: '定义非空',
      pass: Boolean(route.definition.trim()),
      detail: route.definition.trim() ? route.definition.trim().slice(0, 60) : '（空）'
    },
    {
      id: 'route.nodes',
      label: `至少 ${t.routePublishMinNodes} 个路线节点`,
      pass: route.nodes.length >= t.routePublishMinNodes,
      detail: `${route.nodes.length} 个（门槛 ≥${t.routePublishMinNodes}）`
    },
    {
      id: 'route.nodeRefs',
      label: '每个节点都引用类型簇且簇受控',
      pass: missingClusterRef === 0 && clusterIdsUsed.length > 0 && nonReviewed.length === 0,
      detail:
        missingClusterRef === 0 && nonReviewed.length === 0
          ? `${clusterIdsUsed.length} 个受控簇引用有效`
          : `缺簇引用 ${missingClusterRef} 个；未受控 ${nonReviewed.join(', ') || '无'}`
    },
    {
      id: 'route.edges',
      label: `至少 ${t.routePublishMinEdges} 条有效边（端点存在且非自环）`,
      pass: validEdges >= t.routePublishMinEdges,
      detail: `${validEdges} 条（门槛 ≥${t.routePublishMinEdges}）`
    },
    {
      id: 'route.graph',
      label: '路线图无环，边组语义仅 SEQ/AND/OR',
      pass: graph.valid,
      detail: graph.valid ? '合法有向无环图' : graph.errors.slice(0, 2).join('；')
    }
  ];
  if (options.quality === 'recommended') {
    const papers = new Set(route.evidence.documentIds).size;
    checks.push({
      id: 'route.recommendedClusters',
      label: `可推荐至少 ${t.routeRecommendedMinClusters} 个受控簇`,
      pass: clusterIdsUsed.length >= t.routeRecommendedMinClusters,
      detail: `${clusterIdsUsed.length} 个（门槛 ≥${t.routeRecommendedMinClusters}）`
    });
    checks.push({
      id: 'route.recommendedPapers',
      label: `可推荐至少 ${t.routeRecommendedMinPapers} 篇不同文献证据`,
      pass: papers >= t.routeRecommendedMinPapers,
      detail: `${papers} 篇（门槛 ≥${t.routeRecommendedMinPapers}）`
    });
  }
  return result(checks);
}
