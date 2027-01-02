'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { emptyRoutesOfSource, listEndpoints, pagesOfSource, redirectsOfSource } = require('./routes');
const { ROOT } = require('./update');

test('gives every route with an element its full path, an index route the path of its parent', () => {
  const pages = pagesOfSource(`
    export const Routes = [{ path: '/', element: <Layout />, errorElement: <E />, children: [
      { index: true, element: <Home /> },
      { path: 'tx/:id/:secret', element: <Tx /> },
      { path: 'support', element: <Support /> },
      { path: 'support', element: <Outlet />, children: [{ path: 'chat', element: <Chat /> }] },
      { path: 'group', children: [{ index: true, element: <G /> }, { path: 'a', element: <A /> }] },
      { path: 'compliance/*', element: <NotFound /> },
    ] }];`);

  assert.deepEqual(pages, [
    '/',
    '/tx/{id}/{secret}',
    '/support',
    '/support/chat',
    '/group',
    '/group/a',
    '/compliance/*',
  ]);
});

test('leaves out a redirect, which shows no page', () => {
  const source = `const Routes = [{ path: 'old', loader: () => redirect('/new') }];`;

  assert.deepEqual(pagesOfSource(source), []);
  assert.deepEqual(redirectsOfSource(source), ['/old']);
  assert.deepEqual(emptyRoutesOfSource(source), []);
});

test('names a route that neither shows nor redirects, and takes it for no page', () => {
  const source = `const Routes = [{ path: 'a', errorElement: <E /> }, { path: 'b', element: <B /> }];`;

  assert.deepEqual(emptyRoutesOfSource(source), ['/a']);
  assert.deepEqual(pagesOfSource(source), ['/b']);
  assert.deepEqual(redirectsOfSource(source), []);
});

test('fails on routes it cannot read instead of leaving a page out', () => {
  assert.throws(() => pagesOfSource('const Other = [];'), /declares no Routes/);
  assert.throws(() => pagesOfSource('const Routes = build();'), /not a list of routes/);
  assert.throws(() => pagesOfSource('const Routes = [...more];'), /not a route/);
  assert.throws(() => pagesOfSource('const Routes = [{ path: PATH, element: <A /> }];'), /cannot resolve PATH/);
  for (const unread of [
    '...page',
    'element',
    '"element": <A />',
    '[KEY]: 1',
    'Component: A',
    'lazy: () => import("./a")',
  ]) {
    assert.throws(() => pagesOfSource(`const Routes = [{ path: 'a', ${unread} }];`), /cannot read/, unread);
  }
});

test('fails on a layout whose own path no route gives', () => {
  const layout = `{ path: 'a', element: <Layout />, children: [{ path: 'b', element: <B /> }] }`;

  assert.throws(() => pagesOfSource(`const Routes = [${layout}];`), /cannot tell whether \/a is a page/);
  assert.deepEqual(pagesOfSource(`const Routes = [{ path: 'a', element: <A /> }, ${layout}];`), ['/a', '/a/b']);
});

test('takes a layout without a path of its own, or whose own path is a redirect, for no page', () => {
  const page = `{ path: 'b', element: <B /> }`;
  const redirect = `{ index: true, loader: () => redirect('/a/b') }`;

  assert.deepEqual(pagesOfSource(`const Routes = [{ element: <Layout />, children: [${page}] }];`), ['/b']);
  assert.deepEqual(
    pagesOfSource(`const Routes = [{ path: 'a', element: <Layout />, children: [${redirect}, ${page}] }];`),
    ['/a/b'],
  );
});

test('finds the pages of the app', () => {
  const pages = listEndpoints(ROOT);

  assert.equal(new Set(pages).size, pages.length);
  for (const page of ['/', '/buy', '/tx/{id}', '/dashboard/financial/history/expenses']) {
    assert.ok(pages.includes(page), page);
  }
});
