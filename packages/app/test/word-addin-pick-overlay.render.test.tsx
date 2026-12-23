// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ApiClient } from '@studianda/api-client';
import type {
  CitationStyleOption,
  DocumentSummary,
  WordAddinPickRequest
} from '@studianda/shared';
import { WordAddinPickOverlay } from '../src/WordAddinPickOverlay.js';

afterEach(cleanup);

function pendingRequest(overrides: Partial<WordAddinPickRequest> = {}): WordAddinPickRequest {
  return {
    id: 'request-1',
    kind: 'citation',
    status: 'pending',
    createdAt: '2026-12-09T12:00:00.000Z',
    expiresAt: '2026-12-09T12:03:00.000Z',
    styleId: 'gbt-numeric',
    ...overrides
  };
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
    // 期刊论文需要文献页码才算题录完整（提交前的题录门槛会检查）。
    pageRange: '41-52',
    sizeBytes: 1024,
    tags: ['示例标签'],
    docCategory: 'book',
    folderId: 'folder-1',
    deleted: false,
    fileState: 'ok'
  },
  {
    id: 'doc-2',
    name: '示例著作乙.pdf',
    pages: 200,
    currentPage: 1,
    created: '2026-12-08T00:00:00.000Z',
    author: '示例作者乙',
    publication: '示例出版社',
    year: '2019',
    sizeBytes: 2048,
    tags: [],
    docCategory: 'paper',
    deleted: false,
    fileState: 'ok'
  }
] as unknown as DocumentSummary[];

const styles: CitationStyleOption[] = [
  {
    id: 'gbt-numeric',
    title: 'GB/T  顺序编码制',
    citationFormat: 'numeric',
    noteStyle: false,
    defaultLocale: 'zh-CN',
    locales: ['zh-CN', 'en-US']
  },
  {
    id: 'apa',
    title: 'APA 第七版',
    citationFormat: 'author-date',
    noteStyle: false,
    defaultLocale: 'en-US',
    locales: ['zh-CN', 'en-US']
  },
  {
    id: 'chicago-note',
    title: 'Chicago full note',
    citationFormat: 'note',
    noteStyle: true,
    defaultLocale: 'en-US',
    locales: ['zh-CN', 'en-US']
  }
];

function makeApi(
  request: WordAddinPickRequest,
  overrides: Partial<ApiClient> = {}
): {
  api: ApiClient;
  complete: ReturnType<typeof vi.fn>;
  cancel: ReturnType<typeof vi.fn>;
} {
  // 请求会一直处于 pending，直到窗口写回结果/取消，模拟真实轮询语义。
  let pending: WordAddinPickRequest[] = [request];
  const complete = vi.fn().mockImplementation(async () => {
    pending = [];
    return { ...request, status: 'accepted' };
  });
  const cancel = vi.fn().mockImplementation(async () => {
    pending = [];
    return { ...request, status: 'cancelled' };
  });
  const api = {
    listWordAddinRequests: vi.fn().mockImplementation(async () => pending),
    listDocuments: vi.fn().mockResolvedValue(documents),
    listCitationStyles: vi.fn().mockResolvedValue(styles),
    listFolders: vi.fn().mockResolvedValue({
      folders: [{ id: 'folder-1', name: '论文资料', created: '', counts: {} }],
      unfiled: { id: '', name: '未分类', created: '', counts: {} }
    }),
    listProjects: vi.fn().mockResolvedValue([
      { id: 'project-1', name: '毕业论文', documentCount: 1, description: '', archivedAt: '', createdAt: '', updatedAt: '' }
    ]),
    listProjectDocuments: vi
      .fn()
      .mockResolvedValue([{ id: 'doc-1', projectId: 'project-1', addedAt: '' }]),
    renderCitations: vi.fn().mockResolvedValue({
      styleId: 'gbt-numeric',
      citations: [{ documentId: 'doc-1', citationHtml: '[1]', citationText: '[1]' }],
      bibliography: [],
      missingDocumentIds: []
    }),
    completeWordAddinRequest: complete,
    cancelWordAddinRequest: cancel,
    ...overrides
  } as unknown as ApiClient;
  return { api, complete, cancel };
}

describe('Word 插入引用选择器（M3）', () => {
  it('轮询到 pending 请求后弹出选择器，勾选文献并写回结果', async () => {
    const { api, complete } = makeApi(pendingRequest());
    render(<WordAddinPickOverlay api={api} pollIntervalMs={10} />);

    expect(await screen.findByRole('dialog', { name: 'Word 插入引用' })).toBeTruthy();
    expect(
      await screen.findByText('示例文献甲.pdf')
    ).toBeTruthy();
    expect(screen.getAllByText('GB/T  顺序编码制').length).toBeGreaterThan(0);
    expect(screen.getAllByText('APA 第七版').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByLabelText(/示例文献甲/));
    fireEvent.click(screen.getByLabelText(/示例著作乙/));
    fireEvent.click(screen.getByRole('radio', { name: 'APA 第七版' }));
    // 期刊缩写默认关闭；勾选后才在写回结果里启用。
    const journalToggle = screen.getByRole('checkbox', { name: /使用期刊缩写/ });
    expect((journalToggle as HTMLInputElement).checked).toBe(false);
    fireEvent.click(journalToggle);
    // 示例著作乙是著作：必须写明本次引用页码（doc-2，45-46）。
    fireEvent.change(screen.getByLabelText('引用页码：示例著作乙.pdf'), {
      target: { value: '  45-46  ' }
    });
    fireEvent.click(screen.getByRole('button', { name: '插入选中（2）' }));

    await waitFor(() =>
      expect(complete).toHaveBeenCalledWith('request-1', {
        documentIds: ['doc-1', 'doc-2'],
        acceptedItems: [
          { documentId: 'doc-1' },
          { documentId: 'doc-2', locator: { label: 'page', value: '45-46' } }
        ],
        styleId: 'apa',
        locale: '',
        autoBibliography: true,
        useJournalAbbreviations: true
      })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('注释体样式可出现脚注/尾注选择，并写回结果', async () => {
    const { api, complete } = makeApi(pendingRequest());
    render(<WordAddinPickOverlay api={api} pollIntervalMs={10} />);

    fireEvent.click(await screen.findByRole('radio', { name: 'Chicago full note' }));
    fireEvent.click(await screen.findByRole('radio', { name: '尾注' }));
    fireEvent.click(screen.getByLabelText(/示例文献甲/));
    fireEvent.click(screen.getByRole('button', { name: '插入选中（1）' }));

    await waitFor(() =>
      expect(complete).toHaveBeenCalledWith('request-1', {
        documentIds: ['doc-1'],
        acceptedItems: [{ documentId: 'doc-1' }],
        styleId: 'chicago-note',
        locale: '',
        noteTarget: 'endnote',
        autoBibliography: true,
        useJournalAbbreviations: false
      })
    );
  });

  it('按标签筛选只显示命中的文献', async () => {
    const { api } = makeApi(pendingRequest());
    render(<WordAddinPickOverlay api={api} pollIntervalMs={10} />);

    expect(await screen.findByText('示例著作乙.pdf')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('按标签筛选'), { target: { value: '示例标签' } });

    await waitFor(() => expect(screen.queryByText('示例著作乙.pdf')).toBeNull());
    expect(screen.getByText('示例文献甲.pdf')).toBeTruthy();
  });

  it('按分类筛选：著作只显示 book，论文只显示 paper', async () => {
    const { api } = makeApi(pendingRequest());
    render(<WordAddinPickOverlay api={api} pollIntervalMs={10} />);

    expect(await screen.findByText('示例著作乙.pdf')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('按文献分类筛选'), { target: { value: 'book' } });
    await waitFor(() => expect(screen.queryByText('示例著作乙.pdf')).toBeNull());
    expect(screen.getByText('示例文献甲.pdf')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('按文献分类筛选'), { target: { value: 'paper' } });
    await waitFor(() => expect(screen.queryByText('示例文献甲.pdf')).toBeNull());
    expect(screen.getByText('示例著作乙.pdf')).toBeTruthy();
  });

  it('风格预览不会因为参考文献自带 [n] 前缀而出现两个序号', async () => {
    const { api } = makeApi(pendingRequest(), {
      renderCitations: vi.fn().mockResolvedValue({
        styleId: 'gbt-numeric',
        citations: [{ documentId: 'doc-1', citationHtml: '<sup>[1]</sup>', citationText: '[1]' }],
        bibliography: [{ documentId: 'doc-1', html: '', text: '[1]示例作者丙. 示例论文题名[J]. 2021.' }],
        missingDocumentIds: []
      })
    } as unknown as Partial<ApiClient>);
    render(<WordAddinPickOverlay api={api} pollIntervalMs={10} />);

    const preview = await screen.findByText(/示例作者丙/);
    expect(preview.textContent).toBe('[1]  示例作者丙. 示例论文题名[J]. 2021.');
  });

  it('取消把请求标记为 cancelled 并关闭选择器', async () => {
    const { api, cancel } = makeApi(pendingRequest());
    render(<WordAddinPickOverlay api={api} pollIntervalMs={10} />);

    expect(await screen.findByRole('dialog', { name: 'Word 插入引用' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));

    await waitFor(() => expect(cancel).toHaveBeenCalledWith('request-1'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('没有 pending 请求时不渲染任何内容', async () => {
    const api = {
      listWordAddinRequests: vi.fn().mockResolvedValue([])
    } as unknown as ApiClient;
    render(<WordAddinPickOverlay api={api} pollIntervalMs={10} />);

    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
