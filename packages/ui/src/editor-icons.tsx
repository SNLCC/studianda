/**
 * 编辑器工具栏图标（16×16、1.3 描边、currentColor、圆角端点）。
 *
 * 与 `apps/desktop` 里的 reader-icons、侧栏导航图标同一套画法：每个图形按「这个操作在做什么」
 * 重新用基础图元（线/折线/矩形/圆弧）画出来，**不使用任何图标库的 path 数据**，因此不携带
 * 第三方图标许可义务（见 legal/THIRD-PARTY.md）。
 * 避免不同机器的系统回退字体渲染出不同形状。
 */
import type { JSX } from 'react';

const base = {
  fill: 'none' as const,
  stroke: 'currentColor',
  strokeWidth: 1.3,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const
};

/** 引用块：左侧竖线 + 三条正文线（Markdown `>`）。 */
export function IconBlockquote(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4.4 3.4v9.2" {...base} />
      <path d="M7.2 5.4h5.4M7.2 8h5.4M7.2 10.6h3.4" {...base} strokeWidth={1.2} />
    </svg>
  );
}

/** 任务清单：圆角方框 + 内嵌对勾。 */
export function IconTaskList(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2.9" y="2.9" width="10.2" height="10.2" rx="2.1" {...base} />
      <path d="m5.7 8.1 1.7 1.7 3.1-3.5" {...base} strokeWidth={1.2} />
    </svg>
  );
}

/** 撤销：向左回卷的弧线 + 箭头。 */
export function IconUndo(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4.6 6.6h5.1a3.4 3.4 0 0 1 0 6.8H6.2" {...base} />
      <path d="M6.7 4.1 4.2 6.6l2.5 2.5" {...base} />
    </svg>
  );
}

/** 重做：向右回卷的弧线 + 箭头（撤销的镜像）。 */
export function IconRedo(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M11.4 6.6H6.3a3.4 3.4 0 0 0 0 6.8h3.5" {...base} />
      <path d="M9.3 4.1 11.8 6.6 9.3 9.1" {...base} />
    </svg>
  );
}
