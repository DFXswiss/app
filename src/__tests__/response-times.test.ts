import { spawnSync } from 'child_process';
import { readdirSync } from 'fs';
import { join } from 'path';

// The script that renews docs/response-times.csv has its tests beside it (scripts/response-times/*.test.js, node:test):
// what it reads, what it keeps, the pages it finds in the router and the form of the committed file.
const SCRIPTS = join(__dirname, '..', '..', 'scripts', 'response-times');

describe('scripts/response-times', () => {
  it.each(readdirSync(SCRIPTS).filter((file) => file.endsWith('.test.js')))(
    'passes every case of %s',
    (file) => {
      const result = spawnSync(process.execPath, ['--test', join(SCRIPTS, file)], { encoding: 'utf8' });

      expect({ status: result.status, output: result.status ? result.stdout + result.stderr : '' }).toEqual({
        status: 0,
        output: '',
      });
    },
    60_000,
  );
});
