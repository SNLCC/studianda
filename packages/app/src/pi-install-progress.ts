import type { PiInstallProgress } from '@studianda/host';
import { AGENT_RUNTIME_NAME } from './agent-access/labels.js';

/** 把字节数写成进度文字里好读的形式。 */
export function formatInstallBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return mb.toFixed(1) + ' MB';
  return Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

/** 安装进度文字：来源、第几次尝试、已下载量。 */
export function installProgressLabel(progress: PiInstallProgress): string {
  if (progress.phase === 'metadata') {
    return progress.source === 'mirror'
      ? '正在从镜像读取' + AGENT_RUNTIME_NAME.pi + '版本信息…'
      : '正在读取' + AGENT_RUNTIME_NAME.pi + '版本信息…';
  }
  const source = progress.source === 'mirror' ? '镜像' : '官方源';
  const attempt = progress.attempt > 1 ? `（第 ${progress.attempt} 次尝试）` : '';
  if (!progress.total) {
    return `正在从${source}下载${attempt}：${formatInstallBytes(progress.transferred)}`;
  }
  return `正在从${source}下载${attempt}：${formatInstallBytes(progress.transferred)} / ${formatInstallBytes(progress.total)}`;
}

/** 0–100 的百分比，给进度条宽度用。 */
export function installProgressPercent(progress: PiInstallProgress | null): number {
  if (!progress || !Number.isFinite(progress.percent)) return 0;
  return Math.max(0, Math.min(100, Math.round(progress.percent)));
}