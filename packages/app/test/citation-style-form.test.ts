import { describe, expect, it } from 'vitest';
import { CITATION_AUTO_TERM_SENTINELS } from '@studianda/shared';
import {
  DEFAULT_FORM_OPTIONS,
  buildCslFromForm,
  normalizeFormOptions
} from '../src/citation-style-form.js';

describe('citation style form → CSL', () => {
  it('generates a numeric style with citation numbers and hanging indent', () => {
    const csl = buildCslFromForm(DEFAULT_FORM_OPTIONS, '我的数字样式');
    expect(csl).toContain('citation-number');
    expect(csl).toContain('hanging-indent="true"');
    expect(csl).toContain('prefix="["');
    expect(csl).toContain('suffix="]"');
    expect(csl).toContain('class="in-text"');
    expect(csl).toContain('default-locale="zh-CN"');
  });

  it('generates an author-date style with et-al, title case and italics', () => {
    const csl = buildCslFromForm(
      {
        ...DEFAULT_FORM_OPTIONS,
        citationFormat: 'author-date',
        authorForm: 'short',
        etAlMin: 3,
        titleCase: 'title',
        containerItalic: true,
        sort: 'author',
        locale: 'en-US'
      },
      'My Author Date'
    );
    expect(csl).toContain('et-al-min="3"');
    expect(csl).toContain('text-case="title"');
    expect(csl).toContain('font-style="italic"');
    expect(csl).toContain('<sort><key macro="author"/><key variable="issued"/></sort>');
    expect(csl).toContain('default-locale="en-US"');
    expect(csl).not.toContain('citation-number');
  });

  it('generates a note style', () => {
    const csl = buildCslFromForm(
      { ...DEFAULT_FORM_OPTIONS, citationFormat: 'note' },
      'My Note Style'
    );
    expect(csl).toContain('class="note"');
  });

  it('marks circled citation numbers and supports no connector between authors', () => {
    const csl = buildCslFromForm(
      {
        ...DEFAULT_FORM_OPTIONS,
        numberStyle: 'circled',
        and: 'none',
        locatorPrefix: ': '
      },
      'Circled Style'
    );
    // 带圈序号靠标记链接告诉 Core 渲染时转换；参考文献表仍用 [n]。
    expect(csl).toContain('number-format/circled');
    expect(csl).toContain('locatorPrefix=%3A%20');
    // 无连接词时不写 and 属性，只用分隔符。
    expect(csl).not.toContain('and="none"');
    // 有连接词时最后一位前不再重复分隔符。
    const text = buildCslFromForm({ ...DEFAULT_FORM_OPTIONS, and: 'text' }, 'Connector');
    expect(text).toContain('delimiter-precedes-last="never"');
  });

  it('上标是独立开关：方括号/圆括号/带圈都能单独打开上标', () => {
    const bracketsSup = buildCslFromForm(
      { ...DEFAULT_FORM_OPTIONS, numberSuperscript: true },
      'Brackets Superscript'
    );
    expect(bracketsSup).toContain('prefix="["');
    expect(bracketsSup).toContain('vertical-align="sup"');

    const circledSup = buildCslFromForm(
      { ...DEFAULT_FORM_OPTIONS, numberStyle: 'circled', numberSuperscript: true },
      'Circled Superscript'
    );
    expect(circledSup).toContain('vertical-align="sup"');
    expect(circledSup).toContain('number-format/circled');

    const plainNoSup = buildCslFromForm(
      { ...DEFAULT_FORM_OPTIONS, numberStyle: 'plain', numberSuperscript: false },
      'Plain'
    );
    expect(plainNoSup).not.toContain('vertical-align="sup"');
  });

  it('旧版「上标 [1]」样式迁移成方括号 + 上标开关', () => {
    const migrated = normalizeFormOptions({ numberStyle: 'superscript' as never });
    expect(migrated.numberStyle).toBe('brackets');
    expect(migrated.numberSuperscript).toBe(true);
  });

  it('自动术语语言：写入中英术语标记与占位术语，默认语言仍合法', () => {
    const csl = buildCslFromForm(
      { ...DEFAULT_FORM_OPTIONS, locale: 'auto', and: 'text' },
      'Auto Term Language'
    );
    expect(csl).toContain('term-language/auto?data=');
    expect(csl).toContain(CITATION_AUTO_TERM_SENTINELS.and);
    expect(csl).toContain(CITATION_AUTO_TERM_SENTINELS.etAl);
    expect(csl).toContain('default-locale="zh-CN"');
    expect(csl).not.toContain('default-locale="auto"');
    // 占位术语只出现在自动模式的样式里；固定语言样式仍是普通术语。
    const fixed = buildCslFromForm({ ...DEFAULT_FORM_OPTIONS, locale: 'zh-CN' }, 'Fixed');
    expect(fixed).not.toContain(CITATION_AUTO_TERM_SENTINELS.and);
  });

  it('复制/派生样式的 CSL 里带来源与许可说明（summary）', () => {
    const csl = buildCslFromForm({ ...DEFAULT_FORM_OPTIONS }, 'Derived Style', {
      originalTitle: '原样式',
      authors: ['原作者甲'],
      license: { kind: 'cc-by-sa', url: 'https://creativecommons.org/licenses/by-sa/3.0/' },
      sourceUrl: 'https://example.com/style'
    });
    expect(csl).toContain('<summary>');
    expect(csl).toContain('派生自《原样式》');
    expect(csl).toContain('CC BY-SA 3.0');
    expect(csl).toContain('<author><name>原作者甲</name></author>');
    expect(csl).toContain('<rights license="https://creativecommons.org/licenses/by-sa/3.0/">');
  });

  it('正文序号与参考文献序号分开设置：支持无序号与序号后空格', () => {
    const csl = buildCslFromForm(
      {
        ...DEFAULT_FORM_OPTIONS,
        numberStyle: 'none',
        bibliographyNumberStyle: 'brackets',
        bibliographyNumberSpace: true
      },
      'Separate Numbering'
    );
    // 正文不显示 citation-number；参考文献仍编号，并在序号后输出空格。
    const citationXml = csl.slice(csl.indexOf('<citation'), csl.indexOf('</citation>'));
    expect(citationXml).not.toContain('variable="citation-number"');
    expect(csl).toContain('<text variable="citation-number"');
    expect(csl).toContain('suffix="] "');

    const noBibNumber = buildCslFromForm(
      {
        ...DEFAULT_FORM_OPTIONS,
        bibliographyNumberStyle: 'none',
        bibliographyNumberSpace: true
      },
      'No Bibliography Number'
    );
    const bibliographyXml = noBibNumber.slice(noBibNumber.indexOf('<bibliography'));
    expect(bibliographyXml).not.toContain('citation-number');
  });

  it('旧版 numberBibliography 迁移成独立参考文献序号样式', () => {
    const off = normalizeFormOptions({ numberBibliography: false } as never);
    expect(off.bibliographyNumberStyle).toBe('none');
    const on = normalizeFormOptions({ numberBibliography: true } as never);
    expect(on.bibliographyNumberStyle).toBe('brackets');
    // 新表单没填时走默认（方块号 + 空格），旧值不会覆盖。
    expect(on.bibliographyNumberSpace).toBe(true);
  });
});
