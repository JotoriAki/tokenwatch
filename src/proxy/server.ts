import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CircuitBreaker } from '../core/circuit-breaker.js';
import { DemoSimulator } from '../core/demo-simulator.js';
import { TraceStore } from '../core/store.js';
import type { TokenWatchServerOptions } from '../core/types.js';
import { handleApiRoute } from './api-routes.js';
import { handleProxyRequest } from './forwarder.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.map': 'application/json',
};

const PROXY_PATH_PREFIXES = [
  '/v1/',
  '/v1beta/',
  '/openai/',
  '/anthropic/',
  '/gemini/',
];

function isProxyPath(pathname: string): boolean {
  return (
    PROXY_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix)) ||
    pathname === '/openai' ||
    pathname === '/anthropic' ||
    pathname === '/gemini'
  );
}

function resolveWebDistDir(): string {
  // Works whether running from dist/proxy/server.js or src/proxy/server.ts (tsx)
  const candidates = [
    path.resolve(__dirname, '../web'),
    path.resolve(__dirname, '../../dist/web'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return candidates[0];
}

function serveStaticFile(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  webDir: string,
): void {
  const indexPath = path.join(webDir, 'index.html');
  if (!fs.existsSync(indexPath)) {
    const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>TokenWatch</title>
<style>body{font-family:system-ui,sans-serif;background:#09090b;color:#fafafa;padding:48px;max-width:680px;margin:0 auto;line-height:1.6}code{background:#18181b;padding:2px 6px;border-radius:4px;border:1px solid #27272a}</style>
</head>
<body>
  <h1>TokenWatch proxy is running</h1>
  <p>The web dashboard assets have not been built yet. Run <code>npm run build:web</code> and refresh this page.</p>
  <p>REST API health check: <code>/_tokenwatch/api/health</code></p>
</body>
</html>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
    return;
  }

  let relPath = pathname === '/' ? '/index.html' : pathname;
  try {
    relPath = decodeURIComponent(relPath);
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  const resolved = path.resolve(webDir, `.${relPath}`);
  const normalizedWebDir = path.resolve(webDir) + path.sep;
  const isInside = resolved.startsWith(normalizedWebDir) || resolved === path.resolve(webDir);

  if (!isInside) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  const targetFile =
    fs.existsSync(resolved) && fs.statSync(resolved).isFile() ? resolved : indexPath;

  // Never serve SPA fallback for missing assets with extensions like .js/.css
  if (targetFile === indexPath && pathname !== '/' && !pathname.startsWith('/_tokenwatch') && path.extname(pathname)) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }

  const ext = path.extname(targetFile).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const cacheControl =
    targetFile === indexPath ? 'no-cache' : 'public, max-age=31536000, immutable';

  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
  });

  if ((req.method ?? 'GET').toUpperCase() === 'HEAD') {
    res.end();
    return;
  }

  fs.createReadStream(targetFile).pipe(res);
}

export interface TokenWatchInstance {
  server: http.Server;
  store: TraceStore;
  breaker: CircuitBreaker;
  simulator: DemoSimulator;
  listen: () => Promise<{ host: string; port: number; url: string }>;
  close: () => Promise<void>;
  getPort: () => number;
  getUrl: () => string;
}

export function createTokenWatchServer(
  options: TokenWatchServerOptions = {},
): TokenWatchInstance {
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 4318;
  const startedAtMs = Date.now();
  const webDir = resolveWebDistDir();

  const store = new TraceStore({
    dataDir: options.dataDir,
    persist: options.persist ?? true,
    maxTraces: options.maxTraces ?? 2000,
  });

  const initialGuardrails = {
    ...store.getSavedConfig(),
    ...(options.guardrails ?? {}),
  };
  const breaker = new CircuitBreaker(initialGuardrails, options.customPricing);
  const simulator = new DemoSimulator(store, breaker);

  if (options.onTrace) {
    store.on('trace', options.onTrace);
  }

  let activePort = requestedPort;
  const getBindUrl = () => `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${activePort}`;

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? '/', getBindUrl());

    try {
      // 1. Internal REST / SSE dashboard API
      const handledApi = await handleApiRoute(req, res, reqUrl, {
        store,
        breaker,
        simulator,
        startedAtMs,
        getBindUrl,
      });
      if (handledApi) return;

      // 2. Transparent LLM proxy routes
      if (isProxyPath(reqUrl.pathname)) {
        await handleProxyRequest(req, res, reqUrl, {
          store,
          breaker,
          upstreams: options.upstreams,
          customPricing: options.customPricing,
          requestTimeoutMs: options.requestTimeoutMs,
        });
        return;
      }

      // 3. Static web dashboard
      serveStaticFile(req, res, reqUrl.pathname, webDir);
    } catch (err) {
      if (!res.headersSent) {
        const message = err instanceof Error ? err.message : String(err);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: `[TokenWatch] Internal error: ${message}` } }));
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  const listen = () =>
    new Promise<{ host: string; port: number; url: string }>((resolve, reject) => {
      server.once('error', reject);
      server.listen(requestedPort, host, () => {
        server.off('error', reject);
        const addr = server.address() as AddressInfo | null;
        activePort = addr?.port ?? requestedPort;
        if (options.demo) {
          simulator.start();
        }
        resolve({ host, port: activePort, url: getBindUrl() });
      });
    });

  const close = () =>
    new Promise<void>((resolve, reject) => {
      simulator.stop();
      server.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    });

  return {
    server,
    store,
    breaker,
    simulator,
    listen,
    close,
    getPort: () => activePort,
    getUrl: getBindUrl,
  };
}
