// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RuntimeAdapter } from '@studianda/host';
import { QaChatPanel } from '../src/QaChatPanel.js';
import { dismissAgentSetup, saveRuntimePreference } from '../src/agent-access/labels.js';

beforeEach(() => {
  try {
    window.localStorage.clear();
  } catch {
    /* ignore */
  }
  saveRuntimePreference('pi');
  dismissAgentSetup();
});
afterEach(cleanup);

function makeAdapter(options: {
  prompt: () => Promise<{ ok: boolean; text?: string; message?: string }>;
  classifyAnswerMode?: (question: string, signals: Record<string, boolean>) => Promise<unknown>;
}) {
  let listeners: Array<(event: unknown) => void> = [];
  const adapter = {
    getModelCatalog: vi.fn(async () => ({ ok: true, catalog: { providers: [], profiles: [], bindings: {} } })),
    getPiStatus: vi.fn(async () => ({ ok: true, info: { version: '0.0.0-test' } })),
    getAgentConnectionState: vi.fn(async () => null),
    connectPi: vi.fn(async () => ({ ok: true, message: '已连接', sessionId: 'sess-reading-ledger' })),
    promptPi: vi.fn(() => options.prompt()),
    onPiUpdate: vi.fn((listener: (event: unknown) => void) => {
      listeners.push(listener);
      return () => {
        listeners = listeners.filter((item) => item !== listener);
      };
    }),
    cancelPi: vi.fn(async () => ({ ok: true, message: '' })),
    disconnectPi: vi.fn(async () => ({ ok: true, message: '' })),
    generateSessionTitle: vi.fn(async () => ({ ok: true, title: '测试会话' })),
    ...(options.classifyAnswerMode ? { classifyAnswerMode: options.classifyAnswerMode } : {})
  } as unknown as RuntimeAdapter;
  return {
    adapter,
    emit: (event: unknown) => {
      for (const listener of [...listeners]) listener(event);
    }
  };
}

async function sendQuestion(question: string): Promise<void> {
  await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeTruthy());
  const textarea = document.querySelector('.kr-qa__input') as HTMLTextAreaElement;
  fireEvent.change(textarea, { target: { value: question } });
  fireEvent.click(screen.getByRole('button', { name: '发送' }));
}

const readingContext = { documentId: 'doc-1', name: 'TEST-DOCUMENT-TITLE-PLACEHOLDER', page: 12, quote: '' };

describe('QaChatPanel：范围策略与页码弱引用账本', () => {
  it('auto 分类返回合法 contextScope 时写入策略文案；前缀不再带无条件全文提示', async () => {
    const classify = vi.fn(async () => ({ ok: true, mode: 'source-first', reason: '模型判定', contextScope: 'page' }));
    const { adapter } = makeAdapter({
      classifyAnswerMode: classify,
      prompt: async () => ({ ok: true, text: '好的。' })
    });
    render(<QaChatPanel adapter={adapter} context={readingContext} />);
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    // 问题里有「比较」，规则会判 cross；模型合法给出 page 时应以模型结果为准。
    await sendQuestion('比较这几篇论文的 TEST-TOPIC-PLACEHOLDER');
    await waitFor(() => expect(adapter.promptPi).toHaveBeenCalled());
    const prompt = (adapter.promptPi as unknown as { mock: { calls: Array<[string]> } }).mock.calls[0]![0];
    expect(prompt).toContain('documentId: doc-1');
    expect(prompt).toContain('第 12 页');
    expect(prompt).not.toContain('问题可能需要查阅全文');
    expect(prompt).toContain('【阅读范围建议：页内 / 当前页】');
    expect(prompt).toContain('无需额外许可');
    expect(prompt).toContain('第 A–B 页');
  });

  it('分类返回非法 contextScope 时按规则兜底（比较问题 → 跨篇）', async () => {
    const classify = vi.fn(async () => ({ ok: true, mode: 'source-first', reason: '模型判定', contextScope: 'global' }));
    const { adapter } = makeAdapter({
      classifyAnswerMode: classify,
      prompt: async () => ({ ok: true, text: '好的。' })
    });
    render(<QaChatPanel adapter={adapter} context={readingContext} />);
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    await sendQuestion('比较这几篇论文的 TEST-TOPIC-PLACEHOLDER');
    await waitFor(() => expect(adapter.promptPi).toHaveBeenCalled());
    const prompt = (adapter.promptPi as unknown as { mock: { calls: Array<[string]> } }).mock.calls[0]![0];
    expect(prompt).toContain('【阅读范围建议：跨篇 / 比较】');
    expect(prompt).toContain('可主动检索并读取多篇文献的相关页');
    expect(prompt).not.toContain('问题可能需要查阅全文');
  });

  it('分类失败/抛错时规则兜底（页内问题 → 页内）', async () => {
    const classify = vi.fn(async () => { throw new Error('classifier unavailable'); });
    const { adapter } = makeAdapter({
      classifyAnswerMode: classify,
      prompt: async () => ({ ok: true, text: '好的。' })
    });
    render(<QaChatPanel adapter={adapter} context={readingContext} />);
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    await sendQuestion('这页说了什么？');
    await waitFor(() => expect(adapter.promptPi).toHaveBeenCalled());
    const prompt = (adapter.promptPi as unknown as { mock: { calls: Array<[string]> } }).mock.calls[0]![0];
    expect(prompt).toContain('【阅读范围建议：页内 / 当前页】');
    expect(prompt).toContain('先使用已给的阅读上下文');
  });

  it('library.pages 工具事件记入本轮已读页：弱引用页码已读时不误报，并展示弱引用摘要', async () => {
    let resolvePrompt: (value: { ok: boolean; text?: string }) => void = () => undefined;
    const pending = new Promise<{ ok: boolean; text?: string }>((resolve) => {
      resolvePrompt = resolve;
    });
    const { adapter, emit } = makeAdapter({ prompt: () => pending });
    render(<QaChatPanel adapter={adapter} context={readingContext} />);
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    await sendQuestion('TEST-QUESTION-PLACEHOLDER-001？');
    await waitFor(() => expect(adapter.promptPi).toHaveBeenCalled());
    emit({
      type: 'tool_execution_end',
      toolCallId: 'call-pages',
      toolName: 'library',
      args: { action: 'pages', documentId: 'doc-1', page: 3 },
      result: {
        isError: false,
        content: [{
          type: 'text',
          text: JSON.stringify({
            documentId: 'doc-1',
            pages: [{ page: 3, text: 'TEST-CLAIM-PLACEHOLDER-001。', textSource: 'native' }]
          })
        }]
      }
    });
    resolvePrompt({ ok: true, text: 'TEST-CLAIM-PLACEHOLDER-001（第 3 页）。' });
    expect(await screen.findByText(/弱引用 1 处（页码标注，未计入严格覆盖率）/)).toBeTruthy();
    expect(screen.queryByText(/未见来源/)).toBeNull();
    expect(screen.queryByText(/页码未在读取记录中/)).toBeNull();
  });

  it('有阅读上下文但本轮/会话未读该页：弱引用保留，并提示页码不在读取记录中', async () => {
    const { adapter } = makeAdapter({
      prompt: async () => ({ ok: true, text: 'TEST-CLAIM-PLACEHOLDER-001（第 5 页）。' })
    });
    render(<QaChatPanel adapter={adapter} context={readingContext} />);
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    await sendQuestion('TEST-QUESTION-PLACEHOLDER-001？');
    expect(await screen.findByText(/1 处页码未在读取记录中/)).toBeTruthy();
    expect(screen.getByText(/弱引用 1 处/)).toBeTruthy();
    // 只提示，不改写回答原文。
    expect(document.body.textContent).toContain('TEST-CLAIM-PLACEHOLDER-001（第 5 页）。');
    expect(screen.queryByText(/未见来源/)).toBeNull();
  });

  it('没有阅读上下文且无读取记录（旧/非阅读入口）时不产生 page_not_read 误报', async () => {
    const { adapter } = makeAdapter({
      prompt: async () => ({ ok: true, text: 'TEST-CLAIM-PLACEHOLDER-001（第 5 页）。' })
    });
    render(<QaChatPanel adapter={adapter} context={null} />);
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    await sendQuestion('TEST-QUESTION-PLACEHOLDER-001？');
    expect(await screen.findByText(/弱引用 1 处/)).toBeTruthy();
    expect(screen.queryByText(/页码未在读取记录中/)).toBeNull();
    expect(screen.queryByText(/未见来源/)).toBeNull();
  });

  it('跨轮合入会话已读页：前一轮读过第 3 页，本轮未再调工具时弱引用不误报', async () => {
    let resolveFirst: (value: { ok: boolean; text?: string }) => void = () => undefined;
    const first = new Promise<{ ok: boolean; text?: string }>((resolve) => {
      resolveFirst = resolve;
    });
    let call = 0;
    const { adapter, emit } = makeAdapter({
      prompt: () => {
        call += 1;
        return call === 1 ? first : Promise.resolve({ ok: true, text: 'TEST-CLAIM-PLACEHOLDER-001（第 3 页）。' });
      }
    });
    render(<QaChatPanel adapter={adapter} context={readingContext} />);
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    await sendQuestion('第一问：TEST-QUESTION-PLACEHOLDER-001？');
    await waitFor(() => expect(adapter.promptPi).toHaveBeenCalledTimes(1));
    emit({
      type: 'tool_execution_end',
      toolCallId: 'call-pages-first-turn',
      toolName: 'library',
      args: { action: 'pages', documentId: 'doc-1', page: 3 },
      result: {
        isError: false,
        content: [{
          type: 'text',
          text: JSON.stringify({ documentId: 'doc-1', pages: [{ page: 3, text: 'TEST-CLAIM-PLACEHOLDER-001。', textSource: 'native' }] })
        }]
      }
    });
    resolveFirst({ ok: true, text: '好的。' });
    // 生成结束后按钮 aria-label 从「停止生成」恢复为「发送」。
    await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeTruthy());
    await sendQuestion('第二问：TEST-QUESTION-PLACEHOLDER-001？');
    expect(await screen.findByText(/弱引用 1 处（页码标注，未计入严格覆盖率）/)).toBeTruthy();
    expect(screen.queryByText(/页码未在读取记录中/)).toBeNull();
  });

  it('实际随提示词附带选文时，选文所在页记入已读，弱引用该页不报未读', async () => {
    const { adapter } = makeAdapter({
      prompt: async () => ({ ok: true, text: 'TEST-CLAIM-PLACEHOLDER-001（第 12 页）。' })
    });
    render(
      <QaChatPanel
        adapter={adapter}
        context={{ ...readingContext, quote: 'TEST-QUOTE-PLACEHOLDER-001' }}
      />
    );
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    await waitFor(() => expect(document.querySelector('.kr-qa__quote-pop')).toBeTruthy());
    await sendQuestion('这段的TEST-QUESTION-PLACEHOLDER-001？');
    await waitFor(() => expect(adapter.promptPi).toHaveBeenCalled());
    const prompt = (adapter.promptPi as unknown as { mock: { calls: Array<[string]> } }).mock.calls[0]![0];
    expect(prompt).toContain('选中文本：「TEST-QUOTE-PLACEHOLDER-001」');
    expect(await screen.findByText(/弱引用 1 处/)).toBeTruthy();
    expect(screen.queryByText(/页码未在读取记录中/)).toBeNull();
  });
});
