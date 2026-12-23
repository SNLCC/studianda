import { useState, type FormEvent } from 'react';
import type React from 'react';
import type {
  AnnotationRecord,
  BacklinkRecord,
  ContentOrigin,
  DocumentSummary,
  MarkdownInternalTarget,
  NoteRecord
} from '@studianda/shared';
import { Backlinks, type BacklinkTarget } from './Backlinks.js';
import { MarkdownContent } from './MarkdownContent.js';
import { MarkdownEditor, type MarkdownImageUpload } from './MarkdownEditor.js';
import { confirmPurgeNote } from './note-purge.js';
import type { ConfirmAction } from './dialog-utils.js';
import { IdentityBadge, IdentityFilterControl } from './IdentityBadge.js';
import { filterByIdentity, identityEmptyText, type IdentityFilter } from './identity.js';

export interface NotesPanelProps {
  notes: NoteRecord[];
  currentPage: number;
  onCreate(page: number, content: string, origin?: ContentOrigin): void;
  onUpdate(id: string, input: { page: number; content: string; origin?: ContentOrigin }): void;
  /** 软删除：移入回收站（可恢复）。 */
  onDelete(id: string): void;
  /** 从回收站恢复。 */
  onRestore(id: string): void;
  /** 彻底删除（不可恢复，同时回收只被它引用的图片资源）。 */
  onPurge(id: string): void;
  /** 把这条笔记带入阅读伙伴提问（由上层注入）。 */
  onAsk?(note: NoteRecord): void;
  /** 确认框实现（宿主注入；默认浏览器原生 confirm）。 */
  confirmAction?: ConfirmAction;
  /** 回收站里的笔记（按需加载）。 */
  trashNotes?: NoteRecord[];
  trashLoading?: boolean;
  /** 切换回收站视图：上层据此按需请求 trash 列表。 */
  onTrashChange?(showTrash: boolean): void;
  /** 初始是否显示回收站（默认 false，主要便于测试/恢复视图状态）。 */
  defaultShowTrash?: boolean;
  creating?: boolean;
  updating?: boolean;
  /** 内部引用弹窗的文献列表；不传则编辑器不可插入内部引用。 */
  documents?: DocumentSummary[];
  /** 内部引用弹窗选择批注时使用。 */
  loadAnnotations?(documentId: string): Promise<AnnotationRecord[]>;
  /** 内部引用弹窗选择笔记时使用。 */
  loadNotes?(documentId: string): Promise<NoteRecord[]>;
  /** 独立笔记列表：note 引用 tab 里可直接引用它们。 */
  standaloneNotes?: NoteRecord[];
  /** 点击笔记内容里的 [[内部引用]]：由上层负责打开文献/批注/笔记。 */
  onOpenInternal?(target: MarkdownInternalTarget): void;
  /** 点击 studianda-asset: 附件链接时回调（app 用 adapter.openNoteAsset）。 */
  onOpenAsset?(url: string): void | Promise<void>;
  /** 图片上传器：有则把图片存成 studianda-asset 资源；失败只报错、不回退内联。 */
  uploadImage?: MarkdownImageUpload;
  /** 反向链接懒加载；不传则笔记卡片不显示「被引用」。 */
  loadBacklinks?(target: BacklinkTarget): Promise<BacklinkRecord[]>;
  /** 点击反向链接：打开来源文献并跳到来源页。 */
  onOpenBacklink?(backlink: BacklinkRecord): void;
}

export function NotesPanel({
  notes,
  currentPage,
  onCreate,
  onUpdate,
  onDelete,
  onRestore,
  onPurge,
  onAsk,
  confirmAction,
  trashNotes = [],
  trashLoading = false,
  onTrashChange,
  defaultShowTrash = false,
  creating = false,
  updating = false,
  documents = [],
  loadAnnotations,
  loadNotes,
  standaloneNotes,
  onOpenInternal,
  onOpenAsset,
  uploadImage,
  loadBacklinks,
  onOpenBacklink
}: NotesPanelProps): React.JSX.Element {
  const [content, setContent] = useState('');
  const [wholeDocument, setWholeDocument] = useState(false);
  /** 手动补标：内容来自 AI（例如从回答里复制粘贴）时勾选，创建后按 AI 生成标识。 */
  const [aiContent, setAiContent] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editPage, setEditPage] = useState('0');
  const [editOrigin, setEditOrigin] = useState<ContentOrigin>('user');
  /** 已标记为 AI 的条目不能取消标识（避免一键去标识）。 */
  const [editOriginLocked, setEditOriginLocked] = useState(false);
  const [showTrash, setShowTrash] = useState(defaultShowTrash);
  /** 来源筛选（全部 / 我的 / Agent）：只影响列表展示，不影响创建、编辑、回收站操作与数据。 */
  const [identityFilter, setIdentityFilter] = useState<IdentityFilter>('all');

  const visibleNotes = filterByIdentity(notes, identityFilter);
  const visibleTrashNotes = filterByIdentity(trashNotes, identityFilter);

  const toggleTrash = (next: boolean): void => {
    setShowTrash(next);
    onTrashChange?.(next);
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const value = content.trim();
    if (!value) return;
    onCreate(wholeDocument ? 0 : currentPage, value, aiContent ? 'ai' : undefined);
    setContent('');
    setWholeDocument(false);
    setAiContent(false);
  };

  /** 彻底删除仅用于回收站：确认后由 app 调 api.purgeNote 并回收孤立图片。 */
  const purge = (id: string): void => {
    if (confirmPurgeNote(confirmAction)) {
      onPurge(id);
    }
  };

  const startEdit = (note: NoteRecord): void => {
    setEditingId(note.id);
    setEditContent(note.content);
    setEditPage(String(note.page));
    setEditOrigin(note.origin === 'ai' ? 'ai' : 'user');
    setEditOriginLocked(note.origin === 'ai');
  };

  const saveEdit = (note: NoteRecord): void => {
    const page = Number(editPage);
    if (!Number.isInteger(page) || page < 0) return;
    onUpdate(note.id, { page, content: editContent, origin: editOrigin });
    setEditingId(null);
  };

  return (
    <aside className="kr-annotations">
      <div className="kr-annotations__head">
        <h3>{showTrash ? '笔记回收站' : '笔记'}</h3>
        <button
          type="button"
          onClick={() => toggleTrash(!showTrash)}
          aria-pressed={showTrash}
          title="查看已移入回收站的笔记"
        >
          {showTrash ? '返回笔记' : '回收站'}
        </button>
      </div>
      <details className="kr-reader-hint">
        <summary>说明与回收站规则</summary>
        <p className="kr-muted">笔记可以关联当前页，也可以写成整篇文献的笔记；支持 Markdown 与内部引用。</p>
        <p className="kr-muted">
          删除的笔记/批注会进入回收站，可恢复或彻底删除；只有彻底删除才会清理仅被它引用的图片。
        </p>
      </details>
      <IdentityFilterControl
        value={identityFilter}
        onChange={setIdentityFilter}
        label="按来源筛选笔记"
      />
      {!showTrash ? (
      <form onSubmit={submit} className="kr-notes__form">
        <MarkdownEditor
          value={content}
          onChange={setContent}
          documents={documents}
          loadAnnotations={loadAnnotations}
          loadNotes={loadNotes}
          standaloneNotes={standaloneNotes}
          onOpenAsset={onOpenAsset}
          uploadImage={uploadImage}
          rows={3}
          compact
          onAiGeneratedPaste={() => setAiContent(true)}
          placeholder="写一条笔记…（支持 Markdown，可用工具栏插入内部引用）"
          ariaLabel="新笔记内容"
        />
        <label className="kr-notes__whole" title="内容来自 AI（如从回答复制粘贴）时勾选；保存后按 AI 生成标识并写入导出">
          <input
            type="checkbox"
            checked={aiContent}
            onChange={(event) => setAiContent(event.target.checked)}
          />
          含 AI 生成内容
        </label>
        <label className="kr-notes__whole">
          <input
            type="checkbox"
            checked={wholeDocument}
            onChange={(event) => setWholeDocument(event.target.checked)}
          />
          整篇文献笔记
        </label>
        <button type="submit" disabled={creating || !content.trim()}>
          添加笔记
        </button>
      </form>
      ) : null}

      {showTrash ? (
        <div className="kr-notes__trash">
          {trashLoading ? (
            <p className="kr-muted">正在读取笔记回收站…</p>
          ) : trashNotes.length === 0 ? (
            <p className="kr-muted">回收站为空。</p>
          ) : visibleTrashNotes.length === 0 ? (
            <p className="kr-muted">回收站里没有符合当前来源筛选的笔记。</p>
          ) : (
            <ul>
              {visibleTrashNotes.map((note) => (
                <li
                  key={note.id}
                  className="kr-note kr-note--trash"
                  data-ai-message={note.origin === 'ai' ? 'true' : undefined}
                >
                  <div className="kr-note__head">
                    <span>{note.page === 0 ? '整篇文献' : `第 ${note.page} 页`}</span>
                    {note.kind === 'idea' ? (
                      <span className="kr-idea-badge" title="来自灵感收件箱">灵感</span>
                    ) : null}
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
                    <span className="kr-muted">
                      {new Date(note.created).toLocaleDateString()}
                    </span>
                  </div>
                  {note.quote ? <blockquote>{note.quote}</blockquote> : null}
                  {note.content.trim() ? (
                    <MarkdownContent
                      className="kr-note__body"
                      source={note.content}
                      onOpenAsset={onOpenAsset}
                      aiImageFiles={note.aiImageFiles}
                    />
                  ) : (
                    <p className="kr-muted">（空笔记）</p>
                  )}
                  <div className="kr-notes__actions">
                    <button type="button" onClick={() => onRestore(note.id)}>
                      恢复
                    </button>
                    <button
                      type="button"
                      onClick={() => purge(note.id)}
                      title="彻底删除这条笔记（不可恢复，并回收只被它引用的图片资源）"
                    >
                      彻底删除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : notes.length === 0 ? (
        <p className="kr-muted">还没有笔记。</p>
      ) : visibleNotes.length === 0 ? (
        <p className="kr-muted">{identityEmptyText(identityFilter, '笔记')}</p>
      ) : (
        <ul>
          {visibleNotes.map((note) => (
            <li
              key={note.id}
              className="kr-note"
              data-ai-message={note.origin === 'ai' ? 'true' : undefined}
            >
              {editingId === note.id ? (
                <>
                  <MarkdownEditor
                    value={editContent}
                    onChange={setEditContent}
                    documents={documents}
                    loadAnnotations={loadAnnotations}
                    loadNotes={loadNotes}
                    standaloneNotes={standaloneNotes}
                    onOpenAsset={onOpenAsset}
                    aiImageFiles={note.aiImageFiles}
                    uploadImage={uploadImage}
                    rows={3}
                    compact
                    autoFocus
                    onAiGeneratedPaste={() => setEditOrigin('ai')}
                    placeholder="编辑笔记…"
                    ariaLabel="编辑笔记内容"
                  />
                  <label
                    className="kr-notes__whole"
                    title={
                      editOriginLocked
                        ? '本条已标记为 AI 生成，标识不可取消；如内容已完全重写，请新建一条普通笔记'
                        : '内容含 AI 生成部分时勾选；保存后显示 AI 生成标识并写入导出，且不可取消'
                    }
                  >
                    <input
                      type="checkbox"
                      checked={editOrigin === 'ai'}
                      disabled={editOriginLocked}
                      onChange={(event) => setEditOrigin(event.target.checked ? 'ai' : 'user')}
                    />
                    {editOriginLocked ? '含 AI 生成内容（不可取消）' : '含 AI 生成内容'}
                  </label>
                  <label className="kr-notes__page">
                    页码
                    <input
                      type="number"
                      min={0}
                      value={editPage}
                      onChange={(event) => setEditPage(event.target.value)}
                    />
                  </label>
                  <div className="kr-notes__actions">
                    <button type="button" disabled={updating} onClick={() => saveEdit(note)}>
                      保存
                    </button>
                    <button type="button" onClick={() => setEditingId(null)}>
                      取消
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="kr-note__head">
                    <span>{note.page === 0 ? '整篇文献' : `第 ${note.page} 页`}</span>
                    {note.kind === 'idea' ? (
                      <span className="kr-idea-badge" title="来自灵感收件箱">灵感</span>
                    ) : null}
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
                    <span className="kr-muted">
                      {new Date(note.created).toLocaleDateString()}
                    </span>
                  </div>
                  {note.quote ? <blockquote>{note.quote}</blockquote> : null}
                  {note.content.trim() ? (
                    <MarkdownContent
                      className="kr-note__body"
                      source={note.content}
                      onOpenInternal={onOpenInternal}
                      onOpenAsset={onOpenAsset}
                      aiImageFiles={note.aiImageFiles}
                    />
                  ) : (
                    <p className="kr-muted">（空笔记）</p>
                  )}
                  {loadBacklinks ? (
                    <Backlinks
                      target={{ kind: 'note', documentId: note.documentId, id: note.id }}
                      loadBacklinks={loadBacklinks}
                      onOpenBacklink={onOpenBacklink}
                    />
                  ) : null}
                  <div className="kr-notes__actions">
                    {onAsk ? (
                      <button
                        type="button"
                        title="把这条笔记作为引用材料，在阅读伙伴中提问"
                        onClick={() => onAsk(note)}
                      >
                        提问
                      </button>
                    ) : null}
                    <button type="button" onClick={() => startEdit(note)}>
                      编辑
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(note.id)}
                      title="移入回收站（可恢复）"
                    >
                      移入回收站
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
