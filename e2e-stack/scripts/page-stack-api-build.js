'use strict';

// Builds the DFX API for page-stack.sh: file by file without the type check, whose memory a test VM of 2 GiB does not
// have (the API's own CI checks the types), with the assets nest-cli.json names. The output is that of `nest build`.
// Only the files with database columns are translated together with what they import: a column takes its type from there.
//   node page-stack-api-build.js <checkout of the API with its packages>

const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

// How a file translated alone names the type of a decorated field from another file: a class, or else Object.
const IMPORTED_TYPE = /typeof \((_\w+) = typeof ([\w$.]+) !== "undefined" && \2\) === "function" \? \1 : Object/g;

// The type check knows an enum there and names the type of its values, which the database columns need.
function typeOf(value, isEntity) {
  if (typeof value === 'function') return value;
  // Nothing is there at run time for a type alias, so a column would get a guessed type.
  if (!value && isEntity) throw new Error('page-stack-api-build.js cannot determine the type of a column');
  // An enum of numbers also holds the way back, from each number to its name.
  const names = Object.keys(value || {}).filter((name) => Number.isNaN(Number(name)));
  const kinds = [...new Set(names.map((name) => typeof value[name]))].join();
  return { string: String, number: Number }[kinds] ?? Object;
}

function withTypes(code, isEntity) {
  const next = code.replace(IMPORTED_TYPE, `typeOf(typeof $2 !== "undefined" && $2, ${isEntity})`);
  return next === code ? code : `${next}\n${typeOf}\n`;
}

// An entity, or a class whose columns entities embed.
function hasColumns(file) {
  return file.endsWith('.entity.ts') || /^\s*@\w*Column\(/m.test(fs.readFileSync(file, 'utf8'));
}

// Translates files with database columns as the full type check does: TypeScript itself names the type of each field,
// also of one imported with `import type`, of which nothing is left at run time. The files they import are read, but of
// the packages, because of the memory, only those they import a type from; an enum or a class of another package is
// found at run time (typeOf).
function translatorWithTypes(ts, files, options) {
  const host = ts.createCompilerHost(options);
  const importsType = (source, name) =>
    source.statements.some(
      ({ importClause: clause, moduleSpecifier }) =>
        moduleSpecifier?.text === name &&
        (clause?.isTypeOnly || clause?.namedBindings?.elements?.some(({ isTypeOnly }) => isTypeOnly)),
    );
  host.resolveModuleNameLiterals = (names, from, _redirect, _options, source) =>
    names.map(({ text }) => {
      const { resolvedModule } = ts.resolveModuleName(text, from, options, host);
      const isRead =
        !resolvedModule?.isExternalLibraryImport ||
        from.includes('/node_modules/') ||
        (files.includes(from) && importsType(source, text));
      return { resolvedModule: isRead ? resolvedModule : undefined };
    });
  const program = ts.createProgram(files, options, host);
  const checker = program.getTypeChecker();

  const isTypeImport = (node) =>
    ts.isIdentifier(node)
      ? !!checker.getSymbolAtLocation(node)?.declarations?.some(ts.isTypeOnlyImportDeclaration)
      : !!ts.forEachChild(node, isTypeImport);
  // `any` is what the checker knows of a type it does not find: one of a package not read, or of a missing file.
  const check = (node) => {
    const isField = ts.isPropertyDeclaration(node) || ts.isAccessor(node);
    if (isField && node.type && ts.getDecorators(node)?.length && isTypeImport(node.type)) {
      const isKnown = !(checker.getTypeFromTypeNode(node.type).flags & ts.TypeFlags.Any);
      assert(isKnown, `${node.getSourceFile().fileName}: cannot determine the type of ${node.name.getText()}`);
    }
    ts.forEachChild(node, check);
  };

  return (file) => {
    const source = program.getSourceFile(file);
    check(source);
    let code;
    program.emit(source, (_, text) => (code = text));
    return code;
  };
}

function build(root) {
  const ts = createRequire(path.join(root, 'package.json'))('typescript');
  const { assets } = JSON.parse(fs.readFileSync(path.join(root, 'nest-cli.json'), 'utf8')).compilerOptions;
  const { fileNames, options } = ts.getParsedCommandLineOfConfigFile(
    path.join(root, 'tsconfig.build.json'),
    { declaration: false, incremental: false, sourceMap: false, types: [] },
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: ({ messageText }) => assert(false, messageText) },
  );
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };

  const files = fileNames.filter((name) => /(?<!\.d)\.ts$/.test(name));
  const entities = new Set(files.filter(hasColumns));
  const translateAlone = (file) =>
    ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: options, fileName: file }).outputText;
  const translate = (names, translator, isEntity) => {
    for (const file of names) {
      const target = path.join(root, 'dist', path.relative(root, file)).replace(/\.ts$/, '.js');
      write(target, withTypes(translator(file), isEntity));
    }
  };
  translate(entities, translatorWithTypes(ts, [...entities], options), true);
  translate(
    files.filter((file) => !entities.has(file)),
    translateAlone,
    false,
  );
  // The type check would also write the JSON files the code imports.
  for (const { include, outDir } of [...assets, { include: '**/*.json', outDir: 'dist/src' }]) {
    for (const name of fs.globSync(include, { cwd: path.join(root, 'src') })) {
      const file = path.join(root, 'src', name);
      if (fs.statSync(file).isFile()) write(path.join(root, outDir, name), fs.readFileSync(file));
    }
  }
}

function assert(isTrue, message) {
  if (!isTrue) throw new Error(JSON.stringify(message));
}

// What the measured pages need and the local configuration of the API holds otherwise: the products it leaves off, and
// in the links it gives out the address the app reaches it at, that of front-api. Changed only in this copy.
const PRODUCTS = ['custody', 'realUnit', 'swap'];
const SETTINGS = {
  'config/environments/loc.js': PRODUCTS.map((product) => [
    new RegExp(`(?<=^\\s+${product}: )(?:true|false)(?=,)`, 'm'),
    'true',
  ]),
  // The RealUnit pages read the balance of the prize wallet from the test chain; page-stack-indexer.js answers.
  'integration/alchemy/services/alchemy.service.js': [
    ['network: alchemyNetwork,', "network: alchemyNetwork, url: 'http://127.0.0.1:3998',"],
  ],
  'config/config.js': [[/(?<=http:\/\/localhost:)\$\{this\.port\}/, '3000']],
};

function configure(root, settings = SETTINGS) {
  for (const [name, changes] of Object.entries(settings)) {
    const file = path.join(root, 'dist', 'src', name);
    let code = fs.readFileSync(file, 'utf8');
    for (const [setting, value] of changes) {
      const parts = code.split(setting);
      assert(parts.length === 2, `${name} of the API does not hold ${setting} once`);
      code = parts.join(value);
    }
    fs.writeFileSync(file, code);
  }
}

module.exports = { build, configure, typeOf };

if (require.main === module) {
  const root = path.resolve(process.argv[2]);
  build(root);
  configure(root);
}
