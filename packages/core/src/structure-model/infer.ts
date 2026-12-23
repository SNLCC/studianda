import type { SecretStore } from '../secrets.js';
import type { Store } from '../store.js';
import { requestChatCompletion } from '../model-client.js';
import { resolveTaskModel } from '../model-providers.js';

/**
 * 结构拆解用的模型调用：**复用「对话」用途的绑定**（决策 D7，不新增用途）。
 *
 * 为什么单独写一层而不是复用 agent-routes 的 computeCompletion：
 * 那个函数的用途是"阅读问答/摘要"，提示词与预算都固定在里面；拆解需要自带 system prompt、
 * 更长输出与 jsonObject 开关，硬塞会让两边都不好改。取模型绑定的写法保持一致。
 */

export type InferFn = (system: string, user: string, options?: InferOptions) => Promise<string>;

export interface InferOptions {
  /** 端点确认支持 json_object 时才置 true；其余端点靠解析自愈兜。 */
  jsonObject?: boolean;
  maxTokens?: number;
}

export function createModelInfer(store: Store, secrets: SecretStore): (system: string, user: string, options?: InferOptions) => Promise<string> {
  return async (system, user, options = {}) => {
    const binding = resolveTaskModel(store.getSettings(), secrets, 'chat');
    if (!binding) {
      throw new Error('尚未指定对话模型：请到「设置 → 模型服务 → 用途分配」为「对话」选择一个模型');
    }
    const result = await requestChatCompletion(
      {
        baseUrl: binding.baseUrl,
        model: binding.modelId,
        targetLanguage: '',
        systemPrompt: '',
        temperature: 0.2,
        timeoutMs: 180_000,
        apiKey: binding.apiKey,
        apiType: binding.apiType,
        authType: binding.authType,
        headers: binding.headers
      },
      binding.apiKey,
      [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ],
      undefined,
      {
        // 非对话的机器调用：DeepSeek 端点上显式关思考，省时间也少废话。
        disableThinking: true,
        jsonObject: options.jsonObject,
        task: 'agent.structure'
      }
    );
    return result.text;
  };
}
