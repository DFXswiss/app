import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, get as httpGet } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { createPreviewLifecycle } from './preview-lifecycle.mjs';
import { createPreviewStandInPlugin, startPreview } from './serve.mjs';

class ProcessHarness extends EventEmitter {
  exitCodes = [];
  stderrText = '';
  stdoutText = '';

  stderr = { write: (value) => ((this.stderrText += String(value)), true) };
  stdout = { write: (value) => ((this.stdoutText += String(value)), true) };

  exit(code) {
    this.exitCodes.push(code);
  }
}

function createEvidenceScope(t) {
  const root = mkdtempSync(join(tmpdir(), 'partner-preview-lifecycle-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('the esbuild plugin resolves only the five preview stand-ins', () => {
  const appRoot = join(import.meta.dirname, '../..');
  let onResolveOptions;
  let resolveModule;
  const plugin = createPreviewStandInPlugin();
  plugin.setup({
    onResolve: (options, callback) => {
      onResolveOptions = options;
      resolveModule = callback;
    },
  });

  assert.equal(plugin.name, 'partner-dashboard-preview-stand-ins');
  assert.equal(onResolveOptions.filter.test('../App'), true);
  for (const [path, resolveDir, standIn] of [
    ['../App', join(appRoot, 'src/components'), 'app.ts'],
    ['./service-notice-banner', join(appRoot, 'src/components'), 'service-notice-banner.tsx'],
    ['../contexts/app-handling.context', join(appRoot, 'src/components'), 'app-handling-context.ts'],
    ['src/hooks/app-params.hook', join(appRoot, 'src/components'), 'app-params-hook.ts'],
    ['../hooks/navigation.hook', join(appRoot, 'src/components'), 'navigation-hook.ts'],
  ]) {
    assert.deepEqual(resolveModule({ path, resolveDir }), {
      path: join(import.meta.dirname, 'stand-ins', standIn),
    });
  }
  assert.equal(
    resolveModule({ path: '../contexts/layout.context', resolveDir: join(appRoot, 'src/components') }),
    undefined,
  );
});

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

async function request(port, path = '/') {
  return new Promise((resolve, reject) => {
    httpGet({ host: '127.0.0.1', path, port }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    }).on('error', reject);
  });
}

async function waitForOutput(child, marker) {
  return new Promise((resolve, reject) => {
    let output = '';
    // The real preview child builds esbuild and Tailwind/PostCSS output before listening. Thirty seconds keeps the
    // lifecycle assertion intact while covering that cold build under the node:test suite's normal parallel load.
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for ${marker}`));
    }, 30_000);
    const cleanup = () => {
      clearTimeout(timeout);
      child.stdout.off('data', onData);
      child.off('close', onClose);
    };
    const onData = (chunk) => {
      output += chunk;
      const line = output.split('\n').find((candidate) => candidate.startsWith(marker));
      if (!line) return;
      cleanup();
      resolve(line.slice(marker.length));
    };
    const onClose = () => {
      cleanup();
      reject(new Error(`Child exited before writing ${marker}`));
    };
    child.stdout.on('data', onData);
    child.once('close', onClose);
  });
}

test('graceful shutdown waits for the HTTP server before removing the bundle and is idempotent', async (t) => {
  const root = createEvidenceScope(t);
  const outputDir = mkdtempSync(join(root, 'bundle-'));
  writeFileSync(join(outputDir, 'entry.js'), 'preview');
  const processRef = new ProcessHarness();
  let heldResponse;
  let requestStarted;
  const started = new Promise((resolve) => {
    requestStarted = resolve;
  });
  const server = createServer((_request, response) => {
    heldResponse = response;
    requestStarted();
  });
  t.after(() => {
    if (server.listening) {
      server.closeAllConnections();
      server.close();
    }
  });
  const port = await listen(server);
  let removeCalls = 0;
  let closed = false;
  server.once('close', () => (closed = true));
  const lifecycle = createPreviewLifecycle({
    processRef,
    remove: async (directory, options) => {
      removeCalls += 1;
      assert.equal(closed, true);
      rmSync(directory, options);
    },
  });
  lifecycle.setOutputDirectory(outputDir);
  lifecycle.setServer(server);

  const pendingRequest = request(port);
  await started;
  const firstShutdown = lifecycle.shutdown();
  const secondShutdown = lifecycle.shutdown();
  assert.equal(firstShutdown, secondShutdown);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(existsSync(outputDir), true);
  assert.equal(removeCalls, 0);

  heldResponse.end('released');
  assert.equal(await pendingRequest, 'released');
  await firstShutdown;
  assert.equal(removeCalls, 1);
  assert.equal(existsSync(outputDir), false);
  processRef.emit('exit', 0);
  assert.equal(removeCalls, 1);
});

test('overlapping signals share cleanup and request process exit once', async () => {
  const processRef = new ProcessHarness();
  let finishRemoval;
  let removeCalls = 0;
  const lifecycle = createPreviewLifecycle({
    processRef,
    remove: () => {
      removeCalls += 1;
      return new Promise((resolve) => {
        finishRemoval = resolve;
      });
    },
  });
  lifecycle.setOutputDirectory('/owned/test/directory');
  processRef.emit('SIGINT');
  processRef.emit('SIGTERM');
  assert.equal(removeCalls, 1);
  finishRemoval();
  await lifecycle.shutdown();
  assert.deepEqual(processRef.exitCodes, [0]);
});

test('cleanup failures are reported without replacing shutdown or exit behavior', async () => {
  const processRef = new ProcessHarness();
  const lifecycle = createPreviewLifecycle({
    processRef,
    remove: async () => {
      throw new Error('async cleanup failed');
    },
    removeSync: () => {
      throw new Error('sync cleanup failed');
    },
  });
  lifecycle.setOutputDirectory('/owned/test/directory');
  await lifecycle.shutdown();
  assert.match(processRef.stderrText, /temporary-directory cleanup.*async cleanup failed/s);
  assert.doesNotThrow(() => processRef.emit('exit', 1));
  assert.match(processRef.stderrText, /exit cleanup.*sync cleanup failed/s);
});

test('cleanup remains best-effort when writing its diagnostic throws', async () => {
  const processRef = new ProcessHarness();
  processRef.stderr.write = () => {
    throw new Error('stderr unavailable');
  };
  const lifecycle = createPreviewLifecycle({
    processRef,
    remove: async () => {
      throw new Error('async cleanup failed');
    },
    removeSync: () => {
      throw new Error('sync cleanup failed');
    },
  });
  lifecycle.setOutputDirectory('/owned/test/directory');

  await assert.doesNotReject(lifecycle.shutdown());
  assert.doesNotThrow(() => processRef.emit('exit', 1));
});

test('shutdown without an output directory is idempotent', async () => {
  const processRef = new ProcessHarness();
  let removeCalls = 0;
  const lifecycle = createPreviewLifecycle({
    processRef,
    remove: async () => {
      removeCalls += 1;
    },
  });

  const firstShutdown = lifecycle.shutdown();
  assert.equal(lifecycle.shutdownRequested, true);
  assert.equal(lifecycle.shutdown(), firstShutdown);
  await firstShutdown;
  assert.equal(removeCalls, 0);
});

test('server close errors are diagnosed except when the server was already stopped', async () => {
  for (const [closeError, expectedText, expectedDiagnostic] of [
    [
      Object.assign(new Error('unexpected close failure'), { code: 'ECONNRESET', stack: undefined }),
      'unexpected close failure',
      true,
    ],
    [Object.assign(new Error('already stopped'), { code: 'ERR_SERVER_NOT_RUNNING' }), 'already stopped', false],
    ['non-error close failure', 'non-error close failure', true],
  ]) {
    const processRef = new ProcessHarness();
    const lifecycle = createPreviewLifecycle({ processRef });
    lifecycle.setServer({ close: (callback) => callback(closeError) });

    await lifecycle.shutdown();
    assert.equal(processRef.stderrText.includes(expectedText), expectedDiagnostic);
  }
});

test('registration rejects replacement resources but permits registering the same resource twice', () => {
  const processRef = new ProcessHarness();
  const lifecycle = createPreviewLifecycle({ processRef, removeSync: () => {} });
  const firstServer = createServer();
  const secondServer = createServer();
  lifecycle.setOutputDirectory('/owned/first');
  lifecycle.setOutputDirectory('/owned/first');
  lifecycle.setServer(firstServer);
  lifecycle.setServer(firstServer);
  assert.throws(() => lifecycle.setOutputDirectory('/owned/second'), /already registered/);
  assert.throws(() => lifecycle.setServer(secondServer), /already registered/);
  processRef.emit('exit', 0);
});

test('invalid ports fail before creating an output directory', async () => {
  for (const port of [1.5, 1023, 65536]) {
    let makeDirectoryCalls = 0;
    await assert.rejects(
      startPreview({
        makeTempDirectory: () => {
          makeDirectoryCalls += 1;
        },
        port,
        processRef: new ProcessHarness(),
      }),
      /Invalid preview port/,
    );
    assert.equal(makeDirectoryCalls, 0);
  }
});

test('each missing required input fails before creating an output directory', async () => {
  for (const [missingName, expectedError] of [
    ['fixture-responses.json', 'Missing synthetic fixture'],
    ['logo-dark.svg', 'Missing official DFX logo'],
    ['index.css', 'Missing app stylesheet'],
    ['tailwind.config.js', 'Missing Tailwind configuration'],
  ]) {
    let makeDirectoryCalls = 0;
    await assert.rejects(
      startPreview({
        makeTempDirectory: () => {
          makeDirectoryCalls += 1;
        },
        pathExists: (path) => !path.endsWith(missingName),
        processRef: new ProcessHarness(),
      }),
      new RegExp(expectedError),
    );
    assert.equal(makeDirectoryCalls, 0);
  }
});

test('startup refuses to serve a preview whose builder omitted the Tailwind layer', async (t) => {
  const root = createEvidenceScope(t);
  let serverCreations = 0;

  await assert.rejects(
    startPreview({
      buildPreview: async ({ outdir }) => writeFileSync(join(outdir, 'entry.js'), 'preview'),
      buildTailwind: async () => {},
      createHttpServer: () => {
        serverCreations += 1;
        return createServer();
      },
      processRef: new ProcessHarness(),
      temporaryParent: root,
    }),
    /Tailwind builder did not produce tailwind\.css/,
  );
  assert.equal(serverCreations, 0);
  assert.deepEqual(readdirSync(root), []);
});

test('shutdown during default-builder loading waits for startup and creates no output', async () => {
  const processRef = new ProcessHarness();
  let releaseLoader;
  let markLoaderStarted;
  let makeDirectoryCalls = 0;
  let buildCalls = 0;
  const loaderStarted = new Promise((resolve) => {
    markLoaderStarted = resolve;
  });
  const starting = startPreview({
    loadDefaultBuilder: async () => {
      markLoaderStarted();
      await new Promise((resolve) => {
        releaseLoader = resolve;
      });
      return async () => {
        buildCalls += 1;
      };
    },
    makeTempDirectory: () => {
      makeDirectoryCalls += 1;
    },
    processRef,
  });

  await loaderStarted;
  processRef.emit('SIGTERM');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(processRef.exitCodes, []);
  releaseLoader();
  const lifecycle = await starting;
  await lifecycle.shutdown();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(makeDirectoryCalls, 0);
  assert.equal(buildCalls, 0);
  assert.deepEqual(processRef.exitCodes, [0]);
});

test('shutdown during a deferred build waits for its last write and skips listening', async (t) => {
  const root = createEvidenceScope(t);
  const processRef = new ProcessHarness();
  let finishBuild;
  let outputDir;
  let serverCreations = 0;
  let signalObserved;
  const buildStarted = new Promise((resolve) => {
    signalObserved = resolve;
  });
  const starting = startPreview({
    buildPreview: ({ outdir }) => {
      outputDir = outdir;
      signalObserved();
      return new Promise((resolve) => {
        finishBuild = () => {
          writeFileSync(join(outdir, 'late-entry.js'), 'written after signal');
          resolve();
        };
      });
    },
    createHttpServer: () => {
      serverCreations += 1;
      return createServer();
    },
    processRef,
    temporaryParent: root,
  });

  await buildStarted;
  processRef.emit('SIGTERM');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(existsSync(outputDir), true);
  assert.deepEqual(processRef.exitCodes, []);
  finishBuild();
  const lifecycle = await starting;
  await lifecycle.shutdown();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(serverCreations, 0);
  assert.equal(existsSync(outputDir), false);
  assert.deepEqual(processRef.exitCodes, [0]);
});

test('a failed deferred build cannot deadlock signal shutdown', async (t) => {
  const root = createEvidenceScope(t);
  const processRef = new ProcessHarness();
  const buildError = new Error('deferred esbuild failure');
  let failBuild;
  let outputDir;
  let markStarted;
  const buildStarted = new Promise((resolve) => {
    markStarted = resolve;
  });
  const starting = startPreview({
    buildPreview: ({ outdir }) => {
      outputDir = outdir;
      markStarted();
      return new Promise((_resolve, reject) => {
        failBuild = () => reject(buildError);
      });
    },
    processRef,
    temporaryParent: root,
  });

  await buildStarted;
  processRef.emit('SIGINT');
  failBuild();
  await assert.rejects(starting, (error) => error === buildError);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(existsSync(outputDir), false);
  assert.deepEqual(processRef.exitCodes, [0]);
});

test('an esbuild failure keeps the original error and removes its actual temporary directory', async (t) => {
  const root = createEvidenceScope(t);
  const processRef = new ProcessHarness();
  const buildError = new Error('injected esbuild failure');
  await assert.rejects(
    startPreview({
      buildPreview: async ({ outdir }) => {
        writeFileSync(join(outdir, 'partial.js'), 'partial bundle');
        throw buildError;
      },
      processRef,
      temporaryParent: root,
    }),
    (error) => error === buildError,
  );
  assert.deepEqual(readdirSync(root), []);
});

test('an unhandled startup failure exits nonzero after cleaning its bundle', async (t) => {
  const root = createEvidenceScope(t);
  const serveUrl = pathToFileURL(join(import.meta.dirname, 'serve.mjs')).href;
  const childScript = join(root, 'startup-failure.mjs');
  writeFileSync(
    childScript,
    `import { writeFileSync } from 'node:fs';\n` +
      `import { join } from 'node:path';\n` +
      `import { startPreview } from ${JSON.stringify(serveUrl)};\n` +
      `await startPreview({ temporaryParent: process.argv[2], buildPreview: async ({ outdir }) => {\n` +
      `  writeFileSync(join(outdir, 'partial.js'), 'partial bundle');\n` +
      `  process.stdout.write('OUTPUT_DIR=' + outdir + '\\n');\n` +
      `  throw new Error('injected startup failure');\n` +
      `} });\n`,
  );
  const child = spawn(process.execPath, [childScript, root], { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  });
  const exited = once(child, 'exit');
  const outputDir = await waitForOutput(child, 'OUTPUT_DIR=');
  const [code, signal] = await exited;
  assert.equal(code, 1);
  assert.equal(signal, null);
  assert.equal(existsSync(outputDir), false);
});

test('the default esbuild child serves and removes its actual bundle on SIGTERM', async (t) => {
  const root = createEvidenceScope(t);
  const probe = createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  const servePath = join(import.meta.dirname, 'serve.mjs');
  const child = spawn(process.execPath, [servePath], {
    env: { ...process.env, PARTNER_DASHBOARD_VISUAL_PORT: String(port), TMPDIR: root },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  });
  const exited = once(child, 'exit');
  await waitForOutput(child, 'Partner dashboard visual preview listening on ');
  const bundleNames = readdirSync(root);
  assert.equal(bundleNames.length, 1);
  const [bundleName] = bundleNames;
  assert.match(bundleName, /^partner-dashboard-visual-/);
  const outputDir = join(root, bundleName);
  assert.equal(existsSync(join(outputDir, 'entry.js')), true);
  assert.equal(existsSync(join(outputDir, 'tailwind.css')), true);
  const page = await request(port);
  assert.match(page, /partner-dashboard-preview/);
  assert.match(page, /href="\/tailwind\.css"/);
  assert.match(await request(port, '/tailwind.css'), /\.max-w-md/);

  child.kill('SIGTERM');
  const [code, signal] = await exited;
  assert.equal(code, 0);
  assert.equal(signal, null);
  assert.equal(existsSync(outputDir), false);
});

test('a listening failure cleans its bundle without closing the server that owns the port', async (t) => {
  const root = createEvidenceScope(t);
  const blocker = createServer((_request, response) => response.end('port owner'));
  t.after(() => {
    if (blocker.listening) blocker.close();
  });
  const port = await listen(blocker);
  const processRef = new ProcessHarness();

  await assert.rejects(
    startPreview({
      buildPreview: async ({ outdir }) => writeFileSync(join(outdir, 'entry.js'), 'preview'),
      port,
      processRef,
      temporaryParent: root,
    }),
    (error) => error?.code === 'EADDRINUSE',
  );
  assert.equal(blocker.listening, true);
  assert.equal(await request(port), 'port owner');
  assert.deepEqual(readdirSync(root), []);
});

test('natural child-process exit uses the synchronous fallback', async (t) => {
  const root = createEvidenceScope(t);
  const lifecycleUrl = pathToFileURL(join(import.meta.dirname, 'preview-lifecycle.mjs')).href;
  const childScript = join(root, 'natural-exit.mjs');
  writeFileSync(
    childScript,
    `import { mkdtempSync, writeFileSync } from 'node:fs';\n` +
      `import { join } from 'node:path';\n` +
      `import { createPreviewLifecycle } from ${JSON.stringify(lifecycleUrl)};\n` +
      `const directory = mkdtempSync(join(process.argv[2], 'bundle-'));\n` +
      `writeFileSync(join(directory, 'entry.js'), 'preview');\n` +
      `createPreviewLifecycle().setOutputDirectory(directory);\n` +
      `process.stdout.write('OUTPUT_DIR=' + directory + '\\n');\n`,
  );
  const child = spawn(process.execPath, [childScript, root], { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  });
  const exited = once(child, 'exit');
  const outputDir = await waitForOutput(child, 'OUTPUT_DIR=');
  const [code, signal] = await exited;
  assert.equal(code, 0);
  assert.equal(signal, null);
  assert.equal(existsSync(outputDir), false);
});

for (const [signal, mode] of [
  ['SIGINT', 'listening'],
  ['SIGTERM', 'building'],
]) {
  test(`${signal} cleans an actual child-process bundle while ${mode}`, async (t) => {
    const root = createEvidenceScope(t);
    const serveUrl = pathToFileURL(join(import.meta.dirname, 'serve.mjs')).href;
    const childScript = join(root, `${signal.toLowerCase()}.mjs`);
    writeFileSync(
      childScript,
      `import { createServer } from 'node:http';\n` +
        `import { writeFileSync } from 'node:fs';\n` +
        `import { once } from 'node:events';\n` +
        `import { join } from 'node:path';\n` +
        `import { startPreview } from ${JSON.stringify(serveUrl)};\n` +
        `const probe = createServer();\n` +
        `probe.listen(0, '127.0.0.1');\n` +
        `await once(probe, 'listening');\n` +
        `const port = probe.address().port;\n` +
        `await new Promise((resolve) => probe.close(resolve));\n` +
        `let bundleDirectory;\n` +
        `await startPreview({ port, temporaryParent: process.argv[2], buildPreview: async ({ outdir }) => {\n` +
        `  bundleDirectory = outdir;\n` +
        (mode === 'building' ? `  process.stdout.write('OUTPUT_DIR=' + outdir + '\\n');\n` : '') +
        (mode === 'building' ? `  await new Promise((resolve) => setTimeout(resolve, 200));\n` : '') +
        `  writeFileSync(join(outdir, 'entry.js'), 'preview');\n` +
        `} });\n` +
        `process.stdout.write('READY=' + bundleDirectory + '\\n');\n`,
    );
    const child = spawn(process.execPath, [childScript, root], { stdio: ['ignore', 'pipe', 'pipe'] });
    t.after(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    });
    const exited = once(child, 'exit');
    const outputDir = await waitForOutput(child, mode === 'building' ? 'OUTPUT_DIR=' : 'READY=');
    assert.equal(existsSync(outputDir), true);
    child.kill(signal);
    const [code, exitSignal] = await exited;
    assert.equal(code, 0);
    assert.equal(exitSignal, null);
    assert.equal(existsSync(outputDir), false);
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  test(`repeated ${signal} keeps graceful child-process cleanup during a deferred build`, async (t) => {
    const root = createEvidenceScope(t);
    const serveUrl = pathToFileURL(join(import.meta.dirname, 'serve.mjs')).href;
    const childScript = join(root, `repeated-${signal.toLowerCase()}.mjs`);
    writeFileSync(
      childScript,
      `import { writeFileSync } from 'node:fs';\n` +
        `import { join } from 'node:path';\n` +
        `import { startPreview } from ${JSON.stringify(serveUrl)};\n` +
        `await startPreview({ temporaryParent: process.argv[2], buildPreview: async ({ outdir }) => {\n` +
        `  process.stdout.write('OUTPUT_DIR=' + outdir + '\\n');\n` +
        `  await new Promise((resolve) => setTimeout(resolve, 250));\n` +
        `  writeFileSync(join(outdir, 'entry.js'), 'preview');\n` +
        `} });\n`,
    );
    const child = spawn(process.execPath, [childScript, root], { stdio: ['ignore', 'pipe', 'pipe'] });
    t.after(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    });
    const exited = once(child, 'exit');
    const outputDir = await waitForOutput(child, 'OUTPUT_DIR=');
    assert.equal(existsSync(outputDir), true);

    child.kill(signal);
    await new Promise((resolve) => setTimeout(resolve, 60));
    child.kill(signal);

    const [code, exitSignal] = await exited;
    assert.equal(code, 0);
    assert.equal(exitSignal, null);
    assert.equal(existsSync(outputDir), false);
  });
}
