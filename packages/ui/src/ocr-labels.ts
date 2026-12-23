/**
 * 整本 OCR 的状态文案（工作台卡片/列表行、阅读工具栏共用）。
 *
 * 两类状态必须分开说，否则用户分不清「还在跑」和「已经结束、只是没识别全」：
 * - **任务**（BookOcrJobRecord）：内存里的实时进度，跑完 30 分钟后过期；
 * - **持久覆盖**（DocumentOcrStatus）：库里的逐页 OCR 记录，任务结束/重启应用后仍然有效。
 * 有任务在跑时任务优先；没有任务时才用覆盖。
 */

import type { BookOcrJobRecord, DocumentOcrStatus } from '@studianda/shared';

/** 标识的语气，决定颜色与是否带 role=status（前端按它加 is-* 样式类）。 */
export type OcrBadgeTone = 'running' | 'paused' | 'stalled' | 'failed' | 'partial' | 'complete';

export interface OcrBadge {
  text: string;
  tone: OcrBadgeTone;
  /** 悬停说明：在跑哪一页、还差几页、哪几页失败、为什么。 */
  title: string;
}

/** 任务多久没有更新就算「可能卡住」。远端视觉/MinerU 单页可能很慢，留足 5 分钟。 */
const STALL_MS = 5 * 60 * 1000;

/** 任务是否还在跑（排队 / 识别中 / 暂停 / 停止中）。 */
export function bookOcrActive(job: BookOcrJobRecord | undefined): boolean {
  return (
    job?.state === 'queued' ||
    job?.state === 'running' ||
    job?.state === 'paused' ||
    job?.state === 'cancelling'
  );
}

/** 任务已处理的页数（识别 + 跳过 + 失败）。 */
export function bookOcrProcessed(job: BookOcrJobRecord): number {
  return job.done + job.skipped + job.failed;
}

function agoText(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  return `${hours} 小时前`;
}

/** 时长（用于「已经 N 分钟没有进展」）。 */
function durationText(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / 60000));
  return minutes < 60 ? `${minutes} 分钟` : `${Math.floor(minutes / 60)} 小时`;
}

function failedPagesText(pages: number[] | undefined): string {
  if (!pages || pages.length === 0) return '';
  const shown = pages.slice(0, 12).join('、');
  return pages.length > 12 ? `${shown} 等 ${pages.length} 页` : shown;
}

function completeTitle(total: number, blankPages: number): string {
  const notes = [`整本 OCR 已识别全部 ${total} 页`];
  if (blankPages > 0) notes.push(`其中 ${blankPages} 页没有文字（可能是空白页或图版页）`);
  notes.push('识别记录保存在本机，重启后仍在');
  return `${notes.join('，')}。`;
}

/**
 * 生成卡片/行/工具栏上的 OCR 标识。
 *
 * - 任务在跑：`OCR 识别中 367/376`；超过 5 分钟没进展改成 `… · N 分钟无进展`；
 * - 任务结束但有失败页：`OCR 367/376 · 9 页失败`（悬停列出页号与原因）；
 * - 没有任务：`OCR 367/376 · 差 9 页`（静态覆盖，不是正在跑）；全部识别过是 `OCR 已完整 376/376`；
 * - 从没识别过：返回 null（不占位置）。
 */
export function ocrBadge(
  job: BookOcrJobRecord | undefined,
  status: DocumentOcrStatus | undefined,
  now = Date.now()
): OcrBadge | null {
  if (job && bookOcrActive(job)) {
    const processed = Math.min(job.total, bookOcrProcessed(job));
    if (job.state === 'paused') {
      return {
        text: `OCR 已暂停 ${processed}/${job.total}`,
        tone: 'paused',
        title: `整本 OCR 已暂停（第 ${job.currentPage} 页）。点「继续」接着识别；识别只在两页之间暂停。`
      };
    }
    if (job.state === 'cancelling') {
      return {
        text: `OCR 停止中 ${processed}/${job.total}`,
        tone: 'paused',
        title: '正在停止整本 OCR；已识别的页会保留。'
      };
    }
    const updatedAt = Date.parse(job.updatedAt);
    const idleMs = Number.isFinite(updatedAt) ? now - updatedAt : 0;
    if (idleMs > STALL_MS) {
      return {
        text: `OCR ${processed}/${job.total} · ${Math.max(1, Math.floor(idleMs / 60000))} 分钟无进展`,
        tone: 'stalled',
        title: `整本 OCR 仍在运行，但已经 ${durationText(idleMs)}没有进展（当前第 ${job.currentPage} 页）。单页识别可能很慢（大图/远端模型），也可能已卡住：可在阅读页暂停后继续，或停止后补全。`
      };
    }
    return {
      text: `OCR 识别中 ${processed}/${job.total}`,
      tone: 'running',
      title: `整本 OCR 正在识别第 ${job.currentPage} 页（已识别 ${job.done}、跳过 ${job.skipped}、失败 ${job.failed}）。`
    };
  }

  // 最近结束的任务（内存里保留 30 分钟）：把结果说清楚，别让用户以为还在跑。
  if (job && (job.state === 'done' || job.state === 'failed' || job.state === 'cancelled')) {
    // 覆盖是最终事实：全部页都识别过时，不管上一次任务里失败过几页，都报「已完整」。
    if (status && status.status === 'complete') {
      return {
        text: `OCR 已完整 ${status.totalPages}/${status.totalPages}`,
        tone: 'complete',
        title: completeTitle(status.totalPages, status.blankPages)
      };
    }
    const total = status?.totalPages || job.total;
    const donePages = status
      ? status.ocrPages
      : Math.max(0, Math.min(total, job.done + job.skipped));
    const failed = job.failed;
    // 任务正常结束且没有失败页：覆盖迟早会追平（覆盖查询可能慢一拍），直接报完成。
    if (job.state === 'done' && failed === 0) {
      return {
        text: `OCR 已完成 ${total}/${total}`,
        tone: 'complete',
        title: '整本 OCR 已完成。'
      };
    }
    if (job.state === 'failed') {
      return {
        text: `OCR 中断 ${donePages}/${total}`,
        tone: 'failed',
        title: `整本 OCR 中断：${job.error?.message ?? '未知原因'}。已识别 ${donePages} 页；点「补全整本 OCR」会跳过已识别的页继续。`
      };
    }
    if (failed > 0) {
      const pages = failedPagesText(job.failedPages);
      const ended = agoText(now - Date.parse(job.finishedAt ?? job.updatedAt));
      return {
        text: `OCR ${donePages}/${total} · ${failed} 页失败`,
        tone: 'failed',
        title: `整本 OCR ${ended}结束：${failed} 页识别失败${pages ? `（${pages}）` : ''}。${job.error?.message ? `原因：${job.error.message}。` : ''}点「补全整本 OCR」会只重试这些页。`
      };
    }
    if (job.state === 'cancelled') {
      return {
        text: `OCR ${donePages}/${total} · 已停止`,
        tone: 'partial',
        title: `整本 OCR 在第 ${job.currentPage} 页停止；已识别的 ${donePages} 页会保留。点「补全整本 OCR」会从没识别的页继续。`
      };
    }
  }

  // 没有任务（或任务记录已过期）：只报持久覆盖。这里**不是**正在识别。
  if (!status || status.ocrPages === 0) return null;
  if (status.status === 'complete') {
    return {
      text: `OCR 已完整 ${status.totalPages}/${status.totalPages}`,
      tone: 'complete',
      title: completeTitle(status.totalPages, status.blankPages)
    };
  }
  return {
    text: `OCR ${status.ocrPages}/${status.totalPages} · 差 ${status.pendingPages} 页`,
    tone: 'partial',
    title: `整本 OCR 已识别 ${status.ocrPages}/${status.totalPages} 页，还有 ${status.pendingPages} 页未识别（这是已保存的识别记录，不是正在运行的任务）。点「补全整本 OCR」会跳过已识别的页，只重试这些页。`
  };
}

/**
 * 「⋯」菜单里的整本 OCR 动作文案。
 *
 * 任务总是跳过已识别的页，所以「完整」之后重跑不会覆盖已识别文字，
 * 文案不要写成「重新识别」，免得用户以为会把整本再跑一遍。
 */
export function bookOcrMenuLabel(
  job: BookOcrJobRecord | undefined,
  status: DocumentOcrStatus | undefined
): string {
  if (job && bookOcrActive(job)) {
    if (job.state === 'paused') return `继续整本 OCR（${bookOcrProcessed(job)}/${job.total}）`;
    if (job.state === 'running' || job.state === 'queued') {
      return `整本 OCR 进行中（${bookOcrProcessed(job)}/${job.total}）`;
    }
    return '整本 OCR 停止中…';
  }
  // `idle` 是「这篇没有过任务」的占位记录（GET /documents/:id/ocr/book 在没有任务时返回），
  // 与真正跑过的任务区分开：没有任务时才看持久覆盖。
  if (status && status.status === 'complete') {
    return `整本 OCR（已完整 ${status.totalPages} 页）`;
  }
  if (status && status.ocrPages > 0) {
    return `补全整本 OCR（差 ${status.pendingPages} 页）`;
  }
  if (job && job.state !== 'idle' && job.failed > 0) {
    return `重试整本 OCR（${job.failed} 页失败）`;
  }
  if (job && job.state === 'failed') return '重试整本 OCR';
  return '整本 OCR（逐页识别）';
}
