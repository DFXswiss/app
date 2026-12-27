#!/usr/bin/env node
// In a job with `container:` a `run` step without a shell runs in `sh -e` (dash in most images), not in Bash. This
// check fails when such a step holds Bash-only syntax. The effective shell is the step's `shell`, else the job's
// `defaults.run.shell`, else the workflow's, else `sh`; Bash is `bash` or a custom shell that starts with `bash `.
// GitHub expressions (`${{ ... }}`) and comment lines are left out before the patterns are matched.
//
// Usage (lint job of the PR workflow): node scripts/checks/container-shell.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';

// A command position: the line start, after a separator, or after a keyword that starts a list.
const CMD = String.raw`(?:^|[;&|(]|\b(?:then|do|else|if|while|until)\s)\s*`;
const atCommand = (pattern) => new RegExp(CMD + pattern, 'm');
export const BASH_ONLY = [
  ['set -o pipefail', atCommand(String.raw`set\s[^\n#]*\bpipefail\b`)],
  ['[[ ]]', /(?:^|[\s;&|(!])\[\[\s/m],
  ['<<< here-string', /<<</],
  ['array assignment', /\b[A-Za-z_]\w*\+?=\(/],
  ['array element', /\$\{#?[A-Za-z_]\w*\[/],
  ['read -a', atCommand(String.raw`read(?:\s+-\w+)*\s+-\w*a\w*\b`)],
  ['${var/...} substitution', /\$\{[A-Za-z_]\w*\//],
  ["$'...' quoting", /(?:^|[\s=(])\$'/m],
  ['source', atCommand(String.raw`source\s`)],
  ['function keyword', atCommand(String.raw`function\s+[A-Za-z_]`)],
  ['process substitution', /<\(/],
];

export const isBash = (shell) => shell === 'bash' || shell.startsWith('bash ');

/** The Bash-only syntax names of a run script, after expressions and comment lines are removed. */
export function bashSyntaxOf(script) {
  const text = script
    .replace(/\$\{\{[\s\S]*?\}\}/g, 'X')
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n');
  return BASH_ONLY.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
}

/** One line per step of a container job that holds Bash-only syntax without Bash. */
export function checkWorkflows(workflows) {
  const findings = [];
  for (const [file, doc] of Object.entries(workflows)) {
    for (const [id, job] of Object.entries(doc.jobs ?? {})) {
      if (!job.container) continue;
      (job.steps ?? []).forEach((step, index) => {
        if (typeof step.run !== 'string') return;
        const shell = step.shell ?? job.defaults?.run?.shell ?? doc.defaults?.run?.shell ?? 'sh';
        if (isBash(shell)) return;
        const label = step.name ?? `step ${index + 1}`;
        for (const syntax of bashSyntaxOf(step.run)) {
          findings.push(`${file}: job ${id}, step "${label}" uses ${syntax} but runs in ${shell}`);
        }
      });
    }
  }
  return findings;
}

export function main({
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
  log = console.log,
  error = console.error,
} = {}) {
  const dir = path.join(root, '.github/workflows');
  const names = fs.readdirSync(dir).filter((name) => /\.ya?ml$/.test(name));
  const workflows = Object.fromEntries(
    names.map((name) => [name, parse(fs.readFileSync(path.join(dir, name), 'utf8'))]),
  );
  const findings = checkWorkflows(workflows);
  if (findings.length > 0) {
    for (const finding of findings) error(finding);
    return 1;
  }
  log(`${names.length} workflows: no container job runs Bash syntax without Bash.`);
  return 0;
}

export function runEntry(entryPath, run = main, processRef = process) {
  if (!entryPath || pathToFileURL(path.resolve(entryPath)).href !== import.meta.url) return null;
  const code = run();
  processRef.exitCode = code;
  return code;
}

runEntry(process.argv[1]);
