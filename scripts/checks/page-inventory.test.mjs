import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { REPO_ROOT } from '../design/generate.mjs';
import { LIST, findProblems, main, readRows, screensOfRouter } from './page-inventory.mjs';

// The design rules read the inventory, and the light checks run their tests and the check itself with this file. They run
// in a process of their own, which alone can ask for their coverage: the workflow names the files of its own minimum.
const DESIGN_RULES = [
  '--test',
  '--experimental-test-coverage',
  '--test-coverage-lines=100',
  '--test-coverage-branches=100',
  '--test-coverage-functions=100',
  '--test-coverage-include=scripts/checks/design-rules.mjs',
  'scripts/checks/design-rules.test.mjs',
];
test('the design rules hold, and their tests cover them completely', () => {
  const env = { ...process.env };
  // Both belong to this run: the one would hide the results of the other, and the other mix their coverage.
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_V8_COVERAGE;
  const { status, stdout, stderr } = spawnSync(process.execPath, DESIGN_RULES, {
    cwd: REPO_ROOT,
    env,
    encoding: 'utf8',
  });
  assert.equal(status, 0, stdout + stderr);
});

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

// The problems of the row of /buy/{id} with one part of it replaced.
function problemsWith(from, to) {
  const screens = new Map([['/buy/{id}', ['src/screens/buy.screen.tsx']]]);
  return findProblems(readRows(`${HEAD}\n${BUY.replace(from, to)}\n`), screens, () => true);
}

test('fails on an unknown audience or status', () => {
  assert.deepEqual(problemsWith('customer', 'everybody'), [
    '/buy/{id}: audience is none of customer, staff, vip-partner, own brand',
  ]);
  assert.deepEqual(problemsWith('pilot,,1', 'started,,1'), [
    '/buy/{id}: status is none of open, pilot, done, excluded',
  ]);
});

test('asks for a reason of an excluded page, and of no other', () => {
  assert.deepEqual(problemsWith('pilot,,1', 'excluded,own brand,'), []);
  for (const reason of ['', ' ', ' \t ', ' own brand', 'own brand ']) {
    assert.deepEqual(problemsWith('pilot,,1', `excluded,${reason},`), [
      '/buy/{id}: an excluded page needs a reason without outer space',
    ]);
  }
  for (const row of ['open,because,1', 'pilot, ,1', 'done,because,']) {
    assert.deepEqual(problemsWith('pilot,,1', row), ['/buy/{id}: only an excluded page has a reason']);
  }
});

test('asks for a positive whole number as order, and for none of an excluded or done page', () => {
  assert.deepEqual(problemsWith('pilot,,1', 'open,,10'), []);
  assert.deepEqual(problemsWith('pilot,,1', 'done,,'), []);
  for (const order of ['', ' ', '0', '-1', '1.5', '01', ' 1', 'later']) {
    for (const status of ['open', 'pilot']) {
      assert.deepEqual(problemsWith('pilot,,1', `${status},,${order}`), [
        '/buy/{id}: the order is not a positive whole number',
      ]);
    }
  }
  for (const order of ['1', '0', 'later', ' ']) {
    for (const row of ['excluded,own brand', 'done,']) {
      assert.deepEqual(problemsWith('pilot,,1', `${row},${order}`), [
        '/buy/{id}: an excluded or done page has no order',
      ]);
    }
  }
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
