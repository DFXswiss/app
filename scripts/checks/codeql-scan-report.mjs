// Prints the findings of one language of the heavy test run `security/code scanning` (scripts/checks/codeql-scan.sh)
// from the SARIF file CodeQL wrote, each as `<rule> <file>:<line>`, and their number. Findings never fail it. It fails
// when the file is no evidence of a scan: SARIF allows a file without a run, and a run without `results` for a tool that
// did not look, and neither may read as zero findings. A run with an empty list of results is a scan that found nothing.
//
// Usage: node scripts/checks/codeql-scan-report.mjs <sarif file> <language>
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** The results of every run of a SARIF text; throws unless it has a run and every run has a list of results. */
export function resultsOf(text) {
  const runs = JSON.parse(text)?.runs;
  if (!Array.isArray(runs) || runs.length === 0) throw new Error('the SARIF file has no run');
  if (!runs.every((run) => Array.isArray(run?.results))) throw new Error('a run of the SARIF file has no results list');
  return runs.flatMap((run) => run.results);
}

/** One finding as `<rule> <file>:<line>`, or its rule alone when it names no place. */
export function findingLine({ ruleId, locations }) {
  const place = locations?.[0]?.physicalLocation;
  return place ? `${ruleId} ${place.artifactLocation.uri}:${place.region?.startLine ?? 1}` : ruleId;
}

export function main({ argv = process.argv.slice(2), log = console.log, error = console.error } = {}) {
  const [file, language] = argv;
  let results;
  try {
    results = resultsOf(fs.readFileSync(file, 'utf8'));
  } catch (cause) {
    error(`CodeQL ${language}: no usable result of the scan: ${cause.message}`);
    return 1;
  }
  for (const result of results) log(findingLine(result));
  log(`CodeQL ${language}: ${results.length} findings`);
  return 0;
}

/** Runs main() only when this file is the entry point, and sets the exit code. */
export function runEntry(entryPath, run = main, processRef = process) {
  if (!entryPath || pathToFileURL(path.resolve(entryPath)).href !== import.meta.url) return null;
  const code = run();
  processRef.exitCode = code;
  return code;
}

runEntry(process.argv[1]);
