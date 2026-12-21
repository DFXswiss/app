#!/usr/bin/env node
// The only entry of the opt-in Waystone acceptance on the live DEV service (specs/waystone-dev.acceptance.ts):
//
//   npm run e2e:waystone-dev        (from the repository root)
//
// It takes no arguments, so no CLI flag can change the target, the project or where Playwright writes. For each run it
// makes a fresh directory of its own below the system's temporary directory (mkdtemp, mode 0700) with a random run token
// in a marker file, starts Playwright once in a subprocess with an environment it sets itself (the opt-in, that directory,
// that token; every caller-supplied E2E_WAYSTONE_* variable and every PLAYWRIGHT_* variable dropped, except
// PLAYWRIGHT_BROWSERS_PATH, which only says where the installed browsers are), and removes that directory, and only it,
// when Playwright ended, failed, did not start or was interrupted. playwright.config.ts accepts the opt-in only for a
// directory that this script made for this run (specs/fixtures/waystone-dev-run.ts: its marker holds the token), and
// puts Playwright's output into a subdirectory of it, so Playwright clears nothing else.
//
// Signals: Playwright runs in a process group of its own (npx, Playwright and its workers), so an interrupt of the
// terminal reaches only this script, which passes each SIGINT, SIGTERM and SIGHUP it receives on to that whole group,
// waits until npx ended and then cleans up. Only a SIGKILL of this script can leave its directory (mode 0700) behind in the
// temporary directory.
//
// Tested without a stack, with a stand-in for npx, in specs/waystone-dev-run.unit.spec.ts.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv.length > 2) {
  console.error('waystone-dev-acceptance takes no arguments: the target, project and output are fixed.');
  process.exit(2);
}

const stackDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const runDir = mkdtempSync(join(realpathSync(tmpdir()), 'waystone-dev-'));
const token = randomBytes(32).toString('hex');
writeFileSync(join(runDir, '.waystone-dev-run'), token, { mode: 0o600, flag: 'wx' });
mkdirSync(join(runDir, 'output'), { mode: 0o700 });

const env = {};
for (const [name, value] of Object.entries(process.env)) {
  if (name.startsWith('E2E_WAYSTONE_')) continue;
  if (name.startsWith('PLAYWRIGHT_') && name !== 'PLAYWRIGHT_BROWSERS_PATH') continue;
  env[name] = value;
}
Object.assign(env, {
  E2E_WAYSTONE_DEV_ACCEPTANCE: '1',
  E2E_WAYSTONE_DEV_RUN_DIR: runDir,
  E2E_WAYSTONE_DEV_RUN_TOKEN: token,
  PLAYWRIGHT_NO_COPY_PROMPT: '1',
});

// The signal goes to the whole process group the detached child leads (npx, Playwright and its workers), not to npx
// alone. Before the child exists, after the group ended or when it never started, there is no group: nothing to do.
let child;
const forward = (signal) => {
  try {
    process.kill(-child.pid, signal);
  } catch {
    // No such group (any more).
  }
};
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => forward(signal));

let code = 1;
try {
  code = await new Promise((resolve) => {
    child = spawn('npx', ['--no-install', 'playwright', 'test', '--project', 'waystone-dev'], {
      cwd: stackDir,
      env,
      stdio: 'inherit',
      detached: true,
    });
    child.on('error', (error) => {
      console.error(`Playwright did not start: ${error.message}`);
      resolve(1);
    });
    // Ended by a signal it did not handle (no exit code): a failure.
    child.on('exit', (exitCode) => resolve(exitCode ?? 1));
  });
} finally {
  rmSync(runDir, { recursive: true, force: true });
}
process.exit(code);
