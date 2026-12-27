import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  CATALOG_DIR,
  checkCatalogs,
  duplicateKeys,
  findDuplicates,
  main,
  placeholders,
  readCatalogs,
  runEntry,
} from './translation-catalogs.mjs';

const agreeing = () => ({
  de: {
    'screens/home': { Send: 'Senden', 'Step {{step}}': 'Schritt {{step}}' },
    'general/errors': { invoice: 'An {{ recipient }}' },
  },
  fr: {
    'screens/home': { Send: 'Envoyer', 'Step {{step}}': 'Étape {{step}}' },
    'general/errors': { invoice: 'À {{recipient}}' },
  },
  it: {
    'screens/home': { Send: 'Invia', 'Step {{step}}': 'Passo {{step}}' },
    'general/errors': { invoice: 'A {{recipient}}' },
  },
});

function withRepo(catalogs, run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'catalogs-'));
  try {
    const directory = path.join(root, CATALOG_DIR);
    fs.mkdirSync(directory, { recursive: true });
    for (const [language, catalog] of Object.entries(catalogs)) {
      fs.writeFileSync(path.join(directory, `${language}.json`), JSON.stringify(catalog));
    }
    fs.writeFileSync(path.join(directory, 'README.txt'), 'not a catalog');
    return run(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function collect() {
  const lines = { log: [], error: [] };
  return { lines, log: (line) => lines.log.push(line), error: (line) => lines.error.push(line) };
}

test('the PR workflow runs this check and its tests at full coverage on every pull request', () => {
  const workflow = fs.readFileSync(new URL('../../.github/workflows/pr.yml', import.meta.url), 'utf8');
  const start = workflow.indexOf('      - name: Check translation catalogs\n');
  assert.ok(start >= 0, 'pr.yml has the step "Check translation catalogs"');
  const lint = workflow.indexOf('\n  lint:\n');
  const build = workflow.indexOf('\n  build:\n');
  assert.ok(lint < start && start < build, 'the step belongs to the lint job, which every pull request runs');
  const next = workflow.indexOf('\n      - name:', start + 1);
  const stepText = workflow.slice(start, next);
  assert.doesNotMatch(stepText, /\n {8}if:/, 'the step has no condition');
  for (const flag of ['lines', 'branches', 'functions'])
    assert.match(stepText, new RegExp(`--test-coverage-${flag}=100`));
  assert.match(stepText, /--test-coverage-include='scripts\/checks\/translation-catalogs\.mjs'/);
  assert.match(stepText, /scripts\/checks\/translation-catalogs\.test\.mjs/);
  assert.match(stepText, /\n {10}node scripts\/checks\/translation-catalogs\.mjs\n/);
});

test('placeholders lists each name once, sorted, ignoring spaces inside the braces', () => {
  assert.equal(placeholders('From {{ start }} to {{end}}, then {{start}}'), 'end, start');
  assert.equal(placeholders('No placeholder'), '');
});

test('agreeing catalogs have no problem', () => {
  assert.deepEqual(checkCatalogs(agreeing()), []);
});

test('a text missing in some languages is named with those languages', () => {
  const catalogs = agreeing();
  delete catalogs.fr['screens/home'].Send;
  delete catalogs.it['screens/home'].Send;
  catalogs.it['screens/kyc'] = { Name: 'Nome' };
  assert.deepEqual(checkCatalogs(catalogs), [
    '"screens/home > Send" is missing in fr, it',
    '"screens/kyc > Name" is missing in de, fr',
  ]);
});

test('placeholders that differ between languages are reported', () => {
  const catalogs = agreeing();
  catalogs.fr['general/errors'].invoice = 'À {{name}}';
  assert.deepEqual(checkCatalogs(catalogs), [
    '"general/errors > invoice" has different placeholders: de [recipient], fr [name], it [recipient]',
  ]);
});

test('placeholders of an English key must survive in every translation', () => {
  const catalogs = agreeing();
  for (const language of ['de', 'fr', 'it']) catalogs[language]['screens/home']['Step {{step}}'] = 'Schritt';
  assert.deepEqual(checkCatalogs(catalogs), [
    '"screens/home > Step {{step}}" has different placeholders: de [], fr [], it [], key [step]',
  ]);
});

test('entries that are not non-empty strings are reported', () => {
  const catalogs = agreeing();
  catalogs.de['screens/home'].Send = ' ';
  catalogs.fr['screens/home'].Send = 3;
  catalogs.it['general/errors'] = ['invoice'];
  catalogs.it['screens/home'] = null;
  assert.deepEqual(checkCatalogs(catalogs), [
    'de: "screens/home > Send" is empty',
    'fr: "screens/home > Send" is not a string',
    'it: namespace "screens/home" is not an object of texts',
    'it: namespace "general/errors" is not an object of texts',
    '"general/errors > invoice" is missing in it',
    '"screens/home > Send" is missing in fr, it',
    '"screens/home > Step {{step}}" is missing in it',
  ]);
});

test('a catalog that is not an object, or no catalog at all, is reported', () => {
  assert.deepEqual(checkCatalogs({}), ['no translation catalog found']);
  assert.deepEqual(checkCatalogs({ de: [] }), ['de: the catalog is not an object of namespaces']);
});

test('readCatalogs reads every JSON file of the directory and nothing else', () => {
  withRepo(agreeing(), (root) => {
    assert.deepEqual(Object.keys(readCatalogs(path.join(root, CATALOG_DIR))), ['de', 'fr', 'it']);
  });
});

test('readCatalogs names the catalog that is not valid JSON', () => {
  withRepo(agreeing(), (root) => {
    const directory = path.join(root, CATALOG_DIR);
    fs.writeFileSync(path.join(directory, 'fr.json'), '{"screens/home": {');
    assert.throws(() => readCatalogs(directory), {
      message: new RegExp(
        `^${path.join(directory, 'fr.json').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} is not valid JSON: `,
      ),
    });
  });
});

test('main fails with one line per problem and passes agreeing catalogs', () => {
  const broken = agreeing();
  delete broken.it['screens/home'].Send;
  withRepo(broken, (root) => {
    const out = collect();
    assert.equal(main({ root, log: out.log, error: out.error }), 1);
    assert.deepEqual(out.lines.error, [
      `Translation catalogs in ${CATALOG_DIR} disagree (1):`,
      '  - "screens/home > Send" is missing in it',
      'Add, rename or remove a text in every catalog in the same pull request.',
    ]);
  });
  withRepo(agreeing(), (root) => {
    const out = collect();
    assert.equal(main({ root, log: out.log, error: out.error }), 0);
    assert.deepEqual(out.lines.log, ['Translation catalogs agree: de, fr, it.']);
  });
});

test('duplicateKeys names each key that one object holds twice, with its path', () => {
  assert.deepEqual(duplicateKeys('"text"'), []);
  assert.deepEqual(duplicateKeys('{"a": {"x": "1", "y": "x"}, "b": {"x": "2"}}'), []);
  assert.deepEqual(
    duplicateKeys(
      '{"screens/home": {"Send": "Senden", "Say \\"hi\\"": "\\"Hallo\\"", "Send": "Schicken", "Send": "Los", "Say \\"hi\\"": "Hi"},' +
        ' "list": [{"a": 1, "a": 2}, ["b", "b"]], "list": []}',
    ),
    ['screens/home > Send', 'screens/home > Say "hi"', 'list > [] > a', 'list'],
  );
});

test('main reports a key added twice to one namespace, which JSON.parse would hide', () => {
  withRepo(agreeing(), (root) => {
    const directory = path.join(root, CATALOG_DIR);
    fs.writeFileSync(
      path.join(directory, 'de.json'),
      '{"screens/home": {"Send": "Senden", "Step {{step}}": "Schritt {{step}}", "Send": "Schicken"},' +
        ' "general/errors": {"invoice": "An {{ recipient }}"}}',
    );
    assert.deepEqual(findDuplicates(directory), ['de: "screens/home > Send" occurs more than once; keep one entry']);
    const out = collect();
    assert.equal(main({ root, log: out.log, error: out.error }), 1);
    assert.deepEqual(out.lines.error, [
      `Translation catalogs in ${CATALOG_DIR} disagree (1):`,
      '  - de: "screens/home > Send" occurs more than once; keep one entry',
      'Add, rename or remove a text in every catalog in the same pull request.',
    ]);
  });
});

test('main checks the catalogs of this repository by default', () => {
  const out = collect();
  assert.equal(main({ log: out.log, error: out.error }), 0, out.lines.error.join('\n'));
});

test('runEntry runs main only for the entry file and sets the exit code', () => {
  const self = new URL('./translation-catalogs.mjs', import.meta.url);
  const selfPath = new URL(self).pathname;
  assert.equal(runEntry(self.href, undefined), null);
  assert.equal(runEntry(self.href, path.join(os.tmpdir(), 'other.mjs')), null);
  const processRef = {};
  assert.equal(
    runEntry(pathToFileURL(selfPath).href, selfPath, () => 1, processRef),
    1,
  );
  assert.equal(processRef.exitCode, 1);
  const quiet = { exitCode: undefined };
  const original = console.log;
  console.log = () => {};
  try {
    assert.equal(runEntry(pathToFileURL(selfPath).href, selfPath, undefined, quiet), 0);
  } finally {
    console.log = original;
  }
  assert.equal(quiet.exitCode, 0);
});
