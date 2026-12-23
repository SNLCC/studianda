import type { ApiClient } from '@studianda/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type JSX, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { HintMark } from './Hint.js';
import { SHORTCUT_FIELDS } from './shortcut-defaults.js';
import { useSettingsFeedback } from './SettingsFeedback.js';

/** 把按键事件转成设置里保存的键位文本（与阅读器 matchesShortcut 的格式一致）。 */
function shortcutSpecFromEvent(event: ReactKeyboardEvent<HTMLButtonElement>): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta', 'CapsLock'].includes(event.key)) return null;
  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  const raw = event.key === ' ' ? 'Space' : event.key;
  parts.push(raw.length === 1 ? raw.toUpperCase() : raw);
  return parts.join('+');
}

function normalizedShortcut(value: string): string {
  return value.trim().toLowerCase();
}

export function ShortcutSettingsPanel({ api }: { api: ApiClient }): JSX.Element {
  const queryClient = useQueryClient();
  const settingsQuery = useQuery({ queryKey: ['settings'], queryFn: () => api.getSettings() });
  const { notify } = useSettingsFeedback();
  const [fontSize, setFontSize] = useState('14');
  const [wheelAction, setWheelAction] = useState('zoom');
  const [shortcuts, setShortcuts] = useState<Record<string, string>>(() =>
    Object.fromEntries(SHORTCUT_FIELDS.map((field) => [field.key, field.fallback]))
  );
  const [recording, setRecording] = useState<string | null>(null);

  useEffect(() => {
    if (!settingsQuery.data) return;
    setFontSize(settingsQuery.data['ui.fontSize'] ?? '14');
    setWheelAction(settingsQuery.data['ui.wheelAction'] ?? 'zoom');
    setShortcuts((current) => {
      const next = { ...current };
      for (const field of SHORTCUT_FIELDS) {
        next[field.key] = settingsQuery.data[field.key] || field.fallback;
      }
      return next;
    });
  }, [settingsQuery.data]);

  const save = useMutation({
    mutationFn: () => {
      const owners = new Map<string, string[]>();
      for (const field of SHORTCUT_FIELDS) {
        const spec = normalizedShortcut(shortcuts[field.key] || field.fallback);
        owners.set(spec, [...(owners.get(spec) ?? []), field.label]);
      }
      const conflict = [...owners.entries()].find(([, labels]) => labels.length > 1);
      if (conflict) {
        throw new Error(`快捷键冲突：${conflict[1].join(' 与 ')} 不能使用同一个键位。`);
      }
      const shortcutValues = Object.fromEntries(
        SHORTCUT_FIELDS.map((field) => [
          field.key,
          shortcuts[field.key] || field.fallback
        ])
      );
      return api.updateSettings({
        'ui.fontSize': fontSize,
        'ui.wheelAction': wheelAction,
        ...shortcutValues
      });
    },
    onSuccess: () => {
      notify('阅读显示与快捷键设置已保存。');
      void queryClient.invalidateQueries({ queryKey: ['settings'] });
    },
    onError: (error: Error) => notify(`设置保存失败：${error.message}`, 'error')
  });

  const reset = (): void => {
    setFontSize('14');
    setWheelAction('zoom');
    setShortcuts(Object.fromEntries(SHORTCUT_FIELDS.map((field) => [field.key, field.fallback])));
  };

  const handleShortcutKey = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    fieldKey: string
  ): void => {
    if (recording !== fieldKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      setRecording(null);
      return;
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      const fallback = SHORTCUT_FIELDS.find((field) => field.key === fieldKey)?.fallback ?? '';
      setShortcuts((current) => ({ ...current, [fieldKey]: fallback }));
      setRecording(null);
      return;
    }
    const spec = shortcutSpecFromEvent(event);
    if (!spec) return;
    setShortcuts((current) => ({ ...current, [fieldKey]: spec }));
    setRecording(null);
  };

  return (
    <section className="kr-settings__section">
      <div className="kr-settings__section-head">
        <h2>阅读显示</h2>
        <HintMark text="阅读显示与快捷键只影响本机界面。" />
      </div>
      <p className="kr-muted">配置界面字号、文献区滚轮行为，以及阅读页快捷键。</p>
      <div className="kr-shortcut-grid">
        <label>
          <span>界面字号</span>
          <input value={fontSize} onChange={(event) => setFontSize(event.target.value)} />
        </label>
        <label>
          <span>文献区 Ctrl + 鼠标滚轮</span>
          <select value={wheelAction} onChange={(event) => setWheelAction(event.target.value)}>
            <option value="zoom">缩放文献</option>
            <option value="scroll">上下滚动</option>
          </select>
        </label>
      </div>

      <h3 className="kr-shortcut-title">阅读页快捷键</h3>
      <p className="kr-muted">
        点击键位后按下新的组合键即可修改；录入时按 Esc 取消，按 Backspace 恢复该项默认。
        快捷键只在本机生效。
      </p>
      <div className="kr-shortcut-list">
        {SHORTCUT_FIELDS.map((field) => (
          <div className="kr-shortcut-list__row" key={field.key}>
            <span>{field.label}</span>
            <button
              type="button"
              className={`kr-shortcut-key${recording === field.key ? ' is-recording' : ''}`}
              aria-label={`修改快捷键：${field.label}`}
              onClick={() => setRecording(field.key)}
              onKeyDown={(event) => handleShortcutKey(event, field.key)}
              onBlur={() => setRecording((current) => (current === field.key ? null : current))}
            >
              {recording === field.key
                ? '按下新组合键…'
                : shortcuts[field.key] || field.fallback}
            </button>
          </div>
        ))}
      </div>

      <div className="kr-settings__actions">
        <button type="button" onClick={() => save.mutate()} disabled={save.isPending}>
          {save.isPending ? '保存中…' : '保存阅读显示与快捷键'}
        </button>
        <button type="button" className="kr-secondary" onClick={reset}>
          恢复默认
        </button>
      </div>
    </section>
  );
}
