/**
 * 文献级 OCR 覆盖概览（工作台卡片 / 阅读工具栏上的「OCR 32/480」「已完整」标识）。
 *
 * 数据来自 `ocr_pages`（逐页 OCR 的持久记录），不是内存里的任务记录：
 * - 整本 OCR 任务结束、应用重启后，覆盖标识仍然准确；
 * - 内存任务记录（BookOcrJobRecord）只负责「正在跑」的实时进度与暂停/停止，
 *   结束 30 分钟后过期，所以不能拿它当「这本 OCR 过多少页」的依据。
 *
 * 计数口径与 `getPageEdit` 一致：只认与当前文件 sha256 匹配的记录，
 * PDF 被替换/重新导入后旧覆盖自动失效。
 */

import type { DocumentOcrStatus } from '@studianda/shared';
import type { Store } from './store.js';

/** 按文献 id 批量生成 OCR 覆盖状态；不存在的文献不出现在结果里。 */
export function ocrOverview(store: Store, documentIds: string[]): DocumentOcrStatus[] {
  const ids = [...new Set(documentIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) return [];
  const counts = store.ocrPageCounts(ids);
  const rows: DocumentOcrStatus[] = [];
  for (const documentId of ids) {
    const record = counts.get(documentId);
    if (!record) continue;
    const totalPages = Math.max(0, Math.trunc(record.totalPages));
    // 页数未知（pages=0）时宁可报「没识别过」，也不把坏的计数说成已完整。
    const ocrPages =
      totalPages > 0 ? Math.min(totalPages, Math.max(0, Math.trunc(record.ocrPages))) : 0;
    const blankPages = Math.min(ocrPages, Math.max(0, Math.trunc(record.blankPages)));
    rows.push({
      documentId,
      totalPages,
      ocrPages,
      blankPages,
      pendingPages: Math.max(0, totalPages - ocrPages),
      status: ocrPages === 0 ? 'none' : ocrPages >= totalPages ? 'complete' : 'partial'
    });
  }
  return rows;
}
