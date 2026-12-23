import type { ClipboardEvent as ReactClipboardEvent, JSX, KeyboardEvent as ReactKeyboardEvent } from 'react';

/** 论证域统一标识：实例、类型簇、路线都是 AI 抽取/归纳的产物（人工审阅或编辑不改变其 AI 来源）。 */
export const ARGUMENT_AI_BADGE_TEXT = 'AI 生成';
export const ARGUMENT_AI_BADGE_TITLE = '该内容由 AI 模型抽取/归纳生成，请核对原文与依据';

/**
 * 与文献结构库一致：AI 生成的成果只在应用内阅读，不提供导出或复制。
 * 挂在各视图根节点，放行输入框/文本域/contenteditable 的正常编辑复制剪切。
 */
export function blockGeneratedCopy(event: ReactClipboardEvent<HTMLElement>): void {
  const target = event.target as HTMLElement | null;
  if (target?.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]')) return;
  event.preventDefault();
}

/** 同时在 keydown 阶段拦截 Ctrl/Cmd+C / Ctrl/Cmd+X（覆盖快捷键与宿主不派发 copy/cut 事件的场景）。 */
export function blockGeneratedCopyShortcut(event: ReactKeyboardEvent<HTMLElement>): void {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key !== 'c' && key !== 'x') return;
  const target = event.target as HTMLElement | null;
  if (target?.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]')) return;
  event.preventDefault();
}

export function ArgumentAiBadge({ title = ARGUMENT_AI_BADGE_TITLE }: { title?: string }): JSX.Element {
  return (
    <span className="kr-structure__badge is-ai kr-argument__ai-badge" title={title} data-ai-generated="true">
      {ARGUMENT_AI_BADGE_TEXT}
    </span>
  );
}

export function ArgumentAiNotice({ text }: { text: string }): JSX.Element {
  return (
    <p className="kr-argument__hint kr-argument__ai-note" role="note">
      <ArgumentAiBadge />
      <span> {text}仅供在应用内阅读，不提供导出或复制。</span>
    </p>
  );
}
