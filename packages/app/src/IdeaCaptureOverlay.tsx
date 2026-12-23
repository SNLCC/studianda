/**
 * 灵感面板：点标题栏笔形按钮打开的小浮层。
 *
 * - 上半是记录框：Ctrl+Enter 保存、Esc 关闭；保存后显示「已记入灵感收件箱」并在约 1.8 秒后
 *   自动关闭，不再要求用户点撤销/关闭。
 * - 下半是收件箱最近几条：点一条进完整收件箱继续打磨；也可就地「搁置」。
 * - 阅读中默认关联当前文献与页码；取消关联则记成独立灵感。
 * - 草稿存 localStorage，关闭不丢。
 */
import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiClient } from '@studianda/api-client';
import type { NoteRecord } from '@studianda/shared';
import { onHostKeyDown } from '@studianda/ui';

export interface IdeaCaptureContext {
  documentId: string;
  documentTitle: string;
  page: number;
  /** 从选区发起时带上的原文摘录（保存为笔记的 quote，不拼进正文）。 */
  quote?: string;
}

const DRAFT_KEY = 'studianda.idea.draft';
const SAVED_CLOSE_DELAY = 1800;

interface IdeaDraft {
  text: string;
  attach: boolean;
}

function readDraft(): IdeaDraft {
  try {
    const raw = window.localStorage.getItem(DRAFT_KEY);
    if (!raw) return { text: '', attach: true };
    const parsed = JSON.parse(raw) as { text?: unknown; attach?: unknown };
    return {
      text: typeof parsed.text === 'string' ? parsed.text : '',
      attach: parsed.attach !== false
    };
  } catch {
    return { text: '', attach: true };
  }
}

function writeDraft(draft: IdeaDraft): void {
  try {
    if (!draft.text.trim()) {
      window.localStorage.removeItem(DRAFT_KEY);
      return;
    }
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // 存储不可用时只保留本次会话的草稿。
  }
}

function firstLine(content: string): string {
  const line = content.split('\n').map((part) => part.trim()).find(Boolean) ?? '';
  return line.length > 40 ? `${line.slice(0, 40)}…` : line;
}

export function IdeaCaptureOverlay({
  open,
  api,
  context,
  onClose,
  onSaved,
  onOpenInbox
}: {
  open: boolean;
  api: ApiClient;
  /** 当前阅读上下文；不在阅读页时为 null（只能记独立灵感）。 */
  context: IdeaCaptureContext | null;
  onClose(): void;
  onSaved(note: NoteRecord): void;
  /** 打开完整收件箱；带 ideaId 时直接选中那一条。 */
  onOpenInbox(ideaId?: string): void;
}): JSX.Element | null {
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const [attach, setAttach] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<NoteRecord | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const inboxQuery = useQuery({
    queryKey: ['ideas', 'panel-inbox'],
    queryFn: () => api.listIdeas('inbox', 6),
    enabled: open,
    staleTime: 5_000
  });
  const inboxItems = inboxQuery.data?.items ?? [];
  const inboxCount = inboxQuery.data?.counts.inbox ?? 0;

  // 打开时恢复草稿；关闭时草稿已在输入过程中写入。
  useEffect(() => {
    if (!open) return;
    const draft = readDraft();
    setText(draft.text);
    setAttach(draft.attach);
    setError('');
    setSaved(null);
    const frame = window.requestAnimationFrame(() => textareaRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    writeDraft({ text, attach });
  }, [open, text, attach]);

  const close = useCallback(() => {
    setSaving(false);
    setSaved(null);
    setError('');
    onClose();
  }, [onClose]);

  // 保存成功：短暂显示「已记入灵感收件箱」后自动关闭。
  useEffect(() => {
    if (!saved) return undefined;
    const timer = window.setTimeout(() => close(), SAVED_CLOSE_DELAY);
    return () => window.clearTimeout(timer);
  }, [saved, close]);

  const save = useCallback(async () => {
    const value = text.trim();
    if (!value) {
      setError('先写点内容再记。');
      textareaRef.current?.focus();
      return;
    }
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const linked = Boolean(attach && context);
      const note = await api.createNote({
        documentId: linked ? (context?.documentId ?? '') : '',
        page: linked ? (context?.page ?? 0) : 0,
        quote: linked ? (context?.quote ?? '') : '',
        content: value,
        kind: 'idea'
      });
      writeDraft({ text: '', attach: true });
      setText('');
      setSaved(note);
      void queryClient.invalidateQueries({ queryKey: ['ideas'] });
      onSaved(note);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : '保存失败，请重试。');
    } finally {
      setSaving(false);
    }
  }, [api, attach, context, onSaved, queryClient, saving, text]);

  const shelve = useCallback(
    async (idea: NoteRecord): Promise<void> => {
      try {
        await api.updateNote(idea.id, { ideaStatus: 'shelved' });
        void queryClient.invalidateQueries({ queryKey: ['ideas'] });
      } catch (shelveError) {
        setError(shelveError instanceof Error ? shelveError.message : '搁置失败');
      }
    },
    [api, queryClient]
  );

  // Esc / Ctrl+Enter：捕获阶段拦截，避免同时触发阅读页的 Escape（取消框选）等快捷键。
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        event.stopPropagation();
        void save();
      }
    };
    // 捕获阶段：优先于阅读页的 Esc 语义（取消框选等），拦截后不再下发。
    return onHostKeyDown(onKeyDown, true);
  }, [close, open, save]);

  // 点浮层外面关闭（草稿保留）。
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      const panel = panelRef.current;
      if (!panel) return;
      const target = event.target as Node | null;
      if (target && panel.contains(target)) return;
      close();
    };
    window.document.addEventListener('pointerdown', onPointerDown, true);
    return () => window.document.removeEventListener('pointerdown', onPointerDown, true);
  }, [close, open]);

  if (!open) return null;
  return (
    <div ref={panelRef} className="kr-idea-capture" role="dialog" aria-label="记录灵感" aria-modal="false">
      <header className="kr-idea-capture__head">
        <strong>灵感</strong>
        <span className="kr-idea-capture__hint">Ctrl+Enter 保存 · Esc 关闭</span>
      </header>
      {saved ? (
        <p className="kr-idea-capture__saved" role="status">
          <span className="kr-idea-capture__check" aria-hidden="true">
            ✓
          </span>
          已记入灵感收件箱
        </p>
      ) : (
        <>
          <textarea
            ref={textareaRef}
            className="kr-idea-capture__text"
            value={text}
            placeholder="记下这一刻的想法…"
            rows={3}
            onChange={(event) => setText(event.target.value)}
          />
          {context ? (
            <label className="kr-idea-capture__context">
              <input type="checkbox" checked={attach} onChange={(event) => setAttach(event.target.checked)} />
              <span>
                关联当前文献《{context.documentTitle}》第 {context.page} 页
              </span>
            </label>
          ) : null}
          {context?.quote && attach ? (
            <blockquote className="kr-idea-capture__quote">{context.quote}</blockquote>
          ) : null}
          {error ? (
            <p className="kr-idea-capture__error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="kr-idea-capture__actions">
            <button type="button" className="kr-ghost" onClick={close}>
              取消
            </button>
            <button type="button" className="kr-primary" disabled={saving || !text.trim()} onClick={() => void save()}>
              {saving ? '保存中…' : '保存'}
            </button>
          </div>
          <section className="kr-idea-capture__inbox" aria-label="灵感收件箱">
            <div className="kr-idea-capture__inbox-head">
              <strong>收件箱</strong>
              <span>{inboxCount} 条未处理</span>
            </div>
            {inboxItems.length === 0 ? (
              <p className="kr-idea-capture__inbox-empty">还没有待整理的灵感。</p>
            ) : (
              <ul className="kr-idea-capture__list">
                {inboxItems.map((idea) => (
                  <li key={idea.id}>
                    <button
                      type="button"
                      className="kr-idea-capture__item"
                      title="打开完整收件箱继续打磨"
                      onClick={() => onOpenInbox(idea.id)}
                    >
                      <span className="kr-idea-capture__item-text">{firstLine(idea.content) || '（空灵感）'}</span>
                      <span className="kr-idea-capture__item-meta">
                        {idea.documentId ? `${idea.documentTitle ?? '文献'} · 第 ${idea.page} 页` : '独立灵感'}
                      </span>
                      {idea.origin === 'ai' ? (
                        <span className="kr-ai-badge" title="这条灵感由 AI 生成，请核实后使用">
                          AI 生成{idea.agentName ? ` · ${idea.agentName}` : ''}
                        </span>
                      ) : null}
                    </button>
                    <button
                      type="button"
                      className="kr-idea-capture__item-action"
                      title="搁置这条灵感"
                      onClick={() => void shelve(idea)}
                    >
                      搁置
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" className="kr-idea-capture__open" onClick={() => onOpenInbox()}>
              打开完整收件箱 ›
            </button>
          </section>
        </>
      )}
    </div>
  );
}
