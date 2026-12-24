'use strict';

/*
 * Every page of the router (`Routes` in src/App.tsx): `/example/{id}`. A route
 * without an element of its own is no page: a redirect (loader only) and a group that only holds children.
 */

const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// What this reader does not know (a spread, a shorthand, a page given as `Component` or `lazy`) is an error, never a
// missing page.
function assertReadable(route) {
  const unread = route.properties.find(
    (p) => !ts.isPropertyAssignment(p) || ['Component', 'lazy'].includes(p.name.getText()),
  );
  if (unread) throw new Error(`cannot read ${unread.getText()}`);
}

function property(route, name) {
  return route.properties.find((p) => p.name?.getText() === name)?.initializer;
}

function pagesOf(list, parent) {
  if (!ts.isArrayLiteralExpression(list)) throw new Error(`not a list of routes: ${list.getText()}`);

  return list.elements.flatMap((route) => {
    if (!ts.isObjectLiteralExpression(route)) throw new Error(`not a route: ${route.getText()}`);
    assertReadable(route);
    const own = property(route, 'path');
    if (own && !ts.isStringLiteralLike(own)) throw new Error(`cannot resolve ${own.getText()}`);

    const segments = [...parent, ...(own?.text ?? '').split('/').filter(Boolean)];
    const children = property(route, 'children');
    if (children) return pagesOf(children, segments);
    return property(route, 'element') ? [`/${segments.join('/')}`.replace(/:(\w+)/g, '{$1}')] : [];
  });
}

function pagesOfSource(text) {
  const source = ts.createSourceFile('App.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const routes = source.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => [...statement.declarationList.declarations])
    .find((declaration) => declaration.name.getText() === 'Routes');
  if (!routes) throw new Error('src/App.tsx declares no Routes');
  return [...new Set(pagesOf(routes.initializer, []))];
}

function listEndpoints(root) {
  return pagesOfSource(fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8'));
}

module.exports = { listEndpoints, pagesOfSource };
