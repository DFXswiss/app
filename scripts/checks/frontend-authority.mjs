// Keeps the app on its side of the authority boundary (CONTRIBUTING.md, "The app holds no authority"): roles,
// entitlements, authorization, business switches the server also holds, fees, limits, eligibility, transaction and
// compliance policy, secrets and server orchestration belong to DFXswiss/backend or DFXswiss/front-api, which decide
// and enforce every action; the app renders the capabilities the API returns and fails closed.
//
// The check finds the code shapes in which that authority shows up in a browser app:
//
// - client-role-check: a role of the session is compared or listed (`UserRole.X`, `role === '...'`,
//   `roles.includes(session.role)`);
// - switch-gated-authority: a file that checks roles also reads a feature switch (`FeatureFlags.x`), so a switch of
//   the app decides who may do what (#2184);
// - authority-switch-name: a feature switch in src/config/feature-flags.ts whose name says it grants a role, access,
//   a permission, an entitlement or eligibility;
// - kyc-level-threshold: the KYC level (`kycLevel`, `kyc.level`) is compared (ordered or equal, not with null or
//   undefined), or a numeric constant names a KYC level;
// - error-text-control-flow: control flow on the text of an error message instead of a typed error code;
// - fee-or-limit-constant: a numeric constant named for a fee or an amount limit, a fee or limit policy of the client;
// - secret-in-bundle: an environment variable of the build that names a secret, or a private key, in browser code.
//
// What existed when the check was introduced is debt, listed in scripts/checks/frontend-authority-debt.json per file,
// rule and matched text with its count. The list must match the findings exactly: a finding above its count fails, and
// a count above the findings fails as well, so a removal lowers the entry in the same pull request. With
// `--base-ref <ref>` the list is also compared with the list of that commit (the base of the pull request), and every
// added file, rule, text or higher count fails: the list only shrinks. Tests (src/__tests__/, *.test.*, *.spec.*),
// mocks, test fixtures (src/__fixtures__/, the stand-ins for server answers in tests), declaration files and comments
// are not scanned.
//
// The PR workflow runs it in the lint job: node scripts/checks/frontend-authority.mjs [--base-ref FETCH_HEAD]

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SOURCE_DIR = 'src';
export const FEATURE_FLAGS_FILE = 'src/config/feature-flags.ts';
export const DEBT_FILE = 'scripts/checks/frontend-authority-debt.json';

export const RULES = {
  'client-role-check':
    'a role check in the app; render a capability of the API (DFXswiss/backend docs/api-capability-design.md) instead',
  'switch-gated-authority':
    'a feature switch of the app decides a role or access (#2184); the API decides and returns the capability',
  'authority-switch-name':
    'a feature switch that grants a role, access, a permission or eligibility; such a switch belongs to the API',
  'kyc-level-threshold': 'a KYC level threshold in the app; the API returns the capability or the missing prerequisite',
  'error-text-control-flow': 'control flow on an error text; the API returns a typed error code that the app maps',
  'fee-or-limit-constant': 'a fee or limit policy in the app; the API returns fees and limits, the app shows them',
  'secret-in-bundle': 'a secret in browser code; secrets stay on the server or in the device keystore',
};

const SOURCE_PATTERNS = {
  'client-role-check': [
    /\bUserRole\.[A-Za-z_]+/g,
    /\brole\s*[!=]==?\s*['"`][^'"`]*['"`]/g,
    /['"`][^'"`\n]*['"`]\s*[!=]==?\s*[\w?.]*\brole\b/g,
    /\.includes\(\s*[\w?.]*\brole\b(?:\s+as\s+\w+|\s*\?\?\s*(?:'[^'\n]*'|"[^"\n]*"))?\s*\)/g,
  ],
  'kyc-level-threshold': [
    // The level, optionally with a non-null assertion, a cast (`as number`), a default (`?? 0`, `|| 0`) and closing
    // parentheses, before the operator.
    /\b(?:kycLevel|kyc\??\.level)!?(?:\s+as\s+\w+)?(?:\s*(?:\?\?|\|\|)\s*(?:[\w.]+|'[^'\n]*'|"[^"\n]*"))?(?:\s*\))*\s*(?:>=|<=|[!=]==?|>|<)\s*(?!(?:null|undefined)\b)[\w?.[\]]+/g,
    // The mirrored form, optionally with opening parentheses or `Number(` before the level. An operand that closes a
    // type argument list (`useState<number>(kycLevel)`, `Map<string, number>(…)`) is no comparison: such a list opens
    // with `<` directly after a name and holds only names, commas and single `|` on one line, never `||`. Blanks stand
    // only next to a separator; a run of separators is one block that a name follows, so no text matches in two ways
    // (no exponential backtracking).
    /(?<![\w?.[\]])(?<!\w<[\w.[\]]*(?:[ \t]*(?:,|\|(?!\|))(?:[ \t]*(?:,|\|(?!\|)))*[ \t]*[\w.[\]]+)*(?:[ \t]*(?:,|\|(?!\|))(?:[ \t]*(?:,|\|(?!\|)))*[ \t]*)?)(?!(?:null|undefined)\b)[\w?.[\]]+\s*(?:>=|<=|[!=]==?|(?<![=-])>|<)\s*(?:\(\s*|Number\(\s*)*[\w?.]*\b(?:kycLevel|kyc\??\.level)\b/g,
    /\b(?:const|let|var)\s+(?<key>[A-Z0-9_]*KYC_LEVEL[A-Z0-9_]*)\s*(?::\s*number\s*)?=\s*\d/g,
  ],
  'error-text-control-flow': [
    /\.message\??\.(?:includes|startsWith|endsWith|match)\(\s*(?:'[^'\n]*'|"[^"\n]*"|`[^`]*`|[\w.]+)/g,
    /(?<!typeof\s+(?:[\w?.]*|\([^()\n]*\)\??))\.message\s*[!=]==?\s*(?:'[^'\n]*'|"[^"\n]*"|`[^`]*`|[A-Z][A-Z0-9_]*\b)/g,
  ],
  'fee-or-limit-constant': [/\b(?:const|let|var)\s+(?<key>[A-Z][A-Z0-9_]*)\s*(?::\s*number\s*)?=\s*-?\.?\d/g],
  'secret-in-bundle': [
    /\bREACT_APP_[A-Z0-9_]*(?:SECRET|PRIVATE|PASSWORD|TOKEN|API_?KEY|CREDENTIAL)[A-Z0-9_]*/g,
    /-{5}BEGIN [A-Z ]*PRIVATE KEY-{5}/g,
  ],
};

/**
 * Whether the name of a numeric constant says it holds a fee or an amount limit: a word FEE or FEES, or a word AMOUNT
 * or VOLUME with MIN, MAX, MINIMUM, MAXIMUM or LIMIT. A technical limit (a retry count, a poll limit) is no finding.
 */
export function isPolicyName(name) {
  const words = new Set(name.split('_'));
  if (words.has('FEE') || words.has('FEES')) return true;
  const amount = words.has('AMOUNT') || words.has('VOLUME');
  return amount && ['MIN', 'MAX', 'MINIMUM', 'MAXIMUM', 'LIMIT'].some((word) => words.has(word));
}

const KEY_FILTERS = { 'fee-or-limit-constant': isPolicyName };

const SWITCH_READ = /\bFeatureFlags\.([A-Za-z]\w*)/g;

const AUTHORITY_WORDS = new Set([
  'role',
  'roles',
  'access',
  'permission',
  'permissions',
  'privilege',
  'privileges',
  'privileged',
  'entitlement',
  'entitlements',
  'entitled',
  'authorization',
  'authorisation',
  'authorized',
  'authorised',
  'eligible',
  'eligibility',
  'admin',
  'allow',
  'allowed',
  'grant',
  'granted',
]);

/**
 * Replaces the comments of a JavaScript or TypeScript text with spaces, keeping every line break and every string,
 * so a finding keeps its line number and a comment that names a rule's shape is no finding.
 */
export function stripComments(text) {
  let out = '';
  let state = 'code';
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (state === 'code') {
      if (char === '/' && next === '/') state = 'line';
      else if (char === '/' && next === '*') {
        state = 'block';
        out += ' ';
        index += 1;
      } else if (char === "'" || char === '"' || char === '`') state = char;
      out += state === 'line' ? ' ' : char;
    } else if (state === 'line') {
      if (char === '\n') state = 'code';
      out += char === '\n' ? '\n' : ' ';
    } else if (state === 'block') {
      if (char === '*' && next === '/') {
        state = 'code';
        out += '  ';
        index += 1;
      } else out += char === '\n' ? '\n' : ' ';
    } else {
      if (char === '\\') {
        out += char + (next ?? '');
        index += 1;
        continue;
      }
      if (char === state || (char === '\n' && state !== '`')) state = 'code';
      out += char;
    }
  }
  return out;
}

function lineOf(text, offset) {
  let line = 1;
  for (let index = 0; index < offset; index += 1) if (text[index] === '\n') line += 1;
  return line;
}

const normalize = (snippet) => snippet.replace(/\s+/g, ' ').trim();

/** The findings of one source file: [{file, rule, key, line}], in the order of the rules and the text. */
export function scanSource(file, text) {
  const code = stripComments(text);
  const findings = [];
  for (const [rule, patterns] of Object.entries(SOURCE_PATTERNS)) {
    const keep = KEY_FILTERS[rule] ?? (() => true);
    for (const pattern of patterns) {
      for (const match of code.matchAll(pattern)) {
        const key = normalize(match.groups?.key ?? match[0]);
        if (keep(key)) findings.push({ file, rule, key, line: lineOf(code, match.index) });
      }
    }
  }
  if (findings.some((finding) => finding.rule === 'client-role-check')) {
    for (const match of code.matchAll(SWITCH_READ))
      findings.push({ file, rule: 'switch-gated-authority', key: match[0], line: lineOf(code, match.index) });
  }
  return findings;
}

/** The lower-case words of a camelCase or snake_case name. */
export function nameWords(name) {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_]+/)
    .map((word) => word.toLowerCase());
}

/** The feature switches of FEATURE_FLAG_NAMES whose name says they grant authority. */
export function scanFeatureNames(file, text) {
  const code = stripComments(text);
  const start = code.indexOf('FEATURE_FLAG_NAMES = [');
  if (start < 0) return [{ file, rule: 'authority-switch-name', key: 'FEATURE_FLAG_NAMES not found', line: 1 }];
  const end = code.indexOf(']', start);
  const findings = [];
  for (const match of code.slice(start, end).matchAll(/'([A-Za-z]\w*)'/g)) {
    if (nameWords(match[1]).some((word) => AUTHORITY_WORDS.has(word)))
      findings.push({ file, rule: 'authority-switch-name', key: match[1], line: lineOf(code, start + match.index) });
  }
  return findings;
}

/** Whether a path below the repository root is browser source this check scans. */
export function isScanned(relative) {
  const file = relative.split(path.sep).join('/');
  if (!file.startsWith(`${SOURCE_DIR}/`) || !/\.(?:[cm]?[jt]sx?)$/.test(file)) return false;
  if (/\.d\.ts$|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)) return false;
  return !/(?:^|\/)(?:__tests__|__mocks__|__fixtures__)\//.test(file) && file !== `${SOURCE_DIR}/setupTests.ts`;
}

/** Every file below a directory, as paths relative to the root with forward slashes, sorted. */
export function listFiles(root, directory) {
  const files = [];
  for (const entry of fs.readdirSync(path.join(root, directory), { withFileTypes: true })) {
    const relative = `${directory}/${entry.name}`;
    if (entry.isDirectory()) files.push(...listFiles(root, relative));
    else files.push(relative);
  }
  return files.sort();
}

/** The findings of the repository below root. */
export function collectFindings(root) {
  const findings = [];
  const files = listFiles(root, SOURCE_DIR).filter(isScanned);
  for (const file of files) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    findings.push(...scanSource(file, text));
    if (file === FEATURE_FLAGS_FILE) findings.push(...scanFeatureNames(file, text));
  }
  // Fail closed: without the file of the switch names the rule authority-switch-name would go silent.
  if (!files.includes(FEATURE_FLAGS_FILE))
    findings.push({
      file: FEATURE_FLAGS_FILE,
      rule: 'authority-switch-name',
      key: 'FEATURE_FLAG_NAMES not found',
      line: 1,
    });
  return findings;
}

/** {file: {rule: {key: count}}} of the findings. */
export function tally(findings) {
  const counts = {};
  for (const { file, rule, key } of findings) {
    counts[file] ??= {};
    counts[file][rule] ??= {};
    counts[file][rule][key] = (counts[file][rule][key] ?? 0) + 1;
  }
  return counts;
}

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The problems of the shape of the debt list: {debt: {file: {rule: {key: positive integer}}}}. */
export function checkDebtShape(list) {
  if (!isPlainObject(list) || !isPlainObject(list.debt)) return ['the debt list has no object "debt"'];
  const problems = [];
  for (const [file, rules] of Object.entries(list.debt)) {
    if (!isPlainObject(rules)) {
      problems.push(`${file}: the entry is not an object of rules`);
      continue;
    }
    for (const [rule, keys] of Object.entries(rules)) {
      if (!(rule in RULES)) problems.push(`${file}: unknown rule "${rule}"`);
      else if (!isPlainObject(keys)) problems.push(`${file}: ${rule} is not an object of counts`);
      else
        for (const [key, count] of Object.entries(keys))
          if (!Number.isInteger(count) || count < 1) problems.push(`${file}: ${rule} "${key}" has no positive count`);
    }
  }
  return problems;
}

/** Compares the findings with the debt; one line per problem, an empty list when they match. */
export function compare(findings, debt) {
  const found = tally(findings);
  const problems = [];
  const files = [...new Set([...Object.keys(found), ...Object.keys(debt)])].sort();
  for (const file of files) {
    const rules = [...new Set([...Object.keys(found[file] ?? {}), ...Object.keys(debt[file] ?? {})])].sort();
    for (const rule of rules) {
      const have = found[file]?.[rule] ?? {};
      const owed = debt[file]?.[rule] ?? {};
      for (const key of [...new Set([...Object.keys(have), ...Object.keys(owed)])].sort()) {
        const count = have[key] ?? 0;
        const allowed = owed[key] ?? 0;
        if (count > allowed) {
          const lines = findings
            .filter((finding) => finding.file === file && finding.rule === rule && finding.key === key)
            .map((finding) => finding.line)
            .join(', ');
          problems.push(`new: ${file}:${lines} ${rule} "${key}" (${count}, debt ${allowed}) - ${RULES[rule]}`);
        } else if (count < allowed) {
          problems.push(
            `paid: ${file} ${rule} "${key}" is found ${count} times; lower its debt from ${allowed} to ${count}`,
          );
        }
      }
    }
  }
  return problems;
}

/** Reads the debt list, or reports why it cannot. */
export function readDebt(root) {
  const file = path.join(root, DEBT_FILE);
  let list;
  try {
    list = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (cause) {
    return { debt: {}, problems: [`${DEBT_FILE} cannot be read: ${cause.message}`] };
  }
  const problems = checkDebtShape(list);
  return { debt: problems.length === 0 ? list.debt : {}, problems };
}

/**
 * Reads the debt list of a commit with git: {debt, problems}. debt is null when the commit has no list yet (the pull
 * request that introduces it). A commit that cannot be read, or a list of it that is no valid list, is a problem.
 */
export function readBaseDebt(root, ref) {
  const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  } catch {
    return { debt: null, problems: [`the base ${ref} is no commit of this repository`] };
  }
  let text;
  try {
    text = git(['show', `${ref}:${DEBT_FILE}`]);
  } catch {
    return { debt: null, problems: [] };
  }
  let list;
  try {
    list = JSON.parse(text);
  } catch (cause) {
    return { debt: null, problems: [`${DEBT_FILE} of the base ${ref} is no valid JSON: ${cause.message}`] };
  }
  const problems = checkDebtShape(list).map((problem) => `the base ${ref}: ${problem}`);
  return { debt: problems.length === 0 ? list.debt : null, problems };
}

/** Every file, rule, text or count of the debt list above the base's list: the list only shrinks. */
export function growth(baseDebt, debt) {
  const problems = [];
  for (const [file, rules] of Object.entries(debt))
    for (const [rule, keys] of Object.entries(rules))
      for (const [key, count] of Object.entries(keys)) {
        const before = baseDebt[file]?.[rule]?.[key] ?? 0;
        if (count > before)
          problems.push(`grown: ${file} ${rule} "${key}" has debt ${count}, the base ${before}; the list only shrinks`);
      }
  return problems;
}

/** The options of the command line: none, or --base-ref <ref>. */
export function parseArgs(args) {
  if (args.length === 0) return {};
  if (args.length === 2 && args[0] === '--base-ref' && args[1] !== '') return { baseRef: args[1] };
  throw new Error(`usage: node ${DEBT_FILE.replace('-debt.json', '.mjs')} [--base-ref <commit>]`);
}

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function main({ root = REPO_ROOT, log = console.log, error = console.error, baseRef } = {}) {
  const { debt, problems: debtProblems } = readDebt(root);
  const findings = collectFindings(root);
  const problems = debtProblems.length > 0 ? debtProblems : compare(findings, debt);
  if (baseRef !== undefined) {
    const base = readBaseDebt(root, baseRef);
    if (base.problems.length > 0) problems.push(...base.problems);
    else if (base.debt === null) log(`The base ${baseRef} has no ${DEBT_FILE} yet; its growth is not compared.`);
    else problems.push(...growth(base.debt, debt));
  }
  if (problems.length > 0) {
    error(`The frontend authority boundary is broken (${problems.length}):`);
    for (const problem of problems) error(`  - ${problem}`);
    error('See CONTRIBUTING.md, "The app holds no authority". The debt list only shrinks; never add to it.');
    return 1;
  }
  log(`Frontend authority boundary holds: no new finding; ${findings.length} findings of known debt in ${DEBT_FILE}.`);
  return 0;
}

/** Runs main() only when this file is the entry point, and sets the exit code. */
export function runEntry(moduleUrl, argvPath, run = main, processRef = process) {
  if (!argvPath || moduleUrl !== pathToFileURL(path.resolve(argvPath)).href) return null;
  const code = run(parseArgs(processRef.argv?.slice(2) ?? []));
  processRef.exitCode = code;
  return code;
}

runEntry(import.meta.url, process.argv[1]);
