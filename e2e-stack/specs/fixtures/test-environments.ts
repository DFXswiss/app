/**
 * Where each full-stack spec file runs, and what a run on a real environment may do.
 *
 * e2e-stack/test-environments.json names every spec file of e2e-stack/specs once, with four places side by side:
 * `ci` (the Docker test stack with synthetic data, playwright.config.ts) and `dev`, `stg`, `prd` (the running
 * systems, playwright.environments.config.ts). Every value is true or false, nothing has a default, and a change is
 * one reviewed line, as with the feature switches of src/config/features.
 *
 * e2e-stack/allowed-requests.json names, per environment, the only requests (method, host, path) a run there may
 * send; fixtures/environment.ts blocks every other one before it leaves.
 *
 * A spec file holds either only shared tests (they only read, need no login, database or test data, trigger nothing
 * on the server, and the running environment shows the same; the exceptions are the writes of WRITING_ENVIRONMENTS and
 * ALLOWED_WRITES below: on dev the passkey wallet, the key pair login and the company sign-in, on dev and prd the
 * sign-in of the test customer) or only ci-only tests. The shared files live in e2e-stack/specs/shared/ (SHARED_DIR): only a file there may be true for dev, stg or prd, and every file there passes
 * the check of a real environment (checkEnvironmentSpecs) even while all its values are false.
 *
 * The checks here need no stack, no browser and no network. A run (playwright.config.ts, playwright.environments.config.ts)
 * takes a spec file without its line as ci only, with a notice on stderr (loadRunTestEnvironments), and stops on every
 * other error of the file. The light checks (step `Check route ownership`) also fail on a missing line:
 * test-environments.unit.spec.ts holds the versioned file to loadTestEnvironments, and proves each check with a failing
 * example.
 */

import * as dns from 'dns';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as ts from 'typescript';
import { runIdStart } from './run-wallet';

export const PLACES = ['ci', 'dev', 'stg', 'prd'] as const;
export type Place = (typeof PLACES)[number];
export const REAL_ENVIRONMENTS = ['dev', 'stg', 'prd'] as const;
export type RealEnvironment = (typeof REAL_ENVIRONMENTS)[number];
export type SpecPlaces = Record<Place, boolean>;

/** The exit code of an environment run in which no spec file is switched on: no test ran, so nothing passed. */
export const NOTHING_SWITCHED_ON_EXIT_CODE = 3;

export const HARNESS_DIR = path.join(__dirname, '..', '..');
export const SPECS_DIR = path.join(__dirname, '..');
export const TEST_ENVIRONMENTS_FILE = path.join(HARNESS_DIR, 'test-environments.json');
export const ALLOWED_REQUESTS_FILE = path.join(HARNESS_DIR, 'allowed-requests.json');
const ENVIRONMENTS_LABEL = 'e2e-stack/test-environments.json';
const ALLOWED_LABEL = 'e2e-stack/allowed-requests.json';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isRealEnvironment(name: string): name is RealEnvironment {
  return (REAL_ENVIRONMENTS as readonly string[]).includes(name);
}

/** The folder below e2e-stack/specs of the spec files that may run in ci and on dev, stg and prd. */
export const SHARED_DIR = 'shared';

/** True for a spec file of e2e-stack/specs/shared/ (a name as test-environments.json writes it). */
export function isSharedSpec(spec: string): boolean {
  return spec.startsWith(`${SHARED_DIR}/`);
}

// ---------------------------------------------------------------------------------------------------------------------
// test-environments.json
// ---------------------------------------------------------------------------------------------------------------------

/** Every `*.spec.ts` below `dir`, as a path relative to it with `/` (a bare file name for the files at its top). */
export function specFilesIn(dir: string): string[] {
  const found: string[] = [];
  const walk = (current: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.spec.ts')) {
        found.push(path.relative(dir, full).split(path.sep).join('/'));
      }
    }
  };
  walk(dir);
  return found.sort();
}

/** The line of one spec file as the file writes it; a new spec file starts with `ci` only. */
export function entryLine(spec: string, places: SpecPlaces = { ci: true, dev: false, stg: false, prd: false }): string {
  return `  ${JSON.stringify(spec)}: { "ci": ${places.ci}, "dev": ${places.dev}, "stg": ${places.stg}, "prd": ${places.prd} },`;
}

const ENTRY_LINE =
  /^ {2}("(?:[^"\\]|\\.)*"): \{ "ci": (?:true|false), "dev": (?:true|false), "stg": (?:true|false), "prd": (?:true|false) \},?$/;

export interface TestEnvironmentsCheck {
  entries: Map<string, SpecPlaces>;
  /** Every error, also a spec file without its line: what the light check fails on. */
  errors: string[];
  /** Every error except a spec file without its line: what stops a run (loadRunTestEnvironments). */
  runErrors: string[];
  /** The spec files without a line, sorted. */
  missing: string[];
}

/** What a run takes for a spec file without its line in test-environments.json: ci only. */
export const MISSING_LINE_PLACES: Readonly<SpecPlaces> = { ci: true, dev: false, stg: false, prd: false };

/**
 * Checks the text of test-environments.json against the spec files that exist. Every error names the spec file and
 * the missing or wrong entry, and says how to fix it.
 */
export function checkTestEnvironments(text: string, specFiles: readonly string[]): TestEnvironmentsCheck {
  const entries = new Map<string, SpecPlaces>();
  const errors: string[] = [];
  const failed = (error: string): TestEnvironmentsCheck => ({
    entries,
    errors: [error],
    runErrors: [error],
    missing: [],
  });
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return failed(`${ENVIRONMENTS_LABEL} is no valid JSON: ${(error as Error).message}`);
  }
  if (!isRecord(parsed)) {
    return failed(`${ENVIRONMENTS_LABEL} must be one object with one entry per spec file`);
  }

  // One line per spec file, the four places in the order ci, dev, stg, prd, the lines in the order of the file names;
  // JSON.parse would keep only the last of two lines with the same name, so they are counted on the text.
  const seen = new Map<string, number>();
  let previous: string | undefined;
  const lines = text.split('\n');
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed === '{' || trimmed === '}') return;
    const match = ENTRY_LINE.exec(line);
    if (!match) {
      const name = /^\s*("(?:[^"\\]|\\.)*")\s*:/.exec(line)?.[1];
      errors.push(
        `${ENVIRONMENTS_LABEL} line ${index + 1}${name ? ` (${name})` : ''} is not one entry on one line. Write it as` +
          ` ${entryLine(name ? (JSON.parse(name) as string) : '<file>.spec.ts').trim()} (each value true or false).`,
      );
      return;
    }
    const name = JSON.parse(match[1]) as string;
    seen.set(name, (seen.get(name) ?? 0) + 1);
    // The order of specFilesIn (JavaScript's default sort), so a new line has exactly one place.
    if (previous !== undefined && name < previous) {
      errors.push(
        `${ENVIRONMENTS_LABEL} line ${index + 1} ("${name}") comes after "${previous}": keep the lines in the order of` +
          ' the file names.',
      );
    }
    previous = name;
  });
  for (const [name, count] of seen) {
    if (count > 1) errors.push(`${ENVIRONMENTS_LABEL} names "${name}" ${count} times. Keep one line for it.`);
  }

  for (const [name, value] of Object.entries(parsed)) {
    if (!isRecord(value)) {
      errors.push(
        `${ENVIRONMENTS_LABEL}: "${name}" must be an object of the four places. Write it as ${entryLine(name).trim()}`,
      );
      continue;
    }
    let complete = true;
    for (const place of PLACES) {
      if (!(place in value)) {
        errors.push(
          `${ENVIRONMENTS_LABEL}: "${name}" has no key "${place}". Every line sets ci, dev, stg and prd to true or false.`,
        );
        complete = false;
      } else if (typeof value[place] !== 'boolean') {
        errors.push(
          `${ENVIRONMENTS_LABEL}: "${name}" sets "${place}" to ${JSON.stringify(value[place])}. It must be true or false.`,
        );
        complete = false;
      }
    }
    for (const key of Object.keys(value)) {
      if (!(PLACES as readonly string[]).includes(key)) {
        errors.push(`${ENVIRONMENTS_LABEL}: "${name}" has the unknown key "${key}". Only ci, dev, stg and prd exist.`);
        complete = false;
      }
    }
    if (!complete) continue;
    const places = { ci: value.ci, dev: value.dev, stg: value.stg, prd: value.prd } as SpecPlaces;
    entries.set(name, places);
    // Only a shared file may run on a running system; the folder shows at a glance which lines can be switched on.
    const switchedOn = REAL_ENVIRONMENTS.filter((environment) => places[environment]);
    if (switchedOn.length > 0 && !isSharedSpec(name)) {
      errors.push(
        `${ENVIRONMENTS_LABEL}: "${name}" sets ${switchedOn.join(', ')} to true, but only a spec file in` +
          ` e2e-stack/specs/${SHARED_DIR}/ may run on dev, stg or prd. Keep dev, stg and prd false, or move the file` +
          ` to e2e-stack/specs/${SHARED_DIR}/ when every test in it is a shared test (docs/test-environments.md).`,
      );
    }
  }

  const files = new Set(specFiles);
  for (const name of Object.keys(parsed)) {
    if (!files.has(name)) {
      errors.push(
        `${ENVIRONMENTS_LABEL} has a line for "${name}", but e2e-stack/specs/${name} does not exist. Remove the line,` +
          ' or rename it together with the file.',
      );
    }
  }
  const runErrors = [...errors];
  const missing = specFiles.filter((spec) => !(spec in parsed)).sort();
  for (const spec of missing) {
    errors.push(
      `${ENVIRONMENTS_LABEL} has no line for the spec file e2e-stack/specs/${spec}. Add this line to it, in the` +
        ` order of the file names (as the last line, without its comma):\n${entryLine(spec)}\n` +
        '(ci true, dev, stg and prd false; switch a real environment on in a reviewed line of its own.)',
    );
  }
  return { entries, errors, runErrors, missing };
}

function readTestEnvironments(file: string, specsDir: string): TestEnvironmentsCheck {
  if (!fs.existsSync(file)) throw new Error(`${ENVIRONMENTS_LABEL} is missing (looked for ${file})`);
  return checkTestEnvironments(fs.readFileSync(file, 'utf8'), specFilesIn(specsDir));
}

/**
 * test-environments.json, checked strictly against the spec files of e2e-stack/specs; throws with every error, also
 * for a spec file without its line. The light check holds the versioned file to this (test-environments.unit.spec.ts).
 */
export function loadTestEnvironments(file = TEST_ENVIRONMENTS_FILE, specsDir = SPECS_DIR): Map<string, SpecPlaces> {
  const { entries, errors } = readTestEnvironments(file, specsDir);
  if (errors.length > 0) throw new Error(`${ENVIRONMENTS_LABEL} is not correct:\n- ${errors.join('\n- ')}`);
  return entries;
}

export interface RunTestEnvironments {
  /** Every spec file, a file without its line as ci only (MISSING_LINE_PLACES). */
  entries: Map<string, SpecPlaces>;
  /** One notice per spec file without its line, naming it and the line to add. */
  notices: string[];
}

/**
 * test-environments.json as a run takes it (playwright.config.ts, playwright.environments.config.ts): a spec file
 * without its line runs in ci only, never on dev, stg or prd, with a notice naming it; every other error (a line
 * without its file, a wrong order, a missing or unknown key, a value other than true or false, a duplicate or
 * malformed line) stops the run, as in loadTestEnvironments.
 */
export function loadRunTestEnvironments(file = TEST_ENVIRONMENTS_FILE, specsDir = SPECS_DIR): RunTestEnvironments {
  const { entries, runErrors, missing } = readTestEnvironments(file, specsDir);
  if (runErrors.length > 0) throw new Error(`${ENVIRONMENTS_LABEL} is not correct:\n- ${runErrors.join('\n- ')}`);
  const all = new Map(entries);
  for (const spec of missing) all.set(spec, { ...MISSING_LINE_PLACES });
  const sorted = new Map([...all].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const notices = missing.map(
    (spec) =>
      `Notice: ${ENVIRONMENTS_LABEL} has no line for the spec file e2e-stack/specs/${spec}. This run takes it as ci` +
      ' only (dev, stg and prd off). The light check fails until this line is added, in the order of the file' +
      ` names:\n${entryLine(spec)}`,
  );
  return { entries: sorted, notices };
}

/** Writes each notice of loadRunTestEnvironments on its own (stderr by default: stdout may carry a JSON-lines log). */
export function writeNotices(
  notices: readonly string[],
  write: (text: string) => void = (text) => process.stderr.write(text),
): void {
  for (const notice of notices) write(`${notice}\n`);
}

/** The spec files switched on for one place, sorted. */
export function selectedSpecs(entries: Map<string, SpecPlaces>, place: Place): string[] {
  return [...entries]
    .filter(([, places]) => places[place])
    .map(([spec]) => spec)
    .sort();
}

/** The spec files switched on for at least one of dev, stg and prd. */
export function environmentSpecs(entries: Map<string, SpecPlaces>): string[] {
  return [...entries]
    .filter(([, places]) => REAL_ENVIRONMENTS.some((environment) => places[environment]))
    .map(([spec]) => spec)
    .sort();
}

/**
 * The spec files the check of a real environment (checkEnvironmentSpecs) takes: every file of specs/shared/, also
 * while all its values are false, so a shared file is ready to be switched on by its one line; and every file switched
 * on for dev, stg or prd (which checkTestEnvironments allows only in specs/shared/).
 */
export function environmentCheckedSpecs(entries: Map<string, SpecPlaces>): string[] {
  const shared = [...entries.keys()].filter(isSharedSpec);
  return [...new Set([...shared, ...environmentSpecs(entries)])].sort();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** testMatch of Playwright for exactly these files of `dir` (Playwright matches the absolute path of a file). */
export function fileMatchers(dir: string, files: readonly string[]): RegExp[] {
  return files.map((file) => new RegExp(`^${escapeRegExp(path.join(dir, file))}$`));
}

// ---------------------------------------------------------------------------------------------------------------------
// What a spec file of a real environment may import and call
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The only local modules a spec of dev, stg or prd may import, directly or through each other (paths below
 * e2e-stack/). Every other local module is refused, also one this list does not know yet: a module joins only after a
 * review shows that it and everything it imports only read.
 * - the guard: environment.ts and the files it is built from (test-environments.ts, external-hosts.ts);
 * - feature-switches.ts: reads the switch files of src/config/features;
 * - routes.ts: path helpers, reads the app's route list, and appends visited paths to the run's own local
 *   navigation log (no request, nothing on the environment);
 * - url-path.ts: a path comparison;
 * - network-quiet.ts: listens to the events of a page and waits until it is quiet (no request, types only).
 * Exported for the unit test, which proves the list itself passes.
 */
export const ALLOWED_LOCAL_MODULES = [
  'specs/fixtures/environment.ts',
  'specs/fixtures/test-environments.ts',
  'specs/fixtures/external-hosts.ts',
  'specs/fixtures/feature-switches.ts',
  'specs/fixtures/routes.ts',
  'specs/fixtures/url-path.ts',
  'specs/fixtures/network-quiet.ts',
  // An Ethereum key held in the test process (keccak-256, secp256k1, personal_sign); imports only crypto and the header
  // name below.
  'specs/fixtures/evm-signer.ts',
  // The name of the header with which the guard names the final address of a redirected answer; a constant only.
  'specs/fixtures/guard-final-url.ts',
  // The rules of the run's wallet (fixture runWallet of environment.ts, which imports it): the registration budget, the
  // marker decision and the texts of a refused wallet-api call. Pure functions, no import, no file, no request.
  'specs/fixtures/run-wallet.ts',
  // What a failed test keeps about its page (environment.ts imports it): where the main frame went, the address and the
  // headings the page shows, and a picture. It listens to a page, reads it and photographs it, and reads the app's
  // route list and translation files; no request, no route, and of the page no text but a fixed text of the app.
  'specs/fixtures/failure-evidence.ts',
  // The desk of the run's new wallet in the glass design: reads and clicks on the page a spec hands it, and one public GET
  // of wallet-api with the spec's own request fixture, so the guard checks both.
  'specs/fixtures/run-wallet-desk.ts',
  // The checks of the master data tests: opens pages of the app, reads the answers to the app's own requests, and fills
  // one field of a form it never submits. No request of its own, no route.
  'specs/fixtures/master-data.ts',
  // The dedicated test customer: reads its key from the environment's variable, signs it in with the spec's own guarded
  // request fixture (the one write of the prd list, once per run), and reads pages of the app, the entries of their
  // selections and their answers; it chooses and saves nothing. It writes one local file per run, the marker of the run's
  // sign-in, in the directory `sign-ins` beside the output directory, and removes markers older than a day. No route.
  'specs/fixtures/test-customer.ts',
  // The checks of the CORS preflight: one OPTIONS request per check to the API of the run, with the spec's own guarded
  // request fixture. No page, no route, no file.
  'specs/fixtures/preflight.ts',
];

/**
 * Known modules that write to a system or plant state (database helpers, test-data factories, seeding, chain funding
 * and mining, writing API calls): refused like every module outside ALLOWED_LOCAL_MODULES, named more precisely.
 */
const SEEDING_FILES = [
  'specs/global.setup.ts',
  'specs/fixtures/db.ts',
  'specs/fixtures/factories.ts',
  'specs/fixtures/test-data.ts',
  'specs/fixtures/special-accounts.ts',
  'specs/fixtures/regtest.ts',
  'specs/fixtures/api-client.ts',
];

/**
 * The only packages a spec of dev, stg or prd may use: none of them reaches the network, the database or another
 * process, writes a file or loads code. Everything else (fs, module, vm, child_process, worker_threads, inspector,
 * typescript, pg, http, net, undici, ws, playwright-core, ...) is refused, also a package this list does not know yet.
 */
const ALLOWED_PACKAGES = ['@playwright/test', 'assert', 'crypto', 'os', 'path', 'url', 'util'];

/**
 * The read-only modules of ALLOWED_LOCAL_MODULES that are no guard file read files with these as well. They are
 * reviewed code: the code check below is for the spec files, the import check follows them.
 */
const LISTED_MODULE_PACKAGES = [...ALLOWED_PACKAGES, 'fs', 'typescript'];

/**
 * What a spec may import as a value from a listed module, where the module also exports something that writes:
 * routes.ts appends to the run's navigation log (recordVisitedRoute), which only the guard calls.
 */
const LISTED_MODULE_VALUES: Record<string, string[]> = {
  'specs/fixtures/routes.ts': ['normPath', 'routeMatches', 'specClaimName', 'extractAppRoutes', 'resolveAppSourcePath'],
};

/**
 * What a spec file itself may not import from a listed module: the way a claimed write passes the guard of a run that
 * only reads belongs to fixtures/test-customer.ts, which claims the run's one sign-in first.
 */
const REFUSED_SPEC_VALUES: Record<string, string[]> = {
  'specs/fixtures/environment.ts': ['sendClaimedWrite'],
};

/** Calls that would add, remove or go around the request guard, or open a browser or context it does not watch. */
const FORBIDDEN_CALLS = [
  'route',
  'unroute',
  'unrouteAll',
  'routeFromHAR',
  'routeWebSocket',
  'newCDPSession',
  'newContext',
  'newPage',
  'launch',
  'launchPersistentContext',
  'launchServer',
  'connect',
  'connectOverCDP',
];

/** Options that would bring back service workers or a stored session. */
const FORBIDDEN_OPTIONS = ['serviceWorkers', 'storageState'];

/**
 * Names that reach code, modules or native handles the check cannot follow: running text as code, the global object,
 * loading a module without an import, native bindings, forging the call stack the Node guard reads, and reaching a
 * function's constructor. Refused wherever they appear as a value or a property, outside type positions.
 */
const FORBIDDEN_NAMES = [
  'eval',
  'Function',
  'globalThis',
  'global',
  'Reflect',
  'module',
  '__non_webpack_require__',
  'getBuiltinModule',
  'binding',
  '_linkedBinding',
  'dlopen',
  'mainModule',
  'prepareStackTrace',
  'stackTraceLimit',
  'captureStackTrace',
  'constructor',
  '__proto__',
  'prototype',
  'getOwnPropertyDescriptor',
  'getOwnPropertyDescriptors',
  'getOwnPropertyNames',
  'getOwnPropertySymbols',
  'defineProperty',
  'defineProperties',
  'getPrototypeOf',
  'setPrototypeOf',
];

/**
 * The guard itself: its files call what they guard and send the allowed requests, so their calls, network modules and
 * @playwright/test imports are not checked; the local modules they import must still be on ALLOWED_LOCAL_MODULES.
 */
const GUARD_FILES = [
  'specs/fixtures/environment.ts',
  'specs/fixtures/node-guard.cjs',
  'specs/fixtures/environment-reporter.ts',
  'specs/fixtures/test-environments.ts',
  'specs/fixtures/external-hosts.ts',
];

/** What a spec file may import from @playwright/test as a value: the rest goes around the guard. */
const PLAYWRIGHT_VALUES = ['expect'];

function packageName(specifier: string): string {
  const bare = specifier.startsWith('node:') ? specifier.slice(5) : specifier;
  const parts = bare.split('/');
  return bare.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

function resolveRelative(fromFile: string, specifier: string): string | undefined {
  const base = path.resolve(path.dirname(fromFile), specifier);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, path.join(base, 'index.ts')]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return undefined;
}

interface ModuleUse {
  specifier: string;
  /** Named value imports (type-only ones left out); `*` for a namespace or default import. */
  values: string[];
  typeOnly: boolean;
}

function moduleUses(source: ts.SourceFile): ModuleUse[] {
  const uses: ModuleUse[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const values: string[] = [];
      if (clause && !clause.isTypeOnly) {
        if (clause.name) values.push('*');
        const bindings = clause.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings)) values.push('*');
        if (bindings && ts.isNamedImports(bindings)) {
          for (const element of bindings.elements) {
            if (!element.isTypeOnly) values.push((element.propertyName ?? element.name).text);
          }
        }
      }
      uses.push({ specifier: node.moduleSpecifier.text, values, typeOnly: clause?.isTypeOnly === true });
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      uses.push({ specifier: node.moduleSpecifier.text, values: ['*'], typeOnly: node.isTypeOnly });
    } else if (
      ts.isCallExpression(node) &&
      node.arguments.length > 0 &&
      ((ts.isIdentifier(node.expression) && node.expression.text === 'require') ||
        node.expression.kind === ts.SyntaxKind.ImportKeyword)
    ) {
      const argument = node.arguments[0];
      uses.push({
        specifier: ts.isStringLiteralLike(argument) ? argument.text : '<computed>',
        values: ['*'],
        typeOnly: false,
      });
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const expression = node.moduleReference.expression;
      uses.push({
        specifier: ts.isStringLiteral(expression) ? expression.text : '<computed>',
        values: ['*'],
        typeOnly: false,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return uses;
}

/** The two names starting with `_` a spec may use: the paths of its own file. */
const UNDERSCORE_GLOBALS = ['__dirname', '__filename'];

function forbiddenCode(source: ts.SourceFile): string[] {
  const found: string[] = [];
  const where = (node: ts.Node): string => `line ${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  const literalKey = (node: ts.Expression): string | undefined =>
    ts.isStringLiteralLike(node) || ts.isNumericLiteral(node) ? node.text : undefined;
  const inTypePosition = (node: ts.Node): boolean => {
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (ts.isTypeNode(parent) || ts.isInterfaceDeclaration(parent) || ts.isTypeAliasDeclaration(parent)) return true;
      if (ts.isExpression(parent) || ts.isStatement(parent)) return false;
    }
    return false;
  };
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const name = node.expression.name.text;
      if (FORBIDDEN_CALLS.includes(name)) found.push(`calls .${name}() (${where(node)})`);
    }
    // obj['route'], obj[`newContext`]: the same names through a member named in brackets; a key that is no literal
    // (obj[name], obj['constr' + 'uctor']) could be any name, so it is refused, called or not.
    if (ts.isElementAccessExpression(node)) {
      const key = literalKey(node.argumentExpression);
      if (key === undefined) {
        found.push(`uses a computed member, which this check cannot follow (${where(node)})`);
      } else if ([...FORBIDDEN_CALLS, ...FORBIDDEN_OPTIONS, ...FORBIDDEN_NAMES].includes(key)) {
        found.push(`uses ['${key}'] (${where(node)})`);
      }
    }
    // const { route } = page: a forbidden call taken out of its object.
    if (ts.isBindingElement(node)) {
      const name = node.propertyName ?? node.name;
      if (ts.isIdentifier(name) && FORBIDDEN_CALLS.includes(name.text)) {
        found.push(`takes ${name.text} out of an object (${where(node)})`);
      }
      // const { ['constr' + 'uctor']: F } = fn, const { 'constructor': F } = fn: the same through a named key.
      if (name && ts.isComputedPropertyName(name)) {
        const key = literalKey(name.expression);
        if (key === undefined) found.push(`takes a computed member out of an object (${where(node)})`);
        else if ([...FORBIDDEN_CALLS, ...FORBIDDEN_OPTIONS, ...FORBIDDEN_NAMES].includes(key)) {
          found.push(`takes ['${key}'] out of an object (${where(node)})`);
        }
      } else if (name && ts.isStringLiteral(name) && [...FORBIDDEN_CALLS, ...FORBIDDEN_NAMES].includes(name.text)) {
        found.push(`takes '${name.text}' out of an object (${where(node)})`);
      }
    }
    if (ts.isIdentifier(node) && FORBIDDEN_OPTIONS.includes(node.text)) {
      found.push(`uses ${node.text} (${where(node)})`);
    }
    if (ts.isIdentifier(node) && FORBIDDEN_NAMES.includes(node.text) && !inTypePosition(node)) {
      found.push(`uses ${node.text} (${where(node)})`);
    }
    // Playwright's internals (_innerFetch, _channel, _connection, ...) and every other name starting with `_`, in any
    // form: x._a, x['_a'], { _a } = x, '_a' in x, a fixture `_a` taken from the test's parameter.
    if (ts.isIdentifier(node) && node.text.startsWith('_') && !UNDERSCORE_GLOBALS.includes(node.text)) {
      found.push(`uses ${node.text}, a name starting with _ (${where(node)})`);
    }
    if (ts.isStringLiteralLike(node) && node.text.startsWith('_')) {
      found.push(`uses '${node.text}', a name starting with _ (${where(node)})`);
    }
    // require kept as a value (const r = require; module loading the check cannot see).
    if (
      ts.isIdentifier(node) &&
      node.text === 'require' &&
      !(ts.isCallExpression(node.parent) && node.parent.expression === node && node.parent.arguments.length > 0)
    ) {
      found.push(`uses require as a value (${where(node)})`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/**
 * Checks every spec file that a real environment runs, and everything it imports, directly or transitively:
 * - no local module outside ALLOWED_LOCAL_MODULES (so no database helper, test-data factory, seeding, chain funding or
 *   writing API client, and no module the list does not know yet), only the read-only exports of a listed module that
 *   also writes (LISTED_MODULE_VALUES), never the claimed write in the spec itself (REFUSED_SPEC_VALUES), and no package
 *   outside ALLOWED_PACKAGES in the spec (so no file writing, code
 *   loading, database driver, network module, process or other Playwright of its own); the listed modules that are no
 *   guard file may also read files (LISTED_MODULE_PACKAGES);
 * - the spec takes `test` from ./fixtures/environment, the request guard, as its first import, and nothing imports a
 *   value other than `expect` from @playwright/test (its `test`, `request` and browsers have no guard);
 * - in the spec file: no call that adds, removes or goes around the guard (FORBIDDEN_CALLS, also as `x['name']` or
 *   taken out of its object), no member whose key is no literal, no option that brings back service workers or a
 *   stored session (FORBIDDEN_OPTIONS), no name that runs text as code, loads a module without an import, reaches
 *   native handles, the call stack, a constructor, a prototype or an object's own properties (FORBIDDEN_NAMES), no
 *   name starting with `_` in any form (Playwright's internals), and no `require` kept as a value.
 * This static check is the first line and does not prove a spec harmless; the guard in the worker
 * (fixtures/environment.ts, node-guard.cjs) stops at run time what it cannot see, and switching a spec on is a
 * reviewed change. Each error names the spec file, the import chain and what was found.
 */
export function checkEnvironmentSpecs(
  specs: readonly string[],
  specsDir = SPECS_DIR,
  harnessDir = HARNESS_DIR,
): string[] {
  const errors: string[] = [];
  const relative = (file: string): string => path.relative(harnessDir, file).split(path.sep).join('/');
  for (const spec of specs) {
    const specPath = path.join(specsDir, spec);
    const problems: string[] = [];
    const visited = new Set<string>();
    const visit = (file: string, chain: string[]): void => {
      if (visited.has(file)) return;
      visited.add(file);
      const name = relative(file);
      const here = [...chain, name];
      const trail = here.join(' -> ');
      // The spec file itself is checked below; every other local module must be on the list.
      if (file !== specPath && !ALLOWED_LOCAL_MODULES.includes(name)) {
        const kind = SEEDING_FILES.includes(name)
          ? 'a database, test-data or seeding module, which writes to a system or plants state'
          : 'a local module outside the list a spec of dev, stg or prd may import';
        problems.push(
          `${trail}: ${name} is ${kind} (ALLOWED_LOCAL_MODULES in specs/fixtures/test-environments.ts: ` +
            `${ALLOWED_LOCAL_MODULES.join(', ')}). Keep the spec ci only, or move what it needs into a module that only ` +
            'reads and add that module to the list in a reviewed change.',
        );
        return;
      }
      const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      const guard = GUARD_FILES.includes(name);
      // The code check is for the spec file; the listed modules are reviewed code, their imports are still followed.
      if (file === specPath) {
        for (const finding of forbiddenCode(source)) problems.push(`${trail}: ${finding}`);
      }
      const packages = file === specPath ? ALLOWED_PACKAGES : LISTED_MODULE_PACKAGES;
      for (const use of moduleUses(source)) {
        if (use.specifier === '<computed>') {
          problems.push(`${trail}: imports a computed module name, which this check cannot follow`);
          continue;
        }
        if (use.specifier.startsWith('.')) {
          const target = resolveRelative(file, use.specifier);
          if (!target) problems.push(`${trail}: cannot resolve ${use.specifier}`);
          else if (!use.typeOnly) {
            const allowedValues = guard ? undefined : LISTED_MODULE_VALUES[relative(target)];
            const refusedValues = allowedValues ? use.values.filter((value) => !allowedValues.includes(value)) : [];
            if (refusedValues.length > 0) {
              problems.push(
                `${trail}: imports ${refusedValues.join(', ')} from ${relative(target)}, which may write; a spec of dev, stg or prd may take only ${allowedValues?.join(', ')} from it`,
              );
            }
            const reserved = file === specPath ? REFUSED_SPEC_VALUES[relative(target)] : undefined;
            const taken = reserved ? use.values.filter((value) => value === '*' || reserved.includes(value)) : [];
            if (taken.length > 0) {
              problems.push(
                `${trail}: imports ${taken.join(', ')} from ${relative(target)}; ${reserved?.join(', ')} is for specs/fixtures/test-customer.ts only, so name what the spec needs`,
              );
            }
            visit(target, here);
          }
          continue;
        }
        const pkg = packageName(use.specifier);
        // The guard sends the browser's allowed requests itself (fixtures/environment.ts, passOn).
        if (!packages.includes(pkg) && !guard) {
          problems.push(
            `${trail}: imports ${use.specifier}, a package outside the list a spec of dev, stg or prd may use (${packages.join(', ')})`,
          );
        } else if (pkg === '@playwright/test' && !guard) {
          const values = use.values.filter((value) => !PLAYWRIGHT_VALUES.includes(value));
          if (values.length > 0) {
            problems.push(
              `${trail}: imports ${values.join(', ')} from @playwright/test; take test from ./fixtures/environment (only expect and types may come from @playwright/test)`,
            );
          }
        }
      }
    };
    if (!fs.existsSync(specPath)) {
      errors.push(`${spec}: the spec file does not exist`);
      continue;
    }
    const specSource = ts.createSourceFile(specPath, fs.readFileSync(specPath, 'utf8'), ts.ScriptTarget.Latest, true);
    const isGuard = (use: ModuleUse): boolean =>
      use.specifier.startsWith('.') &&
      resolveRelative(specPath, use.specifier) === path.join(specsDir, 'fixtures', 'environment.ts');
    const uses = moduleUses(specSource);
    const guarded = uses.some((use) => isGuard(use) && use.values.includes('test'));
    // The guard as this spec imports it: ./fixtures/environment, or ../fixtures/environment in specs/shared/.
    const guardRelative = path
      .relative(path.dirname(specPath), path.join(specsDir, 'fixtures', 'environment'))
      .split(path.sep)
      .join('/');
    const guardSpecifier = guardRelative.startsWith('.') ? guardRelative : `./${guardRelative}`;
    if (!guarded) problems.push(`${spec}: does not take test from ${guardSpecifier} (the request guard)`);
    // The guard loads before anything else of the spec, so no module of it runs before fetch and WebSocket are guarded.
    const first = uses.find((use) => !use.typeOnly);
    if (guarded && first && !isGuard(first)) {
      problems.push(`${spec}: its first import is ${first.specifier}, not ${guardSpecifier} (the guard loads first)`);
    }
    visit(specPath, []);
    for (const problem of problems) {
      errors.push(`${spec} may run on a real environment (specs/${SHARED_DIR}/ or switched on), but ${problem}`);
    }
  }
  return errors;
}

// ---------------------------------------------------------------------------------------------------------------------
// allowed-requests.json
// ---------------------------------------------------------------------------------------------------------------------

export interface AllowedRequest {
  method: string;
  host: string;
  path: string;
  why: string;
}

const METHODS = ['GET', 'HEAD', 'OPTIONS', 'PUT', 'POST', 'PATCH', 'DELETE'];
/**
 * The methods a list of stg or prd may name: reads only (dev: see WRITING_ENVIRONMENTS below; prd: the one write of
 * ALLOWED_WRITES). PUT /v1/buy/quote, the public price quote, is no pure read (it can start a background price refresh
 * on the API that stores the price and, rarely, sends a monitoring mail), so it stays out until the owner decides; a
 * test-only stand-in list may name any method.
 *
 * OPTIONS is a read like GET and HEAD (RFC 9110: a safe method): it asks what a resource allows. It is the CORS
 * preflight every browser sends before each call of the app, which the API answers before a request reaches a
 * controller. As for every entry, each OPTIONS entry names its exact path and its reason, and the unit test pins the
 * ones there are (test-environments.unit.spec.ts: the preflights of shared/preflight.spec.ts, nothing else).
 */
export const REAL_ENVIRONMENT_METHODS = ['GET', 'HEAD', 'OPTIONS'];
/**
 * The real environments whose list may also name writes (owner decision of 2026-12-27): dev only, for four tests of
 * the live check: the passkey wallet, which registers a fresh wallet and signs in at DFX on every run
 * (specs/shared/wallet-z-sell.spec.ts), the key pair login, which opens a new customer on every run
 * (specs/shared/key-pair-new-customer.spec.ts), the company sign-in of the WalletPartner dashboard with the live
 * check's company wallet, which stores one ip_log row per sign-in (specs/shared/wallet-partner-dashboard.spec.ts), and
 * the signed-in test of dev's test customer (specs/shared/test-customer.spec.ts, owner decision of 2026-12-31), whose
 * sign-in uses the same entry as the company sign-in.
 * Each write is one entry with its reason; stg keeps reads only, and prd has the one write of ALLOWED_WRITES.
 */
export const WRITING_ENVIRONMENTS: readonly RealEnvironment[] = ['dev'];
/**
 * The exact writes a list of reads may name all the same (`<method> <host><path>`, no wildcard), by owner decision of
 * 2026-12-31: on prd the sign-in of the dedicated test customer (specs/shared/test-customer.spec.ts) and nothing else.
 * Being on the list is not enough there: the guard sends such a write only as the claimed request of
 * fixtures/test-customer.ts, and refuses it from a page and from any other request (`refusal` below).
 */
export const ALLOWED_WRITES: Readonly<Partial<Record<RealEnvironment, readonly string[]>>> = {
  prd: ['POST api.dfx.swiss/v1/auth/signIn'],
};

/**
 * Checks one list of allowed requests; `label` names it in the errors; `readsOnly` for the lists of stg and prd, with
 * the exact writes such a list may name all the same (`writes`, ALLOWED_WRITES).
 */
export function checkAllowedList(
  list: unknown,
  label: string,
  readsOnly = false,
  writes: readonly string[] = [],
): { list: AllowedRequest[]; errors: string[] } {
  const errors: string[] = [];
  const valid: AllowedRequest[] = [];
  if (!Array.isArray(list)) return { list: valid, errors: [`${label} must be a list of allowed requests`] };
  list.forEach((entry, index) => {
    const at = `${label}[${index}]`;
    const before = errors.length;
    if (!isRecord(entry)) {
      errors.push(`${at} must be an object { "method", "host", "path", "why" }`);
      return;
    }
    const keys = Object.keys(entry).sort().join(',');
    if (keys !== 'host,method,path,why')
      errors.push(`${at} must have exactly the keys method, host, path and why (has ${keys})`);
    const { method, host, path: pathname, why } = entry;
    if (typeof method !== 'string' || !METHODS.includes(method))
      errors.push(`${at}.method must be one of ${METHODS.join(', ')}`);
    else if (
      readsOnly &&
      !REAL_ENVIRONMENT_METHODS.includes(method) &&
      !writes.includes(`${method} ${String(host)}${String(pathname)}`)
    ) {
      const exceptions = writes.length > 0 ? `, and of the writes only ${writes.join(', ')}` : '';
      errors.push(
        `${at} allows ${method} ${String(pathname)}: this list allows reads only (` +
          `${REAL_ENVIRONMENT_METHODS.join(', ')})${exceptions}. A request that may write or trigger anything needs the` +
          " owner's decision first.",
      );
    }
    if (typeof host !== 'string' || !/^[a-z0-9.-]+(:\d+)?$/.test(host))
      errors.push(`${at}.host must be a host name (with a port only when it has one)`);
    if (typeof pathname !== 'string' || !/^(\/[^?#*]*)?\/\*$|^\/[^?#*]*$/.test(pathname)) {
      errors.push(
        `${at}.path must start with / and may end in /* for everything below it (no query, no other wildcard)`,
      );
    }
    if (typeof why !== 'string' || why.trim() === '') errors.push(`${at}.why must say what the request reads`);
    if (errors.length === before)
      valid.push({ method: method as string, host: host as string, path: pathname as string, why: why as string });
  });
  return { list: valid, errors };
}

/** allowed-requests.json: exactly one list for each of dev, stg and prd; throws with every error. */
export function loadAllowedRequests(file = ALLOWED_REQUESTS_FILE): Record<RealEnvironment, AllowedRequest[]> {
  if (!fs.existsSync(file)) throw new Error(`${ALLOWED_LABEL} is missing (looked for ${file})`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`${ALLOWED_LABEL} is no valid JSON: ${(error as Error).message}`);
  }
  if (!isRecord(parsed)) throw new Error(`${ALLOWED_LABEL} must be one object with the keys dev, stg and prd`);
  const errors: string[] = [];
  const lists = {} as Record<RealEnvironment, AllowedRequest[]>;
  for (const key of Object.keys(parsed)) {
    if (!isRealEnvironment(key))
      errors.push(`${ALLOWED_LABEL} has the unknown environment "${key}"; only dev, stg and prd exist`);
  }
  for (const environment of REAL_ENVIRONMENTS) {
    const checked = checkAllowedList(
      parsed[environment],
      `${ALLOWED_LABEL} ${environment}`,
      !WRITING_ENVIRONMENTS.includes(environment),
      ALLOWED_WRITES[environment],
    );
    errors.push(...checked.errors);
    lists[environment] = checked.list;
  }
  if (errors.length > 0) throw new Error(`${ALLOWED_LABEL} is not correct:\n- ${errors.join('\n- ')}`);
  return lists;
}

/** The allowed entry a request matches, or undefined: method, host (with port) and path; the query is not part of it. */
export function allowedEntry(
  list: readonly AllowedRequest[],
  method: string,
  url: string,
  requireHttps: boolean,
): AllowedRequest | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:' && (requireHttps || parsed.protocol !== 'http:')) return undefined;
  const upper = method.toUpperCase();
  return list.find((entry) => {
    if (entry.method !== upper || entry.host !== parsed.host) return false;
    if (entry.path.endsWith('/*')) return parsed.pathname.startsWith(entry.path.slice(0, -1));
    return parsed.pathname === entry.path;
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// What the log of a run may hold
// ---------------------------------------------------------------------------------------------------------------------

const SENSITIVE_WORDS =
  'token|session|secret|passw|otp|pin|code|sig|key|auth|jwt|cookie|mail|credential|iban|address|invite';
const SENSITIVE_NAME = new RegExp(SENSITIVE_WORDS, 'i');
export const REMOVED = '[removed]';

/**
 * A sensitive name followed by a separator, anywhere in a free text: a sensitive word (also inside a longer word,
 * `apiKey`, `X-Api-Key`, `auth.token`), the rest of that name, also in brackets (`auth[token]`, `token[]`,
 * `auth%5Btoken%5D`), any closing quotes (`"`, `'`, a backtick, `\"`, `%22`) and spaces or tabs, then `=>`, `=` or `:`
 * (also encoded, `%3D`, `%3A`), and the spaces or tabs after it.
 */
const SENSITIVE_SEPARATOR = new RegExp(
  `(?:${SENSITIVE_WORDS})(?:[A-Za-z0-9_.\\[\\]-]|%5[BD])*(?:\\s|\\\\?["'\`]|%22)*(?:=>|[=:]|%3[AD])[ \\t]*`,
  'i',
);
/** An absolute address inside a free text; before the end of what is kept, it is redacted by name (redactUrl). */
const ADDRESS_IN_TEXT = /https?:\/\/[^\s"'<>)]+/g;

/** The address without user name, password, fragment and the values of query parameters that may carry a secret. */
export function redactUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return redactText(raw);
  }
  url.username = '';
  url.password = '';
  url.hash = '';
  const names = new Set<string>();
  url.searchParams.forEach((_value, name) => names.add(name));
  names.forEach((name) => {
    if (SENSITIVE_NAME.test(name)) url.searchParams.set(name, REMOVED);
  });
  return url.toString();
}

/**
 * A free text (an error, a console message, a page error, a step title, a relative address) by one rule that errs on the
 * safe side: from the first sensitive name followed by a separator (`token=`, `"password":`, `\"token\":`, `Auth: `,
 * `token => `, `X-Api-Key:`, also a Cookie or Authorization header) everything to the end of the text is replaced by
 * `[removed]`; the text before it stays, also inside an absolute address (`…/a?otp=[removed]`). An absolute address
 * entirely before it is redacted by name (redactUrl). Bearer and Basic tokens and JWTs are taken out too.
 */
export function redactText(text: string): string {
  const first = SENSITIVE_SEPARATOR.exec(text);
  const cut = first ? first.index + first[0].length : undefined;
  const stop = cut ?? text.length;
  let kept = '';
  let at = 0;
  for (const match of text.matchAll(ADDRESS_IN_TEXT)) {
    if (match.index >= stop) break;
    const end = match.index + match[0].length;
    // An address before the end is redacted by name; one the end cuts keeps its part before the end, without user
    // name and password (a sensitive name in it is what ends the text).
    const raw =
      end <= stop ? redactUrlInText(match[0]) : text.slice(match.index, stop).replace(/^([a-z]+:\/\/)[^/@\s]*@/i, '$1');
    kept += text.slice(at, match.index) + raw;
    at = Math.min(end, stop);
  }
  kept += text.slice(at, stop);
  if (cut !== undefined) kept += REMOVED;
  return kept
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, `$1 ${REMOVED}`)
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)?/g, REMOVED);
}

function redactUrlInText(raw: string): string {
  try {
    new URL(raw);
  } catch {
    return raw;
  }
  return redactUrl(raw);
}

/** The name of the attachment that carries the log of one test from fixtures/environment.ts to the reporter. */
export const ENVIRONMENT_LOG = 'environment-log';
/**
 * The start of the one stdout line a worker writes when it ends with requests refused after its last test (a final
 * afterAll): their request lines and texts, as JSON, for the reporter, which logs them and fails the run.
 */
export const REFUSED_AFTER_TESTS = 'environment-refused-after-tests ';
/**
 * A request that takes longer is marked `slow` in the log; the run does not fail on it. It is the default maximum
 * response time of docs/response-time-rule.md, read from the one place that defines it (scripts/test-runs/entries.js).
 */
export const SLOW_MS = defaultMaximum(fs.readFileSync(sourceFile('entries.js', 'scripts', 'test-runs'), 'utf8'));

export type LogRecord = { type: string } & Record<string, unknown>;

export interface RequestFields {
  /**
   * Who sent it: the browser, the `request` fixtures, Node's fetch in a test, the reporter (the versions), or the test
   * code itself past the guard (`node`: a connection, process or binding node-guard.cjs refused; no method, the target
   * as its address).
   */
  source: 'browser' | 'request' | 'fetch' | 'reporter' | 'node';
  method: string | null;
  url: string | null;
  status?: number | null;
  size?: number | null;
  start?: number | null;
  connect?: number | null;
  wait?: number | null;
  download?: number | null;
  total?: number | null;
  /** Who measured the times: the guard's own client, the browser, only the total around a call, or nobody. */
  timing: 'guard' | 'browser' | 'total-only' | 'none';
  outcome: 'finished' | 'failed' | 'aborted' | 'timed_out' | 'blocked' | 'unchecked' | 'unfinished' | 'held';
  reason?: string | null;
}

/** The keys every request line has, in this order. */
export const REQUEST_KEYS = [
  'type',
  'source',
  'method',
  'url',
  'status',
  'size',
  'start',
  'connect_ms',
  'wait_ms',
  'download_ms',
  'total_ms',
  'slow',
  'timing',
  'outcome',
  'reason',
];

function ms(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 10) / 10;
}

/**
 * Fulfils a routed browser request with the guard's answer (fixtures/environment.ts): `finished` with `reason`, or
 * `aborted` when the browser no longer waits for it (the page closed, the request was cancelled), which is logged and
 * never thrown. `ended` runs only for a fulfill the route took: the guard reports the request as ended with it
 * (requestEndedByGuard of network-quiet.ts), and a rejected fulfill has ended nothing. `route` is Playwright's Route;
 * only its fulfill is used.
 */
export async function fulfilOrAborted<Answer>(
  route: { fulfill: (answer: Answer) => Promise<void> },
  answer: Answer,
  reason: string | null,
  ended?: () => void,
): Promise<{ outcome: 'finished' | 'aborted'; reason: string | null }> {
  try {
    await route.fulfill(answer);
  } catch (error) {
    return { outcome: 'aborted', reason: `the browser no longer waited for the answer: ${(error as Error).message}` };
  }
  ended?.();
  return { outcome: 'finished', reason };
}

/**
 * Aborts a routed browser request (fixtures/environment.ts): true when the route took the abort, false when it
 * rejected it, which is never thrown. `ended` runs only for an abort the route took; after a rejected one nothing has
 * ended the request, so it is not reported as ended. `route` is Playwright's Route; only its abort is used.
 */
export async function abortOrRejected(
  route: { abort: (code?: string) => Promise<void> },
  code: string,
  ended?: () => void,
): Promise<boolean> {
  try {
    await route.abort(code);
  } catch {
    return false;
  }
  ended?.();
  return true;
}

/** One line per request: every key always present, a time nobody measured is null (never 0, never estimated). */
export function requestRecord(fields: RequestFields): LogRecord {
  const total = ms(fields.total);
  return {
    type: 'request',
    source: fields.source,
    method: fields.method,
    url: fields.url === null ? null : redactUrl(fields.url),
    status: fields.status ?? null,
    size: fields.size ?? null,
    start: fields.start ? new Date(fields.start).toISOString() : null,
    connect_ms: ms(fields.connect),
    wait_ms: ms(fields.wait),
    download_ms: ms(fields.download),
    total_ms: total,
    // Compared before rounding: 0.04 ms above SLOW_MS is slow although it is logged as SLOW_MS.
    slow: total === null ? null : (fields.total as number) > SLOW_MS,
    timing: fields.timing,
    outcome: fields.outcome,
    reason: fields.reason ? redactText(fields.reason) : null,
  };
}

/** A limit of the guard (fixtures/environment.ts) that ran out: its request is logged `timed_out`, not `failed`. */
export class GuardTimeout extends Error {}

/** The work's result, or a GuardTimeout with `message` after `limitMs`. */
export async function withLimit<T>(work: Promise<T>, limitMs: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new GuardTimeout(message)), limitMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * How far a routed browser request got in the guard before the guard could not answer it: when the route's handler
 * took it (epoch ms, read before the handler's first await), how long the handler ran until the failure, and what the
 * guard's own client (passOn in fixtures/environment.ts) had done by then.
 */
export interface UnansweredProgress {
  taken: number;
  ranMs: number;
  connected: boolean;
  sent: boolean;
  /** The status of the answer, once its headers arrived; null before. */
  status: number | null;
  /** The bytes of the answer's body that arrived before the failure. */
  bytes: number;
  /** The hop that failed: 0 for the request itself, n for the n-th redirect the guard followed. */
  hop?: number;
}

/**
 * How long the guard's own client (passOn in fixtures/environment.ts) and the reporter's version reads give an address
 * of a name before they try the next one (Node's `autoSelectFamilyAttemptTimeout`). Node puts no such limit on the
 * last address: that one waits as a browser does, for the kernel's resent SYNs (Linux 6.8: at 1, 2, 3, 4, 5 and 7 s),
 * until the request's own limit.
 *
 * On dev, connections to one of Cloudflare's two IPv4 addresses lose their SYNs now and then for seconds (why is not
 * proven) while the other answers at once. Node's default, 250 ms on the checker, cut both IPv4 attempts and failed
 * the request after about 510 ms (`AggregateError (code ETIMEDOUT)`, no connection open), because the last address
 * was an IPv6 one, which fails at once on a host without IPv6. With 8 s per address (DFXswiss/app#2629) a dev trial
 * had 20 connects of 8.03 s each: the first address cut at 8 s, the other answering at once. Now the IPv6 addresses
 * are left out where the host has no global IPv6 address (reachableAddresses, as a browser leaves them out where its
 * IPv6 probe fails), so dev's second IPv4 address is the last and waits, and the first gets 2 s: a single lost SYN is
 * sent again after 1 s within it, and an address that does not answer costs 2 s, not 8 s. A connection that does not
 * come never sends the request again.
 */
export const CONNECT_ATTEMPT_MS = 2_000;

/**
 * At most this many connections the guard's own client (passOn in fixtures/environment.ts) keeps open to one host
 * (host and port), as Chromium does over HTTP/1.1; a request beyond them waits for one of them to be free. With a new
 * connection per request a dev run opened about 1530 connections, up to 34 at once, and 9 to 33 of them lost their
 * SYNs for seconds.
 */
export const CONNECTIONS_PER_HOST = 6;

/**
 * How long a kept connection may stay unused before the guard's client closes it: shorter than the 5 s after which a
 * Node server closes an idle connection by default, so mostly the client closes it first.
 */
export const IDLE_CONNECTION_MS = 4_000;

/** The methods whose requests go out on a kept connection; every other request opens a new one (keepsConnection). */
const KEPT_METHODS = ['GET', 'HEAD', 'OPTIONS'];

/**
 * Whether the guard's client sends a request on a kept connection: a read (GET, HEAD, OPTIONS) that asks for no event
 * stream. A write opens a connection of its own, so it is never sent twice (only a read is sent once more when the
 * server had closed its kept connection, see passOn); an event stream opens one of its own, so it never holds a kept
 * connection for the guard's window while the page's other reads wait.
 */
export function keepsConnection(method: string, headers: Record<string, string>): boolean {
  if (!KEPT_METHODS.includes(method.toUpperCase())) return false;
  const accept = Object.entries(headers).find(([name]) => name.toLowerCase() === 'accept')?.[1] ?? '';
  return !accept.toLowerCase().includes('text/event-stream');
}

const usedSockets = new WeakSet<object>();

/**
 * Whether a request of the guard's client got a connection that an earlier request used, and marks it as used. Node's
 * `reusedSocket` is true only for a connection a request takes while it is idle, not for one a queued request (more
 * than CONNECTIONS_PER_HOST at once) gets as it is freed; this counts both.
 */
export function socketUsedBefore(socket: object): boolean {
  if (usedSockets.has(socket)) return true;
  usedSockets.add(socket);
  return false;
}

/**
 * Whether the answer to a request of the guard's client had begun: its headers were read (`status`), or any byte of
 * the answer came on the connection since the request got it (`answerBytes`, what the connection's `data` events gave,
 * after TLS), also part of a status line that never ended, as of a 503 the server closed in its headers. A request
 * whose answer had begun is never sent again.
 */
export function answerBegun(status: number | null, answerBytes: number): boolean {
  return status !== null || answerBytes > 0;
}

/** Node's codes of a connection the server closed. */
const CLOSED_CODES = ['ECONNRESET', 'EPIPE', 'ECONNABORTED'];

/**
 * Why a request of the guard's client may be sent once more on a new connection, or undefined: only when it went out
 * on a connection an earlier request used (`reused`, socketUsedBefore), no byte of an answer had come (answerBegun), and the error is the server's close of
 * that connection (CLOSED_CODES). A request on a new connection, a timeout and every other error are never sent again.
 */
export function keptConnectionClosed(reused: boolean, answerBegun: boolean, error: unknown): string | undefined {
  if (!reused || answerBegun) return undefined;
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return typeof code === 'string' && CLOSED_CODES.includes(code) ? `code ${code}` : undefined;
}

/** One address of a name lookup (dns.lookup with `all`). */
export interface LookupAddress {
  address: string;
  family: number;
}

/** One address of a network interface (os.networkInterfaces). */
export interface InterfaceAddress {
  address: string;
  family: string | number;
  internal: boolean;
}

/** Whether the host has an IPv6 address it can reach the internet with: not internal, not link-local (fe80::/10). */
export function hasGlobalIpv6(interfaces: Record<string, InterfaceAddress[] | undefined>): boolean {
  const global = (entry: InterfaceAddress): boolean =>
    (entry.family === 'IPv6' || entry.family === 6) && !entry.internal && !/^fe[89ab]/i.test(entry.address);
  return Object.values(interfaces).some((list) => (list ?? []).some(global));
}

/**
 * The addresses of a lookup the host can reach: without a global IPv6 address, the IPv6 ones are left out (the
 * loopback ::1 stays), unless nothing else is left. The order of the lookup stays.
 */
export function reachableAddresses(addresses: LookupAddress[], globalIpv6: boolean): LookupAddress[] {
  if (globalIpv6) return addresses;
  const kept = addresses.filter((entry) => entry.family !== 6 || entry.address === '::1');
  return kept.length > 0 ? kept : addresses;
}

let globalIpv6: boolean | undefined;

/**
 * The name lookup of the guard's own client and of the reporter's reads (the `lookup` option of http.request): Node's
 * own, with the addresses the host cannot reach left out (reachableAddresses), read once per process.
 */
export function guardLookup(
  hostname: string,
  options: dns.LookupOptions,
  callback: (error: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void,
): void {
  dns.lookup(hostname, options, (error, address, family) => {
    if (error || !Array.isArray(address)) {
      callback(error, address, family);
      return;
    }
    globalIpv6 ??= hasGlobalIpv6(os.networkInterfaces());
    callback(null, reachableAddresses(address, globalIpv6));
  });
}

/** At most this many errors of a cause chain are named in a line. */
const ERROR_CHAIN_LIMIT = 3;
/** At most this many attempts of an AggregateError are named in a line. */
const ERROR_ATTEMPT_LIMIT = 4;

/** One error alone: `<name>: <message> (code …, syscall …)`, the name left out for a plain Error. */
function oneError(error: Error): string {
  const { code, syscall } = error as Error & { code?: unknown; syscall?: unknown };
  const facts = [
    typeof code === 'string' || typeof code === 'number' ? `code ${code}` : null,
    typeof syscall === 'string' ? `syscall ${syscall}` : null,
  ].filter((fact): fact is string => fact !== null);
  const name = error.name && error.name !== 'Error' ? `${error.name}: ` : '';
  return `${name}${error.message || '(no message)'}${facts.length > 0 ? ` (${facts.join(', ')})` : ''}`;
}

/**
 * The message of an error with what Node adds to it: its `code` and `syscall` (for example `code ECONNRESET, syscall
 * read`), each attempt of an AggregateError (Node's connect to a name with several addresses, autoSelectFamily, fails
 * with one when no address connected in time: `[connect ETIMEDOUT 192.0.2.1:443 (code ETIMEDOUT, syscall connect) | …]`)
 * and the chain of its `cause`, so a line says which layer failed, not only `socket hang up` or `aborted`.
 */
export function errorDetail(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < ERROR_CHAIN_LIMIT && current !== undefined && current !== null; depth += 1) {
    if (!(current instanceof Error)) {
      parts.push(String(current));
      break;
    }
    const { errors, cause } = current as Error & { errors?: unknown; cause?: unknown };
    const attempts = Array.isArray(errors)
      ? ` [${errors
          .slice(0, ERROR_ATTEMPT_LIMIT)
          .map((attempt) => (attempt instanceof Error ? oneError(attempt) : String(attempt)))
          .join(' | ')}${errors.length > ERROR_ATTEMPT_LIMIT ? ` | ${errors.length - ERROR_ATTEMPT_LIMIT} more` : ''}]`
      : '';
    parts.push(`${oneError(current)}${attempts}`);
    current = cause;
  }
  return parts.join('; cause: ');
}

/** The part of the reason that says how far the request got (UnansweredProgress). */
function progressText(progress: UnansweredProgress): string {
  const answer =
    progress.status === null
      ? 'no answer had arrived'
      : `answer ${progress.status} had begun, ${progress.bytes} bytes of its body had arrived`;
  const hop = progress.hop ? ` at redirect ${progress.hop}` : '';
  return (
    `the guard took it at ${new Date(progress.taken).toISOString()} and failed it after ${Math.round(progress.ranMs)} ms${hop}: ` +
    `${progress.connected ? 'connection open' : 'no connection open'}, ${progress.sent ? 'request sent' : 'request not sent'}, ${answer}`
  );
}

/**
 * The line of a routed browser request the guard could not answer (no headers from the browser, or no complete answer
 * from the server within its limits), and the error the browser's request is aborted with: `timed_out` and `timedout`
 * for a limit of the guard (GuardTimeout), `failed` for every other error. The browser reports the abort `failed` as
 * `net::ERR_FAILED`, so this line is the only place that says why. The reason is the error with its code, system call
 * and causes (errorDetail); with `progress`, also when the guard took the request, how long it ran and how far it got,
 * and the line carries that start and that total (timing `total-only`).
 */
export function unansweredRecord(
  method: string,
  url: string,
  error: unknown,
  progress?: UnansweredProgress,
): { record: LogRecord; abort: 'timedout' | 'failed' } {
  const timedOut = error instanceof GuardTimeout;
  const detail = errorDetail(error);
  return {
    record: requestRecord({
      source: 'browser',
      method,
      url,
      status: progress?.status ?? null,
      size: progress && progress.status !== null ? progress.bytes : null,
      start: progress?.taken ?? null,
      total: progress?.ranMs ?? null,
      timing: progress ? 'total-only' : 'none',
      outcome: timedOut ? 'timed_out' : 'failed',
      reason: progress ? `${detail}; ${progressText(progress)}` : detail,
    }),
    abort: timedOut ? 'timedout' : 'failed',
  };
}

/** Why a request outside the allowed list of the run is refused. */
export function blockedReason(run: Pick<EnvironmentRun, 'name'>): string {
  return `not in the allowed requests of ${run.name} (e2e-stack/allowed-requests.json)`;
}

/**
 * The request headers that count as a credential (names in lower case): a session token (`authorization`,
 * `proxy-authorization`), a cookie, the KYC code of GET /v2/kyc (`x-kyc-code`) and an API key. The guard refuses every
 * redirect of a request that carries one of them. A new header that holds a credential is added here.
 */
export const CREDENTIAL_HEADERS: readonly string[] = [
  'authorization',
  'proxy-authorization',
  'cookie',
  'x-kyc-code',
  'x-api-key',
];

/**
 * Why the guard does not follow the redirect that answered a request with these headers, or undefined when it may: the
 * request carries a credential (CREDENTIAL_HEADERS). It names the headers, never their values. It stands after the
 * address of the request and a comma: a colon there could cut it from the log (redactText).
 */
export function credentialRedirect(status: number, headers: Record<string, string>): string | undefined {
  const carried = Object.keys(headers)
    .map((name) => name.toLowerCase())
    .filter((name) => CREDENTIAL_HEADERS.includes(name));
  if (carried.length === 0) return undefined;
  return (
    `answered with a redirect (status ${status}), and the request carries a credential (${carried.join(', ')}): the ` +
    'guard refuses every redirect of such a request and sent nothing further'
  );
}

/** What the guard says of a request it does not send: the reason alone, and the request with its reason. */
export interface Refusal {
  reason: string;
  text: string;
}

/**
 * Why the guard does not send a request, or undefined when it may leave; the one decision for pages, redirects, the
 * request fixtures and fetch. A request outside the list is refused. In a run that only reads (`readsOnly`: stg and prd)
 * a write is refused as well, also one its list names (ALLOWED_WRITES), unless it is `claimed`: the sign-in of the test
 * customer, which fixtures/test-customer.ts sends through sendClaimedWrite of fixtures/environment.ts. A page never
 * sends a claimed request.
 *
 * In that text a comma follows the address, not a colon: the log would cut the reason after a colon behind the
 * sensitive word in an address like /v1/auth/signIn (redactText).
 */
export function refusal(
  run: Pick<EnvironmentRun, 'name' | 'allowed' | 'requireHttps' | 'readsOnly'>,
  method: string,
  url: string,
  claimed = false,
): Refusal | undefined {
  const request = `${method} ${redactUrl(url)}`;
  if (!allowedEntry(run.allowed, method, url, run.requireHttps)) {
    const reason = blockedReason(run);
    return { reason, text: `${request}: ${reason}` };
  }
  if (run.readsOnly && !claimed && !REAL_ENVIRONMENT_METHODS.includes(method.toUpperCase())) {
    const reason =
      `a write, and a run on ${run.name} sends reads only: the one write its list may name is the claimed sign-in of ` +
      'the test customer, never one of a page or of another request';
    return { reason, text: `${request}, ${reason}` };
  }
  return undefined;
}

/** The parts of a Playwright request the line of an unchecked request reads. */
export interface UncheckedRequest {
  method(): string;
  url(): string;
  timing(): { startTime: number };
}

/**
 * The line of a request the browser sent without the guard's route (outcome `unchecked`), and the violation that fails
 * the run when the guard would have refused it (`refusal`; null for a request it would have sent). `start` is when the
 * browser announced it (Playwright's start time, epoch ms; null when it gave none) and `wait` how long it has waited
 * since, at `now`; the guard never answered it, so no first byte came from the guard.
 */
export function uncheckedRecord(
  request: UncheckedRequest,
  run: Pick<EnvironmentRun, 'name' | 'allowed' | 'requireHttps' | 'readsOnly'>,
  now: number,
): { record: LogRecord; violation: string | null } {
  const method = request.method();
  const url = request.url();
  const refused = refusal(run, method, url);
  const offList = refused?.reason === blockedReason(run);
  const why = refused ? `, ${offList ? 'to an address ' : ''}${refused.reason}` : '';
  const announced = request.timing().startTime;
  const start = announced > 0 ? announced : null;
  return {
    record: requestRecord({
      source: 'browser',
      method,
      url,
      start,
      wait: start === null ? null : now - start,
      timing: 'none',
      outcome: 'unchecked',
      reason: `the browser sent it without the guard's route${why}`,
    }),
    violation: refused ? `unchecked ${method} ${redactUrl(url)}` : null,
  };
}

/** Why a request the browser announced as its context closed is `held` (RouteWatch in fixtures/run-wallet.ts). */
export const HELD_REASON =
  'announced after Playwright began to close the context, which then runs no route handler and holds every new ' +
  'request: never sent';

/**
 * The line of a request the browser announced only after Playwright began to close its context (outcome `held`, no
 * failure, no violation): Playwright held it and the browser never sent it. `start` and `wait` as in uncheckedRecord.
 */
export function heldRecord(request: UncheckedRequest, now: number): LogRecord {
  const announced = request.timing().startTime;
  const start = announced > 0 ? announced : null;
  return requestRecord({
    source: 'browser',
    method: request.method(),
    url: request.url(),
    start,
    wait: start === null ? null : now - start,
    timing: 'none',
    outcome: 'held',
    reason: HELD_REASON,
  });
}

/**
 * Checks the log of one test as fixtures/environment.ts writes it: a `guard` line first, a `complete` line last that
 * counts the lines between, and every request line with all its keys. Returns what is wrong (empty when complete).
 */
export function checkTestLog(text: string | undefined): { records: LogRecord[]; problems: string[] } {
  if (text === undefined) return { records: [], problems: ['no log of the request guard'] };
  const problems: string[] = [];
  const records: LogRecord[] = [];
  const lines = text.split('\n').filter((line) => line !== '');
  for (const [index, line] of lines.entries()) {
    try {
      const parsed = JSON.parse(line) as unknown;
      if (!isRecord(parsed) || typeof parsed.type !== 'string') problems.push(`line ${index + 1} has no type`);
      else records.push(parsed as LogRecord);
    } catch {
      problems.push(`line ${index + 1} is no JSON`);
    }
  }
  if (records[0]?.type !== 'guard') problems.push('the log does not start with the guard line');
  const last = records[records.length - 1];
  if (last?.type !== 'complete') problems.push('the log does not end with its complete line');
  else if (last.records !== records.length - 2)
    problems.push(`the complete line counts ${String(last.records)} lines, the log has ${records.length - 2}`);
  for (const record of records) {
    if (record.type !== 'request') continue;
    const keys = Object.keys(record).join(',');
    if (keys !== REQUEST_KEYS.join(','))
      problems.push(`a request line has the keys ${keys}, not ${REQUEST_KEYS.join(',')}`);
  }
  return { records: records.slice(1, -1), problems };
}

// ---------------------------------------------------------------------------------------------------------------------
// The environments and the run
// ---------------------------------------------------------------------------------------------------------------------

export interface EnvironmentAddresses {
  appUrl: string;
  apiUrl: string;
}

/**
 * The app and API address of dev, stg and prd, as scripts/build.sh builds the app for them (its blocks with
 * FEATURE_ENV dev, stg and prd); the one place they are versioned. Throws when one is missing or not HTTPS.
 */
export function environmentAddresses(buildScript: string): Record<RealEnvironment, EnvironmentAddresses> {
  const result = {} as Record<RealEnvironment, EnvironmentAddresses>;
  const block = /^\s*[a-z|*]+\)\s*\n((?:\s*[A-Z_]+="[^"]*"\s*\n)+)\s*;;/gm;
  for (const match of buildScript.matchAll(block)) {
    const values = Object.fromEntries([...match[1].matchAll(/([A-Z_]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    const feature = values.FEATURE_ENV;
    if (feature && isRealEnvironment(feature)) result[feature] = { appUrl: values.PUBLIC_URL, apiUrl: values.API_URL };
  }
  for (const environment of REAL_ENVIRONMENTS) {
    const found = result[environment];
    if (
      !found ||
      !/^https:\/\/[a-z0-9.-]+$/.test(found.appUrl ?? '') ||
      !/^https:\/\/[a-z0-9.-]+$/.test(found.apiUrl ?? '')
    ) {
      throw new Error(`scripts/build.sh has no HTTPS PUBLIC_URL and API_URL for FEATURE_ENV="${environment}"`);
    }
  }
  return result;
}

/** A file of the app's scripts: in the tests container's copy of the source, or in this checkout. */
function sourceFile(name: string, ...folders: string[]): string {
  const candidates = [`/work/app-source/${name}`, path.join(HARNESS_DIR, '..', ...folders, name)];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error(`${[...folders, name].join('/')} not found (looked in ${candidates.join(', ')})`);
  return found;
}

/** scripts/build.sh of the app. */
export function buildScriptFile(): string {
  return sourceFile('build.sh', 'scripts');
}

/** The default maximum response time in milliseconds out of the text of scripts/test-runs/entries.js. */
export function defaultMaximum(entriesScript: string): number {
  const found = /^const DEFAULT_MAX_MS = (\d+);$/m.exec(entriesScript);
  if (!found) throw new Error('scripts/test-runs/entries.js has no line "const DEFAULT_MAX_MS = <milliseconds>;"');
  return Number(found[1]);
}

export interface EnvironmentRun {
  /** dev, stg, prd, or the name of a test-only configuration. */
  name: string;
  /** True for dev, stg and prd (the versioned files); false for a test-only configuration. */
  versioned: boolean;
  appUrl: string;
  apiUrl: string;
  /** The switch set of src/config/features the environment's build uses. */
  switchSet: string;
  specsDir: string;
  specs: string[];
  allowed: AllowedRequest[];
  /**
   * True for stg and prd, whose lists take reads only: a write leaves only as the claimed sign-in of the test customer,
   * never from a page (`refusal`). False for dev (WRITING_ENVIRONMENTS) and, unless it says so, for a test-only
   * configuration.
   */
  readsOnly: boolean;
  requireHttps: boolean;
  /** The output directory of the environment; each run writes into one of its own below it (runOutputDir of run-wallet.ts). */
  outputDir: string;
  /**
   * How long the whole run may take before Playwright stops it (globalTimeout of playwright.environments.config.ts):
   * RUN_LIMIT_MS for dev, stg and prd. A test-only configuration has none unless it names one, to prove the limit.
   */
  runLimitMs?: number;
  /**
   * How long the end of a test waits for its requests still running (fixtures/environment.ts); only a test-only
   * configuration sets it, to prove the `unfinished` line without waiting the full time.
   */
  settleLimitMs?: number;
  /**
   * How long the guard's own client waits for a complete answer of a request it sends (fixtures/environment.ts, passOn:
   * both its idle limit and its limit for the whole request); only a test-only configuration sets it, to prove the
   * `timed_out` line of an answer that keeps trickling without waiting the full time.
   */
  requestLimitMs?: number;
  /**
   * Reads the guard answers itself with an empty 200 and never sends (fixtures/environment.ts). Only a test-only
   * configuration names any: the run of a shared spec file in the test stack (shared-run-mode.spec.ts), whose network
   * has no route to the hosts outside it, as fixtures/external-hosts.ts answers them in `ci`. Empty for dev, stg, prd.
   */
  answered: AllowedRequest[];
}

/**
 * How long a run on dev, stg or prd may take as a whole: the live check starts one every 300 s. The end of the test the
 * limit stops comes on top, at most STOPPED_TEST_MS, so the run is over before the next one starts.
 */
export const RUN_LIMIT_MS = 200_000;

/** How long the reporter waits for the end of the test a run's limit stopped: its clean-up and its request log. */
export const STOPPED_TEST_MS = 60_000;

/** How long the output directory of a run is kept after its start: far longer than a run can take. */
export const RUN_OUTPUT_KEPT_MS = 60 * 60 * 1000;

/**
 * Removes below `base` the output directories of runs that started more than RUN_OUTPUT_KEPT_MS ago, so no run that is
 * still under way loses its own. Whatever is not named after a run stays. Two runs may remove the same directory at once:
 * a removal that fails is left to the next run and never fails this one.
 */
export function removeOldRunOutputs(base: string, now = Date.now()): void {
  if (!fs.existsSync(base)) return;
  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    const start = entry.isDirectory() ? runIdStart(entry.name) : undefined;
    if (start === undefined || now - start <= RUN_OUTPUT_KEPT_MS) continue;
    try {
      fs.rmSync(path.join(base, entry.name), { recursive: true, force: true });
    } catch {
      // The next run tries again.
    }
  }
}

export const MISSING_ENVIRONMENT =
  'No environment named. Set E2E_RUN_ENVIRONMENT to dev, stg or prd; there is no default environment.';

interface TestOnlyConfiguration {
  name: string;
  appUrl: string;
  apiUrl: string;
  switchSet: string;
  specsDir: string;
  specs: Record<string, boolean>;
  allowedRequests: unknown;
  readsOnly?: unknown;
  outputDir: string;
  runLimitMs?: unknown;
  settleLimitMs?: unknown;
  requestLimitMs?: unknown;
  answeredByGuard?: unknown;
}

function isLoopbackUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const url = new URL(raw);
    return (
      url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && url.pathname === '/'
    );
  } catch {
    return false;
  }
}

/**
 * A test-only configuration (E2E_ENVIRONMENT_TEST_CONFIG, a JSON file), so the run mode, the request guard and the
 * log can be proven against a local stand-in. It can never be one of the versioned environments: its name is none of
 * ci, dev, stg and prd, and its addresses are loopback addresses only.
 */
function loadTestOnlyConfiguration(file: string, name: string): EnvironmentRun {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`The test-only configuration ${file} cannot be read: ${(error as Error).message}`);
  }
  const config = parsed as Partial<TestOnlyConfiguration>;
  const errors: string[] = [];
  if (!isRecord(parsed)) errors.push('it must be an object');
  if (config.name !== name) errors.push(`its name must be ${JSON.stringify(name)} (E2E_RUN_ENVIRONMENT)`);
  if (!isLoopbackUrl(config.appUrl) || !isLoopbackUrl(config.apiUrl))
    errors.push('appUrl and apiUrl must be http addresses of 127.0.0.1 or localhost');
  if (typeof config.switchSet !== 'string') errors.push('switchSet must name a file of src/config/features');
  if (typeof config.specsDir !== 'string' || !path.isAbsolute(config.specsDir) || !fs.existsSync(config.specsDir)) {
    errors.push('specsDir must be an existing absolute directory');
  }
  if (!isRecord(config.specs) || Object.values(config.specs).some((value) => typeof value !== 'boolean')) {
    errors.push('specs must map file names to true or false');
  }
  if (typeof config.outputDir !== 'string' || !path.isAbsolute(config.outputDir))
    errors.push('outputDir must be an absolute directory');
  const isLimit = (value: unknown): boolean =>
    value === undefined || (Number.isInteger(value) && (value as number) > 0 && (value as number) <= 60_000);
  const runLimit = config.runLimitMs;
  if (!isLimit(runLimit)) errors.push('runLimitMs must be a whole number of milliseconds from 1 to 60000');
  const settle = config.settleLimitMs;
  if (!isLimit(settle)) errors.push('settleLimitMs must be a whole number of milliseconds from 1 to 60000');
  const requestLimit = config.requestLimitMs;
  if (!isLimit(requestLimit)) errors.push('requestLimitMs must be a whole number of milliseconds from 1 to 60000');
  const readsOnly = config.readsOnly ?? false;
  if (typeof readsOnly !== 'boolean') errors.push('readsOnly must be true or false');
  const allowed = checkAllowedList(config.allowedRequests, 'allowedRequests');
  errors.push(...allowed.errors);
  for (const entry of allowed.list) {
    if (!['127.0.0.1', 'localhost'].includes(entry.host.replace(/:\d+$/, '')))
      errors.push(`allowedRequests may name loopback hosts only (${entry.host})`);
  }
  // Reads only: the guard answers them itself, so nothing leaves; a write is never answered in place of a server.
  const answered = checkAllowedList(config.answeredByGuard ?? [], 'answeredByGuard', true);
  errors.push(...answered.errors);
  if (errors.length > 0)
    throw new Error(`The test-only configuration ${file} is not correct:\n- ${errors.join('\n- ')}`);
  const specs = Object.entries(config.specs as Record<string, boolean>)
    .filter(([, on]) => on)
    .map(([spec]) => spec)
    .sort();
  return {
    name,
    versioned: false,
    appUrl: (config.appUrl as string).replace(/\/$/, ''),
    apiUrl: (config.apiUrl as string).replace(/\/$/, ''),
    switchSet: config.switchSet as string,
    specsDir: config.specsDir as string,
    specs,
    allowed: allowed.list,
    readsOnly: readsOnly === true,
    requireHttps: false,
    outputDir: config.outputDir as string,
    ...(runLimit === undefined ? {} : { runLimitMs: runLimit as number }),
    ...(settle === undefined ? {} : { settleLimitMs: settle as number }),
    ...(requestLimit === undefined ? {} : { requestLimitMs: requestLimit as number }),
    answered: answered.list,
  };
}

/**
 * The run of playwright.environments.config.ts, from E2E_RUN_ENVIRONMENT: dev, stg or prd with the versioned files,
 * or the name of a test-only configuration (E2E_ENVIRONMENT_TEST_CONFIG). A missing or unknown name stops the run.
 */
export function resolveEnvironmentRun(env: NodeJS.ProcessEnv): EnvironmentRun {
  const name = env.E2E_RUN_ENVIRONMENT;
  const testConfig = env.E2E_ENVIRONMENT_TEST_CONFIG;
  if (name === undefined || name.trim() === '') throw new Error(MISSING_ENVIRONMENT);
  if (isRealEnvironment(name)) {
    if (testConfig) throw new Error(`A test-only configuration (E2E_ENVIRONMENT_TEST_CONFIG) never runs as ${name}.`);
    const addresses = environmentAddresses(fs.readFileSync(buildScriptFile(), 'utf8'))[name];
    return {
      name,
      versioned: true,
      appUrl: addresses.appUrl,
      apiUrl: addresses.apiUrl,
      switchSet: name,
      specsDir: SPECS_DIR,
      // A spec file without its line is ci only, so never selected here (playwright.environments.config.ts names it).
      specs: selectedSpecs(loadRunTestEnvironments().entries, name),
      allowed: loadAllowedRequests()[name],
      readsOnly: !WRITING_ENVIRONMENTS.includes(name),
      requireHttps: true,
      outputDir: path.join(HARNESS_DIR, 'environment-results', name),
      runLimitMs: RUN_LIMIT_MS,
      // A running system: every request is sent and answered by that system, nothing by the guard.
      answered: [],
    };
  }
  if (name === 'ci') {
    throw new Error(
      'ci is the run in the Docker test stack (playwright.config.ts, npm run e2e:stack); this configuration runs dev, stg or prd only.',
    );
  }
  if (!testConfig) throw new Error(`Unknown environment ${JSON.stringify(name)}. Name dev, stg or prd.`);
  return loadTestOnlyConfiguration(testConfig, name);
}
