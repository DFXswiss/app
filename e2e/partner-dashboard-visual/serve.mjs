import { build } from 'esbuild';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPreviewRequestHandler } from './preview-server.mjs';

const harnessDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(harnessDir, '../..');
const port = Number(process.env.PARTNER_DASHBOARD_VISUAL_PORT ?? '4173');
const fixturePath = join(harnessDir, 'fixture-responses.json');
const periodInputsPath = join(harnessDir, 'period-inputs.json');
const logoPath = join(root, 'src/static/assets/logo-dark.svg');

if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid preview port');
if (!existsSync(fixturePath)) throw new Error(`Missing synthetic fixture: ${fixturePath}`);
if (!existsSync(periodInputsPath)) throw new Error(`Missing synthetic period fixture: ${periodInputsPath}`);
if (!existsSync(logoPath)) throw new Error(`Missing official DFX logo: ${logoPath}`);

const outputDir = await mkdtemp(join(tmpdir(), 'partner-dashboard-visual-'));
await build({
  absWorkingDir: root,
  entryPoints: { entry: join(harnessDir, 'entry.tsx') },
  outdir: outputDir,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome120'],
  sourcemap: false,
  minify: false,
  tsconfig: join(root, 'tsconfig.json'),
  loader: { '.svg': 'file', '.png': 'file', '.woff': 'file', '.woff2': 'file' },
  logLevel: 'info',
});

const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Partner Dashboard Visual Preview</title>
    <link rel="stylesheet" href="/entry.css" />
  </head>
  <body>
    <main id="partner-dashboard-preview"></main>
    <script src="/entry.js"></script>
  </body>
</html>`;

const headers = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
};

const server = createServer(
  createPreviewRequestHandler({
    fixturePath,
    headers,
    html,
    logoPath,
    outputDir,
    periodInputsPath,
  }),
);

async function stop() {
  server.close();
  await rm(outputDir, { recursive: true, force: true });
}

process.once('SIGINT', () => void stop().finally(() => process.exit(0)));
process.once('SIGTERM', () => void stop().finally(() => process.exit(0)));
process.once('exit', () => void rm(outputDir, { recursive: true, force: true }));

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`Partner dashboard visual preview listening on http://127.0.0.1:${port}\n`);
});
