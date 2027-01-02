// The sign-in calls of the app: the sign info with the single-use challenge, the status of an address, and the sign-in that
// sends the signed challenge back unchanged. Those the SDK covers run the published `useAuth` of @dfx.swiss/react; only the
// request function below it is replaced (sign-in-challenge-requests.test.ts checks what leaves the device).

const mockCall = jest.fn();

jest.mock('@dfx.swiss/react/dist/hooks/api.hook', () => ({ useApi: () => ({ call: mockCall }) }));
jest.mock('@dfx.swiss/react', () => ({
  useApi: () => ({ call: mockCall }),
  useAuth: jest.requireActual('@dfx.swiss/react/dist/hooks/auth.hook').useAuth,
}));

import type { AuthWalletType } from '@dfx.swiss/react/dist/definitions/auth';
import { renderHook } from '@testing-library/react';
import { signsStaticMessage, useSignInChallenge } from '../hooks/sign-in-challenge.hook';
import type { AddToAccount } from '../util/login-address.util';
import { SIGN_MESSAGE_RETRY_DELAYS_MS } from '../util/retried-read.util';

const CHALLENGE = 'sign this_Valid_until:_2026-12-04T10:05:00.000Z_Nonce:_abc';
const METAMASK = 'MetaMask' as AuthWalletType;

function hook() {
  return renderHook(() => useSignInChallenge()).result.current;
}

function signIn(wallet?: string, challenge = CHALLENGE): Promise<string> {
  return hook().authenticate(
    '0xaddress',
    '0xsignature',
    'key',
    'special',
    wallet,
    'ref',
    METAMASK,
    'recommendation',
    'EN',
    challenge,
  );
}

beforeEach(() => {
  mockCall.mockReset();
});

describe('useSignInChallenge', () => {
  it('reads the sign message with the challenge and its expiry for an encoded address', async () => {
    const info = { message: 'sign this', challenge: CHALLENGE, challengeExpiryDate: '2026-12-04T10:05:00.000Z' };
    mockCall.mockResolvedValue(info);

    await expect(hook().getSignInfo('bc1 q&x')).resolves.toEqual(info);
    expect(mockCall).toHaveBeenCalledWith({ url: 'auth/signMessage?address=bc1%20q%26x', method: 'GET' });
  });

  it('reads the sign message of an API that issues no challenge', async () => {
    mockCall.mockResolvedValue({ message: 'sign this' });

    await expect(hook().getSignInfo('0xaddress')).resolves.toEqual({ message: 'sign this' });
  });

  it('reads the sign message and the status of an address without the current session', async () => {
    mockCall.mockResolvedValueOnce({ message: 'sign this' }).mockResolvedValueOnce({ known: false });

    await expect(hook().getSignInfo('bc1q', true)).resolves.toEqual({ message: 'sign this' });
    await expect(hook().addressKnown('bc1q', 'sig')).resolves.toBe(false);
    expect(mockCall.mock.calls).toEqual([
      [{ url: 'auth/signMessage?address=bc1q', method: 'GET', token: false, skipAuthHandling: true }],
      [{ url: 'auth/addressStatus', method: 'POST', data: { address: 'bc1q', signature: 'sig' }, token: false }],
    ]);
  });

  // One failed answer (a network error or a 5xx) must not end the sign-in: the wallet would stay without its DFX
  // account.
  describe('after a failed answer for the sign message', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    // Lets the waits of the repeats pass, one after the other.
    async function pass(ms: number): Promise<void> {
      for (let i = 0; i < 10; i++) await Promise.resolve();
      jest.advanceTimersByTime(ms);
      for (let i = 0; i < 10; i++) await Promise.resolve();
    }

    it.each([
      ['a 503', { statusCode: 503, message: 'Service Unavailable' }],
      ['a network error', { statusCode: 0, message: 'Network error: Failed to fetch' }],
    ])('asks again by itself after %s and takes the answer', async (_name, failure) => {
      const info = { message: 'sign this', challenge: CHALLENGE };
      mockCall.mockRejectedValueOnce(failure).mockResolvedValue(info);

      const asked = hook().getSignInfo('bc1q');
      await pass(999);
      expect(mockCall).toHaveBeenCalledTimes(1);
      await pass(1);

      await expect(asked).resolves.toEqual(info);
      expect(mockCall).toHaveBeenCalledTimes(2);
      expect(mockCall.mock.calls[1]).toEqual([{ url: 'auth/signMessage?address=bc1q', method: 'GET' }]);
    });

    it.each([401, 403, 400, 404, 409])('never asks again after the answer %s', async (statusCode) => {
      const refused = { statusCode };
      mockCall.mockRejectedValue(refused);

      const asked = hook().getSignInfo('bc1q', true);
      const failed = expect(asked).rejects.toBe(refused);
      await pass(60_000);

      await failed;
      expect(mockCall).toHaveBeenCalledTimes(1);
    });

    it('asks again after 1, 2 and 4 seconds, then passes the last failure on: 7 seconds in all', async () => {
      const failure = { statusCode: 503 };
      mockCall.mockRejectedValue(failure);
      expect(SIGN_MESSAGE_RETRY_DELAYS_MS).toEqual([1_000, 2_000, 4_000]);

      const asked = hook().getSignInfo('bc1q');
      const failed = expect(asked).rejects.toBe(failure);
      await pass(1_000);
      expect(mockCall).toHaveBeenCalledTimes(2);
      await pass(2_000);
      expect(mockCall).toHaveBeenCalledTimes(3);
      await pass(3_999);
      expect(mockCall).toHaveBeenCalledTimes(3);
      await pass(1);
      await failed;
      expect(mockCall).toHaveBeenCalledTimes(4);

      await pass(600_000);
      expect(mockCall).toHaveBeenCalledTimes(4);
    });

    it('stops asking as soon as the sign-in of its caller is no longer the current one', async () => {
      const failure = { statusCode: 503 };
      mockCall.mockRejectedValue(failure);
      let isCurrent = true;

      const asked = hook().getSignInfo('bc1q', undefined, () => isCurrent);
      const failed = expect(asked).rejects.toBe(failure);
      await pass(1000);
      expect(mockCall).toHaveBeenCalledTimes(2);

      isCurrent = false;
      await pass(600_000);

      await failed;
      expect(mockCall).toHaveBeenCalledTimes(2);
    });

    it('gets a sign-in that is still the current one through one failed answer', async () => {
      const info = { message: 'sign this', challenge: CHALLENGE };
      mockCall.mockRejectedValueOnce({ statusCode: 503 }).mockResolvedValue(info);

      const asked = hook().getSignInfo('bc1q', undefined, () => true);
      await pass(1000);

      await expect(asked).resolves.toEqual(info);
      expect(mockCall).toHaveBeenCalledTimes(2);
    });

    it('never sends the sign-in itself again after a 503: it changes something', async () => {
      const failure = { statusCode: 503 };
      mockCall.mockRejectedValue(failure);

      const sent = signIn('Partner');
      const failed = expect(sent).rejects.toBe(failure);
      await pass(600_000);

      await failed;
      expect(mockCall).toHaveBeenCalledTimes(1);
    });
  });

  it('gives no status for an answer that says neither yes nor no', async () => {
    mockCall.mockResolvedValue({});
    await expect(hook().addressKnown('bc1q', 'sig')).rejects.toThrow('did not say');
  });

  it('signs in with the challenge and a wallet name and resolves to the access token', async () => {
    mockCall.mockResolvedValue({ accessToken: 'session' });

    await expect(signIn('Partner')).resolves.toBe('session');
    expect(mockCall).toHaveBeenCalledTimes(1);
    expect(mockCall).toHaveBeenCalledWith({
      url: 'auth',
      method: 'POST',
      data: {
        address: '0xaddress',
        signature: '0xsignature',
        key: 'key',
        usedRef: 'ref',
        specialCode: 'special',
        walletType: METAMASK,
        recommendationCode: 'recommendation',
        language: 'EN',
        challenge: CHALLENGE,
        wallet: 'Partner',
      },
    });
  });

  it('signs in with the key of a pending invite, also without a challenge (DFXswiss/backend#6886)', async () => {
    const key = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123_-Q';
    mockCall.mockResolvedValue({ accessToken: 'session' });

    await expect(
      hook().authenticate(
        '0xaddress',
        'sig',
        undefined,
        undefined,
        'Partner',
        undefined,
        undefined,
        undefined,
        'EN',
        undefined,
        key,
      ),
    ).resolves.toBe('session');
    expect(mockCall).toHaveBeenCalledWith({
      url: 'auth',
      method: 'POST',
      data: {
        address: '0xaddress',
        signature: 'sig',
        key: undefined,
        usedRef: undefined,
        specialCode: undefined,
        walletType: undefined,
        recommendationCode: undefined,
        language: 'EN',
        challenge: undefined,
        inviteKey: key,
        wallet: 'Partner',
      },
    });
  });

  // The SDK's sign-in cannot carry the key, so this request is the app's own and has to behave like the SDK's.
  describe('with the key of a pending invite', () => {
    const invited = (wallet?: string, addTo?: AddToAccount) =>
      hook().authenticate(
        'bc1qlogin',
        'sig',
        undefined,
        undefined,
        wallet,
        undefined,
        undefined,
        undefined,
        'EN',
        undefined,
        'invite-key',
        false,
        addTo,
      );

    it('sends a numeric wallet as the wallet id', async () => {
      mockCall.mockResolvedValue({ accessToken: 'session' });
      await invited('42');
      expect(mockCall.mock.calls[0][0].data).toMatchObject({ walletId: 42, inviteKey: 'invite-key' });
      expect(mockCall.mock.calls[0][0].data).not.toHaveProperty('wallet');
    });

    it('signs in again without the current session after a 409 and passes every other error on', async () => {
      mockCall.mockRejectedValueOnce({ statusCode: 409 }).mockResolvedValueOnce({ accessToken: 'other-account' });
      await expect(invited()).resolves.toBe('other-account');
      expect(mockCall.mock.calls[1][0]).toEqual({ ...mockCall.mock.calls[0][0], token: false });

      const refused = { statusCode: 400 };
      mockCall.mockReset().mockRejectedValueOnce(refused);
      await expect(invited()).rejects.toBe(refused);
      expect(mockCall).toHaveBeenCalledTimes(1);
    });

    it('adds to the account shown with its session and the key, in one request', async () => {
      const accessToken = `x.${Buffer.from(JSON.stringify({ account: 7 })).toString('base64url')}.x`;
      mockCall.mockResolvedValue({ accessToken });
      const addTo = { accountId: 7, token: 'shown-session', isCurrent: () => true };

      await expect(invited(undefined, addTo)).resolves.toBe(accessToken);
      expect(mockCall.mock.calls).toEqual([
        [
          {
            url: 'auth',
            method: 'POST',
            data: expect.objectContaining({ address: 'bc1qlogin', accountId: 7, inviteKey: 'invite-key' }),
            token: 'shown-session',
            skipAuthHandling: true,
          },
        ],
      ]);
    });
  });

  it('sends no invite key without one', async () => {
    mockCall.mockResolvedValue({ accessToken: 'session' });

    await signIn('Partner');

    expect(mockCall.mock.calls[0][0].data).not.toHaveProperty('inviteKey');
  });

  it('sends a numeric wallet as the wallet id', async () => {
    mockCall.mockResolvedValue({ accessToken: 'session' });

    await signIn('42');

    expect(mockCall.mock.calls[0][0].data.walletId).toBe(42);
    expect(mockCall.mock.calls[0][0].data).not.toHaveProperty('wallet');
  });

  it('sends neither a wallet nor a wallet id without a wallet', async () => {
    mockCall.mockResolvedValue({ accessToken: 'session' });

    await signIn(undefined);

    expect(mockCall.mock.calls[0][0].data).not.toHaveProperty('wallet');
    expect(mockCall.mock.calls[0][0].data).not.toHaveProperty('walletId');
  });

  it('signs in again without the current session after a 409, like the SDK', async () => {
    mockCall.mockRejectedValueOnce({ statusCode: 409 }).mockResolvedValueOnce({ accessToken: 'other-account' });

    await expect(signIn('Partner')).resolves.toBe('other-account');
    expect(mockCall).toHaveBeenCalledTimes(2);
    expect(mockCall.mock.calls[1][0]).toEqual({ ...mockCall.mock.calls[0][0], token: false });
  });

  it('sends the current session with every sign-in that does not say otherwise', async () => {
    mockCall.mockResolvedValue({ accessToken: 'session' });

    await signIn('Partner');

    expect(mockCall.mock.calls[0][0]).not.toHaveProperty('token');
  });

  // The passkey wallet's sign-in that replaces another account's session or renews its own after a merge: the DFX API
  // would add a new address to the account of the session it carries.
  it('signs in without the current session from the start when asked to', async () => {
    mockCall.mockResolvedValue({ accessToken: 'own-account' });

    await expect(
      hook().authenticate(
        'bc1qlogin',
        'sig',
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        'EN',
        undefined,
        undefined,
        true,
      ),
    ).resolves.toBe('own-account');
    expect(mockCall).toHaveBeenCalledTimes(1);
    expect(mockCall.mock.calls[0][0]).toEqual({
      url: 'auth',
      method: 'POST',
      data: expect.objectContaining({ address: 'bc1qlogin', signature: 'sig' }),
      token: false,
    });
  });

  // The passkey wallet joins the account the customer was shown, or nothing happens.
  describe('with the account to add the address to', () => {
    const session = (account: number) => `x.${Buffer.from(JSON.stringify({ account })).toString('base64url')}.x`;
    const isCurrent = jest.fn();
    const add = () =>
      hook().authenticate(
        'bc1qlogin',
        'sig',
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        'EN',
        undefined,
        undefined,
        false,
        { accountId: 7, token: 'shown-session', isCurrent },
      );

    beforeEach(() => isCurrent.mockReset().mockReturnValue(true));

    it('sends the account and the session shown, and leaves the session alone on a refusal', async () => {
      mockCall.mockResolvedValue({ accessToken: session(7) });

      await expect(add()).resolves.toBe(session(7));
      expect(mockCall.mock.calls).toEqual([
        [
          {
            url: 'auth',
            method: 'POST',
            data: expect.objectContaining({ address: 'bc1qlogin', signature: 'sig', accountId: 7 }),
            token: 'shown-session',
            skipAuthHandling: true,
          },
        ],
      ]);
    });

    it('sends nothing once another session is open or the customer signed out', async () => {
      isCurrent.mockReturnValue(false);

      await expect(add()).rejects.toMatchObject({ reason: 'session-changed', byApi: false });
      expect(mockCall).not.toHaveBeenCalled();
    });

    it.each([
      [401, 'SESSION_ACCOUNT_MISMATCH', 'session-changed'],
      [401, 'ACCOUNT_MERGED', 'account-merged'],
      [403, undefined, 'not-allowed'],
      [403, 'TFA_REQUIRED', 'not-allowed'],
      // never repeated without the session: that would open a separate account
      [409, 'ADDRESS_LINKED_TO_OTHER_ACCOUNT', 'address-linked'],
    ])('ends with the refusal %s %s after one request', async (statusCode, code, reason) => {
      mockCall.mockRejectedValue({ statusCode, code });

      await expect(add()).rejects.toMatchObject({ reason, byApi: true });
      expect(mockCall).toHaveBeenCalledTimes(1);
    });

    it.each([
      [400, 'INVALID_SIGNATURE'],
      [409, 'ACCOUNT_UPDATE_IN_PROGRESS'],
      [409, undefined],
      [429, undefined],
      [503, undefined],
      // none of them says anything about the address
    ])('passes the failure %s %s on after one request', async (statusCode, code) => {
      const failure = { statusCode, code };
      mockCall.mockRejectedValue(failure);

      await expect(add()).rejects.toBe(failure);
      expect(mockCall).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['another account', session(8)],
      ['no account', 'session'],
    ])('does not take over a session of %s', async (_name, accessToken) => {
      mockCall.mockResolvedValue({ accessToken });
      await expect(add()).rejects.toMatchObject({ reason: 'session-changed', byApi: true });
    });

    it('keeps a session that changed while the API answered', async () => {
      isCurrent.mockReturnValueOnce(true).mockReturnValue(false);
      mockCall.mockResolvedValue({ accessToken: session(7) });
      await expect(add()).rejects.toMatchObject({ reason: 'session-changed', byApi: false });
    });
  });

  it('passes every other error on', async () => {
    const expired = { statusCode: 401, message: 'Invalid or expired challenge' };
    mockCall.mockRejectedValueOnce(expired);

    await expect(signIn('Partner')).rejects.toBe(expired);
    expect(mockCall).toHaveBeenCalledTimes(1);
  });
});

// The API checks a custodial Lightning login against its stored signature over the static message (backend#6214).
describe('signsStaticMessage', () => {
  it.each(['LNURL1DP68GURN8GHJ7', 'lnurl1dp68gurn8ghj7', 'LNDHUB1ABCDEF', 'alice@example.com'])(
    'signs the static message for the custodial Lightning address %s',
    (address) => {
      expect(signsStaticMessage(address)).toBe(true);
    },
  );

  it.each([`LNNID${'A'.repeat(66)}`, 'bc1qaddress', '0xaddress', 'alice@example'])(
    'signs the challenge for %s',
    (address) => {
      expect(signsStaticMessage(address)).toBe(false);
    },
  );
});
