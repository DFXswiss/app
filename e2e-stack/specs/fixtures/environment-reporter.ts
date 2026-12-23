/**
 * The log of a run on a real environment (playwright.environments.config.ts): JSON lines on stdout, also for a run
 * that passed. Every line carries the run's id (`run`) and its `type`:
 * - `run`, once at the end: environment, start, end, duration, result, the versions of the app and the API, the counts
 *   of the tests and every problem that failed the run;
 * - `test`, one per test: its result, duration and error;
 * - `step`, one per test step (Playwright's steps: hooks, fixtures, actions, expectations): name, category, start,
 *   duration, result, error;
 * - `request`, one per single request, also failed, aborted, timed-out, blocked and unchecked ones (keys:
 *   test-environments.ts, REQUEST_KEYS), with `slow` for one above 100 ms (no failure);
 * - `console`, one per console error or warning and per uncaught page error.
 * Nothing is aggregated. Addresses, errors and messages pass redactUrl/redactText first, so no token, cookie,
 * authorization header or sensitive query value reaches the log.
 *
 * The run fails when the log is incomplete: a test without the log of the request guard (its spec does not take
 * `test` from fixtures/environment.ts, or the guard did not finish), a log without its first or last line, a request
 * line without one of its keys, or a test that never ended. Failed tests keep their screenshot and trace in the
 * output directory of the run (named in the run line). Test output goes to stderr, so stdout holds the log only.
 */

import { randomUUID } from 'crypto';
import type { FullResult, Reporter, Suite, TestCase, TestError, TestResult, TestStep } from '@playwright/test/reporter';
import {
  allowedEntry,
  checkTestLog,
  ENVIRONMENT_LOG,
  redactText,
  redactUrl,
  requestRecord,
  resolveEnvironmentRun,
  type EnvironmentRun,
  type LogRecord,
} from './test-environments';

interface Versions {
  app: unknown;
  api: unknown;
}

function errorText(error: TestError | undefined): string | null {
  if (!error) return null;
  return redactText(error.message ?? error.value ?? 'error');
}

export default class EnvironmentReporter implements Reporter {
  private readonly run: EnvironmentRun = resolveEnvironmentRun(process.env);
  private readonly id = randomUUID();
  private readonly problems: string[] = [];
  private started = new Date();
  private versions: Promise<Versions> = Promise.resolve({ app: null, api: null });
  private planned: TestCase[] = [];
  private readonly ended = new Set<TestCase>();
  private readonly counts: Record<string, number> = {};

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

  /** The app's /version.json and front-api's /version, through the same allowed list as every other request. */
  private async readVersions(): Promise<Versions> {
    const read = async (url: string): Promise<unknown> => {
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
      try {
        const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15_000) });
        const body = Buffer.from(await response.arrayBuffer());
        this.emit({
          test: null,
          ...requestRecord({
            source: 'reporter',
            method: 'GET',
            url,
            status: response.status,
            size: body.length,
            start,
            total: performance.now() - t0,
            timing: 'total-only',
            outcome: 'finished',
          }),
        });
        return response.ok ? (JSON.parse(body.toString('utf8')) as unknown) : null;
      } catch (error) {
        const message = (error as Error).message;
        this.emit({
          test: null,
          ...requestRecord({
            source: 'reporter',
            method: 'GET',
            url,
            start,
            timing: 'none',
            outcome: /timeout|abort/i.test(message) ? 'timed_out' : 'failed',
            reason: message,
          }),
        });
        return null;
      }
    };
    const [app, api] = await Promise.all([read(`${this.run.appUrl}/version.json`), read(`${this.run.apiUrl}/version`)]);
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
    this.ended.add(test);
    this.counts[result.status] = (this.counts[result.status] ?? 0) + 1;
    const title = this.title(test);
    this.emit({
      type: 'test',
      test: title,
      file: test.location.file,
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
      if (record.type === 'request' && (record.outcome === 'blocked' || record.outcome === 'unchecked')) {
        this.problems.push(
          `${String(record.outcome)} ${String(record.method)} ${String(record.url)}: ${String(record.reason)}`,
        );
      }
    }
  }

  onStdOut(chunk: string | Buffer): void {
    process.stderr.write(chunk);
  }

  onStdErr(chunk: string | Buffer): void {
    process.stderr.write(chunk);
  }

  onError(error: TestError): void {
    const message = errorText(error) ?? 'error';
    this.problems.push(`error: ${message}`);
    this.emit({ type: 'error', message });
  }

  async onEnd(result: FullResult): Promise<{ status?: FullResult['status'] } | undefined> {
    const versions = await this.versions;
    const notEnded = this.planned.filter((test) => !this.ended.has(test));
    if (notEnded.length > 0 && result.status !== 'interrupted') {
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
      artifacts: this.run.outputDir,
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
