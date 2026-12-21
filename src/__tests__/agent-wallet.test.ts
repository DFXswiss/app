/** @jest-environment node */
import { hexlify, randomBytes, verifyMessage } from 'ethers';
import { agentLoginAllowed, agentLoginPrefixes } from '../components/home/agent-environment';
import { agentAccount, createAgentFile } from '../components/home/agent-wallet';
import type { SignInfo } from '../hooks/sign-in-challenge.hook';

const password = hexlify(randomBytes(24));
const text = (address: string) =>
  '[dev]_By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_address._Your_ID:_' +
  address;

const file = (json: string) => ({ size: json.length, text: async () => json });
const current = () => true;

describe('agent key pair', () => {
  let address: string;
  let json: string;

  beforeAll(async () => {
    ({ address, json } = await createAgentFile(password));
  }, 15000);

  it('creates only an encrypted key file and signs the DEV login after reopening it', async () => {
    expect(JSON.parse(json)).toMatchObject({ version: 3, address: address.slice(2).toLowerCase() });
    expect(json).not.toMatch(/privateKey|mnemonic/);
    expect(json.includes(password)).toBe(false);
    const signInfo = { message: text(address) };
    const account = await agentAccount(file(json), password, async () => signInfo, current, address);
    if (!('signature' in account) || !account.signature) throw new Error('No proof');
    expect(Object.keys(account).sort()).toEqual(['address', 'signInfo', 'signature']);
    expect(verifyMessage(signInfo.message, account.signature) === address).toBe(true);
  }, 15000);

  it('reopens the same wallet and signs the fresh challenge verbatim', async () => {
    const message = text(address);
    const challengeExpiryDate = new Date(Date.now() + 60000).toISOString();
    const challenge = message + '_Valid_until:_' + challengeExpiryDate + '_Nonce:_' + 'a'.repeat(64);
    const signInfo = { message, challenge, challengeExpiryDate };
    const proof = await agentAccount(file(json), password, async () => signInfo, current);
    if (!('signature' in proof) || !proof.signature) throw new Error('No proof');
    expect(proof.signInfo).toBe(signInfo);
    expect(verifyMessage(challenge, proof.signature) === address).toBe(true);
  }, 15000);

  it('refuses malformed, oversized or expensive files before any request', async () => {
    const read = jest.fn();
    for (const value of [
      'bad',
      ' '.repeat(8193),
      json.replace('"n":131072', '"n":1073741824'),
      json.replace('"mac":"', '"mac":"x'),
      // only the key name ethers writes
      json.replace('"Crypto":', '"crypto":'),
    ]) {
      await expect(agentAccount(file(value), password, read, current)).rejects.toThrow('Check the key file');
    }
    await expect(agentAccount(file(json), '', read, current)).rejects.toThrow('Check the key file');
    expect(read).not.toHaveBeenCalled();
    await expect(createAgentFile('short')).rejects.toThrow('16 characters');
  });

  it('signs nothing for an attempt that ended while the sign-in request was loading', async () => {
    let checks = 0;
    const endsAfterRequest = () => ++checks < 2;
    const read = jest.fn(async () => ({ message: text(address) }));
    await expect(agentAccount(file(json), password, read, endsAfterRequest)).rejects.toThrow('Could not verify');
    expect(read).toHaveBeenCalledTimes(1);
    expect(checks).toBe(2);
  }, 15000);

  it.each(['stg', 'prd'] as const)('never opens the key file or asks for a login in a %s build', async (env) => {
    const read = jest.fn();
    const text = jest.fn(async () => json);
    await expect(agentAccount({ size: json.length, text }, password, read, current, undefined, env)).rejects.toThrow(
      'Could not verify',
    );
    expect(text).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(agentLoginAllowed(env)).toBe(false);
    expect(agentLoginPrefixes(env)).toEqual([]);
  });

  it('signs the local API text only in local builds and never the text of another environment', async () => {
    const local = { message: '[loc]_' + text(address).slice('[dev]_'.length) };
    const proof = await agentAccount(file(json), password, async () => local, current, undefined, 'loc');
    if (!('signature' in proof) || !proof.signature) throw new Error('No proof');
    expect(verifyMessage(local.message, proof.signature)).toBe(address);
    await expect(agentAccount(file(json), password, async () => local, current, undefined, 'dev')).rejects.toThrow(
      'Could not verify',
    );
    // Jest builds with the local switch set
    expect(agentLoginAllowed()).toBe(true);
    expect(agentLoginPrefixes()).toEqual(['[loc]_', '[dev]_']);
    const staging = { message: '[stg]_' + text(address).slice('[dev]_'.length) };
    for (const env of ['dev', 'loc', 'test'] as const) {
      expect(agentLoginAllowed(env)).toBe(true);
      await expect(agentAccount(file(json), password, async () => staging, current, undefined, env)).rejects.toThrow(
        'Could not verify',
      );
    }
  }, 60000);

  it('never asks for a login on a wrong password, different first wallet or cancellation', async () => {
    const read = jest.fn();
    await expect(agentAccount(file(json), password + 'x', read, current)).rejects.toThrow('Check the key file');
    await expect(agentAccount(file(json), password, read, current, 'other')).rejects.toThrow('Check the key file');
    await expect(agentAccount(file(json), password, read, () => false)).rejects.toThrow('Could not verify');
    expect(read).not.toHaveBeenCalled();
  }, 30000);

  it('refuses other addresses and incomplete or expired challenges without signing the static message', async () => {
    const message = text(address);
    const invalid: SignInfo[] = [
      { message: text('another address') },
      { message: message.replace('[dev]_', '') },
      { message, challenge: '' },
      { message, challenge: 'another text', challengeExpiryDate: new Date(Date.now() + 60000).toISOString() },
      {
        message,
        challenge: message + '_Valid_until:_2000-01-01T00:00:00.000Z_Nonce:_' + 'a'.repeat(64),
        challengeExpiryDate: '2000-01-01T00:00:00.000Z',
      },
    ];
    for (const info of invalid) {
      await expect(agentAccount(file(json), password, async () => info, current)).rejects.toThrow('Could not verify');
    }
  }, 45000);
});
