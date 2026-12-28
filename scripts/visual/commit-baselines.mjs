#!/usr/bin/env node
// Commit job of .github/workflows/visual-update.yml. Reads the screenshots the render shards uploaded
// (artifacts/visual-baselines-<n>/{sha,branch,written}.txt and files/), compares them with the baselines of
// the rendered commit (checked out read-only under branch/), and commits through the GraphQL API
// (createCommitOnBranch), so GitHub signs every commit. It moves the branch only from the rendered commit.
// A run with a single shard (a partial run of at most three specs) uploads one artifact, which
// actions/download-artifact unpacks without a directory of its own: its files then lie directly in artifacts/.
//
// - Every rendered `*-chromium-linux.png` that is new or differs is added.
// - A committed `*-chromium-linux.png` that no shard rendered is removed (its test is gone).
// - The `*-chromium-darwin.png` baselines of every rendered spec are removed (macOS baselines from before
//   the gate).
// A partial run (env PARTIAL 'true' from the event, SPECS the checked spec files from the `resolve` job, never from the
// uploads) renders only the named specs: every uploaded file must belong to one of them (specOf), each of them must have
// rendered at least one file, and the removals above apply only to baselines of the named specs; a baseline of any other
// spec is never touched.
// It runs no code of the branch and needs nothing but Node.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SPEC } from './update-specs.mjs';

export const SHARDS = 4;
export const BASELINE_DIR = 'e2e/screenshots/baseline';
export const LINUX = /^[A-Za-z0-9._-]+-chromium-linux\.png$/;
export const DARWIN = /^[A-Za-z0-9._-]+-chromium-darwin\.png$/;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// The tallest full-page capture of the gate (dashboard-financial-kundengelder, line view) is about 15 MB.
export const MAX_FILE = 32 * 1024 * 1024;
// Base64 bytes per commit; a single larger file goes into a commit of its own.
export const MAX_BATCH = 10 * 1024 * 1024;

export const PROTECTED_BRANCHES = ['main', 'develop', 'staging'];
const SHA = /^[0-9a-f]{40}$/;

/**
 * The commit and branch to write to come from the run itself (the workflow's `resolve` job), never from
 * the shards' uploads: code of the branch runs in the shards and could change those files. The uploads
 * must name the same commit and branch.
 */
export function checkTarget({ expectedSha, expectedBranch, sha, branch }) {
  if (!SHA.test(expectedSha ?? '')) throw new Error(`invalid expected commit: ${String(expectedSha)}`);
  if (!expectedBranch || PROTECTED_BRANCHES.includes(expectedBranch)) {
    throw new Error(`baselines of ${String(expectedBranch)} change only through a pull request`);
  }
  if (sha !== expectedSha || branch !== expectedBranch) {
    throw new Error(`the shards rendered ${branch}@${sha}, not ${expectedBranch}@${expectedSha}`);
  }
}

/**
 * `buy.spec.ts-buy-01-chromium-linux.png` → `buy.spec.ts`: the name up to its first `.spec.ts-`. A spec name of SPEC has
 * no other dot, so `x-buy.spec.ts-…` belongs to `x-buy.spec.ts`, never to `buy.spec.ts`.
 */
export function specOf(name) {
  return /^(.+?\.spec\.ts)-/.exec(name)?.[1];
}

/**
 * The named specs of a partial run, or null for the full run. `partial` comes from the event (the input `specs` is not
 * empty), `specs` from the `resolve` job (the checked names, separated by single spaces): both must agree, so a lost
 * output never turns a partial run into a full one, which would remove the baselines of every spec it did not render.
 */
export function namedSpecs({ partial, specs }) {
  const names = String(specs ?? '')
    .split(' ')
    .filter(Boolean);
  if (partial !== names.length > 0) {
    throw new Error(partial ? 'a partial run without its checked spec files' : 'spec files named in a full run');
  }
  if (!partial) return null;
  const refused = names.find((name) => !SPEC.test(name));
  if (refused !== undefined) throw new Error(`refused spec file name: ${JSON.stringify(refused)}`);
  return new Set(names);
}

/**
 * A partial run uploads only files of the named specs, and something for each of them. A file of another spec, or of
 * none, is refused: branch code renders, and it must not reach a baseline of a spec that was not named. A named spec
 * without a rendered file is refused as well: the input check only lets gate specs through, which take a screenshot, so
 * nothing rendered means its tests were skipped or did not run, and committing that would remove all its baselines.
 */
export function checkPartial(rendered, named) {
  for (const name of rendered.keys()) {
    const spec = specOf(name);
    if (!named.has(spec)) throw new Error(`rendered ${name}, which belongs to no named spec (${spec ?? 'no spec'})`);
  }
  const renderedSpecs = new Set([...rendered.keys()].map(specOf));
  const silent = [...named].filter((spec) => !renderedSpecs.has(spec));
  if (silent.length > 0) {
    throw new Error(
      `nothing rendered for ${silent.join(', ')}; a spec that no longer takes screenshots loses its baselines in the full run`,
    );
  }
}

/**
 * The directories of the shards' uploads below `artifactsDir`. actions/download-artifact unpacks a single matching
 * artifact directly into its path, so when one shard is expected and there is no directory of a shard, the artifacts
 * directory itself (`.`) is that shard, provided it holds the text files of one.
 */
function shardDirs(artifactsDir, shards) {
  const names = fs.readdirSync(artifactsDir);
  const dirs = names.filter((name) => name.startsWith('visual-baselines-')).sort();
  const flat = ['sha.txt', 'branch.txt', 'written.txt'].every((name) => names.includes(name));
  return shards === 1 && dirs.length === 0 && flat ? ['.'] : dirs;
}

/** Reads and checks the shards' uploads. Returns the rendered commit, branch and files. */
export function readShards(artifactsDir, shards = SHARDS, maxFile = MAX_FILE) {
  const dirs = shardDirs(artifactsDir, shards);
  if (dirs.length !== shards) throw new Error(`expected ${shards} shards, got ${dirs.length}`);
  const read = (dir, file) => fs.readFileSync(path.join(artifactsDir, dir, file), 'utf8').trim();
  const sha = read(dirs[0], 'sha.txt');
  const branch = read(dirs[0], 'branch.txt');
  const rendered = new Map();
  for (const dir of dirs) {
    if (read(dir, 'sha.txt') !== sha || read(dir, 'branch.txt') !== branch) {
      throw new Error('the shards rendered different commits; start the update again');
    }
    for (const name of read(dir, 'written.txt').split('\n').filter(Boolean)) {
      if (!LINUX.test(name)) throw new Error(`refused file name: ${name}`);
      if (rendered.has(name)) throw new Error(`rendered twice: ${name}`);
      const bytes = fs.readFileSync(path.join(artifactsDir, dir, 'files', name));
      if (bytes.length > maxFile) throw new Error(`too large (${bytes.length} bytes, at most ${maxFile}): ${name}`);
      if (!bytes.subarray(0, 8).equals(PNG)) throw new Error(`not a PNG: ${name}`);
      rendered.set(name, bytes);
    }
  }
  if (rendered.size === 0) throw new Error('the shards rendered no screenshot');
  return { sha, branch, rendered };
}

/**
 * The file changes from the committed baselines (name → bytes) to the rendered ones. With `named` (a partial run) only
 * baselines of the named specs are removed.
 */
export function planChanges(rendered, committed, named = null) {
  const additions = [...rendered]
    .filter(([name, bytes]) => !committed.get(name)?.equals(bytes))
    .map(([name, bytes]) => ({ path: `${BASELINE_DIR}/${name}`, contents: bytes.toString('base64') }));
  const renderedSpecs = new Set([...rendered.keys()].map(specOf));
  const inScope = (name) => named === null || named.has(specOf(name));
  const deletions = [...committed.keys()]
    .filter(
      (name) =>
        inScope(name) &&
        ((LINUX.test(name) && !rendered.has(name)) || (DARWIN.test(name) && renderedSpecs.has(specOf(name)))),
    )
    .sort()
    .map((name) => ({ path: `${BASELINE_DIR}/${name}` }));
  return { additions, deletions };
}

/** Splits the changes into commits below `maxBatch` bytes of base64; the deletions go into the first. */
export function batches({ additions, deletions }, maxBatch = MAX_BATCH) {
  const result = [];
  let current = { additions: [], deletions, size: 0 };
  for (const addition of additions) {
    if (current.size + addition.contents.length > maxBatch && current.additions.length > 0) {
      result.push(current);
      current = { additions: [], deletions: [], size: 0 };
    }
    current.additions.push(addition);
    current.size += addition.contents.length;
  }
  result.push(current);
  return result;
}

const MUTATION = `mutation ($input: CreateCommitOnBranchInput!) {
  createCommitOnBranch(input: $input) { commit { oid url } }
}`;

/** Commits the batches one after another, each from the commit before it. Returns the commit URLs. */
export async function commitBatches({ parts, sha, branch, repository, runUrl, token, specs, fetchImpl = fetch }) {
  const urls = [];
  let head = sha;
  for (const [index, part] of parts.entries()) {
    const input = {
      branch: { repositoryNameWithOwner: repository, branchName: branch },
      expectedHeadOid: head,
      message: {
        headline: `Update visual baselines in CI (${index + 1}/${parts.length})`,
        body: `Rendered by ${runUrl} from ${sha}${specs ? `, only ${specs}` : ''}.`,
      },
      fileChanges: { additions: part.additions, deletions: part.deletions },
    };
    const response = await fetchImpl('https://api.github.com/graphql', {
      method: 'POST',
      headers: { authorization: `bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query: MUTATION, variables: { input } }),
    });
    const result = await response.json();
    if (!response.ok || result.errors) throw new Error(JSON.stringify(result.errors ?? result));
    head = result.data.createCommitOnBranch.commit.oid;
    urls.push(result.data.createCommitOnBranch.commit.url);
  }
  return urls;
}

/** Reads the committed baselines of the rendered commit (linux and darwin) as name → bytes. */
export function readCommitted(checkoutDir) {
  const dir = path.join(checkoutDir, BASELINE_DIR);
  const committed = new Map();
  if (!fs.existsSync(dir)) return committed;
  for (const name of fs.readdirSync(dir)) {
    if (LINUX.test(name) || DARWIN.test(name)) committed.set(name, fs.readFileSync(path.join(dir, name)));
  }
  return committed;
}

export async function main({
  env = process.env,
  artifactsDir = 'artifacts',
  checkoutDir = 'branch',
  fetchImpl = fetch,
  log = console.log,
} = {}) {
  const named = namedSpecs({ partial: env.PARTIAL === 'true', specs: env.SPECS });
  // The workflow names its number of render shards (SHARDS); every one of them must have uploaded.
  const { sha, branch, rendered } = readShards(artifactsDir, env.SHARDS ? Number(env.SHARDS) : SHARDS);
  checkTarget({ expectedSha: env.EXPECTED_SHA, expectedBranch: env.EXPECTED_BRANCH, sha, branch });
  if (named) checkPartial(rendered, named);
  const changes = planChanges(rendered, readCommitted(checkoutDir), named);
  log(
    `${named ? `partial run of ${[...named].join(' ')}: ` : ''}rendered ${rendered.size}, changed or new ${changes.additions.length}, removed ${changes.deletions.length}`,
  );
  if (changes.additions.length === 0 && changes.deletions.length === 0) {
    log('The baselines already match. Nothing to commit.');
    return [];
  }
  const urls = await commitBatches({
    parts: batches(changes),
    sha,
    branch,
    repository: env.REPOSITORY,
    runUrl: env.RUN_URL,
    token: env.GH_TOKEN,
    specs: named ? [...named].join(' ') : '',
    fetchImpl,
  });
  for (const url of urls) log(`committed ${url}`);
  return urls;
}

// A failure is reported as an annotation of the run (readable without signing in) and fails the step.
export async function runEntry(entryPath, run = main, processRef = process, log = console.log) {
  if (!entryPath || pathToFileURL(path.resolve(entryPath)).href !== import.meta.url) return null;
  try {
    return await run();
  } catch (error) {
    log(`::error::commit-baselines: ${String(error.message).replace(/\r?\n/g, '%0A')}`);
    processRef.exitCode = 1;
    return undefined;
  }
}

await runEntry(process.argv[1]);
