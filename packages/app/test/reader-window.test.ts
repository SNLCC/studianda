import { describe, expect, it } from 'vitest';
import { readReaderWindowMode } from '../src/reader-window.js';

describe('readReaderWindowMode', () => {
  it('treats a plain main-window URL as main mode', () => {
    expect(readReaderWindowMode('')).toEqual({ kind: 'main' });
    expect(readReaderWindowMode('?foo=bar')).toEqual({ kind: 'main' });
    expect(readReaderWindowMode('?doc=doc-1')).toEqual({ kind: 'main' });
  });

  it('parses a desktop popout window URL', () => {
    expect(readReaderWindowMode('?window=popout&doc=doc-1')).toEqual({
      kind: 'popout',
      documentId: 'doc-1'
    });
    expect(readReaderWindowMode('window=popout&doc=doc-2')).toEqual({
      kind: 'popout',
      documentId: 'doc-2'
    });
  });

  it('parses the translation window URL with a page fallback', () => {
    expect(readReaderWindowMode('?window=translation&doc=doc-1&page=12')).toEqual({
      kind: 'translation',
      documentId: 'doc-1',
      page: 12
    });
    expect(readReaderWindowMode('?window=translation&doc=doc-1')).toEqual({
      kind: 'translation',
      documentId: 'doc-1',
      page: 1
    });
    expect(readReaderWindowMode('?window=translation&doc=doc-1&page=0')).toEqual({
      kind: 'translation',
      documentId: 'doc-1',
      page: 1
    });
    expect(
      readReaderWindowMode('?window=translation&doc=doc-1&page=12&view=layout&lang=zh-CN')
    ).toEqual({
      kind: 'translation',
      documentId: 'doc-1',
      page: 12,
      view: 'layout',
      targetLanguage: 'zh-CN'
    });
  });

  it('ignores incomplete or malformed popout parameters', () => {
    expect(readReaderWindowMode('?window=popout')).toEqual({ kind: 'main' });
    expect(readReaderWindowMode('?window=popout&doc=%20')).toEqual({ kind: 'main' });
    expect(readReaderWindowMode('?window=other&doc=doc-1')).toEqual({ kind: 'main' });
  });

  it('trims the document id and decodes escaped characters', () => {
    expect(readReaderWindowMode('?window=popout&doc=%20doc%2F1%20')).toEqual({
      kind: 'popout',
      documentId: 'doc/1'
    });
  });
});
