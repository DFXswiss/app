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
// A tolerance lets a changed word, icon or colour pass. The gate keeps Playwright's per-pixel colour
// threshold of 0.2 (playwright.config.ts) and allows no other: no pixel count or ratio anywhere in a
// gate spec, and no `threshold` in the options of a screenshot call, in an option object it passes by
// name, or in a spec-level `toHaveScreenshot` configuration.
const PIXEL_TOLERANCE = /\b(?:maxDiffPixels|maxDiffPixelRatio)\s*['"]?\s*:/;
const THRESHOLD = /\bthreshold\s*['"]?\s*:/;
const SPEC_CONFIG = /\b(?:toHaveScreenshot|toMatchSnapshot)\s*['"]?\s*:/;
const SCREENSHOT_CALLS = /\.(?:toHaveScreenshot|toMatchSnapshot)\(/g;

/** The text between the bracket at `start` and its matching closing bracket. */
function balanced(source, start, open, close) {
  let depth = 0;
  for (let index = start; index < source.length; index += 1) {
    if (source[index] === open) depth += 1;
    else if (source[index] === close && --depth === 0) return source.slice(start + 1, index);
  }
  return source.slice(start + 1);
}

/** The options a spec gives its screenshot calls: the call arguments and the objects they name. */
function screenshotOptions(source) {
  const parts = [];
  for (const call of source.matchAll(SCREENSHOT_CALLS)) {
    const args = balanced(source, call.index + call[0].length - 1, '(', ')');
    parts.push(args);
    for (const name of args.replace(/(['"`]).*?\1/g, '').match(/[A-Za-z_$][\w$]*/g) ?? []) {
      const definition = new RegExp(
        `\\b(?:const|let|var)\\s+${name.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}\\s*=\\s*\\{`,
      ).exec(source);
      if (definition) parts.push(balanced(source, definition.index + definition[0].length - 1, '{', '}'));
    }
  }
  return parts.join('\n');
}

/** True when a spec changes how strictly its screenshots are compared. */
function setsTolerance(source) {
  return PIXEL_TOLERANCE.test(source) || SPEC_CONFIG.test(source) || THRESHOLD.test(screenshotOptions(source));
}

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
  const tolerant = specs.filter((spec) => setsTolerance(spec.source)).map((spec) => spec.name);
  if (tolerant.length > 0) {
    throw new Error(
      `Gate specs set no screenshot tolerance (only the per-pixel threshold 0.2 of playwright.config.ts applies): ${tolerant.join(', ')}`,
    );
  }
  return specs.map((spec) => spec.name).sort();
}

module.exports = { E2E_DIR, LIVE_BACKEND_FILE, gateSpecs, liveBackendSpecs, screenshotOptions, setsTolerance };
