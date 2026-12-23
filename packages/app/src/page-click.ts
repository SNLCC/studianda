/**
 * 阅读页点击归属判断。
 *
 * React portal 的事件按 **React 组件树** 冒泡，而不是按 DOM 树：批注查看浮层、
 * 批注编辑器、引用弹窗等挂在应用根下，但写在 `.kr-pdf-page` 的 JSX 里，所以点击
 * 浮层里的「关闭」也会冒泡到页面的 onClick。
 *
 * 页面的「点中区域批注」是按点击坐标命中几何矩形的（annotationAtPoint）：浮层
 * 常常正盖在批注上，关闭按钮的坐标也落在那块区域里，于是「关闭」被当成再点一次
 * 区域，批注浮层刚关又被打开。这里用 DOM 包含关系把页面外的点击挡掉：只有真正
 * 发生在页面 DOM（canvas / 文本层 / 高亮层等）内的点击才算点中页面。
 */
export function isPageDomClick(
  host: { contains(node: Node): boolean } | null | undefined,
  target: EventTarget | null
): boolean {
  if (!host || !target) return false;
  if (typeof Node === 'undefined' || !(target instanceof Node)) return false;
  return host.contains(target);
}
