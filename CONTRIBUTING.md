# Contributing to TokenWatch

Thanks for helping make AI agent spending transparent and safe!

## Development Setup

```bash
git clone https://github.com/JotoriAki/tokenwatch.git
cd tokenwatch
npm install
npm run typecheck
npm test
npm run build
```

For live development with hot reload:

```bash
# Terminal 1: Proxy + simulated demo traffic on :4318
npm run dev:server

# Terminal 2: Vite React dashboard on :5173
npm run dev:web
```

## Guidelines

1. **Keep zero runtime dependencies** for the backend proxy and CLI whenever built-in Node.js APIs suffice.
2. **Never log or persist secrets** (`authorization`, `x-api-key`, `x-goog-api-key`, `?key=`).
3. **Add tests** for new provider parsers, pricing entries, or guardrail rules inside `tests/`.
4. **Keep PRs focused** — one feature or bug fix per pull request.

## Running Checks Before Opening a PR

```bash
npm run typecheck
npm test
npm run build
```
