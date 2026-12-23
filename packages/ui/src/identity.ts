import type { ContentOrigin } from '@studianda/shared';

/**
 * 笔记 / 批注的来源身份（纯展示与来源筛选用）。
 *
 * 只认 `origin === 'ai'` 为 Agent；缺失、'user' 以及运行时的未知值一律按用户（「我」）。
 * `agentName` 是条目自带、可自报的展示名：只做 trim 后拼到徽标里，
 * 不参与权限、真伪或来源筛选判断，也不影响任何数据操作。
 */

export type IdentityKind = 'user' | 'agent';

/** 来源筛选三态：全部 / 我的（用户来源）/ Agent（origin === 'ai'）。 */
export type IdentityFilter = 'all' | 'mine' | 'agent';

/** 可带来源信息的记录（NoteRecord / AnnotationRecord 都满足）。 */
export interface IdentityCarrier {
  origin?: ContentOrigin;
  agentName?: string;
}

/** `identityOf` 的结果：徽标文字、可访问性名称与悬浮说明。 */
export interface IdentityView {
  kind: IdentityKind;
  /** 归一化后的 Agent 名称（trim）；仅 kind === 'agent' 且提供了非空名称时有值。 */
  agentName: string;
  /** 徽标显示文字：'我' / 'Agent' / 'Agent · 名字'。 */
  label: string;
  /** 可访问性名称（aria-label），与显示文字一致，避免只靠颜色/图标区分。 */
  ariaLabel: string;
  /** 悬浮说明；点名 agentName 由条目自报、仅作展示。 */
  title: string;
}

/**
 * 由 origin / agentName 得出身份视图。
 * - 只有 `origin === 'ai'` 才算 Agent，其余（含缺失与未知值）都算用户「我」；
 * - `agentName` 只展示：trim 后为空则显示「Agent」，否则「Agent · <名字>」。
 */
export function identityOf(
  origin: ContentOrigin | string | null | undefined,
  agentName?: string | null
): IdentityView {
  if (origin === 'ai') {
    const name = typeof agentName === 'string' ? agentName.trim() : '';
    const label = name ? `Agent · ${name}` : 'Agent';
    return {
      kind: 'agent',
      agentName: name,
      label,
      ariaLabel: label,
      title: name
        ? `来源：Agent（名称「${name}」由条目自报，仅作展示，不代表权限或真伪）`
        : '来源：Agent（AI 生成，条目未提供名称）'
    };
  }
  return {
    kind: 'user',
    agentName: '',
    label: '我',
    ariaLabel: '我',
    title: '来源：我（用户）'
  };
}

/** 归一化来源：仅 'ai' 归 Agent，其余（缺失 / 未知值）归用户。 */
export function identityKindOf(
  origin: ContentOrigin | string | null | undefined
): IdentityKind {
  return origin === 'ai' ? 'agent' : 'user';
}

/** 单条记录是否命中来源筛选（'all' 恒为 true）。 */
export function matchesIdentityFilter(
  source: Pick<IdentityCarrier, 'origin'> | null | undefined,
  filter: IdentityFilter
): boolean {
  if (filter === 'all') return true;
  const kind = identityKindOf(source?.origin);
  return filter === 'mine' ? kind === 'user' : kind === 'agent';
}

/**
 * 按来源筛选条目（只读过滤，返回新数组，不修改入参）。
 * `get` 默认把条目本身当作 `{ origin }`；嵌套结构可传 `(item) => item.note`。
 */
export function filterByIdentity<T>(
  items: readonly T[],
  filter: IdentityFilter,
  get: (item: T) => Pick<IdentityCarrier, 'origin'> | null | undefined = (item) =>
    item as Pick<IdentityCarrier, 'origin'> | null | undefined
): T[] {
  if (filter === 'all') return items.slice();
  return items.filter((item) => matchesIdentityFilter(get(item), filter));
}

/** 来源筛选把非空列表筛空时的提示文案。 */
export function identityEmptyText(filter: IdentityFilter, noun: string): string {
  if (filter === 'mine') return `没有「我的」${noun}。`;
  if (filter === 'agent') return `没有 Agent 来源的${noun}。`;
  return `还没有${noun}。`;
}
