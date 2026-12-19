import { readFileSync } from 'fs';
import { join } from 'path';

// The Waystone network of the wallet (passkey-waystone.tsx, src/util/waystone-wallet.ts) runs the published package
// bytes of @dfx.swiss/wallet 1.2.0-beta.4 (with its dependency @dfx.swiss/waystone 0.2.0-beta.1), @dfx.swiss/core
// 1.2.0-beta.3 and @dfx.swiss/react 1.14.0-beta.3. The lock file
// pins each to its registry tarball by its SHA-512 (npm ci refuses a tarball with other bytes). The values below are
// the registry's `dist.integrity` of these versions, as npm wrote them into the lock file on 2026-12-18; a change of a
// pin or of its bytes shows here as a failing test, never silently.

const ROOT = join(__dirname, '..', '..');

const PINS = [
  {
    name: '@dfx.swiss/wallet',
    version: '1.2.0-beta.4',
    direct: true,
    integrity: 'sha512-Dh2SgQ8ALq8m1auhLdjnT8WaUAFVIn+g5NUtTv0lny4Qi161sCq7NFwV3aLcfU1osRULPLWrVa3d8rZeEsUhtQ==',
  },
  {
    name: '@dfx.swiss/core',
    version: '1.2.0-beta.3',
    direct: true,
    integrity: 'sha512-+sgLJRoetBmtUPNudCuBhejbYSvieNz1QSk6LpuAl+44ovXq+xYeCcvKHpTXQ3uFAuCRn2EWiP1PpX/hcIVE4g==',
  },
  {
    name: '@dfx.swiss/react',
    version: '1.14.0-beta.3',
    direct: true,
    integrity: 'sha512-Zwh42kEhl02ykuntObkPafPcuN3qL4U8Q7YncbeZBSrzugM/GWtWpV587dBUtFvoKmCT8vpJnKCd/io9mktFJQ==',
  },
  {
    name: '@dfx.swiss/waystone',
    version: '0.2.0-beta.1',
    direct: false,
    integrity: 'sha512-3kBxkn/d9+G5LEYQQTw09v6W91EpHtMH/450FwJ6r6xbTcdMTF5sh9iAlloweTQlA9tVw9K/MER8AvB7aSmujA==',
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
      expect(entries.length).toBeGreaterThan(0);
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

  it('installs the waystone version the wallet package depends on', () => {
    const [[, wallet]] = lockEntries('@dfx.swiss/wallet') as [
      string,
      LockEntry & { dependencies?: Record<string, string> },
    ][];
    expect(wallet.dependencies?.['@dfx.swiss/waystone']).toBe('^0.2.0-beta.1');
  });
});
