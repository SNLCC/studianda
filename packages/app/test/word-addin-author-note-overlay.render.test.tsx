// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ApiClient } from '@studianda/api-client';
import type { WordAddinPickRequest } from '@studianda/shared';
import { WordAddinAuthorNoteOverlay } from '../src/WordAddinAuthorNoteOverlay.js';

afterEach(cleanup);

const request: WordAddinPickRequest = {
  id: 'request-author-note',
  kind: 'author-note',
  status: 'pending',
  createdAt: '2026-12-10T12:00:00.000Z',
  expiresAt: '2026-12-10T12:03:00.000Z',
  styleId: 'gbt7714-numeric',
  authorNoteMode: 'unnumbered',
  authorNoteText: '作者简介：张三，……'
};

function makeApi(): {
  api: ApiClient;
  complete: ReturnType<typeof vi.fn>;
  cancel: ReturnType<typeof vi.fn>;
} {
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
    completeWordAddinRequest: complete,
    cancelWordAddinRequest: cancel
  } as unknown as ApiClient;
  return { api, complete, cancel };
}

describe('Word 作者注面板', () => {
  it('回显请求内容；改自定义标记和内容后写回', async () => {
    const { api, complete } = makeApi();
    render(<WordAddinAuthorNoteOverlay api={api} pollIntervalMs={10} />);

    expect(await screen.findByRole('dialog', { name: 'Word 作者注' })).toBeTruthy();
    const textarea = screen.getByLabelText('内容') as HTMLTextAreaElement;
    expect(textarea.value).toContain('作者简介');

    fireEvent.click(screen.getByRole('radio', { name: /自定义标记/ }));
    fireEvent.change(screen.getByLabelText('自定义标记'), { target: { value: '†' } });
    fireEvent.change(textarea, {
      target: { value: '基金项目：……\n通信作者：someone@example.com' }
    });
    // 默认每一行单独带标记；取消勾选后整段共用第一个标记。
    const everyLine = screen.getByRole('checkbox', {
      name: /每一行都单独带标记/
    }) as HTMLInputElement;
    expect(everyLine.checked).toBe(true);
    fireEvent.click(everyLine);
    fireEvent.click(screen.getByRole('button', { name: '插入作者注' }));

    await waitFor(() =>
      expect(complete).toHaveBeenCalledWith('request-author-note', {
        authorNoteMode: 'custom',
        authorNoteMark: '†',
        authorNoteText: '基金项目：……\n通信作者：someone@example.com',
        authorNoteEveryLine: false
      })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('内容为空时不提交；取消把请求标记为 cancelled', async () => {
    const { api, complete, cancel } = makeApi();
    render(<WordAddinAuthorNoteOverlay api={api} pollIntervalMs={10} />);

    expect(await screen.findByRole('dialog', { name: 'Word 作者注' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('内容'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: '插入作者注' }));
    expect(await screen.findByText(/先填写作者注内容/)).toBeTruthy();
    expect(complete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    await waitFor(() => expect(cancel).toHaveBeenCalledWith('request-author-note'));
  });
});
