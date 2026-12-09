import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  BOT_MARKER,
  buildSections,
  composeBody,
  findBotComment,
  listUnverified,
  planComment,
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
  assert.match(workflow, /persist-credentials: false/);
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
