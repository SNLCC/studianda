// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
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

/**
 * 编辑器内表格列宽拖拽 / 合并拆分 / 插入图片的渲染测试。
 *
 * 用 1×1 PNG 的真实字节走 FileReader → data URL → manuscript.assets → FigureBlock 全链路，
 * 并断言自动保存里拿到的是 data URL、figure 块排在当前段落后、稿纸真的渲染出 <img>。
 */

vi.mock('../src/QaChatPanel.js', () => ({
  QaChatPanel: () => <div data-testid="agent-qa" />
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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
    return block.content.filter((node): node is CitationCluster => node.type === 'citationCluster');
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
      citationCount: 0,
      bibliographyCount: 0,
      warnings: []
    }),
    getWritingAssistant: vi.fn().mockResolvedValue({
      session: { schemaVersion: 1, sessionId: 'session-1', writingId: 'writing-1', messages: [] }
    }),
    // v0.1.52：插图先落到 note-assets（原图 + 预览），稿件里只存 studianda-asset 地址。
    uploadNoteAsset: vi.fn().mockResolvedValue({
      id: 'asset-note-1',
      url: 'studianda-asset://note-assets/pixel.png',
      filename: 'pixel.png',
      mime: 'image/png',
      sizeBytes: PNG_BYTES.length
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
      paragraphs: ['本文写作过程中使用了勘读 Studianda 的 AI 辅助。'],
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

function renderView(api: ApiClient) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <WritingView api={api} documents={documents} />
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

function lastSaved(api: ApiClient): ManuscriptFile | undefined {
  return vi.mocked(api.saveWriting).mock.calls.at(-1)?.[1].manuscript as ManuscriptFile | undefined;
}

function savedTable(api: ApiClient, tableId = 'table-1') {
  const table = lastSaved(api)?.body.find((block) => block.id === tableId);
  if (!table || table.type !== 'table') throw new Error('保存的稿件里找不到表格');
  return table;
}

function rect(width: number): DOMRect {
  return {
    width,
    height: 80,
    top: 0,
    left: 0,
    right: width,
    bottom: 80,
    x: 0,
    y: 0,
    toJSON: () => ({})
  } as DOMRect;
}

// 1×1 透明 PNG（与 core 的富内容导出测试同一个最小样图）。
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const PNG_BYTES = Uint8Array.from(atob(PNG_BASE64), (char) => char.charCodeAt(0));

function tableManuscript(): ManuscriptFile {
  return manuscript({
    body: [
      { id: 'before', type: 'paragraph', content: [{ type: 'text', text: '表前文字' }] },
      {
        id: 'table-1',
        type: 'table',
        headerRows: 1,
        columnWidths: [20, 30, 50],
        rows: [
          {
            id: 'r1',
            cells: [
              { id: 'c11', content: [{ type: 'text', text: '甲' }] },
              { id: 'c12', content: [{ type: 'text', text: '乙' }] },
              { id: 'c13', content: [] }
            ]
          },
          {
            id: 'r2',
            cells: [
              { id: 'c21', content: [{ type: 'text', text: '丙' }] },
              { id: 'c22', content: [{ type: 'text', text: '丁' }] },
              { id: 'c23', content: [] }
            ]
          }
        ]
      },
      { id: 'bib-1', type: 'bibliography' }
    ]
  });
}

describe('WritingView 编辑器：表格列宽 / 合并拆分 / 插入图片', () => {
  it('列宽手柄 pointerdown → pointermove 实时预览、pointerup 提交；按容器像素宽度换算并只动相邻两列', async () => {
    const doc = tableManuscript();
    const api = makeApi({ getWriting: vi.fn().mockResolvedValue({ manuscript: doc, migrated: false }) });
    renderView(api);
    await waitForLoaded();

    // 初始列宽体现在 colgroup 与 th/td 的 style width 上。
    const tableElement = document.querySelector('.kr-paper__table') as HTMLTableElement;
    const cols = Array.from(tableElement.querySelectorAll('colgroup col')) as HTMLElement[];
    expect(cols).toHaveLength(3);
    expect(cols.map((col) => col.style.width)).toEqual(['20.000%', '30.000%', '50.000%']);
    expect((document.querySelector('[data-table-cell="0:0"]') as HTMLElement).style.width).toBe('20.000%');
    expect((document.querySelector('[data-table-cell="0:2"]') as HTMLElement).style.width).toBe('50.000%');

    // 表格容器 400px：向右拖 40px = +10 个百分点（左列 +10、右邻列 -10，第三列不动）。
    const wrap = document.querySelector('.kr-paper__table-wrap') as HTMLElement;
    Object.defineProperty(wrap, 'getBoundingClientRect', { configurable: true, value: () => rect(400) });
    const handle = screen.getByRole('button', { name: '调整第 1 列宽' });
    fireEvent.pointerDown(handle, { button: 0, clientX: 100 });
    fireEvent.pointerMove(window, { clientX: 140 });

    await waitFor(() =>
      expect((document.querySelector('[data-table-cell="0:0"]') as HTMLElement).style.width).toBe('30.000%')
    );
    expect((document.querySelector('[data-table-cell="0:1"]') as HTMLElement).style.width).toBe('20.000%');
    expect((document.querySelector('[data-table-cell="0:2"]') as HTMLElement).style.width).toBe('50.000%');
    // pointerup 之前还只是预览，不写稿件。
    expect(vi.mocked(api.saveWriting)).not.toHaveBeenCalled();

    fireEvent.pointerUp(window);
    await waitFor(
      () => {
        expect(savedTable(api).columnWidths).toEqual([30, 20, 50]);
      },
      { timeout: 4000 }
    );
    await waitFor(() =>
      expect(document.querySelector('.kr-paper__table')?.classList.contains('has-column-widths')).toBe(true)
    );
  });

  it('列宽最小 5%，pointercancel 丢弃预览；没有 columnWidths 的旧表格缺省等分', async () => {
    const doc = tableManuscript();
    const table = doc.body.find((block) => block.type === 'table');
    if (table && table.type === 'table') delete table.columnWidths;
    const api = makeApi({ getWriting: vi.fn().mockResolvedValue({ manuscript: doc, migrated: false }) });
    renderView(api);
    await waitForLoaded();

    // 旧稿没有 columnWidths：三列等分 33.333%。
    const first = document.querySelector('[data-table-cell="0:0"]') as HTMLElement;
    expect(first.style.width).toBe('33.333%');
    const wrap = document.querySelector('.kr-paper__table-wrap') as HTMLElement;
    Object.defineProperty(wrap, 'getBoundingClientRect', { configurable: true, value: () => rect(400) });
    const handle = screen.getByRole('button', { name: '调整第 1 列宽' });
    // 大幅向左拖：第一列被卡在最小 5%，左邻（第二列）得到剩余 61.667%，第三列不动。
    fireEvent.pointerDown(handle, { button: 0, clientX: 100 });
    fireEvent.pointerMove(window, { clientX: -200 });
    await waitFor(() => expect(Number.parseFloat(first.style.width)).toBeLessThan(6));
    expect(Number.parseFloat(first.style.width)).toBeCloseTo(5, 2);
    expect(Number.parseFloat((document.querySelector('[data-table-cell="0:1"]') as HTMLElement).style.width)).toBeCloseTo(
      61.667,
      1
    );
    // pointercancel：不提交，回到等分宽度。
    fireEvent.pointerCancel(window);
    await waitFor(() => expect(first.style.width).toBe('33.333%'));
    expect(vi.mocked(api.saveWriting)).not.toHaveBeenCalled();
  });

  it('Shift+点击框选合并单元格（colspan，内容换行拼接），再拆分恢复网格；按钮随选区启用', async () => {
    const doc = manuscript({
      body: [
        { id: 'before', type: 'paragraph', content: [{ type: 'text', text: '表前文字' }] },
        {
          id: 'table-1',
          type: 'table',
          headerRows: 1,
          rows: [
            {
              id: 'r1',
              cells: [
                { id: 'c11', content: [{ type: 'text', text: '甲' }] },
                { id: 'c12', content: [{ type: 'text', text: '乙' }] }
              ]
            },
            {
              id: 'r2',
              cells: [
                { id: 'c21', content: [{ type: 'text', text: '丙' }] },
                { id: 'c22', content: [{ type: 'text', text: '丁' }] }
              ]
            }
          ]
        },
        { id: 'bib-1', type: 'bibliography' }
      ]
    });
    const api = makeApi({ getWriting: vi.fn().mockResolvedValue({ manuscript: doc, migrated: false }) });
    renderView(api);
    await waitForLoaded();

    const cell11 = document.querySelector('[data-table-cell="0:0"]') as HTMLElement;
    const cell12 = document.querySelector('[data-table-cell="0:1"]') as HTMLElement;
    const cell22 = document.querySelector('[data-table-cell="1:1"]') as HTMLElement;
    fireEvent.mouseDown(cell11);
    // 单个单元格不能合并 / 拆分。
    expect((screen.getByRole('button', { name: '合并单元格' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '拆分单元格' }) as HTMLButtonElement).disabled).toBe(true);

    // 按住鼠标拖过多个单元格：选区跟着扩展成矩形，合并按钮启用。
    fireEvent.mouseEnter(cell22);
    fireEvent.mouseUp(window);
    await waitFor(() =>
      expect((screen.getByRole('button', { name: '合并单元格' }) as HTMLButtonElement).disabled).toBe(false)
    );
    expect(cell11.classList.contains('is-cell-selected')).toBe(true);
    expect(cell22.classList.contains('is-cell-selected')).toBe(true);

    // 改为只合并第一行的两个单元格（Shift+点击以 cell11 为 anchor）。
    fireEvent.mouseDown(cell11);
    fireEvent.mouseDown(cell12, { shiftKey: true });
    expect(cell12.classList.contains('is-cell-selected')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '合并单元格' }));

    await waitFor(
      () => {
        const table = savedTable(api);
        expect(table.rows[0]!.cells).toHaveLength(1);
        expect(table.rows[0]!.cells[0]).toMatchObject({ id: 'c11', colspan: 2 });
        expect(table.rows[0]!.cells[0]!.rowspan).toBeUndefined();
        const mergedText = table.rows[0]!.cells[0]!.content
          .map((node) => (node.type === 'text' ? node.text : ''))
          .join('');
        expect(mergedText).toBe('甲\n乙');
        expect(table.rows[1]!.cells.map((cell) => cell.id)).toEqual(['c21', 'c22']);
      },
      { timeout: 4000 }
    );
    // 合并后左上角单元格被选中，拆分按钮启用。
    await waitFor(() =>
      expect((screen.getByRole('button', { name: '拆分单元格' }) as HTMLButtonElement).disabled).toBe(false)
    );
    const mergedCell = document.querySelector('[data-table-cell="0:0"]') as HTMLElement;
    expect(mergedCell.getAttribute('colspan')).toBe('2');
    fireEvent.click(screen.getByRole('button', { name: '拆分单元格' }));
    await waitFor(
      () => {
        const table = savedTable(api);
        expect(table.rows[0]!.cells).toHaveLength(2);
        expect(table.rows[1]!.cells).toHaveLength(2);
        expect(table.rows[0]!.cells[0]!.id).toBe('c11');
        expect(
          table.rows[0]!.cells[0]!.content.map((node) => (node.type === 'text' ? node.text : '')).join('')
        ).toBe('甲\n乙');
        expect(table.rows[0]!.cells[0]!.colspan).toBeUndefined();
        expect(table.rows[1]!.cells.map((cell) => cell.id)).toEqual(['c21', 'c22']);
        // 拆分产生的另一个单元格是新 id、内容为空。
        expect(table.rows[0]!.cells[1]!.id).not.toBe('c12');
        expect(table.rows[0]!.cells[1]!.content).toEqual([]);
      },
      { timeout: 4000 }
    );
  });

  it('插入页签「插入图片」把 1×1 PNG 传到 note-assets，稿件只存 studianda-asset 地址，并插入可显示 / 可删除的 figure 块', async () => {
    const api = makeApi();
    renderView(api);
    await waitForLoaded();

    const insertButton = screen.getByRole('button', { name: '插入图片' });
    const input = screen.getByLabelText('选择图片文件') as HTMLInputElement;
    expect(input.type).toBe('file');
    expect(input.accept).toBe('image/png,image/jpeg,image/gif,image/webp');
    expect(input.style.display).toBe('none');
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click');
    fireEvent.click(insertButton);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.saveWriting)).not.toHaveBeenCalled();

    const file = new File([PNG_BYTES], 'pixel.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(
      () => {
        const saved = lastSaved(api);
        expect(saved?.assets).toHaveLength(1);
        const asset = saved!.assets[0]!;
        // 原图在数据目录，稿件里只存资源地址（渲染走预览、导出取原图）。
        expect(asset.fileName).toBe('studianda-asset://note-assets/pixel.png');
        expect(asset).toMatchObject({ mime: 'image/png', byteLength: PNG_BYTES.length, width: 1, height: 1 });
        expect(vi.mocked(api.uploadNoteAsset)).toHaveBeenCalledTimes(1);
        expect(
          (vi.mocked(api.uploadNoteAsset).mock.calls[0]?.[0] as { dataUrl: string }).dataUrl
        ).toBe(`data:image/png;base64,${PNG_BASE64}`);
        expect(saved!.body.some((block) => block.type === 'figure')).toBe(true);
        const figure = saved!.body.find((block) => block.type === 'figure');
        if (!figure || figure.type !== 'figure') throw new Error('缺少 figure 块');
        expect(figure.assetId).toBe(asset.id);
        expect(figure.alt).toBe('pixel.png');
        expect(figure.widthPct).toBe(100);
        expect(figure.align).toBe('center');
        expect(figure.wrap).toBe('block');
        // 插在当前块（正文段落）之后、参考文献之前。
        expect(saved!.body.map((block) => block.type)).toEqual(['heading', 'paragraph', 'figure', 'bibliography']);
      },
      { timeout: 4000 }
    );

    // 稿纸用真实 <img src=asset.fileName> 显示 figure 块（宿主未注入解析器时原样使用）。
    const image = document.querySelector('.kr-paper__figure-image') as HTMLImageElement;
    expect(image).toBeTruthy();
    expect(image.getAttribute('src')).toBe('studianda-asset://note-assets/pixel.png');
    expect(image.getAttribute('alt')).toBe('pixel.png');
    expect(screen.getByRole('button', { name: '选择图片' })).toBeTruthy();

    // 选中图片块手柄后按 Backspace 删除整块。
    const handle = screen.getByRole('button', { name: '选择图片' });
    fireEvent.click(handle);
    fireEvent.keyDown(handle, { key: 'Backspace' });
    await waitFor(
      () => {
        const saved = lastSaved(api);
        expect(saved?.body.some((block) => block.type === 'figure')).toBe(false);
        expect(saved?.assets).toHaveLength(1);
      },
      { timeout: 4000 }
    );
  });

  it('不再限制 1 MB：大图照常保存；上传失败与非图片给出中文错误且不写入稿件', async () => {
    const api = makeApi();
    renderView(api);
    await waitForLoaded();
    const input = screen.getByLabelText('选择图片文件') as HTMLInputElement;

    // 1 MB 以上仍然接受：原图落盘，稿件只记地址。
    const big = new File([new Uint8Array(1024 * 1024 + 1)], 'big.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [big] } });
    await waitFor(() => expect(vi.mocked(api.uploadNoteAsset)).toHaveBeenCalledTimes(1), {
      timeout: 4000
    });

    // 上传失败：把服务端错误原样带出来，让用户知道是保存失败而不是“没反应”。
    vi.mocked(api.uploadNoteAsset).mockRejectedValueOnce(new Error('图片过大：超过安全上限'));
    fireEvent.change(input, {
      target: { files: [new File([PNG_BYTES], 'fail.png', { type: 'image/png' })] }
    });
    await waitFor(() =>
      expect(screen.getAllByRole('alert').at(-1)?.textContent).toContain('图片保存失败：图片过大')
    );

    const notImage = new File([PNG_BYTES], 'note.txt', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [notImage] } });
    await waitFor(() =>
      expect(screen.getAllByRole('alert').at(-1)?.textContent).toContain('仅支持 PNG / JPEG / GIF / WebP')
    );
  });

  it('选中图片后可在写作界面改宽度 / 对齐 / 环绕 / 裁切，并写回语义稿件', async () => {
    const api = makeApi();
    renderView(api);
    await waitForLoaded();
    const input = screen.getByLabelText('选择图片文件') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File([PNG_BYTES], 'pixel.png', { type: 'image/png' })] }
    });
    await waitFor(() => {
      const figure = lastSaved(api)?.body.find((block) => block.type === 'figure');
      expect(figure).toBeTruthy();
    }, { timeout: 4000 });

    // 插入后图片块自动选中：图片工具条出现。
    const width = screen.getByLabelText('图片宽度') as HTMLInputElement;
    fireEvent.change(width, { target: { value: '60' } });
    await waitFor(() => {
      const figure = lastSaved(api)?.body.find((block) => block.type === 'figure');
      expect(figure && figure.type === 'figure' ? figure.widthPct : null).toBe(60);
    }, { timeout: 4000 });

    fireEvent.change(screen.getByLabelText('图片对齐'), { target: { value: 'right' } });
    await waitFor(() => {
      const figure = lastSaved(api)?.body.find((block) => block.type === 'figure');
      expect(figure && figure.type === 'figure' ? figure.align : null).toBe('right');
    }, { timeout: 4000 });

    fireEvent.change(screen.getByLabelText('文字环绕'), { target: { value: 'square' } });
    await waitFor(() => {
      const figure = lastSaved(api)?.body.find((block) => block.type === 'figure');
      expect(figure && figure.type === 'figure' ? figure.wrap : null).toBe('square');
    }, { timeout: 4000 });

    fireEvent.click(screen.getByRole('button', { name: '裁切图片' }));
    const cropTop = screen.getByLabelText('裁切上') as HTMLInputElement;
    fireEvent.change(cropTop, { target: { value: '20' } });
    await waitFor(() => {
      const figure = lastSaved(api)?.body.find((block) => block.type === 'figure');
      expect(figure && figure.type === 'figure' ? figure.crop?.top : null).toBeCloseTo(0.2, 5);
    }, { timeout: 4000 });
    // 稿纸上的图片按裁切比例包在定宽容器里。
    expect(document.querySelector('.kr-paper__figure-frame')).toBeTruthy();
    expect(document.querySelector('.kr-paper__figure')?.getAttribute('style') ?? '').toContain('width: 60%');
  });
});
