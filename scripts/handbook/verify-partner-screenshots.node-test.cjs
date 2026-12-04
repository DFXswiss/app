'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  EXPECTED_GENERATED,
  EXPECTED_TOTAL,
  GENERATED_PREFIX,
  MANUAL_PREFIX,
  OCR_COMMAND,
  ORIGINAL_SCREENSHOTS,
  verifyPartnerScreenshots,
} = require('./verify-partner-screenshots.cjs');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('scanner-test')]);
const SHA = crypto.createHash('sha256').update(PNG).digest('hex');

function silentOutput() {
  const log = [];
  const error = [];
  return {
    log,
    error,
    output: {
      log: (value) => log.push(String(value)),
      error: (value) => error.push(String(value)),
    },
  };
}

function successfulRunner({ ocr = 'Ａ\r\nB', qrStatus = 4 } = {}) {
  return (command, args) => {
    if (args[0] === '--version') return { status: 0, stdout: `${command} version`, stderr: '' };
    if (command === 'zbarimg') return { status: qrStatus, stdout: qrStatus === 0 ? 'decoded' : '', stderr: '' };
    if (command === 'tesseract') return { status: 0, stdout: ocr, stderr: '' };
    throw new Error(`unexpected tool ${command}`);
  };
}

function createScope() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'partner-redaction-test-'));
  const baseline = path.join(root, 'e2e/screenshots/baseline');
  const screenshots = path.join(root, 'e2e/screenshots');
  fs.mkdirSync(baseline, { recursive: true });
  fs.writeFileSync(path.join(root, 'e2e/partner-dashboard-handbook.spec.ts'), '// scope\n');

  const files = [];
  for (let index = 0; index < EXPECTED_GENERATED; index += 1) {
    const filename = `${GENERATED_PREFIX}case-${String(index).padStart(2, '0')}.png`;
    fs.writeFileSync(path.join(baseline, filename), PNG);
    files.push(filename);
  }
  for (const filename of ORIGINAL_SCREENSHOTS) {
    fs.writeFileSync(path.join(screenshots, filename), PNG);
    files.push(filename);
  }

  const manifestPath = path.join(baseline, 'partner-dashboard-handbook.handbook-redaction.json');
  const manifest = {
    version: 1,
    scope: 'partner-dashboard-handbook',
    ocrCommand: OCR_COMMAND,
    files: Object.fromEntries(files.map((filename) => [filename, { sha256: SHA, ocrTokens: ['A', 'B'] }])),
  };
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  return { baseline, files: files.sort((a, b) => a.localeCompare(b, 'en')), manifest, manifestPath, root };
}

function removeScope(scope) {
  fs.rmSync(scope.root, { recursive: true, force: true });
}

function verify(scope, overrides = {}) {
  const captured = silentOutput();
  const result = verifyPartnerScreenshots({
    repoRoot: scope.root,
    runTool: successfulRunner(),
    output: captured.output,
    ...overrides,
  });
  return { captured, result };
}

test('is inactive only when the complete Partner Wallets scope is absent', () => {
  const scope = { root: fs.mkdtempSync(path.join(os.tmpdir(), 'partner-redaction-empty-')) };
  try {
    const { captured, result } = verify(scope);
    assert.deepEqual(result, { active: false, count: 0 });
    assert.deepEqual(captured.log, ['partner handbook redaction gate: inactive (Partner Wallets scope absent)']);
  } finally {
    removeScope(scope);
  }
});

test('fails closed when the spec activates scope without baselines', () => {
  const scope = { root: fs.mkdtempSync(path.join(os.tmpdir(), 'partner-redaction-no-images-')) };
  try {
    fs.mkdirSync(path.join(scope.root, 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(scope.root, 'e2e/partner-dashboard-handbook.spec.ts'), '// scope\n');
    assert.throws(() => verify(scope), /scope is active but no .* baselines or approved design originals exist/u);
  } finally {
    removeScope(scope);
  }
});

test('rejects unknown CLI arguments without invoking external tools', () => {
  const scope = createScope();
  try {
    assert.throws(
      () => verify(scope, { args: ['--approve'], runTool: () => assert.fail('tool must not run') }),
      /unknown argument\(s\): --approve/u,
    );
  } finally {
    removeScope(scope);
  }
});

test('requires the generated dashboard and sign-in image floor independently of both historical design originals', () => {
  const scope = createScope();
  try {
    const generated = scope.files.filter((filename) => filename.startsWith(GENERATED_PREFIX));
    assert.equal(generated.length, EXPECTED_GENERATED);
    fs.rmSync(path.join(scope.baseline, generated[0]));
    for (const filename of ORIGINAL_SCREENSHOTS) {
      assert.equal(fs.existsSync(path.join(scope.root, 'e2e/screenshots', filename)), true);
    }

    assert.throws(
      () => verify(scope, { runTool: () => assert.fail('inventory validation must run before external tools') }),
      {
        message:
          `Partner Wallets inventory must contain at least ${EXPECTED_GENERATED} generated PNGs and ` +
          `both historical design originals (${ORIGINAL_SCREENSHOTS.join(', ')}); found ` +
          `${EXPECTED_GENERATED - 1} generated and ${ORIGINAL_SCREENSHOTS.length} scoped manual images`,
      },
    );
  } finally {
    removeScope(scope);
  }
});

test('requires both named historical design originals independently of the generated image floor', () => {
  const scope = createScope();
  try {
    fs.rmSync(path.join(scope.root, 'e2e/screenshots', ORIGINAL_SCREENSHOTS[0]));
    assert.throws(
      () => verify(scope),
      new RegExp(`at least ${EXPECTED_GENERATED} generated PNGs and both historical design originals`, 'u'),
    );
  } finally {
    removeScope(scope);
  }
});

test('rejects a third manual design image until reviewed fixture evidence is allowlisted', () => {
  const scope = createScope();
  try {
    const filename = `${MANUAL_PREFIX}tablet.png`;
    fs.writeFileSync(path.join(scope.root, 'e2e/screenshots', filename), PNG);

    assert.throws(() => verify(scope), /allowlist file set does not exactly match the scoped PNG set/u);

    scope.manifest.files[filename] = { sha256: SHA, ocrTokens: ['A', 'B'] };
    fs.writeFileSync(scope.manifestPath, JSON.stringify(scope.manifest));
    const { result } = verify(scope);
    assert.deepEqual(result, { active: true, bootstrap: false, count: EXPECTED_TOTAL + 1 });
  } finally {
    removeScope(scope);
  }
});

test('does not pull unrelated top-level legacy PNGs into the Partner Wallets audit', () => {
  const scope = createScope();
  try {
    fs.writeFileSync(path.join(scope.root, 'e2e/screenshots', 'legacy-dashboard.png'), PNG);
    const { result } = verify(scope);
    assert.deepEqual(result, { active: true, bootstrap: false, count: EXPECTED_TOTAL });
  } finally {
    removeScope(scope);
  }
});

test('accepts a new generated baseline when the manifest audits the complete observed set', () => {
  const scope = createScope();
  try {
    const filename = `${GENERATED_PREFIX}case-new.png`;
    fs.writeFileSync(path.join(scope.baseline, filename), PNG);
    scope.manifest.files[filename] = { sha256: SHA, ocrTokens: ['A', 'B'] };
    fs.writeFileSync(scope.manifestPath, JSON.stringify(scope.manifest));

    const { result } = verify(scope);
    assert.deepEqual(result, { active: true, bootstrap: false, count: EXPECTED_TOTAL + 1 });
  } finally {
    removeScope(scope);
  }
});

test('rejects a new generated baseline that is absent from the manifest', () => {
  const scope = createScope();
  try {
    fs.writeFileSync(path.join(scope.baseline, `${GENERATED_PREFIX}case-unapproved.png`), PNG);
    assert.throws(() => verify(scope), /allowlist file set does not exactly match the scoped PNG set/u);
  } finally {
    removeScope(scope);
  }
});

test('fails closed when an OCR/QR tool is unavailable or its version check exits nonzero', async (t) => {
  await t.test('spawn error', () => {
    const scope = createScope();
    try {
      assert.throws(
        () => verify(scope, { runTool: () => ({ error: new Error('ENOENT') }) }),
        /tesseract is required and could not run: ENOENT/u,
      );
    } finally {
      removeScope(scope);
    }
  });
  await t.test('runner exception', () => {
    const scope = createScope();
    try {
      assert.throws(
        () =>
          verify(scope, {
            runTool: () => {
              throw new Error('injected runner failure');
            },
          }),
        /tesseract is required and could not run: injected runner failure/u,
      );
    } finally {
      removeScope(scope);
    }
  });
  await t.test('version exit', () => {
    const scope = createScope();
    try {
      assert.throws(
        () => verify(scope, { runTool: () => ({ status: 9, stdout: '', stderr: 'bad version' }) }),
        /tesseract is required but its version check failed \(exit 9\): bad version/u,
      );
    } finally {
      removeScope(scope);
    }
  });
  await t.test('QR version exit', () => {
    const scope = createScope();
    try {
      const runner = (command) =>
        command === 'tesseract'
          ? { status: 0, stdout: 'tesseract version', stderr: '' }
          : { status: 7, stdout: '', stderr: 'zbar version failed' };
      assert.throws(
        () => verify(scope, { runTool: runner }),
        /zbarimg is required but its version check failed \(exit 7\): zbar version failed/u,
      );
    } finally {
      removeScope(scope);
    }
  });
});

test('rejects a scoped file without PNG magic bytes', () => {
  const scope = createScope();
  try {
    const filename = scope.files.find((name) => name.startsWith(GENERATED_PREFIX));
    fs.writeFileSync(path.join(scope.baseline, filename), 'not png');
    scope.manifest.files[filename].sha256 = crypto.createHash('sha256').update('not png').digest('hex');
    fs.writeFileSync(scope.manifestPath, JSON.stringify(scope.manifest));
    assert.throws(() => verify(scope), /is not a PNG/u);
  } finally {
    removeScope(scope);
  }
});

test('treats a decoded symbol and a QR decoder error as distinct failures', async (t) => {
  for (const [name, status, expected] of [
    ['symbol', 0, /contains a QR\/barcode/u],
    ['decoder error', 2, /QR decoding failed .* \(exit 2\)/u],
  ]) {
    await t.test(name, () => {
      const scope = createScope();
      try {
        assert.throws(() => verify(scope, { runTool: successfulRunner({ qrStatus: status }) }), expected);
      } finally {
        removeScope(scope);
      }
    });
  }
});

test('fails on OCR tool errors and empty normalized OCR', async (t) => {
  await t.test('OCR exit', () => {
    const scope = createScope();
    try {
      const runner = (command, args) => {
        if (args[0] === '--version') return { status: 0, stdout: 'version', stderr: '' };
        if (command === 'zbarimg') return { status: 4, stdout: '', stderr: '' };
        return { status: 3, stdout: '', stderr: 'ocr failed' };
      };
      assert.throws(() => verify(scope, { runTool: runner }), /OCR failed .* \(exit 3\): ocr failed/u);
    } finally {
      removeScope(scope);
    }
  });
  await t.test('empty normalized text', () => {
    const scope = createScope();
    try {
      assert.throws(() => verify(scope, { runTool: successfulRunner({ ocr: '\r\n  ' }) }), /produced no OCR tokens/u);
    } finally {
      removeScope(scope);
    }
  });
});

test('requires the complete allowlist header and each complete entry', async (t) => {
  await t.test('header', () => {
    const scope = createScope();
    try {
      delete scope.manifest.scope;
      fs.writeFileSync(scope.manifestPath, JSON.stringify(scope.manifest));
      assert.throws(() => verify(scope), /has an incomplete header/u);
    } finally {
      removeScope(scope);
    }
  });
  await t.test('entry', () => {
    const scope = createScope();
    try {
      scope.manifest.files[scope.files[0]].ocrTokens = [];
      fs.writeFileSync(scope.manifestPath, JSON.stringify(scope.manifest));
      assert.throws(() => verify(scope), /has an incomplete sha256\/ocrTokens allowlist entry/u);
    } finally {
      removeScope(scope);
    }
  });
});

test('fails closed when the manifest is missing or unparseable', async (t) => {
  await t.test('missing manifest', () => {
    const scope = createScope();
    try {
      fs.rmSync(scope.manifestPath);
      assert.throws(() => verify(scope), /missing reviewed allowlist/u);
    } finally {
      removeScope(scope);
    }
  });
  await t.test('unparseable manifest', () => {
    const scope = createScope();
    try {
      fs.writeFileSync(scope.manifestPath, '{');
      assert.throws(() => verify(scope), /cannot parse .*handbook-redaction\.json/u);
    } finally {
      removeScope(scope);
    }
  });
});

test('requires exact equality between the allowlist and discovered file sets', () => {
  const scope = createScope();
  try {
    delete scope.manifest.files[scope.files[0]];
    scope.manifest.files['unexpected.png'] = { sha256: SHA, ocrTokens: ['A', 'B'] };
    fs.writeFileSync(scope.manifestPath, JSON.stringify(scope.manifest));
    assert.throws(() => verify(scope), /allowlist file set does not exactly match/u);
  } finally {
    removeScope(scope);
  }
});

test('rejects SHA256 and normalized OCR token mismatches', async (t) => {
  await t.test('hash', () => {
    const scope = createScope();
    try {
      scope.manifest.files[scope.files[0]].sha256 = '0'.repeat(64);
      fs.writeFileSync(scope.manifestPath, JSON.stringify(scope.manifest));
      assert.throws(() => verify(scope), /SHA256 mismatch/u);
    } finally {
      removeScope(scope);
    }
  });
  await t.test('OCR', () => {
    const scope = createScope();
    try {
      scope.manifest.files[scope.files[0]].ocrTokens = ['different'];
      fs.writeFileSync(scope.manifestPath, JSON.stringify(scope.manifest));
      assert.throws(() => verify(scope), /OCR token mismatch/u);
    } finally {
      removeScope(scope);
    }
  });
});

test('approves the complete discovered image set with installed-tool semantics and normalized OCR', () => {
  const scope = createScope();
  try {
    const { captured, result } = verify(scope);
    assert.deepEqual(result, { active: true, bootstrap: false, count: EXPECTED_TOTAL });
    assert.equal(
      captured.log.at(-1),
      `partner handbook redaction gate: ${EXPECTED_TOTAL}/${EXPECTED_TOTAL} PNGs passed SHA256, decode, OCR allowlist and QR checks`,
    );
  } finally {
    removeScope(scope);
  }
});

test('bootstrap prints normalized review data without writing any scoped file', () => {
  const scope = createScope();
  try {
    const scopedPaths = scope.files.map((filename) => {
      const directory = ORIGINAL_SCREENSHOTS.includes(filename)
        ? path.join(scope.root, 'e2e/screenshots')
        : scope.baseline;
      return path.join(directory, filename);
    });
    const before = new Map(
      [scope.manifestPath, ...scopedPaths].map((filePath) => [filePath, fs.readFileSync(filePath)]),
    );
    const { captured, result } = verify(scope, { args: ['--bootstrap'] });
    assert.deepEqual(result, { active: true, bootstrap: true, count: EXPECTED_TOTAL });
    assert.match(captured.error[0], /read-only output/u);
    assert.equal(captured.log.filter((line) => line.startsWith('\nFILE ')).length, EXPECTED_TOTAL);
    assert.ok(captured.log.includes('OCR-TOKENS ["A","B"]'));
    for (const [filePath, bytes] of before) assert.deepEqual(fs.readFileSync(filePath), bytes);
  } finally {
    removeScope(scope);
  }
});
