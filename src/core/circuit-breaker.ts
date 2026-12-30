import { estimateRequestCostUsd } from './pricing.js';
import type {
  AlertTag,
  BreakerState,
  GuardrailConfig,
  ModelPricingEntry,
  Provider,
} from './types.js';
import { DEFAULT_GUARDRAIL_CONFIG } from './types.js';

export interface PreFlightContext {
  provider: Provider;
  model: string;
  sessionId: string;
  fingerprint: string;
  estimatedInputTokens: number;
  currentDaySpend: number;
  currentHourSpend: number;
  currentSessionSpend: number;
  now?: number;
}

export interface PreFlightDecision {
  allowed: boolean;
  action: 'allow' | 'warn' | 'block';
  alerts: AlertTag[];
  reason?: string;
  rule?: string;
  estimatedSavedUsd?: number;
}

export class CircuitBreaker {
  private config: GuardrailConfig;
  private customPricing?: Record<string, ModelPricingEntry>;
  private state: BreakerState = {
    tripped: false,
    reason: null,
    trippedAt: null,
    triggerRule: null,
    blockedCount: 0,
    savedUsd: 0,
  };

  // Key: `${sessionId}::${fingerprint}` -> timestamps (ms)
  private fingerprintHistory = new Map<string, number[]>();
  // Key: sessionId -> last observed input token count
  private lastSessionTokens = new Map<string, number>();

  constructor(
    config: Partial<GuardrailConfig> = {},
    customPricing?: Record<string, ModelPricingEntry>,
  ) {
    this.config = { ...DEFAULT_GUARDRAIL_CONFIG, ...config };
    this.customPricing = customPricing;
  }

  getConfig(): GuardrailConfig {
    return { ...this.config };
  }

  updateConfig(partial: Partial<GuardrailConfig>): GuardrailConfig {
    this.config = { ...this.config, ...partial };
    return this.getConfig();
  }

  getState(): BreakerState {
    return { ...this.state };
  }

  reset(): BreakerState {
    this.state = {
      tripped: false,
      reason: null,
      trippedAt: null,
      triggerRule: null,
      blockedCount: 0,
      savedUsd: 0,
    };
    this.fingerprintHistory.clear();
    return this.getState();
  }

  private pruneFingerprints(key: string, now: number): number[] {
    const windowMs = Math.max(10, this.config.loopWindowSeconds) * 1000;
    const cutoff = now - windowMs;
    const existing = this.fingerprintHistory.get(key) ?? [];
    const pruned = existing.filter((ts) => ts >= cutoff);
    if (pruned.length === 0) {
      this.fingerprintHistory.delete(key);
    } else {
      this.fingerprintHistory.set(key, pruned);
    }
    return pruned;
  }

  private trip(rule: string, reason: string, estimatedSavedUsd: number, now: number): void {
    if (!this.state.tripped) {
      this.state.tripped = true;
      this.state.triggerRule = rule;
      this.state.reason = reason;
      this.state.trippedAt = new Date(now).toISOString();
    }
    this.state.blockedCount += 1;
    this.state.savedUsd = Math.round((this.state.savedUsd + estimatedSavedUsd) * 1_000_000) / 1_000_000;
  }

  evaluatePreFlight(ctx: PreFlightContext): PreFlightDecision {
    const now = ctx.now ?? Date.now();
    const alerts: AlertTag[] = [];
    const estimatedSavedUsd = estimateRequestCostUsd(
      ctx.model,
      ctx.estimatedInputTokens,
      600,
      this.customPricing,
    );

    const isBlockMode = this.config.mode === 'block';

    // 1. Existing tripped state
    if (this.state.tripped && isBlockMode) {
      this.state.blockedCount += 1;
      this.state.savedUsd = Math.round((this.state.savedUsd + estimatedSavedUsd) * 1_000_000) / 1_000_000;
      const reason = this.state.reason ?? 'Circuit breaker is tripped. Reset it to resume traffic.';
      return {
        allowed: false,
        action: 'block',
        alerts: [
          {
            code: 'breaker_tripped',
            severity: 'critical',
            message: reason,
          },
        ],
        reason,
        rule: this.state.triggerRule ?? 'breaker_tripped',
        estimatedSavedUsd,
      };
    }

    // 2. Max single request tokens check
    if (
      this.config.maxSingleRequestTokens !== null &&
      this.config.maxSingleRequestTokens > 0 &&
      ctx.estimatedInputTokens > this.config.maxSingleRequestTokens
    ) {
      const reason = `Estimated input (${ctx.estimatedInputTokens.toLocaleString()} tokens) exceeds max single request limit (${this.config.maxSingleRequestTokens.toLocaleString()} tokens).`;
      alerts.push({ code: 'max_tokens_exceeded', severity: 'critical', message: reason });
      if (isBlockMode) {
        this.trip('max_tokens_exceeded', reason, estimatedSavedUsd, now);
        return { allowed: false, action: 'block', alerts, reason, rule: 'max_tokens_exceeded', estimatedSavedUsd };
      }
    }

    // 3. Budget caps check (daily, hourly, session)
    if (
      this.config.dailyBudgetUsd !== null &&
      this.config.dailyBudgetUsd > 0 &&
      ctx.currentDaySpend >= this.config.dailyBudgetUsd
    ) {
      const reason = `Daily budget exceeded ($${ctx.currentDaySpend.toFixed(4)} / $${this.config.dailyBudgetUsd.toFixed(2)}).`;
      alerts.push({ code: 'daily_budget', severity: 'critical', message: reason });
      if (isBlockMode) {
        this.trip('daily_budget', reason, estimatedSavedUsd, now);
        return { allowed: false, action: 'block', alerts, reason, rule: 'daily_budget', estimatedSavedUsd };
      }
    }

    if (
      this.config.hourlyBudgetUsd !== null &&
      this.config.hourlyBudgetUsd > 0 &&
      ctx.currentHourSpend >= this.config.hourlyBudgetUsd
    ) {
      const reason = `Hourly budget exceeded ($${ctx.currentHourSpend.toFixed(4)} / $${this.config.hourlyBudgetUsd.toFixed(2)}).`;
      alerts.push({ code: 'hourly_budget', severity: 'critical', message: reason });
      if (isBlockMode) {
        this.trip('hourly_budget', reason, estimatedSavedUsd, now);
        return { allowed: false, action: 'block', alerts, reason, rule: 'hourly_budget', estimatedSavedUsd };
      }
    }

    if (
      this.config.sessionBudgetUsd !== null &&
      this.config.sessionBudgetUsd > 0 &&
      ctx.currentSessionSpend >= this.config.sessionBudgetUsd
    ) {
      const reason = `Session "${ctx.sessionId}" budget exceeded ($${ctx.currentSessionSpend.toFixed(4)} / $${this.config.sessionBudgetUsd.toFixed(2)}).`;
      alerts.push({ code: 'session_budget', severity: 'critical', message: reason });
      if (isBlockMode) {
        this.trip('session_budget', reason, estimatedSavedUsd, now);
        return { allowed: false, action: 'block', alerts, reason, rule: 'session_budget', estimatedSavedUsd };
      }
    }

    // 4. Runaway loop detection
    if (this.config.loopDetectionEnabled && ctx.fingerprint) {
      const key = `${ctx.sessionId}::${ctx.fingerprint}`;
      const history = this.pruneFingerprints(key, now);
      history.push(now);
      this.fingerprintHistory.set(key, history);

      if (history.length >= Math.max(2, this.config.loopThreshold)) {
        const reason = `Runaway loop detected in session "${ctx.sessionId}": ${history.length} identical requests within ${this.config.loopWindowSeconds}s.`;
        alerts.push({ code: 'loop_detected', severity: 'critical', message: reason });
        if (isBlockMode) {
          this.trip('loop_detected', reason, estimatedSavedUsd, now);
          return { allowed: false, action: 'block', alerts, reason, rule: 'loop_detected', estimatedSavedUsd };
        }
      }
    }

    if (alerts.length > 0) {
      return {
        allowed: true,
        action: 'warn',
        alerts,
        reason: alerts[0].message,
        rule: alerts[0].code,
      };
    }

    return { allowed: true, action: 'allow', alerts: [] };
  }

  evaluateContextBloat(sessionId: string, inputTokens: number): AlertTag[] {
    const alerts: AlertTag[] = [];

    if (
      this.config.contextBloatTokens > 0 &&
      inputTokens >= this.config.contextBloatTokens
    ) {
      alerts.push({
        code: 'context_bloat',
        severity: 'warning',
        message: `Large prompt context: ${inputTokens.toLocaleString()} input tokens (threshold: ${this.config.contextBloatTokens.toLocaleString()}).`,
      });
    }

    const prev = this.lastSessionTokens.get(sessionId);
    if (prev !== undefined && prev >= 2000 && inputTokens > prev * 2.5 && inputTokens - prev >= 10_000) {
      alerts.push({
        code: 'context_spike',
        severity: 'warning',
        message: `Context spiked ${((inputTokens / prev)).toFixed(1)}x in session "${sessionId}" (${prev.toLocaleString()} → ${inputTokens.toLocaleString()} tokens).`,
      });
    }

    if (inputTokens > 0) {
      this.lastSessionTokens.set(sessionId, inputTokens);
    }

    return alerts;
  }

  clearSessionTracking(): void {
    this.fingerprintHistory.clear();
    this.lastSessionTokens.clear();
  }
}
