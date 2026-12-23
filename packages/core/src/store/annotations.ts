import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AnnotationLinkKind,
  AnnotationLinkRecord,
  AnnotationMergeResult,
  AnnotationMergeUndoResult,
  AnnotationRecord,
  AnnotationSegment,
  CreateAnnotationInput,
  CreateAnnotationLinkInput,
  NotePurgeResult,
  UpdateAnnotationInput
} from '@studianda/shared';
import {
  ANNOTATION_LINK_KINDS,
  annotationQuoteText,
  annotationSegmentsOf,
  isNormalizedAnnotationRect,
  mergeAnnotationSegments,
  readAnnotationSegments,
  writeAnnotationSegments
} from '@studianda/shared';
// origin 口径只有一份：批注行映射与创建共用笔记域导出的 normalizeContentOrigin，
// 不在这里复制第二份映射（notes.ts 已注明批注域复用该导出）。
import { normalizeContentOrigin } from './notes.js';
import { beginTransaction } from './transactions.js';

/**
 * 批注域（annotations 表 + note_asset_refs 中 source_kind='annotation' 的引用）。
 *
 * 从 store.ts 拆出的第四个域（前三个：store/projects.ts、store/note-assets.ts、
 * store/notes.ts）。承载批注的全部数据访问：按文献列列表/回收站、外部稳定键
 * （Zotero 导入去重与坐标升级）、页面几何更新、创建/更新/软删除/恢复/彻底删除，
 * 以及 schema 45 起的多段批注：合并两条、撤销合并、拆分多段。
 *
 * 拆分约定（与前三个域一致）：
 * - 纯函数 + 显式依赖注入：第一个参数是 SQLite 句柄 `db`，需要非 DB 依赖的函数再收
 *   `deps`；绝不接收 `Store` 实例，也绝不反向 import store.ts。
 * - 私有辅助（行映射 toAnnotation、行形状、SQL）随域一起搬进来，不反向引用
 *   store.ts 的私有成员。内容来源（origin）映射复用 notes.ts 的 normalizeContentOrigin，
 *   不复制第二份。
 * - Store 上的同名方法只剩一层薄委托，调用方与返回结构不变。
 * - 依赖方向固定为 annotations →（deps 回调）。本模块**不 import store/note-assets.ts**，
 *   资源引用同步 / 计数刷新 / 独占文件回收（以及引用图缓存失效）都由 Store 注入
 *   `AnnotationDomainDeps` 回调，因此不会出现 note-assets → annotations 的反向依赖。
 *
 * **多段批注（schema 45）的语义：**
 * - 一条批注 = 一条评论 + 一到多个原文区间（`segments`）。区间可以在同一页不连续，
 *   也可以跨页；`page / rects / quote` 是主区间/合并视图，写入时由段数据同步派生。
 * - 旧批注没有 `segments`：读取侧由 `page / rects / quote` 合成单段（见 shared 的
 *   `annotationSegmentsOf`），不需要回填、不改写旧行。
 * - 合并（`mergeAnnotations`）把源批注的段并入目标、正文按分隔线拼接，源批注软删除
 *   并记 `merged_into / merge_id`；合并记录保存目标批注合并前的快照，支持撤销
 *   （只能撤销该目标最近一次合并，避免快照叠加后回滚错顺序）。
 * - 拆分（`splitAnnotation`）把每一段拆成独立批注，原批注保留第一段；正文复制到每条，
 *   便于各自继续编辑。拆分是多段的逆操作，但不会自动合并回来。
 * - 彻底删除目标批注时把它合并进来的源批注恢复出回收站；彻底删除源批注时只删合并记录
 *   （目标保留并入的段，撤销入口消失）。
 *
 * **批注关系（schema 45，annotation_links）：**
 * - 两条批注之间的对称边（相关 / 互相支持 / 观点对立 / 同一主题）；from/to 按 id 字典序
 *   规范化，同一对批注的同一类型只存一条，查询时两个方向都算。
 * - 关系不进入批注正文，也不改 markdown：独立一张表；引用图构建时把它作为边加入。
 * - 合并前要求两条批注都没有关系（关系该挂到哪边没有唯一答案，静默改写会让图失真）；
 *   软删除期间关系隐藏（两端都未删除才返回），彻底删除批注时一并删掉。
 *
 * **事务不变量（改这里之前先读）：**
 * - 只读函数**自己不开事务**，既可直接调用，也可在调用方已打开的事务里执行：
 *   listAnnotations / getAnnotation / annotationExternalKeys / annotationExternalIndex。
 * - 单条写语句的函数同样**不开事务**：deleteAnnotation（UPDATE deleted=1）。
 * - setAnnotationGeometry 可能要同时写 rects 与 segments（单段批注），用 beginTransaction；
 *   多段批注不让 Zotero 坐标升级覆盖几何。
 * - createAnnotation / updateAnnotation / mergeAnnotations / undoAnnotationMerge /
 *   splitAnnotation / purgeAnnotation 跨 annotations（及 note_asset_refs / annotation_merges），
 *   **自己管理事务**（BEGIN IMMEDIATE / COMMIT / ROLLBACK），调用方不得再包一层。事务内顺序：
 *   写 annotations 行 → deps.syncNoteAssetRefs（它自己不 BEGIN，必须在**同一事务、同名
 *   db 连接**里执行，见 store/note-assets.ts 的 syncSource 约定）→ COMMIT。
 *   **引用图缓存失效必须在 COMMIT 之后**调用 deps.invalidateReferenceGraphCache，
 *   绝不放进事务。
 * - 创建/更新时的 segments 校验发生在 BEGIN 之前，错误文案与旧 rects 校验一致
 *   （「批注位置无效」）。
 */

/** 批注域真正需要的非 DB 依赖；由 Store（或直接调用本模块的测试）显式传入。 */
export interface AnnotationDomainDeps {
  /** 当前时间（ISO 文本），用于 annotations.created。默认与 Store 原来的 `new Date().toISOString()` 一致。 */
  now: () => string;
  /**
   * 同步一条批注的资源引用（note_asset_refs）。
   *
   * 由 Store 注入（实际实现是 note-assets 域的 syncSource）。**必须在调用方已打开的
   * 事务里、用同一个 db 连接执行**，它自己绝不 BEGIN/COMMIT：内容写入与 refs 同步
   * 必须同成同败（见 store/note-assets.ts 的事务不变量）。
   */
  syncNoteAssetRefs: (
    sourceKind: 'note' | 'annotation',
    sourceId: string,
    content: string
  ) => void;
  /** 彻底删除批注后重算资源引用计数（note-assets 域注入）。 */
  refreshAssetCounts: (assetIds: string[]) => void;
  /** 彻底删除批注后回收其独占图片资源（note-assets 域注入）。 */
  purgeAssetRecords: (assetIds: string[]) => NotePurgeResult;
  /** 批注写操作**提交后**失效引用图缓存（缓存仍由 Store 持有，用回调注入避免反向依赖）。 */
  invalidateReferenceGraphCache: () => void;
}

/** annotations 表读取用的原始行形状（创建后回读、单条读取共用）。 */
interface AnnotationRow {
  id: string;
  document_id: string;
  page: number;
  quote: string;
  content: string;
  rects: string;
  color: string;
  style: string;
  created: string;
  deleted: number;
  origin?: string | null;
  agent_name?: string | null;
  translation_anchor_id?: string | null;
  translation_revision_id?: string | null;
  translation_excerpt?: string | null;
  segments?: string | null;
  merged_into?: string | null;
  merge_id?: string | null;
}

/** 读取列只此一份：新增列时改这里，避免 list/get/回读三处漂移。 */
const ANNOTATION_COLUMNS = `id, document_id, page, quote, content, rects, color, style, created, deleted,
              origin, agent_name, translation_anchor_id, translation_revision_id, translation_excerpt,
              segments, merged_into, merge_id`;

/** annotation_merges 行形状（撤销合并时读目标快照）。 */
interface AnnotationMergeRow {
  id: string;
  document_id: string;
  target_id: string;
  source_id: string;
  target_before: string;
}

/** annotation_links 行形状。 */
interface AnnotationLinkRow {
  id: string;
  document_id: string;
  from_id: string;
  to_id: string;
  kind: string;
  note: string;
  created: string;
}

/** 合并前目标批注的快照：只含合并会改动的字段，撤销时原样写回。 */
interface AnnotationMergeSnapshot {
  page: number;
  rects: string;
  quote: string;
  segments: string;
  content: string;
  origin: 'user' | 'ai';
}

// ---------------------------------------------------------------------------
// 映射辅助（纯函数）
// ---------------------------------------------------------------------------

/**
 * 批注行 → AnnotationRecord。
 *
 * origin 复用笔记域的 normalizeContentOrigin：只认 `'ai'`，其余（含迁移前没有 origin
 * 列的老数据）一律 `'user'`，保证 notes / annotations 两个域的口径只有一份。
 */
function toAnnotation(row: AnnotationRow): AnnotationRecord {
  return {
    id: row.id,
    documentId: row.document_id,
    page: row.page,
    quote: row.quote ?? '',
    content: row.content ?? '',
    rects: row.rects ?? '',
    color: row.color ?? 'yellow',
    style: row.style ?? 'highlight',
    created: row.created ?? '',
    origin: normalizeContentOrigin(row.origin),
    agentName: row.agent_name || undefined,
    translationAnchorId: row.translation_anchor_id || undefined,
    translationRevisionId: row.translation_revision_id || undefined,
    translationExcerpt: row.translation_excerpt || undefined,
    segments: row.segments || undefined,
    mergedInto: row.merged_into || undefined,
    mergeId: row.merge_id || undefined
  };
}

/** 单条批注（可选包含回收站里的行）；不存在的 id 返回 null。只读，不开事务。 */
function readAnnotation(db: DatabaseSync, id: string, includeDeleted = false): AnnotationRecord | null {
  const row = db
    .prepare(
      `SELECT ${ANNOTATION_COLUMNS} FROM annotations WHERE id = ?${includeDeleted ? '' : ' AND deleted = 0'}`
    )
    .get(id) as AnnotationRow | undefined;
  return row ? toAnnotation(row) : null;
}

/**
 * 严格解析要写入的 segments：必须是非空、结构合法的区间数组，否则拒绝整条写入。
 * 与旧 rects 校验同一错误文案，界面不需要为多段单独处理错误。
 */
function writeSegmentsOf(raw: string): AnnotationSegment[] {
  const segments = readAnnotationSegments(raw);
  if (!segments || segments.length === 0) throw new Error('批注位置无效');
  return segments;
}

/**
 * 由段数据派生兼容视图：
 * - `page` 取第一段的页码（列表排序/旧接口按页工作）；
 * - `rects` 取第一段所在页的全部矩形（旧客户端/导出仍能画出这一页的标记）；
 * - `quote` 是各段原文用「……」拼接的展示文本（缺口如实标出，不伪造连续）。
 */
function mirrorOfSegments(segments: AnnotationSegment[]): {
  page: number;
  rects: string;
  quote: string;
} {
  const first = segments[0]!;
  const rects = segments
    .filter((segment) => segment.page === first.page)
    .flatMap((segment) => segment.rects);
  return {
    page: first.page,
    rects: JSON.stringify(rects),
    quote: annotationQuoteText(segments)
  };
}

/** 旧 rects 写入校验（与拆分前逐字一致）：JSON 必须是 0..1、左上/右下有序的矩形数组。 */
function assertValidLegacyRects(raw: string): void {
  if (!raw) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('批注位置无效');
  }
  if (!Array.isArray(parsed) || !parsed.every((rect) => isNormalizedAnnotationRect(rect))) {
    throw new Error('批注位置无效');
  }
}

/** 合并两条批注的正文：都非空时用水平线分隔，避免两条评论粘成一句看不懂的话。 */
function mergeAnnotationContent(target: string, source: string): string {
  const left = target.trim();
  const right = source.trim();
  if (!right) return target;
  if (!left) return source;
  return `${target}\n\n---\n\n${source}`;
}

/** 合并快照的严格解析：坏 JSON/结构不对都返回 null，撤销方据此报错而不是写坏数据。 */
function parseMergeSnapshot(raw: string): AnnotationMergeSnapshot | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const page = record.page;
  if (typeof page !== 'number' || !Number.isInteger(page) || page < 1) return null;
  const { rects, quote, segments, content } = record;
  if (typeof rects !== 'string' || typeof quote !== 'string') return null;
  if (typeof segments !== 'string' || typeof content !== 'string') return null;
  const origin = record.origin === 'ai' ? 'ai' : 'user';
  return { page, rects, quote, segments, content, origin };
}

// ---------------------------------------------------------------------------
// list / 外部稳定键 / 页面几何（读路径与单条 UPDATE，都不开事务）
// ---------------------------------------------------------------------------

/** 这篇文献里已写入过外部标识的批注 key（例如 Zotero annotation item key）。 */
export function annotationExternalKeys(db: DatabaseSync, documentId: string): Set<string> {
  const rows = db
    .prepare("SELECT external_key FROM annotations WHERE document_id = ? AND external_key <> ''")
    .all(documentId) as unknown as Array<{ external_key?: string }>;
  return new Set(rows.map((row) => String(row.external_key ?? '')));
}

/**
 * 按 external_key 索引这篇文献的批注（含已软删除的，保持"删除后不会重复导入"的既有语义），
 * 用于 Zotero 坐标升级：判断已导入的批注是否只有页级位置，并拿到它的 id 更新几何。
 * 不把 external_key 暴露进 AnnotationRecord（保持既有 API 形状）。
 */
export function annotationExternalIndex(
  db: DatabaseSync,
  documentId: string
): Map<string, { id: string; rects: string; style: string; deleted: boolean }> {
  const rows = db
    .prepare(
      `SELECT id, external_key, rects, style, deleted FROM annotations
       WHERE document_id = ? AND external_key <> ''`
    )
    .all(documentId) as unknown as Array<{
    id: string;
    external_key: string;
    rects: string | null;
    style: string | null;
    deleted: number | null;
  }>;
  const index = new Map<string, { id: string; rects: string; style: string; deleted: boolean }>();
  for (const row of rows) {
    const key = String(row.external_key ?? '');
    if (!key || index.has(key)) continue;
    index.set(key, {
      id: row.id,
      rects: row.rects ?? '',
      style: row.style ?? 'highlight',
      deleted: Number(row.deleted ?? 0) === 1
    });
  }
  return index;
}

/**
 * 只更新批注的页面几何（rects / style），保留用户改过的 content / color。
 * 用于把旧版 Zotero 页级批注升级为按坐标的高亮/下划线。
 *
 * 单段批注同时把段内矩形换成新坐标；**多段批注不动**：它的几何来自用户逐段选择，
 * 用一条 Zotero 坐标覆盖会把其他段丢掉。多段与合并批注本来也不参与页级升级。
 */
export function setAnnotationGeometry(
  db: DatabaseSync,
  id: string,
  input: { rects: string; style: string }
): void {
  const row = db
    .prepare('SELECT id, segments FROM annotations WHERE id = ? AND deleted = 0')
    .get(id) as { id?: string; segments?: string | null } | undefined;
  if (!row?.id) throw new Error('批注不存在');
  const stored = readAnnotationSegments(row.segments ?? '') ?? [];
  if (stored.length > 1) return;
  const transaction = beginTransaction(db);
  try {
    db.prepare('UPDATE annotations SET rects = ?, style = ? WHERE id = ? AND deleted = 0').run(
      input.rects,
      input.style,
      id
    );
    if (stored.length === 1) {
      // 段内矩形用严格解析后的坐标；坏坐标（空/不合法）不写，保持原段不变。
      const rects = (() => {
        try {
          const parsed = JSON.parse(input.rects) as unknown;
          if (!Array.isArray(parsed)) return null;
          if (!parsed.every((rect) => isNormalizedAnnotationRect(rect))) return null;
          return parsed as number[][];
        } catch {
          return null;
        }
      })();
      if (rects && rects.length > 0) {
        db.prepare('UPDATE annotations SET segments = ? WHERE id = ? AND deleted = 0').run(
          writeAnnotationSegments([{ ...stored[0]!, rects }]),
          id
        );
      }
    }
    transaction.commit();
  } catch (error) {
    transaction.rollback();
    throw error;
  }
}

/**
 * 按文献列出批注（默认不含回收站，trash=true 只列回收站里的）。
 * 排序与拆分前一致：page、created 升序。只读，不开事务。
 */
export function listAnnotations(
  db: DatabaseSync,
  documentId: string,
  trash = false
): AnnotationRecord[] {
  const rows = db
    .prepare(
      `SELECT ${ANNOTATION_COLUMNS}
       FROM annotations WHERE document_id = ? AND deleted = ? ORDER BY page, created`
    )
    .all(documentId, trash ? 1 : 0) as unknown as AnnotationRow[];
  return rows.map(toAnnotation);
}

/** 单条未删除批注；不存在或已删除返回 null。只读，不开事务。 */
export function getAnnotation(db: DatabaseSync, id: string): AnnotationRecord | null {
  return readAnnotation(db, id, false);
}

// ---------------------------------------------------------------------------
// write：创建 / 更新（内容与资源引用同成同败）
// ---------------------------------------------------------------------------

/**
 * 创建批注。
 *
 * 事务与顺序（与拆分前的 Store.createAnnotation 一致）：
 * 1. 事务之前：segments 严格校验（非空、页码/矩形合法）；只传旧字段时校验 rects。
 *    传了 segments 就以段为准派生 page/rects/quote（客户端不需要自己算镜像）。
 * 2. BEGIN IMMEDIATE 内：INSERT annotations → deps.syncNoteAssetRefs，任一步失败
 *    ROLLBACK，内容与 refs 同成同败。
 * 3. COMMIT 之后才回读记录，再 invalidateReferenceGraphCache。
 */
export function createAnnotation(
  db: DatabaseSync,
  deps: AnnotationDomainDeps,
  input: CreateAnnotationInput
): AnnotationRecord {
  let page = Math.max(1, Math.trunc(input.page));
  let rects = input.rects ?? '';
  let quote = input.quote ?? '';
  let segmentsText = '';
  if (input.segments !== undefined) {
    const segments = writeSegmentsOf(input.segments);
    const mirror = mirrorOfSegments(segments);
    page = mirror.page;
    rects = mirror.rects;
    quote = mirror.quote;
    segmentsText = writeAnnotationSegments(segments);
  } else {
    assertValidLegacyRects(rects);
  }
  const id = randomUUID();
  // 内容来源：AI 译文/识别结果由系统写入批注时显式传 'ai'；用户手工新建为 'user'。
  // 与 toAnnotation 共用同一个 normalizeContentOrigin 导出，不复制第二份映射。
  const origin = normalizeContentOrigin(input.origin);
  const agentName = String(input.agentName ?? '').trim().slice(0, 80);
  const transaction = beginTransaction(db);
  try {
    db.prepare(
      `INSERT INTO annotations
       (id, document_id, page, quote, content, rects, color, style, deleted, external_key, created,
        origin, agent_name, translation_anchor_id, translation_revision_id, translation_excerpt,
        segments)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.documentId,
      page,
      quote,
      input.content ?? '',
      rects,
      input.color ?? 'yellow',
      input.style ?? 'highlight',
      input.externalKey ?? '',
      deps.now(),
      origin,
      agentName,
      input.translationAnchorId ?? '',
      input.translationRevisionId ?? '',
      input.translationExcerpt ?? '',
      segmentsText
    );
    deps.syncNoteAssetRefs('annotation', id, input.content ?? '');
    transaction.commit();
  } catch (error) {
    transaction.rollback();
    throw error;
  }
  const annotation = readAnnotation(db, id, true);
  if (!annotation) throw new Error('批注保存失败');
  deps.invalidateReferenceGraphCache();
  return annotation;
}

/**
 * 更新批注（正文/颜色/样式/原文/多段区间）。
 *
 * 事务与顺序（与拆分前一致）：
 * 1. 先读现有行（判断单段 quote 同步、segments 清空等）；不存在直接返回 null。
 * 2. 事务之前构造字段与校验 segments；segments 与 quote 同时传时以 segments 为准
 *    （quote 是段数据的合并视图，不让两个来源互相覆盖）。
 * 3. BEGIN IMMEDIATE 内：UPDATE annotations → 回读 content → deps.syncNoteAssetRefs，
 *    失败整体 ROLLBACK。
 * 4. COMMIT 之后读回记录并 invalidateReferenceGraphCache。
 */
export function updateAnnotation(
  db: DatabaseSync,
  deps: AnnotationDomainDeps,
  id: string,
  input: UpdateAnnotationInput
): AnnotationRecord | null {
  const existing = readAnnotation(db, id, false);
  if (!existing) return null;
  const fields: string[] = [];
  const values: Array<string | number> = [];
  if (input.content != null) {
    fields.push('content = ?');
    values.push(input.content);
  }
  if (input.color != null) {
    fields.push('color = ?');
    values.push(input.color);
  }
  if (input.style != null) {
    fields.push('style = ?');
    values.push(input.style);
  }
  if (input.origin != null) {
    // 已标记的 AI 来源不可取消：SQL 层兜底，避免通过接口一键去标识。
    fields.push("origin = CASE WHEN origin = 'ai' THEN 'ai' ELSE ? END");
    values.push(normalizeContentOrigin(input.origin));
  }
  if (input.translationExcerpt != null) {
    fields.push('translation_excerpt = ?');
    values.push(input.translationExcerpt);
  }
  if (input.segments !== undefined) {
    // 传 segments 就以段为唯一真相：同步派生 page/rects/quote。空串 = 清掉段记录，
    // 保留现有 page/rects/quote（用于撤销合并/回退到旧单段形态）。
    const segments = readAnnotationSegments(input.segments);
    if (!segments) throw new Error('批注位置无效');
    if (segments.length > 0) {
      const mirror = mirrorOfSegments(segments);
      fields.push('page = ?', 'rects = ?', 'quote = ?', 'segments = ?');
      values.push(
        mirror.page,
        mirror.rects,
        mirror.quote,
        writeAnnotationSegments(segments)
      );
    } else {
      fields.push("segments = ''");
    }
  } else if (input.quote != null) {
    fields.push('quote = ?');
    values.push(input.quote);
    // 单段批注的 quote 就是段内原文（OCR 校对走这里）：同步进 segments，避免
    // 展示读 quote、导出读 segments 两个口径。多段时 quote 是合并视图，不反推，
    // 免得把某一段的原文改成整段拼接文本。
    const stored = readAnnotationSegments(existing.segments ?? '') ?? [];
    if (stored.length === 1) {
      fields.push('segments = ?');
      values.push(writeAnnotationSegments([{ ...stored[0]!, quote: input.quote }]));
    }
  }
  if (fields.length === 0) return existing;
  values.push(id);
  const transaction = beginTransaction(db);
  try {
    db.prepare(`UPDATE annotations SET ${fields.join(', ')} WHERE id = ? AND deleted = 0`).run(
      ...values
    );
    const current = db
      .prepare('SELECT content FROM annotations WHERE id = ? AND deleted = 0')
      .get(id) as { content?: string | null } | undefined;
    if (current) deps.syncNoteAssetRefs('annotation', id, current.content ?? '');
    transaction.commit();
  } catch (error) {
    transaction.rollback();
    throw error;
  }
  const annotation = getAnnotation(db, id);
  deps.invalidateReferenceGraphCache();
  return annotation;
}

// ---------------------------------------------------------------------------
// 多段批注：合并两条 / 撤销合并 / 拆分
// ---------------------------------------------------------------------------

/**
 * 把源批注并入目标批注。
 *
 * 语义：目标拿到两条的全部区间（同页按阅读顺序排序、完全重复的区间去重），正文用
 * `---` 分隔拼接；任一条是 AI 生成则结果仍标记 AI（AI 标识不可取消）。源批注软删除
 * 并记录 `merged_into / merge_id`，留在回收站；合并记录保存目标合并前的快照，供撤销。
 *
 * 事务：UPDATE 目标 → UPDATE 源（软删除）→ INSERT annotation_merges → 同步目标正文的
 * 资源引用 → COMMIT；之后失效引用图缓存。
 */
export function mergeAnnotations(
  db: DatabaseSync,
  deps: AnnotationDomainDeps,
  targetId: string,
  sourceId: string
): AnnotationMergeResult {
  const target = readAnnotation(db, targetId, false);
  const source = readAnnotation(db, sourceId, false);
  if (!target || !source) throw new Error('批注不存在');
  if (target.id === source.id) throw new Error('不能把批注并入自身');
  if (target.documentId !== source.documentId) throw new Error('只能合并同一篇文献里的批注');
  if (source.mergedInto) throw new Error('这条批注已经并入另一条批注');
  // 有关联批注的条目先要求解除关联：合并会把两条身份合成一条，关系边该挂到哪边
  // 没有唯一答案，静默改写会让关系图失真。
  if (annotationLinkCount(db, targetId) > 0 || annotationLinkCount(db, sourceId) > 0) {
    throw new Error('这条批注还有关联批注，请先解除关联再合并');
  }
  const segments = mergeAnnotationSegments(
    annotationSegmentsOf(target),
    annotationSegmentsOf(source)
  );
  if (segments.length === 0) throw new Error('两条批注都没有可合并的原文区间');
  const mirror = mirrorOfSegments(segments);
  const content = mergeAnnotationContent(target.content, source.content);
  const origin = target.origin === 'ai' || source.origin === 'ai' ? 'ai' : 'user';
  const mergeId = randomUUID();
  const before: AnnotationMergeSnapshot = {
    page: target.page,
    rects: target.rects,
    quote: target.quote,
    segments: target.segments ?? '',
    content: target.content,
    origin: target.origin === 'ai' ? 'ai' : 'user'
  };
  const transaction = beginTransaction(db);
  try {
    const targetChanges = db
      .prepare(
        `UPDATE annotations
         SET page = ?, rects = ?, quote = ?, content = ?, origin = ?, segments = ?
         WHERE id = ? AND deleted = 0`
      )
      .run(
        mirror.page,
        mirror.rects,
        mirror.quote,
        content,
        origin,
        writeAnnotationSegments(segments),
        targetId
      ).changes;
    if (Number(targetChanges) === 0) throw new Error('批注不存在');
    const sourceChanges = db
      .prepare(
        `UPDATE annotations SET deleted = 1, merged_into = ?, merge_id = ?
         WHERE id = ? AND deleted = 0`
      )
      .run(targetId, mergeId, sourceId).changes;
    if (Number(sourceChanges) === 0) throw new Error('批注不存在');
    db.prepare(
      `INSERT INTO annotation_merges(id, document_id, target_id, source_id, target_before, created)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      mergeId,
      target.documentId,
      targetId,
      sourceId,
      JSON.stringify(before),
      deps.now()
    );
    deps.syncNoteAssetRefs('annotation', targetId, content);
    transaction.commit();
  } catch (error) {
    transaction.rollback();
    throw error;
  }
  const mergedTarget = readAnnotation(db, targetId, false);
  const mergedSource = readAnnotation(db, sourceId, true);
  if (!mergedTarget || !mergedSource) throw new Error('合并结果读取失败');
  deps.invalidateReferenceGraphCache();
  return { mergeId, target: mergedTarget, source: mergedSource };
}

/**
 * 撤销一次合并：把目标批注恢复到合并前的快照，源批注移出回收站并清掉合并标记。
 *
 * 只允许撤销该目标**最近一次**合并：更早的快照是在中间状态上拍的，跳过后面几次
 * 合并直接回滚会丢段。撤销后目标重新变回合并前的区间与正文。
 */
export function undoAnnotationMerge(
  db: DatabaseSync,
  deps: AnnotationDomainDeps,
  mergeId: string
): AnnotationMergeUndoResult {
  const row = db
    .prepare(
      `SELECT id, document_id, target_id, source_id, target_before
       FROM annotation_merges WHERE id = ?`
    )
    .get(mergeId) as AnnotationMergeRow | undefined;
  if (!row?.id) throw new Error('合并记录不存在或已撤销');
  const latest = db
    .prepare('SELECT id FROM annotation_merges WHERE target_id = ? ORDER BY rowid DESC LIMIT 1')
    .get(row.target_id) as { id?: string } | undefined;
  if (latest?.id !== mergeId) throw new Error('只能撤销最近一次合并');
  const snapshot = parseMergeSnapshot(row.target_before);
  if (!snapshot) throw new Error('合并记录已损坏，无法撤销');
  const targetExists = db
    .prepare('SELECT id FROM annotations WHERE id = ?')
    .get(row.target_id) as { id?: string } | undefined;
  if (!targetExists?.id) throw new Error('目标批注不存在，无法撤销');
  const transaction = beginTransaction(db);
  try {
    db.prepare(
      `UPDATE annotations SET page = ?, rects = ?, quote = ?, segments = ?, content = ?, origin = ?
       WHERE id = ?`
    ).run(
      snapshot.page,
      snapshot.rects,
      snapshot.quote,
      snapshot.segments,
      snapshot.content,
      snapshot.origin,
      row.target_id
    );
    const sourceChanges = db
      .prepare(
        `UPDATE annotations SET deleted = 0, merged_into = '', merge_id = ''
         WHERE id = ?`
      )
      .run(row.source_id).changes;
    if (Number(sourceChanges) === 0) throw new Error('源批注不存在，无法撤销');
    db.prepare('DELETE FROM annotation_merges WHERE id = ?').run(mergeId);
    deps.syncNoteAssetRefs('annotation', row.target_id, snapshot.content);
    transaction.commit();
  } catch (error) {
    transaction.rollback();
    throw error;
  }
  const target = readAnnotation(db, row.target_id, true);
  const source = readAnnotation(db, row.source_id, true);
  if (!target || !source) throw new Error('撤销结果读取失败');
  deps.invalidateReferenceGraphCache();
  return { target, source };
}

/**
 * 把一条多段批注拆成多条独立批注：原批注保留第一段，其余每段一条新批注。
 *
 * 正文/颜色/样式/来源/译文绑定都复制到每条（拆分不丢评论，后续各条可分别编辑）；
 * external_key 不复制（一条 Zotero 批注只对应一行，复制会造成重复导入/坐标升级冲突）。
 * 含合并记录的批注先要求撤销合并，避免拆分后撤销时把段又塞回去、出现重复。
 */
export function splitAnnotation(
  db: DatabaseSync,
  deps: AnnotationDomainDeps,
  id: string
): AnnotationRecord[] {
  const annotation = readAnnotation(db, id, false);
  if (!annotation) throw new Error('批注不存在');
  const segments = annotationSegmentsOf(annotation);
  if (segments.length <= 1) throw new Error('这条批注只有一段，无需拆分');
  const mergeCount = db
    .prepare('SELECT COUNT(*) AS n FROM annotation_merges WHERE target_id = ?')
    .get(id) as { n?: number } | undefined;
  if (Number(mergeCount?.n ?? 0) > 0) throw new Error('这条批注包含合并记录，请先撤销合并再拆分');
  const first = segments[0]!;
  const extraIds = segments.slice(1).map(() => randomUUID());
  const transaction = beginTransaction(db);
  try {
    db.prepare(
      `UPDATE annotations SET page = ?, rects = ?, quote = ?, segments = ?
       WHERE id = ? AND deleted = 0`
    ).run(first.page, JSON.stringify(first.rects), first.quote, writeAnnotationSegments([first]), id);
    const insert = db.prepare(
      `INSERT INTO annotations
       (id, document_id, page, quote, content, rects, color, style, deleted, external_key, created,
        origin, agent_name, translation_anchor_id, translation_revision_id, translation_excerpt,
        segments)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, '', ?, ?, ?, ?, ?, ?, ?)`
    );
    segments.slice(1).forEach((segment, index) => {
      const newId = extraIds[index]!;
      insert.run(
        newId,
        annotation.documentId,
        segment.page,
        segment.quote,
        annotation.content,
        JSON.stringify(segment.rects),
        annotation.color,
        annotation.style,
        deps.now(),
        annotation.origin === 'ai' ? 'ai' : 'user',
        annotation.agentName ?? '',
        annotation.translationAnchorId ?? '',
        annotation.translationRevisionId ?? '',
        annotation.translationExcerpt ?? '',
        writeAnnotationSegments([segment])
      );
      deps.syncNoteAssetRefs('annotation', newId, annotation.content);
    });
    transaction.commit();
  } catch (error) {
    transaction.rollback();
    throw error;
  }
  const records = [id, ...extraIds]
    .map((annotationId) => readAnnotation(db, annotationId, true))
    .filter((record): record is AnnotationRecord => Boolean(record));
  deps.invalidateReferenceGraphCache();
  return records;
}

// ---------------------------------------------------------------------------
// 批注关系：两条批注之间的对称边（"相关 / 互相支持 / 观点对立 / 同一主题"）
// ---------------------------------------------------------------------------

function linkKindOf(value: unknown): AnnotationLinkKind {
  const kind = typeof value === 'string' ? value.trim() : '';
  if (!kind) return 'related';
  if (!(ANNOTATION_LINK_KINDS as readonly string[]).includes(kind)) {
    throw new Error('未知的关联类型');
  }
  return kind as AnnotationLinkKind;
}

/** 一条批注参与的关联数（合并前要确保没有关联，避免关系边语义被合并悄悄改写）。 */
function annotationLinkCount(db: DatabaseSync, id: string): number {
  const row = db
    .prepare('SELECT COUNT(*) AS n FROM annotation_links WHERE from_id = ? OR to_id = ?')
    .get(id, id) as { n?: number } | undefined;
  return Number(row?.n ?? 0);
}

function toAnnotationLink(row: AnnotationLinkRow): AnnotationLinkRecord {
  return {
    id: row.id,
    documentId: row.document_id,
    fromId: row.from_id,
    toId: row.to_id,
    kind: linkKindOf(row.kind),
    note: row.note ?? '',
    created: row.created ?? ''
  };
}

/**
 * 建立两条批注之间的关系。
 *
 * 关系对称：from/to 按 id 字典序规范化，同一对批注的同一类型只允许一条（两个方向
 * 各存一份会在界面和图里重复）。只允许同一篇文献、都未删除、且不是自身的批注。
 */
export function createAnnotationLink(
  db: DatabaseSync,
  deps: AnnotationDomainDeps,
  input: CreateAnnotationLinkInput
): AnnotationLinkRecord {
  const fromId = String(input.fromId ?? '').trim();
  const toId = String(input.toId ?? '').trim();
  if (!fromId || !toId) throw new Error('需要两条批注');
  if (fromId === toId) throw new Error('不能把批注关联到自身');
  const from = readAnnotation(db, fromId, false);
  const to = readAnnotation(db, toId, false);
  if (!from || !to) throw new Error('批注不存在');
  if (from.documentId !== to.documentId) throw new Error('只能关联同一篇文献里的批注');
  const kind = linkKindOf(input.kind);
  const note = String(input.note ?? '').trim().slice(0, 500);
  const [left, right] = fromId < toId ? [fromId, toId] : [toId, fromId];
  const existing = db
    .prepare(
      'SELECT id FROM annotation_links WHERE from_id = ? AND to_id = ? AND kind = ?'
    )
    .get(left, right, kind) as { id?: string } | undefined;
  if (existing?.id) throw new Error('这两条批注已经有这种关联');
  const id = randomUUID();
  const created = deps.now();
  db.prepare(
    `INSERT INTO annotation_links(id, document_id, from_id, to_id, kind, note, created)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, from.documentId, left, right, kind, note, created);
  deps.invalidateReferenceGraphCache();
  return {
    id,
    documentId: from.documentId,
    fromId: left,
    toId: right,
    kind,
    note,
    created
  };
}

/**
 * 这篇文献里的全部批注关系（两端都未删除才返回；软删除期间关系隐藏，恢复后重新出现）。
 * 排序与列表一致：新的在前。
 */
export function listAnnotationLinks(
  db: DatabaseSync,
  documentId: string
): AnnotationLinkRecord[] {
  const rows = db
    .prepare(
      `SELECT l.id AS id, l.document_id AS document_id, l.from_id AS from_id,
              l.to_id AS to_id, l.kind AS kind, l.note AS note, l.created AS created
       FROM annotation_links l
       JOIN annotations fa ON fa.id = l.from_id AND fa.deleted = 0
       JOIN annotations ta ON ta.id = l.to_id AND ta.deleted = 0
       WHERE l.document_id = ?
       ORDER BY l.created DESC, l.rowid DESC`
    )
    .all(documentId) as unknown as AnnotationLinkRow[];
  return rows.map(toAnnotationLink);
}

/** 解除一条批注关系；不存在时如实报错（用于并发删除后的界面刷新提示）。 */
export function deleteAnnotationLink(
  db: DatabaseSync,
  deps: AnnotationDomainDeps,
  id: string
): void {
  const changes = db.prepare('DELETE FROM annotation_links WHERE id = ?').run(id).changes;
  if (Number(changes) === 0) throw new Error('关联不存在');
  deps.invalidateReferenceGraphCache();
}

// ---------------------------------------------------------------------------
// trash：回收站（软删除/恢复）+ 彻底删除
// ---------------------------------------------------------------------------

/** 软删除（移入回收站）：单条 UPDATE，不开事务；不存在也不报错（与拆分前一致）。 */
export function deleteAnnotation(db: DatabaseSync, deps: AnnotationDomainDeps, id: string): void {
  db.prepare('UPDATE annotations SET deleted = 1 WHERE id = ?').run(id);
  deps.invalidateReferenceGraphCache();
}

/**
 * 从回收站恢复软删除的批注；refs 在软删除期间保留，恢复后无需重建。
 *
 * 被并入其他批注的源批注不能直接恢复：它已经软删除并留在回收站，直接恢复会出现
 * 两处内容相同的批注。必须先撤销合并（撤销后合并标记会被清掉）。
 */
export function restoreAnnotation(db: DatabaseSync, deps: AnnotationDomainDeps, id: string): void {
  const row = db
    .prepare('SELECT id, deleted, merged_into FROM annotations WHERE id = ?')
    .get(id) as { id?: string; deleted?: number; merged_into?: string | null } | undefined;
  if (!row?.id) throw new Error('批注不存在');
  if (Number(row.deleted ?? 0) !== 1) throw new Error('批注不在回收站');
  if (row.merged_into) throw new Error('这条批注已并入另一条批注，请先撤销合并');
  db.prepare('UPDATE annotations SET deleted = 0 WHERE id = ?').run(id);
  deps.invalidateReferenceGraphCache();
}

/**
 * 彻底删除批注（含回收站里的）+ 回收其独占图片资源；不存在的批注返回 404 语义。
 * annotations 只有软删除，这里才是真正的硬删除。
 *
 * 合并关系清理（同一事务）：删除目标批注时把它并入过的源批注恢复出回收站
 * （源批注内容仍在，目标被删掉后不该连带丢掉源）；删除源批注时只删合并记录，
 * 目标保留已并入的段，撤销入口消失。
 *
 * 事务边界：annotations 行、合并记录与 note_asset_refs 同成同败（一个事务）；
 * **COMMIT 之后**才经 deps 让 note-assets 重算计数、回收独占文件（先提交再删文件，
 * 文件失败不回滚数据库），最后失效引用图缓存。
 */
export function purgeAnnotation(
  db: DatabaseSync,
  deps: AnnotationDomainDeps,
  id: string
): NotePurgeResult {
  const row = db.prepare('SELECT id FROM annotations WHERE id = ?').get(id) as
    | { id?: string }
    | undefined;
  if (!row?.id) throw new Error('批注不存在');
  const affected = (
    db
      .prepare('SELECT asset_id FROM note_asset_refs WHERE source_kind = ? AND source_id = ?')
      .all('annotation', id) as unknown as Array<{ asset_id: string }>
  ).map((ref) => ref.asset_id);
  const mergedSources = (
    db
      .prepare('SELECT source_id FROM annotation_merges WHERE target_id = ?')
      .all(id) as unknown as Array<{ source_id?: string }>
  ).map((merge) => String(merge.source_id ?? ''))
    .filter((sourceId) => sourceId.length > 0);
  const transaction = beginTransaction(db);
  try {
    for (const sourceId of mergedSources) {
      db.prepare(
        `UPDATE annotations SET deleted = 0, merged_into = '', merge_id = '' WHERE id = ?`
      ).run(sourceId);
    }
    db.prepare('DELETE FROM annotation_merges WHERE target_id = ?').run(id);
    db.prepare('DELETE FROM annotation_merges WHERE source_id = ?').run(id);
    db.prepare('DELETE FROM annotation_links WHERE from_id = ? OR to_id = ?').run(id, id);
    db.prepare('DELETE FROM note_asset_refs WHERE source_kind = ? AND source_id = ?').run(
      'annotation',
      id
    );
    db.prepare('DELETE FROM annotations WHERE id = ?').run(id);
    transaction.commit();
  } catch (error) {
    transaction.rollback();
    throw error;
  }
  deps.refreshAssetCounts(affected);
  const purged = deps.purgeAssetRecords(affected);
  deps.invalidateReferenceGraphCache();
  return purged;
}
