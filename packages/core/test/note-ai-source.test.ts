/**
 * 笔记图片 AI 来源（provenance）落库/读取回归：
 *
 * 覆盖 saveNoteAsset 只读检测、note_assets.ai_source 编码、旧行按需补检测、
 * 以及笔记列表给正文图片汇总 aiImageSources（界面徽标数据源）。
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createCanvas } from '@napi-rs/canvas';
import { afterAll, describe, expect, it } from 'vitest';
import { Store } from '../src/store.js';

const root = mkdtempSync(path.join(tmpdir(), 'studianda-note-ai-source-'));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function storeAt(name: string): Store {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  return new Store(dir);
}

function dataUrl(mime: string, bytes: Uint8Array): string {
  return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
}

/** 可被 canvas 正常解码的 JPEG；在 SOI 后插入一条 APP1 XMP 段。 */
async function jpegWithXmp(xmp: string, width = 4, height = 3): Promise<Buffer> {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  context.fillStyle = '#336699';
  context.fillRect(0, 0, width, height);
  const jpeg = Buffer.from(await canvas.encode('jpeg'));
  const identifier = Buffer.from('http://ns.adobe.com/xap/1.0/', 'latin1');
  const payload = Buffer.from(xmp, 'utf8');
  const length = Buffer.alloc(2);
  length.writeUInt16BE(2 + identifier.length + 1 + payload.length);
  const segment = Buffer.concat([
    Buffer.from([0xff, 0xe1]),
    length,
    identifier,
    Buffer.from([0]),
    payload
  ]);
  return Buffer.concat([jpeg.subarray(0, 2), segment, jpeg.subarray(2)]);
}

/** 可正常解码、但元数据里没有 AI 标识的普通 PNG。 */
async function plainPng(): Promise<Buffer> {
  const canvas = createCanvas(3, 2);
  const context = canvas.getContext('2d');
  context.fillStyle = '#aa3355';
  context.fillRect(0, 0, 3, 2);
  return Buffer.from(await canvas.encode('png'));
}

const AI_XMP =
  '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
  '<rdf:Description xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" ' +
  'Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"/>' +
  '</rdf:RDF></x:xmpmeta>';

describe('图片 AI 来源落库', () => {
  it('带 XMP trainedAlgorithmicMedia 的图片：返回 aiSource、原图字节不变、ai_source 记 JSON', async () => {
    const store = storeAt('ai-jpeg');
    try {
      const bytes = await jpegWithXmp(AI_XMP);
      const record = await store.saveNoteAsset({ dataUrl: dataUrl('image/jpeg', bytes), filename: 'ai.jpg' });
      expect(record.aiSource?.sources).toContain('XMP');
      // 原图逐字节落盘：只读检测，不重编码、不删元数据。
      const stored = readFileSync(path.join(store.dataDir, 'note-assets', `${record.id}.jpg`));
      expect(stored.equals(bytes)).toBe(true);
      const db = (store as unknown as { db: DatabaseSync }).db;
      const row = db
        .prepare('SELECT ai_source FROM note_assets WHERE filename = ?')
        .get(`${record.id}.jpg`) as { ai_source: string | null } | undefined;
      expect(row?.ai_source).toBeTruthy();
      const decoded = JSON.parse(String(row?.ai_source)) as { sources: string[] };
      expect(decoded.sources).toContain('XMP');
    } finally {
      store.close();
    }
  });

  it('普通图片：ai_source 记为已检测空串，不返回 aiSource', async () => {
    const store = storeAt('plain');
    try {
      const bytes = await plainPng();
      const record = await store.saveNoteAsset({ dataUrl: dataUrl('image/png', bytes) });
      expect(record.aiSource).toBeUndefined();
      const db = (store as unknown as { db: DatabaseSync }).db;
      const row = db
        .prepare('SELECT ai_source FROM note_assets WHERE filename = ?')
        .get(`${record.id}.png`) as { ai_source: string | null } | undefined;
      expect(row?.ai_source).toBe('');
      expect(store.listNoteAssetAiSources()).toEqual([]);
    } finally {
      store.close();
    }
  });

  it('listNoteAssetAiSources 返回文件名/URL/来源；旧 NULL 行按需读文件补检测', async () => {
    const store = storeAt('list');
    try {
      const bytes = await jpegWithXmp(AI_XMP);
      const record = await store.saveNoteAsset({ dataUrl: dataUrl('image/jpeg', bytes) });
      const db = (store as unknown as { db: DatabaseSync }).db;
      // 模拟旧库/重建索引写入的行：ai_source 为 NULL。
      db.prepare('UPDATE note_assets SET ai_source = NULL WHERE filename = ?').run(`${record.id}.jpg`);
      // 旧行也要能撑起笔记徽标：列表装饰会先补齐缺失检测。
      store.createNote({ documentId: '', page: 0, quote: '', content: `![](${record.url})` });
      expect(store.listStandaloneNotes()[0]?.aiImageSources).toContain('XMP');
      const entries = store.listNoteAssetAiSources();
      expect(entries).toHaveLength(1);
      expect(entries[0]!.filename).toBe(`${record.id}.jpg`);
      expect(entries[0]!.url).toBe(record.url);
      expect(entries[0]!.sources).toContain('XMP');
      const row = db
        .prepare('SELECT ai_source FROM note_assets WHERE filename = ?')
        .get(`${record.id}.jpg`) as { ai_source: string | null } | undefined;
      expect(row?.ai_source).toBeTruthy();
    } finally {
      store.close();
    }
  });

  it('笔记列表给正文引用的 AI 图片汇总 aiImageSources（界面徽标数据源）', async () => {
    const store = storeAt('note-badge');
    try {
      const bytes = await jpegWithXmp(AI_XMP);
      const asset = await store.saveNoteAsset({ dataUrl: dataUrl('image/jpeg', bytes) });
      const plain = await store.saveNoteAsset({ dataUrl: dataUrl('image/png', await plainPng()) });
      store.createNote({
        documentId: '',
        page: 0,
        quote: '',
        content: `AI 图 ![](${asset.url}) 普通图 ![](${plain.url})`
      });
      const [note] = store.listStandaloneNotes();
      expect(note?.aiImageSources).toContain('XMP');
      expect(note?.aiImageSources).toHaveLength(1);
      // 图片级角标需要知道具体哪些文件带来源标识（条目级徽标仍保留）。
      expect(note?.aiImageFiles).toEqual([`${asset.id}.jpg`]);
      // 普通图片的笔记不带徽标数据。
      store.createNote({ documentId: '', page: 0, quote: '', content: `只有普通图 ![](${plain.url})` });
      const second = store.listStandaloneNotes().find((item) => !item.aiImageSources);
      expect(second).toBeTruthy();
    } finally {
      store.close();
    }
  });

  it('任何大图保存都不生成压缩预览/缩略图，只按原字节保存原图', async () => {
    const store = storeAt('no-preview-assets');
    try {
      const bytes = await jpegWithXmp(AI_XMP, 1800, 10);
      const asset = await store.saveNoteAsset({ dataUrl: dataUrl('image/jpeg', bytes) });
      expect(asset.aiSource?.sources).toContain('XMP');
      const dir = path.join(store.dataDir, 'note-assets');
      expect(existsSync(path.join(dir, `${asset.id}.preview.jpg`))).toBe(false);
      expect(readFileSync(path.join(dir, `${asset.id}.jpg`)).equals(bytes)).toBe(true);
      // AI 来源快照仍可读，徽标仍基于原图只读检测。
      expect(store.listNoteAssetAiSources()[0]?.sources).toContain('XMP');
    } finally {
      store.close();
    }
  });
});
