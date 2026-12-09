#!/usr/bin/env node
// Commit job of .github/workflows/visual-update.yml. Reads the screenshots the render shards uploaded
// (artifacts/visual-baselines-<n>/{sha,branch,written}.txt and files/), compares them with the baselines of
// the rendered commit (checked out read-only under branch/), and commits through the GraphQL API
// (createCommitOnBranch), so GitHub signs every commit. It moves the branch only from the rendered commit.
//
// - Every rendered `*-chromium-linux.png` that is new or differs is added.
// - A committed `*-chromium-linux.png` that no shard rendered is removed (its test is gone).
// - The `*-chromium-darwin.png` baselines of every rendered spec are removed (macOS baselines from before
//   the gate).
// It runs no code of the branch and needs nothing but Node.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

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

/** `buy.spec.ts-buy-01-chromium-linux.png` → `buy.spec.ts`. */
export function specOf(name) {
  return /^(.+?\.spec\.ts)-/.exec(name)?.[1];
}

/** Reads and checks the shards' uploads. Returns the rendered commit, branch and files. */
export function readShards(artifactsDir, shards = SHARDS, maxFile = MAX_FILE) {
  const dirs = fs
    .readdirSync(artifactsDir)
    .filter((name) => name.startsWith('visual-baselines-'))
    .sort();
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

/** The file changes from the committed baselines (name → bytes) to the rendered ones. */
export function planChanges(rendered, committed) {
  const additions = [...rendered]
    .filter(([name, bytes]) => !committed.get(name)?.equals(bytes))
    .map(([name, bytes]) => ({ path: `${BASELINE_DIR}/${name}`, contents: bytes.toString('base64') }));
  const renderedSpecs = new Set([...rendered.keys()].map(specOf));
  const deletions = [...committed.keys()]
    .filter(
      (name) => (LINUX.test(name) && !rendered.has(name)) || (DARWIN.test(name) && renderedSpecs.has(specOf(name))),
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
export async function commitBatches({ parts, sha, branch, repository, runUrl, token, fetchImpl = fetch }) {
  const urls = [];
  let head = sha;
  for (const [index, part] of parts.entries()) {
    const input = {
      branch: { repositoryNameWithOwner: repository, branchName: branch },
      expectedHeadOid: head,
      message: {
        headline: `Update visual baselines in CI (${index + 1}/${parts.length})`,
        body: `Rendered by ${runUrl} from ${sha}.`,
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
  // The workflow names its number of render shards (SHARDS); every one of them must have uploaded.
  const { sha, branch, rendered } = readShards(artifactsDir, env.SHARDS ? Number(env.SHARDS) : SHARDS);
  checkTarget({ expectedSha: env.EXPECTED_SHA, expectedBranch: env.EXPECTED_BRANCH, sha, branch });
  const changes = planChanges(rendered, readCommitted(checkoutDir));
  log(`rendered ${rendered.size}, changed or new ${changes.additions.length}, removed ${changes.deletions.length}`);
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
