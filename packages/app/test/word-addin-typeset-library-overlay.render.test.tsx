// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ApiClient } from '@studianda/api-client';
import type { TypesetTemplateDetail, WordAddinPickRequest } from '@studianda/shared';
import { WordAddinTypesetLibraryOverlay } from '../src/WordAddinTypesetLibraryOverlay.js';

afterEach(cleanup);

const request: WordAddinPickRequest = {
  id: 'request-library',
  kind: 'typeset-library',
  status: 'pending',
  createdAt: '2026-12-11T00:00:00.000Z',
  expiresAt: '2026-12-11T00:03:00.000Z',
  styleId: 'apa',
  sectionCount: 1
};

const detail: TypesetTemplateDetail = {
  schemaVersion: 1,
  id: 'tpl-1',
  name: 'XX大学硕士论文模板',
  editable: true,
  source: {
    fileName: 'XX大学模板.docx',
    sha256: 'abc',
    size: 1234,
    importedAt: '2026-12-11T00:00:00.000Z'
  },
  license: { kind: 'unknown' },
  notes: '',
  apply: {
    pageSetup: true,
    styles: { body: true, headingLevels: [1, 2, 3], caption: true, bibliography: true },
    headers: { odd: true, even: false, first: false },
    footers: { odd: true, even: false, first: false },
    pageNumbers: true,
    cover: true,
    bibliographyFormat: true
  },
  sections: [{ index: 1, header: { odd: 'XX大学' }, footer: {} }],
  cover: {
    sections: [1],
    placeholders: ['学校名称'],
    fields: [{ key: '学校名称', label: '学校名称', value: '' }],
    detected: true,
    textFields: []
  },
  styles: [{ name: '正文', type: 'paragraph', sizePt: 12 }],
  capabilities: {
    pageSetup: true,
    body: true,
    headingLevels: [1, 2, 3],
    caption: true,
    bibliography: true,
    headersOdd: true,
    headersEven: false,
    headersFirst: false,
    footersOdd: true,
    footersEven: false,
    footersFirst: false,
    pageNumbers: true,
    cover: true,
    bibliographyFormat: true
  },
  headingStyles: ['标题 1', '标题 2', '标题 3'],
  bodyPlaceholder: { found: true, sectionIndex: null },
  warnings: [],
  filePath: 'C:\\data\\typeset-templates\\tpl-1\\source.docx'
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
    listTypesetTemplates: vi.fn().mockImplementation(async () => ({
      templates: [
        {
          id: 'tpl-1',
          name: 'XX大学硕士论文模板',
          editable: true,
          sourceFileName: 'XX大学模板.docx',
          importedAt: '2026-12-11T00:00:00.000Z',
          sectionCount: 1,
          coverFieldCount: 1,
          hasPageNumbers: true
        }
      ]
    })),
    getTypesetTemplate: vi.fn().mockImplementation(async () => detail),
    importTypesetTemplate: vi.fn(),
    updateTypesetTemplate: vi.fn(),
    deleteTypesetTemplate: vi.fn(),
    completeWordAddinRequest: complete,
    cancelWordAddinRequest: cancel
  } as unknown as ApiClient;
  return { api, complete, cancel };
}

describe('Word 排版库面板', () => {
  it('列出模板库并回传模板 id、模式与字段勾选', async () => {
    const { api, complete } = makeApi();
    render(<WordAddinTypesetLibraryOverlay api={api} pollIntervalMs={10} />);

    expect(await screen.findByRole('dialog', { name: 'Word 排版库' })).toBeTruthy();
    await waitFor(() => expect(screen.getByDisplayValue('XX大学硕士论文模板')).toBeTruthy());
    expect(screen.getAllByText(/XX大学硕士论文模板/).length).toBeGreaterThan(0);

    // 取消勾选「2 级标题」，应用后回传的 flags 里 heading2 应为 false。
    const heading2 = screen.getByRole('checkbox', { name: /2 级标题/ }) as HTMLInputElement;
    expect(heading2.checked).toBe(true);
    fireEvent.click(heading2);
    expect(heading2.checked).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '应用到当前文档' }));
    await waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
    const [id, payload] = complete.mock.calls[0] as [string, { templateId: string; mode: string; apply: Record<string, unknown> }];
    expect(id).toBe('request-library');
    expect(payload.templateId).toBe('tpl-1');
    expect(payload.mode).toBe('copy-sections');
    expect(payload.apply.heading2).toBe(false);
    expect(payload.apply.heading1).toBe(true);
    expect(payload.apply.headersEven).toBe(false);
  });

  it('关闭按钮取消请求', async () => {
    const { api, cancel } = makeApi();
    render(<WordAddinTypesetLibraryOverlay api={api} pollIntervalMs={10} />);
    expect(await screen.findByRole('dialog', { name: 'Word 排版库' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
  });
});
