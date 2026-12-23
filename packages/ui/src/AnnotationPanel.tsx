import { useState, type FormEvent } from 'react';
import type React from 'react';
import type {
  AnnotationLinkKind,
  AnnotationLinkRecord,
  AnnotationRecord,
  AnnotationSegment,
  BacklinkRecord,
  ContentOrigin,
  DocumentSummary,
  MarkdownInternalTarget,
  NoteRecord
} from '@studianda/shared';
import {
  ANNOTATION_LINK_KIND_LABELS,
  annotationPages,
  annotationSegmentsOf,
  writeAnnotationSegments
} from '@studianda/shared';
import { Backlinks, type BacklinkTarget } from './Backlinks.js';
import { confirmPurgeAnnotation } from './note-purge.js';
import { resolveConfirm, type ConfirmAction } from './dialog-utils.js';
import { MarkdownContent } from './MarkdownContent.js';
import { MarkdownEditor, type MarkdownImageUpload } from './MarkdownEditor.js';
import { IdentityBadge, IdentityFilterControl } from './IdentityBadge.js';
import { filterByIdentity, identityEmptyText, type IdentityFilter } from './identity.js';

function ActionIcon({
  name
}: {
  name:
    | 'edit'
    | 'ask'
    | 'locate'
    | 'delete'
    | 'save'
    | 'cancel'
    | 'append'
    | 'merge'
    | 'split'
    | 'undo'
    | 'link'
    | 'unlink'
    | 'compare';
}): React.JSX.Element {
  const paths = {
    edit: <path d="M4 16.5V20h3.5L18 9.5 14.5 6 4 16.5ZM13.5 7l3.5 3.5" />,
    save: <path d="m4 12 5 5L20 6" />,
    cancel: <path d="M6 6l12 12M18 6 6 18" />,
    ask: (
      <>
        <path d="M4 5h16v11H9l-4 3v-3H4V5Z" />
        <path d="M8 9h8M8 12h5" />
      </>
    ),
    locate: (
      <>
        <circle cx="12" cy="12" r="5" />
        <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
      </>
    ),
    delete: (
      <>
        <path d="M5 7h14M9 7V5h6v2M7 7l1 13h8l1-13" />
        <path d="M10 10v6M14 10v6" />
      </>
    ),
    // 追加一段：加号；合并：两条线汇到一点；拆分：从一点分成两条；撤销：回转箭头。
    append: <path d="M12 5v14M5 12h14" />,
    merge: <path d="M4 6h6l4 6h6M4 18h6l4-6" />,
    split: <path d="M12 12V5M12 12l-6 7M12 12l6 7" />,
    undo: <path d="M9 7H5v4M5 11a7 7 0 1 0 2-5" />,
    // 关联：链环；解除：链环断开；对照：两栏并排。
    link: (
      <>
        <path d="M9 15l6-6" />
        <path d="M10.5 6.5 13 4a4 4 0 0 1 6 6l-2.5 2.5" />
        <path d="M13.5 17.5 11 20a4 4 0 0 1-6-6l2.5-2.5" />
      </>
    ),
    unlink: (
      <>
        <path d="M9 15l2-2M13 11l2-2" />
        <path d="M10.5 6.5 13 4a4 4 0 0 1 6 6l-2 2" />
        <path d="M13.5 17.5 11 20a4 4 0 0 1-6-6l2-2" />
      </>
    ),
    compare: (
      <>
        <path d="M4 4h7v16H4zM13 4h7v16h-7z" />
        <path d="M7 8h1M16 8h1" />
      </>
    )
  } as const;
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}


export interface AnnotationPanelProps {
  annotations: AnnotationRecord[];
  onCreate(content: string, origin?: ContentOrigin): void;
  onUpdate(
    id: string,
    input: {
      content: string;
      quote?: string;
      color: string;
      style: string;
      origin?: ContentOrigin;
      /** 多段批注逐段校对后的段数据（JSON）；传了就按段写回。 */
      segments?: string;
    }
  ): void;
  onLocate(annotation: AnnotationRecord): void;
  /** 软删除：移入回收站（可恢复）。 */
  onDelete(id: string): void;
  /** 从回收站恢复批注。 */
  onRestore(id: string): void;
  /** 彻底删除批注（不可恢复，同时回收只被它引用的图片资源）。 */
  onPurge(id: string): void;
  /** 进入「追加」模式：下一次在阅读区选中的文字或框选的区域并入这条批注（可跨页继续追加）。 */
  onAppendTo?(annotation: AnnotationRecord): void;
  /** 对框选批注重新做区域 OCR（写回 quote）；返回后可刷新列表。 */
  onRecognizeRegion?(annotation: AnnotationRecord): Promise<void>;
  /** 把 source 批注并入 target 批注（区间合并，源批注进回收站，可撤销）。 */
  onMerge?(targetId: string, sourceId: string): void;
  /** 把这条批注带入阅读伙伴提问（由上层注入）。 */
  onAsk?(annotation: AnnotationRecord): void;
  /** 把一条多段批注拆成多条独立批注（正文复制到每条，便于分别编辑）。 */
  onSplit?(annotation: AnnotationRecord): void;
  /** 撤销一次合并（回收站里被并入的源批注可撤销）。 */
  onUndoMerge?(mergeId: string): void;
  /** 合并请求进行中：禁用合并按钮。 */
  merging?: boolean;
  /** 拆分请求进行中：禁用拆分按钮。 */
  splitting?: boolean;
  /** 当前处于追加模式的目标批注 id（面板条目上标出「追加中」）。 */
  appendTargetId?: string | null;
  /** 这篇文献里的全部批注关系（两端都未删除）；面板按条目过滤展示。 */
  annotationLinks?: AnnotationLinkRecord[];
  /** 全文献批注：页范围内也能解析关联到其他页的批注；默认用 annotations。 */
  allAnnotations?: AnnotationRecord[];
  /** 建立两条批注之间的关系。 */
  onCreateLink?(input: {
    fromId: string;
    toId: string;
    kind: AnnotationLinkKind;
    note?: string;
  }): void;
  /** 解除一条批注关系。 */
  onDeleteLink?(id: string): void;
  /** 并排对照两条批注（由上层弹对照窗）。 */
  onCompare?(left: AnnotationRecord, right: AnnotationRecord): void;
  /** 建立关联请求进行中。 */
  linking?: boolean;
  /** 解除关联请求进行中。 */
  unlinking?: boolean;
  /** 确认框实现（宿主注入；默认浏览器原生 confirm）。 */
  confirmAction?: ConfirmAction;
  /** 回收站里的批注（按需加载）。 */
  trashAnnotations?: AnnotationRecord[];
  trashLoading?: boolean;
  /** 切换回收站视图：上层据此按需请求 trash 列表。 */
  onTrashChange?(showTrash: boolean): void;
  /** 初始是否显示回收站（默认 false，主要便于测试/恢复视图状态）。 */
  defaultShowTrash?: boolean;
  scope?: 'page' | 'document';
  onScopeChange?(scope: 'page' | 'document'): void;
  creating?: boolean;
  updating?: boolean;
  /**
   * 当前文献来自 Zotero（storageKind 为 zotero / zotero_cache）时传 true，
   * 面板顶部显示「从 Zotero 导入批注与笔记」入口；默认不显示。
   */
  zoteroAvailable?: boolean;
  /** 预览/导入流程进行中：按钮禁用并显示进行中文案。 */
  zoteroImporting?: boolean;
  /** 导入结果说明（含批注/笔记数量、已存在/跳过）；null 不显示。 */
  zoteroNotice?: string | null;
  /** 预览/导入失败说明；显示在面板内，不使用 alert。 */
  zoteroError?: string | null;
  /** 点击「从 Zotero 导入批注与笔记」：由调用方完成预览→确认→导入。 */
  onImportZotero?(): void;
  /** 关闭导入结果提示。 */
  onDismissZoteroNotice?(): void;
  /** 内部引用弹窗的文献列表；不传则编辑器不可插入内部引用。 */
  documents?: DocumentSummary[];
  /** 内部引用弹窗选择批注时使用。 */
  loadAnnotations?(documentId: string): Promise<AnnotationRecord[]>;
  /** 内部引用弹窗选择笔记时使用。 */
  loadNotes?(documentId: string): Promise<NoteRecord[]>;
  /** 独立笔记列表：note 引用 tab 里可直接引用它们。 */
  standaloneNotes?: NoteRecord[];
  /** 点击批注内容里的 [[内部引用]]：由上层负责打开文献/批注/笔记。 */
  onOpenInternal?(target: MarkdownInternalTarget): void;
  /** 点击 studianda-asset: 附件链接时回调（app 用 adapter.openNoteAsset）。 */
  onOpenAsset?(url: string): void | Promise<void>;
  /** 图片上传器：有则把图片存成 studianda-asset 资源，失败回退内联 data URL。 */
  uploadImage?: MarkdownImageUpload;
  /** 反向链接懒加载；不传则批注卡片不显示「被引用」。 */
  loadBacklinks?(target: BacklinkTarget): Promise<BacklinkRecord[]>;
  /** 点击反向链接：打开来源文献并跳到来源页。 */
  onOpenBacklink?(backlink: BacklinkRecord): void;
}

const COLORS: Record<string, string> = {
  yellow: '#ebc743',
  green: '#74ba6a',
  blue: '#66aadb',
  pink: '#e58cac',
  purple: '#b083d2',
  orange: '#efaa57'
};

const COLOR_NAMES: Record<string, string> = {
  yellow: '黄色',
  green: '绿色',
  blue: '蓝色',
  pink: '粉色',
  purple: '紫色',
  orange: '橙色'
};

const STYLES: Record<string, string> = {
  highlight: '高亮',
  underline: '下划线',
  margin: '段落侧线',
  region: '区域框选',
  page: '整页批注'
};

/** 合并目标下拉里的可读标签：页码 + 类型 + 摘引/正文预览。 */
function annotationOptionLabel(annotation: AnnotationRecord): string {
  const pages = annotationPages(annotation);
  const kind = STYLES[annotation.style] ?? '批注';
  const preview =
    annotationSegmentsOf(annotation)
      .map((segment) => segment.quote.trim())
      .filter((quote) => quote.length > 0)
      .join('……') || annotation.content.trim();
  return `第 ${pages.join('、')} 页 · ${kind} · ${preview.slice(0, 18) || '（空批注）'}`;
}

export function AnnotationPanel({
  annotations,
  onCreate,
  onUpdate,
  onLocate,
  onDelete,
  onAsk,
  onRecognizeRegion,
  onRestore,
  onPurge,
  confirmAction,
  trashAnnotations = [],
  trashLoading = false,
  onTrashChange,
  defaultShowTrash = false,
  scope = 'page',
  onScopeChange,
  creating = false,
  updating = false,
  zoteroAvailable = false,
  zoteroImporting = false,
  zoteroNotice = null,
  zoteroError = null,
  onImportZotero,
  onDismissZoteroNotice,
  documents = [],
  loadAnnotations,
  loadNotes,
  standaloneNotes,
  onOpenInternal,
  onOpenAsset,
  uploadImage,
  loadBacklinks,
  onOpenBacklink,
  onAppendTo,
  onMerge,
  onSplit,
  onUndoMerge,
  merging = false,
  splitting = false,
  appendTargetId = null,
  annotationLinks = [],
  allAnnotations,
  onCreateLink,
  onDeleteLink,
  onCompare,
  linking = false,
  unlinking = false
}: AnnotationPanelProps): React.JSX.Element {
  const [content, setContent] = useState('');
  /** 卡片级「重新识别区域文字」的进行状态与结果提示。 */
  const [ocrPendingId, setOcrPendingId] = useState<string | null>(null);
  const [ocrNotice, setOcrNotice] = useState<Record<string, string>>({});
  /** 手动补标：内容来自 AI（如从回答复制粘贴）时勾选，创建后按 AI 生成标识。 */
  const [aiContent, setAiContent] = useState(false);
  const [showTrash, setShowTrash] = useState(defaultShowTrash);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editQuote, setEditQuote] = useState('');
  /** 多段批注逐段校对的原文（每段一个 quote，直接改 segments[i].quote，不用拆分）。 */
  const [editSegments, setEditSegments] = useState<AnnotationSegment[]>([]);
  const [editColor, setEditColor] = useState('yellow');
  const [editStyle, setEditStyle] = useState('highlight');
  const [editOrigin, setEditOrigin] = useState<ContentOrigin>('user');
  /** 已标记为 AI 的条目不能取消标识（避免一键去标识）。 */
  const [editOriginLocked, setEditOriginLocked] = useState(false);
  /** 内联「并入另一条批注」：正在合并的源批注与选中的目标批注。 */
  const [mergeSourceId, setMergeSourceId] = useState<string | null>(null);
  const [mergeTargetId, setMergeTargetId] = useState('');
  /** 内联「关联到另一条批注」：正在建立关联的源批注与选择。 */
  const [linkSourceId, setLinkSourceId] = useState<string | null>(null);
  const [linkTargetId, setLinkTargetId] = useState('');
  const [linkKind, setLinkKind] = useState<AnnotationLinkKind>('related');
  const [linkNote, setLinkNote] = useState('');
  /** 来源筛选（全部 / 我的 / Agent）：只影响列表展示，不影响合并/关联候选与数据操作。 */
  const [identityFilter, setIdentityFilter] = useState<IdentityFilter>('all');
  /** 全文献批注索引：页范围内关联到其他页的批注也能显示页码与摘引。 */
  const annotationsById = new Map(
    (allAnnotations ?? annotations).map((annotation) => [annotation.id, annotation])
  );
  /** 只用于渲染当前可见条目；关联/合并候选、索引、计数仍用完整 annotations / allAnnotations。 */
  const visibleAnnotations = filterByIdentity(annotations, identityFilter);
  const visibleTrashAnnotations = filterByIdentity(trashAnnotations, identityFilter);

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const value = content.trim();
    if (!value) return;
    onCreate(value, aiContent ? 'ai' : undefined);
    setContent('');
    setAiContent(false);
  };

  const startEdit = (annotation: AnnotationRecord): void => {
    setEditingId(annotation.id);
    setEditContent(annotation.content);
    setEditQuote(annotation.quote ?? '');
    setEditSegments(annotationSegmentsOf(annotation));
    setEditColor(annotation.color || 'yellow');
    const hasRects = annotationSegmentsOf(annotation).some(
      (segment) => segment.rects.length > 0
    );
    setEditStyle(hasRects ? annotation.style || 'highlight' : 'page');
    setEditOrigin(annotation.origin === 'ai' ? 'ai' : 'user');
    setEditOriginLocked(annotation.origin === 'ai');
  };

  const saveEdit = (annotation: AnnotationRecord): void => {
    // 多段批注：逐段校对后的 quote 直接写回 segments（服务端同步派生 page/rects/quote），
    // 不再把「第一段……第二段」的合并展示串写回每一段；单段批注仍走旧的 quote 通道。
    const multiSegment = editSegments.length > 1;
    const hasRects = editSegments.some((segment) => segment.rects.length > 0);
    onUpdate(annotation.id, {
      content: editContent,
      ...(multiSegment
        ? { segments: writeAnnotationSegments(editSegments) }
        : { quote: editQuote }),
      color: editColor,
      style: hasRects ? editStyle : 'page',
      origin: editOrigin
    });
    setEditingId(null);
  };

  /** 拆成多条独立批注：会复制正文，确认后执行；只有多段批注才显示入口。 */
  const split = (annotation: AnnotationRecord): void => {
    const segments = annotationSegmentsOf(annotation);
    if (segments.length <= 1) return;
    const confirm = resolveConfirm(confirmAction);
    if (
      !confirm(
        `拆成 ${segments.length} 条独立批注？每条都会保留原正文，便于分别编辑；拆分不会自动合并回来。`
      )
    ) {
      return;
    }
    onSplit?.(annotation);
  };

  /** 批注彻底删除仅用于回收站：确认后由 app 调 api.purgeAnnotation 并回收孤立图片。 */
  const purge = (annotation: AnnotationRecord): void => {
    if (confirmPurgeAnnotation(confirmAction)) onPurge(annotation.id);
  };

  const toggleTrash = (next: boolean): void => {
    setShowTrash(next);
    onTrashChange?.(next);
  };

  return (
    <aside className="kr-annotations">
      <div className="kr-annotations__head">
        <h3>{showTrash ? '批注回收站' : scope === 'document' ? '全部批注' : '本页批注'}</h3>
        <button
          type="button"
          onClick={() => toggleTrash(!showTrash)}
          aria-pressed={showTrash}
          title="查看已移入回收站的批注"
        >
          {showTrash ? '返回批注' : '回收站'}
        </button>
      </div>
      <details className="kr-reader-hint">
        <summary>说明与回收站规则</summary>
        <p className="kr-muted">
          删除的笔记/批注会进入回收站，可恢复或彻底删除；只有彻底删除才会清理仅被它引用的图片。
        </p>
        {!showTrash ? (
          <p className="kr-muted">
            在页面上选中文字可高亮、下划线或加段落侧线；也可以写一条本页批注。
          </p>
        ) : null}
      </details>
      {!showTrash && zoteroAvailable ? (
        <div>
          <button
            type="button"
            onClick={() => onImportZotero?.()}
            disabled={zoteroImporting || !onImportZotero}
          >
            {zoteroImporting ? '正在从 Zotero 读取…' : '从 Zotero 导入批注与笔记'}
          </button>
          {zoteroNotice ? (
            <p className="kr-settings__message" role="status">
              {zoteroNotice}
              {onDismissZoteroNotice ? (
                <button type="button" className="kr-link-button" onClick={onDismissZoteroNotice}>
                  知道了
                </button>
              ) : null}
            </p>
          ) : null}
          {zoteroError ? (
            <p className="kr-page-error" role="alert">
              {zoteroError}
            </p>
          ) : null}
        </div>
      ) : null}
      {!showTrash && onScopeChange ? (
        <div className="kr-annotation-scope" role="group" aria-label="批注范围">
          <button
            type="button"
            className={scope === 'page' ? 'is-active' : ''}
            onClick={() => onScopeChange('page')}
          >本页</button>
          <button
            type="button"
            className={scope === 'document' ? 'is-active' : ''}
            onClick={() => onScopeChange('document')}
          >全部</button>
        </div>
      ) : null}
      <IdentityFilterControl
        value={identityFilter}
        onChange={setIdentityFilter}
        label="按来源筛选批注"
      />
      {!showTrash ? (
        <>
          <form onSubmit={submit} className="kr-annotations__form">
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
          placeholder="写一条与本页相关的批注…（支持 Markdown 与内部引用）"
          ariaLabel="新批注内容"
        />
        <label className="kr-notes__whole" title="内容来自 AI（如从回答复制粘贴）时勾选；保存后按 AI 生成标识并写入导出">
          <input
            type="checkbox"
            checked={aiContent}
            onChange={(event) => setAiContent(event.target.checked)}
          />
          含 AI 生成内容
        </label>
        <button type="submit" disabled={creating || !content.trim()}>
          添加批注
        </button>
      </form>
        </>
      ) : null}
      {showTrash ? (
        <div className="kr-annotations__trash">
          {trashLoading ? (
            <p className="kr-muted">正在读取批注回收站…</p>
          ) : trashAnnotations.length === 0 ? (
            <p className="kr-muted">回收站为空。</p>
          ) : visibleTrashAnnotations.length === 0 ? (
            <p className="kr-muted">回收站里没有符合当前来源筛选的批注。</p>
          ) : (
            <ul>
              {visibleTrashAnnotations.map((annotation) => (
                <li
                  key={annotation.id}
                  className="kr-annotation kr-annotation--trash"
                  data-ai-message={annotation.origin === 'ai' ? 'true' : undefined}
                >
                  <div className="kr-note__head">
                    <span>{annotation.page ? `第 ${annotation.page} 页` : '—'}</span>
                    {annotation.origin === 'ai' ? (
                      <span className="kr-ai-badge" title="本条批注由 AI 生成，请核实后使用">AI 生成</span>
                    ) : null}
                    <IdentityBadge origin={annotation.origin} agentName={annotation.agentName} compact />
                    {annotation.aiImageSources && annotation.aiImageSources.length > 0 ? (
                      <span
                        className="kr-ai-badge kr-ai-badge--image"
                        title={`这条批注里的图片带有 AI 生成/合成标识（来源：${annotation.aiImageSources.join('、')}）`}
                      >
                        含 AI 图片
                      </span>
                    ) : null}
                    <span className="kr-muted">
                      {new Date(annotation.created).toLocaleDateString()}
                    </span>
                  </div>
                  {annotation.quote ? <blockquote>{annotation.quote}</blockquote> : null}
                  <MarkdownContent
                    className="kr-annotation__body"
                    source={annotation.content || '（空批注）'}
                    onOpenAsset={onOpenAsset}
                    aiImageFiles={annotation.aiImageFiles}
                  />
                  {annotation.mergedInto ? (
                    <p className="kr-muted">
                      已并入另一条批注；撤销合并后会回到批注列表，直接恢复会造成重复。
                    </p>
                  ) : null}
                  <div className="kr-annotation__actions">
                    {annotation.mergedInto ? (
                      annotation.mergeId && onUndoMerge ? (
                        <button
                          type="button"
                          title="撤销这次合并，恢复为两条独立批注"
                          aria-label="撤销合并"
                          onClick={() => onUndoMerge(annotation.mergeId!)}
                        >
                          <ActionIcon name="undo" />
                        </button>
                      ) : null
                    ) : (
                      <button type="button" onClick={() => onRestore(annotation.id)}>
                        恢复
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => purge(annotation)}
                      title="彻底删除这条批注（不可恢复，并回收只被它引用的图片资源）"
                    >
                      彻底删除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : annotations.length === 0 ? (
        <p className="kr-muted">这一页还没有批注。</p>
      ) : visibleAnnotations.length === 0 ? (
        <p className="kr-muted">{identityEmptyText(identityFilter, '批注')}</p>
      ) : (
        <ul>
          {visibleAnnotations.map((annotation) => {
            const segments = annotationSegmentsOf(annotation);
            const pages = annotationPages(annotation);
            const hasRects = segments.some((segment) => segment.rects.length > 0);
            const multiSegment = segments.length > 1;
            const isPage = !hasRects;
            // 关联到这条批注的边（两个方向都算）；对方已删除时不展示。
            const relatedLinks = annotationLinks
              .filter((link) => link.fromId === annotation.id || link.toId === annotation.id)
              .map((link) => ({
                link,
                other: annotationsById.get(
                  link.fromId === annotation.id ? link.toId : link.fromId
                )
              }))
              .filter(
                (item): item is { link: AnnotationLinkRecord; other: AnnotationRecord } =>
                  Boolean(item.other)
              );
            if (editingId === annotation.id) {
              return (
                <li key={annotation.id} className="kr-annotation kr-annotation--editing">
                  {!multiSegment && (hasRects || annotation.quote) ? (
                    <label className="kr-annotation__quote-edit">
                      <span>原文摘录（OCR 结果可在此校对）</span>
                      <textarea
                        value={editQuote}
                        rows={2}
                        onChange={(event) => setEditQuote(event.target.value)}
                        placeholder="这块区域的原文；扫描件可粘贴/修正 OCR 结果"
                      />
                    </label>
                  ) : null}
                  {multiSegment ? (
                    <div className="kr-annotation__segment-edits">
                      <span className="kr-muted">原文摘录（逐段校对；段间缺口不会写进原文）</span>
                      {editSegments.map((segment, index) => (
                        <label
                          key={`${segment.page}-${index}`}
                          className="kr-annotation__segment-edit"
                        >
                          <span>
                            第 {segment.page} 页 · 第 {index + 1} 段
                          </span>
                          <textarea
                            value={segment.quote}
                            rows={2}
                            onChange={(event) => {
                              const value = event.target.value;
                              setEditSegments((current) =>
                                current.map((item, itemIndex) =>
                                  itemIndex === index ? { ...item, quote: value } : item
                                )
                              );
                            }}
                            placeholder="这一段的原文；扫描件可粘贴/修正 OCR 结果"
                          />
                        </label>
                      ))}
                    </div>
                  ) : null}
                  <MarkdownEditor
                    value={editContent}
                    onChange={setEditContent}
                    documents={documents}
                    loadAnnotations={loadAnnotations}
                    loadNotes={loadNotes}
                    standaloneNotes={standaloneNotes}
                    onOpenAsset={onOpenAsset}
                    aiImageFiles={annotation.aiImageFiles}
                    uploadImage={uploadImage}
                    rows={3}
                    compact
                    autoFocus
                    onAiGeneratedPaste={() => setEditOrigin('ai')}
                    placeholder="批注内容（支持 Markdown）"
                    ariaLabel="编辑批注内容"
                  />
                  <label
                    className="kr-notes__whole"
                    title={
                      editOriginLocked
                        ? '本条已标记为 AI 生成，标识不可取消；如内容已完全重写，请新建一条普通批注'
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
                  {!isPage ? (
                    <div className="kr-annotation__controls">
                      <select
                        value={editStyle}
                        onChange={(event) => setEditStyle(event.target.value)}
                        aria-label="批注样式"
                      >
                        {Object.entries(STYLES)
                          .filter(([value]) => value !== 'page')
                          .map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                      </select>
                      <select
                        value={editColor}
                        onChange={(event) => setEditColor(event.target.value)}
                        aria-label="批注颜色"
                      >
                        {Object.entries(COLORS).map(([value]) => (
                          <option key={value} value={value}>
                            {COLOR_NAMES[value] ?? value}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <p className="kr-muted">整页批注没有页面标记样式。</p>
                  )}
                  <div className="kr-annotation__actions">
                    <button type="button" title="保存" aria-label="保存" disabled={updating} onClick={() => saveEdit(annotation)}>
                      <ActionIcon name="save" />
                    </button>
                    <button type="button" title="取消" aria-label="取消" onClick={() => setEditingId(null)}>
                      <ActionIcon name="cancel" />
                    </button>
                  </div>
                </li>
              );
            }
            return (
              <li
                key={annotation.id}
                className={`kr-annotation${appendTargetId === annotation.id ? ' is-append-target' : ''}`}
                data-ai-message={annotation.origin === 'ai' ? 'true' : undefined}
                onClick={(event) => {
                  if ((event.target as HTMLElement).closest('button, a, textarea, input, select, summary')) {
                    return;
                  }
                  onLocate(annotation);
                }}
                title="点击定位到原文"
              >
                <div className="kr-annotation__head">
                  <span
                    className="kr-annotation__dot"
                    style={{
                      background:
                        annotation.style === 'page'
                          ? '#8b95a7'
                          : COLORS[annotation.color] ?? COLORS.yellow
                    }}
                  />
                  <span className="kr-annotation__kind">
                    {STYLES[annotation.style] ?? annotation.style ?? '批注'}
                  </span>
                  {multiSegment ? (
                    <span
                      className="kr-annotation__badge"
                      title={`这条批注覆盖 ${pages.length} 页上的 ${segments.length} 段原文`}
                    >
                      {segments.length} 段
                    </span>
                  ) : null}
                  {pages.length > 1 ? (
                    <span className="kr-annotation__badge">第 {pages.join('、')} 页</span>
                  ) : null}
                  {appendTargetId === annotation.id ? (
                    <span className="kr-annotation__badge is-append">追加中</span>
                  ) : null}
                  {relatedLinks.length > 0 ? (
                    <span
                      className="kr-annotation__badge"
                      title={`这条批注关联了 ${relatedLinks.length} 条批注`}
                    >
                      关联 {relatedLinks.length}
                    </span>
                  ) : null}
                  {annotation.origin === 'ai' ? (
                    <span className="kr-ai-badge" title="本条批注由 AI 生成，请核实后使用">AI 生成</span>
                  ) : null}
                  <IdentityBadge origin={annotation.origin} agentName={annotation.agentName} compact />
                  {annotation.aiImageSources && annotation.aiImageSources.length > 0 ? (
                    <span
                      className="kr-ai-badge kr-ai-badge--image"
                      title={`这条批注里的图片带有 AI 生成/合成标识（来源：${annotation.aiImageSources.join('、')}）`}
                    >
                      含 AI 图片
                    </span>
                  ) : null}
                </div>
                {annotation.content.trim() ? (
                  <MarkdownContent
                    className="kr-annotation__body"
                    source={annotation.content}
                    onOpenInternal={onOpenInternal}
                    onOpenAsset={onOpenAsset}
                    aiImageFiles={annotation.aiImageFiles}
                  />
                ) : !multiSegment && annotation.quote ? (
                  <p>{annotation.quote}</p>
                ) : !multiSegment ? (
                  <p className="kr-muted">（空批注）</p>
                ) : null}
                {multiSegment ? (
                  <details className="kr-annotation__segments" open>
                    <summary>
                      各段原文（{segments.length} 段 · 第 {pages.join('、')} 页）
                    </summary>
                    <ol className="kr-annotation__segment-list">
                      {segments.map((segment, index) => (
                        <li key={`${segment.page}-${index}`}>
                          <span className="kr-annotation__segment-label">
                            第 {segment.page} 页 · 第 {index + 1} 段
                          </span>
                          <blockquote>
                            {segment.quote.trim() || '（这一段没有可显示的文字）'}
                          </blockquote>
                        </li>
                      ))}
                    </ol>
                  </details>
                ) : annotation.content && annotation.quote ? (
                  <blockquote>{annotation.quote}</blockquote>
                ) : null}
                {relatedLinks.length > 0 ? (
                  <ul className="kr-annotation__links" aria-label="关联的批注">
                    {relatedLinks.map(({ link, other }) => (
                      <li key={link.id}>
                        <button
                          type="button"
                          className="kr-annotation__link-main"
                          title="并排对照这两条批注"
                          onClick={() => onCompare?.(annotation, other)}
                        >
                          <span className="kr-annotation__link-kind">
                            {ANNOTATION_LINK_KIND_LABELS[link.kind]}
                          </span>
                          <span className="kr-annotation__link-text">
                            第 {annotationPages(other).join('、')} 页 ·{' '}
                            {(
                              annotationSegmentsOf(other)
                                .map((segment) => segment.quote.trim())
                                .filter((quote) => quote.length > 0)
                                .join('……') ||
                              other.content.trim() ||
                              '空批注'
                            ).slice(0, 18)}
                          </span>
                        </button>
                        <button
                          type="button"
                          title="定位到这条关联批注"
                          aria-label="定位关联批注"
                          onClick={() => onLocate(other)}
                        >
                          <ActionIcon name="locate" />
                        </button>
                        {onDeleteLink ? (
                          <button
                            type="button"
                            title="解除这条关联"
                            aria-label="解除关联"
                            disabled={unlinking}
                            onClick={() => onDeleteLink(link.id)}
                          >
                            <ActionIcon name="unlink" />
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {linkSourceId === annotation.id ? (
                  <div className="kr-annotation__link-form">
                    <select
                      value={linkTargetId}
                      onChange={(event) => setLinkTargetId(event.target.value)}
                      aria-label="选择要关联的批注"
                    >
                      <option value="">关联到哪一条批注？</option>
                      {(allAnnotations ?? annotations)
                        .filter((candidate) => candidate.id !== annotation.id)
                        .map((candidate) => (
                          <option key={candidate.id} value={candidate.id}>
                            {annotationOptionLabel(candidate)}
                          </option>
                        ))}
                    </select>
                    <select
                      value={linkKind}
                      onChange={(event) =>
                        setLinkKind(event.target.value as AnnotationLinkKind)
                      }
                      aria-label="关联类型"
                    >
                      {Object.entries(ANNOTATION_LINK_KIND_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <input
                      value={linkNote}
                      maxLength={200}
                      placeholder="可选备注：为什么关联"
                      onChange={(event) => setLinkNote(event.target.value)}
                      aria-label="关联备注"
                    />
                    <button
                      type="button"
                      disabled={!linkTargetId || linking}
                      onClick={() => {
                        if (!linkTargetId) return;
                        onCreateLink?.({
                          fromId: annotation.id,
                          toId: linkTargetId,
                          kind: linkKind,
                          note: linkNote.trim()
                        });
                        setLinkSourceId(null);
                        setLinkTargetId('');
                        setLinkNote('');
                        setLinkKind('related');
                      }}
                    >
                      关联
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLinkSourceId(null);
                        setLinkTargetId('');
                        setLinkNote('');
                      }}
                    >
                      取消
                    </button>
                  </div>
                ) : null}
                {loadBacklinks ? (
                  <Backlinks
                    target={{
                      kind: 'annotation',
                      documentId: annotation.documentId,
                      id: annotation.id
                    }}
                    loadBacklinks={loadBacklinks}
                    onOpenBacklink={onOpenBacklink}
                  />
                ) : null}
                {mergeSourceId === annotation.id ? (
                  <div className="kr-annotation__merge">
                    <select
                      value={mergeTargetId}
                      onChange={(event) => setMergeTargetId(event.target.value)}
                      aria-label="选择要并入的批注"
                    >
                      <option value="">并入哪一条批注？</option>
                      {annotations
                        .filter(
                          (candidate) =>
                            candidate.id !== annotation.id &&
                            annotationSegmentsOf(candidate).some(
                              (segment) => segment.rects.length > 0
                            )
                        )
                        .map((candidate) => (
                          <option key={candidate.id} value={candidate.id}>
                            {annotationOptionLabel(candidate)}
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      disabled={!mergeTargetId || merging}
                      onClick={() => {
                        if (!mergeTargetId) return;
                        onMerge?.(mergeTargetId, annotation.id);
                        setMergeSourceId(null);
                        setMergeTargetId('');
                      }}
                    >
                      并入
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMergeSourceId(null);
                        setMergeTargetId('');
                      }}
                    >
                      取消
                    </button>
                  </div>
                ) : null}
                <div className="kr-annotation__actions">
                  {hasRects && onAppendTo ? (
                    <button
                      type="button"
                      title="追加选中文字或框选区域到这条批注（可跨页继续追加，Esc 结束）"
                      aria-label="追加一段"
                      onClick={() => onAppendTo(annotation)}
                    >
                      <ActionIcon name="append" />
                    </button>
                  ) : null}
                  {hasRects && onMerge && annotations.length > 1 ? (
                    <button
                      type="button"
                      title="把这条批注并入另一条批注（区间合并，可撤销）"
                      aria-label="并入其他批注"
                      onClick={() => {
                        setMergeSourceId(annotation.id);
                        setMergeTargetId('');
                      }}
                    >
                      <ActionIcon name="merge" />
                    </button>
                  ) : null}
                  {multiSegment && onSplit ? (
                    <button
                      type="button"
                      title="拆成多条独立批注"
                      aria-label="拆分"
                      disabled={splitting}
                      onClick={() => split(annotation)}
                    >
                      <ActionIcon name="split" />
                    </button>
                  ) : null}
                  {onCreateLink && (allAnnotations ?? annotations).length > 1 ? (
                    <button
                      type="button"
                      title="关联到另一条批注（相关/互相支持/观点对立/同一主题）"
                      aria-label="关联其他批注"
                      onClick={() => {
                        setLinkSourceId(annotation.id);
                        setLinkTargetId('');
                        setLinkKind('related');
                        setLinkNote('');
                      }}
                    >
                      <ActionIcon name="link" />
                    </button>
                  ) : null}
                  {hasRects && onRecognizeRegion ? (
                    <button
                      type="button"
                      className="kr-annotation__ocr-button"
                      title="对这块区域重新做一次 OCR，并把识别文字写回批注原文"
                      aria-label="重新识别区域文字"
                      disabled={ocrPendingId === annotation.id}
                      onClick={async () => {
                        setOcrPendingId(annotation.id);
                        setOcrNotice((current) => ({ ...current, [annotation.id]: '' }));
                        try {
                          await onRecognizeRegion(annotation);
                          setOcrNotice((current) => ({
                            ...current,
                            [annotation.id]: '已识别并写回批注原文'
                          }));
                        } catch (caught) {
                          setOcrNotice((current) => ({
                            ...current,
                            [annotation.id]: `识别失败：${
                              caught instanceof Error ? caught.message : '未知错误'
                            }`
                          }));
                        } finally {
                          setOcrPendingId((current) =>
                            current === annotation.id ? null : current
                          );
                        }
                      }}
                    >
                      {ocrPendingId === annotation.id ? '识别中…' : '识别文字'}
                    </button>
                  ) : null}
                  {onAsk ? (
                    <button
                      type="button"
                      className="kr-annotation__ask"
                      title="把这条批注作为引用材料，在阅读伙伴中提问"
                      aria-label="就这条批注提问"
                      onClick={() => onAsk(annotation)}
                    >
                      提问
                    </button>
                  ) : null}
                  <button type="button" title="编辑" aria-label="编辑" onClick={() => startEdit(annotation)}>
                    <ActionIcon name="edit" />
                  </button>
                  <button type="button" title="定位原文" aria-label="定位原文" onClick={() => onLocate(annotation)}>
                    <ActionIcon name="locate" />
                  </button>
                  <button
                    type="button"
                    title="移入回收站（可恢复）"
                    aria-label="移入回收站"
                    onClick={() => onDelete(annotation.id)}
                  >
                    <ActionIcon name="delete" />
                  </button>
                </div>
                {ocrNotice[annotation.id] ? (
                  <p className="kr-annotation__ocr-note" role="status">
                    {ocrNotice[annotation.id]}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
