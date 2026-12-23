import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, mkdirSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { strToU8, zipSync } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';
import { TOKEN_HEADER } from '@studianda/shared';
import { buildServer } from '../src/server.js';
import { SecretStore } from '../src/secrets.js';
import { Store } from '../src/store.js';

const root = mkdtempSync(join(tmpdir(), 'studianda-chat-attachments-'));
const token = 'chat-attachments-token';
const store = new Store(root);
const server = buildServer({ token, version: 'test-version', store, secrets: new SecretStore() });
const headers = { [TOKEN_HEADER]: token };

afterAll(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

function makeTemplateDocx(): Uint8Array {
  return zipSync({
    'word/document.xml': strToU8(
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
        '<w:p><w:r><w:t>学校名称：XX大学</w:t></w:r></w:p>' +
        '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一章</w:t></w:r></w:p>' +
        '<w:p><w:pPr><w:pStyle w:val="Normal"/></w:pPr><w:r><w:t>正文</w:t></w:r></w:p>' +
        '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
        '<w:pgMar w:top="1418" w:right="1417" w:bottom="1418" w:left="1701" w:header="851" w:footer="992" w:gutter="0"/>' +
        '</w:sectPr></w:body></w:document>'
    ),
    'word/styles.xml': strToU8(
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="正文"/>' +
        '<w:rPr><w:rFonts w:eastAsia="思源宋体" w:ascii="Liberation Serif"/><w:sz w:val="24"/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="标题 1"/>' +
        '<w:pPr><w:outlineLvl w:val="0"/></w:pPr>' +
        '<w:rPr><w:rFonts w:eastAsia="思源黑体"/><w:b/><w:sz w:val="32"/></w:rPr></w:style>' +
        '</w:styles>'
    )
  });
}

const MINIMAL_CSL = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0">
  <info><title>测试样式</title></info>
  <citation><layout><text variable="title"/></layout></citation>
</style>`;

/** 1x1 PNG：图片附件只校验落盘与类型，不解码。 */
const MINIMAL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

/** 在最小 PNG 的 IEND 前插入 AIGC tEXt 块（来源检测只读容器元数据）。 */
function pngWithAigcText(): Buffer {
  const type = Buffer.alloc(8);
  const body = Buffer.from('AIGC\0' + JSON.stringify({ AIGC: { Label: 1, ContentProducer: '即梦AI' } }), 'utf8');
  type.writeUInt32BE(body.length, 0);
  type.write('tEXt', 4, 'latin1');
  const chunk = Buffer.concat([type, body, Buffer.alloc(4)]);
  return Buffer.concat([MINIMAL_PNG.subarray(0, MINIMAL_PNG.length - 12), chunk, MINIMAL_PNG.subarray(MINIMAL_PNG.length - 12)]);
}

async function makePdf(pageTexts: string[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  for (const text of pageTexts) {
    const page = pdf.addPage([300, 400]);
    if (text) page.drawText(text, { x: 40, y: 350, size: 16 });
  }
  return pdf.save();
}

function base64Of(bytes: Uint8Array | string): string {
  return Buffer.from(typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : bytes).toString('base64');
}

describe('in-app chat attachments', () => {
  it('ingests a school template into the template library AND the profile store', async () => {
    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/chat/attachments',
      headers,
      payload: { fileName: 'XX大学模板.docx', base64: base64Of(makeTemplateDocx()) }
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      attachmentId: string;
      kind: string;
      fileName: string;
      path: string;
      templateId?: string;
      profileId?: string;
      summary: string;
    };
    expect(body.kind).toBe('template');
    expect(body.fileName).toBe('XX大学模板.docx');
    expect(body.templateId).toBeTruthy();
    expect(body.profileId).toBeTruthy();
    expect(body.summary).toContain('已导入排版模板库');
    expect(existsSync(body.path)).toBe(true);

    const templates = await server.inject({ method: 'GET', url: '/api/v1/typeset/templates', headers });
    expect((templates.json() as { templates: unknown[] }).templates).toHaveLength(1);
    const profiles = await server.inject({ method: 'GET', url: '/api/v1/typeset/profiles', headers });
    expect((profiles.json() as { profiles: unknown[] }).profiles).toHaveLength(1);
    // 规格里能抽到真实参数（正文字号/页面设置），不是只存了个 id。
    const profileDetail = await server.inject({
      method: 'GET',
      url: `/api/v1/typeset/profiles/${body.profileId}`,
      headers
    });
    const profileBody = profileDetail.json() as {
      settings: { bodySizeHalfPts?: number; topMarginTw?: number };
    };
    expect(profileBody.settings.bodySizeHalfPts).toBe(24);
    expect(profileBody.settings.topMarginTw).toBe(1418);
  });

  it('ingests a .csl into the citation style library', async () => {
    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/chat/attachments',
      headers,
      payload: { fileName: 'my-style.csl', base64: base64Of(MINIMAL_CSL) }
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { kind: string; styleId?: string; summary: string };
    expect(body.kind).toBe('citation-style');
    expect(body.styleId).toBeTruthy();
    expect(body.summary).toContain('已导入引用样式库');
    const styles = await server.inject({ method: 'GET', url: '/api/v1/citation-styles', headers });
    expect(styles.statusCode).toBe(200);
  });

  it('stores a text attachment and returns a preview for the model', async () => {
    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/chat/attachments',
      headers,
      payload: { fileName: '格式说明.txt', base64: base64Of('正文：思源宋体小四，1.5 倍行距。') }
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { kind: string; path: string; summary: string };
    expect(body.kind).toBe('text');
    expect(body.summary).toContain('正文：思源宋体小四');
    expect(readFileSync(body.path, 'utf8')).toContain('1.5 倍行距');
  });

  it('stores a PDF without pre-extracting text (agent reads it on demand)', async () => {
    const pdf = await makePdf(['Readable page text for the attachment test', '']);
    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/chat/attachments',
      headers,
      payload: { fileName: '论文.pdf', base64: base64Of(pdf) }
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { kind: string; textPath?: string; path: string; summary: string };
    expect(body.kind).toBe('pdf');
    // 不在上传时抽取文本层：文件原样落盘，等模型用 files 工具按页读取。
    expect(body.textPath).toBeUndefined();
    expect(existsSync(join(body.path.replace(/[\\/][^\\/]+$/, ''), 'extracted.txt'))).toBe(false);
    expect(body.summary).toContain('按页读取');
  });

  it('binds attachments to a session and deletes them with the session', async () => {
    const ingest = await server.inject({
      method: 'POST',
      url: '/api/v1/chat/attachments',
      headers,
      payload: { fileName: '说明.md', base64: base64Of('# 说明') }
    });
    expect(ingest.statusCode).toBe(200);
    const attachmentId = (ingest.json() as { attachmentId: string }).attachmentId;
    const bound = await server.inject({
      method: 'POST',
      url: '/api/v1/chat/attachments/bind',
      headers,
      payload: { sessionId: 'session-1', attachmentIds: [attachmentId] }
    });
    expect(bound.statusCode).toBe(200);
    expect((bound.json() as { bound: number }).bound).toBe(1);
    const list = await server.inject({ method: 'GET', url: '/api/v1/chat/attachments?session=session-1', headers });
    expect((list.json() as { attachments: Array<{ id: string }> }).attachments.map((item) => item.id)).toEqual([attachmentId]);
    const removed = await server.inject({ method: 'DELETE', url: '/api/v1/chat/attachments?session=session-1', headers });
    expect((removed.json() as { deleted: number }).deleted).toBe(1);
    const after = await server.inject({ method: 'GET', url: '/api/v1/chat/attachments?session=session-1', headers });
    expect((after.json() as { attachments: unknown[] }).attachments).toHaveLength(0);
  });

  it('accepts an image attachment and reports its MIME', async () => {
    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/chat/attachments',
      headers,
      payload: { fileName: '截图.png', base64: MINIMAL_PNG.toString('base64') }
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { kind: string; mimeType?: string; summary: string };
    expect(body.kind).toBe('image');
    expect(body.mimeType).toBe('image/png');
    expect(body.summary).toContain('图片附件');
  });

  it('read-only detects AI provenance on image attachments, stores a snapshot, and keeps original bytes', async () => {
    const aiPng = pngWithAigcText();
    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/chat/attachments',
      headers,
      payload: { fileName: 'AI 生成图.png', base64: aiPng.toString('base64') }
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      attachmentId: string;
      path: string;
      aiSource?: { sources: string[]; producer: string };
      summary: string;
      warnings: string[];
    };
    expect(body.aiSource?.sources).toContain('AIGC');
    expect(body.aiSource?.producer).toBe('即梦AI');
    expect(body.summary).toContain('含 AI 图片');
    expect(body.warnings.join(' ')).toContain('只读检测');
    // 原图字节原样落盘：只读检测不改写、不重编码，也不删除元数据。
    expect(readFileSync(body.path).equals(aiPng)).toBe(true);
    // 索引保存 snapshot；之后列表直接返回，不依赖前端二次检测。
    const list = await server.inject({ method: 'GET', url: '/api/v1/chat/attachments', headers });
    const entry = (list.json() as { attachments: Array<{ id: string; aiSource?: { sources: string[] } }> }).attachments.find(
      (item) => item.id === body.attachmentId
    );
    expect(entry?.aiSource?.sources).toContain('AIGC');

    // 旧版本索引条目缺 aiSource 时，列表读取时补检测并写回；原图仍不变。
    const indexPath = join(root, 'chat-attachments', 'index.json');
    const entries = JSON.parse(readFileSync(indexPath, 'utf8')) as Array<Record<string, unknown>>;
    const old = entries.find((item) => item.id === body.attachmentId)!;
    delete old.aiSource;
    writeFileSync(indexPath, JSON.stringify(entries), 'utf8');
    const reread = await server.inject({ method: 'GET', url: '/api/v1/chat/attachments', headers });
    const hydrated = (reread.json() as { attachments: Array<{ id: string; aiSource?: { sources: string[] } | null }> }).attachments.find(
      (item) => item.id === body.attachmentId
    );
    expect(hydrated?.aiSource?.sources).toContain('AIGC');
    expect(readFileSync(body.path).equals(aiPng)).toBe(true);
  });

  it('records a null provenance snapshot for ordinary chat images', async () => {
    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/chat/attachments',
      headers,
      payload: { fileName: '普通图.png', base64: MINIMAL_PNG.toString('base64') }
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { attachmentId: string; aiSource?: unknown; summary: string };
    expect(body.aiSource).toBeUndefined();
    expect(body.summary).toContain('未发现 AI 标识');
    const list = await server.inject({ method: 'GET', url: '/api/v1/chat/attachments', headers });
    const entry = (list.json() as { attachments: Array<{ id: string; aiSource?: unknown }> }).attachments.find(
      (item) => item.id === body.attachmentId
    );
    expect(entry?.aiSource).toBeNull();
  });

  it('rejects unsupported extensions and empty payloads', async () => {
    const exe = await server.inject({
      method: 'POST',
      url: '/api/v1/chat/attachments',
      headers,
      payload: { fileName: 'setup.exe', base64: base64Of('MZ') }
    });
    expect(exe.statusCode).toBe(400);
    expect((exe.json() as { message?: string }).message ?? '').toContain('不支持的附件类型');

    const empty = await server.inject({
      method: 'POST',
      url: '/api/v1/chat/attachments',
      headers,
      payload: { fileName: '空.docx' }
    });
    expect(empty.statusCode).toBe(400);
  });

  it('does not leak attachments into the data dir as executable copies', async () => {
    const indexFile = join(root, 'chat-attachments', 'index.json');
    expect(existsSync(indexFile)).toBe(true);
    const index = JSON.parse(readFileSync(indexFile, 'utf8')) as Array<{ fileName: string; kind: string }>;
    expect(index.length).toBeGreaterThanOrEqual(3);
    expect(index.some((entry) => entry.kind === 'template')).toBe(true);
    // 文件名做过清洗（不含路径分隔符），防止落盘到目录外。
    for (const entry of index) {
      expect(entry.fileName).not.toContain('\\');
      expect(entry.fileName).not.toContain('/');
    }
    void writeFileSync;
  });

  it('cleans legacy unbound attachments and orphan dirs only after a dry run', async () => {
    const storeDir = join(root, 'chat-attachments');
    const oldIso = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
    const newIso = new Date().toISOString();
    writeFileSync(join(storeDir, 'index.json'), JSON.stringify([
      { id: 'legacy-1', fileName: 'old.txt', kind: 'text', size: 5, storedAt: oldIso, summary: '' },
      { id: 'bound-1', fileName: 'bound.txt', kind: 'text', size: 5, storedAt: oldIso, sessionId: 'session-1', summary: '' },
      { id: 'fresh-1', fileName: 'new.txt', kind: 'text', size: 5, storedAt: newIso, summary: '' }
    ]), 'utf8');
    for (const id of ['legacy-1', 'bound-1', 'fresh-1', 'orphan-1']) {
      mkdirSync(join(storeDir, id), { recursive: true });
      writeFileSync(join(storeDir, id, 'file.txt'), 'x');
    }
    // 孤儿目录的时间也调到阈值前。
    const orphanDir = join(storeDir, 'orphan-1');
    const past = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    utimesSync(orphanDir, past, past);

    const dry = await server.inject({
      method: 'POST',
      url: '/api/v1/chat/attachments/cleanup',
      headers,
      payload: { dryRun: true }
    });
    expect(dry.statusCode).toBe(200);
    expect(dry.json()).toMatchObject({ dryRun: true, unbound: 1, orphans: 1 });
    // dry run 不动磁盘。
    expect(existsSync(join(storeDir, 'legacy-1'))).toBe(true);
    expect(existsSync(orphanDir)).toBe(true);

    const applied = await server.inject({
      method: 'POST',
      url: '/api/v1/chat/attachments/cleanup',
      headers,
      payload: { dryRun: false }
    });
    expect(applied.json()).toMatchObject({ dryRun: false, unbound: 1, orphans: 1 });
    expect(existsSync(join(storeDir, 'legacy-1'))).toBe(false);
    expect(existsSync(orphanDir)).toBe(false);
    expect(existsSync(join(storeDir, 'bound-1'))).toBe(true);
    expect(existsSync(join(storeDir, 'fresh-1'))).toBe(true);
    const remaining = JSON.parse(readFileSync(join(storeDir, 'index.json'), 'utf8')) as Array<{ id: string }>;
    expect(remaining.map((entry) => entry.id)).toEqual(['bound-1', 'fresh-1']);
  });
});
