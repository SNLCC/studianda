import type {
  ArgumentAnchor,
  ArgumentExtractionCoverage,
  ArgumentMaterial,
  ArgumentProposition,
  ArgumentQuestion,
  ArgumentRecord,
  ArgumentStep
} from '@studianda/shared';
import type { ArgumentBlockChunk, ArgumentChunkPlan } from './chunking.js';
import type { ArgumentIssue } from './sanitize.js';

/**
 * 长文分段抽取的合并：把每段净化后的局部记录重映射为全局唯一编号并合并成一条候选记录。
 *
 * - 每段的 question/proposition/material/step 编号都在段内从 01 开始，这里按段顺序全局连续重编号；
 * - targets / offers / buildsOn / question 等本段内部引用同步映射（缺失映射视为内部错误并使整次抽取失败）；
 * - 跨段保守确定性去重：只合并规范化签名完全相同的条目（命题=statement+anchors；
 *   材料=label/kind+anchor；问题=text；步骤=summary+规范化 anchors+targets），
 *   相同文本但锚点/目标不同的条目绝不合并；重复条目的局部 id 全部重映射到保留的全局 id；
 * - paperSummary 保留各段摘要并加【第 N 段】前缀；generationWarnings 带段前缀汇总；
 * - 覆盖元数据记录二次切块/边界空白规范化/不可切分告警、去重计数；全文合并结果仍须通过原文锚点校验。
 */

export interface ArgumentSegmentExtraction {
  chunk: ArgumentBlockChunk;
  /** 已由 sanitizeGeneratedRecord 校验/净化、编号为本段局部编号的记录。 */
  record: ArgumentRecord;
  issues: ArgumentIssue[];
}

export interface MergeArgumentSegmentsOptions {
  documentId: string;
  title: string;
  revision: string;
  parserVersion: string;
  model: string;
  promptVersion: string;
  scope?: string;
}

export interface ArgumentGenerationWarning {
  path: string;
  message: string;
}

export interface MergeArgumentSegmentsResult {
  record: ArgumentRecord;
  warnings: ArgumentGenerationWarning[];
}

function globalId(prefix: 'p' | 'm' | 'q' | 's', sequence: number): string {
  return `${prefix}${String(sequence).padStart(2, '0')}`;
}

function requireMapped(
  map: Map<string, string>,
  localId: string,
  kind: string,
  chunkLabel: string
): string {
  const mapped = map.get(localId);
  if (!mapped) {
    throw new Error(`分段合并失败（${chunkLabel}）：${kind} 引用无法映射（${localId}）`);
  }
  return mapped;
}

function chunkIdentity(chunk: ArgumentBlockChunk): string {
  return JSON.stringify({
    index: chunk.index,
    blockIds: chunk.blockIds,
    inputChars: chunk.inputChars,
    promptChars: chunk.promptChars,
    oversized: chunk.oversized,
    split: chunk.split === true,
    splitBlockId: chunk.splitBlockId ?? null,
    pieceIndex: chunk.pieceIndex ?? null,
    pieceCount: chunk.pieceCount ?? null,
    adaptivePath: chunk.adaptivePath ?? null,
    adaptiveBudget: chunk.adaptiveBudget ?? null,
    adaptiveDepth: chunk.adaptiveDepth ?? null
  });
}

function compactText(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function anchorSignature(anchor: ArgumentAnchor | undefined): string {
  if (!anchor) return '';
  return JSON.stringify([
    compactText(anchor.blockId),
    compactText(anchor.hash),
    typeof anchor.page === 'number' ? anchor.page : null,
    compactText(anchor.quote)
  ]);
}

function anchorsSignature(anchors: readonly ArgumentAnchor[] | undefined): string {
  return (Array.isArray(anchors) ? anchors : [])
    .map((anchor) => anchorSignature(anchor))
    .sort()
    .join(';');
}

function propositionSignature(prop: ArgumentProposition): string {
  return `${compactText(prop.statement)}||${anchorsSignature(prop.anchors)}`;
}

function materialSignature(material: ArgumentMaterial): string {
  const kindFree = compactText((material as { kindFree?: unknown }).kindFree ?? (material as { kind?: unknown }).kind);
  return `${compactText(material.label)}||${kindFree}||${anchorSignature(material.anchor)}`;
}

function questionSignature(question: ArgumentQuestion): string {
  return compactText(question.text);
}

function targetSignature(target: ArgumentStep['targets'][number]): string {
  return JSON.stringify([
    compactText(target.propositionId),
    compactText(target.stance),
    compactText(target.basis),
    compactText((target as { label?: unknown }).label)
  ]);
}

function stepSignature(step: ArgumentStep, mappedTargets: ArgumentStep['targets']): string {
  return JSON.stringify({
    summary: compactText(step.summary),
    anchors: (Array.isArray(step.anchors) ? step.anchors : []).map((anchor) => anchorSignature(anchor)).sort(),
    targets: mappedTargets.map((target) => targetSignature(target)).sort()
  });
}

export function mergeArgumentSegments(
  plan: ArgumentChunkPlan,
  segments: ReadonlyArray<ArgumentSegmentExtraction>,
  options: MergeArgumentSegmentsOptions
): MergeArgumentSegmentsResult {
  if (plan.chunks.length !== segments.length) {
    throw new Error(`分段抽取结果不完整：计划 ${plan.chunks.length} 段，实际仅完成 ${segments.length} 段`);
  }
  for (let i = 0; i < plan.chunks.length; i += 1) {
    const planned = plan.chunks[i]!;
    const actual = segments[i]?.chunk;
    if (!actual || chunkIdentity(actual) !== chunkIdentity(planned)) {
      throw new Error(`分段抽取结果与计划不一致：第 ${planned.index} 段块范围/切块信息不匹配`);
    }
  }

  const propositions: ArgumentProposition[] = [];
  const materials: ArgumentMaterial[] = [];
  const questions: ArgumentQuestion[] = [];
  const steps: ArgumentStep[] = [];
  const warnings: ArgumentGenerationWarning[] = [];
  const summaries: string[] = [];
  const stepsBySegment = new Array<number>(segments.length).fill(0);
  const propBySignature = new Map<string, string>();
  const materialBySignature = new Map<string, string>();
  const questionBySignature = new Map<string, string>();
  const stepBySignature = new Map<string, string>();
  let propSeq = 0;
  let materialSeq = 0;
  let questionSeq = 0;
  let stepSeq = 0;
  let dedupedPropositions = 0;
  let dedupedMaterials = 0;
  let dedupedQuestions = 0;
  let dedupedSteps = 0;
  const segmentCount = segments.length;

  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i]!;
    const chunkLabel = `第 ${segment.chunk.index}/${segmentCount} 段`;

    const propIdMap = new Map<string, string>();
    for (const prop of segment.record.propositions) {
      const signature = propositionSignature(prop);
      const existing = propBySignature.get(signature);
      if (existing) {
        dedupedPropositions += 1;
        propIdMap.set(prop.id, existing);
        continue;
      }
      propSeq += 1;
      const mappedId = globalId('p', propSeq);
      propBySignature.set(signature, mappedId);
      propIdMap.set(prop.id, mappedId);
      propositions.push({ ...prop, id: mappedId });
    }

    const materialIdMap = new Map<string, string>();
    for (const material of segment.record.materials) {
      const signature = materialSignature(material);
      const existing = materialBySignature.get(signature);
      if (existing) {
        dedupedMaterials += 1;
        materialIdMap.set(material.id, existing);
        continue;
      }
      materialSeq += 1;
      const mappedId = globalId('m', materialSeq);
      materialBySignature.set(signature, mappedId);
      materialIdMap.set(material.id, mappedId);
      materials.push({ ...material, id: mappedId });
    }

    const questionIdMap = new Map<string, string>();
    for (const question of segment.record.questions) {
      const signature = questionSignature(question);
      const existing = questionBySignature.get(signature);
      if (existing) {
        dedupedQuestions += 1;
        questionIdMap.set(question.id, existing);
        continue;
      }
      questionSeq += 1;
      const mappedId = globalId('q', questionSeq);
      questionBySignature.set(signature, mappedId);
      questionIdMap.set(question.id, mappedId);
      questions.push({ ...question, id: mappedId });
    }

    interface PendingStep {
      step: ArgumentStep;
      mappedId: string;
      mappedTargets: ArgumentStep['targets'];
      mappedOffers: ArgumentStep['offers'];
      mappedQuestion: string | null | undefined;
    }
    const stepIdMap = new Map<string, string>();
    const uniqueSteps: PendingStep[] = [];
    for (const step of segment.record.steps) {
      const mappedTargets = step.targets.map((target) => ({
        ...target,
        propositionId: requireMapped(propIdMap, target.propositionId, 'targets.propositionId', chunkLabel)
      }));
      const mappedOffers = step.offers?.map((offer) => {
        const next = { ...offer };
        if (typeof offer.materialId === 'string' && offer.materialId) {
          next.materialId = requireMapped(materialIdMap, offer.materialId, 'offers.materialId', chunkLabel);
        }
        return next;
      });
      const mappedQuestion =
        typeof step.question === 'string' && step.question
          ? requireMapped(questionIdMap, step.question, 'question', chunkLabel)
          : (step.question ?? null);
      const signature = stepSignature(step, mappedTargets);
      const existing = stepBySignature.get(signature);
      if (existing) {
        dedupedSteps += 1;
        stepIdMap.set(step.id, existing);
        continue;
      }
      stepSeq += 1;
      const mappedId = globalId('s', stepSeq);
      stepBySignature.set(signature, mappedId);
      stepIdMap.set(step.id, mappedId);
      uniqueSteps.push({ step, mappedId, mappedTargets, mappedOffers, mappedQuestion });
    }
    // 第二遍再映射 buildsOn：这样去重后重复步骤的局部 id 也能指向被保留的全局步骤。
    for (const pending of uniqueSteps) {
      const { step, mappedId, mappedTargets, mappedOffers, mappedQuestion } = pending;
      const mappedBuildsOn = step.buildsOn?.map((link) => {
        const next = { ...link };
        if (typeof link.stepId === 'string' && link.stepId) {
          next.stepId = requireMapped(stepIdMap, link.stepId, 'buildsOn.stepId', chunkLabel);
        }
        if (typeof link.propositionId === 'string' && link.propositionId) {
          next.propositionId = requireMapped(propIdMap, link.propositionId, 'buildsOn.propositionId', chunkLabel);
        }
        return next;
      });
      steps.push({
        ...step,
        id: mappedId,
        targets: mappedTargets,
        ...(mappedBuildsOn ? { buildsOn: mappedBuildsOn } : {}),
        ...(mappedOffers ? { offers: mappedOffers } : {}),
        question: mappedQuestion,
        status: 'candidate'
      });
    }
    stepsBySegment[i] = uniqueSteps.length;

    const summary = segment.record.paperSummary?.trim() ?? '';
    if (summary) summaries.push(segmentCount > 1 ? `【第 ${segment.chunk.index} 段】${summary}` : summary);

    for (const issue of segment.issues) {
      warnings.push({
        path: `segment[${segment.chunk.index}].${issue.path}`,
        message: `[${chunkLabel}] ${issue.message}`
      });
    }
  }

  const coverageWarnings: ArgumentGenerationWarning[] = [];
  if (plan.splitBlockIds.length > 0) {
    const ids = plan.splitBlockIds.slice(0, 8).join('、');
    coverageWarnings.push({
      path: '文档覆盖',
      message: `超预算单块已确定性二次切块：${plan.splitBlockIds.length} 个原块（${ids}${plan.splitBlockIds.length > 8 ? '…' : ''}）切成 ${plan.splitPieces} 片；每片保留原 blockId/hash、原文未截断，仅裁掉切点边界空白（规范化 ${plan.boundaryWhitespaceNormalized} 字）`
    });
  }
  if (plan.unsplittableBlockIds.length > 0) {
    const ids = plan.unsplittableBlockIds.slice(0, 8).join('、');
    coverageWarnings.push({
      path: '文档覆盖',
      message: `单块超预算且无法再切分告警：${plan.unsplittableBlockIds.length} 个原块（${ids}${plan.unsplittableBlockIds.length > 8 ? '…' : ''}）在单段预算 ${plan.maxInputChars} 字符下无法保留输入标记并切出片段，只能整块单独送入；可能超出模型上下文预算，建议增大输入预算、人工拆分该块或更换模型`
    });
  }
  for (const reason of plan.uncoveredReasons) {
    coverageWarnings.push({ path: '文档覆盖', message: `原文未完整覆盖：${reason}` });
  }
  if (plan.adaptiveSplits && plan.adaptiveSplits > 0) {
    coverageWarnings.push({
      path: '文档覆盖',
      message: `模型超时自适应再切分 ${plan.adaptiveSplits} 次（最大深度 ${plan.maxAdaptiveDepth ?? 0}）；已完成叶子段使用更低输入预算，未重跑已完成段`
    });
  }
  const allWarnings = [...coverageWarnings, ...warnings];

  const coverage: ArgumentExtractionCoverage = {
    version: 'argument-coverage-v1',
    maxInputChars: plan.maxInputChars,
    chunkCount: plan.chunks.length,
    completedChunks: segments.length,
    totalBlocks: plan.totalBlocks,
    coveredBlocks: plan.coveredBlocks,
    totalChars: plan.totalChars,
    coveredChars: plan.coveredChars,
    fullCoverage: plan.fullCoverage && segments.length === plan.chunks.length,
    oversizedBlocks: plan.oversizedBlockIds.length,
    oversizedBlockIds: [...plan.oversizedBlockIds],
    splitBlocks: plan.splitBlockIds.length,
    splitBlockIds: [...plan.splitBlockIds],
    splitPieces: plan.splitPieces,
    unsplittableBlocks: plan.unsplittableBlockIds.length,
    unsplittableBlockIds: [...plan.unsplittableBlockIds],
    boundaryWhitespaceNormalized: plan.boundaryWhitespaceNormalized,
    dedupedSteps,
    dedupedPropositions,
    dedupedMaterials,
    dedupedQuestions,
    uncoveredReasons: [...plan.uncoveredReasons],
    chunks: plan.chunks.map((chunk, index) => ({
      index: chunk.index,
      blockCount: chunk.blocks.length,
      blockIds: [...chunk.blockIds],
      inputChars: chunk.inputChars,
      promptChars: chunk.promptChars,
      steps: stepsBySegment[index]!,
      oversized: chunk.oversized,
      ...(chunk.split
        ? {
            split: true,
            ...(chunk.splitBlockId ? { splitBlockId: chunk.splitBlockId } : {}),
            ...(chunk.pieceIndex !== undefined ? { pieceIndex: chunk.pieceIndex } : {}),
            ...(chunk.pieceCount !== undefined ? { pieceCount: chunk.pieceCount } : {})
          }
        : {})
      ,
      ...(chunk.adaptivePath
        ? {
            adaptivePath: chunk.adaptivePath,
            ...(chunk.adaptiveBudget !== undefined ? { adaptiveBudget: chunk.adaptiveBudget } : {}),
            ...(chunk.adaptiveDepth !== undefined ? { adaptiveDepth: chunk.adaptiveDepth } : {})
          }
        : {})
    }))
    ,
    ...((plan.adaptiveSplits ?? 0) > 0 || (plan.adaptiveEvents?.length ?? 0) > 0
      ? {
          adaptiveSplits: plan.adaptiveSplits ?? plan.adaptiveEvents?.length ?? 0,
          maxAdaptiveDepth: plan.maxAdaptiveDepth ?? 0,
          adaptiveEvents: (plan.adaptiveEvents ?? []).map((event) => ({
            ...event,
            childPaths: [...event.childPaths],
            childBudgets: [...event.childBudgets],
            childBlockIds: event.childBlockIds.map((ids) => [...ids]),
            childPromptChars: [...event.childPromptChars]
          }))
        }
      : {})
  };

  const paperSummary = summaries.length > 0 ? summaries.join('\n\n') : undefined;
  const record: ArgumentRecord = {
    documentId: options.documentId,
    title: options.title,
    status: 'candidate',
    ...(paperSummary !== undefined ? { paperSummary } : {}),
    questions,
    propositions,
    materials,
    steps,
    revision: options.revision,
    parserVersion: options.parserVersion,
    model: options.model,
    promptVersion: options.promptVersion,
    ...(options.scope ? { scope: options.scope } : {}),
    ...(allWarnings.length > 0 ? { generationWarnings: allWarnings } : {}),
    extractionCoverage: coverage
  };
  return { record, warnings: allWarnings };
}
