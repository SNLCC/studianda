// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  WritingStudioTabs,
  WRITING_STUDIO_TABS
} from '../src/WritingStudioTabs.js';

afterEach(cleanup);

describe('WritingStudioTabs（写作台子页签）', () => {
  it('展示 写作 / 知识库 / 独立笔记 三个页签并标记当前页', () => {
    render(<WritingStudioTabs active="writing" onSelect={vi.fn()} />);
    const nav = screen.getByRole('tablist', { name: '写作台' });
    expect(within(nav).getByText('写作台')).toBeTruthy();
    // 整个写作台都标实验：页签标题旁有一枚朱印，三个子页签共用这个入口。
    const mark = within(nav).getByRole('img', { name: '实验性功能' });
    expect(mark.textContent).toBe('实验');
    expect(mark.closest('.kr-studio-tabs__title')?.textContent).toContain('写作台');
    expect(mark.getAttribute('title')).toContain('实验性功能');
    expect(WRITING_STUDIO_TABS.map((tab) => tab.label)).toEqual(['写作', '知识库', '独立笔记']);
    const tabs = within(nav).getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['写作', '知识库', '独立笔记']);
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');
    expect(tabs[1]!.getAttribute('aria-selected')).toBe('false');
    expect(tabs[2]!.getAttribute('aria-selected')).toBe('false');
    expect(tabs[0]!.className).toBe('is-active');
  });

  it('点击其它页签触发切换；点击当前页签不重复触发', () => {
    const onSelect = vi.fn();
    const { rerender } = render(<WritingStudioTabs active="writing" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('tab', { name: '知识库' }));
    expect(onSelect).toHaveBeenCalledWith('structure');
    fireEvent.click(screen.getByRole('tab', { name: '独立笔记' }));
    expect(onSelect).toHaveBeenCalledWith('notes');
    fireEvent.click(screen.getByRole('tab', { name: '写作' }));
    expect(onSelect).toHaveBeenCalledTimes(2);
    rerender(<WritingStudioTabs active="structure" onSelect={onSelect} />);
    expect(screen.getByRole('tab', { name: '知识库' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: '写作' }).getAttribute('aria-selected')).toBe('false');
  });
});
