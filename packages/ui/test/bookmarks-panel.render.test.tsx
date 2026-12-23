// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { BookmarkRecord } from '@studianda/shared';
import { BookmarksPanel } from '../src/bookmarks.js';

afterEach(cleanup);

const bookmark: BookmarkRecord = {
  id: 'bm-1',
  documentId: 'doc-1',
  page: 12,
  shape: 'A',
  color: 'celadon',
  pattern: 'ridge',
  label: '方法',
  created: '2026-12-08T00:00:00.000Z',
  updated: '2026-12-08T00:00:00.000Z'
};

function renderPanel(overrides: Partial<Parameters<typeof BookmarksPanel>[0]> = {}) {
  const handlers = {
    onCreate: vi.fn(),
    onUpdate: vi.fn(),
    onDelete: vi.fn(),
    onJump: vi.fn(),
    onClose: vi.fn()
  };
  render(
    <BookmarksPanel
      bookmarks={[bookmark]}
      currentPage={12}
      totalPages={200}
      {...handlers}
      {...overrides}
    />
  );
  return handlers;
}

describe('BookmarksPanel（组件渲染与交互）', () => {
  it('渲染条数与「在第 N 页加一条」入口，点击可直接新建', () => {
    const handlers = renderPanel();
    expect(screen.getByText('共 1 条')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /在第 12 页加一条/ }));
    expect(handlers.onCreate).toHaveBeenCalledWith(12);
  });

  it('点击书签跳到对应页；「改」进入编辑态后可编辑标签', async () => {
    const handlers = renderPanel();
    fireEvent.click(screen.getByTitle('跳到第 12 页'));
    // 跳转带 160ms 的高亮动画延时，等回调落地再断言。
    await waitFor(() => expect(handlers.onJump).toHaveBeenCalledWith(bookmark));

    fireEvent.click(screen.getByRole('button', { name: '改' }));
    const labelInput = screen.getByLabelText('标签（可选）') as HTMLInputElement;
    expect(labelInput.value).toBe('方法');
    fireEvent.change(labelInput, { target: { value: '方法（修订）' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(handlers.onUpdate).toHaveBeenCalledWith(
      'bm-1',
      expect.objectContaining({ label: '方法（修订）' })
    );
  });

  it('编辑态采用纵向卡片布局：两个下拉各占整行、标签输入与颜色整行、操作在卡片底部', () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: '改' }));
    const edit = document.querySelector('.kr-bookmarks__edit') as HTMLElement;
    expect(edit).toBeTruthy();
    // 旧的「丝带/标签/颜色/操作」同一行挤压布局不再出现。
    expect(document.querySelector('.kr-bookmarks__row-center')).toBeNull();
    expect(document.querySelector('.kr-bookmarks__row-side')).toBeNull();
    // 剪裁、纹样的下拉框处在同样的字段容器里（上下排列，宽度一致）。
    const selects = Array.from(edit.querySelectorAll('select'));
    expect(selects).toHaveLength(2);
    for (const select of selects) {
      expect(select.parentElement?.classList.contains('kr-bookmarks__edit-field')).toBe(true);
    }
    expect(selects[0]!.parentElement).not.toBe(selects[1]!.parentElement);
    // 标签输入框独占整行，不再是丝带旁被压缩的小格子。
    const labelInput = screen.getByLabelText('标签（可选）') as HTMLInputElement;
    expect(labelInput.parentElement?.classList.contains('kr-bookmarks__edit-field')).toBe(true);
    // 颜色与操作各自成组：颜色在一行内完整排开，保存/取消位于卡片底部操作行。
    const colors = within(edit).getByRole('group', { name: '书签颜色' });
    expect(colors.querySelectorAll('button')).toHaveLength(6);
    const actions = edit.querySelector('.kr-bookmarks__edit-actions') as HTMLElement;
    expect(actions).toBeTruthy();
    expect(within(actions).getByRole('button', { name: '保存' })).toBeTruthy();
    expect(within(actions).getByRole('button', { name: '取消' })).toBeTruthy();
    // 预览头只保留丝带 + 页码 + 实时预览标记。
    const preview = edit.querySelector('.kr-bookmarks__edit-preview') as HTMLElement;
    expect(preview.textContent).toContain('第 12 页');
    expect(preview.textContent).toContain('实时预览');
  });
});
