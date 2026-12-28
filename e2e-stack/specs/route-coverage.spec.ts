/**
 * Route-coverage gate.
 *
 * Lives in its own `coverage-gate` Playwright project (see playwright.config.ts). It now runs
 * as part of the standard `docker compose run --rm tests` invocation — the Docker image's
 * default CMD no longer excludes it (see images/playwright/Dockerfile), so it runs alongside
 * every other project by default, same as any functional suite. Run it in isolation with:
 *   docker compose -p dfx-e2e-stack -f e2e-stack/compose.yml -f e2e-stack/compose.tests.yml \
 *     run --rm tests --grep @coverage-gate
 *
 * The lint job of the PR workflow also runs this file on every pull request, without the stack and
 * without a browser: `npx playwright test --project=coverage-gate --no-deps` in e2e-stack/, with
 * E2E_FULL_RUN empty, so only route ownership is checked there. Keep its tests runnable that way:
 * no page fixture, no database, no API. The same run also loads every spec file of the harness
 * (`playwright test --list`), so a file that Playwright refuses to load fails before the merge
 * instead of stopping a full-stack run before its first test.
 *
 * Current state: GREEN — all 118 routes in App.tsx are claimed by exactly one suite's registry
 * entry. Do not weaken or remove a claim just to keep this green; add real coverage instead.
 */
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { expect, test } from '@playwright/test';
import type { RouteClaim } from './registry/types';
import {
  evaluateClaimedRouteVisits,
  extractAppRoutes,
  readVisitedRoutes,
  resolveAppSourcePath,
  specClaimName,
  visitedRoutesPath,
} from './fixtures/routes';
import { loadRunTestEnvironments, selectedSpecs, specFilesIn } from './fixtures/test-environments';

async function loadRegistryClaims(registryDir: string): Promise<{ claims: RouteClaim[]; byPath: Map<string, string> }> {
  const files = fs
    .readdirSync(registryDir)
    .filter((f) => f.endsWith('.ts') && f !== 'types.ts')
    .sort();

  const claims: RouteClaim[] = [];
  const byPath = new Map<string, string>();
  // path → every claiming file name (one entry per claim, including same-file duplicates).
  // Closes the gap where two claims in the same file were treated as a single claim.
  const claimantsByPath = new Map<string, string[]>();

  for (const file of files) {
    const base = file.replace(/\.ts$/, '');
    // A dynamic `import()` with a computed specifier is NOT rewritten by Playwright's TS
    // loader (that loader only patches statically-analyzable import/require calls) — at
    // runtime it falls through to Node's native ESM loader, which cannot parse a raw .ts
    // file ("SyntaxError: Unexpected token 'export'"), verified empirically. `require()`
    // with a computed path goes through the same CommonJS loader Playwright already patches
    // for every other spec/fixture file in this project, so it works for arbitrary,
    // not-yet-known-at-authoring-time registry file names — which is exactly what a
    // distributed per-lane registry needs.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require(path.join(registryDir, base)) as { default: RouteClaim[] };
    const list = mod.default;
    if (!Array.isArray(list)) {
      throw new Error(`Registry file ${file} does not default-export a RouteClaim[]`);
    }
    for (const claim of list) {
      const claimants = claimantsByPath.get(claim.path) ?? [];
      claimants.push(file);
      claimantsByPath.set(claim.path, claimants);
      byPath.set(claim.path, file);
      claims.push(claim);
    }
  }

  const collisions: string[] = [];
  for (const [routePath, claimants] of claimantsByPath) {
    if (claimants.length > 1) {
      collisions.push(`path "${routePath}" claimed ${claimants.length} times: ${claimants.join(', ')}`);
    }
  }

  if (collisions.length > 0) {
    throw new Error(`Route claim collisions:\n  - ${collisions.join('\n  - ')}`);
  }

  return { claims, byPath };
}

/** Every file below `dir` with its size and modification time (an empty list when `dir` does not exist). */
function filesWithStamps(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...filesWithStamps(full));
    else {
      const stat = fs.statSync(full);
      files.push(`${full} ${stat.size} ${stat.mtimeMs}`);
    }
  }
  return files.sort();
}

/**
 * Every spec file of the harness loads. Playwright reads a file completely before it runs any of its tests, and a file
 * it refuses (for example `test.use({ launchOptions })` inside a describe group, which forces a new worker) stops the
 * whole run before its first test, on every shard. `playwright test --list` loads every file of every project the
 * same way without a browser, a stack or a database, so the lint job of the PR workflow finds such a file before the
 * merge. The fixtures need the synthetic Swiss IBANs the tests container generates (images/playwright/entrypoint.sh);
 * outside that container this check passes two fixed ones with the same clearing number 00000, only for the listing.
 *
 * The listing runs with `--reporter=list` only: without it the child takes the reporters of playwright.config.ts and
 * its html reporter replaces playwright-report/, which in the last job of full-stack-e2e.yml holds the merged report
 * of all shards when this gate runs. `--list` writes nothing into test-results/; the test checks that the report
 * directories are unchanged after the listing.
 */
test('every spec file of the harness loads and lists its tests', () => {
  const harnessDir = path.join(__dirname, '..');
  const reportDirs = ['playwright-report', 'blob-report'].map((dir) => path.join(harnessDir, dir));
  const before = reportDirs.map(filesWithStamps);
  const result = spawnSync(
    process.execPath,
    [require.resolve('@playwright/test/cli'), 'test', '--list', '--reporter=list'],
    {
      cwd: harnessDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        // The cases of the test switch set: a run of another set declares some cases not at all, in single files none.
        E2E_SWITCH_SET: 'test',
        TEST_IBAN: process.env.TEST_IBAN || 'CH0900000000000000001',
        TEST_COUNTERPARTY_IBAN: process.env.TEST_COUNTERPARTY_IBAN || 'CH7900000000000000002',
      },
      timeout: 50_000,
    },
  );
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ? `\n${result.error.message}` : ''}`;
  expect(result.status, `playwright test --list did not end with exit code 0:\n${output}`).toBe(0);

  // A file whose tests are all missing from the list loaded nothing that runs. A file test-environments.json sets
  // `"ci": false` is in no project of this config and is not listed, on purpose.
  // Every spec file, also those of specs/shared/ (named shared/<file>, as the list names them).
  const specFiles = specFilesIn(__dirname);
  expect(
    specFiles.some((file) => file.startsWith('shared/')),
    'the files of specs/shared/ are checked',
  ).toBe(true);
  // The selection playwright.config.ts makes (a file without its line is ci only); the missing line itself fails
  // test-environments.unit.spec.ts.
  const ciSpecs = selectedSpecs(loadRunTestEnvironments().entries, 'ci');
  const unlisted = specFiles.filter((file) => !output.includes(` › ${file}:`));
  expect(unlisted, `spec files without a listed test:\n${output}`).toEqual(
    specFiles.filter((file) => !ciSpecs.includes(file)),
  );

  // The listing left the reports of the run alone (see above).
  expect(reportDirs.map(filesWithStamps), 'playwright test --list changed a report directory').toEqual(before);
});

/**
 * docs/response-times.csv has exactly one row for every page of the router and none left over. A page never measured has
 * 0 in both values, and neither that nor an old value fails here. The tests image holds neither the script nor the file,
 * so this runs only from a repository checkout: in the lint job of the PR workflow and in the last job of
 * full-stack-e2e.yml. That last job installs the packages of e2e-stack/ alone, so the script finds the TypeScript
 * compiler it reads the router with there (NODE_PATH).
 */
test('every page has exactly one row in docs/response-times.csv', () => {
  const root = path.join(__dirname, '..', '..');
  test.skip(!fs.existsSync(path.join(root, 'src', 'App.tsx')), 'no repository checkout');

  const script = path.join(root, 'scripts', 'response-times', 'update.js');
  const result = spawnSync(process.execPath, [script, '--check'], {
    encoding: 'utf8',
    env: { ...process.env, NODE_PATH: path.join(__dirname, '..', 'node_modules') },
  });
  expect(result.status, `${result.stdout ?? ''}${result.stderr ?? ''}`).toBe(0);
});

test('a claimed route opened only by another suite is reported as wrong-suite coverage', () => {
  const route = '/synthetic/:id';
  const claim: RouteClaim = { path: route, spec: 'owner.spec.ts' };
  const specsDir = path.join(__dirname, 'synthetic-specs');
  const canonicalClaimSpec = specClaimName(path.join(specsDir, claim.spec));
  const differentSpec = 'different.spec.ts';
  expect(differentSpec).not.toBe(canonicalClaimSpec);

  const result = evaluateClaimedRouteVisits(
    [route],
    new Map([[route, claim]]),
    [{ path: '/synthetic/42', specFile: differentSpec }],
    specsDir,
  );

  expect(result.wrongSuite).toEqual(['/synthetic/:id (claimed by owner.spec.ts, opened by: different.spec.ts)']);
  expect(result.neverOpened).toEqual([]);
  expect(result.correctlyOpened).toEqual([]);
});

test('every app route is claimed by exactly one registry entry @coverage-gate', async () => {
  const registryDir = path.join(__dirname, 'registry');
  // The tests image copies App.tsx to /work/app-source; from a repository checkout (the lint job
  // of the PR workflow) the helper finds src/App.tsx instead. It throws when neither exists.
  const appSourcePath = resolveAppSourcePath();
  expect(fs.existsSync(registryDir), `registry dir missing at ${registryDir}`).toBe(true);

  const { byPath, claims } = await loadRegistryClaims(registryDir);
  const claimed = new Set(byPath.keys());
  const real = extractAppRoutes(appSourcePath);

  const unclaimed = [...real].filter((p) => !claimed.has(p)).sort();
  const orphaned = [...claimed].filter((p) => !real.has(p)).sort();

  // A typo or deleted suite file would leave a claim that never runs tests for that route.
  // Resolve claim.spec relative to this specs/ directory (bare filename, no specs/ prefix).
  const missingSpecs: string[] = [];
  // A file outside the ci runs would never open its routes there, and no run of docs/test-results.csv would hold it.
  const ciSpecs = selectedSpecs(loadRunTestEnvironments().entries, 'ci');
  for (const claim of claims) {
    const registryFile = byPath.get(claim.path) ?? '(unknown)';
    const specPath = path.join(__dirname, claim.spec);
    // A directory or a stray file would satisfy existsSync and let a typo stand as a valid claim.
    const isSpecFile = claim.spec.endsWith('.spec.ts') && fs.existsSync(specPath) && fs.statSync(specPath).isFile();
    if (!isSpecFile) {
      missingSpecs.push(
        `Claim for path "${claim.path}" (registry file ${registryFile}) references spec "${claim.spec}", but ${specPath} is not an existing .spec.ts file`,
      );
    } else if (!ciSpecs.includes(specClaimName(specPath))) {
      missingSpecs.push(
        `Claim for path "${claim.path}" (registry file ${registryFile}) references spec "${claim.spec}", which test-environments.json leaves out of ci`,
      );
    }
  }

  const messages: string[] = [];
  if (unclaimed.length > 0) {
    messages.push(
      `Unclaimed real routes (${unclaimed.length}) — add a registry entry:\n  - ${unclaimed.join('\n  - ')}`,
    );
  }
  if (orphaned.length > 0) {
    messages.push(
      `Orphaned registry claims (${orphaned.length}) — path no longer in App.tsx:\n  - ${orphaned.join('\n  - ')}`,
    );
  }
  if (missingSpecs.length > 0) {
    messages.push(`Missing spec files (${missingSpecs.length}):\n  - ${missingSpecs.join('\n  - ')}`);
  }

  // The checks above are about ownership: every route belongs to exactly one suite, and that suite
  // exists. Ownership alone is a claim, not coverage — a registry entry that points at a file which
  // never navigates there used to pass as long as some other suite happened to open the same path.
  // The browser fixture records every navigation with the driving spec file, and on a full run this
  // requires each claimed route to have been opened by the suite that claims it.
  //
  // On a full run for every route, after a run of whole spec files (E2E_ROUTES_OF, their names) for the routes
  // these files claim: any other run legitimately visits a fraction of the routes, and failing there would
  // train people to ignore this gate. run.sh sets both, the last job of full-stack-e2e.yml (over all shards)
  // the first one; a partial run says so rather than checking nothing quietly.
  const ranSpecs = (process.env.E2E_ROUTES_OF ?? '').split(' ').filter(Boolean);
  const isFullRun = process.env.E2E_FULL_RUN === '1';
  if (isFullRun || ranSpecs.length > 0) {
    // Collisions already fail loadRegistryClaims, so path → claim is unique here.
    const claimByPath = new Map<string, RouteClaim>();
    for (const claim of claims) {
      if (isFullRun || ranSpecs.includes(specClaimName(path.join(__dirname, claim.spec)))) {
        claimByPath.set(claim.path, claim);
      }
    }

    const visited = readVisitedRoutes();
    if (claimByPath.size === 0) {
      console.log(`route-coverage: ${ranSpecs.join(', ')} claim no route.`);
    } else if (visited.length === 0) {
      messages.push(
        `No navigations were recorded (${visitedRoutesPath()} is empty or missing), so route coverage ` +
          `could not be checked at all on a run that declared its spec files complete.`,
      );
    } else {
      const { neverOpened, wrongSuite } = evaluateClaimedRouteVisits(real, claimByPath, visited, __dirname);

      if (neverOpened.length > 0) {
        messages.push(
          `Routes claimed but never opened (${neverOpened.length}) — the claiming suite must navigate ` +
            `there:\n  - ${neverOpened.join('\n  - ')}`,
        );
      }
      if (wrongSuite.length > 0) {
        messages.push(
          `Routes opened by the wrong suite (${wrongSuite.length}) — either add a navigation in the ` +
            `claiming suite or reassign the claim to a suite that actually opens the route:\n  - ` +
            `${wrongSuite.join('\n  - ')}`,
        );
      }
    }
  } else {
    console.log(
      'route-coverage: no complete spec files declared, so only route ownership was checked, not whether ' +
        'each route was actually opened. run.sh and CI set it.',
    );
  }

  expect(messages.join('\n\n'), messages.join('\n\n')).toBe('');
});
