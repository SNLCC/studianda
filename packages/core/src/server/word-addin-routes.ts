import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  API_PREFIX,
  type WordAddinAuditCitation,
  type WordAddinAcceptedItem,
  type WordAddinAcceptedLocator,
  type WordAddinDocumentSection,
  type WordAddinDocumentFormatSnapshot,
  type WordAddinPickRequest,
  type WordAddinTypesetApplyFlags,
  type WordAddinTypesetSettings
} from '@studianda/shared';
import { AVAILABLE_CITATION_LOCALES } from '../citation/index.js';
import { normalizeCitationPart, savedPartCitationKey } from '../citation/writing.js';
import { validateCitationPart } from '../writing/manuscript-validate.js';
import type { Store } from '../store.js';
import { getTypesetTemplate, typesetTemplateFile } from './typeset-template-store.js';
import { badRequest, notFound } from './http.js';

/**
 * Word 加载项 ↔ 勘读窗口的交互请求路由（M3）。
 *
 * 流程：加载项 POST 创建请求 → 勘读窗口轮询 `GET /requests?status=pending` 弹出选择器
 * → 窗口 POST 结果 → 加载项轮询 `GET /requests/:id` 取结果并写文档。
 *
 * 请求只存进程内存：Core 重启后加载项会拿到 404 并按失败处理（重新点一次即可）。
 * **pending 请求不按时间过期**（样式库/排版库可能开着改很久）；同类新请求进来时，
 * 上一条还 pending 的旧请求才会被标成 expired，避免加载项空等。已结束的请求在
 * expiresAt（创建后 24 小时）之前都能被晚到的轮询读到。
 * 所有路由都在 server.ts 的 token 校验之后。
 */

/** 被迫结束（同 kind 新请求）的旧请求，结果保留时间。 */
const FINISHED_RETENTION_MS = 10 * 60_000;
/**
 * `expiresAt` 是 DTO 的兼容字段：pending 请求不按它过期，这里给一个足够大的时间；
 * 请求真正是否结束由 status 表示，清理已结束请求时才用这个时间。
 */
const PENDING_EXPIRES_PLACEHOLDER_MS = 24 * 60 * 60_000;
/** 防止加载项异常刷请求；正常使用同时最多一个。 */
const MAX_PENDING = 8;
/** 作者注正文长度上限：脚注里通常几行，4000 字符足够，防止误贴整篇文章。 */
const AUTHOR_NOTE_MAX_LENGTH = 4000;
/** 自定义标记长度上限（如 `*`、`†`、`**`）。 */
const AUTHOR_NOTE_MARK_MAX_LENGTH = 16;
const AUTHOR_NOTE_MODES = ['unnumbered', 'asterisk', 'dagger', 'custom'] as const;
type AuthorNoteMode = (typeof AUTHOR_NOTE_MODES)[number];

/**
 * 排版设置面板的字段白名单：字段名、最小值、最大值（整数：twips / half-points / 字符数）。
 * 越界值直接夹住，防止加载项把页面设置写成负数或离谱字号。
 */
const TYPESET_FIELDS: Array<[keyof WordAddinTypesetSettings, number, number]> = [
  ['topMarginTw', 200, 3000],
  ['bottomMarginTw', 200, 3000],
  ['leftMarginTw', 200, 4000],
  ['rightMarginTw', 200, 3000],
  ['bodySizeHalfPts', 16, 96],
  ['bodyLineRule', 0, 2],
  ['bodyIndentChars', 0, 4],
  ['heading1HalfPts', 16, 96],
  ['heading2HalfPts', 16, 96],
  ['heading3HalfPts', 16, 96],
  ['bibliographyHalfPts', 14, 96]
];

const TYPESET_APPLY_KEYS: Array<keyof WordAddinTypesetApplyFlags> = [
  'pageSetup',
  'body',
  'heading1',
  'heading2',
  'heading3',
  'heading4',
  'heading5',
  'caption',
  'bibliography',
  'headersOdd',
  'headersEven',
  'headersFirst',
  'footersOdd',
  'footersEven',
  'footersFirst',
  'pageNumbers',
  'bibliographyFormat',
  'cover'
];

/** 模板库字段勾选：缺省按「勾选」处理，只有显式 false 才关闭。 */
export function parseTypesetApplyFlags(value: unknown): WordAddinTypesetApplyFlags | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const flags = {} as WordAddinTypesetApplyFlags;
  for (const key of TYPESET_APPLY_KEYS) {
    flags[key] = raw[key] !== false;
  }
  return flags;
}
export function parseTypesetSettings(value: unknown): WordAddinTypesetSettings | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const parsed = {} as WordAddinTypesetSettings;
  for (const [key, min, max] of TYPESET_FIELDS) {
    const number = Number(raw[key]);
    if (!Number.isFinite(number)) return undefined;
    const rounded = Math.round(number);
    if (rounded < min || rounded > max) return undefined;
    parsed[key] = rounded;
  }
  return parsed;
}

function parseAuthorNoteMode(value: unknown): AuthorNoteMode | undefined {
  return typeof value === 'string' && (AUTHOR_NOTE_MODES as readonly string[]).includes(value)
    ? (value as AuthorNoteMode)
    : undefined;
}

/** 去掉换行/控制字符；标记只允许一行。 */
function parseAuthorNoteMark(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return value.replace(/[\r\n\t]/g, ' ').trim().slice(0, AUTHOR_NOTE_MARK_MAX_LENGTH);
}

function parseAuthorNoteText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return value.slice(0, AUTHOR_NOTE_MAX_LENGTH);
}

/** 文档分节信息（分节映射界面用）：节号、起始页、首段预览与样式名。 */
export function parseDocumentSections(value: unknown): WordAddinDocumentSection[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const sections: WordAddinDocumentSection[] = [];
  for (const raw of value.slice(0, 50)) {
    if (!raw || typeof raw !== 'object') return undefined;
    const item = raw as {
      index?: unknown;
      startPage?: unknown;
      previewText?: unknown;
      firstStyle?: unknown;
    };
    const index = Number(item.index);
    if (!Number.isInteger(index) || index < 1 || index > 100) return undefined;
    const startPage = Number(item.startPage);
    sections.push({
      index,
      ...(Number.isFinite(startPage) && startPage > 0 ? { startPage: Math.trunc(startPage) } : {}),
      ...(typeof item.previewText === 'string' && item.previewText.trim()
        ? { previewText: item.previewText.replace(/\s+/g, ' ').trim().slice(0, 120) }
        : {}),
      ...(typeof item.firstStyle === 'string' && item.firstStyle.trim()
        ? { firstStyle: item.firstStyle.trim().slice(0, 80) }
        : {})
    });
  }
  return sections.length > 0 ? sections : undefined;
}

/** 文档当前排版快照（「按规格排版」差异对比用）：只看能对比的项，单位与规格一致。 */
export function parseDocumentFormatSnapshot(
  value: unknown
): WordAddinDocumentFormatSnapshot | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const numeric = (input: unknown, min: number, max: number): number | undefined => {
    const number = Number(input);
    return Number.isFinite(number) && number >= min && number <= max ? Math.round(number) : undefined;
  };
  const text = (input: unknown, maxLength: number): string | undefined => {
    if (typeof input !== 'string') return undefined;
    const trimmed = input.trim();
    return trimmed ? trimmed.slice(0, maxLength) : undefined;
  };
  const snapshot: WordAddinDocumentFormatSnapshot = {};
  const pageRaw = raw.page && typeof raw.page === 'object' ? (raw.page as Record<string, unknown>) : undefined;
  if (pageRaw) {
    const page: NonNullable<WordAddinDocumentFormatSnapshot['page']> = {};
    for (const key of ['topMarginTw', 'bottomMarginTw', 'leftMarginTw', 'rightMarginTw', 'headerTw', 'footerTw'] as const) {
      const number = numeric(pageRaw[key], 0, 40000);
      if (number !== undefined) page[key] = number;
    }
    if (Object.keys(page).length > 0) snapshot.page = page;
  }
  const bodyRaw = raw.body && typeof raw.body === 'object' ? (raw.body as Record<string, unknown>) : undefined;
  if (bodyRaw) {
    const body: NonNullable<WordAddinDocumentFormatSnapshot['body']> = {};
    const size = numeric(bodyRaw.sizeHalfPt, 2, 200);
    if (size !== undefined) body.sizeHalfPt = size;
    const lineRule = numeric(bodyRaw.lineRule, 0, 2);
    if (lineRule !== undefined) body.lineRule = lineRule;
    const indent = numeric(bodyRaw.indentChars, 0, 10);
    if (indent !== undefined) body.indentChars = indent;
    const eastAsia = text(bodyRaw.eastAsia, 80);
    if (eastAsia) body.eastAsia = eastAsia;
    const latin = text(bodyRaw.latin, 80);
    if (latin) body.latin = latin;
    if (Object.keys(body).length > 0) snapshot.body = body;
  }
  if (Array.isArray(raw.headings)) {
    const headings: NonNullable<WordAddinDocumentFormatSnapshot['headings']> = [];
    for (const entry of raw.headings.slice(0, 9)) {
      if (!entry || typeof entry !== 'object') continue;
      const item = entry as Record<string, unknown>;
      const level = numeric(item.level, 1, 9);
      if (level === undefined) continue;
      const size = numeric(item.sizeHalfPt, 2, 200);
      const eastAsia = text(item.eastAsia, 80);
      headings.push({ level, ...(size !== undefined ? { sizeHalfPt: size } : {}), ...(eastAsia ? { eastAsia } : {}) });
    }
    if (headings.length > 0) snapshot.headings = headings;
  }
  const headerOdd = text(raw.headerOdd, 200);
  if (headerOdd) snapshot.headerOdd = headerOdd;
  return Object.keys(snapshot).length > 0 ? snapshot : undefined;
}

/** 封面替换对：`查找=替换`（要替换的封面文字与替换值）。 */function parseCoverReplacements(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const replacements: string[] = [];
  for (const raw of value.slice(0, 50)) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const text = raw.trim();
    const pos = text.indexOf('=');
    if (pos <= 0) continue;
    const find = text.slice(0, pos).slice(0, 200);
    const replace = text.slice(pos + 1).slice(0, 200);
    if (find) replacements.push(`${find}=${replace}`);
  }
  return replacements.length > 0 ? replacements : undefined;
}

/** 分节映射：文档第 i 节 → 模板第几节（0=不套用）。 */
function parseSectionMap(value: unknown, templateSectionCount: number): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const map: number[] = [];
  for (const raw of value.slice(0, 50)) {
    const number = Number(raw);
    if (!Number.isInteger(number) || number < 0 || number > templateSectionCount) return undefined;
    map.push(number);
  }
  return map.length > 0 ? map : undefined;
}

/** 逐条引文定位：value 去空白后最多 80 字符（与 Word 加载项输入框 maxLength 一致）。 */
const ACCEPTED_LOCATOR_VALUE_MAX_LENGTH = 80;
/** 一次最多选择的文献数（与 citation complete 的 documentIds 上限一致）。 */
const MAX_SELECTED_DOCUMENTS = 50;

/**
 * 解析一条 locator：接受 `{ label?, value }` 或直接给页码字符串（等价 page）。
 * 缺省 / 空值表示该条没有本次引用定位；不合法时返回错误信息。
 */
function parseAcceptedLocator(
  raw: unknown
): { ok: true; locator?: WordAddinAcceptedLocator } | { ok: false; message: string } {
  if (raw === undefined || raw === null) return { ok: true };
  if (typeof raw === 'string') {
    const value = raw.trim();
    if (!value) return { ok: true };
    if (value.length > ACCEPTED_LOCATOR_VALUE_MAX_LENGTH) {
      return { ok: false, message: `locator.value 最多 ${ACCEPTED_LOCATOR_VALUE_MAX_LENGTH} 字符` };
    }
    return { ok: true, locator: { label: 'page', value } };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: 'locator 必须是对象或字符串' };
  }
  const record = raw as { label?: unknown; value?: unknown };
  if (record.value === undefined || record.value === null) {
    return { ok: false, message: 'locator.value 必须是字符串' };
  }
  if (typeof record.value !== 'string') {
    return { ok: false, message: 'locator.value 必须是字符串' };
  }
  if (record.label !== undefined && typeof record.label !== 'string') {
    return { ok: false, message: 'locator.label 必须是字符串' };
  }
  const value = record.value.trim();
  if (value.length > ACCEPTED_LOCATOR_VALUE_MAX_LENGTH) {
    return { ok: false, message: `locator.value 最多 ${ACCEPTED_LOCATOR_VALUE_MAX_LENGTH} 字符` };
  }
  if (!value) return { ok: true };
  const label = (typeof record.label === 'string' ? record.label.trim() : '') || 'page';
  if (label.length > 40) return { ok: false, message: 'locator.label 最多 40 字符' };
  return { ok: true, locator: { label, value } };
}

/**
 * 解析 citation complete 的逐条定位（body.items 或 body.locators）：
 * - 数组：[{ documentId, locator?: { label?, value } | string }]；
 *   locators 数组也接受扁平的 `{ documentId, label?, value }`。
 * - 映射：{ [documentId]: { label?, value } | string | null }（items 映射也接受 `{ locator }`）。
 * documentId 必须属于本次 documentIds；返回的 acceptedItems 按 documentIds 顺序覆盖每条选择，
 * 没有定位的条目只带 documentId（旧 Word 端仍可用 documentIds）。
 */
export function parseAcceptedItems(
  raw: unknown,
  documentIds: readonly string[]
):
  | { ok: true; items: WordAddinAcceptedItem[] }
  | { ok: false; message: string } {
  if (raw === undefined || raw === null) return { ok: false, message: 'items 必须是数组或映射' };
  const allowed = new Set(documentIds);
  const entries: Array<{ documentId: unknown; locatorRaw: unknown; partRaw: unknown }> = [];
  if (Array.isArray(raw)) {
    if (raw.length > MAX_SELECTED_DOCUMENTS) {
      return { ok: false, message: `items 最多 ${MAX_SELECTED_DOCUMENTS} 条` };
    }
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        return { ok: false, message: 'items 项必须是对象' };
      }
      const record = entry as Record<string, unknown>;
      let locatorRaw = record.locator;
      if (locatorRaw === undefined && ('value' in record || 'label' in record)) {
        locatorRaw = { label: record.label, value: record.value };
      }
      entries.push({ documentId: record.documentId, locatorRaw, partRaw: record.part });
    }
  } else if (typeof raw === 'object') {
    const records = Object.entries(raw as Record<string, unknown>);
    if (records.length > MAX_SELECTED_DOCUMENTS) {
      return { ok: false, message: `items 最多 ${MAX_SELECTED_DOCUMENTS} 条` };
    }
    for (const [documentId, value] of records) {
      if (value === undefined || value === null) {
        entries.push({ documentId, locatorRaw: undefined, partRaw: undefined });
        continue;
      }
      if (
        typeof value === 'object' &&
        !Array.isArray(value) &&
        ('locator' in value || 'part' in value)
      ) {
        entries.push({
          documentId,
          locatorRaw: (value as { locator?: unknown }).locator,
          partRaw: (value as { part?: unknown }).part
        });
      } else {
        entries.push({ documentId, locatorRaw: value, partRaw: undefined });
      }
    }
  } else {
    return { ok: false, message: 'items 必须是数组或映射' };
  }
  const byId = new Map<string, { locator?: WordAddinAcceptedLocator; part?: WordAddinAcceptedItem['part'] }>();
  for (const entry of entries) {
    if (typeof entry.documentId !== 'string' || !entry.documentId.trim()) {
      return { ok: false, message: 'items[].documentId 必须是非空字符串' };
    }
    const documentId = entry.documentId.trim();
    if (!allowed.has(documentId)) {
      return { ok: false, message: `items[].documentId 不属于本次选择：${documentId}` };
    }
    const locator = parseAcceptedLocator(entry.locatorRaw);
    if (!locator.ok) return locator;
    let part: WordAddinAcceptedItem['part'] | undefined;
    if (entry.partRaw !== undefined) {
      try {
        validateCitationPart(entry.partRaw, `part(${documentId})`);
        part = normalizeCitationPart(entry.partRaw as never);
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : '析出题录格式无效' };
      }
    }
    if (locator.locator || part) {
      byId.set(documentId, {
        ...(locator.locator ? { locator: locator.locator } : {}),
        ...(part ? { part } : {})
      });
    }
  }
  // 保持 documentIds 的选择顺序并覆盖每条选择：没有定位的只回 documentId。
  const items: WordAddinAcceptedItem[] = [...new Set(documentIds)].map((documentId) => {
    const entry = byId.get(documentId);
    if (!entry) return { documentId };
    return {
      documentId,
      ...(entry.locator ? { locator: entry.locator } : {}),
      ...(entry.part ? { part: entry.part } : {})
    };
  });
  return { ok: true, items };
}

export function registerWordAddinRoutes(app: FastifyInstance, context: { store: Store }): void {
  const requests = new Map<string, WordAddinPickRequest>();

  /**
   * 清理早已结束的请求；**pending 请求永不过期**。
   *
   * 旧版本这里会按 expiresAt 把 pending 标成 expired，窗口因此开久了自动关闭；
   * 用户明确要求「不限时」，所以改成只有结束的请求才按时清理。
   */
  function sweep(now = Date.now()): void {
    for (const [id, request] of requests) {
      if (request.status === 'pending') continue;
      if (Date.parse(request.expiresAt) <= now) requests.delete(id);
    }
  }

  /**
   * 同类新请求 = 上一次交互已被放弃：把还 pending 的旧请求标成 expired，
   * 让还在等待的加载项立刻结束，而不是两条请求同时挂着。
   */
  function expirePendingOfKind(kind: WordAddinPickRequest['kind']): void {
    const now = Date.now();
    for (const [id, request] of requests) {
      if (request.status === 'pending' && request.kind === kind) {
        requests.set(id, {
          ...request,
          status: 'expired',
          expiresAt: new Date(now + FINISHED_RETENTION_MS).toISOString()
        });
      }
    }
  }

  function pendingCount(): number {
    let count = 0;
    for (const request of requests.values()) {
      if (request.status === 'pending') count += 1;
    }
    return count;
  }

  app.post(`${API_PREFIX}/word-addin/requests`, async (request, reply) => {
    sweep();
    const body = (request.body ?? {}) as {
      kind?: unknown;
      styleId?: unknown;
      locale?: unknown;
      noteStyle?: unknown;
      hasCitations?: unknown;
      autoBibliography?: unknown;
      citationFormat?: unknown;
      noteTarget?: unknown;
      documentIds?: unknown;
      citationCount?: unknown;
      authorNoteMode?: unknown;
      authorNoteMark?: unknown;
      authorNoteText?: unknown;
      authorNoteEveryLine?: unknown;
      useJournalAbbreviations?: unknown;
      citations?: unknown;
      typeset?: unknown;
      sectionCount?: unknown;
      sections?: unknown;
      currentFormat?: unknown;
    };
    if (
      body.kind !== 'citation' &&
      body.kind !== 'document-settings' &&
      body.kind !== 'author-note' &&
      body.kind !== 'document-audit' &&
      body.kind !== 'typeset-settings' &&
      body.kind !== 'typeset-library' &&
      body.kind !== 'citation-styles' &&
      body.kind !== 'journal-abbreviations'
    ) {
      return badRequest(
        reply,
        'kind 必须是 citation、document-settings、author-note、document-audit、typeset-settings、typeset-library、citation-styles 或 journal-abbreviations'
      );
    }
    if (pendingCount() >= MAX_PENDING) {
      return badRequest(reply, '待处理的 Word 请求过多，请先在勘读窗口处理');
    }
    // 同类请求只保留最新一条：旧请求让加载项立刻收到 expired，不再空等。
    expirePendingOfKind(body.kind);
    const styleId =
      typeof body.styleId === 'string' && body.styleId.trim()
        ? body.styleId.trim()
        : '';
    const locale =
      typeof body.locale === 'string' && body.locale.trim() ? body.locale.trim() : undefined;
    const now = Date.now();
    const created: WordAddinPickRequest = {
      id: randomUUID(),
      kind: body.kind,
      status: 'pending',
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + PENDING_EXPIRES_PLACEHOLDER_MS).toISOString(),
      styleId
    };
    if (body.noteStyle === true) created.noteStyle = true;
    if (typeof body.hasCitations === 'boolean') created.hasCitations = body.hasCitations;
    if (typeof body.autoBibliography === 'boolean') created.autoBibliography = body.autoBibliography;
    if (body.citationFormat === 'superscript' || body.citationFormat === 'normal' || body.citationFormat === 'follow') {
      created.citationFormat = body.citationFormat;
    }
    if (body.noteTarget === 'endnote') created.noteTarget = 'endnote';
    else if (body.noteTarget === 'footnote') created.noteTarget = 'footnote';
    if (locale) created.locale = locale;
    if (typeof body.useJournalAbbreviations === 'boolean') {
      created.useJournalAbbreviations = body.useJournalAbbreviations;
    }
    if (body.kind === 'citation-styles') {
      requests.set(created.id, created);
      return created;
    }
    if (body.kind === 'journal-abbreviations') {
      requests.set(created.id, created);
      return created;
    }
    if (body.kind === 'typeset-library') {
      const sectionCount = Number(body.sectionCount);
      if (Number.isFinite(sectionCount) && sectionCount > 0) created.sectionCount = Math.trunc(sectionCount);
      const sections = parseDocumentSections(body.sections);
      if (sections) {
        created.sections = sections;
        created.sectionCount = sections.length;
      }
      const currentFormat = parseDocumentFormatSnapshot(body.currentFormat);
      if (currentFormat) created.currentFormat = currentFormat;
      requests.set(created.id, created);
      return created;
    }
    if (body.kind === 'author-note') {
      // 作者注不需要选文献；方式/文字由窗口填写，加载项只负责插入。
      const mode = parseAuthorNoteMode(body.authorNoteMode);
      if (mode) created.authorNoteMode = mode;
      const mark = parseAuthorNoteMark(body.authorNoteMark);
      if (mark) created.authorNoteMark = mark;
      const text = parseAuthorNoteText(body.authorNoteText);
      if (text !== undefined) created.authorNoteText = text;
      if (typeof body.authorNoteEveryLine === 'boolean') {
        created.authorNoteEveryLine = body.authorNoteEveryLine;
      }
      requests.set(created.id, created);
      return created;
    }
    if (body.kind === 'typeset-settings') {
      // 排版设置面板：加载项带上文档当前值，窗口里改完再应用回文档。
      const typeset = parseTypesetSettings(body.typeset);
      if (!typeset) return badRequest(reply, 'typeset-settings 请求必须带合法的 typeset 参数');
      created.typeset = typeset;
      requests.set(created.id, created);
      return created;
    }
    if (body.kind === 'document-audit') {
      // 加载项把文档里每条引文的位置/标签带上来；窗口再补文献题录做展示。
      const rawCitations = Array.isArray(body.citations) ? body.citations : null;
      if (!rawCitations || rawCitations.length === 0) {
        return badRequest(reply, 'document-audit 请求必须带 citations');
      }
      if (rawCitations.length > 500) return badRequest(reply, 'citations 最多 500 条');
      const citations: WordAddinAuditCitation[] = [];
      for (const value of rawCitations) {
        if (!value || typeof value !== 'object') return badRequest(reply, 'citations 项必须是对象');
        const raw = value as {
          documentId?: unknown;
          label?: unknown;
          location?: unknown;
          missing?: unknown;
        };
        if (typeof raw.documentId !== 'string' || !raw.documentId.trim()) {
          return badRequest(reply, 'citations[].documentId 必须是非空字符串');
        }
        const citation: WordAddinAuditCitation = {
          documentId: raw.documentId.trim(),
          label: typeof raw.label === 'string' ? raw.label.slice(0, 2000) : '',
          location: typeof raw.location === 'string' ? raw.location.slice(0, 200) : ''
        };
        if (raw.missing === true) citation.missing = true;
        citations.push(citation);
      }
      created.citations = citations;
      requests.set(created.id, created);
      return created;
    }
    if (body.kind === 'document-settings') {
      // 设置面板要知道文档里到底引了哪些文献，才能预览换样式后的全文效果。
      const rawIds = Array.isArray(body.documentIds) ? body.documentIds : null;
      if (!rawIds || rawIds.length === 0) {
        return badRequest(reply, 'document-settings 请求必须带 documentIds');
      }
      if (rawIds.length > 500) return badRequest(reply, 'documentIds 最多 500 条');
      const documentIds: string[] = [];
      for (const value of rawIds) {
        if (typeof value !== 'string' || !value.trim()) {
          return badRequest(reply, 'documentIds 里只能包含非空字符串');
        }
        documentIds.push(value.trim());
      }
      created.documentIds = [...new Set(documentIds)];
      const citationCount = Number(body.citationCount);
      if (Number.isFinite(citationCount) && citationCount > 0) {
        created.citationCount = Math.trunc(citationCount);
      }
    }
    requests.set(created.id, created);
    return created;
  });

  app.get(`${API_PREFIX}/word-addin/requests`, async (request) => {
    sweep();
    const query = request.query as { status?: string };
    const pendingOnly = query.status === 'pending';
    return [...requests.values()]
      .filter((entry) => (pendingOnly ? entry.status === 'pending' : true))
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  });

  app.get(`${API_PREFIX}/word-addin/requests/:id`, async (request, reply) => {
    sweep();
    const { id } = request.params as { id: string };
    const found = requests.get(id);
    if (!found) return notFound(reply, '请求不存在或已过期');
    return found;
  });

  app.post(`${API_PREFIX}/word-addin/requests/:id/complete`, async (request, reply) => {
    sweep();
    const { id } = request.params as { id: string };
    const found = requests.get(id);
    if (!found) return notFound(reply, '请求不存在或已过期');
    if (found.status !== 'pending') return badRequest(reply, '请求已处理');
    const body = (request.body ?? {}) as {
      documentIds?: unknown;
      /** citation complete：逐条选择（数组/映射）或逐条定位（数组/映射）。 */
      items?: unknown;
      locators?: unknown;
      styleId?: unknown;
      locale?: unknown;
      noteTarget?: unknown;
      autoBibliography?: unknown;
      citationFormat?: unknown;
      authorNoteMode?: unknown;
      authorNoteMark?: unknown;
      authorNoteText?: unknown;
      authorNoteEveryLine?: unknown;
      useJournalAbbreviations?: unknown;
      selectedIndex?: unknown;
      typeset?: unknown;
      templateId?: unknown;
      mode?: unknown;
      apply?: unknown;
      coverValues?: unknown;
      coverMode?: unknown;
      coverReplacements?: unknown;
      sectionMap?: unknown;
    };
    const acceptedStyleId =
      typeof body.styleId === 'string' && body.styleId.trim()
        ? body.styleId.trim()
        : found.styleId;
    if (
      (found.kind === 'citation' || found.kind === 'document-settings') &&
      !acceptedStyleId
    ) {
      return badRequest(reply, '尚未导入引用样式，请先在 Word 引用样式库导入 .csl 文件');
    }
    const acceptedNoteTarget =
      body.noteTarget === 'endnote'
        ? 'endnote'
        : body.noteTarget === 'footnote'
          ? 'footnote'
          : (found.noteTarget ?? 'footnote');
    const acceptedAutoBibliography = body.autoBibliography !== false;
    const acceptedCitationFormat =
      body.citationFormat === 'superscript' || body.citationFormat === 'normal'
        ? body.citationFormat
        : 'follow';
    const acceptedUseJournalAbbreviations =
      typeof body.useJournalAbbreviations === 'boolean'
        ? body.useJournalAbbreviations
        : (found.useJournalAbbreviations ?? false);
    const rawLocale = typeof body.locale === 'string' ? body.locale.trim() : '';
    if (rawLocale && rawLocale !== 'auto' && !AVAILABLE_CITATION_LOCALES.includes(rawLocale)) {
      return badRequest(reply, `不支持的语言：${rawLocale}`);
    }

    if (found.kind === 'author-note') {
      const mode =
        parseAuthorNoteMode(body.authorNoteMode) ?? found.authorNoteMode ?? 'unnumbered';
      const text = parseAuthorNoteText(body.authorNoteText) ?? found.authorNoteText ?? '';
      if (!text.trim()) return badRequest(reply, '作者注内容不能为空');
      const accepted: WordAddinPickRequest = {
        ...found,
        status: 'accepted',
        acceptedAuthorNoteMode: mode,
        acceptedAuthorNoteMark: parseAuthorNoteMark(body.authorNoteMark) ?? found.authorNoteMark ?? '',
        acceptedAuthorNoteText: text,
        acceptedAuthorNoteEveryLine:
          typeof body.authorNoteEveryLine === 'boolean'
            ? body.authorNoteEveryLine
            : (found.authorNoteEveryLine ?? false)
      };
      requests.set(id, accepted);
      return accepted;
    }

    if (found.kind === 'document-audit') {
      const rawIndex = body.selectedIndex;
      const total = found.citations?.length ?? 0;
      if (
        typeof rawIndex !== 'number' ||
        !Number.isInteger(rawIndex) ||
        rawIndex < 0 ||
        rawIndex >= total
      ) {
        return badRequest(reply, 'selectedIndex 不合法');
      }
      const accepted: WordAddinPickRequest = {
        ...found,
        status: 'accepted',
        acceptedSelectedIndex: rawIndex
      };
      requests.set(id, accepted);
      return accepted;
    }

    if (found.kind === 'typeset-settings') {
      const typeset = parseTypesetSettings(body.typeset) ?? found.typeset;
      if (!typeset) return badRequest(reply, 'typeset-settings 完成请求必须带合法的 typeset 参数');
      const accepted: WordAddinPickRequest = {
        ...found,
        status: 'accepted',
        acceptedTypeset: typeset
      };
      requests.set(id, accepted);
      return accepted;
    }

    if (found.kind === 'citation-styles') {
      const accepted: WordAddinPickRequest = { ...found, status: 'accepted' };
      requests.set(id, accepted);
      return accepted;
    }
    if (found.kind === 'journal-abbreviations') {
      const accepted: WordAddinPickRequest = {
        ...found,
        status: 'accepted',
        acceptedUseJournalAbbreviations
      };
      requests.set(id, accepted);
      return accepted;
    }
    if (found.kind === 'typeset-library') {
      const templateId = typeof body.templateId === 'string' ? body.templateId.trim() : '';
      if (!templateId) return badRequest(reply, 'typeset-library 完成请求必须带 templateId');
      const apply = parseTypesetApplyFlags(body.apply);
      if (!apply) return badRequest(reply, 'apply 字段勾选不合法');
      const mode = body.mode === 'merge' ? 'merge' : 'copy-sections';
      const manifest = getTypesetTemplate(context.store.dataDir, templateId);
      const filePath = typesetTemplateFile(context.store.dataDir, templateId);
      if (!manifest || !filePath) return badRequest(reply, '模板不存在或模板文件已丢失');
      const coverMode =
        body.coverMode === 'none' || body.coverMode === 'keep' || body.coverMode === 'fill'
          ? body.coverMode
          : undefined;
      const coverReplacements = parseCoverReplacements(body.coverReplacements);
      const sectionMap = parseSectionMap(body.sectionMap, Math.max(manifest.sections.length, 1));
      const coverAssignments: string[] = [];
      if (body.coverValues && typeof body.coverValues === 'object') {
        const entries = Object.entries(body.coverValues as Record<string, unknown>).slice(0, 50);
        for (const [key, value] of entries) {
          if (!key.trim()) continue;
          if (typeof value !== 'string' || !value.trim()) continue;
          coverAssignments.push(`${key.trim()}=${value.trim().slice(0, 200)}`);
        }
      }
      const accepted: WordAddinPickRequest = {
        ...found,
        status: 'accepted',
        acceptedTypesetLibrary: {
          templateId,
          mode,
          apply,
          filePath,
          ...(coverMode ? { coverMode } : {}),
          ...(coverReplacements ? { coverReplacements } : {}),
          ...(sectionMap ? { sectionMap } : {}),
          ...(coverAssignments.length > 0 ? { coverAssignments } : {})
        }
      };
      requests.set(id, accepted);
      return accepted;
    }
    if (found.kind === 'document-settings') {
      const accepted: WordAddinPickRequest = {
        ...found,
        status: 'accepted',
        acceptedStyleId,
        acceptedLocale: rawLocale,
        acceptedNoteTarget,
        acceptedCitationFormat,
        acceptedUseJournalAbbreviations
      };
      requests.set(id, accepted);
      return accepted;
    }

    const rawIds = Array.isArray(body.documentIds) ? body.documentIds : null;
    if (!rawIds || rawIds.length === 0) return badRequest(reply, 'documentIds 必须是非空数组');
    if (rawIds.length > 50) return badRequest(reply, '一次最多选择 50 篇文献');
    const documentIds: string[] = [];
    for (const value of rawIds) {
      if (typeof value !== 'string' || !value.trim()) {
        return badRequest(reply, 'documentIds 里只能包含非空字符串');
      }
      documentIds.push(value.trim());
    }
    // 逐条「本次引用定位」：新应用会带 body.items（或 locators）；旧应用不带时
    // acceptedItems 缺省，老 Word 端继续只按 documentIds 插入。
    let acceptedItems: WordAddinAcceptedItem[] | undefined;
    const acceptedSource =
      body.items !== undefined ? 'items' : body.locators !== undefined ? 'locators' : null;
    if (acceptedSource) {
      const parsedItems = parseAcceptedItems(
        acceptedSource === 'items' ? body.items : body.locators,
        documentIds
      );
      if (!parsedItems.ok) return badRequest(reply, parsedItems.message);
      acceptedItems = parsedItems.items.map((item) => {
        if (!item.part) return item;
        // VBA 只读 acceptedItems[].documentId；用含常用析出 id 的引用键承载析出形态，
        // 并在 Core 登记常用析出条目，后续 render-clusters 能按同一键还原。
        const saved = context.store.createCitationPart(item.documentId, item.part);
        return {
          documentId: savedPartCitationKey(item.documentId, saved.id),
          sourceDocumentId: item.documentId,
          ...(item.locator ? { locator: item.locator } : {}),
          part: saved.part
        };
      });
    }
    const accepted: WordAddinPickRequest = {
      ...found,
      status: 'accepted',
      documentIds,
      ...(acceptedItems ? { acceptedItems } : {}),
      acceptedStyleId,
      acceptedLocale: rawLocale,
      acceptedNoteTarget,
      acceptedAutoBibliography,
      acceptedCitationFormat,
      acceptedUseJournalAbbreviations
    };
    requests.set(id, accepted);
    return accepted;
  });

  /**
   * 兼容旧窗口的保活接口：pending 请求现在不会按时间过期，所以这里只做存在性检查。
   * 保留接口是为了老版本小窗（0.1.34）仍能正常调用，不会收到 404。
   */
  app.post(`${API_PREFIX}/word-addin/requests/:id/touch`, async (request, reply) => {
    sweep();
    const { id } = request.params as { id: string };
    const found = requests.get(id);
    if (!found) return notFound(reply, '请求不存在或已过期');
    return found;
  });
  app.post(`${API_PREFIX}/word-addin/requests/:id/cancel`, async (request, reply) => {
    sweep();
    const { id } = request.params as { id: string };
    const found = requests.get(id);
    if (!found) return notFound(reply, '请求不存在或已过期');
    if (found.status === 'pending') {
      const cancelled: WordAddinPickRequest = { ...found, status: 'cancelled' };
      requests.set(id, cancelled);
      return cancelled;
    }
    // 已处理/已过期：取消是幂等的，直接返回当前状态。
    return found;
  });
}
