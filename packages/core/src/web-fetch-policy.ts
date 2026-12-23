/**
 * 网页抓取的目标地址策略（SSRF 防护）。
 *
 * 目的：`fetch` 的目标 URL 来自模型（可能被网页内容诱导），不能直接交给 provider：
 * 域名解析后如命中回环/内网/链路本地/保留地址，一律拒绝，避免被用来探测本机或局域网；
 * 没有例外名单。
 *
 * 不做域名/内容黑名单：版权风险由“短引用 + 保留原链接 + 不存正文”控制，
 * 而不是维护一份永远不完整的站点名单；搜索服务商也不提供现成的合规名单
 * （Tavily 的 exclude_domains 需要调用方自己传，DeepSeek 没有域名排除参数）。
 *
 * 这里只做判断，不发起抓取；真正抓取仍由 provider 完成。
 */
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export type WebFetchPolicyCode = 'private_address' | 'unresolvable_host';

export class WebFetchPolicyError extends Error {
  readonly code: WebFetchPolicyCode;
  constructor(code: WebFetchPolicyCode, message: string) {
    super(message);
    this.name = 'WebFetchPolicyError';
    this.code = code;
  }
}

function isPrivateIPv4(address: string): boolean {
  const parts = address.split('.').map((item) => Number(item));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b, c] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIPv6(address: string): boolean {
  let value = address.toLowerCase();
  if (value.startsWith('[') && value.endsWith(']')) value = value.slice(1, -1);
  const dottedMapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value);
  if (dottedMapped) return isPrivateIPv4(dottedMapped[1]!);
  const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(value);
  if (hexMapped) {
    const high = Number.parseInt(hexMapped[1]!, 16);
    const low = Number.parseInt(hexMapped[2]!, 16);
    return isPrivateIPv4([high >> 8, high & 255, low >> 8, low & 255].join('.'));
  }
  if (value === '::' || value === '::1') return true;
  if (/^f[cd][0-9a-f]{2}:/.test(value)) return true;
  if (/^fe[89ab][0-9a-f]:/.test(value)) return true;
  if (/^ff[0-9a-f]{2}:/.test(value)) return true;
  return false;
}

/** 回环/内网/链路本地/保留/组播地址；公网地址返回 false。 */
export function isPrivateAddress(address: string): boolean {
  const value = String(address ?? '').trim();
  const family = isIP(value);
  if (family === 4) return isPrivateIPv4(value);
  if (family === 6) return isPrivateIPv6(value);
  return false;
}

export type HostResolver = (host: string) => Promise<string[]>;

async function defaultResolveHost(host: string): Promise<string[]> {
  const rows = await lookup(host, { all: true, verbatim: true });
  return rows.map((row) => row.address);
}

export interface FetchTargetPolicyOptions {
  url: URL;
  /** 测试注入；默认使用系统 DNS。 */
  resolveHost?: HostResolver;
}

/**
 * 抓取前校验目标地址；不通过时抛 WebFetchPolicyError（调用方转成 400）。
 * 解析失败按“无法确认”处理：拒绝，并提示可能是域名不存在或 DNS 不可用。
 */
export async function assertFetchTargetAllowed(options: FetchTargetPolicyOptions): Promise<void> {
  const { hostname } = options.url;
  const host = hostname.replace(/\.$/, '').toLowerCase();
  if (isIP(host)) {
    if (isPrivateAddress(host)) {
      throw new WebFetchPolicyError('private_address', '不抓取本机或内网地址：' + host);
    }
    return;
  }
  const resolve = options.resolveHost ?? defaultResolveHost;
  let addresses: string[];
  try {
    addresses = await resolve(host);
  } catch {
    throw new WebFetchPolicyError('unresolvable_host', '无法解析网页域名：' + host);
  }
  if (addresses.length === 0) {
    throw new WebFetchPolicyError('unresolvable_host', '无法解析网页域名：' + host);
  }
  if (addresses.some((address) => isPrivateAddress(address))) {
    throw new WebFetchPolicyError('private_address', '不抓取本机或内网地址：' + host);
  }
}