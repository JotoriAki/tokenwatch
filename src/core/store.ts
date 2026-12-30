import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AlertTag,
  GuardrailConfig,
  ModelStat,
  Provider,
  ProviderStat,
  SessionStat,
  SpendTotals,
  StatsSummary,
  TimeseriesBucket,
  TraceFilter,
  TraceRecord,
} from './types.js';
import { DEFAULT_GUARDRAIL_CONFIG } from './types.js';

export interface TraceStoreOptions {
  dataDir?: string;
  persist?: boolean;
  maxTraces?: number;
}

export class TraceStore extends EventEmitter {
  private readonly dataDir: string;
  private readonly tracesFile: string;
  private readonly configFile: string;
  private readonly persist: boolean;
  private readonly maxTraces: number;
  private traces: TraceRecord[] = [];
  private config: GuardrailConfig = { ...DEFAULT_GUARDRAIL_CONFIG };

  constructor(options: TraceStoreOptions = {}) {
    super();
    this.dataDir = options.dataDir ?? path.join(os.homedir(), '.tokenwatch');
    this.tracesFile = path.join(this.dataDir, 'traces.jsonl');
    this.configFile = path.join(this.dataDir, 'config.json');
    this.persist = options.persist ?? true;
    this.maxTraces = options.maxTraces ?? 2000;

    if (this.persist) {
      this.ensureDataDir();
      this.loadConfigFromDisk();
      this.loadTracesFromDisk();
    }
  }

  getDataDir(): string {
    return this.dataDir;
  }

  private ensureDataDir(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
  }

  private loadConfigFromDisk(): void {
    if (!fs.existsSync(this.configFile)) return;
    try {
      const raw = fs.readFileSync(this.configFile, 'utf8');
      const parsed = JSON.parse(raw) as Partial<GuardrailConfig>;
      this.config = { ...DEFAULT_GUARDRAIL_CONFIG, ...parsed };
    } catch {
      // Ignore invalid config file and keep defaults
    }
  }

  private loadTracesFromDisk(): void {
    if (!fs.existsSync(this.tracesFile)) return;
    try {
      const raw = fs.readFileSync(this.tracesFile, 'utf8');
      const lines = raw.split(/\r?\n/);
      const loaded: TraceRecord[] = [];
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed) as TraceRecord;
          if (parsed && typeof parsed.id === 'string' && typeof parsed.timestamp === 'string') {
            loaded.push(parsed);
          }
        } catch {
          // Gracefully skip corrupted/incomplete trailing JSONL lines
        }
      }
      // Keep only the most recent maxTraces records
      this.traces = loaded.slice(-this.maxTraces);
    } catch {
      this.traces = [];
    }
  }

  getSavedConfig(): GuardrailConfig {
    return { ...this.config };
  }

  saveConfig(next: GuardrailConfig): void {
    this.config = { ...next };
    if (this.persist) {
      try {
        this.ensureDataDir();
        fs.writeFileSync(this.configFile, JSON.stringify(this.config, null, 2), 'utf8');
      } catch {
        // Non-fatal write failure
      }
    }
    this.emit('config', this.getSavedConfig());
  }

  addTrace(record: TraceRecord): void {
    this.traces.push(record);
    if (this.traces.length > this.maxTraces) {
      this.traces.splice(0, this.traces.length - this.maxTraces);
    }

    if (this.persist) {
      try {
        this.ensureDataDir();
        fs.appendFileSync(this.tracesFile, `${JSON.stringify(record)}\n`, 'utf8');
      } catch {
        // Keep in-memory trace even if disk append fails
      }
    }

    this.emit('trace', record);
    if (record.alerts.length > 0) {
      const alertPayload: { traceId: string; sessionId: string; alerts: AlertTag[] } = {
        traceId: record.id,
        sessionId: record.sessionId,
        alerts: record.alerts,
      };
      this.emit('alert', alertPayload);
    }
  }

  getTraceById(id: string): TraceRecord | undefined {
    for (let i = this.traces.length - 1; i >= 0; i--) {
      if (this.traces[i].id === id) return this.traces[i];
    }
    return undefined;
  }

  getTraces(filter: TraceFilter = {}): { items: TraceRecord[]; total: number } {
    const {
      provider = 'all',
      model,
      status = 'all',
      sessionId,
      search,
      alertsOnly = false,
      limit = 200,
      offset = 0,
    } = filter;

    const searchLower = search?.trim().toLowerCase() ?? '';
    const modelLower = model?.trim().toLowerCase() ?? '';

    const matched: TraceRecord[] = [];
    // Newest first
    for (let i = this.traces.length - 1; i >= 0; i--) {
      const t = this.traces[i];
      if (provider !== 'all' && t.provider !== provider) continue;
      if (status !== 'all' && t.status !== status) continue;
      if (sessionId && t.sessionId !== sessionId) continue;
      if (modelLower && !t.model.toLowerCase().includes(modelLower)) continue;
      if (alertsOnly && t.alerts.length === 0) continue;
      if (searchLower) {
        const hay = [
          t.model,
          t.provider,
          t.sessionId,
          t.project,
          t.endpoint,
          ...t.toolCalls,
          t.blockReason ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(searchLower)) continue;
      }
      matched.push(t);
    }

    const total = matched.length;
    const safeOffset = Math.max(0, offset);
    const safeLimit = Math.max(1, Math.min(1000, limit));
    return {
      items: matched.slice(safeOffset, safeOffset + safeLimit),
      total,
    };
  }

  getSpendTotals(sessionId?: string, now = Date.now()): SpendTotals {
    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);
    const dayCutoff = startOfDay.getTime();
    const hourCutoff = now - 3_600_000;

    let totalSpendUsd = 0;
    let daySpendUsd = 0;
    let hourSpendUsd = 0;
    let sessionSpendUsd = 0;

    for (const t of this.traces) {
      if (t.status === 'blocked') continue;
      const spend = t.cost.totalUsd;
      totalSpendUsd += spend;
      const ts = Date.parse(t.timestamp);
      if (Number.isFinite(ts)) {
        if (ts >= dayCutoff) daySpendUsd += spend;
        if (ts >= hourCutoff) hourSpendUsd += spend;
      }
      if (sessionId && t.sessionId === sessionId) {
        sessionSpendUsd += spend;
      }
    }

    const r = (v: number) => Math.round(v * 1_000_000) / 1_000_000;
    return {
      totalSpendUsd: r(totalSpendUsd),
      daySpendUsd: r(daySpendUsd),
      hourSpendUsd: r(hourSpendUsd),
      sessionSpendUsd: r(sessionSpendUsd),
    };
  }

  getStats(now = Date.now()): StatsSummary {
    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);
    const dayCutoff = startOfDay.getTime();
    const hourCutoff = now - 3_600_000;

    let totalSpendUsd = 0;
    let todaySpendUsd = 0;
    let hourSpendUsd = 0;
    let cacheSavingsUsd = 0;
    let blockedSavingsUsd = 0;
    let blockedRequests = 0;
    let errorRequests = 0;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalCachedTokens = 0;
    let latencySum = 0;
    let latencyCount = 0;
    let ttftSum = 0;
    let ttftCount = 0;
    let bloatAlertCount = 0;
    let loopAlertCount = 0;

    const modelMap = new Map<string, ModelStat & { latencySum: number; latencyCount: number }>();
    const providerMap = new Map<Provider, ProviderStat>();
    const sessionMap = new Map<string, SessionStat & { modelSpend: Map<string, number> }>();

    for (const t of this.traces) {
      const ts = Date.parse(t.timestamp);
      const isBlocked = t.status === 'blocked';
      const isError = t.status === 'error';

      if (isBlocked) {
        blockedRequests += 1;
        blockedSavingsUsd += t.savedUsd ?? 0;
      } else {
        totalSpendUsd += t.cost.totalUsd;
        cacheSavingsUsd += t.cost.cacheSavingsUsd;
        if (Number.isFinite(ts)) {
          if (ts >= dayCutoff) todaySpendUsd += t.cost.totalUsd;
          if (ts >= hourCutoff) hourSpendUsd += t.cost.totalUsd;
        }
        totalInputTokens += t.usage.inputTokens;
        totalOutputTokens += t.usage.outputTokens;
        totalCachedTokens += t.usage.cachedInputTokens;
        if (t.latencyMs > 0) {
          latencySum += t.latencyMs;
          latencyCount += 1;
        }
        if (t.ttftMs !== null && t.ttftMs > 0) {
          ttftSum += t.ttftMs;
          ttftCount += 1;
        }
      }

      if (isError) errorRequests += 1;

      for (const a of t.alerts) {
        if (a.code === 'context_bloat' || a.code === 'context_spike') bloatAlertCount += 1;
        if (a.code === 'loop_detected') loopAlertCount += 1;
      }

      // By model
      const mKey = `${t.provider}::${t.model}`;
      let mEntry = modelMap.get(mKey);
      if (!mEntry) {
        mEntry = {
          model: t.model,
          provider: t.provider,
          requests: 0,
          blockedRequests: 0,
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          spendUsd: 0,
          savedUsd: 0,
          avgLatencyMs: 0,
          latencySum: 0,
          latencyCount: 0,
        };
        modelMap.set(mKey, mEntry);
      }
      mEntry.requests += 1;
      if (isBlocked) {
        mEntry.blockedRequests += 1;
        mEntry.savedUsd += t.savedUsd ?? 0;
      } else {
        mEntry.spendUsd += t.cost.totalUsd;
        mEntry.savedUsd += t.cost.cacheSavingsUsd;
        mEntry.inputTokens += t.usage.inputTokens;
        mEntry.outputTokens += t.usage.outputTokens;
        mEntry.cachedTokens += t.usage.cachedInputTokens;
        if (t.latencyMs > 0) {
          mEntry.latencySum += t.latencyMs;
          mEntry.latencyCount += 1;
        }
      }

      // By provider
      let pEntry = providerMap.get(t.provider);
      if (!pEntry) {
        pEntry = { provider: t.provider, requests: 0, spendUsd: 0, totalTokens: 0, cachedTokens: 0 };
        providerMap.set(t.provider, pEntry);
      }
      pEntry.requests += 1;
      if (!isBlocked) {
        pEntry.spendUsd += t.cost.totalUsd;
        pEntry.totalTokens += t.usage.totalTokens;
        pEntry.cachedTokens += t.usage.cachedInputTokens;
      }

      // By session
      let sEntry = sessionMap.get(t.sessionId);
      if (!sEntry) {
        sEntry = {
          sessionId: t.sessionId,
          project: t.project,
          requests: 0,
          blockedRequests: 0,
          spendUsd: 0,
          totalTokens: 0,
          lastActiveAt: t.timestamp,
          topModel: t.model,
          alertCount: 0,
          modelSpend: new Map<string, number>(),
        };
        sessionMap.set(t.sessionId, sEntry);
      }
      sEntry.requests += 1;
      sEntry.alertCount += t.alerts.length;
      if (t.timestamp > sEntry.lastActiveAt) sEntry.lastActiveAt = t.timestamp;
      if (isBlocked) {
        sEntry.blockedRequests += 1;
      } else {
        sEntry.spendUsd += t.cost.totalUsd;
        sEntry.totalTokens += t.usage.totalTokens;
        sEntry.modelSpend.set(t.model, (sEntry.modelSpend.get(t.model) ?? 0) + t.cost.totalUsd);
      }
    }

    const r = (v: number) => Math.round(v * 1_000_000) / 1_000_000;

    const byModel: ModelStat[] = Array.from(modelMap.values())
      .map(({ latencySum: ls, latencyCount: lc, ...rest }) => ({
        ...rest,
        spendUsd: r(rest.spendUsd),
        savedUsd: r(rest.savedUsd),
        avgLatencyMs: lc > 0 ? Math.round(ls / lc) : 0,
      }))
      .sort((a, b) => b.spendUsd - a.spendUsd);

    const byProvider: ProviderStat[] = Array.from(providerMap.values())
      .map((p) => ({ ...p, spendUsd: r(p.spendUsd) }))
      .sort((a, b) => b.spendUsd - a.spendUsd);

    const bySession: SessionStat[] = Array.from(sessionMap.values())
      .map(({ modelSpend, ...rest }) => {
        let topModel = rest.topModel;
        let topVal = -1;
        for (const [m, val] of modelSpend.entries()) {
          if (val > topVal) {
            topVal = val;
            topModel = m;
          }
        }
        return {
          ...rest,
          spendUsd: r(rest.spendUsd),
          topModel,
        };
      })
      .sort((a, b) => b.spendUsd - a.spendUsd);

    const timeseries = this.buildTimeseries(now);
    const cacheHitRate =
      totalInputTokens > 0 ? Math.round((totalCachedTokens / totalInputTokens) * 1000) / 10 : 0;

    return {
      totalSpendUsd: r(totalSpendUsd),
      todaySpendUsd: r(todaySpendUsd),
      hourSpendUsd: r(hourSpendUsd),
      totalSavedUsd: r(cacheSavingsUsd + blockedSavingsUsd),
      cacheSavingsUsd: r(cacheSavingsUsd),
      blockedSavingsUsd: r(blockedSavingsUsd),
      totalRequests: this.traces.length,
      blockedRequests,
      errorRequests,
      totalInputTokens,
      totalOutputTokens,
      totalCachedTokens,
      cacheHitRate,
      avgLatencyMs: latencyCount > 0 ? Math.round(latencySum / latencyCount) : 0,
      avgTtftMs: ttftCount > 0 ? Math.round(ttftSum / ttftCount) : null,
      bloatAlertCount,
      loopAlertCount,
      byModel,
      byProvider,
      bySession,
      timeseries,
    };
  }

  private buildTimeseries(now: number): TimeseriesBucket[] {
    const bucketCount = 16;
    if (this.traces.length === 0) {
      return [];
    }

    const timestamps = this.traces
      .map((t) => Date.parse(t.timestamp))
      .filter((ts) => Number.isFinite(ts));
    if (timestamps.length === 0) return [];

    const minTs = Math.min(...timestamps);
    const maxTs = Math.max(now, ...timestamps);
    const span = Math.max(60_000, maxTs - minTs);
    const bucketMs = span / bucketCount;

    const buckets: TimeseriesBucket[] = Array.from({ length: bucketCount }, (_, i) => {
      const ts = minTs + i * bucketMs;
      const d = new Date(ts);
      const label = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      return {
        timestamp: d.toISOString(),
        label,
        spendUsd: 0,
        requests: 0,
        blockedRequests: 0,
        inputTokens: 0,
        outputTokens: 0,
      };
    });

    for (const t of this.traces) {
      const ts = Date.parse(t.timestamp);
      if (!Number.isFinite(ts)) continue;
      const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((ts - minTs) / bucketMs)));
      const b = buckets[idx];
      b.requests += 1;
      if (t.status === 'blocked') {
        b.blockedRequests += 1;
      } else {
        b.spendUsd = Math.round((b.spendUsd + t.cost.totalUsd) * 1_000_000) / 1_000_000;
        b.inputTokens += t.usage.inputTokens;
        b.outputTokens += t.usage.outputTokens;
      }
    }

    return buckets;
  }

  clear(): void {
    this.traces = [];
    if (this.persist && fs.existsSync(this.tracesFile)) {
      try {
        fs.writeFileSync(this.tracesFile, '', 'utf8');
      } catch {
        // Ignore
      }
    }
    this.emit('clear');
  }
}
