const fs = require('fs');
const path = require('path');
const webpack = require('webpack');
const { toWalletHtml } = require('./scripts/wallet-html');
const { applyTailwind4 } = require('./scripts/tailwind-postcss');
const { applyMapLibreUrlRule } = require('./scripts/maplibre-url');
const version = require('./package.json').version;
const widgetVersion = version.split('.').slice(0, 2).join('.');
// The heap of the type check's own process, in MB (see `override`).
const TYPE_CHECK_MEMORY_MB = 4096;

function publishMapWorker() {
  const source = path.join(__dirname, 'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs');
  const target = path.join(__dirname, 'public/maplibre-gl-worker.mjs');
  fs.copyFileSync(source, target);
}

function override(config, env) {
  publishMapWorker();
  config.resolve.fallback = {
    ...config.resolve.fallback,
    stream: require.resolve('stream-browserify'),
    buffer: require.resolve('buffer'),
    url: require.resolve('url/'),
    http: require.resolve('stream-http'),
    https: require.resolve('https-browserify'),
    'process/browser': require.resolve('process/browser'),
  };

  config.resolve.extensions = [...config.resolve.extensions, '.ts', '.js', '.cjs'];
  config.plugins = [
    ...config.plugins,
    new webpack.ProvidePlugin({
      process: 'process/browser',
      Buffer: ['buffer', 'Buffer'],
    }),
  ];
  config.output = {
    ...config.output,
    // Content-hashed WASM belongs under static/, where public/_headers already caches
    // fingerprinted assets; without this the file lands in the build root, which no rule
    // covers.
    webassemblyModuleFilename: 'static/wasm/[hash].module.wasm',
    ...(process.env.REACT_APP_PUBLIC_URL && process.env.CUSTOM_CHUNK_PATH
      ? {
          publicPath: new URL(process.env.CUSTOM_CHUNK_PATH, process.env.REACT_APP_PUBLIC_URL).href,
          chunkFilename: config.output.chunkFilename.replace('static/js', `v${widgetVersion}-chunks`),
          webassemblyModuleFilename: `v${widgetVersion}-chunks/[hash].module.wasm`,
        }
      : undefined),
  };

  if (process.env.REACT_APP_PUBLIC_URL && process.env.CUSTOM_CHUNK_PATH) {
    const cssPlugin = config.plugins.find((plugin) => plugin.constructor.name === 'MiniCssExtractPlugin');
    if (cssPlugin && cssPlugin.options) {
      cssPlugin.options.chunkFilename = cssPlugin.options.chunkFilename.replace(
        'static/css',
        `v${widgetVersion}-chunks`,
      );
    }
  }

  // The type check of a build and of the dev server runs in a process of its own, whose heap the plugin limits to
  // 2048 MB by default; NODE_OPTIONS of the build does not reach it. The app's types have outgrown that limit: the
  // process ended with "JavaScript heap out of memory", and with it the build of the full-stack harness and the dev
  // server of the visual runs.
  const typeCheck = config.plugins.find((plugin) => plugin.constructor.name === 'ForkTsCheckerWebpackPlugin');
  if (typeCheck) typeCheck.options.typescript = { ...typeCheck.options.typescript, memoryLimit: TYPE_CHECK_MEMORY_MB };

  // Tailwind CSS 4 instead of the PostCSS plugin react-scripts hard-wires (scripts/tailwind-postcss.js)
  applyTailwind4(config);

  // add support for WASM
  const wasmExtensionRegExp = /\.wasm$/;
  config.resolve.extensions.push('.wasm');
  config.module.rules.forEach((rule) => {
    (rule.oneOf || []).forEach((oneOf) => {
      if (oneOf.type === 'asset/resource') {
        oneOf.exclude.push(wasmExtensionRegExp);
      }
    });
  });
  config.module.rules.push({
    test: wasmExtensionRegExp,
    include: path.resolve(__dirname, 'src'),
    use: [{ loader: require.resolve('wasm-loader'), options: {} }],
  });

  // @dfx.swiss/react-components, @dfx.swiss/react and @dfx.swiss/core declare no `sideEffects` (@dfx.swiss/wallet
  // does), so webpack keeps every module their index re-exports, whether the app uses it or not: react-dom/server
  // (StyledCoinListItem) and the phone number metadata of libphonenumber-js (the validations) among them. Their modules
  // only define components, contexts, hooks, enums, clients and helpers, with no import for its effect and no global
  // they set, so marking them free of side effects lets webpack drop what nothing imports and move what only lazy
  // screens import into their chunks (#1181).
  config.module.rules.push({
    test: /[\\/]node_modules[\\/]@dfx\.swiss[\\/](react-components|react|core)[\\/]dist[\\/]/,
    sideEffects: false,
  });

  // MapLibre's worker URL stays a plain `new URL(e, "<file url>")` (scripts/maplibre-url.js)
  applyMapLibreUrlRule(config);

  config.experiments = {
    asyncWebAssembly: true,
  };

  // Some dependencies (e.g. @dfx.swiss/core) ship source maps that point at src/*.ts files they do
  // not publish. source-map-loader then warns for every file, and with CI=true react-scripts turns
  // those warnings into a failed build. Only these dependency source-map warnings are ignored.
  config.ignoreWarnings = [
    ...(config.ignoreWarnings || []),
    { module: /node_modules/, message: /Failed to parse source map/ },
    // viem 2.5x lists its Tempo chains in `viem/chains`, which `@wagmi/core/chains` re-exports, and they reach ox's
    // salt mining (`mineSaltAsync` of ox/tempo/VirtualMaster.js). Its worker pool loads `node:worker_threads` through
    // `import(id)` with the name in a variable, which webpack cannot resolve and reports as a critical dependency. That
    // import runs only under Node.js (`isNode`) when `mineSaltAsync` is called, and neither viem nor this app calls it
    // (the app uses no Tempo feature), so the warning of exactly this module is ignored.
    {
      module:
        /node_modules[\\/]viem[\\/]node_modules[\\/]ox[\\/]_esm[\\/]tempo[\\/]internal[\\/]virtualMasterPool\.js$/,
      message: /Critical dependency: the request of a dependency is an expression/,
    },
  ];

  // react-scripts builds src/service-worker.ts with workbox's InjectManifest in every production build. The widget
  // runs on partner pages and registers no worker, so its build drops it. The app's worker reads the list of every
  // file of the build (src/pwa/app-shell-worker.ts keeps only files of that list), so no file is left out for its
  // size.
  const workerIndex = config.plugins.findIndex((plugin) => plugin.constructor.name === 'InjectManifest');
  if (env === 'production' && process.env.REACT_APP_PUBLIC_URL && process.env.CUSTOM_CHUNK_PATH) {
    if (workerIndex >= 0) config.plugins.splice(workerIndex, 1);
  } else if (env === 'production') {
    if (workerIndex < 0) throw new Error('InjectManifest is missing from the app build');
    config.plugins[workerIndex].config.maximumFileSizeToCacheInBytes = 1024 * 1024 * 1024;
  }

  // Production app documents under /wallet are served from wallet.html (see public/_redirects).
  // The widget build and the dev server do not need it.
  if (env === 'production' && !(process.env.REACT_APP_PUBLIC_URL && process.env.CUSTOM_CHUNK_PATH)) {
    const htmlPlugin = config.plugins.find((plugin) => plugin.constructor.name === 'HtmlWebpackPlugin');
    if (!htmlPlugin) throw new Error('HtmlWebpackPlugin is missing from the app build');
    const HtmlWebpackPlugin = htmlPlugin.constructor;
    config.plugins.push({
      apply(compiler) {
        compiler.hooks.compilation.tap('WalletHtmlPlugin', (compilation) => {
          HtmlWebpackPlugin.getHooks(compilation).beforeEmit.tap('WalletHtmlPlugin', (data) => {
            if (data.outputName === 'index.html') {
              compilation.emitAsset('wallet.html', new webpack.sources.RawSource(toWalletHtml(data.html)));
            }
            return data;
          });
        });
      },
    });
  }

  return config;
}

// CRA's own pattern that leaves every file below node_modules untransformed. react-app-rewired appends the
// `transformIgnorePatterns` of package.json to CRA's list instead of replacing it, so without this the exception there
// (the ES modules of @dfx.swiss, @scure, @noble, ...) never applied, and a test could not load the real wallet packages.
const CRA_NODE_MODULES_PATTERN = '[/\\\\]node_modules[/\\\\].+\\.(js|jsx|mjs|cjs|ts|tsx)$';

function jest(config) {
  config.transformIgnorePatterns = config.transformIgnorePatterns.filter(
    (pattern) => pattern !== CRA_NODE_MODULES_PATTERN,
  );
  return config;
}

module.exports = { webpack: override, jest };
