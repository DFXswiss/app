// Turns the JSON report of `npm audit` into the security section of the PR review bot
// (.github/workflows/pr-review-bot.yml), so high and critical findings show on every pull request
// instead of only being counted.
//
// - A package counts as high (critical) when it has an advisory of that severity, or depends on a
//   package that has one: the way `npm audit` counts its vulnerabilities.
// - An advisory accepted as an exception in .github/npm-audit-exceptions.json (one entry per package
//   and advisory, with the reason and the decision) does not count. The section names every
//   exception it applied, and every exception that no longer matches a finding.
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
const ENTRY_KEYS = ['advisory', 'package', 'reason', 'decision'];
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
    for (const key of ENTRY_KEYS) if (!isText(entry[key])) problems.push(`${at} needs a non-empty "${key}"`);
    if (isText(entry.advisory) && !GHSA.test(entry.advisory)) {
      problems.push(`${at}: "${entry.advisory}" is not a GitHub advisory id (GHSA-xxxx-xxxx-xxxx)`);
    }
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

/**
 * Evaluates an `npm audit --json` report (npm 7 or later) against the exceptions. `runtime` is the
 * report of `npm audit --omit=dev --json`, or null; it marks the findings that reach runtime
 * dependencies. Throws when `audit` is not such a report.
 */
export function evaluate(audit, exceptions, runtime = null) {
  if (!isAuditReport(audit)) throw new Error('not an npm audit report');
  const vulnerabilities = audit.vulnerabilities;
  const accepted = new Map(exceptions.map((entry) => [`${entry.package} ${entry.advisory}`, entry]));
  const applied = new Map();
  const present = new Set();

  const own = new Map();
  for (const [name, entry] of Object.entries(vulnerabilities)) {
    const advisories = [];
    for (const via of entry.via) {
      if (typeof via === 'string') continue;
      const id = advisoryId(via);
      const key = `${via.name} ${id}`;
      present.add(key);
      if (accepted.has(key)) {
        applied.set(key, accepted.get(key));
        continue;
      }
      advisories.push({ id, severity: via.severity, title: via.title, rank: RANK[via.severity] ?? 0 });
    }
    own.set(name, advisories);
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

  const runtimeNames = isAuditReport(runtime) ? new Set(Object.keys(runtime.vulnerabilities)) : null;
  const findings = [];
  for (const [name, advisories] of own) {
    const serious = advisories.filter((advisory) => advisory.rank >= HIGH);
    if (serious.length === 0) continue;
    serious.sort((a, b) => b.rank - a.rank || a.id.localeCompare(b.id));
    findings.push({
      name,
      severity: serious[0].severity,
      runtime: runtimeNames === null ? null : runtimeNames.has(name),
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
    stale: exceptions.filter((entry) => !present.has(`${entry.package} ${entry.advisory}`)),
  };
}

function cell(text) {
  return String(text)
    .replace(/[\r\n]+/g, ' ')
    .replace(/\|/g, '\\|');
}

function exceptionLine(entry) {
  return `- \`${entry.package}\` ${entry.advisory}: ${cell(entry.reason)} (${cell(entry.decision)})`;
}

/** The markdown section of the bot comment; empty when there is nothing to report. */
export function render(result, problems = []) {
  const parts = [];
  if (problems.length > 0) {
    parts.push(
      `## ❌ Security: \`${EXCEPTIONS_FILE}\` is invalid, so no exception applies\n\n` +
        problems.map((problem) => `- ${cell(problem)}`).join('\n'),
    );
  }

  if (result.high > 0 || result.critical > 0) {
    const icon = result.critical > 0 ? '❌' : '⚠️';
    const lines = [`## ${icon} Security: ${result.critical} critical, ${result.high} high npm audit findings`, ''];
    const without = result.applied.length === 0 ? '' : `, ${result.applied.length} accepted exceptions excluded`;
    lines.push(`\`npm audit\` counts ${result.npmCritical} critical and ${result.npmHigh} high${without}.`, '');
    const withRuntime = result.findings.some((finding) => finding.runtime !== null);
    lines.push(
      withRuntime ? '| Package | Severity | Runtime | Advisories |' : '| Package | Severity | Advisories |',
      withRuntime ? '| --- | --- | --- | --- |' : '| --- | --- | --- |',
    );
    for (const finding of result.findings.slice(0, MAX_ROWS)) {
      const named = finding.advisories.slice(0, MAX_TITLES).map((advisory) => `${advisory.id} ${cell(advisory.title)}`);
      const rest = finding.advisories.slice(MAX_TITLES).map((advisory) => advisory.id);
      const advisories = [...named, ...(rest.length > 0 ? [`and ${rest.join(', ')}`] : [])].join('<br>');
      const runtime = finding.runtime ? 'yes' : 'no';
      lines.push(
        withRuntime
          ? `| \`${finding.name}\` | ${finding.severity} | ${runtime} | ${advisories} |`
          : `| \`${finding.name}\` | ${finding.severity} | ${advisories} |`,
      );
    }
    if (result.findings.length > MAX_ROWS) lines.push('', `… and ${result.findings.length - MAX_ROWS} more packages.`);
    if (result.direct.length > 0) {
      lines.push(
        '',
        `Direct dependencies that pull them in: ${result.direct.map((name) => `\`${name}\``).join(', ')}.`,
      );
    }
    lines.push('', `Fix them, or record an accepted exception with its reason and decision in \`${EXCEPTIONS_FILE}\`.`);
    parts.push(lines.join('\n'));
  }

  if (result.applied.length > 0 && parts.length > 0) {
    parts.push(
      `<details>\n<summary>Accepted exceptions (${result.applied.length})</summary>\n\n` +
        `${result.applied.map(exceptionLine).join('\n')}\n\n</details>`,
    );
  }

  if (result.stale.length > 0) {
    parts.push(
      `## ℹ️ Security: ${result.stale.length} audit exceptions match no finding any more\n\n` +
        `Remove them from \`${EXCEPTIONS_FILE}\`:\n\n${result.stale.map(exceptionLine).join('\n')}`,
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
