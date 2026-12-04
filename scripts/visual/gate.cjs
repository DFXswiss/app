'use strict';

// Which spec runs where (see CONTRIBUTING.md, "Visual regression tests (Playwright)").
//
// The CI gate (Playwright project `chromium`) is every spec directly under e2e/ whose own source takes a
// screenshot, except the specs in e2e/visual/live-backend-specs.json: those need a running DFX API and
// are listed there one by one with the reason. Everything else is project `local`, which runs only by
// hand. e2e/synpress/ has its own config. A gate spec takes `test` from e2e/visual/fixtures.ts, which
// answers pictures of other hosts; gateSpecs() refuses one that takes it from '@playwright/test'.

const fs = require('fs');
const path = require('path');

const E2E_DIR = path.resolve(__dirname, '../../e2e');
const LIVE_BACKEND_FILE = path.join(E2E_DIR, 'visual/live-backend-specs.json');
const SCREENSHOT_CALL = /\.(?:toHaveScreenshot|toMatchSnapshot)\(/;
const PLAIN_TEST_IMPORT = /import\s*\{[^}]*\btest\b[^}]*\}\s*from\s*'@playwright\/test'/;
// A tolerance lets a changed word, icon or colour pass; the pinned image renders pixel-identically.
const TOLERANCE = /\b(?:maxDiffPixels|maxDiffPixelRatio)\s*:/;

/** The specs that need a live backend, each `{ file, reason }`. */
function liveBackendSpecs(file = LIVE_BACKEND_FILE) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** File names of the specs in the CI gate, sorted. Throws for a gate spec without the gate fixtures. */
function gateSpecs(dir = E2E_DIR, live = liveBackendSpecs()) {
  const excluded = new Set(live.map((spec) => spec.file));
  const specs = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.spec.ts') && !excluded.has(entry.name))
    .map((entry) => ({ name: entry.name, source: fs.readFileSync(path.join(dir, entry.name), 'utf8') }))
    .filter((spec) => SCREENSHOT_CALL.test(spec.source));
  const plain = specs.filter((spec) => PLAIN_TEST_IMPORT.test(spec.source)).map((spec) => spec.name);
  if (plain.length > 0) {
    throw new Error(
      `Gate specs must import test from './visual/fixtures', not '@playwright/test': ${plain.join(', ')}`,
    );
  }
  const tolerant = specs.filter((spec) => TOLERANCE.test(spec.source)).map((spec) => spec.name);
  if (tolerant.length > 0) {
    throw new Error(
      `Gate specs set no screenshot tolerance (the gate fails on any difference): ${tolerant.join(', ')}`,
    );
  }
  return specs.map((spec) => spec.name).sort();
}

module.exports = { E2E_DIR, LIVE_BACKEND_FILE, gateSpecs, liveBackendSpecs };
