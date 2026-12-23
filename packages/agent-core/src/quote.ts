/** 归一化引文：NFKC + 小写 + 去空白/标点，避免 OCR 换行、全半角、标点差异导致误判。 */
export function normalizeQuote(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

function bigrams(value: string): Set<string> {
  const out = new Set<string>();
  for (let index = 0; index < value.length - 1; index += 1) out.add(value.slice(index, index + 2));
  return out;
}

/** 引文是否重叠：互相包含，或字符二元组 Jaccard ≥ 0.6。 */
export function quoteOverlaps(a: string, b: string): boolean {
  const left = normalizeQuote(a);
  const right = normalizeQuote(b);
  if (!left || !right) return false;
  if (left.includes(right) || right.includes(left)) return true;
  const leftSet = bigrams(left);
  const rightSet = bigrams(right);
  if (leftSet.size === 0 || rightSet.size === 0) return false;
  let intersection = 0;
  for (const item of leftSet) if (rightSet.has(item)) intersection += 1;
  const union = leftSet.size + rightSet.size - intersection;
  return union > 0 && intersection / union >= 0.6;
}

export type Rect = [number, number, number, number];

/** 解析归一化矩形：支持 [[x0,y0,x1,y1]] 或 {x0,y0,x1,y1}。 */
export function parseRects(value: unknown): Rect[] {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    if (!value.trim()) return [];
    try { parsed = JSON.parse(value); } catch { return []; }
  }
  if (!Array.isArray(parsed)) return [];
  const out: Rect[] = [];
  for (const item of parsed) {
    if (Array.isArray(item) && item.length >= 4) {
      const nums = item.slice(0, 4).map(Number);
      if (nums.every((n) => Number.isFinite(n))) out.push([nums[0] as number, nums[1] as number, nums[2] as number, nums[3] as number]);
    } else if (item && typeof item === 'object') {
      const record = item as Record<string, unknown>;
      const nums = [record.x0, record.y0, record.x1, record.y1].map(Number);
      if (nums.every((n) => Number.isFinite(n))) out.push([nums[0] as number, nums[1] as number, nums[2] as number, nums[3] as number]);
    }
  }
  return out;
}

function area(rect: Rect): number {
  return Math.max(0, rect[2] - rect[0]) * Math.max(0, rect[3] - rect[1]);
}

function intersection(a: Rect, b: Rect): number {
  const x0 = Math.max(a[0], b[0]);
  const y0 = Math.max(a[1], b[1]);
  const x1 = Math.min(a[2], b[2]);
  const y1 = Math.min(a[3], b[3]);
  return Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
}

/** 任一 anchor 与 candidate 的 IoU ≥ threshold，或 candidate 中心落在 anchor 内。 */
export function rectsOverlap(anchorValue: unknown, candidateValue: unknown, threshold = 0.1): boolean {
  const anchors = parseRects(anchorValue);
  const candidates = parseRects(candidateValue);
  if (anchors.length === 0 || candidates.length === 0) return false;
  for (const anchor of anchors) {
    for (const candidate of candidates) {
      const overlap = intersection(anchor, candidate);
      if (overlap > 0) {
        const union = area(anchor) + area(candidate) - overlap;
        if (union > 0 && overlap / union >= threshold) return true;
        const cx = (candidate[0] + candidate[2]) / 2;
        const cy = (candidate[1] + candidate[3]) / 2;
        if (cx >= anchor[0] && cx <= anchor[2] && cy >= anchor[1] && cy <= anchor[3]) return true;
      }
    }
  }
  return false;
}
