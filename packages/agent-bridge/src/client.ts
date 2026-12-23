import { readFileSync } from 'node:fs';
import path from 'node:path';
import { API_PREFIX, RUNTIME_FILE_NAME, TOKEN_HEADER } from '@studianda/shared';

export interface CoreResponse {
  status: number;
  data: unknown;
}

export class CoreHttpClient {
  constructor(private readonly dataDir: string) {}

  private runtime(): { baseUrl: string; token: string } {
    const file = path.join(this.dataDir, RUNTIME_FILE_NAME);
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { port?: unknown; token?: unknown };
    if (typeof parsed.port !== 'number' || typeof parsed.token !== 'string') {
      throw new Error('runtime.json is missing port/token');
    }
    return { baseUrl: 'http://127.0.0.1:' + parsed.port + API_PREFIX, token: parsed.token };
  }

  async request(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    route: string,
    body?: unknown
  ): Promise<CoreResponse> {
    const runtime = this.runtime();
    const response = await fetch(runtime.baseUrl + route, {
      method,
      headers: {
        [TOKEN_HEADER]: runtime.token,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { message: text.slice(0, 2000) }; }
    return { status: response.status, data };
  }
}
