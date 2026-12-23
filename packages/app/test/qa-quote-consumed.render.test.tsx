// @vitest-environment happy-dom
import { useState, type JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RuntimeAdapter } from '@studianda/host';
import { QaChatPanel } from '../src/QaChatPanel.js';
import { dismissAgentSetup, saveRuntimePreference } from '../src/agent-access/labels.js';
import type { ReadingContext } from '../src/reading-context-prefix.js';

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

const QUOTE = '这是一段用于测试的虚构选文：验证发送后选文卡不再保留。';

/** 用一层壳模拟阅读器：选文随消息发出后清掉 context.quote，重新划选同一段文字时再写回。 */
function Harness({
  adapter,
  onConsumed
}: {
  adapter: RuntimeAdapter;
  onConsumed: () => void;
}): JSX.Element {
  const [context, setContext] = useState<ReadingContext>({
    documentId: 'doc-1',
    name: '示例文献',
    page: 3,
    quote: QUOTE
  });
  return (
    <>
      <button
        type="button"
        onClick={() => setContext((current) => ({ ...current, quote: QUOTE }))}
      >
        重新选文
      </button>
      <button type="button" onClick={() => setContext((current) => ({ ...current, page: 4 }))}>
        翻页
      </button>
      <QaChatPanel
        adapter={adapter}
        context={context}
        onQuoteConsumed={() => {
          onConsumed();
          setContext((current) => (current.quote ? { ...current, quote: '' } : current));
        }}
      />
    </>
  );
}

function makeAdapter(prompts: string[]) {
  return {
    getModelCatalog: vi.fn(async () => ({ ok: true, catalog: { providers: [], profiles: [], bindings: {} } })),
    getPiStatus: vi.fn(async () => ({ ok: true, info: { version: '0.0.0-test' } })),
    getAgentConnectionState: vi.fn(async () => null),
    connectPi: vi.fn(async () => ({ ok: true, message: '已连接', sessionId: 'sess-1' })),
    promptPi: vi.fn(async (message: string) => {
      prompts.push(message);
      return { ok: true, text: '这是示例回答。' };
    }),
    onPiUpdate: vi.fn(() => () => {}),
    cancelPi: vi.fn(async () => ({ ok: true, message: '' })),
    disconnectPi: vi.fn(async () => ({ ok: true, message: '' })),
    generateSessionTitle: vi.fn(async () => ({ ok: true, title: '测试会话' }))
  } as unknown as RuntimeAdapter;
}

function quoteCard(): Element | null {
  return document.querySelector('.kr-qa__quote-pop');
}

describe('选文卡生命周期（方案 B：发送后不保留在输入框上方）', () => {
  it('发送后收起选文卡、不随下一条追问重发；重新选中同一段文字时再次出现', async () => {
    const prompts: string[] = [];
    const onConsumed = vi.fn();
    const adapter = makeAdapter(prompts);
    render(<Harness adapter={adapter} onConsumed={onConsumed} />);
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    await screen.findByRole('button', { name: '发送' });

    // 发送前：选文卡在输入框上方可见。
    expect(quoteCard()).toBeTruthy();
    expect(quoteCard()!.textContent).toContain(QUOTE);

    const textarea = document.querySelector('.kr-qa__input') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '第一问' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(prompts).toHaveLength(1));
    // 第一条提示词带着选文。
    expect(prompts[0]).toContain('第一问');
    expect(prompts[0]).toContain(`选中文本：「${QUOTE}」`);
    // 发送后：选文卡立即收起，上层选文上下文被消费；用户气泡里保留「引用原文」记录。
    await waitFor(() => expect(quoteCard()).toBeNull());
    expect(onConsumed).toHaveBeenCalledTimes(1);
    const bubbleQuote = document.querySelector('.kr-qa__bubble-quote');
    expect(bubbleQuote?.textContent).toContain(QUOTE);

    // 等本轮结束（发送按钮恢复可用），再发第二条追问。
    await waitFor(() => {
      const button = screen.getByRole('button', { name: '发送' }) as HTMLButtonElement;
      expect(button.disabled).toBe(true); // 输入框为空时发送按钮禁用（未在生成中）
    });
    fireEvent.change(textarea, { target: { value: '第二问' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(prompts).toHaveLength(2));
    // 第二条追问不再自动携带同一段选文，也没有再次触发消费。
    expect(prompts[1]).toContain('第二问');
    expect(prompts[1]).not.toContain(QUOTE);
    expect(prompts[1]).not.toContain('选中文本');
    expect(onConsumed).toHaveBeenCalledTimes(1);
    expect(quoteCard()).toBeNull();
    // 只有第一条用户消息带选文引用块。
    expect(document.querySelectorAll('.kr-qa__bubble-quote')).toHaveLength(1);

    // 同一页重新选中同一段文字（quote 从空变为文本）→ 选文卡再次出现。
    fireEvent.click(screen.getByRole('button', { name: '重新选文' }));
    await waitFor(() => expect(quoteCard()).toBeTruthy());
    expect(quoteCard()!.textContent).toContain(QUOTE);

    // 点 × 关闭也视为放弃本次选文：卡片消失并通知上层清空。
    fireEvent.click(screen.getByRole('button', { name: '关闭引用原文' }));
    await waitFor(() => expect(quoteCard()).toBeNull());
    expect(onConsumed).toHaveBeenCalledTimes(2);

    // 再次选中同一段文字仍能重新打开（不会因为文案相同而失效）。
    fireEvent.click(screen.getByRole('button', { name: '重新选文' }));
    await waitFor(() => expect(quoteCard()).toBeTruthy());
  });
});
