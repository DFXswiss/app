import { WAYSTONE_RULES_VERSION as PACKAGE_RULES_VERSION, WAYSTONE_SPECS } from '@dfx.swiss/wallet';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

// One Waystone identity of the wallet: the triple key of the published BIP drafts (WaystoneTripleWallet of
// @dfx.swiss/wallet, key type 0x43: secp256k1 + secp521r1 + SHRINCS, stateless) on the DFX test network v3. No file of
// the app may use another Waystone identity of the package, its version, key type or codes, or the package's key-type
// option: not an identity of an earlier generation (WaystoneSharedWallet; the triple key of the DFX test network v2 with
// its key version 0xa7), not the disposable keys of the live wallet (WaystoneLiveWallet), not the experiment or the
// offline demo. Only util/waystone-wallet.ts imports the package's Waystone class. Test files are not scanned: they name
// earlier identities to prove they are refused.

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
  // Not `waystone-triple/v2`: the package keeps that name for the derivation of the three secret keys, which is unchanged.
  ['the key version or domain of the DFX test network v2', /\b0xa7\b|4c93a7|DFX\/Waystone\/v2/i],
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

  // A list that names a hosted environment opens Bitcoin and Spark regtest there for every consumer of the package that
  // gets it, on DEV and STG. So the app names such a list once, for the Waystone wallet alone: no key ring, Esplora
  // client, Spark session, imported or password wallet or wallet-api sign-in has one.
  it('only the triple wallet gets the list of environments that admit regtest', () => {
    const listed = /\bregtestEnvs\b|\bWAYSTONE_REGTEST_ENVS\b|\bDEFAULT_REGTEST_ENVS\b|\bisRegtestAllowed\b/;
    const users = files.filter((file) => listed.test(readFileSync(file, 'utf8'))).map((file) => relative(SRC, file));
    expect(users).toEqual(['util/waystone-wallet.ts']);
    const adapter = readFileSync(join(SRC, 'util', 'waystone-wallet.ts'), 'utf8');
    expect(adapter).toMatch(/WaystoneTripleWallet\.open\(\s*\{[^{}]*\bregtestEnvs: WAYSTONE_REGTEST_ENVS,[^{}]*\}/);
    expect(adapter.match(/\bregtestEnvs\b/g)).toHaveLength(1);
    // The list itself: its declaration, the check of the page's environment and that one option; no other file gets it.
    expect(adapter.match(/\bWAYSTONE_REGTEST_ENVS\b/g)).toHaveLength(3);
    expect(adapter).toMatch(/^const WAYSTONE_REGTEST_ENVS\b/m);
  });

  it('the adapter speaks the rules generation 3, and only it', () => {
    const adapter = readFileSync(join(SRC, 'util', 'waystone-wallet.ts'), 'utf8');
    expect(adapter.match(/WAYSTONE_RULES_VERSION = \d+/g)).toEqual(['WAYSTONE_RULES_VERSION = 3']);
    // The installed package follows the same generation.
    expect(PACKAGE_RULES_VERSION).toBe(3);
  });

  it('the documentation pins the four drafts to their commits, those the installed package names', () => {
    const docs = readFileSync(join(SRC, '..', 'docs', 'passkey-wallet.md'), 'utf8');
    for (const commit of [
      '411ae09456b249a0410ce0a06d2600cd4137f228',
      'e656aaba7c9838165a531de302e754f3c4307cac',
      '32ad551193791e36c4aad572d3f42951129798d9',
      '19e39029f73ff8a1b096ec67798d8d9675955406',
    ]) {
      expect(docs.split(commit)).toHaveLength(2);
      expect(JSON.stringify(WAYSTONE_SPECS)).toContain(commit);
    }
  });
});
