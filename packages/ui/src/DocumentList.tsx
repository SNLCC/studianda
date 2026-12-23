import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import { createPortal } from 'react-dom';
import {
  documentTypeLabel,
  type BookOcrJobRecord,
  type DocumentOcrStatus,
  type DocumentSummary
} from '@studianda/shared';
import { bookOcrActive, bookOcrMenuLabel, ocrBadge } from './ocr-labels.js';
import { onHostKeyDown } from './host-scope.js';

/** 文献库排序方式；manual = 默认排序（拖拽调整，只有拖拽会改变它）。 */
export type LibrarySort = 'manual' | 'recent' | 'title' | 'pages' | 'progress' | 'author';

/** 文献库视图：卡片网格 / 紧凑列表。 */
export type LibraryView = 'card' | 'list';

/** 拖拽重排落点：把文献插入到当前显示顺序里这两个邻居之间（null = 最前/最后）。 */
export interface DocumentReorderTarget {
  beforeId: string | null;
  afterId: string | null;
}

/**
 * 列表里的一个著作分组（同一著作的多个版本/译本）。
 *
 * 列表只拿得到当前视图里的文献：分组也因此只对「当前列表里出现 ≥2 条成员」的著作生效。
 * 部分成员被文件夹/类型筛选挡住时退回平铺（仍显示「N 个版本」徽标），避免组行
 * 展开后看不到其它版本。
 */
interface WorkGroupEntry {
  workId: string;
  /** 当前列表里出现的组员（含主版本），至少 2 条。 */
  members: DocumentSummary[];
  /** 组行展示 / 点击打开的主版本；缺失时回退到列表里第一个成员。 */
  primary: DocumentSummary;
  /** 组内版本总数（服务端 workDocumentCount，可能大于当前列表里的成员数）。 */
  totalCount: number;
}

/** 列表渲染顺序：普通文献卡片，或折叠起来的著作组。 */
type DocumentListEntry =
  | { kind: 'document'; document: DocumentSummary }
  | { kind: 'work'; group: WorkGroupEntry };

/** 组行/成员卡片额外携带的分组上下文。 */
interface WorkCardView {
  group: WorkGroupEntry;
  expanded: boolean;
  /** true = 组行（展示并打开主版本）；false = 展开后的其它版本成员。 */
  isPrimary: boolean;
}

/**
 * 按当前显示顺序计算拖拽落点邻居。
 *
 * 返回 null 表示不需要移动（原位、找不到目标，或拖到自身）。
 * 逻辑抽成纯函数，方便单元/冒烟验证拖到最前/最后与中间的情况。
 */
export function computeReorderTarget(
  orderedIds: string[],
  sourceId: string,
  targetId: string,
  position: 'before' | 'after'
): DocumentReorderTarget | null {
  if (sourceId === targetId) return null;
  const sourceIndex = orderedIds.indexOf(sourceId);
  if (sourceIndex === -1) return null;
  // 先在"去掉被拖动项"的顺序里找目标位置，再取它两侧的邻居。
  const remaining = orderedIds.filter((id) => id !== sourceId);
  const targetIndex = remaining.indexOf(targetId);
  if (targetIndex === -1) return null;
  const insertIndex = targetIndex + (position === 'after' ? 1 : 0);
  const beforeId = insertIndex > 0 ? (remaining[insertIndex - 1] ?? null) : null;
  const afterId = insertIndex < remaining.length ? (remaining[insertIndex] ?? null) : null;
  const originalBefore = orderedIds[sourceIndex - 1] ?? null;
  const originalAfter = orderedIds[sourceIndex + 1] ?? null;
  if (beforeId === originalBefore && afterId === originalAfter) return null;
  return { beforeId, afterId };
}

export interface DocumentListProps {
  documents: DocumentSummary[];
  onOpen(document: DocumentSummary): void;
  trash?: boolean;
  onDelete?(document: DocumentSummary): void;
  onRestore?(document: DocumentSummary): void;
  onPurge?(document: DocumentSummary): void;
  /** 打开「文献信息」弹窗（标题/作者/期刊/分类/标签与版本关系一次改完）。 */
  onEditInfo?(document: DocumentSummary): void;
  /** 把文献加入某个项目（由 Workspace 弹项目选择）。 */
  onAssociateProject?(document: DocumentSummary): void;
  /** 附件缺失时重新连接（选择文件并重建副本/索引）。 */
  onRelink?(document: DocumentSummary): void;
  /** 在系统文件管理器中定位该文献的 PDF（宿主不支持时省略）。 */
  onRevealFile?(document: DocumentSummary): void;
  sort?: LibrarySort;
  onSortChange?(sort: LibrarySort): void;
  /** 卡片视图 / 列表视图；默认卡片。 */
  view?: LibraryView;
  onViewChange?(view: LibraryView): void;
  /**
   * 默认排序拖拽是否可用（sort === 'manual' 且非回收站时由上层传 true）。
   * 拖拽落点按 `documents` 当前显示顺序计算（已叠加文件夹/分栏/类型/搜索过滤）。
   */
  reorderable?: boolean;
  /** 拖拽重排请求进行中：暂时停止再次拖动，避免用过期顺序计算邻居。 */
  reorderPending?: boolean;
  onReorder?(documentId: string, target: DocumentReorderTarget): void;
  /**
   * 是否把「同一著作的多个版本/译本」折叠成一张组行卡片。
   *
   * 只在默认视图 / 文件夹视图由上层传 true；搜索、标签、项目视图保持平铺，
   * 避免分组把检索结果合并掉或隐藏命中项。开启后组内卡片整体禁用拖拽
   * （折叠隐藏成员的顺序无法从可见落点推断，见下方 canDrag 注释）。
   */
  groupWorks?: boolean;
  /**
   * 解散某个著作分组（组行上的「拆分」按钮）：只解除版本关联，
   * 文献本身、题录、批注与译文都保留。确认与请求由上层负责；省略时不显示按钮。
   */
  onDissolveWork?(workId: string): void;
  tags?: string[];
  tagFilter?: string;
  onTagFilterChange?(tag: string): void;
  /**
   * 当前生效的检索词（空串表示没有检索）：列表已被上层过滤，
   * 这里只负责把数量与空状态文案换成"搜索结果"口径，避免显示"还没有文献"。
   */
  searchQuery?: string;
  /** 当前选中的文件夹名（null/undefined = 全部文献），用于标题与空状态口径。 */
  folderName?: string | null;
  /** 当前分栏的中文名（全部/著作/论文/其他）；空串表示未启用分栏。 */
  categoryLabel?: string;
  /** 当前类型筛选的中文名；空串表示全部类型。 */
  typeLabel?: string;
  /** 清除分栏/类型筛选（空状态里的按钮，只有筛选生效时才显示）。 */
  onClearFilters?(): void;
  /** documentId -> 文件夹名，卡片上显示归属；当前文件夹内不重复显示。 */
  folderNames?: Record<string, string>;
  /** documentId -> 整本 OCR 任务（显示进度、决定菜单文案）。 */
  ocrJobs?: Record<string, BookOcrJobRecord>;
  /**
   * documentId -> 持久 OCR 覆盖（没有在跑的任务时显示「OCR 32/480」「已完整」）。
   * 任务在跑时以任务的实时进度为准，任务结束/重启后靠这里显示已经识别过多少页。
   */
  ocrStatus?: Record<string, DocumentOcrStatus>;
  /** 启动整本 OCR；已有任务时由上层决定继续/忽略。 */
  onStartOcr?(document: DocumentSummary): void;
  onPauseOcr?(document: DocumentSummary): void;
  onCancelOcr?(document: DocumentSummary): void;
}

function ViewToggle({
  view,
  onViewChange
}: {
  view: LibraryView;
  onViewChange?(view: LibraryView): void;
}): React.JSX.Element {
  return (
    <span className="kr-library__view" role="group" aria-label="文献视图切换">
      <button
        type="button"
        className={view === 'card' ? 'is-active' : ''}
        aria-pressed={view === 'card'}
        title="卡片视图"
        onClick={() => onViewChange?.('card')}
      >
        卡片
      </button>
      <button
        type="button"
        className={view === 'list' ? 'is-active' : ''}
        aria-pressed={view === 'list'}
        title="列表视图（紧凑行）"
        onClick={() => onViewChange?.('list')}
      >
        列表
      </button>
    </span>
  );
}

export function DocumentList({
  documents,
  onOpen,
  trash = false,
  onDelete,
  onRestore,
  onPurge,
  onEditInfo,
  onAssociateProject,
  onRelink,
  onRevealFile,
  sort = 'manual',
  onSortChange,
  view = 'card',
  onViewChange,
  reorderable = false,
  reorderPending = false,
  onReorder,
  groupWorks = false,
  onDissolveWork,
  tags = [],
  tagFilter = '',
  onTagFilterChange,
  searchQuery = '',
  folderName = null,
  categoryLabel = '',
  typeLabel = '',
  onClearFilters,
  folderNames,
  ocrJobs = {},
  ocrStatus = {},
  onStartOcr,
  onPauseOcr,
  onCancelOcr
}: DocumentListProps): React.JSX.Element {
  const searching = searchQuery.length > 0;
  const filterActive = categoryLabel.length > 0 || typeLabel.length > 0;
  const filterSummary = [categoryLabel, typeLabel].filter(Boolean).join(' / ');
  // 手柄在有手动排序能力时一直显示；请求进行中暂时禁用拖动（避免用过期顺序计算邻居）。
  const canReorder = Boolean(reorderable && onReorder && !trash);

  // 展开状态按 workId 记录：组行默认折叠，展开/收起只影响当前列表，不改任何数据。
  const [expandedWorks, setExpandedWorks] = useState<Record<string, boolean>>({});

  /**
   * 按 documents 的当前顺序折叠著作组。
   *
   * 只有 workId 非空、服务端 workDocumentCount >= 2，且当前列表里真的出现 ≥2 条成员时
   * 才折叠；其余情况按普通文献渲染（平铺视图仍会显示「N 个版本」徽标）。
   */
  const buildGroupedOrder = (): DocumentListEntry[] => {
    const membersByWork = new Map<string, DocumentSummary[]>();
    for (const document of documents) {
      const workId = (document.workId ?? '').trim();
      if (!workId || (document.workDocumentCount ?? 0) < 2) continue;
      const members = membersByWork.get(workId);
      if (members) members.push(document);
      else membersByWork.set(workId, [document]);
    }
    const order: DocumentListEntry[] = [];
    const renderedWorks = new Set<string>();
    for (const document of documents) {
      const workId = (document.workId ?? '').trim();
      const members = workId ? membersByWork.get(workId) : undefined;
      if (!workId || !members || members.length < 2) {
        order.push({ kind: 'document', document });
        continue;
      }
      if (renderedWorks.has(workId)) continue;
      renderedWorks.add(workId);
      const primary = members.find((member) => member.workPrimary) ?? members[0];
      if (!primary) continue;
      const totalCount = members.reduce(
        (count, member) => Math.max(count, member.workDocumentCount ?? 0),
        members.length
      );
      order.push({ kind: 'work', group: { workId, members, primary, totalCount } });
    }
    return order;
  };

  const listEntries = groupWorks ? buildGroupedOrder() : null;
  const groupedMode = Boolean(listEntries?.some((entry) => entry.kind === 'work'));
  /**
   * 分组视图整体禁用拖拽：折叠后组内隐藏成员的顺序无法从可见落点推断，
   * 按 documents 全量顺序算邻居会把文献插到看不见的位置。宁可暂时不支持拖拽，
   * 也不产生错误的默认顺序（非分组文献在分组视图里同样暂停拖动）。
   */
  const canDrag = canReorder && !reorderPending && !groupedMode;
  /** 分组视图里不显示拖拽手柄，避免暗示可以拖动。 */
  const showReorderHandle = canReorder && !groupedMode;

  // 拖拽只在默认排序使用；落点按当前显示顺序（documents 已经过滤/排序）计算邻居。
  const [dragState, setDragState] = useState<{
    sourceId: string;
    overId: string;
    position: 'before' | 'after';
  } | null>(null);
  const dragRef = useRef<{ sourceId: string; overId: string; position: 'before' | 'after' } | null>(
    null
  );
  // HTML5 拖拽结束后个别平台仍会补一次 click，拖拽后的 300ms 内忽略打开动作。
  const lastDragEndAt = useRef(0);

  // 行级操作统一收进「⋯」菜单：同一时刻只开一个；点空白处或 Esc 关闭。
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  // 菜单浮层位置（fixed 坐标）：渲染到 body，避免被 .kr-app-content 的滚动容器裁掉。
  const [menuPos, setMenuPos] = useState<{
    top?: number;
    bottom?: number;
    right?: number;
    left?: number;
    maxHeight: number;
  } | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!openMenuId) return undefined;
    const close = (): void => {
      setOpenMenuId(null);
      setMenuPos(null);
    };
    const closeOnOutside = (event: Event): void => {
      const target = event.target;
      if (target instanceof Element && target.closest('.kr-doc-menu, .kr-doc-menu__items')) {
        return;
      }
      close();
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      close();
      menuTriggerRef.current?.focus();
    };
    // 页面滚动/窗口拉伸后 fixed 菜单会脱锚：直接关掉，避免菜单悬在错误位置。
    const closeOnViewportChange = (event: Event): void => {
      if (event.target instanceof Element && event.target.closest('.kr-doc-menu__items')) return;
      close();
    };
    document.addEventListener('pointerdown', closeOnOutside);
    window.addEventListener('scroll', closeOnViewportChange, true);
    window.addEventListener('resize', closeOnViewportChange);
    const removeKeyDown = onHostKeyDown(closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside);
      window.removeEventListener('scroll', closeOnViewportChange, true);
      window.removeEventListener('resize', closeOnViewportChange);
      removeKeyDown();
    };
  }, [openMenuId]);

  const clearDrag = (): void => {
    dragRef.current = null;
    setDragState(null);
  };

  const handleDragStart = (
    event: React.DragEvent<HTMLLIElement>,
    document: DocumentSummary
  ): void => {
    if (!canDrag) return;
    // 从操作按钮上按下时不要启动拖拽，避免影响点击操作。
    if (event.target instanceof Element && event.target.closest('button')) {
      event.preventDefault();
      return;
    }
    dragRef.current = { sourceId: document.id, overId: '', position: 'before' };
    setDragState(dragRef.current);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', document.id);
  };

  const handleDragOver = (
    event: React.DragEvent<HTMLLIElement>,
    document: DocumentSummary
  ): void => {
    const current = dragRef.current;
    if (!current || !canDrag) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (current.sourceId === document.id) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const position: 'before' | 'after' =
      event.clientY - rect.top > rect.height / 2 ? 'after' : 'before';
    if (current.overId !== document.id || current.position !== position) {
      const next = { ...current, overId: document.id, position };
      dragRef.current = next;
      setDragState(next);
    }
  };

  const handleDragLeave = (
    event: React.DragEvent<HTMLLIElement>,
    document: DocumentSummary
  ): void => {
    const current = dragRef.current;
    if (!current || current.overId !== document.id) return;
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    const cleared = { ...current, overId: '' };
    dragRef.current = cleared;
    setDragState(cleared);
  };

  const handleDrop = (event: React.DragEvent<HTMLLIElement>, document: DocumentSummary): void => {
    event.preventDefault();
    const current = dragRef.current;
    if (
      !current ||
      !canDrag ||
      current.sourceId === document.id ||
      current.overId !== document.id
    ) {
      clearDrag();
      return;
    }
    clearDrag();
    lastDragEndAt.current = Date.now();
    const target = computeReorderTarget(
      documents.map((item) => item.id),
      current.sourceId,
      document.id,
      current.position
    );
    if (!target) return;
    onReorder?.(current.sourceId, target);
  };

  const handleDragEnd = (): void => {
    lastDragEndAt.current = Date.now();
    clearDrag();
  };

  const dragProps = (
    document: DocumentSummary
  ): Partial<React.HTMLAttributes<HTMLLIElement>> =>
    canDrag
      ? {
          draggable: true,
          onDragStart: (event) => handleDragStart(event, document),
          onDragOver: (event) => handleDragOver(event, document),
          onDragLeave: (event) => handleDragLeave(event, document),
          onDrop: (event) => handleDrop(event, document),
          onDragEnd: handleDragEnd
        }
      : {};

  const dragClassName = (document: DocumentSummary): string => {
    if (!canDrag) return '';
    let value = '';
    if (dragState?.sourceId === document.id) value += ' is-dragging';
    if (dragState && dragState.overId === document.id && dragState.sourceId !== document.id) {
      value += dragState.position === 'after' ? ' is-drop-after' : ' is-drop-before';
    }
    return value;
  };

  // 数量口径：回收站 / 搜索结果 / 文件夹 / 全部文献，再叠加分栏与类型。
  const scopeLabel = trash
    ? '回收站'
    : searching
      ? '搜索结果'
      : folderName
        ? `「${folderName}」`
        : '全部文献';

  // 空状态要能区分：回收站空 / 搜索无结果 / 文件夹为空 / 当前分栏或类型下没有文献。
  let emptyTitle: string;
  let emptyHint: string;
  if (trash) {
    emptyTitle = '回收站是空的。';
    emptyHint = '从文献库删除的文献会先进入这里。';
  } else if (searching) {
    emptyTitle = `没有找到含有「${searchQuery}」的文献。`;
    emptyHint = filterActive
      ? `当前还叠加了「${filterSummary}」筛选，可以换关键词或清除筛选后再试。`
      : '换个关键词，或清空搜索框查看全部文献。';
  } else if (filterActive) {
    emptyTitle = folderName
      ? `「${folderName}」里没有「${filterSummary}」的文献。`
      : `当前范围没有「${filterSummary}」的文献。`;
    emptyHint = '切换上面的分栏或类型，或清除筛选查看全部文献。';
  } else if (folderName) {
    emptyTitle = `「${folderName}」还没有文献。`;
    emptyHint = '在文献卡片上点「编辑分类」可以把已有文献移入这个文件夹，或导入新文献。';
  } else {
    emptyTitle = '还没有文献。';
    emptyHint = '点击右上角「导入文献」，文件会复制到本地资料目录。';
  }

  const groupedDragHint = '同一著作已折叠为一组；分组视图暂不支持拖拽排序';
  const sortHint =
    sort === 'manual'
      ? groupedMode
        ? groupedDragHint
        : '默认排序：拖动卡片/列表可调整顺序，其它排序只是浏览'
      : '仅浏览排序，不改变默认顺序；拖拽请切回「默认排序」';
  const dragHint = groupedMode
    ? groupedDragHint
    : searching
      ? '拖动 ⋮⋮ 可在当前搜索结果内调整默认顺序'
      : '拖动 ⋮⋮ 调整默认顺序';

  // 卡片/行上的 OCR 标识：任务在跑时显示实时进度并标「识别中」；
  // 任务结束/过期后显示持久覆盖（差几页 / 已完整），从没识别过就不占位置。
  const renderOcrBadge = (
    document: DocumentSummary,
    className: string
  ): React.JSX.Element | null => {
    const badge = ocrBadge(ocrJobs[document.id], ocrStatus[document.id]);
    if (!badge) return null;
    return (
      <span
        className={`${className} is-${badge.tone}`}
        title={badge.title}
        role={badge.tone === 'running' || badge.tone === 'stalled' ? 'status' : undefined}
      >
        {badge.text}
      </span>
    );
  };

  /**
   * 版本标注回退顺序：versionLabel → 「年份 · 出版社」→「版本」。
   * 只在描述「这是同一著作的哪一版」时使用，不承载其它题录信息。
   */
  const versionLabelText = (document: DocumentSummary): string => {
    const label = (document.versionLabel ?? '').trim();
    if (label) return label;
    const year = (document.year ?? '').trim();
    const publication = (document.publication ?? '').trim();
    if (year && publication) return `${year} · ${publication}`;
    return year || publication || '版本';
  };

  /**
   * 未折叠成组行的已分组文献的小徽标：不改变布局，只补充版本信息。
   *
   * 既用于平铺视图（groupWorks=false），也用于分组视图里因筛选只剩部分成员、
   * 无法折叠的文献——此时仍要让用户知道它属于某个著作分组。
   */
  const renderFlatWorkBadge = (document: DocumentSummary): React.JSX.Element | null => {
    const workId = (document.workId ?? '').trim();
    const total = document.workDocumentCount ?? 0;
    if (!workId || total < 2) return null;
    // 非主版本额外标出版本标注；没有标注时明确写「非主版本」，不暗示是重复条目。
    const extra = document.workPrimary
      ? ''
      : (document.versionLabel ?? '').trim() || '非主版本';
    return (
      <span
        className="kr-work-badge kr-work-badge--flat"
        title={`同一著作共 ${total} 个版本/译本；题录、批注、译文各自独立`}
      >
        {total} 个版本{extra ? ` · ${extra}` : ''}
      </span>
    );
  };

  /** 组行徽标：告诉用户组行下面还有几个版本/译本。 */
  const renderGroupBadge = (group: WorkGroupEntry): React.JSX.Element => (
    <span
      className="kr-work-badge kr-work-badge--group"
      title={`同一著作共 ${group.totalCount} 个版本/译本；题录、批注、译文各自独立`}
    >
      另有 {group.totalCount - 1} 个版本/译本
    </span>
  );

  /** 展开后的成员徽标：优先版本标注，其次「年份 · 出版社」，都没有时显示「版本」。 */
  const renderMemberBadge = (document: DocumentSummary): React.JSX.Element => (
    <span className="kr-work-badge kr-work-badge--member" title="同一著作的其它版本/译本">
      {versionLabelText(document)}
    </span>
  );


  /** 组行上的展开/收起按钮（点击不触发展开组行打开主版本）。 */
  const renderWorkToggle = (workView: WorkCardView): React.JSX.Element => {
    const { group, expanded } = workView;
    return (
      <button
        type="button"
        className="kr-work-toggle"
        aria-expanded={expanded}
        title={expanded ? '收起该著作的其它版本' : `展开该著作的 ${group.totalCount - 1} 个版本/译本`}
        onClick={(event) => {
          event.stopPropagation();
          setExpandedWorks((current) => ({
            ...current,
            [group.workId]: !current[group.workId]
          }));
        }}
      >
        {expanded ? '收起版本' : `展开 ${group.totalCount - 1} 个版本`}
      </button>
    );
  };

  /**
   * 组行上的「拆分」：解散该著作分组。
   *
   * 只在折叠状态的组行显示，且上层没提供 onDissolveWork 时不渲染；
   * 确认与 Core 请求由上层负责，这里只负责阻止冒泡（避免顺带打开主版本）。
   */
  const renderWorkDissolve = (workView: WorkCardView): React.JSX.Element | null => {
    if (!onDissolveWork || workView.expanded) return null;
    return (
      <button
        type="button"
        className="kr-work-dissolve"
        title="拆分该著作：文献本身、题录、批注与译文都保留，只是不再并列为同一著作的版本"
        onClick={(event) => {
          event.stopPropagation();
          onDissolveWork(workView.group.workId);
        }}
      >
        拆分
      </button>
    );
  };

  /** 组行操作区：展开/收起版本 + 拆分分组（默认折叠为一条，需要时可展开）。 */
  const renderWorkActions = (workView: WorkCardView): React.JSX.Element => (
    <span className="kr-work-group-actions">
      {renderWorkToggle(workView)}
      {renderWorkDissolve(workView)}
    </span>
  );

  // 卡片与列表共用的类型/文件夹徽标；extra 用于追加著作版本徽标。
  const renderBadges = (
    typeBadge: string,
    typeUnfiled: boolean,
    folderLabel: string,
    extra?: React.JSX.Element | null
  ): React.JSX.Element => (
    <span className="kr-doc-card__badges">
      <span
        className={`kr-doc-card__type${typeUnfiled ? ' is-unfiled' : ''}`}
        title={`文献类型：${typeBadge}`}
      >
        {typeBadge}
      </span>
      {folderLabel ? (
        <span className="kr-doc-card__folder" title={`所在文件夹：${folderLabel}`}>
          {folderLabel}
        </span>
      ) : null}
      {extra}
    </span>
  );

  // 行级操作统一收进「⋯」菜单（卡片右上角 / 列表行尾）。
  // 附件缺失的「重新连接」仍单独可见：它是"继续读"的主路径，不藏进菜单。
  const toggleDocMenu = (
    document: DocumentSummary,
    event: React.MouseEvent<HTMLElement>
  ): void => {
    if (openMenuId === document.id) {
      setOpenMenuId(null);
      setMenuPos(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const gap = 6;
    const estimatedHeight = 360;
    const spaceBelow = window.innerHeight - rect.bottom - gap - 8;
    const spaceAbove = rect.top - gap - 8;
    // 下方放不下且上方更宽裕时向上展开；两种方向都用 maxHeight + 滚动兜底。
    const placeAbove = spaceBelow < Math.min(estimatedHeight, 260) && spaceAbove > spaceBelow;
    setMenuPos({
      ...(placeAbove
        ? { bottom: window.innerHeight - rect.top + gap }
        : { top: rect.bottom + gap }),
      right: Math.max(8, window.innerWidth - rect.right),
      maxHeight: Math.max(160, Math.min(estimatedHeight, placeAbove ? spaceAbove : spaceBelow))
    });
    setOpenMenuId(document.id);
  };

  /** 右键文献卡片/列表行：复用同一套操作菜单，但把浮层定位到指针位置。 */
  const openDocContextMenu = (
    document: DocumentSummary,
    event: React.MouseEvent<HTMLElement>
  ): void => {
    if (event.target instanceof Element && event.target.closest('.kr-doc-menu__items')) return;
    event.preventDefault();
    event.stopPropagation();
    const gap = 6;
    const width = 220;
    const estimatedHeight = 360;
    const x = event.clientX;
    const y = event.clientY;
    const spaceBelow = window.innerHeight - y - gap - 8;
    const spaceAbove = y - gap - 8;
    const placeAbove =
      spaceBelow < Math.min(estimatedHeight, 260) && spaceAbove > spaceBelow;
    setMenuPos({
      ...(placeAbove
        ? { bottom: window.innerHeight - y + gap }
        : { top: y + gap }),
      left: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
      maxHeight: Math.max(160, Math.min(estimatedHeight, placeAbove ? spaceAbove : spaceBelow))
    });
    setOpenMenuId(document.id);
  };

  const renderDocMenu = (document: DocumentSummary): React.JSX.Element => {
    const open = openMenuId === document.id;
    const items: Array<{
      key: string;
      label: string;
      onSelect?: (document: DocumentSummary) => void;
      disabled?: boolean;
      danger?: boolean;
      separatorBefore?: boolean;
    }> = [];
    if (trash) {
      if (onRestore) items.push({ key: 'restore', label: '恢复', onSelect: onRestore });
      if (onPurge) {
        items.push({ key: 'purge', label: '彻底删除', onSelect: onPurge, danger: true });
      }
    } else {
      const openAction =
        document.missing_file === true && onRelink
          ? {
              key: 'open',
              label: '重新连接并打开',
              onSelect: onRelink
            }
          : {
              key: 'open',
              label: '打开文献',
              onSelect: onOpen
            };
      items.push(openAction);
      if (onStartOcr) {
        const ocrJob = ocrJobs[document.id];
        items.push({
          key: 'ocr',
          label: bookOcrMenuLabel(ocrJob, ocrStatus[document.id]),
          disabled: Boolean(
            ocrJob &&
              (ocrJob.state === 'running' ||
                ocrJob.state === 'queued' ||
                ocrJob.state === 'cancelling')
          ),
          onSelect: onStartOcr
        });
        if (ocrJob && (ocrJob.state === 'running' || ocrJob.state === 'queued') && onPauseOcr) {
          items.push({ key: 'ocr-pause', label: '暂停整本 OCR', onSelect: onPauseOcr });
        }
        if (ocrJob && bookOcrActive(ocrJob) && onCancelOcr) {
          items.push({
            key: 'ocr-cancel',
            label: '停止整本 OCR',
            onSelect: onCancelOcr,
            danger: true
          });
        }
      }
      if (onRevealFile) {
        items.push({
          key: 'reveal',
          label: '打开本地文件位置',
          onSelect: onRevealFile,
          separatorBefore: true
        });
      }
      if (onAssociateProject) {
        items.push({
          key: 'project',
          label: '关联到项目…',
          onSelect: onAssociateProject,
          separatorBefore: true
        });
      }
      if (onEditInfo) {
        items.push({
          key: 'info',
          label: '文献信息',
          onSelect: onEditInfo
        });
      }
      if (onDelete) {
        items.push({
          key: 'delete',
          label: '移入应用回收站',
          onSelect: onDelete,
          danger: true,
          separatorBefore: true
        });
      }
    }
    if (items.length === 0) return <span className="kr-doc-menu" />;
    return (
      <span className="kr-doc-menu">
        <button
          type="button"
          className="kr-doc-menu__trigger"
          title={open ? '收起操作菜单' : '更多操作'}
          aria-label={open ? '收起操作菜单' : '更多操作'}
          aria-haspopup="menu"
          aria-expanded={open}
          ref={open ? menuTriggerRef : undefined}
          onClick={(event) => {
            event.stopPropagation();
            toggleDocMenu(document, event);
          }}
        >
          ⋯
        </button>
        {open && menuPos
          ? createPortal(
              <span
                className="kr-doc-menu__items is-portal"
                role="menu"
                aria-label={`《${document.name}》的操作`}
                style={{
                  top: menuPos.top,
                  bottom: menuPos.bottom,
                  left: menuPos.left,
                  right: menuPos.right,
                  maxHeight: menuPos.maxHeight
                }}
              >
                {items.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    role="menuitem"
                    disabled={item.disabled}
                    className={
                      item.danger
                        ? `is-danger${item.separatorBefore ? ' is-separated' : ''}`
                        : undefined
                    }
                    onClick={(event) => {
                      event.stopPropagation();
                      if (item.disabled) return;
                      setOpenMenuId(null);
                      setMenuPos(null);
                      item.onSelect?.(document);
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </span>,
              globalThis.document.body
            )
          : null}
      </span>
    );
  };

  const renderMissingChip = (): React.JSX.Element => (
    <span className="kr-doc-card__missing" title="附件缺失：索引、批注与笔记仍在">
      附件缺失
    </span>
  );

  const renderRelinkButton = (document: DocumentSummary): React.JSX.Element | null =>
    missingRelink(document) ? (
      <button
        type="button"
        className="kr-doc-card__relink"
        title="选择文件重新连接这份文献"
        onClick={(event) => {
          event.stopPropagation();
          onRelink?.(document);
        }}
      >
        重新连接
      </button>
    ) : null;

  const missingRelink = (document: DocumentSummary): boolean =>
    document.missing_file === true && !trash && Boolean(onRelink);

  const activate = (document: DocumentSummary): void => {
    if (Date.now() - lastDragEndAt.current < 300) return;
    if (missingRelink(document)) {
      onRelink?.(document);
      return;
    }
    onOpen(document);
  };

  const renderCard = (
    document: DocumentSummary,
    workView?: WorkCardView
  ): React.JSX.Element => {
    const missing = document.missing_file === true && !trash;
    const typeBadge = documentTypeLabel(document.docType);
    const typeUnfiled = !(document.docType ?? '').trim();
    const folderLabel =
      !trash && !folderName && document.folderId
        ? (folderNames?.[document.folderId] ?? '')
        : '';
    const progress = Math.max(
      3,
      Math.min(100, (document.currentPage / Math.max(1, document.pages)) * 100)
    );
    const isGroupRow = workView?.isPrimary === true;
    const workClass = workView ? (isGroupRow ? ' kr-work-group' : ' kr-work-member') : '';
    // 组行显示「另有 N 个版本/译本」，展开后的成员显示各自的版本标注；
    // 平铺视图（groupWorks=false）则在普通卡片上补一个版本徽标。
    const workBadge = workView
      ? isGroupRow
        ? renderGroupBadge(workView.group)
        : renderMemberBadge(document)
      : renderFlatWorkBadge(document);
    return (
      <li
        key={document.id}
        className={`kr-doc-card${trash ? ' is-trash' : ''}${missing ? ' is-missing-file' : ''}${dragClassName(document)}${workClass}`}
        role={trash ? undefined : 'button'}
        tabIndex={trash ? undefined : 0}
        title={
          trash
            ? undefined
            : missing
              ? `${document.name}（附件缺失，点击重新连接）`
              : document.name
        }
        onClick={
          trash
            ? undefined
            : (event) => {
                if (event.target instanceof Element && event.target.closest('button')) return;
                activate(document);
              }
        }
        onContextMenu={(event) => openDocContextMenu(document, event)}
        onKeyDown={
          trash
            ? undefined
            : (event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  activate(document);
                }
              }
        }
        {...dragProps(document)}
      >
        <div className="kr-doc-card__menu">{renderDocMenu(document)}</div>

        <div className="kr-doc-card__body">
          <div className="kr-doc-card__title-row">
            {showReorderHandle ? (
              <span
                className="kr-doc-card__drag"
                title="拖动调整默认顺序"
                aria-hidden="true"
                onClick={(event) => event.stopPropagation()}
              >
                ⋮⋮
              </span>
            ) : null}
            <span className="kr-doc-card__title" title={document.name}>{document.name}</span>
            {missing ? renderMissingChip() : null}
            {renderRelinkButton(document)}
          </div>
          {renderBadges(typeBadge, typeUnfiled, folderLabel, workBadge)}
          {workView && isGroupRow ? renderWorkActions(workView) : null}
          <span className="kr-doc-card__meta">
            {document.pages} 页 · 读至第 {Math.min(document.currentPage, document.pages)} 页
          </span>
          {renderOcrBadge(document, 'kr-doc-card__ocr')}
          <span className="kr-doc-card__state">
            {document.fileState.storageKind === 'zotero'
              ? 'Zotero 本地只读链接 · 不复制附件'
              : document.fileState.storageKind === 'zotero_cache'
                ? 'Zotero 云端附件缓存副本'
                : '应用保存的 PDF 副本 · 原文件不变'}
          </span>
          <span className="kr-doc-card__progress" aria-hidden="true">
            <span style={{ width: `${progress}%` }} />
          </span>
          <div className="kr-doc-card__byline">
            {document.author ? (
              <span className="kr-doc-card__author">@{document.author}</span>
            ) : null}
            {document.publication ? (
              <span className="kr-doc-card__publication" title={document.publication}>
                {document.publication}
              </span>
            ) : null}
            {document.tags.map((tag) => (
              <span className="kr-doc-card__tag" key={tag}>
                {tag}
              </span>
            ))}
          </div>
        </div>
      </li>
    );
  };

  const renderRow = (
    document: DocumentSummary,
    workView?: WorkCardView
  ): React.JSX.Element => {
    const missing = document.missing_file === true && !trash;
    const typeBadge = documentTypeLabel(document.docType);
    const typeUnfiled = !(document.docType ?? '').trim();
    const folderLabel =
      !trash && !folderName && document.folderId
        ? (folderNames?.[document.folderId] ?? '')
        : '';
    const progress = Math.max(
      3,
      Math.min(100, (document.currentPage / Math.max(1, document.pages)) * 100)
    );
    const isGroupRow = workView?.isPrimary === true;
    const workClass = workView ? (isGroupRow ? ' kr-work-group' : ' kr-work-member') : '';
    const workBadge = workView
      ? isGroupRow
        ? renderGroupBadge(workView.group)
        : renderMemberBadge(document)
      : renderFlatWorkBadge(document);
    return (
      <li
        key={document.id}
        className={`kr-doc-row${trash ? ' is-trash' : ''}${missing ? ' is-missing-file' : ''}${dragClassName(document)}${workClass}`}
        role={trash ? undefined : 'button'}
        tabIndex={trash ? undefined : 0}
        title={
          trash
            ? undefined
            : missing
              ? `${document.name}（附件缺失，点击重新连接）`
              : document.name
        }
        onClick={
          trash
            ? undefined
            : (event) => {
                if (event.target instanceof Element && event.target.closest('button')) return;
                activate(document);
              }
        }
        onContextMenu={(event) => openDocContextMenu(document, event)}
        onKeyDown={
          trash
            ? undefined
            : (event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  activate(document);
                }
              }
        }
        {...dragProps(document)}
      >
        {showReorderHandle ? (
          <span
            className="kr-doc-row__drag"
            title="拖动调整默认顺序"
            aria-hidden="true"
            onClick={(event) => event.stopPropagation()}
          >
            ⋮⋮
          </span>
        ) : null}
        <div className="kr-doc-row__main">
          <span className="kr-doc-row__title" title={document.name}>{document.name}</span>
          <span className="kr-doc-row__badges">
            {renderBadges(typeBadge, typeUnfiled, folderLabel, workBadge)}
            {missing ? renderMissingChip() : null}
            {renderRelinkButton(document)}
            {workView && isGroupRow ? renderWorkActions(workView) : null}
          </span>
        </div>
        <span className="kr-doc-row__meta">
          {document.pages} 页 · 读至第 {Math.min(document.currentPage, document.pages)} 页
        </span>
        {renderOcrBadge(document, 'kr-doc-row__ocr')}
        <span className="kr-doc-row__progress" aria-hidden="true">
          <span style={{ width: `${progress}%` }} />
        </span>
        <span className="kr-doc-row__actions">
          {renderDocMenu(document)}
        </span>
      </li>
    );
  };

  /** 按当前视图渲染一张普通文献卡片/行。 */
  const renderItem = (document: DocumentSummary): React.JSX.Element =>
    view === 'list' ? renderRow(document) : renderCard(document);

  /** 带分组上下文的卡片/行（组行或展开后的成员）。 */
  const renderItemWithWork = (
    document: DocumentSummary,
    workView: WorkCardView
  ): React.JSX.Element =>
    view === 'list' ? renderRow(document, workView) : renderCard(document, workView);

  /**
   * 渲染一个著作组：组行（主版本）在前，展开后依次渲染其余成员。
   * 成员卡片保留原有操作菜单，避免为了看版本而失去重命名/OCR 等入口。
   */
  const renderWorkGroup = (group: WorkGroupEntry): React.JSX.Element[] => {
    const expanded = Boolean(expandedWorks[group.workId]);
    const workView: WorkCardView = { group, expanded, isPrimary: true };
    const nodes: React.JSX.Element[] = [renderItemWithWork(group.primary, workView)];
    if (!expanded) return nodes;
    for (const member of group.members) {
      if (member.id === group.primary.id) continue;
      nodes.push(renderItemWithWork(member, { group, expanded, isPrimary: false }));
    }
    return nodes;
  };

  return (
    <section className="kr-library">
      <div className="kr-library__filters">
        <div className="kr-library__count">
          {scopeLabel}
          {filterSummary ? ` · ${filterSummary}` : ''} · {documents.length} 份
        </div>
        {!trash ? (
          <>
            <label>
              排序
              <select
                value={sort}
                title={sortHint}
                onChange={(event) => onSortChange?.(event.target.value as LibrarySort)}
              >
                <option value="manual">默认排序（可拖拽）</option>
                <option value="recent">最近导入</option>
                <option value="title">标题</option>
                <option value="author">作者</option>
                <option value="progress">阅读进度</option>
                <option value="pages">页数</option>
              </select>
            </label>
            <label>
              标签
              <select
                value={tagFilter}
                onChange={(event) => onTagFilterChange?.(event.target.value)}
              >
                <option value="">全部标签</option>
                {tags.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
            </label>
            {canReorder ? <span className="kr-library__hint">{dragHint}</span> : null}
          </>
        ) : null}
        <ViewToggle view={view} onViewChange={onViewChange} />
      </div>

      {documents.length === 0 ? (
        <div className="kr-empty">
          <p>{emptyTitle}</p>
          <p className="kr-muted">{emptyHint}</p>
          {filterActive && onClearFilters ? (
            <button type="button" className="kr-empty__clear" onClick={() => onClearFilters()}>
              清除分类/类型筛选
            </button>
          ) : null}
        </div>
      ) : (
        <ul className={view === 'list' ? 'kr-doc-list kr-doc-list--rows' : 'kr-doc-list'}>
          {listEntries
            ? listEntries.flatMap((entry) =>
                entry.kind === 'document'
                  ? [renderItem(entry.document)]
                  : renderWorkGroup(entry.group)
              )
            : documents.map((document) => renderItem(document))}
        </ul>
      )}
    </section>
  );
}
