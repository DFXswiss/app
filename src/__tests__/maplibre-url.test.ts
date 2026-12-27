/**
 * @jest-environment node
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import webpack from 'webpack';
import { applyMapLibreUrlRule } from '../../scripts/maplibre-url';

type Rule = { test: RegExp; parser: { url: boolean } };

function ruleOf(config: { module: { rules: unknown[] } }): Rule {
  return config.module.rules[config.module.rules.length - 1] as Rule;
}

describe('applyMapLibreUrlRule', () => {
  it('adds exactly one rule that turns off url parsing and sets nothing else', () => {
    const existing = { test: /\.wasm$/ };
    const config = { module: { rules: [existing] as unknown[] } };

    expect(applyMapLibreUrlRule(config)).toBe(config);

    expect(config.module.rules).toHaveLength(2);
    expect(config.module.rules[0]).toBe(existing);
    const rule = ruleOf(config);
    expect(Object.keys(rule).sort()).toEqual(['parser', 'test']);
    expect(rule.parser).toEqual({ url: false });
    expect(rule.parser.url).toBe(false);
  });

  it("matches only MapLibre's bundle, with both path separators", () => {
    const { test } = ruleOf(applyMapLibreUrlRule({ module: { rules: [] } }));

    expect(test.test('/app/node_modules/maplibre-gl/dist/maplibre-gl.mjs')).toBe(true);
    expect(test.test('C:\\app\\node_modules\\maplibre-gl\\dist\\maplibre-gl.mjs')).toBe(true);

    expect(test.test('/app/node_modules/maplibre-gl/dist/maplibre-gl-dev.mjs')).toBe(false);
    expect(test.test('/app/node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs')).toBe(false);
    expect(test.test('/app/node_modules/maplibre-gl/dist/maplibre-gl-shared.mjs')).toBe(false);
    expect(test.test('/app/node_modules/maplibre-gl/dist/maplibre-gl.mjs.map')).toBe(false);
    expect(test.test('/app/node_modules/maplibre-gl/src/index.ts')).toBe(false);
    expect(test.test('/app/src/components/payment/maplibre-gl.mjs')).toBe(false);
  });
});

describe('MapLibre worker URL with the installed webpack', () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'maplibre-url-'));
    mkdirSync(join(dir, 'node_modules/maplibre-gl/dist'), { recursive: true });
    // The expression MapLibre's bundle uses for a worker URL set with setWorkerUrl
    writeFileSync(
      join(dir, 'node_modules/maplibre-gl/dist/maplibre-gl.mjs'),
      'export function workerUrl(e) { return new URL(e,import.meta.url); }\n',
    );
    writeFileSync(
      join(dir, 'index.mjs'),
      "import { workerUrl } from './node_modules/maplibre-gl/dist/maplibre-gl.mjs';\nconsole.log(workerUrl('https://cdn.example/maplibre-gl-worker.mjs'));\n",
    );
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function compile(withRule: boolean): Promise<{ code: string; warnings: string[] }> {
    const config = {
      mode: 'none' as const,
      context: dir,
      entry: './index.mjs',
      output: { path: join(dir, withRule ? 'with' : 'without'), filename: 'main.js' },
      devtool: false as const,
      module: { rules: [] as webpack.RuleSetRule[] },
    };
    if (withRule) applyMapLibreUrlRule(config);

    const compiler = webpack(config);
    return new Promise((resolve, reject) =>
      compiler.run((error, stats) =>
        compiler.close(() => {
          if (error || !stats || stats.hasErrors()) return reject(error ?? new Error(stats?.toString()));
          const warnings = stats.toJson({ all: false, warnings: true }).warnings ?? [];
          resolve({
            code: readFileSync(join(config.output.path, 'main.js'), 'utf8'),
            warnings: warnings.map((warning) => warning.message),
          });
        }),
      ),
    );
  }

  it('keeps new URL(e, "<file url>") with the rule', async () => {
    const { code, warnings } = await compile(true);

    expect(code).toContain('new URL(e,"file:');
    expect(code).toContain('maplibre-gl.mjs")');
    expect(code).not.toContain('MODULE_NOT_FOUND');
    expect(warnings).toEqual([]);
  });

  it('compiles it into a throwing empty context without the rule', async () => {
    const { code, warnings } = await compile(false);

    expect(code).not.toContain('new URL(e,"file:');
    expect(code).toContain('MODULE_NOT_FOUND');
    expect(warnings.join('\n')).toContain('Critical dependency');
  });
});
