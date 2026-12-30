import type { IncomingMessage, ServerResponse } from 'node:http';
import type { CircuitBreaker } from '../core/circuit-breaker.js';
import type { DemoSimulator } from '../core/demo-simulator.js';
import { MODEL_PRICING } from '../core/pricing.js';
import type { TraceStore } from '../core/store.js';
import type { GuardrailConfig, Provider, TraceStatus } from '../core/types.js';

export const TOKENWATCH_VERSION = '0.1.0';

export interface ApiContext {
  store: TraceStore;
  breaker: CircuitBreaker;
  simulator: DemoSimulator;
  startedAtMs: number;
  getBindUrl: () => string;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 1024 * 1024) throw new Error('JSON body too large');
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  return JSON.parse(text);
}

function sanitizeNullablePositive(val: unknown, fallback: number | null): number | null {
  if (val === null || val === '') return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val > 0 ? val : null;
  }
  if (typeof val === 'string') {
    const n = Number(val);
    if (Number.isFinite(n)) return n > 0 ? n : null;
  }
  return fallback;
}

function validateGuardrailUpdate(
  raw: Record<string, unknown>,
  current: GuardrailConfig,
): Partial<GuardrailConfig> {
  const patch: Partial<GuardrailConfig> = {};
  if (raw.mode === 'block' || raw.mode === 'warn') {
    patch.mode = raw.mode;
  }
  if ('dailyBudgetUsd' in raw) {
    patch.dailyBudgetUsd = sanitizeNullablePositive(raw.dailyBudgetUsd, current.dailyBudgetUsd);
  }
  if ('hourlyBudgetUsd' in raw) {
    patch.hourlyBudgetUsd = sanitizeNullablePositive(raw.hourlyBudgetUsd, current.hourlyBudgetUsd);
  }
  if ('sessionBudgetUsd' in raw) {
    patch.sessionBudgetUsd = sanitizeNullablePositive(raw.sessionBudgetUsd, current.sessionBudgetUsd);
  }
  if ('maxSingleRequestTokens' in raw) {
    patch.maxSingleRequestTokens = sanitizeNullablePositive(
      raw.maxSingleRequestTokens,
      current.maxSingleRequestTokens,
    );
  }
  if (typeof raw.loopDetectionEnabled === 'boolean') {
    patch.loopDetectionEnabled = raw.loopDetectionEnabled;
  }
  if (typeof raw.loopThreshold === 'number' && Number.isFinite(raw.loopThreshold)) {
    patch.loopThreshold = Math.max(2, Math.min(50, Math.round(raw.loopThreshold)));
  }
  if (typeof raw.loopWindowSeconds === 'number' && Number.isFinite(raw.loopWindowSeconds)) {
    patch.loopWindowSeconds = Math.max(10, Math.min(3600, Math.round(raw.loopWindowSeconds)));
  }
  if (typeof raw.contextBloatTokens === 'number' && Number.isFinite(raw.contextBloatTokens)) {
    patch.contextBloatTokens = Math.max(1000, Math.min(2_000_000, Math.round(raw.contextBloatTokens)));
  }
  return patch;
}

export async function handleApiRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  ctx: ApiContext,
): Promise<boolean> {
  const method = (req.method ?? 'GET').toUpperCase();
  const pathname = url.pathname;

  if (!pathname.startsWith('/_tokenwatch/api')) {
    return false;
  }

  // CORS for local Vite dev server
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return true;
  }

  if (pathname === '/_tokenwatch/api/health' && method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      version: TOKENWATCH_VERSION,
      uptimeSec: Math.floor((Date.now() - ctx.startedAtMs) / 1000),
      demoRunning: ctx.simulator.isRunning(),
      bindUrl: ctx.getBindUrl(),
    });
    return true;
  }

  if (pathname === '/_tokenwatch/api/stats' && method === 'GET') {
    sendJson(res, 200, {
      stats: ctx.store.getStats(),
      breaker: ctx.breaker.getState(),
      guardrails: ctx.breaker.getConfig(),
      demoRunning: ctx.simulator.isRunning(),
      bindUrl: ctx.getBindUrl(),
      version: TOKENWATCH_VERSION,
    });
    return true;
  }

  if (pathname === '/_tokenwatch/api/pricing' && method === 'GET') {
    sendJson(res, 200, { pricing: MODEL_PRICING });
    return true;
  }

  if (pathname === '/_tokenwatch/api/traces' && method === 'GET') {
    const providerParam = url.searchParams.get('provider') ?? 'all';
    const statusParam = url.searchParams.get('status') ?? 'all';
    const search = url.searchParams.get('search') ?? undefined;
    const sessionId = url.searchParams.get('sessionId') ?? undefined;
    const alertsOnly = url.searchParams.get('alertsOnly') === 'true';
    const limit = Number(url.searchParams.get('limit') ?? '200');
    const offset = Number(url.searchParams.get('offset') ?? '0');

    const result = ctx.store.getTraces({
      provider: providerParam as Provider | 'all',
      status: statusParam as TraceStatus | 'all',
      search,
      sessionId,
      alertsOnly,
      limit: Number.isFinite(limit) ? limit : 200,
      offset: Number.isFinite(offset) ? offset : 0,
    });
    sendJson(res, 200, result);
    return true;
  }

  if (pathname === '/_tokenwatch/api/traces' && method === 'DELETE') {
    ctx.store.clear();
    ctx.breaker.clearSessionTracking();
    sendJson(res, 200, { ok: true });
    return true;
  }

  const traceMatch = pathname.match(/^\/_tokenwatch\/api\/traces\/([^/]+)$/);
  if (traceMatch && method === 'GET') {
    const trace = ctx.store.getTraceById(decodeURIComponent(traceMatch[1]));
    if (!trace) {
      sendJson(res, 404, { error: 'Trace not found' });
      return true;
    }
    sendJson(res, 200, trace);
    return true;
  }

  if (pathname === '/_tokenwatch/api/guardrails' && method === 'GET') {
    sendJson(res, 200, {
      config: ctx.breaker.getConfig(),
      breaker: ctx.breaker.getState(),
    });
    return true;
  }

  if (pathname === '/_tokenwatch/api/guardrails' && method === 'PUT') {
    let raw: unknown;
    try {
      raw = await readJsonBody(req);
    } catch {
      sendJson(res, 400, { error: 'Invalid JSON body' });
      return true;
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      sendJson(res, 400, { error: 'Expected JSON object' });
      return true;
    }
    const patch = validateGuardrailUpdate(raw as Record<string, unknown>, ctx.breaker.getConfig());
    const updated = ctx.breaker.updateConfig(patch);
    ctx.store.saveConfig(updated);
    sendJson(res, 200, {
      config: updated,
      breaker: ctx.breaker.getState(),
    });
    return true;
  }

  if (pathname === '/_tokenwatch/api/guardrails/reset' && method === 'POST') {
    const state = ctx.breaker.reset();
    ctx.store.emit('breaker', state);
    sendJson(res, 200, { ok: true, breaker: state });
    return true;
  }

  if (pathname === '/_tokenwatch/api/demo/start' && method === 'POST') {
    ctx.simulator.start();
    ctx.store.emit('demo', { running: true });
    sendJson(res, 200, { ok: true, demoRunning: true });
    return true;
  }

  if (pathname === '/_tokenwatch/api/demo/stop' && method === 'POST') {
    ctx.simulator.stop();
    ctx.store.emit('demo', { running: false });
    sendJson(res, 200, { ok: true, demoRunning: false });
    return true;
  }

  if (pathname === '/_tokenwatch/api/events' && method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const writeEvent = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    writeEvent('snapshot', {
      stats: ctx.store.getStats(),
      breaker: ctx.breaker.getState(),
      guardrails: ctx.breaker.getConfig(),
      demoRunning: ctx.simulator.isRunning(),
      bindUrl: ctx.getBindUrl(),
    });

    const onTrace = (trace: unknown) => {
      writeEvent('trace', trace);
      writeEvent('stats', ctx.store.getStats());
    };
    const onBreaker = (state: unknown) => writeEvent('breaker', state);
    const onConfig = (cfg: unknown) => writeEvent('config', cfg);
    const onClear = () => {
      writeEvent('clear', {});
      writeEvent('stats', ctx.store.getStats());
    };
    const onDemo = (info: unknown) => writeEvent('demo', info);

    ctx.store.on('trace', onTrace);
    ctx.store.on('breaker', onBreaker);
    ctx.store.on('config', onConfig);
    ctx.store.on('clear', onClear);
    ctx.store.on('demo', onDemo);

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n');
    }, 25_000);
    heartbeat.unref?.();

    req.on('close', () => {
      clearInterval(heartbeat);
      ctx.store.off('trace', onTrace);
      ctx.store.off('breaker', onBreaker);
      ctx.store.off('config', onConfig);
      ctx.store.off('clear', onClear);
      ctx.store.off('demo', onDemo);
    });
    return true;
  }

  sendJson(res, 404, { error: 'Unknown API endpoint' });
  return true;
}
