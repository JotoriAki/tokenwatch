import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TraceStore } from '../src/core/store.js';
import type { TraceRecord } from '../src/core/types.js';

function makeTrace(overrides: Partial<TraceRecord> = {}): TraceRecord {
  return {
    id: overrides.id ?? 'tw_test_1',
    timestamp: overrides.timestamp ?? new Date().toISOString(),
    provider: overrides.provider ?? 'openai',
    model: overrides.model ?? 'gpt-4.1',
    endpoint: '/v1/chat/completions',
    method: 'POST',
    sessionId: overrides.sessionId ?? 'sess-a',
    project: 'proj',
    streaming: false,
    status: overrides.status ?? 'ok',
    httpStatus: 200,
    latencyMs: 500,
    ttftMs: null,
    usage: {
      inputTokens: 1000,
      outputTokens: 500,
      cachedInputTokens: 200,
      reasoningTokens: 0,
      totalTokens: 1500,
      estimated: false,
    },
    cost: {
      inputUsd: 0.002,
      outputUsd: 0.004,
      cachedInputUsd: 0.0001,
      cacheSavingsUsd: 0.0003,
      totalUsd: 0.0061,
      modelMatched: 'gpt-4.1',
    },
    promptBreakdown: {
      systemTokens: 200,
      toolsTokens: 100,
      historyTokens: 500,
      latestUserTokens: 200,
      totalEstimatedTokens: 1000,
      toolCount: 1,
    },
    fingerprint: 'abcd1234',
    toolCalls: [],
    alerts: overrides.alerts ?? [],
    ...overrides,
  };
}

describe('TraceStore persistence & aggregation', () => {
  const tmpDirs: string[] = [];

  afterEach(() => {
    for (const dir of tmpDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    tmpDirs.length = 0;
  });

  it('persists traces to JSONL, skips corrupt lines on reload, and computes stats', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokenwatch-store-'));
    tmpDirs.push(dir);

    const store1 = new TraceStore({ dataDir: dir, persist: true });
    store1.addTrace(makeTrace({ id: 't1', sessionId: 'sess-a' }));
    store1.addTrace(makeTrace({ id: 't2', provider: 'anthropic', model: 'claude-sonnet-4', sessionId: 'sess-b' }));
    store1.addTrace(makeTrace({ id: 't3', status: 'blocked', savedUsd: 0.25, cost: { inputUsd: 0, outputUsd: 0, cachedInputUsd: 0, cacheSavingsUsd: 0, totalUsd: 0, modelMatched: 'gpt-4.1' } }));

    // Append malformed trailing JSONL line
    fs.appendFileSync(path.join(dir, 'traces.jsonl'), '{corrupted json line\n', 'utf8');

    const store2 = new TraceStore({ dataDir: dir, persist: true });
    const all = store2.getTraces();
    expect(all.total).toBe(3);

    const stats = store2.getStats();
    expect(stats.totalRequests).toBe(3);
    expect(stats.blockedRequests).toBe(1);
    expect(stats.blockedSavingsUsd).toBeCloseTo(0.25, 4);
    expect(stats.byModel.length).toBe(2);
    expect(stats.byProvider.length).toBe(2);

    const filtered = store2.getTraces({ provider: 'anthropic' });
    expect(filtered.total).toBe(1);
    expect(filtered.items[0].id).toBe('t2');
  });
});
