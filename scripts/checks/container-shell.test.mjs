import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import { bashSyntaxOf, checkWorkflows, isBash, main, runEntry } from './container-shell.mjs';

test('each Bash-only syntax is found', () => {
  const cases = {
    'set -euo pipefail': 'set -o pipefail',
    'true; set -o pipefail': 'set -o pipefail',
    'if [[ -n "$A" ]]; then :; fi': '[[ ]]',
    'cat <<< "$A"': '<<< here-string',
    'args+=("x")': 'array assignment',
    'echo "${#names[@]}"': 'array element',
    'while read -ra names; do :; done': 'read -a',
    'echo "${name//./-}"': '${var/...} substitution',
    "echo $'a\\n'": "$'...' quoting",
    'source ./env.sh': 'source',
    'function greet { :; }': 'function keyword',
    'diff <(ls a) b': 'process substitution',
  };
  for (const [script, name] of Object.entries(cases)) assert.deepEqual(bashSyntaxOf(script), [name], script);
});

test('POSIX scripts, GitHub expressions and comments pass', () => {
  const script = [
    '# set -euo pipefail, [[ x ]], arr=(a)',
    'if [ -n "$A" ] && [ "${B:-x}" = x ]; then echo "$(date)"; fi',
    'echo "${{ matrix.shard }} ${{ fromJSON(needs.a.outputs.parts)[0] }} ${{ x }}"',
    "grep -E '^[[:space:]]*x$' file | sort > out",
    'echo "open source code, a function of it"',
    'while read -r name; do cp "$name" dir/; done < list.txt',
    "printf '%s\\n' '$HOME' \"$(wc -l < f)\"",
    'case "$B" in main | develop) exit 1 ;; esac',
  ].join('\n');
  assert.deepEqual(bashSyntaxOf(script), []);
});

test('isBash takes bash and a custom bash command only', () => {
  assert.equal(isBash('bash'), true);
  assert.equal(isBash('bash --noprofile --norc -eo pipefail {0}'), true);
  assert.equal(isBash('sh'), false);
  assert.equal(isBash('bashful {0}'), false);
});

test('the shell comes from the step, the job, the workflow or sh', () => {
  const steps = [{ uses: 'actions/checkout@v7' }, { run: '[[ x ]]' }, { name: 'Named', run: '[[ x ]]', shell: 'bash' }];
  const workflows = {
    'none.yml': {},
    'host.yml': { jobs: { a: { steps } } },
    'empty.yml': { jobs: { a: { container: 'node:24' } } },
    'step.yml': { jobs: { a: { container: 'node:24', defaults: {}, steps } } },
    'job.yml': { jobs: { a: { container: 'node:24', defaults: { run: { shell: 'bash' } }, steps } } },
    'file.yml': { defaults: { run: { shell: 'bash {0}' } }, jobs: { a: { container: 'node:24', steps } } },
    'wrong.yml': {
      defaults: { run: {} },
      jobs: { a: { container: 'node:24', steps: [{ name: 'S', run: '[[ x ]]' }] } },
    },
  };
  assert.deepEqual(checkWorkflows(workflows), [
    'step.yml: job a, step "step 2" uses [[ ]] but runs in sh',
    'wrong.yml: job a, step "S" uses [[ ]] but runs in sh',
  ]);
});

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');

test('the job partial as merged with #2474 (no defaults) fails', () => {
  const doc = parse(fs.readFileSync(path.join(ROOT, '.github/workflows/visual-update.yml'), 'utf8'));
  assert.deepEqual(checkWorkflows({ 'visual-update.yml': doc }), []);
  delete doc.jobs.partial.defaults;
  const finding = (step) => (syntax) => `visual-update.yml: job partial, step "${step}" uses ${syntax} but runs in sh`;
  const render = ['set -o pipefail', '[[ ]]', '<<< here-string', 'array assignment', 'array element', 'read -a'];
  const collect = ['set -o pipefail', '<<< here-string', 'array element', 'read -a'];
  assert.deepEqual(checkWorkflows({ 'visual-update.yml': doc }), [
    ...[...render, '${var/...} substitution'].map(finding('Render every screenshot of the named specs')),
    ...collect.map(finding('Collect the rendered files')),
  ]);
});

function repository(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'container-shell-'));
  fs.mkdirSync(path.join(root, '.github/workflows'), { recursive: true });
  fs.writeFileSync(path.join(root, '.github/workflows/README.md'), 'no workflow');
  const job = { container: 'node:24', steps: [{ name: 'S', run }] };
  fs.writeFileSync(path.join(root, '.github/workflows/a.yaml'), JSON.stringify({ jobs: { job } }));
  return root;
}

test('main passes and fails on a repository', () => {
  const lines = [];
  assert.equal(main({ root: repository('echo ok'), log: (line) => lines.push(line), error: assert.fail }), 0);
  assert.deepEqual(lines, ['1 workflows: no container job runs Bash syntax without Bash.']);
  const errors = [];
  assert.equal(main({ root: repository('cat <<< x'), log: assert.fail, error: (line) => errors.push(line) }), 1);
  assert.deepEqual(errors, ['a.yaml: job job, step "S" uses <<< here-string but runs in sh']);
});

test('main defaults to this repository, whose workflows pass', () => {
  assert.equal(main({ log: () => undefined, error: assert.fail }), 0);
});

test('runEntry runs only as the entry point', () => {
  const processRef = { exitCode: undefined };
  const red = () => 1;
  assert.equal(runEntry(undefined, red, processRef), null);
  assert.equal(runEntry('/elsewhere.mjs', red, processRef), null);
  assert.equal(runEntry(new URL('./container-shell.mjs', import.meta.url).pathname, red, processRef), 1);
  assert.equal(processRef.exitCode, 1);
});
