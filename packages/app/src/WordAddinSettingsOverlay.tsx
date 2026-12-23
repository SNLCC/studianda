import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import type { ApiClient } from '@studianda/api-client';
import type { CitationStyleOption, WordAddinPickRequest } from '@studianda/shared';
import { CitationStylePicker, splitCitationPreview } from './CitationStylePicker.js';

const DEFAULT_POLL_MS = 400;

const LOCALE_LABELS: Record<string, string> = {
  'zh-CN': '中文（简体）',
  'en-US': 'English (US)'
};

function localeLabel(locale: string): string {
  return LOCALE_LABELS[locale] ?? locale;
}

/**
 * Word「更新引用」→ 文档设置面板（M3 第二阶段）。
 *
 * 加载项把文档当前样式/语言/引用到的文献带上来，这里负责重 UI：换样式、搜样式、
 * 语言、看换完之后的引文与参考文献长什么样；确认后写回请求，Word 再按新设置重排全文。
 */
export function WordAddinSettingsOverlay({
  api,
  pollIntervalMs = DEFAULT_POLL_MS,
  onRequestActive
}: {
  api: ApiClient;
  pollIntervalMs?: number;
  /** 面板拿到请求/结束请求时通知宿主（独立小窗据此切换标题/自动关闭）。 */
  onRequestActive?: (active: boolean) => void;
}): JSX.Element | null {
  const [request, setRequest] = useState<WordAddinPickRequest | null>(null);
  const [styles, setStyles] = useState<CitationStyleOption[]>([]);
  const [styleId, setStyleId] = useState('');
  const [locale, setLocale] = useState('');
  const [citationFormat, setCitationFormat] = useState<'follow' | 'superscript' | 'normal'>('follow');
  const [useJournalAbbreviations, setUseJournalAbbreviations] = useState(false);
  const [preview, setPreview] = useState<{ citation: string; entry: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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
    setStyles([]);
    setPreview(null);
    setError('');
  }

  useEffect(() => {
    let cancelled = false;

    async function tick(): Promise<void> {
      try {
        const pending = await api.listWordAddinRequests('pending');
        if (cancelled) return;
        const next = pending.find((entry) => entry.kind === 'document-settings') ?? null;
        if (!next) {
          if (activeIdRef.current) clearRequest();
          return;
        }
        if (activeIdRef.current === next.id) return;
        activeIdRef.current = next.id;
        setRequest(next);
        requestActiveRef.current?.(true);
        setError('');
        setStyleId(next.styleId);
        setLocale(next.locale ?? '');
        setCitationFormat(next.citationFormat ?? 'follow');
        setUseJournalAbbreviations(next.useJournalAbbreviations === true);
        const styleOptions = await api.listCitationStyles();
        if (cancelled || activeIdRef.current !== next.id) return;
        setStyles(styleOptions);
        const preferredStyle =
          styleOptions.find((style) => style.id === next.styleId) ?? styleOptions[0];
        setStyleId(preferredStyle?.id ?? '');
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

  const documentIds = request?.documentIds ?? [];
  const documentKey = documentIds.join('|');
  const selectedStyle = styles.find((style) => style.id === styleId) ?? null;
  /** 所有样式出现过的语言：当前样式不支持的置灰，而不是从列表里消失。 */
  const allLocales = useMemo(() => {
    const locales = new Set<string>();
    for (const style of styles) {
      locales.add(style.defaultLocale);
      for (const value of style.locales) locales.add(value);
    }
    return [...locales].sort((left, right) => left.localeCompare(right));
  }, [styles]);

  // 换到不支持当前语言的样式时，语言回到“样式默认”，避免请求里带着不支持的组合。
  // 「自动」不是具体语言，不受样式 locales 限制。
  useEffect(() => {
    if (!selectedStyle || !locale || locale === 'auto') return;
    if (!selectedStyle.locales.includes(locale)) setLocale('');
  }, [selectedStyle, locale]);

  // 换样式/换语言后，用文档里真实引用顺序渲染一小段，确认前就能看出效果。
  useEffect(() => {
    if (!request || !request.documentIds || request.documentIds.length === 0) return;
    let cancelled = false;
    api
      .renderCitations({
        styleId,
        documentIds: request.documentIds,
        ...(locale ? { locale } : {}),
        useJournalAbbreviations
      })
      .then((rendered) => {
        if (cancelled) return;
        setPreview(
          splitCitationPreview(
            rendered.citations[0]?.citationText ?? '',
            rendered.bibliography[0]?.text ?? ''
          )
        );
      })
      .catch(() => {
        if (!cancelled) setPreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [api, request, styleId, locale, documentKey, useJournalAbbreviations]);

  if (!request) return null;

  async function submit(): Promise<void> {
    if (!request || busy) return;
    if (!selectedStyle) {
      setError('尚未选择可用的引用样式。请先在 Word 的「引用样式库」导入 .csl 文件，再回到这里选择样式。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.completeWordAddinRequest(request.id, {
        styleId,
        locale,
        citationFormat,
        useJournalAbbreviations
      });
      clearRequest();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : '更新失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  async function cancel(): Promise<void> {
    if (!request || busy) return;
    setBusy(true);
    try {
      await api.cancelWordAddinRequest(request.id);
    } catch {
      // 请求已过期/核心重启时取消也会失败，直接关掉面板即可。
    } finally {
      setBusy(false);
      clearRequest();
    }
  }

  return (
    <div className="kr-modal-backdrop">
      <div
        className="kr-modal kr-word-pick kr-word-settings"
        role="dialog"
        aria-modal="true"
        aria-label="Word 文档引用设置"
      >
        <p className="kr-muted">
          全文 {request.citationCount ?? documentIds.length} 处引用 ·{' '}
          {documentIds.length} 篇文献。改完样式或语言后按「应用到全文」，Word
          会重排所有引文和参考文献。
        </p>

        {request.noteStyle ? (
          <p className="kr-muted">
            注释位置：{request.noteTarget === 'endnote' ? '尾注' : '脚注'}
            （暂不支持在这里切换；如需换位置请用新文档插入）
          </p>
        ) : (
          <p className="kr-muted">
            当前文档是正文内联样式（引文在正文上标）。选择注释体样式后点「应用到全文」会把全文引文转换成脚注/尾注，可一次 Ctrl+Z 撤销。
          </p>
        )}

        <fieldset className="kr-word-pick__styles">
          <legend>引用样式</legend>
          {styles.length === 0 ? (
            <p className="kr-muted" role="status">
              尚未导入引用样式。请先在 Word 的「引用样式库」导入 .csl 文件，再回到这里选择样式。
            </p>
          ) : null}
          <CitationStylePicker
            styles={styles}
            value={styleId}
            onChange={setStyleId}
            disableNoteStyles={false}
            disableInTextStyles={false}
          />
        </fieldset>

        <p className="kr-word-pick__style-hint">
          文档内引文共用一个样式：按「应用到全文」后，此前用其他样式插入的引文也会统一成这里选的样式。
        </p>

        {request.hasCitations === true &&
        selectedStyle &&
        (selectedStyle.noteStyle === true) !== (request.noteStyle === true) ? (
          <p className="kr-word-pick__style-hint">
            注意：这会切换引用体系，把全文 {request.citationCount ?? documentIds.length} 处引文整体转换成
            {selectedStyle.noteStyle ? '脚注/尾注' : '正文内联'}（可一次 Ctrl+Z 撤销）。
          </p>
        ) : null}

        <div className="kr-word-settings__row">
          <label className="kr-word-settings__locale">
            <span>语言（术语/缩写随语言变化）</span>
            <select
              value={locale}
              onChange={(event) => setLocale(event.target.value)}
              aria-label="引用语言"
            >
              <option value="">
                样式默认（{selectedStyle ? localeLabel(selectedStyle.defaultLocale) : '自动'}）
              </option>
              <option value="auto">
                自动（按每条文献的语言）
              </option>
              {allLocales.map((value) => {
                const supported = selectedStyle?.locales.includes(value) ?? false;
                return (
                  <option key={value} value={value} disabled={!supported}>
                    {localeLabel(value)}
                    {supported ? '' : '（该样式不支持）'}
                  </option>
                );
              })}
            </select>
          </label>

          {!request.noteStyle && selectedStyle?.citationFormat === 'numeric' ? (
            <label className="kr-word-settings__locale">
              <span>序号样式</span>
              <select
                value={citationFormat}
                onChange={(event) =>
                  setCitationFormat(event.target.value as 'follow' | 'superscript' | 'normal')
                }
                aria-label="序号样式"
              >
                <option value="follow">跟随样式</option>
                <option value="superscript">上标</option>
                <option value="normal">普通（不缩上标）</option>
              </select>
            </label>
          ) : null}
        </div>

        {locale === 'auto' ? (
          <p className="kr-word-pick__style-hint">
            自动：按每条文献的「题录语言」（未设置时按标题/作者等文字判断）选择中文/英文术语；
            引用样式需要是「自动术语语言」模式，普通样式仍按样式默认语言。
          </p>
        ) : null}

        <label className="kr-word-pick__auto-bib">
          <input
            type="checkbox"
            checked={useJournalAbbreviations}
            onChange={(event) => setUseJournalAbbreviations(event.target.checked)}
          />
          <span>使用期刊缩写（按勘读「设置 → 期刊缩写」里的对照；关闭时显示期刊全名）</span>
        </label>

        {preview ? (
          <div className="kr-word-pick__preview kr-word-settings__preview">
            <p>
              <span className="kr-word-pick__selected-label">正文引文：</span>
              {preview.citation || '—'}
            </p>
            <p>
              <span className="kr-word-pick__selected-label">参考文献：</span>
              {preview.entry || '—'}
            </p>
          </div>
        ) : null}

        {error ? <p className="kr-modal__error">{error}</p> : null}

        <div className="kr-modal__actions">
          <button type="button" onClick={() => void cancel()} disabled={busy}>
            取消
          </button>
          <button type="button" onClick={() => void submit()} disabled={busy || !selectedStyle}>
            应用到全文
          </button>
        </div>
      </div>
    </div>
  );
}
