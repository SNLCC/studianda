/**
 * 当前问答面板正在使用的对话模型（会话级覆盖，可能不同于「用途分配 → 对话」的全局默认）。
 * 问答面板发布 activeModelId；联网设置据此判断高级模式是否适用于正在使用的模型。
 */
let activeChatModelProfileId = '';
const listeners = new Set<() => void>();

export function publishActiveChatModelProfileId(profileId: string): void {
  const next = String(profileId ?? '').trim();
  if (next === activeChatModelProfileId) return;
  activeChatModelProfileId = next;
  for (const listener of [...listeners]) listener();
}

export function getActiveChatModelProfileId(): string {
  return activeChatModelProfileId;
}

export function subscribeActiveChatModelProfileId(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
