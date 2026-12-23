/**
 * 独立文献窗口的 URL 参数协议。
 *
 * 桌面壳（Electron 主进程）新建窗口时把要打开的文献 id 写进查询参数：
 * `?window=popout&doc=<文献 id>`。渲染层据此进入「单文献窗口」模式：
 * 不读取/不写入共享的页签缓存（localStorage 与资料库设置），避免两扇窗口互相覆盖。
 *
 * 这里只做纯字符串解析，方便测试；不依赖 window/document。
 */

export type ReaderWindowMode =
  | { kind: 'main' }
  | { kind: 'popout'; documentId: string }
  | {
      kind: 'translation';
      documentId: string;
      page: number;
      view?: 'paragraph' | 'layout';
      targetLanguage?: string;
    };

export const READER_WINDOW_QUERY = 'window';
export const READER_DOCUMENT_QUERY = 'doc';
export const READER_PAGE_QUERY = 'page';
export const READER_POPOUT_WINDOW = 'popout';
export const READER_TRANSLATION_WINDOW = 'translation';

/** 解析 location.search（可带或不带前导 ?）；未知/不完整的参数一律按主窗口处理。 */
export function readReaderWindowMode(search: string): ReaderWindowMode {
  try {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    const kind = params.get(READER_WINDOW_QUERY);
    const documentId = (params.get(READER_DOCUMENT_QUERY) ?? '').trim();
    if (kind === READER_POPOUT_WINDOW && documentId) {
      return { kind: 'popout', documentId };
    }
    if (kind === READER_TRANSLATION_WINDOW && documentId) {
      const rawPage = Number(params.get(READER_PAGE_QUERY));
      const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
      const rawView = (params.get('view') ?? '').trim();
      const targetLanguage = (params.get('lang') ?? '').trim();
      return {
        kind: 'translation',
        documentId,
        page,
        ...(rawView === 'layout' || rawView === 'paragraph' ? { view: rawView } : {}),
        ...(targetLanguage ? { targetLanguage: targetLanguage.slice(0, 40) } : {})
      };
    }
  } catch {
    // URLSearchParams 对普通字符串不会抛错；保留兜底，避免宿主给异常输入时白屏。
  }
  return { kind: 'main' };
}
