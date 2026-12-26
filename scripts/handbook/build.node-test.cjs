'use strict';

// Tests of the handbook build (scripts/handbook/build.js) with the real
// marked@15.0.7 the Dockerfile installs, on fixture repositories:
//   npm install --prefix ./_handbook-deps --no-save --no-audit --no-fund marked@15.0.7
//   NODE_PATH=./_handbook-deps/node_modules node --test scripts/handbook/build.node-test.cjs
// build.js runs main() only as a script; these tests require it and call main
// in this process, with process.exit turned into an exception, so every path of
// the build is measured. Regression of the Handbook Build Check of release #2236:
// a link from CONTRIBUTING.md to docs/ci-workflows.md failed the integrity check
// because the rendered page kept the .md target.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '../..');
const buildPath = path.join(__dirname, 'build.js');
const metadataPath = path.join(__dirname, 'metadata.json');
const SCREENSHOTS = 170; // MIN_SCREENSHOTS of build.js
const PNG = fs.readFileSync(path.join(repoRoot, 'public/logo.png'));

// The build needs marked; a missing install is a failure, never a skip.
const markedPath = require.resolve('marked');
const realMarked = require('marked');

class Exit extends Error {
  constructor(code) {
    super(`process.exit(${code})`);
    this.code = code;
  }
}

function write(root, rel, content) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

const CONTRIBUTING = [
  '# Rules',
  '',
  '[docs/ci-workflows.md](docs/ci-workflows.md) lists every workflow file.',
  '',
  'Section: [notes](docs/notes.md#notes).',
  '',
  '## Same',
  '',
  '## Same',
  '',
  '## Same-1',
  '',
  "![shot](screenshots/baseline/shot-000.png) <img src='assets/logo.png'> [web](https://example.com/a.md)",
  '[cdn](//cdn.example.com/x.png) [top](#rules) [abs](/abs.png) [query](?group=x) [elsewhere](other/missing.png)',
  '[bad escape](other/%ZZ.png) [entity](docs/notes.html?a=1&amp;b=2)',
  '',
].join('\n');

/** A fixture repository the build accepts; options remove or add parts. */
function fixture(options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-build-'));
  const shots = options.screenshots ?? SCREENSHOTS;
  for (let i = 0; i < shots; i += 1) {
    write(root, `e2e/screenshots/baseline/shot-${String(i).padStart(3, '0')}.png`, PNG);
  }
  write(root, 'e2e/screenshots/baseline/account-merge.spec.ts-account-merge-error-chromium-darwin.png', PNG);
  write(root, 'e2e/screenshots/baseline/account-merge.spec.ts-account-merge-error-chromium-linux.png', PNG);
  write(root, 'e2e/screenshots/top-level.png', PNG);
  write(root, 'e2e/screenshots/notes.txt', 'not a screenshot');
  write(root, 'e2e/screenshots/debug/ignored.png', PNG);
  write(root, 'e2e/README.md', '# not discovered');
  if (options.logo !== false) write(root, 'public/logo.png', PNG);
  if (options.emptyGroup) write(root, 'e2e/screenshots/baseline/.png', PNG); // group key ''
  if (options.svg !== false) {
    write(root, 'src/static/assets/mark.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
    write(root, 'src/static/assets/readme.txt', 'not an asset');
  }
  if (options.tailwind !== false) {
    write(
      root,
      'tailwind.config.js',
      options.tailwind ??
        'module.exports = { theme: { colors: { ink: "#072440", brand: { red: "#F5516C" }, odd: 3 },' +
          ' fontSize: { base: "14px", lg: ["18px", { lineHeight: "1" }], bad: 7, tuple: [7] } } };\n',
    );
  }
  write(root, 'README.md', '# Readme\n\nSee [the rules](CONTRIBUTING.md#rules).\n');
  write(root, 'CONTRIBUTING.md', options.contributing ?? CONTRIBUTING);
  write(root, 'docs/ci-workflows.md', '# CI workflows\n\nBack to [CONTRIBUTING](../CONTRIBUTING.md).\n');
  if (options.docs !== false) {
    write(root, 'docs/notes.md', '# Notes\n');
    write(root, 'docs/EIP7702-Implementierungsplan.md', '# Plan\n');
    write(root, 'docs/-.md', '# Dash\n');
    write(root, 'docs/handbook/README.md', '# handbook self-docs, not discovered');
    write(root, 'node_modules/pkg/README.md', '# dependency, not discovered');
    write(root, '.hidden/README.md', '# dot directory, not discovered');
    write(root, 'docs/notes.txt', 'not markdown');
  }
  return root;
}

/** Loads a fresh build.js; marked is the real module unless options.marked replaces it. */
function load(t, options = {}) {
  delete require.cache[buildPath];
  const saved = require.cache[markedPath];
  if (options.marked) {
    require.cache[markedPath] = { id: markedPath, filename: markedPath, loaded: true, exports: options.marked };
  }
  if (options.loadError !== undefined) {
    // require('marked') then throws as if the module could not be loaded.
    require.cache[markedPath] = {
      id: markedPath,
      filename: markedPath,
      loaded: true,
      get exports() {
        throw options.loadError;
      },
    };
  }
  t.mock.method(process, 'exit', (code) => {
    throw new Exit(code);
  });
  try {
    return require(buildPath);
  } finally {
    if (saved) require.cache[markedPath] = saved;
    else delete require.cache[markedPath];
  }
}

/** Runs main of a loaded build.js with argv and env; returns its exit code (0 when it returned) and stderr. */
function run(t, build, args, env = {}) {
  const lines = [];
  t.mock.method(console, 'error', (...parts) => lines.push(parts.join(' ')));
  const savedArgv = process.argv;
  const keys = ['HANDBOOK_REPO_ROOT', 'GIT_SHA', 'HANDBOOK_GIT_SHA'];
  const savedEnv = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  process.argv = [process.execPath, buildPath, ...args];
  for (const k of keys) {
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  try {
    build.main();
    return { code: 0, stderr: lines.join('\n') };
  } catch (err) {
    if (!(err instanceof Exit)) throw err;
    return { code: err.code, stderr: lines.join('\n') };
  } finally {
    process.argv = savedArgv;
    for (const k of keys) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    t.mock.restoreAll();
  }
}

function withFixture(t, options, body) {
  const root = fixture(options);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return body(root, path.join(root, '_out'));
}

function read(out, rel) {
  return fs.readFileSync(path.join(out, rel), 'utf8');
}

test('links between documents open the rendered pages, on the full page and in the index preview', (t) => {
  withFixture(t, {}, (root, out) => {
    const res = run(t, load(t), [out], { HANDBOOK_REPO_ROOT: root, GIT_SHA: 'sha-1' });
    assert.equal(res.code, 0, res.stderr);
    const page = read(out, 'docs/CONTRIBUTING.html');
    assert.match(page, /<a href="ci-workflows\.html">docs\/ci-workflows\.md<\/a> lists every workflow file\./);
    assert.match(page, /<a href="notes\.html#notes">notes<\/a>/);
    assert.match(read(out, 'docs/ci-workflows.html'), /<a href="CONTRIBUTING\.html">CONTRIBUTING<\/a>/);
    assert.match(read(out, 'docs/README.html'), /<a href="CONTRIBUTING\.html#rules">the rules<\/a>/);
    const index = read(out, 'index.html');
    assert.match(index, /<a href="docs\/ci-workflows\.html">docs\/ci-workflows\.md<\/a> lists every workflow file\./);
    assert.match(index, /<a href="docs\/CONTRIBUTING\.html">CONTRIBUTING<\/a>/);
    // Links that name no discovered document stay as written.
    assert.match(page, /href="https:\/\/example\.com\/a\.md"/);
    assert.match(page, /href="other\/missing\.png"/);
  });
});

test('a full build: headings, screenshots, groups, tokens, assets, docs, manifest', (t) => {
  withFixture(t, {}, (root, out) => {
    const res = run(t, load(t), [out], { HANDBOOK_REPO_ROOT: root, HANDBOOK_GIT_SHA: 'sha-2' });
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stderr, /handbook: wrote 173 screenshots, 6 docs, 2 assets/);
    assert.match(res.stderr, /tailwind fontSize "bad" has an unsupported shape/);
    assert.match(res.stderr, /tailwind fontSize "tuple" has an unsupported shape/);
    assert.match(res.stderr, /metadata\.json entry "[^"]+" has no matching screenshots \(orphan\)/);
    assert.match(res.stderr, /metadata\.json docs entry "[^"]+" has no matching document \(orphan\)/);
    const page = read(out, 'docs/CONTRIBUTING.html');
    assert.match(page, /<h2 id="same">Same<\/h2>\n<h2 id="same-1">Same<\/h2>\n<h2 id="same-1-1">Same-1<\/h2>/);
    const index = read(out, 'index.html');
    assert.match(index, /Stand: <b>sha-2<\/b>/);
    assert.match(index, /<span class="badge project">chromium<\/span><span class="badge platform">darwin<\/span>/);
    assert.match(index, /Anfrage zur Kontozusammenführung prüfen oder ablehnen/);
    assert.match(index, /Screenshot-Gruppe <code>shot<\/code> \(Auto-Discovery\)/);
    assert.match(index, /brand-red/);
    assert.match(index, /font-size:18px/);
    assert.match(index, /EIP-7702 Implementierungsplan/);
    assert.match(index, /<span class="name">-<\/span>/);
    const manifest = JSON.parse(read(out, 'manifest.json'));
    assert.equal(manifest.gitSha, 'sha-2');
    assert.equal(manifest.screenshotCount, 173);
    assert.ok(manifest.artifacts.some((a) => a.outputPath === 'assets/mark.svg'));
    assert.ok(manifest.artifacts.some((a) => a.outputPath === 'screenshots/top-level.png'));
    assert.ok(!manifest.artifacts.some((a) => /ignored|e2e\/README|handbook\/README|pkg|hidden/.test(a.sourcePath)));
  });
});

test('without metadata and without theme the build still passes', (t) => {
  withFixture(t, { tailwind: 'module.exports = {};\n', svg: false }, (root, out) => {
    const build = load(t);
    const exists = fs.existsSync;
    t.mock.method(fs, 'existsSync', (p) => (p === metadataPath ? false : exists(p)));
    const res = run(t, build, [out], { HANDBOOK_REPO_ROOT: root });
    assert.equal(res.code, 0, res.stderr);
    assert.doesNotMatch(res.stderr, /orphan/);
    assert.match(read(out, 'index.html'), /Stand: <b>unknown<\/b>/);
    assert.match(read(out, 'index.html'), /0 Farben · 0 Schriftgrössen/);
    assert.match(read(out, 'index.html'), /<b>1 Dateien<\/b>/);
  });
});

test('a theme without colors and font sizes and metadata without docs', (t) => {
  withFixture(t, { tailwind: 'module.exports = { theme: {} };\n', emptyGroup: true }, (root, out) => {
    const build = load(t);
    const readFile = fs.readFileSync;
    t.mock.method(fs, 'readFileSync', (p, ...rest) =>
      p === metadataPath ? '{"shot":{"title":"Shots"}}' : readFile(p, ...rest),
    );
    const res = run(t, build, [out], { HANDBOOK_REPO_ROOT: root });
    assert.equal(res.code, 0, res.stderr);
    assert.match(read(out, 'index.html'), /Shots/);
    // A screenshot named ".png" has the empty group key: its section shows no file hint.
    assert.match(
      read(out, 'index.html'),
      /id="group-item" open>\s*<summary>\s*<div class="spec-head">\s*<div class="lhs">\s*<h2>[^\n]*<\/h2>\s*<\/div>/,
    );
  });
});

test('this repository is the default source', (t) => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-repo-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  const res = run(t, load(t), [out]);
  assert.equal(res.code, 0, res.stderr);
  assert.match(read(out, 'docs/CONTRIBUTING.html'), /<a href="ci-workflows\.html">docs\/ci-workflows\.md<\/a>/);
});

test('a link to a missing document still fails the integrity check', (t) => {
  withFixture(t, { contributing: CONTRIBUTING + '\n[gone](docs/missing-doc.md)\n' }, (root, out) => {
    const res = run(t, load(t), [out], { HANDBOOK_REPO_ROOT: root });
    assert.equal(res.code, 1);
    assert.match(
      res.stderr,
      /handbook integrity check failed \(docs\/CONTRIBUTING\.html\): missing docs\/missing-doc\.md/,
    );
  });
});

test('the guards fail the build', async (t) => {
  await t.test('no output directory', (t) => {
    const res = run(t, load(t), []);
    assert.equal(res.code, 1);
    assert.match(res.stderr, /Usage: node scripts\/handbook\/build\.js <output-dir>/);
  });
  await t.test('too few screenshots', (t) => {
    withFixture(t, { screenshots: 10 }, (root, out) => {
      const res = run(t, load(t), [out], { HANDBOOK_REPO_ROOT: root });
      assert.equal(res.code, 1);
      assert.match(res.stderr, /found 13 screenshots, need at least MIN_SCREENSHOTS=170/);
    });
  });
  await t.test('no screenshot directory', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-empty-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const res = run(t, load(t), [path.join(root, '_out')], { HANDBOOK_REPO_ROOT: root });
    assert.equal(res.code, 1);
    assert.match(res.stderr, /found 0 screenshots/);
  });
  await t.test('no tailwind.config.js', (t) => {
    withFixture(t, { tailwind: false }, (root, out) => {
      const res = run(t, load(t), [out], { HANDBOOK_REPO_ROOT: root });
      assert.equal(res.code, 1);
      assert.match(res.stderr, /handbook: missing .*tailwind\.config\.js/);
    });
  });
  await t.test('no logo', (t) => {
    withFixture(t, { logo: false }, (root, out) => {
      const res = run(t, load(t), [out], { HANDBOOK_REPO_ROOT: root });
      assert.equal(res.code, 1);
      assert.match(res.stderr, /handbook: missing asset public\/logo\.png/);
    });
  });
  await t.test('too few documents', (t) => {
    withFixture(t, { docs: false }, (root, out) => {
      const res = run(t, load(t), [out], { HANDBOOK_REPO_ROOT: root });
      assert.equal(res.code, 1);
      assert.match(res.stderr, /found 3 docs, need at least MIN_DOCS=4/);
    });
  });
  await t.test('a screenshot that is too small, not a PNG or cannot be read', (t) => {
    withFixture(t, {}, (root, out) => {
      const shot = path.join(root, 'e2e/screenshots/baseline/shot-000.png');
      fs.writeFileSync(shot, PNG.subarray(0, 100));
      let res = run(t, load(t), [out], { HANDBOOK_REPO_ROOT: root });
      assert.equal(res.code, 1);
      assert.match(res.stderr, /shot-000\.png is 100 bytes \(must be > 1000\)/);
      fs.writeFileSync(shot, Buffer.alloc(2000, 1));
      res = run(t, load(t), [out], { HANDBOOK_REPO_ROOT: root });
      assert.equal(res.code, 1);
      assert.match(res.stderr, /shot-000\.png does not start with PNG magic bytes/);
      const build = load(t);
      const stat = fs.statSync;
      t.mock.method(fs, 'statSync', (p, ...rest) => {
        if (p === shot) throw new Error('gone');
        return stat(p, ...rest);
      });
      res = run(t, build, [out], { HANDBOOK_REPO_ROOT: root });
      assert.equal(res.code, 1);
      assert.match(res.stderr, /cannot stat .*shot-000\.png: gone/);
    });
  });
  await t.test('a document or an artifact that disappears, and an unreadable directory', (t) => {
    withFixture(t, {}, (root, out) => {
      const exists = fs.existsSync;
      let build = load(t);
      t.mock.method(fs, 'existsSync', (p) => (p === path.join(root, 'docs/notes.md') ? false : exists(p)));
      let res = run(t, build, [out], { HANDBOOK_REPO_ROOT: root });
      assert.equal(res.code, 1);
      assert.match(res.stderr, /handbook: missing markdown source docs\/notes\.md/);
      build = load(t);
      t.mock.method(fs, 'existsSync', (p) => (p === path.join(out, 'assets/mark.svg') ? false : exists(p)));
      res = run(t, build, [out], { HANDBOOK_REPO_ROOT: root });
      assert.equal(res.code, 1);
      assert.match(res.stderr, /integrity check failed \(manifest\): missing assets\/mark\.svg/);
      build = load(t);
      const readdir = fs.readdirSync;
      t.mock.method(fs, 'readdirSync', (p, ...rest) => {
        if (p === path.join(root, 'docs')) throw new Error('denied');
        return readdir(p, ...rest);
      });
      res = run(t, build, [out], { HANDBOOK_REPO_ROOT: root });
      assert.equal(res.code, 1);
      assert.match(res.stderr, /found 2 docs/);
    });
  });
});

test('marked: missing, or without parse() or Renderer, fails; the marked namespace export is accepted', async (t) => {
  await t.test('missing (Error)', (t) => {
    assert.throws(
      () => load(t, { loadError: new Error('Cannot find module marked') }),
      (err) => err instanceof Exit && err.code === 1,
    );
  });
  await t.test('missing (no Error object)', (t) => {
    const lines = [];
    t.mock.method(console, 'error', (m) => lines.push(m));
    assert.throws(() => load(t, { loadError: 'plain' }), Exit);
    assert.match(lines.join('\n'), /marked is required but could not be loaded[\s\S]*Original error: plain/);
  });
  await t.test('no parse()', (t) => {
    const lines = [];
    t.mock.method(console, 'error', (m) => lines.push(m));
    assert.throws(() => load(t, { marked: {} }), Exit);
    assert.match(lines.join('\n'), /no parse\(\) API found/);
  });
  await t.test('no Renderer', (t) => {
    const lines = [];
    t.mock.method(console, 'error', (m) => lines.push(m));
    assert.throws(() => load(t, { marked: { parse: () => '', marked: {} } }), Exit);
    assert.match(lines.join('\n'), /no Renderer class found/);
  });
  await t.test('the marked namespace export', (t) => {
    withFixture(t, {}, (root, out) => {
      const build = load(t, { marked: { marked: realMarked.marked } });
      const res = run(t, build, [out], { HANDBOOK_REPO_ROOT: root });
      assert.equal(res.code, 0, res.stderr);
      assert.match(read(out, 'docs/CONTRIBUTING.html'), /<a href="ci-workflows\.html">/);
    });
  });
});

test('as a script it builds and exits with the status of the build', (t) => {
  withFixture(t, {}, (root, out) => {
    const ok = spawnSync(process.execPath, [buildPath, out], {
      env: { ...process.env, HANDBOOK_REPO_ROOT: root },
      encoding: 'utf8',
    });
    assert.equal(ok.status, 0, ok.stderr);
    const bad = spawnSync(process.execPath, [buildPath], { env: process.env, encoding: 'utf8' });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /Usage/);
  });
});
