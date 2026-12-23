import type { UpdateState } from '@studianda/shared';
import { useCallback, useEffect, useState, type JSX } from 'react';
import { copyPlainText } from './clipboard.js';
import type { RuntimeAdapter } from './runtime.js';
import {
  buildUpdateChannels,
  parseInjectedDomesticChannels,
  passcodeCopyFailureText,
  passcodeCopyValue,
  passcodeText,
  readInjectedDomesticChannels,
  updateCheckFailureText,
  type UpdateChannel
} from './update-channels.js';

/** 字节数显示（与设置页其它大小显示同风格）。 */
function formatBytes(bytes: number | undefined): string {
  if (!Number.isFinite(bytes) || !bytes || bytes <= 0) return '未知';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

function formatSpeed(bytesPerSecond: number | undefined): string {
  if (!Number.isFinite(bytesPerSecond) || !bytesPerSecond || bytesPerSecond <= 0) return '';
  return `${formatBytes(bytesPerSecond)}/s`;
}

/** 阶段 → 用户可读说明（message 有更具体内容时优先用它）。 */
function phaseText(state: UpdateState): string {
  switch (state.phase) {
    case 'checking':
      return '正在检查更新…';
    case 'up-to-date':
      return state.message ?? '当前已经是最新版本。';
    case 'available':
      return `发现新版本 ${state.version ?? ''}：可以立即更新。`;
    case 'downloading':
      return '正在下载更新…';
    case 'downloaded':
      return `新版本 ${state.version ?? ''} 已下载，重启后完成安装。`;
    case 'installing':
      return state.message ?? '正在退出并安装更新…';
    case 'error':
      return state.message ?? '更新失败。';
    case 'unsupported':
      return state.message ?? '当前环境不支持应用内更新。';
    default:
      return state.message ?? '尚未检查更新。';
  }
}

/** 当前界面语言（用于国内渠道排序）；非浏览器环境返回空串。 */
function currentLocale(): string {
  try {
    return typeof navigator !== 'undefined' ? navigator.language : '';
  } catch {
    return '';
  }
}

/** `检查更新失败：xxx` → `xxx`（展示时统一由 updateCheckFailureText 加前缀）。 */
function stripCheckFailurePrefix(message: string): string {
  return message.replace(/^检查更新失败[：:]\s*/, '').trim();
}

/**
 * 设置页「关于与更新」分区。
 *
 * 只通过 RuntimeAdapter 的 update 能力工作：没有该能力的宿主（非 Electron）
 * 仍然能显示版本号与手动下载渠道，但更新按钮不出现，也不会假装能更新。
 */
export function UpdatePanel({ adapter }: { adapter: RuntimeAdapter }): JSX.Element {
  const update = adapter.update;
  const [state, setState] = useState<UpdateState | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [checkFailure, setCheckFailure] = useState('');
  const [autoCheck, setAutoCheck] = useState<boolean | null>(null);
  const [copyState, setCopyState] = useState<{ id: string; ok: boolean } | null>(null);
  // 渠道只在挂载时解析一次：构建期环境变量/宿主注入不会在运行中变化。
  const [channels] = useState<UpdateChannel[]>(() =>
    buildUpdateChannels({
      domestic: parseInjectedDomesticChannels(readInjectedDomesticChannels()),
      locale: currentLocale()
    })
  );

  useEffect(() => {
    if (!update?.getAutoCheck) return;
    let alive = true;
    void update.getAutoCheck().then((enabled) => {
      if (alive && enabled !== null) setAutoCheck(enabled);
    });
    return () => {
      alive = false;
    };
  }, [update]);

  const changeAutoCheck = async (enabled: boolean): Promise<void> => {
    if (!update?.setAutoCheck) return;
    setAutoCheck(enabled);
    const next = await update.setAutoCheck(enabled);
    if (next !== null) setAutoCheck(next);
  };

  useEffect(() => {
    if (!update) return;
    let alive = true;
    void update.getState().then((initial) => {
      if (alive && initial) setState(initial);
    });
    const off = update.onStatus((next) => {
      if (!alive) return;
      setState(next);
      // 状态机离开 error 说明重试/下载已继续，清掉上一次检查失败提示。
      if (next.phase !== 'error') setCheckFailure('');
    });
    return () => {
      alive = false;
      off();
    };
  }, [update]);

  const run = useCallback(
    async (action: () => Promise<unknown>, label: string): Promise<string | null> => {
      setBusy(true);
      setNote('');
      try {
        await action();
        return null;
      } catch (error) {
        const message = `${label}失败：${error instanceof Error ? error.message : String(error)}`;
        setNote(message);
        return message;
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const check = useCallback(() => {
    if (!update) return;
    void run(() => update.check(true), '检查更新').then((failure) => {
      setCheckFailure(failure ? stripCheckFailurePrefix(failure) : '');
    });
  }, [run, update]);

  const download = useCallback(() => {
    if (!update) return;
    void run(() => update.download(), '下载更新');
  }, [run, update]);

  const install = useCallback(() => {
    if (!update) return;
    void run(async () => {
      const result = await update.install();
      if (!result.ok) setNote(result.message ?? '未能安装更新。');
    }, '安装更新');
  }, [run, update]);

  const copyPasscode = useCallback(async (channel: UpdateChannel) => {
    const value = passcodeCopyValue(channel);
    const ok = value ? await copyPlainText(value) : false;
    setCopyState({ id: channel.id, ok });
  }, []);

  const phase = state?.phase ?? 'idle';
  const canCheck = Boolean(update) && !busy && phase !== 'downloading' && phase !== 'installing';
  const progress = state?.progress;
  const notes = state?.releaseNotes?.trim();
  // 失败原因有两个来源：主进程状态机（自动/手动检查失败）或本次调用直接抛错。
  const failureReason =
    phase === 'error' ? (state?.message ?? '') : checkFailure;
  const failureCopy = failureReason ? updateCheckFailureText(failureReason) : null;

  const channelsSection = (
    <div>
      <p className="kr-muted">
        {failureCopy ? '手动下载渠道：' : '其他下载渠道：'}
        {failureCopy
          ? '自动检查失败时仍可从这里下载安装包覆盖安装。'
          : '官方发布页始终可用；其他渠道仅在维护者配置后显示。'}
      </p>
      <ul className="kr-settings__backups">
        {channels.map((channel) => (
          <li key={channel.id}>
            <div>
              <strong>{channel.name}</strong>
              {channel.domesticRecommended ? <span className="kr-muted"> · 国内推荐</span> : null}
              <span className="kr-muted"> · {channel.hint}</span>
            </div>
            <div className="kr-settings__actions">
              {adapter.openExternal ? (
                <button
                  type="button"
                  className="kr-secondary"
                  onClick={() => {
                    void adapter.openExternal?.(channel.url);
                  }}
                >
                  {channel.actionLabel}
                </button>
              ) : (
                // 没有打开外链能力时给出可选中文本，用户仍能手动复制到浏览器。
                <code style={{ userSelect: 'all', wordBreak: 'break-all' }}>{channel.url}</code>
              )}
              {passcodeText(channel) ? (
                <>
                  {/* 提取码常显（不只藏在按钮里），复制失败还能手动选中/输入。 */}
                  <span className="kr-muted">
                    提取码：
                    <code style={{ userSelect: 'all' }}>{passcodeCopyValue(channel)}</code>
                  </span>
                  <button
                    type="button"
                    className="kr-secondary"
                    title={passcodeText(channel)}
                    onClick={() => void copyPasscode(channel)}
                  >
                    复制提取码
                  </button>
                  {copyState?.id === channel.id ? (
                    <span className={copyState.ok ? 'kr-muted' : 'kr-settings__message'}>
                      {copyState.ok
                        ? '已复制提取码'
                        : passcodeCopyFailureText(passcodeCopyValue(channel))}
                    </span>
                  ) : null}
                </>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <>
      <p>
        <strong>当前版本：</strong>
        {state?.currentVersion ? `v${state.currentVersion}` : '未知'}
      </p>

      {update?.getAutoCheck && autoCheck !== null ? (
        <label className="kr-settings__check">
          <input
            type="checkbox"
            checked={autoCheck}
            onChange={(event) => void changeAutoCheck(event.target.checked)}
          />
          <span>
            启动后自动检查更新（默认关闭；只发送版本号等元数据；手动检查仍可用）
          </span>
        </label>
      ) : null}

      <p className="kr-muted">
        启动后默认不自动检查更新；开启后只发送版本号等版本元数据，不上传文献、笔记、批注或
        批注内容。可在此处开启或关闭；关闭后仍可在本页手动检查。
      </p>

      {update ? (
        <>
          <p className="kr-muted">{phaseText(state ?? { currentVersion: '', phase: 'idle' })}</p>

          {failureCopy ? (
            <div className="kr-settings__message" role="alert">
              <p>
                <strong>{failureCopy.title}</strong>
              </p>
              <p>{failureCopy.reason}</p>
              <p>{failureCopy.guidance}</p>
            </div>
          ) : null}

          {phase === 'downloading' ? (
            <div>
              <div
                style={{
                  height: 6,
                  borderRadius: 999,
                  background: '#e8dfcb',
                  overflow: 'hidden',
                  margin: '6px 0 4px'
                }}
                role="progressbar"
                aria-valuenow={Math.round(progress?.percent ?? 0)}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  style={{
                    width: `${Math.max(0, Math.min(100, progress?.percent ?? 0))}%`,
                    height: '100%',
                    background: '#4f6f5a',
                    transition: 'width 200ms linear'
                  }}
                />
              </div>
              <p className="kr-muted">
                {Math.round(progress?.percent ?? 0)}%
                {progress?.total
                  ? `（${formatBytes(progress.transferred)} / ${formatBytes(progress.total)}）`
                  : ''}
                {formatSpeed(progress?.bytesPerSecond) ? ` ${formatSpeed(progress?.bytesPerSecond)}` : ''}
              </p>
            </div>
          ) : null}

          <div className="kr-settings__actions">
            {phase === 'available' ? (
              <>
                <button type="button" onClick={download} disabled={busy}>
                  {busy ? '准备中…' : `更新到 ${state?.version ?? '新版本'}`}
                </button>
                <button type="button" className="kr-secondary" onClick={check} disabled={!canCheck}>
                  重新检查
                </button>
              </>
            ) : phase === 'downloaded' ? (
              <>
                <button type="button" onClick={install} disabled={busy}>
                  {busy ? '正在安装…' : '重启并安装'}
                </button>
                <button type="button" className="kr-secondary" onClick={check} disabled={!canCheck}>
                  重新检查
                </button>
              </>
            ) : (
              <button type="button" onClick={check} disabled={!canCheck}>
                {busy && phase === 'checking' ? '检查中…' : '检查更新'}
              </button>
            )}
          </div>

          {state?.phase === 'downloaded' ? (
            <p className="kr-muted">
              安装会重启应用：更新前会自动备份资料，资料目录（文献、笔记、批注）不会被改动。
            </p>
          ) : null}
          {state?.phase === 'available' ? (
            <p className="kr-muted">
              安装包大小约 {formatBytes(state.size)}；点击更新后才会开始下载，可随时关闭设置继续使用。
            </p>
          ) : null}
          {note ? <p className="kr-settings__message">{note}</p> : null}

          {channelsSection}

          {notes && (phase === 'available' || phase === 'downloaded') ? (
            <details>
              <summary>更新说明</summary>
              <pre
                style={{
                  whiteSpace: 'pre-wrap',
                  maxHeight: 220,
                  overflow: 'auto',
                  fontSize: 12,
                  lineHeight: 1.6,
                  margin: '8px 0 0'
                }}
              >
                {notes}
              </pre>
            </details>
          ) : null}
        </>
      ) : (
        <>
          <p className="kr-muted">
            当前运行环境没有应用内更新能力；需要新版本时请从下面的发布页手动下载安装包覆盖安装。
          </p>
          {channelsSection}
        </>
      )}
    </>
  );
}
