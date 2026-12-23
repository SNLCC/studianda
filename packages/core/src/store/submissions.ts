import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  CreateSubmissionInput,
  CreateSubmissionStageInput,
  JournalRecord,
  ManuscriptRecord,
  SubmissionListResult,
  SubmissionRecord,
  SubmissionReminderMode,
  SubmissionStageKind,
  SubmissionStageRecord,
  SubmissionStats,
  SubmissionStatus,
  UpdateSubmissionInput,
  UpdateSubmissionStageInput
} from '@studianda/shared';

/**
 * 投稿台领域（纯 DB 函数）。
 * 约束：
 * - 同一篇论文（manuscript）可以有多次投稿；同一期刊可以被多次投稿；
 * - 阶段可以重复（两轮大修），状态由最新阶段自动推进，也允许手动修正；
 * - 日期一律 YYYY-MM-DD，提醒时间 HH:mm；应用关闭时不后台推送。
 */

const STATUSES: readonly SubmissionStatus[] = [
  'submitted',
  'with_editor',
  'under_review',
  'revision',
  'accepted',
  'rejected',
  'withdrawn',
  'published'
];
const TERMINAL_STATUSES = new Set<SubmissionStatus>([
  'accepted',
  'rejected',
  'withdrawn',
  'published'
]);
const STAGE_KINDS: readonly SubmissionStageKind[] = [
  'submitted',
  'with_editor',
  'under_review',
  'reviews_received',
  'minor_revision',
  'major_revision',
  'resubmitted',
  'accepted',
  'rejected',
  'withdrawn',
  'published',
  'other'
];
const STAGE_TO_STATUS: Partial<Record<SubmissionStageKind, SubmissionStatus>> = {
  submitted: 'submitted',
  with_editor: 'with_editor',
  under_review: 'under_review',
  reviews_received: 'under_review',
  minor_revision: 'revision',
  major_revision: 'revision',
  resubmitted: 'under_review',
  accepted: 'accepted',
  rejected: 'rejected',
  withdrawn: 'withdrawn',
  published: 'published'
};
const STAGE_LABELS: Record<SubmissionStageKind, string> = {
  submitted: '已投稿',
  with_editor: '编辑初审',
  under_review: '外审中',
  reviews_received: '审稿意见返回',
  minor_revision: '小修',
  major_revision: '大修',
  resubmitted: '返修提交',
  accepted: '录用',
  rejected: '拒稿',
  withdrawn: '撤稿',
  published: '见刊',
  other: '其他'
};
const REMINDER_MODES: readonly SubmissionReminderMode[] = ['interval', 'date'];

const NAME_LIMIT = 200;
const LEVEL_LIMIT = 60;
const URL_LIMIT = 600;
const NOTES_LIMIT = 20000;
const FEEDBACK_LIMIT = 20000;
const LABEL_LIMIT = 120;
const TAG_LIMIT = 30;
const MAX_TAGS = 12;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

interface SubmissionRow {
  id: string;
  manuscript_id: string;
  manuscript_title: string | null;
  /** schema 52：稿件系列关联的语义写作稿 id（'' = 未关联）。 */
  writing_id?: string | null;
  journal_id: string;
  journal_name: string;
  journal_level: string | null;
  journal_url: string | null;
  status: string;
  submitted_on: string;
  expected_on: string | null;
  tags: string | null;
  notes: string | null;
  reminder_mode: string;
  reminder_interval_days: number;
  reminder_time: string;
  reminder_next_on: string | null;
  reminder_last_notified_on: string | null;
  reminder_snoozed_until: string | null;
  reminder_enabled: number;
  archived: number;
  created: string;
  updated: string;
}

interface StageRow {
  id: string;
  submission_id: string;
  kind: string;
  label: string | null;
  occurred_on: string;
  expected_on: string | null;
  feedback: string | null;
  note: string | null;
  sort_order: number;
  created: string;
  updated: string;
}

function text(value: unknown, field: string, limit: number, allowEmpty = true): string {
  if (value === undefined || value === null) {
    if (allowEmpty) return '';
    throw new Error(`${field} 不能为空`);
  }
  if (typeof value !== 'string') throw new Error(`${field} 必须是文本`);
  const trimmed = value.trim();
  if (!allowEmpty && !trimmed) throw new Error(`${field} 不能为空`);
  if (trimmed.length > limit) throw new Error(`${field} 最多 ${limit} 字`);
  return trimmed;
}

function dateOnly(value: unknown, field: string, allowEmpty = true): string {
  if (value === undefined || value === null || value === '') {
    if (allowEmpty) return '';
    throw new Error(`${field} 不能为空`);
  }
  if (typeof value !== 'string' || !DATE_RE.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new Error(`${field} 必须是 YYYY-MM-DD`);
  }
  return value;
}

function timeOnly(value: unknown): string {
  if (value === undefined || value === null || value === '') return '09:00';
  if (typeof value !== 'string' || !TIME_RE.test(value)) throw new Error('提醒时间必须是 HH:mm');
  return value;
}

function normalizeStatus(value: unknown): SubmissionStatus {
  if (typeof value !== 'string' || !STATUSES.includes(value as SubmissionStatus)) {
    throw new Error('投稿状态无效');
  }
  return value as SubmissionStatus;
}

function normalizeStageKind(value: unknown): SubmissionStageKind {
  if (typeof value !== 'string' || !STAGE_KINDS.includes(value as SubmissionStageKind)) {
    throw new Error('投稿阶段无效');
  }
  return value as SubmissionStageKind;
}

function normalizeReminderMode(value: unknown): SubmissionReminderMode {
  if (value === undefined || value === null || value === '') return 'interval';
  if (typeof value !== 'string' || !REMINDER_MODES.includes(value as SubmissionReminderMode)) {
    throw new Error('提醒方式无效');
  }
  return value as SubmissionReminderMode;
}

function normalizeInterval(value: unknown): number {
  const n = value === undefined || value === null ? 14 : Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 365) throw new Error('提醒间隔需为 1..365 天');
  return n;
}

function normalizeUrl(value: unknown): string {
  const url = text(value, '期刊官网', URL_LIMIT);
  if (!url) return '';
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('期刊官网不是合法网址');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('期刊官网只支持 http/https');
  }
  return url;
}

function normalizeTags(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error('标签必须是数组');
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of value) {
    const tag = text(raw, '标签', TAG_LIMIT, false);
    if (seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
    if (tags.length > MAX_TAGS) throw new Error(`标签最多 ${MAX_TAGS} 个`);
  }
  return tags;
}

function parseTags(raw: string | null): string[] {
  try {
    const parsed = JSON.parse(raw ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((tag): tag is string => typeof tag === 'string') : [];
  } catch {
    return [];
  }
}

function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const value = new Date(Date.UTC(y!, m! - 1, d! + days));
  return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}-${String(
    value.getUTCDate()
  ).padStart(2, '0')}`;
}

function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

function nameKey(name: string): string {
  return name.toLocaleLowerCase().replace(/\s+/g, ' ').trim();
}

function rowToStage(row: StageRow): SubmissionStageRecord {
  const kind = STAGE_KINDS.includes(row.kind as SubmissionStageKind)
    ? (row.kind as SubmissionStageKind)
    : 'other';
  return {
    id: row.id,
    submissionId: row.submission_id,
    kind,
    label: row.label ?? '',
    occurredOn: row.occurred_on,
    expectedOn: row.expected_on ?? '',
    feedback: row.feedback ?? '',
    note: row.note ?? '',
    sortOrder: Number(row.sort_order ?? 0),
    created: row.created,
    updated: row.updated
  };
}

function stageLabel(stage: SubmissionStageRecord): string {
  return stage.label || STAGE_LABELS[stage.kind];
}

function latestStage(stages: SubmissionStageRecord[]): SubmissionStageRecord | null {
  if (stages.length === 0) return null;
  return [...stages].sort((a, b) => {
    const byDate = a.occurredOn.localeCompare(b.occurredOn);
    if (byDate !== 0) return byDate;
    const byOrder = a.sortOrder - b.sortOrder;
    if (byOrder !== 0) return byOrder;
    return a.created.localeCompare(b.created);
  })[stages.length - 1]!;
}

function statusFromStages(stages: SubmissionStageRecord[], fallback: SubmissionStatus): SubmissionStatus {
  const latest = latestStage(stages);
  if (!latest) return fallback;
  return STAGE_TO_STATUS[latest.kind] ?? fallback;
}

function listStages(db: DatabaseSync, submissionId: string): SubmissionStageRecord[] {
  const rows = db
    .prepare(
      `SELECT id, submission_id, kind, label, occurred_on, expected_on, feedback, note,
              sort_order, created, updated
         FROM submission_stages
        WHERE submission_id = ?
        ORDER BY occurred_on ASC, sort_order ASC, created ASC`
    )
    .all(submissionId) as unknown as StageRow[];
  return rows.map(rowToStage);
}

/** 当前阶段（最新一条阶段记录）的预计完成日期：投稿级 `expected_on` 只是它的缓存。 */
function latestStageExpectedOn(db: DatabaseSync, submissionId: string): string {
  return latestStage(listStages(db, submissionId))?.expectedOn ?? '';
}

/**
 * 把「当前阶段的预计完成日期」同步到投稿级缓存与「按日期」提醒。
 *
 * 为什么要有这一层：预计日期属于阶段，不属于期刊/论文；提醒必须跟着**当前阶段**走。
 * 新阶段带来新的预计日期时重新启用提醒，否则上一阶段的「已检查」会把新日期挡掉。
 */
function syncStageExpectation(
  db: DatabaseSync,
  submissionId: string,
  options: { rearm?: boolean } = {}
): void {
  const row = db
    .prepare('SELECT expected_on, reminder_mode FROM submissions WHERE id = ?')
    .get(submissionId) as
    | { expected_on: string | null; reminder_mode: string | null }
    | undefined;
  if (!row) return;
  const expectedOn = latestStageExpectedOn(db, submissionId);
  const previous = row.expected_on ?? '';
  const mode = normalizeReminderMode(row.reminder_mode);
  const now = new Date().toISOString();
  if (mode !== 'date') {
    db.prepare('UPDATE submissions SET expected_on = ?, updated = ? WHERE id = ?').run(
      expectedOn,
      now,
      submissionId
    );
    return;
  }
  if (expectedOn !== previous || (options.rearm === true && expectedOn)) {
    db.prepare(
      `UPDATE submissions
          SET expected_on = ?, reminder_next_on = ?, reminder_last_notified_on = '',
              reminder_snoozed_until = '', reminder_enabled = ?, updated = ?
        WHERE id = ?`
    ).run(expectedOn, expectedOn, expectedOn ? 1 : 0, now, submissionId);
    return;
  }
  db.prepare('UPDATE submissions SET expected_on = ?, reminder_next_on = ?, updated = ? WHERE id = ?').run(
    expectedOn,
    expectedOn,
    now,
    submissionId
  );
}

function listSeries(
  db: DatabaseSync,
  manuscriptId: string,
  excludeId: string
): SubmissionRecord['series'] {
  const rows = db
    .prepare(
      `SELECT s.id, j.name AS journal_name, s.status, s.submitted_on
         FROM submissions s JOIN journals j ON j.id = s.journal_id
        WHERE s.manuscript_id = ? AND s.id <> ? AND s.archived = 0
        ORDER BY s.submitted_on ASC, s.created ASC`
    )
    .all(manuscriptId, excludeId) as unknown as Array<{
    id: string;
    journal_name: string;
    status: string;
    submitted_on: string;
  }>;
  return rows.map((row) => ({
    id: row.id,
    journalName: row.journal_name,
    status: STATUSES.includes(row.status as SubmissionStatus)
      ? (row.status as SubmissionStatus)
      : 'submitted',
    submittedOn: row.submitted_on
  }));
}

function rowToRecord(db: DatabaseSync, row: SubmissionRow): SubmissionRecord {
  const stages = listStages(db, row.id);
  const status = STATUSES.includes(row.status as SubmissionStatus)
    ? (row.status as SubmissionStatus)
    : 'submitted';
  const reminderMode = REMINDER_MODES.includes(row.reminder_mode as SubmissionReminderMode)
    ? (row.reminder_mode as SubmissionReminderMode)
    : 'interval';
  return {
    id: row.id,
    manuscriptId: row.manuscript_id,
    manuscriptTitle: row.manuscript_title ?? '',
    writingId: row.writing_id ?? '',
    journalId: row.journal_id,
    journalName: row.journal_name,
    journalLevel: row.journal_level ?? '',
    journalUrl: row.journal_url ?? '',
    status,
    submittedOn: row.submitted_on,
    expectedOn: row.expected_on ?? '',
    tags: parseTags(row.tags),
    notes: row.notes ?? '',
    reminderMode,
    reminderIntervalDays: Number(row.reminder_interval_days ?? 14),
    reminderTime: row.reminder_time ?? '09:00',
    reminderNextOn: row.reminder_next_on ?? '',
    reminderLastNotifiedOn: row.reminder_last_notified_on ?? '',
    reminderSnoozedUntil: row.reminder_snoozed_until ?? '',
    reminderEnabled: Number(row.reminder_enabled ?? 1) === 1,
    archived: Number(row.archived ?? 0) === 1,
    created: row.created,
    updated: row.updated,
    stages,
    series: listSeries(db, row.manuscript_id, row.id)
  };
}

const SELECT_SUBMISSION = `
  SELECT s.id, s.manuscript_id, m.title AS manuscript_title, m.writing_id,
         s.journal_id, j.name AS journal_name, j.level AS journal_level, j.official_url AS journal_url,
         s.status, s.submitted_on, s.expected_on, s.tags, s.notes,
         s.reminder_mode, s.reminder_interval_days, s.reminder_time,
         s.reminder_next_on, s.reminder_last_notified_on, s.reminder_snoozed_until,
         s.reminder_enabled, s.archived, s.created, s.updated
    FROM submissions s
    JOIN journals j ON j.id = s.journal_id
    LEFT JOIN manuscripts m ON m.id = s.manuscript_id`;

export interface SubmissionFilters {
  q?: string;
  status?: string;
  level?: string;
  journalId?: string;
  manuscriptId?: string;
  writingId?: string;
  tag?: string;
  from?: string;
  to?: string;
  archived?: boolean;
  due?: boolean;
  limit?: number;
  offset?: number;
  sort?: string;
}

export function listSubmissions(
  db: DatabaseSync,
  filters: SubmissionFilters = {}
): SubmissionListResult {
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (!filters.archived) where.push('s.archived = 0');
  if (filters.q?.trim()) {
    const q = `%${filters.q.trim().toLocaleLowerCase()}%`;
    where.push(
      `(LOWER(COALESCE(m.title,'')) LIKE ? OR LOWER(j.name) LIKE ? OR LOWER(COALESCE(s.notes,'')) LIKE ? OR LOWER(COALESCE(s.tags,'')) LIKE ? OR EXISTS (SELECT 1 FROM submission_stages st WHERE st.submission_id = s.id AND LOWER(st.feedback) LIKE ?))`
    );
    params.push(q, q, q, q, q);
  }
  if (filters.status) {
    normalizeStatus(filters.status);
    where.push('s.status = ?');
    params.push(filters.status);
  }
  if (filters.level?.trim()) {
    where.push('j.level = ?');
    params.push(filters.level.trim());
  }
  if (filters.journalId?.trim()) {
    where.push('s.journal_id = ?');
    params.push(filters.journalId.trim());
  }
  if (filters.manuscriptId?.trim()) {
    where.push('s.manuscript_id = ?');
    params.push(filters.manuscriptId.trim());
  }
  if (filters.writingId?.trim()) {
    where.push('m.writing_id = ?');
    params.push(filters.writingId.trim());
  }
  if (filters.tag?.trim()) {
    where.push('LOWER(COALESCE(s.tags,\'[]\')) LIKE ?');
    params.push(`%${filters.tag.trim().toLocaleLowerCase()}%`);
  }
  if (filters.from) where.push('s.submitted_on >= ?'), params.push(dateOnly(filters.from, 'from', false));
  if (filters.to) where.push('s.submitted_on <= ?'), params.push(dateOnly(filters.to, 'to', false));
  if (filters.due) {
    where.push(
      `s.reminder_enabled = 1 AND s.reminder_next_on <> '' AND s.reminder_next_on <= ? AND (s.reminder_snoozed_until = '' OR s.reminder_snoozed_until <= ?) AND s.reminder_last_notified_on <> ? AND s.status NOT IN ('accepted','rejected','withdrawn','published')`
    );
    params.push(today(), today(), today());
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const sort = filters.sort ?? 'updated';
  const order =
    sort === 'submitted'
      ? 's.submitted_on DESC, s.created DESC'
      : sort === 'reminder'
        ? "CASE WHEN s.reminder_next_on = '' THEN 1 ELSE 0 END, s.reminder_next_on ASC"
        : sort === 'journal'
          ? 'j.name ASC, s.submitted_on DESC'
          : 's.updated DESC';
  const totalRow = db
    .prepare(`SELECT COUNT(*) AS n FROM submissions s JOIN journals j ON j.id = s.journal_id LEFT JOIN manuscripts m ON m.id = s.manuscript_id ${whereSql}`)
    .get(...params) as { n?: number } | undefined;
  const total = Number(totalRow?.n ?? 0);
  const limit = Math.max(1, Math.min(200, Number(filters.limit ?? 100)));
  const offset = Math.max(0, Number(filters.offset ?? 0));
  const rows = db
    .prepare(`${SELECT_SUBMISSION} ${whereSql} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as unknown as SubmissionRow[];
  return { submissions: rows.map((row) => rowToRecord(db, row)), total };
}

export function getSubmission(db: DatabaseSync, id: string): SubmissionRecord | null {
  const row = db
    .prepare(`${SELECT_SUBMISSION} WHERE s.id = ?`)
    .get(id) as unknown as SubmissionRow | undefined;
  return row ? rowToRecord(db, row) : null;
}

function ensureManuscript(db: DatabaseSync, input: CreateSubmissionInput): string {
  if (input.manuscriptId?.trim()) {
    const existing = db
      .prepare('SELECT id FROM manuscripts WHERE id = ?')
      .get(input.manuscriptId.trim()) as { id?: string } | undefined;
    if (!existing?.id) throw new Error('稿件系列不存在');
    if (input.manuscriptTitle !== undefined) {
      const title = text(input.manuscriptTitle, '稿件标题', NAME_LIMIT);
      db.prepare('UPDATE manuscripts SET title = ?, updated = ? WHERE id = ?').run(
        title,
        new Date().toISOString(),
        existing.id
      );
    }
    if (input.writingId !== undefined) {
      db.prepare('UPDATE manuscripts SET writing_id = ?, updated = ? WHERE id = ?').run(
        normalizeWritingId(db, input.writingId),
        new Date().toISOString(),
        existing.id
      );
    }
    return existing.id;
  }
  const id = randomUUID();
  const now = new Date().toISOString();
  const title = text(input.manuscriptTitle, '稿件标题', NAME_LIMIT);
  db.prepare(
    'INSERT INTO manuscripts(id, title, writing_id, created, updated) VALUES (?, ?, ?, ?, ?)'
  ).run(
    id,
    title,
    normalizeWritingId(db, input.writingId),
    now,
    now
  );
  return id;
}

/** 校验关联的语义写作稿存在（未软删）；空串表示不关联。 */
function normalizeWritingId(db: DatabaseSync, value: unknown): string {
  const id = value === undefined || value === null ? '' : text(value, '关联写作稿', NAME_LIMIT);
  if (!id) return '';
  const row = db.prepare('SELECT id FROM writings WHERE id = ? AND deleted = 0').get(id) as
    | { id?: string }
    | undefined;
  if (!row?.id) throw new Error('关联的写作稿不存在或已删除');
  return id;
}

function ensureJournal(
  db: DatabaseSync,
  name: string,
  level?: string,
  officialUrl?: string
): string {
  const cleanName = text(name, '期刊名称', NAME_LIMIT, false);
  const key = nameKey(cleanName);
  const existing = db
    .prepare('SELECT id, level, official_url FROM journals WHERE name_key = ?')
    .get(key) as { id: string; level: string | null; official_url: string | null } | undefined;
  const now = new Date().toISOString();
  const cleanLevel = level === undefined ? undefined : text(level, '期刊级别', LEVEL_LIMIT);
  const cleanUrl = officialUrl === undefined ? undefined : normalizeUrl(officialUrl);
  if (existing) {
    db.prepare(
      `UPDATE journals
          SET name = ?, level = ?, official_url = ?, updated = ?
        WHERE id = ?`
    ).run(
      cleanName,
      cleanLevel !== undefined ? cleanLevel : existing.level ?? '',
      cleanUrl !== undefined ? cleanUrl : existing.official_url ?? '',
      now,
      existing.id
    );
    return existing.id;
  }
  const id = randomUUID();
  db.prepare(
    `INSERT INTO journals(id, name, name_key, level, official_url, created, updated)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, cleanName, key, cleanLevel ?? '', cleanUrl ?? '', now, now);
  return id;
}

function nextReminder(
  mode: SubmissionReminderMode,
  submittedOn: string,
  expectedOn: string,
  intervalDays: number,
  explicit?: string
): string {
  const explicitDate = dateOnly(explicit, '下次提醒', true);
  if (explicitDate) return explicitDate;
  if (mode === 'date') return expectedOn || '';
  return addDays(submittedOn, intervalDays);
}

export function createSubmission(
  db: DatabaseSync,
  input: CreateSubmissionInput
): SubmissionRecord {
  const manuscriptId = ensureManuscript(db, input);
  const journalId = ensureJournal(db, input.journalName, input.journalLevel, input.journalUrl);
  const status = input.status === undefined ? 'submitted' : normalizeStatus(input.status);
  const submittedOn = dateOnly(input.submittedOn, '投稿日期', false);
  const expectedOn = dateOnly(input.expectedOn, '预计日期');
  const tags = normalizeTags(input.tags);
  const notes = text(input.notes, '个人备注', NOTES_LIMIT);
  const reminderMode = normalizeReminderMode(input.reminderMode);
  const interval = normalizeInterval(input.reminderIntervalDays);
  const reminderTime = timeOnly(input.reminderTime);
  const reminderNextOn = nextReminder(
    reminderMode,
    submittedOn,
    expectedOn,
    interval,
    input.reminderNextOn
  );
  const now = new Date().toISOString();
  const id = randomUUID();
  db.prepare(
    `INSERT INTO submissions
      (id, manuscript_id, journal_id, status, submitted_on, expected_on, tags, notes,
       reminder_mode, reminder_interval_days, reminder_time, reminder_next_on,
       reminder_enabled, created, updated)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    manuscriptId,
    journalId,
    status,
    submittedOn,
    expectedOn,
    JSON.stringify(tags),
    notes,
    reminderMode,
    interval,
    reminderTime,
    reminderNextOn,
    input.reminderEnabled === false ? 0 : 1,
    now,
    now
  );
  // 初次记录始终落一个“已投稿”阶段；如果用户直接给了其他状态，仍保留真实投稿日期。
  db.prepare(
    `INSERT INTO submission_stages
      (id, submission_id, kind, label, occurred_on, expected_on, feedback, note, sort_order, created, updated)
     VALUES (?, ?, 'submitted', '', ?, ?, '', '', 0, ?, ?)`
  ).run(randomUUID(), id, submittedOn, expectedOn, now, now);
  return getSubmission(db, id)!;
}

export function updateSubmission(
  db: DatabaseSync,
  id: string,
  patch: UpdateSubmissionInput
): SubmissionRecord | null {
  const row = db.prepare('SELECT * FROM submissions WHERE id = ?').get(id) as unknown as
    | (SubmissionRow & Record<string, unknown>)
    | undefined;
  if (!row) return null;
  const now = new Date().toISOString();
  let manuscriptId = row.manuscript_id;
  if (patch.manuscriptId?.trim() && patch.manuscriptId.trim() !== row.manuscript_id) {
    const existing = db
      .prepare('SELECT id FROM manuscripts WHERE id = ?')
      .get(patch.manuscriptId.trim()) as { id?: string } | undefined;
    if (!existing?.id) throw new Error('稿件系列不存在');
    manuscriptId = existing.id;
  }
  if (patch.manuscriptTitle !== undefined) {
    const title = text(patch.manuscriptTitle, '稿件标题', NAME_LIMIT);
    db.prepare('UPDATE manuscripts SET title = ?, updated = ? WHERE id = ?').run(
      title,
      now,
      manuscriptId
    );
  }
  if (patch.writingId !== undefined) {
    db.prepare('UPDATE manuscripts SET writing_id = ?, updated = ? WHERE id = ?').run(
      normalizeWritingId(db, patch.writingId),
      now,
      manuscriptId
    );
  }
  let journalId = row.journal_id;
  if (patch.journalName !== undefined && patch.journalName.trim()) {
    journalId = ensureJournal(db, patch.journalName, patch.journalLevel, patch.journalUrl);
  } else if (patch.journalLevel !== undefined || patch.journalUrl !== undefined) {
    const existing = db
      .prepare('SELECT name FROM journals WHERE id = ?')
      .get(row.journal_id) as { name: string } | undefined;
    if (existing) {
      journalId = ensureJournal(
        db,
        existing.name,
        patch.journalLevel ?? undefined,
        patch.journalUrl ?? undefined
      );
    }
  }
  const status = patch.status === undefined ? row.status : normalizeStatus(patch.status);
  const submittedOn =
    patch.submittedOn === undefined
      ? row.submitted_on
      : dateOnly(patch.submittedOn, '投稿日期', false);
  // 预计日期属于**当前阶段**：旧调用传 expectedOn 时改的是最新阶段，不是投稿本身。
  let expectedOn = latestStageExpectedOn(db, id);
  if (patch.expectedOn !== undefined) {
    expectedOn = dateOnly(patch.expectedOn, '预计日期');
    const latest = latestStage(listStages(db, id));
    if (latest) {
      db.prepare('UPDATE submission_stages SET expected_on = ?, updated = ? WHERE id = ?').run(
        expectedOn,
        now,
        latest.id
      );
    }
  }
  const tags = patch.tags === undefined ? parseTags(row.tags) : normalizeTags(patch.tags);
  const notes = patch.notes === undefined ? row.notes ?? '' : text(patch.notes, '个人备注', NOTES_LIMIT);
  const reminderMode =
    patch.reminderMode === undefined
      ? normalizeReminderMode(row.reminder_mode)
      : normalizeReminderMode(patch.reminderMode);
  const interval =
    patch.reminderIntervalDays === undefined
      ? Number(row.reminder_interval_days ?? 14)
      : normalizeInterval(patch.reminderIntervalDays);
  const reminderTime =
    patch.reminderTime === undefined ? row.reminder_time ?? '09:00' : timeOnly(patch.reminderTime);
  const reminderNextOn =
    patch.reminderNextOn !== undefined
      ? dateOnly(patch.reminderNextOn, '下次提醒')
      : nextReminder(reminderMode, submittedOn, expectedOn, interval, '');
  const reminderEnabled =
    patch.reminderEnabled === undefined
      ? Number(row.reminder_enabled ?? 1) === 1
      : patch.reminderEnabled;
  const archived = patch.archived === undefined ? Number(row.archived ?? 0) === 1 : patch.archived;
  db.prepare(
    `UPDATE submissions
        SET manuscript_id = ?, journal_id = ?, status = ?, submitted_on = ?, expected_on = ?,
            tags = ?, notes = ?, reminder_mode = ?, reminder_interval_days = ?, reminder_time = ?,
            reminder_next_on = ?, reminder_enabled = ?, archived = ?, updated = ?
      WHERE id = ?`
  ).run(
    manuscriptId,
    journalId,
    status,
    submittedOn,
    expectedOn,
    JSON.stringify(tags),
    notes,
    reminderMode,
    interval,
    reminderTime,
    reminderNextOn,
    reminderEnabled ? 1 : 0,
    archived ? 1 : 0,
    now,
    id
  );
  return getSubmission(db, id);
}

export function deleteSubmission(db: DatabaseSync, id: string): boolean {
  const exists = db.prepare('SELECT id FROM submissions WHERE id = ?').get(id);
  if (!exists) return false;
  db.prepare('DELETE FROM submissions WHERE id = ?').run(id);
  // 孤儿 manuscript/journal 不强制删除：同一稿件可能还有其他投稿；期刊用于历史统计。
  return true;
}

export function addSubmissionStage(
  db: DatabaseSync,
  submissionId: string,
  input: CreateSubmissionStageInput
): SubmissionRecord {
  const submission = db
    .prepare('SELECT id FROM submissions WHERE id = ?')
    .get(submissionId) as { id?: string } | undefined;
  if (!submission) throw new Error('投稿记录不存在');
  const kind = normalizeStageKind(input.kind);
  const occurredOn = dateOnly(input.occurredOn, '阶段日期', false);
  const expectedOn = dateOnly(input.expectedOn, '预计完成日期');
  const feedback = text(input.feedback, '反馈意见', FEEDBACK_LIMIT);
  const note = text(input.note, '阶段备注', FEEDBACK_LIMIT);
  const label = text(input.label, '阶段标题', LABEL_LIMIT);
  const maxRow = db
    .prepare('SELECT COALESCE(MAX(sort_order), -1) AS n FROM submission_stages WHERE submission_id = ?')
    .get(submissionId) as { n?: number } | undefined;
  const sortOrder =
    input.sortOrder === undefined
      ? Number(maxRow?.n ?? -1) + 1
      : Math.max(0, Math.trunc(Number(input.sortOrder)));
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO submission_stages
      (id, submission_id, kind, label, occurred_on, expected_on, feedback, note, sort_order, created, updated)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    randomUUID(),
    submissionId,
    kind,
    label,
    occurredOn,
    expectedOn,
    feedback,
    note,
    sortOrder,
    now,
    now
  );
  const stages = listStages(db, submissionId);
  const nextStatus = STAGE_TO_STATUS[kind];
  if (nextStatus) {
    db.prepare('UPDATE submissions SET status = ?, updated = ? WHERE id = ?').run(
      nextStatus,
      now,
      submissionId
    );
  }
  // 新增阶段意味着进入新的等待期：即使用户已经「检查」过上一阶段，也要重新启用按日期提醒。
  syncStageExpectation(db, submissionId, { rearm: true });
  return getSubmission(db, submissionId)!;
}

export function updateSubmissionStage(
  db: DatabaseSync,
  submissionId: string,
  stageId: string,
  patch: UpdateSubmissionStageInput
): SubmissionRecord | null {
  const row = db
    .prepare('SELECT * FROM submission_stages WHERE id = ? AND submission_id = ?')
    .get(stageId, submissionId) as unknown as StageRow | undefined;
  if (!row) return null;
  const kind = patch.kind === undefined ? normalizeStageKind(row.kind) : normalizeStageKind(patch.kind);
  const occurredOn =
    patch.occurredOn === undefined
      ? row.occurred_on
      : dateOnly(patch.occurredOn, '阶段日期', false);
  const expectedOn =
    patch.expectedOn === undefined
      ? row.expected_on ?? ''
      : dateOnly(patch.expectedOn, '预计完成日期');
  const feedback =
    patch.feedback === undefined ? row.feedback ?? '' : text(patch.feedback, '反馈意见', FEEDBACK_LIMIT);
  const note = patch.note === undefined ? row.note ?? '' : text(patch.note, '阶段备注', FEEDBACK_LIMIT);
  const label = patch.label === undefined ? row.label ?? '' : text(patch.label, '阶段标题', LABEL_LIMIT);
  const sortOrder =
    patch.sortOrder === undefined
      ? Number(row.sort_order ?? 0)
      : Math.max(0, Math.trunc(Number(patch.sortOrder)));
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE submission_stages
        SET kind = ?, label = ?, occurred_on = ?, expected_on = ?, feedback = ?, note = ?,
            sort_order = ?, updated = ?
      WHERE id = ? AND submission_id = ?`
  ).run(
    kind,
    label,
    occurredOn,
    expectedOn,
    feedback,
    note,
    sortOrder,
    now,
    stageId,
    submissionId
  );
  const stages = listStages(db, submissionId);
  const status = statusFromStages(stages, 'submitted');
  db.prepare('UPDATE submissions SET status = ?, updated = ? WHERE id = ?').run(
    status,
    now,
    submissionId
  );
  syncStageExpectation(db, submissionId);
  return getSubmission(db, submissionId);
}

export function deleteSubmissionStage(
  db: DatabaseSync,
  submissionId: string,
  stageId: string
): SubmissionRecord | null {
  const result = db
    .prepare('DELETE FROM submission_stages WHERE id = ? AND submission_id = ?')
    .run(stageId, submissionId);
  if (Number(result.changes ?? 0) === 0) return null;
  const now = new Date().toISOString();
  const stages = listStages(db, submissionId);
  const status = statusFromStages(stages, 'submitted');
  db.prepare('UPDATE submissions SET status = ?, updated = ? WHERE id = ?').run(
    status,
    now,
    submissionId
  );
  syncStageExpectation(db, submissionId);
  return getSubmission(db, submissionId);
}

export function ackSubmissionReminder(db: DatabaseSync, id: string): SubmissionRecord | null {
  const submission = getSubmission(db, id);
  if (!submission) return null;
  const now = new Date().toISOString();
  const next =
    submission.reminderMode === 'date'
      ? ''
      : addDays(today(), submission.reminderIntervalDays);
  db.prepare(
    `UPDATE submissions
        SET reminder_last_notified_on = ?, reminder_next_on = ?, reminder_snoozed_until = '',
            reminder_enabled = ?, updated = ?
      WHERE id = ?`
  ).run(
    today(),
    next,
    submission.reminderMode === 'date' ? 0 : 1,
    now,
    id
  );
  return getSubmission(db, id);
}

export function snoozeSubmissionReminder(
  db: DatabaseSync,
  id: string,
  days: number
): SubmissionRecord | null {
  const submission = getSubmission(db, id);
  if (!submission) return null;
  const n = Math.max(1, Math.min(365, Math.trunc(Number(days) || 3)));
  const until = addDays(today(), n);
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE submissions
        SET reminder_snoozed_until = ?, reminder_next_on = ?, updated = ?
      WHERE id = ?`
  ).run(until, until, now, id);
  return getSubmission(db, id);
}

export function listDueSubmissions(db: DatabaseSync): SubmissionRecord[] {
  return listSubmissions(db, { due: true, limit: 200 }).submissions;
}

export function listJournals(db: DatabaseSync): JournalRecord[] {
  const rows = db
    .prepare(
      `SELECT id, name, level, official_url, created, updated
         FROM journals ORDER BY name ASC`
    )
    .all() as unknown as Array<{
    id: string;
    name: string;
    level: string | null;
    official_url: string | null;
    created: string;
    updated: string;
  }>;
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    level: row.level ?? '',
    officialUrl: row.official_url ?? '',
    created: row.created,
    updated: row.updated
  }));
}

export function listManuscripts(
  db: DatabaseSync,
  options: { writingId?: string } = {}
): ManuscriptRecord[] {
  const where = options.writingId?.trim() ? 'WHERE m.writing_id = ?' : '';
  const params = options.writingId?.trim() ? [options.writingId.trim()] : [];
  const rows = db
    .prepare(
      `SELECT m.id, m.title, m.writing_id, m.created, m.updated, COUNT(s.id) AS n
         FROM manuscripts m LEFT JOIN submissions s ON s.manuscript_id = m.id
        ${where}
        GROUP BY m.id
        ORDER BY m.updated DESC`
    )
    .all(...params) as unknown as Array<{
      id: string;
      title: string;
      writing_id?: string | null;
      created: string;
      updated: string;
      n?: number;
    }>;
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    writingId: row.writing_id ?? '',
    submissionCount: Number(row.n ?? 0),
    created: row.created,
    updated: row.updated
  }));
}

/** 给稿件系列绑定 / 解绑语义写作稿（'' = 解除关联）。 */
export function linkManuscriptWriting(
  db: DatabaseSync,
  manuscriptId: string,
  writingId: string
): ManuscriptRecord | null {
  const existing = db.prepare('SELECT id FROM manuscripts WHERE id = ?').get(manuscriptId) as
    | { id?: string }
    | undefined;
  if (!existing?.id) return null;
  const normalized = normalizeWritingId(db, writingId);
  db.prepare('UPDATE manuscripts SET writing_id = ?, updated = ? WHERE id = ?').run(
    normalized,
    new Date().toISOString(),
    manuscriptId
  );
  return listManuscripts(db).find((item) => item.id === manuscriptId) ?? null;
}

/** 语义写作稿被删除时清掉投稿台系列上的关联，避免留下悬空 id。 */
export function unlinkWriting(db: DatabaseSync, writingId: string): void {
  const id = String(writingId ?? '').trim();
  if (!id) return;
  db.prepare("UPDATE manuscripts SET writing_id = '', updated = ? WHERE writing_id = ?").run(
    new Date().toISOString(),
    id
  );
}

/** 重命名稿件系列；系列名就是稿件标题，会同步到该系列下所有投稿的展示。 */
export function renameManuscript(
  db: DatabaseSync,
  id: string,
  title: string
): ManuscriptRecord | null {
  const existing = db.prepare('SELECT id FROM manuscripts WHERE id = ?').get(id) as
    | { id?: string }
    | undefined;
  if (!existing?.id) return null;
  const nextTitle = text(title, '稿件系列名称', NAME_LIMIT, false);
  db.prepare('UPDATE manuscripts SET title = ?, updated = ? WHERE id = ?').run(
    nextTitle,
    new Date().toISOString(),
    id
  );
  const row = db
    .prepare(
      `SELECT m.id, m.title, m.writing_id, m.created, m.updated, COUNT(s.id) AS n
         FROM manuscripts m LEFT JOIN submissions s ON s.manuscript_id = m.id
        WHERE m.id = ? GROUP BY m.id`
    )
    .get(id) as unknown as {
    id: string;
    title: string;
    writing_id?: string | null;
    created: string;
    updated: string;
    n?: number;
  };
  return {
    id: row.id,
    title: row.title,
    writingId: row.writing_id ?? '',
    submissionCount: Number(row.n ?? 0),
    created: row.created,
    updated: row.updated
  };
}

/** 删除稿件系列；cascade=true 时连同系列下的投稿记录一起删除。 */
export function deleteManuscript(db: DatabaseSync, id: string, cascade = false): boolean {
  const existing = db.prepare('SELECT id FROM manuscripts WHERE id = ?').get(id) as
    | { id?: string }
    | undefined;
  if (!existing?.id) return false;
  const rows = db
    .prepare('SELECT id FROM submissions WHERE manuscript_id = ?')
    .all(id) as unknown as Array<{ id: string }>;
  if (rows.length > 0 && !cascade) {
    throw new Error('这个系列下还有投稿记录，请先删除或移动到其他系列');
  }
  for (const row of rows) deleteSubmission(db, row.id);
  db.prepare('DELETE FROM manuscripts WHERE id = ?').run(id);
  return true;
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round((values.reduce((sum, n) => sum + n, 0) / values.length) * 10) / 10;
}

export interface StatsFilters {
  from?: string;
  to?: string;
}

export function submissionStats(db: DatabaseSync, filters: StatsFilters = {}): SubmissionStats {
  const rows = listSubmissions(db, { limit: 200, archived: false }).submissions.filter((row) => {
    if (filters.from && row.submittedOn < filters.from) return false;
    if (filters.to && row.submittedOn > filters.to) return false;
    return true;
  });
  const active = rows.filter((row) => !TERMINAL_STATUSES.has(row.status)).length;
  const accepted = rows.filter((row) => row.status === 'accepted').length;
  const rejected = rows.filter((row) => row.status === 'rejected').length;
  const withdrawn = rows.filter((row) => row.status === 'withdrawn').length;
  const published = rows.filter((row) => row.status === 'published').length;
  const decided = accepted + rejected;
  const firstDecision: number[] = [];
  const acceptDays: number[] = [];
  const stageDurations = new Map<SubmissionStageKind, number[]>();
  const monthly = new Map<string, { submitted: number; decided: number }>();
  const byJournal = new Map<
    string,
    { journalId: string; journalName: string; count: number; accepted: number; decisionDays: number[]; lastSubmittedOn: string }
  >();
  const byLevel = new Map<string, { level: string; count: number; accepted: number }>();
  for (const row of rows) {
    const month = row.submittedOn.slice(0, 7);
    const bucket = monthly.get(month) ?? { submitted: 0, decided: 0 };
    bucket.submitted += 1;
    monthly.set(month, bucket);
    const journal = byJournal.get(row.journalId) ?? {
      journalId: row.journalId,
      journalName: row.journalName,
      count: 0,
      accepted: 0,
      decisionDays: [] as number[],
      lastSubmittedOn: ''
    };
    journal.count += 1;
    journal.lastSubmittedOn = journal.lastSubmittedOn > row.submittedOn ? journal.lastSubmittedOn : row.submittedOn;
    if (row.status === 'accepted') journal.accepted += 1;
    byJournal.set(row.journalId, journal);
    const levelKey = row.journalLevel || '未分级';
    const level = byLevel.get(levelKey) ?? { level: levelKey, count: 0, accepted: 0 };
    level.count += 1;
    if (row.status === 'accepted') level.accepted += 1;
    byLevel.set(levelKey, level);
    const stages = [...row.stages].sort((a, b) => {
      const byDate = a.occurredOn.localeCompare(b.occurredOn);
      return byDate !== 0 ? byDate : a.sortOrder - b.sortOrder;
    });
    const decisionStage = stages.find((stage) =>
      ['reviews_received', 'accepted', 'rejected'].includes(stage.kind)
    );
    if (decisionStage) {
      const days = daysBetween(row.submittedOn, decisionStage.occurredOn);
      firstDecision.push(days);
      journal.decisionDays.push(days);
      const decisionMonth = decisionStage.occurredOn.slice(0, 7);
      const decisionBucket = monthly.get(decisionMonth) ?? { submitted: 0, decided: 0 };
      decisionBucket.decided += 1;
      monthly.set(decisionMonth, decisionBucket);
    }
    const acceptStage = stages.find((stage) => stage.kind === 'accepted');
    if (acceptStage) acceptDays.push(daysBetween(row.submittedOn, acceptStage.occurredOn));
    for (let index = 0; index < stages.length - 1; index += 1) {
      const current = stages[index]!;
      const next = stages[index + 1]!;
      const list = stageDurations.get(current.kind) ?? [];
      list.push(daysBetween(current.occurredOn, next.occurredOn));
      stageDurations.set(current.kind, list);
    }
  }
  const byStatus = STATUSES.map((status) => ({
    status,
    count: rows.filter((row) => row.status === status).length
  }));
  const stageKindList: SubmissionStageKind[] = [
    'submitted',
    'with_editor',
    'under_review',
    'reviews_received',
    'minor_revision',
    'major_revision',
    'resubmitted'
  ];
  return {
    total: rows.length,
    active,
    accepted,
    rejected,
    withdrawn,
    published,
    decided,
    acceptanceRate: decided > 0 ? Math.round((accepted / decided) * 1000) / 10 : null,
    avgFirstDecisionDays: average(firstDecision),
    avgAcceptDays: average(acceptDays),
    dueReminders: listDueSubmissions(db).length,
    byStatus,
    byLevel: [...byLevel.values()].sort((a, b) => b.count - a.count),
    byJournal: [...byJournal.values()]
      .map((journal) => ({
        journalId: journal.journalId,
        journalName: journal.journalName,
        count: journal.count,
        accepted: journal.accepted,
        avgDecisionDays: average(journal.decisionDays),
        lastSubmittedOn: journal.lastSubmittedOn
      }))
      .sort((a, b) => b.count - a.count),
    monthly: [...monthly.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, value]) => ({ month, ...value })),
    byStage: stageKindList.map((kind) => {
      const durations = stageDurations.get(kind) ?? [];
      return {
        kind,
        label: STAGE_LABELS[kind],
        count: durations.length,
        avgDays: average(durations)
      };
    })
  };
}

export interface SubmissionOperationRecord {
  id: string;
  agentName: string;
  action: string;
  submissionId: string;
  before: SubmissionRecord;
  after: SubmissionRecord;
  created: string;
  undoneAt: string;
}

export function recordSubmissionOperation(
  db: DatabaseSync,
  input: {
    id: string;
    agentName: string;
    action: string;
    submissionId: string;
    before: SubmissionRecord;
    after: SubmissionRecord;
  }
): void {
  db.prepare(
    `INSERT INTO submission_operations
      (id, agent_name, action, submission_id, before_json, after_json, created)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    input.id,
    input.agentName,
    input.action,
    input.submissionId,
    JSON.stringify(input.before),
    JSON.stringify(input.after),
    new Date().toISOString()
  );
}

export function undoSubmissionOperation(
  db: DatabaseSync,
  operationId: string
): SubmissionRecord | null {
  const row = db
    .prepare(
      `SELECT id, agent_name, action, submission_id, before_json, undone_at
         FROM submission_operations WHERE id = ?`
    )
    .get(operationId) as
    | { id: string; submission_id: string; before_json: string; undone_at: string | null }
    | undefined;
  if (!row) return null;
  if (row.undone_at) throw new Error('该投稿变更已经撤销');
  let before: SubmissionRecord;
  try {
    before = JSON.parse(row.before_json) as SubmissionRecord;
  } catch {
    throw new Error('投稿变更快照损坏，无法撤销');
  }
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE submissions
        SET manuscript_id = ?, journal_id = ?, status = ?, submitted_on = ?, expected_on = ?,
            tags = ?, notes = ?, reminder_mode = ?, reminder_interval_days = ?, reminder_time = ?,
            reminder_next_on = ?, reminder_last_notified_on = ?, reminder_snoozed_until = ?,
            reminder_enabled = ?, archived = ?, updated = ?
      WHERE id = ?`
  ).run(
    before.manuscriptId,
    before.journalId,
    before.status,
    before.submittedOn,
    before.expectedOn,
    JSON.stringify(before.tags),
    before.notes,
    before.reminderMode,
    before.reminderIntervalDays,
    before.reminderTime,
    before.reminderNextOn,
    before.reminderLastNotifiedOn,
    before.reminderSnoozedUntil,
    before.reminderEnabled ? 1 : 0,
    before.archived ? 1 : 0,
    now,
    before.id
  );
  db.prepare('DELETE FROM submission_stages WHERE submission_id = ?').run(before.id);
  const insert = db.prepare(
    `INSERT INTO submission_stages
      (id, submission_id, kind, label, occurred_on, expected_on, feedback, note, sort_order,
       created, updated)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const stage of before.stages) {
    insert.run(
      stage.id,
      before.id,
      stage.kind,
      stage.label,
      stage.occurredOn,
      stage.expectedOn ?? '',
      stage.feedback,
      stage.note,
      stage.sortOrder,
      stage.created,
      stage.updated
    );
  }
  db.prepare('UPDATE submission_operations SET undone_at = ? WHERE id = ?').run(now, operationId);
  return getSubmission(db, before.id);
}
