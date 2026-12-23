// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ApiClient } from '@studianda/api-client';
import type { WordAddinPickRequest } from '@studianda/shared';
import { WordAddinAuditOverlay } from '../src/WordAddinAuditOverlay.js';

afterEach(cleanup);

const request: WordAddinPickRequest = {
  id: 'request-audit',
  kind: 'document-audit',
  status: 'pending',
  createdAt: '2026-12-10T12:00:00.000Z',
  expiresAt: '2026-12-10T12:03:00.000Z',
  styleId: 'apa',
  citations: [
    { documentId: 'doc-1', label: '(张三, 2024)', location: '正文第 2 段' },
    { documentId: 'doc-2', label: '(李四, 2021)', location: '正文第 4 段', missing: true }
  ]
};

function makeApi(): {
  api: ApiClient;
  complete: ReturnType<typeof vi.fn>;
  cancel: ReturnType<typeof vi.fn>;
} {
  let pending: WordAddinPickRequest[] = [request];
  const complete = vi.fn().mockImplementation(async () => {
    pending = [];
    return { ...request, status: 'accepted', acceptedSelectedIndex: 0 };
  });
  const cancel = vi.fn().mockImplementation(async () => {
    pending = [];
    return { ...request, status: 'cancelled' };
  });
  const api = {
    listWordAddinRequests: vi.fn().mockImplementation(async () => pending),
    getDocument: vi.fn().mockImplementation(async (id: string) => {
      if (id === 'doc-1') {
        return { id, name: '示例文献甲', author: '张三', year: '2024' };
      }
      throw new Error('not found');
    }),
    completeWordAddinRequest: complete,
    cancelWordAddinRequest: cancel
  } as unknown as ApiClient;
  return { api, complete, cancel };
}

describe('Word 文档引用审计面板', () => {
  it('列出全文引文、标出缺失文献，点一行回写定位下标', async () => {
    const { api, complete } = makeApi();
    render(<WordAddinAuditOverlay api={api} pollIntervalMs={10} />);

    expect(await screen.findByRole('dialog', { name: 'Word 文档引用审计' })).toBeTruthy();
    expect(screen.getAllByText(/全文 2 处引用 · 2 篇文献/).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getByText(/1 条文献已不在库中/)).toBeTruthy());

    // 第一条引文补上了题录；第二条标为缺失。
    expect(await screen.findByText(/示例文献甲/)).toBeTruthy();
    expect(screen.getByText('(张三, 2024)')).toBeTruthy();
    expect(screen.getByText('(李四, 2021)')).toBeTruthy();
    expect(screen.getAllByText(/文献已不在库中/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: '定位第 1 条引文' }));
    await waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
    expect(complete).toHaveBeenCalledWith('request-audit', { selectedIndex: 0 });
  });

  it('关闭按钮取消请求', async () => {
    const { api, cancel } = makeApi();
    render(<WordAddinAuditOverlay api={api} pollIntervalMs={10} />);
    expect(await screen.findByRole('dialog', { name: 'Word 文档引用审计' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
  });
});
