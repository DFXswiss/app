'use strict';

/**
 * Screenshot discovery and grouping of the handbook, shared by build.js and
 * metadata-check.js so that the check sees exactly the groups the build renders.
 */

const fs = require('fs');
const path = require('path');

const SORT_LOCALE = 'en';

/** The two screenshot sources of build.js: A (baselines, flat) and B (top level only). */
const SCREENSHOT_DIRS = ['e2e/screenshots/baseline', 'e2e/screenshots'];

function sortStrings(a, b) {
  return a.localeCompare(b, SORT_LOCALE);
}

function listPngFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.png'))
    .map((d) => d.name)
    .sort(sortStrings);
}

/** File names of every screenshot the build picks up, source A first, then B. */
function screenshotNames(repoRoot) {
  return SCREENSHOT_DIRS.flatMap((dir) => listPngFiles(path.join(repoRoot, dir)));
}

/**
 * Round-1 candidate group key from filename:
 * - Playwright snapshots: part before ".spec.ts-"
 * - Manual screenshots: shared prefix before a numeric step, else first segment
 */
function candidateKeyFromFilename(filename) {
  const base = filename.replace(/\.png$/i, '');
  const specMatch = base.match(/^(.+?)\.spec\.ts-/);
  if (specMatch) return specMatch[1];
  const stepMatch = base.match(/^(.+?)-\d+(?:-|$)/);
  if (stepMatch) return stepMatch[1];
  const dash = base.indexOf('-');
  if (dash > 0) return base.slice(0, dash);
  return base;
}

/**
 * Comparison base for round-2 longest-prefix matching.
 * Playwright: full raw name before ".spec.ts-"; manual: full basename.
 */
function comparisonBaseFromFilename(filename) {
  const base = filename.replace(/\.png$/i, '');
  const specMatch = base.match(/^(.+?)\.spec\.ts-/);
  if (specMatch) return specMatch[1];
  return base;
}

/**
 * Two-pass deterministic group assignment.
 * Round 1: collect candidate keys (spec / numbered step / first dash).
 * Round 2: assign each file the longest candidate that equals its base or
 * is a `<key>-` prefix; equal length → alphabetical (smaller string wins).
 */
function resolveGroupKeys(filenames) {
  const candidates = new Set();
  for (const name of filenames) {
    candidates.add(candidateKeyFromFilename(name));
  }
  // Longer first; equal length → locale-stable ascending so first match wins.
  const sortedCandidates = Array.from(candidates).sort((a, b) => {
    if (b.length !== a.length) return b.length - a.length;
    return sortStrings(a, b);
  });

  // A file's own round-1 candidate always matches its comparison base (it is the
  // base itself or a `<key>-` prefix of it), so every file finds a group here.
  const groupsByName = new Map();
  for (const name of filenames) {
    const base = comparisonBaseFromFilename(name);
    groupsByName.set(
      name,
      sortedCandidates.find((key) => base === key || base.startsWith(key + '-')),
    );
  }
  return groupsByName;
}

/**
 * Project / platform badges from Playwright naming conventions: the macOS baselines from before the
 * visual gate (`-chromium-darwin`, MetaMask `-chromium-metamask-darwin`) and the CI baselines of the
 * gate (`-chromium-linux`, .github/workflows/visual.yml).
 */
function parseBadges(filename) {
  if (/-chromium-metamask-darwin\.png$/i.test(filename)) {
    return { project: 'chromium-metamask', platform: 'darwin' };
  }
  if (/-chromium-darwin\.png$/i.test(filename)) {
    return { project: 'chromium', platform: 'darwin' };
  }
  if (/-chromium-linux\.png$/i.test(filename)) {
    return { project: 'chromium', platform: 'linux' };
  }
  return { project: null, platform: null };
}

module.exports = {
  SCREENSHOT_DIRS,
  sortStrings,
  listPngFiles,
  parseBadges,
  screenshotNames,
  candidateKeyFromFilename,
  comparisonBaseFromFilename,
  resolveGroupKeys,
};
