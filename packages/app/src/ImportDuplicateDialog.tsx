/**
 * 导入查重弹窗：检测到「疑似同一著作」时让用户三选一。
 *
 * 为什么不用 appDialogs.confirm：那是二选一，无法同时表达
 * 「作为新版本导入（归组）」与「作为独立文献导入（不归组）」。
 * 分组会改变文献库结构，必须由用户明确选择，不能默认替用户决定。
 */
import { useEffect, type JSX } from 'react';
import { onHostKeyDown } from '@studianda/ui';

export type ImportDuplicateChoice = 'version' | 'independent' | 'cancel';

export interface ImportDuplicateCandidate {
  id: string;
  name: string;
  author?: string;
  publication?: string;
  reasons?: string[];
}

export interface ImportDuplicateDialogProps {
  candidates: ImportDuplicateCandidate[];
  onChoose(choice: ImportDuplicateChoice): void;
}

export function ImportDuplicateDialog({
  candidates,
  onChoose
}: ImportDuplicateDialogProps): JSX.Element {
  useEffect(() => {
    return onHostKeyDown((event) => {
      if (event.key === 'Escape') onChoose('cancel');
    });
  }, [onChoose]);

  return (
    <div className="kr-modal-backdrop" role="presentation">
      <div
        className="kr-modal"
        role="dialog"
        aria-modal="true"
        aria-label="疑似同一著作"
        onClick={(event) => event.stopPropagation()}
      >
        <h2>文献库里已有相似文献</h2>
        <p className="kr-muted">
          检测到这些条目可能是同一著作的不同版本/条目：
        </p>
        <ul className="kr-import-duplicates">
          {candidates.slice(0, 5).map((candidate) => (
            <li key={candidate.id}>
              <span className="kr-import-duplicates__name">{candidate.name}</span>
              <span className="kr-import-duplicates__meta">
                {[
                  (candidate.author ?? '').trim(),
                  (candidate.publication ?? '').trim(),
                  (candidate.reasons ?? []).join('、')
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </li>
          ))}
        </ul>
        <p className="kr-modal__hint">
          「作为新版本导入」会把本次导入放进同一著作分组——只建立分组关系，题录、批注与译文仍各自独立；
          「作为独立文献导入」不会加入任何分组，之后仍可在「文献信息」里手动合并。
        </p>
        <div className="kr-modal__actions">
          <button type="button" className="kr-secondary" onClick={() => onChoose('cancel')}>
            取消
          </button>
          <button
            type="button"
            className="kr-secondary"
            onClick={() => onChoose('independent')}
          >
            作为独立文献导入
          </button>
          <button type="button" className="kr-primary" onClick={() => onChoose('version')}>
            作为新版本导入
          </button>
        </div>
      </div>
    </div>
  );
}
