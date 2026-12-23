/**
 * 更新下载渠道纯函数回归网：
 * - 未配置国内渠道时只给真实存在的官方 GitHub 发布页，绝不伪造链接；
 * - 渠道排序只由 locale 决定（中文环境国内渠道在前）；
 * - 非法注入（错误协议/字段）整体丢弃；
 * - 检查失败文案同时给原因、手动下载渠道与「覆盖安装不改资料目录」的语义。
 */
import { UPDATE_PAGE_URL } from '@studianda/shared';
import { describe, expect, it } from 'vitest';
import {
  buildUpdateChannels,
  isChineseLocale,
  parseInjectedDomesticChannels,
  passcodeCopyFailureText,
  passcodeCopyValue,
  passcodeText,
  updateCheckFailureText
} from '../src/update-channels.js';

const DOMESTIC = {
  id: 'cn-mirror',
  name: '国内镜像',
  url: 'https://mirror.example.com/studianda/latest',
  hint: '国内网络较慢时优先使用。',
  passcode: 'a1b2'
};

describe('update channels', () => {
  it('未配置国内渠道时只有官方 GitHub 发布页（不渲染虚假入口）', () => {
    const channels = buildUpdateChannels({ locale: 'zh-CN' });
    expect(channels).toHaveLength(1);
    expect(channels[0]?.id).toBe('github-releases');
    expect(channels[0]?.url).toBe(UPDATE_PAGE_URL);
    expect(channels[0]?.actionLabel).toBe('打开发布页');
    expect(channels[0]?.passcode).toBeUndefined();
  });

  it('中文环境国内渠道排前，非中文环境官方渠道排前', () => {
    expect(isChineseLocale('zh-CN')).toBe(true);
    expect(isChineseLocale('zh')).toBe(true);
    expect(isChineseLocale('en-US')).toBe(false);
    expect(isChineseLocale(undefined)).toBe(false);

    const zh = buildUpdateChannels({ domestic: [DOMESTIC], locale: 'zh-CN' });
    expect(zh.map((channel) => channel.id)).toEqual(['cn-mirror', 'github-releases']);
    expect(zh[0]?.domesticRecommended).toBe(true);

    const en = buildUpdateChannels({ domestic: [DOMESTIC], locale: 'en-US' });
    expect(en.map((channel) => channel.id)).toEqual(['github-releases', 'cn-mirror']);
  });

  it('丢弃非法注入渠道，保留合法渠道', () => {
    const channels = buildUpdateChannels({
      domestic: [
        // 非 http(s) 协议：不允许打开本机内容或执行脚本。
        { id: 'bad-scheme', name: '坏协议', url: 'javascript:alert(1)' },
        { id: 'bad-file', name: '本地文件', url: 'file:///C:/secret.pdf' },
        // 缺少名字。
        { id: 'no-name', name: '', url: 'https://example.com/x' },
        // 合法项。
        DOMESTIC
      ],
      locale: 'zh-CN'
    });
    expect(channels.map((channel) => channel.id)).toEqual(['cn-mirror', 'github-releases']);
  });

  it('解析注入配置：坏 JSON 返回空数组，不抛错', () => {
    expect(parseInjectedDomesticChannels(undefined)).toEqual([]);
    expect(parseInjectedDomesticChannels('')).toEqual([]);
    expect(parseInjectedDomesticChannels('not json')).toEqual([]);
    expect(parseInjectedDomesticChannels('{"id":"x"}')).toEqual([]);
    const parsed = parseInjectedDomesticChannels(JSON.stringify([DOMESTIC]));
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.id).toBe('cn-mirror');
  });

  it('提取码常显且复制内容就是码本身，复制失败文案能手动输入', () => {
    const channel = { passcode: 'a1b2' };
    expect(passcodeText(channel)).toBe('提取码：a1b2');
    expect(passcodeCopyValue(channel)).toBe('a1b2');
    expect(passcodeCopyFailureText('a1b2')).toContain('a1b2');
    expect(passcodeCopyFailureText('a1b2')).toContain('手动输入');
    expect(passcodeText({ passcode: undefined })).toBe('');
    expect(passcodeCopyValue({ passcode: undefined })).toBe('');
  });

  it('检查失败文案包含原因与手动下载指引，且不承诺自动更新成功', () => {
    const withReason = updateCheckFailureText('无法连接更新服务器，请检查网络后重试。');
    expect(withReason.title).toContain('手动下载');
    expect(withReason.reason).toContain('无法连接更新服务器');
    expect(withReason.guidance).toContain('资料目录');
    expect(withReason.guidance).toContain('覆盖安装');

    const withoutReason = updateCheckFailureText('');
    expect(withoutReason.reason).toContain('原因：');
    expect(withoutReason.reason.length).toBeGreaterThan('原因：'.length);
  });
});
