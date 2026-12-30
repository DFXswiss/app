#!/usr/bin/env node
// The spec files of a partial run of .github/workflows/visual-update.yml (input `specs`). The `resolve` job runs it from
// the run's own commit (github.workflow_sha), with plain Node and a sparse checkout of scripts/visual, the spec files
// directly under e2e/ and e2e/visual/live-backend-specs.json; nothing of it is executed but this file and gate.cjs.
//
//   node scripts/visual/update-specs.mjs --root <checkout> <names>
//
// <names> is one argument: spec files of e2e/, separated by spaces or commas. Each name must be a bare file name of
// lower-case letters, digits and '-', ending in `.spec.ts` (SPEC: no path, no '..', no other dot, so specOf of
// commit-baselines.mjs assigns every baseline to exactly one spec), a regular file directly in e2e/ of that checkout
// (no symlink, no directory), and a spec of the visual gate (scripts/visual/gate.cjs: it takes a screenshot and is not
// in e2e/visual/live-backend-specs.json), so it renders at least one baseline. A name given twice counts once; at most
// MAX_SPECS names, the full run (specs empty) is the way for more.
//
// On success it prints the lines the workflow appends to $GITHUB_OUTPUT and ends with 0:
//
//   specs=<the names, sorted, separated by single spaces>
//   shards=<the number of render parts>
//   parts=<the parts as a JSON array of { part, specs }, at most PER_PART names each>
//
// Otherwise it prints nothing to stdout, names every refused name as an `::error::` line on stderr and ends with 1; a
// call without exactly `--root <directory> <names>` ends with 2. A refused name is shown as a JSON string, so no text of
// the input reaches the log unquoted.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import gate from './gate.cjs';

export const SPEC = /^[a-z0-9][a-z0-9-]{0,99}\.spec\.ts$/;
// A render shard of the full run holds about four of the 75 gate specs within its 7 minutes, most of them for the install
// and the dev server; three named specs per part keep a margin for the long ones.
export const PER_PART = 3;
// Five parts; with more names the full run (18 shards) costs about the same and renders everything.
export const MAX_SPECS = 15;

const isFile = (file) => fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() === true;

/** The gate specs of a checkout (scripts/visual/gate.cjs on its e2e/). */
export function gateOf(root) {
  const e2e = path.join(root, 'e2e');
  return gate.gateSpecs(e2e, gate.liveBackendSpecs(path.join(e2e, 'visual/live-backend-specs.json')));
}

/** The checked names of a text (sorted, each once), or the reasons it is refused. */
export function parseSpecs(text, root, gateSpecs = gateOf) {
  const names = [
    ...new Set(
      String(text)
        .split(/[\s,]+/)
        .filter(Boolean),
    ),
  ].sort();
  if (names.length === 0) {
    return { errors: ['no spec file named: give spec files of e2e/, or leave specs empty for the full run'] };
  }
  if (names.length > MAX_SPECS) {
    return { errors: [`${names.length} spec files named, at most ${MAX_SPECS}: leave specs empty for the full run`] };
  }
  const errors = [];
  let gated;
  for (const name of names) {
    const shown = JSON.stringify(name);
    if (!SPEC.test(name)) {
      errors.push(`${shown} is no spec file name (a bare name of a-z, 0-9 and '-', ending in .spec.ts)`);
    } else if (!isFile(path.join(root, 'e2e', name))) {
      errors.push(`${shown} is no file in e2e/ of this commit`);
    } else {
      gated ??= new Set(gateSpecs(root));
      if (!gated.has(name)) {
        errors.push(
          `${shown} is no spec of the visual gate (it takes no screenshot, or e2e/visual/live-backend-specs.json lists it)`,
        );
      }
    }
  }
  return errors.length ? { errors } : { names };
}

/** The render parts of the names, PER_PART names each, numbered from 1. */
export function partsOf(names, perPart = PER_PART) {
  const parts = [];
  for (let index = 0; index < names.length; index += perPart) {
    parts.push({ part: parts.length + 1, specs: names.slice(index, index + perPart).join(' ') });
  }
  return parts;
}

export function main(args, { log = console.log, error = console.error, gateSpecs = gateOf } = {}) {
  const [option, root, text] = args;
  if (args.length !== 3 || option !== '--root' || !fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    error('usage: update-specs.mjs --root <checkout> <names>');
    return 2;
  }
  let result;
  try {
    result = parseSpecs(text, root, gateSpecs);
  } catch (failure) {
    // gate.cjs refuses a gate spec without the gate fixtures or with a tolerance; the render would fail on it as well.
    result = { errors: [failure.message] };
  }
  if (result.errors) {
    for (const reason of result.errors) error(`::error::update-specs: ${String(reason).replace(/\r?\n/g, '%0A')}`);
    return 1;
  }
  const parts = partsOf(result.names);
  log(`specs=${result.names.join(' ')}`);
  log(`shards=${parts.length}`);
  log(`parts=${JSON.stringify(parts)}`);
  return 0;
}

export function runEntry(entryPath, run = main, argv = process.argv.slice(2), processRef = process) {
  if (!entryPath || pathToFileURL(path.resolve(entryPath)).href !== import.meta.url) return null;
  processRef.exitCode = run(argv);
  return processRef.exitCode;
}

runEntry(process.argv[1]);
