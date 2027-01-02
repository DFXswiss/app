const mockRequestChallenge = jest.fn();
const mockRequestLoginProof = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  requestLoginProofChallenge: (...args: unknown[]) => mockRequestChallenge(...args),
  requestLoginProof: (...args: unknown[]) => mockRequestLoginProof(...args),
}));

// The text and its check are the real ones; only the signer is replaced, and the last tests run the one of the package.
const mockSign = jest.fn();
jest.mock('../components/home/wallet/passkey-address-proof', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-address-proof'),
  signAddressProofText: (...args: unknown[]) => mockSign(...args),
}));

import { KeyRing } from '@dfx.swiss/wallet';
import { addressProofText, isWalletProofText } from '../components/home/wallet/passkey-address-proof';
import { LOGIN_PROOF_TIMEOUT_MS, loginProof } from '../components/home/wallet/passkey-login-proof';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';

const CHALLENGE = '0123456789abcdef'.repeat(4);
const CAPITALS = CHALLENGE.toUpperCase();
const TEXT = [
  'DFX wallet: prove address',
  'purpose: dfx-proof',
  'account: account-1',
  'address: bc1q-login',
  `challenge: ${CHALLENGE}`,
].join('\n');
const KEYS = { ring: 1 } as never;
const SESSION: OpenPasskey = { token: 'wallet-token', accountId: 'account-1', keys: KEYS, bitcoinNetwork: 'regtest' };

// lets the pending promises run on, which the fake timers leave alone
const settle = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

describe('addressProofText', () => {
  it('has the five lines wallet-api names, without a line break at the end', () => {
    expect(addressProofText('account-1', 'bc1q-login', CHALLENGE)).toBe(TEXT);
  });

  it.each([
    [TEXT, true],
    ['DFX wallet: prove Spark identity\naccount: account-1', true],
    [`\n ${TEXT}`, true],
    ['DFX wallet', false],
    ['', false],
  ])('a text with the title of a proof is known as one: %j', (text, known) => {
    expect(isWalletProofText(text)).toBe(known);
  });
});

describe('loginProof', () => {
  beforeEach(() => {
    mockRequestChallenge.mockReset().mockResolvedValue({ challenge: CHALLENGE, message: TEXT });
    mockSign.mockReset().mockReturnValue('c2lnbmF0dXJl');
    mockRequestLoginProof.mockReset().mockResolvedValue({ signature: '0x1aF9' });
    setOpenPasskey(SESSION);
  });

  afterEach(() => {
    jest.useRealTimers();
    setOpenPasskey(undefined);
  });

  it('is what wallet-api answers for the signature of its challenge, asked with the open wallet session', async () => {
    await expect(loginProof('bc1q-login')).resolves.toBe('0x1aF9');

    expect(mockRequestChallenge.mock.calls).toEqual([['wallet-token', 'bc1q-login', expect.any(AbortSignal)]]);
    expect(mockSign.mock.calls).toEqual([[KEYS, 'bc1q-login', TEXT]]);
    expect(mockRequestLoginProof.mock.calls).toEqual([
      [
        'wallet-token',
        { address: 'bc1q-login', challenge: CHALLENGE, signature: 'c2lnbmF0dXJl' },
        mockRequestChallenge.mock.calls[0][2],
      ],
    ]);
    expect(mockRequestChallenge.mock.calls[0][2].aborted).toBe(false);
  });

  // wallet-api compares the address of the second request with the one of the first.
  it.each(['bc1q-login', 'BC1Q-LOGIN', '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01'])(
    'names the address byte for byte in both requests: %s',
    async (address) => {
      mockRequestChallenge.mockResolvedValue({ challenge: CHALLENGE, message: TEXT.replace('bc1q-login', address) });

      await expect(loginProof(address)).resolves.toBe('0x1aF9');
      expect(mockRequestChallenge.mock.calls[0][1]).toBe(address);
      expect(mockRequestLoginProof.mock.calls[0][1].address).toBe(address);
    },
  );

  it.each([
    ['an open wallet session', () => setOpenPasskey(undefined)],
    ['the account of the session', () => setOpenPasskey({ ...SESSION, accountId: undefined })],
  ])('is none without %s, and nothing is asked', async (_name, arrange) => {
    arrange();

    await expect(loginProof('bc1q-login')).resolves.toBeUndefined();
    expect(mockRequestChallenge).not.toHaveBeenCalled();
    expect(mockRequestLoginProof).not.toHaveBeenCalled();
  });

  it.each([
    ['no answer', undefined],
    ['null', null],
    ['no challenge', { message: TEXT }],
    ['a short challenge', { challenge: 'ab', message: TEXT.replace(CHALLENGE, 'ab') }],
    ['a challenge in capitals', { challenge: CAPITALS, message: TEXT.replace(CHALLENGE, CAPITALS) }],
    ['a challenge that is no text', { challenge: 1, message: TEXT }],
    ['no message', { challenge: CHALLENGE }],
    ['the text of another account', { challenge: CHALLENGE, message: TEXT.replace('account-1', 'account-2') }],
    ['the text of another address', { challenge: CHALLENGE, message: TEXT.replace('bc1q-login', 'bc1q-other') }],
    ['the text of another challenge', { challenge: CHALLENGE, message: TEXT.replace(CHALLENGE, 'f'.repeat(64)) }],
    ['the text of another purpose', { challenge: CHALLENGE, message: TEXT.replace('dfx-proof', 'other') }],
    ['a text with one more line break', { challenge: CHALLENGE, message: `${TEXT}\n` }],
    ['a text with other line breaks', { challenge: CHALLENGE, message: TEXT.replace(/\n/g, '\r\n') }],
  ])('is none for a challenge answer with %s, and nothing is signed', async (_name, answer) => {
    mockRequestChallenge.mockResolvedValue(answer);

    await expect(loginProof('bc1q-login')).resolves.toBeUndefined();
    expect(mockSign).not.toHaveBeenCalled();
    expect(mockRequestLoginProof).not.toHaveBeenCalled();
  });

  it.each([
    ['was locked', undefined],
    ['holds no keys any more', { ...SESSION, keys: undefined }],
    ['was opened by another session', { ...SESSION, token: 'other-token' }],
  ])('is none when the wallet %s before the signature, and nothing is signed', async (_name, next) => {
    mockRequestChallenge.mockImplementation(async () => {
      setOpenPasskey(next);
      return { challenge: CHALLENGE, message: TEXT };
    });

    await expect(loginProof('bc1q-login')).resolves.toBeUndefined();
    expect(mockSign).not.toHaveBeenCalled();
    expect(mockRequestLoginProof).not.toHaveBeenCalled();
  });

  it('is none when the signer refuses, and nothing is sent', async () => {
    mockSign.mockImplementation(() => {
      throw new Error('not an address of this ring');
    });

    await expect(loginProof('bc1q-login')).resolves.toBeUndefined();
    expect(mockRequestLoginProof).not.toHaveBeenCalled();
  });

  it.each([
    ['no answer', undefined],
    ['null', null],
    ['an answer without it', { proof: '0x1af9' }],
    ['an empty text', { signature: '' }],
    ['a text that is no hex with 0x', { signature: '1af9' }],
    ['0x alone', { signature: '0x' }],
    ['no text', { signature: { value: '0x1af9' } }],
  ])('is none for %s to the signature', async (_name, answer) => {
    mockRequestLoginProof.mockResolvedValue(answer);
    await expect(loginProof('bc1q-login')).resolves.toBeUndefined();
  });

  describe.each([
    ['the challenge', mockRequestChallenge],
    ['the confirmation', mockRequestLoginProof],
  ])('when the request for %s fails', (_request, request) => {
    it.each([403, 404, 429, 503, 0])('with %s it is none, and no request is repeated', async (statusCode) => {
      request.mockRejectedValue({ statusCode });

      await expect(loginProof('bc1q-login')).resolves.toBeUndefined();
      expect(mockRequestChallenge).toHaveBeenCalledTimes(1);
      expect(request).toHaveBeenCalledTimes(1);
    });
  });

  it.each([
    ['the challenge', mockRequestChallenge],
    ['the confirmation', mockRequestLoginProof],
  ])('is none once the wait for %s is over, and ends the request', async (_request, request) => {
    jest.useFakeTimers();
    request.mockReturnValue(new Promise(() => undefined));
    const settled = jest.fn();
    const proof = loginProof('bc1q-login').then(settled);

    await settle();
    expect(request).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(LOGIN_PROOF_TIMEOUT_MS - 1);
    await settle();
    expect(settled).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    await proof;
    expect(settled).toHaveBeenCalledWith(undefined);
    expect(request.mock.calls[0][2].aborted).toBe(true);
  });

  it('signs nothing for a challenge that comes after the wait', async () => {
    jest.useFakeTimers();
    let answer: (value: unknown) => void = () => undefined;
    mockRequestChallenge.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const proof = loginProof('bc1q-login');

    await settle();
    jest.advanceTimersByTime(LOGIN_PROOF_TIMEOUT_MS);
    await expect(proof).resolves.toBeUndefined();
    answer({ challenge: CHALLENGE, message: TEXT });
    await settle();
    expect(mockSign).not.toHaveBeenCalled();
  });

  // The signer of the installed @dfx.swiss/wallet, on the key ring of a public test seed.
  describe('with the signer of the package', () => {
    const MNEMONIC = `${'abandon '.repeat(11)}about`;
    const ring = () => KeyRing.fromMnemonic(MNEMONIC, { bitcoinNetwork: 'mainnet' });
    const LOGIN_ADDRESS = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'; // m/84'/0'/0'/0/0 of that seed

    beforeEach(() => {
      const { signAddressProofText } = jest.requireActual('../components/home/wallet/passkey-address-proof');
      mockSign.mockImplementation(signAddressProofText);
      mockRequestChallenge.mockImplementation(async (_token: string, address: string) => ({
        challenge: CHALLENGE,
        message: TEXT.replace('bc1q-login', address),
      }));
    });

    it('signs the text of the login address and sends the signature', async () => {
      const keys = ring();
      expect(keys.bitcoinAddress(0, 0).address).toBe(LOGIN_ADDRESS);
      setOpenPasskey({ ...SESSION, keys });

      await expect(loginProof(LOGIN_ADDRESS)).resolves.toBe('0x1aF9');
      const signature = Buffer.from(mockRequestLoginProof.mock.calls[0][1].signature, 'base64');
      expect(signature).toHaveLength(65);
      // BIP-137, P2WPKH
      expect(signature[0]).toBeGreaterThanOrEqual(39);
      expect(signature[0]).toBeLessThanOrEqual(42);
    });

    it.each([
      ['an address of another wallet', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', ring],
      [
        'a locked key ring',
        LOGIN_ADDRESS,
        () => {
          const keys = ring();
          keys.wipe();
          return keys;
        },
      ],
    ])('is none for %s, and nothing is sent', async (_name, address, keys) => {
      setOpenPasskey({ ...SESSION, keys: keys() });

      await expect(loginProof(address)).resolves.toBeUndefined();
      expect(mockSign).toHaveBeenCalledTimes(1);
      expect(mockRequestLoginProof).not.toHaveBeenCalled();
    });
  });
});
