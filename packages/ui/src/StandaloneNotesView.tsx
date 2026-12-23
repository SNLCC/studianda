import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import { createPortal } from 'react-dom';
import type {
  AnnotationRecord,
  BacklinkRecord,
  DocumentSummary,
  MarkdownInternalTarget,
  NoteFolderRecord,
  NoteRecord,
  ProjectSummary,
} from '@studianda/shared';
import { Backlinks, type BacklinkTarget } from './Backlinks.js';
import { MarkdownEditor, type MarkdownImageUpload } from './MarkdownEditor.js';
import { confirmPurgeNote } from './note-purge.js';
import { onHostKeyDown } from './host-scope.js';
import { resolveConfirm, type ConfirmAction } from './dialog-utils.js';
import { IdentityBadge, IdentityFilterControl } from './IdentityBadge.js';
import { filterByIdentity, type IdentityFilter } from './identity.js';
import {
  buildStandaloneFolderTree,
  collectFolderPaths,
  countStandaloneNotesByFolder,
  countStandaloneTags,
  filterStandaloneNotesByTags,
  type StandaloneFolder
} from './standalone-folders.js';

export interface StandaloneNotesViewProps {
  /** 独立笔记列表（documentId=''），由 app 传入 api.listStandaloneNotes 的结果。 */
  notes: NoteRecord[];
  loading?: boolean;
  error?: string;
  creating?: boolean;
  saving?: boolean;
  deleting?: boolean;
  selectedId: string | null;
  /** 学习计时：只在正常列表中真正打开一篇笔记时上报；回收站/空选择为 null。 */
  onActiveNoteChange?(noteId: string | null): void;
  /** 把当前独立笔记转为写作稿件（保留原笔记与项目/来源关联）。 */
  onCreateWriting?(noteId: string): Promise<void> | void;
  /** 回链：显示由这条独立笔记生成的写作稿件。 */
  loadSourceWritings?(noteId: string): Promise<Array<{ id: string; title: string; updated: string }>>;
  onOpenWriting?(writingId: string): void;
  /** 内部引用弹窗的文献列表。 */
  documents?: DocumentSummary[];
  loadAnnotations?(documentId: string): Promise<AnnotationRecord[]>;
  loadNotes?(documentId: string): Promise<NoteRecord[]>;
  /** 图片上传器（studianda-asset 资源）。 */
  uploadImage?: MarkdownImageUpload;
  loadBacklinks?(target: BacklinkTarget): Promise<BacklinkRecord[]>;
  onOpenBacklink?(backlink: BacklinkRecord): void;
  onOpenInternal?(target: MarkdownInternalTarget): void;
  /** 点击 studianda-asset: 附件链接时回调（app 用 adapter.openNoteAsset）。 */
  onOpenAsset?(url: string): void | Promise<void>;
  onSelect(id: string): void;
  onCreate(): void;
  onSave(id: string, content: string): void;
  /** 软删除：移入回收站（可恢复）。 */
  onDelete(id: string): void;
  /** 从回收站恢复。 */
  onRestore(id: string): void;
  /** 彻底删除独立笔记（不可恢复，同时回收只被它引用的图片资源）。 */
  onPurge(id: string): void;
  /** 确认框实现（宿主注入；默认浏览器原生 confirm）。 */
  confirmAction?: ConfirmAction;
  /** 回收站中的独立笔记（按需加载）。 */
  trashNotes?: NoteRecord[];
  trashLoading?: boolean;
  /** 切换回收站视图：上层据此按需请求 trash 列表。 */
  onTrashChange?(showTrash: boolean): void;
  /** 初始是否显示回收站（默认 false，主要便于测试/恢复视图状态）。 */
  defaultShowTrash?: boolean;
  /** 服务端虚拟文件夹列表（含空文件夹）。 */
  folders?: NoteFolderRecord[];
  /** 全部笔记标签（侧栏标签导航；计数按当前文件夹与搜索统计）。 */
  tags?: string[];
  onCreateFolder?(path: string): void;
  onRenameFolder?(from: string, to: string): void;
  onDeleteFolder?(path: string): void;
  onMoveNote?(noteId: string, folderPath: string): void | Promise<void>;
  /**
   * 列表内拖拽排序：按 ids 顺序持久化 folderPath 内的手动顺序
   * （app 包装 api.reorderStandaloneNotes；'' = 根目录）。
   */
  onReorderNotes?(folderPath: string, ids: string[]): Promise<void> | void;
  /** 批量移入回收站（app 包装 api.batchDeleteStandaloneNotes）。 */
  onBatchDeleteNotes?(ids: string[]): Promise<void> | void;
  /** 批量移动到指定文件夹（app 包装 api.batchMoveStandaloneNotes；'' = 根目录）。 */
  onBatchMoveNotes?(ids: string[], folderPath: string): Promise<void> | void;
  /** 重命名保存：改写正文第一行标题后保存（app 复用 api.updateNote）。 */
  onRenameNote?(id: string, content: string): Promise<void> | void;
  /** 保存笔记标签（app 包装 api.setNoteTags），成功后刷新列表与标签查询。 */
  onSetTags?(noteId: string, tags: string[]): Promise<void>;
  /** 可关联的论文/课题项目（与灵感共用同一批项目）。 */
  projects?: ProjectSummary[];
  /** 把独立笔记关联到项目（projectId='' 取消关联）。 */
  onSetProject?(noteId: string, projectId: string): Promise<void>;
  /** 初始文件夹内联编辑状态（主要便于测试）。 */
  initialFolderEditor?:
    | { mode: 'create'; parent: string }
    | { mode: 'rename'; path: string }
    | null;
  initialFolderDelete?: string | null;
  onRetry?(): void;
}

/**
 * 独立笔记可编辑标题：取内容第一个非空行，去掉常见 Markdown 标记与内部引用语法（不截断）。
 * 重命名输入框用它回填，避免把 40 字截断的展示标题写回正文。
 */
export function standaloneNoteTitleRaw(content: string): string {
  const lines = (content ?? '').replace(/\r\n?/g, '\n').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    return trimmed
      .replace(/^\s*#{1,6}\s+/, '')
      .replace(/^\s*>\s?/, '')
      .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, '')
      .replace(/^\s*([-*+]|\d+[.)])\s+/, '')
      .replace(/[*_~=+`]{1,3}/g, '')
      .replace(/<c:#[0-9a-fA-F]{3,8}>|<\/c>/g, '')
      .replace(/\[\[([^\]]*)\]\]/g, (_match, raw: string) => {
        const separator = raw.indexOf('|');
        const label = separator >= 0 ? raw.slice(separator + 1).trim() : '';
        return label || '内部引用';
      })
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return '';
}

/**
 * 独立笔记标题：取内容第一个非空行，去掉常见 Markdown 标记与内部引用语法，截断到 40 字。
 * 导出为纯函数便于 SSR/冒烟测试。
 */
export function standaloneNoteTitle(content: string): string {
  const plain = standaloneNoteTitleRaw(content);
  if (!plain) return '（未命名笔记）';
  return plain.length > 40 ? `${plain.slice(0, 40)}…` : plain;
}

/**
 * 重命名笔记：只改写正文第一个非空行，保留它的 `#` 标题层级（以及空行结构）。
 * 若正文没有非空行则直接写入标题。空标题原样返回 content（调用方据此判断不提交）。
 * 纯函数，便于审查/测试。
 */
export function renameNoteFirstLine(content: string, nextTitle: string): string {
  const title = (nextTitle ?? '').replace(/\s+/g, ' ').trim();
  if (!title) return content;
  const normalized = (content ?? '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const index = lines.findIndex((line) => line.trim().length > 0);
  if (index < 0) return title;
  const firstLine = lines[index] ?? '';
  const heading = firstLine.match(/^(\s*)(#{1,6})(\s*)/);
  const prefix = heading ? `${heading[1]}${heading[2]} ` : '';
  lines[index] = `${prefix}${title}`;
  return lines.join('\n');
}

/**
 * 拖拽排序：把 draggedId 插到 targetId 前/后（targetId 为 null/找不到时追加到末尾）。
 * 返回新的 id 顺序；纯函数，便于审查/测试。
 */
export function reorderNoteIds(
  ids: string[],
  draggedId: string,
  targetId: string | null,
  position: 'before' | 'after'
): string[] {
  const without = ids.filter((id) => id !== draggedId);
  if (!targetId) return [...without, draggedId];
  const targetIndex = without.indexOf(targetId);
  if (targetIndex < 0) return [...without, draggedId];
  const insertAt = position === 'before' ? targetIndex : targetIndex + 1;
  return [...without.slice(0, insertAt), draggedId, ...without.slice(insertAt)];
}

/**
 * 按给定顺序（服务端 manual_order）排列文件夹树里的笔记。
 *
 * `buildStandaloneFolderTree` 为兼容旧数据仍按创建时间排序，这里用 notes 数组的
 * 顺序覆盖，使拖拽排序结果能立即显示（不依赖 core 返回的排序细节）。
 * 纯函数。
 */
export function orderFolderTreeNotes(
  folder: StandaloneFolder,
  order: ReadonlyMap<string, number>
): StandaloneFolder {
  const rank = (note: NoteRecord): number => order.get(note.id) ?? Number.MAX_SAFE_INTEGER;
  return {
    ...folder,
    notes: [...folder.notes].sort((left, right) => rank(left) - rank(right)),
    children: folder.children.map((child) => orderFolderTreeNotes(child, order))
  };
}

/** 笔记所在文件夹路径（规范化；'' = 根目录）。 */
function noteFolderPath(note: Pick<NoteRecord, 'folderPath'>): string {
  return (note.folderPath ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

/** 笔记栏收起状态的本机持久化 key。 */
export const STANDALONE_SIDEBAR_COLLAPSED_KEY = 'studianda.notes.sidebarCollapsed';
/** 文件夹树的展开/收起状态：切换视图或重启后恢复，不再每次全部展开。 */
export const STANDALONE_COLLAPSED_FOLDERS_KEY = 'studianda.notes.collapsedFolders';

/** 标签导航默认最多展示的标签数；超出时在标题右侧给出「全部 N」，点开再全量显示。 */
export const STANDALONE_TAG_NAV_LIMIT = 8;

/** 读取笔记栏收起状态；localStorage 不可用/内容损坏时用默认值。 */
export function readStandaloneSidebarCollapsed(defaultCollapsed: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(STANDALONE_SIDEBAR_COLLAPSED_KEY);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
  } catch {
    // localStorage 不可用（隐私模式/受限环境）时退回默认值。
  }
  return defaultCollapsed;
}

/** 写入笔记栏收起状态；失败只影响下次默认值，不影响当前交互。 */
export function writeStandaloneSidebarCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(STANDALONE_SIDEBAR_COLLAPSED_KEY, collapsed ? 'true' : 'false');
  } catch {
    // 忽略：仅影响下次是否记住。
  }
}

/**
 * 「移动到…」下拉里代表根目录的哨兵值：真实文件夹路径不允许以 / 开头，
 * 所以用 '/' 区分「根目录」与其他空值。
 */
const ROOT_FOLDER_OPTION_VALUE = '/';

/** 把「移动到…」下拉值转成文件夹路径（哨兵 '/' → 根目录 ''）。 */
export function folderOptionToPath(value: string): string {
  return value === ROOT_FOLDER_OPTION_VALUE ? '' : value;
}


/**
 * 独立笔记本地搜索：标题（首行）、全文、文件夹路径与标签，大小写不敏感；空关键词返回全部。
 * 导出为纯函数便于测试。
 */
export function filterStandaloneNotes(notes: NoteRecord[], keyword: string): NoteRecord[] {
  const query = keyword.trim().toLowerCase();
  if (!query) return notes;
  return notes.filter(
    (note) =>
      standaloneNoteTitle(note.content).toLowerCase().includes(query) ||
      note.content.toLowerCase().includes(query) ||
      (note.folderPath ?? '').toLowerCase().includes(query) ||
      (note.tags ?? []).some((tag) => tag.toLowerCase().includes(query))
  );
}

/**
 * 独立笔记工作区：左侧「文件夹 / 标签」导航 + 当前筛选下的笔记列表，右侧 Markdown 编辑器；
 * 每条笔记下方（选中时）可展开反向链接。
 *
 * 未保存内容按笔记 id 存在组件本地 drafts 里：切换笔记不会丢草稿，保存按钮只在有改动时可用。
 */
export function StandaloneNotesView({
  notes,
  loading = false,
  error = '',
  creating = false,
  saving = false,
  deleting = false,
  selectedId,
  onActiveNoteChange,
  onCreateWriting,
  loadSourceWritings,
  onOpenWriting,
  documents = [],
  loadAnnotations,
  loadNotes,
  uploadImage,
  loadBacklinks,
  onOpenBacklink,
  onOpenInternal,
  onOpenAsset,
  onSelect,
  onCreate,
  onSave,
  onDelete,
  onRestore,
  onPurge,
  confirmAction,
  trashNotes = [],
  trashLoading = false,
  onTrashChange,
  defaultShowTrash = false,
  folders = [],
  tags = [],
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveNote,
  onReorderNotes,
  onBatchDeleteNotes,
  onBatchMoveNotes,
  onRenameNote,
  onSetTags,
  projects = [],
  onSetProject,
  initialFolderEditor = null,
  initialFolderDelete = null,
  onRetry
}: StandaloneNotesViewProps): React.JSX.Element {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [showTrash, setShowTrash] = useState(defaultShowTrash);
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => {
    try {
      const raw = window.localStorage.getItem(STANDALONE_COLLAPSED_FOLDERS_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return new Set(Array.isArray(parsed) ? parsed.filter((path) => typeof path === 'string') : []);
    } catch {
      return new Set();
    }
  });
  const [tagFilter, setTagFilter] = useState<Set<string>>(new Set());
  /** 来源筛选（全部 / 我的 / Agent）：只影响列表/文件夹/计数展示与批量「全选当前筛选结果」。 */
  const [identityFilter, setIdentityFilter] = useState<IdentityFilter>('all');
  const [tagListExpanded, setTagListExpanded] = useState(false);
  const [folderMessage, setFolderMessage] = useState('');
  const [folderEditor, setFolderEditor] = useState<
    | { mode: 'create'; parent: string; value: string; error: string }
    | { mode: 'rename'; path: string; value: string; error: string; merging: boolean }
    | null
  >(
    initialFolderEditor
      ? initialFolderEditor.mode === 'create'
        ? { mode: 'create', parent: initialFolderEditor.parent, value: '', error: '' }
        : {
            mode: 'rename',
            path: initialFolderEditor.path,
            value: initialFolderEditor.path,
            error: '',
            merging: false
          }
      : null
  );
  const [folderDelete, setFolderDelete] = useState<string | null>(initialFolderDelete);
  const [dragNoteId, setDragNoteId] = useState<string | null>(null);
  const [dragTarget, setDragTarget] = useState<string | null>(null);
  // 列表内拖拽排序：目标笔记 + 插入位置（before/after）。
  const [dragTargetNote, setDragTargetNote] = useState<{
    id: string;
    position: 'before' | 'after';
  } | null>(null);
  // 多选批量操作。
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<string>>(new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const [noteActionNotice, setNoteActionNotice] = useState('');
  // 列表项右键菜单：用 fixed 坐标渲染到 body，避免被侧栏滚动容器裁剪。
  const [noteContextMenu, setNoteContextMenu] = useState<{
    noteId: string;
    x: number;
    y: number;
  } | null>(null);
  // 重命名（改写正文第一行；Enter 保存 / Esc 取消）。
  const [renamingNote, setRenamingNote] = useState<{
    id: string;
    value: string;
    error: string;
  } | null>(null);
  // 左侧笔记文件夹栏收起/展开（localStorage 持久化；窄屏默认收起并作为抽屉）。
  const [narrowNotesLayout, setNarrowNotesLayout] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 1100px)').matches
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() =>
    readStandaloneSidebarCollapsed(
      typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(max-width: 1100px)').matches
    )
  );
  const [tagInput, setTagInput] = useState('');
  const [tagError, setTagError] = useState('');
  const [tagSaving, setTagSaving] = useState(false);
  const [projectSaving, setProjectSaving] = useState(false);
  const [projectError, setProjectError] = useState('');
  const [projectNotice, setProjectNotice] = useState('');
  const [tagEditorOpen, setTagEditorOpen] = useState(false);
  // 标签自动保存后的短暂提示：只说明「标签已保存」，与正文的未保存状态分开显示。
  const [tagNotice, setTagNotice] = useState('');
  const tagNoticeTimerRef = useRef<number | null>(null);
  // 右键菜单：点击外部 / Esc / 列表滚动 / 窗口缩放时关闭。
  useEffect(() => {
    if (!noteContextMenu) return;
    const close = (): void => setNoteContextMenu(null);
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (target instanceof Element && target.closest('.kr-standalone__ctx-menu')) return;
      close();
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      close();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    const removeKeyDown = onHostKeyDown(onKeyDown, true);
    document.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      removeKeyDown();
      document.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, [noteContextMenu]);
  const selectedNote = notes.find((note) => note.id === selectedId) ?? null;
  const [sourceWritings, setSourceWritings] = useState<Array<{ id: string; title: string; updated: string }>>([]);
  const loadSourceWritingsRef = useRef(loadSourceWritings);
  loadSourceWritingsRef.current = loadSourceWritings;
  const selectedNoteIdForWritings = !showTrash && selectedNote ? selectedNote.id : '';
  useEffect(() => {
    let cancelled = false;
    const loader = loadSourceWritingsRef.current;
    if (!selectedNoteIdForWritings || !loader) {
      setSourceWritings([]);
      return undefined;
    }
    void loader(selectedNoteIdForWritings)
      .then((rows) => {
        if (!cancelled) setSourceWritings(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {
        if (!cancelled) setSourceWritings([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedNoteIdForWritings]);
  const activeLearningNoteId = !showTrash && selectedNote ? selectedNote.id : null;
  const onActiveNoteChangeRef = useRef(onActiveNoteChange);
  onActiveNoteChangeRef.current = onActiveNoteChange;
  useEffect(() => {
    onActiveNoteChangeRef.current?.(activeLearningNoteId);
    return () => onActiveNoteChangeRef.current?.(null);
  }, [activeLearningNoteId]);
  const draft = selectedNote ? (drafts[selectedNote.id] ?? selectedNote.content) : '';
  // Core 保存笔记时会 trim 首尾空白（createNote/updateNote）：这里用同一口径比较，
  // 否则保存后草稿仍带尾部空白，界面会永远显示「未保存」。
  const dirty = selectedNote ? draft.trim() !== selectedNote.content.trim() : false;

  // 切换笔记时收起标签输入，避免把上一条的编辑状态带到下一条。
  useEffect(() => {
    setTagEditorOpen(false);
    setTagInput('');
    setTagError('');
    setTagNotice('');
    setRenamingNote(null);
  }, [selectedId]);

  // 标签随「最后一条带该标签的笔记」一起消失：清掉筛选里已经不存在的标签，
  // 否则删到最后一条后界面会停在空列表，看起来像标签还在。
  const tagsKey = tags.join('\u0000');
  useEffect(() => {
    setTagFilter((current) => {
      if (current.size === 0) return current;
      const known = new Set(tags);
      const next = new Set([...current].filter((tag) => known.has(tag)));
      return next.size === current.size ? current : next;
    });
  }, [tagsKey]);

  // 标签自动保存提示只短暂显示；组件卸载时清掉定时器。
  useEffect(
    () => () => {
      if (tagNoticeTimerRef.current !== null) {
        window.clearTimeout(tagNoticeTimerRef.current);
        tagNoticeTimerRef.current = null;
      }
    },
    []
  );

  // 收起/展开状态持久化到本机（下次进入笔记工作区沿用）。
  useEffect(() => {
    writeStandaloneSidebarCollapsed(sidebarCollapsed);
  }, [sidebarCollapsed]);

  // 窄屏（<1100px）：侧栏改为覆盖式抽屉；进入窄屏时默认收起一次，用户展开后可用。
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(max-width: 1100px)');
    const onChange = (): void => {
      setNarrowNotesLayout(media.matches);
      if (media.matches) setSidebarCollapsed(true);
    };
    setNarrowNotesLayout(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  // 笔记被删除/过滤后清理已不存在的选中项，避免批量操作作用到幽灵 id。
  useEffect(() => {
    setSelectedNoteIds((current) => {
      if (current.size === 0) return current;
      const known = new Set(notes.map((note) => note.id));
      const next = new Set([...current].filter((id) => known.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [notes]);

  // 搜索 + 标签先过滤，再把结果放回文件夹树：文件夹和笔记在同一条树里，打开文件夹就看到笔记。
  // 没有筛选时显示完整目录（含空文件夹）；有筛选时只保留有命中的分支，避免一排「0 篇」空目录。
  const searchMatchedNotes = filterStandaloneNotes(notes, search);
  const identityMatchedNotes = filterByIdentity(searchMatchedNotes, identityFilter);
  const filteredNotes = filterStandaloneNotesByTags(identityMatchedNotes, tagFilter);
  const filtersActive = tagFilter.size > 0 || search.trim() !== '' || identityFilter !== 'all';
  const folderTree = buildStandaloneFolderTree(
    filteredNotes,
    filtersActive ? [] : folders.map((folder) => folder.path)
  );
  const allFolderPaths = collectFolderPaths(
    buildStandaloneFolderTree(notes, folders.map((folder) => folder.path))
  );
  const knownFolderPaths = new Set(allFolderPaths);
  const folderCounts = countStandaloneNotesByFolder(filteredNotes);
  const tagCounts = countStandaloneTags(identityMatchedNotes);
  const sortedTags = [...tags]
    // 只显示当前搜索结果里真正有笔记的标签（选中的标签始终保留，方便取消筛选）。
    .filter((tag) => tagFilter.has(tag) || (tagCounts.get(tag) ?? 0) > 0)
    .sort((left, right) => {
      const leftActive = tagFilter.has(left) ? 1 : 0;
      const rightActive = tagFilter.has(right) ? 1 : 0;
      if (leftActive !== rightActive) return rightActive - leftActive;
      const countDelta = (tagCounts.get(right) ?? 0) - (tagCounts.get(left) ?? 0);
      if (countDelta !== 0) return countDelta;
      return left.localeCompare(right, 'zh-Hans-CN');
    });
  const visibleTags = tagListExpanded ? sortedTags : sortedTags.slice(0, STANDALONE_TAG_NAV_LIMIT);
  // 当前筛选（标签 + 搜索）下的全部笔记：批量「全选当前筛选结果」用。
  const allVisibleSelected =
    filteredNotes.length > 0 && filteredNotes.every((note) => selectedNoteIds.has(note.id));
  const someVisibleSelected = filteredNotes.some((note) => selectedNoteIds.has(note.id));

  const clearFilters = (): void => {
    setTagFilter(new Set());
    setSearch('');
    setIdentityFilter('all');
  };

  /** 新建笔记：先清掉筛选再创建，否则新笔记（根目录、无标签）会被筛掉看不见。 */
  const createNote = (): void => {
    if (filtersActive) clearFilters();
    onCreate();
  };

  const toggleTag = (tag: string): void => {
    setTagFilter((current) => {
      const next = new Set(current);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  };

  const validateNewFolderPath = (path: string, isRenameFrom?: string): string => {
    if (!path) return '文件夹路径不能为空。';
    if (path.startsWith('/') || path.endsWith('/')) return '文件夹路径不能以 / 开头或结尾。';
    if (path.includes('\\')) return '文件夹路径请使用 / 分隔。';
    const segments = path.split('/');
    if (segments.some((segment) => !segment.trim() || segment === '.' || segment === '..')) {
      return '文件夹路径包含非法片段。';
    }
    if (knownFolderPaths.has(path) && path !== isRenameFrom) return '同名文件夹已存在。';
    return '';
  };

  const openCreateFolderEditor = (parentPath = ''): void => {
    if (!onCreateFolder) return;
    setFolderMessage('');
    setFolderEditor({ mode: 'create', parent: parentPath, value: '', error: '' });
  };

  const openRenameFolderEditor = (path: string): void => {
    if (!onRenameFolder) return;
    setFolderMessage('');
    setFolderEditor({ mode: 'rename', path, value: path, error: '', merging: false });
  };

  const submitFolderEditor = (): void => {
    if (!folderEditor) return;
    if (folderEditor.mode === 'create') {
      const path = (folderEditor.parent
        ? `${folderEditor.parent}/${folderEditor.value}`
        : folderEditor.value
      )
        .replace(/\\/g, '/')
        .replace(/^\/+|\/+$/g, '')
        .trim();
      const message = validateNewFolderPath(path);
      if (message) {
        setFolderEditor({ ...folderEditor, error: message });
        return;
      }
      onCreateFolder?.(path);
      setFolderEditor(null);
      return;
    }
    const normalized = folderEditor.value
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '')
      .trim();
    const message = validateNewFolderPath(normalized, folderEditor.path);
    if (message) {
      setFolderEditor({ ...folderEditor, error: message });
      return;
    }
    if (normalized === folderEditor.path) {
      setFolderEditor(null);
      return;
    }
    // 目标已存在：明确提示这是合并（core 用 rename 合并到目标）。
    if (knownFolderPaths.has(normalized)) {
      setFolderEditor({ ...folderEditor, value: normalized, merging: true, error: '' });
      return;
    }
    onRenameFolder?.(folderEditor.path, normalized);
    setFolderEditor(null);
  };

  const confirmFolderMerge = (): void => {
    if (!folderEditor || folderEditor.mode !== 'rename') return;
    onRenameFolder?.(folderEditor.path, folderEditor.value);
    setFolderEditor(null);
  };

  const confirmDeleteFolder = (): void => {
    if (!folderDelete || !onDeleteFolder) return;
    onDeleteFolder(folderDelete);
    setFolderDelete(null);
  };

  const moveNoteToFolder = (noteId: string, folderPath: string): void => {
    if (!onMoveNote) return;
    const note = notes.find((item) => item.id === noteId);
    if (note && noteFolderPath(note) === folderPath) return;
    setNoteActionNotice('');
    Promise.resolve(onMoveNote(noteId, folderPath)).catch((error: unknown) => {
      setNoteActionNotice(
        `移动笔记失败：${error instanceof Error ? error.message : String(error)}`
      );
    });
    setFolderMessage('');
  };

  /** 某文件夹内的全部笔记 id（按服务端顺序；不受搜索/标签筛选影响）。 */
  const folderNoteIds = (folderPath: string): string[] =>
    notes.filter((note) => noteFolderPath(note) === folderPath).map((note) => note.id);

  /** 列表内拖拽落点：同文件夹调序；跨文件夹先移动再调序，失败回滚由 app mutation 负责。 */
  const dropNoteOnNote = async (
    target: NoteRecord,
    position: 'before' | 'after'
  ): Promise<void> => {
    const draggedId = dragNoteId;
    setDragNoteId(null);
    setDragTarget(null);
    setDragTargetNote(null);
    if (!draggedId || draggedId === target.id) return;
    const dragged = notes.find((note) => note.id === draggedId);
    if (!dragged) return;
    const targetFolder = noteFolderPath(target);
    const nextIds = reorderNoteIds(folderNoteIds(targetFolder), draggedId, target.id, position);
    if (nextIds.length === 0) return;
    setNoteActionNotice('');
    try {
      if (noteFolderPath(dragged) !== targetFolder) {
        // 跨文件夹拖动：先 move 再 reorder，保证服务端顺序作用于正确的文件夹。
        await onMoveNote?.(draggedId, targetFolder);
      }
      await onReorderNotes?.(targetFolder, nextIds);
    } catch (error) {
      setNoteActionNotice(
        `调整笔记顺序失败：${error instanceof Error ? error.message : String(error)}`
      );
    }
  };

  /** 打开列表项的右键菜单（fixed 坐标；靠近窗口边缘时向内收，避免溢出）。 */
  const openNoteContextMenu = (event: React.MouseEvent, note: NoteRecord): void => {
    event.preventDefault();
    event.stopPropagation();
    setDragNoteId(null);
    setDragTarget(null);
    setDragTargetNote(null);
    const menuWidth = 232;
    const menuHeight = 360;
    const margin = 8;
    const maxX = Math.max(margin, window.innerWidth - menuWidth - margin);
    const maxY = Math.max(margin, window.innerHeight - menuHeight - margin);
    setNoteContextMenu({
      noteId: note.id,
      x: Math.min(Math.max(margin, event.clientX), maxX),
      y: Math.min(Math.max(margin, event.clientY), maxY)
    });
  };

  const toggleNoteSelection = (noteId: string): void => {
    setSelectedNoteIds((current) => {
      const next = new Set(current);
      if (next.has(noteId)) next.delete(noteId);
      else next.add(noteId);
      return next;
    });
  };

  const selectAllVisibleNotes = (): void => {
    setSelectedNoteIds(new Set(filteredNotes.map((note) => note.id)));
  };

  const clearNoteSelection = (): void => {
    setSelectedNoteIds(new Set());
  };

  // 有选中项时按 Esc 退出批量：批量条浮在列表底部，键盘也要能一键退出。
  useEffect(() => {
    if (selectedNoteIds.size === 0) return;
    return onHostKeyDown((event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setSelectedNoteIds(new Set());
    });
  }, [selectedNoteIds.size]);

  const batchDeleteSelected = async (): Promise<void> => {
    if (!onBatchDeleteNotes || selectedNoteIds.size === 0 || batchBusy) return;
    const ids = [...selectedNoteIds];
    if (!resolveConfirm(confirmAction)(`将选中的 ${ids.length} 篇笔记移入回收站？可恢复。`)) {
      return;
    }
    setBatchBusy(true);
    setNoteActionNotice('');
    try {
      await onBatchDeleteNotes(ids);
      setSelectedNoteIds(new Set());
      setNoteActionNotice(`已将 ${ids.length} 篇笔记移入回收站。`);
    } catch (error) {
      setNoteActionNotice(
        `批量移入回收站失败：${error instanceof Error ? error.message : String(error)}`
      );
    } finally {
      setBatchBusy(false);
    }
  };

  const batchMoveSelected = async (folderPath: string): Promise<void> => {
    if (!onBatchMoveNotes || selectedNoteIds.size === 0 || batchBusy) return;
    const ids = [...selectedNoteIds];
    setBatchBusy(true);
    setNoteActionNotice('');
    try {
      await onBatchMoveNotes(ids, folderPath);
      setSelectedNoteIds(new Set());
      setNoteActionNotice(
        `已将 ${ids.length} 篇笔记移动到${folderPath ? `「${folderPath}」` : '根目录'}。`
      );
    } catch (error) {
      setNoteActionNotice(
        `批量移动失败：${error instanceof Error ? error.message : String(error)}`
      );
    } finally {
      setBatchBusy(false);
    }
  };

  const beginRenameNote = (note: NoteRecord): void => {
    // 重命名输入框渲染在左侧列表项里：栏收起时先展开，避免点了没反应。
    setSidebarCollapsed(false);
    // 当前笔记有未保存草稿时以草稿为基准，避免重命名把草稿内容覆盖掉。
    const base = note.id === selectedId ? (drafts[note.id] ?? note.content) : note.content;
    setRenamingNote({
      id: note.id,
      value: standaloneNoteTitleRaw(base),
      error: ''
    });
  };

  const cancelRenameNote = (): void => {
    setRenamingNote(null);
  };

  /**
   * 提交重命名：基于当前草稿（若这条笔记正在编辑）改写正文第一行，
   * 保留标题层级；空标题不提交；保存成功后清空重命名状态。
   */
  const commitRenameNote = async (): Promise<void> => {
    if (!renamingNote) return;
    const note = notes.find((item) => item.id === renamingNote.id);
    if (!note) {
      setRenamingNote(null);
      return;
    }
    const title = renamingNote.value.trim();
    if (!title) {
      setRenamingNote((current) =>
        current ? { ...current, error: '标题不能为空。' } : current
      );
      return;
    }
    const base = note.id === selectedId ? (drafts[note.id] ?? note.content) : note.content;
    const next = renameNoteFirstLine(base, title);
    if (next === base) {
      setRenamingNote(null);
      return;
    }
    if (note.id === selectedId) {
      setDrafts((current) => ({ ...current, [note.id]: next }));
    }
    setRenamingNote(null);
    setNoteActionNotice('');
    try {
      const saveRename = onRenameNote ?? onSave;
      await Promise.resolve(saveRename(note.id, next));
    } catch (error) {
      setNoteActionNotice(
        `重命名失败：${error instanceof Error ? error.message : String(error)}`
      );
    }
  };

  const saveNoteTags = async (tags: string[]): Promise<void> => {
    if (!selectedNote || !onSetTags) return;
    setTagSaving(true);
    setTagError('');
    setTagNotice('');
    try {
      await onSetTags(selectedNote.id, tags);
      setTagInput('');
      // 标签采用自动保存：成功后明确告诉用户「已经保存」，不要和正文的保存按钮混在一起。
      setTagNotice('标签已自动保存');
      if (tagNoticeTimerRef.current !== null) window.clearTimeout(tagNoticeTimerRef.current);
      tagNoticeTimerRef.current = window.setTimeout(() => {
        tagNoticeTimerRef.current = null;
        setTagNotice('');
      }, 2200);
    } catch (error) {
      // 不做乐观更新：失败时界面保持服务端旧标签。
      setTagError(
        `保存标签失败：${error instanceof Error ? error.message : String(error)}`
      );
    } finally {
      setTagSaving(false);
    }
  };

  const addTag = (): void => {
    if (!selectedNote) return;
    const raw = tagInput.trim();
    if (!raw) return;
    if ((selectedNote.tags ?? []).includes(raw)) {
      setTagInput('');
      return;
    }
    void saveNoteTags([...(selectedNote.tags ?? []), raw]);
  };

  const removeTag = (tag: string): void => {
    if (!selectedNote) return;
    void saveNoteTags((selectedNote.tags ?? []).filter((item) => item !== tag));
  };

  /** 关联论文/课题项目：与灵感共用同一批项目；选中即自动保存。 */
  const saveNoteProject = async (projectId: string): Promise<void> => {
    if (!selectedNote || !onSetProject) return;
    setProjectSaving(true);
    setProjectError('');
    setProjectNotice('');
    try {
      await onSetProject(selectedNote.id, projectId);
      setProjectNotice(projectId ? '已关联项目' : '已取消关联');
    } catch (error) {
      setProjectError(
        `保存项目关联失败：${error instanceof Error ? error.message : String(error)}`
      );
    } finally {
      setProjectSaving(false);
    }
  };

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STANDALONE_COLLAPSED_FOLDERS_KEY,
        JSON.stringify([...collapsedFolders])
      );
    } catch {
      // 本地存储不可用时只在本次会话生效。
    }
  }, [collapsedFolders]);

  const isFolderCollapsed = (path: string): boolean => collapsedFolders.has(path);

  const toggleFolderCollapsed = (path: string): void => {
    setCollapsedFolders((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const updateDraft = (value: string): void => {
    if (!selectedNote) return;
    setDrafts((current) => ({ ...current, [selectedNote.id]: value }));
  };

  const save = (): void => {
    if (!selectedNote || !dirty || saving) return;
    onSave(selectedNote.id, draft);
  };

  const remove = (): void => {
    if (!selectedNote) return;
    onDelete(selectedNote.id);
  };

  const purge = (id: string): void => {
    if (confirmPurgeNote(confirmAction)) onPurge(id);
  };

  const toggleTrash = (next: boolean): void => {
    setShowTrash(next);
    onTrashChange?.(next);
  };

  const renderFolderInlineEditor = (
    mode: 'create' | 'rename',
    targetPath: string,
    parentPath = ''
  ): React.JSX.Element | null => {
    if (!folderEditor) return null;
    if (mode === 'create') {
      if (folderEditor.mode !== 'create' || folderEditor.parent !== parentPath) return null;
    } else if (folderEditor.mode !== 'rename' || folderEditor.path !== targetPath) {
      return null;
    }
    const value = folderEditor.value;
    const error = folderEditor.error;
    const merging = folderEditor.mode === 'rename' && folderEditor.merging;
    return (
      <div className="kr-standalone__inline-editor">
        <input
          autoFocus
          value={value}
          aria-label={mode === 'create' ? '新文件夹名' : '新文件夹路径'}
          placeholder="文件夹名（可含 / 多级）"
          onChange={(event) =>
            setFolderEditor(
              folderEditor.mode === 'create'
                ? { ...folderEditor, value: event.target.value, error: '' }
                : {
                    ...folderEditor,
                    value: event.target.value,
                    error: '',
                    merging: false
                  }
            )
          }
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              submitFolderEditor();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              setFolderEditor(null);
            }
          }}
        />
        {merging ? (
          <span className="kr-standalone__inline-warning">
            目标文件夹已存在，确认会「合并到目标文件夹」；同路径笔记会共存，不会自动合并内容。
          </span>
        ) : null}
        {error ? <span className="kr-page-error">{error}</span> : null}
        {merging ? (
          <button type="button" className="kr-primary" onClick={confirmFolderMerge}>
            确认合并
          </button>
        ) : (
          <button type="button" className="kr-primary" onClick={submitFolderEditor}>
            确定
          </button>
        )}
        <button type="button" onClick={() => setFolderEditor(null)}>
          取消
        </button>
      </div>
    );
  };

  const renderNoteItem = (note: NoteRecord, depth = 0): React.JSX.Element => {
    const title = standaloneNoteTitle(note.content);
    const isActive = note.id === selectedId;
    const checked = selectedNoteIds.has(note.id);
    const isRenaming = renamingNote?.id === note.id;
    const dropBefore = dragTargetNote?.id === note.id && dragTargetNote.position === 'before';
    const dropAfter = dragTargetNote?.id === note.id && dragTargetNote.position === 'after';
    return (
      <li
        key={note.id}
        className={`kr-standalone__item${isActive ? ' is-active' : ''}${
          checked ? ' is-selected' : ''
        }${dropBefore ? ' is-drop-before' : ''}${dropAfter ? ' is-drop-after' : ''}`}
        data-ai-message={note.origin === 'ai' ? 'true' : undefined}
        style={depth > 0 ? { marginLeft: `${Math.min(depth, 8) * 12}px` } : undefined}
        draggable={Boolean(onMoveNote || onReorderNotes) && !isRenaming}
        onDragStart={(event) => {
          setDragNoteId(note.id);
          setDragTargetNote(null);
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', note.id);
        }}
        onDragEnd={() => {
          setDragNoteId(null);
          setDragTarget(null);
          setDragTargetNote(null);
        }}
        onDragOver={(event) => {
          if (!dragNoteId || dragNoteId === note.id) return;
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = 'move';
          const rect = event.currentTarget.getBoundingClientRect();
          const position: 'before' | 'after' =
            event.clientY > rect.top + rect.height / 2 ? 'after' : 'before';
          setDragTarget(null);
          setDragTargetNote({ id: note.id, position });
        }}
        onDragLeave={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          setDragTargetNote((current) => (current?.id === note.id ? null : current));
        }}
        onDrop={(event) => {
          if (!dragNoteId) return;
          event.preventDefault();
          event.stopPropagation();
          const rect = event.currentTarget.getBoundingClientRect();
          const position: 'before' | 'after' =
            event.clientY > rect.top + rect.height / 2 ? 'after' : 'before';
          void dropNoteOnNote(note, position);
        }}
        onContextMenu={(event) => openNoteContextMenu(event, note)}
      >
        <div className="kr-standalone__item-row">
          <input
            type="checkbox"
            className="kr-standalone__select"
            checked={checked}
            aria-label={`选择笔记 ${title}`}
            onChange={() => toggleNoteSelection(note.id)}
          />
          {isRenaming ? (
            <span className="kr-standalone__rename">
              <input
                autoFocus
                value={renamingNote?.value ?? ''}
                aria-label="重命名笔记（改写正文第一行标题）"
                placeholder="笔记标题"
                onChange={(event) =>
                  setRenamingNote((current) =>
                    current ? { ...current, value: event.target.value, error: '' } : current
                  )
                }
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void commitRenameNote();
                  } else if (event.key === 'Escape') {
                    event.preventDefault();
                    cancelRenameNote();
                  }
                }}
                onBlur={() => {
                  if (renamingNote?.error) return;
                  cancelRenameNote();
                }}
              />
              {renamingNote?.error ? (
                <span className="kr-page-error">{renamingNote.error}</span>
              ) : null}
            </span>
          ) : (
            <button
              type="button"
              className={`kr-standalone__open${isActive ? ' is-active' : ''}`}
              title={title}
              onClick={() => onSelect(note.id)}
            >
              <span className="kr-standalone__title">{title}</span>
              {note.origin === 'ai' ? (
                <span className="kr-ai-badge" title="本条笔记由 AI 生成，请核实后使用">AI 生成</span>
              ) : null}
              <IdentityBadge origin={note.origin} agentName={note.agentName} compact />
              {note.aiImageSources && note.aiImageSources.length > 0 ? (
                <span
                  className="kr-ai-badge kr-ai-badge--image"
                  title={`这条笔记里的图片带有 AI 生成/合成标识（来源：${note.aiImageSources.join('、')}）`}
                >
                  含 AI 图片
                </span>
              ) : null}
              <span className="kr-standalone__meta">
                <span>{new Date(note.created).toLocaleDateString()}</span>
                <span className="kr-standalone__meta-dot" aria-hidden="true">
                  ·
                </span>
                <span>{note.content.replace(/\s+/g, '').length} 字</span>
              </span>
              {(note.tags ?? []).length > 0 ? (
                <span className="kr-standalone__tags">
                  {(note.tags ?? []).slice(0, 4).map((tag) => (
                    <span key={tag} className="kr-standalone__tag">
                      {tag}
                    </span>
                  ))}
                  {(note.tags ?? []).length > 4 ? (
                    <span className="kr-standalone__tag-more">
                      +{(note.tags ?? []).length - 4}
                    </span>
                  ) : null}
                </span>
              ) : null}
            </button>
          )}
        </div>
        {isActive && loadBacklinks ? (
          <Backlinks
            target={{ kind: 'note', documentId: '', id: note.id }}
            loadBacklinks={loadBacklinks}
            onOpenBacklink={onOpenBacklink}
          />
        ) : null}
      </li>
    );
  };

  /** 树里的文件夹：一行文件夹 + 展开后的笔记条目 + 子文件夹。 */
  const renderFolder = (folder: StandaloneFolder, depth: number): React.JSX.Element => {
    const collapsed = isFolderCollapsed(folder.path);
    const renameEditor = renderFolderInlineEditor('rename', folder.path);
    const dropActive = dragTarget === folder.path;
    const childCreateEditor = renderFolderInlineEditor('create', '', folder.path);
    const count = folderCounts.get(folder.path) ?? 0;
    const canExpand = folder.children.length > 0 || folder.notes.length > 0;
    return (
      <li key={`folder:${folder.path}`} className="kr-standalone__tree-folder">
        {renameEditor ? (
          renameEditor
        ) : (
          <div
            className={`kr-standalone__tree-row${dropActive ? ' is-drop-target' : ''}`}
            style={{ paddingLeft: `${Math.min(depth, 8) * 12}px` }}
            onDragOver={(event) => {
              if (!dragNoteId) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
              setDragTargetNote(null);
              setDragTarget(folder.path);
            }}
            onDragLeave={(event) => {
              if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
              setDragTarget((current) => (current === folder.path ? null : current));
            }}
            onDrop={(event) => {
              event.preventDefault();
              event.stopPropagation();
              const noteId = dragNoteId || event.dataTransfer.getData('text/plain');
              if (noteId) moveNoteToFolder(noteId, folder.path);
              setDragNoteId(null);
              setDragTarget(null);
              setDragTargetNote(null);
            }}
          >
            {canExpand ? (
              <button
                type="button"
                className="kr-standalone__tree-caret"
                aria-expanded={!collapsed}
                aria-label={`${collapsed ? '展开' : '收起'} ${folder.path}`}
                title={collapsed ? '展开文件夹' : '收起文件夹'}
                onClick={() => toggleFolderCollapsed(folder.path)}
              >
                {collapsed ? '▸' : '▾'}
              </button>
            ) : (
              <span className="kr-standalone__tree-caret is-spacer" aria-hidden="true" />
            )}
            <button
              type="button"
              className="kr-standalone__tree-name"
              title={folder.path}
              onClick={() => toggleFolderCollapsed(folder.path)}
            >
              <span className="kr-standalone__tree-label">{folder.name}</span>
              <span className="kr-standalone__tree-count">{count}</span>
            </button>
            <span className="kr-standalone__tree-actions">
              {onCreateFolder ? (
                <button
                  type="button"
                  title="新建子文件夹"
                  aria-label={`在 ${folder.path} 下新建子文件夹`}
                  onClick={() => openCreateFolderEditor(folder.path)}
                >
                  ＋
                </button>
              ) : null}
              {onRenameFolder ? (
                <button
                  type="button"
                  title="重命名文件夹"
                  aria-label={`重命名 ${folder.path}`}
                  onClick={() => openRenameFolderEditor(folder.path)}
                >
                  ✎
                </button>
              ) : null}
              {onDeleteFolder ? (
                <button
                  type="button"
                  title="删除文件夹"
                  aria-label={`删除 ${folder.path}`}
                  onClick={() => setFolderDelete(folder.path)}
                >
                  ×
                </button>
              ) : null}
            </span>
          </div>
        )}
        {folderDelete === folder.path ? (
          <div className="kr-standalone__inline-confirm" role="alert">
            <span>
              删除文件夹「{folder.path}」后，其中笔记会移到上一级/根目录，子文件夹会上移一级。
              {folder.totalCount > 0
                ? `（该文件夹及子文件夹共 ${folder.totalCount} 篇笔记，不会丢失。）`
                : '（当前没有笔记。）'}
            </span>
            <button type="button" className="kr-primary" onClick={confirmDeleteFolder}>
              删除
            </button>
            <button type="button" onClick={() => setFolderDelete(null)}>
              取消
            </button>
          </div>
        ) : null}
        {collapsed ? null : (
          <ul className="kr-standalone__tree-list">
            {childCreateEditor}
            {folder.notes.map((note) => renderNoteItem(note, depth + 1))}
            {folder.children.map((child) => renderFolder(child, depth + 1))}
          </ul>
        )}
      </li>
    );
  };

  /** 根目录（未分类）里的笔记：和文件夹在同一棵树里，可拖入文件夹。 */
  const renderRootNotes = (): React.JSX.Element => {
    const collapsed = isFolderCollapsed('');
    const dropActive = dragTarget === '';
    return (
      <li className="kr-standalone__tree-folder">
        <div
          className={`kr-standalone__tree-row${dropActive ? ' is-drop-target' : ''}`}
          onDragOver={(event) => {
            if (!dragNoteId) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            setDragTargetNote(null);
            setDragTarget('');
          }}
          onDragLeave={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
            setDragTarget((current) => (current === '' ? null : current));
          }}
          onDrop={(event) => {
            event.preventDefault();
            event.stopPropagation();
            const noteId = dragNoteId || event.dataTransfer.getData('text/plain');
            if (noteId) moveNoteToFolder(noteId, '');
            setDragNoteId(null);
            setDragTarget(null);
            setDragTargetNote(null);
          }}
        >
          <button
            type="button"
            className="kr-standalone__tree-caret"
            aria-expanded={!collapsed}
            aria-label={collapsed ? '展开未分类' : '收起未分类'}
            title={collapsed ? '展开' : '收起'}
            onClick={() => toggleFolderCollapsed('')}
          >
            {collapsed ? '▸' : '▾'}
          </button>
          <button
            type="button"
            className="kr-standalone__tree-name"
            title="根目录下的笔记；把笔记拖到这里可移回根目录"
            onClick={() => toggleFolderCollapsed('')}
          >
            <span className="kr-standalone__tree-label">未分类</span>
            <span className="kr-standalone__tree-count">{folderTree.notes.length}</span>
          </button>
        </div>
        {collapsed ? null : (
          <ul className="kr-standalone__tree-list">
            {folderTree.notes.map((note) => renderNoteItem(note, 1))}
          </ul>
        )}
      </li>
    );
  };


  // 右键菜单对应的笔记（数据刷新后可能已不在列表里，此时不渲染菜单）。
  const contextMenuNote = noteContextMenu
    ? (notes.find((note) => note.id === noteContextMenu.noteId) ?? null)
    : null;
  const contextMenuFolder = contextMenuNote ? noteFolderPath(contextMenuNote) : '';
  const contextMenuMoveTargets = allFolderPaths.filter((path) => path !== contextMenuFolder);

  return (
    <section
      className="kr-standalone"
      aria-label="独立笔记"
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          save();
        }
      }}
    >
      <header className="kr-standalone__head">
        <span
          className="kr-muted kr-standalone__hint"
          title="删除的笔记/批注会进入回收站，可恢复或彻底删除；只有彻底删除才会清理仅被它引用的图片。"
        >
          删除的笔记/批注会进入回收站，可恢复或彻底删除；只有彻底删除才会清理仅被它引用的图片。
        </span>
        <div className="kr-standalone__head-actions">
          <button
            type="button"
            className="kr-ghost kr-standalone__sidebar-toggle"
            aria-expanded={!sidebarCollapsed}
            aria-controls="kr-standalone-sidebar"
            title={sidebarCollapsed ? '展开笔记文件夹栏' : '收起笔记文件夹栏'}
            onClick={() => setSidebarCollapsed((current) => !current)}
          >
            {sidebarCollapsed ? '展开笔记列表' : '收起笔记列表'}
          </button>
          <button type="button" className="kr-primary" onClick={createNote} disabled={creating}>
            {creating ? '新建中…' : '+ 新建笔记'}
          </button>
        </div>
      </header>
      <div
        className={`kr-standalone__body${
          sidebarCollapsed ? ' is-sidebar-collapsed' : ''
        }${narrowNotesLayout && !sidebarCollapsed ? ' is-drawer-open' : ''}`}
      >
        {narrowNotesLayout && !sidebarCollapsed ? (
          <button
            type="button"
            className="kr-standalone__sidebar-backdrop"
            aria-label="收起笔记文件夹栏"
            onClick={() => setSidebarCollapsed(true)}
          />
        ) : null}
        {sidebarCollapsed ? null : (
        <div
          className={`kr-standalone__sidebar${
            !showTrash && selectedNoteIds.size > 0 ? ' is-selecting' : ''
          }`}
          id="kr-standalone-sidebar"
        >
          <div className="kr-standalone__sidebar-head">
            <span
              className="kr-standalone__sidebar-label"
              title="把笔记拖到文件夹可移动；打开笔记后，右上角可移动/重命名/移入回收站"
            >
              {showTrash ? '回收站' : '笔记'}
            </span>
            <div className="kr-standalone__sidebar-actions">
              <button
                type="button"
                className="kr-ghost"
                onClick={() => toggleTrash(!showTrash)}
                aria-pressed={showTrash}
                title={showTrash ? '返回笔记列表' : '查看已移入回收站的独立笔记'}
              >
                {showTrash ? '返回笔记' : '回收站'}
              </button>
              <button
                type="button"
                className="kr-ghost kr-standalone__sidebar-collapse"
                aria-controls="kr-standalone-sidebar"
                onClick={() => setSidebarCollapsed(true)}
                title="收起笔记列表，让编辑器占满宽度"
              >
                收起
              </button>
            </div>
          </div>
          {folderMessage ? (
            <p className="kr-page-error" role="alert">
              {folderMessage}
            </p>
          ) : null}
          {showTrash ? (
            <div className="kr-standalone__trash">
              {trashLoading ? (
                <p className="kr-muted kr-standalone__hint">正在读取回收站…</p>
              ) : trashNotes.length === 0 ? (
                <div className="kr-standalone__empty">
                  <p>回收站为空。</p>
                  <p className="kr-muted">移入回收站的独立笔记会显示在这里。</p>
                </div>
              ) : (
                <ul className="kr-standalone__list">
                  {trashNotes.map((note) => {
                    const title = standaloneNoteTitle(note.content);
                    return (
                      <li key={note.id} className="kr-standalone__item">
                        <div className="kr-standalone__open kr-standalone__open--trash" title={title}>
                          <span className="kr-standalone__title">{title}</span>
                          <small>已移入回收站 · {new Date(note.created).toLocaleDateString()}</small>
                        </div>
                        <div className="kr-standalone__trash-actions">
                          <button type="button" onClick={() => onRestore(note.id)}>
                            恢复
                          </button>
                          <button
                            type="button"
                            onClick={() => purge(note.id)}
                            title="彻底删除这条独立笔记（不可恢复，并回收只被它引用的图片资源）"
                          >
                            彻底删除
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ) : loading ? (
            <p className="kr-muted kr-standalone__hint">正在读取独立笔记…</p>
          ) : error ? (
            <p className="kr-page-error" role="alert">
              {error}
              {onRetry ? (
                <button type="button" className="kr-link-button" onClick={onRetry}>
                  重试
                </button>
              ) : null}
            </p>
          ) : notes.length === 0 && folders.length === 0 ? (
            <div className="kr-standalone__empty">
              <p>还没有独立笔记。</p>
              <p className="kr-muted">点右上角「新建笔记」记录不依附文献的想法。</p>
            </div>
          ) : (
            <>
              <label className="kr-standalone__search">
                <input
                  type="search"
                  value={search}
                  placeholder="搜索标题、正文、标签或文件夹"
                  aria-label="搜索独立笔记"
                  onChange={(event) => setSearch(event.target.value)}
                />
              </label>
              <div className="kr-standalone__identitybar">
                <IdentityFilterControl
                  value={identityFilter}
                  onChange={setIdentityFilter}
                  label="按来源筛选独立笔记"
                />
              </div>
              {sortedTags.length > 0 ? (
                <details className="kr-standalone__tagbar">
                  <summary>
                    标签
                    {tagFilter.size > 0
                      ? `（已选 ${tagFilter.size}）`
                      : `（${sortedTags.length}）`}
                  </summary>
                  <div
                    className="kr-standalone__tagbar-list"
                    role="group"
                    aria-label="按标签筛选笔记"
                  >
                    {visibleTags.map((tag) => {
                      const count = tagCounts.get(tag) ?? 0;
                      const active = tagFilter.has(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          className={`kr-standalone__tagbar-chip${active ? ' is-active' : ''}`}
                          aria-pressed={active}
                          title={`${tag}：${count} 篇${active ? '（已筛选）' : ''}`}
                          onClick={() => toggleTag(tag)}
                        >
                          #{tag}
                          <span className="kr-standalone__tagbar-count">{count}</span>
                        </button>
                      );
                    })}
                    {sortedTags.length > STANDALONE_TAG_NAV_LIMIT ? (
                      <button
                        type="button"
                        className="kr-standalone__tagbar-more"
                        onClick={() => setTagListExpanded((current) => !current)}
                        title={tagListExpanded ? '收起标签' : '显示全部标签'}
                      >
                        {tagListExpanded
                          ? '收起'
                          : `+${sortedTags.length - STANDALONE_TAG_NAV_LIMIT}`}
                      </button>
                    ) : null}
                  </div>
                </details>
              ) : null}
              <div className="kr-standalone__tree-head">
                <label
                  className="kr-standalone__tree-all"
                  title="全选当前筛选结果；勾选后可批量移动或移入回收站"
                >
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    disabled={filteredNotes.length === 0}
                    ref={(element) => {
                      if (element) {
                        element.indeterminate = someVisibleSelected && !allVisibleSelected;
                      }
                    }}
                    aria-label="全选当前筛选结果"
                    onChange={() =>
                      allVisibleSelected ? clearNoteSelection() : selectAllVisibleNotes()
                    }
                  />
                  全选
                </label>
                <span className="kr-standalone__tree-total">
                  {selectedNoteIds.size > 0
                    ? `共 ${filteredNotes.length} 篇 · 已选 ${selectedNoteIds.size}`
                    : `${filteredNotes.length} 篇`}
                </span>
                {filtersActive ? (
                  <button type="button" className="kr-link-button" onClick={clearFilters}>
                    清除筛选
                  </button>
                ) : null}
                {onCreateFolder ? (
                  <button
                    type="button"
                    className="kr-standalone__tree-addfolder"
                    onClick={() => openCreateFolderEditor('')}
                    title="新建文件夹（可含 / 多级）"
                  >
                    ＋ 文件夹
                  </button>
                ) : null}
              </div>
              {renderFolderInlineEditor('create', '', '')}
              {dragNoteId ? (
                <p className="kr-muted kr-standalone__drag-hint" role="status">
                  拖到文件夹即可移动；拖到「未分类」移回根目录。
                </p>
              ) : null}
              {noteActionNotice ? (
                <p className="kr-muted kr-standalone__action-notice" role="status">
                  {noteActionNotice}
                  <button
                    type="button"
                    className="kr-link-button"
                    onClick={() => setNoteActionNotice('')}
                    aria-label="忽略操作提示"
                  >
                    忽略
                  </button>
                </p>
              ) : null}
              {selectedNoteIds.size > 0 ? (
                <div
                  className="kr-standalone__bulkbar is-active"
                  role="toolbar"
                  aria-label="笔记批量操作"
                >
                  <div className="kr-standalone__bulk-head">
                    <span className="kr-standalone__bulk-count" aria-live="polite">
                      已选 {selectedNoteIds.size} 篇
                    </span>
                    <button
                      type="button"
                      className="kr-standalone__bulk-cancel"
                      onClick={clearNoteSelection}
                      disabled={batchBusy}
                      title="取消选择（Esc）"
                    >
                      取消选择
                    </button>
                  </div>
                  <div className="kr-standalone__bulk-actions">
                    {onBatchMoveNotes ? (
                      <select
                        className="kr-standalone__bulk-move"
                        value=""
                        aria-label={`批量移动已选 ${selectedNoteIds.size} 篇笔记到文件夹`}
                        title="批量移动到文件夹"
                        disabled={batchBusy}
                        onChange={(event) => {
                          const target = event.target.value;
                          if (!target) return;
                          void batchMoveSelected(folderOptionToPath(target));
                        }}
                      >
                        <option value="">移动到…</option>
                        <option value={ROOT_FOLDER_OPTION_VALUE}>根目录</option>
                        {allFolderPaths.map((path) => (
                          <option key={path} value={path}>
                            {path}
                          </option>
                        ))}
                      </select>
                    ) : null}
                    {onBatchDeleteNotes ? (
                      <button
                        type="button"
                        className="kr-standalone__bulk-delete"
                        disabled={batchBusy}
                        title="批量移入回收站（可恢复）"
                        onClick={() => void batchDeleteSelected()}
                      >
                        {batchBusy ? '处理中…' : '移入回收站'}
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}
              {filteredNotes.length === 0 ? (
                <div className="kr-standalone__empty">
                  <p>{filtersActive ? '没有匹配的笔记。' : '还没有独立笔记。'}</p>
                  <p className="kr-muted">
                    {filtersActive
                      ? '换个关键词或清除筛选；文件夹与标签计数会随筛选变化。'
                      : '点上方「新建笔记」记录不依附文献的想法；也可以先新建一个文件夹。'}
                  </p>
                  {filtersActive ? (
                    <button type="button" className="kr-ghost" onClick={clearFilters}>
                      清除筛选
                    </button>
                  ) : null}
                </div>
              ) : (
                <ul className="kr-standalone__tree" role="tree" aria-label="笔记文件夹与笔记">
                  {folderTree.notes.length > 0 ? renderRootNotes() : null}
                  {folderTree.children.map((child) => renderFolder(child, 0))}
                </ul>
              )}
            </>
          )}
        </div>
        )}

        <div className="kr-standalone__editor">
          {showTrash ? (
            <div className="kr-standalone__placeholder">
              <p>回收站中的独立笔记不可编辑。</p>
              <p className="kr-muted">可在左侧「恢复」回笔记列表，或「彻底删除」并回收仅被它引用的图片。</p>
            </div>
          ) : selectedNote ? (
            <>
              <div className="kr-standalone__editor-head">
                <span
                  className="kr-standalone__editor-title"
                  title={standaloneNoteTitle(selectedNote.content)}
                >
                  {standaloneNoteTitle(selectedNote.content)}
                </span>
                <div className="kr-standalone__head-tools">
                  {onMoveNote ? (
                    <label className="kr-standalone__move" title="把这条笔记移动到其他文件夹">
                      文件夹
                      <select
                        value={noteFolderPath(selectedNote)}
                        onChange={(event) =>
                          moveNoteToFolder(selectedNote.id, event.target.value)
                        }
                      >
                        <option value="">根目录</option>
                        {allFolderPaths.map((path) => (
                          <option key={path} value={path}>
                            {path}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <span
                      className="kr-muted kr-standalone__folder-badge"
                      title="这条笔记所在的文件夹"
                    >
                      文件夹：{selectedNote.folderPath || '根目录'}
                    </span>
                  )}
                  <button
                    type="button"
                    className="kr-ghost kr-standalone__rename-trigger"
                    onClick={() => beginRenameNote(selectedNote)}
                    title="重命名：改写正文第一行标题（保留 # 层级）"
                  >
                    重命名
                  </button>
                  <span
                    className={`kr-standalone__state${dirty ? ' is-dirty' : ''}`}
                    role="status"
                  >
                    {dirty ? '正文未保存' : '正文已保存'}
                  </span>
                  <button
                    type="button"
                    className="kr-primary"
                    onClick={save}
                    disabled={!dirty || saving}
                    title="只保存笔记正文（Ctrl+S）；标签会自动保存"
                  >
                    {saving ? '保存中…' : '保存正文'}
                  </button>
                  <button
                    type="button"
                    className="kr-ghost kr-standalone__trash"
                    onClick={remove}
                    disabled={deleting}
                    title="移入回收站（可恢复）"
                  >
                    {deleting ? '移动中…' : '移入回收站'}
                  </button>
                </div>
              </div>
              {(selectedNote.tags ?? []).length > 0 || onSetTags ? (
                <div className="kr-standalone__tag-row">
                  <span className="kr-standalone__tag-row-label">
                    标签
                    {onSetTags ? (
                      <span className="kr-standalone__tag-auto">自动保存</span>
                    ) : null}
                  </span>
                  <div className="kr-standalone__tag-list">
                    {(selectedNote.tags ?? []).map((tag) => (
                      <span key={tag} className="kr-standalone__tag">
                        {tag}
                        {onSetTags ? (
                          <button
                            type="button"
                            className="kr-standalone__tag-remove"
                            aria-label={`移除标签 ${tag}`}
                            onClick={() => removeTag(tag)}
                            disabled={tagSaving}
                          >
                            ×
                          </button>
                        ) : null}
                      </span>
                    ))}
                    {onSetTags ? (
                      tagEditorOpen ? (
                        <input
                          className="kr-standalone__tag-input"
                          value={tagInput}
                          placeholder="新标签，Enter 保存"
                          aria-label="添加标签"
                          autoFocus
                          disabled={tagSaving}
                          onChange={(event) => setTagInput(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              addTag();
                              setTagEditorOpen(false);
                            } else if (event.key === 'Escape') {
                              event.preventDefault();
                              setTagInput('');
                              setTagEditorOpen(false);
                            }
                          }}
                          onBlur={() => {
                            if (tagInput.trim()) addTag();
                            setTagEditorOpen(false);
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          className="kr-ghost kr-standalone__tag-add"
                          onClick={() => setTagEditorOpen(true)}
                          title="为这条笔记添加标签；新增/移除后立即自动保存"
                        >
                          + 标签
                        </button>
                      )
                    ) : null}
                  </div>
                  {onSetProject ? (
                    <label className="kr-standalone__project-inline">
                      <span>关联项目</span>
                      <select
                        value={selectedNote.projectId ?? ''}
                        disabled={projectSaving}
                        onChange={(event) => void saveNoteProject(event.target.value)}
                      >
                        <option value="">不关联</option>
                        {projects.map((project) => (
                          <option key={project.id} value={project.id}>
                            {project.name}
                          </option>
                        ))}
                        {selectedNote.projectId &&
                        !projects.some((project) => project.id === selectedNote.projectId) ? (
                          <option value={selectedNote.projectId} disabled>
                            （原项目已删除）
                          </option>
                        ) : null}
                      </select>
                    </label>
                  ) : null}
                  {onCreateWriting && selectedNote ? (
                    <button
                      type="button"
                      className="kr-ghost"
                      disabled={dirty || saving || deleting}
                      title={dirty ? '先保存这条笔记，再转为写作稿件' : '由这条笔记生成一篇写作稿件（原笔记保留）'}
                      onClick={() => void onCreateWriting(selectedNote.id)}
                    >
                      转为写作稿件
                    </button>
                  ) : null}
                  {onOpenWriting && sourceWritings.length > 0 ? (
                    <span className="kr-standalone__source-writings">
                      由此笔记生成的稿件：
                      {sourceWritings.map((writing) => (
                        <button
                          key={writing.id}
                          type="button"
                          className="kr-ghost"
                          title="在写作台打开"
                          onClick={() => onOpenWriting(writing.id)}
                        >
                          {writing.title || '未命名稿件'}
                        </button>
                      ))}
                    </span>
                  ) : null}
                  <span
                    className={`kr-standalone__tag-state${tagError || projectError ? ' is-error' : ''}`}
                    role="status"
                    aria-live="polite"
                  >
                    {projectSaving
                      ? '项目保存中…'
                      : projectError ||
                        (tagSaving ? '标签保存中…' : tagError ? '' : tagNotice || projectNotice)}
                  </span>
                </div>
              ) : null}
              {tagError ? (
                <p className="kr-page-error kr-standalone__tag-error" role="alert">
                  {tagError}
                </p>
              ) : null}
              <MarkdownEditor
                key={selectedNote.id}
                aiGenerated={selectedNote.origin === 'ai'}
                value={draft}
                onChange={updateDraft}
                documents={documents}
                loadAnnotations={loadAnnotations}
                loadNotes={loadNotes}
                standaloneNotes={notes}
                uploadImage={uploadImage}
                aiImageFiles={selectedNote.aiImageFiles}
                onOpenInternal={onOpenInternal}
                onOpenAsset={onOpenAsset}
                modebarInline
                rows={14}
                placeholder="写点想法…支持 Markdown、内部引用与图片"
                ariaLabel="独立笔记内容"
              />
            </>
          ) : (
            <div className="kr-standalone__placeholder">
              <p>选择左侧笔记开始编辑，或新建一条独立笔记。</p>
              {notes.length === 0 && !loading && !error ? (
                <p className="kr-muted">独立笔记不依附文献，适合记零散想法；支持 Markdown 与内部引用。</p>
              ) : null}
            </div>
          )}
        </div>
      </div>
      {noteContextMenu && contextMenuNote && typeof document !== 'undefined'
        ? createPortal(
            <div
              className="kr-standalone__ctx-menu"
              role="menu"
              aria-label={`笔记操作：${standaloneNoteTitle(contextMenuNote.content)}`}
              style={{ left: noteContextMenu.x, top: noteContextMenu.y }}
              onContextMenu={(event) => event.preventDefault()}
            >
              <button
                type="button"
                role="menuitem"
                autoFocus
                onClick={() => {
                  setNoteContextMenu(null);
                  onSelect(contextMenuNote.id);
                }}
              >
                打开笔记
              </button>
              <div className="kr-standalone__ctx-sep" role="separator" />
              <p className="kr-standalone__ctx-label">移动到文件夹</p>
              <div className="kr-standalone__ctx-folders">
                {contextMenuFolder ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setNoteContextMenu(null);
                      moveNoteToFolder(contextMenuNote.id, '');
                    }}
                  >
                    根目录
                  </button>
                ) : null}
                {contextMenuMoveTargets.length === 0 && !contextMenuFolder ? (
                  <span className="kr-muted">没有其他文件夹</span>
                ) : null}
                {contextMenuMoveTargets.map((folderPath) => (
                  <button
                    key={folderPath}
                    type="button"
                    role="menuitem"
                    title={folderPath}
                    onClick={() => {
                      setNoteContextMenu(null);
                      moveNoteToFolder(contextMenuNote.id, folderPath);
                    }}
                  >
                    {folderPath}
                  </button>
                ))}
              </div>
              <div className="kr-standalone__ctx-sep" role="separator" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setNoteContextMenu(null);
                  beginRenameNote(contextMenuNote);
                }}
              >
                重命名
              </button>
              <button
                type="button"
                role="menuitem"
                className="kr-standalone__ctx-danger"
                onClick={() => {
                  setNoteContextMenu(null);
                  onDelete(contextMenuNote.id);
                }}
              >
                移入回收站
              </button>
            </div>,
            document.body
          )
        : null}
    </section>
  );
}
