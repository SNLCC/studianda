/**
 * 「项目」最小可用界面：项目列表 + 项目详情（文献清单、从文献库加入、移出）。
 *
 * - 只消费 api-client 已封装的 7 个 `/projects` 方法，不直接拼 HTTP；
 * - 服务端中文错误（尤其重名「已存在同名项目：X」）原样上屏，不折叠成「操作失败」；
 * - 视觉全部复用 @studianda/ui 的 kr-* 类名（kr-library / kr-doc-list / kr-doc-row /
 *   kr-empty / kr-page-status / kr-page-error / kr-modal*），不新增 CSS 或图标库。
 *
 * 项目详情的出口由父级（文献库）接线，项目视图本身不跳转：
 * 「在此项目中检索」→ 切回检索工作台并把检索范围设成该项目。
 * 空项目（documentCount = 0）按钮禁用，并提示「该项目暂无文献」。
 */
import { appDialogs } from './dialogs.js';
import type { ApiClient } from '@studianda/api-client';
import type {
  DocumentSummary,
  ExternalWritingRecord,
  NoteRecord,
  ProjectDocumentRecord,
  ProjectFolderRecord,
  ProjectItemKind,
  ProjectItemMetaInput,
  ProjectSummary
} from '@studianda/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type JSX, type MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { getAppPortalRoot, onHostKeyDown } from '@studianda/ui';
import { FolderPromptDialog, type FolderPromptOptions } from './FolderPromptDialog.js';
import { ShelfPane, type ShelfEntry } from './ShelfPane.js';

/** 服务端错误原样变成界面文案：中文错误（如重名）不能被吞成「操作失败」。 */
export function projectErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  return '操作失败';
}

/** 「最近更新时间」的本地短文案；空串/非法时间不抛错。 */
export function formatProjectTime(iso: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

type ProjectDialogState = { mode: 'create' } | { mode: 'rename'; project: ProjectSummary };

/**
 * 新建/改名共用的小弹窗。重名等错误由容器通过 `error` 传入并**原样**渲染在
 * `.kr-modal__error` 里，方便用户直接看到服务端的中文提示。
 */
export function ProjectNameDialog({
  mode,
  originalName,
  value,
  error,
  pending,
  onChange,
  onSubmit,
  onClose
}: {
  mode: 'create' | 'rename';
  originalName?: string;
  value: string;
  error: string;
  pending: boolean;
  onChange(value: string): void;
  onSubmit(): void;
  onClose(): void;
}): JSX.Element {
  return (
    <div
      className="kr-modal-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="kr-modal kr-modal--folder"
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'create' ? '新建项目' : '重命名项目'}
        onClick={(event) => event.stopPropagation()}
      >
        <h2>{mode === 'create' ? '新建项目' : '重命名项目'}</h2>
        {mode === 'rename' && originalName ? (
          <p className="kr-muted">原名称：{originalName}</p>
        ) : (
          <p className="kr-muted">把文献按课题或论文分组；项目只保存关联，不移动、不删除文献。</p>
        )}
        <label className="kr-modal__field">
          项目名称
          <input
            autoFocus
            maxLength={60}
            value={value}
            placeholder="例如：毕业论文、方法论、待读"
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                onSubmit();
              }
              if (event.key === 'Escape') onClose();
            }}
          />
        </label>
        {error ? (
          <p className="kr-modal__error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="kr-modal__actions">
          <button type="button" className="kr-ghost" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="kr-primary"
            onClick={onSubmit}
            disabled={pending || value.trim().length === 0}
          >
            {pending ? '保存中…' : mode === 'create' ? '新建' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 项目列表（纯展示，便于 SSR 冒烟覆盖列表/空态/错误态）。 */
export function ProjectsList({
  projects,
  loading,
  error,
  includeArchived,
  pending,
  notice,
  actionError,
  onCreate,
  onOpen,
  onRename,
  onToggleArchived,
  onDelete,
  onIncludeArchivedChange,
  onRetry
}: {
  projects: ProjectSummary[];
  loading: boolean;
  error: string;
  includeArchived: boolean;
  pending: boolean;
  notice: string;
  actionError: string;
  onCreate(): void;
  onOpen(project: ProjectSummary): void;
  onRename(project: ProjectSummary): void;
  onToggleArchived(project: ProjectSummary): void;
  onDelete(project: ProjectSummary): void;
  onIncludeArchivedChange(value: boolean): void;
  onRetry(): void;
}): JSX.Element {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'archived'>('all');
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    project: ProjectSummary;
  } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!contextMenu) return undefined;
    const closeOnOutside = (event: PointerEvent): void => {
      if (contextMenuRef.current?.contains(event.target as Node)) return;
      setContextMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setContextMenu(null);
    };
    const close = (): void => setContextMenu(null);
    window.addEventListener('pointerdown', closeOnOutside, true);
    const removeKeyDown = onHostKeyDown(onKeyDown);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', closeOnOutside, true);
      removeKeyDown();
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [contextMenu]);
  const searchTerm = search.trim().toLowerCase();
  const filteredProjects = projects.filter((project) => {
    if (
      searchTerm &&
      !`${project.name}\n${project.description ?? ''}`.toLowerCase().includes(searchTerm)
    ) {
      return false;
    }
    if (statusFilter === 'active' && project.archivedAt) return false;
    if (statusFilter === 'archived' && !project.archivedAt) return false;
    return true;
  });
  const hasProjectFilters = searchTerm !== '' || statusFilter !== 'all';
  const clearProjectFilters = (): void => {
    setSearch('');
    setStatusFilter('all');
  };
  const openProjectContextMenu = (
    project: ProjectSummary,
    event: ReactMouseEvent<HTMLElement>
  ): void => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({ x: event.clientX, y: event.clientY, project });
  };
  return (
    <section className="kr-library">
      <div className="kr-library__filters">
        <div className="kr-library__count">
          {loading
            ? '正在读取项目…'
            : hasProjectFilters
              ? `显示 ${filteredProjects.length} / ${projects.length} 个项目`
              : `${projects.length} 个项目`}
        </div>
        <label>
          <input
            type="search"
            aria-label="搜索项目"
            placeholder="搜索项目名称或描述…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <label>
          状态
          <select
            aria-label="按归档状态筛选"
            value={statusFilter}
            onChange={(event) => {
              const value = event.target.value as 'all' | 'active' | 'archived';
              setStatusFilter(value);
              if (value === 'archived' && !includeArchived) onIncludeArchivedChange(true);
            }}
          >
            <option value="all">全部</option>
            <option value="active">进行中</option>
            <option value="archived">已归档</option>
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(event) => onIncludeArchivedChange(event.target.checked)}
          />
          显示已归档
        </label>
        {hasProjectFilters ? (
          <button type="button" className="kr-ghost" onClick={clearProjectFilters}>
            清除筛选
          </button>
        ) : null}
        <button type="button" className="kr-primary" onClick={onCreate}>
          + 新建项目
        </button>
      </div>
      {notice ? (
        <p className="kr-settings__message" role="status">
          {notice}
        </p>
      ) : null}
      {actionError ? (
        <p className="kr-page-error" role="alert">
          {actionError}
        </p>
      ) : null}
      {error ? (
        <div className="kr-page-error" role="alert">
          <p>项目读取失败：{error}</p>
          <button type="button" onClick={onRetry}>
            重试
          </button>
        </div>
      ) : loading && projects.length === 0 ? (
        <p className="kr-page-status">正在读取项目…</p>
      ) : projects.length === 0 ? (
        <div className="kr-empty">
          <p>还没有项目。</p>
          <p className="kr-muted">
            把文献按课题或论文分组；项目只保存关联，不移动、不删除文献。
          </p>
        </div>
      ) : filteredProjects.length === 0 ? (
        <div className="kr-empty">
          <p>没有符合当前搜索或筛选条件的项目。</p>
          <button type="button" className="kr-empty__clear" onClick={clearProjectFilters}>
            清除筛选
          </button>
        </div>
      ) : (
        <ul className="kr-doc-list kr-doc-list--rows">
          {filteredProjects.map((project) => (
            <li
              className="kr-doc-row"
              key={project.id}
              role="button"
              tabIndex={0}
              title={`打开项目「${project.name}」`}
              onContextMenu={(event) => openProjectContextMenu(project, event)}
              onClick={(event) => {
                if (event.target instanceof Element && event.target.closest('button')) return;
                onOpen(project);
              }}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onOpen(project);
                }
              }}
            >
              <div className="kr-doc-row__main">
                <span className="kr-doc-row__title">{project.name}</span>
                <span className="kr-doc-row__badges">
                  <span className="kr-doc-card__tag">{project.documentCount} 篇文献</span>
                  {project.archivedAt ? <span className="kr-doc-card__folder">已归档</span> : null}
                  {project.description ? (
                    <span className="kr-doc-row__state" title={project.description}>
                      {project.description}
                    </span>
                  ) : null}
                </span>
              </div>
              <span className="kr-doc-row__meta">最近更新 {formatProjectTime(project.updatedAt)}</span>
              <span className="kr-doc-row__actions">
                <button
                  type="button"
                  title={`重命名「${project.name}」`}
                  onClick={() => onRename(project)}
                  disabled={pending}
                >
                  改名
                </button>
                <button
                  type="button"
                  title={
                    project.archivedAt
                      ? `取消归档「${project.name}」（文献关联不受影响）`
                      : `归档「${project.name}」：默认不再出现在项目列表里`
                  }
                  onClick={() => onToggleArchived(project)}
                  disabled={pending}
                >
                  {project.archivedAt ? '取消归档' : '归档'}
                </button>
                <button
                  type="button"
                  className="kr-danger"
                  title={`删除「${project.name}」（只删除项目，不删除文献）`}
                  onClick={() => onDelete(project)}
                  disabled={pending}
                >
                  删除
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {contextMenu
        ? createPortal(
            <div
              ref={contextMenuRef}
              className="kr-context-menu"
              role="menu"
              aria-label="项目操作"
              style={{
                left: Math.min(contextMenu.x, Math.max(8, window.innerWidth - 220)),
                top: Math.min(contextMenu.y, Math.max(8, window.innerHeight - 230))
              }}
            >
              <div className="kr-context-menu__head">
                <strong>{contextMenu.project.name}</strong>
                <span
                  className={`kr-writing__kind-badge ${
                    contextMenu.project.archivedAt
                      ? 'kr-writing__kind-badge--status kr-writing__kind-badge--closed'
                      : 'kr-writing__kind-badge--native'
                  }`}
                >
                  {contextMenu.project.archivedAt ? '已归档' : '进行中'}
                </span>
              </div>
              <button
                type="button"
                role="menuitem"
                className="kr-context-menu__item"
                onClick={() => {
                  setContextMenu(null);
                  onOpen(contextMenu.project);
                }}
              >
                打开项目
              </button>
              <button
                type="button"
                role="menuitem"
                className="kr-context-menu__item"
                disabled={pending}
                onClick={() => {
                  setContextMenu(null);
                  onRename(contextMenu.project);
                }}
              >
                重命名…
              </button>
              <button
                type="button"
                role="menuitem"
                className="kr-context-menu__item"
                disabled={pending}
                onClick={() => {
                  setContextMenu(null);
                  onToggleArchived(contextMenu.project);
                }}
              >
                {contextMenu.project.archivedAt ? '取消归档' : '归档项目'}
              </button>
              <button
                type="button"
                role="menuitem"
                className="kr-context-menu__item is-danger"
                disabled={pending}
                onClick={() => {
                  setContextMenu(null);
                  onDelete(contextMenu.project);
                }}
              >
                删除项目
              </button>
            </div>,
            getAppPortalRoot()
          )
        : null}
    </section>
  );
}

/**
 * 项目工作区：列表 ↔ 详情由内部状态切换，不新增导航体系。
 *
 * 打开详情里的文献时通过 `onOpenDocument` 交给 Workspace 打开阅读页（与现有文献列表一致）。
 */
export function ProjectsView({
  api,
  documents,
  onOpenDocument,
  onSearchInProject,
  onOpenIdea,
  onOpenNote,
  onOpenWriting,
  onOpenExternalWriting
}: {
  api: ApiClient;
  documents: DocumentSummary[];
  /** 打开项目内文献：带上项目信息，Workspace 会按项目自动建立页签分组。 */
  onOpenDocument(document: DocumentSummary, project: ProjectSummary): void;
  /** 「在此项目中检索」：父级切回检索工作台，并把检索范围设成这个项目。 */
  onSearchInProject(project: ProjectSummary): void;
  /** 打开关联到该项目的灵感（切到灵感收件箱并定位）。 */
  onOpenIdea(idea: NoteRecord): void;
  /** 打开关联到该项目的独立笔记。 */
  onOpenNote(noteId: string): void;
  /** 打开关联到该项目的写作稿件。 */
  onOpenWriting?(writingId: string): void;
  /** 打开关联到该项目的外部 Word 稿件（只打开本地路径对应的文档）。 */
  onOpenExternalWriting?(writing: ExternalWritingRecord): void;
}): JSX.Element {
  const queryClient = useQueryClient();
  const [includeArchived, setIncludeArchived] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [projectTab, setProjectTab] = useState<'all' | 'documents' | 'ideas' | 'notes' | 'writings'>(
    'all'
  );
  /** null = 全部；'' = 未分类；其它 = 项目内部文件夹路径。 */
  const [projectFolder, setProjectFolder] = useState<string | null>(null);
  const [dialog, setDialog] = useState<ProjectDialogState | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [dialogError, setDialogError] = useState('');
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickedDocumentIds, setPickedDocumentIds] = useState<string[]>([]);
  const [folderPrompt, setFolderPrompt] = useState<
    (FolderPromptOptions & { resolve(value: string | null): void }) | null
  >(null);
  const [folderPromptValue, setFolderPromptValue] = useState('');
  const [folderPromptError, setFolderPromptError] = useState('');
  /** 项目内「从独立笔记/灵感/稿件添加」的选择面板。 */
  const [assocPicker, setAssocPicker] = useState<'note' | 'idea' | 'writing' | null>(null);
  const [assocSearch, setAssocSearch] = useState('');
  const [assocSelectedIds, setAssocSelectedIds] = useState<string[]>([]);
  const [assocBusy, setAssocBusy] = useState(false);

  const projectsQuery = useQuery({
    queryKey: ['projects', includeArchived],
    queryFn: () => api.listProjects(includeArchived)
  });
  const projects = projectsQuery.data ?? [];
  const selectedProject = selectedProjectId
    ? (projects.find((project) => project.id === selectedProjectId) ?? null)
    : null;

  const projectDocumentsQuery = useQuery({
    queryKey: ['project-documents', selectedProjectId],
    queryFn: () => api.listProjectDocuments(selectedProjectId ?? ''),
    enabled: selectedProjectId !== null
  });
  const projectDocuments = projectDocumentsQuery.data ?? [];
  const projectFoldersQuery = useQuery({
    queryKey: ['project-folders', selectedProjectId],
    queryFn: () =>
      selectedProjectId && typeof api.listProjectFolders === 'function'
        ? api.listProjectFolders(selectedProjectId)
        : Promise.resolve([] as ProjectFolderRecord[]),
    enabled: selectedProjectId !== null
  });
  const projectFolders = projectFoldersQuery.data ?? [];

  // 项目里关联的灵感：与文献分开呈现（文献是“材料”，灵感是“想法/选题”）。
  const projectIdeasQuery = useQuery({
    queryKey: ['ideas', 'project', selectedProjectId],
    queryFn: () => api.listIdeas('', 100, selectedProjectId ?? ''),
    enabled: selectedProjectId !== null
  });
  const projectIdeas = projectIdeasQuery.data?.items ?? [];

  // 项目里关联的独立笔记：与“灵感”分开，也与项目文献（材料）分开。
  const projectNotesQuery = useQuery({
    queryKey: ['standalone-notes', 'project', selectedProjectId],
    queryFn: () => api.listStandaloneNotes(false, selectedProjectId ?? ''),
    enabled: selectedProjectId !== null
  });
  const projectNotes = projectNotesQuery.data ?? [];
  const projectWritingsQuery = useQuery({
    queryKey: ['project-writings', selectedProjectId],
    queryFn: () => api.listProjectWritings(selectedProjectId ?? ''),
    enabled: selectedProjectId !== null && typeof api.listProjectWritings === 'function'
  });
  const projectWritings = projectWritingsQuery.data ?? [];
  // 外部 Word 稿件没有本地副本，只保存本地路径；这里读取已有链接并按项目归属过滤。
  const externalWritingsQuery = useQuery({
    queryKey: ['external-writings'],
    queryFn: async () =>
      typeof api.listExternalWritings === 'function' ? api.listExternalWritings() : [],
    enabled: selectedProjectId !== null,
    staleTime: 10_000
  });
  const projectExternalWritings = (externalWritingsQuery.data ?? []).filter(
    (writing) => writing.projectId === selectedProjectId
  );
  const assocNotesQuery = useQuery({
    queryKey: ['standalone-notes', 'picker'],
    queryFn: () => api.listStandaloneNotes(false),
    enabled: selectedProjectId !== null && assocPicker === 'note'
  });
  const assocIdeasQuery = useQuery({
    queryKey: ['ideas', 'picker'],
    queryFn: () => api.listIdeas('', 500),
    enabled: selectedProjectId !== null && assocPicker === 'idea'
  });
  const assocWritingsQuery = useQuery({
    queryKey: ['writings', 'picker'],
    queryFn: async () => {
      const [native, external] = await Promise.all([
        api.listWritings(),
        typeof api.listExternalWritings === 'function'
          ? api.listExternalWritings()
          : Promise.resolve([] as ExternalWritingRecord[])
      ]);
      return { native, external };
    },
    enabled: selectedProjectId !== null && assocPicker === 'writing'
  });

  // 列表与详情共用同一批查询键：链接变化也会改 project.updatedAt/documentCount。
  const refreshProjects = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['projects'] });
  };
  const refreshProjectDocuments = (projectId: string): void => {
    void queryClient.invalidateQueries({ queryKey: ['project-documents', projectId] });
  };
  const refreshProjectWorkspace = (projectId: string): void => {
    void queryClient.invalidateQueries({ queryKey: ['project-folders', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['project-documents', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['project-writings', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['external-writings'] });
    void queryClient.invalidateQueries({ queryKey: ['ideas', 'project', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['standalone-notes', 'project', projectId] });
  };
  type AssocCandidateRow = {
    key: string;
    id: string;
    itemKind: 'note' | 'idea' | 'writing' | 'external-writing';
    label: string;
    meta: string;
    searchText: string;
  };
  const assocCandidateRows: AssocCandidateRow[] = (() => {
    if (!selectedProjectId || !assocPicker) return [];
    if (assocPicker === 'note') {
      return (assocNotesQuery.data ?? [])
        .filter((note) => note.projectId !== selectedProjectId)
        .map((note) => {
          const label =
            (note.content || '').split('\n').map((line) => line.trim()).find(Boolean) ||
            (note.quote || '').split('\n').map((line) => line.trim()).find(Boolean) ||
            '（空笔记）';
          const meta = `${note.projectName ? `项目：${note.projectName}` : '未关联项目'} · ${new Date(note.created).toLocaleDateString()}`;
          return {
            key: `note:${note.id}`,
            id: note.id,
            itemKind: 'note' as const,
            label,
            meta,
            searchText: `${label} ${meta}`.toLowerCase()
          };
        });
    }
    if (assocPicker === 'idea') {
      return (assocIdeasQuery.data?.items ?? [])
        .filter((idea) => idea.projectId !== selectedProjectId)
        .map((idea) => {
          const label =
            (idea.content || '').split('\n').map((line) => line.trim()).find(Boolean) ||
            (idea.quote || '').split('\n').map((line) => line.trim()).find(Boolean) ||
            '（空灵感）';
          const meta = `${idea.projectName ? `项目：${idea.projectName}` : '未关联项目'} · ${new Date(idea.created).toLocaleDateString()}`;
          return {
            key: `idea:${idea.id}`,
            id: idea.id,
            itemKind: 'idea' as const,
            label,
            meta,
            searchText: `${label} ${meta}`.toLowerCase()
          };
        });
    }
    const nativeWritings = (assocWritingsQuery.data?.native ?? [])
      .filter((writing) => writing.projectId !== selectedProjectId)
      .map((writing): AssocCandidateRow => {
        const label = writing.title?.trim() || '未命名稿件';
        const projectName = projects.find((project) => project.id === writing.projectId)?.name;
        const meta = `${projectName ? `项目：${projectName}` : '未关联项目'} · ${new Date(writing.updated).toLocaleDateString()}`;
        return {
          key: `writing:${writing.id}`,
          id: writing.id,
          itemKind: 'writing',
          label,
          meta,
          searchText: `${label} ${meta}`.toLowerCase()
        };
      });
    const externalWritings = (assocWritingsQuery.data?.external ?? [])
      .filter((writing) => writing.projectId !== selectedProjectId)
      .map((writing): AssocCandidateRow => {
        const label = writing.title?.trim() || '未命名 Word 稿件';
        const projectName = projects.find((project) => project.id === writing.projectId)?.name;
        const meta = `外部稿件 · ${projectName ? `项目：${projectName}` : '未关联项目'} · ${new Date(writing.updated).toLocaleDateString()}`;
        return {
          key: `external-writing:${writing.id}`,
          id: writing.id,
          itemKind: 'external-writing',
          label,
          meta,
          searchText: `${label} ${meta} ${writing.filePath ?? ''}`.toLowerCase()
        };
      });
    return [...nativeWritings, ...externalWritings];
  })();
  const assocSearchTerm = assocSearch.trim().toLowerCase();
  const filteredAssocCandidates = assocCandidateRows.filter(
    (row) => !assocSearchTerm || row.searchText.includes(assocSearchTerm)
  );
  const toggleAssocPicker = (kind: 'note' | 'idea' | 'writing'): void => {
    setAssocPicker((current) => (current === kind ? null : kind));
    setAssocSearch('');
    setAssocSelectedIds([]);
    setPickerOpen(false);
    resetTransient();
  };
  const closeAssocPicker = (): void => {
    setAssocPicker(null);
    setAssocSearch('');
    setAssocSelectedIds([]);
  };
  /** 当前浏览位置对应的目标文件夹；null（全部）或 ''（未分类）都落在项目根目录。 */
  const associationTargetFolder = projectFolder && projectFolder !== '' ? projectFolder : '';
  const associationTargetHint = associationTargetFolder
    ? `将直接加入当前文件夹「${associationTargetFolder}」`
    : '将加入项目根目录（未分类）';
  const addAssocSelected = async (): Promise<void> => {
    if (!selectedProjectId || !assocPicker || assocSelectedIds.length === 0 || assocBusy) return;
    const kind = assocPicker;
    const kindLabel = kind === 'note' ? '独立笔记' : kind === 'idea' ? '灵感' : '稿件';
    const selectedRows = assocCandidateRows.filter((row) => assocSelectedIds.includes(row.key));
    if (selectedRows.length === 0) return;
    setAssocBusy(true);
    resetTransient();
    try {
      for (const row of selectedRows) {
        if (row.itemKind === 'external-writing') {
          if (typeof api.setExternalWritingProject !== 'function') {
            throw new Error('当前版本不支持关联外部稿件');
          }
          await api.setExternalWritingProject(row.id, selectedProjectId);
        } else if (row.itemKind === 'writing') {
          if (typeof api.setWritingProject !== 'function') throw new Error('当前版本不支持关联稿件');
          await api.setWritingProject(row.id, selectedProjectId);
        } else {
          await api.updateNote(row.id, { projectId: selectedProjectId });
        }
        if (associationTargetFolder) {
          if (typeof api.updateProjectItem !== 'function') {
            throw new Error('当前版本不支持把条目直接加入项目文件夹');
          }
          await api.updateProjectItem(selectedProjectId, row.itemKind, row.id, {
            folderPath: associationTargetFolder
          });
        }
      }
      refreshProjectWorkspace(selectedProjectId);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['projects'] }),
        queryClient.invalidateQueries({ queryKey: ['standalone-notes'] }),
        queryClient.invalidateQueries({ queryKey: ['standalone-notes', 'picker'] }),
        queryClient.invalidateQueries({ queryKey: ['ideas'] }),
        queryClient.invalidateQueries({ queryKey: ['ideas', 'picker'] }),
        queryClient.invalidateQueries({ queryKey: ['writings'] }),
        queryClient.invalidateQueries({ queryKey: ['writings', 'picker'] }),
        queryClient.invalidateQueries({ queryKey: ['external-writings'] })
      ]);
      setNotice(
        associationTargetFolder
          ? `已关联 ${selectedRows.length} 条${kindLabel}到文件夹「${associationTargetFolder}」。`
          : `已关联 ${selectedRows.length} 条${kindLabel}。`
      );
      setAssocSelectedIds([]);
      setAssocSearch('');
      setAssocPicker(null);
    } catch (error) {
      refreshProjectWorkspace(selectedProjectId);
      setActionError(projectErrorMessage(error));
    } finally {
      setAssocBusy(false);
    }
  };
  const removeProjectAssoc = async (
    kind: 'note' | 'idea' | 'writing' | 'external-writing',
    id: string,
    label: string
  ): Promise<void> => {
    if (!selectedProjectId) return;
    const kindLabel =
      kind === 'note'
        ? '独立笔记'
        : kind === 'idea'
          ? '灵感'
          : kind === 'external-writing'
            ? '外部稿件'
            : '稿件';
    const projectName = selectedProject?.name ?? projects.find((project) => project.id === selectedProjectId)?.name ?? '当前项目';
    if (!appDialogs.confirm(`把${kindLabel}「${label}」从项目「${projectName}」移出？不会删除原${kindLabel}。`)) {
      return;
    }
    resetTransient();
    try {
      if (kind === 'external-writing') {
        if (typeof api.setExternalWritingProject !== 'function') {
          throw new Error('当前版本不支持移出外部稿件');
        }
        await api.setExternalWritingProject(id, null);
      } else if (kind === 'writing') {
        if (typeof api.setWritingProject !== 'function') throw new Error('当前版本不支持移出稿件');
        await api.setWritingProject(id, null);
      } else {
        await api.updateNote(id, { projectId: null });
      }
      refreshProjectWorkspace(selectedProjectId);
      void queryClient.invalidateQueries({
        queryKey:
          kind === 'external-writing'
            ? ['external-writings']
            : kind === 'writing'
              ? ['writings']
              : kind === 'idea'
                ? ['ideas']
                : ['standalone-notes']
      });
      void queryClient.invalidateQueries({
        queryKey:
          kind === 'external-writing'
            ? ['writings', 'picker']
            : kind === 'writing'
            ? ['writings', 'picker']
            : kind === 'idea'
              ? ['ideas', 'picker']
              : ['standalone-notes', 'picker']
      });
      setNotice(`已把${kindLabel}「${label}」移出项目，原${kindLabel}未删除。`);
    } catch (error) {
      setActionError(projectErrorMessage(error));
    }
  };
  const updateProjectItemMeta = async (
    kind: ProjectItemKind,
    itemId: string,
    input: ProjectItemMetaInput,
    successMessage: string
  ): Promise<void> => {
    if (!selectedProjectId || typeof api.updateProjectItem !== 'function') {
      setActionError('当前版本不支持项目条目归类或置顶');
      return;
    }
    resetTransient();
    try {
      await api.updateProjectItem(selectedProjectId, kind, itemId, input);
      refreshProjectWorkspace(selectedProjectId);
      setNotice(successMessage);
    } catch (error) {
      setActionError(projectErrorMessage(error));
    }
  };
  const askFolderName = (options: FolderPromptOptions): Promise<string | null> =>
    new Promise((resolve) => {
      setFolderPromptValue(options.initialValue ?? '');
      setFolderPromptError('');
      setFolderPrompt({ ...options, resolve });
    });
  const closeFolderPrompt = (value: string | null): void => {
    const current = folderPrompt;
    setFolderPrompt(null);
    setFolderPromptError('');
    current?.resolve(value);
  };
  const submitFolderPrompt = (): void => {
    if (!folderPrompt) return;
    const value = folderPromptValue.trim();
    if (!value && !folderPrompt.allowEmpty) {
      setFolderPromptError('文件夹名称不能为空。');
      return;
    }
    closeFolderPrompt(value);
  };
  const createProjectFolder = async (parentArg?: string): Promise<void> => {
    if (!selectedProjectId || typeof api.createProjectFolder !== 'function') return;
    const selected = parentArg !== undefined ? parentArg : (projectFolder ?? '');
    const parentPath = selected && selected !== '' ? selected : '';
    const input = await askFolderName({
      title: parentPath ? '新建子文件夹' : '新建项目文件夹',
      description: parentPath
        ? `将在「${parentPath}」下新建子文件夹。文件夹只影响项目内归类，不会移动或删除条目。`
        : '文件夹只影响项目内归类，不会移动或删除条目。新建后可在左侧文件夹树中继续新建子文件夹。',
      confirmLabel: '新建'
    });
    if (input === null) return;
    const name = input.replace(/^\/+|\/+$/g, '');
    if (!name) {
      setActionError('文件夹名称不能为空。');
      return;
    }
    const fullPath = parentPath ? `${parentPath}/${name}` : name;
    resetTransient();
    try {
      const folder = await api.createProjectFolder(selectedProjectId, fullPath);
      refreshProjectWorkspace(selectedProjectId);
      setProjectFolder(folder.path);
      setNotice(`已新建项目文件夹「${folder.path}」。`);
    } catch (error) {
      setActionError(projectErrorMessage(error));
    }
  };
  const renameProjectFolder = async (pathArg?: string): Promise<void> => {
    const targetPath = pathArg !== undefined ? pathArg : projectFolder;
    if (!selectedProjectId || !targetPath || typeof api.renameProjectFolder !== 'function') return;
    const parentPath = targetPath.includes('/')
      ? targetPath.slice(0, targetPath.lastIndexOf('/'))
      : '';
    const currentName = targetPath.split('/').pop() ?? targetPath;
    const input = await askFolderName({
      title: '重命名项目文件夹',
      description: `当前文件夹：${targetPath}`,
      initialValue: currentName,
      confirmLabel: '保存'
    });
    if (input === null) return;
    const name = input.replace(/^\/+|\/+$/g, '');
    if (!name) {
      setActionError('文件夹名称不能为空。');
      return;
    }
    const nextPath = parentPath ? `${parentPath}/${name}` : name;
    resetTransient();
    try {
      await api.renameProjectFolder(selectedProjectId, targetPath, nextPath);
      refreshProjectWorkspace(selectedProjectId);
      setProjectFolder(nextPath);
      setNotice('已重命名项目文件夹。');
    } catch (error) {
      setActionError(projectErrorMessage(error));
    }
  };
  const deleteProjectFolder = async (pathArg?: string): Promise<void> => {
    const targetPath = pathArg !== undefined ? pathArg : projectFolder;
    if (!selectedProjectId || !targetPath || typeof api.deleteProjectFolder !== 'function') return;
    if (!appDialogs.confirm(`删除项目文件夹「${targetPath}」？里面的条目会移到上一级文件夹，不会被删除。`)) {
      return;
    }
    resetTransient();
    try {
      await api.deleteProjectFolder(selectedProjectId, targetPath);
      refreshProjectWorkspace(selectedProjectId);
      setProjectFolder((current) => {
        if (current === null) return null;
        if (current === targetPath || current.startsWith(targetPath + '/')) {
          return targetPath.includes('/') ? targetPath.slice(0, targetPath.lastIndexOf('/')) : null;
        }
        return current;
      });
      setNotice('已删除项目文件夹，里面的条目已移到上一级。');
    } catch (error) {
      setActionError(projectErrorMessage(error));
    }
  };
  const moveProjectFolder = async (from: string, to: string): Promise<void> => {
    if (!selectedProjectId || !from || from === to || typeof api.renameProjectFolder !== 'function') return;
    resetTransient();
    try {
      await api.renameProjectFolder(selectedProjectId, from, to);
      refreshProjectWorkspace(selectedProjectId);
      setProjectFolder((current) => {
        if (current === null) return null;
        if (current === from || current.startsWith(from + '/')) {
          return to + current.slice(from.length);
        }
        return current;
      });
      setNotice(`已把文件夹「${from}」移到「${to.split('/').slice(0, -1).join('/') || '根目录'}」。`);
    } catch (error) {
      setActionError(projectErrorMessage(error));
    }
  };
  const resetTransient = (): void => {
    setNotice('');
    setActionError('');
  };

  const createMutation = useMutation({
    mutationFn: (name: string) => api.createProject({ name }),
    onSuccess: (project) => {
      refreshProjects();
      setDialog(null);
      setDialogError('');
      resetTransient();
      setNotice(`已新建项目「${project.name}」。`);
    },
    onError: (error: Error) => setDialogError(projectErrorMessage(error))
  });

  const renameMutation = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => api.updateProject(id, { name }),
    onSuccess: (project) => {
      refreshProjects();
      setDialog(null);
      setDialogError('');
      resetTransient();
      setNotice(`已把项目改名为「${project.name}」。`);
    },
    onError: (error: Error) => setDialogError(projectErrorMessage(error))
  });

  const archiveMutation = useMutation({
    mutationFn: ({ project, archived }: { project: ProjectSummary; archived: boolean }) =>
      api.updateProject(project.id, { archived }),
    onSuccess: (project, variables) => {
      refreshProjects();
      if (variables.archived && selectedProjectId === project.id) setSelectedProjectId(null);
      resetTransient();
      setNotice(
        variables.archived
          ? `已归档项目「${project.name}」。`
          : `已取消归档项目「${project.name}」。`
      );
    },
    onError: (error: Error) => setActionError(projectErrorMessage(error))
  });

  const deleteMutation = useMutation({
    mutationFn: (project: ProjectSummary) => api.deleteProject(project.id),
    onSuccess: (result, project) => {
      refreshProjects();
      // 删除项目会清掉灵感/笔记的关联，并把关联灵感退回收件箱：这些查询都要刷新。
      void queryClient.invalidateQueries({ queryKey: ['ideas'] });
      void queryClient.invalidateQueries({ queryKey: ['standalone-notes'] });
      void queryClient.invalidateQueries({ queryKey: ['notes'] });
      if (selectedProjectId === project.id) setSelectedProjectId(null);
      resetTransient();
      setNotice(
        `已删除项目「${project.name}」，${result.detachedDocuments} 篇文献仍保留在文献库；关联的灵感已回到收件箱。`
      );
    },
    onError: (error: Error) => setActionError(projectErrorMessage(error))
  });

  const addMutation = useMutation({
    mutationFn: async ({
      projectId,
      documentIds,
      folderPath
    }: {
      projectId: string;
      documentIds: string[];
      folderPath: string;
    }) => {
      let added = 0;
      for (const documentId of documentIds) {
        await api.addProjectDocument(projectId, documentId);
        if (folderPath) {
          if (typeof api.updateProjectItem !== 'function') {
            throw new Error('当前版本不支持把文献直接加入项目文件夹');
          }
          await api.updateProjectItem(projectId, 'document', documentId, { folderPath });
        }
        added += 1;
      }
      return added;
    },
    onSuccess: (added, variables) => {
      refreshProjectDocuments(variables.projectId);
      refreshProjectWorkspace(variables.projectId);
      refreshProjects();
      setPickedDocumentIds([]);
      setPickerSearch('');
      setPickerOpen(false);
      resetTransient();
      setNotice(
        variables.folderPath
          ? `已把 ${added} 篇文献加入项目文件夹「${variables.folderPath}」。`
          : `已把 ${added} 篇文献加入项目。`
      );
    },
    onError: (error: Error, variables) => {
      // 循环里可能已加入前几篇：失败也刷新一次，界面与服务端保持一致。
      refreshProjectDocuments(variables.projectId);
      refreshProjects();
      setActionError(projectErrorMessage(error));
    }
  });

  const removeMutation = useMutation({
    mutationFn: ({
      projectId,
      documentId
    }: {
      projectId: string;
      documentId: string;
    }) => api.deleteProjectDocument(projectId, documentId),
    onSuccess: (_result, variables) => {
      refreshProjectDocuments(variables.projectId);
      refreshProjects();
      const removed = projectDocuments.find(
        (document) => document.id === variables.documentId
      );
      resetTransient();
      setNotice(`已从项目移出${removed ? `「${removed.name}」` : '文献'}，文献本身未删除。`);
    },
    onError: (error: Error) => setActionError(projectErrorMessage(error))
  });

  const openCreateDialog = (): void => {
    resetTransient();
    setDialog({ mode: 'create' });
    setNameInput('');
    setDialogError('');
  };

  const openRenameDialog = (project: ProjectSummary): void => {
    resetTransient();
    setDialog({ mode: 'rename', project });
    setNameInput(project.name);
    setDialogError('');
  };

  const closeDialog = (): void => {
    setDialog(null);
    setDialogError('');
  };

  const submitDialog = (): void => {
    if (!dialog) return;
    const name = nameInput.trim();
    if (!name) {
      setDialogError('请输入项目名称。');
      return;
    }
    setDialogError('');
    if (dialog.mode === 'create') createMutation.mutate(name);
    else renameMutation.mutate({ id: dialog.project.id, name });
  };

  const toggleArchived = (project: ProjectSummary): void => {
    const archived = !project.archivedAt;
    if (archived) {
      const confirmed = appDialogs.confirm(
        `归档项目「${project.name}」？\n\n归档后默认不在项目列表里显示（可勾选「显示已归档」找到并取消归档），文献关联不受影响。`
      );
      if (!confirmed) return;
    }
    resetTransient();
    archiveMutation.mutate({ project, archived });
  };

  const confirmDelete = (project: ProjectSummary): void => {
    const confirmed = appDialogs.confirm(
      `删除项目「${project.name}」？\n\n只删除项目，不删除文献：项目里的 ${project.documentCount} 篇文献仍保留在文献库中。此操作不可恢复。`
    );
    if (!confirmed) return;
    resetTransient();
    deleteMutation.mutate(project);
  };

  const confirmRemove = (document: ProjectDocumentRecord): void => {
    if (!selectedProject) return;
    const confirmed = appDialogs.confirm(
      `将「${document.name}」移出项目「${selectedProject.name}」？\n\n仅移出项目，不删除文献：文献仍保留在文献库中。`
    );
    if (!confirmed) return;
    resetTransient();
    removeMutation.mutate({ projectId: selectedProject.id, documentId: document.id });
  };

  const inProjectIds = new Set(projectDocuments.map((document) => document.id));
  const pickerQuery = pickerSearch.trim().toLowerCase();
  const pickerCandidates = documents.filter((document) => {
    if (inProjectIds.has(document.id)) return false;
    if (!pickerQuery) return true;
    return `${document.name} ${document.author}`.toLowerCase().includes(pickerQuery);
  });
  const addPicked = (): void => {
    if (!selectedProject || pickedDocumentIds.length === 0) return;
    resetTransient();
    addMutation.mutate({
      projectId: selectedProject.id,
      documentIds: [...pickedDocumentIds],
      folderPath: associationTargetFolder
    });
  };
  const renderAssocPicker = (kind: 'note' | 'idea' | 'writing'): JSX.Element | null => {
    if (assocPicker !== kind) return null;
    const label = kind === 'note' ? '独立笔记' : kind === 'idea' ? '灵感' : '稿件';
    const loading =
      kind === 'note'
        ? assocNotesQuery.isPending
        : kind === 'idea'
          ? assocIdeasQuery.isPending
          : assocWritingsQuery.isPending;
    const error =
      kind === 'note' && assocNotesQuery.isError
        ? projectErrorMessage(assocNotesQuery.error)
        : kind === 'idea' && assocIdeasQuery.isError
          ? projectErrorMessage(assocIdeasQuery.error)
          : kind === 'writing' && assocWritingsQuery.isError
            ? projectErrorMessage(assocWritingsQuery.error)
            : '';
    return (
      <div className="kr-project-assoc-picker" role="region" aria-label={`从${label}添加`}>
        <p className="kr-project-assoc-picker__target">{associationTargetHint}</p>
        <div className="kr-library__filters">
          <label>
            搜索{label}
            <input
              type="search"
              value={assocSearch}
              placeholder={kind === 'writing' ? '标题' : '正文内容'}
              onChange={(event) => setAssocSearch(event.target.value)}
            />
          </label>
          <span className="kr-library__count">可添加 {filteredAssocCandidates.length} 条</span>
          <button
            type="button"
            className="kr-primary"
            disabled={assocSelectedIds.length === 0 || assocBusy}
            onClick={() => void addAssocSelected()}
          >
            {assocBusy
              ? '正在加入…'
              : `加入所选${assocSelectedIds.length > 0 ? `（${assocSelectedIds.length}）` : ''}`}
          </button>
          <button type="button" onClick={closeAssocPicker}>
            收起
          </button>
        </div>
        {loading ? <p className="kr-page-status">正在读取{label}…</p> : null}
        {error ? (
          <p className="kr-page-error" role="alert">
            {label}读取失败：{error}
          </p>
        ) : null}
        {!loading && !error && filteredAssocCandidates.length === 0 ? (
          <p className="kr-muted">没有可添加的{label}（已在项目里的不会重复列出）。</p>
        ) : null}
        {!loading && !error && filteredAssocCandidates.length > 0 ? (
          <ul className="kr-doc-list kr-doc-list--rows">
            {filteredAssocCandidates.map((row) => (
              <li className="kr-doc-row" key={row.key}>
                <label className="kr-doc-row__main">
                  <span className="kr-doc-row__title">
                    <input
                      type="checkbox"
                      checked={assocSelectedIds.includes(row.key)}
                      onChange={() =>
                        setAssocSelectedIds((current) =>
                          current.includes(row.key)
                            ? current.filter((id) => id !== row.key)
                            : [...current, row.key]
                        )
                      }
                    />{' '}
                    {row.label}
                  </span>
                  <span className="kr-doc-row__badges">
                    <span className="kr-doc-row__meta">{row.meta}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    );
  };

  if (selectedProject) {
    const documentsLoading = projectDocumentsQuery.isLoading;
    const documentsError = projectDocumentsQuery.isError
      ? projectErrorMessage(projectDocumentsQuery.error)
      : '';
    const shortText = (value: string, fallback: string): string => {
      const first = value.split('\n').map((line) => line.trim()).find(Boolean);
      if (!first) return fallback;
      return first.length > 42 ? first.slice(0, 42) + '…' : first;
    };
    const projectWritingCount = projectWritings.length + projectExternalWritings.length;
    const allProjectEntries: ShelfEntry[] = [
      ...projectDocuments.map((document): ShelfEntry => ({
        key: `document:${document.id}`,
        kind: 'document',
        id: document.id,
        title: document.name,
        meta: `${document.pages} 页${document.author ? ' · ' + document.author : ''}`,
        folderPath: document.projectFolderPath ?? '',
        pinned: document.projectPinned,
        tooltip: `打开文献：${document.name}`
      })),
      ...projectIdeas.map((idea): ShelfEntry => ({
        key: `idea:${idea.id}`,
        kind: 'idea',
        id: idea.id,
        title: shortText(idea.content, '（空灵感）'),
        meta: `${idea.ideaStatus === 'adopted' ? '已立项' : '灵感'} · ${new Date(idea.created).toLocaleDateString()}`,
        folderPath: idea.projectFolderPath ?? '',
        pinned: idea.projectPinned,
        tooltip: `打开灵感：${shortText(idea.content, '（空灵感）')}`
      })),
      ...projectNotes.map((note): ShelfEntry => ({
        key: `note:${note.id}`,
        kind: 'note',
        id: note.id,
        title: shortText(note.content, '（空笔记）'),
        meta: new Date(note.created).toLocaleDateString(),
        folderPath: note.projectFolderPath ?? '',
        pinned: note.projectPinned,
        tooltip: `打开独立笔记：${shortText(note.content, '（空笔记）')}`
      })),
      ...projectWritings.map((writing): ShelfEntry => ({
        key: `writing:${writing.id}`,
        kind: 'writing',
        id: writing.id,
        title: writing.title?.trim() || '未命名稿件',
        meta: new Date(writing.updated).toLocaleDateString(),
        folderPath: writing.projectFolderPath ?? '',
        pinned: writing.projectPinned,
        tooltip: `打开稿件：${writing.title?.trim() || '未命名稿件'}`
      })),
      ...projectExternalWritings.map((writing): ShelfEntry => ({
        key: `external-writing:${writing.id}`,
        kind: 'external-writing',
        id: writing.id,
        title: writing.title?.trim() || '未命名 Word 稿件',
        meta: `外部 Word 文档 · ${new Date(writing.updated).toLocaleDateString()}`,
        folderPath: writing.projectFolderPath ?? '',
        pinned: writing.projectPinned,
        tooltip: `外部稿件（本地 Word 文档）：${writing.title?.trim() || '未命名 Word 稿件'}`
      }))
    ];
    const visibleProjectEntries = allProjectEntries.filter((entry) => {
      if (projectTab === 'all') return true;
      if (projectTab === 'documents') return entry.kind === 'document';
      if (projectTab === 'ideas') return entry.kind === 'idea';
      if (projectTab === 'notes') return entry.kind === 'note';
      return entry.kind === 'writing' || entry.kind === 'external-writing';
    });
    const currentFolderLabel = projectFolder && projectFolder !== '' ? `「${projectFolder}」` : '项目根目录';
    const emptyProjectText =
      projectTab === 'documents'
        ? '这个文件夹还没有文献。点击上方「+ 添加关联文献」把已有文献加进来。'
        : projectTab === 'ideas'
          ? '这个文件夹还没有灵感。点击上方「+ 添加关联灵感」。'
          : projectTab === 'notes'
            ? '这个文件夹还没有独立笔记。点击上方「+ 添加关联笔记」。'
            : projectTab === 'writings'
              ? '这个文件夹还没有稿件。点击上方「+ 添加关联稿件」，从已有原生稿件或外部 Word 稿件中选择。'
              : '这个文件夹还是空的。可以在左侧新建文件夹，或从各页签添加关联文献、灵感、笔记和稿件。';
    const addButton =
      projectTab === 'documents' ? (
        <button
          type="button"
          className="kr-secondary"
          aria-expanded={pickerOpen}
          onClick={() => {
            setPickerOpen(!pickerOpen);
            setAssocPicker(null);
            setAssocSearch('');
            setAssocSelectedIds([]);
            resetTransient();
          }}
          disabled={addMutation.isPending}
        >
          {pickerOpen ? '收起添加' : '+ 添加关联文献'}
        </button>
      ) : projectTab === 'ideas' ? (
        <button
          type="button"
          className="kr-secondary"
          aria-expanded={assocPicker === 'idea'}
          onClick={() => toggleAssocPicker('idea')}
        >
          {assocPicker === 'idea' ? '收起添加' : '+ 添加关联灵感'}
        </button>
      ) : projectTab === 'notes' ? (
        <button
          type="button"
          className="kr-secondary"
          aria-expanded={assocPicker === 'note'}
          onClick={() => toggleAssocPicker('note')}
        >
          {assocPicker === 'note' ? '收起添加' : '+ 添加关联笔记'}
        </button>
      ) : projectTab === 'writings' ? (
        <button
          type="button"
          className="kr-secondary"
          aria-expanded={assocPicker === 'writing'}
          onClick={() => toggleAssocPicker('writing')}
        >
          {assocPicker === 'writing' ? '收起添加' : '+ 添加关联稿件'}
        </button>
      ) : null;
    return (
      <section className="kr-library">
        <div className="kr-library__filters">
          <button
            type="button"
            onClick={() => {
              setSelectedProjectId(null);
              setProjectFolder(null);
              setPickerOpen(false);
              setPickerSearch('');
              setPickedDocumentIds([]);
              setAssocPicker(null);
              setAssocSearch('');
              setAssocSelectedIds([]);
              resetTransient();
            }}
          >
            ← 返回项目列表
          </button>
          <div className="kr-library__count">
            {selectedProject.name}
            {selectedProject.archivedAt ? ' · 已归档' : ''}
          </div>
          <button
            type="button"
            className="kr-secondary"
            title={
              selectedProject.documentCount === 0
                ? '该项目暂无文献'
                : `在检索工作台里把范围设为「${selectedProject.name}」`
            }
            disabled={selectedProject.documentCount === 0}
            onClick={() => onSearchInProject(selectedProject)}
          >
            在此项目中检索
          </button>
        </div>
        <p className="kr-muted">
          项目只保存关联：从项目移出或删除都不会改动文献、灵感、笔记本身；外部稿件仅保留本地 Word 文档链接，不复制、不改动本地文件。双击打开，右键更多操作，拖动到文件夹归类。
        </p>
        {notice ? (
          <p className="kr-settings__message" role="status">
            {notice}
          </p>
        ) : null}
        {actionError ? (
          <p className="kr-page-error" role="alert">
            {actionError}
          </p>
        ) : null}
        <nav className="kr-project-tabs" aria-label="项目内容">
          <button type="button" className={projectTab === 'all' ? 'is-active' : ''} onClick={() => setProjectTab('all')}>
            全部 <b>{projectDocuments.length + projectIdeas.length + projectNotes.length + projectWritingCount}</b>
          </button>
          <button type="button" className={projectTab === 'documents' ? 'is-active' : ''} onClick={() => setProjectTab('documents')}>
            文献 <b>{projectDocuments.length}</b>
          </button>
          <button type="button" className={projectTab === 'ideas' ? 'is-active' : ''} onClick={() => setProjectTab('ideas')}>
            灵感 <b>{projectIdeas.length}</b>
          </button>
          <button type="button" className={projectTab === 'notes' ? 'is-active' : ''} onClick={() => setProjectTab('notes')}>
            笔记 <b>{projectNotes.length}</b>
          </button>
          <button type="button" className={projectTab === 'writings' ? 'is-active' : ''} onClick={() => setProjectTab('writings')}>
            稿件 <b>{projectWritingCount}</b>
          </button>
        </nav>
        {documentsLoading ? <p className="kr-page-status">正在读取项目文献…</p> : null}
        {documentsError ? (
          <div className="kr-page-error" role="alert">
            <p>项目文献读取失败：{documentsError}</p>
            <button type="button" onClick={() => void projectDocumentsQuery.refetch()}>
              重试
            </button>
          </div>
        ) : null}
        {pickerOpen && projectTab === 'documents' ? (
          <div className="kr-project-assoc-picker" role="region" aria-label="从文献库添加">
            <p className="kr-project-assoc-picker__target">{associationTargetHint}</p>
            <div className="kr-library__filters">
              <label>
                搜索文献
                <input
                  type="search"
                  value={pickerSearch}
                  placeholder="标题或作者"
                  onChange={(event) => setPickerSearch(event.target.value)}
                />
              </label>
              <span className="kr-library__count">可添加 {pickerCandidates.length} 篇</span>
              <button
                type="button"
                className="kr-primary"
                onClick={addPicked}
                disabled={pickedDocumentIds.length === 0 || addMutation.isPending}
              >
                {addMutation.isPending
                  ? '正在加入…'
                  : `加入所选${pickedDocumentIds.length > 0 ? `（${pickedDocumentIds.length}）` : ''}`}
              </button>
            </div>
            {pickerCandidates.length === 0 ? (
              <p className="kr-muted">
                {documents.length === 0
                  ? '文献库还没有文献。'
                  : '没有可添加的文献（已在项目里的不会重复列出）。'}
              </p>
            ) : (
              <ul className="kr-doc-list kr-doc-list--rows">
                {pickerCandidates.map((document) => (
                  <li className="kr-doc-row" key={document.id}>
                    <label className="kr-doc-row__main">
                      <span className="kr-doc-row__title">
                        <input
                          type="checkbox"
                          checked={pickedDocumentIds.includes(document.id)}
                          onChange={() =>
                            setPickedDocumentIds((current) =>
                              current.includes(document.id)
                                ? current.filter((id) => id !== document.id)
                                : [...current, document.id]
                            )
                          }
                        />{' '}
                        {document.name}
                      </span>
                      <span className="kr-doc-row__badges">
                        {document.author ? (
                          <span className="kr-doc-card__tag">@{document.author}</span>
                        ) : null}
                        <span className="kr-doc-row__meta">{document.pages} 页</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
        {renderAssocPicker('note')}
        {renderAssocPicker('idea')}
        {renderAssocPicker('writing')}
        <ShelfPane
          folders={projectFolders}
          currentFolder={projectFolder ?? ''}
          rootLabel={selectedProject.name}
          entries={visibleProjectEntries}
          emptyText={emptyProjectText}
          headerExtra={addButton}
          contextMenuLabel="项目条目操作"
          onNavigate={(path) => setProjectFolder(path || null)}
          onOpenEntry={(entry) => {
            if (entry.kind === 'document') {
              const document = projectDocuments.find((item) => item.id === entry.id);
              if (document) onOpenDocument(document, selectedProject);
            } else if (entry.kind === 'idea') {
              const idea = projectIdeas.find((item) => item.id === entry.id);
              if (idea) onOpenIdea(idea);
            } else if (entry.kind === 'note') {
              onOpenNote(entry.id);
            } else if (entry.kind === 'writing') {
              onOpenWriting?.(entry.id);
            } else if (entry.kind === 'external-writing') {
              const writing = projectExternalWritings.find((item) => item.id === entry.id);
              if (writing) onOpenExternalWriting?.(writing);
            }
          }}
          onMoveEntry={(entry, destination) => {
            void updateProjectItemMeta(
              entry.kind as ProjectItemKind,
              entry.id,
              { folderPath: destination },
              destination
                ? `已把「${entry.title}」移到「${destination}」。`
                : `已把「${entry.title}」移到项目根目录。`
            );
          }}
          onMoveFolder={(from, to) => void moveProjectFolder(from, to)}
          onCreateFolder={(parent) => void createProjectFolder(parent)}
          onRenameFolder={(path) => void renameProjectFolder(path)}
          onDeleteFolder={(path) => void deleteProjectFolder(path)}
          onTogglePin={(entry) =>
            void updateProjectItemMeta(
              entry.kind as ProjectItemKind,
              entry.id,
              { pinned: !entry.pinned },
              entry.pinned ? `已取消置顶「${entry.title}」。` : `已置顶「${entry.title}」。`
            )
          }
          getEntryActions={(entry) => {
            if (entry.kind === 'document') {
              const document = projectDocuments.find((item) => item.id === entry.id);
              return document
                ? [{
                    label: '从项目移出',
                    danger: true,
                    onSelect: () => confirmRemove(document)
                  }]
                : [];
            }
            return [{
              label: '从项目移出',
              danger: true,
              onSelect: () =>
                void removeProjectAssoc(
                  entry.kind as 'note' | 'idea' | 'writing' | 'external-writing',
                  entry.id,
                  entry.title
                )
            }];
          }}
        />
        {folderPrompt ? (
          <FolderPromptDialog
            title={folderPrompt.title}
            description={folderPrompt.description}
            value={folderPromptValue}
            placeholder={folderPrompt.placeholder}
            confirmLabel={folderPrompt.confirmLabel}
            allowEmpty={folderPrompt.allowEmpty}
            error={folderPromptError}
            onChange={setFolderPromptValue}
            onSubmit={submitFolderPrompt}
            onClose={() => closeFolderPrompt(null)}
          />
        ) : null}
      </section>
    );
  }

  return (
    <>
      <ProjectsList
        projects={projects}
        loading={projectsQuery.isLoading}
        error={projectsQuery.isError ? projectErrorMessage(projectsQuery.error) : ''}
        includeArchived={includeArchived}
        pending={archiveMutation.isPending || deleteMutation.isPending}
        notice={notice}
        actionError={actionError}
        onCreate={openCreateDialog}
        onOpen={(project) => {
          setSelectedProjectId(project.id);
          setProjectFolder(null);
          setProjectTab('all');
          setAssocPicker(null);
          setAssocSearch('');
          setAssocSelectedIds([]);
          resetTransient();
        }}
        onRename={openRenameDialog}
        onToggleArchived={toggleArchived}
        onDelete={confirmDelete}
        onIncludeArchivedChange={(value) => {
          setIncludeArchived(value);
          resetTransient();
        }}
        onRetry={() => void projectsQuery.refetch()}
      />
      {dialog ? (
        <ProjectNameDialog
          mode={dialog.mode}
          originalName={dialog.mode === 'rename' ? dialog.project.name : undefined}
          value={nameInput}
          error={dialogError}
          pending={createMutation.isPending || renameMutation.isPending}
          onChange={setNameInput}
          onSubmit={submitDialog}
          onClose={closeDialog}
        />
      ) : null}
    </>
  );
}
