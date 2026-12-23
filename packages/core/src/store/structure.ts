import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type {
  StructureBoundary,
  StructureAnchorRef,
  StructureDiff,
  StructureDiffRow,
  StructureLibraryOverview,
  StructureModelSummary,
  StructureOutline,
  StructurePendingItem,
  StructureReportDetail,
  StructureReportStatus,
  StructureReportSummary,
  StructureScoreRow,
  StructureSearchHit,
  StructureSearchKind,
  StructureSearchResult,
  StructureSlotRow
} from '@studianda/shared';
import { withTransaction } from './transactions.js';

/**
 * 论文结构建模域（schema_version 49）。
 *
 * 权威口径（混合权威不变量；现状见 dev-notes/roadmap/ROADMAP.md §1.8，旧设计稿已归档）：
 * - 篇目（`structure/篇目/*.md`）与写作模型（`structure/写作模型/*.md`）**文件为权威**，
 *   文件头部是 YAML front matter（机器可读索引字段）+ 正文（人读）。表里的行是派生索引，
 *   删掉之后 `reindex` 能从文件完整重建。
 * - 标签库 / 类型库 / 闭包映射 / 锚点**表为权威**，同名 markdown 是单向渲染的镜像，
 *   改镜像不会改库（下次 reindex 覆盖）。
 * - `needs_review` 是 agent 拆解产出的待审态：不进检索、不进建模取样。
 *
 * 事务：写操作自己开（走 withTransaction，可嵌套），调用方不要再包一层。
 */

/** 结构库根目录（相对 dataDir）。 */
export const STRUCTURE_DIR = 'structure';
const REPORT_DIR = '篇目';
const MODEL_DIR = '写作模型';
const ANCHOR_DIR = '锚点样本';
const TAG_MIRROR = '标签库.md';
const TYPE_MIRROR = '类型库.md';
const MAP_MIRROR = '闭包映射表.md';

/** 篇目文件名只允许字母/数字/汉字/下划线/连字符，挡住 `..` 与路径分隔符。 */
const SLUG_RE = /^[\p{L}\p{N}_-]+$/u;

type Scalar = string | string[] | number | boolean;
type FrontMatter = Record<string, Scalar>;

function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
}

export function structureRoot(dataDir: string): string {
  return join(dataDir, STRUCTURE_DIR);
}

/** 写一篇篇目的入参（由拆解管线渲染好 markdown 后交进来）。 */
export interface StructureReportWriteInput {
  slug: string;
  documentId: string;
  title: string;
  authors: string;
  year: string;
  venue: string;
  boundary: StructureBoundary;
  status: StructureReportStatus;
  lowDecomposability: boolean;
  articleScore: number | null;
  slotCount: number;
  revision: string;
  parserVersion: string;
  origin: 'agent' | 'user';
  agentName: string;
  generatedOn: string;
  tags: string[];
  /** 该篇宣告的新类型名（空串 = 没有宣告）；类型裁决的候选来源。 */
  newType?: string;
  /** 渲染好的文件全文（含 front matter 与显式 AI 标识）。 */
  markdown: string;
  /**
   * 替换重拆时旧记录的 slug：校验通过后由服务端删除旧记录再写新记录。
   * 与 `slug` 相同表示覆盖同一篇；不同表示标题/作者变了、文件名也要跟着变。
   */
  replaceSlug?: string;
}

/**
 * 唯一写闸：同 slug / 同一文献已有生效记录时**一个字节都不写**。
 *
 * 冲突返回 `{ stage: 'conflict' }`，调用方按终态处理（不重试、不覆盖）。
 */
export function saveReport(
  db: DatabaseSync,
  dataDir: string,
  input: StructureReportWriteInput
): { stage: 'committed' | 'conflict'; reason?: 'same_slug' | 'document_exists' } {
  if (!SLUG_RE.test(input.slug)) return { stage: 'conflict', reason: 'same_slug' };
  const replaceSlug =
    input.replaceSlug && SLUG_RE.test(input.replaceSlug) && input.replaceSlug !== input.slug
      ? input.replaceSlug
      : '';
  const file = reportFile(dataDir, input.slug);
  // 覆盖同一篇时允许临时文件直接顶掉旧文件；换 slug 时先清掉旧记录，
  // 否则 document_exists 会把它自己当成冲突。
  if (existsSync(file) && input.replaceSlug !== input.slug) return { stage: 'conflict', reason: 'same_slug' };
  if (input.documentId) {
    const existing = db
      .prepare("SELECT slug FROM structure_reports WHERE document_id = ? AND status = 'ok' LIMIT 1")
      .get(input.documentId) as { slug?: string } | undefined;
    if (existing?.slug && existing.slug !== input.replaceSlug) {
      return { stage: 'conflict', reason: 'document_exists' };
    }
  }

  return withTransaction(db, () => {
    if (replaceSlug) {
      rmSync(reportFile(dataDir, replaceSlug), { force: true });
      db.prepare('DELETE FROM structure_reports WHERE slug = ?').run(replaceSlug);
      db.prepare('DELETE FROM structure_fts WHERE slug = ?').run(replaceSlug);
    }
    ensureDir(dirname(file));
    const temporary = file + '.tmp';
    writeFileSync(temporary, input.markdown, 'utf8');
    renameSync(temporary, file);

    db.prepare(
      `INSERT INTO structure_reports(
        slug, document_id, title, authors, year, venue, boundary, status, low_decomposability,
        article_score, slot_count, revision, parser_version, origin, agent_name, generated_on, tags, new_type, file_stamp, updated
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(slug) DO UPDATE SET
        document_id=excluded.document_id, title=excluded.title, authors=excluded.authors, year=excluded.year,
        venue=excluded.venue, boundary=excluded.boundary, status=excluded.status,
        low_decomposability=excluded.low_decomposability, article_score=excluded.article_score,
        slot_count=excluded.slot_count, revision=excluded.revision, parser_version=excluded.parser_version,
        origin=excluded.origin, agent_name=excluded.agent_name, generated_on=excluded.generated_on,
        tags=excluded.tags, new_type=excluded.new_type, file_stamp=excluded.file_stamp, updated=CURRENT_TIMESTAMP`
    ).run(
      input.slug,
      input.documentId,
      input.title,
      input.authors,
      input.year,
      input.venue,
      input.boundary,
      input.status,
      input.lowDecomposability ? 1 : 0,
      input.articleScore,
      input.slotCount,
      input.revision,
      input.parserVersion,
      input.origin,
      input.agentName,
      input.generatedOn,
      JSON.stringify(input.tags),
      input.newType ?? '',
      stampOf(input.markdown)
    );

    const insertTag = db.prepare(
      `INSERT INTO structure_tags(label, first_report, first_on, action, status)
       VALUES (?, ?, ?, '', 'active')
       ON CONFLICT(label) DO NOTHING`
    );
    for (const tag of input.tags) {
      insertTag.run(tag, input.slug, input.generatedOn);
    }

    db.prepare('DELETE FROM structure_fts WHERE slug = ?').run(input.slug);
    // 只有生效记录进检索索引：待审记录不能当定论被搜到。
    if (input.status === 'ok') {
      const lines = input.markdown.split(/\r?\n/);
      db.prepare('INSERT INTO structure_fts(slug, kind, path, head, body) VALUES (?, ?, ?, ?, ?)').run(
        input.slug,
        'report',
        `${STRUCTURE_DIR}/${REPORT_DIR}/${input.slug}.md`,
        lines.slice(0, HEAD_LINES).join('\n'),
        lines.slice(HEAD_LINES).join('\n')
      );
    }

    // 同一篇文献之前失败的待办在成功后清掉（同 source 只留最新）。
    if (input.documentId) db.prepare('DELETE FROM structure_pending WHERE source = ?').run(input.documentId);

    renderMirrors(db, dataDir);
    return { stage: 'committed' as const };
  });
}

/** 写一篇写作模型的入参（正文由建模链渲染）。 */
export interface StructureModelWriteInput {
  typeName: string;
  kind: 'type' | 'tactic';
  /** 模型正文（markdown；front matter 由这里生成）。 */
  body: string;
  sampleSize: number;
  sampleSlugs: string[];
  generatedOn: string;
  fingerprint?: string;
  confidenceBasis?: string;
  scoreGrouping?: string;
}

function modelFileName(typeName: string, kind: 'type' | 'tactic', version: number): string {
  const base =
    (kind === 'tactic' ? `战术-${typeName}` : typeName)
      .replace(/[^\p{L}\p{N}-]+/gu, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'model';
  return `${base}-${kind}-v${version}.md`;
}

/**
 * 写作模型：**版本只增不改**。
 *
 * 同一 (类型, 类别) 下版本号取 max+1；历史文件不覆盖，方便对照"模型是怎么长出来的"。
 */
export function saveModel(
  db: DatabaseSync,
  dataDir: string,
  input: StructureModelWriteInput
): { id: string; version: number } {
  const typeName = input.typeName.trim();
  if (!typeName) throw new Error('typeName 不能为空');
  if (input.body.trim().length < 100) throw new Error('模型正文至少 100 字（空模型没有意义）');
  if (input.sampleSize < 1) throw new Error('sampleSize 至少为 1');

  return withTransaction(db, () => {
    const row = db
      .prepare('SELECT MAX(version) AS v FROM structure_models WHERE type_name = ? AND kind = ?')
      .get(typeName, input.kind) as { v?: number } | undefined;
    const version = Number(row?.v ?? 0) + 1;
    const fileName = modelFileName(typeName, input.kind, version);
    const id = fileName.slice(0, -3);
    const dir = join(structureRoot(dataDir), MODEL_DIR);
    ensureDir(dir);
    const relative = `${STRUCTURE_DIR}/${MODEL_DIR}/${fileName}`;

    const frontMatter = [
      '---',
      `id: ${id}`,
      `typeName: ${typeName.replace(/[\r\n]+/g, ' ')}`,
      `kind: ${input.kind}`,
      `version: ${version}`,
      `sampleSize: ${input.sampleSize}`,
      `samples: [${input.sampleSlugs.map((slug) => slug.replace(/[,[\]]/g, '·')).join(', ')}]`,
      `generatedOn: ${input.generatedOn}`,
      `fingerprint: ${(input.fingerprint ?? '').replace(/[\r\n]+/g, ' ')}`,
      `confidenceBasis: ${(input.confidenceBasis ?? '').replace(/[\r\n]+/g, ' ')}`,
      `scoreGrouping: ${(input.scoreGrouping ?? '').replace(/[\r\n]+/g, ' ')}`,
      'ai: true',
      '---'
    ].join('\n');
    const banner =
      '> **AI 生成内容**：本模型由模型归纳生成（' +
      input.generatedOn +
      '，样本 ' +
      input.sampleSize +
      ' 篇）。条目里的「位置」来自各篇自己的章节结构，跨篇可比性由类型归并承担；引文为原文摘录。';
    const markdown = `${frontMatter}\n\n${banner}\n\n${input.body.trim()}\n`;

    writeFileSync(join(dir, fileName), markdown, 'utf8');
    db.prepare(
      'INSERT INTO structure_models(id, type_name, kind, version, path, sample_size, generated_on) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(id, typeName, input.kind, version, relative, input.sampleSize, input.generatedOn);

    return { id, version };
  });
}

/** 读一篇写作模型的正文（页面预览用）。 */
export function readModel(dataDir: string, id: string): { id: string; content: string; path: string } | null {
  if (!SLUG_RE.test(id)) return null;
  const dir = join(structureRoot(dataDir), MODEL_DIR);
  if (!existsSync(dir)) return null;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.md') || name.slice(0, -3) !== id) continue;
    return { id, content: readFileSync(join(dir, name), 'utf8'), path: `${STRUCTURE_DIR}/${MODEL_DIR}/${name}` };
  }
  return null;
}

/** 删除一个写作模型版本（文件 + 索引）。版本只增不改，删除是唯一的“改”。 */
export function deleteModel(db: DatabaseSync, dataDir: string, id: string): boolean {
  if (!SLUG_RE.test(id)) return false;
  const dir = join(structureRoot(dataDir), MODEL_DIR);
  const file = join(dir, `${id}.md`);
  if (!existsSync(file)) return false;
  return withTransaction(db, () => {
    rmSync(file, { force: true });
    db.prepare('DELETE FROM structure_models WHERE id = ?').run(id);
    return true;
  });
}

/** 删除一篇篇目（页面「驳回」用：文件 + 索引一起清，等同撤销）。 */
export function deleteReport(db: DatabaseSync, dataDir: string, slug: string): boolean {
  if (!SLUG_RE.test(slug)) return false;
  const file = reportFile(dataDir, slug);
  if (!existsSync(file)) return false;
  return withTransaction(db, () => {
    rmSync(file, { force: true });
    db.prepare('DELETE FROM structure_reports WHERE slug = ?').run(slug);
    db.prepare('DELETE FROM structure_fts WHERE slug = ?').run(slug);
    return true;
  });
}

/**
 * 待审通过 / 退回：只改状态，不改正文。
 * `needs_review` 不进 FTS（模型不能把候选当定论），通过时才补索引行。
 */
export function setReportStatus(
  db: DatabaseSync,
  dataDir: string,
  slug: string,
  status: 'ok' | 'needs_review'
): boolean {
  const report = readReport(dataDir, slug);
  if (!report) return false;
  return withTransaction(db, () => {
    const file = reportFile(dataDir, slug);
    const next = report.content.replace(/^status:.*$/m, `status: ${status}`);
    writeFileSync(file, next, 'utf8');
    db.prepare('UPDATE structure_reports SET status = ?, file_stamp = ?, updated = CURRENT_TIMESTAMP WHERE slug = ?').run(
      status,
      stampOf(next),
      slug
    );
    db.prepare('DELETE FROM structure_fts WHERE slug = ?').run(slug);
    if (status === 'ok') {
      const lines = next.split(/\r?\n/);
      db.prepare('INSERT INTO structure_fts(slug, kind, path, head, body) VALUES (?, ?, ?, ?, ?)').run(
        slug,
        'report',
        `${STRUCTURE_DIR}/${REPORT_DIR}/${slug}.md`,
        lines.slice(0, HEAD_LINES).join('\n'),
        lines.slice(HEAD_LINES).join('\n')
      );
    }
    return true;
  });
}

/**
 * 库主在篇目详情里人工校准篇级评分。
 *
 * 篇目文件仍是权威：同时改 front matter（articleScore / articleScoreSource /
 * articleScoreNote）与正文三层评分表的 article 行，避免页面显示分数和理由对不上。
 */
export function setReportArticleScore(
  db: DatabaseSync,
  dataDir: string,
  slug: string,
  score: number,
  note: string
): { articleScore: number } | null {
  if (!SLUG_RE.test(slug)) return null;
  if (!Number.isInteger(score) || score < 1 || score > 10) {
    throw new Error('篇级评分必须是 1–10 的整数');
  }
  const file = reportFile(dataDir, slug);
  if (!existsSync(file)) return null;
  const cleanNote = note.replace(/[\r\n]+/g, ' ').trim().slice(0, 200);

  return withTransaction(db, () => {
    let raw = readFileSync(file, 'utf8');
    const setKey = (key: string, value: string): void => {
      const pattern = new RegExp(`^${key}:.*$`, 'm');
      if (pattern.test(raw)) {
        raw = raw.replace(pattern, `${key}: ${value}`);
        return;
      }
      const close = raw.indexOf('\n---', 3);
      if (close > 0) raw = raw.slice(0, close) + `\n${key}: ${value}` + raw.slice(close);
    };
    setKey('articleScore', String(score));
    setKey('articleScoreSource', 'user');
    setKey('articleScoreNote', cleanNote);

    // 正文里若有 article 行，同步分数并把校准理由附在原理由后面。
    const articleRow = /^(\|\s*article\s*\|[^|]*\|)([^|]*)\|([^|]*)\|/m.exec(raw);
    if (articleRow) {
      const rationale = (articleRow[3] ?? '').replace(/（人工校准[^）]*）\s*$/u, '').trim();
      const suffix = `（人工校准${cleanNote ? `：${cleanNote.replace(/\|/g, '\\|')}` : ''}）`;
      raw = raw.replace(articleRow[0], () =>
        `${articleRow[1]} ${score} | ${rationale}${suffix} |`
      );
    }

    writeFileSync(file, raw, 'utf8');
    db.prepare(
      'UPDATE structure_reports SET article_score = ?, file_stamp = ?, updated = CURRENT_TIMESTAMP WHERE slug = ?'
    ).run(score, stampOf(raw), slug);

    db.prepare('DELETE FROM structure_fts WHERE slug = ?').run(slug);
    const report = parseReport(raw, slug);
    if (report.status === 'ok') {
      const lines = raw.split(/\r?\n/);
      db.prepare('INSERT INTO structure_fts(slug, kind, path, head, body) VALUES (?, ?, ?, ?, ?)').run(
        slug,
        'report',
        `${STRUCTURE_DIR}/${REPORT_DIR}/${slug}.md`,
        lines.slice(0, HEAD_LINES).join('\n'),
        lines.slice(HEAD_LINES).join('\n')
      );
    }
    return { articleScore: score };
  });
}

/** 失败待办：同 source 只留最新（attempts 自增），最多留 10 条。 */
export function recordFailure(
  db: DatabaseSync,
  input: { source: string; stage: string; error: string; payload?: string }
): string {
  return withTransaction(db, () => {
    const payload = input.payload ?? '';
    const existing = db
      .prepare('SELECT id, attempts FROM structure_pending WHERE source = ? LIMIT 1')
      .get(input.source) as { id?: string; attempts?: number } | undefined;
    if (existing?.id) {
      db.prepare(
        'UPDATE structure_pending SET stage = ?, error = ?, payload = ?, attempts = ?, updated = CURRENT_TIMESTAMP WHERE id = ?'
      ).run(input.stage, input.error, payload, Number(existing.attempts ?? 0) + 1, existing.id);
      return existing.id;
    }
    const id = randomUUID();
    db.prepare(
      'INSERT INTO structure_pending(id, source, stage, error, payload, attempts) VALUES (?, ?, ?, ?, ?, 1)'
    ).run(id, input.source, input.stage, input.error, payload);
    db.prepare(
      'DELETE FROM structure_pending WHERE id NOT IN (SELECT id FROM structure_pending ORDER BY updated DESC LIMIT 10)'
    ).run();
    return id;
  });
}

export function reportFile(dataDir: string, slug: string): string {
  return join(structureRoot(dataDir), REPORT_DIR, `${slug}.md`);
}

function stripQuotes(value: string): string {
  if (value.length < 2) return value;
  const first = value.charAt(0);
  const last = value.charAt(value.length - 1);
  if ((first === '"' || first === "'") && last === first) return value.slice(1, -1);
  return value;
}

function parseScalar(raw: string): Scalar {
  const value = raw.trim();
  if (!value) return '';
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return Number(value);
  if (value.startsWith('[') && value.endsWith(']')) {
    return value
      .slice(1, -1)
      .split(',')
      .map((item) => stripQuotes(item.trim()))
      .filter(Boolean);
  }
  return stripQuotes(value);
}

/**
 * 解析篇目/模型文件：只认 `---` 包起来的简单 front matter（key: value），
 * 不做完整 YAML —— 嵌套结构一律由正文承载，避免解析器变成半个 YAML 实现。
 */
export function parseFrontMatter(raw: string): { meta: FrontMatter; body: string; bodyStartLine: number } {
  const lines = raw.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return { meta: {}, body: raw, bodyStartLine: 1 };
  const meta: FrontMatter = {};
  let index = 1;
  while (index < lines.length && (lines[index] ?? '').trim() !== '---') {
    const match = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(lines[index] ?? '');
    if (match && match[1] !== undefined && match[2] !== undefined) meta[match[1]] = parseScalar(match[2]);
    index += 1;
  }
  const bodyStartLine = Math.min(index + 1, lines.length);
  return { meta, body: lines.slice(bodyStartLine).join('\n'), bodyStartLine };
}

function textOf(meta: FrontMatter, key: string): string {
  const value = meta[key];
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.join('、');
  return '';
}

function tagsOf(meta: FrontMatter): string[] {
  const value = meta.tags;
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean);
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(/[、,，]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function statusOf(meta: FrontMatter): StructureReportStatus {
  const value = textOf(meta, 'status');
  return value === 'needs_review' || value === 'stale' ? value : 'ok';
}

function boundaryOf(meta: FrontMatter): StructureBoundary {
  const value = textOf(meta, 'boundary');
  return value === 'collection' || value === 'volume_chapter' ? value : 'single';
}

function scoreOf(meta: FrontMatter): number | null {
  const value = meta.articleScore;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Number(textOf(meta, 'articleScore'));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function stampOf(raw: string): string {
  return createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

/** 解析正文末尾的机器锚点注释（`<!-- structure-anchors: [...] -->`）。 */
export function parseAnchors(content: string): StructureAnchorRef[] {
  const match = /<!--\s*structure-anchors:\s*(\[[\s\S]*?\])\s*-->/.exec(content);
  if (!match || !match[1]) return [];
  try {
    const parsed: unknown = JSON.parse(match[1]);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => {
        const record = (item ?? {}) as Record<string, unknown>;
        const blockId = typeof record.blockId === 'string' ? record.blockId : '';
        return {
          slot: Number(record.slot ?? 0) || 0,
          blockId,
          hash: typeof record.hash === 'string' ? record.hash : '',
          ...(typeof record.page === 'number' ? { page: record.page } : {})
        };
      })
      .filter((anchor) => anchor.blockId);
  } catch {
    // 注释被手改坏时按"没有锚点"处理，不影响正文解析。
    return [];
  }
}

/** 把篇目文件解析成索引行 + 全文；文件缺字段时给安全默认值。 */
export function parseReport(raw: string, slug: string): StructureReportDetail {
  const { meta } = parseFrontMatter(raw);
  const fileStamp = stampOf(raw);
  return {
    slug: textOf(meta, 'slug') || slug,
    documentId: textOf(meta, 'documentId'),
    title: textOf(meta, 'title') || slug,
    authors: textOf(meta, 'authors'),
    year: textOf(meta, 'year'),
    venue: textOf(meta, 'venue'),
    boundary: boundaryOf(meta),
    status: statusOf(meta),
    lowDecomposability: meta.lowDecomposability === true,
    articleScore: scoreOf(meta),
    articleScoreSource: textOf(meta, 'articleScoreSource') === 'user' ? 'user' : 'ai',
    ...(textOf(meta, 'articleScoreNote') ? { articleScoreNote: textOf(meta, 'articleScoreNote') } : {}),
    slotCount: Number(textOf(meta, 'slotCount')) || 0,
    revision: textOf(meta, 'revision'),
    parserVersion: textOf(meta, 'parserVersion'),
    origin: textOf(meta, 'origin') === 'user' ? 'user' : 'agent',
    agentName: textOf(meta, 'agentName'),
    generatedOn: textOf(meta, 'generatedOn'),
    tags: tagsOf(meta),
    ...(textOf(meta, 'newType') ? { newType: textOf(meta, 'newType') } : {}),
    anchors: parseAnchors(raw),
    content: raw,
    path: `${STRUCTURE_DIR}/${REPORT_DIR}/${slug}.md`,
    fileStamp
  };
}

function listMarkdown(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.md') && !name.startsWith('_'))
    .sort();
}

/** 扫描全部篇目文件（不读表；表只是缓存）。 */
export function listReports(dataDir: string): StructureReportDetail[] {
  const dir = join(structureRoot(dataDir), REPORT_DIR);
  const reports: StructureReportDetail[] = [];
  for (const name of listMarkdown(dir)) {
    const slug = name.slice(0, -3);
    try {
      const raw = readFileSync(join(dir, name), 'utf8');
      reports.push(parseReport(raw, slug));
    } catch {
      // 单个文件读失败不影响列表：坏文件由 reindex 的计数体现，不在列表里伪造行。
    }
  }
  return reports.sort((a, b) => (b.generatedOn || '').localeCompare(a.generatedOn || '') || a.slug.localeCompare(b.slug));
}

export function readReport(dataDir: string, slug: string): StructureReportDetail | null {
  if (!SLUG_RE.test(slug)) return null;
  const file = reportFile(dataDir, slug);
  if (!existsSync(file)) return null;
  try {
    return parseReport(readFileSync(file, 'utf8'), slug);
  } catch {
    return null;
  }
}

export function listModels(
  db: DatabaseSync,
  dataDir: string,
  typeName?: string
): StructureModelSummary[] {
  const rows = (
    typeName
      ? db.prepare(
          'SELECT id, type_name, kind, version, sample_size, generated_on, path FROM structure_models WHERE type_name = ? ORDER BY type_name, kind, version DESC'
        ).all(typeName)
      : db.prepare(
          'SELECT id, type_name, kind, version, sample_size, generated_on, path FROM structure_models ORDER BY type_name, kind, version DESC'
        ).all()
  ) as Array<Record<string, unknown>>;
  return rows.map((row) => {
    const relative = String(row.path ?? '');
    let fingerprint = '';
    let sampleSlugs: string[] = [];
    try {
      // fingerprint 不在表里：以模型文件 front matter 为准（旧库/导入模型也能读到）。
      const raw = readFileSync(join(dataDir, relative), 'utf8');
      fingerprint = /^fingerprint:\s*(.*)$/m.exec(raw)?.[1]?.trim() ?? '';
      const samples = /^samples:\s*\[(.*)\]\s*$/m.exec(raw)?.[1] ?? '';
      sampleSlugs = samples
        .split(',')
        .map((slug) => slug.trim())
        .filter(Boolean);
    } catch {
      // 文件缺失时留空，页面会显示“无法判断样本是否变化”。
    }
    return {
      id: String(row.id ?? ''),
      typeName: String(row.type_name ?? ''),
      kind: row.kind === 'tactic' ? 'tactic' : 'type',
      version: Number(row.version ?? 0),
      sampleSize: Number(row.sample_size ?? 0),
      generatedOn: String(row.generated_on ?? ''),
      ...(fingerprint ? { fingerprint } : {}),
      ...(sampleSlugs.length > 0 ? { sampleSlugs } : {}),
      path: relative
    };
  });
}

export function listPending(db: DatabaseSync): StructurePendingItem[] {
  prunePending(db);
  const rows = db
    .prepare('SELECT id, source, stage, error, attempts, updated FROM structure_pending ORDER BY updated DESC LIMIT 50')
    .all() as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: String(row.id ?? ''),
    source: String(row.source ?? ''),
    stage: String(row.stage ?? ''),
    error: String(row.error ?? ''),
    attempts: Number(row.attempts ?? 0),
    updated: String(row.updated ?? '')
  }));
}

function countRows(db: DatabaseSync, sql: string): number {
  const row = db.prepare(sql).get() as { n?: number } | undefined;
  return Number(row?.n ?? 0);
}

export function overview(db: DatabaseSync, dataDir: string): StructureLibraryOverview {
  prunePending(db);
  const reports = listReports(dataDir);
  const byStatus: Record<StructureReportStatus, number> = { ok: 0, needs_review: 0, stale: 0 };
  for (const report of reports) byStatus[report.status] += 1;
  return {
    reports: reports.length,
    byStatus,
    models: countRows(db, 'SELECT COUNT(*) AS n FROM structure_models'),
    anchors: countRows(db, 'SELECT COUNT(*) AS n FROM structure_anchors'),
    tags: countRows(
      db,
      "SELECT COUNT(*) AS n FROM structure_tags WHERE TRIM(label) <> '' AND LOWER(TRIM(label)) NOT IN ('无','無','（无）','（無）','(无)','(無)','无标签','未标注','未分类','none','null','undefined','n/a','-','—')"
    ),
    types: countRows(
      db,
      "SELECT COUNT(*) AS n FROM structure_types WHERE TRIM(name) <> '' AND LOWER(TRIM(name)) NOT IN ('无','無','（无）','（無）','(无)','(無)','无标签','未标注','未分类','none','null','undefined','n/a','-','—')"
    ),
    pending: countRows(db, 'SELECT COUNT(*) AS n FROM structure_pending')
  };
}

/**
 * 诊断用：`structure_fts` 的当前行数。
 *
 * 这张表由 saveReport / reindex / setReportStatus / deleteReport 维护，但 **search 不查询它**
 * （P1 直接扫文件）。留着是为了将来切 FTS/向量时不用迁移；这个计数只在测试与诊断里用。
 */
export function ftsCount(db: DatabaseSync): number {
  return countRows(db, 'SELECT COUNT(*) AS n FROM structure_fts');
}

/** 把一条文本切成检索词：空白与中英文逗号/顿号/分号。 */
export function tokenize(query: string): string[] {
  return query
    .split(/[\s、，,;；]+/)
    .map((token) => token.trim())
    .filter(Boolean);
}

const MAX_HITS_PER_FILE = 5;
const MAX_HIT_CHARS = 160;
/** 头部增益只看前 40 行（front matter + 元信息区）。 */
const HEAD_LINES = 40;
const HEAD_BOOST = 2;

interface ScanResult {
  score: number;
  hits: Array<{ line: number; text: string }>;
}

/**
 * 行级命中 + 头部标签桥（照搬原插件的设计）：
 * - 每行命中一个检索词 +1；
 * - 前 40 行的「标签 / 类型 / 关联标签」字段值与检索词互为子串时每处 +2，
 *   让"正文里没有该词、但标签写了"的记录也能被查到（标签是查询词与正文用词之间的同义枢纽）。
 */
function scanText(raw: string, tokens: string[], headBoost: boolean): ScanResult {
  const lines = raw.split(/\r?\n/);
  const lowerTokens = tokens.map((token) => token.toLowerCase());
  let score = 0;
  const hits: Array<{ line: number; text: string }> = [];
  const hitLines = new Set<number>();

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (!line.trim()) continue;
    const lower = line.toLowerCase();
    let lineScore = 0;
    for (const token of lowerTokens) {
      if (token && lower.includes(token)) lineScore += 1;
    }
    if (lineScore === 0) continue;
    score += lineScore;
    if (hits.length < MAX_HITS_PER_FILE && !hitLines.has(index)) {
      hits.push({ line: index + 1, text: line.trim().slice(0, MAX_HIT_CHARS) });
      hitLines.add(index);
    }
  }

  if (headBoost) {
    for (let index = 0; index < Math.min(HEAD_LINES, lines.length); index += 1) {
      const headLine = lines[index] ?? '';
      const match = /^\s*[-*]?\s*(?:标签|类型|关联标签|tags|types|typeName)\s*[:：]\s*(.+)$/.exec(headLine);
      if (!match) continue;
      const values = (match[1] ?? '')
        .split(/[、,，;；|]/)
        .map((value) => value.trim())
        .filter(Boolean);
      let boost = 0;
      for (const value of values) {
        const lowerValue = value.toLowerCase();
        for (const token of lowerTokens) {
          if (!token) continue;
          // 互为子串：库里写「扎根理论」、用户问「扎根」也能命中。
          if (lowerValue.includes(token) || (lowerValue.length >= 2 && token.includes(lowerValue))) boost += HEAD_BOOST;
        }
      }
      if (boost > 0) {
        score += boost;
        if (hits.length < MAX_HITS_PER_FILE && !hitLines.has(index)) {
          hits.push({ line: index + 1, text: headLine.trim().slice(0, MAX_HIT_CHARS) });
          hitLines.add(index);
        }
      }
    }
  }

  return { score, hits };
}

function firstHeading(raw: string): string {
  for (const line of raw.split(/\r?\n/)) {
    const match = /^#\s+(.+)$/.exec(line.trim());
    if (match && match[1] !== undefined) return match[1].trim();
  }
  return '';
}

function anchorText(db: DatabaseSync): Array<{ id: string; title: string; text: string }> {
  const rows = db
    .prepare('SELECT id, title, text_type, rationale, entry_ref FROM structure_anchors ORDER BY created DESC')
    .all() as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: String(row.id ?? ''),
    title: String(row.title ?? ''),
    text: [
      `# 锚点：${String(row.title ?? '')}`,
      `- 文本类型：${String(row.text_type ?? '')}`,
      `- 理由：${String(row.rationale ?? '')}`,
      `- 出处：${String(row.entry_ref ?? '')}`
    ].join('\n')
  }));
}

export function search(
  db: DatabaseSync,
  dataDir: string,
  query: string,
  options: { limit?: number; kind?: StructureSearchKind } = {}
): StructureSearchResult {
  const tokens = tokenize(query ?? '');
  if (tokens.length === 0) return { query: query ?? '', tokens, hits: [] };
  const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? 20)));
  const kind = options.kind;
  const wants = (candidate: 'report' | 'model' | 'anchor'): boolean =>
    !kind || kind === 'library' || kind === candidate;
  const hits: StructureSearchHit[] = [];

  if (wants('report')) {
    const dir = join(structureRoot(dataDir), REPORT_DIR);
    for (const name of listMarkdown(dir)) {
      const slug = name.slice(0, -3);
      try {
        const raw = readFileSync(join(dir, name), 'utf8');
        // 待审（agent 刚拆出来、还没人过目）与失效记录不进检索：否则模型会把候选当成库里的定论。
        const parsed = parseReport(raw, slug);
        if (parsed.status !== 'ok') continue;
        const result = scanText(raw, tokens, true);
        if (result.score <= 0) continue;
        hits.push({ kind: 'report', id: slug, title: parsed.title || slug, score: result.score, hits: result.hits });
      } catch {
        // 坏文件跳过
      }
    }
  }

  if (wants('model')) {
    const dir = join(structureRoot(dataDir), MODEL_DIR);
    for (const name of listMarkdown(dir)) {
      try {
        const raw = readFileSync(join(dir, name), 'utf8');
        const result = scanText(raw, tokens, true);
        if (result.score <= 0) continue;
        hits.push({
          kind: 'model',
          id: name.slice(0, -3),
          title: firstHeading(raw) || name.slice(0, -3),
          score: result.score,
          hits: result.hits
        });
      } catch {
        // 坏文件跳过
      }
    }
  }

  if (wants('anchor')) {
    for (const anchor of anchorText(db)) {
      const result = scanText(anchor.text, tokens, false);
      if (result.score <= 0) continue;
      hits.push({ kind: 'anchor', id: anchor.id, title: anchor.title, score: result.score, hits: result.hits });
    }
  }

  return { query, tokens, hits: hits.sort((a, b) => b.score - a.score).slice(0, limit) };
}

function renderTable(header: string[], rows: string[][]): string {
  const line = (cells: string[]): string => `| ${cells.map((cell) => cell.replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`;
  const empty = header.map(() => '（暂无）');
  const body = rows.length > 0 ? rows.map(line) : [line(empty)];
  return [line(header), `|${header.map(() => '---').join('|')}|`, ...body].join('\n');
}

const MIRROR_HEADER =
  '> 本文件由「勘读」从数据库镜像生成，**改动会在重建（reindex）时被覆盖**；要改请用界面操作。\n\n';

/** 把表渲染成 md 镜像（单向；人改镜像不回灌）。 */
export function renderMirrors(db: DatabaseSync, dataDir: string): void {
  const root = structureRoot(dataDir);
  ensureDir(root);

  const tags = db
    .prepare('SELECT label, first_report, action, status, note FROM structure_tags ORDER BY created, label')
    .all() as Array<Record<string, unknown>>;
  const tagRows = tags.map((row) => [
    String(row.label ?? ''),
    String(row.first_report ?? ''),
    String(row.action ?? ''),
    String(row.status ?? ''),
    String(row.note ?? '')
  ]);
  writeFileSync(
    join(root, TAG_MIRROR),
    MIRROR_HEADER + '# 标签库\n\n' + renderTable(['标签', '首次出现篇目', '指向的处置动作', '状态', '备注'], tagRows) + '\n',
    'utf8'
  );

  const types = db
    .prepare(
      `SELECT t.name, t.definition, t.merged_from, t.subsyntax, t.status,
              (SELECT COUNT(*) FROM structure_reports r WHERE r.new_type = t.name AND r.status = 'ok') AS report_count
         FROM structure_types t
        ORDER BY t.created, t.name`
    )
    .all() as Array<Record<string, unknown>>;
  const typeRows = types.map((row) => [
    String(row.name ?? ''),
    String(row.definition ?? ''),
    String(row.merged_from ?? ''),
    String(row.subsyntax ?? ''),
    String(row.status ?? ''),
    String(row.report_count ?? 0)
  ]);
  writeFileSync(
    join(root, TYPE_MIRROR),
    MIRROR_HEADER + '# 类型库\n\n' + renderTable(['类型', '定义', '归并自', '子语法', '状态', '出现篇数'], typeRows) + '\n',
    'utf8'
  );

  const mapping = db
    .prepare('SELECT original, current, pinned FROM structure_type_map ORDER BY original')
    .all() as Array<Record<string, unknown>>;
  const mapRows = mapping.map((row) => [
    String(row.original ?? ''),
    String(row.current ?? ''),
    Number(row.pinned ?? 0) === 1 ? '是' : '否'
  ]);
  writeFileSync(
    join(root, MAP_MIRROR),
    MIRROR_HEADER + '# 闭包映射表（永远单跳）\n\n' + renderTable(['原始类型', '当前类型', '钉死'], mapRows) + '\n',
    'utf8'
  );
}

/**
 * 从文件重建派生索引（篇目 + 写作模型 + FTS），并重渲染镜像。
 *
 * 幂等：对同一批文件重复执行结果一致。**不删文件、不改文件**。
 */
export function reindex(db: DatabaseSync, dataDir: string): { reports: number; models: number; anchors: number } {
  const reports = listReports(dataDir);

  return withTransaction(db, () => {
    db.exec('DELETE FROM structure_reports');
    db.exec('DELETE FROM structure_models');
    db.exec("DELETE FROM structure_fts");

    const insertReport = db.prepare(
      `INSERT INTO structure_reports(
        slug, document_id, title, authors, year, venue, boundary, status, low_decomposability,
        article_score, slot_count, revision, parser_version, origin, agent_name, generated_on, tags, new_type, file_stamp, updated
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
    );
    const insertFts = db.prepare('INSERT INTO structure_fts(slug, kind, path, head, body) VALUES (?, ?, ?, ?, ?)');
    for (const report of reports) {
      insertReport.run(
        report.slug,
        report.documentId,
        report.title,
        report.authors,
        report.year,
        report.venue,
        report.boundary,
        report.status,
        report.lowDecomposability ? 1 : 0,
        report.articleScore,
        report.slotCount,
        report.revision,
        report.parserVersion,
        report.origin,
        report.agentName,
        report.generatedOn,
        JSON.stringify(report.tags),
        report.newType ?? '',
        report.fileStamp
      );
      const lines = report.content.split(/\r?\n/);
      if (report.status === 'ok') {
        insertFts.run(report.slug, 'report', report.path, lines.slice(0, HEAD_LINES).join('\n'), lines.slice(HEAD_LINES).join('\n'));
      }
    }

    const modelDir = join(structureRoot(dataDir), MODEL_DIR);
    let models = 0;
    const insertModel = db.prepare(
      `INSERT INTO structure_models(id, type_name, kind, version, path, sample_size, generated_on)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const name of listMarkdown(modelDir)) {
      try {
        const raw = readFileSync(join(modelDir, name), 'utf8');
        const { meta } = parseFrontMatter(raw);
        const id = name.slice(0, -3);
        const typeName = textOf(meta, 'typeName');
        if (!typeName) continue;
        insertModel.run(
          id,
          typeName,
          textOf(meta, 'kind') === 'tactic' ? 'tactic' : 'type',
          Number(textOf(meta, 'version')) || 1,
          `${STRUCTURE_DIR}/${MODEL_DIR}/${name}`,
          Number(textOf(meta, 'sampleSize')) || 0,
          textOf(meta, 'generatedOn')
        );
        models += 1;
      } catch {
        // 坏文件跳过
      }
    }

    renderMirrors(db, dataDir);
    ensureDir(join(structureRoot(dataDir), ANCHOR_DIR));

    return {
      reports: reports.length,
      models,
      anchors: countRows(db, 'SELECT COUNT(*) AS n FROM structure_anchors')
    };
  });
}


// ---------------------------------------------------------------------------
// 篇目正文解析：diff 与提纲导出都靠它。
// 只认我们自己 render 出来的两种表（五栏 / 三层评分），不试图解析任意 markdown。
// ---------------------------------------------------------------------------

/** 按未转义的 | 切表格行（render 时竖线被转义成 \|）。 */
function splitTableRow(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  for (let index = 0; index < line.length; index += 1) {
    const char = line.charAt(index);
    if (char === '\\' && line.charAt(index + 1) === '|') {
      current += '|';
      index += 1;
      continue;
    }
    if (char === '|') {
      cells.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  cells.push(current);
  if (cells.length > 0 && cells[0]?.trim() === '') cells.shift();
  if (cells.length > 0 && cells[cells.length - 1]?.trim() === '') cells.pop();
  return cells.map((cell) => cell.trim());
}

export function parseSlots(content: string): StructureSlotRow[] {
  const lines = content.split(/\r?\n/);
  const rows: StructureSlotRow[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!/^\|\s*#\s*\|\s*位置\s*\|/.test(lines[index] ?? '')) continue;
    index += 2;
    while (index < lines.length && (lines[index] ?? '').trim().startsWith('|')) {
      const cells = splitTableRow(lines[index] as string);
      index += 1;
      if (cells.length < 6) continue;
      const order = Number(cells[0]);
      if (!Number.isFinite(order)) continue;
      rows.push({
        index: order,
        label: cells[1] ?? '',
        action: cells[2] ?? '',
        object: cells[3] ?? '',
        purpose: cells[4] ?? '',
        evidence: cells[5] ?? ''
      });
    }
  }
  return rows;
}

export function parseScores(content: string): StructureScoreRow[] {
  const lines = content.split(/\r?\n/);
  const rows: StructureScoreRow[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!/^\|\s*层级\s*\|\s*位置\s*\|/.test(lines[index] ?? '')) continue;
    index += 2;
    while (index < lines.length && (lines[index] ?? '').trim().startsWith('|')) {
      const cells = splitTableRow(lines[index] as string);
      index += 1;
      if (cells.length < 4) continue;
      const score = Number(cells[2]);
      if (!Number.isFinite(score)) continue;
      rows.push({ level: cells[0] ?? '', target: cells[1] ?? '', score, rationale: cells[3] ?? '' });
    }
  }
  return rows;
}

/** 两篇的结构差异：按位置对齐；actionSame 只在两篇都有该位置时才有意义。 */
export function diffReports(dataDir: string, slugA: string, slugB: string): StructureDiff | null {
  const a = readReport(dataDir, slugA);
  const b = readReport(dataDir, slugB);
  if (!a || !b) return null;
  const slotsA = parseSlots(a.content);
  const slotsB = parseSlots(b.content);

  const byLabel = new Map<string, { a?: StructureSlotRow; b?: StructureSlotRow }>();
  for (const slot of slotsA) {
    const key = slot.label.trim() || '块 ' + slot.index;
    byLabel.set(key, { ...(byLabel.get(key) ?? {}), a: slot });
  }
  for (const slot of slotsB) {
    const key = slot.label.trim() || '块 ' + slot.index;
    byLabel.set(key, { ...(byLabel.get(key) ?? {}), b: slot });
  }

  const normalize = (value: string): string => value.replace(/\s+/g, '').toLowerCase();
  const rows: StructureDiffRow[] = [...byLabel.entries()].map(([label, entry]) => ({
    label,
    ...(entry.a ? { a: entry.a } : {}),
    ...(entry.b ? { b: entry.b } : {}),
    actionSame: Boolean(entry.a && entry.b && normalize(entry.a.action) === normalize(entry.b.action))
  }));

  const onlyA = rows.filter((row) => row.a && !row.b).length;
  const onlyB = rows.filter((row) => row.b && !row.a).length;
  return {
    a: { slug: a.slug, title: a.title, articleScore: a.articleScore },
    b: { slug: b.slug, title: b.title, articleScore: b.articleScore },
    scoreDelta:
      a.articleScore !== null && b.articleScore !== null ? b.articleScore - a.articleScore : null,
    rows,
    onlyA,
    onlyB,
    shared: rows.length - onlyA - onlyB,
    scoresA: parseScores(a.content),
    scoresB: parseScores(b.content)
  };
}

/**
 * 从写作模型导出一份可粘进写作编辑器的提纲（Markdown）。
 *
 * 只做结构化重排，不引入 docx：最终排版属于写作模块的出口，
 * 结构库这边导出 Markdown 就够用（零依赖、可 diff、可直接粘）。
 */
export function modelOutline(dataDir: string, id: string): StructureOutline | null {
  const model = readModel(dataDir, id);
  if (!model) return null;
  const { meta, body } = parseFrontMatter(model.content);
  const typeName = textOf(meta, 'typeName') || '写作模型';
  const version = textOf(meta, 'version') || '1';
  const sampleSize = textOf(meta, 'sampleSize') || '?';

  const reports = listReports(dataDir);
  const byTitle = new Map(reports.map((report) => [report.title.trim(), report]));
  const entries: Array<{
    location: string;
    task: string;
    criteria: string;
    evidence: string;
    anchor: { documentId: string; page?: number } | null;
  }> = [];
  for (const block of body.split(/\n{2,}/)) {
    const location = /位置\s*[:：]\s*(.+)/.exec(block);
    const task = /任务\s*[:：]\s*(.+)/.exec(block);
    const criteria = /成功标准\s*[:：]\s*(.+)/.exec(block);
    if (!location || !task) continue;
    const evidence = /(?:出处|样本出处|引文)\s*[:：]\s*(.+)/.exec(block);
    const locationText = (location[1] ?? '').replace(/\*\*/g, '').trim();
    const evidenceText = (evidence?.[1] ?? '').replace(/\*\*/g, '').trim();
    // 出处里带《题名》时，按题名精确匹配结构库记录，再按「位置」找块 → 页码，
    // 匹配不上就不加链接（宁可不跳，也不跳错）。
    const citedTitle = /《([^》]+)》/.exec(evidenceText)?.[1]?.trim() ?? '';
    const cited = citedTitle ? byTitle.get(citedTitle) : undefined;
    // 列表项只有索引行，锚点与表格在全文里：按 slug 再读一次。
    const full = cited ? readReport(dataDir, cited.slug) : null;
    let anchor: { documentId: string; page?: number } | null = null;
    if (full?.documentId) {
      const normalize = (value: string): string => value.replace(/\s+/g, '');
      const slots = parseSlots(full.content);
      const slot = slots.find((item) => normalize(item.label) === normalize(locationText)) ?? slots[0];
      // 表格行只有序号（index），锚点注释按 slot 序号对应；对不上就退到第一条锚点的页码。
      const matchedAnchor =
        slot && typeof slot.index === 'number'
          ? full.anchors?.find((item) => item.slot === slot.index)
          : undefined;
      const page = matchedAnchor?.page ?? full.anchors?.[0]?.page;
      anchor = { documentId: full.documentId, ...(typeof page === 'number' ? { page } : {}) };
    }
    entries.push({
      location: locationText,
      task: (task[1] ?? '').replace(/\*\*/g, '').trim(),
      criteria: (criteria?.[1] ?? '').replace(/\*\*/g, '').trim(),
      evidence: evidenceText,
      anchor
    });
  }

  const header = [
    '# ' + typeName + ' · 写作提纲（模型 v' + version + '）',
    '',
    '> 由「勘读」结构库导出：样本 ' + sampleSize + ' 篇。提纲只保留位置与任务，写作时按需补正文；',
    '> 每条规律的出处与原文引文在结构库的模型文件里，引用前请回原文核对。',
    ''
  ].join('\n');

  if (entries.length === 0) {
    return {
      filename: typeName + '-写作大纲.md',
      markdown: header + '\n' + body.trim() + '\n',
      entries: 0
    };
  }

  const outline = entries
    .map((entry, index) => {
      const heading = entry.anchor
        ? '## ' +
          (index + 1) +
          '. [' +
          entry.location +
          '](studianda-structure:' +
          entry.anchor.documentId +
          (typeof entry.anchor.page === 'number' ? '?p=' + entry.anchor.page : '') +
          ')'
        : '## ' + (index + 1) + '. ' + entry.location;
      const lines = [heading, '', '- 任务：' + entry.task];
      if (entry.criteria) lines.push('- 成功标准：' + entry.criteria);
      if (entry.evidence) lines.push('- 样本出处：' + entry.evidence);
      return lines.join('\n');
    })
    .join('\n\n');

  return {
    filename: typeName + '-写作大纲.md',
    markdown: header + '\n' + outline + '\n',
    entries: entries.length
  };
}


/** 待办保留天数（与原版一致：7 天；条数上限 10 在 recordFailure 里）。 */
const PENDING_TTL_DAYS = 7;

/** 读时剪枝：超过 TTL 的失败待办直接删（它们只是重试队列，不是历史记录）。 */
export function prunePending(db: DatabaseSync, now = Date.now()): number {
  const cutoff = new Date(now - PENDING_TTL_DAYS * 86_400_000).toISOString().slice(0, 19).replace('T', ' ');
  const result = db.prepare('DELETE FROM structure_pending WHERE updated < ?').run(cutoff);
  return Number(result.changes ?? 0);
}

export function readPendingById(db: DatabaseSync, id: string): StructurePendingItem | null {
  const row = db
    .prepare('SELECT id, source, stage, error, attempts, updated FROM structure_pending WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id ?? ''),
    source: String(row.source ?? ''),
    stage: String(row.stage ?? ''),
    error: String(row.error ?? ''),
    attempts: Number(row.attempts ?? 0),
    updated: String(row.updated ?? '')
  };
}

/** 丢弃一条待办（用户点了「丢弃」或重试成功后清掉）。 */
export function deletePending(db: DatabaseSync, id: string): boolean {
  const result = db.prepare('DELETE FROM structure_pending WHERE id = ?').run(id);
  return Number(result.changes ?? 0) > 0;
}
