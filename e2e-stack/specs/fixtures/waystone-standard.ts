/**
 * The pinned copy of the Waystone standard (src/__fixtures__/waystone-standard: harness/sources.json of
 * waystoneinfo/waystone.info, which alone defines it, with its commit and SHA-256 in pin.json). The unit test of the
 * explorer check holds its values to it. The tests image copies the directory to /work/app-source/waystone-standard
 * (images/playwright/Dockerfile); from a repository checkout the helper reads it in src/.
 */

import * as fs from 'fs';
import * as path from 'path';

/** The parts of the standard the harness compares. */
export interface WaystoneStandard {
  output: { scriptPubKeyPrefix: string };
  leafVersion: string;
  components: { name: string; publicKeyBytes: number; signatureBytes: number | null }[];
  shrincs: { statelessSignatureBytes: number };
  keyTypes: { id: string; publicKeyBytes: number; signatureBytes: number }[];
  walletProfile: {
    keyType: string;
    controlBlock: string;
    scriptPrefix: string;
    scriptSuffix: string;
    scriptBytes: number;
    hashType: string;
  };
}

export function waystoneStandard(): WaystoneStandard {
  const candidates = [
    '/work/app-source/waystone-standard/sources.json',
    path.join(__dirname, '../../../src/__fixtures__/waystone-standard/sources.json'),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error(`No copy of the Waystone standard (looked in ${candidates.join(', ')})`);
  return JSON.parse(fs.readFileSync(found, 'utf8')) as WaystoneStandard;
}
