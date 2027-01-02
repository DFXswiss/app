// The payments on the EVM networks of the wallet client (`evmSend`): one EvmSend of @dfx.swiss/wallet per key ring, with
// the gate of the session (its passkey, or the wallet password of an e-mail account) and ended as soon as the wallet is
// locked, signed out or opened by another sign-in. The package is mocked; its own order (check, review, gate, signature,
// submit) is the package's.
const mockCreated = jest.fn();
const mockEnd = jest.fn();
const mockEvm = {
  account: jest.fn(),
  send: jest.fn(),
  speedUp: jest.fn(),
  cancelPayment: jest.fn(),
  submit: jest.fn(),
  outcome: jest.fn(),
  release: jest.fn(),
};
const mockPasskeyConfirm = jest.fn();
const mockEmailConfirmer = jest.fn();
const mockEmailRun = jest.fn();
const mockConfig = jest.fn();
const mockWalletApi = {
  evmAccount: jest.fn(),
  evmPrepare: jest.fn(),
  evmPrepareSpeedUp: jest.fn(),
  evmPrepareCancel: jest.fn(),
  evmPayment: jest.fn(),
  evmCancelPrepare: jest.fn(),
};

jest.mock('@dfx.swiss/wallet', () => ({
  KeyRing: { fromMnemonic: jest.fn() },
  RP_IDS: { stg: 'stg-app.dfx.swiss', prd: 'app.dfx.swiss', loc: 'localhost' },
  rpIdFor: () => 'stg-app.dfx.swiss',
  CredentialCache: function CredentialCache() {
    return {};
  },
  PasskeyCeremonies: function PasskeyCeremonies() {
    return {};
  },
  WalletApiAuth: function WalletApiAuth() {
    return { evmTransactionConfirmation: (...args: unknown[]) => mockPasskeyConfirm(...args) };
  },
  EvmSend: function EvmSend(options: unknown) {
    mockCreated(options);
    return { ...mockEvm, end: mockEnd };
  },
  EmailPasswordWallet: function EmailPasswordWallet() {
    return {};
  },
  emailEvmConfirmer: (input: unknown) => {
    mockEmailConfirmer(input);
    return (payment: unknown) => mockEmailRun(input, payment);
  },
  walletApiBitcoinNetwork: () => 'regtest',
  createDefaultKeyValueStore: () => ({}),
}));

jest.mock('@dfx.swiss/core', () => ({
  DfxHttpClient: function DfxHttpClient() {
    return {};
  },
  WalletApi: function WalletApi() {
    return { config: () => mockConfig(), ...mockWalletApi };
  },
  isConfirmationKeyMissing: () => false,
}));

jest.mock('../components/home/wallet/passkey-host', () => ({
  PASSKEY_SEED_MISMATCH: 'seed mismatch',
  walletEnvForHost: () => 'stg',
}));

import type { WalletApi } from '@dfx.swiss/core';
import type { KeyRing } from '@dfx.swiss/wallet';
import { publishLiveVersion } from '../components/home/wallet/passkey-live';
import {
  answerConfirmationPassword,
  cancelConfirmationPassword,
  currentConfirmationRequest,
} from '../components/home/wallet/passkey-confirm-request';
import {
  PASSKEY_ERROR_CONFIRMATION_REQUIRED,
  PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED,
  passkeyErrorMessage,
} from '../components/home/wallet/passkey-error-text';
import { setOpenPasskey, updateOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { forgetTransactionConfirmationState } from '../components/home/wallet/passkey-transaction-gate';
import { loadWalletFeatures, resetWalletFeatures } from '../components/home/wallet/passkey-wallet-features';
import { createWalletClient } from '../components/home/wallet/wallet-client';
import { FeatureFlags } from '../config/feature-flags';

const PAYMENT = {
  network: 'Ethereum',
  prepareId: 'p-1',
  signingHash: '0xabc',
  // The gate hands on exactly the three fields the ceremony is bound to.
  extra: 'never handed on',
};
const BOUND = { network: 'Ethereum', prepareId: 'p-1', signingHash: '0xabc' };
const flags = { ...FeatureFlags };

type Options = {
  api: WalletApi;
  token: string;
  env: string;
  keys: KeyRing;
  confirmTransaction: (payment: unknown) => Promise<unknown>;
};

function ring(): KeyRing {
  let wiped = false;
  return {
    get wiped() {
      return wiped;
    },
    wipe: () => {
      wiped = true;
    },
  } as unknown as KeyRing;
}

const passkeySession = (keys: KeyRing): OpenPasskey => ({
  token: 'passkey-token',
  credentialId: 'AQID',
  bitcoinNetwork: 'regtest',
  keys,
});
const passwordWallet = { id: 'password-wallet' } as unknown as NonNullable<OpenPasskey['password']>;
const emailSession = (keys: KeyRing): OpenPasskey => ({
  token: 'email-token',
  accountId: 'account-1',
  bitcoinNetwork: 'regtest',
  email: { address: 'person@example.com' },
  password: passwordWallet,
  keys,
});

const optionsOf = (call = 0): Options => mockCreated.mock.calls[call][0] as Options;

beforeEach(async () => {
  jest.clearAllMocks();
  [mockEvm, mockWalletApi].forEach((mocks) =>
    Object.values(mocks).forEach((method) => method.mockReset().mockResolvedValue(undefined)),
  );
  mockPasskeyConfirm.mockReset();
  mockEmailRun.mockReset();
  Object.assign(FeatureFlags, flags, { passwordWallet: true });
  cancelConfirmationPassword();
  resetWalletFeatures();
  forgetTransactionConfirmationState('email-token');
  forgetTransactionConfirmationState('passkey-token');
  mockConfig.mockResolvedValue({ features: { emailPasswordLogin: true, transactionPasskeyConfirmation: true } });
  await loadWalletFeatures();
});

afterEach(() => setOpenPasskey(undefined));
afterAll(() => {
  Object.assign(FeatureFlags, flags);
});

describe('evmSend of the wallet client', () => {
  it('builds one EvmSend per key ring, with the session’s token and wallet-api alone', () => {
    const keys = ring();
    const session = passkeySession(keys);
    setOpenPasskey(session);
    const client = createWalletClient();
    const send = client.evmSend(session, keys);
    expect(createWalletClient().evmSend(session, keys)).toBe(send);
    expect(mockCreated).toHaveBeenCalledTimes(1);
    expect(optionsOf()).toEqual(expect.objectContaining({ token: 'passkey-token', env: 'stg', keys }));
    const others = ring();
    expect(client.evmSend(passkeySession(others), others)).not.toBe(send);
    expect(mockCreated).toHaveBeenCalledTimes(2);
  });

  it('hands every call to the package as it is', async () => {
    const keys = ring();
    const session = passkeySession(keys);
    setOpenPasskey(session);
    const send = createWalletClient().evmSend(session, keys);
    const confirm = jest.fn();
    const target = { network: 'Ethereum', prepareId: 'p-1' } as const;
    const params = { network: 'Ethereum', asset: 'native', recipient: '0x1', amount: '1', fee: 'fast' } as const;
    const signed = { ...target, hash: '0x2' } as never;
    await send.account('Ethereum');
    await send.send(params, confirm);
    await send.speedUp({ ...target, fee: 'fast' }, confirm);
    await send.cancelPayment(target, confirm);
    await send.submit(signed, { outcomeUnknown: true });
    await send.outcome(target);
    await send.release('Ethereum', 'p-1');
    expect(mockEvm.account).toHaveBeenCalledWith('Ethereum');
    expect(mockEvm.send).toHaveBeenCalledWith(params, confirm);
    expect(mockEvm.speedUp).toHaveBeenCalledWith({ ...target, fee: 'fast' }, confirm);
    expect(mockEvm.cancelPayment).toHaveBeenCalledWith(target, confirm);
    expect(mockEvm.submit).toHaveBeenCalledWith(signed, { outcomeUnknown: true });
    expect(mockEvm.outcome).toHaveBeenCalledWith(target);
    expect(mockEvm.release).toHaveBeenCalledWith('Ethereum', 'p-1');
  });

  it('confirms a passkey session with its passkey, bound to the signing hash of exactly this payment', async () => {
    const keys = ring();
    const confirmation = { challengeId: 'c', response: {} };
    mockPasskeyConfirm.mockResolvedValue(confirmation);
    createWalletClient().evmSend(passkeySession(keys), keys);
    await expect(optionsOf().confirmTransaction(PAYMENT)).resolves.toBe(confirmation);
    expect(mockPasskeyConfirm).toHaveBeenCalledWith('passkey-token', BOUND, new Uint8Array([1, 2, 3]));
    expect(mockEmailConfirmer).not.toHaveBeenCalled();
  });

  it('confirms an e-mail session with its wallet password, never with a passkey', async () => {
    const keys = ring();
    const confirmation = { challengeId: 'c', signature: 's' };
    mockEmailRun.mockImplementation(async (input: { askPassword: () => Promise<string> }) =>
      (await input.askPassword()) === 'correct horse battery' ? confirmation : undefined,
    );
    createWalletClient().evmSend(emailSession(keys), keys);
    const result = optionsOf().confirmTransaction(PAYMENT);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(currentConfirmationRequest()).toBeDefined();
    answerConfirmationPassword({ password: 'correct horse battery' });
    await expect(result).resolves.toBe(confirmation);
    expect(mockEmailConfirmer).toHaveBeenCalledWith(
      expect.objectContaining({ token: 'email-token', wallet: passwordWallet }),
    );
    expect(mockPasskeyConfirm).not.toHaveBeenCalled();
  });

  it('asks neither for a passkey nor for a password while wallet-api’s confirmation is off', async () => {
    mockConfig.mockResolvedValue({ features: { emailPasswordLogin: true } });
    const keys = ring();
    const others = ring();
    createWalletClient().evmSend(passkeySession(keys), keys);
    createWalletClient().evmSend(emailSession(others), others);
    await expect(optionsOf(0).confirmTransaction(PAYMENT)).resolves.toBeUndefined();
    await expect(optionsOf(1).confirmTransaction(PAYMENT)).resolves.toBeUndefined();
    expect(mockPasskeyConfirm).not.toHaveBeenCalled();
    expect(mockEmailRun).not.toHaveBeenCalled();
  });

  it('ends the running payments when the wallet is locked, and an updated session ends nothing', () => {
    const keys = ring();
    const session = passkeySession(keys);
    setOpenPasskey(session);
    const send = createWalletClient().evmSend(session, keys);
    updateOpenPasskey(session, { receiveIndex: 3 });
    expect(mockEnd).not.toHaveBeenCalled();
    expect(createWalletClient().evmSend(session, keys)).toBe(send);
    setOpenPasskey(undefined);
    expect(mockEnd).toHaveBeenCalledTimes(1);
    // It is ended once, and the next sign-in gets an object of its own.
    setOpenPasskey(session);
    setOpenPasskey(undefined);
    expect(mockEnd).toHaveBeenCalledTimes(1);
    expect(createWalletClient().evmSend(session, keys)).not.toBe(send);
  });

  // The wait itself has its own tests (passkey-evm-estimate.test.ts).
  describe('the wallet-api it hands to the package', () => {
    const estimating = { network: 'Ethereum', prepareId: 'p-1', state: 'estimating' };
    const prepared = { ...estimating, state: 'prepared' };
    const request = { assetId: 'Ethereum/ETH', recipient: '0x1', amount: '1', fee: 'fast' } as const;
    const settle = async (): Promise<void> => {
      for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
    };
    const apiOf = (): WalletApi => {
      const keys = ring();
      const session = passkeySession(keys);
      setOpenPasskey(session);
      createWalletClient().evmSend(session, keys);
      return optionsOf().api;
    };

    it.each([
      [
        'a payment',
        (api: WalletApi) => api.evmPrepare('Ethereum', request),
        mockWalletApi.evmPrepare,
        ['Ethereum', request, 'passkey-token'],
      ],
      [
        'a speed-up',
        (api: WalletApi) => api.evmPrepareSpeedUp('Ethereum', 'p-0', { fee: 'fast' }),
        mockWalletApi.evmPrepareSpeedUp,
        ['Ethereum', 'p-0', { fee: 'fast' }, 'passkey-token'],
      ],
      [
        'a cancellation',
        (api: WalletApi) => api.evmPrepareCancel('Ethereum', 'p-0'),
        mockWalletApi.evmPrepareCancel,
        ['Ethereum', 'p-0', 'passkey-token'],
      ],
    ])('answers the prepare of %s once an event has ended its estimate', async (_name, call, method, sent) => {
      method.mockResolvedValue(estimating);
      mockWalletApi.evmPayment.mockResolvedValue(prepared);
      const answered = jest.fn();
      void call(apiOf()).then(answered);
      await settle();
      expect(method.mock.calls).toEqual([sent]);
      expect(answered).not.toHaveBeenCalled();
      expect(mockWalletApi.evmPayment).not.toHaveBeenCalled();
      publishLiveVersion();
      await settle();
      expect(mockWalletApi.evmPayment.mock.calls).toEqual([['Ethereum', 'p-1', 'passkey-token']]);
      expect(answered).toHaveBeenCalledWith(prepared);
    });

    it('releases a payment whose estimate failed', async () => {
      const refusal = Object.assign(new Error('gone'), { statusCode: 404, code: 'PrepareNotFound' });
      mockWalletApi.evmPrepare.mockResolvedValue(estimating);
      mockWalletApi.evmPayment.mockRejectedValue(refusal);
      const failed = jest.fn();
      void apiOf().evmPrepare('Ethereum', request).catch(failed);
      await settle();
      publishLiveVersion();
      await settle();
      expect(failed).toHaveBeenCalledWith(refusal);
      expect(mockWalletApi.evmCancelPrepare.mock.calls).toEqual([['Ethereum', 'p-1', 'passkey-token']]);
    });

    it('hands the payment back to the package, which ended first, when the wallet is locked', async () => {
      mockWalletApi.evmPrepare.mockResolvedValue(estimating);
      const answered = jest.fn();
      void apiOf()
        .evmPrepare('Ethereum', request)
        .then((payment) => answered(payment, mockEnd.mock.calls.length));
      await settle();
      setOpenPasskey(undefined);
      await settle();
      expect(answered).toHaveBeenCalledWith(estimating, 1);
      expect(mockWalletApi.evmPayment).not.toHaveBeenCalled();
    });

    it('is the same wallet-api for everything else', async () => {
      const account = { network: 'Ethereum' };
      mockWalletApi.evmAccount.mockResolvedValue(account);
      await expect(apiOf().evmAccount('Ethereum', 'passkey-token')).resolves.toBe(account);
    });
  });

  it('ends them when another session opens', () => {
    const keys = ring();
    const session = passkeySession(keys);
    setOpenPasskey(session);
    createWalletClient().evmSend(session, keys);
    setOpenPasskey(emailSession(ring()));
    expect(mockEnd).toHaveBeenCalledTimes(1);
  });

  it('reads the confirmation switch again after wallet-api asked for a confirmation the payment did not carry', async () => {
    mockConfig.mockResolvedValue({ features: {} });
    const keys = ring();
    const session = passkeySession(keys);
    const send = createWalletClient().evmSend(session, keys);
    await optionsOf().confirmTransaction(PAYMENT);
    const reads = mockConfig.mock.calls.length;
    await optionsOf().confirmTransaction(PAYMENT);
    expect(mockConfig).toHaveBeenCalledTimes(reads);
    const refused = Object.assign(new Error('refused'), {
      code: 'submit-refused',
      refusal: { statusCode: 403, code: 'TransactionConfirmationRequired' },
    });
    mockEvm.send.mockRejectedValue(refused);
    await expect(send.send({} as never, jest.fn())).rejects.toBe(refused);
    expect(passkeyErrorMessage(refused)).toBe(PASSKEY_ERROR_CONFIRMATION_REQUIRED);
    await optionsOf().confirmTransaction(PAYMENT);
    expect(mockConfig).toHaveBeenCalledTimes(reads + 1);
  });

  it('names no passkey in the refusal of an e-mail session, and hands on any other failure', async () => {
    const keys = ring();
    const send = createWalletClient().evmSend(emailSession(keys), keys);
    const refused = Object.assign(new Error('refused'), {
      code: 'submit-refused',
      refusal: { statusCode: 403, code: 'TransactionConfirmationRequired' },
    });
    mockEvm.speedUp.mockRejectedValue(refused);
    await expect(send.speedUp({} as never, jest.fn())).rejects.toBe(refused);
    expect(passkeyErrorMessage(refused)).toBe(PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED);
    const passkeyKeys = ring();
    const other = createWalletClient().evmSend(passkeySession(passkeyKeys), passkeyKeys);
    for (const failure of [new Error('network'), null]) {
      mockEvm.cancelPayment.mockRejectedValue(failure);
      await expect(other.cancelPayment({} as never, jest.fn())).rejects.toBe(failure);
    }
  });
});
