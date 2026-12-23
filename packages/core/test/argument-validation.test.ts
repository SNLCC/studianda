import { describe, expect, it } from 'vitest';
import {
  ARGUMENT_VALIDATION_THRESHOLDS,
  aggregateAnchorIntegrity,
  assignStepByFacetOverlap,
  compactQuoteText,
  computeReferenceCoverage,
  computeRunAgreement,
  computeStructuralDeviation,
  evaluateValidationDecision,
  quotesOverlap,
  validateAnchorsAgainstBlocks
} from '../src/argument-model/validation.js';

/** 正式验证自动指标与 G1/G3/G5 门槛的合成单测（不含真实语料/密钥）。 */

const blocks = {
  documentId: 'doc-demo',
  revision: 'rev-1',
  parserVersion: 'blocks/test',
  sections: [],
  blocks: [
    { id: 'b1', page: 1, kind: 'paragraph', section: 0, sectionId: 's0', text: 'TESTB1_ALPHA_0001_BRAVO_0002_END_X01', hash: 'hb1', bbox: [0, 0, 1, 1], lines: 1, lineStart: 1, lineEnd: 1 },
    { id: 'b2', page: 1, kind: 'paragraph', section: 0, sectionId: 's0', text: 'TESTB2_DELTA_0011_ECHO_0012_FOXTROT_END', hash: 'hb2', bbox: [0, 0, 1, 1], lines: 1, lineStart: 2, lineEnd: 2 },
    { id: 'b3', page: 2, kind: 'paragraph', section: 0, sectionId: 's0', text: 'TESTB3_GOLF_0021_HOTEL_0022_INDIA_99_X', hash: 'hb3', bbox: [0, 0, 1, 1], lines: 1, lineStart: 3, lineEnd: 3 }
  ]
};

function anchor(blockId: string, hash: string, quote: string, page = 1) {
  return { blockId, hash, page, quote };
}
function step(id: string, blockId: string, hash: string, quote: string, page = 1) {
  return {
    id,
    anchors: [anchor(blockId, hash, quote, page)],
    summary: `TEST_STEP_SUMMARY_${id}`,
    targets: [],
    facets: { dialecticalFunction: ['给出理由或依据'], inferenceForm: ['因果推断'], materialKind: ['其他'], targetKind: ['解释性主张'] }
  };
}
const validRecord = {
  documentId: 'doc-demo',
  title: 'TEST_DOCUMENT_TITLE_001',
  steps: [
    step('s1', 'b1', 'hb1', 'TESTB1_ALPHA_0001'),
    step('s2', 'b2', 'hb2', 'TESTB2_DELTA_0011')
  ],
  propositions: [{ id: 'p1', statement: 'TEST_PROPOSITION_PLACEHOLDER', role: 'core_thesis', basis: 'inferred', anchors: [anchor('b3', 'hb3', 'TESTB3_GOLF_0021', 2)] }],
  materials: [{ id: 'm1', kind: 'text', label: 'TEST_MATERIAL_LABEL', anchor: anchor('b1', 'hb1', 'TESTB1_ALPHA_0001') }],
  questions: []
};

describe('锚点完整性硬门槛（锚点/引文/块）', () => {
  it('全部锚点逐字/hash/块匹配时 100% 通过', () => {
    const result = validateAnchorsAgainstBlocks(validRecord, blocks, 'doc-demo');
    expect(result.anchorsChecked).toBe(4);
    expect(result.validAnchors).toBe(4);
    expect(result.invalidAnchors).toBe(0);
    expect(result.integrityRatio).toBe(1);
    expect(result.issues).toEqual([]);
  });

  it('改写引文、改 hash、引用不存在块均计为无效，并保留问题路径', () => {
    const broken = {
      ...validRecord,
      steps: [
        step('s1', 'b1', 'hb1', 'TESTB1_ALPHA_0001'),
        step('s2', 'b2', 'wrong-hash', 'TESTB2_DELTA_0011'),
        step('s3', 'b-missing', 'hb2', 'TESTB2_DELTA_0011')
      ],
      materials: [{ ...validRecord.materials[0], anchor: anchor('b1', 'hb1', 'MUTATED_QUOTE_TOKEN_001') }]
    };
    const result = validateAnchorsAgainstBlocks(broken, blocks, 'doc-demo');
    expect(result.anchorsChecked).toBe(5);
    expect(result.validAnchors).toBe(2);
    expect(result.invalidAnchors).toBe(3);
    expect(result.integrityRatio).toBeCloseTo(0.4);
    expect(result.issues.some((issue) => issue.message.includes('hash'))).toBe(true);
    expect(result.issues.some((issue) => issue.message.includes('不存在'))).toBe(true);
    expect(result.issues.some((issue) => issue.message.includes('逐字'))).toBe(true);
  });

  it('块缓存缺失时无法通过；汇总按总锚点数算比例', () => {
    const empty = validateAnchorsAgainstBlocks(validRecord, { blocks: [] });
    expect(empty.integrityRatio).toBeNull();
    expect(empty.issues[0]?.message).toContain('原文块缓存');
    const agg = aggregateAnchorIntegrity([
      validateAnchorsAgainstBlocks(validRecord, blocks),
      { checkedRecords: 1, anchorsChecked: 1, validAnchors: 0, invalidAnchors: 1, integrityRatio: 0, issues: [{ path: 'x', message: 'y' }] }
    ]);
    expect(agg.checkedRecords).toBe(2);
    expect(agg.anchorsChecked).toBe(5);
    expect(agg.validAnchors).toBe(4);
    expect(agg.integrityRatio).toBeCloseTo(0.8);
  });
});

describe('参考覆盖/漏项与重复运行一致性（自动指标）', () => {
  it('参考覆盖区分锚点块覆盖与引文软覆盖，并报告漏项 ID 与块精确率/召回率', () => {
    const candidate = {
      steps: [
        step('c1', 'b1', 'hb1', 'TESTB1_ALPHA_0001'),
        step('c2', 'b3', 'hb3', 'TESTB3_GOLF_0021', 2)
      ]
    };
    const cov = computeReferenceCoverage(validRecord, candidate);
    expect(cov.referenceSteps).toBe(2);
    expect(cov.candidateSteps).toBe(2);
    expect(cov.blockCoveredReferenceSteps).toBe(1);
    expect(cov.blockCoverage).toBe(0.5);
    expect(cov.quoteLinkedReferenceSteps).toBe(1);
    expect(cov.quoteCoverage).toBe(0.5);
    expect(cov.omittedByAnchorBlockStepIds).toEqual(['s2']);
    expect(cov.omittedByQuoteStepIds).toEqual(['s2']);
    // ref 步骤块 {b1,b2}；candidate 步骤块 {b1,b3}
    expect(cov.sharedAnchorBlockCount).toBe(1);
    expect(cov.anchorBlockRecall).toBeCloseTo(0.5);
    expect(cov.anchorBlockPrecision).toBeCloseTo(0.5);
    expect(cov.extraCandidateAnchorBlockCount).toBe(1);
  });

  it('引文相似：紧凑序列忽略标点空白；包含或共享 ≥12 字片段算重叠；改写不算', () => {
    expect(compactQuoteText('A，B。 C！')).toBe('ABC');
    expect(quotesOverlap('TESTB1_ALPHA_0001', 'TESTB1 ALPHA_0001')).toBe(true);
    expect(quotesOverlap('TESTB1_ALPHA_0001_BRAVO_0002_END_X01', 'TESTB1_ALPHA_0001')).toBe(true);
    expect(quotesOverlap('TESTB1_ALPHA_0001', 'TESTB2_DELTA_0011')).toBe(false);
    expect(quotesOverlap('短引文', '短引文')).toBe(false);
  });

  it('重复运行一致性：相同步骤引文匹配 F1=1；少一步/不同引文降低 F1 与块 Jaccard', () => {
    const same = computeRunAgreement(validRecord, validRecord);
    expect(same.stepCountDeltaAbs).toBe(0);
    expect(same.matchedStepCount).toBe(2);
    expect(same.stepContentF1).toBe(1);
    expect(same.stepAnchorBlockJaccard).toBe(1);
    const variant = {
      steps: [
        step('c1', 'b1', 'hb1', 'TESTB1_ALPHA_0001'),
        step('c2', 'b3', 'hb3', 'TESTB3_GOLF_0021', 2),
        step('c3', 'b2', 'hb2', 'TESTB2_DELTA_0011')
      ]
    };
    const diff = computeRunAgreement(validRecord, variant);
    expect(diff.stepCountDeltaAbs).toBe(1);
    expect(diff.matchedStepCount).toBe(2);
    expect(diff.stepContentF1).toBeCloseTo(0.8);
    // A 步骤块 {b1,b2}；B {b1,b3,b2} → Jaccard 2/3
    expect(diff.stepAnchorBlockJaccard).toBeCloseTo(2 / 3);
  });

  it('结构偏差：原始输出被净化丢弃的步骤/锚点计入；不可解析输入标记 rawParseable=false', () => {
    const raw = {
      steps: [
        { ...step('r1', 'b1', 'hb1', 'TESTB1_ALPHA_0001') },
        { ...step('r2', 'b2', 'hb2', 'TESTB2_DELTA_0011') },
        { ...step('r3', 'b2', 'hb2', 'TESTB2_DELTA_0011') }
      ],
      propositions: [{ anchors: [{ blockId: 'b3', hash: 'hb3', quote: 'TESTB3_GOLF_0021' }] }],
      materials: [{ anchor: { blockId: 'b1', hash: 'hb1', quote: 'TESTB1_ALPHA_0001' } }],
      questions: [{ anchors: [{ blockId: 'b1', hash: 'hb1', quote: 'TESTB1_ALPHA_0001' }] }]
    };
    const dev = computeStructuralDeviation({ rawParsed: raw, cleanSteps: 2, cleanAnchors: 3, issueCount: 2 });
    expect(dev.rawParseable).toBe(true);
    expect(dev.rawSteps).toBe(3);
    expect(dev.rawAnchors).toBe(6);
    expect(dev.droppedStepCount).toBe(1);
    expect(dev.droppedAnchorCount).toBe(3);
    expect(dev.anchorRetentionRatio).toBe(0.5);
    expect(dev.issueCount).toBe(2);
    const unparsed = computeStructuralDeviation({ rawParsed: null, cleanSteps: null, cleanAnchors: null, issueCount: 0 });
    expect(unparsed.rawParseable).toBe(false);
    expect(unparsed.droppedStepCount).toBeNull();
  });

  it('分面重叠代理：精确标签重叠最高者命中，并列都返回，零重叠返回空', () => {
    const clusters = [
      { id: 'C1', profile: { dialecticalFunction: ['给出理由或依据'], inferenceForm: ['因果推断'], materialKind: ['其他'] } },
      { id: 'C2', profile: { dialecticalFunction: ['回应反例或竞争解释'], inferenceForm: ['概念分析或定义'] } },
      { id: 'C3', profile: { dialecticalFunction: ['给出理由或依据'], inferenceForm: ['因果推断'], materialKind: ['其他'] } }
    ];
    const tie = assignStepByFacetOverlap(
      { dialecticalFunction: ['给出理由或依据'], inferenceForm: ['因果推断'], materialKind: ['其他'], targetKind: ['解释性主张'] },
      clusters
    );
    expect(tie.topScore).toBe(3);
    expect(tie.clusterIds.sort()).toEqual(['C1', 'C3']);
    const none = assignStepByFacetOverlap({ dialecticalFunction: ['不存在的标签'] }, clusters);
    expect(none).toMatchObject({ topScore: 0, clusterIds: [] });
  });
});

describe('G1/G3/G5 门槛与 go/no-go 判定（缺证据必须阻断）', () => {
  const passing = {
    anchorIntegrity: { checkedRecords: 7, anchorsChecked: 225, validAnchors: 225, invalidAnchors: 0 },
    humanAgreement: { independentAnnotators: 2, stepF1: 0.85, coreFacetAlpha: 0.82, attachmentKappa: 0.72, expertPrecision: 0.86, expertRecall: 0.84 },
    routeHoldout: { papers: 2, independentReaders: 2, assessedPapers: 2, fullOrPartialPapers: 2, substantiveErrors: 0 },
    qualityValidity: { gradedItems: 10, highLowSamples: 4, distinguished: true },
    agentBlind: { independentReviews: 2, evaluable: 10, metThreshold: 9 }
  };

  it('阈值常量与策略一致（0.80 / 0.80 / 0.67 / 0.80 / 2 位读者）', () => {
    expect(ARGUMENT_VALIDATION_THRESHOLDS).toMatchObject({
      stepF1Min: 0.8,
      coreFacetAlphaMin: 0.8,
      attachmentKappaMin: 0.67,
      expertPrecisionMin: 0.8,
      expertRecallMin: 0.8,
      routeHoldoutFullOrPartialMin: 0.8,
      routeHoldoutIndependentReadersMin: 2,
      agentBlindIndependentReviewsMin: 2,
      agentBlindPassRateMin: 0.8
    });
  });

  it('全部门槛满足才 go；只有锚点硬门槛通过时仍 no-go（未测阻断）', () => {
    const go = evaluateValidationDecision(passing);
    expect(go.decision).toBe('go');
    expect(go.closureStatus).toBe('pass');
    expect(go.blockers).toEqual([]);

    const blocked = evaluateValidationDecision({ anchorIntegrity: passing.anchorIntegrity });
    expect(blocked.decision).toBe('no-go');
    expect(blocked.closureStatus).toBe('not_measured');
    expect(blocked.gates.find((gate) => gate.id === 'hard.anchorIntegrity')?.status).toBe('pass');
    for (const id of ['G1.humanAgreement', 'G2.routeHoldout', 'G3.qualityValidity', 'G5.agentBlind']) {
      expect(blocked.gates.find((gate) => gate.id === id)?.status).toBe('not_measured');
    }
    expect(blocked.blockers.some((item) => item.includes('第二位独立标注者'))).toBe(true);
    expect(blocked.blockers.some((item) => item.includes('独立读者'))).toBe(true);
    expect(blocked.blockers.some((item) => item.includes('质量分级'))).toBe(true);
  });

  it('门槛不达标给 fail：单标者/低 F1、α、κ、自评无独立读者、错锚点、质量不区分都必须阻止 go', () => {
    const singleAnnotator = evaluateValidationDecision({
      ...passing,
      humanAgreement: { ...passing.humanAgreement, independentAnnotators: 1, stepF1: 0.7, coreFacetAlpha: 0.6, attachmentKappa: 0.5 }
    });
    expect(singleAnnotator.decision).toBe('no-go');
    expect(singleAnnotator.gates.find((gate) => gate.id === 'G1.humanAgreement')?.status).toBe('not_measured');

    const failAgreement = evaluateValidationDecision({
      ...passing,
      humanAgreement: { ...passing.humanAgreement, independentAnnotators: 2, stepF1: 0.7, coreFacetAlpha: 0.6, attachmentKappa: 0.5 }
    });
    expect(failAgreement.decision).toBe('no-go');
    expect(failAgreement.gates.find((gate) => gate.id === 'G1.humanAgreement')?.status).toBe('fail');

    const selfAssessedOnly = evaluateValidationDecision({
      ...passing,
      routeHoldout: { papers: 2, independentReaders: 0, assessedPapers: 2, fullOrPartialPapers: 2, substantiveErrors: 0 }
    });
    expect(selfAssessedOnly.gates.find((gate) => gate.id === 'G2.routeHoldout')?.status).toBe('not_measured');
    expect(selfAssessedOnly.decision).toBe('no-go');

    const holdoutFail = evaluateValidationDecision({
      ...passing,
      routeHoldout: { papers: 2, independentReaders: 2, assessedPapers: 2, fullOrPartialPapers: 1, substantiveErrors: 0 }
    });
    expect(holdoutFail.gates.find((gate) => gate.id === 'G2.routeHoldout')?.status).toBe('fail');
    expect(holdoutFail.decision).toBe('no-go');

    const badAnchor = evaluateValidationDecision({
      ...passing,
      anchorIntegrity: { checkedRecords: 7, anchorsChecked: 225, validAnchors: 224, invalidAnchors: 1 }
    });
    expect(badAnchor.gates.find((gate) => gate.id === 'hard.anchorIntegrity')?.status).toBe('fail');
    expect(badAnchor.decision).toBe('no-go');

    const badQuality = evaluateValidationDecision({
      ...passing,
      qualityValidity: { gradedItems: 10, highLowSamples: 4, distinguished: false }
    });
    expect(badQuality.gates.find((gate) => gate.id === 'G3.qualityValidity')?.status).toBe('fail');
    expect(badQuality.decision).toBe('no-go');

    const badBlind = evaluateValidationDecision({
      ...passing,
      agentBlind: { independentReviews: 2, evaluable: 10, metThreshold: 7 }
    });
    expect(badBlind.gates.find((gate) => gate.id === 'G5.agentBlind')?.status).toBe('fail');
    expect(badBlind.decision).toBe('no-go');
  });
});
