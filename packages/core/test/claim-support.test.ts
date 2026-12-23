import { describe, expect, it } from 'vitest';
import { buildClaimSupportJudgePrompt, evaluateClaimSupport, parseClaimSupportJudgeResult } from '@studianda/shared';

describe('evaluateClaimSupport', () => {
  it('accepts a quote that contains the claim verbatim', () => {
    expect(evaluateClaimSupport('示例合成数据：共 128 条测试记录', '示例合成数据：共 128 条测试记录，来自三处模拟来源').status).toBe('supported');
  });

  it('rejects a claim whose number is absent from the quote', () => {
    expect(evaluateClaimSupport('示例合成数据：共 200 条测试记录', '示例合成数据：共 128 条测试记录').status).toBe('unsupported');
  });

  it('returns unknown when the wording overlaps only partially', () => {
    const result = evaluateClaimSupport('该研究采用了便利抽样的方法', '研究采用问卷调查的方式收集数据');
    expect(result.status).toBe('unknown');
    expect(result.reasons.length).toBeGreaterThan(0);
  });

  it('flags missing Latin names as unknown rather than silent pass', () => {
    const result = evaluateClaimSupport('研究使用了 Transformer 架构', '研究使用了一些深度网络');
    expect(result.status).not.toBe('supported');
  });
});

describe('claim support judge helpers', () => {
  it('builds a batched prompt with claim/quote pairs', () => {
    const prompt = buildClaimSupportJudgePrompt([{ claim: '示例合成数据 128 条', quote: '示例合成数据：共 128 条' }]);
    expect(prompt.user).toContain('#0');
    expect(prompt.system).toContain('JSON');
  });

  it('parses judge output and never defaults to supported', () => {
    const parsed = parseClaimSupportJudgeResult('[{"index":0,"status":"supported","reason":"一致"}]', 2);
    expect(parsed[0]).toEqual({ status: 'supported', reason: '一致' });
    expect(parsed[1]).toEqual({ status: 'unknown', reason: 'judge 未返回该条' });
    expect(parseClaimSupportJudgeResult('not json', 1)[0]?.status).toBe('unknown');
  });
});
