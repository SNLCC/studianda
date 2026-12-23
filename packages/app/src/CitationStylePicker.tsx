import { useMemo, useState, type JSX } from 'react';
import type { CitationStyleOption } from '@studianda/shared';

/**
 * 引用样式选择器：带搜索、可滚动，样式数量多了也不会把面板撑爆。
 *
 * 插入引用和更新引用两个面板共用；只负责展示与选择，不持有外部状态。
 */
export function CitationStylePicker({
  styles,
  value,
  onChange,
  searchPlaceholder = '搜索引用样式',
  disableNoteStyles = false,
  disableInTextStyles = false
}: {
  styles: CitationStyleOption[];
  value: string;
  onChange: (styleId: string) => void;
  searchPlaceholder?: string;
  /** 加载项还没支持注释体时：注释体样式可见但不可选，避免插成正文上标。 */
  disableNoteStyles?: boolean;
  /** 当前文档是注释体：反向把正文内联样式置灰，避免混用两套锚点。 */
  disableInTextStyles?: boolean;
}): JSX.Element {
  const [query, setQuery] = useState('');
  const normalized = query.trim().toLowerCase();
  const visibleStyles = useMemo(
    () =>
      normalized
        ? styles.filter((style) => style.title.toLowerCase().includes(normalized))
        : styles,
    [styles, normalized]
  );

  return (
    <div className="kr-cite-style-picker">
      <input
        className="kr-cite-style-picker__search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={searchPlaceholder}
        aria-label="搜索引用样式"
      />
      <div className="kr-cite-style-picker__list" role="radiogroup" aria-label="引用样式">
        {visibleStyles.length === 0 ? (
          <p className="kr-muted kr-cite-style-picker__empty">
            {styles.length === 0 ? '尚未导入引用样式。' : '没有匹配的样式。'}
          </p>
        ) : (
          visibleStyles.map((style) => {
            const wrongFamily =
              (style.noteStyle && disableNoteStyles) ||
              (!style.noteStyle && disableInTextStyles);
            return (
              <label
                key={style.id}
                className={
                  style.id === value
                    ? 'kr-cite-style-picker__option is-selected'
                    : 'kr-cite-style-picker__option'
                }
              >
                <input
                  type="radio"
                  name="kr-cite-style"
                  value={style.id}
                  aria-label={style.title}
                  checked={style.id === value}
                  disabled={wrongFamily}
                  onChange={() => onChange(style.id)}
                />
                <span className="kr-cite-style-picker__title">{style.title}</span>
                <span className="kr-cite-style-picker__meta">
                  {style.citationFormat === 'note'
                    ? style.noteStyle && disableNoteStyles
                      ? '注释体（脚注，暂未支持）'
                      : '注释体（脚注）'
                    : style.citationFormat === 'numeric'
                      ? '顺序编码'
                      : '著者-年'}
                  {wrongFamily && !(style.noteStyle && disableNoteStyles)
                    ? ' · 与当前文档类型不一致'
                    : ''}
                  {style.locales.length > 1 ? ` · ${style.locales.join(' / ')}` : ''}
                </span>
              </label>
            );
          })
        )}
      </div>
    </div>
  );
}

/**
 * 预览用文本：数字样式渲染出的参考文献条目自带 `[n]` 前缀，和正文引文拼在一起会像
 * 「[1] [1]标题…」。这里去掉条目开头的编号，避免预览里出现两个序号。
 */
export function splitCitationPreview(
  citationText: string,
  bibliographyText: string
): { citation: string; entry: string } {
  return {
    citation: citationText.trim(),
    entry: bibliographyText.replace(/^\s*\[\d+\]\s*/, '').trim()
  };
}
