const mockRequestLoginProof = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  requestLoginProof: (...args: unknown[]) => mockRequestLoginProof(...args),
}));

import { LOGIN_PROOF_TIMEOUT_MS, loginProof } from '../components/home/wallet/passkey-login-proof';
import { setOpenPasskey } from '../components/home/wallet/passkey-session';

describe('loginProof', () => {
  beforeEach(() => {
    mockRequestLoginProof.mockReset();
    setOpenPasskey({ token: 'wallet-token', bitcoinNetwork: 'regtest' });
  });

  afterEach(() => {
    jest.useRealTimers();
    setOpenPasskey(undefined);
  });

  it('is the signature wallet-api answers for the address, asked with the open wallet session', async () => {
    mockRequestLoginProof.mockResolvedValue({ signature: '0x1aF9' });

    await expect(loginProof('bc1q-login')).resolves.toBe('0x1aF9');
    expect(mockRequestLoginProof.mock.calls).toEqual([['wallet-token', 'bc1q-login', expect.any(AbortSignal)]]);
    expect(mockRequestLoginProof.mock.calls[0][2].aborted).toBe(false);
  });

  it('is none without an open wallet session, and nothing is asked', async () => {
    setOpenPasskey(undefined);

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
  ])('is none for %s', async (_name, answer) => {
    mockRequestLoginProof.mockResolvedValue(answer);
    await expect(loginProof('bc1q-login')).resolves.toBeUndefined();
  });

  it.each([
    ['a refusal', { statusCode: 403, code: 'WalletFeatureDisabled' }],
    ['a wallet-api without the route', { statusCode: 404 }],
    ['a lost connection', { statusCode: 0 }],
  ])('is none after %s', async (_name, error) => {
    mockRequestLoginProof.mockRejectedValue(error);
    await expect(loginProof('bc1q-login')).resolves.toBeUndefined();
  });

  it('is none once the wait is over, and ends the request', async () => {
    jest.useFakeTimers();
    mockRequestLoginProof.mockReturnValue(new Promise(() => undefined));
    const settled = jest.fn();
    // lets the pending promises run on, which the fake timers leave alone
    const settle = async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    };
    const proof = loginProof('bc1q-login').then(settled);

    await settle();
    expect(mockRequestLoginProof).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(LOGIN_PROOF_TIMEOUT_MS - 1);
    await settle();
    expect(settled).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    await proof;
    expect(settled).toHaveBeenCalledWith(undefined);
    expect(mockRequestLoginProof.mock.calls[0][2].aborted).toBe(true);
  });
});
