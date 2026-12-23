// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApiClient } from '@studianda/api-client';
import type {
  ArgumentRecord,
  ArgumentRecordHistoryEntry,
  ArgumentRecordSummary,
  ArgumentStep,
  ArgumentTaskStatus,
  DocumentSummary
} from '@studianda/shared';
import { ArgumentView } from '../src/ArgumentView.js';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const documents = [
  { id: 'doc-demo', name: 'TEST_DOCUMENT_TITLE_001', pages: 3, author: '示例作者', year: '2026' } as unknown as DocumentSummary
];

function makeStep(id: string, status: ArgumentStep['status'], summary: string): ArgumentStep {
  return {
    id,
    anchors: [
      {
        blockId: 'b1',
        hash: 'hash-b1',
        page: 1,
        quote: 'TESTB1_ALPHA_0001_BRAVO_0002_END_X01'
      }
    ],
    summary,
    targets: [{ propositionId: 'p01', stance: 'establish', basis: 'inferred', label: '提出论点' }],
    facets: {
      dialecticalFunction: ['给出理由或依据'],
      inferenceForm: ['因果推断'],
      materialKind: ['经验数据'],
      targetKind: ['规范或评价主张']
    },
    status,
    lenses: { formal: null, pragma: null, dialecticalLogic: null }
  };
}

function makeRecord(overrides: Partial<ArgumentRecord> = {}): ArgumentRecord {
  return {
    documentId: 'doc-demo',
    title: 'TEST_DOCUMENT_TITLE_001',
    status: 'candidate',
    paperSummary: 'TEST_PAPER_SUMMARY_PLACEHOLDER',
    questions: [],
    propositions: [
      {
        id: 'p01',
        statement: 'TEST_PROPOSITION_P01_STATEMENT',
        role: 'core_thesis',
        basis: 'inferred',
        anchors: [{ blockId: 'b3', hash: 'hash-b3', page: 3, quote: 'TESTB3_GOLF_0021_HOTEL_0022_INDIA_99_X' }]
      }
    ],
    materials: [],
    steps: [makeStep('s01', 'candidate', 'TEST_STEP_SUMMARY_S01'), makeStep('s02', 'candidate', 'TEST_STEP_SUMMARY_S02')],
    updated: '2026-12-17T15:00:00.000Z',
    model: 'chat',
    promptVersion: 'argument-p1-v0',
    ...overrides
  };
}

function makeApi(initial: ArgumentRecord[] = []) {
  let records = initial.map((record) => ({ ...record }));
  const saved: ArgumentRecord[] = [];
  const api = {
    listArgumentRecords: vi.fn(async (): Promise<ArgumentRecordSummary[]> =>
      records.map((record) => ({
        documentId: record.documentId,
        title: record.title,
        status: record.status,
        stepCount: record.steps.length,
        candidateCount: record.steps.filter((step) => step.status === 'candidate' || !step.status).length,
        reviewedCount: record.steps.filter((step) => step.status === 'reviewed').length,
        rejectedCount: record.steps.filter((step) => step.status === 'rejected').length,
        updated: record.updated ?? '',
        paperSummary: record.paperSummary
      }))
    ),
    getArgumentRecord: vi.fn(async () => ({ ...(records[0] ?? makeRecord()) })),
    saveArgumentRecord: vi.fn(async (next: ArgumentRecord) => {
      saved.push(next);
      const hasCandidate = next.steps.some((step) => step.status === 'candidate' || !step.status);
      const derived = hasCandidate ? 'candidate' : next.steps.some((step) => step.status === 'reviewed') ? 'reviewed' : 'candidate';
      const withStatus: ArgumentRecord = { ...next, status: derived, updated: '2026-12-17T15:01:00.000Z' };
      records = [withStatus];
      return withStatus;
    }),
    startArgumentExtract: vi.fn(async () => ({ taskId: 'task-1' })),
    getArgumentTask: vi.fn(async (): Promise<ArgumentTaskStatus> => ({
      taskId: 'task-1',
      documentId: 'doc-demo',
      status: 'done',
      stage: 'done',
      done: 1,
      total: 1
    })),
    getArgumentRecordHistory: vi.fn(async (): Promise<ArgumentRecordHistoryEntry[]> => []),
    restoreArgumentRecordVersion: vi.fn(async (): Promise<ArgumentRecord> => ({ ...makeRecord() }))
  };
  return { api: api as unknown as ApiClient, apiMock: api, saved };
}

function renderView(api: ApiClient, documentsList = documents) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ArgumentView api={api} documents={documentsList} onOpenDocument={vi.fn()} />
    </QueryClientProvider>
  );
}

describe('ArgumentView（结构库 → 论证 · P1 最小切片）', () => {
  it('加载记录列表与详情，点「通过」保存 reviewed 步骤', async () => {
    const { api, apiMock } = makeApi([makeRecord()]);
    renderView(api);
    expect(await screen.findByRole('heading', { name: '论证 · 实例' })).toBeTruthy();
    expect(await screen.findByText('TEST_DOCUMENT_TITLE_001')).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText('AI 生成').length).toBeGreaterThanOrEqual(2));
    const aiNote = screen.getByRole('note');
    expect(aiNote.textContent).toContain('拆解实例与论证环节由 AI 模型抽取生成');
    expect(aiNote.textContent).toContain('仅供在应用内阅读，不提供导出或复制');
    expect(screen.queryByRole('button', { name: /导出|复制/ })).toBeNull();
    for (const type of ['copy', 'cut']) {
      const event = new Event(type, { bubbles: true, cancelable: true });
      screen.getByRole('heading', { name: '论证 · 实例' }).dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
    expect(await screen.findByText('TEST_STEP_SUMMARY_S01')).toBeTruthy();
    expect(screen.getAllByText(/已校验/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('给出理由或依据').length).toBeGreaterThan(0);

    const passButtons = await screen.findAllByRole('button', { name: '通过' });
    fireEvent.click(passButtons[0]!);
    await waitFor(() => expect(apiMock.saveArgumentRecord).toHaveBeenCalledTimes(1));
    const saved = apiMock.saveArgumentRecord.mock.calls[0]![0] as ArgumentRecord;
    expect(saved.steps[0]?.status).toBe('reviewed');
    expect(saved.steps[1]?.status).toBe('candidate');
    expect(await screen.findByText('已保存。')).toBeTruthy();
  });

  it('编辑摘要与分面后保存：步骤回到待审阅，语义编辑不保留已审状态', async () => {
    const { api, apiMock } = makeApi([makeRecord({ status: 'reviewed', steps: [makeStep('s01', 'reviewed', '旧摘要'), makeStep('s02', 'reviewed', '另一摘要')] })]);
    renderView(api);
    const editButtons = await screen.findAllByRole('button', { name: '编辑摘要与分面' });
    fireEvent.click(editButtons[0]!);
    const summaryInput = await screen.findByLabelText('s01 摘要');
    fireEvent.change(summaryInput, { target: { value: '人工改写后的摘要' } });
    fireEvent.change(screen.getByLabelText('s01 论辩功能'), { target: { value: '给出理由或依据、综合收束' } });
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
    await waitFor(() => expect(apiMock.saveArgumentRecord).toHaveBeenCalledTimes(1));
    const saved = apiMock.saveArgumentRecord.mock.calls[0]![0] as ArgumentRecord;
    expect(saved.steps[0]?.summary).toBe('人工改写后的摘要');
    expect(saved.steps[0]?.status).toBe('candidate');
    expect(saved.steps[0]?.facets.dialecticalFunction).toEqual(['给出理由或依据', '综合收束']);
    expect(saved.steps[1]?.status).toBe('reviewed');
  });

  it('空态可发「拆论证」：选文献、轮询任务、完成后刷新并选中新记录', async () => {
    const { api, apiMock } = makeApi([]);
    renderView(api);
    fireEvent.click(await screen.findByRole('button', { name: '拆第一篇论证' }));
    fireEvent.click(await screen.findByRole('button', { name: /TEST_DOCUMENT_TITLE_001/ }));
    await waitFor(() => expect(apiMock.startArgumentExtract).toHaveBeenCalledWith('doc-demo'));
    await waitFor(() => expect(apiMock.getArgumentTask).toHaveBeenCalled());
  });

  it('抽取任务失败时显示可读错误，不显示成功记录', async () => {
    const { api, apiMock } = makeApi([]);
    apiMock.getArgumentTask.mockResolvedValueOnce({
      taskId: 'task-1',
      documentId: 'doc-demo',
      status: 'failed',
      stage: 'failed',
      done: 0,
      total: 1,
      error: '模型输出不是可解析的 JSON'
    } as ArgumentTaskStatus);
    renderView(api);
    fireEvent.click(await screen.findByRole('button', { name: '拆第一篇论证' }));
    fireEvent.click(await screen.findByRole('button', { name: /TEST_DOCUMENT_TITLE_001/ }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('模型输出不是可解析的 JSON');
  });

  it('记录失效（stale）时显示原因并锁定审阅操作，仍可打开原文/重新拆解', async () => {
    const { api } = makeApi([makeRecord({ stale: true, staleReason: '原文 revision 已变化' })]);
    renderView(api);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('锚点已失效');
    expect(alert.textContent).toContain('原文 revision 已变化');
    const passButtons = await screen.findAllByRole('button', { name: '通过' });
    expect(passButtons.every((button) => button.hasAttribute('disabled'))).toBe(true);
    expect(screen.getByRole('button', { name: '重新拆解' }).hasAttribute('disabled')).toBe(false);
  });

  it('抽取输出被净化器丢弃或覆盖告警时，在审阅页显示 generationWarnings 提醒', async () => {
    const { api } = makeApi([
      makeRecord({
        generationWarnings: [
          { path: 'steps[2].anchors[0]', message: 'steps[2].anchors[0]: 引文不是该块原文的逐字子串' },
          { path: 'steps[2]', message: 'steps[2]: 没有有效锚点，丢弃该步骤' }
        ]
      })
    ]);
    renderView(api);
    const notice = await screen.findByText(/抽取处理提示（共 2 条/);
    expect(notice.textContent).toContain('丢弃该步骤');
    expect((await screen.findAllByRole('button', { name: '通过' })).length).toBeGreaterThan(0);
  });

  it('展示原文输入覆盖摘要：全文送入的分段/块数/步骤数与每段步骤数', async () => {
    const coverageRecord = makeRecord({
      extractionCoverage: {
        version: 'argument-coverage-v1',
        maxInputChars: 110,
        chunkCount: 2,
        completedChunks: 2,
        totalBlocks: 3,
        coveredBlocks: 3,
        totalChars: 113,
        coveredChars: 113,
        fullCoverage: true,
        oversizedBlocks: 0,
        oversizedBlockIds: [],
        splitBlocks: 0,
        splitBlockIds: [],
        splitPieces: 0,
        unsplittableBlocks: 0,
        unsplittableBlockIds: [],
        boundaryWhitespaceNormalized: 0,
        dedupedSteps: 0,
        dedupedPropositions: 0,
        dedupedMaterials: 0,
        dedupedQuestions: 0,
        uncoveredReasons: [],
        chunks: [
          { index: 1, blockCount: 2, blockIds: ['b1', 'b2'], inputChars: 75, promptChars: 106, steps: 2, oversized: false },
          { index: 2, blockCount: 1, blockIds: ['b3'], inputChars: 38, promptChars: 53, steps: 1, oversized: false }
        ]
      }
    });
    const { api } = makeApi([coverageRecord]);
    renderView(api);
    const summary = await screen.findByLabelText('原文输入覆盖摘要');
    expect(summary.getAttribute('role')).toBe('status');
    expect(summary.textContent).toContain('原文输入覆盖：全文已送入（3/3 块，113/113 字）');
    expect(summary.textContent).toContain('分段 2/2 段');
    expect(summary.textContent).toContain('合并步骤 3 条');
    expect(summary.textContent).toContain('第 1 段 2 块/2 步');
    expect(summary.textContent).toContain('第 2 段 1 块/1 步');
    expect(summary.textContent).toContain('不代表模型标注完整或正确');
    expect(summary.textContent).toContain('耗时/token 近似随段数线性增加');
    expect(summary.textContent).toContain('每段输出失败最多自动重试 1 次');
  });

  it('未完整覆盖或单块超预算无法切分时明确告警并展示原因', async () => {
    const warningRecord = makeRecord({
      extractionCoverage: {
        version: 'argument-coverage-v1',
        maxInputChars: 120,
        chunkCount: 2,
        completedChunks: 1,
        totalBlocks: 3,
        coveredBlocks: 2,
        totalChars: 113,
        coveredChars: 80,
        fullCoverage: false,
        oversizedBlocks: 1,
        oversizedBlockIds: ['b2'],
        splitBlocks: 0,
        splitBlockIds: [],
        splitPieces: 0,
        unsplittableBlocks: 1,
        unsplittableBlockIds: ['b2'],
        boundaryWhitespaceNormalized: 0,
        dedupedSteps: 0,
        dedupedPropositions: 0,
        dedupedMaterials: 0,
        dedupedQuestions: 0,
        uncoveredReasons: ['第 2 段未完成，后段尚未送入'],
        chunks: [
          { index: 1, blockCount: 2, blockIds: ['b1', 'b2'], inputChars: 80, promptChars: 200, steps: 2, oversized: true },
          { index: 2, blockCount: 1, blockIds: ['b3'], inputChars: 38, promptChars: 53, steps: 0, oversized: false }
        ]
      }
    });
    const { api } = makeApi([warningRecord]);
    renderView(api);
    const summary = await screen.findByLabelText('原文输入覆盖摘要');
    expect(summary.getAttribute('role')).toBe('alert');
    expect(summary.textContent).toContain('原文输入覆盖：未完整覆盖（2/3 块，80/113 字）');
    expect(summary.textContent).toContain('分段 1/2 段');
    expect(summary.textContent).toContain('单块超预算且无法再切分警告：1 个块（b2）只能整块单独送入、未截断');
    expect(summary.textContent).toContain('未覆盖原因：第 2 段未完成，后段尚未送入');
    expect(summary.textContent).toContain('第 1 段 2 块/2 步·单块超预算');
  });

  it('展示单块二次切块与跨段保守去重计数；已切分不再告警，成本/耗时提示在选择与进度中可见', async () => {
    const splitRecord = makeRecord({
      extractionCoverage: {
        version: 'argument-coverage-v1',
        maxInputChars: 120,
        chunkCount: 4,
        completedChunks: 4,
        totalBlocks: 3,
        coveredBlocks: 3,
        totalChars: 180,
        coveredChars: 179,
        fullCoverage: true,
        oversizedBlocks: 1,
        oversizedBlockIds: ['b2'],
        splitBlocks: 1,
        splitBlockIds: ['b2'],
        splitPieces: 2,
        unsplittableBlocks: 0,
        unsplittableBlockIds: [],
        boundaryWhitespaceNormalized: 1,
        dedupedSteps: 1,
        dedupedPropositions: 2,
        dedupedMaterials: 1,
        dedupedQuestions: 1,
        uncoveredReasons: [],
        chunks: [
          { index: 1, blockCount: 1, blockIds: ['b1'], inputChars: 36, promptChars: 51, steps: 1, oversized: false },
          {
            index: 2,
            blockCount: 1,
            blockIds: ['b2'],
            inputChars: 50,
            promptChars: 65,
            steps: 1,
            oversized: false,
            split: true,
            splitBlockId: 'b2',
            pieceIndex: 1,
            pieceCount: 2
          },
          {
            index: 3,
            blockCount: 1,
            blockIds: ['b2'],
            inputChars: 55,
            promptChars: 70,
            steps: 1,
            oversized: false,
            split: true,
            splitBlockId: 'b2',
            pieceIndex: 2,
            pieceCount: 2
          },
          { index: 4, blockCount: 1, blockIds: ['b3'], inputChars: 38, promptChars: 53, steps: 1, oversized: false }
        ]
      }
    });
    const { api } = makeApi([splitRecord]);
    renderView(api);
    const summary = await screen.findByLabelText('原文输入覆盖摘要');
    expect(summary.getAttribute('role')).toBe('status');
    expect(summary.textContent).toContain('超预算单块二次切块：1 个原块（b2）已确定性切成 2 片');
    expect(summary.textContent).toContain('切点边界空白规范化 1 字');
    expect(summary.textContent).toContain('跨段保守去重：步骤 1、命题 2、材料 1、问题 1');
    expect(summary.textContent).toContain('第 2 段 第 1/2 片（块 b2）/1 步');
    expect(summary.textContent).toContain('第 3 段 第 2/2 片（块 b2）/1 步');

    // 选择文献弹窗：长文成本/耗时与重试提示。
    fireEvent.click(screen.getByRole('button', { name: '+ 拆论证' }));
    const costHint = await screen.findByLabelText('长文抽取成本提示');
    expect(costHint.textContent).toContain('逐段调用模型');
    expect(costHint.textContent).toContain('耗时与 token 成本近似线性增加');
    expect(costHint.textContent).toContain('每段输出失败最多自动重试 1 次');
  });

  it('抽取进度显示已完成/总分段数与线性成本提示', async () => {
    const { api, apiMock } = makeApi([]);
    let polls = 0;
    apiMock.getArgumentTask.mockImplementation(async (): Promise<ArgumentTaskStatus> => {
      polls += 1;
      if (polls === 1) {
        return {
          taskId: 'task-1',
          documentId: 'doc-demo',
          status: 'running',
          stage: 'infer',
          done: 1,
          total: 3
        };
      }
      return { taskId: 'task-1', documentId: 'doc-demo', status: 'done', stage: 'done', done: 3, total: 3 };
    });
    renderView(api);
    fireEvent.click(await screen.findByRole('button', { name: '拆第一篇论证' }));
    fireEvent.click(await screen.findByRole('button', { name: /TEST_DOCUMENT_TITLE_001/ }));
    const progress = await screen.findByText(/已合并完成 1\/3 段/);
    expect(progress.textContent).toContain('长文逐段调用模型：耗时/token 随段数近似线性增加');
    expect(progress.textContent).toContain('每段输出失败最多自动重试 1 次');
    // 等任务完成清理状态，避免测试结束仍有定时器。
    await waitFor(() => expect(apiMock.getArgumentTask.mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it('三副镜片并列展示；人工确认形式逻辑整理后保存 lensReview，不自动把步骤置为通过', async () => {
    const lensStep = makeStep('s01', 'candidate', 'TEST_STEP_SUMMARY_S01');
    lensStep.lenses = {
      formal: {
        premises: [
          {
            text: 'TESTB1_ALPHA_0001',
            source: 'stated',
            anchor: { blockId: 'b1', hash: 'hash-b1', page: 1, quote: 'TESTB1_ALPHA_0001' }
          },
          { text: 'TEST_RECONSTRUCTED_PREMISE_02', source: 'reconstructed', rationale: 'TEST_RATIONALE_02' }
        ],
        conclusion: 'TEST_CONCLUSION_C01',
        rule: '假言推理',
        validity: 'indeterminate',
        notes: 'TEST_LENS_NOTE_01'
      },
      pragma: {
        commitment: 'TEST_PRAGMA_COMMITMENT_01',
        burden: 'TEST_PRAGMA_BURDEN_01',
        expectedChallenge: 'TEST_PRAGMA_CHALLENGE_01',
        criticalQuestions: ['TEST_PRAGMA_CRITICAL_01'],
        notes: ''
      },
      dialecticalLogic: { strategy: 'TEST_DIALECTICAL_STRATEGY_01', basisText: 'TEST_DIALECTICAL_BASIS_01', note: 'TEST_DIALECTICAL_NOTE_01' },
      lensConflicts: []
    };
    const rec = makeRecord({ steps: [lensStep, makeStep('s02', 'candidate', '指出相反观点。')] });
    const { api, apiMock, saved } = makeApi([rec]);
    renderView(api);
    const summaries = await screen.findAllByText(/三副镜片（形式逻辑 \/ 语用辩证法 \/ 辩证逻辑）/);
    fireEvent.click(summaries[0]!);
    expect(await screen.findByText('还原前提（非原文）')).toBeTruthy();
    expect(screen.getByText('原文前提')).toBeTruthy();
    expect(screen.getByText('TEST_PRAGMA_CRITICAL_01')).toBeTruthy();
    expect(screen.getByText(/有效性不确定/)).toBeTruthy();
    expect(screen.getByText(/尚未确认/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '确认形式逻辑整理（人工）' }));
    await waitFor(() => expect(apiMock.saveArgumentRecord).toHaveBeenCalled());
    const last = saved[saved.length - 1]!;
    expect(last.steps[0]?.lensReview?.formal?.confirmed).toBe(true);
    expect(last.steps[0]?.lensReview?.formal?.confirmedAt).toBeTruthy();
    expect(last.steps[0]?.status).toBe('candidate');
    expect(await screen.findByText(/形式逻辑已人工确认/)).toBeTruthy();
  });

  it('编辑镜片：添加还原前提、修改有效性/批评性问题并保存；步骤回候选、原人工确认清除', async () => {
    const lensStep = makeStep('s01', 'reviewed', 'TEST_STEP_SUMMARY_S01');
    lensStep.lenses = {
      formal: {
        premises: [{ text: 'TESTB1_ALPHA_0001', source: 'stated' }],
        conclusion: 'TEST_CONCLUSION_C01',
        rule: '假言推理',
        validity: 'indeterminate',
        notes: ''
      },
      pragma: { commitment: 'TEST_PRAGMA_COMMITMENT_01', burden: '', expectedChallenge: '', criticalQuestions: ['TEST_PRAGMA_CRITICAL_02'], notes: '' },
      dialecticalLogic: null
    };
    lensStep.lensReview = { formal: { confirmed: true, confirmedAt: '2026-12-18T00:00:00.000Z' } };
    const rec = makeRecord({ steps: [lensStep, makeStep('s02', 'candidate', '指出相反观点。')] });
    const { api, saved } = makeApi([rec]);
    renderView(api);
    const editButtons = await screen.findAllByRole('button', { name: '编辑镜片' });
    fireEvent.click(editButtons[0]!);
    expect(await screen.findByText(/正在编辑/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '添加前提' }));
    fireEvent.change(screen.getByLabelText('前提 2 文本'), { target: { value: 'TEST_NEW_PREMISE_02' } });
    fireEvent.change(screen.getByLabelText('形式逻辑有效性'), { target: { value: 'valid' } });
    fireEvent.change(screen.getByLabelText('语用批评性问题'), { target: { value: 'TEST_PRAGMA_CRITICAL_02\nTEST_PRAGMA_CRITICAL_03' } });
    fireEvent.change(screen.getByLabelText('镜片冲突'), {
      target: { value: 'TEST_LENS_CONFLICT_A\nTEST_LENS_CONFLICT_B' }
    });
    fireEvent.click(screen.getByRole('button', { name: '保存镜片修改' }));
    await waitFor(() => expect(saved.length).toBeGreaterThan(0));
    const last = saved[saved.length - 1]!;
    const step = last.steps[0]!;
    expect(step.status).toBe('candidate');
    expect(step.lensReview?.formal?.confirmed).toBe(false);
    const lenses = step.lenses as {
      formal?: { validity?: string; premises?: Array<{ text?: string; source?: string; anchor?: unknown }> };
      pragma?: { criticalQuestions?: string[] };
      lensConflicts?: unknown[];
    };
    expect(lenses.formal?.validity).toBe('valid');
    expect(lenses.formal?.premises?.[1]).toMatchObject({ text: 'TEST_NEW_PREMISE_02', source: 'reconstructed' });
    expect(lenses.formal?.premises?.[1]?.anchor).toBeUndefined();
    expect(lenses.pragma?.criticalQuestions).toEqual(['TEST_PRAGMA_CRITICAL_02', 'TEST_PRAGMA_CRITICAL_03']);
    expect(lenses.lensConflicts).toEqual(['TEST_LENS_CONFLICT_A', 'TEST_LENS_CONFLICT_B']);
    expect(await screen.findByText(/该步骤已重置为待审阅/)).toBeTruthy();
  });

  it('记录历史版本：查看归档条目并恢复为候选（步骤全部待审阅、当前记录先归档提示）', async () => {
    const { api, apiMock } = makeApi([makeRecord({ title: '当前标题' })]);
    const oldRecord = makeRecord({
      title: '历史标题',
      paperSummary: '历史摘要',
      steps: [makeStep('s01', 'reviewed', '旧版已审步骤')]
    });
    apiMock.getArgumentRecordHistory.mockResolvedValue([
      {
        id: 5,
        documentId: 'doc-demo',
        status: 'reviewed',
        reason: '重新抽取替换旧记录',
        archived: '2026-12-18T00:00:00.000Z',
        payload: oldRecord
      }
    ]);
    apiMock.restoreArgumentRecordVersion.mockResolvedValue(
      makeRecord({ title: '历史标题', steps: [makeStep('s01', 'candidate', '旧版已审步骤')] })
    );
    const originalConfirm = window.confirm;
    const confirmSpy = vi.fn(() => true);
    window.confirm = confirmSpy as typeof window.confirm;
    renderView(api);
    fireEvent.click(await screen.findByRole('button', { name: '历史版本' }));
    expect(await screen.findByText(/重新抽取替换旧记录/)).toBeTruthy();
    expect(screen.getByText(/历史标题/)).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: '恢复为候选' }));
    await waitFor(() => expect(apiMock.restoreArgumentRecordVersion).toHaveBeenCalledWith('doc-demo', 5));
    expect(await screen.findByText(/已恢复历史版本为当前候选记录/)).toBeTruthy();
    expect(confirmSpy).toHaveBeenCalled();
    window.confirm = originalConfirm;
  });

  it('拆论证选择器自动排除著作与超过 50 页的文献，只列可拆论文', async () => {
    const book = {
      id: 'doc-book',
      name: 'TEST_BOOK_TITLE',
      pages: 300,
      docCategory: 'book',
      author: '',
      year: '2020'
    } as unknown as DocumentSummary;
    const longPaper = {
      id: 'doc-long',
      name: 'TEST_LONG_PAPER_TITLE',
      pages: 51,
      docCategory: 'paper',
      author: '',
      year: '2021'
    } as unknown as DocumentSummary;
    const paper = { ...documents[0]!, docCategory: 'paper' } as DocumentSummary;
    const { api, apiMock } = makeApi([]);
    renderView(api, [book, longPaper, paper]);

    fireEvent.click(await screen.findByRole('button', { name: '拆第一篇论证' }));
    const dialog = await screen.findByRole('dialog', { name: '选择要拆论证的文献' });
    expect(dialog.textContent).toContain('只列出论文；自动排除著作与超过 50 页的文献；已有记录的论文会置灰。');
    expect(dialog.textContent).toContain('当前已排除 2 篇');
    expect(within(dialog).queryByRole('button', { name: /TEST_BOOK_TITLE/ })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /TEST_LONG_PAPER_TITLE/ })).toBeNull();
    expect(within(dialog).getAllByRole('button', { name: /页/ })).toHaveLength(1);

    fireEvent.click(within(dialog).getByRole('button', { name: /TEST_DOCUMENT_TITLE_001/ }));
    await waitFor(() => expect(apiMock.startArgumentExtract).toHaveBeenCalledWith('doc-demo'));
  });

  it('全部文献都是著作或超页时明确说明没有可拆论文，不提供发起按钮', async () => {
    const book = {
      id: 'doc-book',
      name: 'TEST_BOOK_TITLE',
      pages: 300,
      docCategory: 'book'
    } as unknown as DocumentSummary;
    const { api } = makeApi([]);
    renderView(api, [book]);
    fireEvent.click(await screen.findByRole('button', { name: '拆第一篇论证' }));
    const dialog = await screen.findByRole('dialog', { name: '选择要拆论证的文献' });
    expect(dialog.textContent).toContain('没有可拆的论文：自动排除著作与超过 50 页的文献（已排除 1 篇）。');
    expect(within(dialog).queryByRole('button', { name: /TEST_BOOK_TITLE/ })).toBeNull();
  });

  it('已有论证记录的论文在选择器里置灰禁用，仍可继续拆另一篇可拆论文', async () => {
    const secondPaper = {
      ...documents[0]!,
      id: 'doc-two',
      name: 'TEST_SECOND_PAPER',
      pages: 5,
      docCategory: 'paper'
    } as unknown as DocumentSummary;
    const { api, apiMock } = makeApi([makeRecord()]);
    renderView(api, [...documents, secondPaper]);

    fireEvent.click(await screen.findByRole('button', { name: '+ 拆论证' }));
    const dialog = await screen.findByRole('dialog', { name: '选择要拆论证的文献' });
    const existing = within(dialog).getByRole('button', { name: /TEST_DOCUMENT_TITLE_001/ }) as HTMLButtonElement;
    expect(existing.disabled).toBe(true);
    expect(existing.textContent).toContain('已有论证记录');
    const other = within(dialog).getByRole('button', { name: /TEST_SECOND_PAPER/ }) as HTMLButtonElement;
    expect(other.disabled).toBe(false);

    fireEvent.click(other);
    await waitFor(() => expect(apiMock.startArgumentExtract).toHaveBeenCalledWith('doc-two'));
  });

  it('规则收紧前的著作旧记录保留可查看与审阅，但禁用重新拆解', async () => {
    const book = {
      id: 'doc-demo',
      name: 'TEST_BOOK_TITLE',
      pages: 300,
      docCategory: 'book'
    } as unknown as DocumentSummary;
    const { api, apiMock } = makeApi([makeRecord({ title: 'TEST_BOOK_TITLE' })]);
    renderView(api, [book]);

    expect(await screen.findByText(/不在论证拆解范围/)).toBeTruthy();
    expect(screen.getByText(/已有记录保留，可继续查看与审阅，但不能重新拆解/)).toBeTruthy();
    const again = screen.getByRole('button', { name: '重新拆解' }) as HTMLButtonElement;
    expect(again.disabled).toBe(true);
    expect(again.title).toContain('著作与超过 50 页的文献不参与论证拆解');

    const passButtons = await screen.findAllByRole('button', { name: '通过' });
    fireEvent.click(passButtons[0]!);
    await waitFor(() => expect(apiMock.saveArgumentRecord).toHaveBeenCalledTimes(1));
    expect(apiMock.startArgumentExtract).not.toHaveBeenCalled();
  });
});
