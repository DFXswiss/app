import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, sep } from 'node:path';
import { expect, test as teardown } from '@playwright/test';

/**
 * The teardown of the opt-in Waystone acceptance on DEV (waystone-dev-acceptance.spec.ts, playwright.config.ts): it
 * removes the project's output directory, where Playwright may have written the page snapshot of a failure
 * (error-context.md) of an authenticated page, so nothing of the live run stays on the machine. It removes only a
 * directory of its own name below the system's temporary directory.
 */
teardown('removes the output of the Waystone acceptance on DEV', () => {
  const dir = process.env.E2E_WAYSTONE_DEV_OUTPUT_DIR;
  expect(dir, 'the output directory of the Waystone acceptance').toBeTruthy();
  const target = resolve(String(dir));
  expect(target.startsWith(`${resolve(tmpdir())}${sep}waystone-dev-`), 'a directory of the acceptance below tmp').toBe(
    true,
  );
  rmSync(target, { recursive: true, force: true });
});
