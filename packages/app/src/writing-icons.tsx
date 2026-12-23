/**
 * 写作功能区图标（v0.1.52，全部本项目自绘）。
 *
 * 为什么单独做一套：v0.1.51 的「插入表格 / 插入图片」用的是 ▦、🖼 这类符号字形，
 * 具体字形由系统 emoji / 符号字体决定，观感随系统变化，也不适合作为产品图标；
 * 从 Word / Office 抄图标又涉及第三方美术资源。这里统一用 24×24、1.5px 描边、
 * 圆角端点的几何线稿，风格与阅读器的 reader-icons 一致，且每一笔都是按“纸页 + 元素”的
 * 语义重新设计的。
 */
import type { ReactNode } from 'react';

export type WritingIconName =
  | 'citation'
  | 'references'
  | 'table'
  | 'image'
  | 'note'
  | 'pageBreak'
  | 'sectionBreak'
  | 'toc'
  | 'pageSetup'
  | 'columns'
  | 'headerFooter'
  | 'mergeCells'
  | 'splitCells'
  | 'find'
  | 'assistant'
  | 'statement';

function Frame({ children, size = 18, label }: { children: ReactNode; size?: number; label?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={label ? undefined : true}
      role={label ? 'img' : undefined}
      aria-label={label}
      focusable="false"
      className="kr-writing__icon"
    >
      {children}
    </svg>
  );
}

/** 一条“纸页”轮廓：右上角折角，供多个图标复用。 */
function PageOutline({ x = 5, y = 3, w = 12, h = 18, fold = 4 }: { x?: number; y?: number; w?: number; h?: number; fold?: number }) {
  return (
    <>
      <path d={`M${x} ${y + 2}q0-2 2-2h${w - fold - 2}l${fold + 2} ${fold + 2}v${h - fold - 2}q0 2-2 2H${x + 2}q-2 0-2-2Z`} />
      <path d={`M${x + w - fold - 2} ${y}l0 ${fold + 2} ${fold + 2} 0`} />
    </>
  );
}

export function WritingIcon({ name, size = 18 }: { name: WritingIconName; size?: number }) {
  switch (name) {
    case 'citation':
      return (
        <Frame size={size}>
          <PageOutline x={4} y={3} w={11} h={18} />
          <path d="M17 8.5c1.8 0 3 1.2 3 2.7 0 1.3-1 2.3-2.2 2.3-.5 0-.9-.1-1.2-.4.2 1.6 1.1 2.7 2.5 3.4" />
          <path d="M12.4 8.5c1.8 0 3 1.2 3 2.7 0 1.3-1 2.3-2.2 2.3-.5 0-.9-.1-1.2-.4" />
        </Frame>
      );
    case 'references':
      return (
        <Frame size={size}>
          <path d="M9 6h11M9 12h11M9 18h11" />
          <circle cx="5" cy="6" r="1.2" />
          <circle cx="5" cy="12" r="1.2" />
          <circle cx="5" cy="18" r="1.2" />
        </Frame>
      );
    case 'table':
      return (
        <Frame size={size}>
          <rect x="3.5" y="5" width="17" height="14" rx="2" />
          <path d="M3.5 10h17M3.5 14.5h17M9.5 5v14M15 5v14" />
        </Frame>
      );
    case 'image':
      return (
        <Frame size={size}>
          <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
          <circle cx="9" cy="10" r="1.6" />
          <path d="M4.5 17l4.3-4.2a1.6 1.6 0 0 1 2.2 0l2.6 2.5 2-1.9a1.6 1.6 0 0 1 2.2 0l2.3 2.1" />
        </Frame>
      );
    case 'note':
      return (
        <Frame size={size}>
          <PageOutline x={5} y={3} w={14} h={18} />
          <path d="M8.5 9.5h7M8.5 13h7" />
          <path d="M8.5 16.5h3" />
          <path d="M15.5 13.5l3.2 3.2-1.3 1.3-3.2-3.2z" />
        </Frame>
      );
    case 'pageBreak':
      return (
        <Frame size={size}>
          <rect x="5" y="2.8" width="14" height="6.4" rx="1.4" />
          <rect x="5" y="14.8" width="14" height="6.4" rx="1.4" />
          <path d="M3 12h3M9.5 12h5M18 12h3" strokeDasharray="2 2" />
        </Frame>
      );
    case 'sectionBreak':
      return (
        <Frame size={size}>
          <PageOutline x={5} y={2.8} w={14} h={18} />
          <path d="M8 12h8" />
          <path d="M8 14.6h8" strokeDasharray="2 2" />
        </Frame>
      );
    case 'toc':
      return (
        <Frame size={size}>
          <path d="M4 6h7M4 10.5h16M4 15h16M4 19.5h16" />
          <path d="M12.5 6h7.5" strokeDasharray="1.6 2" />
        </Frame>
      );
    case 'pageSetup':
      return (
        <Frame size={size}>
          <rect x="4" y="3" width="16" height="18" rx="2" />
          <rect x="7.5" y="6.5" width="9" height="11" rx="0.8" strokeDasharray="2 1.8" />
          <path d="M12 1.8v2.4M12 19.8v2.4M2.2 12h1.8M20 12h1.8" />
        </Frame>
      );
    case 'columns':
      return (
        <Frame size={size}>
          <rect x="3.5" y="4" width="7" height="16" rx="1.5" />
          <rect x="13.5" y="4" width="7" height="16" rx="1.5" />
          <path d="M5.8 8h2.4M15.8 8h2.4M5.8 12h2.4M15.8 12h2.4M5.8 16h2.4M15.8 16h2.4" />
        </Frame>
      );
    case 'headerFooter':
      return (
        <Frame size={size}>
          <rect x="3.5" y="3.5" width="17" height="17" rx="2" />
          <path d="M3.5 7.5h17M3.5 16.5h17" />
          <path d="M8 5.5h6M8 18.5h6" />
        </Frame>
      );
    case 'mergeCells':
      return (
        <Frame size={size}>
          <rect x="3.5" y="5" width="17" height="14" rx="2" />
          <path d="M12 5v14" strokeDasharray="2 2" />
          <path d="M7.5 12h2M14.5 12h2" />
          <path d="M10.5 10.5L12 12l-1.5 1.5M13.5 10.5L12 12l1.5 1.5" />
        </Frame>
      );
    case 'splitCells':
      return (
        <Frame size={size}>
          <rect x="3.5" y="5" width="17" height="14" rx="2" />
          <path d="M12 5v14" />
          <path d="M8 10.5v3M16 10.5v3" />
        </Frame>
      );
    case 'find':
      return (
        <Frame size={size}>
          <circle cx="10.5" cy="10.5" r="5.5" />
          <path d="M14.6 14.6L20 20" />
        </Frame>
      );
    case 'assistant':
      return (
        <Frame size={size}>
          <rect x="4" y="5" width="16" height="11" rx="3" />
          <path d="M9 20l2.4-3h3.2L17 20" />
          <circle cx="9.5" cy="10.5" r="0.9" fill="currentColor" stroke="none" />
          <circle cx="14.5" cy="10.5" r="0.9" fill="currentColor" stroke="none" />
        </Frame>
      );
    case 'statement':
      return (
        <Frame size={size}>
          <PageOutline x={4} y={2.5} w={14} h={19} />
          <circle cx="7.5" cy="16.5" r="2.4" />
          <path d="M9.9 16.5h5.6M11 13.5h4" />
        </Frame>
      );
    default:
      return null;
  }
}
