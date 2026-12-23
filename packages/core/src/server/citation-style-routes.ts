import type { FastifyInstance } from 'fastify';
import { API_PREFIX } from '@studianda/shared';
import type {
  CitationStyleAttribution,
  CitationStyleDetail,
  CitationStyleFormOptions,
  CitationStylePreview
} from '@studianda/shared';
import type { Store } from '../store.js';
import {
  registerCustomCitationStyle,
  renderCitations,
  unregisterCustomCitationStyle,
  type CslJsonItem
} from '../citation/index.js';
import type { CitationStyleId } from '../citation/index.js';
import { AVAILABLE_CITATION_LOCALES } from '../citation/index.js';
import { badRequest, notFound } from './http.js';
import {
  copyCitationStyle,
  createCitationStyle,
  deleteCitationStyle,
  getCitationStyleCsl,
  getStoredCitationStyle,
  importCitationStyleFile,
  listCitationStyles,
  parseCsl,
  updateCitationStyle
} from './citation-style-store.js';

const PREVIEW_STYLE_ID = 'cs-preview-temp';

function previewItems(): CslJsonItem[] {
  // 完全虚构的示例文献：避免用户把预览当成真实文献，也避免任何真实出版物/作者信息。
  // 带 language 是为了「自动术语语言」：2 条中文 + 1 条英文，能直接看出和/and 的差别。
  return [
    {
      id: 'preview-1',
      type: 'article-journal',
      language: 'zh-CN',
      title: '示例论文标题一：测试用条目',
      author: [
        { family: '示例作者甲', given: '' },
        { family: '示例作者乙', given: '' }
      ],
      'container-title': '示例期刊',
      volume: '10',
      issue: '2',
      page: '1-10',
      issued: { 'date-parts': [[2019]] }
    },
    {
      id: 'preview-2',
      type: 'book',
      language: 'zh-CN',
      title: '示例专著标题（虚构）',
      author: [{ family: '示例作者丙', given: '' }],
      publisher: '示例出版社',
      'publisher-place': '示例市',
      issued: { 'date-parts': [[2018]] }
    },
    {
      id: 'preview-3',
      type: 'article-journal',
      language: 'en-US',
      title: 'Example article title for preview only',
      author: [
        { family: 'Example', given: 'Alex' },
        { family: 'Sample', given: 'Blair' }
      ],
      'container-title': 'Example Journal (fictional)',
      volume: '5',
      issue: '1',
      page: '11-20',
      issued: { 'date-parts': [[2020]] }
    }
  ];
}

function preview(csl: string, locale?: string): CitationStylePreview {
  const parsed = parseCsl(csl);
  if (!parsed) throw new Error('不是合法的 CSL 样式');
  registerCustomCitationStyle({
    id: PREVIEW_STYLE_ID,
    title: 'preview',
    xml: csl,
    defaultLocale: parsed.defaultLocale,
    noteStyle: parsed.noteStyle,
    citationFormat: parsed.citationFormat
  });
  try {
    const rendered = renderCitations(previewItems(), {
      styleId: PREVIEW_STYLE_ID as CitationStyleId,
      ...(locale ? { locale } : {})
    });
    return {
      citations: rendered.citationsText,
      bibliography: rendered.bibliography.map((entry) => entry.text),
      citationsHtml: rendered.citations,
      bibliographyHtml: rendered.bibliography.map((entry) => entry.html),
      citationFormat: parsed.citationFormat
    };
  } finally {
    unregisterCustomCitationStyle(PREVIEW_STYLE_ID);
  }
}

function parseAttribution(value: unknown): CitationStyleAttribution | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as {
    originalTitle?: unknown;
    authors?: unknown;
    license?: unknown;
    sourceUrl?: unknown;
    modified?: unknown;
  };
  const originalTitle = typeof raw.originalTitle === 'string' ? raw.originalTitle.trim().slice(0, 200) : '';
  const authors = Array.isArray(raw.authors)
    ? raw.authors
        .filter((name): name is string => typeof name === 'string' && !!name.trim())
        .slice(0, 20)
        .map((name) => name.trim().slice(0, 120))
    : [];
  let license: CitationStyleAttribution['license'];
  if (raw.license && typeof raw.license === 'object') {
    const l = raw.license as { kind?: unknown; holder?: unknown; url?: unknown };
    license = {
      kind: typeof l.kind === 'string' && l.kind.trim() ? l.kind.trim().slice(0, 40) : 'unknown',
      ...(typeof l.holder === 'string' && l.holder.trim() ? { holder: l.holder.trim().slice(0, 200) } : {}),
      ...(typeof l.url === 'string' && l.url.trim() ? { url: l.url.trim().slice(0, 300) } : {})
    };
  }
  const sourceUrl = typeof raw.sourceUrl === 'string' ? raw.sourceUrl.trim().slice(0, 300) : '';
  if (!originalTitle) return undefined;
  return {
    originalTitle,
    ...(authors.length > 0 ? { authors } : {}),
    ...(license ? { license } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(raw.modified === true ? { modified: true } : {})
  };
}

function parseFormOptions(value: unknown): CitationStyleFormOptions | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Partial<CitationStyleFormOptions>;
  if (raw.citationFormat !== 'numeric' && raw.citationFormat !== 'author-date' && raw.citationFormat !== 'note') {
    return undefined;
  }
  return raw as CitationStyleFormOptions;
}
export function registerCitationStyleRoutes(
  app: FastifyInstance,
  options: { store: Store }
): void {
  const dataDir = options.store.dataDir;

  app.get(`${API_PREFIX}/citation-styles`, async () => ({
    styles: listCitationStyles(dataDir)
  }));

  app.get(`${API_PREFIX}/citation-styles/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const style = listCitationStyles(dataDir).find((entry) => entry.id === id);
    if (!style) return notFound(reply, '样式不存在');
    const csl = getCitationStyleCsl(dataDir, id);
    const detail: CitationStyleDetail = { ...style, csl: csl ?? '' };
    return detail;
  });

  app.post(`${API_PREFIX}/citation-styles/import`, async (request, reply) => {
    const body = (request.body ?? {}) as { path?: unknown };
    if (typeof body.path !== 'string' || !body.path.trim()) {
      return badRequest(reply, '需要 .csl 文件路径');
    }
    try {
      return importCitationStyleFile(dataDir, body.path.trim());
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '导入样式失败');
    }
  });

  app.post(`${API_PREFIX}/citation-styles`, async (request, reply) => {
    const body = (request.body ?? {}) as {
      name?: unknown;
      csl?: unknown;
      formOptions?: unknown;
      attribution?: unknown;
    };
    if (typeof body.name !== 'string' || !body.name.trim()) {
      return badRequest(reply, '需要样式名称');
    }
    if (typeof body.csl !== 'string' || !body.csl.trim()) {
      return badRequest(reply, '需要 CSL 内容');
    }
    try {
      const formOptions = parseFormOptions(body.formOptions);
      const attribution = parseAttribution(body.attribution);
      return createCitationStyle(dataDir, {
        name: body.name,
        csl: body.csl,
        edition: 'custom',
        ...(formOptions ? { formOptions } : {}),
        ...(attribution ? { attribution, license: attribution.license ?? { kind: 'unknown' } } : {})
      });
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '创建样式失败');
    }
  });

  app.post(`${API_PREFIX}/citation-styles/:id/copy`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      return copyCitationStyle(dataDir, id);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '复制样式失败');
    }
  });

  app.put(`${API_PREFIX}/citation-styles/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as {
      name?: unknown;
      csl?: unknown;
      formOptions?: unknown;
      attribution?: unknown;
    };
    try {
      const formOptions = parseFormOptions(body.formOptions);
      const attribution = parseAttribution(body.attribution);
      const updated = updateCitationStyle(dataDir, id, {
        ...(typeof body.name === 'string' ? { name: body.name } : {}),
        ...(typeof body.csl === 'string' ? { csl: body.csl } : {}),
        ...(formOptions ? { formOptions } : {}),
        ...(attribution ? { attribution } : {})
      });
      if (!updated) return notFound(reply, '样式不存在');
      return updated;
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '更新样式失败');
    }
  });

  app.delete(`${API_PREFIX}/citation-styles/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!getStoredCitationStyle(dataDir, id)) return notFound(reply, '样式不存在');
    if (!deleteCitationStyle(dataDir, id)) return notFound(reply, '样式不存在');
    return { ok: true };
  });

  app.post(`${API_PREFIX}/citation-styles/preview`, async (request, reply) => {
    const body = (request.body ?? {}) as { csl?: unknown; styleId?: unknown; locale?: unknown };
    const locale =
      typeof body.locale === 'string' && AVAILABLE_CITATION_LOCALES.includes(body.locale)
        ? body.locale
        : undefined;
    try {
      let csl: string | undefined;
      if (typeof body.csl === 'string' && body.csl.trim()) csl = body.csl;
      else if (typeof body.styleId === 'string' && body.styleId.trim()) {
        csl = getCitationStyleCsl(dataDir, body.styleId.trim());
      }
      if (!csl) return badRequest(reply, '需要 csl 或 styleId');
      return preview(csl, locale);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '预览失败');
    }
  });
}
