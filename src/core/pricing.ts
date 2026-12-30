import type { CostBreakdown, ModelPricingEntry, TokenUsage } from './types.js';

/**
 * Pricing per 1,000,000 tokens in USD.
 * Updated with representative 2025/2026 published API pricing.
 */
export const MODEL_PRICING: Record<string, ModelPricingEntry> = {
  // OpenAI
  'gpt-5': { input: 1.25, output: 10.0, cachedInput: 0.125, provider: 'openai' },
  'gpt-5-mini': { input: 0.25, output: 2.0, cachedInput: 0.025, provider: 'openai' },
  'gpt-4.1': { input: 2.0, output: 8.0, cachedInput: 0.5, provider: 'openai' },
  'gpt-4.1-mini': { input: 0.4, output: 1.6, cachedInput: 0.1, provider: 'openai' },
  'gpt-4.1-nano': { input: 0.1, output: 0.4, cachedInput: 0.025, provider: 'openai' },
  'gpt-4o': { input: 2.5, output: 10.0, cachedInput: 1.25, provider: 'openai' },
  'gpt-4o-mini': { input: 0.15, output: 0.6, cachedInput: 0.075, provider: 'openai' },
  'o3': { input: 2.0, output: 8.0, cachedInput: 0.5, provider: 'openai' },
  'o3-mini': { input: 1.1, output: 4.4, cachedInput: 0.55, provider: 'openai' },
  'o4-mini': { input: 1.1, output: 4.4, cachedInput: 0.275, provider: 'openai' },

  // Anthropic
  'claude-opus-4': { input: 15.0, output: 75.0, cachedInput: 1.5, provider: 'anthropic' },
  'claude-sonnet-4': { input: 3.0, output: 15.0, cachedInput: 0.3, provider: 'anthropic' },
  'claude-3-7-sonnet': { input: 3.0, output: 15.0, cachedInput: 0.3, provider: 'anthropic' },
  'claude-3-5-sonnet': { input: 3.0, output: 15.0, cachedInput: 0.3, provider: 'anthropic' },
  'claude-3-5-haiku': { input: 0.8, output: 4.0, cachedInput: 0.08, provider: 'anthropic' },

  // Google Gemini
  'gemini-2.5-pro': { input: 1.25, output: 10.0, cachedInput: 0.3125, provider: 'gemini' },
  'gemini-2.5-flash': { input: 0.3, output: 2.5, cachedInput: 0.075, provider: 'gemini' },
  'gemini-2.0-flash': { input: 0.1, output: 0.4, cachedInput: 0.025, provider: 'gemini' },
  'gemini-1.5-pro': { input: 1.25, output: 5.0, cachedInput: 0.3125, provider: 'gemini' },
  'gemini-1.5-flash': { input: 0.075, output: 0.3, cachedInput: 0.01875, provider: 'gemini' },

  // DeepSeek (OpenAI-compatible)
  'deepseek-chat': { input: 0.27, output: 1.1, cachedInput: 0.07, provider: 'openai' },
  'deepseek-reasoner': { input: 0.55, output: 2.19, cachedInput: 0.14, provider: 'openai' },
};

export const FALLBACK_PRICING: ModelPricingEntry = {
  input: 1.0,
  output: 4.0,
  cachedInput: 0.25,
};

function stripDateSuffix(model: string): string {
  // Matches suffixes like -20250514, -2025-04-14, -latest, :thinking
  return model
    .replace(/-\d{8}$/, '')
    .replace(/-\d{4}-\d{2}-\d{2}$/, '')
    .replace(/-latest$/, '');
}

function normalizeModelName(model: string): string {
  const cleaned = model.trim().toLowerCase();
  // Handle provider-prefixed IDs like "models/gemini-2.5-pro" or "openai/gpt-4.1"
  const slashIdx = cleaned.lastIndexOf('/');
  return slashIdx >= 0 ? cleaned.slice(slashIdx + 1) : cleaned;
}

export function resolveModelPricing(
  model: string,
  customPricing?: Record<string, ModelPricingEntry>,
): { entry: ModelPricingEntry; modelMatched: string } {
  const table: Record<string, ModelPricingEntry> = customPricing
    ? { ...MODEL_PRICING, ...customPricing }
    : MODEL_PRICING;

  const raw = normalizeModelName(model);
  if (!raw) {
    return { entry: FALLBACK_PRICING, modelMatched: 'default-fallback' };
  }

  // 1. Exact match
  if (table[raw]) {
    return { entry: table[raw], modelMatched: raw };
  }

  // 2. Date-suffix stripped match
  const stripped = stripDateSuffix(raw);
  if (table[stripped]) {
    return { entry: table[stripped], modelMatched: stripped };
  }

  // 3. Longest prefix match (prefer gpt-4.1-mini over gpt-4.1 over gpt-4)
  let bestKey = '';
  for (const key of Object.keys(table)) {
    const keyLower = key.toLowerCase();
    if (
      (stripped.startsWith(keyLower) || raw.startsWith(keyLower)) &&
      keyLower.length > bestKey.length
    ) {
      bestKey = key;
    }
  }
  if (bestKey) {
    return { entry: table[bestKey], modelMatched: bestKey };
  }

  return { entry: FALLBACK_PRICING, modelMatched: 'default-fallback' };
}

function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function calculateCost(
  model: string,
  usage: Pick<TokenUsage, 'inputTokens' | 'outputTokens' | 'cachedInputTokens'>,
  customPricing?: Record<string, ModelPricingEntry>,
): CostBreakdown {
  const { entry, modelMatched } = resolveModelPricing(model, customPricing);

  const totalInput = Math.max(0, usage.inputTokens);
  const cached = Math.min(Math.max(0, usage.cachedInputTokens), totalInput);
  const nonCachedInput = Math.max(0, totalInput - cached);
  const output = Math.max(0, usage.outputTokens);

  const inputUsd = (nonCachedInput / 1_000_000) * entry.input;
  const cachedInputUsd = (cached / 1_000_000) * entry.cachedInput;
  const outputUsd = (output / 1_000_000) * entry.output;
  const fullCachedCost = (cached / 1_000_000) * entry.input;
  const cacheSavingsUsd = Math.max(0, fullCachedCost - cachedInputUsd);

  return {
    inputUsd: roundUsd(inputUsd),
    outputUsd: roundUsd(outputUsd),
    cachedInputUsd: roundUsd(cachedInputUsd),
    cacheSavingsUsd: roundUsd(cacheSavingsUsd),
    totalUsd: roundUsd(inputUsd + cachedInputUsd + outputUsd),
    modelMatched,
  };
}

export function estimateRequestCostUsd(
  model: string,
  estimatedInputTokens: number,
  estimatedOutputTokens = 600,
  customPricing?: Record<string, ModelPricingEntry>,
): number {
  return calculateCost(
    model,
    {
      inputTokens: estimatedInputTokens,
      outputTokens: estimatedOutputTokens,
      cachedInputTokens: 0,
    },
    customPricing,
  ).totalUsd;
}
