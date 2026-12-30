import { estimateTokens } from './tokenizer.js';
import type { Provider, TokenUsage } from './types.js';

export interface ProviderDetectionResult {
  provider: Provider;
  upstreamPath: string;
  explicitPrefix: boolean;
}

function getHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, val] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) {
      return Array.isArray(val) ? val[0] : val;
    }
  }
  return undefined;
}

export function detectProvider(
  pathname: string,
  headers: Record<string, string | string[] | undefined>,
): ProviderDetectionResult {
  // Explicit provider prefix routes
  if (pathname === '/openai' || pathname.startsWith('/openai/')) {
    return {
      provider: 'openai',
      upstreamPath: pathname.slice('/openai'.length) || '/',
      explicitPrefix: true,
    };
  }
  if (pathname === '/anthropic' || pathname.startsWith('/anthropic/')) {
    return {
      provider: 'anthropic',
      upstreamPath: pathname.slice('/anthropic'.length) || '/',
      explicitPrefix: true,
    };
  }
  if (pathname === '/gemini' || pathname.startsWith('/gemini/')) {
    return {
      provider: 'gemini',
      upstreamPath: pathname.slice('/gemini'.length) || '/',
      explicitPrefix: true,
    };
  }

  // Native API paths
  if (pathname.startsWith('/v1/messages')) {
    return { provider: 'anthropic', upstreamPath: pathname, explicitPrefix: false };
  }
  if (
    pathname.startsWith('/v1beta/models') ||
    /^\/v1\/models\/[^/]+:(?:generateContent|streamGenerateContent|countTokens)/.test(pathname)
  ) {
    return { provider: 'gemini', upstreamPath: pathname, explicitPrefix: false };
  }
  if (
    pathname.startsWith('/v1/chat/completions') ||
    pathname.startsWith('/v1/responses') ||
    pathname.startsWith('/v1/embeddings') ||
    pathname.startsWith('/v1/completions') ||
    pathname.startsWith('/v1/models')
  ) {
    return { provider: 'openai', upstreamPath: pathname, explicitPrefix: false };
  }

  // Header fallback
  if (getHeader(headers, 'anthropic-version') && getHeader(headers, 'x-api-key')) {
    return { provider: 'anthropic', upstreamPath: pathname, explicitPrefix: false };
  }
  if (getHeader(headers, 'x-goog-api-key')) {
    return { provider: 'gemini', upstreamPath: pathname, explicitPrefix: false };
  }
  if (getHeader(headers, 'authorization')) {
    return { provider: 'openai', upstreamPath: pathname, explicitPrefix: false };
  }

  return { provider: 'unknown', upstreamPath: pathname, explicitPrefix: false };
}

export function extractModelFromRequest(
  provider: Provider,
  pathname: string,
  body: Record<string, unknown> | null | undefined,
): string {
  if (body && typeof body.model === 'string' && body.model.trim()) {
    return body.model.trim();
  }
  if (provider === 'gemini') {
    const match = pathname.match(/\/models\/([^/:?#]+)/);
    if (match?.[1]) return decodeURIComponent(match[1]);
  }
  return 'unknown-model';
}

export function isStreamingRequest(
  provider: Provider,
  pathname: string,
  body: Record<string, unknown> | null | undefined,
): boolean {
  if (body && body.stream === true) return true;
  if (provider === 'gemini' && pathname.includes('streamGenerateContent')) return true;
  return false;
}

export interface ParsedResponse {
  usage: TokenUsage;
  toolCalls: string[];
  responsePreview: string;
}

function emptyUsage(fallbackPromptTokens: number, outputText: string): TokenUsage {
  const outputTokens = estimateTokens(outputText);
  return {
    inputTokens: fallbackPromptTokens,
    outputTokens,
    cachedInputTokens: 0,
    reasoningTokens: 0,
    totalTokens: fallbackPromptTokens + outputTokens,
    estimated: true,
  };
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function asNum(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0;
}

export function parseNonStreamingResponse(
  provider: Provider,
  responseJson: unknown,
  fallbackPromptTokens: number,
): ParsedResponse {
  const root = asRecord(responseJson);
  const toolCalls: string[] = [];
  let preview = '';

  if (!root) {
    return {
      usage: emptyUsage(fallbackPromptTokens, ''),
      toolCalls,
      responsePreview: '',
    };
  }

  if (provider === 'anthropic') {
    const content = Array.isArray(root.content) ? root.content : [];
    const textParts: string[] = [];
    for (const block of content) {
      const rec = asRecord(block);
      if (!rec) continue;
      if (rec.type === 'text' && typeof rec.text === 'string') {
        textParts.push(rec.text);
      } else if (rec.type === 'tool_use' && typeof rec.name === 'string') {
        toolCalls.push(rec.name);
      }
    }
    preview = textParts.join('\n').slice(0, 8192);

    const usageRec = asRecord(root.usage);
    if (usageRec) {
      const uncachedInput = asNum(usageRec.input_tokens);
      const cacheRead = asNum(usageRec.cache_read_input_tokens);
      const cacheCreation = asNum(usageRec.cache_creation_input_tokens);
      const inputTokens = uncachedInput + cacheRead + cacheCreation;
      const outputTokens = asNum(usageRec.output_tokens);
      return {
        usage: {
          inputTokens,
          outputTokens,
          cachedInputTokens: cacheRead,
          reasoningTokens: 0,
          totalTokens: inputTokens + outputTokens,
          estimated: false,
        },
        toolCalls,
        responsePreview: preview,
      };
    }
    return { usage: emptyUsage(fallbackPromptTokens, preview), toolCalls, responsePreview: preview };
  }

  if (provider === 'gemini') {
    const candidates = Array.isArray(root.candidates) ? root.candidates : [];
    const firstCand = asRecord(candidates[0]);
    const content = firstCand ? asRecord(firstCand.content) : null;
    const parts = content && Array.isArray(content.parts) ? content.parts : [];
    const textParts: string[] = [];
    for (const part of parts) {
      const rec = asRecord(part);
      if (!rec) continue;
      if (typeof rec.text === 'string') textParts.push(rec.text);
      const fnCall = asRecord(rec.functionCall);
      if (fnCall && typeof fnCall.name === 'string') toolCalls.push(fnCall.name);
    }
    preview = textParts.join('\n').slice(0, 8192);

    const meta = asRecord(root.usageMetadata);
    if (meta) {
      const inputTokens = asNum(meta.promptTokenCount);
      const outputTokens = asNum(meta.candidatesTokenCount);
      const cachedInputTokens = asNum(meta.cachedContentTokenCount);
      const reasoningTokens = asNum(meta.thoughtsTokenCount);
      const totalTokens = asNum(meta.totalTokenCount) || inputTokens + outputTokens + reasoningTokens;
      return {
        usage: {
          inputTokens,
          outputTokens: outputTokens + reasoningTokens,
          cachedInputTokens,
          reasoningTokens,
          totalTokens,
          estimated: false,
        },
        toolCalls,
        responsePreview: preview,
      };
    }
    return { usage: emptyUsage(fallbackPromptTokens, preview), toolCalls, responsePreview: preview };
  }

  // OpenAI Chat Completions & Responses API
  const choices = Array.isArray(root.choices) ? root.choices : [];
  if (choices.length > 0) {
    const first = asRecord(choices[0]);
    const msg = first ? asRecord(first.message) : null;
    if (msg) {
      if (typeof msg.content === 'string') {
        preview = msg.content.slice(0, 8192);
      }
      if (Array.isArray(msg.tool_calls)) {
        for (const tc of msg.tool_calls) {
          const rec = asRecord(tc);
          const fn = rec ? asRecord(rec.function) : null;
          if (fn && typeof fn.name === 'string') toolCalls.push(fn.name);
        }
      }
    }
  } else if (Array.isArray(root.output)) {
    // OpenAI Responses API
    const textParts: string[] = [];
    for (const item of root.output) {
      const rec = asRecord(item);
      if (!rec) continue;
      if (rec.type === 'function_call' && typeof rec.name === 'string') {
        toolCalls.push(rec.name);
      } else if (Array.isArray(rec.content)) {
        for (const part of rec.content) {
          const pr = asRecord(part);
          if (pr && typeof pr.text === 'string') textParts.push(pr.text);
        }
      }
    }
    preview = textParts.join('\n').slice(0, 8192);
  }

  const usageRec = asRecord(root.usage);
  if (usageRec) {
    const inputTokens = asNum(usageRec.prompt_tokens ?? usageRec.input_tokens);
    const outputTokens = asNum(usageRec.completion_tokens ?? usageRec.output_tokens);
    const promptDetails = asRecord(usageRec.prompt_tokens_details ?? usageRec.input_tokens_details);
    const compDetails = asRecord(usageRec.completion_tokens_details ?? usageRec.output_tokens_details);
    const cachedInputTokens = asNum(promptDetails?.cached_tokens);
    const reasoningTokens = asNum(compDetails?.reasoning_tokens);
    const totalTokens = asNum(usageRec.total_tokens) || inputTokens + outputTokens;

    return {
      usage: {
        inputTokens,
        outputTokens,
        cachedInputTokens,
        reasoningTokens,
        totalTokens,
        estimated: false,
      },
      toolCalls,
      responsePreview: preview,
    };
  }

  return { usage: emptyUsage(fallbackPromptTokens, preview), toolCalls, responsePreview: preview };
}

/**
 * Stateful line-buffered SSE parser for OpenAI, Anthropic, and Gemini streams.
 * Safely handles chunks split mid-line or mid-JSON.
 */
export class SseStreamParser {
  private readonly provider: Provider;
  private buffer = '';
  private textAcc = '';
  private toolCalls = new Set<string>();
  private hasUsage = false;
  private inputTokens = 0;
  private outputTokens = 0;
  private cachedInputTokens = 0;
  private reasoningTokens = 0;
  private totalTokens = 0;

  constructor(provider: Provider) {
    this.provider = provider;
  }

  feed(chunkText: string): void {
    this.buffer += chunkText;
    const lines = this.buffer.split(/\r?\n/);
    this.buffer = lines.pop() ?? '';

    for (const line of lines) {
      this.processLine(line);
    }
  }

  private processLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(payload);
    } catch {
      return;
    }
    const root = asRecord(parsed);
    if (!root) return;

    if (this.provider === 'anthropic') {
      this.processAnthropicEvent(root);
    } else if (this.provider === 'gemini') {
      this.processGeminiEvent(root);
    } else {
      this.processOpenAIEvent(root);
    }
  }

  private appendText(text: string): void {
    if (this.textAcc.length < 8192) {
      this.textAcc += text.slice(0, 8192 - this.textAcc.length);
    }
  }

  private processAnthropicEvent(root: Record<string, unknown>): void {
    const type = typeof root.type === 'string' ? root.type : '';
    if (type === 'message_start') {
      const msg = asRecord(root.message);
      const usage = msg ? asRecord(msg.usage) : null;
      if (usage) {
        const uncached = asNum(usage.input_tokens);
        const cacheRead = asNum(usage.cache_read_input_tokens);
        const cacheCreation = asNum(usage.cache_creation_input_tokens);
        this.inputTokens = uncached + cacheRead + cacheCreation;
        this.cachedInputTokens = cacheRead;
        this.outputTokens = Math.max(this.outputTokens, asNum(usage.output_tokens));
        this.hasUsage = true;
      }
    } else if (type === 'content_block_start') {
      const block = asRecord(root.content_block);
      if (block && block.type === 'tool_use' && typeof block.name === 'string') {
        this.toolCalls.add(block.name);
      }
    } else if (type === 'content_block_delta') {
      const delta = asRecord(root.delta);
      if (delta && typeof delta.text === 'string') {
        this.appendText(delta.text);
      }
    } else if (type === 'message_delta') {
      const usage = asRecord(root.usage);
      if (usage) {
        const out = asNum(usage.output_tokens);
        if (out > 0) {
          this.outputTokens = out;
          this.hasUsage = true;
        }
      }
    }
  }

  private processGeminiEvent(root: Record<string, unknown>): void {
    const candidates = Array.isArray(root.candidates) ? root.candidates : [];
    const first = asRecord(candidates[0]);
    const content = first ? asRecord(first.content) : null;
    const parts = content && Array.isArray(content.parts) ? content.parts : [];
    for (const part of parts) {
      const rec = asRecord(part);
      if (!rec) continue;
      if (typeof rec.text === 'string') this.appendText(rec.text);
      const fn = asRecord(rec.functionCall);
      if (fn && typeof fn.name === 'string') this.toolCalls.add(fn.name);
    }

    const meta = asRecord(root.usageMetadata);
    if (meta) {
      this.inputTokens = Math.max(this.inputTokens, asNum(meta.promptTokenCount));
      this.reasoningTokens = Math.max(this.reasoningTokens, asNum(meta.thoughtsTokenCount));
      this.outputTokens = Math.max(
        this.outputTokens,
        asNum(meta.candidatesTokenCount) + asNum(meta.thoughtsTokenCount),
      );
      this.cachedInputTokens = Math.max(this.cachedInputTokens, asNum(meta.cachedContentTokenCount));
      this.totalTokens = Math.max(this.totalTokens, asNum(meta.totalTokenCount));
      this.hasUsage = true;
    }
  }

  private processOpenAIEvent(root: Record<string, unknown>): void {
    // OpenAI Chat Completions delta
    const choices = Array.isArray(root.choices) ? root.choices : [];
    const first = asRecord(choices[0]);
    const delta = first ? asRecord(first.delta) : null;
    if (delta) {
      if (typeof delta.content === 'string') this.appendText(delta.content);
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const rec = asRecord(tc);
          const fn = rec ? asRecord(rec.function) : null;
          if (fn && typeof fn.name === 'string' && fn.name.trim()) {
            this.toolCalls.add(fn.name);
          }
        }
      }
    }

    // OpenAI Responses API delta events
    if (root.type === 'response.output_text.delta' && typeof root.delta === 'string') {
      this.appendText(root.delta);
    }
    if (root.type === 'response.output_item.added') {
      const item = asRecord(root.item);
      if (item && item.type === 'function_call' && typeof item.name === 'string') {
        this.toolCalls.add(item.name);
      }
    }

    // Usage on Chat Completions final chunk or Responses API response.completed
    const responseObj = asRecord(root.response);
    const usage = asRecord(root.usage ?? responseObj?.usage);
    if (usage) {
      const inTok = asNum(usage.prompt_tokens ?? usage.input_tokens);
      const outTok = asNum(usage.completion_tokens ?? usage.output_tokens);
      const pDetails = asRecord(usage.prompt_tokens_details ?? usage.input_tokens_details);
      const cDetails = asRecord(usage.completion_tokens_details ?? usage.output_tokens_details);
      if (inTok > 0 || outTok > 0) {
        this.inputTokens = inTok;
        this.outputTokens = outTok;
        this.cachedInputTokens = asNum(pDetails?.cached_tokens);
        this.reasoningTokens = asNum(cDetails?.reasoning_tokens);
        this.totalTokens = asNum(usage.total_tokens) || inTok + outTok;
        this.hasUsage = true;
      }
    }
  }

  finalize(fallbackPromptTokens: number): ParsedResponse {
    if (this.buffer.trim()) {
      this.processLine(this.buffer);
      this.buffer = '';
    }

    if (this.hasUsage) {
      const inputTokens = this.inputTokens || fallbackPromptTokens;
      const outputTokens = this.outputTokens;
      return {
        usage: {
          inputTokens,
          outputTokens,
          cachedInputTokens: this.cachedInputTokens,
          reasoningTokens: this.reasoningTokens,
          totalTokens: this.totalTokens || inputTokens + outputTokens,
          estimated: false,
        },
        toolCalls: Array.from(this.toolCalls),
        responsePreview: this.textAcc,
      };
    }

    return {
      usage: emptyUsage(fallbackPromptTokens, this.textAcc),
      toolCalls: Array.from(this.toolCalls),
      responsePreview: this.textAcc,
    };
  }
}

export function formatBlockedErrorBody(
  provider: Provider,
  message: string,
  code: string,
): Record<string, unknown> {
  if (provider === 'anthropic') {
    return {
      type: 'error',
      error: {
        type: 'rate_limit_error',
        message: `[TokenWatch] ${message}`,
        code,
      },
    };
  }
  if (provider === 'gemini') {
    return {
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        message: `[TokenWatch] ${message}`,
        details: [{ reason: code, domain: 'tokenwatch.local' }],
      },
    };
  }
  return {
    error: {
      message: `[TokenWatch] ${message}`,
      type: 'tokenwatch_guardrail_error',
      param: null,
      code,
    },
  };
}

const SECRET_KEY_PATTERN = /api[-_]?key|authorization|secret|access[-_]?token|bearer|password/i;
const SECRET_VALUE_PATTERN = /^(sk-[a-zA-Z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|Bearer\s+.+|ghp_[a-zA-Z0-9]{20,})$/;

function sanitizeNode(value: unknown, depth: number): unknown {
  if (depth > 8) return '[truncated-depth]';
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    if (SECRET_VALUE_PATTERN.test(value.trim())) {
      return '[REDACTED]';
    }
    if (value.startsWith('data:image/') && value.length > 200) {
      return `${value.slice(0, 64)}...[base64-truncated:${value.length}chars]`;
    }
    if (value.length > 2400) {
      return `${value.slice(0, 2400)}...[truncated:${value.length}chars]`;
    }
    return value;
  }

  if (Array.isArray(value)) {
    const sliced = value.slice(-20);
    const items = sliced.map((item) => sanitizeNode(item, depth + 1));
    if (value.length > 20) {
      items.unshift(`[...${value.length - 20} earlier items omitted...]`);
    }
    return items;
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_PATTERN.test(k) && typeof v === 'string') {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeNode(v, depth + 1);
      }
    }
    return out;
  }

  return value;
}

export function sanitizeForPreview(value: unknown, maxBytes = 32_768): unknown {
  if (value === undefined || value === null) return undefined;
  const sanitized = sanitizeNode(value, 0);
  try {
    const serialized = JSON.stringify(sanitized);
    if (serialized.length <= maxBytes) {
      return sanitized;
    }
    return {
      _truncated: true,
      _originalBytes: serialized.length,
      preview: serialized.slice(0, maxBytes - 128) + '...',
    };
  } catch {
    return { _truncated: true, preview: '[unserializable payload]' };
  }
}
