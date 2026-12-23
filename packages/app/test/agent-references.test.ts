import { describe, expect, it } from 'vitest';
import type { AnnotationRecord, NoteRecord } from '@studianda/shared';
import {
  autoReferenceTitle,
  buildAgentReferencePrompt,
  referenceFromAnnotation,
  referenceFromIdea,
  referenceFromNote,
  referenceFromStructureReport,
  referenceHoverText,
  type AgentReference
} from '../src/agent-references.js';

function note(overrides: Partial<NoteRecord> = {}): NoteRecord {
  return {
    id: 'note-1',
    documentId: 'doc-1',
    page: 3,
    quote: '',
    content: '这是一条没有名称但内容很长的笔记，用来验证自动截断和省略号。',
    created: '2026-12-22T01:00:00.000Z',
    ...overrides
  };
}

describe('Agent @ 引用数据模型', () => {
  it('无标题条目自动取正文前几个字并加省略号', () => {
    expect(autoReferenceTitle(['这是一条很长的笔记内容需要被截断显示'], '未命名')).toBe('这是一条很长的笔记内容需要被截断…');
    expect(autoReferenceTitle(['', '  '], '未命名笔记')).toBe('未命名笔记');
  });

  it('批注/笔记引用包含来源、页码、正文，并生成独立的引用键', () => {
    const annotation: AnnotationRecord = {
      id: 'ann-1',
      documentId: 'doc-1',
      page: 7,
      quote: '原文摘录',
      content: '我的批注内容',
      rects: '[]',
      color: 'yellow',
      style: 'highlight',
      created: '2026-12-22T00:00:00.000Z'
    };
    const reference = referenceFromAnnotation(annotation, '测试文献');
    expect(reference.key).toBe('annotation:ann-1');
    expect(reference.title).toBe('原文摘录');
    expect(reference.subtitle).toContain('测试文献');
    expect(reference.subtitle).toContain('第 7 页');
    expect(reference.content).toContain('原文摘录');
    expect(reference.content).toContain('我的批注内容');

    const standalone = referenceFromNote(note({ documentId: '', page: 0, content: '独立成篇的笔记' }), '文献');
    expect(standalone.key).toBe('note:note-1');
    expect(standalone.title).toBe('独立成篇的笔记');
    expect(standalone.subtitle).toContain('整篇文献');
  });

  it('灵感、结构拆解与悬停说明包含可核对的来源与内容', () => {
    const idea = referenceFromIdea(note({
      id: 'idea-1',
      kind: 'idea',
      documentId: '',
      page: 0,
      documentTitle: '某篇文献',
      content: '一个关于结构的灵感'
    }));
    expect(idea.key).toBe('idea:idea-1');
    expect(idea.subtitle).toContain('某篇文献');
    expect(idea.content).toContain('一个关于结构的灵感');

    const report = referenceFromStructureReport({
      slug: 'slug-1',
      documentId: 'doc-1',
      title: '论文拆解',
      authors: '某作者',
      year: '2026',
      venue: '',
      boundary: 'single',
      status: 'ok',
      lowDecomposability: false,
      articleScore: 8,
      slotCount: 3,
      revision: 'r1',
      parserVersion: 'p1',
      origin: 'agent',
      agentName: 'pi',
      generatedOn: '2026-12-22T00:00:00.000Z',
      tags: [],
      content: '# 拆解正文',
      path: 'structure/report.md',
      fileStamp: 'stamp'
    });
    expect(report.key).toBe('structure_report:slug-1');
    expect(report.content).toBe('# 拆解正文');
    expect(referenceHoverText(report)).toContain('结构拆解');
    expect(referenceHoverText(report)).toContain('论文拆解');
  });

  it('多选引用按类型写入提示词段落并保留每项的来源', () => {
    const refs: AgentReference[] = [
      referenceFromNote(note({ id: 'n1', content: '第一条笔记' }), '文献甲'),
      referenceFromIdea(note({ id: 'i1', kind: 'idea', documentId: '', page: 0, content: '第二条灵感' }))
    ];
    const prompt = buildAgentReferencePrompt(refs);
    expect(prompt).toContain('【用户本轮通过 @ 显式引用的材料】');
    expect(prompt).toContain('笔记｜第一条笔记');
    expect(prompt).toContain('灵感｜第二条灵感');
    expect(prompt).toContain('文献甲 · 第 3 页 · 笔记');
    expect(prompt).toContain('引用标识：note:n1');
    expect(buildAgentReferencePrompt([])).toBe('');
  });
});
