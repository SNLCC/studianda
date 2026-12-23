import type {
  ArgumentClusterRecord,
  ArgumentRecord,
  ArgumentRouteRecord,
  ArgumentRouteValidationCheck,
  ArgumentRouteValidationExternalEvidence,
  ArgumentRouteValidationGateResult,
  ArgumentRouteValidationHoldoutCoverage,
  ArgumentRouteValidationMetrics
} from '@studianda/shared';
import type { DocumentBlocks } from '@studianda/shared';
import { evaluateRoutePublishGate } from './gates.js';
import { validateRouteGraph } from './route-graph.js';
import {
  ARGUMENT_VALIDATION_THRESHOLD_VERSION,
  aggregateAnchorIntegrity,
  evaluateValidationDecision,
  validateAnchorsAgainstBlocks,
  type AnchorIntegrityMetrics,
  type RequiredValidationEvidence
} from './validation.js';

/**
 * 路线自动验证报告（G8 评估闭环）：
 * - 只做确定性检查：路线结构/依赖、成员覆盖、原文锚点逐字校验；
 * - 复用正式验证的 evaluateValidationDecision；G1/G3/G5 独立证据缺省保持 not_measured/no-go；
 * - 自动报告不是独立人工复核；所有结论必须在页面/存储中经库主复核后才可用于登记评估。
 */

export interface RouteValidationRecordBundle {
  documentId: string;
  record: ArgumentRecord | null;
  blocks: DocumentBlocks | null;
}

export interface BuildRouteValidationInput {
  route: ArgumentRouteRecord;
  clusters: ArgumentClusterRecord[];
  records: RouteValidationRecordBundle[];
  /** 由依赖守卫计算出的路线依赖问题（stale 原因展开）。 */
  dependencyIssues: string[];
  externalEvidence?: ArgumentRouteValidationExternalEvidence;
}

export interface BuiltRouteValidationReport {
  thresholdVersion: string;
  decision: 'go' | 'no-go';
  closureStatus: 'pass' | 'fail' | 'not_measured';
  gates: ArgumentRouteValidationGateResult[];
  blockers: string[];
  structuralChecks: ArgumentRouteValidationCheck[];
  metrics: ArgumentRouteValidationMetrics;
  externalEvidence?: ArgumentRouteValidationExternalEvidence;
  holdoutCoverage?: ArgumentRouteValidationHoldoutCoverage | null;
}

function optionalNonNegativeNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : undefined;
}

function optionalNonNegativeInteger(value: unknown): number | undefined {
  const number = optionalNonNegativeNumber(value);
  return number === undefined ? undefined : Math.floor(number);
}

/**
 * 规范化并推导外部独立证据：只保留已知字段，避免前端误传/脏字段进入报告；
 * 留出 full/partial/none 指标可从分项推导 assessed/fullOrPartial（仍必须由库主复核确认）。
 */
function normalizeExternalEvidence(raw: ArgumentRouteValidationExternalEvidence | undefined): {
  cleaned?: ArgumentRouteValidationExternalEvidence;
  holdoutCoverage: ArgumentRouteValidationHoldoutCoverage | null;
} {
  if (!raw || typeof raw !== 'object') return { holdoutCoverage: null };
  const cleaned: ArgumentRouteValidationExternalEvidence = {};
  if (typeof raw.notes === 'string' && raw.notes.trim()) cleaned.notes = raw.notes.trim().slice(0, 2000);
  if (raw.humanAgreement && typeof raw.humanAgreement === 'object') {
    const item = raw.humanAgreement;
    cleaned.humanAgreement = {
      independentAnnotators: optionalNonNegativeInteger(item.independentAnnotators) ?? 0,
      stepF1: optionalNonNegativeNumber(item.stepF1) ?? null,
      coreFacetAlpha: optionalNonNegativeNumber(item.coreFacetAlpha) ?? null,
      attachmentKappa: optionalNonNegativeNumber(item.attachmentKappa) ?? null,
      expertPrecision: optionalNonNegativeNumber(item.expertPrecision) ?? null,
      expertRecall: optionalNonNegativeNumber(item.expertRecall) ?? null
    };
  }
  let holdoutCoverage: ArgumentRouteValidationHoldoutCoverage | null = null;
  if (raw.routeHoldout && typeof raw.routeHoldout === 'object') {
    const item = raw.routeHoldout;
    const papers = optionalNonNegativeInteger(item.papers) ?? 0;
    const independentReaders = optionalNonNegativeInteger(item.independentReaders) ?? 0;
    const fullPapers = optionalNonNegativeInteger(item.fullPapers);
    const partialPapers = optionalNonNegativeInteger(item.partialPapers);
    const nonePapers = optionalNonNegativeInteger(item.nonePapers);
    const explicitFullOrPartial = optionalNonNegativeInteger(item.fullOrPartialPapers);
    const derivedFullOrPartial =
      fullPapers !== undefined || partialPapers !== undefined ? (fullPapers ?? 0) + (partialPapers ?? 0) : undefined;
    const fullOrPartialPapers = explicitFullOrPartial ?? derivedFullOrPartial;
    const categoryProvided = fullPapers !== undefined || partialPapers !== undefined || nonePapers !== undefined;
    const assessedPapers =
      optionalNonNegativeInteger(item.assessedPapers) ??
      (categoryProvided ? (fullPapers ?? 0) + (partialPapers ?? 0) + (nonePapers ?? 0) : undefined);
    const substantiveErrors = optionalNonNegativeInteger(item.substantiveErrors);
    cleaned.routeHoldout = {
      papers,
      independentReaders,
      ...(assessedPapers !== undefined ? { assessedPapers } : {}),
      ...(fullPapers !== undefined ? { fullPapers } : {}),
      ...(partialPapers !== undefined ? { partialPapers } : {}),
      ...(nonePapers !== undefined ? { nonePapers } : {}),
      ...(fullOrPartialPapers !== undefined ? { fullOrPartialPapers } : {}),
      ...(substantiveErrors !== undefined ? { substantiveErrors } : {})
    };
    holdoutCoverage = {
      papers,
      independentReaders,
      assessedPapers: assessedPapers ?? null,
      fullPapers: fullPapers ?? null,
      partialPapers: partialPapers ?? null,
      nonePapers: nonePapers ?? null,
      fullOrPartialPapers: fullOrPartialPapers ?? null,
      fullOrPartialCoverageRatio:
        assessedPapers !== undefined && assessedPapers > 0 && fullOrPartialPapers !== undefined
          ? fullOrPartialPapers / assessedPapers
          : null,
      fullCoverageRatio:
        assessedPapers !== undefined && assessedPapers > 0 && fullPapers !== undefined
          ? fullPapers / assessedPapers
          : null,
      substantiveErrors: substantiveErrors ?? null
    };
  }
  if (raw.qualityValidity && typeof raw.qualityValidity === 'object') {
    const item = raw.qualityValidity;
    cleaned.qualityValidity = {
      gradedItems: optionalNonNegativeInteger(item.gradedItems) ?? 0,
      highLowSamples: optionalNonNegativeInteger(item.highLowSamples) ?? null,
      distinguished: typeof item.distinguished === 'boolean' ? item.distinguished : null
    };
  }
  if (raw.agentBlind && typeof raw.agentBlind === 'object') {
    const item = raw.agentBlind;
    cleaned.agentBlind = {
      independentReviews: optionalNonNegativeInteger(item.independentReviews) ?? 0,
      evaluable: optionalNonNegativeInteger(item.evaluable) ?? 0,
      metThreshold: optionalNonNegativeInteger(item.metThreshold) ?? 0
    };
  }
  return { cleaned: Object.keys(cleaned).length > 0 ? cleaned : undefined, holdoutCoverage };
}

function referencedClusterIds(route: ArgumentRouteRecord): string[] {
  return [...new Set(route.nodes.map((node) => node.clusterId).filter((id): id is string => Boolean(id)))];
}

function memberReviewStats(
  clusters: ArgumentClusterRecord[],
  records: RouteValidationRecordBundle[]
): { reviewed: number; total: number; papers: number } {
  const recordMap = new Map(records.map((item) => [item.documentId, item.record]));
  let reviewed = 0;
  let total = 0;
  const reviewedPapers = new Set<string>();
  for (const cluster of clusters) {
    for (const member of cluster.members) {
      total += 1;
      const step = recordMap.get(member.documentId)?.steps.find((item) => item.id === member.stepId);
      if (step?.status === 'reviewed') {
        reviewed += 1;
        reviewedPapers.add(member.documentId);
      }
    }
  }
  return { reviewed, total, papers: reviewedPapers.size };
}

export function buildRouteValidationReport(input: BuildRouteValidationInput): BuiltRouteValidationReport {
  const { route, clusters, records, dependencyIssues } = input;
  const clusterIds = referencedClusterIds(route);
  const clusterById = new Map(clusters.map((cluster) => [cluster.id, cluster]));
  const reviewedClusterIds = new Set(
    clusters.filter((cluster) => cluster.status === 'reviewed' && !cluster.stale).map((cluster) => cluster.id)
  );
  const graph = validateRouteGraph(route.nodes, route.edges);
  const publishGate = evaluateRoutePublishGate(route, {
    quality: 'recommended',
    reviewedClusterIds
  });
  const memberStats = memberReviewStats(clusters, records);

  const anchorResults: AnchorIntegrityMetrics[] = [];
  for (const bundle of records) {
    if (!bundle.record) continue;
    anchorResults.push(
      validateAnchorsAgainstBlocks(
        bundle.record,
        bundle.blocks ?? { documentId: bundle.documentId, blocks: [] },
        bundle.documentId
      )
    );
  }
  const anchorIntegrity = anchorResults.length > 0 ? aggregateAnchorIntegrity(anchorResults) : null;

  const structuralChecks: ArgumentRouteValidationCheck[] = [
    {
      id: 'route.dependencies',
      label: '路线与引用簇/成员依赖未失效',
      pass: dependencyIssues.length === 0 && !route.stale,
      detail: dependencyIssues.length === 0 ? '未发现依赖失效' : dependencyIssues.slice(0, 3).join('；')
    },
    {
      id: 'route.graph',
      label: '路线图无环且边组语义仅 SEQ / AND / OR',
      pass: graph.valid,
      detail: graph.valid ? '有向无环图' : graph.errors.slice(0, 2).join('；')
    },
    {
      id: 'route.clusterRefs',
      label: '所有节点引用受控且未失效的类型簇',
      pass:
        route.nodes.length > 0 &&
        route.nodes.every((node) => Boolean(node.clusterId) && reviewedClusterIds.has(node.clusterId!)) &&
        clusterIds.length > 0,
      detail:
        clusterIds.length === 0
          ? '没有簇引用'
          : route.nodes.every((node) => Boolean(node.clusterId) && reviewedClusterIds.has(node.clusterId!))
            ? `${clusterIds.length} 个引用簇状态有效`
            : `引用簇：${clusterIds.map((id) => `${clusterById.get(id)?.name ?? id}(${clusterById.get(id)?.status ?? '缺失'}${clusterById.get(id)?.stale ? '/已失效' : ''})`).join('、')}`
    },
    {
      id: 'route.recommendedGate',
      label: '路线结构满足可推荐基本门槛（≥2 受控簇、≥3 篇证据、≥2 节点、≥1 有效边）',
      pass: publishGate.passed,
      detail: publishGate.passed
        ? '结构门槛通过（不等于质量/可靠性）'
        : publishGate.checks
            .filter((check) => !check.pass)
            .slice(0, 3)
            .map((check) => `${check.label}（${check.detail}）`)
            .join('；')
    },
    {
      id: 'route.membersReviewed',
      label: '路线引用簇的成员步骤全部仍为已审阅',
      pass: memberStats.total > 0 && memberStats.reviewed === memberStats.total,
      detail: `${memberStats.reviewed}/${memberStats.total} 条成员已审阅`
    },
    {
      id: 'anchors.integrity',
      label: '路线所依据记录的锚点/引文逐字校验全部通过',
      pass:
        anchorIntegrity !== null &&
        anchorIntegrity.anchorsChecked > 0 &&
        anchorIntegrity.invalidAnchors === 0 &&
        anchorIntegrity.validAnchors === anchorIntegrity.anchorsChecked,
      detail:
        anchorIntegrity === null
          ? '没有可校验的记录'
          : `${anchorIntegrity.validAnchors}/${anchorIntegrity.anchorsChecked} 锚点有效，${anchorIntegrity.checkedRecords} 篇记录`
    }
  ];

  const normalizedEvidence = normalizeExternalEvidence(input.externalEvidence);
  const cleanedExternal = normalizedEvidence.cleaned;
  const externalEvidenceProvided = Boolean(
    cleanedExternal && Object.keys(cleanedExternal).some((key) => key !== 'notes')
  );
  const { notes: _evidenceNotes, ...validationEvidence } = cleanedExternal ?? {};
  const evidence: RequiredValidationEvidence = {
    ...validationEvidence,
    ...(anchorIntegrity && anchorIntegrity.anchorsChecked > 0
      ? {
          anchorIntegrity: {
            checkedRecords: anchorIntegrity.checkedRecords,
            anchorsChecked: anchorIntegrity.anchorsChecked,
            validAnchors: anchorIntegrity.validAnchors,
            invalidAnchors: anchorIntegrity.invalidAnchors
          }
        }
      : { anchorIntegrity: undefined })
  };
  const validation = evaluateValidationDecision(evidence);
  const structuralBlockers = structuralChecks
    .filter((check) => !check.pass)
    .map((check) => `自动检查未过 · ${check.label}：${check.detail}`);
  const blockers = [...new Set([...validation.blockers, ...structuralBlockers])];
  const structuralFailed = structuralChecks.some((check) => !check.pass);
  const decision: 'go' | 'no-go' = structuralFailed ? 'no-go' : validation.decision;
  const closureStatus: 'pass' | 'fail' | 'not_measured' = structuralFailed
    ? 'fail'
    : validation.closureStatus;

  return {
    thresholdVersion: ARGUMENT_VALIDATION_THRESHOLD_VERSION,
    decision,
    closureStatus,
    gates: validation.gates,
    blockers,
    structuralChecks,
    metrics: {
      clusterCount: clusterIds.length,
      nodeCount: route.nodes.length,
      edgeCount: route.edges.length,
      reviewedMemberCount: memberStats.reviewed,
      distinctPapers: memberStats.papers,
      checkedRecordCount: anchorIntegrity?.checkedRecords ?? 0,
      anchorsChecked: anchorIntegrity?.anchorsChecked ?? 0,
      validAnchors: anchorIntegrity?.validAnchors ?? 0,
      invalidAnchors: anchorIntegrity?.invalidAnchors ?? 0,
      externalEvidenceProvided
    },
    ...(cleanedExternal ? { externalEvidence: cleanedExternal } : {}),
    holdoutCoverage: normalizedEvidence.holdoutCoverage
  };
}

export { ARGUMENT_VALIDATION_THRESHOLD_VERSION };
