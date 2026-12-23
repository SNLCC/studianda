import { useEffect, useRef, useState, type JSX } from 'react';
import type { ApiClient } from '@studianda/api-client';
import type { WordAddinAuditCitation, WordAddinPickRequest } from '@studianda/shared';

type AuditDocument = Awaited<ReturnType<ApiClient['getDocument']>>;

const DEFAULT_POLL_MS = 400;

interface AuditRow {
  citation: WordAddinAuditCitation;
  document: AuditDocument | null;
}

function documentMeta(document: AuditDocument | null): string {
  if (!document) return '';
  const parts = [document.name, document.author, document.year].map((value) =>
    String(value ?? '').trim()
  );
  return parts.filter(Boolean).join(' · ');
}

/**
 * Word「文档引用审计」面板（M3）。
 *
 * 加载项把文档里每条引文的位置/标签带上来，这里补上文献题录做一张清单：
 * 缺失文献单独标出；点某一行就让 Word 定位并选中那条引文。
 */
export function WordAddinAuditOverlay({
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
  const [documents, setDocuments] = useState<Map<string, AuditDocument | null>>(new Map());
  const [loading, setLoading] = useState(false);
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
    setDocuments(new Map());
    setError('');
  }

  useEffect(() => {
    let cancelled = false;

    async function tick(): Promise<void> {
      try {
        const pending = await api.listWordAddinRequests('pending');
        if (cancelled) return;
        const next = pending.find((entry) => entry.kind === 'document-audit') ?? null;
        if (!next) {
          if (activeIdRef.current) clearRequest();
          return;
        }
        if (activeIdRef.current === next.id) return;
        activeIdRef.current = next.id;
        setRequest(next);
        requestActiveRef.current?.(true);
        setError('');
        // 每篇文献的题录单独取；取不到的按「文献已不在库中」展示。
        const ids = [...new Set((next.citations ?? []).map((citation) => citation.documentId))];
        setLoading(true);
        const loaded = new Map<string, AuditDocument | null>();
        await Promise.all(
          ids.map(async (id) => {
            try {
              loaded.set(id, await api.getDocument(id));
            } catch {
              loaded.set(id, null);
            }
          })
        );
        if (cancelled || activeIdRef.current !== next.id) return;
        setDocuments(loaded);
        setLoading(false);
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

  async function selectRow(index: number): Promise<void> {
    if (!request || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.completeWordAddinRequest(request.id, { selectedIndex: index });
      clearRequest();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : '定位失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  if (!request) return null;
  const citations = request.citations ?? [];
  const uniqueIds = new Set(citations.map((citation) => citation.documentId));
  const rows: AuditRow[] = citations.map((citation) => ({
    citation,
    document: documents.get(citation.documentId) ?? null
  }));
  const missingCount = rows.filter(
    (row) => row.citation.missing === true || (!loading && row.document === null)
  ).length;

  return (
    <div className="kr-modal-backdrop">
      <div
        className="kr-modal kr-word-pick kr-word-settings kr-word-audit"
        role="dialog"
        aria-modal="true"
        aria-label="Word 文档引用审计"
      >
        <p className="kr-muted">
          全文 {citations.length} 处引用 · {uniqueIds.size} 篇文献
          {missingCount > 0 ? ` · ${missingCount} 条文献已不在库中` : ''}
          {loading ? ' · 正在读取题录…' : ''}
        </p>
        <p className="kr-word-pick__style-hint">
          检查一遍全文引文；点任意一行会让 Word 跳到并选中那条引文，方便删改或重新插入。
        </p>

        <div className="kr-word-pick__list" role="group" aria-label="文档引文清单">
          {citations.length === 0 ? (
            <p className="kr-word-pick__empty kr-muted">本文档还没有引文。</p>
          ) : (
            rows.map((row, index) => {
              const missing =
                row.citation.missing === true || (!loading && row.document === null);
              const meta = missing ? '文献已不在库中' : documentMeta(row.document);
              return (
                <button
                  key={`${row.citation.documentId}-${index}`}
                  type="button"
                  className={
                    'kr-word-pick__row kr-word-audit__row' +
                    (missing ? ' kr-word-audit__row--missing' : '')
                  }
                  onClick={() => void selectRow(index)}
                  disabled={busy}
                  aria-label={`定位第 ${index + 1} 条引文`}
                >
                  <span className="kr-word-audit__index">{index + 1}.</span>
                  <span className="kr-word-pick__name">
                    {row.citation.label || row.citation.documentId}
                  </span>
                  <span className="kr-word-pick__meta">
                    {row.citation.location ? `${row.citation.location} · ` : ''}
                    {missing ? (
                      <strong className="kr-word-audit__missing">文献已不在库中</strong>
                    ) : (
                      meta || '（题录加载中）'
                    )}
                  </span>
                </button>
              );
            })
          )}
        </div>

        {error ? <p className="kr-modal__error">{error}</p> : null}

        <div className="kr-modal__actions">
          <button type="button" onClick={() => void cancel()} disabled={busy}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}



