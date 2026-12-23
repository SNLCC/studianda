import { useEffect, useRef, useState, type JSX } from 'react';
import type { ApiClient } from '@studianda/api-client';
import type {
  WordAddinAuthorNoteMode,
  WordAddinPickRequest
} from '@studianda/shared';

const DEFAULT_POLL_MS = 400;

const MODE_OPTIONS: Array<{ value: WordAddinAuthorNoteMode; label: string; hint: string }> = [
  {
    value: 'unnumbered',
    label: '首页地脚（不显示序号）',
    hint: '整段放在首页底部，正文里不出现可见序号；不影响正文脚注/引文的连续编号。'
  },
  {
    value: 'asterisk',
    label: '星号标记（*）',
    hint: '用 *、**、*** 标记通讯作者/基金，正文数字脚注的编号不受影响。'
  },
  {
    value: 'dagger',
    label: '剑号标记（†）',
    hint: '用 †、‡ 等符号标记，适合与星号分组使用，不占正文脚注编号。'
  },
  {
    value: 'custom',
    label: '自定义标记',
    hint: '自己决定标记字符，例如 **、† 或「通信作者」。'
  }
];

const SAMPLE_TEXT = '作者简介：……\n通信作者：……\n基金项目：……\n收稿日期：……';

/**
 * Word「插入作者注 / 首页地脚」面板。
 *
 * 和正文引文、内容脚注分开：作者简介、通讯作者、基金、收稿日期这类首页信息
 * 往往整段放在首页底部，或只用 * / † 标记，不参与正文脚注的连续编号。
 * 这里只负责收集「方式 + 标记 + 内容」，Word 端用自定义标记脚注写入，
 * 因此不会给正文脚注重新编号。
 */
export function WordAddinAuthorNoteOverlay({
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
  const [mode, setMode] = useState<WordAddinAuthorNoteMode>('unnumbered');
  const [mark, setMark] = useState('*');
  const [everyLine, setEveryLine] = useState(true);
  const [text, setText] = useState('');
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
    setText('');
    setEveryLine(true);
    setError('');
  }

  useEffect(() => {
    let cancelled = false;

    async function tick(): Promise<void> {
      try {
        const pending = await api.listWordAddinRequests('pending');
        if (cancelled) return;
        const next = pending.find((entry) => entry.kind === 'author-note') ?? null;
        if (!next) {
          if (activeIdRef.current) clearRequest();
          return;
        }
        if (activeIdRef.current === next.id) return;
        activeIdRef.current = next.id;
        setRequest(next);
        requestActiveRef.current?.(true);
        setMode(next.authorNoteMode ?? 'unnumbered');
        setMark(next.authorNoteMark ?? '*');
        setEveryLine(next.authorNoteEveryLine ?? true);
        setText(next.authorNoteText ?? '');
        setError('');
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

  if (!request) return null;

  async function submit(): Promise<void> {
    if (!request || busy) return;
    if (!text.trim()) {
      setError('先填写作者注内容（作者简介、通讯作者、基金、收稿日期等）。');
      return;
    }
    if (mode === 'custom' && !mark.trim()) {
      setError('自定义标记不能为空；不确定时可选「首页地脚」或星号标记。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.completeWordAddinRequest(request.id, {
        authorNoteMode: mode,
        authorNoteMark: mode === 'custom' ? mark.trim() : '',
        authorNoteText: text,
        authorNoteEveryLine: mode === 'unnumbered' ? false : everyLine
      });
      clearRequest();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : '插入失败，请重试');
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

  const activeMode = MODE_OPTIONS.find((option) => option.value === mode);

  return (
    <div className="kr-modal-backdrop">
      <div
        className="kr-modal kr-word-pick kr-word-author-note"
        role="dialog"
        aria-modal="true"
        aria-label="Word 作者注"
      >
        <p className="kr-muted">
          Word 里点了「作者注」：填写作者简介、通讯作者、基金、收稿日期等首页信息。请先把光标放在首页
          标题/作者行末尾；作者注与正文引文、内容脚注分开，不会改动正文脚注编号。
        </p>

        <fieldset className="kr-word-author-note__modes">
          <legend>插入方式</legend>
          {MODE_OPTIONS.map((option) => (
            <label key={option.value} className="kr-word-author-note__mode">
              <input
                type="radio"
                name="kr-author-note-mode"
                checked={mode === option.value}
                onChange={() => {
                  setMode(option.value);
                  setError('');
                }}
              />
              <span>
                <strong>{option.label}</strong>
                <em>{option.hint}</em>
              </span>
            </label>
          ))}
        </fieldset>

        {mode === 'custom' ? (
          <label className="kr-word-author-note__mark">
            <span>自定义标记</span>
            <input
              value={mark}
              onChange={(event) => setMark(event.target.value)}
              placeholder="例如 **、†"
              maxLength={16}
              spellCheck={false}
            />
          </label>
        ) : null}

        <label className="kr-word-author-note__every-line">
          <input
            type="checkbox"
            checked={mode !== 'unnumbered' && everyLine}
            disabled={mode === 'unnumbered'}
            onChange={(event) => setEveryLine(event.target.checked)}
          />
          <span>每一行都单独带标记（各自成条脚注）</span>
          <em>
            {mode === 'unnumbered'
              ? '首页地脚模式不显示标记，此选项不适用。'
              : '勾选后每个换行段落各成一条脚注：星号依次 *、**、***，剑号依次 †、‡；自定义标记每行使用同一标记。不勾选则整段共用第一个标记。'}
          </em>
        </label>

        <label className="kr-word-author-note__text">
          <span>内容</span>
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={SAMPLE_TEXT}
            rows={7}
            maxLength={4000}
          />
        </label>
        {activeMode ? <p className="kr-word-author-note__hint">{activeMode.hint}</p> : null}

        {error ? <p className="kr-modal__error">{error}</p> : null}

        <div className="kr-modal__actions">
          <button type="button" onClick={() => void cancel()} disabled={busy}>
            取消
          </button>
          <button type="button" onClick={() => void submit()} disabled={busy}>
            插入作者注
          </button>
        </div>
      </div>
    </div>
  );
}
