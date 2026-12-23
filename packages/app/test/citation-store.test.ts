import { describe, expect, it } from 'vitest';
import type { AgentCitation } from '../src/agent-citations.js';
import { citationStorageId, emptyCitationMap, gcCitationMap, mergeCitationCache, normalizeMessages, resolveMessages } from '../src/citation-store.js';

function docCitation(anchorId: string, page = 1): AgentCitation {
  return { anchorId, documentId: 'doc-1', page, quote: 'quote-' + anchorId } as unknown as AgentCitation;
}

describe('会话级引用归一化', () => {
  it('消息只存 id，引用按会话去重保存并可还原', () => {
    const citations = [docCitation('a1'), docCitation('a2'), docCitation('a1')];
    const normalized = normalizeMessages([{ role: 'assistant', text: 'x', citations } as never], emptyCitationMap());
    expect((normalized.messages[0] as any).citations).toBeUndefined();
    expect((normalized.messages[0] as any).citationIds).toEqual(['a1', 'a2']);
    expect(Object.keys(normalized.map.byId)).toHaveLength(2);
    const resolved = resolveMessages(normalized.messages, normalized.map);
    expect((resolved[0] as any).citations.map((c: any) => c.anchorId)).toEqual(['a1', 'a2']);
  });

  it('网页引用用 URL 兜底，无锚点文献引用用 documentId:page 兜底', () => {
    const web = { kind: 'web', url: 'https://example.com/a', title: 't' } as unknown as AgentCitation;
    expect(citationStorageId(web)).toBe('web:https://example.com/a');
    expect(citationStorageId(docCitation(''))).toBe('doc-1:1:quote-');
  });

  it('GC 只保留当前消息仍引用的条目', () => {
    const normalized = normalizeMessages(
      [{ role: 'assistant', text: 'x', citations: [docCitation('a1'), docCitation('a2')] } as never],
      emptyCitationMap()
    );
    const kept = gcCitationMap([{ citationIds: ['a1'] }], normalized.map);
    expect(Object.keys(kept.byId)).toEqual(['a1']);
  });

  it('工具来源缓存不随消息 GC 丢失，并可按最近顺序限制大小', () => {
    const cache = mergeCitationCache(
      emptyCitationMap(),
      [docCitation('a1'), docCitation('a2'), docCitation('web-only')]
    );
    // 消息正文只引用了 a1，引用表 GC 后只剩 a1；缓存仍保留 a2 供下一轮引用。
    const kept = gcCitationMap([{ citationIds: ['a1'] }], cache);
    expect(Object.keys(kept.byId)).toEqual(['a1']);
    expect(Object.keys(cache.byId)).toEqual(['a1', 'a2', 'web-only']);

    // 相同锚点再次返回时刷新到最近位置，超过上限淘汰最久未收集的条目。
    const refreshed = mergeCitationCache(cache, [docCitation('a1')], 2);
    expect(Object.keys(refreshed.byId)).toEqual(['web-only', 'a1']);
  });
});
