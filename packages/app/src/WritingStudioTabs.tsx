/**
 * 写作台子页签：稿件写作 / 知识库 / 独立笔记 共用同一个顶级入口。
 *
 * 三者在侧栏只占一个「写作台」入口；进入后由这排页签切换。
 * 「灵感」保持独立的顶级入口：它是随手记与收件箱分诊流（标题栏按钮/快捷键/选区均可触发），
 * 不是写作台的子页面。
 */
import type { JSX } from 'react';
import { ExperimentalMark } from '@studianda/ui';

export type WritingStudioTab = 'writing' | 'structure' | 'notes';

export const WRITING_STUDIO_TABS: ReadonlyArray<{
  id: WritingStudioTab;
  label: string;
  title: string;
}> = [
  { id: 'writing', label: '写作', title: '稿件写作：Markdown 长文 + 引用插入 + 参考文献表' },
  { id: 'structure', label: '知识库', title: '知识库：文献结构、论证与写作模型' },
  { id: 'notes', label: '独立笔记', title: '独立笔记：不依附文献的 Markdown 笔记' }
];

export interface WritingStudioTabsProps {
  active: WritingStudioTab;
  onSelect(tab: WritingStudioTab): void;
}

export function WritingStudioTabs({ active, onSelect }: WritingStudioTabsProps): JSX.Element {
  return (
    <nav className="kr-studio-tabs" role="tablist" aria-label="写作台">
      <span className="kr-studio-tabs__title">
        写作台
        <ExperimentalMark size={20} />
      </span>
      {WRITING_STUDIO_TABS.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={active === tab.id}
          className={active === tab.id ? 'is-active' : undefined}
          title={tab.title}
          onClick={() => {
            if (active !== tab.id) onSelect(tab.id);
          }}
        >
          {tab.label}
        </button>
      ))}
    </nav>
  );
}
