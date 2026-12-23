/** 联网搜索设置变更事件：设置页保存后通知问答页自动重连内置助手（PI）。 */
export const WEB_SEARCH_CONFIG_CHANGED_EVENT = 'studianda:web-search-config-changed';

export function notifyWebSearchConfigChanged(): void {
  try {
    window.dispatchEvent(new CustomEvent(WEB_SEARCH_CONFIG_CHANGED_EVENT));
  } catch { /* 非浏览器环境忽略 */ }
}
