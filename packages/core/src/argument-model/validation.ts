/**
 * 论证建模正式验证的纯指标与门槛（G1/G3/G5 支撑；2026-12-18）。
 *
 * 定位：
 * - 这里只做确定性、可重复的**自动指标**（锚点完整性、参考覆盖/漏项、重复运行一致性、结构偏差、
 *   基于分面的留出匹配代理）与**门槛/止损判定**；
 * - 不计算也不伪造人工信度：第二标注者、独立盲评/留出判定缺失时必须返回 not_measured 并阻断 go；
 * - 所有指标是“结构/运行统计”，不等于语义正确或可靠性；真实模型/人工验证的限制由报告说明。
 */

export const ARGUMENT_VALIDATION_THRESHOLDS = {
  hardAnchorIntegrity: 1,
  stepF1Min: 0.8,
  coreFacetAlphaMin: 0.8,
  attachmentKappaMin: 0.67,
  expertPrecisionMin: 0.8,
  expertRecallMin: 0.8,
  routeHoldoutFullOrPartialMin: 0.8,
  routeHoldoutIndependentReadersMin: 2,
  agentBlindIndependentReviewsMin: 2,
  agentBlindPassRateMin: 0.8
} as const;

export const ARGUMENT_VALIDATION_THRESHOLD_VERSION = 'argument-validation-gates-2026-12-18';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** 只保留字母、数字、汉字（与 P1 净化器的 OCR/标点紧凑口径一致），用于引文相似判断。 */
export function compactQuoteText(value: string): string {
  return Array.from(value).filter((ch) => /[\p{L}\p{N}]/u.test(ch)).join('');
}

/** 两段引文是否存在可解释的重叠（一段包含另一段，或共享 ≥12 字紧凑序列片段）。 */
export function quotesOverlap(left: string, right: string): boolean {
  const a = compactQuoteText(left);
  const b = compactQuoteText(right);
  if (a.length < 8 || b.length < 8) return false;
  if (a.includes(b) || b.includes(a)) return true;
  const size = Math.min(12, a.length, b.length);
  if (size < 8) return false;
  const grams = new Set<string>();
  for (let index = 0; index + size <= a.length; index += 1) grams.add(a.slice(index, index + size));
  for (let index = 0; index + size <= b.length; index += 1) {
    if (grams.has(b.slice(index, index + size))) return true;
  }
  return false;
}

function stepAnchors(step: unknown): Array<Record<string, unknown>> {
  if (!isRecord(step) || !Array.isArray(step.anchors)) return [];
  return step.anchors.filter(isRecord);
}

function stepsOf(record: unknown): unknown[] {
  return isRecord(record) && Array.isArray(record.steps) ? record.steps : [];
}

/** 统计记录中所有已存锚点（步骤/命题/材料/问题/形式逻辑前提）。 */
export function collectValidationAnchors(record: unknown): Array<{ path: string; anchor: Record<string, unknown> }> {
  const out: Array<{ path: string; anchor: Record<string, unknown> }> = [];
  if (!isRecord(record)) return out;
  for (const [key, list] of [
    ['propositions', record.propositions],
    ['materials', record.materials],
    ['questions', record.questions],
    ['steps', record.steps]
  ] as const) {
    if (!Array.isArray(list)) continue;
    list.forEach((item, index) => {
      if (!isRecord(item)) return;
      if (key === 'materials') {
        if (isRecord(item.anchor)) out.push({ path: `materials[${index}].anchor`, anchor: item.anchor });
      } else if (Array.isArray(item.anchors)) {
        item.anchors.forEach((anchor, anchorIndex) => {
          if (isRecord(anchor)) out.push({ path: `${key}[${index}].anchors[${anchorIndex}]`, anchor });
        });
      }
      if (key === 'steps' && isRecord(item.lenses) && isRecord(item.lenses.formal) && Array.isArray(item.lenses.formal.premises)) {
        item.lenses.formal.premises.forEach((premise, premiseIndex) => {
          if (isRecord(premise) && isRecord(premise.anchor)) {
            out.push({ path: `steps[${index}].lenses.formal.premises[${premiseIndex}].anchor`, anchor: premise.anchor });
          }
        });
      }
    });
  }
  return out;
}

export interface AnchorIntegrityMetrics {
  checkedRecords: number;
  anchorsChecked: number;
  validAnchors: number;
  invalidAnchors: number;
  integrityRatio: number | null;
  issues: Array<{ path: string; message: string }>;
}

/**
 * 对 reviewed 人工记录/模型记录按原文块逐字校验锚点（block 存在、hash 同块、quote 8–200 字且为原文子串）。
 * 这是 G1/G5 的硬门槛部分；不做引用闭合/状态语义校验。
 */
export function validateAnchorsAgainstBlocks(record: unknown, blocks: unknown, documentId?: string): AnchorIntegrityMetrics {
  const blockList = isRecord(blocks) && Array.isArray(blocks.blocks) ? blocks.blocks.filter(isRecord) : [];
  const byId = new Map<string, Record<string, unknown>>();
  for (const block of blockList) {
    const id = str(block.id);
    if (id) byId.set(id, block);
  }
  const anchors = collectValidationAnchors(record);
  let valid = 0;
  let invalid = 0;
  const issues: Array<{ path: string; message: string }> = [];
  if (!byId.size) {
    issues.push({ path: documentId ? `${documentId}:blocks` : 'blocks', message: '原文块缓存为空或不可用，无法校验锚点' });
    return { checkedRecords: 1, anchorsChecked: anchors.length, validAnchors: 0, invalidAnchors: anchors.length, integrityRatio: null, issues };
  }
  for (const { path, anchor } of anchors) {
    const blockId = str(anchor.blockId);
    const block = byId.get(blockId);
    const hash = str(anchor.hash);
    const quote = str(anchor.quote);
    if (!block) {
      invalid += 1;
      issues.push({ path, message: `锚点块不存在：${blockId || '（空）'}` });
      continue;
    }
    if (hash !== str(block.hash)) {
      invalid += 1;
      issues.push({ path, message: `锚点 hash 与原文块不一致：${blockId}` });
      continue;
    }
    if (quote.length < 8 || quote.length > 200 || !str(block.text).includes(quote)) {
      invalid += 1;
      issues.push({ path, message: `引文不是原文块逐字子串或长度不合规：${blockId}` });
      continue;
    }
    valid += 1;
  }
  return {
    checkedRecords: 1,
    anchorsChecked: anchors.length,
    validAnchors: valid,
    invalidAnchors: invalid,
    integrityRatio: anchors.length > 0 ? valid / anchors.length : null,
    issues
  };
}

/** 合并多篇锚点完整性结果（脚本用；分母为总锚点数）。 */
export function aggregateAnchorIntegrity(results: AnchorIntegrityMetrics[]): AnchorIntegrityMetrics {
  const sum = (pick: (item: AnchorIntegrityMetrics) => number): number => results.reduce((total, item) => total + pick(item), 0);
  const anchorsChecked = sum((item) => item.anchorsChecked);
  const validAnchors = sum((item) => item.validAnchors);
  return {
    checkedRecords: results.length,
    anchorsChecked,
    validAnchors,
    invalidAnchors: sum((item) => item.invalidAnchors),
    integrityRatio: anchorsChecked > 0 ? validAnchors / anchorsChecked : null,
    issues: results.flatMap((item) => item.issues)
  };
}

export interface ReferenceCoverageMetrics {
  referenceSteps: number;
  candidateSteps: number;
  /** ref 步骤主锚点所在块被候选步骤任一锚点覆盖的条数/比例（结构粒度较粗）。 */
  blockCoveredReferenceSteps: number;
  blockCoverage: number | null;
  /** ref 步骤主锚点引文与候选步骤锚点存在 ≥12 字重叠/包含的条数/比例（引文粒度）。 */
  quoteLinkedReferenceSteps: number;
  quoteCoverage: number | null;
  omittedByAnchorBlockStepIds: string[];
  omittedByQuoteStepIds: string[];
  referenceAnchorBlockCount: number;
  candidateAnchorBlockCount: number;
  sharedAnchorBlockCount: number;
  anchorBlockPrecision: number | null;
  anchorBlockRecall: number | null;
  extraCandidateAnchorBlockCount: number;
}

function idOfStep(step: unknown, index: number): string {
  return isRecord(step) && str(step.id) ? str(step.id) : `step-${index + 1}`;
}

function candidateAnchors(record: unknown): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const step of stepsOf(record)) out.push(...stepAnchors(step));
  return out;
}

/**
 * 对 P0/P1 形状的记录对照参考标注计算锚点块覆盖/引文软覆盖与漏项 ID。
 * 参考以参考步骤的首锚点为主；候选只看步骤锚点（命题/材料锚点不计入“环节覆盖”）。
 */
export function computeReferenceCoverage(reference: unknown, candidate: unknown): ReferenceCoverageMetrics {
  const referenceSteps = stepsOf(reference);
  const candidateSteps = stepsOf(candidate);
  const referenceStepAnchors = referenceSteps.map((step) => stepAnchors(step));
  const candSteps = candidateSteps.map((step) => stepAnchors(step));
  const candidateAnchorsFlat = candSteps.flat();

  const refAnchorBlocks = new Set<string>();
  const refStepBlocks: string[] = [];
  for (const anchors of referenceStepAnchors) {
    const seen = new Set<string>();
    for (const anchor of anchors) {
      const id = str(anchor.blockId);
      if (id) {
        refAnchorBlocks.add(id);
        if (!seen.has(id)) {
          seen.add(id);
        }
      }
    }
    refStepBlocks.push(str(anchors[0]?.blockId));
  }
  const candAnchorBlockSet = new Set<string>();
  for (const anchor of candidateAnchorsFlat) {
    const id = str(anchor.blockId);
    if (id) candAnchorBlockSet.add(id);
  }
  const sharedBlocks = [...refAnchorBlocks].filter((id) => candAnchorBlockSet.has(id));
  const omittedByBlock: string[] = [];
  const omittedByQuote: string[] = [];
  let blockCovered = 0;
  let quoteLinked = 0;
  referenceSteps.forEach((step, index) => {
    const stepId = idOfStep(step, index);
    const primary = referenceStepAnchors[index]?.[0];
    const primaryBlock = str(primary?.blockId);
    if (primaryBlock && candAnchorBlockSet.has(primaryBlock)) blockCovered += 1;
    else omittedByBlock.push(stepId);
    const refQuote = str(primary?.quote);
    const linked =
      refQuote.length >= 8 &&
      candidateAnchorsFlat.some((candidateAnchor) => quotesOverlap(refQuote, str(candidateAnchor.quote)));
    if (linked) quoteLinked += 1;
    else omittedByQuote.push(stepId);
  });
  return {
    referenceSteps: referenceSteps.length,
    candidateSteps: candidateSteps.length,
    blockCoveredReferenceSteps: blockCovered,
    blockCoverage: referenceSteps.length > 0 ? blockCovered / referenceSteps.length : null,
    quoteLinkedReferenceSteps: quoteLinked,
    quoteCoverage: referenceSteps.length > 0 ? quoteLinked / referenceSteps.length : null,
    omittedByAnchorBlockStepIds: omittedByBlock,
    omittedByQuoteStepIds: omittedByQuote,
    referenceAnchorBlockCount: refAnchorBlocks.size,
    candidateAnchorBlockCount: candAnchorBlockSet.size,
    sharedAnchorBlockCount: sharedBlocks.length,
    anchorBlockPrecision: candAnchorBlockSet.size > 0 ? sharedBlocks.length / candAnchorBlockSet.size : null,
    anchorBlockRecall: refAnchorBlocks.size > 0 ? sharedBlocks.length / refAnchorBlocks.size : null,
    extraCandidateAnchorBlockCount: [...candAnchorBlockSet].filter((id) => !refAnchorBlocks.has(id)).length
  };
}

export interface RunAgreementMetrics {
  stepCountA: number;
  stepCountB: number;
  stepCountDeltaAbs: number;
  stepAnchorCountA: number;
  stepAnchorCountB: number;
  stepAnchorCountDeltaAbs: number;
  matchedStepCount: number;
  /** 以步骤锚点引文重叠做贪心匹配的重复识别 F1；衡量两次运行“抓到同一批带出处环节”的程度。 */
  stepContentF1: number | null;
  stepAnchorBlockJaccard: number | null;
  sharedStepAnchorBlockCount: number;
  unionStepAnchorBlockCount: number;
}

function stepAnchorInfo(step: unknown): { blockIds: string[]; quotes: string[] } {
  const anchors = stepAnchors(step);
  return {
    blockIds: anchors.map((anchor) => str(anchor.blockId)).filter(Boolean),
    quotes: anchors.map((anchor) => str(anchor.quote)).filter((quote) => quote.length >= 8)
  };
}

function stepsQuoteOverlap(stepA: unknown, stepB: unknown): boolean {
  const a = stepAnchorInfo(stepA).quotes;
  const b = stepAnchorInfo(stepB).quotes;
  return a.some((left) => b.some((right) => quotesOverlap(left, right)));
}

/** 两次同文运行的步骤/锚点稳定性（repeatability）。 */
export function computeRunAgreement(recordA: unknown, recordB: unknown): RunAgreementMetrics {
  const stepsA = stepsOf(recordA);
  const stepsB = stepsOf(recordB);
  const matchedB = new Set<number>();
  let matched = 0;
  for (const stepA of stepsA) {
    for (let index = 0; index < stepsB.length; index += 1) {
      if (matchedB.has(index)) continue;
      if (stepsQuoteOverlap(stepA, stepsB[index])) {
        matchedB.add(index);
        matched += 1;
        break;
      }
    }
  }
  const blocksA = new Set<string>();
  const blocksB = new Set<string>();
  let anchorsA = 0;
  let anchorsB = 0;
  for (const step of stepsA) {
    const info = stepAnchorInfo(step);
    anchorsA += info.blockIds.length;
    info.blockIds.forEach((id) => blocksA.add(id));
  }
  for (const step of stepsB) {
    const info = stepAnchorInfo(step);
    anchorsB += info.blockIds.length;
    info.blockIds.forEach((id) => blocksB.add(id));
  }
  const shared = [...blocksA].filter((id) => blocksB.has(id)).length;
  const union = new Set([...blocksA, ...blocksB]).size;
  return {
    stepCountA: stepsA.length,
    stepCountB: stepsB.length,
    stepCountDeltaAbs: Math.abs(stepsA.length - stepsB.length),
    stepAnchorCountA: anchorsA,
    stepAnchorCountB: anchorsB,
    stepAnchorCountDeltaAbs: Math.abs(anchorsA - anchorsB),
    matchedStepCount: matched,
    stepContentF1: stepsA.length + stepsB.length > 0 ? (2 * matched) / (stepsA.length + stepsB.length) : null,
    stepAnchorBlockJaccard: union > 0 ? shared / union : null,
    sharedStepAnchorBlockCount: shared,
    unionStepAnchorBlockCount: union
  };
}

export interface StructuralDeviationMetrics {
  rawParseable: boolean;
  rawSteps: number | null;
  rawAnchors: number | null;
  cleanSteps: number | null;
  cleanAnchors: number | null;
  droppedStepCount: number | null;
  droppedAnchorCount: number | null;
  anchorRetentionRatio: number | null;
  issueCount: number;
}

function rawAnchorCount(raw: Record<string, unknown>): number {
  let count = 0;
  for (const step of Array.isArray(raw.steps) ? raw.steps : []) {
    count += stepAnchors(step).length;
  }
  for (const prop of Array.isArray(raw.propositions) ? raw.propositions : []) {
    count += isRecord(prop) && Array.isArray(prop.anchors) ? prop.anchors.filter(isRecord).length : 0;
  }
  for (const material of Array.isArray(raw.materials) ? raw.materials : []) {
    if (isRecord(material) && isRecord(material.anchor)) count += 1;
  }
  for (const question of Array.isArray(raw.questions) ? raw.questions : []) {
    count += isRecord(question) && Array.isArray(question.anchors) ? question.anchors.filter(isRecord).length : 0;
  }
  return count;
}

/**
 * 原始模型输出 → 净化后记录的丢弃/结构偏差统计。
 * raw 可能为空/不可解析；cleanSteps/cleanAnchors 来自已校验记录（无记录时为 null）。
 */
export function computeStructuralDeviation(input: {
  rawParsed: unknown;
  cleanSteps?: number | null;
  cleanAnchors?: number | null;
  issueCount?: number;
}): StructuralDeviationMetrics {
  const cleanSteps = typeof input.cleanSteps === 'number' ? input.cleanSteps : null;
  const cleanAnchors = typeof input.cleanAnchors === 'number' ? input.cleanAnchors : null;
  const issueCount = Math.max(0, Math.floor(input.issueCount ?? 0));
  if (!isRecord(input.rawParsed)) {
    return {
      rawParseable: false,
      rawSteps: null,
      rawAnchors: null,
      cleanSteps,
      cleanAnchors,
      droppedStepCount: null,
      droppedAnchorCount: null,
      anchorRetentionRatio: null,
      issueCount
    };
  }
  const rawSteps = Array.isArray(input.rawParsed.steps) ? input.rawParsed.steps.length : 0;
  const rawAnchors = rawAnchorCount(input.rawParsed);
  const droppedStepCount = cleanSteps === null ? null : Math.max(0, rawSteps - cleanSteps);
  const droppedAnchorCount = cleanAnchors === null ? null : Math.max(0, rawAnchors - cleanAnchors);
  return {
    rawParseable: true,
    rawSteps,
    rawAnchors,
    cleanSteps,
    cleanAnchors,
    droppedStepCount,
    droppedAnchorCount,
    anchorRetentionRatio: rawAnchors > 0 && cleanAnchors !== null ? cleanAnchors / rawAnchors : null,
    issueCount
  };
}

export const ARGUMENT_FACET_KEYS = ['dialecticalFunction', 'inferenceForm', 'materialKind', 'targetKind'] as const;

function facetLabels(value: unknown): string[] {
  if (typeof value === 'string') return value.trim() ? [value.trim()] : [];
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item).trim()).filter(Boolean);
}

export interface FacetOverlapMatch {
  clusterIds: string[];
  topScore: number;
  facetsMatchedByCluster: Record<string, string[]>;
}

/**
 * 自动的“分面标签精确重叠”最近簇匹配（仅供留出覆盖的结构代理；不是语义/读者归属，不用于宣称通过）。
 * 返回得分最高的簇（并列全部返回）；score=0 时 clusterIds=[]。
 */
export function assignStepByFacetOverlap(
  stepFacets: unknown,
  clusters: Array<{ id: string; profile?: unknown }>
): FacetOverlapMatch {
  const source = isRecord(stepFacets) ? stepFacets : {};
  const scored = clusters.map((cluster) => {
    const profile = isRecord(cluster.profile) ? cluster.profile : {};
    let score = 0;
    const matched: string[] = [];
    for (const key of ARGUMENT_FACET_KEYS) {
      const stepLabels = facetLabels(source[key]);
      if (stepLabels.length === 0) continue;
      const clusterLabels = new Set(facetLabels(profile[key]));
      for (const label of stepLabels) {
        if (clusterLabels.has(label)) {
          score += 1;
          matched.push(`${key}:${label}`);
        }
      }
    }
    return { id: cluster.id, score, matched };
  });
  const topScore = scored.reduce((max, item) => Math.max(max, item.score), 0);
  const winners = topScore > 0 ? scored.filter((item) => item.score === topScore) : [];
  return {
    clusterIds: winners.map((item) => item.id),
    topScore,
    facetsMatchedByCluster: Object.fromEntries(winners.map((item) => [item.id, item.matched]))
  };
}

// ---------------------------------------------------------------------------
// G1/G3/G5 门槛与止损判定（未测必须阻断 go，不得补写）
// ---------------------------------------------------------------------------

export type ValidationGateStatus = 'pass' | 'fail' | 'not_measured';

export interface ValidationGate {
  id: string;
  status: ValidationGateStatus;
  detail: string;
  blockers: string[];
}

export interface RequiredValidationEvidence {
  /** 硬门槛：人工终版/审阅记录锚点逐字校验。 */
  anchorIntegrity?: { checkedRecords: number; anchorsChecked: number; validAnchors: number; invalidAnchors: number } | null;
  /** G1/G5：独立双标一致性（无第二标注者时必须为 null/缺值）；专家金标准确率。 */
  humanAgreement?: {
    independentAnnotators: number;
    stepF1?: number | null;
    coreFacetAlpha?: number | null;
    attachmentKappa?: number | null;
    expertPrecision?: number | null;
    expertRecall?: number | null;
  } | null;
  /** G2/G5：独立读者对留出集的判定（非模型自评）。 */
  routeHoldout?: {
    papers: number;
    independentReaders: number;
    assessedPapers?: number | null;
    fullOrPartialPapers?: number | null;
    substantiveErrors?: number | null;
  } | null;
  /** G3：质量分级是否实际区分常见但低分/可疑与可推荐。 */
  qualityValidity?: {
    gradedItems: number;
    highLowSamples?: number | null;
    distinguished?: boolean | null;
  } | null;
  /** G5/D-A3：agent 建议独立盲评（evaluable 条中达标条数）。 */
  agentBlind?: {
    independentReviews: number;
    evaluable: number;
    metThreshold: number;
  } | null;
}

export interface ValidationDecision {
  thresholdVersion: string;
  decision: 'go' | 'no-go';
  closureStatus: 'pass' | 'fail' | 'not_measured';
  gates: ValidationGate[];
  blockers: string[];
}

/** 按策略 §11 D-A3 / §12 G1/G3/G5 计算 go/no-go；缺独立证据时绝不返回 go。 */
export function evaluateValidationDecision(evidence: RequiredValidationEvidence): ValidationDecision {
  const t = ARGUMENT_VALIDATION_THRESHOLDS;
  const gates: ValidationGate[] = [];
  const push = (id: string, status: ValidationGateStatus, detail: string, blockers: string[] = []): void => {
    gates.push({ id, status, detail, blockers });
  };

  // 锚点/引文硬门槛（人工记录或审阅记录）
  const ai = evidence.anchorIntegrity;
  if (!ai || ai.checkedRecords < 1 || ai.anchorsChecked < 1) {
    push('hard.anchorIntegrity', 'not_measured', '未提供可校验的已审阅锚点集', ['没有可校验的锚点记录']);
  } else if (ai.invalidAnchors === 0 && ai.validAnchors === ai.anchorsChecked) {
    push('hard.anchorIntegrity', 'pass', `${ai.checkedRecords} 篇 / ${ai.anchorsChecked} 锚点全部逐字/hash/块校验通过（100%）`);
  } else {
    push('hard.anchorIntegrity', 'fail', `${ai.invalidAnchors}/${ai.anchorsChecked} 个锚点未通过`, ['硬门槛：锚点/引文/块完整性必须 100%']);
  }

  // G1 独立标注一致性
  const human = evidence.humanAgreement;
  if (!human) {
    push('G1.humanAgreement', 'not_measured', '未进行人工双标/一致性计算', [
      '没有第二位独立标注者：切分 F1、核心分面 Krippendorff α、挂接 κ 均未测',
      '独立人工盲归入/复核缺失'
    ]);
    push('G1.expertGold', 'not_measured', '未提供专家金标精确率/召回率', ['专家金标精确率/召回率未测']);
  } else {
    const blockers: string[] = [];
    if (human.independentAnnotators < 2) blockers.push(`独立标注者 ${human.independentAnnotators} < 2`);
    if (human.stepF1 === null || human.stepF1 === undefined) blockers.push('切分 F1 未测');
    if (human.coreFacetAlpha === null || human.coreFacetAlpha === undefined) blockers.push('核心分面 α 未测');
    if (human.attachmentKappa === null || human.attachmentKappa === undefined) blockers.push('挂接一致性 κ 未测');
    const metricsOk =
      (human.stepF1 ?? -1) >= t.stepF1Min &&
      (human.coreFacetAlpha ?? -1) >= t.coreFacetAlphaMin &&
      (human.attachmentKappa ?? -1) >= t.attachmentKappaMin;
    if (blockers.length > 0) push('G1.humanAgreement', 'not_measured', '人工一致性证据不完整', blockers);
    else if (metricsOk) push('G1.humanAgreement', 'pass', `F1 ${human.stepF1} ≥0.80；核心分面 α ${human.coreFacetAlpha} ≥0.80；挂接 κ ${human.attachmentKappa} ≥0.67`);
    else push('G1.humanAgreement', 'fail', `未达门槛：F1 ${human.stepF1} / α ${human.coreFacetAlpha} / κ ${human.attachmentKappa}`, ['人工一致性未达 α≥0.80 且 F1≥0.80 / κ≥0.67（触发修订手册或停试分支）']);
    // 专家金标精确率/召回率（如果曾测）
    const expertBlockers: string[] = [];
    if (human.expertPrecision === null || human.expertPrecision === undefined) expertBlockers.push('专家金标精确率未测');
    if (human.expertRecall === null || human.expertRecall === undefined) expertBlockers.push('专家金标召回率未测');
    if (expertBlockers.length > 0) push('G1.expertGold', 'not_measured', '专家金标精确率/召回率缺失', expertBlockers);
    else if ((human.expertPrecision ?? 0) >= t.expertPrecisionMin && (human.expertRecall ?? 0) >= t.expertRecallMin) {
      push('G1.expertGold', 'pass', `精确率 ${human.expertPrecision} / 召回率 ${human.expertRecall} 均 ≥0.80`);
    } else {
      push('G1.expertGold', 'fail', `精确率 ${human.expertPrecision} / 召回率 ${human.expertRecall} 未达双 ≥0.80`, ['专家金标准确率未达门槛']);
    }
  }

  // G2/G5 留出独立覆盖
  const holdout = evidence.routeHoldout;
  if (!holdout) {
    push('G2.routeHoldout', 'not_measured', '缺少独立读者留出评估', ['留出覆盖无独立读者判定（模型自评不计入）']);
  } else {
    const blockers: string[] = [];
    if (holdout.independentReaders < t.routeHoldoutIndependentReadersMin) {
      blockers.push(`独立读者 ${holdout.independentReaders} < 2`);
    }
    if (holdout.papers < 1) blockers.push('留出篇数为 0');
    if (holdout.assessedPapers === null || holdout.assessedPapers === undefined) blockers.push('独立判定篇数未测');
    if (holdout.fullOrPartialPapers === null || holdout.fullOrPartialPapers === undefined) blockers.push('full/partial 篇数未测');
    if (holdout.substantiveErrors === null || holdout.substantiveErrors === undefined) blockers.push('实质性错误未记录');
    if (blockers.length > 0) {
      push('G2.routeHoldout', 'not_measured', '独立留出评估证据不完整', blockers);
    } else {
      const ratio = (holdout.fullOrPartialPapers ?? 0) / Math.max(1, holdout.assessedPapers ?? 0);
      if (ratio >= t.routeHoldoutFullOrPartialMin && holdout.substantiveErrors === 0) {
        push('G2.routeHoldout', 'pass', `${holdout.fullOrPartialPapers}/${holdout.assessedPapers} 篇 full/partial（${(ratio * 100).toFixed(1)}% ≥80%），实质性错误 0`);
      } else {
        push('G2.routeHoldout', 'fail', `${holdout.fullOrPartialPapers}/${holdout.assessedPapers}（${(ratio * 100).toFixed(1)}%），实质性错误 ${holdout.substantiveErrors}`, ['路线留出覆盖率未达 ≥80% 或存在实质性错误（路线留内部观察/退回簇+批评性问题库）']);
      }
    }
  }

  // G3 质量效度
  const quality = evidence.qualityValidity;
  if (!quality || quality.gradedItems < 1) {
    push('G3.qualityValidity', 'not_measured', '尚无带质量分级/高低分对照的真实质量验证', ['没有可评估的质量分级样本（高/低分对照与反例核查缺失）']);
  } else {
    const blockers: string[] = [];
    if (!quality.highLowSamples || quality.highLowSamples < 1) blockers.push('缺少高/低分对照样本');
    if (quality.distinguished === null || quality.distinguished === undefined) blockers.push('是否区分常见但低分/可疑与可推荐未登记');
    if (blockers.length > 0) push('G3.qualityValidity', 'not_measured', '质量效度证据不完整', blockers);
    else if (quality.distinguished) push('G3.qualityValidity', 'pass', `已分级 ${quality.gradedItems} 项，高/低分对照 ${quality.highLowSamples} 项能区分`);
    else push('G3.qualityValidity', 'fail', `已分级 ${quality.gradedItems} 项但未能区分常见低分与可推荐`, ['质量效度未达：高频低分/可疑与可推荐无法区分']);
  }

  // G5/D-A3 agent 建议独立盲评（如未启动正式 agent 验证则未测）
  const blind = evidence.agentBlind;
  if (!blind || blind.evaluable < 1) {
    push('G5.agentBlind', 'not_measured', '未进行独立 agent 建议盲评', ['独立 agent 建议盲评未测（不能宣称达标）']);
  } else if (blind.independentReviews < t.agentBlindIndependentReviewsMin) {
    push('G5.agentBlind', 'not_measured', `独立评审 ${blind.independentReviews} < 2`, ['独立 agent 建议盲评不足 2 位评审']);
  } else {
    const rate = blind.metThreshold / blind.evaluable;
    if (rate >= t.agentBlindPassRateMin) push('G5.agentBlind', 'pass', `${blind.metThreshold}/${blind.evaluable} 条达标（${(rate * 100).toFixed(1)}% ≥80%）`);
    else push('G5.agentBlind', 'fail', `${blind.metThreshold}/${blind.evaluable} 条达标（${(rate * 100).toFixed(1)}% <80%）`, ['agent 建议盲评未达 ≥80%（未达标层不得作为 agent 可断言依据）']);
  }

  const blockers = gates.flatMap((gate) => gate.blockers);
  const anyFail = gates.some((gate) => gate.status === 'fail');
  const anyNotMeasured = gates.some((gate) => gate.status === 'not_measured');
  const closureStatus: ValidationDecision['closureStatus'] = anyFail ? 'fail' : anyNotMeasured ? 'not_measured' : 'pass';
  return {
    thresholdVersion: ARGUMENT_VALIDATION_THRESHOLD_VERSION,
    decision: closureStatus === 'pass' ? 'go' : 'no-go',
    closureStatus,
    gates,
    blockers: [...new Set(blockers)]
  };
}
