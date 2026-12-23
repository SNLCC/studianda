import type { FastifyInstance } from 'fastify';
import { API_ERROR_CODES, API_PREFIX } from '@studianda/shared';
import { chapterOutline, chaptersFromLocalNavigation } from '../chapters.js';
import { ensureOcrBoxes } from '../ocr.js';
import type { SecretStore } from '../secrets.js';
import type { Store } from '../store.js';
import { badRequest, notFound } from './http.js';
import { sendJsonMaybeGzip } from './json-response.js';

export interface DocumentStructureRouteOptions {
  store: Store;
  secrets: SecretStore;
}

/** 结构/内容块/参考文献/章节索引/图表/引文定位/页遮罩（结构域）。从 server.ts 抽出。 */
export function registerDocumentStructureRoutes(app: FastifyInstance, options: DocumentStructureRouteOptions): void {
  app.get(`${API_PREFIX}/documents/:id/structure`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      return await options.store.getStructure(id);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '读取结构失败');
    }
  });

  /**
   * 内容块 / 章节识别（版面粒度）：段落、标题、列表、题注、公式、脚注、参考文献条目，
   * 每块带文字、页码、bbox 与所属章节。`?text=0` 只返回类别与位置（结构视图用）。
   *
   * 识别结果不是原文证据：块文字来自版面上的同一段文字；问答索引消费的是
   * `/section-index`（章节级片段），命中后仍要回原页逐字核对。
   */
  /** 本篇文献全文检索：直接扫描该文档全部文字块（含去空白匹配，中文逐字空格也可命中）。 */
  app.get(`${API_PREFIX}/documents/:id/search`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    const query = request.query as { q?: string; limit?: string; offset?: string };
    const text = String(query.q ?? '').trim();
    if (!text) return badRequest(reply, '检索词不能为空');
    if (text.length > 100) return badRequest(reply, '检索词最多 100 个字符');
    const limit = Math.min(
      Math.max(1, Number.parseInt(String(query.limit ?? '100'), 10) || 100),
      500
    );
    const offset = Math.max(0, Number.parseInt(String(query.offset ?? '0'), 10) || 0);
    try {
      const result = options.store.searchDocumentText(id, text, limit, offset);
      return { ...result, offset, limit };
    } catch (error) {
      return badRequest(
        reply,
        error instanceof Error ? error.message : '检索本篇文献失败'
      );
    }
  });

  /**
   * 检索命中定位：扫描页先补行框（本机 Tesseract，只补坐标不换正文），
   * 再按命中上下文对齐到一行并缩出命中词的水平区间。
   *
   * 补行框失败（例如语言包未装）时如实返回 ready=false + message，界面据此提示；
   * 不猜位置、不返回整段大框。
   */
  app.post(`${API_PREFIX}/documents/:id/search-locate`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    const body = (request.body ?? {}) as {
      page?: unknown;
      query?: unknown;
      match?: unknown;
      snippet?: unknown;
      start?: unknown;
    };
    const page = Math.trunc(Number(body.page));
    if (!Number.isInteger(page) || page < 1) return badRequest(reply, '需要有效的 page');
    const query = typeof body.query === 'string' ? body.query.trim() : '';
    const matchText = typeof body.match === 'string' ? body.match.trim() : '';
    const snippet = typeof body.snippet === 'string' ? body.snippet : '';
    if (!query && !matchText) return badRequest(reply, '需要 query 或 match');
    if (query.length > 100) return badRequest(reply, '检索词最多 100 个字符');
    // 命中词在页正文里的偏移（检索结果自带的 matchStart）：有它才能区分同一页/同一行的
    // 重复词，也能按这个词构造左右对称的上下文。
    const start =
      typeof body.start === 'number' && Number.isFinite(body.start)
        ? Math.trunc(body.start)
        : -1;
    // 与检索同源：用 page_edits.text（检索正文）而不是遮罩过滤后的展示文本，
    // 否则偏移和上下文可能对不上，同页重复词又会被定位到第一处。
    const pageText = options.store.getPageEdit(id, page)?.text ?? options.store.getPageText(id, page);
    let context = `${snippet.replace(/^…/, '').replace(/…$/, '')}\n${matchText}`.trim();
    let contextOffset = 0;
    if (start >= 0 && start < pageText.length) {
      const contextStart = Math.max(0, start - 30);
      const contextEnd = Math.min(pageText.length, start + Math.max(1, matchText.length) + 30);
      context = pageText.slice(contextStart, contextEnd);
      contextOffset = start - contextStart;
    }
    let reason = '';
    try {
      await ensureOcrBoxes(options.store, options.secrets, id, page);
    } catch (error) {
      reason = error instanceof Error ? error.message : '补定位行框失败';
    }
    const located = options.store.locatePageLineBoxes(
      id,
      page,
      context,
      query || matchText,
      contextOffset
    );
    if (located.boxes.length > 0) return { boxes: located.boxes, ready: true, message: '' };
    const edit = options.store.getPageEdit(id, page);
    if (!edit || !edit.text.trim()) {
      // 数字版 PDF 没有 page_edits：文本层定位由前端完成，这里不打扰用户。
      return { boxes: [], ready: false, message: '' };
    }
    if (!located.hasLineBoxes) {
      return {
        boxes: [],
        ready: false,
        message:
          reason ||
          '这一页只有整页文字、没有行坐标。到「设置 → 识别方式」下载本机 OCR 语言包后，会按页图补上行坐标，再点一次就能精确高亮。'
      };
    }
    return {
      boxes: [],
      ready: false,
      message: '这一页有行坐标，但没把命中对齐到具体一行（识别文字与行框差异较大）。'
    };
  });

  app.get(`${API_PREFIX}/documents/:id/blocks`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    const query = request.query as { text?: string; lines?: string };
    try {
      const result = await options.store.getDocumentBlocks(id);
      // 结构视图同时拿到“统一结构索引”（章节 + 目录对齐结果），目录与内容块共用一份数据。
      const index = await options.store.getStructureIndex(id).catch(() => undefined);
      const includeText = query.text !== '0' && query.text !== 'false';
      // 逐行记录体量大（一部书上万行），默认不返回；行级定位用 ?lines=1。
      const includeLines = query.lines === '1' || query.lines === 'true';
      const { lines, ...rest } = result;
      const payload: Record<string, unknown> = includeText
        ? { ...rest }
        : { ...rest, blocks: rest.blocks.map(({ text: _text, ...block }) => block) };
      if (includeLines && lines) {
        payload.lines = includeText ? lines : lines.map(({ text: _text, ...line }) => line);
      }
      if (index) payload.index = index;
      return await sendJsonMaybeGzip(request, reply, payload);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '读取内容块失败');
    }
  });

  /**
   * 选区/复制要排除的区域：页眉页脚、页边页码与脚注块。
   *
   * 与 `/blocks` 同源（同一份识别缓存与版本），但只回框、不回文字：阅读页每次打开都要用，
   * 不能为它拖回整篇块文本。
   */
  app.get(`${API_PREFIX}/documents/:id/exclusion-zones`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    try {
      return await sendJsonMaybeGzip(
        request,
        reply,
        await options.store.getDocumentExclusionZones(id)
      );
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '读取排除区域失败');
    }
  });

  /**
   * 参考文献识别：文末参考文献列表 + 页面底部脚注式引用 + 页面内引用标记
   * （`[1]`、`[1–3]`、`(Smith, 2020)`、（张三，2020））。
   *
   * 条目字段（作者/年份/标题/出处）是尽力解析；解析不出留空，不做猜测。
   * 识别结果只用于阅读时查看"这条引用是哪篇文献"，不是新的原文证据。
   */
  app.get(`${API_PREFIX}/documents/:id/references`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    try {
      const result = await options.store.getDocumentReferences(id);
      return await sendJsonMaybeGzip(request, reply, result);
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '读取参考文献失败');
    }
  });

  /**
   * 参考文献用户编辑：修改 / 删除 / 新增 / 重置。
   *
   * 编辑是识别结果之上的覆盖层（改坏了可重置恢复自动识别）；识别版本变化后旧编辑失效，
   * 接口返回的 `stats.staleEdits` 会如实说明。
   */
  app.put(`${API_PREFIX}/documents/:id/references/entries/:entryId`, async (request, reply) => {
    const { id, entryId } = request.params as { id: string; entryId: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    const body = (request.body ?? {}) as Record<string, unknown>;
    if (typeof body !== 'object' || Array.isArray(body)) return badRequest(reply, '需要条目字段');
    try {
      return await sendJsonMaybeGzip(
        request,
        reply,
        await options.store.updateReferenceEntry(id, entryId, body)
      );
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '修改参考文献失败');
    }
  });

  app.post(`${API_PREFIX}/documents/:id/references/entries`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    const body = (request.body ?? {}) as Record<string, unknown>;
    if (typeof body !== 'object' || Array.isArray(body)) return badRequest(reply, '需要条目字段');
    try {
      return await sendJsonMaybeGzip(
        request,
        reply,
        await options.store.addReferenceEntry(id, body)
      );
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '新增参考文献失败');
    }
  });

  app.delete(`${API_PREFIX}/documents/:id/references/entries/:entryId`, async (request, reply) => {
    const { id, entryId } = request.params as { id: string; entryId: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    try {
      return await sendJsonMaybeGzip(
        request,
        reply,
        await options.store.deleteReferenceEntry(id, entryId)
      );
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '删除参考文献失败');
    }
  });

  app.post(`${API_PREFIX}/documents/:id/references/reset`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    try {
      return await sendJsonMaybeGzip(request, reply, await options.store.resetReferenceEdits(id));
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '重置参考文献失败');
    }
  });


  /** 著作章节：目录派生，只用于展示与"读哪一章"的选择；目录不足/非著作时 available=false。 */
  app.get(`${API_PREFIX}/documents/:id/chapters`, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      const document = options.store.getDocument(id);
      if (!document) return reply.code(404).send({ error: API_ERROR_CODES.notFound, message: '文献不存在' });
      // 启用的本地目录优先（用户编辑过的目录要能影响"读哪一章"）；否则回退结构树。
      let chapters = await chaptersFromLocalNavigation(options.store, id, document.pages);
      let source: 'navigation' | 'structure' = 'navigation';
      if (chapters.length < 2) {
        const tree = await options.store.getStructure(id);
        chapters = chapterOutline(tree, document.pages);
        source = 'structure';
      }
      const available = document.docCategory === 'book' && chapters.length >= 2;
      return {
        chapters: chapters.map((chapter) => ({
          index: chapter.index,
          title: chapter.title,
          page: chapter.page,
          end_page: chapter.endPage,
          level: chapter.level
        })),
        total_pages: document.pages,
        available,
        source
      };
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '读取章节失败');
    }
  });


  app.post(`${API_PREFIX}/documents/:id/quote-locate`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as {
      page?: unknown;
      quote?: unknown;
      region?: unknown;
      pageOnly?: unknown;
    };
    if (typeof body.page !== 'number' || typeof body.quote !== 'string' || !body.quote.trim()) {
      return badRequest(reply, '需要 page 与 quote');
    }
    const region = Array.isArray(body.region) && body.region.length === 4
      ? body.region.map((value) => Number(value))
      : undefined;
    if (region && region.some((value) => !Number.isFinite(value))) {
      return badRequest(reply, 'region 必须是 4 个数字');
    }
    try {
      // 旧 OCR 页若缺行框，需要补识别才能精确到行；但带 region 的检索跳转不应等 OCR：
      // 先用手上已有行框定位，缺框时后台补，下一次点击即可精确。
      // 补行框失败（如本机 OCR 语言包未装）不能挡住定位：仍按已有文本层/OCR 缓存找。
      if (region) {
        void ensureOcrBoxes(options.store, options.secrets, id, body.page).catch(() => undefined);
      } else {
        await ensureOcrBoxes(options.store, options.secrets, id, body.page).catch(() => undefined);
      }
      // 返回详细结果：命中页、来源（text_layer/ocr）、是否跨页更正与如实说明。
      return await options.store.locateCitationEx(
        id,
        body.page,
        body.quote,
        region as [number, number, number, number] | undefined,
        body.pageOnly === true ? { pageOnly: true } : undefined
      );
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '定位失败');
    }
  });

  app.get(`${API_PREFIX}/documents/:id/masks`, async (request) => {
    const { id } = request.params as { id: string };
    return options.store.listPageMasks(id);
  });

  // 页遮罩重建状态：用户改一条规则后能看到"正在重建/已完成/失败原因"。
  app.get(`${API_PREFIX}/documents/:id/masks/status`, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!options.store.getDocument(id)) return notFound(reply, '文档不存在');
    return options.store.maskIndexStatus(id);
  });

  app.post(`${API_PREFIX}/documents/:id/masks`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as {
      page?: unknown;
      scope?: unknown;
      rangeStart?: unknown;
      rangeEnd?: unknown;
      excludePages?: unknown;
      x0?: unknown;
      y0?: unknown;
      x1?: unknown;
      y1?: unknown;
    };
    if (
      typeof body.page !== 'number' ||
      typeof body.x0 !== 'number' ||
      typeof body.y0 !== 'number' ||
      typeof body.x1 !== 'number' ||
      typeof body.y1 !== 'number'
    ) {
      return badRequest(reply, '需要 page 与四个坐标');
    }
    try {
      return await options.store.addPageMask(id, {
        page: body.page,
        scope: typeof body.scope === 'string' ? (body.scope as never) : undefined,
        rangeStart: typeof body.rangeStart === 'number' ? body.rangeStart : undefined,
        rangeEnd: typeof body.rangeEnd === 'number' ? body.rangeEnd : undefined,
        excludePages: Array.isArray(body.excludePages)
          ? body.excludePages.filter((item): item is number => Number.isInteger(item))
          : undefined,
        x0: body.x0,
        y0: body.y0,
        x1: body.x1,
        y1: body.y1
      });
    } catch (error) {
      return badRequest(reply, error instanceof Error ? error.message : '保存屏蔽规则失败');
    }
  });

  app.patch(
    `${API_PREFIX}/documents/:id/masks/:maskId`,
    async (request, reply) => {
      const { id, maskId } = request.params as { id: string; maskId: string };
      const body = (request.body ?? {}) as Record<string, unknown>;
      try {
        return await options.store.updatePageMask(id, maskId, {
          scope: typeof body.scope === 'string' ? (body.scope as never) : undefined,
          page: typeof body.page === 'number' ? body.page : undefined,
          rangeStart: typeof body.rangeStart === 'number' ? body.rangeStart : undefined,
          rangeEnd: typeof body.rangeEnd === 'number' ? body.rangeEnd : undefined,
          excludePages: Array.isArray(body.excludePages)
            ? body.excludePages.filter((item): item is number => Number.isInteger(item))
            : undefined,
          x0: typeof body.x0 === 'number' ? body.x0 : undefined,
          y0: typeof body.y0 === 'number' ? body.y0 : undefined,
          x1: typeof body.x1 === 'number' ? body.x1 : undefined,
          y1: typeof body.y1 === 'number' ? body.y1 : undefined
        });
      } catch (error) {
        return badRequest(
          reply,
          error instanceof Error ? error.message : '更新屏蔽规则失败'
        );
      }
    }
  );

  app.delete(`${API_PREFIX}/documents/:id/masks/:maskId`, async (request, reply) => {
    const { id, maskId } = request.params as { id: string; maskId: string };
    try {
      await options.store.removePageMask(id, maskId);
      return reply.code(204).send();
    } catch (error) {
      return notFound(reply, error instanceof Error ? error.message : '屏蔽规则不存在');
    }
  });
}
