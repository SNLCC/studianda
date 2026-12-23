import type {
  DocumentStructureIndex,
  StructureIndexEntry,
  StructurePinRecord
} from '@studianda/shared';

/** 结构修正 pin 在 settings 里的键（按文献存放；随设置一起清理，不新增表）。 */
export function structurePinsKey(documentId: string): string {
  return `structure.pins.${documentId}`;
}

/** 解析 settings 里的 pin JSON；坏数据当空，不阻塞阅读。 */
export function parseStructurePins(value: unknown): StructurePinRecord[] {
  if (typeof value !== 'string' || value.trim() === '') return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    const pins: StructurePinRecord[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const record = item as Record<string, unknown>;
      const action = record.action;
      if (action !== 'end' && action !== 'merge') continue;
      const sectionStart = Number(record.sectionStart);
      if (!Number.isInteger(sectionStart) || sectionStart < 1) continue;
      const endPage = Number(record.endPage);
      pins.push({
        action,
        sectionStart,
        ...(Number.isInteger(endPage) ? { endPage } : {}),
        created: typeof record.created === 'string' ? record.created : ''
      });
    }
    return pins;
  } catch {
    return [];
  }
}

/**
 * 把用户 pin 叠到自动结构上：
 * - end：把该节结束页改到指定页（只缩短，不越过自动结束页，避免吞掉下一节）；
 * - merge：删除该节边界，并把上一节的结束页延伸到该节结束页。
 *
 * 修正只影响当前文献的结构/阅读范围，不改自动识别结果本身。
 */
export function applyStructurePins(
  index: DocumentStructureIndex,
  pins: readonly StructurePinRecord[]
): DocumentStructureIndex {
  if (pins.length === 0) return index;
  let entries: StructureIndexEntry[] = [...index.entries];
  for (const pin of pins) {
    const at = entries.findIndex((entry) => entry.pageStart === pin.sectionStart);
    if (at < 0) continue;
    const target = entries[at]!;
    if (pin.action === 'end' && typeof pin.endPage === 'number') {
      const endPage = Math.min(Math.max(pin.endPage, target.pageStart), target.pageEnd);
      entries = entries.map((entry, position) =>
        position === at ? { ...entry, pageEnd: endPage } : entry
      );
      continue;
    }
    if (pin.action === 'merge' && at > 0) {
      const previous = entries[at - 1]!;
      const mergedEnd = Math.max(previous.pageEnd, target.pageEnd);
      entries = entries
        .filter((_, position) => position !== at)
        .map((entry, position) =>
          position === at - 1 ? { ...entry, pageEnd: mergedEnd } : entry
        );
    }
  }
  const verified = entries.filter((entry) => entry.status === 'verified').length;
  const kept = new Set(entries.map((entry) => entry.id));
  return {
    ...index,
    entries,
    anomalies: (index.anomalies ?? []).filter(
      (anomaly) => !anomaly.entryId || kept.has(anomaly.entryId)
    ),
    stats: {
      ...index.stats,
      merged: entries.length,
      verified,
      needsReview: entries.length - verified
    }
  };
}
