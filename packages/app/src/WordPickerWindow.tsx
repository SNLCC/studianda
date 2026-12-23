import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { createApiClient, type ApiClient } from '@studianda/api-client';
import type { RuntimeAdapter } from '@studianda/host';
import { WordAddinPickOverlay } from './WordAddinPickOverlay.js';
import { CiteprocInlineCredit } from './ShellChrome.js';
import { WordAddinSettingsOverlay } from './WordAddinSettingsOverlay.js';
import { WordAddinAuthorNoteOverlay } from './WordAddinAuthorNoteOverlay.js';
import { WordAddinAuditOverlay } from './WordAddinAuditOverlay.js';
import { WordAddinTypesetOverlay } from './WordAddinTypesetOverlay.js';
import { WordAddinTypesetLibraryOverlay } from './WordAddinTypesetLibraryOverlay.js';
import { WordAddinCitationStylesOverlay } from './WordAddinCitationStylesOverlay.js';
import { WordAddinJournalOverlay } from './WordAddinJournalOverlay.js';

/**
 * Word 加载项的独立小窗（插入引用 / 更新引用共用）。
 *
 * 不再把整个勘读主界面带到前台：Word 里点按钮时主进程发现请求并打开这扇小窗口
 * （置顶、可关闭），选择完成/取消/超时后自动关闭。窗口不带主界面 UI，
 * 只渲染当前 pending 请求对应的面板。
 */
export function WordPickerWindow({ adapter }: { adapter: RuntimeAdapter }): JSX.Element {
  const [api, setApi] = useState<ApiClient | null>(null);
  const [citationActive, setCitationActive] = useState(false);
  const [settingsActive, setSettingsActive] = useState(false);
  const [authorNoteActive, setAuthorNoteActive] = useState(false);
  const [auditActive, setAuditActive] = useState(false);
  const [typesetActive, setTypesetActive] = useState(false);
  const [libraryActive, setLibraryActive] = useState(false);
  const [citationStylesActive, setCitationStylesActive] = useState(false);
  const [journalActive, setJournalActive] = useState(false);
  const seenRequestRef = useRef(false);
  const apiRef = useRef<ApiClient | null>(null);

  const active =
    citationActive ||
    settingsActive ||
    authorNoteActive ||
    auditActive ||
    typesetActive ||
    libraryActive ||
    citationStylesActive ||
    journalActive;

  useEffect(() => {
    document.title = auditActive
      ? '勘读 · 引用审计'
      : citationStylesActive
        ? '勘读 · 引用样式库'
        : journalActive
          ? '勘读 · 期刊缩写'
          : libraryActive
            ? '勘读 · 排版库'
            : typesetActive
              ? '勘读 · 排版设置'
              : authorNoteActive
                ? '勘读 · 作者注'
                : settingsActive
                  ? '勘读 · 更新引用'
                  : '勘读 · 插入引用';
  }, [
    auditActive,
    authorNoteActive,
    settingsActive,
    typesetActive,
    libraryActive,
    citationStylesActive,
    journalActive
  ]);

  useEffect(() => {
    let cancelled = false;
    void adapter.getRuntime().then((runtime) => {
      if (cancelled || !runtime) return;
      const client = createApiClient({
        baseUrl: `http://127.0.0.1:${runtime.port}`,
        token: runtime.token
      });
      apiRef.current = client;
      setApi(client);
    });
    return () => {
      cancelled = true;
    };
  }, [adapter]);

  /**
   * 用户主动关窗：先把还在 pending 的请求取消掉，否则 Word 会一直等下去，
   * 主进程的监听也会因为请求还在而反复把窗口弹回来。请求本身不再按时间过期。
   */
  async function closePicker(): Promise<void> {
    const client = apiRef.current;
    if (client) {
      try {
        const pending = await client.listWordAddinRequests('pending');
        await Promise.all(
          pending.map(async (request) => {
            try {
              await client.cancelWordAddinRequest(request.id);
            } catch {
              // 已处理/已过期：忽略。
            }
          })
        );
      } catch {
        // Core 忙：仍然关窗，Word 侧会超时失败。
      }
    }
    await adapter.closeWordPicker?.();
  }

  // 请求处理完（插完/取消/应用完）就关窗；两边都必须空闲，避免一个先结束就打断另一个。
  useEffect(() => {
    if (seenRequestRef.current && !active) {
      void adapter.closeWordPicker?.();
    }
  }, [active, adapter]);

  // 打开后没等到请求（例如主进程判断与打开窗口之间请求被处理）：几秒后自动关掉，避免空窗滞留。
  useEffect(() => {
    if (!api || active) return;
    const timer = window.setTimeout(() => {
      if (!seenRequestRef.current) void adapter.closeWordPicker?.();
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [api, active, adapter]);

  const body = useMemo(() => {
    if (!api) return <p className="kr-muted">正在连接勘读…</p>;
    return (
      <>
        <WordAddinPickOverlay
          api={api}
          onRequestActive={(next) => {
            if (next) seenRequestRef.current = true;
            setCitationActive(next);
          }}
        />
        <WordAddinSettingsOverlay
          api={api}
          onRequestActive={(next) => {
            if (next) seenRequestRef.current = true;
            setSettingsActive(next);
          }}
        />
        <WordAddinAuthorNoteOverlay
          api={api}
          onRequestActive={(next) => {
            if (next) seenRequestRef.current = true;
            setAuthorNoteActive(next);
          }}
        />
        <WordAddinTypesetOverlay
          api={api}
          onRequestActive={(next) => {
            if (next) seenRequestRef.current = true;
            setTypesetActive(next);
          }}
        />
        <WordAddinCitationStylesOverlay
          api={api}
          onRequestActive={(next) => {
            if (next) seenRequestRef.current = true;
            setCitationStylesActive(next);
          }}
          onOpenExternal={(url) => {
            void adapter.openExternal?.(url);
          }}
        />
        <WordAddinJournalOverlay
          api={api}
          onRequestActive={(next) => {
            if (next) seenRequestRef.current = true;
            setJournalActive(next);
          }}
        />
        <WordAddinTypesetLibraryOverlay
          api={api}
          onRequestActive={(next) => {
            if (next) seenRequestRef.current = true;
            setLibraryActive(next);
          }}
        />
        <WordAddinAuditOverlay
          api={api}
          onRequestActive={(next) => {
            if (next) seenRequestRef.current = true;
            setAuditActive(next);
          }}
        />
      </>
    );
  }, [api]);

  const barTitle = auditActive
    ? '勘读 · 引用审计'
    : citationStylesActive
      ? '勘读 · 引用样式库'
      : journalActive
        ? '勘读 · 期刊缩写'
        : libraryActive
          ? '勘读 · 排版库'
          : typesetActive
            ? '勘读 · 排版设置'
            : authorNoteActive
              ? '勘读 · 作者注'
              : settingsActive
                ? '勘读 · 更新引用'
                : '勘读 · 插入引用';

  return (
    <div className="kr-word-picker-window">
      <header className="kr-word-picker-window__bar">
        <strong>{barTitle}</strong>
        <button type="button" onClick={() => void closePicker()}>
          关闭
        </button>
      </header>
      <div className="kr-word-picker-window__body">{body}</div>
      <footer className="kr-word-picker-window__credit">
        <CiteprocInlineCredit />
      </footer>
    </div>
  );
}


