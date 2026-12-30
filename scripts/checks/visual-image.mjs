#!/usr/bin/env node
// The visual baselines are made (visual-update.yml) and compared (the visual runs of scripts/test-runs/runs.json, which take
// the image from that workflow) in one pinned Playwright image. This check fails when it names different images, an image without a digest, or a Playwright version other than the
// @playwright/test version of package-lock.json (the test runner and the browser build must match).
//
// Usage (lint job of the PR workflow): node scripts/checks/visual-image.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const WORKFLOWS = ['.github/workflows/visual-update.yml'];
const IMAGE = /image:\s*mcr\.microsoft\.com\/playwright:(\S+)/g;
const PINNED = /^v(\d+\.\d+\.\d+)-[a-z]+@sha256:[0-9a-f]{64}$/;

/** Returns one line per problem; an empty list means every workflow uses the same pinned image. */
export function checkImages({ lockVersion, workflows }) {
  const problems = [];
  const images = new Set();
  for (const [file, text] of Object.entries(workflows)) {
    const found = [...text.matchAll(IMAGE)].map((match) => match[1]);
    if (found.length === 0) problems.push(`${file} names no Playwright image`);
    for (const image of found) {
      images.add(image);
      const pinned = PINNED.exec(image);
      if (!pinned) problems.push(`${file}: ${image} is not pinned by digest`);
      else if (pinned[1] !== lockVersion) {
        problems.push(`${file}: the image is Playwright ${pinned[1]}, package-lock.json has ${lockVersion}`);
      }
    }
  }
  if (images.size > 1) problems.push(`the workflows name different images: ${[...images].sort().join(', ')}`);
  return problems;
}

export function main({
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
  log = console.log,
  error = console.error,
} = {}) {
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  const lockVersion = lock.packages?.['node_modules/@playwright/test']?.version;
  const workflows = Object.fromEntries(WORKFLOWS.map((file) => [file, fs.readFileSync(path.join(root, file), 'utf8')]));
  const problems = checkImages({ lockVersion, workflows });
  if (problems.length > 0) {
    for (const problem of problems) error(problem);
    return 1;
  }
  log(`Visual workflows use the pinned Playwright ${lockVersion} image.`);
  return 0;
}

export function runEntry(entryPath, run = main, processRef = process) {
  if (!entryPath || pathToFileURL(path.resolve(entryPath)).href !== import.meta.url) return null;
  const code = run();
  processRef.exitCode = code;
  return code;
}

runEntry(process.argv[1]);
