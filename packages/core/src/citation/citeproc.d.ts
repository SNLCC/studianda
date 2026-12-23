/**
 * citeproc-js 的最小类型声明（npm 包不带类型）。
 * 只声明我们实际用到的 API；字段按 CSL-JSON 透传给引擎。
 */
declare module 'citeproc' {
  export interface CiteprocSystem {
    retrieveLocale(lang: string): string;
    retrieveItem(id: string): Record<string, unknown>;
  }

  export interface CiteprocEngine {
    updateItems(ids: string[]): void;
    makeCitationCluster(items: Array<{ id: string; locator?: string; label?: string }>): string;
    /** 按文档顺序登记一条引文（note style 需要它算 ibid/前引），返回 [位置, 文本] 更新。 */
    appendCitationCluster(citation: {
      citationID: string;
      properties: { noteIndex: number };
      citationItems: Array<{ id: string; locator?: string; label?: string }>;
    }): Array<[number, string]>;
    /** citeproc 返回 [参数, 条目数组]；无条目时为 false。 */
    makeBibliography(): [Record<string, unknown>, string[]] | false;
  }

  export interface CiteprocModule {
    /** forceLang = true 时，用户选的语言覆盖样式自带的 default-locale。 */
    Engine: new (sys: CiteprocSystem, style: string, lang?: string, forceLang?: boolean) => CiteprocEngine;
    PROCESSOR_VERSION?: string;
  }

  const citeproc: CiteprocModule;
  export default citeproc;
}
