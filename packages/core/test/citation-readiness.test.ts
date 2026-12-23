import { describe, expect, it } from 'vitest';
import type { DocumentSummary } from '@studianda/shared';
import { assessCitationReadiness, citationMissingText } from '@studianda/shared';

function summary(patch: Partial<DocumentSummary>): DocumentSummary {
  return {
    id: 'doc-1',
    name: '示例文献.pdf',
    pages: 10,
    currentPage: 1,
    created: '2026-01-01T00:00:00.000Z',
    author: '示例作者',
    publication: '示例学刊',
    year: '2024',
    pageRange: '41-52',
    sizeBytes: 1,
    tags: [],
    deleted: false,
    fileState: { state: 'ok', detail: '', storageKind: 'copy' },
    ...patch
  } as DocumentSummary;
}

describe('引文题录完整性判定', () => {
  it('题录齐全的期刊论文可以直接插入', () => {
    const readiness = assessCitationReadiness(summary({}));
    expect(readiness.ready).toBe(true);
    expect(readiness.missing).toEqual([]);
    expect(readiness.journal).toBe(true);
  });

  it('期刊缺页码、缺年份、缺刊名时逐项列出缺失字段', () => {
    const readiness = assessCitationReadiness(
      // 明确是期刊论文（Zotero itemType）：缺页名/年份/页码都要拦。
      summary({ docType: 'article-journal', pageRange: '', year: '', publication: '' })
    );
    expect(readiness.ready).toBe(false);
    expect(readiness.missing).toEqual(['year', 'publication', 'pageRange']);
    expect(citationMissingText(readiness.missing)).toBe('年份、刊名 / 出版社、页码');
  });

  it('有出版社的著作不要求文献页码（页码在插入时单独填写）', () => {
    const readiness = assessCitationReadiness(
      summary({ publication: '示例出版社', pageRange: '' })
    );
    expect(readiness.ready).toBe(true);
    expect(readiness.journal).toBe(false);
  });

  it('译本缺译者时要求补译者', () => {
    const readiness = assessCitationReadiness(
      summary({
        name: '译著示例.pdf',
        publication: '示例出版社',
        pageRange: '',
        creators: [{ family: '示例作者', role: 'author' }]
      })
    );
    expect(readiness.translation).toBe(true);
    expect(readiness.missing).toContain('translator');
    expect(readiness.ready).toBe(false);
  });

  it('只有编辑（没有作者）时仍算有主要责任者', () => {
    const readiness = assessCitationReadiness(
      summary({
        author: '',
        creators: [{ family: '示例主编', role: 'editor' }]
      })
    );
    expect(readiness.missing).not.toContain('author');
  });
});
