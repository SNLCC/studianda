import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';
import { TOKEN_HEADER } from '@studianda/shared';
import { buildServer } from '../src/server.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';
import { extractTypesetProfile, normalizeTypesetProfile } from '../src/server/typeset-profile.js';
import {
  deleteTypesetProfile,
  getTypesetProfileRecord,
  listTypesetProfiles,
  saveTypesetProfile,
  updateTypesetProfileRecord
} from '../src/server/typeset-profile-store.js';

const tempDirs: string[] = [];

function newTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'studianda-typeset-profile-'));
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

function makeTemplateDocx(): Uint8Array {
  const files: Record<string, Uint8Array> = {
    'word/document.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"' +
        ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<w:body>' +
        '<w:p><w:r><w:t>学校名称：XX大学</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>学号：2024001</w:t></w:r></w:p>' +
        '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一章 绪论</w:t></w:r></w:p>' +
        '<w:p><w:pPr><w:pStyle w:val="Normal"/></w:pPr><w:r><w:t>正文第一段</w:t></w:r></w:p>' +
        '<w:p><w:pPr><w:pStyle w:val="Normal"/></w:pPr><w:r><w:t>正文第二段</w:t></w:r></w:p>' +
        '<w:sectPr>' +
        '<w:headerReference w:type="default" r:id="rId1"/>' +
        '<w:pgSz w:w="11906" w:h="16838"/>' +
        '<w:pgMar w:top="1418" w:right="1417" w:bottom="1418" w:left="1701" w:header="851" w:footer="992" w:gutter="0"/>' +
        '<w:pgNumType w:start="1" w:fmt="decimal"/>' +
        '</w:sectPr>' +
        '</w:body></w:document>'
    ),
    'word/_rels/document.xml.rels': strToU8(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>' +
        '</Relationships>'
    ),
    'word/header1.xml': strToU8(
      '<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        '<w:p><w:r><w:t>XX大学硕士学位论文</w:t></w:r></w:p></w:hdr>'
    ),
    'word/styles.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        '<w:docDefaults>' +
        '<w:rPrDefault><w:rPr><w:rFonts w:ascii="Liberation Serif" w:hAnsi="Liberation Serif" w:eastAsia="思源宋体"/>' +
        '<w:sz w:val="21"/></w:rPr></w:rPrDefault>' +
        '<w:pPrDefault><w:pPr><w:spacing w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault>' +
        '</w:docDefaults>' +
        '<w:style w:type="paragraph" w:default="1" w:styleId="Normal">' +
        '<w:name w:val="正文"/><w:rPr><w:sz w:val="24"/></w:rPr>' +
        '<w:pPr><w:spacing w:line="360" w:lineRule="auto"/><w:ind w:firstLineChars="200"/>' +
        '<w:jc w:val="both"/></w:pPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Heading1">' +
        '<w:name w:val="标题 1"/><w:basedOn w:val="Normal"/>' +
        '<w:pPr><w:outlineLvl w:val="0"/><w:ind w:firstLineChars="0"/>' +
        '<w:spacing w:before="240" w:after="120" w:line="240" w:lineRule="auto"/></w:pPr>' +
        '<w:rPr><w:rFonts w:eastAsia="思源黑体"/><w:b/><w:sz w:val="32"/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Caption">' +
        '<w:name w:val="题注"/><w:rPr><w:sz w:val="18"/></w:rPr>' +
        '<w:pPr><w:jc w:val="center"/></w:pPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Bibliography">' +
        '<w:name w:val="参考文献"/><w:rPr><w:sz w:val="18"/></w:rPr></w:style>' +
        '</w:styles>'
    )
  };
  return zipSync(files);
}

function writeFile(dir: string, name: string, bytes: Uint8Array | string): string {
  const file = join(dir, name);
  writeFileSync(file, bytes);
  return file;
}

describe('typeset profile extraction', () => {
  it('extracts page setup, style formats (font/size/line/indent/align), headings, cover and evidence from a .docx', () => {
    const dir = newTempDir();
    const file = writeFile(dir, 'XX大学模板.docx', makeTemplateDocx());

    const profile = extractTypesetProfile([{ path: file }]);

    expect(profile.schemaVersion).toBe(1);
    expect(profile.page.widthTw).toBe(11906);
    expect(profile.page.heightTw).toBe(16838);
    expect(profile.page.topMarginTw).toBe(1418);
    expect(profile.page.leftMarginTw).toBe(1701);
    expect(profile.page.headerTw).toBe(851);
    expect(profile.page.footerTw).toBe(992);

    expect(profile.styles.body?.font?.eastAsia).toBe('思源宋体');
    expect(profile.styles.body?.font?.latin).toBe('Liberation Serif');
    expect(profile.styles.body?.font?.sizeHalfPt).toBe(24);
    expect(profile.styles.body?.lineRule).toBe(1);
    expect(profile.styles.body?.indentChars).toBe(2);
    expect(profile.styles.body?.align).toBe('justify');

    const heading1 = profile.styles.headings.find((heading) => heading.level === 1);
    expect(heading1?.level).toBe(1);
    expect(heading1?.styleName).toBe('标题 1');
    expect(heading1?.font?.eastAsia).toBe('思源黑体');
    expect(heading1?.font?.sizeHalfPt).toBe(32);
    expect(heading1?.font?.bold).toBe(true);
    expect(heading1?.outlineLevel).toBe(1);
    expect(heading1?.lineRule).toBe(0);
    expect(heading1?.spaceBeforePt).toBe(12);
    expect(heading1?.spaceAfterPt).toBe(6);

    expect(profile.styles.caption?.font?.sizeHalfPt).toBe(18);
    expect(profile.styles.caption?.align).toBe('center');
    expect(profile.styles.bibliography?.font?.sizeHalfPt).toBe(18);
    expect(profile.styles.bibliography?.font?.eastAsia).toBe('思源宋体');

    expect(profile.sections).toHaveLength(1);
    expect(profile.sections[0]?.header.odd).toBe('XX大学硕士学位论文');
    expect(profile.sections[0]?.pageNumber?.style).toBe('decimal');

    expect(profile.cover.detected).toBe(true);
    const coverKeys = profile.cover.fields.map((field) => field.key);
    expect(coverKeys).toContain('学校名称');
    expect(coverKeys).toContain('学号');

    expect(profile.numbering?.detected).toBe(false);
    expect(profile.sources).toHaveLength(1);
    expect(profile.sources[0]?.fileName).toBe('XX大学模板.docx');
    expect(profile.sources[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);

    const keys = profile.evidence.map((entry) => entry.key);
    expect(keys).toContain('page');
    expect(keys).toContain('styles.body');
    expect(keys).toContain('styles.headings.1');
    expect(keys).toContain('styles.caption');
    expect(keys).toContain('styles.bibliography');
    expect(keys).toContain('cover');
    const bodyEvidence = profile.evidence.find((entry) => entry.key === 'styles.body');
    expect(bodyEvidence?.source).toContain('styles.xml');
    expect(bodyEvidence?.quote).toContain('1.5 倍行距');
  });

  it('flags auto numbering without trying to parse it', () => {
    const dir = newTempDir();
    // 标题样式带 numPr（Word 自动编号/多级列表）。
    const bytes = zipSync({
      'word/document.xml': strToU8(
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
          '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一章</w:t></w:r></w:p>' +
          '<w:p><w:pPr><w:pStyle w:val="Normal"/></w:pPr><w:r><w:t>正文</w:t></w:r></w:p>' +
          '</w:body></w:document>'
      ),
      'word/styles.xml': strToU8(
        '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
          '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="正文"/>' +
          '<w:rPr><w:sz w:val="24"/></w:rPr></w:style>' +
          '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="标题 1"/>' +
          '<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' +
          '<w:outlineLvl w:val="0"/></w:pPr></w:style>' +
          '</w:styles>'
      )
    });
    const file = writeFile(dir, '编号模板.docx', bytes);
    const profile = extractTypesetProfile([{ path: file }]);
    expect(profile.numbering?.detected).toBe(true);
    expect(profile.numbering?.headingNumbered).toBe(true);
    expect(profile.warnings.join(' ')).toContain('自动编号');
  });

  it('treats numId=0 as "no numbering" and honors an explicit zero indent', () => {
    const dir = newTempDir();
    // Word/python-docx 的内置标题样式常带 <w:numPr><w:numId w:val="0"/></w:numPr>（表示无编号），
    // 标题又把 firstLine 显式设成 0：两者都不能被当成「有编号/有缩进」。
    const bytes = zipSync({
      'word/document.xml': strToU8(
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
          '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一章</w:t></w:r></w:p>' +
          '<w:p><w:pPr><w:pStyle w:val="Normal"/></w:pPr><w:r><w:t>正文</w:t></w:r></w:p>' +
          '</w:body></w:document>'
      ),
      'word/styles.xml': strToU8(
        '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
          '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="正文"/>' +
          '<w:rPr><w:sz w:val="24"/></w:rPr>' +
          '<w:pPr><w:ind w:firstLine="480"/></w:pPr></w:style>' +
          '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="标题 1"/>' +
          '<w:basedOn w:val="Normal"/>' +
          '<w:pPr><w:ind w:firstLine="0"/><w:outlineLvl w:val="0"/>' +
          '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="0"/></w:numPr></w:pPr>' +
          '<w:rPr><w:sz w:val="32"/></w:rPr></w:style>' +
          // 模板里常带、但正文没用到的列表样式：不能算「文档有自动编号」。
          '<w:style w:type="paragraph" w:styleId="ListNumber"><w:name w:val="List Number"/>' +
          '<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="5"/></w:numPr></w:pPr></w:style>' +
          '</w:styles>'
      )
    });
    const file = writeFile(dir, '零缩进模板.docx', bytes);
    const profile = extractTypesetProfile([{ path: file }]);
    expect(profile.numbering?.detected).toBe(false);
    expect(profile.styles.body?.indentChars).toBe(2);
    expect(profile.styles.headings[0]?.indentChars).toBeUndefined();
  });

  it('parses written instructions (.txt) into a partial profile', () => {
    const dir = newTempDir();
    const file = writeFile(
      dir,
      '学校格式说明.txt',
      [
        '页边距：上 2.5cm，下 2.5cm，左 3cm，右 2.5cm。',
        '正文：思源宋体小四，1.5 倍行距，首行缩进 2 字符。',
        '一级标题：思源黑体三号。',
        '参考文献：五号。'
      ].join('\n')
    );

    const profile = extractTypesetProfile([{ path: file, kind: 'instructions' }]);
    expect(profile.page.topMarginTw).toBe(1418);
    expect(profile.page.leftMarginTw).toBe(1701);
    expect(profile.styles.body?.font?.sizeHalfPt).toBe(24);
    expect(profile.styles.body?.lineRule).toBe(1);
    expect(profile.styles.body?.indentChars).toBe(2);
    expect(profile.styles.headings[0]?.level).toBe(1);
    expect(profile.styles.headings[0]?.font?.sizeHalfPt).toBe(32);
    expect(profile.styles.bibliography?.font?.sizeHalfPt).toBe(21);
    expect(profile.sources[0]?.kind).toBe('instructions');
    expect(profile.evidence.some((entry) => entry.key === 'instructions')).toBe(true);
    // 说明文档只写参数：章体信息需要模板/范文补，必须明确告知。
    expect(profile.warnings.join(' ')).toContain('说明文档只解析');
  });

  it('merges template + instructions: template wins, conflicts are reported', () => {
    const dir = newTempDir();
    const template = writeFile(dir, '模板.docx', makeTemplateDocx());
    const instructions = writeFile(
      dir,
      '说明.txt',
      ['正文：三号。', '页边距：上 3cm。'].join('\n')
    );

    const profile = extractTypesetProfile([
      { path: template, kind: 'template' },
      { path: instructions, kind: 'instructions' }
    ]);
    // 正文：模板 12pt 优先，说明文档写的三号（16pt）只记录冲突。
    expect(profile.styles.body?.font?.sizeHalfPt).toBe(24);
    expect(profile.page.topMarginTw).toBe(1418);
    expect(profile.sources.map((source) => source.fileName)).toEqual(['模板.docx', '说明.txt']);
    expect(profile.warnings.join(' ')).toMatch(/冲突|字号/);
  });

  it('rejects unsupported or unreadable inputs', () => {
    const dir = newTempDir();
    const legacy = writeFile(dir, 'old.doc', 'not a docx');
    expect(() => extractTypesetProfile([{ path: legacy, kind: 'template' }])).toThrow(/docx/);
    expect(() => extractTypesetProfile([])).toThrow(/至少需要一个文件/);
    const textFile = writeFile(dir, 'notes.txt', '页边距：上 2cm。');
    expect(() => extractTypesetProfile([{ path: textFile, kind: 'template' }])).toThrow(/不是可解析的 Word 文件/);
  });
});

describe('typeset profile store and normalization', () => {
  it('saves, lists, updates and deletes profiles; same name replaces the old record', () => {
    const dir = newTempDir();
    const profile = extractTypesetProfile([
      { path: writeFile(dir, '模板.docx', makeTemplateDocx()) }
    ]);

    const saved = saveTypesetProfile(dir, { name: 'XX大学硕士', profile });
    expect(saved.id).toBeTruthy();
    expect(saved.profile.styles.body?.font?.sizeHalfPt).toBe(24);

    const summaries = listTypesetProfiles(dir);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]?.headingLevels).toEqual([1]);
    expect(summaries[0]?.bodySizeHalfPt).toBe(24);
    expect(summaries[0]?.sourceFileNames).toEqual(['模板.docx']);

    const replaced = saveTypesetProfile(dir, { name: 'XX大学硕士', profile });
    expect(replaced.id).toBe(saved.id);
    expect(listTypesetProfiles(dir)).toHaveLength(1);

    const renamed = updateTypesetProfileRecord(dir, saved.id, { name: '改名后' });
    expect(renamed?.name).toBe('改名后');
    expect(getTypesetProfileRecord(dir, saved.id)?.name).toBe('改名后');

    expect(deleteTypesetProfile(dir, saved.id)).toBe(true);
    expect(deleteTypesetProfile(dir, saved.id)).toBe(false);
    expect(listTypesetProfiles(dir)).toHaveLength(0);
  });

  it('normalizes agent-supplied JSON: keeps known fields, clamps values, rejects bad versions', () => {
    const profile = normalizeTypesetProfile({
      schemaVersion: 1,
      page: { topMarginTw: 1418, widthTw: -5 },
      styles: {
        body: { font: { eastAsia: '思源宋体', sizeHalfPt: 9999 }, lineRule: 7, indentChars: 2 },
        headings: [{ level: 1, font: { sizeHalfPt: 32 } }, { level: 9.5 }]
      },
      warnings: ['手工补的'],
      evidence: [{ key: 'styles.body', source: 'agent 归纳' }]
    });
    expect(profile.page.topMarginTw).toBe(1418);
    expect(profile.page.widthTw).toBeUndefined();
    expect(profile.styles.body?.font?.eastAsia).toBe('思源宋体');
    expect(profile.styles.body?.font?.sizeHalfPt).toBeUndefined();
    expect(profile.styles.body?.lineRule).toBeUndefined();
    expect(profile.styles.headings).toHaveLength(1);
    expect(profile.warnings).toEqual(['手工补的']);

    expect(() => normalizeTypesetProfile({ schemaVersion: 2 })).toThrow(/schemaVersion/);
    expect(() => normalizeTypesetProfile('nope')).toThrow(/对象/);
  });
});

describe('typeset profile routes', () => {
  const root = mkdtempSync(join(tmpdir(), 'studianda-typeset-profile-routes-'));
  const token = 'typeset-profile-routes-token';
  const store = new Store(root);
  const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
  const headers = { [TOKEN_HEADER]: token };

  const dir = mkdtempSync(join(tmpdir(), 'studianda-typeset-profile-fixtures-'));
  const templateFile = writeFile(dir, '模板.docx', makeTemplateDocx());

  afterAll(() => {
    store.close();
    rmSync(root, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  });

  it('extracts a profile without saving it', async () => {
    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/typeset/profiles/extract',
      headers,
      payload: { path: templateFile }
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      profile: { page: { topMarginTw?: number } };
      settings: { bodySizeHalfPts?: number; heading1HalfPts?: number; topMarginTw?: number };
    };
    expect(body.profile.page.topMarginTw).toBe(1418);
    expect(body.settings.bodySizeHalfPts).toBe(24);
    expect(body.settings.heading1HalfPts).toBe(32);
    expect(body.settings.topMarginTw).toBe(1418);
    // 只提取不保存。
    const list = await server.inject({ method: 'GET', url: '/api/v1/typeset/profiles', headers });
    expect((list.json() as { profiles: unknown[] }).profiles).toHaveLength(0);
  });

  it('imports a profile file into the store, then serves/renames/deletes it', async () => {
    const imported = await server.inject({
      method: 'POST',
      url: '/api/v1/typeset/profiles/import',
      headers,
      payload: { path: templateFile, name: 'XX大学硕士' }
    });
    expect(imported.statusCode).toBe(200);
    const saved = (imported.json() as { saved: { id: string; name: string } }).saved;
    expect(saved.name).toBe('XX大学硕士');

    const list = await server.inject({ method: 'GET', url: '/api/v1/typeset/profiles', headers });
    expect((list.json() as { profiles: Array<{ id: string }> }).profiles).toHaveLength(1);

    const detail = await server.inject({
      method: 'GET',
      url: `/api/v1/typeset/profiles/${saved.id}`,
      headers
    });
    expect(detail.statusCode).toBe(200);
    const detailBody = detail.json() as {
      profile: { sources: Array<{ fileName: string }> };
      settings: { bibliographyHalfPts?: number };
    };
    expect(detailBody.profile.sources[0]?.fileName).toBe('模板.docx');
    expect(detailBody.settings.bibliographyHalfPts).toBe(18);

    const patched = await server.inject({
      method: 'PATCH',
      url: `/api/v1/typeset/profiles/${saved.id}`,
      headers,
      payload: { name: '改名后的规格' }
    });
    expect(patched.statusCode).toBe(200);
    expect((patched.json() as { saved: { name: string } }).saved.name).toBe('改名后的规格');

    const deleted = await server.inject({
      method: 'DELETE',
      url: `/api/v1/typeset/profiles/${saved.id}`,
      headers
    });
    expect(deleted.statusCode).toBe(200);
    expect(
      (await server.inject({ method: 'GET', url: '/api/v1/typeset/profiles', headers })).json()
    ).toEqual({ profiles: [] });
  });

  it('validates inputs', async () => {
    const missingPath = await server.inject({
      method: 'POST',
      url: '/api/v1/typeset/profiles/extract',
      headers,
      payload: {}
    });
    expect(missingPath.statusCode).toBe(400);

    const badProfile = await server.inject({
      method: 'POST',
      url: '/api/v1/typeset/profiles',
      headers,
      payload: { name: 'x', profile: { schemaVersion: 99 } }
    });
    expect(badProfile.statusCode).toBe(400);

    const notFound = await server.inject({
      method: 'GET',
      url: '/api/v1/typeset/profiles/nope',
      headers
    });
    expect(notFound.statusCode).toBe(404);
  });
});
