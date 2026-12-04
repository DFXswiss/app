// Which spec runs where (see CONTRIBUTING.md, "Visual regression tests (Playwright)").
//
// The CI gate (Playwright project `chromium`) is every spec directly under e2e/ whose own source takes
// a screenshot, except the specs in live-backend-specs.json: those need a running DFX API and are
// listed there one by one with the reason. Everything else (the listed specs and the specs that take
// no screenshot) is project `local`, which runs only by hand. e2e/synpress/ has its own config.
import fs from 'fs';
import path from 'path';
import liveBackend from './live-backend-specs.json';

export interface LiveBackendSpec {
  file: string;
  reason: string;
}

export const LIVE_BACKEND_SPECS: LiveBackendSpec[] = liveBackend;

const E2E_DIR = path.resolve(__dirname, '..');
const SCREENSHOT_CALL = /\.(?:toHaveScreenshot|toMatchSnapshot)\(/;

// A gate spec takes `test` from e2e/visual/fixtures.ts, which answers pictures of other hosts.
const PLAIN_TEST_IMPORT = /import\s*\{[^}]*\btest\b[^}]*\}\s*from\s*'@playwright\/test'/;

/** File names of the specs in the CI gate, sorted. Throws for a gate spec without the gate fixtures. */
export function gateSpecs(dir: string = E2E_DIR, live: LiveBackendSpec[] = LIVE_BACKEND_SPECS): string[] {
  const excluded = new Set(live.map((spec) => spec.file));
  const specs = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.spec.ts') && !excluded.has(entry.name))
    .map((entry) => ({ name: entry.name, source: fs.readFileSync(path.join(dir, entry.name), 'utf8') }))
    .filter((spec) => SCREENSHOT_CALL.test(spec.source));
  const plain = specs.filter((spec) => PLAIN_TEST_IMPORT.test(spec.source)).map((spec) => spec.name);
  if (plain.length > 0) {
    throw new Error(`Gate specs must import test from './visual/fixtures', not '@playwright/test': ${plain.join(', ')}`);
  }
  return specs.map((spec) => spec.name).sort();
}
