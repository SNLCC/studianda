import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { DocumentSummary, WorkMemberRemoval, WorkSummary } from '@studianda/shared';
import { withTransaction } from './transactions.js';

/**
 * 著作分组域（schema_version 39）：同一著作的多个版本/译本。
 *
 * 设计约束（改这里之前先读）：
 * - 分组**只存主版本指针**，不存题录/标签：题录永远读主版本那一行 documents。
 * - 一个文件仍是一条 documents 行；批注/译文/OCR/检索全挂在 document_id 上，
 *   因此「版本之间」天然隔离，本域不碰这些表。
 * - 不变量：未删除成员 ≥2；主版本必须是未删除成员；成员不足时自动解散
 *   （清 work_id、删 works 行），**绝不删除文献**。
 * - 写操作自己开事务（走 withTransaction，可嵌套），调用方不得再包一层。
 */

/** 分组最少成员数；低于它一律解散。 */
export const WORK_MIN_MEMBERS = 2;

interface WorkRow {
  id: string;
  primary_document_id: string;
  created: string;
}

interface DocumentWorkRow {
  id: string;
  created: string;
  rowid: number;
  deleted: number;
  work_id: string;
}

/** 著作分组结构不一致（诊断/修复用）。 */
export interface WorksIntegrityIssue {
  kind: 'tooFewMembers' | 'missingPrimary' | 'primaryNotMember' | 'orphanWorkId';
  workId: string;
  documentId?: string;
  detail: string;
}

function readWorkRow(db: DatabaseSync, workId: string): WorkRow | undefined {
  return db
    .prepare('SELECT id, primary_document_id, created FROM works WHERE id = ?')
    .get(workId) as WorkRow | undefined;
}

function readDocumentWorkRow(db: DatabaseSync, documentId: string): DocumentWorkRow | undefined {
  return db
    .prepare(
      'SELECT id, created, rowid AS rowid, deleted, work_id FROM documents WHERE id = ?'
    )
    .get(documentId) as DocumentWorkRow | undefined;
}

function activeMemberCount(db: DatabaseSync, workId: string): number {
  const row = db
    .prepare(
      'SELECT COUNT(*) AS n FROM documents WHERE work_id = ? AND deleted = 0'
    )
    .get(workId) as { n?: number } | undefined;
  return Number(row?.n ?? 0);
}

function toWorkSummary(db: DatabaseSync, row: WorkRow): WorkSummary {
  return {
    id: row.id,
    primaryDocumentId: row.primary_document_id,
    createdAt: row.created,
    documentCount: activeMemberCount(db, row.id)
  };
}

function requireWork(db: DatabaseSync, workId: string): WorkRow {
  const row = readWorkRow(db, workId);
  if (!row) throw new Error('著作分组不存在');
  return row;
}

/**
 * 在组内挑选新的主版本：未删除成员里创建最早的（created 相同时取 rowid 小的）。
 * 没有可用成员时返回空串。
 */
function pickPrimary(db: DatabaseSync, workId: string, excludeId = ''): string {
  const rows = db
    .prepare(
      `SELECT id, created, rowid AS rowid FROM documents
       WHERE work_id = ? AND deleted = 0 AND id <> ?
       ORDER BY created ASC, rowid ASC`
    )
    .all(workId, excludeId) as unknown as Array<{ id: string }>;
  return String(rows[0]?.id ?? '');
}

/** 清空一个分组的全部归属并删除分组行（不解散调用方事务）。 */
function clearAndDeleteWork(db: DatabaseSync, workId: string): void {
  db.prepare("UPDATE documents SET work_id = '' WHERE work_id = ?").run(workId);
  db.prepare('DELETE FROM works WHERE id = ?').run(workId);
}

/** 读取分组摘要；不存在返回 null。 */
export function getWorkSummary(db: DatabaseSync, workId: string): WorkSummary | null {
  const row = readWorkRow(db, workId);
  return row ? toWorkSummary(db, row) : null;
}

/** 分组内的成员文献 id，按创建时间升序（主版本在前不一定，由调用方判断）。 */
export function listWorkMemberIds(db: DatabaseSync, workId: string): string[] {
  const rows = db
    .prepare(
      `SELECT id FROM documents WHERE work_id = ? AND deleted = 0
       ORDER BY created ASC, rowid ASC`
    )
    .all(workId) as unknown as Array<{ id: string }>;
  return rows.map((row) => String(row.id));
}

/**
 * 给文献列表批量填充分组信息（一次 works 查询 + 一次计数查询，不按条 N+1）。
 *
 * 悬空 work_id（分组行不存在）按未分组展示，结构问题交给 checkWorks/repairWorks。
 */
export function attachWorkInfo(
  db: DatabaseSync,
  documents: DocumentSummary[]
): DocumentSummary[] {
  const workIds = [...new Set(documents.map((document) => document.workId ?? '').filter(Boolean))];
  if (workIds.length === 0) return documents;
  const marks = workIds.map(() => '?').join(',');
  const workRows = db
    .prepare(`SELECT id, primary_document_id, created FROM works WHERE id IN (${marks})`)
    .all(...workIds) as unknown as WorkRow[];
  const workById = new Map(workRows.map((row) => [row.id, row]));
  const countRows = db
    .prepare(
      `SELECT work_id, COUNT(*) AS n FROM documents
       WHERE deleted = 0 AND work_id IN (${marks}) GROUP BY work_id`
    )
    .all(...workIds) as unknown as Array<{ work_id: string; n: number }>;
  const countById = new Map(countRows.map((row) => [String(row.work_id), Number(row.n)]));
  return documents.map((document) => {
    const workId = document.workId ?? '';
    const work = workId ? workById.get(workId) : undefined;
    if (!work) {
      return { ...document, workId: '', workPrimary: false, workDocumentCount: 0 };
    }
    return {
      ...document,
      workPrimary: work.primary_document_id === document.id,
      workDocumentCount: countById.get(workId) ?? 0
    };
  });
}

/**
 * 手动建组：至少 2 条未删除、且不属于其它分组的文献。
 *
 * 主版本缺省取创建最早的成员；题录仍各自独立，本函数只写 work_id。
 */
export function createWork(
  db: DatabaseSync,
  documentIds: string[],
  primaryDocumentId?: string
): WorkSummary {
  const ids = [...new Set(documentIds.map((id) => String(id ?? '').trim()).filter(Boolean))];
  if (ids.length < WORK_MIN_MEMBERS) {
    throw new Error(`同一著作至少需要 ${WORK_MIN_MEMBERS} 条文献`);
  }
  return withTransaction(db, () => {
    const members = ids.map((id) => {
      const row = readDocumentWorkRow(db, id);
      if (!row) throw new Error('文献不存在');
      if (Number(row.deleted) === 1) throw new Error('文献在回收站，请先恢复再加入著作分组');
      if (row.work_id) throw new Error('文献已属于其它著作分组，请先从原分组移出');
      return row;
    });
    const requested = String(primaryDocumentId ?? '').trim();
    if (requested && !ids.includes(requested)) {
      throw new Error('主版本必须是组内成员');
    }
    const oldest = [...members].sort((left, right) =>
      left.created === right.created
        ? Number(left.rowid) - Number(right.rowid)
        : String(left.created).localeCompare(String(right.created))
    )[0]!;
    const primary = requested || oldest.id;
    const id = randomUUID();
    const created = new Date().toISOString();
    db.prepare('INSERT INTO works(id, primary_document_id, created) VALUES (?, ?, ?)').run(
      id,
      primary,
      created
    );
    const update = db.prepare('UPDATE documents SET work_id = ? WHERE id = ?');
    for (const member of members) update.run(id, member.id);
    return toWorkSummary(db, { id, primary_document_id: primary, created });
  });
}

/** 把文献加入分组（重复加入幂等）。 */
export function addMember(db: DatabaseSync, workId: string, documentId: string): void {
  withTransaction(db, () => {
    const work = requireWork(db, workId);
    const row = readDocumentWorkRow(db, documentId);
    if (!row) throw new Error('文献不存在');
    if (Number(row.deleted) === 1) throw new Error('文献在回收站，请先恢复再加入著作分组');
    if (row.work_id === workId) return;
    if (row.work_id) throw new Error('文献已属于其它著作分组，请先从原分组移出');
    db.prepare('UPDATE documents SET work_id = ? WHERE id = ?').run(workId, documentId);
    if (!work.primary_document_id) {
      db.prepare('UPDATE works SET primary_document_id = ? WHERE id = ?').run(documentId, workId);
    }
  });
}

/**
 * 移出成员；成员不足 2 条时自动解散分组（成员文献不受影响，只失去分组）。
 * 被移出的若是主版本，改选创建最早的未删成员。
 */
export function removeMember(
  db: DatabaseSync,
  workId: string,
  documentId: string
): WorkMemberRemoval {
  return withTransaction(db, () => {
    const work = requireWork(db, workId);
    const row = readDocumentWorkRow(db, documentId);
    if (!row || row.work_id !== workId || Number(row.deleted) === 1) {
      throw new Error('文献不在该著作分组');
    }
    db.prepare("UPDATE documents SET work_id = '' WHERE id = ?").run(documentId);
    if (activeMemberCount(db, workId) < WORK_MIN_MEMBERS) {
      clearAndDeleteWork(db, workId);
      return { dissolved: true, work: null };
    }
    if (work.primary_document_id === documentId) {
      const next = pickPrimary(db, workId);
      db.prepare('UPDATE works SET primary_document_id = ? WHERE id = ?').run(next, workId);
    }
    return { dissolved: false, work: toWorkSummary(db, requireWork(db, workId)) };
  });
}

/** 换主版本：只改 works.primary_document_id，不动题录。 */
export function setPrimary(db: DatabaseSync, workId: string, documentId: string): void {
  withTransaction(db, () => {
    requireWork(db, workId);
    const row = readDocumentWorkRow(db, documentId);
    if (!row || row.work_id !== workId || Number(row.deleted) === 1) {
      throw new Error('主版本必须是组内未删除成员');
    }
    db.prepare('UPDATE works SET primary_document_id = ? WHERE id = ?').run(documentId, workId);
  });
}

/** 解散分组：只清 work_id 并删分组行，文献全部保留。 */
export function dissolveWork(db: DatabaseSync, workId: string): void {
  withTransaction(db, () => {
    requireWork(db, workId);
    clearAndDeleteWork(db, workId);
  });
}

/**
 * 文献被软删除/彻底删除后调用：清掉它的 work_id，并按不变量修正原分组。
 *
 * - 剩余未删除成员 <2 → 解散（成员文献保留，只失去分组）；
 * - 主版本被删且组仍成立 → 改选创建最早的未删成员。
 */
export function reconcileAfterDocumentDetached(db: DatabaseSync, documentId: string): void {
  withTransaction(db, () => {
    const row = readDocumentWorkRow(db, documentId);
    const workId = String(row?.work_id ?? '');
    if (!workId) return;
    db.prepare("UPDATE documents SET work_id = '' WHERE id = ?").run(documentId);
    const work = readWorkRow(db, workId);
    if (!work) return;
    if (activeMemberCount(db, workId) < WORK_MIN_MEMBERS) {
      clearAndDeleteWork(db, workId);
      return;
    }
    if (work.primary_document_id === documentId) {
      const next = pickPrimary(db, workId);
      db.prepare('UPDATE works SET primary_document_id = ? WHERE id = ?').run(next, workId);
    }
  });
}

/**
 * 导入时把「疑似同一著作的另一版本」自动归组（P1/P2 的高置信规则由调用方判定后调用）。
 *
 * - 候选已属于某分组 → 新文献加入该分组；
 * - 候选未分组 → 与候选建组，主版本取候选（更早存在的那条）；
 * - 新文献已在某分组 → 不重复归组，返回 null。
 */
export function ensureGroupForImportedVersion(
  db: DatabaseSync,
  newDocumentId: string,
  candidateId: string
): string | null {
  return withTransaction(db, () => {
    const candidate = readDocumentWorkRow(db, candidateId);
    const imported = readDocumentWorkRow(db, newDocumentId);
    if (!candidate || !imported) return null;
    if (Number(candidate.deleted) === 1 || Number(imported.deleted) === 1) return null;
    if (imported.work_id) return null;
    if (candidate.work_id) {
      const work = readWorkRow(db, candidate.work_id);
      if (!work) {
        // 悬空归属：清掉后按未分组处理（repairWorks 也会做同样的事）。
        db.prepare("UPDATE documents SET work_id = '' WHERE id = ?").run(candidateId);
      } else {
        db.prepare('UPDATE documents SET work_id = ? WHERE id = ?').run(work.id, newDocumentId);
        return work.id;
      }
    }
    const work = createWork(db, [candidateId, newDocumentId], candidateId);
    return work.id;
  });
}

/** 诊断：列出 works 的结构不一致（只读）。 */
export function checkWorks(db: DatabaseSync): WorksIntegrityIssue[] {
  const issues: WorksIntegrityIssue[] = [];
  const workRows = db
    .prepare('SELECT id, primary_document_id FROM works ORDER BY created ASC, rowid ASC')
    .all() as unknown as Array<{ id: string; primary_document_id: string }>;
  for (const work of workRows) {
    const members = listWorkMemberIds(db, work.id);
    if (members.length < WORK_MIN_MEMBERS) {
      issues.push({
        kind: 'tooFewMembers',
        workId: work.id,
        detail: `分组只有 ${members.length} 条未删除成员（至少 ${WORK_MIN_MEMBERS} 条）`
      });
    }
    if (!work.primary_document_id) {
      issues.push({ kind: 'missingPrimary', workId: work.id, detail: '分组没有主版本' });
    } else if (!members.includes(work.primary_document_id)) {
      issues.push({
        kind: 'primaryNotMember',
        workId: work.id,
        documentId: work.primary_document_id,
        detail: '主版本不是组内未删除成员'
      });
    }
  }
  const orphanRows = db
    .prepare(
      `SELECT d.id AS id, d.work_id AS work_id FROM documents d
       LEFT JOIN works w ON w.id = d.work_id
       WHERE d.work_id <> '' AND w.id IS NULL LIMIT 200`
    )
    .all() as unknown as Array<{ id: string; work_id: string }>;
  for (const row of orphanRows) {
    issues.push({
      kind: 'orphanWorkId',
      workId: String(row.work_id),
      documentId: String(row.id),
      detail: 'work_id 指向的分组不存在'
    });
  }
  return issues;
}

/**
 * 幂等修复 works 结构：只解散失效分组 / 清空悬空 work_id，绝不删文献、绝不合并分组。
 * 返回修复的分组数（不含悬空 work_id 条数）。
 */
export function repairWorks(db: DatabaseSync): number {
  return withTransaction(db, () => {
    let fixed = 0;
    const issues = checkWorks(db);
    const handled = new Set<string>();
    for (const issue of issues) {
      if (issue.kind === 'orphanWorkId' && issue.documentId) {
        db.prepare("UPDATE documents SET work_id = '' WHERE id = ?").run(issue.documentId);
        continue;
      }
      if (handled.has(issue.workId)) continue;
      const work = readWorkRow(db, issue.workId);
      if (!work) continue;
      // 成员不足 / 主版本失效都按「解散」处理：分组本身已不满足不变量。
      clearAndDeleteWork(db, issue.workId);
      handled.add(issue.workId);
      fixed += 1;
    }
    return fixed;
  });
}

/** 「疑似同一著作」候选（只含未分组文献；不自动建组）。 */
export interface WorkSuggestionCandidate {
  key: string;
  reason: 'doi' | 'titleAuthor';
  documentIds: string[];
}

/** 取第一作者的归一化键（与查重同一口径：按 、,，;； 切分取第一段）。 */
function suggestionAuthorKey(value: string): string {
  return String(value ?? '')
    .split(/[、,，;；]/)[0]
    ?.normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '') ?? '';
}

/**
 * 列出「疑似同一著作」的未分组候选（P2-2）：只在 deleted=0 且 work_id='' 的文献里找，
 * 不会把已分组的文献再拿出来凑组。
 *
 * 判据（与导入查重的候选口径一致，但不自动裁决）：
 * - DOI 相同；
 * - `title_key` 相同且第一作者相同。
 * 返回稳定的 key（成员 id 排序后拼接），供「忽略」持久化。
 */
export function suggestWorkGroups(db: DatabaseSync, limit = 20): WorkSuggestionCandidate[] {
  const rows = db
    .prepare(
      `SELECT id, title_key, doi, author FROM documents
       WHERE deleted = 0 AND work_id = ''
       ORDER BY created ASC, rowid ASC LIMIT 5000`
    )
    .all() as unknown as Array<{
    id: string;
    title_key: string;
    doi: string;
    author: string;
  }>;
  const byDoi = new Map<string, string[]>();
  const byTitleAuthor = new Map<string, string[]>();
  for (const row of rows) {
    const id = String(row.id ?? '');
    if (!id) continue;
    const doi = String(row.doi ?? '').trim().toLowerCase();
    if (doi) {
      const list = byDoi.get(doi);
      if (list) list.push(id);
      else byDoi.set(doi, [id]);
    }
    const titleKey = String(row.title_key ?? '').trim();
    const authorKey = suggestionAuthorKey(String(row.author ?? ''));
    if (titleKey && authorKey) {
      const key = `${titleKey}\u0000${authorKey}`;
      const list = byTitleAuthor.get(key);
      if (list) list.push(id);
      else byTitleAuthor.set(key, [id]);
    }
  }
  const used = new Set<string>();
  const suggestions: WorkSuggestionCandidate[] = [];
  const push = (reason: WorkSuggestionCandidate['reason'], ids: string[]): void => {
    const documentIds = [...new Set(ids)].filter((id) => !used.has(id));
    if (documentIds.length < WORK_MIN_MEMBERS) return;
    documentIds.sort();
    for (const id of documentIds) used.add(id);
    suggestions.push({ key: `${reason}:${documentIds.join('|')}`, reason, documentIds });
  };
  for (const ids of byDoi.values()) push('doi', ids);
  for (const ids of byTitleAuthor.values()) push('titleAuthor', ids);
  return suggestions
    .sort((left, right) =>
      left.reason === right.reason
        ? left.key.localeCompare(right.key)
        : left.reason === 'doi'
          ? -1
          : 1
    )
    .slice(0, limit);
}
