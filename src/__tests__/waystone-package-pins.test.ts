import { readFileSync } from 'fs';
import { join } from 'path';

// The Waystone network of the wallet (passkey-waystone.tsx, src/util/waystone-wallet.ts) runs the published package
// bytes of @dfx.swiss/wallet 1.2.0-beta.6, the first release with WaystoneSharedWallet (DFXswiss/packages#387, release
// commit e34e464), with its dependency @dfx.swiss/waystone 0.2.0-beta.1, and @dfx.swiss/core 1.2.0-beta.4 and
// @dfx.swiss/react 1.14.0-beta.5 of the same release. The lock file pins each to its registry tarball by its SHA-512
// (npm ci refuses a tarball with other bytes). The values below are the registry's `dist.integrity` of these versions,
// as npm wrote them into the lock file on 2026-12-19; a change of a pin or of its bytes shows here as a failing test,
// never silently.

const ROOT = join(__dirname, '..', '..');

const PINS = [
  {
    name: '@dfx.swiss/wallet',
    version: '1.2.0-beta.6',
    direct: true,
    integrity: 'sha512-6MlS56wD8XDDejOclB0haET0DZAN6dajh/bNAjb7KAuHEF1aa10Hn0EU3DvtqnqGVp1xmqqzuTNcgPWu2eKiJQ==',
  },
  {
    name: '@dfx.swiss/core',
    version: '1.2.0-beta.4',
    direct: true,
    integrity: 'sha512-1emaGKczXfLEbM7+OtaQjdX878SHFwR5Izo3JntS4sjtz+6Xa6nzmzHLlQIGvqmRg7QTXx1R8zPMA36n0eZKvA==',
  },
  {
    name: '@dfx.swiss/react',
    version: '1.14.0-beta.5',
    direct: true,
    integrity: 'sha512-mUyf2HIxxJUKwQpKvFXLuDieMnVqmRliXe41xmLdxWKGruWHYIFiH16LMvU2BUOvg0iTEBd7jby0h/CVX/DVcQ==',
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
    expect(wallet.dependencies?.['@dfx.swiss/waystone']).toBe('^0.2.0-beta.1');
    expect(wallet.dependencies?.['@dfx.swiss/core']).toBe('^1.2.0-beta.4');
  });
});
