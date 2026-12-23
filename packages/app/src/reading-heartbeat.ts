/**
 * 阅读时长心跳：只在「阅读界面可见且窗口聚焦」时计时，每约 60 秒上报一次增量。
 *
 * 口径（与工作台方案一致）：
 * - 只有停在阅读界面（有 activeId 的文献）才算；停在文献库/工作台/其它页面不计时；
 * - 窗口失焦、最小化、切到别的应用立即停止；不检测键盘/鼠标空闲（静读也要算）；
 * - 失败静默丢弃：统计不是关键路径，不弹错、不重试堆积；
 * - 多窗口各自计时，按（日, 文献）在 Core 累加；同一文献开两扇窗口时时间会叠加（已知取舍）。
 */
import { useEffect, useRef } from 'react';
import type { ApiClient } from '@studianda/api-client';

/** 攒够这么久才上报，减少 SQLite 写次数。 */
const FLUSH_AFTER_SECONDS = 55;
/** 单次上报上限：异常时钟跳变时不让统计飞天。 */
const MAX_CHUNK_SECONDS = 300;
/** 秒表 tick：1 秒一次，用真实时间差累加，避免 interval 漂移累积误差。 */
const TICK_MS = 1000;

export function useReadingHeartbeat(api: ApiClient, documentId: string | null): void {
  const apiRef = useRef(api);
  apiRef.current = api;

  useEffect(() => {
    if (!documentId) return undefined;
    let disposed = false;
    let pending = 0;
    let lastTick = Date.now();

    const flush = (): void => {
      const seconds = Math.min(MAX_CHUNK_SECONDS, Math.floor(pending));
      pending = Math.max(0, pending - seconds);
      if (seconds <= 0) return;
      void apiRef.current.recordReading({ documentId, seconds }).catch(() => undefined);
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

    // 状态变化（切走/回到窗口）时先把上一段补报，避免漏掉最后几十秒。
    const onStateChange = (): void => {
      if (disposed) return;
      if (!isVisible()) {
        flush();
      }
      lastTick = Date.now();
    };

    /** 卸载/关页签：把最后不足一分钟的零头也补报（尽力而为）。 */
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
  }, [documentId]);
}
