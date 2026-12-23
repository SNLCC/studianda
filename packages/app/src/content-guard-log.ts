/**
 * 内容安全拦截的本机记录（localStorage 环形缓冲）。
 *
 * 本地客户端无法把拦截记录上报到服务端；这里只在本机留痕，供用户/支持排查。
 */
import type { GeneratedContentHit } from '@studianda/shared';

export const CONTENT_GUARD_LOG_KEY = 'studianda.contentGuard.events';
export const CONTENT_GUARD_LOG_LIMIT = 500;
export const CONTENT_GUARD_LOG_RETENTION_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface ContentGuardEvent {
  at: string;
  ruleId: string;
  category: string;
  label: string;
  phase: 'stream' | 'final' | 'tool';
}

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** 只保留最近 N 天的记录（本机留存；用户清空本地数据时会一并删除）。 */
export function pruneContentGuardEvents(
  events: ContentGuardEvent[],
  nowMs: number = Date.now()
): ContentGuardEvent[] {
  const cutoff = nowMs - CONTENT_GUARD_LOG_RETENTION_DAYS * DAY_MS;
  return events.filter((event) => {
    const time = Date.parse(event.at);
    return Number.isFinite(time) && time >= cutoff;
  });
}

export function recordContentGuardEvent(
  hit: GeneratedContentHit,
  phase: ContentGuardEvent['phase'],
  now: Date = new Date()
): void {
  const store = storage();
  if (!store) return;
  try {
    const raw = store.getItem(CONTENT_GUARD_LOG_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    const list = Array.isArray(parsed) ? (parsed as ContentGuardEvent[]) : [];
    const event: ContentGuardEvent = {
      at: now.toISOString(),
      ruleId: hit.ruleId,
      category: hit.category,
      label: hit.label,
      phase
    };
    const kept = pruneContentGuardEvents([event, ...list], now.getTime());
    store.setItem(CONTENT_GUARD_LOG_KEY, JSON.stringify(kept.slice(0, CONTENT_GUARD_LOG_LIMIT)));
  } catch {
    // 记录失败不影响拦截本身。
  }
}

export function readContentGuardEvents(): ContentGuardEvent[] {
  const store = storage();
  if (!store) return [];
  try {
    const parsed = JSON.parse(store.getItem(CONTENT_GUARD_LOG_KEY) ?? '[]') as unknown;
    return pruneContentGuardEvents(Array.isArray(parsed) ? (parsed as ContentGuardEvent[]) : []);
  } catch {
    return [];
  }
}
