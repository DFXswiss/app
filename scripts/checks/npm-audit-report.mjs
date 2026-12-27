// Turns the JSON report of `npm audit` into the security section of the PR review bot
// (.github/workflows/pr-review-bot.yml), so high and critical findings show in the comment on the
// pull request it runs for instead of only being counted.
//
// - A package counts as high (critical) when it has an advisory of that severity, or depends on a
//   package that has one, never above the severity npm gives it: the way `npm audit` counts.
// - An advisory accepted as an exception in .github/npm-audit-exceptions.json (one entry per package
//   and advisory, with the package's install paths it was accepted for, whether it was accepted in
//   the `dependencies` tree, the reason and the decision) does not count. It counts again, and the
//   section says why, when the package gains an install path the entry does not list, or when an
//   entry accepted for dev tooling only finds the advisory in `npm audit --omit=dev` (or cannot
//   check it because that report is unusable).
// - The section names every exception it applied and every exception that matches no finding.
// - An exceptions file that does not fit the contract is reported, and none of its entries applies.
//
// The review bot runs it after `npm audit --json`:
//   node scripts/checks/npm-audit-report.mjs --audit audit-output.json --runtime audit-runtime.json \
//     --exceptions .github/npm-audit-exceptions.json --markdown audit-report.md --github-output "$GITHUB_OUTPUT"

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const EXCEPTIONS_FILE = path.join('.github', 'npm-audit-exceptions.json');

/** The most rows the findings table shows; a longer list ends with a count of the rest. */
export const MAX_ROWS = 60;

/** The most advisories of one package shown with their title; the rest show only their id. */
export const MAX_TITLES = 3;

const RANK = { info: 0, low: 1, moderate: 2, high: 3, critical: 4 };
const HIGH = RANK.high;
const CRITICAL = RANK.critical;
const GHSA = /^GHSA(-[23456789cfghjmpqrvwx]{4}){3}$/;
// An npm package name (old names may hold capitals), and an install path built from such names.
const NAME = '(?:@[A-Za-z0-9~-][A-Za-z0-9._~-]*\\/)?[A-Za-z0-9~-][A-Za-z0-9._~-]*';
const PACKAGE = new RegExp(`^${NAME}$`);
const INSTALL_PATH = new RegExp(`^node_modules/${NAME}(?:/node_modules/${NAME})*$`);

/**
 * Text from outside (advisory titles, reasons, decisions, problems) for markdown: on one line, with
 * markdown punctuation and the table separator escaped, HTML neutralised, and every @ followed by a
 * zero-width space, so GitHub links no account (an encoded @ alone still becomes a mention).
 */
export function escapeText(text) {
  return String(text)
    .replace(/[\r\n]+/g, ' ')
    .replace(/[\\`*_[\]~|]/g, '\\$&')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/@/g, '@&#8203;');
}

const TEXT_KEYS = ['advisory', 'package', 'reason', 'decision'];
const ENTRY_KEYS = [...TEXT_KEYS, 'paths', 'inDependencies'];
const FILE_KEYS = ['description', 'exceptions'];

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

/** The GitHub advisory id of one advisory of the report, or its npm source number when it has none. */
export function advisoryId(advisory) {
  const last = String(advisory.url ?? '')
    .split('/')
    .pop();
  return GHSA.test(last) ? last : String(advisory.source);
}

/**
 * Reads the exceptions file. Returns {exceptions, problems}; when there is a problem, no exception
 * applies (an invalid file must not hide a finding).
 */
export function parseExceptions(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (cause) {
    return { exceptions: [], problems: [`not valid JSON: ${cause.message}`] };
  }
  if (!isPlainObject(data) || !Array.isArray(data.exceptions)) {
    return { exceptions: [], problems: ['the file is not an object with an array "exceptions"'] };
  }
  const problems = [];
  for (const key of Object.keys(data)) if (!FILE_KEYS.includes(key)) problems.push(`unknown key "${key}"`);
  const seen = new Set();
  data.exceptions.forEach((entry, index) => {
    const at = `exceptions[${index}]`;
    if (!isPlainObject(entry)) {
      problems.push(`${at} is not an object`);
      return;
    }
    for (const key of Object.keys(entry))
      if (!ENTRY_KEYS.includes(key)) problems.push(`${at} has the unknown key "${key}"`);
    for (const key of TEXT_KEYS) if (!isText(entry[key])) problems.push(`${at} needs a non-empty "${key}"`);
    if (isText(entry.advisory) && !GHSA.test(entry.advisory)) {
      problems.push(`${at}: "${entry.advisory}" is not a GitHub advisory id (GHSA-xxxx-xxxx-xxxx)`);
    }
    if (isText(entry.package) && !PACKAGE.test(entry.package)) {
      problems.push(`${at}: "${entry.package}" is not an npm package name`);
    }
    const paths = entry.paths;
    if (
      !Array.isArray(paths) ||
      paths.length === 0 ||
      !paths.every((p) => typeof p === 'string' && INSTALL_PATH.test(p))
    ) {
      problems.push(
        `${at} needs "paths": the install paths it is accepted for, like "node_modules/a" or "node_modules/a/node_modules/b"`,
      );
    }
    if (typeof entry.inDependencies !== 'boolean') problems.push(`${at} needs "inDependencies": true or false`);
    const key = `${entry.package} ${entry.advisory}`;
    if (seen.has(key)) problems.push(`${at} repeats ${entry.package} ${entry.advisory}`);
    seen.add(key);
  });
  if (problems.length > 0) return { exceptions: [], problems };
  return { exceptions: data.exceptions, problems };
}

function isAuditReport(audit) {
  return isPlainObject(audit) && isPlainObject(audit.vulnerabilities) && isPlainObject(audit.metadata?.vulnerabilities);
}

/** The advisory ids of each package of a report, as {name: Set of ids}. */
function advisoryIds(audit) {
  const ids = new Map();
  for (const [name, entry] of Object.entries(audit.vulnerabilities)) {
    ids.set(name, new Set(entry.via.filter((via) => typeof via !== 'string').map(advisoryId)));
  }
  return ids;
}

/**
 * Evaluates an `npm audit --json` report (npm 7 or later) against the exceptions. `runtime` is the
 * report of `npm audit --omit=dev --json`, or null; it marks the findings whose high or critical
 * advisory is also in the `dependencies` tree. Throws when `audit` is not such a report.
 */
export function evaluate(audit, exceptions, runtime = null) {
  if (!isAuditReport(audit)) throw new Error('not an npm audit report');
  const vulnerabilities = audit.vulnerabilities;
  const runtimeIds = isAuditReport(runtime) ? advisoryIds(runtime) : null;
  const accepted = new Map(exceptions.map((entry) => [`${entry.package} ${entry.advisory}`, entry]));
  const applied = new Map();
  const uncovered = new Map();
  const present = new Set();

  // Why an exception does not apply to this advisory of this package, or null when it applies.
  // npm names a package's vulnerable install paths (`nodes`), not those of each advisory.
  const whyNot = (exception, name, id, nodes) => {
    const outside = nodes.filter((node) => !exception.paths.includes(node));
    if (outside.length > 0) return { reason: 'paths', nodes: outside };
    if (exception.inDependencies) return null;
    if (runtimeIds === null) return { reason: 'unknown' };
    return runtimeIds.get(name)?.has(id) ? { reason: 'dependencies' } : null;
  };

  // The advisories of each package that count, once per id (npm lists an advisory once per
  // vulnerable range) with its highest severity.
  const own = new Map();
  for (const [name, entry] of Object.entries(vulnerabilities)) {
    const advisories = new Map();
    const nodes = entry.nodes ?? [];
    for (const via of entry.via) {
      if (typeof via === 'string') continue;
      const id = advisoryId(via);
      const key = `${via.name} ${id}`;
      present.add(key);
      const exception = accepted.get(key);
      if (exception !== undefined) {
        const why = whyNot(exception, name, id, nodes);
        if (why === null) {
          applied.set(key, exception);
          continue;
        }
        uncovered.set(key, { exception, ...why });
      }
      const rank = RANK[via.severity] ?? 0;
      if ((advisories.get(id)?.rank ?? -1) < rank)
        advisories.set(id, { id, severity: via.severity, title: via.title, rank });
    }
    own.set(name, [...advisories.values()]);
  }

  // The highest severity a package reaches through its own advisories and the packages it depends on,
  // never above the severity npm gives it: npm follows the installed paths, and a dependent may reach
  // a safe version of a package that is vulnerable elsewhere. Exceptions can only lower a severity.
  const effective = new Map();
  for (const [name, entry] of Object.entries(vulnerabilities)) {
    let rank = 0;
    const visited = new Set([name]);
    const queue = [name];
    while (queue.length > 0) {
      const current = queue.shift();
      for (const advisory of own.get(current)) rank = Math.max(rank, advisory.rank);
      for (const via of vulnerabilities[current].via) {
        if (typeof via !== 'string' || visited.has(via) || !own.has(via)) continue;
        visited.add(via);
        queue.push(via);
      }
    }
    effective.set(name, Math.min(rank, RANK[entry.severity] ?? 0));
  }

  const findings = [];
  for (const [name, advisories] of own) {
    const serious = advisories.filter((advisory) => advisory.rank >= HIGH);
    if (serious.length === 0) continue;
    serious.sort((a, b) => b.rank - a.rank || a.id.localeCompare(b.id));
    const inDependencies =
      runtimeIds === null ? null : serious.some((advisory) => runtimeIds.get(name)?.has(advisory.id) ?? false);
    findings.push({
      name,
      severity: serious[0].severity,
      inDependencies,
      advisories: serious.map(({ id, severity, title }) => ({ id, severity, title })),
    });
  }
  findings.sort((a, b) => RANK[b.severity] - RANK[a.severity] || a.name.localeCompare(b.name));

  const count = (rank) => [...effective.values()].filter((value) => value === rank).length;
  const direct = Object.entries(vulnerabilities)
    .filter(([name, entry]) => entry.isDirect && effective.get(name) >= HIGH)
    .map(([name]) => name)
    .sort();
  return {
    high: count(HIGH),
    critical: count(CRITICAL),
    npmHigh: audit.metadata.vulnerabilities.high,
    npmCritical: audit.metadata.vulnerabilities.critical,
    findings,
    direct,
    applied: [...applied.values()],
    uncovered: [...uncovered.values()],
    stale: exceptions.filter((entry) => !present.has(`${entry.package} ${entry.advisory}`)),
  };
}

function exceptionLine(entry) {
  const scope = entry.inDependencies ? 'accepted in the dependencies tree' : 'accepted for dev tooling only';
  return `- \`${entry.package}\` ${entry.advisory} (${scope}): ${escapeText(entry.reason)} (${escapeText(entry.decision)})`;
}

/** One list line per item, at most MAX_ROWS of them, then the number of the rest. */
function listLines(items, line) {
  const lines = items.slice(0, MAX_ROWS).map(line);
  if (items.length > MAX_ROWS) lines.push(`- … and ${items.length - MAX_ROWS} more.`);
  return lines.join('\n');
}

const WHY_NOT = {
  paths: ({ nodes }) =>
    `the package has install paths the exception does not list: ${nodes.map((node) => `\`${node}\``).join(', ')}`,
  dependencies: () =>
    'the advisory is now in the `dependencies` tree (`npm audit --omit=dev`), but the exception was accepted for dev tooling only',
  unknown: () =>
    '`npm audit --omit=dev` gave no usable report, so it is unknown whether the advisory reaches the `dependencies` tree',
};

/** The markdown section of the bot comment; empty when there is nothing to report. */
export function render(result, problems = []) {
  const parts = [];
  if (problems.length > 0) {
    parts.push(
      `## ❌ Security: \`${EXCEPTIONS_FILE}\` is invalid, so no exception applies\n\n` +
        listLines(problems, (problem) => `- ${escapeText(problem)}`),
    );
  }

  if (result.high > 0 || result.critical > 0) {
    const icon = result.critical > 0 ? '❌' : '⚠️';
    const lines = [`## ${icon} Security: ${result.critical} critical, ${result.high} high npm audit findings`, ''];
    const without = result.applied.length === 0 ? '' : `, ${result.applied.length} accepted exceptions excluded`;
    lines.push(`\`npm audit\` counts ${result.npmCritical} critical and ${result.npmHigh} high${without}.`, '');
    const withColumn = result.findings.some((finding) => finding.inDependencies !== null);
    lines.push(
      withColumn ? '| Package | Severity | In dependencies | Advisories |' : '| Package | Severity | Advisories |',
      withColumn ? '| --- | --- | --- | --- |' : '| --- | --- | --- |',
    );
    for (const finding of result.findings.slice(0, MAX_ROWS)) {
      const named = finding.advisories
        .slice(0, MAX_TITLES)
        .map((advisory) => `${advisory.id} ${escapeText(advisory.title)}`);
      const rest = finding.advisories.slice(MAX_TITLES).map((advisory) => advisory.id);
      const advisories = [...named, ...(rest.length > 0 ? [`and ${rest.join(', ')}`] : [])].join('<br>');
      const inDependencies = finding.inDependencies ? 'yes' : 'no';
      lines.push(
        withColumn
          ? `| \`${finding.name}\` | ${finding.severity} | ${inDependencies} | ${advisories} |`
          : `| \`${finding.name}\` | ${finding.severity} | ${advisories} |`,
      );
    }
    if (result.findings.length > MAX_ROWS) lines.push('', `… and ${result.findings.length - MAX_ROWS} more packages.`);
    if (withColumn) {
      lines.push(
        '',
        '"In dependencies": the advisory is also in `npm audit --omit=dev`, the `dependencies` tree of ' +
          '`package.json`. That tree includes build tooling (for example `react-scripts`); it is not the browser bundle.',
      );
    }
    if (result.direct.length > 0) {
      lines.push(
        '',
        `Direct dependencies that pull them in: ${result.direct.map((name) => `\`${name}\``).join(', ')}.`,
      );
    }
    lines.push('', `Fix them, or record an accepted exception with its reason and decision in \`${EXCEPTIONS_FILE}\`.`);
    parts.push(lines.join('\n'));
  }

  if (result.uncovered.length > 0) {
    parts.push(
      `## ⚠️ Security: ${result.uncovered.length} accepted exceptions do not apply as recorded\n\n` +
        'These advisories count again until they are fixed or the owner accepts them as they are now:\n\n' +
        listLines(
          result.uncovered,
          (item) => `- \`${item.exception.package}\` ${item.exception.advisory}: ${WHY_NOT[item.reason](item)}`,
        ),
    );
  }

  if (result.applied.length > 0 && parts.length > 0) {
    parts.push(
      `<details>\n<summary>Accepted exceptions (${result.applied.length})</summary>\n\n` +
        `${listLines(result.applied, exceptionLine)}\n\n</details>`,
    );
  }

  if (result.stale.length > 0) {
    parts.push(
      `## ℹ️ Security: ${result.stale.length} audit exceptions match no finding any more\n\n` +
        `Remove them from \`${EXCEPTIONS_FILE}\`:\n\n${listLines(result.stale, exceptionLine)}`,
    );
  }
  return parts.join('\n\n');
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Reads `--name value` pairs; returns null when an argument does not fit. `--check-exceptions <file>`
 * alone only checks an exceptions file.
 */
export function parseArgs(argv) {
  if (argv.length === 2 && argv[0] === '--check-exceptions') return { checkExceptions: argv[1] };
  const names = ['audit', 'runtime', 'exceptions', 'markdown', 'github-output'];
  const args = {};
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index].replace(/^--/, '');
    if (!argv[index].startsWith('--') || !names.includes(name) || argv[index + 1] === undefined) return null;
    args[name] = argv[index + 1];
  }
  for (const name of ['audit', 'exceptions', 'markdown', 'github-output']) if (args[name] === undefined) return null;
  return args;
}

export function main({ argv = process.argv.slice(2), log = console.log, error = console.error } = {}) {
  const args = parseArgs(argv);
  if (args === null) {
    error(
      'usage: npm-audit-report.mjs --audit <file> [--runtime <file>] --exceptions <file> --markdown <file> --github-output <file>\n' +
        '       npm-audit-report.mjs --check-exceptions <file>',
    );
    return 2;
  }
  const readText = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');

  if (args.checkExceptions !== undefined) {
    const { exceptions, problems } = parseExceptions(readText(args.checkExceptions));
    if (problems.length > 0) {
      error(`${args.checkExceptions} is invalid:`);
      for (const problem of problems) error(`  - ${problem}`);
      return 1;
    }
    log(`${args.checkExceptions}: ${exceptions.length} accepted exceptions, valid.`);
    return 0;
  }

  const output = (lines) => fs.appendFileSync(args['github-output'], lines.map((line) => `${line}\n`).join(''));
  const { exceptions, problems } = parseExceptions(readText(args.exceptions));
  let result;
  try {
    result = evaluate(readJson(args.audit), exceptions, args.runtime === undefined ? null : readJson(args.runtime));
  } catch (cause) {
    error(`npm audit produced no usable report: ${cause.message}`);
    output(['status=failed', 'high=0', 'critical=0']);
    return 1;
  }
  const markdown = render(result, problems);
  fs.writeFileSync(args.markdown, markdown === '' ? '' : `${markdown}\n`);
  output(['status=ok', `high=${result.high}`, `critical=${result.critical}`]);
  log(
    `npm audit: ${result.critical} critical, ${result.high} high after ${result.applied.length} accepted exceptions ` +
      `(npm counts ${result.npmCritical} critical, ${result.npmHigh} high).`,
  );
  return 0;
}

/** Runs main() only when this file is the entry point, and sets the exit code. */
export function runEntry(moduleUrl, argvPath, run = main, processRef = process) {
  if (!argvPath || moduleUrl !== pathToFileURL(path.resolve(argvPath)).href) return null;
  const code = run();
  processRef.exitCode = code;
  return code;
}

runEntry(import.meta.url, process.argv[1]);
