// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ApiClient } from '@studianda/api-client';
import type {
  CitationStyleOption,
  DocumentDetail,
  DocumentSummary,
  WordAddinPickRequest
} from '@studianda/shared';
import { WordAddinPickOverlay } from '../src/WordAddinPickOverlay.js';

afterEach(cleanup);

function pendingRequest(): WordAddinPickRequest {
  return {
    id: 'request-1',
    kind: 'citation',
    status: 'pending',
    createdAt: '2026-12-15T12:00:00.000Z',
    expiresAt: '2026-12-15T12:03:00.000Z',
    styleId: 'gbt7714-numeric'
  };
}

function makeDocument(overrides: Partial<DocumentSummary> = {}): DocumentSummary {
  return {
    id: 'doc-book',
    name: '示例著作.pdf',
    pages: 200,
    currentPage: 1,
    created: '2026-12-15T00:00:00.000Z',
    author: '张三',
    creators: [{ family: '张三', role: 'author' }],
    publication: '示例出版社',
    year: '2020',
    sizeBytes: 1024,
    tags: [],
    docCategory: 'book',
    docType: 'book',
    deleted: false,
    fileState: 'ok',
    ...overrides
  } as unknown as DocumentSummary;
}

const paper = (): DocumentSummary =>
  makeDocument({
    id: 'doc-paper',
    name: '示例论文.pdf',
    docType: 'article-journal',
    docCategory: 'paper',
    publication: '示例法学集刊',
    year: '2021',
    pageRange: '1-20'
  });

const styles: CitationStyleOption[] = [
  {
    id: 'gbt7714-numeric',
    title: 'GB/T 7714 顺序编码制',
    citationFormat: 'numeric',
    noteStyle: false,
    defaultLocale: 'zh-CN',
    locales: ['zh-CN', 'en-US']
  }
];

function makeApi(documents: DocumentSummary[]): {
  api: ApiClient;
  complete: ReturnType<typeof vi.fn>;
  updateDocument: ReturnType<typeof vi.fn>;
} {
  const request = pendingRequest();
  let pending: WordAddinPickRequest[] = [request];
  const complete = vi.fn().mockImplementation(async () => {
    pending = [];
    return { ...request, status: 'accepted' };
  });
  const updateDocument = vi
    .fn()
    .mockImplementation(async (id: string, input: Record<string, unknown>) => {
      const base = documents.find((document) => document.id === id);
      if (!base) throw new Error(`文献不存在：${id}`);
      return { ...base, ...input } as DocumentDetail;
    });
  const api = {
    listWordAddinRequests: vi.fn().mockImplementation(async () => pending),
    listDocuments: vi.fn().mockResolvedValue(documents),
    listCitationStyles: vi.fn().mockResolvedValue(styles),
    listFolders: vi.fn().mockResolvedValue({ folders: [], unfiled: null }),
    listProjects: vi.fn().mockResolvedValue([]),
    listProjectDocuments: vi.fn().mockResolvedValue([]),
    renderCitations: vi.fn().mockResolvedValue({
      styleId: 'gbt7714-numeric',
      citations: [{ documentId: 'doc-book', citationHtml: '[1]', citationText: '[1]' }],
      bibliography: [],
      missingDocumentIds: []
    }),
    completeWordAddinRequest: complete,
    cancelWordAddinRequest: vi.fn().mockResolvedValue({ ...request, status: 'cancelled' }),
    updateDocument
  } as unknown as ApiClient;
  return { api, complete, updateDocument };
}

function submitButton(count: number): HTMLButtonElement {
  return screen.getByRole('button', {
    name: `插入选中（${count}）`
  }) as HTMLButtonElement;
}

describe('Word 插入引用：逐条本次引用页码', () => {
  it('著作未填页码不能提交；填入后 completeWordAddinRequest 带上 locator', async () => {
    const book = makeDocument();
    const { api, complete } = makeApi([book]);
    render(<WordAddinPickOverlay api={api} pollIntervalMs={10} />);

    fireEvent.click(await screen.findByLabelText(/示例著作/));

    // 著作缺页码：条目下方提示，提交按钮禁用，点击也不会写回。
    expect(screen.getByText('著作引用必须写明本次引用页码')).toBeTruthy();
    expect(submitButton(1).disabled).toBe(true);
    fireEvent.click(submitButton(1));
    expect(complete).not.toHaveBeenCalled();

    // 只有空白也不算填写。
    const input = screen.getByLabelText('引用页码：示例著作.pdf');
    fireEvent.change(input, { target: { value: '   ' } });
    expect(submitButton(1).disabled).toBe(true);
    expect(screen.getByText('著作引用必须写明本次引用页码')).toBeTruthy();

    // 输入页码（前后空白会被去掉）后按钮可用，写回 body 同时保留 documentIds。
    fireEvent.change(input, { target: { value: '  45-46  ' } });
    expect(screen.queryByText('著作引用必须写明本次引用页码')).toBeNull();
    expect(submitButton(1).disabled).toBe(false);
    fireEvent.click(submitButton(1));

    await waitFor(() =>
      expect(complete).toHaveBeenCalledWith('request-1', {
        documentIds: ['doc-book'],
        acceptedItems: [
          { documentId: 'doc-book', locator: { label: 'page', value: '45-46' } }
        ],
        styleId: 'gbt7714-numeric',
        locale: '',
        autoBibliography: true,
        useJournalAbbreviations: false
      })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('论文可留空：acceptedItems 只有 documentId，不带 locator', async () => {
    const { api, complete } = makeApi([paper()]);
    render(<WordAddinPickOverlay api={api} pollIntervalMs={10} />);

    fireEvent.click(await screen.findByLabelText(/示例论文/));
    expect(screen.queryByText('著作引用必须写明本次引用页码')).toBeNull();
    expect(submitButton(1).disabled).toBe(false);
    fireEvent.click(submitButton(1));

    await waitFor(() =>
      expect(complete).toHaveBeenCalledWith('request-1', {
        documentIds: ['doc-paper'],
        acceptedItems: [{ documentId: 'doc-paper' }],
        styleId: 'gbt7714-numeric',
        locale: '',
        autoBibliography: true,
        useJournalAbbreviations: false
      })
    );
  });

  it('构造析出引用：可按书中的析出部分提交，支持连续与不连续多页定位', async () => {
    const book = makeDocument({
      id: 'doc-book',
      name: '有析出的著作.pdf',
      docType: 'book',
      docCategory: 'book',
      publication: '示例出版社',
      year: '2007'
    });
    const { api, complete } = makeApi([book]);
    render(<WordAddinPickOverlay api={api} pollIntervalMs={10} />);
    fireEvent.click(await screen.findByLabelText(/有析出的著作/));

    // 连续范围 + 全角逗号/短横线的不连续多页：提交时统一规范化为半角分隔。
    fireEvent.change(screen.getByLabelText('引用页码：有析出的著作.pdf'), {
      target: { value: '12，15–18' }
    });
    fireEvent.change(screen.getByLabelText('有析出的著作 的引用形态'), {
      target: { value: 'part' }
    });
    // 断出题名「序言」与书作者已默认带出；析出起止页未填前不能提交。
    expect((screen.getByLabelText('有析出的著作 的析出题名') as HTMLInputElement).value).toBe('序言');
    expect((screen.getByLabelText('有析出的著作 的析出作者') as HTMLInputElement).value).toBe('张三');
    expect(submitButton(1).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('有析出的著作 的析出起止页'), {
      target: { value: '1-24' }
    });
    expect(submitButton(1).disabled).toBe(false);
    fireEvent.click(submitButton(1));
    await waitFor(() =>
      expect(complete).toHaveBeenCalledWith(
        'request-1',
        expect.objectContaining({
          documentIds: ['doc-book'],
          acceptedItems: [
            {
              documentId: 'doc-book',
              locator: { label: 'page', value: '12, 15-18' },
              part: {
                kind: 'preface',
                title: '序言',
                authors: [{ family: '张三', role: 'author' }],
                pageRange: '1-24'
              }
            }
          ]
        })
      )
    );
  });

  it('完善题录后回到选择器：已填页码保留，著作缺页码时不自动提交且仍禁用', async () => {
    const book = makeDocument({
      id: 'doc-book',
      name: '缺出版社的著作.pdf',
      publication: ''
    });
    const { api, complete, updateDocument } = makeApi([book]);
    render(<WordAddinPickOverlay api={api} pollIntervalMs={10} />);

    fireEvent.click(await screen.findByLabelText(/缺出版社的著作/));
    // 题录未就绪时按钮仍可用：点提交先补题录。
    expect(submitButton(1).disabled).toBe(false);
    fireEvent.click(submitButton(1));
    expect(await screen.findByRole('dialog', { name: '完善题录' })).toBeTruthy();
    expect(complete).not.toHaveBeenCalled();

    // 在题录表单里填页码没有入口；先准备好选择器里的页码，再补出版社。
    // 这里先不填页码，验证补完题录后不会绕过著作页码门槛自动提交。
    fireEvent.change(screen.getByLabelText('期刊或出版社'), { target: { value: '示例出版社' } });
    fireEvent.click(screen.getByRole('button', { name: '保存并继续' }));
    await waitFor(() => expect(updateDocument).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Word 插入引用' })).toBeTruthy());
    expect(complete).not.toHaveBeenCalled();

    // 回到选择器：该著作已就绪但缺页码 → 提示 + 禁用提交。
    expect(screen.getByText('著作引用必须写明本次引用页码')).toBeTruthy();
    expect(submitButton(1).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('引用页码：缺出版社的著作.pdf'), {
      target: { value: '77' }
    });
    expect(submitButton(1).disabled).toBe(false);
    fireEvent.click(submitButton(1));

    await waitFor(() =>
      expect(complete).toHaveBeenCalledWith('request-1', {
        documentIds: ['doc-book'],
        acceptedItems: [{ documentId: 'doc-book', locator: { label: 'page', value: '77' } }],
        styleId: 'gbt7714-numeric',
        locale: '',
        autoBibliography: true,
        useJournalAbbreviations: false
      })
    );
  });

  it('完善题录前填好的页码在补全后保留，并随 acceptedItems 提交', async () => {
    const book = makeDocument({
      id: 'doc-book',
      name: '缺出版社的著作.pdf',
      publication: ''
    });
    const { api, complete } = makeApi([book]);
    render(<WordAddinPickOverlay api={api} pollIntervalMs={10} />);

    fireEvent.click(await screen.findByLabelText(/缺出版社的著作/));
    fireEvent.change(screen.getByLabelText('引用页码：缺出版社的著作.pdf'), {
      target: { value: '45-46' }
    });
    fireEvent.click(submitButton(1));
    expect(await screen.findByRole('dialog', { name: '完善题录' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('期刊或出版社'), { target: { value: '示例出版社' } });
    fireEvent.click(screen.getByRole('button', { name: '保存并继续' }));

    await waitFor(() =>
      expect(complete).toHaveBeenCalledWith('request-1', {
        documentIds: ['doc-book'],
        acceptedItems: [
          { documentId: 'doc-book', locator: { label: 'page', value: '45-46' } }
        ],
        styleId: 'gbt7714-numeric',
        locale: '',
        autoBibliography: true,
        useJournalAbbreviations: false
      })
    );
  });
});
