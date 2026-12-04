#!/usr/bin/env node
'use strict';

/**
 * Handbook metadata contract. The build accepts a missing metadata.json entry
 * silently and only warns about an orphaned one; this check makes both a
 * failure, because a screen that was added or changed without its handbook
 * registration was the recurring follow-up of #1720, #1721, #1722, #1724 and
 * #1731.
 *
 * - Every screenshot group the build renders has an entry in metadata.json
 *   with a non-empty title and description.
 * - Every handbook spec (a Playwright spec under e2e/ whose own source calls
 *   toHaveScreenshot or toMatchSnapshot) has an entry named after the spec.
 * - Every entry (except the reserved "docs" key) names a screenshot group, so
 *   a spec registered in metadata.json has committed baselines.
 *
 * KNOWN_ORPHANS lists the entries whose spec had no committed baseline when
 * this check was introduced. An entry that gets its baselines, or leaves
 * metadata.json, must leave the list. A test pins the list, so adding a name
 * shows up in the diff and needs the reviewer's written grant.
 *
 * Usage (lint job of the PR workflow): node scripts/handbook/metadata-check.js
 */

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { resolveGroupKeys, screenshotNames, sortStrings } = require('./groups');

const METADATA_FILE = 'scripts/handbook/metadata.json';
const SPEC_DIRS = ['e2e', 'e2e/synpress'];
const SCREENSHOT_CALL = /\.(?:toHaveScreenshot|toMatchSnapshot)\(/;
const RESERVED_KEYS = new Set(['docs']);

const KNOWN_ORPHANS = [
  'compliance-bank-tx-return',
  'compliance-pending-merges',
  'home-wallet-tile',
  'login-wallets',
  // declared deviation of #1758: its baselines need macOS, which was not available
  'special-code-confirmation',
  'support-kyc-file-transfer',
  'test-simulation',
];

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

/** Base names (without .spec.ts) of the specs that take screenshots. */
function screenshotSpecs(repoRoot) {
  const specs = new Set();
  for (const dir of SPEC_DIRS) {
    const absolute = path.join(repoRoot, dir);
    if (!fs.existsSync(absolute)) continue;
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.spec.ts')) continue;
      if (SCREENSHOT_CALL.test(fs.readFileSync(path.join(absolute, entry.name), 'utf8'))) {
        specs.add(entry.name.slice(0, -'.spec.ts'.length));
      }
    }
  }
  return specs;
}

/**
 * Compares the metadata with the screenshot groups and specs. Returns one line
 * per problem; an empty list means the handbook registration is complete.
 */
function checkMetadata({ metadata, groups, specs, knownOrphans = KNOWN_ORPHANS }) {
  const problems = [];
  const known = new Set(knownOrphans);
  const keys = Object.keys(metadata).filter((key) => !RESERVED_KEYS.has(key));

  for (const group of [...groups].sort(sortStrings)) {
    if (!Object.prototype.hasOwnProperty.call(metadata, group)) {
      problems.push(`screenshot group "${group}" has no entry in ${METADATA_FILE}`);
    }
  }
  for (const spec of [...specs].sort(sortStrings)) {
    if (!groups.has(spec) && !Object.prototype.hasOwnProperty.call(metadata, spec)) {
      problems.push(`spec "${spec}.spec.ts" takes screenshots but has no entry in ${METADATA_FILE}`);
    }
  }
  for (const key of keys.sort(sortStrings)) {
    const entry = metadata[key];
    if (
      entry === null ||
      typeof entry !== 'object' ||
      !isNonEmptyString(entry.title) ||
      !isNonEmptyString(entry.description)
    ) {
      problems.push(`entry "${key}" needs a non-empty "title" and "description"`);
    }
    if (!groups.has(key) && !known.has(key)) {
      problems.push(`entry "${key}" has no screenshots: commit the baselines of its spec, or remove the entry`);
    }
  }
  for (const key of [...known].sort(sortStrings)) {
    if (groups.has(key) || !keys.includes(key)) {
      problems.push(
        `"${key}" is no longer an orphan: remove it from KNOWN_ORPHANS in scripts/handbook/metadata-check.js`,
      );
    }
  }
  return problems;
}

function main({ root = path.resolve(__dirname, '../..'), log = console.log, error = console.error } = {}) {
  const metadata = JSON.parse(fs.readFileSync(path.join(root, METADATA_FILE), 'utf8'));
  const groups = new Set(resolveGroupKeys(screenshotNames(root)).values());
  const problems = checkMetadata({ metadata, groups, specs: screenshotSpecs(root) });
  if (problems.length > 0) {
    error(`Handbook metadata is incomplete (${problems.length}):`);
    for (const problem of problems) error(`  - ${problem}`);
    error('See "Handbook" in CONTRIBUTING.md.');
    return 1;
  }
  log(`Handbook metadata covers all ${groups.size} screenshot groups.`);
  return 0;
}

/** Runs main() only when this file is the entry point, and sets the exit code. */
function runEntry(entryPath, run = main, processRef = process) {
  if (!entryPath || pathToFileURL(path.resolve(entryPath)).href !== pathToFileURL(__filename).href) return null;
  const code = run();
  processRef.exitCode = code;
  return code;
}

runEntry(process.argv[1]);

module.exports = { KNOWN_ORPHANS, checkMetadata, main, runEntry, screenshotSpecs };
