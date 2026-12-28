// Summary of a run of the wallet login regression suite (run.sh, docs/wallet-login-regression.md): one line per case,
// and the verdict as the exit code of run.sh. Reads Playwright's JSON report; prints titles and the first line of each
// failure, never a request body.
//
//   0  every case passed, and the run itself had no error
//   1  anything else that is not a known finding: a control or extension fact failed; a case was skipped, timed out or
//      interrupted; a strict case failed without its own #2225 diagnostic (for example because the app's server went
//      away); the run had a global or load error; the report is missing, empty, unreadable or holds no case
//   2  every failure is a @strict case that failed (not timed out) with the #2225-F… diagnostic its own title names,
//      and nothing else went wrong: only the known findings of #2225
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const OK = 0;
export const UNEXPECTED = 1;
export const KNOWN = 2;

// the id of a finding a strict case states, as in "@strict #2225-F1a …"
const STRICT_TITLE = /@strict\s+(#2225-F\d+[a-z]?)\b/;

const stripColours = (text) => text.replace(/\u001b\[[0-9;]*m/g, '');

function firstLine(text) {
  return (
    stripColours(text)
      .split('\n')
      .find((line) => line.trim()) ?? ''
  );
}

/** The cases of a Playwright JSON report, each with what the verdict needs. */
export function casesOf(report) {
  const cases = [];
  const walk = (suite, file) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const last = test.results?.[test.results.length - 1];
        const errors = [...(last?.errors ?? []), ...(last?.error ? [last.error] : [])].map((e) =>
          stripColours(e?.message ?? ''),
        );
        cases.push({
          project: test.projectName ?? '',
          title: `${file ?? '?'}: ${spec.title}`,
          // Playwright's verdict of the case (expected, unexpected, skipped, flaky) and the status of its last attempt
          // (passed, failed, timedOut, interrupted, skipped)
          outcome: test.status,
          status: last?.status ?? 'missing',
          finding: STRICT_TITLE.exec(spec.title)?.[1],
          strict: /@strict/.test(spec.title),
          errors,
        });
      }
    }
    for (const child of suite.suites ?? []) walk(child, file ?? child.file ?? child.title);
  };
  for (const suite of report.suites ?? []) walk(suite, suite.file ?? suite.title);
  return cases;
}

/** How one case counts: passed, known (a matching #2225 diagnostic) or unexpected, with the reason. */
export function judge(c) {
  if (c.outcome === 'expected' && c.status === 'passed') return { kind: 'passed' };
  if (c.status === 'skipped' || c.outcome === 'skipped') return { kind: 'unexpected', reason: 'skipped' };
  if (c.status === 'timedOut') return { kind: 'unexpected', reason: 'timed out' };
  if (c.status === 'interrupted') return { kind: 'unexpected', reason: 'interrupted' };
  if (c.outcome === 'flaky') return { kind: 'unexpected', reason: 'flaky (passed on a retry)' };
  if (c.status !== 'failed') return { kind: 'unexpected', reason: `status ${c.status}` };
  if (!c.strict) return { kind: 'unexpected', reason: 'failed' };
  if (!c.finding) return { kind: 'unexpected', reason: '@strict case without a #2225-F… id in its title' };
  // Only the first line of a message is the assertion's own text ("Error: #2225-F…: …" of its expect message). Playwright
  // appends the code frame of the failing line to the messages of its JSON report, two lines above and three below, so
  // a failed guard just above the finding's assertion would carry that assertion's source text further down.
  const diagnostic = c.errors.map(firstLine).find((line) => line.includes(`${c.finding}:`));
  if (!diagnostic) {
    return {
      kind: 'unexpected',
      reason: `failed without its ${c.finding} diagnostic: ${firstLine(c.errors[0] ?? '')}`,
    };
  }
  return { kind: 'known', reason: diagnostic.slice(diagnostic.indexOf(`${c.finding}:`)) };
}

/** The verdict of a report given as its text (or undefined when the file is missing). */
export function verdict(text) {
  const lines = [];
  if (text === undefined) return { code: UNEXPECTED, lines: ['no report: Playwright wrote no report.json'] };
  if (!text.trim()) return { code: UNEXPECTED, lines: ['empty report'] };
  let report;
  try {
    report = JSON.parse(text);
  } catch (e) {
    return { code: UNEXPECTED, lines: [`unreadable report: ${e.message}`] };
  }
  if (!report || typeof report !== 'object') return { code: UNEXPECTED, lines: ['the report is no JSON object'] };

  const cases = casesOf(report);
  const counts = { passed: 0, known: 0, unexpected: 0 };
  for (const c of cases) {
    const { kind, reason } = judge(c);
    counts[kind] += 1;
    const label = kind === 'known' ? 'known' : kind === 'passed' ? 'passed' : 'FAILED';
    lines.push(`${label.padEnd(7)} [${c.project}] ${c.title}${reason ? `\n          ${reason}` : ''}`);
  }
  const runErrors = (report.errors ?? []).map((e) => firstLine(e?.message ?? String(e)));
  for (const error of runErrors) lines.push(`ERROR   run: ${error}`);

  lines.push(
    `\nwallet-login-regression: ${cases.length} cases, ${counts.passed} passed, ` +
      `${counts.known} known #2225 findings, ${counts.unexpected} unexpected, ${runErrors.length} run errors`,
  );
  if (!cases.length) {
    lines.push('no case ran');
    return { code: UNEXPECTED, lines };
  }
  if (counts.unexpected || runErrors.length) return { code: UNEXPECTED, lines };
  return { code: counts.known ? KNOWN : OK, lines };
}

/** Prints the summary of the report `file` and returns the exit code. */
export function main(file, print = console.log) {
  const text = file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;
  const { code, lines } = verdict(text);
  print(lines.join('\n'));
  return code;
}

// the command line; summary.test.mjs runs it as a child process, which the coverage of the test run does not see
/* node:coverage ignore next 3 */
if (fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1] ?? '.')) {
  process.exit(main(process.argv[2]));
}
