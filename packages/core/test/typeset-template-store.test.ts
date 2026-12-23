import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import {
  deleteTypesetTemplate,
  getTypesetTemplate,
  importTypesetTemplate,
  listTypesetTemplates,
  updateTypesetTemplate
} from '../src/server/typeset-template-store.js';

const tempDirs: string[] = [];

function makeDocx(): Uint8Array {
  const files: Record<string, Uint8Array> = {
    'word/document.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"' +
        ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<w:body>' +
        '<w:p><w:r><w:t>封面</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>{{学校名称}}</w:t></w:r></w:p>' +
        '<w:sectPr>' +
        '<w:headerReference w:type="default" r:id="rId1"/>' +
        '<w:pgSz w:w="11906" w:h="16838"/>' +
        '<w:pgMar w:top="1440" w:right="1417" w:bottom="1440" w:left="1701" w:gutter="0"/>' +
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
        '<w:p><w:r><w:t>XX大学</w:t></w:r></w:p></w:hdr>'
    ),
    'word/styles.xml': strToU8(
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        '<w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="正文"/>' +
        '<w:rPr><w:rFonts w:eastAsia="思源宋体"/><w:sz w:val="24"/></w:rPr></w:style>' +
        '</w:styles>'
    )
  };
  return zipSync(files);
}

function newTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'studianda-template-store-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // 忽略清理失败。
    }
  }
});

describe('typeset template store', () => {
  it('imports a .docx from a path and parses sections, header text, page setup, cover fields and styles', () => {
    const dir = newTempDir();
    const file = join(dir, 'template.docx');
    writeFileSync(file, makeDocx());

    const manifest = importTypesetTemplate(dir, { path: file, name: '测试模板' });
    expect(manifest.id).toBeTruthy();
    expect(manifest.name).toBe('测试模板');
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.source.fileName).toBe('template.docx');
    expect(manifest.sections).toHaveLength(1);
    expect(manifest.sections[0]?.header.odd).toBe('XX大学');
    expect(manifest.sections[0]?.pageSetup?.widthTw).toBe(11906);
    expect(manifest.sections[0]?.pageSetup?.leftMarginTw).toBe(1701);
    expect(manifest.sections[0]?.pageNumber?.style).toBe('decimal');
    expect(manifest.sections[0]?.pageNumber?.start).toBe(1);
    expect(manifest.cover.placeholders).toContain('学校名称');
    expect(manifest.cover.fields[0]?.key).toBe('学校名称');
    expect(manifest.styles[0]?.name).toBe('正文');
    expect(manifest.styles[0]?.sizePt).toBe(12);
    expect(manifest.apply.pageSetup).toBe(true);
    // 模板里没有「标题 N」样式：默认勾选按能力只勾真实存在的字段。
    expect(manifest.capabilities?.headingLevels).toEqual([]);
    expect(manifest.apply.styles.headingLevels).toEqual([]);
    expect(manifest.capabilities?.body).toBe(true);
    expect(manifest.capabilities?.headersOdd).toBe(true);
    expect(manifest.cover.detected).toBe(true);

    const listed = listTypesetTemplates(dir);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.id).toBe(manifest.id);
    expect(listed[0]?.sectionCount).toBe(1);
    expect(listed[0]?.coverFieldCount).toBe(1);

    const read = getTypesetTemplate(dir, manifest.id);
    expect(read?.name).toBe('测试模板');

    const updated = updateTypesetTemplate(dir, manifest.id, {
      name: '改名后的模板',
      notes: '只用于测试',
      license: { kind: 'user-provided', holder: '测试者' },
      apply: {
        pageSetup: true,
        styles: { body: true, headingLevels: [1, 2], caption: false, bibliography: true },
        headers: { odd: true, even: false, first: false },
        footers: { odd: false, even: false, first: false },
        pageNumbers: true,
        cover: false,
        bibliographyFormat: true
      }
    });
    expect(updated?.name).toBe('改名后的模板');
    expect(updated?.license.kind).toBe('user-provided');
    expect(updated?.apply.styles.headingLevels).toEqual([1, 2]);

    expect(deleteTypesetTemplate(dir, manifest.id)).toBe(true);
    expect(listTypesetTemplates(dir)).toHaveLength(0);
    expect(getTypesetTemplate(dir, manifest.id)).toBeUndefined();
  });

  it('rejects unsupported file types and missing files', () => {
    const dir = newTempDir();
    const bad = join(dir, 'template.txt');
    writeFileSync(bad, 'not a template');
    expect(() => importTypesetTemplate(dir, { path: bad })).toThrow(/不支持的文件类型/);
    expect(() => importTypesetTemplate(dir, { path: join(dir, 'missing.docx') })).toThrow();
  });

  it('keeps .doc files as-is with a warning', () => {
    const dir = newTempDir();
    const file = join(dir, 'legacy.doc');
    writeFileSync(file, Buffer.from('fake-doc-bytes'));
    const manifest = importTypesetTemplate(dir, { path: file });
    expect(manifest.sections).toHaveLength(0);
    expect(manifest.warnings.join(' ')).toMatch(/\.doc/);
  });
});
