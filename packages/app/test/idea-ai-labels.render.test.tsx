// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApiClient } from '@studianda/api-client';
import type { NoteRecord } from '@studianda/shared';
import { IdeaCaptureOverlay } from '../src/IdeaCaptureOverlay.js';

beforeEach(() => {
  try { window.localStorage.clear(); } catch { /* ignore */ }
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function idea(overrides: Partial<NoteRecord>): NoteRecord {
  return {
    id: 'idea-1',
    documentId: '',
    page: 0,
    quote: '',
    content: 'TEST-IDEA-CONTENT-PLACEHOLDER-001',
    created: '2026-12-19T10:00:00.000Z',
    folderPath: '',
    tags: [],
    origin: 'user',
    kind: 'idea',
    ideaStatus: 'inbox',
    ...overrides,
  } as NoteRecord;
}

describe('灵感浮层的 AI 生成标识', () => {
  it('研究助手写入的 AI 灵感带「AI 生成 · Agent 名」徽标，用户灵感不误标', async () => {
    const aiIdea = idea({ id: 'idea-ai', content: 'TEST-AI-IDEA-PLACEHOLDER-001', origin: 'ai', agentName: 'research-agent' });
    const userIdea = idea({ id: 'idea-user', content: 'TEST-USER-IDEA-PLACEHOLDER-001', origin: 'user', agentName: '' });
    const api = {
      listIdeas: vi.fn(async () => ({ items: [aiIdea, userIdea], counts: { inbox: 2, developing: 0, adopted: 0, shelved: 0 } })),
    } as unknown as ApiClient;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <IdeaCaptureOverlay open api={api} context={null} onClose={vi.fn()} onSaved={vi.fn()} onOpenInbox={vi.fn()} />
      </QueryClientProvider>
    );
    expect(await screen.findByText('TEST-AI-IDEA-PLACEHOLDER-001')).toBeTruthy();
    expect(screen.getByText('TEST-USER-IDEA-PLACEHOLDER-001')).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText('AI 生成 · research-agent')).toHaveLength(1));
    const aiCard = screen.getByText('TEST-AI-IDEA-PLACEHOLDER-001').closest('button');
    const userCard = screen.getByText('TEST-USER-IDEA-PLACEHOLDER-001').closest('button');
    expect(aiCard?.textContent).toContain('AI 生成 · research-agent');
    expect(userCard?.textContent).not.toContain('AI 生成');
  });
});
