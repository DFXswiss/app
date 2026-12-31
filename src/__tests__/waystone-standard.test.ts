import { WAYSTONE_RULES_VERSION as PACKAGE_RULES_VERSION, WAYSTONE_SPECS } from '@dfx.swiss/wallet';
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { WAYSTONE_DESTINATION, WAYSTONE_RULES_VERSION } from '../util/waystone-wallet';

// waystone.info alone defines the Waystone standard (https://waystone.info/standard/). src/__fixtures__/waystone-standard
// holds its machine-readable file, sources.json, byte for byte, and pin.json names the commit and the SHA-256 it was taken
// at. This test holds the values the app keeps in its code, and the installed package, to that copy; no request is made.
// The values of the end-to-end checks are held to the same copy in e2e-stack/specs/waystone-triple-witness.unit.spec.ts.
//
// To renew the pin: replace sources.json by the file of the new commit, and `commit` and `sha256` in pin.json. A test that
// fails then names a value of the app that no longer follows the standard.

const COPY = join(__dirname, '..', '__fixtures__', 'waystone-standard');
const bytes = readFileSync(join(COPY, 'sources.json'));
const pin = JSON.parse(readFileSync(join(COPY, 'pin.json'), 'utf8')) as Record<string, string>;
const standard = JSON.parse(bytes.toString('utf8')) as {
  definition: { repository: string; file: string };
  rulesVersion: number;
  output: { addressPrefix: string };
  drafts: Record<string, { commit: string }>;
};

describe('the pinned copy of the waystone.info standard', () => {
  it('is the file of the pinned commit, byte for byte', () => {
    expect(pin.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(pin.sha256);
    expect({ repository: pin.repository, file: pin.file }).toEqual({
      repository: standard.definition.repository,
      file: standard.definition.file,
    });
  });

  it('has the rules generation of the app and of the installed package', () => {
    expect(WAYSTONE_RULES_VERSION).toBe(standard.rulesVersion);
    expect(PACKAGE_RULES_VERSION).toBe(standard.rulesVersion);
  });

  it('has the address prefix the send form accepts', () => {
    expect(standard.output.addressPrefix).toMatch(/^[a-z0-9]+$/);
    expect(WAYSTONE_DESTINATION.source).toBe(`^${standard.output.addressPrefix}[02-9ac-hj-np-z]{8,}$`);
  });

  it('names the drafts the installed package follows, at the same commits', () => {
    const commits = Object.values(standard.drafts).map(({ commit }) => commit);
    expect(commits.length).toBeGreaterThan(0);
    const specs = JSON.stringify(WAYSTONE_SPECS);
    expect(commits.filter((commit) => !specs.includes(commit))).toEqual([]);
  });
});
