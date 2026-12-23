/**
 * 灵感收件箱：把随手记下的想法逐步处理成“论文资源 / 论文选题”。
 *
 * 状态：收件箱 → 打磨中 → 已立项（关联到某个项目/论文）→（或）搁置。
 * 处理方式（对灵感本身做二次加工，而不是把内容搬走）：
 * - 打磨：在详情里用 Markdown 编辑器继续写，可插入 [[文献/笔记/批注]] 内部引用；
 * - 关联项目：选中已有项目（论文/课题），灵感成为它的资源；
 * - 立项为新论文：用灵感内容新建项目并自动关联；
 * - 搁置 / 移回收件箱 / 丢弃（可撤销）。
 */
import { useEffect, useState, type JSX } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiClient } from '@studianda/api-client';
import type {
  AnnotationRecord,
  DocumentSummary,
  IdeaStatus,
  MarkdownInternalTarget,
  NoteRecord
} from '@studianda/shared';
import { MarkdownEditor, type MarkdownImageUpload } from '@studianda/ui';

const STATUS_TABS: ReadonlyArray<{ key: IdeaStatus; label: string }> = [
  { key: 'inbox', label: '收件箱' },
  { key: 'developing', label: '打磨中' },
  { key: 'adopted', label: '已立项' },
  { key: 'shelved', label: '搁置' }
];

const STATUS_LABEL: Record<IdeaStatus, string> = {
  inbox: '收件箱',
  developing: '打磨中',
  adopted: '已立项',
  shelved: '搁置'
};

const EMPTY_TEXT: Record<IdeaStatus, string> = {
  inbox: '收件箱空了。点标题栏的笔形按钮（或 Ctrl+Shift+N），随手记下想法。',
  developing: '还没有打磨中的灵感。在收件箱里选一条，点「标记打磨中」。',
  adopted: '还没有已立项的灵感。打磨一条想法后，关联到项目或立项为新论文。',
  shelved: '没有搁置的灵感。'
};

function errorText(error: unknown): string {
  return error instanceof Error && error.message ? error.message : '操作失败，请重试。';
}

function formatDay(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString();
}

function firstLine(content: string): string {
  const line = content.split('\n').map((part) => part.trim()).find(Boolean) ?? '';
  return line.length > 90 ? `${line.slice(0, 90)}…` : line;
}

/** 用灵感内容给“立项”生成项目名：取第一行、去掉常见 Markdown 记号。 */
function projectNameFromIdea(content: string): string {
  const line = firstLine(content)
    .replace(/^#+\s*/, '')
    .replace(/[*_`>]/g, '')
    .trim();
  return (line || '未命名论文选题').slice(0, 60);
}

export interface IdeaInboxViewProps {
  api: ApiClient;
  confirmAction(message: string): boolean;
  documents: DocumentSummary[];
  standaloneNotes?: NoteRecord[];
  loadAnnotations?(documentId: string): Promise<AnnotationRecord[]>;
  loadNotes?(documentId: string): Promise<NoteRecord[]>;
  uploadImage?: MarkdownImageUpload;
  onOpenInternal(target: MarkdownInternalTarget): void;
  onOpenAsset?(url: string): void | Promise<void>;
  onOpenDocument(documentId: string, page: number): void;
  /** 打开已转出的独立笔记。 */
  onOpenNote?(noteId: string): void;
  /** 从面板/项目页跳进来时定位到某条灵感。 */
  initialTarget?: { id: string; status: IdeaStatus } | null;
  /** 在收件箱里也能再记一条（打开标题栏面板）。 */
  onCapture(): void;
}

export function IdeaInboxView(props: IdeaInboxViewProps): JSX.Element {
  const {
    api,
    confirmAction,
    documents,
    standaloneNotes = [],
    loadAnnotations,
    loadNotes,
    uploadImage,
    onOpenInternal,
    onOpenAsset,
    onOpenDocument,
    onOpenNote,
    initialTarget,
    onCapture
  } = props;
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<IdeaStatus>(initialTarget?.status ?? 'inbox');
  const [selectedId, setSelectedId] = useState<string | null>(initialTarget?.id ?? null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [lastDiscarded, setLastDiscarded] = useState<string | null>(null);

  const ideasQuery = useQuery({
    queryKey: ['ideas', 'list', status],
    queryFn: () => api.listIdeas(status),
    staleTime: 5_000
  });
  const projectsQuery = useQuery({
    queryKey: ['projects', false],
    queryFn: () => api.listProjects(false)
  });
  const items = ideasQuery.data?.items ?? [];
  const counts = ideasQuery.data?.counts ?? { inbox: 0, developing: 0, adopted: 0, shelved: 0 };
  const selected = items.find((idea) => idea.id === selectedId) ?? items[0] ?? null;

  // 从面板/项目页带过来的定位：切换页签并选中。
  useEffect(() => {
    if (!initialTarget) return;
    setStatus(initialTarget.status);
    setSelectedId(initialTarget.id);
  }, [initialTarget?.id, initialTarget?.status]);

  // 选中项变化时同步草稿；提示条不清（动作后选中项常会变，清了用户就看不到结果）。
  useEffect(() => {
    setDraft(selected?.content ?? '');
  }, [selected?.id]);

  const refresh = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: ['ideas'] });
    void queryClient.invalidateQueries({ queryKey: ['notes'] });
  };

  const run = async (key: string, action: () => Promise<string>): Promise<void> => {
    if (busy) return;
    setBusy(key);
    setActionError('');
    try {
      const message = await action();
      await refresh();
      setNotice(message);
    } catch (error) {
      setActionError(errorText(error));
    } finally {
      setBusy('');
    }
  };

  const saveContent = (idea: NoteRecord): Promise<void> =>
    run('save', async () => {
      await api.updateNote(idea.id, { content: draft.trim() });
      return '已保存。';
    });

  const setIdeaStatus = (idea: NoteRecord, next: IdeaStatus): Promise<void> =>
    run('status', async () => {
      await api.updateNote(idea.id, { ideaStatus: next });
      return `已移到「${STATUS_LABEL[next]}」。`;
    });

  const linkProject = (idea: NoteRecord, projectId: string): Promise<void> =>
    run('project', async () => {
      await api.updateNote(idea.id, { projectId: projectId || null });
      const project = (projectsQuery.data ?? []).find((item) => item.id === projectId);
      return projectId ? `已关联到项目「${project?.name ?? ''}」。` : '已取消关联，回到打磨中。';
    });

  const createProjectFromIdea = (idea: NoteRecord): Promise<void> => {
    const name = projectNameFromIdea(idea.content);
    if (!confirmAction(`用这条灵感新建论文项目「${name}」？之后可在「项目」里继续加文献。`)) {
      return Promise.resolve();
    }
    return run('create-project', async () => {
      const project = await api.createProject({
        name,
        description: idea.content.trim().slice(0, 500)
      });
      await api.updateNote(idea.id, { projectId: project.id, ideaStatus: 'adopted' });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      return `已立项：项目「${project.name}」。`;
    });
  };

  /** 把灵感“转成独立笔记”：复制正文 + 原文链接到独立笔记，灵感标为已处理并记录目标。 */
  const convertToNote = (idea: NoteRecord): Promise<void> =>
    run('convert', async () => {
      const context = idea.documentId
        ? `\n\n> 关联：[[doc:${idea.documentId}|${idea.documentTitle ?? '文献'} · 第 ${idea.page} 页]]`
        : '';
      const note = await api.createNote({
        documentId: '',
        page: 0,
        content: `${idea.content.trim()}${context}`,
        kind: 'note'
      });
      // 转成独立笔记后原灵感删除（软删），避免两处各留一份。
      await api.deleteNote(idea.id);
      void queryClient.invalidateQueries({ queryKey: ['standalone-notes'] });
      void queryClient.invalidateQueries({ queryKey: ['note-tags'] });
      return '已转为独立笔记，原灵感已删除，可在「写作台 → 独立笔记」里继续写。';
    });

  /** 转为写作稿件：保留原灵感、项目归属与来源关联，方便继续在写作台写论文。 */
  const convertToWriting = (idea: NoteRecord): Promise<void> =>
    run('writing', async () => {
      if (typeof api.createWritingFromNote !== 'function') {
        throw new Error('当前版本不支持转为写作稿件');
      }
      const created = await api.createWritingFromNote(idea.id);
      void queryClient.invalidateQueries({ queryKey: ['writings'] });
      void queryClient.invalidateQueries({ queryKey: ['project-writings'] });
      return `已生成写作稿件《${created.meta.title}》；原灵感保留，可到写作台打开。`;
    });

  const discard = (idea: NoteRecord): Promise<void> => {
    if (!confirmAction('丢弃这条灵感？之后可在提示条里撤销。')) return Promise.resolve();
    return run('discard', async () => {
      await api.deleteNote(idea.id);
      setLastDiscarded(idea.id);
      return '已丢弃。需要的话可以撤销。';
    });
  };

  const undoDiscard = async (): Promise<void> => {
    if (!lastDiscarded) return;
    try {
      await api.restoreNote(lastDiscarded);
      setLastDiscarded(null);
      await refresh();
      setNotice('已恢复。');
    } catch (error) {
      setActionError(errorText(error));
    }
  };

  const linkedProject = selected?.projectId
    ? (projectsQuery.data ?? []).find((project) => project.id === selected.projectId)
    : undefined;
  const projectMissing = Boolean(selected?.projectId && !linkedProject);
  const dirty = Boolean(selected && draft.trim() !== selected.content.trim());

  return (
    <section className="kr-idea-inbox" aria-label="灵感收件箱">
      <header className="kr-idea-inbox__head">
        <div>
          <h1>灵感</h1>
          <p>随手记下的想法先放这里；打磨成能用的论述后，关联到论文项目或直接立项为新论文。</p>
        </div>
        <button type="button" className="kr-primary" onClick={onCapture}>
          + 记一条灵感
        </button>
      </header>

      <nav className="kr-idea-inbox__tabs" aria-label="灵感状态">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            className={status === tab.key ? 'is-active' : ''}
            onClick={() => setStatus(tab.key)}
          >
            {tab.label}
            <b>{counts[tab.key]}</b>
          </button>
        ))}
      </nav>

      {notice ? (
        <div className="kr-idea-inbox__notice" role="status">
          <span>{notice}</span>
          {lastDiscarded ? (
            <button type="button" onClick={() => void undoDiscard()}>
              撤销
            </button>
          ) : null}
          <button type="button" onClick={() => setNotice('')}>
            知道了
          </button>
        </div>
      ) : null}
      {actionError ? (
        <p className="kr-idea-inbox__error" role="alert">
          {actionError}
        </p>
      ) : null}

      <div className="kr-idea-inbox__body">
        <div className="kr-idea-inbox__list-wrap">
          {ideasQuery.isPending ? (
            <p className="kr-muted">正在读取灵感…</p>
          ) : ideasQuery.isError ? (
            <div className="kr-idea-inbox__error" role="alert">
              <span>读取失败：{errorText(ideasQuery.error)}</span>
              <button type="button" onClick={() => void ideasQuery.refetch()}>
                重试
              </button>
            </div>
          ) : items.length === 0 ? (
            <p className="kr-idea-inbox__empty">{EMPTY_TEXT[status]}</p>
          ) : (
            <ul className="kr-idea-inbox__list">
              {items.map((idea) => (
                <li key={idea.id}>
                  <button
                    type="button"
                    className={selected?.id === idea.id ? 'kr-idea-inbox__card is-active' : 'kr-idea-inbox__card'}
                    onClick={() => {
                      setSelectedId(idea.id);
                      setNotice('');
                      setActionError('');
                      setLastDiscarded(null);
                    }}
                  >
                    <span className="kr-idea-inbox__card-text">{firstLine(idea.content) || '（空灵感）'}</span>
                    <span className="kr-idea-inbox__card-meta">
                      {idea.documentId
                        ? `${idea.documentTitle ?? '文献'} · 第 ${idea.page} 页`
                        : '独立灵感'}
                      {idea.projectName ? ` · ${idea.projectName}` : ''}
                      {' · '}
                      {formatDay(idea.created)}
                    </span>
                    {idea.origin === 'ai' ? (
                      <span className="kr-ai-badge" title="这条灵感由 AI 生成，请核实后使用">
                        AI 生成
                      </span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="kr-idea-inbox__detail">
          {selected ? (
            <>
              <header className="kr-idea-inbox__detail-head">
                <span className="kr-idea-status" data-status={selected.ideaStatus ?? 'inbox'}>
                  {STATUS_LABEL[selected.ideaStatus ?? 'inbox']}
                </span>
                {selected.documentId ? (
                  <button
                    type="button"
                    className="kr-link-button"
                    title="打开原文这一页"
                    onClick={() => onOpenDocument(selected.documentId, selected.page)}
                  >
                    《{selected.documentTitle ?? '文献'}》第 {selected.page} 页
                  </button>
                ) : (
                  <span className="kr-muted">独立灵感</span>
                )}
                <span className="kr-muted">{formatDay(selected.created)}</span>
                {selected.origin === 'ai' ? (
                  <span className="kr-ai-badge">
                    AI 生成{selected.agentName ? ` · ${selected.agentName}` : ''}
                  </span>
                ) : null}
              </header>

              <MarkdownEditor
                value={draft}
                onChange={setDraft}
                documents={documents}
                loadAnnotations={loadAnnotations}
                loadNotes={loadNotes}
                standaloneNotes={standaloneNotes}
                uploadImage={uploadImage}
                onOpenInternal={onOpenInternal}
                onOpenAsset={onOpenAsset}
                modebarInline
                rows={10}
                placeholder="继续打磨这条想法：写清楚问题、假设、可用材料；可插入 [[文献/笔记/批注]] 引用。"
                ariaLabel="灵感正文"
              />

              <div className="kr-idea-inbox__editor-bar">
                <label className="kr-idea-inbox__project">
                  <span>关联项目</span>
                  <select
                    value={selected.projectId ?? ''}
                    disabled={Boolean(busy)}
                    onChange={(event) => void linkProject(selected, event.target.value)}
                  >
                    <option value="">未关联</option>
                    {(projectsQuery.data ?? []).map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.name}
                      </option>
                    ))}
                    {projectMissing && selected.projectId ? (
                      <option value={selected.projectId}>（原项目已删除）</option>
                    ) : null}
                  </select>
                </label>
                <span className="kr-idea-inbox__editor-state">
                  {linkedProject ? `归属于「${linkedProject.name}」` : '未关联项目'}
                  {dirty ? ' · 有未保存修改' : ''}
                </span>
                <span className="kr-spacer" />
                {selected.ideaConverted?.kind === 'note' && onOpenNote ? (
                  <button
                    type="button"
                    className="kr-link-button"
                    onClick={() => onOpenNote(selected.ideaConverted!.id)}
                  >
                    打开已转出的笔记 ›
                  </button>
                ) : null}
                <button
                  type="button"
                  className="kr-secondary"
                  disabled={Boolean(busy)}
                  onClick={() => void createProjectFromIdea(selected)}
                >
                  立项为新论文
                </button>
                {dirty ? (
                  <button
                    type="button"
                    className="kr-primary"
                    disabled={Boolean(busy)}
                    onClick={() => void saveContent(selected)}
                  >
                    {busy === 'save' ? '保存中…' : '保存修改'}
                  </button>
                ) : (
                  <span className="kr-idea-inbox__saved-state">已保存</span>
                )}
              </div>

              {projectMissing ? (
                <p className="kr-idea-inbox__hint">
                  关联的项目已被删除：这条灵感已回到收件箱，可重新关联或继续打磨。
                </p>
              ) : null}

              <footer className="kr-idea-inbox__actions">
                <div className="kr-idea-inbox__actions-main">
                  {selected.ideaStatus !== 'developing' ? (
                    <button type="button" disabled={Boolean(busy)} onClick={() => void setIdeaStatus(selected, 'developing')}>
                      标记打磨中
                    </button>
                  ) : null}
                  {selected.ideaStatus !== 'inbox' ? (
                    <button type="button" disabled={Boolean(busy)} onClick={() => void setIdeaStatus(selected, 'inbox')}>
                      移回收件箱
                    </button>
                  ) : null}
                  {selected.ideaStatus !== 'shelved' ? (
                    <button type="button" disabled={Boolean(busy)} onClick={() => void setIdeaStatus(selected, 'shelved')}>
                      搁置
                    </button>
                  ) : null}
                </div>
                <div className="kr-idea-inbox__actions-more">
                  <button type="button" disabled={Boolean(busy)} onClick={() => void convertToNote(selected)}>
                    转为独立笔记
                  </button>
                  <button type="button" disabled={Boolean(busy)} onClick={() => void convertToWriting(selected)}>
                    转为写作稿件
                  </button>
                  <button type="button" className="is-danger" disabled={Boolean(busy)} onClick={() => void discard(selected)}>
                    丢弃
                  </button>
                </div>
              </footer>
            </>
          ) : (
            <p className="kr-idea-inbox__empty">选一条灵感查看与处理。</p>
          )}
        </div>
      </div>
    </section>
  );
}
