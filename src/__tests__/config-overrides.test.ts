import fs from 'fs';
import path from 'path';
import webpack from 'webpack';
import overrides from '../../config-overrides';
import { applyTailwind4 } from '../../scripts/tailwind-postcss';
import { toWalletHtml } from '../../scripts/wallet-html';

jest.mock('../../scripts/tailwind-postcss', () => ({ applyTailwind4: jest.fn() }));

const ONE_GIB = 1024 * 1024 * 1024;
const ROOT = path.join(__dirname, '../..');
const ENV_KEYS = ['REACT_APP_PUBLIC_URL', 'CUSTOM_CHUNK_PATH'] as const;
const IGNORED_WARNINGS = [
  { module: /node_modules/, message: /Failed to parse source map/ },
  {
    module: /node_modules[\\/]viem[\\/]node_modules[\\/]ox[\\/]_esm[\\/]tempo[\\/]internal[\\/]virtualMasterPool\.js$/,
    message: /Critical dependency: the request of a dependency is an expression/,
  },
];

class InjectManifest {
  config: Record<string, unknown> = { swSrc: 'src/service-worker.ts' };
}

type BeforeEmit = (data: { outputName: string; html: string }) => { outputName: string; html: string };

class HtmlWebpackPlugin {
  static beforeEmit: BeforeEmit | undefined;
  static compilations: unknown[] = [];

  static getHooks(compilation: unknown) {
    HtmlWebpackPlugin.compilations.push(compilation);
    return {
      beforeEmit: {
        tap: (name: string, callback: BeforeEmit) => {
          expect(name).toBe('WalletHtmlPlugin');
          HtmlWebpackPlugin.beforeEmit = callback;
        },
      },
    };
  }
}

class MiniCssExtractPlugin {
  options = { chunkFilename: 'static/css/[name].chunk.css' };
}

class ForkTsCheckerWebpackPlugin {
  options = { async: true, typescript: { mode: 'write-references' } };
}

interface Plugin {
  constructor: { name: string };
  apply?: (compiler: unknown) => void;
}

interface TestConfig {
  resolve: { fallback?: Record<string, string>; extensions: string[] };
  plugins: Plugin[];
  output: { chunkFilename: string; publicPath?: string; webassemblyModuleFilename?: string };
  module: { rules: { oneOf?: { type?: string; exclude?: RegExp[] }[]; test?: RegExp }[] };
  ignoreWarnings?: unknown[];
  experiments?: Record<string, boolean>;
}

function makeConfig(plugins: Plugin[]): TestConfig {
  return {
    resolve: { extensions: ['.tsx'] },
    plugins: [new ForkTsCheckerWebpackPlugin(), ...plugins],
    output: { chunkFilename: 'static/js/[name].chunk.js' },
    module: {
      rules: [{ oneOf: [{ type: 'asset/resource', exclude: [] }, { type: 'javascript/auto' }] }, { test: /\.css$/ }],
    },
  };
}

function setWidgetEnv(widget: boolean): void {
  if (widget) {
    process.env.REACT_APP_PUBLIC_URL = 'https://app.example.test/';
    process.env.CUSTOM_CHUNK_PATH = '/widget/';
  } else {
    delete process.env.REACT_APP_PUBLIC_URL;
    delete process.env.CUSTOM_CHUNK_PATH;
  }
}

function findPlugin(config: TestConfig, name: string): Plugin | undefined {
  return config.plugins.find((plugin) => plugin.constructor.name === name);
}

describe('config-overrides', () => {
  const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  let copyFileSync: jest.SpyInstance;

  beforeEach(() => {
    copyFileSync = jest.spyOn(fs, 'copyFileSync').mockImplementation(() => undefined);
    HtmlWebpackPlugin.beforeEmit = undefined;
    HtmlWebpackPlugin.compilations = [];
  });

  afterEach(() => {
    copyFileSync.mockRestore();
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  describe('webpack', () => {
    it('lifts the size limit of the worker list in a production app build and emits wallet.html', () => {
      setWidgetEnv(false);
      const worker = new InjectManifest();
      const config = makeConfig([worker, new HtmlWebpackPlugin(), new MiniCssExtractPlugin()]);

      const result: TestConfig = overrides.webpack(config, 'production');

      expect(result).toBe(config);
      expect(findPlugin(result, 'InjectManifest')).toBe(worker);
      expect(worker.config).toEqual({ swSrc: 'src/service-worker.ts', maximumFileSizeToCacheInBytes: ONE_GIB });
      expect(copyFileSync).toHaveBeenCalledWith(
        path.join(ROOT, 'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs'),
        path.join(ROOT, 'public/maplibre-gl-worker.mjs'),
      );
      expect(applyTailwind4).toHaveBeenCalledWith(config);
      expect(result.resolve.fallback).toEqual(
        expect.objectContaining({ stream: require.resolve('stream-browserify'), buffer: require.resolve('buffer') }),
      );
      expect(result.resolve.extensions).toEqual(['.tsx', '.ts', '.js', '.cjs', '.wasm']);
      expect(result.plugins.some((plugin) => plugin instanceof webpack.ProvidePlugin)).toBe(true);
      expect(result.output).toEqual({
        chunkFilename: 'static/js/[name].chunk.js',
        webassemblyModuleFilename: 'static/wasm/[hash].module.wasm',
      });
      expect(result.module.rules[0].oneOf?.[0].exclude).toEqual([/\.wasm$/]);
      expect(result.module.rules[result.module.rules.length - 3]).toEqual(
        expect.objectContaining({ test: /\.wasm$/, include: path.join(ROOT, 'src') }),
      );
      // the @dfx.swiss packages without a `sideEffects` field are marked free of side effects (#1181)
      const sideEffectsRule = result.module.rules[result.module.rules.length - 2];
      expect(sideEffectsRule).toEqual({ test: expect.any(RegExp), sideEffects: false });
      for (const name of ['react-components', 'react', 'core']) {
        expect(sideEffectsRule.test.test(`/app/node_modules/@dfx.swiss/${name}/dist/index.js`)).toBe(true);
      }
      expect(sideEffectsRule.test.test('/app/node_modules/@dfx.swiss/wallet/dist/index.js')).toBe(false);
      expect(result.module.rules[result.module.rules.length - 1]).toEqual({
        test: expect.any(RegExp),
        parser: { url: false },
      });
      expect(result.experiments).toEqual({ asyncWebAssembly: true });
      expect(result.ignoreWarnings).toEqual(IGNORED_WARNINGS);
      expect((findPlugin(result, 'MiniCssExtractPlugin') as MiniCssExtractPlugin).options.chunkFilename).toBe(
        'static/css/[name].chunk.css',
      );

      const walletHtmlPlugin = result.plugins[result.plugins.length - 1];
      let compilationCallback: ((compilation: unknown) => void) | undefined;
      walletHtmlPlugin.apply?.({
        hooks: {
          compilation: {
            tap: (name: string, callback: (compilation: unknown) => void) => {
              expect(name).toBe('WalletHtmlPlugin');
              compilationCallback = callback;
            },
          },
        },
      });
      const emitAsset = jest.fn();
      const compilation = { emitAsset };
      compilationCallback?.(compilation);
      expect(HtmlWebpackPlugin.compilations).toEqual([compilation]);

      const html = '<html><head><link rel="manifest" href="%REACT_APP_PUBLIC_URL%/manifest.json"></head></html>';
      const indexData = { outputName: 'index.html', html };
      expect(HtmlWebpackPlugin.beforeEmit?.(indexData)).toBe(indexData);
      expect(emitAsset).toHaveBeenCalledTimes(1);
      expect(emitAsset.mock.calls[0][0]).toBe('wallet.html');
      expect(emitAsset.mock.calls[0][1].source()).toBe(toWalletHtml(html));

      const otherData = { outputName: 'other.html', html };
      expect(HtmlWebpackPlugin.beforeEmit?.(otherData)).toBe(otherData);
      expect(emitAsset).toHaveBeenCalledTimes(1);
    });

    it('stops a production app build that has no InjectManifest', () => {
      setWidgetEnv(false);
      const config = makeConfig([new HtmlWebpackPlugin()]);

      expect(() => overrides.webpack(config, 'production')).toThrow('InjectManifest is missing from the app build');
    });

    it('stops a production app build that has no HtmlWebpackPlugin', () => {
      setWidgetEnv(false);
      const config = makeConfig([new InjectManifest()]);

      expect(() => overrides.webpack(config, 'production')).toThrow('HtmlWebpackPlugin is missing from the app build');
    });

    it('drops InjectManifest from the production widget build and moves its chunks', () => {
      setWidgetEnv(true);
      const config = makeConfig([new InjectManifest(), new HtmlWebpackPlugin(), new MiniCssExtractPlugin()]);
      const pluginCount = config.plugins.length;

      const result: TestConfig = overrides.webpack(config, 'production');

      expect(findPlugin(result, 'InjectManifest')).toBeUndefined();
      // one plugin dropped, the ProvidePlugin added, no wallet.html plugin
      expect(result.plugins).toHaveLength(pluginCount);
      expect(result.plugins.some((plugin) => plugin.apply && !(plugin instanceof webpack.ProvidePlugin))).toBe(false);
      expect(result.output.publicPath).toBe('https://app.example.test/widget/');
      expect(result.output.chunkFilename).toMatch(/^v\d+\.\d+-chunks\/\[name\]\.chunk\.js$/);
      expect(result.output.webassemblyModuleFilename).toMatch(/^v\d+\.\d+-chunks\/\[hash\]\.module\.wasm$/);
      expect((findPlugin(result, 'MiniCssExtractPlugin') as MiniCssExtractPlugin).options.chunkFilename).toMatch(
        /^v\d+\.\d+-chunks\/\[name\]\.chunk\.css$/,
      );
    });

    it('builds the production widget without InjectManifest and without a CSS extract plugin', () => {
      setWidgetEnv(true);
      const config = makeConfig([new HtmlWebpackPlugin(), { constructor: { name: 'MiniCssExtractPlugin' } }]);

      const result: TestConfig = overrides.webpack(config, 'production');

      expect(findPlugin(result, 'InjectManifest')).toBeUndefined();
      expect(result.plugins).toHaveLength(4);
    });

    it('leaves InjectManifest alone outside a production build', () => {
      setWidgetEnv(false);
      const worker = new InjectManifest();
      const config = makeConfig([worker]);
      config.ignoreWarnings = ['kept'];

      const result: TestConfig = overrides.webpack(config, 'development');

      expect(findPlugin(result, 'InjectManifest')).toBe(worker);
      expect(worker.config).toEqual({ swSrc: 'src/service-worker.ts' });
      expect(result.plugins).toHaveLength(3);
      expect(result.ignoreWarnings).toEqual(['kept', ...IGNORED_WARNINGS]);
    });

    it('leaves the development widget build without InjectManifest alone', () => {
      setWidgetEnv(true);
      const config = makeConfig([]);

      const result: TestConfig = overrides.webpack(config, 'development');

      expect(result.plugins).toHaveLength(2);
    });

    it.each(['development', 'production'])('gives the type checker of a %s build 4 GB of memory', (env) => {
      setWidgetEnv(false);
      const config = makeConfig([new InjectManifest(), new HtmlWebpackPlugin()]);

      const result: TestConfig = overrides.webpack(config, env);

      expect((findPlugin(result, 'ForkTsCheckerWebpackPlugin') as ForkTsCheckerWebpackPlugin).options).toEqual({
        async: true,
        typescript: { mode: 'write-references', memoryLimit: 4096 },
      });
    });

    it('stops a build that has no type checker', () => {
      setWidgetEnv(false);
      const config = { ...makeConfig([]), plugins: [] };

      expect(() => overrides.webpack(config, 'development')).toThrow(
        'ForkTsCheckerWebpackPlugin is missing from the build',
      );
    });
  });

  describe('jest', () => {
    it('removes only the pattern of react-scripts that leaves node_modules untransformed', () => {
      const craPattern = '[/\\\\]node_modules[/\\\\].+\\.(js|jsx|mjs|cjs|ts|tsx)$';
      const config = { transformIgnorePatterns: [craPattern, '^.+\\.module\\.(css|sass|scss)$'] };

      expect(overrides.jest(config).transformIgnorePatterns).toEqual(['^.+\\.module\\.(css|sass|scss)$']);
    });
  });
});
