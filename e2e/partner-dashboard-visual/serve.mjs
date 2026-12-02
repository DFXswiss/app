import { build } from 'esbuild';
import { createReadStream, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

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

const contentTypes = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
]);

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

function isLoopback(address) {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function isLoopbackHost(host) {
  if (!host) return false;
  try {
    const hostname = new URL(`http://${host}`).hostname;
    return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
  } catch {
    return false;
  }
}

function send(response, method, status, contentType, body) {
  response.writeHead(status, { ...headers, 'Content-Type': contentType });
  response.end(method === 'HEAD' ? undefined : body);
}

function sendFile(response, method, path) {
  response.writeHead(200, {
    ...headers,
    'Content-Type': contentTypes.get(extname(path)) ?? 'application/octet-stream',
  });
  if (method === 'HEAD') response.end();
  else createReadStream(path).pipe(response);
}

function containedFile(base, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
  if (decoded.includes('\0')) return undefined;

  const requested = resolve(base, `.${decoded}`);
  const relativePath = relative(base, requested);
  if (
    relativePath === '' ||
    relativePath === '..' ||
    relativePath.startsWith(`..${sep}`) ||
    isAbsolute(relativePath)
  ) {
    return undefined;
  }

  let realPath;
  try {
    const stats = statSync(requested, { throwIfNoEntry: false });
    if (!stats?.isFile()) return undefined;
    realPath = realpathSync(requested);
  } catch {
    return undefined;
  }

  const realRelativePath = relative(realpathSync(base), realPath);
  if (realRelativePath === '..' || realRelativePath.startsWith(`..${sep}`) || isAbsolute(realRelativePath)) {
    return undefined;
  }
  return realPath;
}

const server = createServer((request, response) => {
  if (!isLoopback(request.socket.remoteAddress) || !isLoopbackHost(request.headers.host)) {
    response.writeHead(403, headers).end('Loopback clients only');
    return;
  }

  const method = request.method ?? '';
  if (method !== 'GET' && method !== 'HEAD') {
    response.writeHead(405, { ...headers, Allow: 'GET, HEAD' }).end('Method not allowed');
    return;
  }

  const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`);
  if (url.pathname === '/') {
    send(response, method, 200, 'text/html; charset=utf-8', html);
    return;
  }
  if (url.pathname === '/fixture-responses.json') {
    send(response, method, 200, 'application/json; charset=utf-8', readFileSync(fixturePath));
    return;
  }
  if (url.pathname === '/period-inputs.json') {
    send(response, method, 200, 'application/json; charset=utf-8', readFileSync(periodInputsPath));
    return;
  }
  if (url.pathname === '/logo.svg') {
    sendFile(response, method, logoPath);
    return;
  }

  const requested = containedFile(outputDir, url.pathname);
  if (requested) {
    sendFile(response, method, requested);
    return;
  }

  send(response, method, 404, 'text/plain; charset=utf-8', 'Not found');
});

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
