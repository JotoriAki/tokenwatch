import { randomUUID } from 'node:crypto';
import type { CircuitBreaker } from './circuit-breaker.js';
import { calculateCost } from './pricing.js';
import type { TraceStore } from './store.js';
import { computeRequestFingerprint } from './tokenizer.js';
import type { PromptBreakdown, Provider, TraceRecord } from './types.js';

interface DemoScenario {
  provider: Provider;
  model: string;
  endpoint: string;
  sessionId: string;
  project: string;
  streaming: boolean;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  latencyMs: number;
  ttftMs: number | null;
  toolCalls: string[];
  promptBreakdown: PromptBreakdown;
  userPrompt: string;
  responsePreview: string;
  fingerprintSeed?: string;
}

const NORMAL_SCENARIOS: DemoScenario[] = [
  {
    provider: 'anthropic',
    model: 'claude-sonnet-4-20250514',
    endpoint: '/v1/messages',
    sessionId: 'claude-code-auth',
    project: 'acme-api',
    streaming: true,
    inputTokens: 18_420,
    cachedInputTokens: 12_800,
    outputTokens: 642,
    latencyMs: 1840,
    ttftMs: 410,
    toolCalls: ['read_file', 'search_code'],
    promptBreakdown: {
      systemTokens: 4200,
      toolsTokens: 5800,
      historyTokens: 7100,
      latestUserTokens: 1320,
      totalEstimatedTokens: 18420,
      toolCount: 14,
    },
    userPrompt: 'Audit the JWT refresh rotation handler for race conditions during concurrent requests.',
    responsePreview: 'Found a race condition in rotateRefreshToken(): two simultaneous requests can both read the old token before markRevoked() commits. Wrapping the read-revoke-issue sequence in a transaction fixes it.',
  },
  {
    provider: 'openai',
    model: 'gpt-4.1',
    endpoint: '/v1/chat/completions',
    sessionId: 'codex-cli-ui',
    project: 'acme-web',
    streaming: true,
    inputTokens: 11_240,
    cachedInputTokens: 6_400,
    outputTokens: 890,
    latencyMs: 1420,
    ttftMs: 320,
    toolCalls: ['edit_file', 'run_tests'],
    promptBreakdown: {
      systemTokens: 2100,
      toolsTokens: 3200,
      historyTokens: 4940,
      latestUserTokens: 1000,
      totalEstimatedTokens: 11240,
      toolCount: 8,
    },
    userPrompt: 'Refactor the DataTable column sorting hook to preserve URL query params.',
    responsePreview: 'Updated useTableSort.ts to synchronize sortKey and sortDir with URLSearchParams without pushing duplicate history entries.',
  },
  {
    provider: 'gemini',
    model: 'gemini-2.5-pro',
    endpoint: '/v1beta/models/gemini-2.5-pro:streamGenerateContent',
    sessionId: 'research-agent-docs',
    project: 'acme-docs',
    streaming: true,
    inputTokens: 24_600,
    cachedInputTokens: 16_000,
    outputTokens: 1120,
    latencyMs: 2150,
    ttftMs: 540,
    toolCalls: ['search_docs'],
    promptBreakdown: {
      systemTokens: 1800,
      toolsTokens: 2400,
      historyTokens: 18900,
      latestUserTokens: 1500,
      totalEstimatedTokens: 24600,
      toolCount: 6,
    },
    userPrompt: 'Compare streaming backpressure behavior across Node 20 and Node 22 fetch ReadableStream.',
    responsePreview: 'Node 22 uses an updated Undici stack with tighter default highWaterMark handling on chunked SSE streams; explicit cancel() handling prevents dangling sockets.',
  },
  {
    provider: 'openai',
    model: 'gpt-4o-mini',
    endpoint: '/v1/chat/completions',
    sessionId: 'codex-cli-ui',
    project: 'acme-web',
    streaming: false,
    inputTokens: 4_850,
    cachedInputTokens: 2_048,
    outputTokens: 310,
    latencyMs: 680,
    ttftMs: null,
    toolCalls: [],
    promptBreakdown: {
      systemTokens: 900,
      toolsTokens: 0,
      historyTokens: 3150,
      latestUserTokens: 800,
      totalEstimatedTokens: 4850,
      toolCount: 0,
    },
    userPrompt: 'Generate a concise PR title and changelog bullet for the sorting refactor.',
    responsePreview: 'feat(table): persist column sort state in URL query parameters',
  },
  {
    provider: 'anthropic',
    model: 'claude-sonnet-4-20250514',
    endpoint: '/v1/messages',
    sessionId: 'claude-code-auth',
    project: 'acme-api',
    streaming: true,
    inputTokens: 78_400,
    cachedInputTokens: 28_000,
    outputTokens: 1340,
    latencyMs: 3640,
    ttftMs: 880,
    toolCalls: ['read_file', 'run_command', 'edit_file'],
    promptBreakdown: {
      systemTokens: 5200,
      toolsTokens: 29400,
      historyTokens: 36200,
      latestUserTokens: 7600,
      totalEstimatedTokens: 78400,
      toolCount: 35,
    },
    userPrompt: 'Here is the full vitest output and 35 MCP tool schemas — fix the failing auth integration test.',
    responsePreview: 'The test fixture expired its mock clock before calling /refresh. Advancing the fake timer by 15s instead of 90s restores expected behavior.',
  },
  {
    provider: 'openai',
    model: 'o4-mini',
    endpoint: '/v1/responses',
    sessionId: 'codex-cli-ui',
    project: 'acme-api',
    streaming: false,
    inputTokens: 9_120,
    cachedInputTokens: 4_096,
    outputTokens: 1450,
    latencyMs: 2890,
    ttftMs: null,
    toolCalls: ['run_tests'],
    promptBreakdown: {
      systemTokens: 1600,
      toolsTokens: 2200,
      historyTokens: 4400,
      latestUserTokens: 920,
      totalEstimatedTokens: 9120,
      toolCount: 7,
    },
    userPrompt: 'Verify edge cases in our sliding-window rate limiter under burst traffic.',
    responsePreview: 'Checked boundary timestamps and clock skew. Clamping elapsed window to >= 0 avoids negative token refills.',
  },
];

const LOOP_SCENARIO: DemoScenario = {
  provider: 'anthropic',
  model: 'claude-sonnet-4-20250514',
  endpoint: '/v1/messages',
  sessionId: 'agent-runaway-fix',
  project: 'acme-api',
  streaming: true,
  inputTokens: 42_500,
  cachedInputTokens: 0,
  outputTokens: 520,
  latencyMs: 2100,
  ttftMs: 490,
  toolCalls: ['run_command', 'edit_file'],
  promptBreakdown: {
    systemTokens: 4200,
    toolsTokens: 12400,
    historyTokens: 21800,
    latestUserTokens: 4100,
    totalEstimatedTokens: 42500,
    toolCount: 18,
  },
  userPrompt: 'TS2322: Type "string | undefined" is not assignable to type "string" at src/auth/session.ts:84. Retry fix.',
  responsePreview: 'Attempting to narrow session.token with an assertion and re-running tsc...',
  fingerprintSeed: 'ts2322-session-ts-line-84-retry-loop',
};

export class DemoSimulator {
  private readonly store: TraceStore;
  private readonly breaker: CircuitBreaker;
  private timer: NodeJS.Timeout | null = null;
  private tickCount = 0;

  constructor(store: TraceStore, breaker: CircuitBreaker) {
    this.store = store;
    this.breaker = breaker;
  }

  isRunning(): boolean {
    return this.timer !== null;
  }

  start(intervalMs = 2400): void {
    if (this.timer) return;
    // Seed rich initial traces immediately so the dashboard looks populated from second 1
    this.burst();
    this.timer = setInterval(() => {
      this.emitNextScenario();
    }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  burst(): void {
    const now = Date.now();
    // Spread 6 historical traces over the past 25 minutes
    const offsets = [24, 19, 14, 10, 6, 2];
    for (let i = 0; i < NORMAL_SCENARIOS.length; i++) {
      const scenario = NORMAL_SCENARIOS[i];
      const ts = now - (offsets[i] ?? 1) * 60_000;
      this.recordScenario(scenario, ts, `${scenario.sessionId}-seed-${i}`);
    }
  }

  private emitNextScenario(): void {
    this.tickCount += 1;
    // Every 6th-9th tick, simulate a runaway agent loop so users see the circuit breaker trip live!
    const cycle = this.tickCount % 10;
    if (cycle >= 6 && cycle <= 9) {
      this.recordScenario(LOOP_SCENARIO, Date.now(), LOOP_SCENARIO.fingerprintSeed);
      return;
    }
    const idx = this.tickCount % NORMAL_SCENARIOS.length;
    const scenario = NORMAL_SCENARIOS[idx];
    this.recordScenario(scenario, Date.now(), `${scenario.sessionId}-tick-${this.tickCount}`);
  }

  private recordScenario(scenario: DemoScenario, timestampMs: number, uniqueSeed?: string): void {
    const totals = this.store.getSpendTotals(scenario.sessionId, timestampMs);
    const body = {
      model: scenario.model,
      messages: [
        { role: 'user', content: uniqueSeed ? `${scenario.userPrompt} [${uniqueSeed}]` : scenario.userPrompt },
      ],
    };
    const fingerprint = computeRequestFingerprint(
      scenario.provider,
      scenario.model,
      scenario.fingerprintSeed
        ? { model: scenario.model, messages: [{ role: 'user', content: scenario.fingerprintSeed }] }
        : body,
    );

    const decision = this.breaker.evaluatePreFlight({
      provider: scenario.provider,
      model: scenario.model,
      sessionId: scenario.sessionId,
      fingerprint,
      estimatedInputTokens: scenario.inputTokens,
      currentDaySpend: totals.daySpendUsd,
      currentHourSpend: totals.hourSpendUsd,
      currentSessionSpend: totals.sessionSpendUsd,
      now: timestampMs,
    });

    const id = `tw_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const isoTs = new Date(timestampMs).toISOString();

    if (!decision.allowed) {
      const record: TraceRecord = {
        id,
        timestamp: isoTs,
        provider: scenario.provider,
        model: scenario.model,
        endpoint: scenario.endpoint,
        method: 'POST',
        sessionId: scenario.sessionId,
        project: scenario.project,
        streaming: scenario.streaming,
        status: 'blocked',
        httpStatus: 429,
        latencyMs: 2,
        ttftMs: null,
        usage: {
          inputTokens: scenario.inputTokens,
          outputTokens: 0,
          cachedInputTokens: 0,
          reasoningTokens: 0,
          totalTokens: scenario.inputTokens,
          estimated: true,
        },
        cost: {
          inputUsd: 0,
          outputUsd: 0,
          cachedInputUsd: 0,
          cacheSavingsUsd: 0,
          totalUsd: 0,
          modelMatched: scenario.model,
        },
        promptBreakdown: scenario.promptBreakdown,
        fingerprint,
        toolCalls: [],
        alerts: decision.alerts,
        blockReason: decision.reason,
        savedUsd: decision.estimatedSavedUsd ?? 0,
        requestPreview: body,
      };
      this.store.addTrace(record);
      this.store.emit('breaker', this.breaker.getState());
      return;
    }

    const jitter = 0.85 + Math.random() * 0.3;
    const inputTokens = Math.round(scenario.inputTokens * (scenario.fingerprintSeed ? 1 : jitter));
    const cachedInputTokens = Math.min(inputTokens, Math.round(scenario.cachedInputTokens * (scenario.fingerprintSeed ? 1 : jitter)));
    const outputTokens = Math.round(scenario.outputTokens * jitter);
    const usage = {
      inputTokens,
      outputTokens,
      cachedInputTokens,
      reasoningTokens: scenario.model === 'o4-mini' ? Math.round(outputTokens * 0.55) : 0,
      totalTokens: inputTokens + outputTokens,
      estimated: false,
    };
    const cost = calculateCost(scenario.model, usage);
    const bloatAlerts = this.breaker.evaluateContextBloat(scenario.sessionId, inputTokens);

    const pbBase = scenario.promptBreakdown;
    const pbSum = Math.max(
      1,
      pbBase.systemTokens + pbBase.toolsTokens + pbBase.historyTokens + pbBase.latestUserTokens,
    );
    const scale = inputTokens / pbSum;
    const systemTokens = Math.round(pbBase.systemTokens * scale);
    const toolsTokens = Math.round(pbBase.toolsTokens * scale);
    const historyTokens = Math.round(pbBase.historyTokens * scale);
    const latestUserTokens = Math.max(0, inputTokens - systemTokens - toolsTokens - historyTokens);

    const record: TraceRecord = {
      id,
      timestamp: isoTs,
      provider: scenario.provider,
      model: scenario.model,
      endpoint: scenario.endpoint,
      method: 'POST',
      sessionId: scenario.sessionId,
      project: scenario.project,
      streaming: scenario.streaming,
      status: 'ok',
      httpStatus: 200,
      latencyMs: Math.round(scenario.latencyMs * jitter),
      ttftMs: scenario.ttftMs ? Math.round(scenario.ttftMs * jitter) : null,
      usage,
      cost,
      promptBreakdown: {
        systemTokens,
        toolsTokens,
        historyTokens,
        latestUserTokens,
        totalEstimatedTokens: inputTokens,
        toolCount: pbBase.toolCount,
      },
      fingerprint,
      toolCalls: scenario.toolCalls,
      alerts: [...decision.alerts, ...bloatAlerts],
      requestPreview: body,
      responsePreview: scenario.responsePreview,
    };
    this.store.addTrace(record);
  }
}
