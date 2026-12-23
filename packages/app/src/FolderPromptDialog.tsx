import type { JSX } from 'react';

export interface FolderPromptOptions {
  title: string;
  description?: string;
  initialValue?: string;
  confirmLabel?: string;
  /** 允许留空（例如「移到文件夹」里空串表示未分类）。 */
  allowEmpty?: boolean;
  placeholder?: string;
}

/**
 * 应用内文件夹输入弹窗。
 *
 * Electron 不支持 window.prompt；之前用 appDialogs.prompt 的「新建文件夹」在桌面端
 * 会直接返回 null，表现就是点了没反应。这里统一用应用内弹窗收集名称。
 */
export function FolderPromptDialog({
  title,
  description,
  value,
  placeholder,
  confirmLabel,
  allowEmpty = false,
  error,
  onChange,
  onSubmit,
  onClose
}: {
  title: string;
  description?: string;
  value: string;
  placeholder?: string;
  confirmLabel?: string;
  allowEmpty?: boolean;
  error?: string;
  onChange(value: string): void;
  onSubmit(): void;
  onClose(): void;
}): JSX.Element {
  return (
    <div
      className="kr-modal-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="kr-modal kr-modal--folder"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <h2>{title}</h2>
        {description ? <p className="kr-muted">{description}</p> : null}
        <label className="kr-modal__field">
          文件夹名称
          <input
            autoFocus
            maxLength={120}
            value={value}
            placeholder={placeholder ?? '例如：投稿、材料/访谈'}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                onSubmit();
              }
              if (event.key === 'Escape') onClose();
            }}
          />
        </label>
        {error ? (
          <p className="kr-modal__error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="kr-modal__actions">
          <button type="button" className="kr-ghost" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="kr-primary"
            onClick={onSubmit}
            disabled={!allowEmpty && value.trim().length === 0}
          >
            {confirmLabel ?? '保存'}
          </button>
        </div>
      </div>
    </div>
  );
}
