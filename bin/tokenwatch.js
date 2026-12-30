#!/usr/bin/env node
import { runCli } from '../dist/cli/index.js';

runCli().catch((err) => {
  const message = err instanceof Error ? err.stack ?? err.message : String(err);
  process.stderr.write(`TokenWatch fatal error:\n${message}\n`);
  process.exitCode = 1;
});
