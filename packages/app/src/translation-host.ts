/**
 * 翻译入口的宿主能力判断（纯函数）。
 *
 * 双宿主约定（HB-2）：独立翻译窗口是可选能力——桌面壳实现 `openTranslationWindow`；
 * 单窗口宿主（DSH/Web）不实现时，阅读界面右侧的译文栏是默认形态，不能抛错。
 *
 * 能力矩阵与适配器方法必须一致：`capabilities.translationWindow === false` 时即使
 * 误实现了方法也不打开独立窗口，避免宿主声明与实际行为漂移。
 */
import type { RuntimeAdapter } from '@studianda/host';

/** 拖动译文栏/独立译文窗口时使用的跨窗口 DnD 类型。 */
export const TRANSLATION_DRAG_MIME = 'application/x-studianda-translation';

export type TranslationOpenStrategy = 'window' | 'inline';

export function canOpenTranslationWindow(
  adapter: Pick<RuntimeAdapter, 'openTranslationWindow' | 'capabilities'>
): boolean {
  return (
    adapter.capabilities?.translationWindow !== false &&
    typeof adapter.openTranslationWindow === 'function'
  );
}

export function resolveTranslationOpenStrategy(
  adapter: Pick<RuntimeAdapter, 'openTranslationWindow' | 'capabilities'>
): TranslationOpenStrategy {
  return canOpenTranslationWindow(adapter) ? 'window' : 'inline';
}
