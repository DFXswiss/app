#!/usr/bin/env node
// The only entry of the opt-in Waystone acceptance on the live DEV service (specs/waystone-dev-acceptance.spec.ts):
//
//   npm run e2e:waystone-dev        (from the repository root)
//
// It takes no arguments, so no CLI flag can change the target, the project or where Playwright writes. For each run it
// makes a fresh directory of its own below the system's temporary directory (mkdtemp, mode 0700) with a random run token
// in a marker file, starts Playwright once in a subprocess with an environment it sets itself (the opt-in, that directory,
// that token; every caller-supplied E2E_WAYSTONE_* and PLAYWRIGHT_* variable dropped except PLAYWRIGHT_BROWSERS_PATH),
// and removes that directory, and only it, when Playwright ended, failed or was interrupted. playwright.config.ts accepts
// the opt-in only for a directory that this script made for this run (its marker holds the token), and puts Playwright's
// output into a subdirectory of it, so Playwright clears nothing else.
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

// An interrupt reaches Playwright (same process group) and ends it; this process waits for that and cleans up.
const ignore = () => undefined;
process.on('SIGINT', ignore);
process.on('SIGTERM', ignore);

let code = 1;
try {
  code = await new Promise((resolve) => {
    const child = spawn('npx', ['--no-install', 'playwright', 'test', '--project', 'waystone-dev'], {
      cwd: stackDir,
      env,
      stdio: 'inherit',
    });
    child.on('error', (error) => {
      console.error(`Playwright did not start: ${error.message}`);
      resolve(1);
    });
    child.on('exit', (exitCode, signal) => resolve(exitCode ?? (signal ? 1 : 0)));
  });
} finally {
  rmSync(runDir, { recursive: true, force: true });
}
process.exit(code);
