import { copyFileSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { zipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { afterAll, describe, expect, it } from 'vitest';
import { SecretStore } from '../src/secrets.js';
import { buildServer } from '../src/server.js';
import { AttachmentChangedError, Store } from '../src/store.js';
import { saveZoteroConfig, zoteroAttachment } from '../src/zotero.js';

const TEST_PDF =
  process.env.STUDIANDA_TEST_PDF ??
  path.resolve(import.meta.dirname, 'fixtures/sample-paper.pdf');
const token = 'zotero-integrity-token';
const dataDir = mkdtempSync(path.join(tmpdir(), 'studianda-zotero-integrity-'));
const store = new Store(dataDir);
const secrets = new SecretStore();
const server = buildServer({ token, version: 'test-version', store, secrets });

afterAll(async () => {
  await server.close();
  store.close();
  rmSync(dataDir, { recursive: true, force: true });
});

function rawRun(sql: string, ...params: unknown[]): void {
  const db = (
    store as unknown as {
      db: { prepare: (statement: string) => { run: (...args: unknown[]) => unknown } };
    }
  ).db;
  db.prepare(sql).run(...params);
}

function configureWebdav(baseUrl: string): void {
  saveZoteroConfig(store, secrets, {
    mode: 'webdav',
    library_type: 'users',
    library_id: '123',
    webdav_url: 'https://dav.test/zotero',
    webdav_user: 'user',
    webdav_password: 'password',
    api_key: 'zotero-key'
  });
  // 测试用本机 http 替身：绕过保存时的 HTTPS 校验（等价于既有 zotero.test.ts 的做法）。
  store.updateSettings({
    'zotero.webdav_url': `${baseUrl}/dav`,
    'zotero.webdav_user': 'user'
  });
}

/** 起一个只读的 Zotero/WebDAV 替身：附件 ZIP 内容由调用方决定。 */
async function mockZotero(
  zipFor: (itemKey: string) => Uint8Array
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const pdfBytes = new Uint8Array(readFileSync(TEST_PDF));
  const mock = createServer((request, response) => {
    const url = request.url ?? '';
    if (url.startsWith('/dav/')) {
      const key = url.replace('/dav/', '').replace('.zip', '');
      response.setHeader('content-type', 'application/zip');
      response.end(Buffer.from(zipFor(key)));
      return;
    }
    response.setHeader('content-type', 'application/json');
    if (url.includes('/items/PARENT')) {
      response.end(JSON.stringify({ data: { title: '附件包论文', creators: [] } }));
      return;
    }
    response.end(
      JSON.stringify({
        data: {
          itemType: 'attachment',
          contentType: 'application/pdf',
          filename: 'paper.pdf',
          parentItem: 'PARENT',
          size: pdfBytes.byteLength
        }
      })
    );
  });
  await new Promise<void>((resolve) => mock.listen(0, '127.0.0.1', resolve));
  const address = mock.address();
  if (address == null || typeof address === 'string') throw new Error('mock address');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        mock.close((error) => (error ? reject(error) : resolve()))
      )
  };
}

describe('WebDAV 附件必须唯一', () => {
  it('压缩包里有多份 PDF 时拒绝，而不是取第一个', async () => {
    const pdfBytes = new Uint8Array(readFileSync(TEST_PDF));
    const mock = await mockZotero(() =>
      zipSync({ '正文.pdf': pdfBytes, '附录.pdf': pdfBytes })
    );
    configureWebdav(mock.baseUrl);
    try {
      await expect(zoteroAttachment(store, secrets, 'MULTI001', undefined, mock.baseUrl)).rejects.toThrow(
        '无法唯一定位'
      );
    } finally {
      await mock.close();
    }
  });

  it('按 %ZB64 解出文件名后能唯一定位 PDF', async () => {
    const pdfBytes = new Uint8Array(readFileSync(TEST_PDF));
    const encoded = `${Buffer.from('真正附件.pdf').toString('base64')}%ZB64`;
    const mock = await mockZotero(() => zipSync({ [encoded]: pdfBytes }));
    configureWebdav(mock.baseUrl);
    try {
      const attachment = await zoteroAttachment(
        store,
        secrets,
        'ZB640001',
        undefined,
        mock.baseUrl
      );
      expect(attachment.bytes?.byteLength).toBeGreaterThan(0);
    } finally {
      await mock.close();
    }
  });
});

describe('Zotero 本机附件变化', () => {
  it('文件被外部修改后拒绝继续使用旧索引', async () => {
    const source = path.join(dataDir, 'zotero-local.pdf');
    copyFileSync(TEST_PDF, source);
    const document = await store.importZoteroDocument({
      identity: 'zotero-local:TEST01',
      title: '本机附件论文',
      author: 'Ada',
      externalPath: source
    });
    expect(store.getDocumentPath(document.id)).toBe(source);

    // 模拟 Zotero 重新同步/外部替换：mtime 变化，大小不变。
    const future = new Date(Date.now() + 10_000);
    utimesSync(source, future, future);

    expect(() => store.getDocumentPath(document.id)).toThrow(AttachmentChangedError);
    const response = await server.inject({
      method: 'GET',
      url: `/api/v1/documents/${document.id}/pages/1`,
      headers: { 'x-studianda-token': token }
    });
    expect(response.statusCode).toBe(409);
    expect((response.json() as { error: string }).error).toBe('attachment_changed');
  });
});

describe('P0-2：同一条目的另一份附件不会被就地覆盖', () => {
  const ZOTERO_ITEM = 'PARENT01';

  async function makeSecondPdf(): Promise<string> {
    const pdf = await PDFDocument.create();
    pdf.addPage([360, 480]).drawText('SECOND ATTACHMENT BODY', { x: 40, y: 400, size: 14 });
    const file = path.join(dataDir, 'second-attachment.pdf');
    writeFileSync(file, await pdf.save());
    return file;
  }

  it('同一条目、不同附件 key：拒绝覆盖，原有行保持不动', async () => {
    const source = path.join(dataDir, 'first-attachment.pdf');
    copyFileSync(TEST_PDF, source);
    const first = await store.importZoteroDocument({
      identity: 'local:users:0:legacy:ATTACH01',
      legacyIdentity: 'local:users:0:ATTACH01',
      title: '同一部著作',
      author: 'Author',
      zoteroItemKey: ZOTERO_ITEM,
      externalPath: source
    });
    const before = store.getDocument(first.id)!;
    const secondPdf = await makeSecondPdf();
    await expect(
      store.importZoteroDocument({
        identity: 'local:users:0:legacy:ATTACH02',
        legacyIdentity: 'local:users:0:ATTACH02',
        title: '同一部著作',
        author: 'Author',
        zoteroItemKey: ZOTERO_ITEM,
        externalPath: secondPdf,
        confirmDuplicate: true
      })
    ).rejects.toThrow('另一份 PDF');
    const after = store.getDocument(first.id)!;
    // 拒绝覆盖：文件、页数、标题都不变（批注/索引仍指向原来的页码坐标系）。
    expect(after.sha256).toBe(before.sha256);
    expect(after.pages).toBe(before.pages);
    expect(after.name).toBe(before.name);
    expect(store.getDocumentPath(first.id)).toBe(source);
  });

  it('同一附件换身份（旧库 legacy 格式）仍就地更新，不误判', async () => {
    const source = path.join(dataDir, 'legacy-identity.pdf');
    copyFileSync(TEST_PDF, source);
    const first = await store.importZoteroDocument({
      identity: 'local:users:0:ATTACH03',
      title: '换身份的同一附件',
      author: 'Author',
      zoteroItemKey: 'PARENT03',
      externalPath: source
    });
    const updated = await store.importZoteroDocument({
      identity: 'local:users:0:legacy:ATTACH03',
      legacyIdentity: 'local:users:0:ATTACH03',
      title: '换身份的同一附件',
      author: 'Author',
      zoteroItemKey: 'PARENT03',
      externalPath: source,
      confirmDuplicate: true
    });
    expect(updated.id).toBe(first.id);
    expect(updated.warning).toBeUndefined();
  });

  it('旧记录没有附件标识时如实给出警告，而不是假装确定', async () => {
    const source = path.join(dataDir, 'no-identity.pdf');
    copyFileSync(TEST_PDF, source);
    const first = await store.importZoteroDocument({
      identity: 'local:users:0:legacy:ATTACH04',
      title: '没有旧标识的文献',
      author: 'Author',
      zoteroItemKey: 'PARENT04',
      externalPath: source
    });
    rawRun('UPDATE documents SET external_key = ? WHERE id = ?', '', first.id);
    const secondPdf = await makeSecondPdf();
    const updated = await store.importZoteroDocument({
      identity: 'local:users:0:legacy:ATTACH05',
      title: '没有旧标识的文献',
      author: 'Author',
      zoteroItemKey: 'PARENT04',
      externalPath: secondPdf,
      confirmDuplicate: true
    });
    expect(updated.id).toBe(first.id);
    expect(updated.warning).toContain('无法确认');
  });

  it('同一条目、附件 key 重建但内容相同：允许就地更新附件标识，不永久失败', async () => {
    const source = path.join(dataDir, 'rebuild-attachment.pdf');
    copyFileSync(TEST_PDF, source);
    const first = await store.importZoteroDocument({
      identity: 'local:users:0:legacy:ATTACH06',
      title: '被重建的同一附件',
      author: 'Author',
      zoteroItemKey: 'PARENT06',
      externalPath: source
    });
    const updated = await store.importZoteroDocument({
      identity: 'local:users:0:legacy:ATTACH07',
      title: '被重建的同一附件',
      author: 'Author',
      zoteroItemKey: 'PARENT06',
      externalPath: source,
      confirmDuplicate: true
    });
    // 内容相同 = 页码坐标系不变：放行并更新附件标识，避免每次同步都失败。
    expect(updated.id).toBe(first.id);
    expect(updated.sha256).toBe(first.sha256);
  });

  it('本机模式附件仅路径变化（附件 key 不变）：就地更新，不误判为另一份附件', async () => {
    const source = path.join(dataDir, 'path-change.pdf');
    copyFileSync(TEST_PDF, source);
    const baseName = path.basename(source);
    const first = await store.importZoteroDocument({
      identity: `local:users:0:legacy:ATTACH08:C:/old/${baseName}`,
      title: '路径变化的附件',
      author: 'Author',
      zoteroItemKey: 'PARENT08',
      externalPath: source
    });
    const updated = await store.importZoteroDocument({
      identity: `local:users:0:legacy:ATTACH08:C:/new/${baseName}`,
      title: '路径变化的附件',
      author: 'Author',
      zoteroItemKey: 'PARENT08',
      externalPath: source,
      confirmDuplicate: true
    });
    expect(updated.id).toBe(first.id);
    expect(updated.warning).toBeUndefined();
  });
});
