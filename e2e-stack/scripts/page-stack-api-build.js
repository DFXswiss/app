'use strict';

// Builds the DFX API for page-stack.sh: file by file without the type check, whose memory a test VM of 2 GiB does not
// have (the API's own CI checks the types), with the assets nest-cli.json names. The output is that of `nest build`.
// Only files with decorated fields are translated with the type check: a database column takes its type from there.
//   node page-stack-api-build.js <checkout of the API with its packages>

const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

// How a file translated alone names the type of a decorated parameter from another file: a class, or else Object.
const IMPORTED_TYPE = /typeof \((_\w+) = typeof ([\w$.]+) !== "undefined" && \2\) === "function" \? \1 : Object/g;

// The type check knows an enum there and names the type of its values.
function typeOf(value) {
  if (typeof value === 'function') return value;
  // An enum of numbers also holds the way back, from each number to its name.
  const names = Object.keys(value || {}).filter((name) => Number.isNaN(Number(name)));
  const kinds = [...new Set(names.map((name) => typeof value[name]))].join();
  return { string: String, number: Number }[kinds] ?? Object;
}

function withTypes(code) {
  const next = code.replace(IMPORTED_TYPE, `typeOf(typeof $2 !== "undefined" && $2)`);
  return next === code ? code : `${next}\n${typeOf}\n`;
}

// Translates the files with a decorated field, as every database column is, the way the full type check does: TypeScript
// reads all they import and names the type of each field itself, also of one imported with `import type`, of which
// nothing is left at run time. It checks these files and what they use of the API, also its declaration files, because a
// type it does not find would otherwise pass as `any`. Gives the code of each file with a decorated field.
function translateWithTypes(ts, fileNames, options) {
  const fieldsOf = (node) => {
    const isField = ts.isPropertyDeclaration(node) || ts.isAccessor(node);
    const fields = isField && ts.getDecorators(node)?.length ? [node] : [];
    ts.forEachChild(node, (child) => void fields.push(...fieldsOf(child)));
    return fields;
  };
  // Others see what such a file declares without an import: it is no module, names one in `/// <reference>`, or holds
  // `declare global`, `declare module` or `export as namespace`.
  const isGlobal = (source) =>
    !ts.isExternalModule(source) ||
    source.typeReferenceDirectives.length + source.referencedFiles.length > 0 ||
    source.statements.some(
      (node) =>
        ts.isNamespaceExportDeclaration(node) ||
        (ts.isModuleDeclaration(node) && (ts.isStringLiteral(node.name) || node.name.text === 'global')),
    );
  const packages = new Set();
  const isNeeded = (file) => {
    const text = fs.readFileSync(file, 'utf8');
    for (const { fileName } of ts.preProcessFile(text).importedFiles) {
      if (!fileName.startsWith('.')) packages.add(fileName);
    }
    const source = ts.createSourceFile(file, text, options.target);
    return isGlobal(source) || fieldsOf(source).length > 0;
  };
  const files = fileNames.filter(isNeeded);
  // A package can declare something for all as well, whichever file of the API imports it.
  const declarations = [...packages]
    .map((name) => ts.resolveModuleName(name, fileNames[0], options, ts.sys).resolvedModule)
    .filter((module) => module?.isExternalLibraryImport && /\.d\.[cm]?ts$/.test(module.resolvedFileName))
    .map(({ resolvedFileName }) => resolvedFileName);
  // With `skipLibCheck` TypeScript would pass over the declaration files of the API as well.
  const program = ts.createProgram([...files, ...declarations], { ...options, skipLibCheck: false });
  const checker = program.getTypeChecker();

  const sources = program.getSourceFiles().filter(({ fileName }) => !fileName.includes('/node_modules/'));
  const errors = [
    ...program.getOptionsDiagnostics(),
    ...sources.flatMap((source) => [
      ...program.getSyntacticDiagnostics(source),
      ...program.getSemanticDiagnostics(source),
    ]),
    ...program.getGlobalDiagnostics(),
  ];
  assert(!errors.length, ts.formatDiagnostics(errors, ts.createCompilerHost(options)));

  const codes = new Map();
  for (const source of sources) {
    const fields = fieldsOf(source);
    for (const field of fields) {
      // So names the checker what a package, whose files are not checked, does not find; `any` on purpose it names `any`.
      const isKnown = checker.getTypeAtLocation(field).intrinsicName !== 'error';
      assert(isKnown, `${source.fileName}: cannot determine the type of ${field.name.getText()}`);
    }
    if (!fields.length) continue;
    program.emit(source, (_, text) => codes.set(source.fileName, text));
    assert(codes.has(source.fileName), `${source.fileName}: TypeScript gives no code`);
  }
  return codes;
}

function build(root) {
  const ts = createRequire(path.join(root, 'package.json'))('typescript');
  const { assets } = JSON.parse(fs.readFileSync(path.join(root, 'nest-cli.json'), 'utf8')).compilerOptions;
  const { fileNames, options } = ts.getParsedCommandLineOfConfigFile(
    path.join(root, 'tsconfig.build.json'),
    { declaration: false, incremental: false, sourceMap: false },
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: ({ messageText }) => assert(false, messageText) },
  );
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };

  const files = fileNames.filter((name) => /(?<!\.d)\.ts$/.test(name));
  const codes = translateWithTypes(ts, fileNames, options);
  const translateAlone = (file) =>
    ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: options, fileName: file }).outputText;
  for (const file of files) {
    const target = path.join(root, 'dist', path.relative(root, file)).replace(/\.ts$/, '.js');
    write(target, codes.get(file) ?? withTypes(translateAlone(file)));
  }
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
