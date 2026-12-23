import { useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type JSX, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { getAppPortalRoot, onHostKeyDown } from '@studianda/ui';
import { buildFolderTree, FolderTree, type FolderTreeInput, type FolderTreeNode } from './FolderTree.js';
import { ShelfIcon, ShelfInlineFolderIcon, ShelfPinIcon } from './ShelfIcons.js';

export interface ShelfFolderInput extends FolderTreeInput {
  itemCount: number;
}

export interface ShelfEntry {
  key: string;
  /** 决定图标：document / idea / note / writing / external 等。 */
  kind: string;
  id: string;
  title: string;
  meta?: string;
  /** 所属文件夹路径；根目录为 ''。 */
  folderPath: string;
  pinned?: boolean;
  /** 双击打开时的详细提示（用于 title 属性）。 */
  tooltip?: string;
}

export interface ShelfAction {
  label: string;
  danger?: boolean;
  onSelect(): void;
}

function expandFolderPaths(folders: readonly ShelfFolderInput[]): FolderTreeNode[] {
  // buildFolderTree 会补齐祖先节点；这里同时返回扁平列表供查找。
  return buildFolderTree(folders);
}

function findNode(nodes: FolderTreeNode[], path: string): FolderTreeNode | null {
  for (const node of nodes) {
    if (node.path === path) return node;
    const child = findNode(node.children, path);
    if (child) return child;
  }
  return null;
}

function flattenNodes(nodes: FolderTreeNode[]): FolderTreeNode[] {
  const out: FolderTreeNode[] = [];
  const walk = (items: FolderTreeNode[]): void => {
    for (const item of items) {
      out.push(item);
      walk(item.children);
    }
  };
  walk(nodes);
  return out;
}

/**
 * 勘读书架式的文件夹内容区：左侧文件夹树 + 面包屑 + 图标网格。
 *
 * - 双击文件夹进入，双击条目打开；
 * - 右键文件夹/条目弹出上下文菜单；
 * - 拖动条目或文件夹到文件夹图标 / 文件夹树 / 面包屑上级即可移动；
 * - 使用右键「移动到…」或直接拖拽完成归类。
 */
export function ShelfPane({
  folders,
  currentFolder,
  rootLabel,
  entries,
  emptyText,
  onNavigate,
  onOpenEntry,
  onMoveEntry,
  onMoveFolder,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onTogglePin,
  getEntryActions,
  headerExtra,
  contextMenuLabel = '文件夹操作'
}: {
  folders: readonly ShelfFolderInput[];
  /** 当前文件夹；'' = 根目录。 */
  currentFolder: string;
  rootLabel: string;
  entries: readonly ShelfEntry[];
  emptyText: string;
  onNavigate(folder: string): void;
  onOpenEntry(entry: ShelfEntry): void;
  onMoveEntry(entry: ShelfEntry, destination: string): void;
  onMoveFolder(from: string, to: string): void;
  onCreateFolder(parent: string): void;
  onRenameFolder(path: string): void;
  onDeleteFolder(path: string): void;
  onTogglePin?(entry: ShelfEntry): void;
  getEntryActions?(entry: ShelfEntry): ShelfAction[];
  headerExtra?: JSX.Element | null;
  contextMenuLabel?: string;
}): JSX.Element {
  const tree = useMemo(() => expandFolderPaths(folders), [folders]);
  const allNodes = useMemo(() => flattenNodes(tree), [tree]);
  const currentNode = currentFolder ? findNode(tree, currentFolder) : null;
  const directFolders = currentFolder ? (currentNode?.children ?? []) : tree;
  const visibleEntries = useMemo(
    () => entries.filter((entry) => (entry.folderPath || '') === (currentFolder || '')),
    [entries, currentFolder]
  );
  const [selectedKey, setSelectedKey] = useState('');
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    folder?: string;
    entry?: ShelfEntry;
  } | null>(null);
  const contextRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<
    | { type: 'entry'; entry: ShelfEntry }
    | { type: 'folder'; path: string }
    | null
  >(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [moveDialog, setMoveDialog] = useState<
    | { type: 'entry'; entry: ShelfEntry; destination: string }
    | { type: 'folder'; path: string; destination: string }
    | null
  >(null);

  useEffect(() => {
    if (!contextMenu) return undefined;
    const closeOutside = (event: PointerEvent): void => {
      if (contextRef.current?.contains(event.target as Node)) return;
      setContextMenu(null);
    };
    const close = (): void => setContextMenu(null);
    window.addEventListener('pointerdown', closeOutside, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    const removeKey = onHostKeyDown((event) => {
      if (event.key === 'Escape') setContextMenu(null);
    });
    return () => {
      window.removeEventListener('pointerdown', closeOutside, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
      removeKey();
    };
  }, [contextMenu]);

  const openContext = (event: ReactMouseEvent, target: { folder?: string; entry?: ShelfEntry }): void => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({ x: event.clientX, y: event.clientY, ...target });
  };

  const canDropOn = (destination: string): boolean => {
    if (!drag) return false;
    if (drag.type === 'entry') return true;
    if (drag.path === destination) return false;
    if (destination === drag.path || destination.startsWith(drag.path + '/')) return false;
    // 拖到当前所在父级没有意义；父级路径由 destination 表示。
    const parent = drag.path.includes('/') ? drag.path.slice(0, drag.path.lastIndexOf('/')) : '';
    return parent !== destination;
  };

  const beginDrag = (event: ReactDragEvent, payload: NonNullable<typeof drag>): void => {
    event.stopPropagation();
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', payload.type === 'entry' ? `entry:${payload.entry.key}` : `folder:${payload.path}`);
    setDrag(payload);
    setDropTarget(null);
    setSelectedKey(payload.type === 'entry' ? payload.entry.key : '');
    setContextMenu(null);
  };

  const finishDrag = (): void => {
    setDrag(null);
    setDropTarget(null);
  };

  const dropOn = (event: ReactDragEvent, destination: string): void => {
    event.preventDefault();
    event.stopPropagation();
    const payload = drag;
    setDrag(null);
    setDropTarget(null);
    if (!payload || !canDropOn(destination)) return;
    if (payload.type === 'entry') {
      if ((payload.entry.folderPath || '') !== destination) onMoveEntry(payload.entry, destination);
      return;
    }
    const name = payload.path.split('/').pop() ?? payload.path;
    const target = destination ? `${destination}/${name}` : name;
    if (target !== payload.path) onMoveFolder(payload.path, target);
  };

  const dragOver = (event: ReactDragEvent, destination: string): void => {
    if (!drag || !canDropOn(destination)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    setDropTarget(destination);
  };

  const dragLeave = (event: ReactDragEvent, destination: string): void => {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    setDropTarget((current) => (current === destination ? null : current));
  };

  const breadcrumbSegments: Array<{ label: string; path: string }> = [{ label: rootLabel, path: '' }];
  if (currentFolder) {
    const parts = currentFolder.split('/');
    parts.forEach((part, index) => {
      breadcrumbSegments.push({ label: part, path: parts.slice(0, index + 1).join('/') });
    });
  }

  const renderContextMenu = (): JSX.Element | null => {
    if (!contextMenu) return null;
    const items: ShelfAction[] = [];
    if (contextMenu.entry) {
      const entry = contextMenu.entry;
      items.push({ label: '打开', onSelect: () => onOpenEntry(entry) });
      if (onTogglePin) {
        items.push({
          label: entry.pinned ? '取消置顶' : '置顶',
          onSelect: () => onTogglePin(entry)
        });
      }
      items.push({
        label: '移动到…',
        onSelect: () =>
          setMoveDialog({ type: 'entry', entry, destination: entry.folderPath || '' })
      });
      items.push(...(getEntryActions?.(entry) ?? []));
    } else if (contextMenu.folder !== undefined) {
      const folder = contextMenu.folder;
      if (folder !== '') {
        items.push({ label: '打开', onSelect: () => onNavigate(folder) });
        items.push({ label: '新建子文件夹…', onSelect: () => onCreateFolder(folder) });
        items.push({ label: '重命名…', onSelect: () => onRenameFolder(folder) });
        items.push({ label: '移动到…', onSelect: () => setMoveDialog({ type: 'folder', path: folder, destination: '' }) });
        items.push({ label: '删除文件夹', danger: true, onSelect: () => onDeleteFolder(folder) });
      } else {
        items.push({ label: '新建文件夹…', onSelect: () => onCreateFolder('') });
      }
    }
    return createPortal(
      <div
        ref={contextRef}
        className="kr-shelf-context-menu"
        role="menu"
        aria-label={contextMenuLabel}
        style={{
          left: Math.min(contextMenu.x, Math.max(8, window.innerWidth - 220)),
          top: Math.min(contextMenu.y, Math.max(8, window.innerHeight - 280))
        }}
      >
        {items.map((item) => (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            className={'kr-shelf-context-menu__item' + (item.danger ? ' is-danger' : '')}
            onClick={() => {
              setContextMenu(null);
              item.onSelect();
            }}
          >
            {item.label}
          </button>
        ))}
      </div>,
      getAppPortalRoot()
    );
  };

  const moveDialogNode = moveDialog ? (
    <div
      className="kr-modal-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) setMoveDialog(null);
      }}
    >
      <div
        className="kr-modal kr-modal--folder kr-shelf-move-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={moveDialog.type === 'entry' ? `移动「${moveDialog.entry.title}」` : '移动文件夹'}
        onClick={(event) => event.stopPropagation()}
      >
        <h2>{moveDialog.type === 'entry' ? `移动「${moveDialog.entry.title}」` : '移动文件夹'}</h2>
        <p className="kr-muted">选择目标文件夹。也可以直接拖拽图标到文件夹上。</p>
        <ul className="kr-shelf-move-dialog__list" role="listbox" aria-label="目标文件夹">
          {[{ path: '', label: rootLabel, depth: 0 }, ...allNodes.map((node) => ({
            path: node.path,
            label: node.name,
            depth: node.path.split('/').length
          }))].map((option) => {
            const disabled =
              moveDialog.type === 'folder' &&
              (option.path === moveDialog.path ||
                option.path.startsWith(moveDialog.path + '/'));
            return (
              <li key={option.path || '__root__'}>
                <button
                  type="button"
                  role="option"
                  aria-selected={moveDialog.destination === option.path}
                  disabled={disabled}
                  className={moveDialog.destination === option.path ? 'is-selected' : undefined}
                  style={{ paddingLeft: 10 + option.depth * 16 }}
                  onClick={() =>
                    setMoveDialog((current) =>
                      current ? { ...current, destination: option.path } : current
                    )
                  }
                >
                  {option.label}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="kr-modal__actions">
          <button type="button" className="kr-ghost" onClick={() => setMoveDialog(null)}>
            取消
          </button>
          <button
            type="button"
            className="kr-primary"
            onClick={() => {
              const target = moveDialog;
              setMoveDialog(null);
              if (target.type === 'entry') {
                if ((target.entry.folderPath || '') !== target.destination) {
                  onMoveEntry(target.entry, target.destination);
                }
              } else {
                const name = target.path.split('/').pop() ?? target.path;
                const next = target.destination ? `${target.destination}/${name}` : name;
                if (next !== target.path) onMoveFolder(target.path, next);
              }
            }}
          >
            移动
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <div className="kr-shelf-shell">
      <aside className="kr-shelf__sidebar" aria-label="文件夹">
        <div className="kr-folder-tree__head">
          <strong>文件夹</strong>
          <button
            type="button"
            title={currentFolder ? '在当前位置新建子文件夹' : '在根目录新建文件夹'}
            onClick={() => onCreateFolder(currentFolder)}
          >
            ＋ 新建
          </button>
        </div>
        <div className="kr-folder-tree__quick">
          <button
            type="button"
            className={currentFolder === '' ? 'is-active' : ''}
            onClick={() => onNavigate('')}
          >
            <span><ShelfInlineFolderIcon /> {rootLabel}</span>
            <span>{entries.length}</span>
          </button>
        </div>
        <FolderTree
          folders={folders}
          selected={currentFolder || null}
          onSelect={onNavigate}
          dropTarget={drag ? dropTarget : null}
          onDragOverFolder={(path, event) => dragOver(event, path)}
          onDragLeaveFolder={(path, event) => dragLeave(event, path)}
          onDropFolder={(path, event) => dropOn(event, path)}
        />
        {currentFolder ? (
          <div className="kr-folder-tree__actions">
            <button type="button" onClick={() => onCreateFolder(currentFolder)}>新建子文件夹</button>
            <button type="button" onClick={() => onRenameFolder(currentFolder)}>重命名</button>
            <button type="button" onClick={() => onDeleteFolder(currentFolder)}>删除</button>
          </div>
        ) : null}
      </aside>
      <div className="kr-shelf__main">
        <div className="kr-shelf-toolbar">
          <nav className="kr-shelf-breadcrumb" aria-label="当前位置">
            {breadcrumbSegments.map((segment, index) => (
              <span key={segment.path || '__root__'} className="kr-shelf-breadcrumb__part">
                {index > 0 ? <span className="kr-shelf-breadcrumb__sep" aria-hidden="true">›</span> : null}
                <button
                  type="button"
                  className={
                    'kr-shelf-breadcrumb__button' +
                    (segment.path === currentFolder ? ' is-current' : '') +
                    (drag && dropTarget === segment.path ? ' is-drop' : '')
                  }
                  onClick={() => onNavigate(segment.path)}
                  onDragOver={(event) => dragOver(event, segment.path)}
                  onDragEnter={(event) => dragOver(event, segment.path)}
                  onDragLeave={(event) => dragLeave(event, segment.path)}
                  onDrop={(event) => dropOn(event, segment.path)}
                >
                  {index === 0 ? <ShelfInlineFolderIcon /> : null}{index === 0 ? ' ' : null}{segment.label}
                </button>
              </span>
            ))}
          </nav>
          {headerExtra}
        </div>
        <div
          className="kr-shelf-content"
          role="region"
          aria-label="文件夹内容"
          onContextMenu={(event) => {
            if (event.target === event.currentTarget) openContext(event, { folder: currentFolder });
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) setSelectedKey('');
          }}
        >
          {directFolders.length === 0 && visibleEntries.length === 0 ? (
            <div className="kr-shelf-empty">
              <p className="kr-muted">{emptyText}</p>
              <button type="button" className="kr-ghost" onClick={() => onCreateFolder(currentFolder)}>
                ＋ 新建文件夹
              </button>
            </div>
          ) : (
            <div className="kr-shelf-grid" role="list" aria-label="图标视图">
              {directFolders.map((folder) => {
                const dropAllowed = drag ? canDropOn(folder.path) : false;
                const selected = currentFolder === folder.path;
                return (
                  <div
                    key={folder.path}
                    role="button"
                    tabIndex={0}
                    draggable
                    className={
                      'kr-shelf-item kr-shelf-item--folder' +
                      (selected ? ' is-selected' : '') +
                      (drag && dropTarget === folder.path ? ' is-drop' : '')
                    }
                    aria-label={`文件夹：${folder.name}`}
                    title={`文件夹：${folder.name}（双击打开，右键更多操作）`}
                    onDragStart={(event) => beginDrag(event, { type: 'folder', path: folder.path })}
                    onDragEnd={finishDrag}
                    onDragOver={(event) => dragOver(event, folder.path)}
                    onDragEnter={(event) => dragOver(event, folder.path)}
                    onDragLeave={(event) => dragLeave(event, folder.path)}
                    onDrop={(event) => {
                      if (dropAllowed) dropOn(event, folder.path);
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                      setSelectedKey('');
                    }}
                    onDoubleClick={(event) => {
                      event.stopPropagation();
                      onNavigate(folder.path);
                    }}
                    onContextMenu={(event) => openContext(event, { folder: folder.path })}
                    onKeyDown={(event: ReactKeyboardEvent<HTMLDivElement>) => {
                      if (event.key === 'Enter') onNavigate(folder.path);
                      if (event.key === 'F2') onRenameFolder(folder.path);
                      if (event.key === 'Delete') onDeleteFolder(folder.path);
                    }}
                  >
                    <span className="kr-shelf-item__icon">
                      <ShelfIcon kind="folder" />
                    </span>
                    <span className="kr-shelf-item__title">{folder.name}</span>
                  </div>
                );
              })}
              {visibleEntries.map((entry) => {
                const selected = selectedKey === entry.key;
                const openLabel =
                  entry.kind === 'external' || entry.kind === 'external-writing'
                    ? '打开 Word 文档'
                    : entry.kind === 'writing'
                      ? '打开稿件'
                      : entry.kind === 'document'
                        ? '打开文献'
                        : entry.kind === 'idea'
                          ? '打开灵感'
                          : entry.kind === 'note'
                            ? '打开独立笔记'
                            : '打开';
                return (
                  <div
                    key={entry.key}
                    role="button"
                    tabIndex={0}
                    draggable
                    className={
                      'kr-shelf-item' +
                      (selected ? ' is-selected' : '') +
                      (entry.pinned ? ' is-pinned' : '')
                    }
                    aria-label={`${openLabel}：${entry.title}`}
                    title={entry.tooltip ?? `${entry.title}${entry.meta ? '\n' + entry.meta : ''}\n双击打开，右键更多操作，拖动到文件夹归类`}
                    onDragStart={(event) => beginDrag(event, { type: 'entry', entry })}
                    onDragEnd={finishDrag}
                    onClick={(event) => {
                      event.stopPropagation();
                      setSelectedKey(entry.key);
                    }}
                    onDoubleClick={(event) => {
                      event.stopPropagation();
                      onOpenEntry(entry);
                    }}
                    onContextMenu={(event) => openContext(event, { entry })}
                    onKeyDown={(event: ReactKeyboardEvent<HTMLDivElement>) => {
                      if (event.key === 'Enter') onOpenEntry(entry);
                    }}
                  >
                    <span className="kr-shelf-item__icon">
                      <ShelfIcon kind={entry.kind} />
                    </span>
                    {entry.pinned ? (
                      <span className="kr-shelf-item__pin" title="已置顶" aria-label="已置顶">
                        <ShelfPinIcon />
                      </span>
                    ) : null}
                    <span className="kr-shelf-item__title">{entry.title}</span>
                    {entry.meta ? <span className="kr-shelf-item__meta">{entry.meta}</span> : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      {renderContextMenu()}
      {moveDialogNode}
    </div>
  );
}
