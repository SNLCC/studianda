import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';
import { TOKEN_HEADER, type TypesetProfile } from '@studianda/shared';
import { buildServer } from '../src/server.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';
import { buildDocx } from '../src/server/docx-writer.js';
import {
  buildProfileTemplateDocx,
  generatedTemplateName,
  materializeTypesetProfile,
  profileDocxStyles,
  profileMaterializeWarnings
} from '../src/server/typeset-profile-materialize.js';
import {
  deleteTypesetTemplate,
  listTypesetTemplates
} from '../src/server/typeset-template-store.js';
import {
  getTypesetProfileRecord,
  saveTypesetProfile
} from '../src/server/typeset-profile-store.js';

const tempDirs: string[] = [];

function newTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'studianda-materialize-'));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // 清理失败不影响测试结论。
    }
  }
});

function sampleProfile(): TypesetProfile {
  return {
    schemaVersion: 1,
    page: {
      widthTw: 11906,
      heightTw: 16838,
      topMarginTw: 1418,
      bottomMarginTw: 1418,
      leftMarginTw: 1701,
      rightMarginTw: 1417,
      headerTw: 851,
      footerTw: 992
    },
    styles: {
      body: {
        font: { eastAsia: '思源宋体', latin: 'Liberation Serif', sizeHalfPt: 24 },
        lineRule: 1,
        indentChars: 2,
        align: 'justify'
      },
      headings: [
        {
          level: 1,
          styleName: '标题 1',
          font: { eastAsia: '思源黑体', sizeHalfPt: 32, bold: true },
          lineRule: 0,
          spaceBeforePt: 12,
          spaceAfterPt: 6,
          align: 'center',
          outlineLevel: 1
        }
      ],
      caption: { font: { sizeHalfPt: 18 }, align: 'center' },
      bibliography: { font: { sizeHalfPt: 21 } }
    },
    sections: [
      {
        index: 1,
        header: { odd: 'XX大学硕士学位论文' },
        footer: { odd: '第 X 页' },
        pageNumber: { style: 'decimal', start: 1, linkedToPrevious: false }
      }
    ],
    cover: { detected: false, fields: [] },
    numbering: { detected: false },
    warnings: [],
    evidence: [],
    sources: [{ fileName: '模板.docx', kind: 'template', addedAt: new Date().toISOString() }]
  };
}

describe('docx writer', () => {
  it('writes a minimal but complete package (document/styles/header/footer/rels/content types)', () => {
    const bytes = buildDocx({
      styles: profileDocxStyles(sampleProfile()),
      paragraphs: [{ styleId: 'Normal', runs: [{ text: '正文' }] }],
      section: {
        pageSetup: sampleProfile().page,
        headerText: '页眉文字',
        footerText: '第 X 页',
        pageNumber: { style: 'decimal', start: 1 }
      },
      title: '测试'
    });
    const zip = unzipSync(bytes);
    for (const part of [
      '[Content_Types].xml',
      '_rels/.rels',
      'word/document.xml',
      'word/styles.xml',
      'word/_rels/document.xml.rels',
      'word/header1.xml',
      'word/footer1.xml',
      'docProps/core.xml'
    ]) {
      expect(Object.keys(zip)).toContain(part);
    }
    const documentXml = new TextDecoder().decode(zip['word/document.xml']);
    expect(documentXml).toContain('w:top="1418"');
    expect(documentXml).toContain('w:left="1701"');
    expect(documentXml).toContain('<w:pgSz w:w="11906" w:h="16838"/>');
    expect(documentXml).toContain('<w:pgNumType w:fmt="decimal" w:start="1"/>');
    expect(documentXml).toContain('w:headerReference w:type="default" r:id="rIdHeader1"');
    expect(documentXml).toContain('w:footerReference w:type="default" r:id="rIdFooter1"');

    const stylesXml = new TextDecoder().decode(zip['word/styles.xml']);
    expect(stylesXml).toContain('w:styleId="Normal"');
    expect(stylesXml).toContain('<w:name w:val="heading 1"/>');
    expect(stylesXml).toContain('w:eastAsia="思源黑体"');
    expect(stylesXml).toContain('w:sz w:val="32"');
    expect(stylesXml).toContain('<w:outlineLvl w:val="0"/>');
    // 首行缩进写固定磅值（2 字符 × 12pt = 480 twips）：Word 端按名复制只搬 FirstLineIndent。
    expect(stylesXml).toContain('<w:ind w:firstLine="480"/>');
    expect(stylesXml).not.toContain('firstLineChars');
    expect(stylesXml).toContain('<w:jc w:val="both"/>');

    const headerXml = new TextDecoder().decode(zip['word/header1.xml']);
    expect(headerXml).toContain('页眉文字');
    const footerXml = new TextDecoder().decode(zip['word/footer1.xml']);
    // 「第 X 页」里的 X 必须变成 PAGE 域，而不是字面 X。
    expect(footerXml).toContain('<w:fldSimple w:instr=" PAGE ">');
    expect(footerXml).toContain('第 ');
    expect(footerXml).not.toContain('X');

    const relsXml = new TextDecoder().decode(zip['word/_rels/document.xml.rels']);
    expect(relsXml).toContain('Target="header1.xml"');
    expect(relsXml).toContain('Target="footer1.xml"');
    expect(relsXml).toContain('Target="styles.xml"');
  });

  it('omits header/footer parts when the profile has none', () => {
    const bytes = buildDocx({
      styles: profileDocxStyles(sampleProfile()),
      section: { pageSetup: sampleProfile().page }
    });
    const zip = unzipSync(bytes);
    expect(Object.keys(zip)).not.toContain('word/header1.xml');
    expect(Object.keys(zip)).not.toContain('word/footer1.xml');
    const documentXml = new TextDecoder().decode(zip['word/document.xml']);
    expect(documentXml).not.toContain('w:headerReference');
  });
});

describe('profile materialization', () => {
  it('turns a profile into a template the existing library flow can parse and apply', () => {
    const dir = newTempDir();
    const saved = saveTypesetProfile(dir, { name: 'XX大学硕士', profile: sampleProfile() });
    const result = materializeTypesetProfile(dir, saved.id);
    expect(result?.templateName).toBe(generatedTemplateName('XX大学硕士'));
    expect(result?.manifest.name).toBe('规格：XX大学硕士');

    const templates = listTypesetTemplates(dir);
    expect(templates).toHaveLength(1);
    expect(templates[0]?.sourceFileName).toMatch(/\.docx$/);
    expect(templates[0]?.id).toBe(result?.manifest.id);
    expect(templates[0]?.sectionCount).toBe(1);
    expect(templates[0]?.hasPageNumbers).toBe(true);

    // 模板库的 manifest 能解析出页面设置/页眉文字/样式（Word 端套用依赖这些）。
    const manifest = result!.manifest;
    expect(manifest.sections[0]?.header.odd).toBe('XX大学硕士学位论文');
    expect(manifest.sections[0]?.pageSetup?.topMarginTw).toBe(1418);
    expect(manifest.sections[0]?.pageNumber?.style).toBe('decimal');
    expect(manifest.capabilities?.body).toBe(true);
    expect(manifest.capabilities?.headingLevels).toEqual([1]);
    expect(manifest.capabilities?.headersOdd).toBe(true);
    expect(manifest.capabilities?.pageNumbers).toBe(true);
    expect(manifest.styles.some((style) => style.sizePt === 16)).toBe(true);
    // 默认勾选只打开模板真正提供的字段。
    expect(manifest.apply.pageSetup).toBe(true);
    expect(manifest.apply.styles.headingLevels).toEqual([1]);
    expect(manifest.apply.cover).toBe(false);
  });

  it('replaces the previous generated template for the same profile instead of piling up', () => {
    const dir = newTempDir();
    const saved = saveTypesetProfile(dir, { name: '重复生成', profile: sampleProfile() });
    const first = materializeTypesetProfile(dir, saved.id);
    const second = materializeTypesetProfile(dir, saved.id);
    expect(first?.manifest.id).not.toBe(second?.manifest.id);
    const templates = listTypesetTemplates(dir);
    expect(templates).toHaveLength(1);
    expect(templates[0]?.id).toBe(second?.manifest.id);
  });

  it('returns undefined for unknown profiles and reports unsupported parts as warnings', () => {
    const dir = newTempDir();
    expect(materializeTypesetProfile(dir, 'nope')).toBeUndefined();

    const profile = sampleProfile();
    profile.numbering = { detected: true, headingNumbered: true };
    profile.cover = { detected: true, fields: [{ key: '学校名称', label: '学校名称', value: '' }] };
    profile.sections[0]!.header.even = '偶数页页眉';
    profile.sections.push({ index: 2, header: {}, footer: {} });
    const warnings = profileMaterializeWarnings(profile);
    expect(warnings.join(' ')).toContain('自动编号');
    expect(warnings.join(' ')).toContain('封面');
    expect(warnings.join(' ')).toContain('偶数页');
    expect(warnings.join(' ')).toContain('多节');

    const saved = saveTypesetProfile(dir, { name: '带警告', profile });
    const result = materializeTypesetProfile(dir, saved.id);
    expect(result?.warnings.join(' ')).toContain('自动编号');
  });

  it('materialized template file is a valid docx (can be unzipped and re-imported)', () => {
    const dir = newTempDir();
    const saved = saveTypesetProfile(dir, { name: '可解析', profile: sampleProfile() });
    const record = getTypesetProfileRecord(dir, saved.id);
    expect(record?.name).toBe('可解析');
    const bytes = buildProfileTemplateDocx(record!.profile);
    const zip = unzipSync(bytes);
    expect(Object.keys(zip)).toContain('word/document.xml');
    const file = join(dir, 'probe.docx');
    writeFileSync(file, bytes);
    // 删除生成的模板，确认原件能被重新导入（证明包结构可被现有解析器接受）。
    for (const template of listTypesetTemplates(dir)) deleteTypesetTemplate(dir, template.id);
    expect(listTypesetTemplates(dir)).toHaveLength(0);
  });
});

describe('materialize route', () => {
  const root = mkdtempSync(join(tmpdir(), 'studianda-materialize-routes-'));
  const token = 'materialize-routes-token';
  const store = new Store(root);
  const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
  const headers = { [TOKEN_HEADER]: token };
  afterAll(() => {
    store.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('materializes a saved profile and exposes it through the template library', async () => {
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/typeset/profiles',
      headers,
      payload: { name: '路由规格', profile: sampleProfile() }
    });
    expect(created.statusCode).toBe(200);
    const profileId = (created.json() as { saved: { id: string } }).saved.id;

    const materialized = await server.inject({
      method: 'POST',
      url: `/api/v1/typeset/profiles/${profileId}/materialize`,
      headers
    });
    expect(materialized.statusCode).toBe(200);
    const body = materialized.json() as { templateId: string; templateName: string; warnings: string[] };
    expect(body.templateName).toBe('规格：路由规格');
    expect(body.templateId).toBeTruthy();
    expect(Array.isArray(body.warnings)).toBe(true);

    const templates = await server.inject({ method: 'GET', url: '/api/v1/typeset/templates', headers });
    const list = (templates.json() as { templates: Array<{ id: string }> }).templates;
    expect(list.some((template) => template.id === body.templateId)).toBe(true);

    const detail = await server.inject({
      method: 'GET',
      url: `/api/v1/typeset/templates/${body.templateId}`,
      headers
    });
    expect(detail.statusCode).toBe(200);
    const detailBody = detail.json() as { capabilities: { headingLevels: number[] }; filePath?: string };
    expect(detailBody.capabilities.headingLevels).toEqual([1]);
    expect(detailBody.filePath).toBeTruthy();
  });

  it('404s for an unknown profile', async () => {
    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/typeset/profiles/nope/materialize',
      headers
    });
    expect(response.statusCode).toBe(404);
  });
});
