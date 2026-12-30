import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { TraceStore } from '../core/store.js';
import type { GuardrailConfig } from '../core/types.js';
import { TOKENWATCH_VERSION } from '../proxy/api-routes.js';
import { createTokenWatchServer } from '../proxy/server.js';
import {
  printHelp,
  printPricingTable,
  printStartupBanner,
  printStatsReport,
  printTraceLine,
} from './terminal-ui.js';

async function isRunningAsSea(): Promise<boolean> {
  try {
    const sea = await import('node:sea');
    return typeof sea.isSea === 'function' && sea.isSea();
  } catch {
    return false;
  }
}

function openBrowser(url: string): void {
  try {
    let command: string;
    let args: string[];
    if (process.platform === 'win32') {
      command = 'cmd';
      args = ['/c', 'start', '', url];
    } else if (process.platform === 'darwin') {
      command = 'open';
      args = [url];
    } else {
      command = 'xdg-open';
      args = [url];
    }
    const child = spawn(command, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.on('error', () => {
      // Ignore browser launch failures (e.g. headless environments)
    });
    child.unref();
  } catch {
    // Non-fatal
  }
}

function parseOptionalNumber(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Invalid numeric value: "${raw}"`);
  }
  return n;
}

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      port: { type: 'string', short: 'p' },
      host: { type: 'string', short: 'H' },
      'daily-budget': { type: 'string' },
      'hourly-budget': { type: 'string' },
      'session-budget': { type: 'string' },
      'warn-only': { type: 'boolean', default: false },
      demo: { type: 'boolean', default: false },
      open: { type: 'boolean', default: false },
      'no-open': { type: 'boolean', default: false },
      'data-dir': { type: 'string' },
      'no-persist': { type: 'boolean', default: false },
      quiet: { type: 'boolean', short: 'q', default: false },
      version: { type: 'boolean', short: 'v', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.version) {
    process.stdout.write(`tokenwatch v${TOKENWATCH_VERSION}\n`);
    return;
  }

  if (values.help) {
    printHelp();
    return;
  }

  const command = positionals[0] ?? 'start';

  if (command === 'pricing') {
    printPricingTable();
    return;
  }

  if (command === 'stats') {
    const store = new TraceStore({
      dataDir: values['data-dir'],
      persist: true,
    });
    printStatsReport(store.getStats(), store.getDataDir());
    return;
  }

  if (command !== 'start') {
    process.stderr.write(`Unknown command "${command}". Run "tokenwatch --help" for usage.\n`);
    process.exitCode = 1;
    return;
  }

  const runningAsSea = await isRunningAsSea();

  const port = values.port !== undefined ? Number(values.port) : 4318;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid port "${values.port}". Expected 0-65535.`);
  }

  const guardrails: Partial<GuardrailConfig> = {};
  const daily = parseOptionalNumber(values['daily-budget']);
  const hourly = parseOptionalNumber(values['hourly-budget']);
  const session = parseOptionalNumber(values['session-budget']);
  if (daily !== undefined) guardrails.dailyBudgetUsd = daily;
  if (hourly !== undefined) guardrails.hourlyBudgetUsd = hourly;
  if (session !== undefined) guardrails.sessionBudgetUsd = session;
  if (values['warn-only']) guardrails.mode = 'warn';

  const persist = !values['no-persist'];
  const instance = createTokenWatchServer({
    port,
    host: values.host ?? '127.0.0.1',
    dataDir: values['data-dir'],
    persist,
    demo: values.demo,
    autoPortFallback: runningAsSea && values.port === undefined,
    guardrails,
    onTrace: values.quiet ? undefined : (trace) => printTraceLine(trace),
  });

  const bound = await instance.listen();

  printStartupBanner({
    url: bound.url,
    guardrails: instance.breaker.getConfig(),
    demo: Boolean(values.demo),
    dataDir: instance.store.getDataDir(),
    persist,
  });

  if (values.open || (runningAsSea && !values['no-open'])) {
    openBrowser(bound.url);
  }

  const shutdown = async () => {
    process.stdout.write('\n  Shutting down TokenWatch...\n');
    await instance.close();
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}
