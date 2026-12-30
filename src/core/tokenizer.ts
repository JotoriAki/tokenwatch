import { createHash } from 'node:crypto';
import type { PromptBreakdown, Provider } from './types.js';

/**
 * Fast, zero-dependency deterministic token estimator.
 * Uses a ~3.8 chars/token heuristic with a mild density adjustment for JSON/code.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const length = text.length;
  if (length <= 4) return 1;

  // Code/JSON tends to tokenize slightly denser (more punctuation tokens)
  let punctCount = 0;
  const sampleStep = length > 4000 ? Math.floor(length / 4000) : 1;
  let sampled = 0;
  for (let i = 0; i < length; i += sampleStep) {
    const code = text.charCodeAt(i);
    if (
      code === 123 || code === 125 || // { }
      code === 91 || code === 93 ||   // [ ]
      code === 34 || code === 58 ||   // " :
      code === 44 || code === 59 ||   // , ;
      code === 40 || code === 41 ||   // ( )
      code === 60 || code === 62      // < >
    ) {
      punctCount++;
    }
    sampled++;
  }
  const punctRatio = sampled > 0 ? punctCount / sampled : 0;
  const charsPerToken = punctRatio > 0.12 ? 3.2 : 3.85;
  return Math.max(1, Math.ceil(length / charsPerToken));
}

function stringifyValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function analyzePromptBreakdown(
  provider: Provider,
  body: Record<string, unknown> | null | undefined,
): PromptBreakdown {
  if (!body || typeof body !== 'object') {
    return {
      systemTokens: 0,
      toolsTokens: 0,
      historyTokens: 0,
      latestUserTokens: 0,
      totalEstimatedTokens: 0,
      toolCount: 0,
    };
  }

  let systemTokens = 0;
  let toolsTokens = 0;
  let historyTokens = 0;
  let latestUserTokens = 0;
  let toolCount = 0;

  // Tool schemas (shared shapes across OpenAI, Anthropic, Gemini)
  if (Array.isArray(body.tools)) {
    toolsTokens += estimateTokens(stringifyValue(body.tools));
    for (const tool of body.tools) {
      if (tool && typeof tool === 'object' && 'functionDeclarations' in tool) {
        const decls = (tool as { functionDeclarations?: unknown }).functionDeclarations;
        toolCount += Array.isArray(decls) ? decls.length : 1;
      } else {
        toolCount += 1;
      }
    }
  } else if (Array.isArray(body.functions)) {
    toolsTokens += estimateTokens(stringifyValue(body.functions));
    toolCount = body.functions.length;
  }

  if (provider === 'anthropic') {
    if (body.system) {
      systemTokens += estimateTokens(stringifyValue(body.system));
    }
    const messages = Array.isArray(body.messages) ? body.messages : [];
    if (messages.length > 0) {
      const lastIdx = messages.length - 1;
      for (let i = 0; i < messages.length; i++) {
        const tokens = estimateTokens(stringifyValue(messages[i]));
        if (i === lastIdx) {
          latestUserTokens += tokens;
        } else {
          historyTokens += tokens;
        }
      }
    }
  } else if (provider === 'gemini') {
    const sys = body.systemInstruction ?? body.system_instruction;
    if (sys) {
      systemTokens += estimateTokens(stringifyValue(sys));
    }
    const contents = Array.isArray(body.contents) ? body.contents : [];
    if (contents.length > 0) {
      const lastIdx = contents.length - 1;
      for (let i = 0; i < contents.length; i++) {
        const tokens = estimateTokens(stringifyValue(contents[i]));
        if (i === lastIdx) {
          latestUserTokens += tokens;
        } else {
          historyTokens += tokens;
        }
      }
    }
  } else {
    // OpenAI Chat Completions & Responses API (plus fallback)
    if (body.instructions) {
      systemTokens += estimateTokens(stringifyValue(body.instructions));
    }
    const messages = Array.isArray(body.messages) ? body.messages : [];
    if (messages.length > 0) {
      const nonSystem: unknown[] = [];
      for (const msg of messages) {
        if (
          msg &&
          typeof msg === 'object' &&
          'role' in msg &&
          ((msg as { role?: unknown }).role === 'system' ||
            (msg as { role?: unknown }).role === 'developer')
        ) {
          systemTokens += estimateTokens(stringifyValue(msg));
        } else {
          nonSystem.push(msg);
        }
      }
      const lastIdx = nonSystem.length - 1;
      for (let i = 0; i < nonSystem.length; i++) {
        const tokens = estimateTokens(stringifyValue(nonSystem[i]));
        if (i === lastIdx) {
          latestUserTokens += tokens;
        } else {
          historyTokens += tokens;
        }
      }
    } else if (body.input !== undefined) {
      // OpenAI Responses API
      if (Array.isArray(body.input)) {
        const lastIdx = body.input.length - 1;
        for (let i = 0; i < body.input.length; i++) {
          const tokens = estimateTokens(stringifyValue(body.input[i]));
          if (i === lastIdx) {
            latestUserTokens += tokens;
          } else {
            historyTokens += tokens;
          }
        }
      } else {
        latestUserTokens += estimateTokens(stringifyValue(body.input));
      }
    }
  }

  const totalEstimatedTokens = systemTokens + toolsTokens + historyTokens + latestUserTokens;
  return {
    systemTokens,
    toolsTokens,
    historyTokens,
    latestUserTokens,
    totalEstimatedTokens,
    toolCount,
  };
}

function normalizeForFingerprint(text: string): string {
  return text
    // Strip UUIDs
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    // Strip ISO timestamps
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?/g, '<ts>')
    // Strip epoch ms / long numeric request IDs
    .replace(/\b\d{10,16}\b/g, '<id>')
    // Strip OpenAI/Anthropic call IDs
    .replace(/\b(call|toolu|msg|req)_[a-zA-Z0-9_-]{6,}\b/g, '$1_<id>')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function computeRequestFingerprint(
  provider: Provider,
  model: string,
  body: Record<string, unknown> | null | undefined,
): string {
  let tailItems: unknown[] = [];

  if (body && typeof body === 'object') {
    if (Array.isArray(body.messages) && body.messages.length > 0) {
      tailItems = body.messages.slice(-2);
    } else if (Array.isArray(body.contents) && body.contents.length > 0) {
      tailItems = body.contents.slice(-2);
    } else if (Array.isArray(body.input) && body.input.length > 0) {
      tailItems = body.input.slice(-2);
    } else if (body.input !== undefined) {
      tailItems = [body.input];
    } else if (body.prompt !== undefined) {
      tailItems = [body.prompt];
    }
  }

  const normalizedTail = normalizeForFingerprint(stringifyValue(tailItems)).slice(0, 2000);
  const hashInput = `${provider}|${model.toLowerCase()}|${normalizedTail}`;
  return createHash('sha256').update(hashInput).digest('hex').slice(0, 16);
}
