import { spawnSync } from 'child_process';
import { readdirSync } from 'fs';
import { join } from 'path';

// The script that renews the file of the last load times has its tests beside it (scripts/response-times/*.test.js,
// node:test): what it reads, what it keeps and the pages it finds in the router. The case on the form of the committed
// file is left out here: a change of that file alone runs no Jest test, so a broken file would fail the next change
// instead of its own. `node scripts/response-times/update.js --check` covers it, for every change, in
// e2e-stack/specs/route-coverage.spec.ts.
const SCRIPTS = join(__dirname, '..', '..', 'scripts', 'response-times');
const COMMITTED_FILE = '--test-skip-pattern=has the form the script writes';

describe('scripts/response-times', () => {
  it.each(readdirSync(SCRIPTS).filter((file) => file.endsWith('.test.js')))(
    'passes every case of %s',
    (file) => {
      const result = spawnSync(process.execPath, ['--test', COMMITTED_FILE, join(SCRIPTS, file)], { encoding: 'utf8' });

      expect({ status: result.status, output: result.status ? result.stdout + result.stderr : '' }).toEqual({
        status: 0,
        output: '',
      });
    },
    60_000,
  );
});
