import { describe, expect, it } from 'vitest';
import type { BookOcrJobRecord, DocumentOcrStatus } from '@studianda/shared';
import {
  bookOcrActive,
  bookOcrMenuLabel,
  bookOcrProcessed,
  ocrBadge
} from '../src/ocr-labels.js';

/**
 * OCR 标识文案：用户最关心「这本 OCR 过多少页、是不是还在跑、为什么没完成」。
 * 任务（内存、实时进度）与持久覆盖（库里记录、重启后仍在）必须分开说；
 * 失败页要能说清是哪几页，而不是只留一个看不懂的 367/376。
 */

const partial: DocumentOcrStatus = {
  documentId: 'doc-1',
  totalPages: 376,
  ocrPages: 367,
  blankPages: 9,
  pendingPages: 9,
  status: 'partial'
};

const complete: DocumentOcrStatus = {
  documentId: 'doc-1',
  totalPages: 376,
  ocrPages: 376,
  blankPages: 9,
  pendingPages: 0,
  status: 'complete'
};

function job(overrides: Partial<BookOcrJobRecord>): BookOcrJobRecord {
  return {
    id: 'job-1',
    documentId: 'doc-1',
    state: 'running',
    total: 376,
    done: 0,
    skipped: 0,
    failed: 0,
    failedPages: [],
    currentPage: 1,
    stage: 'ocr',
    scale: 2,
    startedAt: '2026-11-26T04:36:00.000Z',
    updatedAt: '2026-11-26T04:39:22.000Z',
    ...overrides
  };
}

const NOW = Date.parse('2026-11-26T04:40:00.000Z');

describe('持久覆盖（没有任务在跑）', () => {
  it('部分识别：说明还差几页，并点明「不是正在运行」', () => {
    const badge = ocrBadge(undefined, partial, NOW);
    expect(badge).toMatchObject({ text: 'OCR 367/376 · 差 9 页', tone: 'partial' });
    expect(badge?.title).toContain('不是正在运行的任务');
    expect(badge?.title).toContain('补全');
  });

  it('完整识别：说明空白页数量（识别过但没文字）', () => {
    const badge = ocrBadge(undefined, complete, NOW);
    expect(badge).toMatchObject({ text: 'OCR 已完整 376/376', tone: 'complete' });
    expect(badge?.title).toContain('9 页没有文字');
  });

  it('从没识别过不占位置', () => {
    expect(ocrBadge(undefined, { ...partial, ocrPages: 0, pendingPages: 376, status: 'none' }, NOW)).toBeNull();
    expect(ocrBadge(undefined, undefined, NOW)).toBeNull();
  });
});

describe('任务在跑', () => {
  it('显示「识别中」，不再是和完成态一样的裸数字', () => {
    const badge = ocrBadge(job({ done: 2, skipped: 1 }), partial, NOW);
    expect(badge).toMatchObject({ text: 'OCR 识别中 3/376', tone: 'running' });
    expect(badge?.title).toContain('第 1 页');
    expect(bookOcrActive(job({}))).toBe(true);
    expect(bookOcrProcessed(job({ done: 2, skipped: 1 }))).toBe(3);
  });

  it('暂停 / 停止中有明确文案', () => {
    expect(ocrBadge(job({ state: 'paused', done: 3 }), partial, NOW)).toMatchObject({
      text: 'OCR 已暂停 3/376',
      tone: 'paused'
    });
    expect(ocrBadge(job({ state: 'cancelling', done: 3 }), partial, NOW)).toMatchObject({
      text: 'OCR 停止中 3/376',
      tone: 'paused'
    });
  });

  it('超过 5 分钟没有进展标成「疑似卡住」', () => {
    const stale = job({ done: 367, updatedAt: '2026-11-26T04:30:00.000Z' });
    const badge = ocrBadge(stale, partial, NOW);
    expect(badge?.tone).toBe('stalled');
    expect(badge?.text).toContain('10 分钟无进展');
    expect(badge?.title).toContain('暂停后继续');
  });
});

describe('任务刚结束（内存记录保留 30 分钟）', () => {
  it('有失败页：说清几页失败、哪几页、怎么补', () => {
    const done = job({
      state: 'done',
      done: 0,
      skipped: 367,
      failed: 9,
      failedPages: [28, 29, 133, 135, 136, 137, 314, 315, 376],
      currentPage: 376,
      finishedAt: new Date(NOW - 38_000).toISOString()
    });
    const badge = ocrBadge(done, partial, NOW);
    expect(badge).toMatchObject({ text: 'OCR 367/376 · 9 页失败', tone: 'failed' });
    expect(badge?.title).toContain('28、29、133');
    expect(badge?.title).toContain('重试这些页');
  });

  it('覆盖已经完整时以覆盖为准（不再提示失败）', () => {
    const done = job({ state: 'done', failed: 0, skipped: 376, currentPage: 376 });
    expect(ocrBadge(done, complete, NOW)).toMatchObject({ text: 'OCR 已完整 376/376' });
  });

  it('停止 / 中断各有明确状态', () => {
    const cancelled = job({ state: 'cancelled', done: 0, skipped: 367, currentPage: 368 });
    expect(ocrBadge(cancelled, partial, NOW)).toMatchObject({
      text: 'OCR 367/376 · 已停止',
      tone: 'partial'
    });
    const failed = job({
      state: 'failed',
      done: 0,
      skipped: 100,
      failed: 5,
      currentPage: 106,
      error: { message: '连续 5 页识别失败' }
    });
    const badge = ocrBadge(failed, { ...partial, ocrPages: 100 }, NOW);
    expect(badge).toMatchObject({ text: 'OCR 中断 100/376', tone: 'failed' });
    expect(badge?.title).toContain('连续 5 页识别失败');
  });
});

describe('整本 OCR 菜单文案', () => {
  it('没识别过 → 补全一部分 → 已完整', () => {
    expect(bookOcrMenuLabel(undefined, undefined)).toBe('整本 OCR（逐页识别）');
    expect(
      bookOcrMenuLabel(undefined, { ...partial, ocrPages: 0, pendingPages: 376, status: 'none' })
    ).toBe('整本 OCR（逐页识别）');
    expect(bookOcrMenuLabel(undefined, partial)).toBe('补全整本 OCR（差 9 页）');
    expect(bookOcrMenuLabel(undefined, complete)).toBe('整本 OCR（已完整 376 页）');
  });

  it('任务在跑时优先显示任务状态', () => {
    expect(bookOcrMenuLabel(job({ done: 3 }), partial)).toBe('整本 OCR 进行中（3/376）');
    expect(bookOcrMenuLabel(job({ state: 'paused', done: 3 }), partial)).toBe(
      '继续整本 OCR（3/376）'
    );
    expect(bookOcrMenuLabel(job({ state: 'cancelling' }), partial)).toBe('整本 OCR 停止中…');
  });

  it('阅读页的 idle 占位任务按「没有任务」处理，看持久覆盖', () => {
    expect(bookOcrMenuLabel(job({ id: '', state: 'idle', total: 0 }), partial)).toBe(
      '补全整本 OCR（差 9 页）'
    );
  });
});
