import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import type { ArgumentClusterRecord, ArgumentRecord, ArgumentRouteRecord, DocumentBlocks } from '@studianda/shared';
import { Store } from '../src/store.js';

/**
 * G8 评估闭环：自动验证报告 → 库主复核 → 评估记录 → 可推荐就绪。
 * 全部使用合成文本；独立证据缺省必须 no-go/not_measured，不伪造通过。
 */

const root = mkdtempSync(join(tmpdir(), 'studianda-route-validation-'));
const store = new Store(root);
afterAll(() => {
  store.close?.();
  rmSync(root, { recursive: true, force: true });
});

const B1 = 'TESTB1_ALPHA_0001_BRAVO_0002_END_X01';
const B2 = 'TESTB2_DELTA_0011_ECHO_0012_FOXTROT_END';

function makeBlocks(documentId: string): DocumentBlocks {
  return {
    documentId,
    revision: 'rev-validation',
    parserVersion: 'blocks/test',
    sections: [],
    blocks: [
      {
        id: 'b1',
        page: 1,
        kind: 'paragraph',
        section: 0,
        sectionId: 's0',
        text: B1,
        bbox: [0, 0, 1, 1],
        lines: 1,
        lineStart: 1,
        lineEnd: 1,
        hash: 'hash-b1'
      },
      {
        id: 'b2',
        page: 1,
        kind: 'paragraph',
        section: 0,
        sectionId: 's0',
        text: B2,
        bbox: [0, 0, 1, 1],
        lines: 1,
        lineStart: 2,
        lineEnd: 2,
        hash: 'hash-b2'
      }
    ]
  } as unknown as DocumentBlocks;
}

function makeRecord(documentId: string, title: string): ArgumentRecord {
  const step = (id: string, blockId: string, hash: string, quote: string, summary: string) => ({
    id,
    anchors: [{ blockId, hash, page: 1, quote }],
    summary,
    targets: [],
    facets: {
      dialecticalFunction: ['给出理由或依据'],
      inferenceForm: ['因果推断'],
      materialKind: ['其他'],
      targetKind: ['规范或评价主张']
    },
    status: 'reviewed' as const
  });
  return {
    documentId,
    title,
    status: 'reviewed',
    questions: [],
    propositions: [],
    materials: [],
    steps: [
      step('s01', 'b1', 'hash-b1', 'TESTB1_ALPHA_0001', '提出核对刻度的正面理由'),
      step('s02', 'b2', 'hash-b2', 'TESTB2_DELTA_0011', '指出相反观点忽视了夜间漂移')
    ]
  };
}

function setupRoute(prefix: string): {
  route: ArgumentRouteRecord;
  c1: ArgumentClusterRecord;
  c2: ArgumentClusterRecord;
  docIds: string[];
} {
  const docIds = [`${prefix}-a`, `${prefix}-b`, `${prefix}-c`];
  for (const [index, documentId] of docIds.entries()) {
    store.saveArgumentRecord(makeRecord(documentId, `TEST_DOCUMENT_${index + 1}`));
  }
  const c1 = store.createArgumentCluster({
    name: 'TEST_CLUSTER_01',
    definition: '先核对刻度',
    members: docIds.map((documentId) => ({ documentId, stepId: 's01' }))
  });
  const c2 = store.createArgumentCluster({
    name: 'TEST_CLUSTER_02',
    definition: '回应相反观点',
    members: docIds.map((documentId) => ({ documentId, stepId: 's02' }))
  });
  store.updateArgumentCluster(c1.id, { status: 'reviewed' });
  store.updateArgumentCluster(c2.id, { status: 'reviewed' });
  const route = store.createArgumentRoute({
    name: `${prefix} 合成路线`,
    definition: '先核对刻度，再回应相反观点',
    questionType: '如何核对样例刻度？',
    targetType: '规范或评价主张',
    scope: 'TEST_SCOPE_ROUTE_VALIDATION',
    nodes: [
      { id: 'n1', clusterId: c1.id, label: '核对刻度', role: '起点' },
      { id: 'n2', clusterId: c2.id, label: '回应相反观点', role: '收束' }
    ],
    edges: [{ from: 'n1', to: 'n2', groupType: 'SEQ', label: '随后' }],
    materials: ['TEST_MATERIAL_LABEL'],
    criticalQuestions: ['刻度是否足够？'],
    failureModes: ['TEST_FAILURE_MODE_01'],
    conditions: ['适用于合成样例'],
    evidence: { documentIds: docIds, clusterIds: [c1.id, c2.id] }
  });
  const published = store.updateArgumentRoute(route.id, { status: 'reviewed' });
  return { route: published, c1, c2, docIds };
}

(store as unknown as { getDocumentBlocks: (id: string) => Promise<DocumentBlocks> }).getDocumentBlocks = async (
  documentId: string
) => makeBlocks(documentId);

const passingEvidence = {
  humanAgreement: {
    independentAnnotators: 2,
    stepF1: 0.85,
    coreFacetAlpha: 0.82,
    attachmentKappa: 0.72,
    expertPrecision: 0.86,
    expertRecall: 0.84
  },
  routeHoldout: {
    papers: 2,
    independentReaders: 2,
    fullPapers: 1,
    partialPapers: 1,
    nonePapers: 0,
    substantiveErrors: 0
  },
  qualityValidity: { gradedItems: 10, highLowSamples: 4, distinguished: true },
  agentBlind: { independentReviews: 2, evaluable: 10, metThreshold: 9 }
};

describe('路线自动验证报告与复核闭环', () => {
  it('缺独立证据时自动报告为 no-go/not_measured；复核采纳后可按报告登记 adoption，但不能伪造 holdout/quality 通过', async () => {
    const { route } = setupRoute('rpt');
    const report = await store.generateArgumentRouteValidationReport(route.id);
    expect(report.decision).toBe('no-go');
    expect(report.closureStatus).toBe('not_measured');
    expect(report.reviewStatus).toBe('pending');
    expect(report.metrics).toMatchObject({
      clusterCount: 2,
      nodeCount: 2,
      edgeCount: 1,
      reviewedMemberCount: 6,
      distinctPapers: 3,
      checkedRecordCount: 3,
      anchorsChecked: 6,
      validAnchors: 6,
      invalidAnchors: 0,
      externalEvidenceProvided: false
    });
    expect(report.structuralChecks.every((check) => check.pass)).toBe(true);
    expect(report.gates.find((gate) => gate.id === 'hard.anchorIntegrity')?.status).toBe('pass');
    for (const id of ['G1.humanAgreement', 'G1.expertGold', 'G2.routeHoldout', 'G3.qualityValidity', 'G5.agentBlind']) {
      expect(report.gates.find((gate) => gate.id === id)?.status).toBe('not_measured');
    }
    expect(report.blockers.some((item) => item.includes('第二位独立标注者'))).toBe(true);

    // 未复核：不得作为任何评估依据
    expect(() =>
      store.createArgumentRouteEvaluation(route.id, {
        kind: 'adoption',
        decision: 'passed',
        summary: '未复核不应登记',
        reportId: report.id
      })
    ).toThrow('尚未经库主复核采纳');

    const accepted = store.reviewArgumentRouteValidationReport(route.id, report.id, {
      decision: 'accepted',
      note: '仅采纳结构/锚点自动检查；独立验证仍缺'
    });
    expect(accepted.reviewStatus).toBe('accepted');
    expect(accepted.reviewedBy).toBe('本机库主');
    expect(accepted.reviewedAt).toBeTruthy();

    // adoption 可作为管理采纳记录；holdout/quality 通过必须有报告内的独立证据门槛
    expect(() =>
      store.createArgumentRouteEvaluation(route.id, {
        kind: 'holdout',
        decision: 'passed',
        summary: '不应通过',
        holdoutPapers: 2,
        reportId: report.id
      })
    ).toThrow('独立读者留出');
    expect(() =>
      store.createArgumentRouteEvaluation(route.id, {
        kind: 'quality',
        decision: 'passed',
        summary: '不应通过',
        reportId: report.id
      })
    ).toThrow('质量效度');

    const adoption = store.createArgumentRouteEvaluation(route.id, {
      kind: 'adoption',
      decision: 'passed',
      summary: '依据报告复核采纳为库主采纳记录，仍需独立留出证据才可推荐',
      reportId: report.id
    });
    expect(adoption).toMatchObject({
      kind: 'adoption',
      decision: 'passed',
      evidenceSource: 'validation_report',
      reportId: report.id
    });
    expect(store.getArgumentRouteEvaluationState(route.id).readiness).toMatchObject({
      adoption: true,
      holdout: false,
      recommendable: false
    });
    expect(store.listArgumentRouteValidationReports(route.id)[0]?.evaluationIds).toEqual([adoption.id]);

    // 旧手工通道仍兼容：补一条手工 holdout 后可达可推荐；报告本身仍保持 no-go
    store.createArgumentRouteEvaluation(route.id, {
      kind: 'holdout',
      decision: 'passed',
      summary: '旧手工登记：留出两篇主干可复现',
      holdoutPapers: 2
    });
    expect(store.updateArgumentRoute(route.id, { quality: 'recommended' }).quality).toBe('recommended');
  });

  it('完整外部独立证据可生成 go/pass；复核退回不可登记，采纳后报告支撑的 holdout/quality/adoption 登记并满足可推荐', async () => {
    const { route } = setupRoute('go');
    const report = await store.generateArgumentRouteValidationReport(route.id, {
      generatedBy: 'TEST_GENERATOR_LABEL',
      evidence: passingEvidence
    });
    expect(report.decision).toBe('go');
    expect(report.closureStatus).toBe('pass');
    expect(report.gates.every((gate) => gate.status === 'pass')).toBe(true);
    expect(report.metrics.externalEvidenceProvided).toBe(true);
    expect(report.holdoutCoverage).toMatchObject({
      papers: 2,
      independentReaders: 2,
      assessedPapers: 2,
      fullPapers: 1,
      partialPapers: 1,
      nonePapers: 0,
      fullOrPartialPapers: 2,
      fullOrPartialCoverageRatio: 1,
      fullCoverageRatio: 0.5,
      substantiveErrors: 0
    });
    expect(report.externalEvidence?.humanAgreement?.stepF1).toBe(0.85);
    expect(report.externalEvidence?.routeHoldout?.fullPapers).toBe(1);
    expect(report.externalEvidence?.routeHoldout?.fullOrPartialPapers).toBe(2);
    const storedReport = store.listArgumentRouteValidationReports(route.id)[0]!;
    expect(storedReport.holdoutCoverage?.fullOrPartialCoverageRatio).toBe(1);
    expect(storedReport.externalEvidence?.agentBlind?.metThreshold).toBe(9);

    const rejected = store.reviewArgumentRouteValidationReport(route.id, report.id, {
      decision: 'rejected',
      note: '证据来源需核对'
    });
    expect(rejected.reviewStatus).toBe('rejected');
    expect(() =>
      store.createArgumentRouteEvaluation(route.id, {
        kind: 'adoption',
        decision: 'passed',
        summary: '退回报告不应登记',
        reportId: report.id
      })
    ).toThrow('尚未经库主复核采纳');

    store.reviewArgumentRouteValidationReport(route.id, report.id, { decision: 'accepted', note: '已核对来源' });
    const holdout = store.createArgumentRouteEvaluation(route.id, {
      kind: 'holdout',
      decision: 'passed',
      summary: '按已采纳报告登记独立读者留出评估',
      holdoutPapers: 2,
      reportId: report.id
    });
    const quality = store.createArgumentRouteEvaluation(route.id, {
      kind: 'quality',
      decision: 'passed',
      summary: '按已采纳报告登记质量效度评估',
      reportId: report.id
    });
    const adoption = store.createArgumentRouteEvaluation(route.id, {
      kind: 'adoption',
      decision: 'passed',
      summary: '按已采纳报告登记库主采纳',
      reportId: report.id
    });
    for (const record of [holdout, quality, adoption]) {
      expect(record.evidenceSource).toBe('validation_report');
      expect(record.reportId).toBe(report.id);
    }
    expect(store.getArgumentRouteEvaluationState(route.id).readiness).toEqual({
      contentKey: report.contentKey,
      holdout: true,
      adoption: true,
      quality: true,
      recommendable: true
    });
    const recommended = store.updateArgumentRoute(route.id, { quality: 'recommended' });
    expect(recommended.quality).toBe('recommended');
    expect(store.listArgumentRouteValidationReports(route.id)[0]?.evaluationIds).toEqual([
      holdout.id,
      quality.id,
      adoption.id
    ]);

    // 已被评估引用的 accepted 报告不能退回；路线语义变化后旧报告也不能再复核/登记
    expect(() =>
      store.reviewArgumentRouteValidationReport(route.id, report.id, { decision: 'rejected', note: '试图退回' })
    ).toThrow('已被评估记录引用');
    store.updateArgumentRoute(route.id, { definition: '语义修改后的定义' });
    expect(() =>
      store.reviewArgumentRouteValidationReport(route.id, report.id, { decision: 'accepted', note: '旧报告' })
    ).toThrow('旧路线内容');
    expect(() =>
      store.createArgumentRouteEvaluation(route.id, {
        kind: 'adoption',
        decision: 'passed',
        summary: '旧报告不应登记',
        reportId: report.id
      })
    ).toThrow('路线内容已变化');
    expect(store.getArgumentRouteEvaluationState(route.id).readiness.recommendable).toBe(false);
  });

  it('自动检查失败（锚点改写/依赖失效）时报告 no-go/fail 且不允许按报告登记 adoption', async () => {
    const { route, c1, docIds } = setupRoute('fail');
    const broken = store.getArgumentRecord(docIds[0]!)!;
    store.saveArgumentRecord({
      ...broken,
      steps: broken.steps.map((item) =>
        item.id === 's01'
          ? {
              ...item,
              status: 'candidate' as const,
              anchors: [{ ...item.anchors[0]!, quote: '改写成不存在于原文中的合成句子' }]
            }
          : item
      )
    });
    const report = await store.generateArgumentRouteValidationReport(route.id);
    expect(report.decision).toBe('no-go');
    expect(report.closureStatus).toBe('fail');
    expect(report.structuralChecks.find((check) => check.id === 'route.dependencies')?.pass).toBe(false);
    expect(report.structuralChecks.find((check) => check.id === 'anchors.integrity')?.pass).toBe(false);
    expect(report.gates.find((gate) => gate.id === 'hard.anchorIntegrity')?.status).toBe('fail');
    store.reviewArgumentRouteValidationReport(route.id, report.id, { decision: 'accepted', note: '确认失败' });
    expect(() =>
      store.createArgumentRouteEvaluation(route.id, {
        kind: 'adoption',
        decision: 'passed',
        summary: '失败报告不应登记通过',
        reportId: report.id
      })
    ).toThrow(/自动检查未通过|路线当前依赖已失效/);
    expect(store.getArgumentCluster(c1.id)?.stale).toBe(true);
  });
});

describe('schema 60 → 61 迁移', () => {
  it('旧评估表补 report_id/evidence_source，并创建报告表；重复打开幂等', () => {
    const legacyRoot = mkdtempSync(join(tmpdir(), 'studianda-route-validation-migrate-'));
    try {
      const first = new Store(legacyRoot);
      first.close();
      const raw = new DatabaseSync(join(legacyRoot, 'reader.sqlite3'));
      try {
        raw.exec('DROP TABLE argument_route_validation_reports');
        raw.exec('ALTER TABLE argument_route_evaluations DROP COLUMN report_id');
        raw.exec('ALTER TABLE argument_route_evaluations DROP COLUMN evidence_source');
        raw.prepare("UPDATE schema_meta SET value = '60' WHERE key = 'schema_version'").run();
      } finally {
        raw.close();
      }
      const migrated = new Store(legacyRoot);
      try {
        const columns = (
          migrated as unknown as { db: { prepare: (sql: string) => { all: () => Array<{ name: string }> } } }
        ).db
          .prepare('PRAGMA table_info(argument_route_evaluations)')
          .all()
          .map((column) => column.name);
        expect(columns).toEqual(expect.arrayContaining(['report_id', 'evidence_source']));
        expect(migrated.listArgumentRouteValidationReports('missing-route')).toEqual([]);
        expect(migrated.getArgumentRouteEvaluationState('missing-route')).toBeUndefined();
      } catch (error) {
        // 预期：不存在的路线会报错；这里只确认迁移后的表和接口可读。
        expect(String(error)).toContain('论证路线不存在');
      } finally {
        migrated.close();
      }
      const reopened = new Store(legacyRoot);
      try {
        const version = (
          reopened as unknown as { db: { prepare: (sql: string) => { get: () => { value?: string } } } }
        ).db
          .prepare("SELECT value FROM schema_meta WHERE key = 'schema_version'")
          .get();
        expect(version?.value).toBe('63');
      } finally {
        reopened.close();
      }
    } finally {
      rmSync(legacyRoot, { recursive: true, force: true });
    }
  });
});
