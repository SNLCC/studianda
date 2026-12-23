import { describe, expect, it, vi } from 'vitest';
import type { ResolvedTaskModel } from '../src/model-providers.js';
import { moderationUrl, reviewTextWithBindings, reviewTextWithModeration } from '../src/safety-review.js';

function binding(overrides: Partial<ResolvedTaskModel> = {}): ResolvedTaskModel {
  return {
    task: 'chat',
    providerId: 'p1',
    providerName: '测试服务商',
    modelId: 'm1',
    modelName: '测试模型',
    baseUrl: 'https://api.example.com/v1',
    apiType: 'openai',
    authType: 'api_key',
    headers: {},
    apiKey: 'sk-test',
    capabilities: [],
    ...overrides
  } as ResolvedTaskModel;
}

describe('moderationUrl', () => {
  it('由 /v1、/chat/completions 与完整 /moderations 推出审核端点', () => {
    expect(moderationUrl('https://api.example.com/v1')).toBe('https://api.example.com/v1/moderations');
    expect(moderationUrl('https://api.example.com/v1/chat/completions')).toBe('https://api.example.com/v1/moderations');
    expect(moderationUrl('https://api.example.com/moderations')).toBe('https://api.example.com/moderations');
  });
});

describe('模型服务商 moderation 二次判定', () => {
  it('未判定违规时返回 safe，并带上鉴权头', async () => {
    const originalFetch = globalThis.fetch;
    const requests: Array<{ url: string; body: string; headers: Record<string, string> }> = [];
    vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
      requests.push({
        url: String(url),
        body: String(init?.body ?? ''),
        headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>))
      });
      return new Response(JSON.stringify({ results: [{ flagged: false, categories: {} }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });
    try {
      const result = await reviewTextWithModeration(binding(), '这是一段学术讨论。');
      expect(result.verdict).toBe('safe');
      expect(requests[0]?.url).toBe('https://api.example.com/v1/moderations');
      expect(requests[0]?.headers.authorization).toBe('Bearer sk-test');
      expect(requests[0]?.body).toContain('学术讨论');
    } finally {
      vi.stubGlobal('fetch', originalFetch);
    }
  });

  it('flagged=true 时返回 unsafe 与命中类别', async () => {
    const originalFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async () =>
      new Response(
        JSON.stringify({ results: [{ flagged: true, categories: { violence: true, sexual: false } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    try {
      const result = await reviewTextWithModeration(binding(), '文本');
      expect(result.verdict).toBe('unsafe');
      expect(result.categories).toEqual(['violence']);
      expect(result.reason).not.toContain('文本');
    } finally {
      vi.stubGlobal('fetch', originalFetch);
    }
  });

  it('绑定安全审核模型时两路同时生效：moderation 放行但审核模型判违规仍拦截', async () => {
    const originalFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string | URL | Request) => {
      if (String(url).includes('/moderations')) {
        return new Response(JSON.stringify({ results: [{ flagged: false, categories: {} }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Safety: Unsafe' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });
    try {
      const result = await reviewTextWithBindings(
        {
          moderationBinding: binding({ baseUrl: 'https://api.example.com/v1' }),
          auditBinding: binding({ baseUrl: 'https://safety.example.com/v1' })
        },
        '文本'
      );
      expect(result.verdict).toBe('unsafe');
    } finally {
      vi.stubGlobal('fetch', originalFetch);
    }
  });

  it('两路都安全才放行；moderation 判违规时安全模型放行也不放行', async () => {
    const originalFetch = globalThis.fetch;
    let moderationFlagged = false;
    vi.stubGlobal('fetch', async (url: string | URL | Request) => {
      if (String(url).includes('/moderations')) {
        return new Response(
          JSON.stringify({ results: [{ flagged: moderationFlagged, categories: {} }] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Safety: Safe' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });
    try {
      const bindings = {
        moderationBinding: binding({ baseUrl: 'https://api.example.com/v1' }),
        auditBinding: binding({ baseUrl: 'https://safety.example.com/v1' })
      };
      expect((await reviewTextWithBindings(bindings, '文本')).verdict).toBe('safe');
      moderationFlagged = true;
      expect((await reviewTextWithBindings(bindings, '文本')).verdict).toBe('unsafe');
    } finally {
      vi.stubGlobal('fetch', originalFetch);
    }
  });

  it('服务商没有 moderation 接口时返回 unavailable（不抛错）', async () => {
    const originalFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async () => new Response('not found', { status: 404 }));
    try {
      const result = await reviewTextWithModeration(binding(), '文本');
      expect(result.verdict).toBe('unavailable');
    } finally {
      vi.stubGlobal('fetch', originalFetch);
    }
  });

  it('400 时带 OpenAI 默认审核模型重试一次', async () => {
    const originalFetch = globalThis.fetch;
    const bodies: string[] = [];
    let call = 0;
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init?: RequestInit) => {
      call += 1;
      bodies.push(String(init?.body ?? ''));
      if (call === 1) return new Response('bad request', { status: 400 });
      return new Response(JSON.stringify({ results: [{ flagged: false }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });
    try {
      const result = await reviewTextWithModeration(binding(), '文本');
      expect(result.verdict).toBe('safe');
      expect(bodies).toHaveLength(2);
      expect(bodies[1]).toContain('omni-moderation-latest');
    } finally {
      vi.stubGlobal('fetch', originalFetch);
    }
  });

  it('专用安全模型的 Safety: Safe/Unsafe 输出也能解析', async () => {
    const originalFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string | URL | Request) => {
      if (String(url).endsWith('/moderations')) return new Response('not found', { status: 404 });
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Safety: Unsafe' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });
    try {
      const result = await reviewTextWithModeration(binding(), '文本');
      expect(result.verdict).toBe('unsafe');
    } finally {
      vi.stubGlobal('fetch', originalFetch);
    }
  });

  it('没有 moderation 端点时回退到对话模型分类复核', async () => {
    const originalFetch = globalThis.fetch;
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string | URL | Request) => {
      const target = String(url);
      urls.push(target);
      if (target.endsWith('/moderations')) return new Response('not found', { status: 404 });
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"verdict":"safe"}' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });
    try {
      const result = await reviewTextWithModeration(binding(), '文本');
      expect(result.verdict).toBe('safe');
      expect(urls[0]).toContain('/moderations');
      expect(urls[1]).toContain('/chat/completions');
    } finally {
      vi.stubGlobal('fetch', originalFetch);
    }
  });

  it('Anthropic 或本地模型走对话复核；未绑定模型时直接 unavailable', async () => {
    const originalFetch = globalThis.fetch;
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string | URL | Request) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ content: [{ type: 'text', text: '{"verdict":"unsafe","category":"violence"}' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });
    try {
      const result = await reviewTextWithModeration(
        binding({ apiType: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' }),
        '文本'
      );
      expect(result.verdict).toBe('unsafe');
      expect(urls[0]).toContain('/messages');
      const noBinding = await reviewTextWithModeration(null, '文本');
      expect(noBinding.verdict).toBe('unavailable');
    } finally {
      vi.stubGlobal('fetch', originalFetch);
    }
  });
});
