import { useSyncExternalStore } from 'react';
import type { AgentPermissionTarget, AgentPermissionKind } from '@studianda/shared';
import type { AgentGrantInfo } from '@studianda/host';

export type AgentPermissionMode = 'manual' | 'auto' | 'full';

export const AGENT_PERMISSION_MODE_STORAGE_KEY = 'studianda.agent.permissionMode';

export const AGENT_PERMISSION_OPTIONS: ReadonlyArray<{
  value: AgentPermissionMode;
  label: string;
  hint: string;
}> = [
  {
    value: 'manual',
    label: '手动审批',
    hint: '每项工具权限和文献范围申请都由你确认后才继续。'
  },
  {
    value: 'auto',
    label: '自动批准',
    hint: '助手按你发送的要求判断；仅明确要求的权限自动放行，其余请求和不该批准的理由交由你终审。'
  },
  {
    value: 'full',
    label: '完全开放',
    hint: '工具权限和文献范围不再逐项确认；风险较高，请只在可信任务中使用。'
  }
];

export function isAgentPermissionMode(value: unknown): value is AgentPermissionMode {
  return value === 'manual' || value === 'auto' || value === 'full';
}

export function agentPermissionModeLabel(mode: AgentPermissionMode): string {
  return AGENT_PERMISSION_OPTIONS.find((option) => option.value === mode)?.label ?? '手动审批';
}

const modeListeners = new Set<() => void>();
let storageHooked = false;

function emitMode(): void {
  for (const listener of modeListeners) listener();
}

function hookStorageListener(): void {
  if (storageHooked || typeof window === 'undefined') return;
  storageHooked = true;
  window.addEventListener('storage', (event) => {
    if (event.key === AGENT_PERMISSION_MODE_STORAGE_KEY || event.key === null) emitMode();
  });
}

export function getAgentPermissionMode(): AgentPermissionMode {
  try {
    const raw = typeof localStorage === 'undefined'
      ? ''
      : localStorage.getItem(AGENT_PERMISSION_MODE_STORAGE_KEY);
    return isAgentPermissionMode(raw) ? raw : 'manual';
  } catch {
    return 'manual';
  }
}

export function setAgentPermissionMode(mode: AgentPermissionMode): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(AGENT_PERMISSION_MODE_STORAGE_KEY, mode);
  } catch {
    /* 本地存储不可用时本次渲染仍生效；下次启动回到手动审批 */
  }
  emitMode();
}

export function subscribeAgentPermissionMode(listener: () => void): () => void {
  hookStorageListener();
  modeListeners.add(listener);
  return () => modeListeners.delete(listener);
}

/** 所有聊天入口共享同一个权限模式；默认手动审批。 */
export function useAgentPermissionMode(): AgentPermissionMode {
  return useSyncExternalStore(subscribeAgentPermissionMode, getAgentPermissionMode, () => 'manual' as const);
}

/** 切换到自动批准/完全开放前必须展示的风险说明。手动审批无需确认。 */
export function permissionModeRiskNotice(mode: AgentPermissionMode): {
  title: string;
  body: string;
  confirmLabel: string;
} | null {
  if (mode === 'auto') {
    return {
      title: '启用自动批准？',
      body: '助手会依据你最近发送的要求自动放行它认为属于该任务的权限。模型可能误判，或把同意的范围理解得比你本意更宽。部分请求可能仍会停下来请你最终裁决。',
      confirmLabel: '确认启用自动批准'
    };
  }
  if (mode === 'full') {
    return {
      title: '启用完全开放？',
      body: '助手申请的工具权限与文献读写、整理范围将不再逐项请求你确认，可能在未事先询问的情况下读取、写入、整理或向模型服务发送你并不期望处理的内容。引用核验、内容安全等仍会保留，但不能替代事前确认。请只在可信任务、可信模型中短期使用。',
      confirmLabel: '确认完全开放'
    };
  }
  return null;
}

/** 自动批准未通过时，把具体权限与不建议理由留给界面展示（按 grant id 共享）。 */
let reviewNotes: ReadonlyMap<string, string> = new Map();
const reviewListeners = new Set<() => void>();

export function getAgentPermissionReviewNotes(): ReadonlyMap<string, string> {
  return reviewNotes;
}

export function getAgentPermissionReviewNote(key: string): string {
  return reviewNotes.get(key) ?? '';
}

export function setAgentPermissionReviewNote(key: string, reason: string | null): void {
  if (!key) return;
  const has = reviewNotes.has(key);
  if (reason && reviewNotes.get(key) === reason) return;
  if (!reason && !has) return;
  const next = new Map(reviewNotes);
  if (reason) next.set(key, reason);
  else next.delete(key);
  reviewNotes = next;
  for (const listener of reviewListeners) listener();
}

export function subscribeAgentPermissionReviewNotes(listener: () => void): () => void {
  reviewListeners.add(listener);
  return () => reviewListeners.delete(listener);
}

export function useAgentPermissionReviewNotes(): ReadonlyMap<string, string> {
  return useSyncExternalStore(subscribeAgentPermissionReviewNotes, getAgentPermissionReviewNotes, () => reviewNotes);
}

/** 取最近几条用户消息作为自动预判依据；不把助手自己的输出或权限请求当作用户要求。 */
export function recentUserMessages(
  messages: ReadonlyArray<{ role: string; text: string }>,
  limit = 3
): string[] {
  return messages
    .filter((message) => message.role === 'user' && typeof message.text === 'string' && message.text.trim())
    .slice(-Math.max(1, limit))
    .map((message) => message.text.slice(0, 4000));
}

export function permissionTargetForScopeGrant(
  grant: Pick<AgentGrantInfo, 'agentName' | 'caps' | 'documentIds' | 'projectId' | 'locator'>,
  label: string
): AgentPermissionTarget {
  const caps = grant.caps.length > 0 ? grant.caps : ['read'];
  return {
    kind: 'scope',
    title: '文献范围授权：' + label,
    caps,
    agentName: grant.agentName,
    scopeLabel: label,
    message: 'Agent 申请在「' + label + '」范围内使用：' + caps.join(' / ')
  };
}

export function permissionTargetForPiConfirm(title: string, message?: string): AgentPermissionTarget {
  return { kind: 'pi', title, ...(message ? { message } : {}) };
}

export function permissionKindLabel(kind: AgentPermissionKind): string {
  return kind === 'pi' ? '助手确认框' : '文献范围授权';
}

/**
 * 权限批准后的自动续跑。
 *
 * scope.request 的 MCP 工具调用可能因宿主自己的 60 秒工具超时先返回，此时单靠
 * “阻塞同一个调用”已无法让 Agent 继续。批准发生时若当前 Agent 没有进行中的轮次，
 * 就把这次批准排入续跑队列，由聊天面板自动发一条续跑指令，用户不必再手动回复。
 * 如果批准发生在原轮次仍阻塞等待时，不排队——原调用会自己继续，避免重复发言。
 */
export interface ScopeGrantContinuation {
  id: string;
  agentName: string;
  label: string;
  caps: string[];
}

const activeAgentTurns = new Map<string, number>();
let pendingScopeContinuations: ScopeGrantContinuation[] = [];
const continuationListeners = new Set<() => void>();

export function markAgentTurnActive(agentName: string): void {
  activeAgentTurns.set(agentName, (activeAgentTurns.get(agentName) ?? 0) + 1);
}

export function markAgentTurnInactive(agentName: string): void {
  const next = (activeAgentTurns.get(agentName) ?? 0) - 1;
  if (next > 0) activeAgentTurns.set(agentName, next);
  else activeAgentTurns.delete(agentName);
}

export function isAgentTurnActive(agentName: string): boolean {
  return (activeAgentTurns.get(agentName) ?? 0) > 0;
}

export function recordScopeGrantApproved(
  grant: Pick<AgentGrantInfo, 'id' | 'agentName' | 'caps'>,
  label: string
): boolean {
  if (!grant.id || !grant.agentName) return false;
  // 原轮次还活着：bridge 的阻塞调用会直接拿到 granted 并继续，无需额外发消息。
  if (isAgentTurnActive(grant.agentName)) return false;
  if (pendingScopeContinuations.some((item) => item.id === grant.id)) return false;
  pendingScopeContinuations = [
    ...pendingScopeContinuations,
    {
      id: grant.id,
      agentName: grant.agentName,
      label,
      caps: grant.caps.length > 0 ? [...grant.caps] : ['read']
    }
  ];
  for (const listener of continuationListeners) listener();
  return true;
}

export function takeScopeGrantContinuations(agentName: string): ScopeGrantContinuation[] {
  const matching = pendingScopeContinuations.filter((item) => item.agentName === agentName);
  if (matching.length === 0) return [];
  pendingScopeContinuations = pendingScopeContinuations.filter((item) => item.agentName !== agentName);
  return matching;
}

export function subscribeScopeGrantContinuations(listener: () => void): () => void {
  continuationListeners.add(listener);
  return () => continuationListeners.delete(listener);
}
