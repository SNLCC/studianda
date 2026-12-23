import { createHash, randomUUID } from 'node:crypto';
import {
  accessSync,
  closeSync,
  constants,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  copyFileSync,
  renameSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
  type Dirent
} from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA_SQL } from './store-schema.js';
import { AGENT_CONTENT_GUARD_LOG_NAME } from './content-guard-log.js';
import { zoteroAttachmentKey } from './zotero-annotations.js';
import * as projectDomain from './store/projects.js';
import * as noteAssets from './store/note-assets.js';
import {
  NOTE_ASSET_DIR,
  NOTE_ASSET_EXT,
  NOTE_ASSET_MIME_BY_EXT
} from './store/note-assets.js';
import * as noteDomain from './store/notes.js';
import { withTransaction as runWithTransaction } from './store/transactions.js';
import * as annotationDomain from './store/annotations.js';
import * as bookmarkDomain from './store/bookmarks.js';
import * as submissionDomain from './store/submissions.js';
import * as todoDomain from './store/todos.js';
import * as writingDomain from './store/writings.js';
import * as manuscriptDomain from './store/manuscripts.js';
import * as dashboardDomain from './store/dashboard.js';
import * as documentDomain from './store/documents.js';
import * as worksDomain from './store/works.js';
import type { WorksIntegrityIssue } from './store/works.js';
import * as structureDomain from './store/structure.js';
import type { StructureReportWriteInput } from './store/structure.js';
import type { StructureModelWriteInput } from './store/structure.js';
import * as structureCuration from './store/structure-curation.js';
import * as argumentDomain from './store/argument.js';
import type { ArgumentExtractCheckpoint } from './store/argument.js';
import * as argumentClusterDomain from './store/argument-clusters.js';
import * as argumentRouteDomain from './store/argument-routes.js';
import { routeDependencyIssues } from './argument-model/dependencies.js';
import { buildRouteValidationReport } from './argument-model/route-validation.js';
import type {
  ArgumentRecord,
  ArgumentRecordHistoryEntry,
  ArgumentRecordSummary,
  ArgumentTaskStatus,
  ArgumentClusterCreateInput,
  ArgumentClusterLogEntry,
  ArgumentClusterRecord,
  ArgumentClusterSplitInput,
  ArgumentClusterSummary,
  ArgumentClusterUpdateInput,
  ArgumentRouteCreateInput,
  ArgumentRouteEvaluationInput,
  ArgumentRouteEvaluationRecord,
  ArgumentRouteEvaluationState,
  ArgumentRouteHistoryEntry,
  ArgumentRouteRecord,
  ArgumentRouteSummary,
  ArgumentRouteUpdateInput,
  ArgumentRouteValidationReport,
  ArgumentRouteValidationReportInput,
  ArgumentRouteValidationReviewInput,
  StructureLibraryOverview,
  StructureModelSummary,
  StructurePendingItem,
  StructureReportDetail,
  StructureReportSummary,
  StructureSearchKind,
  StructureSearchResult
} from '@studianda/shared';
import * as translationDomain from './store/translation.js';
import {
  normalizeKey,
  parsePageEditBoxes,
  parsePageEditBoxesInfo,
  savePageLineBoxes as savePageLineBoxesDomain,
  type ImportDuplicateCandidate
} from './store/documents.js';
import { locateLineBoxForMatch } from './search-locate.js';
import { NoteAssetReindexer } from './note-asset-reindexer.js';
import { readImageProvenance, type ImageProvenance } from './image-provenance.js';
import {
  highestMetadataSource,
  mergeMetadataField,
  normalizeMetadataSource,
  shouldOverwriteMetadataValue,
  type MergedMetadataField
} from './metadata-provenance.js';
import { buildStructureIndex, validateStructureIndex } from './structure-index.js';
import {
  applyStructurePins,
  parseStructurePins,
  structurePinsKey
} from './structure-pins.js';
import {
  creatorsToAuthorText,
  normalizeCreators,
  parseAuthorTextToCreators,
  parseCreatorsJson
} from '@studianda/shared';
import type { CrossrefMetadata } from './crossref.js';
import { forkAiLedger } from './writing/ai-ledger.js';
import { migrateLegacyWriting } from './writing/migrate-legacy-writing.js';
import { buildBlankDocx } from './writing/blank-docx.js';
import * as externalWritingDomain from './store/external-writings.js';
import * as workspaceFolderDomain from './store/workspace-folders.js';
import * as citationPartsDomain from './store/citation-parts.js';
import { loadImage } from '@napi-rs/canvas';
import type {
  AnnotationLinkRecord,
  AnnotationMergeResult,
  AnnotationMergeUndoResult,
  AnnotationRecord,
  BacklinkRecord,
  BacklinkTargetKind,
  ClearUserDataResult,
  CreateAnnotationInput,
  CreateAnnotationLinkInput,
  CreateNoteInput,
  CreateProjectInput,
  DocumentCategoryCounts,
  DocumentStructureIndex,
  DocumentDetail,
  DocumentFileLocation,
  DocumentBlocks,
  DocumentExclusionZone,
  DocumentExclusionZones,
  DocumentReferences,
  DocumentSummary,
  FileState,
  FolderOverview,
  FolderSummary,
  LegacyMigrationReport,
  NoteAssetRecord,
  NoteAssetAiSource,
  NoteAssetProvenanceEntry,
  NoteAssetGcReport,
  NoteAssetReindexJob,
  NoteAssetReindexResult,
  NoteAssetUsage,
  NoteFolderOperationResult,
  NoteFolderRecord,
  NotePurgeResult,
  NoteRecord,
  NotesChangeEvent,
  ProjectDeleteResult,
  ProjectDocumentRecord,
  ProjectFolderRecord,
  ProjectItemKind,
  ProjectItemMetaInput,
  ProjectSummary,
  WritingFolderRecord,
  QuoteLocation,
  ReferenceEntryInput,
  ReferenceGraph,
  ReferenceGraphCrossEdge,
  ReferenceGraphEdge,
  ReferenceGraphNode,
  ReferenceNodeKind,
  RelinkResult,
  SearchHit,
  SettingsMap,
  TocNavigationPreview,
  TranslationAnchorRecord,
  TranslationJobRecord,
  TranslationPageRecord,
  TranslationSegmentRecord,
  UpdateAnnotationInput,
  UpdateNoteInput,
  UpdateProjectInput,
  WorkDetail,
  WorkMemberRemoval,
  WorkSuggestion,
  WorkSummary,
  BookmarkColor,
  BookmarkPattern,
  BookmarkRecord,
  BookmarkShape,
  CreateBookmarkInput,
  UpdateBookmarkInput,
  CreateSubmissionInput,
  CreateSubmissionStageInput,
  CreateTodoInput,
  CreateWritingInput,
  DashboardOverview,
  IdeaListResult,
  IdeaStatus,
  JournalRecord,
  WritingRecord,
  RecordReadingResult,
  RecordLearningActivityResult,
  TodoFilter,
  TodoListResult,
  TodoRecord,
  CreateManuscriptInput,
  DuplicateManuscriptInput,
  DuplicateManuscriptResult,
  CreateExternalWordInput,
  ExternalWritingRecord,
  LinkExternalWritingInput,
  SavedCitationPart,
  ManuscriptEnvelope,
  ManuscriptFile,
  ManuscriptSummary,
  ManuscriptRecord,
  UpdateWritingInput,
  UpdateTodoInput,
  SubmissionListResult,
  SubmissionRecord,
  SubmissionStats,
  UpdateSubmissionInput,
  UpdateSubmissionStageInput
} from '@studianda/shared';
import {
  AI_EXPORT_NOTICE,
  AI_ITEM_MARKER,
  AI_POSSIBLE_EXPORT_NOTICE,
  buildAiDisclosureJson,
  REFERENCE_GRAPH_ALL_NODE_LIMIT,
  buildAiMetadataJson,
  documentCategoryOf,
  extractNoteAssetFilenames,
  markdownPlainText,
  parseMarkdownInternalLink,
  renderMarkdown
} from '@studianda/shared';
import { normalizeDoi } from './pdf-metadata.js';
import {
  parsePdfOffMainThread,
  PdfParseCancelledError,
  type ParsedChunk,
  type ParsedPdf
} from './pdf-worker.js';
import {
  extractPdfLayout,
  type LayoutLine,
  type LayoutPage,
  type OutlineEntry,
  type PdfLayout
} from './pdf-layout.js';
import {
  fuzzyQuoteLines,
  locateQuote,
  locateQuoteOnPage,
  locateQuoteSentence,
  searchOrder,
  type LocatedQuote
} from './citation.js';
import { buildAnnotatedPdf, type AnnotatedPdfResult } from './annotated-pdf.js';
import { appendErrorLog } from './error-log.js';
import { allocatePdfRelativePath, buildPdfFileStem } from './document-file-name.js';
import { matchedExcerpt } from './text-excerpt.js';
import { recognizeBlocks } from './blocks.js';
import {
  applyReferenceEdits,
  recognizeReferences,
  sanitizeReferenceInput,
  type ReferenceEditRecord
} from './references.js';
import { detectTocPages, normalizeTocPages, tocNavigation } from './toc-pages.js';
import {
  documentStructure,
  masksForPage,
  navigationNodes,
  navigationNodesFromSections,
  readingOrderLines,
  runningHeadByPage,
  textQuality,
  visibleLines,
  type PageMask
} from './structure.js';

const NAV_SYNC_LIMIT = 80;


export interface NavigationStatus {
  state: 'missing' | 'ready' | 'stale' | 'building' | 'failed';
  enabled: boolean;
  nodeCount: number;
  builtAt: string;
  sourceHash: string;
  error: string;
  done: number;
  total: number;
  /** 过期原因：文献文件已变化 / 无关区域规则已变化 / 索引已过期。 */
  stale_reason?: string;
  /** 上次被阅读规划实际使用的时间；未用过为空。 */
  last_used?: string;
  /** 用户指定的「目录页」范围；空数组表示按标题规则/PDF 书签生成。 */
  toc_pages?: number[];
  /** 目录是否为用户手动编辑/保存。 */
  manual?: boolean;
  /** 目录是否为「PDF 内置目录自动保存的本地副本」（勾选启用时自动生成）。 */
  materialized?: boolean;
}

interface NavigationJob {
  state: 'building' | 'done' | 'failed';
  done: number;
  total: number;
  error?: unknown;
}

const navigationJobs = new Map<string, NavigationJob>();

/** 规划上下文最多带多少条目录节点（NAV_PLANNING_LIMIT）。 */
const NAV_PLANNING_LIMIT = 120;

export interface NavigationNode {
  page: number;
  kind: string;
  label: string;
}

/** 规划上下文里的 navigation 字段：未启用/未生成时 nodes 为空并给出中文原因。 */
export interface NavigationPlanningView {
  enabled: boolean;
  state: NavigationStatus['state'];
  nodes: NavigationNode[];
  reason?: string;
}

/** 原因文案：让规划器/界面知道为什么没启用。 */
function navigationReason(status: NavigationStatus): string {
  switch (status.state) {
    case 'missing':
      return status.enabled
        ? '导航索引已启用，但还没有生成：请先生成导航索引'
        : '导航索引未生成（默认关闭，需要手动生成并启用）';
    case 'stale':
      return '导航索引已过期：文献或无关区域规则已变化，请重建导航索引';
    case 'failed':
      return `导航索引生成失败：${status.error || '未知原因'}`;
    case 'building':
      return `导航索引正在生成中：${status.done}/${status.total} 页`;
    case 'ready':
      return '导航索引已生成但未启用';
    default:
      return '导航索引不可用';
  }
}

// 文献域的原始行映射/文件状态/摘要与详情组装已随文献域搬到 ./store/documents.ts
// （DocumentRow / fileStateOf / parseTags / toSummary / toDetail / ImportDuplicateCandidate），
// 本文件不再持有第二份映射。

// 笔记行的映射/规范化辅助已随笔记域搬到 ./store/notes.ts（toNote / normalizeTags /
// parseNoteTags / normalizeFolderPath / normalizeContentOrigin），写路径也已在那边。
// 批注行映射 toAnnotation 与批注写路径同样随批注域搬到 ./store/annotations.ts；
// origin 口径复用 notes.ts 导出的 normalizeContentOrigin，本文件不再持有该映射。


// ParsedChunk / ParsedPdf 与 `parsePdf` 一起搬到 ./pdf-worker.ts：解析只在 worker 线程跑，
// 主线程拿回同一结构的解析结果直接落库。normalizeDoi / extractDoi / XMP 字段读取的
// 唯一实现在 ./pdf-metadata.ts（worker 通过源码投递复用同一份实现）。
// normalizeKey / firstAuthorKey 已随文献域搬到 ./store/documents.ts：题录/查重归一只有一份，
// 导入管线与迁移回填从该模块 import，不在这里复制。

/** LIKE 查询把用户输入当字面量：转义 %、_ 与转义符本身。 */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 展示用文件名：去掉路径与控制字符，空值回退 `图片.<ext>`。 */
function cleanAssetFilename(raw: string | undefined, ext: string): string {
  const fallback = `图片.${ext}`;
  const segments = (raw ?? '')
    .split(/[\\/]/)
    .map((segment) => segment.replace(/[\u0000-\u001f\u007f]/g, '').trim())
    .filter(Boolean);
  const value = (segments.pop() ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!value || value === '.' || value === '..') return fallback;
  return value;
}

function startsWithBytes(bytes: Uint8Array, signature: number[]): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((value, index) => bytes[index] === value);
}

/** 按 magic bytes 识别真实图片格式；不认识的返回 null。 */
function detectImageMime(bytes: Uint8Array): keyof typeof NOTE_ASSET_EXT | null {
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'image/png';
  }
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  const head = Buffer.from(bytes.subarray(0, 12)).toString('latin1');
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'image/gif';
  if (
    bytes.length >= 12 &&
    head.startsWith('RIFF') &&
    Buffer.from(bytes.subarray(8, 12)).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export const MAX_IMAGE_SIDE = 20000;
/**
 * 笔记图片的显示阈值默认值与合法范围（设置键 note_image.max_mb / note_image.max_pixels）。
 * 仅作为 saveNoteAsset 的默认偏好（例如导入报告的提示阈值），不再触发压缩：
 * 超过阈值的图片仍按原图字节保存，页面上下文的调用方会再用固定安全上限重试一次。
 */
const NOTE_IMAGE_DEFAULT_MAX_MB = 2;
const NOTE_IMAGE_MIN_MAX_MB = 1;
const NOTE_IMAGE_MAX_MAX_MB = 20;
const NOTE_IMAGE_DEFAULT_MAX_PIXELS = 8_000_000;
const NOTE_IMAGE_MIN_MAX_PIXELS = 1;
const NOTE_IMAGE_MAX_MAX_PIXELS = 25_000_000;

/**
 * 图片按原图字节保存时的固定安全上限（所有图片入口共用）。
 *
 * 不随「笔记图片上限」设置放宽，只用于防误操作与解压炸弹（解压后像素爆炸）；
 * 单边 20000 像素的 `MAX_IMAGE_SIDE` 始终生效。
 */
export const NOTE_IMPORT_SAFE_MAX_BYTES = 50 * 1024 * 1024;
export const NOTE_IMPORT_SAFE_MAX_PIXELS = 50_000_000;

/** 把 AI 来源解析结果编码进 note_assets.ai_source：'' = 已检测无标识，JSON = 有标识。 */
function encodeAiSource(provenance: ImageProvenance): string {
  if (!provenance.aiGenerated) return '';
  return JSON.stringify({
    sources: provenance.sources,
    producer: provenance.producer
  });
}

/** 解码 note_assets.ai_source；NULL/空串/损坏内容都返回 null（视为没有标识）。 */
function decodeAiSource(raw: unknown): NoteAssetAiSource | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as { sources?: unknown; producer?: unknown };
    const sources = Array.isArray(parsed.sources)
      ? parsed.sources.filter((item): item is string => typeof item === 'string' && item.length > 0)
      : [];
    if (sources.length === 0) return null;
    return {
      sources,
      producer: typeof parsed.producer === 'string' ? parsed.producer : ''
    };
  } catch {
    return null;
  }
}

/** 解析整数设置：非法/缺失/越界一律回退默认值。 */
function integerSetting(raw: string | undefined, min: number, max: number, fallback: number): number {
  const value = (raw ?? '').trim();
  if (!/^\d+$/.test(value)) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

export interface NoteImageLimits {
  /** 单图最大字节数（由 note_image.max_mb 换算）。 */
  maxBytes: number;
  /** 单图最大总像素数（note_image.max_pixels）。 */
  maxPixels: number;
}

/** 全书摘要缓存行：分块摘要（scope=block）或合并后的全书摘要（scope=book）。 */
export interface BookSummaryRow {
  documentId: string;
  scope: 'block' | 'book';
  /** 分块键：章/页区间的稳定标识；全书摘要为空串。 */
  blockKey: string;
  title: string;
  pagesFrom: number;
  pagesTo: number;
  content: string;
  model: string;
  /** 生成时的文档内容版本（文档变了旧摘要视为过期）。 */
  contentVersion: string;
  promptVersion: number;
  /** 合并层级：0=章摘要，>0=合并层。 */
  level: number;
  created: string;
  updated: string;
}

/** 宽高是否超出解压炸弹防护上限（单边 20000，总像素由设置决定）。 */
function imageDimensionsTooLarge(
  width: number,
  height: number,
  maxPixels: number
): boolean {
  return (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    width > MAX_IMAGE_SIDE ||
    height > MAX_IMAGE_SIDE ||
    width * height > maxPixels
  );
}

/**
 * 从文件头解析图片像素尺寸（不真正解码图像），用于在解码前拦截解压炸弹。
 *
 * 支持 PNG IHDR、GIF 逻辑屏幕、JPEG SOFn、WebP VP8X/VP8/VP8L；解析不出返回 null，
 * 调用方降级为「完整解码后再校验尺寸」。
 */
export function readImageDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  const view = Buffer.from(bytes);
  const size = view.byteLength;
  // PNG：8 字节签名 + 4 字节长度 + 'IHDR' + 宽/高（大端 32 位）。
  if (size >= 24 && view.subarray(12, 16).toString('latin1') === 'IHDR') {
    return { width: view.readUInt32BE(16), height: view.readUInt32BE(20) };
  }
  // GIF：逻辑屏幕宽/高（小端 16 位，6..10 字节）。
  const gifHead = size >= 6 ? view.subarray(0, 6).toString('latin1') : '';
  if ((gifHead === 'GIF87a' || gifHead === 'GIF89a') && size >= 10) {
    return { width: view.readUInt16LE(6), height: view.readUInt16LE(8) };
  }
  // JPEG：顺序扫描 marker，取 SOFn 段里的高度/宽度（大端 16 位）。
  if (size >= 4 && view[0] === 0xff && view[1] === 0xd8) {
    let offset = 2;
    while (offset + 3 < size) {
      if (view[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = view[offset + 1]!;
      if (marker === 0xff) {
        offset += 1;
        continue;
      }
      // SOI/RSTn/TEM 没有长度字段。
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      if (marker === 0xd9) break;
      const length = view.readUInt16BE(offset + 2);
      if (length < 2) return null;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof) {
        if (offset + 9 > size) return null;
        return { width: view.readUInt16BE(offset + 7), height: view.readUInt16BE(offset + 5) };
      }
      offset += 2 + length;
    }
    return null;
  }
  // WebP：RIFF 容器里的 VP8X（扩展）/ VP8（有损）/ VP8L（无损）。
  if (
    size >= 16 &&
    view.subarray(0, 4).toString('latin1') === 'RIFF' &&
    view.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    const fourcc = view.subarray(12, 16).toString('latin1');
    if (fourcc === 'VP8X' && size >= 30) {
      return { width: view.readUIntLE(24, 3) + 1, height: view.readUIntLE(27, 3) + 1 };
    }
    if (fourcc === 'VP8 ' && size >= 30) {
      return {
        width: view.readUInt16LE(26) & 0x3fff,
        height: view.readUInt16LE(28) & 0x3fff
      };
    }
    if (fourcc === 'VP8L' && size >= 25 && view[20] === 0x2f) {
      const bits = view.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    return null;
  }
  return null;
}

/** 关系图笔记节点标题：取首个非空行，去掉 Markdown 标记；空则「未命名笔记」。 */
function noteGraphLabel(content: string): string {
  const firstLine = (content ?? '')
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return '未命名笔记';
  const plain = markdownPlainText(firstLine).trim();
  return plain || '未命名笔记';
}

interface BacklinkCandidateRow {
  id: string;
  document_id: string;
  document_name: string | null;
  page: number | null;
  content: string | null;
  created: string | null;
  rowid: number;
}

/** 引用关系图缓存条目：完整节点（已按度数排序）/边/悬空数/节点索引。 */
interface CachedReferenceGraph {
  builtAt: number;
  nodes: ReferenceGraphNode[];
  edges: ReferenceGraphEdge[];
  unresolved: number;
  nodeById: Map<string, ReferenceGraphNode>;
}

// 题录 XMP 字段读取/DOI 抽取的唯一实现在 ./pdf-metadata.ts；PDF 解析在 ./pdf-worker.ts。

export class DuplicateImportError extends Error {
  readonly candidates: ImportDuplicateCandidate[];
  readonly canOverride: boolean;

  constructor(candidates: ImportDuplicateCandidate[], canOverride: boolean) {
    super('文献库中已有相同或高度相似的文献');
    this.name = 'DuplicateImportError';
    this.candidates = candidates;
    this.canOverride = canOverride;
  }
}

// Zotero 附件变更错误类型随文献域搬到 ./store/documents.ts；这里只做 re-export，
// server.ts / 测试仍从 './store.js' 取同一个类（instanceof 语义不变）。
export { AttachmentChangedError } from './store/documents.js';

/** 索引分块口径：span/行级，1000 步长、1200 窗口。 */

/**
 * 解析 PDF（导入/重连/快照/Zotero 路径共用）。
 *
 * 实际解析在 `pdf-worker` 的 worker 线程里跑：主线程只等结果、落库、写 FTS，
 * 解析期间事件循环不被 PDF.js 占住。返回结构、错误语义与旧主线程实现完全相同；
 * 需要取消时传 `signal`（worker 任务会被终止，并以 `PdfParseCancelledError` 失败）。
 */
export async function parsePdf(
  bytes: Uint8Array,
  options?: { signal?: AbortSignal }
): Promise<ParsedPdf> {
  return parsePdfOffMainThread(bytes, options);
}

function makeSnippet(text: string, query: string, radius = 80): string {
  const index = text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
  if (index < 0) return text.slice(0, radius * 2);
  const start = Math.max(0, index - radius);
  const end = Math.min(text.length, index + query.length + radius);
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

function makeFtsQuery(query: string): string {
  const terms = query
    .trim()
    .split(/\s+/)
    .map((term) => term.replace(/"/g, '""'))
    .filter(Boolean)
    .map((term) => `"${term}"`);
  return terms.join(' OR ');
}

/** 导入进度（粗粒度阶段；解析 PDF 期间百分比不逐页变化）。 */
export interface ImportProgress {
  stage: 'reading' | 'hashing' | 'parsing' | 'writing' | 'done';
  percent: number;
}

/** 用户在解析完成后、写入数据库前取消导入。 */
export class ImportCancelledError extends Error {
  constructor() {
    super('导入已取消');
    this.name = 'ImportCancelledError';
  }
}

/**
 * Zotero 文献导入结果。
 *
 * 只有本次调用按 `zotero.sync_preserve_local_title` 开关**确实保留了本地标题**时，
 * 才附带 `localTitlePreserved: true`；其余情况与 `DocumentDetail` 完全一致，
 * 不给直接打开附件等普通导入响应增加无意义字段。
 */
export interface ZoteroDocumentImportResult extends DocumentDetail {
  localTitlePreserved?: boolean;
  /**
   * 本次导入无法确认「同一附件换身份」还是「同一条目的另一份附件」时给出的如实提示。
   *
   * 只在旧记录没有 `external_key`、却按 `zotero_item_key` 命中同一行时出现；
   * 调用方（collection 同步）应把它写进报告 warnings，不要静默吞掉。
   */
  warning?: string;
}

/**
 * 迁移前 schema 快照（`migration-backups/reader-before-v<数字>-<时间戳>.sqlite3`）的保留份数。
 *
 * 每份是 VACUUM INTO 出的完整库副本（真实库约 7 MiB），不设上限会随每次升级累积成几十 MB。
 * 数值集中定义在这里：单测与维护者的本地迁移验证脚本都从源码读取，避免多处各写一份。
 * 计入本次刚生成的那份；迁移成功后只保留最近 N 份，更早的自动删除。
 */
export const CURRENT_SCHEMA_VERSION = 63;

export const MIGRATION_BACKUP_KEEP = 3;

/**
 * 只识别自动生成的迁移快照名。
 *
 * 必须是 `reader-before-v<数字>-<非空后缀>.sqlite3`；`migration-backups/` 是普通目录，
 * 用户可能手动放进去其它文件，不符合该模式的一律不参与保留策略、也绝不删除。
 */
const MIGRATION_BACKUP_NAME = /^reader-before-v(\d+)-(.+)\.sqlite3$/;

function isMigrationBackupName(name: string): boolean {
  return MIGRATION_BACKUP_NAME.test(name);
}

/** 取快照名里的时间戳部分；不属于自动命名格式时退回整个名字，保证排序确定。 */
function migrationBackupStamp(name: string): string {
  return MIGRATION_BACKUP_NAME.exec(name)?.[2] ?? name;
}

/**
 * 快照「新 → 旧」排序：文件名里的时间戳是生成时的 ISO 时间（':'/'.' 已替换为 '-'），
 * 可直接按字符串比较，不依赖文件 mtime，也不受版本号位数影响（v9/v10 不会排错）。
 */
function compareMigrationBackupsNewestFirst(a: string, b: string): number {
  const stampA = migrationBackupStamp(a);
  const stampB = migrationBackupStamp(b);
  if (stampA !== stampB) return stampA < stampB ? 1 : -1;
  // 时间戳相同（理论上不会发生）：按完整文件名倒序，保证排序稳定。
  return a < b ? 1 : a > b ? -1 : 0;
}

/**
 * `reading_tasks` 表里翻译任务进度行的 key 前缀（`translation-job:<documentId>`）。
 *
 * 该表由阅读任务与翻译任务共用：问答/跨文献任务的 `task` 是无前缀 UUID，翻译任务用本前缀。
 * `listReadingTasks` 默认不按前缀过滤（保持既有返回结构），需要严格只取问答任务时由调用方
 * 传 `{ kind: 'reading' }`。
 */
const TRANSLATION_JOB_TASK_PREFIX = 'translation-job:';

export interface StoreOptions {
  /**
   * 应用进程专用：打开数据库后持 SQLite 独占锁，阻止同账号下的第二个 SQLite 连接并发读写。
   * 测试与离线脚本默认关闭（它们需要直接开库核对数据）；只有 Core 入口传 true。
   */
  exclusiveLock?: boolean;
}

export interface ChatTurnArtifactInput {
  id: string;
  documentId: string;
  sessionId: string;
  parentId?: string;
  qualityLevel: number;
  question: string;
  answer: string;
  responseJson: string;
  documentVersion: string;
}

export interface ChatTurnArtifactRecord {
  id: string;
  documentId: string;
  sessionId: string;
  parentId: string | null;
  version: number;
  qualityLevel: number;
  question: string;
  answer: string;
  responseJson: string;
  documentVersion: string;
  created: string;
}

export interface ReadingNoteInput {
  id: string;
  documentId: string;
  /** 产生这条记录的问答会话；删除会话时按它清理（空串 = 无法归属的旧记录/无会话请求）。 */
  sessionId?: string;
  unitId: string;
  unitKind: 'document' | 'section' | 'page' | 'paragraph';
  pageStart: number;
  pageEnd: number;
  documentVersion: string;
  noteJson: string;
  evidenceJson: string;
}

export interface ReadingNoteRecord extends ReadingNoteInput {
  created: string;
  updated: string;
}

export class Store {
  readonly dataDir: string;
  readonly papersDir: string;
  private readonly db: DatabaseSync;
  private readonly instanceLockPath: string;
  private readonly exclusiveLock: boolean;
  private instanceLockDb: DatabaseSync | null = null;
  /**
   * 版面解析缓存（进程内 LRU，最多 8 篇）。
   *
   * PDF 解析是整篇最贵的操作；页数据/引用/目录/翻译请求都复用同一份解析结果。
   * 键是文件路径 + size:mtime，relink 换文件后自然失效；缓存的是**原始文本层**，
   * OCR 合并在 `mergeOcrLayout` 里按当前 page_edits 重新做（不写回缓存）。
   */
  private readonly layoutCache = new Map<string, { stamp: string; layout: PdfLayout }>();
  /**
   * 内容块/章节识别缓存（进程内 LRU，最多 8 篇）。
   *
   * 识别本身是纯函数、从版面重算，但一篇几百页的文献每次请求都重算不划算；
   * 键含 `structureStamp`（文件 size:mtime + 页遮罩版本），换文件或改遮罩自然失效。
   * 不写数据库：版面已持久化，重算结果确定，没必要再存一份块文本。
   */
  private readonly blocksCache = new Map<string, { stamp: string; blocks: DocumentBlocks }>();
  /** 章节索引片段缓存（派生自内容块；键 = 文献 + 结构版本 + 切片参数）。 */
  /** 页遮罩重建进度（内存态，用于状态接口；不持久化）。 */
  private readonly maskJobs = new Map<
    string,
    { state: 'idle' | 'rebuilding' | 'ready' | 'failed'; done: number; total: number; error?: string }
  >();
  /** 重建进行中又收到的规则变更：页集合并到下一轮，不并行跑两份。 */
  private readonly maskPending = new Map<string, Set<number>>();
  /**
   * 完整引用关系图缓存（分页只切这一份，避免每次翻页重扫全库）。
   * TTL 2 秒；任何影响节点/边/悬空统计的写操作都会调用 invalidateReferenceGraphCache。
   */
  private referenceGraphCache: CachedReferenceGraph | null = null;
  private static readonly REFERENCE_GRAPH_CACHE_TTL_MS = 2000;
  /**
   * 关系图全量模式一次返回的节点硬上限（默认 5000，超过则退回分页并标注 truncated）。
   * 用 static 字段而非 const，便于测试按需调小后覆盖超限分支。
   */
  static MAX_ALL_NODES = REFERENCE_GRAPH_ALL_NODE_LIMIT;
  /**
   * 后台资源索引重建器（任务状态 job / running 与其状态机都在 NoteAssetReindexer 里，
   * 本类不再持有；懒创建，构造它不会启动任何任务）。
   */
  private noteAssetReindexerInstance: NoteAssetReindexer | null = null;
  /** 上一次非正常关闭后启动时 `quick_check` 的结果；仅用于诊断/测试。 */
  private lastIntegrityCheckResult: string | null = null;
  /**
   * 笔记域修订号：create/update/delete/restore/purge、批量操作、文件夹与标签写入后 +1。
   * 界面通过 `GET /notes/events` 订阅；任意事件都可视作“可能已变化”的刷新信号。
   */
  private notesRevision = 0;
  /** 笔记域变更订阅者（进程内 SSE 连接）；只做通知，不参与写入事务。 */
  private readonly notesChangeListeners = new Set<(event: NotesChangeEvent) => void>();
  /** 最近一次数据库写入时间（由代理后的 db 自动更新）；看门狗据此判断"空闲"。 */
  private lastWriteActivityAt = 0;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private watchdogSnapshot: { size: number; mtimeMs: number; walSize: number; walMtimeMs: number } | null = null;
  private tamperSuspected = false;
  private lastWatchdogResult: string | null = null;

  constructor(dataDir: string, options: StoreOptions = {}) {
    this.dataDir = dataDir;
    this.exclusiveLock = options.exclusiveLock === true;
    this.papersDir = path.join(dataDir, 'papers');
    this.instanceLockPath = path.join(dataDir, '.instance-lock.sqlite3');
    mkdirSync(this.papersDir, { recursive: true });
    this.acquireInstanceLock();

    let opened: DatabaseSync | null = null;
    try {
      opened = new DatabaseSync(path.join(dataDir, 'reader.sqlite3'));
      this.db = this.instrumentDatabase(opened);
      // WAL 提升读写并发：读不被写阻塞、写仍串行；不支持时回退默认 journal（不阻断启动）。
      try {
        this.db.exec('PRAGMA journal_mode = WAL');
      } catch {
        // 文件系统/SQLite 变体不支持 WAL 时保持默认模式。
      }
      this.db.exec('PRAGMA busy_timeout = 5000');
      this.db.exec('PRAGMA foreign_keys = ON');
      // 独占锁：应用进程运行期间不让第二个 SQLite 连接读/写数据库。
      // 测试与离线脚本默认关闭；只有 Core 入口传 exclusiveLock=true。
      if (this.exclusiveLock) {
        try {
          this.db.exec('PRAGMA locking_mode = EXCLUSIVE');
        } catch {
          // 某些文件系统/变体不支持独占锁
        }
      }
    this.migrate();
    // 上次进程退出时仍在跑的后台任务：如实改判 interrupted，不自动续跑（结果与费用不可确认）。
    this.markInterruptedAgentTasks();
    this.recordStartupIntegrity();
      this.watchdogSnapshot = this.readDbFileStat();
    } catch (error) {
      try {
        opened?.close();
      } catch {
        // 忽略关闭失败
      }
      this.releaseInstanceLock();
      throw error;
    }
  }

  private acquireInstanceLock(): void {
    // 独立 SQLite 文件 + BEGIN EXCLUSIVE：由 SQLite 的 OS 文件锁保证跨进程互斥。
    // 进程崩溃/强杀时 OS 自动释放锁，不再依赖 PID 是否存活；也避免 PID 复用误判。
    let lockDb: DatabaseSync | null = null;
    try {
      lockDb = new DatabaseSync(this.instanceLockPath);
      lockDb.exec('PRAGMA busy_timeout = 0');
      lockDb.exec('BEGIN EXCLUSIVE');
      this.instanceLockDb = lockDb;
      return;
    } catch (error) {
      try {
        lockDb?.close();
      } catch {
        // 忽略
      }
      throw new Error(
        `数据目录正在被另一个 Studianda 进程使用，或无法锁定：${this.dataDir}` +
          `（${error instanceof Error ? error.message : '未知错误'}）。` +
          '请关闭另一个实例后重试。'
      );
    }
  }

  private releaseInstanceLock(): void {
    const lockDb = this.instanceLockDb;
    this.instanceLockDb = null;
    if (!lockDb) return;
    try {
      lockDb.exec('ROLLBACK');
    } catch {
      // 事务可能已被 SQLite 关闭
    }
    try {
      lockDb.close();
    } catch {
      // 忽略关闭失败
    }
    // 锁文件保留（空库）：下次启动继续用 SQLite 文件锁，不靠删除文件清理。
  }

  close(): void {
    this.stopIntegrityWatch();
    try {
      // 先落"正常关闭"标记，再 checkpoint/关闭；写标记失败不阻断关闭。
      try {
        this.writeSchemaMeta('clean_shutdown', '1');
      } catch {
        // 数据库可能已不可写
      }
      try {
        this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } catch {
        // checkpoint 失败由 SQLite 自行恢复
      }
      this.db.close();
    } finally {
      this.releaseInstanceLock();
    }
  }

  /** 上一次非正常关闭后启动时的 `quick_check` 结果；`null` 表示上次正常关闭或首次启动。 */
  integrityOnStartup(): string | null {
    return this.lastIntegrityCheckResult;
  }

  /** 启动/停止运行期看门狗：空闲时比对数据库文件变化并跑 quick_check。 */
  startIntegrityWatch(options: { intervalMs?: number; idleMs?: number } = {}): void {
    if (this.watchdogTimer) return;
    const intervalMs = options.intervalMs ?? 5000;
    const idleMs = options.idleMs ?? 15000;
    this.watchdogSnapshot = this.readDbFileStat();
    this.watchdogTimer = setInterval(() => this.watchdogTick(idleMs), intervalMs);
    // 不阻止进程退出（Electron/Core 退出不应被定时器拖住）。
    this.watchdogTimer.unref?.();
  }

  stopIntegrityWatch(): void {
    if (!this.watchdogTimer) return;
    clearInterval(this.watchdogTimer);
    this.watchdogTimer = null;
  }

  /** 主动跑一次完整性检查（测试/诊断用）；文件在空闲期变化或 quick_check 失败都会标记篡改可疑。 */
  checkIntegrityNow(): string {
    const current = this.readDbFileStat();
    const previous = this.watchdogSnapshot;
    this.watchdogSnapshot = current;
    if (previous && this.dbFileChanged(previous, current)) this.tamperSuspected = true;
    const result = this.safeQuickCheck();
    this.lastWatchdogResult = result;
    if (result !== 'ok') this.tamperSuspected = true;
    return result;
  }

  integrityStatus(): { tamperSuspected: boolean; lastWatchdogResult: string | null } {
    return { tamperSuspected: this.tamperSuspected, lastWatchdogResult: this.lastWatchdogResult };
  }

  private safeQuickCheck(): string {
    try {
      return this.quickCheck();
    } catch (error) {
      return `quick_check_failed: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  private readDbFileStat(): { size: number; mtimeMs: number; walSize: number; walMtimeMs: number } {
    const dbPath = path.join(this.dataDir, 'reader.sqlite3');
    const walPath = `${dbPath}-wal`;
    const dbStat = existsSync(dbPath) ? statSync(dbPath) : null;
    const walStat = existsSync(walPath) ? statSync(walPath) : null;
    return {
      size: dbStat?.size ?? 0,
      mtimeMs: dbStat?.mtimeMs ?? 0,
      walSize: walStat?.size ?? 0,
      walMtimeMs: walStat?.mtimeMs ?? 0
    };
  }

  private watchdogTick(idleMs: number): void {
    // 有写入活动时视为正常；只在空闲窗口比对文件。活动期先把快照追到最新，避免把自己的写当成篡改。
    if (Date.now() - this.lastWriteActivityAt < idleMs) {
      this.watchdogSnapshot = this.readDbFileStat();
      return;
    }
    const current = this.readDbFileStat();
    const previous = this.watchdogSnapshot;
    if (previous && !this.dbFileChanged(previous, current)) return;
    this.watchdogSnapshot = current;
    if (previous) this.tamperSuspected = true;
    const result = this.safeQuickCheck();
    this.lastWatchdogResult = result;
    if (result !== 'ok') {
      this.tamperSuspected = true;
      console.error('[studianda] 看门狗：数据库完整性异常：', result);
    }
  }

  private dbFileChanged(
    previous: { size: number; mtimeMs: number; walSize: number; walMtimeMs: number },
    current: { size: number; mtimeMs: number; walSize: number; walMtimeMs: number }
  ): boolean {
    return (
      previous.size !== current.size ||
      previous.mtimeMs !== current.mtimeMs ||
      previous.walSize !== current.walSize ||
      previous.walMtimeMs !== current.walMtimeMs
    );
  }

  /**
   * 给数据库连接套一层写活动代理：
   * - 写语句（INSERT/UPDATE/DELETE/...）在 `run()` 或 `exec()` 后更新 `lastWriteActivityAt`；
   * - 读语句不更新，避免把查询噪声当成写入。
   * 看门狗据此区分"Core 自己在写"和"空闲时文件被外部改动"。
   */
  private instrumentDatabase(db: DatabaseSync): DatabaseSync {
    const touch = (): void => {
      this.lastWriteActivityAt = Date.now();
    };
    const wrapStatement = (statement: ReturnType<DatabaseSync['prepare']>, sql: string) => {
      const isWrite = /^\s*(?:INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP|VACUUM|ATTACH|DETACH)\b/i.test(
        sql
      );
      if (!isWrite) return statement;
      return new Proxy(statement, {
        get: (target, property) => {
          const value = Reflect.get(target, property, target);
          if (property === 'run' && typeof value === 'function') {
            return (...args: unknown[]) => {
              const result = value.apply(target, args);
              touch();
              return result;
            };
          }
          return typeof value === 'function' ? value.bind(target) : value;
        }
      });
    };
    return new Proxy(db, {
      get: (target, property) => {
        const value = Reflect.get(target, property, target);
        if (property === 'exec' && typeof value === 'function') {
          return (sql: string) => {
            const result = value.call(target, sql);
            touch();
            return result;
          };
        }
        if (property === 'prepare' && typeof value === 'function') {
          return (sql: string) => wrapStatement(value.call(target, sql), sql);
        }
        return typeof value === 'function' ? value.bind(target) : value;
      }
    }) as unknown as DatabaseSync;
  }

  private readSchemaMeta(key: string): string | null {
    try {
      const row = this.db
        .prepare('SELECT value FROM schema_meta WHERE key = ?')
        .get(key) as { value?: string } | undefined;
      return row?.value ?? null;
    } catch {
      return null;
    }
  }

  private writeSchemaMeta(key: string, value: string): void {
    this.db
      .prepare('INSERT OR REPLACE INTO schema_meta(key, value) VALUES (?, ?)')
      .run(key, value);
  }

  /**
   * 启动完整性门禁：上次关闭标记为 '0'（崩溃/强杀）时跑一次 `quick_check`。
   * 只记录结果，不自动修复，也不阻断启动（修复入口由 verify/repair 提供）。
   */
  private recordStartupIntegrity(): void {
    if (this.readSchemaMeta('clean_shutdown') === '0') {
      const result = this.quickCheck();
      this.lastIntegrityCheckResult = result;
      if (result !== 'ok') {
        console.error('[studianda] 数据库完整性检查未通过：', result);
      }
    }
    this.writeSchemaMeta('clean_shutdown', '0');
  }

  backupDatabase(target: string): void {
    // VACUUM INTO 生成一致性快照，避免直接复制正在写入的 SQLite 文件。
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    this.db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  }

  diagnosticCounts(): Record<string, number> {
    const tables = [
      'documents',
      'annotations',
      // 45：批注合并记录与关系边；诊断包里能看到合并/关联过的条数。
      'annotation_merges',
      'annotation_links',
      'notes',
      'settings',
      'chunks',
      'translation_pages',
      'translation_segments',
      // 40：翻译任务快照（覆盖/失败统计），诊断包里带上便于排查中断任务。
      'translation_jobs',
      'page_edits',
      'ocr_pages',
      'bookmarks',
      'reading_tasks',
      'chat_turn_artifacts',
      'reading_notes',
      // 39：著作分组；诊断包带上分组数与结构不一致数（启动迁移会幂等修复）。
      'works'
    ];
    const counts: Record<string, number> = {};
    for (const table of tables) {
      try {
        const row = this.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as
          | { n?: number }
          | undefined;
        counts[table] = Number(row?.n ?? 0);
      } catch {
        counts[table] = 0;
      }
    }
    counts.works_inconsistent = this.checkWorks().length;
    return counts;
  }

  quickCheck(): string {
    const rows = this.db.prepare('PRAGMA quick_check').all() as unknown as Array<{
      quick_check?: string;
    }>;
    const values = rows.map((row) => String(Object.values(row)[0] ?? '')).filter(Boolean);
    return values.length === 0 ? 'ok' : values.join('; ');
  }

  /** 未删除文献中附件文件缺失的篇数；实现见 store/documents.ts。 */
  missingDocumentFiles(): number {
    return documentDomain.missingDocumentFiles(this.db, this.documentDomainDeps);
  }

  /** 逐文档附件健康检查（缺失/不可读/大小变化）；实现见 store/documents.ts。 */
  documentHealth(): Array<{
    documentId: string;
    name: string;
    missing: boolean;
    path: string;
  }> {
    return documentDomain.documentHealth(this.db, this.documentDomainDeps);
  }

  /** 某文献的全部页边书签（按页、创建时间升序）；语义见 store/bookmarks.ts。 */
  listBookmarks(documentId: string): BookmarkRecord[] {
    return bookmarkDomain.listBookmarks(this.db, documentId);
  }

  /** 新建一条页边书签；页码范围与枚举值由书签域校验。 */
  createBookmark(documentId: string, input: CreateBookmarkInput): BookmarkRecord {
    const document = this.getDocument(documentId);
    if (!document) throw new Error('文档不存在');
    return bookmarkDomain.createBookmark(this.db, documentId, input, document.pages);
  }

  /** 更新书签样式/标签；书签不属于这篇文献时返回 null。 */
  updateBookmark(
    documentId: string,
    bookmarkId: string,
    patch: UpdateBookmarkInput
  ): BookmarkRecord | null {
    if (!this.getDocument(documentId)) return null;
    return bookmarkDomain.updateBookmark(this.db, documentId, bookmarkId, patch);
  }

  /** 删除书签；返回是否真的删掉了一条。 */
  deleteBookmark(documentId: string, bookmarkId: string): boolean {
    return bookmarkDomain.deleteBookmark(this.db, documentId, bookmarkId);
  }

  // -------------------------------------------------------------------------
  // 投稿台（schema 31）：期刊 / 稿件系列 / 投稿 / 阶段 / 提醒。
  // -------------------------------------------------------------------------

  listSubmissions(filters: submissionDomain.SubmissionFilters = {}): SubmissionListResult {
    return submissionDomain.listSubmissions(this.db, filters);
  }

  getSubmission(id: string): SubmissionRecord | null {
    return submissionDomain.getSubmission(this.db, id);
  }

  createSubmission(input: CreateSubmissionInput): SubmissionRecord {
    return submissionDomain.createSubmission(this.db, input);
  }

  updateSubmission(id: string, patch: UpdateSubmissionInput): SubmissionRecord | null {
    return submissionDomain.updateSubmission(this.db, id, patch);
  }

  deleteSubmission(id: string): boolean {
    return submissionDomain.deleteSubmission(this.db, id);
  }

  addSubmissionStage(
    submissionId: string,
    input: CreateSubmissionStageInput
  ): SubmissionRecord {
    return submissionDomain.addSubmissionStage(this.db, submissionId, input);
  }

  updateSubmissionStage(
    submissionId: string,
    stageId: string,
    patch: UpdateSubmissionStageInput
  ): SubmissionRecord | null {
    return submissionDomain.updateSubmissionStage(this.db, submissionId, stageId, patch);
  }

  deleteSubmissionStage(submissionId: string, stageId: string): SubmissionRecord | null {
    return submissionDomain.deleteSubmissionStage(this.db, submissionId, stageId);
  }

  ackSubmissionReminder(id: string): SubmissionRecord | null {
    return submissionDomain.ackSubmissionReminder(this.db, id);
  }

  snoozeSubmissionReminder(id: string, days: number): SubmissionRecord | null {
    return submissionDomain.snoozeSubmissionReminder(this.db, id, days);
  }

  listDueSubmissions(): SubmissionRecord[] {
    return submissionDomain.listDueSubmissions(this.db);
  }

  listJournals(): JournalRecord[] {
    return submissionDomain.listJournals(this.db);
  }

  listManuscripts(options: { writingId?: string } = {}): ManuscriptRecord[] {
    return submissionDomain.listManuscripts(this.db, options);
  }

  renameManuscript(
    id: string,
    title: string
  ): ManuscriptRecord | null {
    return submissionDomain.renameManuscript(this.db, id, title);
  }

  linkManuscriptWriting(manuscriptId: string, writingId: string): ManuscriptRecord | null {
    return submissionDomain.linkManuscriptWriting(this.db, manuscriptId, writingId);
  }

  deleteManuscript(id: string, cascade = false): boolean {
    return submissionDomain.deleteManuscript(this.db, id, cascade);
  }

  submissionStats(filters: submissionDomain.StatsFilters = {}): SubmissionStats {
    return submissionDomain.submissionStats(this.db, filters);
  }

  recordSubmissionOperation(input: {
    id: string;
    agentName: string;
    action: string;
    submissionId: string;
    before: SubmissionRecord;
    after: SubmissionRecord;
  }): void {
    submissionDomain.recordSubmissionOperation(this.db, input);
  }

  undoSubmissionOperation(operationId: string): SubmissionRecord | null {
    return submissionDomain.undoSubmissionOperation(this.db, operationId);
  }

  // -------------------------------------------------------------------------
  // 工作台（schema 41）：每日学习统计与待办。
  // -------------------------------------------------------------------------

  dashboardOverview(options: dashboardDomain.DashboardOptions = {}): DashboardOverview {
    return dashboardDomain.dashboardOverview(this.db, options);
  }

  recordReading(input: dashboardDomain.RecordReadingOptions): RecordReadingResult {
    return dashboardDomain.recordReading(this.db, input);
  }

  recordLearningActivity(
    input: dashboardDomain.RecordLearningActivityOptions
  ): RecordLearningActivityResult {
    return dashboardDomain.recordLearningActivity(this.db, input);
  }

  listTodos(filter: TodoFilter = 'open'): TodoListResult {
    return todoDomain.listTodos(this.db, filter);
  }

  createTodo(input: CreateTodoInput): TodoRecord {
    return todoDomain.createTodo(this.db, input);
  }

  updateTodo(id: string, patch: UpdateTodoInput): TodoRecord | null {
    return todoDomain.updateTodo(this.db, id, patch);
  }

  deleteTodo(id: string): boolean {
    return todoDomain.deleteTodo(this.db, id);
  }

  // 写作稿件（schema_version 46）：正文 + 引用标记 + 样式 id。
  listWritings(): WritingRecord[] {
    return writingDomain.listWritings(this.db);
  }

  getWriting(id: string): WritingRecord | null {
    return writingDomain.getWriting(this.db, id);
  }

  createWriting(input: CreateWritingInput): WritingRecord {
    return writingDomain.createWriting(this.db, input);
  }

  updateWriting(id: string, patch: UpdateWritingInput): WritingRecord | null {
    return writingDomain.updateWriting(this.db, id, patch);
  }

  deleteWriting(id: string): boolean {
    const deleted = writingDomain.softDeleteWriting(this.db, id);
    // 稿件里的插图引用随稿件一起释放（note_assets.ref_count → 0 后由 GC 回收文件）。
    if (deleted) {
      this.syncNoteAssetRefs('writing', id, '');
      // 投稿台的稿件系列不再指向已删除的写作稿（无外键，显式清理悬空关联）。
      submissionDomain.unlinkWriting(this.db, id);
      this.invalidateReferenceGraphCache();
    }
    return deleted;
  }

  // 语义稿件（writing v2）：文件存权威稿件，writings 表保留索引与旧稿只读备份。
  listWritingManuscripts(): ManuscriptSummary[] {
    return manuscriptDomain.listManuscripts(this.db, this.dataDir);
  }

  getWritingManuscript(id: string): ManuscriptEnvelope | null {
    return manuscriptDomain.getManuscript(this.db, this.dataDir, id);
  }

  createWritingManuscript(input: CreateManuscriptInput = {}): ManuscriptFile {
    const created = manuscriptDomain.createManuscript(this.db, this.dataDir, input);
    this.invalidateReferenceGraphCache();
    return created;
  }

  saveWritingManuscript(
    id: string,
    input: { baseRevision: number; manuscript: unknown }
  ): ManuscriptFile | null {
    const saved = manuscriptDomain.saveManuscript(this.db, this.dataDir, id, input);
    /*
     * 稿件插图存在 note-assets 里（只保留原图，不做缩略图），这里登记引用：
     * - 图片资源默认 ref_count=0，GC 会回收「无引用且超过 24h」的文件；
     * - 不登记的话，用户第二天打开稿件就会看到「图片资源缺失」。
     * 只扫 manuscript.assets 里的 studianda-asset 地址，不解析正文。
     */
    if (saved) {
      this.syncNoteAssetRefs('writing', id, JSON.stringify(saved.assets ?? []));
      this.invalidateReferenceGraphCache();
    }
    return saved;
  }

  /** 复制语义稿件为新稿件；同时 fork AI 使用账本并登记图片资源引用（失败回滚新稿）。 */
  duplicateWritingManuscript(
    id: string,
    options: DuplicateManuscriptInput = {}
  ): DuplicateManuscriptResult | null {
    const copy = manuscriptDomain.duplicateManuscript(this.db, this.dataDir, id, options);
    if (!copy) return null;
    try {
      const ledgerCopied = forkAiLedger(this.dataDir, id, copy.id);
      // 副本与原稿共享磁盘上的图片文件（内容寻址），必须把新稿件 id 也登记为引用者。
      this.syncNoteAssetRefs('writing', copy.id, JSON.stringify(copy.assets ?? []));
      this.invalidateReferenceGraphCache();
      return { manuscript: copy, ledgerCopied };
    } catch (error) {
      try {
        this.db.prepare('DELETE FROM writings WHERE id = ?').run(copy.id);
      } catch {
        // 回滚索引失败不掩盖原始错误。
      }
      try {
        rmSync(manuscriptDomain.writingDirectory(this.dataDir, copy.id), {
          recursive: true,
          force: true
        });
      } catch {
        // 尽量清理半成品目录。
      }
      throw error;
    }
  }

  /** 设置写作稿的项目归属（'' = 解除关联）；返回是否找到稿件。 */
  setWritingProject(id: string, projectId: string): boolean {
    const target = (projectId ?? '').trim();
    if (target && !this.getProject(target)) throw new Error('项目不存在');
    const ok = manuscriptDomain.setManuscriptProject(this.db, id, target);
    if (ok) {
      this.db
        .prepare("DELETE FROM project_items WHERE item_kind = 'writing' AND item_id = ? AND project_id <> ?")
        .run(id, target);
    }
    return ok;
  }

  /** 列出关联到指定项目的写作稿摘要。 */
  listWritingManuscriptsByProject(projectId: string): ManuscriptSummary[] {
    return manuscriptDomain.listManuscriptsByProject(this.db, this.dataDir, projectId);
  }

  /** 来源笔记 / 灵感反向查出的写作稿件。 */
  listWritingManuscriptsBySourceNote(noteId: string): ManuscriptSummary[] {
    return manuscriptDomain.listManuscriptsBySourceNote(this.db, this.dataDir, noteId);
  }

  // 稿件文件夹（writings + external_writings 的 folder_path）。
  listWritingFolders(): WritingFolderRecord[] {
    return workspaceFolderDomain.listWritingFolders(this.db);
  }

  createWritingFolder(path: string): WritingFolderRecord {
    return workspaceFolderDomain.createWritingFolder(this.db, path);
  }

  renameWritingFolder(from: string, to: string): { ok: boolean } {
    return workspaceFolderDomain.renameWritingFolder(this.db, from, to);
  }

  deleteWritingFolder(path: string): { ok: boolean } {
    return workspaceFolderDomain.deleteWritingFolder(this.db, path);
  }

  setWritingFolder(id: string, folderPath: string): boolean {
    return workspaceFolderDomain.setWritingFolder(this.db, id, folderPath);
  }

  setExternalWritingFolder(id: string, folderPath: string): boolean {
    return workspaceFolderDomain.setExternalWritingFolder(this.db, id, folderPath);
  }

  // 项目内部文件夹与置顶：只保存关联项的归类/置顶，不改条目内容与项目归属。
  listProjectFolders(projectId: string): ProjectFolderRecord[] {
    return workspaceFolderDomain.listProjectFolders(this.db, projectId);
  }

  createProjectFolder(projectId: string, path: string): ProjectFolderRecord {
    return workspaceFolderDomain.createProjectFolder(this.db, projectId, path);
  }

  renameProjectFolder(projectId: string, from: string, to: string): { ok: boolean } {
    return workspaceFolderDomain.renameProjectFolder(this.db, projectId, from, to);
  }

  deleteProjectFolder(projectId: string, path: string): { ok: boolean } {
    return workspaceFolderDomain.deleteProjectFolder(this.db, projectId, path);
  }

  setProjectItemMeta(
    projectId: string,
    kind: ProjectItemKind,
    itemId: string,
    patch: ProjectItemMetaInput
  ): { ok: boolean } {
    return workspaceFolderDomain.setProjectItemMeta(this.db, projectId, kind, itemId, patch);
  }

  /**
   * 由独立笔记或灵感生成写作稿件：保留原笔记/灵感，不写伪迁移史；继承项目归属并记录来源。
   * 内容用旧 Markdown → 语义块迁移器转换（可靠子集；不支持语法按原文保留）。
   */
  createWritingManuscriptFromNote(
    noteId: string,
    input: { title?: string } = {}
  ): ManuscriptFile | null {
    const note = this.getNote(noteId) as
      | { id: string; content: string; documentId?: string; projectId?: string; kind?: string }
      | null;
    if (!note) return null;
    if (note.documentId) throw new Error('只能把独立笔记或灵感转为写作稿件');
    if (note.kind && note.kind !== 'idea' && note.kind !== 'note') {
      throw new Error('这条记录不能转为写作稿件');
    }
    const firstLine = note.content
      .split(/\r?\n/)
      .map((line) => line.replace(/^[#>*\-\s\d.、]+/, '').trim())
      .find(Boolean);
    const title = (input.title?.trim() || firstLine?.slice(0, 80) || '未命名稿件').slice(0, 200);
    const now = new Date().toISOString();
    const converted = migrateLegacyWriting({
      id: randomUUID(),
      title,
      styleId: '',
      body: note.content ?? '',
      created: now,
      updated: now
    }).manuscript;
    delete converted.migratedFrom;
    converted.aiStatement = null;
    const created = manuscriptDomain.createManuscript(this.db, this.dataDir, {
      title,
      projectId: note.projectId ?? '',
      sourceNoteId: note.id
    });
    return this.saveWritingManuscript(created.id, {
      baseRevision: created.revision,
      manuscript: {
        ...converted,
        id: created.id,
        revision: created.revision,
        createdAt: created.createdAt,
        updatedAt: created.updatedAt
      }
    });
  }

  /** 仅改写作稿标题（例如从投稿台同步系列名）；revision+1 保证并发保存能感知变化。 */
  renameWritingManuscript(id: string, title: string): ManuscriptFile | null {
    const renamed = manuscriptDomain.renameManuscriptTitle(this.db, this.dataDir, id, title);
    if (renamed) this.invalidateReferenceGraphCache();
    return renamed;
  }

  /** 外部写作（本地 Word 链接）：列表 / 新增链接 / 取消链接 / 从本应用新建空白 docx。 */
  listExternalWritings(): ExternalWritingRecord[] {
    return externalWritingDomain.listExternalWritings(this.db);
  }

  linkExternalWriting(input: LinkExternalWritingInput): ExternalWritingRecord {
    const projectId = typeof input?.projectId === 'string' ? input.projectId.trim() : '';
    if (projectId && !this.getProject(projectId)) throw new Error('项目不存在');
    return externalWritingDomain.linkExternalWriting(this.db, { ...input, projectId });
  }

  createExternalWord(input: CreateExternalWordInput): ExternalWritingRecord {
    const { filePath } = externalWritingDomain.validateNewWordPath(input?.filePath);
    const projectId = typeof input?.projectId === 'string' ? input.projectId.trim() : '';
    if (projectId && !this.getProject(projectId)) throw new Error('项目不存在');
    const title =
      typeof input?.title === 'string' && input.title.trim()
        ? input.title.trim().slice(0, 200)
        : path.basename(filePath, path.extname(filePath)).trim() || '未命名 Word 稿件';
    const bytes = buildBlankDocx(title);
    writeFileSync(filePath, bytes);
    return externalWritingDomain.recordCreatedExternalWord(this.db, filePath, {
      title,
      projectId
    });
  }

  unlinkExternalWriting(id: string): boolean {
    const ok = externalWritingDomain.unlinkExternalWriting(this.db, id);
    if (ok) {
      this.db
        .prepare("DELETE FROM project_items WHERE item_kind = 'external-writing' AND item_id = ?")
        .run(id);
    }
    return ok;
  }

  setExternalWritingProject(id: string, projectId: string): ExternalWritingRecord | null {
    const target = (projectId ?? '').trim();
    if (target && !this.getProject(target)) throw new Error('项目不存在');
    const updated = externalWritingDomain.setExternalWritingProject(this.db, id, target);
    if (updated) {
      // 换了项目就旧项目里的文件夹/置顶归属作废；留在原项目则保留。
      this.db
        .prepare(
          "DELETE FROM project_items WHERE item_kind = 'external-writing' AND item_id = ? AND project_id <> ?"
        )
        .run(id, target);
    }
    return updated;
  }

  /** 文献的常用析出条目（序言/章节等）：列表 / 读取 / 新建 / 更新 / 删除。 */
  listCitationParts(documentId: string): SavedCitationPart[] {
    return citationPartsDomain.listCitationParts(this.db, documentId);
  }

  getCitationPart(documentId: string, id: string, includeDeleted = false): SavedCitationPart | null {
    return citationPartsDomain.getCitationPart(this.db, documentId, id, includeDeleted);
  }

  createCitationPart(documentId: string, part: unknown): SavedCitationPart {
    return citationPartsDomain.createCitationPart(this.db, documentId, part);
  }

  updateCitationPart(documentId: string, id: string, part: unknown): SavedCitationPart | null {
    return citationPartsDomain.updateCitationPart(this.db, documentId, id, part);
  }

  deleteCitationPart(documentId: string, id: string): boolean {
    return citationPartsDomain.deleteCitationPart(this.db, documentId, id);
  }

  /**
   * 旧库升级前的 schema 快照（VACUUM INTO）。
   * 备份失败必须中止迁移：宁可让用户重试，也不要无备份地改库。
   * 返回本次快照的绝对路径；保留上限的清理在迁移成功之后由 pruneMigrationBackups 处理。
   */
  private backupBeforeMigration(previousVersion: number): string {
    const folder = path.join(this.dataDir, 'migration-backups');
    mkdirSync(folder, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = path.join(folder, `reader-before-v${previousVersion}-${stamp}.sqlite3`);
    this.backupDatabase(target);
    return target;
  }

  /**
   * 迁移**成功之后**的快照保留清理：`migration-backups/` 只保留最近
   * MIGRATION_BACKUP_KEEP 份迁移快照（含本次刚生成的那份），更早的删除。
   *
   * 约束（任何一条都不能放松）：
   * - 只认 `reader-before-v<数字>-*.sqlite3`；同目录里用户手动放的其它文件不碰。
   * - 本次刚生成的快照无条件保留：即使按时间排序它不在前 N 份里也不删。
   * - 清理失败只写错误日志，绝不抛错影响启动；旧快照最多多留几份。
   * - 必须在迁移成功路径上调用：迁移失败时快照是唯一救命稻草，不能清理。
   */
  private pruneMigrationBackups(currentBackupPath: string | null): void {
    const folder = path.join(this.dataDir, 'migration-backups');
    try {
      if (!existsSync(folder)) return;
      const currentName = currentBackupPath ? path.basename(currentBackupPath) : '';
      const snapshots = readdirSync(folder, { withFileTypes: true })
        .filter((entry) => entry.isFile() && isMigrationBackupName(entry.name))
        .map((entry) => entry.name)
        .sort(compareMigrationBackupsNewestFirst);
      // 先放入本次快照，再按「新 → 旧」补足到 N 份；其余全部删除。
      const keep = new Set<string>();
      if (currentName && snapshots.includes(currentName)) keep.add(currentName);
      for (const name of snapshots) {
        if (keep.size >= MIGRATION_BACKUP_KEEP) break;
        keep.add(name);
      }
      for (const name of snapshots) {
        if (keep.has(name)) continue;
        rmSync(path.join(folder, name), { force: true });
      }
    } catch (error) {
      // 清理失败不影响启动；错误日志本身写失败也会被 appendErrorLog 内部吞掉。
      appendErrorLog(this.dataDir, 'migration:prune-backups', error);
    }
  }

  private migrate(): void {
    // 迁移前的 schema 版本：决定是否需要回填 10 新增的 note_assets/refs。
    let previousVersion = 0;
    try {
      const row = this.db
        .prepare("SELECT value FROM schema_meta WHERE key = 'schema_version'")
        .get() as { value?: string } | undefined;
      previousVersion = Number(row?.value ?? 0) || 0;
    } catch {
      previousVersion = 0;
    }
    // 备份必须在 BEGIN 之前（VACUUM INTO 不能在事务内执行）。
    // 20：基线新增全书摘要缓存 + 选区冻结快照（selection_snapshots）。
    // 21：notes/annotations 新增内容来源 origin（AI 生成标记不再只靠正文文本判断）。
    // 22：新增逻辑项目 projects + 项目文献链接 project_documents（不绑目录，文献仍全局唯一）。
    // 23：新增跨文献语料会话 corpus_sessions + 范围快照 corpus_session_documents（只建表，
    //     消息复用 messages 的 session_id；document_chat_sessions 主键与语义不变）。
    // 24：messages 新增 scope_kind（'document' | 'corpus'，把跨篇消息的空串 document_id 哨兵
    //     变成显式语义）与 audit_summary（审计摘要 JSON：缺证/原文已变更/越界引用等只存计数，
    //     不存正文/完整响应）。旧消息默认 scope_kind='document'、audit_summary=NULL。
    // 25：corpus_sessions 新增 source_project_id / source_project_name（来源项目快照；项目删除后
    //     id 允许悬空、不建外键，name 存建会话时的项目名）。都只是加列，不重建表。
    // 26：documents 新增 metadata_source（题录来源；''=未知，读取接口返回 null）、
    //     zotero_item_key（Zotero 顶层条目 key，collection 增量同步按它就地更新）、
    //     zotero_collection_key（最近同步的 collection）、zotero_missing（Zotero 侧已删除标记，
    //     只标记不删本地文献）。都只是加列 + 一个索引，不重建表、不动旧行。
    // 27：清空历史遗留表 platform_connections（旧版本存过平台 API Key 的 DPAPI 密文）。
    //     当前代码零读零写；保留表结构以防旧版本回滚后报 "no such table"，只 DELETE 所有行。
    // 28：notes.agent_name / annotations.agent_name（谁写的：用户空串、agent 记 clientInfo.name）；
    //     新增 agent_grants / agent_operations 两张表（P1 写操作与撤销快照；当前只建表）。
    // 29：新增 ocr_pages（逐页 OCR 覆盖的持久记录，「这本识别过多少页」在重启后仍然有效）；
    //     首次建立时从 page_edits 里已有的 OCR 行回填一次，老用户升级后立刻能看到已有覆盖。
    // 30：新增 bookmarks（页边书签，同页可多条；随文献删除/清空数据清理）。
    // 31：新增投稿台（manuscripts / journals / submissions / submission_stages / submission_operations）。
    // 32：新增 chat_turn_artifacts（阅读对话中间材料/回答版本；TTL、容量与文档版本失效）。
    // 33：新增 reading_notes（阅读笔记/证据缓存）。
    // 34：submission_stages 新增 expected_on（阶段预计完成日期；旧投稿级 expected_on 回填到
    //     当前阶段后只作缓存）。
    // 35：reading_notes 新增 session_id（记录产生它的问答会话；删除会话时连带清理）。
    // 36：documents 新增 year / issue（发表年份与期数；只加列，默认空串）。
    // 37：documents 新增 volume / page_range（卷号与文献页码；只加列，默认空串）。
    // 38：翻译回归。新增 translation_anchors（原文锚点，只增不删）与
    //     translation_revisions（不可变译文修订）；translation_segments/pages 补锚点、
    //     目标语言、修订 id、状态与 bbox/行框；annotations/notes 补译文绑定快照列。
    // 39：文献版本分组。新增 works（同一著作的多个版本/译本；只存主版本指针，不存题录）
    //     与 documents.work_id / version_label；只加表加列，不动旧行（旧数据等价「未分组」）。
    //     启动时幂等修复结构不一致（成员 <2 / 主版本不在组内 / 悬空 work_id），只解散分组、不删文献。
    // 40：翻译任务落库。新增 translation_jobs（document_id 唯一），保存目标语言、状态、
    //     total/done/failed/skipped、当前页、错误与配置摘要；启动时把上次残留的 running
    //     如实改判 interrupted（不自动重放结果未确认的收费请求），供界面「继续翻译」。
    // 41：工作台。新增 todos（本地待办）与 reading_minutes（阅读时长按「本地日 + 文献」累加，
    //     工作台热力图/连续天数用它；只存聚合秒数，不存逐次心跳明细）。只建表，无回填。
    // 42（不提升 schema_version）：note_assets 补 ai_source（图片元数据里的 AI 生成/合成
    //     来源快照，只读检测、不删改原图标识）。补列幂等，旧行保持 NULL，由读取接口
    //     按需检测补写；因此不需要版本号迁移块，也就不会影响既有迁移测试的版本断言。
    // 43：灵感记录。notes 补 kind（note/idea）、idea_status 与 idea_converted（旧版转出目标）。
    //     只加列 + 一个索引，旧行由列默认值覆盖。
    // 44：灵感升级为“论文资源/选题”。补 idea_project_id（关联项目）；处理状态改为
    //     inbox/developing/adopted/shelved，旧 sorted→developing、converted→adopted。
    // 45：批注多段与关系。annotations 补 segments / merged_into / merge_id（一条批注的
    //     多个原文区间、被并入的目标与合并记录），新增 annotation_merges（撤销合并用的
    //     目标快照）与 annotation_links（两条批注之间的对称关系边）。只加列加表，旧批注
    //     保持单段兼容（segments 空串时按 page/rects/quote 合成）。
    // 48：内置助手会话历史。新增 chat_sessions/chat_messages（消息正文 + meta_json），
    //     由渲染层双写，作为「跨会话记忆」的持久化真源；SCHEMA_SQL 建表，无需回填。
    // 50：题录责任者。documents 补 creators_json（作者/编辑/译者/贡献者/审稿人的
    //     JSON 列表）；旧行按 author 文本回填一次（schema_meta 标记，幂等），
    //     author 列继续做列表/搜索/查重的去规范化副本，不重建表。
    // 51：图书出版地。documents 补 publisher_place（GB/T 7714 图书类参考文献的
    //     「出版地: 出版社」；期刊不用）。只加列，旧行默认空串，渲染时省略不报错。
    // 52：写作台联动。manuscripts（投稿台的稿件系列）补 writing_id 关联语义写作稿；
    //     writings 索引补 project_id / source_note_id；新增 learning_minutes（写作稿、
    //     结构拆解条目/模型、独立笔记、研究助手会话的学习时长，按日+类型+目标累计）。
    // 53：外部写作。新增 external_writings（本地 Word 链接：路径 + 标题 + 可选项目），
    //     只保存路径，不复制/上传用户文档；取消链接软删记录、不删本地文件。
    // 54：文献常用析出条目 document_citation_parts（引用实例的 part 可保存复用）。
    // 55：论证建模 P1（探索性最小切片，实例层）。新增 argument_records（一篇一条
    //     JSON 记录，含锚定原文的环节/命题/材料/问题）；不建簇/路线/取用表。
    //     旧库无回填；只含 CREATE IF NOT EXISTS，无需额外迁移步骤。
    // 56：论证建模 P2（探索性）。新增 argument_clusters / argument_cluster_members /
    //     argument_cluster_log（环节类型簇的候选/受控、成员、演化日志）；只含建表，无回填。
    // 57：论证建模 P3（探索性）。新增 argument_routes（论证路线候选/发布/质量等级）；
    //     只含建表，无回填；路线尚不接入 agent。
    // 58：论证建模健壮性。新增 argument_tasks（任务持久化/中断标记）与
    //     argument_record_history（重新抽取归档）；只含建表，无回填。
    // 59：论证 P3 收口。新增 argument_route_history（路线每次更新前归档旧版）；只含建表，无回填。
    // 60：论证 P3 质量验证。新增 argument_route_evaluations（留出/质量/库主采纳记录，按内容指纹绑定）；
    //     只含建表，无回填。
    // 61：论证 P3/G8 评估闭环。argument_route_evaluations 补 report_id/evidence_source；
    //     新增 argument_route_validation_reports（自动验证报告 + 库主复核状态，绑定内容指纹）。
    // 62：长文分段抽取恢复。新增 argument_extract_checkpoints（已完成分段/计划检查点，仅 extract 任务；
    //     不通过公开 task 状态 API 暴露；完成/失败后删除，旧 running 无 checkpoint 仍标 failed）。
    // 63：长文超时自适应再切分与可恢复失败。argument_tasks 补 resumable/adaptive_splits（仅计数/标志），
    //     argument_extract_checkpoints 补 root_plan_json/pending_json/adaptive_json（待完成叶子/父子预算树）。
    const currentVersion = CURRENT_SCHEMA_VERSION;
    // 本次升级生成的快照路径；迁移成功后据此清理旧快照并保证这一份不被删。
    let migrationBackupPath: string | null = null;
    if (previousVersion > 0 && previousVersion < currentVersion) {
      migrationBackupPath = this.backupBeforeMigration(previousVersion);
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
    this.db.exec(SCHEMA_SQL);

    // schema 42 的补列（不提升 schema_version）：note_assets.ai_source 幂等补齐；
    // NULL = 尚未检测，'' = 已检测无标识，JSON = { sources, producer }。
    const noteAssetColumns = new Set(
      (this.db.prepare('PRAGMA table_info(note_assets)').all() as unknown as Array<{
        name: string;
      }>).map((column) => column.name)
    );
    if (!noteAssetColumns.has('ai_source')) {
      this.db.exec('ALTER TABLE note_assets ADD COLUMN ai_source TEXT');
    }

    // schema 61：旧库的路线评估表补充报告引用/证据来源列（新库建表时已包含）。
    const argumentEvalColumns = new Set(
      (this.db.prepare('PRAGMA table_info(argument_route_evaluations)').all() as unknown as Array<{
        name: string;
      }>).map((column) => column.name)
    );
    if (argumentEvalColumns.size > 0 && !argumentEvalColumns.has('report_id')) {
      this.db.exec('ALTER TABLE argument_route_evaluations ADD COLUMN report_id INTEGER');
    }
    if (argumentEvalColumns.size > 0 && !argumentEvalColumns.has('evidence_source')) {
      this.db.exec("ALTER TABLE argument_route_evaluations ADD COLUMN evidence_source TEXT NOT NULL DEFAULT 'manual'");
    }

    // schema 63：旧任务/检查点表补自适应与可恢复状态列（新库建表时已包含）。
    const argumentTaskColumns = new Set(
      (this.db.prepare('PRAGMA table_info(argument_tasks)').all() as unknown as Array<{ name: string }>).map(
        (column) => column.name
      )
    );
    if (argumentTaskColumns.size > 0 && !argumentTaskColumns.has('resumable')) {
      this.db.exec('ALTER TABLE argument_tasks ADD COLUMN resumable INTEGER NOT NULL DEFAULT 0');
    }
    if (argumentTaskColumns.size > 0 && !argumentTaskColumns.has('adaptive_splits')) {
      this.db.exec('ALTER TABLE argument_tasks ADD COLUMN adaptive_splits INTEGER NOT NULL DEFAULT 0');
    }
    const argumentCheckpointColumns = new Set(
      (this.db.prepare('PRAGMA table_info(argument_extract_checkpoints)').all() as unknown as Array<{ name: string }>).map(
        (column) => column.name
      )
    );
    if (argumentCheckpointColumns.size > 0 && !argumentCheckpointColumns.has('root_plan_json')) {
      this.db.exec("ALTER TABLE argument_extract_checkpoints ADD COLUMN root_plan_json TEXT NOT NULL DEFAULT ''");
    }
    if (argumentCheckpointColumns.size > 0 && !argumentCheckpointColumns.has('pending_json')) {
      this.db.exec("ALTER TABLE argument_extract_checkpoints ADD COLUMN pending_json TEXT NOT NULL DEFAULT '[]'");
    }
    if (argumentCheckpointColumns.size > 0 && !argumentCheckpointColumns.has('adaptive_json')) {
      this.db.exec("ALTER TABLE argument_extract_checkpoints ADD COLUMN adaptive_json TEXT NOT NULL DEFAULT '[]'");
    }

    // schema_version 43：notes 补 kind / idea_status / idea_converted（灵感记录）。
    // 只加列，旧行由默认值等价「普通笔记」；幂等，重复启动无副作用。
    const ideaNoteColumns = new Set(
      (this.db.prepare('PRAGMA table_info(notes)').all() as unknown as Array<{
        name: string;
      }>).map((column) => column.name)
    );
    if (!ideaNoteColumns.has('kind')) {
      this.db.exec("ALTER TABLE notes ADD COLUMN kind TEXT NOT NULL DEFAULT 'note'");
    }
    if (!ideaNoteColumns.has('idea_status')) {
      this.db.exec("ALTER TABLE notes ADD COLUMN idea_status TEXT NOT NULL DEFAULT ''");
    }
    if (!ideaNoteColumns.has('idea_converted')) {
      this.db.exec("ALTER TABLE notes ADD COLUMN idea_converted TEXT NOT NULL DEFAULT ''");
    }
    if (!ideaNoteColumns.has('idea_project_id')) {
      this.db.exec("ALTER TABLE notes ADD COLUMN idea_project_id TEXT NOT NULL DEFAULT ''");
    }
    // 44：灵感处理状态改版（旧版 sorted/converted 映射到 developing/adopted）。幂等。
    this.db.exec(
      "UPDATE notes SET idea_status = CASE idea_status " +
        "WHEN 'sorted' THEN 'developing' WHEN 'converted' THEN 'adopted' ELSE idea_status END " +
        "WHERE kind = 'idea'"
    );
    this.db.exec(
      'CREATE INDEX IF NOT EXISTS note_kind_status ON notes(kind, idea_status)'
    );

    // schema_version 40：上次进程退出/崩溃时还在跑的翻译任务如实改判 interrupted。
    // 幂等、每次启动都执行；不续跑也不重放——结果未确认的收费请求只能等用户显式
    // 「继续翻译」，由非 force 续跑只补缺失/为空的段。
    translationDomain.markRunningTranslationJobsInterrupted(this.db, new Date().toISOString());

    // schema_version 27：清空 platform_connections 里的历史 API Key 密文。
    // 该表当前代码零读零写（migrateLegacy 也不再复制旧库的该表），保留空表只为兼容回滚。
    // 无条件 DELETE 而非 `if (previousVersion < 27)`：每次启动都幂等执行，也能兜住
    // “版本号已是 27 但表里仍有旧行”的半迁移库；表不存在时 SCHEMA_SQL 已先建出来。
    this.db.exec('DELETE FROM platform_connections');

    // schema 28 存储迁移：旧版把单一 scope 存在 settings('agent.scope')，现在迁入 agent_grants。
    // 幂等：表里已有 grant 时不覆盖；迁移成功/失败都清掉旧 settings 键，避免两份真相。
    const legacyScopeRow = this.db
      .prepare("SELECT value FROM settings WHERE key = 'agent.scope'")
      .get() as { value?: string } | undefined;
    if (legacyScopeRow?.value) {
      try {
        const grantCount = this.db
          .prepare('SELECT COUNT(*) AS n FROM agent_grants')
          .get() as { n: number };
        if (Number(grantCount?.n ?? 0) === 0) {
          const parsed = JSON.parse(legacyScopeRow.value) as Record<string, unknown>;
          const kind = typeof parsed.kind === 'string' ? parsed.kind : 'none';
          if (kind === 'library' || kind === 'documents') {
            const documentIds = Array.isArray(parsed.documentIds)
              ? parsed.documentIds.filter((id): id is string => typeof id === 'string')
              : [];
            const caps = Array.isArray(parsed.caps)
              ? parsed.caps.filter((cap): cap is string => typeof cap === 'string')
              : [];
            this.db
              .prepare(
                `INSERT INTO agent_grants
                 (id, agent_name, kind, project_id, document_ids, page, selection, caps, created, expires_at)
                 VALUES (?, '', ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .run(
                randomUUID(),
                kind,
                typeof parsed.projectId === 'string' ? parsed.projectId : null,
                JSON.stringify(documentIds),
                Number.isInteger(parsed.page) ? Number(parsed.page) : null,
                typeof parsed.selection === 'string' ? parsed.selection : '',
                JSON.stringify(caps),
                new Date().toISOString(),
                typeof parsed.expiresAt === 'string' ? parsed.expiresAt : null
              );
          }
        }
      } catch {
        // 旧 scope 无法解析时丢弃；不能阻断启动。
      }
      this.db.prepare("DELETE FROM settings WHERE key = 'agent.scope'").run();
    }

    // schema 29：ocr_pages 首次建立时从 page_edits 回填已有的 OCR 行（老库升级后覆盖标识
    // 立即可用）。用 schema_meta 标记只回填一次；回填幂等（INSERT OR IGNORE），
    // 之后逐页 OCR 由 cacheOcrPage 持续写入。
    const ocrPagesBackfilled = this.db
      .prepare("SELECT value FROM schema_meta WHERE key = 'ocr_pages_backfilled'")
      .get() as { value?: string } | undefined;
    if (!ocrPagesBackfilled) {
      this.db.exec(`
        INSERT OR IGNORE INTO ocr_pages(document_id, page, version)
        SELECT document_id, page, IFNULL(version, '')
        FROM page_edits
        WHERE origin = 'ocr' AND page >= 1
      `);
      this.db
        .prepare(
          "INSERT OR REPLACE INTO schema_meta(key, value) VALUES ('ocr_pages_backfilled', '1')"
        )
        .run();
    }

    // 独立会话与 Agent 已移除：一次性删除旧会话表与历史备份（不可恢复）。
    const qaRemoved = this.db
      .prepare("SELECT value FROM schema_meta WHERE key = 'standalone_qa_removed'")
      .get() as { value?: string } | undefined;
    if (!qaRemoved) {
      this.db.exec('DROP TABLE IF EXISTS qa_messages; DROP TABLE IF EXISTS qa_sessions;');
      try {
        rmSync(path.join(this.dataDir, 'backups'), { recursive: true, force: true });
      } catch {
        // 备份目录删除失败不影响启动；下次启动会重试（标记在清理后写入）。
      }
      this.db
        .prepare("INSERT OR REPLACE INTO schema_meta(key, value) VALUES ('standalone_qa_removed', '1')")
        .run();
    }

    const columns = new Set(
      (this.db.prepare('PRAGMA table_info(documents)').all() as Array<{ name: string }>).map(
        (column) => column.name
      )
    );
    const additions: Array<[string, string]> = [
      ['author', "TEXT DEFAULT ''"],
      ['publication', "TEXT DEFAULT ''"],
      // schema_version 35 → 36：发表年份与期数；37：卷号与文献页码。
      ['year', "TEXT DEFAULT ''"],
      ['volume', "TEXT DEFAULT ''"],
      ['issue', "TEXT DEFAULT ''"],
      ['page_range', "TEXT DEFAULT ''"],
      ['doi', "TEXT DEFAULT ''"],
      ['title_key', "TEXT DEFAULT ''"],
      ['sha256', "TEXT DEFAULT ''"],
      ['size_bytes', 'INTEGER DEFAULT 0'],
      ['path', "TEXT DEFAULT ''"],
      ['deleted', 'INTEGER DEFAULT 0'],
      ['tags', "TEXT DEFAULT '[]'"],
      // schema_version 7 → 8：文献类型（Zotero itemType 原文，空串=未分类）与所属文件夹。
      ['doc_type', "TEXT DEFAULT ''"],
      ['folder_id', "TEXT DEFAULT ''"],
      // schema_version 8 → 9：默认排序位置（越小越靠前，拖拽只改这一列）。
      ['manual_order', 'REAL DEFAULT 0'],
      // schema_version 25 → 26：题录来源与 Zotero collection 同步状态。
      // 老库升级后 metadata_source 为 ''（读取接口按 NULL/未知返回），
      // zotero_item_key 为 ''（老记录没有 Zotero 条目 key，不猜）。
      ['metadata_source', "TEXT DEFAULT ''"],
      ['zotero_item_key', "TEXT DEFAULT ''"],
      ['zotero_collection_key', "TEXT DEFAULT ''"],
      ['zotero_missing', 'INTEGER DEFAULT 0'],
      // schema_version 38 → 39：著作分组归属与版本标注（空串 = 未分组 / 未标注）。
      ['work_id', "TEXT DEFAULT ''"],
      ['version_label', "TEXT DEFAULT ''"],
      // schema_version 47：题录语言（可选；'' = 未设置，按题录文字自动识别）。
      ['language', "TEXT DEFAULT ''"],
      // schema_version 50：题录责任者 JSON（作者/编辑/译者/贡献者/审稿人）。
      ['creators_json', "TEXT DEFAULT ''"],
      // schema_version 51：图书出版地（空串 = 未知；期刊论文不用）。
      ['publisher_place', "TEXT DEFAULT ''"]
    ];
    for (const [name, ddl] of additions) {
      if (!columns.has(name)) {
        this.db.exec(`ALTER TABLE documents ADD COLUMN ${name} ${ddl}`);
      }
    }
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS document_doi ON documents(doi);
      CREATE INDEX IF NOT EXISTS document_title_key ON documents(title_key);
      CREATE INDEX IF NOT EXISTS document_folder ON documents(folder_id);
      CREATE INDEX IF NOT EXISTS document_folder_type ON documents(folder_id, doc_type);
      CREATE INDEX IF NOT EXISTS document_zotero_item ON documents(zotero_item_key);
      CREATE INDEX IF NOT EXISTS document_work ON documents(work_id);
    `);
    // schema_version 8 → 9：给旧库回填默认排序位置。
    // 列刚 ALTER 出来时所有行都是 0；按当前列表的展示顺序（created DESC, rowid DESC）
    // 赋 1..N，这样旧库首次升级后的默认顺序与升级前的列表完全一致。
    // 半迁移（列已加但回填未完成）同样是"全 0"，再次启动会补上；正常库不会触发。
    this.backfillManualOrder();
    const missingTitleKeys = this.db
      .prepare("SELECT id, name FROM documents WHERE title_key = ''")
      .all() as unknown as Array<{ id: string; name: string }>;
    const setTitleKey = this.db.prepare('UPDATE documents SET title_key = ? WHERE id = ?');
    for (const row of missingTitleKeys) setTitleKey.run(normalizeKey(row.name ?? ''), row.id);

    // schema_version 50：旧库只有 author 文本，按「、；;」拆成作者角色回填一次。
    // schema_meta 标记保证幂等：之后用户在文献信息里维护的 creators 不会被启动时覆盖。
    const creatorsBackfilled = this.db
      .prepare("SELECT value FROM schema_meta WHERE key = 'document_creators_backfilled'")
      .get() as { value?: string } | undefined;
    if (!creatorsBackfilled) {
      const creatorRows = this.db
        .prepare("SELECT id, author FROM documents WHERE creators_json = '' AND author <> ''")
        .all() as unknown as Array<{ id: string; author: string }>;
      const setCreators = this.db.prepare('UPDATE documents SET creators_json = ? WHERE id = ?');
      for (const row of creatorRows) {
        setCreators.run(JSON.stringify(parseAuthorTextToCreators(row.author ?? '')), row.id);
      }
      this.db
        .prepare("INSERT OR REPLACE INTO schema_meta(key, value) VALUES ('document_creators_backfilled', '1')")
        .run();
    }

    // schema_version 39：修复 works 结构不一致（幂等；健康库无操作）。
    // 只解散失效分组 / 清空悬空 work_id，绝不删除文献，也不自动合并分组。
    worksDomain.repairWorks(this.db);

    const maskColumns = new Set(
      (this.db.prepare('PRAGMA table_info(page_masks)').all() as Array<{ name: string }>).map(
        (column) => column.name
      )
    );
    const maskAdditions: Array<[string, string]> = [
      ['scope', "TEXT DEFAULT 'page'"],
      ['range_start', 'INTEGER DEFAULT 1'],
      ['range_end', 'INTEGER DEFAULT 0'],
      ['exclude_pages', "TEXT DEFAULT '[]'"]
    ];
    for (const [name, ddl] of maskAdditions) {
      if (!maskColumns.has(name)) {
        this.db.exec(`ALTER TABLE page_masks ADD COLUMN ${name} ${ddl}`);
      }
    }

    // schema_version 6 → 7：notes.external_key 用于按外部来源（Zotero note key）去重。
    // 老数据库的 notes 表没有该列，先查 PRAGMA 再 ALTER；重复启动 / 半迁移的库都能幂等通过。
    const noteColumns = new Set(
      (this.db.prepare('PRAGMA table_info(notes)').all() as Array<{ name: string }>).map(
        (column) => column.name
      )
    );
    if (!noteColumns.has('external_key')) {
      this.db.exec("ALTER TABLE notes ADD COLUMN external_key TEXT DEFAULT ''");
    }
    // schema_version 10 → 11：笔记来源文件夹层级（'' = 根目录）。
    if (!noteColumns.has('folder_path')) {
      this.db.exec("ALTER TABLE notes ADD COLUMN folder_path TEXT DEFAULT ''");
    }
    // schema_version 11 → 12：笔记标签（JSON 数组文本，安全默认 '[]'）。
    if (!noteColumns.has('tags')) {
      this.db.exec("ALTER TABLE notes ADD COLUMN tags TEXT DEFAULT '[]'");
    }
    // schema_version 18 → 19：笔记手动排序位置（越小越靠前；拖拽排序只改这一列）。
    // 旧库升级时按 rowid 递增回填，保证升级前后列表顺序稳定（ALTER/回填/版本号同一事务）。
    if (!noteColumns.has('manual_order')) {
      this.db.exec('ALTER TABLE notes ADD COLUMN manual_order REAL DEFAULT 0');
    }
    // schema_version 20 → 21：内容来源（'ai' = 系统代写 AI 生成内容，'user' = 用户内容）。
    // 老库先 ALTER 补列，默认 'user'；迁移前的 AI 笔记仍由导出时的文本兜底识别。
    // NOT NULL + 常量默认值对 SQLite 的 ALTER ADD COLUMN 是合法写法，不需要重建表。
    if (!noteColumns.has('origin')) {
      this.db.exec("ALTER TABLE notes ADD COLUMN origin TEXT NOT NULL DEFAULT 'user'");
    }
    // schema_version 28：写入内容的 agent 名字（用户写入为空串）；旧行回填 ''。
    if (!noteColumns.has('agent_name')) {
      this.db.exec("ALTER TABLE notes ADD COLUMN agent_name TEXT NOT NULL DEFAULT ''");
    }
    // annotations 同样补 origin：AI 译文/识别结果写入批注时由系统置 'ai'。
    // PRAGMA 单独查一次，避免和上面 notes 的列集合混用。
    const annotationColumns = new Set(
      (this.db.prepare('PRAGMA table_info(annotations)').all() as Array<{ name: string }>).map(
        (column) => column.name
      )
    );
    if (!annotationColumns.has('origin')) {
      this.db.exec("ALTER TABLE annotations ADD COLUMN origin TEXT NOT NULL DEFAULT 'user'");
    }
    // schema_version 28：写入这条批注的 agent 名字（用户写入为空串）。
    if (!annotationColumns.has('agent_name')) {
      this.db.exec("ALTER TABLE annotations ADD COLUMN agent_name TEXT NOT NULL DEFAULT ''");
    }
    // schema_version 38：译文批注绑定原文锚点与译文修订（旧批注为空串 = 普通原文批注）。
    const annotationTranslationColumns: Array<[string, string]> = [
      ['translation_anchor_id', "TEXT DEFAULT ''"],
      ['translation_revision_id', "TEXT DEFAULT ''"]
    ];
    for (const [name, ddl] of annotationTranslationColumns) {
      if (!annotationColumns.has(name)) {
        this.db.exec(`ALTER TABLE annotations ADD COLUMN ${name} ${ddl}`);
      }
    }
    // schema_version 45：批注多段原文区间与合并溯源（只加列，旧批注由默认值保持兼容）。
    const annotationSegmentColumns: Array<[string, string]> = [
      ['segments', "TEXT NOT NULL DEFAULT ''"],
      ['merged_into', "TEXT NOT NULL DEFAULT ''"],
      ['merge_id', "TEXT NOT NULL DEFAULT ''"]
    ];
    for (const [name, ddl] of annotationSegmentColumns) {
      if (!annotationColumns.has(name)) {
        this.db.exec(`ALTER TABLE annotations ADD COLUMN ${name} ${ddl}`);
      }
    }
    // schema_version 45：批注关系边（annotation_links）由 SCHEMA_SQL 建表；这里不需要补列。
    // schema 38：笔记同样记录译文绑定与摘录快照（旧笔记为空串）。
    const noteTranslationColumns: Array<[string, string]> = [
      ['translation_anchor_id', "TEXT DEFAULT ''"],
      ['translation_revision_id', "TEXT DEFAULT ''"],
      ['translation_excerpt', "TEXT DEFAULT ''"]
    ];
    for (const [name, ddl] of noteTranslationColumns) {
      if (!noteColumns.has(name)) {
        this.db.exec(`ALTER TABLE notes ADD COLUMN ${name} ${ddl}`);
      }
    }

    // Agent scope 定位细化：页范围 + 选区锚点（只加列，旧 grant 保持文档级）。
    const grantColumns = new Set(
      (this.db.prepare("PRAGMA table_info('agent_grants')").all() as Array<{ name: string }>).map((column) => column.name)
    );
    const grantAdditions: Array<[string, string]> = [
      ['page_end', 'INTEGER'],
      ['locator_json', "TEXT NOT NULL DEFAULT '{}'"],
      ['anchor_quote', "TEXT NOT NULL DEFAULT ''"],
      ['anchor_rects', "TEXT NOT NULL DEFAULT ''"]
    ];
    for (const [name, ddl] of grantAdditions) {
      if (!grantColumns.has(name)) this.db.exec('ALTER TABLE agent_grants ADD COLUMN ' + name + ' ' + ddl);
    }

    // schema 38：翻译表补列。旧库可能已有 translation_pages/segments（历史版本建过表），
    // 这里逐列 ALTER，保证旧数据仍在、新代码可读；新库由 SCHEMA_SQL 直接建全。
    const translationPageColumns = new Set(
      (this.db.prepare('PRAGMA table_info(translation_pages)').all() as Array<{ name: string }>).map(
        (column) => column.name
      )
    );
    if (!translationPageColumns.has('target_language')) {
      this.db.exec("ALTER TABLE translation_pages ADD COLUMN target_language TEXT DEFAULT ''");
    }
    const translationSegmentColumns = new Set(
      (this.db.prepare('PRAGMA table_info(translation_segments)').all() as Array<{ name: string }>).map(
        (column) => column.name
      )
    );
    const translationSegmentAdditions: Array<[string, string]> = [
      ['anchor_id', "TEXT DEFAULT ''"],
      ['anchor_key', "TEXT DEFAULT ''"],
      ['block_id', "TEXT DEFAULT ''"],
      ['kind', "TEXT DEFAULT 'paragraph'"],
      ['section_title', "TEXT DEFAULT ''"],
      ['target_language', "TEXT DEFAULT ''"],
      ['revision', 'INTEGER DEFAULT 0'],
      ['revision_id', "TEXT DEFAULT ''"],
      ['status', "TEXT DEFAULT 'done'"],
      ['error', "TEXT DEFAULT ''"],
      ['bbox', "TEXT DEFAULT '[]'"],
      ['line_boxes', "TEXT DEFAULT '[]'"]
    ];
    for (const [name, ddl] of translationSegmentAdditions) {
      if (!translationSegmentColumns.has(name)) {
        this.db.exec(`ALTER TABLE translation_segments ADD COLUMN ${name} ${ddl}`);
      }
    }
    // schema_version 23 → 24：消息作用域显式化 + 审计摘要落库（都只是加列，不重建表）。
    // - scope_kind：跨篇消息此前靠 document_id='' 哨兵，语义不清；现在显式记 'corpus'，
    //   单篇消息记 'document'。NOT NULL + 常量默认值对 SQLite 的 ALTER ADD COLUMN 合法，
    //   旧消息按默认值 'document' 兜底（读取不依赖该列，缺/空也照样能读）。
    // - audit_summary：可空 JSON，旧消息保持 NULL；读取侧解析失败即视为没有摘要。
    const messageColumns = new Set(
      (this.db.prepare('PRAGMA table_info(messages)').all() as unknown as Array<{
        name: string;
      }>).map((column) => column.name)
    );
    if (!messageColumns.has('scope_kind')) {
      this.db.exec(
        "ALTER TABLE messages ADD COLUMN scope_kind TEXT NOT NULL DEFAULT 'document'"
      );
    }
    if (!messageColumns.has('audit_summary')) {
      this.db.exec('ALTER TABLE messages ADD COLUMN audit_summary TEXT');
    }
    // schema_version 24 → 25：跨文献会话记录来源项目快照（都只是加可空列，不重建表）。
    // - source_project_id：用 projectId 建会话时写项目 id；**不建外键**，项目删除后允许悬空，
    //   避免删项目时连带删掉会话（会话的范围快照与会话本身仍独立存在）。
    // - source_project_name：建会话那一刻的项目名快照；项目之后改名/删除仍显示当时名字。
    // 旧会话与不用 projectId 建的会话保持 NULL。
    const corpusSessionColumns = new Set(
      (this.db.prepare('PRAGMA table_info(corpus_sessions)').all() as unknown as Array<{
        name: string;
      }>).map((column) => column.name)
    );
    if (!corpusSessionColumns.has('source_project_id')) {
      this.db.exec('ALTER TABLE corpus_sessions ADD COLUMN source_project_id TEXT');
    }
    if (!corpusSessionColumns.has('source_project_name')) {
      this.db.exec('ALTER TABLE corpus_sessions ADD COLUMN source_project_name TEXT');
    }
    // schema_version 33 → 34：投稿阶段新增 expected_on（阶段预计完成日期）。
    // 旧库只有投稿级 expected_on：回填到该投稿的**最新阶段**（当前阶段）；之后写侧只认阶段，
    // 投稿级列作为列表/提醒的缓存由 store 自动同步。
    const stageColumns = new Set(
      (this.db.prepare('PRAGMA table_info(submission_stages)').all() as unknown as Array<{
        name: string;
      }>).map((column) => column.name)
    );
    if (!stageColumns.has('expected_on')) {
      this.db.exec(
        "ALTER TABLE submission_stages ADD COLUMN expected_on TEXT NOT NULL DEFAULT ''"
      );
      const legacy = this.db
        .prepare("SELECT id, expected_on FROM submissions WHERE expected_on <> ''")
        .all() as Array<{ id: string; expected_on: string }>;
      const latestStage = this.db.prepare(
        `SELECT id FROM submission_stages WHERE submission_id = ?
          ORDER BY occurred_on DESC, sort_order DESC, created DESC LIMIT 1`
      );
      const setExpected = this.db.prepare(
        'UPDATE submission_stages SET expected_on = ? WHERE id = ?'
      );
      for (const row of legacy) {
        const target = latestStage.get(row.id) as { id?: string } | undefined;
        if (target?.id) setExpected.run(row.expected_on, target.id);
      }
    }
    // schema_version 34 → 35：阅读笔记/证据缓存记录会话归属。
    // 旧行没有归属信息（空串），删除会话时无法反向清理；升级后新产生的记录才可随会话删除。
    const readingNoteColumns = new Set(
      (this.db.prepare('PRAGMA table_info(reading_notes)').all() as unknown as Array<{
        name: string;
      }>).map((column) => column.name)
    );
    if (!readingNoteColumns.has('session_id')) {
      this.db.exec(
        "ALTER TABLE reading_notes ADD COLUMN session_id TEXT NOT NULL DEFAULT ''"
      );
    }
    // 索引必须建在补列之后（对新建库与升级库都幂等）；不能放进 SCHEMA_SQL。
    this.db.exec(
      'CREATE INDEX IF NOT EXISTS reading_notes_session ON reading_notes(session_id, updated DESC)'
    );
    if (previousVersion < 19) this.backfillNoteManualOrder();
    this.db.exec(
      `CREATE INDEX IF NOT EXISTS note_external_key ON notes(document_id, external_key)`
    );
    this.db.exec("UPDATE notes SET tags = '[]' WHERE tags IS NULL OR tags = ''");

    // schema 52：写作台联动列 + 学习时长表索引。只加列/加表，旧数据保持未关联/空。
    const submissionManuscriptColumns = new Set(
      (this.db.prepare('PRAGMA table_info(manuscripts)').all() as unknown as Array<{
        name: string;
      }>).map((column) => column.name)
    );
    if (!submissionManuscriptColumns.has('writing_id')) {
      this.db.exec("ALTER TABLE manuscripts ADD COLUMN writing_id TEXT DEFAULT ''");
    }
    const writingIndexColumns = new Set(
      (this.db.prepare('PRAGMA table_info(writings)').all() as unknown as Array<{
        name: string;
      }>).map((column) => column.name)
    );
    if (!writingIndexColumns.has('project_id')) {
      this.db.exec("ALTER TABLE writings ADD COLUMN project_id TEXT DEFAULT ''");
    }
    if (!writingIndexColumns.has('source_note_id')) {
      this.db.exec("ALTER TABLE writings ADD COLUMN source_note_id TEXT DEFAULT ''");
    }
    if (!writingIndexColumns.has('folder_path')) {
      this.db.exec("ALTER TABLE writings ADD COLUMN folder_path TEXT NOT NULL DEFAULT ''");
    }
    const externalWritingColumns = new Set(
      (this.db.prepare('PRAGMA table_info(external_writings)').all() as unknown as Array<{
        name: string;
      }>).map((column) => column.name)
    );
    if (!externalWritingColumns.has('folder_path')) {
      this.db.exec("ALTER TABLE external_writings ADD COLUMN folder_path TEXT NOT NULL DEFAULT ''");
    }
    // 索引必须建在补列之后（对新建库与升级库都幂等）。
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS manuscripts_writing ON manuscripts(writing_id);
      CREATE INDEX IF NOT EXISTS writings_project ON writings(project_id, updated DESC);
      CREATE INDEX IF NOT EXISTS writings_source_note ON writings(source_note_id);
      CREATE INDEX IF NOT EXISTS learning_minutes_day ON learning_minutes(day);
    `);

    // schema_version 9 → 10：回填资源登记表（扫描目录 + 所有笔记/批注引用）。
    // 旧库升级时跑一次；已是 10 的库不再重复扫描（迁移幂等，见 previousVersion）。
    if (previousVersion < 10) {
      noteAssets.rebuildRefs(this.db, this.noteAssetDeps, false);
    }
    // 12：从 notes.folder_path 回填虚拟文件夹（含祖先目录）；幂等。
    this.backfillNoteFolders();
    this.db
      .prepare('INSERT OR REPLACE INTO schema_meta(key, value) VALUES (?, ?)')
      .run('schema_version', String(currentVersion));
      this.db.exec('COMMIT');
    } catch (error) {
      // 整体回滚：schema、回填、schema_version 一起回到迁移前；迁移前快照仍保留在
      // dataDir/migration-backups/，必要时可人工恢复。失败路径直接 rethrow，
      // 不会走到下面的快照清理（失败时快照是唯一救命稻草，绝不能删）。
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // 事务可能已由 SQLite 自动回滚（例如磁盘满）；忽略二次回滚错误。
      }
      // 启动失败的堆栈只出现在 Core stderr（桌面壳不落盘）：写一份到资料目录的
      // application.log，用户能直接把这个文件发给排查者。写日志失败不能覆盖原错误。
      try {
        appendErrorLog(this.dataDir, 'migration', error);
      } catch {
        // 忽略日志写入失败。
      }
      throw error;
    }

    // 只有事务提交成功才会执行到这里：清理更早的迁移快照，只保留最近
    // MIGRATION_BACKUP_KEEP 份（本次刚生成的这份无条件保留）。清理失败只记日志，不影响启动。
    this.pruneMigrationBackups(migrationBackupPath);
  }

  /**
   * 文献域的显式依赖：数据目录、引用图缓存失效、页校订后的索引重建与版面读取。
   */
  private get documentDomainDeps(): documentDomain.DocumentDomainDeps {
    return {
      dataDir: this.dataDir,
      invalidateReferenceGraphCache: () => this.invalidateReferenceGraphCache(),
      readLayoutPage: async (documentId, page) => {
        const layout = await this.readLayout(documentId).catch(() => null);
        return layout?.pages.find((item) => item.page === page) ?? null;
      },
      rebuildPageChunks: (documentId, page, text, boxesJson, layoutPage) =>
        this.rebuildPageChunks(documentId, page, text, boxesJson, layoutPage ?? undefined)
    };
  }

  /**
   * 薄委托：回填文献默认排序（schema_version 9）。
   * 实现与「必须运行在 migrate() 事务里」的不变量见 store/documents.ts 的 backfillManualOrder。
   */
  private backfillManualOrder(): void {
    documentDomain.backfillManualOrder(this.db);
  }

  /** 薄委托：新文献默认排序位置；实现见 store/documents.ts 的 nextManualOrder。 */
  private nextManualOrder(): number {
    return documentDomain.nextManualOrder(this.db);
  }

  /**
   * 薄委托：回填笔记默认排序（schema_version 19）。实现与「必须运行在 migrate() 事务里」
   * 的不变量见 store/notes.ts 的 backfillNoteManualOrder。
   */
  private backfillNoteManualOrder(): void {
    noteDomain.backfillNoteManualOrder(this.db);
  }

  /**
   * 笔记资源域的显式依赖：syncSource / GC / 全量重建只通过它拿时间、uuid、资源目录与
   * settings，不把 Store 实例传进域模块（见 store/note-assets.ts 的拆分约定）。
   */
  private get noteAssetDeps(): noteAssets.NoteAssetDeps {
    return {
      assetDir: path.join(this.dataDir, NOTE_ASSET_DIR),
      now: () => new Date().toISOString(),
      uuid: () => randomUUID(),
      readSettings: () => this.getSettings(),
      updateSettings: (patch, manageTransaction) => {
        this.updateSettings(patch, manageTransaction);
      }
    };
  }

  /**
   * 笔记域的显式依赖：时间、文献页码校验、资源引用同步、写后失效引用图缓存、
   * 彻底删除后的资源回收。
   *
   * 域模块不接收 Store 实例，也不 import note-assets；交界全部通过这些回调注入
   * （见 store/notes.ts 的拆分约定与事务不变量）。`syncNoteAssetRefs` 直接转给
   * note-assets 的 syncSource：它必须在笔记域已打开的同一事务里执行，绝不自己 BEGIN。
   */
  private get noteDomainDeps(): noteDomain.NoteDomainDeps {
    return {
      now: () => new Date().toISOString(),
      getDocument: (id) => this.getDocument(id),
      syncNoteAssetRefs: (sourceKind, sourceId, content) =>
        this.syncNoteAssetRefs(sourceKind, sourceId, content),
      refreshAssetCounts: (assetIds) => noteAssets.refreshCounts(this.db, assetIds),
      purgeAssetRecords: (assetIds) =>
        noteAssets.purgeRecords(this.db, this.noteAssetDeps, assetIds),
      invalidateReferenceGraphCache: () => this.invalidateReferenceGraphCache()
    };
  }

  /**
   * 批注域的显式依赖：时间、资源引用同步、彻底删除后的资源回收、写后失效引用图缓存。
   *
   * 与笔记域同一套交界：域模块不接收 Store 实例，也不 import note-assets；全部通过
   * 这些回调注入（见 store/annotations.ts 的拆分约定与事务不变量）。`syncNoteAssetRefs`
   * 必须在批注域已打开的同一事务里执行，绝不自己 BEGIN。
   */
  private get annotationDomainDeps(): annotationDomain.AnnotationDomainDeps {
    return {
      now: () => new Date().toISOString(),
      syncNoteAssetRefs: (sourceKind, sourceId, content) =>
        this.syncNoteAssetRefs(sourceKind, sourceId, content),
      refreshAssetCounts: (assetIds) => noteAssets.refreshCounts(this.db, assetIds),
      purgeAssetRecords: (assetIds) =>
        noteAssets.purgeRecords(this.db, this.noteAssetDeps, assetIds),
      invalidateReferenceGraphCache: () => this.invalidateReferenceGraphCache()
    };
  }

  /**
   * 后台重建器：懒创建，任务状态在 NoteAssetReindexer 里（Store 不再持有 job/running）。
   * 同步写路径与后台重建共用 `syncNoteAssetRefs`，因此这里动态引用它。
   */
  private get noteAssetReindexer(): NoteAssetReindexer {
    this.noteAssetReindexerInstance ??= new NoteAssetReindexer(this.db, {
      ...this.noteAssetDeps,
      syncSource: (kind, sourceId, content) => this.syncNoteAssetRefs(kind, sourceId, content)
    });
    return this.noteAssetReindexerInstance;
  }

  /**
   * 同步一条笔记/批注的资源引用：先删旧 refs，再按当前内容插入新 refs。
   * 只影响被删/新增的资源计数，不做全量扫描。
   *
   * 薄委托：实现（含「调用方事务内执行」的不变量）见 store/note-assets.ts 的 syncSource。
   */
  private syncNoteAssetRefs(
    sourceKind: 'note' | 'annotation' | 'writing',
    sourceId: string,
    content: string
  ): void {
    noteAssets.syncSource(this.db, sourceKind, sourceId, content, this.noteAssetDeps);
  }

  /** 薄委托：文献类型长度/控制字符校验；实现见 store/documents.ts 的 documentTypeOf。 */
  private documentTypeOf(input: string): string {
    return documentDomain.documentTypeOf(input);
  }

  /** 分类文件夹总览（含未分类与分栏计数）；实现见 store/documents.ts。 */
  listFolders(): FolderOverview {
    return documentDomain.listFolders(this.db);
  }

  createFolder(name: string): FolderSummary {
    return documentDomain.createFolder(this.db, name);
  }

  renameFolder(id: string, name: string): FolderSummary {
    return documentDomain.renameFolder(this.db, id, name);
  }

  /** 删文件夹只把文献归属移回未分类，不删文献；实现见 store/documents.ts。 */
  deleteFolder(id: string): { movedDocuments: number } {
    return documentDomain.deleteFolder(this.db, id);
  }

  // ---------------------------------------------------------------------------
  // 逻辑项目（schema_version 22）：实现已抽到 ./store/projects.ts。
  // 拆分模式：纯函数 + 显式依赖注入（db + deps），Store 只保留薄委托，
  // 调用方签名/返回结构不变；跨表写事务（deleteProject）仍在实现里一次性完成。
  // ---------------------------------------------------------------------------

  /** 项目域依赖：时间、id、文献读取由 Store 显式提供，模块不持有 Store 实例。 */
  private get projectDeps(): projectDomain.ProjectDeps {
    return {
      now: () => new Date().toISOString(),
      uuid: randomUUID,
      getDocument: (id) => this.getDocument(id)
    };
  }

  /** 列出项目（默认不含归档）；documentCount 只数未进回收站的文献。 */
  listProjects(includeArchived = false): ProjectSummary[] {
    return projectDomain.listProjects(this.db, this.projectDeps, includeArchived);
  }

  getProject(id: string): ProjectSummary | null {
    return projectDomain.getProject(this.db, this.projectDeps, id);
  }

  createProject(input: CreateProjectInput): ProjectSummary {
    return projectDomain.createProject(this.db, this.projectDeps, input);
  }

  /** 改名/改描述/归档都在这里：只更新传了的字段，名称冲突给出中文错误。 */
  updateProject(id: string, patch: UpdateProjectInput): ProjectSummary {
    return projectDomain.updateProject(this.db, this.projectDeps, id, patch);
  }

  archiveProject(id: string): ProjectSummary {
    return projectDomain.archiveProject(this.db, this.projectDeps, id);
  }

  /** 删项目只删链接、不删文献；返回解除关联的文献数（含回收站里的文献链接）。 */
  deleteProject(id: string): ProjectDeleteResult {
    return projectDomain.deleteProject(this.db, this.projectDeps, id);
  }

  /** 把文献加入项目（重复加入幂等）；只建链接，不改文献归属。 */
  addProjectDocument(projectId: string, documentId: string): ProjectDocumentRecord {
    return projectDomain.addProjectDocument(this.db, this.projectDeps, projectId, documentId);
  }

  removeProjectDocument(projectId: string, documentId: string): void {
    projectDomain.removeProjectDocument(this.db, this.projectDeps, projectId, documentId);
  }

  /** 项目下的文献（只读链接；隐藏进应用回收站的文献，恢复后自动重新出现）。 */
  listProjectDocuments(projectId: string): ProjectDocumentRecord[] {
    return projectDomain.listProjectDocuments(this.db, this.projectDeps, projectId);
  }

  // -------------------------------------------------------------------------
  // 文献读路径：实现已抽到 ./store/documents.ts，Store 只留薄委托，签名/返回结构不变。
  // -------------------------------------------------------------------------

  listDocuments(trash = false): DocumentSummary[] {
    return worksDomain.attachWorkInfo(
      this.db,
      documentDomain.listDocuments(this.db, this.documentDomainDeps, trash)
    );
  }

  getDocument(id: string): DocumentDetail | null {
    const document = documentDomain.getDocument(this.db, this.documentDomainDeps, id);
    if (!document) return null;
    return worksDomain.attachWorkInfo(this.db, [document])[0] as DocumentDetail;
  }


  // -------------------------------------------------------------------------
  // -------------------------------------------------------------------------
  // 论文结构建模（schema 49）：实现已抽到 ./store/structure.ts；Store 只留薄委托。
  // 篇目与写作模型以文件为权威，表里的行是派生索引；标签/类型/闭包/锚点以表为权威。
  // -------------------------------------------------------------------------

  /** 篇目索引（扫描 `structure/篇目/*.md`；不读表）。 */
  listStructureReports(): StructureReportSummary[] {
    return structureDomain.listReports(this.dataDir).map((report) => {
      const { content: _content, path: _path, fileStamp: _stamp, ...summary } = report;
      return summary;
    });
  }

  /** 单篇详情（摘要 + 文件全文）；不存在或 slug 非法返回 null。 */
  getStructureReport(slug: string): StructureReportDetail | null {
    return structureDomain.readReport(this.dataDir, slug);
  }

  /** 库概况（篇目按状态计数 + 表计数）。 */
  structureOverview(): StructureLibraryOverview {
    return structureDomain.overview(this.db, this.dataDir);
  }

  // -------------------------------------------------------------------------
  // 论证建模（schema 55，P1 探索性最小切片）：实例层记录。
  // -------------------------------------------------------------------------

  /**
   * 论证依赖校验用的当前原文/识别块签名（与 ArgumentRecord.revision 同口径）。
   * 返回 null 表示当前不可读/文献或文件不存在，调用方不得把依赖记录当作“仍然有效”。
   */
  getArgumentSourceStamp(documentId: string): string | null {
    return this.structureStamp(documentId)?.stamp ?? null;
  }

  listArgumentRecords(): ArgumentRecordSummary[] {
    return argumentDomain.listRecords(this.db);
  }

  getArgumentRecord(documentId: string): ArgumentRecord | null {
    return argumentDomain.getRecord(this.db, documentId);
  }

  saveArgumentRecord(record: ArgumentRecord): ArgumentRecord {
    return argumentDomain.saveRecord(this.db, record);
  }

  deleteArgumentRecord(documentId: string): boolean {
    return argumentDomain.deleteRecord(this.db, documentId);
  }

  restoreArgumentRecord(documentId: string, historyId: number): ArgumentRecord {
    return argumentDomain.restoreRecordVersion(this.db, documentId, historyId);
  }

  saveArgumentTask(task: ArgumentTaskStatus): ArgumentTaskStatus {
    return argumentDomain.saveTask(this.db, task);
  }

  getArgumentTask(taskId: string): ArgumentTaskStatus | null {
    return argumentDomain.getTask(this.db, taskId);
  }

  listArgumentTasks(options: { kind?: 'extract' | 'cluster-induct' | 'route-induct'; status?: 'running' | 'done' | 'failed'; limit?: number } = {}): ArgumentTaskStatus[] {
    return argumentDomain.listTasks(this.db, options);
  }

  interruptRunningArgumentTasks(reason: string): number {
    return argumentDomain.interruptRunningTasks(this.db, reason);
  }

  saveArgumentExtractCheckpoint(checkpoint: ArgumentExtractCheckpoint): void {
    argumentDomain.saveExtractCheckpoint(this.db, checkpoint);
  }

  getArgumentExtractCheckpoint(taskId: string): ArgumentExtractCheckpoint | null {
    return argumentDomain.getExtractCheckpoint(this.db, taskId);
  }

  deleteArgumentExtractCheckpoint(taskId: string): boolean {
    return argumentDomain.deleteExtractCheckpoint(this.db, taskId);
  }

  findArgumentExtractCheckpointForDocument(
    documentId: string
  ): { taskId: string; checkpoint: ArgumentExtractCheckpoint } | null {
    return argumentDomain.findExtractCheckpointByDocument(this.db, documentId);
  }

  pruneArgumentTasks(options?: { olderThanDays?: number; now?: Date }): number {
    return argumentDomain.pruneTasks(this.db, options);
  }

  archiveArgumentRecord(record: ArgumentRecord, reason: string): void {
    argumentDomain.archiveRecord(this.db, record, reason);
  }

  listArgumentRecordHistory(documentId: string): ArgumentRecordHistoryEntry[] {
    return argumentDomain.listRecordHistory(this.db, documentId);
  }

  // -------------------------------------------------------------------------
  // 论证建模 P2 类型层（schema 56）：环节类型簇（候选/受控）、合并/拆分、已审环节清单。
  // -------------------------------------------------------------------------

  listArgumentClusters(): ArgumentClusterSummary[] {
    return argumentClusterDomain.listClusters(this.db, (documentId) => this.getArgumentSourceStamp(documentId));
  }

  getArgumentCluster(id: string): ArgumentClusterRecord | null {
    return argumentClusterDomain.getCluster(this.db, id, (documentId) => this.getArgumentSourceStamp(documentId));
  }

  getArgumentClusterLog(id: string): ArgumentClusterLogEntry[] {
    return argumentClusterDomain.clusterLog(this.db, id);
  }

  createArgumentCluster(input: ArgumentClusterCreateInput): ArgumentClusterRecord {
    return argumentClusterDomain.createCluster(this.db, input, (documentId) => this.getArgumentSourceStamp(documentId));
  }

  updateArgumentCluster(id: string, input: ArgumentClusterUpdateInput): ArgumentClusterRecord {
    return argumentClusterDomain.updateCluster(this.db, id, input, (documentId) => this.getArgumentSourceStamp(documentId));
  }

  mergeArgumentClusters(sourceId: string, targetId: string): ArgumentClusterRecord {
    return argumentClusterDomain.mergeClusters(this.db, sourceId, targetId, (documentId) => this.getArgumentSourceStamp(documentId));
  }

  splitArgumentCluster(sourceId: string, input: ArgumentClusterSplitInput): ArgumentClusterRecord {
    return argumentClusterDomain.splitCluster(this.db, sourceId, input, (documentId) => this.getArgumentSourceStamp(documentId));
  }

  listReviewedArgumentSteps(): ReturnType<typeof argumentClusterDomain.listReviewedSteps> {
    return argumentClusterDomain.listReviewedSteps(this.db, (documentId) => this.getArgumentSourceStamp(documentId));
  }

  // -------------------------------------------------------------------------
  // 论证建模 P3 路线层（schema 57）：论证路线（候选/发布/质量等级/编辑/废弃）。
  // -------------------------------------------------------------------------

  listArgumentRoutes(): ArgumentRouteSummary[] {
    return argumentRouteDomain.listRoutes(this.db, (documentId) => this.getArgumentSourceStamp(documentId));
  }

  getArgumentRoute(id: string): ArgumentRouteRecord | null {
    return argumentRouteDomain.getRoute(this.db, id, (documentId) => this.getArgumentSourceStamp(documentId));
  }

  createArgumentRoute(input: ArgumentRouteCreateInput): ArgumentRouteRecord {
    return argumentRouteDomain.createRoute(this.db, input, (documentId) => this.getArgumentSourceStamp(documentId));
  }

  updateArgumentRoute(id: string, input: ArgumentRouteUpdateInput): ArgumentRouteRecord {
    return argumentRouteDomain.updateRoute(this.db, id, input, (documentId) => this.getArgumentSourceStamp(documentId));
  }

  listArgumentRouteHistory(routeId: string): ArgumentRouteHistoryEntry[] {
    return argumentRouteDomain.listRouteHistory(this.db, routeId);
  }

  restoreArgumentRouteVersion(routeId: string, historyId: number): ArgumentRouteRecord {
    return argumentRouteDomain.restoreRouteVersion(this.db, routeId, historyId, (documentId) => this.getArgumentSourceStamp(documentId));
  }

  getArgumentRouteEvaluationState(routeId: string): ArgumentRouteEvaluationState {
    return argumentRouteDomain.getRouteEvaluationState(this.db, routeId);
  }

  createArgumentRouteEvaluation(routeId: string, input: ArgumentRouteEvaluationInput): ArgumentRouteEvaluationRecord {
    return argumentRouteDomain.createRouteEvaluation(this.db, routeId, input, (documentId) => this.getArgumentSourceStamp(documentId));
  }

  listArgumentRouteValidationReports(routeId: string): ArgumentRouteValidationReport[] {
    return argumentRouteDomain.listRouteValidationReports(this.db, routeId);
  }

  /**
   * 生成产品内路线自动验证报告：检查结构/依赖/成员覆盖与所依据记录的锚点完整性，
   * 并接入 evaluateValidationDecision。独立证据缺省时如实 no-go/not_measured。
   */
  async generateArgumentRouteValidationReport(
    routeId: string,
    input: ArgumentRouteValidationReportInput = {}
  ): Promise<ArgumentRouteValidationReport> {
    const route = this.getArgumentRoute(routeId);
    if (!route) throw new Error('论证路线不存在');
    const clusterIds = [...new Set(route.nodes.map((node) => node.clusterId).filter((id): id is string => Boolean(id)))];
    const clusters = clusterIds
      .map((id) => this.getArgumentCluster(id))
      .filter((cluster): cluster is ArgumentClusterRecord => cluster !== null);
    const documentIds = [
      ...new Set([
        ...clusters.flatMap((cluster) => cluster.members.map((member) => member.documentId)),
        ...route.evidence.documentIds
      ])
    ];
    const records: Array<{ documentId: string; record: ArgumentRecord | null; blocks: DocumentBlocks | null }> = [];
    for (const documentId of documentIds) {
      const record = this.getArgumentRecord(documentId);
      if (!record) continue;
      let blocks: DocumentBlocks | null = null;
      try {
        blocks = await this.getDocumentBlocks(documentId);
      } catch {
        blocks = null;
      }
      records.push({ documentId, record, blocks });
    }
    const readiness = this.getArgumentRouteEvaluationState(routeId).readiness;
    const dependencyIssues = routeDependencyIssues(
      this.db,
      route,
      (documentId) => this.getArgumentSourceStamp(documentId),
      { recommendable: readiness.recommendable }
    );
    const built = buildRouteValidationReport({
      route,
      clusters,
      records,
      dependencyIssues,
      externalEvidence: input.evidence
    });
    return argumentRouteDomain.saveRouteValidationReport(this.db, routeId, {
      ...built,
      generatedBy: input.generatedBy
    });
  }

  reviewArgumentRouteValidationReport(
    routeId: string,
    reportId: number,
    input: ArgumentRouteValidationReviewInput
  ): ArgumentRouteValidationReport {
    return argumentRouteDomain.reviewRouteValidationReport(this.db, routeId, reportId, input);
  }

  listStructureModels(typeName?: string): StructureModelSummary[] {
    return structureDomain.listModels(this.db, this.dataDir, typeName);
  }

  listStructurePending(): StructurePendingItem[] {
    return structureDomain.listPending(this.db);
  }

  /** 关键词取用：行命中 + 头部标签桥；`kind` 可收窄到 report / model / anchor / library。 */
  searchStructure(
    query: string,
    options: { limit?: number; kind?: StructureSearchKind } = {}
  ): StructureSearchResult {
    return structureDomain.search(this.db, this.dataDir, query, options);
  }

  /** 从文件重建派生索引并重渲染镜像（幂等；不动文件）。 */
  reindexStructure(): { reports: number; models: number; anchors: number } {
    return structureDomain.reindex(this.db, this.dataDir);
  }

  /** 诊断：structure_fts 行数（该表已维护但 search 不查询它）。 */
  structureFtsCount(): number {
    return structureDomain.ftsCount(this.db);
  }

  /** 唯一写闸：同 slug / 同一文献已有生效记录时拒写（一个字节都不写）。 */
  saveStructureReport(input: StructureReportWriteInput): { stage: 'committed' | 'conflict'; reason?: string } {
    return structureDomain.saveReport(this.db, this.dataDir, input);
  }

  /** 页面「驳回」：删篇目文件与索引（等同撤销）。 */
  deleteStructureReport(slug: string): boolean {
    return structureDomain.deleteReport(this.db, this.dataDir, slug);
  }

  /** 待审通过 / 退回（只改状态；needs_review 不进 FTS）。 */
  setStructureReportStatus(slug: string, status: 'ok' | 'needs_review'): boolean {
    return structureDomain.setReportStatus(this.db, this.dataDir, slug, status);
  }

  /** 人工校准篇级评分（文件 + 索引）。 */
  setStructureReportScore(slug: string, score: number, note = ''): { articleScore: number } | null {
    return structureDomain.setReportArticleScore(this.db, this.dataDir, slug, score, note);
  }

  /** 失败待办：同 source 只留最新、最多 10 条。 */
  recordStructureFailure(input: { source: string; stage: string; error: string; payload?: string }): string {
    return structureDomain.recordFailure(this.db, input);
  }

  getStructurePending(id: string) {
    return structureDomain.readPendingById(this.db, id);
  }

  deleteStructurePending(id: string): boolean {
    return structureDomain.deletePending(this.db, id);
  }

  /** 剪掉超过 TTL 的待办（读时也会自动剪；这里暴露给测试与维护脚本）。 */
  pruneStructurePending(now?: number): number {
    return structureDomain.prunePending(this.db, now);
  }

  // -------------------------------------------------------------------------
  // 结构库裁决层（P2）：标签 / 类型 / 闭包 / 锚点。写操作全是"库主裁决"，
  // 只在页面路由里调用；agent 工具面不暴露（见 M1 设计 §6.5）。
  // -------------------------------------------------------------------------

  listStructureTags() {
    return structureCuration.readTags(this.db);
  }

  listStructureTypes() {
    return structureCuration.readTypes(this.db);
  }

  listStructureMap() {
    return structureCuration.readMap(this.db);
  }

  listStructurePairs() {
    return structureCuration.readPairs(this.db);
  }

  listStructureAnchors() {
    return structureCuration.readAnchors(this.db);
  }

  /** 类型候选：篇目宣告过、但还没被裁决掉的类型名。 */
  listStructureTypeCandidates() {
    return structureCuration.typeCandidates(this.db, this.dataDir);
  }

  /** 标签簇（共现图的连通分量，≥3 个标签）；分族提议的输入。 */
  listStructureTagClusters() {
    return structureCuration.listTagClusters(this.db, this.dataDir);
  }

  /** 共现入队（只提议，不裁决）。 */
  suggestStructurePairs(options: { threshold?: number; today?: string } = {}) {
    return structureCuration.suggestPairs(this.db, this.dataDir, options);
  }

  applyStructureTagMerge(input: {
    mergedLabel: string;
    target: string;
    date: string;
    decidedBy?: string;
    evidence?: string;
  }) {
    return structureCuration.applyTagMerge(this.db, input);
  }

  applyStructurePairDecision(input: { pairKey: string; date: string; reason?: string }) {
    return structureCuration.applyPairIndependent(this.db, input);
  }

  applyStructureTypeRuling(input: {
    action: 'create' | 'merge' | 'reject';
    name: string;
    target?: string;
    definition?: string;
    date: string;
    reason?: string;
  }) {
    return structureCuration.applyTypeRuling(this.db, input);
  }

  normalizeStructureMap() {
    return structureCuration.normalizeMap(this.db);
  }

  commitStructureAnchor(input: Parameters<typeof structureCuration.commitAnchor>[1]) {
    return structureCuration.commitAnchor(this.db, input);
  }

  compareStructureAnchor(input: { anchorId: string; blindScore: number }) {
    return structureCuration.compareAnchor(this.db, input);
  }

  /** 写一篇写作模型（版本只增不改）。 */
  saveStructureModel(input: StructureModelWriteInput): { id: string; version: number } {
    return structureDomain.saveModel(this.db, this.dataDir, input);
  }

  /** 读一篇写作模型的正文（页面预览）。 */
  getStructureModel(id: string): { id: string; content: string; path: string } | null {
    return structureDomain.readModel(this.dataDir, id);
  }

  /** 删除一个写作模型版本（文件 + 索引）。 */
  deleteStructureModel(id: string): boolean {
    return structureDomain.deleteModel(this.db, this.dataDir, id);
  }

  /** 两篇的按位置结构差异（只读）。 */
  diffStructureReports(slugA: string, slugB: string) {
    return structureDomain.diffReports(this.dataDir, slugA, slugB);
  }

  /** 把写作模型导出成 Markdown 提纲（零依赖，不引 docx）。 */
  structureOutline(id: string) {
    return structureDomain.modelOutline(this.dataDir, id);
  }

  // 著作分组（schema 39）：实现已抽到 ./store/works.ts；Store 只留薄委托 + 组装详情。
  // 分组不共享题录/批注：一个文件仍是一条 documents 行，本域只写 documents.work_id。
  // -------------------------------------------------------------------------

  /** 分组详情：摘要 + 成员文献（含各自题录与版本标注）；不存在返回 null。 */
  getWork(workId: string): WorkDetail | null {
    const summary = worksDomain.getWorkSummary(this.db, workId);
    if (!summary) return null;
    const documents = worksDomain
      .listWorkMemberIds(this.db, workId)
      .map((documentId) => this.getDocument(documentId))
      .filter((document): document is DocumentDetail => Boolean(document));
    return { ...summary, documents };
  }

  /** 手动建组（≥2 条未删除、且不属于其它分组）；返回建好后的详情。 */
  createWork(documentIds: string[], primaryDocumentId?: string): WorkDetail {
    const summary = worksDomain.createWork(this.db, documentIds, primaryDocumentId);
    return this.getWork(summary.id)!;
  }

  /** 把文献加入分组（重复加入幂等）；返回更新后的详情。 */
  addWorkMember(workId: string, documentId: string): WorkDetail {
    worksDomain.addMember(this.db, workId, documentId);
    return this.getWork(workId)!;
  }

  /** 移出成员；成员不足 2 条时自动解散（只失去分组，文献不受影响）。 */
  removeWorkMember(workId: string, documentId: string): WorkMemberRemoval {
    return worksDomain.removeMember(this.db, workId, documentId);
  }

  /** 换主版本（组行题录随之改变）；返回更新后的详情。 */
  setWorkPrimary(workId: string, documentId: string): WorkDetail {
    worksDomain.setPrimary(this.db, workId, documentId);
    return this.getWork(workId)!;
  }

  /** 解散分组：只清 work_id 并删分组行，文献全部保留。 */
  dissolveWork(workId: string): void {
    worksDomain.dissolveWork(this.db, workId);
  }

  /** 诊断：列出 works 结构不一致（只读；不修改数据）。 */
  checkWorks(): WorksIntegrityIssue[] {
    return worksDomain.checkWorks(this.db);
  }

  /** 修复 works 结构不一致（幂等；只解散失效分组 / 清空悬空 work_id，不删文献）。 */
  repairWorks(): number {
    return worksDomain.repairWorks(this.db);
  }

  /**
   * 「疑似同一著作」建议（P2-2）：只从**未分组**文献里发现候选，不自动建组。
   *
   * 用户在文献库选择「归组」才调用 createWork；「忽略」按建议 key 持久化到 settings，
   * 不再重复提示（资料目录随备份迁移，不联网）。
   */
  listWorkSuggestions(): WorkSuggestion[] {
    const dismissed = this.dismissedWorkSuggestionKeys();
    return worksDomain
      .suggestWorkGroups(this.db)
      .filter((candidate) => !dismissed.has(candidate.key))
      .map((candidate) => ({
        key: candidate.key,
        reason: candidate.reason,
        documents: candidate.documentIds
          .map((documentId) => this.getDocument(documentId))
          .filter((document): document is DocumentDetail => Boolean(document))
      }))
      .filter((suggestion) => suggestion.documents.length >= 2);
  }

  /** 忽略一条「疑似同一著作」建议（幂等；最多保留 200 条忽略记录）。 */
  dismissWorkSuggestion(key: string): void {
    const normalized = String(key ?? '').trim();
    if (!normalized) return;
    const keys = [...this.dismissedWorkSuggestionKeys()];
    if (keys.includes(normalized)) return;
    keys.push(normalized);
    this.updateSettings({
      'works.dismissed_suggestions': JSON.stringify(keys.slice(-200))
    });
  }

  private dismissedWorkSuggestionKeys(): Set<string> {
    try {
      const parsed = JSON.parse(
        this.getSettings()['works.dismissed_suggestions'] ?? '[]'
      ) as unknown;
      return new Set(
        Array.isArray(parsed)
          ? parsed.filter((entry): entry is string => typeof entry === 'string')
          : []
      );
    } catch {
      return new Set();
    }
  }


  /**
   * 导入后按用户选择归组（P1 导入语义）。
   *
   * 只在新建条目、且用户明确选了「作为新版本导入」时调用；因此**不再用置信度当门槛**。
   * 这里只负责在候选里挑最相似的一条：DOI > 标题+第一作者 > 其余候选。
   * 归组失败不影响导入本身（文件已经落库），只记错误日志。
   */
  private linkImportedVersion(documentId: string, candidates: ImportDuplicateCandidate[]): void {
    if (candidates.length === 0) return;
    const candidate =
      candidates.find((entry) => entry.match === 'doi') ??
      candidates.find(
        (entry) =>
          entry.match === 'title' &&
          // findImportDuplicates 把同一匹配的多个理由拼成一条（如「作者一致、页数一致」）。
          entry.reasons.some((reason) => reason.split('、').includes('作者一致'))
      ) ??
      candidates[0];
    if (!candidate) return;
    try {
      worksDomain.ensureGroupForImportedVersion(this.db, documentId, candidate.id);
    } catch (error) {
      appendErrorLog(this.dataDir, 'import:group-version', error);
    }
  }
  /** 文献在 Zotero 侧的外部身份 key（未删除才有）；语义见 store/documents.ts。 */
  getDocumentExternalKey(id: string): string {
    return documentDomain.getDocumentExternalKey(this.db, id);
  }

  /** 按外部身份（含升级前旧身份）/Zotero 顶层条目 key 查已存在文献；语义见 store/documents.ts。 */
  findZoteroDocumentId(input: {
    identity?: string;
    legacyIdentity?: string;
    zoteroItemKey?: string;
  }): string | null {
    return documentDomain.findZoteroDocumentId(this.db, input);
  }

  /** 最近一次同步记录为属于该 Zotero collection 的本地文献；语义见 store/documents.ts。 */
  listZoteroCollectionDocuments(collectionKey: string): Array<{
    documentId: string;
    zoteroItemKey: string;
    zoteroMissing: boolean;
  }> {
    return documentDomain.listZoteroCollectionDocuments(this.db, collectionKey);
  }

  /** 标记/取消「Zotero 侧已删除」，返回标记是否变化；语义见 store/documents.ts。 */
  setZoteroMissing(documentId: string, missing: boolean): boolean {
    return documentDomain.setZoteroMissing(this.db, documentId, missing);
  }

  /** 清理 Zotero collection 归属（文献与条目 key 不动）；语义见 store/documents.ts。 */
  clearZoteroCollectionKey(documentId: string): void {
    documentDomain.clearZoteroCollectionKey(this.db, documentId);
  }

  // -------------------------------------------------------------------------
  // 批注域：实现已抽到 ./store/annotations.ts，Store 只留薄委托，签名/返回结构不变。
  // 拆分模式与 projects / note-assets / notes 相同（db + 显式 deps，不传 Store 实例）；
  // 事务边界、内容与 refs 同成同败、COMMIT 后回收资源与失效缓存等不变量见域模块文件头。
  // -------------------------------------------------------------------------

  /** 这篇文献里已写入过外部标识的批注 key（含软删除行）；语义见 store/annotations.ts。 */
  annotationExternalKeys(documentId: string): Set<string> {
    return annotationDomain.annotationExternalKeys(this.db, documentId);
  }

  /** 按 external_key 索引这篇文献的批注（含软删除行）；语义见 store/annotations.ts。 */
  annotationExternalIndex(
    documentId: string
  ): Map<string, { id: string; rects: string; style: string; deleted: boolean }> {
    return annotationDomain.annotationExternalIndex(this.db, documentId);
  }

  /** 只更新批注的页面几何（rects / style）；实现见 store/annotations.ts。 */
  setAnnotationGeometry(id: string, input: { rects: string; style: string }): void {
    annotationDomain.setAnnotationGeometry(this.db, id, input);
  }

  // -------------------------------------------------------------------------
  // 笔记读路径（外部稳定键）：实现已抽到 ./store/notes.ts，Store 只留薄委托。
  // -------------------------------------------------------------------------

  /** 这篇文献里已写入过外部标识的笔记 key（含软删除行）；语义见 store/notes.ts。 */
  noteExternalKeys(documentId: string): Set<string> {
    return noteDomain.noteExternalKeys(this.db, documentId);
  }


  // -------------------------------------------------------------------------
  // 文献派生文本/路径/查重：实现已抽到 ./store/documents.ts，Store 只留薄委托。
  // -------------------------------------------------------------------------

  /** 这篇文献在本机已索引到的全部文字（chunks + page_edits）；语义见 store/documents.ts。 */
  documentTextState(documentId: string): string {
    return documentDomain.documentTextState(this.db, documentId);
  }

  chunkTextStats(documentId: string): { characters: number; cjk: number } {
    return documentDomain.chunkTextStats(this.db, documentId);
  }

  /** 文献附件路径（应用副本/Zotero 热链接，含 file_stamp 校验）；语义见 store/documents.ts。 */
  getDocumentPath(id: string): string | null {
    return documentDomain.getDocumentPath(this.db, this.documentDomainDeps, id);
  }

  /**
   * 「在文件夹中显示」用的本地文件位置。
   * 只从数据库记录派生，不接受调用方传入任意路径。
   */
  getDocumentFileLocation(id: string): DocumentFileLocation {
    const row = this.db
      .prepare('SELECT storage_kind, external_path, path FROM documents WHERE id = ? AND deleted = 0')
      .get(id) as
      | { storage_kind?: string; external_path?: string; path?: string }
      | undefined;
    if (!row) throw new Error('文档不存在');
    const storageKind = String(row.storage_kind ?? '');
    const relativePath = String(row.path ?? '');
    const externalPath = String(row.external_path ?? '');
    const managedCopy = storageKind === 'copy' || storageKind === 'zotero_cache';
    const absolute = managedCopy && relativePath
      ? path.resolve(this.dataDir, relativePath)
      : externalPath;
    return {
      path: absolute,
      relativePath: managedCopy ? relativePath : '',
      storageKind,
      exists: Boolean(absolute) && existsSync(absolute),
      managedCopy
    };
  }

  /** 当前已被 documents.path 引用的相对路径（重命名/新导入时避让）。 */
  private reservedStoredPaths(): Set<string> {
    const rows = this.db
      .prepare("SELECT path FROM documents WHERE path <> ''")
      .all() as unknown as Array<{ path?: string }>;
    return new Set(rows.map((row) => String(row.path ?? '')).filter(Boolean));
  }

  /**
   * 把 PDF 副本写进 `papers/`：优先复用同内容（sha256）已有的路径（兼容历史文件），
   * 否则按「标题-作者-期刊」生成可读文件名，重名自动加 -2/-3。
   */
  private storePdfCopy(
    bytes: Uint8Array,
    sha256: string,
    parts: {
      title: string;
      author?: string;
      publication?: string;
      year?: string;
      volume?: string;
      issue?: string;
      pageRange?: string;
      fallback?: string;
    }
  ): { relativePath: string; created: boolean } {
    const reused = this.db
      .prepare("SELECT path FROM documents WHERE sha256 = ? AND deleted = 0 AND path <> '' LIMIT 1")
      .get(sha256) as { path?: string } | undefined;
    const reusedPath = String(reused?.path ?? '');
    if (reusedPath && existsSync(path.join(this.dataDir, reusedPath))) {
      return { relativePath: reusedPath, created: false };
    }
    const relativePath = allocatePdfRelativePath({
      dataDir: this.dataDir,
      reservedRelativePaths: this.reservedStoredPaths(),
      parts
    });
    const destination = path.join(this.dataDir, relativePath);
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, bytes);
    return { relativePath, created: true };
  }

  /** 删除不再被任何文献引用的资料目录文件（best-effort）。 */
  private removeStoredFileIfUnreferenced(relativePath: string): void {
    const value = String(relativePath ?? '').trim();
    if (!value) return;
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM documents WHERE path = ?')
      .get(value) as { n?: number } | undefined;
    if (Number(row?.n ?? 0) > 0) return;
    const target = path.join(this.dataDir, value);
    if (!existsSync(target)) return;
    try {
      unlinkSync(target);
    } catch {
      // 删除失败不影响主流程（下次维护可再清理）。
    }
  }

  /**
   * 按题录重命名资料目录里的 PDF 副本（历史导入的 sha256 文件名也会被整理）。
   * 只处理 copy / zotero_cache；Zotero 外部只读链接不动。
   */
  renameStoredPdfFiles(): {
    renamed: number;
    skipped: number;
    failed: Array<{ id: string; name: string; message: string }>;
  } {
    const rows = this.db
      .prepare(
        `SELECT id, name, author, publication, year, volume, issue, page_range, path,
                storage_kind
         FROM documents
         WHERE deleted = 0 AND path <> '' AND storage_kind IN ('copy', 'zotero_cache')
         ORDER BY created ASC`
      )
      .all() as unknown as Array<{
      id: string;
      name?: string;
      author?: string;
      publication?: string;
      year?: string;
      volume?: string;
      issue?: string;
      page_range?: string;
      path?: string;
    }>;
    const reserved = this.reservedStoredPaths();
    let renamed = 0;
    let skipped = 0;
    const failed: Array<{ id: string; name: string; message: string }> = [];
    for (const row of rows) {
      const oldRelative = String(row.path ?? '');
      const oldAbsolute = path.join(this.dataDir, oldRelative);
      const displayName = String(row.name ?? '');
      try {
        if (!existsSync(oldAbsolute)) {
          skipped += 1;
          continue;
        }
        const desiredStem = buildPdfFileStem({
          title: displayName,
          author: String(row.author ?? ''),
          publication: String(row.publication ?? ''),
          year: String(row.year ?? ''),
          volume: String(row.volume ?? ''),
          issue: String(row.issue ?? ''),
          pageRange: String(row.page_range ?? ''),
          fallback: path.basename(oldRelative, path.extname(oldRelative))
        });
        const currentStem = path.basename(oldRelative, path.extname(oldRelative));
        if (currentStem === desiredStem || currentStem.startsWith(`${desiredStem}-`)) {
          skipped += 1;
          continue;
        }
        reserved.delete(oldRelative);
        const nextRelative = allocatePdfRelativePath({
          dataDir: this.dataDir,
          reservedRelativePaths: reserved,
          parts: {
            title: displayName,
            author: String(row.author ?? ''),
            publication: String(row.publication ?? ''),
            year: String(row.year ?? ''),
            volume: String(row.volume ?? ''),
            issue: String(row.issue ?? ''),
            pageRange: String(row.page_range ?? '')
          }
        });
        const nextAbsolute = path.join(this.dataDir, nextRelative);
        mkdirSync(path.dirname(nextAbsolute), { recursive: true });
        renameSync(oldAbsolute, nextAbsolute);
        this.db.prepare('UPDATE documents SET path = ? WHERE id = ?').run(nextRelative, row.id);
        // 版面缓存按绝对路径存：跟随改名迁移，避免改名后被迫重新解析整本书。
        try {
          this.db
            .prepare('UPDATE OR IGNORE structure_pages SET path = ? WHERE path = ?')
            .run(nextAbsolute, oldAbsolute);
        } catch {
          // 迁移失败只影响缓存复用，下次读取会按新路径重建。
        }
        this.layoutCache.delete(oldAbsolute);
        reserved.add(nextRelative);
        renamed += 1;
      } catch (error) {
        failed.push({
          id: row.id,
          name: displayName,
          message: error instanceof Error ? error.message : String(error)
        });
      }
    }
    this.invalidateReferenceGraphCache();
    return { renamed, skipped, failed };
  }


  /** 导入查重候选（文件/DOI/标题/Zotero）；语义见 store/documents.ts。 */
  findImportDuplicates(input: {
    sha256?: string;
    doi?: string;
    externalKey?: string;
    title?: string;
    author?: string;
    publication?: string;
    pages?: number;
  }): ImportDuplicateCandidate[] {
    return documentDomain.findImportDuplicates(this.db, input);
  }

  /**
   * 旧版本的 PDF.js 没有加载 GBK CMap，中文文本会被索引成标点碎片。
   * 这里在后台对“有中文标题但索引里没有中文”的旧文档重建一次 chunks。
   */
  async reindexLegacyChunks(): Promise<void> {
    const marker = this.db
      .prepare("SELECT value FROM schema_meta WHERE key = 'text_index_v3'")
      .get() as { value?: string } | undefined;
    if (marker?.value === 'done') return;
    const docs = this.db
      .prepare('SELECT id, name, pages FROM documents WHERE deleted = 0')
      .all() as unknown as Array<{ id: string; name: string; pages: number }>;
    for (const doc of docs) {
      const sample = this.db
        .prepare('SELECT text FROM chunks WHERE document_id = ? LIMIT 100')
        .all(doc.id) as unknown as Array<{ text: string }>;
      const joined = sample.map((row) => row.text).join('');
      const needsCjkFix = /[\u3400-\u9fff]/.test(doc.name) && !/[\u3400-\u9fff]/.test(joined);
      // 期刊论文通常是双栏；短文档重建一次，恢复左右栏阅读顺序。
      const needsColumnOrder = doc.pages <= 20 && sample.length > 0;
      if (!needsCjkFix && !needsColumnOrder) continue;
      const filePath = this.getDocumentPath(doc.id);
      if (!filePath) continue;
      try {
        const parsed = await parsePdf(new Uint8Array(readFileSync(filePath)));
        this.writeChunks(doc.id, parsed.chunks);
        this.db
          .prepare('UPDATE documents SET pages = ? WHERE id = ?')
          .run(parsed.pages, doc.id);
      } catch {
        // 单个文档解析失败不影响应用启动，下次启动会再试。
      }
    }
    this.db
      .prepare("INSERT OR REPLACE INTO schema_meta(key, value) VALUES ('text_index_v3', 'done')")
      .run();
  }

  async importDocument(
    sourcePath: string,
    nameOverride?: string,
    confirmDuplicate = false,
    options?: {
      onProgress?: (progress: ImportProgress) => void;
      isCancelled?: () => boolean;
      /**
       * 用户确认「这是同一著作的另一个版本」时传 true：导入后按高置信规则归组。
       * 缺省 false —— 查重确认只表示「允许作为新文献导入」，**不**自动改变著作分组。
       */
      groupAsVersion?: boolean;
    }
  ): Promise<DocumentDetail> {
    options?.onProgress?.({ stage: 'reading', percent: 5 });
    const resolved = path.resolve(sourcePath);
    if (!existsSync(resolved)) {
      throw new Error('文件不存在');
    }
    const stats = statSync(resolved);
    if (!stats.isFile()) throw new Error('不是文件');
    const bytes = readFileSync(resolved);
    if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw new Error('只支持 PDF 文件');
    }
    options?.onProgress?.({ stage: 'hashing', percent: 15 });

    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const existing = this.db
      .prepare('SELECT id FROM documents WHERE sha256 = ? AND deleted = 0')
      .get(sha256) as unknown as { id: string } | undefined;
    if (existing) {
      const document = this.getDocument(existing.id);
      if (document) {
        if (confirmDuplicate) return document;
        throw new DuplicateImportError(
          [
            {
              id: document.id,
              name: document.name,
              pages: document.pages,
              author: document.author,
              publication: document.publication,
              doi: '',
              match: 'file',
              reasons: ['文件内容完全相同']
            }
          ],
          false
        );
      }
    }

    if (options?.isCancelled?.()) throw new ImportCancelledError();
    options?.onProgress?.({ stage: 'parsing', percent: 30 });
    // 解析在 worker 线程：把 isCancelled 轮询接到 AbortSignal 上，取消能中断 worker 任务
    // （排队时直接出队，执行中 terminate 该 worker），错误仍映射成 ImportCancelledError。
    const controller = new AbortController();
    const cancelPoll = options?.isCancelled
      ? setInterval(() => {
          if (options.isCancelled?.()) controller.abort();
        }, 100)
      : null;
    cancelPoll?.unref?.();
    let parsed: ParsedPdf;
    try {
      parsed = await parsePdf(new Uint8Array(bytes), { signal: controller.signal });
    } catch (error) {
      if (error instanceof PdfParseCancelledError) throw new ImportCancelledError();
      throw error;
    } finally {
      if (cancelPoll) clearInterval(cancelPoll);
    }
    options?.onProgress?.({ stage: 'parsing', percent: 75 });
    if (options?.isCancelled?.()) throw new ImportCancelledError();
    const name = nameOverride?.trim() || path.basename(resolved);
    const candidates = this.findImportDuplicates({
      doi: parsed.doi,
      title: name,
      author: parsed.author,
      publication: parsed.publication,
      pages: parsed.pages
    });
    if (candidates.length > 0 && !confirmDuplicate) {
      throw new DuplicateImportError(candidates, true);
    }
    if (options?.isCancelled?.()) throw new ImportCancelledError();
    options?.onProgress?.({ stage: 'writing', percent: 85 });
    const id = randomUUID();
    const { relativePath } = this.storePdfCopy(bytes, sha256, {
      title: name,
      author: parsed.author,
      publication: parsed.publication,
      fallback: path.basename(resolved, path.extname(resolved))
    });

    this.db
      .prepare(
        `INSERT INTO documents
         (id, name, pages, current_page, created, deleted, storage_kind, tags, author, creators_json,
          publication, year, volume, issue, page_range, doi, title_key, sha256, size_bytes, path,
          metadata_source, manual_order)
         VALUES (?, ?, ?, 1, ?, 0, 'copy', '[]', ?, ?, ?, '', '', '', '', ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        name,
        parsed.pages,
        new Date().toISOString(),
        parsed.author,
        JSON.stringify(parseAuthorTextToCreators(parsed.author ?? '')),
        parsed.publication,
        parsed.doi,
        normalizeKey(name),
        sha256,
        stats.size,
        relativePath,
        parsed.metadataSource,
        this.nextManualOrder()
      );

    this.writeChunks(id, parsed.chunks);
    this.invalidateReferenceGraphCache();
    // 查重确认本身不等于「同一著作」：只有用户明确选择「作为新版本导入」时才归组。
    // 选择「作为独立文献导入」时保持 work_id=''，之后可在文献信息里手动合并。
    if (options?.groupAsVersion) this.linkImportedVersion(id, candidates);

    const document = this.getDocument(id);
    if (!document) throw new Error('导入后无法读取文档');
    options?.onProgress?.({ stage: 'done', percent: 100 });
    return document;
  }

  async importZoteroDocument(input: {
    identity: string;
    /** 升级前的旧身份（不含 Server-ID/路径）；只用于命中已有记录，避免重复导入。 */
    legacyIdentity?: string;
    title: string;
    author: string;
    /** Zotero 责任者（作者/编辑/译者…）；不传时按 author 文本回填。 */
    creators?: unknown;
    publication?: string;
    /** 图书出版地（Zotero place 字段；空串=未知）。 */
    publisherPlace?: string;
    /** 发表年份（Zotero date 里取 4 位年份；空串=未知）。 */
    year?: string;
    /** 卷号（Zotero volume；空串=未知）。 */
    volume?: string;
    /** 期数（Zotero issue；空串=未知）。 */
    issue?: string;
    /** 文献页码/起止页（Zotero pages；空串=未知）。 */
    pageRange?: string;
    doi?: string;
    /** 父条目的 Zotero itemType 原文（如 book / journalArticle / thesis）；独立附件为空串。 */
    docType?: string;
    /**
     * 顶层 Zotero 条目 key（父条目；独立附件就是附件自身）。
     *
     * collection 增量同步按它命中已有本地文献并就地更新；直接打开附件时也写下来，
     * 这样之后把该条目纳入 collection 同步仍能对上。旧记录没有该列时为空串。
     */
    zoteroItemKey?: string;
    /** 本次导入所属的 Zotero collection key（collection 同步用）；不传则保留原值。 */
    zoteroCollectionKey?: string;
    /**
     * 是否保留本地已存在的标题（`zotero.sync_preserve_local_title` 开关）。
     *
     * 仅作用于**已存在**的本地文献：本地标题非空、不是占位标题、且与传入标题
     * 不同时，保留本地标题（其余字段仍按来源优先级合并）；新建条目没有本地标题，
     * 一律使用传入值。
     */
    preserveLocalTitle?: boolean;
    externalPath?: string;
    bytes?: Uint8Array;
    confirmDuplicate?: boolean;
    /** 用户确认「这是同一著作的另一个版本」时传 true：导入后按高置信规则归组。 */
    groupAsVersion?: boolean;
    /**
     * 用户是否直接打开了某个附件条目（而不是打开父条目让应用挑第一份 PDF）。
     * 同一条目的第二份 PDF 必须据此当成**新条目**，不能当成「同一附件换身份」覆盖旧文献。
     */
    requestedAsAttachment?: boolean;
  }): Promise<ZoteroDocumentImportResult> {
    const bytes = input.externalPath
      ? new Uint8Array(readFileSync(input.externalPath))
      : input.bytes;
    if (!bytes) throw new Error('Zotero 附件没有内容');
    if (Buffer.from(bytes.subarray(0, 5)).toString('latin1') !== '%PDF-') {
      throw new Error('Zotero 返回内容不是 PDF');
    }
    const parsed = await parsePdf(bytes);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const external = Boolean(input.externalPath);
    const stamp = input.externalPath
      ? `${statSync(input.externalPath).size}:${Math.trunc(statSync(input.externalPath).mtimeMs)}`
      : `${bytes.byteLength}:${Date.now()}`;
    const legacy = input.legacyIdentity?.trim() ?? '';
    const zoteroKey = input.zoteroItemKey?.trim() ?? '';
    let old = (
      legacy && legacy !== input.identity
        ? this.db
            .prepare(
              'SELECT * FROM documents WHERE external_key = ? OR external_key = ? LIMIT 1'
            )
            .get(input.identity, legacy)
        : this.db
            .prepare('SELECT * FROM documents WHERE external_key = ?')
            .get(input.identity)
    ) as Record<string, unknown> | undefined;
    // 附件被 Zotero 重建/换路径后 identity 会变：再按 Zotero 顶层条目 key 兜底，
    // 保证 collection 增量同步永远就地更新同一行，而不是插入重复文献。
    let matchedByZoteroKey = false;
    if (!old && zoteroKey) {
      old = this.db
        .prepare(
          'SELECT * FROM documents WHERE zotero_item_key = ? ORDER BY deleted ASC, rowid ASC LIMIT 1'
        )
        .get(zoteroKey) as Record<string, unknown> | undefined;
      matchedByZoteroKey = Boolean(old);
    }
    // P2：用户显式打开的是**另一份附件**（同父条目、不同附件 key、内容也不同）：
    // 这不是「同一附件换身份」，按新条目导入；后续查重会走正常三选一（新版本/独立）。
    if (old && matchedByZoteroKey && input.requestedAsAttachment) {
      const previousAttachmentKey = zoteroAttachmentKey(String(old.external_key ?? ''));
      const requestedAttachmentKey =
        zoteroAttachmentKey(input.identity) || zoteroAttachmentKey(legacy);
      const sameContent = Boolean(old.sha256) && String(old.sha256) === sha256;
      if (
        previousAttachmentKey &&
        requestedAttachmentKey &&
        previousAttachmentKey !== requestedAttachmentKey &&
        !sameContent
      ) {
        old = undefined;
        matchedByZoteroKey = false;
      }
    }
    if (old && Number(old.deleted ?? 0) === 1) {
      throw new Error('该附件已在应用回收站，请先恢复或彻底移除其应用记录');
    }
    // 同一条目的「另一份 PDF」不能被当成「同一附件换了身份」而就地覆盖：
    // 覆盖会换掉 path/sha256/pages/file_stamp，批注与索引仍指向旧页码，坐标就失真了。
    // 附件身份（identity）里含附件 item key，可从旧记录的 external_key 里取出比较。
    const oldExternalKey = String(old?.external_key ?? '');
    const oldAttachmentKey = zoteroAttachmentKey(oldExternalKey);
    const incomingAttachmentKey =
      zoteroAttachmentKey(input.identity) || zoteroAttachmentKey(legacy);
    let attachmentWarning = '';
    if (old && matchedByZoteroKey && incomingAttachmentKey) {
      if (oldAttachmentKey && oldAttachmentKey !== incomingAttachmentKey) {
        // 例外：内容完全相同（sha256 一致）= Zotero 侧重建/重传了同一份 PDF。
        // 这时页码坐标系不变，允许更新附件标识，否则该条目每次同步都会失败且无法自愈。
        const sameContent = Boolean(old.sha256) && String(old.sha256) === sha256;
        if (!sameContent) {
          throw new Error(
            '这个 Zotero 条目已有另一份 PDF 附件：当前版本一条文献只对应一份 PDF，' +
              '为避免覆盖后页码与批注错位，本次未改动原有文献。'
          );
        }
      }
      if (!oldAttachmentKey) {
        attachmentWarning =
          '无法确认原有 Zotero 附件的身份（旧记录没有附件标识），已按同一条目就地更新；' +
          '如果这是另一份 PDF，请核对页码与批注位置。';
      }
    }
    const generic = new Set(['full text pdf', 'full text', 'pdf', '全文']);
    const incomingTitle = input.title || 'Zotero 文献';
    const title =
      old && !generic.has(String(old.name ?? '').trim().toLowerCase())
        ? String(old.name)
        : incomingTitle;
    const incomingDoi = normalizeDoi(input.doi ?? '') || parsed.doi;
    const doi = old ? String(old.doi ?? '') || incomingDoi : incomingDoi;
    // 父条目 itemType 原文；独立附件/父条目不可读时为空串（= 未分类）。
    const docType = input.docType ? this.documentTypeOf(input.docType) : '';
    if (old && !input.confirmDuplicate) {
      throw new DuplicateImportError(
        [
          {
            id: String(old.id),
            name: title,
            pages: Number(old.pages ?? parsed.pages),
            author: String(old.author ?? input.author),
            publication: String(old.publication ?? input.publication ?? ''),
            doi,
            match: 'zotero',
            reasons: ['Zotero 条目相同']
          }
        ],
        false
      );
    }
    const candidates = this.findImportDuplicates({
      doi: incomingDoi,
      title: incomingTitle,
      author: input.author,
      publication: input.publication ?? '',
      pages: parsed.pages
    });
    if (candidates.length > 0 && !input.confirmDuplicate) {
      throw new DuplicateImportError(candidates, true);
    }
    // 题录合并：Zotero 来源（优先级高于 PDF 元数据/首页/文件名），但绝不覆盖
    // 用户手动改过的值（metadata_source='manual'）；未知来源按最低处理。
    const existingSource = normalizeMetadataSource(old?.metadata_source);
    // 「保留本地标题」开关只作用于已存在且带有真实标题的文献：本地标题为空或是
    // 占位标题（Full Text PDF 等）时视为没有本地标题，一律用传入值。
    const localTitle = String(old?.name ?? '');
    const localTitleUsable =
      Boolean(old) &&
      Boolean(localTitle.trim()) &&
      !generic.has(localTitle.trim().toLowerCase());
    const preserveTitle =
      Boolean(input.preserveLocalTitle) &&
      localTitleUsable &&
      localTitle.trim() !== incomingTitle.trim();
    const mergedTitle = preserveTitle
      ? { value: localTitle, applied: false }
      : localTitleUsable
        ? mergeMetadataField(localTitle, existingSource, incomingTitle, 'zotero')
        : { value: incomingTitle, applied: true };
    const mergedAuthor = mergeMetadataField(
      String(old?.author ?? ''),
      existingSource,
      input.author,
      'zotero'
    );
    // 责任者与 author 走同一套来源优先级：author 被本地手工值保留时沿用旧 creators，
    // 否则用 Zotero 传来的多角色列表；都没有就按合并后的 author 文本回填。
    const incomingCreators = normalizeCreators(input.creators ?? []);
    const creatorsForRow =
      mergedAuthor.value === input.author && incomingCreators.length > 0
        ? incomingCreators
        : parseCreatorsJson(String(old?.creators_json ?? ''), mergedAuthor.value);
    const creatorsJson = JSON.stringify(creatorsForRow);
    const mergedPublication = mergeMetadataField(
      String(old?.publication ?? ''),
      existingSource,
      input.publication ?? '',
      'zotero'
    );
    const mergedPublisherPlace = mergeMetadataField(
      String(old?.publisher_place ?? ''),
      existingSource,
      input.publisherPlace ?? '',
      'zotero'
    );
    const mergedYear = mergeMetadataField(
      String(old?.year ?? ''),
      existingSource,
      input.year ?? '',
      'zotero'
    );
    const mergedVolume = mergeMetadataField(
      String(old?.volume ?? ''),
      existingSource,
      input.volume ?? '',
      'zotero'
    );
    const mergedIssue = mergeMetadataField(
      String(old?.issue ?? ''),
      existingSource,
      input.issue ?? '',
      'zotero'
    );
    const mergedPageRange = mergeMetadataField(
      String(old?.page_range ?? ''),
      existingSource,
      input.pageRange ?? '',
      'zotero'
    );
    const mergedDoi = mergeMetadataField(
      String(old?.doi ?? ''),
      existingSource,
      incomingDoi,
      'zotero'
    );
    const zoteroApplied =
      mergedTitle.applied ||
      mergedAuthor.applied ||
      mergedPublication.applied ||
      mergedPublisherPlace.applied ||
      mergedYear.applied ||
      mergedVolume.applied ||
      mergedIssue.applied ||
      mergedPageRange.applied ||
      mergedDoi.applied;
    const metadataSource = highestMetadataSource(existingSource, zoteroApplied ? 'zotero' : null);
    const storedZoteroItemKey = zoteroKey || String(old?.zotero_item_key ?? '');
    const storedCollectionKey =
      input.zoteroCollectionKey?.trim() || String(old?.zotero_collection_key ?? '');
    const id = old ? String(old.id) : randomUUID();
    let storedPath = '';
    if (!external) {
      storedPath = this.storePdfCopy(bytes, sha256, {
        title: mergedTitle.value,
        author: mergedAuthor.value,
        publication: mergedPublication.value,
        year: mergedYear.value,
        volume: mergedVolume.value,
        issue: mergedIssue.value,
        pageRange: mergedPageRange.value,
        fallback: input.title
      }).relativePath;
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (old) {
        this.db
          .prepare(
            `UPDATE documents SET name = ?, pages = ?, current_page = MIN(current_page, ?),
               storage_kind = ?, external_path = ?, external_key = ?, file_stamp = ?,
               author = ?, creators_json = ?, publication = ?, publisher_place = ?, year = ?, volume = ?, issue = ?, page_range = ?, doi = ?,
               doc_type = CASE WHEN doc_type = '' AND ? <> '' THEN ? ELSE doc_type END,
               title_key = ?,
               sha256 = ?, size_bytes = ?, path = ?,
               metadata_source = ?, zotero_item_key = ?, zotero_collection_key = ?,
               zotero_missing = 0
             WHERE id = ?`
          )
          .run(
            mergedTitle.value,
            parsed.pages,
            parsed.pages,
            external ? 'zotero' : 'zotero_cache',
            input.externalPath ?? '',
            input.identity,
            stamp,
            mergedAuthor.value,
            creatorsJson,
            mergedPublication.value,
            mergedPublisherPlace.value,
            mergedYear.value,
            mergedVolume.value,
            mergedIssue.value,
            mergedPageRange.value,
            mergedDoi.value,
            docType,
            docType,
            normalizeKey(mergedTitle.value),
            sha256,
            bytes.byteLength,
            storedPath,
            metadataSource ?? '',
            storedZoteroItemKey,
            storedCollectionKey,
            id
          );
      } else {
        this.db
          .prepare(
            `INSERT INTO documents
               (id, name, pages, current_page, created, deleted, storage_kind, external_path,
                external_key, file_stamp, tags, author, creators_json, publication, publisher_place, year, volume, issue, page_range,
                doi, title_key, sha256, size_bytes, path, doc_type, metadata_source,
                zotero_item_key, zotero_collection_key, zotero_missing, manual_order)
             VALUES (?, ?, ?, 1, ?, 0, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
          )
          .run(
            id,
            mergedTitle.value,
            parsed.pages,
            new Date().toISOString(),
            external ? 'zotero' : 'zotero_cache',
            input.externalPath ?? '',
            input.identity,
            stamp,
            mergedAuthor.value,
            creatorsJson,
            mergedPublication.value,
            mergedPublisherPlace.value,
            mergedYear.value,
            mergedVolume.value,
            mergedIssue.value,
            mergedPageRange.value,
            mergedDoi.value,
            normalizeKey(mergedTitle.value),
            sha256,
            bytes.byteLength,
            storedPath,
            docType,
            'zotero',
            storedZoteroItemKey,
            storedCollectionKey,
            this.nextManualOrder()
          );
      }
      this.writeChunks(id, parsed.chunks);
      // 只有新建条目、且用户明确选择「作为新版本」时才归组；就地更新不动分组。
      if (!old && input.groupAsVersion) this.linkImportedVersion(id, candidates);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.invalidateReferenceGraphCache();
    const document = this.getDocument(id);
    if (!document) throw new Error('导入 Zotero 文献后无法读取');
    const result: ZoteroDocumentImportResult = preserveTitle
      ? { ...document, localTitlePreserved: true }
      : document;
    return attachmentWarning ? { ...result, warning: attachmentWarning } : result;
  }

  async snapshotZoteroDocument(documentId: string): Promise<DocumentDetail> {
    const row = this.db
      .prepare(
        `SELECT storage_kind, external_path, author, creators_json, publication, year, volume, issue, page_range,
                metadata_source, name, path
         FROM documents WHERE id = ? AND deleted = 0`
      )
      .get(documentId) as
      | {
          storage_kind?: string;
          external_path?: string;
          author?: string;
          creators_json?: string;
          publication?: string;
          year?: string;
          volume?: string;
          issue?: string;
          page_range?: string;
          metadata_source?: string;
          name?: string;
          path?: string;
        }
      | undefined;
    if (!row) throw new Error('文献不存在');
    if (row.storage_kind !== 'zotero') {
      throw new Error('只有 Zotero 只读链接需要保存为本机副本');
    }
    const external = String(row.external_path ?? '');
    if (!external || !existsSync(external)) {
      throw new Error('Zotero 附件当前不可用（文件不存在）');
    }
    const bytes = new Uint8Array(readFileSync(external));
    if (Buffer.from(bytes.subarray(0, 5)).toString('latin1') !== '%PDF-') {
      throw new Error('Zotero 附件不是有效的 PDF');
    }
    const parsed = await parsePdf(bytes);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const oldStoredPath = String(row.path ?? '');
    // 保存副本只补空缺：题录已由 Zotero（更高优先级）写入时，不用 PDF 元数据覆盖。
    const existingSource = normalizeMetadataSource(row.metadata_source);
    const mergedAuthor = mergeMetadataField(
      String(row.author ?? ''),
      existingSource,
      parsed.author,
      'pdf_xmp'
    );
    // 责任者跟随 author 的合并结果：author 没被改写就保留原 creators。
    const snapshotCreatorsJson = JSON.stringify(
      mergedAuthor.applied
        ? parseAuthorTextToCreators(mergedAuthor.value)
        : parseCreatorsJson(String(row.creators_json ?? ''), mergedAuthor.value)
    );
    const mergedPublication = mergeMetadataField(
      String(row.publication ?? ''),
      existingSource,
      parsed.publication,
      'pdf_xmp'
    );
    const metadataSource = highestMetadataSource(
      existingSource,
      mergedAuthor.applied || mergedPublication.applied ? 'pdf_xmp' : null
    );
    const relative = this.storePdfCopy(bytes, sha256, {
      title: String(row.name ?? ''),
      author: mergedAuthor.value,
      publication: mergedPublication.value,
      year: String(row.year ?? ''),
      volume: String(row.volume ?? ''),
      issue: String(row.issue ?? ''),
      pageRange: String(row.page_range ?? ''),
      fallback: 'document'
    }).relativePath;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `UPDATE documents SET pages = ?, current_page = MIN(current_page, ?),
             storage_kind = 'copy', external_path = '', external_key = '',
             file_stamp = '', sha256 = ?, size_bytes = ?, path = ?,
             author = ?, creators_json = ?, publication = ?, metadata_source = ?
           WHERE id = ?`
        )
        .run(
          parsed.pages,
          parsed.pages,
          sha256,
          bytes.byteLength,
          relative,
          mergedAuthor.value,
          snapshotCreatorsJson,
          mergedPublication.value,
          metadataSource ?? '',
          documentId
        );
      this.writeChunks(documentId, parsed.chunks);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    if (oldStoredPath && oldStoredPath !== relative) {
      this.removeStoredFileIfUnreferenced(oldStoredPath);
    }
    this.invalidateReferenceGraphCache();
    const document = this.getDocument(documentId);
    if (!document) throw new Error('保存本机副本后无法读取文献');
    return document;
  }

  private writeChunks(documentId: string, chunks: ParsedChunk[]): void {
    const oldChunks = this.db
      .prepare('SELECT rowid AS rowid FROM chunks WHERE document_id = ?')
      .all(documentId) as unknown as Array<{ rowid: number }>;
    const deleteFts = this.db.prepare('DELETE FROM chunks_fts WHERE rowid = ?');
    for (const chunk of oldChunks) deleteFts.run(chunk.rowid);
    this.db.prepare('DELETE FROM chunks WHERE document_id = ?').run(documentId);

    const insertChunk = this.db.prepare(
      `INSERT INTO chunks(id, document_id, page, text, bbox, bbox_space)
       VALUES (?, ?, ?, ?, ?, 'visual')`
    );
    const insertFts = this.db.prepare('INSERT INTO chunks_fts(rowid, text) VALUES (?, ?)');
    for (const chunk of chunks) {
      const chunkId = `${documentId}:${chunk.page}:${randomUUID()}`;
      const result = insertChunk.run(chunkId, documentId, chunk.page, chunk.text, chunk.bbox);
      insertFts.run(Number(result.lastInsertRowid), chunk.text);
    }
  }

  async relinkDocument(id: string, sourcePath: string): Promise<RelinkResult> {
    const existing = this.getDocument(id);
    if (!existing) throw new Error('文档不存在');
    const pagesBefore = existing.pages;
    const resolved = path.resolve(sourcePath);
    if (!existsSync(resolved)) throw new Error('文件不存在');
    const stats = statSync(resolved);
    if (!stats.isFile()) throw new Error('不是文件');
    const bytes = readFileSync(resolved);
    if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw new Error('只支持 PDF 文件');
    }

    const parsed = await parsePdf(new Uint8Array(bytes));
    const oldPath = this.getDocumentPath(id);
    const oldRelativePath = String(
      (this.db.prepare('SELECT path FROM documents WHERE id = ?').get(id) as
        | { path?: string }
        | undefined)?.path ?? ''
    );
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    // 题录按来源优先级合并：relink 来自 PDF 元数据，不能覆盖 Zotero / 用户手改的值。
    const existingSource = existing.metadataSource ?? null;
    const mergedAuthor = mergeMetadataField(
      existing.author,
      existingSource,
      parsed.author,
      'pdf_xmp'
    );
    const mergedPublication = mergeMetadataField(
      existing.publication,
      existingSource,
      parsed.publication,
      'pdf_xmp'
    );
    // 责任者跟随 author 的合并结果：author 没被改写就保留原 creators。
    const relinkCreatorsJson = JSON.stringify(
      mergedAuthor.applied
        ? parseAuthorTextToCreators(mergedAuthor.value)
        : normalizeCreators(existing.creators ?? parseAuthorTextToCreators(mergedAuthor.value))
    );
    const metadataSource = highestMetadataSource(
      existingSource,
      mergedAuthor.applied || mergedPublication.applied ? 'pdf_xmp' : null
    );
    const { relativePath, created: createdStoredFile } = this.storePdfCopy(bytes, sha256, {
      title: existing.name,
      author: mergedAuthor.value,
      publication: mergedPublication.value,
      year: existing.year ?? '',
      volume: existing.volume ?? '',
      issue: existing.issue ?? '',
      pageRange: existing.pageRange ?? '',
      fallback: path.basename(resolved, path.extname(resolved))
    });
    const destination = path.join(this.dataDir, relativePath);

    try {
      this.db.exec('BEGIN IMMEDIATE');
      this.db
        .prepare(
          `UPDATE documents SET pages = ?, current_page = MIN(current_page, ?), sha256 = ?,
             size_bytes = ?, path = ?, storage_kind = 'copy', external_path = '', external_key = '',
             file_stamp = '', author = ?, creators_json = ?, publication = ?, metadata_source = ?
           WHERE id = ? AND deleted = 0`
        )
        .run(
          parsed.pages,
          parsed.pages,
          sha256,
          stats.size,
          relativePath,
          mergedAuthor.value,
          relinkCreatorsJson,
          mergedPublication.value,
          metadataSource ?? '',
          id
        );
      this.writeChunks(id, parsed.chunks);
      // relink 换到新 sha 路径后，旧路径的页版面缓存已经没有对应文献：按旧 path 清掉，
      // 否则反复重连会让 structure_pages 持续变大（新 path 的缓存保留）。
      if (oldPath && oldPath !== destination) {
        this.db.prepare('DELETE FROM structure_pages WHERE path = ?').run(oldPath);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      if (createdStoredFile && existsSync(destination)) unlinkSync(destination);
      throw error;
    }

    if (oldRelativePath && oldRelativePath !== relativePath) {
      this.removeStoredFileIfUnreferenced(oldRelativePath);
    }
    if (oldPath) this.layoutCache.delete(oldPath);
    // 已设置的“无关区域”规则同样要作用于新文件：否则被屏蔽的页眉/页脚会重新进入正文；
    // 检索索引同样套用 page_masks.all_regions。
    if (this.listPageMasks(id).length > 0) {
      const pages = Array.from({ length: parsed.pages }, (_, index) => index + 1);
      await this.rebuildMaskedChunks(id, pages);
    }
    const outOfRange = this.db
      .prepare(
        'SELECT COUNT(*) AS count FROM annotations WHERE document_id = ? AND deleted = 0 AND page > ?'
      )
      .get(id, parsed.pages) as unknown as { count: number };
    const notes: string[] = [];
    if (pagesBefore !== parsed.pages) {
      notes.push(
        `文献页数由 ${pagesBefore} 页变为 ${parsed.pages} 页：原有批注与笔记的页码可能已错位，请逐条核对后再使用。`
      );
    }
    if (Number(outOfRange.count ?? 0) > 0) {
      notes.push(
        `其中 ${Number(outOfRange.count)} 条批注的页码超出了新文件的页数，已无法定位到原文。`
      );
    }
    const document = this.getDocument(id);
    if (!document) throw new Error('重新连接后无法读取文档');
    this.invalidateReferenceGraphCache();
    return {
      ...document,
      page_count_before: pagesBefore,
      page_count_after: parsed.pages,
      annotations_out_of_range: Number(outOfRange.count ?? 0),
      warning: notes.join(' ') || null
    };
  }

  // -------------------------------------------------------------------------
  // 文献写路径（字段更新/默认排序拖拽/标签/回收站）：实现已抽到 ./store/documents.ts。
  // 彻底删除 purgeDocument（跨批注/笔记/会话/分块级联）仍在下方，不属于本域。
  // -------------------------------------------------------------------------

  /** 更新文献字段（阅读进度/标题/作者/类型/文件夹）；字段级合并语义见 store/documents.ts。 */
  updateDocument(
    id: string,
    input: {
      currentPage?: number;
      name?: string;
      author?: string;
      /** 题录责任者（作者/编辑/译者/贡献者/审稿人）；写入时同步 author 展示文本。 */
      creators?: unknown;
      /** 发表年份（4 位数字文本；空串=未知）。 */
      year?: string;
      /** 卷号（如 12 / Vol. 12；空串=未知）。 */
      volume?: string;
      /** 期数（如 3 / 2024-3；空串=未知）。 */
      issue?: string;
      /** 文献页码/起止页（如 123-145；空串=未知）。 */
      pageRange?: string;
      /** 期刊 / 会议 / 出版社（空串=未知）。 */
      publication?: string;
      /** 图书出版地（GB/T 7714「出版地: 出版社」；空串=未知，期刊论文不用）。 */
      publisherPlace?: string;
      /** DOI 或稳定标识（空串=未知）。 */
      doi?: string;
      /** 文献类型（Zotero itemType 原文）；空串恢复为「未分类」。 */
      docType?: string;
      /** 文件夹 id；空串表示移到「未分类」。 */
      folderId?: string;
      /** 版本标注（如「中译本」「第 2 版」）；空串清空。 */
      versionLabel?: string;
      /** 题录语言：'' = 未设置（自动识别）/ zh-CN / en-US。 */
      language?: string;
    }
  ): DocumentDetail | null {
    return documentDomain.updateDocument(this.db, this.documentDomainDeps, id, input);
  }

  /**
   * 把外部题录（目前是 Crossref / DOI 查询结果，来源记为 network）合并进文献。
   *
   * 合并规则与 Zotero/PDF 导入一致（见 metadata-provenance）：空字段补全；manual、
   * zotero 的已有值不被覆盖；network 可覆盖 pdf_xmp / pdf_first_page / filename / 未知来源。
   * 返回更新后的文献与本次实际写入的字段名，供界面刷新草稿。
   */
  applyNetworkMetadata(
    id: string,
    incoming: CrossrefMetadata
  ): { document: DocumentDetail; appliedFields: string[] } {
    const old = this.db
      .prepare('SELECT * FROM documents WHERE id = ? AND deleted = 0')
      .get(id) as Record<string, unknown> | undefined;
    if (!old) throw new Error('文献不存在');
    const existingSource = normalizeMetadataSource(old.metadata_source);
    const appliedFields: string[] = [];
    const merge = (column: string, value: string | undefined, field: string): MergedMetadataField => {
      const merged = mergeMetadataField(String(old[column] ?? ''), existingSource, value ?? '', 'network');
      if (merged.applied) appliedFields.push(field);
      return merged;
    };
    const mergedName = merge('name', incoming.title, 'name');
    const incomingCreators = normalizeCreators(incoming.creators ?? []);
    const incomingAuthorText = creatorsToAuthorText(incomingCreators);
    const mergedAuthor: MergedMetadataField = incomingAuthorText
      ? merge('author', incomingAuthorText, 'author')
      : { value: String(old.author ?? ''), applied: false };
    let creatorsForRow = parseCreatorsJson(
      String(old.creators_json ?? ''),
      String(old.author ?? '')
    );
    if (
      incomingCreators.length > 0 &&
      (mergedAuthor.applied ||
        shouldOverwriteMetadataValue({
          existingValue: String(old.creators_json ?? ''),
          existingSource,
          incomingSource: 'network'
        }))
    ) {
      creatorsForRow = incomingCreators;
      if (!appliedFields.includes('creators')) appliedFields.push('creators');
    }
    const mergedPublication = merge('publication', incoming.publication, 'publication');
    const mergedPublisherPlace = merge('publisher_place', incoming.publisherPlace, 'publisherPlace');
    const mergedYear = merge('year', incoming.year, 'year');
    const mergedVolume = merge('volume', incoming.volume, 'volume');
    const mergedIssue = merge('issue', incoming.issue, 'issue');
    const mergedPageRange = merge('page_range', incoming.pageRange, 'pageRange');
    const mergedDoi = merge('doi', incoming.doi, 'doi');
    let docType = String(old.doc_type ?? '');
    if (!docType && incoming.docType) {
      docType = this.documentTypeOf(incoming.docType);
      if (docType) appliedFields.push('docType');
    }
    if (appliedFields.length === 0) {
      const document = this.getDocument(id);
      if (!document) throw new Error('文献不存在');
      return { document, appliedFields };
    }
    const metadataSource = highestMetadataSource(existingSource, 'network') ?? '';
    this.db
      .prepare(
        `UPDATE documents SET name = ?, title_key = ?, author = ?, creators_json = ?,
           publication = ?, publisher_place = ?, year = ?, volume = ?, issue = ?, page_range = ?, doi = ?,
           doc_type = ?, metadata_source = ?
         WHERE id = ? AND deleted = 0`
      )
      .run(
        mergedName.value,
        normalizeKey(mergedName.value),
        mergedAuthor.value,
        JSON.stringify(creatorsForRow),
        mergedPublication.value,
        mergedPublisherPlace.value,
        mergedYear.value,
        mergedVolume.value,
        mergedIssue.value,
        mergedPageRange.value,
        mergedDoi.value,
        docType,
        metadataSource,
        id
      );
    this.invalidateReferenceGraphCache();
    const document = this.getDocument(id);
    if (!document) throw new Error('补全后无法读取文献');
    return { document, appliedFields };
  }

  /** 默认排序拖拽：移动到 beforeId 与 afterId 之间；语义见 store/documents.ts。 */
  moveDocument(
    id: string,
    input: { beforeId?: string | null; afterId?: string | null }
  ): DocumentDetail {
    return documentDomain.moveDocument(this.db, this.documentDomainDeps, id, input);
  }

  setDocumentTags(id: string, tags: string[]): string[] {
    return documentDomain.setDocumentTags(this.db, this.documentDomainDeps, id, tags);
  }

  /** 软删除（移入应用回收站）；语义见 store/documents.ts。 */
  deleteDocument(id: string): void {
    documentDomain.deleteDocument(this.db, this.documentDomainDeps, id);
    // 著作分组不变量：成员被移入回收站后，剩下的成员不足 2 条就解散分组；
    // 主版本被删则改选。回收站里的文献不再属于分组（恢复后不会自动回组）。
    worksDomain.reconcileAfterDocumentDetached(this.db, id);
  }

  /** 从应用回收站恢复；语义见 store/documents.ts。 */
  restoreDocument(id: string): void {
    documentDomain.restoreDocument(this.db, this.documentDomainDeps, id);
  }

  purgeDocument(id: string, confirmName: string): void {
    const row = this.db
      .prepare('SELECT * FROM documents WHERE id = ? AND deleted = 1')
      .get(id) as unknown as Record<string, unknown> | undefined;
    if (!row) throw new Error('请先将文献移入应用回收站');
    if (String(row.name ?? '') !== confirmName) throw new Error('文献名称确认不匹配');

    const documentPath = row.path
      ? path.resolve(this.dataDir, String(row.path))
      : path.join(this.dataDir, `${id}.pdf`);
    if (documentPath.startsWith(path.resolve(this.dataDir)) && existsSync(documentPath)) {
      try {
        unlinkSync(documentPath);
      } catch {
        throw new Error('副本正在使用，请稍后重试');
      }
    }

    const tablesWithDocumentId = [
      // 45：批注合并记录（撤销快照）与批注关系边；彻底删除文献时一并清掉。
      'annotation_merges',
      'annotation_links',
      'annotations',
      'notes',
      'messages',
      // 会话表存标题与早期摘要、目录页设置与参考文献编辑都含用户内容：
      // 彻底删除文献时必须一并清掉，否则"已删除"的文献仍能读出摘要与编辑记录。
      'document_chat_sessions',
      'doc_navigation_toc',
      'reference_edits',
      // 38：先清译文修订/当前段，再清锚点与页进度。
      'translation_revisions',
      'translation_segments',
      'translation_pages',
      'translation_anchors',
      // 40：翻译任务快照（覆盖统计/当前页）只属于这篇文献。
      'translation_jobs',
      'page_edits',
      // 29：逐页 OCR 覆盖记录（「这本识别过多少页」）；文献彻底删除时一并清掉。
      'ocr_pages',
      // 30：页边书签只属于这篇文献；彻底删除时一并清掉。
      'bookmarks',
      'doc_navigation',
      'doc_navigation_state',
      'page_masks',
      'visual_cache',
      // 32：阅读对话中间材料/回答版本只属于这篇文献；彻底删除时一并清理。
      'chat_turn_artifacts',
      // 33：阅读笔记/证据缓存只属于这篇文献；彻底删除时一并清理。
      'reading_notes',
      // 22：项目只存文献链接；彻底删除文献时链接一并清掉（外键级联是兜底，这里显式删）。
      'project_documents'
      // 41：阅读时长（reading_minutes）**故意不在这里**：它属于用户的长期学习统计，
      // 删除文献（例如为腾空间）不应把读过的时长一起抹掉；只有「清空全部本地数据」才清。
    ];
    // 彻底删除文献前先记下该文献下笔记/批注的资源引用，删除后回收变成孤儿的资源。
    const noteIds = (
      this.db.prepare('SELECT id FROM notes WHERE document_id = ?').all(id) as unknown as Array<{
        id: string;
      }>
    ).map((row) => row.id);
    const annotationIds = (
      this.db
        .prepare('SELECT id FROM annotations WHERE document_id = ?')
        .all(id) as unknown as Array<{ id: string }>
    ).map((row) => row.id);
    const affectedAssets = new Set<string>();
    const collectRefs = (kind: 'note' | 'annotation', sourceIds: string[]): void => {
      const select = this.db.prepare(
        'SELECT asset_id FROM note_asset_refs WHERE source_kind = ? AND source_id = ?'
      );
      const remove = this.db.prepare(
        'DELETE FROM note_asset_refs WHERE source_kind = ? AND source_id = ?'
      );
      for (const sourceId of sourceIds) {
        const refs = select.all(kind, sourceId) as unknown as Array<{ asset_id: string }>;
        for (const ref of refs) affectedAssets.add(ref.asset_id);
        remove.run(kind, sourceId);
      }
    };
    this.db.exec('BEGIN IMMEDIATE');
    try {
      // 跨文献会话：消息用 document_id='' 哨兵，按 document_id 清理不到；
      // 删除文献时整段会话一起删，避免旧会话继续引用已删除文献。
      const corpusSessionsToDelete = this.db
        .prepare('SELECT session_id FROM corpus_session_documents WHERE document_id = ?')
        .all(id) as unknown as Array<{ session_id: string }>;
      for (const session of corpusSessionsToDelete) {
        this.db.prepare('DELETE FROM messages WHERE session_id = ?').run(session.session_id);
        this.db.prepare('DELETE FROM chat_turn_artifacts WHERE session_id = ?').run(session.session_id);
        this.db.prepare('DELETE FROM corpus_session_documents WHERE session_id = ?').run(session.session_id);
        this.db.prepare('DELETE FROM corpus_sessions WHERE id = ?').run(session.session_id);
      }
      collectRefs('note', noteIds);
      collectRefs('annotation', annotationIds);
      const chunkRows = this.db
        .prepare('SELECT rowid AS rowid FROM chunks WHERE document_id = ?')
        .all(id) as unknown as Array<{ rowid: number }>;
      // 语义向量按 chunk_id 存；先按该文献的 chunk 删除，避免向量表残留可还原的语义信息。
      this.db
        .prepare('DELETE FROM vectors WHERE chunk_id IN (SELECT id FROM chunks WHERE document_id = ?)')
        .run(id);
      const deleteFts = this.db.prepare('DELETE FROM chunks_fts WHERE rowid = ?');
      for (const chunk of chunkRows) deleteFts.run(chunk.rowid);
      this.db.prepare('DELETE FROM chunks WHERE document_id = ?').run(id);
      for (const table of tablesWithDocumentId) {
        this.db.prepare(`DELETE FROM ${table} WHERE document_id = ?`).run(id);
      }
      // 阅读任务和断点用 documents JSON 关联文献；彻底删除时一并清理。
      const taskRows = this.db
        .prepare('SELECT task, documents FROM reading_tasks')
        .all() as unknown as Array<{ task: string; documents: string | null }>;
      for (const task of taskRows) {
        let related = false;
        try {
          const documents = task.documents ? (JSON.parse(task.documents) as unknown) : [];
          related = Array.isArray(documents) && documents.includes(id);
        } catch {
          related = false;
        }
        if (!related) continue;
        this.db.prepare('DELETE FROM checkpoints WHERE task = ?').run(task.task);
        this.db.prepare('DELETE FROM reading_tasks WHERE task = ?').run(task.task);
      }
      this.db.prepare('DELETE FROM structures WHERE document = ?').run(id);
      // 页版面缓存按文件路径存；文献彻底删除时一并清理，避免长期占用。
      this.db.prepare('DELETE FROM structure_pages WHERE path = ?').run(documentPath);
      // 审计复用缓存可能含已删除文献的原文摘引；彻底删除时一并清空。
      this.db.prepare('DELETE FROM audit_cache').run();
      this.db.prepare('DELETE FROM documents WHERE id = ?').run(id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    noteAssets.refreshCounts(this.db, affectedAssets);
    noteAssets.purgeRecords(this.db, this.noteAssetDeps, affectedAssets);
    this.invalidateReferenceGraphCache();
    // 派生缓存不在事务里：按作用域清掉内存索引与磁盘 token 缓存，再截断 WAL，减少残留。
    try {
    } catch {
      // 缓存可重建；清理失败不应让删除看起来没成功（revision 变化后旧缓存也不会再命中）。
    }
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } catch {
      // WAL 仍有读/写者时 checkpoint 可能失败，下次启动还会再做。
    }
  }

  /**
   * 清空全部本地用户数据（合规整改 P1-6；供 `POST /maintenance/clear-user-data` 使用）。
   *
   * 删除范围：文献及全部派生数据（批注/笔记/会话与消息/译文与页记录/页编辑/页遮罩/
   * 目录导航/块与 FTS/结构/参考文献用户编辑/阅读任务与断点/视觉读页缓存/嵌入与审计缓存/
   * 检索版本）、文件夹、笔记附件记录与文件、PDF 副本、上传临时文件、
   * Markdown 扫描/导入结果与任务快照、备份（backups/、migration-backups/ 与恢复标记）、
   * 诊断包、检索缓存目录、用户自定义阅读流程目录 flows/。
   * **保留** settings（模型/服务/界面配置）与 secrets（密钥）：清空后不需要重新配置模型。
   *
   * Windows 注意：**不删除正在使用的数据库文件**（只按表删行，事务提交即生效），
   * 随后 best-effort 截断 WAL、VACUUM 回收空闲页；PDF/附件/备份/缓存/运行日志文件逐个
   * best-effort 删除；个别文件被其它进程占用（EPERM/EBUSY）时跳过，而不是让整次清空失败。
   * 删除后不可恢复。
   */
  clearUserData(): ClearUserDataResult {
    const countOf = (table: string): number => {
      try {
        const row = this.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as
          | { n?: number }
          | undefined;
        return Number(row?.n ?? 0);
      } catch {
        // 旧库缺表时按 0 计：清空不应当因为某个可选表不存在而失败。
        return 0;
      }
    };
    const removed = {
      documents: countOf('documents'),
      notes: countOf('notes'),
      annotations: countOf('annotations'),
      note_assets: countOf('note_assets')
    };
    const dataRoot = path.resolve(this.dataDir);
    const insideDataDir = (target: string): boolean =>
      target === dataRoot || target.startsWith(`${dataRoot}${path.sep}`);
    // 文献 PDF 副本：先记下路径，事务提交后再删文件（外部/Zotero 只读链接的原文件绝不能删）。
    const documentFiles = new Set<string>();
    try {
      const rows = this.db.prepare('SELECT id, path FROM documents').all() as unknown as Array<{
        id: string;
        path?: string | null;
      }>;
      for (const row of rows) {
        const stored = String(row.path ?? '').trim();
        const target = stored
          ? path.resolve(this.dataDir, stored)
          : path.join(this.dataDir, `${row.id}.pdf`);
        if (insideDataDir(target)) documentFiles.add(target);
      }
    } catch {
      // 读不到路径就只清数据库记录；papers/ 目录内容仍会整体清理。
    }

    const contentTables = [
      // 39：著作分组（先于 documents 清；没有外键，顺序只是保持习惯）。
      'works',
      'documents',
      // 45：批注合并记录（撤销快照）与关系边属于用户内容，清空全部本地数据时一并清掉。
      'annotation_merges',
      'annotation_links',
      'annotations',
      'notes',
      'note_assets',
      'note_folders',
      'folders',
      // 22：逻辑项目与项目文献链接（先删链接表再删项目表）。
      'project_documents',
      'projects',
      // 23：跨文献会话范围快照与会话行；消息在 messages 里一并清掉。
      'corpus_session_documents',
      'corpus_sessions',
      'messages',
      'document_chat_sessions',
      'translation_pages',
      'translation_segments',
      'page_edits',
      // 29：逐页 OCR 覆盖记录也指向文献 id，清空全部本地数据时一并清掉。
      'ocr_pages',
      'bookmarks',
      'doc_navigation',
      'doc_navigation_state',
      'doc_navigation_toc',
      'page_masks',
      'reading_tasks',
      'chat_turn_artifacts',
      'reading_notes',
      'checkpoints',
      'structure_pages',
      'structures',
      'reference_edits',
      // 38：翻译锚点/当前段/不可变修订/页进度都是用户内容。
      'translation_revisions',
      'translation_segments',
      'translation_pages',
      'translation_anchors',
      // 40：翻译任务快照同样是用户内容（清空全部本地数据时一并清掉）。
      'translation_jobs',
      'visual_cache',
      'vectors',
      'embedding_cache',
      'audit_cache',
      'retrieval_document_revision',
      // 27：历史遗留表，旧版本可能残留平台 API Key 密文；「清空全部本地数据」也要清掉。
      'platform_connections',
      // 28：MCP Agent 的共享授权、可撤销写操作审计（含已撤销记录）与长任务。
      // 不清掉的话「最近变更」会一直残留旧 agent 的操作历史，清空后也还能看到已撤销条目。
      'agent_grants',
      'agent_operations',
      'agent_jobs',
      'agent_tasks',
      // 48：内置助手会话历史（跨会话记忆）；属于用户内容，清空本地数据时一并清掉。
      'chat_messages',
      'chat_sessions',
      // 31：投稿台；先清阶段/变更记录，再清投稿、期刊、稿件系列。
      'submission_operations',
      'submission_stages',
      'submissions',
      'journals',
      'manuscripts',
      'document_citation_parts',
      // 41：工作台。待办与阅读时长都是用户内容，清空全部本地数据时一并清掉。
      'todos',
      'reading_minutes',
      'learning_minutes'
    ];
    // 清空是低频操作：临时开启 secure_delete，让 DELETE 把释放的页（含长文本的溢出页）
    // 用 0 覆盖，减少已删除内容留在数据库空闲页里的可能。只在清空期间开启，
    // 结束（含异常）后恢复连接原设置，日常删除不承担额外写入。
    let secureDeleteBefore = 0;
    try {
      const row = this.db.prepare('PRAGMA secure_delete').get() as { secure_delete?: number } | undefined;
      secureDeleteBefore = Number(row?.secure_delete ?? 0);
      this.db.exec('PRAGMA secure_delete = ON');
    } catch {
      secureDeleteBefore = 0;
    }
    try {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec('DELETE FROM note_asset_refs');
        // FTS 行与 chunks 同源：先清 FTS 再清 chunks。
        this.db.exec('DELETE FROM chunks_fts');
        for (const table of contentTables) this.db.exec(`DELETE FROM ${table}`);
        this.db.exec('DELETE FROM chunks');
        // settings 里属于用户内容的条目：旧版阅读会话清单、Markdown 扫描/导入任务快照。
        // 模型/服务/界面配置项一律保留。
        this.db.exec(
          "DELETE FROM settings WHERE key LIKE 'doc-chat.sessions.%'" +
            " OR key = 'markdown.import_job' OR key = 'markdown.scan_job'"
        );
        // 检索版本单调递增：让进程内倒排索引/页缓存立即失效。
        this.db.exec('UPDATE retrieval_revision SET value = value + 1 WHERE id = 1');
        this.db.exec('COMMIT');
      } catch (error) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // 事务可能已被 SQLite 自动回滚。
        }
        throw error;
      }

      // 进程内缓存同样要失效：否则清空后还可能返回已删文献的解析文本/关系图。
      this.layoutCache.clear();
      this.blocksCache.clear();
      this.maskJobs.clear();
      this.maskPending.clear();
      this.invalidateReferenceGraphCache();

      // 物理删除尽量彻底（best-effort，失败不影响清空结果）：截断 WAL 并 VACUUM 回收空闲页，
      // 避免已删除的行继续留在 WAL/数据库空闲页里。
      try {
        this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } catch {
        // WAL 仍有读者/写者时 checkpoint 可能失败；下次启动还会再做 checkpoint。
      }
      try {
        this.db.exec('VACUUM');
      } catch {
        // VACUUM 失败（空间不足/被占用）时保留逻辑删除结果。
      }
    } finally {
      try {
        this.db.exec(`PRAGMA secure_delete = ${Number.isFinite(secureDeleteBefore) ? secureDeleteBefore : 0}`);
      } catch {
        // 恢复失败不影响清空结果；连接默认本来就是 off。
      }
    }

    // 文件删除一律 best-effort：Windows 上被打开的文件删不掉，但清空数据不能因此整单失败。
    // 删不掉的路径记进 failed，界面据此提示"逻辑数据已清空，但部分文件仍被占用"。
    const failed: string[] = [];
    const relPath = (target: string): string =>
      path.relative(this.dataDir, target) || path.basename(target);
    let backupsRemoved = 0;
    for (const file of documentFiles) {
      try {
        unlinkSync(file);
      } catch {
        failed.push(relPath(file));
      }
    }
    const removeFolderContents = (folder: string, label: string): void => {
      let entries: Dirent[];
      try {
        entries = readdirSync(folder, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const target = path.join(folder, entry.name);
        try {
          if (entry.isDirectory()) rmSync(target, { recursive: true, force: true });
          else unlinkSync(target);
        } catch {
          failed.push(`${label}/${entry.name}`);
        }
      }
    };
    // PDF 副本目录整体清理（连旧版本遗留/无记录的孤儿副本一起清）。
    removeFolderContents(this.papersDir, 'papers');
    // 上传解析的临时目录（失败/中断时可能残留 PDF）。
    removeFolderContents(path.join(this.dataDir, 'imports'), 'imports');
    // Markdown 扫描/导入结果文件（含扫描到/导入过的笔记路径与报告）。
    try {
      for (const name of readdirSync(this.dataDir)) {
        if (/^markdown-(import|scan)-result\.json(\.gz)?(\.sha256)?$/.test(name)) {
          try {
            unlinkSync(path.join(this.dataDir, name));
          } catch {
            failed.push(name);
          }
        }
      }
    } catch {
      // 目录读取失败不影响已完成的数据库清空。
    }
    removeFolderContents(path.join(this.dataDir, NOTE_ASSET_DIR), NOTE_ASSET_DIR);
    removeFolderContents(path.join(this.dataDir, 'migration-backups'), 'migration-backups');
    removeFolderContents(path.join(this.dataDir, 'diagnostics'), 'diagnostics');
    // 用户自定义阅读流程（flows/<id>/flow.json + flow.md，见 flows.ts）：整目录删除。
    // Windows 上有文件被占用时整目录删不掉，退回逐个删除并把残留路径（含具体文件）记进 failed。
    const flowsRoot = path.join(this.dataDir, 'flows');
    try {
      rmSync(flowsRoot, { recursive: true, force: true });
    } catch {
      const removeFlowEntries = (folder: string, label: string): boolean => {
        let entries: Dirent[];
        try {
          entries = readdirSync(folder, { withFileTypes: true });
        } catch {
          failed.push(`${label}/`);
          return false;
        }
        let ok = true;
        for (const entry of entries) {
          const target = path.join(folder, entry.name);
          const rel = `${label}/${entry.name}`;
          if (entry.isDirectory()) {
            if (!removeFlowEntries(target, rel)) ok = false;
          } else {
            try {
              unlinkSync(target);
            } catch {
              failed.push(rel);
              ok = false;
            }
          }
        }
        if (!ok) return false;
        try {
          rmSync(folder, { recursive: false, force: true });
        } catch {
          failed.push(`${label}/`);
          return false;
        }
        return true;
      };
      removeFlowEntries(flowsRoot, 'flows');
    }
    // 运行日志（可能含脱敏错误上下文）与写入路径的内容安全命中记录也属于本机数据：
    // best-effort 删除，写日志的句柄会重建文件。
    for (const name of ['application.log', 'application.log.1', AGENT_CONTENT_GUARD_LOG_NAME]) {
      const target = path.join(this.dataDir, name);
      if (!existsSync(target)) continue;
      try {
        unlinkSync(target);
      } catch {
        failed.push(name);
      }
    }
    // 检索缓存目录（dataDir/cache/retrieval-index）。
    try {
      rmSync(path.join(this.dataDir, 'cache'), { recursive: true, force: true });
    } catch {
      failed.push('cache/');
    }
    // 备份目录：按文件计数（备份 zip），staging 等子目录一并清理。
    const backupsDir = path.join(this.dataDir, 'backups');
    try {
      for (const entry of readdirSync(backupsDir, { withFileTypes: true })) {
        const target = path.join(backupsDir, entry.name);
        try {
          if (entry.isDirectory()) rmSync(target, { recursive: true, force: true });
          else {
            unlinkSync(target);
            backupsRemoved += 1;
          }
        } catch {
          failed.push(`backups/${entry.name}`);
        }
      }
    } catch {
      // 没有备份目录。
    }
    // 恢复待办标记与恢复前快照：备份都删了，不能再让下次启动去恢复一个已删的备份。
    try {
      unlinkSync(path.join(this.dataDir, 'restore-pending.json'));
    } catch {
      // 没有待恢复标记。
    }
    try {
      for (const entry of readdirSync(this.dataDir, { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name.startsWith('.pre-restore-')) {
          try {
            rmSync(path.join(this.dataDir, entry.name), { recursive: true, force: true });
          } catch {
            failed.push(entry.name);
          }
        }
      }
    } catch {
      // 目录读取失败不影响已完成的数据库清空。
    }
    return { ok: true, removed: { ...removed, backups: backupsRemoved }, failed };
  }

  /** 按文献列批注（默认不含回收站）；实现与排序见 store/annotations.ts。 */
  listAnnotations(documentId: string, trash = false): AnnotationRecord[] {
    return this.withAiImageSources(annotationDomain.listAnnotations(this.db, documentId, trash));
  }

  // -------------------------------------------------------------------------
  // 笔记：实现已全部抽到 ./store/notes.ts（list / write / trash / folder /
  // manualOrder），Store 上只剩薄委托，签名/返回结构不变。
  // 拆分模式：纯函数 + 显式依赖注入（db + deps）；事务边界、内容与 refs 同成同败、
  // 引用图缓存提交后失效等不变量都在域模块文件头逐条写明。
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // 笔记域变更通知（GUI 自动刷新）
  //
  // agent/MCP 等外部写入同样落在这批写方法上，所以只在这里记一次修订号，
  // 界面就能在**不用手动刷新**的情况下看到分类整理、加标签、移动文件夹的结果。
  // 通知是同步回调；只影响 SSE 推送，不改变任何写事务的返回值。
  // -------------------------------------------------------------------------

  /** 当前笔记域修订号（0 = 本次启动后还没有笔记写入）。 */
  getNotesRevision(): number {
    return this.notesRevision;
  }

  /** 订阅笔记域变更；返回取消订阅函数。回调异常会被吞掉，不影响写操作。 */
  subscribeNotesChanges(listener: (event: NotesChangeEvent) => void): () => void {
    this.notesChangeListeners.add(listener);
    return () => {
      this.notesChangeListeners.delete(listener);
    };
  }

  /** 写操作成功后调用：修订号 +1，并通知所有订阅者（无订阅者时只加修订号）。 */
  private markNotesChanged(reason: string): void {
    this.notesRevision += 1;
    if (this.notesChangeListeners.size === 0) return;
    const event: NotesChangeEvent = {
      revision: this.notesRevision,
      reason,
      at: new Date().toISOString()
    };
    // 复制一份再遍历：订阅者在回调里取消订阅（SSE 断开）不会破坏本次遍历。
    for (const listener of [...this.notesChangeListeners]) {
      try {
        listener(event);
      } catch {
        // 订阅端异常（已断开的连接等）不影响笔记写入与其它订阅者。
      }
    }
  }

  /**
   * 给笔记/批注补 aiImageSources：正文引用了「容器元数据带 AI 标识」的图片时，
   * 把来源标签汇总到条目上，供界面徽标使用；只读展示，不改图片、不改正文。
   */
  private withAiImageSources<T extends { content?: string }>(items: T[]): T[] {
    if (items.length === 0) return items;
    this.refreshMissingAiSources();
    const flagged = new Map<string, string[]>();
    const rows = this.db
      .prepare(
        "SELECT filename, ai_source FROM note_assets WHERE ai_source IS NOT NULL AND ai_source <> ''"
      )
      .all() as unknown as Array<{ filename: string; ai_source: string }>;
    for (const row of rows) {
      const parsed = decodeAiSource(row.ai_source);
      if (parsed) flagged.set(row.filename, parsed.sources);
    }
    if (flagged.size === 0) return items;
    return items.map((item) => {
      const found = new Set<string>();
      const files = new Set<string>();
      for (const filename of extractNoteAssetFilenames(item.content ?? '')) {
        const sources = flagged.get(filename) ?? [];
        if (sources.length === 0) continue;
        files.add(filename);
        for (const source of sources) found.add(source);
      }
      return found.size > 0
        ? ({ ...item, aiImageSources: [...found], aiImageFiles: [...files] } as T)
        : item;
    });
  }

  /**
   * 图片资源里检测出的 AI 生成/合成来源（按文件名 + URL 返回，含来源标签与生成方）。
   *
   * ai_source 为 NULL 的旧行/重建索引行在这里按需读文件补检测并写回：只读容器元数据，
   * 不改图片；文件缺失/解析失败按「无标识」写回，避免每次请求重复重试坏文件。
   */
  /**
   * 补齐尚未检测过的图片行（ai_source IS NULL）：旧库升级/重建索引写入的行。
   * 每个文件只读一次并把结果写回，之后列表/徽标都直接读 DB，不再碰文件。
   */
  private refreshMissingAiSources(): void {
    const rows = this.db
      .prepare('SELECT filename FROM note_assets WHERE ai_source IS NULL')
      .all() as unknown as Array<{ filename: string }>;
    if (rows.length === 0) return;
    const update = this.db.prepare('UPDATE note_assets SET ai_source = ? WHERE filename = ?');
    for (const row of rows) {
      try {
        const file = path.join(this.dataDir, NOTE_ASSET_DIR, path.basename(row.filename));
        update.run(encodeAiSource(readImageProvenance(readFileSync(file))), row.filename);
      } catch {
        // 文件缺失/读失败：按「无标识」写回，避免每次请求反复重试坏文件。
        update.run('', row.filename);
      }
    }
  }

  listNoteAssetAiSources(): NoteAssetProvenanceEntry[] {
    this.refreshMissingAiSources();
    const rows = this.db
      .prepare(
        "SELECT filename, ai_source FROM note_assets WHERE ai_source IS NOT NULL AND ai_source <> '' ORDER BY created ASC"
      )
      .all() as unknown as Array<{ filename: string; ai_source: string }>;
    const result: NoteAssetProvenanceEntry[] = [];
    for (const row of rows) {
      const parsed = decodeAiSource(row.ai_source);
      if (!parsed) continue;
      result.push({
        filename: row.filename,
        url: `studianda-asset://${NOTE_ASSET_DIR}/${row.filename}`,
        sources: parsed.sources,
        producer: parsed.producer
      });
    }
    return result;
  }

  listNotes(documentId: string, trash = false): NoteRecord[] {
    return this.withAiImageSources(noteDomain.listNotes(this.db, documentId, trash));
  }

  /** 独立笔记（document_id=''，不依附任何文献）；trash=true 返回回收站里的。 */
  listStandaloneNotes(trash = false, projectId = ''): NoteRecord[] {
    return this.withAiImageSources(noteDomain.listStandaloneNotes(this.db, trash, projectId));
  }

  /** 全库笔记（含文献笔记与独立笔记；不含回收站及已删除文献下的笔记）。资料库索引用。 */
  listAllNotes(): NoteRecord[] {
    return this.withAiImageSources(noteDomain.listAllNotes(this.db));
  }

  /**
   * 灵感收件箱：跨文献 + 独立灵感，按状态筛选（不传返回全部）；counts 始终是全量。
   * 实现见 store/notes.ts 的 listIdeas（只读，不开事务）。
   */
  listIdeas(status?: IdeaStatus | '', limit = 200, projectId?: string): IdeaListResult {
    return noteDomain.listIdeas(this.db, status, limit, projectId);
  }

  /** 单条笔记（含独立笔记）；不存在或已删除（除非 includeDeleted）返回 null。 */
  getNote(id: string, includeDeleted = false): NoteRecord | null {
    const note = noteDomain.getNote(this.db, id, includeDeleted);
    return note ? this.withAiImageSources([note])[0]! : null;
  }

  /** 创建笔记（含独立笔记）；实现与事务/缓存顺序见 store/notes.ts 的 createNote。 */
  createNote(input: CreateNoteInput & { tags?: string[] }): NoteRecord {
    const note = noteDomain.createNote(this.db, this.noteDomainDeps, input);
    this.markNotesChanged('note.create');
    return note;
  }

  /** 彻底删除笔记（含回收站里的）+ 回收其独占图片资源；不存在的笔记返回 404 语义。 */
  purgeNote(id: string): NotePurgeResult {
    const result = noteDomain.purgeNote(this.db, this.noteDomainDeps, id);
    this.markNotesChanged('note.purge');
    return result;
  }

  /** 更新笔记；实现与事务/缓存顺序见 store/notes.ts 的 updateNote。 */
  updateNote(id: string, input: UpdateNoteInput): NoteRecord {
    // 关联项目在笔记域之外：先确认项目存在，避免把悬空 id 写进 notes。
    if (typeof input.projectId === 'string' && input.projectId.trim()) {
      if (!this.getProject(input.projectId.trim())) throw new Error('项目不存在');
    }
    const note = noteDomain.updateNote(this.db, this.noteDomainDeps, id, input);
    this.markNotesChanged('note.update');
    return note;
  }

  /** 软删除（移入回收站）；引用图缓存由域实现经注入的 deps 失效。 */
  deleteNote(id: string): void {
    noteDomain.deleteNote(this.db, this.noteDomainDeps, id);
    this.markNotesChanged('note.delete');
  }

  /** 从回收站恢复；引用图缓存由域实现经注入的 deps 失效。 */
  restoreNote(id: string): void {
    noteDomain.restoreNote(this.db, this.noteDomainDeps, id);
    this.markNotesChanged('note.restore');
  }

  // -------------------------------------------------------------------------
  // 笔记标签
  // -------------------------------------------------------------------------

  /** 全库笔记标签（未删除笔记；已删除文献下的文献笔记不计入）。实现见 store/notes.ts。 */
  listNoteTags(): string[] {
    return noteDomain.listNoteTags(this.db);
  }

  /** 设置某条笔记的标签（规范化/去重后返回）。实现见 store/notes.ts。 */
  setNoteTags(id: string, tags: string[]): { ok: boolean; tags: string[] } {
    const result = noteDomain.setNoteTags(this.db, id, tags);
    this.markNotesChanged('note.tags');
    return result;
  }

  // -------------------------------------------------------------------------
  // 笔记虚拟文件夹（note_folders + notes.folder_path）：实现已抽到 ./store/notes.ts。
  // 层级/路径/移动/删除时的归属处理与事务边界都在域模块里；Store 只留薄委托。
  // -------------------------------------------------------------------------

  /** 从 notes.folder_path 回填 note_folders（含祖先目录）；幂等，迁移时调用。 */
  private backfillNoteFolders(): void {
    noteDomain.backfillNoteFolders(this.db, this.noteDomainDeps);
  }

  /** 列出笔记虚拟文件夹（不含根 ''；空文件夹也返回；noteCount 只统计未删除笔记）。 */
  listNoteFolders(): NoteFolderRecord[] {
    return noteDomain.listNoteFolders(this.db);
  }

  /** 薄委托：确保文件夹路径及其所有祖先都已登记（INSERT OR IGNORE，不开事务）。 */
  ensureNoteFolderHierarchy(folderPath: string): void {
    noteDomain.ensureNoteFolderHierarchy(this.db, this.noteDomainDeps, folderPath);
  }

  /** 创建笔记文件夹（自动创建祖先）；已存在时幂等返回现有记录。 */
  createNoteFolder(folderPath: string): NoteFolderRecord {
    const folder = noteDomain.createNoteFolder(this.db, this.noteDomainDeps, folderPath);
    this.markNotesChanged('folder.create');
    return folder;
  }

  /** 重命名/合并文件夹子树：同步更新 note_folders 与 notes.folder_path。 */
  renameNoteFolder(from: string, to: string): NoteFolderOperationResult {
    const result = noteDomain.renameNoteFolder(this.db, this.noteDomainDeps, from, to);
    this.markNotesChanged('folder.rename');
    return result;
  }

  /** 删除笔记文件夹（含隐式文件夹）：删除整棵子树，但笔记不丢。 */
  deleteNoteFolder(folderPath: string): NoteFolderOperationResult {
    const result = noteDomain.deleteNoteFolder(this.db, this.noteDomainDeps, folderPath);
    this.markNotesChanged('folder.delete');
    return result;
  }

  /** 把笔记移动到指定文件夹（'' = 根目录；目标文件夹必须存在）。 */
  moveNoteToFolder(
    id: string,
    folderPath: string
  ): { ok: boolean; folders: NoteFolderRecord[]; notes: Array<{ id: string; folderPath: string }> } {
    const result = noteDomain.moveNoteToFolder(this.db, id, folderPath);
    this.markNotesChanged('note.move');
    return result;
  }

  // -------------------------------------------------------------------------
  // 独立笔记批量操作与手动排序（notes.manual_order）：实现已抽到 ./store/notes.ts。
  // -------------------------------------------------------------------------

  /** 重排某文件夹内独立笔记（ids 为目标顺序，按数组下标写 manual_order）。 */
  reorderStandaloneNotes(
    folderPath: string,
    ids: string[]
  ): { ok: boolean; folders: NoteFolderRecord[]; notes: Array<{ id: string; folderPath: string }> } {
    const result = noteDomain.reorderStandaloneNotes(this.db, folderPath, ids);
    this.markNotesChanged('note.reorder');
    return result;
  }

  /** 批量软删除独立笔记（回收站）；幂等，返回实际删除条数。 */
  batchDeleteStandaloneNotes(ids: string[]): { ok: boolean; deleted: number } {
    const result = noteDomain.batchDeleteStandaloneNotes(this.db, this.noteDomainDeps, ids);
    this.markNotesChanged('note.batch-delete');
    return result;
  }

  /** 批量移动独立笔记到指定文件夹（'' = 根目录）；返回实际移动条数。 */
  batchMoveStandaloneNotes(
    ids: string[],
    folderPath: string
  ): {
    ok: boolean;
    moved: number;
    folders: NoteFolderRecord[];
    notes: Array<{ id: string; folderPath: string }>;
  } {
    const result = noteDomain.batchMoveStandaloneNotes(this.db, ids, folderPath);
    this.markNotesChanged('note.batch-move');
    return result;
  }

  async exportAnnotatedPdf(documentId: string): Promise<AnnotatedPdfResult> {
    const document = this.getDocument(documentId);
    if (!document) throw new Error('文档不存在');
    const documentPath = this.getDocumentPath(documentId);
    if (!documentPath) throw new Error('PDF 副本不存在');
    let bytes: Buffer;
    try {
      bytes = readFileSync(documentPath);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      // 文件级失败：给 server 的 409 中文正则一条可命中的说明，同时明确原文件未被改动。
      throw new Error(`导出批注 PDF 失败：原文件未改动（读取 PDF 副本失败：${reason.slice(0, 200)}）`);
    }
    return buildAnnotatedPdf(bytes, this.listAnnotations(documentId));
  }

  /**
   * 导出阅读笔记与批注为单文件 HTML。
   *
   * 选 HTML 而不是 Markdown：.md 没有标准文件元数据位；HTML 的 `<meta name="AIGC">`
   * 文件级元数据，同时正文带可见显式标识；单文件、可搜索。
   */
  exportHtml(documentId: string): { html: string; filename: string } {
    const document = this.getDocument(documentId);
    if (!document) throw new Error('文档不存在');
    const notes = this.listNotes(documentId);
    const annotations = this.listAnnotations(documentId);
    const containsAi =
      notes.some((note) => note.origin === 'ai') ||
      annotations.some((annotation) => annotation.origin === 'ai');
    const escapeHtml = (value: string): string =>
      value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    // 笔记里的 studianda-asset 图片内联成 data URL，保证导出的单文件可独立打开。
    const inlineAsset = (url: string): string => {
      const match = /^studianda-asset:\/\/note-assets\/([A-Za-z0-9._-]+)$/.exec(url);
      if (!match) return url;
      try {
        const file = path.join(this.dataDir, NOTE_ASSET_DIR, path.basename(match[1]!));
        const bytes = readFileSync(file);
        const ext = path.extname(file).toLowerCase();
        const mime =
          ext === '.png'
            ? 'image/png'
            : ext === '.jpg' || ext === '.jpeg'
              ? 'image/jpeg'
              : ext === '.gif'
                ? 'image/gif'
                : ext === '.webp'
                  ? 'image/webp'
                  : '';
        return mime ? `data:${mime};base64,${bytes.toString('base64')}` : url;
      } catch {
        return url;
      }
    };
    const render = (source: string, aiImageFiles: readonly string[] = []): string => {
      const flagged = new Set(aiImageFiles);
      return renderMarkdown(source ?? '', {
        resolveAssetUrl: inlineAsset,
        imageBadge: (rawUrl) => {
          const match = /^studianda-asset:\/\/note-assets\/([^/?#]+)$/i.exec(rawUrl ?? '');
          return match && flagged.has(match[1]!) ? '含 AI 图片' : null;
        }
      });
    };
    const pageLabel = (page: number): string => (page === 0 ? '整篇文献' : `第 ${page} 页`);
    const head: string[] = [
      '<!doctype html>',
      '<html lang="zh-CN">',
      '<head>',
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      `<title>${escapeHtml(document.name)} · 阅读笔记</title>`,
      '<meta name="generator" content="Studianda">'
    ];
    if (containsAi) {
      //  AIGC 元数据，字段语义为自定义
      
      // 只写这一份文件级 AIGC 元数据（HTML 的 meta name 大小写不敏感，不能再加第二个）。
      head.push(`<meta name="AIGC" content='${buildAiMetadataJson()}' >`);
    }
    // 自定义三档披露：ai-generated=本应用来源记录确认「属于」；possible=只读容器元数据后
    // 「可能」；suspected 预留给未来的疑似判定。
    const disclosureLevel = containsAi ? 'ai-generated' : 'possible';
    head.push(
      `<meta name="AI-Content-Disclosure" content='${buildAiDisclosureJson({ level: disclosureLevel })}' >`
    );
    head.push(`<meta name="ai-content-disclosure" content="${disclosureLevel}">`);
    head.push(
      '<style>body{font-family:system-ui,serif;max-width:820px;margin:40px auto;padding:0 20px;line-height:1.75;color:#24211c}h1{font-size:26px}h2{margin-top:32px;border-bottom:1px solid #ddd;padding-bottom:6px}h3{font-size:17px;margin:20px 0 8px}.aigc-notice,.aigc-item{color:#a33;font-size:13px}.aigc-notice{border:1px solid #e7c9c9;background:#fdf5f5;padding:8px 12px;border-radius:6px}.ai-possible-notice{color:#7a5a2e;font-size:13px;border:1px solid #e7dcc4;background:#fbf7ec;padding:8px 12px;border-radius:6px}blockquote{margin:8px 0;padding:6px 12px;border-left:3px solid #ddd;color:#555}article.note,article.annotation{margin:18px 0}footer{margin-top:40px;border-top:1px solid #eee;padding-top:12px;color:#777;font-size:12px}img{max-width:100%}.kr-ai-image-frame{position:relative;display:inline-block;max-width:100%;overflow:hidden;border-radius:6px;line-height:0;container-type:inline-size;vertical-align:middle}.kr-ai-image-frame img{display:block;width:auto;max-width:100%;height:auto;margin:4px 0}.kr-ai-image-badge{position:absolute;right:0;bottom:0;display:inline-flex;align-items:center;padding:.2em .5em;border-top-left-radius:4px;background:rgba(112,27,27,.9);color:#fffdf7;font-size:max(11px,6cqw);font-weight:700;line-height:1.2;letter-spacing:.02em;white-space:nowrap;pointer-events:none}</style>',
      '</head>',
      '<body>',
      '<main>',
      `<h1>${escapeHtml(document.name)} · 阅读笔记</h1>`
    );
    if (containsAi) head.push(`<p class="aigc-notice">${escapeHtml(AI_EXPORT_NOTICE)}</p>`);
    else head.push(`<p class="ai-possible-notice">${escapeHtml(AI_POSSIBLE_EXPORT_NOTICE)}</p>`);
    if (notes.length > 0) {
      head.push('<h2>笔记</h2>');
      for (const note of notes) {
        head.push('<article class="note">');
        head.push(`<h3>${escapeHtml(pageLabel(note.page))}</h3>`);
        if (note.origin === 'ai') head.push(`<p class="aigc-item">${escapeHtml(AI_ITEM_MARKER)}</p>`);
        if (note.quote?.trim()) head.push(`<blockquote>${escapeHtml(note.quote)}</blockquote>`);
        head.push(`<div class="body">${render(note.content, note.aiImageFiles)}</div>`);
        head.push('</article>');
      }
    }
    if (annotations.length > 0) {
      head.push('<h2>文献批注</h2>');
      for (const annotation of annotations) {
        head.push('<article class="annotation">');
        head.push(`<h3>${escapeHtml(pageLabel(annotation.page))}</h3>`);
        if (annotation.origin === 'ai') head.push(`<p class="aigc-item">${escapeHtml(AI_ITEM_MARKER)}</p>`);
        if (annotation.quote?.trim()) head.push(`<blockquote>${escapeHtml(annotation.quote)}</blockquote>`);
        if (annotation.content?.trim()) head.push(`<div class="body">${render(annotation.content, annotation.aiImageFiles)}</div>`);
        head.push('</article>');
      }
    }
    head.push(
      '<footer>',
      `<p>${containsAi ? escapeHtml(AI_EXPORT_NOTICE) : '由勘读 Studianda 导出。'}</p>`,
      '</footer>',
      '</main>',
      '</body>',
      '</html>'
    );
    return {
      html: head.join('\n') + '\n',
      filename: `${document.name.replace(/\.pdf$/i, '')}-批注.html`
    };
  }

  /**
   * 保存笔记/批注里粘贴的本地图片：只接受 png/jpeg/gif/webp 的 base64 data URL，
   * 单图大小/像素上限来自 settings（默认 2MB / 8,000,000 像素，每次调用实时读取）；
   * 按内容 sha256 去重，落到 `<dataDir>/note-assets/<sha>.<ext>`。
   *
   * 返回的 `url` 是 `studianda-asset://note-assets/<file>`，由桌面端协议从当前数据目录读取，
   * 因此写进 Markdown 的图片地址与数据目录无关、可随数据目录一起迁移。
   *
   * 可选第二参数按单次调用覆盖大小/像素上限（不传时完全沿用 settings）：
   * 可按调用方传入的固定安全上限保存原图（不做压缩）；
   * 单边 `MAX_IMAGE_SIDE` 始终生效，不能被覆盖。
   * 对导入的笔记/批注图片不生成压缩预览或缩略图文件；原图字节是界面显示与导出的唯一来源。
   */
  async saveNoteAsset(
    input: { dataUrl: string; filename?: string },
    options: { maxBytes?: number; maxPixels?: number } = {}
  ): Promise<NoteAssetRecord> {
    const limits = this.getNoteImageLimits();
    const maxBytes = options.maxBytes ?? limits.maxBytes;
    const maxPixels = options.maxPixels ?? limits.maxPixels;
    const raw = typeof input?.dataUrl === 'string' ? input.dataUrl.trim() : '';
    const match = /^data:(image\/(?:png|jpeg|gif|webp));base64,([\s\S]*)$/i.exec(raw);
    if (!match) {
      throw new Error('只支持 png/jpeg/gif/webp 的 base64 图片 data URL');
    }
    const mime = match[1]!.toLowerCase();
    const payload = match[2]!.replace(/\s+/g, '');
    if (!payload || payload.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) {
      throw new Error('图片数据不是有效的 base64');
    }
    const bytes = Buffer.from(payload, 'base64');
    if (bytes.length === 0) throw new Error('图片内容为空');
    if (bytes.length > maxBytes) {
      throw new Error(`图片不能超过 ${Math.round(maxBytes / (1024 * 1024))}MB`);
    }
    // 按 magic bytes 校验真实格式，防止把任意文件伪装成图片写进资源目录。
    const detected = detectImageMime(bytes);
    if (!detected) {
      throw new Error('图片内容不是有效的 png/jpeg/gif/webp 图片');
    }
    if (detected !== mime) {
      throw new Error('图片内容与声明类型不符');
    }
    // 只读解析容器元数据里的 AI 生成/合成标识（C2PA/IPTC/XMP/EXIF/AIGC 字段等）；
    // 不改像素、不删元数据，仅作为资源行上的来源快照，供界面徽标使用。
    const provenance = readImageProvenance(bytes);
    const aiSourceValue = encodeAiSource(provenance);
    const tooLargeMessage = `图片尺寸过大或无法识别（单边最多 ${MAX_IMAGE_SIDE} 像素，总像素最多 ${maxPixels}）`;
    // 解压炸弹防护：先从文件头解析尺寸，超限时不进入完整解码。
    const headerDimensions = readImageDimensions(bytes);
    if (
      headerDimensions &&
      imageDimensionsTooLarge(headerDimensions.width, headerDimensions.height, maxPixels)
    ) {
      throw new Error(tooLargeMessage);
    }
    // 完整解码：magic 只能识别文件头，截断/损坏的数据要在这里拒绝，避免坏图进资源目录。
    let width = 0;
    let height = 0;
    // 完整解码只用于校验图片可解码与尺寸有效；不生成任何缩略图。
    try {
      const decoded = await loadImage(bytes);
      width = Number(decoded.width);
      height = Number(decoded.height);
    } catch {
      throw new Error('图片无法解码或尺寸无效');
    }
    if (imageDimensionsTooLarge(width, height, maxPixels)) {
      throw new Error(tooLargeMessage);
    }
    const ext = NOTE_ASSET_EXT[mime]!;
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const dir = path.join(this.dataDir, NOTE_ASSET_DIR);
    mkdirSync(dir, { recursive: true });
    // 同内容只存一份：已有任意扩展名的同名资源就直接复用，不重写文件。
    const existingExt = Object.values(NOTE_ASSET_EXT).find((candidate) =>
      existsSync(path.join(dir, `${sha256}.${candidate}`))
    );
    const storedExt = existingExt ?? ext;
    const target = path.join(dir, `${sha256}.${storedExt}`);
    if (!existingExt) writeFileSync(target, bytes);
    const storedMime = existingExt
      ? (Object.entries(NOTE_ASSET_EXT).find(([, value]) => value === storedExt)?.[0] ?? mime)
      : mime;
    // 登记资源行（ref_count 由引用同步维护；这里只 upsert 元数据，不去动已有计数）。
    const filename = `${sha256}.${storedExt}`;
    const existingAsset = this.db
      .prepare('SELECT asset_id FROM note_assets WHERE filename = ?')
      .get(filename) as { asset_id?: string } | undefined;
    if (existingAsset?.asset_id) {
      this.db
        .prepare(
          'UPDATE note_assets SET mime = ?, size_bytes = ?, ai_source = ? WHERE asset_id = ?'
        )
        .run(storedMime, bytes.length, aiSourceValue, existingAsset.asset_id);
    } else {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO note_assets(asset_id, filename, mime, size_bytes, ai_source)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(sha256, filename, storedMime, bytes.length, aiSourceValue);
      const inserted = this.db
        .prepare('SELECT asset_id FROM note_assets WHERE filename = ?')
        .get(filename) as { asset_id?: string } | undefined;
      if (!inserted?.asset_id) {
        // asset_id 撞车（极罕见）：换随机 id 再登记，filename 唯一仍可定位。
        this.db
          .prepare(
            `INSERT OR IGNORE INTO note_assets(asset_id, filename, mime, size_bytes, ai_source)
             VALUES (?, ?, ?, ?, ?)`
          )
          .run(randomUUID(), filename, storedMime, bytes.length, aiSourceValue);
      }
    }
    // 原图按原字节落盘；不生成导入图片的压缩预览/缩略图文件，界面显示与导出都直接使用原图。
    return {
      id: sha256,
      url: `studianda-asset://${NOTE_ASSET_DIR}/${filename}`,
      filename: cleanAssetFilename(input.filename, storedExt),
      mime: storedMime,
      sizeBytes: bytes.length,
      ...(provenance.aiGenerated
        ? { aiSource: { sources: provenance.sources, producer: provenance.producer } }
        : {})
    };
  }

  /** 写操作后立即失效关系图缓存（下次请求重建）。 */
  private invalidateReferenceGraphCache(): void {
    this.referenceGraphCache = null;
  }

  /** 完整构建关系图节点/边/悬空集合，并按度数排序（带缓存 TTL 2s）。 */
  private buildReferenceGraph(): CachedReferenceGraph {
    const nodes: ReferenceGraphNode[] = [];
    const known = new Set<string>();
    const addNode = (node: ReferenceGraphNode): void => {
      nodes.push(node);
      known.add(node.id);
    };
    for (const document of this.listDocuments(false)) {
      addNode({
        id: `document:${document.id}`,
        kind: 'document',
        label: document.name || '未命名文献',
        documentId: document.id
      });
    }
    const noteRows = this.db
      .prepare(
        `SELECT id, document_id, page, content FROM notes WHERE deleted = 0
         ORDER BY created DESC, rowid DESC`
      )
      .all() as unknown as Array<{
      id: string;
      document_id: string | null;
      page: number | null;
      content: string | null;
    }>;
    for (const note of noteRows) {
      addNode({
        id: `note:${note.id}`,
        kind: 'note',
        label: noteGraphLabel(note.content ?? ''),
        documentId: note.document_id ?? '',
        page: Number(note.page ?? 0)
      });
    }
    const annotationRows = this.db
      .prepare(
        `SELECT id, document_id, page, quote, content FROM annotations WHERE deleted = 0
         ORDER BY created DESC, rowid DESC`
      )
      .all() as unknown as Array<{
      id: string;
      document_id: string | null;
      page: number | null;
      quote: string | null;
      content: string | null;
    }>;
    for (const annotation of annotationRows) {
      const label =
        (annotation.quote ?? '').trim() ||
        markdownPlainText(annotation.content ?? '').trim().slice(0, 40) ||
        '未命名批注';
      addNode({
        id: `annotation:${annotation.id}`,
        kind: 'annotation',
        label,
        documentId: annotation.document_id ?? '',
        page: Number(annotation.page ?? 0)
      });
    }
    // schema 52：写作稿件节点（语义稿件索引 writings，不读正文；来源笔记边在下方补）。
    const writingRows = this.db
      .prepare(
        `SELECT id, title, source_note_id FROM writings WHERE deleted = 0
          ORDER BY updated DESC, rowid DESC`
      )
      .all() as unknown as Array<{
      id: string;
      title: string | null;
      source_note_id: string | null;
    }>;
    for (const writing of writingRows) {
      addNode({
        id: `writing:${writing.id}`,
        kind: 'writing',
        label: (writing.title ?? '').trim() || '未命名稿件',
        documentId: ''
      });
    }

    const edges: ReferenceGraphEdge[] = [];
    const seen = new Set<string>();
    // 悬空引用按「来源 + 目标原文」去重；同一来源重复写同一个不存在的目标只算 1。
    const unresolvedKeys = new Set<string>();
    const scan = (fromId: string, content: string): void => {
      const pattern = /\[\[([^\]\n]+)\]\]/g;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(content)) !== null) {
        const rawTarget = (match[1] ?? '').trim();
        const parsed = parseMarkdownInternalLink(rawTarget);
        if (!parsed) continue;
        const target = parsed.target;
        const to =
          target.kind === 'document'
            ? `document:${target.documentId}`
            : target.kind === 'annotation'
              ? `annotation:${target.annotationId}`
              : `note:${target.noteId}`;
        if (!known.has(to)) {
          unresolvedKeys.add(`${fromId}\u0000${rawTarget}`);
          continue;
        }
        const key = `${fromId}\u0000${to}`;
        if (seen.has(key)) continue;
        seen.add(key);
        edges.push({ from: fromId, to });
      }
    };
    for (const note of noteRows) scan(`note:${note.id}`, note.content ?? '');
    for (const annotation of annotationRows) {
      scan(`annotation:${annotation.id}`, annotation.content ?? '');
    }
    // schema 45：批注关系边也是引用网络的一部分（两端批注都未删除才出现）；
    // 与 markdown 内链共用 seen，避免同一对节点重复画两条边。
    const linkRows = this.db
      .prepare(
        `SELECT l.from_id AS from_id, l.to_id AS to_id
         FROM annotation_links l
         JOIN annotations fa ON fa.id = l.from_id AND fa.deleted = 0
         JOIN annotations ta ON ta.id = l.to_id AND ta.deleted = 0`
      )
      .all() as unknown as Array<{ from_id?: string; to_id?: string }>;
    for (const link of linkRows) {
      const from = `annotation:${String(link.from_id ?? '')}`;
      const to = `annotation:${String(link.to_id ?? '')}`;
      if (!known.has(from) || !known.has(to)) continue;
      const key = `${from}\u0000${to}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ from, to });
    }
    // 写作稿与其来源灵感 / 独立笔记的关联（灵感/笔记 → 稿件；源删除后只剩节点不建边）。
    for (const writing of writingRows) {
      const sourceNoteId = (writing.source_note_id ?? '').trim();
      if (!sourceNoteId) continue;
      const from = `note:${sourceNoteId}`;
      const to = `writing:${writing.id}`;
      if (!known.has(from) || !known.has(to)) continue;
      const key = `${from}\u0000${to}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ from, to });
    }

    // 度数 = 与该节点相连的边数（出边+入边，自环算 2）。
    const degree = new Map<string, number>();
    for (const node of nodes) degree.set(node.id, 0);
    for (const edge of edges) {
      degree.set(edge.from, (degree.get(edge.from) ?? 0) + 1);
      degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1);
    }
    nodes.sort((left, right) => {
      const degreeDiff = (degree.get(right.id) ?? 0) - (degree.get(left.id) ?? 0);
      if (degreeDiff !== 0) return degreeDiff;
      if (left.kind !== right.kind) return left.kind.localeCompare(right.kind);
      return left.id.localeCompare(right.id);
    });
    return {
      builtAt: Date.now(),
      nodes,
      edges,
      unresolved: unresolvedKeys.size,
      nodeById: new Map(nodes.map((node) => [node.id, node]))
    };
  }

  /**
   * 保存任意笔记附件（非图片）：泛化扩展名/MIME，sha256 去重，≤50MB，登记 note_assets 行。
   * 图片仍应走 saveNoteAsset（有 magic/尺寸/像素校验）。
   */
  saveNoteFile(filename: string, bytes: Uint8Array): NoteAssetRecord {
    const buffer = Buffer.from(bytes);
    if (buffer.length === 0) throw new Error('附件内容为空');
    if (buffer.length > 50 * 1024 * 1024) throw new Error('附件不能超过 50MB');
    const displayName = cleanAssetFilename(filename, 'bin');
    const rawExt = path.extname(displayName).slice(1).toLowerCase();
    const ext = /^[a-z0-9]{1,10}$/.test(rawExt) ? rawExt : 'bin';
    const mime = NOTE_ASSET_MIME_BY_EXT[ext] ?? 'application/octet-stream';
    const sha256 = createHash('sha256').update(buffer).digest('hex');
    const dir = path.join(this.dataDir, NOTE_ASSET_DIR);
    mkdirSync(dir, { recursive: true });
    const storedName = `${sha256}.${ext}`;
    const target = path.join(dir, storedName);
    if (!existsSync(target)) writeFileSync(target, buffer);
    // 登记资源行（ref_count 由引用同步维护）。
    const existing = this.db
      .prepare('SELECT asset_id FROM note_assets WHERE filename = ?')
      .get(storedName) as { asset_id?: string } | undefined;
    if (existing?.asset_id) {
      this.db
        .prepare('UPDATE note_assets SET mime = ?, size_bytes = ? WHERE asset_id = ?')
        .run(mime, buffer.length, existing.asset_id);
    } else {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO note_assets(asset_id, filename, mime, size_bytes)
           VALUES (?, ?, ?, ?)`
        )
        .run(sha256, storedName, mime, buffer.length);
      const inserted = this.db
        .prepare('SELECT asset_id FROM note_assets WHERE filename = ?')
        .get(storedName) as { asset_id?: string } | undefined;
      if (!inserted?.asset_id) {
        this.db
          .prepare(
            `INSERT OR IGNORE INTO note_assets(asset_id, filename, mime, size_bytes)
             VALUES (?, ?, ?, ?)`
          )
          .run(randomUUID(), storedName, mime, buffer.length);
      }
    }
    return {
      id: sha256,
      url: `studianda-asset://${NOTE_ASSET_DIR}/${storedName}`,
      filename: displayName,
      mime,
      sizeBytes: buffer.length
    };
  }

  /**
   * 全库引用关系图：文献/笔记/批注三类节点 + 笔记/批注里 `[[…]]` 引用形成的边。
   *
   * 节点包含所有未删除对象（含无连边的孤立节点、独立笔记 documentId=''）；
   * 只有目标仍存在时才建边；引用已删除/不存在目标计入 unresolved（按 `来源→目标原文`
   * 去重，同一来源重复引用同一缺失目标只算 1）。同一对 from→to 只保留一条边。
   *
   * 返回按引用度数（入边+出边，自环计 2）降序、同度数按 kind/id 升序排序后的当前页；
   * edges 只含两端都在当前页的边；offset 默认 0，limit 默认 200（1..500）。
   *
   * 可选 kinds（document/note/annotation）与 search（节点显示名不区分大小写子串）在分页之前
   * 过滤，totalNodes/totalEdges/hasMore 均按过滤后的结果计算，便于「只看文献+笔记」一屏装下。
   * kindCounts 始终返回全库各类型总数（不受过滤影响），UI 可据此提示如何缩小范围。
   *
   * `all: true` 为全量模式：一次返回全部匹配节点与全部页内边（不再按 offset/limit 截断），
   * totalNodes/totalEdges 为全图口径、hasMore=false、crossEdges 为空（所有端点在同一份数据里，
   * 不会出现「A 与 BCD 都有关系却只显示 BC」的跨页缺失）。超过硬上限 MAX_ALL_NODES 时退回
   * 分页并返回 truncated=true / allNodeLimit，如实标注截断。
   */
  getReferenceGraph(options?: {
    limit?: number;
    offset?: number;
    kinds?: ReferenceNodeKind[];
    search?: string;
    all?: boolean;
  }): ReferenceGraph {
    const limit = options?.limit ?? 200;
    const offset = options?.offset ?? 0;
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
      throw new Error('limit 必须是 1..500 的整数');
    }
    if (!Number.isInteger(offset) || offset < 0) {
      throw new Error('offset 必须是非负整数');
    }
    const rawKinds = options?.kinds;
    if (rawKinds !== undefined && !Array.isArray(rawKinds)) {
      throw new Error('kinds 必须是 document/note/annotation 的数组');
    }
    const kindFilter = rawKinds && rawKinds.length > 0 ? new Set<ReferenceNodeKind>(rawKinds) : null;
    if (kindFilter) {
      for (const kind of kindFilter) {
        if (kind !== 'document' && kind !== 'note' && kind !== 'annotation') {
          throw new Error('kinds 必须是 document/note/annotation 的数组');
        }
      }
    }
    const search = (options?.search ?? '').trim().toLowerCase();
    let full = this.referenceGraphCache;
    if (!full || Date.now() - full.builtAt > Store.REFERENCE_GRAPH_CACHE_TTL_MS) {
      full = this.buildReferenceGraph();
      this.referenceGraphCache = full;
    }
    const kindCounts: Record<ReferenceNodeKind, number> = {
      document: 0,
      note: 0,
      annotation: 0,
      writing: 0
    };
    for (const node of full.nodes) kindCounts[node.kind] += 1;
    const matchedNodes =
      kindFilter || search
        ? full.nodes.filter(
            (node) =>
              (!kindFilter || kindFilter.has(node.kind)) &&
              (!search || node.label.toLowerCase().includes(search))
          )
        : full.nodes;
    const matchedIds =
      matchedNodes === full.nodes ? null : new Set(matchedNodes.map((node) => node.id));
    // 全量模式：匹配结果不超过硬上限时一次返回全部节点/边；超限则退回分页并标注截断。
    const allMode = options?.all === true;
    const allNodeLimit = Store.MAX_ALL_NODES;
    const truncated = allMode && matchedNodes.length > allNodeLimit;
    const fullAll = allMode && !truncated;
    const pageNodes = fullAll ? matchedNodes : matchedNodes.slice(offset, offset + limit);
    const pageIds = new Set(pageNodes.map((node) => node.id));
    const pageEdges: ReferenceGraphEdge[] = [];
    const crossEdges: ReferenceGraphCrossEdge[] = [];
    const crossSeen = new Set<string>();
    for (const edge of full.edges) {
      const fromInPage = pageIds.has(edge.from);
      const toInPage = pageIds.has(edge.to);
      if (fromInPage && toInPage) {
        pageEdges.push(edge);
        continue;
      }
      // 全量模式不画跨页 stub：不在结果集里的端点是被 kinds/search 主动过滤掉的。
      if (fullAll) continue;
      // 两端都在页外：与当前页无关；恰好一端在页内：跨页边。
      if (!fromInPage && !toInPage) continue;
      const key = `${edge.from}\u0000${edge.to}`;
      if (crossSeen.has(key)) continue;
      crossSeen.add(key);
      const externalId = fromInPage ? edge.to : edge.from;
      crossEdges.push({
        from: edge.from,
        to: edge.to,
        externalId,
        externalLabel: full.nodeById.get(externalId)?.label ?? externalId,
        direction: fromInPage ? 'out' : 'in'
      });
    }
    let totalEdges = full.edges.length;
    if (matchedIds) {
      // 过滤后 totalEdges 只统计两端都在结果集中的边，和 totalNodes 口径一致。
      totalEdges = 0;
      for (const edge of full.edges) {
        if (matchedIds.has(edge.from) && matchedIds.has(edge.to)) totalEdges += 1;
      }
    }
    // 跨页边稳定排序（from、to 字典序）后截断到 200 条，total 记录全部数量。
    crossEdges.sort((left, right) =>
      left.from === right.from
        ? left.to.localeCompare(right.to)
        : left.from.localeCompare(right.from)
    );
    const crossEdgeTotal = crossEdges.length;
    return {
      nodes: pageNodes,
      edges: pageEdges,
      crossEdges: crossEdges.slice(0, 200),
      crossEdgeTotal,
      unresolved: full.unresolved,
      totalNodes: matchedNodes.length,
      totalEdges,
      offset,
      limit,
      hasMore: fullAll ? false : offset + pageNodes.length < matchedNodes.length,
      kindCounts,
      ...(allMode ? { truncated, allNodeLimit } : {})
    };
  }

  /**
   * 清理没有被任何笔记/批注引用的本地图片资源。
   *
   * 引用判断优先用 `note_assets`/`note_asset_refs`：挂表时 ref_count>0 视为被引用；
   * includeDeleted 默认 true（含已删除笔记/批注，restore-safe），false 时忽略 deleted=1
   * 来源的引用，允许清理只被已删除内容引用的图片。磁盘上但表中没有的文件按孤儿处理。
   * 删除条件仍是「无引用 + mtime 早于 graceMs（默认 24h）」；dryRun 只统计不删；
   * 非 dryRun 完成后写 settings `note_assets.last_gc`（ISO 时间）。只处理目录内普通文件。
   */
  gcNoteAssets(input?: {
    dryRun?: boolean;
    graceMs?: number;
    includeDeleted?: boolean;
  }): NoteAssetGcReport {
    return noteAssets.gc(this.db, this.noteAssetDeps, input);
  }

  /** 本地图片资源使用统计：文件数/占用/被引用/孤儿/活跃与仅删除引用/上次清理/索引统计。 */
  getNoteAssetUsage(): NoteAssetUsage {
    return noteAssets.usage(this.db, this.noteAssetDeps);
  }

  /** 启动时自动 GC：restore-safe（includeDeleted=true、grace 24h）；失败不影响启动。 */
  autoGcNoteAssets(): void {
    try {
      this.gcNoteAssets({ includeDeleted: true, graceMs: 24 * 60 * 60 * 1000 });
    } catch {
      // 后台清理失败不阻断启动，下次启动再试。
    }
  }

  /**
   * 手动重建资源索引：重新扫描 note-assets 目录与所有笔记/批注内容，修复外部直接改库
   * 造成的 refs 漂移；同时更新并返回 `note_assets.indexed_*` 统计。
   */
  reindexNoteAssets(): NoteAssetReindexResult {
    return noteAssets.reindex(this.db, this.noteAssetDeps);
  }

  /**
   * 触发后台分块重建资源索引（单并发）：目录文件、notes、annotations 分批处理，
   * 每批一个短事务并在批间让出事件循环，避免长时间阻塞请求。已运行则返回当前任务。
   */
  startNoteAssetReindex(): NoteAssetReindexJob {
    return this.noteAssetReindexer.start();
  }

  /** 后台重建任务状态快照（无任务时 status/phase 为 idle）。 */
  getNoteAssetReindexStatus(): NoteAssetReindexJob {
    return this.noteAssetReindexer.status();
  }

  /**
   * 反向链接：哪些笔记/批注引用了指定目标（`[[note:doc/id]]`、`[[ann:doc/id]]`、`[[doc:id]]`）。
   *
   * 独立笔记目标用 `documentId=''` + `id=<noteId>`，匹配无斜杠的 `[[note:<noteId>]]`；
   * 此时不做 documents 存在性检查，来源是独立笔记时 documentName 固定为「独立笔记」。
   * 其余目标先用 id 做 SQL LIKE 缩小候选（含回收站来源文献，名称仍可读），再用正则
   * 精确校验引用边界（`|` 或 `]]`），避免 `<id>` 前缀把 `id2` 也误判为引用；同时兼容
   * `[[document:…]]` / `[[annotation:…]]` 别名。snippet 用 markdownPlainText 去标记。
   */
  listBacklinks(input: {
    kind: BacklinkTargetKind;
    documentId: string;
    id?: string;
  }): BacklinkRecord[] {
    const documentId = (input?.documentId ?? '').trim();
    const targetId = (input?.id ?? '').trim();
    const kind = input?.kind;
    const standaloneNoteTarget = kind === 'note' && !documentId;
    if (!documentId && !standaloneNoteTarget) return [];

    let pattern: RegExp;
    const documentPattern = escapeRegExp(documentId);
    if (standaloneNoteTarget) {
      if (!targetId) return [];
      // 独立笔记引用没有斜杠：`[[note:<noteId>]]` / `[[note:<noteId>|标签]]`。
      pattern = new RegExp(`\\[\\[note:${escapeRegExp(targetId)}(?:\\||\\]\\])`, 'i');
    } else {
      const target = this.db
        .prepare('SELECT id FROM documents WHERE id = ?')
        .get(documentId) as { id?: string } | undefined;
      if (!target?.id) return [];
      if (kind === 'document') {
        pattern = new RegExp(`\\[\\[(?:doc|document):${documentPattern}(?:\\||\\]\\])`, 'i');
      } else if (!targetId) {
        // note/annotation 目标必须给出 id；缺 id 视为没有反向链接。
        return [];
      } else if (kind === 'note') {
        pattern = new RegExp(
          `\\[\\[note:${documentPattern}/${escapeRegExp(targetId)}(?:\\||\\]\\])`,
          'i'
        );
      } else if (kind === 'annotation') {
        pattern = new RegExp(
          `\\[\\[(?:ann|annotation):${documentPattern}/${escapeRegExp(targetId)}(?:\\||\\]\\])`,
          'i'
        );
      } else {
        return [];
      }
    }

    // LIKE 先缩小候选：独立笔记目标按 note id，其余按目标文献 id；边界再由正则判定。
    const like = `%${escapeLike(standaloneNoteTarget ? targetId : documentId)}%`;
    const notes = this.db
      .prepare(
        `SELECT n.id AS id, n.document_id AS document_id, d.name AS document_name,
                n.page AS page, n.content AS content, n.created AS created, n.rowid AS rowid
         FROM notes n LEFT JOIN documents d ON d.id = n.document_id
         WHERE n.deleted = 0 AND n.content LIKE ? ESCAPE '\\'`
      )
      .all(like) as unknown as BacklinkCandidateRow[];
    const annotations = this.db
      .prepare(
        `SELECT a.id AS id, a.document_id AS document_id, d.name AS document_name,
                a.page AS page, a.content AS content, a.created AS created, a.rowid AS rowid
         FROM annotations a LEFT JOIN documents d ON d.id = a.document_id
         WHERE a.deleted = 0 AND a.content LIKE ? ESCAPE '\\'`
      )
      .all(like) as unknown as BacklinkCandidateRow[];

    const records: Array<BacklinkRecord & { created: string; rowid: number }> = [];
    const collect = (
      rows: BacklinkCandidateRow[],
      sourceKind: 'note' | 'annotation'
    ): void => {
      for (const row of rows) {
        const content = String(row.content ?? '');
        const match = pattern.exec(content);
        if (!match) continue;
        // 排除目标自身（笔记引用自己 / 批注引用自己）。
        if (sourceKind === kind && String(row.id) === targetId) continue;
        const snippet = this.backlinkSnippet(content, match.index);
        const sourceDocumentId = String(row.document_id ?? '');
        records.push({
          kind: sourceKind,
          id: String(row.id),
          documentId: sourceDocumentId,
          // 独立笔记来源没有所属文献，给界面一个可读名字。
          documentName: sourceDocumentId ? String(row.document_name ?? '') : '独立笔记',
          page: Number(row.page ?? 0),
          snippet,
          created: String(row.created ?? ''),
          rowid: Number(row.rowid ?? 0)
        });
      }
    };
    collect(notes, 'note');
    collect(annotations, 'annotation');
    // created 只到秒（SQLite CURRENT_TIMESTAMP），同秒用 rowid 倒序保证"新写入在前"。
    records.sort(
      (left, right) =>
        right.created.localeCompare(left.created) || right.rowid - left.rowid
    );
    return records.slice(0, 100).map(({ created, rowid, ...record }) => record);
  }

  /** 引用位置附近约 120 字的纯文本摘要（去掉 Markdown 标记）。 */
  private backlinkSnippet(content: string, index: number): string {
    // 摘要必须包含完整的 `[[…]]` 引用，否则 markdownPlainText 会把半截语法当普通文本，
    // 在摘要里留下 `[[note:…` 这种原始标记。
    const close = content.indexOf(']]', index);
    const tokenEnd = close >= 0 ? close + 2 : index;
    const start = Math.max(0, index - 40);
    const end = Math.min(content.length, Math.max(index + 80, tokenEnd + 60));
    const plain = markdownPlainText(content.slice(start, end)).trim();
    return `${start > 0 ? '…' : ''}${plain}${end < content.length ? '…' : ''}`;
  }

  // -------------------------------------------------------------------------
  // 批注写路径：实现已抽到 ./store/annotations.ts（创建/更新/回收站/彻底删除），
  // Store 上只剩薄委托，签名/返回结构不变。事务边界、内容与 refs 同成同败、
  // COMMIT 后回收资源与失效缓存等不变量见域模块文件头。
  // -------------------------------------------------------------------------

  /** 创建批注（含 rects 校验、origin 归一与资源引用同步）；实现与事务顺序见 store/annotations.ts。 */
  createAnnotation(input: CreateAnnotationInput): AnnotationRecord {
    return annotationDomain.createAnnotation(this.db, this.annotationDomainDeps, input);
  }

  /** 更新批注（正文/颜色/样式）；实现与事务顺序见 store/annotations.ts。 */
  updateAnnotation(id: string, input: UpdateAnnotationInput): AnnotationRecord | null {
    return annotationDomain.updateAnnotation(this.db, this.annotationDomainDeps, id, input);
  }

  /** 彻底删除批注（含回收站里的）+ 回收其独占图片资源；实现见 store/annotations.ts。 */
  purgeAnnotation(id: string): NotePurgeResult {
    return annotationDomain.purgeAnnotation(this.db, this.annotationDomainDeps, id);
  }

  /** 软删除（移入回收站）；引用图缓存由域实现经注入的 deps 失效。 */
  deleteAnnotation(id: string): void {
    annotationDomain.deleteAnnotation(this.db, this.annotationDomainDeps, id);
  }

  /** 从回收站恢复软删除的批注；refs 在软删除期间保留，恢复后无需重建。 */
  restoreAnnotation(id: string): void {
    annotationDomain.restoreAnnotation(this.db, this.annotationDomainDeps, id);
  }

  /** 把源批注并入目标批注（多段 + 合并记录）；语义与事务见 store/annotations.ts。 */
  mergeAnnotations(targetId: string, sourceId: string): AnnotationMergeResult {
    return annotationDomain.mergeAnnotations(
      this.db,
      this.annotationDomainDeps,
      targetId,
      sourceId
    );
  }

  /** 撤销一次合并（只能撤销该目标最近一次）；语义与事务见 store/annotations.ts。 */
  undoAnnotationMerge(mergeId: string): AnnotationMergeUndoResult {
    return annotationDomain.undoAnnotationMerge(this.db, this.annotationDomainDeps, mergeId);
  }

  /** 把一条多段批注拆成多条独立批注；语义与事务见 store/annotations.ts。 */
  splitAnnotation(id: string): AnnotationRecord[] {
    return annotationDomain.splitAnnotation(this.db, this.annotationDomainDeps, id);
  }

  /** 建立两条批注之间的关系（对称边）；语义见 store/annotations.ts。 */
  createAnnotationLink(input: CreateAnnotationLinkInput): AnnotationLinkRecord {
    return annotationDomain.createAnnotationLink(
      this.db,
      this.annotationDomainDeps,
      input
    );
  }

  /** 这篇文献里的全部批注关系（两端都未删除）；语义见 store/annotations.ts。 */
  listAnnotationLinks(documentId: string): AnnotationLinkRecord[] {
    return annotationDomain.listAnnotationLinks(this.db, documentId);
  }

  /** 解除一条批注关系；提交后失效引用图缓存。 */
  deleteAnnotationLink(id: string): void {
    annotationDomain.deleteAnnotationLink(this.db, this.annotationDomainDeps, id);
  }

  search(query: string, documentId?: string, limit = 20): SearchHit[] {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const max = Math.min(Math.max(1, Math.trunc(limit)), 50);
    const documentFilter = documentId ? ' AND c.document_id = ?' : '';
    const documentParams = documentId ? [documentId] : [];

    const toHits = (rows: Array<Record<string, unknown>>, fallbackSnippet = false): SearchHit[] =>
      rows.map((row) => {
        const text = String(row.text ?? '');
        return {
          chunkId: String(row.chunkId ?? ''),
          documentId: String(row.documentId ?? ''),
          documentName: String(row.documentName ?? ''),
          page: Number(row.page ?? 1),
          snippet: fallbackSnippet
            ? makeSnippet(text, trimmed)
            : String(row.snippet ?? ''),
          // 命中行：与全文检索同口径（整行锚点/去空白回退），界面据此精确标出命中词。
          match: matchedExcerpt(text, trimmed),
          score: Number(row.rank ?? 0)
        };
      });

    if (trimmed.length >= 3) {
      try {
        const rows = this.db
          .prepare(
            `SELECT c.id AS chunkId, c.document_id AS documentId, d.name AS documentName,
                    c.page AS page, c.text AS text,
                    snippet(chunks_fts, 0, '[', ']', '…', 18) AS snippet,
                    bm25(chunks_fts) AS rank
             FROM chunks_fts
             JOIN chunks c ON c.rowid = chunks_fts.rowid
             JOIN documents d ON d.id = c.document_id
             WHERE chunks_fts MATCH ? AND d.deleted = 0${documentFilter}
             ORDER BY rank
             LIMIT ?`
          )
          .all(makeFtsQuery(trimmed), ...documentParams, max) as unknown as Array<
          Record<string, unknown>
        >;
        if (rows.length > 0) return toHits(rows);
      } catch {
        // 查询语法/分词不支持时退回 LIKE
      }
    }

    const escaped = trimmed.replace(/[\\%_]/g, (character) => `\\${character}`);
    const rows = this.db
      .prepare(
        `SELECT c.id AS chunkId, c.document_id AS documentId, d.name AS documentName,
                c.page AS page, c.text AS text, 0 AS rank
         FROM chunks c
         JOIN documents d ON d.id = c.document_id
         WHERE d.deleted = 0 AND c.text LIKE ? ESCAPE '\\'${documentFilter}
         ORDER BY c.page
         LIMIT ?`
      )
      .all(`%${escaped}%`, ...documentParams, max) as unknown as Array<Record<string, unknown>>;
    return toHits(rows, true);
  }

  /**
   * 本篇文献的全文检索。
   *
   * OCR/用户校订过的页以 page_edits 的整页文本为准；其余页用 chunks 逐行拼接。
   * 匹配前去掉空白，所以中文 PDF 的逐字空格（`现 代 性`）也能命中；
   * 同一页内的每次出现都单独返回一条结果。
   */
  searchDocumentText(
    documentId: string,
    query: string,
    limit = 100,
    offset = 0
  ): { hits: SearchHit[]; total: number } {
    const trimmed = query.trim();
    if (!trimmed) return { hits: [], total: 0 };
    const compactQuery = trimmed.replace(/\s+/g, '').toLowerCase();
    if (!compactQuery) return { hits: [], total: 0 };
    const max = Math.min(Math.max(1, Math.trunc(limit)), 500);
    const startIndex = Math.max(0, Math.trunc(offset));
    const pages = new Map<number, { text: string; lines: LayoutLine[] }>();
    const editRows = this.db
      .prepare('SELECT page, text, boxes FROM page_edits WHERE document_id = ?')
      .all(documentId) as unknown as Array<{ page: number; text: string; boxes: string }>;
    for (const row of editRows) {
      pages.set(Number(row.page ?? 1), {
        text: String(row.text ?? ''),
        lines: parsePageEditBoxes(String(row.boxes ?? ''))
      });
    }
    const chunkRows = this.db
      .prepare(
        `SELECT page, text FROM chunks WHERE document_id = ? ORDER BY page ASC, rowid ASC`
      )
      .all(documentId) as unknown as Array<{ page: number; text: string }>;
    const chunkPages = new Map<number, string[]>();
    for (const row of chunkRows) {
      const page = Number(row.page ?? 1);
      if (pages.has(page)) continue;
      const list = chunkPages.get(page);
      if (list) list.push(String(row.text ?? ''));
      else chunkPages.set(page, [String(row.text ?? '')]);
    }
    for (const [page, lines] of chunkPages) {
      pages.set(page, { text: lines.join('\n'), lines: [] });
    }
    const document = this.getDocument(documentId);
    const hits: SearchHit[] = [];
    let occurrence = 0;
    for (const [page, entry] of [...pages.entries()].sort((a, b) => a[0] - b[0])) {
      const source = entry.text;
      let compact = '';
      const offsets: number[] = [];
      for (let index = 0; index < source.length; index += 1) {
        const char = source[index]!;
        if (/\s/.test(char)) continue;
        const lowered = char.toLowerCase();
        compact += lowered;
        for (let part = 0; part < lowered.length; part += 1) offsets.push(index);
      }
      let searchFrom = 0;
      while (true) {
        const at = compact.indexOf(compactQuery, searchFrom);
        if (at < 0) break;
        if (occurrence >= startIndex && hits.length < max) {
          const start = offsets[at]!;
          const end = offsets[at + compactQuery.length - 1]! + 1;
          // 结果列表是单行省略显示：命中词必须靠前，前缀太长会被截掉。
          const from = Math.max(0, start - 12);
          const to = Math.min(source.length, end + 60);
          // OCR 行框（含本机补的定位行框）与正文可能来自两套识别：
          // 用命中上下文对齐到具体一行，并把命中词缩成行内的水平区间。
          const located =
            (() => {
              if (entry.lines.length === 0) return null;
              const contextStart = Math.max(0, start - 30);
              const contextEnd = Math.min(source.length, end + 30);
              return locateLineBoxForMatch(
                entry.lines,
                source.slice(contextStart, contextEnd),
                source.slice(start, end),
                start - contextStart
              );
            })();
          hits.push({
            chunkId: `${documentId}:${page}:${at}`,
            documentId,
            documentName: document?.name ?? '',
            page,
            snippet: `${from > 0 ? '…' : ''}${source.slice(from, to)}${to < source.length ? '…' : ''}`,
            match: source.slice(start, end),
            matchStart: start,
            score: 0,
            ...(located ? { blockBbox: located.bbox, matchBbox: located.bbox } : {})
          });
        }
        occurrence += 1;
        searchFrom = at + Math.max(1, compactQuery.length);
      }
    }
    return { hits, total: occurrence };
  }

  /**
   * 正文命中的文献 id（去重，不截断）。
   *
   * 文献列表的搜索过滤需要"哪些文献命中"，而不是"前 N 段命中"；`search()`
   * 为了界面性能有 50 条上限，不能用来判断整库范围，所以单独走一次去重查询。
   */
  matchDocumentIds(query: string): string[] {
    const trimmed = query.trim();
    if (!trimmed) return [];
    if (trimmed.length >= 3) {
      try {
        const rows = this.db
          .prepare(
            `SELECT DISTINCT c.document_id AS documentId
             FROM chunks_fts
             JOIN chunks c ON c.rowid = chunks_fts.rowid
             JOIN documents d ON d.id = c.document_id
             WHERE chunks_fts MATCH ? AND d.deleted = 0`
          )
          .all(makeFtsQuery(trimmed)) as unknown as Array<Record<string, unknown>>;
        if (rows.length > 0) return rows.map((row) => String(row.documentId ?? ''));
      } catch {
        // 查询语法/分词不支持时退回 LIKE
      }
    }

    const escaped = trimmed.replace(/[\\%_]/g, (character) => `\\${character}`);
    const rows = this.db
      .prepare(
        `SELECT DISTINCT c.document_id AS documentId
         FROM chunks c
         JOIN documents d ON d.id = c.document_id
         WHERE d.deleted = 0 AND c.text LIKE ? ESCAPE '\\'`
      )
      .all(`%${escaped}%`) as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => String(row.documentId ?? ''));
  }

  listNavigation(documentId: string): Array<{ page: number; kind: string; label: string }> {
    return this.db
      .prepare(
        `SELECT page, kind, label FROM doc_navigation
         WHERE document_id = ? ORDER BY page ASC, rowid ASC`
      )
      .all(documentId) as unknown as Array<{ page: number; kind: string; label: string }>;
  }

  /**
   * 保存本地目录节点。
   *
   * `kind='manual'`：用户编辑/手动添加后保存；`kind='materialized'`：勾选启用时
   * 把 PDF 内置目录自动保存成的本地副本（两者都写当前 sourceHash，状态为 ready）。
   */
  saveNavigation(
    documentId: string,
    nodes: Array<{ page: number; label: string }>,
    kind: 'manual' | 'materialized' = 'manual'
  ): Array<{ page: number; kind: string; label: string }> {
    const document = this.getDocument(documentId);
    if (!document) throw new Error('文档不存在');
    const rows = nodes
      .filter(
        (node) =>
          Number.isInteger(node.page) &&
          node.page >= 1 &&
          node.page <= document.pages &&
          typeof node.label === 'string' &&
          node.label.trim()
      )
      .map((node) => ({
        page: node.page,
        kind: 'manual',
        label: node.label.trim().slice(0, 120)
      }))
      .sort((left, right) => left.page - right.page);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM doc_navigation WHERE document_id = ?').run(documentId);
      const insert = this.db.prepare(
        'INSERT INTO doc_navigation(document_id, page, kind, label) VALUES (?, ?, ?, ?)'
      );
      for (const row of rows) insert.run(documentId, row.page, row.kind, row.label);
      // 保存（手动编辑或内置目录落成本地副本）也是"当前版本的目录"：写入当前 sourceHash，
      // 状态才是 ready；之后改目录页设置/换文件仍会变 stale。
      const { stamp, sourceHash } = this.navigationStamp(documentId);
      this.db
        .prepare(
          `INSERT OR REPLACE INTO doc_navigation_state
           (document_id, enabled, built_at, source_hash, node_count, file_stamp, mask_revision, build_state, error)
           VALUES (?, 1, ?, ?, ?, ?, ?, ?, '')`
        )
        .run(
          documentId,
          new Date().toISOString(),
          sourceHash,
          rows.length,
          stamp,
          this.pageMaskRevision(documentId),
          kind
        );
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return rows;
  }

  /** 某文献的页遮罩规则（只读；遮罩写入/重建链路仍在本文件）；语义见 store/documents.ts。 */
  listPageMasks(documentId: string): PageMask[] {
    return documentDomain.listPageMasks(this.db, documentId);
  }

  async addPageMask(
    documentId: string,
    input: {
      page: number;
      scope?: PageMask['scope'];
      rangeStart?: number;
      rangeEnd?: number;
      excludePages?: number[];
      x0: number;
      y0: number;
      x1: number;
      y1: number;
    }
  ): Promise<PageMask> {
    const document = this.getDocument(documentId);
    if (!document) throw new Error('文档不存在');
    if (!Number.isInteger(input.page) || input.page < 0 || input.page > document.pages) {
      throw new Error('页码超出范围');
    }
    if (
      ![input.x0, input.y0, input.x1, input.y1].every(Number.isFinite) ||
      input.x0 < 0 || input.y0 < 0 || input.x1 > 1 || input.y1 > 1 ||
      input.x0 >= input.x1 || input.y0 >= input.y1
    ) {
      throw new Error('区域坐标无效');
    }
    const scope = input.scope ?? (input.page === 0 ? 'all' : 'page');
    const targetPage = scope === 'page' ? input.page : 0;
    const rangeStart = input.rangeStart ?? 1;
    const rangeEnd = input.rangeEnd ?? 0;
    const excludePages = input.excludePages ?? [];
    // 幂等：同页/同范围/同坐标（1e-6 内）的规则直接返回原条目，不重复插入、不重复重建。
    const existing = this.listPageMasks(documentId).find(
      (mask) =>
        mask.scope === scope &&
        mask.page === targetPage &&
        (mask.rangeStart ?? 1) === rangeStart &&
        (mask.rangeEnd ?? 0) === rangeEnd &&
        JSON.stringify(mask.excludePages ?? []) === JSON.stringify(excludePages) &&
        Math.abs(mask.x0 - input.x0) <= 1e-6 &&
        Math.abs(mask.y0 - input.y0) <= 1e-6 &&
        Math.abs(mask.x1 - input.x1) <= 1e-6 &&
        Math.abs(mask.y1 - input.y1) <= 1e-6
    );
    if (existing) return existing;
    const count = this.db
      .prepare('SELECT COUNT(*) AS count FROM page_masks WHERE document_id = ?')
      .get(documentId) as unknown as { count: number };
    if (count.count >= 200) throw new Error('屏蔽规则已达上限（200 条）');
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO page_masks(id, document_id, page, scope, range_start, range_end,
          exclude_pages, x0, y0, x1, y1)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id, documentId, targetPage, scope,
        rangeStart, rangeEnd,
        JSON.stringify(excludePages),
        input.x0, input.y0, input.x1, input.y1
      );
    await this.rebuildMaskedChunksScheduled(
      documentId,
      this.maskAffectedPages(
        documentId, scope, input.page, input.rangeStart, input.rangeEnd, input.excludePages
      )
    );
    return this.listPageMasks(documentId).find((mask) => mask.id === id)!;
  }

  async updatePageMask(
    documentId: string,
    maskId: string,
    input: {
      scope?: PageMask['scope'];
      page?: number;
      rangeStart?: number;
      rangeEnd?: number;
      excludePages?: number[];
      x0?: number;
      y0?: number;
      x1?: number;
      y1?: number;
    }
  ): Promise<PageMask> {
    const document = this.getDocument(documentId);
    const existing = this.listPageMasks(documentId).find((mask) => mask.id === maskId);
    if (!document || !existing) throw new Error('屏蔽规则不存在');
    const scope = input.scope ?? existing.scope;
    const page = input.page ?? existing.page;
    const x0 = input.x0 ?? existing.x0;
    const y0 = input.y0 ?? existing.y0;
    const x1 = input.x1 ?? existing.x1;
    const y1 = input.y1 ?? existing.y1;
    if (![x0, y0, x1, y1].every(Number.isFinite) || x0 < 0 || y0 < 0 || x1 > 1 || y1 > 1 || x0 >= x1 || y0 >= y1) {
      throw new Error('区域坐标无效');
    }
    this.db
      .prepare(
        `UPDATE page_masks SET page = ?, scope = ?, range_start = ?, range_end = ?,
          exclude_pages = ?, x0 = ?, y0 = ?, x1 = ?, y1 = ? WHERE id = ? AND document_id = ?`
      )
      .run(
        scope === 'page' ? page : 0, scope,
        input.rangeStart ?? existing.rangeStart ?? 1,
        input.rangeEnd ?? existing.rangeEnd ?? 0,
        JSON.stringify(input.excludePages ?? existing.excludePages ?? []),
        x0, y0, x1, y1, maskId, documentId
      );
    await this.rebuildMaskedChunksScheduled(
      documentId,
      this.maskAffectedPages(
        documentId, scope, page,
        input.rangeStart ?? existing.rangeStart,
        input.rangeEnd ?? existing.rangeEnd,
        input.excludePages ?? existing.excludePages
      )
    );
    return this.listPageMasks(documentId).find((mask) => mask.id === maskId)!;
  }

  private maskAffectedPages(
    documentId: string,
    scope: PageMask['scope'],
    page: number,
    rangeStart?: number,
    rangeEnd?: number,
    excludePages: number[] = []
  ): number[] {
    const document = this.getDocument(documentId);
    if (!document) return [];
    if (scope === 'page') return [page];
    if (scope === 'range') {
      const start = Math.max(1, rangeStart ?? 1);
      const end = Math.min(document.pages, rangeEnd ?? document.pages);
      const pages: number[] = [];
      for (let index = start; index <= end; index += 1) {
        if (!excludePages.includes(index)) pages.push(index);
      }
      return pages;
    }
    if (scope === 'odd' || scope === 'even') {
      const parity = scope === 'odd' ? 1 : 0;
      return Array.from({ length: document.pages }, (_, index) => index + 1).filter(
        (index) => index % 2 === parity && !excludePages.includes(index)
      );
    }
    return Array.from({ length: document.pages }, (_, index) => index + 1).filter(
      (index) => scope !== 'exclude' || !excludePages.includes(index)
    );
  }

  async removePageMask(documentId: string, maskId: string): Promise<void> {
    const mask = this.listPageMasks(documentId).find((item) => item.id === maskId);
    if (!mask) throw new Error('屏蔽规则不存在');
    this.db
      .prepare('DELETE FROM page_masks WHERE id = ? AND document_id = ?')
      .run(maskId, documentId);
    await this.rebuildMaskedChunksScheduled(
      documentId,
      this.maskAffectedPages(
        documentId,
        mask.scope,
        mask.page,
        mask.rangeStart,
        mask.rangeEnd,
        mask.excludePages
      )
    );
  }

  /**
   * 遮罩重建调度。
   * 同一文档重建进行中再次变更只把页并入 pending，等当前轮完成后按最新 masks 再跑一轮；
   * 不并行跑两份，也不让解析/数据库异常把状态永久停在 rebuilding。
   */
  private async rebuildMaskedChunksScheduled(
    documentId: string,
    pages: number[]
  ): Promise<void> {
    const syncLimit = Number(process.env.STUDIANDA_MASK_SYNC_LIMIT ?? 40);
    const current = this.maskJobs.get(documentId);
    if (current?.state === 'rebuilding') {
      const pending = this.maskPending.get(documentId) ?? new Set<number>();
      for (const page of pages) pending.add(page);
      this.maskPending.set(documentId, pending);
      return;
    }
    const sync = !Number.isFinite(syncLimit) || pages.length <= syncLimit;
    this.maskJobs.set(documentId, { state: 'rebuilding', done: 0, total: pages.length });
    const run = this.runMaskedRebuild(documentId, pages, sync);
    if (sync) {
      await run;
      return;
    }
    // 后台：runMaskedRebuild 自己捕获并写 failed；这里兜底并确保意外异常不被静默吞掉。
    void run.catch((error: unknown) => {
      const message = error instanceof Error ? error.message : '重建索引失败';
      this.maskJobs.set(documentId, {
        state: 'failed',
        done: 0,
        total: pages.length,
        error: message
      });
      try {
        appendErrorLog(this.dataDir, 'mask:rebuild', error);
      } catch {
        // 错误日志写失败不影响状态。
      }
    });
  }

  /** 跑一轮或多轮（pending 合并）遮罩重建；同步首轮失败抛给调用方，后台失败落状态与错误日志。 */
  private async runMaskedRebuild(
    documentId: string,
    firstPages: number[],
    throwFirstError: boolean
  ): Promise<void> {
    const normalize = (pages: number[]): number[] =>
      [...new Set(pages)]
        .filter((page) => Number.isInteger(page) && page >= 1)
        .sort((left, right) => left - right);
    let round = normalize(firstPages);
    for (;;) {
      if (round.length === 0) return;
      try {
        await this.rebuildMaskedChunks(documentId, round);
      } catch (error) {
        this.maskPending.delete(documentId);
        if (!throwFirstError) {
          // 后台失败不能静默：状态已由 rebuildMaskedChunks 写成 failed，这里再记一条错误日志。
          appendErrorLog(this.dataDir, 'mask:rebuild', error);
        }
        if (throwFirstError) throw error;
        return;
      }
      const pending = this.maskPending.get(documentId);
      this.maskPending.delete(documentId);
      if (!pending || pending.size === 0) return;
      // 下一轮用最新 masks（rebuildMaskedChunks 内部重新 listPageMasks）。
      round = normalize([...pending]);
      this.maskJobs.set(documentId, {
        state: 'rebuilding',
        done: 0,
        total: round.length
      });
      throwFirstError = false;
    }
  }

  private async rebuildMaskedChunks(documentId: string, pages: number[]): Promise<void> {
    const total = pages.length;
    this.maskJobs.set(documentId, { state: 'rebuilding', done: 0, total });
    let inTransaction = false;
    try {
      const documentPath = this.getDocumentPath(documentId);
      if (!documentPath) throw new Error('PDF 副本不存在');
      // 解析与数据库都放进 try：任何一步失败都要落 failed，不能把状态永久停在 rebuilding。
      const layout = await extractPdfLayout(readFileSync(documentPath));
      const masks = this.listPageMasks(documentId);
      const deleteFts = this.db.prepare('DELETE FROM chunks_fts WHERE rowid = ?');
      const insertChunk = this.db.prepare(
        `INSERT INTO chunks(id, document_id, page, text, bbox, bbox_space)
         VALUES (?, ?, ?, ?, ?, 'visual')`
      );
      const insertFts = this.db.prepare('INSERT INTO chunks_fts(rowid, text) VALUES (?, ?)');
      this.db.exec('BEGIN IMMEDIATE');
      inTransaction = true;
      for (const pageNumber of pages) {
        // 用户校订过的页：校订文本才是该页的权威内容，chunks 已由 savePageTextEdit 重建。
        // 遮罩重建若再按原 PDF 的 span 重写这一页，会把校订后的文字从检索里顶掉；
        // 平铺块用 bbox='null'，达到同样"校订块不被删"的效果。
        const edited = this.getPageEdit(documentId, pageNumber);
        if (edited && edited.origin === 'user' && edited.text.trim()) continue;
        // 只删**文本层 span**生成的块（bbox 形如 "[...]"）。OCR/用户校订写入的
        // bbox='null' 平铺块来自身份不同的来源，删掉就再也恢复不了。
        const old = this.db
          .prepare(
            "SELECT rowid AS rowid FROM chunks WHERE document_id = ? AND page = ? AND bbox LIKE '[%'"
          )
          .all(documentId, pageNumber) as unknown as Array<{ rowid: number }>;
        for (const row of old) {
          deleteFts.run(row.rowid);
          this.db
            .prepare('DELETE FROM chunks WHERE document_id = ? AND page = ? AND rowid = ?')
            .run(documentId, pageNumber, row.rowid);
        }
        const page = layout.pages.find((item) => item.page === pageNumber);
        if (!page) continue;
        for (const line of page.lines) {
          if (
            masksForPage(masks, pageNumber).some(
              (mask) =>
                line.bbox[0] < mask.x1 &&
                line.bbox[2] > mask.x0 &&
                line.bbox[1] < mask.y1 &&
                line.bbox[3] > mask.y0
            )
          ) {
            continue;
          }
          for (let start = 0; start < line.text.length; start += 1000) {
            const text = line.text.slice(start, start + 1200);
            const bbox = JSON.stringify([
              line.bbox[0] * page.width,
              line.bbox[1] * page.height,
              line.bbox[2] * page.width,
              line.bbox[3] * page.height
            ]);
            const id = `${documentId}:${pageNumber}:${randomUUID()}`;
            const result = insertChunk.run(id, documentId, pageNumber, text, bbox);
            insertFts.run(Number(result.lastInsertRowid), text);
          }
        }
      }
      this.db.exec('COMMIT');
      inTransaction = false;
      this.maskJobs.set(documentId, {
        state: 'ready',
        done: total,
        total
      });
    } catch (error) {
      if (inTransaction) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // 回滚失败也必须保留 failed 状态，不能让状态卡在 rebuilding。
        }
      }
      this.maskJobs.set(documentId, {
        state: 'failed',
        done: 0,
        total,
        error: error instanceof Error ? error.message : '重建索引失败'
      });
      throw error;
    }
  }

  /** 页遮罩重建状态。 */
  maskIndexStatus(documentId: string): {
    state: 'idle' | 'rebuilding' | 'ready' | 'failed';
    done: number;
    total: number;
    error: string;
    revision: string;
  } {
    const job = this.maskJobs.get(documentId);
    const hasMasks = this.listPageMasks(documentId).length > 0;
    return {
      state: job?.state ?? (hasMasks ? 'ready' : 'idle'),
      done: job?.done ?? 0,
      total: job?.total ?? 0,
      error: job?.error ?? '',
      revision: this.pageMaskRevision(documentId)
    };
  }

  /** 页遮罩内容指纹（空遮罩为 ''）；语义见 store/documents.ts。 */
  pageMaskRevision(documentId: string): string {
    return documentDomain.pageMaskRevision(this.db, documentId);
  }

  private navigationStamp(documentId: string): { stamp: string; sourceHash: string } {
    const documentPath = this.getDocumentPath(documentId);
    if (!documentPath) return { stamp: '', sourceHash: '' };
    const stats = statSync(documentPath);
    const stamp = `${stats.size}:${Math.trunc(stats.mtimeMs)}`;
    // 目录页设置也进 sourceHash：改了目录页范围应视为「目录需要重新生成」。
    const tocPages = this.getNavigationTocPages(documentId).join(',');
    // 识别/版面抽取规则版本也进 sourceHash：升级后旧目录与旧章节缓存必须重建，
    // 否则用户升级后看到的仍是"参考文献 0 条"的旧结构。
    const sourceHash = createHash('sha256')
      .update(
        `${stamp}|${this.pageMaskRevision(documentId)}|${tocPages}|${Store.STRUCTURE_RECOGNITION_VERSION}|${Store.LAYOUT_EXTRACTION_VERSION}`
      )
      .digest('hex')
      .slice(0, 16);
    return { stamp, sourceHash };
  }

  /** 用户指定的「目录页」范围（1 起、升序）；没有设置返回空数组。 */
  getNavigationTocPages(documentId: string): number[] {
    try {
      const row = this.db
        .prepare('SELECT pages FROM doc_navigation_toc WHERE document_id = ?')
        .get(documentId) as unknown as { pages?: string } | undefined;
      if (!row?.pages) return [];
      const total = this.getDocument(documentId)?.pages ?? 0;
      return normalizeTocPages(JSON.parse(row.pages), total);
    } catch {
      return [];
    }
  }

  /** 设置「目录页」范围；传空数组表示清除设置（回到标题规则/PDF 书签）。 */
  setNavigationTocPages(documentId: string, pages: unknown): number[] {
    const document = this.getDocument(documentId);
    if (!document) throw new Error('文档不存在');
    const normalized = normalizeTocPages(pages, document.pages);
    if (normalized.length === 0) {
      this.db.prepare('DELETE FROM doc_navigation_toc WHERE document_id = ?').run(documentId);
    } else {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO doc_navigation_toc(document_id, pages, updated)
           VALUES (?, ?, CURRENT_TIMESTAMP)`
        )
        .run(documentId, JSON.stringify(normalized));
    }
    return normalized;
  }

  /**
   * 预览「按目录页生成目录」：解析目录页 + 估计页码偏移，不保存、不改变现有目录。
   *
   * 供界面在确认生成前先看识别结果（条目、物理页码、偏移置信度、警告）。
   */
  async previewTocNavigation(documentId: string, tocPages: unknown): Promise<TocNavigationPreview> {
    const document = this.getDocument(documentId);
    if (!document) throw new Error('文档不存在');
    const pages = normalizeTocPages(tocPages, document.pages);
    if (pages.length === 0) throw new Error('请先指定目录页（1 起，可多页）');
    const layout = this.layoutWithOcrText(documentId, await this.readLayout(documentId));
    const masks = this.listPageMasks(documentId);
    const blocks = recognizeBlocks(layout, masks, { documentId, tocPages: pages });
    const pageText = (page: number): string =>
      layout.pages
        .find((item) => item.page === page)
        ?.lines.map((line) => line.text)
        .join('\n') ?? '';
    const result = tocNavigation(
      layout,
      masks,
      pages,
      document.pages,
      blocks,
      pageText
    );
    return {
      toc_pages: pages,
      nodes: result.nodes,
      entries: result.entries,
      stats: result.stats,
      warnings: result.warnings
    };
  }

  navigationStatus(documentId: string): NavigationStatus {
    const job = navigationJobs.get(documentId);
    const row = this.db
      .prepare(
        `SELECT enabled, built_at, source_hash, node_count, build_state, error,
                last_used, file_stamp, mask_revision
         FROM doc_navigation_state WHERE document_id = ?`
      )
      .get(documentId) as unknown as
      | {
          enabled: number;
          built_at: string;
          source_hash: string;
          node_count: number;
          build_state: string;
          error: string;
          last_used: string;
          file_stamp: string;
          mask_revision: string;
        }
      | undefined;
    const { stamp, sourceHash } = this.navigationStamp(documentId);
    const maskRevision = this.pageMaskRevision(documentId);
    // 过期原因要能区分"文件换了"和"遮罩规则改了"，否则用户不知道要不要重建索引。
    const staleReason =
      row && row.source_hash !== sourceHash
        ? row.file_stamp && row.file_stamp !== stamp
          ? '文献文件已变化'
          : (row.mask_revision ?? '') !== maskRevision
            ? '无关区域规则已变化'
            : '索引已过期'
        : '';
    const base = {
      enabled: Boolean(row?.enabled),
      nodeCount: row?.node_count ?? 0,
      builtAt: row?.built_at ?? '',
      sourceHash: row?.source_hash ?? '',
      error: row?.error ?? '',
      done: job?.done ?? 0,
      total: job?.total ?? 0,
      stale_reason: staleReason,
      last_used: row?.last_used ?? '',
      toc_pages: this.getNavigationTocPages(documentId),
      manual: row?.build_state === 'manual',
      materialized: row?.build_state === 'materialized'
    };
    if (job?.state === 'building') return { ...base, state: 'building', done: job.done, total: job.total };
    if (!row) return { ...base, state: 'missing' };
    if (row.build_state === 'failed') return { ...base, state: 'failed' };
    // 启用但从未生成（set_enabled 只插入 enabled/build_state='missing'、没有 source_hash）：
    // 必须报 missing，不能报 stale。
    if (!row.source_hash) return { ...base, state: 'missing' };
    if (row.source_hash !== sourceHash) return { ...base, state: 'stale' };
    return { ...base, state: 'ready' };
  }

  /** 导航生成失败：写 build_state='failed'，但保留用户原来的 enabled（不能悄悄关掉已启用目录）。 */
  private markNavigationFailed(
    documentId: string,
    sourceHash: string,
    stamp: string,
    error: unknown
  ): void {
    let enabled = 0;
    try {
      const row = this.db
        .prepare('SELECT enabled FROM doc_navigation_state WHERE document_id = ?')
        .get(documentId) as unknown as { enabled?: number } | undefined;
      enabled = Number(row?.enabled ?? 0) === 1 ? 1 : 0;
    } catch {
      enabled = 0;
    }
    const message =
      error instanceof Error ? error.message.slice(0, 300) : String(error ?? '未知原因').slice(0, 300);
    try {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO doc_navigation_state
           (document_id, enabled, built_at, source_hash, node_count, file_stamp, mask_revision, build_state, error)
           VALUES (?, ?, ?, ?, 0, ?, ?, 'failed', ?)`
        )
        .run(documentId, enabled, '', sourceHash, stamp, this.pageMaskRevision(documentId), message);
    } catch {
      // 状态写失败不能盖住原始错误；调用方仍会拿到失败原因。
    }
  }

  private storeNavigation(
    documentId: string,
    nodes: Array<{ page: number; kind: string; label: string }>,
    stamp: string,
    sourceHash: string
  ): void {
    const now = new Date().toISOString();
    const existing = this.db
      .prepare('SELECT enabled FROM doc_navigation_state WHERE document_id = ?')
      .get(documentId) as unknown as { enabled: number } | undefined;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM doc_navigation WHERE document_id = ?').run(documentId);
      const insert = this.db.prepare(
        'INSERT INTO doc_navigation(document_id, page, kind, label) VALUES (?, ?, ?, ?)'
      );
      for (const node of nodes) insert.run(documentId, node.page, node.kind, node.label);
      this.db
        .prepare(
          `INSERT OR REPLACE INTO doc_navigation_state
           (document_id, enabled, built_at, source_hash, node_count, file_stamp, mask_revision, build_state, error)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'ready', '')`
        )
        .run(
          documentId,
          existing?.enabled ?? 0,
          now,
          sourceHash,
          nodes.length,
          stamp,
          this.pageMaskRevision(documentId)
        );
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  setNavigationEnabled(documentId: string, enabled: boolean): NavigationStatus {
    const document = this.getDocument(documentId);
    if (!document) throw new Error('文档不存在');
    const row = this.db
      .prepare('SELECT document_id FROM doc_navigation_state WHERE document_id = ?')
      .get(documentId);
    if (row) {
      this.db
        .prepare('UPDATE doc_navigation_state SET enabled = ? WHERE document_id = ?')
        .run(enabled ? 1 : 0, documentId);
    } else {
      this.db
        .prepare(
          `INSERT INTO doc_navigation_state
           (document_id, enabled, build_state, error) VALUES (?, ?, 'missing', '')`
        )
        .run(documentId, enabled ? 1 : 0);
    }
    return this.navigationStatus(documentId);
  }

  /**
   * 规划可用的目录节点：**只有 ready 且 enabled** 才给。
   * 未启用/未生成/过期/生成中/失败一律返回空——调用方据此回退逐页读取。
   */
  planningNavigation(documentId: string): NavigationNode[] {
    const status = this.navigationStatus(documentId);
    if (status.state !== 'ready' || !status.enabled) return [];
    // 真正被规划使用时记一次 last_used，
    // 让用户能看出"这个目录上次被用是什么时候"。
    this.db
      .prepare('UPDATE doc_navigation_state SET last_used = ? WHERE document_id = ?')
      .run(new Date().toISOString(), documentId);
    return this.listNavigation(documentId).slice(0, NAV_PLANNING_LIMIT);
  }

  /** 规划上下文里的 navigation 字段；enabled=False 时必有 reason（对齐 planning_view）。 */
  navigationPlanningView(documentId: string): NavigationPlanningView {
    const status = this.navigationStatus(documentId);
    if (status.state === 'ready' && status.enabled) {
      return {
        enabled: true,
        state: status.state,
        nodes: this.planningNavigation(documentId)
      };
    }
    return {
      enabled: false,
      state: status.state,
      nodes: [],
      reason: navigationReason(status)
    };
  }

  private async buildNavigationNow(
    documentId: string,
    stamp: string,
    sourceHash: string,
    onProgress?: (done: number, total: number) => void
  ): Promise<void> {
    const documentPath = this.getDocumentPath(documentId);
    if (!documentPath) throw new Error('PDF 副本不存在');
    const masks = this.listPageMasks(documentId);
    const layout = this.layoutWithOcrText(
      documentId,
      this.mergeOcrLayout(
        documentId,
        await extractPdfLayout(readFileSync(documentPath), onProgress)
      )
    );
    const tocPages = this.getNavigationTocPages(documentId);
    const pageText = (page: number): string =>
      layout.pages
        .find((item) => item.page === page)
        ?.lines.map((line) => line.text)
        .join('\n') ?? '';
    if (tocPages.length > 0) {
      // 用户指定了目录页：只信这张印刷目录，不再用标题规则猜。
      const blocks = recognizeBlocks(layout, masks, { documentId, tocPages });
      const document = this.getDocument(documentId);
      const result = tocNavigation(
        layout,
        masks,
        tocPages,
        document?.pages ?? layout.pages.length,
        blocks,
        pageText
      );
      if (result.nodes.length === 0) {
        throw new Error(
          `目录页（第 ${tocPages.join('、')} 页）没有解析出可用目录条目：${
            result.warnings.join('；') || '请检查目录页范围'
          }`
        );
      }
      this.storeNavigation(documentId, result.nodes, stamp, sourceHash);
      return;
    }
    // 目录生成与结构面板同源：用内容块识别的章节生成节点，不再单独跑旧标题规则。
    // 内容块没有识别出章节时，回退旧规则保证兼容。
    const navBlocks = recognizeBlocks(layout, masks, { documentId });
    let nodes = navigationNodesFromSections(layout, masks, navBlocks.sections);
    if (nodes.length === 0) nodes = navigationNodes(layout, masks);
    if (nodes.length === 0) {
      // 标题规则一条都没有：最后再试"文献自带的印刷目录"。
      // 很多书没有 PDF 书签，但正文前印了一张目录页；自动认出来后就能直接建导航，
      // 不必要求用户手工指定目录页（那条路实际上没人会走）。
      const detected = detectTocPages(layout, masks, layout.pages.length);
      if (detected.length > 0) {
        const tocBlocks = recognizeBlocks(layout, masks, { documentId, tocPages: detected });
        const tocResult = tocNavigation(
          layout,
          masks,
          detected,
          this.getDocument(documentId)?.pages ?? layout.pages.length,
          tocBlocks,
          pageText
        );
        if (tocResult.nodes.length > 0) {
          this.storeNavigation(documentId, tocResult.nodes, stamp, sourceHash);
          return;
        }
      }
      // 0 条目录不能当"生成成功"落库：否则界面只会关掉弹窗、什么都不显示，
      // 看起来像点击没反应（用户报告 5）。这里抛明确错误，让 buildError 能显示，
      // 也避免用空目录覆盖用户已有的本地目录。
      const rawText = layout.pages.some((page) =>
        page.lines.some((line) => line.text.trim().length > 0)
      );
      const visibleText =
        rawText &&
        layout.pages.some((page) =>
          visibleLines(page, masks).some((line) => line.text.trim().length > 0)
        );
      throw new Error(
        !rawText
          ? '按标题规则没有识别到任何目录条目：这篇 PDF 没有可解析的文字层（可能是扫描件）。请先在页面识别里 OCR 出文字，或改用「按目录页生成」，或手动添加目录。'
          : !visibleText
            ? '按标题规则没有识别到任何目录条目：当前「无关区域」规则遮住了全篇文字。请先检查或清除无关区域规则，再重新生成目录。'
            : '按标题规则没有识别到任何目录条目：这篇 PDF 没有明显的章节标题字号/编号规律。请改用「按目录页生成」，或手动添加目录。'
      );
    }
    this.storeNavigation(documentId, nodes, stamp, sourceHash);
  }

  async buildNavigation(
    documentId: string,
    rebuild = false,
    options: { tocPages?: number[] } = {}
  ): Promise<NavigationStatus> {
    const document = this.getDocument(documentId);
    if (!document) throw new Error('文档不存在');
    // 先落目录页设置，再算 sourceHash：设置变化会让旧目录变成 stale 并被重建。
    if (Array.isArray(options.tocPages)) {
      this.setNavigationTocPages(documentId, options.tocPages);
    }
    const { stamp, sourceHash } = this.navigationStamp(documentId);
    if (!stamp) throw new Error('PDF 副本不存在');
    const current = this.navigationStatus(documentId);
    if (!rebuild && current.state === 'ready' && current.sourceHash === sourceHash) {
      return current;
    }
    const syncLimit = Number(process.env.STUDIANDA_NAV_SYNC_LIMIT ?? NAV_SYNC_LIMIT);
    if (document.pages > syncLimit) {
      if (navigationJobs.get(documentId)?.state === 'building') return this.navigationStatus(documentId);
      navigationJobs.set(documentId, {
        state: 'building',
        done: 0,
        total: document.pages
      });
      void (async () => {
        try {
          await this.buildNavigationNow(documentId, stamp, sourceHash, (done, total) => {
            const job = navigationJobs.get(documentId);
            if (job?.state === 'building') navigationJobs.set(documentId, { ...job, done, total });
          });
          navigationJobs.set(documentId, { state: 'done', done: document.pages, total: document.pages });
        } catch (error) {
          navigationJobs.set(documentId, {
            state: 'failed',
            done: 0,
            total: document.pages,
            error
          });
          this.markNavigationFailed(documentId, sourceHash, stamp, error);
        }
      })();
      return this.navigationStatus(documentId);
    }
    try {
      await this.buildNavigationNow(documentId, stamp, sourceHash, (done, total) => {
        navigationJobs.set(documentId, { state: 'building', done, total });
      });
      navigationJobs.delete(documentId);
    } catch (error) {
      navigationJobs.set(documentId, {
        state: 'failed',
        done: 0,
        total: document.pages,
        error
      });
      // 同步生成失败也要落 build_state='failed'，否则刷新后状态回到"未生成"，看不到原因。
      this.markNavigationFailed(documentId, sourceHash, stamp, error);
      throw error;
    }
    return this.navigationStatus(documentId);
  }

  deleteNavigation(documentId: string): void {
    this.db.prepare('DELETE FROM doc_navigation WHERE document_id = ?').run(documentId);
    this.db.prepare('DELETE FROM doc_navigation_state WHERE document_id = ?').run(documentId);
    navigationJobs.delete(documentId);
  }

  private mergeOcrLayout(documentId: string, layout: PdfLayout): PdfLayout {
    // 不原地改缓存：按当前 page_edits 生成合并后的视图，缓存里始终是原始文本层。
    return {
      ...layout,
      pages: layout.pages.map((page) => {
        const nativeChars = page.lines.reduce(
          (sum, line) => sum + line.text.trim().length,
          0
        );
        // 文本层够长就信文本层；扫描页只有零星页码/页眉时也不能把它当正文。
        if (nativeChars >= 20) return page;
        const ocr = this.ocrLayoutPage(documentId, page.page);
        if (ocr.lines.length === 0) return page;
        const ocrChars = ocr.lines.reduce((sum, line) => sum + line.text.trim().length, 0);
        if (nativeChars > 0 && ocrChars < nativeChars) return page;
        return { ...page, lines: ocr.lines, width: ocr.width, height: ocr.height };
      })
    };
  }

  /**
   * 目录/导航专用的版面：把「只有 OCR 文本、没有行框」的页补成合成行。
   *
   * MinerU / 视觉模型 / 外部解析器只写整页文字，不写 bbox；而目录解析与标题对齐
   * 需要“行”。这些合成行只用于纯函数识别，不能回流到 page-data、引用定位或批注，
   * 否则本机 Tesseract 的补框流程会被绕过、选区也会画在全宽假行上。
   */
  private layoutWithOcrText(documentId: string, layout: PdfLayout): PdfLayout {
    return {
      ...layout,
      pages: layout.pages.map((page) => {
        const nativeChars = page.lines.reduce(
          (sum, line) => sum + line.text.trim().length,
          0
        );
        if (nativeChars >= 20) return page;
        const text = this.getPageText(documentId, page.page);
        const rows = text
          .replace(/\r\n/g, '\n')
          .replace(/\r/g, '\n')
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean);
        if (rows.length === 0) return page;
        const step = 1 / (rows.length + 1);
        return {
          ...page,
          width: 1,
          height: 1,
          lines: rows.map((line, index) => ({
            text: line,
            bbox: [0, index * step, 1, (index + 1) * step],
            // 没有字号信息时按行长估一个：短行更可能是标题，长行是正文。
            size: line.length <= 40 ? 13 : 10
          }))
        };
      })
    };
  }

  private async readLayout(documentId: string) {
    const documentPath = this.getDocumentPath(documentId);
    if (!documentPath) throw new Error('PDF 副本不存在');
    let stats;
    try {
      stats = statSync(documentPath);
    } catch {
      throw new Error('PDF 副本不存在');
    }
    const stamp = `${stats.size}:${Math.trunc(stats.mtimeMs)}:${Store.LAYOUT_EXTRACTION_VERSION}`;
    let cached = this.layoutCache.get(documentPath);
    if (!cached || cached.stamp !== stamp) {
      // 先查持久化的页版面（跨重启复用）；没有再解析 PDF 并写回。
      const stored = this.loadStoredLayout(documentId, documentPath, stamp);
      if (stored) {
        cached = { stamp, layout: stored };
      } else {
        cached = { stamp, layout: await extractPdfLayout(readFileSync(documentPath)) };
        this.storeLayoutPages(documentPath, stamp, cached.layout);
      }
      if (this.layoutCache.size >= 8) {
        const oldest = this.layoutCache.keys().next().value;
        if (oldest !== undefined) this.layoutCache.delete(oldest);
      }
      this.layoutCache.set(documentPath, cached);
    }
    return this.mergeOcrLayout(documentId, cached.layout);
  }

  /** 从 structure_pages 读回整篇版面；版本不一致/缺页时返回 null 重新解析。 */
  private loadStoredLayout(
    documentId: string,
    documentPath: string,
    stamp: string
  ): PdfLayout | null {
    try {
      const document = this.getDocument(documentId);
      if (!document) return null;
      const rows = this.db
        .prepare('SELECT page, value FROM structure_pages WHERE path = ?')
        .all(documentPath) as unknown as Array<{ page: number; value: string }>;
      if (rows.length < document.pages) return null;
      const byPage = new Map<number, string>();
      for (const row of rows) byPage.set(Number(row.page), row.value);
      const metaRaw = byPage.get(0);
      if (!metaRaw) return null;
      const meta = JSON.parse(metaRaw) as {
        version?: string;
        author?: string;
        outline?: OutlineEntry[];
      };
      if (meta.version !== stamp) return null;
      const pages: LayoutPage[] = [];
      for (let page = 1; page <= document.pages; page += 1) {
        const raw = byPage.get(page);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { version?: string; page?: LayoutPage };
        if (parsed.version !== stamp || !parsed.page) return null;
        pages.push(parsed.page);
      }
      return { pages, author: meta.author ?? '', outline: meta.outline ?? [] };
    } catch {
      return null;
    }
  }

  private storeLayoutPages(documentPath: string, stamp: string, layout: PdfLayout): void {
    try {
      const statement = this.db.prepare(
        'INSERT OR REPLACE INTO structure_pages(path, page, version, value) VALUES (?, ?, ?, ?)'
      );
      this.db.exec('BEGIN IMMEDIATE');
      try {
        statement.run(
          documentPath,
          0,
          stamp,
          JSON.stringify({
            version: stamp,
            author: layout.author,
            outline: layout.outline
          })
        );
        for (const page of layout.pages) {
          statement.run(documentPath, page.page, stamp, JSON.stringify({ version: stamp, page }));
        }
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    } catch {
      // 版面缓存是加速项：写失败不影响本次解析结果。
    }
  }

  /** 整篇版面（页数据接口用）：文档不存在返回 null；PDF 副本缺失时抛错由调用方转 404。 */
  async getPageLayout(documentId: string): Promise<PdfLayout | null>;
  /** 单页版面（阅读/翻译链路既有用法）：页码不存在时抛"页码超出范围"。 */
  async getPageLayout(documentId: string, page: number): Promise<LayoutPage>;
  async getPageLayout(
    documentId: string,
    page?: number
  ): Promise<PdfLayout | LayoutPage | null> {
    if (page === undefined) {
      if (!this.getDocument(documentId)) return null;
      return this.readLayout(documentId);
    }
    const layout = await this.readLayout(documentId);
    const target = layout.pages.find((item) => item.page === page);
    if (!target) throw new Error('页码超出范围');
    return target;
  }

  /**
   * 摘引定位（详细结果）：先查记录页；记录页没有时按由近到远的页序
   * 在**已有文本层/OCR 缓存**里找（最多 60 页，不含自身），
   * 绝不在这里触发新的整页识别。找不到就如实返回 method='none'，不猜位置。
   */
  async locateCitationEx(
    documentId: string,
    page: number,
    quote: string,
    region?: [number, number, number, number],
    options?: { pageOnly?: boolean }
  ): Promise<QuoteLocation> {
    const document = this.getDocument(documentId);
    if (!document) throw new Error('文档不存在');
    if (!Number.isInteger(page) || page < 1 || page > document.pages) {
      throw new Error('页码超出范围');
    }
    const layout = await this.readLayout(documentId);
    const masks = this.listPageMasks(documentId);
    // 检索命中带内容块 bbox 时：优先在该块范围内找“包含检索词的那一行”，
    // 而不是把整块当一个高亮区域（用户实测：整块高亮仍不够精准）。
    if (region && region.length === 4) {
      const merged = this.layoutWithOcrText(documentId, layout);
      const target = merged.pages.find((item) => item.page === page);
      if (target) {
        const needle = quote.replace(/\s+/g, '');
        const intersects = (
          rect: [number, number, number, number],
          box: [number, number, number, number]
        ): boolean =>
          box[0] < rect[2] && box[2] > rect[0] && box[1] < rect[3] && box[3] > rect[1];
        const regionLines = readingOrderLines(target, masks).filter((line) =>
          intersects(region, line.bbox)
        );
        // 块文本是把多行拼起来的：检索词/命中句可能跨两行。按 region 内的行拼成文本再定位，
        // 比逐行 includes 更贴近块文本，也能把跨行的那句话映射回多行框。
        const regionText = regionLines.map((line) => line.text).join('\n');
        const located = quote ? locateQuote(regionText, quote, regionLines) : [];
        let hits: Array<{ bbox: [number, number, number, number]; text: string }> =
          located.map((box) => ({ bbox: box.bbox, text: box.text }));
        if (hits.length === 0 && needle) {
          // 块文本与 OCR 行可能有错字/空格差异：按二字重合度找最接近的一行。
          const wanted = new Set<string>();
          for (let index = 0; index + 1 < needle.length; index += 1) {
            wanted.add(needle.slice(index, index + 2));
          }
          if (wanted.size >= 3) {
            let best: { line: (typeof regionLines)[number]; score: number } | null = null;
            for (const line of regionLines) {
              const text = line.text.replace(/\s+/g, '');
              let shared = 0;
              for (let index = 0; index + 1 < text.length; index += 1) {
                if (wanted.has(text.slice(index, index + 2))) shared += 1;
              }
              const score = shared / wanted.size;
              if (!best || score > best.score) best = { line, score };
            }
            if (best && best.score >= 0.5) {
              hits = [{ bbox: best.line.bbox, text: best.line.text.slice(0, 200) }];
            }
          }
        }
        if (hits.length === 0 && needle) {
          // 块 bbox/OCR 行可能对不上：退到整页找包含检索词的行，取离命中块中心最近的一行。
          const allLines = readingOrderLines(target, masks);
          const centreX = (region[0] + region[2]) / 2;
          const centreY = (region[1] + region[3]) / 2;
          const distance = (line: (typeof allLines)[number]): number => {
            const x = (line.bbox[0] + line.bbox[2]) / 2 - centreX;
            const y = (line.bbox[1] + line.bbox[3]) / 2 - centreY;
            return x * x + y * y;
          };
          const containing = allLines.filter((line) =>
            line.text.replace(/\s+/g, '').includes(needle)
          );
          const nearest = containing.sort((left, right) => distance(left) - distance(right))[0];
          if (nearest) {
            hits = [{ bbox: nearest.bbox, text: nearest.text.slice(0, 200) }];
          }
        }
        if (hits.length > 0) {
          return {
            boxes: hits,
            page,
            method: this.getPageEdit(documentId, page)?.origin === 'ocr' ? 'ocr' : 'text_layer',
            corrected: false,
            message: '已定位到命中块内的对应行。'
          };
        }
      }
    }
    const primary = this.locateCitationOnPage(documentId, layout, page, quote, masks);
    if (primary.boxes.length > 0) {
      return {
        boxes: primary.boxes,
        page,
        method: primary.method,
        corrected: false,
        message: primary.fuzzy
          ? '这条引用是概括/转述，已定位到该页最接近的段落（非逐字）。'
          : primary.method === 'ocr'
            ? '已定位到该页识别出的对应文字区域。'
            : '已定位到该页文本层的对应文字。'
      };
    }
    // pageOnly：前端用「正文这句话」逐句试定位时，只认记录页，避免每句都做一次
    // 全篇扫描（376 页会明显卡顿），也避免把这一句正确、下一句跳到别页。
    if (!options?.pageOnly) {
      for (const candidate of searchOrder(page, document.pages)) {
        const found = this.locateCitationOnPage(documentId, layout, candidate, quote, masks);
        if (found.boxes.length > 0) {
          return {
            boxes: found.boxes,
            page: candidate,
            method: found.method,
            corrected: true,
            message: `这段文字实际在第 ${candidate} 页（记录为第 ${page} 页），已按实际位置定位。`
          };
        }
      }
    }
    // 跨页逐字都没找到：只在**请求页**按相近程度框一个大致区域（不跨页猜，避免跳错页）。
    const fuzzyPage = layout.pages.find((item) => item.page === page);
    const fuzzy = fuzzyPage ? fuzzyQuoteLines(fuzzyPage, quote, masks) : [];
    if (fuzzy.length > 0) {
      return {
        boxes: fuzzy,
        page,
        method: 'text_layer',
        corrected: false,
        message: '这条引用是概括/转述，已定位到该页最接近的段落（非逐字）。'
      };
    }
    return {
      boxes: [],
      page,
      method: 'none',
      corrected: false,
      message:
        '这一页和全文都没有找到这段文字：它可能来自模型的转述、图表解读，或该页文字已被你校订改写。'
    };
  }

  /** 兼容旧调用方（zotero 迁移、既有测试）：只返回命中框。 */
  async locateCitation(
    documentId: string,
    page: number,
    quote: string
  ): Promise<LocatedQuote[]> {
    return (await this.locateCitationEx(documentId, page, quote)).boxes;
  }

  private locateCitationOnPage(
    documentId: string,
    layout: PdfLayout,
    page: number,
    quote: string,
    masks: PageMask[]
  ): { boxes: LocatedQuote[]; method: 'text_layer' | 'ocr'; fuzzy?: boolean } {
    const target = layout.pages.find((item) => item.page === page);
    if (!target) return { boxes: [], method: 'text_layer' };
    // readLayout 已把"扫描页已保存的 OCR 行框"并入该页 lines，因此这里无需再 OCR。
    const method = this.getPageEdit(documentId, page)?.origin === 'ocr' ? 'ocr' : 'text_layer';
    const native = locateQuoteOnPage(target, quote, masks);
    if (native.length > 0) {
      // 个别词语的引用：高亮它所在的整句，而不是只框一个词。
      const sentence = locateQuoteSentence(target, quote, masks);
      return { boxes: sentence ?? native, method };
    }
    // 页面文本经过段落复原后与 PDF 原始行的顺序可能不同，整段引文不一定连续：
    // 用句子级片段再定位一次，返回第一个能落到原文行的片段。
    for (const fragment of this.citationFragments(quote)) {
      const located = locateQuoteOnPage(target, fragment, masks);
      if (located.length > 0) return { boxes: located, method };
    }
    // 旧文档的布局缓存可能为空，但 chunks 里保留了每行 bbox；直接用它们定位。
    const byChunks = this.locateCitationInChunks(
      documentId,
      page,
      quote,
      target.width,
      target.height
    );
    if (byChunks.length > 0) return { boxes: byChunks, method: 'text_layer' };
    // 扫描页没有 PDF 文本层：用已保存的 OCR 行框兜底，引用/批注仍能落到具体区域。
    const ocr = locateQuoteOnPage(this.ocrLayoutPage(documentId, page), quote, masks);
    if (ocr.length > 0) return { boxes: ocr, method: 'ocr' };
    return { boxes: [], method };
  }

  /** 长引文的句子级片段（固定切分与长度门槛）。 */
  private citationFragments(quote: string): string[] {
    return quote
      .split(/[。！？；\n]/u)
      .map((part) => part.trim())
      .filter((part) => part.length >= 12)
      .slice(0, 12);
  }

  private locateCitationInChunks(
    documentId: string,
    page: number,
    quote: string,
    width: number,
    height: number
  ): LocatedQuote[] {
    const rows = this.db
      .prepare('SELECT text, bbox FROM chunks WHERE document_id = ? AND page = ? ORDER BY rowid')
      .all(documentId, page) as unknown as Array<{ text: string; bbox: string }>;
    if (rows.length === 0 || !width || !height) return [];
    const lines: LayoutLine[] = [];
    for (const row of rows) {
      try {
        const box = JSON.parse(row.bbox) as number[];
        if (box.length !== 4) continue;
        lines.push({
          text: String(row.text ?? ''),
          bbox: [
            box[0]! / width,
            box[1]! / height,
            box[2]! / width,
            box[3]! / height
          ],
          size: 0
        });
      } catch {
        // 损坏的 bbox 不影响其他行
      }
    }
    if (lines.length === 0) return [];
    const pageText = lines.map((line) => line.text).join('\n');
    const direct = locateQuote(pageText, quote, lines);
    if (direct.length > 0) return direct;
    for (const fragment of this.citationFragments(quote)) {
      const located = locateQuote(pageText, fragment, lines);
      if (located.length > 0) return located;
    }
    return [];
  }

  private ocrLayoutPage(documentId: string, page: number): LayoutPage {
    const saved = this.getPageEdit(documentId, page);
    const lines = saved?.boxes
      ? parsePageEditBoxes(saved.boxes).filter((line) => line.text.trim())
      : [];
    return { page, width: 1, height: 1, lines };
  }

  async getStructure(
    documentId: string
  ): Promise<ReturnType<typeof documentStructure>> {
    const info = this.structureStamp(documentId);
    if (info) {
      const cached = this.readStructureCache(documentId, info.stamp);
      if (cached && Array.isArray(cached.sections)) {
        return cached.sections as ReturnType<typeof documentStructure>;
      }
    }
    // 结构源合一：章节规划/书摘/`/structure` 都从内容块识别的 sections 派生，
    // 不再单独跑 structure.documentStructure；只有内容块没有任何章节时（例如空 PDF）
    // 才回退到旧的标题规则，保证兼容。
    let sections: ReturnType<typeof documentStructure> = [];
    try {
      const blocks = await this.getDocumentBlocks(documentId);
      const kept = blocks.sections
        .map((section, index) => ({ section, index }))
        .filter((item) => item.section.title.trim().length > 0);
      const remap = new Map(kept.map((item, index) => [item.index, index]));
      sections = kept.map(({ section }) => ({
        title: section.title,
        page: section.pageStart,
        endPage: section.pageEnd,
        level: section.level,
        origin: section.origin === 'outline' ? 'outline' : 'heading',
        parent: section.parent === null ? null : remap.get(section.parent) ?? null
      }));
    } catch {
      sections = [];
    }
    if (sections.length === 0) {
      // 扫描版没有文本层：必须用 OCR 合并后的 layout，否则章节/内容块全为空。
      const layout = this.layoutWithOcrText(documentId, await this.readLayout(documentId));
      sections = documentStructure(layout, this.listPageMasks(documentId));
    }
    this.writeStructureCache(documentId, info, { sections });
    return sections;
  }

  /**
   * 识别整篇文献的内容块与章节（版面粒度：段落/标题/列表/题注/公式/脚注/参考文献）。
   *
   * 与 `getStructure`（只到"标题在哪一页"）不同：这里给出每块的文字、bbox、所属章节，
   * 用于引用锚定、章节级问答索引与界面结构视图。结果**不是**新的原文证据：
   * 块文字就是版面上的同一段文字。
   */
  async getDocumentBlocks(documentId: string): Promise<DocumentBlocks> {
    const document = this.getDocument(documentId);
    if (!document) throw new Error('文档不存在');
    const info = this.structureStamp(documentId);
    const cached = this.blocksCache.get(documentId);
    if (cached && info && cached.stamp === info.stamp) return cached.blocks;
    // 内存缓存之外再读磁盘结构缓存：扫描书重建内容块要几十秒，重启后不该重复付出。
    if (info) {
      const disk = this.readStructureCache(documentId, info.stamp);
      const diskBlocks = disk?.blocks as DocumentBlocks | undefined;
      if (
        diskBlocks &&
        Array.isArray(diskBlocks.sections) &&
        Array.isArray(diskBlocks.blocks)
      ) {
        if (this.blocksCache.size >= 8) {
          const oldest = this.blocksCache.keys().next().value;
          if (oldest !== undefined) this.blocksCache.delete(oldest);
        }
        this.blocksCache.set(documentId, { stamp: info.stamp, blocks: diskBlocks });
        return diskBlocks;
      }
    }
    // 扫描版的 OCR 文本在 page_edits 里，必须合并后再识别；否则内容块为 0。
    const layout = this.layoutWithOcrText(documentId, await this.readLayout(documentId));
    const tocPages = detectTocPages(layout, this.listPageMasks(documentId), document.pages);
    const blocks = recognizeBlocks(layout, this.listPageMasks(documentId), {
      documentId,
      title: document.name,
      tocPages,
      revision: info?.stamp ?? ''
    });
    if (info) {
      if (this.blocksCache.size >= 8) {
        const oldest = this.blocksCache.keys().next().value;
        if (oldest !== undefined) this.blocksCache.delete(oldest);
      }
      this.blocksCache.set(documentId, { stamp: info.stamp, blocks });
      // 持久化：下次启动/重启后首次准备阅读范围不再重算 OCR 行与内容块。
      this.writeStructureCache(documentId, info, { blocks });
    }
    return blocks;
  }

  /**
   * 阅读页选区/复制要排除的区域：页眉页脚、页边页码（识别时已判出的噪声框）+ 脚注块。
   *
   * 不另跑一套启发式：`getDocumentBlocks` 怎么判，选区就怎么滤，缓存与版本也共用
   * （`revision` / `parserVersion` 对不上说明原文或识别变过，调用方要重新取）。
   * 脚注单独标成 `footnote`：跨正文的引用不带走脚注，但用户单独选一段脚注时要能拿到原文，
   * 这个区分只能由调用方按 `kind` 做。
   */
  async getDocumentExclusionZones(documentId: string): Promise<DocumentExclusionZones> {
    const blocks = await this.getDocumentBlocks(documentId);
    const zones: DocumentExclusionZone[] = [...(blocks.noise ?? [])];
    for (const block of blocks.blocks) {
      if (block.kind !== 'footnote') continue;
      zones.push({ page: block.page, bbox: block.bbox, kind: 'footnote' });
    }
    zones.sort(
      (left, right) =>
        left.page - right.page ||
        left.bbox[1] - right.bbox[1] ||
        left.bbox[0] - right.bbox[0]
    );
    return {
      documentId,
      revision: blocks.revision,
      parserVersion: 'zones/1',
      zones
    };
  }

  // ---------------------------------------------------------------------
  // 翻译域（schema 38）：锚点、当前译文、不可变修订、页级进度
  // ---------------------------------------------------------------------

  /**
   * 保存/复用原文锚点。
   *
   * 锚点按「页码 + 归一化原文 hash + 同页重复序号」去重，只增不删；重译或重新识别
   * 都不改变已有锚点 id，因此旧批注/笔记里的 anchor_id 不会断链。
   */
  saveTranslationAnchors(
    documentId: string,
    targetLanguage: string,
    seeds: Parameters<typeof translationDomain.saveTranslationAnchors>[3]
  ): TranslationAnchorRecord[] {
    return this.withTransaction(() =>
      translationDomain.saveTranslationAnchors(
        this.db,
        documentId,
        targetLanguage,
        seeds,
        new Date().toISOString()
      )
    );
  }

  listTranslationAnchors(documentId: string): TranslationAnchorRecord[] {
    return translationDomain.listTranslationAnchors(this.db, documentId);
  }

  getTranslationAnchor(documentId: string, anchorId: string): TranslationAnchorRecord | null {
    return translationDomain.getTranslationAnchor(this.db, documentId, anchorId);
  }

  listTranslationSegments(documentId: string, page?: number): TranslationSegmentRecord[] {
    return translationDomain.listTranslationSegments(this.db, documentId, page);
  }

  getTranslationSegment(documentId: string, segmentId: string): TranslationSegmentRecord | null {
    return translationDomain.getTranslationSegment(this.db, documentId, segmentId);
  }

  getTranslationSegmentByAnchor(
    documentId: string,
    anchorId: string
  ): TranslationSegmentRecord | null {
    return translationDomain.getTranslationSegmentByAnchor(this.db, documentId, anchorId);
  }

  /** 写入当前译文并追加修订；段 id 在同一 (document,page,segment) 上稳定复用。 */
  saveTranslationSegment(
    input: Parameters<typeof translationDomain.saveTranslationSegment>[1]
  ): ReturnType<typeof translationDomain.saveTranslationSegment> {
    return this.withTransaction(() =>
      translationDomain.saveTranslationSegment(this.db, input, new Date().toISOString())
    );
  }

  /** 人工改译：追加 user 修订，不删除任何旧修订。 */
  editTranslationSegment(
    documentId: string,
    segmentId: string,
    text: string
  ): TranslationSegmentRecord {
    return this.withTransaction(() =>
      translationDomain.editTranslationSegment(
        this.db,
        documentId,
        segmentId,
        text,
        new Date().toISOString()
      )
    );
  }

  /** 恢复为最近一次机器译文（作为新的 user 修订写回；旧修订保留）。 */
  restoreTranslationSegment(
    documentId: string,
    segmentId: string
  ): TranslationSegmentRecord {
    return this.withTransaction(() =>
      translationDomain.restoreTranslationSegment(
        this.db,
        documentId,
        segmentId,
        new Date().toISOString()
      )
    );
  }

  getTranslationRevision(revisionId: string): ReturnType<typeof translationDomain.getTranslationRevision> {
    return translationDomain.getTranslationRevision(this.db, revisionId);
  }

  saveTranslationPageRecord(record: TranslationPageRecord, targetLanguage: string): void {
    translationDomain.saveTranslationPageRecord(this.db, record, targetLanguage);
  }

  listTranslationPageRecords(documentId: string): TranslationPageRecord[] {
    return translationDomain.listTranslationPageRecords(this.db, documentId);
  }

  getTranslationCounts(documentId: string): {
    anchors: number;
    segments: number;
    translated: number;
  } {
    return translationDomain.translationCounts(this.db, documentId);
  }

  /**
   * 保存翻译任务快照（schema 40）。`configFingerprint` 只记录本次运行用的模型配置摘要，
   * 用于诊断续跑时是否换了模型；任务本身不因配置变化被清掉。
   */
  saveTranslationJob(record: TranslationJobRecord, configFingerprint = ''): void {
    translationDomain.saveTranslationJob(
      this.db,
      record,
      configFingerprint,
      new Date().toISOString()
    );
  }

  /**
   * 读取文献最近一次翻译任务快照；从未开始过返回 null。
   *
   * 跨重启可见：服务启动时把残留的 running 改判 interrupted（由 migrate 完成），
   * 界面据此提供「继续翻译（补缺失段）」入口。
   */
  getTranslationJobRecord(documentId: string): TranslationJobRecord | null {
    return translationDomain.getTranslationJob(this.db, documentId);
  }

  /**
   * 统一结构索引：版面章节（与结构与内容块同源）+ 生成的目录，按“目录页码↔物理页”偏移对齐。
   *
   * 目录和结构视图、章节选择、阅读范围应该读同一份索引；这里先给出统一数据，
   * 后续 UI 的目录/结构联动与检索都消费它。结果按需计算，不落库。
   */
  async getStructureIndex(documentId: string): Promise<DocumentStructureIndex> {
    const document = this.getDocument(documentId);
    if (!document) throw new Error('文档不存在');
    const blocks = await this.getDocumentBlocks(documentId);
    let navigation: Array<{ page: number; label: string; kind?: string }> = [];
    try {
      navigation =
        typeof this.planningNavigation === 'function'
          ? this.planningNavigation(documentId).map((node) => ({
              page: node.page,
              label: node.label,
              kind: node.kind
            }))
          : [];
    } catch {
      navigation = [];
    }
    const offsetHint =
      navigation.length > 0
        ? this.navigationOffsetHint(documentId, document.pages, navigation)
        : null;
    // 页眉 running head：整页 OCR/文本层之后再做，作为“页 → 章”的第二证据。
    let runningHeads: ReadonlyMap<number, string> | undefined;
    try {
      const layout = await this.readLayout(documentId);
      runningHeads = runningHeadByPage(layout, this.listPageMasks(documentId));
    } catch {
      runningHeads = undefined;
    }
    const index = buildStructureIndex({
      documentId,
      totalPages: document.pages,
      blocks,
      navigation,
      offsetHint,
      runningHeads
    });
    // 当前文档自检：标题必须在起始页找到；找不到的边界只展示、不裁阅读范围。
    const validated = validateStructureIndex(
      index,
      (page) => this.getPageText(documentId, page),
      document.pages
    );
    // 用户对当前节边界的局部修正（settings overlay；不改自动识别结果）。
    const pins = parseStructurePins(
      this.getSettings()[structurePinsKey(documentId)]
    );
    return applyStructurePins(validated, pins);
  }

  /**
   * 目录页码偏移：版面章节识别不出来时，用页面文本核对目录标题实际落在哪一页。
   *
   * 只抽查前 6 条、每条在当前页 ±60 范围内找；两条以上给出同一偏移才采信，避免猜错。
   * 这是“目录↔结构”对齐的最后一道兜底：书里标题是扫描图/版面识别失败时仍能对上物理页。
   */
  private navigationOffsetHint(
    documentId: string,
    totalPages: number,
    navigation: Array<{ page: number; label: string }>
  ): number | null {
    const normalize = (value: string): string =>
      value.replace(/\s+/g, '').replace(/[、.．，,：:；;（）()【】\[\]]/g, '');
    const votes = new Map<number, number>();
    for (const node of navigation.slice(0, 6)) {
      const needle = normalize(node.label).slice(0, 12);
      if (needle.length < 4) continue;
      const from = Math.max(1, node.page - 60);
      const to = Math.min(totalPages, node.page + 60);
      for (let page = from; page <= to; page += 1) {
        if (page === node.page) continue;
        if (!normalize(this.getPageText(documentId, page)).includes(needle)) continue;
        const offset = page - node.page;
        const next = (votes.get(offset) ?? 0) + 1;
        votes.set(offset, next);
        if (next >= 2) return offset;
        break;
      }
    }
    let best: { offset: number; count: number } | null = null;
    for (const [offset, count] of votes) {
      if (!best || count > best.count) best = { offset, count };
    }
    return best?.offset ?? null;
  }

  /**
   * 只读已就绪的内容块缓存（不做 PDF 解析）。
   *
   * 检索结果/来源列表需要"命中在哪一节"时用它：没识别过就返回 null，调用方缺省处理，
   * 不为了展示元数据去解析整篇 PDF、拖慢搜索。需要识别时用 `getDocumentBlocks`。
   */
  peekDocumentBlocks(documentId: string): DocumentBlocks | null {
    const info = this.structureStamp(documentId);
    const cached = this.blocksCache.get(documentId);
    if (!cached || !info || cached.stamp !== info.stamp) return null;
    return cached.blocks;
  }

  /**
   * 参考文献识别（文末列表 + 页面底部脚注式引用）与页面内引用标记。
   *
   * 结果是结构化识别，不是新的原文证据：条目文字就是版面上的同一段文字；
   * 作者/年份/标题等字段是尽力解析（解析不出就留空）。用户编辑（修改/删除/新增）
   * 以覆盖层方式套用，识别版本变化后旧编辑会失效并在 `stats.staleEdits` 里如实计数。
   */
  async getDocumentReferences(documentId: string): Promise<DocumentReferences> {
    const document = this.getDocument(documentId);
    if (!document) throw new Error('文档不存在');
    const blocks = await this.getDocumentBlocks(documentId);
    const version = this.structureStamp(documentId)?.stamp ?? '';
    const recognized = recognizeReferences(documentId, blocks, version);
    const edits = this.listReferenceEdits(documentId);
    return applyReferenceEdits(recognized, edits, version);
  }

  /** 读取某文献的用户参考文献编辑记录（持久化在 reference_edits）。 */
  listReferenceEdits(documentId: string): ReferenceEditRecord[] {
    const rows = this.db
      .prepare('SELECT entry_id, kind, value FROM reference_edits WHERE document_id = ? ORDER BY entry_id')
      .all(documentId) as unknown as Array<{ entry_id: string; kind: string; value: string }>;
    const result: ReferenceEditRecord[] = [];
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.value) as {
          stamp?: string;
          patch?: ReferenceEntryInput;
          entry?: ReferenceEntryInput;
        };
        const kind = row.kind === 'add' || row.kind === 'delete' ? row.kind : 'override';
        result.push({
          entryId: row.entry_id,
          kind,
          stamp: String(parsed.stamp ?? ''),
          ...(parsed.patch ? { patch: parsed.patch } : {}),
          ...(parsed.entry ? { entry: parsed.entry } : {})
        });
      } catch {
        // 损坏的编辑记录跳过，不影响识别结果。
      }
    }
    return result;
  }

  private upsertReferenceEdit(
    documentId: string,
    entryId: string,
    kind: 'override' | 'add' | 'delete',
    value: { stamp: string; patch?: ReferenceEntryInput; entry?: ReferenceEntryInput }
  ): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO reference_edits(document_id, entry_id, kind, value, updated)
         VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`
      )
      .run(documentId, entryId, kind, JSON.stringify(value));
  }

  private referenceEditStamp(documentId: string): string {
    return this.structureStamp(documentId)?.stamp ?? '';
  }

  /** 修改一条识别条目（或手动条目）的字段；返回套用编辑后的完整参考文献结果。 */
  async updateReferenceEntry(
    documentId: string,
    entryId: string,
    patch: ReferenceEntryInput
  ): Promise<DocumentReferences> {
    if (!this.getDocument(documentId)) throw new Error('文档不存在');
    const current = await this.getDocumentReferences(documentId);
    if (!current.entries.some((entry) => entry.id === entryId)) {
      throw new Error('参考文献条目不存在（可能已因重新识别失效）');
    }
    const clean = sanitizeReferenceInput(patch);
    const stamp = this.referenceEditStamp(documentId);
    if (entryId.startsWith('u')) {
      // 手动条目：把修改合并进 add 记录里的 entry。
      const existing = this.listReferenceEdits(documentId).find(
        (edit) => edit.entryId === entryId && edit.kind === 'add'
      );
      const merged: ReferenceEntryInput = { ...(existing?.entry ?? {}), ...clean };
      this.upsertReferenceEdit(documentId, entryId, 'add', { stamp, entry: merged });
    } else {
      const existing = this.listReferenceEdits(documentId).find(
        (edit) => edit.entryId === entryId && edit.kind === 'override'
      );
      const merged: ReferenceEntryInput = { ...(existing?.patch ?? {}), ...clean };
      this.upsertReferenceEdit(documentId, entryId, 'override', { stamp, patch: merged });
    }
    return this.getDocumentReferences(documentId);
  }

  /** 删除一条条目：识别条目隐藏（可重置恢复），手动条目直接移除。 */
  async deleteReferenceEntry(documentId: string, entryId: string): Promise<DocumentReferences> {
    if (!this.getDocument(documentId)) throw new Error('文档不存在');
    if (entryId.startsWith('u')) {
      this.db
        .prepare('DELETE FROM reference_edits WHERE document_id = ? AND entry_id = ?')
        .run(documentId, entryId);
    } else {
      this.upsertReferenceEdit(documentId, entryId, 'delete', {
        stamp: this.referenceEditStamp(documentId)
      });
    }
    return this.getDocumentReferences(documentId);
  }

  /** 手动新增一条参考文献条目（id 以 u 开头），返回套用后的完整结果。 */
  async addReferenceEntry(
    documentId: string,
    input: ReferenceEntryInput
  ): Promise<DocumentReferences> {
    if (!this.getDocument(documentId)) throw new Error('文档不存在');
    const clean = sanitizeReferenceInput(input);
    if (!clean.raw && !clean.title) throw new Error('新增条目需要条目文字或标题');
    const entryId = `u${randomUUID()}`;
    this.upsertReferenceEdit(documentId, entryId, 'add', {
      stamp: this.referenceEditStamp(documentId),
      entry: clean
    });
    return this.getDocumentReferences(documentId);
  }

  /** 清空该文献的全部参考文献编辑，恢复自动识别结果。 */
  async resetReferenceEdits(documentId: string): Promise<DocumentReferences> {
    if (!this.getDocument(documentId)) throw new Error('文档不存在');
    this.db.prepare('DELETE FROM reference_edits WHERE document_id = ?').run(documentId);
    return this.getDocumentReferences(documentId);
  }

  /**
   * 内容块/参考文献识别算法版本。
   *
   * 识别规则变化（例如修复参考文献标题匹配）时必须 +1：否则旧的结构缓存仍会命中，
   * 用户升级后看到的还是旧结果（参考文献仍为 0）。
   */
  private static readonly STRUCTURE_RECOGNITION_VERSION = 5;

  /**
   * 版面抽取版本（与识别算法版本分开）。
   *
   * `structure_pages` 持久化的是「PDF 文字项 → 行」的结果：抽取参数变化（例如补齐 CMap
   * 后中文行不再被拆成标点碎片）时必须让旧版面缓存失效，否则结构/参考文献会一直命中
   * 旧结果；但不需要连带改内容块算法版本。命中失败会按新参数重解析并覆盖。
   */
  private static readonly LAYOUT_EXTRACTION_VERSION = 2;

  /** 结构缓存版本：识别算法版本 + 文献路径 + 文件大小/mtime + 页遮罩版本；任一变化后自然失效。 */
  private structureStamp(documentId: string): { path: string; stamp: string } | null {
    const documentPath = this.getDocumentPath(documentId);
    if (!documentPath) return null;
    try {
      const stats = statSync(documentPath);
      // OCR/页校订会改 page_edits，但 PDF 文件不变：必须把编辑修订纳入缓存版本，
      // 否则扫描版会一直命中“0 个内容块”的旧缓存。
      const edits = this.db
        .prepare(
          'SELECT COUNT(*) AS count, COALESCE(SUM(LENGTH(text)), 0) AS length FROM page_edits WHERE document_id = ?'
        )
        .get(documentId) as { count?: number; length?: number } | undefined;
      return {
        path: documentPath,
        stamp: `${Store.STRUCTURE_RECOGNITION_VERSION}:${stats.size}:${Math.trunc(stats.mtimeMs)}:${this.pageMaskRevision(documentId)}:${Number(
          edits?.count ?? 0
        )}:${Number(edits?.length ?? 0)}`
      };
    } catch {
      return null;
    }
  }

  private readStructureCache(
    documentId: string,
    stamp: string
  ): {
    sections?: unknown[];
    visual_nodes?: unknown[];
    semantic_nodes?: unknown[];
    blocks?: unknown;
  } | null {
    try {
      const row = this.db
        .prepare('SELECT version, value FROM structures WHERE document = ?')
        .get(documentId) as { version?: string; value?: string } | undefined;
      if (!row || row.version !== stamp || !row.value) return null;
      return JSON.parse(row.value) as {
        sections?: unknown[];
        visual_nodes?: unknown[];
        semantic_nodes?: unknown[];
        blocks?: unknown;
      };
    } catch {
      return null;
    }
  }

  private writeStructureCache(
    documentId: string,
    info: { path: string; stamp: string } | null,
    patch: {
      sections?: unknown[];
      visual_nodes?: unknown[];
      semantic_nodes?: unknown[];
      blocks?: unknown;
    }
  ): void {
    if (!info) return;
    try {
      const existing = this.readStructureCache(documentId, info.stamp) ?? {};
      const value = {
        ...existing,
        ...patch,
        generated_at: new Date().toISOString()
      };
      this.db
        .prepare('INSERT OR REPLACE INTO structures(document, path, version, value) VALUES (?, ?, ?, ?)')
        .run(documentId, info.path, info.stamp, JSON.stringify(value));
    } catch {
      // 结构缓存是加速项：写失败不影响读取。
    }
  }

  /**
   * 读取一页文本（精读热路径：单页已索引查询 + 行重排，不缓存、不额外扫描）。
   * 实现与 page_edits / page_masks 合并语义见 store/documents.ts 的 getPageText。
   */
  getPageText(documentId: string, page: number): string {
    return documentDomain.getPageText(this.db, this.documentDomainDeps, documentId, page);
  }

  /**
   * Phase 5.2：页面文本行（与阅读器 page data 同一套遮罩过滤），供 Agent 工具补 lineStart/lineEnd。
   * 必须与 /documents/:id/pages/:page 的 lines 顺序一致，点击跳行才不偏。
   */
  async getPageLines(documentId: string, page: number): Promise<string[]> {
    try {
      const layout = await this.getPageLayout(documentId, page);
      return visibleLines(layout, this.listPageMasks(documentId)).map((line) => line.text);
    } catch {
      return [];
    }
  }

  /** 读取某页的 page_edits（校订/OCR 结果，含 sha256 版本校验）；语义见 store/documents.ts。 */
  getPageEdit(
    documentId: string,
    page: number
  ): { text: string; origin: string; boxes: string; version: string } | null {
    return documentDomain.getPageEdit(this.db, this.documentDomainDeps, documentId, page);
  }

  /**
   * 保存用户校订的页文本（page_edits）并同步该页检索索引。
   * 事务/顺序与 db.isOpen 检查见 store/documents.ts 的 savePageTextEdit。
   */
  async savePageTextEdit(
    documentId: string,
    page: number,
    text: string
  ): Promise<{ text: string; origin: string; boxes: string }> {
    return documentDomain.savePageTextEdit(
      this.db,
      this.documentDomainDeps,
      documentId,
      page,
      text
    );
  }

  /** 用页文本重建该页 chunks（含 FTS 行号），按删除+重写的口径。 */
  private rebuildPageChunks(
    documentId: string,
    page: number,
    text: string,
    boxesJson: string,
    layoutPage?: LayoutPage
  ): void {
    const chunks = this.pageEditChunks(text, boxesJson, layoutPage);
    const old = this.db
      .prepare('SELECT rowid AS rowid FROM chunks WHERE document_id = ? AND page = ?')
      .all(documentId, page) as unknown as Array<{ rowid: number }>;
    const deleteFts = this.db.prepare('DELETE FROM chunks_fts WHERE rowid = ?');
    const deleteChunk = this.db.prepare(
      'DELETE FROM chunks WHERE document_id = ? AND page = ? AND rowid = ?'
    );
    const insertChunk = this.db.prepare(
      `INSERT INTO chunks(id, document_id, page, text, bbox, bbox_space)
       VALUES (?, ?, ?, ?, ?, 'visual')`
    );
    const insertFts = this.db.prepare('INSERT INTO chunks_fts(rowid, text) VALUES (?, ?)');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const row of old) {
        deleteFts.run(row.rowid);
        deleteChunk.run(documentId, page, row.rowid);
      }
      for (const chunk of chunks) {
        const chunkId = `${documentId}:${page}:${randomUUID()}`;
        const result = insertChunk.run(chunkId, documentId, page, chunk.text, chunk.bbox);
        insertFts.run(Number(result.lastInsertRowid), chunk.text);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  /**
   * 校订文本 → chunk 列表。
   * 有 OCR 行框时按行切块（1000 步长 / 1200 窗口）并写回页面点坐标；
   * 没有行框时按 1600 字平铺、bbox='null'（遮罩重建不会删掉它）。
   */
  private pageEditChunks(
    text: string,
    boxesJson: string,
    layoutPage?: LayoutPage
  ): Array<{ text: string; bbox: string }> {
    // 补充定位行框的行文本和正文不是同一套（本机 Tesseract 按页图补的），
    // 按行号硬套会把 chunk 的 bbox 指到别的行，这里宁可不写 bbox。
    const boxesInfo = parsePageEditBoxesInfo(boxesJson);
    const boxes = boxesInfo.supplementary ? [] : boxesInfo.lines;
    if (boxes.length > 0) {
      const chunks: Array<{ text: string; bbox: string }> = [];
      const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
      for (let index = 0; index < lines.length; index += 1) {
        const line = (lines[index] ?? '').trim();
        if (!line) continue;
        const box = boxes[index]?.bbox;
        const bbox = box && layoutPage
          ? JSON.stringify([
              box[0] * layoutPage.width,
              box[1] * layoutPage.height,
              box[2] * layoutPage.width,
              box[3] * layoutPage.height
            ])
          : 'null';
        for (let start = 0; start < line.length; start += 1000) {
          chunks.push({ text: line.slice(start, start + 1200), bbox });
        }
      }
      if (chunks.length > 0) return chunks;
    }
    const flat: Array<{ text: string; bbox: string }> = [];
    for (let start = 0; start < text.length; start += 1600) {
      const piece = text.slice(start, start + 1600);
      if (piece) flat.push({ text: piece, bbox: 'null' });
    }
    return flat;
  }

  /** 缓存整页 OCR 结果（page_edits，origin='ocr'）；语义见 store/documents.ts。 */
  cacheOcrPage(
    documentId: string,
    page: number,
    text: string,
    boxes: unknown[]
  ): void {
    documentDomain.cacheOcrPage(this.db, this.documentDomainDeps, documentId, page, text, boxes);
  }

  /**
   * 保存补充定位行框（只写 boxes，不动正文/来源/版本）。
   * 用于外部解析只回整页文字、没有行坐标的页：本机 Tesseract 补出行框后，
   * 检索命中才能精确到行。语义见 store/documents.ts 的 savePageLineBoxes。
   */
  savePageLineBoxes(
    documentId: string,
    page: number,
    lines: LayoutLine[]
  ): boolean {
    return savePageLineBoxesDomain(this.db, this.documentDomainDeps, documentId, page, lines);
  }

  /**
   * 用命中上下文在该页已保存的行框里定位，返回页面归一化坐标。
   *
   * 只读：不触发 OCR、不解析 PDF；没有行框时返回空数组，由调用方决定是否补行框。
   * 逻辑见 search-locate.ts（正文与行框可能来自两套识别，按上下文对齐）。
   */
  locatePageLineBoxes(
    documentId: string,
    page: number,
    context: string,
    query: string,
    contextOffset: number
  ): { boxes: number[][]; hasLineBoxes: boolean } {
    const edit = this.getPageEdit(documentId, page);
    const lines = edit ? parsePageEditBoxes(edit.boxes) : [];
    if (lines.length === 0) return { boxes: [], hasLineBoxes: false };
    const located = locateLineBoxForMatch(lines, context, query, contextOffset);
    return {
      boxes: located ? [[...located.bbox]] : [],
      hasLineBoxes: true
    };
  }

  /**
   * 批量读取「已 OCR 页数」（工作台/阅读页的覆盖标识用）。
   * 只统计与当前文件版本一致的 `ocr_pages` 行；语义见 store/documents.ts 的 ocrPageCounts。
   */
  ocrPageCounts(
    documentIds: string[]
  ): Map<string, { totalPages: number; ocrPages: number; blankPages: number }> {
    return documentDomain.ocrPageCounts(this.db, documentIds);
  }

  /**
   * 新增一条"区域识别"得到的 visual chunk（bbox 为归一化页面坐标或 null）。
   *
   * 与整页 OCR 缓存不同：区域识别只把这一块文字并入检索索引，**不写 page_edits**、
   * 不覆盖整页文本。同文档同页同 text 已存在时返回 false（避免重复框选反复插入）。
   */
  addVisualChunk(
    documentId: string,
    page: number,
    text: string,
    bbox: [number, number, number, number] | null
  ): boolean {
    const document = this.getDocument(documentId);
    if (!document) throw new Error('文档不存在');
    const value = String(text ?? '');
    if (!value.trim()) return false;
    const target = Math.max(1, Math.trunc(page));
    const existing = this.db
      .prepare('SELECT id FROM chunks WHERE document_id = ? AND page = ? AND text = ?')
      .get(documentId, target, value) as { id: string } | undefined;
    if (existing) return false;
    const chunkId = `${documentId}:${target}:${randomUUID()}`;
    const storedBbox = bbox ? JSON.stringify(bbox) : 'null';
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = this.db
        .prepare(
          `INSERT INTO chunks(id, document_id, page, text, bbox, bbox_space)
           VALUES (?, ?, ?, ?, ?, 'visual')`
        )
        .run(chunkId, documentId, target, value, storedBbox);
      this.db
        .prepare('INSERT INTO chunks_fts(rowid, text) VALUES (?, ?)')
        .run(Number(result.lastInsertRowid), value);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return true;
  }

  listDerivedChunks(documentIds: string[]): Array<{
    id: string;
    documentId: string;
    page: number;
    text: string;
    derived: boolean;
    translation: boolean;
    /** 译文段号（translation_segments.segment）；结构派生行没有。 */
    segment?: number;
    /** 译文是否人工改稿；结构派生行没有。 */
    edited?: boolean;
    /** 译文行 id；结构派生行没有。 */
    translation_id?: string;
    /** 译文引擎；结构派生行没有。 */
    engine?: string;
    sourceText?: string;
  }> {
    if (documentIds.length === 0) return [];
    const marks = documentIds.map(() => '?').join(',');
    const result: Array<{
      id: string;
      documentId: string;
      page: number;
      text: string;
      derived: boolean;
      translation: boolean;
      segment?: number;
      edited?: boolean;
      translation_id?: string;
      engine?: string;
      sourceText?: string;
    }> = [];

    // structures.version 必须与当前 structureStamp（size:mtime:maskRevision）一致；
    // 不一致的派生节点跳过、不删除，等下一次 getStructure/getVisualNodes 重算覆盖。
    const currentStamps = new Map<string, string>();
    const currentStamp = (documentId: string): string => {
      if (!currentStamps.has(documentId)) {
        currentStamps.set(documentId, this.structureStamp(documentId)?.stamp ?? '');
      }
      return currentStamps.get(documentId) ?? '';
    };
    const structureRows = this.db
      .prepare(
        `SELECT document, version, value FROM structures WHERE document IN (${marks})`
      )
      .all(...documentIds) as unknown as Array<{
      document: string;
      version: string;
      value: string;
    }>;
    for (const row of structureRows) {
      const version = String(row.version ?? '');
      const expected = currentStamp(row.document);
      if (!expected || version !== expected) continue;
      try {
        const value = JSON.parse(row.value) as {
          sections?: Array<{ title?: string; page?: number; derived?: boolean }>;
          visual_nodes?: Array<{ caption?: string; page?: number; kind?: string }>;
          semantic_nodes?: Array<{ description?: string; page?: number; derived?: boolean }>;
        };
        const nodes = [
          ...(value.sections ?? []).map((node) => ({ text: node.title, page: node.page, derived: false })),
          ...(value.visual_nodes ?? []).map((node) => ({
            text: node.caption,
            page: node.page,
            derived: false
          })),
          ...(value.semantic_nodes ?? []).map((node) => ({
            text: node.description,
            page: node.page,
            derived: true
          }))
        ];
        nodes.forEach((node, index) => {
          const text = String(node.text ?? '').trim();
          const page = Number(node.page);
          if (!text || !Number.isFinite(page) || page < 1) return;
          result.push({
            id: `structure:${row.document}:${index}`,
            documentId: row.document,
            page,
            text: text.slice(0, 8000),
            derived: Boolean(node.derived),
            translation: false
          });
        });
      } catch {
        // 损坏的结构缓存不参与检索
      }
    }

    const translationRows = this.db
      .prepare(
        `SELECT id, document_id, page, segment, text, source, edited, engine
         FROM translation_segments
         WHERE document_id IN (${marks}) AND text <> '' ORDER BY document_id, page, segment`
      )
      .all(...documentIds) as unknown as Array<{
      id: string;
      document_id: string;
      page: number;
      segment: number;
      text: string;
      source: string;
      edited: number;
      engine: string;
    }>;
    for (const row of translationRows) {
      const text = String(row.text ?? '').trim();
      if (!text || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) continue;
      // 文本质量可疑（替换字符/私用区/控制字符占比 >2%）的译文不作为派生检索来源。
      if (textQuality(text).suspect) continue;
      result.push({
        id: `T:${row.id}`,
        documentId: row.document_id,
        page: row.page,
        text,
        derived: true,
        translation: true,
        segment: Number(row.segment ?? 0),
        edited: Number(row.edited ?? 0) === 1,
        translation_id: String(row.id),
        engine: String(row.engine ?? ''),
        sourceText: row.source ?? ''
      });
    }
    return result;
  }

  /** 检索索引版本号（chunks/派生结构/译文/改名变化时由触发器递增）；语义见 store/documents.ts。 */
  getRetrievalRevision(): number {
    return documentDomain.getRetrievalRevision(this.db);
  }

  /** 单篇文献的检索版本号；语义见 store/documents.ts。 */
  getDocumentRetrievalRevision(documentId: string): number {
    return documentDomain.getDocumentRetrievalRevision(this.db, documentId);
  }

  /** 批量读取多篇文献的检索版本（scope 检索缓存键）；语义见 store/documents.ts。 */
  getDocumentRetrievalRevisions(documentIds: readonly string[]): Record<string, number> {
    return documentDomain.getDocumentRetrievalRevisions(this.db, documentIds);
  }

  listChunks(documentId?: string): Array<{
    id: string;
    documentId: string;
    page: number;
    text: string;
  }> {
    const rows = documentId
      ? (this.db
          .prepare('SELECT id, document_id, page, text FROM chunks WHERE document_id = ? ORDER BY page, rowid')
          .all(documentId) as unknown as Array<{
          id: string;
          document_id: string;
          page: number;
          text: string;
        }>)
      : (this.db
          .prepare('SELECT id, document_id, page, text FROM chunks ORDER BY document_id, page, rowid')
          .all() as unknown as Array<{
          id: string;
          document_id: string;
          page: number;
          text: string;
        }>);
    return rows.map((row) => ({
      id: row.id,
      documentId: row.document_id,
      page: row.page,
      text: row.text
    }));
  }

  countChunks(): number {
    return Number(
      (this.db.prepare('SELECT COUNT(*) AS count FROM chunks').get() as { count: number }).count
    );
  }

  /**
   * 从旧版 data 目录迁移文档/批注/笔记/消息/设置/向量缓存，并复制笔记图片/附件
   * （旧目录的 `note-assets/`）。源库只读。
   *
   * 源目录允许直接传入 reader.sqlite3 文件。PDF 按以下顺序查找：Zotero 外部路径、
   * `documents.path`（相对源目录，兼容新版本资料目录）、`papers/<sha256>.pdf`、
   * `papers/<文档 ID>.pdf`、源目录下的 `<文档 ID>.pdf`（旧 Python 版布局）。
   */
  migrateLegacy(legacyDir: string): LegacyMigrationReport {
    const inputPath = path.resolve(legacyDir);
    const legacyDbPath = inputPath.endsWith('reader.sqlite3')
      ? inputPath
      : path.join(inputPath, 'reader.sqlite3');
    if (!existsSync(legacyDbPath)) throw new Error(`旧版数据库不存在：${legacyDbPath}`);
    const sourceDir = path.dirname(legacyDbPath);
    if (path.resolve(sourceDir) === path.resolve(this.dataDir)) {
      throw new Error('源目录就是当前资料目录：请用「资料位置」迁移，而不是「从旧版迁移数据」');
    }

    const legacy = new DatabaseSync(legacyDbPath);
    const report: LegacyMigrationReport = {
      documents: 0,
      chunks: 0,
      annotations: 0,
      notes: 0,
      settings: 0,
      pageEdits: 0,
      navigation: 0,
      pageMasks: 0,
      structures: 0,
      skippedDocuments: 0,
      noteAssets: 0,
      noteAssetsMissing: 0,
      warnings: []
    };

    // 迁移前备份新库（旧库只读，不需要改）。出现问题时可直接用该文件恢复。
    try {
      const backupDir = path.join(this.dataDir, 'backups');
      mkdirSync(backupDir, { recursive: true });
      const backupPath = path.join(
        backupDir,
        `pre-migration-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite3`
      );
      this.db.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`);
      report.backupPath = backupPath;
    } catch {
      report.warnings.push('迁移前自动备份失败；请手动备份 data 目录。');
    }
    const hasTableIn = (db: DatabaseSync, name: string): boolean =>
      Boolean(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
      );
    const columnsOfIn = (db: DatabaseSync, table: string): Set<string> =>
      new Set(
        (db.prepare(`PRAGMA table_info(${table})`).all() as unknown as Array<{ name: string }>).map(
          (column) => column.name
        )
      );
    const hasTable = (name: string): boolean => hasTableIn(legacy, name);
    // 迁移过来的笔记/批注实际引用的图片/附件文件名（用于统计「源目录缺了哪些」）。
    const legacyAssetRefs = new Set<string>();

    const value = (row: Record<string, unknown>, key: string, fallback: unknown): unknown =>
      row[key] ?? fallback;

    const migratedDocuments = new Set<string>();

    /**
     * 旧版资料目录里 PDF 的可能位置（按优先级去重，只生成路径，不判断存在）。
     *
     * 旧 Python 版把副本放在 data 目录根部的 `<文档 ID>.pdf`；新版资料目录用
     * `papers/<sha256>.pdf` 并在 `documents.path` 记相对路径；Zotero 文献是外部路径。
     * 迁移目标目录可能正是上一版的资料目录，因此这几种布局都要认。
     */
    const legacyPdfCandidates = (row: Record<string, unknown>): string[] => {
      const id = String(value(row, 'id', ''));
      const storageKind = String(value(row, 'storage_kind', 'copy'));
      const externalPath = String(value(row, 'external_path', '')).trim();
      const storedPath = String(value(row, 'path', '')).trim();
      const sha256 = String(value(row, 'sha256', '')).trim().toLowerCase();
      const candidates: string[] = [];
      const add = (candidate: string): void => {
        if (!candidate) return;
        const resolved = path.resolve(candidate);
        if (!candidates.includes(resolved)) candidates.push(resolved);
      };
      if (storageKind === 'zotero' && externalPath) add(externalPath);
      if (storedPath) {
        add(path.isAbsolute(storedPath) ? storedPath : path.join(sourceDir, storedPath));
      }
      if (sha256) add(path.join(sourceDir, 'papers', `${sha256}.pdf`));
      if (id) {
        add(path.join(sourceDir, 'papers', `${id}.pdf`));
        add(path.join(sourceDir, `${id}.pdf`));
      }
      return candidates;
    };

    if (hasTable('documents')) {
      const rows = legacy.prepare('SELECT * FROM documents').all() as unknown as Array<
        Record<string, unknown>
      >;
      for (const row of rows) {
        const id = String(value(row, 'id', ''));
        if (!id) continue;
        const candidate = legacyPdfCandidates(row).find((pdfPath) => existsSync(pdfPath));
        if (!candidate) {
          report.skippedDocuments += 1;
          report.warnings.push(`文档 ${id} 的 PDF 不存在，已跳过`);
          continue;
        }
        const bytes = readFileSync(candidate);
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        const relativePath = path.join('papers', `${sha256}.pdf`);
        const destination = path.join(this.dataDir, relativePath);
        mkdirSync(path.dirname(destination), { recursive: true });
        if (!existsSync(destination)) copyFileSync(candidate, destination);

        this.db
          .prepare(
            `INSERT OR IGNORE INTO documents
             (id, name, pages, current_page, created, deleted, storage_kind, external_path,
              external_key, file_stamp, tags, author, publication, doi, title_key, sha256,
              size_bytes, path, manual_order)
             VALUES (?, ?, ?, ?, ?, ?, 'copy', '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            id,
            String(value(row, 'name', '')),
            Number(value(row, 'pages', 0)),
            Number(value(row, 'current_page', 1)),
            String(value(row, 'created', new Date().toISOString())),
            Number(value(row, 'deleted', 0)),
            String(value(row, 'external_key', '')),
            String(value(row, 'file_stamp', '')),
            String(value(row, 'tags', '[]')),
            String(value(row, 'author', '')),
            String(value(row, 'publication', '')),
            normalizeDoi(String(value(row, 'doi', ''))),
            normalizeKey(String(value(row, 'name', ''))),
            sha256,
            bytes.length,
            relativePath,
            this.nextManualOrder()
          );
        migratedDocuments.add(id);
        report.documents += 1;
      }
      if (report.skippedDocuments > 0) {
        report.warnings.push(
          '找不到 PDF 的文档不会被复制：旧 Python 版资料目录在根部放 <文档 ID>.pdf，' +
            '新版本资料目录在 papers/ 下按 sha256 命名；请确认所选目录就是文档所在的数据目录。'
        );
      }
    }

    if (hasTable('chunks')) {
      const rows = legacy.prepare('SELECT * FROM chunks').all() as unknown as Array<
        Record<string, unknown>
      >;
      const insertChunk = this.db.prepare(
        `INSERT OR IGNORE INTO chunks(id, document_id, page, text, bbox, bbox_space)
         VALUES (?, ?, ?, ?, ?, ?)`
      );
      const findRowid = this.db.prepare('SELECT rowid AS rowid FROM chunks WHERE id = ?');
      const deleteFts = this.db.prepare('DELETE FROM chunks_fts WHERE rowid = ?');
      const insertFts = this.db.prepare('INSERT INTO chunks_fts(rowid, text) VALUES (?, ?)');
      for (const row of rows) {
        const documentId = String(value(row, 'document_id', ''));
        if (!migratedDocuments.has(documentId)) continue;
        const chunkId = String(value(row, 'id', ''));
        const text = String(value(row, 'text', ''));
        if (!chunkId || !text.trim()) continue;
        const result = insertChunk.run(
          chunkId,
          documentId,
          Number(value(row, 'page', 1)),
          text,
          String(value(row, 'bbox', '')),
          String(value(row, 'bbox_space', 'legacy'))
        );
        const rowid = findRowid.get(chunkId) as { rowid: number } | undefined;
        if (rowid?.rowid) {
          deleteFts.run(rowid.rowid);
          insertFts.run(rowid.rowid, text);
        }
        if (result.changes > 0) report.chunks += 1;
      }
    }

    const copyTable = (
      table: 'annotations' | 'notes' | 'messages',
      target: 'annotations' | 'notes' | 'messages'
    ): void => {
      if (!hasTable(table)) return;
      const rows = legacy.prepare(`SELECT * FROM ${table}`).all() as unknown as Array<
        Record<string, unknown>
      >;
      for (const row of rows) {
        const documentId = String(value(row, 'document_id', ''));
        if (documentId && !migratedDocuments.has(documentId)) continue;
        if (table !== 'messages') {
          for (const filename of extractNoteAssetFilenames(String(value(row, 'content', '')))) {
            legacyAssetRefs.add(filename);
          }
        }
        if (table === 'annotations') {
          const result = this.db
            .prepare(
              `INSERT OR IGNORE INTO annotations
               (id, document_id, page, quote, content, rects, color, deleted, style,
                translation_excerpt, external_key, created)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              String(value(row, 'id', randomUUID())),
              documentId,
              Number(value(row, 'page', 1)),
              String(value(row, 'quote', '')),
              String(value(row, 'content', '')),
              String(value(row, 'rects', '')),
              String(value(row, 'color', 'yellow')),
              Number(value(row, 'deleted', 0)),
              String(value(row, 'style', 'highlight')),
              String(value(row, 'translation_excerpt', '')),
              String(value(row, 'external_key', '')),
              String(value(row, 'created', new Date().toISOString()))
            );
          if (result.changes > 0) report.annotations += 1;
        } else if (table === 'notes') {
          const result = this.db
            .prepare(
              `INSERT OR IGNORE INTO notes(id, document_id, page, quote, content, created, deleted)
               VALUES (?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              String(value(row, 'id', randomUUID())),
              documentId,
              Number(value(row, 'page', 1)),
              String(value(row, 'quote', '')),
              String(value(row, 'content', '')),
              String(value(row, 'created', new Date().toISOString())),
              Number(value(row, 'deleted', 0))
            );
          if (result.changes > 0) report.notes += 1;
        }
      }
      void target;
    };

    copyTable('annotations', 'annotations');
    copyTable('notes', 'notes');

    const copyAux = (
      sourceDb: DatabaseSync,
      sourceTable: string,
      targetTable: string,
      targetColumns: string[]
    ): number => {
      if (!hasTableIn(sourceDb, sourceTable)) return 0;
      const sourceColumns = columnsOfIn(sourceDb, sourceTable);
      const columns = targetColumns.filter((column) => sourceColumns.has(column));
      if (columns.length === 0) return 0;
      const rows = sourceDb.prepare(`SELECT * FROM ${sourceTable}`).all() as unknown as Array<
        Record<string, unknown>
      >;
      const statement = this.db.prepare(
        `INSERT OR IGNORE INTO ${targetTable}(${columns.join(', ')})
         VALUES (${columns.map(() => '?').join(', ')})`
      );
      // 文档被跳过（PDF 找不到）时，它名下的译文/页面编辑/结构等也不该进新库，
      // 否则新库会出现指向不存在文献的孤儿数据。
      const scopedColumn = sourceColumns.has('document_id')
        ? 'document_id'
        : sourceTable === 'structures' && sourceColumns.has('document')
          ? 'document'
          : '';
      let migrated = 0;
      for (const row of rows) {
        if (hasTable('documents') && scopedColumn) {
          const documentId = String(row[scopedColumn] ?? '');
          if (documentId && !migratedDocuments.has(documentId)) continue;
        }
        const result = statement.run(
          ...columns.map((column) => (row[column] ?? null) as string | number | null)
        );
        if (result.changes > 0) migrated += 1;
      }
      return migrated;
    };

    report.pageEdits += copyAux(legacy, 'page_edits', 'page_edits', [
      'document_id',
      'page',
      'version',
      'text',
      'origin',
      'boxes'
    ]);
    report.navigation += copyAux(legacy, 'doc_navigation', 'doc_navigation', [
      'document_id',
      'page',
      'kind',
      'label',
      'created'
    ]);
    report.navigation += copyAux(legacy, 'doc_navigation_state', 'doc_navigation_state', [
      'document_id',
      'enabled',
      'built_at',
      'source_hash',
      'node_count',
      'last_used',
      'file_stamp',
      'mask_revision',
      'build_state',
      'error'
    ]);
    report.pageMasks += copyAux(legacy, 'page_masks', 'page_masks', [
      'id',
      'document_id',
      'page',
      'x0',
      'y0',
      'x1',
      'y1',
      'created'
    ]);
    // 27：旧版 platform_connections 可能含平台 API Key 的 DPAPI 密文（当前代码零读零写），
    // **不再复制**到新库；迁移报告的 connections 保持 0，由启动迁移清空既有库的该表。


    const legacyStructure = path.join(sourceDir, 'structure.sqlite3');
    if (existsSync(legacyStructure)) {
      try {
        const structure = new DatabaseSync(legacyStructure);
        report.structures += copyAux(structure, 'pages', 'structure_pages', [
          'path',
          'page',
          'version',
          'value'
        ]);
        report.structures += copyAux(structure, 'structures', 'structures', [
          'document',
          'path',
          'version',
          'value'
        ]);
        structure.close();
        // 迁移来的 structures.version 是元组形式的 JSON，与 TS structureStamp
        // （size:mtime:maskRevision）不是同一口径；按当前文件版本重写，
        // 否则严格的版本校验会把这份可用结构缓存全部丢弃。
        const migrated = this.db
          .prepare('SELECT document FROM structures')
          .all() as unknown as Array<{ document: string }>;
        const updateVersion = this.db.prepare(
          'UPDATE structures SET version = ? WHERE document = ?'
        );
        for (const row of migrated) {
          const stamp = this.structureStamp(row.document)?.stamp;
          if (stamp) updateVersion.run(stamp, row.document);
        }
      } catch {
        report.warnings.push('旧版 structure.sqlite3 无法读取，已跳过结构缓存');
      }
    }


    legacy.close();
    // 先复制旧目录的图片/附件，再重建引用表：文件当天就被登记为「被引用」，
    // 下次启动的自动 GC 不会把它们当成无主孤儿删掉。
    this.copyLegacyNoteAssets(sourceDir, report, legacyAssetRefs);
    // 旧库复制过来的笔记/批注内容可能带图片引用：重建一次资源引用表。
    noteAssets.rebuildRefs(this.db, this.noteAssetDeps);
    this.invalidateReferenceGraphCache();
    return report;
  }

  /**
   * 复制旧版资料目录的 `note-assets/`（笔记/批注粘贴的图片、导入的附件）到当前资料目录。
   *
   * 为什么必须复制文件：笔记内容里存的是 `studianda-asset://note-assets/<文件>` 这种
   * 相对资料目录的磁盘引用。只迁移 SQLite 会让迁移后的图片全部加载失败，并且在下一次
   * 自动 GC 时被当作「没有引用的孤儿文件」清掉（数据不可恢复）。文件名由内容 sha256
   * 或原始附件名生成，同名视为同一份内容，不覆盖；源目录只读，绝不修改。
   */
  private copyLegacyNoteAssets(
    sourceDir: string,
    report: LegacyMigrationReport,
    referenced: Set<string>
  ): void {
    const sourceAssets = path.join(sourceDir, NOTE_ASSET_DIR);
    const targetAssets = path.join(this.dataDir, NOTE_ASSET_DIR);
    let entries: Dirent[] = [];
    if (existsSync(sourceAssets)) {
      try {
        entries = readdirSync(sourceAssets, { withFileTypes: true });
      } catch {
        report.warnings.push('旧版 note-assets 目录无法读取，笔记图片/附件未迁移');
      }
    }
    if (entries.some((entry) => entry.isFile())) mkdirSync(targetAssets, { recursive: true });
    let failed = 0;
    // 复制不保证刷新 mtime（Windows 的 CopyFile 会连旧时间戳一起带过来）。
    // 迁移若在复制与重建引用之间中断，旧时间戳的副本会被下次启动的自动 GC 当孤儿删掉；
    // 这里统一把落盘时间刷成现在，让 24h 宽限期兜住这个窗口。
    const now = new Date();
    for (const entry of entries) {
      // 只处理目录下的普通文件；子目录/符号链接一律跳过（与 GC 口径一致）。
      if (!entry.isFile()) continue;
      const filename = entry.name;
      if (!filename || filename !== path.basename(filename)) continue;
      const target = path.join(targetAssets, filename);
      if (existsSync(target)) continue;
      try {
        copyFileSync(path.join(sourceAssets, filename), target);
        try {
          utimesSync(target, now, now);
        } catch {
          // 刷新时间失败不影响复制结果；引用重建后仍由 note_assets 保活。
        }
        report.noteAssets += 1;
      } catch {
        failed += 1;
      }
    }
    if (failed > 0) {
      report.warnings.push(
        `旧版 note-assets 有 ${failed} 个图片/附件复制失败，请检查目录权限或磁盘空间`
      );
    }
    // 只统计迁移过来的笔记/批注确实引用、但源目录里找不到的文件。
    let missing = 0;
    for (const filename of referenced) {
      if (!existsSync(path.join(targetAssets, filename))) missing += 1;
    }
    report.noteAssetsMissing = missing;
    if (missing > 0) {
      report.warnings.push(
        `旧版资料目录缺少 ${missing} 个笔记图片/附件，这些图片在笔记里会显示为加载失败；` +
          '若能找到旧目录，可再执行一次「从旧版迁移数据」补齐'
      );
    }
  }

  /**
   * 笔记图片单图上限：`note_image.max_mb`（1..20，默认 2）与
   * `note_image.max_pixels`（1..25,000,000，默认 8,000,000）；每次实时读取 settings，
   * 非法/缺失/越界都回退默认值，设置更新后立即生效。
   */
  getNoteImageLimits(): NoteImageLimits {
    const settings = this.getSettings();
    const maxMb = integerSetting(
      settings['note_image.max_mb'],
      NOTE_IMAGE_MIN_MAX_MB,
      NOTE_IMAGE_MAX_MAX_MB,
      NOTE_IMAGE_DEFAULT_MAX_MB
    );
    const maxPixels = integerSetting(
      settings['note_image.max_pixels'],
      NOTE_IMAGE_MIN_MAX_PIXELS,
      NOTE_IMAGE_MAX_MAX_PIXELS,
      NOTE_IMAGE_DEFAULT_MAX_PIXELS
    );
    return { maxBytes: maxMb * 1024 * 1024, maxPixels };
  }

  /**
   * 可嵌套事务：外层 BEGIN IMMEDIATE；已在事务里则内部降级为 SAVEPOINT。
   * 变更集 apply 用它包多条领域写；领域函数自身也必须走 beginTransaction。
   */
  withTransaction<T>(fn: () => T): T {
    return runWithTransaction(this.db, fn);
  }




  // -------------------------------------------------------------------------
  // 阅读会话/任务只读查询（Agent reading.sessions/messages/tasks 使用）。
  // 表结构保留但 UI 侧聊天已移除，这里只读、不创建会话。
  // -------------------------------------------------------------------------

  listChatSessions(documentId: string): Array<{
    id: string; documentId: string; scopeKind: 'document'; title: string; created: string; updated: string;
  }> {
    const rows = this.db
      .prepare('SELECT id, document_id, title, created, updated FROM document_chat_sessions WHERE document_id = ? ORDER BY updated DESC')
      .all(documentId) as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id ?? ''),
      documentId: String(row.document_id ?? ''),
      scopeKind: 'document' as const,
      title: String(row.title ?? ''),
      created: String(row.created ?? ''),
      updated: String(row.updated ?? ''),
    }));
  }

  listCorpusSessions(): Array<{
    id: string; documentId: string; scopeKind: 'corpus'; title: string; created: string; updated: string;
  }> {
    const rows = this.db
      .prepare('SELECT id, title, created_at, updated_at FROM corpus_sessions ORDER BY updated_at DESC')
      .all() as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id ?? ''),
      documentId: '',
      scopeKind: 'corpus' as const,
      title: String(row.title ?? ''),
      created: String(row.created_at ?? ''),
      updated: String(row.updated_at ?? ''),
    }));
  }

  listCorpusSessionDocumentIds(sessionId: string): string[] {
    const rows = this.db
      .prepare('SELECT document_id FROM corpus_session_documents WHERE session_id = ?')
      .all(sessionId) as unknown as Array<{ document_id: string }>;
    return rows.map((row) => row.document_id);
  }

  listMessages(sessionId: string): Array<{
    id: number; documentId: string; role: string; content: string; created: string; sessionId: string; scopeKind: 'document' | 'corpus'; sources: string; metadata: string;
  }> {
    const rows = this.db
      .prepare('SELECT id, document_id, role, content, created, session_id, scope_kind, sources, metadata FROM messages WHERE session_id = ? ORDER BY id')
      .all(sessionId) as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: Number(row.id ?? 0),
      documentId: String(row.document_id ?? ''),
      role: String(row.role ?? ''),
      content: String(row.content ?? ''),
      created: String(row.created ?? ''),
      sessionId: String(row.session_id ?? ''),
      scopeKind: row.scope_kind === 'corpus' ? 'corpus' as const : 'document' as const,
      sources: String(row.sources ?? ''),
      metadata: String(row.metadata ?? ''),
    }));
  }

  listReadingTasks(): Array<{ task: string; payload: string; documents: string[]; updated: number }> {
    const rows = this.db.prepare('SELECT task, payload, documents, updated FROM reading_tasks').all() as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => {
      let documents: string[] = [];
      try {
        const parsed = JSON.parse(String(row.documents ?? '[]'));
        if (Array.isArray(parsed)) documents = parsed.filter((item): item is string => typeof item === 'string');
      } catch {
        documents = [];
      }
      return {
        task: String(row.task ?? ''),
        payload: String(row.payload ?? ''),
        documents,
        updated: typeof row.updated === 'number' ? row.updated : 0,
      };
    });
  }

  // -------------------------------------------------------------------------
  // Agent scope grants（agent_grants）：Core 持久化，agent-core 只通过接口访问。
  // -------------------------------------------------------------------------

  upsertAgentGrant(input: {
    id: string;
    agentName: string;
    kind: string;
    projectId: string | null;
    documentIds: string[];
    page: number | null;
    pageEnd: number | null;
    locatorJson: string;
    anchorQuote: string;
    anchorRects: string;
    selection: string;
    caps: string[];
    created: string;
    expiresAt: string | null;
  }): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM agent_grants WHERE agent_name = ?').run(input.agentName);
      this.db.prepare(
        'INSERT INTO agent_grants(id, agent_name, kind, project_id, document_ids, page, page_end, locator_json, anchor_quote, anchor_rects, selection, caps, created, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        input.id,
        input.agentName,
        input.kind,
        input.projectId,
        JSON.stringify(input.documentIds),
        input.page,
        input.pageEnd,
        input.locatorJson,
        input.anchorQuote,
        input.anchorRects,
        input.selection,
        JSON.stringify(input.caps),
        input.created,
        input.expiresAt
      );
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  getAgentGrant(agentName: string): {
    id: string;
    agentName: string;
    kind: string;
    projectId: string | null;
    documentIds: string[];
    page: number | null;
    pageEnd: number | null;
    locatorJson: string;
    anchorQuote: string;
    anchorRects: string;
    selection: string;
    caps: string[];
    created: string;
    expiresAt: string | null;
  } | null {
    const row = this.db
      .prepare('SELECT * FROM agent_grants WHERE agent_name = ? ORDER BY created DESC LIMIT 1')
      .get(agentName) as unknown as Record<string, unknown> | undefined;
    if (!row) return null;
    const parseArray = (value: unknown): string[] => {
      try {
        const parsed = JSON.parse(String(value ?? '[]'));
        return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
      } catch {
        return [];
      }
    };
    return {
      id: String(row.id ?? ''),
      agentName: String(row.agent_name ?? ''),
      kind: String(row.kind ?? 'none'),
      projectId: typeof row.project_id === 'string' ? row.project_id : null,
      documentIds: parseArray(row.document_ids),
      page: typeof row.page === 'number' ? row.page : null,
      pageEnd: typeof row.page_end === 'number' ? row.page_end : (typeof row.page === 'number' ? row.page : null),
      locatorJson: String(row.locator_json ?? '{}'),
      anchorQuote: String(row.anchor_quote ?? ''),
      anchorRects: String(row.anchor_rects ?? ''),
      selection: String(row.selection ?? ''),
      caps: parseArray(row.caps),
      created: String(row.created ?? ''),
      expiresAt: typeof row.expires_at === 'string' ? row.expires_at : null
    };
  }

  deleteAgentGrant(agentName: string): boolean {
    const result = this.db.prepare('DELETE FROM agent_grants WHERE agent_name = ?').run(agentName);
    return Number(result.changes) > 0;
  }

  pruneAgentGrants(now: string): number {
    const result = this.db.prepare('DELETE FROM agent_grants WHERE expires_at IS NOT NULL AND expires_at <= ?').run(now);
    return Number(result.changes);
  }

  listAgentGrants(): Array<{
    id: string;
    agentName: string;
    kind: string;
    projectId: string | null;
    documentIds: string[];
    page: number | null;
    pageEnd: number | null;
    locatorJson: string;
    anchorQuote: string;
    anchorRects: string;
    selection: string;
    caps: string[];
    created: string;
    expiresAt: string | null;
  }> {
    const rows = this.db.prepare('SELECT agent_name FROM agent_grants ORDER BY created DESC').all() as unknown as Array<{ agent_name: string }>;
    return rows.map((row) => this.getAgentGrant(row.agent_name)).filter((item): item is NonNullable<typeof item> => item !== null);
  }

  // -------------------------------------------------------------------------
  // Agent 写操作审计（agent_operations）：变更集 apply/undo 与 MCP organize 共用。
  // -------------------------------------------------------------------------

  recordAgentOperation(input: {
    agentName: string;
    tool: string;
    action: string;
    status: string;
    dryRun?: boolean;
    request?: unknown;
    result?: unknown;
    before?: unknown;
    after?: unknown;
  }): { id: string } {
    const id = randomUUID();
    this.db.prepare(
      'INSERT INTO agent_operations(id, agent_name, tool, action, status, dry_run, request_json, result_json, before_json, after_json, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      id,
      input.agentName,
      input.tool,
      input.action,
      input.status,
      input.dryRun ? 1 : 0,
      JSON.stringify(input.request ?? {}),
      JSON.stringify(input.result ?? {}),
      JSON.stringify(input.before ?? {}),
      JSON.stringify(input.after ?? {}),
      new Date().toISOString()
    );
    return { id };
  }

  markAgentOperationApplied(id: string): void {
    this.db.prepare('UPDATE agent_operations SET status = ?, applied_at = ? WHERE id = ?').run(
      'applied',
      new Date().toISOString(),
      id
    );
  }

  markAgentOperationUndone(id: string): void {
    this.db.prepare('UPDATE agent_operations SET status = ?, undone_at = ? WHERE id = ?').run(
      'undone',
      new Date().toISOString(),
      id
    );
  }

  getAgentOperation(id: string): Record<string, unknown> | null {
    const row = this.db.prepare('SELECT * FROM agent_operations WHERE id = ?').get(id) as unknown as
      | Record<string, unknown>
      | undefined;
    return row ? this.agentOperationRow(row) : null;
  }

  listAgentOperations(limit = 20): Array<Record<string, unknown>> {
    const rows = this.db
      .prepare('SELECT * FROM agent_operations ORDER BY created DESC LIMIT ?')
      .all(Math.min(100, Math.max(1, Math.floor(limit)))) as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => this.agentOperationRow(row));
  }

  /** 删除一条变更记录（只删审计行，不回滚已应用的内容）。 */
  deleteAgentOperation(id: string): boolean {
    const result = this.db.prepare('DELETE FROM agent_operations WHERE id = ?').run(id);
    return Number(result.changes ?? 0) > 0;
  }

  /** 清空变更记录；返回删除条数。 */
  clearAgentOperations(): number {
    const result = this.db.prepare('DELETE FROM agent_operations').run();
    return Number(result.changes ?? 0);
  }

  // ---- 内置助手会话历史（schema 48）：跨会话记忆的持久化真源 ----

  upsertAssistantChatSession(input: { id: string; backend: string; surface: string; title?: string }): void {
    if (!input.id) return;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO chat_sessions(id, backend, surface, title, created, updated)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET backend = excluded.backend, surface = excluded.surface,
           title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE chat_sessions.title END,
           updated = excluded.updated`
      )
      .run(input.id, input.backend, input.surface, input.title ?? '', now, now);
  }

  appendAssistantChatMessages(input: {
    sessionId: string;
    backend: string;
    surface: string;
    title?: string;
    messages: Array<{ id: string; role: string; text: string; created?: string; meta?: unknown }>;
  }): number {
    if (!input.sessionId) return 0;
    this.upsertAssistantChatSession({
      id: input.sessionId,
      backend: input.backend,
      surface: input.surface,
      title: input.title
    });
    const now = new Date().toISOString();
    const statement = this.db.prepare(
      `INSERT INTO chat_messages(id, session_id, backend, surface, role, text, created, meta_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET text = excluded.text, meta_json = excluded.meta_json`
    );
    let count = 0;
    for (const message of input.messages ?? []) {
      if (!message?.id || typeof message.text !== 'string' || !message.text) continue;
      statement.run(
        message.id,
        input.sessionId,
        input.backend,
        input.surface,
        message.role === 'assistant' ? 'assistant' : 'user',
        message.text,
        message.created ?? now,
        JSON.stringify(message.meta ?? {})
      );
      count += 1;
    }
    return count;
  }

  listAssistantChatMessages(sessionId: string, limit = 200): Array<{
    id: string;
    role: string;
    text: string;
    created: string;
    meta: unknown;
  }> {
    if (!sessionId) return [];
    const rows = this.db
      .prepare('SELECT id, role, text, created, meta_json FROM chat_messages WHERE session_id = ? ORDER BY created ASC LIMIT ?')
      .all(sessionId, Math.min(500, Math.max(1, Math.floor(limit)))) as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => {
      let meta: unknown = {};
      try { meta = JSON.parse(String(row.meta_json ?? '{}')); } catch { meta = {}; }
      return {
        id: String(row.id),
        role: String(row.role),
        text: String(row.text),
        created: String(row.created),
        meta
      };
    });
  }

  listAssistantChatSessions(options: { surface?: string; limit?: number } = {}): Array<{
    id: string;
    backend: string;
    surface: string;
    title: string;
    updated: string;
    messageCount: number;
  }> {
    const limit = Math.min(100, Math.max(1, Math.floor(options.limit ?? 30)));
    let sql =
      `SELECT s.id, s.backend, s.surface, s.title, s.updated,
         (SELECT COUNT(*) FROM chat_messages m WHERE m.session_id = s.id) AS message_count
       FROM chat_sessions s`;
    const params: Array<string | number> = [];
    if (options.surface) {
      sql += ' WHERE s.surface = ?';
      params.push(options.surface);
    }
    sql += ' ORDER BY s.updated DESC LIMIT ?';
    params.push(limit);
    const rows = this.db.prepare(sql).all(...params) as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      backend: String(row.backend),
      surface: String(row.surface),
      title: String(row.title ?? ''),
      updated: String(row.updated),
      messageCount: Number(row.message_count ?? 0)
    }));
  }

  searchAssistantChatMessages(
    query: string,
    options: { surface?: string; limit?: number; excludeSessionId?: string } = {}
  ): Array<{
    sessionId: string;
    sessionTitle: string;
    messageId: string;
    role: string;
    text: string;
    created: string;
  }> {
    const needle = String(query ?? '').trim();
    if (!needle) return [];
    const limit = Math.min(50, Math.max(1, Math.floor(options.limit ?? 10)));
    const escaped = needle.replace(/[\\%_]/g, (char) => '\\' + char);
    let sql =
      `SELECT m.id, m.session_id, m.role, m.text, m.created, s.title
       FROM chat_messages m JOIN chat_sessions s ON s.id = m.session_id
       WHERE m.text LIKE ? ESCAPE '\\'`;
    const params: Array<string | number> = [`%${escaped}%`];
    if (options.surface) {
      sql += ' AND m.surface = ?';
      params.push(options.surface);
    }
    if (options.excludeSessionId) {
      sql += ' AND m.session_id <> ?';
      params.push(options.excludeSessionId);
    }
    sql += ' ORDER BY m.created DESC LIMIT ?';
    params.push(limit);
    const rows = this.db.prepare(sql).all(...params) as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      sessionId: String(row.session_id),
      sessionTitle: String(row.title ?? ''),
      messageId: String(row.id),
      role: String(row.role),
      text: String(row.text).slice(0, 2000),
      created: String(row.created)
    }));
  }

  deleteAssistantChatSession(sessionId: string): number {
    if (!sessionId) return 0;
    this.db.prepare('DELETE FROM chat_messages WHERE session_id = ?').run(sessionId);
    const result = this.db.prepare('DELETE FROM chat_sessions WHERE id = ?').run(sessionId);
    return Number(result.changes ?? 0);
  }

  clearAssistantChatHistory(): number {
    const messages = this.db.prepare('DELETE FROM chat_messages').run();
    this.db.prepare('DELETE FROM chat_sessions').run();
    return Number(messages.changes ?? 0);
  }

  // ---- 内置助手后台长任务（schema 48）：main 的 worker 认领执行 ----

  createAgentTask(input: {
    sessionId?: string;
    surface?: string;
    kind?: 'task' | 'goal';
    prompt: string;
    maxRounds?: number;
  }): Record<string, unknown> {
    const now = new Date().toISOString();
    const id = `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const maxRounds = Math.min(20, Math.max(1, Math.floor(input.maxRounds ?? 3)));
    this.db
      .prepare(
        `INSERT INTO agent_tasks(id, session_id, surface, kind, status, prompt, rounds, max_rounds, created, updated)
         VALUES (?, ?, ?, ?, 'queued', ?, 0, ?, ?, ?)`
      )
      .run(
        id,
        (input.sessionId ?? '').slice(0, 120),
        input.surface === 'workspace' ? 'workspace' : 'reader',
        input.kind === 'goal' ? 'goal' : 'task',
        String(input.prompt ?? '').slice(0, 20000),
        maxRounds,
        now,
        now
      );
    return this.getAgentTask(id) ?? {};
  }

  getAgentTask(id: string): Record<string, unknown> | null {
    const row = this.db.prepare('SELECT * FROM agent_tasks WHERE id = ?').get(id) as unknown as Record<string, unknown> | undefined;
    return row ? this.agentTaskRow(row) : null;
  }

  listAgentTasks(options: { sessionId?: string; limit?: number } = {}): Array<Record<string, unknown>> {
    const limit = Math.min(100, Math.max(1, Math.floor(options.limit ?? 20)));
    const rows = options.sessionId
      ? this.db.prepare('SELECT * FROM agent_tasks WHERE session_id = ? ORDER BY created DESC LIMIT ?').all(options.sessionId, limit)
      : this.db.prepare('SELECT * FROM agent_tasks ORDER BY created DESC LIMIT ?').all(limit);
    return (rows as unknown as Array<Record<string, unknown>>).map((row) => this.agentTaskRow(row));
  }

  /** 认领下一个排队任务；没有则返回 null。 */
  claimNextAgentTask(): Record<string, unknown> | null {
    const row = this.db
      .prepare("SELECT id FROM agent_tasks WHERE status = 'queued' ORDER BY created ASC LIMIT 1")
      .get() as unknown as { id?: string } | undefined;
    if (!row?.id) return null;
    const now = new Date().toISOString();
    const result = this.db
      .prepare("UPDATE agent_tasks SET status = 'running', started_at = COALESCE(started_at, ?), updated = ? WHERE id = ? AND status = 'queued'")
      .run(now, now, row.id);
    if (Number(result.changes ?? 0) === 0) return null;
    return this.getAgentTask(row.id);
  }

  updateAgentTask(
    id: string,
    patch: { status?: string; rounds?: number; progress?: unknown; log?: unknown; error?: string }
  ): Record<string, unknown> | null {
    const current = this.getAgentTask(id);
    if (!current) return null;
    const now = new Date().toISOString();
    const nextStatus = typeof patch.status === 'string' ? patch.status : String(current.status);
    const rounds = typeof patch.rounds === 'number' ? Math.max(0, Math.floor(patch.rounds)) : Number(current.rounds ?? 0);
    const progress = patch.progress !== undefined ? patch.progress : current.progress;
    const log = patch.log !== undefined ? patch.log : current.log;
    const error = typeof patch.error === 'string' ? patch.error.slice(0, 4000) : String(current.error ?? '');
    const finishedAt = nextStatus === 'done' || nextStatus === 'failed' || nextStatus === 'cancelled' ? now : null;
    this.db
      .prepare(
        `UPDATE agent_tasks SET status = ?, rounds = ?, progress_json = ?, log_json = ?, error = ?,
           updated = ?, finished_at = COALESCE(?, finished_at) WHERE id = ?`
      )
      .run(nextStatus, rounds, JSON.stringify(progress ?? {}), JSON.stringify(log ?? []), error, now, finishedAt, id);
    return this.getAgentTask(id);
  }

  cancelAgentTask(id: string): Record<string, unknown> | null {
    const current = this.getAgentTask(id);
    if (!current) return null;
    const status = String(current.status);
    if (status === 'done' || status === 'failed' || status === 'cancelled') return current;
    return this.updateAgentTask(id, { status: status === 'queued' ? 'cancelled' : 'cancelling' });
  }

  resumeAgentTask(id: string): Record<string, unknown> | null {
    const current = this.getAgentTask(id);
    if (!current) return null;
    const status = String(current.status);
    if (status !== 'cancelled' && status !== 'interrupted' && status !== 'failed') return current;
    return this.updateAgentTask(id, { status: 'queued', error: '' });
  }

  /** 启动时把上次残留的 running/cancelling 如实改判 interrupted（不自动续跑）。 */
  markInterruptedAgentTasks(): number {
    const result = this.db
      .prepare("UPDATE agent_tasks SET status = 'interrupted', updated = ? WHERE status IN ('running', 'cancelling')")
      .run(new Date().toISOString());
    return Number(result.changes ?? 0);
  }

  private agentTaskRow(row: Record<string, unknown>): Record<string, unknown> {
    const parse = (value: unknown, fallback: unknown): unknown => {
      try { return JSON.parse(String(value ?? '')); } catch { return fallback; }
    };
    return {
      id: String(row.id),
      sessionId: String(row.session_id ?? ''),
      surface: String(row.surface ?? 'reader'),
      kind: String(row.kind ?? 'task'),
      status: String(row.status),
      prompt: String(row.prompt ?? ''),
      rounds: Number(row.rounds ?? 0),
      maxRounds: Number(row.max_rounds ?? 3),
      progress: parse(row.progress_json, {}),
      log: parse(row.log_json, []),
      error: String(row.error ?? ''),
      created: String(row.created),
      updated: String(row.updated),
      startedAt: row.started_at ?? null,
      finishedAt: row.finished_at ?? null
    };
  }

  private agentOperationRow(row: Record<string, unknown>): Record<string, unknown> {
    const parse = (value: unknown): unknown => {
      try { return JSON.parse(String(value ?? '{}')); } catch { return {}; }
    };
    return {
      id: row.id,
      agentName: row.agent_name,
      tool: row.tool,
      action: row.action,
      status: row.status,
      dryRun: Number(row.dry_run ?? 0) === 1,
      request: parse(row.request_json),
      result: parse(row.result_json),
      before: parse(row.before_json),
      after: parse(row.after_json),
      created: row.created,
      appliedAt: row.applied_at,
      undoneAt: row.undone_at
    };
  }

  getSettings(): SettingsMap {
    const rows = this.db.prepare('SELECT key, value FROM settings ORDER BY key').all() as unknown as Array<{
      key: string;
      value: string;
    }>;
    return Object.fromEntries(rows.map((row) => [row.key, row.value]));
  }

  deleteSettings(keys: string[]): void {
    const statement = this.db.prepare('DELETE FROM settings WHERE key = ?');
    for (const key of keys) statement.run(key);
  }

  updateSettings(patch: SettingsMap, manageTransaction = true): SettingsMap {
    const statement = this.db.prepare(
      'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );
    if (manageTransaction) this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const [key, value] of Object.entries(patch)) {
        statement.run(key, String(value));
      }
      if (manageTransaction) this.db.exec('COMMIT');
    } catch (error) {
      if (manageTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
    return this.getSettings();
  }
}
