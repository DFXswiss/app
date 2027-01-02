// The tests image of the full-stack harness hides the CPU feature SME from its browser (e2e-stack/images/playwright/
// hide-sme.c): the pinned Chromium crashes at the first camera frame on a machine with SME but without SVE. The library
// runs here on top of a stand-in that claims every feature bit, so the test needs no such machine.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
const SOURCE = new URL('e2e-stack/images/playwright/hide-sme.c', root).pathname;

const CLAIM_ALL = 'unsigned long getauxval(unsigned long type) { return type == 16 || type == 26 ? ~0UL : type; }\n';
const PROBE = [
  '#include <stdio.h>',
  '#include <sys/auxv.h>',
  'int main(void) { printf("%lx %lx %lx", getauxval(AT_HWCAP), getauxval(AT_HWCAP2), getauxval(6)); }',
  '',
].join('\n');

function featuresSeen(preload) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hide-sme-'));
  try {
    const at = (name) => path.join(dir, name);
    fs.writeFileSync(at('claim.c'), CLAIM_ALL);
    fs.writeFileSync(at('probe.c'), PROBE);
    const shared = ['-O2', '-Wall', '-Werror', '-shared', '-fPIC', '-o'];
    execFileSync('gcc', [...shared, at('claim.so'), at('claim.c')]);
    execFileSync('gcc', [...shared, at('hide.so'), SOURCE]);
    execFileSync('gcc', ['-o', at('probe'), at('probe.c')]);
    const libraries = preload.map((name) => at(name)).join(':');
    const out = execFileSync(at('probe'), { env: { LD_PRELOAD: libraries }, encoding: 'utf8' });
    return out.split(' ').map((value) => BigInt(`0x${value}`));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const linux = { skip: process.platform === 'linux' ? false : 'LD_PRELOAD and AT_HWCAP2 are Linux' };

test('hides every SME bit of AT_HWCAP2 and nothing else', linux, () => {
  const all = (1n << 64n) - 1n;
  assert.deepEqual(featuresSeen(['claim.so']), [all, all, 6n], 'the stand-in claims every feature');

  const [hwcap, hwcap2, other] = featuresSeen(['hide.so', 'claim.so']);
  const hidden = [];
  for (let bit = 0n; bit < 64n; bit += 1n) if (!(hwcap2 & (1n << bit))) hidden.push(Number(bit));
  assert.deepEqual(hidden, [23, 24, 25, 26, 27, 28, 29, 30, 37, 38, 39, 40, 41, 42]);
  assert.equal(hwcap, all, 'AT_HWCAP is passed on');
  assert.equal(other, 6n, 'every other value is passed on');
});

test('the tests image builds the library and loads it into every process', () => {
  const dockerfile = fs.readFileSync(new URL('e2e-stack/images/playwright/Dockerfile', root), 'utf8');
  assert.match(dockerfile, /\nCOPY e2e-stack\/images\/playwright\/hide-sme\.c \/hide-sme\.c\n/);
  const image = dockerfile.slice(dockerfile.indexOf('\nFROM mcr.microsoft.com/playwright:'));
  assert.match(image, /\nCOPY --from=hide-sme \/hide-sme\.so \/usr\/local\/lib\/hide-sme\.so\n/);
  assert.match(image, /\nENV LD_PRELOAD=\/usr\/local\/lib\/hide-sme\.so\n/);
});

test('the container names SME and SVE of an arm64 machine only', () => {
  const script = fs.readFileSync(new URL('e2e-stack/images/playwright/entrypoint.sh', root), 'utf8');
  const start = script.indexOf('_cpu_has() {');
  const end = script.indexOf('exec npx playwright test');
  assert.ok(start > 0 && end > start, 'the entrypoint still has the block');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpuinfo-'));
  const says = (machine, cpuinfo) => {
    const file = path.join(dir, 'cpuinfo');
    fs.writeFileSync(file, `${cpuinfo}\n`);
    const block = script.slice(start, end).replaceAll('/proc/cpuinfo', file);
    const out = execFileSync('bash', ['-c', `set -euo pipefail\nuname() { echo ${machine}; }\n${block}`], {
      encoding: 'utf8',
    });
    return out.slice(out.indexOf('SME:')).trim();
  };
  try {
    const features = 'processor\t: 0\nFeatures\t: fp asimd';
    assert.equal(says('aarch64', `${features} sme smei16i64 sme2`), 'SME: yes, hidden from the browser, SVE: no');
    assert.equal(says('aarch64', `${features} sve sme`), 'SME: yes, hidden from the browser, SVE: yes');
    // A feature that only starts like one of them, and a word of another line.
    assert.equal(says('aarch64', `${features} smei16i64 sve2\nmodel name\t: sme sve`), 'SME: no, SVE: no');
    assert.equal(says('x86_64', 'flags\t\t: fpu sme sev'), 'SME: no, SVE: no');
    assert.equal(says('x86_64', `${features} sme`), 'SME: no, SVE: no');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
