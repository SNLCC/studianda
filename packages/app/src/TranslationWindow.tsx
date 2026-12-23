/**
 * 翻译界面：同一套逐段/版式视图，既能嵌在阅读页右侧作为译文栏，也能开成独立窗口。
 *
 * 这里只做翻译本身：翻译、改译、重译、恢复机器译文、悬停/点击定位原文。
 * 批注/笔记/引用不在译文上做，避免译文变化时引用不稳定。
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type JSX,
  type PointerEvent as ReactPointerEvent
} from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiClient } from '@studianda/api-client';
import type { RuntimeAdapter } from '@studianda/host';
import type {
  TranslationAnchorRecord,
  TranslationLineBox,
  TranslationSegmentRecord
} from '@studianda/shared';
import { TRANSLATION_DRAG_MIME } from './translation-host.js';
import { installAiCopyGuard } from './ai-copy-guard.js';

type ViewMode = 'paragraph' | 'layout';

// 与阅读界面保持同一缩放范围（60%–240%）和 Ctrl+滚轮步长（10%）。
const ZOOM_MIN = 0.6;
const ZOOM_MAX = 2.4;

function bboxStyle(bbox: [number, number, number, number]): CSSProperties {
  return {
    left: bbox[0] * 100 + '%',
    top: bbox[1] * 100 + '%',
    width: Math.max(0, bbox[2] - bbox[0]) * 100 + '%',
    height: Math.max(0, bbox[3] - bbox[1]) * 100 + '%'
  };
}

function lineFontSize(bbox: [number, number, number, number]): string {
  const height = Math.max(0.004, bbox[3] - bbox[1]);
  // cqh = 容器高度的 1%；一行占页高约 1.5% 时字号约 1cqh，最小 0.7cqh 防止不可读。
  return Math.max(0.7, height * 100 * 0.66).toFixed(2) + 'cqh';
}

function splitTranslationToLines(text: string, lineBoxes: TranslationLineBox[]): string[] {
  if (lineBoxes.length <= 1) return [text];
  const weights = lineBoxes.map((line) => Math.max(1, line.text.trim().length));
  const total = weights.reduce((sum, value) => sum + value, 0);
  const result: string[] = [];
  let cursor = 0;
  for (let index = 0; index < weights.length; index += 1) {
    const remainingChars = text.length - cursor;
    if (index === weights.length - 1) {
      result.push(text.slice(cursor).trim());
      break;
    }
    const previous = weights.slice(0, index).reduce((sum, value) => sum + value, 0);
    const share = Math.max(
      1,
      Math.round((remainingChars * weights[index]!) / Math.max(1, total - previous))
    );
    let end = Math.min(text.length, cursor + share);
    const space = text.lastIndexOf(' ', end);
    if (space > cursor + 2) end = space;
    result.push(text.slice(cursor, end).trim());
    cursor = end;
  }
  while (result.length < lineBoxes.length) result.push('');
  return result.slice(0, lineBoxes.length);
}

function statusLabel(segment: TranslationSegmentRecord): string {
  if (segment.status === 'error') return '出错';
  if (segment.status === 'pending' || segment.status === 'translating') return '待翻译';
  if (segment.status === 'stale') return '原文已变';
  return segment.edited ? '人工改译' : '机器译文（AI 生成）';
}

export function TranslationWindow({
  api,
  adapter,
  documentId,
  initialPage = 1,
  page: controlledPage,
  onClose,
  onPopOut,
  embedded = false,
  initialView = 'paragraph',
  initialTargetLanguage = ''
}: {
  api: ApiClient;
  adapter: RuntimeAdapter;
  documentId: string;
  initialPage?: number;
  /** 阅读栏模式由外层控制页码；独立窗口只取打开时的 initialPage，不提供本界面翻页。 */
  page?: number;
  onClose?(): void;
  /** 嵌入阅读栏时，顶部横杠拖出后打开独立窗口；宿主不支持时可不传。 */
  onPopOut?(state?: { view: 'paragraph' | 'layout'; targetLanguage: string }): void;
  /** true = 阅读界面中的一栏；false = 独立窗口。 */
  embedded?: boolean;
  /** 独立窗口从来源译文栏继承的视图与目标语言。 */
  initialView?: 'paragraph' | 'layout';
  initialTargetLanguage?: string;
}): JSX.Element {
  const queryClient = useQueryClient();
  const [view, setView] = useState<ViewMode>(initialView);
  const [targetLanguage, setTargetLanguage] = useState(initialTargetLanguage);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [hoveredAnchor, setHoveredAnchor] = useState<string | null>(null);
  const [activeAnchor, setActiveAnchor] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState('');
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [followedPage, setFollowedPage] = useState<number | null>(null);
  const [draggingGrip, setDraggingGrip] = useState(false);
  const gripDragRef = useRef<{ x: number; y: number } | null>(null);
  const zoomRef = useRef(1);
  const layoutViewportRef = useRef<HTMLDivElement | null>(null);
  const autoStarted = useRef(new Set<string>());
  // 译文可能是独立窗口：各自 document 上装一份复制兜底，复制机器译文时补 AI 标识。
  useEffect(() => installAiCopyGuard(window.document), []);

  const requestedPage = Math.max(1, Math.trunc(controlledPage ?? followedPage ?? initialPage));

  const documentQuery = useQuery({
    queryKey: ['document', documentId],
    queryFn: () => api.getDocument(documentId)
  });
  const configQuery = useQuery({
    queryKey: ['translation-config'],
    queryFn: () => api.getTranslationConfig(),
    refetchInterval: (query) => (query.state.data?.configured ? 30_000 : 5_000)
  });
  const jobQuery = useQuery({
    queryKey: ['translation-job', documentId],
    queryFn: () => api.getTranslationJob(documentId),
    refetchInterval: (query) => (query.state.data?.status === 'running' ? 1000 : false)
  });
  const pageQuery = useQuery({
    queryKey: ['translation-page', documentId, requestedPage, targetLanguage],
    queryFn: () => api.getTranslationPage(documentId, requestedPage, targetLanguage || undefined)
  });
  const summaryQuery = useQuery({
    queryKey: ['translation-summary', documentId],
    queryFn: () => api.getTranslationSummary(documentId)
  });

  useEffect(() => {
    const saved = configQuery.data?.target_language;
    if (saved && !targetLanguage) setTargetLanguage(saved);
  }, [configQuery.data, targetLanguage]);

  // 独立窗口跟随阅读页的翻页；译文栏由 controlledPage 直接同步。
  useEffect(() => {
    if (embedded) return;
    const off = adapter.onTranslationPage?.((id, nextPage) => {
      if (id === documentId) setFollowedPage(nextPage);
    });
    return () => off?.();
  }, [adapter, embedded, documentId]);

  const document = documentQuery.data;
  // 独立窗口没有翻页控件：只显示打开时那一页；文档页数加载后做一次上限保护。
  const page = Math.max(1, Math.min(document?.pages ?? requestedPage, requestedPage));
  const segments = pageQuery.data?.segments ?? [];
  const anchors = pageQuery.data?.anchors ?? [];
  const job = jobQuery.data;
  const running = job?.status === 'running';
  // 中断/停止/失败/部分完成：只要还有缺失段就提供「继续翻译（补缺失段）」。
  // 非 force 续跑只补缺失/空段，不会覆盖已译段与人工改译。
  const resumable = Boolean(
    job &&
      job.total > job.done &&
      (job.status === 'stopped' ||
        job.status === 'interrupted' ||
        job.status === 'failed' ||
        job.status === 'partial')
  );
  const pageRecord = pageQuery.data?.pageRecord;
  const pageTranslated = Boolean(
    pageRecord &&
      pageRecord.status === 'done' &&
      (!targetLanguage ||
        !pageRecord.targetLanguage ||
        pageRecord.targetLanguage === targetLanguage)
  );

  // 后台任务逐段落库；页面查询按 job 的 done/currentPage 变化刷新。
  // 终态（partial/interrupted/failed/stopped）也要刷新一次，保证覆盖统计与失败段如实显示。
  useEffect(() => {
    if (!job) return;
    if (job.status !== 'idle') {
      void queryClient.invalidateQueries({
        queryKey: ['translation-page', documentId],
        exact: false
      });
      void queryClient.invalidateQueries({ queryKey: ['translation-summary', documentId] });
    }
  }, [job?.status, job?.done, job?.failed, job?.currentPage, documentId, queryClient]);

  // 仅在没有译文、且已配置模型时自动翻译当前页。
  useEffect(() => {
    if (!pageQuery.data || !configQuery.data?.configured) return;
    if (pageQuery.data.segments.length > 0) return;
    if (pageQuery.data.anchors.length === 0) return;
    if (job?.status === 'running') return;
    const key = page + ':' + (targetLanguage || configQuery.data.target_language);
    if (autoStarted.current.has(key)) return;
    autoStarted.current.add(key);
    api
      .startTranslation(documentId, {
        page,
        targetLanguage: targetLanguage || configQuery.data.target_language,
        force: false
      })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: ['translation-job', documentId] });
      })
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : String(reason));
      });
  }, [pageQuery.data, configQuery.data, documentId, page, targetLanguage, job?.status, queryClient]);

  // 版式视图：加载页图。
  useEffect(() => {
    if (view !== 'layout') return;
    let alive = true;
    let url = '';
    setImageUrl('');
    setImageSize(null);
    void api
      .getPageImage(documentId, page, 1600)
      .then((blob) => {
        if (!alive) return;
        url = URL.createObjectURL(blob);
        setImageUrl(url);
        const probe = new Image();
        probe.onload = () => {
          if (alive) setImageSize({ width: probe.naturalWidth, height: probe.naturalHeight });
        };
        probe.src = url;
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [api, documentId, page, view]);

  // Ctrl + 滚轮：与阅读界面同一套“鼠标位置为锚点”的缩放逻辑。
  useEffect(() => {
    if (view !== 'layout') return;
    const element = layoutViewportRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      event.stopPropagation();
      const previous = zoomRef.current;
      const next = Math.min(
        ZOOM_MAX,
        Math.max(ZOOM_MIN, previous + (event.deltaY < 0 ? 0.1 : -0.1))
      );
      if (next === previous) return;
      const bounds = element.getBoundingClientRect();
      const pointerX = event.clientX - bounds.left;
      const pointerY = event.clientY - bounds.top;
      const contentX = (element.scrollLeft + pointerX) / previous;
      const contentY = (element.scrollTop + pointerY) / previous;
      zoomRef.current = next;
      setZoom(next);
      window.requestAnimationFrame(() => {
        element.scrollLeft = contentX * next - pointerX;
        element.scrollTop = contentY * next - pointerY;
      });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [view]);

  const canStartTranslationDrag =
    Boolean(adapter.startTranslationDrag) && (!embedded || Boolean(onPopOut));
  const canMoveTranslationWindow =
    !embedded &&
    Boolean(adapter.beginTranslationWindowDrag) &&
    Boolean(adapter.endTranslationWindowDrag);

  const handleWindowGripPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const begin = adapter.beginTranslationWindowDrag;
    const end = adapter.endTranslationWindowDrag;
    if (!begin || !end) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 指针捕获不可用时仍按 window 级 pointerup 结束。
    }
    setDraggingGrip(true);
    let finished = false;
    const move = (): void => {
      adapter.moveTranslationWindow?.();
    };
    const cleanup = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };
    const finish = (): void => {
      if (finished) return;
      finished = true;
      cleanup();
      setDraggingGrip(false);
      void end(documentId).catch(() => undefined);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish, { once: true });
    window.addEventListener('pointercancel', finish, { once: true });
    void begin(documentId, { view, targetLanguage }).then((ok) => {
      if (ok) return;
      finished = true;
      cleanup();
      setDraggingGrip(false);
    });
  };

  const canDragGrip = embedded ? canStartTranslationDrag : canMoveTranslationWindow;
  const gripLabel = embedded
    ? '拖动译文栏：拖到窗口外弹出，拖回阅读窗口合并'
    : '拖动译文窗口：拖回原阅读窗口合并';

  const handleGripDragStart = (event: ReactDragEvent<HTMLDivElement>): void => {
    if (!adapter.startTranslationDrag || (embedded && !onPopOut)) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(
      TRANSLATION_DRAG_MIME,
      JSON.stringify({ documentId, view, targetLanguage })
    );
    event.dataTransfer.setData('text/plain', documentId);
    gripDragRef.current = { x: event.screenX, y: event.screenY };
    setDraggingGrip(true);
    // 用整块译文面板的克隆作为拖拽影像，让面板看起来直接跟着鼠标走；默认影像只有一根横杠。
    const sourcePanel = event.currentTarget.closest<HTMLElement>(
      embedded ? '.kr-reader__translation' : '.kr-translation-window'
    );
    if (sourcePanel) {
      const rect = sourcePanel.getBoundingClientRect();
      const ghost = sourcePanel.cloneNode(true) as HTMLElement;
      ghost.style.cssText =
        'position:fixed;left:-20000px;top:0;pointer-events:none;opacity:0.92;' +
        'overflow:hidden;z-index:1;width:' +
        rect.width +
        'px;height:' +
        Math.min(rect.height, window.innerHeight * 0.82) +
        'px;';
      globalThis.document.body.append(ghost);
      event.dataTransfer.setDragImage(
        ghost,
        Math.max(0, Math.min(rect.width, event.clientX - rect.left)),
        Math.max(0, Math.min(rect.height, event.clientY - rect.top))
      );
      window.setTimeout(() => ghost.remove(), 0);
    }
    adapter.startTranslationDrag(documentId, embedded ? 'panel' : 'window');
  };

  const handleGripDragEnd = (event: ReactDragEvent<HTMLDivElement>): void => {
    setDraggingGrip(false);
    const start = gripDragRef.current;
    gripDragRef.current = null;
    const finish = adapter.finishTranslationDrag;
    if (!start || !finish) return;
    // 只有“几乎没动”才当误触；真正拖动后即使还在译文栏内，也按页签逻辑弹出。
    const moved = Math.hypot(event.screenX - start.x, event.screenY - start.y);
    const point = { x: event.screenX, y: event.screenY, insideSourcePanel: moved < 8 };
    // 目标窗口的 drop → accept 与来源窗口的 dragend 是两路 IPC；稍等一拍再结算，避免先后颠倒。
    window.setTimeout(() => {
      void finish(documentId, point)
        .then((result) => {
          if (result.action === 'popout' && embedded) onPopOut?.({ view, targetLanguage });
        })
        .catch(() => undefined);
    }, 120);
  };

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['translation-page', documentId] });
    void queryClient.invalidateQueries({ queryKey: ['translation-job', documentId] });
    void queryClient.invalidateQueries({ queryKey: ['translation-summary', documentId] });
  };

  const startPage = useMutation({
    mutationFn: () =>
      api.startTranslation(documentId, {
        page,
        targetLanguage: targetLanguage || undefined,
        force: pageTranslated
      }),
    onSuccess: () => {
      setError('');
      invalidate();
    },
    onError: (reason: Error) => setError(reason.message)
  });
  const startAll = useMutation({
    mutationFn: () =>
      api.startTranslation(documentId, {
        page: 'all',
        targetLanguage: targetLanguage || undefined,
        force: false
      }),
    onSuccess: () => {
      setNotice('已开始整篇翻译；只补缺失/为空的段，已完成的页与人工改译会保留。');
      setError('');
      invalidate();
    },
    onError: (reason: Error) => setError(reason.message)
  });
  const stop = useMutation({
    mutationFn: () => api.stopTranslation(documentId),
    onSuccess: () => {
      setNotice('已停止翻译；已完成的译文保留。');
      invalidate();
    },
    onError: (reason: Error) => setError(reason.message)
  });
  const editSegment = useMutation({
    mutationFn: (input: { id: string; text: string }) =>
      api.editTranslationSegment(documentId, input.id, input.text),
    onSuccess: () => {
      setEditingId(null);
      setNotice('已保存人工改译。');
      invalidate();
    },
    onError: (reason: Error) => setError(reason.message)
  });
  const retranslate = useMutation({
    mutationFn: (id: string) =>
      api.retranslateTranslationSegment(documentId, id, targetLanguage || undefined),
    onSuccess: () => {
      setNotice('已重译这一段。');
      invalidate();
    },
    onError: (reason: Error) => setError(reason.message)
  });
  const restore = useMutation({
    mutationFn: (id: string) => api.restoreTranslationSegment(documentId, id),
    onSuccess: () => {
      setNotice('已恢复为最近一次机器译文。');
      invalidate();
    },
    onError: (reason: Error) => setError(reason.message)
  });

  const anchorById = useMemo(() => {
    const map = new Map<string, TranslationAnchorRecord>();
    for (const anchor of anchors) map.set(anchor.id, anchor);
    return map;
  }, [anchors]);

  const reveal = (
    anchor: TranslationAnchorRecord,
    segmentId: string | undefined,
    mode: 'hover' | 'click'
  ): void => {
    if (mode === 'hover') setHoveredAnchor(anchor.id);
    else {
      setActiveAnchor(anchor.id);
      setHoveredAnchor(anchor.id);
    }
    adapter.sendTranslationReveal?.({
      documentId,
      page: anchor.page,
      bbox: anchor.bbox,
      anchorId: anchor.id,
      segmentId,
      mode
    });
  };

  const renderParagraph = (): JSX.Element => {
    if (segments.length === 0) {
      return (
        <div className="kr-translation-window__empty">
          <p>这一页还没有译文。</p>
          {anchors.length > 0 ? (
            <p className="kr-muted">
              已识别 {anchors.length} 个原文内容块；点上方「翻译本页」开始。
            </p>
          ) : (
            <p className="kr-muted">
              没有可翻译的内容块。扫描版请先在阅读工具栏完成 OCR，再回到这里。
            </p>
          )}
        </div>
      );
    }
    return (
      <ul className="kr-translation__segments kr-translation-window__segments">
        {segments.map((segment) => {
          const anchor = anchorById.get(segment.anchorId);
          const isHovered = hoveredAnchor === segment.anchorId;
          return (
            <li
              key={segment.id}
              className={isHovered ? 'is-highlighted' : undefined}
              data-segment-id={segment.id}
              onMouseEnter={() => {
                if (anchor) reveal(anchor, segment.id, 'hover');
              }}
              onMouseLeave={() => setHoveredAnchor(null)}
            >
              <div className="kr-translation__segment-head">
                <span>
                  第 {segment.page} 页 · 段 {segment.segment + 1}
                  {' · '}
                  <span className="kr-translation__badge">{statusLabel(segment)}</span>
                  {segment.revision > 0 ? ' · v' + segment.revision : ''}
                </span>
                <span>
                  {anchor ? (
                    <button
                      type="button"
                      onClick={() => reveal(anchor, segment.id, 'click')}
                      title="在阅读窗口定位这段原文"
                    >
                      定位原文
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(segment.id);
                      setEditText(segment.text);
                    }}
                  >
                    改译
                  </button>
                  <button
                    type="button"
                    disabled={retranslate.isPending}
                    onClick={() => retranslate.mutate(segment.id)}
                  >
                    重译
                  </button>
                  {segment.edited ? (
                    <button
                      type="button"
                      disabled={restore.isPending}
                      onClick={() => restore.mutate(segment.id)}
                    >
                      恢复机器译文
                    </button>
                  ) : null}
                </span>
              </div>
              <p className="kr-translation__source">{segment.source}</p>
              {editingId === segment.id ? (
                <div className="kr-translation__edit">
                  <textarea
                    value={editText}
                    onChange={(event) => setEditText(event.target.value)}
                    aria-label="编辑译文"
                  />
                  <button
                    type="button"
                    disabled={editSegment.isPending || !editText.trim()}
                    onClick={() => editSegment.mutate({ id: segment.id, text: editText })}
                  >
                    保存
                  </button>
                  <button type="button" onClick={() => setEditingId(null)}>
                    取消
                  </button>
                </div>
              ) : (
                <p
                  className="kr-translation__text"
                  data-ai-message={segment.edited ? undefined : 'true'}
                  onClick={() => {
                    if (anchor) reveal(anchor, segment.id, 'click');
                  }}
                >
                  {segment.text || '（待翻译）'}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    );
  };

  const renderLayout = (): JSX.Element => {
    const placed = segments.filter((segment) => segment.bbox);
    const unplaced = segments.filter((segment) => !segment.bbox);
    return (
      <div className="kr-tl">
        <div className="kr-tl__viewport" ref={layoutViewportRef}>
          {imageUrl ? (
            <div className="kr-tl__zoom-frame" style={{ width: zoom * 100 + '%' }}>
              <div
                className="kr-tl__page"
                style={{
                  width: '100%',
                  aspectRatio: imageSize
                    ? imageSize.width + ' / ' + imageSize.height
                    : '1 / 1.414'
                }}
              >
                <img src={imageUrl} alt={'第 ' + page + ' 页原图'} />
                {placed.map((segment) => {
                  const anchor = segment.anchorId;
                  const active = activeAnchor === anchor;
                  const lines = segment.lineBoxes ?? [];
                  if (lines.length > 0) {
                    const parts = splitTranslationToLines(segment.text, lines);
                    return (
                      <div key={segment.id}>
                        {lines.map((line, index) => (
                          <span
                            key={segment.id + '-mask-' + index}
                            className="kr-tl__mask"
                            style={bboxStyle(line.bbox)}
                          />
                        ))}
                        {lines.map((line, index) => (
                          <div
                            key={segment.id + '-line-' + index}
                            className={'kr-tl__line' + (active ? ' is-highlighted' : '')}
                            data-ai-message={segment.edited ? undefined : 'true'}
                            style={{
                              ...bboxStyle(line.bbox),
                              fontSize: lineFontSize(line.bbox)
                            }}
                            title={segment.source}
                            onMouseEnter={() => {
                              const anchorRecord = anchorById.get(anchor);
                              if (anchorRecord) reveal(anchorRecord, segment.id, 'hover');
                            }}
                            onMouseLeave={() => setHoveredAnchor(null)}
                            onClick={() => {
                              const anchorRecord = anchorById.get(anchor);
                              if (anchorRecord) reveal(anchorRecord, segment.id, 'click');
                            }}
                          >
                            {parts[index] || ''}
                          </div>
                        ))}
                      </div>
                    );
                  }
                  const box = segment.bbox!;
                  return (
                    <div key={segment.id}>
                      <span className="kr-tl__mask" style={bboxStyle(box)} />
                      <div
                        className={'kr-tl__block' + (active ? ' is-highlighted' : '')}
                        data-ai-message={segment.edited ? undefined : 'true'}
                        style={{
                          ...bboxStyle(box),
                          fontSize: lineFontSize([
                            box[0],
                            box[1],
                            box[2],
                            box[1] + (box[3] - box[1]) / Math.max(1, segment.lineBoxes.length || 3)
                          ])
                        }}
                        title={segment.source}
                        onMouseEnter={() => {
                          const anchorRecord = anchorById.get(anchor);
                          if (anchorRecord) reveal(anchorRecord, segment.id, 'hover');
                        }}
                        onMouseLeave={() => setHoveredAnchor(null)}
                        onClick={() => {
                          const anchorRecord = anchorById.get(anchor);
                          if (anchorRecord) reveal(anchorRecord, segment.id, 'click');
                        }}
                      >
                        {segment.text}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <p className="kr-tl__status">正在加载页图…</p>
          )}
        </div>
        {activeAnchor ? (
          <div className="kr-translation__active">
            {(() => {
              const segment = segments.find((item) => item.anchorId === activeAnchor);
              if (!segment) return null;
              return (
                <>
                  <p className="kr-translation__source">{segment.source}</p>
                  <p className="kr-translation__text" data-ai-message={segment.edited ? undefined : 'true'}>{segment.text}</p>
                  <div className="kr-translation__actions">
                    {anchorById.get(segment.anchorId) ? (
                      <button
                        type="button"
                        onClick={() => {
                          const anchor = anchorById.get(segment.anchorId);
                          if (anchor) reveal(anchor, segment.id, 'click');
                        }}
                      >
                        定位原文
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={retranslate.isPending}
                      onClick={() => retranslate.mutate(segment.id)}
                    >
                      重译
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        ) : null}
        {unplaced.length > 0 ? (
          <details className="kr-tl__unplaced">
            <summary>{unplaced.length} 段没有版面坐标，按段落列出</summary>
            <ul>
              {unplaced.map((segment) => (
                <li key={segment.id}>
                  <p className="kr-translation__source">{segment.source}</p>
                  <p className="kr-translation__text" data-ai-message={segment.edited ? undefined : 'true'}>{segment.text}</p>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    );
  };

  return (
    <div className={embedded ? 'kr-reader__translation kr-translation--compact' : 'kr-desktop__body--translation'}>
      <div className={embedded ? 'kr-reader__translation-body' : 'kr-translation-window'}>
        <div className="kr-reader__translation-grip-row">
          <div
            className={
              draggingGrip
                ? 'kr-reader__translation-grip is-dragging'
                : 'kr-reader__translation-grip'
            }
            role={canDragGrip ? 'button' : undefined}
            aria-label={canDragGrip ? gripLabel : undefined}
            title={canDragGrip ? gripLabel : undefined}
            draggable={embedded ? canStartTranslationDrag : false}
            onDragStart={embedded ? handleGripDragStart : undefined}
            onDragEnd={embedded ? handleGripDragEnd : undefined}
            onPointerDown={
              !embedded && canMoveTranslationWindow ? handleWindowGripPointerDown : undefined
            }
          >
            <span />
          </div>
          {embedded && onClose ? (
            <button
              type="button"
              className="kr-reader__translation-close"
              onClick={onClose}
              aria-label="关闭译文栏"
            >
              ×
            </button>
          ) : null}
        </div>

        <div className="kr-translation__toolbar">
          <div className="kr-translation__view" role="group" aria-label="译文视图">
            <button
              type="button"
              className={view === 'paragraph' ? 'is-active' : undefined}
              onClick={() => setView('paragraph')}
            >
              逐段
            </button>
            <button
              type="button"
              className={view === 'layout' ? 'is-active' : undefined}
              onClick={() => setView('layout')}
            >
              版式
            </button>
          </div>
          <label className="kr-translation__language">
            <span>目标语言</span>
            <select
              value={targetLanguage}
              onChange={(event) => {
                const next = event.target.value;
                setTargetLanguage(next);
                void api.updateTranslationConfig({ target_language: next }).then(
                  () => {
                    void queryClient.invalidateQueries({ queryKey: ['translation-config'] });
                    void queryClient.invalidateQueries({ queryKey: ['translation-page', documentId] });
                  },
                  () => undefined
                );
              }}
            >
              {(configQuery.data?.targets ?? []).map((target) => (
                <option key={target.id} value={target.id}>
                  {target.name}
                </option>
              ))}
              {targetLanguage &&
              !(configQuery.data?.targets ?? []).some((target) => target.id === targetLanguage) ? (
                <option value={targetLanguage}>{targetLanguage}</option>
              ) : null}
            </select>
          </label>
          <button
            type="button"
            className="kr-primary"
            disabled={running || startPage.isPending || !configQuery.data?.configured}
            onClick={() => startPage.mutate()}
          >
            {running ? '翻译中…' : pageTranslated ? '重新翻译本页' : '翻译本页'}
          </button>
          <button
            type="button"
            disabled={running || startAll.isPending || !configQuery.data?.configured}
            onClick={() => startAll.mutate()}
          >
            翻译整篇
          </button>
          {running ? (
            <button type="button" onClick={() => stop.mutate()}>
              停止
            </button>
          ) : null}
          {!configQuery.isLoading && !configQuery.data?.configured ? (
            <span
              className="kr-translation__badge"
              title="到「设置 → 模型服务 → 用途分配 → 翻译」选择模型"
            >
              未配置
            </span>
          ) : null}
          <span className="kr-muted">
            {pageRecord?.total && pageTranslated
              ? '本页 ' + pageRecord.done + '/' + pageRecord.total
              : segments.length > 0
                ? '本页 ' + segments.length + ' 段'
                : ''}
            {summaryQuery.data && summaryQuery.data.translatedPages > 0
              ? ' · 全篇 ' + summaryQuery.data.translatedPages + '/' + summaryQuery.data.pages + ' 页'
              : ''}
            {job && job.total > 0
              ? ' · 已译 ' +
                job.done +
                '/' +
                job.total +
                ' 段' +
                (job.failed > 0 ? '（失败 ' + job.failed + ' 段）' : '')
              : ''}
          </span>
        </div>

        <p className="kr-translation__disclaimer">机器翻译（AI 生成）可能出错，引用与判断请核对原文。</p>

        {documentQuery.isError ? (
          <p className="kr-page-error" role="alert">
            读取文献失败：{documentQuery.error.message}
          </p>
        ) : null}
        {pageQuery.isError ? (
          <p className="kr-page-error" role="alert">
            读取译文失败：{pageQuery.error.message}
          </p>
        ) : null}
        {job &&
        (job.status === 'failed' || job.status === 'interrupted' || job.status === 'partial') &&
        job.error ? (
          <p className="kr-page-error" role="alert">
            {job.error}
          </p>
        ) : null}
        {resumable && job ? (
          <p className="kr-translation__notice" role="status">
            上次翻译未完成：已译 {job.done}/{job.total} 段
            {job.failed > 0 ? '，失败 ' + job.failed + ' 段' : ''}。继续时只补缺失/为空的段，
            已译段与人工改译不会覆盖。
            <button
              type="button"
              disabled={running || startAll.isPending || !configQuery.data?.configured}
              onClick={() => startAll.mutate()}
            >
              继续翻译（补缺失段）
            </button>
          </p>
        ) : null}
        {pageRecord?.status === 'error' && pageRecord.error ? (
          <p className="kr-page-error" role="alert">
            本页翻译失败：{pageRecord.error}
          </p>
        ) : null}
        {error ? (
          <p className="kr-page-error" role="alert">
            {error}
            <button type="button" onClick={() => setError('')}>
              关闭
            </button>
          </p>
        ) : null}
        {notice ? (
          <p className="kr-translation__notice" role="status">
            {notice}
            <button type="button" onClick={() => setNotice('')}>
              关闭
            </button>
          </p>
        ) : null}

        {view === 'paragraph' ? renderParagraph() : renderLayout()}
      </div>
    </div>
  );
}
