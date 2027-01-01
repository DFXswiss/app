// The API client of the hardware-key routes: verb, path, body and the auth handling of every call.

const mockCall = jest.fn();
const mockGuardedCall = jest.fn();

jest.mock('@dfx.swiss/react', () => ({ useApi: () => ({ call: mockCall }) }));
jest.mock('src/hooks/guarded-api.hook', () => ({ useGuardedApi: () => ({ call: mockGuardedCall }) }));

import { act, renderHook } from '@testing-library/react';
import {
  HardwareKey,
  HardwareKeyPath,
  HardwareKeyState,
  HardwareKeyStatus,
  HardwareKeyWebAuthnRegistrationResult,
  offersSelfApproval,
  useHardwareKeyAdmin,
  useHardwareKeyAuth,
  useHardwareKeySelfApproval,
  useSelfApprovalOffered,
} from 'src/hooks/hardware-key.hook';

// the API's HardwareKeyDto: the own registration answers the key without account and person
const ownKey: HardwareKey = {
  id: 3,
  status: HardwareKeyState.ACTIVE,
  path: HardwareKeyPath.WEBAUTHN,
  fingerprint: 'SHA256:abc',
  publicKey: 'ssh-ed25519 AAAA',
  serial: 12345678,
  firmware: '5.7.1',
  created: '2026-12-01T00:00:00.000Z',
};

beforeEach(() => {
  mockCall.mockReset().mockResolvedValue('answer');
  mockGuardedCall.mockReset().mockResolvedValue('answer');
});

describe('useHardwareKeyAuth', () => {
  it('reads the status without the automatic logout on 401', async () => {
    const { result } = renderHook(() => useHardwareKeyAuth());
    await expect(result.current.getStatus()).resolves.toBe('answer');
    expect(mockCall).toHaveBeenCalledWith({ url: 'auth/hardwareKey/status', method: 'GET', skipAuthHandling: true });
  });

  it('reads the own keys without the automatic logout on 401', async () => {
    const { result } = renderHook(() => useHardwareKeyAuth());
    await expect(result.current.getOwnKeys()).resolves.toBe('answer');
    expect(mockCall).toHaveBeenCalledWith({ url: 'auth/hardwareKey', method: 'GET', skipAuthHandling: true });
  });

  it('asks for a login challenge', async () => {
    const { result } = renderHook(() => useHardwareKeyAuth());
    await result.current.createLoginChallenge();
    expect(mockCall).toHaveBeenCalledWith({
      url: 'auth/hardwareKey/challenge',
      method: 'POST',
      skipAuthHandling: true,
    });
  });

  it('sends challenge and signature to the verification', async () => {
    const { result } = renderHook(() => useHardwareKeyAuth());
    await result.current.verifyLogin('c1', 'sig');
    expect(mockCall).toHaveBeenCalledWith({
      url: 'auth/hardwareKey/verify',
      method: 'POST',
      data: { challenge: 'c1', signature: 'sig' },
      skipAuthHandling: true,
    });
  });

  it('asks for an enrollment challenge', async () => {
    const { result } = renderHook(() => useHardwareKeyAuth());
    await result.current.createEnrollmentChallenge();
    expect(mockCall).toHaveBeenCalledWith({
      url: 'auth/hardwareKey/enrollment/challenge',
      method: 'POST',
      skipAuthHandling: true,
    });
  });

  it('registers a key with its attestation', async () => {
    const dto = {
      challenge: 'e1',
      signature: 'sig',
      publicKey: 'ssh-ed25519 AAAA',
      attestation: 'PEM',
      attestationIntermediate: 'F9',
    };
    mockCall.mockResolvedValueOnce({ ...ownKey, path: HardwareKeyPath.PIV });
    const { result } = renderHook(() => useHardwareKeyAuth());
    const key: HardwareKey = await result.current.enroll(dto);
    expect(key).toEqual({ ...ownKey, path: HardwareKeyPath.PIV });
    expect(key).not.toHaveProperty('userDataId');
    expect(mockCall).toHaveBeenCalledWith({
      url: 'auth/hardwareKey',
      method: 'POST',
      data: dto,
      skipAuthHandling: true,
    });
  });

  it('asks for the WebAuthn options of a registration and of a login', async () => {
    const { result } = renderHook(() => useHardwareKeyAuth());
    await result.current.createWebAuthnRegistrationOptions();
    await result.current.createWebAuthnLoginOptions();
    expect(mockCall).toHaveBeenCalledWith({
      url: 'auth/hardwareKey/webAuthn/registration/options',
      method: 'POST',
      skipAuthHandling: true,
    });
    expect(mockCall).toHaveBeenCalledWith({
      url: 'auth/hardwareKey/webAuthn/challenge',
      method: 'POST',
      skipAuthHandling: true,
    });
  });

  it('sends the WebAuthn registration and assertion', async () => {
    const registration = { challenge: 'w1', credentialId: 'id', clientDataJSON: 'cd', attestationObject: 'ao' };
    const assertion = {
      challenge: 'w2',
      credentialId: 'id',
      clientDataJSON: 'cd',
      authenticatorData: 'ad',
      signature: 's',
    };
    mockCall.mockResolvedValueOnce({ key: ownKey, accessToken: 'token' });
    const { result } = renderHook(() => useHardwareKeyAuth());
    const registered: HardwareKeyWebAuthnRegistrationResult = await result.current.registerWebAuthn(registration);
    expect(registered).toEqual({ key: ownKey, accessToken: 'token' });
    expect(registered.key).not.toHaveProperty('userDataId');
    await result.current.verifyWebAuthnLogin(assertion);
    expect(mockCall).toHaveBeenCalledWith({
      url: 'auth/hardwareKey/webAuthn/registration',
      method: 'POST',
      data: registration,
      skipAuthHandling: true,
    });
    expect(mockCall).toHaveBeenCalledWith({
      url: 'auth/hardwareKey/webAuthn/verify',
      method: 'POST',
      data: assertion,
      skipAuthHandling: true,
    });
  });
});

describe('useHardwareKeySelfApproval', () => {
  const assertion = { credentialId: 'id', clientDataJSON: 'cd', authenticatorData: 'ad', signature: 's' };

  const waiting = { id: 11, comparisonCode: 'K7QM-2XRP', created: '2026-12-31T08:05:00.000Z' };

  it.each([
    ['the keys that wait', [waiting, { ...waiting, id: 12 }]],
    ['an empty list', []],
  ])('reads %s without the automatic logout on 401', async (_, list) => {
    mockCall.mockResolvedValueOnce(list);
    const { result } = renderHook(() => useHardwareKeySelfApproval());
    await expect(result.current.getSelfApprovals()).resolves.toEqual(list);
    expect(mockCall).toHaveBeenCalledWith({
      url: 'auth/hardwareKey/selfApproval',
      method: 'GET',
      skipAuthHandling: true,
    });
  });

  it.each<[string, unknown]>([
    ['no list', { keys: [waiting] }],
    ['no answer', undefined],
    ['an entry that is null', [null]],
    ['an empty entry', [{}]],
    ['an entry whose id is a text', [{ ...waiting, id: '11' }]],
    ['an entry without the code', [{ id: 11, created: waiting.created }]],
    ['an entry without the time', [{ id: 11, comparisonCode: waiting.comparisonCode }]],
    ['a malformed entry beside a complete one', [waiting, null]],
  ])('fails on %s instead of reading it as a list', async (_, answer) => {
    mockCall.mockResolvedValueOnce(answer);
    const { result } = renderHook(() => useHardwareKeySelfApproval());
    await expect(result.current.getSelfApprovals()).rejects.toThrow('The API answered no list of waiting keys');
  });

  it('hands on the refusal of the list as the API gave it', async () => {
    const refusal = Object.assign(new Error('api'), { statusCode: 403 });
    mockCall.mockRejectedValueOnce(refusal);
    const { result } = renderHook(() => useHardwareKeySelfApproval());
    await expect(result.current.getSelfApprovals()).rejects.toBe(refusal);
  });

  type Api = ReturnType<typeof useHardwareKeySelfApproval>;
  it.each<[string, (api: Api) => Promise<unknown>, unknown]>([
    ['challenge', (api) => api.createSelfApprovalChallenge(5), { keyId: 5 }],
    [
      'verify',
      (api) => api.verifySelfApproval({ keyId: 5, challenge: 'c', signature: 's' }),
      { keyId: 5, challenge: 'c', signature: 's' },
    ],
    ['webAuthn/challenge', (api) => api.createSelfApprovalWebAuthnOptions(5), { keyId: 5 }],
    [
      'webAuthn/verify',
      (api) => api.verifySelfApprovalWebAuthn({ keyId: 5, challenge: 'c', ...assertion }),
      { keyId: 5, challenge: 'c', ...assertion },
    ],
  ])('posts to selfApproval/%s', async (path, send, data) => {
    const { result } = renderHook(() => useHardwareKeySelfApproval());
    await expect(send(result.current)).resolves.toBe('answer');
    expect(mockCall).toHaveBeenCalledWith({
      url: `auth/hardwareKey/selfApproval/${path}`,
      method: 'POST',
      data,
      skipAuthHandling: true,
    });
  });
});

// fail-closed: only the exact signal of the API offers the approval
describe('offersSelfApproval', () => {
  it.each<[boolean, string, unknown]>([
    [true, 'true', { keySelfApproval: true }],
    [false, 'false', { keySelfApproval: false }],
    [false, 'an absent field', {}],
    [false, 'null', { keySelfApproval: null }],
    [false, 'a text', { keySelfApproval: 'true' }],
    [false, 'a number', { keySelfApproval: 1 }],
    [false, 'an object', { keySelfApproval: { available: true } }],
    [false, 'a status that is a text', 'status'],
    [false, 'no status', undefined],
    [false, 'an empty answer', null],
  ])('answers %s for %s', (offered, _name, status) => {
    expect(offersSelfApproval(status as HardwareKeyStatus)).toBe(offered);
  });
});

describe('useSelfApprovalOffered', () => {
  const settle = () => act(async () => undefined);
  const renderOffer = (token?: string) =>
    renderHook((props: { token?: string }) => useSelfApprovalOffered(props.token), { initialProps: { token } });

  it('offers it once the API answered the signal, and asks once for a token', async () => {
    mockCall.mockResolvedValue({ keySelfApproval: true });
    const { result, rerender } = renderOffer('a');
    expect(result.current).toBe(false);

    await settle();
    rerender({ token: 'a' });

    expect(result.current).toBe(true);
    expect(mockCall.mock.calls).toEqual([[{ url: 'auth/hardwareKey/status', method: 'GET', skipAuthHandling: true }]]);
  });

  it('asks nothing without a token', async () => {
    const { result } = renderOffer();
    await settle();

    expect(result.current).toBe(false);
    expect(mockCall).not.toHaveBeenCalled();
  });

  it.each([
    ['an answer without the signal', () => mockCall.mockResolvedValue({ required: true })],
    ['a failed request', () => mockCall.mockRejectedValue(new Error('offline'))],
  ])('does not offer it after %s', async (_, arrange) => {
    arrange();
    const { result } = renderOffer('a');
    await settle();

    expect(result.current).toBe(false);
  });

  it('lets no answer of an earlier session decide for the next one', async () => {
    let answerFirst!: (status: unknown) => void;
    mockCall
      .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce({ keySelfApproval: true })
      .mockRejectedValueOnce(new Error('offline'));
    const { result, rerender } = renderOffer('a');

    rerender({ token: 'b' });
    await settle();
    await act(async () => answerFirst({ keySelfApproval: false }));
    expect(result.current).toBe(true);

    rerender({ token: 'c' });
    expect(result.current).toBe(false);
    await settle();
    expect(result.current).toBe(false);
  });

  it.each([
    ['before the session changed', true],
    ['after the session returned', false],
  ])('asks anew when a session returns: an offer answered %s does not count for a failed request', async (_, early) => {
    let answerFirst!: (status: unknown) => void;
    let failLast!: (error: unknown) => void;
    mockCall
      .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce({ keySelfApproval: false })
      .mockReturnValueOnce(new Promise((_resolve, reject) => (failLast = reject)));
    const offerFirst = () => act(async () => answerFirst({ keySelfApproval: true }));
    const { result, rerender } = renderOffer('a');
    if (early) await offerFirst();
    expect(result.current).toBe(early);

    rerender({ token: 'b' });
    // the answer of the session between is still open when the first one returns
    rerender({ token: 'a' });
    expect(mockCall).toHaveBeenCalledTimes(3);
    if (!early) await offerFirst();
    expect(result.current).toBe(false);

    await act(async () => failLast(new Error('offline')));
    expect(result.current).toBe(false);
  });

  it('offers it again to a session that returns once its own request answered the signal', async () => {
    mockCall.mockResolvedValue({ keySelfApproval: true });
    const { result, rerender } = renderOffer('a');
    await settle();
    rerender({ token: 'b' });
    rerender({ token: 'a' });
    expect(result.current).toBe(false);

    await settle();
    expect(result.current).toBe(true);
  });
});

describe('useHardwareKeyAdmin', () => {
  it('lists the keys of one status through the staff API', async () => {
    const { result } = renderHook(() => useHardwareKeyAdmin());
    await result.current.getKeys(HardwareKeyState.PENDING);
    expect(mockGuardedCall).toHaveBeenCalledWith({ url: 'hardwareKey?status=Pending', method: 'GET' });
  });

  it.each([
    ['approveKey', 'approve'],
    ['rejectKey', 'reject'],
    ['revokeKey', 'revoke'],
  ] as const)('%s puts hardwareKey/:id/%s', async (method, path) => {
    const { result } = renderHook(() => useHardwareKeyAdmin());
    await result.current[method](5);
    expect(mockGuardedCall).toHaveBeenCalledWith({ url: `hardwareKey/5/${path}`, method: 'PUT' });
  });
});
