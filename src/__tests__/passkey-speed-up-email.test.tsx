// Speed up for an e-mail session (wallet-api's bitcoinSpeedUp with DFXswiss/app#2065's e-mail login): the review runs
// on the real wallet client, so the confirmation is the one of every transaction of that session, built once in
// wallet-client.ts (gatedSend, transactionGate, emailTransactionGate): the wallet password instead of the passkey, on
// wallet-api's switch transactionPasskeyConfirmation. Cancel payment of the page gets the same BitcoinSend instance
// (passkey-tx-detail.tsx, cancelSend). As in wallet-client-confirm.test.ts, the package is mocked: each run of the
// e-mail gate is `mockRun`, the passkey ceremony `mockPasskeyConfirm`. BitcoinSend.speedUp follows the order of
// @dfx.swiss/wallet's confirmation point (confirmSignSubmit of DFXswiss/packages#350): prepare, the device's check
// against `maxFee`, the review's confirm, the session's gate (`confirmTransaction` of the options the wallet client
// built), then sign and submit; a declined confirm or a failed gate releases the prepared speed-up.
const mockSendCreated = jest.fn((_options: unknown) => undefined);
const mockConfig = jest.fn();
const mockConfirmer = jest.fn();
const mockRun = jest.fn();
const mockPasskeyConfirm = jest.fn();
const mockReceiveAccount = jest.fn();
const mockFees = jest.fn();
const mockPrepareSpeedUp = jest.fn();
const mockSpeedUp = jest.fn();
const mockSign = jest.fn();
const mockRelease = jest.fn();
const mockHold = jest.fn();
const mockHoldRelease = jest.fn();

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
    return { transactionConfirmation: (...args: unknown[]) => mockPasskeyConfirm(...args) };
  },
  BitcoinSend: function BitcoinSend(options: { confirmTransaction?: (payment: unknown) => Promise<unknown> }) {
    mockSendCreated(options);
    return {
      options,
      receiveAccount: () => mockReceiveAccount(),
      fees: () => mockFees(),
      prepareSpeedUp: (...args: unknown[]) => mockPrepareSpeedUp(...args),
      cancel: (...args: unknown[]) => mockRelease(...args),
      submit: jest.fn(),
      outcome: jest.fn(),
      speedUp: async (
        target: unknown,
        confirm: (prepared: unknown) => boolean | Promise<boolean>,
        speedUpOptions: { maxFee?: number },
      ) => {
        mockSpeedUp(target, speedUpOptions);
        const prepared = (await mockPrepareSpeedUp(target, speedUpOptions)) as {
          blockchain: string;
          prepare: { prepareId: string; fee: number };
        };
        const { prepareId } = prepared.prepare;
        if (speedUpOptions.maxFee !== undefined && prepared.prepare.fee > speedUpOptions.maxFee) {
          await mockRelease(prepareId);
          throw Object.assign(new Error('over'), { code: 'speed-up-mismatch' });
        }
        let confirmed: boolean;
        try {
          confirmed = (await confirm(prepared)) === true;
        } catch (error) {
          await mockRelease(prepareId);
          throw error;
        }
        if (!confirmed) {
          await mockRelease(prepareId);
          throw Object.assign(new Error('declined'), { code: 'send-cancelled' });
        }
        let confirmation: unknown;
        try {
          confirmation = await options.confirmTransaction?.({
            blockchain: prepared.blockchain,
            prepareId,
            txid: 'f'.repeat(64),
          });
        } catch (error) {
          await mockRelease(prepareId);
          throw error;
        }
        return mockSign(prepared, confirmation);
      },
    };
  },
  PasswordWallet: function PasswordWallet() {
    return {};
  },
  EmailPasswordWallet: function EmailPasswordWallet() {
    return { login: jest.fn() };
  },
  emailPasswordConfirmer: (input: unknown) => {
    mockConfirmer(input);
    return (payment: unknown) => mockRun(input, payment);
  },
  walletApiBitcoinNetwork: () => 'regtest',
  IMPORT_SEND_SCAN: 1000,
  ImportedWallets: function ImportedWallets() {
    return {};
  },
  WalletManagement: function WalletManagement() {
    return {};
  },
  createDefaultKeyValueStore: () => ({}),
}));

jest.mock('@dfx.swiss/core', () => ({
  ...jest.requireActual('@dfx.swiss/core'),
  DfxHttpClient: function DfxHttpClient() {
    return {};
  },
  WalletApi: function WalletApi() {
    return { logout: jest.fn(), config: () => mockConfig() };
  },
  isConfirmationKeyMissing: (error: unknown) => (error as { code?: unknown })?.code === 'ConfirmationKeyMissing',
}));

jest.mock('../components/home/wallet/passkey-host', () => ({
  PASSKEY_SEED_MISMATCH: 'seed mismatch',
  walletEnvForHost: () => 'stg',
}));

jest.mock('../components/home/wallet/passkey-guard', () => ({
  holdWalletLock: () => {
    mockHold();
    return mockHoldRelease;
  },
}));

import type { BitcoinSpeedUpTarget } from '@dfx.swiss/wallet';
import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  answerConfirmationPassword,
  cancelConfirmationPassword,
  currentConfirmationRequest,
  PASSKEY_CONFIRM_CANCELLED,
} from '../components/home/wallet/passkey-confirm-request';
import { PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED } from '../components/home/wallet/passkey-error-text';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import PasskeySpeedUp, { SPEED_UP_CHANGED, SPEED_UP_CONFIRM } from '../components/home/wallet/passkey-speed-up';
import { forgetTransactionConfirmationState } from '../components/home/wallet/passkey-transaction-gate';
import { loadWalletFeatures, resetWalletFeatures } from '../components/home/wallet/passkey-wallet-features';
import { createWalletClient } from '../components/home/wallet/wallet-client';
import { FeatureFlags } from '../config/feature-flags';

const P = 'a'.repeat(64);
const PARENT = 'c'.repeat(64);
const TXID = 'f'.repeat(64);
const DEST = 'bcrt1qdestination';
const OWN = 'bcrt1qown';
const CONFIRMATION = { challengeId: 'c-1', signature: 'sig' };
const ON = { features: { emailPasswordLogin: true, transactionPasskeyConfirmation: true, bitcoinSpeedUp: true } };
const keys = { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']>;
const wallet = { id: 'password-wallet' } as unknown as NonNullable<OpenPasskey['password']>;
const flags = { ...FeatureFlags };

const OUTGOING: BitcoinSpeedUpTarget = { direction: 'outgoing', txid: P };
const INCOMING: BitcoinSpeedUpTarget = { direction: 'incoming', txid: PARENT };

function emailSession(): OpenPasskey {
  return {
    token: 'email-token',
    accountId: 'account-1',
    bitcoinNetwork: 'regtest',
    email: { address: 'person@example.com' },
    password: wallet,
    keys,
  };
}

function passkeySession(): OpenPasskey {
  return { token: 'passkey-token', credentialId: 'AQID', bitcoinNetwork: 'regtest', keys };
}

// A replace-by-fee speed-up checked on the device (as in passkey-speed-up.test.tsx) at 10 sat/vB, as wallet-api develop's
// planSpeedUp prices it: shown fee 1 410 sats for 141 vB; with a coin added (209 vB, 120,000 sat in) 2 090 sats.
function prepared(prepareId: string, vsize = 141, totalInput = 100_000) {
  const fee = Math.max(Math.ceil(vsize * 10), 282 + Math.ceil(vsize / 10));
  const change = totalInput - 40_000 - fee;
  return {
    direction: 'outgoing',
    blockchain: 'BitcoinRegtest',
    feeRate: 10,
    originalFee: 282n,
    originalVsize: 141,
    originalTxid: P,
    destination: DEST,
    amount: 40_000n,
    summary: {
      inputs: [],
      fee: BigInt(fee),
      outputs: [
        { address: DEST, script: '00', amount: 40_000n, change: false },
        { address: OWN, script: '01', amount: BigInt(change), change: false },
      ],
    },
    prepare: {
      prepareId,
      kind: 'speedUp',
      destination: DEST,
      amount: 40_000,
      fee,
      feeRate: Math.ceil((fee * 10) / vsize) / 10,
      currentFee: 282,
      currentFeeRate: 2,
      additionalFee: fee - 282,
      remaining: change,
      change,
      vsize,
      addedInputs: vsize === 141 ? 0 : 1,
      feeRateLimits: { min: 1, max: 100 },
    },
  };
}

// A child that pays for an incoming payment, shown fee 2 369 sats: as wallet-api develop's planChildPaysForParent prices
// it at 10 sat/vB (110 vB) for a parent of 141 vB that pays 141 sat, whose output of 60,000 sat it spends.
function preparedChild(prepareId: string) {
  return {
    direction: 'incoming',
    blockchain: 'BitcoinRegtest',
    feeRate: 10,
    summary: { inputs: [], fee: 2_369n, outputs: [{ address: OWN, script: '01', amount: 57_631n, change: false }] },
    prepare: {
      prepareId,
      kind: 'childPaysForParent',
      destination: OWN,
      amount: 57_631,
      fee: 2_369,
      feeRate: 10,
      currentFee: 141,
      currentFeeRate: 1,
      additionalFee: 2_369,
      remaining: 57_631,
      vsize: 110,
      feeRateLimits: { min: 1, max: 100 },
      packageFee: { fee: 1_269, ancestorCount: 1, ancestorVsize: 141 },
    },
  };
}

// A run of the package's e-mail gate that asks the password once and confirms with it.
async function askingRun(input: { askPassword: () => Promise<string | undefined> }): Promise<unknown> {
  const password = await input.askPassword();
  if (password === undefined) throw Object.assign(new Error('cancelled'), { code: 'send-cancelled' });
  return CONFIRMATION;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) await act(async () => undefined);
}

const translate = (text: string, values?: Record<string, string | number>) =>
  text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key])));

// The review of the page with the send the wallet client builds for `session`, as passkey-tx-detail.tsx hands it to
// Speed up and Cancel payment alike.
async function renderReview(session: OpenPasskey, target: BitcoinSpeedUpTarget) {
  const callbacks = { onClose: jest.fn(), onSent: jest.fn(), onRefused: jest.fn(), onEnded: jest.fn() };
  const send = createWalletClient().bitcoinSend(session, keys);
  render(<PasskeySpeedUp target={target} send={send} t={translate} locale="en-US" online {...callbacks} />);
  await settle();
  return { send, ...callbacks };
}

async function clickSpeedUp(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
  await settle();
}

describe('Speed up of an e-mail session (the password confirmation of DFXswiss/app#2065)', () => {
  beforeEach(async () => {
    for (const mock of [
      mockSendCreated,
      mockConfirmer,
      mockRun,
      mockPasskeyConfirm,
      mockReceiveAccount,
      mockFees,
      mockPrepareSpeedUp,
      mockSpeedUp,
      mockSign,
      mockRelease,
      mockHold,
      mockHoldRelease,
    ]) {
      mock.mockReset();
    }
    Object.assign(FeatureFlags, flags, { passwordWallet: true, walletFiatValues: false });
    cancelConfirmationPassword();
    resetWalletFeatures();
    forgetTransactionConfirmationState('email-token');
    forgetTransactionConfirmationState('passkey-token');
    mockConfig.mockResolvedValue(ON);
    await loadWalletFeatures();
    mockReceiveAccount.mockResolvedValue({ addresses: [{ address: OWN }] });
    mockFees.mockResolvedValue({ rates: { fast: 10, normal: 5, slow: 1 }, custom: { min: 1, max: 100 } });
    mockRelease.mockResolvedValue(undefined);
    mockSign.mockResolvedValue({ txid: TXID, prepareId: 'su-2', alreadySubmitted: false });
    mockRun.mockImplementation(askingRun);
  });

  afterAll(() => {
    Object.assign(FeatureFlags, flags);
    forgetTransactionConfirmationState('email-token');
    forgetTransactionConfirmationState('passkey-token');
  });

  it.each([
    ['outgoing (a faster version)', OUTGOING, prepared('su-1'), prepared('su-2'), 1_410],
    ['incoming (a child)', INCOMING, preparedChild('cp-1'), preparedChild('su-2'), 2_369],
  ])(
    'confirms the %s with the wallet password of the session, before anything is signed, within the shown fee',
    async (_name, target, shown, confirmed, fee) => {
      mockPrepareSpeedUp.mockResolvedValueOnce(shown).mockResolvedValueOnce(confirmed);
      const { onSent, onEnded } = await renderReview(emailSession(), target);
      // The review's prepare asks nothing.
      expect(mockConfirmer).not.toHaveBeenCalled();
      expect(currentConfirmationRequest()).toBeUndefined();

      await clickSpeedUp();
      // The one gate of the session's BitcoinSend asks the password; nothing is signed while it waits.
      expect(mockSendCreated).toHaveBeenCalledTimes(1);
      expect(mockSpeedUp).toHaveBeenCalledWith(target, expect.objectContaining({ maxFee: fee }));
      expect(currentConfirmationRequest()).toEqual(expect.objectContaining({ askAddress: false }));
      expect(mockSign).not.toHaveBeenCalled();

      act(() => answerConfirmationPassword({ password: 'correct horse battery' }));
      await settle();
      expect(mockConfirmer).toHaveBeenCalledWith(expect.objectContaining({ token: 'email-token', wallet }));
      expect(mockRun).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ blockchain: 'BitcoinRegtest', prepareId: 'su-2' }),
      );
      expect(mockPasskeyConfirm).not.toHaveBeenCalled();
      expect(mockSign).toHaveBeenCalledTimes(1);
      expect(mockSign).toHaveBeenCalledWith(
        expect.objectContaining({ prepare: expect.objectContaining({ prepareId: 'su-2' }) }),
        CONFIRMATION,
      );
      expect(mockRun.mock.invocationCallOrder[0]).toBeLessThan(mockSign.mock.invocationCallOrder[0]);
      expect(onSent).toHaveBeenCalledTimes(1);
      expect(onEnded).not.toHaveBeenCalled();
      expect(mockHoldRelease).toHaveBeenCalledTimes(1);
    },
  );

  it('confirms a passkey session with its passkey, never with a password', async () => {
    mockPasskeyConfirm.mockResolvedValue({ challengeId: 'p-1', response: {} });
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared('su-1')).mockResolvedValueOnce(prepared('su-2'));
    const { onSent } = await renderReview(passkeySession(), OUTGOING);
    await clickSpeedUp();
    expect(mockPasskeyConfirm).toHaveBeenCalledWith(
      'passkey-token',
      expect.objectContaining({ prepareId: 'su-2' }),
      expect.any(Uint8Array),
    );
    expect(mockConfirmer).not.toHaveBeenCalled();
    expect(currentConfirmationRequest()).toBeUndefined();
    expect(mockSign).toHaveBeenCalledWith(expect.anything(), { challengeId: 'p-1', response: {} });
    expect(onSent).toHaveBeenCalledTimes(1);
  });

  it('signs nothing when the password prompt is cancelled, releases the speed-up and names no passkey', async () => {
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared('su-1')).mockResolvedValueOnce(prepared('su-2'));
    const { onSent, onEnded } = await renderReview(emailSession(), OUTGOING);
    await clickSpeedUp();
    act(() => cancelConfirmationPassword());
    await settle();
    expect(mockRelease).toHaveBeenCalledWith('su-2');
    expect(mockSign).not.toHaveBeenCalled();
    expect(onSent).not.toHaveBeenCalled();
    // The prompt's own sentence, as a declined passkey ends the review with the passkey's; not the general text of
    // `send-cancelled`, which says the payment was cancelled.
    expect(onEnded).toHaveBeenCalledWith(PASSKEY_CONFIRM_CANCELLED);
    expect(PASSKEY_CONFIRM_CANCELLED).not.toMatch(/passkey/i);
    expect(mockHoldRelease).toHaveBeenCalledTimes(1);
  });

  it('signs nothing when the password confirmation is refused, and says so without a passkey', async () => {
    mockRun.mockRejectedValueOnce(Object.assign(new Error('confirmation-mismatch'), { code: 'confirmation-mismatch' }));
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared('su-1')).mockResolvedValueOnce(prepared('su-2'));
    const { onSent, onEnded } = await renderReview(emailSession(), OUTGOING);
    await clickSpeedUp();
    expect(mockRelease).toHaveBeenCalledWith('su-2');
    expect(mockSign).not.toHaveBeenCalled();
    expect(onSent).not.toHaveBeenCalled();
    expect(onEnded).toHaveBeenCalledWith(PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED);
    expect(mockPasskeyConfirm).not.toHaveBeenCalled();
  });

  it('asks no password for a confirmation above the shown fee: refused on the device, shown again, signed after', async () => {
    mockPrepareSpeedUp
      .mockResolvedValueOnce(prepared('su-1'))
      .mockResolvedValueOnce(prepared('su-2', 209, 120_000))
      .mockResolvedValueOnce(prepared('su-3', 209, 120_000))
      .mockResolvedValueOnce(prepared('su-4', 209, 120_000));
    const { onSent } = await renderReview(emailSession(), OUTGOING);
    await clickSpeedUp();
    // `maxFee` is the shown fee: the higher one is refused before the confirmation, nothing is asked or signed, and the
    // review shows the new figures.
    expect(mockSpeedUp).toHaveBeenCalledWith(OUTGOING, expect.objectContaining({ maxFee: 1_410 }));
    expect(mockRelease).toHaveBeenCalledWith('su-2');
    expect(currentConfirmationRequest()).toBeUndefined();
    expect(mockRun).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
    expect(screen.getByText(SPEED_UP_CHANGED)).toBeInTheDocument();
    // Confirmed again: the newly shown fee is the limit, and only now is the password asked.
    await clickSpeedUp();
    expect(mockSpeedUp).toHaveBeenLastCalledWith(OUTGOING, expect.objectContaining({ maxFee: 2_090 }));
    act(() => answerConfirmationPassword({ password: 'correct horse battery' }));
    await settle();
    expect(mockRun).toHaveBeenCalledTimes(1);
    expect(mockSign).toHaveBeenCalledWith(
      expect.objectContaining({ prepare: expect.objectContaining({ prepareId: 'su-4' }) }),
      CONFIRMATION,
    );
    expect(onSent).toHaveBeenCalledTimes(1);
  });
});
