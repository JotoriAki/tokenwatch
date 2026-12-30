import { afterEach, describe, expect, it } from 'vitest';
import { clearEmbeddedWebAssets, setEmbeddedWebAssets } from '../src/proxy/embedded-web.js';
import { createTokenWatchServer, type TokenWatchInstance } from '../src/proxy/server.js';

describe('embedded web assets serving (SEA mode)', () => {
  let tw: TokenWatchInstance | null = null;

  afterEach(async () => {
    clearEmbeddedWebAssets();
    if (tw) {
      await tw.close();
      tw = null;
    }
  });

  it('serves embedded HTML, JS assets, SPA fallback, and 404 for missing extensions', async () => {
    setEmbeddedWebAssets({
      '/index.html': {
        contentType: 'text/html; charset=utf-8',
        base64: Buffer.from('<!doctype html><html><title>TokenWatch Embedded</title></html>').toString('base64'),
      },
      '/assets/app.js': {
        contentType: 'application/javascript; charset=utf-8',
        base64: Buffer.from('console.log("embedded");').toString('base64'),
      },
    });

    tw = createTokenWatchServer({ port: 0, host: '127.0.0.1', persist: false });
    const bound = await tw.listen();

    const homeRes = await fetch(`${bound.url}/`);
    expect(homeRes.status).toBe(200);
    expect(homeRes.headers.get('content-type')).toContain('text/html');
    expect(await homeRes.text()).toContain('TokenWatch Embedded');

    const jsRes = await fetch(`${bound.url}/assets/app.js`);
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get('content-type')).toContain('application/javascript');
    expect(await jsRes.text()).toBe('console.log("embedded");');

    const missingRes = await fetch(`${bound.url}/assets/missing.js`);
    expect(missingRes.status).toBe(404);

    const spaRes = await fetch(`${bound.url}/_tokenwatch/overview`);
    expect(spaRes.status).toBe(200);
    expect(await spaRes.text()).toContain('TokenWatch Embedded');

    clearEmbeddedWebAssets();
  });
});
