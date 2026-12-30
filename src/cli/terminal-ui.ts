import type { GuardrailConfig, StatsSummary, TraceRecord } from '../core/types.js';
import { MODEL_PRICING } from '../core/pricing.js';

const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const GREEN = '\x1b[32m';
const CYAN = '\x1b[36m';
const YELLOW = '\x1b[33m';
const RED = '\x1b[31m';
const MAGENTA = '\x1b[35m';

function useColor(): boolean {
  return Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
}

function c(code: string, text: string): string {
  return useColor() ? `${code}${text}${RESET}` : text;
}

export function formatUsd(amount: number): string {
  if (amount === 0) return '$0.00';
  if (amount < 0.01) return `$${amount.toFixed(4)}`;
  return `$${amount.toFixed(3)}`;
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function printStartupBanner(params: {
  url: string;
  guardrails: GuardrailConfig;
  demo: boolean;
  dataDir: string;
  persist: boolean;
}): void {
  const { url, guardrails, demo, dataDir, persist } = params;
  const modeLabel =
    guardrails.mode === 'block'
      ? c(RED, 'HARD BLOCK (HTTP 429)')
      : c(YELLOW, 'WARN ONLY');

  const lines = [
    '',
    c(BOLD + CYAN, '  TokenWatch') + c(DIM, ' — Local LLM Cost Firewall & Trace Inspector'),
    c(DIM, '  ────────────────────────────────────────────────────────────'),
    `  ${c(BOLD, 'Dashboard:')}   ${c(GREEN, url)}${demo ? c(MAGENTA, '  [DEMO MODE]') : ''}`,
    `  ${c(BOLD, 'Storage:')}     ${persist ? c(DIM, dataDir) : c(DIM, 'in-memory (--no-persist)')}`,
    '',
    `  ${c(BOLD, 'Point your AI agent or SDK at TokenWatch:')}`,
    `    ${c(DIM, 'OpenAI / Codex:')}       ${c(CYAN, `OPENAI_BASE_URL=${url}/openai/v1`)}`,
    `    ${c(DIM, 'Anthropic / Claude:')}   ${c(CYAN, `ANTHROPIC_BASE_URL=${url}/anthropic`)}`,
    `    ${c(DIM, 'Google Gemini:')}        ${c(CYAN, `GEMINI_BASE_URL=${url}/gemini`)}`,
    '',
    `  ${c(BOLD, 'Active Guardrails:')}  ${modeLabel}`,
    `    Daily cap: ${c(BOLD, guardrails.dailyBudgetUsd ? `$${guardrails.dailyBudgetUsd}` : 'off')}  |  Session cap: ${c(BOLD, guardrails.sessionBudgetUsd ? `$${guardrails.sessionBudgetUsd}` : 'off')}  |  Loop breaker: ${c(BOLD, guardrails.loopDetectionEnabled ? `${guardrails.loopThreshold}x / ${guardrails.loopWindowSeconds}s` : 'off')}`,
    c(DIM, '  ────────────────────────────────────────────────────────────'),
    c(DIM, '  Press Ctrl+C to stop.\n'),
  ];

  process.stdout.write(lines.join('\n') + '\n');
}

export function printTraceLine(trace: TraceRecord): void {
  const time = trace.timestamp.slice(11, 19);
  const statusTag =
    trace.status === 'blocked'
      ? c(RED + BOLD, 'BLOCK')
      : trace.status === 'error'
        ? c(RED, 'ERROR')
        : c(GREEN, '  OK ');

  const provColor =
    trace.provider === 'anthropic'
      ? MAGENTA
      : trace.provider === 'openai'
        ? CYAN
        : trace.provider === 'gemini'
          ? YELLOW
          : DIM;

  const prov = c(provColor, trace.provider.padEnd(9));
  const model = trace.model.slice(0, 24).padEnd(24);
  const tokens = `${formatTokens(trace.usage.inputTokens)}→${formatTokens(trace.usage.outputTokens)}`.padEnd(13);
  const cost =
    trace.status === 'blocked'
      ? c(GREEN, `saved ${formatUsd(trace.savedUsd ?? 0)}`)
      : formatUsd(trace.cost.totalUsd).padEnd(8);
  const latency = `${trace.latencyMs}ms`.padEnd(7);
  const alertTag =
    trace.alerts.length > 0 ? c(YELLOW, ` [${trace.alerts.map((a) => a.code).join(',')}]`) : '';

  process.stdout.write(
    `  ${c(DIM, time)}  ${statusTag}  ${prov}  ${model}  ${tokens}  ${cost}  ${c(DIM, latency)}${alertTag}\n`,
  );
}

export function printStatsReport(stats: StatsSummary, dataDir: string): void {
  const lines = [
    '',
    c(BOLD + CYAN, '  TokenWatch Spend Summary') + c(DIM, ` (${dataDir})`),
    c(DIM, '  ────────────────────────────────────────────────────────────'),
    `  Total spend:      ${c(BOLD, formatUsd(stats.totalSpendUsd))}  (today: ${formatUsd(stats.todaySpendUsd)}, last 1h: ${formatUsd(stats.hourSpendUsd)})`,
    `  Total saved:      ${c(GREEN + BOLD, formatUsd(stats.totalSavedUsd))}  (cache: ${formatUsd(stats.cacheSavingsUsd)}, blocked: ${formatUsd(stats.blockedSavingsUsd)})`,
    `  Requests:         ${stats.totalRequests}  (blocked: ${stats.blockedRequests}, errors: ${stats.errorRequests})`,
    `  Tokens:           ${formatTokens(stats.totalInputTokens)} in / ${formatTokens(stats.totalOutputTokens)} out  (cache hit: ${stats.cacheHitRate}%)`,
    `  Avg latency:      ${stats.avgLatencyMs}ms${stats.avgTtftMs ? `  (TTFT: ${stats.avgTtftMs}ms)` : ''}`,
    '',
  ];

  if (stats.byModel.length > 0) {
    lines.push(c(BOLD, '  Top Models:'));
    for (const m of stats.byModel.slice(0, 8)) {
      lines.push(
        `    ${m.model.padEnd(28)} ${String(m.requests).padStart(4)} reqs   ${formatUsd(m.spendUsd).padStart(9)}`,
      );
    }
    lines.push('');
  } else {
    lines.push(c(DIM, '  No traces recorded yet. Run `tokenwatch --demo` to try it live.\n'));
  }

  process.stdout.write(lines.join('\n') + '\n');
}

export function printPricingTable(): void {
  const lines = [
    '',
    c(BOLD + CYAN, '  TokenWatch Model Pricing') + c(DIM, ' (USD per 1M tokens)'),
    c(DIM, '  ────────────────────────────────────────────────────────────'),
    `  ${c(BOLD, 'Model'.padEnd(24))}${c(BOLD, 'Input'.padStart(10))}${c(BOLD, 'Cached'.padStart(10))}${c(BOLD, 'Output'.padStart(10))}`,
  ];
  for (const [model, p] of Object.entries(MODEL_PRICING)) {
    lines.push(
      `  ${model.padEnd(24)}${('$' + p.input.toFixed(3)).padStart(10)}${('$' + p.cachedInput.toFixed(3)).padStart(10)}${('$' + p.output.toFixed(2)).padStart(10)}`,
    );
  }
  lines.push('');
  process.stdout.write(lines.join('\n') + '\n');
}

export function printHelp(): void {
  process.stdout.write(`
TokenWatch — Local LLM Cost Firewall & Live Trace Inspector

Usage:
  tokenwatch [start] [options]
  tokenwatch stats [--data-dir <path>]
  tokenwatch pricing

Options:
  -p, --port <port>              Proxy & dashboard port (default: 4318)
  -H, --host <host>              Bind host (default: 127.0.0.1)
      --daily-budget <usd>       Daily hard spend cap in USD (default: 25)
      --hourly-budget <usd>      Hourly hard spend cap in USD (default: 10)
      --session-budget <usd>     Per-session hard spend cap in USD (default: 5)
      --warn-only                Log warnings instead of blocking with HTTP 429
      --demo                     Start with live simulated multi-agent traces
      --open                     Automatically open the dashboard in your browser
      --no-open                  Do not auto-open browser (standalone exe mode)
      --data-dir <path>          Directory for JSONL trace storage (default: ~/.tokenwatch)
      --no-persist               Keep traces in memory only
  -q, --quiet                    Suppress per-request stdout logs
  -v, --version                  Print version and exit
  -h, --help                     Show this help message

Examples:
  tokenwatch --demo
  tokenwatch --port 4318 --daily-budget 15 --session-budget 3
  tokenwatch stats
`);
}
