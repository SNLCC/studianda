import { describe, expect, it } from 'vitest';
import { ExtractionParseError, handleJson, isProviderRejection } from '../src/structure-model/parse.js';

/**
 * 模型输出收口：没有 function calling / JSON schema 时，这一层决定长文拆解能不能跑通。
 * 每个用例都对应一种真实见过的坏输出。
 */

describe('handleJson', () => {
  it('parses a clean object', () => {
    expect(handleJson('{"meta":{"title":"A"}}')).toEqual({ meta: { title: 'A' } });
  });

  it('strips code fences', () => {
    expect(handleJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it('cuts trailing commentary after the balanced object', () => {
    expect(handleJson('{"a":1}\n\n以上是拆解结果，如需调整请告诉我。')).toEqual({ a: 1 });
  });

  it('repairs a truncated object by closing brackets and quotes', () => {
    expect(handleJson('{"meta":{"title":"论方法","slots":[{"cite":{"blockId":"b1"')).toEqual({
      meta: { title: '论方法', slots: [{ cite: { blockId: 'b1' } }] }
    });
  });

  it('repairs fullwidth colons outside strings but keeps them inside quotes', () => {
    const parsed = handleJson('{"a"：{"b"："x：y"}}') as { a: { b: string } };
    expect(parsed.a.b).toBe('x：y');
  });

  it('unwraps a single {extraction: {...}} envelope', () => {
    expect(handleJson('{"extraction":{"meta":{"title":"A"}}}')).toEqual({ meta: { title: 'A' } });
  });

  it('keeps a legitimate single-key object that is not an envelope', () => {
    expect(handleJson('{"meta":{"title":"A"}}')).toEqual({ meta: { title: 'A' } });
  });

  it('throws a typed error with the raw text for later retry', () => {
    try {
      handleJson('完全不是 JSON');
      throw new Error('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ExtractionParseError);
      expect((error as ExtractionParseError).raw).toContain('完全不是 JSON');
    }
  });
});

describe('isProviderRejection', () => {
  it('detects content rejections so the chain stops instead of retrying', () => {
    expect(isProviderRejection('Your request was rejected as a result of our safety system')).toBe(true);
    expect(isProviderRejection('high risk')).toBe(true);
    expect(isProviderRejection('400 内容审核未通过')).toBe(true);
    expect(isProviderRejection('invalid api key')).toBe(false);
  });
});
