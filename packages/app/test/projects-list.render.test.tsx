// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { setAppPortalRoot, setHostRoot } from '@studianda/ui';
import type { ProjectSummary } from '@studianda/shared';
import { ProjectsList } from '../src/ProjectsView.js';

afterEach(cleanup);

const project = (id: string, name: string, archived = false, description = ''): ProjectSummary => ({
  id,
  name,
  description,
  archivedAt: archived ? '2026-12-10T00:00:00.000Z' : '',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-15T00:00:00.000Z',
  documentCount: 2
});

function renderList(overrides: Partial<Parameters<typeof ProjectsList>[0]> = {}) {
  const props = {
    projects: [
      project('p-active', '示例活跃项目', false, '研究论文'),
      project('p-archived', '示例归档项目', true)
    ],
    loading: false,
    error: '',
    includeArchived: true,
    pending: false,
    notice: '',
    actionError: '',
    onCreate: vi.fn(),
    onOpen: vi.fn(),
    onRename: vi.fn(),
    onToggleArchived: vi.fn(),
    onDelete: vi.fn(),
    onIncludeArchivedChange: vi.fn(),
    onRetry: vi.fn(),
    ...overrides
  };
  render(<ProjectsList {...props} />);
  return props;
}

describe('ProjectsList 搜索、筛选与右键菜单', () => {
  it('支持按名称/描述搜索、按归档状态筛选和清除筛选', () => {
    renderList();
    expect(screen.getByText('示例活跃项目')).toBeTruthy();
    expect(screen.getByText('示例归档项目')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('搜索项目'), { target: { value: '研究论文' } });
    expect(screen.getByText('示例活跃项目')).toBeTruthy();
    expect(screen.queryByText('示例归档项目')).toBeNull();

    fireEvent.change(screen.getByLabelText('搜索项目'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('按归档状态筛选'), { target: { value: 'archived' } });
    expect(screen.queryByText('示例活跃项目')).toBeNull();
    expect(screen.getByText('示例归档项目')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('按归档状态筛选'), { target: { value: 'all' } });
    fireEvent.change(screen.getByLabelText('搜索项目'), { target: { value: '没有这个项目' } });
    expect(screen.getByText('没有符合当前搜索或筛选条件的项目。')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: '清除筛选' })[0]!);
    expect(screen.getByText('示例活跃项目')).toBeTruthy();
    expect(screen.getByText('示例归档项目')).toBeTruthy();
  });

  it('项目行右键菜单打开、重命名、归档/取消归档、删除', async () => {
    const props = renderList();
    const rowText = screen.getByText('示例活跃项目');
    fireEvent.contextMenu(rowText, { clientX: 120, clientY: 100 });
    const menu = await screen.findByRole('menu', { name: '项目操作' });
    expect(screen.getByRole('menuitem', { name: '打开项目' })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: '重命名…' }));
    await waitFor(() => expect(props.onRename).toHaveBeenCalledWith(props.projects[0]));
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.contextMenu(rowText, { clientX: 120, clientY: 100 });
    await waitFor(() => expect(screen.getByRole('menu', { name: '项目操作' })).toBeTruthy());
    fireEvent.click(screen.getByRole('menuitem', { name: '归档项目' }));
    await waitFor(() => expect(props.onToggleArchived).toHaveBeenCalledWith(props.projects[0]));

    fireEvent.contextMenu(rowText, { clientX: 120, clientY: 100 });
    await waitFor(() => expect(screen.getByRole('menu', { name: '项目操作' })).toBeTruthy());
    fireEvent.click(screen.getByRole('menuitem', { name: '删除项目' }));
    await waitFor(() => expect(props.onDelete).toHaveBeenCalledWith(props.projects[0]));
    expect(menu).toBeTruthy();
  });

  it('右键菜单按 Esc 关闭，宿主根外的 Esc 不误关', async () => {
    const host = document.createElement('div');
    const outside = document.createElement('button');
    document.body.append(host, outside);
    setHostRoot(host);
    setAppPortalRoot(host);
    try {
      render(
        <ProjectsList
          projects={[project('p-active', '示例活跃项目')]}
          loading={false}
          error=""
          includeArchived={false}
          pending={false}
          notice=""
          actionError=""
          onCreate={vi.fn()}
          onOpen={vi.fn()}
          onRename={vi.fn()}
          onToggleArchived={vi.fn()}
          onDelete={vi.fn()}
          onIncludeArchivedChange={vi.fn()}
          onRetry={vi.fn()}
        />,
        { container: host }
      );
      const rowText = screen.getByText('示例活跃项目');
      fireEvent.contextMenu(rowText, { clientX: 120, clientY: 100 });
      await screen.findByRole('menu', { name: '项目操作' });

      fireEvent.keyDown(outside, { key: 'Escape' });
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(screen.queryByRole('menu')).not.toBeNull();

      fireEvent.keyDown(screen.getByRole('menu', { name: '项目操作' }), { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    } finally {
      cleanup();
      setAppPortalRoot(null);
      setHostRoot(null);
      host.remove();
      outside.remove();
    }
  });
});
