'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { TIMES, readList, write } = require('../test-runs/entries');
const { main } = require('./touched');
const { ROOT } = require('./update');

const APP = `
import type { Kind } from './components/panel';
import Home from './screens/home.screen';
import { Frame } from './components/frame';
const Buy = lazyScreen(() => import('./screens/buy.screen'));
const Sell = lazyScreen(() => import('./screens/sell.screen'));
const A = lazyScreen(() => import('./screens/a.screen'));
const B = lazyScreen(() => import('./screens/b.screen'));
export const Routes = [
  { path: '/', element: <Home /> },
  { path: '/login', element: <Home /> },
  { path: '/buy', element: withSuspense(<Frame><Buy /></Frame>) },
  { path: '/sell/:id', element: <Sell /> },
  { path: '/a', element: <A /> },
  { path: '/b', element: <B /> },
];`;
const SHARED = `import { Shared } from '../components/shared';`;
const FILES = {
  'src/App.tsx': APP,
  'src/screens/home.screen.tsx': `${SHARED} import 'react';`,
  'src/screens/buy.screen.tsx': `
    ${SHARED}
    import { Panel } from 'src/components/panel';
    import type { Row } from '../components/types-only';
    import { type Cell } from '../components/types-only';
    import { t } from '../util/text';`,
  'src/screens/sell.screen.tsx': `${SHARED} import { t } from '../util/text'; export { Table } from '../components/table';`,
  'src/screens/a.screen.tsx': SHARED,
  'src/screens/b.screen.tsx': '',
  'src/components/frame.tsx': '',
  'src/components/panel/index.tsx': `import { Deep } from '../deep';`,
  'src/components/deep.tsx': '',
  'src/components/shared.tsx': '',
  'src/components/table.tsx': '',
  'src/components/types-only.ts': '',
  'src/util/text.ts': '',
  'docs/response-times.csv': [
    'endpoint,duration_ms,measured_at',
    '/,50.0,2026-01-01T00:00:00.000Z',
    '/a,0,0',
    '/buy,50.0,2026-01-01T00:00:00.000Z',
    '',
  ].join('\n'),
};
const OLD_ROW = '/buy,50.0,2026-01-01T00:00:00.000Z';

function commit(root, files) {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (text === null) fs.rmSync(file);
    else fs.writeFileSync(file, text);
  }
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'c');
  return git('rev-parse', 'HEAD');
}

// The exit code and the output for a change on top of FILES.
function run(t, change, before = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'touched-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', root]);
  const base = commit(root, { ...FILES, ...before });
  commit(root, change);
  const lines = [];
  const code = main(['--base-ref', base], { root, log: (line) => lines.push(line) });
  return { base, code, root, lines, due: lines.filter((line) => line.startsWith('- /')), text: lines.join('\n') };
}

test('a changed page file touches every page of its routes and names the command', (t) => {
  const { code, due, text } = run(t, { 'src/screens/home.screen.tsx': `${SHARED} // new` });

  assert.equal(code, 1);
  assert.deepEqual(due, ['- / (src/screens/home.screen.tsx)', '- /login (src/screens/home.screen.tsx)']);
  assert.match(text, /^2 pages touched, 2 of them without a newer time/);
  assert.match(text, /measure\.js '\/' '\/login'$/);
});

test('a file the page imports or re-exports touches it, one level deep', (t) => {
  assert.deepEqual(run(t, { 'src/components/panel/index.tsx': '//' }).due, ['- /buy (src/components/panel/index.tsx)']);
  assert.deepEqual(run(t, { 'src/components/table.tsx': '//' }).due, ['- /sell/{id} (src/components/table.tsx)']);
  assert.equal(run(t, { 'src/components/deep.tsx': '//' }).code, 0);
});

test('types and a file nobody imports touch nothing', (t) => {
  const { code, lines } = run(t, {
    'README.md': 'x',
    'src/components/types-only.ts': '//',
  });

  assert.equal(code, 0);
  assert.deepEqual(lines, ['0 pages touched, 0 of them without a newer time in docs/response-times.csv, 0 ignored']);
});

test('a central file is only named, by its folder or by the number of page files that import it', (t) => {
  const { code, due, text } = run(t, { 'src/components/shared.tsx': '//', 'src/util/text.ts': '//' });

  assert.equal(code, 0);
  assert.match(text, /only named/);
  assert.match(text, /- src\/components\/shared\.tsx \(5 pages import it\)/);
  assert.match(text, /- src\/util\/text\.ts \(2 pages import it\)/);
  assert.deepEqual(due, []);
});

test('a central file no page imports is named too: a frame, a translation, a deleted one, but no test of one', (t) => {
  const { code, lines } = run(
    t,
    {
      'src/components/frame.tsx': '//',
      'src/translations/de.json': '{}',
      'src/util/__tests__/text.test.ts': '//',
      'src/util/unused.ts': null,
    },
    { 'src/util/unused.ts': '' },
  );

  assert.equal(code, 0);
  assert.deepEqual(lines.slice(2), [
    '- src/components/frame.tsx (0 pages import it)',
    '- src/translations/de.json (0 pages import it)',
    '- src/util/unused.ts (0 pages import it)',
  ]);
});

test('a route that shows another existing file is touched, the same file by another way is not', (t) => {
  const other = run(t, { 'src/App.tsx': APP.replace('<Sell />', '<B />') });
  assert.deepEqual(other.due, ['- /sell/{id} (now shows src/screens/b.screen.tsx)']);
  assert.match(other.text, /- src\/App\.tsx \(0 pages import it\)/);

  const same = APP.replace("import('./screens/b.screen')", "import('src/screens/b.screen')");
  assert.equal(run(t, { 'src/App.tsx': same }).code, 0);
});

test('a route that changes between two screens of one file is touched, another local name is not', (t) => {
  const lazy = (name) =>
    `lazyScreen(() => import('./screens/b.screen').then((module) => ({ default: module.${name} })))`;
  const app = (screen) => APP.replace("lazyScreen(() => import('./screens/b.screen'))", screen);

  const lines = run(t, { 'src/App.tsx': app(lazy('Lines')) });
  assert.deepEqual(lines.due, ['- /b (now shows Lines of src/screens/b.screen.tsx)']);
  const back = run(t, { 'src/App.tsx': APP }, { 'src/App.tsx': app(lazy('Lines')) });
  assert.deepEqual(back.due, ['- /b (now shows src/screens/b.screen.tsx)']);

  const named = APP.replace(/const B = .*/, "import { Lines as B } from './screens/b.screen';");
  assert.equal(run(t, { 'src/App.tsx': named }, { 'src/App.tsx': app(lazy('Lines')) }).code, 0);
});

test('the packages, the build and the files directly below src/ are central, also when a page imports one', (t) => {
  const central = ['config-overrides.js', 'package-lock.json', 'package.json', 'src/index.css', 'src/version.ts'];
  const { code, lines } = run(t, Object.fromEntries(central.map((file) => [file, '//'])), {
    'src/screens/b.screen.tsx': `import { version } from '../version';`,
    'src/version.ts': '',
  });

  assert.equal(code, 0);
  assert.deepEqual(
    lines.slice(2),
    central.map((file) => `- ${file} (${file === 'src/version.ts' ? 1 : 0} pages import it)`),
  );
});

test('a new page is touched, another change of the router touches nothing', (t) => {
  const route = `{ path: '/new', element: <B /> },\n];`;

  assert.deepEqual(run(t, { 'src/App.tsx': APP.replace('];', route) }).due, ['- /new (new page)']);
  assert.equal(run(t, { 'src/App.tsx': `${APP} // new` }).code, 0);
});

test('only a time newer than that of the base renews a row', (t) => {
  const list = FILES['docs/response-times.csv'];
  const change = (row) => ({
    'src/screens/buy.screen.tsx': '//',
    'docs/response-times.csv': list.replace(OLD_ROW, row),
  });

  assert.equal(run(t, change('/buy,250.0,2026-01-02T00:00:00.000Z')).code, 0);
  for (const row of [
    '/buy,40.0,2026-01-01T00:00:00.000Z',
    '/buy,40.0,2025-12-31T00:00:00.000Z',
    '/buy,0,0',
    '/buy,40,2026-01-02T00:00:00.000Z',
    '/buy,40.0,2999-01-01T00:00:00.000Z',
  ]) {
    assert.equal(run(t, change(row)).code, 1, row);
  }
});

test('a row with a maximum below the header from before it, or with a control character in its reason, renews nothing', (t) => {
  const old = 'endpoint,duration_ms,measured_at,ignored_until';
  const row = '/buy,40.0,2026-01-02T00:00:00.000Z,';
  const codeOf = (header, line) =>
    run(t, { 'src/screens/buy.screen.tsx': '//', 'docs/response-times.csv': `${header}\n${line}\n` }).code;

  assert.equal(codeOf(old, row), 0);
  assert.equal(codeOf(TIMES.header, `${row},900,a reason`), 0);
  assert.equal(codeOf(old, `${row},900,`), 1);
  assert.equal(codeOf(TIMES.header, `${row},900,a\r`), 1);
});

test('a first measurement renews a row without one, a missing file renews nothing', (t) => {
  const list = FILES['docs/response-times.csv'];
  const measured = list.replace('/a,0,0', '/a,40.0,2026-01-02T00:00:00.000Z');
  const page = { 'src/screens/a.screen.tsx': '//' };

  assert.equal(run(t, { ...page, 'docs/response-times.csv': measured }).code, 0);
  assert.equal(run(t, { ...page, 'docs/response-times.csv': null }).code, 1);
});

test('does not judge routes it cannot follow to a file, an unknown commit or wrong arguments', (t) => {
  const gone = run(t, { 'src/screens/b.screen.tsx': null });
  assert.equal(gone.code, 2);
  assert.match(gone.text, /^Not judged: the file of \/b is not in the repository/);
  const unknown = run(t, { 'src/App.tsx': APP.replace('<B />', '<div />') });
  assert.match(unknown.text, /^Not judged: cannot tell which file \/b shows/);

  const usage = [];
  const log = (line) => usage.push(line);
  assert.equal(main(['--base-ref', 'no-such-commit'], { root: gone.root, log }), 2);
  assert.match(usage.pop(), /^Not judged/);
  for (const args of [
    [],
    ['--base-ref'],
    ['--other', 'x'],
    ['--base-ref', 'a', '--head-ref'],
    ['--base-ref', 'a', 'b'],
  ]) {
    assert.equal(main(args, { root: gone.root, log }), 2, args.join(' '));
    assert.match(usage.pop(), /^usage/);
  }
});

test('an ignored page is named and holds nothing back, a wrong or expired time does not help', (t) => {
  const { base, root } = run(t, { 'src/screens/buy.screen.tsx': '//', 'src/screens/a.screen.tsx': '//' });
  const now = Date.parse('2026-02-01T00:00:00Z');
  const judge = (...rows) => {
    commit(root, { 'docs/response-times.csv': `endpoint,duration_ms,measured_at,ignored_until\n${rows.join('\n')}\n` });
    const lines = [];
    return { code: main(['--base-ref', base], { root, now, log: (line) => lines.push(line) }), lines };
  };

  assert.deepEqual(judge('/a,0,0,2026-03-03T00:00:00Z', `${OLD_ROW},2026-02-02T00:00:00Z`), {
    code: 0,
    lines: [
      '2 pages touched, 0 of them without a newer time in docs/response-times.csv, 2 ignored',
      '- /a: ignored until 2026-03-03T00:00:00Z, not measured',
      '- /buy: ignored until 2026-02-02T00:00:00Z, 50.0 ms on 2026-01-01T00:00:00.000Z',
    ],
  });
  const wrong = judge('/a,1.0,2026-01-31T00:00:00.000Z,2026-03-03T00:00:01Z', '/buy,1.0,2026-01-31T00:00:00.000Z,soon');
  assert.equal(wrong.code, 1);
  assert.deepEqual(wrong.lines.slice(1, 3), [
    '- /a (src/screens/a.screen.tsx): ignored_until is more than 30 days ahead',
    '- /buy (src/screens/buy.screen.tsx): ignored_until is no UTC time like 2027-01-10T00:00:00Z',
  ]);
  assert.equal(judge('/a,1.0,2026-01-31T00:00:00.000Z,', `${OLD_ROW},2026-02-01T00:00:00Z`).code, 1);
  assert.equal(judge('/a,1.0,2026-01-31T00:00:00.000Z,', '/buy,1.0,2026-01-31T00:00:00.000Z').code, 0);
});

test('judges another head and ends with its exit code as a command', (t) => {
  const { base, root } = run(t, { 'src/screens/b.screen.tsx': '//' });
  const log = () => undefined;

  assert.equal(main(['--base-ref', base, '--head-ref', base], { root, log }), 0);
  assert.equal(spawnSync(process.execPath, [require.resolve('./touched')], { encoding: 'utf8' }).status, 2);
});

test('a time of the branch counts after it took a newer one of develop in, not without one or with an older row', (t) => {
  const rows = (day) => ({
    'docs/response-times.csv': FILES['docs/response-times.csv'].replace(
      OLD_ROW,
      `/buy,40.0,2026-01-${day}T00:00:00.000Z`,
    ),
  });
  for (const [mine, kept, code] of [
    ['10', '20', 0],
    ['10', '05', 1],
    [undefined, '20', 1],
  ]) {
    const { base, root } = run(t, { 'src/screens/buy.screen.tsx': '//', ...(mine ? rows(mine) : {}) });
    const git = (...args) =>
      execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args]);
    git('checkout', '-q', '-b', 'topic');
    git('checkout', '-q', '-b', 'develop', base);
    const develop = commit(root, rows('20'));
    git('checkout', '-q', 'topic');
    git('merge', '-q', '--no-commit', '-s', 'ours', 'develop');
    commit(root, { ...rows(kept), 'README.md': 'x' });
    assert.equal(main(['--base-ref', develop], { root, log: () => undefined }), code, `${mine} ${kept}`);
  }
});

test('times of both branches are entries: develop merges without a conflict and the one of the branch counts', (t) => {
  for (const [mine, code] of [
    ['10', 0],
    [undefined, 1],
  ]) {
    const { base, root } = run(t, { 'src/screens/buy.screen.tsx': '//' });
    const file = path.join(root, 'docs/response-times.csv');
    const renew = (day) => {
      const text = readList(TIMES, file).replace(/^\/buy,.*$/m, `/buy,40.0,2026-01-${day}T00:00:00.000Z,`);
      write(TIMES, file, text, Date.parse(`2026-01-${day}T01:00:00Z`));
      commit(root, {});
    };
    const git = (...args) =>
      execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args]);
    git('checkout', '-q', '-b', 'topic');
    if (mine) renew(mine);
    git('checkout', '-q', '-b', 'develop', base);
    renew('20');
    git('checkout', '-q', 'topic');
    git('merge', '-q', '--no-gpg-sign', 'develop');
    assert.equal(main(['--base-ref', 'develop'], { root, log: () => undefined }), code, mine);
  }
});

test('an entry nobody can read stops the check only while it is there', (t) => {
  const { base, root } = run(t, { 'src/screens/buy.screen.tsx': '//' });
  const entry = 'docs/response-times/20260110T010000Z-00000000.csv';
  const judge = () => {
    const lines = [];
    return { code: main(['--base-ref', base], { root, log: (line) => lines.push(line) }), text: lines.join('\n') };
  };
  commit(root, { [entry]: 'x\n' });
  assert.match(judge().text, /^Not judged: 20260110T010000Z-00000000\.csv is no entry/);
  const list = FILES['docs/response-times.csv'].replace(OLD_ROW, '/buy,40.0,2026-01-10T00:00:00.000Z');
  commit(root, { [entry]: null, 'docs/response-times.csv': list });
  assert.equal(judge().code, 0);
});

// The step of the light checks, run by bash as GitHub runs it, in a branch that took develop in.
test('the step of the light checks judges only what the branch changed, also after it merged develop', (t) => {
  const workflow = fs.readFileSync(path.join(ROOT, '.github/workflows/pr.yml'), 'utf8');
  const [, step] = /- name: Check the load times of the touched pages\n([\s\S]*?)\n\n/.exec(workflow);
  assert.match(step, /if: inputs\.base == 'develop'\n/);
  const script = /run: \|\n([\s\S]*)$/.exec(step)[1].replace(/^ {10}/gm, '');

  const { base, root } = run(t, { 'src/screens/a.screen.tsx': '//' });
  const git = (...args) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args]);
  git('checkout', '-q', '-b', 'topic');
  git('checkout', '-q', '-b', 'develop', base);
  commit(root, { 'src/screens/b.screen.tsx': '//' });
  git('update-ref', 'refs/remotes/origin/develop', 'develop');
  git('checkout', '-q', 'topic');
  git('-c', 'commit.gpgsign=false', 'merge', '-q', '--no-edit', 'develop');
  fs.cpSync(__dirname, path.join(root, 'scripts/response-times'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'scripts/test-runs'), path.join(root, 'scripts/test-runs'), { recursive: true });

  const judge = (BASE) =>
    spawnSync('bash', ['-eo', 'pipefail', '-c', script], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, BASE, NODE_PATH: path.join(ROOT, 'node_modules') },
    });
  const { status, stdout } = judge('develop');
  assert.equal(status, 1);
  assert.deepEqual(
    stdout.split('\n').filter((line) => line.startsWith('- ')),
    ['- /a (src/screens/a.screen.tsx)'],
  );

  const unknown = judge('gone');
  assert.equal(unknown.status, 128);
  assert.equal(unknown.stdout, '');
});
