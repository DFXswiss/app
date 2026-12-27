/**
 * Unit test of the opt-in Waystone acceptance's entry (scripts/waystone-dev-acceptance.mjs) and of its guard
 * (fixtures/waystone-dev-run.ts, which playwright.config.ts asks for the output directory). It needs no stack, no
 * browser, no page and no network, so it runs in the project `coverage-gate` with the light checks as well as in a full
 * run. The script runs for real with `node`, but with a stand-in for `npx` first on its PATH (a shell script that records
 * what it was given and starts no Playwright) and with TMPDIR pointing at a directory of this test, so nothing reaches
 * DEV and nothing outside that directory is made or removed.
 *
 * Covered: the guard refuses every directory the script did not make for the run (token missing or malformed, a
 * directory elsewhere, another name, a link, no or another marker, no or a linked `output`) and answers the `output` of a
 * real one; the script refuses arguments before it makes anything, starts exactly `npx --no-install playwright test
 * --project waystone-dev` in e2e-stack with its own run directory and token (a caller's E2E_WAYSTONE_* and PLAYWRIGHT_*
 * variables dropped, PLAYWRIGHT_BROWSERS_PATH kept), passes Playwright's exit code on, removes its run directory after
 * success, failure, a start that failed and a SIGTERM it passed on, and never removes a directory the caller named.
 */

import { spawn } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { WAYSTONE_DEV_MARKER, WAYSTONE_DEV_REFUSAL, waystoneDevOutputDir } from './fixtures/waystone-dev-run';

const SCRIPT = join(__dirname, '..', 'scripts', 'waystone-dev-acceptance.mjs');
const STACK_DIR = realpathSync(join(__dirname, '..'));
const TOKEN = 'ab'.repeat(32);

let base: string;
test.beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'wdr-unit-')));
});
test.afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

/** A run directory as the script makes it, below `tmp`. */
function runDirIn(tmp: string, token = TOKEN): string {
  const dir = mkdtempSync(join(tmp, 'waystone-dev-'));
  writeFileSync(join(dir, WAYSTONE_DEV_MARKER), token);
  mkdirSync(join(dir, 'output'));
  return dir;
}

/** The guard for a run directory and exactly this token (undefined: no token variable), below this test's directory. */
function guardWith(dir: string, token: string | undefined): string {
  return waystoneDevOutputDir({ E2E_WAYSTONE_DEV_RUN_DIR: dir, E2E_WAYSTONE_DEV_RUN_TOKEN: token }, base);
}

/** The guard for a run directory with the run's token. */
function guard(dir: string): string {
  return guardWith(dir, TOKEN);
}

test.describe('the guard of the run directory', () => {
  test('answers the output directory of a run directory the script made', () => {
    const dir = runDirIn(base);
    expect(guard(dir)).toBe(join(dir, 'output'));
  });

  test('refuses a missing or malformed token', () => {
    const dir = runDirIn(base);
    for (const token of [undefined, '', TOKEN.toUpperCase(), TOKEN.slice(1), `${TOKEN}0`, 'zz'.repeat(32)]) {
      expect(() => guardWith(dir, token)).toThrow(WAYSTONE_DEV_REFUSAL);
    }
  });

  test('refuses a directory that is not directly below the temporary directory, or of another name', () => {
    const nested = join(base, 'nested');
    mkdirSync(nested);
    const other = mkdtempSync(join(base, 'other-'));
    writeFileSync(join(other, WAYSTONE_DEV_MARKER), TOKEN);
    mkdirSync(join(other, 'output'));
    const long = join(base, 'waystone-dev-ABCDEFG');
    for (const dir of [runDirIn(nested), other, long, '', 'relative/waystone-dev-abcdef', base]) {
      expect(() => guard(dir)).toThrow(WAYSTONE_DEV_REFUSAL);
    }
  });

  test('refuses a run directory that is missing or a link', () => {
    const real = runDirIn(base);
    const link = join(base, 'waystone-dev-LINK01');
    symlinkSync(real, link);
    for (const dir of [join(base, 'waystone-dev-absent'), link]) {
      expect(() => guard(dir)).toThrow(WAYSTONE_DEV_REFUSAL);
    }
  });

  test('refuses a run directory without its marker, with another token, or with a marker that is no file', () => {
    const missing = runDirIn(base);
    rmSync(join(missing, WAYSTONE_DEV_MARKER));
    const other = runDirIn(base, 'cd'.repeat(32));
    const folder = runDirIn(base);
    rmSync(join(folder, WAYSTONE_DEV_MARKER));
    mkdirSync(join(folder, WAYSTONE_DEV_MARKER));
    for (const dir of [missing, other, folder]) {
      expect(() => guard(dir)).toThrow(WAYSTONE_DEV_REFUSAL);
    }
  });

  test('refuses a run directory without its output directory, or whose output is a link', () => {
    const missing = runDirIn(base);
    rmSync(join(missing, 'output'), { recursive: true });
    const linked = runDirIn(base);
    rmSync(join(linked, 'output'), { recursive: true });
    const elsewhere = join(base, 'elsewhere');
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(linked, 'output'));
    for (const dir of [missing, linked]) {
      expect(() => guard(dir)).toThrow(WAYSTONE_DEV_REFUSAL);
    }
  });

  test('refuses everything without the variables of a run, below the system temporary directory too', () => {
    expect(() => waystoneDevOutputDir({})).toThrow(WAYSTONE_DEV_REFUSAL);
  });
});

/** The stand-in for npx: records what it was given; `wait` waits for a signal, otherwise it exits with STUB_EXIT. */
const STUB = `#!/bin/sh
# The stand-in's own shell messages (such as "Terminated" for its sleep killed by a group signal) are no output of the
# script under test: they go nowhere, so the script's stderr in the tests is the script's alone.
exec 2>/dev/null
{
  echo "args=$*"
  echo "cwd=$(pwd -P)"
  echo "run_dir=$E2E_WAYSTONE_DEV_RUN_DIR"
  echo "token=$E2E_WAYSTONE_DEV_RUN_TOKEN"
  echo "marker=$(cat "$E2E_WAYSTONE_DEV_RUN_DIR/${WAYSTONE_DEV_MARKER}" 2>/dev/null)"
  echo "output=$([ -d "$E2E_WAYSTONE_DEV_RUN_DIR/output" ] && echo yes || echo no)"
  echo "acceptance=$E2E_WAYSTONE_DEV_ACCEPTANCE"
  echo "no_copy=$PLAYWRIGHT_NO_COPY_PROMPT"
  echo "browsers=$PLAYWRIGHT_BROWSERS_PATH"
  echo "html=\${PLAYWRIGHT_HTML_REPORT:-unset}"
  echo "extra=\${E2E_WAYSTONE_EXTRA:-unset}"
} > "$STUB_RECORD"
if [ "$STUB_MODE" = "wait" ]; then
  # Another member of the process group, as Playwright's workers are: it records whether the signal reached it too.
  # It says when its trap is set; only then does the stand-in report ready, so the signal never comes too early.
  ( trap 'echo "group=TERM" >> "$STUB_RECORD"; exit 0' TERM; echo "member=ready" >> "$STUB_RECORD"; while :; do sleep 0.05; done ) &
  until grep -q '^member=ready$' "$STUB_RECORD"; do sleep 0.01; done
  trap 'echo "signal=TERM" >> "$STUB_RECORD"; wait; exit 143' TERM
  echo "ready=yes" >> "$STUB_RECORD"
  while :; do sleep 0.05; done
fi
if [ "$STUB_MODE" = "die" ]; then
  # Ends by a signal it does not handle: no exit code.
  kill -TERM $$
  sleep 5
fi
exit "\${STUB_EXIT:-0}"
`;

interface Run {
  code: number | null;
  record: Record<string, string>;
  stderr: string;
}

function stubDir(): string {
  const dir = join(base, 'bin');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'npx'), STUB);
  chmodSync(join(dir, 'npx'), 0o755);
  return dir;
}

function readRecord(file: string): Record<string, string> {
  if (!existsSync(file)) return {};
  return Object.fromEntries(
    readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => line.includes('='))
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );
}

/** The temporary directory of the script in this test, and the run directories left in it. */
function scriptTmp(): string {
  const dir = join(base, 'tmp');
  mkdirSync(dir, { recursive: true });
  return dir;
}

function leftRunDirs(): string[] {
  return readdirSync(scriptTmp()).filter((name) => name.startsWith('waystone-dev-'));
}

/** Runs the script with the stand-in; `onReady` may act once the stand-in waits (STUB_MODE wait). */
function runScript(options: {
  args?: string[];
  env?: Record<string, string>;
  path?: string;
  onReady?: (pid: number) => void;
}): Promise<Run> {
  const record = join(base, 'record.txt');
  rmSync(record, { force: true });
  const child = spawn(process.execPath, [SCRIPT, ...(options.args ?? [])], {
    env: {
      PATH: options.path ?? `${stubDir()}:${process.env.PATH ?? ''}`,
      TMPDIR: scriptTmp(),
      STUB_RECORD: record,
      ...options.env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  let poll: ReturnType<typeof setInterval> | undefined;
  if (options.onReady) {
    const onReady = options.onReady;
    poll = setInterval(() => {
      if (readRecord(record).ready !== 'yes') return;
      clearInterval(poll);
      poll = undefined;
      onReady(child.pid as number);
    }, 20);
  }
  return new Promise((resolve) => {
    child.on('exit', (code) => {
      if (poll) clearInterval(poll);
      resolve({ code, record: readRecord(record), stderr });
    });
  });
}

test.describe('the entry script of the acceptance', () => {
  test('refuses every argument before it makes anything', async () => {
    const run = await runScript({ args: ['--project', 'chromium'] });
    expect(run.code).toBe(2);
    expect(run.stderr).toContain('takes no arguments');
    expect(run.record).toEqual({});
    expect(leftRunDirs()).toEqual([]);
  });

  test("starts only the opt-in project with its own run directory and token, never the caller's", async () => {
    // A directory the caller names, with a file in it: neither used nor removed.
    const callers = join(base, 'callers');
    mkdirSync(callers);
    writeFileSync(join(callers, 'keep.txt'), 'keep');
    const run = await runScript({
      env: {
        E2E_WAYSTONE_DEV_RUN_DIR: callers,
        E2E_WAYSTONE_DEV_RUN_TOKEN: TOKEN,
        E2E_WAYSTONE_EXTRA: 'caller',
        PLAYWRIGHT_HTML_REPORT: callers,
        PLAYWRIGHT_BROWSERS_PATH: '/browsers',
      },
    });
    expect(run.code).toBe(0);
    const { record } = run;
    expect(record.args).toBe('--no-install playwright test --project waystone-dev');
    expect(record.cwd).toBe(STACK_DIR);
    expect(record.run_dir.startsWith(`${realpathSync(scriptTmp())}/waystone-dev-`)).toBe(true);
    expect(record.run_dir).toMatch(/\/waystone-dev-[A-Za-z0-9]{6}$/);
    expect(record.token).toMatch(/^[0-9a-f]{64}$/);
    expect(record.token).not.toBe(TOKEN);
    expect(record.marker).toBe(record.token);
    expect(record.output).toBe('yes');
    expect(record.acceptance).toBe('1');
    expect(record.no_copy).toBe('1');
    expect(record.browsers).toBe('/browsers');
    expect(record.html).toBe('unset');
    expect(record.extra).toBe('unset');
    // Its own run directory is gone, the caller's directory stays as it was.
    expect(existsSync(record.run_dir)).toBe(false);
    expect(leftRunDirs()).toEqual([]);
    expect(readFileSync(join(callers, 'keep.txt'), 'utf8')).toBe('keep');
  });

  test("passes Playwright's failure on and removes its run directory", async () => {
    const run = await runScript({ env: { STUB_EXIT: '3' } });
    expect(run.code).toBe(3);
    expect(run.record.run_dir).toBeTruthy();
    expect(existsSync(run.record.run_dir)).toBe(false);
    expect(leftRunDirs()).toEqual([]);
  });

  test('removes its run directory when Playwright cannot start', async () => {
    const empty = join(base, 'empty-bin');
    mkdirSync(empty);
    const run = await runScript({ path: empty });
    expect(run.code).toBe(1);
    expect(run.stderr).toContain('Playwright did not start');
    expect(leftRunDirs()).toEqual([]);
  });

  test("passes a SIGTERM on to Playwright's whole process group, waits for it and removes its run directory", async () => {
    const run = await runScript({
      env: { STUB_MODE: 'wait' },
      onReady: (pid) => process.kill(pid, 'SIGTERM'),
    });
    expect(run.record.signal).toBe('TERM');
    expect(run.record.group).toBe('TERM');
    expect(run.code).toBe(143);
    expect(existsSync(run.record.run_dir)).toBe(false);
    expect(leftRunDirs()).toEqual([]);
  });

  test('takes a second signal while or after Playwright ended without an error', async () => {
    const run = await runScript({
      env: { STUB_MODE: 'wait' },
      onReady: (pid) => {
        process.kill(pid, 'SIGTERM');
        setTimeout(() => {
          try {
            process.kill(pid, 'SIGTERM');
          } catch {
            // The script ended already.
          }
        }, 30);
      },
    });
    expect(run.code).toBe(143);
    expect(run.stderr).toBe('');
    expect(leftRunDirs()).toEqual([]);
  });

  test('counts a Playwright that ended by a signal it did not handle as failed, and removes its run directory', async () => {
    const run = await runScript({ env: { STUB_MODE: 'die' } });
    expect(run.code).toBe(1);
    expect(run.record.run_dir).toBeTruthy();
    expect(existsSync(run.record.run_dir)).toBe(false);
    expect(leftRunDirs()).toEqual([]);
  });
});
