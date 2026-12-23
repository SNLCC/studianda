/**
 * 学习活动心跳：只在「打开具体内容 + 窗口可见且聚焦」时计时，每约 55 秒上报一次增量。
 *
 * 与 reading-heartbeat 同一口径；区别是上报到 learning_minutes（写作稿 / 结构拆解条目 /
 * 写作模型 / 独立笔记 / 研究助手会话）。前端只维护一个活动目标，阅读打开时优先记阅读时长，
 * 所以同一时刻不会既记阅读又记学习、也不会把写作助手与稿件时间算两次。
 */
import { useEffect, useRef } from 'react';
import type { ApiClient } from '@studianda/api-client';
import type { LearningActivityKind } from '@studianda/shared';

const FLUSH_AFTER_SECONDS = 55;
const MAX_CHUNK_SECONDS = 300;
const TICK_MS = 1000;

export function useLearningHeartbeat(
  api: ApiClient,
  kind: LearningActivityKind | null,
  targetId: string | null
): void {
  const apiRef = useRef(api);
  apiRef.current = api;
  // 用原始字符串做依赖：同一目标传新对象也不会反复重启计时。
  const activeKey = kind && targetId ? `${kind}\u0000${targetId}` : '';

  useEffect(() => {
    if (!activeKey) return undefined;
    const [activeKind, activeId] = activeKey.split('\u0000') as [LearningActivityKind, string];
    let disposed = false;
    let pending = 0;
    let lastTick = Date.now();

    const flush = (): void => {
      const seconds = Math.min(MAX_CHUNK_SECONDS, Math.floor(pending));
      pending = Math.max(0, pending - seconds);
      if (seconds <= 0) return;
      void apiRef.current
        .recordLearningActivity({ kind: activeKind, targetId: activeId, seconds })
        .catch(() => undefined);
    };

    const isVisible = (): boolean =>
      window.document.visibilityState === 'visible' && window.document.hasFocus();

    const tick = (): void => {
      const now = Date.now();
      const elapsed = Math.max(0, Math.min(5, (now - lastTick) / 1000));
      lastTick = now;
      if (disposed || !isVisible()) return;
      pending += elapsed;
      if (pending >= FLUSH_AFTER_SECONDS) flush();
    };

    const onStateChange = (): void => {
      if (disposed) return;
      if (!isVisible()) flush();
      lastTick = Date.now();
    };

    const onPageHide = (): void => {
      flush();
    };

    const timer = window.setInterval(tick, TICK_MS);
    window.document.addEventListener('visibilitychange', onStateChange);
    window.addEventListener('blur', onStateChange);
    window.addEventListener('focus', onStateChange);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.document.removeEventListener('visibilitychange', onStateChange);
      window.removeEventListener('blur', onStateChange);
      window.removeEventListener('focus', onStateChange);
      window.removeEventListener('pagehide', onPageHide);
      flush();
    };
  }, [activeKey]);
}
