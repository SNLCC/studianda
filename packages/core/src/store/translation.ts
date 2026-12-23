/**
 * 翻译域：原文锚点、当前译文段、不可变译文修订与页级进度。
 *
 * 设计约束（改这里之前先读）：
 * - **锚点只增不删**：`translation_anchors` 按 `anchor_key`（页码 + 归一化原文 hash +
 *   同页重复序号）去重。重新识别导致 block id 变化、重译、改译都不改变已有锚点；
 *   因此旧批注/笔记通过 anchor_id 仍能找回当时的页码、bbox 与原文。
 * - **修订不可变**：每次机器翻译/人工改译都向 `translation_revisions` 追加一行；
 *   `translation_segments.revision_id` 只指向"当前"修订。批注/笔记保存创建时的
 *   revision_id，之后重译不会改变旧批注里看到的译文。
 * - 所有写操作由调用方控制事务（本模块不 BEGIN/COMMIT），与 store/annotations.ts 的
 *   "单域内多语句由调用方或函数自身管理"约定一致；Store 薄委托负责事务边界。
 */
import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ContentBlockKind,
  TranslationAnchorRecord,
  TranslationJobRecord,
  TranslationJobStatus,
  TranslationLineBox,
  TranslationPageRecord,
  TranslationSegmentRecord
} from '@studianda/shared';

const BBOX_KEYS = ['x0', 'y0', 'x1', 'y1'] as const;

/** 归一化原文：去掉逐字空格、统一换行、压缩空白；只用于 hash/匹配，不改展示文字。 */
export function normalizeTranslationSource(text: string): string {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\s+/g, '')
    .trim();
}

export function translationSourceHash(text: string): string {
  return createHash('sha256').update(normalizeTranslationSource(text), 'utf8').digest('hex');
}

/** 稳定的原文锚点 key；occurrence 是同一页同一段原文出现次序（0 起）。 */
export function translationAnchorKey(page: number, source: string, occurrence: number): string {
  return createHash('sha256')
    .update(`${page}\u0000${translationSourceHash(source)}\u0000${Math.max(0, occurrence)}`, 'utf8')
    .digest('hex');
}

export function translationSegmentSourceHash(source: string): string {
  return translationSourceHash(source);
}

interface AnchorRow {
  id: string;
  anchor_key: string;
  document_id: string;
  page: number;
  block_id: string | null;
  segment: number;
  kind: string | null;
  section_index: number | null;
  section_title: string | null;
  source: string | null;
  source_hash: string | null;
  bbox: string | null;
  line_boxes: string | null;
  target_language?: string | null;
  created: string | null;
  updated: string | null;
}

interface SegmentRow {
  id: string;
  document_id: string | null;
  page: number;
  segment: number;
  source: string | null;
  source_hash: string | null;
  text: string | null;
  engine: string | null;
  service: string | null;
  edited: number | null;
  origin: string | null;
  previous_text: string | null;
  previous_origin: string | null;
  anchor_id: string | null;
  anchor_key: string | null;
  block_id: string | null;
  kind: string | null;
  section_title: string | null;
  target_language: string | null;
  revision: number | null;
  revision_id: string | null;
  status: string | null;
  error: string | null;
  bbox: string | null;
  line_boxes: string | null;
  created: string | null;
  updated: string | null;
}

function parseBbox(raw: string | null | undefined): [number, number, number, number] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length !== 4) return null;
    const values = parsed.map((value) => Number(value));
    if (values.some((value) => !Number.isFinite(value))) return null;
    return [values[0]!, values[1]!, values[2]!, values[3]!];
  } catch {
    return null;
  }
}

function parseLineBoxes(raw: string | null | undefined): TranslationLineBox[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const boxes: TranslationLineBox[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const record = item as { text?: unknown; bbox?: unknown };
      const bbox = Array.isArray(record.bbox)
        ? record.bbox.map((value) => Number(value))
        : [];
      if (bbox.length !== 4 || bbox.some((value) => !Number.isFinite(value))) continue;
      boxes.push({
        text: typeof record.text === 'string' ? record.text : '',
        bbox: [bbox[0]!, bbox[1]!, bbox[2]!, bbox[3]!]
      });
    }
    return boxes;
  } catch {
    return [];
  }
}

function clampBox(box: TranslationLineBox['bbox']): TranslationLineBox['bbox'] {
  const values = box.map((value) => Math.min(1, Math.max(0, value))) as [
    number,
    number,
    number,
    number
  ];
  return [
    Math.min(values[0], values[2]),
    Math.min(values[1], values[3]),
    Math.max(values[0], values[2]),
    Math.max(values[1], values[3])
  ];
}

function normalizeKind(value: unknown): ContentBlockKind {
  const allowed = new Set<ContentBlockKind>([
    'heading',
    'paragraph',
    'list',
    'caption',
    'table',
    'formula',
    'footnote',
    'reference'
  ]);
  const kind = typeof value === 'string' ? (value as ContentBlockKind) : 'paragraph';
  return allowed.has(kind) ? kind : 'paragraph';
}

function normalizeStatus(value: unknown): TranslationSegmentRecord['status'] {
  return value === 'pending' ||
    value === 'translating' ||
    value === 'error' ||
    value === 'stale'
    ? value
    : 'done';
}

function toAnchor(row: AnchorRow): TranslationAnchorRecord {
  return {
    id: row.id,
    anchorKey: row.anchor_key,
    documentId: row.document_id,
    page: Number(row.page),
    blockId: row.block_id ?? '',
    segment: Number(row.segment ?? 0),
    kind: normalizeKind(row.kind),
    sectionIndex: Number(row.section_index ?? -1),
    sectionTitle: row.section_title ?? '',
    source: row.source ?? '',
    sourceHash: row.source_hash ?? '',
    bbox: parseBbox(row.bbox) ?? [0, 0, 1, 1],
    lineBoxes: parseLineBoxes(row.line_boxes),
    createdAt: row.created ?? '',
    updatedAt: row.updated ?? ''
  };
}

function toSegment(row: SegmentRow): TranslationSegmentRecord {
  return {
    id: row.id,
    anchorId: row.anchor_id ?? '',
    documentId: row.document_id ?? '',
    page: Number(row.page),
    segment: Number(row.segment),
    blockId: row.block_id ?? '',
    kind: normalizeKind(row.kind),
    sectionTitle: row.section_title ?? '',
    source: row.source ?? '',
    sourceHash: row.source_hash ?? '',
    text: row.text ?? '',
    engine: row.engine ?? '',
    service: row.service ?? '',
    targetLanguage: row.target_language ?? '',
    revision: Number(row.revision ?? 0),
    revisionId: row.revision_id ?? '',
    status: normalizeStatus(row.status),
    error: row.error ?? '',
    edited: Number(row.edited ?? 0) === 1,
    origin: row.origin ?? 'machine',
    previousText: row.previous_text ?? '',
    previousOrigin: row.previous_origin ?? '',
    bbox: parseBbox(row.bbox),
    lineBoxes: parseLineBoxes(row.line_boxes),
    createdAt: row.created ?? '',
    updatedAt: row.updated ?? ''
  };
}

export interface AnchorSeed {
  page: number;
  blockId: string;
  segment: number;
  kind: ContentBlockKind;
  sectionIndex: number;
  sectionTitle: string;
  source: string;
  bbox: [number, number, number, number];
  lineBoxes: TranslationLineBox[];
  /** 同一页同一段原文的出现次序（0 起）；不传时退回 segment。 */
  occurrence?: number;
}

/**
 * 保存/复用锚点。相同 anchor_key 复用旧 id（旧批注不会断链），只更新位置元数据。
 * 调用方负责事务；返回与 seeds 同序的锚点。
 */
export function saveTranslationAnchors(
  db: DatabaseSync,
  documentId: string,
  targetLanguage: string,
  seeds: AnchorSeed[],
  now: string
): TranslationAnchorRecord[] {
  const select = db.prepare(
    'SELECT * FROM translation_anchors WHERE document_id = ? AND anchor_key = ?'
  );
  const insert = db.prepare(
    `INSERT INTO translation_anchors
     (id, anchor_key, document_id, page, block_id, segment, kind, section_index, section_title,
      source, source_hash, bbox, line_boxes, target_language, created, updated)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const update = db.prepare(
    `UPDATE translation_anchors SET page = ?, block_id = ?, segment = ?, kind = ?,
       section_index = ?, section_title = ?, source = ?, source_hash = ?, bbox = ?, line_boxes = ?,
       target_language = ?, updated = ? WHERE id = ?`
  );
  const result: TranslationAnchorRecord[] = [];
  for (const seed of seeds) {
    const key = translationAnchorKey(seed.page, seed.source, seed.occurrence ?? seed.segment);
    const sourceHash = translationSourceHash(seed.source);
    const bbox = clampBox(seed.bbox);
    const lines = seed.lineBoxes.map((line) => ({ text: line.text, bbox: clampBox(line.bbox) }));
    const existing = select.get(documentId, key) as unknown as AnchorRow | undefined;
    if (existing) {
      update.run(
        seed.page,
        seed.blockId,
        seed.segment,
        normalizeKind(seed.kind),
        seed.sectionIndex,
        seed.sectionTitle,
        seed.source,
        sourceHash,
        JSON.stringify(bbox),
        JSON.stringify(lines),
        targetLanguage,
        now,
        existing.id
      );
      result.push(
        toAnchor({
          ...existing,
          page: seed.page,
          block_id: seed.blockId,
          segment: seed.segment,
          kind: seed.kind,
          section_index: seed.sectionIndex,
          section_title: seed.sectionTitle,
          source: seed.source,
          source_hash: sourceHash,
          bbox: JSON.stringify(bbox),
          line_boxes: JSON.stringify(lines),
          target_language: targetLanguage,
          updated: now
        })
      );
    } else {
      const id = randomUUID();
      insert.run(
        id,
        key,
        documentId,
        seed.page,
        seed.blockId,
        seed.segment,
        normalizeKind(seed.kind),
        seed.sectionIndex,
        seed.sectionTitle,
        seed.source,
        sourceHash,
        JSON.stringify(bbox),
        JSON.stringify(lines),
        targetLanguage,
        now,
        now
      );
      result.push({
        id,
        anchorKey: key,
        documentId,
        page: seed.page,
        blockId: seed.blockId,
        segment: seed.segment,
        kind: normalizeKind(seed.kind),
        sectionIndex: seed.sectionIndex,
        sectionTitle: seed.sectionTitle,
        source: seed.source,
        sourceHash,
        bbox,
        lineBoxes: lines,
        createdAt: now,
        updatedAt: now
      });
    }
  }
  return result;
}

export function listTranslationAnchors(
  db: DatabaseSync,
  documentId: string
): TranslationAnchorRecord[] {
  const rows = db
    .prepare(
      'SELECT * FROM translation_anchors WHERE document_id = ? ORDER BY page, segment, created'
    )
    .all(documentId) as unknown as AnchorRow[];
  return rows.map(toAnchor);
}

export function getTranslationAnchor(
  db: DatabaseSync,
  documentId: string,
  anchorId: string
): TranslationAnchorRecord | null {
  const row = db
    .prepare('SELECT * FROM translation_anchors WHERE document_id = ? AND id = ?')
    .get(documentId, anchorId) as unknown as AnchorRow | undefined;
  return row ? toAnchor(row) : null;
}

export function listTranslationSegments(
  db: DatabaseSync,
  documentId: string,
  page?: number
): TranslationSegmentRecord[] {
  const rows = (
    page === undefined
      ? db
          .prepare(
            'SELECT * FROM translation_segments WHERE document_id = ? ORDER BY page, segment, created'
          )
          .all(documentId)
      : db
          .prepare(
            'SELECT * FROM translation_segments WHERE document_id = ? AND page = ? ORDER BY page, segment, created'
          )
          .all(documentId, page)
  ) as unknown as SegmentRow[];
  return rows.map(toSegment);
}

export function getTranslationSegment(
  db: DatabaseSync,
  documentId: string,
  segmentId: string
): TranslationSegmentRecord | null {
  const row = db
    .prepare('SELECT * FROM translation_segments WHERE document_id = ? AND id = ?')
    .get(documentId, segmentId) as unknown as SegmentRow | undefined;
  return row ? toSegment(row) : null;
}

export function getTranslationSegmentByAnchor(
  db: DatabaseSync,
  documentId: string,
  anchorId: string
): TranslationSegmentRecord | null {
  const row = db
    .prepare(
      'SELECT * FROM translation_segments WHERE document_id = ? AND anchor_id = ? ORDER BY updated DESC LIMIT 1'
    )
    .get(documentId, anchorId) as unknown as SegmentRow | undefined;
  return row ? toSegment(row) : null;
}

export interface SaveSegmentInput {
  anchor: TranslationAnchorRecord;
  text: string;
  engine: string;
  service: string;
  targetLanguage: string;
  status?: TranslationSegmentRecord['status'];
  error?: string;
  /** 机器翻译固定写 machine；人工改译写 user。 */
  origin?: 'machine' | 'user';
  /** 是否强制追加一条修订（默认仅在文字变化时追加）。 */
  forceRevision?: boolean;
}

/**
 * 写入当前译文段并追加修订。
 *
 * - 同一 (document, page, segment) 复用旧 segment id：重译不会让"当前译文"换 id；
 * - 文字不变时不追加修订（避免重复点翻译把历史刷爆），但会更新状态/引擎；
 * - 每次真正变化都写 `translation_revisions`，旧 revision_id 永远可查。
 */
export function saveTranslationSegment(
  db: DatabaseSync,
  input: SaveSegmentInput,
  now: string
): { segment: TranslationSegmentRecord; revisionId: string; revisionCount: number } {
  const { anchor } = input;
  const targetLanguage = input.targetLanguage || '';
  const existingRow = db
    .prepare(
      'SELECT * FROM translation_segments WHERE document_id = ? AND page = ? AND segment = ?'
    )
    .get(anchor.documentId, anchor.page, anchor.segment) as unknown as SegmentRow | undefined;
  const old = existingRow ? toSegment(existingRow) : null;
  const sameText = old ? old.text === input.text : false;
  const shouldRevise = input.forceRevision === true || !sameText;
  const revision = old ? old.revision + (shouldRevise ? 1 : 0) : 1;
  const revisionId = shouldRevise
    ? randomUUID()
    : (old?.revisionId ?? randomUUID());
  const origin = input.origin ?? 'machine';
  const segmentId = old?.id ?? randomUUID();
  const bbox = JSON.stringify(anchor.bbox);
  const lineBoxes = JSON.stringify(anchor.lineBoxes);
  if (old && existingRow) {
    db.prepare(
      `UPDATE translation_segments SET
         source = ?, source_hash = ?, text = ?, engine = ?, service = ?,
         anchor_id = ?, anchor_key = ?, block_id = ?, kind = ?, section_title = ?,
         target_language = ?, revision = ?, revision_id = ?, status = ?, error = ?,
         edited = ?, origin = ?, previous_text = ?, previous_origin = ?,
         bbox = ?, line_boxes = ?, updated = ?
       WHERE id = ?`
    ).run(
      anchor.source,
      anchor.sourceHash,
      input.text,
      input.engine,
      input.service,
      anchor.id,
      anchor.anchorKey,
      anchor.blockId,
      anchor.kind,
      anchor.sectionTitle,
      targetLanguage,
      revision,
      revisionId,
      input.status ?? 'done',
      input.error ?? '',
      origin === 'user' ? 1 : 0,
      origin,
      shouldRevise && old.text !== input.text ? old.text : old.previousText,
      shouldRevise && old.text !== input.text ? old.origin : old.previousOrigin,
      bbox,
      lineBoxes,
      now,
      segmentId
    );
  } else {
    db.prepare(
      `INSERT INTO translation_segments
       (id, document_id, page, segment, source, source_hash, text, engine, service, terms,
        unknown_terms, coverage, edited, origin, previous_text, previous_origin,
        anchor_id, anchor_key, block_id, kind, section_title, target_language,
        revision, revision_id, status, error, bbox, line_boxes, created, updated)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', 0, ?, ?, '', '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      segmentId,
      anchor.documentId,
      anchor.page,
      anchor.segment,
      anchor.source,
      anchor.sourceHash,
      input.text,
      input.engine,
      input.service,
      origin === 'user' ? 1 : 0,
      origin,
      anchor.id,
      anchor.anchorKey,
      anchor.blockId,
      anchor.kind,
      anchor.sectionTitle,
      targetLanguage,
      revision,
      revisionId,
      input.status ?? 'done',
      input.error ?? '',
      bbox,
      lineBoxes,
      now,
      now
    );
  }
  if (shouldRevise) {
    db.prepare(
      `INSERT INTO translation_revisions
       (id, segment_id, anchor_id, document_id, page, target_language, text, engine, service, origin, created)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      revisionId,
      segmentId,
      anchor.id,
      anchor.documentId,
      anchor.page,
      targetLanguage,
      input.text,
      input.engine,
      input.service,
      origin,
      now
    );
  }
  const saved = getTranslationSegment(db, anchor.documentId, segmentId);
  if (!saved) throw new Error('保存译文失败');
  return { segment: saved, revisionId, revisionCount: revision };
}

/** 人工改译：文本变化时追加 user 修订；与机器重译共用同一条当前段。 */
export function editTranslationSegment(
  db: DatabaseSync,
  documentId: string,
  segmentId: string,
  text: string,
  now: string
): TranslationSegmentRecord {
  const row = db
    .prepare('SELECT * FROM translation_segments WHERE document_id = ? AND id = ?')
    .get(documentId, segmentId) as unknown as SegmentRow | undefined;
  if (!row) throw new Error('译文段不存在');
  const current = toSegment(row);
  if (current.text === text) return current;
  const revision = current.revision + 1;
  const revisionId = randomUUID();
  db.prepare(
    `UPDATE translation_segments SET text = ?, previous_text = ?, previous_origin = ?,
       origin = 'user', edited = 1, revision = ?, revision_id = ?, status = 'done',
       error = '', updated = ? WHERE id = ?`
  ).run(text, current.text, current.origin, revision, revisionId, now, segmentId);
  db.prepare(
    `INSERT INTO translation_revisions
     (id, segment_id, anchor_id, document_id, page, target_language, text, engine, service, origin, created)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'user', ?)`
  ).run(
    revisionId,
    segmentId,
    current.anchorId,
    documentId,
    current.page,
    current.targetLanguage,
    text,
    current.engine,
    current.service,
    now
  );
  const saved = getTranslationSegment(db, documentId, segmentId);
  if (!saved) throw new Error('保存译文失败');
  return saved;
}

/**
 * 恢复为最近一次机器译文：不动旧修订，只把机器译文作为新的 user 修订写回。
 * 没有机器修订时返回当前段（不猜测）。
 */
export function restoreTranslationSegment(
  db: DatabaseSync,
  documentId: string,
  segmentId: string,
  now: string
): TranslationSegmentRecord {
  const current = getTranslationSegment(db, documentId, segmentId);
  if (!current) throw new Error('译文段不存在');
  const machine = db
    .prepare(
      `SELECT text, engine, service FROM translation_revisions
       WHERE document_id = ? AND segment_id = ? AND origin <> 'user'
       ORDER BY created DESC, rowid DESC LIMIT 1`
    )
    .get(documentId, segmentId) as
    | { text?: string | null; engine?: string | null; service?: string | null }
    | undefined;
  if (!machine?.text || machine.text === current.text) return current;
  return editTranslationSegment(db, documentId, segmentId, machine.text, now);
}

export function getTranslationRevision(
  db: DatabaseSync,
  revisionId: string
): { id: string; text: string; origin: string; created: string; anchorId: string } | null {
  const row = db
    .prepare(
      'SELECT id, text, origin, created, anchor_id FROM translation_revisions WHERE id = ?'
    )
    .get(revisionId) as
    | { id?: string; text?: string | null; origin?: string | null; created?: string | null; anchor_id?: string | null }
    | undefined;
  if (!row?.id) return null;
  return {
    id: row.id,
    text: row.text ?? '',
    origin: row.origin ?? 'machine',
    created: row.created ?? '',
    anchorId: row.anchor_id ?? ''
  };
}

export function saveTranslationPageRecord(
  db: DatabaseSync,
  record: TranslationPageRecord,
  targetLanguage: string
): void {
  db.prepare(
    `INSERT INTO translation_pages
       (document_id, page, source_hash, engine, status, error, done, total, target_language, updated)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(document_id, page) DO UPDATE SET
       source_hash = excluded.source_hash, engine = excluded.engine, status = excluded.status,
       error = excluded.error, done = excluded.done, total = excluded.total,
       target_language = excluded.target_language, updated = excluded.updated`
  ).run(
    record.documentId,
    record.page,
    record.sourceHash,
    record.engine,
    record.status,
    record.error,
    record.done,
    record.total,
    targetLanguage,
    record.updated
  );
}

export function listTranslationPageRecords(
  db: DatabaseSync,
  documentId: string
): TranslationPageRecord[] {
  const rows = db
    .prepare('SELECT * FROM translation_pages WHERE document_id = ? ORDER BY page')
    .all(documentId) as unknown as Array<{
    document_id: string;
    page: number;
    source_hash: string | null;
    engine: string | null;
    status: string | null;
    error: string | null;
    done: number | null;
    total: number | null;
    target_language: string | null;
    updated: string | null;
  }>;
  return rows.map((row) => ({
    documentId: row.document_id,
    page: Number(row.page),
    sourceHash: row.source_hash ?? '',
    engine: row.engine ?? '',
    targetLanguage: row.target_language ?? '',
    status:
      row.status === 'pending' ||
      row.status === 'translating' ||
      row.status === 'error' ||
      row.status === 'stale'
        ? row.status
        : 'done',
    error: row.error ?? '',
    done: Number(row.done ?? 0),
    total: Number(row.total ?? 0),
    updated: row.updated ?? ''
  }));
}

export function translationCounts(
  db: DatabaseSync,
  documentId: string
): { anchors: number; segments: number; translated: number } {
  const anchors = db
    .prepare('SELECT COUNT(*) AS n FROM translation_anchors WHERE document_id = ?')
    .get(documentId) as { n?: number } | undefined;
  const segments = db
    .prepare('SELECT COUNT(*) AS n FROM translation_segments WHERE document_id = ?')
    .get(documentId) as { n?: number } | undefined;
  const translated = db
    .prepare(
      "SELECT COUNT(*) AS n FROM translation_segments WHERE document_id = ? AND status = 'done' AND text <> ''"
    )
    .get(documentId) as { n?: number } | undefined;
  return {
    anchors: Number(anchors?.n ?? 0),
    segments: Number(segments?.n ?? 0),
    translated: Number(translated?.n ?? 0)
  };
}

/** 仅供测试/诊断：把一行锚点转成可直接断言的普通对象。 */
export function anchorBboxKeys(): readonly string[] {
  return BBOX_KEYS;
}

// ---------------------------------------------------------------------------
// 翻译任务落库（schema_version 40）：跨重启续跑与覆盖统计。
//
// 只保存任务进度与失败统计，不保存提示词/译文正文（正文在 translation_segments）。
// 启动迁移会把上次残留的 running 改判 interrupted —— 这是「不自动重放未确认收费
// 请求」的落库保证：重启后由用户显式点「继续翻译」，只为缺失/为空的段发请求。
// ---------------------------------------------------------------------------

interface TranslationJobRow {
  document_id: string;
  target_language: string | null;
  status: string | null;
  total: number | null;
  done: number | null;
  failed: number | null;
  skipped: number | null;
  current_page: number | null;
  error: string | null;
  config_fingerprint: string | null;
  started_at: string | null;
  updated_at: string | null;
}

const TRANSLATION_JOB_STATUSES: readonly TranslationJobStatus[] = [
  'idle',
  'running',
  'done',
  'stopped',
  'failed',
  'interrupted',
  'partial'
];

/** 宽容解析任务状态：未知值按 idle 处理，避免旧数据/手改库让界面崩掉。 */
export function normalizeTranslationJobStatus(value: unknown): TranslationJobStatus {
  return typeof value === 'string' &&
    (TRANSLATION_JOB_STATUSES as readonly string[]).includes(value)
    ? (value as TranslationJobStatus)
    : 'idle';
}

function toTranslationJob(row: TranslationJobRow): TranslationJobRecord {
  return {
    documentId: row.document_id,
    targetLanguage: row.target_language ?? '',
    status: normalizeTranslationJobStatus(row.status),
    total: Number(row.total ?? 0),
    done: Number(row.done ?? 0),
    failed: Number(row.failed ?? 0),
    skipped: Number(row.skipped ?? 0),
    currentPage:
      row.current_page === null || row.current_page === undefined
        ? null
        : Number(row.current_page),
    error: row.error ?? '',
    startedAt: row.started_at ?? '',
    updatedAt: row.updated_at ?? ''
  };
}

/**
 * 保存（upsert）一个翻译任务快照。
 *
 * `config_fingerprint` 记录本次运行使用的模型配置摘要（端点/模型/协议/目标语言），
 * 便于诊断「续跑时换了模型」；任务本身不因配置变化被清掉。
 */
export function saveTranslationJob(
  db: DatabaseSync,
  record: TranslationJobRecord,
  configFingerprint: string,
  now: string
): void {
  db.prepare(
    `INSERT INTO translation_jobs
       (document_id, target_language, status, total, done, failed, skipped,
        current_page, error, config_fingerprint, started_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(document_id) DO UPDATE SET
       target_language = excluded.target_language,
       status = excluded.status,
       total = excluded.total,
       done = excluded.done,
       failed = excluded.failed,
       skipped = excluded.skipped,
       current_page = excluded.current_page,
       error = excluded.error,
       config_fingerprint = excluded.config_fingerprint,
       started_at = excluded.started_at,
       updated_at = excluded.updated_at`
  ).run(
    record.documentId,
    record.targetLanguage,
    normalizeTranslationJobStatus(record.status),
    Math.max(0, Math.floor(record.total)),
    Math.max(0, Math.floor(record.done)),
    Math.max(0, Math.floor(record.failed)),
    Math.max(0, Math.floor(record.skipped)),
    record.currentPage === null ? null : Math.floor(record.currentPage),
    record.error,
    configFingerprint,
    record.startedAt,
    now
  );
}

/** 读取文献最近一次翻译任务快照；从未开始过返回 null。 */
export function getTranslationJob(db: DatabaseSync, documentId: string): TranslationJobRecord | null {
  const row = db
    .prepare('SELECT * FROM translation_jobs WHERE document_id = ?')
    .get(documentId) as unknown as TranslationJobRow | undefined;
  return row ? toTranslationJob(row) : null;
}

/**
 * 启动迁移：把上次进程退出/崩溃时残留的 running 任务如实改判 interrupted。
 *
 * 不续跑、不重放：请求是否已经产生费用无法确认，只能等用户显式「继续翻译」，
 * 由非 force 续跑只补缺失/为空的段。已带错误信息的行保留原错误（不覆盖得更模糊）。
 */
export function markRunningTranslationJobsInterrupted(db: DatabaseSync, now: string): number {
  const result = db
    .prepare(
      `UPDATE translation_jobs
          SET status = 'interrupted',
              error = CASE WHEN error = '' THEN ? ELSE error END,
              updated_at = ?
        WHERE status = 'running'`
    )
    .run('上次翻译中断（应用退出或崩溃），可继续翻译补缺失段', now);
  const changes = (result as { changes?: number | bigint }).changes;
  return Number(changes ?? 0);
}
