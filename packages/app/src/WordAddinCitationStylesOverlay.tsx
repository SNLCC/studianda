import { useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import type { ApiClient } from '@studianda/api-client';
import type {
  CitationStyleDetail,
  CitationStyleFormOptions,
  CitationStyleInfo,
  CitationStylePreview,
  CitationStyleTerms,
  WordAddinPickRequest
} from '@studianda/shared';
import {
  DEFAULT_FORM_OPTIONS,
  buildCslFromForm,
  normalizeFormOptions,
  numberStyleSample
} from './citation-style-form.js';

const DEFAULT_POLL_MS = 400;
/** 记住上次选中的样式（样式库每次打开默认选中它；没有记录时优先自定义样式）。 */
const LAST_STYLE_KEY = 'studianda.citation-style.last';

/**
 * 预览 HTML 由本地 citeproc 根据 CSL 生成；这里只做防御性清洗（禁止脚本/事件属性），
 * 保留 <sup>/<i>/<b>/<span> 等格式，让上标、斜体、带圈在预览里真实可见。
 */
function sanitizePreviewHtml(html: string): string {
  return html
    .replace(/<\s*script[^>]*>[\s\S]*?<\s*\/\s*script\s*>/gi, '')
    .replace(/<\s*script[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
}

/** 默认选中的样式：上次用过的 → 自定义 → 导入 → 第一条（用户样式）。 */
function initialStyleId(styles: CitationStyleInfo[]): string {
  try {
    const remembered = window.localStorage.getItem(LAST_STYLE_KEY);
    if (remembered && styles.some((style) => style.id === remembered)) return remembered;
  } catch {
    // 隐私模式/禁用 localStorage：忽略。
  }
  const custom = styles.find((style) => style.edition === 'custom');
  if (custom) return custom.id;
  const imported = styles.find((style) => style.edition === 'imported');
  if (imported) return imported.id;
  return styles[0]?.id ?? '';
}

function rememberStyle(id: string): void {
  try {
    window.localStorage.setItem(LAST_STYLE_KEY, id);
  } catch {
    // 忽略：只影响下次默认选中。
  }
}

const EDITION_LABEL: Record<CitationStyleInfo['edition'], string> = {
  builtin: '内置',
  imported: '导入',
  custom: '自定义'
};

const FORMAT_LABEL: Record<CitationStyleInfo['citationFormat'], string> = {
  numeric: '数字序号',
  'author-date': '作者-年',
  note: '注释体'
};

const LICENSE_LABEL: Record<string, string> = {
  'cc-by-sa': 'CC BY-SA 3.0',
  'cc-by': 'CC BY',
  'cc-by-nc': 'CC BY-NC',
  other: '其他（见原样式说明）',
  unknown: '未知'
};

/**
 * 样式来源与署名（默认折叠）。
 *
 * 内置/导入样式只读；复制为自定义后，原作者、许可与链接会一直保留；用户改过字段
 * 或 CSL 后标「已修改」。自建样式（无外部来源）单独说明。
 */
function AttributionCard({
  detail,
  onOpenExternal
}: {
  detail: CitationStyleDetail;
  onOpenExternal?: (url: string) => void;
}): JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const open = (url: string): void => {
    if (onOpenExternal) onOpenExternal(url);
    else window.open(url, '_blank', 'noopener,noreferrer');
  };
  const attribution = detail.attribution;
  const authors = attribution?.authors?.length ? attribution.authors : (detail.authors ?? []);
  const license = attribution?.license ?? detail.license;
  const isBuiltin = detail.edition === 'builtin';
  const source = attribution?.sourceUrl ?? (isBuiltin || detail.edition === 'imported' ? detail.source : '');
  const licenseKind = isBuiltin && !license ? 'cc-by-sa' : (license?.kind ?? 'unknown');
  const selfBuilt = detail.editable && !attribution;
  const summary = selfBuilt
    ? '用户自建样式（无外部来源）'
    : `${attribution?.originalTitle ?? detail.title} · ${LICENSE_LABEL[licenseKind] ?? licenseKind}${
        attribution?.modified ? ' · 已修改' : ''
      }`;
  return (
    <div className="kr-cs__attribution">
      <button
        type="button"
        className="kr-cs__collapse-head"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        <span className="kr-cs__collapse-title">来源与署名</span>
        <span className="kr-cs__collapse-summary">{summary}</span>
        <span className="kr-cs__collapse-toggle">{expanded ? '收起' : '展开'}</span>
      </button>
      {expanded ? (
        <div className="kr-cs__attribution-body">
          {!selfBuilt ? (
            <>
              <div className="kr-cs__attribution-row">
                <span className="kr-cs__label">原样式</span>
                <strong>{attribution?.originalTitle ?? detail.title}</strong>
                {attribution?.modified ? <span className="kr-cs__badge">已修改</span> : null}
              </div>
              {authors.length > 0 ? (
                <div className="kr-cs__attribution-row">
                  <span className="kr-cs__label">作者 / 译者</span>
                  <span>{authors.join('、')}</span>
                </div>
              ) : null}
              <div className="kr-cs__attribution-row">
                <span className="kr-cs__label">许可</span>
                <span className={`kr-cs__license kr-cs__license--${licenseKind}`}>
                  {LICENSE_LABEL[licenseKind] ?? licenseKind}
                </span>
                {license?.holder ? <span className="kr-cs__muted">（{license.holder}）</span> : null}
                {license?.url ? (
                  <button
                    type="button"
                    className="kr-cs__link"
                    onClick={() => open(license.url ?? '')}
                  >
                    查看许可
                  </button>
                ) : null}
              </div>
              {source ? (
                <div className="kr-cs__attribution-row">
                  <span className="kr-cs__label">来源</span>
                  {source.startsWith('http') ? (
                    <button type="button" className="kr-cs__link" onClick={() => open(source)}>
                      {source}
                    </button>
                  ) : (
                    <span>{source}</span>
                  )}
                </div>
              ) : null}
            </>
          ) : null}
          <p className="kr-cs__hint">
            {selfBuilt
              ? '这是在本机新建/复制后已无原样式信息的可编辑样式；如需对外分发，请自行确认内容来源。'
              : detail.editable
                ? '该样式由上方原样式复制/派生而来：原作者与许可会一直保留；改名字段或 CSL 后标「已修改」，对外分发仍需遵守原许可。'
                : '内置/导入样式只读；「复制为自定义」后可以改字段，但请保留原作者署名，并按原样式许可使用与分发。'}
          </p>
          <p className="kr-cs__hint">
            样式文件保存在本机数据目录（citation-styles.json），来源、作者与许可也写进了 CSL
            文件本身（`info/summary`），手动拷贝或转发时署名不会丢；勘读只在本机读写，不上传、不分发样式。
          </p>
        </div>
      ) : null}
    </div>
  );
}

function Field({
  label,
  hint,
  children
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <label className="kr-cs__field">
      <span className="kr-cs__field-label">{label}</span>
      {children}
      {hint ? <span className="kr-cs__field-hint">{hint}</span> : null}
    </label>
  );
}

/**
 * Word「引用样式库」面板：
 * - 左侧：搜索 + 样式列表（内置 / 导入 / 自定义分组）+ 导入 .csl；
 * - 右侧：样式信息与来源署名、可视化字段（分组、带示例）、高级 CSL、实时预览。
 *
 * 可视化字段直接生成 CSL；导入的第三方样式只读，复制为自定义后才可编辑。
 */
export function WordAddinCitationStylesOverlay({
  api,
  pollIntervalMs = DEFAULT_POLL_MS,
  onRequestActive,
  onOpenExternal
}: {
  api: ApiClient;
  pollIntervalMs?: number;
  onRequestActive?: (active: boolean) => void;
  /** 打开来源/许可链接（宿主提供则用系统浏览器）。 */
  onOpenExternal?: (url: string) => void;
}): JSX.Element | null {
  const [request, setRequest] = useState<WordAddinPickRequest | null>(null);
  const [styles, setStyles] = useState<CitationStyleInfo[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState<CitationStyleDetail | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [cslDraft, setCslDraft] = useState('');
  const [formOptions, setFormOptions] = useState<CitationStyleFormOptions>({
    ...DEFAULT_FORM_OPTIONS
  });
  const [editorTab, setEditorTab] = useState<'form' | 'csl'>('form');
  const [generatedFromForm, setGeneratedFromForm] = useState(true);
  const [preview, setPreview] = useState<CitationStylePreview | null>(null);
  const [importPath, setImportPath] = useState('');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const activeIdRef = useRef<string | null>(null);
  const requestActiveRef = useRef(onRequestActive);
  useEffect(() => {
    requestActiveRef.current = onRequestActive;
  }, [onRequestActive]);

  function clearRequest(): void {
    const wasActive = activeIdRef.current !== null;
    activeIdRef.current = null;
    if (wasActive) requestActiveRef.current?.(false);
    setRequest(null);
    setError('');
    setNotice('');
  }

  async function reloadStyles(): Promise<CitationStyleInfo[]> {
    try {
      const result = await api.getCitationStyleLibrary();
      const list = result.styles ?? [];
      setStyles(list);
      return list;
    } catch {
      return [];
    }
  }

  async function selectStyle(id: string): Promise<void> {
    setSelectedId(id);
    rememberStyle(id);
    setDetail(null);
    setPreview(null);
    setError('');
    setNotice('');
    if (!id) return;
    try {
      const next = await api.getCitationStyleDetail(id);
      setDetail(next);
      setNameDraft(next.title);
      setCslDraft(next.csl);
      setFormOptions(normalizeFormOptions(next.formOptions));
      setEditorTab(next.editable ? 'form' : 'csl');
      setGeneratedFromForm(next.editable && !!next.formOptions);
      void refreshPreview(next.csl);
    } catch (selectError) {
      setError(selectError instanceof Error ? selectError.message : '读取样式失败');
    }
  }

  async function refreshPreview(csl: string): Promise<void> {
    if (!csl.trim()) {
      setPreview(null);
      return;
    }
    try {
      const result = await api.previewCitationStyle({ csl });
      setPreview(result);
    } catch {
      setPreview(null);
    }
  }

  /** 表单变化 → 重新生成 CSL 并实时预览。 */
  function applyForm(next: CitationStyleFormOptions): void {
    setFormOptions(next);
    const csl = buildCslFromForm(next, nameDraft || detail?.title || '自定义引用样式', detail?.attribution);
    setCslDraft(csl);
    setGeneratedFromForm(true);
    void refreshPreview(csl);
  }

  function setFormField<K extends keyof CitationStyleFormOptions>(
    key: K,
    value: CitationStyleFormOptions[K]
  ): void {
    applyForm({ ...formOptions, [key]: value });
  }

  function setTerm(key: keyof CitationStyleTerms, value: string): void {
    applyForm({ ...formOptions, terms: { ...formOptions.terms, [key]: value } });
  }

  useEffect(() => {
    let cancelled = false;
    async function tick(): Promise<void> {
      try {
        const pending = await api.listWordAddinRequests('pending');
        if (cancelled) return;
        const next = pending.find((entry) => entry.kind === 'citation-styles') ?? null;
        if (!next) {
          if (activeIdRef.current) clearRequest();
          return;
        }
        if (activeIdRef.current === next.id) return;
        activeIdRef.current = next.id;
        setRequest(next);
        requestActiveRef.current?.(true);
        setSelectedId('');
        setDetail(null);
        setPreview(null);
        setError('');
        setNotice('');
        setSearch('');
        const list = await reloadStyles();
        const firstId = initialStyleId(list);
        if (!cancelled && firstId) void selectStyle(firstId);
      } catch {
        // 轮询失败不打扰用户，下个 tick 再试。
      }
    }
    void tick();
    const timer = window.setInterval(() => void tick(), pollIntervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [api, pollIntervalMs]);

  const grouped = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    const matches = (style: CitationStyleInfo): boolean =>
      !keyword || style.title.toLowerCase().includes(keyword);
    const order: Array<CitationStyleInfo['edition']> = ['custom', 'imported', 'builtin'];
    return order
      .map((edition) => ({
        edition,
        label: edition === 'custom' ? '自定义样式' : edition === 'imported' ? '导入的第三方' : '内置样式',
        items: styles.filter((style) => style.edition === edition && matches(style))
      }))
      .filter((group) => group.items.length > 0);
  }, [styles, search]);

  if (!request) return null;

  async function importStyle(): Promise<void> {
    const path = importPath.trim();
    if (!path) {
      setError('先填写 .csl 文件的本机路径。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const imported = await api.importCitationStyle(path);
      await reloadStyles();
      await selectStyle(imported.id);
      setImportPath('');
      setNotice(`已导入样式：${imported.name}（只读，可复制为自定义后编辑）`);
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : '导入样式失败');
    } finally {
      setBusy(false);
    }
  }

  async function copyStyle(): Promise<void> {
    if (!detail) return;
    // 许可未知的第三方样式：复制/修改本身没问题，但分发时需要用户自己确认许可。
    const licenseKind = detail.attribution?.license?.kind ?? detail.license?.kind ?? 'unknown';
    if (detail.edition !== 'builtin' && licenseKind === 'unknown') {
      const confirmed = window.confirm(
        '这个样式没有标注许可（可能是无许可或未写明的第三方样式）。\n\n' +
          '复制/修改后仍会保留来源与作者信息，但不会替你把许可变成可用；对外分发前请先确认原样式许可，避免侵权。\n\n' +
          '继续复制吗？'
      );
      if (!confirmed) return;
    }
    setBusy(true);
    setError('');
    try {
      const copied = await api.copyCitationStyle(detail.id);
      await reloadStyles();
      await selectStyle(copied.id);
      setNotice('已复制为自定义样式；原样式作者与许可已一并保留在「来源与署名」里。');
    } catch (copyError) {
      setError(copyError instanceof Error ? copyError.message : '复制样式失败');
    } finally {
      setBusy(false);
    }
  }

  async function saveStyle(): Promise<void> {
    if (!detail || !detail.editable) return;
    setBusy(true);
    setError('');
    try {
      const csl = generatedFromForm
        ? buildCslFromForm(formOptions, nameDraft || detail.title, detail.attribution)
        : cslDraft;
      const updated = await api.updateCitationStyle(detail.id, {
        name: nameDraft.trim() || detail.title,
        csl,
        ...(generatedFromForm ? { formOptions } : {})
      });
      await reloadStyles();
      // 用服务端返回的 attribution 更新本地详情：这样保存后立刻能看到「已修改」，
      // 不用关掉窗口再打开（旧版只更新了 title/csl）。
      setDetail({
        ...detail,
        title: updated.name,
        csl: updated.csl,
        ...(updated.attribution ? { attribution: updated.attribution } : {})
      });
      setCslDraft(updated.csl);
      setNotice(
        updated.attribution?.modified
          ? '已保存样式；来源与署名保留，并标记为「已修改」。'
          : '已保存样式'
      );
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : '保存样式失败');
    } finally {
      setBusy(false);
    }
  }

  async function removeStyle(): Promise<void> {
    if (!detail || !detail.editable) return;
    if (!window.confirm(`删除自定义样式「${detail.title}」？`)) return;
    setBusy(true);
    setError('');
    try {
      await api.deleteCitationStyle(detail.id);
      const list = await reloadStyles();
      const first = list[0];
      if (first) await selectStyle(first.id);
      else {
        setSelectedId('');
        setDetail(null);
      }
      setNotice('已删除样式');
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : '删除样式失败');
    } finally {
      setBusy(false);
    }
  }

  async function finish(): Promise<void> {
    if (!request || busy) return;
    setBusy(true);
    try {
      await api.completeWordAddinRequest(request.id, {});
    } catch {
      // 已处理/超时：忽略。
    } finally {
      setBusy(false);
      clearRequest();
    }
  }

  async function cancel(): Promise<void> {
    if (!request || busy) return;
    setBusy(true);
    try {
      await api.cancelWordAddinRequest(request.id);
    } catch {
      // 忽略。
    } finally {
      setBusy(false);
      clearRequest();
    }
  }

  const editable = detail?.editable ?? false;
  const circledSample = ['①', '②', '③', '④'];
  const numberSample = (value: number): string => {
    if (formOptions.numberStyle === 'circled') return circledSample[value - 1] ?? String(value);
    if (formOptions.numberStyle === 'none') return '';
    const [open, close] =
      formOptions.numberStyle === 'parens'
        ? ['(', ')']
        : formOptions.numberStyle === 'plain'
          ? ['', '']
          : ['[', ']'];
    return `${open}${value}${close}`;
  };
  const exampleMulti =
    formOptions.numberStyle === 'none'
      ? '（正文不显示序号）'
      : formOptions.collapseRanges
        ? `${numberSample(1)}, ${numberSample(2)}-${numberSample(4)}`
        : `${numberSample(1)}, ${numberSample(2)}`;
  const sampleHint = `${numberStyleSample(formOptions.numberStyle)}${
    formOptions.numberSuperscript ? '（上标）' : ''
  }`;
  /** 参考文献序号示例（与正文序号独立设置）。 */
  const bibliographySample = (value: number): string => {
    if (formOptions.bibliographyNumberStyle === 'parens') return `(${value})`;
    if (formOptions.bibliographyNumberStyle === 'plain') return String(value);
    if (formOptions.bibliographyNumberStyle === 'none') return '';
    return `[${value}]`;
  };
  const bibliographyExample =
    formOptions.bibliographyNumberStyle === 'none'
      ? '（参考文献条目不编号）'
      : `${bibliographySample(1)}${formOptions.bibliographyNumberSpace ? ' ' : ''}示例作者甲…`;

  return (
    <div className="kr-modal-backdrop">
      <div
        className="kr-modal kr-word-pick kr-word-citation-styles"
        role="dialog"
        aria-modal="true"
        aria-label="Word 引用样式库"
      >
        <header className="kr-cs__head">
          <div>
            <h2>引用样式库</h2>
          </div>
        </header>

        <div className="kr-cs__layout">
          <aside className="kr-cs__sidebar">
            <input
              className="kr-cs__search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索样式名…"
              aria-label="搜索样式"
            />
            <div className="kr-cs__list" role="listbox" aria-label="样式列表">
              {grouped.map((group) => (
                <div key={group.edition} className="kr-cs__group">
                  <div className="kr-cs__group-title">
                    {group.label}
                    <span className="kr-cs__count">{group.items.length}</span>
                  </div>
                  {group.items.map((style) => (
                    <button
                      key={style.id}
                      type="button"
                      className={`kr-cs__item${selectedId === style.id ? ' is-active' : ''}`}
                      onClick={() => void selectStyle(style.id)}
                      title={style.title}
                    >
                      <span className="kr-cs__item-title">{style.title}</span>
                      <span className="kr-cs__item-meta">
                        {FORMAT_LABEL[style.citationFormat]} · {EDITION_LABEL[style.edition]}
                        {style.editable ? '' : ' · 只读'}
                      </span>
                    </button>
                  ))}
                </div>
              ))}
              {grouped.length === 0 ? (
                <p className="kr-cs__hint">
                  {styles.length === 0 ? '尚未导入引用样式，请在下方导入 .csl 文件。' : '没有匹配的样式。'}
                </p>
              ) : null}
            </div>

            <div className="kr-cs__import">
              <span className="kr-cs__field-label">导入 .csl 文件（本机路径）</span>
              <input
                value={importPath}
                onChange={(event) => setImportPath(event.target.value)}
                placeholder="例如 D:\styles\my-style.csl"
                spellCheck={false}
              />
              <button type="button" onClick={() => void importStyle()} disabled={busy}>
                导入样式
              </button>
              <p className="kr-cs__hint">导入后只读；需要修改时点右侧「复制为自定义」。</p>
            </div>
          </aside>

          <main className="kr-cs__main">
            {detail ? (
              <>
                <section className="kr-cs__card kr-cs__style-head">
                  <div className="kr-cs__style-title">
                    <h3>{detail.title}</h3>
                    <div className="kr-cs__badges">
                      <span className="kr-cs__badge">{FORMAT_LABEL[detail.citationFormat]}</span>
                      <span className="kr-cs__badge">{EDITION_LABEL[detail.edition]}</span>
                      <span className="kr-cs__badge">
                        {detail.defaultLocale === 'zh-CN' ? '中文' : detail.defaultLocale}
                      </span>
                    </div>
                  </div>
                  <div className="kr-cs__style-actions">
                    {!editable ? (
                      <button type="button" className="kr-cs__primary" onClick={() => void copyStyle()} disabled={busy}>
                        复制为自定义
                      </button>
                    ) : (
                      <>
                        <button type="button" className="kr-cs__primary" onClick={() => void saveStyle()} disabled={busy}>
                          保存
                        </button>
                        <button type="button" onClick={() => void removeStyle()} disabled={busy}>
                          删除
                        </button>
                      </>
                    )}
                  </div>
                </section>

                {/* 预览放在表单上方并吸顶：改任何字段都能直接看到效果，不用滚到底。 */}
                <section className="kr-cs__card kr-cs__preview-card">
                  <h4 className="kr-cs__card-title">实时预览（2 条中文 + 1 条英文示例文献）</h4>
                  {preview ? (
                    <div className="kr-cs__preview">
                      <p>
                        <strong>正文引文：</strong>
                        {preview.citations.map((entry, index) => (
                          <span key={index}>
                            {index > 0 ? '  ·  ' : ''}
                            <span
                              dangerouslySetInnerHTML={{
                                __html: sanitizePreviewHtml(
                                  preview.citationsHtml?.[index] ?? entry
                                )
                              }}
                            />
                          </span>
                        ))}
                      </p>
                      <ol>
                        {preview.bibliography.map((entry, index) => (
                          <li key={index}>
                            <span
                              dangerouslySetInnerHTML={{
                                __html: sanitizePreviewHtml(
                                  preview.bibliographyHtml?.[index] ?? entry
                                )
                              }}
                            />
                          </li>
                        ))}
                      </ol>
                    </div>
                  ) : (
                    <p className="kr-cs__hint">编辑字段或 CSL 后，这里会显示引文与参考文献的效果。</p>
                  )}
                </section>

                <section className="kr-cs__card">
                  <AttributionCard detail={detail} onOpenExternal={onOpenExternal} />
                </section>

                <section className="kr-cs__card">
                  <div className="kr-cs__tabs" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={editorTab === 'form'}
                      className={editorTab === 'form' ? 'is-active' : ''}
                      onClick={() => setEditorTab('form')}
                    >
                      可视化字段
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={editorTab === 'csl'}
                      className={editorTab === 'csl' ? 'is-active' : ''}
                      onClick={() => {
                        setEditorTab('csl');
                        setGeneratedFromForm(false);
                      }}
                    >
                      高级 CSL
                    </button>
                  </div>

                  {editorTab === 'form' ? (
                    editable ? (
                      <div className="kr-cs__form">
                        <fieldset className="kr-cs__fieldset">
                          <legend>① 引文（正文里显示成什么样）</legend>
                          <div className="kr-cs__grid">
                            <Field label="引文体系">
                              <select
                                value={formOptions.citationFormat}
                                onChange={(event) =>
                                  setFormField(
                                    'citationFormat',
                                    event.target.value as CitationStyleFormOptions['citationFormat']
                                  )
                                }
                              >
                                <option value="numeric">数字序号（[1]）</option>
                                <option value="author-date">作者-年（张三，2020）</option>
                                <option value="note">注释体（脚注里写全）</option>
                              </select>
                            </Field>
                            <Field label="正文引文序号" hint={`示例：${sampleHint}`}>
                              <select
                                value={formOptions.numberStyle}
                                onChange={(event) =>
                                  setFormField(
                                    'numberStyle',
                                    event.target.value as CitationStyleFormOptions['numberStyle']
                                  )
                                }
                              >
                                <option value="brackets">方括号 [1]</option>
                                <option value="parens">圆括号 (1)</option>
                                <option value="plain">纯数字 1</option>
                                <option value="circled">带圈 ①</option>
                                <option value="none">无序号</option>
                              </select>
                            </Field>
                            <Field label="多篇引文分隔符" hint="如 , 或 ;">
                              <input
                                value={formOptions.numberDelimiter}
                                maxLength={4}
                                onChange={(event) => setFormField('numberDelimiter', event.target.value)}
                              />
                            </Field>
                            <Field label="页码前缀" hint="如「: 」显示为 [1]: 15">
                              <input
                                value={formOptions.locatorPrefix}
                                maxLength={4}
                                onChange={(event) => setFormField('locatorPrefix', event.target.value)}
                              />
                            </Field>
                          </div>
                          <div className="kr-cs__checks">
                            <label className="kr-cs__check">
                              <input
                                type="checkbox"
                                checked={formOptions.numberSuperscript}
                                disabled={formOptions.citationFormat !== 'numeric'}
                                onChange={(event) =>
                                  setFormField('numberSuperscript', event.target.checked)
                                }
                              />
                              <span>序号作为上标（角标）</span>
                            </label>
                            <label className="kr-cs__check">
                              <input
                                type="checkbox"
                                checked={formOptions.collapseRanges}
                                onChange={(event) => setFormField('collapseRanges', event.target.checked)}
                              />
                              <span>连续序号合并（1-3 而不是 1,2,3）</span>
                            </label>
                          </div>
                          <p className="kr-cs__example">
                            正文示例：{exampleMulti}
                            {formOptions.numberSuperscript ? '（上标）' : ''}
                            {formOptions.citationFormat === 'numeric' ? '（多篇引用时）' : ''}
                          </p>
                        </fieldset>

                        <fieldset className="kr-cs__fieldset">
                          <legend>② 作者</legend>
                          <div className="kr-cs__grid">
                            <Field label="姓名格式">
                              <select
                                value={formOptions.authorForm}
                                onChange={(event) =>
                                  setFormField(
                                    'authorForm',
                                    event.target.value as CitationStyleFormOptions['authorForm']
                                  )
                                }
                              >
                                <option value="long">全名（张三）</option>
                                <option value="short">只写姓氏</option>
                              </select>
                            </Field>
                            <Field label="姓名顺序">
                              <select
                                value={formOptions.nameOrder}
                                onChange={(event) =>
                                  setFormField(
                                    'nameOrder',
                                    event.target.value as CitationStyleFormOptions['nameOrder']
                                  )
                                }
                              >
                                <option value="family-given">姓在前（张三 / Smith J.）</option>
                                <option value="given-family">名在前（John Smith）</option>
                              </select>
                            </Field>
                            <Field label="作者分隔符" hint="中文常用「，」，英文「, 」">
                              <input
                                value={formOptions.delimiter}
                                maxLength={4}
                                onChange={(event) => setFormField('delimiter', event.target.value)}
                              />
                            </Field>
                            <Field label="缩写阈值（0=不缩写）" hint="作者数达到该值后写「等」">
                              <input
                                type="number"
                                min={0}
                                max={20}
                                value={formOptions.etAlMin}
                                onChange={(event) => setFormField('etAlMin', Number(event.target.value))}
                              />
                            </Field>
                            <Field label="缩写时保留几位">
                              <input
                                type="number"
                                min={1}
                                max={10}
                                value={formOptions.etAlUseFirst}
                                onChange={(event) => setFormField('etAlUseFirst', Number(event.target.value))}
                              />
                            </Field>
                            <Field label="多位作者连接词">
                              <select
                                value={formOptions.and}
                                onChange={(event) =>
                                  setFormField(
                                    'and',
                                    event.target.value as CitationStyleFormOptions['and']
                                  )
                                }
                              >
                                <option value="text">文字（和 / and）</option>
                                <option value="symbol">符号（&amp;）</option>
                                <option value="none">无连接词（只用分隔符）</option>
                              </select>
                            </Field>
                          </div>
                          <p className="kr-cs__example">
                            作者示例：张三，李四，王五，等（或 Smith J., Brown A., et al.）
                          </p>
                        </fieldset>

                        <fieldset className="kr-cs__fieldset">
                          <legend>③ 标题与文献信息</legend>
                          <div className="kr-cs__grid">
                            <Field label="标题大小写">
                              <select
                                value={formOptions.titleCase}
                                onChange={(event) =>
                                  setFormField(
                                    'titleCase',
                                    event.target.value as CitationStyleFormOptions['titleCase']
                                  )
                                }
                              >
                                <option value="none">保持原样（中文推荐）</option>
                                <option value="title">标题式（Title Case）</option>
                                <option value="sentence">句子式（Sentence case）</option>
                              </select>
                            </Field>
                          </div>
                          <div className="kr-cs__checks">
                            <label className="kr-cs__check">
                              <input
                                type="checkbox"
                                checked={formOptions.titleItalic}
                                onChange={(event) => setFormField('titleItalic', event.target.checked)}
                              />
                              <span>标题斜体</span>
                            </label>
                            <label className="kr-cs__check">
                              <input
                                type="checkbox"
                                checked={formOptions.containerItalic}
                                onChange={(event) => setFormField('containerItalic', event.target.checked)}
                              />
                              <span>期刊名 / 书名斜体</span>
                            </label>
                            <label className="kr-cs__check">
                              <input
                                type="checkbox"
                                checked={formOptions.showVolumeIssuePages}
                                onChange={(event) =>
                                  setFormField('showVolumeIssuePages', event.target.checked)
                                }
                              />
                              <span>显示卷、期、页码</span>
                            </label>
                            <label className="kr-cs__check">
                              <input
                                type="checkbox"
                                checked={formOptions.showPublisher}
                                onChange={(event) => setFormField('showPublisher', event.target.checked)}
                              />
                              <span>显示出版地、出版社</span>
                            </label>
                            <label className="kr-cs__check">
                              <input
                                type="checkbox"
                                checked={formOptions.showDoi}
                                onChange={(event) => setFormField('showDoi', event.target.checked)}
                              />
                              <span>显示 DOI</span>
                            </label>
                          </div>
                        </fieldset>

                        <fieldset className="kr-cs__fieldset">
                          <legend>④ 参考文献表</legend>
                          <div className="kr-cs__grid">
                            <Field label="排序">
                              <select
                                value={formOptions.sort}
                                onChange={(event) =>
                                  setFormField(
                                    'sort',
                                    event.target.value as CitationStyleFormOptions['sort']
                                  )
                                }
                              >
                                <option value="citation">按正文引用顺序</option>
                                <option value="author">按作者字母顺序</option>
                              </select>
                            </Field>
                            <Field label="条目间距（空行数）">
                              <input
                                type="number"
                                min={0}
                                max={4}
                                value={formOptions.entrySpacing}
                                onChange={(event) =>
                                  setFormField('entrySpacing', Number(event.target.value))
                                }
                              />
                            </Field>
                            <Field label="参考文献序号" hint={`示例：${bibliographyExample}`}>
                              <select
                                value={formOptions.bibliographyNumberStyle}
                                onChange={(event) =>
                                  setFormField(
                                    'bibliographyNumberStyle',
                                    event.target
                                      .value as CitationStyleFormOptions['bibliographyNumberStyle']
                                  )
                                }
                              >
                                <option value="none">无序号</option>
                                <option value="brackets">方括号 [1]</option>
                                <option value="parens">圆括号 (1)</option>
                                <option value="plain">纯数字 1</option>
                              </select>
                            </Field>
                          </div>
                          <div className="kr-cs__checks">
                            <label className="kr-cs__check">
                              <input
                                type="checkbox"
                                checked={formOptions.hangingIndent}
                                onChange={(event) => setFormField('hangingIndent', event.target.checked)}
                              />
                              <span>悬挂缩进</span>
                            </label>
                            <label className="kr-cs__check">
                              <input
                                type="checkbox"
                                checked={formOptions.bibliographyNumberSpace}
                                disabled={formOptions.bibliographyNumberStyle === 'none'}
                                onChange={(event) =>
                                  setFormField('bibliographyNumberSpace', event.target.checked)
                                }
                              />
                              <span>序号后空一格（[1] 作者…）</span>
                            </label>
                          </div>
                        </fieldset>

                        <fieldset className="kr-cs__fieldset">
                          <legend>⑤ 术语（中文 / 英文分开）</legend>
                          <Field
                            label="默认术语语言"
                            hint={
                              formOptions.locale === 'auto'
                                ? '按每条文献的中英文自动取下面两列的写法（中文文献用「和」、英文文献用「and」）'
                                : '整份样式统一用这一种语言的术语'
                            }
                          >
                            <select
                              value={formOptions.locale}
                              onChange={(event) =>
                                setFormField(
                                  'locale',
                                  event.target.value as CitationStyleFormOptions['locale']
                                )
                              }
                            >
                              <option value="zh-CN">中文</option>
                              <option value="en-US">English</option>
                              <option value="auto">自动（按每条文献的中英文）</option>
                            </select>
                          </Field>
                          <div className="kr-cs__terms">
                            <span className="kr-cs__terms-head" />
                            <span className="kr-cs__terms-head">中文写法</span>
                            <span className="kr-cs__terms-head">English</span>
                            {(
                              [
                                ['etAlZh', 'etAlEn', '作者缩写（et al.）'],
                                ['andZh', 'andEn', '作者连接词'],
                                ['editorZh', 'editorEn', '主编'],
                                ['editionZh', 'editionEn', '版本'],
                                ['noDateZh', 'noDateEn', '无日期']
                              ] as Array<[keyof CitationStyleTerms, keyof CitationStyleTerms, string]>
                            ).map(([zhKey, enKey, label]) => (
                              <TermRow
                                key={zhKey}
                                label={label}
                                zh={formOptions.terms[zhKey]}
                                en={formOptions.terms[enKey]}
                                onChangeZh={(value) => setTerm(zhKey, value)}
                                onChangeEn={(value) => setTerm(enKey, value)}
                              />
                            ))}
                          </div>
                          <p className="kr-cs__hint">
                            「自动」时中文文献用左列、英文文献用右列；语言按题录文字判断（中文标题、
                            作者或刊名任一为中文即算中文文献）。
                          </p>
                        </fieldset>
                        <p className="kr-cs__hint">
                          修改字段会立即重新生成 CSL 并刷新下方预览；需要精细控制时切到「高级 CSL」。
                        </p>
                      </div>
                    ) : (
                      <p className="kr-cs__hint">
                        该样式只读（{EDITION_LABEL[detail.edition]}），可视化字段需要先
                        「复制为自定义」。当前显示的是它的 CSL 源。
                      </p>
                    )
                  ) : null}

                  {editorTab === 'csl' || !editable ? (
                    <label className="kr-cs__csl">
                      <span className="kr-cs__field-label">CSL 源（高级编辑）</span>
                      <textarea
                        value={cslDraft}
                        onChange={(event) => {
                          setCslDraft(event.target.value);
                          setGeneratedFromForm(false);
                          void refreshPreview(event.target.value);
                        }}
                        readOnly={!editable}
                        rows={16}
                        spellCheck={false}
                      />
                    </label>
                  ) : null}
                </section>
              </>
            ) : (
              <p className="kr-cs__hint">从左侧选择一个样式。</p>
            )}
          </main>
        </div>

        {notice ? <p className="kr-word-typeset__notice">{notice}</p> : null}
        {error ? <p className="kr-modal__error">{error}</p> : null}

        <footer className="kr-cs__footer">
          <button type="button" onClick={() => void cancel()} disabled={busy}>
            关闭
          </button>
          <button type="button" className="kr-cs__primary" onClick={() => void finish()} disabled={busy}>
            完成
          </button>
        </footer>
      </div>
    </div>
  );
}

function TermRow({
  label,
  zh,
  en,
  onChangeZh,
  onChangeEn
}: {
  label: string;
  zh: string;
  en: string;
  onChangeZh: (value: string) => void;
  onChangeEn: (value: string) => void;
}): JSX.Element {
  return (
    <>
      <span className="kr-cs__terms-label">{label}</span>
      <input value={zh} maxLength={20} onChange={(event) => onChangeZh(event.target.value)} />
      <input value={en} maxLength={20} onChange={(event) => onChangeEn(event.target.value)} />
    </>
  );
}
