import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { CircuitBreaker } from '../core/circuit-breaker.js';
import { calculateCost } from '../core/pricing.js';
import {
  detectProvider,
  extractModelFromRequest,
  formatBlockedErrorBody,
  isStreamingRequest,
  parseNonStreamingResponse,
  sanitizeForPreview,
  SseStreamParser,
} from '../core/provider-parser.js';
import type { TraceStore } from '../core/store.js';
import { analyzePromptBreakdown, computeRequestFingerprint } from '../core/tokenizer.js';
import type { AlertTag, ModelPricingEntry, Provider, TraceRecord } from '../core/types.js';

const DEFAULT_UPSTREAMS: Record<Exclude<Provider, 'unknown'>, string> = {
  openai: 'https://api.openai.com',
  anthropic: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com',
};

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
]);

const MAX_REQUEST_BODY_BYTES = 20 * 1024 * 1024; // 20 MB

export interface ProxyContext {
  store: TraceStore;
  breaker: CircuitBreaker;
  upstreams?: Partial<Record<Provider, string>>;
  customPricing?: Record<string, ModelPricingEntry>;
  requestTimeoutMs?: number;
}

function getHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_REQUEST_BODY_BYTES) {
      throw new Error(`Request body exceeded ${MAX_REQUEST_BODY_BYTES} bytes limit.`);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

function sanitizeQueryForTrace(search: string): string {
  if (!search) return '';
  try {
    const params = new URLSearchParams(search);
    if (params.has('key')) params.set('key', '[REDACTED]');
    if (params.has('api_key')) params.set('api_key', '[REDACTED]');
    const str = params.toString();
    return str ? `?${str}` : '';
  } catch {
    return '';
  }
}

function resolveUpstreamBase(
  provider: Provider,
  reqHeaders: Record<string, string | string[] | undefined>,
  configured?: Partial<Record<Provider, string>>,
): string | null {
  const override = getHeader(reqHeaders, 'x-tokenwatch-upstream');
  if (override) {
    try {
      const parsed = new URL(override);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return override.replace(/\/+$/, '');
      }
    } catch {
      // Ignore malformed override header
    }
  }
  if (configured?.[provider]) {
    return configured[provider]!.replace(/\/+$/, '');
  }
  if (provider !== 'unknown') {
    return DEFAULT_UPSTREAMS[provider];
  }
  return null;
}

function buildForwardHeaders(
  reqHeaders: Record<string, string | string[] | undefined>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(reqHeaders)) {
    if (value === undefined) continue;
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower)) continue;
    if (lower.startsWith('x-tokenwatch-')) continue;
    // Avoid asking upstream for compressed content if we want clean SSE piping
    if (lower === 'accept-encoding') continue;
    out[key] = Array.isArray(value) ? value.join(', ') : value;
  }
  return out;
}

function copyResponseHeaders(upstreamHeaders: Headers, res: ServerResponse): void {
  upstreamHeaders.forEach((value, key) => {
    const lower = key.toLowerCase();
    // Node fetch auto-decompresses gzip/br; forwarding content-encoding or content-length breaks clients
    if (
      HOP_BY_HOP_HEADERS.has(lower) ||
      lower === 'content-encoding' ||
      lower === 'content-length'
    ) {
      return;
    }
    res.setHeader(key, value);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders?: Record<string, string>): void {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(payload));
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
  }
  res.end(payload);
}

export async function handleProxyRequest(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  ctx: ProxyContext,
): Promise<void> {
  const startMs = Date.now();
  const traceId = `tw_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const method = (req.method ?? 'POST').toUpperCase();

  const { provider, upstreamPath } = detectProvider(url.pathname, req.headers);
  const upstreamBase = resolveUpstreamBase(provider, req.headers, ctx.upstreams);

  if (!upstreamBase) {
    sendJson(res, 400, {
      error: {
        message: `[TokenWatch] Unable to determine upstream provider for path "${url.pathname}". Use /openai/..., /anthropic/..., or /gemini/... prefix.`,
        type: 'tokenwatch_routing_error',
      },
    });
    return;
  }

  let bodyBuf: Buffer;
  try {
    bodyBuf = method === 'GET' || method === 'HEAD' ? Buffer.alloc(0) : await readBody(req);
  } catch (err) {
    sendJson(res, 413, {
      error: { message: `[TokenWatch] ${err instanceof Error ? err.message : String(err)}` },
    });
    return;
  }

  let bodyJson: Record<string, unknown> | null = null;
  if (bodyBuf.length > 0) {
    try {
      const parsed = JSON.parse(bodyBuf.toString('utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        bodyJson = parsed as Record<string, unknown>;
      }
    } catch {
      bodyJson = null;
    }
  }

  const sessionId = (getHeader(req.headers, 'x-tokenwatch-session') ?? 'default').slice(0, 80);
  const project = (getHeader(req.headers, 'x-tokenwatch-project') ?? 'local').slice(0, 80);
  const model = extractModelFromRequest(provider, upstreamPath, bodyJson);
  const streaming = isStreamingRequest(provider, upstreamPath, bodyJson);
  const promptBreakdown = analyzePromptBreakdown(provider, bodyJson);
  const fingerprint = computeRequestFingerprint(provider, model, bodyJson);
  const sanitizedEndpoint = `${upstreamPath}${sanitizeQueryForTrace(url.search)}`;
  const safeRequestPreview = sanitizeForPreview(bodyJson);

  // Only apply cost/loop guardrails to generation requests (skip GET /v1/models etc.)
  const shouldEvaluateGuardrails = method === 'POST' && bodyJson !== null;

  let preFlightAlerts: AlertTag[] = [];
  if (shouldEvaluateGuardrails) {
    const totals = ctx.store.getSpendTotals(sessionId, startMs);
    const decision = ctx.breaker.evaluatePreFlight({
      provider,
      model,
      sessionId,
      fingerprint,
      estimatedInputTokens: promptBreakdown.totalEstimatedTokens,
      currentDaySpend: totals.daySpendUsd,
      currentHourSpend: totals.hourSpendUsd,
      currentSessionSpend: totals.sessionSpendUsd,
      now: startMs,
    });
    preFlightAlerts = decision.alerts;

    if (!decision.allowed) {
      const blockedRecord: TraceRecord = {
        id: traceId,
        timestamp: new Date(startMs).toISOString(),
        provider,
        model,
        endpoint: sanitizedEndpoint,
        method,
        sessionId,
        project,
        streaming,
        status: 'blocked',
        httpStatus: 429,
        latencyMs: Date.now() - startMs,
        ttftMs: null,
        usage: {
          inputTokens: promptBreakdown.totalEstimatedTokens,
          outputTokens: 0,
          cachedInputTokens: 0,
          reasoningTokens: 0,
          totalTokens: promptBreakdown.totalEstimatedTokens,
          estimated: true,
        },
        cost: {
          inputUsd: 0,
          outputUsd: 0,
          cachedInputUsd: 0,
          cacheSavingsUsd: 0,
          totalUsd: 0,
          modelMatched: model,
        },
        promptBreakdown,
        fingerprint,
        toolCalls: [],
        alerts: decision.alerts,
        blockReason: decision.reason,
        savedUsd: decision.estimatedSavedUsd ?? 0,
        requestPreview: safeRequestPreview,
      };
      ctx.store.addTrace(blockedRecord);
      ctx.store.emit('breaker', ctx.breaker.getState());

      const errBody = formatBlockedErrorBody(
        provider,
        decision.reason ?? 'Blocked by TokenWatch guardrail.',
        decision.rule ?? 'guardrail_blocked',
      );
      sendJson(res, 429, errBody, {
        'X-TokenWatch-Trace-Id': traceId,
        'X-TokenWatch-Blocked': 'true',
      });
      return;
    }
  }

  const targetUrl = `${upstreamBase}${upstreamPath}${url.search}`;
  const forwardHeaders = buildForwardHeaders(req.headers);

  const abortController = new AbortController();
  const timeoutMs = ctx.requestTimeoutMs ?? 180_000;
  const timeoutTimer = setTimeout(() => abortController.abort(), timeoutMs);
  timeoutTimer.unref?.();

  const onClientClose = () => {
    if (!res.writableEnded) abortController.abort();
  };
  req.on('close', onClientClose);

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(targetUrl, {
      method,
      headers: forwardHeaders,
      body: bodyBuf.length > 0 ? new Uint8Array(bodyBuf) : undefined,
      signal: abortController.signal,
    });
  } catch (err) {
    clearTimeout(timeoutTimer);
    req.off('close', onClientClose);
    const errorMsg = err instanceof Error ? err.message : String(err);
    const record: TraceRecord = {
      id: traceId,
      timestamp: new Date(startMs).toISOString(),
      provider,
      model,
      endpoint: sanitizedEndpoint,
      method,
      sessionId,
      project,
      streaming,
      status: 'error',
      httpStatus: 502,
      latencyMs: Date.now() - startMs,
      ttftMs: null,
      usage: {
        inputTokens: promptBreakdown.totalEstimatedTokens,
        outputTokens: 0,
        cachedInputTokens: 0,
        reasoningTokens: 0,
        totalTokens: promptBreakdown.totalEstimatedTokens,
        estimated: true,
      },
      cost: calculateCost(
        model,
        { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 },
        ctx.customPricing,
      ),
      promptBreakdown,
      fingerprint,
      toolCalls: [],
      alerts: preFlightAlerts,
      errorMessage: errorMsg,
      requestPreview: safeRequestPreview,
    };
    ctx.store.addTrace(record);
    sendJson(res, 502, {
      error: { message: `[TokenWatch] Upstream request failed: ${errorMsg}`, type: 'proxy_error' },
    }, { 'X-TokenWatch-Trace-Id': traceId });
    return;
  }

  const contentType = upstreamRes.headers.get('content-type') ?? '';
  const isSseResponse = contentType.toLowerCase().includes('text/event-stream');

  copyResponseHeaders(upstreamRes.headers, res);
  res.setHeader('X-TokenWatch-Trace-Id', traceId);
  if (preFlightAlerts.length > 0) {
    res.setHeader('X-TokenWatch-Warning', preFlightAlerts[0].code);
  }
  res.statusCode = upstreamRes.status;

  // Streaming SSE path
  if (isSseResponse && upstreamRes.body) {
    const parser = new SseStreamParser(provider);
    const decoder = new TextDecoder();
    const reader = upstreamRes.body.getReader();
    let ttftMs: number | null = null;
    let streamError: string | undefined;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          if (ttftMs === null) {
            ttftMs = Date.now() - startMs;
          }
          res.write(value);
          parser.feed(decoder.decode(value, { stream: true }));
        }
      }
      // Flush trailing decoder bytes
      parser.feed(decoder.decode());
    } catch (err) {
      streamError = err instanceof Error ? err.message : String(err);
    } finally {
      clearTimeout(timeoutTimer);
      req.off('close', onClientClose);
      if (!res.writableEnded) res.end();
    }

    const parsed = parser.finalize(promptBreakdown.totalEstimatedTokens);
    const cost = calculateCost(model, parsed.usage, ctx.customPricing);
    const bloatAlerts =
      upstreamRes.ok && shouldEvaluateGuardrails
        ? ctx.breaker.evaluateContextBloat(sessionId, parsed.usage.inputTokens)
        : [];

    const record: TraceRecord = {
      id: traceId,
      timestamp: new Date(startMs).toISOString(),
      provider,
      model,
      endpoint: sanitizedEndpoint,
      method,
      sessionId,
      project,
      streaming: true,
      status: upstreamRes.ok && !streamError ? 'ok' : 'error',
      httpStatus: upstreamRes.status,
      latencyMs: Date.now() - startMs,
      ttftMs,
      usage: parsed.usage,
      cost,
      promptBreakdown,
      fingerprint,
      toolCalls: parsed.toolCalls,
      alerts: [...preFlightAlerts, ...bloatAlerts],
      requestPreview: safeRequestPreview,
      responsePreview: parsed.responsePreview,
      errorMessage: streamError,
    };
    ctx.store.addTrace(record);
    return;
  }

  // Non-streaming path
  let rawBytes: Uint8Array;
  try {
    const ab = await upstreamRes.arrayBuffer();
    rawBytes = new Uint8Array(ab);
  } catch (err) {
    clearTimeout(timeoutTimer);
    req.off('close', onClientClose);
    const msg = err instanceof Error ? err.message : String(err);
    if (!res.writableEnded) res.end();
    ctx.store.addTrace({
      id: traceId,
      timestamp: new Date(startMs).toISOString(),
      provider,
      model,
      endpoint: sanitizedEndpoint,
      method,
      sessionId,
      project,
      streaming,
      status: 'error',
      httpStatus: 502,
      latencyMs: Date.now() - startMs,
      ttftMs: null,
      usage: {
        inputTokens: promptBreakdown.totalEstimatedTokens,
        outputTokens: 0,
        cachedInputTokens: 0,
        reasoningTokens: 0,
        totalTokens: promptBreakdown.totalEstimatedTokens,
        estimated: true,
      },
      cost: calculateCost(model, { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 }, ctx.customPricing),
      promptBreakdown,
      fingerprint,
      toolCalls: [],
      alerts: preFlightAlerts,
      errorMessage: msg,
      requestPreview: safeRequestPreview,
    });
    return;
  } finally {
    clearTimeout(timeoutTimer);
    req.off('close', onClientClose);
  }

  res.setHeader('Content-Length', rawBytes.byteLength);
  res.end(Buffer.from(rawBytes));

  if (!shouldEvaluateGuardrails) {
    return;
  }

  const rawText = Buffer.from(rawBytes).toString('utf8');
  let respJson: unknown = null;
  if (contentType.includes('json') || rawText.trim().startsWith('{')) {
    try {
      respJson = JSON.parse(rawText);
    } catch {
      respJson = null;
    }
  }

  const parsed = parseNonStreamingResponse(provider, respJson, promptBreakdown.totalEstimatedTokens);
  const cost = upstreamRes.ok
    ? calculateCost(model, parsed.usage, ctx.customPricing)
    : calculateCost(model, { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 }, ctx.customPricing);

  const bloatAlerts = upstreamRes.ok
    ? ctx.breaker.evaluateContextBloat(sessionId, parsed.usage.inputTokens)
    : [];

  const record: TraceRecord = {
    id: traceId,
    timestamp: new Date(startMs).toISOString(),
    provider,
    model,
    endpoint: sanitizedEndpoint,
    method,
    sessionId,
    project,
    streaming: false,
    status: upstreamRes.ok ? 'ok' : 'error',
    httpStatus: upstreamRes.status,
    latencyMs: Date.now() - startMs,
    ttftMs: null,
    usage: upstreamRes.ok
      ? parsed.usage
      : {
          inputTokens: promptBreakdown.totalEstimatedTokens,
          outputTokens: 0,
          cachedInputTokens: 0,
          reasoningTokens: 0,
          totalTokens: promptBreakdown.totalEstimatedTokens,
          estimated: true,
        },
    cost,
    promptBreakdown,
    fingerprint,
    toolCalls: parsed.toolCalls,
    alerts: [...preFlightAlerts, ...bloatAlerts],
    requestPreview: safeRequestPreview,
    responsePreview: upstreamRes.ok ? parsed.responsePreview : rawText.slice(0, 4096),
    errorMessage: upstreamRes.ok ? undefined : `Upstream returned HTTP ${upstreamRes.status}`,
  };
  ctx.store.addTrace(record);
}
