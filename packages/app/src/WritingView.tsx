import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ChangeEvent as ReactChangeEvent, type DragEvent as ReactDragEvent } from 'react';
import { createPortal } from 'react-dom';
import { getAppPortalRoot, onHostKeyDown } from '@studianda/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiClient } from '@studianda/api-client';
import type { RuntimeAdapter } from './runtime.js';
import { QaChatPanel } from './QaChatPanel.js';
import { STATUS_LABELS } from './SubmissionDeskView.js';
import { appDialogs } from './dialogs.js';
import { CiteprocInlineCredit } from './ShellChrome.js';
import { FolderPromptDialog, type FolderPromptOptions } from './FolderPromptDialog.js';
import { FolderTree } from './FolderTree.js';
import { ShelfPane } from './ShelfPane.js';
import type {
  CitationCluster,
  CitationItem,
  CitationLocator,
  CitationLocatorLabel,
  CitationPart,
  CitationPartKind,
  SavedCitationPart,
  CitationStyleInfo,
  DocumentSummary,
  ExportManuscriptResult,
  InlineNode,
  ManuscriptBlock,
  ManuscriptEnvelope,
  ManuscriptFile,
  ManuscriptRenderResult,
  ManuscriptSummary,
  ExternalWritingRecord,
  PreflightReport,
  TypesetTemplateDetail,
  WritingAiLedgerResponse,
  WritingAiStatementPreview,
  WritingAiStatementExportResult
} from '@studianda/shared';
import {
  PaperEditor,
  buildTableGrid,
  locateTableCell,
  mergeTableSelection,
  normalizeTableColumnWidths,
  splitTableCellAt,
  tableColumnCount,
  tableSelectionRect,
  type TableCellSelection
} from './PaperEditor.js';
import {
  WritingRibbon,
  WritingBibliographyDialog,
  WritingPageSetupDialog,
  WritingTemplateConflictPanel,
  buildFormatConflicts,
  collectManualFormats,
  summarizeTemplateFormats,
  type FormatDecision,
  type ManualFormatItem,
  type WritingRibbonTabId
} from './WritingToolbarTabs.js';
import { WritingIcon } from './writing-icons.js';
import { pageBreakInsideBlock, paginateWritingPaper } from './writing-pagination.js';
import {
  assessCitationReadiness,
  citationMissingText,
  creatorDisplayName,
  normalizeCreators,
  parseAuthorTextToCreators,
  normalizePageLocator,
  type DocumentCreator
} from '@studianda/shared';
import {
  findInManuscript,
  replaceInManuscript,
  type FindHit,
  type FindOptions
} from './writing-find.js';

type LandingStatus =
  | 'unsubmitted'
  | 'in_progress'
  | 'accepted'
  | 'published'
  | 'closed'
  | 'external';

const LANDING_STATUS_LABELS: Record<LandingStatus, string> = {
  unsubmitted: '未投稿',
  in_progress: '投稿中',
  accepted: '已录用',
  published: '已发表',
  closed: '被拒/撤回',
  external: '外部链接'
};

const LANDING_STATUS_ORDER: LandingStatus[] = [
  'unsubmitted',
  'in_progress',
  'accepted',
  'published',
  'closed',
  'external'
];

function landingStatusFromSubmission(status: string): LandingStatus {
  if (status === 'accepted') return 'accepted';
  if (status === 'published') return 'published';
  if (status === 'rejected' || status === 'withdrawn') return 'closed';
  return 'in_progress';
}

type LandingEntry =
  | {
      kind: 'native';
      id: string;
      title: string;
      updated: string;
      projectId: string;
      folderPath: string;
      status: LandingStatus;
      searchText: string;
      native: ManuscriptSummary;
    }
  | {
      kind: 'external';
      id: string;
      title: string;
      updated: string;
      projectId: string;
      folderPath: string;
      status: 'external';
      searchText: string;
      external: ExternalWritingRecord;
    };

export interface WritingViewProps {
  api: ApiClient;
  documents: DocumentSummary[];
  /** 保留旧宿主的跳转入口；新写作面里知识库只通过 AI 助手参考，不再直接插入提纲。 */
  onOpenStructure?: () => void;
  onOpenDocument?: (documentId: string, page?: number) => void;
  /** 在系统文件管理器中显示导出的 docx；不提供时只显示路径。 */
  onRevealFile?: (path: string) => Promise<{ ok: boolean; message?: string }> | void;
  /** 写作助手复用完整 Agent 会话，需要宿主的运行时适配器。 */
  adapter?: RuntimeAdapter;
  /** 是否打开了某篇稿件（进入稿纸编辑）：外壳据此切换常规布局 / 顶栏锁定布局。 */
  onManuscriptOpenChange?: (open: boolean) => void;
  /** 学习计时：稿件全文载入稿纸后才上报 id；列表/加载中/切换/卸载为 null。 */
  onActiveManuscriptChange?: (manuscriptId: string | null) => void;
  /** 来自投稿台「回到写作稿」：挂载后打开指定稿件。 */
  initialWritingId?: string | null;
  onInitialWritingHandled?: () => void;
  /** 工具栏「投稿」快捷入口：把当前语义稿件 id 与标题交给外壳切到投稿台。 */
  onOpenSubmissions?: (target: { writingId: string; writingTitle?: string }) => void;
}

const LOCATOR_LABELS: Array<{ value: CitationLocatorLabel; label: string }> = [
  { value: 'page', label: '页' },
  { value: 'chapter', label: '章' },
  { value: 'section', label: '节' },
  { value: 'paragraph', label: '段' },
  { value: 'volume', label: '卷' },
  { value: 'issue', label: '期' },
  { value: 'figure', label: '图' },
  { value: 'table', label: '表' },
  { value: 'note', label: '注' }
];

function newId(): string {
  try {
    return globalThis.crypto.randomUUID();
  } catch {
    return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

interface AssistantRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const ASSISTANT_RECT_KEY = 'studianda.writing.assistant.rect.v1';
/** 功能区收起状态（Word 习惯：记住上次是展开还是收起）。 */
const RIBBON_COLLAPSED_KEY = 'studianda.writing.ribbon.collapsed.v1';
/** 分节符类型 → 中文（Word：下一页 / 连续 / 偶数页 / 奇数页）。 */
const SECTION_START_LABELS: Record<
  'nextPage' | 'continuous' | 'evenPage' | 'oddPage',
  string
> = {
  nextPage: '下一页',
  continuous: '连续',
  evenPage: '偶数页',
  oddPage: '奇数页'
};
const ASSISTANT_MIN_WIDTH = 330;
const ASSISTANT_MIN_HEIGHT = 360;

function clampAssistantRect(rect: AssistantRect): AssistantRect {
  const viewportWidth = typeof window === 'undefined' ? 1440 : window.innerWidth;
  const viewportHeight = typeof window === 'undefined' ? 900 : window.innerHeight;
  const width = Math.max(ASSISTANT_MIN_WIDTH, Math.min(rect.width, Math.max(ASSISTANT_MIN_WIDTH, viewportWidth - 16)));
  const height = Math.max(ASSISTANT_MIN_HEIGHT, Math.min(rect.height, Math.max(ASSISTANT_MIN_HEIGHT, viewportHeight - 16)));
  return {
    x: Math.max(8, Math.min(rect.x, Math.max(8, viewportWidth - width - 8))),
    y: Math.max(8, Math.min(rect.y, Math.max(8, viewportHeight - height - 8))),
    width,
    height
  };
}

function defaultAssistantRect(): AssistantRect {
  const viewportWidth = typeof window === 'undefined' ? 1440 : window.innerWidth;
  const viewportHeight = typeof window === 'undefined' ? 900 : window.innerHeight;
  const width = Math.min(420, Math.max(ASSISTANT_MIN_WIDTH, viewportWidth - 32));
  const height = Math.min(720, Math.max(ASSISTANT_MIN_HEIGHT, viewportHeight - 140));
  return clampAssistantRect({ x: viewportWidth - width - 20, y: 72, width, height });
}

function loadAssistantRect(): AssistantRect {
  try {
    const raw = localStorage.getItem(ASSISTANT_RECT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AssistantRect>;
      if (
        typeof parsed.x === 'number' && typeof parsed.y === 'number' &&
        typeof parsed.width === 'number' && typeof parsed.height === 'number' &&
        [parsed.x, parsed.y, parsed.width, parsed.height].every(Number.isFinite)
      ) {
        return clampAssistantRect({ x: parsed.x, y: parsed.y, width: parsed.width, height: parsed.height });
      }
    }
  } catch {
    // corrupt stored rect: fall back to default
  }
  return defaultAssistantRect();
}

/**
 * 「模板与手动设置」里逐项选择的持久化。
 *
 * 取舍：没有写进稿件 `meta.formatOverrides`，而是按稿件 id 存 localStorage。
 * 原因：共享类型的 `ManuscriptMeta` 由其他同事在改，纯增量加字段仍会撞同一个文件；
 * 而这里的选择只是「导出时的偏好」，不是稿件内容，按机器保存足够。
 * 若以后要跨设备一致，再把 decisions 提升到稿件 meta 即可（key 结构保持不变）。
 */
const FORMAT_DECISIONS_KEY_PREFIX = 'studianda.writing.formatDecisions.v1:';

function loadFormatDecisions(writingId: string | null): Record<string, FormatDecision> {
  if (!writingId) return {};
  try {
    const raw = localStorage.getItem(`${FORMAT_DECISIONS_KEY_PREFIX}${writingId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const decisions: Record<string, FormatDecision> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (value === 'manual' || value === 'template') decisions[key] = value;
    }
    return decisions;
  } catch {
    return {};
  }
}

function persistFormatDecisions(writingId: string | null, decisions: Record<string, FormatDecision>): void {
  if (!writingId) return;
  try {
    localStorage.setItem(`${FORMAT_DECISIONS_KEY_PREFIX}${writingId}`, JSON.stringify(decisions));
  } catch {
    // localStorage 不可用（隐私模式 / 配额）时只保留本次会话的选择。
  }
}

function formatTime(value: string): string {
  return value.replace('T', ' ').replace(/\..*$/, '').slice(0, 16);
}

/* --------------------------- 编辑器内插图（note-assets 原图 + 预览） --------------------------- */

/**
 * 插图资源走 note-assets（v0.1.52）。
 *
 * 原图存进数据目录 `note-assets/`，稿件里只记 `studianda-asset://note-assets/<file>`：
 * - 写作界面渲染时直接使用原图（不再有缩略图）；
 * - DOCX 导出直接读原图，分辨率与裁切信息都不丢；
 * - 不再有 1 MB 的客户端上限（note-assets 自身有 50MB / 5000 万像素的安全上限）。
 * WebP 在插入前用 canvas 转成 PNG：Word 对 WebP 支持不稳定，转 PNG 后导出最稳。
 */
const IMAGE_MIME_WHITELIST = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
/** 导出层直接支持的格式；其余格式先转 PNG。 */
const IMAGE_MIME_EXPORTABLE = new Set(['image/png', 'image/jpeg', 'image/gif']);

/** 本地图片 → PNG data URL（给 WebP / 其他浏览器能解码但 Word 不稳的格式用）。 */
function convertImageToPng(dataUrl: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth || image.width;
        canvas.height = image.naturalHeight || image.height;
        const context = canvas.getContext('2d');
        if (!context || canvas.width <= 0 || canvas.height <= 0) {
          reject(new Error('无法读取图片像素尺寸'));
          return;
        }
        context.drawImage(image, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      } catch (error) {
        reject(error instanceof Error ? error : new Error('图片转换失败'));
      }
    };
    image.onerror = () => reject(new Error('图片解码失败'));
    image.src = dataUrl;
  });
}

/** 读取本地图片为 data URL（优先 FileReader；不可用时退回 arrayBuffer + btoa）。 */
function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      void file
        .arrayBuffer()
        .then((buffer) => {
          const bytes = new Uint8Array(buffer);
          let binary = '';
          for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]!);
          resolve(`data:${file.type || 'image/png'};base64,${btoa(binary)}`);
        })
        .catch(reject);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('读取失败'));
    reader.readAsDataURL(file);
  });
}

/** 从 data URL 里读 PNG / GIF / JPEG 的像素宽高（读不出就不写 width / height，导出层会兜底）。 */
function readDataUrlImageSize(dataUrl: string): { width: number; height: number } | null {
  try {
    const comma = dataUrl.indexOf(',');
    if (comma < 0) return null;
    if (!/;base64/i.test(dataUrl.slice(0, comma))) return null;
    const binary = atob(dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    // PNG：8 字节签名 + IHDR，宽高在 16 / 20 的大端 uint32。
    if (
      bytes.length >= 24 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    ) {
      const width = ((bytes[16]! << 24) | (bytes[17]! << 16) | (bytes[18]! << 8) | bytes[19]!) >>> 0;
      const height = ((bytes[20]! << 24) | (bytes[21]! << 16) | (bytes[22]! << 8) | bytes[23]!) >>> 0;
      if (width > 0 && height > 0) return { width, height };
      return null;
    }
    // GIF：宽高在 6 / 8 的小端 uint16。
    if (bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
      const width = bytes[6]! | (bytes[7]! << 8);
      const height = bytes[8]! | (bytes[9]! << 8);
      if (width > 0 && height > 0) return { width, height };
      return null;
    }
    // JPEG：扫描 SOF0–SOF15（排除 DHT / JPG / DAC）读真实宽高。
    if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      let offset = 2;
      while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff) {
          offset += 1;
          continue;
        }
        const marker = bytes[offset + 1]!;
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          const height = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
          const width = (bytes[offset + 7]! << 8) | bytes[offset + 8]!;
          if (width > 0 && height > 0) return { width, height };
        }
        const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
        offset += 2 + Math.max(2, length);
      }
    }
  } catch {
    // data URL 损坏 / 非 base64：当作读不出尺寸，不影响插入。
  }
  return null;
}

/** activeBlockId 所在的顶层块下标（表格单元格、列表项都能回溯到它们的顶层块），找不到返回 -1。 */
function topLevelBlockIndexOf(manuscript: ManuscriptFile, activeBlockId: string | null): number {
  if (!activeBlockId) return -1;
  const direct = manuscript.body.findIndex((block) => block.id === activeBlockId);
  if (direct >= 0) return direct;
  if (activeBlockId.startsWith('list:')) {
    const listId = activeBlockId.split(':')[1] ?? '';
    return manuscript.body.findIndex((block) => block.type === 'list' && block.id === listId);
  }
  return manuscript.body.findIndex(
    (block) =>
      block.type === 'table' &&
      block.rows.some((row) => row.cells.some((cell) => cell.id === activeBlockId))
  );
}

function cloneManuscript(manuscript: ManuscriptFile): ManuscriptFile {
  return JSON.parse(JSON.stringify(manuscript)) as ManuscriptFile;
}

function inlinePlainText(nodes: readonly InlineNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === 'text') return node.text;
      if (node.type === 'link') return node.text;
      if (node.type === 'citationCluster') return '[引文]';
      if (node.type === 'noteRef') return '[注]';
      if (node.type === 'inlineMath') return node.latex ?? '公式';
      if (node.type === 'crossRef') return '[交叉引用]';
      return '';
    })
    .join('');
}

type FormattableBlock = Extract<ManuscriptBlock, { type: 'paragraph' | 'heading' | 'quote' }>;

function quoteContentToInline(quote: Extract<ManuscriptBlock, { type: 'quote' }>): InlineNode[] {
  const parts: InlineNode[][] = [];
  for (const child of quote.blocks) {
    if (child.type === 'paragraph') parts.push(child.content);
    else {
      for (const item of child.items) parts.push([{ type: 'text', text: '• ' }, ...item.content]);
    }
  }
  const out: InlineNode[] = [];
  parts.forEach((part, index) => {
    if (index > 0) out.push({ type: 'text', text: '\n' });
    out.push(...part);
  });
  return out;
}

/** 当前可设置段落样式的正文 / 标题块。焦点不在这些块上时不擅自改别的段落。 */
function formatTargetOf(
  manuscript: ManuscriptFile,
  activeBlockId: string | null
): { index: number; block: FormattableBlock } | null {
  if (activeBlockId) {
    const index = manuscript.body.findIndex((block) => block.id === activeBlockId);
    const block = index >= 0 ? manuscript.body[index] : undefined;
    return block && (block.type === 'paragraph' || block.type === 'heading' || block.type === 'quote')
      ? { index, block }
      : null;
  }
  const emptyIndex = manuscript.body.findIndex((block) => block.type === 'paragraph' && block.content.length === 0);
  if (emptyIndex >= 0) {
    return { index: emptyIndex, block: manuscript.body[emptyIndex] as FormattableBlock };
  }
  for (let index = manuscript.body.length - 1; index >= 0; index -= 1) {
    const block = manuscript.body[index];
    if (block && (block.type === 'paragraph' || block.type === 'heading')) return { index, block };
  }
  return null;
}

function activeTableCellOf(
  manuscript: ManuscriptFile,
  activeBlockId: string | null
): { tableIndex: number; rowIndex: number; cellIndex: number } | null {
  if (!activeBlockId) return null;
  for (const [tableIndex, block] of manuscript.body.entries()) {
    if (block.type !== 'table') continue;
    for (const [rowIndex, row] of block.rows.entries()) {
      for (const [cellIndex, cell] of row.cells.entries()) {
        if (cell.id === activeBlockId) return { tableIndex, rowIndex, cellIndex };
      }
    }
  }
  return null;
}

function activeListOf(
  manuscript: ManuscriptFile,
  activeBlockId: string | null
): { index: number; block: Extract<ManuscriptBlock, { type: 'list' }> } | null {
  if (!activeBlockId) return null;
  let listId: string | null = null;
  if (activeBlockId.startsWith('list:')) listId = activeBlockId.split(':')[1] ?? null;
  else {
    const direct = manuscript.body.find((block) => block.id === activeBlockId);
    if (direct?.type === 'list') listId = direct.id;
  }
  if (!listId) return null;
  const index = manuscript.body.findIndex((block) => block.id === listId && block.type === 'list');
  if (index < 0) return null;
  return { index, block: manuscript.body[index] as Extract<ManuscriptBlock, { type: 'list' }> };
}

function collectNoteMarkers(manuscript: ManuscriptFile): {
  markers: Map<string, string>;
  ordered: Array<{ id: string; number: string }>;
} {
  const markers = new Map<string, string>();
  const ordered: Array<{ id: string; number: string }> = [];
  let counter = 0;
  const seen = new Set<string>();
  const visitInline = (nodes: readonly InlineNode[]): void => {
    for (const node of nodes) {
      if (node.type !== 'noteRef' || seen.has(node.noteId)) continue;
      seen.add(node.noteId);
      const note = manuscript.notes[node.noteId];
      if (!note) continue;
      counter += 1;
      const number = String(counter);
      markers.set(note.id, number);
      ordered.push({ id: note.id, number });
    }
  };
  const walk = (blocks: readonly ManuscriptBlock[]): void => {
    for (const block of blocks) {
      if (block.type === 'paragraph' || block.type === 'heading') visitInline(block.content);
      else if (block.type === 'list') {
        for (const item of block.items) {
          visitInline(item.content);
          for (const child of item.children ?? []) walk([child]);
        }
      } else if (block.type === 'quote') walk(block.blocks);
      else if (block.type === 'table') {
        if (block.caption) visitInline(block.caption.content);
        for (const row of block.rows) for (const cell of row.cells) visitInline(cell.content);
      } else if (block.type === 'figure' || block.type === 'equation') {
        if (block.caption) visitInline(block.caption.content);
      }
    }
  };
  walk(manuscript.body);
  return { markers, ordered };
}

function notePlainText(note: { blocks: ManuscriptBlock[] }): string {
  return note.blocks
    .flatMap((block) => {
      if (block.type === 'paragraph' || block.type === 'heading') return [inlinePlainText(block.content)];
      if (block.type === 'list') return block.items.map((item) => `• ${inlinePlainText(item.content)}`);
      return [];
    })
    .join('\n\n');
}

/** 把命中在稿纸里滚到可见，并尽量选中对应文字（Word 式「下一个 / 上一个」）。 */
function selectFindHitInPaper(hit: FindHit, caseSensitive: boolean): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const attrValue = (value: string): string => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  try {
    if (hit.path.noteId) {
      const row = document.querySelector(`[data-note-id="${attrValue(hit.path.noteId)}"]`) as HTMLElement | null;
      const area = row?.querySelector('textarea') as HTMLTextAreaElement | null;
      if (row && area) {
        const index = nearestOccurrenceIndex(area.value, hit.text, hit.start, caseSensitive);
        if (index >= 0) {
          area.setSelectionRange(index, index + hit.text.length);
        }
        row.scrollIntoView({ block: 'center', behavior: 'smooth' });
        return;
      }
      document.querySelector('.kr-writing__notes')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }

    const domKey = hit.path.domKey;
    const root = domKey
      ? (document.querySelector(`[data-writing-block="${attrValue(domKey)}"]`) as HTMLElement | null)
      : null;
    if (!root) {
      document
        .querySelector(`[data-block-id="${attrValue(hit.blockId)}"]`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }

    const textNodes: Text[] = [];
    let fullText = '';
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      textNodes.push(node);
      fullText += node.data;
    }
    const index = nearestOccurrenceIndex(fullText, hit.text, hit.start, caseSensitive);
    if (index < 0) {
      root.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    const range = document.createRange();
    let cursor = index;
    let startNode: Text | null = null;
    let startOffset = 0;
    for (const node of textNodes) {
      if (cursor <= node.data.length) {
        startNode = node;
        startOffset = cursor;
        break;
      }
      cursor -= node.data.length;
    }
    let endCursor = index + hit.text.length;
    let endNode: Text | null = null;
    let endOffset = 0;
    for (const node of textNodes) {
      if (endCursor <= node.data.length) {
        endNode = node;
        endOffset = endCursor;
        break;
      }
      endCursor -= node.data.length;
    }
    if (!startNode || !endNode) {
      root.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    root.scrollIntoView({ block: 'center', behavior: 'smooth' });
  } catch {
    // 定位失败不影响查找计数与替换；例如无完整 Selection 的测试环境会走到这里。
  }
}

/** 在渲染后的文本里找离期望偏移最近的一处命中，兼容编辑生成的占位节点造成的偏移差。 */
function nearestOccurrenceIndex(
  text: string,
  needle: string,
  expected: number,
  caseSensitive: boolean
): number {
  if (!needle) return -1;
  const haystack = caseSensitive ? text : text.toLowerCase();
  const target = caseSensitive ? needle : needle.toLowerCase();
  if (!target) return -1;
  let best = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  let from = 0;
  while (from <= haystack.length - target.length) {
    const index = haystack.indexOf(target, from);
    if (index < 0) break;
    const distance = Math.abs(index - expected);
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
    from = index + Math.max(1, target.length);
  }
  return best;
}

type InlineArrayVisitor = (nodes: InlineNode[]) => void;

function visitManuscriptInlines(manuscript: ManuscriptFile, visit: InlineArrayVisitor): void {
  const walkBlock = (block: ManuscriptBlock): void => {
    switch (block.type) {
      case 'heading':
      case 'paragraph':
        visit(block.content);
        break;
      case 'list':
        for (const item of block.items) {
          visit(item.content);
          for (const child of item.children ?? []) walkBlock(child);
        }
        break;
      case 'quote':
        for (const child of block.blocks) walkBlock(child);
        break;
      case 'figure':
        if (block.caption) visit(block.caption.content);
        break;
      case 'table':
        if (block.caption) visit(block.caption.content);
        for (const row of block.rows) for (const cell of row.cells) visit(cell.content);
        break;
      case 'equation':
        if (block.caption) visit(block.caption.content);
        break;
      default:
        break;
    }
  };
  for (const block of manuscript.body) walkBlock(block);
  for (const note of Object.values(manuscript.notes)) for (const block of note.blocks) walkBlock(block);
  for (const abstract of manuscript.meta.abstracts) for (const paragraph of abstract.paragraphs) visit(paragraph);
}

function findCluster(manuscript: ManuscriptFile, clusterId: string): CitationCluster | null {
  let found: CitationCluster | null = null;
  visitManuscriptInlines(manuscript, (nodes) => {
    for (const node of nodes) {
      if (node.type === 'citationCluster' && node.id === clusterId) found = node;
    }
  });
  return found;
}

function replaceCluster(
  manuscript: ManuscriptFile,
  clusterId: string,
  update: (cluster: CitationCluster) => CitationCluster | null
): ManuscriptFile {
  const next = cloneManuscript(manuscript);
  visitManuscriptInlines(next, (nodes) => {
    for (let index = nodes.length - 1; index >= 0; index -= 1) {
      const node = nodes[index];
      if (node?.type !== 'citationCluster' || node.id !== clusterId) continue;
      const replacement = update(JSON.parse(JSON.stringify(node)) as CitationCluster);
      if (replacement) nodes[index] = replacement;
      else nodes.splice(index, 1);
    }
  });
  return next;
}

function insertCluster(
  manuscript: ManuscriptFile,
  activeBlockId: string | null,
  cluster: CitationCluster
): { manuscript: ManuscriptFile; blockId: string } {
  const next = cloneManuscript(manuscript);
  const active = next.body.find((block) => block.id === activeBlockId);
  let target = active && (active.type === 'paragraph' || active.type === 'heading') ? active : undefined;
  if (!target) {
    const bibliographyIndex = next.body.findIndex((block) => block.type === 'bibliography');
    const insertAt = bibliographyIndex >= 0 ? bibliographyIndex : next.body.length;
    target = { id: newId(), type: 'paragraph', content: [] };
    next.body.splice(insertAt, 0, target);
  }
  target.content = [...target.content, cluster];
  return { manuscript: next, blockId: target.id };
}

function styleLabel(style: CitationStyleInfo | undefined, fallbackId: string): string {
  if (!style) return fallbackId;
  const suffix = style.edition === 'custom' ? ' · 自定义' : style.edition === 'imported' ? ' · 导入' : '';
  return `${style.title}${suffix}${style.noteStyle ? '（注释体，写作中暂未完整支持）' : ''}`;
}

function summaryTitle(item: ManuscriptSummary): string {
  return item.title || '未命名稿件';
}

function AbstractEditor({
  manuscript,
  onChange
}: {
  manuscript: ManuscriptFile;
  onChange(next: ManuscriptFile): void;
}) {
  const groups = manuscript.meta.abstracts.length
    ? manuscript.meta.abstracts
    : [{ id: '__new__', language: manuscript.meta.language, paragraphs: [] as InlineNode[][] }];
  return (
    <div className="kr-writing__frontmatter-group">
      {groups.map((group) => {
        const synthetic = group.id === '__new__';
        const value = group.paragraphs.map((paragraph) => inlinePlainText(paragraph)).join('\n\n');
        return (
          <label key={group.id} className="kr-writing__frontmatter-field">
            <span>{group.language === 'zh-CN' ? '摘要' : group.language === 'en-US' ? 'Abstract' : `摘要（${group.language}）`}</span>
            <textarea
              rows={4}
              value={value}
              placeholder="输入摘要，空行分段"
              onChange={(event) => {
                const next = cloneManuscript(manuscript);
                const paragraphs = event.target.value
                  .split(/\n\s*\n/)
                  .map((part) => part.trim())
                  .filter(Boolean)
                  .map((part) => [{ type: 'text', text: part } as InlineNode]);
                if (synthetic) {
                  if (paragraphs.length === 0) return;
                  next.meta.abstracts = [
                    ...next.meta.abstracts,
                    { id: newId(), language: group.language, paragraphs }
                  ];
                } else {
                  next.meta.abstracts = next.meta.abstracts.map((candidate) =>
                    candidate.id === group.id ? { ...candidate, paragraphs } : candidate
                  );
                }
                onChange(next);
              }}
            />
          </label>
        );
      })}
    </div>
  );
}

function KeywordsEditor({
  manuscript,
  onChange
}: {
  manuscript: ManuscriptFile;
  onChange(next: ManuscriptFile): void;
}) {
  const groups = manuscript.meta.keywords.length
    ? manuscript.meta.keywords
    : [{ id: '__new__', language: manuscript.meta.language, terms: [] as string[] }];
  return (
    <div className="kr-writing__frontmatter-group">
      {groups.map((group) => {
        const synthetic = group.id === '__new__';
        return (
          <label key={group.id} className="kr-writing__frontmatter-field">
            <span>{group.language === 'zh-CN' ? '关键词' : group.language === 'en-US' ? 'Keywords' : `关键词（${group.language}）`}</span>
            <input
              type="text"
              value={group.terms.join('；')}
              placeholder="用分号或逗号分隔，例如：学术写作；结构建模"
              onChange={(event) => {
                const terms = event.target.value
                  .split(/[;；,，\n]/)
                  .map((term) => term.trim())
                  .filter(Boolean);
                const next = cloneManuscript(manuscript);
                if (synthetic) {
                  if (terms.length === 0) return;
                  next.meta.keywords = [...next.meta.keywords, { id: newId(), language: group.language, terms }];
                } else {
                  next.meta.keywords = next.meta.keywords.map((candidate) =>
                    candidate.id === group.id ? { ...candidate, terms } : candidate
                  );
                }
                onChange(next);
              }}
            />
          </label>
        );
      })}
    </div>
  );
}

function FrontMatterEditor({
  manuscript,
  onChange
}: {
  manuscript: ManuscriptFile;
  onChange(next: ManuscriptFile): void;
}) {
  const meta = manuscript.meta;
  const updateAuthors = (authors: ManuscriptFile['meta']['authors']): void => {
    onChange({ ...manuscript, meta: { ...manuscript.meta, authors } });
  };
  const updateAffiliations = (
    affiliations: ManuscriptFile['meta']['affiliations'],
    removeId?: string
  ): void => {
    const authors = removeId
      ? manuscript.meta.authors.map((author) => ({
          ...author,
          ...(author.affiliations
            ? { affiliations: author.affiliations.filter((id) => id !== removeId) }
            : {})
        }))
      : undefined;
    onChange({
      ...manuscript,
      meta: {
        ...manuscript.meta,
        affiliations,
        ...(authors ? { authors } : {})
      }
    });
  };

  return (
    <div className="kr-writing__frontmatter kr-writing__frontmatter--paper">
      <input
        className="kr-paper__title-input"
        aria-label="论文标题"
        value={meta.title}
        maxLength={200}
        placeholder="在此输入论文标题"
        onChange={(event) => onChange({ ...manuscript, meta: { ...manuscript.meta, title: event.target.value } })}
      />
      <label className="kr-writing__frontmatter-field kr-writing__subtitle-field">
        <span>副标题</span>
        <input
          type="text"
          aria-label="副标题"
          value={meta.subtitle ?? ''}
          placeholder="可选"
          onChange={(event) =>
            onChange({ ...manuscript, meta: { ...manuscript.meta, subtitle: event.target.value || undefined } })
          }
        />
      </label>

      <div className="kr-writing__people-block">
        <div className="kr-writing__people-head">
          <span>作者</span>
          <button
            type="button"
            className="kr-writing__mini-btn"
            onClick={() => updateAuthors([...meta.authors, { id: newId(), name: '' }])}
          >
            ＋ 添加作者
          </button>
        </div>
        {meta.authors.length === 0 ? (
          <p className="kr-writing__people-empty">还没有作者，点「添加作者」录入。</p>
        ) : (
          <div className="kr-writing__people-list">
            {meta.authors.map((author, index) => (
              <div key={author.id} className="kr-writing__author-row">
                <span className="kr-writing__people-index">{index + 1}</span>
                <input
                  className="kr-writing__people-name"
                  aria-label={`作者 ${index + 1}`}
                  value={author.name}
                  placeholder="作者姓名"
                  onChange={(event) =>
                    updateAuthors(
                      meta.authors.map((candidate) =>
                        candidate.id === author.id ? { ...candidate, name: event.target.value } : candidate
                      )
                    )
                  }
                />
                {meta.affiliations.length > 0 ? (
                  <span className="kr-writing__author-affiliations" aria-label={`作者 ${index + 1} 的单位`}>
                    {meta.affiliations.map((affiliation, affiliationIndex) => {
                      const checked = author.affiliations?.includes(affiliation.id) ?? false;
                      return (
                        <label key={affiliation.id} title={affiliation.name || `单位 ${affiliationIndex + 1}`}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(event) => {
                              const current = new Set(author.affiliations ?? []);
                              if (event.target.checked) current.add(affiliation.id);
                              else current.delete(affiliation.id);
                              const next = [...current];
                              updateAuthors(
                                meta.authors.map((candidate) =>
                                  candidate.id === author.id
                                    ? {
                                        ...candidate,
                                        ...(next.length > 0 ? { affiliations: next } : { affiliations: undefined })
                                      }
                                    : candidate
                                )
                              );
                            }}
                          />
                          {affiliationIndex + 1}
                        </label>
                      );
                    })}
                  </span>
                ) : null}
                <label className="kr-writing__corresponding">
                  <input
                    type="checkbox"
                    checked={author.corresponding ?? false}
                    onChange={(event) =>
                      updateAuthors(
                        meta.authors.map((candidate) =>
                          candidate.id === author.id
                            ? { ...candidate, corresponding: event.target.checked || undefined }
                            : candidate
                        )
                      )
                    }
                  />
                  通讯作者
                </label>
                <button
                  type="button"
                  className="kr-writing__people-remove"
                  aria-label={`移除作者 ${index + 1}`}
                  title="移除作者"
                  onClick={() => updateAuthors(meta.authors.filter((candidate) => candidate.id !== author.id))}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="kr-writing__people-block">
        <div className="kr-writing__people-head">
          <span>单位</span>
          <button
            type="button"
            className="kr-writing__mini-btn"
            onClick={() => updateAffiliations([...meta.affiliations, { id: newId(), name: '' }])}
          >
            ＋ 添加单位
          </button>
        </div>
        {meta.affiliations.length === 0 ? (
          <p className="kr-writing__people-empty">还没有单位。添加后可在上方的作者行勾选所属单位（1、2…对应这里的编号）。</p>
        ) : (
          <div className="kr-writing__people-list">
            {meta.affiliations.map((affiliation, index) => (
              <div key={affiliation.id} className="kr-writing__affiliation-row">
                <span className="kr-writing__people-index">{index + 1}</span>
                <input
                  className="kr-writing__people-name"
                  aria-label={`单位 ${index + 1}`}
                  value={affiliation.name}
                  placeholder="单位全称"
                  onChange={(event) =>
                    updateAffiliations(
                      meta.affiliations.map((candidate) =>
                        candidate.id === affiliation.id ? { ...candidate, name: event.target.value } : candidate
                      )
                    )
                  }
                />
                <button
                  type="button"
                  className="kr-writing__people-remove"
                  aria-label={`移除单位 ${index + 1}`}
                  title="移除单位"
                  onClick={() => updateAffiliations(meta.affiliations.filter((candidate) => candidate.id !== affiliation.id), affiliation.id)}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <AbstractEditor manuscript={manuscript} onChange={onChange} />
      <KeywordsEditor manuscript={manuscript} onChange={onChange} />
    </div>
  );
}
function CitationPickerDialog({
  documents,
  onCancel,
  onInsert
}: {
  documents: DocumentSummary[];
  onCancel(): void;
  onInsert(documentIds: string[]): void;
}) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);
  // 输入 @ 打开浮窗时，输入法可能把 @ 作为组合文本再提交一次；立即聚焦就会把它
  // 带进搜索框，用户必须先删掉 @ 才能看到文献。这里延迟聚焦，并过滤开头的 @。
  useEffect(() => {
    const timer = window.setTimeout(() => inputRef.current?.focus(), 80);
    return () => window.clearTimeout(timer);
  }, []);
  const normalized = query.trim().toLowerCase();
  const matches = useMemo(() => {
    const list = documents.filter((document) => {
      if (!normalized) return true;
      return [document.name, document.author ?? '', document.publication ?? '', document.year ?? '', document.doi ?? '']
        .join('\n')
        .toLowerCase()
        .includes(normalized);
    });
    return list.slice(0, 60);
  }, [documents, normalized]);
  const byId = useMemo(() => new Map(documents.map((document) => [document.id, document])), [documents]);
  const toggle = (id: string): void => {
    setSelected((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]));
  };

  return (
    <div className="kr-writing__modal-backdrop" role="presentation">
      <div className="kr-writing__modal kr-panel" role="dialog" aria-modal="true" aria-label="插入引文">
        <div className="kr-writing__modal-head">
          <h3>插入引文</h3>
          <button type="button" className="kr-ghost" onClick={onCancel}>取消</button>
        </div>
        <input
          className="kr-writing__search"
          ref={inputRef}
          type="search"
          aria-label="搜索文献题录"
          placeholder="按题名、作者、期刊、年份、DOI 搜索…"
          value={query}
          onChange={(event) => setQuery(event.target.value.replace(/^[\s@]+/, ''))}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              onCancel();
            } else if (event.key === 'Enter' && selected.length > 0) {
              event.preventDefault();
              onInsert(selected);
            }
          }}
        />
        <p className="kr-muted kr-writing__modal-hint">从本地文献库选择，可多选；插入后可在正文中点击引文修改页码等定位。</p>
        <div className="kr-writing__doc-options" role="listbox" aria-label="文献题录" aria-multiselectable="true">
          {matches.length === 0 ? <p className="kr-muted">没有匹配的文献。</p> : null}
          {matches.map((document) => {
            const checked = selected.includes(document.id);
            return (
              <button
                type="button"
                role="option"
                aria-selected={checked}
                key={document.id}
                className={`kr-writing__doc-option${checked ? ' is-selected' : ''}`}
                onClick={() => toggle(document.id)}
              >
                <span className="kr-writing__doc-check" aria-hidden="true">{checked ? '✓' : ''}</span>
                <span className="kr-writing__doc-text">
                  <strong>{document.name.replace(/\.pdf$/i, '')}</strong>
                  <span>{[document.author, document.year, document.publication].filter(Boolean).join(' · ') || '未录入题录信息'}</span>
                </span>
              </button>
            );
          })}
        </div>
        <div className="kr-writing__modal-foot">
          <span className="kr-muted">
            已选 {selected.length} 篇
            {selected.length > 0 ? `：${selected.map((id) => byId.get(id)?.name.replace(/\.pdf$/i, '') ?? id).join('、')}` : ''}
          </span>
          <button
            type="button"
            className="kr-primary"
            disabled={selected.length === 0}
            onClick={() => onInsert(selected)}
          >
            插入所选引文
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 析出文献（序言/导言/章节/附录等）引用编辑：按引用实例保存覆盖题录。
// ---------------------------------------------------------------------------
const CITATION_PART_KIND_OPTIONS: Array<{
  value: CitationPartKind;
  label: string;
  defaultTitle: string;
}> = [
  { value: 'preface', label: '序言', defaultTitle: '序言' },
  { value: 'introduction', label: '导言', defaultTitle: '导言' },
  { value: 'chapter', label: '章节', defaultTitle: '' },
  { value: 'appendix', label: '附录', defaultTitle: '附录' },
  { value: 'other', label: '其他', defaultTitle: '' }
];

export interface PartDraft {
  kind: CitationPartKind;
  title: string;
  authorsText: string;
  pageRange: string;
  containerTitle: string;
  containerAuthorsText: string;
  editorsText: string;
  translatorsText: string;
  publisher: string;
  publisherPlace: string;
  year: string;
  edition: string;
  volume: string;
  doi: string;
}

export interface BookCitationConfig {
  locator?: CitationLocator;
  part?: CitationPart;
}

function bookCreatorsOf(document: DocumentSummary): DocumentCreator[] {
  return document.creators && document.creators.length > 0
    ? document.creators
    : parseAuthorTextToCreators(document.author ?? '');
}

function creatorsTextForRole(document: DocumentSummary, role: DocumentCreator['role']): string {
  return bookCreatorsOf(document)
    .filter((creator) => creator.role === role)
    .map((creator) => creatorDisplayName(creator))
    .filter(Boolean)
    .join('; ');
}

function inheritedResponsibilityText(document: DocumentSummary): string {
  const authors = creatorsTextForRole(document, 'author');
  const editors = creatorsTextForRole(document, 'editor');
  const translators = creatorsTextForRole(document, 'translator');
  return `沿用文献库：书作者 ${authors || '未填写'} · 编者 ${editors || '无'} · 译者 ${
    translators || '无'
  } · 出版社 ${document.publication?.trim() || '未填写'}`;
}

export function defaultPartDraft(document: DocumentSummary): PartDraft {
  return {
    kind: 'preface',
    title: '序言',
    authorsText: creatorsTextForRole(document, 'author'),
    pageRange: '',
    containerTitle: '',
    containerAuthorsText: '',
    editorsText: '',
    translatorsText: '',
    publisher: '',
    publisherPlace: '',
    year: '',
    edition: '',
    volume: '',
    doi: ''
  };
}

export function partToDraft(part: CitationPart, document: DocumentSummary): PartDraft {
  const base = defaultPartDraft(document);
  const creatorsText = (list: DocumentCreator[] | undefined): string =>
    (list ?? []).map((creator) => creatorDisplayName(creator)).filter(Boolean).join('; ');
  return {
    ...base,
    kind: part.kind,
    title: part.title,
    authorsText: part.authors !== undefined ? creatorsText(part.authors) : base.authorsText,
    pageRange: part.pageRange ?? '',
    containerTitle: part.containerTitle ?? '',
    containerAuthorsText: creatorsText(part.containerAuthors),
    editorsText: creatorsText(part.editors),
    translatorsText: creatorsText(part.translators),
    publisher: part.publisher ?? '',
    publisherPlace: part.publisherPlace ?? '',
    year: part.year ?? '',
    edition: part.edition ?? '',
    volume: part.volume ?? '',
    doi: part.doi ?? ''
  };
}

function parsePartCreators(
  text: string,
  role: DocumentCreator['role']
): DocumentCreator[] {
  return parseAuthorTextToCreators(text).map((creator) => ({ ...creator, role }));
}

export function partDraftToCitationPart(draft: PartDraft): CitationPart {
  const clean = (value: string): string => value.trim();
  const part: CitationPart = {
    kind: draft.kind,
    title: clean(draft.title),
    // 析出作者显式写入（空数组代表没有析出作者，不回退成书作者）；避免填错责任者。
    authors: parsePartCreators(draft.authorsText, 'author')
  };
  if (clean(draft.pageRange)) part.pageRange = clean(draft.pageRange);
  if (clean(draft.containerTitle)) part.containerTitle = clean(draft.containerTitle);
  if (clean(draft.containerAuthorsText)) {
    part.containerAuthors = parsePartCreators(draft.containerAuthorsText, 'author');
  }
  if (clean(draft.editorsText)) part.editors = parsePartCreators(draft.editorsText, 'editor');
  if (clean(draft.translatorsText)) {
    part.translators = parsePartCreators(draft.translatorsText, 'translator');
  }
  if (clean(draft.publisher)) part.publisher = clean(draft.publisher);
  if (clean(draft.publisherPlace)) part.publisherPlace = clean(draft.publisherPlace);
  if (clean(draft.year)) part.year = clean(draft.year);
  if (clean(draft.edition)) part.edition = clean(draft.edition);
  if (clean(draft.volume)) part.volume = clean(draft.volume);
  if (clean(draft.doi)) part.doi = clean(draft.doi);
  return part;
}

export function partDraftIncomplete(draft: PartDraft): boolean {
  return !draft.title.trim() || !draft.authorsText.trim() || !draft.pageRange.trim();
}

export function CitationPartEditor({
  book,
  draft,
  onChange,
  api
}: {
  book: DocumentSummary;
  draft: PartDraft;
  onChange(next: PartDraft): void;
  api?: ApiClient;
}) {
  const bookTitle = book.name.replace(/\.pdf$/i, '') || '著作';
  const canManageSaved = Boolean(
    api &&
      typeof api.listCitationParts === 'function' &&
      typeof api.createCitationPart === 'function' &&
      typeof api.updateCitationPart === 'function' &&
      typeof api.deleteCitationPart === 'function'
  );
  const [savedParts, setSavedParts] = useState<SavedCitationPart[]>([]);
  const [selectedSavedId, setSelectedSavedId] = useState('');
  const [savedBusy, setSavedBusy] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [savedError, setSavedError] = useState('');
  useEffect(() => {
    let cancelled = false;
    setSelectedSavedId('');
    setSavedNotice('');
    setSavedError('');
    if (!canManageSaved || !api?.listCitationParts) {
      setSavedParts([]);
      return () => {
        cancelled = true;
      };
    }
    void api
      .listCitationParts(book.id)
      .then((rows) => {
        if (!cancelled) setSavedParts(rows);
      })
      .catch(() => {
        if (!cancelled) setSavedParts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [book.id, canManageSaved, api]);
  const selectSavedPart = (id: string): void => {
    setSelectedSavedId(id);
    setSavedNotice('');
    setSavedError('');
    const found = savedParts.find((item) => item.id === id);
    if (found) onChange(partToDraft(found.part, book));
  };
  const saveCommonPart = async (): Promise<void> => {
    if (!api?.createCitationPart || savedBusy || !draft.title.trim()) return;
    setSavedBusy(true);
    setSavedNotice('');
    setSavedError('');
    try {
      const part = partDraftToCitationPart(draft);
      const saved =
        selectedSavedId && api.updateCitationPart
          ? await api.updateCitationPart(book.id, selectedSavedId, { part })
          : await api.createCitationPart(book.id, { part });
      setSavedParts((current) =>
        current.some((item) => item.id === saved.id)
          ? current.map((item) => (item.id === saved.id ? saved : item))
          : [saved, ...current]
      );
      setSelectedSavedId(saved.id);
      setSavedNotice(selectedSavedId ? '已更新常用析出' : '已保存为常用析出');
    } catch (caught) {
      setSavedError(caught instanceof Error ? caught.message : '保存常用析出失败');
    } finally {
      setSavedBusy(false);
    }
  };
  const deleteCommonPart = async (): Promise<void> => {
    if (!api?.deleteCitationPart || !selectedSavedId || savedBusy) return;
    if (
      !appDialogs.confirm(
        `删除《${bookTitle}》的常用析出「${draft.title.trim() || '未命名'}」？已有引文里的析出信息不会被删除。`
      )
    ) {
      return;
    }
    setSavedBusy(true);
    setSavedNotice('');
    setSavedError('');
    try {
      await api.deleteCitationPart(book.id, selectedSavedId);
      setSavedParts((current) => current.filter((item) => item.id !== selectedSavedId));
      setSelectedSavedId('');
      setSavedNotice('已删除常用析出');
    } catch (caught) {
      setSavedError(caught instanceof Error ? caught.message : '删除常用析出失败');
    } finally {
      setSavedBusy(false);
    }
  };
  const set = (key: keyof PartDraft) => (event: ReactChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    onChange({ ...draft, [key]: event.target.value });
  const setKind = (event: ReactChangeEvent<HTMLSelectElement>): void => {
    const nextKind = event.target.value as CitationPartKind;
    const previousDefault = CITATION_PART_KIND_OPTIONS.find((item) => item.value === draft.kind)?.defaultTitle ?? '';
    const nextDefault = CITATION_PART_KIND_OPTIONS.find((item) => item.value === nextKind)?.defaultTitle ?? '';
    const title = !draft.title.trim() || draft.title === previousDefault ? nextDefault : draft.title;
    onChange({ ...draft, kind: nextKind, title });
  };
  const advancedField = (
    key: keyof PartDraft,
    label: string,
    placeholder: string
  ) => (
    <label className="kr-writing__cite-field">
      <span>{label}</span>
      <input
        type="text"
        aria-label={`${bookTitle} 的${label}覆盖`}
        placeholder={placeholder}
        value={draft[key]}
        onChange={set(key)}
      />
    </label>
  );
  return (
    <div className="kr-writing__cite-part">
      {canManageSaved ? (
        <div className="kr-writing__cite-saved">
          <label className="kr-writing__cite-field">
            <span>常用析出</span>
            <select
              aria-label={`${bookTitle} 的常用析出`}
              value={selectedSavedId}
              onChange={(event) => selectSavedPart(event.target.value)}
            >
              <option value="">选择已保存的析出条目…</option>
              {savedParts.map((item) => (
                <option key={item.id} value={item.id}>
                  {CITATION_PART_KIND_OPTIONS.find((kind) => kind.value === item.part.kind)?.label ?? item.part.kind}
                  {' · '}
                  {item.part.title}
                  {item.part.pageRange ? ` · ${item.part.pageRange}` : ''}
                </option>
              ))}
            </select>
          </label>
          <div className="kr-writing__cite-saved-actions">
            <button
              type="button"
              className="kr-ghost"
              disabled={savedBusy || !draft.title.trim()}
              title={selectedSavedId ? '用当前字段更新所选常用析出' : '把当前析出字段保存到这本书，供下次直接选用'}
              onClick={() => void saveCommonPart()}
            >
              {savedBusy ? '保存中…' : selectedSavedId ? '更新常用析出' : '保存为常用析出'}
            </button>
            {selectedSavedId ? (
              <button
                type="button"
                className="kr-ghost"
                disabled={savedBusy}
                onClick={() => void deleteCommonPart()}
              >
                删除常用析出
              </button>
            ) : null}
            {savedNotice ? <span className="kr-muted kr-writing__cite-saved-note">{savedNotice}</span> : null}
            {savedError ? (
              <span className="kr-page-error kr-writing__cite-saved-note" role="alert">
                {savedError}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
      <p className="kr-muted kr-writing__cite-part-hint">
        按书中析出文献（序言/导言/章节等）引用：析出作者可与书作者不同；书作者、编者、译者默认从文献库按角色沿用。
      </p>
      <div className="kr-writing__cite-fields">
        <label className="kr-writing__cite-field">
          <span>析出类型</span>
          <select aria-label={`${bookTitle} 的析出类型`} value={draft.kind} onChange={setKind}>
            {CITATION_PART_KIND_OPTIONS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="kr-writing__cite-field">
          <span>析出题名</span>
          <input
            type="text"
            aria-label={`${bookTitle} 的析出题名`}
            placeholder="如 序言 / 第一章的标题"
            value={draft.title}
            onChange={set('title')}
          />
        </label>
        <label className="kr-writing__cite-field">
          <span>析出作者</span>
          <input
            type="text"
            aria-label={`${bookTitle} 的析出作者`}
            placeholder="如 张三；多人用分号或顿号分隔"
            value={draft.authorsText}
            onChange={set('authorsText')}
          />
        </label>
        <label className="kr-writing__cite-field">
          <span>析出起止页</span>
          <input
            type="text"
            aria-label={`${bookTitle} 的析出起止页`}
            placeholder="如 1-24（该部分在书中的页码）"
            value={draft.pageRange}
            onChange={set('pageRange')}
          />
        </label>
      </div>
      <p className="kr-muted kr-writing__cite-part-inherit">{inheritedResponsibilityText(book)}</p>
      <details className="kr-writing__cite-advanced">
        <summary>出版信息覆盖（可选；留空沿用文献库题录）</summary>
        <div className="kr-writing__cite-fields">
          {advancedField('containerTitle', '书名', book.name.replace(/\.pdf$/i, ''))}
          {advancedField('containerAuthorsText', '书作者', creatorsTextForRole(book, 'author') || '书作者')}
          {advancedField('editorsText', '编者', creatorsTextForRole(book, 'editor') || '编者')}
          {advancedField('translatorsText', '译者', creatorsTextForRole(book, 'translator') || '译者')}
          {advancedField('publisher', '出版社', book.publication?.trim() || '出版社')}
          {advancedField('publisherPlace', '出版地', book.publisherPlace?.trim() || '出版地')}
          {advancedField('year', '出版年', book.year?.trim() || '如 2007')}
          {advancedField('edition', '版次', '如 2')}
          {advancedField('volume', '卷册', '如 第1卷')}
          {advancedField('doi', 'DOI', '如 10.xxxx/xxxx')}
        </div>
      </details>
    </div>
  );
}

/** 著作引用：填写所引页码（可选按析出文献）后插入。 */
function CitationPageDialog({
  api,
  books,
  onCancel,
  onConfirm
}: {
  api?: ApiClient;
  books: DocumentSummary[];
  onCancel(): void;
  onConfirm(configs: Record<string, BookCitationConfig>): void;
}) {
  const [drafts, setDrafts] = useState<
    Record<string, { locator: string; mode: 'whole' | 'part'; part: PartDraft }>
  >(() =>
    Object.fromEntries(
      books.map((book) => [
        book.id,
        { locator: '', mode: 'whole' as const, part: defaultPartDraft(book) }
      ])
    )
  );
  const updateDraft = (
    id: string,
    patch: Partial<{ locator: string; mode: 'whole' | 'part'; part: PartDraft }>
  ): void => {
    setDrafts((current) => ({ ...current, [id]: { ...current[id]!, ...patch } }));
  };
  // 用户口径：著作必须标明本次引用页码；按析出引用时还要填完整的析出题名/作者/起止页。
  const missingCount = books.filter((book) => {
    const draft = drafts[book.id];
    if (!draft) return true;
    if (!draft.locator.trim()) return true;
    return draft.mode === 'part' && partDraftIncomplete(draft.part);
  }).length;
  return (
    <div className="kr-writing__modal-backdrop" role="presentation">
      <div className="kr-writing__modal kr-panel" role="dialog" aria-modal="true" aria-label="填写引用页码">
        <div className="kr-writing__modal-head">
          <h3>填写引用页码</h3>
          <button type="button" className="kr-ghost" onClick={onCancel}>取消</button>
        </div>
        <p className="kr-muted kr-writing__modal-hint">
          著作引用必须标明本次所引页码（如「45-46」或「第 3 章」）。页码会随引文一起按样式渲染；
          只在引用整本著作时才可以填「全书」。若引用书中的序言、导言或某一章，请把「引用形态」改为
          「书中的析出部分」，并填写析出题名、析出作者与析出起止页。所引多页可填连续范围
          （如 12-15）或不连续页（如 12, 15-18）。
        </p>
        <div className="kr-writing__cite-edit-list">
          {books.map((book) => {
            const bookTitle = book.name.replace(/\.pdf$/i, '') || '著作';
            const draft = drafts[book.id] ?? {
              locator: '',
              mode: 'whole' as const,
              part: defaultPartDraft(book)
            };
            return (
              <div key={book.id} className="kr-writing__cite-edit-row">
                <div className="kr-writing__cite-book-head">
                  <strong>{bookTitle}</strong>
                  <label className="kr-writing__cite-mode">
                    <span>引用形态</span>
                    <select
                      aria-label={`${bookTitle} 的引用形态`}
                      value={draft.mode}
                      onChange={(event) =>
                        updateDraft(book.id, { mode: event.target.value as 'whole' | 'part' })
                      }
                    >
                      <option value="whole">整本著作</option>
                      <option value="part">书中的析出部分（序言/章节等）</option>
                    </select>
                  </label>
                </div>
                <div className="kr-writing__cite-locator">
                  <span className="kr-writing__tablebar-label">本次引用页码</span>
                  <input
                    type="text"
                    aria-label={`${bookTitle} 的引用页码`}
                    placeholder="如 12-15 或 12, 15-18"
                    value={draft.locator}
                    onChange={(event) => updateDraft(book.id, { locator: event.target.value })}
                  />
                </div>
                {draft.mode === 'part' ? (
                  <CitationPartEditor
                    api={api}
                    book={book}
                    draft={draft.part}
                    onChange={(part) => updateDraft(book.id, { part })}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
        <div className="kr-writing__modal-foot">
          <span className="kr-muted">
            {missingCount > 0
              ? `还有 ${missingCount} 本的引用信息未填写完整（页码；析出引用还需题名、作者、起止页）。`
              : '引文与参考文献会按所选样式实时渲染。'}
          </span>
          <button
            type="button"
            className="kr-primary"
            disabled={missingCount > 0}
            onClick={() => {
              const configs: Record<string, BookCitationConfig> = {};
              for (const book of books) {
                const draft = drafts[book.id];
                if (!draft) continue;
                const locatorValue = draft.locator.trim();
                configs[book.id] = {
                  ...(locatorValue
                    ? {
                        locator: {
                          label: 'page' as const,
                          value: normalizePageLocator(locatorValue) || locatorValue
                        }
                      }
                    : {}),
                  ...(draft.mode === 'part'
                    ? { part: partDraftToCitationPart(draft.part) }
                    : {})
                };
              }
              onConfirm(configs);
            }}
          >
            确认插入
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * 题录不完整时先补全：作者 / 译者 / 年份 / 刊名或出版社 / 论文页码。
 * 保存写回文献库（creators 是责任者真源），补全后才允许插入引文。
 * 判定与 Word 插件共用 shared 的 assessCitationReadiness，避免两边规则不一致。
 */
function CitationMetaDialog({
  document,
  onCancel,
  onSave
}: {
  document: DocumentSummary;
  onCancel(): void;
  onSave(input: {
    year?: string;
    publication?: string;
    publisherPlace?: string;
    volume?: string;
    issue?: string;
    pageRange?: string;
    doi?: string;
    creators: DocumentCreator[];
  }): void;
}) {
  const translatorText = (document.creators ?? [])
    .filter((creator) => creator.role === 'translator')
    .map((creator) => creatorDisplayName(creator))
    .join('、');
  const [form, setForm] = useState({
    author: document.author ?? '',
    translator: translatorText,
    year: document.year ?? '',
    publication: document.publication ?? '',
    publisherPlace: document.publisherPlace ?? '',
    volume: document.volume ?? '',
    issue: document.issue ?? '',
    pageRange: document.pageRange ?? '',
    doi: document.doi ?? ''
  });
  const set = (key: keyof typeof form) => (event: ReactChangeEvent<HTMLInputElement>) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));
  const title = document.name.replace(/\.pdf$/i, '');
  // 作者/译者用文本编辑，其它角色（编辑/贡献者/审稿人）原样保留。
  const authors = parseAuthorTextToCreators(form.author);
  const translators = parseAuthorTextToCreators(form.translator).map((creator) => ({
    ...creator,
    role: 'translator' as const
  }));
  const preservedCreators = (document.creators ?? []).filter(
    (creator) => creator.role !== 'author' && creator.role !== 'translator'
  );
  const creators = normalizeCreators([...authors, ...translators, ...preservedCreators]);
  const readiness = assessCitationReadiness({
    ...document,
    author: form.author,
    creators,
    year: form.year,
    publication: form.publication,
    pageRange: form.pageRange
  });
  const missingText = citationMissingText(readiness.missing);
  return (
    <div className="kr-writing__modal-backdrop" role="presentation">
      <div className="kr-writing__modal kr-panel" role="dialog" aria-modal="true" aria-label="完善题录信息">
        <div className="kr-writing__modal-head">
          <h3>完善题录信息</h3>
          <button type="button" className="kr-ghost" onClick={onCancel}>取消</button>
        </div>
        <p className="kr-muted kr-writing__modal-hint">
          《{title}》按{readiness.journal ? '期刊/会议论文' : '著作'}引用：
          {missingText ? `还缺 ${missingText}。` : '题录已完整。'}
          参考文献表需要完整题录，补全会写回文献库。
        </p>
        <div className="kr-writing__meta-grid">
          <label>作者（多位用顿号或分号分隔）
            <input aria-label="作者" placeholder="如：张三、李四" value={form.author} onChange={set('author')} />
          </label>
          <label>译者（译本必填，多位用顿号分隔）
            <input aria-label="译者" placeholder="如：王五" value={form.translator} onChange={set('translator')} />
          </label>
          <label>年份<input aria-label="年份" value={form.year} onChange={set('year')} /></label>
          <label>期刊 / 出版社<input aria-label="期刊或出版社" value={form.publication} onChange={set('publication')} /></label>
          <label>出版地（图书类，期刊可留空）<input aria-label="出版地" placeholder="如 示例城" value={form.publisherPlace} onChange={set('publisherPlace')} /></label>
          <label>卷<input aria-label="卷" value={form.volume} onChange={set('volume')} /></label>
          <label>期<input aria-label="期" value={form.issue} onChange={set('issue')} /></label>
          <label>页码范围（论文必填）<input aria-label="页码范围" placeholder="如 41-52" value={form.pageRange} onChange={set('pageRange')} /></label>
          <label>DOI<input aria-label="DOI" value={form.doi} onChange={set('doi')} /></label>
        </div>
        <div className="kr-writing__modal-foot">
          <span className="kr-muted">原名「{title}」；保存后仍可在文献信息里继续维护。</span>
          <button
            type="button"
            className="kr-primary"
            disabled={!readiness.ready}
            title={readiness.ready ? '保存题录并插入引文' : `还需补全：${missingText}`}
            onClick={() => onSave({
              year: form.year.trim() || undefined,
              publication: form.publication.trim() || undefined,
              publisherPlace: form.publisherPlace.trim() || undefined,
              volume: form.volume.trim() || undefined,
              issue: form.issue.trim() || undefined,
              pageRange: form.pageRange.trim() || undefined,
              doi: form.doi.trim() || undefined,
              creators
            })}
          >
            保存并插入引文
          </button>
        </div>
      </div>
    </div>
  );
}

function CitationEditDialog({
  api,
  cluster,
  documents,
  onCancel,
  onSave,
  onRemove
}: {
  api?: ApiClient;
  cluster: CitationCluster;
  documents: DocumentSummary[];
  onCancel(): void;
  onSave(next: CitationCluster): void;
  onRemove(): void;
}) {
  const docsById = useMemo(() => new Map(documents.map((document) => [document.id, document])), [documents]);
  const canHavePartByIndex = useMemo(
    () =>
      cluster.items.map((item) => {
        const document = docsById.get(item.documentId);
        if (!document) return Boolean(item.part);
        return !assessCitationReadiness(document).journal || Boolean(item.part);
      }),
    [cluster.items, docsById]
  );
  const [drafts, setDrafts] = useState<
    Array<{
      locatorLabel: CitationLocatorLabel;
      locatorValue: string;
      partMode: boolean;
      part: PartDraft | null;
    }>
  >(() =>
    cluster.items.map((item, index) => {
      const document = docsById.get(item.documentId);
      const canHavePart = canHavePartByIndex[index] ?? false;
      const part = document
        ? item.part
          ? partToDraft(item.part, document)
          : canHavePart
            ? defaultPartDraft(document)
            : null
        : null;
      return {
        locatorLabel: item.locator?.label ?? 'page',
        locatorValue: item.locator?.value ?? '',
        partMode: Boolean(item.part),
        part
      };
    })
  );
  const updateDraft = (
    index: number,
    patch: Partial<{
      locatorLabel: CitationLocatorLabel;
      locatorValue: string;
      partMode: boolean;
      part: PartDraft | null;
    }>
  ): void => {
    setDrafts((current) =>
      current.map((draft, draftIndex) => (draftIndex === index ? { ...draft, ...patch } : draft))
    );
  };
  const incompletePartCount = drafts.filter(
    (draft, index) => (canHavePartByIndex[index] ?? false) && draft.partMode && draft.part && partDraftIncomplete(draft.part)
  ).length;
  return (
    <div className="kr-writing__modal-backdrop" role="presentation">
      <div className="kr-writing__modal kr-panel" role="dialog" aria-modal="true" aria-label="编辑引文">
        <div className="kr-writing__modal-head">
          <h3>编辑引文</h3>
          <button type="button" className="kr-ghost" onClick={onCancel}>取消</button>
        </div>
        <p className="kr-muted kr-writing__modal-hint">
          定位会随引文一起按样式渲染，例如「第 12 页」或「第 3 章」。著作还可切换为「书中的析出部分」，
          按序言/章节题录生成参考文献条目。多页可填连续范围（如 12-15）或不连续页（如 12, 15-18）。
        </p>
        <div className="kr-writing__cite-edit-list">
          {cluster.items.map((item, index) => {
            const document = docsById.get(item.documentId);
            const bookTitle = document?.name.replace(/\.pdf$/i, '') || `文献 ${item.documentId}`;
            const draft = drafts[index]!;
            const canHavePart = canHavePartByIndex[index] ?? false;
            return (
              <div key={`${item.documentId}:${index}`} className="kr-writing__cite-edit-row">
                <div className="kr-writing__cite-book-head">
                  <strong>{document ? document.name.replace(/\.pdf$/i, '') : `文献 ${item.documentId}（库中不存在）`}</strong>
                  {canHavePart && document ? (
                    <label className="kr-writing__cite-mode">
                      <span>引用形态</span>
                      <select
                        aria-label={`${bookTitle} 的引用形态`}
                        value={draft.partMode ? 'part' : 'whole'}
                        onChange={(event) =>
                          updateDraft(index, {
                            partMode: event.target.value === 'part',
                            part: draft.part ?? defaultPartDraft(document)
                          })
                        }
                      >
                        <option value="whole">整本著作</option>
                        <option value="part">书中的析出部分（序言/章节等）</option>
                      </select>
                    </label>
                  ) : null}
                </div>
                <div className="kr-writing__cite-locator">
                  <select
                    aria-label="定位类型"
                    value={draft.locatorLabel}
                    onChange={(event) =>
                      updateDraft(index, { locatorLabel: event.target.value as CitationLocatorLabel })
                    }
                  >
                    {LOCATOR_LABELS.map((label) => <option key={label.value} value={label.value}>{label.label}</option>)}
                  </select>
                  <input
                    type="text"
                    aria-label="定位值"
                    placeholder="如 12、12-15 或 12, 15-18"
                    value={draft.locatorValue}
                    onChange={(event) => updateDraft(index, { locatorValue: event.target.value })}
                  />
                </div>
                {canHavePart && draft.partMode && document && draft.part ? (
                  <CitationPartEditor
                    api={api}
                    book={document}
                    draft={draft.part}
                    onChange={(part) => updateDraft(index, { part })}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
        <div className="kr-writing__modal-foot">
          <button
            type="button"
            className="kr-danger"
            onClick={onRemove}
          >
            移除这条引文
          </button>
          {incompletePartCount > 0 ? (
            <span className="kr-muted kr-writing__cite-missing">
              还有 {incompletePartCount} 条析出引文的题名、析出作者或起止页未填完整。
            </span>
          ) : null}
          <button
            type="button"
            className="kr-primary"
            disabled={incompletePartCount > 0}
            onClick={() => {
              const cleaned = cluster.items.map((item, index) => {
                const draft = drafts[index]!;
                const { locator: _locator, part: _part, ...base } = item;
                void _locator;
                void _part;
                const next: CitationItem = { ...base };
                const locatorValue = draft.locatorValue.trim();
                if (locatorValue) {
                  next.locator = {
                    label: draft.locatorLabel,
                    value:
                      draft.locatorLabel === 'page'
                        ? normalizePageLocator(locatorValue) || locatorValue
                        : locatorValue
                  };
                }
                if (draft.partMode) {
                  next.part = draft.part
                    ? partDraftToCitationPart(draft.part)
                    : item.part;
                }
                return next;
              });
              onSave({ ...cluster, items: cleaned });
            }}
          >
            保存引文
          </button>
        </div>
      </div>
    </div>
  );
}

function AiStatementDialog({
  preview,
  onCancel,
  onSaveDocument,
  saving
}: {
  preview: WritingAiStatementPreview;
  onCancel(): void;
  onSaveDocument(): void;
  saving: boolean;
}) {
  return (
    <div className="kr-writing__modal-backdrop" role="presentation">
      <div className="kr-writing__modal kr-panel" role="dialog" aria-modal="true" aria-label="AI 使用声明">
        <div className="kr-writing__modal-head">
          <h3>AI 使用声明</h3>
          <button type="button" className="kr-ghost" onClick={onCancel}>取消</button>
        </div>
        <p className="kr-muted kr-writing__modal-hint">
           以下文字只汇总本稿件账本中已采纳或实际使用的 AI 使用记录（含写作助手实际展示并记录的论证建议），不读取知识库全库统计，也不读取未采纳的聊天。
          声明会另存为随稿附送的独立 Word 文档，<strong>不会插入论文正文</strong>；日后有新记录可再次生成。
        </p>
        <div className="kr-writing__statement-preview" aria-label="声明草稿">
          <h4>{preview.title}</h4>
          {preview.paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
        </div>
        <div className="kr-writing__modal-foot">
          <span className="kr-muted">生成时已计入 {preview.usedEventIds.length} 条使用记录</span>
          <button type="button" className="kr-primary" disabled={saving} onClick={onSaveDocument}>
            {saving ? '生成中…' : '保存为独立文档'}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * 写作视图（writing v2）：左侧稿件列表，中间语义稿纸，引用 / 参考文献实时渲染。
 * 这里不再有「内部引用」、固定知识库提纲或全库统计拼出的 AI 声明。
 */
export function WritingView({
  api,
  documents,
  onOpenStructure,
  onOpenDocument,
  onRevealFile,
  adapter,
  onManuscriptOpenChange,
  onActiveManuscriptChange,
  initialWritingId,
  onInitialWritingHandled,
  onOpenSubmissions
}: WritingViewProps) {
  void onOpenStructure;
  void onOpenDocument;
  const queryClient = useQueryClient();
  const writingsQuery = useQuery({ queryKey: ['writings'], queryFn: () => api.listWritings() });
  const externalWritingsQuery = useQuery({
    queryKey: ['external-writings'],
    queryFn: async () =>
      typeof api.listExternalWritings === 'function' ? api.listExternalWritings() : [],
    staleTime: 10_000
  });
  const externalWritings = externalWritingsQuery.data ?? [];
  const writingFoldersQuery = useQuery({
    queryKey: ['writing-folders'],
    queryFn: async () =>
      typeof api.listWritingFolders === 'function' ? api.listWritingFolders() : [],
    staleTime: 10_000
  });
  const writingFolders = writingFoldersQuery.data ?? [];
  const canManageExternal = Boolean(
    adapter?.pickWordFile && adapter?.pickWordSavePath && adapter?.openLocalFile
  );
  const [externalBusy, setExternalBusy] = useState(false);
  /** 稿件列表页签：总览（原生 + 外部，带类型标识）/ 原生写作 / 外部写作。 */
  const [landingTab, setLandingTab] = useState<'overview' | 'native' | 'external'>('overview');
  const [landingSearch, setLandingSearch] = useState('');
  const [landingProjectFilter, setLandingProjectFilter] = useState('');
  const [landingStatusFilter, setLandingStatusFilter] = useState<'' | LandingStatus>('');
  /** null = 全部；'' = 未分类；其它 = 稿件文件夹路径。 */
  const [writingFolder, setWritingFolder] = useState<string | null>(null);
  /** 正在拖动的稿件与当前悬停的文件夹目标（用于卡片拖拽归类）。 */
  const [landingDrag, setLandingDrag] = useState<{
    kind: 'native' | 'external';
    id: string;
    title: string;
    fromFolder: string;
  } | null>(null);
  const [landingDropFolder, setLandingDropFolder] = useState<string | null>(null);
  const [folderPrompt, setFolderPrompt] = useState<
    (FolderPromptOptions & { resolve(value: string | null): void }) | null
  >(null);
  const [folderPromptValue, setFolderPromptValue] = useState('');
  const [folderPromptError, setFolderPromptError] = useState('');
  const [contextMenu, setContextMenu] = useState<
    | { x: number; y: number; kind: 'native'; item: ManuscriptSummary }
    | { x: number; y: number; kind: 'external'; item: ExternalWritingRecord }
    | null
  >(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const [landingProjectDialog, setLandingProjectDialog] = useState<{
    kind: 'native' | 'external';
    id: string;
    title: string;
    projectId: string;
  } | null>(null);
  const [landingProjectBusy, setLandingProjectBusy] = useState(false);
  const [landingProjectError, setLandingProjectError] = useState('');
  useEffect(() => {
    if (!contextMenu) return undefined;
    const closeOnOutside = (event: PointerEvent): void => {
      if (contextMenuRef.current?.contains(event.target as Node)) return;
      setContextMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setContextMenu(null);
    };
    const close = (): void => setContextMenu(null);
    window.addEventListener('pointerdown', closeOnOutside, true);
    const removeKeyDown = onHostKeyDown(onKeyDown);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', closeOnOutside, true);
      removeKeyDown();
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [contextMenu]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** 投稿台联动：当前稿件的投稿记录与关联系列（旧 mock 未提供 API 时安全降级为空）。 */
  const writingSubmissionsQuery = useQuery({
    queryKey: ['writing-submissions', selectedId],
    queryFn: async () =>
      typeof api.listSubmissions === 'function'
        ? api.listSubmissions({ writingId: selectedId!, limit: 50 })
        : { submissions: [], total: 0 },
    enabled: Boolean(selectedId),
    staleTime: 10_000
  });
  const writingSeriesQuery = useQuery({
    queryKey: ['writing-series', selectedId],
    queryFn: async () =>
      typeof api.listManuscripts === 'function'
        ? api.listManuscripts({ writingId: selectedId! })
        : [],
    enabled: Boolean(selectedId),
    staleTime: 10_000
  });
  const linkedSeries = writingSeriesQuery.data ?? [];
  const linkedSubmissions = writingSubmissionsQuery.data?.submissions ?? [];
  const projectsQuery = useQuery({
    queryKey: ['projects', false],
    queryFn: async () =>
      typeof api.listProjects === 'function' ? api.listProjects(false) : [],
    staleTime: 30_000
  });
  const projectOptions = projectsQuery.data ?? [];
  /** 列表页投稿状态（取每篇稿件最新一条投稿所属阶段），用于总览卡片标识与状态筛选。 */
  const landingSubmissionsQuery = useQuery({
    queryKey: ['writing-landing-submissions'],
    queryFn: async () =>
      typeof api.listSubmissions === 'function'
        ? api.listSubmissions({ limit: 200 })
        : { submissions: [], total: 0 },
    staleTime: 10_000
  });
  const writings = writingsQuery.data ?? [];
  const stylesQuery = useQuery({
    queryKey: ['citation-style-library'],
    queryFn: () => api.getCitationStyleLibrary()
  });
  const styles = stylesQuery.data?.styles ?? [];
  const templatesQuery = useQuery({
    queryKey: ['typeset-templates'],
    queryFn: () => api.listTypesetTemplates()
  });
  const templates = templatesQuery.data?.templates ?? [];

  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;
  useEffect(() => {
    onManuscriptOpenChange?.(Boolean(selectedId));
  }, [selectedId, onManuscriptOpenChange]);
  useEffect(
    () => () => {
      onManuscriptOpenChange?.(false);
    },
    [onManuscriptOpenChange]
  );
  const [draft, setDraft] = useState<ManuscriptFile | null>(null);
  const draftRef = useRef<ManuscriptFile | null>(null);
  const loadedIdRef = useRef<string | null>(null);
  const [syncSeriesTitle, setSyncSeriesTitle] = useState(true);
  const linkedSeriesRef = useRef(linkedSeries);
  linkedSeriesRef.current = linkedSeries;
  const syncSeriesTitleRef = useRef(syncSeriesTitle);
  syncSeriesTitleRef.current = syncSeriesTitle;
  const lastSavedTitleRef = useRef('');
  const lastTitleInitializedIdRef = useRef<string | null>(null);
  useEffect(() => {
    const current = draftRef.current;
    if (!current || loadedIdRef.current !== current.id) return;
    if (lastTitleInitializedIdRef.current === current.id) return;
    lastTitleInitializedIdRef.current = current.id;
    lastSavedTitleRef.current = current.meta.title;
  }, [draft]);
  const readyLearningManuscriptId =
    selectedId && draftRef.current?.id === selectedId && draft?.id === selectedId ? selectedId : null;
  useEffect(() => {
    onActiveManuscriptChange?.(readyLearningManuscriptId);
    return () => onActiveManuscriptChange?.(null);
  }, [readyLearningManuscriptId, onActiveManuscriptChange]);
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const editSeqRef = useRef(0);
  /**
   * 撤销 / 重做（v0.1.53）：整篇稿件的快照栈。
   *
   * 写作界面的内容、表格、图片、分节、版面设置都经过 `applyDraft` 落到稿件，
   * 在这里按时间合并（600ms 内的连续输入算一步），避免每个字符一条历史。
   * 撤销恢复的是整篇稿件快照，revision 换成当前值，避免保存时冲突。
   */
  const historyRef = useRef<{ past: ManuscriptFile[]; future: ManuscriptFile[]; lastAt: number }>({
    past: [],
    future: [],
    lastAt: 0
  });
  const historySuppressedRef = useRef(false);
  const [historyTick, setHistoryTick] = useState(0);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [migrationWarnings, setMigrationWarnings] = useState<Array<{ code: string; message: string; line?: number }>>([]);
  const [activeBlockId, setActiveBlockId] = useState<string | null>(null);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  /** 关闭引文浮窗后把光标送回正文，避免用户还要再点一下。 */
  const [editorFocus, setEditorFocus] = useState<{ blockId: string; token: number } | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pendingMetaDocs, setPendingMetaDocs] = useState<DocumentSummary[]>([]);
  const [pendingPageDocs, setPendingPageDocs] = useState<DocumentSummary[]>([]);
  const [editingClusterId, setEditingClusterId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [preflightReport, setPreflightReport] = useState<PreflightReport | null>(null);
  const [exportResult, setExportResult] = useState<ExportManuscriptResult | null>(null);
  const [statementPreview, setStatementPreview] = useState<WritingAiStatementPreview | null>(null);
  const [statementPreparing, setStatementPreparing] = useState(false);
  const [statementSaving, setStatementSaving] = useState(false);
  const [statementExportResult, setStatementExportResult] = useState<WritingAiStatementExportResult | null>(null);
  const [revealMessage, setRevealMessage] = useState('');
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantRect, setAssistantRect] = useState<AssistantRect>(() => loadAssistantRect());
  const assistantRectRef = useRef(assistantRect);
  assistantRectRef.current = assistantRect;
  const [frontMatterOpen, setFrontMatterOpen] = useState(true);
  /** Word 式查找 / 替换条：Ctrl+F 只查找，Ctrl+H 展开替换输入。 */
  const [findOpen, setFindOpen] = useState(false);
  const [findMode, setFindMode] = useState<'find' | 'replace'>('find');
  const [findQuery, setFindQuery] = useState('');
  const [findReplacement, setFindReplacement] = useState('');
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [findIndex, setFindIndex] = useState(0);
  const [findNotice, setFindNotice] = useState('');
  const findInputRef = useRef<HTMLInputElement | null>(null);
  /** Word 式功能区当前页签；默认「开始」。 */
  const [ribbonTab, setRibbonTab] = useState<WritingRibbonTabId>('home');
  /** 功能区是否收起（只留页签条）。Word 习惯：双击页签或 Ctrl+F1 切换，记住上次选择。 */
  const [ribbonCollapsed, setRibbonCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(RIBBON_COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const toggleRibbonCollapsed = useCallback((): void => {
    setRibbonCollapsed((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(RIBBON_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        /* localStorage 不可用时只在本次会话生效 */
      }
      return next;
    });
  }, []);
  /*
   * Word 的 Ctrl+F1 收起/展开功能区。只在焦点位于写作视图内时响应，
   * 避免和阅读器/设置的快捷键抢事件。
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!event.ctrlKey || event.key !== 'F1' || event.altKey || event.metaKey) return;
      const host = document.querySelector('.kr-writing');
      const active = document.activeElement;
      if (!host || !active || !host.contains(active)) return;
      event.preventDefault();
      toggleRibbonCollapsed();
    };
    return onHostKeyDown(onKeyDown);
  }, [toggleRibbonCollapsed]);
  /** 表格单元格选区（PaperEditor 受控）：供表格工具条启用「合并 / 拆分单元格」。 */
  const [tableSelection, setTableSelection] = useState<TableCellSelection | null>(null);
  /** 插入图片用的隐藏 file input（点「插入图片」按钮时用 ref.click() 打开系统文件选择框）。 */
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  /**
   * 稿纸的纸张几何（v0.1.52）：页边距/纸张/分栏/页眉页脚直接作用在写作界面的纸张上，
   * 不再只在导出时生效。twips → CSS px 按 1cm = 567 twips = 37.8px（96dpi）。
   */
  const paperWrapRef = useRef<HTMLDivElement | null>(null);
  /**
   * 版式来源为「以模板为准」时，写作界面也要按模板的纸张/页边距显示，
   * 否则用户看到的纸张和导出结果不一致。这里提前取一次模板详情（与冲突面板同一 queryKey，会复用缓存）。
   */
  const layoutTemplateId = draft?.settings.typeset.templateId ?? '';
  const layoutTemplateQuery = useQuery<TypesetTemplateDetail>({
    queryKey: ['typeset-template-detail', layoutTemplateId],
    queryFn: () => api.getTypesetTemplate(layoutTemplateId),
    enabled: Boolean(layoutTemplateId),
    retry: false
  });
  const [pageGuides, setPageGuides] = useState<Array<{ offset: number; page: number }>>([]);
  const [sectionOffsets, setSectionOffsets] = useState<
    Array<{
      offset: number;
      label: string;
      index: number;
      sectionStart: 'nextPage' | 'continuous' | 'evenPage' | 'oddPage';
    }>
  >([]);
  /** 稿纸上点开的分节符菜单（设置类型 / 删除）。 */
  const [sectionMenu, setSectionMenu] = useState<number | null>(null);
  const paperMetrics = useMemo(() => {
    const layout = draft?.settings.layout ?? {};
    const templateSection = layoutTemplateQuery.data?.sections?.[0] as
      | { columns?: unknown; pageSetup?: Record<string, number> }
      | undefined;
    const templatePage =
      (layout.priority ?? 'template') === 'template' ? templateSection?.pageSetup : undefined;
    const page: Record<string, number | undefined> = templatePage
      ? {
          // 模板优先：模板有的字段先用模板，模板缺的再用稿件显式值。
          ...(layout.page ?? {}),
          ...Object.fromEntries(
            Object.entries(templatePage).filter(([, value]) => typeof value === 'number')
          )
        }
      : { ...(layout.page ?? {}) };
    const positive = (value: number | undefined, fallback: number): number =>
      typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
    const px = (twips: number): number => twips / 15;
    const headerFooter = layout.headerFooter ?? {};
    const templateColumns =
      (layout.priority ?? 'template') === 'template'
        ? Number(templateSection?.columns ?? templateSection?.pageSetup?.columns ?? NaN)
        : NaN;
    return {
      width: px(positive(page.widthTw as number | undefined, 11906)),
      height: px(positive(page.heightTw as number | undefined, 16838)),
      top: px(positive(page.topMarginTw as number | undefined, 1440)),
      right: px(positive(page.rightMarginTw as number | undefined, 1800)),
      bottom: px(positive(page.bottomMarginTw as number | undefined, 1440)),
      left: px(positive(page.leftMarginTw as number | undefined, 1800)),
      headerOffset: px(positive(page.headerTw as number | undefined, 851)),
      footerOffset: px(positive(page.footerTw as number | undefined, 851)),
      columns:
        (Number.isFinite(templateColumns) && templateColumns >= 1 && templateColumns <= 3
          ? templateColumns
          : layout.columns) ?? 1,
      headerText: (headerFooter.header ?? layout.headerText ?? '').trim(),
      footerText: (headerFooter.footer ?? layout.footerText ?? '').trim()
    };
  }, [draft?.settings.layout, layoutTemplateQuery.data]);
  /** 分节符标记：`breakBeforeBlockId` → 节序号/标题/类型，稿纸在对应块前画一条可点击的虚线。 */
  const sectionMarkers = useMemo(() => {
    const markers = new Map<
      string,
      { index: number; label: string; sectionStart: 'nextPage' | 'continuous' | 'evenPage' | 'oddPage' }
    >();
    const sections = draft?.settings.layout?.sections ?? [];
    sections.forEach((section, index) => {
      if (index === 0 || !section.breakBeforeBlockId) return;
      markers.set(section.breakBeforeBlockId, {
        index,
        label: `第 ${index + 1} 节`,
        sectionStart: section.sectionStart ?? 'nextPage'
      });
    });
    return markers;
  }, [draft?.settings.layout?.sections]);
  /** 撤销 / 重做按钮的可用状态（historyTick 让历史栈变化时重新渲染）。 */
  /**
   * 分页预览：按行切段落、按行切表格，真实模拟打印分页。
   * 读取的是当前稿纸 DOM，只读克隆，不改编辑区。
   */
  const openPrintPreview = (): void => {
    const wrap = paperWrapRef.current;
    if (!wrap) return;
    const contentHeight = Math.max(
      160,
      paperMetrics.height - paperMetrics.top - paperMetrics.bottom
    );
    const contentWidth = Math.max(
      120,
      paperMetrics.width - paperMetrics.left - paperMetrics.right
    );
    const { pages, overflowBlocks } = paginateWritingPaper(wrap, {
      contentWidth,
      contentHeight
    });
    setPrintPages(
      pages.map((fragments, index) => ({ page: index + 1, html: fragments.join('') }))
    );
    setPrintOverflow(overflowBlocks);
    setPrintPreviewOpen(true);
  };
  const canUndo = useMemo(
    () => historyRef.current.past.length > 0,
    [historyTick, draft]
  );
  const canRedo = useMemo(
    () => historyRef.current.future.length > 0,
    [historyTick, draft]
  );
  /** 分页预览逐页页眉 / 页脚文字（支持首页、偶数页变体；X 换成页码）。 */
  const printContentHeight = Math.max(
    160,
    paperMetrics.height - paperMetrics.top - paperMetrics.bottom
  );
  const printHeaderFor = (pageNumber: number): string => {
    const hf = draft?.settings.layout?.headerFooter ?? {};
    if (pageNumber === 1 && hf.differentFirst === true) {
      return (hf.firstHeader ?? paperMetrics.headerText).trim();
    }
    if (hf.differentOddEven === true && pageNumber % 2 === 0) {
      return (hf.evenHeader ?? paperMetrics.headerText).trim();
    }
    return paperMetrics.headerText;
  };
  const printFooterFor = (pageNumber: number): string => {
    const hf = draft?.settings.layout?.headerFooter ?? {};
    const raw =
      pageNumber === 1 && hf.differentFirst === true
        ? hf.firstFooter ?? paperMetrics.footerText
        : hf.differentOddEven === true && pageNumber % 2 === 0
          ? hf.evenFooter ?? paperMetrics.footerText
          : paperMetrics.footerText;
    return raw.replace(/[Xx]/, String(pageNumber));
  };
  /**
   * 在稿纸上画「第 n 页」分页虚线：段落按真实行框找断点（线会从段落中间穿过），
   * 表格/图片等整块换页。不真的切开可编辑 DOM，否则 caret / 跨页选区会失效；
   * 真分页的只读效果见「分页预览」，导出排版以 DOCX 为准。
   */
  useLayoutEffect(() => {
    const wrap = paperWrapRef.current;
    const content = wrap?.querySelector('.kr-paper') as HTMLElement | null;
    if (!wrap || !content) {
      setPageGuides((current) => (current.length === 0 ? current : []));
      return;
    }
    const contentHeight =
      paperMetrics.height - paperMetrics.top - paperMetrics.bottom;
    let frame = 0;
    const measure = (): void => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const wrapRect = wrap.getBoundingClientRect();
        const contentTop = wrapRect.top + paperMetrics.top;
        // 题名区也在同一张纸上：先算它的高度，分页虚线才对得上。
        const frontMatter = wrap.querySelector('.kr-writing__frontmatter--paper') as HTMLElement | null;
        const children = [
          ...(frontMatter ? [frontMatter] : []),
          ...[...content.children] as HTMLElement[]
        ];
        let used = 0;
        let page = 1;
        const guides: Array<{ offset: number; page: number }> = [];
        const sectionMarks: Array<{
          offset: number;
          label: string;
          index: number;
          sectionStart: 'nextPage' | 'continuous' | 'evenPage' | 'oddPage';
        }> = [];
        for (const child of children) {
          if (child.classList.contains('kr-paper__section-break')) continue;
          const rect = child.getBoundingClientRect();
          const sectionMarker = child.dataset.blockId
            ? sectionMarkers.get(child.dataset.blockId)
            : undefined;
          if (sectionMarker) {
            sectionMarks.push({
              offset: rect.top - contentTop,
              label: sectionMarker.label,
              index: sectionMarker.index,
              sectionStart: sectionMarker.sectionStart
            });
          }
          const childTop = rect.top - contentTop;
          const height = rect.height + 4;
          if (child.classList.contains('kr-paper__pagebreak')) {
            // 显式分页符：不显示「分页」占位高度，直接换页。
            if (used > 0) {
              page += 1;
              guides.push({ offset: childTop, page });
              used = 0;
            }
            continue;
          }
          let remaining = contentHeight - used;
          if (height <= remaining) {
            used += height;
            continue;
          }
          /*
           * v0.1.56：分页线按行算。段落比剩余页高时，用真实字符行框找断点，
           * 虚线会落在两行之间（而不是只在块边界）；一个超高段落可以连断多页。
           */
          let consumed = 0;
          let guard = 0;
          const lineSplittable = child.classList.contains('kr-paper__paragraph');
          while (lineSplittable && guard < 50 && height - consumed > remaining) {
            guard += 1;
            const cutY = pageBreakInsideBlock(child, remaining, consumed);
            if (cutY === null || cutY <= consumed) break;
            page += 1;
            guides.push({ offset: childTop + cutY, page });
            consumed = cutY;
            remaining = contentHeight;
          }
          if (consumed === 0) {
            // 无法按行断（表格/图片/列表）：整块换页，和旧行为一致。
            if (used > 0) {
              page += 1;
              guides.push({ offset: childTop, page });
              used = height;
            } else {
              used = height;
            }
          } else {
            used = Math.max(0, height - consumed);
          }
        }
        setPageGuides((current) => {
          if (
            current.length === guides.length &&
            current.every((item, index) => Math.abs(item.offset - guides[index]!.offset) < 2)
          ) {
            return current;
          }
          return guides;
        });
        setSectionOffsets((current) => {
          if (
            current.length === sectionMarks.length &&
            current.every((item, index) => {
              const next = sectionMarks[index]!;
              return (
                Math.abs(item.offset - next.offset) < 2 &&
                item.index === next.index &&
                item.label === next.label &&
                item.sectionStart === next.sectionStart
              );
            })
          ) {
            return current;
          }
          return sectionMarks;
        });
      });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return () => window.cancelAnimationFrame(frame);
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [paperMetrics, draft?.body, frontMatterOpen, sectionMarkers]);
  /**
   * Word 式功能区吸顶：外层包裹节点 sticky 到滚动容器顶部；用它的实际高度
   * 写入 CSS 变量，让下方的粘性查找/表格工具条正好贴在功能区下面，互不遮挡。
   */
  const ribbonStickyRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const element = ribbonStickyRef.current;
    if (!element) return;
    const host = element.closest('.kr-writing') as HTMLElement | null;
    const apply = (): void => {
      host?.style.setProperty('--kr-writing-ribbon-height', `${element.offsetHeight}px`);
    };
    apply();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(apply);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  /** 「模板与手动设置」面板显隐与逐项选择（按稿件 id 存 localStorage）。 */
  const [conflictOpen, setConflictOpen] = useState(false);
  /** Word 式「页面设置」对话框显隐（页边距 / 纸张 / 版式 / 页眉页脚 / 分节写入 settings.layout）。 */
  const [pageSetupOpen, setPageSetupOpen] = useState(false);
  /** 「参考文献分组」对话框显隐（写入 settings.bibliography）。 */
  const [bibOpen, setBibOpen] = useState(false);
  /** 分页预览（只读）：按正文块把稿纸拆成真实页框，页眉/页脚/页码逐页显示。 */
  const [printPreviewOpen, setPrintPreviewOpen] = useState(false);
  const [printPages, setPrintPages] = useState<Array<{ page: number; html: string }>>([]);
  const [printOverflow, setPrintOverflow] = useState(0);
  const [formatDecisions, setFormatDecisions] = useState<Record<string, FormatDecision>>({});
  /** 导出前发现手动设置与模板冲突时的非阻断提示。 */
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const savePromiseRef = useRef<Promise<boolean> | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = (): void => {
      setAssistantRect((current) => {
        const next = clampAssistantRect(current);
        try { localStorage.setItem(ASSISTANT_RECT_KEY, JSON.stringify(next)); } catch { /* ignore */ }
        return next;
      });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const beginAssistantDrag = (
    event: ReactPointerEvent<HTMLElement>,
    mode: 'move' | 'resize'
  ): void => {
    if (event.button !== 0) return;
    if (mode === 'move' && (event.target as HTMLElement | null)?.closest('button')) return;
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const startRect = assistantRectRef.current;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const handleMove = (moveEvent: PointerEvent): void => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      setAssistantRect(() => {
        let next: AssistantRect;
        if (mode === 'move') {
          next = clampAssistantRect({ ...startRect, x: startRect.x + dx, y: startRect.y + dy });
        } else {
          next = {
            ...startRect,
            width: Math.max(
              ASSISTANT_MIN_WIDTH,
              Math.min(viewportWidth - startRect.x - 8, startRect.width + dx)
            ),
            height: Math.max(
              ASSISTANT_MIN_HEIGHT,
              Math.min(viewportHeight - startRect.y - 8, startRect.height + dy)
            )
          };
        }
        try { localStorage.setItem(ASSISTANT_RECT_KEY, JSON.stringify(next)); } catch { /* ignore */ }
        return next;
      });
    };
    const handleUp = (): void => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const detailQuery = useQuery<ManuscriptEnvelope>({
    queryKey: ['writing-detail', selectedId],
    queryFn: () => api.getWriting(selectedId!),
    enabled: Boolean(selectedId)
  });

  useEffect(() => {
    if (!selectedId || !detailQuery.data) return;
    if (loadedIdRef.current === selectedId) return;
    loadedIdRef.current = selectedId;
    const manuscript = detailQuery.data.manuscript;
    draftRef.current = manuscript;
    setDraft(manuscript);
    // 换稿件 / 首次载入：历史只属于这一稿，清空撤销栈。
    historyRef.current = { past: [], future: [], lastAt: 0 };
    setHistoryTick((tick) => tick + 1);
    setFrontMatterOpen(
      !manuscript.body.some(
        (block) =>
          block.type !== 'bibliography' &&
          !(block.type === 'paragraph' && block.content.length === 0)
      )
    );
    dirtyRef.current = false;
    setDirty(false);
    editSeqRef.current = 0;
    setStatus('');
    setError(null);
    setActiveBlockId(null);
    setSelectedBlockId(null);
    setTableSelection(null);
    setEditingClusterId(null);
    setPickerOpen(false);
    setPreflightReport(null);
    setExportResult(null);
    const warnings = detailQuery.data.manuscript.migratedFrom?.warnings ?? detailQuery.data.migrationWarnings ?? [];
    setMigrationWarnings(warnings.map(({ code, message, line }) => ({ code, message, ...(line !== undefined ? { line } : {}) })));
  }, [detailQuery.data, selectedId]);

  /** 正文不变量：任何修改后至少保留一个可编辑块，避免「全部删掉后无处输入」。 */
  const ensureEditableBody = useCallback((body: ManuscriptBlock[]): ManuscriptBlock[] => {
    const hasEditable = body.some(
      (block) =>
        block.type === 'paragraph' ||
        block.type === 'heading' ||
        block.type === 'list' ||
        block.type === 'quote' ||
        block.type === 'table' ||
        block.type === 'figure' ||
        block.type === 'equation'
    );
    if (hasEditable) return body;
    const bibliographyIndex = body.findIndex((block) => block.type === 'bibliography');
    const emptyParagraph: ManuscriptBlock = {
      id: newId(),
      type: 'paragraph',
      content: []
    };
    if (bibliographyIndex < 0) return [...body, emptyParagraph];
    return [...body.slice(0, bibliographyIndex), emptyParagraph, ...body.slice(bibliographyIndex)];
  }, []);

  const applyDraft = useCallback((next: ManuscriptFile): void => {
    const previous = draftRef.current;
    if (!historySuppressedRef.current && previous) {
      const now = Date.now();
      const history = historyRef.current;
      // 连续输入合并成一步：距上次记录不足 600ms 就不新增快照。
      if (now - history.lastAt > 600) {
        history.past.push(previous);
        if (history.past.length > 80) history.past.shift();
        history.future = [];
      }
      history.lastAt = now;
      setHistoryTick((tick) => tick + 1);
    }
    draftRef.current = { ...next, body: ensureEditableBody(next.body) };
    editSeqRef.current += 1;
    dirtyRef.current = true;
    setDirty(true);
    setDraft(next);
    setError(null);
    setPreflightReport(null);
    setExportResult(null);
  }, []);

  /** 把快照恢复成当前稿件（revision 跟当前保持一致，撤销后仍能正常保存）。 */
  const restoreSnapshot = useCallback(
    (snapshot: ManuscriptFile): void => {
      const current = draftRef.current;
      const restored = current
        ? {
            ...snapshot,
            revision: current.revision,
            createdAt: current.createdAt,
            updatedAt: current.updatedAt
          }
        : snapshot;
      historySuppressedRef.current = true;
      applyDraft(restored);
      historySuppressedRef.current = false;
      setSelectedBlockId(null);
      setTableSelection(null);
      setHistoryTick((tick) => tick + 1);
    },
    [applyDraft]
  );

  const undo = useCallback((): void => {
    const history = historyRef.current;
    const previous = history.past.pop();
    if (!previous) return;
    const current = draftRef.current;
    if (current) history.future.push(current);
    history.lastAt = 0;
    restoreSnapshot(previous);
    setStatus('已撤销');
  }, [restoreSnapshot]);

  const redo = useCallback((): void => {
    const history = historyRef.current;
    const next = history.future.pop();
    if (!next) return;
    const current = draftRef.current;
    if (current) history.past.push(current);
    history.lastAt = 0;
    restoreSnapshot(next);
    setStatus('已重做');
  }, [restoreSnapshot]);

  /*
   * 写作区快捷键：Ctrl+Z 撤销、Ctrl+Shift+Z / Ctrl+Y 重做。
   * 用捕获阶段是为了先于 contenteditable 的原生撤销；输入框（标题/注释等）保留原生行为。
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return;
      const key = event.key.toLowerCase();
      const undoRequested = key === 'z' && !event.shiftKey && !event.altKey;
      const redoRequested =
        (key === 'z' && event.shiftKey && !event.altKey) ||
        (key === 'y' && !event.shiftKey && !event.altKey);
      if (!undoRequested && !redoRequested) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select')) return;
      const active = window.document.activeElement as HTMLElement | null;
      const insideWriting =
        Boolean(target?.closest('.kr-writing')) || Boolean(active?.closest('.kr-writing'));
      if (!insideWriting && !window.document.querySelector('.kr-writing')) return;
      event.preventDefault();
      if (undoRequested) undo();
      else redo();
    };
    return onHostKeyDown(onKeyDown, true);
  }, [undo, redo]);

  // 分节符菜单：点外面或按 Esc 关闭（菜单本身在 pointerdown 里 stopPropagation）。
  useEffect(() => {
    if (sectionMenu === null) return;
    const close = (event: PointerEvent): void => {
      if (!(event.target as Element | null)?.closest('.kr-writing__section-guide')) {
        setSectionMenu(null);
      }
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setSectionMenu(null);
    };
    window.document.addEventListener('pointerdown', close, true);
    const removeKeyDown = onHostKeyDown(onKey);
    return () => {
      window.document.removeEventListener('pointerdown', close, true);
      removeKeyDown();
    };
  }, [sectionMenu]);

  const flushSave = useCallback((): Promise<boolean> => {
    if (savePromiseRef.current) return savePromiseRef.current;
    const run = (async (): Promise<boolean> => {
      setSaving(true);
      let ok = true;
      while (dirtyRef.current) {
        const current = draftRef.current;
        const id = selectedIdRef.current;
        if (!current || !id) break;
        if (!current.meta.title.trim()) {
          setError('稿件标题不能为空，填写标题后会自动保存');
          ok = false;
          break;
        }
        const seqAtStart = editSeqRef.current;
        setError(null);
        try {
          // eslint-disable-next-line no-await-in-loop
          const saved = await api.saveWriting(id, { baseRevision: current.revision, manuscript: current });
          if (selectedIdRef.current !== id) break;
          if (editSeqRef.current === seqAtStart) {
            draftRef.current = saved;
            setDraft(saved);
            dirtyRef.current = false;
            setDirty(false);
            setStatus('已保存');
          } else {
            const latest = draftRef.current;
            if (latest) {
              const rebased = {
                ...latest,
                revision: saved.revision,
                createdAt: saved.createdAt,
                updatedAt: saved.updatedAt
              };
              draftRef.current = rebased;
              setDraft(rebased);
            }
          }
          const savedTitle = saved.meta.title.trim();
          if (savedTitle !== lastSavedTitleRef.current) {
            const wasInitialized = lastSavedTitleRef.current !== '';
            lastSavedTitleRef.current = savedTitle;
            const series = linkedSeriesRef.current;
            if (
              wasInitialized &&
              syncSeriesTitleRef.current &&
              series.length > 0 &&
              typeof api.renameManuscript === 'function'
            ) {
              try {
                await Promise.all(series.map((item) => api.renameManuscript(item.id, savedTitle)));
                void queryClient.invalidateQueries({ queryKey: ['writing-series', id] });
                void queryClient.invalidateQueries({ queryKey: ['writing-submissions', id] });
              } catch {
                setError('标题已保存，但同步投稿系列名失败');
              }
            }
          }
          void queryClient.invalidateQueries({ queryKey: ['writings'] });
          void queryClient.invalidateQueries({ queryKey: ['writing-ai-ledger', id] });
        } catch (caught) {
          setError(`保存失败：${caught instanceof Error ? caught.message : '未知错误'}`);
          ok = false;
          break;
        }
      }
      return ok;
    })().finally(() => {
      savePromiseRef.current = null;
      setSaving(false);
    });
    savePromiseRef.current = run;
    return run;
  }, [api, queryClient]);

  useEffect(() => {
    if (!dirty || !draft) return;
    const timer = window.setTimeout(() => {
      void flushSave();
    }, 750);
    return () => window.clearTimeout(timer);
  }, [draft, dirty, flushSave]);

  const choose = useCallback(async (id: string | null): Promise<void> => {
    if (id === selectedIdRef.current) return;
    if (dirtyRef.current) {
      const saved = await flushSave();
      if (!saved) return;
    }
    loadedIdRef.current = null;
    draftRef.current = null;
    setDraft(null);
    historyRef.current = { past: [], future: [], lastAt: 0 };
    setHistoryTick((tick) => tick + 1);
    dirtyRef.current = false;
    setDirty(false);
    setEditingClusterId(null);
    setPickerOpen(false);
    setStatus('');
    setError(null);
    setMigrationWarnings([]);
    setActiveBlockId(null);
    setSelectedBlockId(null);
    setTableSelection(null);
    setStatementPreview(null);
    setStatementExportResult(null);
    setStatementSaving(false);
    setPendingMetaDocs([]);
    setPendingPageDocs([]);
    if (id === null) setAssistantOpen(false);
    selectedIdRef.current = id;
    setSelectedId(id);
  }, [flushSave]);

  useEffect(() => {
    if (!initialWritingId) return;
    void choose(initialWritingId);
    onInitialWritingHandled?.();
  }, [initialWritingId, choose, onInitialWritingHandled]);

  const createWriting = async (): Promise<void> => {
    if (dirtyRef.current) {
      const saved = await flushSave();
      if (!saved) return;
    }
    try {
      const created = await api.createWriting({
        title: '未命名稿件',
        folderPath: writingFolder ?? ''
      });
      queryClient.setQueryData<ManuscriptSummary[]>(['writings'], (current) => [
        {
          id: created.id,
          title: created.meta.title,
          styleId: created.settings.citation.styleId,
          templateId: created.settings.typeset.templateId,
          revision: created.revision,
          created: created.createdAt,
          updated: created.updatedAt,
          migrated: true,
          folderPath: writingFolder ?? ''
        },
        ...(current ?? [])
      ]);
      loadedIdRef.current = created.id;
      draftRef.current = created;
      setDraft(created);
      historyRef.current = { past: [], future: [], lastAt: 0 };
      setHistoryTick((tick) => tick + 1);
      setFrontMatterOpen(true);
      dirtyRef.current = false;
      setDirty(false);
      setEditingClusterId(null);
      setPickerOpen(false);
      setStatementPreview(null);
      setStatementExportResult(null);
      setMigrationWarnings([]);
      setActiveBlockId(created.body[0]?.id ?? null);
      setSelectedBlockId(null);
      setTableSelection(null);
      setStatus('');
      setError(null);
      selectedIdRef.current = created.id;
      setSelectedId(created.id);
    } catch (caught) {
      setError(`新建失败：${caught instanceof Error ? caught.message : '未知错误'}`);
    }
  };

  /**
   * 另存为副本：先保存当前修改，再让 Core 深拷贝稿件。AI 使用声明绑定与账本完整 fork
   * 到新稿件（只换归属 id，不改事件/摘要），原稿与其 AI 记录保持不变。
   */
  const duplicateCurrent = async (): Promise<void> => {
    const id = selectedIdRef.current;
    if (!id || duplicating) return;
    if (dirtyRef.current) {
      const saved = await flushSave();
      if (!saved) return;
    }
    setDuplicating(true);
    try {
      setError(null);
      const result = await api.duplicateWriting(id);
      const copy = result.manuscript;
      queryClient.setQueryData<ManuscriptEnvelope>(['writing-detail', copy.id], {
        manuscript: copy
      });
      await choose(copy.id);
      void queryClient.invalidateQueries({ queryKey: ['writings'] });
      setStatus(result.ledgerCopied ? '已另存为副本（含 AI 使用记录）' : '已另存为副本');
    } catch (caught) {
      setError(`另存副本失败：${caught instanceof Error ? caught.message : '未知错误'}`);
    } finally {
      setDuplicating(false);
    }
  };

  const openExternalWriting = async (item: ExternalWritingRecord): Promise<void> => {
    if (!adapter?.openLocalFile) {
      setError('当前运行环境不支持打开本地 Word 文档');
      return;
    }
    setError(null);
    const result = await adapter.openLocalFile(item.filePath);
    if (!result.ok) setError(result.message ?? '打开 Word 文档失败');
  };

  const linkExternalWord = async (): Promise<void> => {
    if (!adapter?.pickWordFile || externalBusy) return;
    const filePath = await adapter.pickWordFile();
    if (!filePath) return;
    setExternalBusy(true);
    setError(null);
    try {
      if (typeof api.linkExternalWriting !== 'function') throw new Error('当前版本不支持外部写作链接');
      await api.linkExternalWriting({ filePath });
      await queryClient.invalidateQueries({ queryKey: ['external-writings'] });
      setStatus('已链接本地 Word 文档（只保存路径，不复制文件）');
    } catch (caught) {
      setError(`链接 Word 文档失败：${caught instanceof Error ? caught.message : '未知错误'}`);
    } finally {
      setExternalBusy(false);
    }
  };

  const createExternalWord = async (): Promise<void> => {
    if (!adapter?.pickWordSavePath || externalBusy) return;
    const filePath = await adapter.pickWordSavePath('未命名 Word 稿件');
    if (!filePath) return;
    setExternalBusy(true);
    setError(null);
    try {
      if (typeof api.createExternalWord !== 'function') throw new Error('当前版本不支持从本应用新建 Word');
      const created = await api.createExternalWord({ filePath });
      await queryClient.invalidateQueries({ queryKey: ['external-writings'] });
      setStatus(`已新建 Word 稿件：${created.title}`);
      if (adapter.openLocalFile) {
        const opened = await adapter.openLocalFile(created.filePath);
        if (!opened.ok) setError(opened.message ?? '已创建，但打开 Word 失败');
      }
    } catch (caught) {
      setError(`新建 Word 稿件失败：${caught instanceof Error ? caught.message : '未知错误'}`);
    } finally {
      setExternalBusy(false);
    }
  };

  const unlinkExternalWriting = async (id: string): Promise<void> => {
    if (externalBusy) return;
    setExternalBusy(true);
    setError(null);
    try {
      if (typeof api.unlinkExternalWriting !== 'function') return;
      await api.unlinkExternalWriting(id);
      await queryClient.invalidateQueries({ queryKey: ['external-writings'] });
      setStatus('已取消链接；本地 Word 文件未被删除');
    } catch (caught) {
      setError(`取消链接失败：${caught instanceof Error ? caught.message : '未知错误'}`);
    } finally {
      setExternalBusy(false);
    }
  };

  const removeSelected = async (): Promise<void> => {
    const id = selectedIdRef.current;
    if (!id) return;
    try {
      await api.deleteWriting(id);
      queryClient.setQueryData<ManuscriptSummary[]>(['writings'], (current) =>
        (current ?? []).filter((item) => item.id !== id)
      );
      setConfirmDelete(false);
      loadedIdRef.current = null;
      draftRef.current = null;
      setDraft(null);
      historyRef.current = { past: [], future: [], lastAt: 0 };
      setHistoryTick((tick) => tick + 1);
      dirtyRef.current = false;
      setDirty(false);
      selectedIdRef.current = null;
      setSelectedId(null);
      setStatus('');
      setError(null);
    } catch (caught) {
      setError(`删除失败：${caught instanceof Error ? caught.message : '未知错误'}`);
    }
  };

  // 渲染预览防抖：未保存的稿件也按当前内容预览。
  const draftCitationStyleId = draft?.settings.citation.styleId ?? '';
  const hasCitationStyle = Boolean(
    draftCitationStyleId && styles.some((style) => style.id === draftCitationStyleId)
  );
  const [renderInput, setRenderInput] = useState<{ id: string; manuscript: ManuscriptFile; tick: number } | null>(null);
  useEffect(() => {
    if (!draft || !selectedId) return;
    const timer = window.setTimeout(() => {
      setRenderInput((current) => ({ id: selectedId, manuscript: draft, tick: (current?.tick ?? 0) + 1 }));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [draft, selectedId]);
  const renderQuery = useQuery<ManuscriptRenderResult>({
    queryKey: ['writing-render-v2', renderInput?.id, renderInput?.tick],
    queryFn: () => api.renderWriting(renderInput!.id, { manuscript: renderInput!.manuscript }),
    enabled: Boolean(renderInput && renderInput.id === selectedId && draft && hasCitationStyle),
    staleTime: Infinity
  });
  const render =
    hasCitationStyle && renderQuery.data && renderInput?.id === selectedId ? renderQuery.data : null;
  /** 被本文引用的文献（参考文献分组里指定单篇归属用）。 */
  const citedDocumentOptions = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of render?.bibliography ?? []) {
      for (const id of entry.documentIds) ids.add(id);
    }
    return [...ids].map((id) => ({
      id,
      name: documents.find((document) => document.id === id)?.name ?? id
    }));
  }, [render, documents]);

  const selectedStyle = styles.find((style) => style.id === draft?.settings.citation.styleId);
  const selectedStyleId = draft?.settings.citation.styleId ?? '';

  const headings = useMemo(
    () =>
      (draft?.body ?? []).flatMap((block) =>
        block.type === 'heading'
          ? [{ id: block.id, level: block.level, text: inlinePlainText(block.content).trim() || '（空标题）' }]
          : []
      ),
    [draft]
  );

  /** 顶层正文块的可读标签：页面设置里「从哪一块之前分节」用。 */
  const blockOptions = useMemo(
    () =>
      (draft?.body ?? []).map((block, index) => {
        const text =
          block.type === 'heading' || block.type === 'paragraph'
            ? inlinePlainText(block.content).trim()
            : block.type === 'table'
              ? '表格'
              : block.type === 'figure'
                ? block.alt?.trim() || '图片'
                : block.type === 'list'
                  ? '列表'
                  : block.type === 'quote'
                    ? '引用块'
                    : block.type === 'bibliography'
                      ? '参考文献表'
                      : block.type === 'equation'
                        ? '公式'
                        : block.type === 'pageBreak'
                          ? '分页符'
                          : '正文';
        return {
          id: block.id,
          label: `第 ${index + 1} 块${text ? `：${text.slice(0, 24)}` : ''}`
        };
      }),
    [draft?.body]
  );


  const updateStyle = (styleId: string): void => {
    if (!draft) return;
    applyDraft({
      ...draft,
      settings: {
        ...draft.settings,
        citation: { ...draft.settings.citation, styleId }
      }
    });
  };

  const updateTemplate = (templateId: string): void => {
    if (!draft) return;
    applyDraft({
      ...draft,
      settings: {
        ...draft.settings,
        typeset: { ...draft.settings.typeset, templateId: templateId || null }
      }
    });
  };

  const applyBlockFormat = (format: string): void => {
    if (!draft) return;
    const target = formatTargetOf(draft, activeBlockId);
    if (!target) {
      setError('请先把光标放进一个正文段落或标题，再设置段落样式。');
      return;
    }
    const { block } = target;
    const blockContent = block.type === 'quote' ? quoteContentToInline(block) : block.content;
    const next = cloneManuscript(draft);
    let replacement: ManuscriptBlock;
    if (format === 'paragraph') {
      replacement = block.type === 'quote'
        ? { id: block.id, type: 'paragraph', content: blockContent }
        : { id: block.id, type: 'paragraph', content: blockContent };
    } else if (/^heading[1-6]$/.test(format)) {
      const level = Number(format.slice('heading'.length)) as 1 | 2 | 3 | 4 | 5 | 6;
      replacement = { id: block.id, type: 'heading', level, content: blockContent };
    } else if (format === 'ul' || format === 'ol') {
      replacement = {
        id: block.id,
        type: 'list',
        ordered: format === 'ol',
        listStyle: format === 'ol' ? 'decimal' : 'bullet',
        items: [{ id: newId(), content: blockContent }]
      };
    } else if (format === 'quote' && block.type !== 'quote') {
      replacement = {
        id: block.id,
        type: 'quote',
        blocks: [{ id: newId(), type: 'paragraph', content: blockContent }]
      };
    } else {
      return;
    }
    next.body[target.index] = replacement;
    applyDraft(next);
    setActiveBlockId(block.id);
  };

  const applyInlineFormat = (
    command: 'bold' | 'italic' | 'underline' | 'strikeThrough' | 'superscript' | 'subscript' | 'removeFormat'
  ): void => {
    const active = window.document.activeElement;
    if (!(active instanceof HTMLElement) || !active.closest('.kr-paper__editable')) {
      setError('请先在稿纸里选中要设置的文字。');
      return;
    }
    window.document.execCommand(command, false);
  };

  const insertTableBlock = (): void => {
    if (!draft) return;
    const next = cloneManuscript(draft);
    const table: ManuscriptBlock = {
      id: newId(),
      type: 'table',
      headerRows: 1,
      rows: Array.from({ length: 3 }, () => ({
        id: newId(),
        cells: Array.from({ length: 3 }, () => ({ id: newId(), content: [] as InlineNode[] }))
      }))
    };
    const target = formatTargetOf(draft, activeBlockId);
    const insertAt = target ? target.index + 1 : (() => {
      const bibliographyIndex = next.body.findIndex((block) => block.type === 'bibliography');
      return bibliographyIndex >= 0 ? bibliographyIndex : next.body.length;
    })();
    next.body.splice(insertAt, 0, table);
    applyDraft(next);
  };

  /** 在当前块后插入分页符（pageBreak 块已由稿纸与 DOCX 导出支持，这里只补一个入口）。 */
  const insertPageBreak = (): void => {
    const current = draftRef.current;
    if (!current) return;
    const next = cloneManuscript(current);
    const target = formatTargetOf(current, activeBlockId);
    const bibliographyIndex = next.body.findIndex((block) => block.type === 'bibliography');
    const insertAt = target
      ? target.index + 1
      : bibliographyIndex >= 0
        ? bibliographyIndex
        : next.body.length;
    const pageBreak: ManuscriptBlock = { id: newId(), type: 'pageBreak' };
    next.body.splice(insertAt, 0, pageBreak);
    applyDraft(next);
    setStatus('已插入分页符');
  };

  /**
   * 在当前块之前插入分节符（v0.1.52）。
   *
   * 稿件的多节仍是声明式的 `settings.layout.sections`（导出层按 `breakBeforeBlockId`
   * 定位分节位置），这里只是给用户一个像 Word 一样「在当前段落前插入分节符」的入口：
   * 把当前块作为新一节的起点写进 sections，稿纸上会显示分节符标记。
   */
  const addSectionBreakAtActiveBlock = (): void => {
    const current = draftRef.current;
    if (!current) return;
    const target = formatTargetOf(current, activeBlockId);
    const block = target ? current.body[target.index] : null;
    if (!block) {
      setError('先把光标放到要分节的段落里，再插入分节符。');
      return;
    }
    const sections = [...(current.settings.layout?.sections ?? [])];
    if (sections.some((section) => section.breakBeforeBlockId === block.id)) {
      setStatus('这一段之前已经有分节符了。');
      return;
    }
    if (sections.length === 0) sections.push({});
    const order = new Map(current.body.map((item, index) => [item.id, index]));
    const targetIndex = order.get(block.id) ?? 0;
    let insertAt = sections.length;
    for (let index = 1; index < sections.length; index += 1) {
      const breakIndex = order.get(sections[index]?.breakBeforeBlockId ?? '');
      if (breakIndex !== undefined && breakIndex > targetIndex) {
        insertAt = index;
        break;
      }
    }
    sections.splice(Math.max(1, insertAt), 0, { breakBeforeBlockId: block.id });
    applyDraft({
      ...current,
      settings: {
        ...current.settings,
        layout: { ...(current.settings.layout ?? {}), sections }
      }
    });
    setStatus('已插入分节符：可在「排版 → 页面设置 → 分节」里逐节设置页码与页眉。');
  };

  /** 改分节符类型（Word 的下一页 / 连续 / 奇数页 / 偶数页）。 */
  const updateSectionBreakType = (
    index: number,
    sectionStart: 'nextPage' | 'continuous' | 'evenPage' | 'oddPage'
  ): void => {
    const current = draftRef.current;
    if (!current) return;
    const sections = [...(current.settings.layout?.sections ?? [])];
    if (!sections[index]) return;
    sections[index] = { ...sections[index], sectionStart };
    applyDraft({
      ...current,
      settings: {
        ...current.settings,
        layout: { ...(current.settings.layout ?? {}), sections }
      }
    });
    setSectionMenu(null);
    setStatus(`分节符已改为「${SECTION_START_LABELS[sectionStart]}」`);
  };

  /** 删除一个分节符（第 1 节从文档开头开始，没有分节符可删）。 */
  const removeSectionBreak = (index: number): void => {
    const current = draftRef.current;
    if (!current || index <= 0) return;
    const sections = [...(current.settings.layout?.sections ?? [])];
    if (!sections[index]) return;
    sections.splice(index, 1);
    const layout = { ...(current.settings.layout ?? {}) };
    if (sections.length <= 1) delete layout.sections;
    else layout.sections = sections;
    applyDraft({ ...current, settings: { ...current.settings, layout } });
    setSectionMenu(null);
    setStatus('已删除分节符');
  };

  /** 当前选中的图片块（图片工具条用）。 */
  const selectedFigure = useMemo(() => {
    if (!draft || !selectedBlockId) return null;
    const index = draft.body.findIndex((block) => block.id === selectedBlockId);
    const block = draft.body[index];
    return block && block.type === 'figure' ? { index, figure: block } : null;
  }, [draft, selectedBlockId]);
  /** 图片工具条里的裁切面板显隐。 */
  const [figureCropOpen, setFigureCropOpen] = useState(false);
  const updateSelectedFigure = (
    patch: Partial<Extract<ManuscriptBlock, { type: 'figure' }>>
  ): void => {
    const current = draftRef.current;
    if (!current || !selectedFigure) return;
    const next = cloneManuscript(current);
    const block = next.body[selectedFigure.index];
    if (!block || block.type !== 'figure') return;
    next.body[selectedFigure.index] = { ...block, ...patch };
    applyDraft(next);
  };

  /**
   * 插入页签「插入图片」背后的处理（v0.1.52）：
   * 本地图片 → data URL（WebP 转 PNG）→ note-assets 落盘（原图 + 预览）→
   * 稿件只记 `studianda-asset://note-assets/<file>` → 在当前块之后插入 FigureBlock。
   */
  const insertImageFromFile = async (event: ReactChangeEvent<HTMLInputElement>): Promise<void> => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    // 清空 value：删除图片后再次选同一个文件也能触发 change。
    input.value = '';
    if (!file) return;
    const mime = (file.type || '').toLowerCase();
    if (!IMAGE_MIME_WHITELIST.has(mime)) {
      setError('仅支持 PNG / JPEG / GIF / WebP 图片。');
      return;
    }
    let dataUrl = '';
    try {
      dataUrl = await readFileAsDataUrl(file);
    } catch {
      setError('读取图片失败，请重试。');
      return;
    }
    if (!dataUrl) {
      setError('读取图片失败：图片内容为空。');
      return;
    }
    // 统一 data URL 的 MIME，避免个别环境 readAsDataURL 丢掉类型后导出识别不了。
    dataUrl = dataUrl.replace(/^data:[^;,]*/, `data:${mime}`);
    let uploadMime = mime;
    if (!IMAGE_MIME_EXPORTABLE.has(mime)) {
      setStatus('正在把图片转换为 PNG…');
      try {
        dataUrl = await convertImageToPng(dataUrl);
        uploadMime = 'image/png';
      } catch {
        setError('图片转换失败：请改用 PNG / JPEG 图片后再插入。');
        return;
      }
    }
    const size = readDataUrlImageSize(dataUrl);
    setStatus('正在保存图片…');
    let uploaded;
    try {
      uploaded = await api.uploadNoteAsset({ dataUrl, filename: file.name || '图片' });
    } catch (caught) {
      setError(
        `图片保存失败：${caught instanceof Error ? caught.message : '未知错误'}`
      );
      return;
    }
    if (!uploaded?.url) {
      setError('图片保存失败：服务器没有返回资源地址。');
      return;
    }
    const latest = draftRef.current;
    if (!latest) return;
    const next = cloneManuscript(latest);
    const assetId = newId();
    const figureId = newId();
    next.assets = [
      ...next.assets,
      {
        id: assetId,
        // 约定：note-assets 地址（原图在数据目录，渲染走预览，导出取原图）。
        fileName: uploaded.url,
        mime: uploadMime,
        byteLength: uploaded.sizeBytes || file.size,
        ...(size ? { width: size.width, height: size.height } : {})
      }
    ];
    const figure: ManuscriptBlock = {
      id: figureId,
      type: 'figure',
      assetId,
      alt: file.name || '图片',
      widthPct: 100,
      align: 'center',
      wrap: 'block'
    };
    const bibliographyIndex = next.body.findIndex((block) => block.type === 'bibliography');
    const activeIndex = topLevelBlockIndexOf(latest, activeBlockId);
    const insertAt =
      activeIndex >= 0 ? activeIndex + 1 : bibliographyIndex >= 0 ? bibliographyIndex : next.body.length;
    next.body.splice(insertAt, 0, figure);
    applyDraft(next);
    setActiveBlockId(figureId);
    setSelectedBlockId(figureId);
    setTableSelection(null);
    setStatus(`已插入图片：${file.name || '图片'}`);
  };

  type EditingTable = Extract<ManuscriptBlock, { type: 'table' }>;
  const mutateActiveTable = (
    mutate: (
      table: EditingTable,
      location: { tableIndex: number; rowIndex: number; cellIndex: number }
    ) => boolean | void
  ): void => {
    const current = draftRef.current;
    if (!current) return;
    const location = activeTableCellOf(current, activeBlockId);
    if (!location) return;
    const next = cloneManuscript(current);
    const table = next.body[location.tableIndex];
    if (!table || table.type !== 'table') return;
    if (mutate(table, location) === false) return;
    applyDraft(next);
  };

  const addTableRow = (where: 'above' | 'below'): void => {
    mutateActiveTable((table, location) => {
      const columns = table.rows[location.rowIndex]?.cells.length ?? table.rows[0]?.cells.length ?? 1;
      const at = where === 'above' ? location.rowIndex : location.rowIndex + 1;
      table.rows.splice(at, 0, {
        id: newId(),
        cells: Array.from({ length: columns }, () => ({ id: newId(), content: [] as InlineNode[] }))
      });
      if (where === 'above' && location.rowIndex < table.headerRows) table.headerRows += 1;
    });
    setTableSelection(null);
  };

  const deleteTableRow = (): void => {
    mutateActiveTable((table, location) => {
      if (table.rows.length <= 1) return false;
      table.rows.splice(location.rowIndex, 1);
      if (location.rowIndex < table.headerRows) table.headerRows = Math.max(0, table.headerRows - 1);
      table.headerRows = Math.min(table.headerRows, table.rows.length);
    });
    setTableSelection(null);
  };

  const addTableColumn = (where: 'left' | 'right'): void => {
    mutateActiveTable((table, location) => {
      const oldCount = tableColumnCount(table);
      const at = where === 'left' ? location.cellIndex : location.cellIndex + 1;
      for (const row of table.rows) {
        const boundary = Math.min(at, row.cells.length);
        row.cells.splice(boundary, 0, { id: newId(), content: [] as InlineNode[] });
      }
      // 已有显式列宽时同步：新列拿等分的一份，其余列按原比例分剩下的宽度；
      // 旧稿没有 columnWidths 就保持缺省（等分），不凭空写字段。
      if (Array.isArray(table.columnWidths) && table.columnWidths.length > 0) {
        const widths = normalizeTableColumnWidths(table.columnWidths, oldCount);
        const insertAt = Math.max(0, Math.min(at, widths.length));
        const share = 100 / (oldCount + 1);
        const remaining = 100 - share;
        const total = widths.reduce((sum, value) => sum + value, 0) || 100;
        const scaled = widths.map((value) => (value / total) * remaining);
        scaled.splice(insertAt, 0, share);
        table.columnWidths = normalizeTableColumnWidths(scaled, tableColumnCount(table));
      }
    });
    setTableSelection(null);
  };

  const deleteTableColumn = (): void => {
    mutateActiveTable((table, location) => {
      const widest = Math.max(...table.rows.map((row) => row.cells.length));
      if (widest <= 1) return false;
      const oldCount = tableColumnCount(table);
      for (const row of table.rows) {
        if (location.cellIndex < row.cells.length) row.cells.splice(location.cellIndex, 1);
      }
      if (Array.isArray(table.columnWidths) && table.columnWidths.length > 0) {
        const widths = normalizeTableColumnWidths(table.columnWidths, oldCount);
        if (location.cellIndex < widths.length) widths.splice(location.cellIndex, 1);
        table.columnWidths = normalizeTableColumnWidths(widths, tableColumnCount(table));
      }
    });
    setTableSelection(null);
  };

  const moveTableRow = (direction: -1 | 1): void => {
    mutateActiveTable((table, location) => {
      const target = location.rowIndex + direction;
      if (target < 0 || target >= table.rows.length) return false;
      const [row] = table.rows.splice(location.rowIndex, 1);
      if (row) table.rows.splice(target, 0, row);
    });
    setTableSelection(null);
  };

  const moveTableColumn = (direction: -1 | 1): void => {
    mutateActiveTable((table, location) => {
      const target = location.cellIndex + direction;
      if (target < 0 || table.rows.some((row) => target >= row.cells.length)) return false;
      for (const row of table.rows) {
        const [cell] = row.cells.splice(location.cellIndex, 1);
        if (cell) row.cells.splice(target, 0, cell);
      }
      if (Array.isArray(table.columnWidths) && table.columnWidths.length > 1) {
        const widths = normalizeTableColumnWidths(table.columnWidths, tableColumnCount(table));
        if (location.cellIndex < widths.length && target < widths.length) {
          [widths[location.cellIndex], widths[target]] = [widths[target]!, widths[location.cellIndex]!];
        }
        table.columnWidths = widths;
      }
    });
    setTableSelection(null);
  };

  const moveActiveTable = (direction: -1 | 1): void => {
    const current = draftRef.current;
    if (!current) return;
    const location = activeTableCellOf(current, activeBlockId);
    if (!location) return;
    const target = location.tableIndex + direction;
    if (target < 0 || target >= current.body.length) return;
    if (current.body[target]?.type === 'bibliography') return;
    const next = cloneManuscript(current);
    [next.body[location.tableIndex], next.body[target]] = [next.body[target]!, next.body[location.tableIndex]!];
    applyDraft(next);
    setTableSelection(null);
  };

  const setActiveTableStyle = (style: 'grid' | 'three-line' | 'plain'): void => {
    mutateActiveTable((table) => {
      table.tableStyle = style;
    });
  };

  /**
   * 合并当前选区：保留左上角单元格，其内容为各单元格按行优先用换行拼接；
   * 写入 colspan / rowspan，并删除被合并的其它单元格（DOCX 导出的 gridSpan / vMerge 与之对齐）。
   */
  const mergeSelectedTableCells = (): void => {
    const current = draftRef.current;
    if (!current || !tableSelection) return;
    const tableIndex = current.body.findIndex(
      (block) => block.type === 'table' && block.id === tableSelection.tableId
    );
    if (tableIndex < 0) return;
    const table = current.body[tableIndex] as EditingTable;
    const rect = tableSelectionRect(table, tableSelection);
    if (!rect) return;
    const grid = buildTableGrid(table);
    const topLeft = grid.cells.find((cell) => cell.rowStart === rect.rowStart && cell.colStart === rect.colStart);
    const keptCell = topLeft ? table.rows[topLeft.rowIndex]?.cells[topLeft.cellIndex] : undefined;
    const merged = mergeTableSelection(table, tableSelection, newId);
    if (!merged || !keptCell) return;
    const next = cloneManuscript(current);
    next.body[tableIndex] = merged;
    applyDraft(next);
    const position = locateTableCell(merged, keptCell.id);
    if (position) {
      setTableSelection({ tableId: merged.id, anchor: position, focus: position });
      setActiveBlockId(keptCell.id);
    } else {
      setTableSelection(null);
    }
    setStatus('已合并单元格');
  };

  /** 拆分选区里唯一的合并单元格：恢复成它覆盖的每个网格单元格，原内容留在左上角。 */
  const splitSelectedTableCell = (): void => {
    const current = draftRef.current;
    if (!current || !tableSelection) return;
    const tableIndex = current.body.findIndex(
      (block) => block.type === 'table' && block.id === tableSelection.tableId
    );
    if (tableIndex < 0) return;
    const table = current.body[tableIndex] as EditingTable;
    const rect = tableSelectionRect(table, tableSelection);
    if (!rect || rect.cells.length !== 1) return;
    const target = rect.cells[0]!;
    const targetCell = table.rows[target.rowIndex]?.cells[target.cellIndex];
    const split = splitTableCellAt(table, target.rowIndex, target.cellIndex, newId);
    if (!split || !targetCell) return;
    const next = cloneManuscript(current);
    next.body[tableIndex] = split;
    applyDraft(next);
    const position = locateTableCell(split, targetCell.id);
    if (position) {
      setTableSelection({ tableId: split.id, anchor: position, focus: position });
      setActiveBlockId(targetCell.id);
    } else {
      setTableSelection(null);
    }
    setStatus('已拆分单元格');
  };

  const setActiveListStyle = (listStyle: NonNullable<Extract<ManuscriptBlock, { type: 'list' }>['listStyle']>): void => {
    const current = draftRef.current;
    if (!current) return;
    const active = activeListOf(current, activeBlockId);
    if (!active) return;
    const next = cloneManuscript(current);
    next.body[active.index] = {
      ...active.block,
      ordered: !['bullet', 'circle', 'square'].includes(listStyle),
      listStyle
    };
    applyDraft(next);
  };

  const insertNote = (): void => {
    const current = draftRef.current;
    if (!current) return;
    const next = cloneManuscript(current);
    const noteId = newId();
    next.notes[noteId] = {
      id: noteId,
      kind: 'note',
      blocks: [{ id: newId(), type: 'paragraph', content: [] }]
    };
    type NoteTarget = Extract<ManuscriptBlock, { type: 'paragraph' | 'heading' }>;
    let target = next.body.find(
      (block): block is NoteTarget =>
        block.id === activeBlockId && (block.type === 'paragraph' || block.type === 'heading')
    );
    if (!target) {
      target = next.body.find(
        (block): block is NoteTarget => block.type === 'paragraph' && block.content.length === 0
      );
    }
    if (!target) {
      const bibliographyIndex = next.body.findIndex((block) => block.type === 'bibliography');
      target = { id: newId(), type: 'paragraph', content: [] };
      next.body.splice(bibliographyIndex >= 0 ? bibliographyIndex : next.body.length, 0, target);
    }
    target.content = [...target.content, { type: 'noteRef', noteId }];
    applyDraft(next);
    setActiveBlockId(target.id);
  };

  const updateNoteText = (noteId: string, text: string): void => {
    const current = draftRef.current;
    const note = current?.notes[noteId];
    if (!current || !note) return;
    const next = cloneManuscript(current);
    const paragraphs = text
      .split(/\n\s*\n/)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => ({
        id: newId(),
        type: 'paragraph' as const,
        content: [{ type: 'text' as const, text: part }]
      }));
    next.notes[noteId] = {
      ...note,
      blocks: paragraphs.length > 0 ? paragraphs : [{ id: newId(), type: 'paragraph', content: [] }]
    };
    applyDraft(next);
  };

  const deleteNote = (noteId: string): void => {
    const current = draftRef.current;
    if (!current?.notes[noteId]) return;
    const next = cloneManuscript(current);
    delete next.notes[noteId];
    visitManuscriptInlines(next, (nodes) => {
      for (let index = nodes.length - 1; index >= 0; index -= 1) {
        const node = nodes[index];
        if (node?.type === 'noteRef' && node.noteId === noteId) nodes.splice(index, 1);
      }
    });
    applyDraft(next);
  };

  const runExport = async (): Promise<void> => {
    if (!draft || exporting) return;
    if (dirtyRef.current) {
      const saved = await flushSave();
      if (!saved) return;
    }
    const current = draftRef.current;
    if (!current) return;
    if (!hasCitationStyle) {
      setError('尚未选择可用的引用样式。请先在 Word 的「引用样式库」导入 .csl 文件，再回到这里选择样式。');
      return;
    }
    /*
     * 导出前的非阻断提示：手动设置与所选模板冲突时，按作者逐项选择提示
     * 「保留手动设置 → 模板会被部分覆盖」。这里只提醒，不改变导出流程，也不阻断。
     */
    const currentConflicts = buildFormatConflicts(collectManualFormats(current), templateFormatSummary);
    const keptManual = currentConflicts.filter(
      (conflict) => formatDecisions[conflict.item.key] !== 'template'
    );
    setExportNotice(
      currentConflicts.length === 0 || keptManual.length === 0
        ? null
        : `手动设置与模板有 ${keptManual.length} 项冲突：${keptManual
            .map((conflict) => `${conflict.item.label}（${conflict.item.values.join('、')}）`)
            .join('、')}。导出时优先保留这些手动设置，模板中的对应规定会被部分覆盖。`
    );
    setExporting(true);
    setError(null);
    setExportResult(null);
    try {
      const report = await api.preflightWriting(current.id, { manuscript: current });
      setPreflightReport(report);
      if (!report.ok) {
        setError('导出前检查有阻断项，请处理下方列出的问题。');
        return;
      }
      const result = await api.exportWriting(current.id, { manuscript: draftRef.current ?? current });
      setExportResult(result);
      setStatus('已导出 docx');
    } catch (caught) {
      setError(`导出失败：${caught instanceof Error ? caught.message : '未知错误'}`);
    } finally {
      setExporting(false);
    }
  };

  /** 把完整 Agent 回答里的 Markdown 标题作为字级标题插入当前稿纸。 */
  const insertAgentOutline = async (markdown: string): Promise<void> => {
    const current = draftRef.current;
    if (!current) return;
    const outline = markdown
      .split(/\r?\n/)
      .map((line) => /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line))
      .filter((match): match is RegExpExecArray => Boolean(match))
      .map((match) => ({
        level: Math.min(6, match[1]!.length) as 1 | 2 | 3 | 4 | 5 | 6,
        title: match[2]!.replace(/\*\*|__|`/g, '').trim()
      }))
      .filter((item) => item.title);
    if (outline.length === 0) {
      setError('这条回答里没有可插入的 Markdown 标题。');
      return;
    }
    const next = cloneManuscript(current);
    const headingBlocks: ManuscriptBlock[] = outline.map((item) => ({
      id: newId(),
      type: 'heading',
      level: item.level,
      content: [{ type: 'text', text: item.title }]
    }));
    const emptyParagraphIndex = next.body.findIndex((block) => block.type === 'paragraph' && block.content.length === 0);
    if (emptyParagraphIndex >= 0) {
      next.body.splice(emptyParagraphIndex, 1, ...headingBlocks);
    } else {
      const bibliographyIndex = next.body.findIndex((block) => block.type === 'bibliography');
      next.body.splice(bibliographyIndex >= 0 ? bibliographyIndex : next.body.length, 0, ...headingBlocks);
    }
    applyDraft(next);
    try {
      const response = await api.appendWritingAiEvent(next.id, {
        sessionId: 'workspace-agent',
        stage: 'outline',
        targets: { blockIds: headingBlocks.map((block) => block.id) },
        facts: {
          headingCount: headingBlocks.length,
          sourceModelIds: [],
          sourceModelLabels: [],
          insertMode: 'new'
        }
      });
      queryClient.setQueryData<WritingAiLedgerResponse>(['writing-ai-ledger', next.id], {
        ledger: response.ledger,
        statement: response.statement
      });
    } catch (caught) {
      setError(`提纲已插入，但 AI 使用记录写入失败：${caught instanceof Error ? caught.message : '未知错误'}`);
    }
  };

  const openStatementPreview = async (): Promise<void> => {
    if (!selectedIdRef.current) return;
    setStatementPreparing(true);
    setError(null);
    try {
      const preview = await api.previewWritingAiStatement(selectedIdRef.current);
      setStatementPreview(preview);
    } catch (caught) {
      setError(`生成声明失败：${caught instanceof Error ? caught.message : '未知错误'}`);
    } finally {
      setStatementPreparing(false);
    }
  };

  const saveStatementDocument = async (): Promise<void> => {
    if (!selectedIdRef.current || statementSaving) return;
    setStatementSaving(true);
    setError(null);
    try {
      const result = await api.exportWritingAiStatement(selectedIdRef.current);
      setStatementPreview(null);
      setStatementExportResult(result);
    } catch (caught) {
      setError(`生成 AI 使用声明失败：${caught instanceof Error ? caught.message : '未知错误'}`);
    } finally {
      setStatementSaving(false);
    }
  };

  const focusEditorBlock = (blockId: string | null): void => {
    if (!blockId) return;
    setEditorFocus({ blockId, token: Date.now() + Math.random() });
  };

  /** 关闭引文浮窗：把光标放回刚才的块末尾。 */
  const closeCitationPicker = (): void => {
    setPickerOpen(false);
    focusEditorBlock(activeBlockId);
  };

  const insertCitation = (items: CitationItem[]): void => {
    if (!draft || items.length === 0) return;
    if (!hasCitationStyle) {
      setError('尚未选择可用的引用样式。请先在 Word 的「引用样式库」导入 .csl 文件，再回到这里选择样式。');
      return;
    }
    const cluster: CitationCluster = { type: 'citationCluster', id: newId(), items };
    const inserted = insertCluster(draft, activeBlockId, cluster);
    applyDraft(inserted.manuscript);
    setActiveBlockId(inserted.blockId);
    setPickerOpen(false);
    focusEditorBlock(inserted.blockId);
  };

  /** 补完题录后还要继续插入的文献（保持用户选择顺序）。 */
  const pendingInsertRef = useRef<DocumentSummary[]>([]);

  /**
   * 题录齐备后的插入分流：
   * - 期刊/会议论文（题录已含页码）→ 直接插入；
   * - 著作 → 先填本次引用页码，再插入。
   */
  const insertReadyCitations = (ready: DocumentSummary[]): void => {
    const journals = ready.filter((document) => assessCitationReadiness(document).journal);
    const books = ready.filter((document) => !assessCitationReadiness(document).journal);
    if (journals.length > 0) {
      insertCitation(journals.map((document) => ({ documentId: document.id })));
    }
    if (books.length > 0) setPendingPageDocs(books);
  };

  /**
   * 选择文献后的分流（用户口径）：
   * 题录不全（缺作者/译者/年份/刊名或出版社/论文页码）→ 先完善题录，再插入；
   * 著作即使题录齐全，也要填写本次引用页码。写作与 Word 插件用同一份判定。
   */
  const handlePickedDocuments = (documentIds: string[]): void => {
    const picked = documentIds
      .map((id) => documents.find((document) => document.id === id))
      .filter((document): document is DocumentSummary => Boolean(document));
    setPickerOpen(false);
    if (picked.length === 0) return;
    const blocked = picked.filter((document) => !assessCitationReadiness(document).ready);
    const ready = picked.filter((document) => assessCitationReadiness(document).ready);
    pendingInsertRef.current = ready;
    if (blocked.length > 0) {
      setPendingMetaDocs(blocked);
      setPendingPageDocs([]);
      return;
    }
    insertReadyCitations(ready);
  };

  const completeMetaAndInsert = async (input: {
    year?: string;
    publication?: string;
    publisherPlace?: string;
    volume?: string;
    issue?: string;
    pageRange?: string;
    doi?: string;
    creators?: DocumentCreator[];
  }): Promise<void> => {
    const target = pendingMetaDocs[0];
    if (!target) return;
    try {
      const updated = await api.updateDocument(target.id, input);
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      pendingInsertRef.current = [...pendingInsertRef.current, updated];
      const rest = pendingMetaDocs.slice(1);
      setPendingMetaDocs(rest);
      if (rest.length === 0) {
        const all = pendingInsertRef.current;
        pendingInsertRef.current = [];
        insertReadyCitations(all);
      }
      setStatus(rest.length > 0 ? '题录已完善，继续补下一条' : '题录已完善，正在插入引文');
    } catch (caught) {
      setError(`完善题录失败：${caught instanceof Error ? caught.message : '未知错误'}`);
    }
  };

  const insertBookCitations = (configs: Record<string, BookCitationConfig>): void => {
    const items: CitationItem[] = pendingPageDocs.map((document) => {
      const config = configs[document.id];
      return {
        documentId: document.id,
        ...(config?.locator ? { locator: config.locator } : {}),
        ...(config?.part ? { part: config.part } : {})
      };
    });
    setPendingPageDocs([]);
    insertCitation(items);
  };

  const editingCluster = draft && editingClusterId ? findCluster(draft, editingClusterId) : null;

  const scopedStyleOptions = useMemo(() => {
    const list = [...styles];
    if (selectedStyleId && !list.some((style) => style.id === selectedStyleId)) {
      list.unshift({
        id: selectedStyleId,
        title: `缺失的引用样式（${selectedStyleId}）`,
        citationFormat: 'author-date',
        noteStyle: false,
        defaultLocale: 'zh-CN',
        source: 'missing',
        readonly: true,
        editable: false,
        edition: 'imported'
      });
    }
    return list;
  }, [styles, selectedStyleId]);

  const counts = useMemo(() => {
    const citations = render?.clusters.filter((cluster) => cluster.documentIds.length > 0).length ?? 0;
    const words = draft ? draft.body.reduce((total, block) => {
      if (block.type === 'paragraph' || block.type === 'heading') return total + inlinePlainText(block.content).replace(/\s/g, '').length;
      return total;
    }, 0) : 0;
    return { headings: headings.length, citations, words };
  }, [draft, headings.length, render]);
  const selectedTemplateId = draft?.settings.typeset.templateId ?? '';
  const templateMissing = Boolean(selectedTemplateId) && !templates.some((template) => template.id === selectedTemplateId);
  const formatTarget = draft ? formatTargetOf(draft, activeBlockId) : null;
  const formatValue = formatTarget
    ? formatTarget.block.type === 'heading'
      ? `heading${formatTarget.block.level}`
      : formatTarget.block.type === 'quote'
        ? 'quote'
        : 'paragraph'
    : '';
  const activeTableCell = draft ? activeTableCellOf(draft, activeBlockId) : null;
  const activeEditingTable =
    draft && activeTableCell && draft.body[activeTableCell.tableIndex]?.type === 'table'
      ? (draft.body[activeTableCell.tableIndex] as Extract<ManuscriptBlock, { type: 'table' }>)
      : null;
  // 当前表格选区（归一化成网格矩形后的单元格数 / 单个合并单元格）驱动「合并 / 拆分」按钮的可用状态。
  const selectedTableRect =
    tableSelection && activeEditingTable && tableSelection.tableId === activeEditingTable.id
      ? tableSelectionRect(activeEditingTable, tableSelection)
      : null;
  const canMergeSelectedCells = Boolean(
    selectedTableRect &&
      (selectedTableRect.rowEnd - selectedTableRect.rowStart > 1 ||
        selectedTableRect.colEnd - selectedTableRect.colStart > 1) &&
      selectedTableRect.cells.length >= 2
  );
  const singleSelectedGridCell =
    selectedTableRect && selectedTableRect.cells.length === 1 ? selectedTableRect.cells[0] ?? null : null;
  const canSplitSelectedCell = Boolean(
    singleSelectedGridCell &&
      (singleSelectedGridCell.colEnd - singleSelectedGridCell.colStart > 1 ||
        singleSelectedGridCell.rowEnd - singleSelectedGridCell.rowStart > 1)
  );
  const activeList = draft ? activeListOf(draft, activeBlockId) : null;
  const activeListStyle = activeList
    ? activeList.block.listStyle ?? (activeList.block.ordered ? 'decimal' : 'bullet')
    : '';
  const noteMarkers = useMemo(
    () => (draft ? collectNoteMarkers(draft) : { markers: new Map<string, string>(), ordered: [] }),
    [draft]
  );
  const renderedCitationTexts = useMemo(() => {
    const map = new Map<string, string>();
    for (const cluster of render?.clusters ?? []) map.set(cluster.id, cluster.text);
    return map;
  }, [render]);
  /** 引文在稿纸上是渲染文字；查找用同一份文本，才和用户看到的一致。 */
  const citationFindText = useCallback(
    (cluster: CitationCluster): string | undefined => renderedCitationTexts.get(cluster.id),
    [renderedCitationTexts]
  );
  const findOptions = useMemo<FindOptions>(
    () => ({ caseSensitive: findCaseSensitive, citationText: citationFindText }),
    [findCaseSensitive, citationFindText]
  );
  const findHits = useMemo(() => {
    if (!findOpen || !draft || findQuery.length === 0) return [] as FindHit[];
    return findInManuscript(draft, findQuery, findOptions);
  }, [draft, findOpen, findOptions, findQuery]);
  const safeFindIndex = findHits.length === 0 ? 0 : Math.min(findIndex, findHits.length - 1);
  const findCountLabel = useMemo(() => {
    if (!findOpen || findQuery.length === 0) return '';
    if (findHits.length === 0) return '无结果';
    return `第 ${safeFindIndex + 1} / 共 ${findHits.length} 个`;
  }, [findHits.length, findOpen, findQuery, safeFindIndex]);

  // 与 Word 一致：查询变化时先选中第一处命中，但不把焦点从查找框抢走。
  useEffect(() => {
    if (!findOpen || findHits.length === 0) return;
    const hit = findHits[0];
    if (hit) selectFindHitInPaper(hit, findCaseSensitive);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findOpen, findQuery, findCaseSensitive]);

  const openFindBar = useCallback((mode: 'find' | 'replace'): void => {
    setFindOpen(true);
    setFindMode(mode);
    setFindNotice('');
    window.setTimeout(() => {
      const input = findInputRef.current;
      input?.focus();
      input?.select();
    }, 0);
  }, []);

  const closeFindBar = useCallback((): void => {
    setFindOpen(false);
    setFindNotice('');
  }, []);

  const goToFindHit = (delta: -1 | 1): void => {
    if (findHits.length === 0) return;
    const next = ((safeFindIndex + delta) % findHits.length + findHits.length) % findHits.length;
    setFindIndex(next);
    setFindNotice('');
    const hit = findHits[next];
    if (hit) selectFindHitInPaper(hit, findCaseSensitive);
  };

  const replaceCurrentFindHit = (): void => {
    const current = draftRef.current;
    if (!current || findQuery.length === 0) return;
    if (findHits.length === 0) {
      setFindNotice('没有可替换的命中。');
      return;
    }
    const result = replaceInManuscript(current, findQuery, findReplacement, {
      ...findOptions,
      scope: 'one',
      hitIndex: safeFindIndex
    });
    if (result.replaced === 0) {
      setFindNotice(
        findHits[safeFindIndex]?.blocked === 'readonly'
          ? '这一处是引文自动生成的文本，不能替换。'
          : '这一处命中跨越只读节点，已跳过。'
      );
      return;
    }
    applyDraft(result.manuscript);
    const remaining = findInManuscript(result.manuscript, findQuery, findOptions);
    const nextIndex = remaining.length === 0 ? 0 : Math.min(safeFindIndex, remaining.length - 1);
    setFindIndex(nextIndex);
    setFindNotice(remaining.length === 0 ? '已替换 1 处，没有更多命中。' : '已替换 1 处');
    const nextHit = remaining[nextIndex];
    if (nextHit) window.setTimeout(() => selectFindHitInPaper(nextHit, findCaseSensitive), 0);
  };

  const replaceAllFindHits = (): void => {
    const current = draftRef.current;
    if (!current || findQuery.length === 0) return;
    const result = replaceInManuscript(current, findQuery, findReplacement, {
      ...findOptions,
      scope: 'all'
    });
    const skipped = result.skippedReadonly + result.skippedAtomic;
    if (result.replaced === 0) {
      setFindNotice(skipped > 0 ? `没有可替换的命中，跳过 ${skipped} 处。` : '没有可替换的命中。');
      return;
    }
    applyDraft(result.manuscript);
    setFindIndex(0);
    setFindNotice(
      `已替换 ${result.replaced} 处${skipped > 0 ? `，跳过 ${skipped} 处` : ''}${
        result.spannedNodes > 0 ? `（其中 ${result.spannedNodes} 处跨文本节点）` : ''
      }`
    );
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleFindShortcut = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== 'f' && key !== 'h') return;
      if (!draftRef.current) return;
      event.preventDefault();
      openFindBar(key === 'h' ? 'replace' : 'find');
    };
    return onHostKeyDown(handleFindShortcut);
  }, [openFindBar]);

  useEffect(() => {
    if (!findOpen) return;
    const handleEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setFindOpen(false);
      setFindNotice('');
    };
    return onHostKeyDown(handleEscape);
  }, [findOpen]);

  useEffect(() => {
    setFindOpen(false);
    setFindNotice('');
    setFindIndex(0);
  }, [selectedId]);

  /**
   * 模板与手动设置：模板详情只在面板打开时按需读取，避免未打开面板就请求。
   * 模板 manifest 能读到的字段有限（字体/字号/标题样式/页边距/纸张），
   * 行距、栏数等缺失项在面板里注明「模板未提供」，不猜数值。
   */
  const templateDetailQuery = useQuery<TypesetTemplateDetail>({
    queryKey: ['typeset-template-detail', selectedTemplateId],
    queryFn: () => api.getTypesetTemplate(selectedTemplateId),
    // 页面设置也要显示「模板页边距/纸张」提示，所以选中模板就加载；不再只在冲突面板打开时取。
    enabled: Boolean(selectedTemplateId),
    retry: false
  });
  const selectedTemplateName = selectedTemplateId
    ? templates.find((template) => template.id === selectedTemplateId)?.name ??
      (templateMissing ? `缺失的排版模板（${selectedTemplateId}）` : selectedTemplateId)
    : null;
  const templateFormatSummary = useMemo(
    () => summarizeTemplateFormats(templateDetailQuery.data ?? null, selectedTemplateName),
    [templateDetailQuery.data, selectedTemplateName]
  );
  const manualFormats = useMemo(() => collectManualFormats(draft), [draft]);
  const formatConflicts = useMemo(
    () => buildFormatConflicts(manualFormats, templateFormatSummary),
    [manualFormats, templateFormatSummary]
  );
  /** 模板抽到的页边距 / 纸张，只在页面设置里做占位提示（不覆盖用户显式设置）。 */
  const templateHints = useMemo(() => {
    const page = (templateDetailQuery.data?.sections?.[0] as { pageSetup?: Record<string, number> } | undefined)
      ?.pageSetup;
    if (!page) return null;
    const cm = (value: unknown): string =>
      typeof value === 'number' && Number.isFinite(value) ? `${(value / 567).toFixed(2)}cm` : '';
    const margins = [
      page.topMarginTw ? `上 ${cm(page.topMarginTw)}` : '',
      page.bottomMarginTw ? `下 ${cm(page.bottomMarginTw)}` : '',
      page.leftMarginTw ? `左 ${cm(page.leftMarginTw)}` : '',
      page.rightMarginTw ? `右 ${cm(page.rightMarginTw)}` : ''
    ]
      .filter(Boolean)
      .join(' / ');
    const paper =
      page.widthTw && page.heightTw ? `${cm(page.widthTw)} × ${cm(page.heightTw)}` : '';
    return { margins, paper };
  }, [templateDetailQuery.data]);

  // 切换稿件时恢复该稿的逐项选择，避免上一稿的「以模板为准」误用到新稿。
  useEffect(() => {
    setFormatDecisions(loadFormatDecisions(selectedId));
    setConflictOpen(false);
    setExportNotice(null);
  }, [selectedId]);

  /**
   * 「以模板为准」：清掉稿件里对应的手动块级样式。
   * 标题级别是结构属性（大纲层级），只把模板不支持的级别落到最近的支持级别，不删除标题。
   */
  const clearManualFormat = (item: ManualFormatItem): void => {
    const current = draftRef.current;
    if (!current) return;
    if (item.scope === 'quote') {
      setStatus('引用块样式以模板为准（引用块本身保留）');
      return;
    }
    const next = cloneManuscript(current);
    let changed = false;
    next.body = next.body.map((block) => {
      if (item.scope === 'table' && block.type === 'table' && block.tableStyle) {
        const cleaned = { ...block };
        delete cleaned.tableStyle;
        changed = true;
        return cleaned;
      }
      if (item.scope === 'list' && block.type === 'list' && block.listStyle) {
        const cleaned = { ...block };
        delete cleaned.listStyle;
        changed = true;
        return cleaned;
      }
      if (item.scope === 'heading' && block.type === 'heading') {
        const levels = templateFormatSummary.headingLevels;
        if (levels.length === 0 || levels.includes(block.level)) return block;
        const nearest = [...levels].sort(
          (left, right) => Math.abs(left - block.level) - Math.abs(right - block.level) || left - right
        )[0];
        if (nearest === undefined) return block;
        changed = true;
        return { ...block, level: nearest as 1 | 2 | 3 | 4 | 5 | 6 };
      }
      return block;
    });
    if (changed) {
      applyDraft(next);
      setStatus(`已按模板处理：清除${item.label}的手动设置`);
    } else {
      setStatus(`${item.label}：以模板样式为准（未改动稿件结构）`);
    }
  };

  const decideFormat = (item: ManualFormatItem, decision: FormatDecision): void => {
    setFormatDecisions((current) => {
      const next = { ...current, [item.key]: decision };
      persistFormatDecisions(selectedIdRef.current, next);
      return next;
    });
    if (decision === 'manual') {
      setStatus(`${item.label}：导出时优先保留手动设置（模板会被部分覆盖）`);
      return;
    }
    clearManualFormat(item);
  };

  const getAgentWritingContext = useCallback((): string | null => {
    const current = draftRef.current;
    if (!current) return null;
    const outline = current.body
      .filter((block): block is Extract<ManuscriptBlock, { type: 'heading' }> => block.type === 'heading')
      .slice(0, 30)
      .map((block) => `${'  '.repeat(Math.max(0, block.level - 1))}${inlinePlainText(block.content).trim() || '（空标题）'}`)
      .join('\n');
    return [
      `当前正在写作的稿件：《${current.meta.title}》（writingId: ${current.id}，应用内写作稿件，不是文献库条目）。`,
      `当前稿件的标题结构：\n${outline || '（尚无标题）'}`,
      '回答或建议应服务于这份稿件；不要声称已经直接修改稿件。'
    ].join('\n');
  }, []);

  const nativeStatusById = new Map<string, LandingStatus>();
  {
    const latestByWriting = new Map<string, { status: string; updated: string }>();
    for (const row of landingSubmissionsQuery.data?.submissions ?? []) {
      const writingId = row.writingId?.trim();
      if (!writingId) continue;
      const stamp = String(row.updated || row.submittedOn || '');
      const previous = latestByWriting.get(writingId);
      if (!previous || stamp.localeCompare(previous.updated) > 0) {
        latestByWriting.set(writingId, { status: row.status, updated: stamp });
      }
    }
    for (const [writingId, latest] of latestByWriting) {
      nativeStatusById.set(writingId, landingStatusFromSubmission(latest.status));
    }
  }
  const projectNameById = new Map(projectOptions.map((project) => [project.id, project.name]));
  const landingEntries: LandingEntry[] = [
    ...writings.map((item): LandingEntry => {
      const title = summaryTitle(item);
      const projectId = item.projectId ?? '';
      return {
        kind: 'native',
        id: item.id,
        title,
        updated: item.updated,
        projectId,
        folderPath: item.folderPath ?? '',
        status: nativeStatusById.get(item.id) ?? 'unsubmitted',
        searchText: `${title}\n${projectNameById.get(projectId) ?? ''}`.toLowerCase(),
        native: item
      };
    }),
    ...externalWritings.map((item): LandingEntry => {
      const projectId = item.projectId ?? '';
      return {
        kind: 'external',
        id: item.id,
        title: item.title,
        updated: item.updated,
        projectId,
        folderPath: item.folderPath ?? '',
        status: 'external',
        searchText: `${item.title}\n${item.filePath}\n${projectNameById.get(projectId) ?? ''}`.toLowerCase(),
        external: item
      };
    })
  ].sort((left, right) => right.updated.localeCompare(left.updated));
  const landingSearchTerm = landingSearch.trim().toLowerCase();
  const hasLandingFilters =
    landingSearchTerm !== '' || landingProjectFilter !== '' || landingStatusFilter !== '';
  const tabScopedLandingEntries = landingEntries.filter(
    (entry) =>
      (landingTab === 'overview' || entry.kind === landingTab) &&
      (landingSearchTerm === '' || entry.searchText.includes(landingSearchTerm)) &&
      (landingProjectFilter === '' ||
        (landingProjectFilter === '__unlinked__'
          ? entry.projectId === ''
          : entry.projectId === landingProjectFilter)) &&
      (landingStatusFilter === '' || entry.status === landingStatusFilter)
  );
  const filteredLandingEntries = tabScopedLandingEntries;
  const landingScopeCount =
    landingTab === 'overview'
      ? landingEntries.length
      : landingTab === 'native'
        ? writings.length
        : externalWritings.length;
  const clearLandingFilters = (): void => {
    setLandingSearch('');
    setLandingProjectFilter('');
    setLandingStatusFilter('');
  };
  const openLandingProjectDialog = (
    kind: 'native' | 'external',
    item: ManuscriptSummary | ExternalWritingRecord,
    title: string
  ): void => {
    setContextMenu(null);
    setLandingProjectError('');
    setLandingProjectDialog({
      kind,
      id: item.id,
      title,
      projectId: item.projectId ?? ''
    });
  };
  const saveLandingProject = async (): Promise<void> => {
    if (!landingProjectDialog || landingProjectBusy) return;
    setLandingProjectBusy(true);
    setLandingProjectError('');
    try {
      const projectId = landingProjectDialog.projectId || null;
      if (landingProjectDialog.kind === 'native') {
        if (typeof api.setWritingProject !== 'function') throw new Error('当前版本不支持关联项目');
        await api.setWritingProject(landingProjectDialog.id, projectId);
      } else {
        if (typeof api.setExternalWritingProject !== 'function') {
          throw new Error('当前版本不支持关联项目');
        }
        await api.setExternalWritingProject(landingProjectDialog.id, projectId);
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['writings'] }),
        queryClient.invalidateQueries({ queryKey: ['external-writings'] }),
        queryClient.invalidateQueries({ queryKey: ['projects'] }),
        queryClient.invalidateQueries({ queryKey: ['project-writings'] })
      ]);
      setLandingProjectDialog(null);
    } catch (caught) {
      setLandingProjectError(caught instanceof Error ? caught.message : '保存关联项目失败');
    } finally {
      setLandingProjectBusy(false);
    }
  };
  const duplicateLandingManuscript = async (item: ManuscriptSummary): Promise<void> => {
    setContextMenu(null);
    try {
      if (typeof api.duplicateWriting !== 'function') throw new Error('当前版本不支持另存副本');
      await api.duplicateWriting(item.id);
      await queryClient.invalidateQueries({ queryKey: ['writings'] });
    } catch (caught) {
      setError(`另存为副本失败：${caught instanceof Error ? caught.message : '未知错误'}`);
    }
  };
  const deleteLandingManuscript = async (item: ManuscriptSummary): Promise<void> => {
    setContextMenu(null);
    if (
      !appDialogs.confirm(
        `删除稿件《${summaryTitle(item)}》？稿件会移入写作稿件回收站（软删除），之后仍可由数据恢复找回。`
      )
    ) {
      return;
    }
    try {
      await api.deleteWriting(item.id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['writings'] }),
        queryClient.invalidateQueries({ queryKey: ['project-writings'] })
      ]);
    } catch (caught) {
      setError(`删除稿件失败：${caught instanceof Error ? caught.message : '未知错误'}`);
    }
  };
  const refreshWritingFolders = async (): Promise<void> => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['writing-folders'] }),
      queryClient.invalidateQueries({ queryKey: ['writings'] }),
      queryClient.invalidateQueries({ queryKey: ['external-writings'] })
    ]);
  };
  const askFolderName = (options: FolderPromptOptions): Promise<string | null> =>
    new Promise((resolve) => {
      setFolderPromptValue(options.initialValue ?? '');
      setFolderPromptError('');
      setFolderPrompt({ ...options, resolve });
    });
  const closeFolderPrompt = (value: string | null): void => {
    const current = folderPrompt;
    setFolderPrompt(null);
    setFolderPromptError('');
    current?.resolve(value);
  };
  const submitFolderPrompt = (): void => {
    if (!folderPrompt) return;
    const value = folderPromptValue.trim();
    if (!value && !folderPrompt.allowEmpty) {
      setFolderPromptError('文件夹名称不能为空。');
      return;
    }
    closeFolderPrompt(value);
  };
  const createWritingFolder = async (parentArg?: string): Promise<void> => {
    if (typeof api.createWritingFolder !== 'function') return;
    const selected = parentArg !== undefined ? parentArg : (writingFolder ?? '');
    const parentPath = selected && selected !== '' ? selected : '';
    const input = await askFolderName({
      title: parentPath ? '新建子文件夹' : '新建稿件文件夹',
      description: parentPath
        ? `将在「${parentPath}」下新建子文件夹。文件夹只影响稿件归类，不会移动或删除稿件。`
        : '文件夹只影响稿件归类，不会移动或删除稿件。新建后可在左侧文件夹树中继续新建子文件夹。',
      confirmLabel: '新建'
    });
    if (input === null) return;
    const name = input.replace(/^\/+|\/+$/g, '');
    if (!name) {
      setError('文件夹名称不能为空。');
      return;
    }
    const fullPath = parentPath ? `${parentPath}/${name}` : name;
    try {
      const folder = await api.createWritingFolder(fullPath);
      await refreshWritingFolders();
      setWritingFolder(folder.path);
      setStatus(`已新建稿件文件夹「${folder.path}」。`);
    } catch (caught) {
      setError(`新建文件夹失败：${caught instanceof Error ? caught.message : '未知错误'}`);
    }
  };
  const renameWritingFolder = async (pathArg?: string): Promise<void> => {
    const targetPath = pathArg !== undefined ? pathArg : writingFolder;
    if (!targetPath || typeof api.renameWritingFolder !== 'function') return;
    const parentPath = targetPath.includes('/')
      ? targetPath.slice(0, targetPath.lastIndexOf('/'))
      : '';
    const currentName = targetPath.split('/').pop() ?? targetPath;
    const input = await askFolderName({
      title: '重命名稿件文件夹',
      description: `当前文件夹：${targetPath}`,
      initialValue: currentName,
      confirmLabel: '保存'
    });
    if (input === null) return;
    const name = input.replace(/^\/+|\/+$/g, '');
    if (!name) {
      setError('文件夹名称不能为空。');
      return;
    }
    const nextPath = parentPath ? `${parentPath}/${name}` : name;
    try {
      await api.renameWritingFolder(targetPath, nextPath);
      await refreshWritingFolders();
      setWritingFolder(nextPath);
      setStatus('已重命名稿件文件夹。');
    } catch (caught) {
      setError(`重命名文件夹失败：${caught instanceof Error ? caught.message : '未知错误'}`);
    }
  };
  const deleteWritingFolder = async (pathArg?: string): Promise<void> => {
    const targetPath = pathArg !== undefined ? pathArg : writingFolder;
    if (!targetPath || typeof api.deleteWritingFolder !== 'function') return;
    if (!appDialogs.confirm(`删除稿件文件夹「${targetPath}」？里面的稿件会移到上一级或未分类，不会被删除。`)) return;
    try {
      await api.deleteWritingFolder(targetPath);
      await refreshWritingFolders();
      setWritingFolder((current) => {
        if (current === null) return null;
        if (current === targetPath) return targetPath.includes('/') ? targetPath.slice(0, targetPath.lastIndexOf('/')) : null;
        if (current.startsWith(targetPath + '/')) return targetPath.includes('/') ? targetPath.slice(0, targetPath.lastIndexOf('/')) : null;
        return current;
      });
      setStatus('已删除稿件文件夹，里面的稿件已移到未分类。');
    } catch (caught) {
      setError(`删除文件夹失败：${caught instanceof Error ? caught.message : '未知错误'}`);
    }
  };
  const assignLandingItemFolder = async (
    kind: 'native' | 'external',
    id: string,
    title: string,
    folderPath: string
  ): Promise<void> => {
    const next = folderPath.trim();
    try {
      if (kind === 'native') {
        if (typeof api.setWritingFolder !== 'function') throw new Error('当前版本不支持移动稿件文件夹');
        await api.setWritingFolder(id, next || null);
      } else {
        if (typeof api.setExternalWritingFolder !== 'function') throw new Error('当前版本不支持移动稿件文件夹');
        await api.setExternalWritingFolder(id, next || null);
      }
      await refreshWritingFolders();
      setStatus(next ? `已把「${title}」移到「${next}」。` : `已把「${title}」移到未分类。`);
    } catch (caught) {
      setError(`移动稿件文件夹失败：${caught instanceof Error ? caught.message : '未知错误'}`);
    }
  };
  const moveWritingFolder = async (from: string, to: string): Promise<void> => {
    if (!from || from === to || typeof api.renameWritingFolder !== 'function') return;
    try {
      await api.renameWritingFolder(from, to);
      await refreshWritingFolders();
      setWritingFolder((current) =>
        current && (current === from || current.startsWith(from + '/'))
          ? to + current.slice(from.length)
          : current
      );
      setStatus(`已把文件夹「${from}」移到「${to.split('/').slice(0, -1).join('/') || '根目录'}」。`);
    } catch (caught) {
      setError(`移动文件夹失败：${caught instanceof Error ? caught.message : '未知错误'}`);
    }
  };
  const moveLandingItemToFolder = async (
    kind: 'native' | 'external',
    id: string,
    title: string,
    current: string
  ): Promise<void> => {
    setContextMenu(null);
    const input = await askFolderName({
      title: '移到稿件文件夹',
      description: `把「${title}」移到哪个文件夹？留空表示未分类；也可以输入新文件夹名（用 / 分层）。`,
      initialValue: current,
      allowEmpty: true,
      confirmLabel: '移动',
      placeholder: '留空 = 未分类'
    });
    if (input === null) return;
    await assignLandingItemFolder(kind, id, title, input);
  };
  const startLandingDrag = (
    event: ReactDragEvent<HTMLElement>,
    kind: 'native' | 'external',
    id: string,
    title: string,
    fromFolder: string
  ): void => {
    event.stopPropagation();
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', `${kind}:${id}`);
    setLandingDrag({ kind, id, title, fromFolder });
    setLandingDropFolder(null);
    setContextMenu(null);
  };
  const endLandingDrag = (): void => {
    setLandingDrag(null);
    setLandingDropFolder(null);
  };
  const dropLandingOnFolder = (event: ReactDragEvent<HTMLElement>, folderPath: string): void => {
    event.preventDefault();
    event.stopPropagation();
    const drag = landingDrag;
    setLandingDrag(null);
    setLandingDropFolder(null);
    if (!drag || drag.fromFolder === folderPath) return;
    void assignLandingItemFolder(drag.kind, drag.id, drag.title, folderPath);
  };
  const renderNativeLandingCard = (item: ManuscriptSummary, showKind: boolean) => {
    const status = nativeStatusById.get(item.id) ?? 'unsubmitted';
    return (
      <button
        key={item.id}
        type="button"
        className={'kr-writing__landing-card' + (landingDrag?.kind === 'native' && landingDrag.id === item.id ? ' is-dragging' : '')}
        aria-label={`打开稿件：${summaryTitle(item)}`}
        draggable
        onDragStart={(event) =>
          startLandingDrag(event, 'native', item.id, summaryTitle(item), item.folderPath ?? '')
        }
        onDragEnd={endLandingDrag}
        onClick={() => void choose(item.id)}
        onContextMenu={(event) => {
          event.preventDefault();
          setContextMenu({ x: event.clientX, y: event.clientY, kind: 'native', item });
        }}
      >
        <span className="kr-writing__landing-card-head">
          <strong>{summaryTitle(item)}</strong>
          <span className="kr-writing__kind-badges">
            {showKind ? (
              <span className="kr-writing__kind-badge kr-writing__kind-badge--native">原生写作</span>
            ) : null}
            <span
              className={`kr-writing__kind-badge kr-writing__kind-badge--status kr-writing__kind-badge--${status}`}
            >
              {LANDING_STATUS_LABELS[status]}
            </span>
          </span>
        </span>
        <span className="kr-muted">
          {formatTime(item.updated)} · 版本 {item.revision > 0 ? item.revision : '旧稿'}
        </span>
      </button>
    );
  };
  const renderExternalLandingCard = (item: ExternalWritingRecord, showKind: boolean) => (
    <div
      key={item.id}
      className={'kr-writing__external-item' + (landingDrag?.kind === 'external' && landingDrag.id === item.id ? ' is-dragging' : '')}
      draggable
      onDragStart={(event) =>
        startLandingDrag(event, 'external', item.id, item.title, item.folderPath ?? '')
      }
      onDragEnd={endLandingDrag}
      onContextMenu={(event) => {
        event.preventDefault();
        setContextMenu({ x: event.clientX, y: event.clientY, kind: 'external', item });
      }}
    >
      <button
        type="button"
        className="kr-writing__landing-card kr-writing__landing-card--external"
        draggable
        aria-label={`打开 Word 文档：${item.title}`}
        title={item.filePath}
        onClick={() => void openExternalWriting(item)}
      >
        <span className="kr-writing__landing-card-head">
          <strong>{item.title}</strong>
          {showKind ? (
            <span className="kr-writing__kind-badge kr-writing__kind-badge--external">外部写作</span>
          ) : null}
        </span>
        <span className="kr-muted">{item.filePath}</span>
      </button>
      <button
        type="button"
        className="kr-ghost kr-writing__external-unlink"
        disabled={externalBusy}
        title="从列表移除这个链接；不会删除本地 Word 文件"
        onClick={() => void unlinkExternalWriting(item.id)}
      >
        取消链接
      </button>
    </div>
  );

  return (
    <div className={`kr-writing kr-writing--v2${assistantOpen && selectedId ? ' has-assistant' : ''}`} aria-label="写作">
            <div className="kr-writing__main">
        {!selectedId ? (
          <section className="kr-writing__panel kr-writing__landing kr-panel" aria-label="稿件列表">
            <div className="kr-writing__landing-head">
              <div>
                <h2>稿件</h2>
                <p className="kr-muted">原生写作在稿纸中编辑；外部写作链接本地 Word 文档，双击直接打开。单击选中，右键更多操作，拖动到文件夹归类。</p>
              </div>
              <div className="kr-writing__landing-actions">
                <button type="button" className="kr-primary" onClick={() => void createWriting()}>
                  新建稿件
                </button>
                {canManageExternal ? (
                  <>
                    <button
                      type="button"
                      className="kr-ghost"
                      disabled={externalBusy}
                      title="选择本地 .doc/.docx 文件并出现在外部写作列表；只保存路径，不复制、不上传"
                      onClick={() => void linkExternalWord()}
                    >
                      链接 Word 文档
                    </button>
                    <button
                      type="button"
                      className="kr-ghost"
                      disabled={externalBusy}
                      title="在本机新建空白 .docx（开放标准 OOXML）并自动链接；点击后由系统默认 Word 打开"
                      onClick={() => void createExternalWord()}
                    >
                      新建 Word 稿件
                    </button>
                  </>
                ) : null}
              </div>
            </div>
            {writingsQuery.isLoading ? <p className="kr-muted">读取中…</p> : null}
            {writingsQuery.isError ? (
              <p className="kr-page-error" role="alert">读取失败：{writingsQuery.error.message}</p>
            ) : null}
            {error ? <p className="kr-page-error" role="alert">{error}</p> : null}
            {!writingsQuery.isLoading &&
            !writingsQuery.isError &&
            writings.length === 0 &&
            externalWritings.length === 0 ? (
              <div className="kr-writing__landing-empty">
                <p className="kr-muted">还没有稿件。新建后在稿纸里写作，或用「插入引文」从文献库引用并自动生成参考文献表。</p>
                <button type="button" className="kr-primary" onClick={() => void createWriting()}>新建稿件</button>
              </div>
            ) : null}
            <div
              className="kr-writing__landing-tabs"
              role="tablist"
              aria-label="稿件分类"
            >
              {(
                [
                  { key: 'overview' as const, label: '总览', count: writings.length + externalWritings.length },
                  { key: 'native' as const, label: '原生写作', count: writings.length },
                  { key: 'external' as const, label: '外部写作', count: externalWritings.length }
                ]
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={landingTab === tab.key}
                  className={`kr-writing__landing-tab${landingTab === tab.key ? ' is-active' : ''}`}
                  onClick={() => setLandingTab(tab.key)}
                >
                  {tab.label}
                  <span className="kr-writing__landing-tab-count">{tab.count}</span>
                </button>
              ))}
            </div>
            <div className="kr-writing__landing-filters" role="search" aria-label="搜索与筛选稿件">
              <input
                type="search"
                className="kr-writing__landing-search"
                aria-label="搜索稿件"
                placeholder="搜索稿件标题、Word 路径或项目…"
                value={landingSearch}
                onChange={(event) => setLandingSearch(event.target.value)}
              />
              <select
                className="kr-writing__landing-filter"
                aria-label="按项目筛选"
                value={landingProjectFilter}
                onChange={(event) => setLandingProjectFilter(event.target.value)}
              >
                <option value="">全部项目</option>
                <option value="__unlinked__">未关联项目</option>
                {projectOptions.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
              <select
                className="kr-writing__landing-filter"
                aria-label="按状态筛选"
                value={landingStatusFilter}
                onChange={(event) =>
                  setLandingStatusFilter(event.target.value as '' | LandingStatus)
                }
              >
                <option value="">全部状态</option>
                {LANDING_STATUS_ORDER.map((status) => (
                  <option key={status} value={status}>
                    {LANDING_STATUS_LABELS[status]}
                  </option>
                ))}
              </select>
              {hasLandingFilters ? (
                <button
                  type="button"
                  className="kr-ghost kr-writing__landing-clear"
                  onClick={clearLandingFilters}
                >
                  清除筛选
                </button>
              ) : null}
              <span className="kr-muted kr-writing__landing-count">
                显示 {filteredLandingEntries.length} / {landingScopeCount} 篇
              </span>
            </div>
            <ShelfPane
              folders={writingFolders}
              currentFolder={writingFolder ?? ''}
              rootLabel="全部稿件"
              headerExtra={
                <span className="kr-shelf-legend" aria-label="稿件图标颜色图例">
                  <span className="kr-shelf-legend__item">
                    <i className="kr-shelf-legend__swatch kr-shelf-legend__swatch--native" aria-hidden="true" />
                    原生稿件
                  </span>
                  <span className="kr-shelf-legend__item">
                    <i className="kr-shelf-legend__swatch kr-shelf-legend__swatch--external" aria-hidden="true" />
                    外部稿件
                  </span>
                </span>
              }
              entries={filteredLandingEntries.map((entry) => ({
                key: `${entry.kind}:${entry.id}`,
                kind: entry.kind === 'native' ? 'writing' : 'external',
                id: entry.id,
                title: entry.title,
                meta:
                  entry.kind === 'native'
                    ? `${LANDING_STATUS_LABELS[entry.status as LandingStatus] ?? ''} · ${formatTime(entry.updated)}`
                    : entry.external.filePath,
                folderPath: entry.folderPath ?? '',
                tooltip:
                  entry.kind === 'native'
                    ? `原生稿件：${entry.title}`
                    : `外部稿件：${entry.title}`
              }))}
              emptyText={
                hasLandingFilters
                  ? '没有符合当前搜索或筛选条件的稿件。'
                  : landingTab === 'native'
                    ? '还没有原生写作稿件。点击「新建稿件」在应用内写作。'
                    : landingTab === 'external'
                      ? canManageExternal
                        ? '还没有外部 Word 稿件。点击「链接 Word 文档」选择已有文档，或「新建 Word 稿件」。'
                        : '当前运行环境不支持选择或打开本地 Word 文件。'
                      : '还没有稿件。'
              }
              onNavigate={(path) => setWritingFolder(path || null)}
              onOpenEntry={(entry) => {
                const original = landingEntries.find((item) => item.id === entry.id);
                if (!original) return;
                if (original.kind === 'native') void choose(original.id);
                else void openExternalWriting(original.external);
              }}
              onMoveEntry={(entry, destination) => {
                const original = landingEntries.find((item) => item.id === entry.id);
                if (!original) return;
                void assignLandingItemFolder(
                  original.kind,
                  entry.id,
                  entry.title,
                  destination
                );
              }}
              onMoveFolder={(from, to) => void moveWritingFolder(from, to)}
              onCreateFolder={(parent) => void createWritingFolder(parent)}
              onRenameFolder={(path) => void renameWritingFolder(path)}
              onDeleteFolder={(path) => void deleteWritingFolder(path)}
              contextMenuLabel="稿件操作"
              getEntryActions={(entry) => {
                const original = landingEntries.find((item) => item.id === entry.id);
                if (!original) return [];
                if (original.kind === 'native') {
                  return [
                    {
                      label: '打开稿件',
                      onSelect: () => void choose(original.id)
                    },
                    {
                      label: '另存为副本',
                      onSelect: () => void duplicateLandingManuscript(original.native)
                    },
                    {
                      label: '关联项目…',
                      onSelect: () =>
                        openLandingProjectDialog('native', original.native, summaryTitle(original.native))
                    },
                    {
                      label: '删除稿件',
                      danger: true,
                      onSelect: () => void deleteLandingManuscript(original.native)
                    }
                  ];
                }
                const actions: Array<{ label: string; danger?: boolean; onSelect(): void }> = [
                  {
                    label: '打开 Word 文档',
                    onSelect: () => void openExternalWriting(original.external)
                  },
                  {
                    label: '关联项目…',
                    onSelect: () =>
                      openLandingProjectDialog('external', original.external, original.external.title)
                  }
                ];
                if (adapter?.revealFile) {
                  actions.push({
                    label: '在文件夹中显示',
                    onSelect: () => {
                      void Promise.resolve(adapter.revealFile?.(original.external.filePath)).then(
                        (result) => {
                          if (result && !result.ok) {
                            setError(result.message ?? '无法在文件夹中显示该 Word 文档');
                          }
                        }
                      );
                    }
                  });
                }
                actions.push({
                  label: '取消链接',
                  danger: true,
                  onSelect: () => void unlinkExternalWriting(original.external.id)
                });
                return actions;
              }}
            />
          </section>
        ) : !draft ? (
          <section className="kr-writing__panel kr-panel">
            {detailQuery.isLoading ? <p className="kr-muted">读取中…</p> : null}
            {detailQuery.isError ? (
              <p className="kr-page-error" role="alert">读取失败：{detailQuery.error.message}</p>
            ) : null}
          </section>
        ) : (
          <section className="kr-writing__panel kr-writing__editor-panel kr-panel" aria-label="稿纸编辑">
            <div className="kr-writing__toolbar">
              <button type="button" className="kr-ghost" onClick={() => void choose(null)}>
                ← 稿件列表
              </button>
              <button type="button" className="kr-ghost" onClick={() => void createWriting()}>
                新建稿件
              </button>
              <button
                type="button"
                className="kr-ghost"
                disabled={exporting || saving || !hasCitationStyle}
                title={
                  hasCitationStyle
                    ? '按所选引用样式与排版模板导出 Word 文档；先检查引文与暂不支持的块'
                    : '请先导入并选择引用样式'
                }
                onClick={() => void runExport()}
              >
                {exporting ? '导出中…' : '导出 DOCX'}
              </button>
              <button
                type="button"
                className="kr-ghost"
                disabled={saving || duplicating}
                title="把当前稿件另存为一篇新稿件（副本）。正文、批注、引用与 AI 使用账本一并复制；原稿及其 AI 记录保持不变"
                onClick={() => void duplicateCurrent()}
              >
                {duplicating ? '复制中…' : '另存为副本'}
              </button>
              {selectedId ? (
                <button
                  type="button"
                  className="kr-ghost"
                  title={
                    linkedSubmissions.length > 0
                      ? linkedSubmissions
                          .map((row) => `${row.journalName} · ${STATUS_LABELS[row.status]} · ${row.submittedOn}`)
                          .join('\n')
                      : '把这篇稿件投到期刊；会打开投稿台并预填本稿件'
                  }
                  onClick={() =>
                    onOpenSubmissions?.({ writingId: selectedId, writingTitle: draft.meta.title })
                  }
                >
                  {(() => {
                    const rows = linkedSubmissions;
                    if (rows.length === 0) return '投稿';
                    const primary =
                      rows.find((row) => !['accepted', 'rejected', 'withdrawn', 'published'].includes(row.status)) ??
                      ([...rows].sort((left, right) => right.updated.localeCompare(left.updated))[0] ?? rows[0]!);
                    return `投稿 · ${primary.journalName} · ${STATUS_LABELS[primary.status]}${
                      rows.length > 1 ? ` (+${rows.length - 1})` : ''
                    }`;
                  })()}
                </button>
              ) : null}
              {linkedSeries.length > 0 ? (
                <label className="kr-muted" title="保存时如果修改了稿件标题，同时更新投稿台的稿件系列名">
                  <input
                    type="checkbox"
                    checked={syncSeriesTitle}
                    onChange={(event) => setSyncSeriesTitle(event.target.checked)}
                  />{' '}
                  同步投稿系列名
                </label>
              ) : null}
              <label className="kr-muted">
                项目{' '}
                <select
                  value={writings.find((item) => item.id === selectedId)?.projectId ?? ''}
                  onChange={(event) => {
                    const projectId = event.target.value;
                    if (typeof api.setWritingProject !== 'function') return;
                    void api
                      .setWritingProject(selectedId, projectId || null)
                      .then(() => {
                        void queryClient.invalidateQueries({ queryKey: ['writings'] });
                        void queryClient.invalidateQueries({ queryKey: ['projects'] });
                        void queryClient.invalidateQueries({ queryKey: ['project-writings'] });
                      })
                      .catch((caught: unknown) =>
                        setError(caught instanceof Error ? caught.message : '设置项目失败')
                      );
                  }}
                >
                  <option value="">未关联项目</option>
                  {projectOptions.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="kr-primary"
                disabled={!dirty || saving}
                onClick={() => void flushSave()}
              >
                {saving ? '保存中…' : dirty ? '保存' : '已保存'}
              </button>
              {confirmDelete ? (
                <>
                  <button type="button" className="kr-danger" onClick={() => void removeSelected()}>确认删除</button>
                  <button type="button" className="kr-ghost" onClick={() => setConfirmDelete(false)}>取消</button>
                </>
              ) : (
                <button type="button" className="kr-ghost" onClick={() => setConfirmDelete(true)}>删除</button>
              )}
            </div>
            {/*
              Word 式功能区：页签条 + 分页签内容（只重组已有控件，不新增未实现的功能）。
              保存 / 导出 DOCX 留在页签外的固定操作区，与 Word 的快速访问工具栏对应。
            */}
            <div className="kr-writing__ribbon-sticky" ref={ribbonStickyRef}>
            <WritingRibbon
              activeTabId={ribbonTab}
              onTabChange={setRibbonTab}
              collapsed={ribbonCollapsed}
              onToggleCollapsed={toggleRibbonCollapsed}
              tabs={[
                {
                  id: 'home',
                  label: '开始',
                  panel: (
                    <div className="kr-writing__ribbon-groups">
                      {/* v0.1.53：撤销 / 重做（整篇稿件快照，覆盖文字、表格、图片、分节与版面设置）。 */}
                      <div className="kr-writing__ribbon-group" role="group" aria-label="撤销重做">
                        <div className="kr-writing__ribbon-row">
                          <button
                            type="button"
                            className="kr-writing__format-btn"
                            aria-label="撤销"
                            title="撤销（Ctrl+Z）"
                            disabled={!canUndo}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={undo}
                          >
                            ↶ 撤销
                          </button>
                          <button
                            type="button"
                            className="kr-writing__format-btn"
                            aria-label="重做"
                            title="重做（Ctrl+Shift+Z / Ctrl+Y）"
                            disabled={!canRedo}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={redo}
                          >
                            ↷ 重做
                          </button>
                        </div>
                        <span className="kr-writing__ribbon-group-label">历史</span>
                      </div>
                      <div className="kr-writing__ribbon-group" role="group" aria-label="段落格式">
                        <div className="kr-writing__ribbon-row">
                          <select
                            className="kr-writing__style-select"
                            aria-label="段落样式"
                            value={formatValue}
                            disabled={!formatTarget}
                            onChange={(event) => applyBlockFormat(event.target.value)}
                          >
                            <option value="" disabled>段落类型…</option>
                            <option value="paragraph">正文</option>
                            <option value="heading1">标题 1</option>
                            <option value="heading2">标题 2</option>
                            <option value="heading3">标题 3</option>
                            <option value="heading4">标题 4</option>
                            <option value="heading5">标题 5</option>
                            <option value="heading6">标题 6</option>
                            <option value="quote">引用块（可改回正文）</option>
                          </select>
                          {[1, 2, 3].map((level) => (
                            <button
                              key={level}
                              type="button"
                              className="kr-writing__format-btn"
                              title={`设为标题 ${level}`}
                              aria-label={`设为标题 ${level}`}
                              onMouseDown={(event) => event.preventDefault()}
                              disabled={!formatTarget}
                              onClick={() => applyBlockFormat(`heading${level}`)}
                            >
                              H{level}
                            </button>
                          ))}
                        </div>
                        <span className="kr-writing__ribbon-group-label">段落</span>
                      </div>
                      <div className="kr-writing__ribbon-group" role="group" aria-label="文字格式">
                        <div className="kr-writing__ribbon-row">
                          <button
                            type="button"
                            className="kr-writing__format-btn is-bold"
                            title="加粗选中文字"
                            aria-label="加粗"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => applyInlineFormat('bold')}
                          >
                            B
                          </button>
                          <button
                            type="button"
                            className="kr-writing__format-btn is-italic"
                            title="斜体选中文字"
                            aria-label="斜体"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => applyInlineFormat('italic')}
                          >
                            I
                          </button>
                          <button
                            type="button"
                            className="kr-writing__format-btn is-underline"
                            title="下划线选中文字"
                            aria-label="下划线"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => applyInlineFormat('underline')}
                          >
                            U
                          </button>
                          <button
                            type="button"
                            className="kr-writing__format-btn is-strike"
                            title="删除线"
                            aria-label="删除线"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => applyInlineFormat('strikeThrough')}
                          >
                            S
                          </button>
                          <button
                            type="button"
                            className="kr-writing__format-btn"
                            title="上标（如 X²）"
                            aria-label="上标"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => applyInlineFormat('superscript')}
                          >
                            X²
                          </button>
                          <button
                            type="button"
                            className="kr-writing__format-btn"
                            title="下标（如 X₂）"
                            aria-label="下标"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => applyInlineFormat('subscript')}
                          >
                            X₂
                          </button>
                          <button
                            type="button"
                            className="kr-writing__format-btn is-clear"
                            title="清除选中文字的加粗 / 斜体 / 上下标等格式"
                            aria-label="清除文字格式"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => applyInlineFormat('removeFormat')}
                          >
                            清格式
                          </button>
                        </div>
                        <span className="kr-writing__ribbon-group-label">文字</span>
                      </div>
                      <div className="kr-writing__ribbon-group" role="group" aria-label="列表">
                        <div className="kr-writing__ribbon-row">
                          <button
                            type="button"
                            className="kr-writing__format-btn"
                            title="设为无序列表"
                            aria-label="无序列表"
                            onMouseDown={(event) => event.preventDefault()}
                            disabled={!formatTarget}
                            onClick={() => applyBlockFormat('ul')}
                          >
                            • 列表
                          </button>
                          <button
                            type="button"
                            className="kr-writing__format-btn"
                            title="设为有序列表"
                            aria-label="有序列表"
                            onMouseDown={(event) => event.preventDefault()}
                            disabled={!formatTarget}
                            onClick={() => applyBlockFormat('ol')}
                          >
                            1. 列表
                          </button>
                          {activeList ? (
                            <select
                              className="kr-writing__style-select"
                              aria-label="列表样式"
                              value={activeListStyle}
                              onChange={(event) =>
                                setActiveListStyle(event.target.value as NonNullable<Extract<ManuscriptBlock, { type: 'list' }>['listStyle']>)
                              }
                            >
                              <option value="bullet">• 实心圆点</option>
                              <option value="circle">◦ 空心圆点</option>
                              <option value="square">▪ 方块</option>
                              <option value="decimal">1. 数字</option>
                              <option value="lower-alpha">a. 小写字母</option>
                              <option value="upper-alpha">A. 大写字母</option>
                              <option value="lower-roman">i. 小写罗马</option>
                              <option value="upper-roman">I. 大写罗马</option>
                            </select>
                          ) : null}
                        </div>
                        <span className="kr-writing__ribbon-group-label">列表</span>
                      </div>
                      <div className="kr-writing__ribbon-group" role="group" aria-label="查找">
                        <div className="kr-writing__ribbon-row">
                          <button
                            type="button"
                            className="kr-writing__format-btn"
                            title="查找与替换（Ctrl+F 查找，Ctrl+H 替换）"
                            aria-label="查找替换"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => openFindBar('find')}
                          >
                            查找替换
                          </button>
                        </div>
                        <span className="kr-writing__ribbon-group-label">查找</span>
                      </div>
                      <span className="kr-writing__format-hint">
                        {formatTarget ? '选中文字后用 B / I / U 等调整格式' : '把光标放进正文段落或标题后设置段落样式'}
                      </span>
                    </div>
                  )
                },
                {
                  id: 'insert',
                  label: '插入',
                  panel: (
                    <div className="kr-writing__ribbon-groups">
                      {/* v0.1.52：引用并入插入页签（原「引用」页签只有这三项，和插入同类）。 */}
                      <div className="kr-writing__ribbon-group" role="group" aria-label="引用与参考文献">
                        <div className="kr-writing__ribbon-row">
                          <button
                            type="button"
                            className="kr-writing__format-btn"
                            title={
                              hasCitationStyle
                                ? '从文献库插入引文（在正文里输入 @ 也可以）'
                                : '请先导入并选择引用样式'
                            }
                            aria-label="插入引文"
                            disabled={!draft || documents.length === 0 || !hasCitationStyle}
                            onClick={() => setPickerOpen(true)}
                          >
                            <WritingIcon name="citation" />
                            插入引文
                          </button>
                          <label className="kr-writing__ribbon-field">
                            <span>引用样式</span>
                            <select
                              className="kr-writing__style"
                              value={selectedStyleId}
                              aria-label="引用样式"
                              disabled={styles.length === 0}
                              onChange={(event) => updateStyle(event.target.value)}
                            >
                              <option value="">
                                {styles.length === 0 ? '尚未导入引用样式' : '请选择引用样式'}
                              </option>
                              {scopedStyleOptions.map((style) => (
                                <option
                                  key={style.id}
                                  value={style.id}
                                  disabled={style.noteStyle && style.id !== selectedStyleId}
                                >
                                  {styleLabel(style, style.id)}
                                </option>
                              ))}
                            </select>
                          </label>
                          <button
                            type="button"
                            className="kr-ghost"
                            aria-label="更新参考文献表"
                            title="按最新题录和当前引用样式重新渲染正文引文与参考文献表"
                            disabled={!hasCitationStyle}
                            onClick={() => {
                              setStatus('正在更新参考文献表…');
                              void renderQuery.refetch().then(() => setStatus('参考文献表已按最新题录更新'));
                            }}
                          >
                            <WritingIcon name="references" />
                            更新参考文献表
                          </button>
                        </div>
                        <span className="kr-writing__ribbon-group-label">引文与参考文献</span>
                        {!hasCitationStyle ? (
                          <span className="kr-muted" role="status">
                            尚未选择可用的引用样式；请先在 Word 的「引用样式库」导入 .csl 文件。
                          </span>
                        ) : null}
                        <CiteprocInlineCredit className="kr-citation-credit--ribbon" />
                      </div>
                      <div className="kr-writing__ribbon-group" role="group" aria-label="插入对象">
                        <div className="kr-writing__ribbon-row">
                          <button
                            type="button"
                            className="kr-writing__format-btn"
                            title="在当前段落后插入一个 3×3 表格"
                            aria-label="插入表格"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={insertTableBlock}
                          >
                            <WritingIcon name="table" />
                            表格
                          </button>
                          <button
                            type="button"
                            className="kr-writing__format-btn"
                            title="选择本地图片插入为图片块；原图存进资料目录，稿纸显示原图，导出只用原图"
                            aria-label="插入图片"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => imageInputRef.current?.click()}
                          >
                            <WritingIcon name="image" />
                            图片
                          </button>
                          <button
                            type="button"
                            className="kr-writing__format-btn"
                            title="在当前段落后插入注释；排在页下还是文末由排版模板决定"
                            aria-label="插入注释"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => insertNote()}
                          >
                            <WritingIcon name="note" />
                            注释
                          </button>
                          <button
                            type="button"
                            className="kr-writing__format-btn"
                            title="在当前段落后插入分页符"
                            aria-label="插入分页符"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={insertPageBreak}
                          >
                            <WritingIcon name="pageBreak" />
                            分页
                          </button>
                          <button
                            type="button"
                            className="kr-writing__format-btn"
                            title="在选中段落之前插入分节符（下一页）；之后可在「排版 → 页面设置 → 分节」里逐节设置页码与页眉"
                            aria-label="插入分节符"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => addSectionBreakAtActiveBlock()}
                          >
                            <WritingIcon name="sectionBreak" />
                            分节符
                          </button>
                        </div>
                        <span className="kr-writing__ribbon-group-label">插入对象</span>
                      </div>
                      <div className="kr-writing__ribbon-group" role="group" aria-label="目录">
                        <div className="kr-writing__ribbon-row">
                          <button
                            type="button"
                            className={`kr-writing__format-btn${draft.settings.layout?.toc?.enabled ? ' is-active' : ''}`}
                            aria-label="插入目录域"
                            aria-pressed={draft.settings.layout?.toc?.enabled === true}
                            title="在正文最前面插入目录域；导出后在 Word 里「更新域」生成目录"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() =>
                              applyDraft({
                                ...draft,
                                settings: {
                                  ...draft.settings,
                                  layout: {
                                    ...(draft.settings.layout ?? {}),
                                    toc: {
                                      ...(draft.settings.layout?.toc ?? {}),
                                      enabled: draft.settings.layout?.toc?.enabled !== true
                                    }
                                  }
                                }
                              })
                            }
                          >
                            <WritingIcon name="toc" />
                            {draft.settings.layout?.toc?.enabled ? '移除目录' : '目录'}
                          </button>
                          <button
                            type="button"
                            className="kr-writing__format-btn"
                            aria-label="页面设置"
                            title="页面设置：页边距 / 纸张 / 版式 / 页眉页脚 / 分节"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => setPageSetupOpen(true)}
                          >
                            <WritingIcon name="pageSetup" />
                            页面设置
                          </button>
                          <button
                            type="button"
                            className="kr-ghost"
                            aria-label="参考文献分组"
                            title="参考文献按语种/类型/自定义分组，可调分组标题格式"
                            onClick={() => setBibOpen(true)}
                          >
                            <WritingIcon name="references" />
                            参考文献分组
                          </button>
                        </div>
                        <span className="kr-writing__ribbon-group-label">目录与页面</span>
                      </div>
                      <span className="kr-writing__format-hint">
                        注释排在页下还是文末由排版模板决定；图片原图存进资料目录，稿纸显示原图、导出用原图。
                      </span>
                    </div>
                  )
                },
                {
                  id: 'layout',
                  label: '排版',
                  panel: (
                    <div className="kr-writing__ribbon-groups">
                      <div className="kr-writing__ribbon-group" role="group" aria-label="模板与排版">
                        <div className="kr-writing__ribbon-row">
                          <label className="kr-writing__ribbon-field">
                            <span>排版模板</span>
                            <select
                              className="kr-writing__style"
                              value={selectedTemplateId}
                              aria-label="排版模板"
                              onChange={(event) => updateTemplate(event.target.value)}
                            >
                              <option value="">不套模板（通用学术稿式）</option>
                              {templateMissing ? (
                                <option value={selectedTemplateId}>缺失的排版模板（{selectedTemplateId}）</option>
                              ) : null}
                              {templates.map((template) => (
                                <option key={template.id} value={template.id}>{template.name}</option>
                              ))}
                            </select>
                          </label>
                          <button
                            type="button"
                            className="kr-ghost"
                            aria-expanded={conflictOpen}
                            aria-label="模板与手动设置"
                            onClick={() => setConflictOpen((open) => !open)}
                          >
                            模板与手动设置{formatConflicts.length > 0 ? `（${formatConflicts.length}）` : ''}
                          </button>
                          <button
                            type="button"
                            className="kr-ghost"
                            aria-label="页面设置"
                            title="页面设置：页边距 / 纸张 / 版式 / 页眉页脚 / 分节"
                            onClick={() => setPageSetupOpen(true)}
                          >
                            <WritingIcon name="pageSetup" />
                            页面设置
                          </button>
                          <button
                            type="button"
                            className="kr-ghost"
                            aria-label="参考文献分组"
                            title="参考文献按语种/类型/自定义分组，可调分组标题格式"
                            onClick={() => setBibOpen(true)}
                          >
                            <WritingIcon name="references" />
                            参考文献分组
                          </button>
                          <button
                            type="button"
                            className="kr-ghost"
                            aria-label="分页预览"
                            title="按打印版式预览分页（只读；页眉页脚与页码逐页显示）"
                            onClick={openPrintPreview}
                          >
                            分页预览
                          </button>
                        </div>
                        <span className="kr-writing__ribbon-group-label">模板与排版</span>
                      </div>
                      <span className="kr-writing__format-hint">
                        页边距、纸张、分栏、页眉页脚与多节都在「页面设置」里；写作界面即时生效，导出 DOCX 时优先于模板。
                      </span>
                      {conflictOpen ? (
                        <WritingTemplateConflictPanel
                          manuscript={draft}
                          templateName={selectedTemplateName}
                          templateDetail={templateDetailQuery.data ?? null}
                          loading={templateDetailQuery.isFetching}
                          errorMessage={
                            templateDetailQuery.error instanceof Error
                              ? templateDetailQuery.error.message
                              : templateDetailQuery.isError
                                ? '未知错误'
                                : null
                          }
                          decisions={formatDecisions}
                          onDecide={decideFormat}
                          layoutPriority={draft.settings.layout?.priority}
                          onLayoutPriorityChange={(priority) =>
                            applyDraft({
                              ...draft,
                              settings: {
                                ...draft.settings,
                                layout: { ...(draft.settings.layout ?? {}), priority }
                              }
                            })
                          }
                          onClose={() => setConflictOpen(false)}
                        />
                      ) : null}
                    </div>
                  )
                },
                {
                  id: 'review',
                  label: '审阅',
                  panel: (
                    <div className="kr-writing__ribbon-groups">
                      <div className="kr-writing__ribbon-group" role="group" aria-label="AI 与统计">
                        <div className="kr-writing__ribbon-row">
                          <button
                            type="button"
                            className={`kr-ghost${assistantOpen ? ' is-active' : ''}`}
                            aria-pressed={assistantOpen}
                            title="打开或收起完整的 AI 写作助手（Agent 会话）"
                            onClick={() => setAssistantOpen((open) => !open)}
                          >
                            {assistantOpen ? '收起 AI 助手' : 'AI 助手'}
                          </button>
                          <button
                            type="button"
                            className="kr-ghost"
                            disabled={statementPreparing}
                            title="按本稿件实际采纳的 AI 使用记录生成或更新声明"
                            onClick={() => void openStatementPreview()}
                          >
                            {statementPreparing ? '生成中…' : 'AI 使用声明'}
                          </button>
                        </div>
                        <span className="kr-writing__ribbon-group-label">AI</span>
                      </div>
                      <div className="kr-writing__ribbon-group" role="group" aria-label="字数统计">
                        <span className="kr-writing__ribbon-stat">
                          {counts.headings} 个标题 · 约 {counts.words} 字 · {counts.citations} 处引文
                        </span>
                        <span className="kr-writing__ribbon-group-label">统计</span>
                      </div>
                      {/* v0.1.52：原「视图」页签只有下面两项显示开关（和审阅页签的 AI 浮窗开关重复），合并到这里。 */}
                      <div className="kr-writing__ribbon-group" role="group" aria-label="文档与显示">
                        <div className="kr-writing__ribbon-row">
                          <label className="kr-writing__doc-switcher">
                            <span>稿件</span>
                            <select
                              aria-label="当前稿件"
                              value={selectedId ?? ''}
                              onChange={(event) => void choose(event.target.value || null)}
                            >
                              {writings.map((item) => (
                                <option key={item.id} value={item.id}>{summaryTitle(item)}</option>
                              ))}
                            </select>
                          </label>
                          <label className="kr-writing__ribbon-check">
                            <input
                              type="checkbox"
                              aria-label="显示题名区"
                              checked={frontMatterOpen}
                              onChange={(event) => setFrontMatterOpen(event.target.checked)}
                            />
                            显示题名区
                          </label>
                          <label className="kr-writing__ribbon-check">
                            <input
                              type="checkbox"
                              aria-label="显示 AI 助手浮窗"
                              checked={assistantOpen}
                              onChange={(event) => setAssistantOpen(event.target.checked)}
                            />
                            显示 AI 助手浮窗
                          </label>
                        </div>
                        <span className="kr-writing__ribbon-group-label">文档与显示</span>
                      </div>
                      <span className="kr-writing__format-hint">
                        页签可双击收起或展开（Ctrl+F1）；缩放沿用浏览器 / 宿主整体缩放。
                      </span>
                    </div>
                  )
                }
              ]}
            />
            </div>
            <div className="kr-writing__statusline">
              <span role="status">
                {saving
                  ? '正在保存…'
                  : dirty
                    ? error
                      ? error
                      : '有改动，稍后自动保存'
                    : status || '已保存'}
              </span>
              <span className="kr-muted">
                {counts.headings} 个标题 · 约 {counts.words} 字 · {counts.citations} 处引文
                {selectedStyle ? ` · ${selectedStyle.title}` : ''}
              </span>
            </div>
            {error && !saving ? (
              <p className="kr-page-error" role="alert">{error}</p>
            ) : null}
            {preflightReport ? (
              <div className={`kr-writing__preflight${preflightReport.ok ? ' is-ok' : ' has-blocking'}`} role="status">
                <strong>{preflightReport.ok ? '导出前检查通过' : '导出前检查发现问题'}</strong>
                {preflightReport.issues.length === 0 ? (
                  <span>没有需要处理的检查项。</span>
                ) : (
                  <ul>
                    {preflightReport.issues.map((issue, index) => (
                      <li key={`${issue.code}:${index}`} className={`is-${issue.severity}`}>
                        {issue.severity === 'blocking' ? '阻断' : issue.severity === 'warning' ? '提醒' : '信息'}：{issue.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
            {exportNotice ? (
              <p className="kr-writing__conflict-notice" role="status">
                {exportNotice}
              </p>
            ) : null}
            {exportResult ? (
              <div className="kr-writing__export-result" role="status">
                <strong>已导出 DOCX</strong>
                <span>
                  {exportResult.citationCount} 处引文 · {exportResult.bibliographyCount} 条参考文献 ·{' '}
                  {exportResult.styleName} · {Math.max(1, Math.round(exportResult.byteLength / 1024))} KB
                </span>
                <code>{exportResult.outputPath}</code>
                {onRevealFile ? (
                  <div className="kr-writing__export-actions">
                    <button
                      type="button"
                      className="kr-ghost"
                      onClick={async () => {
                        try {
                          const result = await onRevealFile(exportResult.outputPath);
                          setRevealMessage(result && !result.ok ? result.message ?? '无法打开文件夹' : '');
                        } catch (caught) {
                          setRevealMessage(caught instanceof Error ? caught.message : '无法打开文件夹');
                        }
                      }}
                    >
                      在文件夹中显示
                    </button>
                    {revealMessage ? <span className="kr-muted">{revealMessage}</span> : null}
                  </div>
                ) : null}
                {exportResult.warnings.length > 0 ? (
                  <ul>
                    {exportResult.warnings.map((issue, index) => (
                      <li key={`${issue.code}:${index}`}>{issue.message}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
            {statementExportResult ? (
              <div className="kr-writing__export-result" role="status">
                <strong>已生成独立的 AI 使用声明文档</strong>
                <span>该文件随稿附送，未插入论文正文；路径：</span>
                <code>{statementExportResult.outputPath}</code>
                {onRevealFile ? (
                  <div className="kr-writing__export-actions">
                    <button
                      type="button"
                      className="kr-ghost"
                      onClick={async () => {
                        try {
                          const result = await onRevealFile(statementExportResult.outputPath);
                          setRevealMessage(result && !result.ok ? result.message ?? '无法打开文件夹' : '');
                        } catch (caught) {
                          setRevealMessage(caught instanceof Error ? caught.message : '无法打开文件夹');
                        }
                      }}
                    >
                      在文件夹中显示
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
            {migrationWarnings.length > 0 ? (
              <details className="kr-writing__migration">
                <summary>旧稿已迁移为语义稿件，有 {migrationWarnings.length} 条保留说明（原文已备份）</summary>
                <ul>
                  {migrationWarnings.map((warning, index) => (
                    <li key={`${warning.code}:${index}`}>
                      {warning.line ? `第 ${warning.line} 行：` : ''}{warning.message}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            {headings.length > 0 ? (
              <nav className="kr-writing__outline" aria-label="文章大纲">
                <span className="kr-muted">大纲</span>
                {headings.map((heading) => (
                  <button
                    type="button"
                    key={heading.id}
                    className={`kr-writing__outline-item is-h${heading.level}`}
                    onClick={() => {
                      const target = window.document.querySelector(`[data-block-id="${heading.id}"]`);
                      target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
                    }}
                  >
                    {heading.text}
                  </button>
                ))}
              </nav>
            ) : null}
            <div className="kr-writing__sticky-tools">
            {findOpen ? (
              <div className="kr-writing__findbar" role="search" aria-label="查找替换">
                <label className="kr-writing__findbar-field">
                  <span>查找</span>
                  <input
                    ref={findInputRef}
                    type="text"
                    aria-label="查找内容"
                    placeholder="输入要查找的文字"
                    value={findQuery}
                    onChange={(event) => {
                      setFindQuery(event.target.value);
                      setFindIndex(0);
                      setFindNotice('');
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter') return;
                      event.preventDefault();
                      goToFindHit(event.shiftKey ? -1 : 1);
                    }}
                  />
                </label>
                {findMode === 'replace' ? (
                  <label className="kr-writing__findbar-field">
                    <span>替换为</span>
                    <input
                      type="text"
                      aria-label="替换为"
                      placeholder="留空即删除命中的文字"
                      value={findReplacement}
                      onChange={(event) => setFindReplacement(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter') return;
                        event.preventDefault();
                        replaceCurrentFindHit();
                      }}
                    />
                  </label>
                ) : null}
                <label className="kr-writing__findbar-case">
                  <input
                    type="checkbox"
                    checked={findCaseSensitive}
                    onChange={(event) => {
                      setFindCaseSensitive(event.target.checked);
                      setFindIndex(0);
                      setFindNotice('');
                    }}
                  />
                  区分大小写
                </label>
                <div className="kr-writing__findbar-actions">
                  <button
                    type="button"
                    className="kr-writing__findbar-btn"
                    aria-label="上一个"
                    disabled={findHits.length === 0}
                    onClick={() => goToFindHit(-1)}
                  >
                    上一个
                  </button>
                  <button
                    type="button"
                    className="kr-writing__findbar-btn"
                    aria-label="下一个"
                    disabled={findHits.length === 0}
                    onClick={() => goToFindHit(1)}
                  >
                    下一个
                  </button>
                  {findMode === 'replace' ? (
                    <>
                      <button
                        type="button"
                        className="kr-writing__findbar-btn"
                        aria-label="替换"
                        disabled={findHits.length === 0}
                        onClick={replaceCurrentFindHit}
                      >
                        替换
                      </button>
                      <button
                        type="button"
                        className="kr-writing__findbar-btn"
                        aria-label="全部替换"
                        disabled={findHits.length === 0}
                        onClick={replaceAllFindHits}
                      >
                        全部替换
                      </button>
                    </>
                  ) : null}
                </div>
                <span className="kr-writing__findbar-count" role="status">{findCountLabel}</span>
                <button
                  type="button"
                  className="kr-writing__findbar-close"
                  aria-label="关闭查找条"
                  title="关闭（Esc）"
                  onClick={closeFindBar}
                >
                  ×
                </button>
                {findNotice ? (
                  <span className="kr-writing__findbar-notice" role="status">{findNotice}</span>
                ) : null}
              </div>
            ) : null}
            {activeEditingTable && activeTableCell ? (
              <div className="kr-writing__tablebar" role="toolbar" aria-label="表格工具">
                <span className="kr-writing__tablebar-title">表格</span>
                <label className="kr-writing__tablebar-field">
                  样式
                  <select
                    aria-label="表格样式"
                    value={activeEditingTable.tableStyle ?? 'grid'}
                    onChange={(event) => setActiveTableStyle(event.target.value as 'grid' | 'three-line' | 'plain')}
                  >
                    <option value="grid">网格表</option>
                    <option value="three-line">三线表</option>
                    <option value="plain">无框线</option>
                  </select>
                </label>
                <span className="kr-writing__tablebar-divider" aria-hidden="true" />
                <span className="kr-writing__tablebar-label">行</span>
                <button type="button" className="kr-writing__format-btn" onClick={() => addTableRow('above')}>上方插入行</button>
                <button type="button" className="kr-writing__format-btn" onClick={() => addTableRow('below')}>下方插入行</button>
                <button type="button" className="kr-writing__format-btn" onClick={deleteTableRow}>删除行</button>
                <button type="button" className="kr-writing__format-btn" onClick={() => moveTableRow(-1)}>行上移</button>
                <button type="button" className="kr-writing__format-btn" onClick={() => moveTableRow(1)}>行下移</button>
                <span className="kr-writing__tablebar-divider" aria-hidden="true" />
                <span className="kr-writing__tablebar-label">列</span>
                <button type="button" className="kr-writing__format-btn" onClick={() => addTableColumn('left')}>左侧插入列</button>
                <button type="button" className="kr-writing__format-btn" onClick={() => addTableColumn('right')}>右侧插入列</button>
                <button type="button" className="kr-writing__format-btn" onClick={deleteTableColumn}>删除列</button>
                <button type="button" className="kr-writing__format-btn" onClick={() => moveTableColumn(-1)}>列左移</button>
                <button type="button" className="kr-writing__format-btn" onClick={() => moveTableColumn(1)}>列右移</button>
                <span className="kr-writing__tablebar-divider" aria-hidden="true" />
                <span className="kr-writing__tablebar-label">单元格</span>
                <button
                  type="button"
                  className="kr-writing__format-btn"
                  aria-label="合并单元格"
                  title="按住 Shift 点击或拖动框选多个单元格后合并（保留左上角单元格，其余内容按行拼接）"
                  disabled={!canMergeSelectedCells}
                  onClick={mergeSelectedTableCells}
                >
                  合并单元格
                </button>
                <button
                  type="button"
                  className="kr-writing__format-btn"
                  aria-label="拆分单元格"
                  title="把当前选中的合并单元格拆回它覆盖的网格单元格（原内容留在左上角）"
                  disabled={!canSplitSelectedCell}
                  onClick={splitSelectedTableCell}
                >
                  拆分单元格
                </button>
                <span className="kr-writing__tablebar-label">按住 Shift 点击或拖动可框选单元格；拖动表格上方的小竖条调整列宽</span>
                <span className="kr-writing__tablebar-divider" aria-hidden="true" />
                <button type="button" className="kr-writing__format-btn" onClick={() => moveActiveTable(-1)}>表格上移</button>
                <button type="button" className="kr-writing__format-btn" onClick={() => moveActiveTable(1)}>表格下移</button>
              </div>
            ) : null}
            {/* v0.1.52：选中图片后的图片工具条（宽度 / 对齐 / 环绕 / 裁切）。 */}
            {selectedFigure ? (
              <div className="kr-writing__figurebar" role="toolbar" aria-label="图片工具">
                <span className="kr-writing__tablebar-title">图片</span>
                <label className="kr-writing__tablebar-field">
                  宽度
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={1}
                    aria-label="图片宽度"
                    value={selectedFigure.figure.widthPct ?? 100}
                    onChange={(event) =>
                      updateSelectedFigure({ widthPct: Number(event.target.value) })
                    }
                  />
                  <span className="kr-writing__figurebar-value">
                    {selectedFigure.figure.widthPct ?? 100}%
                  </span>
                </label>
                <label className="kr-writing__tablebar-field">
                  对齐
                  <select
                    aria-label="图片对齐"
                    value={selectedFigure.figure.align ?? 'center'}
                    onChange={(event) =>
                      updateSelectedFigure({
                        align: event.target.value as 'left' | 'center' | 'right'
                      })
                    }
                  >
                    <option value="left">左对齐</option>
                    <option value="center">居中</option>
                    <option value="right">右对齐</option>
                  </select>
                </label>
                <label className="kr-writing__tablebar-field">
                  环绕
                  <select
                    aria-label="文字环绕"
                    value={selectedFigure.figure.wrap ?? 'block'}
                    onChange={(event) =>
                      updateSelectedFigure({
                        wrap: event.target.value as 'block' | 'square' | 'topAndBottom'
                      })
                    }
                  >
                    <option value="block">嵌入型</option>
                    <option value="square">四周环绕</option>
                    <option value="topAndBottom">上下环绕</option>
                  </select>
                </label>
                <button
                  type="button"
                  className="kr-writing__format-btn"
                  aria-expanded={figureCropOpen}
                  aria-label="裁切图片"
                  title="按原图比例裁掉上/下/左/右四条边；不改原图文件"
                  onClick={() => setFigureCropOpen((open) => !open)}
                >
                  裁切…
                </button>
                <button
                  type="button"
                  className="kr-writing__format-btn"
                  aria-label="还原图片"
                  title="清除裁切，恢复完整原图"
                  disabled={!selectedFigure.figure.crop}
                  onClick={() => {
                    updateSelectedFigure({ crop: undefined });
                    setFigureCropOpen(false);
                  }}
                >
                  还原
                </button>
                <span className="kr-writing__tablebar-divider" aria-hidden="true" />
                <button
                  type="button"
                  className="kr-writing__format-btn"
                  aria-label="删除图片"
                  onClick={() => {
                    const current = draftRef.current;
                    if (!current || !selectedFigure) return;
                    const next = cloneManuscript(current);
                    next.body.splice(selectedFigure.index, 1);
                    applyDraft(next);
                    setSelectedBlockId(null);
                  }}
                >
                  删除图片
                </button>
                {figureCropOpen ? (
                  <div className="kr-writing__figurebar-crop">
                    {(
                      [
                        ['top', '上'],
                        ['bottom', '下'],
                        ['left', '左'],
                        ['right', '右']
                      ] as const
                    ).map(([side, label]) => (
                      <label key={side} className="kr-writing__figurebar-crop-field">
                        {label}
                        <input
                          type="range"
                          min={0}
                          max={45}
                          step={1}
                          aria-label={`裁切${label}`}
                          value={Math.round((selectedFigure.figure.crop?.[side] ?? 0) * 100)}
                          onChange={(event) =>
                            updateSelectedFigure({
                              crop: {
                                ...(selectedFigure.figure.crop ?? {}),
                                [side]: Number(event.target.value) / 100
                              }
                            })
                          }
                        />
                        <span>{Math.round((selectedFigure.figure.crop?.[side] ?? 0) * 100)}%</span>
                      </label>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
            </div>
            <div className="kr-writing__titlebar">
              {/* 收起/展开题名区的按钮属于题名区自身（Word 里标题页的折叠），不放功能页签。 */}
              <button
                type="button"
                className="kr-writing__titlebar-toggle"
                aria-expanded={frontMatterOpen}
                onClick={() => setFrontMatterOpen((open) => !open)}
              >
                {frontMatterOpen ? '▾ 收起题名区' : '▸ 展开题名区'}
              </button>
              <span className="kr-muted">
                {frontMatterOpen
                  ? '标题 · 副标题 · 作者 · 单位 · 摘要 · 关键词'
                  : `${draft.meta.title || '未命名'}${draft.meta.authors.length ? ` · ${draft.meta.authors.map((author) => author.name || '未填作者').join('、')}` : ''}`}
              </span>
            </div>
            <div
              className="kr-writing__paper-wrap"
              ref={paperWrapRef}
              style={{
                width: `${paperMetrics.width}px`,
                minHeight: `${paperMetrics.height}px`,
                padding: `${paperMetrics.top}px ${paperMetrics.right}px ${paperMetrics.bottom}px ${paperMetrics.left}px`,
                ['--kr-paper-columns' as string]:
                  paperMetrics.columns > 1 ? String(paperMetrics.columns) : 'auto'
              }}
            >
              {paperMetrics.headerText ? (
                <div
                  className="kr-writing__page-header"
                  style={{
                    top: `${paperMetrics.headerOffset}px`,
                    left: `${paperMetrics.left}px`,
                    right: `${paperMetrics.right}px`
                  }}
                  aria-hidden="true"
                >
                  {paperMetrics.headerText}
                </div>
              ) : null}
              {pageGuides.length > 0 ? (
                <div className="kr-writing__page-guides" aria-hidden="true">
                  {pageGuides.map((guide) => (
                    <div
                      key={`${guide.page}-${Math.round(guide.offset)}`}
                      className="kr-writing__page-guide"
                      style={{ top: `${paperMetrics.top + guide.offset}px` }}
                    >
                      <span>第 {guide.page} 页</span>
                    </div>
                  ))}
                </div>
              ) : null}
              {sectionOffsets.length > 0 ? (
                <div className="kr-writing__section-guides">
                  {sectionOffsets.map((mark) => (
                    <div
                      key={`${mark.index}-${Math.round(mark.offset)}`}
                      className="kr-writing__section-guide"
                      style={{ top: `${paperMetrics.top + mark.offset}px` }}
                    >
                      <button
                        type="button"
                        className="kr-writing__section-guide-btn"
                        aria-label={`${mark.label}分节符：更改类型或删除`}
                        aria-expanded={sectionMenu === mark.index}
                        title="点击更改分节符类型，或删除这个分节符"
                        onClick={() =>
                          setSectionMenu((current) =>
                            current === mark.index ? null : mark.index
                          )
                        }
                      >
                        分节符（{SECTION_START_LABELS[mark.sectionStart]}）· {mark.label}
                      </button>
                      {sectionMenu === mark.index ? (
                        <div
                          className="kr-writing__section-menu"
                          role="menu"
                          aria-label={`${mark.label}分节符设置`}
                          onMouseDown={(event) => event.stopPropagation()}
                        >
                          {(['nextPage', 'continuous', 'evenPage', 'oddPage'] as const).map(
                            (type) => (
                              <button
                                key={type}
                                type="button"
                                role="menuitem"
                                className={mark.sectionStart === type ? 'is-active' : ''}
                                onClick={() => updateSectionBreakType(mark.index, type)}
                              >
                                {SECTION_START_LABELS[type]}分节符
                              </button>
                            )
                          )}
                          <button
                            type="button"
                            role="menuitem"
                            className="is-danger"
                            onClick={() => removeSectionBreak(mark.index)}
                          >
                            删除分节符
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
              {frontMatterOpen ? <FrontMatterEditor manuscript={draft} onChange={applyDraft} /> : null}
              {/*
                插图用的隐藏 file input：只通过「插入图片」按钮的 ref.click() 打开系统文件选择框；
                accept 与 IMAGE_MIME_WHITELIST 保持一致，真正的类型 / 大小校验在 insertImageFromFile 里做。
              */}
              <input
                ref={imageInputRef}
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                aria-label="选择图片文件"
                data-testid="writing-image-input"
                style={{ display: 'none' }}
                onChange={(event) => void insertImageFromFile(event)}
              />
              <PaperEditor
                manuscript={draft}
                render={render}
                noteMarkers={noteMarkers.markers}
                onChange={applyDraft}
                activeBlockId={activeBlockId}
                onActiveBlockChange={setActiveBlockId}
                onEditCitation={(clusterId) => setEditingClusterId(clusterId)}
                selectedBlockId={selectedBlockId}
                onSelectBlock={setSelectedBlockId}
                onCitationTrigger={(blockId) => {
                  setActiveBlockId(blockId);
                  setSelectedBlockId(null);
                  if (!hasCitationStyle) {
                    setError('尚未选择可用的引用样式。请先在 Word 的「引用样式库」导入 .csl 文件，再回到这里选择样式。');
                    return;
                  }
                  setPickerOpen(true);
                }}
                focusTarget={editorFocus}
                tableSelection={tableSelection}
                onTableSelectionChange={setTableSelection}
              />
              {paperMetrics.footerText ? (
                <div
                  className="kr-writing__page-footer"
                  style={{
                    bottom: `${paperMetrics.footerOffset}px`,
                    left: `${paperMetrics.left}px`,
                    right: `${paperMetrics.right}px`
                  }}
                  aria-hidden="true"
                >
                  {paperMetrics.footerText.replace(/[Xx]/, '1')}
                </div>
              ) : null}
            </div>
            {noteMarkers.ordered.length > 0 ? (
              <section className="kr-writing__notes" aria-label="注释">
                <div className="kr-writing__notes-head">
                  <h3>注释</h3>
                  <span className="kr-muted">正文中的上标编号对应这里；排在页下（脚注）还是文末（尾注）由排版模板决定，导出 DOCX 时按模板写脚注或尾注。</span>
                </div>
                {noteMarkers.ordered.map((entry) => {
                  const note = draft.notes[entry.id];
                  if (!note) return null;
                  const label = '注释';
                  return (
                    <div key={entry.id} className="kr-writing__note-row" data-note-id={entry.id}>
                      <div className="kr-writing__note-meta">
                        <span>{label} {entry.number}</span>
                        <button
                          type="button"
                          className="kr-writing__people-remove"
                          aria-label={`删除${label} ${entry.number}`}
                          title="删除注释并移除正文标记"
                          onClick={() => deleteNote(entry.id)}
                        >
                          ×
                        </button>
                      </div>
                      <textarea
                        aria-label={`${label} ${entry.number} 内容`}
                        rows={2}
                        value={notePlainText(note)}
                        placeholder="填写注释内容，空行分段"
                        onChange={(event) => updateNoteText(entry.id, event.target.value)}
                      />
                    </div>
                  );
                })}
              </section>
            ) : null}
            {renderQuery.isError ? (
              <p className="kr-page-error" role="alert">
                引用渲染失败：{renderQuery.error instanceof Error ? renderQuery.error.message : '未知错误'}
              </p>
            ) : null}
            {!hasCitationStyle ? (
              <p className="kr-muted" role="status">
                尚未选择可用的引用样式。请先在 Word 的「引用样式库」导入 .csl 文件，然后在上方「引用样式」中选择。
              </p>
            ) : null}
            {render && render.warnings.length > 0 ? (
              <ul className="kr-writing__render-warnings" role="status">
                {render.warnings.map((warning, index) => (
                  <li key={`${warning.code}:${index}`}>{warning.message}</li>
                ))}
              </ul>
            ) : null}
            {render && render.missingDocumentIds.length > 0 ? (
              <p className="kr-writing__status is-warning" role="alert">
                有 {render.missingDocumentIds.length} 条引用的文献在文献库中找不到：{render.missingDocumentIds.join('、')}
              </p>
            ) : null}
            <p className="kr-writing__hint">
              引文正文与参考文献表由引用引擎按当前样式实时生成，不写回稿件。文献题录更新后，引用会随最新题录重新渲染。
            </p>
          </section>
        )}
      </div>
      {assistantOpen ? (
      <aside
        className="kr-writing__assistant-dock kr-panel"
        aria-label="AI 写作助手"
        style={{
          left: assistantRect.x,
          top: assistantRect.y,
          width: assistantRect.width,
          height: assistantRect.height,
          right: 'auto',
          bottom: 'auto'
        }}
      >
        <div
          className="kr-writing__assistant-dock-head"
          title="按住拖动 AI 助手浮窗"
          onPointerDown={(event) => beginAssistantDrag(event, 'move')}
        >
          <div>
            <h2>AI 写作助手</h2>
            <span className="kr-muted">完整 Agent 会话 · 可调用工具</span>
          </div>
          <button type="button" className="kr-ghost" onClick={() => setAssistantOpen(false)}>收起</button>
        </div>
        {adapter ? (
          <div className="kr-writing__assistant-body">
            <QaChatPanel
              adapter={adapter}
              api={api}
              context={null}
              documentNames={Object.fromEntries(documents.map((document) => [document.id, document.name]))}
              storageScope="workspace"
              sessionDomain="writing"
              inlineScopeApproval
              referenceVariant="writing"
              onOpenWebCitation={(url) => void adapter.openExternal?.(url)}
              getExtraContext={getAgentWritingContext}
              writingSuggestions={[
                '按本机论证路线库，给这个论点一条有出处的论证建议（用 structure.advice；无匹配请明说）',
                '参考知识库，为这篇论文拟定提纲（用 Markdown 标题输出）',
                '检查当前稿件的论证结构还缺什么',
                '找几篇支持我这一论点的本地文献'
              ]}
              writingEmptyHint="这是完整的写作 Agent：可以讨论研究问题、查文献库、读笔记、检索知识库，也可以按知识库的文献结构模型拟定提纲。论证建议只来自 structure.advice 的合格路线（已发布 + 可推荐 + 验证就绪）；没有匹配会明说并退回“非库内模型”的一般论证常识，套用到你的话题属于 agent 推断。"
              onInsertOutline={(text) => void insertAgentOutline(text)}
              getAiUseTarget={() => {
                const current = draftRef.current;
                return current ? { writingId: current.id } : null;
              }}
              onAiUseEventRecorded={(writingId) => {
                void queryClient.invalidateQueries({ queryKey: ['writing-ai-ledger', writingId] });
              }}
            />
          </div>
        ) : (
          <div className="kr-writing__assistant-unavailable">
            <p>当前宿主未提供 Agent 运行时，无法打开写作助手。</p>
          </div>
        )}
        <div
          className="kr-writing__assistant-resize"
          role="separator"
          aria-label="调整 AI 助手窗口大小"
          title="拖动缩放 AI 助手浮窗"
          onPointerDown={(event) => beginAssistantDrag(event, 'resize')}
        />

      </aside>
      ) : null}
      {pageSetupOpen && draft
        ? createPortal(
            <WritingPageSetupDialog
              open
              layout={draft.settings.layout}
              blockOptions={blockOptions}
              selectedBlockId={selectedBlockId ?? activeBlockId}
              templateHints={templateHints}
              onChange={(layout) =>
                applyDraft({
                  ...draft,
                  settings: { ...draft.settings, layout }
                })
              }
              onClose={() => setPageSetupOpen(false)}
            />,
            getAppPortalRoot()
          )
        : null}
      {bibOpen && draft
        ? createPortal(
            <WritingBibliographyDialog
              open
              settings={draft.settings.bibliography}
              documentOptions={citedDocumentOptions}
              onChange={(bibliography) =>
                applyDraft({
                  ...draft,
                  settings: {
                    ...draft.settings,
                    ...(bibliography ? { bibliography } : { bibliography: undefined })
                  }
                })
              }
              onClose={() => setBibOpen(false)}
            />,
            getAppPortalRoot()
          )
        : null}
      {printPreviewOpen
        ? createPortal(
            <div
              className="kr-writing__print-backdrop"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) setPrintPreviewOpen(false);
              }}
            >
              <section
                className="kr-writing__print"
                role="dialog"
                aria-label="分页预览"
                onMouseDown={(event) => event.stopPropagation()}
              >
                <header>
                  <strong>分页预览（{printPages.length} 页）</strong>
                  <span className="kr-muted">
                    只读；段落按行、表格按行分页；列表/引用块跨页时整块移动，最终以导出的 DOCX / Word 为准
                    {printOverflow > 0 ? `；有 ${printOverflow} 个超高块（图片等）可能溢出页底` : ''}
                  </span>
                  <button
                    type="button"
                    className="kr-ghost"
                    aria-label="关闭分页预览"
                    onClick={() => setPrintPreviewOpen(false)}
                  >
                    关闭
                  </button>
                </header>
                <div className="kr-writing__print-pages">
                  {printPages.map((page) => (
                    <article
                      key={page.page}
                      className="kr-writing__print-page"
                      style={{
                        width: `${paperMetrics.width}px`,
                        minHeight: `${paperMetrics.height}px`,
                        padding: `${paperMetrics.top}px ${paperMetrics.right}px ${paperMetrics.bottom}px ${paperMetrics.left}px`
                      }}
                    >
                      {printHeaderFor(page.page) ? (
                        <div className="kr-writing__print-page-header">{printHeaderFor(page.page)}</div>
                      ) : null}
                      <div
                        className="kr-writing__print-page-body"
                        style={{ height: `${printContentHeight}px` }}
                        dangerouslySetInnerHTML={{ __html: page.html }}
                      />
                      {printFooterFor(page.page) ? (
                        <div className="kr-writing__print-page-footer">{printFooterFor(page.page)}</div>
                      ) : null}
                    </article>
                  ))}
                </div>
              </section>
            </div>,
            getAppPortalRoot()
          )
        : null}
      {pickerOpen && draft ? (
        <CitationPickerDialog
          documents={documents}
          onCancel={closeCitationPicker}
          onInsert={handlePickedDocuments}
        />
      ) : null}
      {editingCluster && draft ? (
        <CitationEditDialog
          api={api}
          cluster={editingCluster}
          documents={documents}
          onCancel={() => setEditingClusterId(null)}
          onRemove={() => {
            applyDraft(replaceCluster(draft, editingCluster.id, () => null));
            setEditingClusterId(null);
          }}
          onSave={(updated) => {
            applyDraft(replaceCluster(draft, editingCluster.id, () => updated));
            setEditingClusterId(null);
          }}
        />
      ) : null}
      {pendingPageDocs.length > 0 ? (
        <CitationPageDialog
          api={api}
          books={pendingPageDocs}
          onCancel={() => {
            setPendingPageDocs([]);
            pendingInsertRef.current = [];
            setPickerOpen(false);
            focusEditorBlock(activeBlockId);
          }}
          onConfirm={(pages) => insertBookCitations(pages)}
        />
      ) : null}
      {pendingMetaDocs.length > 0 ? (
        <CitationMetaDialog
          document={pendingMetaDocs[0]!}
          onCancel={() => {
            setPendingMetaDocs([]);
            pendingInsertRef.current = [];
            setPickerOpen(false);
            focusEditorBlock(activeBlockId);
          }}
          onSave={(input) => void completeMetaAndInsert(input)}
        />
      ) : null}
      {statementPreview && draft ? (
        <AiStatementDialog
          preview={statementPreview}
          onCancel={() => setStatementPreview(null)}
          onSaveDocument={() => void saveStatementDocument()}
          saving={statementSaving}
        />
      ) : null}
      {contextMenu
        ? createPortal(
            <div
              ref={contextMenuRef}
              className="kr-writing__context-menu"
              role="menu"
              aria-label="稿件操作"
              style={{
                left: Math.min(contextMenu.x, Math.max(8, window.innerWidth - 248)),
                top: Math.min(contextMenu.y, Math.max(8, window.innerHeight - 300))
              }}
            >
              <div className="kr-writing__context-menu-head">
                <strong>
                  {contextMenu.kind === 'native'
                    ? summaryTitle(contextMenu.item)
                    : contextMenu.item.title}
                </strong>
                <span
                  className={`kr-writing__kind-badge ${
                    contextMenu.kind === 'native'
                      ? 'kr-writing__kind-badge--native'
                      : 'kr-writing__kind-badge--external'
                  }`}
                >
                  {contextMenu.kind === 'native' ? '原生写作' : '外部写作'}
                </span>
              </div>
              {contextMenu.kind === 'native' ? (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className="kr-writing__context-menu-item"
                    onClick={() => {
                      const id = contextMenu.item.id;
                      setContextMenu(null);
                      void choose(id);
                    }}
                  >
                    打开稿件
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="kr-writing__context-menu-item"
                    onClick={() =>
                      openLandingProjectDialog(
                        'native',
                        contextMenu.item,
                        summaryTitle(contextMenu.item)
                      )
                    }
                  >
                    关联项目…
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="kr-writing__context-menu-item"
                    onClick={() =>
                      void moveLandingItemToFolder(
                        'native',
                        contextMenu.item.id,
                        summaryTitle(contextMenu.item),
                        contextMenu.item.folderPath ?? ''
                      )
                    }
                  >
                    移到文件夹…
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="kr-writing__context-menu-item"
                    onClick={() => void duplicateLandingManuscript(contextMenu.item)}
                  >
                    另存为副本
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="kr-writing__context-menu-item is-danger"
                    onClick={() => void deleteLandingManuscript(contextMenu.item)}
                  >
                    删除稿件
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className="kr-writing__context-menu-item"
                    onClick={() => {
                      const item = contextMenu.item;
                      setContextMenu(null);
                      void openExternalWriting(item);
                    }}
                  >
                    打开 Word 文档
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="kr-writing__context-menu-item"
                    onClick={() =>
                      openLandingProjectDialog('external', contextMenu.item, contextMenu.item.title)
                    }
                  >
                    关联项目…
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="kr-writing__context-menu-item"
                    onClick={() =>
                      void moveLandingItemToFolder(
                        'external',
                        contextMenu.item.id,
                        contextMenu.item.title,
                        contextMenu.item.folderPath ?? ''
                      )
                    }
                  >
                    移到文件夹…
                  </button>
                  {adapter?.revealFile ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="kr-writing__context-menu-item"
                      onClick={() => {
                        const target = contextMenu.item;
                        setContextMenu(null);
                        void Promise.resolve(adapter.revealFile?.(target.filePath)).then(
                          (result) => {
                            if (result && !result.ok) {
                              setError(result.message ?? '无法在文件夹中显示该 Word 文档');
                            }
                          }
                        );
                      }}
                    >
                      在文件夹中显示
                    </button>
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    className="kr-writing__context-menu-item is-danger"
                    onClick={() => {
                      const id = contextMenu.item.id;
                      setContextMenu(null);
                      void unlinkExternalWriting(id);
                    }}
                  >
                    取消链接
                  </button>
                </>
              )}
            </div>,
            getAppPortalRoot()
          )
        : null}
      {landingProjectDialog
        ? createPortal(
            <div
              className="kr-writing__modal-backdrop"
              role="presentation"
              onPointerDown={(event) => {
                if (event.target === event.currentTarget) setLandingProjectDialog(null);
              }}
            >
              <div
                className="kr-writing__modal kr-panel"
                role="dialog"
                aria-modal="true"
                aria-label="关联项目"
              >
                <div className="kr-writing__modal-head">
                  <h3>关联项目</h3>
                  <button
                    type="button"
                    className="kr-ghost"
                    onClick={() => setLandingProjectDialog(null)}
                  >
                    取消
                  </button>
                </div>
                <p className="kr-muted kr-writing__modal-hint">
                  为《{landingProjectDialog.title}》选择关联项目；只修改项目归属，不改正文或本地 Word 文件。
                </p>
                <label className="kr-writing__cite-field">
                  <span>项目</span>
                  <select
                    aria-label="选择关联项目"
                    value={landingProjectDialog.projectId}
                    onChange={(event) =>
                      setLandingProjectDialog((current) =>
                        current ? { ...current, projectId: event.target.value } : current
                      )
                    }
                  >
                    <option value="">不关联项目</option>
                    {projectOptions.map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.name}
                      </option>
                    ))}
                  </select>
                </label>
                {landingProjectError ? (
                  <p className="kr-page-error" role="alert">
                    {landingProjectError}
                  </p>
                ) : null}
                <div className="kr-writing__modal-foot">
                  <button
                    type="button"
                    className="kr-primary"
                    disabled={landingProjectBusy}
                    onClick={() => void saveLandingProject()}
                  >
                    {landingProjectBusy ? '保存中…' : '保存'}
                  </button>
                </div>
              </div>
            </div>,
            getAppPortalRoot()
          )
        : null}
      {folderPrompt ? (
        <FolderPromptDialog
          title={folderPrompt.title}
          description={folderPrompt.description}
          value={folderPromptValue}
          placeholder={folderPrompt.placeholder}
          confirmLabel={folderPrompt.confirmLabel}
          allowEmpty={folderPrompt.allowEmpty}
          error={folderPromptError}
          onChange={setFolderPromptValue}
          onSubmit={submitFolderPrompt}
          onClose={() => closeFolderPrompt(null)}
        />
      ) : null}
    </div>
  );
}
