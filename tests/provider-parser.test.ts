import { describe, expect, it } from 'vitest';
import {
  detectProvider,
  extractModelFromRequest,
  parseNonStreamingResponse,
  sanitizeForPreview,
  SseStreamParser,
} from '../src/core/provider-parser.js';
import { analyzePromptBreakdown, computeRequestFingerprint } from '../src/core/tokenizer.js';

describe('provider detection', () => {
  it('detects explicit prefixes and strips them cleanly', () => {
    expect(detectProvider('/openai/v1/chat/completions', {})).toEqual({
      provider: 'openai',
      upstreamPath: '/v1/chat/completions',
      explicitPrefix: true,
    });
    expect(detectProvider('/anthropic/v1/messages', {})).toEqual({
      provider: 'anthropic',
      upstreamPath: '/v1/messages',
      explicitPrefix: true,
    });
    expect(detectProvider('/gemini/v1beta/models/gemini-2.5-flash:generateContent', {})).toEqual({
      provider: 'gemini',
      upstreamPath: '/v1beta/models/gemini-2.5-flash:generateContent',
      explicitPrefix: true,
    });
  });

  it('detects native paths and extracts Gemini model names from URL', () => {
    expect(detectProvider('/v1/messages', {}).provider).toBe('anthropic');
    expect(detectProvider('/v1/chat/completions', {}).provider).toBe('openai');
    expect(detectProvider('/v1beta/models/gemini-2.5-pro:streamGenerateContent', {}).provider).toBe('gemini');
    expect(
      extractModelFromRequest('gemini', '/v1beta/models/gemini-2.5-pro:generateContent', null),
    ).toBe('gemini-2.5-pro');
  });
});

describe('prompt breakdown & fingerprinting', () => {
  it('separates system, tools, history, and latest prompt across providers', () => {
    const openai = analyzePromptBreakdown('openai', {
      model: 'gpt-4.1',
      tools: [{ type: 'function', function: { name: 'read_file', parameters: { type: 'object' } } }],
      messages: [
        { role: 'system', content: 'You are a helpful coding assistant.' },
        { role: 'user', content: 'First question about architecture.' },
        { role: 'assistant', content: 'Here is my first answer.' },
        { role: 'user', content: 'Now write the fix.' },
      ],
    });
    expect(openai.systemTokens).toBeGreaterThan(0);
    expect(openai.toolsTokens).toBeGreaterThan(0);
    expect(openai.historyTokens).toBeGreaterThan(0);
    expect(openai.latestUserTokens).toBeGreaterThan(0);
    expect(openai.toolCount).toBe(1);

    const anthropic = analyzePromptBreakdown('anthropic', {
      system: 'System rules for Claude Code.',
      tools: [{ name: 'edit_file' }, { name: 'bash' }],
      messages: [
        { role: 'user', content: 'Inspect repo' },
        { role: 'user', content: 'Run tests' },
      ],
    });
    expect(anthropic.systemTokens).toBeGreaterThan(0);
    expect(anthropic.toolCount).toBe(2);
    expect(anthropic.historyTokens).toBeGreaterThan(0);
  });

  it('normalizes UUIDs and timestamps in loop fingerprints', () => {
    const fp1 = computeRequestFingerprint('openai', 'gpt-4.1', {
      messages: [{ role: 'user', content: 'Error at 2026-12-30T10:00:00Z req 550e8400-e29b-41d4-a716-446655440000' }],
    });
    const fp2 = computeRequestFingerprint('openai', 'gpt-4.1', {
      messages: [{ role: 'user', content: 'Error at 2026-12-30T10:01:22Z req 123e4567-e89b-12d3-a456-426614174000' }],
    });
    expect(fp1).toBe(fp2);
  });
});

describe('SSE stream parser', () => {
  it('handles chunked mid-line OpenAI SSE streams and extracts usage', () => {
    const parser = new SseStreamParser('openai');
    const chunk1 = 'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\ndata: {"choic';
    const chunk2 = 'es":[{"delta":{"content":"lo!","tool_calls":[{"function":{"name":"read_file"}}]}}]}\n\n';
    const chunk3 = 'data: {"usage":{"prompt_tokens":120,"completion_tokens":45,"prompt_tokens_details":{"cached_tokens":60},"total_tokens":165}}\n\ndata: [DONE]\n\n';
    parser.feed(chunk1);
    parser.feed(chunk2);
    parser.feed(chunk3);
    const out = parser.finalize(50);
    expect(out.responsePreview).toBe('Hello!');
    expect(out.toolCalls).toEqual(['read_file']);
    expect(out.usage.estimated).toBe(false);
    expect(out.usage.inputTokens).toBe(120);
    expect(out.usage.cachedInputTokens).toBe(60);
    expect(out.usage.outputTokens).toBe(45);
  });

  it('parses Anthropic SSE message_start + content_block_start + message_delta', () => {
    const parser = new SseStreamParser('anthropic');
    parser.feed('event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":500,"cache_read_input_tokens":300,"output_tokens":1}}}\n\n');
    parser.feed('event: content_block_start\ndata: {"type":"content_block_start","content_block":{"type":"tool_use","name":"bash"}}\n\n');
    parser.feed('event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Done."}}\n\n');
    parser.feed('event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":88}}\n\n');
    const out = parser.finalize(10);
    expect(out.usage.inputTokens).toBe(800);
    expect(out.usage.cachedInputTokens).toBe(300);
    expect(out.usage.outputTokens).toBe(88);
    expect(out.toolCalls).toEqual(['bash']);
    expect(out.responsePreview).toBe('Done.');
  });

  it('falls back to estimated tokens when stream omits usage', () => {
    const parser = new SseStreamParser('openai');
    parser.feed('data: {"choices":[{"delta":{"content":"Estimated output text here."}}]}\n\n');
    const out = parser.finalize(200);
    expect(out.usage.estimated).toBe(true);
    expect(out.usage.inputTokens).toBe(200);
    expect(out.usage.outputTokens).toBeGreaterThan(0);
  });

  it('parses Gemini non-streaming usageMetadata accurately', () => {
    const parsed = parseNonStreamingResponse(
      'gemini',
      {
        candidates: [{ content: { parts: [{ text: 'Summary ok' }, { functionCall: { name: 'search' } }] } }],
        usageMetadata: {
          promptTokenCount: 1000,
          candidatesTokenCount: 150,
          cachedContentTokenCount: 400,
          thoughtsTokenCount: 50,
          totalTokenCount: 1200,
        },
      },
      10,
    );
    expect(parsed.usage.inputTokens).toBe(1000);
    expect(parsed.usage.outputTokens).toBe(200);
    expect(parsed.usage.cachedInputTokens).toBe(400);
    expect(parsed.toolCalls).toEqual(['search']);
  });
});

describe('sanitizeForPreview', () => {
  it('redacts secret keys and bearer tokens recursively', () => {
    const clean = sanitizeForPreview({
      apiKey: 'sk-supersecretkey1234567890',
      authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9',
      nested: { note: 'sk-anothersecret123456789' },
      ok: 'hello',
    }) as Record<string, unknown>;
    expect(clean.apiKey).toBe('[REDACTED]');
    expect(clean.authorization).toBe('[REDACTED]');
    expect((clean.nested as Record<string, unknown>).note).toBe('[REDACTED]');
    expect(clean.ok).toBe('hello');
  });
});
