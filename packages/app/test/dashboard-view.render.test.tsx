// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApiClient } from '@studianda/api-client';
import type { DashboardOverview } from '@studianda/shared';
import { DashboardView } from '../src/DashboardView.js';

afterEach(cleanup);

// happy-dom 没有 ResizeObserver；热力图用它监听容器宽度。组件里只读不写，这里给个空实现。
if (typeof globalThis.ResizeObserver === 'undefined') {
  class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub;
}

const counts = { annotation: 0, note: 0, bookmark: 0, chat: 0 };
const overview: DashboardOverview = {
  generatedAt: '2026-12-08T00:00:00.000Z',
  range: { from: '2026-12-08', to: '2026-12-08' },
  daily: [{ day: '2026-12-08', seconds: 120, counts }],
  today: { day: '2026-12-08', seconds: 120, counts },
  totals: {
    documents: 3,
    annotations: 2,
    notes: 1,
    bookmarks: 0,
    pagesRead: 12,
    reading: 1,
    finished: 1
  },
  week: { currentSeconds: 600, previousSeconds: 300 },
  streak: { current: 2, longest: 5, lastActiveDay: '2026-12-08' }
};

function makeApi() {
  return {
    getDashboard: vi.fn().mockResolvedValue(overview),
    listTodos: vi.fn().mockResolvedValue({ todos: [] }),
    listDueSubmissions: vi.fn().mockResolvedValue([]),
    listIdeas: vi.fn().mockResolvedValue({ counts: { inbox: 0 } })
  } as unknown as ApiClient;
}

function renderDashboard(api: ApiClient, onOpenLibrary = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DashboardView
        api={api}
        onOpenLibrary={onOpenLibrary}
        onOpenSubmissions={vi.fn()}
        onOpenIdeas={vi.fn()}
      />
    </QueryClientProvider>
  );
  return { onOpenLibrary };
}

describe('DashboardView（组件渲染与跳转）', () => {
  it('加载后渲染数字卡与「每日学习」，文献库卡可点击', async () => {
    const api = makeApi();
    const { onOpenLibrary } = renderDashboard(api);

    // 数字卡与面板标题要等 React Query 取到数据后才出现；骨架屏里也有「每日学习」字样，
    // 所以以「连续学习」这张卡的标签作为数据就绪信号。
    expect(await screen.findByText('连续学习')).toBeTruthy();
    expect(screen.getByText('每日学习')).toBeTruthy();
    expect(screen.getByText('本周学习')).toBeTruthy();
    expect(screen.getByText('文献库')).toBeTruthy();
    // 待办分组标题来自独立请求。
    expect(await screen.findByRole('heading', { name: '待办' })).toBeTruthy();

    fireEvent.click(screen.getByText('文献库'));
    expect(onOpenLibrary).toHaveBeenCalled();
  });
});
