import type { TypesetProfile, WordAddinDocumentFormatSnapshot } from '@studianda/shared';
import { typesetProfileDiffRows } from '@studianda/shared';

export type { TypesetDiffRow } from '@studianda/shared';

/**
 * App 面板用的差异对比（逻辑在 shared，Core 的待执行队列也用同一份，
 * 避免「面板里看到的」和「Word 弹窗里看到的」不一致）。
 */
export function profileDiffRows(
  current: WordAddinDocumentFormatSnapshot | undefined,
  profile: TypesetProfile
): ReturnType<typeof typesetProfileDiffRows> {
  return typesetProfileDiffRows(current, profile);
}
