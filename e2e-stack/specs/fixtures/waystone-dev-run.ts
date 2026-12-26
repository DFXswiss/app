import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

/**
 * The guard of the opt-in Waystone acceptance on the live DEV service (waystone-dev.acceptance.ts). Its only entry,
 * scripts/waystone-dev-acceptance.mjs, makes a fresh directory for each run with mkdtemp directly below the system's
 * temporary directory (`waystone-dev-XXXXXX`), writes a random token of the run into its marker file, makes the
 * subdirectory `output`, and passes the directory and the token to Playwright (E2E_WAYSTONE_DEV_RUN_DIR,
 * E2E_WAYSTONE_DEV_RUN_TOKEN). playwright.config.ts asks this guard for the output directory of the project
 * `waystone-dev`; it answers only for such a directory, so Playwright, which clears its output directory before a run,
 * never clears or writes a directory a caller named.
 */

/** The marker file of a run directory; it holds the run's token. */
export const WAYSTONE_DEV_MARKER = '.waystone-dev-run';

export const WAYSTONE_DEV_REFUSAL = 'The Waystone DEV acceptance runs only through scripts/waystone-dev-acceptance.mjs.';

/**
 * The output directory of the run named by `env`, or a refusal (thrown) unless all of these hold: a token of 64
 * hexadecimal characters; a directory directly below `tmp` (the system's temporary directory, its real path) named
 * `waystone-dev-` and six characters of mkdtemp; no link, its real path itself; its marker holding exactly the token;
 * and its subdirectory `output`, no link either.
 */
export function waystoneDevOutputDir(env: Record<string, string | undefined>, tmp: string = tmpdir()): string {
  const runDir = env.E2E_WAYSTONE_DEV_RUN_DIR ?? '';
  const token = env.E2E_WAYSTONE_DEV_RUN_TOKEN ?? '';
  const refuse = (): never => {
    throw new Error(WAYSTONE_DEV_REFUSAL);
  };
  if (!/^[0-9a-f]{64}$/.test(token)) refuse();
  if (dirname(runDir) !== realpathSync(tmp) || !/^waystone-dev-[A-Za-z0-9]{6}$/.test(basename(runDir))) refuse();
  const stat = lstatSync(runDir, { throwIfNoEntry: false });
  if (!stat?.isDirectory() || stat.isSymbolicLink() || realpathSync(runDir) !== runDir) refuse();
  const marker = join(runDir, WAYSTONE_DEV_MARKER);
  const markerStat = lstatSync(marker, { throwIfNoEntry: false });
  if (!markerStat?.isFile() || readFileSync(marker, 'utf8') !== token) refuse();
  const output = join(runDir, 'output');
  const outputStat = lstatSync(output, { throwIfNoEntry: false });
  if (!outputStat?.isDirectory() || outputStat.isSymbolicLink()) refuse();
  return output;
}
