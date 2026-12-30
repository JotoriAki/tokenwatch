import type { Provider, TraceRecord } from '../types';

export function formatUsd(amount: number): string {
  if (!Number.isFinite(amount) || amount === 0) return '$0.00';
  if (amount < 0.001) return `$${amount.toFixed(5)}`;
  if (amount < 0.01) return `$${amount.toFixed(4)}`;
  if (amount < 1) return `$${amount.toFixed(3)}`;
  return `$${amount.toFixed(2)}`;
}

export function formatTokens(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function formatLatency(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms <= 0) return '—';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

export function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return iso;
  }
}

export function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

export function providerLabel(provider: Provider): string {
  if (provider === 'anthropic') return 'Anthropic';
  if (provider === 'openai') return 'OpenAI';
  if (provider === 'gemini') return 'Gemini';
  return 'Unknown';
}

export function shortAlertLabel(code: string): string {
  switch (code) {
    case 'loop_detected':
      return 'LOOP';
    case 'context_bloat':
      return 'BLOAT';
    case 'context_spike':
      return 'SPIKE';
    case 'daily_budget':
    case 'hourly_budget':
    case 'session_budget':
    case 'budget_exceeded':
      return 'BUDGET';
    case 'breaker_tripped':
      return 'BLOCKED';
    case 'max_tokens_exceeded':
      return 'MAX TOK';
    default:
      return code.toUpperCase();
  }
}

export function buildCurlSnippet(trace: TraceRecord, baseUrl: string): string {
  const cleanEndpoint = trace.endpoint.startsWith('/') ? trace.endpoint : `/${trace.endpoint}`;
  const url = `${baseUrl}/${trace.provider === 'unknown' ? 'openai' : trace.provider}${cleanEndpoint}`;
  const authHeader =
    trace.provider === 'anthropic'
      ? `-H "x-api-key: $ANTHROPIC_API_KEY" \\\n  -H "anthropic-version: 2023-06-01"`
      : trace.provider === 'gemini'
        ? `-H "x-goog-api-key: $GEMINI_API_KEY"`
        : `-H "Authorization: Bearer $OPENAI_API_KEY"`;

  const body = JSON.stringify(trace.requestPreview ?? { model: trace.model, messages: [] }, null, 2)
    .replace(/'/g, `'\\''`);

  return `curl -X ${trace.method || 'POST'} "${url}" \\
  -H "Content-Type: application/json" \\
  ${authHeader} \\
  -H "X-TokenWatch-Session: ${trace.sessionId}" \\
  -d '${body}'`;
}
