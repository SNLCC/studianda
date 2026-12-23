import { describe, expect, it } from 'vitest';
import {
  answerModeLabel,
  buildAnswerModeInstruction,
  decideAnswerModeByRules,
  extractAnswerModeMarker,
  inferAnswerModeSignals,
  isAnswerMode,
  parseAnswerModeDecision,
  stripAnswerModeMarker
} from '../src/answer-mode.js';

const noContext = { document: false, project: false };

describe('inferAnswerModeSignals', () => {
  it('detects literature-pointing questions and explicit requirements', () => {
    const signals = inferAnswerModeSignals('对比这几篇论文的方法，并说说你的建议', { document: true });
    expect(signals.pointsToLiterature).toBe(true);
    expect(signals.asksAdvice).toBe(true);
    expect(signals.hasDocumentContext).toBe(true);
    expect(inferAnswerModeSignals('只说你能从文献里找到的内容，不要编造', {}).explicitOnlySource).toBe(true);
    expect(inferAnswerModeSignals('文献里没有的也说说看', {}).explicitOpen).toBe(true);
  });
});

describe('decideAnswerModeByRules', () => {
  it('never loosens citation duty: explicit instructions win, otherwise source-first', () => {
    const explicit = inferAnswerModeSignals('只用文献回答', {});
    expect(decideAnswerModeByRules(explicit)).toBe('only-source');
    const open = inferAnswerModeSignals('文献外也补充一些背景', {});
    expect(decideAnswerModeByRules(open)).toBe('open');
    const plain = inferAnswerModeSignals('介绍一下这个领域', {});
    expect(decideAnswerModeByRules(plain)).toBe('source-first');
    const advice = inferAnswerModeSignals('我该怎么安排下一步实验', {});
    expect(decideAnswerModeByRules(advice)).toBe('open');
  });
});

describe('parseAnswerModeDecision', () => {
  it('accepts JSON wrapped in code fences or prose', () => {
    expect(parseAnswerModeDecision('```json\n{"mode":"open","reason":"在问建议"}\n```')).toEqual({
      mode: 'open',
      reason: '在问建议'
    });
    expect(parseAnswerModeDecision('{"mode":"bad"}')).toBeNull();
    expect(parseAnswerModeDecision('')).toBeNull();
  });

  it('keeps optional contextScope only when it is page/document/cross', () => {
    expect(parseAnswerModeDecision('{"mode":"source-first","reason":"问当前页","contextScope":"page"}')).toEqual({
      mode: 'source-first',
      reason: '问当前页',
      contextScope: 'page'
    });
    // 非法 contextScope 丢弃，不影响 mode/reason 解析。
    expect(parseAnswerModeDecision('{"mode":"open","reason":"补充","contextScope":"global"}')).toEqual({
      mode: 'open',
      reason: '补充'
    });
    expect(parseAnswerModeDecision('{"mode":"open","reason":"补充","contextScope":123}')).toEqual({
      mode: 'open',
      reason: '补充'
    });
  });
});

describe('mode marker', () => {
  it('extracts the hidden auto decision and strips it from the answer', () => {
    const answer = '<!--studianda-mode:source-first:问题指向文献-->\n该文示例合成数据共 128 条。';
    const result = extractAnswerModeMarker(answer);
    expect(result.decision).toEqual({ mode: 'source-first', reason: '问题指向文献' });
    expect(result.text).toBe('该文示例合成数据共 128 条。');
  });

  it('keeps answers without markers unchanged', () => {
    expect(extractAnswerModeMarker('普通回答')).toEqual({ text: '普通回答', decision: null });
  });

  it('hides partial markers while streaming', () => {
    expect(stripAnswerModeMarker('正文<!--studianda-mode:sour')).toBe('正文');
    expect(stripAnswerModeMarker('<!--studianda-mode:open:理由-->正文')).toBe('正文');
  });
});

describe('buildAnswerModeInstruction', () => {
  it('asks auto mode to emit a hidden decision marker and keeps citation rules', () => {
    const text = buildAnswerModeInstruction('auto', inferAnswerModeSignals('这篇文献说了什么', { document: true }));
    expect(text).toContain('studianda-mode');
    expect(text).toContain('[[cite:<anchorId>]]');
    expect(text).toContain('不要用 Markdown 引用块');
    expect(text).toContain('不要声称');
  });

  it('uses explicit mode rules when the user picked one', () => {
    const text = buildAnswerModeInstruction('only-source', inferAnswerModeSignals('x', {}));
    expect(text).toContain('仅依据文献');
    expect(text).toContain('不得使用文献之外的信息');
    expect(text).not.toContain('studianda-mode');
  });
});

describe('mode labels', () => {
  it('maps modes to Chinese labels and validates values', () => {
    expect(answerModeLabel('only-source')).toBe('仅文献');
    expect(answerModeLabel('open')).toBe('开放讨论');
    expect(isAnswerMode('auto')).toBe(true);
    expect(isAnswerMode('nope' as never)).toBe(false);
  });
});
