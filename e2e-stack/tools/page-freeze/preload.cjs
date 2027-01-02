// Loaded first in the runner and every worker (NODE_OPTIONS): a protocol log of its own per process, because
// Playwright opens DEBUG_FILE anew (and empties it) in every process; and, with HANG_DIR, the watch of hang.cjs on
// every page of the process.
const path = require('node:path');

if (process.env.PROTOCOL_DIR) {
  process.env.DEBUG_FILE = `${process.env.PROTOCOL_DIR}/protocol-${Date.now()}-${process.pid}.log`;
}
if (process.env.HANG_DIR) {
  try {
    const core = path.dirname(require.resolve('playwright-core/package.json', { paths: [process.cwd()] }));
    require('./hang.cjs').install(core);
  } catch (error) {
    process.stderr.write(`hang watch not installed: ${error.message}\n`);
  }
}
