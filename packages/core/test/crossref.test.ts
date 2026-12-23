import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearCrossrefLookupCache,
  crossrefTypeToDocumentType,
  lookupCrossref,
  normalizeDoiInput,
  parseCrossrefWork
} from '../src/crossref.js';

beforeEach(() => {
  clearCrossrefLookupCache();
});

const journalPayload = {
  status: 'ok',
  'message-type': 'work',
  message: {
    DOI: '10.5555/example.journal.2024',
    type: 'journal-article',
    title: ['示例标题与<i>排版标签</i>：一个<i>测试</i>'],
    author: [{ given: 'Jane', family: 'Doe' }, { name: '示例研究学会' }],
    editor: [{ given: 'Alex', family: 'Example' }],
    translator: [{ given: '试验', family: '译' }],
    'container-title': ['示例学报'],
    publisher: '示例出版机构',
    'publisher-location': '示例城',
    volume: '12',
    issue: '3',
    page: '41-52',
    issued: { 'date-parts': [[2024, 3, 1]] },
    abstract: '<jats:p>摘要正文不应进入题录</jats:p>'
  }
};

const bookPayload = {
  message: {
    DOI: '10.5555/example.book.2020',
    type: 'book',
    title: ['示例著作'],
    author: [{ given: 'Alex', family: 'Example' }],
    'container-title': ['示例丛书'],
    publisher: '示例出版社',
    'publisher-location': '示例城',
    'published-print': { 'date-parts': [[2020]] }
  }
};

describe('normalizeDoiInput（DOI 规范化）', () => {
  it('去掉 doi.org / doi: 前缀、末尾标点并转小写', () => {
    expect(normalizeDoiInput('https://doi.org/10.5555/EXAMPLE.JOURNAL.2024.')).toBe('10.5555/example.journal.2024');
    expect(normalizeDoiInput('doi: 10.1000/XYZ')).toBe('10.1000/xyz');
    expect(normalizeDoiInput(' 10.5555/example.journal.2024 ')).toBe('10.5555/example.journal.2024');
  });

  it('格式不像 DOI 时返回空串（不拿任意字符串去请求）', () => {
    expect(normalizeDoiInput('')).toBe('');
    expect(normalizeDoiInput('not-a-doi')).toBe('');
    expect(normalizeDoiInput('11.1234/abc')).toBe('');
    expect(normalizeDoiInput('10.12/too-short-prefix')).toBe('');
  });
});

describe('parseCrossrefWork（只取题录字段）', () => {
  it('期刊论文：标题去标签、责任者拆姓/名、刊名/卷期页/年份/类型', () => {
    const meta = parseCrossrefWork(journalPayload.message);
    expect(meta.doi).toBe('10.5555/example.journal.2024');
    expect(meta.title).toBe('示例标题与排版标签：一个测试');
    expect(meta.publication).toBe('示例学报');
    expect(meta.publisherPlace).toBe('示例城');
    expect(meta.year).toBe('2024');
    expect(meta.volume).toBe('12');
    expect(meta.issue).toBe('3');
    expect(meta.pageRange).toBe('41-52');
    expect(meta.docType).toBe('journalArticle');
    expect(meta.creators).toEqual([
      { family: 'Doe', given: 'Jane', role: 'author' },
      { family: '示例研究学会', literal: '示例研究学会', role: 'author' },
      { family: 'Example', given: 'Alex', role: 'editor' },
      { family: '译', given: '试验', role: 'translator' }
    ]);
    // 摘要可能受版权保护：只取题录字段，不解析/保留摘要。
    const serialized = JSON.stringify(meta);
    expect(serialized).not.toContain('摘要');
  });

  it('图书：出版社与出版地照实取，不把丛书名当出版社', () => {
    const meta = parseCrossrefWork(bookPayload.message);
    expect(meta.docType).toBe('book');
    expect(meta.publication).toBe('示例出版社');
    expect(meta.publisherPlace).toBe('示例城');
    expect(meta.year).toBe('2020');
    expect(meta.creators).toEqual([{ family: 'Example', given: 'Alex', role: 'author' }]);
  });

  it('未登记的 Crossref 类型不猜本地类型', () => {
    const meta = parseCrossrefWork({ DOI: '10.5555/peer', type: 'peer-review', title: ['审稿记录'] });
    expect(meta.docType).toBeUndefined();
    expect(meta.crossrefType).toBe('peer-review');
  });

  it('缺失字段时不产生空键', () => {
    const meta = parseCrossrefWork({ DOI: '10.5555/minimal' }, '10.5555/minimal');
    expect(meta).toEqual({ doi: '10.5555/minimal' });
  });
});

describe('crossrefTypeToDocumentType', () => {
  it('映射常见类型到本地 Zotero 风格 itemType', () => {
    expect(crossrefTypeToDocumentType('journal-article')).toBe('journalArticle');
    expect(crossrefTypeToDocumentType('monograph')).toBe('book');
    expect(crossrefTypeToDocumentType('book-chapter')).toBe('bookSection');
    expect(crossrefTypeToDocumentType('proceedings-article')).toBe('conferencePaper');
    expect(crossrefTypeToDocumentType('dissertation')).toBe('thesis');
    expect(crossrefTypeToDocumentType('posted-content')).toBe('preprint');
    expect(crossrefTypeToDocumentType('unknown-type')).toBeUndefined();
  });
});

describe('lookupCrossref（可识别 User-Agent + 最小取数 + 错误提示）', () => {
  it('按规范 URL 请求，只发送 DOI，返回解析后的题录', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(journalPayload), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }) as unknown as typeof fetch;
    const meta = await lookupCrossref('https://doi.org/10.5555/EXAMPLE.JOURNAL.2024', {
      fetchImpl,
      userAgent: 'Studianda/test',
      cache: false
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(
      'https://api.crossref.org/works/' + encodeURIComponent('10.5555/example.journal.2024')
    );
    expect(calls[0]!.url).not.toContain('mailto');
    const headers = calls[0]!.init?.headers as Record<string, string>;
    expect(headers['User-Agent']).toBe('Studianda/test');
    expect(headers.Accept).toBe('application/json');
    expect(calls[0]!.init?.method).toBe('GET');
    expect(meta.title).toBe('示例标题与排版标签：一个测试');
  });

  it('默认 User-Agent 可识别且含联系信息；请求不附加邮箱或查询参数', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(bookPayload), { status: 200 });
    }) as unknown as typeof fetch;
    await lookupCrossref('10.5555/example.book.2020', { fetchImpl, cache: false });
    expect(calls[0]!.url).toBe('https://api.crossref.org/works/' + encodeURIComponent('10.5555/example.book.2020'));
    expect(calls[0]!.url).not.toContain('?');
    expect(calls[0]!.url.toLowerCase()).not.toContain('mailto');
    const headers = calls[0]!.init?.headers as Record<string, string>;
    expect(headers['User-Agent']).toMatch(/^Studianda\/\S+ \(https:\/\/github\.com\/SNLCC\/studianda\)$/);
  });

  it('DOI 格式不正确时不发请求', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    await expect(lookupCrossref('not-a-doi', { fetchImpl })).rejects.toThrow('DOI 格式不正确');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('404 / 429 / 网络异常分别给出可读中文提示', async () => {
    const reply = (status: number) =>
      (async () => new Response('x', { status })) as unknown as typeof fetch;
    await expect(lookupCrossref('10.5555/none', { fetchImpl: reply(404) })).rejects.toThrow(
      'Crossref 没有收录这个 DOI'
    );
    const noWait = { sleepImpl: async () => {} };
    await expect(lookupCrossref('10.5555/limited', { fetchImpl: reply(429), ...noWait })).rejects.toThrow(
      '请求过于频繁'
    );
    await expect(lookupCrossref('10.5555/down', { fetchImpl: reply(503), ...noWait })).rejects.toThrow(
      'HTTP 503'
    );
    const failing = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    await expect(lookupCrossref('10.5555/offline', { fetchImpl: failing, ...noWait })).rejects.toThrow(
      '无法连接 Crossref'
    );
  });

  it('429/503 会按 Retry-After 或指数退避重试，成功后正常返回', async () => {
    const responses = [
      new Response('limited', { status: 429, headers: { 'retry-after': '1' } }),
      new Response('busy', { status: 503 }),
      new Response(JSON.stringify(journalPayload), { status: 200 })
    ];
    const fetchImpl = vi.fn(async () => responses.shift() ?? new Response('empty', { status: 500 })) as unknown as typeof fetch;
    const sleeps: number[] = [];
    const meta = await lookupCrossref('10.5555/retry.example', {
      fetchImpl,
      maxRetries: 2,
      retryBaseDelayMs: 100,
      sleepImpl: async (ms) => { sleeps.push(ms); },
      cache: false
    });
    expect(meta.title).toBe('示例标题与排版标签：一个测试');
    expect(sleeps).toEqual([1000, 200]);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('429 重试耗尽后抛出中文说明，不会无限重试', async () => {
    const fetchImpl = vi.fn(async () => new Response('x', { status: 429 })) as unknown as typeof fetch;
    const sleeps: number[] = [];
    await expect(
      lookupCrossref('10.5555/still-limited', {
        fetchImpl,
        maxRetries: 2,
        retryBaseDelayMs: 10,
        sleepImpl: async (ms) => { sleeps.push(ms); }
      })
    ).rejects.toThrow('请求过于频繁');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([10, 20]);
  });

  it('成功题录按 DOI 短时缓存；cache=false 可绕过，失败结果不缓存', async () => {
    const hit = vi.fn(async () => new Response(JSON.stringify(journalPayload), { status: 200 })) as unknown as typeof fetch;
    const first = await lookupCrossref('10.5555/cached.example', { fetchImpl: hit });
    const second = await lookupCrossref('10.5555/cached.example', {
      fetchImpl: (async () => { throw new Error('不应发起第二次网络请求'); }) as unknown as typeof fetch
    });
    expect(hit).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
    // 调用方修改返回对象不应污染缓存。
    first.title = '被调用方修改';
    expect((await lookupCrossref('10.5555/cached.example', { fetchImpl: hit })).title).not.toBe('被调用方修改');
    expect(hit).toHaveBeenCalledTimes(1);
    // 显式绕过缓存时才再次请求。
    await lookupCrossref('10.5555/cached.example', { fetchImpl: hit, cache: false });
    expect(hit).toHaveBeenCalledTimes(2);
    // 404 不写入缓存，后续可重试。
    const missing = vi.fn(async () => new Response('x', { status: 404 })) as unknown as typeof fetch;
    await expect(lookupCrossref('10.5555/not-found-yet', { fetchImpl: missing })).rejects.toThrow('没有收录');
    await expect(lookupCrossref('10.5555/not-found-yet', { fetchImpl: missing })).rejects.toThrow('没有收录');
    expect(missing).toHaveBeenCalledTimes(2);
  });
});
