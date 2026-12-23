import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  TypesetProfile,
  TypesetProfileParagraphFormat,
  TypesetTemplateManifest
} from '@studianda/shared';
import { buildDocx, type DocxSectionSpec, type DocxStyleSpec } from './docx-writer.js';
import {
  deleteTypesetTemplate,
  importTypesetTemplate,
  listTypesetTemplates,
  updateTypesetTemplate
} from './typeset-template-store.js';
import { getTypesetProfileRecord } from './typeset-profile-store.js';

/**
 * 「按规格排版」（P1）：把一份 TypesetProfile 物化成临时 .docx 模板，交给 Word 端
 * **已有的排版库套用通道**（复制节 + 按名复制样式 + 快照撤销）执行。
 *
 * 为什么走「中转模板」而不是新写一套 Word 端应用代码：
 * - Word 端复制样式/页面设置/页眉页脚的逻辑已经过真机 E2E 回归，复用它风险最小；
 * - 生成的模板只含样式与页面设置，没有第三方封面/图片，所以「套用」等于按规格写格式；
 * - 物化出来的模板同时留在模板库里，用户之后可以像普通模板一样复用/比较。
 */

export const PROFILE_TEMPLATE_PREFIX = '规格：';

const MAX_TEMPLATE_NAME = 80;

/** 生成模板在模板库里的固定名称（同名再次物化会覆盖旧模板）。 */
export function generatedTemplateName(profileName: string): string {
  return `${PROFILE_TEMPLATE_PREFIX}${profileName}`.slice(0, MAX_TEMPLATE_NAME);
}

function paragraphFormat(format: TypesetProfileParagraphFormat): TypesetProfileParagraphFormat {
  return {
    ...(format.font ? { font: format.font } : {}),
    ...(format.lineRule !== undefined ? { lineRule: format.lineRule } : {}),
    ...(format.lineTw !== undefined ? { lineTw: format.lineTw } : {}),
    ...(format.spaceBeforePt !== undefined ? { spaceBeforePt: format.spaceBeforePt } : {}),
    ...(format.spaceAfterPt !== undefined ? { spaceAfterPt: format.spaceAfterPt } : {}),
    ...(format.indentChars !== undefined ? { indentChars: format.indentChars } : {}),
    ...(format.align ? { align: format.align } : {}),
    ...(format.outlineLevel !== undefined ? { outlineLevel: format.outlineLevel } : {})
  };
}

/**
 * 规格 → Word 样式表。
 * 用 Word 内置样式的英文名（Normal / heading 1 / caption）：Word 会按名映射到内置样式并本地化，
 * 中文 Word 里的 NameLocal 就是「正文 / 标题 1 / 题注」，套用端按名匹配才能命中内置样式。
 */
export function profileDocxStyles(profile: TypesetProfile): DocxStyleSpec[] {
  const styles: DocxStyleSpec[] = [];
  const body = profile.styles.body;
  styles.push({
    styleId: 'Normal',
    name: 'Normal',
    defaultParagraph: true,
    ...(body?.font ? { font: body.font } : {}),
    ...(body ? { para: paragraphFormat(body) } : {})
  });
  for (const heading of profile.styles.headings) {
    if (heading.level < 1 || heading.level > 9) continue;
    styles.push({
      styleId: `Heading${heading.level}`,
      name: `heading ${heading.level}`,
      basedOn: 'Normal',
      ...(heading.font ? { font: heading.font } : {}),
      para: { ...paragraphFormat(heading), outlineLevel: heading.level }
    });
  }
  if (profile.styles.caption) {
    styles.push({
      styleId: 'Caption',
      name: 'caption',
      basedOn: 'Normal',
      ...(profile.styles.caption.font ? { font: profile.styles.caption.font } : {}),
      para: paragraphFormat(profile.styles.caption)
    });
  }
  if (profile.styles.bibliography) {
    // 参考文献样式是各校自定义的段落样式（Word 内置的 Bibliography 是域样式），保留中文名。
    styles.push({
      styleId: 'StudiandaBibliography',
      name: '参考文献',
      basedOn: 'Normal',
      ...(profile.styles.bibliography.font ? { font: profile.styles.bibliography.font } : {}),
      para: paragraphFormat(profile.styles.bibliography)
    });
  }
  return styles;
}

function sectionOf(profile: TypesetProfile): DocxSectionSpec {
  const firstSection = profile.sections[0];
  const pageNumber = firstSection?.pageNumber;
  return {
    pageSetup: profile.page,
    ...(firstSection?.header.odd ? { headerText: firstSection.header.odd } : {}),
    ...(firstSection?.footer.odd ? { footerText: firstSection.footer.odd } : {}),
    ...(pageNumber
      ? {
          pageNumber: {
            style:
              pageNumber.style === 'lowerRoman' || pageNumber.style === 'upperRoman'
                ? pageNumber.style
                : 'decimal',
            ...(pageNumber.start !== undefined ? { start: pageNumber.start } : {})
          }
        }
      : {})
  };
}

/** 物化时告诉用户的限制（不静默丢东西）。 */
export function profileMaterializeWarnings(profile: TypesetProfile): string[] {
  const warnings = [...profile.warnings];
  const push = (message: string): void => {
    if (!warnings.includes(message)) warnings.push(message);
  };
  if (profile.sections.length > 1) {
    push('规格里有多节：按规格排版只套用第一份页面设置/页眉页脚到当前文档所有节');
  }
  const firstSection = profile.sections[0];
  const evenOrFirst = firstSection
    ? Boolean(firstSection.header.even || firstSection.header.first || firstSection.footer.even || firstSection.footer.first)
    : false;
  if (evenOrFirst) {
    push('规格里的偶数页/首页页眉页脚暂不支持，只套用默认（奇数页）页眉页脚');
  }
  if (profile.cover.fields.length > 0) {
    push('封面字段不随规格套用：需要封面版式请用「格式模板库」导入学校模板');
  }
  if (profile.numbering?.detected) {
    push('自动编号格式未解析：编号仍需在 Word 里设置，或由学校模板提供');
  }
  if (profile.styles.headings.length === 0) {
    push('规格里没有标题格式：本次只套用正文/页面设置/页眉页脚');
  }
  return warnings;
}

/** 规格 → .docx 字节（模板本体：只有样式 + 页面设置 + 页眉页脚 + 一个空段落）。 */
export function buildProfileTemplateDocx(profile: TypesetProfile): Uint8Array {
  return buildDocx({
    styles: profileDocxStyles(profile),
    paragraphs: [{ styleId: 'Normal', runs: [{ text: '' }] }],
    section: sectionOf(profile),
    title: 'Studianda 排版规格模板',
    creator: 'Studianda'
  });
}

export interface MaterializeProfileResult {
  manifest: TypesetTemplateManifest;
  templateName: string;
  warnings: string[];
}

/**
 * 把规格库里的规格物化成模板库条目（同名覆盖旧条目）。
 * 返回 undefined 表示规格不存在。
 */
export function materializeTypesetProfile(
  dataDir: string,
  profileId: string
): MaterializeProfileResult | undefined {
  const record = getTypesetProfileRecord(dataDir, profileId);
  if (!record) return undefined;
  const templateName = generatedTemplateName(record.name);
  // 同名旧条目先删：避免「按规格排版」次数多了以后模板库堆满同名模板。
  for (const summary of listTypesetTemplates(dataDir)) {
    if (summary.name === templateName) deleteTypesetTemplate(dataDir, summary.id);
  }
  const dir = mkdtempSync(join(tmpdir(), 'studianda-typeset-profile-'));
  try {
    const file = join(dir, 'profile-template.docx');
    writeFileSync(file, buildProfileTemplateDocx(record.profile));
    const manifest = importTypesetTemplate(dataDir, { path: file, name: templateName });
    updateTypesetTemplate(dataDir, manifest.id, {
      notes: `由排版规格「${record.name}」自动生成；再次按规格排版会覆盖本条。`
    });
    return {
      manifest,
      templateName,
      warnings: profileMaterializeWarnings(record.profile)
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
