// The API client of the hardware-key routes: verb, path, body and the auth handling of every call.

const mockCall = jest.fn();
const mockGuardedCall = jest.fn();

jest.mock('@dfx.swiss/react', () => ({ useApi: () => ({ call: mockCall }) }));
jest.mock('src/hooks/guarded-api.hook', () => ({ useGuardedApi: () => ({ call: mockGuardedCall }) }));

import { renderHook } from '@testing-library/react';
import { HardwareKeyState, useHardwareKeyAdmin, useHardwareKeyAuth } from 'src/hooks/hardware-key.hook';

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
    const { result } = renderHook(() => useHardwareKeyAuth());
    await result.current.enroll(dto);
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
    const { result } = renderHook(() => useHardwareKeyAuth());
    await result.current.registerWebAuthn(registration);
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
