/**
 * 「疑似同一著作」建议弹窗（P2）。
 *
 * 服务端只从**未分组**文献里发现候选（DOI 相同 / 标题与第一作者相同），不自动建组；
 * 这里把每组候选交给用户决定：「合并为同一著作」或「忽略」。
 *
 * 合并只建立 works 关系（主版本取列表第一条），不改动任何一条文献的题录、批注与译文；
 * 忽略按建议 key 持久化，之后不再重复提示。弹窗用应用内自绘样式，不用 window.confirm。
 */
import type { DocumentSummary, WorkSuggestion } from '@studianda/shared';
import { useEffect, type JSX } from 'react';
import { onHostKeyDown } from '@studianda/ui';

/** 判据标签：与 Core 的 WorkSuggestion.reason 一一对应。 */
const REASON_LABELS: Record<WorkSuggestion['reason'], string> = {
  doi: 'DOI 相同',
  titleAuthor: '标题与第一作者相同'
};

/** 成员副标题：年份 / 出版社（缺项自动省略）。 */
function memberMetaText(document: DocumentSummary): string {
  const parts = [(document.year ?? '').trim(), (document.publication ?? '').trim()].filter(
    Boolean
  );
  return parts.length > 0 ? parts.join(' / ') : '年份/出版社未知';
}

export interface WorkSuggestionsDialogProps {
  /** 待处理的建议组（已过滤掉本次弹窗里处理完的组）。 */
  suggestions: WorkSuggestion[];
  /** 有合并/忽略请求进行中：禁用所有操作按钮，避免重复提交。 */
  busy: boolean;
  onMerge(suggestion: WorkSuggestion): void;
  onDismiss(suggestion: WorkSuggestion): void;
  onClose(): void;
}

export function WorkSuggestionsDialog({
  suggestions,
  busy,
  onMerge,
  onDismiss,
  onClose
}: WorkSuggestionsDialogProps): JSX.Element {
  useEffect(() => {
    return onHostKeyDown((event) => {
      if (event.key === 'Escape') onClose();
    });
  }, [onClose]);

  return (
    <div
      className="kr-modal-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        // 只在「在遮罩上按下」时关闭，避免从按钮上按下再拖出时误关弹窗。
        if (event.target !== event.currentTarget) return;
        onClose();
      }}
    >
      <div
        className="kr-modal kr-modal--work-suggestions"
        role="dialog"
        aria-modal="true"
        aria-label="疑似同一著作"
        onClick={(event) => event.stopPropagation()}
      >
        <h2>疑似同一著作</h2>
        <p className="kr-muted">
          以下文献的题录高度相似，可能属于同一著作的不同版本/条目。合并只建立「同一著作」关系，
          题录、批注与译文仍各自独立。
        </p>
        {suggestions.length === 0 ? (
          <p className="kr-work-suggestions-dialog__empty">没有待处理的建议</p>
        ) : (
          <ul className="kr-work-suggestions-dialog__groups">
            {suggestions.map((suggestion) => (
              <li className="kr-work-suggestion" key={suggestion.key}>
                <div className="kr-work-suggestion__head">
                  <span
                    className={`kr-work-suggestion__reason is-${suggestion.reason}`}
                    title="系统判定为同一著作的依据"
                  >
                    {REASON_LABELS[suggestion.reason]}
                  </span>
                  <span className="kr-work-suggestion__count">
                    {suggestion.documents.length} 份文献
                  </span>
                </div>
                <ul className="kr-work-suggestion__members">
                  {suggestion.documents.map((document) => (
                    <li key={document.id}>
                      <span className="kr-work-suggestion__name" title={document.name}>
                        {document.name}
                      </span>
                      <span className="kr-work-suggestion__meta">
                        {memberMetaText(document)}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="kr-work-suggestion__actions">
                  <button
                    type="button"
                    className="kr-ghost"
                    disabled={busy}
                    onClick={() => onDismiss(suggestion)}
                  >
                    忽略
                  </button>
                  <button
                    type="button"
                    className="kr-primary"
                    disabled={busy}
                    onClick={() => onMerge(suggestion)}
                  >
                    合并为同一著作
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {busy ? (
          <p className="kr-work-suggestions-dialog__busy" role="status">
            正在处理，请稍候…
          </p>
        ) : null}
        <div className="kr-modal__actions">
          <button type="button" className="kr-ghost" onClick={onClose} disabled={busy}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
