// How long a test file takes, compared with the others: its size in bytes, as Jest judges it without a timing of an
// earlier run. That is wrong for a file whose cases wait for real time, so SLOW names those with a weight of their own.
// Used by scripts/checks/jest-part.mjs to deal the files out to the parts of PR CI, and by slowest-first.js to start them.
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '../..');

// Measured with 4 cores (tr-e51d3005af83): 55 s each. The weight puts them before every other file.
const SLOW = {
  'src/__tests__/passkey-reload-password.test.ts': 1_000_000,
  'src/__tests__/passkey-reload-prf.test.ts': 1_000_000,
};

const weightOf = (file) => SLOW[path.relative(root, file)] ?? fs.statSync(file).size;

module.exports = { SLOW, weightOf };
