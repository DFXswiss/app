'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, test } = require('node:test');
const { TIMES, readList } = require('../test-runs/entries');
const { SPEC, VISITS, main, prepareStack, runArguments } = require('./measure');
const { listEndpoints } = require('./routes');
const { ROOT } = require('./update');

const HOUR_MS = 60 * 60 * 1000;
const hoursAgo = (hours) => new Date(Date.now() - hours * HOUR_MS).toISOString();
const HEADER = 'endpoint,duration_ms,measured_at,ignored_until,max_ms,max_reason';
// A row of a measurement alone gets no ignored time, and one without a maximum the default.
const whole = (row) => row + ({ 3: ',,500,', 4: ',500,' }[row.split(',').length] ?? '');
const csv = (...rows) => `${[HEADER, ...rows.map(whole)].join('\n')}\n`;
const ENDPOINTS = ['/a', '/b/{id}', '/c'];
const VISITED = { '/a': {}, '/b/{id}': {} };

// Runs the command on a file of its own with a stand-in for the test run, which measures its page when `measured` holds
// it, and prints a record of every page of `foreign` as well.
async function run({ args = [], text, measured = ENDPOINTS, foreign = [], exit = 0, visits = VISITED }) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'response-times-measure-'));
  try {
    const file = path.join(directory, 'response-times.csv');
    fs.writeFileSync(file, text);
    const started = [];
    const output = [];
    const stacks = [];
    const runPage = async (page) => {
      started.push(page);
      const now = new Date().toISOString();
      const lines = [...(measured.includes(page) ? [page] : []), ...foreign].map(
        (name) => `response-time ${now} 23.456ms 200 ${name}`,
      );
      return { code: exit, output: ['Running tests', ...lines, ''].join('\n') };
    };
    const code = await main(args, {
      file,
      endpoints: ENDPOINTS,
      visits,
      log: (line) => output.push(line),
      prepare: async () => {
        stacks.push('built');
        return { run: runPage, remove: () => stacks.push('removed') };
      },
    });
    assert.deepEqual(stacks, started.length ? ['built', 'removed'] : []);
    return { code, started, output: output.join('\n'), text: readList(TIMES, file) };
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

const FRESH = csv(`/a,1.0,${hoursAgo(1)}`, `/b/{id},2.0,${hoursAgo(1)}`, `/c,3.0,${hoursAgo(1)}`);

describe('what is measured', () => {
  test('nothing when nothing is due', async () => {
    const { code, started, output, text } = await run({ text: FRESH });

    assert.equal(code, 0);
    assert.deepEqual(started, []);
    assert.equal(output, 'Nothing is due.');
    assert.equal(text, FRESH);
  });

  test('exactly the due page, whose row alone changes', async () => {
    const fresh = `/a,1.0,${hoursAgo(1)}`;
    const other = `/c,3.0,${hoursAgo(1)}`;
    const { code, started, output, text } = await run({ text: csv(fresh, `/b/{id},2.0,${hoursAgo(75)}`, other) });

    assert.equal(code, 0);
    // The record at the end, for update.js in another checkout.
    assert.match(output, /\nresponse-time \S+ 23\.456ms 200 \/b\/\{id\}$/);
    assert.deepEqual(started, ['/b/{id}']);
    const rows = text.split('\n');
    assert.equal(rows[1], whole(fresh));
    assert.match(rows[2], /^\/b\/\{id\},23\.5,/);
    assert.equal(rows[3], whole(other));
  });

  test('no ignored page, which is named, and none whose ignored_until is wrong', async () => {
    const until = `${hoursAgo(-1).slice(0, 19)}Z`;
    const text = csv(`/a,0,0,${until}`, '/b/{id},0,0,soon', `/c,3.0,${hoursAgo(1)}`);
    const { started, output } = await run({ text });

    assert.deepEqual(started, []);
    assert.equal(output, `1 pages ignored:\n- /a until ${until}\nNothing is due.`);
  });

  test('no page whose maximum is missing or without a reason: a measurement corrects neither', async () => {
    const row = `3.0,${hoursAgo(1)}`;
    const text = csv(`/a,${row},,,`, `/b/{id},${row},,900,`, `/c,${row}`);
    const { started, output } = await run({ text });

    assert.deepEqual(started, []);
    assert.equal(output, 'Nothing is due.');
  });

  test('exactly the named pages, also when they are not due', async () => {
    const { code, started } = await run({ args: ['/a'], text: FRESH });

    assert.equal(code, 0);
    assert.deepEqual(started, ['/a']);
  });

  test('each page in a run of its own, and only the record of that page out of it', async () => {
    const other = `/c,3.0,${hoursAgo(1)}`;
    const { code, started, text } = await run({
      args: ['/a', '/b/{id}'],
      text: csv('/a,0,0', '/b/{id},0,0', other),
      measured: ['/a'],
      foreign: ['/c', '/b/{id}/x'],
    });

    assert.equal(code, 1);
    assert.deepEqual(started, ['/a', '/b/{id}']);
    assert.match(text, /^\/a,23\.5,/m);
    assert.match(text, /^\/b\/\{id\},0,0,,500,$/m);
    assert.ok(text.includes(`${whole(other)}\n`), text);
  });

  test('--list names the due pages and starts nothing', async () => {
    const text = csv('/a,0,0', '/c,0,0');
    const result = await run({ args: ['--list'], text });

    assert.equal(result.code, 0);
    assert.deepEqual(result.started, []);
    assert.equal(result.text, text);
    assert.match(result.output, /2 pages to measure:\n- \/a \(not measured\)\n- \/b\/\{id\} \(without a row\)/);
    assert.match(result.output, /1 pages without a measuring test [^\n]*\n- \/c \(not measured\)/);
  });
});

describe('what is not measured is said', () => {
  test('a page whose test did not pass keeps its old row and the command fails', async () => {
    const old = `/a,1.0,${hoursAgo(80)}`;
    const { code, output, text } = await run({
      args: ['/a', '/b/{id}'],
      text: csv(old),
      measured: ['/b/{id}'],
      exit: 1,
    });

    assert.equal(code, 1);
    assert.ok(text.includes(`${whole(old)}\n`), text);
    assert.match(output, /1 of 2 pages measured; commit the new entries in docs\/response-times\/\./);
    assert.match(output, /the old row stays:\n- \/a /);
  });

  test('without a new measurement there is nothing to commit', async () => {
    const { code, output } = await run({ args: ['/a'], text: csv('/a,0,0'), measured: [], exit: 1 });

    assert.equal(code, 1);
    assert.match(output, /0 of 1 pages measured\.\n/);
  });

  test('a due page without a measuring test makes the command fail after the others are measured', async () => {
    const { code, started, text } = await run({ text: csv() });

    assert.equal(code, 1);
    assert.deepEqual(started, ['/a', '/b/{id}']);
    assert.match(text, /^\/a,23\.5,/m);
    assert.match(text, /^\/c,0,0,,500,$/m);
  });

  test('an unknown page, a page beside --list and a file that cannot be read start nothing', async () => {
    for (const options of [
      { args: ['/unknown'], text: FRESH },
      { args: ['--list', '/a'], text: FRESH },
      { text: csv('/a,x,y') },
    ]) {
      const { code, started, text } = await run(options);

      assert.equal(code, 2);
      assert.deepEqual(started, []);
      assert.equal(text, options.text);
    }
  });

  test('an entry that cannot be read starts nothing, also for --list', async (t) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'response-times-measure-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const file = path.join(directory, 'response-times.csv');
    fs.writeFileSync(file, FRESH);
    fs.mkdirSync(path.join(directory, 'response-times'));
    fs.writeFileSync(path.join(directory, 'response-times', '20260101T000000Z-0a1b2c3d.csv'), 'x\n');
    for (const args of [[], ['--list'], ['/a']]) {
      const output = [];
      const prepare = () => assert.fail('nothing may start');
      const log = (line) => output.push(line);

      assert.equal(await main(args, { file, endpoints: ENDPOINTS, visits: VISITED, log, prepare }), 2);
      assert.match(output[0], /^update\.js cannot read the list, so nothing is measured: /);
    }
  });
});

describe('the stack', () => {
  // A stand-in for page-stack.sh: it notes what it was asked and ends with the code of its first argument.
  function standIn(t, codes) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'response-times-stack-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const stack = path.join(directory, 'stack.sh');
    const calls = path.join(directory, 'calls');
    const cases = Object.entries(codes).map(([name, code]) => `${name}) exit ${code} ;;`);
    fs.writeFileSync(
      stack,
      `echo "$E2E_MEASURE_PAGES $*" >> '${calls}'\necho "output of $1"\ncase $1 in ${cases.join(' ')} esac\n`,
    );
    return { stack, calls: () => fs.readFileSync(calls, 'utf8').trim().split('\n') };
  }

  test('is built once, runs each page on that build and is removed', async (t) => {
    const { stack, calls } = standIn(t, { run: 3 });
    const { run: runPage, remove } = await prepareStack(stack);
    const result = await runPage('/a');
    const [prepared, ran] = calls();
    const directory = prepared.split(' ')[2];

    assert.deepEqual(result, { code: 3, output: 'output of run\n' });
    assert.equal(prepared, `1 prepare ${directory}`);
    assert.equal(ran, `1 run ${directory} ${runArguments('/a').join(' ')}`);
    assert.ok(fs.existsSync(directory));
    remove();
    assert.ok(!fs.existsSync(directory));
  });

  test('that PAGE_STACK_BUILD names is taken as it is and stays', async (t) => {
    const { stack, calls } = standIn(t, {});
    const built = fs.mkdtempSync(path.join(os.tmpdir(), 'page-stack-built-'));
    t.after(() => {
      delete process.env.PAGE_STACK_BUILD;
      fs.rmSync(built, { recursive: true, force: true });
    });
    process.env.PAGE_STACK_BUILD = built;
    const { run: runPage, remove } = await prepareStack(stack);
    await runPage('/a');
    remove();

    assert.deepEqual(calls(), [`1 run ${built} ${runArguments('/a').join(' ')}`]);
    assert.ok(fs.existsSync(built));
  });

  test('prepares the staff accounts only for a page staff open', async (t) => {
    const { stack } = standIn(t, {});
    fs.appendFileSync(stack, 'echo "staff: ${E2E_NO_STAFF:-yes}"\n');
    const { run: runPage, remove } = await prepareStack(stack);
    t.after(remove);

    assert.match((await runPage('/a', { as: 'customer' })).output, /staff: 1$/m);
    assert.match((await runPage('/a', { as: 'Admin' })).output, /staff: yes$/m);
  });

  test('is removed when a signal stops the build or a run', async (t) => {
    for (const phase of ['prepare', 'run']) {
      const { stack, calls } = standIn(t, {});
      fs.appendFileSync(stack, `[ $1 = ${phase} ] && kill -TERM $PPID && sleep 60\nexit 0\n`);
      const script = `require(${JSON.stringify(require.resolve('./measure'))}).prepareStack(${JSON.stringify(stack)})
        .then(async ({ run, remove }) => { try { await run('/a'); } finally { remove(); } })
        .catch((error) => { console.error(error.message); process.exitCode = 1; });`;
      const { status, stderr } = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 30_000 });

      assert.deepEqual([status, stderr.trim()], [1, 'stopped by SIGTERM'], phase);
      assert.ok(!fs.existsSync(calls()[0].split(' ')[2]), phase);
    }
  });

  test('starts no further run after a signal between two runs', async (t) => {
    const { stack, calls } = standIn(t, {});
    const { run: runPage, remove } = await prepareStack(stack);
    t.after(remove);
    await runPage('/a');
    process.emit('SIGHUP', 'SIGHUP');

    await assert.rejects(runPage('/c'), /stopped by SIGHUP/);
    assert.equal(calls().length, 2);
  });

  test('that cannot be built measures nothing and leaves nothing', async (t) => {
    const failing = standIn(t, { prepare: 1 });
    // Ended by a signal, the build has no exit code.
    const killed = standIn(t, {});
    fs.appendFileSync(killed.stack, 'kill -KILL $$\n');

    for (const { stack, calls } of [failing, killed]) {
      await assert.rejects(prepareStack(stack), /was not built \(exit code 1\)/);
      assert.ok(!fs.existsSync(calls()[0].split(' ')[2]));
    }
  });
});

describe('the measuring tests', () => {
  test('the filter takes the test of the page and no other', () => {
    const [spec, project, option, pattern] = runArguments('/a');
    const wildcard = runArguments('/compliance/*').pop();

    assert.deepEqual([spec, project, option], [SPEC, '--project=chromium', '--grep']);
    assert.match('chromium response-times.spec.ts Response times response time of /a', new RegExp(pattern));
    assert.match('response time of /compliance/*', new RegExp(wildcard));
    assert.doesNotMatch('response time of /a/b', new RegExp(pattern));
    assert.doesNotMatch('response time of /compliance/x', new RegExp(wildcard));
  });

  test('every entry names a page of the router and what fills its placeholders', () => {
    const pages = listEndpoints(ROOT);
    const read = (file) => fs.readFileSync(path.join(ROOT, 'e2e-stack', 'specs', 'fixtures', file), 'utf8');
    const roles = /ROLE_WALLET_INDEX = \{([\s\S]*?)\n\}/.exec(read('test-data.ts'))[1];
    const states = read('page-visit-data.ts').split('PAGE_DATA = {')[1];
    const people = [
      'customer',
      'guest',
      'wallet',
      ...Array.from(roles.matchAll(/^ {2}['"]?([\w ]+?)['"]?:/gm), (it) => it[1]),
    ];
    const known = [
      'as',
      'before',
      'closed',
      'data',
      'first',
      'found',
      'keeps',
      'lands',
      'loads',
      'path',
      'refused',
      'text',
    ];
    for (const [name, visit] of Object.entries(JSON.parse(fs.readFileSync(VISITS, 'utf8')))) {
      assert.deepEqual(
        Object.keys(visit).filter((key) => !known.includes(key)),
        [],
        `${name} has a field nobody reads`,
      );
      if (visit.first) assert.deepEqual(Object.keys(visit.first).sort(), ['path', 'text'], `first of ${name}`);
      // A page the wallet has only with features of wallet-api: where it leads without them, and what shows there.
      if (visit.closed) {
        assert.deepEqual(Object.keys(visit.closed).sort(), ['lands', 'text', 'unless'], `closed of ${name}`);
        assert.equal(visit.as, 'wallet', `closed of ${name} is for a wallet page`);
        assert.ok(visit.closed.unless.length > 0 && visit.closed.text, `closed of ${name} is empty`);
        assert.ok(pages.includes(visit.closed.lands), `closed of ${name} lands on no page of the router`);
      }
      assert.ok(pages.includes(name), `${name} is no page of the router`);
      assert.ok(visit.text, `${name} has no text`);
      assert.ok(people.includes(visit.as), `${name} is opened as ${visit.as}`);
      if (visit.data)
        assert.match(states, new RegExp(`^ {2}(async )?${visit.data}\\b`, 'm'), `${name} has unknown data`);
      if (name.includes('*')) assert.ok(visit.path, `${name} has no path`);
      // The wallet fills in the payment it received itself.
      if (/{/.test((visit.path ?? name) + (visit.first?.path ?? '')) && visit.as !== 'wallet')
        assert.ok(visit.data, `${name} has no data for its placeholders`);
    }
    assert.ok(fs.existsSync(path.join(ROOT, 'e2e-stack', 'specs', SPEC)));
  });
});
