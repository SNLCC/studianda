import type { RuntimeAdapter } from '@studianda/host';

/**
 * 读取 Agent 接入信息的短时缓存。
 *
 * 桌面宿主每次 getAgentIntegrationInfo 都会读取本地 MCP bridge 路径与校验状态；
 * 设置页与工作台可能各自读取，这里做 15 秒 TTL 的进程内去重，避免重复 I/O。
 */
let cachedAt = 0;
let cached: Promise<unknown> | null = null;

export function getAgentIntegrationInfoCached(adapter: RuntimeAdapter): Promise<unknown> {
  const getInfo = adapter.getAgentIntegrationInfo;
  if (!getInfo) return Promise.resolve(null);
  const now = Date.now();
  if (cached && now - cachedAt < 15_000) return cached;
  cachedAt = now;
  cached = getInfo().catch((error) => {
    cached = null;
    throw error;
  });
  return cached;
}
