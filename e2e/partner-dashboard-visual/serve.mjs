import { existsSync, mkdtempSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPreviewLifecycle } from './preview-lifecycle.mjs';
import { createPreviewRequestHandler } from './preview-server.mjs';

const harnessDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(harnessDir, '../..');
const fixturePath = join(harnessDir, 'fixture-responses.json');
const logoPath = join(root, 'src/static/assets/logo-dark.svg');
const indexCssPath = join(root, 'src/index.css');
const standInDir = join(harnessDir, 'stand-ins');
const tailwindConfigPath = join(root, 'tailwind.config.js');

const previewStandIns = new Map([
  [join(root, 'src/App'), 'app.ts'],
  [join(root, 'src/components/service-notice-banner'), 'service-notice-banner.tsx'],
  [join(root, 'src/contexts/app-handling.context'), 'app-handling-context.ts'],
  [join(root, 'src/hooks/app-params.hook'), 'app-params-hook.ts'],
  [join(root, 'src/hooks/navigation.hook'), 'navigation-hook.ts'],
]);

export function createPreviewStandInPlugin() {
  return {
    name: 'partner-dashboard-preview-stand-ins',
    setup(build) {
      build.onResolve({ filter: /^(?:\.{1,2}\/|src\/)/ }, (args) => {
        const sourcePath = args.path.startsWith('src/')
          ? resolve(root, args.path)
          : resolve(args.resolveDir, args.path);
        const standIn = previewStandIns.get(sourcePath);
        return standIn ? { path: join(standInDir, standIn) } : undefined;
      });
    },
  };
}

async function loadTailwindBuilder() {
  const [{ default: postcss }, { default: tailwindcss }, { default: autoprefixer }] = await Promise.all([
    import('postcss'),
    import('tailwindcss'),
    import('autoprefixer'),
  ]);
  return async ({ from, to, config }) => {
    const source = await readFile(from, 'utf8');
    const result = await postcss([tailwindcss(config), autoprefixer()]).process(source, { from, to });
    await writeFile(to, result.css);
  };
}

const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Partner Dashboard Visual Preview</title>
    <link rel="stylesheet" href="/tailwind.css" />
    <link rel="stylesheet" href="/entry.css" />
  </head>
  <body>
    <main id="partner-dashboard-preview"></main>
    <script src="/entry.js"></script>
  </body>
</html>`;

const headers = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
};

export async function startPreview({
  buildPreview,
  buildTailwind,
  createHttpServer = createServer,
  loadDefaultBuilder = async () => (await import('esbuild')).build,
  loadDefaultTailwindBuilder = loadTailwindBuilder,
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
    if (!pathExists(logoPath)) throw new Error(`Missing official DFX logo: ${logoPath}`);
    if (!pathExists(indexCssPath)) throw new Error(`Missing app stylesheet: ${indexCssPath}`);
    if (!pathExists(tailwindConfigPath)) throw new Error(`Missing Tailwind configuration: ${tailwindConfigPath}`);

    const outputDir = await lifecycle.waitForStartup(
      (async () => {
        const buildBundle = buildPreview ?? (await loadDefaultBuilder());
        if (lifecycle.shutdownRequested) return undefined;
        const buildTailwindLayer = buildTailwind ?? (await loadDefaultTailwindBuilder());
        if (lifecycle.shutdownRequested) return undefined;
        const directory = makeTempDirectory(join(temporaryParent, 'partner-dashboard-visual-'));
        lifecycle.setOutputDirectory(directory);
        await buildBundle({
          absWorkingDir: root,
          entryPoints: { entry: join(harnessDir, 'entry.tsx') },
          outdir: directory,
          bundle: true,
          define: { 'process.env': '{}' },
          format: 'iife',
          platform: 'browser',
          target: ['chrome120'],
          sourcemap: false,
          minify: false,
          tsconfig: join(root, 'tsconfig.json'),
          loader: { '.svg': 'file', '.png': 'file', '.woff': 'file', '.woff2': 'file' },
          logLevel: 'info',
          plugins: [createPreviewStandInPlugin()],
        });
        if (lifecycle.shutdownRequested) return directory;
        const tailwindOutputPath = join(directory, 'tailwind.css');
        await buildTailwindLayer({
          config: tailwindConfigPath,
          from: indexCssPath,
          to: tailwindOutputPath,
        });
        if (!pathExists(tailwindOutputPath)) throw new Error('Tailwind builder did not produce tailwind.css');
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
