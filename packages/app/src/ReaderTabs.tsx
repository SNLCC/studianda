/**
 * 浏览器式阅读页签：主页（工作台/文献库）是固定页签，打开过的文献各自一个页签。
 * 只负责展示与切换；打开/关闭/激活/分组/排序的逻辑由 Workspace 管理。
 *
 * 页签交互：
 * - 拖拽排序（页签栏内拖动）；
 * - 拖到页签栏外但仍在窗口内 → 由宿主弹出成独立窗口；
 * - 拖出窗口 → 宿主判断落在别的窗口就并入，否则新开独立窗口；
 * - 右键菜单：移到新窗口、分组（新建/加入已有分组/移出）、关闭；
 * - 分组以颜色 + 名称显示在页签栏，点分组名可改颜色。
 */
import { onHostKeyDown } from '@studianda/ui';
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type JSX,
  type MouseEvent as ReactMouseEvent
} from 'react';
import type { DocumentSummary } from '@studianda/shared';
import { TAB_GROUP_COLORS } from './reader-tab-groups.js';
import type { ReaderTabGroup, ReaderTabRecord } from './reader-tabs-storage.js';

export interface ReaderTabsProps {
  tabs: ReaderTabRecord[];
  /** 页签分组定义；分组颜色/名称由 Workspace 持久化。 */
  groups?: ReaderTabGroup[];
  /** 当前激活的文献 id；null = 主页（工作台/文献库），不在读某篇文献。 */
  activeId: string | null;
  /** 主页页签是否处于激活状态（当前实现为「没有选中文献」）。 */
  homeActive?: boolean;
  /** 页签下方内容区的底色：文献库与阅读页不同，激活页要与之融合。 */
  surface?: 'library' | 'reader';
  /** 是否显示固定主页页签；独立文献窗口里没有主页。 */
  showHome?: boolean;
  /** 是否支持把文献页签弹出为独立窗口（宿主没有多窗口能力时为 false）。 */
  canPopOut?: boolean;
  onHome(): void;
  onActivate(id: string): void;
  onClose(id: string): void;
  /** 右键菜单：把文献关联到项目（由 Workspace 弹项目选择）。 */
  onAssociateProject?(document: DocumentSummary): void;
  /** 右键菜单：移到独立窗口。 */
  onPopOut?(id: string): void;
  /** 拖动排序：insertIndex 是原数组里的插入位置（0..tabs.length）。 */
  onReorder?(id: string, insertIndex: number): void;
  /** 拖到页签栏外（content）或拖出窗口（outside）后交给宿主处理；point 为松手处的屏幕坐标。 */
  onDropTab?(id: string, mode: 'content' | 'outside', point?: { x: number; y: number }): void;
  /** 加入分组 / 移出分组（groupId=null）。 */
  onGroupChange?(id: string, groupId: string | null): void;
  /** 新建分组：由 Workspace 弹窗输入名称。 */
  onRequestNewGroup?(id: string): void;
  /** 修改分组颜色（允许与其它组同色）。 */
  onGroupColorChange?(groupId: string, color: string): void;
  /** 删除分组：组内页签移出分组（不关闭）。 */
  onDeleteGroup?(groupId: string): void;
  /** 有页签正从别的窗口拖过来（多窗口宿主会广播这个状态）。 */
  peerTabDragActive?: boolean;
  /** 页签开始拖动：宿主据此建立跨窗口拖动会话。 */
  onTabDragStart?(id: string): void;
  /** 页签拖动结束（放置/取消）。 */
  onTabDragEnd?(): void;
  /** 目标窗口在内容上松开拖来的页签：交给宿主执行合并。 */
  onAcceptDroppedTab?(): void;
  /** 整扇窗口合并提示：source=可并入目标窗口；target=本窗口将接收另一扇窗口的页签。 */
  windowMergeHintRole?: 'source' | 'target' | null;
  /** 上报页签栏在窗口内容中的位置（宿主判断两扇窗口页签栏是否靠近）。 */
  onTabBarRectChange?(rect: { x: number; y: number; width: number; height: number } | null): void;
}

interface TabMenuState {
  id: string;
  x: number;
  y: number;
}

interface GroupColorMenuState {
  groupId: string;
  x: number;
  y: number;
}

/** 跨窗口拖页签用的私有 MIME：目标窗口据此显示可放置提示并允许 drop。 */
export const TAB_DRAG_MIME = 'application/x-studianda-tab';

const MENU_WIDTH = 186;
const MENU_HEIGHT = 150;
const SUBMENU_WIDTH = 188;
const SUBMENU_HEIGHT = 220;
const DRAG_OUT_THRESHOLD = 8;

function clampMenuX(x: number, width: number): number {
  return Math.max(4, Math.min(x, window.innerWidth - width - 8));
}

function clampMenuY(y: number, height: number): number {
  return Math.max(4, Math.min(y, window.innerHeight - height - 8));
}

export function ReaderTabs({
  tabs,
  groups = [],
  activeId,
  homeActive = activeId === null,
  surface = 'reader',
  showHome = true,
  canPopOut = false,
  onHome,
  onActivate,
  onClose,
  onAssociateProject,
  onPopOut,
  onReorder,
  onDropTab,
  onGroupChange,
  onRequestNewGroup,
  onGroupColorChange,
  onDeleteGroup,
  peerTabDragActive = false,
  onTabDragStart,
  onTabDragEnd,
  onAcceptDroppedTab,
  windowMergeHintRole = null,
  onTabBarRectChange
}: ReaderTabsProps): JSX.Element {
  const [menu, setMenu] = useState<TabMenuState | null>(null);
  const [submenuOpen, setSubmenuOpen] = useState(false);
  const [groupColorMenu, setGroupColorMenu] = useState<GroupColorMenuState | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropX, setDropX] = useState<number | null>(null);
  /** 当前窗口收到了「拖来的页签」：显示可放置提示并允许 drop（改变禁止光标）。 */
  const [dropActive, setDropActive] = useState(false);
  const [dropOverTabStrip, setDropOverTabStrip] = useState(false);
  const [menuWidth, setMenuWidth] = useState(MENU_WIDTH);
  const [submenuTop, setSubmenuTop] = useState(0);
  const submenuCloseTimerRef = useRef<number | null>(null);
  const tabListRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const dropHintTimerRef = useRef<number | null>(null);
  const dragStartRef = useRef<{ id: string; x: number; y: number } | null>(null);
  const dropHandledRef = useRef(false);
  const canPopOutNow = canPopOut && Boolean(onPopOut);
  const canDropTabNow = Boolean(onDropTab);

  const closedMenu = menu !== null || groupColorMenu !== null;
  // 右键菜单/分组颜色面板：点空白处或 Esc 关闭（与其它弹层习惯一致）。
  useEffect(() => {
    if (!closedMenu) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          '.kr-reader-tabs__menu, .kr-reader-tabs__submenu, .kr-reader-tabs__group-menu'
        )
      ) {
        return;
      }
      setMenu(null);
      setSubmenuOpen(false);
      setGroupColorMenu(null);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    const removeKeyDown = onHostKeyDown((event) => {
      if (event.key !== 'Escape') return;
      setMenu(null);
      setSubmenuOpen(false);
      setGroupColorMenu(null);
    });
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      removeKeyDown();
    };
  }, [closedMenu]);

  // 跨窗口拖页签：目标窗口必须显式允许 drop 并设置 dropEffect='move'，
  // 否则系统显示禁止光标，用户会以为不能放到这扇窗口。
  useEffect(() => {
    const clearHint = (): void => {
      if (dropHintTimerRef.current) {
        window.clearTimeout(dropHintTimerRef.current);
        dropHintTimerRef.current = null;
      }
      setDropActive(false);
      setDropOverTabStrip(false);
    };
    const isTabDrag = (event: DragEvent): boolean => {
      if (peerTabDragActive) return true;
      const types = event.dataTransfer?.types;
      return Boolean(types && Array.from(types).includes(TAB_DRAG_MIME));
    };
    const onDragOver = (event: DragEvent): void => {
      if (!isTabDrag(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      const overTabStrip =
        event.target instanceof Element && Boolean(event.target.closest('.kr-reader-tabs'));
      setDropActive(true);
      setDropOverTabStrip(overTabStrip);
      if (dropHintTimerRef.current) window.clearTimeout(dropHintTimerRef.current);
      dropHintTimerRef.current = window.setTimeout(() => {
        dropHintTimerRef.current = null;
        setDropActive(false);
        setDropOverTabStrip(false);
      }, 900);
    };
    const onDrop = (event: DragEvent): void => {
      if (!isTabDrag(event)) return;
      event.preventDefault();
      // 目标窗口（本窗口不是拖动来源）在自己的内容上松开：交给宿主直接合并到本窗口。
      if (!dragStartRef.current) onAcceptDroppedTab?.();
      clearHint();
    };
    const onDragLeave = (event: DragEvent): void => {
      if (event.relatedTarget === null) clearHint();
    };
    const onDragEnd = (): void => clearHint();
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('dragend', onDragEnd);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('dragend', onDragEnd);
      clearHint();
    };
  }, [onAcceptDroppedTab, peerTabDragActive]);

  // 二级「分组」菜单贴着右键菜单右边缘展开；宽度用实际渲染宽度量，避免出现缝隙导致移不过去。
  useEffect(() => {
    if (!menu || !menuRef.current) return;
    setMenuWidth(menuRef.current.offsetWidth || MENU_WIDTH);
  }, [menu, submenuOpen]);

  // 上报页签栏矩形：窗口被拖动时主进程据此判断是否贴近另一窗口的页签栏。
  useEffect(() => {
    const element = tabListRef.current;
    if (!element) return undefined;
    const report = (): void => {
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        onTabBarRectChange?.({
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height
        });
      }
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    window.addEventListener('resize', report);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', report);
    };
  }, [onTabBarRectChange]);

  const groupById = new Map(groups.map((group) => [group.id, group]));

  const openMenu = (event: ReactMouseEvent<HTMLDivElement>, id: string): void => {
    event.preventDefault();
    event.stopPropagation();
    setGroupColorMenu(null);
    setSubmenuOpen(false);
    setMenu({
      id,
      x: clampMenuX(event.clientX, MENU_WIDTH),
      y: clampMenuY(event.clientY, MENU_HEIGHT)
    });
  };

  const closeMenu = (): void => {
    if (submenuCloseTimerRef.current) {
      window.clearTimeout(submenuCloseTimerRef.current);
      submenuCloseTimerRef.current = null;
    }
    setMenu(null);
    setSubmenuOpen(false);
  };

  /** 鼠标离开菜单后延迟收起二级菜单：给用户时间把鼠标移过去。 */
  const scheduleSubmenuClose = (): void => {
    if (submenuCloseTimerRef.current) window.clearTimeout(submenuCloseTimerRef.current);
    submenuCloseTimerRef.current = window.setTimeout(() => {
      submenuCloseTimerRef.current = null;
      setSubmenuOpen(false);
    }, 280);
  };

  const cancelSubmenuClose = (): void => {
    if (!submenuCloseTimerRef.current) return;
    window.clearTimeout(submenuCloseTimerRef.current);
    submenuCloseTimerRef.current = null;
  };

  const openSubmenuFrom = (element: HTMLElement): void => {
    cancelSubmenuClose();
    setSubmenuTop(element.offsetTop);
    setSubmenuOpen(true);
  };

  const openGroupColorMenu = (
    event: ReactMouseEvent<HTMLButtonElement>,
    group: ReaderTabGroup
  ): void => {
    event.preventDefault();
    event.stopPropagation();
    setMenu(null);
    setSubmenuOpen(false);
    setGroupColorMenu({
      groupId: group.id,
      x: clampMenuX(event.clientX, 208),
      y: clampMenuY(event.clientY, 118)
    });
  };

  /** 按鼠标横向位置算插入槽位：落在页签左半 → 该页签之前，右半 → 之后。 */
  const computeInsertIndex = (clientX: number): number => {
    const list = tabListRef.current;
    if (!list) return tabs.length;
    const items = [...list.querySelectorAll<HTMLElement>('[data-tab-index]')];
    for (const item of items) {
      const rect = item.getBoundingClientRect();
      if (clientX < rect.left + rect.width / 2) {
        return Number(item.dataset.tabIndex ?? tabs.length);
      }
    }
    return tabs.length;
  };

  /** 插入指示线的横向位置（相对页签栏）。 */
  const computeDropX = (insertIndex: number): number | null => {
    const list = tabListRef.current;
    if (!list) return null;
    const listRect = list.getBoundingClientRect();
    const items = [...list.querySelectorAll<HTMLElement>('[data-tab-index]')];
    if (insertIndex >= items.length) {
      const last = items[items.length - 1];
      if (!last) return 2;
      return last.getBoundingClientRect().right - listRect.left + list.scrollLeft - 1;
    }
    const target = items[insertIndex];
    if (!target) return null;
    return target.getBoundingClientRect().left - listRect.left + list.scrollLeft - 1;
  };

  const clearDragState = (): void => {
    dragStartRef.current = null;
    dropHandledRef.current = false;
    setDraggingId(null);
    setDropX(null);
    onTabDragEnd?.();
  };

  const handleDragStart = (event: ReactDragEvent<HTMLDivElement>, id: string): void => {
    dragStartRef.current = { id, x: event.screenX, y: event.screenY };
    dropHandledRef.current = false;
    setDraggingId(id);
    onTabDragStart?.(id);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', id);
      event.dataTransfer.setData(TAB_DRAG_MIME, id);
      // 跟手页签：原生拖拽影像换成「浮起来的页签」卡片。交给系统按鼠标实时移动，
      // 拖到窗口外或另一扇窗口时也一直跟着，和译文栏的拖拽手感一致。
      const tabElement = event.currentTarget as HTMLElement;
      const rect = tabElement.getBoundingClientRect();
      const offset = {
        x: Math.max(0, Math.min(rect.width, event.clientX - rect.left)),
        y: Math.max(0, Math.min(rect.height, event.clientY - rect.top))
      };
      const shadowPadding = 16;
      const wrapper = window.document.createElement('div');
      wrapper.style.cssText =
        'position:fixed;left:-20000px;top:0;pointer-events:none;padding:' +
        shadowPadding +
        'px;background:transparent;';
      const card = tabElement.cloneNode(true) as HTMLElement;
      card.style.cssText =
        'position:relative;display:flex;align-items:center;margin:0;' +
        'width:' +
        rect.width +
        'px;height:' +
        rect.height +
        'px;border-radius:9px;border:1px solid var(--kr-line);' +
        'background:var(--kr-paper-raised);overflow:hidden;' +
        'box-shadow:0 12px 26px rgba(55,42,22,.32),0 2px 6px rgba(55,42,22,.22);';
      wrapper.append(card);
      window.document.body.append(wrapper);
      event.dataTransfer.setDragImage(wrapper, offset.x + shadowPadding, offset.y + shadowPadding);
      window.setTimeout(() => wrapper.remove(), 0);
    }
  };

  const handleTabListDragOver = (event: ReactDragEvent<HTMLDivElement>): void => {
    if (!dragStartRef.current) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    setDropX(computeDropX(computeInsertIndex(event.clientX)));
  };

  const handleTabListDrop = (event: ReactDragEvent<HTMLDivElement>): void => {
    const drag = dragStartRef.current;
    if (!drag) return;
    event.preventDefault();
    event.stopPropagation();
    dropHandledRef.current = true;
    const index = computeInsertIndex(event.clientX);
    onReorder?.(drag.id, index);
    clearDragState();
  };

  const handleDragEnd = (event: ReactDragEvent<HTMLDivElement>, id: string): void => {
    const drag = dragStartRef.current;
    const handled = dropHandledRef.current;
    clearDragState();
    if (!drag || drag.id !== id || handled) return;
    const moved = Math.hypot(event.screenX - drag.x, event.screenY - drag.y);
    if (moved < DRAG_OUT_THRESHOLD) return;
    // 同一个窗口内、但拖到页签栏外：交给宿主弹出独立窗口。
    const element = window.document.elementFromPoint(event.clientX, event.clientY);
    if (element?.closest('.kr-reader-tabs')) {
      onReorder?.(id, computeInsertIndex(event.clientX));
      return;
    }
    const insideWindow =
      event.screenX >= window.screenX - 1 &&
      event.screenY >= window.screenY - 1 &&
      event.screenX <= window.screenX + window.outerWidth + 1 &&
      event.screenY <= window.screenY + window.outerHeight + 1;
    if (!canDropTabNow) return;
    onDropTab?.(id, insideWindow ? 'content' : 'outside', {
      x: event.screenX,
      y: event.screenY
    });
  };

  return (
    <>
      <div
        ref={tabListRef}
        className={`kr-reader-tabs kr-reader-tabs--${surface}${draggingId ? ' is-dragging-tab' : ''}${dropActive && !draggingId ? ' is-drop-target' : ''}${windowMergeHintRole === 'target' ? ' is-window-merge-target' : ''}`}
        role="tablist"
        aria-label="打开的文献"
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          const items = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              'button.kr-reader-tabs__label, button.kr-reader-tabs__home'
            )
          );
          if (items.length === 0) return;
          const index = items.indexOf(window.document.activeElement as HTMLElement);
          const delta = event.key === 'ArrowRight' ? 1 : -1;
          const next = items[(index + delta + items.length) % items.length];
          event.preventDefault();
          next?.focus();
        }}
        onDragOver={handleTabListDragOver}
        onDrop={handleTabListDrop}
      >
        {showHome ? (
          <button
            type="button"
            role="tab"
            aria-selected={homeActive}
            className={
              homeActive
                ? 'kr-reader-tabs__tab kr-reader-tabs__home is-active'
                : 'kr-reader-tabs__tab kr-reader-tabs__home'
            }
            onClick={onHome}
          >
            <span className="kr-reader-tabs__label">主页</span>
          </button>
        ) : null}
        {tabs.map((tab, index) => {
          const active = activeId === tab.id;
          const group = tab.groupId ? groupById.get(tab.groupId) ?? null : null;
          const previousGroupId = index > 0 ? tabs[index - 1]?.groupId ?? null : null;
          const startsGroup = Boolean(group && group.id !== previousGroupId);
          const highlight = active ? ' is-active' : '';
          const dragClass = draggingId === tab.id ? ' is-dragging' : '';
          const title = canPopOutNow
            ? `${tab.document.name}（右键可移到新窗口；拖到页签栏外可独立打开）`
            : `${tab.document.name}（拖动可调整顺序）`;
          const groupStyle = group
            ? ({ '--kr-tab-group-color': group.color } as CSSProperties)
            : undefined;
          return (
            <div className="kr-reader-tabs__item" key={tab.id} data-tab-index={index}>
              {startsGroup && group ? (
                <button
                  type="button"
                  className="kr-reader-tabs__group"
                  style={{ '--kr-tab-group-color': group.color } as CSSProperties}
                  title={`分组「${group.name}」：点击修改颜色或删除分组`}
                  aria-label={`分组 ${group.name}，点击修改颜色或删除分组`}
                  onClick={(event) => openGroupColorMenu(event, group)}
                  onContextMenu={(event) => openGroupColorMenu(event, group)}
                >
                  <span className="kr-reader-tabs__group-dot" />
                  <span className="kr-reader-tabs__group-name">{group.name}</span>
                </button>
              ) : null}
              <div
                role="tab"
                aria-selected={active}
                draggable
                data-group={group ? 'true' : undefined}
                className={`kr-reader-tabs__tab${highlight}${group ? ' is-grouped' : ''}${dragClass}`}
                style={groupStyle}
                title={title}
                onContextMenu={(event) => openMenu(event, tab.id)}
                onDragStart={(event) => handleDragStart(event, tab.id)}
                onDragEnd={(event) => handleDragEnd(event, tab.id)}
              >
                <button
                  type="button"
                  className="kr-reader-tabs__label"
                  draggable
                  onClick={() => onActivate(tab.id)}
                >
                  {tab.document.name}
                </button>
                <button
                  type="button"
                  className="kr-reader-tabs__close"
                  aria-label={`关闭 ${tab.document.name}`}
                  title="关闭页签"
                  onClick={(event) => {
                    event.stopPropagation();
                    onClose(tab.id);
                  }}
                >
                  ×
                </button>
              </div>
            </div>
          );
        })}
        {dropX != null && draggingId ? (
          <span className="kr-reader-tabs__drop-line" style={{ left: dropX }} aria-hidden="true" />
        ) : null}
      </div>
      {windowMergeHintRole ? (
        <div className="kr-window-merge-hint" role="status" aria-live="polite">
          {windowMergeHintRole === 'target'
            ? '松开鼠标：把整扇窗口的页签合并到此窗口'
            : '松开鼠标：把本窗口的页签合并到目标窗口'}
        </div>
      ) : null}
      {dropActive && !(draggingId && dropOverTabStrip) ? (
        <div className="kr-tab-drop-hint" role="status" aria-live="polite">
          <span className="kr-tab-drop-hint__dot" />
          {draggingId ? '松开鼠标：把页签拖出为独立窗口' : '松开鼠标：把页签并入此窗口'}
        </div>
      ) : null}
      {menu ? (
        <div
          ref={menuRef}
          className="kr-reader-tabs__menu"
          role="menu"
          aria-label="页签操作"
          style={{ left: menu.x, top: menu.y }}
          onMouseEnter={cancelSubmenuClose}
          onMouseLeave={scheduleSubmenuClose}
        >
          {canPopOutNow ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const id = menu.id;
                closeMenu();
                onPopOut?.(id);
              }}
            >
              移到新窗口
            </button>
          ) : null}
          {onGroupChange || onRequestNewGroup ? (
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={submenuOpen}
              className="kr-reader-tabs__menu-item--submenu"
              onMouseEnter={(event) => openSubmenuFrom(event.currentTarget)}
              onFocus={(event) => openSubmenuFrom(event.currentTarget)}
              onClick={(event) => openSubmenuFrom(event.currentTarget)}
            >
              分组
              <span aria-hidden="true">›</span>
            </button>
          ) : null}
          {onAssociateProject ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const tab = tabs.find((item) => item.id === menu.id);
                closeMenu();
                if (tab) onAssociateProject(tab.document);
              }}
            >
              关联到项目…
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const id = menu.id;
              closeMenu();
              onClose(id);
            }}
          >
            关闭页签
          </button>
          {submenuOpen ? (
            <div
              className="kr-reader-tabs__submenu"
              role="menu"
              aria-label="分组"
              style={{
                left:
                  menu.x + menuWidth + SUBMENU_WIDTH > window.innerWidth - 8
                    ? -(SUBMENU_WIDTH - 8)
                    : menuWidth - 2,
                top: submenuTop
              }}
              onMouseEnter={cancelSubmenuClose}
              onMouseLeave={scheduleSubmenuClose}
            >
              {onRequestNewGroup ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const id = menu.id;
                    closeMenu();
                    onRequestNewGroup(id);
                  }}
                >
                  新建分组…
                </button>
              ) : null}
              {groups.length > 0 ? <div className="kr-reader-tabs__menu-sep" /> : null}
              {groups.map((group) => (
                <button
                  type="button"
                  role="menuitem"
                  key={group.id}
                  onClick={() => {
                    const id = menu.id;
                    closeMenu();
                    onGroupChange?.(id, group.id);
                  }}
                >
                  <span
                    className="kr-reader-tabs__menu-dot"
                    style={{ background: group.color }}
                  />
                  {group.name}
                </button>
              ))}
              {menu && tabs.find((tab) => tab.id === menu.id)?.groupId ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const id = menu.id;
                    closeMenu();
                    onGroupChange?.(id, null);
                  }}
                >
                  移出分组
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {groupColorMenu ? (
        <div
          className="kr-reader-tabs__group-menu"
          role="menu"
          aria-label="分组颜色"
          style={{ left: groupColorMenu.x, top: groupColorMenu.y }}
        >
          <p>分组颜色</p>
          <div className="kr-reader-tabs__swatches">
            {TAB_GROUP_COLORS.map((color) => {
              const current =
                groups.find((group) => group.id === groupColorMenu.groupId)?.color === color;
              return (
                <button
                  type="button"
                  key={color}
                  className={current ? 'is-current' : ''}
                  style={{ background: color }}
                  aria-label={`分组颜色 ${color}`}
                  aria-pressed={current}
                  title={color}
                  onClick={() => {
                    onGroupColorChange?.(groupColorMenu.groupId, color);
                    setGroupColorMenu(null);
                  }}
                />
              );
            })}
          </div>
          {onDeleteGroup ? (
            <>
              <div className="kr-reader-tabs__menu-sep" />
              <button
                type="button"
                className="kr-reader-tabs__group-delete"
                onClick={() => {
                  const groupId = groupColorMenu.groupId;
                  setGroupColorMenu(null);
                  onDeleteGroup(groupId);
                }}
              >
                删除分组
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </>
  );
}