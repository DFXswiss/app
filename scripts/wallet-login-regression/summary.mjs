// Summary of a run of the wallet login regression suite (run.sh): one line per case and the exit code of run.sh.
// 0 every case passed; 1 a control or an extension fact failed; 2 only @strict cases failed (the known findings of
// #2225). Reads Playwright's JSON report; prints titles and the first line of each failure, never request bodies.
import fs from 'node:fs';

const [, , file] = process.argv;
const report = JSON.parse(fs.readFileSync(file, 'utf8'));

const cases = [];
function walk(suite, file) {
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests ?? []) {
      const last = test.results?.[test.results.length - 1];
      const message = last?.errors?.[0]?.message ?? last?.error?.message ?? '';
      cases.push({
        project: test.projectName,
        title: `${file}: ${spec.title}`,
        status: test.status === 'expected' ? 'passed' : test.status === 'skipped' ? 'skipped' : 'failed',
        strict: spec.title.includes('@strict'),
        message:
          message
            .replace(/\u001b\[[0-9;]*m/g, '')
            .split('\n')
            .find((line) => line.trim()) ?? '',
      });
    }
  }
  for (const child of suite.suites ?? []) walk(child, file ?? child.file ?? child.title);
}
for (const suite of report.suites ?? []) walk(suite, suite.file ?? suite.title);

for (const c of cases) {
  console.log(
    `${c.status.padEnd(7)} [${c.project}] ${c.title}${c.status === 'failed' ? `\n          ${c.message}` : ''}`,
  );
}

const failed = cases.filter((c) => c.status !== 'passed');
const unexpected = failed.filter((c) => !c.strict);
const strict = failed.filter((c) => c.strict);
const loadErrors = report.errors ?? [];
console.log(
  `\nwallet-login-regression: ${cases.length} cases, ${cases.length - failed.length} passed, ` +
    `${strict.length} strict failed (known #2225 findings), ${unexpected.length} other failed or skipped` +
    (loadErrors.length ? `, ${loadErrors.length} load errors` : ''),
);
if (!cases.length || unexpected.length || loadErrors.length) process.exit(1);
process.exit(strict.length ? 2 : 0);
