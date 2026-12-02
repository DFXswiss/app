import { readFileSync, lstatSync, realpathSync } from 'node:fs';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';

const contentTypes = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
]);

export function isLoopbackAddress(address) {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

export function isLoopbackHost(host) {
  if (!host) return false;
  try {
    const parsed = new URL(`http://${host}`);
    if (parsed.host !== host.toLowerCase()) return false;
    return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]';
  } catch {
    return false;
  }
}

function isContained(base, candidate) {
  const child = relative(base, candidate);
  return child !== '' && child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child);
}

export function resolveContainedFile(base, pathname, fileSystem = { lstatSync, realpathSync }) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return { kind: 'bad-request' };
  }
  if (!decoded.startsWith('/') || decoded.includes('\0')) return { kind: 'bad-request' };

  const absoluteBase = resolve(base);
  const requested = resolve(absoluteBase, `.${decoded}`);
  if (!isContained(absoluteBase, requested)) return { kind: 'forbidden' };

  let stats;
  try {
    stats = fileSystem.lstatSync(requested, { throwIfNoEntry: false });
  } catch {
    return { kind: 'not-found' };
  }
  if (!stats) return { kind: 'not-found' };
  if (stats.isSymbolicLink()) return { kind: 'forbidden' };
  if (!stats.isFile()) return { kind: 'not-found' };

  try {
    const realBase = fileSystem.realpathSync(absoluteBase);
    const realPath = fileSystem.realpathSync(requested);
    const expectedRealPath = resolve(realBase, relative(absoluteBase, requested));
    if (realPath !== expectedRealPath || !isContained(realBase, realPath)) {
      return { kind: 'forbidden' };
    }
    return { kind: 'file', path: realPath };
  } catch {
    return { kind: 'not-found' };
  }
}

function send(response, method, status, contentType, body, extraHeaders = {}) {
  response.writeHead(status, { ...extraHeaders, 'Content-Type': contentType });
  response.end(method === 'HEAD' ? undefined : body);
}

function sendFile(response, method, filePath, headers) {
  send(
    response,
    method,
    200,
    contentTypes.get(extname(filePath)) ?? 'application/octet-stream',
    readFileSync(filePath),
    headers,
  );
}

export function createPreviewRequestHandler({
  fixturePath,
  headers,
  html,
  logoPath,
  outputDir,
  periodInputsPath,
}) {
  const routes = new Map([
    ['/fixture-responses.json', fixturePath],
    ['/period-inputs.json', periodInputsPath],
    ['/logo.svg', logoPath],
  ]);

  return (request, response) => {
    const method = request.method ?? '';
    const host = request.headers.host;
    if (!isLoopbackAddress(request.socket.remoteAddress) || !isLoopbackHost(host)) {
      send(response, method, 403, 'text/plain; charset=utf-8', 'Loopback clients only', headers);
      return;
    }

    if (method !== 'GET' && method !== 'HEAD') {
      send(response, method, 405, 'text/plain; charset=utf-8', 'Method not allowed', {
        ...headers,
        Allow: 'GET, HEAD',
      });
      return;
    }

    let url;
    try {
      url = new URL(request.url ?? '/', `http://${host}`);
      if (url.host !== host.toLowerCase()) throw new Error('host mismatch');
    } catch {
      send(response, method, 400, 'text/plain; charset=utf-8', 'Bad request', headers);
      return;
    }

    if (url.pathname === '/') {
      send(response, method, 200, 'text/html; charset=utf-8', html, headers);
      return;
    }

    const routePath = routes.get(url.pathname);
    if (routePath) {
      sendFile(response, method, routePath, headers);
      return;
    }

    const result = resolveContainedFile(outputDir, url.pathname);
    if (result.kind === 'file') {
      sendFile(response, method, result.path, headers);
      return;
    }
    if (result.kind === 'bad-request') {
      send(response, method, 400, 'text/plain; charset=utf-8', 'Bad request', headers);
      return;
    }
    if (result.kind === 'forbidden') {
      send(response, method, 403, 'text/plain; charset=utf-8', 'Forbidden', headers);
      return;
    }
    send(response, method, 404, 'text/plain; charset=utf-8', 'Not found', headers);
  };
}
