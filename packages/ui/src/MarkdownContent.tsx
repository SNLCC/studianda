import { useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import { renderMarkdown, type MarkdownInternalTarget } from '@studianda/shared';
import { ASSET_SOURCE_ATTRIBUTE, resolveAssetUrl } from './asset-url.js';

/** 行内引用上标的悬停/聚焦预览（文献名 + 页码 + 引文，或网页标题 + 引文）。 */
export interface CitationPreviewInfo {
  /** 文献名或网页站点名；缺省时按来源类型给通用文案。 */
  label?: string;
  page?: number;
  quote?: string;
  kind?: 'document' | 'web';
  /** 该锚点在本轮来源里找不到（未解析 / 超出保存上限）：浮层要给出可见提示。 */
  unresolved?: boolean;
}

export interface MarkdownContentProps {
  /** Markdown 源文本（存储格式；旧纯文本也是合法 Markdown）。 */
  source: string;
  /** 点击内部引用时回调；不传时内部引用按普通链接的默认行为（回到页首）。 */
  onOpenInternal?(target: MarkdownInternalTarget): void;
  /**
   * 点击 studianda-asset: 附件链接时回调（app 用 adapter.openNoteAsset 打开）。
   * 抛错/Reject 时组件内显示中文错误。
   */
  onOpenAsset?(url: string): void | Promise<void>;
  /**
   * 点击 `studianda-structure:` 链接（结构库提纲条目的原文锚点）时回调。
   * 不传时这类链接不导航（避免把整个应用带离当前页面）。
   */
  onOpenStructureAnchor?(href: string): void;
  /** 行内引用锚点：anchorId → 上标序号；提供时 [[cite:<anchorId>]] 渲染为可点击上标。 */
  citationNumbers?: Record<string, number>;
  /** 点击行内引用 [n] 时回调；第二个参数是标记前最近的正文（用于把「这句话」定位到原文）。 */
  onOpenCitationAnchor?(anchorId: string, hint?: string): void;
  /**
   * 行内引用上标的悬停/聚焦预览内容（anchorId → 来源摘要）。
   * 只影响浮层与可访问名称，不改变渲染出的 HTML；未覆盖的锚点按「缺少来源信息」提示。
   */
  citationPreviews?: Record<string, CitationPreviewInfo>;
  /**
   * 容器元数据带 AI 标识的图片文件名（note_assets 的纯文件名）。
   * 仅在渲染层给对应图片叠加边角标识，不写入原图，也不写回 Markdown。
   */
  aiImageFiles?: string[];
  className?: string;
}

/** studianda-asset: 链接前缀（笔记图片/导入附件）。 */
export const ASSET_URL_PREFIX = 'studianda-asset:';

/** 是否为本地附件链接（studianda-asset:）。 */
export function isNoteAssetUrl(url: string): boolean {
  return (url ?? '').startsWith(ASSET_URL_PREFIX);
}

/**
 * 取图片的原始资产地址：DSH/Web 宿主把显示地址解析成 HTTP 后，原始
 * studianda-asset: 地址挂在 data 属性上；Electron 的 src 本身就是原始地址。
 */
function imageAssetSource(image: HTMLImageElement): string {
  return image.getAttribute(ASSET_SOURCE_ATTRIBUTE) || image.getAttribute('src') || '';
}

/** 从 studianda-asset 原图地址取纯文件名；其他地址（http/data）返回空串。 */
function noteAssetFilename(url: string): string {
  const match = /^studianda-asset:\/\/note-assets\/([^/?#]+)$/i.exec(url ?? '');
  return match ? match[1]! : '';
}

/**
 * 图片级 AI 来源角标（渲染层 overlay）：按最短边校验要求，使用容器宽度 6cqw 的
 * 字号（图片显示宽度 ≥ 最短边，因此字号不低于最短边的 5%）；不写入原图字节。
 * 先拆掉旧 wrapper 再按当前来源集合重建，避免数据更新后残留旧角标。
 */
function decorateAiImages(root: HTMLElement, aiImageFiles: readonly string[]): void {
  for (const frame of Array.from(root.querySelectorAll<HTMLElement>('.kr-ai-image-frame'))) {
    const parent = frame.parentNode;
    if (!parent) continue;
    while (frame.firstChild) parent.insertBefore(frame.firstChild, frame);
    parent.removeChild(frame);
  }
  const flagged = new Set(aiImageFiles.filter((name) => typeof name === 'string' && name.length > 0));
  for (const image of Array.from(root.querySelectorAll<HTMLImageElement>('img.kr-md-image'))) {
    image.removeAttribute('data-ai-image');
    const filename = noteAssetFilename(imageAssetSource(image));
    if (!filename || !flagged.has(filename)) continue;
    const frame = document.createElement('span');
    frame.className = 'kr-ai-image-frame';
    frame.setAttribute('data-ai-image-frame', filename);
    image.replaceWith(frame);
    frame.appendChild(image);
    image.setAttribute('data-ai-image', 'true');
    const badge = document.createElement('span');
    badge.className = 'kr-ai-image-badge';
    badge.textContent = '含 AI 图片';
    badge.setAttribute('aria-label', '该图片容器元数据含 AI 生成或合成标识');
    badge.title = '图片容器元数据含 AI 标识（只读检测，未改写原图）';
    frame.appendChild(badge);
  }
}

interface CiteTipState {
  anchorId: string;
  left: number;
  top: number;
  above: boolean;
}

/** 浮层宽度上限；定位时留出视口边距，避免贴边溢出。 */
const CITE_TIP_WIDTH = 320;

function citeButtonFrom(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const button = target.closest('.kr-md-cite-btn');
  return button instanceof HTMLElement ? button : null;
}

function plainCiteNumber(value: string): string {
  return value.replace(/^\s*\[|\]\s*$/g, '');
}

/** 行内引用标记所在段落之前的正文；点击 [n] 时交给原文定位，优先按「这句话」找。 */
const CITE_BLOCK_TAGS = new Set([
  'P', 'BLOCKQUOTE', 'LI', 'TD', 'TH', 'DD', 'DT',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6'
]);

function precedingCiteText(button: HTMLElement): string {
  let block: HTMLElement | null = button.parentElement;
  while (block && !CITE_BLOCK_TAGS.has(block.tagName)) block = block.parentElement;
  if (!block) return '';
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let text = '';
  let node = walker.nextNode();
  while (node) {
    // 标记本身的数字不算正文；同一段里前一个 [n] 也跳过。
    const parent = node.parentElement;
    if (!parent || !parent.closest('.kr-md-cite-btn')) {
      if (!(node.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
      text += node.nodeValue ?? '';
    }
    node = walker.nextNode();
  }
  return text.replace(/\s+/g, ' ').trim();
}

function previewAriaLabel(preview: CitationPreviewInfo, number: string): string {
  if (preview.unresolved) return '引用 ' + number + ' 无法解析，缺少来源信息';
  const name = preview.label || (preview.kind === 'web' ? '网页来源' : '文献来源');
  const page = typeof preview.page === 'number' ? ' 第 ' + preview.page + ' 页' : '';
  const quote = preview.quote ? '，引文：' + preview.quote.slice(0, 60) : '';
  return '引用 ' + number + '：' + name + page + quote;
}

/**
 * 安全 Markdown 渲染。
 *
 * `renderMarkdown` 已在 shared 层转义所有用户输入并只生成白名单标签，
 * 这里只做事件委托：内部引用带 data-internal-*，点击后组 target 交给上层导航；
 * studianda-asset: 附件链接交给 onOpenAsset（不触发浏览器默认导航）。
 *
 * 行内引用上标额外支持 hover/focus 预览：事件委托到容器，浮层用 fixed 定位，
 * Esc / 滚动 / 失焦关闭；键盘用户 Tab 到上标按 focus 同样能看到预览。
 */
export function MarkdownContent({
  source,
  onOpenInternal,
  onOpenAsset,
  onOpenStructureAnchor,
  citationNumbers,
  onOpenCitationAnchor,
  citationPreviews,
  aiImageFiles,
  className
}: MarkdownContentProps): React.JSX.Element {
  const html = useMemo(
    () =>
      renderMarkdown(source ?? '', {
        resolveAssetUrl,
        assetSourceAttribute: ASSET_SOURCE_ATTRIBUTE,
        citationNumbers
      }),
    [source, citationNumbers]
  );
  const [assetError, setAssetError] = useState('');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [citeTip, setCiteTip] = useState<CiteTipState | null>(null);

  // 源文本变了（同一位置换成新回答）就收起旧浮层，避免浮层指向上一条消息的锚点。
  useEffect(() => {
    setCiteTip(null);
  }, [source, html]);

  // 笔记图片直接显示原图，点击可打开原图：补 title 提示，并把原始地址补进
  // data 属性（Electron 的 src 本身就是原始地址），让样式能给出「可点开」的光标。
  // 宿主不支持打开本地资源时保持普通图片行为，不提示可点击。
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !onOpenAsset) return;
    const images = root.querySelectorAll<HTMLImageElement>('img.kr-md-image');
    images.forEach((image) => {
      const original = imageAssetSource(image);
      if (!isNoteAssetUrl(original)) return;
      image.setAttribute(ASSET_SOURCE_ATTRIBUTE, original);
      image.setAttribute('title', '点击打开原图');
    });
  }, [html, onOpenAsset]);

  // 图片来源标识叠加：角标只存在于渲染层（非原图字节，也不回写 Markdown）。
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    decorateAiImages(root, aiImageFiles ?? []);
  }, [html, onOpenAsset, aiImageFiles]);

  // 可访问名称：让读屏和键盘用户知道这个 [n] 指向哪条来源。
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !citationPreviews) return;
    const buttons = root.querySelectorAll<HTMLButtonElement>('.kr-md-cite-btn');
    buttons.forEach((button) => {
      const anchorId = button.dataset.anchorId ?? '';
      const preview = anchorId ? citationPreviews[anchorId] : undefined;
      if (!preview) return;
      button.setAttribute('aria-label', previewAriaLabel(preview, plainCiteNumber(button.textContent ?? '')));
      // 自绘浮层已经承担提示职责，去掉原生 title 避免两个气泡叠在一起。
      button.removeAttribute('title');
    });
  }, [html, citationPreviews]);

  // 浮层打开期间：滚动、窗口尺寸变化都关闭；放在 window capture 上以覆盖消息列表内部滚动。
  // Esc 由容器上的 onKeyDown 处理（键盘用户此时焦点在上标/消息内），不在共享包挂全局
  // keydown——共享包不直接接触宿主全局事件（见 scripts/check-host-boundary.mjs）。
  useEffect(() => {
    if (!citeTip) return;
    const close = (): void => setCiteTip(null);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [citeTip]);

  const showCiteTip = (button: HTMLElement, anchorId: string): void => {
    if (!anchorId || typeof window === 'undefined') return;
    const rect = button.getBoundingClientRect();
    const width = Math.min(CITE_TIP_WIDTH, Math.max(160, window.innerWidth - 16));
    const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 8));
    // 上方空间不够就翻到下方，避免浮层被窗口顶部裁掉。
    const above = rect.top > 120;
    setCiteTip({ anchorId, left, top: above ? rect.top - 8 : rect.bottom + 8, above });
  };

  const handleClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;

    const cite = target.closest('.kr-md-cite-btn');
    if (cite instanceof HTMLElement) {
      event.preventDefault();
      event.stopPropagation();
      setCiteTip(null);
      const anchorId = cite.dataset.anchorId ?? '';
      if (anchorId) onOpenCitationAnchor?.(anchorId, precedingCiteText(cite));
      return;
    }

    const assetAnchor = target.closest(`a[href^="${ASSET_URL_PREFIX}"]`);
    if (assetAnchor instanceof HTMLAnchorElement) {
      event.preventDefault();
      event.stopPropagation();
      const href = assetAnchor.getAttribute('href') ?? '';
      if (!href.startsWith(ASSET_URL_PREFIX)) return;
      if (!onOpenAsset) {
        setAssetError('当前运行环境不支持打开本地附件。');
        return;
      }
      setAssetError('');
      void Promise.resolve(onOpenAsset(href)).catch((error: unknown) => {
        setAssetError(
          `打开附件失败：${error instanceof Error ? error.message : String(error)}`
        );
      });
      return;
    }

    // 结构库提纲条目的原文锚点：交给上层打开阅读器到对应页；不传回调时只拦截导航。
    const structureAnchor = target.closest('a[href^="studianda-structure:"]');
    if (structureAnchor instanceof HTMLAnchorElement) {
      event.preventDefault();
      event.stopPropagation();
      onOpenStructureAnchor?.(structureAnchor.getAttribute('href') ?? '');
      return;
    }

    // 图片：显示的就是原图，点击打开原图（onOpenAsset 收到原始 studianda-asset: 地址）。
    const assetImage = target.closest('img.kr-md-image');
    if (assetImage instanceof HTMLImageElement) {
      const original = imageAssetSource(assetImage);
      if (isNoteAssetUrl(original)) {
        event.preventDefault();
        event.stopPropagation();
        if (!onOpenAsset) {
          setAssetError('当前运行环境不支持打开本地图片。');
          return;
        }
        setAssetError('');
        void Promise.resolve(onOpenAsset(original)).catch((error: unknown) => {
          setAssetError(
            `打开图片失败：${error instanceof Error ? error.message : String(error)}`
          );
        });
        return;
      }
    }

    const anchor = target.closest('.kr-md-internal');
    if (!(anchor instanceof HTMLElement) || !event.currentTarget.contains(anchor)) return;
    // 内部引用不跳转 href="#"，交给上层按 kind 打开文献/批注/笔记。
    event.preventDefault();
    event.stopPropagation();
    const kind = anchor.dataset.internalKind;
    const documentId = anchor.dataset.internalDoc ?? '';
    const itemId = anchor.dataset.internalId ?? '';
    const label = anchor.dataset.internalLabel || anchor.textContent || '';
    if (!onOpenInternal || !documentId) return;
    if (kind === 'annotation' && itemId) {
      onOpenInternal({ kind: 'annotation', documentId, annotationId: itemId, label });
      return;
    }
    if (kind === 'note' && itemId) {
      onOpenInternal({ kind: 'note', documentId, noteId: itemId, label });
      return;
    }
    if (kind === 'document') {
      onOpenInternal({ kind: 'document', documentId, label });
    }
  };

  const handleCitePointerOver = (event: React.MouseEvent<HTMLDivElement>): void => {
    const button = citeButtonFrom(event.target);
    if (!button || !event.currentTarget.contains(button)) return;
    showCiteTip(button, button.dataset.anchorId ?? '');
  };

  const handleCitePointerOut = (event: React.MouseEvent<HTMLDivElement>): void => {
    const button = citeButtonFrom(event.target);
    if (!button) return;
    const next = event.relatedTarget;
    if (next instanceof Node && button.contains(next)) return;
    setCiteTip(null);
  };

  const handleCiteFocus = (event: React.FocusEvent<HTMLDivElement>): void => {
    const button = citeButtonFrom(event.target);
    if (!button || !event.currentTarget.contains(button)) return;
    showCiteTip(button, button.dataset.anchorId ?? '');
  };

  const handleCiteBlur = (event: React.FocusEvent<HTMLDivElement>): void => {
    if (!citeButtonFrom(event.target)) return;
    setCiteTip(null);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape' || !citeTip) return;
    // 先只关浮层，不让 Esc 顺带关掉外层对话框。
    event.stopPropagation();
    setCiteTip(null);
  };

  const activePreview = citeTip ? citationPreviews?.[citeTip.anchorId] : undefined;

  return (
    <>
      <div
        ref={rootRef}
        className={`kr-md${className ? ` ${className}` : ''}`}
        onClick={handleClick}
        onMouseOver={handleCitePointerOver}
        onMouseOut={handleCitePointerOut}
        onFocus={handleCiteFocus}
        onBlur={handleCiteBlur}
        onKeyDown={handleKeyDown}
        // renderMarkdown 的输出是白名单安全 HTML（所有用户文本都经过转义）。
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {citeTip ? (
        <div
          className="kr-md-cite-tip"
          role="tooltip"
          style={{
            left: citeTip.left + 'px',
            top: citeTip.top + 'px',
            transform: citeTip.above ? 'translateY(-100%)' : 'none'
          }}
        >
          {activePreview?.unresolved ? (
            <p className="kr-md-cite-tip__missing">
              该引用锚点在本轮来源里找不到，可能引用了未返回的结果或超出消息保存的来源上限；请核对原文。
            </p>
          ) : activePreview ? (
            <>
              <div className="kr-md-cite-tip__head">
                <span className="kr-md-cite-tip__label">
                  {activePreview.label || (activePreview.kind === 'web' ? '网页来源' : '文献来源')}
                </span>
                {typeof activePreview.page === 'number' ? (
                  <span className="kr-md-cite-tip__page">第 {activePreview.page} 页</span>
                ) : null}
                <span className="kr-md-cite-tip__kind">
                  {activePreview.kind === 'web' ? '网页' : '文献'}
                </span>
              </div>
              {activePreview.quote ? (
                <p className="kr-md-cite-tip__quote">「{activePreview.quote}」</p>
              ) : (
                <p className="kr-md-cite-tip__quote kr-md-cite-tip__quote--empty">
                  该来源没有摘录原文
                </p>
              )}
              <div className="kr-md-cite-tip__hint">点击上标可定位到原文</div>
            </>
          ) : (
            <p className="kr-md-cite-tip__missing">该引用锚点缺少可用的来源信息。</p>
          )}
        </div>
      ) : null}
      {assetError ? (
        <p className="kr-page-error kr-md__asset-error" role="alert">
          {assetError}
        </p>
      ) : null}
    </>
  );
}
