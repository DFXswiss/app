'use strict';

// Builds the DFX API for page-stack.sh: file by file without the type check, whose memory a test VM of 2 GiB does not
// have (the API's own CI checks the types), with the assets nest-cli.json names. The output is that of `nest build`.
// Only the entities are translated together with what they import: a database column takes its type from there.
//   node page-stack-api-build.js <checkout of the API with its packages>

const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

// How a file translated alone names the type of a decorated field from another file: a class, or else Object.
const IMPORTED_TYPE = /typeof \((_\w+) = typeof ([\w$.]+) !== "undefined" && \2\) === "function" \? \1 : Object/g;

// The type check knows an enum there and names the type of its values, which the database columns need.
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

// Translates the entities, and of the files they import each one with a decorated field (a class whose columns an entity
// embeds is among them), as the full type check does: TypeScript reads all they import and names the type of each field
// itself, also of one imported with `import type`, of which nothing is left at run time. Gives the code of each file.
// `declarations` are the files that declare what no import brings.
function translateWithTypes(ts, entities, declarations, options) {
  const host = ts.createCompilerHost(options);
  const unresolved = [];
  host.resolveModuleNameLiterals = (names, from) =>
    names.map(({ text }) => {
      const result = ts.resolveModuleName(text, from, options, host);
      if (!result.resolvedModule && !from.includes('/node_modules/')) unresolved.push({ from, text });
      return result;
    });
  const program = ts.createProgram([...entities, ...declarations], options, host);
  const checker = program.getTypeChecker();

  const fieldsOf = (node) => {
    const isField = ts.isPropertyDeclaration(node) || ts.isAccessor(node);
    const fields = isField && ts.getDecorators(node)?.length ? [node] : [];
    ts.forEachChild(node, (child) => void fields.push(...fieldsOf(child)));
    return fields;
  };
  const codes = new Map();
  for (const source of program.getSourceFiles()) {
    const fields = source.isDeclarationFile ? [] : fieldsOf(source);
    for (const field of fields) {
      // The type of a name the checker does not find; one that is `any` on purpose has another name.
      const isKnown = checker.getTypeAtLocation(field).intrinsicName !== 'error';
      assert(isKnown, `${source.fileName}: cannot determine the type of ${field.name.getText()}`);
    }
    if (fields.length) program.emit(source, (_, text) => codes.set(source.fileName, text));
  }
  // A type made of one that is not found, such as its keys, looks like any other, so no import may lead nowhere. Modules
  // like those of Node.js have no file but a declaration.
  const declared = new Set(checker.getAmbientModules().map(({ name }) => name.slice(1, -1)));
  const missing = unresolved.filter(({ text }) => !declared.has(text));
  assert(!missing.length, missing.map(({ from, text }) => `${from}: cannot find ${text}`).join(', '));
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
  const entities = files.filter((name) => name.endsWith('.entity.ts'));
  const declarations = fileNames.filter((name) => name.endsWith('.d.ts'));
  const codes = translateWithTypes(ts, entities, declarations, options);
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
