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

// Collects the path of every page, in `layouts` that of every route with a path of its own which wraps its children in
// an element, and in `redirects` that of every route which only sends its visitor on.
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
    if (element) return [pathOf(segments)];
    if (property(route, 'loader')) redirects.push(pathOf(segments));
    return [];
  });
}

function pagesOfSource(text) {
  const source = ts.createSourceFile('App.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const routes = source.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => [...statement.declarationList.declarations])
    .find((declaration) => declaration.name.getText() === 'Routes');
  if (!routes) throw new Error('src/App.tsx declares no Routes');

  const layouts = [];
  const redirects = [];
  const pages = new Set(pagesOf(routes.initializer, [], layouts, redirects));
  // Opened at its own path, a layout shows its element; without an index route or a route beside it that page has no row.
  const missing = layouts.find((layout) => !pages.has(layout) && !redirects.includes(layout));
  if (missing) throw new Error(`cannot tell whether ${missing} is a page: no route gives its own path`);
  return [...pages];
}

function listEndpoints(root) {
  return pagesOfSource(fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8'));
}

module.exports = { listEndpoints, pagesOfSource };
