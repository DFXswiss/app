import { readFileSync } from 'fs';
import { join } from 'path';

// The Waystone network of the wallet (passkey-waystone.tsx, src/util/waystone-wallet.ts) and the wallet's Bitcoin networks
// run the published package bytes of @dfx.swiss/wallet 2.0.0-beta.0, @dfx.swiss/core 2.0.0-beta.0 and @dfx.swiss/react
// 2.0.0-beta.0: the release of DFXswiss/packages#393 (squash e66e501: Mutinynet, the hosted network mapping with Bitcoin
// mainnet on DEV, STG and PRD, the KeyRing sibling and the typed wallet settings), release commit 259e0bd, the `gitHead`
// of all three; the wallet's dependency @dfx.swiss/waystone 0.2.0-beta.3 is the release of acbf729. Waystone keeps the
// triple identity of DFX test network v2 (WaystoneTripleWallet, DFXswiss/packages#392). The lock file pins each to its
// registry tarball by its SHA-512 (npm ci refuses a tarball with other bytes). The values below are the registry's
// `dist.integrity` of these versions, as npm wrote them into the lock file on 2026-12-20 and as the SHA-512 of the
// downloaded archives confirms; a change of a pin or of its bytes shows here as a failing test, never silently.

const ROOT = join(__dirname, '..', '..');

const PINS = [
  {
    name: '@dfx.swiss/wallet',
    version: '2.0.0-beta.0',
    direct: true,
    integrity: 'sha512-fUUVJZsJMynKW8ETgv6yUj93JcqQG8TomVfGgwKTlCj/EoBdC7Mqp1UG4Fcdvw4sfiEpS0flcTsDAkXSIlwT+Q==',
  },
  {
    name: '@dfx.swiss/core',
    version: '2.0.0-beta.0',
    direct: true,
    integrity: 'sha512-EhIhfvlY6lb2cmiDMAdbLrnclj7LWFNNx2AzSDAts+ig5Kso7ibhnJcLQINxAVrlKSn/tNxsRxaMTx2OplhjrQ==',
  },
  {
    name: '@dfx.swiss/react',
    version: '2.0.0-beta.0',
    direct: true,
    integrity: 'sha512-1VLz5bPbjyXqnWU1RYDihkrgxFa1KHgACGB3tUHIRcVQZGtmjFMOgjN1g9OoBMGoI88SVx/evc2nWCJAqwQ+nA==',
  },
  {
    name: '@dfx.swiss/waystone',
    version: '0.2.0-beta.3',
    direct: false,
    integrity: 'sha512-+fwebp8Ocxye2zXd3PFwJUhtHiC2ElqbiJp42gV4I+q+2RrbLy+c3pZDD4NkMZ5TcWoxDTOADkMEzOaBuVh9lw==',
  },
];

type LockEntry = { version?: string; resolved?: string; integrity?: string };

const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  dependencies: Record<string, string>;
};
const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as {
  packages: Record<string, LockEntry>;
};

/** Every entry of the lock file for the package, wherever npm placed it. */
function lockEntries(name: string): [string, LockEntry][] {
  return Object.entries(lock.packages).filter(
    ([path]) => path === `node_modules/${name}` || path.endsWith(`/node_modules/${name}`),
  );
}

describe('the pinned package bytes of the Waystone network', () => {
  it.each(PINS)(
    'pins $name $version to its registry tarball and its SHA-512',
    ({ name, version, direct, integrity }) => {
      if (direct) {
        expect(manifest.dependencies[name]).toBe(version);
      } else {
        expect(manifest.dependencies[name]).toBeUndefined();
      }
      const entries = lockEntries(name);
      // One copy of each: the wallet, core and react of one release share their dependencies.
      expect(entries).toHaveLength(1);
      const tarball = `https://registry.npmjs.org/${name}/-/${name.split('/')[1]}-${version}.tgz`;
      for (const [, entry] of entries) {
        expect({ version: entry.version, resolved: entry.resolved, integrity: entry.integrity }).toEqual({
          version,
          resolved: tarball,
          integrity,
        });
      }
    },
  );

  it('installs the waystone and core versions the wallet package depends on', () => {
    const [[, wallet]] = lockEntries('@dfx.swiss/wallet') as [
      string,
      LockEntry & { dependencies?: Record<string, string> },
    ][];
    expect(wallet.dependencies?.['@dfx.swiss/waystone']).toBe('^0.2.0-beta.3');
    expect(wallet.dependencies?.['@dfx.swiss/core']).toBe('^2.0.0-beta.0');
  });
});
