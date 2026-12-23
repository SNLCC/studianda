import { useEffect } from 'react';
import type React from 'react';
import type { AnnotationRecord } from '@studianda/shared';
import { annotationPages, annotationSegmentsOf } from '@studianda/shared';
import { MarkdownContent } from './MarkdownContent.js';
import { onHostKeyDown } from './host-scope.js';

const STYLE_LABELS: Record<string, string> = {
  highlight: '高亮',
  underline: '下划线',
  margin: '段落侧线',
  region: '区域框选',
  page: '整页批注'
};

export interface AnnotationCompareDialogProps {
  left: AnnotationRecord;
  right: AnnotationRecord;
  /** 关系类型的中文名（如「观点对立」）；不传则不显示关系标题。 */
  kindLabel?: string;
  onClose(): void;
  /** 点击某一侧的「定位」：由上层滚动到该批注并脉冲。 */
  onLocate?(annotation: AnnotationRecord): void;
  onOpenAsset?(url: string): void | Promise<void>;
}

function CompareCard({
  annotation,
  onLocate,
  onOpenAsset
}: {
  annotation: AnnotationRecord;
  onLocate?(annotation: AnnotationRecord): void;
  onOpenAsset?(url: string): void | Promise<void>;
}): React.JSX.Element {
  const pages = annotationPages(annotation);
  const segments = annotationSegmentsOf(annotation);
  return (
    <article className="kr-compare__card">
      <header>
        <span className="kr-compare__page">第 {pages.join('、')} 页</span>
        <span className="kr-compare__kind">
          {STYLE_LABELS[annotation.style] ?? annotation.style ?? '批注'}
        </span>
        {onLocate ? (
          <button type="button" onClick={() => onLocate(annotation)} title="定位到原文">
            定位
          </button>
        ) : null}
      </header>
      {segments.some((segment) => segment.quote.trim()) ? (
        <div className="kr-compare__quotes">
          {segments.map((segment, index) => (
            <blockquote key={`${segment.page}-${index}`}>
              {segments.length > 1 ? <span>第 {segment.page} 页</span> : null}
              {segment.quote || '（无摘引）'}
            </blockquote>
          ))}
        </div>
      ) : null}
      {annotation.content.trim() ? (
        <MarkdownContent
          className="kr-compare__body"
          source={annotation.content}
          onOpenAsset={onOpenAsset}
        />
      ) : (
        <p className="kr-muted">（空批注）</p>
      )}
    </article>
  );
}

/**
 * 批注并排对照：两条有关联的批注放在一起看，避免来回翻页。
 *
 * 只读、不改数据；关闭后回到原文。Esc 只在应用挂载根内响应（嵌进宿主面板时
 * 不吞掉别处输入框的 Esc）。
 */
export function AnnotationCompareDialog({
  left,
  right,
  kindLabel,
  onClose,
  onLocate,
  onOpenAsset
}: AnnotationCompareDialogProps): React.JSX.Element {
  useEffect(() => onHostKeyDown((event) => {
    if (event.key === 'Escape') onClose();
  }), [onClose]);

  return (
    <div
      className="kr-modal-backdrop kr-compare"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="kr-compare__dialog"
        role="dialog"
        aria-modal="true"
        aria-label={kindLabel ? `并排对照两条${kindLabel}的批注` : '并排对照两条批注'}
      >
        <header className="kr-compare__head">
          <strong>{kindLabel ? `并排对照 · ${kindLabel}` : '并排对照'}</strong>
          <button type="button" onClick={onClose}>关闭</button>
        </header>
        <div className="kr-compare__columns">
          <CompareCard annotation={left} onLocate={onLocate} onOpenAsset={onOpenAsset} />
          <CompareCard annotation={right} onLocate={onLocate} onOpenAsset={onOpenAsset} />
        </div>
      </div>
    </div>
  );
}
