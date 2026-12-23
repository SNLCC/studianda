/**
 * 更新下载渠道：纯函数，渠道是**数据**，不是散落在界面里的硬编码按钮。
 */
import { UPDATE_PAGE_URL } from '@studianda/shared';

/** 一个可展示的下载渠道。 */
export interface UpdateChannel {
  id: string;
  name: string;
  hint: string;
  actionLabel: string;
  url: string;
  /** 网盘提取码；没有就不显示复制按钮。 */
  passcode?: string;
  /** 是否为国内推荐渠道（中文环境排前）。 */
  domesticRecommended?: boolean;
}

/** 维护者/宿主注入的国内渠道输入（会被校验，非法项直接丢弃）。 */
export interface DomesticUpdateChannelInput {
  id: string;
  name: string;
  url: string;
  hint?: string;
  actionLabel?: string;
  passcode?: string;
}

/** 构建时环境变量名：值为 JSON 数组，例如 `[{"id":"mirror","name":"国内镜像","url":"https://…"}]`。 */
export const DOMESTIC_CHANNELS_ENV = 'VITE_STUDIANDA_DOMESTIC_UPDATE_CHANNELS';
/** 宿主能力注入键（非 Vite 宿主可直接挂到 globalThis）。 */
export const DOMESTIC_CHANNELS_GLOBAL = '__STUDIANDA_DOMESTIC_UPDATE_CHANNELS__';

const CHANNEL_ID_PATTERN = /^[a-z0-9-]{1,32}$/;
const PASScode_PATTERN = /^[A-Za-z0-9-]{1,32}$/;

/** 官方渠道：唯一真实地址来自 shared 的 `UPDATE_PAGE_URL`。 */
function officialChannel(): UpdateChannel {
  return {
    id: 'github-releases',
    name: 'GitHub Releases（官方）',
    hint: '官方发布页：安装包、更新说明与 SHA256 校验文件都在这里。',
    actionLabel: '打开发布页',
    url: UPDATE_PAGE_URL,
    domesticRecommended: false
  };
}

/** 中文 locale 判断（zh、zh-CN、zh-Hans…）；未知 locale 按非中文处理。 */
export function isChineseLocale(locale: string | undefined | null): boolean {
  return /^zh(?:[-_]|$)/i.test((locale ?? '').trim());
}

/** 只接受 http(s) 链接：不允许 file:/javascript: 等会打开本机内容或执行脚本的协议。 */
function safeUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || value.length > 2048) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function cleanLabel(raw: unknown, fallback: string, maxLength: number): string {
  if (typeof raw !== 'string') return fallback;
  const value = raw.trim();
  if (!value || value.length > maxLength) return fallback;
  // 标签是界面文案，允许中文与常规标点，但不能夹带换行/控制字符。
  return /[\u0000-\u001f\u007f]/.test(value) ? fallback : value;
}

/** 校验一条注入渠道；任何一项不合法就整体丢弃（不猜测、不拼凑假链接）。 */
function sanitizeDomesticChannel(input: unknown): UpdateChannel | null {
  if (!input || typeof input !== 'object') return null;
  const record = input as Record<string, unknown>;
  const id = typeof record.id === 'string' ? record.id.trim() : '';
  const name = typeof record.name === 'string' ? record.name.trim() : '';
  const url = safeUrl(record.url);
  if (!CHANNEL_ID_PATTERN.test(id)) return null;
  if (!name || name.length > 40) return null;
  if (!url) return null;
  const passcode =
    typeof record.passcode === 'string' && PASScode_PATTERN.test(record.passcode.trim())
      ? record.passcode.trim()
      : undefined;
  return {
    id,
    name,
    url,
    hint: cleanLabel(record.hint, '国内下载渠道（由维护者配置）。', 120),
    actionLabel: cleanLabel(record.actionLabel, '打开下载页', 20),
    ...(passcode ? { passcode } : {}),
    domesticRecommended: true
  };
}

/**
 * 构建渠道列表：中文环境国内渠道在前；未配置/配置非法时只剩官方 GitHub 渠道。
 * 返回顺序稳定（同一输入每次相同），便于界面测试与渲染。
 */
export function buildUpdateChannels(input: {
  domestic?: ReadonlyArray<DomesticUpdateChannelInput> | null;
  locale?: string | null;
}): UpdateChannel[] {
  const official = officialChannel();
  const seenIds = new Set<string>([official.id]);
  const seenUrls = new Set<string>([official.url]);
  const domestic: UpdateChannel[] = [];
  for (const candidate of input.domestic ?? []) {
    const channel = sanitizeDomesticChannel(candidate);
    if (!channel) continue;
    if (seenIds.has(channel.id) || seenUrls.has(channel.url)) continue;
    seenIds.add(channel.id);
    seenUrls.add(channel.url);
    domestic.push(channel);
  }
  return isChineseLocale(input.locale) ? [...domestic, official] : [official, ...domestic];
}

/**
 * 读取注入的国内渠道原始值（未配置返回 undefined）：
 * 1) 宿主注入的 globalThis 键（非 Vite 宿主用）；
 * 2) 构建时环境变量（Vite 只会把 VITE_* 暴露给界面代码）。
 */
export function readInjectedDomesticChannels(): unknown {
  const hostInjected = (globalThis as unknown as Record<string, unknown>)[DOMESTIC_CHANNELS_GLOBAL];
  if (hostInjected !== undefined) return hostInjected;
  const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
  return env?.[DOMESTIC_CHANNELS_ENV];
}

/**
 * 解析注入配置：JSON 数组 → 候选渠道；不是合法 JSON/数组时返回空数组（绝不抛错，
 * 配置写错只意味着“不显示国内渠道”，不能拖垮设置页）。
 */
export function parseInjectedDomesticChannels(raw: unknown): DomesticUpdateChannelInput[] {
  let value: unknown = raw;
  if (typeof value === 'string') {
    if (!value.trim()) return [];
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  const candidates: DomesticUpdateChannelInput[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (typeof record.id !== 'string' || typeof record.name !== 'string' || typeof record.url !== 'string') {
      continue;
    }
    candidates.push({
      id: record.id,
      name: record.name,
      url: record.url,
      ...(typeof record.hint === 'string' ? { hint: record.hint } : {}),
      ...(typeof record.actionLabel === 'string' ? { actionLabel: record.actionLabel } : {}),
      ...(typeof record.passcode === 'string' ? { passcode: record.passcode } : {})
    });
  }
  return candidates;
}

/** 提取码常显文案（没有提取码返回空串，调用方据此决定是否渲染）。 */
export function passcodeText(channel: Pick<UpdateChannel, 'passcode'>): string {
  return channel.passcode ? `提取码：${channel.passcode}` : '';
}

/** 复制到剪贴板的内容：只复制提取码本身，不复制整句文案。 */
export function passcodeCopyValue(channel: Pick<UpdateChannel, 'passcode'>): string {
  return channel.passcode ?? '';
}

/** 复制失败时的兜底文案：必须把码写出来，让用户可以手动输入。 */
export function passcodeCopyFailureText(passcode: string): string {
  return `复制失败，请手动输入提取码：${passcode}`;
}

export interface UpdateCheckFailureCopy {
  title: string;
  /** 带“原因：”前缀的一行，直接展示。 */
  reason: string;
  /** 手动下载与安全语义说明。 */
  guidance: string;
}

const UNKNOWN_FAILURE_REASON =
  '未提供具体原因（可能是网络不可达、更新服务暂时不可用，或发布页还没有可用版本）。';

/**
 * 检查失败文案：不吞错误原因，也不只给“重试”一条路——
 * 同时给出手动下载说明，并保持“覆盖安装不改资料目录”的真实语义。
 */
export function updateCheckFailureText(reason?: string | null): UpdateCheckFailureCopy {
  const trimmed = (reason ?? '').trim();
  return {
    title: '检查更新失败，可手动下载新版本',
    reason: `原因：${trimmed || UNKNOWN_FAILURE_REASON}`,
    guidance:
      '自动更新检查依赖 GitHub Releases。若当前网络无法访问，可从下面的下载渠道手动下载安装包覆盖安装；覆盖安装不会改动资料目录（文献、笔记、批注）。'
  };
}
