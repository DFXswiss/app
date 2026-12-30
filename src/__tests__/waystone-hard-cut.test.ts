import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

// The hard cut of the Waystone network of the wallet (owner decision of 2026-12-20, DEV only): the triple identity of
// DFX test network v2 (WaystoneTripleWallet of @dfx.swiss/wallet, secp256k1 + P-521 + SHRINCS) is the only one. No file
// of the app may use another Waystone identity of the package, its version, key type or codes, or the package's
// key-type option: not the earlier single-key stable identity (WaystoneSharedWallet), not the disposable keys of the
// live wallet (WaystoneLiveWallet), not the experiment or the offline demo. Only util/waystone-wallet.ts imports the
// package's Waystone class. Test files are not scanned: they name the earlier identity to prove it is refused.

const SRC = join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) ? [path] : [];
  });
}

const FORBIDDEN: [string, RegExp][] = [
  ['the earlier stable identity', /\bWaystoneSharedWallet\b|\bWAYSTONE_SHARED_[A-Z_]+\b/],
  ['its version', /waystone-shared\/v1/],
  ['its codes', /['"`]waystone-shared-[a-z-]+['"`]/],
  ['the disposable keys', /\bWaystoneLiveWallet\b/],
  ['the experiment', /\bWaystoneRegtestExperiment\b/],
  ['the offline demo', /\brunWaystoneOfflineDemo\b/],
  ['a key derivation of the app', /\bwithWaystone[A-Za-z]*Key\b|\bwaystone[A-Za-z]*SecretKey[A-Za-z0-9]*\b/],
];

describe('the hard cut of Waystone in the app', () => {
  const files = sourceFiles(SRC);

  it('finds the source files it checks', () => {
    expect(files.map((file) => relative(SRC, file))).toEqual(
      expect.arrayContaining(['util/waystone-wallet.ts', 'components/home/wallet/passkey-waystone.tsx']),
    );
  });

  it.each(FORBIDDEN)('no app file uses %s', (_what, pattern) => {
    const offenders = files
      .filter((file) => pattern.test(readFileSync(file, 'utf8')))
      .map((file) => relative(SRC, file));
    expect(offenders).toEqual([]);
  });

  it('only the adapter imports the triple wallet of the package, and never with a key type option', () => {
    const imports = /import\s*\{[^}]*\bWaystoneTripleWallet\b[^}]*\}\s*from\s*'@dfx\.swiss\/wallet'/;
    const users = files.filter((file) => imports.test(readFileSync(file, 'utf8'))).map((file) => relative(SRC, file));
    expect(users).toEqual(['util/waystone-wallet.ts']);
    const adapter = readFileSync(join(SRC, 'util', 'waystone-wallet.ts'), 'utf8');
    expect(adapter).toMatch(/WaystoneTripleWallet\.open\(/);
    expect(adapter).not.toMatch(/\bkeyType\s*:/);
  });
});
