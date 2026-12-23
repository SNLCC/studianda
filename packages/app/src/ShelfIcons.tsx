import type { JSX } from 'react';

/**
 * 「勘读印记」图标组 —— Studianda 自用图标
 *
 * 设计说明（用于权属留档）：
 * - 全部图标为 Studianda 项目为本界面手绘的内联 SVG，仅由圆角矩形、贝塞尔曲线、
 *   直线与圆点等基础几何构成；没有导入、描摹或改写任何第三方图标库、素材包、
 *   系统图标字体、平台品牌图标或网络资源。
 * - 共同的品牌特征：每个图标都带有一枚朱砂“勘读印”（右下角的三道短笔抽象印记）、
 *   宣纸米色底、墨线描边，以及青瓷绿 / 朱砂红 / 藤黄三种取自勘读界面的主色。
 * - 意象均取自“青灯黄卷、线装书册、稿纸毛笔”的勘读场景，而非通用文件图标：
 *   资料册（文件夹）、线装书页（文献）、订线手账（笔记）、青灯灯花（灵感）、
 *   稿纸与毛笔（稿件；原生稿用朱砂红笔杆，外部稿用青蓝笔杆区分）。
 * - 修改图标时请保持上述共同特征，并在本文件内记录，不要引入外部图标资源。
 */

const INK = '#332b22';
const PAPER = '#f7eed9';
const PAPER_DEEP = '#e8d8b7';
const VERMILION = '#b84734';
const VERMILION_DEEP = '#8f3426';
const CELADON = '#5a9182';
const CELADON_DEEP = '#376b60';
const AMBER = '#e0aa4e';
const AMBER_DEEP = '#a9782c';
const LINE_WARM = '#b7a27c';
const SLATE = '#3f7891';
const SLATE_DEEP = '#2c5b70';

/** 所有图标共用的朱砂印记：一枚小印，三道短笔。 */
function SealMark({ x, y }: { x: number; y: number }): JSX.Element {
  return (
    <g transform={`translate(${x} ${y})`} aria-hidden="true">
      <rect width="10.6" height="10.6" rx="2.2" fill={VERMILION} />
      <path
        d="M2.5 3.1h5.6M2.5 5.5h3.4M2.5 7.9h5.6"
        fill="none"
        stroke={PAPER}
        strokeWidth="1.05"
        strokeLinecap="round"
      />
    </g>
  );
}

/** 资料册 / 文件夹：青瓷封套 + 米色签条 + 线装订点 + 朱砂印记。 */
function FolderIcon(): JSX.Element {
  return (
    <g>
      <rect x="8.5" y="11" width="31" height="31" rx="3.4" fill={PAPER} stroke={INK} strokeWidth="1.5" />
      <path
        d="M13.5 18h21M13.5 23h17M13.5 28h21M13.5 33h13"
        fill="none"
        stroke={LINE_WARM}
        strokeWidth="1.35"
        strokeLinecap="round"
      />
      <path
        d="M6.6 17.4c0-1.9 1.5-3.4 3.4-3.4h8.8l3.5 4.1h14.9c1.9 0 3.4 1.5 3.4 3.4v16.8c0 1.9-1.5 3.4-3.4 3.4H10c-1.9 0-3.4-1.5-3.4-3.4V17.4Z"
        fill={CELADON}
        stroke={INK}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="M7.2 23h34.8" fill="none" stroke={CELADON_DEEP} strokeWidth="1.2" />
      <path
        d="M15.2 18.5v21.5"
        fill="none"
        stroke={PAPER_DEEP}
        strokeWidth="1.2"
        strokeDasharray="2 2.6"
        strokeLinecap="round"
      />
      <rect x="20" y="25.6" width="16" height="8.6" rx="1.6" fill={PAPER} stroke={CELADON_DEEP} strokeWidth="1" />
      <path d="M23 28.4h10M23 31.4h5.6" fill="none" stroke="#7d9288" strokeWidth="1.1" strokeLinecap="round" />
      <SealMark x={32.4} y={34.4} />
    </g>
  );
}

/** 文献：宣纸书页 + 朱笔划线（勘读）+ 青瓷书签 + 朱砂印记。 */
function DocumentIcon(): JSX.Element {
  return (
    <g>
      <path
        d="M11.5 6.8h17.2l8.3 8.3v25.2a2.5 2.5 0 0 1-2.5 2.5H11.5A2.5 2.5 0 0 1 9 40.3V9.3a2.5 2.5 0 0 1 2.5-2.5Z"
        fill={PAPER}
        stroke={INK}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M28.7 6.8v8.3h8.3"
        fill={PAPER_DEEP}
        stroke={INK}
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="M14.5 18.6h17M14.5 23.4h13.4M14.5 28.2h17M14.5 33h10"
        fill="none"
        stroke={LINE_WARM}
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path d="M14.5 21.2h16.4" fill="none" stroke={VERMILION} strokeWidth="1.5" strokeLinecap="round" />
      <path
        d="M35.6 31.6v11.6l-3.4-2.5-3.4 2.5V31.6"
        fill={CELADON}
        stroke={CELADON_DEEP}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <SealMark x={12.3} y={33.1} />
    </g>
  );
}

/** 笔记：青瓷封面的订线手账 + 米色题签 + 线装订点 + 朱砂印记。 */
function NoteIcon(): JSX.Element {
  return (
    <g>
      <rect x="11" y="6.4" width="28" height="35.2" rx="3.6" fill={CELADON_DEEP} stroke={INK} strokeWidth="1.6" />
      <rect x="16.2" y="12" width="19" height="16.6" rx="2" fill={PAPER} stroke={PAPER_DEEP} strokeWidth="1" />
      <path
        d="M19.4 17h12.6M19.4 21h9.4M19.4 25h7.4"
        fill="none"
        stroke="#8a7a5e"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
      <path
        d="M15.2 10.2v28"
        fill="none"
        stroke={PAPER_DEEP}
        strokeWidth="1.15"
        strokeDasharray="2.1 2.4"
        strokeLinecap="round"
      />
      {/* 手账上的藤黄签带 */}
      <path
        d="M34.4 31.2c2.4 2.4 2.4 4.9 0 7.3-2.4-2.4-2.4-4.9 0-7.3Z"
        fill={AMBER}
        stroke={AMBER_DEEP}
        strokeWidth="0.9"
      />
      <SealMark x={29.8} y={32.4} />
    </g>
  );
}

/** 灵感：青灯与灯花（青灯黄卷之意），四周极简光线 + 朱砂印记。 */
function IdeaIcon(): JSX.Element {
  return (
    <g>
      <path
        d="M9 34.6c0-1.7 1.3-3 3-3h24c1.7 0 3 1.3 3 3v1.8c0 3.1-2.5 5.6-5.6 5.6H14.6C11.5 42 9 39.5 9 36.4v-1.8Z"
        fill={CELADON_DEEP}
        stroke={INK}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M24 7.4c4.4 5.5 8.2 9.6 8.2 15.1 0 4.7-3.6 8.4-8.2 8.4s-8.2-3.7-8.2-8.4c0-5.5 3.8-9.6 8.2-15.1Z"
        fill={AMBER}
        stroke={INK}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M24 18.2c2.4 3 4.1 5 4.1 7.6 0 2.4-1.8 4.1-4.1 4.1s-4.1-1.7-4.1-4.1c0-2.6 1.7-4.6 4.1-7.6Z"
        fill="#f8e9b5"
      />
      <path
        d="M24 4.2v2.4M10.6 14.8l1.9 1.4M37.4 14.8l-1.9 1.4M6.6 26.4h2.3M39.1 26.4h2.3"
        fill="none"
        stroke={AMBER_DEEP}
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <SealMark x={31.1} y={33.1} />
    </g>
  );
}

/**
 * 稿件：稿纸 + 毛笔。
 * 原生稿用朱砂红笔杆与暖色稿纸；外部稿用青蓝笔杆与冷色稿纸。
 * 形制完全相同，只换配色，避免用大号文字区分。
 */
function WritingIcon({ external }: { external: boolean }): JSX.Element {
  const paper = external ? '#eef5f5' : PAPER;
  const paperShade = external ? '#c9dde1' : PAPER_DEEP;
  const line = external ? '#9db5bd' : LINE_WARM;
  const accent = external ? SLATE : VERMILION;
  const accentDeep = external ? SLATE_DEEP : VERMILION_DEEP;
  return (
    <g>
      <path
        d="M10 8.2h19l7.4 7.4v25.9a2.4 2.4 0 0 1-2.4 2.4H10a2.4 2.4 0 0 1-2.4-2.4V10.6A2.4 2.4 0 0 1 10 8.2Z"
        fill={paper}
        stroke={INK}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="M29 8.2v7.4h7.4" fill={paperShade} stroke={INK} strokeWidth="1.35" strokeLinejoin="round" />
      <path
        d="M13 18.6h16M13 23.3h18M13 28h12M13 32.7h14"
        fill="none"
        stroke={line}
        strokeWidth="1.45"
        strokeLinecap="round"
      />
      <path d="M13 20.9h13.4" fill="none" stroke={accent} strokeWidth="1.4" strokeLinecap="round" />
      {/* 毛笔：笔杆斜向，笔锋落于右下 */}
      <path
        d="M20.8 43.2c6-6.1 12.2-12.7 19-19.6"
        fill="none"
        stroke={accent}
        strokeWidth="4.1"
        strokeLinecap="round"
      />
      <path
        d="M38.2 25.4c1.8-2.1 3.4-3 4.8-3 .1 1.8-.6 3.6-2.2 5.4-1.4 1.7-3.2 3-5.2 3.6.6-2 1.1-3.8 2.6-6Z"
        fill={INK}
        stroke={INK}
        strokeWidth="0.8"
        strokeLinejoin="round"
      />
      <circle cx="19.5" cy="44.1" r="1.9" fill={accentDeep} />
      <SealMark x={28.5} y={34.2} />
    </g>
  );
}

/** 文件夹图标（小尺寸，用于路径条 / 列表入口）。 */
export function ShelfInlineFolderIcon(): JSX.Element {
  return (
    <svg className="kr-shelf-inline-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M1.5 4.2A1.2 1.2 0 0 1 2.7 3h3.1l1.4 1.6h6.1a1.2 1.2 0 0 1 1.2 1.2v6.1a1.2 1.2 0 0 1-1.2 1.2H2.7a1.2 1.2 0 0 1-1.2-1.2V4.2Z"
        fill={CELADON_DEEP}
      />
      <path d="M4.4 6.4h7.2" stroke={PAPER} strokeWidth="1" strokeLinecap="round" />
    </svg>
  );
}

/** 置顶图钉（小尺寸）。 */
export function ShelfPinIcon(): JSX.Element {
  return (
    <svg className="kr-shelf-inline-icon" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M9.7 1.6 14.4 6.3l-1.4 1.4-.7-.3-2.4 2.4.3 3-1.1 1.1-2.9-2.9-3.6 3.6-.6-.6 3.6-3.6-2.9-2.9L4.1 6.3l3 .3 2.4-2.4-.3-.7 1.5-1.9Z"
        fill={AMBER_DEEP}
      />
    </svg>
  );
}

export type ShelfIconKind = 'folder' | 'document' | 'note' | 'idea' | 'writing' | 'external' | string;

export function ShelfIcon({ kind }: { kind: ShelfIconKind }): JSX.Element {
  const external =
    kind === 'external' || kind === 'external-writing' || kind === 'writing-external';
  let body: JSX.Element;
  let modifier: string;
  if (kind === 'folder') {
    body = <FolderIcon />;
    modifier = 'folder';
  } else if (kind === 'idea') {
    body = <IdeaIcon />;
    modifier = 'idea';
  } else if (kind === 'note') {
    body = <NoteIcon />;
    modifier = 'note';
  } else if (kind === 'writing' || external) {
    body = <WritingIcon external={external} />;
    modifier = external ? 'writing-external' : 'writing-native';
  } else {
    body = <DocumentIcon />;
    modifier = 'document';
  }
  return (
    <svg
      className={`kr-shelf-icon kr-shelf-icon--${modifier}`}
      width="44"
      height="44"
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
      data-icon={modifier}
    >
      {body}
    </svg>
  );
}

/** 供样式与测试使用的主色（与 SVG 内配色一致）。 */
export const SHELF_ICON_PALETTE = {
  nativeWriting: VERMILION,
  externalWriting: SLATE,
  folder: CELADON,
  document: PAPER,
  note: CELADON_DEEP,
  idea: AMBER
} as const;
