import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { LIST, findProblems, main, readRows, screensOfRouter } from './page-inventory.mjs';

const HEAD =
  'route,screen,audience,states,visual_tests,stack_test,screen_lines,component_lines,contains,risks,status,reason,order';
const ROUTER = `
  import HomeScreen from './screens/home.screen';
  const BuyScreen = lazyScreen(() => import('./screens/buy.screen'));
  export const Routes = [{ path: '/', element: <Layout />, children: [
    { index: true, element: <HomeScreen /> },
    { path: 'buy/:id', element: withSuspense(<BuyScreen />) },
    { path: 'old', loader: () => redirect('/') },
  ] }];`;
const HOME = '/,src/screens/home.screen.tsx,customer,,,,1,0,,,open,,3';
const BUY = '/buy/{id},src/screens/buy.screen.tsx,customer,loading; error,,,1,0,,,pilot,,1';
const OLD = '/old,,customer,,,,,,,,excluded,redirect without a page,';

// Runs the check on a repository of its own with these rows.
function run(t, rows, { files = ['home.screen.tsx', 'buy.screen.tsx'] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'page-inventory-'));
  t.after(() => rmSync(root, { recursive: true }));
  mkdirSync(join(root, 'src/screens'), { recursive: true });
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, 'src/App.tsx'), ROUTER);
  for (const file of files) writeFileSync(join(root, 'src/screens', file), '');
  writeFileSync(join(root, LIST), `${[HEAD, ...rows].join('\n')}\n`);
  const output = [];
  const code = main({ root, log: (line) => output.push(line), error: (line) => output.push(line) });
  return { code, output };
}

test('passes when every route has its row, also one that only redirects', (t) => {
  assert.deepEqual(run(t, [HOME, BUY, OLD]), { code: 0, output: [`${LIST}: 3 routes, each with its screen`] });
});

test('fails on a route without a row', (t) => {
  assert.deepEqual(run(t, [HOME, OLD]), {
    code: 1,
    output: [`/buy/{id}: a route of src/App.tsx without a row, add it to ${LIST}`],
  });
});

test('fails on a row whose route no longer exists', (t) => {
  assert.deepEqual(run(t, [HOME, BUY, OLD, HOME.replace('/,', '/gone,')]), {
    code: 1,
    output: ['/gone: no route of src/App.tsx, remove the row'],
  });
});

test('fails on a screen file that no longer exists', (t) => {
  assert.deepEqual(run(t, [HOME, BUY, OLD], { files: ['home.screen.tsx'] }), {
    code: 1,
    output: ['/buy/{id}: the file src/screens/buy.screen.tsx does not exist'],
  });
});

test('fails on a route listed twice', (t) => {
  assert.deepEqual(run(t, [HOME, HOME, BUY, OLD]).output, ['/: more than one row']);
});

test('fails on a row that names another screen than the route shows', () => {
  const problems = (row) => findProblems(readRows(`${HEAD}\n${row}\n`), screens, () => true);
  const screens = new Map([['/buy/{id}', ['src/screens/buy.screen.tsx']]]);

  assert.deepEqual(problems(BUY), []);
  assert.deepEqual(problems(BUY.replace('buy.screen', 'sell.screen')), [
    '/buy/{id}: shows src/screens/buy.screen.tsx, not src/screens/sell.screen.tsx',
  ]);
  assert.deepEqual(problems(BUY.replace('src/screens/buy.screen.tsx', '')), [
    '/buy/{id}: shows src/screens/buy.screen.tsx, not nothing',
  ]);
});

test('fails on an unknown audience or status and on a missing reason or order', () => {
  const screens = new Map([['/buy/{id}', ['src/screens/buy.screen.tsx']]]);
  const problems = (from, to) => findProblems(readRows(`${HEAD}\n${BUY.replace(from, to)}`), screens, () => true);

  assert.match(problems('customer', 'everybody').join(), /audience is none of customer, staff, vip-partner, own brand/);
  assert.match(problems('pilot,,1', 'started,,').join(), /status is none of open, pilot, done, excluded/);
  assert.match(problems('pilot,,1', 'excluded,,').join(), /exactly an excluded page has a reason/);
  assert.match(problems('pilot,,1', 'open,because,1').join(), /exactly an excluded page has a reason/);
  assert.match(problems('pilot,,1', 'open,,soon').join(), /has a whole number as order/);
  assert.match(problems('pilot,,1', 'done,,1').join(), /has a whole number as order/);
  assert.deepEqual(problems('pilot,,1', 'done,,'), []);
});

test('refuses a list it cannot read', () => {
  assert.throws(() => readRows('route,screen\n'), /the first line is not route,screen,audience/);
  assert.throws(() => readRows(`${HEAD}\n/buy,a\n`), /not 13 fields: \/buy,a/);
});

test('reads the routes of the router, each with its file', () => {
  assert.deepEqual(
    [...screensOfRouter(ROUTER)],
    [
      ['/', ['src/screens/home.screen.tsx']],
      ['/buy/{id}', ['src/screens/buy.screen.tsx']],
      ['/old', ['']],
    ],
  );
});

test('refuses a route that does nothing, and a path that is both a page and a redirect', () => {
  const withRoute = (route) => ROUTER.replace('{ index: true,', `${route}, { index: true,`);

  assert.throws(
    () => screensOfRouter(withRoute(`{ path: 'lost', errorElement: <E /> }`)),
    /src\/App\.tsx: \/lost has neither an element nor children nor a loader/,
  );
  assert.throws(
    () => screensOfRouter(withRoute(`{ path: 'buy/:id', loader: () => redirect('/') }`)),
    /src\/App\.tsx: \/buy\/\{id\} is a page and a redirect/,
  );
});

test('the committed list is complete', () => {
  const output = [];
  assert.equal(main({ log: (line) => output.push(line), error: (line) => output.push(line) }), 0, output.join('\n'));
});
