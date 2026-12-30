import { describe, expect, it } from 'vitest';
import { CircuitBreaker } from '../src/core/circuit-breaker.js';

describe('CircuitBreaker', () => {
  it('blocks when daily budget is exceeded in block mode and warns in warn mode', () => {
    const breaker = new CircuitBreaker({ mode: 'block', dailyBudgetUsd: 5 });
    const blocked = breaker.evaluatePreFlight({
      provider: 'openai',
      model: 'gpt-4.1',
      sessionId: 's1',
      fingerprint: 'fp1',
      estimatedInputTokens: 1000,
      currentDaySpend: 5.01,
      currentHourSpend: 1,
      currentSessionSpend: 1,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.action).toBe('block');
    expect(blocked.rule).toBe('daily_budget');
    expect(breaker.getState().tripped).toBe(true);

    const warnBreaker = new CircuitBreaker({ mode: 'warn', dailyBudgetUsd: 5 });
    const warned = warnBreaker.evaluatePreFlight({
      provider: 'openai',
      model: 'gpt-4.1',
      sessionId: 's1',
      fingerprint: 'fp1',
      estimatedInputTokens: 1000,
      currentDaySpend: 5.01,
      currentHourSpend: 1,
      currentSessionSpend: 1,
    });
    expect(warned.allowed).toBe(true);
    expect(warned.action).toBe('warn');
    expect(warned.alerts[0].code).toBe('daily_budget');
  });

  it('trips on runaway loop within sliding window and resets cleanly', () => {
    const breaker = new CircuitBreaker({
      mode: 'block',
      loopDetectionEnabled: true,
      loopThreshold: 3,
      loopWindowSeconds: 60,
    });

    const base = {
      provider: 'anthropic' as const,
      model: 'claude-sonnet-4',
      sessionId: 'agent-1',
      fingerprint: 'deadbeefdeadbeef',
      estimatedInputTokens: 5000,
      currentDaySpend: 0,
      currentHourSpend: 0,
      currentSessionSpend: 0,
    };

    expect(breaker.evaluatePreFlight({ ...base, now: 1000 }).allowed).toBe(true);
    expect(breaker.evaluatePreFlight({ ...base, now: 5000 }).allowed).toBe(true);
    const third = breaker.evaluatePreFlight({ ...base, now: 10_000 });
    expect(third.allowed).toBe(false);
    expect(third.rule).toBe('loop_detected');

    // Reset unblocks traffic
    breaker.reset();
    expect(breaker.getState().tripped).toBe(false);
    expect(breaker.evaluatePreFlight({ ...base, now: 12_000 }).allowed).toBe(true);
  });

  it('does not trip when repeated requests fall outside sliding window', () => {
    const breaker = new CircuitBreaker({
      mode: 'block',
      loopDetectionEnabled: true,
      loopThreshold: 3,
      loopWindowSeconds: 30,
    });

    const base = {
      provider: 'openai' as const,
      model: 'gpt-4o',
      sessionId: 's2',
      fingerprint: 'abc123',
      estimatedInputTokens: 2000,
      currentDaySpend: 0,
      currentHourSpend: 0,
      currentSessionSpend: 0,
    };

    expect(breaker.evaluatePreFlight({ ...base, now: 0 }).allowed).toBe(true);
    expect(breaker.evaluatePreFlight({ ...base, now: 40_000 }).allowed).toBe(true);
    expect(breaker.evaluatePreFlight({ ...base, now: 80_000 }).allowed).toBe(true);
  });

  it('flags context bloat and sudden context spikes', () => {
    const breaker = new CircuitBreaker({ contextBloatTokens: 50_000 });
    expect(breaker.evaluateContextBloat('s1', 5000)).toEqual([]);
    const alerts = breaker.evaluateContextBloat('s1', 55_000);
    const codes = alerts.map((a) => a.code);
    expect(codes).toContain('context_bloat');
    expect(codes).toContain('context_spike');
  });
});
