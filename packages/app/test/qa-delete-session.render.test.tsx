// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RuntimeAdapter } from '@studianda/host';
import { QaChatPanel } from '../src/QaChatPanel.js';
import { dismissAgentSetup, saveRuntimePreference } from '../src/agent-access/labels.js';

const SESSION_LIST_KEY = 'studianda.qa.sessionList.pi';

function makeAdapter(deletePiSession: RuntimeAdapter['deletePiSession']): RuntimeAdapter {
  return {
    getModelCatalog: vi.fn(async () => ({ ok: true, catalog: { providers: [], profiles: [], bindings: {} } })),
    getPiStatus: vi.fn(async () => ({ ok: true, info: { version: '0.0.0-test' } })),
    getAgentConnectionState: vi.fn(async () => null),
    connectPi: vi.fn(async () => ({ ok: true, message: '已连接', sessionId: 'sess-1' })),
    promptPi: vi.fn(async () => ({ ok: true, text: '这是示例回答。' })),
    onPiUpdate: vi.fn(() => () => undefined),
    respondPiUi: vi.fn(async () => ({ ok: true })),
    cancelPi: vi.fn(async () => ({ ok: true, message: '' })),
    disconnectPi: vi.fn(async () => ({ ok: true, message: '' })),
    generateSessionTitle: vi.fn(async () => ({ ok: true, title: '测试会话' })),
    listAgentGrants: vi.fn(async () => []),
    listAgentOcrRequests: vi.fn(async () => []),
    deletePiSession
  } as unknown as RuntimeAdapter;
}

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem(SESSION_LIST_KEY, JSON.stringify([{ id: 'sess-1', title: '测试会话' }]));
  saveRuntimePreference('pi');
  dismissAgentSetup();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('删除会话失败时的处理', () => {
  it('主进程删除失败时保留会话与本地记录并提示原因', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true));
    const deletePiSession = vi.fn(async () => ({ ok: false, message: 'EBUSY: 文件被占用' }));
    const { container } = render(<QaChatPanel adapter={makeAdapter(deletePiSession)} context={null} sessionSidebar />);
    await waitFor(() => expect(container.querySelector('.kr-qa__session-item.is-active')).toBeTruthy());
    expect(screen.getByText('测试会话')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('删除会话'));
    await waitFor(() => expect(deletePiSession).toHaveBeenCalledWith('sess-1', 'reader'));
    const notice = await screen.findByText(/删除会话失败：EBUSY: 文件被占用/);
    expect(notice.textContent).toContain('会话与本地记录已保留');
    expect(screen.getByText('测试会话')).toBeTruthy();
    const stored = JSON.parse(window.localStorage.getItem(SESSION_LIST_KEY) ?? '[]') as Array<{ id: string }>;
    expect(stored.some((item) => item.id === 'sess-1')).toBe(true);
  });

  it('主进程删除成功时照常移除会话', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true));
    const deletePiSession = vi.fn(async () => ({ ok: true, leftovers: { templates: 0, styles: 0 } }));
    const { container } = render(<QaChatPanel adapter={makeAdapter(deletePiSession)} context={null} sessionSidebar />);
    await waitFor(() => expect(container.querySelector('.kr-qa__session-item.is-active')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('删除会话'));
    await waitFor(() => {
      const stored = JSON.parse(window.localStorage.getItem(SESSION_LIST_KEY) ?? '[]') as Array<{ id: string }>;
      expect(stored.some((item) => item.id === 'sess-1')).toBe(false);
    });
    expect(screen.queryByText('测试会话')).toBeNull();
  });
});
