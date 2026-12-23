import { describe, expect, it } from 'vitest';
import { buildWebSearchInstruction } from '../src/web-search-prompt.js';

describe('web search instruction', () => {
  it('asks for short quotes and original links (self-built tool)', () => {
    const text = buildWebSearchInstruction('on', 'source-first', true);
    expect(text).toContain('只摘录关键短句');
    expect(text).toContain('保留原始链接');
    expect(text).toContain('不要整段复述网页正文');
  });

  it('returns no instruction when web search is off or not configured', () => {
    expect(buildWebSearchInstruction('on', 'only-source', true)).toBe('');
    expect(buildWebSearchInstruction('on', 'open', false)).toBe('');
  });

  it('tells the model to use provider-native server search instead of MCP web tools', () => {
    const text = buildWebSearchInstruction('auto', 'open', true, true);
    expect(text).toContain('服务端');
    expect(text).toContain('不要调用勘读的 web.search / web.fetch');
    expect(text).toContain('不要写 [[cite:...]]');
    expect(text).toContain('只摘录关键短句');
  });
});
