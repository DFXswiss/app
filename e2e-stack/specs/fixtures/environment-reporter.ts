/**
 * The log of a run on a real environment (playwright.environments.config.ts): JSON lines on stdout, also for a run
 * that passed. Every line carries the run's id (`run`) and its `type`:
 * - `run`, once at the end: environment, start, end, duration, result, the versions of the app and the API, the counts
 *   of the tests and every problem that failed the run;
 * - `test`, one per test: its file, its `topic` (area, group, label and order of the dashboard, live-topics.ts; null
 *   for a test outside specs/shared/), result, duration and error;
 * - `step`, one per test step (Playwright's steps: hooks, fixtures, actions, expectations): name, category, start,
 *   duration, result, error;
 * - `request`, one per single request, also failed, aborted, timed-out, blocked and unchecked ones (keys:
 *   test-environments.ts, REQUEST_KEYS), with `slow` for one above SLOW_MS (no failure);
 * - `console`, one per console error or warning and per uncaught page error.
 * Nothing is aggregated. Addresses, errors and messages pass redactUrl/redactText first, so no token, cookie,
 * authorization header or sensitive query value reaches the log.
 *
 * The run fails when the log is incomplete: a test without the log of the request guard (its spec does not take
 * `test` from fixtures/environment.ts, or the guard did not finish), a log without its first or last line, a request
 * line without one of its keys, or a test that never ended. Failed tests keep their screenshot (no trace) in the
 * output directory of the run (named in the run line). Test output goes to stderr, so stdout holds the log only.
 *
 * A run that reaches its limit (runLimitMs of the run) ends with the result `timedout`, and its first problem names the
 * limit, the test it stopped and the tests that never started. Playwright reports the end of such a run without waiting
 * for the worker it stops, so onEnd waits for the stopped test: its clean-up runs and its request log is in the run's.
 */

import { randomUUID } from 'crypto';
import * as http from 'http';
import * as https from 'https';
import * as path from 'path';
import type { FullResult, Reporter, Suite, TestCase, TestError, TestResult, TestStep } from '@playwright/test/reporter';
import {
  allowedEntry,
  checkTestLog,
  CONNECT_ATTEMPT_MS,
  ENVIRONMENT_LOG,
  errorDetail,
  guardLookup,
  isSharedSpec,
  redactText,
  redactUrl,
  REFUSED_AFTER_TESTS,
  requestRecord,
  resolveEnvironmentRun,
  specFilesIn,
  SPECS_DIR,
  STOPPED_TEST_MS,
  type EnvironmentRun,
  type LogRecord,
} from './test-environments';
import { readLiveTopics, topicOf, type LiveTopicsCheck } from './live-topics';
import { runId, runOutputDir } from './run-wallet';

interface Versions {
  app: unknown;
  api: unknown;
}

interface RunnerGuard {
  allow<T>(work: () => T): T;
}

/**
 * The runner's access through the Node guard (node-guard.cjs, which the config installs in the runner before the
 * reporter and any spec file load), claimed once, here: the spec files the runner loads find it claimed.
 */
function claimRunnerGuard(run: EnvironmentRun): RunnerGuard {
  const guard = (globalThis as Record<symbol, { claim(): RunnerGuard } | undefined>)[Symbol.for('dfx.e2e.node-guard')];
  if (!guard) {
    throw new Error(`The run on ${run.name} has no Node guard: start it with playwright.environments.config.ts.`);
  }
  return guard.claim();
}

/**
 * How long a version read may take until its whole answer is there, connecting included. The last address of the name
 * waits for its connection until this limit (guardLookup, CONNECT_ATTEMPT_MS), so a name that does not answer at all ends
 * here, `timed_out`, and so does an answer that keeps trickling: the end of the run waits for both reads.
 */
const READ_TIMEOUT_MS = 20_000;

/**
 * One GET on a new connection, which opens inside `allow`; never follows a redirect. It connects as the guard's client
 * does: the addresses the host cannot reach left out, CONNECT_ATTEMPT_MS for each address but the last.
 */
function getOnce(guard: RunnerGuard, url: string): Promise<{ status: number; body: Buffer }> {
  let limit: NodeJS.Timeout | undefined;
  return new Promise<{ status: number; body: Buffer }>((resolve, reject) => {
    const target = new URL(url);
    const client = target.protocol === 'https:' ? https : http;
    const options = {
      method: 'GET',
      agent: false,
      autoSelectFamilyAttemptTimeout: CONNECT_ATTEMPT_MS,
      lookup: guardLookup,
    };
    const outgoing = guard.allow(() =>
      client.request(target, options, (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('error', reject);
        response.on('end', () => resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks) }));
      }),
    );
    limit = setTimeout(() => {
      // Rejected first: an answer that had begun ends with the error of its lost connection instead.
      const error = new Error(`timeout: no complete answer within ${READ_TIMEOUT_MS} ms`);
      reject(error);
      outgoing.destroy(error);
    }, READ_TIMEOUT_MS);
    outgoing.on('error', reject);
    outgoing.end();
  }).finally(() => clearTimeout(limit));
}

function errorText(error: TestError | undefined): string | null {
  if (!error) return null;
  return redactText(error.message ?? error.value ?? 'error');
}

/**
 * The problem a request line names, or null: blocked, unchecked and unfinished fail the run, in the log of a test and
 * after the last test alike (an allowed request the browser sent without the guard's route is no violation of the
 * guard, and still unchecked).
 */
function requestProblem(record: LogRecord): string | null {
  if (record.type !== 'request') return null;
  if (record.outcome !== 'blocked' && record.outcome !== 'unchecked' && record.outcome !== 'unfinished') return null;
  // A line of the Node guard has no method: its reason names what was opened and where to.
  return record.method === null
    ? `${String(record.outcome)} ${String(record.reason)}`
    : `${String(record.outcome)} ${String(record.method)} ${String(record.url)}: ${String(record.reason)}`;
}

/** Whether `text` contains `part` followed by the end, a space, a colon or a comma (so `/v1/read` is not `/v1/read?a`). */
function containsWhole(text: string, part: string): boolean {
  for (let at = text.indexOf(part); at !== -1; at = text.indexOf(part, at + 1)) {
    const next = text.charAt(at + part.length);
    if (next === '' || next === ' ' || next === ':' || next === ',') return true;
  }
  return false;
}

/**
 * Whether a violation's text names the request of a line: its method and address (a violation between two tests has a
 * prefix, one of an unfinished request adds the time it waited), or, for a blocked line, its reason (a blocked redirect
 * is a violation of its first address, its line one of the hop; a line of the Node guard has no method).
 */
function namesRequest(text: string, record: LogRecord): boolean {
  if (
    record.method !== null &&
    record.url !== null &&
    containsWhole(text, `${String(record.method)} ${String(record.url)}`)
  )
    return true;
  return (
    record.outcome === 'blocked' &&
    typeof record.reason === 'string' &&
    record.reason !== '' &&
    text.includes(record.reason)
  );
}

export default class EnvironmentReporter implements Reporter {
  private readonly run: EnvironmentRun = resolveEnvironmentRun(process.env);
  private readonly guard = claimRunnerGuard(this.run);
  private readonly id = randomUUID();
  private readonly problems: string[] = [];
  private started = new Date();
  private versions: Promise<Versions> = Promise.resolve({ app: null, api: null });
  private planned: TestCase[] = [];
  private readonly begun = new Set<TestCase>();
  private readonly ended = new Set<TestCase>();
  /** Called at each end of a test, while onEnd waits for the one the run's limit stopped. */
  private testEnded: () => void = () => undefined;
  private readonly counts: Record<string, number> = {};
  private readonly topics: LiveTopicsCheck['topics'] = this.readTopics();

  /** The topics of the shared tests (live-topics.ts); an error of the catalogue or an annotation fails the run. */
  private readTopics(): LiveTopicsCheck['topics'] {
    const { topics, errors } = readLiveTopics(SPECS_DIR, specFilesIn(SPECS_DIR));
    for (const error of errors) this.problems.push(`topics: ${error}`);
    return topics;
  }

  printsToStdio(): boolean {
    return true;
  }

  private emit(record: LogRecord): void {
    process.stdout.write(`${JSON.stringify({ run: this.id, ...record })}\n`);
  }

  private title(test: TestCase): string {
    return redactText(test.titlePath().filter(Boolean).join(' > '));
  }

  onBegin(_config: unknown, suite: Suite): void {
    this.started = new Date();
    this.planned = suite.allTests();
    this.versions = this.readVersions();
  }

  /**
   * The app's /version.json and front-api's /version, through the same allowed list as every other request. Each GET
   * writes exactly one request line (its transport: blocked, failed, timed out or finished with its status); a
   * version that could not be read (blocked, no answer, a status other than 2xx, no JSON object, no non-empty
   * `commit`) is a problem of the run, so a run never passes without its versions.
   */
  private async readVersions(): Promise<Versions> {
    const read = async (what: string, url: string): Promise<unknown> => {
      const missing = (why: string): null => {
        this.problems.push(`no ${what}: GET ${redactUrl(url)} ${why}`);
        return null;
      };
      if (!allowedEntry(this.run.allowed, 'GET', url, this.run.requireHttps)) {
        const reason = `not in the allowed requests of ${this.run.name} (e2e-stack/allowed-requests.json)`;
        this.emit({
          test: null,
          ...requestRecord({ source: 'reporter', method: 'GET', url, timing: 'none', outcome: 'blocked', reason }),
        });
        this.problems.push(`blocked GET ${redactUrl(url)}: ${reason}`);
        return null;
      }
      const start = Date.now();
      const t0 = performance.now();
      let response: { status: number; body: Buffer };
      try {
        response = await getOnce(this.guard, url);
      } catch (error) {
        // The error with its code, causes and, for Node's connect to a name with several addresses (an AggregateError
        // without a message), each attempt, as the guard's own lines name them (errorDetail).
        const message = errorDetail(error);
        this.emit({
          test: null,
          ...requestRecord({
            source: 'reporter',
            method: 'GET',
            url,
            start,
            timing: 'none',
            outcome: /timeout|abort/i.test(String((error as Error)?.message ?? '')) ? 'timed_out' : 'failed',
            reason: message,
          }),
        });
        return missing(`failed: ${redactText(message)}`);
      }
      this.emit({
        test: null,
        ...requestRecord({
          source: 'reporter',
          method: 'GET',
          url,
          status: response.status,
          size: response.body.length,
          start,
          total: performance.now() - t0,
          timing: 'total-only',
          outcome: 'finished',
        }),
      });
      if (response.status < 200 || response.status >= 300) return missing(`answered ${response.status}`);
      let parsed: unknown;
      try {
        parsed = JSON.parse(response.body.toString('utf8'));
      } catch (error) {
        return missing(`answered no JSON: ${redactText((error as Error).message)}`);
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return missing('answered no JSON object');
      }
      // Both contracts (the app's version.json and front-api's /version) name the commit that runs: without it, the
      // answer identifies nothing.
      const commit = (parsed as Record<string, unknown>).commit;
      if (typeof commit !== 'string' || commit.trim() === '') return missing('answered no commit');
      return parsed;
    };
    const [app, api] = await Promise.all([
      read('app version', `${this.run.appUrl}/version.json`),
      read('API version', `${this.run.apiUrl}/version`),
    ]);
    const pick = (value: unknown, keys: string[]): unknown => {
      if (value === null || typeof value !== 'object') return null;
      const source = value as Record<string, unknown>;
      return Object.fromEntries(keys.map((key) => [key, source[key] ?? null]));
    };
    const backend =
      (api as { upstreams?: { backend?: { commit?: unknown } } } | null)?.upstreams?.backend?.commit ?? null;
    return {
      app: pick(app, ['version', 'commit', 'buildTime']),
      api:
        api === null
          ? null
          : { frontApiCommit: (pick(api, ['commit']) as { commit: unknown }).commit, backendCommit: backend },
    };
  }

  onTestBegin(test: TestCase): void {
    this.begun.add(test);
  }

  onStepEnd(test: TestCase, _result: TestResult, step: TestStep): void {
    this.emit({
      type: 'step',
      test: this.title(test),
      name: redactText(step.title),
      category: step.category,
      start: step.startTime.toISOString(),
      duration_ms: step.duration,
      result: step.error ? 'failed' : 'passed',
      error: errorText(step.error),
    });
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    this.logTest(test, result);
    this.ended.add(test);
    this.testEnded();
  }

  private logTest(test: TestCase, result: TestResult): void {
    this.counts[result.status] = (this.counts[result.status] ?? 0) + 1;
    const title = this.title(test);
    const shared = isSharedSpec(path.relative(SPECS_DIR, test.location.file).split(path.sep).join('/'));
    const { topic, error } = topicOf(test.annotations, this.topics, shared);
    if (error) this.problems.push(`"${title}": ${error}`);
    this.emit({
      type: 'test',
      test: title,
      file: test.location.file,
      topic,
      result: result.status,
      start: result.startTime.toISOString(),
      duration_ms: result.duration,
      error: errorText(result.error),
    });
    const attachment = result.attachments.find((candidate) => candidate.name === ENVIRONMENT_LOG);
    if (!attachment && result.status === 'skipped') return;
    const { records, problems } = checkTestLog(attachment?.body?.toString('utf8'));
    for (const record of records) this.emit({ test: title, ...record });
    for (const problem of problems) this.problems.push(`incomplete log of "${title}": ${problem}`);
    for (const record of records) {
      const problem = requestProblem(record);
      if (problem !== null) this.problems.push(problem);
    }
  }

  onStdOut(chunk: string | Buffer, test?: TestCase): void {
    const text = chunk.toString();
    if (!test && text.startsWith(REFUSED_AFTER_TESTS)) {
      this.takeRefusedAfterTests(text.slice(REFUSED_AFTER_TESTS.length));
      return;
    }
    process.stderr.write(chunk);
  }

  /**
   * What a worker's guard refused after its last test (fixtures/environment.ts, refusedAfterTests): each request line
   * into the log, each refusal a problem of the run, and each request line with an outcome that fails a test's log
   * (requestProblem: blocked, unchecked, unfinished) a problem as well, also when the guard named no violation for it
   * (an allowed request the browser sent without the guard's route, for example on the page of the run's wallet).
   */
  private takeRefusedAfterTests(json: string): void {
    let parsed: { records?: unknown; violations?: unknown };
    try {
      parsed = JSON.parse(json) as { records?: unknown; violations?: unknown };
    } catch {
      this.problems.push('requests were refused after the last test, and their lines could not be read');
      return;
    }
    const records = Array.isArray(parsed.records) ? (parsed.records as LogRecord[]) : [];
    const violations = Array.isArray(parsed.violations) ? parsed.violations : [];
    for (const record of records) this.emit({ test: null, ...record });
    const texts = violations.map((violation) => redactText(String(violation)));
    const found = new Set<string>(texts.map((text) => `after the last test: ${text}`));
    // A refused request is usually both a violation and a line, in other words (a prefix, the time it waited, the first
    // address of a redirect): its line is named only where no violation names that request.
    for (const record of records) {
      const problem = requestProblem(record);
      if (problem !== null && !texts.some((text) => namesRequest(text, record)))
        found.add(`after the last test: ${problem}`);
    }
    this.problems.push(...found);
    if (violations.length === 0 && records.length === 0)
      this.problems.push('requests were refused after the last test');
  }

  onStdErr(chunk: string | Buffer): void {
    process.stderr.write(chunk);
  }

  onError(error: TestError): void {
    const message = errorText(error) ?? 'error';
    this.problems.push(`error: ${message}`);
    this.emit({ type: 'error', message });
  }

  /** The test under way, if any: workers is 1, so there is at most one. */
  private underWay(): TestCase | undefined {
    return [...this.begun].find((test) => !this.ended.has(test));
  }

  /**
   * The run reached its limit: waits for the end of the test it stopped, at most STOPPED_TEST_MS, and puts first what
   * happened. Playwright's own two messages (it names the limit of the clean-up as well) stay below it.
   */
  private async stoppedAtLimit(): Promise<void> {
    const stopped = this.underWay();
    if (stopped) {
      let timer: NodeJS.Timeout | undefined;
      await new Promise<void>((resolve) => {
        this.testEnded = () => resolve();
        timer = setTimeout(resolve, STOPPED_TEST_MS);
      });
      clearTimeout(timer);
    }
    const titles = (tests: TestCase[]): string => tests.map((test) => `"${this.title(test)}"`).join('; ');
    const neverBegun = this.planned.filter((test) => !this.begun.has(test));
    this.problems.unshift(
      `the run on ${this.run.name} was stopped at its limit of ${(this.run.runLimitMs ?? 0) / 1000} s for the whole run` +
        (stopped ? `, during ${titles([stopped])}` : '') +
        (stopped && !this.ended.has(stopped) ? ` (not ended ${STOPPED_TEST_MS / 1000} s later)` : '') +
        (neverBegun.length > 0
          ? `; ${neverBegun.length} test(s) never started and checked nothing: ${titles(neverBegun)}`
          : ''),
    );
  }

  async onEnd(result: FullResult): Promise<{ status?: FullResult['status'] } | undefined> {
    if (result.status === 'timedout') await this.stoppedAtLimit();
    const versions = await this.versions;
    const notEnded = this.planned.filter((test) => !this.ended.has(test));
    if (notEnded.length > 0 && result.status !== 'interrupted' && result.status !== 'timedout') {
      this.problems.push(
        `incomplete log: ${notEnded.length} planned test(s) never ended (${notEnded.map((test) => this.title(test)).join('; ')})`,
      );
    }
    const passed = result.status === 'passed' && this.problems.length === 0;
    const end = new Date();
    this.emit({
      type: 'run',
      environment: this.run.name,
      start: this.started.toISOString(),
      end: end.toISOString(),
      duration_ms: end.getTime() - this.started.getTime(),
      result: passed ? 'passed' : result.status === 'passed' ? 'failed' : result.status,
      app_version: versions.app,
      api_version: versions.api,
      tests: this.counts,
      artifacts: runOutputDir(this.run.outputDir, runId(process.env)),
      problems: this.problems,
    });
    if (!passed) {
      process.stderr.write(
        `Run on ${this.run.name} ${result.status === 'passed' ? 'failed' : result.status}` +
          (this.problems.length > 0 ? `:\n- ${this.problems.join('\n- ')}\n` : '.\n'),
      );
    }
    return passed ? undefined : { status: 'failed' };
  }
}
