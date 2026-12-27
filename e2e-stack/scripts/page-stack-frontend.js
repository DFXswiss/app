'use strict';

// Serves a build of the app with the rules of images/frontend/nginx.conf, for page-stack.sh: on port 80, and on port 3001
// for the passkey wallet, whose page must be on localhost (specs/passkey-virtual-authenticator.ts).
//   node page-stack-frontend.js <build directory>

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const TYPES = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
};

function fileOf(root, url) {
  const { pathname } = new URL(url, 'http://localhost');
  if (/^\/wallet(\/|$)/.test(pathname)) return path.join(root, 'wallet.html');
  const file = path.join(root, path.posix.normalize(decodeURIComponent(pathname)));
  return fs.statSync(file, { throwIfNoEntry: false })?.isFile() ? file : path.join(root, 'index.html');
}

const createServer = (root) =>
  http.createServer((request, response) => {
    const file = fileOf(root, request.url);
    response.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(response);
  });

module.exports = { createServer, fileOf };

if (require.main === module) {
  [80, 3001].forEach((port) => createServer(path.resolve(process.argv[2])).listen(port, '127.0.0.1'));
}
