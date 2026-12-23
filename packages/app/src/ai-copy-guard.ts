/**
 * AI 生成内容的复制标识（界面兜底）。
 *
 * 应用里的「复制」按钮会显式追加提示；但用户直接用 Ctrl+C / 右键复制时走的是
 * 浏览器/Electron 原生剪贴板，所以在 document 上监听 copy 事件，选中 AI 生成内容
 * （data-ai-message）时把提示补进剪贴板。这里实现的是项目自定义的显式提示。
 */
import { AI_COPY_NOTICE, buildAiCopyText } from '@studianda/shared';

/** 标记「这段内容由 AI 生成」的 DOM 属性。 */
export const AI_MESSAGE_ATTRIBUTE = 'data-ai-message';

export interface AiCopyPayload {
  plain: string;
  html: string;
}

export function escapeHtml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 生成带标识的复制载荷；正文为空返回 null。 */
export function buildAiCopyPayload(text: string): AiCopyPayload | null {
  const plain = buildAiCopyText(text);
  if (!plain) return null;
  const body = String(text ?? '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  return {
    plain,
    html: '<div style="white-space:pre-wrap">' + escapeHtml(body) + '</div><p><em>' + escapeHtml(AI_COPY_NOTICE) + '</em></p>'
  };
}

function elementOf(node: Node | null): Element | null {
  if (!node) return null;
  if (node.nodeType === 1) return node as Element;
  return node.parentElement;
}

/** 当前选区是否落在（或穿过）AI 生成内容。 */
export function selectionTouchesAiContent(selection: Selection | null, doc: Document): boolean {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
  const range = selection.getRangeAt(0);
  const selector = '[' + AI_MESSAGE_ATTRIBUTE + ']';
  if (elementOf(range.startContainer)?.closest(selector)) return true;
  if (elementOf(range.endContainer)?.closest(selector)) return true;
  const nodes = doc.querySelectorAll(selector);
  for (const node of nodes) {
    try {
      if (range.intersectsNode(node)) return true;
    } catch {
      // 选区所在节点可能已被重绘替换；忽略这一项。
    }
  }
  return false;
}

/**
 * 在 document 上安装复制兜底；返回卸载函数。
 *
 * 只处理「选区包含 AI 内容」的复制：普通原文复制、用户自己写的笔记复制都不改。
 */
export function installAiCopyGuard(doc: Document): () => void {
  const onCopy = (event: ClipboardEvent): void => {
    const clipboard = event.clipboardData;
    if (!clipboard) return;
    const selector = '[' + AI_MESSAGE_ATTRIBUTE + ']';
    // 编辑器里的复制：选区在 textarea/input 内时 window.getSelection 拿不到内容，
    // 改从控件自身读取选中区间（AI 笔记编辑框会标记 data-ai-message）。
    const target = event.target;
    if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
      if (!target.closest(selector)) return;
      const start = target.selectionStart ?? 0;
      const end = target.selectionEnd ?? 0;
      if (end <= start) return;
      const payload = buildAiCopyPayload(target.value.slice(start, end));
      if (!payload) return;
      event.preventDefault();
      clipboard.setData('text/plain', payload.plain);
      clipboard.setData('text/html', payload.html);
      return;
    }
    const selection = doc.getSelection();
    if (!selection || !selectionTouchesAiContent(selection, doc)) return;
    const payload = buildAiCopyPayload(selection.toString());
    if (!payload) return;
    event.preventDefault();
    clipboard.setData('text/plain', payload.plain);
    clipboard.setData('text/html', payload.html);
  };
  doc.addEventListener('copy', onCopy);
  return () => doc.removeEventListener('copy', onCopy);
}
