import { readFileSync } from 'fs';
import { join } from 'path';

// The Waystone network of the wallet (passkey-waystone.tsx, src/util/waystone-wallet.ts), the wallet's Bitcoin networks
// and its Lightning on Spark run the published package bytes of @dfx.swiss/wallet 2.0.0-beta.2, @dfx.swiss/core
// 2.0.0-beta.1 and @dfx.swiss/react 2.0.0-beta.1: the release commit 6b57230 of DFXswiss/packages, the `gitHead` of all
// three, whose parent is the merge 2993317 of DFXswiss/packages#380 (Lightning on Spark with scan to pay) into develop;
// they keep #393 (Mutinynet, the hosted network mapping with Bitcoin mainnet on DEV, STG and PRD, the KeyRing sibling
// and the typed wallet settings). The wallet's dependency @dfx.swiss/waystone 0.2.0-beta.4 is the release of 48e96ee.
// Waystone keeps the triple identity of DFX test network v2 (WaystoneTripleWallet, DFXswiss/packages#392). The lock file
// pins each to its registry tarball by its SHA-512 (npm ci refuses a tarball with other bytes). The values below are
// the registry's `dist.integrity` of these versions, as npm wrote them into the lock file on 2026-12-21; a change of a
// pin or of its bytes shows here as a failing test, never silently.

const ROOT = join(__dirname, '..', '..');

const PINS = [
  {
    name: '@dfx.swiss/wallet',
    version: '2.0.0-beta.2',
    direct: true,
    integrity: 'sha512-e/X3rQuHls81YCJdMJf8ah+/MRKwMndb4OFyR299rtT4ArsGvr6SAQ0Mmfk8MRW8aB5eEVKTPDCxg2fe+/vK3A==',
  },
  {
    name: '@dfx.swiss/core',
    version: '2.0.0-beta.1',
    direct: true,
    integrity: 'sha512-rxjLhpSKTqV0scF6iTAL+NPBNmwizFiWUV57XSg3DR98iah2lYQpffuJ1T4DcM6loq9VzSRfuQQrdbEnNYOF0A==',
  },
  {
    name: '@dfx.swiss/react',
    version: '2.0.0-beta.1',
    direct: true,
    integrity: 'sha512-V+O9Yh/AeW4kCd9W8Iw64tdwfJZL5uk4QlbSeRxMWchS4RFr1X3Wg3rqXBfJCzeEoTX8SERXyJXKEW2LaUqOxg==',
  },
  {
    name: '@dfx.swiss/waystone',
    version: '0.2.0-beta.4',
    direct: false,
    integrity: 'sha512-ZIapSbpsXwmwnSRwsIM6c99xuG53Ab8RoLyYt3G7vTNdh7gDmMyrUv80TPYkaBxycB6+71U90ipMIaec9OIXNg==',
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
    expect(wallet.dependencies?.['@dfx.swiss/waystone']).toBe('^0.2.0-beta.4');
    expect(wallet.dependencies?.['@dfx.swiss/core']).toBe('^2.0.0-beta.1');
  });
});
