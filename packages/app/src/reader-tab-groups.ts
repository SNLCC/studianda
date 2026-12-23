import type { ReaderTabGroup } from './reader-tabs-storage.js';

/**
 * 页签分组自动配色。
 *
 * 要求：自动分配时尽量不与现有分组撞色；手工改色不受此限制（允许与其它组同色）。
 * 颜色都选自纸色界面下可读的深色，页签上只用 3px 顶边/淡底，所以不抢正文。
 */
export const TAB_GROUP_COLORS = [
  '#4f6f5a',
  '#a66b32',
  '#6f5a8f',
  '#3f7c86',
  '#a0524a',
  '#56699b',
  '#8a7a33',
  '#8a5f76'
] as const;

const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

export function isTabGroupColor(value: string): boolean {
  return COLOR_PATTERN.test(value);
}

/**
 * 自动配色：优先选没有被其它分组使用的颜色；全部用过后按分组数量循环，
 * 这样分组很多时仍能继续建组（允许重复，但尽量晚重复）。
 */
export function pickAutoTabGroupColor(
  groups: ReadonlyArray<Pick<ReaderTabGroup, 'color'>>
): string {
  const used = new Set(groups.map((group) => group.color.toLowerCase()));
  const free = TAB_GROUP_COLORS.find((color) => !used.has(color));
  if (free) return free;
  return TAB_GROUP_COLORS[groups.length % TAB_GROUP_COLORS.length]!;
}

/** 新建分组 id；带前缀便于识别来源（手工分组 g:，项目分组 proj:）。 */
export function createManualTabGroupId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return `g:${cryptoApi.randomUUID()}`;
  }
  return `g:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 项目分组 id 固定映射到项目 id：同一项目的文献总是进入同一个分组。 */
export function projectTabGroupId(projectId: string): string {
  return `proj:${projectId}`;
}
