import { describe, expect, it } from 'vitest';
import { calculateCost, resolveModelPricing } from '../src/core/pricing.js';

describe('pricing engine', () => {
  it('resolves exact known model names', () => {
    const res = resolveModelPricing('gpt-4.1');
    expect(res.modelMatched).toBe('gpt-4.1');
    expect(res.entry.input).toBe(2.0);
    expect(res.entry.output).toBe(8.0);
  });

  it('strips date suffixes and matches longest prefix', () => {
    const anthropic = resolveModelPricing('claude-sonnet-4-20250514');
    expect(anthropic.modelMatched).toBe('claude-sonnet-4');

    const openai = resolveModelPricing('gpt-4.1-mini-2025-04-14');
    expect(openai.modelMatched).toBe('gpt-4.1-mini');

    const gemini = resolveModelPricing('models/gemini-2.5-pro');
    expect(gemini.modelMatched).toBe('gemini-2.5-pro');
  });

  it('calculates cached input discounts and cache savings accurately', () => {
    // claude-sonnet-4: input $3/1M, cached $0.30/1M, output $15/1M
    const cost = calculateCost('claude-sonnet-4-20250514', {
      inputTokens: 1_000_000,
      cachedInputTokens: 600_000,
      outputTokens: 100_000,
    });
    // Non-cached 400k @ $3 = $1.20
    // Cached 600k @ $0.30 = $0.18
    // Output 100k @ $15 = $1.50
    // Savings on 600k = $1.80 - $0.18 = $1.62
    expect(cost.inputUsd).toBeCloseTo(1.2, 6);
    expect(cost.cachedInputUsd).toBeCloseTo(0.18, 6);
    expect(cost.outputUsd).toBeCloseTo(1.5, 6);
    expect(cost.cacheSavingsUsd).toBeCloseTo(1.62, 6);
    expect(cost.totalUsd).toBeCloseTo(2.88, 6);
  });

  it('falls back safely for unknown models and supports custom pricing overrides', () => {
    const fallback = resolveModelPricing('mystery-llm-99');
    expect(fallback.modelMatched).toBe('default-fallback');

    const custom = resolveModelPricing('my-local-model', {
      'my-local-model': { input: 0.5, output: 1.5, cachedInput: 0.1 },
    });
    expect(custom.modelMatched).toBe('my-local-model');
    expect(custom.entry.input).toBe(0.5);
  });
});
