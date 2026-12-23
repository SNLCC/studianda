/**
 * 快捷键默认值（单一来源）：设置页与标题栏帮助弹层共用，避免两处列表漂移。
 *
 * key 是设置项（`shortcut.*`），fallback 是未配置时的默认键位。
 */
export interface ShortcutField {
  key: string;
  label: string;
  fallback: string;
}

export const SHORTCUT_FIELDS: ShortcutField[] = [
  { key: 'shortcut.prevPage', label: '上一页', fallback: 'PageUp' },
  { key: 'shortcut.nextPage', label: '下一页', fallback: 'PageDown' },
  { key: 'shortcut.zoomIn', label: '放大文献', fallback: 'Ctrl+=' },
  { key: 'shortcut.zoomOut', label: '缩小文献', fallback: 'Ctrl+-' },
  { key: 'shortcut.fitWidth', label: '适合宽度', fallback: 'Ctrl+0' },
  { key: 'shortcut.ocrBox', label: '区域框选识别', fallback: 'Ctrl+Shift+O' },
  // 不用 Ctrl+Shift+I：Electron 默认菜单把该组合分配给开发者工具（打包版也生效）。
  { key: 'shortcut.captureIdea', label: '记录灵感', fallback: 'Ctrl+Shift+N' },
  { key: 'shortcut.stop', label: '取消区域框选 / 区域识别', fallback: 'Escape' },
  { key: 'shortcut.toggleSidebar', label: '显示或隐藏参考面板面板', fallback: 'Ctrl+Shift+L' }
];
