import { DEFAULT_DOMAIN, VERSION } from '@trezor/connect/lib/data/version';
import fs from 'fs';
import path from 'path';
import rootPackage from '../../package.json';

// The Trezor hook (src/hooks/wallets/trezor.hook.ts) uses the v9 client of @trezor/connect-web, which loads the
// Connect core in a frame and popup from connect.trezor.io/9/. @trezor/connect is the package that client pins
// exactly, and security-headers.test.ts reads its frame host from there. Both are kept on one version: versions
// before 9.7.4 pull protobufjs, ip-address and an older @trezor/transport with advisories npm audit reports as high.
// Connect 10 drops that frame and popup for Trezor Suite, which changes what users see; it is not part of this pin.

const MINIMUM = [9, 7, 4];

function installedVersion(name: string): string {
  const main = require.resolve(name);
  const file = path.join(main.slice(0, main.lastIndexOf(`${path.sep}lib${path.sep}`)), 'package.json');
  return JSON.parse(fs.readFileSync(file, 'utf8')).version;
}

function parts(version: string): number[] {
  return version.split('.').map((part) => parseInt(part, 10));
}

function atLeast(version: number[], minimum: number[]): boolean {
  for (let i = 0; i < minimum.length; i++) {
    if (version[i] !== minimum[i]) return version[i] > minimum[i];
  }
  return true;
}

describe('Trezor Connect version', () => {
  const web = installedVersion('@trezor/connect-web');
  const core = installedVersion('@trezor/connect');

  it('declares @trezor/connect-web and @trezor/connect with the same range of version 9.7.4 or later', () => {
    expect(rootPackage.dependencies['@trezor/connect-web']).toBe('^9.7.4');
    expect(rootPackage.devDependencies['@trezor/connect']).toBe('^9.7.4');
  });

  it('installs one version of both packages, 9.7.4 or later within major version 9', () => {
    expect(core).toBe(web);
    expect(VERSION).toBe(core);
    expect(parts(web)[0]).toBe(9);
    expect(atLeast(parts(web), MINIMUM)).toBe(true);
  });

  it('keeps the Connect frame and popup on connect.trezor.io/9/', () => {
    expect(DEFAULT_DOMAIN).toBe('https://connect.trezor.io/9/');
  });

  it('compares versions part by part', () => {
    expect(atLeast([9, 6, 4], MINIMUM)).toBe(false);
    expect(atLeast([9, 7, 3], MINIMUM)).toBe(false);
    expect(atLeast([9, 7, 4], MINIMUM)).toBe(true);
    expect(atLeast([9, 8, 0], MINIMUM)).toBe(true);
    expect(atLeast([10, 0, 0], MINIMUM)).toBe(true);
  });
});
