#!/usr/bin/env node

'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { isDeepStrictEqual } = require('node:util');

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.avif', '.svg']);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_IHDR_PREFIX = Buffer.from([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const COMMANDS = Object.freeze({
  qr: 'zbarimg --quiet --raw <file>',
  tesseract: 'tesseract <img> stdout --dpi 144 -l eng --psm 6',
  rasterize: 'convert -density 144 -background white -flatten <file.svg> <tmpdir>/svg.png',
  crop: 'convert <file> -crop <width>x<h>+0+<y> +repage <tmpdir>/tile-<n>.png',
  gray3x: 'convert <file> -colorspace Gray -resize 300% <tmp.png>',
  threshold3x: 'convert <file> -colorspace Gray -resize 300% -threshold 88% <tmp.png>',
});
const HEADER = Object.freeze({ version: 2, scope: 'handbook', commands: COMMANDS });
const OCR_PASSES = ['original', 'gray3x', 'threshold3x'];

class VerificationError extends Error {}

function normalizeOcrTokens(value) {
  const text = String(value).replace(/\r\n?/gu, '\n').trim().normalize('NFKC');
  return text === '' ? [] : text.split(/\s+/u);
}

function decodeQrPayloads(value) {
  const lines = String(value).replace(/\r\n?/gu, '\n').split('\n');
  while (lines.at(-1) === '') lines.pop();
  return lines;
}

function listImages(outputDir) {
  const images = [];

  function visit(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const filePath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(filePath);
      } else if (entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        images.push({
          filePath,
          key: path.relative(outputDir, filePath).split(path.sep).join('/'),
        });
      }
    }
  }

  visit(outputDir);
  return images.sort((left, right) => left.key.localeCompare(right.key, 'en'));
}

function verifyHandbookImages(options) {
  const outputDir = path.resolve(options.outputDir);
  const manifestPath = path.resolve(options.manifestPath || path.join(__dirname, 'handbook-image-allowlist.json'));
  const bootstrap = options.bootstrap === true;
  const runTool = options.runTool || spawnSync;
  const output = options.output || console;

  function fail(message) {
    throw new VerificationError(message);
  }

  function run(command, args) {
    let result;
    try {
      result = runTool(command, args, {
        cwd: outputDir,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
      });
    } catch (error) {
      fail(`${command} is required and could not run: ${error.message}`);
    }
    if (!result) fail(`${command} is required and could not run: no result`);
    if (result.error) fail(`${command} is required and could not run: ${result.error.message}`);
    return result;
  }

  function requireTools() {
    for (const command of ['tesseract', 'zbarimg', 'convert']) {
      const result = run(command, ['--version']);
      if (result.status !== 0) {
        const detail = String(result.stderr || result.stdout).trim();
        fail(`${command} is required but its version check failed (exit ${result.status}): ${detail}`);
      }
    }
  }

  function runChecked(command, args, label, key) {
    const result = run(command, args);
    if (result.status !== 0) {
      const detail = String(result.stderr || result.stdout).trim();
      fail(`${label} failed for ${key} (exit ${result.status}): ${detail}`);
    }
    return String(result.stdout);
  }

  function decodeQr(filePath, key) {
    const qrResult = run('zbarimg', ['--quiet', '--raw', filePath]);
    if (qrResult.status === 0) return decodeQrPayloads(qrResult.stdout);
    if (qrResult.status === 4) return [];

    const detail = String(qrResult.stderr || qrResult.stdout).trim();
    fail(`QR decoding failed for ${key} (exit ${qrResult.status}): ${detail}`);
  }

  function auditOcr(filePath, key, temporaryDirectory, suffix = '') {
    const original = normalizeOcrTokens(
      runChecked('tesseract', [filePath, 'stdout', '--dpi', '144', '-l', 'eng', '--psm', '6'], 'OCR original', key),
    );

    const grayPath = path.join(temporaryDirectory, `gray3x${suffix}.png`);
    runChecked(
      'convert',
      [filePath, '-colorspace', 'Gray', '-resize', '300%', grayPath],
      'ImageMagick gray3x conversion',
      key,
    );
    const gray3x = normalizeOcrTokens(
      runChecked('tesseract', [grayPath, 'stdout', '--dpi', '144', '-l', 'eng', '--psm', '6'], 'OCR gray3x', key),
    );

    const thresholdPath = path.join(temporaryDirectory, `threshold3x${suffix}.png`);
    runChecked(
      'convert',
      [filePath, '-colorspace', 'Gray', '-resize', '300%', '-threshold', '88%', thresholdPath],
      'ImageMagick threshold3x conversion',
      key,
    );
    const threshold3x = normalizeOcrTokens(
      runChecked(
        'tesseract',
        [thresholdPath, 'stdout', '--dpi', '144', '-l', 'eng', '--psm', '6'],
        'OCR threshold3x',
        key,
      ),
    );

    return { original, gray3x, threshold3x };
  }

  function inspectImage(image) {
    const extension = path.extname(image.filePath).toLowerCase();
    const bytes = fs.readFileSync(image.filePath);
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');

    if (extension !== '.png' && extension !== '.svg') {
      fail(`${image.key} uses unsupported raster format ${extension}`);
    }

    const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-image-audit-'));
    try {
      let auditPath = image.filePath;
      let pngBytes = bytes;
      if (extension === '.svg') {
        auditPath = path.join(temporaryDirectory, 'svg.png');
        runChecked(
          'convert',
          ['-density', '144', '-background', 'white', '-flatten', image.filePath, auditPath],
          'ImageMagick SVG rasterization',
          image.key,
        );
        pngBytes = fs.readFileSync(auditPath);
      }

      if (!pngBytes.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) fail(`${image.key} is not a PNG`);
      if (pngBytes.length < 24) fail(`${image.key} is too short to contain a PNG IHDR chunk`);
      if (!pngBytes.subarray(8, 16).equals(PNG_IHDR_PREFIX)) fail(`${image.key} has a corrupt PNG IHDR chunk`);

      const width = pngBytes.readUInt32BE(16);
      const height = pngBytes.readUInt32BE(20);

      if (height <= 4000) {
        return {
          sha256,
          qr: decodeQr(auditPath, image.key),
          ocr: auditOcr(auditPath, image.key, temporaryDirectory),
        };
      }

      const tileOffsets = [];
      for (let offset = 0; ; offset += 2500) {
        if (offset + 3000 >= height) {
          tileOffsets.push(height - 3000);
          break;
        }
        tileOffsets.push(offset);
      }

      const tiles = tileOffsets.length;
      const qr = [];
      const ocr = { original: [], gray3x: [], threshold3x: [] };
      for (const [index, offset] of tileOffsets.entries()) {
        const suffix = `-${String(index).padStart(4, '0')}`;
        const tilePath = path.join(temporaryDirectory, `tile${suffix}.png`);
        const tileKey = `${image.key} tile ${index + 1}/${tiles}`;
        runChecked(
          'convert',
          [auditPath, '-crop', `${width}x3000+0+${offset}`, '+repage', tilePath],
          'ImageMagick tile crop',
          tileKey,
        );
        qr.push(...decodeQr(tilePath, tileKey));
        const tileOcr = auditOcr(tilePath, tileKey, temporaryDirectory, suffix);
        for (const pass of OCR_PASSES) ocr[pass].push(...tileOcr[pass]);
      }

      return {
        sha256,
        qr,
        ocr,
        tiles,
      };
    } finally {
      fs.rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  }

  function loadManifest() {
    if (!fs.existsSync(manifestPath)) {
      fail(`missing reviewed allowlist ${manifestPath}; use --bootstrap to print data for human review`);
    }
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (error) {
      fail(`cannot parse ${manifestPath}: ${error.message}`);
    }

    const topLevelKeys = manifest && typeof manifest === 'object' ? Object.keys(manifest).sort() : [];
    const header =
      manifest && typeof manifest === 'object'
        ? { version: manifest.version, scope: manifest.scope, commands: manifest.commands }
        : null;
    if (
      JSON.stringify(topLevelKeys) !== JSON.stringify(['commands', 'files', 'scope', 'version']) ||
      !isDeepStrictEqual(header, HEADER) ||
      !manifest.files ||
      typeof manifest.files !== 'object' ||
      Array.isArray(manifest.files)
    ) {
      fail(`allowlist header mismatch: expected ${JSON.stringify(HEADER)}, got ${JSON.stringify(header)}`);
    }
    return manifest;
  }

  function compareField(key, field, expected, actual) {
    if (!isDeepStrictEqual(expected, actual)) {
      fail(
        `${key} ${field} mismatch\n` +
          `  expected: ${JSON.stringify(expected)}\n` +
          `  actual:   ${JSON.stringify(actual)}`,
      );
    }
  }

  if (!fs.existsSync(outputDir) || !fs.statSync(outputDir).isDirectory()) {
    fail(`output directory does not exist: ${outputDir}`);
  }
  const inventory = listImages(outputDir);
  if (inventory.length === 0) fail(`no handbook images found below ${outputDir}`);

  let manifest;
  if (!bootstrap) {
    manifest = loadManifest();
    const inventoryKeys = inventory.map(({ key }) => key);
    const allowlistKeys = Object.keys(manifest.files).sort((left, right) => left.localeCompare(right, 'en'));
    const missingFromAllowlist = inventoryKeys.filter((key) => !Object.hasOwn(manifest.files, key));
    const missingFromOutput = allowlistKeys.filter((key) => !inventoryKeys.includes(key));
    if (missingFromAllowlist.length > 0 || missingFromOutput.length > 0) {
      fail(
        'allowlist file set does not match handbook image inventory\n' +
          `  missing from allowlist: ${JSON.stringify(missingFromAllowlist)}\n` +
          `  missing from output:    ${JSON.stringify(missingFromOutput)}`,
      );
    }
  }

  requireTools();
  const files = {};
  for (const image of inventory) files[image.key] = inspectImage(image);

  const observed = { ...HEADER, files };
  if (bootstrap) {
    output.log(JSON.stringify(observed, null, 2));
    return { bootstrap: true, count: inventory.length, manifest: observed };
  }

  for (const image of inventory) {
    const key = image.key;
    const expected = manifest.files[key];
    const actual = files[key];
    compareField(key, 'sha256', expected.sha256, actual.sha256);
    compareField(key, 'tiles', expected.tiles, actual.tiles);
    compareField(key, 'qr', expected.qr, actual.qr);
    for (const pass of OCR_PASSES) compareField(key, `ocr.${pass}`, expected?.ocr?.[pass], actual.ocr[pass]);

    const entryKeys = Object.keys(expected).sort();
    const ocrKeys = Object.keys(expected.ocr).sort();
    const expectedEntryKeys = actual.tiles === undefined ? ['ocr', 'qr', 'sha256'] : ['ocr', 'qr', 'sha256', 'tiles'];
    compareField(key, 'entry fields', expectedEntryKeys, entryKeys);
    compareField(key, 'ocr fields', OCR_PASSES.slice().sort(), ocrKeys);
  }

  output.log(`handbook image redaction gate: ${inventory.length}/${inventory.length} published images approved`);
  return { bootstrap: false, count: inventory.length };
}

function runCli(argv, options) {
  const { output, processLike, ...verifyOptions } = options;
  try {
    const bootstrap = argv.includes('--bootstrap');
    const positional = argv.filter((argument) => argument !== '--bootstrap');
    if (positional.length !== 1 || positional[0].startsWith('-')) {
      throw new VerificationError('usage: node scripts/handbook/verify-handbook-images.cjs <output-dir> [--bootstrap]');
    }
    const result = verifyHandbookImages({ ...verifyOptions, outputDir: positional[0], bootstrap, output });
    processLike.exitCode = 0;
    return result;
  } catch (error) {
    output.error(`handbook image redaction gate: ${error.message}`);
    processLike.exitCode = 1;
    return undefined;
  }
}

/* node:coverage ignore next */
if (require.main === module) runCli(process.argv.slice(2), { output: console, processLike: process });

module.exports = {
  COMMANDS,
  HEADER,
  IMAGE_EXTENSIONS,
  OCR_PASSES,
  VerificationError,
  decodeQrPayloads,
  listImages,
  normalizeOcrTokens,
  runCli,
  verifyHandbookImages,
};
