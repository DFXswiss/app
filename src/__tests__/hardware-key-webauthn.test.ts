// The browser side of the WebAuthn fallback: the options the API sends become the arguments of
// navigator.credentials.create() and get(), the answer goes back as base64url, and every refusal of the browser has
// its kind.

import {
  createHardwareKeyCredential,
  fromBase64Url,
  getHardwareKeyAssertion,
  HardwareKeyWebAuthnError,
  isWebAuthnSupported,
  toBase64Url,
} from 'src/util/hardware-key-webauthn';

const bytes = (...values: number[]) => new Uint8Array(values).buffer;

const registrationOptions = {
  challenge: 'AQID',
  rp: { id: 'app.dfx.swiss', name: 'DFX' },
  user: { id: 'BAUG', name: 'DFX staff 70', displayName: 'DFX staff 70' },
  pubKeyCredParams: [
    { type: 'public-key' as const, alg: -8 },
    { type: 'public-key' as const, alg: -7 },
  ],
  timeout: 60000,
  attestation: 'direct' as AttestationConveyancePreference,
  authenticatorSelection: {
    authenticatorAttachment: 'cross-platform' as AuthenticatorAttachment,
    residentKey: 'discouraged' as ResidentKeyRequirement,
    requireResidentKey: false,
    userVerification: 'discouraged' as UserVerificationRequirement,
  },
  excludeCredentials: [{ type: 'public-key' as const, id: 'BwgJ' }],
  hints: ['security-key'],
};

const loginOptions = {
  challenge: 'CgsM',
  rpId: 'app.dfx.swiss',
  allowCredentials: [{ type: 'public-key' as const, id: 'BwgJ' }],
  userVerification: 'discouraged' as UserVerificationRequirement,
  timeout: 60000,
};

const mockCreate = jest.fn();
const mockGet = jest.fn();
const originalCredential = window.PublicKeyCredential;

beforeEach(() => {
  mockCreate.mockReset();
  mockGet.mockReset();
  Object.defineProperty(window, 'PublicKeyCredential', { configurable: true, value: jest.fn() });
  Object.defineProperty(navigator, 'credentials', {
    configurable: true,
    value: { create: mockCreate, get: mockGet },
  });
});

afterAll(() => {
  Object.defineProperty(window, 'PublicKeyCredential', { configurable: true, value: originalCredential });
});

describe('hardware-key WebAuthn', () => {
  it('converts base64url both ways, without padding', () => {
    expect(toBase64Url(bytes(0xfb, 0xff, 0xbf))).toBe('-_-_');
    expect(toBase64Url(new Uint8Array([1, 2]))).toBe('AQI');
    expect(Array.from(fromBase64Url('-_-_'))).toEqual([0xfb, 0xff, 0xbf]);
    expect(Array.from(fromBase64Url('AQI'))).toEqual([1, 2]);
  });

  it('knows whether the browser has WebAuthn', () => {
    expect(isWebAuthnSupported()).toBe(true);
    Object.defineProperty(window, 'PublicKeyCredential', { configurable: true, value: undefined });
    expect(isWebAuthnSupported()).toBe(false);
  });

  it('creates a credential of a roaming key, touch only, and returns it as base64url', async () => {
    mockCreate.mockResolvedValue({
      rawId: bytes(7, 8, 9),
      response: { clientDataJSON: bytes(1), attestationObject: bytes(2, 3) },
    });

    await expect(createHardwareKeyCredential(registrationOptions)).resolves.toEqual({
      credentialId: 'BwgJ',
      clientDataJSON: 'AQ',
      attestationObject: 'AgM',
    });

    const { publicKey } = mockCreate.mock.calls[0][0];
    expect(Array.from(publicKey.challenge)).toEqual([1, 2, 3]);
    expect(Array.from(publicKey.user.id)).toEqual([4, 5, 6]);
    expect(Array.from(publicKey.excludeCredentials[0].id)).toEqual([7, 8, 9]);
    expect(publicKey.rp).toEqual({ id: 'app.dfx.swiss', name: 'DFX' });
    expect(publicKey.authenticatorSelection.userVerification).toBe('discouraged');
    expect(publicKey.attestation).toBe('direct');
    expect(publicKey.hints).toEqual(['security-key']);
  });

  it('asks for an assertion of the allowed credentials and returns it as base64url', async () => {
    mockGet.mockResolvedValue({
      rawId: bytes(7, 8, 9),
      response: { clientDataJSON: bytes(1), authenticatorData: bytes(2), signature: bytes(3) },
    });

    await expect(getHardwareKeyAssertion(loginOptions)).resolves.toEqual({
      credentialId: 'BwgJ',
      clientDataJSON: 'AQ',
      authenticatorData: 'Ag',
      signature: 'Aw',
    });

    const { publicKey } = mockGet.mock.calls[0][0];
    expect(Array.from(publicKey.challenge)).toEqual([10, 11, 12]);
    expect(publicKey.rpId).toBe('app.dfx.swiss');
    expect(publicKey.userVerification).toBe('discouraged');
    expect(publicKey.hints).toBeUndefined();
    // without a signal the request names none
    expect(mockGet.mock.calls[0][0]).not.toHaveProperty('signal');
  });

  it('hands the signal to the browser, and an aborted prompt fails like a cancelled one', async () => {
    const controller = new AbortController();
    mockGet.mockImplementation(
      ({ signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))),
        ),
    );

    const assertion = getHardwareKeyAssertion(loginOptions, controller.signal);
    expect(mockGet.mock.calls[0][0].signal).toBe(controller.signal);
    controller.abort();

    await expect(assertion).rejects.toMatchObject({ kind: 'cancelled' });
  });

  it('hands the hints of the login options to the browser', async () => {
    mockGet.mockResolvedValue({
      rawId: bytes(7, 8, 9),
      response: { clientDataJSON: bytes(1), authenticatorData: bytes(2), signature: bytes(3) },
    });

    await getHardwareKeyAssertion({ ...loginOptions, hints: ['security-key'] });

    expect(mockGet.mock.calls[0][0].publicKey.hints).toEqual(['security-key']);
  });

  it('names a refusal without a message as failed, with a message of its own', async () => {
    mockGet.mockRejectedValueOnce(undefined);
    await expect(getHardwareKeyAssertion(loginOptions)).rejects.toMatchObject({
      kind: 'failed',
      message: 'WebAuthn failed',
    });
  });

  it.each([
    ['NotAllowedError', 'cancelled'],
    ['AbortError', 'cancelled'],
    ['InvalidStateError', 'registered'],
    ['NotSupportedError', 'unsupported'],
    ['SecurityError', 'failed'],
  ])('names a refused creation (%s) as %s', async (name, kind) => {
    mockCreate.mockRejectedValue(Object.assign(new Error(name), { name }));
    await expect(createHardwareKeyCredential(registrationOptions)).rejects.toMatchObject({ kind });
  });

  it('names an InvalidStateError of an assertion as failed, and an empty answer as cancelled', async () => {
    mockGet.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'InvalidStateError' }));
    await expect(getHardwareKeyAssertion(loginOptions)).rejects.toMatchObject({ kind: 'failed' });

    mockGet.mockResolvedValueOnce(null);
    await expect(getHardwareKeyAssertion(loginOptions)).rejects.toMatchObject({ kind: 'cancelled' });
    mockCreate.mockResolvedValueOnce(null);
    await expect(createHardwareKeyCredential(registrationOptions)).rejects.toMatchObject({ kind: 'cancelled' });
  });

  it('refuses both ceremonies without WebAuthn and never calls the browser', async () => {
    Object.defineProperty(window, 'PublicKeyCredential', { configurable: true, value: undefined });

    const error = await getHardwareKeyAssertion(loginOptions).catch((e) => e);
    expect(error).toBeInstanceOf(HardwareKeyWebAuthnError);
    expect(error).toMatchObject({ kind: 'unsupported', name: 'HardwareKeyWebAuthnError' });
    await expect(createHardwareKeyCredential(registrationOptions)).rejects.toMatchObject({ kind: 'unsupported' });
    expect(mockGet).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });
});
