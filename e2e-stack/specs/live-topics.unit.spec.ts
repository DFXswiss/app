/**
 * The topics of the shared tests (fixtures/live-topics.ts): the versioned catalogue and shared files pass, each rule
 * is proven with a failing example, and the reporter's lookup gives the topic and order of contract B.
 *
 * Needs no stack and no browser; runs in the coverage-gate project of the light checks. Owns no route.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { expect, test } from '@playwright/test';
import {
  checkCatalogue,
  checkLiveTopics,
  declaredTests,
  readLiveTopics,
  topicKey,
  topicOf,
} from './fixtures/live-topics';
import { specFilesIn, SPECS_DIR } from './fixtures/test-environments';

const CATALOGUE = JSON.stringify({
  version: 1,
  areas: [
    { area: 'App', groups: ['Start', 'Login'] },
    { area: 'API', groups: ['Version'] },
  ],
});

/** One shared test declaration with its annotations (a missing one left out). */
function declaration(title: string, group?: string, label?: string): string {
  const annotation = [
    group === undefined ? '' : `{ type: 'topic-group', description: ${JSON.stringify(group)} }`,
    label === undefined ? '' : `{ type: 'topic-label', description: ${JSON.stringify(label)} }`,
  ].filter(Boolean);
  return `test(${JSON.stringify(title)}, { annotation: [${annotation.join(', ')}] }, async () => {});\n`;
}

test.describe('topics of the shared tests', () => {
  let root: string;

  test.beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'live-topics-'));
    fs.mkdirSync(path.join(root, 'shared'));
  });

  test.afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const write = (files: Record<string, string>): string[] => {
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(root, name), text);
    return specFilesIn(root);
  };

  test('the versioned catalogue and every shared file pass, and every shared test has its topic', () => {
    const files = specFilesIn(SPECS_DIR);
    const { topics, errors } = readLiveTopics(SPECS_DIR, files);
    expect(errors).toEqual([]);
    const shared = files.filter((file) => file.startsWith('shared/'));
    expect(shared.length).toBeGreaterThan(0);
    for (const file of shared) {
      const { tests } = declaredTests(file, fs.readFileSync(path.join(SPECS_DIR, file), 'utf8'));
      expect(tests.length, file).toBeGreaterThan(0);
      for (const declared of tests) {
        expect(topics.get(topicKey(declared.group ?? '', declared.label ?? ''))?.file, declared.title).toBe(file);
      }
    }
    expect(topics.get(topicKey('App / Start', 'Start page opens'))).toMatchObject({
      area: 'App',
      group: 'Start',
      order: 1_001_001,
    });
  });

  test('order is area × 1000000 + group × 1000 + position, by file name and then by place in the file', () => {
    const files = write({
      'shared/b.spec.ts': declaration('b1', 'API / Version', 'Version shows') + declaration('b2', 'App / Login', 'Two'),
      'shared/a.spec.ts': declaration('a1', 'App / Login', 'One'),
      'ci-only.spec.ts': 'test("x", async () => {});\n',
    });
    const { topics, errors } = checkLiveTopics(CATALOGUE, files, root);
    expect(errors).toEqual([]);
    expect([...topics.values()].map(({ label, order }) => [label, order])).toEqual(
      expect.arrayContaining([
        ['One', 1_002_001],
        ['Two', 1_002_002],
        ['Version shows', 2_001_001],
      ]),
    );
    expect(topics.size).toBe(3);
  });

  test('a shared test without its group or label fails', () => {
    const files = write({
      'shared/a.spec.ts':
        declaration('no group', undefined, 'L') +
        declaration('no label', 'App / Start') +
        'test("no details", async () => {});\n',
    });
    const { errors } = checkLiveTopics(CATALOGUE, files, root);
    expect(errors).toHaveLength(3);
    expect(errors[0]).toContain('("no group") has no topic-group');
    expect(errors[1]).toContain('("no label") has no topic-label');
    expect(errors[2]).toContain('("no details") has no topic-group and topic-label');
  });

  test('an unknown group fails and names the known ones', () => {
    const files = write({ 'shared/a.spec.ts': declaration('t', 'App / Prices', 'Prices show') });
    expect(checkLiveTopics(CATALOGUE, files, root).errors).toEqual([
      expect.stringContaining(
        'names the group "App / Prices", which e2e-stack/live-topics.json does not know (App / Start, App / Login, API / Version)',
      ),
    ]);
  });

  test('an empty, too long, path-like or repeated label fails', () => {
    const files = write({
      'shared/a.spec.ts':
        declaration('empty', 'App / Start', '') +
        declaration('long', 'App / Start', 'x'.repeat(61)) +
        declaration('route', 'App / Start', 'The /buy page opens') +
        declaration('file', 'App / Start', 'buy.spec passes') +
        declaration('first', 'App / Start', 'Start page opens'),
      'shared/b.spec.ts': declaration('twin', 'App / Start', 'Start page opens'),
    });
    const { errors } = checkLiveTopics(CATALOGUE, files, root);
    expect(errors).toHaveLength(5);
    expect(errors[0]).toContain('("empty"): its label must be a non-empty text');
    expect(errors[1]).toContain('has 61 characters, at most 60 are allowed');
    expect(errors[2]).toContain('names a route or a file');
    expect(errors[3]).toContain('names a route or a file');
    expect(errors[4]).toContain(
      'shared/b.spec.ts line 1 ("twin"): its label "Start page opens" is already used in "App / Start" by e2e-stack/specs/shared/a.spec.ts line 5',
    );
  });

  test('a label of 60 characters passes', () => {
    const files = write({ 'shared/a.spec.ts': declaration('t', 'App / Start', 'x'.repeat(60)) });
    expect(checkLiveTopics(CATALOGUE, files, root).errors).toEqual([]);
  });

  test('a group with more than 10 tests fails; 10 pass', () => {
    const ten = Array.from({ length: 10 }, (_, i) => declaration(`t${i}`, 'App / Start', `Label ${i}`)).join('');
    expect(checkLiveTopics(CATALOGUE, write({ 'shared/a.spec.ts': ten }), root).errors).toEqual([]);
    const files = write({ 'shared/b.spec.ts': declaration('t10', 'App / Start', 'Label 10') });
    expect(checkLiveTopics(CATALOGUE, files, root).errors).toEqual([
      'the group "App / Start" of e2e-stack/live-topics.json has 11 tests, at most 10 are allowed. A person splits' +
        ' the group by topic (a new group in the catalogue).',
    ]);
  });

  test('an area with more than 10 groups fails; 10 pass', () => {
    const groups = (count: number): string =>
      JSON.stringify({
        version: 1,
        areas: [{ area: 'App', groups: Array.from({ length: count }, (_, i) => `G${i}`) }],
      });
    expect(checkCatalogue(groups(10)).errors).toEqual([]);
    expect(checkCatalogue(groups(11)).errors).toEqual([
      'e2e-stack/live-topics.json: the area "App" has 11 groups, at most 10 are allowed. A person splits the area by topic.',
    ]);
  });

  test('the catalogue refuses a missing version, a twice named area or group and a "/" in a name', () => {
    expect(checkCatalogue(JSON.stringify({ areas: [] })).errors[0]).toContain('"version"');
    expect(checkCatalogue('{').errors[0]).toContain('is no valid JSON');
    const { errors } = checkCatalogue(
      JSON.stringify({
        version: 1,
        areas: [
          { area: 'App', groups: ['Start', 'Start'] },
          { area: 'App', groups: ['Sign in/out'] },
          { area: 'API', groups: [] },
          { area: 'Buy', groups: ['x'], extra: true },
        ],
      }),
    );
    expect(errors).toEqual([
      'e2e-stack/live-topics.json: the area "App" names the group "Start" twice',
      'e2e-stack/live-topics.json names the area "App" twice',
      'e2e-stack/live-topics.json: a group of "App" "Sign in/out" must not hold "/", which separates area and group',
      'e2e-stack/live-topics.json: the area "API" has no group',
      expect.stringContaining('every area is { "area": "<name>", "groups": ["<group>", …] }'),
    ]);
  });

  test('a shared test in a loop, with a computed title or with unreadable details fails', () => {
    const files = write({
      'shared/a.spec.ts':
        "for (const n of ['a']) {\n" +
        declaration('in a loop', 'App / Start', 'Loop') +
        '}\n' +
        'const title = "x";\ntest(title, async () => {});\n' +
        "const details = { annotation: [] };\ntest('details', details, async () => {});\n" +
        "test.describe('group', () => {\n  test.skip(true, 'not a declaration');\n" +
        `  ${declaration('in describe', 'App / Start', 'Inside describe')}});\n`,
    });
    const { topics, errors } = checkLiveTopics(CATALOGUE, files, root);
    expect(errors).toEqual([
      expect.stringContaining('line 2 ("in a loop"): a shared test is declared in the file or in test.describe only'),
      expect.stringContaining('line 5: the title of a shared test must be one plain text'),
      expect.stringContaining("line 7: write the details of a shared test as { annotation: [{ type: 'topic-group'"),
      expect.stringContaining('line 7 ("details") has no topic-group and topic-label'),
    ]);
    expect([...topics.values()].map((topic) => topic.label)).toEqual(['Inside describe']);
  });

  test('a ci-only file is not read', () => {
    const files = write({ 'ci-only.spec.ts': 'for (const n of [1]) test(`t${n}`, async () => {});\n' });
    expect(checkLiveTopics(CATALOGUE, files, root)).toEqual({ topics: new Map(), errors: [] });
  });

  test('topicOf gives the topic of contract B, null without annotations, and an error for an unknown topic', () => {
    const files = write({ 'shared/a.spec.ts': declaration('t', 'App / Start', 'Start page opens') });
    const { topics } = checkLiveTopics(CATALOGUE, files, root);
    const annotations = [
      { type: 'topic-group', description: 'App / Start' },
      { type: 'topic-label', description: 'Start page opens' },
      { type: 'skip', description: 'other annotations are left alone' },
    ];
    expect(topicOf(annotations, topics)).toEqual({
      topic: { area: 'App', group: 'Start', label: 'Start page opens', order: 1_001_001 },
    });
    expect(JSON.stringify(topicOf(annotations, topics).topic)).toBe(
      '{"area":"App","group":"Start","label":"Start page opens","order":1001001}',
    );
    expect(topicOf([], topics)).toEqual({ topic: null });
    // A test of specs/shared/ without a topic (a declaration the static scan did not recognise) fails the run.
    expect(topicOf([], topics, true)).toEqual({
      topic: null,
      error: 'a test of e2e-stack/specs/shared/ has no topic of e2e-stack/live-topics.json',
    });
    expect(topicOf([{ type: 'topic-group', description: 'App / Start' }], topics)).toEqual({
      topic: null,
      error: 'the topic "App / Start" / "?" is not one of e2e-stack/live-topics.json',
    });
  });
});
