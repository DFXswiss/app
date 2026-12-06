const fs = require('fs');
const path = require('path');
const webpack = require('webpack');
const { toWalletHtml } = require('./scripts/wallet-html');
const version = require('./package.json').version;
const widgetVersion = version.split('.').slice(0, 2).join('.');

function publishMapWorker() {
  const source = path.join(__dirname, 'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs');
  const target = path.join(__dirname, 'public/maplibre-gl-worker.mjs');
  fs.copyFileSync(source, target);
}

module.exports = function override(config, env) {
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

  // Tailwind CSS 4: react-scripts ignores postcss.config.js and hard-wires the `tailwindcss` PostCSS plugin when
  // tailwind.config.js exists (react-scripts/config/webpack.config.js). Tailwind 4 moved that plugin to
  // @tailwindcss/postcss; scripts/tailwind-properties.js follows it for the widget's shadow root.
  let tailwindLoaders = 0;
  const swapTailwind = (rules) =>
    rules.forEach((rule) => {
      if (rule.oneOf) swapTailwind(rule.oneOf);
      (Array.isArray(rule.use) ? rule.use : []).forEach((use) => {
        const plugins = use && use.options && use.options.postcssOptions && use.options.postcssOptions.plugins;
        if (!String(use && use.loader).includes('postcss-loader') || !Array.isArray(plugins)) return;
        const index = plugins.indexOf('tailwindcss');
        if (index < 0) return;
        plugins.splice(index, 1, require('@tailwindcss/postcss'), require('./scripts/tailwind-properties'));
        tailwindLoaders++;
      });
    });
  swapTailwind(config.module.rules);
  if (!tailwindLoaders)
    throw new Error('react-scripts no longer adds the tailwindcss PostCSS plugin; update config-overrides.js');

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
};
