import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CitationPart, SavedCitationPart } from '@studianda/shared';
import { normalizeCitationPart } from '../citation/writing.js';
import { validateCitationPart } from '../writing/manuscript-validate.js';

/**
 * 文献条目下保存的常用析出条目：只保存用户选择的析出覆盖题录，不改动文献本身。
 * `part_json` 是规范化后的 CitationPart；同一文献下相同内容复用同一条目。
 */
interface SavedPartRow {
  id: string;
  document_id: string;
  part_json: string;
  created: string;
  updated: string;
}

function rowToRecord(row: SavedPartRow): SavedCitationPart {
  const parsed = JSON.parse(row.part_json) as unknown;
  validateCitationPart(parsed);
  return {
    id: row.id,
    documentId: row.document_id,
    part: normalizeCitationPart(parsed as CitationPart),
    created: row.created,
    updated: row.updated
  };
}

function cleanPart(raw: unknown): { normalized: CitationPart; json: string } {
  validateCitationPart(raw);
  const normalized = normalizeCitationPart(raw as CitationPart);
  return { normalized, json: JSON.stringify(normalized) };
}

export function listCitationParts(db: DatabaseSync, documentId: string): SavedCitationPart[] {
  const rows = db
    .prepare(
      `SELECT id, document_id, part_json, created, updated
         FROM document_citation_parts
        WHERE document_id = ? AND deleted = 0
        ORDER BY updated DESC, created DESC`
    )
    .all(documentId) as unknown as SavedPartRow[];
  return rows.flatMap((row) => {
    try {
      return [rowToRecord(row)];
    } catch {
      return [];
    }
  });
}

export function getCitationPart(
  db: DatabaseSync,
  documentId: string,
  id: string,
  includeDeleted = false
): SavedCitationPart | null {
  const row = db
    .prepare(
      `SELECT id, document_id, part_json, created, updated
         FROM document_citation_parts
        WHERE id = ? AND document_id = ?${includeDeleted ? '' : ' AND deleted = 0'}`
    )
    .get(id, documentId) as SavedPartRow | undefined;
  if (!row) return null;
  try {
    return rowToRecord(row);
  } catch {
    return null;
  }
}

/** 新建常用析出；同一文献下已有内容完全相同的条目时直接复用（不重复创建）。 */
export function createCitationPart(
  db: DatabaseSync,
  documentId: string,
  rawPart: unknown
): SavedCitationPart {
  const { normalized, json } = cleanPart(rawPart);
  const existing = db
    .prepare(
      `SELECT id, document_id, part_json, created, updated
         FROM document_citation_parts
        WHERE document_id = ? AND deleted = 0 AND part_json = ?
        LIMIT 1`
    )
    .get(documentId, json) as SavedPartRow | undefined;
  if (existing) return { ...rowToRecord(existing), part: normalized };
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO document_citation_parts(id, document_id, part_json, created, updated, deleted)
     VALUES(?, ?, ?, ?, ?, 0)`
  ).run(id, documentId, json, now, now);
  return { id, documentId, part: normalized, created: now, updated: now };
}

export function updateCitationPart(
  db: DatabaseSync,
  documentId: string,
  id: string,
  rawPart: unknown
): SavedCitationPart | null {
  const existing = getCitationPart(db, documentId, id);
  if (!existing) return null;
  const { normalized, json } = cleanPart(rawPart);
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE document_citation_parts
        SET part_json = ?, updated = ?
      WHERE id = ? AND document_id = ? AND deleted = 0`
  ).run(json, now, id, documentId);
  return { ...existing, part: normalized, updated: now };
}

export function deleteCitationPart(db: DatabaseSync, documentId: string, id: string): boolean {
  const existing = getCitationPart(db, documentId, id);
  if (!existing) return false;
  db.prepare(
    `UPDATE document_citation_parts SET deleted = 1, updated = ?
      WHERE id = ? AND document_id = ? AND deleted = 0`
  ).run(new Date().toISOString(), id, documentId);
  return true;
}
