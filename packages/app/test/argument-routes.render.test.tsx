// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApiClient } from '@studianda/api-client';
import type {
  ArgumentRouteRecord,
  ArgumentRouteSummary,
  ArgumentRouteValidationReport,
  ArgumentTaskStatus
} from '@studianda/shared';
import { ArgumentRoutes } from '../src/ArgumentRoutes.js';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function makeRoute(overrides: Partial<ArgumentRouteRecord> = {}): ArgumentRouteRecord {
  return {
    id: 'r1',
    name: '诊断—溯源—出路型论证',
    definition: '先重新界定问题，再追溯根源并给出规范出路',
    questionType: '如何论证一个价值/规范主张？',
    targetType: '规范或评价主张',
    scope: '合成哲学论文',
    status: 'candidate',
    quality: 'recordOnly',
    version: 1,
    nodes: [
      { id: 'n1', clusterId: 'c1', label: '重新界定核心概念', role: '起点', clusterName: '重新界定核心概念或论题', clusterStatus: 'reviewed' },
      { id: 'n2', clusterId: 'c2', label: '追溯根源', role: '中段', clusterName: '追溯并论证社会根源', clusterStatus: 'reviewed' }
    ],
    edges: [{ from: 'n1', to: 'n2', groupType: 'SEQ', label: '随后' }],
    materials: ['可核对的反例', '竞争解释的版本'],
    criticalQuestions: ['反例真的属于旧解释范围吗？'],
    failureModes: ['只有口号没有根源'],
    conditions: ['所诊断现象有可辨识的表现'],
    evidence: { documentIds: ['doc-a', 'doc-b', 'doc-c'], clusterIds: ['c1', 'c2'] },
    updatedAt: '2026-12-17T17:00:00.000Z',
    ...overrides
  };
}

function renderRoutes(api: ApiClient) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ArgumentRoutes api={api} />
    </QueryClientProvider>
  );
}

function makeApi(route: ArgumentRouteRecord, reviewedClusters = 2) {
  const summary: ArgumentRouteSummary = {
    id: route.id,
    name: route.name,
    definition: route.definition,
    status: route.status,
    quality: route.quality,
    version: route.version,
    nodeCount: route.nodes.length,
    paperCount: route.evidence.documentIds.length,
    questionType: route.questionType,
    ...(route.stale ? { stale: true, ...(route.staleReason ? { staleReason: route.staleReason } : {}) } : {}),
    updated: route.updatedAt ?? ''
  };
  const clusters = Array.from({ length: reviewedClusters }, (_, index) => ({
    id: `c${index + 1}`,
    name: `簇${index + 1}`,
    definition: '',
    status: 'reviewed' as const,
    version: 1,
    memberCount: 2,
    distinctPapers: 2,
    updated: ''
  }));
  const updateArgumentRoute = vi.fn(async (_id: string, input: Record<string, unknown>) =>
    makeRoute({ status: input.status === 'reviewed' ? 'reviewed' : input.quality === 'recommended' ? route.status : 'candidate', quality: input.quality === 'recommended' ? 'recommended' : 'recordOnly' })
  );
  const listArgumentRouteHistory = vi.fn(async () => [
    {
      id: 11,
      routeId: route.id,
      version: 1,
      action: 'edit-reopen',
      archived: '2026-12-18T05:00:00.000Z',
      payload: makeRoute({ name: '旧版路线', version: 1, status: 'candidate', quality: 'recordOnly' })
    }
  ]);
  const restoreArgumentRoute = vi.fn(async (_id: string, _historyId: number) =>
    makeRoute({ name: '旧版路线', version: route.version + 1, status: 'candidate', quality: 'recordOnly' })
  );
  const getArgumentRouteEvaluations = vi.fn(async () => ({
    items: [],
    readiness: { contentKey: 'key-1', holdout: true, adoption: true, quality: false, recommendable: true }
  }));
  const createArgumentRouteEvaluation = vi.fn(async (_id: string, input: { kind: string; decision: string; summary: string; holdoutPapers?: number; evaluator?: string }) => ({
    id: 21,
    routeId: route.id,
    routeVersion: route.version,
    contentKey: 'key-1',
    kind: input.kind,
    decision: input.decision,
    summary: input.summary,
    holdoutPapers: input.holdoutPapers ?? 0,
    evaluator: input.evaluator ?? '本机库主',
    created: '2026-12-18T03:00:00.000Z'
  }));
  const makeReport = (overrides: Partial<ArgumentRouteValidationReport> = {}): ArgumentRouteValidationReport => ({
    id: 11,
    routeId: route.id,
    routeVersion: route.version,
    contentKey: 'key-1',
    thresholdVersion: 'argument-validation-gates-2026-12-18',
    decision: 'no-go',
    closureStatus: 'not_measured',
    generatedBy: '本机自动验证',
    created: '2026-12-18T06:00:00.000Z',
    gates: [
      { id: 'hard.anchorIntegrity', status: 'pass', detail: '2 篇 / 4 锚点全部通过', blockers: [] },
      { id: 'G1.humanAgreement', status: 'not_measured', detail: '未进行人工双标/一致性计算', blockers: ['缺第二标注者'] },
      { id: 'G2.routeHoldout', status: 'not_measured', detail: '缺少独立读者留出评估', blockers: ['独立读者 0'] },
      { id: 'G3.qualityValidity', status: 'not_measured', detail: '缺少质量效度', blockers: [] },
      { id: 'G5.agentBlind', status: 'not_measured', detail: '未盲评', blockers: [] }
    ],
    blockers: ['缺少第二位独立标注者', '缺少独立读者留出证据'],
    structuralChecks: [
      { id: 'route.dependencies', label: '路线与引用簇/成员依赖未失效', pass: true, detail: '未发现依赖失效' },
      { id: 'route.graph', label: '路线图无环且边组语义仅 SEQ / AND / OR', pass: true, detail: '有向无环图' },
      { id: 'anchors.integrity', label: '路线所依据记录的锚点/引文逐字校验全部通过', pass: true, detail: '4/4 锚点有效' }
    ],
    metrics: {
      clusterCount: 2,
      nodeCount: 2,
      edgeCount: 1,
      reviewedMemberCount: 4,
      distinctPapers: 3,
      checkedRecordCount: 2,
      anchorsChecked: 4,
      validAnchors: 4,
      invalidAnchors: 0,
      externalEvidenceProvided: false
    },
    reviewStatus: 'pending',
    evaluationIds: [],
    ...overrides
  });
  const listArgumentRouteValidationReports = vi.fn(async (): Promise<ArgumentRouteValidationReport[]> => []);
  const generateArgumentRouteValidationReport = vi.fn(async (_id: string, _input?: unknown) => makeReport());
  const reviewArgumentRouteValidationReport = vi.fn(
    async (_id: string, reportId: number, input: { decision: 'accepted' | 'rejected'; note?: string }) =>
      makeReport({
        id: reportId,
        reviewStatus: input.decision,
        reviewedBy: '本机库主',
        reviewedAt: '2026-12-18T06:05:00.000Z',
        ...(input.note ? { reviewNote: input.note } : {})
      })
  );
  const api = {
    listArgumentRoutes: vi.fn(async () => [summary]),
    getArgumentRoute: vi.fn(async () => route),
    updateArgumentRoute,
    listArgumentRouteHistory,
    restoreArgumentRoute,
    getArgumentRouteEvaluations,
    createArgumentRouteEvaluation,
    listArgumentRouteValidationReports,
    generateArgumentRouteValidationReport,
    reviewArgumentRouteValidationReport,
    makeReport,
    listArgumentClusters: vi.fn(async () => clusters),
    startArgumentRouteInduct: vi.fn(async () => ({ taskId: 'task-r' })),
    getArgumentTask: vi.fn(async (): Promise<ArgumentTaskStatus> => ({
      taskId: 'task-r',
      documentId: '',
      kind: 'route-induct',
      status: 'done',
      stage: 'done',
      done: 1,
      total: 1,
      createdRouteIds: []
    }))
  };
  return { api: api as unknown as ApiClient, updateArgumentRoute, triggers: api };
}

describe('ArgumentRoutes（P3 路线层 · 探索性）', () => {
  it('展示路线节点/边/材料/批评性问题与出处；点「通过并发布」提交 status=reviewed', async () => {
    const route = makeRoute();
    const { api, updateArgumentRoute } = makeApi(route);
    renderRoutes(api);
    expect(await screen.findByRole('heading', { name: '论证路线' })).toBeTruthy();
    expect(await screen.findByText('诊断—溯源—出路型论证')).toBeTruthy();
    expect(await screen.findByText('重新界定核心概念')).toBeTruthy();
    expect(screen.getByText('n1 → n2 〔SEQ〕：随后')).toBeTruthy();
    expect(screen.getByText('可核对的反例')).toBeTruthy();
    expect(screen.getByText('反例真的属于旧解释范围吗？')).toBeTruthy();
    expect(screen.getByText(/2 个受控类型簇 · 3 篇文献实例/)).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: '通过并发布' }));
    await waitFor(() => expect(updateArgumentRoute).toHaveBeenCalledWith('r1', { status: 'reviewed' }));
  });

  it('受控簇不足 2 个时归纳按钮禁用；已发布路线可切换质量等级', async () => {
    const route = makeRoute({ status: 'reviewed', quality: 'recordOnly' });
    const { api, updateArgumentRoute, triggers } = makeApi(route, 1);
    renderRoutes(api);
    const induct = await screen.findByRole('button', { name: '归纳候选路线' });
    await waitFor(() => expect(induct.hasAttribute('disabled')).toBe(true));
    const qualityButton = await screen.findByRole('button', { name: '设为可推荐' });
    await waitFor(() => expect(qualityButton.hasAttribute('disabled')).toBe(false));
    fireEvent.click(qualityButton);
    await waitFor(() => expect(updateArgumentRoute).toHaveBeenCalledWith('r1', { quality: 'recommended' }));
    void triggers;
  });

  it('AI 生成路线统一标识且只在应用内阅读：无导出/复制入口，复制剪切被阻止', async () => {
    const { api } = makeApi(makeRoute());
    renderRoutes(api);
    expect(await screen.findByRole('heading', { name: '论证路线' })).toBeTruthy();
    expect(await screen.findByText('诊断—溯源—出路型论证')).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText('AI 生成').length).toBeGreaterThanOrEqual(2));
    const aiNote = screen.getByRole('note');
    expect(aiNote.textContent).toContain('论证路线由 AI 模型从受控类型簇归纳或人工编辑生成');
    expect(aiNote.textContent).toContain('仅供在应用内阅读，不提供导出或复制');
    expect(screen.queryByRole('button', { name: /导出/ })).toBeNull();
    expect(screen.queryByText(/导出 Markdown|复制路线|复制 Markdown/)).toBeNull();
    expect((api as unknown as { exportArgumentRoute?: unknown }).exportArgumentRoute).toBeUndefined();

    const heading = screen.getByRole('heading', { name: '论证路线' });
    const copyEvent = new Event('copy', { bubbles: true, cancelable: true });
    heading.dispatchEvent(copyEvent);
    expect(copyEvent.defaultPrevented).toBe(true);
    const cutEvent = new Event('cut', { bubbles: true, cancelable: true });
    heading.dispatchEvent(cutEvent);
    expect(cutEvent.defaultPrevented).toBe(true);
    for (const [key, modifier] of [['c', 'ctrlKey'], ['x', 'ctrlKey'], ['c', 'metaKey'], ['x', 'metaKey']] as const) {
      const keyEvent = new KeyboardEvent('keydown', { key, [modifier]: true, bubbles: true, cancelable: true });
      heading.dispatchEvent(keyEvent);
      expect(keyEvent.defaultPrevented).toBe(true);
    }
  });

  it('历史版本可查看并恢复为候选', async () => {
    const route = makeRoute({ version: 3 });
    const { api, triggers } = makeApi(route);
    renderRoutes(api);
    expect(await screen.findByText('诊断—溯源—出路型论证')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: '历史版本' }));
    const restoreButton = await screen.findByRole('button', { name: '恢复为候选' });
    expect(screen.getByText(/旧版路线/)).toBeTruthy();
    fireEvent.click(restoreButton);
    await waitFor(() => expect(triggers.restoreArgumentRoute).toHaveBeenCalledWith('r1', 11));
    expect(await screen.findByText(/已恢复旧版本内容为 v4/)).toBeTruthy();
  });

  it('可推荐需当前内容有通过验证：未就绪时按钮禁用；登记验证记录提交到接口并显示未就绪状态', async () => {
    const route = makeRoute({ status: 'reviewed', quality: 'recordOnly' });
    const { api, triggers } = makeApi(route);
    triggers.getArgumentRouteEvaluations.mockResolvedValue({
      items: [],
      readiness: { contentKey: 'key-1', holdout: false, adoption: false, quality: false, recommendable: false }
    });
    renderRoutes(api);
    const qualityButton = await screen.findByRole('button', { name: '设为可推荐' });
    await waitFor(() => expect(qualityButton.hasAttribute('disabled')).toBe(true));
    expect(qualityButton.getAttribute('title')).toContain('留出验证');
    fireEvent.click(await screen.findByRole('button', { name: '验证与采纳' }));
    expect(await screen.findByText(/当前内容：留出验证 未满足 · 库主采纳 未满足/)).toBeTruthy();
    const summary = screen.getByLabelText('验证/采纳依据');
    fireEvent.change(summary, { target: { value: '两篇留出文献可映射到路线主干' } });
    fireEvent.click(screen.getByRole('button', { name: '登记验证记录' }));
    await waitFor(() =>
      expect(triggers.createArgumentRouteEvaluation).toHaveBeenCalledWith('r1', {
        kind: 'holdout',
        decision: 'passed',
        summary: '两篇留出文献可映射到路线主干',
        holdoutPapers: 1
      })
    );
    expect(await screen.findByText(/验证\/采纳记录已登记/)).toBeTruthy();
  });

  it('依赖失效的已发布路线显示失效原因并禁止设为可推荐', async () => {
    const route = makeRoute({
      status: 'reviewed',
      quality: 'recordOnly',
      stale: true,
      staleReason: '节点「重新界定核心概念」引用的类型簇「簇一」依赖已失效（成员步骤已不再通过）'
    });
    const { api, updateArgumentRoute } = makeApi(route);
    renderRoutes(api);
    expect(await screen.findByText(/依赖已失效：节点「重新界定核心概念」/)).toBeTruthy();
    expect(screen.getAllByText('已失效').length).toBeGreaterThan(0);
    const qualityButton = await screen.findByRole('button', { name: '设为可推荐' });
    await waitFor(() => expect(qualityButton.hasAttribute('disabled')).toBe(true));
    expect(qualityButton.getAttribute('title')).toContain('路线依赖已失效');
    expect(updateArgumentRoute).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '通过并发布' })).toBeNull();
  });

  it('编辑路线可手工改节点标签、增删节点并添加边，提交完整 nodes/edges', async () => {
    const route = makeRoute();
    const { api, updateArgumentRoute } = makeApi(route);
    renderRoutes(api);
    expect(await screen.findByText('诊断—溯源—出路型论证')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: '编辑' }));
    fireEvent.change(await screen.findByLabelText('节点 1 标签'), { target: { value: '重新界定问题' } });
    fireEvent.click(screen.getByRole('button', { name: '添加节点' }));
    fireEvent.change(await screen.findByLabelText('节点 3 标签'), { target: { value: '给出可检验出路' } });
    fireEvent.click(screen.getByRole('button', { name: '添加边' }));
    fireEvent.change(await screen.findByLabelText('边 2 终点'), { target: { value: 'n3' } });
    fireEvent.change(await screen.findByLabelText('边 2 组语义'), { target: { value: 'AND' } });
    fireEvent.change(await screen.findByLabelText('边 2 说明'), { target: { value: '共同支撑' } });
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
    await waitFor(() => expect(updateArgumentRoute).toHaveBeenCalledTimes(1));
    const [id, patch] = updateArgumentRoute.mock.calls[0] as unknown as [string, { nodes: unknown[]; edges: unknown[] }];
    expect(id).toBe('r1');
    expect(patch.nodes).toEqual([
      { id: 'n1', label: '重新界定问题', role: '起点', clusterId: 'c1' },
      { id: 'n2', label: '追溯根源', role: '中段', clusterId: 'c2' },
      { id: 'n3', label: '给出可检验出路' }
    ]);
    expect(patch.edges).toEqual([
      { from: 'n1', to: 'n2', groupType: 'SEQ', label: '随后' },
      { from: 'n1', to: 'n3', groupType: 'AND', label: '共同支撑' }
    ]);
  });

  it('自动验证报告可生成、复核采纳并按报告登记评估；缺独立证据的 holdout 被禁用', async () => {
    const route = makeRoute({ status: 'reviewed', quality: 'recordOnly' });
    const { api, triggers } = makeApi(route);
    const report = triggers.makeReport({ routeVersion: route.version });
    let stored: ArgumentRouteValidationReport[] = [];
    triggers.listArgumentRouteValidationReports.mockImplementation(async () => stored);
    triggers.generateArgumentRouteValidationReport.mockImplementation(async () => {
      stored = [report];
      return report;
    });
    triggers.reviewArgumentRouteValidationReport.mockImplementation(async (_id, reportId, input) => {
      const updated: ArgumentRouteValidationReport = {
        ...report,
        id: reportId,
        reviewStatus: input.decision,
        reviewedBy: '本机库主',
        reviewedAt: '2026-12-18T06:05:00.000Z',
        ...(input.note ? { reviewNote: input.note } : {})
      };
      stored = [updated];
      return updated;
    });
    renderRoutes(api);
    expect(await screen.findByText('诊断—溯源—出路型论证')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: '验证与采纳' }));
    fireEvent.click(await screen.findByRole('button', { name: '生成自动验证报告' }));
    await waitFor(() => expect(triggers.generateArgumentRouteValidationReport).toHaveBeenCalledWith('r1', {}));
    expect((await screen.findByLabelText('验证报告摘要')).textContent).toContain('no-go');
    expect(screen.getByText(/缺少第二位独立标注者/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '按报告登记通过评估' })).toBeNull();

    fireEvent.change(screen.getByLabelText('报告复核意见'), { target: { value: '仅采纳自动结构/锚点检查' } });
    fireEvent.click(screen.getByRole('button', { name: '复核采纳' }));
    await waitFor(() =>
      expect(triggers.reviewArgumentRouteValidationReport).toHaveBeenCalledWith('r1', 11, {
        decision: 'accepted',
        note: '仅采纳自动结构/锚点检查'
      })
    );
    const registerButton = await screen.findByRole('button', { name: '按报告登记通过评估' });
    await waitFor(() => expect(registerButton.hasAttribute('disabled')).toBe(false));
    expect(screen.getAllByText(/仅采纳自动结构\/锚点检查/).length).toBeGreaterThan(0);
    fireEvent.click(registerButton);
    await waitFor(() => expect(triggers.createArgumentRouteEvaluation).toHaveBeenCalledTimes(1));
    const [id, input] = triggers.createArgumentRouteEvaluation.mock.calls[0]!;
    expect(id).toBe('r1');
    expect(input).toMatchObject({
      kind: 'adoption',
      decision: 'passed',
      reportId: 11,
      evaluator: '本机库主'
    });
    expect((input as { summary: string }).summary).toContain('报告 #11');
    expect((input as { summary: string }).summary).toContain('独立门槛');

    fireEvent.change(screen.getByLabelText('报告评估类型'), { target: { value: 'holdout' } });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '按报告登记通过评估' }).hasAttribute('disabled')).toBe(true)
    );
    expect(screen.getByText(/未包含通过的独立读者留出评估/)).toBeTruthy();
  });

  it('可录入外部独立证据与留出分项；提交给报告生成接口并展示推导的覆盖指标', async () => {
    const route = makeRoute({ status: 'reviewed', quality: 'recordOnly' });
    const { api, triggers } = makeApi(route);
    const report = triggers.makeReport({
      decision: 'go',
      closureStatus: 'pass',
      metrics: {
        clusterCount: 2,
        nodeCount: 2,
        edgeCount: 1,
        reviewedMemberCount: 4,
        distinctPapers: 3,
        checkedRecordCount: 2,
        anchorsChecked: 4,
        validAnchors: 4,
        invalidAnchors: 0,
        externalEvidenceProvided: true
      },
      externalEvidence: {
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
        agentBlind: { independentReviews: 2, evaluable: 10, metThreshold: 9 },
        notes: '测试证据说明'
      },
      holdoutCoverage: {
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
      }
    });
    let stored: ArgumentRouteValidationReport[] = [];
    triggers.listArgumentRouteValidationReports.mockImplementation(async () => stored);
    triggers.generateArgumentRouteValidationReport.mockImplementation(async () => {
      stored = [report];
      return report;
    });
    renderRoutes(api);
    expect(await screen.findByText('诊断—溯源—出路型论证')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: '验证与采纳' }));
    fireEvent.change(screen.getByLabelText('G1 独立标注者人数'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('G1 切分 F1'), { target: { value: '0.85' } });
    fireEvent.change(screen.getByLabelText('G1 核心分面 α'), { target: { value: '0.82' } });
    fireEvent.change(screen.getByLabelText('G1 挂接 κ'), { target: { value: '0.72' } });
    fireEvent.change(screen.getByLabelText('G1 专家精确率'), { target: { value: '0.86' } });
    fireEvent.change(screen.getByLabelText('G1 专家召回率'), { target: { value: '0.84' } });
    fireEvent.change(screen.getByLabelText('G2 留出篇数'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('G2 独立读者人数'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('G2 full 篇数'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('G2 partial 篇数'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('G2 none 篇数'), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText('G2 实质性错误数'), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText('G3 分级样本数'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('G3 高/低分样本数'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('G3 是否区分高低分'), { target: { value: 'true' } });
    fireEvent.change(screen.getByLabelText('G5 独立盲评人数'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('G5 可评估建议数'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('G5 达标建议数'), { target: { value: '9' } });
    fireEvent.change(screen.getByLabelText('独立证据说明'), { target: { value: '测试证据说明' } });
    fireEvent.click(screen.getByRole('button', { name: '生成自动验证报告' }));
    await waitFor(() => expect(triggers.generateArgumentRouteValidationReport).toHaveBeenCalledTimes(1));
    const call = triggers.generateArgumentRouteValidationReport.mock.calls[0]! as unknown as [
      string,
      { evidence?: Record<string, unknown> }
    ];
    expect(call[0]).toBe('r1');
    expect(call[1]).toMatchObject({
      evidence: {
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
        agentBlind: { independentReviews: 2, evaluable: 10, metThreshold: 9 },
        notes: '测试证据说明'
      }
    });
    expect((call[1].evidence?.routeHoldout as Record<string, unknown>).assessedPapers).toBeUndefined();
    const coverage = await screen.findByLabelText('报告留出覆盖指标');
    expect(coverage.textContent).toContain('full/partial 2/2 篇（覆盖率 100.0%）');
    expect(coverage.textContent).toContain('full 50.0%');
    expect(coverage.textContent).toContain('实质性错误 0');
    expect(screen.getByLabelText('报告记录的外部独立证据').textContent).toContain('测试证据说明');
  });
});
