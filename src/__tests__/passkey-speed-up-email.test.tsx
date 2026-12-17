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
      prepareSpeedUp: async (target: unknown, prepareOptions: { feeRateSatPerVb?: number }) => {
        const answer = await mockPrepareSpeedUp(target, prepareOptions);
        mockCheckAnswer(answer, prepareOptions);
        return answer;
      },
      cancel: (...args: unknown[]) => mockRelease(...args),
      submit: jest.fn(),
      outcome: jest.fn(),
      speedUp: async (
        target: unknown,
        confirm: (prepared: unknown) => boolean | Promise<boolean>,
        speedUpOptions: { maxFee?: number; feeRateSatPerVb?: number },
      ) => {
        mockSpeedUp(target, speedUpOptions);
        const prepared = (await mockPrepareSpeedUp(target, speedUpOptions)) as {
          blockchain: string;
          prepare: { prepareId: string; fee: number };
        };
        mockCheckAnswer(prepared, speedUpOptions);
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

import { appendFileSync } from 'fs';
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
import {
  AnswerGuard,
  expectedOf,
  MODEL,
  type Live,
  type Model,
  type Parent,
} from '../test-support/wallet-api-planners';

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

// The answers of the two prepare routes, as wallet-api develop computes them (src/test-support/wallet-api-planners.ts):
// every mocked answer is built from the rate asked and the modelled state, and the prepare of the mocked wallet client
// checks it against the rate the review really asked (mockCheckAnswer); an answer wallet-api cannot give, or a state
// that cannot follow the one before, fails the test.
const guard = new AnswerGuard();
function mockCheckAnswer(answer: unknown, options: { feeRateSatPerVb?: number } | undefined): void {
  guard.check(answer, options);
}
// P: 40,000 sat to DEST from one coin of 100,000 sat at 2 sat/vB (282 sat for 141 vB), no further coins.
const LIVE_P: Live = { inputs: [100_000], amount: 40_000, fee: 282, vsize: 141, coins: [] };
// P paid from a coin of 41,000 sat with further coins of 1,500 and 1,200 sat: at 10 sat/vB wallet-api adds the larger
// coin (209 vB, 2,090 sat); once that coin is spent by another payment, the other one, and the rest of 110 sat goes to
// the fee (2,200 sat).
const LIVE_SMALL: Live = { inputs: [41_000], amount: 40_000, fee: 282, vsize: 141, coins: [1_500, 1_200] };
const LIVE_SMALL_SPENT: Live = { ...LIVE_SMALL, coins: [1_200] };
// PARENT: 60,000 sat to the wallet, paying 141 sat for 141 vB, no further unconfirmed ancestors.
const PARENT_ALONE: Parent = {
  txid: PARENT,
  ancestors: [{ txid: PARENT, fee: 141, vsize: 141, parents: [] }],
  outputs: [60_000],
};

function planOf(model: Model): Record<string, unknown> {
  const plan = expectedOf(model as Exclude<Model, { api: 'deliberate' }>);
  if ('refused' in plan) throw new Error(`wallet-api refuses here: ${plan.refused}`);
  return plan;
}

// A replace-by-fee speed-up checked on the device (as in passkey-speed-up.test.tsx): wallet-api's plan at 10 sat/vB for
// the live version `live`.
function prepared(prepareId: string, live = LIVE_P, rate = 10) {
  const model: Model = { api: 'develop', rate, state: { kind: 'replacement', live } };
  const plan = planOf(model);
  return {
    direction: 'outgoing',
    blockchain: 'BitcoinRegtest',
    feeRate: plan.feeRate,
    originalFee: 282n,
    originalVsize: 141,
    originalTxid: P,
    destination: DEST,
    amount: 40_000n,
    summary: {
      inputs: [],
      fee: BigInt(plan.fee as number),
      outputs: [
        { address: DEST, script: '00', amount: 40_000n, change: false },
        { address: OWN, script: '01', amount: BigInt(plan.change as number), change: false },
      ],
    },
    prepare: { prepareId, kind: 'speedUp', destination: DEST, ...plan, feeRateLimits: { min: 1, max: 100 } },
    [MODEL]: model,
  };
}

// A child that pays for an incoming payment: wallet-api's plan at 10 sat/vB for PARENT, shown fee 2 369 sats.
function preparedChild(prepareId: string, rate = 10, parent = PARENT_ALONE) {
  const model: Model = { api: 'develop', rate, state: { kind: 'child', parent } };
  const plan = planOf(model);
  return {
    direction: 'incoming',
    blockchain: 'BitcoinRegtest',
    feeRate: plan.feeRate,
    summary: {
      inputs: [],
      fee: BigInt(plan.fee as number),
      outputs: [{ address: OWN, script: '01', amount: BigInt(plan.amount as number), change: false }],
    },
    prepare: { prepareId, kind: 'childPaysForParent', destination: OWN, ...plan, feeRateLimits: { min: 1, max: 100 } },
    [MODEL]: model,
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

  afterEach(() => {
    // Every mocked answer of a prepare follows from the rate asked and the modelled state (mockCheckAnswer).
    if (process.env.PREP_LOG) {
      const test = expect.getState().currentTestName;
      for (const each of guard.answers) {
        appendFileSync(process.env.PREP_LOG, JSON.stringify({ test, ...each }) + '\n');
      }
    }
    const faults = [...guard.faults];
    guard.reset();
    expect(faults).toEqual([]);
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
      .mockResolvedValueOnce(prepared('su-1', LIVE_SMALL))
      .mockResolvedValueOnce(prepared('su-2', LIVE_SMALL_SPENT))
      .mockResolvedValueOnce(prepared('su-3', LIVE_SMALL_SPENT))
      .mockResolvedValueOnce(prepared('su-4', LIVE_SMALL_SPENT));
    const { onSent } = await renderReview(emailSession(), OUTGOING);
    await clickSpeedUp();
    // `maxFee` is the shown fee: the higher one (the coin the shown one added was spent meanwhile) is refused before the
    // confirmation, nothing is asked or signed, and the review shows the new figures.
    expect(mockSpeedUp).toHaveBeenCalledWith(OUTGOING, expect.objectContaining({ maxFee: 2_090 }));
    expect(mockRelease).toHaveBeenCalledWith('su-2');
    expect(currentConfirmationRequest()).toBeUndefined();
    expect(mockRun).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
    expect(screen.getByText(SPEED_UP_CHANGED)).toBeInTheDocument();
    // Confirmed again: the newly shown fee is the limit, and only now is the password asked.
    await clickSpeedUp();
    expect(mockSpeedUp).toHaveBeenLastCalledWith(OUTGOING, expect.objectContaining({ maxFee: 2_200 }));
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
