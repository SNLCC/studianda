import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  WORD_ADDIN_BRIDGE_FILE_NAME,
  type WordAddinBridgeInfo
} from '@studianda/shared';

/**
 * Word 加载项 ↔ Core 的桥接文件（`%APPDATA%\Studianda\word-addin.json`）。
 *
 * 为什么需要它：加载项是 VBA，只能读文件、不能从 Core 的 stdout 拿握手信息；
 * 而 Core 的数据目录可以由用户改到任意位置，加载项不该去猜 `storage.json` 再解析
 * （那条路出过一次编码问题，且桌面端换目录后需要重建）。桥接文件固定在应用配置目录，
 * 与数据目录解耦；每次加载项操作都重新读，配合 `/health` 校验，Core 退出后不会误连。
 *
 * 文件生命周期：Core 监听成功后原子写入（tmp + rename），正常退出时只删自己 pid 写的那个。
 */

/** 应用配置目录：与 Electron 的 `app.getPath('userData')` 同名同址。 */
export function resolveAppConfigDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir()
): string {
  if (platform === 'win32') {
    const appData = env.APPDATA?.trim();
    return path.join(appData && appData.length > 0 ? appData : home, 'Studianda');
  }
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'Studianda');
  }
  const xdg = env.XDG_CONFIG_HOME?.trim();
  return path.join(xdg && xdg.length > 0 ? xdg : path.join(home, '.config'), 'Studianda');
}

/**
 * 桥接文件完整路径。
 *
 * `STUDIANDA_WORD_ADDIN_BRIDGE` 可覆盖（测试/便携版隔离用）；正常安装不设置。
 */
export function resolveWordAddinBridgePath(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir()
): string {
  const override = env.STUDIANDA_WORD_ADDIN_BRIDGE?.trim();
  if (override && override.length > 0) return override;
  return path.join(resolveAppConfigDir(env, platform, home), WORD_ADDIN_BRIDGE_FILE_NAME);
}

/** 原子写桥接文件：先写同目录 tmp 再 rename，避免加载项读到半截 JSON。 */
export function writeWordAddinBridge(filePath: string, info: WordAddinBridgeInfo): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp-${process.pid}`;
  try {
    writeFileSync(tempPath, `${JSON.stringify(info, null, 2)}\n`, { mode: 0o600 });
    renameSync(tempPath, filePath);
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw error;
  }
}

/**
 * 退出时删除自己写的桥接文件。
 *
 * 只删 pid 与当前进程一致的文件：桌面端重启 Core 时，旧进程可能晚于新进程退出，
 * 不能让它删掉新实例刚写好的桥接文件。文件损坏/不存在都静默。
 */
export function removeOwnWordAddinBridge(filePath: string, pid: number): void {
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as { pid?: number };
    if (parsed.pid === pid) rmSync(filePath, { force: true });
  } catch {
    // 文件已不存在、内容是半截 JSON：无需处理。
  }
}
