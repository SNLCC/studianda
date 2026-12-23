/**
 * 写入路径的内容安全命中记录（本机，随资料目录保存）。
 *
 * 只记规则类别与工具来源，不记被审核的正文；与 App 端 localStorage 的对话命中日志同口径：
 * 最多 500 条、保留 180 天；随「清空全部本地数据」一并删除。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { GeneratedContentHit } from '@studianda/shared';

export const AGENT_CONTENT_GUARD_LOG_NAME = 'content-guard-events.json';
export const AGENT_CONTENT_GUARD_LOG_LIMIT = 500;
export const AGENT_CONTENT_GUARD_LOG_RETENTION_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface AgentContentGuardEvent {
  at: string;
  ruleId: string;
  category: string;
  label: string;
  phase: 'tool';
  tool: string;
  action: string;
}

export function agentContentGuardLogPath(dataDir: string): string {
  return path.join(dataDir, AGENT_CONTENT_GUARD_LOG_NAME);
}

/** 只保留最近 N 天的记录；时间无效或已过期的条目直接丢弃。 */
export function pruneAgentContentGuardEvents(
  events: AgentContentGuardEvent[],
  nowMs: number = Date.now()
): AgentContentGuardEvent[] {
  const cutoff = nowMs - AGENT_CONTENT_GUARD_LOG_RETENTION_DAYS * DAY_MS;
  return events.filter((event) => {
    const time = Date.parse(event.at);
    return Number.isFinite(time) && time >= cutoff;
  });
}

function isEvent(value: unknown): value is AgentContentGuardEvent {
  if (!value || typeof value !== 'object') return false;
  const event = value as Partial<AgentContentGuardEvent>;
  return (
    typeof event.at === 'string' &&
    typeof event.ruleId === 'string' &&
    typeof event.category === 'string' &&
    typeof event.label === 'string' &&
    event.phase === 'tool' &&
    typeof event.tool === 'string' &&
    typeof event.action === 'string'
  );
}

export function readAgentContentGuardEvents(
  dataDir: string,
  nowMs: number = Date.now()
): AgentContentGuardEvent[] {
  const file = agentContentGuardLogPath(dataDir);
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (!Array.isArray(parsed)) return [];
    return pruneAgentContentGuardEvents(parsed.filter(isEvent), nowMs);
  } catch {
    return [];
  }
}

/** 记录一次写入路径的本机规则命中；写入失败不影响拦截本身。 */
export function recordAgentContentGuardEvent(
  dataDir: string,
  hit: GeneratedContentHit,
  tool: string,
  action: string,
  now: Date = new Date()
): void {
  try {
    const file = agentContentGuardLogPath(dataDir);
    const event: AgentContentGuardEvent = {
      at: now.toISOString(),
      ruleId: hit.ruleId,
      category: hit.category,
      label: hit.label,
      phase: 'tool',
      tool,
      action
    };
    const next = pruneAgentContentGuardEvents([event, ...readAgentContentGuardEvents(dataDir, now.getTime())], now.getTime())
      .slice(0, AGENT_CONTENT_GUARD_LOG_LIMIT);
    writeFileSync(file, JSON.stringify(next, null, 2) + '\n', 'utf8');
  } catch {
    // 记录失败不影响拦截本身。
  }
}
