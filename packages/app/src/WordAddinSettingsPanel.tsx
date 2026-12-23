/**
 * 设置 → Word 集成：本机宏模板（Studianda.dotm）的显式启用/停用入口。
 *
 * 旧版本在安装器与应用启动时自动把模板写进 Word STARTUP，等于在用户不知情时增加
 * 一个随 Word 启动的宏；现在只有用户在这里阅读说明并点击启用后才安装/同步。
 */
import { useCallback, useEffect, useState, type JSX } from 'react';
import type { RuntimeAdapter, WordAddinIntegrationStatus } from '@studianda/host';

const EMPTY_STATUS: WordAddinIntegrationStatus = {
  supported: false,
  enabled: false,
  installed: false,
  current: false
};

export function WordAddinSettingsPanel({ adapter }: { adapter: RuntimeAdapter }): JSX.Element {
  const available = Boolean(
    adapter.getWordAddinStatus && adapter.installWordAddin && adapter.uninstallWordAddin
  );
  const [status, setStatus] = useState<WordAddinIntegrationStatus>(EMPTY_STATUS);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const refresh = useCallback(async (): Promise<void> => {
    if (!adapter.getWordAddinStatus) return;
    try {
      const next = await adapter.getWordAddinStatus();
      if (next && typeof next.supported === 'boolean') setStatus(next);
    } catch {
      // 旧版壳/读取失败时保留保守的“未启用”状态，不误报已安装。
    } finally {
      setLoaded(true);
    }
  }, [adapter]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = async (action: 'install' | 'uninstall'): Promise<void> => {
    if (busy) return;
    const invoke = action === 'install' ? adapter.installWordAddin : adapter.uninstallWordAddin;
    if (!invoke) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await invoke();
      if (result && typeof result.supported === 'boolean') {
        setStatus({
          supported: result.supported,
          enabled: result.enabled,
          installed: result.installed,
          current: result.current
        });
      } else {
        await refresh();
      }
      setMessage(result?.message ?? '');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  if (!available) {
    return (
      <p className="kr-muted">
        当前宿主不提供 Word 集成管理。Word 宏模板只在桌面版 Windows + Microsoft Word 中使用，且需要你手动启用。
      </p>
    );
  }

  const stateText = !loaded
    ? '正在读取状态…'
    : !status.supported
      ? '当前系统不支持 Word 宏模板（仅 Windows 上的 Microsoft Word）。'
      : status.enabled
        ? status.current
          ? '已启用：Word 启动目录中的模板与当前版本一致。'
          : '已启用：模板将在下次启动应用时重试同步（若 Word 正在运行，请关闭 Word 后重启应用）。'
        : status.installed
          ? '未启用：Word 启动目录中仍有一份同名模板（可能是旧版本自动安装的）。本版本不会自动更新它；你可以重新启用，或只移除它。'
          : '未启用：勘读不会自动改动 Word 的启动目录。';

  return (
    <div className="kr-word-addin-settings">
      <p className="kr-muted"><strong>状态：</strong>{stateText}</p>
      <p className="kr-muted">
        Word 集成使用本机宏模板 <code>Studianda.dotm</code>（VBA，实验性）。启用后，勘读会把它安装到 Word 的启动目录，并在每次启动应用时检查更新；重启 Word 后加载带「勘读」选项卡的模板。
      </p>
      <p className="kr-muted">
        加载项通过带随机令牌、只监听 <code>127.0.0.1</code> 的勘读本机接口交换待处理请求与文档内容；不会自行把文档发送给外部服务。模板会随 Word 启动而加载，可能受机构的宏策略或安全软件限制；启用前请确认你信任本机安装包。
      </p>
      <p className="kr-muted">
        停用只会移除勘读安装的那份模板，不改 Word 的 VBA 信任设置。仅从源码重建模板的开发者脚本 <code>build.ps1</code> 会临时设置并恢复 Word 的 <code>AccessVBOM</code>；该脚本需由开发者显式运行，不是启用本集成的步骤。
      </p>
      <div className="kr-settings__actions">
        {loaded && status.supported && !status.enabled ? (
          <button type="button" className="kr-primary" disabled={busy} onClick={() => void run('install')}>
            {busy ? '正在处理…' : '启用并安装 Word 加载项'}
          </button>
        ) : null}
        {loaded && status.supported && (status.enabled || status.installed) ? (
          <button type="button" disabled={busy} onClick={() => void run('uninstall')}>
            {busy ? '正在处理…' : status.enabled ? '停用并移除 Word 加载项' : '移除已安装的旧模板'}
          </button>
        ) : null}
      </div>
      {message ? <p className="kr-settings__message" role="status">{message}</p> : null}
    </div>
  );
}
