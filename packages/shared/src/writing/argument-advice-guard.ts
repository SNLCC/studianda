import type { ArgumentAdviceLookup, ArgumentAdviceRoutePacket } from '../structure.js';

/**
 * G6 论证建议终答确定性守卫（前后端共用）：
 * - 只追加提示，不删除/改写模型正文；不调用模型，不做语义验证；
 * - 命中（matched:true）需标明路线出处与“套用属于 agent 推断、不是已证成结论”；
 * - 仅返回未匹配（matched:false）时需明说没有库内匹配/未匹配；
 * - 没有任何 advice 结果却声称本机论证库有路线时追加未核实提示。
 * 注意：这是启发式边界补丁，不是语义证明；权威来源仍为结构化建议卡。
 */
export interface ArgumentAdviceGuardResult {
  text: string;
  /** 实际追加的核验提示代码；空数组表示回答未触发确定性补丁。 */
  codes: string[];
}

const NO_MATCH_DISCLOSURE =
  /没有.{0,24}(?:合格|符合|匹配|可用|可推荐|合适).{0,8}路线|没有.{0,16}(?:合格|符合|合适|可用).{0,8}匹配|未匹配|无匹配|未命中|没有库内匹配|无库内匹配|尚未有.{0,12}(?:合格|可推荐).{0,6}路线|未找到.{0,16}(?:合格|匹配|符合).{0,8}路线|暂无.{0,10}(?:合格|可推荐|匹配).{0,8}路线|查不到.{0,10}(?:合格|合适|匹配).{0,8}路线|matched\s*[:=：]\s*false|no[\s_-]*eligible[\w-]*/i;
const TRANSFER_MARK =
  /agent\s*推断|迁移.{0,12}推断|套用.{0,12}推断|属于.{0,10}推断|非库内(?:的)?(?:结论|事实|模型)|推断性|不是已证成|我(?:们)?的?(?:迁移)?推断|以下.{0,8}(?:属于|是).{0,6}(?:我的)?推断/;
const UNVERIFIED_LIBRARY_CLAIM =
  /(?:本机)?论证库[^。\n]{0,16}(?:收录|包含|拥有|提供|推荐|给出)[^。\n]{0,14}(?:路线|簇|论证建议)|(?:根据|依据|来自|按)\s*(?:本机)?论证库[^。\n]{0,16}(?:路线|论证建议)|(?:本机)?论证库[^。\n]{0,10}(?:有|已有)[^。\n]{0,8}(?:可推荐|可用|合格)[^。\n]{0,8}(?:论证)?路线/;

function routeMentioned(text: string, packet: ArgumentAdviceRoutePacket): boolean {
  return text.includes(packet.routeId) || text.includes(packet.name) || text.includes(`v${packet.version}`);
}

export function guardArgumentAdviceReply(
  text: string,
  lookups: readonly ArgumentAdviceLookup[]
): ArgumentAdviceGuardResult {
  const original = String(text ?? '');
  const additions: string[] = [];
  const codes: string[] = [];
  const matched = lookups.filter((item): item is Extract<ArgumentAdviceLookup, { matched: true }> => item.matched === true);
  const hasNoMatch = lookups.some((item) => item.matched === false);

  if (matched.length > 0) {
    const missingRoute = matched.filter((item) => !routeMentioned(original, item.route));
    if (missingRoute.length > 0) {
      codes.push('advice_route_reference_missing');
      additions.push(
        `【论证建议核验】本轮结构工具返回了路线${missingRoute
          .map((item) => `「${item.route.name}」（${item.route.routeId} · v${item.route.version}）`)
          .join('、')}，但回答正文未标明其出处；请以下方论证建议卡为准。`
      );
    }
    if (!TRANSFER_MARK.test(original)) {
      codes.push('advice_transfer_notice_added');
      additions.push('【论证建议核验】把库内路线/簇套用到你的具体话题属于 agent 推断，不是库内已证成的结论；请以下方论证建议卡为准。');
    }
  } else if (hasNoMatch && !NO_MATCH_DISCLOSURE.test(original)) {
    codes.push('advice_no_match_notice');
    additions.push(
      '【论证建议核验】structure.advice 返回未匹配：本机论证库当前没有符合门槛的路线。若上文出现库内路线、簇、实例或引文，均不是来自本机论证库；请按“非库内模型”的一般论证常识处理，并以下方未匹配提示卡为准。'
    );
  } else if (lookups.length === 0 && UNVERIFIED_LIBRARY_CLAIM.test(original)) {
    codes.push('advice_unverified_library_claim');
    additions.push(
      '【论证建议核验】本轮没有收到可核验的 structure.advice 结果；上文若声称来自本机论证库的论证路线，请勿采信。库内论证建议只能在调用 structure.advice 后按其返回结果引用。'
    );
  }
  if (additions.length === 0) return { text: original, codes: [] };
  return { text: `${original.trimEnd()}\n\n> ${additions.join('\n>\n> ')}`, codes: [...new Set(codes)] };
}
