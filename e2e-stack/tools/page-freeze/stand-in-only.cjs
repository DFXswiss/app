// The tools of this folder run against the local stand-in only. standInRun gives the addresses of the run, or throws:
// the run must be the test-only configuration `stand-in` (make-config.mjs), and its app, its API and every host its
// requests may go to must be a loopback address written as a number (a name such as localhost can lead elsewhere).
// The text of the error names the condition, never a value.
const fs = require('node:fs');

const NAME = 'stand-in';
const LOOPBACK = ['127.0.0.1', '[::1]'];

/** The origin of an http address of this machine; undefined for every other value. */
function loopbackOrigin(raw) {
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' && LOOPBACK.includes(url.hostname) ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

function standInRun(env = process.env) {
  const refuse = (why) => {
    throw new Error(`tools/page-freeze runs against the local stand-in only: ${why}`);
  };
  if (env.E2E_RUN_ENVIRONMENT !== NAME) refuse('E2E_RUN_ENVIRONMENT is not stand-in');
  let config;
  try {
    config = JSON.parse(fs.readFileSync(env.E2E_ENVIRONMENT_TEST_CONFIG, 'utf8'));
  } catch {
    refuse('the configuration E2E_ENVIRONMENT_TEST_CONFIG names cannot be read');
  }
  if (config === null || typeof config !== 'object' || config.name !== NAME) refuse('the configuration is another one');
  const app = loopbackOrigin(config.appUrl);
  const api = loopbackOrigin(config.apiUrl);
  if (!app || !api) refuse('appUrl or apiUrl is no loopback address');
  const allowed = config.allowedRequests;
  if (!Array.isArray(allowed) || !allowed.every((entry) => entry && loopbackOrigin(`http://${entry.host}/`))) {
    refuse('allowedRequests names a host that is no loopback address');
  }
  return { app, api };
}

module.exports = { standInRun };
