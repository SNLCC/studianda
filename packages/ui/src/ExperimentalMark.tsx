import type { CSSProperties, JSX } from 'react';

export const EXPERIMENTAL_MARK_TEXT = '实验';
export const EXPERIMENTAL_MARK_LABEL = '实验性功能';
export const EXPERIMENTAL_MARK_TITLE =
  '实验性功能：仍在探索中，设计与行为可能随版本变化，请以实际结果为准。';

export interface ExperimentalMarkProps {
  /** 印记外框高度（像素）；字号、内边距与圆角随它等比缩放。默认 22。 */
  size?: number;
  /** 悬停说明；默认解释「实验性功能」的含义。 */
  title?: string;
  className?: string;
}

/**
 * 「实验」朱印：直接使用随包内置字体的「实验」两个字排版，
 * 外层是 1px 朱红框 + 纸隙 + 朱红实底，不是第三方图标，也不转曲。
 *
 * 只用于标注确有实验性质的功能；它不替代「AI 生成」标识，也不表示已验证或可靠。
 */
export function ExperimentalMark({
  size = 22,
  title = EXPERIMENTAL_MARK_TITLE,
  className
}: ExperimentalMarkProps): JSX.Element {
  const markSize = Number.isFinite(size) && size > 0 ? size : 22;
  const classes = ['kr-exp-mark', className ?? ''].filter(Boolean).join(' ');
  const style = { '--kr-exp-mark-size': `${markSize}px` } as CSSProperties;
  return (
    <span
      className={classes}
      style={style}
      role="img"
      aria-label={EXPERIMENTAL_MARK_LABEL}
      title={title}
      data-experimental="true"
    >
      <span className="kr-exp-mark__field" aria-hidden="true">
        {EXPERIMENTAL_MARK_TEXT}
      </span>
    </span>
  );
}
