import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import type { ApiClient } from '@studianda/api-client';
import type { WordAddinPickRequest } from '@studianda/shared';

const DEFAULT_POLL_MS = 400;
const SETTINGS_KEY = 'citation.journal_abbreviations';

interface AbbreviationRow {
  full: string;
  abbreviation: string;
}

function rowsFromSetting(raw: string | undefined): AbbreviationRow[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
    return Object.entries(parsed as Record<string, unknown>)
      .filter(([, value]) => typeof value === 'string')
      .map(([full, abbreviation]) => ({ full, abbreviation: abbreviation as string }));
  } catch {
    return [];
  }
}

function rowsToSetting(rows: AbbreviationRow[]): string {
  const map: Record<string, string> = {};
  for (const row of rows) {
    const full = row.full.trim();
    if (!full) continue;
    map[full] = row.abbreviation.trim();
  }
  return JSON.stringify(map);
}

/**
 * Word「期刊缩写」面板（插件里的独立入口）。
 *
 * 两件事：
 * 1. 本文件是否在引文里用缩写（写回文档变量，Word 立即重排引文）；
 * 2. 维护「期刊全名 = 缩写」对照表（存在勘读全局设置里，与「设置 → 期刊缩写」同一份）。
 *
 * 不内置任何缩写表：避免维护负担与许可问题，用户只填自己需要的期刊。
 */
export function WordAddinJournalOverlay({
  api,
  pollIntervalMs = DEFAULT_POLL_MS,
  onRequestActive
}: {
  api: ApiClient;
  pollIntervalMs?: number;
  onRequestActive?: (active: boolean) => void;
}): JSX.Element | null {
  const [request, setRequest] = useState<WordAddinPickRequest | null>(null);
  const [useAbbreviations, setUseAbbreviations] = useState(false);
  const [rows, setRows] = useState<AbbreviationRow[]>([]);
  const [storedRows, setStoredRows] = useState<AbbreviationRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [filter, setFilter] = useState('');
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
    setLoaded(false);
  }

  useEffect(() => {
    let cancelled = false;
    async function tick(): Promise<void> {
      try {
        const pending = await api.listWordAddinRequests('pending');
        if (cancelled) return;
        const next = pending.find((entry) => entry.kind === 'journal-abbreviations') ?? null;
        if (!next) {
          if (activeIdRef.current) clearRequest();
          return;
        }
        if (activeIdRef.current === next.id) return;
        activeIdRef.current = next.id;
        setRequest(next);
        requestActiveRef.current?.(true);
        setUseAbbreviations(next.useJournalAbbreviations === true);
        setFilter('');
        setError('');
        setNotice('');
        const settings = await api.getSettings();
        if (cancelled) return;
        const stored = rowsFromSetting(settings[SETTINGS_KEY]);
        setStoredRows(stored);
        setRows(stored);
        setLoaded(true);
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

  const dirty = useMemo(
    () => rowsToSetting(rows) !== rowsToSetting(storedRows),
    [rows, storedRows]
  );

  const visibleRows = useMemo(() => {
    const keyword = filter.trim().toLowerCase();
    if (!keyword) return rows.map((row, index) => ({ row, index }));
    return rows
      .map((row, index) => ({ row, index }))
      .filter(
        ({ row }) =>
          row.full.toLowerCase().includes(keyword) ||
          row.abbreviation.toLowerCase().includes(keyword)
      );
  }, [rows, filter]);

  if (!request) return null;

  function updateRow(index: number, patch: Partial<AbbreviationRow>): void {
    setRows((current) =>
      current.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row))
    );
    setNotice('');
  }

  function removeRow(index: number): void {
    setRows((current) => current.filter((_, rowIndex) => rowIndex !== index));
    setNotice('');
  }

  async function saveTable(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api.updateSettings({ [SETTINGS_KEY]: rowsToSetting(rows) });
      const cleaned = rows.filter((row) => row.full.trim());
      setStoredRows(cleaned);
      setRows(cleaned);
      setNotice(`已保存 ${cleaned.length} 条期刊缩写（全局设置，勘读与其他文档共用）。`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : '保存期刊缩写失败');
    } finally {
      setBusy(false);
    }
  }

  async function apply(): Promise<void> {
    if (!request || busy) return;
    setBusy(true);
    setError('');
    try {
      if (dirty) await api.updateSettings({ [SETTINGS_KEY]: rowsToSetting(rows) });
      await api.completeWordAddinRequest(request.id, {
        useJournalAbbreviations: useAbbreviations
      });
      clearRequest();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : '应用失败，请重试');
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
      // 已处理/已过期：忽略。
    } finally {
      setBusy(false);
      clearRequest();
    }
  }

  return (
    <div className="kr-modal-backdrop">
      <div
        className="kr-modal kr-word-pick kr-word-journal"
        role="dialog"
        aria-modal="true"
        aria-label="Word 期刊缩写"
      >
        <h2>期刊缩写</h2>
        <p className="kr-muted">
          「使用期刊缩写」只影响当前文档：打开后 Word 会把**本插件插入的引文与参考文献表**里的期刊名
          替换成下面表格里的缩写；关闭则显示期刊全名。正文里你自己手写的文字（包括手写的期刊名）
          不会被替换。缩写对照表是全局的，跟「勘读 → 设置 → 期刊缩写」是同一份（设置页入口后续会移除）。
        </p>

        <label className="kr-word-journal__toggle">
          <input
            type="checkbox"
            checked={useAbbreviations}
            onChange={(event) => setUseAbbreviations(event.target.checked)}
          />
          <span>本文档的引文使用期刊缩写</span>
        </label>

        {!loaded ? (
          <p className="kr-word-journal__hint">正在读取期刊缩写…</p>
        ) : (
          <>
            <div className="kr-word-journal__toolbar">
              <input
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder="搜索期刊全名或缩写…"
                aria-label="搜索期刊缩写"
              />
              <button
                type="button"
                onClick={() => setRows((current) => [...current, { full: '', abbreviation: '' }])}
              >
                新增一行
              </button>
              <button type="button" onClick={() => void saveTable()} disabled={busy || !dirty}>
                保存对照表
              </button>
            </div>

            <div className="kr-word-journal__table" role="table" aria-label="期刊缩写对照表">
              <div className="kr-word-journal__head" role="row">
                <span role="columnheader">期刊全名</span>
                <span role="columnheader">缩写</span>
                <span role="columnheader" aria-label="操作" />
              </div>
              {visibleRows.map(({ row, index }) => (
                <div className="kr-word-journal__row" role="row" key={index}>
                  <input
                    role="cell"
                    value={row.full}
                    onChange={(event) => updateRow(index, { full: event.target.value })}
                    placeholder="例如 Journal of Documentation"
                    spellCheck={false}
                  />
                  <input
                    role="cell"
                    value={row.abbreviation}
                    onChange={(event) => updateRow(index, { abbreviation: event.target.value })}
                    placeholder="例如 J. Doc."
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    className="kr-word-journal__remove"
                    onClick={() => removeRow(index)}
                    aria-label={`删除第 ${index + 1} 行`}
                  >
                    删除
                  </button>
                </div>
              ))}
              {rows.length === 0 ? (
                <p className="kr-word-journal__hint">
                  还没有对照表。点「新增一行」填写；也可以稍后在勘读设置里维护。
                </p>
              ) : visibleRows.length === 0 ? (
                <p className="kr-word-journal__hint">没有匹配的期刊。</p>
              ) : null}
            </div>
            <p className="kr-word-journal__hint">
              共 {rows.length} 条。空行不保存；缩写可留空表示不替换。不内置缩写表，避免维护与许可问题。
            </p>
          </>
        )}

        {dirty ? <p className="kr-word-typeset__notice">对照表有未保存的修改，点「应用到本文档」会一起保存。</p> : null}
        {notice ? <p className="kr-word-typeset__notice">{notice}</p> : null}
        {error ? <p className="kr-modal__error">{error}</p> : null}

        <div className="kr-modal__actions">
          <button type="button" onClick={() => void cancel()} disabled={busy}>
            取消
          </button>
          <button type="button" onClick={() => void apply()} disabled={busy}>
            应用到本文档
          </button>
        </div>
      </div>
    </div>
  );
}
