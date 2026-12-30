<div align="center">

# TokenWatch

**Local-first LLM cost firewall, runaway-loop circuit breaker & live trace inspector for AI coding agents.**

Stop waking up to surprise API bills from stuck agent loops or bloated MCP tool schemas.  
One command starts a zero-dependency streaming proxy + real-time observability dashboard on `localhost`.

[![CI](https://github.com/JotoriAki/tokenwatch/actions/workflows/ci.yml/badge.svg)](https://github.com/JotoriAki/tokenwatch/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/JotoriAki/tokenwatch?style=flat-square&color=22d3ee)](https://github.com/JotoriAki/tokenwatch/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-22d3ee?style=flat-square)](./LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D20-339933?style=flat-square)](https://nodejs.org)
[![Runtime Deps](https://img.shields.io/badge/runtime%20deps-0-10b981?style=flat-square)](#why-tokenwatch)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-a78bfa?style=flat-square)](./CONTRIBUTING.md)

</div>

---

## Why TokenWatch?

When you run AI coding agents (**Claude Code**, **Codex CLI**, **Cursor**, **Aider**, or custom SDK agents), a single stuck retry loop or 35 verbose MCP tool schemas can quietly burn **$10–$50 in minutes**.

**TokenWatch** sits locally between your agent and **OpenAI**, **Anthropic**, or **Google Gemini** — with **zero cloud accounts, zero telemetry, and zero native dependencies**:

- **Hard Cost Firewall (HTTP 429)** — Enforce daily, hourly, and per-session USD caps before requests ever reach upstream APIs.
- **Runaway Loop Circuit Breaker** — Automatically fingerprints prompts (normalizing UUIDs & timestamps) and trips when an agent repeats the same failing call `N` times inside a sliding window.
- **Prompt Context Breakdown** — Visually see exactly how many tokens go to *System Prompt*, *Tool Schemas*, *Conversation History*, and *Latest Prompt*.
- **Context Bloat & Spike Alerts** — Instant warnings when prompts cross your token threshold or jump >2.5x between turns.
- **Prompt Cache Savings Tracking** — Calculates real cached-input discounts and money saved across OpenAI, Anthropic, and Gemini.
- **Transparent SSE Streaming** — Passes streaming tokens straight through while measuring **TTFT** (time to first token) and parsing usage incrementally.
- **Secrets Never Touched** — API keys (`Authorization`, `x-api-key`, `x-goog-api-key`, `?key=`) are forwarded directly upstream and never written to disk, logs, or cURL exports.

---

## Architecture

```mermaid
flowchart LR
    A["AI Agent / SDK<br/>(Claude Code, Codex, OpenAI, Gemini)"] -->|OPENAI / ANTHROPIC / GEMINI_BASE_URL| P["TokenWatch Proxy<br/>(127.0.0.1:4318)"]
    P --> CB["Pre-Flight Circuit Breaker<br/>Budget Caps + Loop Fingerprints"]
    CB -->|Allowed| UP["Upstream Provider API<br/>OpenAI · Anthropic · Gemini"]
    CB -->|Blocked: HTTP 429| A
    UP -->|SSE / JSON Stream| P
    P --> ST["Local JSONL Store<br/>(~/.tokenwatch/traces.jsonl)"]
    P -->|Live SSE Events| UI["Web Dashboard<br/>Overview · Traces · Guardrails"]
```

---

## Quickstart

### Download Standalone Executable (No Node.js Required)

Grab the single-file binary for your OS from [GitHub Releases](https://github.com/JotoriAki/tokenwatch/releases/latest) (`tokenwatch-win-x64.exe`, `tokenwatch-macos-arm64`, `tokenwatch-linux-x64`):

- **Windows:** Double-click **`tokenwatch-win-x64.exe`** — it starts the local proxy and automatically opens your browser to the dashboard (or run `.\tokenwatch-win-x64.exe --demo` in PowerShell).  
  *(If Windows SmartScreen prompts on first launch for an unsigned open-source binary, click **More info → Run anyway**.)*
- **macOS / Linux:**
  ```bash
  chmod +x tokenwatch-*
  ./tokenwatch-* --demo
  ```

### Run from Source (Try the Live Demo in 10 Seconds)

Clone, build, and launch with simulated multi-agent traffic (including a live context bloat alert and a runaway loop that trips the circuit breaker):

```bash
git clone https://github.com/JotoriAki/tokenwatch.git
cd tokenwatch
npm install
npm run build
npm start -- --demo
```

Open **http://127.0.0.1:4318** in your browser.

### Point Your Agents or SDKs at TokenWatch

```bash
# Bash / Zsh
export OPENAI_BASE_URL="http://127.0.0.1:4318/openai/v1"
export ANTHROPIC_BASE_URL="http://127.0.0.1:4318/anthropic"
export GEMINI_BASE_URL="http://127.0.0.1:4318/gemini"
```

```powershell
# Windows PowerShell
$env:OPENAI_BASE_URL="http://127.0.0.1:4318/openai/v1"
$env:ANTHROPIC_BASE_URL="http://127.0.0.1:4318/anthropic"
$env:GEMINI_BASE_URL="http://127.0.0.1:4318/gemini"
```

**Claude Code:**
```bash
ANTHROPIC_BASE_URL="http://127.0.0.1:4318/anthropic" claude
```

**OpenAI SDK (Node.js / TypeScript):**
```ts
import OpenAI from 'openai';

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  baseURL: 'http://127.0.0.1:4318/openai/v1',
  defaultHeaders: {
    'X-TokenWatch-Session': 'feature-auth-refactor',
    'X-TokenWatch-Project': 'my-app',
  },
});
```

---

## CLI Usage

```bash
tokenwatch [start] [options]
tokenwatch stats [--data-dir <path>]
tokenwatch pricing
```

| Flag | Default | Description |
| :--- | :--- | :--- |
| `-p, --port <port>` | `4318` | Proxy & dashboard listening port |
| `-H, --host <host>` | `127.0.0.1` | Bind host |
| `--daily-budget <usd>` | `25` | Daily hard spend cap in USD |
| `--hourly-budget <usd>` | `10` | Rolling 60-minute spend cap in USD |
| `--session-budget <usd>` | `5` | Per-session hard spend cap in USD |
| `--warn-only` | `false` | Warn via headers/alerts instead of blocking with HTTP 429 |
| `--demo` | `false` | Seed and stream simulated multi-agent traces |
| `--open` | `false` | Automatically open the dashboard in your browser |
| `--no-open` | `false` | Disable auto-opening the browser in standalone `.exe` mode |
| `--data-dir <path>` | `~/.tokenwatch` | Local JSONL trace & config directory |
| `--no-persist` | `false` | Keep all traces in memory only |
| `-q, --quiet` | `false` | Suppress live per-request terminal logs |

---

## REST & Live SSE API

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/_tokenwatch/api/health` | Health status, version, uptime, and demo state |
| `GET` | `/_tokenwatch/api/stats` | Aggregated spend, savings, model/session breakdowns, and timeseries |
| `GET` | `/_tokenwatch/api/traces` | Filterable trace list (`provider`, `status`, `sessionId`, `search`, `alertsOnly`) |
| `GET` | `/_tokenwatch/api/traces/:id` | Full trace record including prompt breakdown and redacted previews |
| `DELETE` | `/_tokenwatch/api/traces` | Clear stored traces and reset session tracking |
| `GET` / `PUT` | `/_tokenwatch/api/guardrails` | Read or live-update firewall budgets, loop detector, and mode |
| `POST` | `/_tokenwatch/api/guardrails/reset` | Reset a tripped circuit breaker |
| `POST` | `/_tokenwatch/api/demo/start` | Start live multi-agent simulation |
| `POST` | `/_tokenwatch/api/demo/stop` | Stop live multi-agent simulation |
| `GET` | `/_tokenwatch/api/events` | Real-time SSE stream (`snapshot`, `trace`, `stats`, `breaker`, `config`) |

---

## Security & Privacy

- **100% Local-First**: Runs strictly on `127.0.0.1` by default. No external analytics, no cloud sync, no accounts.
- **Zero Secret Storage**: Upstream auth headers (`Authorization`, `x-api-key`, `x-goog-api-key`) and URL query keys (`?key=`) are never persisted in `traces.jsonl`, memory previews, or exported cURL commands.
- **Payload Redaction**: Nested JSON fields matching secret/key patterns and bearer strings are automatically replaced with `[REDACTED]`.
- **Safe Static Serving**: Path traversal checks guard all dashboard static assets.

See [SECURITY.md](./SECURITY.md) for responsible disclosure.

---

## Development

```bash
npm run typecheck   # Strict TypeScript check for server & web dashboard
npm test            # Run Vitest unit + real HTTP proxy integration suites
npm run build       # Compile TypeScript server & Vite React dashboard
npm run build:exe   # Package single standalone binary (release/tokenwatch-*.exe)
```

---

## Roadmap

- [ ] Request replay & diffing directly inside the Trace Inspector drawer
- [ ] Optional desktop notifications when the circuit breaker trips
- [ ] MCP server tool-call cost attribution & schema bloat advisor
- [ ] Custom pricing profiles loaded from `tokenwatch.config.json`
- [ ] Export session reports as CSV / Markdown

---

## License

[MIT](./LICENSE) © 2026 TokenWatch Contributors
