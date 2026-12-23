// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

function makeAdapter(prompt: () => Promise<{ ok: boolean; text?: string }>) {
  return {
    getModelCatalog: vi.fn(async () => ({ ok: true, catalog: { providers: [], profiles: [], bindings: {} } })),
    getPiStatus: vi.fn(async () => ({ ok: true, info: { version: '0.0.0-test' } })),
    getAgentConnectionState: vi.fn(async () => null),
    connectPi: vi.fn(async () => ({ ok: true, message: '已连接', sessionId: 'sess-1' })),
    promptPi: vi.fn(prompt),
    onPiUpdate: vi.fn(() => () => {}),
    cancelPi: vi.fn(async () => ({ ok: true, message: '' })),
    disconnectPi: vi.fn(async () => ({ ok: true, message: '' })),
    generateSessionTitle: vi.fn(async () => ({ ok: true, title: '测试会话' }))
  } as unknown as RuntimeAdapter;
}

/** 发送/停止图标为 QaChatPanel 内联自绘 SVG：不得引用外部资源或第三方图标雪碧图。 */
function assertOriginalInlineIcon(svg: SVGSVGElement): void {
  expect(svg.getAttribute('aria-hidden')).toBe('true');
  expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
  expect(svg.querySelector('use, image')).toBeNull();
  expect(svg.outerHTML).not.toMatch(/https?:|href=|<use|<image/i);
}

describe('研究助手发送/停止按钮图标', () => {
  it('空输入时显示原创内联发送图标，发送中切为原创内联停止图标，结束后恢复发送图标', async () => {
    let resolvePrompt: ((value: { ok: boolean; text?: string }) => void) | null = null;
    const adapter = makeAdapter(
      () =>
        new Promise((resolve) => {
          resolvePrompt = resolve;
        })
    );
    render(
      <div className="kr-agent-page">
        <QaChatPanel adapter={adapter} context={null} />
      </div>
    );
    await waitFor(() => expect(adapter.connectPi).toHaveBeenCalled());
    const sendButton = await screen.findByRole('button', { name: '发送' });
    expect(sendButton.className).toContain('kr-qa__send--icon');
    const sendSvg = sendButton.querySelector('svg') as SVGSVGElement | null;
    expect(sendSvg).toBeTruthy();
    assertOriginalInlineIcon(sendSvg!);
    expect(sendSvg!.querySelector('path')?.getAttribute('stroke')).toBe('currentColor');

    const textarea = document.querySelector('.kr-qa__input') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '验证停止图标' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    const stopButton = await screen.findByRole('button', { name: '停止生成' });
    expect(stopButton.className).toContain('kr-qa__send--icon');
    const stopSvg = stopButton.querySelector('svg') as SVGSVGElement | null;
    expect(stopSvg).toBeTruthy();
    assertOriginalInlineIcon(stopSvg!);
    const stopRect = stopSvg!.querySelector('rect');
    expect(stopRect?.getAttribute('fill')).toBe('currentColor');
    expect(stopRect?.getAttribute('width')).toBe('6.8');

    await act(async () => {
      resolvePrompt?.({ ok: true, text: '示例回答。' });
    });
    const restoredButton = await screen.findByRole('button', { name: '发送' });
    const restoredSvg = restoredButton.querySelector('svg') as SVGSVGElement | null;
    expect(restoredSvg).toBeTruthy();
    assertOriginalInlineIcon(restoredSvg!);
  });
});
