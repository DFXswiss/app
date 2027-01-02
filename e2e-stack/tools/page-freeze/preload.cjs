// Loaded first in the runner and every worker (NODE_OPTIONS): ends the process unless the run is the local stand-in
// (stand-in-only.cjs), and, with HANG_DIR, sets the watch of hang.cjs on every page of the process. Playwright's own
// protocol log, which holds headers and bodies, is switched off here whatever the caller's environment says.
const path = require('node:path');
const { standInRun } = require('./stand-in-only.cjs');

standInRun();
delete process.env.DEBUG;
delete process.env.DEBUG_FILE;
if (process.env.HANG_DIR) {
  try {
    const core = path.dirname(require.resolve('playwright-core/package.json', { paths: [process.cwd()] }));
    require('./hang.cjs').install(core);
  } catch {
    process.stderr.write('hang watch not installed\n');
  }
}
