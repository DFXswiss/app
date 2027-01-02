// The app's check between the passkey confirmation and the signature: `beforeSign` of @dfx.swiss/wallet's BitcoinSend
// (DFXswiss/packages#405). The package awaits it after the review and the passkey ceremony and signs only when it answers
// exactly `true`; anything else signs nothing, releases the prepared transaction and throws `sign-check-refused`. The
// ceremony can take long (the customer looks for the passkey), and meanwhile the wallet can be locked (the passkey-guard's
// lock of a page that goes into the back/forward cache, the idle lock of a cancellation, which holds no lock off), signed
// out, or another session opened. The app knows that much on the device, without a request and without deciding anything
// of wallet-api's: the check answers `true` only while the session the send was built for is still the open one of this
// tab and the key ring that signs is not wiped. Every BitcoinSend of wallet-client.ts carries it (gatedSend): the send of
// the desk, the sale to DFX and the cancellation of a payment (`bitcoinSend`), and the send of an imported wallet
// (`importSend`). The package is mocked here: `BitcoinSend` keeps its options, and `send` runs the package's order of
// confirm, ceremony, check and signature, so the cases show that a refusal signs nothing.
const mockSign = jest.fn();
const mockRelease = jest.fn();
const mockCeremony = jest.fn();
const mockConfig = jest.fn();
const mockOpenCryptoPay = {
  openCryptoPayCreate: jest.fn(),
  openCryptoPayPayment: jest.fn(),
  openCryptoPayRenew: jest.fn(),
  openCryptoPaySelect: jest.fn(),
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
    return {};
  },
  // The order of BitcoinSend.confirmSignSubmit of 2.0.0-beta.10: confirm, the passkey ceremony, the caller's check
  // (exactly `true` signs; anything else and a throw release and refuse), then the signature.
  BitcoinSend: function BitcoinSend(options: { beforeSign?: (prepared: unknown) => unknown }) {
    return {
      options,
      // gatedSend wraps the submit of every send; these cases never submit.
      submit: jest.fn(),
      send: async (_params: unknown, confirm: (prepared: unknown) => Promise<boolean>) => {
        const prepared = { blockchain: 'BitcoinRegtest', prepare: { prepareId: 'prep-1' } };
        if ((await confirm(prepared)) !== true) throw Object.assign(new Error('declined'), { code: 'send-cancelled' });
        await mockCeremony();
        let answer: unknown;
        try {
          answer = await options.beforeSign?.(prepared);
        } catch (cause) {
          answer = cause;
        }
        if (options.beforeSign && answer !== true) {
          await mockRelease('prep-1');
          throw Object.assign(new Error('The transaction is no longer valid: nothing was signed'), {
            code: 'sign-check-refused',
          });
        }
        return mockSign(prepared);
      },
    };
  },
  PasswordWallet: function PasswordWallet() {
    return {};
  },
  EmailPasswordWallet: function EmailPasswordWallet() {
    return {};
  },
  emailPasswordConfirmer: () => () => Promise.resolve(undefined),
  emailSparkSendConfirmer: () => () => Promise.resolve(undefined),
  SparkDeviceSession: function SparkDeviceSession() {
    return {};
  },
  sparkNetworkOf: () => 'regtest',
  walletApiBitcoinNetwork: () => 'regtest',
  IMPORT_SEND_SCAN: 1000,
  ImportedWallets: function ImportedWallets() {
    return {};
  },
  WalletManagement: function WalletManagement() {
    return {};
  },
  createDefaultKeyValueStore: () => ({}),
  openCryptoPaySendApi: (api: object, payment: object) => ({ ...api, pays: payment }),
  openCryptoPaySendParams: (payment: object, own: object) => ({ pays: payment, ...own }),
  openCryptoPayRecoveryApi: (api: object, payment: object, own: object) => ({ ...api, recovers: payment, ...own }),
}));

jest.mock('@dfx.swiss/core', () => ({
  DfxHttpClient: function DfxHttpClient() {
    return {};
  },
  WalletApi: function WalletApi() {
    return { config: () => mockConfig(), ...mockOpenCryptoPay };
  },
  isConfirmationKeyMissing: () => false,
}));

jest.mock('../components/home/wallet/passkey-host', () => ({
  PASSKEY_SEED_MISMATCH: 'seed mismatch',
  walletEnvForHost: () => 'stg',
}));

import type { WalletOpenCryptoPayPayment } from '@dfx.swiss/core';
import type { KeyRing, OpenedImportedWallet } from '@dfx.swiss/wallet';
import { passkeyErrorMessage } from '../components/home/wallet/passkey-error-text';
import { setOpenPasskey, updateOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { createWalletClient } from '../components/home/wallet/wallet-client';

type Check = (prepared: unknown) => unknown;
type Send = {
  options: { beforeSign?: Check };
  send: (params: unknown, confirm: () => Promise<boolean>) => Promise<unknown>;
};

const PREPARED = { blockchain: 'BitcoinRegtest', prepare: { prepareId: 'prep-1' } };
const REFUSED = 'This payment can no longer be signed. Nothing was sent. Please start it again.';

// A key ring that knows whether it was wiped, as KeyRing does (`wiped`).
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

function passkeySession(keys: KeyRing, token = 'passkey-token'): OpenPasskey {
  return { token, credentialId: 'AQID', bitcoinNetwork: 'regtest', keys };
}

function emailSession(keys: KeyRing): OpenPasskey {
  return { token: 'email-token', accountId: 'account-1', bitcoinNetwork: 'regtest', keys, email: { address: 'a@b.c' } };
}

function checkOf(send: unknown): Check {
  const check = (send as Send).options.beforeSign;
  if (!check) throw new Error('no check before the signature');
  return check;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSign.mockResolvedValue({ txid: 'a'.repeat(64) });
  mockRelease.mockResolvedValue(undefined);
  mockCeremony.mockResolvedValue(undefined);
  mockConfig.mockResolvedValue({ features: {} });
});

afterEach(() => setOpenPasskey(undefined));

describe('the check before the signature of every send of the wallet client', () => {
  it('answers exactly true while the session the send was built for is open and its key ring is not wiped', async () => {
    const keys = ring();
    const session = passkeySession(keys);
    setOpenPasskey(session);
    await expect(Promise.resolve(checkOf(createWalletClient().bitcoinSend(session, keys))(PREPARED))).resolves.toBe(
      true,
    );
  });

  it('keeps answering true when the open session was only updated, for example with a new receive index', async () => {
    const keys = ring();
    const session = passkeySession(keys);
    setOpenPasskey(session);
    const check = checkOf(createWalletClient().bitcoinSend(session, keys));
    expect(updateOpenPasskey(session, { receiveIndex: 3 })).toBe(true);
    await expect(Promise.resolve(check(PREPARED))).resolves.toBe(true);
  });

  it('refuses once the wallet was locked or signed out', async () => {
    const keys = ring();
    const session = passkeySession(keys);
    setOpenPasskey(session);
    const check = checkOf(createWalletClient().bitcoinSend(session, keys));
    setOpenPasskey(undefined);
    await expect(Promise.resolve(check(PREPARED))).resolves.toBe(false);
  });

  it('refuses once another session is open in this tab', async () => {
    const keys = ring();
    const session = passkeySession(keys);
    setOpenPasskey(session);
    const check = checkOf(createWalletClient().bitcoinSend(session, keys));
    setOpenPasskey(passkeySession(ring(), 'newer-token'));
    await expect(Promise.resolve(check(PREPARED))).resolves.toBe(false);
  });

  it('refuses once the key ring that signs was wiped, also while the session object is still there', async () => {
    const keys = ring();
    const session = passkeySession(keys);
    setOpenPasskey(session);
    const check = checkOf(createWalletClient().bitcoinSend(session, keys));
    keys.wipe();
    await expect(Promise.resolve(check(PREPARED))).resolves.toBe(false);
  });

  it('checks a password or e-mail session like a passkey session', async () => {
    const keys = ring();
    const session = emailSession(keys);
    setOpenPasskey(session);
    const check = checkOf(createWalletClient().bitcoinSend(session, keys));
    await expect(Promise.resolve(check(PREPARED))).resolves.toBe(true);
    setOpenPasskey(undefined);
    await expect(Promise.resolve(check(PREPARED))).resolves.toBe(false);
  });

  it("checks the send of an imported wallet against the open session and the imported wallet's own key ring", async () => {
    const own = ring();
    const imported = ring();
    const session = passkeySession(own);
    setOpenPasskey(session);
    const check = checkOf(
      createWalletClient().importSend(session, { keys: imported } as unknown as OpenedImportedWallet),
    );
    await expect(Promise.resolve(check(PREPARED))).resolves.toBe(true);
    imported.wipe();
    await expect(Promise.resolve(check(PREPARED))).resolves.toBe(false);
  });

  it.each([
    ['a passkey', passkeySession],
    ['a password or e-mail', emailSession],
  ])('checks and gates the OpenCryptoPay payment of %s session on its own routes', async (_name, sessionOf) => {
    const keys = ring();
    const session = sessionOf(keys);
    setOpenPasskey(session);
    const payment = { id: 'p-1' } as unknown as WalletOpenCryptoPayPayment;
    const own = { addresses: ['bcrt1qown'], changeAddress: 'bcrt1qown' };
    const gated = { keys, token: session.token, confirmTransaction: expect.any(Function) };
    const pay = createWalletClient().openCryptoPaySend(session, keys, payment);
    expect(pay.sender).toMatchObject({ options: { api: { pays: payment }, ...gated } });
    expect(pay.params(own)).toEqual({ pays: payment, ...own });
    const back = { changeAddress: 'bcrt1qown', feeRate: 'fast' as const };
    const recovery = createWalletClient().openCryptoPayRecovery(session, keys, payment, back);
    expect(recovery).toMatchObject({ options: { api: { recovers: payment, ...back }, ...gated } });
    const checks = [checkOf(pay.sender), checkOf(recovery)];
    for (const check of checks) await expect(Promise.resolve(check(PREPARED))).resolves.toBe(true);
    setOpenPasskey(undefined);
    for (const check of checks) await expect(Promise.resolve(check(PREPARED))).resolves.toBe(false);
  });

  it("asks wallet-api's OpenCryptoPay routes with the token of the session", async () => {
    const routes = createWalletClient().openCryptoPay(passkeySession(ring()));
    await routes.create('link');
    await routes.read('p-1', 20);
    await routes.renew('p-1');
    await routes.select('p-1', 'm-1');
    expect(mockOpenCryptoPay.openCryptoPayCreate).toHaveBeenCalledWith({ input: 'link' }, 'passkey-token');
    expect(mockOpenCryptoPay.openCryptoPayPayment).toHaveBeenCalledWith('p-1', { waitSeconds: 20 }, 'passkey-token');
    expect(mockOpenCryptoPay.openCryptoPayRenew).toHaveBeenCalledWith('p-1', 'passkey-token');
    expect(mockOpenCryptoPay.openCryptoPaySelect).toHaveBeenCalledWith('p-1', { methodId: 'm-1' }, 'passkey-token');
  });

  it('signs nothing when the wallet is locked during the passkey ceremony, and says that nothing was sent', async () => {
    const keys = ring();
    const session = passkeySession(keys);
    setOpenPasskey(session);
    const send = createWalletClient().bitcoinSend(session, keys) as unknown as Send;
    // The lock comes while the customer looks for the passkey: the lock wipes the ring and closes the session.
    mockCeremony.mockImplementationOnce(async () => {
      keys.wipe();
      setOpenPasskey(undefined);
    });
    const refused = await send.send({}, async () => true).catch((error: unknown) => error);
    expect(mockSign).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledWith('prep-1');
    expect((refused as { code?: string }).code).toBe('sign-check-refused');
    expect(passkeyErrorMessage(refused)).toBe(REFUSED);
  });

  it('signs nothing when another session opened during the passkey ceremony', async () => {
    const keys = ring();
    const session = passkeySession(keys);
    setOpenPasskey(session);
    const send = createWalletClient().bitcoinSend(session, keys) as unknown as Send;
    mockCeremony.mockImplementationOnce(async () => setOpenPasskey(passkeySession(ring(), 'newer-token')));
    const refused = await send.send({}, async () => true).catch((error: unknown) => error);
    expect(mockSign).not.toHaveBeenCalled();
    expect(passkeyErrorMessage(refused)).toBe(REFUSED);
  });

  // The check of a caller for the same moment (the order of a swap, wallet-swap-bitcoin.ts): it is asked after the
  // passkey ceremony, however long that took, and only exactly `true` signs.
  it.each([
    ['answers false', () => false],
    ['answers something that is not true', () => 'yes' as unknown as boolean],
    [
      'throws',
      () => {
        throw new Error('the order ran out');
      },
    ],
  ])("signs nothing when the caller's own check %s after the ceremony", async (_name, further) => {
    const keys = ring();
    const session = passkeySession(keys);
    setOpenPasskey(session);
    const asked: string[] = [];
    mockCeremony.mockImplementationOnce(async () => void asked.push('ceremony'));
    const check = jest.fn(() => {
      asked.push('check');
      return further();
    });
    const send = createWalletClient().bitcoinSend(session, keys, check) as unknown as Send;
    const refused = await send.send({}, async () => true).catch((error: unknown) => error);
    expect(asked).toEqual(['ceremony', 'check']);
    expect(check).toHaveBeenCalledWith(PREPARED);
    expect(mockSign).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledWith('prep-1');
    expect((refused as { code?: string }).code).toBe('sign-check-refused');
  });

  it("signs when the session is open and the caller's own check answers true", async () => {
    const keys = ring();
    const session = passkeySession(keys);
    setOpenPasskey(session);
    const check = jest.fn(async () => true);
    const send = createWalletClient().bitcoinSend(session, keys, check) as unknown as Send;
    await expect(send.send({}, async () => true)).resolves.toEqual({ txid: 'a'.repeat(64) });
    expect(check).toHaveBeenCalledTimes(1);
    expect(mockSign).toHaveBeenCalledWith(PREPARED);
  });

  it("does not ask the caller's own check once the session check refused", async () => {
    const keys = ring();
    const session = passkeySession(keys);
    setOpenPasskey(session);
    const check = jest.fn(() => true);
    const send = createWalletClient().bitcoinSend(session, keys, check) as unknown as Send;
    mockCeremony.mockImplementationOnce(async () => setOpenPasskey(undefined));
    await send.send({}, async () => true).catch(() => undefined);
    expect(check).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
  });

  it('signs when the session is still open after the ceremony', async () => {
    const keys = ring();
    const session = passkeySession(keys);
    setOpenPasskey(session);
    const send = createWalletClient().bitcoinSend(session, keys) as unknown as Send;
    await expect(send.send({}, async () => true)).resolves.toEqual({ txid: 'a'.repeat(64) });
    expect(mockSign).toHaveBeenCalledWith(PREPARED);
    expect(mockRelease).not.toHaveBeenCalled();
  });
});
