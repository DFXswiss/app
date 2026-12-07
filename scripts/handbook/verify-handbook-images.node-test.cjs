'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  COMMANDS,
  HEADER,
  OCR_PASSES,
  decodeQrPayloads,
  normalizeOcrTokens,
  runCli,
  verifyHandbookImages,
} = require('./verify-handbook-images.cjs');

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function makePng(width = 1, height = 1) {
  const png = Buffer.alloc(24);
  PNG_MAGIC.copy(png);
  png.writeUInt32BE(13, 8);
  png.write('IHDR', 12, 'ascii');
  png.writeUInt32BE(width, 16);
  png.writeUInt32BE(height, 20);
  return png;
}

const PNG = makePng();
const SHA = crypto.createHash('sha256').update(PNG).digest('hex');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');
const DEFAULT_OCR = {
  original: ['A', 'B'],
  gray3x: ['gray', 'text'],
  threshold3x: ['threshold', 'text'],
};

function captureOutput() {
  const log = [];
  const error = [];
  return {
    error,
    log,
    output: {
      error: (value) => error.push(String(value)),
      log: (value) => log.push(String(value)),
    },
  };
}

function entry(overrides = {}) {
  return {
    sha256: SHA,
    qr: [],
    ocr: { ...DEFAULT_OCR },
    ...overrides,
  };
}

function createScope(fileNames = ['nested/a.PNG']) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-image-test-'));
  const outputDir = path.join(root, 'out');
  const manifestPath = path.join(root, 'handbook-image-allowlist.json');
  fs.mkdirSync(outputDir, { recursive: true });
  for (const fileName of fileNames) {
    const filePath = path.join(outputDir, ...fileName.split('/'));
    const bytes = path.extname(fileName).toLowerCase() === '.svg' ? SVG : PNG;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, bytes);
  }
  const manifest = {
    ...HEADER,
    files: Object.fromEntries(
      fileNames.sort().map((fileName) => {
        const bytes = path.extname(fileName).toLowerCase() === '.svg' ? SVG : PNG;
        return [fileName, entry({ sha256: crypto.createHash('sha256').update(bytes).digest('hex') })];
      }),
    ),
  };
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return { manifest, manifestPath, outputDir, root };
}

function removeScope(scope) {
  fs.rmSync(scope.root, { recursive: true, force: true });
}

function writeManifest(scope) {
  fs.writeFileSync(scope.manifestPath, `${JSON.stringify(scope.manifest, null, 2)}\n`);
}

function replacePng(scope, width, height, overrides = {}) {
  const png = makePng(width, height);
  const key = 'nested/a.PNG';
  fs.writeFileSync(path.join(scope.outputDir, ...key.split('/')), png);
  scope.manifest.files[key] = entry({
    sha256: crypto.createHash('sha256').update(png).digest('hex'),
    ...overrides,
  });
  writeManifest(scope);
  return png;
}

function makeRunner(options = {}) {
  const calls = [];
  const temporaryDirectories = [];
  const runner = (command, args) => {
    calls.push({ args, command });
    if (options.throwCommand === command) throw new Error('injected missing tool');
    if (options.noResultCommand === command) return undefined;
    if (options.errorCommand === command) return { error: new Error('ENOENT') };
    if (args[0] === '--version') {
      if (options.failVersion === command) {
        return options.versionErrorOnStderr
          ? { status: 9, stderr: 'bad version', stdout: '' }
          : { status: 9, stderr: '', stdout: 'bad version' };
      }
      return { status: 0, stderr: '', stdout: `${command} version` };
    }
    if (command === 'zbarimg') {
      return {
        status: options.qrStatus ?? 4,
        stderr: options.qrError || '',
        stdout: typeof options.qrText === 'function' ? options.qrText(args.at(-1)) : options.qrText || '',
      };
    }
    if (command === 'convert') {
      if (args.includes('-density')) {
        temporaryDirectories.push(path.dirname(args.at(-1)));
        if (options.failRasterize) return { status: 10, stderr: 'rasterize failed', stdout: '' };
        fs.writeFileSync(args.at(-1), options.rasterizedPng || PNG);
        return { status: 0, stderr: '', stdout: '' };
      }
      if (args.includes('-crop')) {
        temporaryDirectories.push(path.dirname(args.at(-1)));
        if (options.failCrop) return { status: 8, stderr: 'crop failed', stdout: '' };
        return { status: 0, stderr: '', stdout: '' };
      }
      const pass = args.includes('-threshold') ? 'threshold3x' : 'gray3x';
      temporaryDirectories.push(path.dirname(args.at(-1)));
      if (options.failConvert === pass) return { status: 7, stderr: `${pass} conversion failed`, stdout: '' };
      return { status: 0, stderr: '', stdout: '' };
    }
    if (command === 'tesseract') {
      const base = path.basename(args[0]);
      const pass = base.startsWith('gray3x') ? 'gray3x' : base.startsWith('threshold3x') ? 'threshold3x' : 'original';
      if (options.failOcr === pass) return { status: 6, stderr: '', stdout: `${pass} OCR failed` };
      const text =
        typeof options.ocr === 'function'
          ? options.ocr(pass, args[0])
          : {
              original: 'Ａ\r\nB',
              gray3x: 'gray text',
              threshold3x: 'threshold text',
              ...options.ocr,
            }[pass];
      return { status: 0, stderr: '', stdout: text };
    }
    throw new Error(`unexpected command ${command}`);
  };
  return { calls, runner, temporaryDirectories };
}

function verify(scope, options = {}) {
  const captured = captureOutput();
  const tools = makeRunner(options.tools);
  const result = verifyHandbookImages({
    manifestPath: scope.manifestPath,
    output: captured.output,
    outputDir: scope.outputDir,
    runTool: tools.runner,
    ...options.verify,
  });
  return { captured, result, tools };
}

test('normalizes OCR text and preserves decoded QR payload order', () => {
  assert.deepEqual(normalizeOcrTokens(' Ａ\r\n B\tC '), ['A', 'B', 'C']);
  assert.deepEqual(normalizeOcrTokens(' \r\n '), []);
  assert.deepEqual(decodeQrPayloads('first\r\nsecond\n'), ['first', 'second']);
  assert.deepEqual(decodeQrPayloads('single'), ['single']);
});

test('audits a recursive, sorted inventory with every tool and removes temporary files', () => {
  const scope = createScope(['z.png', 'nested/a.PNG']);
  try {
    fs.writeFileSync(path.join(scope.outputDir, 'ignored.txt'), 'not an image');
    fs.symlinkSync('ignored.txt', path.join(scope.outputDir, 'ignored-link'));
    scope.manifest.files['nested/a.PNG'].qr = ['first', 'second'];
    scope.manifest.files['z.png'].qr = ['first', 'second'];
    writeManifest(scope);

    const { captured, result, tools } = verify(scope, {
      tools: { qrStatus: 0, qrText: 'first\r\nsecond\n' },
    });

    assert.deepEqual(result, { bootstrap: false, count: 2 });
    assert.equal(captured.log.at(-1), 'handbook image redaction gate: 2/2 published images approved');
    assert.deepEqual(
      tools.calls.slice(0, 3).map(({ command }) => command),
      ['tesseract', 'zbarimg', 'convert'],
    );
    assert.equal(tools.calls.filter(({ command }) => command === 'zbarimg').length, 3);
    assert.equal(tools.calls.filter(({ command }) => command === 'tesseract').length, 7);
    assert.equal(tools.calls.filter(({ command }) => command === 'convert').length, 5);
    assert.ok(tools.temporaryDirectories.every((directory) => !fs.existsSync(directory)));
  } finally {
    removeScope(scope);
  }
});

test('inventories SVGs case-insensitively, hashes their bytes, and audits one rasterized PNG', () => {
  const scope = createScope(['assets/logo.SvG']);
  try {
    const { result, tools } = verify(scope);

    assert.deepEqual(result, { bootstrap: false, count: 1 });
    assert.equal(scope.manifest.files['assets/logo.SvG'].sha256, crypto.createHash('sha256').update(SVG).digest('hex'));
    const rasterizeCall = tools.calls.find(({ args }) => args.includes('-density'));
    assert.deepEqual(rasterizeCall, {
      command: 'convert',
      args: [
        '-density',
        '144',
        '-background',
        'white',
        '-flatten',
        path.join(scope.outputDir, 'assets/logo.SvG'),
        path.join(path.dirname(rasterizeCall.args.at(-1)), 'svg.png'),
      ],
    });
    assert.equal(tools.calls.filter(({ command }) => command === 'zbarimg').length, 2);
    assert.equal(tools.calls.filter(({ command }) => command === 'tesseract').length, 4);
    assert.ok(tools.temporaryDirectories.every((directory) => !fs.existsSync(directory)));
  } finally {
    removeScope(scope);
  }
});

test('reads the IHDR dimensions, decodes QR once from the full image and concatenates tiled OCR', () => {
  const scope = createScope();
  try {
    const png = replacePng(scope, 1440, 10000, {
      tiles: 4,
      qr: ['full-image'],
      ocr: {
        original: ['original-0000', 'original-0001', 'original-0002', 'original-0003'],
        gray3x: ['gray3x-0000', 'gray3x-0001', 'gray3x-0002', 'gray3x-0003'],
        threshold3x: ['threshold3x-0000', 'threshold3x-0001', 'threshold3x-0002', 'threshold3x-0003'],
      },
    });
    const { result, tools } = verify(scope, {
      tools: {
        qrStatus: 0,
        qrText: () => 'full-image\n',
        ocr: (pass, filePath) => `${pass}-${path.basename(filePath).match(/\d{4}/u)[0]}`,
      },
    });

    assert.deepEqual(result, { bootstrap: false, count: 1 });
    assert.equal(crypto.createHash('sha256').update(png).digest('hex'), scope.manifest.files['nested/a.PNG'].sha256);
    const cropCalls = tools.calls.filter(({ args }) => args.includes('-crop'));
    assert.deepEqual(
      cropCalls.map(({ args }) => args.slice(1, 4)),
      [
        ['-crop', '1440x3000+0+0', '+repage'],
        ['-crop', '1440x3000+0+2500', '+repage'],
        ['-crop', '1440x3000+0+5000', '+repage'],
        ['-crop', '1440x3000+0+7000', '+repage'],
      ],
    );
    assert.deepEqual(
      cropCalls.map(({ args }) => path.basename(args.at(-1))),
      ['tile-0000.png', 'tile-0001.png', 'tile-0002.png', 'tile-0003.png'],
    );
    const qrCalls = tools.calls.filter(({ command, args }) => command === 'zbarimg' && args[0] !== '--version');
    assert.equal(qrCalls.length, 1);
    assert.equal(qrCalls[0].args.at(-1), path.join(scope.outputDir, 'nested/a.PNG'));
    assert.doesNotMatch(qrCalls[0].args.at(-1), /tile/u);
    assert.ok(tools.temporaryDirectories.every((directory) => !fs.existsSync(directory)));
  } finally {
    removeScope(scope);
  }
});

test('does not duplicate the final tile when its 3000-pixel height begins on an exact step', () => {
  const scope = createScope();
  try {
    replacePng(scope, 100, 8000, {
      tiles: 3,
      ocr: {
        original: ['A', 'B', 'A', 'B', 'A', 'B'],
        gray3x: ['gray', 'text', 'gray', 'text', 'gray', 'text'],
        threshold3x: ['threshold', 'text', 'threshold', 'text', 'threshold', 'text'],
      },
    });
    const { tools } = verify(scope);
    assert.deepEqual(
      tools.calls.filter(({ args }) => args.includes('-crop')).map(({ args }) => args[2]),
      ['100x3000+0+0', '100x3000+0+2500', '100x3000+0+5000'],
    );
  } finally {
    removeScope(scope);
  }
});

test('decodes QR once from the full rasterized SVG and applies overlapping tiles only to OCR', () => {
  const scope = createScope(['assets/tall.svg']);
  try {
    scope.manifest.files['assets/tall.svg'] = entry({
      sha256: crypto.createHash('sha256').update(SVG).digest('hex'),
      tiles: 2,
      ocr: {
        original: ['A', 'B', 'A', 'B'],
        gray3x: ['gray', 'text', 'gray', 'text'],
        threshold3x: ['threshold', 'text', 'threshold', 'text'],
      },
    });
    writeManifest(scope);
    const { tools } = verify(scope, { tools: { rasterizedPng: makePng(200, 4001) } });
    assert.deepEqual(
      tools.calls.filter(({ args }) => args.includes('-crop')).map(({ args }) => args[2]),
      ['200x3000+0+0', '200x3000+0+1001'],
    );
    const rasterizeCall = tools.calls.find(({ args }) => args.includes('-density'));
    const qrCalls = tools.calls.filter(({ command, args }) => command === 'zbarimg' && args[0] !== '--version');
    assert.equal(qrCalls.length, 1);
    assert.equal(qrCalls[0].args.at(-1), rasterizeCall.args.at(-1));
    assert.doesNotMatch(qrCalls[0].args.at(-1), /tile/u);
  } finally {
    removeScope(scope);
  }
});

test('bootstrap prints one complete JSON object without reading or writing an allowlist', () => {
  const scope = createScope();
  try {
    fs.rmSync(scope.manifestPath);
    const captured = captureOutput();
    const tools = makeRunner();
    const before = fs.readFileSync(path.join(scope.outputDir, 'nested/a.PNG'));
    const result = verifyHandbookImages({
      bootstrap: true,
      manifestPath: scope.manifestPath,
      output: captured.output,
      outputDir: scope.outputDir,
      runTool: tools.runner,
    });

    assert.equal(captured.log.length, 1);
    assert.deepEqual(JSON.parse(captured.log[0]), {
      version: 2,
      scope: 'handbook',
      commands: COMMANDS,
      files: { 'nested/a.PNG': entry() },
    });
    assert.deepEqual(result.manifest, JSON.parse(captured.log[0]));
    assert.deepEqual({ bootstrap: result.bootstrap, count: result.count }, { bootstrap: true, count: 1 });
    assert.equal(fs.existsSync(scope.manifestPath), false);
    assert.deepEqual(fs.readFileSync(path.join(scope.outputDir, 'nested/a.PNG')), before);
  } finally {
    removeScope(scope);
  }
});

test('rejects a missing output directory, a file in its place, and an empty inventory', async (t) => {
  await t.test('missing', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-image-missing-'));
    try {
      assert.throws(
        () => verifyHandbookImages({ outputDir: path.join(root, 'absent') }),
        /output directory does not exist/u,
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  await t.test('file', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-image-file-'));
    try {
      const filePath = path.join(root, 'file');
      fs.writeFileSync(filePath, 'x');
      assert.throws(() => verifyHandbookImages({ outputDir: filePath }), /output directory does not exist/u);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  await t.test('empty', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-image-empty-'));
    try {
      assert.throws(() => verifyHandbookImages({ outputDir: root }), /no handbook images found/u);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

test('rejects unsupported raster formats and invalid PNG headers', async (t) => {
  await t.test('unsupported image', () => {
    const scope = createScope(['photo.webp']);
    try {
      assert.throws(() => verify(scope), /photo\.webp uses unsupported raster format \.webp/u);
    } finally {
      removeScope(scope);
    }
  });

  await t.test('invalid PNG', () => {
    const scope = createScope();
    try {
      fs.writeFileSync(path.join(scope.outputDir, 'nested/a.PNG'), 'not png');
      scope.manifest.files['nested/a.PNG'].sha256 = crypto.createHash('sha256').update('not png').digest('hex');
      writeManifest(scope);
      assert.throws(() => verify(scope), /nested\/a\.PNG is not a PNG/u);
    } finally {
      removeScope(scope);
    }
  });

  await t.test('too short for IHDR', () => {
    const scope = createScope();
    try {
      fs.writeFileSync(path.join(scope.outputDir, 'nested/a.PNG'), PNG_MAGIC);
      assert.throws(() => verify(scope), /nested\/a\.PNG is too short to contain a PNG IHDR chunk/u);
    } finally {
      removeScope(scope);
    }
  });

  await t.test('corrupt IHDR', () => {
    const scope = createScope();
    try {
      const corrupt = Buffer.from(PNG);
      corrupt.write('NOPE', 12, 'ascii');
      fs.writeFileSync(path.join(scope.outputDir, 'nested/a.PNG'), corrupt);
      assert.throws(() => verify(scope), /nested\/a\.PNG has a corrupt PNG IHDR chunk/u);
    } finally {
      removeScope(scope);
    }
  });
});

test('fails loudly for missing tools and failing version checks', async (t) => {
  for (const [name, tools, expected] of [
    ['runner exception', { throwCommand: 'tesseract' }, /tesseract is required and could not run: injected/u],
    ['no runner result', { noResultCommand: 'tesseract' }, /tesseract is required and could not run: no result/u],
    ['spawn error', { errorCommand: 'tesseract' }, /tesseract is required and could not run: ENOENT/u],
    [
      'tesseract version',
      { failVersion: 'tesseract', versionErrorOnStderr: true },
      /tesseract .* version check failed .* bad version/u,
    ],
    ['zbar version', { failVersion: 'zbarimg' }, /zbarimg .* version check failed .* bad version/u],
    ['convert version', { failVersion: 'convert' }, /convert .* version check failed .* bad version/u],
  ]) {
    await t.test(name, () => {
      const scope = createScope();
      try {
        assert.throws(() => verify(scope, { tools }), expected);
      } finally {
        removeScope(scope);
      }
    });
  }
});

test('fails on QR, tesseract, and convert execution errors and still cleans temporary files', async (t) => {
  for (const [name, tools, expected] of [
    ['zbar', { qrError: 'decoder failed', qrStatus: 2 }, /QR decoding failed .*\(exit 2\).*decoder failed/su],
    ['zbar stdout', { qrStatus: 3, qrText: 'decoder stdout' }, /QR decoding failed .* decoder stdout/su],
    ['original OCR', { failOcr: 'original' }, /OCR original failed .* original OCR failed/su],
    ['gray OCR', { failOcr: 'gray3x' }, /OCR gray3x failed .* gray3x OCR failed/su],
    ['threshold OCR', { failOcr: 'threshold3x' }, /OCR threshold3x failed .* threshold3x OCR failed/su],
    ['gray convert', { failConvert: 'gray3x' }, /gray3x conversion failed .*\(exit 7\)/su],
    ['threshold convert', { failConvert: 'threshold3x' }, /threshold3x conversion failed .*\(exit 7\)/su],
  ]) {
    await t.test(name, () => {
      const scope = createScope();
      const runner = makeRunner(tools);
      try {
        assert.throws(
          () =>
            verifyHandbookImages({
              manifestPath: scope.manifestPath,
              outputDir: scope.outputDir,
              runTool: runner.runner,
            }),
          expected,
        );
        assert.ok(runner.temporaryDirectories.every((directory) => !fs.existsSync(directory)));
      } finally {
        removeScope(scope);
      }
    });
  }

  await t.test('tile crop', () => {
    const scope = createScope();
    const runner = makeRunner({ failCrop: true });
    try {
      replacePng(scope, 1440, 4001);
      assert.throws(
        () =>
          verifyHandbookImages({
            manifestPath: scope.manifestPath,
            outputDir: scope.outputDir,
            runTool: runner.runner,
          }),
        /ImageMagick tile crop failed .*\(exit 8\).*crop failed/su,
      );
      assert.ok(runner.temporaryDirectories.every((directory) => !fs.existsSync(directory)));
    } finally {
      removeScope(scope);
    }
  });

  await t.test('SVG rasterization', () => {
    const scope = createScope(['assets/logo.svg']);
    const runner = makeRunner({ failRasterize: true });
    try {
      assert.throws(
        () =>
          verifyHandbookImages({
            manifestPath: scope.manifestPath,
            outputDir: scope.outputDir,
            runTool: runner.runner,
          }),
        /ImageMagick SVG rasterization failed .*\(exit 10\).*rasterize failed/su,
      );
      assert.ok(runner.temporaryDirectories.every((directory) => !fs.existsSync(directory)));
    } finally {
      removeScope(scope);
    }
  });
});

test('reports QR mismatches in both directions', async (t) => {
  await t.test('new payload', () => {
    const scope = createScope();
    try {
      assert.throws(
        () => verify(scope, { tools: { qrStatus: 0, qrText: 'new-payload\n' } }),
        /qr mismatch[\s\S]*expected: \[\][\s\S]*actual:   \["new-payload"\]/u,
      );
    } finally {
      removeScope(scope);
    }
  });

  await t.test('removed payload', () => {
    const scope = createScope();
    try {
      scope.manifest.files['nested/a.PNG'].qr = ['old-payload'];
      writeManifest(scope);
      assert.throws(() => verify(scope), /qr mismatch[\s\S]*expected: \["old-payload"\][\s\S]*actual:   \[\]/u);
    } finally {
      removeScope(scope);
    }
  });
});

test('reports an OCR mismatch for each pass', async (t) => {
  for (const pass of OCR_PASSES) {
    await t.test(pass, () => {
      const scope = createScope();
      try {
        scope.manifest.files['nested/a.PNG'].ocr[pass] = ['different'];
        writeManifest(scope);
        assert.throws(() => verify(scope), new RegExp(`ocr\\.${pass} mismatch`, 'u'));
      } finally {
        removeScope(scope);
      }
    });
  }

  await t.test('missing OCR object', () => {
    const scope = createScope();
    try {
      scope.manifest.files['nested/a.PNG'].ocr = null;
      writeManifest(scope);
      assert.throws(() => verify(scope), /ocr\.original mismatch/u);
    } finally {
      removeScope(scope);
    }
  });
});

test('fails on a missing, invalid, or mismatched manifest header', async (t) => {
  await t.test('missing', () => {
    const scope = createScope();
    try {
      fs.rmSync(scope.manifestPath);
      assert.throws(() => verify(scope), /missing reviewed allowlist/u);
    } finally {
      removeScope(scope);
    }
  });

  await t.test('invalid JSON', () => {
    const scope = createScope();
    try {
      fs.writeFileSync(scope.manifestPath, '{');
      assert.throws(() => verify(scope), /cannot parse/u);
    } finally {
      removeScope(scope);
    }
  });

  for (const [name, mutate] of [
    ['null manifest', (scope) => fs.writeFileSync(scope.manifestPath, 'null')],
    ['string manifest', (scope) => fs.writeFileSync(scope.manifestPath, '"invalid"')],
    [
      'wrong version',
      (scope) => {
        scope.manifest.version = 1;
        writeManifest(scope);
      },
    ],
    [
      'extra header field',
      (scope) => {
        scope.manifest.extra = true;
        writeManifest(scope);
      },
    ],
    [
      'missing files',
      (scope) => {
        delete scope.manifest.files;
        writeManifest(scope);
      },
    ],
    [
      'null files',
      (scope) => {
        scope.manifest.files = null;
        writeManifest(scope);
      },
    ],
    [
      'string files',
      (scope) => {
        scope.manifest.files = 'invalid';
        writeManifest(scope);
      },
    ],
    [
      'array files',
      (scope) => {
        scope.manifest.files = [];
        writeManifest(scope);
      },
    ],
  ]) {
    await t.test(name, () => {
      const scope = createScope();
      try {
        mutate(scope);
        assert.throws(() => verify(scope), /allowlist header mismatch/u);
      } finally {
        removeScope(scope);
      }
    });
  }
});

test('lists keys missing from either side of the image inventory', async (t) => {
  await t.test('missing from allowlist', () => {
    const scope = createScope();
    try {
      delete scope.manifest.files['nested/a.PNG'];
      writeManifest(scope);
      assert.throws(
        () => verify(scope),
        /missing from allowlist: \["nested\/a\.PNG"\][\s\S]*missing from output:    \[\]/u,
      );
    } finally {
      removeScope(scope);
    }
  });

  await t.test('missing from output', () => {
    const scope = createScope();
    try {
      scope.manifest.files['gone.png'] = entry();
      writeManifest(scope);
      assert.throws(() => verify(scope), /missing from allowlist: \[\][\s\S]*missing from output:    \["gone\.png"\]/u);
    } finally {
      removeScope(scope);
    }
  });
});

test('reports SHA and exact entry-shape mismatches', async (t) => {
  await t.test('SHA', () => {
    const scope = createScope();
    try {
      scope.manifest.files['nested/a.PNG'].sha256 = '0'.repeat(64);
      writeManifest(scope);
      assert.throws(() => verify(scope), /sha256 mismatch/u);
    } finally {
      removeScope(scope);
    }
  });

  await t.test('tiles', () => {
    const scope = createScope();
    try {
      replacePng(scope, 1440, 4001, { tiles: 3 });
      assert.throws(() => verify(scope), /tiles mismatch[\s\S]*expected: 3[\s\S]*actual:   2/u);
    } finally {
      removeScope(scope);
    }
  });

  await t.test('entry fields', () => {
    const scope = createScope();
    try {
      scope.manifest.files['nested/a.PNG'].extra = true;
      writeManifest(scope);
      assert.throws(() => verify(scope), /entry fields mismatch/u);
    } finally {
      removeScope(scope);
    }
  });

  await t.test('OCR fields', () => {
    const scope = createScope();
    try {
      scope.manifest.files['nested/a.PNG'].ocr.extra = [];
      writeManifest(scope);
      assert.throws(() => verify(scope), /ocr fields mismatch/u);
    } finally {
      removeScope(scope);
    }
  });
});

test('CLI sets a success or failure exit code and rejects invalid arguments', async (t) => {
  await t.test('success', () => {
    const scope = createScope();
    const captured = captureOutput();
    const processLike = {};
    try {
      const result = runCli([scope.outputDir], {
        manifestPath: scope.manifestPath,
        output: captured.output,
        processLike,
        runTool: makeRunner().runner,
      });
      assert.deepEqual(result, { bootstrap: false, count: 1 });
      assert.equal(processLike.exitCode, 0);
    } finally {
      removeScope(scope);
    }
  });

  await t.test('bootstrap', () => {
    const scope = createScope();
    const captured = captureOutput();
    const processLike = {};
    try {
      fs.rmSync(scope.manifestPath);
      const result = runCli([scope.outputDir, '--bootstrap'], {
        manifestPath: scope.manifestPath,
        output: captured.output,
        processLike,
        runTool: makeRunner().runner,
      });
      assert.deepEqual({ bootstrap: result.bootstrap, count: result.count }, { bootstrap: true, count: 1 });
      assert.equal(processLike.exitCode, 0);
    } finally {
      removeScope(scope);
    }
  });

  for (const argv of [[], ['--unknown'], ['one', 'two']]) {
    await t.test(`invalid ${JSON.stringify(argv)}`, () => {
      const captured = captureOutput();
      const processLike = {};
      assert.equal(runCli(argv, { output: captured.output, processLike }), undefined);
      assert.equal(processLike.exitCode, 1);
      assert.match(captured.error[0], /usage: node scripts\/handbook\/verify-handbook-images/u);
    });
  }
});
