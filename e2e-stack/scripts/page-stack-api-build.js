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
// type it does not find would otherwise pass as `any`. Gives the code of each file with a decorated field, and the files
// of the API that are imported, but not listed in its configuration.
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
    [source.typeReferenceDirectives, source.libReferenceDirectives, source.referencedFiles].flat().length > 0 ||
    source.statements.some(
      (node) =>
        ts.isNamespaceExportDeclaration(node) ||
        (ts.isModuleDeclaration(node) && (ts.isStringLiteral(node.name) || node.name.text === 'global')),
    );
  const importsOf = (node) => {
    const isImportCall = ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword;
    const names = [
      node.moduleSpecifier, // of `import` and `export … from`
      ts.isExternalModuleReference(node) && node.expression, // `import … = require('…')`
      ts.isImportTypeNode(node) && node.argument.literal, // `import('…').Type`
      isImportCall && node.arguments[0],
    ];
    const literals = names.filter((found) => found && ts.isStringLiteralLike(found));
    ts.forEachChild(node, (child) => void literals.push(...importsOf(child)));
    return literals;
  };
  const cache = ts.createModuleResolutionCache(process.cwd(), (name) => name, options);
  const listed = new Set(fileNames);
  // A package, or a file the configuration does not list, can declare something for all as well, whichever file of the
  // API imports it.
  const others = new Set();
  const isNeeded = (file) => {
    const impliedNodeFormat = ts.getImpliedNodeFormatForFile(file, undefined, ts.sys, options);
    const format = { languageVersion: options.target, impliedNodeFormat };
    const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), format, true);
    for (const name of importsOf(source)) {
      // A package can hold other types for `import` than for `require`.
      const mode = ts.getModeForUsageLocation(source, name, options);
      const { resolvedModule } = ts.resolveModuleName(name.text, file, options, ts.sys, cache, undefined, mode);
      const found = resolvedModule?.resolvedFileName;
      if (/\.[cm]?tsx?$/.test(found) && !listed.has(found)) others.add(found);
    }
    return isGlobal(source) || fieldsOf(source).length > 0;
  };
  const files = fileNames.filter(isNeeded);
  // With `skipLibCheck` TypeScript would pass over the declaration files of the API as well.
  const program = ts.createProgram([...files, ...others], { ...options, skipLibCheck: false });
  const checker = program.getTypeChecker();

  const sources = program.getSourceFiles().filter(({ fileName }) => !fileName.includes('/node_modules/'));
  const errors = [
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
  return { codes, unlisted: sources.map(({ fileName }) => fileName).filter((name) => !listed.has(name)) };
}

// The files and the options of the build. Apart from `build`, so the memory of its check is free again afterwards.
function configurationOf(ts, root) {
  const configuration = ts.getParsedCommandLineOfConfigFile(
    path.join(root, 'tsconfig.build.json'),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: ({ messageText }) => assert(false, messageText) },
  );
  // Checked as it stands, with a file of TypeScript itself: some options need one that is switched off below.
  const checked = ts.createProgram([ts.getDefaultLibFilePath(configuration.options)], configuration.options);
  const errors = [...configuration.errors, ...checked.getOptionsDiagnostics()];
  assert(!errors.length, ts.formatDiagnostics(errors, ts.createCompilerHost(configuration.options)));
  // Only JavaScript is needed.
  const switchedOff = [
    'composite',
    'declaration',
    'emitDeclarationOnly',
    'incremental',
    'inlineSourceMap',
    'sourceMap',
  ];
  const options = { ...configuration.options, noEmitOnError: false };
  for (const name of switchedOff) options[name] = false;
  return { fileNames: configuration.fileNames, options };
}

function build(root) {
  const ts = createRequire(path.join(root, 'package.json'))('typescript');
  const { assets } = JSON.parse(fs.readFileSync(path.join(root, 'nest-cli.json'), 'utf8')).compilerOptions;
  const { fileNames, options } = configurationOf(ts, root);
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };

  const { codes, unlisted } = translateWithTypes(ts, fileNames, options);
  const sources = [...fileNames, ...unlisted];
  // A declaration file as well: a column can take its type from there.
  for (const file of sources) {
    assert(path.relative(root, file).split(path.sep)[0] !== '..', `${file} is imported, but outside the API`);
  }
  // JavaScript comes from .ts, .tsx, .mts and .cts, and none from a declaration file.
  const extension = /(?<!\.d)\.([cm]?)tsx?$/;
  const files = sources.filter((name) => extension.test(name));
  const translateAlone = (file) =>
    ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: options, fileName: file }).outputText;
  for (const file of files) {
    const target = path.join(root, 'dist', path.relative(root, file)).replace(extension, '.$1js');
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
