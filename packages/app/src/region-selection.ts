/**
 * 框选区域 → 识别请求 / 提问上下文的纯函数。
 *
 * 有文字层的区域可以直接把 quote 交给阅读伙伴；扫描页没有文字层，必须先用区域
 * OCR 得到文字再提问。这里把两种入口共用的坐标换算与文本汇总收在一起，避免菜单
 * 与阅读器各写一份（跨页时少算一页会出现「框选了但没有识别」）。
 */

export interface RegionOcrRequest {
  page: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface RegionSelectionDraftLike {
  rects: number[][];
  /** 跨页框选的每页一段；只有跨页时存在。 */
  segments?: Array<{ page: number; rects: number[][] }>;
}

/** 把当前框选草稿换算成逐页的规范化 OCR 请求。 */
export function regionsFromSelectionDraft(
  draft: RegionSelectionDraftLike,
  fallbackPage: number
): RegionOcrRequest[] {
  const toRequest = (page: number, rect: number[] | undefined): RegionOcrRequest | null => {
    if (!Number.isFinite(page) || page < 1) return null;
    if (!rect || rect.length < 4) return null;
    const x0 = rect[0]!;
    const y0 = rect[1]!;
    const x1 = rect[2]!;
    const y1 = rect[3]!;
    if (!(x1 > x0 && y1 > y0)) return null;
    return { page, x0, y0, x1, y1 };
  };
  const segments = draft.segments && draft.segments.length > 0 ? draft.segments : null;
  if (segments) {
    return segments
      .map((segment) => toRequest(segment.page, segment.rects[0]))
      .filter((item): item is RegionOcrRequest => Boolean(item));
  }
  const single = toRequest(fallbackPage, draft.rects[0]);
  return single ? [single] : [];
}

export interface RegionOcrTextPart {
  page: number;
  text: string;
  textReflowed?: string;
}

export type SelectionQuestionRequest =
  | { kind: 'text'; quote: string }
  | { kind: 'region'; regions: RegionOcrRequest[] };

/**
 * 选区快捷菜单的「提问」动作：
 * - 有文字（选文，或框选区域命中文字层）直接以原文提问；
 * - 无文字层的框选区域返回待 OCR 的逐页请求，识别后再以识别文字提问；
 * - 既没有文字也不是框选区域（例如只剩样式操作的纯图形选区）不提供提问。
 */
export function selectionQuestionRequest(
  draft: RegionSelectionDraftLike & { quote: string; isRegion?: boolean },
  fallbackPage: number
): SelectionQuestionRequest | null {
  if (draft.quote) return { kind: 'text', quote: draft.quote };
  if (!draft.isRegion) return null;
  const regions = regionsFromSelectionDraft(draft, fallbackPage);
  return regions.length > 0 ? { kind: 'region', regions } : null;
}

/** 汇总逐页识别结果，作为阅读伙伴选文上下文；都为空时返回 null。 */
export function regionAskTextFromOcr(
  collected: readonly RegionOcrTextPart[]
): { page: number; text: string } | null {
  const parts = collected
    .map((item) => ({
      page: item.page,
      text: String(item.textReflowed || item.text || '').trim()
    }))
    .filter((item) => item.text.length > 0);
  if (parts.length === 0) return null;
  const multiPage = parts.length > 1;
  return {
    page: parts[0]!.page,
    text: parts
      .map((item) => (multiPage ? `【第 ${item.page} 页】\n${item.text}` : item.text))
      .join('\n\n')
  };
}
