#!/usr/bin/env node
// The visual baselines are made (scripts/visual/render.mjs) and compared (the visual runs of scripts/test-runs/runs.json)
// in the one Playwright image scripts/visual/image.json names. This check fails when it is another image, one without a
// digest, or one of a Playwright version other than the @playwright/test version of package-lock.json (the test runner
// and the browser build must match).
//
// Usage (lint job of the PR workflow): node scripts/checks/visual-image.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const IMAGE_FILE = 'scripts/visual/image.json';
const PINNED = /^mcr\.microsoft\.com\/playwright:v(\d+\.\d+\.\d+)-[a-z]+@sha256:[0-9a-f]{64}$/;

/** What is wrong with the image, or null. */
export function problemOf(image, lockVersion) {
  const pinned = PINNED.exec(image);
  if (!pinned) return `${IMAGE_FILE}: ${image} is no Playwright image pinned by digest`;
  if (pinned[1] === lockVersion) return null;
  return `${IMAGE_FILE}: the image is Playwright ${pinned[1]}, package-lock.json has ${lockVersion}`;
}

export function main({
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
  log = console.log,
  error = console.error,
} = {}) {
  const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  const lockVersion = read('package-lock.json').packages?.['node_modules/@playwright/test']?.version;
  const problem = problemOf(read(IMAGE_FILE).image, lockVersion);
  if (problem) {
    error(problem);
    return 1;
  }
  log(`The visual baselines use the pinned Playwright ${lockVersion} image.`);
  return 0;
}

export function runEntry(entryPath, run = main, processRef = process) {
  if (!entryPath || pathToFileURL(path.resolve(entryPath)).href !== import.meta.url) return null;
  const code = run();
  processRef.exitCode = code;
  return code;
}

runEntry(process.argv[1]);
