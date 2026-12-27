// Pending invites (DFX API switch pendingInvite): the DFX API keeps the invite of an invitation link until the first
// sign-in (DFXswiss/backend#6886); the device keeps only its key, dfx.srv.inviteKey.

const mockCall = jest.fn();
const mockGetInviteConfig = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  useApi: () => ({ call: mockCall }),
  useAuth: () => ({ getInviteConfig: mockGetInviteConfig }),
}));

import { renderHook } from '@testing-library/react';
import { usePendingInviteApi } from '../hooks/pending-invite.hook';
import {
  DELIVERED_INVITE_STORAGE,
  INVITE_KEY_STORAGE,
  PendingInviteStatus,
  isInviteKey,
  readInviteKey,
  removeInviteKey,
  removeStoredInvite,
  removeStoredInviteParam,
  storeInviteKey,
} from '../util/pending-invite';

const KEY = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123_-Q';
const QUERY_PARAMS = 'dfx.srv.queryParams';

beforeEach(() => {
  mockCall.mockReset();
  mockGetInviteConfig.mockReset();
  localStorage.clear();
});

describe('isInviteKey', () => {
  it('accepts 43 characters of base64url', () => {
    expect(isInviteKey(KEY)).toBe(true);
  });

  it.each([undefined, 42, '', 'Partner', `${KEY}A`, KEY.slice(1), `${KEY.slice(1)}=`, `${KEY.slice(1)}+`])(
    'refuses %p',
    (value) => {
      expect(isInviteKey(value)).toBe(false);
    },
  );
});

describe('the stored key', () => {
  it('stores, reads and removes only the key', () => {
    expect(readInviteKey()).toBeUndefined();

    storeInviteKey(KEY);
    expect(localStorage.getItem(INVITE_KEY_STORAGE)).toBe(KEY);
    expect(readInviteKey()).toBe(KEY);

    removeInviteKey();
    expect(localStorage.getItem(INVITE_KEY_STORAGE)).toBeNull();
    expect(readInviteKey()).toBeUndefined();
  });

  it('removes a stored value that is no key and reads none', () => {
    localStorage.setItem(INVITE_KEY_STORAGE, 'Partner');

    expect(readInviteKey()).toBeUndefined();
    expect(localStorage.getItem(INVITE_KEY_STORAGE)).toBeNull();
  });
});

describe('removeStoredInvite', () => {
  it('removes the delivery record and the invite of the stored parameters and keeps the others', () => {
    localStorage.setItem(DELIVERED_INVITE_STORAGE, '["Partner"]');
    localStorage.setItem(QUERY_PARAMS, JSON.stringify({ invite: 'Partner', wallet: 'Stored' }));

    removeStoredInvite();

    expect(localStorage.getItem(DELIVERED_INVITE_STORAGE)).toBeNull();
    expect(JSON.parse(localStorage.getItem(QUERY_PARAMS) ?? 'null')).toEqual({ wallet: 'Stored' });
  });

  it('removes stored parameters that held only an invite', () => {
    localStorage.setItem(QUERY_PARAMS, JSON.stringify({ invite: 'Partner' }));

    removeStoredInvite();

    expect(localStorage.getItem(QUERY_PARAMS)).toBeNull();
  });

  it.each([JSON.stringify({ wallet: 'Stored' }), '42', 'null', '"Partner"'])(
    'leaves stored parameters without an invite as they are (%s)',
    (stored) => {
      localStorage.setItem(QUERY_PARAMS, stored);

      removeStoredInvite();

      expect(localStorage.getItem(QUERY_PARAMS)).toBe(stored);
    },
  );

  it('does nothing without stored parameters and leaves the key alone', () => {
    localStorage.setItem(INVITE_KEY_STORAGE, KEY);

    removeStoredInvite();

    expect(localStorage.getItem(QUERY_PARAMS)).toBeNull();
    expect(localStorage.getItem(INVITE_KEY_STORAGE)).toBe(KEY);
  });
});

// SEC-275: the end of an invitation removes only the stored invite and keeps the delivery record
describe('removeStoredInviteParam', () => {
  it('removes the invite of the stored parameters, keeps the others and the delivery record', () => {
    localStorage.setItem(DELIVERED_INVITE_STORAGE, '["Partner"]');
    localStorage.setItem(QUERY_PARAMS, JSON.stringify({ invite: 'Partner', wallet: 'Stored' }));

    removeStoredInviteParam();

    expect(JSON.parse(localStorage.getItem(QUERY_PARAMS) ?? 'null')).toEqual({ wallet: 'Stored' });
    expect(localStorage.getItem(DELIVERED_INVITE_STORAGE)).toBe('["Partner"]');
  });

  it('removes stored parameters that held only an invite', () => {
    localStorage.setItem(QUERY_PARAMS, JSON.stringify({ invite: 'Partner' }));

    removeStoredInviteParam();

    expect(localStorage.getItem(QUERY_PARAMS)).toBeNull();
  });
});

describe('usePendingInviteApi', () => {
  function api() {
    return renderHook(() => usePendingInviteApi()).result.current;
  }

  it('hands the invite to the DFX API without the session and resolves to its key', async () => {
    const answer = { key: KEY, expires: '2026-12-19T00:00:00.000Z' };
    mockCall.mockResolvedValue(answer);

    await expect(api().createPendingInvite('Partner')).resolves.toEqual(answer);
    expect(mockCall).toHaveBeenCalledWith({
      url: 'auth/invite',
      method: 'POST',
      data: { invite: 'Partner' },
      token: false,
    });
  });

  it.each(Object.values(PendingInviteStatus))('reads the status %s of a key without the session', async (status) => {
    mockCall.mockResolvedValue({ status });

    await expect(api().getPendingInviteStatus('a+b/c')).resolves.toBe(status);
    expect(mockCall).toHaveBeenCalledWith({ url: 'auth/invite?key=a%2Bb%2Fc', method: 'GET', token: false });
  });

  it('passes an error of the DFX API on', async () => {
    const notFound = { statusCode: 404 };
    mockCall.mockRejectedValue(notFound);
    mockGetInviteConfig.mockRejectedValue(notFound);

    await expect(api().getPendingInviteStatus(KEY)).rejects.toBe(notFound);
    await expect(api().createPendingInvite('Partner')).rejects.toBe(notFound);
    await expect(api().getInviteSwitches()).rejects.toBe(notFound);
  });

  it.each([
    { invitation: true, pendingInvite: false },
    { invitation: false, pendingInvite: true },
  ])('reads the switches %p of the invitation flow through the package call', async (switches) => {
    mockGetInviteConfig.mockResolvedValue({ ...switches, other: 1 });

    await expect(api().getInviteSwitches()).resolves.toEqual({ ...switches, other: 1 });
    expect(mockGetInviteConfig).toHaveBeenCalledTimes(1);
    expect(mockCall).not.toHaveBeenCalled();
  });

  it.each([undefined, null, [], { invitation: true }, { invitation: 'true', pendingInvite: false }])(
    'refuses an answer that does not hold both switches (%p)',
    async (answer) => {
      mockGetInviteConfig.mockResolvedValue(answer);

      await expect(api().getInviteSwitches()).rejects.toThrow('Invalid invite configuration');
    },
  );
});
