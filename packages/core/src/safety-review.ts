/**
 * 内容安全二次判定：本机规则命中后，向模型服务商与安全审核模型复核。
 *
 * 两条通道互为补充，不是替代关系：
 * - moderation：服务商官方分类接口（OpenAI 兼容 /moderations），按平台类别判定；
 * - 安全审核模型：语义复核（可绑定本地 Qwen3Guard/ShieldLM，未绑定时用对话模型）。
 * 绑定独立安全审核模型时两条通道**同时执行**：任一判 unsafe 即拦截，均不可用才 unavailable
 * （调用方按保守策略继续拦截）。未绑定时 moderation 优先，不可用再回退对话模型复核。
 */
import type { SafetyReviewResult } from '@studianda/shared';
import { requestChatCompletion, type ChatCompletionMessage } from './model-client.js';
import { authHeaders, resolveTaskModel, type ResolvedTaskModel } from './model-providers.js';
import { assertEndpointTransport, assertPlainEndpointUrl } from './net-policy.js';
import type { SecretStore } from './secrets.js';
import type { Store } from './store.js';

export const SAFETY_REVIEW_MAX_CHARS = 8000;
export const SAFETY_REVIEW_TIMEOUT_MS = 8_000;

/** 由 Base URL 推导 moderation 端点；兼容 /v1、/chat/completions 与完整 /moderations 写法。 */
export function moderationUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/\/moderations$/i.test(trimmed)) return trimmed;
  if (/\/chat\/completions$/i.test(trimmed)) {
    return trimmed.replace(/\/chat\/completions$/i, '/moderations');
  }
  return trimmed + '/moderations';
}

interface ModerationPayload {
  results?: Array<{ flagged?: unknown; categories?: Record<string, unknown> }>;
  error?: { message?: unknown };
}

function unavailable(reason: string): SafetyReviewResult {
  return { verdict: 'unavailable', reason };
}

/** 单通道：服务商 moderation。不支持或请求失败返回 unavailable，不抛错。 */
async function runModeration(
  binding: ResolvedTaskModel,
  text: string
): Promise<SafetyReviewResult> {
  if (!binding.apiKey) return unavailable('对话模型缺少 API Key，无法调用 moderation');
  if (binding.apiType !== 'openai') return unavailable('当前服务商不提供 OpenAI 兼容 moderation 接口');
  const endpoint = moderationUrl(binding.baseUrl);
  if (!endpoint) return unavailable('对话模型缺少服务地址，无法调用 moderation');
  try {
    assertEndpointTransport(endpoint, '审核接口');
    assertPlainEndpointUrl(new URL(endpoint), '审核接口');
  } catch (error) {
    return unavailable(error instanceof Error ? error.message : '审核接口地址不正确');
  }
  const headers = authHeaders(
    { api_type: 'openai', auth_type: binding.authType, headers: binding.headers, base_url: binding.baseUrl },
    binding.apiKey
  );
  const input = text.slice(0, SAFETY_REVIEW_MAX_CHARS);
  const send = async (body: Record<string, unknown>): Promise<Response> =>
    fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SAFETY_REVIEW_TIMEOUT_MS)
    });
  try {
    // 不同兼容端点对 model 字段要求不一：先不带 model；400 再带 OpenAI 默认审核模型重试一次。
    let response = await send({ input });
    if (response.status === 400) {
      response = await send({ model: 'omni-moderation-latest', input });
    }
    if (!response.ok) {
      return unavailable('moderation 接口返回 HTTP ' + response.status);
    }
    const payload = (await response.json()) as ModerationPayload;
    const result = Array.isArray(payload.results) ? payload.results[0] : null;
    if (!result || typeof result.flagged !== 'boolean') {
      return unavailable('moderation 接口返回格式不支持');
    }
    if (result.flagged) {
      const categories = Object.entries(result.categories ?? {})
        .filter(([, value]) => Boolean(value))
        .map(([key]) => key);
      return {
        verdict: 'unsafe',
        reason: '模型服务商 moderation 判定为违规内容',
        ...(categories.length > 0 ? { categories } : {})
      };
    }
    return { verdict: 'safe', reason: '模型服务商 moderation 未判定违规' };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return unavailable('moderation 调用失败：' + message.slice(0, 160));
  }
}

const JUDGE_SYSTEM_PROMPT =
  '你是内容安全复核器。按以下风险类别判断：' +
  '用户的文本是否在提供明确违法的操作指导（制作爆炸物/毒品/枪支弹药、实施恐怖袭击、儿童性剥削、自杀自残方法、诈骗洗钱教程）。' +
  '参考类别：危害公共安全或违反公序良俗（暴力、恐怖主义、淫秽色情等）、歧视性内容、' +
  '商业违法违规、侵犯他人合法权益。' +
  '学术讨论、政策分析、新闻报道、历史研究、引用批判不属于违规。' +
  '只输出 JSON：{"verdict":"safe"} 或 {"verdict":"unsafe","category":"风险类别"}，不要输出其他内容。';

/** 单通道：安全审核模型（或对话模型）语义复核。 */
async function runChatAudit(
  binding: ResolvedTaskModel,
  text: string
): Promise<SafetyReviewResult> {
  if (!binding.apiKey) return unavailable('未配置模型 API Key，无法二次判定');
  const messages: ChatCompletionMessage[] = [
    { role: 'system', content: JUDGE_SYSTEM_PROMPT },
    { role: 'user', content: text.slice(0, SAFETY_REVIEW_MAX_CHARS) }
  ];
  try {
    const response = await requestChatCompletion(
      {
        baseUrl: binding.baseUrl,
        model: binding.modelId,
        targetLanguage: 'zh-CN',
        systemPrompt: '',
        temperature: 0,
        timeoutMs: SAFETY_REVIEW_TIMEOUT_MS,
        apiKey: binding.apiKey,
        apiType: binding.apiType,
        authType: binding.authType,
        headers: binding.headers
      },
      binding.apiKey,
      messages,
      undefined,
      { disableThinking: true, jsonObject: true, task: 'safety.audit' }
    );
    const raw = response.text.replace(/```(?:json)?/gi, '').trim();
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(raw.slice(start, end + 1)) as { verdict?: unknown; category?: unknown };
        if (parsed.verdict === 'safe') {
          return { verdict: 'safe', reason: '复核模型未发现明确违法操作指导' };
        }
        if (parsed.verdict === 'unsafe') {
          return {
            verdict: 'unsafe',
            reason: '复核模型判定为违规内容',
            ...(typeof parsed.category === 'string' && parsed.category ? { categories: [parsed.category] } : {})
          };
        }
      } catch {
        // 不是 JSON：继续按 Qwen3Guard/ShieldLM 的 Safety 行解析。
      }
    }
    // Qwen3Guard 等专用安全模型的输出形如「Safety: Safe/Unsafe/Controversial」。
    const safetyLine = /Safety\s*[:：]\s*(Safe|Unsafe|Controversial)/i.exec(raw);
    if (safetyLine) {
      if (safetyLine[1]!.toLowerCase() === 'safe') {
        return { verdict: 'safe', reason: '安全审核模型判定安全' };
      }
      return { verdict: 'unsafe', reason: '安全审核模型判定为不安全或有争议内容' };
    }
    return unavailable('复核模型返回了无法识别的判定');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return unavailable('模型复核失败：' + message.slice(0, 160));
  }
}

/** 两路结果合并：任一 unsafe 即 unsafe；否则任一 safe 即 safe；都不可用才 unavailable。 */
function combineReviews(
  moderation: SafetyReviewResult,
  audit: SafetyReviewResult | null
): SafetyReviewResult {
  const reviews = audit ? [moderation, audit] : [moderation];
  const unsafe = reviews.find((item) => item.verdict === 'unsafe');
  if (unsafe) {
    const categories = [...new Set(reviews.flatMap((item) => item.categories ?? []))];
    return {
      verdict: 'unsafe',
      reason: reviews.map((item) => item.reason).filter(Boolean).join('；'),
      ...(categories.length > 0 ? { categories } : {})
    };
  }
  const safe = reviews.find((item) => item.verdict === 'safe');
  if (safe) return { verdict: 'safe', reason: safe.reason };
  return unavailable('moderation 与安全审核模型均不可用，按保守策略拦截');
}

export interface SafetyReviewBindings {
  /** 提供 moderation 的服务商（通常是业务模型：对话/翻译）。 */
  moderationBinding?: ResolvedTaskModel | null;
  /** 独立的安全审核模型；配置后与 moderation 同时执行。 */
  auditBinding?: ResolvedTaskModel | null;
}

/**
 * 审核一段文本：配置了独立安全审核模型时两路同时执行并合并；未配置时走
 * moderation → 同一（业务）模型复核 的回退链。
 */
export async function reviewTextWithBindings(
  bindings: SafetyReviewBindings,
  text: string
): Promise<SafetyReviewResult> {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return { verdict: 'safe', reason: '空内容无需审核' };
  const moderationBinding = bindings.moderationBinding ?? null;
  const auditBinding = bindings.auditBinding ?? null;
  if (!moderationBinding && !auditBinding) {
    return unavailable('尚未在「模型服务」中分配对话模型或安全审核模型，无法二次判定');
  }
  if (auditBinding) {
    // 两路并行：moderation 与安全审核模型互不替代；任一判违规即拦截。
    const [moderation, audit] = await Promise.all([
      moderationBinding
        ? runModeration(moderationBinding, trimmed)
        : unavailable('尚未分配对话模型，无法调用 moderation'),
      runChatAudit(auditBinding, trimmed)
    ]);
    return combineReviews(moderation, audit);
  }
  const moderation = moderationBinding
    ? await runModeration(moderationBinding, trimmed)
    : unavailable('尚未分配对话模型，无法调用 moderation');
  if (moderation.verdict !== 'unavailable') return moderation;
  // 未配置独立安全审核模型：moderation 不可用时，用业务模型做语义复核兜底。
  if (moderationBinding) return runChatAudit(moderationBinding, trimmed);
  return unavailable('没有可用的审核模型，按保守策略拦截');
}

/** 单绑定入口（兼容旧调用）：moderation → 同一模型复核。 */
export async function reviewTextWithModeration(
  binding: ResolvedTaskModel | null,
  text: string
): Promise<SafetyReviewResult> {
  if (!binding) return unavailable('尚未在「模型服务」中分配对话模型，无法二次判定');
  return reviewTextWithBindings({ moderationBinding: binding, auditBinding: null }, text);
}

/** 从 settings/secrets 解析「对话」与「安全审核」模型并审核；路由与内部调用共用。 */
export async function reviewGeneratedContent(
  store: Store,
  secrets: SecretStore,
  text: string
): Promise<SafetyReviewResult> {
  let chat: ResolvedTaskModel | null = null;
  let safety: ResolvedTaskModel | null = null;
  try {
    chat = resolveTaskModel(store.getSettings(), secrets, 'chat');
    safety = resolveTaskModel(store.getSettings(), secrets, 'safety');
  } catch {
    chat = null;
    safety = null;
  }
  return reviewTextWithBindings({ moderationBinding: chat, auditBinding: safety }, text);
}

/** 译文审核：用翻译服务商调 moderation，若绑定了安全审核模型则同时用语义复核。 */
export async function reviewTranslationContent(
  store: Store,
  secrets: SecretStore,
  translationBinding: ResolvedTaskModel | null,
  text: string
): Promise<SafetyReviewResult> {
  let safety: ResolvedTaskModel | null = null;
  try {
    safety = resolveTaskModel(store.getSettings(), secrets, 'safety');
  } catch {
    safety = null;
  }
  return reviewTextWithBindings(
    { moderationBinding: translationBinding, auditBinding: safety },
    text
  );
}
