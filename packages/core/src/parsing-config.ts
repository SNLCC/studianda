/**
 * 页面识别配置：本机 Tesseract OCR + MinerU 外部解析（在线精准解析 / 轻量解析）
 * + 模型视觉识别 + DeepSeek OCR（第五种，默认不选）。
 *
 * MinerU 端点固定为官方地址：在线精准解析 https://mineru.net/api/v4（需要 API Token），
 * 轻量解析 https://mineru.net/api/v1/agent（无需 Token）。
 * DeepSeek OCR 复用「模型服务」里 DeepSeek 服务商的 API Key（不新增密钥），
 * 端点由该服务商 Base URL 的 origin + /v1/tools/ocr 得到。
 * OCR 自己的 MinerU Token 存在 secrets.json 的 parsing.service_key。
 */
import type {
  ParsingCheckResult,
  ParsingConfigRecord,
  ParsingConfigUpdate,
  ParsingMode
} from '@studianda/shared';
import { isOcrLanguageCode, OCR_LANGUAGE_CATALOG, ocrLanguageStatus } from './ocr-languages.js';
import { isLocalOrLanHost } from './net-policy.js';
import { resolveTaskModel } from './model-providers.js';
import { deepSeekOcrMissingKeyMessage, findDeepSeekOcrProvider } from './deepseek-ocr.js';
import type { SecretStore } from './secrets.js';
import type { Store } from './store.js';

export const MINERU_ONLINE_BASE = 'https://mineru.net/api/v4';
export const MINERU_AGENT_BASE = 'https://mineru.net/api/v1/agent';

const MODES = new Set<ParsingMode>([
  'local',
  'mineru_online',
  'mineru_agent',
  'provider_vision',
  // 第五种：DeepSeek OCR，复用「模型服务」里的 DeepSeek API Key；默认不选（默认仍是 local）。
  'deepseek_ocr'
]);
const ONLINE_MODELS = new Set(['vlm', 'pipeline']);

export class ParsingConfigError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ParsingConfigError';
    this.status = status;
  }
}

/** 读取设置里的 ocr_langs JSON 数组；坏值/未知 code 一律丢弃（读取侧宽容）。 */
function readOcrLanguages(settings: Record<string, string>): string[] {
  const raw = settings['parsing.ocr_langs'];
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return [
      ...new Set(
        parsed
          .filter((value): value is string => typeof value === 'string')
          .map((value) => value.trim())
          .filter((value) => isOcrLanguageCode(value))
      )
    ];
  } catch {
    return [];
  }
}

function normalizeMode(value: string | undefined): ParsingMode {
  return value && MODES.has(value as ParsingMode) ? (value as ParsingMode) : 'local';
}

export function getParsingConfig(store: Store, secrets: SecretStore): ParsingConfigRecord {
  const settings = store.getSettings();
  const mode = normalizeMode(settings['parsing.mode']);
  const onlineModel = settings['parsing.mineru_online_model'];
  return {
    mode,
    mineru_online_model: onlineModel === 'pipeline' ? 'pipeline' : 'vlm',
    allow_remote: settings['parsing.allow_remote'] === 'true',
    auto_ocr: settings['parsing.auto_ocr'] === 'true',
    ocr_langs: readOcrLanguages(settings),
    has_key: Boolean(secrets.get('parsing.service_key')?.trim()),
    // 默认关闭：旧配置没有该键时按 false，行为与升级前一致。
    region_deepseek_ocr: settings['parsing.region_deepseek_ocr'] === 'true'
  };
}

export function saveParsingConfig(
  store: Store,
  secrets: SecretStore,
  input: ParsingConfigUpdate
): ParsingConfigRecord {
  const current = getParsingConfig(store, secrets);
  const mode = input.mode ?? current.mode;
  if (!MODES.has(mode)) throw new ParsingConfigError(400, '不支持的页面识别方式');
  const onlineModel = input.mineru_online_model ?? current.mineru_online_model;
  if (!ONLINE_MODELS.has(onlineModel)) {
    throw new ParsingConfigError(400, '不支持的在线解析模型');
  }

  const key = input.service_key?.trim() ?? '';
  if (key.length > 8192) throw new ParsingConfigError(400, '密钥过长');
  if (input.clear_service_key) {
    secrets.clear('parsing.service_key');
  } else if (key) {
    secrets.set('parsing.service_key', key);
  }
  const hasKey = Boolean(secrets.get('parsing.service_key')?.trim());
  if (mode === 'mineru_online' && !hasKey) {
    throw new ParsingConfigError(
      400,
      'MinerU 在线精准解析需要一个在 mineru.net 申请的 API Token（Bearer）。Token 只保存在本机并加密。若不想申请 Token，可以改选「MinerU 轻量解析」，它无需 Token。'
    );
  }
  const allowRemote = input.allow_remote ?? current.allow_remote;
  // 只有 MinerU 两种方式需要显式同意上传页面；模型视觉识别使用用户自己的服务商，
  // 选择该方式即为同意，不强制复用 mineru.net 的允许开关。
  if ((mode === 'mineru_online' || mode === 'mineru_agent') && !allowRemote) {
    throw new ParsingConfigError(403, '请先在识别设置中允许向 mineru.net 发送页面图像。');
  }

  let ocrLangs = current.ocr_langs ?? [];
  if (input.ocr_langs !== undefined) {
    if (!Array.isArray(input.ocr_langs)) {
      throw new ParsingConfigError(400, 'ocr_langs 必须是数组');
    }
    const normalized = [
      ...new Set(
        input.ocr_langs
          .filter((code): code is string => typeof code === 'string')
          .map((code) => code.trim())
          .filter(Boolean)
      )
    ];
    const unknown = normalized.filter((code) => !isOcrLanguageCode(code));
    if (unknown.length > 0) {
      throw new ParsingConfigError(
        400,
        `未知的 OCR 语言包：${unknown.join('、')}；可选：${OCR_LANGUAGE_CATALOG.map(
          (entry) => entry.code
        ).join('、')}`
      );
    }
    ocrLangs = normalized;
  }

  // 选区识别优先使用 DeepSeek OCR：独立开关，与整页识别方式无关；默认关闭。
  const regionDeepseekOcr = input.region_deepseek_ocr ?? current.region_deepseek_ocr;

  store.updateSettings({
    'parsing.mode': mode,
    'parsing.mineru_online_model': onlineModel,
    'parsing.allow_remote': allowRemote ? 'true' : 'false',
    'parsing.auto_ocr': (input.auto_ocr ?? current.auto_ocr) ? 'true' : 'false',
    'parsing.ocr_langs': JSON.stringify(ocrLangs),
    'parsing.region_deepseek_ocr': regionDeepseekOcr ? 'true' : 'false'
  });
  return getParsingConfig(store, secrets);
}

/** 请求前校验：外部解析必须允许远程发送；在线精准解析必须有 Token。 */
export function parsingConfigForUse(store: Store, secrets: SecretStore): ParsingConfigRecord {
  const config = getParsingConfig(store, secrets);
  // 用户自己的服务商（视觉模型 / DeepSeek OCR）选择该方式即为同意外发，不复用 mineru.net 的允许开关；
  // 缺少密钥时由具体识别函数给出可操作错误（请求前不额外拦截，避免设置页无法先保存再补 Key）。
  if (
    config.mode === 'local' ||
    config.mode === 'provider_vision' ||
    config.mode === 'deepseek_ocr'
  ) {
    return config;
  }
  if (!config.allow_remote) {
    throw new ParsingConfigError(403, '请先在识别设置中允许向 mineru.net 发送页面图像。');
  }
  if (config.mode === 'mineru_online' && !config.has_key) {
    throw new ParsingConfigError(400, 'MinerU 在线精准解析需要在识别设置里填写 API Token。');
  }
  return config;
}

/** 识别自检：只读本机语言包与配置状态，不发网络请求、不发送页面内容。 */
export function checkParsingService(store: Store, secrets: SecretStore): ParsingCheckResult {
  const config = getParsingConfig(store, secrets);
  if (config.mode === 'provider_vision') {
    const binding = resolveTaskModel(store.getSettings(), secrets, 'vision');
    let local = false;
    if (binding) {
      try {
        local = isLocalOrLanHost(new URL(binding.baseUrl).hostname);
      } catch {
        local = false;
      }
    }
    const ok = Boolean(binding && (binding.apiKey || local));
    return {
      mode: config.mode,
      url: binding?.baseUrl ?? '',
      tier: '公网',
      ok,
      message: !binding
        ? '模型视觉识别还没有指定视觉模型：请到「设置 → 模型服务 → 用途分配」为「图片识别」选择模型。'
        : ok
          ? '模型视觉识别可用：页面图像会发送给你配置的模型服务（' + binding.providerName + '/' + binding.modelId + '）。'
          : '模型视觉识别缺少 API Key：请到「设置 → 模型服务」为 ' + binding.providerName + ' 填写密钥。',
      detail: binding
        ? ['服务商：' + binding.providerName, '模型：' + binding.modelId]
        : ['未绑定视觉模型']
    };
  }
  if (config.mode === 'deepseek_ocr') {
    const provider = findDeepSeekOcrProvider(store, secrets);
    return {
      mode: config.mode,
      url: provider?.endpoint ?? 'https://api.deepseek.com/v1/tools/ocr',
      tier: '公网',
      ok: Boolean(provider),
      message: provider
        ? 'DeepSeek OCR 可用：整页识别时会把页面渲染图发送到你已配置的 DeepSeek 服务（api.deepseek.com），复用「模型服务」里的 DeepSeek API Key。'
        : deepSeekOcrMissingKeyMessage(),
      detail: provider
        ? ['服务商：' + provider.providerName, '接口：/v1/tools/ocr（text_recognition）']
        : ['未配置 DeepSeek API Key']
    };
  }
  if (config.mode === 'mineru_online') {
    const ok = config.allow_remote && Boolean(config.has_key);
    return {
      mode: config.mode,
      url: MINERU_ONLINE_BASE,
      tier: '公网',
      ok,
      message: ok
        ? 'MinerU 在线精准解析可用：Token 已保存；使用时会先把页面渲染成单页 PDF 再上传到 mineru.net。'
        : config.allow_remote
          ? 'MinerU 在线精准解析缺少 API Token：请在设置中填写 mineru.net 的 Token。'
          : 'MinerU 在线精准解析需要先允许向 mineru.net 发送页面图像。',
      detail: [
        `Token：${config.has_key ? '已保存' : '未保存'}`,
        `在线模型：${config.mineru_online_model}`
      ]
    };
  }
  if (config.mode === 'mineru_agent') {
    return {
      mode: config.mode,
      url: MINERU_AGENT_BASE,
      tier: '公网',
      ok: config.allow_remote,
      message: config.allow_remote
        ? 'MinerU 轻量解析可用：无需 Token，使用时会先把页面渲染成单页 PDF 再上传到 mineru.net。'
        : 'MinerU 轻量解析需要先允许向 mineru.net 发送页面图像。',
      detail: ['无需 Token']
    };
  }
  const status = ocrLanguageStatus(store);
  const missing = status.selected.filter(
    (code) => !status.packs.some((pack) => pack.code === code && pack.installed)
  );
  const ok = missing.length === 0;
  return {
    mode: 'local',
    url: '',
    tier: '本机',
    ok,
    message: ok
      ? '本机 Tesseract 识别可用：语言包已就绪，页面图像只在本机处理。'
      : `本机 Tesseract 缺少语言包：${missing.join('、')}；请在设置中下载后再使用。`,
    detail: status.packs
      .filter((pack) => status.selected.includes(pack.code))
      .map((pack) => `${pack.code}：${pack.installed ? '已安装' : '未安装'}`)
  };
}
