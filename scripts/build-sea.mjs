import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as esbuild } from 'esbuild';
import { inject } from 'postject';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const webDistDir = path.join(rootDir, 'dist', 'web');
const workDir = path.join(rootDir, '.sea-build');

const MIME_TYPES = {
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

function defaultOutputPath() {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  if (process.platform === 'win32') {
    return path.join(rootDir, 'release', `tokenwatch-win-${arch}.exe`);
  }
  if (process.platform === 'darwin') {
    return path.join(rootDir, 'release', `tokenwatch-macos-${arch}`);
  }
  return path.join(rootDir, 'release', `tokenwatch-linux-${arch}`);
}

function parseOutFlag(argv) {
  const idx = argv.indexOf('--out');
  if (idx >= 0 && argv[idx + 1]) {
    return path.resolve(rootDir, argv[idx + 1]);
  }
  return defaultOutputPath();
}

function collectFiles(dir, baseDir = dir) {
  const out = {};
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      Object.assign(out, collectFiles(full, baseDir));
    } else if (entry.isFile()) {
      const rel = '/' + path.relative(baseDir, full).replace(/\\/g, '/');
      const ext = path.extname(entry.name).toLowerCase();
      out[rel] = {
        contentType: MIME_TYPES[ext] ?? 'application/octet-stream',
        base64: fs.readFileSync(full).toString('base64'),
      };
    }
  }
  return out;
}

async function main() {
  const outPath = parseOutFlag(process.argv.slice(2));
  const indexHtml = path.join(webDistDir, 'index.html');
  if (!fs.existsSync(indexHtml)) {
    throw new Error('dist/web/index.html not found. Run `npm run build` first.');
  }

  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });

  console.log('1/5 Embedding dashboard assets from dist/web/...');
  const assets = collectFiles(webDistDir);
  const assetCount = Object.keys(assets).length;
  console.log(`    Embedded ${assetCount} asset file(s).`);

  const seaEntryPath = path.join(workDir, 'sea-entry.ts');
  const seaEntrySource = `import { setEmbeddedWebAssets } from '../src/proxy/embedded-web.js';
import { runCli } from '../src/cli/index.js';

const EMBEDDED_ASSETS = ${JSON.stringify(assets)};
setEmbeddedWebAssets(EMBEDDED_ASSETS);

runCli(process.argv.slice(2)).catch((err) => {
  const message = err instanceof Error ? (err.stack ?? err.message) : String(err);
  process.stderr.write(\`TokenWatch fatal error:\\n\${message}\\n\`);
  process.exitCode = 1;
});
`;
  fs.writeFileSync(seaEntryPath, seaEntrySource, 'utf8');

  console.log('2/5 Bundling single CJS script with esbuild...');
  const bundlePath = path.join(workDir, 'tokenwatch.cjs');
  await esbuild({
    entryPoints: [seaEntryPath],
    outfile: bundlePath,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    minify: true,
    external: ['node:sea'],
  });

  console.log('3/5 Generating Node.js SEA preparation blob...');
  const blobPath = path.join(workDir, 'sea-prep.blob');
  const seaConfigPath = path.join(workDir, 'sea-config.json');
  fs.writeFileSync(
    seaConfigPath,
    JSON.stringify(
      {
        main: bundlePath,
        output: blobPath,
        disableExperimentalSEAWarning: true,
        useCodeCache: false,
      },
      null,
      2,
    ),
    'utf8',
  );
  execFileSync(process.execPath, ['--experimental-sea-config', seaConfigPath], {
    stdio: 'inherit',
  });

  console.log(`4/5 Copying Node binary & injecting SEA blob -> ${path.relative(rootDir, outPath)}...`);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.copyFileSync(process.execPath, outPath);

  if (process.platform === 'darwin') {
    execFileSync('codesign', ['--remove-signature', outPath], { stdio: 'inherit' });
  }

  const blobData = fs.readFileSync(blobPath);
  const injectOptions = {
    sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
    overwrite: true,
  };
  if (process.platform === 'darwin') {
    injectOptions.machoSegmentName = 'NODE_SEA';
  }
  await inject(outPath, 'NODE_SEA_BLOB', blobData, injectOptions);

  if (process.platform === 'darwin') {
    execFileSync('codesign', ['--sign', '-', outPath], { stdio: 'inherit' });
  } else if (process.platform !== 'win32') {
    fs.chmodSync(outPath, 0o755);
  }

  console.log('5/5 Cleaning up temporary build artifacts...');
  fs.rmSync(workDir, { recursive: true, force: true });

  const sizeMb = (fs.statSync(outPath).size / (1024 * 1024)).toFixed(1);
  console.log(`\nDone! Built standalone executable: ${outPath} (${sizeMb} MB)`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
