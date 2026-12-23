/**
 * Word 式写作功能区：页签（开始 / 插入 / 排版 / 审阅）+ 页签内容 + 「模板与手动设置」面板。
 *
 * 设计取舍：
 * - 只把 WritingView 里已有的控件搬进页签，不在这里新增业务逻辑；所有动作仍由 WritingView 传入。
 * - 四个页签的 tabpanel 全部挂载，非激活页签用 `.kr-writing__ribbon-panel.is-inactive` 的
 *   `display:none` 隐藏（样式见 packages/ui/src/styles/styles.css 末尾）。这样：
 *   1) 隐藏页签里的控件仍能通过现有测试的 aria-label / role 查询命中，避免大改测试；
 *   2) display:none 的节点不会进入无障碍树与 tab 顺序，屏幕阅读器只会读到当前页签。
 * - v0.1.52：引用并入「插入」（Word 的引用页签只有引用相关项，这里量少且和插入同类），
 *   视图并入「审阅」（两者原本都只有 AI 浮窗/统计/显示开关，重复）；功能区可收起。
 * - 「模板与手动设置」的冲突判定是纯函数（summarizeTemplateFormats / collectManualFormats /
 *   buildFormatConflicts），便于单测与复用；具体清除动作与持久化留在 WritingView。
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type {
  ManuscriptBibliographyGroup,
  ManuscriptBibliographySettings,
  ManuscriptBlock,
  ManuscriptFile,
  ManuscriptHeaderFooterSettings,
  ManuscriptLayoutSettings,
  ManuscriptPageSetup,
  ManuscriptSectionSettings,
  TypesetTemplateDetail
} from '@studianda/shared';

export type WritingRibbonTabId = 'home' | 'insert' | 'layout' | 'review';

export interface WritingRibbonTab {
  id: WritingRibbonTabId;
  label: string;
  panel: ReactNode;
}

export interface WritingRibbonProps {
  tabs: readonly WritingRibbonTab[];
  activeTabId: WritingRibbonTabId;
  onTabChange: (id: WritingRibbonTabId) => void;
  /** 功能区是否收起（只留页签条）。 */
  collapsed?: boolean;
  /** 切换收起/展开；双击页签条与右下角按钮都走它。 */
  onToggleCollapsed?: () => void;
  /** 页签条的 aria-label（默认「写作工具页签」）。 */
  label?: string;
}

/**
 * Word 式页签条 + 分页面板。
 *
 * 键盘可达：tablist 内左右方向键循环切换（Home / End 跳到首尾），激活后焦点跟随到新页签；
 * 非激活页签 tabIndex=-1，符合 WAI-ARIA Tabs 模式。
 */
export function WritingRibbon({
  tabs,
  activeTabId,
  onTabChange,
  collapsed = false,
  onToggleCollapsed,
  label = '写作工具页签'
}: WritingRibbonProps) {
  const tabRefs = useRef(new Map<WritingRibbonTabId, HTMLButtonElement | null>());

  const activateAt = (index: number): void => {
    if (tabs.length === 0) return;
    const normalized = ((index % tabs.length) + tabs.length) % tabs.length;
    const target = tabs[normalized];
    if (!target) return;
    onTabChange(target.id);
    // 焦点跟随页签（WAI-ARIA Tabs 的自动激活模式）。
    tabRefs.current.get(target.id)?.focus();
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    switch (event.key) {
      case 'ArrowRight':
        event.preventDefault();
        activateAt(index + 1);
        break;
      case 'ArrowLeft':
        event.preventDefault();
        activateAt(index - 1);
        break;
      case 'Home':
        event.preventDefault();
        activateAt(0);
        break;
      case 'End':
        event.preventDefault();
        activateAt(tabs.length - 1);
        break;
      default:
        break;
    }
  };

  return (
    <div className={`kr-writing__ribbon${collapsed ? ' is-collapsed' : ''}`}>
      <div
        className="kr-writing__ribbon-tabbar"
        // Word 习惯：双击页签条收起/展开功能区（等价 Ctrl+F1）。
        onDoubleClick={(event) => {
          if ((event.target as Element | null)?.closest('button')?.dataset.role === 'collapse') return;
          onToggleCollapsed?.();
        }}
      >
        <div className="kr-writing__ribbon-tabs" role="tablist" aria-label={label}>
          {tabs.map((tab, index) => {
            const selected = tab.id === activeTabId;
            return (
              <button
                key={tab.id}
                ref={(element) => {
                  tabRefs.current.set(tab.id, element);
                }}
                type="button"
                role="tab"
                id={`kr-writing-ribbon-tab-${tab.id}`}
                className={`kr-writing__ribbon-tab${selected ? ' is-active' : ''}`}
                aria-selected={selected}
                aria-controls={`kr-writing-ribbon-panel-${tab.id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => onTabChange(tab.id)}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
        {onToggleCollapsed ? (
          <button
            type="button"
            data-role="collapse"
            className="kr-writing__ribbon-collapse"
            aria-expanded={!collapsed}
            aria-label={collapsed ? '展开功能区' : '收起功能区'}
            title={collapsed ? '展开功能区（Ctrl+F1 或双击页签）' : '收起功能区（Ctrl+F1 或双击页签）'}
            onClick={onToggleCollapsed}
          >
            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
              <path
                d={collapsed ? 'M4 6.5 8 10l4-3.5' : 'M4 9.5 8 6l4 3.5'}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        ) : null}
      </div>
      {tabs.map((tab) => {
        const selected = tab.id === activeTabId;
        return (
          <div
            key={tab.id}
            role="tabpanel"
            id={`kr-writing-ribbon-panel-${tab.id}`}
            aria-labelledby={`kr-writing-ribbon-tab-${tab.id}`}
            data-active={selected ? 'true' : 'false'}
            className={`kr-writing__ribbon-panel${selected ? ' is-active' : ' is-inactive'}`}
          >
            {tab.panel}
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------ 模板与手动设置 ------------------------------ */

export type FormatDecision = 'manual' | 'template';

export interface TemplateFormatField {
  label: string;
  value: string;
}

export interface TemplateFormatSummary {
  templateName: string | null;
  /** 模板 manifest 能读到的关键格式（字体 / 字号 / 标题样式 / 页边距 / 纸张）。 */
  fields: TemplateFormatField[];
  /** manifest 没有解析出的字段；面板里注明「模板未提供」，不猜。 */
  missingFields: string[];
  /** 模板能提供的标题级别（用于「以模板为准」时把不支持的标题级别落到最近级别）。 */
  headingLevels: number[];
}

const TWIPS_PER_CM = 567;

function twipsToCm(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '';
  return `${(value / TWIPS_PER_CM).toFixed(2)} cm`;
}

/** 把模板详情（manifest）折算成面板里展示的关键格式；拿不到的字段放进 missingFields。 */
export function summarizeTemplateFormats(
  detail: TypesetTemplateDetail | null | undefined,
  templateName: string | null
): TemplateFormatSummary {
  if (!templateName) {
    return {
      templateName: null,
      fields: [],
      missingFields: ['正文字体', '正文字号', '行距', '页边距', '栏数'],
      headingLevels: []
    };
  }
  const fields: TemplateFormatField[] = [];
  const missingFields: string[] = [];
  const styles = detail?.styles ?? [];
  const bodyStyle =
    styles.find((style) => style.type !== 'character' && /正文|body|normal/i.test(style.name)) ??
    styles.find((style) => style.type !== 'character');
  if (bodyStyle) {
    const fonts = [bodyStyle.eastAsiaFont, bodyStyle.latinFont].filter(
      (font): font is string => typeof font === 'string' && font.trim().length > 0
    );
    if (fonts.length > 0) fields.push({ label: '正文字体', value: [...new Set(fonts)].join(' / ') });
    else missingFields.push('正文字体');
    if (typeof bodyStyle.sizePt === 'number' && bodyStyle.sizePt > 0) {
      fields.push({ label: '正文字号', value: `${bodyStyle.sizePt} pt` });
    } else {
      missingFields.push('正文字号');
    }
  } else {
    missingFields.push('正文字体', '正文字号');
  }
  const headingStyles = styles.filter((style) => /标题|heading/i.test(style.name));
  if (headingStyles.length > 0) {
    fields.push({
      label: '标题样式',
      value: headingStyles.slice(0, 6).map((style) => style.name).join('、')
    });
  } else {
    missingFields.push('标题样式');
  }
  const pageSetup = detail?.sections?.[0]?.pageSetup;
  if (pageSetup) {
    const margins = [
      ['上', pageSetup.topMarginTw],
      ['下', pageSetup.bottomMarginTw],
      ['左', pageSetup.leftMarginTw],
      ['右', pageSetup.rightMarginTw]
    ]
      .map(([side, value]) => {
        const text = twipsToCm(typeof value === 'number' ? value : undefined);
        return text ? `${side} ${text}` : '';
      })
      .filter(Boolean)
      .join(' / ');
    if (margins) fields.push({ label: '页边距', value: margins });
    else missingFields.push('页边距');
    const paper = [twipsToCm(pageSetup.widthTw), twipsToCm(pageSetup.heightTw)].filter(Boolean);
    if (paper.length === 2) fields.push({ label: '纸张', value: paper.join(' × ') });
  } else {
    missingFields.push('页边距', '纸张');
  }
  // 行距 / 栏数 / 段落对齐 / 表格样式在模板 manifest v1 里没有解析字段，如实标注。
  missingFields.push('行距', '栏数', '段落对齐', '表格样式');
  return {
    templateName,
    fields,
    missingFields: [...new Set(missingFields)],
    headingLevels: detail?.capabilities?.headingLevels ?? []
  };
}

export type ManualFormatScope = 'heading' | 'list' | 'table' | 'quote';

export interface ManualFormatItem {
  /**
   * 稳定 key（同时作为持久化 decisions 的键）：heading-level / list-style / table-style / quote-block。
   * 用「类别」而不是「具体样式值」做键，清除手动样式后同一项仍然存在，面板上的选择不会丢。
   */
  key: string;
  scope: ManualFormatScope;
  label: string;
  /** 该类别的具体手动取值（如「1 级、2 级」「三线表」）。 */
  values: string[];
  count: number;
}

const LIST_STYLE_LABELS: Record<string, string> = {
  bullet: '实心圆点',
  circle: '空心圆点',
  square: '方块',
  decimal: '数字',
  'lower-alpha': '小写字母',
  'upper-alpha': '大写字母',
  'lower-roman': '小写罗马',
  'upper-roman': '大写罗马'
};

const TABLE_STYLE_LABELS: Record<string, string> = {
  grid: '网格表',
  'three-line': '三线表',
  plain: '无框线'
};

const SCOPE_META: Record<ManualFormatScope, { key: string; label: string }> = {
  heading: { key: 'heading-level', label: '标题级别' },
  list: { key: 'list-style', label: '列表样式' },
  table: { key: 'table-style', label: '表格样式' },
  quote: { key: 'quote-block', label: '引用块' }
};

/** 盘点稿件里用户手动设置的块级格式（标题级别 / 列表样式 / 表格样式 / 引用块），按类别聚合。 */
export function collectManualFormats(manuscript: ManuscriptFile | null | undefined): ManualFormatItem[] {
  if (!manuscript) return [];
  const items = new Map<string, ManualFormatItem>();
  const add = (scope: ManualFormatScope, value: string): void => {
    const meta = SCOPE_META[scope];
    const found = items.get(meta.key);
    if (found) {
      found.count += 1;
      if (!found.values.includes(value)) found.values.push(value);
    } else {
      items.set(meta.key, { key: meta.key, scope, label: meta.label, values: [value], count: 1 });
    }
  };
  const addBlock = (block: ManuscriptBlock): void => {
    if (block.type === 'heading') {
      add('heading', `${block.level} 级`);
    } else if (block.type === 'list') {
      const listStyle = block.listStyle ?? (block.ordered ? 'decimal' : 'bullet');
      add('list', LIST_STYLE_LABELS[listStyle] ?? listStyle);
    } else if (block.type === 'table') {
      const tableStyle = block.tableStyle ?? 'grid';
      add('table', TABLE_STYLE_LABELS[tableStyle] ?? tableStyle);
    } else if (block.type === 'quote') {
      add('quote', '引用块');
    }
  };
  for (const block of manuscript.body) addBlock(block);
  return [...items.values()];
}

export interface FormatConflict {
  item: ManualFormatItem;
  /** 模板对该项的已知规定；null 表示模板 manifest 里没有可读字段。 */
  templateValue: string | null;
}

/** 模板已选时，把手动设置与模板规定配对；未选模板不算冲突（手动设置就是最终样式）。 */
export function buildFormatConflicts(
  manual: readonly ManualFormatItem[],
  summary: TemplateFormatSummary
): FormatConflict[] {
  if (!summary.templateName) return [];
  return manual.map((item) => ({ item, templateValue: templateValueFor(item, summary) }));
}

function templateValueFor(item: ManualFormatItem, summary: TemplateFormatSummary): string | null {
  const bodyText = summary.fields
    .filter((field) => field.label === '正文字体' || field.label === '正文字号')
    .map((field) => `${field.label} ${field.value}`)
    .join(' · ');
  if (item.scope === 'heading') {
    const headingField = summary.fields.find((field) => field.label === '标题样式');
    if (headingField) return `${headingField.value}（模板标题样式）`;
    if (summary.headingLevels.length > 0) return `标题 ${summary.headingLevels.join(' / ')} 级`;
    return null;
  }
  if (item.scope === 'list') return bodyText ? `${bodyText}（列表项随正文样式）` : null;
  if (item.scope === 'table') return bodyText ? `${bodyText}（模板未单列表格样式）` : null;
  return bodyText || null;
}

export interface WritingTemplateConflictPanelProps {
  manuscript: ManuscriptFile | null;
  templateName: string | null;
  templateDetail: TypesetTemplateDetail | null;
  loading: boolean;
  errorMessage: string | null;
  decisions: Record<string, FormatDecision>;
  onDecide: (item: ManualFormatItem, decision: FormatDecision) => void;
  /** 整体版式来源（纸张/页边距/分栏/页眉页脚）；缺省 template。 */
  layoutPriority?: 'template' | 'manuscript';
  onLayoutPriorityChange?(priority: 'template' | 'manuscript'): void;
  onClose: () => void;
}

/**
 * 「模板与手动设置」面板：展示模板规定的关键格式、本稿手动覆盖项，并让作者逐项选择
 * 「以模板为准（清除手动设置）」或「保留手动设置（导出时优先）」。
 * 面板只负责展示与回调；清除格式、保存选择、导出提示都在 WritingView 里做。
 */
export function WritingTemplateConflictPanel({
  manuscript,
  templateName,
  templateDetail,
  loading,
  errorMessage,
  decisions,
  onDecide,
  layoutPriority,
  onLayoutPriorityChange,
  onClose
}: WritingTemplateConflictPanelProps) {
  const summary = summarizeTemplateFormats(templateDetail, templateName);
  const manual = collectManualFormats(manuscript);
  const conflicts = buildFormatConflicts(manual, summary);
  return (
    <section className="kr-writing__conflict kr-panel" role="region" aria-label="模板与手动设置">
      <div className="kr-writing__conflict-head">
        <div>
          <h3>模板与手动设置</h3>
          <p className="kr-muted">
            当前模板：<strong>{templateName ?? '未选择模板'}</strong>
            {templateName ? '。模板样式在导出时套用；下面的手动设置会与模板规定比较。' : '。选择排版模板后可在这里逐项处理冲突。'}
          </p>
        </div>
        <button type="button" className="kr-ghost" aria-label="关闭模板与手动设置面板" onClick={onClose}>
          ×
        </button>
      </div>
      {onLayoutPriorityChange ? (
        <fieldset className="kr-writing__conflict-layout">
          <legend>整体版式（纸张 / 页边距 / 分栏 / 页眉页脚）</legend>
          <label>
            <input
              type="radio"
              name="conflict-layout-priority"
              aria-label="整体版式以模板为准"
              checked={(layoutPriority ?? 'template') === 'template'}
              onChange={() => onLayoutPriorityChange('template')}
            />
            以模板为准（推荐；稿件值只在模板没有时兜底）
          </label>
          <label>
            <input
              type="radio"
              name="conflict-layout-priority"
              aria-label="整体版式以稿件为准"
              checked={layoutPriority === 'manuscript'}
              onChange={() => onLayoutPriorityChange('manuscript')}
            />
            以稿件设置为准（覆盖模板）
          </label>
        </fieldset>
      ) : null}
      {loading ? <p className="kr-muted">正在读取模板格式…</p> : null}
      {errorMessage ? (
        <p className="kr-page-error" role="alert">
          读取模板格式失败：{errorMessage}
        </p>
      ) : null}
      <div className="kr-writing__conflict-columns">
        <div className="kr-writing__conflict-column">
          <h4>模板规定</h4>
          {summary.fields.length > 0 ? (
            <ul className="kr-writing__conflict-list" data-testid="template-format-fields">
              {summary.fields.map((field) => (
                <li key={field.label}>
                  <span className="kr-writing__conflict-label">{field.label}</span>
                  <span className="kr-writing__conflict-value">{field.value}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="kr-muted">{templateName ? '模板 manifest 里没有可读的格式字段。' : '尚未选择模板。'}</p>
          )}
          {templateName && summary.missingFields.length > 0 ? (
            <p className="kr-writing__conflict-missing">
              模板未提供（manifest 未解析）：{summary.missingFields.join('、')}
            </p>
          ) : null}
        </div>
        <div className="kr-writing__conflict-column">
          <h4>本稿手动覆盖</h4>
          {conflicts.length === 0 ? (
            <p className="kr-muted">未发现手动覆盖的标题 / 列表 / 表格 / 引用块格式。</p>
          ) : (
            <ul className="kr-writing__conflict-list" data-testid="manual-format-fields">
              {conflicts.map(({ item, templateValue }) => {
                const decision = decisions[item.key];
                return (
                  <li key={item.key} data-testid={`format-conflict-${item.key}`} data-decision={decision ?? 'unset'}>
                    <div className="kr-writing__conflict-item-head">
                      <span className="kr-writing__conflict-label">{item.label}</span>
                      <span className="kr-writing__conflict-values">{item.values.join('、')}</span>
                      <span className="kr-writing__conflict-count">{item.count} 处</span>
                      <span className={`kr-writing__conflict-badge is-${decision ?? 'unset'}`}>
                        {decision === 'template' ? '以模板为准' : decision === 'manual' ? '保留手动' : '未选择'}
                      </span>
                    </div>
                    <p className="kr-writing__conflict-compare">
                      模板：{templateValue ?? '模板未声明该格式（导出时仍按文档设置）'}
                    </p>
                    <div className="kr-writing__conflict-actions">
                      <button
                        type="button"
                        className="kr-ghost"
                        disabled={!templateName}
                        aria-label={`以模板为准：${item.label}`}
                        onClick={() => onDecide(item, 'template')}
                      >
                        以模板为准（清除手动设置）
                      </button>
                      <button
                        type="button"
                        className="kr-ghost"
                        disabled={!templateName}
                        aria-label={`保留手动设置：${item.label}`}
                        onClick={() => onDecide(item, 'manual')}
                      >
                        保留手动设置（导出时优先）
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
      <p className="kr-writing__conflict-foot kr-muted">
        选择保存在本机（localStorage，按稿件记）。标题级别属于结构属性：「以模板为准」只采用模板标题样式，不改大纲层级；
        列表 / 表格样式会被清除，导出时交给模板与默认样式。保留手动设置时导出不阻断，只在导出前提示「模板会被部分覆盖」。
      </p>
    </section>
  );
}

/* ------------------------------ 页面设置（Word 式） ------------------------------ */

/** A4 默认页面设置（twips）：21 × 29.7cm，上下 2.54cm / 左右 3.17cm，页眉页脚 1.5cm。 */
const DEFAULT_PAGE_SETUP: Required<
  Pick<
    ManuscriptPageSetup,
    | 'widthTw'
    | 'heightTw'
    | 'topMarginTw'
    | 'bottomMarginTw'
    | 'leftMarginTw'
    | 'rightMarginTw'
    | 'headerTw'
    | 'footerTw'
  >
> = {
  widthTw: 11906,
  heightTw: 16838,
  topMarginTw: 1440,
  bottomMarginTw: 1440,
  leftMarginTw: 1800,
  rightMarginTw: 1800,
  headerTw: 851,
  footerTw: 851
};

type PageSetupTab = 'margins' | 'paper' | 'layout' | 'headerFooter' | 'sections';

export interface WritingPageSetupDialogProps {
  open: boolean;
  /** 当前稿件的版面设置（`settings.layout`）。 */
  layout: ManuscriptLayoutSettings | undefined;
  /** 确定：写回 `settings.layout`。 */
  onChange(next: ManuscriptLayoutSettings): void;
  onClose(): void;
  /** 顶层正文块，用于「从哪一块之前分节」下拉。 */
  blockOptions: ReadonlyArray<{ id: string; label: string }>;
  /** 当前光标/选中块，添加分节符时的默认位置。 */
  selectedBlockId?: string | null;
  /** 模板抽取到的页边距/纸张，只用于占位提示。 */
  templateHints?: { margins?: string; paper?: string } | null;
}

/** 数字输入：value 是 cm，写回 twips；空串 = 删除该字段（沿用模板）。 */
function twipsField(
  page: ManuscriptPageSetup,
  key: keyof ManuscriptPageSetup,
  onChange: (patch: Partial<ManuscriptPageSetup>) => void,
  options: { label: string; fallback: number; min?: number; max?: number }
) {
  const raw = page[key];
  const value = typeof raw === 'number' ? raw : options.fallback;
  return (
    <label className="kr-writing__page-setup-field">
      <span>{options.label}</span>
      <span className="kr-writing__page-setup-input">
        <input
          type="number"
          min={options.min ?? 0}
          max={options.max ?? 60}
          step={0.1}
          aria-label={options.label}
          value={Number((value / TWIPS_PER_CM).toFixed(2))}
          onChange={(event) => {
            const next = Number(event.target.value);
            if (!Number.isFinite(next) || next < 0) return;
            onChange({ [key]: Math.round(next * TWIPS_PER_CM) });
          }}
        />
        <span className="kr-writing__page-setup-unit">cm</span>
      </span>
    </label>
  );
}

/**
 * Word 式「页面设置」对话框（v0.1.52）。
 *
 * 目的：把 v0.1.51 那个「页眉页脚与分栏」的散装表单换成 Word 用户熟悉的结构——
 * 左边五个页签（页边距 / 纸张 / 版式 / 页眉页脚 / 分节），中间是当前页签的表单，
 * 右下角「确定 / 取消」。改动先落在本地草稿，确定后才写回 `settings.layout`；
 * 写作界面按这份设置实时排布纸张与页眉页脚（不再只在导出时生效）。
 */
export function WritingPageSetupDialog({
  open,
  layout,
  onChange,
  onClose,
  blockOptions,
  selectedBlockId,
  templateHints
}: WritingPageSetupDialogProps) {
  const [tab, setTab] = useState<PageSetupTab>('margins');
  const [draft, setDraft] = useState<ManuscriptLayoutSettings>(layout ?? {});
  const [sectionIndex, setSectionIndex] = useState<number | null>(null);
  const [newBreakBlockId, setNewBreakBlockId] = useState('');

  // 每次打开都用最新设置重置草稿；不依赖 layout 引用，避免父组件无关重渲染把用户输入清掉。
  useEffect(() => {
    if (!open) return;
    setDraft(layout ?? {});
    setTab('margins');
    setSectionIndex(null);
    setNewBreakBlockId(selectedBlockId ?? blockOptions[0]?.id ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const page: ManuscriptPageSetup = draft.page ?? {};
  const hf: ManuscriptHeaderFooterSettings = draft.headerFooter ?? {};
  const sections: ManuscriptSectionSettings[] = draft.sections ?? [];
  const selectedSection = sectionIndex != null ? sections[sectionIndex] : undefined;

  const patchDraft = (patch: Partial<ManuscriptLayoutSettings>): void =>
    setDraft((current) => ({ ...current, ...patch }));
  const patchPage = (patch: Partial<ManuscriptPageSetup>): void =>
    setDraft((current) => ({ ...current, page: { ...(current.page ?? {}), ...patch } }));
  const patchHf = (patch: Partial<ManuscriptHeaderFooterSettings>): void =>
    setDraft((current) => ({
      ...current,
      headerFooter: { ...(current.headerFooter ?? {}), ...patch }
    }));
  const createSection = (): void => {
    if (!newBreakBlockId) return;
    setDraft((current) => {
      const list = [...(current.sections ?? [])];
      if (list.some((item) => item.breakBeforeBlockId === newBreakBlockId)) return current;
      if (list.length === 0) {
        // 第一节从文档开头开始；在选中的块之前分节 = 新增一个以该块为起点的第二节。
        list.push({}, { breakBeforeBlockId: newBreakBlockId });
      } else {
        const order = new Map(blockOptions.map((block, index) => [block.id, index]));
        const target = order.get(newBreakBlockId) ?? Number.MAX_SAFE_INTEGER;
        const insertAt = list.findIndex(
          (item, index) =>
            index > 0 &&
            (order.get(item.breakBeforeBlockId ?? '') ?? Number.MAX_SAFE_INTEGER) > target
        );
        const next = { breakBeforeBlockId: newBreakBlockId };
        if (insertAt < 0) list.push(next);
        else list.splice(insertAt, 0, next);
      }
      return { ...current, sections: list };
    });
  };
  const updateSection = (index: number, patch: Partial<ManuscriptSectionSettings>): void =>
    setDraft((current) => {
      const list = [...(current.sections ?? [])];
      if (!list[index]) return current;
      list[index] = { ...list[index], ...patch };
      return { ...current, sections: list };
    });
  const removeSection = (index: number): void =>
    setDraft((current) => {
      const list = [...(current.sections ?? [])];
      list.splice(index, 1);
      // 只剩一节时退回单节（删掉数组，导出行为与旧稿一致）。
      return { ...current, sections: list.length <= 1 ? undefined : list };
    });
  const blockLabel = (id: string | undefined): string =>
    blockOptions.find((block) => block.id === id)?.label ?? (id ? '（缺失的块）' : '文档开头');

  /** 当前纸张尺寸对应的预设（用于「纸张大小」下拉回显）。 */
  const paperPresets: Record<string, [number, number]> = {
    a4: [11906, 16838],
    a5: [8391, 11906],
    b5: [9979, 14175],
    letter: [12240, 15840],
    legal: [12240, 20160]
  };
  const paperWidth = page.widthTw ?? DEFAULT_PAGE_SETUP.widthTw;
  const paperHeight = page.heightTw ?? DEFAULT_PAGE_SETUP.heightTw;
  const paperPreset =
    Object.entries(paperPresets).find(
      ([, size]) => size[0] === paperWidth && size[1] === paperHeight
    )?.[0] ?? 'custom';

  // 提交前清掉空对象，避免把 `{ headerFooter: {} }` 这类空壳写进稿件。
  const commit = (): void => {
    const next: ManuscriptLayoutSettings = { ...draft };
    if (next.headerFooter && Object.keys(next.headerFooter).length === 0) delete next.headerFooter;
    if (next.sections && next.sections.length <= 1) delete next.sections;
    if (next.page && Object.keys(next.page).length === 0) delete next.page;
    onChange(next);
    onClose();
  };

  return (
    <div
      className="kr-writing__page-setup-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="kr-writing__page-setup"
        role="dialog"
        aria-modal="true"
        aria-label="页面设置"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <strong>页面设置</strong>
          <button type="button" className="kr-ghost" onClick={onClose} aria-label="关闭页面设置">关闭</button>
        </header>
        <div className="kr-writing__page-setup-body">
          <nav className="kr-writing__page-setup-nav" aria-label="页面设置分类">
            {(
              [
                ['margins', '页边距'],
                ['paper', '纸张'],
                ['layout', '版式'],
                ['headerFooter', '页眉页脚'],
                ['sections', `分节${sections.length > 1 ? `（${sections.length}）` : ''}`]
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={tab === id ? 'is-active' : ''}
                aria-selected={tab === id}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </nav>
          <div className="kr-writing__page-setup-main">
            {tab === 'margins' ? (
              <>
                <div className="kr-writing__page-setup-grid">
                  {twipsField(page, 'topMarginTw', patchPage, { label: '上', fallback: DEFAULT_PAGE_SETUP.topMarginTw })}
                  {twipsField(page, 'bottomMarginTw', patchPage, { label: '下', fallback: DEFAULT_PAGE_SETUP.bottomMarginTw })}
                  {twipsField(page, 'leftMarginTw', patchPage, { label: '左', fallback: DEFAULT_PAGE_SETUP.leftMarginTw })}
                  {twipsField(page, 'rightMarginTw', patchPage, { label: '右', fallback: DEFAULT_PAGE_SETUP.rightMarginTw })}
                  {twipsField(page, 'headerTw', patchPage, { label: '页眉距边界', fallback: DEFAULT_PAGE_SETUP.headerTw })}
                  {twipsField(page, 'footerTw', patchPage, { label: '页脚距边界', fallback: DEFAULT_PAGE_SETUP.footerTw })}
                  {twipsField(page, 'gutterTw', patchPage, { label: '装订线', fallback: 0 })}
                </div>
                <label className="kr-writing__page-setup-field">
                  <span>分栏</span>
                  <select
                    aria-label="分栏数"
                    value={draft.columns ?? ''}
                    onChange={(event) => {
                      const value = event.target.value;
                      setDraft((current) => {
                        const next = { ...current };
                        if (value === '') delete next.columns;
                        else next.columns = Number(value) as 1 | 2 | 3;
                        return next;
                      });
                    }}
                  >
                    <option value="">跟随模板 / 单栏</option>
                    <option value="1">单栏</option>
                    <option value="2">双栏</option>
                    <option value="3">三栏</option>
                  </select>
                </label>
                <p className="kr-muted">
                  {templateHints?.margins
                    ? `模板页边距：${templateHints.margins}。`
                    : '没有套用模板时按 A4 + Word 默认页边距排版。'}
                  这里写下的值优先于模板；写作界面会立即按新页面排版。
                </p>
              </>
            ) : null}
            {tab === 'paper' ? (
              <>
                <label className="kr-writing__page-setup-field">
                  <span>纸张大小</span>
                  <select
                    aria-label="纸张大小"
                    value={paperPreset}
                    onChange={(event) => {
                      const preset = paperPresets[event.target.value];
                      if (!preset) return;
                      patchPage({ widthTw: preset[0], heightTw: preset[1] });
                    }}
                  >
                    <option value="custom">自定义</option>
                    <option value="a4">A4（21 × 29.7 cm）</option>
                    <option value="a5">A5（14.8 × 21 cm）</option>
                    <option value="b5">B5（17.6 × 25 cm）</option>
                    <option value="letter">Letter（21.6 × 27.9 cm）</option>
                    <option value="legal">Legal（21.6 × 35.6 cm）</option>
                  </select>
                </label>
                <div className="kr-writing__page-setup-grid">
                  {twipsField(page, 'widthTw', patchPage, { label: '纸张宽度', fallback: DEFAULT_PAGE_SETUP.widthTw })}
                  {twipsField(page, 'heightTw', patchPage, { label: '纸张高度', fallback: DEFAULT_PAGE_SETUP.heightTw })}
                </div>
                <p className="kr-muted">
                  {templateHints?.paper ? `模板纸张：${templateHints.paper}。` : '缺省为 A4。'}
                  导出的 DOCX 会写入同样的纸张尺寸；写作界面按它画出纸张边界。
                </p>
              </>
            ) : null}
            {tab === 'layout' ? (
              <>
                <label className="kr-writing__page-setup-field">
                  <span>节的起始位置</span>
                  <select
                    aria-label="节起始方式"
                    value={draft.sectionStart ?? 'nextPage'}
                    onChange={(event) =>
                      patchDraft({
                        sectionStart: event.target.value as
                          | 'nextPage'
                          | 'continuous'
                          | 'evenPage'
                          | 'oddPage'
                      })
                    }
                  >
                    <option value="nextPage">新建页</option>
                    <option value="continuous">连续</option>
                    <option value="evenPage">偶数页</option>
                    <option value="oddPage">奇数页</option>
                  </select>
                </label>
                {/*
                 * 版式来源不在这里重复设置：统一放到「模板与手动设置」面板里，
                 * 与标题/列表/表格的手动覆盖一起决定，避免两处开关各自为政。
                 */}
                <p className="kr-muted">
                  整体版式来源（模板优先 / 稿件优先）在「模板与手动设置」里选择；
                  这里修改的页边距、纸张、页眉页脚在「以稿件为准」时生效，模板优先时作为模板缺失项的兜底。
                </p>
                <label className="kr-writing__page-setup-check">
                  <input
                    type="checkbox"
                    aria-label="插入目录域"
                    checked={draft.toc?.enabled === true}
                    onChange={(event) =>
                      patchDraft({ toc: { ...(draft.toc ?? {}), enabled: event.target.checked } })
                    }
                  />
                  在正文最前面插入目录域（Word 里「更新域」生成目录）
                </label>
                <p className="kr-muted">
                  奇偶页不同、首页不同的页眉页脚在「页眉页脚」页签设置；每节单独设置去「分节」页签。
                </p>
              </>
            ) : null}
            {tab === 'headerFooter' ? (
              <>
                <div className="kr-writing__page-setup-checks">
                  <label className="kr-writing__page-setup-check">
                    <input
                      type="checkbox"
                      aria-label="奇偶页不同"
                      checked={hf.differentOddEven === true}
                      onChange={(event) => patchHf({ differentOddEven: event.target.checked })}
                    />
                    奇偶页不同
                  </label>
                  <label className="kr-writing__page-setup-check">
                    <input
                      type="checkbox"
                      aria-label="首页不同"
                      checked={hf.differentFirst === true}
                      onChange={(event) => patchHf({ differentFirst: event.target.checked })}
                    />
                    首页不同
                  </label>
                </div>
                <table className="kr-writing__hf-table">
                  <thead>
                    <tr>
                      <th />
                      <th>默认（奇数页）</th>
                      <th className={hf.differentOddEven ? '' : 'is-disabled'}>偶数页</th>
                      <th className={hf.differentFirst ? '' : 'is-disabled'}>首页</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th>页眉</th>
                      <td>
                        <input
                          aria-label="页眉文字"
                          placeholder="留空 = 不写页眉"
                          value={hf.header ?? draft.headerText ?? ''}
                          onChange={(event) =>
                            setDraft((current) => ({
                              ...current,
                              headerText: event.target.value,
                              headerFooter: {
                                ...(current.headerFooter ?? {}),
                                header: event.target.value
                              }
                            }))
                          }
                        />
                      </td>
                      <td>
                        <input
                          aria-label="偶数页页眉"
                          placeholder={hf.differentOddEven ? '空 = 同默认' : '先开启奇偶页不同'}
                          disabled={hf.differentOddEven !== true}
                          value={hf.evenHeader ?? ''}
                          onChange={(event) => patchHf({ evenHeader: event.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          aria-label="首页页眉"
                          placeholder={hf.differentFirst ? '空 = 同默认' : '先开启首页不同'}
                          disabled={hf.differentFirst !== true}
                          value={hf.firstHeader ?? ''}
                          onChange={(event) => patchHf({ firstHeader: event.target.value })}
                        />
                      </td>
                    </tr>
                    <tr>
                      <th>页脚</th>
                      <td>
                        <input
                          aria-label="页脚文字"
                          placeholder="X 代表页码，如：第 X 页"
                          value={hf.footer ?? draft.footerText ?? ''}
                          onChange={(event) =>
                            setDraft((current) => ({
                              ...current,
                              footerText: event.target.value,
                              headerFooter: {
                                ...(current.headerFooter ?? {}),
                                footer: event.target.value
                              }
                            }))
                          }
                        />
                      </td>
                      <td>
                        <input
                          aria-label="偶数页页脚"
                          placeholder={hf.differentOddEven ? '空 = 同默认' : '先开启奇偶页不同'}
                          disabled={hf.differentOddEven !== true}
                          value={hf.evenFooter ?? ''}
                          onChange={(event) => patchHf({ evenFooter: event.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          aria-label="首页页脚"
                          placeholder={hf.differentFirst ? '空 = 同默认' : '先开启首页不同'}
                          disabled={hf.differentFirst !== true}
                          value={hf.firstFooter ?? ''}
                          onChange={(event) => patchHf({ firstFooter: event.target.value })}
                        />
                      </td>
                    </tr>
                  </tbody>
                </table>
                <div className="kr-writing__page-setup-actions">
                  <button
                    type="button"
                    className="kr-ghost"
                    onClick={() =>
                      setDraft((current) => ({
                        ...current,
                        footerText: '第 X 页',
                        headerFooter: { ...(current.headerFooter ?? {}), footer: '第 X 页' }
                      }))
                    }
                  >
                    页脚插入页码
                  </button>
                  <span className="kr-muted">X / x 是页码占位；偶数页与首页留空时沿用默认。</span>
                </div>
                <p className="kr-muted">
                  也可以在稿纸上直接双击页眉/页脚区域编辑（写作界面即时生效）。奇偶页不同需要先把视图切到双页或导出后检查。
                </p>
              </>
            ) : null}
            {tab === 'sections' ? (
              <>
                <div className="kr-writing__page-setup-actions">
                  <select
                    aria-label="从哪一块之前分节"
                    value={newBreakBlockId}
                    onChange={(event) => setNewBreakBlockId(event.target.value)}
                  >
                    <option value="">选择要开始新节的段落…</option>
                    {blockOptions.map((block) => (
                      <option key={block.id} value={block.id}>{block.label}</option>
                    ))}
                  </select>
                  <button type="button" className="kr-ghost" disabled={!newBreakBlockId} onClick={createSection}>
                    在此处插入分节符
                  </button>
                </div>
                {sections.length === 0 ? (
                  <p className="kr-muted">
                    全文目前是一节。常见用法：封面/题名区单独一节（不显示页码），正文一节并从 1 重新编号。
                  </p>
                ) : (
                  <ol className="kr-writing__section-list">
                    {sections.map((section, index) => (
                      <li key={`${section.breakBeforeBlockId ?? 'start'}-${index}`} className={sectionIndex === index ? 'is-active' : ''}>
                        <button type="button" className="kr-writing__section-pick" onClick={() => setSectionIndex(index)}>
                          <strong>第 {index + 1} 节</strong>
                          <span>{index === 0 ? '文档开头' : `从「${blockLabel(section.breakBeforeBlockId)}」前开始`}</span>
                          <span className="kr-muted">
                            {section.columns ? `${section.columns} 栏` : '栏数继承'}
                            {' · '}
                            {section.pageNumber === false ? '无页码' : `页码${section.pageNumberStyle ? `（${section.pageNumberStyle === 'decimal' ? '1,2,3' : section.pageNumberStyle === 'lowerRoman' ? 'i,ii,iii' : 'I,II,III'}）` : ''}`}
                            {section.pageNumberStart ? `，从 ${section.pageNumberStart} 开始` : ''}
                          </span>
                        </button>
                        {index > 0 ? (
                          <button type="button" className="kr-ghost" aria-label={`删除第 ${index + 1} 节的分节符`} onClick={() => removeSection(index)}>
                            删除
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                )}
                {selectedSection ? (
                  <div className="kr-writing__section-editor">
                    <strong>第 {(sectionIndex ?? 0) + 1} 节</strong>
                    <div className="kr-writing__page-setup-grid">
                      <label className="kr-writing__page-setup-field">
                        <span>起始方式</span>
                        <select
                          aria-label="本节起始方式"
                          value={selectedSection.sectionStart ?? draft.sectionStart ?? 'nextPage'}
                          onChange={(event) =>
                            updateSection(sectionIndex!, {
                              sectionStart: event.target.value as
                                | 'nextPage'
                                | 'continuous'
                                | 'evenPage'
                                | 'oddPage'
                            })
                          }
                        >
                          <option value="nextPage">新建页</option>
                          <option value="continuous">连续</option>
                          <option value="evenPage">偶数页</option>
                          <option value="oddPage">奇数页</option>
                        </select>
                      </label>
                      <label className="kr-writing__page-setup-field">
                        <span>分栏</span>
                        <select
                          aria-label="本节分栏"
                          value={selectedSection.columns ?? ''}
                          onChange={(event) => {
                            const value = event.target.value;
                            updateSection(sectionIndex!, {
                              columns: value === '' ? undefined : (Number(value) as 1 | 2 | 3)
                            });
                          }}
                        >
                          <option value="">继承全文</option>
                          <option value="1">单栏</option>
                          <option value="2">双栏</option>
                          <option value="3">三栏</option>
                        </select>
                      </label>
                      <label className="kr-writing__page-setup-field">
                        <span>页码格式</span>
                        <select
                          aria-label="本节页码格式"
                          value={selectedSection.pageNumberStyle ?? 'decimal'}
                          onChange={(event) =>
                            updateSection(sectionIndex!, {
                              pageNumberStyle: event.target.value as 'decimal' | 'lowerRoman' | 'upperRoman'
                            })
                          }
                        >
                          <option value="decimal">1, 2, 3</option>
                          <option value="lowerRoman">i, ii, iii</option>
                          <option value="upperRoman">I, II, III</option>
                        </select>
                      </label>
                      <label className="kr-writing__page-setup-field">
                        <span>起始页码</span>
                        <input
                          type="number"
                          min={0}
                          aria-label="本节起始页码"
                          value={selectedSection.pageNumberStart ?? ''}
                          placeholder="继承"
                          onChange={(event) => {
                            const value = event.target.value;
                            updateSection(sectionIndex!, {
                              pageNumberStart: value === '' ? undefined : Math.max(0, Math.floor(Number(value)))
                            });
                          }}
                        />
                      </label>
                      <label className="kr-writing__page-setup-check">
                        <input
                          type="checkbox"
                          aria-label="本节显示页码"
                          checked={selectedSection.pageNumber !== false}
                          onChange={(event) =>
                            updateSection(sectionIndex!, { pageNumber: event.target.checked })
                          }
                        />
                        本节显示页码
                      </label>
                    </div>
                    <div className="kr-writing__page-setup-grid">
                      <label className="kr-writing__page-setup-field">
                        <span>本节页眉</span>
                        <input
                          aria-label="本节页眉文字"
                          placeholder="继承全文页眉；留空则本节无页眉"
                          value={selectedSection.headerText ?? ''}
                          onChange={(event) => updateSection(sectionIndex!, { headerText: event.target.value })}
                        />
                      </label>
                      <label className="kr-writing__page-setup-field">
                        <span>本节页脚</span>
                        <input
                          aria-label="本节页脚文字"
                          placeholder="继承全文页脚；X 代表页码"
                          value={selectedSection.footerText ?? ''}
                          onChange={(event) => updateSection(sectionIndex!, { footerText: event.target.value })}
                        />
                      </label>
                    </div>
                    <p className="kr-muted">
                      导出的 DOCX 会把这些节写成真正的分节符；写作界面在分节位置显示虚线标记。
                    </p>
                    {(sectionIndex ?? 0) > 0 ? (
                      <button
                        type="button"
                        className="kr-ghost"
                        aria-label="删除本节分节符"
                        onClick={() => {
                          removeSection(sectionIndex!);
                          setSectionIndex(null);
                        }}
                      >
                        删除本节分节符
                      </button>
                    ) : (
                      <p className="kr-muted">
                        第 1 节从文档开头开始，没有分节符可删；删除后续节的分节符会把它并回上一节。
                      </p>
                    )}
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
        <footer className="kr-writing__page-setup-foot">
          <button type="button" className="kr-ghost" onClick={() => setDraft({})}>恢复默认</button>
          <span className="kr-muted">改动在写作界面立即按新页面排版，导出 DOCX 时优先于模板。</span>
          <button type="button" className="kr-ghost" onClick={onClose}>取消</button>
          <button type="button" className="kr-primary" onClick={commit}>确定</button>
        </footer>
      </section>
    </div>
  );
}

/* ------------------------------ 参考文献分组 ------------------------------ */

export interface WritingBibliographyDialogProps {
  open: boolean;
  settings: ManuscriptBibliographySettings | undefined;
  /** 被本文引用的文献（用于把单条文献指定到自定义分组）。 */
  documentOptions?: ReadonlyArray<{ id: string; name: string }>;
  onChange(next: ManuscriptBibliographySettings | undefined): void;
  onClose(): void;
}

const BIB_GROUP_KIND_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'book', label: '著作' },
  { value: 'article-journal', label: '期刊 / 会议论文' },
  { value: 'thesis', label: '学位论文' },
  { value: 'report', label: '报告 / 标准' },
  { value: 'webpage', label: '网页 / 电子资源' }
];

/**
 * 「参考文献分组」对话框（v0.1.53）。
 *
 * Word 的参考文献表支持分类标题；这里提供：不分组 / 按语种 / 按类型 / 自定义分组，
 * 以及分组标题的加粗、字号、对齐与编号方式。设置写入 `settings.bibliography`，
 * 稿纸预览与 DOCX 导出共用同一套规则。
 */
export function WritingBibliographyDialog({
  open,
  settings,
  documentOptions,
  onChange,
  onClose
}: WritingBibliographyDialogProps) {
  const [draft, setDraft] = useState<ManuscriptBibliographySettings>(settings ?? {});
  useEffect(() => {
    if (open) setDraft(settings ?? {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  if (!open) return null;

  const groups = draft.groups ?? [];
  const mode: 'none' | 'language' | 'type' | 'custom' =
    groups.length > 0 ? 'custom' : (draft.groupBy ?? 'none');
  const heading = draft.heading ?? {};
  const setMode = (next: 'none' | 'language' | 'type' | 'custom'): void => {
    setDraft((current) => {
      if (next === 'custom') {
        return {
          ...current,
          groupBy: 'none',
          groups:
            current.groups && current.groups.length > 0
              ? current.groups
              : [{ id: `group-${Date.now()}`, title: '中文文献', kinds: ['book'] }]
        };
      }
      const copy = { ...current };
      delete copy.groups;
      copy.groupBy = next;
      return copy;
    });
  };
  const updateGroup = (index: number, patch: Partial<ManuscriptBibliographyGroup>): void =>
    setDraft((current) => {
      const list = [...(current.groups ?? [])];
      if (!list[index]) return current;
      list[index] = { ...list[index], ...patch };
      return { ...current, groups: list };
    });
  const moveGroup = (index: number, delta: number): void =>
    setDraft((current) => {
      const list = [...(current.groups ?? [])];
      const target = index + delta;
      if (index < 0 || index >= list.length || target < 0 || target >= list.length) return current;
      [list[index], list[target]] = [list[target]!, list[index]!];
      return { ...current, groups: list };
    });
  const commit = (): void => {
    const next: ManuscriptBibliographySettings = { ...draft };
    if (next.groups && next.groups.length === 0) delete next.groups;
    if (next.groupBy === 'none') delete next.groupBy;
    if (!next.groupBy && !next.groups) delete next.groupBy;
    if (next.heading && Object.keys(next.heading).length === 0) delete next.heading;
    const empty = !next.groupBy && !next.groups && !next.heading;
    onChange(empty ? undefined : next);
    onClose();
  };

  return (
    <div
      className="kr-writing__page-setup-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="kr-writing__page-setup"
        role="dialog"
        aria-modal="true"
        aria-label="参考文献分组"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <strong>参考文献分组</strong>
          <button type="button" className="kr-ghost" onClick={onClose} aria-label="关闭参考文献分组">关闭</button>
        </header>
        <div className="kr-writing__page-setup-main" style={{ padding: '14px 16px' }}>
          <fieldset className="kr-writing__page-setup-fieldset">
            <legend>分组方式</legend>
            {(
              [
                ['none', '不分组（按引用顺序）'],
                ['language', '按语种：中文文献 / 外文文献'],
                ['type', '按文献类型：著作 / 期刊论文 / 其他'],
                ['custom', '自定义分组（标题与归类由我决定）']
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="kr-writing__page-setup-check">
                <input
                  type="radio"
                  name="bib-group-mode"
                  aria-label={label}
                  checked={mode === value}
                  onChange={() => setMode(value)}
                />
                {label}
              </label>
            ))}
          </fieldset>
          {mode === 'custom' ? (
            <div className="kr-writing__section-editor">
              <strong>自定义分组（按顺序输出；未匹配的条目归入「其他」）</strong>
              {groups.map((group, index) => (
                <div key={group.id} className="kr-writing__bib-group-row">
                  <label className="kr-writing__page-setup-field">
                    <span>分组标题</span>
                    <input
                      aria-label={`第 ${index + 1} 个分组标题`}
                      value={group.title}
                      onChange={(event) => updateGroup(index, { title: event.target.value })}
                    />
                  </label>
                  <div className="kr-writing__page-setup-checks">
                    {BIB_GROUP_KIND_OPTIONS.map((option) => (
                      <label key={option.value} className="kr-writing__page-setup-check">
                        <input
                          type="checkbox"
                          aria-label={`${group.title || `分组 ${index + 1}`}包含${option.label}`}
                          checked={(group.kinds ?? []).includes(option.value)}
                          onChange={(event) => {
                            const kinds = new Set(group.kinds ?? []);
                            if (event.target.checked) kinds.add(option.value);
                            else kinds.delete(option.value);
                            updateGroup(index, { kinds: [...kinds] });
                          }}
                        />
                        {option.label}
                      </label>
                    ))}
                  </div>
                  {(documentOptions?.length ?? 0) > 0 ? (
                    <details className="kr-writing__bib-docs" open>
                      <summary>
                        指定文献（已选 {group.documentIds?.length ?? 0} 条；可按单篇归组，优先于上面的类型）
                      </summary>
                      <div className="kr-writing__bib-docs-list">
                        {documentOptions!.map((document) => (
                          <label key={document.id}>
                            <input
                              type="checkbox"
                              aria-label={`${group.title || `分组 ${index + 1}`}包含文献 ${document.name}`}
                              checked={(group.documentIds ?? []).includes(document.id)}
                              onChange={(event) => {
                                const ids = new Set(group.documentIds ?? []);
                                if (event.target.checked) ids.add(document.id);
                                else ids.delete(document.id);
                                updateGroup(index, { documentIds: [...ids] });
                              }}
                            />
                            {document.name}
                          </label>
                        ))}
                      </div>
                    </details>
                  ) : (
                    <p className="kr-muted">
                      本文还没有引用文献；先在正文插入引文，再回来把单篇文献指定到分组。
                    </p>
                  )}
                  <div className="kr-writing__bib-group-actions">
                    <button
                      type="button"
                      className="kr-ghost"
                      disabled={index === 0}
                      aria-label={`上移分组 ${group.title || `分组 ${index + 1}`}`}
                      title="上移（分组按此顺序输出）"
                      onClick={() => moveGroup(index, -1)}
                    >
                      上移
                    </button>
                    <button
                      type="button"
                      className="kr-ghost"
                      disabled={index === groups.length - 1}
                      aria-label={`下移分组 ${group.title || `分组 ${index + 1}`}`}
                      title="下移（分组按此顺序输出）"
                      onClick={() => moveGroup(index, 1)}
                    >
                      下移
                    </button>
                    <button
                      type="button"
                      className="kr-ghost"
                      aria-label={`删除第 ${index + 1} 个分组`}
                      onClick={() =>
                        setDraft((current) => ({
                          ...current,
                          groups: (current.groups ?? []).filter((_, itemIndex) => itemIndex !== index)
                        }))
                      }
                    >
                      删除分组
                    </button>
                  </div>
                </div>
              ))}
              <button
                type="button"
                className="kr-ghost"
                onClick={() =>
                  setDraft((current) => ({
                    ...current,
                    groups: [
                      ...(current.groups ?? []),
                      {
                        id: `group-${Date.now()}-${(current.groups ?? []).length}`,
                        title: `分组 ${(current.groups ?? []).length + 1}`,
                        kinds: []
                      }
                    ]
                  }))
                }
              >
                + 添加分组
              </button>
            </div>
          ) : null}
          <fieldset className="kr-writing__page-setup-fieldset">
            <legend>分组标题格式</legend>
            <div className="kr-writing__page-setup-grid">
              <label className="kr-writing__page-setup-check">
                <input
                  type="checkbox"
                  aria-label="分组标题加粗"
                  checked={heading.bold === true}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      heading: { ...(current.heading ?? {}), bold: event.target.checked }
                    }))
                  }
                />
                加粗
              </label>
              <label className="kr-writing__page-setup-field">
                <span>字号（pt，留空沿用正文）</span>
                <input
                  type="number"
                  min={5}
                  max={72}
                  step={0.5}
                  aria-label="分组标题字号"
                  value={heading.sizePt ?? ''}
                  onChange={(event) => {
                    const value = event.target.value;
                    setDraft((current) => ({
                      ...current,
                      heading: {
                        ...(current.heading ?? {}),
                        ...(value === '' ? { sizePt: undefined } : { sizePt: Number(value) })
                      }
                    }));
                  }}
                />
              </label>
              <label className="kr-writing__page-setup-field">
                <span>对齐</span>
                <select
                  aria-label="分组标题对齐"
                  value={heading.align ?? 'left'}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      heading: {
                        ...(current.heading ?? {}),
                        align: event.target.value as 'left' | 'center' | 'right'
                      }
                    }))
                  }
                >
                  <option value="left">左对齐</option>
                  <option value="center">居中</option>
                  <option value="right">右对齐</option>
                </select>
              </label>
              <label className="kr-writing__page-setup-field">
                <span>编号</span>
                <select
                  aria-label="分组标题编号"
                  value={heading.numbering ?? 'none'}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      heading: {
                        ...(current.heading ?? {}),
                        numbering: event.target.value as 'none' | 'chinese' | 'arabic'
                      }
                    }))
                  }
                >
                  <option value="none">不编号</option>
                  <option value="chinese">一、二、三</option>
                  <option value="arabic">1. 2. 3.</option>
                </select>
              </label>
            </div>
          </fieldset>
          <p className="kr-muted">
            分组只改变参考文献表的呈现顺序与分组标题，不改 CSL 渲染出的条目文字；稿纸与导出的 DOCX 同步。
            添加分组后稿纸立即显示（空分组有占位提示），可在参考文献列表里直接把条目拖到分组标题上调整归类。
          </p>
        </div>
        <footer className="kr-writing__page-setup-foot">
          <span className="kr-muted" />
          <button type="button" className="kr-ghost" onClick={onClose}>取消</button>
          <button type="button" className="kr-primary" onClick={commit}>确定</button>
        </footer>
      </section>
    </div>
  );
}
