// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApiClient } from '@studianda/api-client';
import type { ArgumentClusterRecord, ArgumentClusterSummary, ArgumentTaskStatus } from '@studianda/shared';
import { ArgumentClusters } from '../src/ArgumentClusters.js';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function makeCluster(overrides: Partial<ArgumentClusterRecord> = {}): ArgumentClusterRecord {
  return {
    id: 'c1',
    kind: 'step',
    name: '回应并反驳竞争解释',
    definition: '指出对立观点并给出反例',
    inclusion: '有具体对立观点',
    exclusion: '泛泛批评',
    profile: { dialecticalFunction: ['回应反例或竞争解释'] },
    scope: '归纳自已审阅环节 3 条',
    status: 'candidate',
    version: 1,
    aliases: [],
    members: [
      { documentId: 'doc-a', stepId: 's01', paperTitle: '合成甲', stepSummary: '回应甲', anchorQuote: '甲引文', anchorPage: 1, stepStatus: 'reviewed' },
      { documentId: 'doc-b', stepId: 's02', paperTitle: '合成乙', stepSummary: '回应乙', anchorQuote: '乙引文', anchorPage: 2, stepStatus: 'reviewed' }
    ],
    updatedAt: '2026-12-17T16:00:00.000Z',
    ...overrides
  };
}

function renderClusters(api: ApiClient) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ArgumentClusters api={api} />
    </QueryClientProvider>
  );
}

describe('ArgumentClusters（P2 类型层 · 探索性）', () => {
  it('展示候选簇与成员证据；点「通过为受控簇」提交 status=reviewed', async () => {
    const cluster = makeCluster();
    const summary: ArgumentClusterSummary = {
      id: 'c1',
      name: cluster.name,
      definition: cluster.definition,
      status: 'candidate',
      version: 1,
      memberCount: 2,
      distinctPapers: 2,
      updated: '2026-12-17T16:00:00.000Z'
    };
    const api = {
      listArgumentClusters: vi.fn(async () => [summary]),
      getArgumentCluster: vi.fn(async () => cluster),
      listArgumentRecords: vi.fn(async () => [
        { documentId: 'doc-a', title: '合成甲', status: 'reviewed', stepCount: 2, candidateCount: 0, reviewedCount: 2, rejectedCount: 0, updated: '' }
      ]),
      updateArgumentCluster: vi.fn(async (_id: string, input: { status?: string }) => makeCluster({ status: input.status === 'reviewed' ? 'reviewed' : 'candidate' })),
      startArgumentClusterInduct: vi.fn(async () => ({ taskId: 'task-c' })),
      getArgumentTask: vi.fn(async (): Promise<ArgumentTaskStatus> => ({ taskId: 'task-c', documentId: '', status: 'done', stage: 'done', done: 1, total: 1 }))
    } as unknown as ApiClient;
    renderClusters(api);
    expect(await screen.findByRole('heading', { name: '环节类型簇' })).toBeTruthy();
    expect(await screen.findByText('回应并反驳竞争解释')).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText('AI 生成').length).toBeGreaterThanOrEqual(2));
    const aiNote = screen.getByRole('note');
    expect(aiNote.textContent).toContain('类型簇由 AI 模型从已审阅环节归纳或人工编辑生成');
    expect(aiNote.textContent).toContain('仅供在应用内阅读，不提供导出或复制');
    expect(screen.queryByRole('button', { name: /导出|复制/ })).toBeNull();
    const copyEvent = new Event('copy', { bubbles: true, cancelable: true });
    screen.getByRole('heading', { name: '环节类型簇' }).dispatchEvent(copyEvent);
    expect(copyEvent.defaultPrevented).toBe(true);
    expect(await screen.findByText('指出对立观点并给出反例', { exact: false })).toBeTruthy();
    expect(screen.getByText('合成甲 · s01')).toBeTruthy();
    expect(screen.getByText('甲引文')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: '通过为受控簇' }));
    await waitFor(() =>
      expect((api as unknown as { updateArgumentCluster: ReturnType<typeof vi.fn> }).updateArgumentCluster).toHaveBeenCalledWith('c1', { status: 'reviewed' })
    );
  });

  it('有已审阅环节时可发起归纳并轮询；无已审阅环节时按钮禁用并提示', async () => {
    const api = {
      listArgumentClusters: vi.fn(async () => [] as ArgumentClusterSummary[]),
      getArgumentCluster: vi.fn(),
      listArgumentRecords: vi.fn(async () => [
        { documentId: 'doc-a', title: '合成甲', status: 'reviewed', stepCount: 2, candidateCount: 0, reviewedCount: 2, rejectedCount: 0, updated: '' }
      ]),
      startArgumentClusterInduct: vi.fn(async () => ({ taskId: 'task-c' })),
      getArgumentTask: vi.fn(async (): Promise<ArgumentTaskStatus> => ({
        taskId: 'task-c',
        documentId: '',
        kind: 'cluster-induct',
        status: 'done',
        stage: 'done',
        done: 1,
        total: 1,
        createdClusterIds: []
      }))
    } as unknown as ApiClient;
    renderClusters(api);
    const button = await screen.findByRole('button', { name: '归纳候选簇' });
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect((api as unknown as { startArgumentClusterInduct: ReturnType<typeof vi.fn> }).startArgumentClusterInduct).toHaveBeenCalled());
    expect(await screen.findByText(/本次未发现满足门槛/)).toBeTruthy();
  });

  it('展示并编辑簇级语用批评性问题；保存时保留原 profile 其他分面', async () => {
    const cluster = makeCluster({
      profile: { dialecticalFunction: ['回应反例或竞争解释'], criticalQuestions: ['所回应的是对方的强版本吗？'] }
    });
    const updateArgumentCluster = vi.fn(async (_id: string, input: { profile?: { criticalQuestions?: string[]; dialecticalFunction?: string[] } }) =>
      makeCluster({ profile: input.profile ?? cluster.profile })
    );
    const api = {
      listArgumentClusters: vi.fn(async () => [
        { id: 'c1', name: cluster.name, definition: cluster.definition, status: 'candidate', version: 1, memberCount: 2, distinctPapers: 2, updated: '' } satisfies ArgumentClusterSummary
      ]),
      getArgumentCluster: vi.fn(async () => cluster),
      listArgumentRecords: vi.fn(async () => []),
      updateArgumentCluster,
      startArgumentClusterInduct: vi.fn(async () => ({ taskId: 'task-c' })),
      getArgumentTask: vi.fn()
    } as unknown as ApiClient;
    renderClusters(api);
    expect(await screen.findByText('所回应的是对方的强版本吗？')).toBeTruthy();
    expect(screen.getByText(/语用批评性问题（追问，不自动判谬误）/)).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: '编辑' }));
    const textarea = await screen.findByLabelText('语用批评性问题');
    fireEvent.change(textarea, { target: { value: '所回应的是对方的强版本吗？\n反例适用于同一范围吗？' } });
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
    await waitFor(() =>
      expect(updateArgumentCluster).toHaveBeenCalledWith('c1', {
        name: cluster.name,
        definition: cluster.definition,
        inclusion: cluster.inclusion,
        exclusion: cluster.exclusion,
        scope: cluster.scope,
        profile: {
          dialecticalFunction: ['回应反例或竞争解释'],
          criticalQuestions: ['所回应的是对方的强版本吗？', '反例适用于同一范围吗？']
        }
      })
    );
  });

  it('展示受控簇失效原因；可查看演化日志', async () => {
    const cluster = makeCluster({
      status: 'reviewed',
      stale: true,
      staleReason: '成员步骤已不再通过：doc-a/s01（当前待审阅）'
    });
    const getArgumentClusterLog = vi.fn(async () => [
      { action: 'merge-target', detail: '接收 c0（旧簇）的成员；回到候选待重审', created: '2026-12-18T06:00:00.000Z' },
      { action: 'approve', detail: '状态变更 → reviewed', created: '2026-12-17T06:00:00.000Z' }
    ]);
    const api = {
      listArgumentClusters: vi.fn(async () => [
        {
          id: 'c1',
          name: cluster.name,
          definition: cluster.definition,
          status: 'reviewed',
          version: 2,
          memberCount: 2,
          distinctPapers: 2,
          stale: true,
          staleReason: cluster.staleReason,
          updated: ''
        } satisfies ArgumentClusterSummary
      ]),
      getArgumentCluster: vi.fn(async () => cluster),
      listArgumentRecords: vi.fn(async () => []),
      getArgumentClusterLog
    } as unknown as ApiClient;
    renderClusters(api);
    expect(await screen.findByText(/依赖已失效：成员步骤已不再通过/)).toBeTruthy();
    expect(screen.getAllByText('已失效').length).toBeGreaterThan(0);
    fireEvent.click(await screen.findByRole('button', { name: '演化日志' }));
    expect(await screen.findByText(/接收 c0（旧簇）的成员/)).toBeTruthy();
    expect(screen.getByText(/通过为受控簇/)).toBeTruthy();
    expect(getArgumentClusterLog).toHaveBeenCalledWith('c1');
  });

  it('可手动新建候选簇并从已审阅步骤勾选成员', async () => {
    const created = makeCluster({ id: 'c-new', name: '手动候选簇' });
    const createArgumentCluster = vi.fn(async () => created);
    const api = {
      listArgumentClusters: vi.fn(async () => [] as ArgumentClusterSummary[]),
      getArgumentCluster: vi.fn(async () => created),
      listArgumentRecords: vi.fn(async () => [
        { documentId: 'doc-a', title: '合成甲', status: 'reviewed', stepCount: 1, candidateCount: 0, reviewedCount: 1, rejectedCount: 0, updated: '' }
      ]),
      getArgumentRecord: vi.fn(async () => ({
        documentId: 'doc-a',
        title: '合成甲',
        status: 'reviewed',
        questions: [],
        propositions: [],
        materials: [],
        steps: [
          {
            id: 's01',
            summary: '回应主要异议并给出理由',
            anchors: [{ blockId: 'b1', hash: 'h', page: 1, quote: '合成引文足够长的一段' }],
            targets: [],
            facets: { dialecticalFunction: ['回应反例'], inferenceForm: ['因果推断'], materialKind: ['其他'], targetKind: ['规范主张'] },
            status: 'reviewed'
          }
        ]
      })),
      createArgumentCluster,
      startArgumentClusterInduct: vi.fn(async () => ({ taskId: 'task-c' })),
      getArgumentTask: vi.fn()
    } as unknown as ApiClient;
    renderClusters(api);
    fireEvent.click(await screen.findByRole('button', { name: '新建候选簇' }));
    fireEvent.change(await screen.findByLabelText('新建簇名'), { target: { value: '手动候选簇' } });
    fireEvent.change(screen.getByLabelText('新建簇定义'), { target: { value: '定义说明' } });
    fireEvent.change(screen.getByLabelText('新建簇适用范围'), { target: { value: '合成范围' } });
    fireEvent.change(screen.getByLabelText('新建簇批评性问题'), { target: { value: '有反例吗？' } });
    fireEvent.click(await screen.findByLabelText(/合成甲 · s01/));
    fireEvent.click(screen.getByRole('button', { name: '创建候选簇' }));
    await waitFor(() =>
      expect(createArgumentCluster).toHaveBeenCalledWith({
        name: '手动候选簇',
        definition: '定义说明',
        scope: '合成范围',
        profile: { criticalQuestions: ['有反例吗？'] },
        members: [{ documentId: 'doc-a', stepId: 's01' }]
      })
    );
    expect(await screen.findByText(/已手动新建候选簇/)).toBeTruthy();
  });
});
