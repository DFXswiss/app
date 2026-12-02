import { existsSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPreviewLifecycle } from './preview-lifecycle.mjs';
import { createPreviewRequestHandler } from './preview-server.mjs';

const harnessDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(harnessDir, '../..');
const fixturePath = join(harnessDir, 'fixture-responses.json');
const periodInputsPath = join(harnessDir, 'period-inputs.json');
const logoPath = join(root, 'src/static/assets/logo-dark.svg');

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

export async function startPreview({
  buildPreview,
  createHttpServer = createServer,
  loadDefaultBuilder = async () => (await import('esbuild')).build,
  makeTempDirectory = mkdtempSync,
  pathExists = existsSync,
  port = Number(process.env.PARTNER_DASHBOARD_VISUAL_PORT ?? '4173'),
  processRef = process,
  temporaryParent = tmpdir(),
} = {}) {
  const lifecycle = createPreviewLifecycle({ processRef });
  try {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid preview port');
    if (!pathExists(fixturePath)) throw new Error(`Missing synthetic fixture: ${fixturePath}`);
    if (!pathExists(periodInputsPath)) throw new Error(`Missing synthetic period fixture: ${periodInputsPath}`);
    if (!pathExists(logoPath)) throw new Error(`Missing official DFX logo: ${logoPath}`);

    const outputDir = await lifecycle.waitForStartup(
      (async () => {
        const buildBundle = buildPreview ?? (await loadDefaultBuilder());
        if (lifecycle.shutdownRequested) return undefined;
        const directory = makeTempDirectory(join(temporaryParent, 'partner-dashboard-visual-'));
        lifecycle.setOutputDirectory(directory);
        await buildBundle({
          absWorkingDir: root,
          entryPoints: { entry: join(harnessDir, 'entry.tsx') },
          outdir: directory,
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
        return directory;
      })(),
    );
    if (lifecycle.shutdownRequested) {
      await lifecycle.shutdown();
      return lifecycle;
    }

    const server = createHttpServer(
      createPreviewRequestHandler({
        fixturePath,
        headers,
        html,
        logoPath,
        outputDir,
        periodInputsPath,
      }),
    );
    lifecycle.setServer(server);
    await new Promise((resolveListening, rejectListening) => {
      const onError = (error) => {
        server.off('listening', onListening);
        rejectListening(error);
      };
      const onListening = () => {
        server.off('error', onError);
        resolveListening();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    });
    processRef.stdout.write(`Partner dashboard visual preview listening on http://127.0.0.1:${port}\n`);
    return lifecycle;
  } catch (error) {
    await lifecycle.shutdown();
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await startPreview();
}
