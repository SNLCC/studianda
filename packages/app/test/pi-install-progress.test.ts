import { describe, expect, it } from 'vitest';
import { formatInstallBytes, installProgressLabel, installProgressPercent } from '../src/pi-install-progress.js';
import type { PiInstallProgress } from '@studianda/host';

function progress(overrides: Partial<PiInstallProgress> = {}): PiInstallProgress {
  return {
    phase: 'download',
    source: 'official',
    attempt: 1,
    transferred: 0,
    total: 0,
    percent: 0,
    ...overrides
  };
}

describe('内置助手（PI）安装进度文案', () => {
  it('formats bytes in MB and KB', () => {
    expect(formatInstallBytes(0)).toBe('0 MB');
    expect(formatInstallBytes(7.7 * 1024 * 1024)).toBe('7.7 MB');
    expect(formatInstallBytes(2048)).toBe('2 KB');
  });

  it('labels metadata phase and mirror fallback', () => {
    expect(installProgressLabel(progress({ phase: 'metadata' }))).toBe('正在读取内置助手（PI）版本信息…');
    expect(installProgressLabel(progress({ phase: 'metadata', source: 'mirror' }))).toBe('正在从镜像读取内置助手（PI）版本信息…');
  });

  it('labels download progress with source, attempt and bytes', () => {
    expect(installProgressLabel(progress({ transferred: 1048576, total: 8074035 }))).toBe('正在从官方源下载：1.0 MB / 7.7 MB');
    expect(installProgressLabel(progress({ source: 'mirror', attempt: 2, transferred: 1048576, total: 0 }))).toBe(
      '正在从镜像下载（第 2 次尝试）：1.0 MB'
    );
  });

  it('clamps percent into 0–100', () => {
    expect(installProgressPercent(null)).toBe(0);
    expect(installProgressPercent(progress({ percent: 42 }))).toBe(42);
    expect(installProgressPercent(progress({ percent: 150 }))).toBe(100);
    expect(installProgressPercent(progress({ percent: -5 }))).toBe(0);
  });
});
