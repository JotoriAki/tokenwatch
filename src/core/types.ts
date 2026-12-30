export type Provider = 'openai' | 'anthropic' | 'gemini' | 'unknown';

export type TraceStatus = 'ok' | 'error' | 'blocked';

export type AlertSeverity = 'info' | 'warning' | 'critical';

export type GuardrailAction = 'block' | 'warn';

export type AlertCode =
  | 'budget_exceeded'
  | 'daily_budget'
  | 'hourly_budget'
  | 'session_budget'
  | 'loop_detected'
  | 'context_bloat'
  | 'context_spike'
  | 'max_tokens_exceeded'
  | 'breaker_tripped';

export interface AlertTag {
  code: AlertCode;
  severity: AlertSeverity;
  message: string;
}

export interface PromptBreakdown {
  systemTokens: number;
  toolsTokens: number;
  historyTokens: number;
  latestUserTokens: number;
  totalEstimatedTokens: number;
  toolCount: number;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  estimated: boolean;
}

export interface CostBreakdown {
  inputUsd: number;
  outputUsd: number;
  cachedInputUsd: number;
  cacheSavingsUsd: number;
  totalUsd: number;
  modelMatched: string;
}

export interface TraceRecord {
  id: string;
  timestamp: string;
  provider: Provider;
  model: string;
  endpoint: string;
  method: string;
  sessionId: string;
  project: string;
  streaming: boolean;
  status: TraceStatus;
  httpStatus: number;
  latencyMs: number;
  ttftMs: number | null;
  usage: TokenUsage;
  cost: CostBreakdown;
  promptBreakdown: PromptBreakdown;
  fingerprint: string;
  toolCalls: string[];
  alerts: AlertTag[];
  blockReason?: string;
  savedUsd?: number;
  requestPreview?: unknown;
  responsePreview?: string;
  errorMessage?: string;
}

export interface GuardrailConfig {
  mode: GuardrailAction;
  dailyBudgetUsd: number | null;
  hourlyBudgetUsd: number | null;
  sessionBudgetUsd: number | null;
  loopDetectionEnabled: boolean;
  loopThreshold: number;
  loopWindowSeconds: number;
  contextBloatTokens: number;
  maxSingleRequestTokens: number | null;
}

export const DEFAULT_GUARDRAIL_CONFIG: GuardrailConfig = {
  mode: 'block',
  dailyBudgetUsd: 25,
  hourlyBudgetUsd: 10,
  sessionBudgetUsd: 5,
  loopDetectionEnabled: true,
  loopThreshold: 4,
  loopWindowSeconds: 120,
  contextBloatTokens: 60000,
  maxSingleRequestTokens: null,
};

export interface BreakerState {
  tripped: boolean;
  reason: string | null;
  trippedAt: string | null;
  triggerRule: string | null;
  blockedCount: number;
  savedUsd: number;
}

export interface ModelStat {
  model: string;
  provider: Provider;
  requests: number;
  blockedRequests: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  spendUsd: number;
  savedUsd: number;
  avgLatencyMs: number;
}

export interface ProviderStat {
  provider: Provider;
  requests: number;
  spendUsd: number;
  totalTokens: number;
  cachedTokens: number;
}

export interface SessionStat {
  sessionId: string;
  project: string;
  requests: number;
  blockedRequests: number;
  spendUsd: number;
  totalTokens: number;
  lastActiveAt: string;
  topModel: string;
  alertCount: number;
}

export interface TimeseriesBucket {
  timestamp: string;
  label: string;
  spendUsd: number;
  requests: number;
  blockedRequests: number;
  inputTokens: number;
  outputTokens: number;
}

export interface StatsSummary {
  totalSpendUsd: number;
  todaySpendUsd: number;
  hourSpendUsd: number;
  totalSavedUsd: number;
  cacheSavingsUsd: number;
  blockedSavingsUsd: number;
  totalRequests: number;
  blockedRequests: number;
  errorRequests: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCachedTokens: number;
  cacheHitRate: number;
  avgLatencyMs: number;
  avgTtftMs: number | null;
  bloatAlertCount: number;
  loopAlertCount: number;
  byModel: ModelStat[];
  byProvider: ProviderStat[];
  bySession: SessionStat[];
  timeseries: TimeseriesBucket[];
}

export interface ModelPricingEntry {
  input: number;       // USD per 1M input tokens
  output: number;      // USD per 1M output tokens
  cachedInput: number; // USD per 1M cached input tokens
  provider?: Provider;
}

export interface TraceFilter {
  provider?: Provider | 'all';
  model?: string;
  status?: TraceStatus | 'all';
  sessionId?: string;
  search?: string;
  alertsOnly?: boolean;
  limit?: number;
  offset?: number;
}

export interface SpendTotals {
  totalSpendUsd: number;
  daySpendUsd: number;
  hourSpendUsd: number;
  sessionSpendUsd: number;
}

export interface TokenWatchServerOptions {
  port?: number;
  host?: string;
  dataDir?: string;
  persist?: boolean;
  demo?: boolean;
  maxTraces?: number;
  guardrails?: Partial<GuardrailConfig>;
  customPricing?: Record<string, ModelPricingEntry>;
  upstreams?: Partial<Record<Provider, string>>;
  requestTimeoutMs?: number;
  autoPortFallback?: boolean;
  onTrace?: (trace: TraceRecord) => void;
}
