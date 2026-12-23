/**
 * 写作稿纸分页（打印版式）。
 *
 * 与 v0.1.55 的「整块分页」不同：这里按**行**切段落/标题，表格按**行**切，
 * 因此长段落会像 Word 一样在页底断开、下一页接着排。实现是只读克隆 + 离线量高，
 * 不改编辑区 DOM；预览页里每页的正文都是真实分页后的片段。
 *
 * 已知边界：
 * - 列表、引用块跨页时按整块移动（不按行切），避免拆坏列表结构；
 * - 图片高于一页时按比例缩到页高；
 * - 只处理从左到右、单栏稿纸；多栏导出仍以 Word 为准。
 */

export interface PaginationMetrics {
  /** 页面可用正文宽度（已扣左右页边距）。 */
  contentWidth: number;
  /** 页面可用正文高度（已扣上下页边距与页眉页脚）。 */
  contentHeight: number;
}

export interface PaginationResult {
  /** 每页的 HTML 片段（按文档顺序）。 */
  pages: string[][];
  /** 无法在页内完整排下、只能溢出的块数（供界面提示）。 */
  overflowBlocks: number;
}

const EPSILON = 0.5;

function marginsOf(element: Element): { top: number; bottom: number } {
  const style = window.getComputedStyle(element);
  const parse = (value: string): number => {
    const number = Number.parseFloat(value);
    return Number.isFinite(number) ? number : 0;
  };
  return { top: parse(style.marginTop), bottom: parse(style.marginBottom) };
}

/** 块在纸上占的高度：内容高 + 上下外边距。 */
function blockHeight(element: HTMLElement): number {
  const rect = element.getBoundingClientRect();
  const margins = marginsOf(element);
  return rect.height + margins.top + margins.bottom;
}

function classListOf(element: Element): DOMTokenList {
  return element.classList;
}

function isPageBreak(element: Element): boolean {
  return (
    classListOf(element).contains('kr-paper__pagebreak') ||
    classListOf(element).contains('kr-paper__page-break')
  );
}

/** 可整块移动 / 可按行切的正文块。 */
function isTextBlock(element: Element): boolean {
  const list = classListOf(element);
  return (
    list.contains('kr-paper__paragraph') ||
    element.tagName === 'P' ||
    /^H[1-6]$/.test(element.tagName)
  );
}

function isTableBlock(element: Element): boolean {
  return element.tagName === 'TABLE' || classListOf(element).contains('kr-paper__table');
}

function isFigureBlock(element: Element): boolean {
  return classListOf(element).contains('kr-paper__figure');
}

/** 取元素内所有非空文本节点（文档顺序）。 */
function textNodesOf(root: Node): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if ((node as Text).data.length > 0) nodes.push(node as Text);
  }
  return nodes;
}

/**
 * 按可用高度找断行位置：返回「第一个放不下的行」的字符偏移；找不到返回 -1。
 * 字符偏移与 textNodesOf 的拼接顺序一致。
 */
function scanOverflowLine(
  element: HTMLElement,
  available: number,
  /** 从块内这个 Y（px）之后开始算一页：编辑区分页线跨多页时用。 */
  fromY = 0
): { offset: number; top: number } | null {
  const blockRect = element.getBoundingClientRect();
  const nodes = textNodesOf(element);
  if (nodes.length === 0) return null;
  let offset = 0;
  let currentLineTop = Number.NaN;
  let currentLineBottom = Number.NaN;
  let lineStartOffset = 0;
  const range = document.createRange();
  for (const node of nodes) {
    const text = node.data;
    for (let index = 0; index < text.length; index += 1) {
      range.setStart(node, index);
      range.setEnd(node, index + 1);
      const rect = range.getBoundingClientRect();
      // 字符偏移必须每字符都递增；空白字符的矩形可能为空，只是不参与行高判断。
      const charOffset = offset;
      offset += 1;
      if (rect.height === 0 && rect.width === 0) continue;
      const top = rect.top - blockRect.top;
      const bottom = rect.bottom - blockRect.top;
      if (top < fromY - 1) continue;
      if (!Number.isFinite(currentLineTop) || top > currentLineBottom - 1) {
        // 新的一行：如果它已经放不下，断在行首。
        if (bottom - fromY > available + EPSILON) {
          return { offset: lineStartOffset, top };
        }
        currentLineTop = top;
        currentLineBottom = bottom;
        lineStartOffset = charOffset;
      } else {
        currentLineBottom = Math.max(currentLineBottom, bottom);
      }
    }
  }
  return null;
}

function findLineBreak(element: HTMLElement, available: number): number {
  const overflow = scanOverflowLine(element, available);
  return overflow ? overflow.offset : -1;
}

/**
 * 编辑区「分页线」用：块内第一条放不下的行的顶部（相对块顶，px）。
 *
 * 与预览分页同一套行扫描，保证稿纸上的虚线位置和分页预览的实际断点一致：
 * 线真的会从段落中间穿过，而不是只在块边界画线。
 */
export function pageBreakInsideBlock(
  element: HTMLElement,
  available: number,
  fromY = 0
): number | null {
  const overflow = scanOverflowLine(element, available, fromY);
  return overflow ? overflow.top : null;
}

/**
 * 在字符区间 [start, end) 上裁剪一个克隆块；同时清掉裁完变空的 inline 元素，
 * 避免预览里留下空 span 造成额外间距。
 */
function sliceText(clone: HTMLElement, start: number, end: number): HTMLElement {
  const nodes = textNodesOf(clone);
  let offset = 0;
  for (const node of nodes) {
    const nodeStart = offset;
    const nodeEnd = offset + node.data.length;
    offset = nodeEnd;
    const from = Math.max(start, nodeStart) - nodeStart;
    const to = Math.min(end, nodeEnd) - nodeStart;
    if (to <= from) {
      node.data = '';
      continue;
    }
    node.data = node.data.slice(from, to);
  }
  pruneEmptyInline(clone);
  return clone;
}

const KEEP_EMPTY = new Set(['IMG', 'BR', 'HR', 'SVG', 'INPUT', 'VIDEO', 'AUDIO', 'IFRAME']);

function pruneEmptyInline(root: HTMLElement): void {
  const candidates = root.querySelectorAll('span, em, strong, b, i, u, s, sup, sub, code, a');
  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    const element = candidates[index] as HTMLElement;
    if (KEEP_EMPTY.has(element.tagName)) continue;
    if (element.querySelector('img, br, svg, input, video, audio, iframe')) continue;
    if (element.textContent && element.textContent.length > 0) continue;
    element.remove();
  }
}

function measureHtml(html: string, contentWidth: number): number {
  const probe = document.createElement('div');
  probe.className = 'kr-paper kr-writing__paginate-probe';
  probe.style.width = `${contentWidth}px`;
  probe.style.padding = '0';
  probe.style.margin = '0';
  probe.style.maxWidth = 'none';
  probe.innerHTML = html;
  document.body.appendChild(probe);
  try {
    const child = probe.firstElementChild as HTMLElement | null;
    return child ? blockHeight(child) : 0;
  } finally {
    probe.remove();
  }
}

/**
 * 按行切一个文本块：返回若干能放下的片段（最后一段可能仍高于一页，由调用方处理）。
 */
function splitTextBlock(
  block: HTMLElement,
  host: HTMLElement,
  firstAvailable: number,
  pageHeight: number,
  _contentWidth: number
): Array<{ html: string; height: number }> {
  const total = textNodesOf(block).reduce((sum, node) => sum + node.data.length, 0);
  if (total === 0) return [];
  const parts: Array<{ html: string; height: number }> = [];
  let start = 0;
  let available = firstAvailable;
  let guard = 0;
  while (start < total && guard < 200) {
    guard += 1;
    const clone = block.cloneNode(true) as HTMLElement;
    const remainingSlice = sliceText(clone, start, total);
    // 必须在**已挂载**的容器里测量：detached 元素的 getBoundingClientRect/字符 Range
    // 全是 0，永远找不到断点（v0.1.56 的首个实现就踩了这个坑）。
    host.appendChild(clone);
    try {
      // 在整块克隆上找断点，再把断点映射回原始字符偏移。
      const cut = findLineBreak(clone, available);
      if (cut <= 0) {
        if (cut === -1) {
          // 剩余文字整段放得下：收尾，不要丢掉已经切好的页。
          const piece = sliceText(remainingSlice, 0, total - start);
          const height = blockHeight(piece);
          parts.push({ html: piece.outerHTML, height });
          start = total;
          break;
        }
        // 连第一行都放不下：整段交给调用方换页/溢出处理。
        clone.remove();
        return parts;
      }
      const piece = sliceText(remainingSlice, 0, cut);
      const height = blockHeight(piece);
      parts.push({ html: piece.outerHTML, height });
      start += cut;
      available = pageHeight;
    } finally {
      clone.remove();
    }
  }
  return parts;
}

/** 表格按行切：表头（thead）在每段重复；返回若干表格片段。 */
function splitTableBlock(
  table: HTMLTableElement,
  firstAvailable: number,
  pageHeight: number,
  contentWidth: number
): Array<{ html: string; height: number }> {
  const rows = [...table.rows];
  if (rows.length === 0) return [];
  const shell = table.cloneNode(false) as HTMLTableElement;
  // 只保留列组 / 表头 / 表体结构，行稍后分配。
  const colgroup = table.querySelector('colgroup');
  const thead = table.tHead;
  const headerRows = thead ? [...thead.rows] : [];
  const bodyRows = rows.filter((row) => !headerRows.includes(row));
  if (bodyRows.length === 0) return [];
  const chunks: HTMLTableRowElement[][] = [];
  let current: HTMLTableRowElement[] = [];
  let used = 0;
  let limit = firstAvailable;
  const rowHeights = new Map<HTMLTableRowElement, number>();
  for (const row of bodyRows) rowHeights.set(row, row.getBoundingClientRect().height);
  for (const row of bodyRows) {
    const height = rowHeights.get(row) ?? 0;
    if (current.length > 0 && used + height > limit + EPSILON) {
      chunks.push(current);
      current = [];
      used = 0;
      limit = pageHeight;
    }
    current.push(row);
    used += height;
  }
  if (current.length > 0) chunks.push(current);
  return chunks.map((chunk) => {
    const clone = shell.cloneNode(false) as HTMLTableElement;
    if (colgroup) clone.appendChild(colgroup.cloneNode(true));
    if (thead) clone.appendChild(thead.cloneNode(true));
    const tbody = document.createElement('tbody');
    for (const row of chunk) tbody.appendChild(row.cloneNode(true));
    clone.appendChild(tbody);
    const html = clone.outerHTML;
    return { html, height: measureHtml(html, contentWidth) };
  });
}

function shrinkTallFigure(html: string, pageHeight: number): string {
  const probe = document.createElement('div');
  probe.innerHTML = html;
  const figure = probe.firstElementChild as HTMLElement | null;
  if (!figure) return html;
  const image = figure.querySelector('img');
  if (image instanceof HTMLImageElement) {
    image.style.maxHeight = `${Math.max(80, pageHeight - 30)}px`;
    image.style.width = 'auto';
    image.style.height = 'auto';
    image.style.objectFit = 'contain';
  }
  return figure.outerHTML;
}

/**
 * 把稿纸 DOM（paperWrap 内 frontmatter + .kr-paper 子块）分页。
 */
export function paginateWritingPaper(
  wrap: HTMLElement,
  metrics: PaginationMetrics
): PaginationResult {
  const contentWidth = Math.max(120, metrics.contentWidth);
  const pageHeight = Math.max(120, metrics.contentHeight);
  const host = document.createElement('div');
  host.className = 'kr-writing kr-paper kr-writing__paginate-host';
  host.style.position = 'absolute';
  host.style.left = '-100000px';
  host.style.top = '0';
  host.style.width = `${contentWidth}px`;
  host.style.padding = '0';
  host.style.margin = '0';
  host.style.maxWidth = 'none';
  host.style.minHeight = '0';
  host.style.visibility = 'hidden';
  host.style.pointerEvents = 'none';

  const frontMatter = wrap.querySelector('.kr-writing__frontmatter--paper');
  if (frontMatter) host.appendChild(frontMatter.cloneNode(true));
  const paper = wrap.querySelector('.kr-paper');
  const blocks: HTMLElement[] = [];
  if (paper) {
    for (const child of [...paper.children]) {
      if (child instanceof HTMLElement) {
        // 去掉编辑辅助元素：块手柄 / 列手柄 / 批注气泡。
        const clone = child.cloneNode(true) as HTMLElement;
        clone
          .querySelectorAll(
            '.kr-paper__block-handle, .kr-paper__gutter, .kr-paper__col-handles, ' +
              '.kr-paper__comment-bubble, .kr-paper__note-popover'
          )
          .forEach((node) => node.remove());
        clone.querySelectorAll('[contenteditable]').forEach((node) => {
          node.setAttribute('contenteditable', 'false');
        });
        blocks.push(clone);
      }
    }
  }
  for (const block of blocks) host.appendChild(block);
  document.body.appendChild(host);

  const pages: string[][] = [[]];
  let used = 0;
  let overflowBlocks = 0;
  const nextPage = (): void => {
    if (pages[pages.length - 1]!.length === 0) return;
    pages.push([]);
    used = 0;
  };
  const append = (html: string, height: number): void => {
    pages[pages.length - 1]!.push(html);
    used += height;
  };

  try {
    for (const block of blocks) {
      if (isPageBreak(block)) {
        nextPage();
        continue;
      }
      const height = blockHeight(block);
      const available = pageHeight - used;
      if (height <= available + EPSILON) {
        append(block.outerHTML, height);
        continue;
      }
      const html = block.outerHTML;
      if (isTextBlock(block) && available > 24) {
        const parts = splitTextBlock(block, host, available, pageHeight, contentWidth);
        if (parts.length > 0) {
          for (const part of parts) {
            if (used > 0 && used + part.height > pageHeight + EPSILON) nextPage();
            append(part.html, part.height);
          }
          continue;
        }
      }
      if (isTableBlock(block) && available > 24) {
        const parts = splitTableBlock(
          block as HTMLTableElement,
          available,
          pageHeight,
          contentWidth
        );
        if (parts.length > 0) {
          for (const part of parts) {
            if (used > 0 && used + part.height > pageHeight + EPSILON) nextPage();
            append(part.html, part.height);
          }
          continue;
        }
      }
      if (used > 0) {
        nextPage();
        append(block.outerHTML, height);
        continue;
      }
      if (height > pageHeight + EPSILON) {
        overflowBlocks += 1;
        if (isFigureBlock(block)) {
          const shrunk = shrinkTallFigure(html, pageHeight);
          append(shrunk, measureHtml(shrunk, contentWidth));
          continue;
        }
      }
      append(block.outerHTML, height);
    }
  } finally {
    host.remove();
  }

  return { pages: pages.filter((page) => page.length > 0), overflowBlocks };
}
