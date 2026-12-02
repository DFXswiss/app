#!/usr/bin/env node

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const GENERATED_PREFIX = 'partner-dashboard-handbook.spec.ts-';
const MANUAL_PREFIX = 'partner-dashboard-design-';
const ORIGINAL_SCREENSHOTS = [
  'partner-dashboard-design-desktop.png',
  'partner-dashboard-design-mobile.png',
];
const EXPECTED_GENERATED = 66;
const EXPECTED_TOTAL = 68;
const OCR_COMMAND = 'tesseract --dpi 144 -l eng --psm 6';
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

class VerificationError extends Error {}

function defaultToolRunner(command, args, options) {
  return spawnSync(command, args, options);
}

function verifyPartnerScreenshots(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || path.resolve(__dirname, '../..'));
  const args = options.args || [];
  const runTool = options.runTool || defaultToolRunner;
  const output = options.output || console;
  const screenshotDir = path.join(repoRoot, 'e2e/screenshots/baseline');
  const manualScreenshotDir = path.join(repoRoot, 'e2e/screenshots');
  const specPath = path.join(repoRoot, 'e2e/partner-dashboard-handbook.spec.ts');
  const manifestPath = path.join(
    screenshotDir,
    'partner-dashboard-handbook.handbook-redaction.json',
  );
  const bootstrap = args.includes('--bootstrap');
  const unknownArgs = args.filter((arg) => arg !== '--bootstrap');

  function fail(message) {
    throw new VerificationError(message);
  }

  if (unknownArgs.length > 0) fail(`unknown argument(s): ${unknownArgs.join(', ')}`);

  function listScopedScreenshots() {
    const generated = fs.existsSync(screenshotDir)
      ? fs
          .readdirSync(screenshotDir, { withFileTypes: true })
          .filter(
            (entry) =>
              entry.isFile() &&
              entry.name.startsWith(GENERATED_PREFIX) &&
              entry.name.toLowerCase().endsWith('.png'),
          )
          .map((entry) => ({ filename: entry.name, filePath: path.join(screenshotDir, entry.name) }))
      : [];
    const originals = fs.existsSync(manualScreenshotDir)
      ? fs
          .readdirSync(manualScreenshotDir, { withFileTypes: true })
          .filter(
            (entry) =>
              entry.isFile() &&
              entry.name.startsWith(MANUAL_PREFIX) &&
              entry.name.toLowerCase().endsWith('.png'),
          )
          .map((entry) => ({
            filename: entry.name,
            filePath: path.join(manualScreenshotDir, entry.name),
          }))
      : [];

    return {
      generated: generated.sort((left, right) => left.filename.localeCompare(right.filename, 'en')),
      originals: originals.sort((left, right) => left.filename.localeCompare(right.filename, 'en')),
      screenshots: [...generated, ...originals].sort((left, right) =>
        left.filename.localeCompare(right.filename, 'en'),
      ),
    };
  }

  function run(command, commandArgs) {
    let result;
    try {
      result = runTool(command, commandArgs, {
        cwd: repoRoot,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
      });
    } catch (error) {
      fail(`${command} is required and could not run: ${error.message}`);
    }
    if (!result || result.error) {
      fail(`${command} is required and could not run: ${result?.error?.message || 'no result'}`);
    }
    return result;
  }

  function requireTools() {
    for (const [command, commandArgs] of [
      ['tesseract', ['--version']],
      ['zbarimg', ['--version']],
    ]) {
      const result = run(command, commandArgs);
      if (result.status !== 0) {
        fail(
          `${command} is required but its version check failed (exit ${result.status}): ` +
            String(result.stderr || result.stdout).trim(),
        );
      }
    }
  }

  function sha256(filePath) {
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  }

  function inspectImage(filePath) {
    const bytes = fs.readFileSync(filePath);
    const relativePath = path.relative(repoRoot, filePath);
    if (!bytes.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) fail(`${relativePath} is not a PNG`);

    const qr = run('zbarimg', ['--quiet', '--raw', filePath]);
    if (qr.status === 0) fail(`${relativePath} contains a QR/barcode; publication is blocked`);
    // zbarimg uses 4 for a successfully decoded image with no symbol.
    if (qr.status !== 4) {
      fail(
        `QR decoding failed for ${relativePath} (exit ${qr.status}): ` +
          String(qr.stderr || qr.stdout).trim(),
      );
    }

    const ocr = run('tesseract', [
      filePath,
      'stdout',
      '--dpi',
      '144',
      '-l',
      'eng',
      '--psm',
      '6',
    ]);
    if (ocr.status !== 0) {
      fail(
        `OCR failed for ${relativePath} (exit ${ocr.status}): ` +
          String(ocr.stderr || ocr.stdout).trim(),
      );
    }
    const text = String(ocr.stdout).replace(/\r\n?/gu, '\n').trim().normalize('NFKC');
    const tokens = text === '' ? [] : text.split(/\s+/u);
    if (tokens.length === 0) fail(`${relativePath} produced no OCR tokens`);
    return { text, tokens };
  }

  function loadManifest() {
    if (!fs.existsSync(manifestPath)) {
      fail(
        `missing reviewed allowlist ${path.relative(repoRoot, manifestPath)}; ` +
          'run with --bootstrap to print OCR for manual review, then create the manifest',
      );
    }
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (error) {
      fail(`cannot parse ${path.relative(repoRoot, manifestPath)}: ${error.message}`);
    }
    if (
      !manifest ||
      manifest.version !== 1 ||
      manifest.scope !== 'partner-dashboard-handbook' ||
      manifest.ocrCommand !== OCR_COMMAND ||
      !manifest.files ||
      typeof manifest.files !== 'object' ||
      Array.isArray(manifest.files)
    ) {
      fail(
        `${path.relative(repoRoot, manifestPath)} has an incomplete header; ` +
          'version=1, scope, ocrCommand and files object are mandatory',
      );
    }
    return manifest;
  }

  const inventory = listScopedScreenshots();
  const scopeActive =
    fs.existsSync(specPath) ||
    inventory.screenshots.length > 0 ||
    fs.existsSync(manifestPath);

  if (!scopeActive) {
    output.log('partner handbook redaction gate: inactive (Partner Wallets scope absent)');
    return { active: false, count: 0 };
  }
  if (inventory.screenshots.length === 0) {
    fail(`scope is active but no ${GENERATED_PREFIX}*.png baselines or approved design originals exist`);
  }
  if (
    inventory.generated.length < EXPECTED_GENERATED ||
    ORIGINAL_SCREENSHOTS.some(
      (required) => !inventory.originals.some(({ filename }) => filename === required),
    )
  ) {
    fail(
      `Partner Wallets inventory must contain at least ${EXPECTED_GENERATED} generated PNGs and ` +
        `both historical design originals (${ORIGINAL_SCREENSHOTS.join(', ')}); found ` +
        `${inventory.generated.length} generated and ${inventory.originals.length} scoped manual images`,
    );
  }

  requireTools();

  if (bootstrap) {
    output.error(
      'partner handbook redaction bootstrap: read-only output; review it manually and do not approve automatically',
    );
    for (const screenshot of inventory.screenshots) {
      const inspected = inspectImage(screenshot.filePath);
      output.log(`\nFILE ${screenshot.filename}`);
      output.log(`SHA256 ${sha256(screenshot.filePath)}`);
      output.log('OCR-BEGIN');
      output.log(inspected.text);
      output.log('OCR-END');
      output.log(`OCR-TOKENS ${JSON.stringify(inspected.tokens)}`);
    }
    return { active: true, bootstrap: true, count: inventory.screenshots.length };
  }

  const manifest = loadManifest();
  const filenames = inventory.screenshots.map(({ filename }) => filename);
  const approvedFiles = Object.keys(manifest.files).sort((a, b) => a.localeCompare(b, 'en'));
  if (JSON.stringify(approvedFiles) !== JSON.stringify(filenames)) {
    fail(
      'allowlist file set does not exactly match the scoped PNG set\n' +
        `  screenshots: ${JSON.stringify(filenames)}\n` +
        `  allowlist:   ${JSON.stringify(approvedFiles)}`,
    );
  }

  for (const screenshot of inventory.screenshots) {
    const approval = manifest.files[screenshot.filename];
    if (
      !approval ||
      typeof approval.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/u.test(approval.sha256) ||
      !Array.isArray(approval.ocrTokens) ||
      approval.ocrTokens.length === 0 ||
      approval.ocrTokens.some((token) => typeof token !== 'string' || token.length === 0)
    ) {
      fail(`${screenshot.filename} has an incomplete sha256/ocrTokens allowlist entry`);
    }

    const actualSha = sha256(screenshot.filePath);
    if (actualSha !== approval.sha256) {
      fail(`${screenshot.filename} SHA256 mismatch: expected ${approval.sha256}, got ${actualSha}`);
    }

    const inspected = inspectImage(screenshot.filePath);
    if (JSON.stringify(inspected.tokens) !== JSON.stringify(approval.ocrTokens)) {
      fail(
        `${screenshot.filename} OCR token mismatch\n` +
          `  approved: ${JSON.stringify(approval.ocrTokens)}\n` +
          `  actual:   ${JSON.stringify(inspected.tokens)}`,
      );
    }
  }

  output.log(
    `partner handbook redaction gate: ${inventory.screenshots.length}/${inventory.screenshots.length} PNGs passed SHA256, decode, OCR allowlist and QR checks`,
  );
  return { active: true, bootstrap: false, count: inventory.screenshots.length };
}

function runCli() {
  try {
    verifyPartnerScreenshots({ args: process.argv.slice(2) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`partner handbook redaction gate: ${message}`);
    process.exitCode = 1;
  }
}

if (require.main === module) runCli();

module.exports = {
  EXPECTED_GENERATED,
  EXPECTED_TOTAL,
  GENERATED_PREFIX,
  MANUAL_PREFIX,
  OCR_COMMAND,
  ORIGINAL_SCREENSHOTS,
  VerificationError,
  verifyPartnerScreenshots,
};
