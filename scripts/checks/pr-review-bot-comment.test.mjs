import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';
import {
  BOT_MARKER,
  MAX_BODY,
  buildSections,
  composeBody,
  findBotComment,
  listUnverified,
  planComment,
  pullRequestNumber,
} from './pr-review-bot-comment.mjs';

const clean = {
  unverified: 'false',
  unverifiedCount: '',
  unverifiedList: '',
  eslintWarnings: '0',
  eslintErrors: '0',
  tscErrors: '0',
  auditStatus: 'ok',
  auditSection: '',
  todoCount: '0',
  todoList: '',
};

const botComment = (id, body = `# ${BOT_MARKER}\n\nold`) => ({ id, user: { type: 'Bot' }, body });

test('the review bot loads this module in both script steps and posts through planComment', () => {
  const workflow = fs.readFileSync(new URL('../../.github/workflows/pr-review-bot.yml', import.meta.url), 'utf8');
  const imports = workflow.match(
    /await import\(`\$\{process\.env\.GITHUB_WORKSPACE\}\/scripts\/checks\/pr-review-bot-comment\.mjs`\)/g,
  );
  assert.equal(imports.length, 2);
  assert.match(workflow, /github\.paginate\(github\.rest\.pulls\.listCommits, \{/);
  assert.match(workflow, /github\.paginate\(github\.rest\.issues\.listComments, \{/);
  assert.match(workflow, /const plan = planComment\(sections, existing\);/);
  assert.equal(workflow.match(/persist-credentials: false/g).length, 3, 'no checkout keeps a token');
  // Every value of the comment comes from an output a job before it declares, every list from its artifact.
  const { audit, review, comment } = parse(workflow).jobs;
  const env = Object.values(comment.steps.at(-1).env).join('\n');
  const used = [...env.matchAll(/needs\.(\w+\.outputs\.\w+)/g)].map(([, name]) => name);
  const declared = Object.entries({ audit, review }).flatMap(([id, job]) =>
    Object.keys(job.outputs).map((name) => `${id}.outputs.${name}`),
  );
  assert.deepEqual(used.sort(), declared.sort());
  const downloads = comment.steps.filter((step) => step.uses?.startsWith('actions/download-artifact@'));
  const uploads = [audit, review].map((job) =>
    job.steps.find((step) => step.uses?.startsWith('actions/upload-artifact@')),
  );
  assert.deepEqual(
    downloads.map((step) => step.with.name),
    uploads.map((step) => step.with.name),
  );
  uploads.forEach((upload, index) => {
    const file = `${downloads[index].with.path}/${upload.with.path}`;
    assert.ok(comment.steps.at(-1).with.script.includes(`read('${file}')`), file);
  });
  const guards = workflow.match(
    /const prNumber = pullRequestNumber\([^)]*\);\n\s+if \(prNumber === null\) \{\n\s+core\.setFailed\('No pull request number: a manual run needs the input pr_number\.'\);\n\s+return;\n\s+\}/g,
  );
  assert.equal(guards.length, 2, 'both script steps stop with a clear message without a pull request number');
});

test('pullRequestNumber takes a positive whole number and refuses everything else', () => {
  assert.equal(pullRequestNumber('1830'), 1830);
  assert.equal(pullRequestNumber(7), 7);
  for (const value of ['', undefined, 'abc', '0', '-3', '1.5', NaN]) assert.equal(pullRequestNumber(value), null);
});

test('the PR workflow runs these tests at full coverage in the lint job', () => {
  const workflow = fs.readFileSync(new URL('../../.github/workflows/pr.yml', import.meta.url), 'utf8');
  const start = workflow.indexOf('      - name: Check the npm audit report of the review bot\n');
  const step = workflow.slice(start, workflow.indexOf('\n      - name:', start + 1));
  assert.match(step, /--test-coverage-include='scripts\/checks\/pr-review-bot-comment\.mjs'/);
  assert.match(step, /scripts\/checks\/pr-review-bot-comment\.test\.mjs/);
});

test('listUnverified lists the commits GitHub does not show as verified', () => {
  const commits = [
    { sha: 'a'.repeat(40), commit: { message: 'Signed.', verification: { verified: true }, author: { name: 'A' } } },
    {
      sha: '1234567890abcdef',
      commit: { message: 'First line.\n\nBody', verification: { verified: false }, author: { name: 'B' } },
    },
    { sha: 'fedcba9876543210', commit: { message: 'No verification.', author: null } },
  ];
  assert.deepEqual(listUnverified(commits), {
    count: 2,
    list: '- `1234567` First line. (B)\n- `fedcba9` No verification. (unknown)',
  });
  assert.deepEqual(listUnverified([commits[0]]), { count: 0, list: '' });
});

test('listUnverified shows commit subjects and author names as plain text', () => {
  const commits = [
    {
      sha: 'abcdef1234567',
      commit: { message: 'Ping @octocat <b>*now*</b> [x](http://e)', author: { name: 'A_B' } },
    },
  ];
  assert.equal(
    listUnverified(commits).list,
    '- `abcdef1` Ping @&#8203;octocat &lt;b&gt;\\*now\\*&lt;/b&gt; \\[x\\](http://e) (A\\_B)',
  );
});

test('buildSections gives no section when every step is clean', () => {
  assert.deepEqual(buildSections(clean), []);
  assert.deepEqual(buildSections({ ...clean, auditSection: '  \n', eslintWarnings: undefined, todoCount: 'x' }), []);
});

test('buildSections reports each issue in a fixed order', () => {
  const sections = buildSections({
    unverified: 'true',
    unverifiedCount: '2',
    unverifiedList: '- `1234567` One (A)\n- `89abcde` Two (B)\n',
    eslintWarnings: '3',
    eslintErrors: '1',
    tscErrors: '4',
    auditStatus: 'ok',
    auditSection: '## ⚠️ Security: 0 critical, 5 high npm audit findings\n\ntable\n',
    todoCount: '2',
    todoList: '+// TODO one\n+// FIXME two\n',
  });
  assert.equal(sections.length, 5);
  assert.match(
    sections[0],
    /^## ⚠️ Unverified Commits \(2\)\n\nThe following commits are not signed\/verified:\n\n- `1234567` One \(A\)\n- `89abcde` Two \(B\)\n\n<details>\n<summary>How to sign commits<\/summary>\n\n```bash\n# SSH signing \(recommended\)\n/,
  );
  assert.ok(sections[0].endsWith('git push --force-with-lease\n```\n</details>'));
  assert.equal(sections[1], '## ❌ ESLint: 1 errors, 3 warnings');
  assert.equal(sections[2], '## ❌ TypeScript: 4 errors');
  assert.equal(sections[3], '## ⚠️ Security: 0 critical, 5 high npm audit findings\n\ntable');
  assert.equal(sections[4], '## ℹ️ New TODOs/FIXMEs (2)\n\n```diff\n+// TODO one\n+// FIXME two\n```');
});

test('buildSections puts the new TODOs into a fence that their own backticks cannot close', () => {
  const [section] = buildSections({ ...clean, todoCount: '1', todoList: '+// TODO run ``` and ````x````\n' });
  assert.equal(section, '## ℹ️ New TODOs/FIXMEs (1)\n\n`````diff\n+// TODO run ``` and ````x````\n`````');
});

test('buildSections marks ESLint warnings without errors as a warning', () => {
  assert.deepEqual(buildSections({ ...clean, eslintWarnings: '2' }), ['## ⚠️ ESLint: 0 errors, 2 warnings']);
});

test('buildSections reports an audit without usable output, whatever its section says', () => {
  const warning = '## ⚠️ Security: `npm audit` produced no usable output — vulnerability status unknown';
  assert.deepEqual(buildSections({ ...clean, auditStatus: 'failed', auditSection: 'old' }), [warning]);
  assert.deepEqual(buildSections({ ...clean, auditStatus: '' }), [warning]);
});

test('composeBody lists the sections, or says the current head is clean without asking to fix anything', () => {
  assert.equal(
    composeBody(['## A', '## B']),
    `# ${BOT_MARKER}\n\n## A\n\n---\n\n## B\n\n---\n<sub>This is an automated review. Please address the issues above.</sub>`,
  );
  assert.equal(
    composeBody([]),
    `# ${BOT_MARKER}\n\n## ✅ No issues found on the current head\n\n---\n<sub>This is an automated review.</sub>`,
  );
});

test('composeBody cuts a body above MAX_BODY at a line end and says so at the top', () => {
  assert.equal(MAX_BODY, 60000);
  const line = `| \`pkg\` | high | yes | ${'x'.repeat(200)} |`;
  const section = `## ⚠️ Security: many\n\n${Array.from({ length: 400 }, () => line).join('\n')}`;
  const body = composeBody([section, '## ℹ️ New TODOs/FIXMEs (1)']);
  assert.ok(body.length <= MAX_BODY, `${body.length} <= ${MAX_BODY}`);
  assert.ok(
    body.startsWith(`# ${BOT_MARKER}\n\n> This comment is cut, because GitHub limits the length of a comment.`),
  );
  assert.match(body, /The job summary of the run holds the full security report\.\n\n## ⚠️ Security: many\n/);
  assert.ok(body.endsWith(`${line}\n\n---\n<sub>This is an automated review. Please address the issues above.</sub>`));
  assert.doesNotMatch(body, /New TODOs/);
  const fits = composeBody([`## A\n${'y'.repeat(MAX_BODY - 200)}`]);
  assert.doesNotMatch(fits, /This comment is cut/);
});

test('findBotComment finds the bot comment anywhere in the list, and only a bot comment with the marker', () => {
  const others = Array.from({ length: 120 }, (_, index) => ({
    id: index,
    user: { type: 'User' },
    body: `comment ${index}`,
  }));
  const impostor = { id: 500, user: { type: 'User' }, body: `# ${BOT_MARKER}` };
  const otherBot = { id: 501, user: { type: 'Bot' }, body: 'another bot' };
  const noUser = { id: 502, body: `# ${BOT_MARKER}` };
  const noBody = { id: 503, user: { type: 'Bot' } };
  assert.equal(findBotComment([...others, impostor, otherBot, noUser, noBody]), null);
  const bot = botComment(900);
  assert.equal(findBotComment([...others, impostor, otherBot, bot]), bot);
});

test('planComment skips, creates or updates', () => {
  assert.deepEqual(planComment([], []), { action: 'skip' });
  assert.deepEqual(planComment(['## A'], []), { action: 'create', body: composeBody(['## A']) });
  assert.deepEqual(planComment(['## A'], [botComment(7)]), {
    action: 'update',
    commentId: 7,
    body: composeBody(['## A']),
  });
  assert.deepEqual(planComment([], [botComment(7)]), { action: 'update', commentId: 7, body: composeBody([]) });
});
