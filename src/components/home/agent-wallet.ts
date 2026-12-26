import { decryptKeystoreJson, hexlify, randomBytes, Wallet } from 'ethers';
import { FEATURE_ENVIRONMENT, type FeatureEnvironment } from '../../config/feature-flags';
import { agentLoginAllowed, agentLoginPrefixes } from './agent-environment';
import type { SignInfo } from '../../hooks/sign-in-challenge.hook';
import type { Account } from './connect-shared';

type KeyFile = Pick<File, 'size' | 'text'>;

// Use the standard Web3 secret storage file. A raw key pair has no mnemonic to back up separately.
export async function createAgentFile(password: string): Promise<{ address: string; json: string }> {
  if (password.trim().length < 16) throw new Error('Choose at least 16 characters.');
  const wallet = new Wallet(hexlify(randomBytes(32)));
  return { address: wallet.address, json: await wallet.encrypt(password) };
}

function hex(value: unknown, length: number): string {
  if (typeof value !== 'string' || value.length !== length || !/^[0-9a-f]+$/i.test(value)) {
    throw new Error('Invalid key file');
  }
  return value;
}

// Accept only the scrypt profile we write. Rebuild the input before giving it to ethers, whose JSON reader
// accepts mixed-case keys. No second key can override a validated cost or invoke another KDF.
async function readAgentFile(file: KeyFile, password: string): Promise<Wallet> {
  if (!password || file.size > 8192) throw new Error('Invalid key file');
  const data = JSON.parse(await file.text());
  // Only the key name ethers writes; a lowercase `crypto` file is refused like every other foreign shape.
  const { cipher, kdf, kdfparams, ciphertext, cipherparams, mac } = data.Crypto;
  const { n, r, p, dklen, salt } = kdfparams;
  if (
    data.version !== 3 ||
    cipher !== 'aes-128-ctr' ||
    kdf !== 'scrypt' ||
    n !== 131072 ||
    r !== 8 ||
    p !== 1 ||
    dklen !== 32
  )
    throw new Error('Invalid key file');
  const json = JSON.stringify({
    version: 3,
    address: hex(data.address, 40),
    Crypto: {
      cipher,
      kdf,
      ciphertext: hex(ciphertext, 64),
      cipherparams: { iv: hex(cipherparams.iv, 32) },
      kdfparams: { n, r, p, dklen, salt: hex(salt, 64) },
      mac: hex(mac, 64),
    },
  });
  const account = await decryptKeystoreJson(json, password);
  return new Wallet(account.privateKey);
}

const LOGIN_TEXT =
  'By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_address._Your_ID:_';

// This unattended signer is a DEV login only (agent-environment.ts). Never sign arbitrary text, a Staging or Production
// request, a different address or a malformed challenge. A server issuing only the legacy sign-in text follows SEC-084.
function loginText(address: string, info: SignInfo, environment: FeatureEnvironment): string {
  const expected = agentLoginPrefixes(environment)
    .map((prefix) => prefix + LOGIN_TEXT + address)
    .find((text) => text === info.message);
  if (expected === undefined) throw new Error('Invalid sign-in request');
  const { challenge, challengeExpiryDate } = info;
  if (challenge === undefined && challengeExpiryDate === undefined) return expected;
  if (challenge && challengeExpiryDate && Date.parse(challengeExpiryDate) > Date.now()) {
    const prefix = expected + '_Valid_until:_' + new Date(challengeExpiryDate).toISOString() + '_Nonce:_';
    if (challenge.startsWith(prefix) && /^[a-f0-9]{64}$/.test(challenge.slice(prefix.length))) return challenge;
  }
  throw new Error('Invalid sign-in request');
}

export async function agentAccount(
  file: KeyFile,
  password: string,
  getSignInfo: (address: string) => Promise<SignInfo>,
  current: () => boolean,
  expectedAddress?: string,
  environment: FeatureEnvironment = FEATURE_ENVIRONMENT,
): Promise<Account> {
  // Outside DEV and local builds the key file is never opened.
  if (!agentLoginAllowed(environment)) throw new Error('Could not verify the DFX sign-in request. Try again.');
  // Never send a parsing, decryption, signing or HTTP error with its original input to the displayed-error reporter.
  let wallet: Wallet;
  try {
    wallet = await readAgentFile(file, password);
    if (expectedAddress && wallet.address !== expectedAddress) throw new Error();
  } catch {
    throw new Error('Check the key file and its password.');
  }
  try {
    if (!current()) throw new Error();
    const { address } = wallet;
    const signInfo = await getSignInfo(address);
    if (!current()) throw new Error();
    const signature = await wallet.signMessage(loginText(address, signInfo, environment));
    return { address, signature, signInfo };
  } catch {
    throw new Error('Could not verify the DFX sign-in request. Try again.');
  }
}
