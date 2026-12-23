// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { DocumentSummary } from '@studianda/shared';
import { DocumentList } from '../src/DocumentList.js';

afterEach(cleanup);

const document: DocumentSummary = {
  id: 'doc-1',
  name: '示例文献.pdf',
  pages: 100,
  currentPage: 3,
  created: '2026-12-01T00:00:00.000Z',
  author: '示例作者',
  publication: '示例学刊',
  year: '2024',
  sizeBytes: 1024,
  tags: [],
  deleted: false,
  fileState: 'ok'
} as unknown as DocumentSummary;

function renderList(overrides: Partial<Parameters<typeof DocumentList>[0]> = {}) {
  const props = {
    documents: [document],
    onOpen: vi.fn(),
    onEditInfo: vi.fn(),
    onAssociateProject: vi.fn(),
    onDelete: vi.fn(),
    ...overrides
  };
  render(<DocumentList {...props} />);
  return props;
}

describe('DocumentList 文献右键菜单', () => {
  it('卡片右键打开操作菜单，并执行打开/文献信息/移入回收站', async () => {
    const props = renderList();
    fireEvent.contextMenu(screen.getByText('示例文献.pdf'), { clientX: 120, clientY: 100 });
    await waitFor(() =>
      expect(screen.getByRole('menu', { name: '《示例文献.pdf》的操作' })).toBeTruthy()
    );
    expect(screen.getByRole('menuitem', { name: '打开文献' })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: '文献信息' }));
    expect(props.onEditInfo).toHaveBeenCalledWith(document);
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.contextMenu(screen.getByText('示例文献.pdf'), { clientX: 120, clientY: 100 });
    await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy());
    fireEvent.click(screen.getByRole('menuitem', { name: '移入应用回收站' }));
    expect(props.onDelete).toHaveBeenCalledWith(document);
  });

  it('列表视图的行也支持右键打开；回收站右键显示恢复/彻底删除', async () => {
    const props = renderList({ view: 'list' });
    fireEvent.contextMenu(screen.getByText('示例文献.pdf'), { clientX: 80, clientY: 80 });
    await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy());
    fireEvent.click(screen.getByRole('menuitem', { name: '打开文献' }));
    expect(props.onOpen).toHaveBeenCalledWith(document);

    cleanup();
    const trashProps = {
      documents: [{ ...document, deleted: true }],
      onOpen: vi.fn(),
      trash: true,
      onRestore: vi.fn(),
      onPurge: vi.fn()
    };
    render(<DocumentList {...trashProps} />);
    fireEvent.contextMenu(screen.getByText('示例文献.pdf'), { clientX: 80, clientY: 80 });
    await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy());
    fireEvent.click(screen.getByRole('menuitem', { name: '彻底删除' }));
    expect(trashProps.onPurge).toHaveBeenCalledWith(trashProps.documents[0]);
  });
});
