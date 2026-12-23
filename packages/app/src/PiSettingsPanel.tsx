/** AI 助手：内置助手（PI）的安装/更新/卸载与版本状态。 */
import { useEffect, useState, type JSX } from 'react';
import type { PiInstallProgress, RuntimeAdapter } from '@studianda/host';
import { appDialogs } from './dialogs.js';
import { AGENT_RUNTIME_NAME } from './agent-access/labels.js';

export function PiSettingsPanel({
  adapter,
  onStatusChange,
  showHeading = true
}: {
  adapter: RuntimeAdapter;
  /** 安装完成后通知外部（首次接入向导据此启用「完成」）。 */
  onStatusChange?(installed: boolean): void;
  /** 向导步骤已有标题时不重复显示名称。 */
  showHeading?: boolean;
}): JSX.Element {
  const [status, setStatus] = useState<{ version: string } | null | undefined>(undefined);
  const [busy, setBusy] = useState<'check' | 'install' | 'uninstall' | ''>('');
  const [progress, setProgress] = useState<PiInstallProgress | null>(null);
  const [message, setMessage] = useState('');

  const applyStatus = (next: { version: string } | null): void => {
    setStatus(next);
    onStatusChange?.(Boolean(next));
  };

  const refresh = async (): Promise<void> => {
    if (!adapter.getPiStatus) {
      setStatus(null);
      return;
    }
    try {
      const result = await adapter.getPiStatus();
      applyStatus(result.ok && result.info ? { version: result.info.version } : null);
    } catch {
      setStatus(null);
    }
  };

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapter]);

  const install = async (): Promise<void> => {
    if (!adapter.installPi || busy) return;
    setBusy('install');
    setProgress(null);
    setMessage('正在从 npm 官方源安装最新稳定版…');
    const unsubscribe = adapter.onPiInstallProgress?.((next) => setProgress(next));
    try {
      const result = await adapter.installPi();
      if (result.ok && result.info) {
        applyStatus({ version: result.info.version });
        setMessage(
          AGENT_RUNTIME_NAME.pi + ' ' + result.info.version + ' 已安装' +
            (result.info.pinned
              ? '（官方源元数据不可用，已安装内置固定版本并校验内置 sha512）'
              : result.info.source === 'mirror'
                ? '（官方源不可用，已从镜像下载并校验官方 sha512）'
                : '') +
            '。若还没配置对话模型，请到「设置 → 模型服务」配置。'
        );
      } else {
        setMessage(result.message ?? '安装失败');
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      unsubscribe?.();
      setProgress(null);
      setBusy('');
    }
  };

  /**
   * 已安装时的「检查更新」：先只查版本，确认有新版且用户同意后才安装。
   * 宿主没有单独的查版本能力时退回旧的直接安装行为。
   */
  const checkThenUpdate = async (): Promise<void> => {
    if (!adapter.checkPiUpdate) {
      await install();
      return;
    }
    if (busy) return;
    setBusy('check');
    setMessage('正在检查最新版本…');
    let shouldInstall = false;
    try {
      const result = await adapter.checkPiUpdate();
      if (!result.ok) {
        setMessage(result.message ?? '检查更新失败');
      } else {
        const current = result.currentVersion ?? status?.version ?? '';
        const latest = result.latestVersion ?? current;
        if (!result.updateAvailable) {
          setMessage('已是最新版 ' + latest);
        } else {
          const confirmed = appDialogs.confirm(
            '发现新版本 ' + latest + (current ? '（当前 ' + current + '）' : '') + '，是否现在更新？',
            { title: '更新' + AGENT_RUNTIME_NAME.pi }
          );
          if (confirmed) {
            shouldInstall = true;
          } else {
            setMessage('已取消更新（当前 ' + current + '，最新 ' + latest + '）。');
          }
        }
      }
    } catch (error) {
      setMessage('检查更新失败：' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setBusy('');
    }
    if (shouldInstall) await install();
  };

  const uninstall = async (): Promise<void> => {
    if (!adapter.uninstallPi || busy) return;
    const confirmed = appDialogs.confirm(
      '卸载内置助手（PI）？\n\n会删除：PI 程序、会话记录、探测配置与工作区。\n资料库、设置与加密保存的 API 密钥都不受影响。',
      { title: '卸载内置助手（PI）', danger: true }
    );
    if (!confirmed) return;
    setBusy('uninstall');
    setMessage('正在卸载内置助手（PI）…');
    try {
      const result = await adapter.uninstallPi();
      if (result.ok) {
        applyStatus(null);
        setMessage('内置助手（PI）已卸载；需要时可以重新安装。');
      } else {
        setMessage(result.message ?? '卸载失败');
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy('');
    }
  };

  if (status === undefined) {
    return (
      <div className="kr-agent-panel">
        <p>正在读取{AGENT_RUNTIME_NAME.pi}状态…</p>
      </div>
    );
  }

  return (
    <div className="kr-agent-panel">
      <div className="kr-agent-panel__head">
        {showHeading ? <strong>{AGENT_RUNTIME_NAME.pi}</strong> : null}
        <span className={'kr-agent-choice__tag' + (status ? '' : ' is-warn')}>
          {status ? '已安装 ' + status.version : '未安装'}
        </span>
      </div>
      <p>
        由勘读从 npm 官方源下载并校验（官方源不可用时 tarball 回退镜像，仍按官方 sha512 校验；元数据不可达时使用内置固定版本），
        只下载程序本身，不自动更新。需要使用前，请先在「设置 → 模型服务」配置对话模型。
      </p>
      {busy === 'install' ? (
        <div>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress?.percent ?? 0}
            style={{ height: 6, borderRadius: 3, background: 'var(--kr-paper-sunk)', overflow: 'hidden' }}
          >
            <div
              style={{
                width: (progress?.percent ?? 0) + '%',
                height: '100%',
                background: 'var(--kr-celadon-deep)',
                transition: 'width 120ms linear'
              }}
            />
          </div>
          <p>{progress ? '下载中 ' + progress.percent + '%' : '正在读取版本信息…'}</p>
        </div>
      ) : null}
      <div className="kr-agent-actions">
        <button
          type="button"
          className="kr-primary"
          disabled={busy !== '' || !adapter.installPi}
          onClick={() => void (status ? checkThenUpdate() : install())}
        >
          {busy === 'install'
            ? '正在安装…'
            : busy === 'check'
              ? '正在检查…'
              : status
                ? '检查更新'
                : '安装' + AGENT_RUNTIME_NAME.pi}
        </button>
        {status ? (
          <button type="button" disabled={busy !== '' || !adapter.uninstallPi} onClick={() => void uninstall()}>
            {busy === 'uninstall' ? '卸载中…' : '卸载' + AGENT_RUNTIME_NAME.pi}
          </button>
        ) : null}
      </div>
      {message ? <p role="status">{message}</p> : null}
    </div>
  );
}
