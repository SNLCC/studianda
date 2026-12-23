// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ApiClient } from '@studianda/api-client';
import type { CitationStyleOption, WordAddinPickRequest } from '@studianda/shared';
import { WordAddinSettingsOverlay } from '../src/WordAddinSettingsOverlay.js';

afterEach(cleanup);

const request: WordAddinPickRequest = {
  id: 'request-settings',
  kind: 'document-settings',
  status: 'pending',
  createdAt: '2026-12-09T12:00:00.000Z',
  expiresAt: '2026-12-09T12:03:00.000Z',
  styleId: 'gbt-numeric',
  locale: 'zh-CN',
  documentIds: ['doc-1', 'doc-2'],
  citationCount: 3
};

const styles: CitationStyleOption[] = [
  {
    id: 'gbt-numeric',
    title: 'GB/T  顺序编码制',
    citationFormat: 'numeric',
    noteStyle: false,
    defaultLocale: 'zh-CN',
    locales: ['zh-CN', 'en-US']
  },
  {
    id: 'apa',
    title: 'APA 第七版',
    citationFormat: 'author-date',
    noteStyle: false,
    defaultLocale: 'en-US',
    locales: ['en-US']
  }
];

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
    listCitationStyles: vi.fn().mockResolvedValue(styles),
    renderCitations: vi.fn().mockResolvedValue({
      styleId: 'apa',
      citations: [{ documentId: 'doc-1', citationHtml: '(张三, 2024)', citationText: '(张三, 2024)' }],
      bibliography: [{ documentId: 'doc-1', html: '', text: '示例作者甲. 示例著作题名…[M]. 2024.' }],
      missingDocumentIds: []
    }),
    completeWordAddinRequest: complete,
    cancelWordAddinRequest: cancel
  } as unknown as ApiClient;
  return { api, complete, cancel };
}

describe('Word 文档引用设置面板', () => {
  it('显示全文引用数，换样式/语言后写回结果', async () => {
    const { api, complete } = makeApi();
    render(<WordAddinSettingsOverlay api={api} pollIntervalMs={10} />);

    expect(
      await screen.findByRole('dialog', { name: 'Word 文档引用设置' })
    ).toBeTruthy();
    expect(screen.getByText(/全文 3 处引用 · 2 篇文献/)).toBeTruthy();

    // 预览按文档真实引用顺序渲染，确认前就能看到效果。
    await waitFor(() =>
      expect(api.renderCitations).toHaveBeenCalledWith({
        styleId: 'gbt-numeric',
        documentIds: ['doc-1', 'doc-2'],
        locale: 'zh-CN',
        useJournalAbbreviations: false
      })
    );
    expect(await screen.findByText('(张三, 2024)')).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: 'APA 第七版' }));
    // 新样式不支持中文时，语言下拉里中文仍可见但置灰，不能选。
    const localeSelect = screen.getByLabelText('引用语言');
    const chineseOption = within(localeSelect).getByRole('option', {
      name: /中文/
    }) as HTMLOptionElement;
    expect(chineseOption.disabled).toBe(true);
    fireEvent.change(localeSelect, { target: { value: 'en-US' } });
    fireEvent.click(screen.getByRole('button', { name: '应用到全文' }));

    await waitFor(() =>
      expect(complete).toHaveBeenCalledWith('request-settings', {
        styleId: 'apa',
        locale: 'en-US',
        citationFormat: 'follow',
        useJournalAbbreviations: false
      })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('取消把请求标记为 cancelled', async () => {
    const { api, cancel } = makeApi();
    render(<WordAddinSettingsOverlay api={api} pollIntervalMs={10} />);

    expect(
      await screen.findByRole('dialog', { name: 'Word 文档引用设置' })
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));

    await waitFor(() => expect(cancel).toHaveBeenCalledWith('request-settings'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
