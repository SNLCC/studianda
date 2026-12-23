// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RuntimeAdapter } from '@studianda/host';
import { QaChatPanel } from '../src/QaChatPanel.js';
import { dismissAgentSetup, saveRuntimePreference } from '../src/agent-access/labels.js';

beforeEach(() => {
  try { window.localStorage.clear(); } catch { /* ignore */ }
  saveRuntimePreference('pi');
  dismissAgentSetup();
});
afterEach(cleanup);

async function sendQuestion(question: string): Promise<void> {
  await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeTruthy());
  const textarea = document.querySelector('.kr-qa__input') as HTMLTextAreaElement;
  fireEvent.change(textarea, { target: { value: question } });
  fireEvent.click(screen.getByRole('button', { name: '发送' }));
}

describe('阅读伙伴：跨轮引用锚点保留', () => {
  it('上一轮工具返回后在 content_filter 失败，换模型重试时旧锚点仍可解析', async () => {
    let listeners: Array<(event: unknown) => void> = [];
    const onOpenCitation = vi.fn();
    let prompts = 0;
    const adapter = {
      getModelCatalog: vi.fn(async () => ({ ok: true, catalog: { providers: [], profiles: [], bindings: {} } })),
      getPiStatus: vi.fn(async () => ({ ok: true, info: { version: '0.0.0-test' } })),
      getAgentConnectionState: vi.fn(async () => null),
      connectPi: vi.fn(async () => ({ ok: true, message: '已连接', sessionId: 'sess-citations' })),
      promptPi: vi.fn(async () => {
        prompts += 1;
        if (prompts === 1) {
          // 工具成功返回带锚点的页面，但随后本轮回答被上游内容审核拦截。
          for (const listener of [...listeners]) {
            listener({
              type: 'tool_execution_end',
              toolCallId: 'call-pages',
              toolName: 'mcp__studianda__library',
              result: {
                content: [{
                  type: 'text',
                  text: JSON.stringify({
                    documentId: 'doc-1',
                    pages: [{
                      page: 3,
                      anchorId: 'a-old',
                      text: 'TEST-OLD-ANCHOR-QUOTE'
                    }]
                  })
                }]
              }
            });
          }
          return { ok: false, message: '模型服务请求失败：模型服务商的内容安全审核拒绝了本次生成（content_filter）' };
        }
        // 换模型后的这一轮不再调用工具，模型直接引用上一轮工具结果里的旧锚点。
        return { ok: true, text: '旧材料里的结论。[[cite:a-old]]' };
      }),
      onPiUpdate: vi.fn((listener: (event: unknown) => void) => {
        listeners.push(listener);
        return () => { listeners = listeners.filter((item) => item !== listener); };
      }),
      cancelPi: vi.fn(async () => ({ ok: true, message: '' })),
      disconnectPi: vi.fn(async () => ({ ok: true, message: '' })),
      generateSessionTitle: vi.fn(async () => ({ ok: true, title: '测试会话' }))
    } as unknown as RuntimeAdapter;

    render(
      <QaChatPanel
        adapter={adapter}
        context={{ documentId: 'doc-1', name: '测试文献', page: 3, quote: '' }}
        onOpenCitation={onOpenCitation}
      />
    );
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    await sendQuestion('第一问');
    await waitFor(() => expect(screen.getByText(/content_filter/)).toBeTruthy());

    await sendQuestion('换模型后重试');
    const citeButton = await waitFor(() => {
      const button = document.querySelector('.kr-md-cite-btn') as HTMLElement | null;
      expect(button).toBeTruthy();
      return button!;
    });
    fireEvent.click(citeButton);
    expect(onOpenCitation).toHaveBeenCalledTimes(1);
    expect(onOpenCitation.mock.calls[0]?.[0]).toBe(3);
    expect(onOpenCitation.mock.calls[0]?.[1]).toBe('TEST-OLD-ANCHOR-QUOTE');
    expect(screen.queryByText(/该引用锚点无法解析/)).toBeNull();
  });

  it('从 PI 持久消息恢复被旧版 GC 清掉的工具来源，修复已保存回答的引用', async () => {
    const onOpenCitation = vi.fn();
    // 模拟旧版落盘：正文引用了旧锚点，但消息引用表里已经没有它。
    localStorage.setItem('studianda.qa.docSessions.pi', JSON.stringify({ 'doc-1': 'sess-old' }));
    localStorage.setItem('studianda.qa.history.pi.sess-old', JSON.stringify([
      {
        id: 'm-old',
        created: '2026-12-22T00:00:00.000Z',
        role: 'assistant',
        text: '旧回答仍有依据。[[cite:a-legacy]]'
      }
    ]));
    localStorage.setItem('studianda.qa.citations.pi.sess-old', JSON.stringify({ version: 1, byId: {} }));

    const adapter = {
      getModelCatalog: vi.fn(async () => ({ ok: true, catalog: { providers: [], profiles: [], bindings: {} } })),
      getPiStatus: vi.fn(async () => ({ ok: true, info: { version: '0.0.0-test' } })),
      getAgentConnectionState: vi.fn(async () => null),
      connectPi: vi.fn(async () => ({ ok: true, message: '已连接', sessionId: 'sess-old' })),
      getPiMessages: vi.fn(async () => ({
        ok: true,
        messages: [{
          role: 'toolResult',
          toolName: 'mcp__studianda__library',
          content: [{
            type: 'text',
            text: JSON.stringify({
              documentId: 'doc-1',
              pages: [{ page: 8, anchorId: 'a-legacy', text: 'LEGACY-ANCHOR-QUOTE' }]
            })
          }]
        }]
      })),
      onPiUpdate: vi.fn(() => () => {}),
      cancelPi: vi.fn(async () => ({ ok: true, message: '' })),
      disconnectPi: vi.fn(async () => ({ ok: true, message: '' }))
    } as unknown as RuntimeAdapter;

    render(
      <QaChatPanel
        adapter={adapter}
        context={{ documentId: 'doc-1', name: '测试文献', page: 8, quote: '' }}
        onOpenCitation={onOpenCitation}
      />
    );
    await waitFor(() => expect(adapter.getPiMessages).toHaveBeenCalled());
    const citeButton = await waitFor(() => {
      expect(document.querySelector('.kr-md-cite-btn')).toBeTruthy();
      return document.querySelector('.kr-md-cite-btn') as HTMLElement;
    });
    fireEvent.click(citeButton);
    expect(onOpenCitation).toHaveBeenCalledTimes(1);
    expect(onOpenCitation.mock.calls[0]?.[0]).toBe(8);
    expect(onOpenCitation.mock.calls[0]?.[1]).toBe('LEGACY-ANCHOR-QUOTE');
  });
});
