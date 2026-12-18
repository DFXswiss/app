import { readFileSync } from 'fs';
import { join } from 'path';

// The Waystone network of the wallet (passkey-waystone.tsx, src/util/waystone-wallet.ts) runs the published package bytes of @dfx.swiss/wallet 1.2.0-beta.1 (with its dependency
// @dfx.swiss/waystone 0.2.0-beta.0), @dfx.swiss/core 1.2.0-beta.2 and @dfx.swiss/react 1.14.0-beta.3. The lock file
// pins each to its registry tarball by its SHA-512 (npm ci refuses a tarball with other bytes). The values below are
// the registry's `dist.integrity` of these versions, which equal the SHA-512 of the tarballs downloaded on 2026-12-18;
// a change of a pin or of its bytes shows here as a failing test, never silently.

const ROOT = join(__dirname, '..', '..');

const PINS = [
  {
    name: '@dfx.swiss/wallet',
    version: '1.2.0-beta.1',
    direct: true,
    integrity: 'sha512-4L21WASEvMsy6d94WVrfi1o8CFAdmsKXpJeks7HTbp499Nqx5xzqJg5AlQYIu5D76JT5fEVBJNwy+M5R/XoaVw==',
  },
  {
    name: '@dfx.swiss/core',
    version: '1.2.0-beta.2',
    direct: true,
    integrity: 'sha512-MZmWQVozSBjap49KLRV6ja+Kt5jjvJtgdjyR2MUzbymd7N8WJz+JI4KMdq9NY0MXUtrY6265vndZ4/rrg1YCEg==',
  },
  {
    name: '@dfx.swiss/react',
    version: '1.14.0-beta.3',
    direct: true,
    integrity: 'sha512-Zwh42kEhl02ykuntObkPafPcuN3qL4U8Q7YncbeZBSrzugM/GWtWpV587dBUtFvoKmCT8vpJnKCd/io9mktFJQ==',
  },
  {
    name: '@dfx.swiss/waystone',
    version: '0.2.0-beta.0',
    direct: false,
    integrity: 'sha512-sEZq4ydk9nvbPh+IhFxMDoV6WfwsJzbXJVpucIIuulDkAUwvOEDXSb6sEDMMzQe+ipT/BZ+F8m11hLQj8B0lGA==',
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
    expect(wallet.dependencies?.['@dfx.swiss/waystone']).toBe('^0.2.0-beta.0');
  });
});
