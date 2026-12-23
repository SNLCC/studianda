// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setAppPortalRoot, setHostRoot } from '@studianda/ui';
import type { ApiClient } from '@studianda/api-client';
import type {
  CitationCluster,
  CitationStyleInfo,
  DocumentSummary,
  ManuscriptEnvelope,
  ManuscriptFile,
  ManuscriptRenderResult,
  ManuscriptSummary,
  SaveManuscriptInput
} from '@studianda/shared';
import { WritingView } from '../src/WritingView.js';

vi.mock('../src/QaChatPanel.js', () => ({
  QaChatPanel: (props: {
    storageScope?: string;
    writingSuggestions?: string[];
    getExtraContext?: () => string | null;
    onInsertOutline?: (text: string) => void;
    getAiUseTarget?: () => { writingId: string } | null;
  }) => (
    <div data-testid="agent-qa" data-scope={props.storageScope}>
      <div data-testid="agent-context">{props.getExtraContext?.() ?? ''}</div>
      <div data-testid="agent-presets">{props.writingSuggestions?.join('|') ?? ''}</div>
      <div data-testid="agent-ai-target">{props.getAiUseTarget?.()?.writingId ?? ''}</div>
      <button
        type="button"
        onClick={() => props.onInsertOutline?.('## 第一章 绪论\n### 研究背景\n## 第二章 研究方法')}
      >
        模拟 Agent 提纲
      </button>
    </div>
  )
}));

afterEach(cleanup);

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
    pageRange: '41-52',
    sizeBytes: 1024,
    tags: [],
    deleted: false,
    fileState: 'ok'
  } as unknown as DocumentSummary
];

const clusterId = 'cluster-existing';

function manuscript(overrides: Partial<ManuscriptFile> = {}): ManuscriptFile {
  return {
    schemaVersion: 1,
    id: 'writing-1',
    revision: 1,
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    meta: {
      title: '测试稿件',
      language: 'zh-CN',
      authors: [],
      affiliations: [],
      abstracts: [],
      keywords: []
    },
    settings: {
      citation: { styleId: 'gbt7714-2025-numeric', locale: 'auto', useJournalAbbreviations: false },
      typeset: { templateId: null }
    },
    body: [
      { id: 'h-intro', type: 'heading', level: 1, content: [{ type: 'text', text: '引言' }] },
      {
        id: 'p-intro',
        type: 'paragraph',
        content: [
          { type: 'text', text: '这是正文。' },
          { type: 'citationCluster', id: clusterId, items: [{ documentId: 'doc-1' }] }
        ]
      },
      { id: 'bib-1', type: 'bibliography' }
    ],
    notes: {},
    assets: [],
    aiStatement: null,
    ...overrides
  };
}

const summary: ManuscriptSummary = {
  id: 'writing-1',
  title: '测试稿件',
  styleId: 'gbt7714-2025-numeric',
  templateId: null,
  revision: 1,
  created: '2026-12-14T00:00:00.000Z',
  updated: '2026-12-14T00:00:00.000Z',
  migrated: true
};

const style: CitationStyleInfo = {
  id: 'gbt7714-2025-numeric',
  title: 'GB/T 7714—2025（顺序编码制）',
  citationFormat: 'numeric',
  noteStyle: false,
  defaultLocale: 'zh-CN',
  source: 'builtin',
  readonly: true,
  editable: false,
  edition: 'builtin'
};

function renderResult(doc: ManuscriptFile): ManuscriptRenderResult {
  const clusters = doc.body.flatMap((block) => {
    if (block.type !== 'paragraph' && block.type !== 'heading') return [];
    return block.content.filter(
      (node): node is CitationCluster => node.type === 'citationCluster'
    );
  });
  return {
    outline: [{ blockId: 'h-intro', level: 1, text: '引言' }],
    clusters: clusters.map((cluster, index) => ({
      id: cluster.id,
      html: `<sup>[${index + 1}]</sup>`,
      text: `[${index + 1}]`,
      documentIds: cluster.items.map((item) => item.documentId),
      missingDocumentIds: []
    })),
    bibliography: clusters.length
      ? [{ documentIds: ['doc-1'], html: '', text: '[1] 示例作者甲. 示例文献题录[J]. 示例学刊, 2024.' }]
      : [],
    missingDocumentIds: [],
    bibliographyTitle: '参考文献',
    warnings: []
  };
}

function makeApi(overrides: Partial<ApiClient> = {}): ApiClient {
  const doc = manuscript();
  const envelope: ManuscriptEnvelope = { manuscript: doc, migrated: false };
  return {
    listWritings: vi.fn().mockResolvedValue([summary]),
    getWriting: vi.fn().mockResolvedValue(envelope),
    createWriting: vi.fn().mockResolvedValue(
      manuscript({ id: 'writing-2', meta: { ...doc.meta, title: '未命名稿件' }, body: [{ id: 'p-new', type: 'paragraph', content: [] }] })
    ),
    saveWriting: vi.fn().mockImplementation((_id: string, input: SaveManuscriptInput) =>
      Promise.resolve({ ...input.manuscript, revision: input.baseRevision + 1, updatedAt: '2026-12-14T01:00:00.000Z' })
    ),
    deleteWriting: vi.fn().mockResolvedValue({ deleted: true }),
    renderWriting: vi.fn().mockImplementation((_id: string, input?: { manuscript?: ManuscriptFile }) =>
      Promise.resolve(renderResult(input?.manuscript ?? doc))
    ),
    getCitationStyleLibrary: vi.fn().mockResolvedValue({ styles: [style] }),
    listTypesetTemplates: vi.fn().mockResolvedValue({ templates: [] }),
    preflightWriting: vi.fn().mockResolvedValue({
      ok: true,
      issues: [],
      templateId: null,
      styleId: 'gbt7714-2025-numeric'
    }),
    exportWriting: vi.fn().mockResolvedValue({
      outputPath: 'E:/data/exports/测试稿件.docx',
      byteLength: 4096,
      templateId: null,
      styleId: 'gbt7714-2025-numeric',
      styleName: 'GB/T 7714—2025（顺序编码制）',
      citationCount: 1,
      bibliographyCount: 1,
      warnings: []
    }),
    getWritingAssistant: vi.fn().mockResolvedValue({
      session: { schemaVersion: 1, sessionId: 'session-1', writingId: 'writing-1', messages: [] }
    }),
    sendWritingAssistantMessage: vi.fn(),
    getWritingAiLedger: vi.fn().mockResolvedValue({
      ledger: { schemaVersion: 1, manuscriptId: 'writing-1', nextSeq: 1, events: [] },
      statement: null
    }),
    appendWritingAiEvent: vi.fn(),
    withdrawWritingAiEvent: vi.fn(),
    previewWritingAiStatement: vi.fn().mockResolvedValue({
      title: 'AI 使用声明',
      paragraphs: ['本文写作过程中使用了勘读 Studianda 的 AI 辅助。', '以上 AI 输出仅作为辅助建议，作者对全文负责。'],
      ledgerDigest: 'digest-1',
      usedEventIds: [],
      generatedThroughSeq: 0,
      generatedContentHash: 'hash-1'
    }),
    exportWritingAiStatement: vi.fn().mockResolvedValue({
      outputPath: 'E:/data/exports/测试稿件-AI使用声明-2026-12-14.docx',
      byteLength: 2048,
      generated: {
        title: 'AI 使用声明',
        paragraphs: ['本文写作过程中使用了勘读 Studianda 的 AI 辅助。'],
        ledgerDigest: 'digest-1',
        usedEventIds: [],
        generatedThroughSeq: 0,
        generatedContentHash: 'hash-1'
      }
    }),
    ...overrides
  } as unknown as ApiClient;
}

function renderView(api: ApiClient, adapter?: unknown, docList?: DocumentSummary[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <WritingView api={api} documents={docList ?? documents} {...(adapter ? { adapter: adapter as never } : {})} />
    </QueryClientProvider>
  );
}

async function waitForLoaded(): Promise<HTMLInputElement> {
  if (!screen.queryByLabelText('论文标题') && !screen.queryByRole('button', { name: /题名区/ })) {
    const card = await screen.findByRole('button', { name: '打开稿件：测试稿件' });
    fireEvent.doubleClick(card);
  }
  await waitFor(
    () => {
      if (screen.queryByLabelText('论文标题')) return;
      const expand = screen.queryByRole('button', { name: /展开题名区/ });
      if (expand) fireEvent.click(expand);
      expect(screen.queryByLabelText('论文标题')).toBeTruthy();
    },
    { timeout: 3000 }
  );
  const title = screen.getByLabelText('论文标题') as HTMLInputElement;
  await waitFor(() => expect(title.value).toBe('测试稿件'));
  return title;
}

describe('WritingView（语义稿纸写作）', () => {
  it('稿件列表分为总览/原生写作/外部写作页签；总览卡片标识类型', async () => {
    const api = makeApi({
      listExternalWritings: vi.fn().mockResolvedValue([
        {
          id: 'ext-1',
          title: '外部示例稿件',
          filePath: '/tmp/外部示例稿件.docx',
          created: '2026-12-15T00:00:00.000Z',
          updated: '2026-12-16T00:00:00.000Z'
        }
      ])
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <WritingView api={api} documents={documents} />
      </QueryClientProvider>
    );
    expect((await screen.findByRole('tab', { name: /总览/ })).getAttribute('aria-selected')).toBe('true');
    const nativeCard = await screen.findByRole('button', { name: '打开稿件：测试稿件' });
    const externalCard = await screen.findByRole('button', { name: '打开 Word 文档：外部示例稿件' });
    // 原生与外部稿件用同形制的原创毛笔图标 + 不同配色区分，不靠卡片大号文字。
    expect(nativeCard.querySelector('.kr-shelf-icon--writing-native')).toBeTruthy();
    expect(externalCard.querySelector('.kr-shelf-icon--writing-external')).toBeTruthy();
    expect(within(nativeCard).queryByText('原生写作')).toBeNull();
    expect(within(externalCard).queryByText('外部写作')).toBeNull();
    expect(screen.getByLabelText('稿件图标颜色图例').textContent).toContain('原生稿件');
    expect(screen.getByLabelText('稿件图标颜色图例').textContent).toContain('外部稿件');

    fireEvent.click(screen.getByRole('tab', { name: /原生写作/ }));
    expect(screen.getByRole('button', { name: '打开稿件：测试稿件' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '打开 Word 文档：外部示例稿件' })).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: /外部写作/ }));
    expect(screen.getByRole('button', { name: '打开 Word 文档：外部示例稿件' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '打开稿件：测试稿件' })).toBeNull();
  });

  it('稿件列表支持搜索与按项目、投稿状态筛选，总览卡片显示投稿状态', async () => {
    const api = makeApi({
      listWritings: vi.fn().mockResolvedValue([{ ...summary, projectId: 'proj-a' }]),
      listProjects: vi.fn().mockResolvedValue([{ id: 'proj-a', name: '示例项目' }] as never),
      listSubmissions: vi.fn().mockResolvedValue({
        submissions: [
          {
            id: 'sub-1',
            manuscriptId: 'ms-1',
            manuscriptTitle: '测试稿件',
            writingId: 'writing-1',
            journalId: 'j-1',
            journalName: '示例期刊',
            status: 'under_review',
            submittedOn: '2026-12-01',
            updated: '2026-12-16T00:00:00.000Z'
          }
        ],
        total: 1
      }),
      listExternalWritings: vi.fn().mockResolvedValue([
        {
          id: 'ext-1',
          title: '外部示例稿件',
          filePath: '/tmp/外部示例稿件.docx',
          projectId: 'proj-a',
          created: '2026-12-15T00:00:00.000Z',
          updated: '2026-12-16T00:00:00.000Z'
        }
      ])
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <WritingView api={api} documents={documents} />
      </QueryClientProvider>
    );
    const nativeCard = await screen.findByRole('button', { name: '打开稿件：测试稿件' });
    await screen.findByRole('button', { name: '打开 Word 文档：外部示例稿件' });
    await waitFor(() => expect(within(nativeCard).getByText(/投稿中/)).toBeTruthy());
    await screen.findByRole('option', { name: '示例项目' });

    fireEvent.change(screen.getByLabelText('搜索稿件'), { target: { value: '外部示例' } });
    expect(await screen.findByRole('button', { name: '打开 Word 文档：外部示例稿件' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '打开稿件：测试稿件' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
    await screen.findByRole('button', { name: '打开稿件：测试稿件' });

    fireEvent.change(screen.getByLabelText('按状态筛选'), { target: { value: 'in_progress' } });
    expect(screen.getByRole('button', { name: '打开稿件：测试稿件' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '打开 Word 文档：外部示例稿件' })).toBeNull();
    fireEvent.change(screen.getByLabelText('按状态筛选'), { target: { value: '' } });

    fireEvent.change(screen.getByLabelText('按项目筛选'), { target: { value: 'proj-a' } });
    expect(screen.getByRole('button', { name: '打开稿件：测试稿件' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '打开 Word 文档：外部示例稿件' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('按项目筛选'), { target: { value: '__unlinked__' } });
    expect(screen.getByText('没有符合当前搜索或筛选条件的稿件。')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('按项目筛选'), { target: { value: '' } });
    expect(await screen.findByRole('button', { name: '打开稿件：测试稿件' })).toBeTruthy();
  });

  it('稿件卡片可拖拽到文件夹目标并调用归类接口', async () => {
    const setWritingFolder = vi.fn().mockResolvedValue({ ok: true });
    const api = makeApi({
      listWritingFolders: vi.fn().mockResolvedValue([
        { path: '投稿', name: '投稿', itemCount: 0, createdAt: '2026-12-22T00:00:00.000Z' }
      ]),
      setWritingFolder
    });
    renderView(api);
    const nativeCard = await screen.findByRole('button', { name: '打开稿件：测试稿件' });
    const folderTarget = await screen.findByRole('button', { name: '文件夹：投稿' });
    const dataTransfer = {
      effectAllowed: 'all',
      dropEffect: 'none',
      setData: vi.fn(),
      getData: vi.fn(() => '')
    };
    fireEvent.dragStart(nativeCard, { dataTransfer });
    fireEvent.dragEnter(folderTarget, { dataTransfer });
    fireEvent.dragOver(folderTarget, { dataTransfer });
    fireEvent.drop(folderTarget, { dataTransfer });
    await waitFor(() => expect(setWritingFolder).toHaveBeenCalledWith('writing-1', '投稿'));
  });

  it('稿件列表新建文件夹使用应用内弹窗，不再依赖 window.prompt', async () => {
    const createWritingFolder = vi.fn().mockResolvedValue({
      path: '投稿',
      name: '投稿',
      itemCount: 0,
      createdAt: '2026-12-22T00:00:00.000Z'
    });
    const api = makeApi({
      listWritingFolders: vi.fn().mockResolvedValue([]),
      createWritingFolder
    });
    renderView(api);
    fireEvent.click(await screen.findByRole('button', { name: /＋ 新建/ }));
    await screen.findByRole('dialog', { name: '新建稿件文件夹' });
    fireEvent.change(screen.getByLabelText('文件夹名称'), { target: { value: '投稿' } });
    fireEvent.click(screen.getByRole('button', { name: '新建' }));
    await waitFor(() => expect(createWritingFolder).toHaveBeenCalledWith('投稿'));
  });

  it('稿件是书架式图标视图：双击文件夹进入，右键移动到文件夹，双击稿件打开', async () => {
    const setWritingFolder = vi.fn().mockResolvedValue({ ok: true });
    const api = makeApi({
      listWritingFolders: vi.fn().mockResolvedValue([
        { path: '投稿', name: '投稿', itemCount: 1, createdAt: '2026-12-22T00:00:00.000Z' },
        { path: '投稿/待修', name: '待修', itemCount: 1, createdAt: '2026-12-22T00:00:00.000Z' }
      ]),
      listWritings: vi.fn().mockResolvedValue([{ ...summary, folderPath: '投稿/待修' }]),
      setWritingFolder
    });
    renderView(api);
    const folder = await screen.findByRole('button', { name: '文件夹：投稿' });
    expect(screen.queryByRole('button', { name: '打开稿件：测试稿件' })).toBeNull();
    fireEvent.doubleClick(folder);
    const childFolder = await screen.findByRole('button', { name: '文件夹：待修' });
    fireEvent.doubleClick(childFolder);
    const writingIcon = await screen.findByRole('button', { name: '打开稿件：测试稿件' });
    fireEvent.contextMenu(writingIcon);
    const menu = await screen.findByRole('menu', { name: '稿件操作' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: '移动到…' }));
    const dialog = await screen.findByRole('dialog', { name: '移动「测试稿件」' });
    fireEvent.click(within(dialog).getByRole('option', { name: '全部稿件' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '移动' }));
    await waitFor(() => expect(setWritingFolder).toHaveBeenCalledWith('writing-1', null));
  });

  it('稿件卡片右键菜单：副本、关联项目与外部链接取消', async () => {
    const external = {
      id: 'ext-ctx',
      title: '右键外部稿件',
      filePath: '/tmp/右键外部稿件.docx',
      created: '2026-12-15T00:00:00.000Z',
      updated: '2026-12-16T00:00:00.000Z'
    };
    const api = makeApi({
      listProjects: vi.fn().mockResolvedValue([{ id: 'proj-a', name: '示例项目' }] as never),
      listExternalWritings: vi.fn().mockResolvedValue([external]),
      duplicateWriting: vi.fn().mockResolvedValue({
        manuscript: manuscript({ id: 'writing-copy' }),
        ledgerCopied: false
      }),
      setWritingProject: vi.fn().mockResolvedValue({ ok: true }),
      setExternalWritingProject: vi.fn().mockResolvedValue(external),
      unlinkExternalWriting: vi.fn().mockResolvedValue({ deleted: true })
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <WritingView api={api} documents={documents} />
      </QueryClientProvider>
    );
    const nativeCard = await screen.findByRole('button', { name: '打开稿件：测试稿件' });
    await screen.findByRole('button', { name: '打开 Word 文档：右键外部稿件' });

    fireEvent.contextMenu(nativeCard, { clientX: 120, clientY: 120 });
    const menu1 = await screen.findByRole('menu', { name: '稿件操作' });
    expect(within(menu1).getByRole('menuitem', { name: '打开稿件' })).toBeTruthy();
    expect(within(menu1).getByRole('menuitem', { name: '另存为副本' })).toBeTruthy();
    fireEvent.click(within(menu1).getByRole('menuitem', { name: '另存为副本' }));
    await waitFor(() => expect(api.duplicateWriting).toHaveBeenCalledWith('writing-1'));
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.contextMenu(screen.getByRole('button', { name: '打开稿件：测试稿件' }), {
      clientX: 130,
      clientY: 130
    });
    fireEvent.click(
      within(await screen.findByRole('menu')).getByRole('menuitem', { name: '关联项目…' })
    );
    const projectDialog = await screen.findByRole('dialog', { name: '关联项目' });
    fireEvent.change(within(projectDialog).getByLabelText('选择关联项目'), {
      target: { value: 'proj-a' }
    });
    fireEvent.click(within(projectDialog).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.setWritingProject).toHaveBeenCalledWith('writing-1', 'proj-a'));

    const externalCard = screen.getByRole('button', { name: '打开 Word 文档：右键外部稿件' });
    fireEvent.contextMenu(externalCard, { clientX: 140, clientY: 140 });
    const menu2 = await screen.findByRole('menu');
    expect(within(menu2).getByRole('menuitem', { name: '打开 Word 文档' })).toBeTruthy();
    fireEvent.click(within(menu2).getByRole('menuitem', { name: '关联项目…' }));
    const externalProjectDialog = await screen.findByRole('dialog', { name: '关联项目' });
    fireEvent.change(within(externalProjectDialog).getByLabelText('选择关联项目'), {
      target: { value: 'proj-a' }
    });
    fireEvent.click(within(externalProjectDialog).getByRole('button', { name: '保存' }));
    await waitFor(() =>
      expect(api.setExternalWritingProject).toHaveBeenCalledWith('ext-ctx', 'proj-a')
    );

    fireEvent.contextMenu(externalCard, { clientX: 150, clientY: 150 });
    const menu3 = await screen.findByRole('menu');
    fireEvent.click(within(menu3).getByRole('menuitem', { name: '取消链接' }));
    await waitFor(() => expect(api.unlinkExternalWriting).toHaveBeenCalledWith('ext-ctx'));
  });

  it('稿件右键菜单按 Esc 关闭，宿主根外的 Esc 不误关', async () => {
    const host = document.createElement('div');
    const outside = document.createElement('button');
    document.body.append(host, outside);
    setHostRoot(host);
    setAppPortalRoot(host);
    try {
      render(
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <WritingView api={makeApi()} documents={documents} />
        </QueryClientProvider>,
        { container: host }
      );
      const nativeCard = await screen.findByRole('button', { name: '打开稿件：测试稿件' });
      fireEvent.contextMenu(nativeCard, { clientX: 120, clientY: 120 });
      const menu = await screen.findByRole('menu', { name: '稿件操作' });

      fireEvent.keyDown(outside, { key: 'Escape' });
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(screen.getByRole('menu', { name: '稿件操作' })).toBeTruthy();

      fireEvent.keyDown(menu, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    } finally {
      cleanup();
      setAppPortalRoot(null);
      setHostRoot(null);
      host.remove();
      outside.remove();
    }
  });

  it('加载语义稿件，以标题块/正文块呈现，并显示自动渲染的引文与参考文献', async () => {
    const api = makeApi();
    renderView(api);
    await waitForLoaded();

    await waitFor(() => expect(document.querySelector('[data-writing-citation="cluster-existing"]')?.textContent).toBe('[1]'), { timeout: 3000 });
    expect(document.querySelector('[data-block-id="h-intro"]')?.textContent).toContain('引言');
    expect(document.body.textContent).toContain('这是正文。');
    expect(await screen.findByText(/示例作者甲\. 示例文献题录/)).toBeTruthy();
    expect(api.renderWriting).toHaveBeenCalled();
  });

  it('不再提供固定知识库提纲下拉、内部引用或全库模板 AI 声明', async () => {
    renderView(makeApi());
    await waitForLoaded();
    expect(screen.queryByLabelText('知识库提纲')).toBeNull();
    expect(screen.queryByRole('button', { name: '插入提纲' })).toBeNull();
    expect(screen.queryByText('结构库来源：')).toBeNull();
  });

  it('从关系图/投稿台带稿 id 进入时自动打开指定稿件', async () => {
    const api = makeApi();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const handled = vi.fn();
    render(
      <QueryClientProvider client={client}>
        <WritingView
          api={api}
          documents={documents}
          initialWritingId="writing-1"
          onInitialWritingHandled={handled}
        />
      </QueryClientProvider>
    );
    await waitFor(() => expect(api.getWriting).toHaveBeenCalledWith('writing-1'));
    await waitFor(() => {
      if (screen.queryByLabelText('论文标题')) return;
      const expand = screen.queryByRole('button', { name: /展开题名区/ });
      if (expand) fireEvent.click(expand);
      expect(screen.queryByLabelText('论文标题')).toBeTruthy();
    });
    expect(handled).toHaveBeenCalled();
  });

  it('通过文献选择器插入引文簇，随后自动保存到语义稿件', async () => {
    const api = makeApi();
    renderView(api);
    await waitForLoaded();

    fireEvent.click(screen.getByRole('button', { name: '插入引文' }));
    const option = await screen.findByRole('option', { name: /示例文献甲/ });
    fireEvent.click(option);
    expect(option.getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '插入所选引文' }));

    await waitFor(
      () => {
        const save = vi.mocked(api.saveWriting);
        expect(save).toHaveBeenCalled();
        const saved = save.mock.calls[0]?.[1]?.manuscript as ManuscriptFile;
        const inserted = saved.body
          .flatMap((block) => (block.type === 'paragraph' || block.type === 'heading' ? block.content : []))
          .filter((node): node is CitationCluster => node.type === 'citationCluster');
        expect(inserted).toHaveLength(2);
        expect(inserted[1]?.items).toEqual([{ documentId: 'doc-1' }]);
      },
      { timeout: 2500 }
    );
  });

  it('点击正文里的引文占位打开编辑弹窗，可以补充页码定位', async () => {
    const api = makeApi();
    renderView(api);
    await waitForLoaded();
    await waitFor(() => expect(document.querySelector('[data-writing-citation="cluster-existing"]')).toBeTruthy());

    fireEvent.click(document.querySelector('[data-writing-citation="cluster-existing"]')!);
    const dialog = await screen.findByRole('dialog', { name: '编辑引文' });
    expect(dialog).toBeTruthy();
    fireEvent.change(screen.getByLabelText('定位值'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: '保存引文' }));

    await waitFor(() => {
      const save = vi.mocked(api.saveWriting);
      expect(save).toHaveBeenCalled();
      const saved = save.mock.calls[0]?.[1]?.manuscript as ManuscriptFile;
      const paragraph = saved.body.find((block) => block.id === 'p-intro');
      expect(JSON.stringify(paragraph)).toContain('"value":"12"');
      expect(JSON.stringify(paragraph)).toContain('"label":"page"');
      expect(JSON.stringify(paragraph)).not.toContain('[[doc:');
    }, { timeout: 2500 });
  });

  it('移除引文只删除语义引文节点，不手改参考文献表文字', async () => {
    const api = makeApi();
    renderView(api);
    await waitForLoaded();
    await waitFor(() => expect(document.querySelector('[data-writing-citation="cluster-existing"]')).toBeTruthy());

    fireEvent.click(document.querySelector('[data-writing-citation="cluster-existing"]')!);
    await screen.findByRole('dialog', { name: '编辑引文' });
    fireEvent.click(screen.getByRole('button', { name: '移除这条引文' }));
    await waitFor(() => {
      const save = vi.mocked(api.saveWriting);
      expect(save).toHaveBeenCalled();
      const savedText = JSON.stringify(save.mock.calls[0]?.[1]?.manuscript);
      expect(savedText).not.toContain('cluster-existing');
    }, { timeout: 2500 });
  });

  it('修改标题后保存使用新版 saveWriting 并带 baseRevision', async () => {
    const api = makeApi();
    renderView(api);
    const title = await waitForLoaded();
    fireEvent.change(title, { target: { value: '改过的标题' } });
    fireEvent.click(await screen.findByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.saveWriting).toHaveBeenCalled());
    const [id, input] = vi.mocked(api.saveWriting).mock.calls[0]!;
    expect(id).toBe('writing-1');
    expect(input.baseRevision).toBe(1);
    expect(input.manuscript.meta.title).toBe('改过的标题');
  });

  it('从引用样式库加载完整清单而不是硬编码三个选项', async () => {
    const api = makeApi({
      getCitationStyleLibrary: vi.fn().mockResolvedValue({
        styles: [
          style,
          {
            ...style,
            id: 'custom-lab',
            title: '实验室自定义样式',
            edition: 'custom',
            editable: true,
            readonly: false
          }
        ]
      })
    });
    renderView(api);
    await waitForLoaded();
    const select = screen.getByLabelText('引用样式') as HTMLSelectElement;
    await waitFor(() => expect([...select.options].some((option) => option.textContent === '实验室自定义样式 · 自定义')).toBe(true));
    expect([...select.options].map((option) => option.value)).toContain('custom-lab');
  });

  it('旧稿迁移警告展示在写作页，且不阻塞编辑', async () => {
    const doc = manuscript({
      migratedFrom: {
        legacy: 'writings.body/v0',
        legacyUpdatedAt: '2026-12-14T00:00:00.000Z',
        backupFile: 'legacy-backup.md',
        warnings: [{ code: 'image-preserved-as-text', message: '图片未迁移', line: 3 }]
      }
    });
    const api = makeApi({ getWriting: vi.fn().mockResolvedValue({ manuscript: doc, migrated: true }) });
    renderView(api);
    await waitForLoaded();
    expect(screen.getByText(/旧稿已迁移为语义稿件，有 1 条保留说明/)).toBeTruthy();
    expect(screen.getByText(/第 3 行：图片未迁移/)).toBeTruthy();
  });

  it('在正文输入 @ 会打开引文浮窗，且 @ 不留在正文里', async () => {
    const api = makeApi();
    renderView(api);
    await waitForLoaded();
    const editable = document.querySelector('[data-writing-block="p-intro"]') as HTMLElement;
    expect(editable).toBeTruthy();
    editable.focus();
    fireEvent.input(editable, { target: { textContent: '这是正文。@' } });
    expect(await screen.findByRole('dialog', { name: '插入引文' })).toBeTruthy();
    await waitFor(() => {
      const save = vi.mocked(api.saveWriting);
      const saved = save.mock.calls.at(-1)?.[1].manuscript as ManuscriptFile | undefined;
      const paragraph = saved?.body.find((block) => block.id === 'p-intro');
      expect(JSON.stringify(paragraph)).not.toContain('@');
    }, { timeout: 2500 });
  });

  it('选著作时弹出页码浮窗，填页码后插入带 locator 的引文', async () => {
    const bookDoc = {
      id: 'book-1',
      name: '示例著作.pdf',
      pages: 320,
      currentPage: 1,
      created: '2026-12-14T00:00:00.000Z',
      author: '示例作者乙',
      // 著作也要有出版社；缺少出版社时会先弹「完善题录信息」而不是页码浮窗。
      publication: '示例出版社',
      year: '2019',
      sizeBytes: 1024,
      tags: [],
      deleted: false,
      fileState: 'ok'
    } as unknown as DocumentSummary;
    const api = makeApi();
    renderView(api, undefined, [documents[0]!, bookDoc]);
    await waitForLoaded();
    fireEvent.click(screen.getByRole('button', { name: '插入引文' }));
    fireEvent.click(await screen.findByRole('option', { name: /示例著作/ }));
    fireEvent.click(screen.getByRole('button', { name: '插入所选引文' }));
    const dialog = await screen.findByRole('dialog', { name: '填写引用页码' });
    expect(dialog.textContent).toContain('著作引用必须标明本次所引页码');
    // 未填页码时确认按钮不可用（著作必须填写本次引用页码）。
    expect((screen.getByRole('button', { name: '确认插入' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('示例著作 的引用页码'), { target: { value: '45-46' } });
    expect((screen.getByRole('button', { name: '确认插入' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '确认插入' }));
    await waitFor(() => {
      const save = vi.mocked(api.saveWriting);
      const saved = save.mock.calls.at(-1)?.[1].manuscript as ManuscriptFile | undefined;
      expect(JSON.stringify(saved?.body)).toContain('"label":"page"');
      expect(JSON.stringify(saved?.body)).toContain('"value":"45-46"');
    }, { timeout: 2500 });
  });

  it('期刊缺页码时弹出题录完善浮窗，保存调用 updateDocument 后插入', async () => {
    const noPagesDoc = {
      ...documents[0]!,
      id: 'doc-nopages',
      name: '缺页码论文.pdf',
      pageRange: ''
    } as DocumentSummary;
    const api = makeApi({
      // 服务端会返回更新后的文献；这里模拟补完页码后的题录，便于继续插入。
      updateDocument: vi.fn().mockResolvedValue({ ...noPagesDoc, pageRange: '41-52' })
    });
    renderView(api, undefined, [noPagesDoc]);
    await waitForLoaded();
    fireEvent.click(screen.getByRole('button', { name: '插入引文' }));
    fireEvent.click(await screen.findByRole('option', { name: /缺页码论文/ }));
    fireEvent.click(screen.getByRole('button', { name: '插入所选引文' }));
    const dialog = await screen.findByRole('dialog', { name: '完善题录信息' });
    expect(dialog.textContent).toContain('还缺 页码');
    fireEvent.change(screen.getByLabelText('页码范围'), { target: { value: '41-52' } });
    fireEvent.click(screen.getByRole('button', { name: '保存并插入引文' }));
    await waitFor(() => expect(api.updateDocument).toHaveBeenCalled(), { timeout: 2500 });
    expect(vi.mocked(api.updateDocument).mock.calls[0]?.[0]).toBe('doc-nopages');
    await waitFor(() => {
      const save = vi.mocked(api.saveWriting);
      const saved = save.mock.calls.at(-1)?.[1].manuscript as ManuscriptFile | undefined;
      const clusters = (JSON.stringify(saved?.body).match(/"type":"citationCluster"/g) ?? []).length;
      expect(clusters).toBe(2);
    }, { timeout: 2500 });
  });

  it('著作可按析出部分（序言/章节）插入引文：析出作者可不同于书作者，并写入 part 覆盖', async () => {
    const bookDoc = {
      ...documents[0]!,
      id: 'book-analytic',
      name: '示例著作题名.pdf',
      author: '示例作者甲',
      creators: [
        { family: '示例作者甲', role: 'author' },
        { family: '示例译者甲', role: 'translator' },
        { family: '示例译者乙', role: 'translator' }
      ],
      publication: '示例出版社甲',
      publisherPlace: '示例出版地',
      year: '2007',
      pageRange: '',
      sizeBytes: 1024,
      tags: [],
      deleted: false,
      fileState: 'ok',
      docType: 'book'
    } as unknown as DocumentSummary;
    const api = makeApi();
    renderView(api, undefined, [documents[0]!, bookDoc]);
    await waitForLoaded();
    fireEvent.click(screen.getByRole('button', { name: '插入引文' }));
    fireEvent.click(await screen.findByRole('option', { name: /示例著作题名/ }));
    fireEvent.click(screen.getByRole('button', { name: '插入所选引文' }));
    const dialog = await screen.findByRole('dialog', { name: '填写引用页码' });
    // 默认为整本；切换为析出部分后自动带出「序言」与书作者，析出作者可改为其他人。
    fireEvent.change(screen.getByLabelText('示例著作题名 的引用形态'), {
      target: { value: 'part' }
    });
    expect(dialog.textContent).toContain('出版信息覆盖');
    expect((screen.getByLabelText('示例著作题名 的析出题名') as HTMLInputElement).value).toBe('序言');
    expect((screen.getByLabelText('示例著作题名 的析出作者') as HTMLInputElement).value).toBe('示例作者甲');
    expect(dialog.textContent).toContain('示例译者甲');
    expect(dialog.textContent).toContain('示例译者乙');
    fireEvent.change(screen.getByLabelText('示例著作题名 的引用页码'), {
      target: { value: '5' }
    });
    fireEvent.change(screen.getByLabelText('示例著作题名 的析出作者'), {
      target: { value: '张三' }
    });
    fireEvent.change(screen.getByLabelText('示例著作题名 的析出起止页'), {
      target: { value: '1-24' }
    });
    const confirm = screen.getByRole('button', { name: '确认插入' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => {
      const save = vi.mocked(api.saveWriting);
      const saved = save.mock.calls.at(-1)?.[1].manuscript as ManuscriptFile | undefined;
      expect(JSON.stringify(saved?.body)).toContain('"title":"序言"');
      expect(JSON.stringify(saved?.body)).toContain('"family":"张三"');
      expect(JSON.stringify(saved?.body)).toContain('"pageRange":"1-24"');
      expect(JSON.stringify(saved?.body)).toContain('"label":"page"');
      expect(JSON.stringify(saved?.body)).toContain('"value":"5"');
      expect(JSON.stringify(saved?.body)).not.toContain('"part":{"kind":"preface","title":"序言","authors":[{"family":"示例作者甲"');
    }, { timeout: 2500 });
  });

  it('著作缺出版社时先完善题录，补全后才进入引用页码', async () => {
    const book = {
      ...documents[0]!,
      id: 'book-2',
      name: '缺出版社著作.pdf',
      author: '示例作者丙',
      publication: '',
      year: '2018',
      pageRange: ''
    } as DocumentSummary;
    const api = makeApi({
      updateDocument: vi.fn().mockResolvedValue({ ...book, publication: '示例出版社' })
    });
    renderView(api, undefined, [book]);
    await waitForLoaded();
    fireEvent.click(screen.getByRole('button', { name: '插入引文' }));
    fireEvent.click(await screen.findByRole('option', { name: /缺出版社著作/ }));
    fireEvent.click(screen.getByRole('button', { name: '插入所选引文' }));
    const meta = await screen.findByRole('dialog', { name: '完善题录信息' });
    expect(meta.textContent).toContain('还缺 刊名 / 出版社');
    expect((screen.getByRole('button', { name: '保存并插入引文' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('期刊或出版社'), { target: { value: '示例出版社' } });
    expect((screen.getByRole('button', { name: '保存并插入引文' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '保存并插入引文' }));
    expect(await screen.findByRole('dialog', { name: '填写引用页码' })).toBeTruthy();
  });

  it('编辑已有析出引文：可改析出题名/作者/起止页，并保留整本/析出切换', async () => {
    const bookDoc = {
      ...documents[0]!,
      id: 'book-edit-analytic',
      name: '可编辑析出著作.pdf',
      author: '示例作者甲',
      creators: [
        { family: '示例作者甲', role: 'author' },
        { family: '示例译者甲', role: 'translator' }
      ],
      publication: '示例出版社',
      year: '2007',
      pageRange: '',
      sizeBytes: 1024,
      tags: [],
      deleted: false,
      fileState: 'ok',
      docType: 'book'
    } as unknown as DocumentSummary;
    const withPart = manuscript({
      body: [
        { id: 'h-intro', type: 'heading', level: 1, content: [{ type: 'text', text: '引言' }] },
        {
          id: 'p-intro',
          type: 'paragraph',
          content: [
            { type: 'text', text: '正文。' },
            {
              type: 'citationCluster',
              id: 'cluster-analytic',
              items: [
                {
                  documentId: 'book-edit-analytic',
                  locator: { label: 'page', value: '5' },
                  part: {
                    kind: 'preface',
                    title: '序言',
                    authors: [{ family: '张三', role: 'author' }],
                    pageRange: '1-24'
                  }
                }
              ]
            }
          ]
        },
        { id: 'bib-1', type: 'bibliography' }
      ]
    });
    const api = makeApi({
      getWriting: vi.fn().mockResolvedValue({ manuscript: withPart, migrated: false })
    });
    renderView(api, undefined, [documents[0]!, bookDoc]);
    await waitForLoaded();
    await waitFor(() => expect(document.querySelector('[data-writing-citation="cluster-analytic"]')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(document.querySelector('[data-writing-citation="cluster-analytic"]')!);
    const dialog = await screen.findByRole('dialog', { name: '编辑引文' });
    expect((screen.getByLabelText('可编辑析出著作 的引用形态') as HTMLSelectElement).value).toBe('part');
    expect((screen.getByLabelText('可编辑析出著作 的析出题名') as HTMLInputElement).value).toBe('序言');
    expect(dialog.textContent).toContain('示例译者甲');
    fireEvent.change(screen.getByLabelText('可编辑析出著作 的析出题名'), { target: { value: '扩展阅读示例' } });
    fireEvent.change(screen.getByLabelText('可编辑析出著作 的析出作者'), { target: { value: '李四' } });
    fireEvent.change(screen.getByLabelText('可编辑析出著作 的析出起止页'), { target: { value: '1-30' } });
    fireEvent.click(screen.getByRole('button', { name: '保存引文' }));
    await waitFor(() => {
      const save = vi.mocked(api.saveWriting).mock.calls.at(-1);
      const body = JSON.stringify(save?.[1]?.manuscript?.body);
      expect(body).toContain('扩展阅读示例');
      expect(body).toContain('李四');
      expect(body).toContain('"pageRange":"1-30"');
    }, { timeout: 2500 });
  });

  it('常用析出条目：保存到文献后可从下拉再次选用并更新', async () => {
    const bookDoc = {
      ...documents[0]!,
      id: 'book-common-parts',
      name: '可存常用析出著作.pdf',
      author: '示例作者甲',
      creators: [{ family: '示例作者甲', role: 'author' }],
      publication: '示例出版社',
      year: '2007',
      pageRange: '',
      sizeBytes: 1024,
      tags: [],
      deleted: false,
      fileState: 'ok',
      docType: 'book'
    } as unknown as DocumentSummary;
    let stored: Array<{
      id: string;
      documentId: string;
      part: Record<string, unknown>;
      created: string;
      updated: string;
    }> = [];
    const createCitationPart = vi.fn().mockImplementation(async (documentId: string, input: { part: Record<string, unknown> }) => {
      const record = {
        id: 'saved-part-1',
        documentId,
        part: input.part,
        created: '2026-12-17T00:00:00.000Z',
        updated: '2026-12-17T00:00:00.000Z'
      };
      stored = [record];
      return record;
    });
    const updateCitationPart = vi.fn().mockImplementation(async (documentId: string, partId: string, input: { part: Record<string, unknown> }) => {
      const record = {
        id: partId,
        documentId,
        part: input.part,
        created: '2026-12-17T00:00:00.000Z',
        updated: '2026-12-17T01:00:00.000Z'
      };
      stored = [record];
      return record;
    });
    const api = makeApi({
      listCitationParts: vi.fn().mockImplementation(async () => stored),
      createCitationPart,
      updateCitationPart,
      deleteCitationPart: vi.fn()
    });
    renderView(api, undefined, [documents[0]!, bookDoc]);
    await waitForLoaded();
    fireEvent.click(screen.getByRole('button', { name: '插入引文' }));
    fireEvent.click(await screen.findByRole('option', { name: /可存常用析出著作/ }));
    fireEvent.click(screen.getByRole('button', { name: '插入所选引文' }));
    await screen.findByRole('dialog', { name: '填写引用页码' });
    fireEvent.change(screen.getByLabelText('可存常用析出著作 的引用形态'), { target: { value: 'part' } });
    await screen.findByLabelText('可存常用析出著作 的常用析出');
    fireEvent.change(screen.getByLabelText('可存常用析出著作 的引用页码'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('可存常用析出著作 的析出作者'), { target: { value: '张三' } });
    fireEvent.change(screen.getByLabelText('可存常用析出著作 的析出起止页'), { target: { value: '1-24' } });
    fireEvent.click(screen.getByRole('button', { name: '保存为常用析出' }));
    await waitFor(() => expect(createCitationPart).toHaveBeenCalled());
    expect(createCitationPart.mock.calls[0]?.[0]).toBe('book-common-parts');
    expect(createCitationPart.mock.calls[0]?.[1]?.part).toMatchObject({
      title: '序言',
      pageRange: '1-24',
      authors: [{ family: '张三', role: 'author' }]
    });
    // 保存后自动选中该条；改字段可更新同一常用析出。
    fireEvent.change(screen.getByLabelText('可存常用析出著作 的析出起止页'), { target: { value: '1-30' } });
    await screen.findByRole('button', { name: '更新常用析出' });
    fireEvent.click(screen.getByRole('button', { name: '更新常用析出' }));
    await waitFor(() => expect(updateCitationPart).toHaveBeenCalled());
    expect(updateCitationPart.mock.calls[0]?.[1]).toBe('saved-part-1');
    expect(updateCitationPart.mock.calls[0]?.[2]?.part).toMatchObject({ pageRange: '1-30' });
  });

  it('译本缺译者时要求先补译者，补全后题录才算完整', async () => {
    const translated = {
      ...documents[0]!,
      id: 'book-3',
      name: '译著示例.pdf',
      author: '示例作者丁',
      publication: '示例出版社',
      year: '2017',
      pageRange: ''
    } as DocumentSummary;
    (translated as { creators?: unknown }).creators = [
      { family: '示例作者丁', role: 'author' }
    ];
    const api = makeApi();
    renderView(api, undefined, [translated]);
    await waitForLoaded();
    fireEvent.click(screen.getByRole('button', { name: '插入引文' }));
    fireEvent.click(await screen.findByRole('option', { name: /译著示例/ }));
    fireEvent.click(screen.getByRole('button', { name: '插入所选引文' }));
    const meta = await screen.findByRole('dialog', { name: '完善题录信息' });
    expect(meta.textContent).toContain('译者');
    expect((screen.getByRole('button', { name: '保存并插入引文' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('译者'), { target: { value: '译者甲' } });
    expect((screen.getByRole('button', { name: '保存并插入引文' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('选择共用排版模板库里的模板，并可通过预检后导出 DOCX、展示导出路径', async () => {
    const templates = [
      {
        id: 'template-1',
        name: '样例大学学位论文模板',
        editable: true,
        sourceFileName: 'sample.docx',
        importedAt: '2026-12-14T00:00:00.000Z',
        sectionCount: 1,
        coverFieldCount: 0,
        hasPageNumbers: false
      }
    ];
    const api = makeApi({ listTypesetTemplates: vi.fn().mockResolvedValue({ templates }) });
    renderView(api);
    await waitForLoaded();
    const templateSelect = (await screen.findByLabelText('排版模板')) as HTMLSelectElement;
    await waitFor(() => expect([...templateSelect.options].some((option) => option.value === 'template-1')).toBe(true));
    fireEvent.change(templateSelect, { target: { value: 'template-1' } });
    await waitFor(() => {
      const save = vi.mocked(api.saveWriting);
      expect(save).toHaveBeenCalled();
      expect(save.mock.calls[0]?.[1].manuscript.settings.typeset.templateId).toBe('template-1');
    }, { timeout: 2500 });

    fireEvent.click(screen.getByRole('button', { name: '导出 DOCX' }));
    await waitFor(() => expect(api.preflightWriting).toHaveBeenCalled(), { timeout: 2500 });
    await waitFor(() => expect(api.exportWriting).toHaveBeenCalled(), { timeout: 2500 });
    expect(await screen.findByText('已导出 DOCX')).toBeTruthy();
    expect(screen.getByText('E:/data/exports/测试稿件.docx')).toBeTruthy();
    expect(screen.getByText('导出前检查通过')).toBeTruthy();
  });

  it('导出前检查有阻断项时不调用导出，直接显示清单', async () => {
    const api = makeApi({
      preflightWriting: vi.fn().mockResolvedValue({
        ok: false,
        issues: [{ code: 'export.table-unsupported', severity: 'blocking', message: '当前导出暂不支持表格块。' }],
        templateId: null,
        styleId: 'gbt7714-2025-numeric'
      })
    });
    renderView(api);
    await waitForLoaded();
    fireEvent.click(screen.getByRole('button', { name: '导出 DOCX' }));
    expect(await screen.findByText(/导出前检查发现问题/)).toBeTruthy();
    expect(screen.getByText(/当前导出暂不支持表格块/)).toBeTruthy();
    expect(api.exportWriting).not.toHaveBeenCalled();
  });

  it('打开写作先显示稿件列表；点开稿件进入写作界面，点返回回到列表', async () => {
    const api = makeApi();
    renderView(api);
    expect(await screen.findByRole('region', { name: '稿件列表' })).toBeTruthy();
    expect(screen.queryByLabelText('论文标题')).toBeNull();
    fireEvent.doubleClick(await screen.findByRole('button', { name: '打开稿件：测试稿件' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '← 稿件列表' })).toBeTruthy());
    expect(vi.mocked(api.getWriting)).toHaveBeenCalledWith('writing-1');
    fireEvent.click(screen.getByRole('button', { name: '← 稿件列表' }));
    expect(await screen.findByRole('region', { name: '稿件列表' })).toBeTruthy();
  });

  it('AI 助手浮窗可以拖动位置和缩放尺寸', async () => {
    renderView(makeApi(), {});
    await waitForLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'AI 助手' }));
    const dock = document.querySelector('.kr-writing__assistant-dock') as HTMLElement;
    const header = document.querySelector('.kr-writing__assistant-dock-head') as HTMLElement;
    expect(dock).toBeTruthy();
    const leftBefore = parseFloat(dock.style.left);
    const widthBefore = parseFloat(dock.style.width);
    fireEvent.pointerDown(header, { button: 0, clientX: 200, clientY: 120, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 140, clientY: 150, pointerId: 1 });
    fireEvent.pointerUp(window, { pointerId: 1 });
    await waitFor(() => expect(parseFloat(dock.style.left)).not.toBe(leftBefore));
    const handle = screen.getByRole('separator', { name: '调整 AI 助手窗口大小' });
    fireEvent.pointerDown(handle, { button: 0, clientX: 500, clientY: 500, pointerId: 2 });
    fireEvent.pointerMove(window, { clientX: 540, clientY: 520, pointerId: 2 });
    fireEvent.pointerUp(window, { pointerId: 2 });
    await waitFor(() => expect(parseFloat(dock.style.width)).toBeGreaterThan(widthBefore));
  });

  it('复用完整 QaChatPanel Agent，传入当前稿件上下文和知识库提纲预设，并停靠在右侧', async () => {
    const api = makeApi();
    renderView(api, {});
    await waitForLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'AI 助手' }));
    const qa = await screen.findByTestId('agent-qa');
    expect(qa.getAttribute('data-scope')).toBe('workspace');
    await waitFor(() => expect(screen.getByTestId('agent-context').textContent).toContain('测试稿件'));
    expect(screen.getByTestId('agent-context').textContent).toContain('引言');
    expect(screen.getByTestId('agent-presets').textContent).toContain('参考知识库');
    expect(screen.getByTestId('agent-presets').textContent).toContain('拟定提纲');
    expect(screen.getByTestId('agent-ai-target').textContent).toBe('writing-1');
    expect(screen.getByRole('button', { name: '收起 AI 助手' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '收起 AI 助手' }));
    expect(screen.queryByTestId('agent-qa')).toBeNull();
    expect(screen.getByRole('button', { name: 'AI 助手' })).toBeTruthy();
  });

  it('完整 Agent 的 Markdown 提纲回答可由作者点击插入为标题块，并记入本稿 AI 账本', async () => {
    const api = makeApi({
      appendWritingAiEvent: vi.fn().mockResolvedValue({
        event: { id: 'event-1', seq: 1 },
        ledger: { schemaVersion: 1, manuscriptId: 'writing-1', nextSeq: 2, events: [{ id: 'event-1', seq: 1, status: 'active' }] },
        statement: null
      })
    });
    renderView(api, {});
    await waitForLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'AI 助手' }));
    fireEvent.click(await screen.findByRole('button', { name: '模拟 Agent 提纲' }));
    await waitFor(() => expect(api.appendWritingAiEvent).toHaveBeenCalled(), { timeout: 2500 });
    expect(vi.mocked(api.appendWritingAiEvent).mock.calls[0]?.[1]).toMatchObject({
      stage: 'outline',
      facts: { headingCount: 3 }
    });
    await waitFor(() => {
      const save = vi.mocked(api.saveWriting);
      expect(save).toHaveBeenCalled();
      const saved = save.mock.calls[0]?.[1].manuscript as ManuscriptFile;
      const headings = saved.body.filter((block) => block.type === 'heading') as Array<Extract<ManuscriptFile['body'][number], { type: 'heading' }>>;
      expect(headings.some((block) => block.content[0]?.type === 'text' && block.content[0].text === '第一章 绪论' && block.level === 2)).toBe(true);
      expect(headings.some((block) => block.content[0]?.type === 'text' && block.content[0].text === '研究背景' && block.level === 3)).toBe(true);
      expect(JSON.stringify(saved.body)).not.toContain('参考知识库');
    }, { timeout: 2500 });
  });

  it('格式工具栏可以把正文段落设为标题级别', async () => {
    const api = makeApi();
    renderView(api);
    await waitForLoaded();
    const select = (await screen.findByLabelText('段落样式')) as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(false));
    fireEvent.change(select, { target: { value: 'heading2' } });
    await waitFor(() => {
      const save = vi.mocked(api.saveWriting);
      expect(save).toHaveBeenCalled();
      const saved = save.mock.calls[0]?.[1].manuscript as ManuscriptFile;
      const intro = saved.body.find((block) => block.id === 'p-intro');
      expect(intro).toMatchObject({ type: 'heading', level: 2 });
      expect(JSON.stringify(intro)).toContain('这是正文。');
    }, { timeout: 2500 });
  });
  it('题名区按标题/副标题/作者/单位/摘要/关键词排列，可折叠，并支持逐个添加作者与单位', async () => {
    const api = makeApi();
    renderView(api);
    await waitForLoaded();
    const front = document.querySelector('.kr-writing__frontmatter--paper');
    expect(front).toBeTruthy();
    const text = front?.textContent ?? '';
    expect(text.indexOf('副标题')).toBeLessThan(text.indexOf('作者'));
    expect(text.indexOf('作者')).toBeLessThan(text.indexOf('单位'));
    expect(text.indexOf('单位')).toBeLessThan(text.indexOf('摘要'));
    expect(text.indexOf('摘要')).toBeLessThan(text.indexOf('关键词'));

    fireEvent.click(screen.getByRole('button', { name: /收起题名区/ }));
    expect(screen.queryByLabelText('论文标题')).toBeNull();
    expect(screen.getByRole('button', { name: /展开题名区/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /展开题名区/ }));
    expect(await screen.findByLabelText('论文标题')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '＋ 添加作者' }));
    fireEvent.change(screen.getByLabelText('作者 1'), { target: { value: '张三' } });
    fireEvent.click(screen.getByRole('button', { name: '＋ 添加单位' }));
    fireEvent.change(screen.getByLabelText('单位 1'), { target: { value: '示例大学' } });
    await waitFor(() => {
      const save = vi.mocked(api.saveWriting);
      expect(save).toHaveBeenCalled();
      const saved = save.mock.calls.at(-1)![1].manuscript as ManuscriptFile;
      expect(saved.meta.authors[0]?.name).toBe('张三');
      expect(saved.meta.affiliations[0]?.name).toBe('示例大学');
    }, { timeout: 2500 });
  });

  it('AI 使用声明另存为独立文档，不插入或改动稿件', async () => {
    const api = makeApi();
    renderView(api);
    await waitForLoaded();
    fireEvent.click(await screen.findByRole('button', { name: 'AI 使用声明' }));
    const dialog = await screen.findByRole('dialog', { name: 'AI 使用声明' });
    expect(dialog.textContent).toContain('不会插入论文正文');
    expect(dialog.textContent).toContain('以上 AI 输出仅作为辅助建议');
    fireEvent.click(screen.getByRole('button', { name: '保存为独立文档' }));
    await waitFor(() => expect(api.exportWritingAiStatement).toHaveBeenCalled());
    expect(await screen.findByText('已生成独立的 AI 使用声明文档')).toBeTruthy();
    expect(screen.getByText('E:/data/exports/测试稿件-AI使用声明-2026-12-14.docx')).toBeTruthy();
    expect(api.saveWriting).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(api.saveWriting).mock.calls)).not.toContain('AI 使用声明');
  });

  it('表格工具：点击单元格后可改样式、增加行并保存结构化表格', async () => {
    const doc = manuscript({
      body: [
        { id: 'before', type: 'paragraph', content: [{ type: 'text', text: '表前文字' }] },
        {
          id: 'table-1',
          type: 'table',
          headerRows: 1,
          rows: [
            { id: 'r1', cells: [{ id: 'c11', content: [] }, { id: 'c12', content: [] }] },
            { id: 'r2', cells: [{ id: 'c21', content: [] }, { id: 'c22', content: [] }] }
          ]
        },
        { id: 'bib-1', type: 'bibliography' }
      ]
    });
    const api = makeApi({ getWriting: vi.fn().mockResolvedValue({ manuscript: doc, migrated: false }) });
    renderView(api);
    await waitForLoaded();
    const cell = document.querySelector('[data-writing-block="c11"]');
    expect(cell).toBeTruthy();
    fireEvent.mouseDown(cell!);
    fireEvent.click(await screen.findByRole('button', { name: '下方插入行' }));
    await waitFor(() => {
      const save = vi.mocked(api.saveWriting);
      const saved = save.mock.calls.at(-1)?.[1].manuscript as ManuscriptFile | undefined;
      const table = saved?.body.find((block) => block.id === 'table-1');
      expect(table?.type === 'table' && table.rows.length).toBe(3);
    }, { timeout: 2500 });
    fireEvent.change(screen.getByLabelText('表格样式'), { target: { value: 'three-line' } });
    await waitFor(() => {
      const save = vi.mocked(api.saveWriting);
      const saved = save.mock.calls.at(-1)?.[1].manuscript as ManuscriptFile | undefined;
      const table = saved?.body.find((block) => block.id === 'table-1');
      expect(table).toMatchObject({ type: 'table', tableStyle: 'three-line' });
    }, { timeout: 2500 });
    // 整表删除不靠工具栏按钮：点块手柄后再按 Backspace。
    const tableHandle = screen.getByRole('button', { name: '选择表格' });
    fireEvent.click(tableHandle);
    fireEvent.keyDown(tableHandle, { key: 'Backspace' });
    await waitFor(() => {
      const save = vi.mocked(api.saveWriting);
      const saved = save.mock.calls.at(-1)?.[1].manuscript as ManuscriptFile | undefined;
      expect(saved?.body.some((block) => block.id === 'table-1')).toBe(false);
    }, { timeout: 2500 });
  });

  it('注释不区分脚注 / 尾注：可插入、编辑、显示上标编号，删除会同步移除正文引用', async () => {
    const api = makeApi();
    renderView(api);
    await waitForLoaded();
    fireEvent.click(screen.getByRole('button', { name: '插入注释' }));
    const noteBox = (await screen.findByLabelText('注释 1 内容')) as HTMLTextAreaElement;
    fireEvent.change(noteBox, { target: { value: '这是一条注释。' } });
    await waitFor(() => expect(document.querySelector('.kr-paper__note-ref')?.textContent).toBe('1'));
    await waitFor(() => {
      const save = vi.mocked(api.saveWriting);
      const saved = save.mock.calls.at(-1)?.[1].manuscript as ManuscriptFile | undefined;
      const notes = Object.values(saved?.notes ?? {});
      expect(notes).toHaveLength(1);
      expect(notes[0]).toMatchObject({ kind: 'note' });
      expect(JSON.stringify(notes[0])).toContain('这是一条注释。');
      expect(JSON.stringify(saved?.body)).toContain('"type":"noteRef"');
    }, { timeout: 2500 });

    fireEvent.click(screen.getByRole('button', { name: '插入注释' }));
    expect(await screen.findByLabelText('注释 2 内容')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '插入脚注' })).toBeNull();
    expect(screen.queryByRole('button', { name: '插入尾注' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '删除注释 1' }));
    await waitFor(() => {
      const save = vi.mocked(api.saveWriting);
      const saved = save.mock.calls.at(-1)?.[1].manuscript as ManuscriptFile | undefined;
      expect(Object.values(saved?.notes ?? {})).toHaveLength(1);
      expect(Object.values(saved?.notes ?? {}).every((note) => note.kind === 'note')).toBe(true);
      const noteRefs = (JSON.stringify(saved?.body).match(/"type":"noteRef"/g) ?? []).length;
      expect(noteRefs).toBe(1);
    }, { timeout: 2500 });
  });

  it('列表可切换序号样式；选中列表句柄后按 Backspace 删除整个列表', async () => {
    const doc = manuscript({
      body: [
        { id: 'p-lead', type: 'paragraph', content: [{ type: 'text', text: '列表前的正文' }] },
        {
          id: 'list-main',
          type: 'list',
          ordered: true,
          items: [
            { id: 'li-1', content: [{ type: 'text', text: '第一条' }] },
            { id: 'li-2', content: [{ type: 'text', text: '第二条' }] }
          ]
        },
        { id: 'bib-1', type: 'bibliography' }
      ]
    });
    const api = makeApi({ getWriting: vi.fn().mockResolvedValue({ manuscript: doc, migrated: false }) });
    renderView(api);
    await waitForLoaded();
    const firstItem = document.querySelector('[data-writing-block="list:list-main:li-1"]');
    expect(firstItem).toBeTruthy();
    fireEvent.mouseDown(firstItem!);
    const listStyle = (await screen.findByLabelText('列表样式')) as HTMLSelectElement;
    fireEvent.change(listStyle, { target: { value: 'lower-roman' } });
    await waitFor(() => {
      const save = vi.mocked(api.saveWriting);
      const saved = save.mock.calls.at(-1)?.[1].manuscript as ManuscriptFile | undefined;
      const list = saved?.body.find((block) => block.id === 'list-main');
      expect(list).toMatchObject({ type: 'list', ordered: true, listStyle: 'lower-roman' });
    }, { timeout: 2500 });
    const listHandle = screen.getByRole('button', { name: '选择列表' });
    fireEvent.click(listHandle);
    fireEvent.keyDown(listHandle, { key: 'Backspace' });
    await waitFor(() => {
      const save = vi.mocked(api.saveWriting);
      const saved = save.mock.calls.at(-1)?.[1].manuscript as ManuscriptFile | undefined;
      expect(saved?.body.some((block) => block.id === 'list-main')).toBe(false);
    }, { timeout: 2500 });
  });

  it('工具栏按钮与 Ctrl+F / Ctrl+H 打开查找条，Esc 关闭', async () => {
    const api = makeApi();
    renderView(api);
    await waitForLoaded();

    fireEvent.click(screen.getByRole('button', { name: '查找替换' }));
    expect(await screen.findByLabelText('查找内容')).toBeTruthy();
    expect(screen.queryByLabelText('替换为')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '关闭查找条' }));
    expect(screen.queryByLabelText('查找内容')).toBeNull();

    fireEvent.keyDown(window, { key: 'f', ctrlKey: true });
    expect(await screen.findByLabelText('查找内容')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByLabelText('查找内容')).toBeNull();

    fireEvent.keyDown(window, { key: 'h', ctrlKey: true });
    expect(await screen.findByLabelText('替换为')).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText('替换为'), { key: 'Escape' });
    expect(screen.queryByLabelText('替换为')).toBeNull();
  });

  it('输入查询后显示命中计数，下一个 / 上一个切换当前命中', async () => {
    const doc = manuscript({
      body: [
        { id: 'h-intro', type: 'heading', level: 1, content: [{ type: 'text', text: '引言' }] },
        { id: 'p-word', type: 'paragraph', content: [{ type: 'text', text: '正文与正文之间的距离。' }] },
        { id: 'bib-1', type: 'bibliography' }
      ]
    });
    const api = makeApi({ getWriting: vi.fn().mockResolvedValue({ manuscript: doc, migrated: false }) });
    renderView(api);
    await waitForLoaded();
    fireEvent.click(screen.getByRole('button', { name: '查找替换' }));
    const input = screen.getByLabelText('查找内容');

    fireEvent.change(input, { target: { value: '正文' } });
    expect(await screen.findByText('第 1 / 共 2 个')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '下一个' }));
    expect(await screen.findByText('第 2 / 共 2 个')).toBeTruthy();
    // 命中会被真正选中（happy-dom 也实现了 Selection），而不是只更新计数。
    expect(window.getSelection()?.toString()).toBe('正文');
    fireEvent.click(screen.getByRole('button', { name: '上一个' }));
    expect(await screen.findByText('第 1 / 共 2 个')).toBeTruthy();

    fireEvent.change(input, { target: { value: '不存在的词' } });
    expect(await screen.findByText('无结果')).toBeTruthy();
    expect((screen.getByRole('button', { name: '下一个' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('全部替换会修改语义稿件正文，并保留引文节点', async () => {
    const api = makeApi();
    renderView(api);
    await waitForLoaded();
    fireEvent.click(screen.getByRole('button', { name: '查找替换' }));
    fireEvent.change(screen.getByLabelText('查找内容'), { target: { value: '正文' } });
    fireEvent.keyDown(window, { key: 'h', ctrlKey: true });
    fireEvent.change(await screen.findByLabelText('替换为'), { target: { value: '内容' } });
    fireEvent.click(screen.getByRole('button', { name: '全部替换' }));

    expect(await screen.findByText('已替换 1 处')).toBeTruthy();
    await waitFor(() => {
      const save = vi.mocked(api.saveWriting);
      expect(save).toHaveBeenCalled();
      const saved = save.mock.calls.at(-1)?.[1].manuscript as ManuscriptFile | undefined;
      const paragraph = saved?.body.find((block) => block.id === 'p-intro');
      expect(JSON.stringify(paragraph)).toContain('这是内容。');
      expect(JSON.stringify(paragraph)).not.toContain('这是正文。');
      expect(JSON.stringify(paragraph)).toContain('"type":"citationCluster"');
    }, { timeout: 2500 });
  });
});
