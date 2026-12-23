// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ApiClient } from '@studianda/api-client';
import type {
  CitationStyleOption,
  DocumentCreator,
  DocumentDetail,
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
    createdAt: '2026-12-15T12:00:00.000Z',
    expiresAt: '2026-12-15T12:03:00.000Z',
    styleId: 'gbt-numeric',
    ...overrides
  };
}

/** 一条文献的默认题录；按需覆盖字段造出「缺出版社的著作」「缺页码的论文」等场景。 */
function makeDocument(overrides: Partial<DocumentSummary> = {}): DocumentSummary {
  return {
    id: 'doc-1',
    name: '示例文献.pdf',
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

const styles: CitationStyleOption[] = [
  {
    id: 'gbt-numeric',
    title: 'GB/T  顺序编码制',
    citationFormat: 'numeric',
    noteStyle: false,
    defaultLocale: 'zh-CN',
    locales: ['zh-CN', 'en-US']
  }
];

/** 按角色拼出 author 展示文本，模拟服务端「creators 同步 author」的行为。 */
function authorTextOf(creators: DocumentCreator[]): string {
  return creators
    .filter((creator) => creator.role === 'author')
    .map((creator) => creator.literal ?? `${creator.family}${creator.given ?? ''}`)
    .join('、');
}

function makeApi(
  documents: DocumentSummary[],
  request: WordAddinPickRequest = pendingRequest()
): {
  api: ApiClient;
  complete: ReturnType<typeof vi.fn>;
  updateDocument: ReturnType<typeof vi.fn>;
} {
  // 请求一直 pending，直到窗口写回结果，模拟真实轮询语义。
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
      const updated = { ...base, ...input } as DocumentDetail;
      if (Array.isArray(input.creators)) {
        // 服务端会把作者角色拼回 author（列表/搜索读它）。
        updated.author = authorTextOf(input.creators as DocumentCreator[]);
      }
      return updated;
    });
  const api = {
    listWordAddinRequests: vi.fn().mockImplementation(async () => pending),
    listDocuments: vi.fn().mockResolvedValue(documents),
    listCitationStyles: vi.fn().mockResolvedValue(styles),
    listFolders: vi.fn().mockResolvedValue({ folders: [], unfiled: null }),
    listProjects: vi.fn().mockResolvedValue([]),
    listProjectDocuments: vi.fn().mockResolvedValue([]),
    renderCitations: vi.fn().mockResolvedValue({
      styleId: 'gbt-numeric',
      citations: [{ documentId: documents[0]?.id ?? '', citationHtml: '[1]', citationText: '[1]' }],
      bibliography: [],
      missingDocumentIds: []
    }),
    completeWordAddinRequest: complete,
    cancelWordAddinRequest: vi.fn().mockImplementation(async () => {
      pending = [];
      return { ...request, status: 'cancelled' };
    }),
    updateDocument
  } as unknown as ApiClient;
  return { api, complete, updateDocument };
}

/** 按题名勾选文献并点「插入选中」，触发提交前的题录判定。 */
async function pickAndSubmit(names: string[]): Promise<void> {
  for (const name of names) fireEvent.click(await screen.findByLabelText(new RegExp(name)));
  fireEvent.click(screen.getByRole('button', { name: `插入选中（${names.length}）` }));
}

function saveButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: '保存并继续' }) as HTMLButtonElement;
}

describe('Word 插入引用前的题录完整性门槛', () => {
  it('缺出版社的著作：先弹完善题录、保存按钮禁用，补齐后才写回并提交', async () => {
    const book = makeDocument({ id: 'doc-book', name: '缺出版社的著作.pdf', publication: '' });
    const { api, complete, updateDocument } = makeApi([book]);
    render(<WordAddinPickOverlay api={api} pollIntervalMs={10} />);

    // 已选著作且未填页码：条目下方提示必填，提交按钮在题录齐备后会被禁用。
    fireEvent.click(await screen.findByLabelText(/缺出版社的著作/));
    expect(screen.getByText('著作引用必须写明本次引用页码')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('引用页码：缺出版社的著作.pdf'), {
      target: { value: '45-46' }
    });

    fireEvent.click(screen.getByRole('button', { name: '插入选中（1）' }));

    // 不直接提交，而是打开本窗口内的完善题录对话框（主选择器保持挂载语义：请求仍 pending）。
    const gate = await screen.findByRole('dialog', { name: '完善题录' });
    expect(gate).toBeTruthy();
    expect(screen.getByText(/还缺 刊名 \/ 出版社/)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
    expect(complete).not.toHaveBeenCalled();

    // 补上出版社后按钮立即可用（判定用草稿，不等保存）。
    fireEvent.change(screen.getByLabelText('期刊或出版社'), { target: { value: '示例出版社' } });
    expect(saveButton().disabled).toBe(false);
    fireEvent.click(saveButton());

    // 保存 = updateDocument 写回题录（creators 同步），然后用同一批选择继续提交。
    await waitFor(() => expect(updateDocument).toHaveBeenCalledTimes(1));
    expect(updateDocument).toHaveBeenCalledWith('doc-book', {
      year: '2020',
      publication: '示例出版社',
      volume: undefined,
      issue: undefined,
      pageRange: undefined,
      doi: undefined,
      creators: [{ family: '张三', role: 'author' }]
    });
    await waitFor(() =>
      expect(complete).toHaveBeenCalledWith('request-1', {
        documentIds: ['doc-book'],
        acceptedItems: [
          { documentId: 'doc-book', locator: { label: 'page', value: '45-46' } }
        ],
        styleId: 'gbt-numeric',
        locale: '',
        autoBibliography: true,
        useJournalAbbreviations: false
      })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('题录齐全时不开完善题录，直接提交', async () => {
    const paper = makeDocument({
      id: 'doc-paper',
      name: '题录齐全的论文.pdf',
      docType: 'article-journal',
      docCategory: 'paper',
      publication: '示例法学集刊',
      year: '2021',
      pageRange: '1-20'
    });
    const { api, complete, updateDocument } = makeApi([paper]);
    render(<WordAddinPickOverlay api={api} pollIntervalMs={10} />);

    await pickAndSubmit(['题录齐全的论文']);

    await waitFor(() =>
      expect(complete).toHaveBeenCalledWith('request-1', {
        documentIds: ['doc-paper'],
        acceptedItems: [{ documentId: 'doc-paper' }],
        styleId: 'gbt-numeric',
        locale: '',
        autoBibliography: true,
        useJournalAbbreviations: false
      })
    );
    expect(screen.queryByRole('dialog', { name: '完善题录' })).toBeNull();
    expect(updateDocument).not.toHaveBeenCalled();
  });

  it('多条未就绪：逐条排队补全，全部补齐后才一次性提交', async () => {
    const book = makeDocument({ id: 'doc-book', name: '缺出版社的著作.pdf', publication: '' });
    const paper = makeDocument({
      id: 'doc-paper',
      name: '缺页码的论文.pdf',
      docType: 'article-journal',
      docCategory: 'paper',
      publication: '示例法学集刊',
      year: '2021',
      pageRange: ''
    });
    const { api, complete, updateDocument } = makeApi([book, paper]);
    render(<WordAddinPickOverlay api={api} pollIntervalMs={10} />);

    // 著作页码在题录补全前就填好：补完题录、切回选择器后必须保留。
    fireEvent.click(await screen.findByLabelText(/缺出版社的著作/));
    fireEvent.click(screen.getByLabelText(/缺页码的论文/));
    fireEvent.change(screen.getByLabelText('引用页码：缺出版社的著作.pdf'), {
      target: { value: '45-46' }
    });
    fireEvent.click(screen.getByRole('button', { name: '插入选中（2）' }));

    // 队首是著作：缺出版社，并显示队列位置。
    expect(await screen.findByText(/缺出版社的著作/)).toBeTruthy();
    expect(screen.getByText(/还缺 刊名 \/ 出版社/)).toBeTruthy();
    expect(screen.getByText(/第 1\/2 条/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('期刊或出版社'), { target: { value: '示例出版社' } });
    fireEvent.click(saveButton());

    // 第一条补完后自动切到第二条（缺页码），此时还不能提交。
    expect(await screen.findByText(/缺页码的论文/)).toBeTruthy();
    expect(screen.getByText(/还缺 页码/)).toBeTruthy();
    expect(screen.getByText(/第 2\/2 条/)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
    expect(complete).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('页码范围'), { target: { value: '88-96' } });
    fireEvent.click(saveButton());

    await waitFor(() => expect(updateDocument).toHaveBeenCalledTimes(2));
    expect(updateDocument).toHaveBeenLastCalledWith('doc-paper', {
      year: '2021',
      publication: '示例法学集刊',
      volume: undefined,
      issue: undefined,
      pageRange: '88-96',
      doi: undefined,
      creators: [{ family: '张三', role: 'author' }]
    });
    await waitFor(() =>
      expect(complete).toHaveBeenCalledWith('request-1', {
        documentIds: ['doc-book', 'doc-paper'],
        acceptedItems: [
          { documentId: 'doc-book', locator: { label: 'page', value: '45-46' } },
          { documentId: 'doc-paper' }
        ],
        styleId: 'gbt-numeric',
        locale: '',
        autoBibliography: true,
        useJournalAbbreviations: false
      })
    );
  });

  it('取消完善题录只回到选择器：请求不取消、已选文献保留', async () => {
    const book = makeDocument({ id: 'doc-book', name: '缺出版社的著作.pdf', publication: '' });
    const { api, complete, updateDocument } = makeApi([book]);
    render(<WordAddinPickOverlay api={api} pollIntervalMs={10} />);

    await pickAndSubmit(['缺出版社的著作']);
    expect(await screen.findByRole('dialog', { name: '完善题录' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '取消' }));

    // 回到选择器：选择还在（已选 1 篇），请求仍 pending，没有被取消。
    expect(await screen.findByRole('dialog', { name: 'Word 插入引用' })).toBeTruthy();
    expect(screen.getByText('已选 1 篇：')).toBeTruthy();
    expect(complete).not.toHaveBeenCalled();
    expect(updateDocument).not.toHaveBeenCalled();
    expect(api.cancelWordAddinRequest).not.toHaveBeenCalled();
  });

  it('译本缺译者：译者字段必填，补齐时按 translator 角色写回 creators', async () => {
    const translation = makeDocument({
      id: 'doc-translation',
      name: '某译本.pdf',
      author: '张三译',
      creators: [{ family: '张三译', role: 'author' }],
      publication: '示例出版社',
      year: '2020'
    });
    const { api, updateDocument } = makeApi([translation]);
    render(<WordAddinPickOverlay api={api} pollIntervalMs={10} />);

    await pickAndSubmit(['某译本']);
    expect(await screen.findByText(/还缺 译者/)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('译者'), { target: { value: '王五' } });
    expect(saveButton().disabled).toBe(false);
    fireEvent.click(saveButton());

    await waitFor(() =>
      expect(updateDocument).toHaveBeenCalledWith('doc-translation', {
        year: '2020',
        publication: '示例出版社',
        volume: undefined,
        issue: undefined,
        pageRange: undefined,
        doi: undefined,
        creators: [
          { family: '张三译', role: 'author' },
          { family: '王五', role: 'translator' }
        ]
      })
    );
  });
});
