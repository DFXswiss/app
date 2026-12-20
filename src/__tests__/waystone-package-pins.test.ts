import { readFileSync } from 'fs';
import { join } from 'path';

// The Waystone network of the wallet (passkey-waystone.tsx, src/util/waystone-wallet.ts) runs the published package
// bytes of @dfx.swiss/wallet 1.2.0-beta.8, @dfx.swiss/core 1.2.0-beta.6, the wallet's dependency @dfx.swiss/waystone
// 0.2.0-beta.2 and @dfx.swiss/react 1.14.0-beta.7: the first release with WaystoneTripleWallet, the triple identity of
// DFX test network v2 (DFXswiss/packages#392, merge 4c0cea8, release commit d13cfca, the `gitHead` of all four). The
// lock file pins each to its registry tarball by its SHA-512 (npm ci refuses a tarball with other bytes). The values
// below are the registry's `dist.integrity` of these versions, as npm wrote them into the lock file on 2026-12-20 and as
// the SHA-512 of the downloaded archives confirms; a change of a pin or of its bytes shows here as a failing test, never
// silently.

const ROOT = join(__dirname, '..', '..');

const PINS = [
  {
    name: '@dfx.swiss/wallet',
    version: '1.2.0-beta.8',
    direct: true,
    integrity: 'sha512-Or4Y4U+jfJlzgOWMR/yHeFyGnaY7zLIPfh7bHSa11Q00i3ewiAvIwHfuEErqAu+tyTlRGlYfU7ewjO8JNJDUNw==',
  },
  {
    name: '@dfx.swiss/core',
    version: '1.2.0-beta.6',
    direct: true,
    integrity: 'sha512-xWHXhKf2X2I47AlKelT3k8Hxc4gQy6hhfpadsyq9FWEbLqZcXRoa+Mvga+zIFMGSxJUouQwKWjbdRGBTwnzqVQ==',
  },
  {
    name: '@dfx.swiss/react',
    version: '1.14.0-beta.7',
    direct: true,
    integrity: 'sha512-ICvd3jDuQc4UR03QchT+KcB0C3vsOmEAwc+caEVK2MFWXHzs4LuaE4RIBf5OUI/16oExNCqe49SRK+6CXa9PDA==',
  },
  {
    name: '@dfx.swiss/waystone',
    version: '0.2.0-beta.2',
    direct: false,
    integrity: 'sha512-eL/MBL3h3X7kpkgVrk8czGU+TUa2CTKJ7jVif0swe21Mmf+fZqtblz6oO21z5gIip+BL/Z0ugE5olw+hagP5YQ==',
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
    expect(wallet.dependencies?.['@dfx.swiss/waystone']).toBe('^0.2.0-beta.2');
    expect(wallet.dependencies?.['@dfx.swiss/core']).toBe('^1.2.0-beta.6');
  });
});
