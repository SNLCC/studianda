import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  checkLatestPiVersion,
  extractTarball,
  installLatestPi,
  isRetryablePiError,
  moveDirectory,
  officialTarballUrl,
  tarballUrlForSource,
  PI_MIRROR_REGISTRY,
  PI_MIRROR_SOURCE,
  PI_PINNED_RELEASE,
  uninstallPi,
  type PiInstallProgress
} from '../src/index.js';

const root = mkdtempSync(path.join(tmpdir(), 'studianda-pi-install-test-'));
const installRoots: string[] = [];
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  for (const dir of installRoots) rmSync(dir, { recursive: true, force: true });
});

const PI_NAME = '@earendil-works/pi-coding-agent';
const PI_VERSION = '1.0.0';
const OFFICIAL_PACKAGE_URL = 'https://registry.npmjs.org/@earendil-works%2fpi-coding-agent';
const MIRROR_PACKAGE_URL = 'https://registry.npmmirror.com/@earendil-works%2fpi-coding-agent';
const MIRROR_TARBALL_PREFIX = 'https://registry.npmmirror.com/' + PI_NAME + '/-/';

let fixture: Buffer;

beforeAll(() => {
  const dir = mkdtempSync(path.join(tmpdir(), 'studianda-pi-fixture-'));
  mkdirSync(path.join(dir, 'package', 'dist', 'bundle'), { recursive: true });
  writeFileSync(path.join(dir, 'package', 'dist', 'bundle', 'cli.js'), 'console.log("pi")\n', 'utf8');
  const tgz = path.join(dir, 'pi.tgz');
  const tar = spawnSync('tar', ['-czf', tgz, '-C', dir, 'package'], { encoding: 'utf8' });
  if (tar.status !== 0) throw new Error('fixture tar failed: ' + (tar.stderr || ''));
  fixture = readFileSync(tgz);
  rmSync(dir, { recursive: true, force: true });
});

function fixtureIntegrity(): string {
  return 'sha512-' + createHash('sha512').update(fixture).digest('base64');
}

function metadataFor(tarballHost: string, integrity = fixtureIntegrity(), version = PI_VERSION): string {
  return JSON.stringify({
    name: PI_NAME,
    'dist-tags': { latest: version },
    versions: {
      [version]: {
        dist: {
          tarball: 'https://' + tarballHost + '/' + PI_NAME + '/-/pi-coding-agent-' + version + '.tgz',
          integrity
        }
      }
    }
  });
}

function tarballResponse(): Response {
  return new Response(new Uint8Array(fixture), {
    status: 200,
    headers: { 'content-length': String(fixture.length) }
  });
}

interface Route {
  match: (url: string) => boolean;
  handle: (url: string) => Response | Promise<Response>;
}

function fakeFetch(routes: Route[]): { fetchImpl: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);
    const route = routes.find((item) => item.match(url));
    if (!route) throw new TypeError('unexpected fetch: ' + url);
    return route.handle(url);
  };
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

function freshInstallRoot(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'studianda-pi-root-'));
  installRoots.push(dir);
  return dir;
}

function crossDeviceError(): NodeJS.ErrnoException {
  const error = new Error('EXDEV: cross-device link not permitted') as NodeJS.ErrnoException;
  error.code = 'EXDEV';
  return error;
}

describe('PI install helpers', () => {
  it('reports a readable error when the system tar is missing', () => {
    expect(() => extractTarball('pi.tgz', root, path.join(root, 'no-such-tar'))).toThrow(/找不到 tar/);
    expect(() => extractTarball('pi.tgz', root, path.join(root, 'no-such-tar'))).toThrow(/bsdtar/);
  });

  it('moves the extracted tree with the default rename', () => {
    const source = path.join(root, 'move-ok-src');
    const destination = path.join(root, 'move-ok-dest');
    mkdirSync(source, { recursive: true });
    writeFileSync(path.join(source, 'cli.js'), 'ok', 'utf8');
    moveDirectory(source, destination);
    expect(readFileSync(path.join(destination, 'cli.js'), 'utf8')).toBe('ok');
    expect(existsSync(source)).toBe(false);
  });

  it('falls back to copy when TEMP sits on another volume', () => {
    const source = path.join(root, 'move-exdev-src');
    const destination = path.join(root, 'move-exdev-dest');
    mkdirSync(path.join(source, 'dist', 'bundle'), { recursive: true });
    writeFileSync(path.join(source, 'dist', 'bundle', 'cli.js'), 'bundle', 'utf8');
    let calls = 0;
    moveDirectory(source, destination, (from, to) => {
      calls += 1;
      if (calls === 1) throw crossDeviceError();
      renameSync(from, to);
    });
    // 注入的 rename 只用于首次尝试；跨卷回退后用真实 rename 把同卷临时目录改成最终名。
    expect(calls).toBe(1);
    expect(readFileSync(path.join(destination, 'dist', 'bundle', 'cli.js'), 'utf8')).toBe('bundle');
    expect(existsSync(source)).toBe(false);
    expect(existsSync(destination + '.partial-' + process.pid)).toBe(false);
  });

  it('keeps the extracted tree when the move fails for other reasons', () => {
    const source = path.join(root, 'move-fail-src');
    const destination = path.join(root, 'move-fail-dest');
    mkdirSync(source, { recursive: true });
    writeFileSync(path.join(source, 'cli.js'), 'keep', 'utf8');
    const denied = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    expect(() => moveDirectory(source, destination, () => { throw denied; })).toThrow(/permission denied/);
    expect(existsSync(path.join(source, 'cli.js'))).toBe(true);
    expect(existsSync(destination)).toBe(false);
  });
});

describe('PI install download sources', () => {
  it('installs from the official registry and reports progress', async () => {
    const { fetchImpl, calls } = fakeFetch([
      { match: (url) => url === OFFICIAL_PACKAGE_URL, handle: () => new Response(metadataFor('registry.npmjs.org'), { status: 200 }) },
      { match: (url) => url.startsWith('https://registry.npmjs.org/' + PI_NAME + '/-/'), handle: () => tarballResponse() }
    ]);
    const progress: PiInstallProgress[] = [];
    const info = await installLatestPi(freshInstallRoot(), { fetchImpl, onProgress: (item) => progress.push(item) });
    expect(info.version).toBe(PI_VERSION);
    expect(info.source).toBe('official');
    expect(info.pinned).toBeUndefined();
    expect(existsSync(info.executablePath)).toBe(true);
    expect(JSON.parse(readFileSync(info.manifestPath, 'utf8')).source).toBe('official');
    expect(calls.some((url) => url === OFFICIAL_PACKAGE_URL)).toBe(true);
    expect(progress.some((item) => item.phase === 'download' && item.source === 'official' && item.percent === 100)).toBe(true);
    expect(progress.some((item) => item.phase === 'metadata')).toBe(true);
  });

  it('removes older version directories after a successful update', async () => {
    const installRoot = freshInstallRoot();
    const first = fakeFetch([
      { match: (url) => url === OFFICIAL_PACKAGE_URL, handle: () => new Response(metadataFor('registry.npmjs.org'), { status: 200 }) },
      { match: (url) => url.startsWith('https://registry.npmjs.org/' + PI_NAME + '/-/'), handle: () => tarballResponse() }
    ]);
    await installLatestPi(installRoot, { fetchImpl: first.fetchImpl });
    const versionsDir = path.join(installRoot, 'agents', 'pi', 'versions');
    mkdirSync(path.join(versionsDir, '0.9.0'), { recursive: true });
    writeFileSync(path.join(versionsDir, '0.9.0', 'stale.txt'), 'stale', 'utf8');
    const next = fakeFetch([
      { match: (url) => url === OFFICIAL_PACKAGE_URL, handle: () => new Response(metadataFor('registry.npmjs.org', fixtureIntegrity(), '1.1.0'), { status: 200 }) },
      { match: (url) => url.startsWith('https://registry.npmjs.org/' + PI_NAME + '/-/'), handle: () => tarballResponse() }
    ]);
    const updated = await installLatestPi(installRoot, { fetchImpl: next.fetchImpl });
    expect(updated.version).toBe('1.1.0');
    expect(existsSync(path.join(versionsDir, '0.9.0'))).toBe(false);
    expect(existsSync(path.join(versionsDir, '1.0.0'))).toBe(false);
    expect(existsSync(path.join(versionsDir, '1.1.0'))).toBe(true);
  });

  it('falls back to the mirror when the official tarball network fails', async () => {
    const { fetchImpl, calls } = fakeFetch([
      { match: (url) => url === OFFICIAL_PACKAGE_URL, handle: () => new Response(metadataFor('registry.npmjs.org'), { status: 200 }) },
      { match: (url) => url.startsWith('https://registry.npmjs.org/' + PI_NAME + '/-/'), handle: () => { throw new TypeError('fetch failed'); } },
      { match: (url) => url.startsWith(MIRROR_TARBALL_PREFIX), handle: () => tarballResponse() }
    ]);
    const progress: PiInstallProgress[] = [];
    const info = await installLatestPi(freshInstallRoot(), { fetchImpl, onProgress: (item) => progress.push(item) });
    expect(info.source).toBe('mirror');
    expect(info.pinned).toBeUndefined();
    expect(calls.filter((url) => url.startsWith('https://registry.npmjs.org/' + PI_NAME + '/-/')).length).toBe(2);
    expect(calls.some((url) => url.startsWith(MIRROR_TARBALL_PREFIX))).toBe(true);
    expect(progress.some((item) => item.source === 'mirror' && item.phase === 'download')).toBe(true);
  });

  it('uses the built-in pinned release when official metadata is unreachable', async () => {
    const pinnedVersion = '0.9.9';
    const { fetchImpl, calls } = fakeFetch([
      { match: (url) => url === OFFICIAL_PACKAGE_URL, handle: () => { throw new TypeError('fetch failed'); } },
      { match: (url) => url.startsWith(MIRROR_TARBALL_PREFIX), handle: () => tarballResponse() }
    ]);
    const info = await installLatestPi(freshInstallRoot(), {
      fetchImpl,
      pinnedRelease: { version: pinnedVersion, integrity: fixtureIntegrity() }
    });
    expect(info.version).toBe(pinnedVersion);
    expect(info.source).toBe('mirror');
    expect(info.pinned).toBe(true);
    expect(JSON.parse(readFileSync(info.manifestPath, 'utf8')).pinned).toBe(true);
    expect(calls.filter((url) => url === OFFICIAL_PACKAGE_URL).length).toBe(2);
    // 镜像元数据从不使用，镜像只当传输通道。
    expect(calls.some((url) => url === MIRROR_PACKAGE_URL)).toBe(false);
    expect(calls.some((url) => url === MIRROR_TARBALL_PREFIX + 'pi-coding-agent-' + pinnedVersion + '.tgz')).toBe(true);
  });

  it('keeps a newer installed PI instead of downgrading to the pinned release', async () => {
    const installRoot = freshInstallRoot();
    const official = fakeFetch([
      { match: (url) => url === OFFICIAL_PACKAGE_URL, handle: () => new Response(metadataFor('registry.npmjs.org'), { status: 200 }) },
      { match: (url) => url.startsWith('https://registry.npmjs.org/' + PI_NAME + '/-/'), handle: () => tarballResponse() }
    ]);
    const first = await installLatestPi(installRoot, { fetchImpl: official.fetchImpl });
    expect(first.version).toBe(PI_VERSION);
    const offline = fakeFetch([
      { match: (url) => url === OFFICIAL_PACKAGE_URL, handle: () => { throw new TypeError('fetch failed'); } }
    ]);
    const second = await installLatestPi(installRoot, {
      fetchImpl: offline.fetchImpl,
      pinnedRelease: { version: '0.9.9', integrity: fixtureIntegrity() }
    });
    expect(second.version).toBe(PI_VERSION);
    expect(offline.calls.every((url) => url === OFFICIAL_PACKAGE_URL)).toBe(true);
  });

  it('does not fall back to the mirror when sha512 does not match', async () => {
    const wrongIntegrity = 'sha512-' + createHash('sha512').update('not-the-package').digest('base64');
    const { fetchImpl, calls } = fakeFetch([
      { match: (url) => url === OFFICIAL_PACKAGE_URL, handle: () => new Response(metadataFor('registry.npmjs.org', wrongIntegrity), { status: 200 }) },
      { match: (url) => url.startsWith('https://registry.npmjs.org/' + PI_NAME + '/-/'), handle: () => tarballResponse() },
      { match: (url) => url.startsWith(MIRROR_TARBALL_PREFIX), handle: () => tarballResponse() }
    ]);
    await expect(installLatestPi(freshInstallRoot(), { fetchImpl })).rejects.toThrow(/integrity/);
    expect(calls.some((url) => url.startsWith(MIRROR_TARBALL_PREFIX))).toBe(false);
  });

  it('does not fall back to the mirror on HTTP 404', async () => {
    const { fetchImpl, calls } = fakeFetch([
      { match: (url) => url === OFFICIAL_PACKAGE_URL, handle: () => new Response(metadataFor('registry.npmjs.org'), { status: 200 }) },
      { match: (url) => url.startsWith('https://registry.npmjs.org/' + PI_NAME + '/-/'), handle: () => new Response(null, { status: 404 }) },
      { match: (url) => url.startsWith(MIRROR_TARBALL_PREFIX), handle: () => tarballResponse() }
    ]);
    await expect(installLatestPi(freshInstallRoot(), { fetchImpl })).rejects.toThrow(/HTTP 404/);
    expect(calls.some((url) => url.startsWith(MIRROR_TARBALL_PREFIX))).toBe(false);
  });

  it('rejects metadata that points the tarball at another host', async () => {
    const evil = JSON.stringify({
      name: PI_NAME,
      'dist-tags': { latest: PI_VERSION },
      versions: { [PI_VERSION]: { dist: { tarball: 'https://evil.test/pi.tgz', integrity: fixtureIntegrity() } } }
    });
    const { fetchImpl, calls } = fakeFetch([
      { match: (url) => url === OFFICIAL_PACKAGE_URL, handle: () => new Response(evil, { status: 200 }) }
    ]);
    await expect(installLatestPi(freshInstallRoot(), { fetchImpl })).rejects.toThrow(/必须来自/);
    expect(calls.some((url) => url.includes('evil.test'))).toBe(false);
  });
});

describe('checkLatestPiVersion', () => {
  it('reads the latest stable version from official metadata without downloading', async () => {
    const { fetchImpl, calls } = fakeFetch([
      {
        match: (url) => url === OFFICIAL_PACKAGE_URL,
        handle: () => new Response(metadataFor('registry.npmjs.org', fixtureIntegrity(), '1.2.3'), { status: 200 })
      }
    ]);
    const result = await checkLatestPiVersion({ fetchImpl });
    expect(result).toEqual({ version: '1.2.3', source: 'official' });
    // 只查版本：不请求 tarball。
    expect(calls).toEqual([OFFICIAL_PACKAGE_URL]);
  });

  it('throws instead of falling back to the built-in pinned release when official metadata is unreachable', async () => {
    const { fetchImpl, calls } = fakeFetch([
      { match: (url) => url === OFFICIAL_PACKAGE_URL, handle: () => { throw new TypeError('fetch failed'); } }
    ]);
    await expect(checkLatestPiVersion({ fetchImpl })).rejects.toThrow(/无法连接 PI registry/);
    // 可重试的网络错误重试一次，但始终只碰官方元数据，不采用内置固定版本。
    expect(calls.filter((url) => url === OFFICIAL_PACKAGE_URL).length).toBe(2);
    expect(calls.some((url) => url === MIRROR_PACKAGE_URL)).toBe(false);
  });

  it('rejects a non-stable latest tag', async () => {
    const metadata = JSON.stringify({
      name: PI_NAME,
      'dist-tags': { latest: '1.0.0-beta.1' },
      versions: {}
    });
    const { fetchImpl } = fakeFetch([
      { match: (url) => url === OFFICIAL_PACKAGE_URL, handle: () => new Response(metadata, { status: 200 }) }
    ]);
    await expect(checkLatestPiVersion({ fetchImpl })).rejects.toThrow(/不是稳定版本/);
  });

  it('rejects metadata for another package', async () => {
    const metadata = JSON.stringify({
      name: 'another-package',
      'dist-tags': { latest: PI_VERSION },
      versions: { [PI_VERSION]: { dist: { tarball: 'https://registry.npmjs.org/x.tgz', integrity: fixtureIntegrity() } } }
    });
    const { fetchImpl } = fakeFetch([
      { match: (url) => url === OFFICIAL_PACKAGE_URL, handle: () => new Response(metadata, { status: 200 }) }
    ]);
    await expect(checkLatestPiVersion({ fetchImpl })).rejects.toThrow(/错误的包名/);
  });
});

describe('PI download source policy', () => {
  it('pins a well-formed version and sha512 for the offline fallback', () => {
    expect(PI_PINNED_RELEASE.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(PI_PINNED_RELEASE.integrity).toMatch(/^sha512-[A-Za-z0-9+/=]+$/);
  });

  it('only swaps the host when deriving the mirror tarball URL', () => {
    expect(PI_MIRROR_SOURCE.id).toBe('mirror');
    expect(PI_MIRROR_REGISTRY).toBe('https://registry.npmmirror.com');
    expect(officialTarballUrl('1.10.0')).toBe('https://registry.npmjs.org/' + PI_NAME + '/-/pi-coding-agent-1.10.0.tgz');
    expect(tarballUrlForSource('https://registry.npmjs.org/' + PI_NAME + '/-/pi.tgz', {
      ...PI_MIRROR_SOURCE
    })).toBe('https://registry.npmmirror.com/' + PI_NAME + '/-/pi.tgz');
  });

  it('treats only marked network errors as retryable', () => {
    expect(isRetryablePiError(Object.assign(new Error('timeout'), { retryable: true }))).toBe(true);
    expect(isRetryablePiError(Object.assign(new Error('404'), { retryable: false }))).toBe(false);
    expect(isRetryablePiError(new Error('unmarked'))).toBe(false);
  });
});

describe('uninstallPi', () => {
  function scaffold(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'studianda-pi-uninstall-test-'));
    for (const relative of ['agents/pi/versions/1.0.0/dist/bundle', 'pi-home/sessions', 'pi-probe', 'agent-workspace/reader', 'dsh-home/sessions']) {
      mkdirSync(path.join(dir, relative), { recursive: true });
    }
    writeFileSync(path.join(dir, 'agents', 'pi', 'manifest.json'), '{}', 'utf8');
    installRoots.push(dir);
    return dir;
  }

  it('removes only the program directory by default and keeps runtime data', () => {
    const dir = scaffold();
    uninstallPi(dir);
    expect(existsSync(path.join(dir, 'agents', 'pi'))).toBe(false);
    expect(existsSync(path.join(dir, 'pi-home'))).toBe(true);
    expect(existsSync(path.join(dir, 'pi-probe'))).toBe(true);
    expect(existsSync(path.join(dir, 'agent-workspace'))).toBe(true);
    expect(existsSync(path.join(dir, 'dsh-home'))).toBe(true);
  });

  it('purges PI runtime data only when asked, never the DSH home', () => {
    const dir = scaffold();
    uninstallPi(dir, { purgeData: true });
    expect(existsSync(path.join(dir, 'agents', 'pi'))).toBe(false);
    expect(existsSync(path.join(dir, 'pi-home'))).toBe(false);
    expect(existsSync(path.join(dir, 'pi-probe'))).toBe(false);
    expect(existsSync(path.join(dir, 'agent-workspace'))).toBe(false);
    expect(existsSync(path.join(dir, 'dsh-home'))).toBe(true);
  });
});
