import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const PI_PACKAGE = '@earendil-works/pi-coding-agent';
/** 官方 npm registry：版本元数据、sha512 与 tarball 的默认来源。 */
export const PI_REGISTRY = 'https://registry.npmjs.org';
/**
 * 官方源网络不可用时的回退镜像：npmmirror（第三方，由 cnpm 团队维护）。
 * 只作为 tarball 的传输兜底；镜像提供的元数据与版本信息一律不采用。
 */
export const PI_MIRROR_REGISTRY = 'https://registry.npmmirror.com';
export const PI_CLI_RELATIVE = 'dist/bundle/cli.js';
export const PI_METADATA_ATTEMPTS = 2;
/** 读取 registry 元数据的单次超时。 */
export const PI_METADATA_TIMEOUT_MS = 20_000;

export type PiDownloadSourceId = 'official' | 'mirror';

/** 官方 registry 元数据不可达时使用的内置固定版本（只信任内置 sha512）。 */
export interface PiPinnedRelease {
  version: string;
  integrity: string;
}

/**
 * 内置固定校验版本。
 *
 * 官方 registry 连元数据都取不到时，不接受镜像提供的版本/校验值（那样等于用镜像自证），
 * 只用这里写死的版本号与 sha512：镜像只能充当传输通道。
 * 更新方式：从官方 registry 取 `dist-tags.latest` 与对应版本的 `dist.integrity` 替换。
 */
export const PI_PINNED_RELEASE: PiPinnedRelease = {
  version: '1.10.0',
  integrity:
    'sha512-9300XHCA+1ZeRH8QeDhA2JVKhDhRAtyUZ5/goIzDMy0dfmNH+K4/wtLZczrSy10KyULW3c2a6E8XLmHqr6rArg=='
};

/** 一个下载源的 tarball 传输策略。 */
export interface PiDownloadSource {
  id: PiDownloadSourceId;
  tarballHost: string;
  tarballAttempts: number;
  /** 单次 tarball 下载的总时长上限：超过视为“这个源当前不可用”。 */
  tarballTimeoutMs: number;
  /** 连续多少毫秒没有收到字节就判为连接停滞。 */
  stallTimeoutMs: number;
}

export const PI_OFFICIAL_SOURCE: PiDownloadSource = {
  id: 'official',
  tarballHost: 'registry.npmjs.org',
  tarballAttempts: 2,
  tarballTimeoutMs: 60_000,
  stallTimeoutMs: 20_000
};

export const PI_MIRROR_SOURCE: PiDownloadSource = {
  id: 'mirror',
  tarballHost: 'registry.npmmirror.com',
  tarballAttempts: 3,
  tarballTimeoutMs: 180_000,
  stallTimeoutMs: 30_000
};

/** 安装进度：下载阶段带字节数，可直接渲染进度条。 */
export interface PiInstallProgress {
  phase: 'metadata' | 'download';
  source: PiDownloadSourceId;
  attempt: number;
  transferred: number;
  total: number;
  percent: number;
}

export interface PiInstallOptions {
  /** 宿主注入的网络实现（桌面端用 Electron net.fetch，走 Chromium 网络栈）。 */
  fetchImpl?: typeof fetch;
  onProgress?: (progress: PiInstallProgress) => void;
  /** 仅供测试替换内置固定版本；正常安装使用 PI_PINNED_RELEASE。 */
  pinnedRelease?: PiPinnedRelease;
}

export interface PiInstallInfo {
  version: string;
  integrity: string;
  installedAt: string;
  executablePath: string;
  manifestPath: string;
  /** 这次安装实际使用的 tarball 来源；只有官方源网络不可用时才会是 mirror。 */
  source?: PiDownloadSourceId;
  /** 官方元数据不可达、按内置固定版本安装时为 true。 */
  pinned?: boolean;
}

interface RegistryVersion {
  version?: unknown;
  dist?: { tarball?: unknown; integrity?: unknown };
}

interface RegistryMetadata {
  name?: unknown;
  'dist-tags'?: { latest?: unknown };
  versions?: Record<string, RegistryVersion>;
}

interface PiRelease {
  version: string;
  tarball: string;
  integrity: string;
  /** official：版本与 sha512 来自官方元数据；pinned：来自内置固定版本。 */
  origin: 'official' | 'pinned';
}

type PiInstallError = Error & { retryable: boolean };

function installError(message: string, retryable: boolean): PiInstallError {
  return Object.assign(new Error(message), { retryable });
}

function isMarkedError(error: unknown): error is PiInstallError {
  return error instanceof Error && typeof (error as { retryable?: unknown }).retryable === 'boolean';
}

/** 只有明确标记为可重试的失败（网络/超时/5xx）才重试或回退镜像。 */
export function isRetryablePiError(error: unknown): boolean {
  return isMarkedError(error) && error.retryable;
}

function asRetryableNetworkError(error: unknown, prefix: string): PiInstallError {
  if (isMarkedError(error)) return error;
  const message = error instanceof Error ? error.message : String(error);
  return installError(prefix + '：' + message, true);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assertTarballHost(url: string, expectedHost: string): void {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.hostname !== expectedHost) {
    throw installError('PI tarball 必须来自 ' + expectedHost + '（收到 ' + parsed.hostname + '）', false);
  }
}

/** 官方 registry 上某个版本的 tarball 地址（用于内置固定版本）。 */
export function officialTarballUrl(version: string): string {
  const name = PI_PACKAGE.split('/')[1] ?? PI_PACKAGE;
  return PI_REGISTRY + '/' + PI_PACKAGE + '/-/' + name + '-' + version + '.tgz';
}

/** 把官方 tarball URL 换到镜像域名，路径不变（镜像与官方是同一份文件）。 */
export function tarballUrlForSource(tarball: string, source: PiDownloadSource): string {
  const url = new URL(tarball);
  url.hostname = source.tarballHost;
  return url.toString();
}

async function fetchOfficialLatest(
  fetchImpl: typeof fetch,
  onProgress?: (progress: PiInstallProgress) => void
): Promise<PiRelease> {
  const url = PI_REGISTRY + '/' + PI_PACKAGE.replace('/', '%2f');
  let lastError: unknown;
  for (let attempt = 1; attempt <= PI_METADATA_ATTEMPTS; attempt += 1) {
    onProgress?.({ phase: 'metadata', source: 'official', attempt, transferred: 0, total: 0, percent: 0 });
    try {
      let response: Response;
      try {
        response = await fetchImpl(url, {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(PI_METADATA_TIMEOUT_MS)
        });
      } catch (error) {
        throw asRetryableNetworkError(error, '无法连接 PI registry');
      }
      if (!response.ok) {
        const message = '无法读取 PI registry 元数据：HTTP ' + response.status;
        throw installError(message, response.status >= 500);
      }
      let metadata: RegistryMetadata;
      try {
        metadata = await response.json() as RegistryMetadata;
      } catch (error) {
        throw asRetryableNetworkError(error, 'PI registry 元数据解析失败');
      }
      if (metadata.name !== PI_PACKAGE) throw installError('registry 返回了错误的包名', false);
      const version = metadata['dist-tags']?.latest;
      if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
        throw installError('registry 的 latest 不是稳定版本', false);
      }
      const entry = metadata.versions?.[version];
      const tarball = entry?.dist?.tarball;
      const integrity = entry?.dist?.integrity;
      if (typeof tarball !== 'string' || typeof integrity !== 'string') {
        throw installError('registry 版本缺少 tarball/integrity', false);
      }
      assertTarballHost(tarball, PI_OFFICIAL_SOURCE.tarballHost);
      return { version, tarball, integrity, origin: 'official' };
    } catch (error) {
      lastError = error;
      if (!isRetryablePiError(error) || attempt === PI_METADATA_ATTEMPTS) break;
      await delay(400 * attempt);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** 检查更新的结果：只含官方 registry 的 latest 版本号。 */
export interface PiLatestVersion {
  version: string;
  source: 'official';
}

export interface PiVersionCheckOptions {
  /** 宿主注入的网络实现（桌面端用 Electron net.fetch，走 Chromium 网络栈）。 */
  fetchImpl?: typeof fetch;
}

/**
 * 只检查官方 npm 上 PI 的最新稳定版版本号，不下载 tarball。
 *
 * 与 installLatestPi 的区别：官方元数据读取失败时直接抛错，不回退内置固定版本——
 * 检查更新的目的就是判断有没有新版，内置版本号不能代表“最新”，静默回退会骗用户。
 */
export async function checkLatestPiVersion(options: PiVersionCheckOptions = {}): Promise<PiLatestVersion> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const release = await fetchOfficialLatest(fetchImpl);
  return { version: release.version, source: 'official' };
}

async function downloadTarball(
  url: string,
  source: PiDownloadSource,
  attempt: number,
  fetchImpl: typeof fetch,
  onProgress?: (progress: PiInstallProgress) => void
): Promise<Buffer> {
  const controller = new AbortController();
  let stallTimer: ReturnType<typeof setTimeout> | null = null;
  const stopStallTimer = (): void => {
    if (stallTimer !== null) {
      clearTimeout(stallTimer);
      stallTimer = null;
    }
  };
  const armStallTimer = (): void => {
    stopStallTimer();
    stallTimer = setTimeout(() => controller.abort(), source.stallTimeoutMs);
  };
  const totalTimer = setTimeout(() => controller.abort(), source.tarballTimeoutMs);
  try {
    armStallTimer();
    let response: Response;
    try {
      response = await fetchImpl(url, { redirect: 'follow', signal: controller.signal });
    } catch (error) {
      throw abortedOrNetworkError(controller, error, source, '下载 PI 失败');
    }
    if (!response.ok) {
      const message = '下载 PI 失败：HTTP ' + response.status + '（' + source.id + '）';
      throw installError(message, response.status >= 500);
    }
    const total = Number(response.headers.get('content-length') ?? '') || 0;
    onProgress?.({ phase: 'download', source: source.id, attempt, transferred: 0, total, percent: 0 });
    if (!response.body) {
      let buffer: Buffer;
      try {
        buffer = Buffer.from(await response.arrayBuffer());
      } catch (error) {
        throw abortedOrNetworkError(controller, error, source, '下载 PI 失败');
      }
      onProgress?.({
        phase: 'download',
        source: source.id,
        attempt,
        transferred: buffer.length,
        total: total || buffer.length,
        percent: 100
      });
      return buffer;
    }
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let transferred = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.length === 0) continue;
        const chunk = Buffer.from(value);
        chunks.push(chunk);
        transferred += chunk.length;
        armStallTimer();
        onProgress?.({
          phase: 'download',
          source: source.id,
          attempt,
          transferred,
          total,
          percent: total > 0 ? Math.min(100, Math.round((transferred / total) * 100)) : 0
        });
      }
    } catch (error) {
      throw abortedOrNetworkError(controller, error, source, '下载 PI 失败');
    }
    return Buffer.concat(chunks);
  } finally {
    clearTimeout(totalTimer);
    stopStallTimer();
  }
}

function abortedOrNetworkError(
  controller: AbortController,
  error: unknown,
  source: PiDownloadSource,
  prefix: string
): PiInstallError {
  if (controller.signal.aborted) {
    return installError(
      prefix + '：' + (source.id === 'official' ? '官方源' : '镜像') + '超时或连接停滞（已回退/重试）',
      true
    );
  }
  return asRetryableNetworkError(error, prefix);
}

async function downloadVerifiedTarball(
  release: PiRelease,
  sources: readonly PiDownloadSource[],
  fetchImpl: typeof fetch,
  onProgress?: (progress: PiInstallProgress) => void
): Promise<{ buffer: Buffer; source: PiDownloadSource }> {
  let lastError: unknown;
  for (const source of sources) {
    const url = source.id === 'official' ? release.tarball : tarballUrlForSource(release.tarball, source);
    assertTarballHost(url, source.tarballHost);
    for (let attempt = 1; attempt <= source.tarballAttempts; attempt += 1) {
      try {
        const buffer = await downloadTarball(url, source, attempt, fetchImpl, onProgress);
        verifyIntegrity(buffer, release.integrity);
        return { buffer, source };
      } catch (error) {
        lastError = error;
        if (!isRetryablePiError(error) || attempt === source.tarballAttempts) break;
        await delay(500 * attempt);
      }
    }
    // 4xx、包名/版本异常、sha512 不匹配都不回退：镜像也救不了，直接报错。
    if (!isRetryablePiError(lastError)) break;
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export function verifyIntegrity(buffer: Buffer, integrity: string): void {
  const match = /^sha512-([A-Za-z0-9+/=]+)$/.exec(integrity);
  if (!match) throw installError('PI integrity 必须是 sha512', false);
  const actual = createHash('sha512').update(buffer).digest('base64');
  if (actual !== match[1]) throw installError('PI tarball integrity 校验失败', false);
}

const TAR_MISSING_HINT = '解压 PI 失败：系统里找不到 tar。Windows 10 1803 及以上自带 tar；更早的系统请先安装 bsdtar 后重试。';

/** @internal 仅供测试注入命令；正常安装一律使用系统 tar。 */
export function extractTarball(
  tarballPath: string,
  destination: string,
  tarCommand = 'tar'
): void {
  const tar = spawnSync(tarCommand, ['-xzf', tarballPath, '-C', destination], { encoding: 'utf8', windowsHide: true });
  if (tar.error) {
    if ((tar.error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(TAR_MISSING_HINT);
    throw new Error('解压 PI 失败：' + tar.error.message);
  }
  if (tar.status !== 0) throw new Error('解压 PI 失败：' + ((tar.stderr || '').trim() || 'tar 退出码 ' + String(tar.status)));
}

function isCrossDeviceError(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null | undefined)?.code === 'EXDEV';
}

/**
 * 把解压目录移到最终位置。用户把 TEMP 挪到别的盘（装机/优化软件常见）时，
 * 跨卷 rename 会报 EXDEV，这里退化为“复制到目标同卷的临时目录 → rename → 删源”。
 * @internal renameImpl 仅供测试注入。
 */
export function moveDirectory(
  source: string,
  destination: string,
  renameImpl: (from: string, to: string) => void = renameSync
): void {
  try {
    renameImpl(source, destination);
    return;
  } catch (error) {
    if (!isCrossDeviceError(error)) throw error;
  }
  const partial = destination + '.partial-' + process.pid;
  rmSync(partial, { recursive: true, force: true });
  try {
    cpSync(source, partial, { recursive: true, force: true, errorOnExist: false });
    renameSync(partial, destination);
    rmSync(source, { recursive: true, force: true });
  } finally {
    rmSync(partial, { recursive: true, force: true });
  }
}

function readInstalledInfo(manifestPath: string): PiInstallInfo | null {
  try {
    const info = JSON.parse(readFileSync(manifestPath, 'utf8')) as PiInstallInfo;
    if (!info.version || !info.integrity) return null;
    return existsSync(info.executablePath) ? info : null;
  } catch {
    return null;
  }
}

/**
 * 从官方 npm 安装最新稳定版 PI；只写入应用自己的 agents/pi。
 *
 * 版本与 sha512 只信任官方 registry 元数据；官方元数据不可达时改用内置固定版本
 * （PI_PINNED_RELEASE，内置 sha512），不会采用镜像提供的版本信息。
 * tarball 在官方源网络不可用（连不上/超时/过慢/5xx）时回退 npmmirror 镜像；
 * 两种来源都按官方（或内置）的 sha512 校验。
 */
export async function installLatestPi(root: string, options: PiInstallOptions = {}): Promise<PiInstallInfo> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const onProgress = options.onProgress;
  let release: PiRelease;
  let pinned = false;
  try {
    release = await fetchOfficialLatest(fetchImpl, onProgress);
  } catch (error) {
    if (!isRetryablePiError(error)) throw error;
    const pin = options.pinnedRelease ?? PI_PINNED_RELEASE;
    pinned = true;
    release = {
      version: pin.version,
      integrity: pin.integrity,
      tarball: officialTarballUrl(pin.version),
      origin: 'pinned'
    };
  }
  const piRoot = path.join(root, 'agents', 'pi');
  const versionDir = path.join(piRoot, 'versions', release.version);
  const manifestPath = path.join(piRoot, 'manifest.json');
  const executablePath = path.join(versionDir, PI_CLI_RELATIVE);
  const existing = readInstalledInfo(manifestPath);
  if (existing) {
    // 官方元数据不可用时无法判断是否有新版：保留已安装版本，不按内置固定版本降级。
    if (pinned) return existing;
    if (existing.version === release.version && existing.integrity === release.integrity) return existing;
  }
  // 官方元数据不可达说明官方通道大概率不通：先取镜像，镜像失败再试官方。
  const sources = pinned ? [PI_MIRROR_SOURCE, PI_OFFICIAL_SOURCE] : [PI_OFFICIAL_SOURCE, PI_MIRROR_SOURCE];
  let downloaded: { buffer: Buffer; source: PiDownloadSource };
  try {
    downloaded = await downloadVerifiedTarball(release, sources, fetchImpl, onProgress);
  } catch (error) {
    if (!isRetryablePiError(error)) throw error;
    const detail = error instanceof Error ? error.message : String(error);
    const prefix = pinned
      ? '官方源不可用，内置固定版本 ' + release.version + ' 也无法下载：'
      : '官方源与镜像都无法下载 PI：';
    throw installError(prefix + detail, false);
  }
  const staging = path.join(tmpdir(), 'studianda-pi-install-' + process.pid + '-' + Date.now());
  mkdirSync(staging, { recursive: true });
  try {
    const tarballPath = path.join(staging, 'pi.tgz');
    writeFileSync(tarballPath, downloaded.buffer);
    extractTarball(tarballPath, staging);
    const extracted = path.join(staging, 'package');
    const extractedCli = path.join(extracted, PI_CLI_RELATIVE);
    if (!existsSync(extractedCli)) throw new Error('PI tarball 缺少 CLI bundle');
    mkdirSync(path.dirname(versionDir), { recursive: true });
    rmSync(versionDir, { recursive: true, force: true });
    moveDirectory(extracted, versionDir);
    const info: PiInstallInfo = {
      version: release.version,
      integrity: release.integrity,
      installedAt: new Date().toISOString(),
      executablePath,
      manifestPath,
      source: downloaded.source.id,
      ...(pinned ? { pinned: true } : {})
    };
    const temporaryManifest = manifestPath + '.tmp';
    writeFileSync(temporaryManifest, JSON.stringify(info, null, 2) + '\n', 'utf8');
    renameSync(temporaryManifest, manifestPath);
    // 只保留当前版本的程序目录：旧版 bundle 升级后没有引用，留着只会白占空间。
    try {
      const versionsDir = path.join(piRoot, 'versions');
      for (const entry of readdirSync(versionsDir)) {
        if (entry !== release.version) rmSync(path.join(versionsDir, entry), { recursive: true, force: true });
      }
    } catch {
      // 清理旧版本失败不影响本次安装。
    }
    return info;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

export function detectPiInstall(root: string): PiInstallInfo | null {
  const manifestPath = path.join(root, 'agents', 'pi', 'manifest.json');
  try {
    const info = JSON.parse(readFileSync(manifestPath, 'utf8')) as PiInstallInfo;
    if (!info.version || !info.integrity || !existsSync(info.executablePath)) return null;
    return info;
  } catch {
    return null;
  }
}

export interface PiUninstallOptions {
  /** 同时删除 PI 的会话记录、探测配置与工作区（pi-home、pi-probe、agent-workspace）。 */
  purgeData?: boolean;
}

/**
 * 卸载内置 PI。
 *
 * PI 是 tarball 里的独立 bundle（dist/bundle/cli.js），由 Electron 以 Node 方式启动，
 * 不写注册表、不装全局 npm 包、不加 PATH、不注册服务；删掉程序目录就没有程序残留。
 * `purgeData` 额外清理 PI 自己的运行时数据，但不会碰 `dsh-home`（DSH 的隔离配置）
 * 或 userData 里的设置与加密密钥。
 */
export function uninstallPi(root: string, options: PiUninstallOptions = {}): void {
  rmSync(path.join(root, 'agents', 'pi'), { recursive: true, force: true });
  if (!options.purgeData) return;
  for (const name of ['pi-home', 'pi-probe', 'agent-workspace']) {
    rmSync(path.join(root, name), { recursive: true, force: true });
  }
}
