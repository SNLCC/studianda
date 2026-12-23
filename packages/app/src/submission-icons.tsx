/**
 * 投稿台图标（不引用任何第三方图标库）。
 *
 * 规范与 reader-icons 一致：16×16 viewBox、1.3 描边、currentColor、圆角端点。
 */
import type { JSX } from 'react';

const base = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.3,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const
};

/** 检查提醒：铃铛 + 铃舌。 */
export function IconBell(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.9 11.1h8.2c.5 0 .8-.6.5-1l-1-1.4V6.5a3.6 3.6 0 0 0-7.2 0v2.2l-1 1.4c-.3.4 0 1 .5 1Z" {...base} />
      <path d="M6.6 12.4c.2.8.8 1.3 1.4 1.3s1.2-.5 1.4-1.3" {...base} />
    </svg>
  );
}
