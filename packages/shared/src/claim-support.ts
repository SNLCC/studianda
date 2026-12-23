/**
 * claim–quote 规则支持度（Phase 5.2，零 token）。
 *
 * 只做能本地判定的三件事：数字/名称是否出现在引文、否定方向是否冲突、字面重合度；
 * 判不了的返回 unknown，交给可选的 sampled judge（不默认调用模型）。
 */

export type ClaimSupportStatus = 'supported' | 'unsupported' | 'unknown';

export interface ClaimSupportCheck {
  status: ClaimSupportStatus;
  reasons: string[];
}

const NEGATION = /(不|没|无|未|非|并非|不是|不能|无法|禁止|without|not|no\b|never)/i;

function normalize(value: string): string {
  return String(value ?? '').replace(/\s+/g, '');
}

function bigrams(value: string): Set<string> {
  const grams = new Set<string>();
  for (let index = 0; index + 1 < value.length; index += 1) grams.add(value.slice(index, index + 2));
  return grams;
}

function dice(left: string, right: string): number {
  const a = bigrams(left);
  const b = bigrams(right);
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const gram of a) if (b.has(gram)) shared += 1;
  return (2 * shared) / (a.size + b.size);
}

function numbersIn(value: string): string[] {
  return value.match(/\d+(?:[.,]\d+)?%?/g) ?? [];
}

/** 检查引文能否在字面上支持这句断言；unknown 表示需要 judge/人工。 */
export function evaluateClaimSupport(claim: string, quote: string): ClaimSupportCheck {
  const claimText = String(claim ?? '').replace(/\[\[cite:[^\]]+\]\]/g, '').trim();
  const quoteText = String(quote ?? '').trim();
  const reasons: string[] = [];
  if (!claimText) return { status: 'unknown', reasons: ['断言为空'] };
  if (!quoteText) return { status: 'unsupported', reasons: ['引文为空'] };

  const normalizedClaim = normalize(claimText);
  const normalizedQuote = normalize(quoteText);
  if (normalizedQuote.includes(normalizedClaim) || normalizedClaim.includes(normalizedQuote)) {
    return { status: 'supported', reasons: ['引文与断言字面互相包含'] };
  }

  const claimNumbers = numbersIn(claimText);
  const quoteNumbers = numbersIn(quoteText);
  const quoteNumberSet = new Set(quoteNumbers);
  const missingNumbers = claimNumbers.filter((number) => !quoteNumberSet.has(number));
  if (missingNumbers.length > 0) {
    return { status: 'unsupported', reasons: ['数字未出现在引文：' + missingNumbers.join('、')] };
  }

  const claimLatin = (claimText.match(/[A-Za-z][A-Za-z0-9-]{2,}/g) ?? []).map((word) => word.toLowerCase());
  const missingNames = claimLatin.filter((word) => !normalizedQuote.toLowerCase().includes(word));
  if (missingNames.length > 0) {
    reasons.push('名称未出现在引文：' + missingNames.join('、'));
  }

  const claimNegated = NEGATION.test(claimText);
  const quoteNegated = NEGATION.test(quoteText);
  if (claimNegated !== quoteNegated) reasons.push('否定方向可能不一致');

  const overlap = dice(normalizedClaim, normalizedQuote);
  if (reasons.length === 0 && overlap >= 0.6) return { status: 'supported', reasons: ['字面重合度 ' + overlap.toFixed(2)] };
  if (overlap <= 0.1) return { status: 'unsupported', reasons: [...reasons, '字面重合度 ' + overlap.toFixed(2)] };
  return { status: 'unknown', reasons: [...reasons, '字面重合度 ' + overlap.toFixed(2)] };
}

export interface ClaimSupportItem { claim: string; quote: string }
export interface ClaimSupportJudgeResult { status: ClaimSupportStatus; reason: string }

/** sampled judge 的提示词（只用于规则判不了/高风险场景；默认不调用）。 */
export function buildClaimSupportJudgePrompt(items: ClaimSupportItem[]): { system: string; user: string } {
  return {
    system:
      '你是引用核验器。逐条判断「断言」是否被「引文」支持，只输出 JSON 数组：' +
      '[{"index":0,"status":"supported|unsupported|unknown","reason":"不超过30字"}]。' +
      '不要补充解释，不要输出其它内容。',
    user: items.map((item, index) => '#' + index + '\n断言：' + item.claim.slice(0, 400) + '\n引文：' + item.quote.slice(0, 600)).join('\n\n')
  };
}

/** 解析 judge 输出；缺失/非法条目返回 unknown，绝不默认通过。 */
export function parseClaimSupportJudgeResult(raw: unknown, count: number): Array<{ status: ClaimSupportStatus; reason: string }> {
  const result: Array<{ status: ClaimSupportStatus; reason: string }> = [];
  for (let index = 0; index < count; index += 1) result.push({ status: 'unknown', reason: 'judge 未返回该条' });
  if (typeof raw !== 'string') return result;
  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  if (start < 0 || end <= start) return result;
  let parsed: unknown;
  try { parsed = JSON.parse(raw.slice(start, end + 1)); } catch { return result; }
  if (!Array.isArray(parsed)) return result;
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const index = typeof record.index === 'number' ? Math.trunc(record.index) : -1;
    if (index < 0 || index >= count) continue;
    const status = record.status === 'supported' || record.status === 'unsupported' ? record.status : 'unknown';
    const reason = typeof record.reason === 'string' ? normalize(record.reason).slice(0, 60) : '';
    result[index] = { status, reason };
  }
  return result;
}
