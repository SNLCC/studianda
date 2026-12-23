// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApiClient } from '@studianda/api-client';
import type {
  DocumentSummary,
  ManuscriptEnvelope,
  ManuscriptFile,
  ManuscriptRenderResult,
  ManuscriptSummary,
  SaveManuscriptInput,
  TypesetTemplateDetail,
  TypesetTemplateSummary
} from '@studianda/shared';
import { WritingView } from '../src/WritingView.js';

vi.mock('../src/QaChatPanel.js', () => ({
  QaChatPanel: () => <div data-testid="agent-qa" />
}));

afterEach(() => {
  cleanup();
  try {
    localStorage.clear();
  } catch {
    // happy-dom 默认提供 localStorage；不可用时忽略。
  }
});

const style = {
  id: 'gbt7714-2025-numeric',
  title: 'GB/T 7714—2025（顺序编码制）',
  citationFormat: 'numeric' as const,
  noteStyle: false,
  defaultLocale: 'zh-CN',
  source: 'builtin',
  readonly: true,
  editable: false,
  edition: 'builtin' as const
};

const document: DocumentSummary = {
  id: 'doc-1',
  name: '示例文献.pdf',
  pages: 12,
  currentPage: 1,
  created: '2026-12-08T00:00:00.000Z',
  author: '示例作者',
  publication: '示例学刊',
  year: '2024',
  pageRange: '41-52',
  sizeBytes: 1024,
  tags: [],
  deleted: false,
  fileState: 'ok'
} as unknown as DocumentSummary;

function manuscript(overrides: Partial<ManuscriptFile> = {}): ManuscriptFile {
  return {
    schemaVersion: 1,
    id: 'writing-1',
    revision: 1,
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    meta: {
      title: '页签测试稿',
      language: 'zh-CN',
      authors: [],
      affiliations: [],
      abstracts: [],
      keywords: []
    },
    settings: {
      citation: { styleId: 'gbt7714-2025-numeric', locale: 'auto', useJournalAbbreviations: false },
      typeset: { templateId: 'template-1' }
    },
    body: [
      { id: 'h-intro', type: 'heading', level: 1, content: [{ type: 'text', text: '引言' }] },
      { id: 'p-body', type: 'paragraph', content: [{ type: 'text', text: '这是正文。' }] },
      {
        id: 'table-1',
        type: 'table',
        headerRows: 1,
        tableStyle: 'three-line',
        rows: [
          { id: 'r1', cells: [{ id: 'c11', content: [] }, { id: 'c12', content: [] }] },
          { id: 'r2', cells: [{ id: 'c21', content: [] }, { id: 'c22', content: [] }] }
        ]
      },
      {
        id: 'list-1',
        type: 'list',
        ordered: true,
        listStyle: 'decimal',
        items: [{ id: 'li-1', content: [{ type: 'text', text: '第一条' }] }]
      },
      {
        id: 'quote-1',
        type: 'quote',
        blocks: [{ id: 'q-p', type: 'paragraph', content: [{ type: 'text', text: '引用的话' }] }]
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
  title: '页签测试稿',
  styleId: 'gbt7714-2025-numeric',
  templateId: 'template-1',
  revision: 1,
  created: '2026-12-14T00:00:00.000Z',
  updated: '2026-12-14T00:00:00.000Z',
  migrated: true
};

const templateSummary: TypesetTemplateSummary = {
  id: 'template-1',
  name: '样例大学学位论文模板',
  editable: true,
  sourceFileName: 'sample.docx',
  importedAt: '2026-12-14T00:00:00.000Z',
  sectionCount: 1,
  coverFieldCount: 0,
  hasPageNumbers: true
};

/** 只填面板会读取的字段（页码/页边距、正文与标题样式）。 */
const templateDetail = {
  schemaVersion: 1,
  id: 'template-1',
  name: '样例大学学位论文模板',
  editable: true,
  source: { fileName: 'sample.docx', sha256: 'digest', size: 1024, importedAt: '2026-12-14T00:00:00.000Z' },
  license: { kind: 'unknown' },
  notes: '',
  apply: {
    pageSetup: true,
    styles: { body: true, headingLevels: [1, 2, 3], caption: true, bibliography: true },
    headers: { odd: false, even: false, first: false },
    footers: { odd: false, even: false, first: false },
    pageNumbers: true,
    cover: false,
    bibliographyFormat: false
  },
  sections: [
    {
      index: 0,
      pageSetup: {
        widthTw: 11906,
        heightTw: 16838,
        topMarginTw: 1440,
        bottomMarginTw: 1440,
        leftMarginTw: 1701,
        rightMarginTw: 1701,
        gutterTw: 0
      },
      header: {},
      footer: {}
    }
  ],
  cover: { sections: [], placeholders: [], fields: [] },
  capabilities: {
    pageSetup: true,
    body: true,
    headingLevels: [1, 2, 3],
    caption: true,
    bibliography: true,
    headersOdd: false,
    headersEven: false,
    headersFirst: false,
    footersOdd: false,
    footersEven: false,
    footersFirst: false,
    pageNumbers: true,
    cover: false,
    bibliographyFormat: false
  },
  bodyPlaceholder: { found: false, sectionIndex: null },
  headingStyles: ['标题 1', '标题 2', '标题 3'],
  styles: [
    // 只用开源字体名（思源宋体/思源黑体、Liberation），不写商业字体名。
    { name: '正文', type: 'paragraph', eastAsiaFont: '思源宋体', latinFont: 'Liberation Serif', sizePt: 12 },
    { name: '标题 1', type: 'paragraph', eastAsiaFont: '思源黑体', latinFont: 'Liberation Sans', sizePt: 16 },
    { name: '标题 2', type: 'paragraph', eastAsiaFont: '思源黑体', latinFont: 'Liberation Sans', sizePt: 14 }
  ]
} as unknown as TypesetTemplateDetail;

function renderResult(): ManuscriptRenderResult {
  return {
    outline: [{ blockId: 'h-intro', level: 1, text: '引言' }],
    clusters: [],
    bibliography: [],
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
    saveWriting: vi.fn().mockImplementation((_id: string, input: SaveManuscriptInput) =>
      Promise.resolve({ ...input.manuscript, revision: input.baseRevision + 1, updatedAt: '2026-12-14T01:00:00.000Z' })
    ),
    deleteWriting: vi.fn().mockResolvedValue({ deleted: true }),
    createWriting: vi.fn().mockResolvedValue(doc),
    renderWriting: vi.fn().mockResolvedValue(renderResult()),
    getCitationStyleLibrary: vi.fn().mockResolvedValue({ styles: [style] }),
    listTypesetTemplates: vi.fn().mockResolvedValue({ templates: [templateSummary] }),
    getTypesetTemplate: vi.fn().mockResolvedValue(templateDetail),
    preflightWriting: vi.fn().mockResolvedValue({
      ok: true,
      issues: [],
      templateId: 'template-1',
      styleId: 'gbt7714-2025-numeric'
    }),
    exportWriting: vi.fn().mockResolvedValue({
      outputPath: 'E:/data/exports/页签测试稿.docx',
      byteLength: 4096,
      templateId: 'template-1',
      styleId: 'gbt7714-2025-numeric',
      styleName: 'GB/T 7714—2025（顺序编码制）',
      citationCount: 0,
      bibliographyCount: 0,
      warnings: []
    }),
    ...overrides
  } as unknown as ApiClient;
}

function renderView(api: ApiClient) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <WritingView api={api} documents={[document]} />
    </QueryClientProvider>
  );
}

async function openEditor(api: ApiClient): Promise<void> {
  renderView(api);
  fireEvent.doubleClick(await screen.findByRole('button', { name: '打开稿件：页签测试稿' }));
  await screen.findByRole('tablist', { name: '写作工具页签' });
  await screen.findByLabelText('段落样式');
}

describe('WritingView 的 Word 式页签', () => {
  it('页签条为开始/插入/排版/审阅（引用并入插入、视图并入审阅），切换后 aria-selected 与 tabpanel 状态正确', async () => {
    await openEditor(makeApi());

    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['开始', '插入', '排版', '审阅']);
    expect(screen.getByRole('tab', { name: '开始' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: '插入' }).getAttribute('aria-selected')).toBe('false');
    expect(window.document.getElementById('kr-writing-ribbon-panel-home')?.getAttribute('data-active')).toBe('true');
    expect(window.document.getElementById('kr-writing-ribbon-panel-insert')?.getAttribute('data-active')).toBe('false');

    fireEvent.click(screen.getByRole('tab', { name: '插入' }));
    expect(screen.getByRole('tab', { name: '插入' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: '开始' }).getAttribute('aria-selected')).toBe('false');
    expect(window.document.getElementById('kr-writing-ribbon-panel-insert')?.getAttribute('data-active')).toBe('true');
    // 搬进页签的现有控件仍在（仅重新分组，功能与 aria-label 不变）。
    expect(screen.getByRole('button', { name: '插入引文' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '插入表格' })).toBeTruthy();
    // 原「引用」页签的引用样式与更新参考文献表并入插入页签。
    expect(screen.getByLabelText('引用样式')).toBeTruthy();
    expect(screen.getByRole('button', { name: '更新参考文献表' })).toBeTruthy();
    const insertPanel = window.document.getElementById('kr-writing-ribbon-panel-insert')!;
    const credit = within(insertPanel).getByRole('note', { name: 'citeproc-js 署名' });
    expect(credit.textContent).toContain('(c) Frank Bennett');
    expect(credit.textContent).toContain('citeproc-js implements the Citation Style Language');
    expect(credit.textContent).toContain('https://citationstyles.org/');
    expect(screen.getByRole('button', { name: '插入分节符' })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: '审阅' }));
    expect(screen.getByRole('button', { name: 'AI 助手' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'AI 使用声明' })).toBeTruthy();
    // 原「视图」页签的两个显示开关也在这里（不再单独一页）。
    expect(screen.getByLabelText('显示题名区')).toBeTruthy();
    expect(screen.getByLabelText('显示 AI 助手浮窗')).toBeTruthy();
  });

  it('页签支持左右方向键与 Home / End 切换，焦点跟随页签', async () => {
    await openEditor(makeApi());

    const start = screen.getByRole('tab', { name: '开始' });
    fireEvent.keyDown(start, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: '插入' }).getAttribute('aria-selected')).toBe('true');
    expect(window.document.activeElement).toBe(screen.getByRole('tab', { name: '插入' }));

    fireEvent.keyDown(screen.getByRole('tab', { name: '插入' }), { key: 'ArrowLeft' });
    expect(screen.getByRole('tab', { name: '开始' }).getAttribute('aria-selected')).toBe('true');

    fireEvent.keyDown(screen.getByRole('tab', { name: '开始' }), { key: 'End' });
    expect(screen.getByRole('tab', { name: '审阅' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(screen.getByRole('tab', { name: '审阅' }), { key: 'Home' });
    expect(screen.getByRole('tab', { name: '开始' }).getAttribute('aria-selected')).toBe('true');
  });

  it('功能区可收起/展开并记住状态；「排版 → 页面设置」打开 Word 式五页签对话框', async () => {
    await openEditor(makeApi());
    const ribbon = window.document.querySelector('.kr-writing__ribbon');
    expect(ribbon?.classList.contains('is-collapsed')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '收起功能区' }));
    expect(ribbon?.classList.contains('is-collapsed')).toBe(true);
    expect(window.localStorage.getItem('studianda.writing.ribbon.collapsed.v1')).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: '展开功能区' }));
    expect(ribbon?.classList.contains('is-collapsed')).toBe(false);

    fireEvent.click(screen.getByRole('tab', { name: '排版' }));
    const layoutPanel = window.document.getElementById('kr-writing-ribbon-panel-layout');
    if (!layoutPanel) throw new Error('缺少排版页签面板');
    fireEvent.click(within(layoutPanel).getByRole('button', { name: '页面设置' }));
    const dialog = await screen.findByRole('dialog', { name: '页面设置' });
    for (const tab of ['页边距', '纸张', '版式', '页眉页脚', '分节']) {
      expect(dialog.textContent).toContain(tab);
    }
    // 默认页边距是 Word 默认值（上下 2.54cm / 左右 3.17cm）。
    expect((screen.getByLabelText('上') as HTMLInputElement).value).toBe('2.54');
    expect((screen.getByLabelText('左') as HTMLInputElement).value).toBe('3.17');
  });

  it('模板与手动设置面板展示模板规定与手动覆盖，可「以模板为准」清除手动样式', async () => {
    const api = makeApi();
    await openEditor(api);

    fireEvent.click(screen.getByRole('tab', { name: '排版' }));
    fireEvent.click(screen.getByRole('button', { name: '模板与手动设置' }));
    const panel = await screen.findByRole('region', { name: '模板与手动设置' });
    expect(panel.textContent).toContain('样例大学学位论文模板');

    // 模板规定：manifest 能读到的字段（正文字体/字号/页边距/纸张）。
    await waitFor(() => expect(panel.textContent).toContain('思源宋体'));
    expect(panel.textContent).toContain('12 pt');
    expect(panel.textContent).toContain('页边距');
    expect(panel.textContent).toContain('纸张');
    // 拿不到的字段如实注明。
    expect(panel.textContent).toContain('行距');
    expect(panel.textContent).toContain('栏数');

    // 手动覆盖：标题级别 / 列表样式 / 表格样式 / 引用块。
    const tableConflict = screen.getByTestId('format-conflict-table-style');
    expect(tableConflict.textContent).toContain('三线表');
    expect(tableConflict.getAttribute('data-decision')).toBe('unset');
    expect(screen.getByTestId('format-conflict-heading-level').textContent).toContain('1 级');
    expect(screen.getByTestId('format-conflict-list-style').textContent).toContain('数字');

    fireEvent.click(screen.getByRole('button', { name: '以模板为准：表格样式' }));
    await waitFor(() =>
      expect(screen.getByTestId('format-conflict-table-style').getAttribute('data-decision')).toBe('template')
    );
    // 「以模板为准」会清掉稿件里的手动表格样式（导出交给模板 / 默认）。
    await waitFor(
      () => {
        const save = vi.mocked(api.saveWriting);
        expect(save).toHaveBeenCalled();
        const saved = save.mock.calls.at(-1)?.[1].manuscript as ManuscriptFile | undefined;
        const table = saved?.body.find((block) => block.id === 'table-1');
        expect(table && 'tableStyle' in table).toBe(false);
      },
      { timeout: 2500 }
    );
    // 选择按稿件存 localStorage（不写稿件 meta）。
    expect(localStorage.getItem('studianda.writing.formatDecisions.v1:writing-1')).toContain(
      '"table-style":"template"'
    );

    fireEvent.click(screen.getByRole('button', { name: '保留手动设置：标题级别' }));
    await waitFor(() =>
      expect(screen.getByTestId('format-conflict-heading-level').getAttribute('data-decision')).toBe('manual')
    );
    // 标题级别是结构属性：保留手动时不会改大纲层级。
    expect(screen.getByTestId('format-conflict-heading-level').textContent).toContain('1 级');
  });

  it('导出前存在保留手动设置时给非阻断提示，但仍然继续导出', async () => {
    const api = makeApi();
    await openEditor(api);

    fireEvent.click(screen.getByRole('tab', { name: '排版' }));
    fireEvent.click(screen.getByRole('button', { name: '模板与手动设置' }));
    fireEvent.click(await screen.findByRole('button', { name: '保留手动设置：表格样式' }));
    fireEvent.click(screen.getByRole('button', { name: '导出 DOCX' }));

    await waitFor(() => expect(api.exportWriting).toHaveBeenCalled(), { timeout: 2500 });
    expect(await screen.findByText(/模板中的对应规定会被部分覆盖/)).toBeTruthy();
    expect(await screen.findByText('已导出 DOCX')).toBeTruthy();
  });
});

describe('WritingView 的 Word 化能力（v0.1.53）', () => {
  const savedManuscript = (api: ApiClient): ManuscriptFile | undefined =>
    vi.mocked(api.saveWriting).mock.calls.at(-1)?.[1].manuscript as ManuscriptFile | undefined;

  it('撤销 / 重做覆盖结构编辑：插入分页符后可撤销、可重做', async () => {
    const api = makeApi();
    await openEditor(api);

    fireEvent.click(screen.getByRole('tab', { name: '插入' }));
    fireEvent.click(screen.getByRole('button', { name: '插入分页符' }));
    await waitFor(() =>
      expect(window.document.querySelectorAll('.kr-paper__pagebreak').length).toBe(1)
    );

    fireEvent.click(screen.getByRole('tab', { name: '开始' }));
    fireEvent.click(screen.getByRole('button', { name: '撤销' }));
    await waitFor(() =>
      expect(window.document.querySelectorAll('.kr-paper__pagebreak').length).toBe(0)
    );

    fireEvent.click(screen.getByRole('button', { name: '重做' }));
    await waitFor(() =>
      expect(window.document.querySelectorAll('.kr-paper__pagebreak').length).toBe(1)
    );
  });

  it('分节符可在稿纸上改类型（偶数页 / 奇数页）并删除', async () => {
    const api = makeApi();
    await openEditor(api);

    const paragraph = window.document.querySelector(
      '[data-block-id="p-body"] .kr-paper__editable'
    ) as HTMLElement | null;
    if (!paragraph) throw new Error('找不到正文段落');
    fireEvent.focus(paragraph);
    fireEvent.click(screen.getByRole('tab', { name: '插入' }));
    fireEvent.click(screen.getByRole('button', { name: '插入分节符' }));

    await waitFor(() =>
      expect(window.document.querySelector('.kr-writing__section-guide-btn')).toBeTruthy()
    );
    fireEvent.click(window.document.querySelector('.kr-writing__section-guide-btn') as HTMLElement);
    fireEvent.click(await screen.findByRole('menuitem', { name: '偶数页分节符' }));
    await waitFor(() =>
      expect(
        window.document.querySelector('.kr-writing__section-guide-btn')?.textContent
      ).toContain('偶数页')
    );
    await waitFor(() =>
      expect(savedManuscript(api)?.settings.layout?.sections?.[1]?.sectionStart).toBe('evenPage')
    );

    fireEvent.click(window.document.querySelector('.kr-writing__section-guide-btn') as HTMLElement);
    fireEvent.click(await screen.findByRole('menuitem', { name: '删除分节符' }));
    await waitFor(() =>
      expect(window.document.querySelector('.kr-writing__section-guide-btn')).toBeNull()
    );
    await waitFor(() =>
      expect(savedManuscript(api)?.settings.layout?.sections ?? []).toHaveLength(0)
    );
  });

  it('「模板与手动设置」可选整体版式以稿件为准；默认仍是模板优先', async () => {
    const api = makeApi();
    await openEditor(api);
    fireEvent.click(screen.getByRole('tab', { name: '排版' }));
    fireEvent.click(screen.getByRole('button', { name: '模板与手动设置' }));
    const panel = await screen.findByRole('region', { name: '模板与手动设置' });
    // 默认「以模板版式为准」。
    expect(
      (within(panel).getByLabelText('整体版式以模板为准') as HTMLInputElement).checked
    ).toBe(true);
    fireEvent.click(within(panel).getByLabelText('整体版式以稿件为准'));
    await waitFor(() =>
      expect(savedManuscript(api)?.settings.layout?.priority).toBe('manuscript')
    );
  });

  it('参考文献分组对话框写入 settings.bibliography，稿纸按语种分组并套用标题格式', async () => {
    const doc = manuscript({
      settings: {
        ...manuscript().settings,
        bibliography: {
          groupBy: 'language',
          heading: { bold: true, sizePt: 12, align: 'center', numbering: 'chinese' }
        }
      }
    });
    const api = makeApi({
      getWriting: vi.fn().mockResolvedValue({ manuscript: doc, migrated: false }),
      renderWriting: vi.fn().mockResolvedValue({
        ...renderResult(),
        bibliography: [
          { documentIds: ['d-zh'], html: '', text: '[1] 中文条目', kind: 'book', language: 'zh' },
          {
            documentIds: ['d-en'],
            html: '',
            text: '[2] Foreign entry',
            kind: 'article-journal',
            language: 'en'
          }
        ]
      })
    });
    await openEditor(api);

    await waitFor(() =>
      expect(window.document.querySelectorAll('.kr-paper__bibliography-group').length).toBe(2)
    );
    const groups = [...window.document.querySelectorAll('.kr-paper__bibliography-group')];
    expect(groups.map((group) => group.textContent)).toEqual(['一、中文文献', '二、外文文献']);
    const first = groups[0] as HTMLElement;
    expect(first.style.fontWeight).toBe('700');
    expect(first.style.textAlign).toBe('center');

    fireEvent.click(screen.getByRole('tab', { name: '排版' }));
    const layoutPanel = window.document.getElementById('kr-writing-ribbon-panel-layout');
    if (!layoutPanel) throw new Error('缺少排版页签面板');
    fireEvent.click(within(layoutPanel).getByRole('button', { name: '参考文献分组' }));
    const dialog = await screen.findByRole('dialog', { name: '参考文献分组' });
    fireEvent.click(within(dialog).getByLabelText('按文献类型：著作 / 期刊论文 / 其他'));
    fireEvent.click(within(dialog).getByRole('button', { name: '确定' }));
    await waitFor(() =>
      expect(savedManuscript(api)?.settings.bibliography?.groupBy).toBe('type')
    );
  });

  it('分页预览按块拆成真实页框，并显示页码', async () => {
    const api = makeApi();
    await openEditor(api);
    fireEvent.click(screen.getByRole('tab', { name: '排版' }));
    const layoutPanel = window.document.getElementById('kr-writing-ribbon-panel-layout');
    if (!layoutPanel) throw new Error('缺少排版页签面板');
    fireEvent.click(within(layoutPanel).getByRole('button', { name: '分页预览' }));
    const dialog = await screen.findByRole('dialog', { name: '分页预览' });
    expect(dialog.querySelectorAll('.kr-writing__print-page').length).toBeGreaterThan(0);
    expect(dialog.textContent).toContain('页');
  });
});
