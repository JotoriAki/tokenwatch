# Changelog

All notable changes to TokenWatch are documented in this file.

## [0.1.0] - 2026-12-30

### Added
- Transparent zero-runtime-dependency streaming proxy for **OpenAI**, **Anthropic**, and **Google Gemini** (`src/proxy/`).
- Incremental SSE stream parser measuring **TTFT**, tool calls, token usage, and prompt-cache savings.
- **Cost Firewall & Circuit Breaker** with daily/hourly/session USD caps, hard-block (`HTTP 429`) vs warn-only mode, runaway loop fingerprinting, and context bloat/spike alerts.
- Local JSONL trace persistence (`~/.tokenwatch/traces.jsonl`) and config persistence (`~/.tokenwatch/config.json`).
- Built-in `--demo` multi-agent simulator with realistic context bloat and runaway-loop scenarios.
- Real-time React + Vite observability dashboard with Overview charts, Live Traces filter table, slide-over Trace Inspector Drawer, Guardrails editor, Quick Setup guide, and dark/light theme toggle.
- CLI (`tokenwatch`, `tokenwatch stats`, `tokenwatch pricing`) and comprehensive Vitest unit + integration test suite.
