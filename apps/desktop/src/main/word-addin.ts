import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Word 加载项模板的安装/升级同步。
 *
 * 为什么应用启动时还要同步一次：安装器在解包后会把模板复制到 Word STARTUP，但如果安装/升级时
 * Word 正在运行，模板文件被占用，复制可能失败或留下旧版本。应用每次启动都拿打包内的模板与
 * STARTUP 里的副本比对内容，不同就原子替换；这次失败也没关系，下次启动会再试。
 *
 * 防误伤：STARTUP 里可能有**用户的同名模板**。同步/卸载只认「我们装的那份」：
 * 安装成功后写一个 marker（含当前文件 SHA-256）；只有 STARTUP 文件哈希与 marker 一致
 * （或与随包模板一致）才替换/删除，哈希不符就保持原样并记录日志。
 *
 * 只处理 Windows：Mac 版 Word 的 STARTUP 路径不同（~/Library/Group Containers/…），
 * 等做 Mac 支持时再单独分支；Linux 没有 Word。
 */

export const WORD_ADDIN_TEMPLATE_FILE = 'Studianda.dotm';
export const WORD_ADDIN_MARKER_FILE = 'word-addin-installed.json';
/** 用户是否明确同意启用 Word 集成（新版本不再随安装/启动静默写入 STARTUP）。 */
export const WORD_ADDIN_CONSENT_FILE = 'word-addin-consent.json';
/** build.ps1 写进模板包的身份部件；文件名在 ZIP 目录里是明文的，无需解压即可判断。 */
export const WORD_ADDIN_IDENTITY_PART = 'customUI/studianada-addin.xml';

/** 这份字节是否是我们构建的 Word 模板（用于升级时识别旧版本、卸载时避免误删同名文件）。 */
export function looksLikeOurWordAddin(template: Buffer): boolean {
  return template.includes(WORD_ADDIN_IDENTITY_PART);
}

/**
 * Word 请求轮询的自适应间隔（毫秒）：
 * - 刚刚发现请求（或仍有待处理）时保持 500ms，让选择器尽快弹出、连续操作跟手；
 * - 连续空轮询逐步放慢到 800ms → 1200ms → 2000ms，避免长期空转。
 * 轮询仅在用户启用 Word 集成后才启动；未启用时完全不轮询。
 */
export const WORD_ADDIN_WATCH_ACTIVE_MS = 500;
export const WORD_ADDIN_WATCH_IDLE_MAX_MS = 2000;

export function wordAddinWatchDelay(pending: boolean, consecutiveIdlePolls: number): number {
  if (pending) return WORD_ADDIN_WATCH_ACTIVE_MS;
  const idle = Math.max(0, Math.floor(consecutiveIdlePolls));
  if (idle <= 1) return 800;
  if (idle <= 4) return 1200;
  return WORD_ADDIN_WATCH_IDLE_MAX_MS;
}

export type WordAddinSyncResult =
  | 'skipped-unsupported-platform'
  | 'missing-source'
  | 'up-to-date'
  | 'installed'
  | 'skipped-foreign'
  | 'failed';

/** Word 的 STARTUP 目录下的模板路径（appData 即 Windows 的 `%APPDATA%`）。 */
export function wordAddinTargetPath(appDataDir: string): string {
  return path.join(appDataDir, 'Microsoft', 'Word', 'STARTUP', WORD_ADDIN_TEMPLATE_FILE);
}

/** 用户同意记录路径（固定在本应用的配置目录，与 STARTUP 模板分开）。 */
export function wordAddinConsentPath(appDataDir: string): string {
  return path.join(appDataDir, 'Studianda', WORD_ADDIN_CONSENT_FILE);
}

/** 只有明确写入 enabled: true 才视为已同意；文件缺失、损坏或旧版无此文件都返回 false。 */
export function readWordAddinConsent(appDataDir: string): boolean {
  try {
    const parsed = JSON.parse(readFileSync(wordAddinConsentPath(appDataDir), 'utf8')) as { enabled?: unknown };
    return parsed.enabled === true;
  } catch {
    return false;
  }
}

/** 原子写入同意记录：先写同目录临时文件再 rename，避免半截 JSON。 */
export function writeWordAddinConsent(appDataDir: string, enabled: boolean): void {
  const target = wordAddinConsentPath(appDataDir);
  mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.tmp-${process.pid}`;
  try {
    writeFileSync(temp, `${JSON.stringify({ enabled, updatedAt: new Date().toISOString() }, null, 2)}\n`);
    renameSync(temp, target);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

export type WordAddinRemoveResult =
  | 'skipped-unsupported-platform'
  | 'not-found'
  | 'skipped-foreign'
  | 'removed'
  | 'failed';

/**
 * 删除「我们安装的那份」STARTUP 模板：仅当与随包模板一致、含本插件身份部件，
 * 或 marker 记录的哈希与现有文件一致时才删除；同名第三方文件保持原样。
 */
export function removeOwnWordAddinTemplate(options: {
  targetPath: string;
  sourcePath?: string;
  markerPath?: string;
  platform?: NodeJS.Platform;
  log?: (message: string) => void;
}): WordAddinRemoveResult {
  const { targetPath, sourcePath, markerPath, platform = process.platform, log = () => {} } = options;
  if (platform !== 'win32') return 'skipped-unsupported-platform';
  const sha256 = (buffer: Buffer): string => createHash('sha256').update(buffer).digest('hex');
  let existing: Buffer;
  try {
    existing = readFileSync(targetPath);
  } catch {
    return 'not-found';
  }
  let ours = looksLikeOurWordAddin(existing);
  if (!ours && sourcePath) {
    try {
      ours = readFileSync(sourcePath).equals(existing);
    } catch {
      // 随包模板缺失时只依赖身份部件与 marker。
    }
  }
  if (!ours && markerPath) {
    try {
      const marker = JSON.parse(readFileSync(markerPath, 'utf8')) as { sha256?: unknown };
      ours = typeof marker.sha256 === 'string' && marker.sha256 === sha256(existing);
    } catch {
      // marker 缺失/损坏：不据此认定归属。
    }
  }
  if (!ours) {
    log(`STARTUP template is not ours; leaving it untouched: ${targetPath}`);
    return 'skipped-foreign';
  }
  try {
    rmSync(targetPath, { force: true });
    if (markerPath) rmSync(markerPath, { force: true });
    return 'removed';
  } catch (error) {
    log(`failed to remove Word add-in template: ${error instanceof Error ? error.message : String(error)}`);
    return 'failed';
  }
}

/**
 * 比对内容后把模板同步到 STARTUP。
 *
 * - 不用时间戳：安装器复制会保留打包时的修改时间，时间戳相同不代表内容相同；
 * - 先写同目录临时文件再 rename：避免 Word 读到半截模板；
 * - Word 正在运行时 rename 会因文件占用失败，返回 `failed`，由下次启动重试。
 */
export function syncWordAddinTemplate(options: {
  sourcePath: string;
  targetPath: string;
  /** 记录「我们装的那份」哈希的 marker 文件；不传则不做防误伤检查。 */
  markerPath?: string;
  platform?: NodeJS.Platform;
  log?: (message: string) => void;
}): WordAddinSyncResult {
  const { sourcePath, targetPath, markerPath, platform = process.platform, log = () => {} } = options;
  if (platform !== 'win32') return 'skipped-unsupported-platform';

  const sha256 = (buffer: Buffer): string => createHash('sha256').update(buffer).digest('hex');

  let source: Buffer;
  try {
    source = readFileSync(sourcePath);
  } catch {
    log(`bundled template not found: ${sourcePath}`);
    return 'missing-source';
  }
  const sourceHash = sha256(source);

  const writeMarker = (): void => {
    if (!markerPath) return;
    try {
      mkdirSync(path.dirname(markerPath), { recursive: true });
      writeFileSync(
        markerPath,
        `${JSON.stringify({ sha256: sourceHash, installedAt: new Date().toISOString() }, null, 2)}\n`
      );
    } catch (error) {
      log(`marker write failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  let existing: Buffer | null = null;
  try {
    existing = readFileSync(targetPath);
  } catch {
    // 目标不存在或读不了：继续安装。
  }

  if (existing) {
    if (existing.equals(source)) {
      writeMarker();
      return 'up-to-date';
    }
    // 同名但内容不同：只有 marker 证明它是我们之前装的版本，才允许覆盖。
    let markerHash = '';
    try {
      const marker = JSON.parse(readFileSync(markerPath ?? '', 'utf8')) as { sha256?: unknown };
      if (typeof marker.sha256 === 'string') markerHash = marker.sha256;
    } catch {
      // marker 不存在/损坏：视为非我们安装的文件。
    }
    if (markerHash !== sha256(existing) && !looksLikeOurWordAddin(existing)) {
      log(
        `STARTUP template differs and is not ours (marker mismatch); leaving it untouched: ${targetPath}`
      );
      return 'skipped-foreign';
    }
  }

  const tempPath = `${targetPath}.tmp-${process.pid}`;
  try {
    mkdirSync(path.dirname(targetPath), { recursive: true });
    writeFileSync(tempPath, source);
    renameSync(tempPath, targetPath);
    writeMarker();
    log(`installed Word add-in template: ${targetPath}`);
    return 'installed';
  } catch (error) {
    rmSync(tempPath, { force: true });
    log(`Word add-in template sync failed: ${error instanceof Error ? error.message : String(error)}`);
    return 'failed';
  }
}
