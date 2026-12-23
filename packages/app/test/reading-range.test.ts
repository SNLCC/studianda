import { describe, expect, it } from 'vitest';
import {
  buildReadingScopePolicy,
  classifyContextScope,
  isContextScope,
  resolveContextScope
} from '../src/reading-range.js';

describe('classifyContextScope（规则兜底）', () => {
  it('identifies page-local questions', () => {
    expect(classifyContextScope('这页说了什么？')).toBe('page');
    expect(classifyContextScope('本页的样本量是多少')).toBe('page');
    expect(classifyContextScope('当前页图 2 的趋势怎么理解')).toBe('page');
    expect(classifyContextScope('这段文字在说什么')).toBe('page');
    expect(classifyContextScope('上图和下表分别表示什么')).toBe('page');
    // 页内指示优先于「方法」等全文词。
    expect(classifyContextScope('这页提到的方法是什么')).toBe('page');
  });

  it('identifies cross-document / comparison questions', () => {
    expect(classifyContextScope('比较这几篇论文的样本量')).toBe('cross');
    expect(classifyContextScope('帮我对比不同文献的方法')).toBe('cross');
    expect(classifyContextScope('综述这些论文的主要结论')).toBe('cross');
    expect(classifyContextScope('跨篇看看证据是否一致')).toBe('cross');
    expect(classifyContextScope('这几篇的结论一样吗')).toBe('cross');
  });

  it('identifies whole-document questions and defaults to document', () => {
    expect(classifyContextScope('这篇文献全文的结论是什么')).toBe('document');
    expect(classifyContextScope('整篇的方法设计有什么问题')).toBe('document');
    expect(classifyContextScope('帮我找证据支持这个论点')).toBe('document');
    expect(classifyContextScope('作者的论证结构是怎样的')).toBe('document');
    // 没有明显指示词时默认 document（而不是猜 page/cross）。
    expect(classifyContextScope('作者为什么提出这个假设')).toBe('document');
    expect(classifyContextScope('')).toBe('document');
  });
});

describe('resolveContextScope', () => {
  it('prefers valid model decision and falls back to rules for missing/invalid values', () => {
    expect(resolveContextScope('page', '比较这几篇论文')).toBe('page');
    expect(resolveContextScope('document', '这页说了什么')).toBe('document');
    expect(resolveContextScope('cross', '这页说了什么')).toBe('cross');
    expect(resolveContextScope(undefined, '这页说了什么')).toBe('page');
    expect(resolveContextScope('global', '比较这几篇论文')).toBe('cross');
    expect(resolveContextScope(null, '作者为什么提出这个假设')).toBe('document');
  });

  it('validates the three known scopes only', () => {
    expect(isContextScope('page')).toBe(true);
    expect(isContextScope('document')).toBe(true);
    expect(isContextScope('cross')).toBe(true);
    expect(isContextScope('global')).toBe(false);
    expect(isContextScope('')).toBe(false);
    expect(isContextScope(undefined)).toBe(false);
  });
});

describe('buildReadingScopePolicy（对称策略文案）', () => {
  for (const scope of ['page', 'document', 'cross'] as const) {
    it(`${scope} 策略包含按需检索、无需额外许可、双向约束与依据范围说明`, () => {
      const text = buildReadingScopePolicy(scope, { page: 12 });
      expect(text).toContain('阅读范围建议');
      expect(text).toContain('无需额外许可');
      expect(text).toContain('不要只读一页就下全文结论');
      expect(text).toContain('不为引用把整篇读完');
      expect(text).toContain('第 A–B 页');
      expect(text).toContain('全文检索');
      expect(text).toContain('分类只是建议起点，不硬锁工具');
    });
  }

  it('page 起点是当前页/上下文，并允许需要时主动检索或多读页', () => {
    const text = buildReadingScopePolicy('page', { page: 12 });
    expect(text).toContain('页内');
    expect(text).toContain('第 12 页');
    expect(text).toContain('先使用已给的阅读上下文');
    expect(text).toContain('也可主动检索或读多页');
  });

  it('document 与 cross 起点可主动检索/读取多页，且不强制只读一页', () => {
    const document = buildReadingScopePolicy('document', { page: 12 });
    expect(document).toContain('全文');
    expect(document).toContain('可主动检索或读取多页');
    const cross = buildReadingScopePolicy('cross', { page: 12 });
    expect(cross).toContain('跨篇');
    expect(cross).toContain('可主动检索并读取多篇文献的相关页');
    expect(cross).toContain('不要只读一篇或一页就下跨篇结论');
  });

  it('没有当前页信息时用「当前页」占位，不编造页码', () => {
    const text = buildReadingScopePolicy('page');
    expect(text).toContain('当前页');
    expect(text).not.toMatch(/第\s*\d+\s*页/);
  });
});
