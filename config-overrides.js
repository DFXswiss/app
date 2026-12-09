const fs = require('fs');
const path = require('path');
const webpack = require('webpack');
const { toWalletHtml } = require('./scripts/wallet-html');
const { applyTailwind4 } = require('./scripts/tailwind-postcss');
const version = require('./package.json').version;
const widgetVersion = version.split('.').slice(0, 2).join('.');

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
  config.experiments = {
    asyncWebAssembly: true,
  };

  // Some dependencies (e.g. @dfx.swiss/core) ship source maps that point at src/*.ts files they do
  // not publish. source-map-loader then warns for every file, and with CI=true react-scripts turns
  // those warnings into a failed build. Only these dependency source-map warnings are ignored.
  config.ignoreWarnings = [
    ...(config.ignoreWarnings || []),
    { module: /node_modules/, message: /Failed to parse source map/ },
    // @wagmi/connectors 8 exports every connector from its only entry point ("." in its package.json, no subpath per
    // connector), and @wagmi/core 3 and viem 2.5x carry Tempo features. These load optional packages through dynamic
    // imports that this app never reaches (it uses only the walletConnect connector and no Tempo feature), and the
    // packages are not installed, so webpack warns about each of them. Only these warnings, in exactly these modules,
    // are ignored.
    {
      module: /node_modules[\\/]@wagmi[\\/]connectors[\\/]dist[\\/]esm[\\/](baseAccount|coinbaseWallet|metaMask)\.js$/,
      message: /Can't resolve '(@base-org\/account|@coinbase\/wallet-sdk|@metamask\/connect-evm)'/,
    },
    {
      module: /node_modules[\\/]@wagmi[\\/]core[\\/]dist[\\/]esm[\\/]tempo[\\/]Connectors\.js$/,
      message: /Can't resolve 'accounts'/,
    },
    {
      module: /node_modules[\\/]viem[\\/]_esm[\\/]tempo[\\/]GatewayDecorator\.js$/,
      message: /Can't resolve 'mppx\/client'/,
    },
    {
      module:
        /node_modules[\\/]viem[\\/]node_modules[\\/]ox[\\/]_esm[\\/]tempo[\\/]internal[\\/]virtualMasterPool\.js$/,
      message: /Critical dependency: the request of a dependency is an expression/,
    },
  ];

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
