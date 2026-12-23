// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setHostRoot } from '@studianda/ui';
import type { ApiClient } from '@studianda/api-client';
import type {
  ArgumentClusterSummary,
  ArgumentRecordSummary,
  ArgumentRouteSummary,
  DocumentSummary,
  StructureModelSummary,
  StructureReportSummary
} from '@studianda/shared';
import { StructureView, __resetStructureTaskForTests } from '../src/StructureView.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  __resetStructureTaskForTests();
});

async function openDocumentPicker() {
  fireEvent.click(await screen.findByRole('button', { name: '选择要拆解的论文' }));
  return screen.findByRole('listbox', { name: '文献列表' });
}

const documents = [
  {
    id: 'doc-1',
    name: '示例文献甲.pdf',
    pages: 12,
    currentPage: 1,
    created: '2026-12-08T00:00:00.000Z',
    author: '示例作者甲',
    publication: '示例学刊',
    year: '2024',
    sizeBytes: 1024,
    tags: [],
    deleted: false,
    fileState: 'ok'
  } as unknown as DocumentSummary,
  {
    id: 'doc-2',
    name: '示例文献乙.pdf',
    pages: 8,
    currentPage: 1,
    created: '2026-12-08T00:00:00.000Z',
    author: '示例作者乙',
    publication: '示例学刊',
    year: '2025',
    sizeBytes: 1024,
    tags: [],
    deleted: false,
    fileState: 'ok'
  } as unknown as DocumentSummary
];

const okReport: StructureReportSummary = {
  slug: '论方法-张三-2024',
  documentId: 'doc-1',
  title: '论方法',
  authors: '张三',
  year: '2024',
  venue: '示例学刊',
  boundary: 'single',
  status: 'ok',
  lowDecomposability: false,
  articleScore: 7,
  slotCount: 3,
  revision: 'rev-a',
  parserVersion: 'blocks/2',
  origin: 'agent',
  agentName: 'pi',
  generatedOn: '2026-12-13',
  tags: ['结构建模'],
  newType: '经验归纳型'
};

const secondOkReport: StructureReportSummary = {
  ...okReport,
  slug: '论结构-王五-2022',
  documentId: 'doc-3',
  title: '论结构',
  authors: '王五',
  year: '2022',
  articleScore: 8,
  generatedOn: '2026-12-12'
};

const pendingReport: StructureReportSummary = {
  ...okReport,
  slug: '论讨论-李四-2023',
  documentId: 'doc-9',
  title: '论讨论',
  authors: '李四',
  year: '2023',
  status: 'needs_review',
  articleScore: null,
  generatedOn: '2026-12-12'
};

const argumentRecordSummary: ArgumentRecordSummary = {
  documentId: 'doc-2',
  title: '示例文献乙',
  status: 'candidate',
  stepCount: 4,
  candidateCount: 2,
  reviewedCount: 2,
  rejectedCount: 0,
  updated: '2026-12-18T10:00:00.000Z',
  paperSummary: ''
};

const argumentClusterSummary: ArgumentClusterSummary = {
  id: 'cluster-1',
  name: '因果机制',
  definition: '用机制连接原因与结果',
  status: 'reviewed',
  version: 1,
  memberCount: 3,
  distinctPapers: 2,
  updated: '2026-12-18'
};

const argumentRouteSummary: ArgumentRouteSummary = {
  id: 'route-1',
  name: '机制解释路线',
  definition: '从机制到结果',
  status: 'reviewed',
  quality: 'recommended',
  version: 1,
  nodeCount: 3,
  paperCount: 2,
  questionType: '因果主张',
  updated: '2026-12-18'
};

const minimalArgumentRecord = {
  documentId: 'doc-2',
  title: '示例文献乙',
  status: 'candidate' as const,
  questions: [],
  propositions: [],
  materials: [],
  steps: [],
  updated: '2026-12-18T10:00:00.000Z'
};

const modelV1: StructureModelSummary = {
  id: '经验归纳型-type-v1',
  typeName: '经验归纳型',
  kind: 'type',
  version: 1,
  sampleSize: 2,
  generatedOn: '2026-12-13',
  path: ''
};

const modelV2: StructureModelSummary = {
  ...modelV1,
  id: '经验归纳型-type-v2',
  version: 2,
  sampleSize: 3,
  generatedOn: '2026-12-14'
};

/** 与 StructureView / core 同算法的样本指纹，用来构造“样本未变化”的模型。 */
function sampleFingerprintOf(reports: StructureReportSummary[]): string {
  const samples = [...reports].sort((a, b) => (b.articleScore ?? 0) - (a.articleScore ?? 0));
  const text = samples
    .map((report) => `${report.slug}:${report.articleScore ?? '-'}:${report.tags.join('/')}`)
    .join('|');
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    hash = (hash * 31 + text.charCodeAt(index)) | 0;
  }
  return `fp${(hash >>> 0).toString(16)}`;
}

function makeApi(overrides: Partial<ApiClient> = {}): ApiClient {
  return {
    structureOverview: vi.fn().mockResolvedValue({
      reports: 3,
      byStatus: { ok: 2, needs_review: 1, stale: 0 },
      models: 0,
      anchors: 1,
      tags: 1,
      types: 1,
      pending: 1
    }),
    listStructureReports: vi.fn().mockResolvedValue([okReport, secondOkReport, pendingReport]),
    listStructurePending: vi.fn().mockResolvedValue([
      { id: 'p1', source: 'model:type:理论建构型', stage: 'modeling', error: '模型超时', attempts: 1, updated: '2026-12-13 10:00:00' }
    ]),
    listStructureModels: vi.fn().mockResolvedValue([]),
    getStructureReport: vi.fn().mockImplementation((slug: string) => {
      const report = slug === pendingReport.slug ? pendingReport : slug === secondOkReport.slug ? secondOkReport : okReport;
      return Promise.resolve({
        ...report,
        content: `---\nstatus: ${report.status}\n---\n\n# ${report.title}\n\n| 层级 | 位置 | 分数 | 理由 |\n|---|---|---|---|\n| article | — | ${report.articleScore ?? ''} | 结构清楚，可复用 |\n`,
        path: '',
        fileStamp: 'x'
      });
    }),
    searchStructure: vi.fn().mockResolvedValue({ query: '局限', tokens: ['局限'], hits: [] }),
    startStructureExtract: vi.fn().mockResolvedValue({ taskId: 'task-1', documentId: 'doc-1' }),
    getStructureTask: vi.fn().mockResolvedValue({ taskId: 'task-1', status: 'done', stage: 'done', done: 1, total: 1, slug: '论方法-张三-2024' }),
    reviewStructureReport: vi.fn().mockResolvedValue({ ok: true, action: 'accept', slug: pendingReport.slug }),
    deleteStructureReport: vi.fn().mockResolvedValue({ ok: true, slug: okReport.slug }),
    setStructureReportScore: vi.fn().mockResolvedValue({
      ok: true,
      slug: okReport.slug,
      articleScore: 9
    }),
    reindexStructure: vi.fn().mockResolvedValue({ reports: 3, models: 0, anchors: 0 }),
    getStructureCuration: vi.fn().mockResolvedValue({
      tags: [{ label: '编码', firstReport: 'r1', firstOn: '2026-12-13', action: '', status: 'active', note: '' }],
      types: [
        {
          name: '经验归纳型',
          definition: '从材料归纳',
          mergedFrom: [],
          subsyntax: '',
          status: 'active',
          reportCount: 2
        }
      ],
      map: [],
      pairs: [
        {
          pairKey: '编码 vs 扎根理论',
          a: '编码',
          b: '扎根理论',
          evidence: '共现 3 篇：r1、r2、r3',
          suggestedOn: '2026-12-13',
          decision: '',
          decidedOn: '',
          round: 0
        }
      ],
      anchors: [
        {
          id: 'anchor-1',
          reportSlug: '',
          title: '标杆论文',
          authors: '张三',
          year: '2024',
          venue: '',
          textType: '理论建构型',
          score: 8,
          rationale: '概念界定清楚，每一节都能看出要做什么',
          anchorOn: '2026-12-13',
          recordedBy: '',
          entryRef: ''
        }
      ],
      typeCandidates: [{ name: '理论建构型', reports: ['r1'] }]
    }),
    suggestStructurePairs: vi.fn().mockResolvedValue({ scanned: 3, written: 0, candidates: [] }),
    decideStructurePair: vi.fn().mockResolvedValue({ ok: true, pairKey: '编码 vs 扎根理论', decision: 'independent' }),
    mergeStructureTag: vi.fn().mockResolvedValue({ ok: true, merged: '编码', now: '扎根理论', idempotent: false }),
    ruleStructureType: vi.fn().mockResolvedValue({ ok: true, action: 'create', name: '理论建构型' }),
    normalizeStructureMap: vi.fn().mockResolvedValue({ changed: 0, rows: 0, cycle: [] }),
    createStructureAnchor: vi.fn().mockResolvedValue({ ok: true, id: 'anchor-1' }),
    compareStructureAnchor: vi.fn().mockResolvedValue({
      ok: true,
      anchorScore: 8,
      blindScore: 7,
      diff: 1,
      threshold: 2,
      pass: true
    }),
    generateStructureModel: vi.fn().mockResolvedValue({ taskId: 'task-model' }),
    proposeStructure: vi.fn().mockResolvedValue({ taskId: 'task-propose' }),
    getStructureModel: vi.fn().mockResolvedValue({
      id: modelV2.id,
      content: '---\nid: m1\n---\n\n# 模型',
      path: ''
    }),
    deleteStructureModel: vi.fn().mockResolvedValue({ ok: true, id: modelV2.id }),
    getStructureDiff: vi.fn().mockResolvedValue({
      a: { slug: okReport.slug, title: '论方法', articleScore: 7 },
      b: { slug: pendingReport.slug, title: '论讨论', articleScore: null },
      scoreDelta: null,
      rows: [
        {
          label: '1 引言',
          a: { index: 1, label: '1 引言', action: '提出', object: '问题', purpose: '铺垫', evidence: '引文' },
          b: { index: 1, label: '1 引言', action: '提出', object: '问题', purpose: '铺垫', evidence: '引文' },
          actionSame: true
        }
      ],
      onlyA: 0,
      onlyB: 0,
      shared: 1,
      scoresA: [],
      scoresB: []
    }),
    getStructureOutline: vi.fn().mockResolvedValue({ filename: 'm1.md', markdown: '# 提纲', entries: 2 }),
    retryStructurePending: vi.fn().mockResolvedValue({ taskId: 'task-retry' }),
    dismissStructurePending: vi.fn().mockResolvedValue({ ok: true }),
    listArgumentRecords: vi.fn().mockResolvedValue([]),
    listArgumentClusters: vi.fn().mockResolvedValue([]),
    listArgumentRoutes: vi.fn().mockResolvedValue([]),
    ...overrides
  } as unknown as ApiClient;
}

function renderView(api: ApiClient, extra: Partial<Parameters<typeof StructureView>[0]> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <StructureView api={api} documents={documents} {...extra} />
    </QueryClientProvider>
  );
}

/** 切到「文献结构」域并进入指定子视图；顶层页签计数会让可访问名带数字，统一用前缀匹配。 */
async function openStructureSubtab(label: '拆解台' | '拆解记录' | '待审' | '模型' | '类型与标签') {
  const top = await screen.findByRole('tab', { name: /^文献结构/ });
  if (top.getAttribute('aria-selected') !== 'true') fireEvent.click(top);
  if (label === '拆解台') return;
  fireEvent.click(await screen.findByRole('tab', { name: new RegExp(`^${label}`) }));
}

describe('StructureView（知识库页面）', () => {
  it('defaults to the cross-domain overview and shows both domains', async () => {
    renderView(makeApi());
    expect((await screen.findByRole('tab', { name: '总览' })).getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByRole('heading', { name: '知识库' })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: '同一批文献，两副镜子' })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: '两域覆盖交叉' })).toBeTruthy();
    // 总览同时覆盖两个域：文献结构有最近拆解，论证有实例/类型/路线概要和入口。
    expect(await screen.findByRole('region', { name: '文献结构概要' })).toBeTruthy();
    expect(await screen.findByRole('region', { name: '论证概要' })).toBeTruthy();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent?.replace(/\d+$/, ''))).toEqual([
      '总览',
      '总库',
      '文献结构',
      '论证'
    ]);
    expect(await screen.findByRole('button', { name: /论方法/ })).toBeTruthy();
    // 篇目由 agent 拆出：列表上要有可见的 AI 标识。
    expect(screen.getAllByText('AI').length).toBeGreaterThan(0);
  });

  it('disables extraction for documents that already have a record and leaves no default selection', async () => {
    renderView(makeApi());
    await openStructureSubtab('拆解台');
    const trigger = await screen.findByRole('button', { name: '选择要拆解的论文' });
    expect(trigger.textContent).toContain('选择一篇论文');
    const list = await openDocumentPicker();
    const option = (await within(list).findByRole('option', { name: /示例文献甲/ })) as HTMLButtonElement;
    await waitFor(() => expect(option.disabled).toBe(true));
    const other = within(list).getByRole('option', { name: /示例文献乙/ }) as HTMLButtonElement;
    expect(other.disabled).toBe(false);
  });

  it('选择器按 Esc 关闭，宿主根外的 Esc 不误关', async () => {
    const host = document.createElement('div');
    const outside = document.createElement('button');
    document.body.append(host, outside);
    setHostRoot(host);
    try {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={client}>
          <StructureView api={makeApi()} documents={documents} />
        </QueryClientProvider>,
        { container: host }
      );
      await openStructureSubtab('拆解台');
      const list = await openDocumentPicker();

      fireEvent.keyDown(outside, { key: 'Escape' });
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(screen.getByRole('listbox', { name: '文献列表' })).toBeTruthy();

      fireEvent.keyDown(list, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('listbox', { name: '文献列表' })).toBeNull());
    } finally {
      cleanup();
      setHostRoot(null);
      host.remove();
      outside.remove();
    }
  });

  it('matches a library-external record by title, greys it out and allows re-extraction', async () => {
    const imported: StructureReportSummary = {
      ...okReport,
      slug: '示例文献乙-导入',
      documentId: '',
      title: '示例文献乙',
      authors: '',
      year: '2025',
      tags: []
    };
    const api = makeApi({
      listStructureReports: vi.fn().mockResolvedValue([imported, pendingReport]),
      getStructureReport: vi.fn().mockResolvedValue({
        ...imported,
        content: '---\nstatus: ok\n---\n\n# 示例文献乙',
        path: '',
        fileStamp: 'x'
      })
    });
    const confirmSpy = vi.fn().mockReturnValue(true);
    vi.stubGlobal('confirm', confirmSpy);
    renderView(api);
    await openStructureSubtab('拆解台');

    const list = await openDocumentPicker();
    const option = (await within(list).findByRole('option', { name: /示例文献乙/ })) as HTMLButtonElement;
    await waitFor(() => expect(option.disabled).toBe(true));
    expect(option.textContent).toContain('已拆解 · 导入');
    fireEvent.click(screen.getByRole('button', { name: '选择要拆解的论文' }));

    await openStructureSubtab('拆解记录');
    fireEvent.click(await screen.findByRole('button', { name: /示例文献乙/ }));
    fireEvent.click(await screen.findByRole('button', { name: '重新拆解' }));
    await waitFor(() =>
      expect(api.startStructureExtract).toHaveBeenCalledWith('doc-2', { replaceSlug: imported.slug })
    );
  });

  it('does not auto-link a report when multiple documents share the same title', async () => {
    const duplicateDocument = {
      ...documents[1]!,
      id: 'doc-4',
      name: '示例文献乙.pdf'
    } as unknown as DocumentSummary;
    const imported: StructureReportSummary = {
      ...okReport,
      slug: '同名导入',
      documentId: '',
      title: '示例文献乙',
      authors: '',
      year: '2025',
      tags: []
    };
    const api = makeApi({
      listStructureReports: vi.fn().mockResolvedValue([imported])
    });
    renderView(api, { documents: [...documents, duplicateDocument] });
    await openStructureSubtab('拆解台');

    const list = await openDocumentPicker();
    const options = await within(list).findAllByRole('option', { name: /示例文献乙/ });
    await waitFor(() => expect(screen.getByText(/未自动关联/)).toBeTruthy());
    expect(options.every((option) => !(option as HTMLButtonElement).disabled)).toBe(true);
  });

  it('excludes books and documents over 50 pages from extraction candidates', async () => {
    const book = {
      ...documents[0]!,
      id: 'doc-book',
      name: '一本著作.pdf',
      pages: 300,
      docCategory: 'book'
    } as unknown as DocumentSummary;
    const longPaper = {
      ...documents[1]!,
      id: 'doc-long',
      name: '超长论文.pdf',
      pages: 60,
      docCategory: 'paper'
    } as unknown as DocumentSummary;
    const paper = {
      ...documents[1]!,
      id: 'doc-paper',
      name: '正常论文.pdf',
      pages: 10,
      docCategory: 'paper'
    } as unknown as DocumentSummary;
    const api = makeApi({
      listStructureReports: vi.fn().mockResolvedValue([])
    });
    renderView(api, { documents: [book, longPaper, paper] });
    await openStructureSubtab('拆解台');

    const list = await openDocumentPicker();
    const options = within(list).getAllByRole('option');
    expect(options).toHaveLength(1);
    expect(options[0]!.textContent).toContain('正常论文.pdf');
    expect(screen.getByText(/已排除 2 篇/)).toBeTruthy();
  });

  it('starts an extraction for the selected document and polls the task', async () => {
    const api = makeApi();
    renderView(api);
    await openStructureSubtab('拆解台');

    const list = await openDocumentPicker();
    fireEvent.click(await within(list).findByRole('option', { name: /示例文献乙/ }));
    fireEvent.click(screen.getByRole('button', { name: '开始拆解' }));

    await waitFor(() => expect(api.startStructureExtract).toHaveBeenCalledWith('doc-2', undefined));
    await waitFor(() => expect(api.getStructureTask).toHaveBeenCalledWith('task-1'), { timeout: 4000 });
    expect((await screen.findByRole('tab', { name: /^文献结构/ })).getAttribute('aria-selected')).toBe('true');
    expect((await screen.findByRole('tab', { name: /^拆解记录/ })).getAttribute('aria-selected')).toBe('true');
  });

  it('restores a running task after the view is unmounted and mounted again', async () => {
    const api = makeApi();
    const first = renderView(api);
    await openStructureSubtab('拆解台');

    const list = await openDocumentPicker();
    fireEvent.click(await within(list).findByRole('option', { name: /示例文献乙/ }));
    fireEvent.click(screen.getByRole('button', { name: '开始拆解' }));
    await waitFor(() => expect(api.startStructureExtract).toHaveBeenCalled());

    // 切到别的页面 = 结构库卸载；服务端任务仍在跑。
    first.unmount();
    renderView(api);

    expect(await screen.findByText(/拆解仍在进行/)).toBeTruthy();
    expect(await screen.findByText(/拆解已完成：论方法/, undefined, { timeout: 4000 })).toBeTruthy();
  });

  it('opens a pending record in the library and accepts it through the review API', async () => {
    const api = makeApi();
    renderView(api);

    await openStructureSubtab('拆解记录');
    fireEvent.click(await screen.findByRole('button', { name: /论讨论/ }));
    expect(await screen.findByText('通过')).toBeTruthy();
    fireEvent.click(screen.getByText('通过'));

    await waitFor(() =>
      expect(api.reviewStructureReport).toHaveBeenCalledWith('论讨论-李四-2023', 'accept')
    );
  });

  it('shows why a report has its article score and exposes the three-level table', async () => {
    const api = makeApi();
    renderView(api);

    await openStructureSubtab('拆解记录');
    fireEvent.click(await screen.findByRole('button', { name: /论方法/ }));

    expect(await screen.findByText('篇级评分')).toBeTruthy();
    expect((await screen.findAllByText('结构清楚，可复用')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('评分依据与三层明细'));
    expect(await screen.findByText(/三层评分互相独立/)).toBeTruthy();
  });

  it('deletes a report after confirmation', async () => {
    const api = makeApi();
    const confirmSpy = vi.fn().mockReturnValue(true);
    vi.stubGlobal('confirm', confirmSpy);
    renderView(api);

    await openStructureSubtab('拆解记录');
    fireEvent.click(await screen.findByRole('button', { name: /论方法/ }));
    fireEvent.click(await screen.findByRole('button', { name: '删除' }));

    await waitFor(() => expect(api.deleteStructureReport).toHaveBeenCalledWith(okReport.slug));
    vi.unstubAllGlobals();
  });

  it('re-extracts a report through the replace path', async () => {
    const api = makeApi();
    const confirmSpy = vi.fn().mockReturnValue(true);
    vi.stubGlobal('confirm', confirmSpy);
    renderView(api);

    await openStructureSubtab('拆解记录');
    fireEvent.click(await screen.findByRole('button', { name: /论方法/ }));
    fireEvent.click(await screen.findByRole('button', { name: '重新拆解' }));

    await waitFor(() =>
      expect(api.startStructureExtract).toHaveBeenCalledWith('doc-1', { replaceSlug: okReport.slug })
    );
    vi.unstubAllGlobals();
  });

  it('says the library has nothing rather than inventing a rule', async () => {
    renderView(makeApi());
    await openStructureSubtab('拆解台');
    fireEvent.change(await screen.findByLabelText('检索文献结构'), { target: { value: '局限' } });
    fireEvent.click(screen.getByRole('button', { name: '检索' }));
    expect(await screen.findByText(/文献结构里没有与「局限」相关的记录/)).toBeTruthy();
  });

  it('rules a type candidate from the types and tags tab', async () => {
    const api = makeApi();
    renderView(api);

    await openStructureSubtab('类型与标签');
    expect((await screen.findAllByText('理论建构型')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '新立' }));

    await waitFor(() =>
      expect(api.ruleStructureType).toHaveBeenCalledWith({ action: 'create', name: '理论建构型' })
    );
    expect(await screen.findByText(/已新立类型/)).toBeTruthy();
  });

  it('asks for a model suggestion on individual pending items', async () => {
    const api = makeApi({
      getStructureTask: vi
        .fn()
        .mockResolvedValueOnce({
          taskId: 'task-type',
          status: 'done',
          stage: 'done',
          done: 1,
          total: 1,
          result: {
            target: '经验归纳型',
            keep: true,
            confidence: 'high',
            reason: '候选和现有类型不是同一个概念'
          }
        })
        .mockResolvedValueOnce({
          taskId: 'task-pair',
          status: 'done',
          stage: 'done',
          done: 1,
          total: 1,
          result: {
            pairKey: '编码 vs 扎根理论',
            suggestions: [
              {
                a: '编码',
                b: '扎根理论',
                same: false,
                confidence: 'high',
                reason: '一个是方法一个是分析步骤'
              }
            ]
          }
        })
    });
    renderView(api);
    await openStructureSubtab('类型与标签');

    const buttons = await screen.findAllByRole('button', { name: '模型建议' });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[0]!);
    await waitFor(() =>
      expect(api.proposeStructure).toHaveBeenNthCalledWith(1, { kind: 'type-target', target: '理论建构型' })
    );
    expect(await screen.findByText('建议并入「经验归纳型」', {}, { timeout: 4000 })).toBeTruthy();
    expect(await screen.findByText('候选和现有类型不是同一个概念')).toBeTruthy();

    const after = await screen.findAllByRole('button', { name: '模型建议' });
    fireEvent.click(after[1]!);
    await waitFor(() =>
      expect(api.proposeStructure).toHaveBeenNthCalledWith(2, {
        kind: 'tag-pair',
        pairKey: '编码 vs 扎根理论'
      })
    );
    expect(await screen.findByText('一个是方法一个是分析步骤', {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.queryByText('让模型先给建议（可选，不会改库）')).toBeNull();
  });

  it('generates a writing model only for groups with enough samples', async () => {
    const api = makeApi();
    renderView(api);

    await openStructureSubtab('模型');
    fireEvent.click(await screen.findByRole('tab', { name: /可归纳分组/ }));
    // 两个生效篇目都宣告了「经验归纳型」：样本足够，按钮可用。
    expect(await screen.findByText(/可作样本 2 篇/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '归纳模型' }));

    await waitFor(() =>
      expect(api.generateStructureModel).toHaveBeenCalledWith({ kind: 'type', target: '经验归纳型' })
    );
  });

  it('marks samples as unchanged when the latest model fingerprint matches', async () => {
    const fingerprint = sampleFingerprintOf([okReport, secondOkReport]);
    const api = makeApi({
      listStructureModels: vi
        .fn()
        .mockResolvedValue([
          { ...modelV2, fingerprint, sampleSlugs: [secondOkReport.slug, okReport.slug] }
        ])
    });
    renderView(api);

    await openStructureSubtab('模型');
    fireEvent.click(await screen.findByRole('tab', { name: /可归纳分组/ }));
    expect(await screen.findByText('类型：经验归纳型')).toBeTruthy();
    const unchanged = await screen.findByRole('button', { name: '样本未变化' });
    expect((unchanged as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('已是最新')).toBeTruthy();
  });

  it('separates "same samples, changed scores/tags" from "new samples"', async () => {
    const sampleSlugs = [secondOkReport.slug, okReport.slug];
    const api = makeApi({
      listStructureModels: vi
        .fn()
        .mockResolvedValue([{ ...modelV2, fingerprint: 'fp-old', sampleSlugs }])
    });
    renderView(api);

    await openStructureSubtab('模型');
    fireEvent.click(await screen.findByRole('tab', { name: /可归纳分组/ }));
    expect(await screen.findByText('评分/标签有变化')).toBeTruthy();
    expect(screen.getByText('样本篇目没变，但篇级评分或标签有变化。')).toBeTruthy();
    expect(screen.getByRole('button', { name: '评分/标签有变化，重新归纳' })).toBeTruthy();
  });

  it('shows which sample was added when the sample set changes', async () => {
    const api = makeApi({
      listStructureModels: vi
        .fn()
        .mockResolvedValue([
          { ...modelV2, fingerprint: 'fp-old', sampleSlugs: [okReport.slug] }
        ])
    });
    renderView(api);

    await openStructureSubtab('模型');
    fireEvent.click(await screen.findByRole('tab', { name: /可归纳分组/ }));
    expect(await screen.findByText('样本有变化')).toBeTruthy();
    expect(screen.getByText(/新增 1 篇：论结构/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '样本有变化，重新归纳' })).toBeTruthy();
  });

  it('shows model versions and deletes one version', async () => {
    const api = makeApi({
      listStructureModels: vi.fn().mockResolvedValue([modelV2, modelV1])
    });
    const confirmSpy = vi.fn().mockReturnValue(true);
    vi.stubGlobal('confirm', confirmSpy);
    renderView(api);

    await openStructureSubtab('模型');
    expect(await screen.findByText(/2 个版本/)).toBeTruthy();
    expect((await screen.findAllByText('v2')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('AI').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: '导出提纲' })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: '删除' })[0]!);

    await waitFor(() => expect(api.deleteStructureModel).toHaveBeenCalledWith(modelV2.id));
    vi.unstubAllGlobals();
  });

  it('calibrates the article score directly from the report detail', async () => {
    const api = makeApi();
    renderView(api);

    await openStructureSubtab('拆解记录');
    fireEvent.click(await screen.findByRole('button', { name: /论方法/ }));
    fireEvent.click(await screen.findByRole('button', { name: '校准评分' }));
    fireEvent.change(await screen.findByLabelText('校准篇级评分'), { target: { value: '9' } });
    fireEvent.change(screen.getByLabelText('校准理由'), { target: { value: '更适合做范本' } });
    fireEvent.click(screen.getByRole('button', { name: '保存校准' }));

    await waitFor(() =>
      expect(api.setStructureReportScore).toHaveBeenCalledWith(
        okReport.slug,
        9,
        '更适合做范本'
      )
    );
  });

  it('shows score distribution and side-by-side comparison on the overview', async () => {
    const api = makeApi();
    renderView(api);
    await openStructureSubtab('拆解台');

    expect(await screen.findByText('篇级评分分布')).toBeTruthy();
    expect(await screen.findByLabelText('对比第一篇')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('对比第一篇'), { target: { value: pendingReport.slug } });
    await waitFor(() => expect(api.getStructureReport).toHaveBeenCalledWith(pendingReport.slug));

    fireEvent.change(screen.getByLabelText('对比第二篇'), { target: { value: okReport.slug } });
    await waitFor(() =>
      expect(api.getStructureDiff).toHaveBeenCalledWith(pendingReport.slug, okReport.slug)
    );
    expect(await screen.findByText('一致')).toBeTruthy();
  });

  it('orders score distribution from 10 down to 1 and can clear search results', async () => {
    const { container } = renderView(makeApi());
    await openStructureSubtab('拆解台');
    expect(await screen.findByText('篇级评分分布')).toBeTruthy();
    await waitFor(() => expect(container.querySelectorAll('.kr-structure__bar-label')).toHaveLength(10));
    const labels = [...container.querySelectorAll('.kr-structure__bar-label')].map((node) => node.textContent);
    expect(labels.slice(0, 3)).toEqual(['10', '9', '8']);

    fireEvent.change(screen.getByLabelText('检索文献结构'), { target: { value: '局限' } });
    fireEvent.click(screen.getByRole('button', { name: '检索' }));
    expect(await screen.findByRole('button', { name: '收起结果' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '收起结果' }));
    expect(screen.queryByRole('button', { name: '收起结果' })).toBeNull();
  });

  it('retries and dismisses a failed task from the pending tab', async () => {
    const api = makeApi();
    renderView(api);

    await openStructureSubtab('待审');
    expect(await screen.findByText('model:type:理论建构型')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(api.retryStructurePending).toHaveBeenCalledWith('p1'));

    fireEvent.click(screen.getByRole('button', { name: '丢弃' }));
    await waitFor(() => expect(api.dismissStructurePending).toHaveBeenCalledWith('p1'));
  });

  it('jumps back to the original page from a machine anchor', async () => {
    const onOpenDocument = vi.fn();
    const api = makeApi({
      getStructureReport: vi.fn().mockResolvedValue({
        ...okReport,
        content: '# 论方法',
        path: '',
        fileStamp: 'x',
        anchors: [{ slot: 1, blockId: 'b1', hash: 'h1', page: 3 }]
      })
    });
    renderView(api, { onOpenDocument });

    await openStructureSubtab('拆解记录');
    fireEvent.click(await screen.findByRole('button', { name: /论方法/ }));
    fireEvent.click(await screen.findByRole('button', { name: /p3.*b1/ }));

    expect(onOpenDocument).toHaveBeenCalledWith(okReport.documentId, 3);
  });

  it('shows argument coverage on the umbrella overview and jumps into the argument domain', async () => {
    const api = makeApi({
      listArgumentRecords: vi.fn().mockResolvedValue([argumentRecordSummary]),
      listArgumentClusters: vi.fn().mockResolvedValue([argumentClusterSummary]),
      listArgumentRoutes: vi.fn().mockResolvedValue([argumentRouteSummary]),
      getArgumentRecord: vi.fn().mockResolvedValue(minimalArgumentRecord)
    });
    renderView(api);

    const panel = await screen.findByRole('region', { name: '论证概要' });
    await waitFor(() => expect(panel.textContent).toContain('实例 1 篇'));
    expect(panel.textContent).toContain('待审阅 1');
    expect(panel.textContent).toContain('受控 1');
    expect(panel.textContent).toContain('已发布 1');
    expect(panel.textContent).toContain('标记可推荐 1');
    expect(await screen.findByText(/文献结构已有记录 1 篇 · 论证已有记录 1 篇/)).toBeTruthy();

    fireEvent.click(within(panel).getByRole('button', { name: '论证实例' }));
    expect(await screen.findByRole('heading', { name: '论证 · 实例' })).toBeTruthy();
    expect((await screen.findByRole('tab', { name: /^论证/ })).getAttribute('aria-selected')).toBe('true');
    expect(api.listArgumentRecords).toHaveBeenCalled();
  });

  it('shows the union of library documents and both domains in the repository and drills into argument', async () => {
    const api = makeApi({
      listArgumentRecords: vi.fn().mockResolvedValue([argumentRecordSummary]),
      getArgumentRecord: vi.fn().mockResolvedValue(minimalArgumentRecord)
    });
    renderView(api);

    fireEvent.click(await screen.findByRole('tab', { name: /^总库/ }));
    const repo = await screen.findByRole('list', { name: '文献总库' });
    await waitFor(() => expect(within(repo).getAllByRole('listitem')).toHaveLength(4));
    expect(screen.getByText(/文献 2 篇 · 库外记录 2 条/)).toBeTruthy();

    const rows = within(repo).getAllByRole('listitem');
    const structureRow = rows.find((row) => row.textContent?.includes('论方法'))!;
    expect(structureRow.textContent).toContain('生效');
    // 只有论证记录、没有文献结构记录的文献也在总库里，并显示论证侧状态。
    const argumentRow = rows.find((row) => row.textContent?.includes('示例文献乙'))!;
    expect(argumentRow.textContent).toContain('未拆');
    expect(argumentRow.textContent).toContain('待审阅');
    expect(argumentRow.textContent).toContain('2/4 环节通过');
    // 没有对应文献的库外记录也保留在总库，不静默丢失。
    expect(rows.some((row) => row.textContent?.includes('原文已不在文献库'))).toBe(true);

    fireEvent.change(screen.getByLabelText('按两域覆盖筛选'), { target: { value: 'argument' } });
    await waitFor(() => expect(within(repo).getAllByRole('listitem')).toHaveLength(1));
    const only = within(repo).getByRole('listitem');
    expect(only.textContent).toContain('示例文献乙');
    fireEvent.click(within(only).getByRole('button', { name: '查看论证' }));

    expect(await screen.findByRole('heading', { name: '论证 · 实例' })).toBeTruthy();
    await waitFor(() => expect(api.getArgumentRecord).toHaveBeenCalledWith('doc-2'));
  });

  it('preselects the document in the structure workbench when started from the repository', async () => {
    const api = makeApi({
      listArgumentRecords: vi.fn().mockResolvedValue([argumentRecordSummary])
    });
    renderView(api);

    fireEvent.click(await screen.findByRole('tab', { name: /^总库/ }));
    const repo = await screen.findByRole('list', { name: '文献总库' });
    await waitFor(() => expect(within(repo).getAllByRole('listitem')).toHaveLength(4));
    const row = within(repo)
      .getAllByRole('listitem')
      .find((item) => item.textContent?.includes('示例文献乙'))!;
    fireEvent.click(within(row).getByRole('button', { name: '去拆文献结构' }));

    expect((await screen.findByRole('tab', { name: /^文献结构/ })).getAttribute('aria-selected')).toBe('true');
    const trigger = await screen.findByRole('button', { name: '选择要拆解的论文' });
    expect(trigger.textContent).toContain('示例文献乙.pdf');
    expect((screen.getByRole('button', { name: '开始拆解' }) as HTMLButtonElement).disabled).toBe(false);
    expect(api.startStructureExtract).not.toHaveBeenCalled();
  });

  it('marks books and documents over 50 pages as not applicable in the repository', async () => {
    const book = {
      ...documents[1]!,
      id: 'doc-book',
      name: '一本著作.pdf',
      pages: 300,
      docCategory: 'book'
    } as unknown as DocumentSummary;
    const longPaper = {
      ...documents[1]!,
      id: 'doc-long',
      name: '超长论文.pdf',
      pages: 51,
      docCategory: 'paper'
    } as unknown as DocumentSummary;
    const api = makeApi({ listStructureReports: vi.fn().mockResolvedValue([]) });
    renderView(api, { documents: [book, longPaper] });

    fireEvent.click(await screen.findByRole('tab', { name: /^总库/ }));
    const repo = await screen.findByRole('list', { name: '文献总库' });
    await waitFor(() => expect(within(repo).getAllByRole('listitem')).toHaveLength(2));
    for (const row of within(repo).getAllByRole('listitem')) {
      expect(row.textContent?.match(/不适用/g)).toHaveLength(2);
      expect(within(row).queryByRole('button')).toBeNull();
    }
  });
});
