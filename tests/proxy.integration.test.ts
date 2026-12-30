import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTokenWatchServer, type TokenWatchInstance } from '../src/proxy/server.js';

interface MockUpstream {
  server: http.Server;
  url: string;
  getHits: () => number;
  resetHits: () => void;
  getLastHeaders: () => http.IncomingHttpHeaders;
}

function startMockUpstream(
  handler: (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void,
): Promise<MockUpstream> {
  let hits = 0;
  let lastHeaders: http.IncomingHttpHeaders = {};
  const server = http.createServer((req, res) => {
    hits += 1;
    lastHeaders = { ...req.headers };
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on('end', () => {
      handler(req, res, Buffer.concat(chunks).toString('utf8'));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({
        server,
        url: `http://127.0.0.1:${addr.port}`,
        getHits: () => hits,
        resetHits: () => { hits = 0; },
        getLastHeaders: () => lastHeaders,
      });
    });
  });
}

describe('TokenWatch proxy integration', () => {
  let openaiMock: MockUpstream;
  let anthropicMock: MockUpstream;
  let geminiMock: MockUpstream;
  let tw: TokenWatchInstance;
  let proxyUrl: string;

  beforeAll(async () => {
    openaiMock = await startMockUpstream((_req, res, bodyText) => {
      const body = JSON.parse(bodyText || '{}');
      if (body.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"choices":[{"delta":{"content":"Streamed "}}]}\n\n');
        setTimeout(() => {
          res.write('data: {"choices":[{"delta":{"content":"answer"}}]}\n\n');
          res.write('data: {"usage":{"prompt_tokens":200,"completion_tokens":40,"total_tokens":240}}\n\n');
          res.write('data: [DONE]\n\n');
          res.end();
        }, 15);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'chatcmpl-test',
          choices: [{ message: { role: 'assistant', content: 'Hello from mock OpenAI' } }],
          usage: {
            prompt_tokens: 1000,
            completion_tokens: 200,
            prompt_tokens_details: { cached_tokens: 500 },
            total_tokens: 1200,
          },
        }),
      );
    });

    anthropicMock = await startMockUpstream((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":400,"cache_read_input_tokens":600,"output_tokens":1}}}\n\n');
      res.write('event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Claude ok"}}\n\n');
      res.write('event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":95}}\n\n');
      res.end();
    });

    geminiMock = await startMockUpstream((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Gemini ok' }] } }],
          usageMetadata: {
            promptTokenCount: 500,
            candidatesTokenCount: 100,
            cachedContentTokenCount: 200,
            totalTokenCount: 600,
          },
        }),
      );
    });

    tw = createTokenWatchServer({
      port: 0,
      host: '127.0.0.1',
      persist: false,
      upstreams: {
        openai: openaiMock.url,
        anthropic: anthropicMock.url,
        gemini: geminiMock.url,
      },
      guardrails: {
        mode: 'block',
        dailyBudgetUsd: 100,
        hourlyBudgetUsd: 100,
        sessionBudgetUsd: 100,
        loopDetectionEnabled: true,
        loopThreshold: 3,
        loopWindowSeconds: 60,
      },
    });
    const bound = await tw.listen();
    proxyUrl = bound.url;
  });

  afterAll(async () => {
    await tw.close();
    await Promise.all([
      new Promise<void>((r) => openaiMock.server.close(() => r())),
      new Promise<void>((r) => anthropicMock.server.close(() => r())),
      new Promise<void>((r) => geminiMock.server.close(() => r())),
    ]);
  });

  it('proxies OpenAI JSON, records cost, and NEVER leaks Authorization API key', async () => {
    const secret = 'sk-secret-test-key-123456789';
    const res = await fetch(`${proxyUrl}/openai/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secret}`,
        'X-TokenWatch-Session': 'sess-openai-json',
      },
      body: JSON.stringify({
        model: 'gpt-4.1',
        messages: [{ role: 'user', content: 'Say hello' }],
      }),
    });
    expect(res.status).toBe(200);
    expect(openaiMock.getLastHeaders().authorization).toBe(`Bearer ${secret}`);

    const tracesRes = await fetch(`${proxyUrl}/_tokenwatch/api/traces`);
    const rawTracesText = await tracesRes.text();
    expect(rawTracesText).not.toContain(secret);

    const parsed = JSON.parse(rawTracesText);
    const trace = parsed.items.find((t: { sessionId: string }) => t.sessionId === 'sess-openai-json');
    expect(trace).toBeDefined();
    expect(trace.usage.inputTokens).toBe(1000);
    expect(trace.usage.cachedInputTokens).toBe(500);
    expect(trace.cost.totalUsd).toBeGreaterThan(0);
    expect(trace.cost.cacheSavingsUsd).toBeGreaterThan(0);
  });

  it('streams OpenAI SSE and records TTFT + usage', async () => {
    const res = await fetch(`${proxyUrl}/openai/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TokenWatch-Session': 'sess-openai-sse',
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        stream: true,
        messages: [{ role: 'user', content: 'Stream something' }],
      }),
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('Streamed ');
    expect(text).toContain('answer');

    const tracesRes = await fetch(`${proxyUrl}/_tokenwatch/api/traces?sessionId=sess-openai-sse`);
    const data = await tracesRes.json();
    expect(data.items[0].streaming).toBe(true);
    expect(data.items[0].ttftMs).toBeGreaterThanOrEqual(0);
    expect(data.items[0].usage.outputTokens).toBe(40);
  });

  it('streams Anthropic SSE and redacts x-api-key', async () => {
    const secret = 'sk-ant-secret-999999999';
    const res = await fetch(`${proxyUrl}/anthropic/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': secret,
        'anthropic-version': '2023-06-01',
        'X-TokenWatch-Session': 'sess-anthropic',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        stream: true,
        messages: [{ role: 'user', content: 'Check auth' }],
      }),
    });
    expect(res.status).toBe(200);
    expect(anthropicMock.getLastHeaders()['x-api-key']).toBe(secret);
    await res.text();

    const tracesRes = await fetch(`${proxyUrl}/_tokenwatch/api/traces?sessionId=sess-anthropic`);
    const raw = await tracesRes.text();
    expect(raw).not.toContain(secret);
    const data = JSON.parse(raw);
    expect(data.items[0].usage.inputTokens).toBe(1000);
    expect(data.items[0].usage.cachedInputTokens).toBe(600);
    expect(data.items[0].usage.outputTokens).toBe(95);
  });

  it('proxies Gemini generateContent and parses usageMetadata', async () => {
    const res = await fetch(`${proxyUrl}/gemini/v1beta/models/gemini-2.5-flash:generateContent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TokenWatch-Session': 'sess-gemini',
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: 'Summarize diff' }] }],
      }),
    });
    expect(res.status).toBe(200);
    const tracesRes = await fetch(`${proxyUrl}/_tokenwatch/api/traces?sessionId=sess-gemini`);
    const data = await tracesRes.json();
    expect(data.items[0].provider).toBe('gemini');
    expect(data.items[0].model).toBe('gemini-2.5-flash');
    expect(data.items[0].usage.inputTokens).toBe(500);
  });

  it('blocks runaway loops with HTTP 429 without hitting upstream, and resumes after reset', async () => {
    openaiMock.resetHits();
    const payload = JSON.stringify({
      model: 'gpt-4.1',
      messages: [{ role: 'user', content: 'Exact same failing build retry loop' }],
    });
    const send = () =>
      fetch(`${proxyUrl}/openai/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-TokenWatch-Session': 'sess-loop',
        },
        body: payload,
      });

    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(200);
    const third = await send();
    expect(third.status).toBe(429);
    expect(third.headers.get('x-tokenwatch-blocked')).toBe('true');
    // Upstream must ONLY have been called twice (3rd blocked locally)
    expect(openaiMock.getHits()).toBe(2);

    const resetRes = await fetch(`${proxyUrl}/_tokenwatch/api/guardrails/reset`, { method: 'POST' });
    expect(resetRes.status).toBe(200);

    expect((await send()).status).toBe(200);
    expect(openaiMock.getHits()).toBe(3);
  });

  it('serves /_tokenwatch/api/health and /stats cleanly', async () => {
    const health = await (await fetch(`${proxyUrl}/_tokenwatch/api/health`)).json();
    expect(health.ok).toBe(true);

    const stats = await (await fetch(`${proxyUrl}/_tokenwatch/api/stats`)).json();
    expect(stats.stats.totalRequests).toBeGreaterThanOrEqual(5);
    expect(stats.stats.blockedRequests).toBeGreaterThanOrEqual(1);
  });
});
