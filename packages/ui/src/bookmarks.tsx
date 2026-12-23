import { useEffect, useId, useRef, useState, type JSX } from 'react';
import type {
  BookmarkColor,
  BookmarkPattern,
  BookmarkRecord,
  BookmarkShape,
  UpdateBookmarkInput
} from '@studianda/shared';

/**
 * 页边丝带书签（几何绘制）。
 *
 * 形状、纹样、渐隐都在本文件用 SVG 基础图元画出：不引入第三方图标/图片/字体图形，
 * 也不使用任何实物书签的照片。颜色名与应用现有纸感色板一致。
 */
export const BOOKMARK_COLORS: ReadonlyArray<{
  value: BookmarkColor;
  label: string;
  from: string;
  to: string;
}> = [
  { value: 'celadon', label: '青', from: '#7d9c88', to: '#4d6b5c' },
  { value: 'vermilion', label: '朱', from: '#c9755d', to: '#93422f' },
  { value: 'indigo', label: '靛', from: '#5b7796', to: '#334760' },
  { value: 'amber', label: '秋', from: '#d0a76b', to: '#98703a' },
  { value: 'plum', label: '紫', from: '#9a7b90', to: '#5f4658' },
  { value: 'graphite', label: '墨', from: '#5b5b55', to: '#2d2d2a' }
];

export const BOOKMARK_PATTERNS: ReadonlyArray<{
  value: BookmarkPattern;
  label: string;
  note: string;
}> = [
  { value: 'ridge', label: '山脊', note: '稳健主线，适合长期阅读位置' },
  { value: 'wave', label: '水波', note: '流动的重点，适合长读与关键论证' },
  { value: 'leaf', label: '叶脉', note: '生长中的想法，适合摘录与批注' },
  { value: 'star', label: '星点', note: '零散线索，适合人物、术语与待追条目' },
  { value: 'line', label: '斜纹', note: '快速临时标记，适合待查证' },
  { value: 'grid', label: '方格', note: '结构与框架，适合章节与方法' }
];

export const BOOKMARK_SHAPES: ReadonlyArray<{
  value: BookmarkShape;
  label: string;
  note: string;
}> = [
  { value: 'A', label: 'A · 直裁燕尾', note: '默认阅读位置：长期停留、最安静，同页多条也不吵' },
  { value: 'B', label: 'B · 斜裁一笔', note: '临时标记：待查证、回头再看，轻快不抢眼' },
  { value: 'C', label: 'C · 圆头温润', note: '长读主书签：重点章节与需要慢慢读的页' },
  { value: 'D', label: 'D · 卷边纸感', note: '想法与摘录：纸感更强，适合留住一段灵感' },
  { value: 'E', label: 'E · 窄签', note: '窄边距或同页多条：只占 12px，几乎不挡正文' }
];

const SHAPE_PATHS: Record<BookmarkShape, { w: number; d: string; extra?: string }> = {
  A: { w: 40, d: 'M0 0 H40 V200 L20 224 L0 200 Z' },
  B: { w: 40, d: 'M0 0 H40 V216 L0 198 Z' },
  C: { w: 40, d: 'M0 0 H40 V206 Q40 224 26 224 H14 Q0 224 0 206 Z' },
  D: {
    w: 40,
    d: 'M0 0 H40 V198 C38 218 28 224 18 224 C8 224 0 216 0 202 Z',
    extra: 'M25 224 C32 216 37 209 39 199 L40 224 Z'
  },
  E: { w: 24, d: 'M0 0 H24 V204 Q24 222 12 222 Q0 222 0 204 Z' }
};

function PatternLayer({
  pattern,
  id
}: {
  pattern: BookmarkPattern;
  id: string;
}): JSX.Element {
  switch (pattern) {
    case 'ridge':
      return (
        <pattern id={id} patternUnits="userSpaceOnUse" width="40" height="34">
          <path
            d="M0 26 L10 12 L20 26 L30 12 L40 26"
            fill="none"
            stroke="#fff"
            strokeWidth="1.6"
            strokeLinejoin="round"
            opacity=".7"
          />
          <path
            d="M0 34 L10 20 L20 34 L30 20 L40 34"
            fill="none"
            stroke="#fff"
            strokeWidth="1"
            opacity=".34"
          />
        </pattern>
      );
    case 'wave':
      return (
        <pattern id={id} patternUnits="userSpaceOnUse" width="40" height="28">
          <path
            d="M0 18 Q10 6 20 18 T40 18"
            fill="none"
            stroke="#fff"
            strokeWidth="1.5"
            opacity=".65"
          />
          <path
            d="M0 27 Q10 15 20 27 T40 27"
            fill="none"
            stroke="#fff"
            strokeWidth="1"
            opacity=".32"
          />
        </pattern>
      );
    case 'leaf':
      return (
        <pattern id={id} patternUnits="userSpaceOnUse" width="40" height="40">
          <path d="M20 0 V40" stroke="#fff" strokeWidth="1.3" opacity=".6" />
          <path
            d="M20 8 L9 17 M20 8 L31 17 M20 20 L7 31 M20 20 L33 31 M20 30 L13 37 M20 30 L27 37"
            fill="none"
            stroke="#fff"
            strokeWidth="1.1"
            opacity=".55"
          />
        </pattern>
      );
    case 'star':
      return (
        <pattern id={id} patternUnits="userSpaceOnUse" width="40" height="40">
          <path
            d="M9 11 L24 18 L15 31 L31 28"
            fill="none"
            stroke="#fff"
            strokeWidth=".9"
            opacity=".38"
          />
          <circle cx="9" cy="11" r="1.7" fill="#fff" opacity=".85" />
          <circle cx="24" cy="18" r="1.2" fill="#fff" opacity=".7" />
          <circle cx="15" cy="31" r="1.5" fill="#fff" opacity=".8" />
          <circle cx="31" cy="28" r="1" fill="#fff" opacity=".6" />
        </pattern>
      );
    case 'line':
      return (
        <pattern id={id} patternUnits="userSpaceOnUse" width="28" height="28">
          <path
            d="M-8 28 L28 -8 M0 36 L36 0"
            stroke="#fff"
            strokeWidth="1.3"
            opacity=".45"
          />
        </pattern>
      );
    case 'grid':
      return (
        <pattern id={id} patternUnits="userSpaceOnUse" width="18" height="18">
          <path d="M18 0 H0 V18" fill="none" stroke="#fff" strokeWidth=".9" opacity=".45" />
        </pattern>
      );
    default:
      return <></>;
  }
}

export interface BookmarkRibbonProps {
  shape: BookmarkShape;
  color: BookmarkColor;
  pattern: BookmarkPattern;
  /** 1x 宽度（px）；高度按设计比例自动算。 */
  width?: number;
  /** 页面上默认开启末端渐隐；清单缩略图可关掉，便于看清剪裁与纹样。 */
  fade?: boolean;
  className?: string;
}

/** 单条丝带：纯 SVG，无外部资源。 */
export function BookmarkRibbon({
  shape,
  color,
  pattern,
  width,
  fade = true,
  className
}: BookmarkRibbonProps): JSX.Element {
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const gradientId = `bm-g-${rawId}`;
  const patternId = `bm-p-${rawId}`;
  const sheenId = `bm-s-${rawId}`;
  const fadeId = `bm-f-${rawId}`;
  const maskId = `bm-m-${rawId}`;
  const geometry = SHAPE_PATHS[shape] ?? SHAPE_PATHS.A!;
  const palette = BOOKMARK_COLORS.find((item) => item.value === color) ?? BOOKMARK_COLORS[0]!;
  const resolvedWidth = width ?? (shape === 'E' ? 12 : 22);
  const height = (resolvedWidth * 230) / geometry.w;
  return (
    <svg
      className={className ? `kr-bookmark-ribbon ${className}` : 'kr-bookmark-ribbon'}
      viewBox={`0 0 ${geometry.w} 230`}
      width={resolvedWidth}
      height={height}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={palette.from} />
          <stop offset="1" stopColor={palette.to} />
        </linearGradient>
        {/* 左右极淡的暗边：让纸带有一点卷曲的明暗，而不是一块纯色硬边。 */}
        <linearGradient id={sheenId} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#000" stopOpacity=".10" />
          <stop offset=".16" stopColor="#000" stopOpacity="0" />
          <stop offset=".84" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity=".12" />
        </linearGradient>
        <linearGradient id={fadeId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="1" />
          <stop offset=".78" stopColor="#fff" stopOpacity="1" />
          <stop offset=".94" stopColor="#fff" stopOpacity=".35" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <mask
          id={maskId}
          maskUnits="objectBoundingBox"
          maskContentUnits="objectBoundingBox"
        >
          <rect width="1" height="1" fill={`url(#${fadeId})`} />
        </mask>
        <PatternLayer pattern={pattern} id={patternId} />
      </defs>
      {fade ? (
        <g mask={`url(#${maskId})`}>
          <path d={geometry.d} fill={`url(#${gradientId})`} />
          <path d={geometry.d} fill={`url(#${patternId})`} opacity=".72" />
          <path d={geometry.d} fill={`url(#${sheenId})`} />
          {geometry.extra ? (
            <>
              <path d={geometry.extra} fill="rgba(30,24,18,.22)" />
              <path
                d={geometry.extra}
                fill="none"
                stroke="rgba(255,255,255,.34)"
                strokeWidth="1.2"
                strokeLinecap="round"
              />
            </>
          ) : null}
        </g>
      ) : (
        <g>
          <path d={geometry.d} fill={`url(#${gradientId})`} />
          <path d={geometry.d} fill={`url(#${patternId})`} opacity=".72" />
          <path d={geometry.d} fill={`url(#${sheenId})`} />
          {geometry.extra ? (
            <>
              <path d={geometry.extra} fill="rgba(30,24,18,.22)" />
              <path
                d={geometry.extra}
                fill="none"
                stroke="rgba(255,255,255,.34)"
                strokeWidth="1.2"
                strokeLinecap="round"
              />
            </>
          ) : null}
        </g>
      )}
    </svg>
  );
}

export interface BookmarksPanelProps {
  bookmarks: BookmarkRecord[];
  currentPage: number;
  totalPages: number;
  busy?: boolean;
  /** 打开面板时要直接进入编辑的书签（例如点了页边丝带）。 */
  focusId?: string | null;
  onCreate(page: number): void;
  onUpdate(bookmarkId: string, input: UpdateBookmarkInput): void;
  onDelete(bookmarkId: string): void;
  onJump(bookmark: BookmarkRecord): void;
  onClose(): void;
}

interface Draft {
  shape: BookmarkShape;
  color: BookmarkColor;
  pattern: BookmarkPattern;
  label: string;
}

function draftOf(bookmark: BookmarkRecord): Draft {
  return {
    shape: bookmark.shape,
    color: bookmark.color,
    pattern: bookmark.pattern,
    label: bookmark.label
  };
}

/**
 * 书签清单：按页列出、可编辑样式/标签，点条目跳转。
 *
 * 与页边丝带共用同一套颜色/纹样枚举；这里不重复画丝带，只显示小尺寸预览。
 */
export function BookmarksPanel({
  bookmarks,
  currentPage,
  totalPages,
  busy = false,
  focusId,
  onCreate,
  onUpdate,
  onDelete,
  onJump,
  onClose
}: BookmarksPanelProps): JSX.Element {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>({
    shape: 'A',
    color: 'celadon',
    pattern: 'ridge',
    label: ''
  });
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [jumpingId, setJumpingId] = useState<string | null>(null);
  const [updatedId, setUpdatedId] = useState<string | null>(null);
  const lastFocusRef = useRef<string | null>(null);

  useEffect(() => {
    if (!focusId) {
      lastFocusRef.current = null;
      return;
    }
    // 只在「聚焦目标变化」时打开编辑器：列表刷新（保存/删除/改色）不能把用户
    // 正在编辑的另一条重新顶掉。新建后 focusId 变成新 id，仍会触发一次。
    if (lastFocusRef.current === focusId) return;
    const bookmark = bookmarks.find((item) => item.id === focusId);
    if (!bookmark) return;
    lastFocusRef.current = focusId;
    setEditingId(bookmark.id);
    setDraft(draftOf(bookmark));
  }, [focusId, bookmarks]);

  useEffect(() => {
    if (editingId && !bookmarks.some((item) => item.id === editingId)) {
      setEditingId(null);
    }
  }, [bookmarks, editingId]);

  const startEdit = (bookmark: BookmarkRecord): void => {
    setEditingId(bookmark.id);
    setDraft(draftOf(bookmark));
    setConfirmId(null);
  };

  const save = (): void => {
    if (!editingId) return;
    const id = editingId;
    onUpdate(id, draft);
    setEditingId(null);
    setUpdatedId(id);
    window.setTimeout(() => {
      setUpdatedId((current) => (current === id ? null : current));
    }, 420);
  };

  const remove = (id: string): void => {
    setConfirmId(null);
    setEditingId((current) => (current === id ? null : current));
    setRemovingId(id);
    window.setTimeout(() => {
      onDelete(id);
      setRemovingId((current) => (current === id ? null : current));
    }, 180);
  };

  const jump = (bookmark: BookmarkRecord): void => {
    setJumpingId(bookmark.id);
    window.setTimeout(() => {
      onJump(bookmark);
      setJumpingId(null);
    }, 160);
  };

  return (
    <div className="kr-bookmarks" role="dialog" aria-label="书签清单">
      <div className="kr-bookmarks__head">
        <div>
          <strong>书签</strong>
          <span>{bookmarks.length > 0 ? `共 ${bookmarks.length} 条` : '还没有书签'}</span>
        </div>
        <button type="button" className="kr-bookmarks__close" onClick={onClose} aria-label="关闭书签">
          ×
        </button>
      </div>

      <div className="kr-bookmarks__add">
        <button
          type="button"
          className="kr-bookmarks__add-btn"
          disabled={busy}
          onClick={() => onCreate(currentPage)}
        >
          <span className="kr-bookmarks__add-mark">＋</span>
          在第 {currentPage} 页加一条书签
        </button>
        <small>
          第 {currentPage} 页 / 共 {totalPages} 页 · 同一页可以有多条
        </small>
      </div>

      {bookmarks.length === 0 ? (
        <p className="kr-bookmarks__empty">
          把当前页夹上书签，之后从清单或页边丝带回到这里。书签只保存在本机。
        </p>
      ) : (
        <ul className="kr-bookmarks__list">
          {bookmarks.map((bookmark) => {
            const editing = editingId === bookmark.id;
            const confirming = confirmId === bookmark.id;
            // 编辑时列表行里的丝带就是预览：不再额外画一块预览卡，避免同一枚书签出现三次。
            const previewShape = editing ? draft.shape : bookmark.shape;
            const previewColor = editing ? draft.color : bookmark.color;
            const previewPattern = editing ? draft.pattern : bookmark.pattern;
            return (
              <li
                key={bookmark.id}
                className={`kr-bookmarks__item${editing ? ' is-editing' : ''}${
                  removingId === bookmark.id ? ' is-removing' : ''
                }${jumpingId === bookmark.id ? ' is-jumping' : ''}${
                  updatedId === bookmark.id ? ' is-updated' : ''
                }`}
              >
                {editing ? (
                  <div className="kr-bookmarks__edit">
                    <div className="kr-bookmarks__edit-preview">
                      <button
                        type="button"
                        className="kr-bookmarks__edit-jump"
                        onClick={() => jump(bookmark)}
                        title={`跳到第 ${bookmark.page} 页`}
                      >
                        <BookmarkRibbon
                          shape={previewShape}
                          color={previewColor}
                          pattern={previewPattern}
                          width={previewShape === 'E' ? 12 : 20}
                          fade={false}
                        />
                        <span className="kr-bookmarks__meta">
                          <strong>第 {bookmark.page} 页</strong>
                        </span>
                      </button>
                      <span className="kr-bookmarks__row-live">实时预览</span>
                    </div>
                    <div className="kr-bookmarks__edit-fields">
                      <label className="kr-bookmarks__edit-field">
                        <span>剪裁</span>
                        <select
                          value={draft.shape}
                          onChange={(event) =>
                            setDraft((current) => ({
                              ...current,
                              shape: event.target.value as BookmarkShape
                            }))
                          }
                        >
                          {BOOKMARK_SHAPES.map((item) => (
                            <option key={item.value} value={item.value} title={item.note}>
                              {item.label}
                            </option>
                          ))}
                        </select>
                        <small className="kr-bookmarks__edit-hint">
                          {BOOKMARK_SHAPES.find((item) => item.value === draft.shape)?.note}
                        </small>
                      </label>
                      <label className="kr-bookmarks__edit-field">
                        <span>纹样</span>
                        <select
                          value={draft.pattern}
                          onChange={(event) =>
                            setDraft((current) => ({
                              ...current,
                              pattern: event.target.value as BookmarkPattern
                            }))
                          }
                        >
                          {BOOKMARK_PATTERNS.map((item) => (
                            <option key={item.value} value={item.value} title={item.note}>
                              {item.label}
                            </option>
                          ))}
                        </select>
                        <small className="kr-bookmarks__edit-hint">
                          {BOOKMARK_PATTERNS.find((item) => item.value === draft.pattern)?.note}
                        </small>
                      </label>
                      <label className="kr-bookmarks__edit-field">
                        <span>
                          标签<em>可选</em>
                        </span>
                        <input
                          value={draft.label}
                          maxLength={80}
                          placeholder="如：方法论 / 关键论证"
                          title={draft.label}
                          aria-label="标签（可选）"
                          onChange={(event) =>
                            setDraft((current) => ({ ...current, label: event.target.value }))
                          }
                        />
                      </label>
                      <div className="kr-bookmarks__edit-field">
                        <span>颜色</span>
                        <div className="kr-bookmarks__colors" role="group" aria-label="书签颜色">
                          {BOOKMARK_COLORS.map((item) => (
                            <button
                              key={item.value}
                              type="button"
                              title={item.label}
                              aria-label={item.label}
                              aria-pressed={draft.color === item.value}
                              className={draft.color === item.value ? 'is-active' : ''}
                              style={{
                                background: `linear-gradient(to bottom, ${item.from}, ${item.to})`
                              }}
                              onClick={() =>
                                setDraft((current) => ({ ...current, color: item.value }))
                              }
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                    <div className="kr-bookmarks__edit-actions">
                      <button type="button" onClick={() => setEditingId(null)}>
                        取消
                      </button>
                      <button
                        type="button"
                        className="kr-bookmarks__primary"
                        disabled={busy}
                        onClick={save}
                      >
                        保存
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="kr-bookmarks__row">
                  <button
                    type="button"
                    className="kr-bookmarks__jump"
                    onClick={() => jump(bookmark)}
                    title={`跳到第 ${bookmark.page} 页`}
                  >
                    <BookmarkRibbon
                      shape={previewShape}
                      color={previewColor}
                      pattern={previewPattern}
                      width={previewShape === 'E' ? 9 : 14}
                      fade={false}
                    />
                    <span className="kr-bookmarks__meta">
                      <strong>第 {bookmark.page} 页</strong>
                      <span title={bookmark.label || undefined}>
                        {bookmark.label ||
                          `${BOOKMARK_COLORS.find((item) => item.value === previewColor)?.label ?? ''} · ${
                            BOOKMARK_PATTERNS.find((item) => item.value === previewPattern)
                              ?.label ?? ''
                          }`}
                      </span>
                    </span>
                  </button>
                  <div className="kr-bookmarks__actions">
                    <button type="button" onClick={() => startEdit(bookmark)}>
                      改
                    </button>
                    {confirming ? (
                      <>
                        <button
                          type="button"
                          className="is-danger"
                          disabled={busy}
                          onClick={() => remove(bookmark.id)}
                        >
                          确认删除
                        </button>
                        <button type="button" onClick={() => setConfirmId(null)}>
                          取消
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmId(bookmark.id);
                          setEditingId(null);
                        }}
                      >
                        删
                      </button>
                    )}
                  </div>
                </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="kr-bookmarks__note">书签只做阅读位置标记，不进入检索与问答；删除文献时一并删除。</p>
    </div>
  );
}
