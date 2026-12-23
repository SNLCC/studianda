import { useEffect, useMemo, useState, type DragEvent as ReactDragEvent, type JSX } from 'react';

export interface FolderTreeInput {
  path: string;
  name?: string;
  itemCount: number;
}

export interface FolderTreeNode {
  path: string;
  name: string;
  itemCount: number;
  children: FolderTreeNode[];
}

/**
 * 把后端返回的扁平路径（材料、材料/访谈、材料/访谈/录音）组装成可展开的目录树。
 * 即使后端只返回了叶子路径，也会补齐祖先节点。
 */
export function buildFolderTree(folders: readonly FolderTreeInput[]): FolderTreeNode[] {
  const nodes = new Map<string, FolderTreeNode>();
  const ensure = (path: string, itemCount?: number): FolderTreeNode => {
    const existing = nodes.get(path);
    if (existing) {
      if (itemCount !== undefined) existing.itemCount = itemCount;
      return existing;
    }
    const parts = path.split('/').filter(Boolean);
    const node: FolderTreeNode = {
      path,
      name: parts[parts.length - 1] ?? path,
      itemCount: itemCount ?? 0,
      children: []
    };
    nodes.set(path, node);
    if (parts.length > 1) {
      const parentPath = parts.slice(0, -1).join('/');
      const parent = ensure(parentPath);
      if (!parent.children.some((child) => child.path === path)) parent.children.push(node);
    }
    return node;
  };
  for (const folder of folders) {
    const path = String(folder.path ?? '').replace(/^\/+|\/+$/g, '');
    if (!path) continue;
    const parts = path.split('/');
    for (let index = 1; index <= parts.length; index += 1) {
      const ancestor = parts.slice(0, index).join('/');
      ensure(ancestor, index === parts.length ? folder.itemCount : undefined);
    }
  }
  const roots = [...nodes.values()].filter((node) => !node.path.includes('/'));
  const sortNodes = (items: FolderTreeNode[]): void => {
    items.sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'));
    for (const item of items) sortNodes(item.children);
  };
  sortNodes(roots);
  return roots;
}

/**
 * 文件夹树：层级缩进、展开/收起、选中高亮。
 * 支持父级把树节点作为拖放目标（例如稿件卡片拖到文件夹）。
 */
export function FolderTree({
  folders,
  selected,
  onSelect,
  dropTarget,
  onDragOverFolder,
  onDragLeaveFolder,
  onDropFolder
}: {
  folders: readonly FolderTreeInput[];
  selected: string | null;
  onSelect(path: string): void;
  /** 当前拖拽悬停的文件夹路径（用于高亮）。 */
  dropTarget?: string | null;
  onDragOverFolder?(path: string, event: ReactDragEvent<HTMLElement>): void;
  onDragLeaveFolder?(path: string, event: ReactDragEvent<HTMLElement>): void;
  onDropFolder?(path: string, event: ReactDragEvent<HTMLElement>): void;
}): JSX.Element {
  const tree = useMemo(() => buildFolderTree(folders), [folders]);
  /** 记录被收起的路径；新出现的文件夹默认展开，方便直接看到刚建立的层级。 */
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const known = new Set<string>();
    const walk = (nodes: FolderTreeNode[]): void => {
      for (const node of nodes) {
        known.add(node.path);
        walk(node.children);
      }
    };
    walk(tree);
    setCollapsed((current) => {
      const next = new Set([...current].filter((path) => known.has(path)));
      return next.size === current.size ? current : next;
    });
  }, [tree]);

  const toggle = (path: string): void => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const renderNodes = (nodes: FolderTreeNode[], depth: number): JSX.Element[] =>
    nodes.flatMap((node) => {
      const isCollapsed = collapsed.has(node.path);
      const hasChildren = node.children.length > 0;
      const isSelected = selected === node.path;
      const row = (
        <li key={node.path} role="treeitem" aria-expanded={hasChildren ? !isCollapsed : undefined}>
          <div
            className={
              'kr-folder-tree__row' +
              (isSelected ? ' is-active' : '') +
              (dropTarget === node.path ? ' is-drop' : '')
            }
            style={{ paddingLeft: 6 + depth * 14 }}
            onDragOver={(event) => onDragOverFolder?.(node.path, event)}
            onDragEnter={(event) => onDragOverFolder?.(node.path, event)}
            onDragLeave={(event) => onDragLeaveFolder?.(node.path, event)}
            onDrop={(event) => onDropFolder?.(node.path, event)}
          >
            {hasChildren ? (
              <button
                type="button"
                className="kr-folder-tree__toggle"
                aria-label={isCollapsed ? `展开 ${node.name}` : `收起 ${node.name}`}
                aria-expanded={!isCollapsed}
                onClick={(event) => {
                  event.stopPropagation();
                  toggle(node.path);
                }}
              >
                {/* 原创内联 SVG 折叠箭头，不依赖任何图标字体或第三方素材。 */}
                <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true" focusable="false">
                  <path
                    d={isCollapsed ? 'M2.4 1 6 4 2.4 7' : 'M1 2.4 4 6 7 2.4'}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            ) : (
              <span className="kr-folder-tree__toggle kr-folder-tree__toggle--leaf" aria-hidden="true" />
            )}
            <button
              type="button"
              className="kr-folder-tree__label"
              title={node.path}
              onClick={() => onSelect(node.path)}
            >
              <span className="kr-folder-tree__name">{node.name}</span>
              <span className="kr-folder-tree__count">{node.itemCount}</span>
            </button>
          </div>
          {hasChildren && !isCollapsed ? (
            <ul role="group" className="kr-folder-tree__list kr-folder-tree__list--children">
              {renderNodes(node.children, depth + 1)}
            </ul>
          ) : null}
        </li>
      );
      return [row];
    });

  return (
    <ul role="tree" aria-label="文件夹树" className="kr-folder-tree__list">
      {renderNodes(tree, 0)}
    </ul>
  );
}
