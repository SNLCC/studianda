// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RuntimeAdapter } from '@studianda/host';
import type { ApiClient } from '@studianda/api-client';
import { QaChatPanel } from '../src/QaChatPanel.js';
import { dismissAgentSetup, saveRuntimePreference } from '../src/agent-access/labels.js';

beforeEach(() => {
  try { window.localStorage.clear(); } catch { /* ignore */ }
  saveRuntimePreference('pi');
  dismissAgentSetup();
});
afterEach(cleanup);

function makeAdapter() {
  const adapter = {
    getModelCatalog: vi.fn(async () => ({ ok: true, catalog: { providers: [], profiles: [], bindings: {} } })),
    getPiStatus: vi.fn(async () => ({ ok: true, info: { version: '0.0.0-test' } })),
    getAgentConnectionState: vi.fn(async () => null),
    connectPi: vi.fn(async () => ({ ok: true, message: '已连接', sessionId: 'sess-ref' })),
    promptPi: vi.fn(async () => ({ ok: true, text: '好的。' })),
    onPiUpdate: vi.fn(() => () => {}),
    cancelPi: vi.fn(async () => ({ ok: true, message: '' })),
    disconnectPi: vi.fn(async () => ({ ok: true, message: '' })),
    generateSessionTitle: vi.fn(async () => ({ ok: true, title: '引用测试' }))
  } as unknown as RuntimeAdapter;
  return adapter;
}

function makeApi() {
  const docs = [
    { id: 'doc-1', name: '文献一' },
    { id: 'doc-2', name: '文献二' }
  ];
  const annotations = Array.from({ length: 6 }, (_, index) => ({
    id: `ann-${index}`,
    documentId: 'doc-1',
    page: index + 1,
    quote: `批注截选${index}`,
    content: `批注正文${index}`,
    rects: '[]',
    color: 'yellow',
    style: 'highlight',
    created: `2026-12-22T0${index}:00:00.000Z`
  }));
  const notes = Array.from({ length: 6 }, (_, index) => ({
    id: `note-${index}`,
    documentId: 'doc-1',
    page: index + 1,
    quote: '',
    content: `笔记正文${index}`,
    created: `2026-12-22T0${index}:30:00.000Z`
  }));
  const reportSummary = {
    slug: 'report-1',
    documentId: 'doc-1',
    title: '测试论文拆解',
    authors: '测试作者',
    year: '2026',
    venue: '',
    boundary: 'single',
    status: 'ok',
    lowDecomposability: false,
    articleScore: 8,
    slotCount: 2,
    revision: 'r1',
    parserVersion: 'p1',
    origin: 'agent',
    agentName: 'pi',
    generatedOn: '2026-12-22T00:00:00.000Z',
    tags: []
  };
  const reportDetail = {
    ...reportSummary,
    content: '# 测试论文拆解\n拆解正文内容',
    path: 'structure/report-1.md',
    fileStamp: 'stamp'
  };
  const modelSummary = {
    id: 'model-1',
    typeName: '测试结构模型',
    kind: 'type',
    version: 2,
    sampleSize: 4,
    generatedOn: '2026-12-22T00:00:00.000Z',
    path: 'structure/models/model-1.md'
  };
  const writingSummary = {
    id: 'writing-1',
    title: '测试稿件',
    styleId: 'apa',
    templateId: null,
    revision: 1,
    created: '2026-12-22T00:00:00.000Z',
    updated: '2026-12-22T01:00:00.000Z',
    migrated: false
  };
  const writingManuscript = {
    id: 'writing-1',
    revision: 1,
    createdAt: '2026-12-22T00:00:00.000Z',
    updatedAt: '2026-12-22T01:00:00.000Z',
    meta: { title: '测试稿件' },
    settings: {},
    body: [
      { id: 'h1', type: 'heading', level: 1, content: [{ type: 'text', text: '测试稿件' }] },
      { id: 'p1', type: 'paragraph', content: [{ type: 'text', text: '稿件的正文内容。' }] }
    ],
    notes: {},
    assets: [],
    aiStatement: null
  };
  const standalone = [
    {
      id: 'stand-1',
      documentId: '',
      page: 0,
      quote: '',
      content: '独立笔记一',
      created: '2026-12-22T02:00:00.000Z'
    }
  ];
  const api = {
    listDocuments: vi.fn(async () => docs),
    listAnnotations: vi.fn(async (docId: string) =>
      docId === 'doc-1'
        ? annotations
        : [{ ...annotations[0], id: 'ann-b1', documentId: 'doc-2', quote: '文献二批注', content: '来自第二篇' }]
    ),
    listNotes: vi.fn(async (docId: string) =>
      docId === 'doc-1'
        ? notes
        : [{ ...notes[0], id: 'note-b1', documentId: 'doc-2', content: '文献二笔记' }]
    ),
    listStandaloneNotes: vi.fn(async () => standalone),
    listStructureReports: vi.fn(async () => [reportSummary]),
    getStructureReport: vi.fn(async () => reportDetail),
    listStructureModels: vi.fn(async () => [modelSummary]),
    getStructureModel: vi.fn(async () => ({ id: 'model-1', content: '# 测试结构模型\n模型正文内容', path: 'm.md' })),
    listArgumentRecords: vi.fn(async () => []),
    listArgumentClusters: vi.fn(async () => []),
    listArgumentRoutes: vi.fn(async () => []),
    listIdeas: vi.fn(async () => ({
      items: [{
        id: 'idea-1',
        documentId: '',
        page: 0,
        quote: '',
        content: '一个可以引用的灵感',
        kind: 'idea',
        created: '2026-12-22T03:00:00.000Z'
      }],
      counts: { inbox: 1, developing: 0, adopted: 0, shelved: 0 }
    })),
    listWritings: vi.fn(async () => [writingSummary]),
    getWriting: vi.fn(async () => ({ manuscript: writingManuscript })),
    getWebSearchConfig: vi.fn(async () => ({ enabled: false, provider: 'deepseek', base_url: '', max_results: 8, send_original_question: true, native: false, has_key: false })),
    getChatHistory: vi.fn(async () => ({ messages: [] })),
    appendChatHistory: vi.fn(async () => ({ ok: true })),
    setAgentTurnContext: vi.fn(async () => ({ ok: true }))
  } as unknown as ApiClient;
  return api;
}

async function typeAt(textarea: HTMLTextAreaElement): Promise<void> {
  fireEvent.change(textarea, { target: { value: '@' } });
}

describe('Agent 输入框 @ 引用', () => {
  it('阅读伙伴输入 @ 显示本文最新批注/笔记，可多选、点块看详情并取消', async () => {
    const adapter = makeAdapter();
    const api = makeApi();
    render(
      <QaChatPanel
        adapter={adapter}
        api={api}
        context={{ documentId: 'doc-1', name: '文献一', page: 1, quote: '' }}
        documentNames={{ 'doc-1': '文献一', 'doc-2': '文献二' }}
        referenceVariant="reader"
      />
    );
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    const textarea = document.querySelector('.kr-qa__input') as HTMLTextAreaElement;
    await typeAt(textarea);
    expect(textarea.value).toBe('');
    expect(await screen.findByText('引用本文批注与笔记')).toBeTruthy();
    // 最新 5 条优先：第 0 条（最旧）不在快捷面板，最新批注与笔记都出现。
    await screen.findByText('批注截选5');
    expect(screen.queryByText('批注截选0')).toBeNull();
    expect(screen.getByText('笔记正文5')).toBeTruthy();

    fireEvent.click(screen.getByText('批注截选5').closest('button')!);
    fireEvent.click(screen.getByText('笔记正文5').closest('button')!);
    await waitFor(() => expect(document.querySelectorAll('.kr-qa__ref-chip')).toHaveLength(2));
    expect(document.querySelector('.kr-qa__refs')?.textContent).toContain('批注截选5');
    expect(document.querySelector('.kr-qa__refs')?.textContent).toContain('笔记正文5');

    fireEvent.click(document.querySelector('.kr-qa__ref-chip') as HTMLElement);
    const detail = await screen.findByRole('dialog', { name: /引用详情/ });
    expect(detail.textContent).toContain('批注正文5');
    fireEvent.click(screen.getByRole('button', { name: '取消引用' }));
    await waitFor(() => expect(document.querySelectorAll('.kr-qa__ref-chip')).toHaveLength(1));

    fireEvent.change(document.querySelector('.kr-qa__input') as HTMLTextAreaElement, {
      target: { value: '请结合剩下的引用回答' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(adapter.promptPi).toHaveBeenCalledTimes(1));
    const prompt = (adapter.promptPi as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![0] as string;
    expect(prompt).toContain('【用户本轮通过 @ 显式引用的材料】');
    expect(prompt).toContain('笔记正文5');
    expect(prompt).not.toContain('批注正文5');
  });

  it('「更多」弹窗可切换文献、使用独立笔记页签，并保留已选条目', async () => {
    const adapter = makeAdapter();
    const api = makeApi();
    render(
      <QaChatPanel
        adapter={adapter}
        api={api}
        context={{ documentId: 'doc-1', name: '文献一', page: 1, quote: '' }}
        documentNames={{ 'doc-1': '文献一', 'doc-2': '文献二' }}
        referenceVariant="reader"
      />
    );
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    await typeAt(document.querySelector('.kr-qa__input') as HTMLTextAreaElement);
    fireEvent.click(await screen.findByRole('button', { name: /更多（全部批注/ }));
    const dialog = await screen.findByRole('dialog', { name: '引用批注和笔记' });
    expect(dialog.textContent).toContain('批注');
    await screen.findByText('批注截选0');
    fireEvent.change(screen.getByLabelText('选择要引用的文献'), { target: { value: 'doc-2' } });
    expect(await screen.findByText('文献二批注')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '独立笔记' }));
    const standaloneRows = await screen.findAllByText('独立笔记一');
    fireEvent.click(standaloneRows[0]!.closest('button')!);
    await waitFor(() => expect(document.querySelectorAll('.kr-qa__ref-chip')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: '完成' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '引用批注和笔记' })).toBeNull());
    expect(document.querySelector('.kr-qa__refs')?.textContent).toContain('独立笔记一');
  });

  it('写作助手 @ 显示四类材料；结构拆解/模型可多选并随问题发给模型', async () => {
    const adapter = makeAdapter();
    const api = makeApi();
    render(
      <QaChatPanel
        adapter={adapter}
        api={api}
        context={null}
        documentNames={{ 'doc-1': '文献一' }}
        referenceVariant="writing"
      />
    );
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    const textarea = document.querySelector('.kr-qa__input') as HTMLTextAreaElement;
    await typeAt(textarea);
    expect(screen.getByRole('button', { name: /结构模型/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /论证模型/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /灵感/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /批注和笔记/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^稿件/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /结构模型/ }));
    const dialog = await screen.findByRole('dialog', { name: '引用结构模型' });
    expect(dialog.textContent).toContain('拆解');
    expect(await screen.findByText('测试论文拆解')).toBeTruthy();
    fireEvent.click(screen.getByText('测试论文拆解').closest('button')!);
    await waitFor(() => expect(document.querySelector('.kr-qa__refs')?.textContent).toContain('测试论文拆解'));
    fireEvent.click(screen.getByRole('tab', { name: '模型' }));
    expect(await screen.findByText('测试结构模型')).toBeTruthy();
    fireEvent.click(screen.getByText('测试结构模型').closest('button')!);
    await waitFor(() => expect(document.querySelectorAll('.kr-qa__ref-chip')).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: '完成' }));

    fireEvent.change(document.querySelector('.kr-qa__input') as HTMLTextAreaElement, {
      target: { value: '请结合引用材料回答' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(adapter.promptPi).toHaveBeenCalledTimes(1));
    const prompt = (adapter.promptPi as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![0] as string;
    expect(prompt).toContain('【用户本轮通过 @ 显式引用的材料】');
    expect(prompt).toContain('# 测试结构模型');
    expect(prompt).toContain('拆解正文内容');
    await waitFor(() => expect(document.querySelectorAll('.kr-qa__ref-chip')).toHaveLength(0));
  });

  it('研究助手 @ 额外提供「稿件」分类并可带入稿件正文', async () => {
    const adapter = makeAdapter();
    const api = makeApi();
    render(
      <QaChatPanel
        adapter={adapter}
        api={api}
        context={null}
        documentNames={{ 'doc-1': '文献一' }}
        referenceVariant="research"
      />
    );
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    await typeAt(document.querySelector('.kr-qa__input') as HTMLTextAreaElement);
    const writingCategory = screen.getByRole('button', { name: /^稿件/ });
    fireEvent.click(writingCategory);
    expect(await screen.findByRole('dialog', { name: '引用稿件' })).toBeTruthy();
    expect(await screen.findByText('测试稿件')).toBeTruthy();
    fireEvent.click(screen.getByText('测试稿件').closest('button')!);
    await waitFor(() => expect(document.querySelector('.kr-qa__refs')?.textContent).toContain('测试稿件'));
    fireEvent.click(screen.getByRole('button', { name: '完成' }));
    fireEvent.click(document.querySelector('.kr-qa__ref-chip') as HTMLElement);
    const detail = await screen.findByRole('dialog', { name: /引用详情/ });
    expect(detail.textContent).toContain('稿件的正文内容');
  });

  it('写作助手「批注和笔记」与「灵感」分类弹窗可选择文献条目和灵感', async () => {
    const adapter = makeAdapter();
    const api = makeApi();
    render(
      <QaChatPanel
        adapter={adapter}
        api={api}
        context={null}
        documentNames={{ 'doc-1': '文献一', 'doc-2': '文献二' }}
        referenceVariant="writing"
      />
    );
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    const textarea = document.querySelector('.kr-qa__input') as HTMLTextAreaElement;
    await typeAt(textarea);
    fireEvent.click(screen.getByRole('button', { name: /批注和笔记/ }));
    expect(await screen.findByRole('dialog', { name: '引用批注和笔记' })).toBeTruthy();
    await screen.findByText('批注截选5');
    fireEvent.click(screen.getByText('批注截选5').closest('button')!);
    await waitFor(() => expect(document.querySelector('.kr-qa__refs')?.textContent).toContain('批注截选5'));
    fireEvent.click(screen.getByRole('button', { name: '完成' }));

    await typeAt(document.querySelector('.kr-qa__input') as HTMLTextAreaElement);
    fireEvent.click(screen.getByRole('button', { name: /灵感/ }));
    expect(await screen.findByRole('dialog', { name: '引用灵感' })).toBeTruthy();
    const ideaRows = await screen.findAllByText('一个可以引用的灵感');
    fireEvent.click(ideaRows[0]!.closest('button')!);
    await waitFor(() => expect(document.querySelectorAll('.kr-qa__ref-chip')).toHaveLength(2));
    expect(document.querySelector('.kr-qa__refs')?.textContent).toContain('一个可以引用的灵感');
  });

  it('外部（批注/笔记卡片「提问」）预置的引用直接显示为输入框条目块', async () => {
    const adapter = makeAdapter();
    const onSeedConsumed = vi.fn();
    render(
      <QaChatPanel
        adapter={adapter}
        context={{ documentId: 'doc-1', name: '文献一', page: 2, quote: '' }}
        referenceVariant="reader"
        seedReferences={[{
          key: 'note:seed-1',
          kind: 'note',
          id: 'seed-1',
          title: '预置笔记',
          subtitle: '文献一 · 第 2 页',
          content: '预置的笔记正文',
          documentId: 'doc-1',
          page: 2
        }]}
        onReferenceSeedConsumed={onSeedConsumed}
      />
    );
    await waitFor(() => expect(document.querySelector('.kr-qa__refs')?.textContent).toContain('预置笔记'));
    expect(onSeedConsumed).toHaveBeenCalled();
    fireEvent.click(document.querySelector('.kr-qa__ref-chip') as HTMLElement);
    const detail = await screen.findByRole('dialog', { name: '引用详情：预置笔记' });
    expect(detail.textContent).toContain('预置的笔记正文');
  });
});
