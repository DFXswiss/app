'use strict';

/*
 * Every page of the router (`Routes` in src/App.tsx): `/example/{id}`. A route
 * without an element of its own is no page: a redirect (loader only) and a group that only holds children.
 */

const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// What this reader does not know (a spread, a shorthand, a quoted or computed name, a page given as `Component` or
// `lazy`) is an error, never a missing page.
function assertReadable(route) {
  const unread = route.properties.find(
    (p) => !ts.isPropertyAssignment(p) || !ts.isIdentifier(p.name) || ['Component', 'lazy'].includes(p.name.text),
  );
  if (unread) throw new Error(`cannot read ${unread.getText()}`);
}

function property(route, name) {
  return route.properties.find((p) => p.name?.getText() === name)?.initializer;
}

const pathOf = (segments) => `/${segments.join('/')}`.replace(/:(\w+)/g, '{$1}');

// Collects the path of every page with its element, in `layouts` that of every route with a path of its own which wraps
// its children in an element, and in `redirects` that of every route which only sends its visitor on.
function pagesOf(list, parent, layouts, redirects) {
  if (!ts.isArrayLiteralExpression(list)) throw new Error(`not a list of routes: ${list.getText()}`);

  return list.elements.flatMap((route) => {
    if (!ts.isObjectLiteralExpression(route)) throw new Error(`not a route: ${route.getText()}`);
    assertReadable(route);
    const own = property(route, 'path');
    if (own && !ts.isStringLiteralLike(own)) throw new Error(`cannot resolve ${own.getText()}`);

    const segments = [...parent, ...(own?.text ?? '').split('/').filter(Boolean)];
    const children = property(route, 'children');
    const element = property(route, 'element');
    if (children) {
      if (element && own) layouts.push(pathOf(segments));
      return pagesOf(children, segments, layouts, redirects);
    }
    if (element) return [[pathOf(segments), element]];
    if (property(route, 'loader')) redirects.push(pathOf(segments));
    return [];
  });
}

const parse = (text) => ts.createSourceFile('App.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

const declarationsOf = (source) =>
  source.statements.filter(ts.isVariableStatement).flatMap((statement) => [...statement.declarationList.declarations]);

// Every page with the elements its routes show.
function elementsOf(source) {
  const routes = declarationsOf(source).find((declaration) => declaration.name.getText() === 'Routes');
  if (!routes) throw new Error('src/App.tsx declares no Routes');

  const layouts = [];
  const redirects = [];
  const pages = new Map();
  for (const [page, element] of pagesOf(routes.initializer, [], layouts, redirects)) {
    pages.set(page, [...(pages.get(page) ?? []), element]);
  }
  // Opened at its own path, a layout shows its element; without an index route or a route beside it that page has no row.
  const missing = layouts.find((layout) => !pages.has(layout) && !redirects.includes(layout));
  if (missing) throw new Error(`cannot tell whether ${missing} is a page: no route gives its own path`);
  return pages;
}

const pagesOfSource = (text) => [...elementsOf(parse(text)).keys()];

function visit(node, take) {
  take(node);
  ts.forEachChild(node, (child) => visit(child, take));
}

// The modules a source file imports for its code, by the local name of what it takes; an import of types only is none,
// and one without a name (a style sheet) or with `* as` stands under its module.
function importsOfSource(text) {
  const imports = [];
  for (const statement of parse(text).statements) {
    const isImport = ts.isImportDeclaration(statement);
    const isExport = ts.isExportDeclaration(statement) && statement.moduleSpecifier;
    if (!isImport && !isExport) continue;
    const { importClause: clause, moduleSpecifier } = statement;
    const named = isImport ? clause?.namedBindings : statement.exportClause;
    const elements = named?.elements;
    const isTypeOnly =
      clause?.isTypeOnly ||
      statement.isTypeOnly ||
      (!clause?.name && elements?.length && elements.every((element) => element.isTypeOnly));
    if (isTypeOnly) continue;
    const names = [clause?.name, ...(elements ?? [])].filter(Boolean).map((e) => (e.name ?? e).getText());
    imports.push({ module: moduleSpecifier.text, names });
  }
  return imports;
}

// Every page with the modules its route shows: the components without children in its elements (what stands around them
// is a frame of many pages), imported at the top or by `import()`.
function screensOfSource(text) {
  const source = parse(text);
  const modules = new Map(importsOfSource(text).flatMap(({ module, names }) => names.map((name) => [name, module])));
  for (const { name, initializer } of declarationsOf(source)) {
    if (!initializer || name.getText() === 'Routes') continue;
    visit(initializer, (node) => {
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        modules.set(name.getText(), node.arguments[0].text);
      }
    });
  }

  const screens = new Map();
  for (const [page, elements] of elementsOf(source)) {
    const own = new Set();
    for (const element of elements) {
      visit(element, (node) => {
        const module = ts.isJsxSelfClosingElement(node) && modules.get(node.tagName.getText());
        if (module) own.add(module);
      });
    }
    if (!own.size) throw new Error(`cannot tell which file ${page} shows`);
    screens.set(page, [...own]);
  }
  return screens;
}

function listEndpoints(root) {
  return pagesOfSource(fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8'));
}

module.exports = { importsOfSource, listEndpoints, pagesOfSource, screensOfSource };
