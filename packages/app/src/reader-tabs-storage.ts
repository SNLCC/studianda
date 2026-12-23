import type { DocumentSummary } from '@studianda/shared';

/** 页签分组：浏览器式的彩色分组，名字与颜色随页签一起保存。 */
export interface ReaderTabGroup {
  id: string;
  name: string;
  /** #rrggbb；颜色可重复（手动改色允许与其它组相同）。 */
  color: string;
}

export interface ReaderTabRecord {
  id: string;
  document: DocumentSummary;
  /** 所属分组 id；null/缺省 = 未分组。 */
  groupId?: string | null;
}

export interface StoredReaderTabs {
  tabs: ReaderTabRecord[];
  activeId: string | null;
  groups: ReaderTabGroup[];
}

export const READER_TABS_STORAGE_KEY = 'studianda.reader.tabs';

const GROUP_COLOR = /^#[0-9a-fA-F]{6}$/;

/** 从本地缓存/资料库设置里解析分组；损坏条目直接丢弃，不阻塞页签恢复。 */
export function parseReaderTabGroups(value: unknown): ReaderTabGroup[] {
  if (!Array.isArray(value)) return [];
  const groups: ReaderTabGroup[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const record = item as { id?: unknown; name?: unknown; color?: unknown };
    const id = typeof record.id === 'string' ? record.id.trim() : '';
    const name = typeof record.name === 'string' ? record.name.trim().slice(0, 30) : '';
    const color = typeof record.color === 'string' ? record.color.trim() : '';
    if (!id || !name || !GROUP_COLOR.test(color) || seen.has(id)) continue;
    seen.add(id);
    groups.push({ id, name, color: color.toLowerCase() });
  }
  return groups;
}

function parseReaderTab(value: unknown): ReaderTabRecord | null {
  if (!value || typeof value !== 'object') return null;
  const tab = value as {
    id?: unknown;
    document?: unknown;
    groupId?: unknown;
  };
  if (typeof tab.id !== 'string' || !tab.id) return null;
  const document = tab.document as { id?: unknown } | null;
  if (!document || typeof document.id !== 'string') return null;
  const groupId = typeof tab.groupId === 'string' && tab.groupId.trim() ? tab.groupId : null;
  return {
    id: tab.id,
    document: tab.document as DocumentSummary,
    ...(groupId ? { groupId } : {})
  };
}

/** localStorage 里是否已经有页签缓存（含「已全部关闭」的空列表）。 */
export function hasStoredReaderTabs(): boolean {
  try {
    return window.localStorage.getItem(READER_TABS_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export function readStoredReaderTabs(): StoredReaderTabs {
  try {
    const raw = window.localStorage.getItem(READER_TABS_STORAGE_KEY);
    if (!raw) return { tabs: [], activeId: null, groups: [] };
    const parsed = JSON.parse(raw) as {
      tabs?: unknown;
      activeId?: unknown;
      groups?: unknown;
    };
    const tabs = Array.isArray(parsed.tabs)
      ? parsed.tabs
          .map(parseReaderTab)
          .filter((tab): tab is ReaderTabRecord => Boolean(tab))
      : [];
    const activeId =
      typeof parsed.activeId === 'string' && tabs.some((tab) => tab.id === parsed.activeId)
        ? parsed.activeId
        : null;
    return { tabs, activeId, groups: parseReaderTabGroups(parsed.groups) };
  } catch {
    return { tabs: [], activeId: null, groups: [] };
  }
}

export function writeStoredReaderTabs(
  tabs: ReaderTabRecord[],
  activeId: string | null,
  groups: ReaderTabGroup[] = []
): void {
  try {
    window.localStorage.setItem(
      READER_TABS_STORAGE_KEY,
      JSON.stringify({ tabs, activeId, groups })
    );
  } catch {
    // 本地存储不可用时只保留当前会话。
  }
}
