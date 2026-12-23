import type { DatabaseSync } from 'node:sqlite';
import type {
  StructureAnchorRow,
  StructureMapRow,
  StructurePairRow,
  StructureTagRow,
  StructureTypeCandidate,
  StructureTypeRow
} from '@studianda/shared';
import { withTransaction } from './transactions.js';
import { listReports } from './structure.js';

/**
 * 结构库的裁决层（标签 / 类型 / 闭包 / 锚点）。
 *
 * 产品内核是「模型只提议、库主裁决」，所以这里没有一步到位的自动化：
 * - 标签：只累积；合并要人点，合并后走闭包映射（**永远单跳**，只改右值不追加行）；
 * - 类型：候选来自篇目的新类型宣告；新立 / 并入 / 驳回都由人裁决；
 * - 锚点：库主打分，用来校准评分口径（不是相似度匹配）。
 *
 * 所有写操作自己开事务（withTransaction 可嵌套），调用方不要再包。
 */

type TagRow = StructureTagRow;
type TypeRow = StructureTypeRow;
type MapRow = StructureMapRow;
type PairRow = StructurePairRow;
type AnchorRow = StructureAnchorRow;
type TypeCandidate = StructureTypeCandidate;

function asJsonArray(raw: unknown): string[] {
  try {
    const parsed = JSON.parse(String(raw ?? '[]'));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function readTags(db: DatabaseSync): TagRow[] {
  const rows = db
    .prepare('SELECT label, first_report, first_on, action, status, note FROM structure_tags ORDER BY created, label')
    .all() as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    label: String(row.label ?? ''),
    firstReport: String(row.first_report ?? ''),
    firstOn: String(row.first_on ?? ''),
    action: String(row.action ?? ''),
    status: String(row.status ?? 'active'),
    note: String(row.note ?? '')
  }));
}

export function readTypes(db: DatabaseSync): TypeRow[] {
  const rows = db
    .prepare(
      `SELECT t.name, t.definition, t.merged_from, t.subsyntax, t.status,
              (SELECT COUNT(*) FROM structure_reports r WHERE r.new_type = t.name AND r.status = 'ok') AS report_count
         FROM structure_types t
        ORDER BY t.created, t.name`
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    name: String(row.name ?? ''),
    definition: String(row.definition ?? ''),
    mergedFrom: asJsonArray(row.merged_from),
    subsyntax: String(row.subsyntax ?? ''),
    status: String(row.status ?? 'candidate'),
    reportCount: Number(row.report_count ?? 0)
  }));
}

export function readMap(db: DatabaseSync): MapRow[] {
  const rows = db
    .prepare('SELECT original, current, pinned FROM structure_type_map ORDER BY original')
    .all() as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    original: String(row.original ?? ''),
    current: String(row.current ?? ''),
    pinned: Number(row.pinned ?? 0) === 1
  }));
}

export function readPairs(db: DatabaseSync): PairRow[] {
  const rows = db
    .prepare('SELECT pair_key, a, b, evidence, suggested_on, decision, decided_on, round FROM structure_tag_pairs ORDER BY suggested_on, pair_key')
    .all() as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    pairKey: String(row.pair_key ?? ''),
    a: String(row.a ?? ''),
    b: String(row.b ?? ''),
    evidence: String(row.evidence ?? ''),
    suggestedOn: String(row.suggested_on ?? ''),
    decision: String(row.decision ?? ''),
    decidedOn: String(row.decided_on ?? ''),
    round: Number(row.round ?? 0)
  }));
}

export function readAnchors(db: DatabaseSync): AnchorRow[] {
  const rows = db
    .prepare(
      'SELECT id, report_slug, title, authors, year, venue, text_type, score, rationale, anchor_on, recorded_by, entry_ref FROM structure_anchors ORDER BY anchor_on DESC, id'
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: String(row.id ?? ''),
    reportSlug: String(row.report_slug ?? ''),
    title: String(row.title ?? ''),
    authors: String(row.authors ?? ''),
    year: String(row.year ?? ''),
    venue: String(row.venue ?? ''),
    textType: String(row.text_type ?? ''),
    score: Number(row.score ?? 0),
    rationale: String(row.rationale ?? ''),
    anchorOn: String(row.anchor_on ?? ''),
    recordedBy: String(row.recorded_by ?? ''),
    entryRef: String(row.entry_ref ?? '')
  }));
}

/** 类型候选：篇目里宣告过、但还没被裁决掉的类型名（含出现篇目）。 */
export function typeCandidates(db: DatabaseSync, dataDir: string): TypeCandidate[] {
  const decided = new Set(
    readTypes(db)
      .filter((type) => type.status === 'active' || type.status.startsWith('merged:'))
      .map((type) => type.name)
  );
  const groups = new Map<string, string[]>();
  for (const report of listReports(dataDir)) {
    if (report.status !== 'ok' || !report.newType) continue;
    if (decided.has(report.newType)) continue;
    const bucket = groups.get(report.newType) ?? [];
    bucket.push(report.slug);
    groups.set(report.newType, bucket);
  }
  return [...groups.entries()].map(([name, reports]) => ({ name, reports }));
}

/**
 * 标签簇：按「同一篇里共同出现」建图，取连通分量（≥3 个标签）。
 *
 * 这是分族的前提——"簇"必须有明确来源，否则模型只会凭空分组。
 */
export function listTagClusters(
  db: DatabaseSync,
  dataDir: string
): Array<{ id: string; tags: string[]; papers: number }> {
  const reports = listReports(dataDir).filter((report) => report.status === 'ok');
  const parent = new Map<string, string>();
  const find = (value: string): string => {
    let current = value;
    while (parent.get(current) !== current) {
      const next = parent.get(current);
      if (!next) return current;
      current = next;
    }
    return current;
  };
  const union = (a: string, b: string): void => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootB, rootA);
  };
  for (const report of reports) {
    const tags = [...new Set(report.tags.filter(Boolean))];
    for (const tag of tags) if (!parent.has(tag)) parent.set(tag, tag);
    for (let index = 1; index < tags.length; index += 1) union(tags[0] as string, tags[index] as string);
  }

  const groups = new Map<string, string[]>();
  for (const tag of parent.keys()) {
    const root = find(tag);
    const bucket = groups.get(root) ?? [];
    bucket.push(tag);
    groups.set(root, bucket);
  }

  const clusters: Array<{ id: string; tags: string[]; papers: number }> = [];
  for (const tags of groups.values()) {
    if (tags.length < 3) continue;
    const papers = reports.filter((report) => tags.filter((tag) => report.tags.includes(tag)).length >= 2).length;
    clusters.push({
      id: tags.slice().sort().join('|'),
      tags: tags.slice().sort(),
      papers
    });
  }
  return clusters.sort((a, b) => b.papers - a.papers);
}

function pairKey(a: string, b: string): { key: string; a: string; b: string } {
  const left = a.trim();
  const right = b.trim();
  return left.localeCompare(right) <= 0
    ? { key: `${left} vs ${right}`, a: left, b: right }
    : { key: `${right} vs ${left}`, a: right, b: left };
}

/**
 * 共现入队：两个标签在同一批篇目里反复同时出现，才值得问一句"是不是一回事"。
 *
 * 只提议、不裁决；已入队的对不重复写。
 */
export function suggestPairs(
  db: DatabaseSync,
  dataDir: string,
  options: { threshold?: number; today?: string } = {}
): { scanned: number; written: number; candidates: Array<{ a: string; b: string; papers: number }> } {
  const threshold = Math.max(2, Math.floor(options.threshold ?? 2));
  const today = options.today ?? new Date().toISOString().slice(0, 10);
  const reports = listReports(dataDir).filter((report) => report.status === 'ok');
  const counts = new Map<string, { a: string; b: string; papers: number; examples: string[] }>();
  for (const report of reports) {
    const tags = [...new Set(report.tags.filter(Boolean))];
    for (let i = 0; i < tags.length; i += 1) {
      for (let j = i + 1; j < tags.length; j += 1) {
        const pair = pairKey(tags[i]!, tags[j]!);
        const entry = counts.get(pair.key) ?? { a: pair.a, b: pair.b, papers: 0, examples: [] };
        entry.papers += 1;
        if (entry.examples.length < 3) entry.examples.push(report.slug);
        counts.set(pair.key, entry);
      }
    }
  }

  const merged = new Set(readTags(db).filter((tag) => tag.status.startsWith('merged:')).map((tag) => tag.label));
  const existing = new Set(readPairs(db).map((pair) => pair.pairKey));
  const qualifying = [...counts.entries()].filter(
    ([, entry]) => entry.papers >= threshold && !merged.has(entry.a) && !merged.has(entry.b)
  );

  let written = 0;
  withTransaction(db, () => {
    for (const [key, entry] of qualifying) {
      if (existing.has(key)) continue;
      db.prepare(
        'INSERT INTO structure_tag_pairs(pair_key, a, b, evidence, suggested_on, decision, decided_on, round) VALUES (?, ?, ?, ?, ?, \'\', \'\', 0)'
      ).run(key, entry.a, entry.b, `共现 ${entry.papers} 篇：${entry.examples.join('、')}`, today);
      written += 1;
    }
  });

  return {
    scanned: reports.length,
    written,
    candidates: qualifying.map(([, entry]) => ({ a: entry.a, b: entry.b, papers: entry.papers }))
  };
}

/** 判定「两个标签不是一回事」：只填裁决格，不动标签与映射。 */
export function applyPairIndependent(
  db: DatabaseSync,
  input: { pairKey: string; date: string; reason?: string }
): { ok: true; pairKey: string; decision: 'independent' } {
  const key = input.pairKey.trim();
  if (!key.includes(' vs ')) throw new Error('pairKey 必须是「A vs B」的形状');
  const result = db
    .prepare("UPDATE structure_tag_pairs SET decision = 'independent', decided_on = ?, evidence = CASE WHEN ? <> '' THEN evidence || '；' || ? ELSE evidence END WHERE pair_key = ?")
    .run(input.date, input.reason ?? '', input.reason ?? '', key);
  if (Number(result.changes ?? 0) === 0) throw new Error('复核队列里没有这一对');
  return { ok: true, pairKey: key, decision: 'independent' };
}

/**
 * 标签合并：合并方标记 `merged:<目标>`，写入闭包映射（单跳），回填复核队列。
 *
 * 幂等：目标未变时重复调用不产生新日志。
 */
export function applyTagMerge(
  db: DatabaseSync,
  input: { mergedLabel: string; target: string; date: string; decidedBy?: string; evidence?: string }
): { ok: true; merged: string; now: string; idempotent: boolean } {
  const merged = input.mergedLabel.trim();
  const target = input.target.trim();
  if (!merged || !target) throw new Error('mergedLabel 与 target 都不能为空');
  if (merged === target) throw new Error('不能把标签合并到它自己');

  return withTransaction(db, () => {
    const tag = db.prepare('SELECT status FROM structure_tags WHERE label = ?').get(merged) as { status?: string } | undefined;
    if (!tag) throw new Error(`标签库里没有「${merged}」`);
    const current = db.prepare('SELECT current FROM structure_type_map WHERE original = ?').get(merged) as { current?: string } | undefined;
    const idempotent = String(tag.status ?? '') === `merged:${target}` && current?.current === target;
    if (idempotent) return { ok: true as const, merged, now: target, idempotent: true };

    db.prepare("UPDATE structure_tags SET status = ? WHERE label = ?").run(`merged:${target}`, merged);
    db.prepare(
      'INSERT INTO structure_type_map(original, current, pinned, updated) VALUES (?, ?, 0, CURRENT_TIMESTAMP) ON CONFLICT(original) DO UPDATE SET current = excluded.current, updated = CURRENT_TIMESTAMP'
    ).run(merged, target);
    db.prepare(
      'INSERT INTO structure_type_map_log(original, from_type, to_type, reason, actor) VALUES (?, ?, ?, ?, ?)'
    ).run(merged, current?.current ?? '', target, input.evidence ?? '', input.decidedBy ?? '');
    // 回填复核队列：这一对里只要有一方是这个标签，就记成 merged。
    db.prepare(
      "UPDATE structure_tag_pairs SET decision = 'merged', decided_on = ? WHERE decision = '' AND (a = ? OR b = ?)"
    ).run(input.date, merged, merged);

    return { ok: true as const, merged, now: target, idempotent: false };
  });
}

/**
 * 类型裁决：新立 / 并入 / 驳回。
 * - 并入 = 当前类型标记 `merged:<目标>` + 映射表单跳 + 目标的 merged_from 追加；
 * - 驳回 = 状态改 `rejected`（候选保留，便于回看为什么否掉）。
 */
export function applyTypeRuling(
  db: DatabaseSync,
  input: {
    action: 'create' | 'merge' | 'reject';
    name: string;
    target?: string;
    definition?: string;
    date: string;
    reason?: string;
  }
): { ok: true; action: string; name: string; now?: string } {
  const name = input.name.trim();
  if (!name) throw new Error('类型名不能为空');
  const today = input.date;

  return withTransaction(db, () => {
    const existing = db.prepare('SELECT status, merged_from FROM structure_types WHERE name = ?').get(name) as
      | { status?: string; merged_from?: string }
      | undefined;

    if (input.action === 'create') {
      if (existing && existing.status !== 'rejected') throw new Error(`类型「${name}」已存在`);
      if (existing) {
        db.prepare("UPDATE structure_types SET status = 'active', definition = ?, updated = CURRENT_TIMESTAMP WHERE name = ?").run(
          input.definition ?? '',
          name
        );
      } else {
        db.prepare("INSERT INTO structure_types(name, definition, merged_from, subsyntax, status, report_count) VALUES (?, ?, '[]', '', 'active', 0)").run(
          name,
          input.definition ?? ''
        );
      }
      return { ok: true as const, action: 'create', name };
    }

    if (!existing) throw new Error(`类型「${name}」不在类型库里`);

    if (input.action === 'reject') {
      db.prepare("UPDATE structure_types SET status = 'rejected', updated = CURRENT_TIMESTAMP WHERE name = ?").run(name);
      return { ok: true as const, action: 'reject', name };
    }

    const target = (input.target ?? '').trim();
    if (!target || target === name) throw new Error('并入目标不能为空，也不能是它自己');
    const targetRow = db.prepare('SELECT status, merged_from FROM structure_types WHERE name = ?').get(target) as
      | { status?: string; merged_from?: string }
      | undefined;
    if (!targetRow) throw new Error(`并入目标「${target}」不在类型库里`);
    if (String(targetRow.status ?? '').startsWith('merged:')) throw new Error('并入目标本身已被并入，请先归一');

    db.prepare('UPDATE structure_types SET status = ?, updated = CURRENT_TIMESTAMP WHERE name = ?').run(`merged:${target}`, name);
    db.prepare(
      'INSERT INTO structure_type_map(original, current, pinned, updated) VALUES (?, ?, 0, CURRENT_TIMESTAMP) ON CONFLICT(original) DO UPDATE SET current = excluded.current, updated = CURRENT_TIMESTAMP'
    ).run(name, target);
    db.prepare(
      'INSERT INTO structure_type_map_log(original, from_type, to_type, reason, actor) VALUES (?, ?, ?, ?, ?)'
    ).run(name, '', target, input.reason ?? '', '');
    const mergedFrom = [...new Set([...asJsonArray(targetRow.merged_from), name])];
    db.prepare('UPDATE structure_types SET merged_from = ? WHERE name = ?').run(JSON.stringify(mergedFrom), target);
    return { ok: true as const, action: 'merge', name, now: target };
  });
}

/**
 * 闭包归一：把映射压平成单跳（只改右值、不追加行）。
 *
 * 成环时**拒绝写**（返回 cycle），留给库主裁决——自动断开一条边是猜。
 */
export function normalizeMap(db: DatabaseSync): { changed: number; rows: number; cycle: string[] } {
  return withTransaction(db, () => {
    const rows = readMap(db);
    const table = new Map(rows.map((row) => [row.original, row.current]));
    const resolved = new Map<string, string>();
    const cycles: string[] = [];

    for (const row of rows) {
      let current = row.current;
      const seen = new Set<string>([row.original]);
      while (table.has(current) && table.get(current) !== current) {
        if (seen.has(current)) {
          cycles.push(current);
          break;
        }
        seen.add(current);
        current = table.get(current) as string;
      }
      if (cycles.length === 0) resolved.set(row.original, current);
    }

    if (cycles.length > 0) return { changed: 0, rows: rows.length, cycle: [...new Set(cycles)] };

    let changed = 0;
    for (const row of rows) {
      const next = resolved.get(row.original);
      if (!next || next === row.current) continue;
      db.prepare('UPDATE structure_type_map SET current = ?, updated = CURRENT_TIMESTAMP WHERE original = ?').run(next, row.original);
      db.prepare(
        'INSERT INTO structure_type_map_log(original, from_type, to_type, reason, actor) VALUES (?, ?, ?, ?, ?)'
      ).run(row.original, row.current, next, 'normalize', '');
      // 标签状态跟着当前类型走，避免"标签还指着已并入的旧类型"。
      const tag = db.prepare('SELECT status FROM structure_tags WHERE label = ?').get(row.original) as { status?: string } | undefined;
      if (tag) db.prepare('UPDATE structure_tags SET status = ? WHERE label = ?').run(`merged:${next}`, row.original);
      changed += 1;
    }
    return { changed, rows: rows.length, cycle: [] };
  });
}

export function commitAnchor(
  db: DatabaseSync,
  input: {
    id: string;
    reportSlug?: string;
    title: string;
    authors?: string;
    year?: string;
    venue?: string;
    textType: string;
    score: number;
    rationale: string;
    anchorOn: string;
    recordedBy?: string;
    entryRef?: string;
  }
): { ok: true; id: string } {
  const id = input.id.trim();
  if (!id) throw new Error('锚点 id 不能为空');
  if (!input.textType.trim()) throw new Error('文本类型不能为空');
  if (!input.rationale.trim() || input.rationale.trim().length < 10) throw new Error('打分理由至少 10 个字');
  if (!Number.isFinite(input.score) || input.score < 1 || input.score > 10) throw new Error('分数必须是 1–10');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.anchorOn)) throw new Error('打分日期必须是 YYYY-MM-DD');
  const exists = db.prepare('SELECT id FROM structure_anchors WHERE id = ?').get(id);
  if (exists) throw new Error(`锚点「${id}」已存在（只增不改）`);
  db.prepare(
    'INSERT INTO structure_anchors(id, report_slug, title, authors, year, venue, text_type, score, rationale, anchor_on, recorded_by, entry_ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    id,
    input.reportSlug ?? '',
    input.title.trim(),
    input.authors ?? '',
    input.year ?? '',
    input.venue ?? '',
    input.textType.trim(),
    input.score,
    input.rationale.trim(),
    input.anchorOn,
    input.recordedBy ?? '',
    input.entryRef ?? ''
  );
  return { ok: true, id };
}

/** 盲打比对：阈值固定 2 分（暂定参数，和原版一致）。 */
export function compareAnchor(
  db: DatabaseSync,
  input: { anchorId: string; blindScore: number }
): { ok: true; anchorScore: number; blindScore: number; diff: number; threshold: number; pass: boolean } {
  const row = db.prepare('SELECT score FROM structure_anchors WHERE id = ?').get(input.anchorId) as { score?: number } | undefined;
  if (!row) throw new Error('锚点不存在');
  const anchorScore = Number(row.score ?? 0);
  const diff = Math.abs(anchorScore - input.blindScore);
  const threshold = 2;
  return {
    ok: true,
    anchorScore,
    blindScore: input.blindScore,
    diff,
    threshold,
    pass: diff <= threshold
  };
}
