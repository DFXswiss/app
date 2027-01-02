'use strict';

// The parts of e2e-stack/scripts/page-stack.sh that need no stack.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createVerify, generateKeyPairSync } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { ROOT } = require('./update');

const SCRIPTS = path.join(ROOT, 'e2e-stack', 'scripts');
const { build, configure, typeOf } = require(path.join(SCRIPTS, 'page-stack-api-build.js'));
const { createServer } = require(path.join(SCRIPTS, 'page-stack-frontend.js'));
const { createServer: createBank, ibanOf } = require(path.join(SCRIPTS, 'page-stack-bank.js'));
const { HOLDERS, createServer: createIndexer } = require(path.join(SCRIPTS, 'page-stack-indexer.js'));

function directoryWith(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'page-stack-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  return root;
}

test('the API is built with its assets and the types its decorated fields need', (t) => {
  const field = (name, type) => `@note ${name}: ${type};`;
  const compilerOptions = {
    module: 'commonjs',
    target: 'es2023',
    outDir: './dist',
    emitDecoratorMetadata: true,
    experimentalDecorators: true,
  };
  const source = `
    import { Kind, Level, Mixed, Name, Other } from './types';
    export const types: Record<string, unknown> = {};
    (Reflect as any).metadata = (_: string, type: unknown) => (__: object, name: string) => { types[name] ??= type; };
    const note = (_: object, __: string) => undefined;
    export class Thing {
      ${field('kind', 'Kind')} ${field('level', 'Level')} ${field('mixed', 'Mixed')}
      ${field('name', 'Name')} ${field('other', 'Other')} ${field('text', 'string')}
    }`;
  const root = directoryWith(t, {
    'package.json': '{}',
    'nest-cli.json': JSON.stringify({
      compilerOptions: { assets: [{ include: 'mail/**/*.hbs', outDir: 'dist/src/' }] },
    }),
    'tsconfig.build.json': JSON.stringify({ compilerOptions, exclude: ['dist', '**/*spec.ts'] }),
    'src/types.ts': `
      export enum Kind { A = 'a', B = 'b' }
      export enum Level { LOW, HIGH = 5 }
      export enum Mixed { A = 'a', ONE = 1 }
      export type Name = 'x' | 'y';
      export class Other {}`,
    'src/thing.entity.ts': source,
    'src/thing.dto.ts': source,
    'src/thing.controller.ts': `
      import { Kind, Name, Other } from './types';
      export const types: Record<string, unknown> = {};
      (Reflect as any).metadata = (key: string, type: unknown) => () => { types[key] = type; };
      const part = (_: object, __: string, ___: number) => undefined;
      export class Things {
        find(@part kind: Kind, @part name: Name, @part other: Other) {}
      }`,
    'src/plain.ts': 'export const plain = 1;',
    'src/plain.spec.ts': '',
    'src/global.d.ts': '',
    'src/abi/a.json': '[]',
    'src/mail/a/b.hbs': 'mail',
  });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(root, 'node_modules'));
  build(root);

  const dist = path.join(root, 'dist', 'src');
  const { Other } = require(path.join(dist, 'types.js'));
  for (const name of ['thing.entity.js', 'thing.dto.js']) {
    const { types } = require(path.join(dist, name));
    assert.deepEqual(types, { kind: String, level: Number, mixed: Object, name: String, other: Other, text: String });
  }
  // In a file without a decorated field a type alias stays what it is without the type check.
  const { types } = require(path.join(dist, 'thing.controller.js'));
  assert.deepEqual(types['design:paramtypes'], [String, Object, Other]);
  assert.equal(fs.readFileSync(path.join(dist, 'mail/a/b.hbs'), 'utf8'), 'mail');
  assert.equal(fs.readFileSync(path.join(dist, 'abi/a.json'), 'utf8'), '[]');
  assert.doesNotMatch(fs.readFileSync(path.join(dist, 'plain.js'), 'utf8'), /typeOf/);
  assert.ok(!fs.existsSync(path.join(dist, 'plain.spec.js')));
});

// A backend whose classes note the types of their columns; `files` come in addition.
function buildColumns(t, files, options = {}) {
  const compilerOptions = {
    module: 'commonjs',
    moduleResolution: 'node10',
    target: 'es2023',
    lib: ['es2023'],
    outDir: './dist',
    emitDecoratorMetadata: true,
    experimentalDecorators: true,
    isolatedModules: true,
    strict: false,
    skipLibCheck: true,
    ...options,
  };
  const root = directoryWith(t, {
    'package.json': '{}',
    'nest-cli.json': '{"compilerOptions":{"assets":[]}}',
    'tsconfig.build.json': JSON.stringify({ compilerOptions, exclude: ['dist', 'outside'] }),
    'src/column.ts': `
      export const types: Record<string, unknown> = {};
      (Reflect as any).metadata = (key: string, type: unknown) => (_: object, name: string) => {
        if (key === 'design:type') types[name] = type;
      };
      export const Column = () => (_: object, __: string) => undefined;`,
    'src/types.ts': `
      import { Kind } from './kind';
      export { Kind };
      export enum Level { LOW, HIGH = 5 }
      export enum Mixed { A = 'a', ONE = 1 }
      export type Text = string;
      export type Name = 'x' | 'y';
      export type OneKind = Exclude<Kind, Kind.B>;
      export type Count = 1 | 2;
      export type Shape = { a: string };`,
    'src/kind.ts': "export enum Kind { A = 'a', B = 'b' }",
    ...files,
  });
  fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'node_modules', 'typescript'), path.join(root, 'node_modules', 'typescript'));
  build(root);
  const load = (name) => {
    require(path.join(root, 'dist', 'src', name));
    return require(path.join(root, 'dist', 'src', 'column.js')).types;
  };
  return { load, root };
}

// The lines that name the type of a field, in the build and as the full type check of TypeScript writes them.
function fieldTypes(root, name) {
  const ts = require('typescript');
  const typesIn = (code) => code.split('\n').filter((line) => line.includes('"design:type"'));
  const { fileNames, options } = ts.getParsedCommandLineOfConfigFile(
    path.join(root, 'tsconfig.build.json'),
    {},
    ts.sys,
  );
  const program = ts.createProgram(fileNames, options);
  let full;
  program.emit(program.getSourceFile(path.join(root, 'src', `${name}.ts`)), (file, text) => {
    if (file.endsWith('.js')) full = text;
  });
  return [fs.readFileSync(path.join(root, 'dist', 'src', `${name}.js`), 'utf8'), full].map(typesIn);
}

test('a column gets the type of the full type check when its type is imported with `import type`', (t) => {
  const { load, root } = buildColumns(t, {
    'src/thing.entity.ts': `
      import { Address } from './address';
      import { Column } from './column';
      import type { Key, Passed } from './keys';
      import type { Count, Kind, Level, Mixed, Name, OneKind, Shape, Text } from './types';
      import { type Name as Inline } from './types';
      import type { Foreign } from 'foreign';
      export class Thing {
        @Column() kind: Kind;
        @Column() level?: Level;
        @Column() mixed: Mixed;
        @Column() text: Text;
        @Column() name: Name | null;
        @Column() inline: Inline;
        @Column() oneKind: OneKind;
        @Column() count: Count;
        @Column() shape: Shape;
        @Column() names: Name[];
        @Column() foreign: Foreign;
        @Column() key: Key;
        @Column() passed: Passed;
        @Column() inPlace: import('./keys').Key;
        @Column() whatever: Whatever;
        @Column() get read(): Name { return 'x'; }
        @Column() set written(value: Level) {}
        @Column() address: Address;
      }
      type Whatever = any;`,
    // Columns an entity embeds, in a file of another name and with the decorator written in other ways.
    'src/address.ts': `
      import * as orm from './column';
      import { Column as Stored } from './column';
      import type { Text } from './types';
      export class Address {
        @orm.Column() qualified: Text;
        @Stored() renamed: Text;
      }`,
    // A type of a package that reaches the column through a file of the backend.
    'src/keys.ts': `
      import type { Names } from 'foreign';
      import 'declared';
      export type Key = keyof Names;
      export type { Foreign as Passed } from 'foreign';`,
    'src/declared.d.ts': `
      declare module 'declared';
      declare module 'virtual:*' { export type Id = string; }`,
    // Types no import brings.
    'src/globals.ts': `
      export {};
      declare global { interface HasId { id: string } interface Shared { a: string } type Flag = 1 | 2; }`,
    'src/main.ts': "import 'extension'; import 'source'; import '../outside/extra';",
    'src/late.ts': "export const tick = /`/; void import('late');",
    'node_modules/source/index.ts': 'export {}; declare global { type SourceText = string; }',
    'node_modules/late/index.d.ts': 'export {}; declare global { type LateText = string; }',
    'outside/extra.ts': 'export {}; declare global { type OutsideText = string; }',
    'node_modules/extension/index.d.ts': `
      export {};
      declare global { type PackageText = string; interface PackageShared { a: string } }`,
    // A package only this directory has.
    'src/sub/main.ts': "import 'nested';",
    'src/sub/node_modules/nested/index.d.ts': 'export {}; declare global { type NestedText = string; }',
    'src/library.ts': '/// <reference lib="dom" />\nexport {};',
    'src/reference.ts': '/// <reference types="referenced" />\nexport {};',
    'node_modules/referenced/index.d.ts': 'type Referenced = string;',
    'src/lib.d.ts': 'export as namespace Lib; export type Kind = string;',
    'src/script.ts': 'type GlobalText = string; interface Shared {} interface PackageShared {}',
    'src/registry.ts': `
      export interface Registry {}
      export type PackageKey = keyof PackageShared;
      export type Title = Document['title'];
      export type RegistryKey = keyof Registry;
      export type SharedKey = keyof Shared;`,
    'src/extension.ts': `
      import './registry';
      declare module './registry' { interface Registry { a: string } }`,
    // Columns in a file no entity imports, beside an import the type check is told to pass over.
    'src/ledger.ts': `
      import { Column } from './column';
      import type { PackageKey, RegistryKey, SharedKey, Title } from './registry';
      import type { Level } from './types';
      import type { Id } from 'virtual:ids';
      // @ts-ignore
      import type { Extra } from 'optional';
      export class Ledger implements HasId {
        @Column() id: Id;
        @Column() flag: Flag;
        @Column() globalText: GlobalText;
        @Column() packageText: PackageText;
        @Column() packageKey: PackageKey;
        @Column() sourceText: SourceText;
        @Column() lateText: LateText;
        @Column() outsideText: OutsideText;
        @Column() nestedText: NestedText;
        @Column() title: Title;
        @Column() referenced: Referenced;
        @Column() namespaced: Lib.Kind;
        @Column() registryKey: RegistryKey;
        @Column() sharedKey: SharedKey;
        @Column() ledgerLevel: Level;
        @Column() get both(): Id { return ''; }
        set both(value: Id) {}
        extra: Extra;
      }`,
    'node_modules/foreign/package.json': '{"name":"foreign","version":"1.0.0","types":"index.d.ts"}',
    'node_modules/foreign/index.d.ts': "export * from './kinds';",
    'node_modules/foreign/kinds.d.ts': `
      export declare enum Foreign { A = 'a' }
      export interface Names { first: string; last: string }`,
  });

  for (const name of ['thing.entity', 'address', 'ledger']) {
    const [built, full] = fieldTypes(root, name);
    assert.ok(full.length);
    assert.deepEqual(built, full);
  }
  const { address, ...types } = load('thing.entity.js');
  assert.equal(address.name, 'Address');
  assert.deepEqual(types, {
    qualified: String,
    renamed: String,
    kind: String,
    level: Number,
    mixed: Object,
    text: String,
    name: String,
    inline: String,
    oneKind: String,
    count: Number,
    shape: Object,
    names: Array,
    foreign: String,
    key: String,
    passed: String,
    // TypeScript names no type for one imported in place.
    inPlace: Object,
    whatever: Object,
    read: String,
    written: Number,
  });
  const all = load('ledger.js');
  const added = Object.fromEntries(Object.entries(all).filter(([name]) => name !== 'address' && !(name in types)));
  assert.deepEqual(added, {
    id: String,
    flag: Number,
    globalText: String,
    packageText: String,
    packageKey: String,
    sourceText: String,
    lateText: String,
    outsideText: String,
    nestedText: String,
    title: String,
    referenced: String,
    namespaced: String,
    registryKey: String,
    sharedKey: String,
    ledgerLevel: Number,
    both: String,
  });
});

test('a column whose type cannot be determined stops the build, which names what is missing', (t) => {
  const buildWith = (field, lost, name = 'lost.ts', broken = '', options = {}) => {
    const files = {
      'node_modules/broken/index.d.ts': broken,
      [`src/${name}`]: lost,
      'src/thing.entity.ts': `
        import { Column } from './column';
        import type { Lost } from './lost';
        type Keys = keyof Lost;
        export class Thing {
          @Column() ${field}
        }`,
    };
    return buildColumns(t, files, options);
  };

  const fields = [
    'lost: Lost;',
    'lost: Lost | null;',
    'lost: Keys;',
    'set lost(value: Lost) {}',
    "get lost(): string { return ''; } set lost(value: Lost) {}",
  ];
  for (const field of fields) {
    assert.throws(() => buildWith(field, 'export type Other = string;'), /thing\.entity\.ts.*no exported member.*Lost/);
  }
  // The name is there, but leads nowhere in the file it comes from.
  for (const [lost, message] of [
    ["export type { Lost } from './missing';", /lost\.ts.*Cannot find module '\.\/missing'/],
    ["export type { Lost } from 'missing';", /lost\.ts.*Cannot find module 'missing'/],
    ['export type Lost = keyof Nowhere;', /lost\.ts.*Cannot find name 'Nowhere'/],
  ]) {
    assert.throws(() => buildWith('lost: Lost;', lost), message);
  }
  const declared = 'export type Lost = Nowhere;';
  assert.throws(() => buildWith('lost: Lost;', declared, 'lost.d.ts'), /lost\.d\.ts.*Cannot find name 'Nowhere'/);
  assert.throws(
    () => buildWith('lost: Lost;', "export type { Lost } from 'broken';", 'lost.ts', declared),
    /thing\.entity\.ts: cannot determine the type of lost/,
  );
  const found = 'export type Lost = string;';
  assert.throws(() => buildWith('lost: ;', found), /thing\.entity\.ts.*Type expected/);
  assert.throws(
    () => buildWith('lost: Lost;', found, 'lost.ts', '', { types: ['absent'], noEmitOnError: true }),
    /Cannot find type definition file for 'absent'/,
  );
  assert.throws(
    () => buildWith('lost: Lost;', found, 'lost.ts', '', { emitDecoratorMetadata: 'true' }),
    /'emitDecoratorMetadata' requires a value of type boolean/,
  );
});

test('options that need one the build switches off do not stop it', (t) => {
  const files = {
    'src/thing.entity.ts': `
      import { Column } from './column';
      import type { Text } from './types';
      export class Thing { @Column() text: Text; }`,
  };
  for (const options of [
    { declaration: true, declarationMap: true },
    { sourceMap: true, inlineSources: true },
    { composite: true, tsBuildInfoFile: './dist/info' },
  ]) {
    assert.equal(buildColumns(t, files, options).load('thing.entity.js').text, String);
  }
});

test('a file the configuration does not list is built when another one imports it', (t) => {
  const { load } = buildColumns(t, {
    'src/main.ts': "export { Outer } from '../outside/outer';",
    'outside/outer.ts': `
      import { Column } from '../src/column';
      import type { Text } from '../src/types';
      import type { Key } from '../..types/key';
      import { inner } from './inner';
      export class Outer { static inner = inner; @Column() text: Text; @Column() key: Key; }`,
    'outside/inner.ts': 'export const inner = 1;',
    // Inside the API, although its path begins with two dots.
    '..types/key.d.ts': 'export type Key = string;',
  });
  const { text, key } = load('main.js');
  assert.deepEqual([text, key], [String, String]);

  // The same with the other extensions of TypeScript.
  const nodenext = { module: 'nodenext', moduleResolution: 'nodenext' };
  const { load: loadOther, root } = buildColumns(
    t,
    {
      'src/main.ts': `
        export { Outer } from '../outside/outer.cjs';
        export { view } from '../outside/view.js';
        void import('../outside/late.mjs');`,
      'outside/view.tsx': 'export const view = 1;',
      'outside/outer.cts': `
        import { Column } from '../src/column';
        import type { Text } from '../src/types';
        export class Outer { @Column() text: Text; }`,
      'outside/late.mts': 'export const late = 1;',
    },
    { ...nodenext, jsx: 'react' },
  );
  assert.match(fs.readFileSync(path.join(root, 'dist', 'outside', 'late.mjs'), 'utf8'), /^export const late = 1;/m);
  assert.equal(loadOther('main.js').text, String);

  const lone = 'export type Lone = string;';
  const outside = directoryWith(t, { 'lone.ts': lone, 'lone.cts': lone, 'declared.d.ts': lone });
  for (const [name, options, message] of [
    ['lone', {}, /lone\.ts is imported, but outside the API/],
    ['lone.cjs', nodenext, /lone\.cts is imported, but outside the API/],
    ['declared', {}, /declared\.d\.ts is imported, but outside the API/],
  ]) {
    const files = {
      'src/thing.entity.ts': `
        import { Column } from './column';
        import type { Lone } from '${path.join(outside, name)}';
        export class Thing { @Column() lone: Lone; }`,
    };
    assert.throws(() => buildColumns(t, files, options), message);
  }
});

test('a package is read as the import of each file finds it', (t) => {
  const exported = { import: { types: './import.d.mts' }, require: { types: './require.d.cts' } };
  const files = {
    'src/thing.entity.ts': `
      import { Column } from './column';
      export class Thing { @Column() dual: Dual; }`,
    'node_modules/dual/package.json': JSON.stringify({ name: 'dual', version: '1.0.0', exports: { '.': exported } }),
    'node_modules/dual/import.d.mts': 'export {}; declare global { type Dual = string; }',
    'node_modules/dual/require.d.cts': 'export {}; declare global { type Dual = number; }',
  };
  // `import()` finds the types for `import`, and a static import those for the format of its own file.
  for (const [name, code, type] of [
    ['late.ts', "export {}; void import('dual');", String],
    ['late.mts', "import 'dual';", String],
    ['late.cts', "import 'dual';", Number],
  ]) {
    const options = { module: 'nodenext', moduleResolution: 'nodenext' };
    const { load } = buildColumns(t, { ...files, [`src/${name}`]: code }, options);
    assert.equal(load('thing.entity.js').dual, type);
  }
});

test('the type of an imported name is read from what is there at run time', () => {
  assert.equal(typeOf(Map), Map);
  assert.equal(typeOf({ A: 'a' }), String);
  assert.equal(typeOf({ 0: 'LOW', LOW: 0 }), Number);
  assert.equal(typeOf({ A: 'a', ONE: 1 }), Object);
  assert.equal(typeOf(false), Object);
});

test('an API whose configuration cannot be read is not built', (t) => {
  const root = directoryWith(t, { 'package.json': '{}', 'nest-cli.json': '{"compilerOptions":{"assets":[]}}' });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(root, 'node_modules'));

  assert.throws(() => build(root), /tsconfig\.build\.json/);
});

test('the built copy of the API gets the settings the pages need, and a missing one stops the build', (t) => {
  const [config, products, chains] = [
    'config/config.js',
    'config/environments/loc.js',
    'integration/alchemy/services/alchemy.service.js',
  ].map((name) => `dist/src/${name}`);
  const root = directoryWith(t, {
    [chains]: '{ network: alchemyNetwork, }',
    [config]: 'return `http://localhost:${this.port}/${version}`;',
    [products]:
      'products: {\n  swap: false, // checked\n  custody: true,\n  realUnit: false,\n  realUnitSell: false,\n}',
  });
  const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

  configure(root);
  assert.equal(read(chains), "{ network: alchemyNetwork, url: 'http://127.0.0.1:3998', }");
  assert.equal(read(config), 'return `http://localhost:3000/${version}`;');
  assert.equal(
    read(products),
    'products: {\n  swap: true, // checked\n  custody: true,\n  realUnit: true,\n  realUnitSell: false,\n}',
  );
  assert.throws(() => configure(root), / of the API does not hold .* once/);
});

test('the app is built without the type check and a cache and minified one bundle after the other', async (t) => {
  // The configuration of the app itself needs that of react-scripts; a stand-in shows what is changed in it.
  const overrides = path.join(ROOT, 'config-overrides.js');
  const file = path.join(SCRIPTS, 'page-stack-app-build.js');
  t.after(() => [overrides, file].forEach((name) => delete require.cache[name]));
  require.cache[overrides] = { id: overrides, filename: overrides, loaded: true, exports: { webpack: (it) => it } };
  let running = 0;
  const minify = async (name) => {
    assert.equal(++running, 1);
    await new Promise((resolve) => setImmediate(resolve));
    running--;
    if (name === 'broken') throw new Error(name);
    return name;
  };
  class TerserPlugin {
    options = { parallel: true, minimizer: { implementation: minify } };
  }
  class ForkTsCheckerWebpackPlugin {}
  class Other {}
  const optimization = { minimizer: [new Other(), new TerserPlugin()] };
  const plugins = [new ForkTsCheckerWebpackPlugin(), new Other()];

  const babel = () => ({ loader: 'babel-loader', options: { cacheDirectory: true, cacheCompression: false } });
  const module = { rules: [{ oneOf: [babel(), { use: ['style-loader', babel()] }] }] };

  const config = require(file).webpack({ cache: {}, module, optimization, plugins }, 'production');
  assert.equal(config.cache, false);
  const [plain, nested] = config.module.rules[0].oneOf;
  assert.deepEqual(
    [plain, nested.use[1]].map(({ options }) => options.cacheDirectory),
    [false, false],
  );
  assert.deepEqual(config.plugins, [plugins[1]]);
  const { parallel, minimizer } = config.optimization.minimizer[1].options;
  assert.equal(parallel, false);
  const results = await Promise.allSettled(['a', 'broken', 'b'].map((name) => minimizer.implementation(name)));
  assert.deepEqual(
    results.map((result) => result.value ?? result.reason.message),
    ['a', 'broken', 'b'],
  );
});

test('the stand-in for the test chain answers the calls about the prize wallet and refuses others', async (t) => {
  const server = createIndexer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const call = async (method, params) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 7, method, params });
    return (await fetch(`http://127.0.0.1:${server.address().port}/key`, { method: 'POST', body })).json();
  };

  assert.deepEqual(await call('eth_getBalance', ['0x1', 'latest']), {
    jsonrpc: '2.0',
    id: 7,
    result: '0xde0b6b3a7640000',
  });
  const { result } = await call('alchemy_getTokenBalances', ['0x1', ['0x2']]);
  assert.deepEqual(result, {
    address: '0x1',
    tokenBalances: [{ contractAddress: '0x2', tokenBalance: '0x64', error: null }],
  });
  assert.equal((await call('eth_sendRawTransaction', ['0x'])).error.code, -32601);
});

test('the stand-in for the RealUnit indexer answers the queries of the API', async (t) => {
  const server = createIndexer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const ask = async (name, id) => {
    const body = JSON.stringify({ query: `\n  query ${name}($id: String!) {}`, variables: { id } });
    return (await fetch(`http://127.0.0.1:${server.address().port}`, { method: 'POST', body })).json();
  };
  const [{ address, balance }] = HOLDERS;

  const { totalSupplys, accounts } = (await ask('HoldersInformationPaginated')).data;
  assert.equal(totalSupplys.items[0].value, '1000');
  assert.deepEqual([accounts.totalCount, accounts.items[0]], [HOLDERS.length, { address, balance }]);
  assert.equal((await ask('TokenInfo')).data.changeTotalShares.items[0].total, '1000');
  assert.equal((await ask('HolderBalances')).data.historicalBalances.items[0].balance, balance);
  assert.equal((await ask('AccountSummary', address)).data.account.historicalBalances.items[0].balance, balance);
  assert.equal((await ask('AccountHistory', address)).data.account.history.items[0].transfer.to, address);
  assert.equal((await ask('AccountSummary', 'unknown')).data.account, null);
  assert.equal((await ask('Other')).errors.length, 1);
});

test('the stand-in for the RealUnit indexer refuses a body it cannot read and goes on', async (t) => {
  const server = createIndexer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const post = (body) => fetch(`http://127.0.0.1:${server.address().port}`, { method: 'POST', body });

  assert.equal((await post('no json')).status, 400);
  assert.equal((await post('')).status, 200);
});

test('the stand-in for the bank issues an IBAN no bank has, signed, and answers nothing else', async (t) => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const server = createBank(privateKey);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const call = async (method, url, body, write = JSON.stringify) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`, {
      method,
      body: body && write(body),
    });
    const text = await response.text();
    assert.equal(response.headers.get('algorithm'), 'rsa-sha512');
    const verify = createVerify('sha512').update(text);
    assert.ok(verify.verify(publicKey, response.headers.get('signature'), 'base64'));
    return { status: response.status, answer: JSON.parse(text) };
  };
  const request = { referenceAccountIban: 'LI5600000FRICKEUR0001', description: 'reference' };

  assert.equal((await call('POST', '/authorize', { key: 'x' })).answer.token.split('.').length, 3);
  const { answer: created } = await call('POST', '/virtual-ibans', request);
  assert.deepEqual({ ...created, ...request, state: 'PREPARED' }, created);
  assert.match(created.vban, /^LI\d\d00000\d{12}$/);
  assert.notEqual((await call('POST', '/virtual-ibans', request)).answer.vban, created.vban);
  const approve = (vban) => call('PUT', '/virtual-ibans/activations/approvals', { vban });
  assert.deepEqual((await approve(created.vban)).answer, { ...created, state: 'ACTIVE' });
  assert.equal((await approve('other')).status, 404);
  assert.equal((await call('GET', '/accounts/x')).status, 404);
  assert.equal((await call('POST', '/virtual-ibans', 'no json', String)).status, 400);
  assert.equal((await call('GET', '/')).status, 200);
});

test('the IBANs of the stand-in have the right check digits', () => {
  for (const number of [1, 2, 987654321012]) {
    const iban = ibanOf(number);
    const digits = `${iban.slice(4)}${iban.slice(0, 4)}`.replace(/[A-Z]/g, (letter) => letter.charCodeAt(0) - 55);
    assert.equal(iban.length, 21);
    assert.equal(BigInt(digits) % 97n, 1n);
  }
});

test('the app is served as nginx.conf serves it', async (t) => {
  const root = directoryWith(t, {
    'index.html': 'index',
    'wallet.html': 'wallet',
    'static/a b.js': 'code',
    'static/x.bin': 'data',
  });
  const server = createServer(root);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const get = async (url) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`);
    return `${response.status} ${response.headers.get('content-type')} ${await response.text()}`;
  };

  assert.equal(await get('/buy?x=1'), '200 text/html index');
  assert.equal(await get('/static'), '200 text/html index');
  assert.equal(await get('/%2e%2e/%2e%2e/etc/passwd'), '200 text/html index');
  assert.equal(await get('/wallet'), '200 text/html wallet');
  assert.equal(await get('/wallet/new'), '200 text/html wallet');
  assert.equal(await get('/wallets'), '200 text/html index');
  assert.equal(await get('/static/a%20b.js'), '200 application/javascript code');
  assert.equal(await get('/static/x.bin'), '200 application/octet-stream data');
});

test('packages that cannot be installed end the build', (t) => {
  const root = directoryWith(t, { 'bin/npm': '#!/bin/sh\nexit 3\n' });
  fs.chmodSync(path.join(root, 'bin/npm'), 0o755);
  const source = fs.readFileSync(path.join(SCRIPTS, 'page-stack.sh'), 'utf8');
  const install = /^install_packages\(\) \{\n[\s\S]*?^\}/m.exec(source)[0];
  const env = { ...process.env, PATH: `${path.join(root, 'bin')}:${process.env.PATH}` };

  const { status, stdout } = spawnSync('bash', ['-c', `${install}\ninstall_packages && echo built`], {
    cwd: root,
    env,
  });
  assert.equal(status, 3);
  assert.equal(`${stdout}`, '');
});

test('the script refuses wrong arguments and a directory that is not empty', (t) => {
  const root = directoryWith(t, { file: '' });
  const call = (...args) => spawnSync('bash', [path.join(SCRIPTS, 'page-stack.sh'), ...args], { encoding: 'utf8' });

  assert.match(call().stderr, /usage/);
  assert.match(call('prepare', root).stderr, /not an empty directory/);
  assert.match(call('run', root, 'x.spec.ts').stderr, /made by prepare/);
  assert.equal(call('run', root).status, 1);
});
