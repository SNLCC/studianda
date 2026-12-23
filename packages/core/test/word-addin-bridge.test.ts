import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  removeOwnWordAddinBridge,
  resolveAppConfigDir,
  resolveWordAddinBridgePath,
  writeWordAddinBridge
} from '../src/word-addin-bridge.js';
import { WORD_ADDIN_BRIDGE_VERSION, type WordAddinBridgeInfo } from '@studianda/shared';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'studianda-addin-bridge-'));
  dirs.push(dir);
  return dir;
}

function bridgeInfo(overrides: Partial<WordAddinBridgeInfo> = {}): WordAddinBridgeInfo {
  return {
    version: WORD_ADDIN_BRIDGE_VERSION,
    port: 4321,
    token: 'local-token',
    pid: process.pid,
    dataDir: 'E:\\勘读数据',
    appVersion: '0.1.18',
    startedAt: '2026-12-09T00:00:00.000Z',
    ...overrides
  };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('Word 加载项桥接文件路径', () => {
  it('Windows 用 %APPDATA%\\Studianda', () => {
    expect(resolveAppConfigDir({ APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }, 'win32', 'C:\\Users\\me')).toBe(
      path.join('C:\\Users\\me\\AppData\\Roaming', 'Studianda')
    );
  });

  it('Windows 缺 APPDATA 时退回用户主目录', () => {
    expect(resolveAppConfigDir({}, 'win32', 'C:\\Users\\me')).toBe(path.join('C:\\Users\\me', 'Studianda'));
  });

  it('macOS 用 Application Support', () => {
    expect(resolveAppConfigDir({}, 'darwin', '/Users/me')).toBe(
      path.join('/Users/me', 'Library', 'Application Support', 'Studianda')
    );
  });

  it('Linux 优先 XDG_CONFIG_HOME，否则 ~/.config', () => {
    expect(resolveAppConfigDir({ XDG_CONFIG_HOME: '/home/me/.cfg' }, 'linux', '/home/me')).toBe(
      path.join('/home/me/.cfg', 'Studianda')
    );
    expect(resolveAppConfigDir({}, 'linux', '/home/me')).toBe(
      path.join('/home/me', '.config', 'Studianda')
    );
  });

  it('STUDIANDA_WORD_ADDIN_BRIDGE 可覆盖完整文件路径（测试/便携版隔离）', () => {
    const file = path.join(tempDir(), 'custom.json');
    expect(
      resolveWordAddinBridgePath({ STUDIANDA_WORD_ADDIN_BRIDGE: file, APPDATA: 'C:\\x' }, 'win32', 'C:\\me')
    ).toBe(file);
    expect(resolveWordAddinBridgePath({ APPDATA: 'C:\\x' }, 'win32', 'C:\\me')).toBe(
      path.join('C:\\x', 'Studianda', 'word-addin.json')
    );
  });
});

describe('写/删桥接文件', () => {
  it('自动建目录，写入带版本的 JSON，不留 tmp 文件', () => {
    const dir = tempDir();
    const file = path.join(dir, 'nested', 'word-addin.json');
    writeWordAddinBridge(file, bridgeInfo());

    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({
      version: WORD_ADDIN_BRIDGE_VERSION,
      port: 4321,
      token: 'local-token'
    });
    expect(readdirSync(path.dirname(file))).toEqual(['word-addin.json']);
  });

  it('覆盖已有文件（Core 重启换端口）', () => {
    const file = path.join(tempDir(), 'word-addin.json');
    writeWordAddinBridge(file, bridgeInfo({ port: 1111 }));
    writeWordAddinBridge(file, bridgeInfo({ port: 2222 }));
    expect(JSON.parse(readFileSync(file, 'utf8')).port).toBe(2222);
  });

  it('退出只删自己 pid 写的文件', () => {
    const file = path.join(tempDir(), 'word-addin.json');
    writeWordAddinBridge(file, bridgeInfo());
    removeOwnWordAddinBridge(file, process.pid);
    expect(() => readFileSync(file, 'utf8')).toThrow();
  });

  it('不删其它实例写的文件（避免旧进程误删新实例）', () => {
    const file = path.join(tempDir(), 'word-addin.json');
    writeWordAddinBridge(file, bridgeInfo({ pid: process.pid + 1 }));
    removeOwnWordAddinBridge(file, process.pid);
    expect(JSON.parse(readFileSync(file, 'utf8')).pid).toBe(process.pid + 1);
  });

  it('文件不存在或损坏时静默', () => {
    const file = path.join(tempDir(), 'word-addin.json');
    expect(() => removeOwnWordAddinBridge(file, process.pid)).not.toThrow();
    writeFileSync(file, 'not json');
    expect(() => removeOwnWordAddinBridge(file, process.pid)).not.toThrow();
  });
});
