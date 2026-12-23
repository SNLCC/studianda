import { describe, expect, it } from 'vitest';
import {
  assertEndpointTransport,
  assertPlainEndpointUrl,
  isLocalOrLanHost
} from '../src/net-policy.js';

const url = (value: string): URL => new URL(value);

describe('assertPlainEndpointUrl', () => {
  it('拒绝内嵌账号密码的地址', () => {
    expect(() => assertPlainEndpointUrl(url('https://user:pass@example.com/v1'), '模型地址')).toThrow(
      /不能包含账号密码/
    );
    expect(() => assertPlainEndpointUrl(url('https://user@example.com/v1'), '模型地址')).toThrow(
      /不能包含账号密码/
    );
  });

  it('拒绝带查询参数的地址（拼接路径会坏掉）', () => {
    expect(() =>
      assertPlainEndpointUrl(url('https://example.com/v1?api-version=2024-02-01'), '模型地址')
    ).toThrow(/查询参数/);
  });

  it('拒绝带片段（#）的地址', () => {
    expect(() => assertPlainEndpointUrl(url('https://example.com/v1#frag'), '模型地址')).toThrow(
      /片段/
    );
  });

  it('放行纯地址（含本机 http 与 WebDAV 默认地址）', () => {
    expect(() => assertPlainEndpointUrl(url('https://api.deepseek.com/v1'), '模型地址')).not.toThrow();
    expect(() => assertPlainEndpointUrl(url('http://127.0.0.1:11434/v1'), '模型地址')).not.toThrow();
    expect(() =>
      assertPlainEndpointUrl(url('https://dav.jianguoyun.com/dav/zotero'), 'WebDAV 地址')
    ).not.toThrow();
    expect(() => assertPlainEndpointUrl(url('https://example.com/v1/'), '模型地址')).not.toThrow();
  });
});

describe('assertEndpointTransport', () => {
  it('公网地址必须是 https', () => {
    expect(() => assertEndpointTransport('http://example.com/v1', '模型地址')).toThrow(/https/);
    expect(() => assertEndpointTransport('https://example.com/v1', '模型地址')).not.toThrow();
  });

  it('本机 / 局域网允许 http', () => {
    expect(() => assertEndpointTransport('http://127.0.0.1:11434/v1', '模型地址')).not.toThrow();
    expect(() => assertEndpointTransport('http://192.168.1.20:8080/v1', '模型地址')).not.toThrow();
  });

  it('格式不正确时给中文错误', () => {
    expect(() => assertEndpointTransport('not a url', '模型地址')).toThrow(/格式不正确/);
  });
});

describe('isLocalOrLanHost', () => {
  it('识别本机 / 局域网 / 公网', () => {
    expect(isLocalOrLanHost('localhost')).toBe(true);
    expect(isLocalOrLanHost('127.0.0.1')).toBe(true);
    expect(isLocalOrLanHost('10.0.0.8')).toBe(true);
    expect(isLocalOrLanHost('172.20.1.1')).toBe(true);
    expect(isLocalOrLanHost('192.168.0.9')).toBe(true);
    expect(isLocalOrLanHost('printer.local')).toBe(true);
    expect(isLocalOrLanHost('api.deepseek.com')).toBe(false);
    expect(isLocalOrLanHost('8.8.8.8')).toBe(false);
  });
});
