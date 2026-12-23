import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent as ReactChangeEvent,
  type JSX
} from 'react';
import type { ApiClient } from '@studianda/api-client';
import type {
  CitationPart,
  CitationStyleOption,
  DocumentDetail,
  DocumentSummary,
  FolderSummary,
  ProjectSummary,
  WordAddinPickRequest
} from '@studianda/shared';
import {
  assessCitationReadiness,
  citationMissingText,
  creatorDisplayName,
  normalizePageLocator,
  normalizeCreators,
  parseAuthorTextToCreators,
  type DocumentCreator
} from '@studianda/shared';
import { CitationStylePicker, splitCitationPreview } from './CitationStylePicker.js';
import {
  CitationPartEditor,
  defaultPartDraft,
  partDraftIncomplete,
  partDraftToCitationPart,
  type PartDraft
} from './WritingView.js';

const DEFAULT_POLL_MS = 400;
/** 文件夹筛选的「未分类」哨兵值（'' 会被当成没有选择）。 */
const UNFILED = '__unfiled';

type CategoryFilter = '' | 'book' | 'paper' | 'other';

function visibleSampleDocumentId(documents: DocumentSummary[]): string | null {
  return documents[0]?.id ?? null;
}

function documentCategoryOf(document: DocumentSummary): 'book' | 'paper' | 'other' | 'unknown' {
  return document.docCategory ?? 'unknown';
}

/** 题名展示：去掉 .pdf 后缀（引用里不需要，列表里也用同一套写法）。 */
function documentTitle(document: DocumentSummary): string {
  return document.name.replace(/\.pdf$/i, '');
}

/** 「完善题录」保存时写回文献库的字段（与写作板块共用同一组字段）。 */
type CitationMetaPatch = {
  year?: string;
  publication?: string;
  publisherPlace?: string;
  volume?: string;
  issue?: string;
  pageRange?: string;
  doi?: string;
  creators: DocumentCreator[];
};

/**
 * 完善题录表单（Word 加载项）。
 *
 * 插引文前题录不完整（缺作者/译者/年份/刊名或出版社/论文页码）时逐条弹出，
 * 保存写回文献库（creators 是责任者真源）后继续下一条，全部齐备才真正插入。
 * 判定与写作板块共用 shared 的 assessCitationReadiness，避免两边规则不一致。
 */
function CitationMetaGate({
  document,
  index,
  total,
  saving,
  error,
  onCancel,
  onSave
}: {
  document: DocumentSummary;
  /** 当前是队列里的第几条（从 0 开始）。 */
  index: number;
  total: number;
  saving: boolean;
  error: string;
  onCancel(): void;
  onSave(input: CitationMetaPatch): void;
}): JSX.Element {
  const translatorText = (document.creators ?? [])
    .filter((creator) => creator.role === 'translator')
    .map((creator) => creatorDisplayName(creator))
    .join('、');
  const [form, setForm] = useState({
    author: document.author ?? '',
    translator: translatorText,
    year: document.year ?? '',
    publication: document.publication ?? '',
    publisherPlace: document.publisherPlace ?? '',
    volume: document.volume ?? '',
    issue: document.issue ?? '',
    pageRange: document.pageRange ?? '',
    doi: document.doi ?? ''
  });
  const set = (key: keyof typeof form) => (event: ReactChangeEvent<HTMLInputElement>) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));
  const title = documentTitle(document);
  // 作者/译者用文本编辑（顿号/分号分隔），编辑/贡献者/审稿人等其它角色原样保留。
  const authors = parseAuthorTextToCreators(form.author);
  const translators = parseAuthorTextToCreators(form.translator).map((creator) => ({
    ...creator,
    role: 'translator' as const
  }));
  const preservedCreators = (document.creators ?? []).filter(
    (creator) => creator.role !== 'author' && creator.role !== 'translator'
  );
  const creators = normalizeCreators([...authors, ...translators, ...preservedCreators]);
  // 用草稿而不是库里旧值重新判定：输入补齐后保存按钮立即可用。
  const readiness = assessCitationReadiness({
    ...document,
    author: form.author,
    creators,
    year: form.year,
    publication: form.publication,
    pageRange: form.pageRange
  });
  const missingText = citationMissingText(readiness.missing);
  return (
    <div
      className="kr-modal kr-word-pick"
      role="dialog"
      aria-modal="true"
      aria-label="完善题录"
      // 表单比选择器高：小窗口里允许自身滚动，不把内容顶到对话框外面。
      style={{ overflowY: 'auto' }}
    >
      <h3 style={{ margin: '0 0 4px' }}>完善题录信息</h3>
      <p className="kr-muted">
        《{title}》按{readiness.journal ? '期刊/会议论文' : '著作'}引用：
        {missingText ? `还缺 ${missingText}。` : '题录已完整。'}
        {total > 1 ? `（第 ${index + 1}/${total} 条）` : ''}
      </p>
      <p className="kr-muted">
        参考文献表需要完整题录，补全会写回文献库；补全期间不会关闭本窗口，已选文献和引用样式都保留。
      </p>
      {readiness.journal ? null : (
        <p className="kr-muted">
          著作的「本次引用页码」请在返回选择器后，在已选文献的「引用页码」里逐条填写（必填，如
          45-46）；这里已填的页码会保留。
        </p>
      )}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: '10px 14px'
        }}
      >
        <label className="kr-modal__field">
          作者（多位用顿号或分号分隔）
          <input
            aria-label="作者"
            placeholder="如：张三、李四"
            value={form.author}
            onChange={set('author')}
          />
        </label>
        <label className="kr-modal__field">
          译者（译本必填，多位用顿号分隔）
          <input
            aria-label="译者"
            placeholder="如：王五"
            value={form.translator}
            onChange={set('translator')}
          />
        </label>
        <label className="kr-modal__field">
          年份
          <input aria-label="年份" value={form.year} onChange={set('year')} />
        </label>
        <label className="kr-modal__field">
          期刊 / 出版社
          <input
            aria-label="期刊或出版社"
            value={form.publication}
            onChange={set('publication')}
          />
        </label>
        <label className="kr-modal__field">
          出版地（图书类，期刊可留空）
          <input
            aria-label="出版地"
            placeholder="如 示例城"
            value={form.publisherPlace}
            onChange={set('publisherPlace')}
          />
        </label>
        <label className="kr-modal__field">
          卷
          <input aria-label="卷" value={form.volume} onChange={set('volume')} />
        </label>
        <label className="kr-modal__field">
          期
          <input aria-label="期" value={form.issue} onChange={set('issue')} />
        </label>
        <label className="kr-modal__field">
          页码范围（论文必填）
          <input
            aria-label="页码范围"
            placeholder="如 41-52"
            value={form.pageRange}
            onChange={set('pageRange')}
          />
        </label>
        <label className="kr-modal__field">
          DOI
          <input aria-label="DOI" value={form.doi} onChange={set('doi')} />
        </label>
      </div>
      {error ? <p className="kr-modal__error">{error}</p> : null}
      <div className="kr-modal__actions">
        <button type="button" className="kr-ghost" onClick={onCancel} disabled={saving}>
          取消
        </button>
        <button
          type="button"
          className="kr-primary"
          disabled={!readiness.ready || saving}
          title={readiness.ready ? '保存题录并继续提交' : `还需补全：${missingText}`}
          onClick={() =>
            onSave({
              // 空串按「不修改」处理，避免误清空原有题录字段。
              year: form.year.trim() || undefined,
              publication: form.publication.trim() || undefined,
              publisherPlace: form.publisherPlace.trim() || undefined,
              volume: form.volume.trim() || undefined,
              issue: form.issue.trim() || undefined,
              pageRange: form.pageRange.trim() || undefined,
              doi: form.doi.trim() || undefined,
              creators
            })
          }
        >
          保存并继续
        </button>
      </div>
    </div>
  );
}

/**
 * Word 加载项 → 勘读窗口的「插入引用」选择器（M3）。
 *
 * Word 里点按钮只是创建一条 pending 请求；本组件轮询 Core 发现请求后弹出选择器，
 * 用户在这里搜索/勾选文献、选引用样式，结果写回 Core，Word 再轮询取走并写文档。
 * 这样搜索、预览、样式选择这些重 UI 都不受 Word 加载项的能力限制。
 */
export function WordAddinPickOverlay({
  api,
  pollIntervalMs = DEFAULT_POLL_MS,
  onAttention,
  onRequestActive
}: {
  api: ApiClient;
  pollIntervalMs?: number;
  /** 选择器出现/结束时通知宿主把窗口提到最前（并临时置顶），避免用户手动切窗口。 */
  onAttention?: (active: boolean) => void;
  /** 选择器拿到请求/结束请求时通知宿主（独立选择器窗口据此自动关闭）。 */
  onRequestActive?: (active: boolean) => void;
}): JSX.Element | null {
  const [request, setRequest] = useState<WordAddinPickRequest | null>(null);
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [styles, setStyles] = useState<CitationStyleOption[]>([]);
  const [stylesLoaded, setStylesLoaded] = useState(false);
  const [folders, setFolders] = useState<FolderSummary[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectDocumentIds, setProjectDocumentIds] = useState<Set<string> | null>(null);
  const [folderFilter, setFolderFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('');
  const [projectFilter, setProjectFilter] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  /** 每条选中文献的「本次引用页码」文本（documentId → 用户输入，提交时去空白）。 */
  const [locators, setLocators] = useState<Record<string, string>>({});
  /** 每条选中著作的引用形态与析出草稿（整本 / 序言章节等）。 */
  const [bookModes, setBookModes] = useState<Record<string, 'whole' | 'part'>>({});
  const [bookParts, setBookParts] = useState<Record<string, PartDraft>>({});
  const [styleId, setStyleId] = useState('');
  const [noteTarget, setNoteTarget] = useState<'footnote' | 'endnote'>('footnote');
  const [locale, setLocale] = useState('');
  const [autoBibliography, setAutoBibliography] = useState(true);
  const [useJournalAbbreviations, setUseJournalAbbreviations] = useState(false);
  const [stylePanelOpen, setStylePanelOpen] = useState(true);
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** 待补全题录的队列（按用户勾选顺序，一次只处理队首）。 */
  const [metaQueue, setMetaQueue] = useState<DocumentSummary[]>([]);
  /** 本次需要补全的条数（队列会缩短，用它算「第 n/m 条」）。 */
  const [metaTotal, setMetaTotal] = useState(0);
  const [metaSaving, setMetaSaving] = useState(false);
  const activeIdRef = useRef<string | null>(null);
  const attentionRef = useRef(onAttention);
  useEffect(() => {
    attentionRef.current = onAttention;
  }, [onAttention]);
  const requestActiveRef = useRef(onRequestActive);
  useEffect(() => {
    requestActiveRef.current = onRequestActive;
  }, [onRequestActive]);

  function clearRequest(): void {
    const wasActive = activeIdRef.current !== null;
    activeIdRef.current = null;
    attentionRef.current?.(false);
    if (wasActive) requestActiveRef.current?.(false);
    setRequest(null);
    setDocuments([]);
    setStyles([]);
    setStylesLoaded(false);
    setFolders([]);
    setProjects([]);
    setProjectDocumentIds(null);
    setFolderFilter('');
    setTagFilter('');
    setProjectFilter('');
    setSelected([]);
    setLocators({});
    setBookModes({});
    setBookParts({});
    setQuery('');
    setError('');
    setMetaQueue([]);
    setMetaTotal(0);
    setMetaSaving(false);
  }

  useEffect(() => {
    let cancelled = false;

    async function tick(): Promise<void> {
      try {
        const pending = await api.listWordAddinRequests('pending');
        if (cancelled) return;
        const next = pending.find((entry) => entry.kind === 'citation') ?? null;
        if (!next) {
          if (activeIdRef.current) clearRequest();
          return;
        }
        if (activeIdRef.current === next.id) return;
        // 先占位再加载列表，避免同一请求被重复弹出。
        activeIdRef.current = next.id;
        setRequest(next);
        attentionRef.current?.(true);
        requestActiveRef.current?.(true);
        setSelected([]);
        setLocators({});
        setBookModes({});
        setBookParts({});
        setQuery('');
        setError('');
        // 新请求进来时丢掉上一条请求遗留的补全队列，避免用旧文献补题录。
        setMetaQueue([]);
        setMetaTotal(0);
        setMetaSaving(false);
        setFolderFilter('');
        setTagFilter('');
        setCategoryFilter('');
        setProjectFilter('');
        setProjectDocumentIds(null);
        setStyleId(next.styleId);
        setNoteTarget(next.noteTarget ?? 'footnote');
        setLocale(next.locale ?? '');
        setAutoBibliography(next.autoBibliography !== false);
        setUseJournalAbbreviations(next.useJournalAbbreviations === true);
        setStylePanelOpen(next.hasCitations !== true);
        const [allDocuments, styleOptions, folderOverview, projectList] = await Promise.all([
          api.listDocuments(),
          api.listCitationStyles(),
          api.listFolders().catch(() => null),
          api.listProjects().catch(() => [])
        ]);
        if (cancelled || activeIdRef.current !== next.id) return;
        setDocuments(allDocuments.filter((document) => !document.deleted));
        setStyles(styleOptions);
        setStylesLoaded(true);
        const preferredStyle =
          styleOptions.find((style) => style.id === next.styleId) ?? styleOptions[0];
        setStyleId(preferredStyle?.id ?? '');
        setFolders(folderOverview?.folders ?? []);
        setProjects(projectList);
      } catch {
        // 轮询失败（Core 忙/窗口切换）不打扰用户，下个 tick 再试。
      }
    }

    void tick();
    const timer = window.setInterval(() => void tick(), pollIntervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      attentionRef.current?.(false);
    };
  }, [api, pollIntervalMs]);

  // 用当前样式渲染一条示例（正文引文 + 参考文献），让用户选样式前能看到效果。
  useEffect(() => {
    if (!request || documents.length === 0) return;
    let cancelled = false;
    const sampleId = selected[0] ?? visibleSampleDocumentId(documents);
    if (!sampleId) return;
    api
      .renderCitations({
        styleId,
        documentIds: [sampleId],
        useJournalAbbreviations
      })
      .then((rendered) => {
        if (cancelled) return;
        const citation = rendered.citations[0]?.citationText ?? '';
        const entry = rendered.bibliography[0]?.text ?? '';
        const previewText = splitCitationPreview(citation, entry);
        setPreview(
          [previewText.citation, previewText.entry].filter(Boolean).join('  ')
        );
      })
      .catch(() => {
        if (!cancelled) setPreview('');
      });
    return () => {
      cancelled = true;
    };
  }, [api, request, styleId, selected, documents, useJournalAbbreviations]);

  // 项目筛选：按需拉项目内文献（项目只存链接，列表 API 里没有 projectId）。
  useEffect(() => {
    if (!request || !projectFilter) {
      setProjectDocumentIds(null);
      return;
    }
    let cancelled = false;
    setProjectDocumentIds(null);
    api
      .listProjectDocuments(projectFilter)
      .then((records) => {
        if (!cancelled) setProjectDocumentIds(new Set(records.map((record) => record.id)));
      })
      .catch(() => {
        if (!cancelled) setProjectDocumentIds(new Set());
      });
    return () => {
      cancelled = true;
    };
  }, [api, request, projectFilter]);

  const tagOptions = useMemo(() => {
    const tags = new Set<string>();
    for (const document of documents) {
      for (const tag of document.tags ?? []) {
        if (tag.trim()) tags.add(tag.trim());
      }
    }
    return [...tags].sort((left, right) => left.localeCompare(right, 'zh-CN'));
  }, [documents]);

  if (!request) return null;

  const selectedStyle = styles.find((style) => style.id === styleId) ?? null;
  const normalizedQuery = query.trim().toLowerCase();
  const visibleDocuments = documents.filter((document) => {
    if (normalizedQuery) {
      const hit = [document.name, document.author, document.publication, document.year]
        .filter((value): value is string => typeof value === 'string')
        .some((value) => value.toLowerCase().includes(normalizedQuery));
      if (!hit) return false;
    }
    if (folderFilter) {
      const documentFolder = document.folderId ?? '';
      if (folderFilter === UNFILED ? documentFolder !== '' : documentFolder !== folderFilter) {
        return false;
      }
    }
    if (tagFilter && !(document.tags ?? []).includes(tagFilter)) return false;
    if (categoryFilter) {
      const category = documentCategoryOf(document);
      if (categoryFilter === 'other' ? category !== 'other' && category !== 'unknown' : category !== categoryFilter) {
        return false;
      }
    }
    if (projectFilter && !projectDocumentIds?.has(document.id)) return false;
    return true;
  });
  const filtering =
    normalizedQuery.length > 0 ||
    folderFilter !== '' ||
    tagFilter !== '' ||
    categoryFilter !== '' ||
    projectFilter !== '';

  /** 已选文献的本地快照（用于提交前的题录校验与著作页码提示）。 */
  const selectedDocuments = selected
    .map((id) => documents.find((document) => document.id === id))
    .filter((document): document is DocumentSummary => Boolean(document));
  /** 已选里还有题录未就绪的文献：此时提交按钮保持可用，点击后先弹「完善题录」。 */
  const selectedNeedsMeta = selectedDocuments.some(
    (document) => !assessCitationReadiness(document).ready
  );
  /** 题录已齐、但按著作引用（readiness.journal === false）却没填本次引用页码的文献。 */
  const selectedBooksMissingPage = selectedDocuments.filter((document) => {
    const readiness = assessCitationReadiness(document);
    return !readiness.journal && !(locators[document.id] ?? '').trim();
  });
  const partDraftOf = (document: DocumentSummary): PartDraft =>
    bookParts[document.id] ?? defaultPartDraft(document);
  /** 选择了析出形态，但题名/析出作者/起止页未填完整的著作。 */
  const selectedBooksIncompletePart = selectedDocuments.filter((document) => {
    const readiness = assessCitationReadiness(document);
    return (
      !readiness.journal &&
      bookModes[document.id] === 'part' &&
      partDraftIncomplete(partDraftOf(document))
    );
  });
  /**
   * 题录全部就绪后，缺页码的著作直接禁用提交；还有题录未就绪时先让用户点提交去补题录，
   * 补完回到选择器后按钮会因缺页码而禁用，并在对应条目下方提示。
   */
  const pageGateBlocked =
    !selectedNeedsMeta &&
    (selectedBooksMissingPage.length > 0 || selectedBooksIncompletePart.length > 0);
  /** 队首待补全的文献；有值时整窗切换成「完善题录」。 */
  const gateDocument = metaQueue[0] ?? null;

  function setLocator(documentId: string, value: string): void {
    setLocators((current) => ({ ...current, [documentId]: value }));
  }

  function toggle(documentId: string): void {
    setSelected((current) =>
      current.includes(documentId)
        ? current.filter((value) => value !== documentId)
        : [...current, documentId]
    );
  }

  /**
   * 提交前的题录门槛（与写作板块同一份 shared 判定）。
   *
   * 有未就绪的文献时先按勾选顺序排队补全，补全期间不关窗、不清空选择；
   * 全部齐备后才真正写回 Word 请求。
   */
  async function submit(): Promise<void> {
    if (!request || selected.length === 0 || busy) return;
    if (!styles.some((style) => style.id === styleId)) {
      setError('尚未选择可用的引用样式。请先在 Word 的「引用样式库」导入 .csl 文件，再回到这里选择样式。');
      return;
    }
    const blocked = selectedDocuments.filter(
      (document) => !assessCitationReadiness(document).ready
    );
    if (blocked.length > 0) {
      setError('');
      setMetaQueue(blocked);
      setMetaTotal(blocked.length);
      return;
    }
    if (pageGateBlocked) return;
    await completeSubmission();
  }

  /**
   * 真正写回 Word 请求（题录齐备后才会走到这里）。
   * latestDocuments 允许完善题录保存后用最新题录重新判定（避免闭包里的旧快照）。
   */
  async function completeSubmission(latestDocuments: DocumentSummary[] = documents): Promise<void> {
    if (!request || selected.length === 0) return;
    if (!styles.some((style) => style.id === styleId)) {
      setError('尚未选择可用的引用样式。请先在 Word 的「引用样式库」导入 .csl 文件，再回到这里选择样式。');
      return;
    }
    const latestSelected = selected
      .map((id) => latestDocuments.find((document) => document.id === id))
      .filter((document): document is DocumentSummary => Boolean(document));
    // 著作必须写明本次引用页码；缺页码时不提交，回到选择器由条目下方提示用户填写。
    const missingPage = latestSelected.some((document) => {
      const readiness = assessCitationReadiness(document);
      return !readiness.journal && !(locators[document.id] ?? '').trim();
    });
    if (missingPage) return;
    const incompletePart = latestSelected.some((document) => {
      const readiness = assessCitationReadiness(document);
      return (
        !readiness.journal &&
        bookModes[document.id] === 'part' &&
        partDraftIncomplete(bookParts[document.id] ?? defaultPartDraft(document))
      );
    });
    if (incompletePart) return;
    // 逐条带上本次引用定位（label 固定 page，value 去空白；空页码不带 locator）。
    // 析出形态随 acceptedItems[].part 交给 Core；Core 会保存常用析出并用持久化引用键回给 Word。
    // 同时保留旧 documentIds：老 Word 端只读它仍能正常插入。
    const acceptedItems: Array<{
      documentId: string;
      locator?: { label: string; value: string };
      part?: CitationPart;
    }> = selected.map((documentId) => {
      const rawValue = (locators[documentId] ?? '').trim();
      const value = rawValue ? normalizePageLocator(rawValue) || rawValue : '';
      const document = latestSelected.find((entry) => entry.id === documentId);
      const part =
        document &&
        bookModes[documentId] === 'part' &&
        !assessCitationReadiness(document).journal
          ? partDraftToCitationPart(bookParts[documentId] ?? defaultPartDraft(document))
          : undefined;
      return {
        documentId,
        ...(value ? { locator: { label: 'page', value } } : {}),
        ...(part ? { part } : {})
      };
    });
    setBusy(true);
    setError('');
    try {
      await api.completeWordAddinRequest(request.id, {
        documentIds: selected,
        acceptedItems,
        styleId,
        locale,
        ...(selectedStyle?.noteStyle ? { noteTarget } : {}),
        autoBibliography,
        useJournalAbbreviations
      });
      clearRequest();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : '插入失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  /**
   * 保存队首那条文献的题录：写回文献库、用返回的 DocumentDetail 替换本地快照，
   * 队列清空就自动继续提交；否则继续下一条。
   */
  async function saveMeta(input: CitationMetaPatch): Promise<void> {
    const target = metaQueue[0];
    if (!target || metaSaving) return;
    setMetaSaving(true);
    setError('');
    try {
      const updated: DocumentDetail = await api.updateDocument(target.id, input);
      setDocuments((current) =>
        current.map((document) => (document.id === updated.id ? updated : document))
      );
      const rest = metaQueue.slice(1);
      setMetaQueue(rest);
      if (rest.length === 0) {
        const latestDocuments = documents.map((document) =>
          document.id === updated.id ? updated : document
        );
        await completeSubmission(latestDocuments);
      }
    } catch (caught) {
      setError(`完善题录失败：${caught instanceof Error ? caught.message : '未知错误'}`);
    } finally {
      setMetaSaving(false);
    }
  }

  async function cancel(): Promise<void> {
    if (!request || busy) return;
    setBusy(true);
    try {
      await api.cancelWordAddinRequest(request.id);
    } catch {
      // 取消失败（请求已过期/核心重启）也直接关掉，Word 侧会超时失败。
    } finally {
      setBusy(false);
      clearRequest();
    }
  }

  // 题录不完整的文献先逐条补全：整个窗口切成「完善题录」，请求与已选文献都保留。
  if (gateDocument) {
    return (
      <div className="kr-modal-backdrop">
        <CitationMetaGate
          key={gateDocument.id}
          document={gateDocument}
          index={metaTotal - metaQueue.length}
          total={metaTotal}
          saving={metaSaving}
          error={error}
          onCancel={() => {
            // 只关掉完善题录，不取消 Word 请求、不清空已选文献。
            setMetaQueue([]);
            setMetaTotal(0);
            setError('');
          }}
          onSave={(input) => void saveMeta(input)}
        />
      </div>
    );
  }

  return (
    <div className="kr-modal-backdrop">
      <div
        className="kr-modal kr-word-pick"
        role="dialog"
        aria-modal="true"
        aria-label="Word 插入引用"
      >
        <p className="kr-muted">
          在 Word 里点了「插入引用」，选中文献后确认即可。
        </p>

        <label className="kr-word-pick__search">
          <span>搜索文献</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="题名 / 作者 / 期刊 / 年份"
            autoFocus
          />
        </label>

        <div className="kr-word-pick__filters">
          <label>
            <span>分类</span>
            <select
              value={categoryFilter}
              onChange={(event) => setCategoryFilter(event.target.value as CategoryFilter)}
              aria-label="按文献分类筛选"
            >
              <option value="">全部分类</option>
              <option value="book">著作</option>
              <option value="paper">论文</option>
              <option value="other">其他</option>
            </select>
          </label>
          <label>
            <span>文件夹</span>
            <select
              value={folderFilter}
              onChange={(event) => setFolderFilter(event.target.value)}
              aria-label="按文件夹筛选"
            >
              <option value="">全部文件夹</option>
              {folders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
              <option value={UNFILED}>未分类</option>
            </select>
          </label>
          <label>
            <span>标签</span>
            <select
              value={tagFilter}
              onChange={(event) => setTagFilter(event.target.value)}
              aria-label="按标签筛选"
            >
              <option value="">全部标签</option>
              {tagOptions.map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>项目</span>
            <select
              value={projectFilter}
              onChange={(event) => setProjectFilter(event.target.value)}
              aria-label="按项目筛选"
            >
              <option value="">全部项目</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}（{project.documentCount}）
                </option>
              ))}
            </select>
          </label>
          {filtering ? (
            <button
              type="button"
              className="kr-word-pick__clear-filters"
              onClick={() => {
                setQuery('');
                setFolderFilter('');
                setTagFilter('');
                setCategoryFilter('');
                setProjectFilter('');
              }}
            >
              清除筛选
            </button>
          ) : null}
        </div>

        <div className="kr-word-pick__list" role="group" aria-label="文献列表">
          {visibleDocuments.length === 0 ? (
            <p className="kr-muted kr-word-pick__empty">
              {filtering
                ? `没有匹配的文献（库中 ${documents.length} 篇）。`
                : '文献库是空的，先在勘读里添加文献。'}
            </p>
          ) : (
            visibleDocuments.map((document) => (
              <label key={document.id} className="kr-word-pick__row">
                <input
                  type="checkbox"
                  checked={selected.includes(document.id)}
                  onChange={() => toggle(document.id)}
                />
                <span className="kr-word-pick__name">{document.name}</span>
                <span className="kr-word-pick__meta">
                  {[document.author, document.publication, document.year]
                    .filter((value): value is string => typeof value === 'string' && value.length > 0)
                    .join(' · ') || '未填作者'}
                </span>
              </label>
            ))
          )}
        </div>

        {selected.length > 0 ? (
          <div className="kr-word-pick__selected" aria-label="已选文献">
            <span className="kr-word-pick__selected-label">已选 {selected.length} 篇：</span>
            {selected.map((id) => {
              const document = documents.find((entry) => entry.id === id);
              return (
                <span key={id} className="kr-word-pick__chip">
                  <span className="kr-word-pick__chip-name">{document?.name ?? id}</span>
                  <button
                    type="button"
                    aria-label={`移除 ${document?.name ?? id}`}
                    onClick={() => toggle(id)}
                  >
                    ×
                  </button>
                </span>
              );
            })}
          </div>
        ) : null}

        {selected.length > 0 ? (
          <div
            className="kr-word-pick__locators"
            aria-label="本次引用页码"
            style={{
              display: 'grid',
              gap: '6px',
              flex: 'none',
              maxHeight: '180px',
              overflowY: 'auto',
              padding: '2px 0'
            }}
          >
            {selected.map((id) => {
              const document = documents.find((entry) => entry.id === id);
              if (!document) return null;
              const readiness = assessCitationReadiness(document);
              const page = locators[id] ?? '';
              const mode = bookModes[id] ?? 'whole';
              const part = partDraftOf(document);
              return (
                <div
                  key={id}
                  data-testid={`word-pick-locator-${id}`}
                  style={{ display: 'grid', gap: '6px' }}
                >
                  <label
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'minmax(0, 1fr) minmax(120px, 190px)',
                      alignItems: 'center',
                      gap: '8px',
                      fontSize: 'var(--kr-fs-caption, 12px)'
                    }}
                  >
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {documentTitle(document)} · 引用页码
                      {readiness.journal ? '（可选）' : '（著作必填）'}
                    </span>
                    <input
                      type="text"
                      aria-label={`引用页码：${document.name}`}
                      placeholder="如 12-15 或 12, 15-18；著作必填"
                      value={page}
                      maxLength={80}
                      onChange={(event) => setLocator(id, event.target.value)}
                    />
                  </label>
                  {!readiness.journal && !page.trim() ? (
                    <p className="kr-modal__error" style={{ margin: '2px 0 0' }}>
                      著作引用必须写明本次引用页码
                    </p>
                  ) : null}
                  {!readiness.journal ? (
                    <div style={{ display: 'grid', gap: '6px', marginTop: '2px' }}>
                      <label
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          fontSize: 'var(--kr-fs-caption, 12px)'
                        }}
                      >
                        <span>引用形态</span>
                        <select
                          aria-label={`${documentTitle(document)} 的引用形态`}
                          value={mode}
                          onChange={(event) => {
                            const nextMode = event.target.value as 'whole' | 'part';
                            setBookModes((current) => ({ ...current, [id]: nextMode }));
                            if (nextMode === 'part') {
                              setBookParts((current) =>
                                current[id] ? current : { ...current, [id]: defaultPartDraft(document) }
                              );
                            }
                          }}
                        >
                          <option value="whole">整本著作</option>
                          <option value="part">书中的析出部分（序言/章节等）</option>
                        </select>
                      </label>
                      {mode === 'part' ? (
                        <>
                          <CitationPartEditor
                            api={api}
                            book={document}
                            draft={part}
                            onChange={(next) =>
                              setBookParts((current) => ({ ...current, [id]: next }))
                            }
                          />
                          {partDraftIncomplete(part) ? (
                            <p className="kr-modal__error" style={{ margin: 0 }}>
                              析出引用还需填写析出题名、析出作者与析出起止页
                            </p>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}

        <div className="kr-word-pick__style-summary">
          <div className="kr-word-pick__style-summary-main">
            <span className="kr-word-pick__style-summary-label">引用样式</span>
            <strong>
              {selectedStyle
                ? selectedStyle.title
                : !stylesLoaded
                  ? '加载中…'
                  : styles.length === 0
                    ? '尚未导入引用样式'
                    : '请选择引用样式'}
            </strong>
            {selectedStyle ? (
              <span className="kr-word-pick__style-summary-meta">
                {selectedStyle.citationFormat === 'note'
                  ? '注释体'
                  : selectedStyle.citationFormat === 'numeric'
                    ? '顺序编码'
                    : '著者-年'}
                {' · '}
                {selectedStyle.defaultLocale === 'zh-CN' ? '中文' : '英文'}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            className="kr-word-pick__style-toggle"
            onClick={() => setStylePanelOpen((open) => !open)}
          >
            {stylePanelOpen ? '收起' : '更改样式…'}
          </button>
        </div>

        {stylePanelOpen ? (
          <>
            {stylesLoaded && styles.length === 0 ? (
              <p className="kr-muted" role="status">
                尚未导入引用样式。请先在 Word 的「引用样式库」导入 .csl 文件，再回到这里选择样式。
              </p>
            ) : null}
            <fieldset className="kr-word-pick__styles">
              <CitationStylePicker
                styles={styles}
                value={styleId}
                onChange={setStyleId}
                disableNoteStyles={false}
                disableInTextStyles={false}
              />
              {preview ? <p className="kr-word-pick__preview">{preview}</p> : null}
            </fieldset>

            <p className="kr-word-pick__style-hint">
              在这里换样式/语言会把本文档已有引用统一成新样式；与之前插入时选的样式不同也以这里为准。
            </p>

            {request.hasCitations === true &&
            selectedStyle &&
            (selectedStyle.noteStyle === true) !== (request.noteStyle === true) ? (
              <p className="kr-word-pick__style-hint">
                注意：这会切换引用体系，把全文已有引文整体转换成
                {selectedStyle.noteStyle ? '脚注/尾注' : '正文内联'}（可一次 Ctrl+Z 撤销）。
              </p>
            ) : null}

            {selectedStyle && selectedStyle.locales.length > 1 ? (
              <label className="kr-word-settings__locale">
                <span>语言（应用到全文）</span>
                <select
                  value={locale}
                  onChange={(event) => setLocale(event.target.value)}
                  aria-label="引用语言"
                >
                  <option value="">样式默认（{selectedStyle.defaultLocale}）</option>
                  <option value="auto">自动（按每条文献的语言）</option>
                  {selectedStyle.locales.map((value) => (
                    <option key={value} value={value}>
                      {value === 'zh-CN'
                        ? '中文（简体）'
                        : value === 'en-US'
                          ? 'English (US)'
                          : value}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            <fieldset className="kr-word-pick__note-target">
              <legend>注释位置</legend>
              {selectedStyle?.noteStyle ? (
                <>
                  <label>
                    <input
                      type="radio"
                      name="kr-note-target"
                      checked={noteTarget === 'footnote'}
                      onChange={() => setNoteTarget('footnote')}
                    />
                    <span>脚注</span>
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="kr-note-target"
                      checked={noteTarget === 'endnote'}
                      onChange={() => setNoteTarget('endnote')}
                    />
                    <span>尾注</span>
                  </label>
                </>
              ) : (
                <p className="kr-muted kr-word-pick__note-target-hint">
                  当前样式是正文内联（上标），没有脚注/尾注；选择带「注释体（脚注）」标注的样式后可切换。
                </p>
              )}
            </fieldset>
          </>
        ) : null}

        <label className="kr-word-pick__auto-bib">
          <input
            type="checkbox"
            checked={useJournalAbbreviations}
            onChange={(event) => setUseJournalAbbreviations(event.target.checked)}
          />
          <span>使用期刊缩写（按勘读「设置 → 期刊缩写」里的对照；关闭时显示期刊全名）</span>
        </label>

        <label className="kr-word-pick__auto-bib">
          <input
            type="checkbox"
            checked={autoBibliography}
            onChange={(event) => setAutoBibliography(event.target.checked)}
          />
          <span>插入后立即更新文末参考文献表（取消则只插入引文；之后可用「更新引用」刷新）</span>
        </label>

        {selected.length > 0 ? (
          <p className="kr-muted kr-word-pick__style-hint">
            著作必须写明「本次引用页码」（如 45-46；不要用文献自身的页码范围代替）；论文可留空。
          </p>
        ) : null}

        {error ? <p className="kr-modal__error">{error}</p> : null}

        <div className="kr-modal__actions">
          <button type="button" onClick={() => void cancel()} disabled={busy}>
            取消
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={busy || selected.length === 0 || pageGateBlocked || !selectedStyle}
            title={
              !selectedStyle
                ? '请先导入并选择引用样式'
                : pageGateBlocked
                  ? '著作引用必须写明本次引用页码'
                  : undefined
            }
          >
            插入选中（{selected.length}）
          </button>
        </div>
      </div>
    </div>
  );
}
