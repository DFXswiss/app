import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

// Owner decision of 2026-12-11: the key ring carries the Spark network of wallet-api's config, so an address derived
// from it is of that network. The wallet goes one step further and derives no Spark address on the device at all: the
// one it shows is the answer of wallet-api (receive method `sparkAddress`), which is of the configured network by
// construction. This test pins that no wallet file reads a Spark address from the ring or encodes one itself; a file
// that starts to do so must take the ring of the session (never a ring of its own on another network) and say so here.
// The identity public key of the ring is no Spark address: passkey-lightning-address.tsx (DFXswiss/app#2118) reads it to
// check the registered Lightning address against the device's own derivation, and that stays allowed.
const WALLET_DIR = join(__dirname, '..', 'components', 'home', 'wallet');
const DERIVES_SPARK_ADDRESS =
  /\bsparkIdentity\s*\(\s*\)\s*\.\s*address\b|\{[^}]*\baddress\b[^}]*\}\s*=\s*[\w.]*\bsparkIdentity\s*\(|\bencodeSparkAddress\b|\bseedPublicData\b|\bforSparkNetwork\b/;

function walletFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return walletFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function deriving(source: string): boolean {
  return DERIVES_SPARK_ADDRESS.test(source);
}

describe('the Spark address the wallet shows', () => {
  it('is never derived on the device: no wallet file reads it from the key ring or encodes it', () => {
    const files = walletFiles(WALLET_DIR);
    expect(files.length).toBeGreaterThan(50);
    const offenders = files.filter((file) => deriving(readFileSync(file, 'utf8')));
    expect(offenders.map((file) => file.slice(WALLET_DIR.length + 1))).toEqual([]);
  });

  it('recognises each way of deriving one', () => {
    expect(deriving('const address = keys.sparkIdentity().address;')).toBe(true);
    expect(deriving('const { address } = keys.sparkIdentity();')).toBe(true);
    expect(deriving('const { publicKey, address } = session.keys.sparkIdentity();')).toBe(true);
    // The identity public key alone is no Spark address.
    expect(deriving('hex(keys.sparkIdentity().publicKey)')).toBe(false);
    expect(deriving('const { publicKey } = keys.sparkIdentity();')).toBe(false);
    expect(deriving('encodeSparkAddress(publicKey, network)')).toBe(true);
    expect(deriving('seedPublicData(keys).spark.address')).toBe(true);
    expect(deriving("keys.forSparkNetwork('mainnet')")).toBe(true);
    expect(deriving("void wallet.receive('sparkAddress');")).toBe(false);
  });

  it('comes from wallet-api: the receive view asks for the method sparkAddress', () => {
    const receive = readFileSync(join(WALLET_DIR, 'passkey-spark-receive.tsx'), 'utf8');
    expect(receive).toContain("wallet.receive('sparkAddress')");
  });
});
