import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

// Owner decision of 2026-12-11: the key ring carries the Spark network of wallet-api's config, so an address derived
// from it is of that network. The wallet goes one step further and derives no Spark address on the device at all: the
// one it shows is the answer of wallet-api (receive method `sparkAddress`), which is of the configured network by
// construction. This test pins that no wallet file reads a Spark address from the ring or encodes one itself; a file
// that starts to do so must take the ring of the session (never a ring of its own on another network) and say so here.
// The identity public key of the ring is no Spark address: passkey-lightning-address.tsx (DFXswiss/app#2118) reads it to
// check the registered Lightning address against the device's own derivation, and that stays allowed.
// The one named exception is the DFX login of a swap into the Lightning balance (passkey-dfx-account.ts,
// dfxSparkAddress): the DFX login text is signed for the mainnet form of the ring's Spark identity on every environment
// (LoginAutoSigner), so the app names that form to the DFX API. It takes the ring of the open session, and the address
// is only the name of the sign-in: the wallet neither shows it nor receives on it.
const WALLET_DIR = join(__dirname, '..', 'components', 'home', 'wallet');
const DERIVES_SPARK_ADDRESS =
  /\bsparkIdentity\s*\(\s*\)\s*\.\s*address\b|\{[^}]*\baddress\b[^}]*\}\s*=\s*[\w.]*\bsparkIdentity\s*\(|\bencodeSparkAddress\b|\bseedPublicData\b|\bforSparkNetwork\b/;
const DFX_LOGIN_FILE = 'passkey-dfx-account.ts';
const DFX_LOGIN_ADDRESS = 'return encodeSparkAddress(keys.sparkIdentity().publicKey);';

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
    expect(offenders.map((file) => file.slice(WALLET_DIR.length + 1))).toEqual([DFX_LOGIN_FILE]);
  });

  it('is encoded only once, for the DFX login of a swap into the Lightning balance', () => {
    const login = readFileSync(join(WALLET_DIR, DFX_LOGIN_FILE), 'utf8');
    expect(login).toContain(DFX_LOGIN_ADDRESS);
    expect(deriving(login.replace(DFX_LOGIN_ADDRESS, '').replace(/^import .*$/gm, ''))).toBe(false);
    // No other wallet file takes the address from there.
    const users = walletFiles(WALLET_DIR).filter((file) => /\bdfxSparkAddress\b/.test(readFileSync(file, 'utf8')));
    expect(users.map((file) => file.slice(WALLET_DIR.length + 1))).toEqual([DFX_LOGIN_FILE]);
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
