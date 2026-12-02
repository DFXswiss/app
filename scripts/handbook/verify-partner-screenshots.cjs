#!/usr/bin/env node

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '../..');
const screenshotDir = path.join(repoRoot, 'e2e/screenshots/baseline');
const specPath = path.join(repoRoot, 'e2e/partner-dashboard-handbook.spec.ts');
const manifestPath = path.join(
  screenshotDir,
  'partner-dashboard-handbook.handbook-redaction.json',
);
const filenamePrefix = 'partner-dashboard-handbook.spec.ts-';
const ocrCommand = 'tesseract --dpi 144 -l eng --psm 6';
const bootstrap = process.argv.slice(2).includes('--bootstrap');
const unknownArgs = process.argv
  .slice(2)
  .filter((arg) => arg !== '--bootstrap');

function fail(message) {
  console.error(`partner handbook redaction gate: ${message}`);
  process.exit(1);
}

if (unknownArgs.length > 0) {
  fail(`unknown argument(s): ${unknownArgs.join(', ')}`);
}

function listScopedScreenshots() {
  if (!fs.existsSync(screenshotDir)) return [];
  return fs
    .readdirSync(screenshotDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.startsWith(filenamePrefix) &&
        entry.name.toLowerCase().endsWith('.png'),
    )
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'en'));
}

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) {
    fail(`${command} is required and could not run: ${result.error.message}`);
  }
  return result;
}

function requireTools() {
  const checks = [
    ['tesseract', ['--version']],
    ['zbarimg', ['--version']],
  ];
  for (const [command, args] of checks) {
    const result = run(command, args);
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
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!bytes.subarray(0, png.length).equals(png)) {
    fail(`${path.relative(repoRoot, filePath)} is not a PNG`);
  }

  const qr = run('zbarimg', ['--quiet', '--raw', filePath]);
  if (qr.status === 0) {
    fail(`${path.relative(repoRoot, filePath)} contains a QR/barcode; publication is blocked`);
  }
  // zbarimg uses 4 for a successfully decoded image with no symbol.
  if (qr.status !== 4) {
    fail(
      `QR decoding failed for ${path.relative(repoRoot, filePath)} (exit ${qr.status}): ` +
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
      `OCR failed for ${path.relative(repoRoot, filePath)} (exit ${ocr.status}): ` +
        String(ocr.stderr || ocr.stdout).trim(),
    );
  }
  const text = ocr.stdout.replace(/\r\n?/gu, '\n').trim();
  const tokens = text === '' ? [] : text.normalize('NFKC').split(/\s+/u);
  if (tokens.length === 0) {
    fail(`${path.relative(repoRoot, filePath)} produced no OCR tokens`);
  }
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
    manifest.ocrCommand !== ocrCommand ||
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

const screenshots = listScopedScreenshots();
const scopeActive =
  fs.existsSync(specPath) || screenshots.length > 0 || fs.existsSync(manifestPath);

if (!scopeActive) {
  console.log('partner handbook redaction gate: inactive (Partner Wallets scope absent)');
  process.exit(0);
}
if (screenshots.length === 0) {
  fail(`scope is active but no ${filenamePrefix}*.png baselines exist`);
}

requireTools();

if (bootstrap) {
  console.error(
    'partner handbook redaction bootstrap: read-only output; review it manually and do not approve automatically',
  );
  for (const filename of screenshots) {
    const filePath = path.join(screenshotDir, filename);
    const inspected = inspectImage(filePath);
    console.log(`\nFILE ${filename}`);
    console.log(`SHA256 ${sha256(filePath)}`);
    console.log('OCR-BEGIN');
    console.log(inspected.text);
    console.log('OCR-END');
    console.log(`OCR-TOKENS ${JSON.stringify(inspected.tokens)}`);
  }
  process.exit(0);
}

const manifest = loadManifest();
const approvedFiles = Object.keys(manifest.files).sort((a, b) => a.localeCompare(b, 'en'));
if (JSON.stringify(approvedFiles) !== JSON.stringify(screenshots)) {
  fail(
    'allowlist file set does not exactly match the scoped PNG set\n' +
      `  screenshots: ${JSON.stringify(screenshots)}\n` +
      `  allowlist:   ${JSON.stringify(approvedFiles)}`,
  );
}

for (const filename of screenshots) {
  const approval = manifest.files[filename];
  if (
    !approval ||
    typeof approval.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/u.test(approval.sha256) ||
    !Array.isArray(approval.ocrTokens) ||
    approval.ocrTokens.length === 0 ||
    approval.ocrTokens.some((token) => typeof token !== 'string' || token.length === 0)
  ) {
    fail(`${filename} has an incomplete sha256/ocrTokens allowlist entry`);
  }

  const filePath = path.join(screenshotDir, filename);
  const actualSha = sha256(filePath);
  if (actualSha !== approval.sha256) {
    fail(`${filename} SHA256 mismatch: expected ${approval.sha256}, got ${actualSha}`);
  }

  const inspected = inspectImage(filePath);
  if (JSON.stringify(inspected.tokens) !== JSON.stringify(approval.ocrTokens)) {
    fail(
      `${filename} OCR token mismatch\n` +
        `  approved: ${JSON.stringify(approval.ocrTokens)}\n` +
        `  actual:   ${JSON.stringify(inspected.tokens)}`,
    );
  }
}

console.log(
  `partner handbook redaction gate: ${screenshots.length}/${screenshots.length} PNGs passed SHA256, decode, OCR allowlist and QR checks`,
);
