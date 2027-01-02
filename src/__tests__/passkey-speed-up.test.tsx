const mockGetConfig = jest.fn();
// The catalog of a language the mocked translate reads (namespace → key → text); none: the English keys.
let mockCatalog: Record<string, Record<string, string>> | undefined;
const mockReceiveAccount = jest.fn();
const mockFees = jest.fn();
const mockPrepareSpeedUp = jest.fn();
const mockSpeedUp = jest.fn();
const mockSign = jest.fn();
const mockSubmit = jest.fn();
const mockRelease = jest.fn();
const mockWalletSettings = jest.fn();
const mockHold = jest.fn();
const mockHoldRelease = jest.fn();
const mockGate = jest.fn();
const mockOutcome = jest.fn();
const mockCancelPayment = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  useWalletApi: () => ({ getConfig: mockGetConfig }),
}));
// The wallet client of the page. speedUp behaves as @dfx.swiss/wallet's BitcoinSend.speedUp of DFXswiss/packages#350:
// prepare (wallet-api, checked on the device, refused above `maxFee`), confirm, then sign and submit; a declined or
// throwing confirm releases the prepared speed-up and throws `send-cancelled`, a failed submit throws a
// BitcoinSubmitError-like error.
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    walletSettings: mockWalletSettings,
    bitcoinSend: () => ({
      receiveAccount: mockReceiveAccount,
      fees: mockFees,
      prepareSpeedUp: (target: unknown, options: { feeRateSatPerVb?: number }) => mockCheckedPrepare(target, options),
      speedUp: async (
        target: unknown,
        confirm: (prepared: unknown) => boolean | Promise<boolean>,
        options: { maxFee?: number; feeRateSatPerVb?: number },
      ) => {
        mockSpeedUp(target, options);
        const prepared = (await mockCheckedPrepare(target, options)) as { prepare: { prepareId: string; fee: number } };
        if (options.maxFee !== undefined && prepared.prepare.fee > options.maxFee) {
          await mockRelease(prepared.prepare.prepareId);
          throw Object.assign(new Error('over'), { code: 'speed-up-mismatch' });
        }
        let confirmed: boolean;
        try {
          confirmed = (await confirm(prepared)) === true;
        } catch (error) {
          await mockRelease(prepared.prepare.prepareId);
          throw error;
        }
        if (!confirmed) {
          await mockRelease(prepared.prepare.prepareId);
          throw Object.assign(new Error('declined'), { code: 'send-cancelled' });
        }
        // The passkey gate of the BitcoinSend the wallet client builds (gatedSend, wallet-api's
        // transactionPasskeyConfirmation), after the confirmation and before the signature: a rejection releases the
        // prepared speed-up and nothing is signed.
        let confirmation: unknown;
        try {
          confirmation = await mockGate(prepared);
        } catch (error) {
          await mockRelease(prepared.prepare.prepareId);
          throw error;
        }
        return confirmation === undefined ? mockSign(prepared) : mockSign(prepared, confirmation);
      },
      submit: mockSubmit,
      outcome: mockOutcome,
      cancel: mockRelease,
      cancelPayment: mockCancelPayment,
    }),
  }),
}));
jest.mock('../components/home/wallet/passkey-guard', () => ({
  holdWalletLock: () => {
    mockHold();
    return mockHoldRelease;
  },
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (namespace: string, text: string, values?: Record<string, string | number>) =>
      (mockCatalog?.[namespace]?.[text] ?? text).replace(/{{(\w+)}}/g, (match, key: string) =>
        values?.[key] === undefined ? match : String(values[key]),
      ),
  }),
}));

import type { WalletBitcoinOutgoing } from '@dfx.swiss/core';
import type { BitcoinSpeedUpTarget } from '@dfx.swiss/wallet';
import { ApiException } from '@dfx.swiss/core';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import {
  PASSKEY_ERROR_ALREADY_SENT,
  PASSKEY_ERROR_FEE_RATE,
  PASSKEY_ERROR_SPEED_UP_ALREADY_SPENT,
  PASSKEY_ERROR_SPEED_UP_ANCESTRY,
  PASSKEY_ERROR_SPEED_UP_OWN_PAYMENT,
  PASSKEY_ERROR_SPEED_UP_CHAIN,
  PASSKEY_ERROR_SPEED_UP_CONFIRMED,
  PASSKEY_ERROR_SPEED_UP_MISMATCH,
  PASSKEY_ERROR_SPEED_UP_NOT_FOUND,
  PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
  PASSKEY_ERROR_SPEED_UP_RATE_TOO_LOW,
  PASSKEY_ERROR_SPEED_UP_RATE_TOO_LOW as SPEED_UP_RATE_TOO_LOW_TEXT,
  PASSKEY_ERROR_SPEED_UP_SENDER_REPLACED,
  PASSKEY_ERROR_SPEED_UP_SPED_UP,
  PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD,
  PASSKEY_ERROR_SPEED_UP_TOO_LARGE,
  PASSKEY_ERROR_FALLBACK,
  PASSKEY_ERROR_OUTCOME_UNKNOWN,
  PASSKEY_ERROR_SYNCING,
  speedUpErrorMessage,
  PASSKEY_ERROR_SPEED_UP_FUNDS,
} from '../components/home/wallet/passkey-error-text';
import { PASSKEY_CONFIRM_CANCELLED } from '../components/home/wallet/passkey-confirm-request';
import { HISTORY_TITLES } from '../components/home/wallet/passkey-bitcoin';
import { publishLiveVersion } from '../components/home/wallet/passkey-live';
import {
  CANCEL_PAYMENT,
  CANCELLING_TITLE,
  cancelTxid,
  NOT_CONFIRMED,
  OUTGOING_TITLES,
  outgoingOfHistoryRow,
  outgoingTitle,
  pendingBitcoinRow,
  shownOutgoing,
} from '../components/home/wallet/passkey-outgoing';
import {
  SALE_CANCEL,
  SALE_CANCELLATION_TEXTS,
  SALE_CANCELLING,
  SALE_CONFIRMED,
  SALE_CONFIRMED_WITHOUT_SPEED_UP,
  SALE_NOT_FINAL,
  SALE_OUTGOING_TITLES,
  SALE_SPEED_UP_RATE_EVERYTHING,
  SALE_SPEED_UP_REVIEW_BODY,
  SALE_SPEED_UP_REVIEW_TITLE,
  SALE_SPEED_UP_TEXTS,
  SALE_SPEEDING_UP,
  SALE_TITLE,
  SALE_UNCONFIRMED,
} from '../components/home/wallet/passkey-sale';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import {
  PASSKEY_CONFIRMATION_CANCELLED,
  PASSKEY_CONFIRMATION_FAILED,
  PASSKEY_CONFIRMATION_NO_PASSKEY,
  forgetTransactionConfirmationState,
  transactionConfirmationOn,
  confirmTransactionWithPasskey,
} from '../components/home/wallet/passkey-transaction-gate';
import PasskeySpeedUp, {
  isWaitRefusal,
  lowestReplacementRate,
  newFeeRate,
  rateRefusal,
  refusedRateBounds,
  sameSpeedUp,
  shownFigures,
  SPEED_UP_ADDITIONAL_FEE,
  SPEED_UP_AMOUNT,
  SPEED_UP_CHANGED,
  SPEED_UP_CONFIRM,
  SPEED_UP_CURRENT_RATE,
  SPEED_UP_EXPIRED,
  SPEED_UP_EXPIRED_NEW,
  SPEED_UP_INCOMING_HINT,
  SPEED_UP_KEEP,
  SPEED_UP_PAGE_INCOMING,
  SPEED_UP_PAGE_OUTGOING,
  SPEED_UP_PAGE_SALE,
  SPEED_UP_PREVIOUS_RATE,
  SPEED_UP_RATE,
  SPEED_UP_RATE_ABOVE_MAX,
  SPEED_UP_RATE_ANCESTORS,
  SPEED_UP_RATE_ANCESTORS_AT_MIN,
  SPEED_UP_RATE_EVERYTHING,
  SPEED_UP_RATE_FUNDS,
  SPEED_UP_RATE_FUNDS_AT_MIN,
  SPEED_UP_RATE_MIN,
  SPEED_UP_RATE_PAID,
  SPEED_UP_RATE_PAID_AT_MAX,
  SPEED_UP_RATE_TOO_LARGE,
  SPEED_UP_RATE_TOO_LARGE_AT_MIN,
  SPEED_UP_RATE_TOO_SMALL,
  SPEED_UP_MAY_BE_SENT,
  SPEED_UP_NEW_RATE,
  SPEED_UP_NOT_OFFERED_NOW,
  SPEED_UP_NOT_SENT,
  SPEED_UP_OFFLINE,
  SPEED_UP_PREPARED_AGAIN,
  SPEED_UP_PREPARING,
  SPEED_UP_READ_FAILED,
  SPEED_UP_RECIPIENT,
  SPEED_UP_REFUSED_AFTER_SENT,
  SPEED_UP_REMAINING,
  SPEED_UP_RETRY,
  SPEED_UP_SENDING,
  SPEED_UP_SENT,
  SPEED_UP_SIGN_CHECK_REFUSED,
  SPEED_UP_TITLE_INCOMING,
  SPEED_UP_TITLE_OUTGOING,
  SPEED_UP_TOTAL_FEE,
  SPEED_UP_SWITCHED_OFF,
  SPEED_UP_WAIT_CODES,
  speedUpCurrency,
  speedUpFiat,
  speedUpRateBounds,
  SPEED_UP_BODY_INCOMING,
  SPEED_UP_BODY_OUTGOING,
  SPEED_UP_PAGE_BODY,
} from '../components/home/wallet/passkey-speed-up';
import {
  CHILD_OWN_TEXTS,
  CHILD_TEXTS,
  CONFIRMED_WITHOUT_SPEED_UP,
  followWalletConfig,
  SPED_UP_TX,
  SPEED_UP,
  SPEED_UP_TEXTS,
  SPEEDING_UP_TITLE,
  speedUpEnabled,
  type SpeedUpState,
} from '../components/home/wallet/passkey-speed-up-state';
import { REPLACED_BY_FASTER, speedUpPair } from '../components/home/wallet/passkey-tx-breakdown';
import PasskeyTxDetail, {
  CANCELLATION_TEXTS,
  entryStatus,
  outgoingRow,
  TX_LOAD_ERROR,
  TX_NOT_FOUND,
} from '../components/home/wallet/passkey-tx-detail';
import {
  CUSTOM_APPLY_HINT,
  HIGH_FEE_CONFIRM,
  HIGH_FEE_RATE_TEXT,
  HIGH_FEE_SHARE_TEXT,
  HIGH_FEE_TITLE,
} from '../components/home/wallet/passkey-transfer';
import { PRICES_NOT_CURRENT } from '../components/home/wallet/passkey-fiat-value';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { TEST_VALUE_HINT } from '../components/home/wallet/passkey-wallet-card';
import { createWalletClient } from '../components/home/wallet/wallet-client';
import * as cancelTexts from '../components/home/wallet/passkey-cancel-payment';
import * as errorTexts from '../components/home/wallet/passkey-error-text';
import * as outgoingTexts from '../components/home/wallet/passkey-outgoing';
import * as saleTexts from '../components/home/wallet/passkey-sale';
import { PAYMENT_NOT_FINAL, PAYMENT_NOT_FINAL_STATUS } from '../components/home/wallet/passkey-submit';
import * as speedUpTexts from '../components/home/wallet/passkey-speed-up';
import * as stateTexts from '../components/home/wallet/passkey-speed-up-state';
import * as breakdownTexts from '../components/home/wallet/passkey-tx-breakdown';
import * as detailTexts from '../components/home/wallet/passkey-tx-detail';
import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import italian from '../translations/languages/it.json';
import { FeatureFlags } from '../config/feature-flags';
import {
  ALREADY_SENT,
  AnswerGuard,
  feesOf,
  MODEL,
  PLANNED_CODES,
  refusalOf,
  ROUTE_REFUSALS,
  wireAnswerOf,
  type Ancestor,
  type Estimates,
  type Live,
  type Model,
  type Parent,
  type Planner,
  type Target,
} from '../__fixtures__/wallet-api-planners';

const P = 'a'.repeat(64);
const S = 'b'.repeat(64);
const PARENT = 'c'.repeat(64);
const CHILD = 'd'.repeat(64);
const DEST = 'bcrt1qdestination';
// Every refusal wallet-api marks `retryable: true` in its error catalog, all 13 (src/common/wallet-error-catalog.ts of
// DFXswiss/wallet-api develop, since DFXswiss/wallet-api#204, and before it, the same list); the codes it does not list
// there carry no `retryable`.
const WALLET_API_RETRYABLE = new Set([
  'AccountRateLimited',
  'EmailLoginRateLimited',
  'SubmitRateLimited',
  'PaymentNotBroadcast',
  'TooManyUnconfirmedAncestors',
  'AncestryUnknown',
  'PaymentUnresolved',
  'PrepareRateLimited',
  'FeeEstimatesUnavailable',
  'AccountSyncPending',
  'ChainSyncStale',
  'FeeEstimatesStale',
  'SpendLockBusy',
]);
const OWN = 'bcrt1qown';

// Every network wallet-api offers (`networks` of GET /v1/wallet/config), as develop's mocks give them: the transaction
// page shows nothing of a Bitcoin chain wallet-api does not offer.
const NETWORKS_ALL = {
  Bitcoin: true,
  BitcoinMutinynet: true,
  BitcoinTestnet4: true,
  BitcoinRegtest: true,
  Spark: true,
  Lightning: true,
  Ethereum: true,
  Waystone: true,
};

// `GET /v1/wallet/config` of wallet-api with the given `features` (none: a wallet-api without them).
const speedUpConfig = (features?: Record<string, boolean>) => ({
  networks: NETWORKS_ALL,
  families: { bitcoin: true },
  ...(features ? { features } : {}),
});

const flags = FeatureFlags as {
  walletBitcoinCancel: boolean;
  walletFiatValues: boolean;
  walletDataCentral: boolean;
};
const initial = { ...flags };

function open(): void {
  setOpenPasskey({
    token: 'wallet-token',
    credentialId: 'cred',
    keys: { wipe: jest.fn() } as unknown as OpenPasskey['keys'],
    bitcoinNetwork: 'regtest',
  });
}

function payment(change: Partial<WalletBitcoinOutgoing> = {}): WalletBitcoinOutgoing {
  return {
    txid: P,
    prepareId: 'prep',
    status: 'broadcast',
    amount: 40_000,
    fee: 282,
    destination: DEST,
    createdAt: '2026-12-15T00:00:00.000Z',
    broadcastAt: '2026-12-15T00:00:01.000Z',
    confirmedAt: null,
    blockHeight: null,
    attempts: 1,
    reason: null,
    replacesTxid: null,
    cancellable: true,
    cancellation: null,
    speedUp: { possible: true },
    replacementKind: null,
    currentTxid: P,
    parentTxid: null,
    ...change,
  };
}

function faster(change: Partial<WalletBitcoinOutgoing> = {}): WalletBitcoinOutgoing {
  return payment({
    txid: S,
    prepareId: 'prep-s',
    fee: 1_410,
    createdAt: '2026-12-15T00:01:00.000Z',
    replacesTxid: P,
    replacementKind: 'speedUp',
    cancellable: false,
    speedUp: { possible: false, reason: 'SpeedUpNotPossible' },
    currentTxid: S,
    ...change,
  });
}

// What wallet-api answers for a child of this wallet in each outbox status (`outgoingView`: `cancelRefusal`,
// `speedUpRefusal`): a broadcast child can be cancelled and sped up like any payment.
function walletApiChild(
  status: WalletBitcoinOutgoing['status'],
): Pick<WalletBitcoinOutgoing, 'cancellable' | 'speedUp'> {
  if (status === 'broadcast') return { cancellable: true, speedUp: { possible: true } };
  if (status === 'queued') return { cancellable: false, speedUp: { possible: false, reason: 'PaymentNotBroadcast' } };
  if (status === 'confirmed')
    return { cancellable: false, speedUp: { possible: false, reason: 'PaymentAlreadyConfirmed' } };
  return { cancellable: false, speedUp: { possible: false, reason: 'SpeedUpNotPossible' } };
}

// The child's page offers what wallet-api offers for its status; a refused or unsent child cannot be sped up.
function expectChildOffers(status: WalletBitcoinOutgoing['status']): void {
  const offered = status === 'broadcast';
  expect(screen.queryAllByRole('button', { name: SPEED_UP })).toHaveLength(offered ? 1 : 0);
  expect(screen.queryAllByRole('button', { name: CANCEL_PAYMENT })).toHaveLength(offered ? 1 : 0);
  if (status === 'rejected' || status === 'failed') {
    expect(screen.getByTestId('passkey-speed-up-reason')).toHaveTextContent(PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE);
  } else {
    expect(screen.queryByTestId('passkey-speed-up-reason')).not.toBeInTheDocument();
  }
}

// wallet-api's values of a prepare in CHF (`fiat`), as the review shows them.
const fiatPair = (amount: string, fee: string) => ({ fiat: { chf: { amount, fee } } });

const outRow = (txid = P, confirmed = false, fee = 282) => ({
  txid,
  confirmed,
  height: confirmed ? 120 : null,
  time: confirmed ? 1_765_756_800 : null,
  netAmount: -(40_000 + fee),
  fee,
  direction: 'outgoing',
});

function account(history: unknown[], outgoing: WalletBitcoinOutgoing[]) {
  return { history, historyComplete: true, outgoing, addresses: [{ address: OWN }, { address: 'bcrt1qother' }] };
}

// The answers of the two prepare routes, as wallet-api computes them (src/__fixtures__/wallet-api-planners.ts, after its
// rate check): the planners of DFXswiss/wallet-api#204 (`api: 'develop'`), the contract of wallet-api develop since #204
// was merged on 2026-12-23, and the earlier planners of wallet-api before #204 (`api: 'before #204'`, transcribed from
// the wallet-api develop commit before that merge; historical, kept because the app still reads such an answer and most
// cases were written against it). Every mocked answer of a prepare, and every
// mocked refusal of a code the rate check or the planners answer, is built from the rate asked, the modelled state of
// the wallet (the live version and the further coins of a payment, the unconfirmed ancestors of an incoming payment)
// and the stored fee estimates (the bounds of the rate), and the prepare of the mocked wallet client checks it against
// the rate the review really asked (mockCheckedPrepare, below): an answer or refusal wallet-api cannot give, a rate the
// app never sends, or a state that cannot follow the one before, fails the test, unless the answer is marked
// `deliberately` (a test of the app's handling of what wallet-api cannot answer).
const guard = new AnswerGuard();
async function mockCheckedPrepare(target: unknown, options: { feeRateSatPerVb?: number }): Promise<unknown> {
  let answer: unknown;
  try {
    answer = await mockPrepareSpeedUp(target, options);
  } catch (error) {
    guard.checkRefusal(error, options, target as Target);
    throw error;
  }
  guard.check(answer, options, target as Target);
  return answer;
}

// P: 40,000 sat to DEST from one coin of 100,000 sat at 2 sat/vB (282 sat for 141 vB), no further coins.
const LIVE_P: Live = { inputs: [100_000], amount: 40_000, fee: 282, vsize: 141, coins: [] };
// P's live version after a faster version of it that pays `fee` (141 vB), sent from another device meanwhile.
const liveAt = (fee: number, more: Partial<Live> = {}): Live => ({ ...LIVE_P, fee, ...more });
// P paid from a coin of 41,000 sat (718 sat of change), with further coins of 1,500 and 1,200 sat: at 10 sat/vB the
// change does not pay the higher fee, so wallet-api adds the larger coin (209 vB, 2,090 sat, change 410). Once that
// coin is spent by another payment, it adds the other one, and the rest of 110 sat goes to the fee: 2,200 sat.
const LIVE_SMALL: Live = { inputs: [41_000], amount: 40_000, fee: 282, vsize: 141, coins: [1_500, 1_200] };
const LIVE_SMALL_SPENT: Live = { ...LIVE_SMALL, coins: [1_200] };
// P paid from a coin of 41,000 sat (718 sat of change) with one further coin of 1,500 sat: together they pay 10 sat/vB
// (2,090 sat), not 12 (2,508), 20 or 50.
const LIVE_ONE_COIN: Live = { ...LIVE_SMALL, coins: [1_500] };
// An unconfirmed transaction (`txid`, 64 hex digits) of `vsize` vB paying `fee`, with its unconfirmed `parents`.
const unconfirmed = (txid: string, vsize: number, fee: number | null, parents: string[] = []): Ancestor => ({
  txid,
  fee,
  vsize,
  parents,
});
// PARENT: 60,000 sat to the wallet, paying 141 sat for 141 vB, no further unconfirmed ancestors; `parentPaying` the same
// parent paying `fee`.
const parentPaying = (fee: number, more: Ancestor[] = []): Parent => ({
  txid: PARENT,
  ancestors: [
    ...more,
    unconfirmed(
      PARENT,
      141,
      fee,
      more.map((each) => each.txid),
    ),
  ],
  outputs: [60_000],
});
const PARENT_ALONE = parentPaying(141);
// P paid from a coin of 41,000 sat (718 sat of change) without further coins: the change pays a speed-up up to 5 sat/vB
// (705 sat, 295 left), not at 10 (InsufficientFunds).
const LIVE_CHANGE_ONLY: Live = { inputs: [41_000], amount: 40_000, fee: 282, vsize: 141, coins: [] };
// P sent everything (40,282 sat, no change, 110 vB at 2.6 sat/vB) and the wallet holds a coin of 600 sat: at 10 sat/vB
// the coin is worth less than its own fee (680 sat), so the speed-up sends everything; at 3 sat/vB (204 sat) it pays.
const LIVE_SENT_ALL: Live = { inputs: [40_282], amount: 40_000, fee: 282, vsize: 110, coins: [600] };
// LIVE_CHANGE_ONLY with a further coin whose previous transaction alone fills the PSBT bound: at 10 sat/vB the fee
// needs it and it does not fit (PsbtTooLarge); at 5 the change pays.
const LIVE_FAR_COIN: Live = { ...LIVE_CHANGE_ONLY, coins: [{ value: 5_000, previousBytes: 600_000 }] };
// LIVE_CHANGE_ONLY with a further coin of 5,000 sat, its inputs depending on two unconfirmed transactions of another
// sender (a chain, 100,859 vB in all, each paying 20 sat/vB, so a miner takes them alone at the rates asked here and
// they lack nothing): the smallest replacement (141 vB) reaches the ancestor limit of 101,000 vB exactly. At 10 sat/vB
// the change does not pay the fee (1,410 sat), the coin is added (209 vB) and the limit is exceeded
// (TooManyUnconfirmedAncestors, wallet-api's planCoins checks the limits for each further coin); at 5 the change pays
// (705 sat, 295 sat of change) and it fits.
const LIVE_ANCESTOR_LIMIT: Live = {
  ...LIVE_CHANGE_ONLY,
  coins: [5_000],
  ancestors: [
    unconfirmed('6'.repeat(64), 50_000, 1_000_000),
    unconfirmed('7'.repeat(64), 50_859, 1_017_180, ['6'.repeat(64)]),
  ],
};
// PARENT paying the wallet only 1,500 sat: at 10 sat/vB the child's fee (2,369 sat) uses it up (OutputBelowCost); at 5
// (1,114 sat) 386 sat stay.
const PARENT_SMALL: Parent = { ...PARENT_ALONE, outputs: [1_500] };
// PARENT spends an unconfirmed output whose transaction wallet-api's sync service did not store (AncestryUnknown).
const PARENT_UNKNOWN_PARENTS: Parent = {
  ...PARENT_ALONE,
  ancestors: [{ ...unconfirmed(PARENT, 141, 141), unknownParents: true }],
};
// An unconfirmed transaction of another sender, and a chain of `count` of them, each spending the one before it.
const ANCESTOR = '1'.repeat(64);
const ancestorChain = (count: number): Ancestor[] =>
  Array.from({ length: count }, (_, index) =>
    unconfirmed(
      (index + 1).toString(16).padStart(64, '0'),
      141,
      141,
      index === 0 ? [] : [index.toString(16).padStart(64, '0')],
    ),
  );

// A replace-by-fee speed-up checked on the device, as BitcoinSend.prepareSpeedUp of DFXswiss/packages#350 answers it:
// wallet-api's answer (`api`: the planners before DFXswiss/wallet-api#204, `before #204`, unless named) at `rate` (10 sat/vB, the suggested fast rate, unless named) for the
// live version `live` (P unless named); `destination` and `amount` are what the device proved from the replaced version
// it signed (`proven` changes them). `extra` adds fields that are no figure of the answer (`fiat`, `currentTxid`,
// `feeRateLimits`, ...), or, named in `hypothetical`, fields that wallet-api does not send.
type Asked = { rate?: number; api?: 'before #204' | 'develop'; fees?: Estimates; hypothetical?: string[] };
function prepared(
  {
    rate = 10,
    live = LIVE_P,
    api = 'before #204',
    fees,
    hypothetical,
    ...extra
  }: Asked & { live?: Live } & Record<string, unknown> = {},
  prepareId = 'su-1',
  proven: Record<string, unknown> = {},
) {
  const model: Planner = { api, rate, state: { kind: 'replacement', live }, fees, hypothetical };
  const wire = wireAnswerOf(model, { prepareId, target: P, txid: S, destination: DEST, own: OWN });
  return answerOf({ ...wire, ...extra }, model, proven);
}

// The refusal wallet-api answers at `rate` (10 unless named) for the live version `live` (P unless named) or, with
// `parent`, for a child of that parent, and the estimates `fees`: its status, code and fields as the planners give them.
function refusedAt({
  rate = 10,
  live = LIVE_P,
  parent,
  api = 'before #204',
  fees,
}: Asked & { live?: Live; parent?: Parent } = {}): ApiException {
  const state = parent ? { kind: 'child' as const, parent } : { kind: 'replacement' as const, live };
  const model: Model = { api, rate, state, fees };
  const { status, code, fields, retryable } = refusalOf(model);
  return Object.assign(refusal(status, code, { ...fields, retryable }), { [MODEL]: model });
}

// A refusal that is no refusal of wallet-api, on purpose, and why.
function deliberateRefusal(error: ApiException, why: string): ApiException {
  return Object.assign(error, { [MODEL]: { api: 'deliberate', why } });
}

// A refusal of the route's own guards and states (the payment, the parent, the sync, the budget), which the planners do
// not decide, and the state it names.
function stateRefusal(error: ApiException, why: string): ApiException {
  return Object.assign(error, { [MODEL]: { api: 'state', why } });
}

// The refusal of the route's guard or state `code` as wallet-api sends it: the status of its `walletError` and
// `retryable` of its catalog (ROUTE_REFUSALS of src/__fixtures__/wallet-api-planners.ts), with the state it names.
function routeRefusal(code: string, extra: Record<string, unknown> = {}): ApiException {
  const route = ROUTE_REFUSALS[code];
  return stateRefusal(refusal(route.status, code, { retryable: route.retryable, ...extra }), route.state);
}

// Every text of the speed-up the modules export: the strings of the review (passkey-speed-up.tsx) and of its states
// (passkey-speed-up-state.ts, with the values of its maps), the speed-up texts of the error texts and of a sale, and the
// replaced row of the breakdown. Lists of codes and numbers are no texts.
function exportedSpeedUpTexts(): { name: string; text: string }[] {
  const texts: { name: string; text: string }[] = [];
  const sources: [string, Record<string, unknown>, (name: string) => boolean][] = [
    ['passkey-speed-up', speedUpTexts, () => true],
    ['passkey-speed-up-state', stateTexts, () => true],
    ['passkey-error-text', errorTexts, (name) => /SPEED_UP/.test(name)],
    ['passkey-sale', saleTexts, (name) => /SPEED|SPED/.test(name)],
    ['passkey-tx-breakdown', breakdownTexts, (name) => /SPEED|SPED|FASTER/.test(name)],
  ];
  for (const [module, exports, picks] of sources) {
    for (const [name, value] of Object.entries(exports)) {
      if (!picks(name)) continue;
      if (typeof value === 'string') texts.push({ name: `${module}.${name}`, text: value });
      else if (value && typeof value === 'object' && !Array.isArray(value)) {
        for (const [key, each] of Object.entries(value)) {
          if (typeof each === 'string') texts.push({ name: `${module}.${name}.${key}`, text: each });
        }
      }
    }
  }
  return texts;
}

// The answer as BitcoinSend.prepareSpeedUp of the wallet package wraps wallet-api's: `feeRate` is the rate asked.
const askedRate = (prepare: Record<string, unknown>, model: Model) =>
  model.api === 'before #204' || model.api === 'develop' ? model.rate : prepare.feeRate;

function answerOf(prepare: Record<string, unknown>, model: Model, proven: Record<string, unknown> = {}) {
  return {
    direction: 'outgoing',
    blockchain: 'BitcoinRegtest',
    feeRate: askedRate(prepare, model),
    originalFee: 282n,
    originalVsize: 141,
    originalTxid: P,
    destination: DEST,
    amount: 40_000n,
    ...proven,
    summary: {
      inputs: [],
      fee: BigInt(prepare.fee as number),
      outputs: [
        { address: DEST, script: '00', amount: 40_000n, change: false },
        { address: OWN, script: '01', amount: BigInt(prepare.change as number), change: false },
      ],
    },
    prepare,
    [MODEL]: model,
  };
}

// A child of PARENT's output, as BitcoinSend.prepareSpeedUp answers it: wallet-api's answer at `rate` for `parent`.
function preparedChild(
  {
    rate = 10,
    parent = PARENT_ALONE,
    api = 'before #204',
    fees,
    hypothetical,
    ...extra
  }: Asked & { parent?: Parent } & Record<string, unknown> = {},
  prepareId = 'cp-1',
) {
  const model: Planner = { api, rate, state: { kind: 'child', parent }, fees, hypothetical };
  const wire = wireAnswerOf(model, { prepareId, target: parent.txid, txid: CHILD, destination: OWN });
  return childAnswerOf({ ...wire, ...extra }, model);
}

function childAnswerOf(prepare: Record<string, unknown>, model: Model) {
  return {
    direction: 'incoming',
    blockchain: 'BitcoinRegtest',
    feeRate: askedRate(prepare, model),
    summary: {
      inputs: [],
      fee: BigInt(prepare.fee as number),
      outputs: [{ address: OWN, script: '01', amount: BigInt(prepare.amount as number), change: false }],
    },
    prepare,
    [MODEL]: model,
  };
}

// An answer that is no answer of wallet-api, on purpose, and why.
function deliberately<T extends { [MODEL]?: Model }>(answer: T, why: string): T {
  return { ...answer, [MODEL]: { api: 'deliberate', why } };
}

const SIGNED = { txid: S, hex: '00' };

function submitError(code: 'submit-unknown' | 'submit-refused', shown = prepared(), refusal?: Record<string, unknown>) {
  return Object.assign(new Error(code), { code, prepared: shown, signed: SIGNED, refusal, cause: refusal });
}

function refusal(status: number, code: string, extra: Record<string, unknown> = {}) {
  return Object.assign(new ApiException(status, code, code, undefined, false, undefined, 'Refused.'), extra);
}

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) await act(async () => undefined);
}

async function renderPage(id = P) {
  const view = render(<PasskeyTxDetail id={id} onBack={jest.fn()} onUnknown={jest.fn()} />);
  await settle();
  return view;
}

// The review on its own, with the send of the mocked wallet client and a spy for each callback of the page. `update`
// renders it again with another connection, switch position or offer, as the page passes them on (passkey-tx-detail.tsx).
type ReviewProps = { online: boolean; switchOn: boolean; offered: boolean; listed: boolean };
async function renderReview(
  target: BitcoinSpeedUpTarget = { direction: 'outgoing', txid: P },
  initialProps: Partial<ReviewProps> = {},
) {
  const callbacks = {
    onClose: jest.fn(),
    onSent: jest.fn(),
    onRefused: jest.fn(),
    onEnded: jest.fn(),
    onWithdrawn: jest.fn(),
    // The page's rule offers this speed-up in the review's opening answer (passkey-tx-detail.tsx, onAccount).
    onAccount: jest.fn(() => true),
  };
  const send = (createWalletClient() as unknown as { bitcoinSend: () => unknown }).bitcoinSend();
  let props: ReviewProps = { online: true, switchOn: true, offered: true, listed: true, ...initialProps };
  const element = () => (
    <PasskeySpeedUp target={target} send={send as never} t={(text) => text} locale="en-US" {...props} {...callbacks} />
  );
  const view = render(element());
  await settle();
  const update = async (change: Partial<ReviewProps>) => {
    props = { ...props, ...change };
    view.rerender(element());
    await settle();
  };
  return { view, update, ...callbacks };
}

async function openReview(name = SPEED_UP): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name }));
  await settle();
}

function offline(value: boolean): void {
  jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(!value);
  act(() => {
    window.dispatchEvent(new Event(value ? 'offline' : 'online'));
  });
}

beforeEach(() => {
  Object.assign(flags, initial, { walletBitcoinCancel: true, walletFiatValues: false });
  for (const mock of [
    mockGetConfig,
    mockReceiveAccount,
    mockFees,
    mockPrepareSpeedUp,
    mockSpeedUp,
    mockSign,
    mockSubmit,
    mockRelease,
    mockWalletSettings,
    mockHold,
    mockHoldRelease,
    mockGate,
    mockOutcome,
    mockCancelPayment,
  ]) {
    mock.mockReset();
  }
  // The review of Cancel payment prepares and waits (its own tests are passkey-cancel-payment.test.tsx).
  mockCancelPayment.mockReturnValue(new Promise(() => undefined));
  // wallet-api's transactionPasskeyConfirmation off: the gate answers no confirmation (passkey-transaction-gate.ts).
  mockGate.mockResolvedValue(undefined);
  // wallet-api's config with its switch bitcoinSpeedUp on; the app has none of its own.
  mockGetConfig.mockResolvedValue(speedUpConfig({ bitcoinSpeedUp: true }));
  mockReceiveAccount.mockResolvedValue(account([outRow()], [payment()]));
  // `GET fees` of wallet-api for the estimates every modelled prepare reads unless it names its own.
  mockFees.mockResolvedValue(feesOf());
  mockPrepareSpeedUp.mockResolvedValue(prepared());
  mockSign.mockResolvedValue({ txid: S, prepareId: 'su-2', alreadySubmitted: false });
  mockRelease.mockResolvedValue(undefined);
  open();
});

afterEach(() => {
  // Every mocked answer of a prepare follows from the rate asked and the modelled state (mockCheckedPrepare).
  const faults = [...guard.faults];
  guard.reset();
  expect(faults).toEqual([]);
  Object.assign(flags, initial);
  jest.restoreAllMocks();
  setOpenPasskey(undefined);
  followWalletConfig(undefined);
});

describe("Speed up on the transaction page (wallet-api's bitcoinSpeedUp)", () => {
  it.each([
    ['off', { bitcoinSpeedUp: false }],
    ['absent', { liveUpdates: true }],
    ['without features', undefined],
  ] as const)(
    "shows nothing of the speed-up while wallet-api's switch is %s, also when wallet-api says it is possible",
    async (_name, features) => {
      mockGetConfig.mockResolvedValue(speedUpConfig(features));
      mockReceiveAccount.mockResolvedValue(
        account([outRow()], [payment({ speedUp: { possible: false, reason: 'PaymentSpentOnward' } })]),
      );
      await renderPage();
      expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-speed-up-reason')).not.toBeInTheDocument();
      mockReceiveAccount.mockResolvedValue(account([outRow()], [payment()]));
      await renderPage();
      expect(screen.queryAllByRole('button', { name: SPEED_UP })).toHaveLength(0);
      expect(mockPrepareSpeedUp).not.toHaveBeenCalled();
    },
  );

  it('shows nothing of the speed-up after a failed read of the config, also after an earlier read said on', async () => {
    followWalletConfig(speedUpConfig({ bitcoinSpeedUp: true }) as never);
    mockGetConfig.mockRejectedValue(new Error('offline'));
    await renderPage();
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    expect(speedUpEnabled()).toBe(false);
    expect(mockPrepareSpeedUp).not.toHaveBeenCalled();
  });

  it('prepares at the fast rate on the click, shows the checked figures and signs only the shown fee', async () => {
    await renderPage();
    expect(screen.getByRole('button', { name: CANCEL_PAYMENT })).toBeInTheDocument();
    expect(mockPrepareSpeedUp).not.toHaveBeenCalled();
    await openReview();
    expect(mockPrepareSpeedUp).toHaveBeenCalledWith(
      { direction: 'outgoing', txid: P },
      { feeRateSatPerVb: 10, addresses: [OWN, 'bcrt1qother'] },
    );
    const review = screen.getByTestId('passkey-speed-up');
    expect(within(review).getByRole('heading', { name: SPEED_UP_TITLE_OUTGOING })).toBeInTheDocument();
    const value = (label: string) => within(review).getByText(label).nextSibling?.textContent;
    expect(value(SPEED_UP_CURRENT_RATE)).toBe('2 sat/vB');
    expect(value(SPEED_UP_NEW_RATE)).toBe('10 sat/vB');
    expect(value(SPEED_UP_ADDITIONAL_FEE)).toBe('0.00001128 BTC');
    expect(value(SPEED_UP_TOTAL_FEE)).toBe('0.0000141 BTC');
    // Recipient and amount as the device proved them (`destination`, `amount` of the checked speed-up).
    expect(value(SPEED_UP_RECIPIENT)).toBe(DEST);
    expect(value(SPEED_UP_AMOUNT)).toBe('0.0004 BTC');
    expect(value(SPEED_UP_REMAINING)).toBe('0.0005859 BTC');
    expect(within(review).queryByText(SPEED_UP_INCOMING_HINT)).not.toBeInTheDocument();
    // Neither button is offered while the review is open.
    expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();

    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
    fireEvent.click(within(review).getByRole('button', { name: SPEED_UP_CONFIRM }));
    expect(screen.getByText(SPEED_UP_SENDING)).toBeInTheDocument();
    await settle();
    // The confirmation prepares again with the shown fee as the device's limit; wallet-api supersedes the shown preview
    // with that prepare. The preview is released when the review ends: here after the speed-up was sent.
    expect(mockSpeedUp).toHaveBeenCalledWith(
      { direction: 'outgoing', txid: P },
      { feeRateSatPerVb: 10, addresses: [OWN, 'bcrt1qother'], maxFee: 1_410 },
    );
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    const previewRelease = mockRelease.mock.calls.findIndex(([id]) => id === 'su-1');
    expect(previewRelease).toBeGreaterThanOrEqual(0);
    expect(mockRelease.mock.invocationCallOrder[previewRelease]).toBeGreaterThan(mockSign.mock.invocationCallOrder[0]);
    expect(mockSign).toHaveBeenCalledWith(
      expect.objectContaining({ prepare: expect.objectContaining({ prepareId: 'su-2' }) }),
    );
    expect(mockHold).toHaveBeenCalledTimes(1);
    expect(mockHoldRelease).toHaveBeenCalledTimes(1);
    expect(screen.getByText(SPEED_UP_SENT)).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
  });

  // The app holds no authority (CONTRIBUTING.md): the field's bounds are wallet-api's word alone, `feeRateLimits` of a
  // prepare or `custom` of GET fees. Without either the app invents none: no rate field, no sentence that names a
  // minimum or a maximum, only the prepare at wallet-api's fast rate, still confirmed by the click on Speed up. Both of
  // wallet-api's answers always carry them, so each answer here is the review's defensive handling.
  describe('without bounds of wallet-api', () => {
    const NO_BOUNDS = 'an answer without feeRateLimits';
    const noBoundsFees = () => mockFees.mockResolvedValue({ rates: feesOf().rates });

    it.each([
      ['a payment', { direction: 'outgoing', txid: P } as const],
      ['an incoming payment', { direction: 'incoming', txid: PARENT } as const],
    ])('shows no rate field and no bound for %s, and confirms the fast rate', async (_case, target) => {
      noBoundsFees();
      const answer = (prepareId: string) =>
        deliberately(
          target.direction === 'outgoing'
            ? prepared({ feeRateLimits: undefined }, prepareId)
            : preparedChild({ feeRateLimits: undefined }, prepareId),
          NO_BOUNDS,
        );
      mockPrepareSpeedUp.mockResolvedValueOnce(answer('su-1'));
      await renderReview(target);
      expect(mockPrepareSpeedUp).toHaveBeenCalledWith(target, expect.objectContaining({ feeRateSatPerVb: 10 }));
      const review = screen.getByTestId('passkey-speed-up');
      expect(within(review).getByText(SPEED_UP_TOTAL_FEE)).toBeInTheDocument();
      expect(within(review).queryByLabelText('Fee rate (sat/vB)')).not.toBeInTheDocument();
      expect(within(review).queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
      expect(within(review).queryByText(/ to .* sat\/vB/)).not.toBeInTheDocument();
      expect(within(review).queryByText(/1000|1,000/)).not.toBeInTheDocument();
      const confirmButton = within(review).getByRole('button', { name: SPEED_UP_CONFIRM });
      expect(confirmButton).toBeEnabled();
      expect(mockSpeedUp).not.toHaveBeenCalled();
      mockPrepareSpeedUp.mockResolvedValueOnce(answer('su-2'));
      fireEvent.click(confirmButton);
      await settle();
      expect(mockSpeedUp).toHaveBeenCalledWith(target, expect.objectContaining({ feeRateSatPerVb: 10 }));
      expect(mockSign).toHaveBeenCalledWith(
        expect.objectContaining({ prepare: expect.objectContaining({ prepareId: 'su-2' }) }),
      );
    });

    // On the page, whose translation fills in the bounds (renderReview's `t` returns the text as it is, without values).
    it('keeps the field with wallet-api’s bounds when the answer names them', async () => {
      await renderPage();
      await openReview();
      const review = screen.getByTestId('passkey-speed-up');
      expect(within(review).getByLabelText('Fee rate (sat/vB)')).toHaveValue('10');
      expect(within(review).getByText('0.1 to 50 sat/vB')).toBeInTheDocument();
    });

    // A refusal of the rate asked would ask for another rate, which no field offers: its own sentence asks for none.
    it.each([
      [
        'FeeRateTooLow with its lowest rate',
        { direction: 'outgoing', txid: P } as const,
        () => refusedAt({ live: liveAt(1_720) }),
      ],
      [
        'FeeRateOutOfRange without a usable pair',
        { direction: 'outgoing', txid: P } as const,
        () => deliberateRefusal(refusal(422, 'FeeRateOutOfRange'), 'a FeeRateOutOfRange without bounds'),
      ],
      [
        'ParentFeeSufficient',
        { direction: 'incoming', txid: PARENT } as const,
        () => refusedAt({ parent: parentPaying(16_920) }),
      ],
    ])(
      'ends the review on %s with a sentence that asks for no other rate, without a field or another prepare',
      async (_case, target, error) => {
        noBoundsFees();
        const refused = error();
        mockPrepareSpeedUp.mockRejectedValueOnce(refused);
        const { onEnded } = await renderReview(target);
        expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
        expect(onEnded).toHaveBeenCalledWith(speedUpTexts.SPEED_UP_RATE_NOT_OFFERED, { rate: '10' });
        expect(onEnded).not.toHaveBeenCalledWith(speedUpErrorMessage(refused));
        expect(screen.queryByLabelText('Fee rate (sat/vB)')).not.toBeInTheDocument();
      },
    );

    it('ends the review with wallet-api’s own sentence on another refusal, without a field or another prepare', async () => {
      noBoundsFees();
      const refused = refusedAt({ live: LIVE_CHANGE_ONLY });
      mockPrepareSpeedUp.mockRejectedValueOnce(refused);
      const { onEnded } = await renderReview();
      expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
      expect(onEnded).toHaveBeenCalledWith(speedUpErrorMessage(refused));
      expect(screen.queryByLabelText('Fee rate (sat/vB)')).not.toBeInTheDocument();
    });
  });

  // Speed up and Cancel payment show only from an answer read after the review closed (Keep), sent or ended. A live
  // event while that reload is still on its way starts a read of its own; when it fails, the page keeps the answer of
  // before the review, and no button comes from it until a read succeeds.
  it.each([
    ['Keep as it is', SPEED_UP_KEEP, false],
    ['a sent speed-up', SPEED_UP_CONFIRM, false],
    ['an ended review', SPEED_UP_CONFIRM, true],
  ] as const)(
    'offers nothing from the answer of before the review after %s, while a live read failed',
    async (_case, button, ends) => {
      await renderPage();
      await openReview();
      if (ends) mockPrepareSpeedUp.mockRejectedValueOnce(routeRefusal('TooManyAddresses'));
      // The reload after the review stays on its way.
      mockReceiveAccount.mockReturnValueOnce(new Promise(() => undefined));
      fireEvent.click(screen.getByRole('button', { name: button }));
      await settle();
      expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
      if (ends) expect(screen.getByTestId('passkey-speed-up-end')).toBeInTheDocument();
      mockReceiveAccount.mockRejectedValueOnce(new Error('offline'));
      await act(async () => publishLiveVersion());
      await settle();
      expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();
      // A read that succeeds shows what wallet-api offers now.
      await act(async () => publishLiveVersion());
      await settle();
      expect(screen.getByRole('button', { name: SPEED_UP })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: CANCEL_PAYMENT })).toBeInTheDocument();
    },
  );

  // The buttons after a closed review while its reload is on its way, through every change of the switch: with the
  // switch on only a read that succeeded counts; with it off (or after a failed config read) a failed read counts too,
  // as on develop. Each step is a live read (or none) and the buttons it leaves: [Speed up, Cancel payment].
  describe('the buttons after a closed review, while the switch changes and live reads fail', () => {
    type Read = 'on, account fails' | 'off, account fails' | 'config fails' | 'not read' | 'on, succeeds';
    type Close = 'Cancel payment closed' | 'Keep as it is' | 'a sent speed-up' | 'an ended review';
    const on = speedUpConfig({ bitcoinSpeedUp: true });
    const off = speedUpConfig({ bitcoinSpeedUp: false });

    async function close(how: Close): Promise<void> {
      if (how === 'Cancel payment closed') {
        mockCancelPayment.mockRejectedValueOnce(new Error('closed'));
        fireEvent.click(screen.getByRole('button', { name: CANCEL_PAYMENT }));
        await settle();
        mockReceiveAccount.mockReturnValueOnce(new Promise(() => undefined));
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        await settle();
        return;
      }
      await openReview();
      if (how === 'an ended review') mockPrepareSpeedUp.mockRejectedValueOnce(routeRefusal('TooManyAddresses'));
      mockReceiveAccount.mockReturnValueOnce(new Promise(() => undefined));
      fireEvent.click(screen.getByRole('button', { name: how === 'Keep as it is' ? SPEED_UP_KEEP : SPEED_UP_CONFIRM }));
      await settle();
    }

    async function read(how: Read): Promise<void> {
      if (how === 'not read') {
        act(() => followWalletConfig(undefined));
        return;
      }
      if (how === 'config fails') mockGetConfig.mockRejectedValueOnce(new Error('offline'));
      else mockGetConfig.mockResolvedValueOnce(how === 'off, account fails' ? off : on);
      if (how.endsWith('account fails')) mockReceiveAccount.mockRejectedValueOnce(new Error('offline'));
      await act(async () => publishLiveVersion());
      await settle();
    }

    const transitions: [string, boolean, [Read, Offers][]][] = [
      [
        'on -> on',
        true,
        [
          ['on, account fails', [0, 0]],
          ['on, succeeds', [1, 1]],
        ],
      ],
      [
        'on -> off -> on',
        true,
        [
          ['off, account fails', [0, 1]],
          ['on, account fails', [0, 0]],
          ['on, succeeds', [1, 1]],
        ],
      ],
      [
        'on -> failed -> on',
        true,
        [
          ['config fails', [0, 1]],
          ['on, account fails', [0, 0]],
          ['on, succeeds', [1, 1]],
        ],
      ],
      [
        'on -> not read -> on',
        true,
        [
          ['not read', [0, 0]],
          ['on, account fails', [0, 0]],
          ['on, succeeds', [1, 1]],
        ],
      ],
      [
        'off -> on',
        false,
        [
          ['on, account fails', [0, 0]],
          ['on, succeeds', [1, 1]],
        ],
      ],
      ['off -> off', false, [['off, account fails', [0, 1]]]],
    ];
    const closes: Close[] = ['Cancel payment closed', 'Keep as it is', 'a sent speed-up', 'an ended review'];
    const cells = transitions.flatMap(([name, startOn, steps]) =>
      closes
        .filter((how) => startOn || how === 'Cancel payment closed')
        .map((how) => [name, how, startOn, steps] as [string, Close, boolean, [Read, Offers][]]),
    );

    // The focus after a closed review moves once the read after the close ended. With the switch on a failed read shows no
    // button, so the focus goes to the heading, never to a button that is not shown; a later read that brings the
    // buttons back leaves the focus where the customer moved it meanwhile.
    it.each(['Keep as it is', 'Cancel payment closed'] as const)(
      'puts the focus on the heading after %s and a failed read with the switch on, and keeps it there',
      async (how) => {
        mockGetConfig.mockResolvedValue(on);
        await renderPage();
        await close(how);
        await read('on, account fails');
        expectOffers([0, 0], null);
        expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
        const back = screen.getByRole('button', { name: 'Back' });
        back.focus();
        await read('on, succeeds');
        expectOffers([1, 1], null);
        expect(back).toHaveFocus();
      },
    );

    // A failed reload after the close shows the error page with the focus on its heading, and ends the move of the focus:
    // Try again starts a new read without a closed review, so its answer leaves the focus on the heading, with the switch
    // read on or off, as on develop.
    it.each([
      ['Keep as it is', 'on'],
      ['Keep as it is', 'off'],
      ['Cancel payment closed', 'on'],
      ['Cancel payment closed', 'off'],
    ] as const)(
      'keeps the focus on the heading after %s, a failed reload with the switch %s and Try again',
      async (how, switchRead) => {
        mockGetConfig.mockResolvedValue(on);
        await renderPage();
        if (how === 'Cancel payment closed') {
          mockCancelPayment.mockRejectedValueOnce(new Error('closed'));
          fireEvent.click(screen.getByRole('button', { name: CANCEL_PAYMENT }));
          await settle();
        } else {
          await openReview();
        }
        mockGetConfig.mockResolvedValue(switchRead === 'on' ? on : off);
        mockReceiveAccount.mockRejectedValueOnce(new Error('offline'));
        fireEvent.click(screen.getByRole('button', { name: how === 'Keep as it is' ? SPEED_UP_KEEP : 'Close' }));
        await settle();
        expect(screen.getByRole('alert')).toHaveTextContent(TX_LOAD_ERROR);
        expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
        await settle();
        expectOffers([switchRead === 'on' ? 1 : 0, 1], null);
        expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
      },
    );

    // Without a closed review the focus stays on the heading the loaded page puts it on, also when a later read ends.
    it('moves the focus to no button when no review closed', async () => {
      mockGetConfig.mockResolvedValue(on);
      await renderPage();
      expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
      await read('on, succeeds');
      expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    });

    // With the switch off a failed read counts as read, as on develop: the focus goes to Cancel payment at once.
    it('puts the focus on Cancel payment after a closed review and a failed read with the switch off', async () => {
      mockGetConfig.mockResolvedValue(off);
      await renderPage();
      await close('Cancel payment closed');
      await read('off, account fails');
      expect(screen.getByRole('button', { name: CANCEL_PAYMENT })).toHaveFocus();
    });

    // Buttons that come back without a closed review (the switch read off after failed reads) leave the focus alone.
    it('moves no focus when the buttons come back without a closed review', async () => {
      mockGetConfig.mockResolvedValue(on);
      await renderPage();
      const back = screen.getByRole('button', { name: 'Back' });
      back.focus();
      await read('on, account fails');
      expectOffers([0, 0], null);
      await read('config fails');
      expectOffers([0, 1], null);
      expect(back).toHaveFocus();
    });

    it.each(cells)('%s, after %s', async (_name, how, startOn, steps) => {
      mockGetConfig.mockResolvedValue(startOn ? on : off);
      await renderPage();
      expectOffers([startOn ? 1 : 0, 1], null);
      await close(how);
      expectOffers([0, 0], null);
      for (const [step, offers] of steps) {
        await read(step);
        expectOffers(offers, null);
      }
    });
  });

  it('never stores anything of the speed-up and opens no review without the click', async () => {
    // localStorage and sessionStorage share Storage.prototype; the spies watch from the page's opening to the sent
    // speed-up, through the review, its confirmation and the send.
    const stored = jest.spyOn(Storage.prototype, 'setItem');
    const cookie = document.cookie;
    window.history.replaceState({ speedUp: true, review: P }, '', `/wallet/tx/${P}?speedUp=1&feeRate=99`);
    const pushed = jest.spyOn(window.history, 'pushState');
    const replaced = jest.spyOn(window.history, 'replaceState');
    await renderPage();
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    expect(mockPrepareSpeedUp).not.toHaveBeenCalled();
    await openReview();
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(screen.getByText(SPEED_UP_SENT)).toBeInTheDocument();
    expect(stored).not.toHaveBeenCalled();
    expect(pushed).not.toHaveBeenCalled();
    expect(replaced).not.toHaveBeenCalled();
    expect(document.cookie).toBe(cookie);
    window.history.replaceState(null, '', '/');
  });

  it('shows the new figures again when the second prepare has the same fee but another rate paid now', async () => {
    await renderPage();
    await openReview();
    mockPrepareSpeedUp
      .mockResolvedValueOnce(prepared({ rate: 10, live: liveAt(1_110) }, 'su-2'))
      .mockResolvedValueOnce(prepared({ rate: 10, live: liveAt(1_110) }, 'su-3'));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(mockSign).not.toHaveBeenCalled();
    expect(screen.getByText(SPEED_UP_CHANGED)).toBeInTheDocument();
    expect(screen.getByText(SPEED_UP_ADDITIONAL_FEE).nextSibling?.textContent).toBe('0.000003 BTC');
  });

  it('shows the new figures again instead of signing when the second prepare differs', async () => {
    await renderPage();
    await openReview();
    mockPrepareSpeedUp
      .mockResolvedValueOnce(prepared({ rate: 10, live: liveAt(846) }, 'su-2'))
      .mockResolvedValueOnce(prepared({ rate: 10, live: liveAt(846) }, 'su-3'));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(mockSign).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledWith('su-2');
    expect(screen.getByText(SPEED_UP_CHANGED)).toBeInTheDocument();
    expect(screen.getByText(SPEED_UP_ADDITIONAL_FEE).nextSibling?.textContent).toBe('0.00000564 BTC');
    expect(mockHoldRelease).toHaveBeenCalledTimes(1);
  });

  it('shows the new figures when the device refuses the confirmation for a higher fee, and signs only after them', async () => {
    mockPrepareSpeedUp.mockResolvedValue(prepared({ live: LIVE_SMALL }));
    await renderPage();
    await openReview();
    const higher = { live: LIVE_SMALL_SPENT };
    // The confirmation's prepare is above the shown fee, as the coin the shown one added was spent meanwhile (the
    // device refuses it by `maxFee`); the next one is shown.
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared(higher, 'su-2')).mockResolvedValueOnce(prepared(higher, 'su-3'));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(mockSign).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledWith('su-2');
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 10 }),
    );
    expect(screen.getByText(SPEED_UP_CHANGED)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText(SPEED_UP_ADDITIONAL_FEE).nextSibling?.textContent).toBe('0.00001918 BTC');
    expect(screen.getByText(SPEED_UP_TOTAL_FEE).nextSibling?.textContent).toBe('0.000022 BTC');

    // Confirmed again, the newly shown fee is the device's limit and the speed-up is signed.
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared(higher, 'su-4'));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(mockSpeedUp).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ maxFee: 2_200 }));
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(SPEED_UP_CHANGED)).not.toBeInTheDocument();
  });

  // The confirmation prepares again: a refusal there that depends on the rate (the coins changed meanwhile) keeps the
  // review open with the rate field, for the rate asked; nothing is signed.
  it('keeps the rate field when the confirmation’s prepare is refused for the rate', async () => {
    mockPrepareSpeedUp.mockResolvedValue(prepared({ live: LIVE_SMALL }));
    await renderPage();
    await openReview();
    // Both further coins were spent by other payments meanwhile: the change alone cannot pay 10 sat/vB.
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ live: { ...LIVE_SMALL, coins: [] } }));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(mockSign).not.toHaveBeenCalled();
    expect(screen.getByText(SPEED_UP_RATE_FUNDS.replace('{{rate}}', '10'))).toBeInTheDocument();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('10');
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
  });

  it('names a real mismatch when the device refuses the prepare after a refused confirmation as well', async () => {
    mockPrepareSpeedUp.mockResolvedValue(prepared({ live: LIVE_SMALL }));
    await renderPage();
    await openReview();
    mockPrepareSpeedUp
      .mockResolvedValueOnce(prepared({ live: LIVE_SMALL_SPENT }, 'su-2'))
      .mockRejectedValueOnce(Object.assign(new Error('mismatch'), { code: 'speed-up-mismatch' }));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(mockSign).not.toHaveBeenCalled();
    // The review ends: the page shows the refusal in its place, and no Close at the bottom (the way back is at the top
    // left, CONTRIBUTING.md "Navigation: the way back").
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(PASSKEY_ERROR_SPEED_UP_MISMATCH);
    expect(screen.queryByText(SPEED_UP_CHANGED)).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    // Speed up again starts afresh, without the sentence of the review that ended.
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP }));
    await settle();
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
  });

  // @dfx.swiss/wallet 2.0.0-beta.10 (DFXswiss/packages#405) re-checks the prepare after the review and in the tick of the
  // signature, and runs the app's check that the session is still open after the passkey ceremony (beforeSign of the
  // page's send, wallet-client.ts openSessionCheck): each refusal signs nothing and releases the speed-up. The mock raises
  // them where the package does, after the confirmation and before the signature. The payment's texts of these codes
  // (start the payment again) are not shown: they are not true for a speed-up.
  describe('the device refusals before the signature (wallet 2.0.0-beta.10)', () => {
    const refusal = (code: string) => Object.assign(new Error(`internal detail of ${code}`), { code });
    const refusedBegin = (): Promise<never> =>
      Promise.reject(Object.assign(refusal('PrepareExpired'), { statusCode: 410 }));
    const PAYMENT_ENDED = 'This payment can no longer be sent. Nothing was sent. Please start it again.';
    const PAYMENT_SIGN_CHECK = 'This payment can no longer be signed. Nothing was sent. Please start it again.';

    it.each(['prepare-expired', 'PrepareExpired', 'PrepareNotFound'])(
      'prepares a speed-up that can no longer be sent (%s) again once; the second end shows its own sentence',
      async (code) => {
        await renderPage();
        await openReview();
        mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2')).mockResolvedValueOnce(prepared({}, 'su-3'));
        mockGate.mockRejectedValueOnce(refusal(code));
        fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
        await settle();
        expect(mockSign).not.toHaveBeenCalled();
        expect(mockRelease).toHaveBeenCalledWith('su-2');
        expect(screen.getByText(SPEED_UP_PREPARED_AGAIN)).toBeInTheDocument();
        expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
        expect(mockHoldRelease).toHaveBeenCalledTimes(1);

        mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-4'));
        mockGate.mockRejectedValueOnce(refusal(code));
        const prepares = mockPrepareSpeedUp.mock.calls.length;
        fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
        await settle();
        // Only the confirmation's own prepare followed: no third speed-up is prepared.
        expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(prepares + 1);
        expect(mockSign).not.toHaveBeenCalled();
        expect(mockSubmit).not.toHaveBeenCalled();
        expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
        expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(SPEED_UP_EXPIRED);
        expect(screen.getByTestId('passkey-speed-up-end-new')).toHaveTextContent(SPEED_UP_EXPIRED_NEW);
        expect(screen.queryByText(PAYMENT_ENDED)).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: SPEED_UP_RETRY })).not.toBeInTheDocument();
        expect(mockHoldRelease).toHaveBeenCalledTimes(2);
      },
    );

    it('names the new fee of a speed-up that was prepared again and signs it only after it is confirmed', async () => {
      const higher = { live: LIVE_SMALL_SPENT };
      mockPrepareSpeedUp.mockResolvedValue(prepared({ live: LIVE_SMALL }));
      await renderPage();
      await openReview();
      mockPrepareSpeedUp
        .mockResolvedValueOnce(prepared({ live: LIVE_SMALL }, 'su-2'))
        .mockResolvedValueOnce(prepared(higher, 'su-3'));
      mockSign.mockRejectedValueOnce(
        submitError('submit-refused', prepared({ live: LIVE_SMALL }, 'su-2'), {
          code: 'PrepareExpired',
          userMessage: 'x',
          retryable: false,
          statusCode: 410,
          reason: 'inputsSpent',
        }),
      );
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
      await settle();
      expect(screen.getByText(new RegExp(`^${SPEED_UP_PREPARED_AGAIN}`))).toHaveTextContent(
        /confirm again\. Another payment already used the Bitcoin chosen for it\. The network fee changed from 0\.\d+ BTC to 0\.000022 BTC\.$/,
      );
      expect(mockSign).toHaveBeenCalledTimes(1);

      mockPrepareSpeedUp.mockResolvedValueOnce(prepared(higher, 'su-4'));
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
      await settle();
      expect(mockSpeedUp).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ maxFee: 2_200 }));
      expect(mockSign).toHaveBeenCalledTimes(2);
      expect(screen.getByText(SPEED_UP_SENT)).toBeInTheDocument();
    });

    it('signs a speed-up confirmed hours later, whatever time the device shows', async () => {
      const now = Date.now();
      const clock = jest.spyOn(Date, 'now');
      try {
        for (const hours of [5, -5]) {
          clock.mockReturnValue(now);
          const view = await renderPage();
          await openReview();
          clock.mockReturnValue(now + hours * 60 * 60 * 1000);
          mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
          mockSign.mockClear();
          fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
          await settle();
          expect(mockSign).toHaveBeenCalledTimes(1);
          expect(screen.getByText(SPEED_UP_SENT)).toBeInTheDocument();
          view.unmount();
        }
      } finally {
        clock.mockRestore();
      }
    });

    // wallet-api ended the prepared speed-up meanwhile and says so at the begin of the confirmation: the passkey gate
    // and the password gate (which hands on wallet-api's own answer) have it prepared again alike.
    it.each<[string, () => Promise<unknown>]>([
      [
        'passkey',
        () =>
          confirmTransactionWithPasskey(
            { featureOn: async () => true, forgetFeature: jest.fn(), confirmTransaction: () => refusedBegin() },
            { blockchain: 'Bitcoin', prepareId: 'su-2', txid: 'c'.repeat(64) },
          ),
      ],
      ['password', () => refusedBegin()],
    ])('prepares the speed-up again when wallet-api refuses the begin of the %s gate', async (_name, gate) => {
      await renderPage();
      await openReview();
      mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2')).mockResolvedValueOnce(prepared({}, 'su-3'));
      mockGate.mockImplementationOnce(gate);
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
      await settle();
      expect(mockSign).not.toHaveBeenCalled();
      expect(mockRelease).toHaveBeenCalledWith('su-2');
      expect(screen.getByText(SPEED_UP_PREPARED_AGAIN)).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: SPEED_UP_RETRY })).not.toBeInTheDocument();
    });

    // The same code below a submit whose outcome is open: the speed-up may have been sent, and Try again stays.
    it('does not take an open submit for one that ended', async () => {
      await renderPage();
      await openReview();
      mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
      mockSign.mockRejectedValueOnce(
        Object.assign(submitError('submit-unknown', prepared({}, 'su-2')), { cause: refusal('PrepareExpired') }),
      );
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
      await settle();
      expect(screen.queryByText(SPEED_UP_PREPARED_AGAIN)).not.toBeInTheDocument();
      expect(screen.queryByText(SPEED_UP_EXPIRED)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: SPEED_UP_RETRY })).toBeInTheDocument();
    });

    it('ends with its own sentence for sign-check-refused, signs nothing and offers no Try again', async () => {
      await renderPage();
      await openReview();
      mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
      mockGate.mockRejectedValueOnce(refusal('sign-check-refused'));
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
      await settle();
      expect(mockSign).not.toHaveBeenCalled();
      expect(mockSubmit).not.toHaveBeenCalled();
      expect(mockRelease).toHaveBeenCalledWith('su-2');
      expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
      expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(SPEED_UP_SIGN_CHECK_REFUSED);
      expect(screen.queryByTestId('passkey-speed-up-end-new')).not.toBeInTheDocument();
      expect(screen.queryByText(PAYMENT_SIGN_CHECK)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: SPEED_UP_RETRY })).not.toBeInTheDocument();
      expect(mockHoldRelease).toHaveBeenCalledTimes(1);
    });

    it('shows the speed-up prepared again for prepare-changed and signs only after it is confirmed again', async () => {
      await renderPage();
      await openReview();
      mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2')).mockResolvedValueOnce(prepared({}, 'su-3'));
      mockGate.mockRejectedValueOnce(refusal('prepare-changed'));
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
      await settle();
      expect(mockSign).not.toHaveBeenCalled();
      expect(mockSubmit).not.toHaveBeenCalled();
      expect(mockRelease).toHaveBeenCalledWith('su-2');
      expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ feeRateSatPerVb: 10 }),
      );
      expect(screen.getByText(SPEED_UP_CHANGED)).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: SPEED_UP_RETRY })).not.toBeInTheDocument();

      // Confirmed again, the newly shown speed-up is signed.
      mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-4'));
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
      await settle();
      expect(mockSign).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(SPEED_UP_CHANGED)).not.toBeInTheDocument();
    });
  });

  it('puts the next rate wallet-api names into the field when the fast rate is too low, and prepares it only on Apply', async () => {
    // P's live version pays 12.2 sat/vB (1,720 sat, sped up from another device): the lowest rate is 12.3.
    mockPrepareSpeedUp
      .mockRejectedValueOnce(refusedAt({ live: liveAt(1_720) }))
      .mockResolvedValueOnce(prepared({ rate: 12.3, live: liveAt(1_720) }));
    await renderPage();
    await openReview();
    // One request for the click on Speed up: the review asks nothing at `min` by itself (CONTRIBUTING.md, "Where the
    // logic lives"). It shows wallet-api's rate in the field with the sentence that names both rates, and no figures.
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText('At 10 sat/vB this speed-up is not possible. The next fee rate to try is 12.3 sat/vB.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('12.3');
    // The field's bounds are wallet-api's limits; the floor of a replacement is wallet-api's word alone.
    expect(screen.getByText('0.1 to 50 sat/vB')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SPEED_UP_CONFIRM })).not.toBeInTheDocument();
    // The customer applies it: one more request, at that rate, and its figures.
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(2);
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 12.3 }),
    );
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('12.3');
    expect(screen.queryByText(/this speed-up is not possible/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeInTheDocument();
  });

  it('puts the next rate wallet-api names for a rate the customer applied into the field, and asks only on Apply', async () => {
    await renderPage();
    await openReview();
    const field = screen.getByLabelText('Fee rate (sat/vB)');
    // Outside wallet-api's limits: refused on the device, nothing prepared.
    fireEvent.change(field, { target: { value: '60' } });
    expect(screen.getByText(CUSTOM_APPLY_HINT)).toBeInTheDocument();
    // The hint is a line of its own across the field and Apply, as in the send review.
    expect(screen.getByText(CUSTOM_APPLY_HINT).tagName).toBe('P');
    expect(screen.getByText(CUSTOM_APPLY_HINT)).toHaveClass('col-span-2', 'text-sm');
    expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a fee rate from 0.1 to 50 sat/vB.');
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    fireEvent.change(field, { target: { value: '00,5x' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // Below what a replacement must pay (P pays 2 sat/vB): wallet-api names the lowest rate; the review puts it into the
    // field with the sentence that names both rates, and prepares it when the customer applies it.
    mockPrepareSpeedUp
      .mockRejectedValueOnce(refusedAt({ rate: 2 }))
      .mockResolvedValueOnce(prepared({ rate: 2.1 }, 'su-3'));
    fireEvent.change(field, { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(mockRelease).toHaveBeenCalledWith('su-1');
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(2);
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 2 }),
    );
    expect(
      screen.getByText('At 2 sat/vB this speed-up is not possible. The next fee rate to try is 2.1 sat/vB.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('2.1');
    expect(screen.queryByRole('button', { name: SPEED_UP_CONFIRM })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(3);
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 2.1 }),
    );
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('2.1');
    expect(screen.queryByText(/this speed-up is not possible/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeInTheDocument();

    // Each refusal of an applied rate is shown as the refusal it is, and nothing is asked without Apply: another device
    // sped P up to 29.9 sat/vB (4,215 sat) before the prepare at 20, and to 39.9 (5,625 sat) before the one at 30.
    mockPrepareSpeedUp
      .mockRejectedValueOnce(refusedAt({ rate: 20, live: liveAt(4_215) }))
      .mockRejectedValueOnce(refusedAt({ rate: 30, live: liveAt(5_625) }));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(4);
    expect(
      screen.getByText('At 20 sat/vB this speed-up is not possible. The next fee rate to try is 30 sat/vB.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('30');
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(5);
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 30 }),
    );
    // The refusal at the rate applied keeps the rate field with the next rate it names, and prepares nothing more.
    expect(
      screen.getByText('At 30 sat/vB this speed-up is not possible. The next fee rate to try is 40 sat/vB.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('40');
    expect(screen.queryByRole('button', { name: SPEED_UP_CONFIRM })).not.toBeInTheDocument();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(5);
  });

  // wallet-api reports the rate of the prepared fee (`feeRateOf(fee, vsize)`): the fee is rounded up to whole satoshis and
  // the rate to 0.1 again, so it may be a step above the requested rate. The field, the note, the applied check and the
  // confirmation keep the requested rate; the row «New fee rate» shows the reported one.
  it('keeps the requested floor in the field, the note and the confirmation when wallet-api reports a higher rate', async () => {
    // P paid 1 sat/vB (141 sat): the lowest rate of a replacement is 1.1.
    const live = liveAt(141);
    mockReceiveAccount.mockResolvedValue(account([outRow(P, false, 141)], [payment({ fee: 141 })]));
    mockPrepareSpeedUp.mockResolvedValue(prepared({ live }));
    await renderPage();
    await openReview();
    mockPrepareSpeedUp
      .mockRejectedValueOnce(refusedAt({ rate: 1, live }))
      .mockResolvedValueOnce(prepared({ rate: 1.1, live }, 'su-4'));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    const review = screen.getByTestId('passkey-speed-up');
    expect(
      within(review).getByText('At 1 sat/vB this speed-up is not possible. The next fee rate to try is 1.1 sat/vB.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('1.1');
    // The customer applies the rate wallet-api named.
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 1.1 }),
    );
    expect(within(review).queryByText(/this speed-up is not possible/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('1.1');
    expect(within(review).getByText(SPEED_UP_NEW_RATE).nextSibling?.textContent).toBe('1.2 sat/vB');
    expect(within(review).queryByText(CUSTOM_APPLY_HINT)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // The confirmation prepares again at the requested rate, not at the reported one.
    mockPrepareSpeedUp.mockReset().mockResolvedValue(prepared({ rate: 1.1, live }, 'su-5'));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(mockSpeedUp).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 1.1, maxFee: 156 }),
    );
  });

  it('keeps the applied rate of an incoming review when the package rate wallet-api reports is higher', async () => {
    mockReceiveAccount.mockResolvedValue(
      account(
        [
          {
            txid: PARENT,
            confirmed: false,
            height: null,
            time: null,
            netAmount: 60_000,
            fee: null,
            direction: 'incoming',
            speedUp: { possible: true },
          },
        ],
        [],
      ),
    );
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild());
    await renderPage(PARENT);
    await openReview();
    // At 6.1 sat/vB the package of parent and child pays 1,532 sat for 251 vB: 6.2 sat/vB, rounded up.
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild({ rate: 6.1 }, 'cp-2'));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '6.1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    const review = screen.getByTestId('passkey-speed-up');
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('6.1');
    expect(within(review).getByText(SPEED_UP_NEW_RATE).nextSibling?.textContent).toBe('6.2 sat/vB');
    expect(within(review).queryByText(CUSTOM_APPLY_HINT)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeEnabled();
  });

  // Every refusal code the two prepare routes answer (wallet-api develop: the guards and the prepare budget,
  // speedUpRate, prepareSpeedUp and prepareChildPaysForParent with assertChainSynced, assertAddressesSynced,
  // speedUpRefusal, the parent's checks, planSpeedUp, childInputs and planChildPaysForParent): a refusal that depends on
  // the rate asked for keeps the review open with the rate field and says it for that rate; every other one ends the
  // review, and the page shows its sentence. The table of the pull request text lists the same rows.
  const PREPARE_REFUSALS: [BitcoinSpeedUpTarget['direction'], string, number, 'rate' | 'end', string][] = [
    // Rate-dependent.
    // FeeRateTooLow with its `min` has its own tests (the review prepares at `min`); here without one.
    ['outgoing', 'FeeRateTooLow', 422, 'rate', SPEED_UP_RATE_TOO_LOW_TEXT],
    ['outgoing', 'FeeRateOutOfRange', 422, 'rate', PASSKEY_ERROR_FEE_RATE],
    ['outgoing', 'InsufficientFunds', 422, 'rate', SPEED_UP_RATE_FUNDS.replace('{{rate}}', '10')],
    ['outgoing', 'SpeedUpSendsEverything', 422, 'rate', SPEED_UP_RATE_EVERYTHING.replace('{{rate}}', '10')],
    ['outgoing', 'PsbtTooLarge', 422, 'rate', SPEED_UP_RATE_TOO_LARGE.replace('{{rate}}', '10')],
    // wallet-api checks the ancestor limits with the smallest replacement and again for each further coin the fee at the
    // rate needs (planCoins), so a lower rate may fit.
    ['outgoing', 'TooManyUnconfirmedAncestors', 422, 'rate', SPEED_UP_RATE_ANCESTORS.replace('{{rate}}', '10')],
    ['incoming', 'FeeRateOutOfRange', 422, 'rate', PASSKEY_ERROR_FEE_RATE],
    ['incoming', 'OutputBelowCost', 422, 'rate', SPEED_UP_RATE_TOO_SMALL.replace('{{rate}}', '10')],
    ['incoming', 'ParentFeeSufficient', 422, 'rate', SPEED_UP_RATE_PAID.replace('{{rate}}', '10')],
    // Not rate-dependent: the review ends.
    ['outgoing', 'PaymentNotFound', 404, 'end', PASSKEY_ERROR_SPEED_UP_NOT_FOUND],
    ['outgoing', 'SpeedUpNotPossible', 409, 'end', PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE],
    ['outgoing', 'PaymentAlreadyConfirmed', 409, 'end', PASSKEY_ERROR_SPEED_UP_CONFIRMED],
    ['outgoing', 'PaymentCancelled', 409, 'end', 'This payment was cancelled. The amount is back in your wallet.'],
    ['outgoing', 'PaymentNotBroadcast', 409, 'end', 'This payment is still being sent. Please try again in a minute.'],
    ['outgoing', 'CancelPending', 409, 'end', 'A cancellation of this payment is already being sent.'],
    ['outgoing', 'PaymentSpentOnward', 409, 'end', PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD],
    ['outgoing', 'PaymentNotReplaceable', 409, 'end', PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE],
    // An unconfirmed ancestor of the payment's inputs whose fee or chain is not stored yet (wallet-api develop since
    // DFXswiss/wallet-api#204).
    ['outgoing', 'AncestryUnknown', 422, 'end', PASSKEY_ERROR_SPEED_UP_ANCESTRY],
    ['incoming', 'ParentNotFound', 404, 'end', PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE],
    ['incoming', 'ParentConfirmed', 409, 'end', PASSKEY_ERROR_SPEED_UP_CONFIRMED],
    [
      'incoming',
      'ParentReplaced',
      409,
      'end',
      'This transaction was replaced, or is being replaced, by another transaction, or the Bitcoin network dropped it. It cannot be sped up.',
    ],
    ['incoming', 'ParentIsOutgoingPayment', 409, 'end', PASSKEY_ERROR_SPEED_UP_OWN_PAYMENT],
    ['incoming', 'OutputNotSpendable', 409, 'end', PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE],
    ['incoming', 'OutputAlreadySpent', 409, 'end', PASSKEY_ERROR_SPEED_UP_ALREADY_SPENT],
    ['incoming', 'AncestryUnknown', 422, 'end', PASSKEY_ERROR_SPEED_UP_ANCESTRY],
    ['incoming', 'PsbtTooLarge', 422, 'end', PASSKEY_ERROR_SPEED_UP_TOO_LARGE],
    ['incoming', 'TooManyUnconfirmedAncestors', 422, 'end', PASSKEY_ERROR_SPEED_UP_CHAIN],
    // Common to both routes (the four that only ask to wait, AccountSyncPending, ChainSyncStale, FeeEstimatesStale and
    // SpendLockBusy, are asked again: their own test below).
    ...(['outgoing', 'incoming'] as const).flatMap((direction) =>
      (
        [
          [
            'PaymentUnresolved',
            409,
            'Another payment from your account is still being sent. Please wait until it is sent or has failed.',
          ],
          [
            'TooManyAddresses',
            409,
            'The service cannot follow more addresses for this wallet right now. Please try again later.',
          ],
          ['PrepareRateLimited', 429, 'Too many attempts in a short time. Please wait a few minutes and try again.'],
          ['FeeEstimatesUnavailable', 503, 'The data is being updated. Please try again in a minute.'],
          ['WalletFeatureDisabled', 403, 'This part of the wallet is not available right now. Please try again later.'],
          ['WalletFamilyDisabled', 403, 'This part of the wallet is not available right now. Please try again later.'],
          ['SessionRequired', 401, 'Your wallet session has ended. Please log in again.'],
          ['SessionInvalid', 401, 'Your wallet session has ended. Please log in again.'],
          ['FeeRateChoiceInvalid', 400, 'Something went wrong. Your bitcoin is safe. Please try again.'],
          ['AddressInvalid', 400, 'Something went wrong. Your bitcoin is safe. Please try again.'],
          ['AddressesOfSeveralWallets', 400, 'Something went wrong. Your bitcoin is safe. Please try again.'],
          ['DerivationUnknown', 422, 'Something went wrong. Your bitcoin is safe. Please try again.'],
          ['BadRequest', 400, 'Something went wrong. Your bitcoin is safe. Please try again.'],
        ] as const
      ).map(
        ([code, status, text]) =>
          [direction, code, status, 'end', text] as [BitcoinSpeedUpTarget['direction'], string, number, 'end', string],
      ),
    ),
  ];

  // The state in which wallet-api answers each refusal the rate check and the planners decide (PLANNED_CODES of
  // src/__fixtures__/wallet-api-planners.ts), at the rate the review asks first, and a rate at which the same state
  // prepares (the rate-dependent rows). The review asks the fast rate of `GET fees` read at opening (`open`, 10 sat/vB
  // unless named); a FeeRateOutOfRange comes when the stored estimates moved between that read and the prepare, so
  // its bounds are the moved ones. FeeRateTooLow without `min` and FeeRateChoiceInvalid wallet-api never answers to
  // this app (it names `min` with every FeeRateTooLow, and the app sends only rates on the 0.1 grid within 0.1 to 1000
  // sat/vB): those rows test the app's defensive handling.
  type Planned = {
    open?: Estimates;
    first: () => ApiException;
    bounds?: string;
    then?: { rate: number; answer: () => unknown };
  };
  const MOVED = { open: { fast: 60, normal: 30, slow: 1 }, later: { fast: 5, normal: 2, slow: 1 } };
  const PLANNED: Record<string, Planned> = {
    'outgoing FeeRateTooLow': {
      first: () =>
        deliberateRefusal(
          refusal(422, 'FeeRateTooLow'),
          'wallet-api names `min` with every FeeRateTooLow; the sentence without it is the defensive handling',
        ),
      then: { rate: 5, answer: () => prepared({ rate: 5 }, 'su-2') },
    },
    'outgoing FeeRateOutOfRange': {
      open: MOVED.open,
      first: () => refusedAt({ rate: 60, fees: MOVED.later }),
      bounds: '0.1 to 25 sat/vB',
      then: { rate: 5, answer: () => prepared({ rate: 5, fees: MOVED.later }, 'su-2') },
    },
    'outgoing InsufficientFunds': {
      first: () => refusedAt({ live: LIVE_CHANGE_ONLY }),
      then: { rate: 5, answer: () => prepared({ rate: 5, live: LIVE_CHANGE_ONLY }, 'su-2') },
    },
    'outgoing SpeedUpSendsEverything': {
      first: () => refusedAt({ live: LIVE_SENT_ALL }),
      then: { rate: 3, answer: () => prepared({ rate: 3, live: LIVE_SENT_ALL }, 'su-2') },
    },
    'outgoing PsbtTooLarge': {
      first: () => refusedAt({ live: LIVE_FAR_COIN }),
      then: { rate: 5, answer: () => prepared({ rate: 5, live: LIVE_FAR_COIN }, 'su-2') },
    },
    'incoming FeeRateOutOfRange': {
      open: MOVED.open,
      first: () => refusedAt({ rate: 60, parent: PARENT_ALONE, fees: MOVED.later }),
      bounds: '0.1 to 25 sat/vB',
      then: { rate: 5, answer: () => preparedChild({ rate: 5, fees: MOVED.later }, 'cp-2') },
    },
    'incoming OutputBelowCost': {
      first: () => refusedAt({ parent: PARENT_SMALL }),
      then: { rate: 5, answer: () => preparedChild({ rate: 5, parent: PARENT_SMALL }, 'cp-2') },
    },
    'incoming ParentFeeSufficient': {
      first: () => refusedAt({ parent: parentPaying(1_410) }),
      then: { rate: 20, answer: () => preparedChild({ rate: 20, parent: parentPaying(1_410) }, 'cp-2') },
    },
    'outgoing TooManyUnconfirmedAncestors': {
      first: () => refusedAt({ api: 'develop', live: LIVE_ANCESTOR_LIMIT }),
      then: { rate: 5, answer: () => prepared({ rate: 5, api: 'develop', live: LIVE_ANCESTOR_LIMIT }, 'su-2') },
    },
    'outgoing AncestryUnknown': {
      first: () => refusedAt({ api: 'develop', live: { ...LIVE_P, ancestors: [unconfirmed(ANCESTOR, 141, null)] } }),
    },
    'incoming AncestryUnknown': { first: () => refusedAt({ parent: PARENT_UNKNOWN_PARENTS }) },
    'incoming PsbtTooLarge': { first: () => refusedAt({ parent: { ...PARENT_ALONE, bytes: 600_001 } }) },
    'incoming TooManyUnconfirmedAncestors': {
      first: () => refusedAt({ parent: parentPaying(141, ancestorChain(24)) }),
    },
    ...Object.fromEntries(
      (['outgoing', 'incoming'] as const).map((direction) => [
        `${direction} FeeRateChoiceInvalid`,
        {
          first: () =>
            deliberateRefusal(
              refusal(400, 'FeeRateChoiceInvalid'),
              'the app sends only rates on the 0.1 grid within 0.1 to 1000 sat/vB; this is the defensive handling',
            ),
        },
      ]),
    ),
  };

  it.each(PREPARE_REFUSALS)(
    '%s, refusal %s (%s) of the first prepare: %s',
    async (direction, code, status, kind, text) => {
      const incoming = {
        txid: PARENT,
        confirmed: false,
        height: null,
        time: null,
        netAmount: 60_000,
        fee: null,
        direction: 'incoming',
        speedUp: { possible: true },
      };
      if (direction === 'incoming') mockReceiveAccount.mockResolvedValue(account([incoming], []));
      const planned = PLANNED[`${direction} ${code}`];
      expect(planned !== undefined).toBe(PLANNED_CODES.has(code));
      if (planned?.open) mockFees.mockResolvedValue(feesOf(planned.open));
      // As wallet-api sends it: `retryable` from its error catalog (src/common/wallet-error-catalog.ts).
      const first = planned ? planned.first() : routeRefusal(code);
      if (WALLET_API_RETRYABLE.has(code)) Object.assign(first, { retryable: true });
      expect([first.statusCode, first.code]).toEqual([status, code]);
      mockPrepareSpeedUp.mockRejectedValueOnce(first);
      await renderPage(direction === 'incoming' ? PARENT : P);
      await openReview();
      expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
      if (kind === 'rate') {
        const asked = String((planned?.open ?? feesOf().rates).fast);
        const review = screen.getByTestId('passkey-speed-up');
        expect(within(review).getByText(text)).toBeInTheDocument();
        expect(within(review).getByLabelText('Fee rate (sat/vB)')).toHaveValue(asked);
        expect(within(review).getByText(planned?.bounds ?? '0.1 to 50 sat/vB')).toBeInTheDocument();
        expect(within(review).getByRole('button', { name: SPEED_UP_KEEP })).toBeInTheDocument();
        expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
        // Another rate prepares again.
        const then = planned?.then as NonNullable<Planned['then']>;
        mockPrepareSpeedUp.mockResolvedValueOnce(then.answer());
        fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: String(then.rate) } });
        fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
        await settle();
        expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
          expect.anything(),
          expect.objectContaining({ feeRateSatPerVb: then.rate }),
        );
        expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeInTheDocument();
      } else {
        expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
        expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(text);
      }
    },
  );

  // DFXswiss/wallet-api#430: the faster version would be exactly a transaction that was sent already. The review ends with
  // that sentence instead of the one that asks to wait, and prepares nothing again by itself.
  it.each([false, true])(
    'ends the review when exactly this speed-up was already sent (after a confirmed one ended: %s)',
    async (again) => {
      const sent = stateRefusal(
        refusal(ALREADY_SENT.status, ALREADY_SENT.code, {
          reason: ALREADY_SENT.reason,
          retryable: ALREADY_SENT.retryable,
        }),
        ALREADY_SENT.state,
      );
      if (!again) mockPrepareSpeedUp.mockRejectedValueOnce(sent);
      await renderPage();
      await openReview();
      if (again) {
        mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2')).mockRejectedValueOnce(sent);
        mockGate.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'PrepareExpired' }));
        fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
        await settle();
      }
      expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(PASSKEY_ERROR_ALREADY_SENT);
      expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
      expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(again ? 3 : 1);
    },
  );

  it('classifies a refusal by the rate only where another rate can change it', () => {
    const at = (code: string, direction: BitcoinSpeedUpTarget['direction'] = 'outgoing', extra = {}) =>
      rateRefusal({ code, ...extra }, direction, '7');
    expect(at('FeeRateTooLow')).toEqual({ text: SPEED_UP_RATE_TOO_LOW_TEXT });
    expect(at('FeeRateTooLow', 'outgoing', { min: 8 })).toEqual({ text: SPEED_UP_RATE_MIN });
    expect(at('PsbtTooLarge')).toEqual({ text: SPEED_UP_RATE_TOO_LARGE, values: { rate: '7' } });
    expect(at('PsbtTooLarge', 'incoming')).toBeUndefined();
    // A payment's replacement is checked against the ancestor limits for each further coin (planCoins); a child's size
    // does not depend on the rate (planChildPaysForParent).
    expect(at('TooManyUnconfirmedAncestors')).toEqual({ text: SPEED_UP_RATE_ANCESTORS, values: { rate: '7' } });
    expect(at('TooManyUnconfirmedAncestors', 'incoming')).toBeUndefined();
    expect(at('AncestryUnknown', 'incoming')).toBeUndefined();
    expect(rateRefusal(undefined, 'outgoing', '7')).toBeUndefined();
    // At the lowest rate wallet-api named no sentence advises a lower rate.
    const atMin = (code: string, direction: BitcoinSpeedUpTarget['direction'] = 'outgoing') =>
      rateRefusal({ code }, direction, '7', false, true);
    expect(atMin('InsufficientFunds')).toEqual({ text: SPEED_UP_RATE_FUNDS_AT_MIN, values: { rate: '7' } });
    expect(atMin('PsbtTooLarge')).toEqual({ text: SPEED_UP_RATE_TOO_LARGE_AT_MIN, values: { rate: '7' } });
    expect(atMin('SpeedUpSendsEverything')).toEqual({ text: SPEED_UP_RATE_EVERYTHING, values: { rate: '7' } });
    expect(atMin('PsbtTooLarge', 'incoming')).toBeUndefined();
    expect(atMin('TooManyUnconfirmedAncestors')).toEqual({
      text: SPEED_UP_RATE_ANCESTORS_AT_MIN,
      values: { rate: '7' },
    });
    expect(atMin('TooManyUnconfirmedAncestors', 'incoming')).toBeUndefined();
    expect(at('InsufficientFunds')).toEqual({ text: SPEED_UP_RATE_FUNDS, values: { rate: '7' } });
  });

  // Every code the two prepare routes document (DFXswiss/wallet-api develop, checked at e2f8b71 after
  // DFXswiss/wallet-api#204 was merged, src/bitcoin/bitcoin-speed-up.controller.ts: each route's own codes and COMMON_ERRORS), copied literally: each has
  // its row in PREPARE_REFUSALS above (its sentence), or is one of the four that only ask to wait (their own test). The
  // list is a copy: a code wallet-api adds later is not in it, and the copy must be brought up to date by hand.
  it('has a sentence for every code wallet-api documents for the two prepare routes', () => {
    const common = [
      'WalletFeatureDisabled',
      'BadRequest',
      'FeeRateChoiceInvalid',
      'AddressInvalid',
      'AddressesOfSeveralWallets',
      'AccountSyncPending',
      'TooManyAddresses',
      'PaymentUnresolved',
      'FeeRateOutOfRange',
      'TooManyUnconfirmedAncestors',
      'DerivationUnknown',
      'PrepareRateLimited',
      'ChainSyncStale',
      'FeeEstimatesStale',
      'FeeEstimatesUnavailable',
      'SpendLockBusy',
    ];
    const routes: Record<BitcoinSpeedUpTarget['direction'], string[]> = {
      outgoing: [
        'PaymentNotFound',
        'SpeedUpNotPossible',
        'PaymentNotBroadcast',
        'PaymentAlreadyConfirmed',
        'PaymentCancelled',
        'CancelPending',
        'PaymentSpentOnward',
        'PaymentNotReplaceable',
        'FeeRateTooLow',
        'SpeedUpSendsEverything',
        'InsufficientFunds',
        'PsbtTooLarge',
        // Since DFXswiss/wallet-api#204.
        'AncestryUnknown',
        ...common,
      ],
      incoming: [
        'ParentNotFound',
        'ParentConfirmed',
        'ParentReplaced',
        'ParentIsOutgoingPayment',
        'OutputNotSpendable',
        'OutputAlreadySpent',
        'OutputBelowCost',
        'AncestryUnknown',
        'ParentFeeSufficient',
        'PsbtTooLarge',
        ...common,
      ],
    };
    for (const direction of ['outgoing', 'incoming'] as const) {
      const covered = new Set(PREPARE_REFUSALS.filter(([side]) => side === direction).map(([, code]) => code));
      const missing = routes[direction].filter((code) => !covered.has(code) && !SPEED_UP_WAIT_CODES.includes(code));
      expect([direction, missing]).toEqual([direction, []]);
    }
  });

  // A request below the lowest rate answers FeeRateTooLow with `min`, which the review puts into the field; the prepare
  // at `min` the customer applies answers the speed-up or, at that rate, one of these refusals. Each shows its sentence
  // for `min`, never for the rate asked first,
  // and none advises a rate below `min`. P's live version pays 12.2 sat/vB without change (1,342 sat for 110 vB, sped
  // up from another device), so `min` is 12.3; at 12.3 a further coin of the wallet must pay (a coin needs more than 837
  // sat to pay its own fee): one of 1,000 sat is too little, one of 800 sat is worth less than its fee, one whose
  // previous transaction fills the PSBT bound does not fit; the estimates moved to a `fast` of 2 (bounds 0.1 to 10); or
  // P depends on 25 unconfirmed transactions.
  const LIVE_12_2: Live = { inputs: [41_342], amount: 40_000, fee: 1_342, vsize: 110, coins: [] };
  it.each([
    [
      'InsufficientFunds',
      'rate',
      SPEED_UP_RATE_FUNDS_AT_MIN.replace('{{rate}}', '12.3'),
      { coins: [1_000] },
      undefined,
    ],
    [
      'SpeedUpSendsEverything',
      'rate',
      SPEED_UP_RATE_EVERYTHING.replace('{{rate}}', '12.3'),
      { coins: [800] },
      undefined,
    ],
    [
      'PsbtTooLarge',
      'rate',
      SPEED_UP_RATE_TOO_LARGE_AT_MIN.replace('{{rate}}', '12.3'),
      { coins: [{ value: 5_000, previousBytes: 600_000 }] },
      undefined,
    ],
    ['FeeRateOutOfRange', 'rate', PASSKEY_ERROR_FEE_RATE, {}, { fast: 2, normal: 2, slow: 1 }],
    [
      'TooManyUnconfirmedAncestors',
      'rate',
      SPEED_UP_RATE_ANCESTORS_AT_MIN.replace('{{rate}}', '12.3'),
      { ancestors: ancestorChain(25) },
      undefined,
    ],
  ] as const)(
    'shows %s of the prepare at the lowest rate wallet-api named for that rate, once it is applied',
    async (code, kind, text, change, fees) => {
      const live: Live = { ...LIVE_12_2, ...(change as Partial<Live>) };
      const second = refusedAt({ rate: 12.3, live, fees });
      expect(second.code).toBe(code);
      if (WALLET_API_RETRYABLE.has(code)) Object.assign(second, { retryable: true });
      mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ live })).mockRejectedValueOnce(second);
      await renderPage();
      await openReview();
      expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('12.3');
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      await settle();
      expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(2);
      expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ feeRateSatPerVb: 12.3 }),
      );
      if (kind === 'rate') {
        const review = screen.getByTestId('passkey-speed-up');
        expect(within(review).getByText(text)).toBeInTheDocument();
        expect(within(review).getByLabelText('Fee rate (sat/vB)')).toHaveValue('12.3');
        expect(within(review).queryByText(/A lower fee rate/)).not.toBeInTheDocument();
        expect(within(review).queryByText(/At 10 sat\/vB/)).not.toBeInTheDocument();
      } else {
        expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
        expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(text);
      }
    },
  );

  // The same when the refusal that names `min` answers the confirmation's own prepare: every refusal of a prepare at a
  // rate passes failed(), which records the named rate. In order: the review prepares P (LIVE_ONE_COIN, 2 sat/vB with
  // change) at 10 and shows its figures; another device speeds P up, adding the wallet's coin of 1,500 sat and dropping
  // the change (LIVE_MOVED: 2,500 sat for 178 vB, about 14 sat/vB; the same inputs and amount, a higher fee); Speed up:
  // the confirmation's own prepare at 10 is refused FeeRateTooLow with `min`, nothing is signed, and the field holds `min`;
  // Apply at `min` is refused with the code (the wallet's further coin of 1,000 sat cannot pay, one whose previous
  // transaction fills the PSBT bound does not fit, or P now depends on 25 unconfirmed transactions): its sentence for the
  // rate wallet-api named, which advises no lower rate.
  const LIVE_MOVED: Live = { inputs: [41_000, 1_500], amount: 40_000, fee: 2_500, vsize: 178, coins: [] };
  it.each([
    ['InsufficientFunds', SPEED_UP_RATE_FUNDS_AT_MIN, { coins: [1_000] }],
    ['PsbtTooLarge', SPEED_UP_RATE_TOO_LARGE_AT_MIN, { coins: [{ value: 5_000, previousBytes: 600_000 }] }],
    ['TooManyUnconfirmedAncestors', SPEED_UP_RATE_ANCESTORS_AT_MIN, { ancestors: ancestorChain(25) }],
  ] as const)(
    'shows %s at the lowest rate the confirmation’s own prepare was refused with, once it is applied',
    async (code, text, change) => {
      const refusedAtConfirmation = refusedAt({ live: LIVE_MOVED });
      expect(refusedAtConfirmation.code).toBe('FeeRateTooLow');
      mockPrepareSpeedUp.mockResolvedValueOnce(prepared({ live: LIVE_ONE_COIN }));
      await renderPage();
      await openReview();
      expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeEnabled();
      mockPrepareSpeedUp.mockRejectedValueOnce(refusedAtConfirmation);
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
      await settle();
      expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(2);
      expect(mockSign).not.toHaveBeenCalled();
      // The rate wallet-api named, as the field holds it.
      const named = (screen.getByLabelText('Fee rate (sat/vB)') as HTMLInputElement).value;
      expect(Number(named)).toBeGreaterThan(10);
      const second = refusedAt({ rate: Number(named), live: { ...LIVE_MOVED, ...(change as Partial<Live>) } });
      expect(second.code).toBe(code);
      mockPrepareSpeedUp.mockRejectedValueOnce(second);
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      await settle();
      expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(3);
      expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ feeRateSatPerVb: Number(named) }),
      );
      const review = screen.getByTestId('passkey-speed-up');
      expect(within(review).getByText(text.replace('{{rate}}', named))).toBeInTheDocument();
      expect(within(review).getByLabelText('Fee rate (sat/vB)')).toHaveValue(named);
      expect(within(review).queryByText(/A lower fee rate/)).not.toBeInTheDocument();
      expect(mockSign).not.toHaveBeenCalled();
    },
  );

  it('advises no lower rate at the lowest rate named for a rate the customer applied, and does at any other rate', async () => {
    // P sent everything at 2 sat/vB (220 sat for 110 vB); the wallet's further coins change between the prepares as
    // other payments spend them and new ones arrive: a coin of 3,000 sat pays 10 sat/vB; one of 150 sat cannot pay
    // 2.1; one of 1,500 cannot pay 20; one whose previous transaction fills the PSBT bound does not fit.
    const live: Live = { inputs: [40_220], amount: 40_000, fee: 220, vsize: 110, coins: [3_000] };
    const withCoins = (coins: Live['coins']): Live => ({ ...live, coins });
    mockPrepareSpeedUp.mockResolvedValue(prepared({ live }));
    await renderPage();
    await openReview();
    const field = () => screen.getByLabelText('Fee rate (sat/vB)');
    mockPrepareSpeedUp
      .mockRejectedValueOnce(refusedAt({ rate: 2, live: withCoins([150]) }))
      .mockRejectedValueOnce(refusedAt({ rate: 2.1, live: withCoins([150]) }));
    fireEvent.change(field(), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(field()).toHaveValue('2.1');
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(screen.getByText(SPEED_UP_RATE_FUNDS_AT_MIN.replace('{{rate}}', '2.1'))).toBeInTheDocument();
    expect(screen.queryByText(/this speed-up is not possible/)).not.toBeInTheDocument();
    expect(field()).toHaveValue('2.1');
    // A higher rate is no longer the named one: a lower rate may help again.
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ rate: 20, live: withCoins([1_500]) }));
    fireEvent.change(field(), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(screen.getByText(SPEED_UP_RATE_FUNDS.replace('{{rate}}', '20'))).toBeInTheDocument();
    // The named rate applied by hand again is the named one.
    mockPrepareSpeedUp.mockRejectedValueOnce(
      refusedAt({ rate: 2.1, live: withCoins([{ value: 5_000, previousBytes: 600_000 }]) }),
    );
    fireEvent.change(field(), { target: { value: '2.1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(screen.getByText(SPEED_UP_RATE_TOO_LARGE_AT_MIN.replace('{{rate}}', '2.1'))).toBeInTheDocument();
  });

  it('names no lower rate of a new review from the rate an earlier review named', async () => {
    await renderPage();
    // P's live version sent everything at 11.9 sat/vB (1,309 sat for 110 vB) and the wallet holds a coin of 1,100 sat:
    // the suggested rate (10) is refused with `min` 12; the customer applies 12, which the coin cannot pay.
    const live: Live = { inputs: [41_309], amount: 40_000, fee: 1_309, vsize: 110, coins: [1_100] };
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ live })).mockRejectedValueOnce(refusedAt({ rate: 12, live }));
    await openReview();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('12');
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(
      screen.getByText('At 12 sat/vB the higher network fee cannot be paid from the confirmed coins of this wallet.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('12');
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_KEEP }));
    await settle();
    // A new review knows no named rate yet: the estimates moved to a fast rate of exactly 12, the rate the earlier review
    // named, and InsufficientFunds at that suggested rate reads as one a lower rate may help, not as the named one.
    const moved = { fast: 12, normal: 5, slow: 1 };
    mockFees.mockResolvedValue(feesOf(moved));
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ rate: 12, live, fees: moved }));
    await openReview();
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 12 }),
    );
    expect(screen.getByText(SPEED_UP_RATE_FUNDS.replace('{{rate}}', '12'))).toBeInTheDocument();
    expect(
      screen.queryByText('At 12 sat/vB the higher network fee cannot be paid from the confirmed coins of this wallet.'),
    ).not.toBeInTheDocument();
  });

  // A wallet-api before DFXswiss/wallet-api#204 named the replacement's floor whatever the bounds (wallet-api develop
  // names `min` only up to its maximum, below): P's live version pays 149.9 sat/vB (21,135 sat), or
  // 29.9 (4,215 sat) and then, sped up from another device before the prepare at 30, 50 (7,050 sat).
  it.each([
    ['the first prepare', () => [refusedAt({ live: liveAt(21_135) })], 1, '10', '150'],
    [
      'the prepare at the lowest rate, applied',
      () => [refusedAt({ live: liveAt(4_215) }), refusedAt({ rate: 30, live: liveAt(7_050) })],
      2,
      '30',
      '50.1',
    ],
  ] as const)(
    'ends the review with a true sentence when wallet-api names a lowest rate above the highest one, at %s',
    async (_case, refusals, calls, requested, lowest) => {
      for (const answer of refusals()) mockPrepareSpeedUp.mockRejectedValueOnce(answer);
      await renderPage();
      await openReview();
      if (calls === 2) {
        // The first refusal names 30, which the field holds; the customer applies it.
        expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('30');
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
        await settle();
      }
      expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(calls);
      expect(mockPrepareSpeedUp).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ feeRateSatPerVb: Number(lowest) }),
      );
      expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
      // It names the rate asked, the next one to try and the maximum the decision used (custom.max of GET fees here:
      // 50), so it stays true whatever wallet-api's maximum did since, and claims nothing of rates below the one asked.
      expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(
        `At ${requested} sat/vB this speed-up is not possible, and the next fee rate to try, ${lowest} sat/vB, is above 50 sat/vB, the highest fee rate offered here.`,
      );
      expect(SPEED_UP_RATE_ABOVE_MAX).toBe(
        'At {{requested}} sat/vB this speed-up is not possible, and the next fee rate to try, {{rate}} sat/vB, is above {{max}} sat/vB, the highest fee rate offered here.',
      );
    },
  );

  it('offers and prepares a lowest rate equal to the highest one the field accepts', async () => {
    // P's live version pays 49.9 sat/vB (7,035 sat): the lowest rate is 50, the field's highest.
    mockPrepareSpeedUp
      .mockRejectedValueOnce(refusedAt({ live: liveAt(7_035) }))
      .mockResolvedValueOnce(prepared({ rate: 50, live: liveAt(7_035) }, 'su-2'));
    await renderPage();
    await openReview();
    expect(
      screen.getByText('At 10 sat/vB this speed-up is not possible. The next fee rate to try is 50 sat/vB.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('50');
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(2);
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 50 }),
    );
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('50');
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
  });

  it('offers a lowest rate equal to the highest one the field accepts in the field when it is named a second time', async () => {
    await renderPage();
    await openReview();
    // Another device sped P up to 29.9 sat/vB (4,215 sat) before the prepare at 20 and to 49.9 (7,035 sat) before the
    // one at 30 the customer applied: the second refusal names 50, the field's highest rate.
    mockPrepareSpeedUp
      .mockRejectedValueOnce(refusedAt({ rate: 20, live: liveAt(4_215) }))
      .mockRejectedValueOnce(refusedAt({ rate: 30, live: liveAt(7_035) }));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('30');
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(
      screen.getByText('At 30 sat/vB this speed-up is not possible. The next fee rate to try is 50 sat/vB.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('50');
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
  });

  it('keeps the rate field with a true sentence when wallet-api names no lowest rate, and asks only on Apply', async () => {
    mockPrepareSpeedUp.mockRejectedValueOnce(
      deliberateRefusal(
        refusal(422, 'FeeRateTooLow'),
        'wallet-api names `min` with every FeeRateTooLow; the sentence without it is the defensive handling',
      ),
    );
    await renderPage();
    await openReview();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    const review = screen.getByTestId('passkey-speed-up');
    expect(within(review).getByText(SPEED_UP_RATE_TOO_LOW_TEXT)).toBeInTheDocument();
    expect(within(review).getByLabelText('Fee rate (sat/vB)')).toHaveValue('10');
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
  });

  // wallet-api develop (since DFXswiss/wallet-api#204): `currentFeeRate` is the live version's package rate, `feeRate`
  // the replacement's own rate
  // (which the device checks) and `packageFeeRate` the replacement's package rate: «New fee rate» shows the rate of the
  // same kind as «Current fee rate». Example of the pull request: 1.5, 69.4 and 2.0 at a requested rate of 2.
  // P's coin comes from an unconfirmed transaction A of 17,000 vB paying 26,397 sat, which spends one of G, 1,000 vB
  // paying 100 sat: together 18,000 vB and 26,497 sat. At 2 sat/vB the replacement pays 9,785 sat (its own rate 69.4), so
  // the package pays 36,282 sat for 18,141 vB (2.0); the live version's package pays 1.5 (rounded up).
  const G = '1'.repeat(64);
  const A = '2'.repeat(64);
  const LIVE_ANCESTOR: Live = {
    ...LIVE_P,
    ancestors: [unconfirmed(G, 1_000, 100), unconfirmed(A, 17_000, 26_397, [G])],
  };
  // The same payment once G is in a block: A alone pays 1.6 sat/vB, so at 2 sat/vB the replacement pays 7,885 sat (own
  // rate 56), the live version's package rate 1.6.
  const LIVE_ANCESTOR_G_CONFIRMED: Live = { ...LIVE_P, ancestors: [unconfirmed(A, 17_000, 26_397)] };
  // A quiet network: `fast` 2 sat/vB, the bounds 0.1 to 10.
  const FEES_2 = { fast: 2, normal: 2, slow: 1 };

  it('shows the package rate as the new fee rate when wallet-api sends it, and the own rate without it', async () => {
    // Both contracts: wallet-api develop (since DFXswiss/wallet-api#204) sends the package rate, a wallet-api before #204
    // sent none.
    guard.bothContracts();
    mockFees.mockResolvedValue(feesOf(FEES_2));
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({ api: 'develop', rate: 2, live: LIVE_ANCESTOR, fees: FEES_2 }));
    await renderPage();
    await openReview();
    let review = screen.getByTestId('passkey-speed-up');
    expect(within(review).getByText(SPEED_UP_CURRENT_RATE).nextSibling?.textContent).toBe('1.5 sat/vB');
    expect(within(review).getByText(SPEED_UP_NEW_RATE).nextSibling?.textContent).toBe('2 sat/vB');
    // A wallet-api without the field (before #204) shows the rate it sends (the ancestors are in a block meanwhile).
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({ rate: 8, fees: FEES_2 }, 'su-2'));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    review = screen.getByTestId('passkey-speed-up');
    expect(within(review).getByText(SPEED_UP_NEW_RATE).nextSibling?.textContent).toBe('8 sat/vB');
  });

  it('reads the package rate only from a positive finite number of a payment’s speed-up', () => {
    const ancestor204 = { api: 'develop', rate: 2, live: LIVE_ANCESTOR } as const;
    expect(newFeeRate(prepared(ancestor204) as never)).toBe(2);
    expect(newFeeRate(prepared({ rate: 10 }) as never)).toBe(10);
    // Answers no wallet-api gives, read directly (no prepare of the mocked client checks them).
    for (const packageFeeRate of [0, -2, NaN, Infinity, '2', null, undefined, {}]) {
      expect(newFeeRate(prepared({ ...ancestor204, packageFeeRate }) as never)).toBe(69.4);
    }
    // The incoming answer is read the same way (a fallback rule: wallet-api develop sends the field only on the outgoing
    // answer, so its number here is any one), else its `feeRate`.
    expect(newFeeRate(preparedChild({ rate: 6.1, packageFeeRate: 2 }) as never)).toBe(2);
    expect(newFeeRate(preparedChild({ rate: 6.1 }) as never)).toBe(6.2);
    for (const packageFeeRate of [0, -2, NaN, Infinity, '2', null]) {
      expect(newFeeRate(preparedChild({ rate: 6.1, packageFeeRate }) as never)).toBe(6.2);
    }
  });

  it('shows the package rate of an incoming speed-up when wallet-api sends it, and compares it before signing', async () => {
    mockReceiveAccount.mockResolvedValue(
      account(
        [
          {
            txid: PARENT,
            confirmed: false,
            height: null,
            time: null,
            netAmount: 60_000,
            fee: null,
            direction: 'incoming',
            speedUp: { possible: true },
          },
        ],
        [],
      ),
    );
    // #204's child of a parent of 141 vB that pays 211 sat (its package rate 1.5): 2,299 sat at 10 sat/vB, the package
    // rate 10 (rounded down). `packageFeeRate` as a later wallet-api might send it on this answer (the fallback rule;
    // wallet-api develop sends it only on the outgoing answer): any number, here one the other figures do not show.
    const parent = parentPaying(211);
    const child = (packageFeeRate: number, id = 'cp-1') =>
      preparedChild({ api: 'develop', rate: 10, parent, packageFeeRate, hypothetical: ['packageFeeRate'] }, id);
    mockPrepareSpeedUp.mockResolvedValueOnce(child(10.5));
    await renderPage(PARENT);
    await openReview();
    let review = screen.getByTestId('passkey-speed-up');
    expect(within(review).getByText(SPEED_UP_CURRENT_RATE).nextSibling?.textContent).toBe('1.5 sat/vB');
    expect(within(review).getByText(SPEED_UP_NEW_RATE).nextSibling?.textContent).toBe('10.5 sat/vB');
    // The confirmation's prepare differs only in that field: shown anew, nothing signed.
    mockPrepareSpeedUp.mockResolvedValueOnce(child(10.6, 'cp-2')).mockResolvedValueOnce(child(10.6, 'cp-3'));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(mockSign).not.toHaveBeenCalled();
    expect(screen.getByText(SPEED_UP_CHANGED)).toBeInTheDocument();
    expect(screen.getByText(SPEED_UP_NEW_RATE).nextSibling?.textContent).toBe('10.6 sat/vB');
    // Without the field the incoming review shows `feeRate`, as before (#204's child at 12 sat/vB).
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild({ api: 'develop', rate: 12, parent }, 'cp-4'));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    review = screen.getByTestId('passkey-speed-up');
    expect(within(review).getByText(SPEED_UP_NEW_RATE).nextSibling?.textContent).toBe('12 sat/vB');
  });

  it('signs with the requested rate and the shown fee, and shows anew when the package changed', async () => {
    mockFees.mockResolvedValue(feesOf(FEES_2));
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({ api: 'develop', rate: 2, live: LIVE_ANCESTOR, fees: FEES_2 }));
    await renderPage();
    await openReview();
    // 9,785 sat is more than a tenth of the amount: confirmed as a high fee first.
    fireEvent.click(screen.getByRole('checkbox', { name: HIGH_FEE_CONFIRM }));
    // The confirmation's prepare finds G in a block: other figures, shown anew, nothing signed.
    const later = (id: string) =>
      prepared({ api: 'develop', rate: 2, live: LIVE_ANCESTOR_G_CONFIRMED, fees: FEES_2 }, id);
    mockPrepareSpeedUp.mockResolvedValueOnce(later('su-2')).mockResolvedValueOnce(later('su-3'));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(mockSign).not.toHaveBeenCalled();
    expect(screen.getByText(SPEED_UP_CHANGED)).toBeInTheDocument();
    expect(screen.getByText(SPEED_UP_CURRENT_RATE).nextSibling?.textContent).toBe('1.6 sat/vB');
    expect(screen.getByText(SPEED_UP_TOTAL_FEE).nextSibling?.textContent).toBe('0.00007885 BTC');
    // Confirmed again (7,885 sat is a high fee as well): the device's limit is the shown fee, the request the rate asked
    // for (never the package rate).
    fireEvent.click(screen.getByRole('checkbox', { name: HIGH_FEE_CONFIRM }));
    mockPrepareSpeedUp.mockResolvedValueOnce(later('su-4'));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(mockSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 2, maxFee: 7_885 }),
    );
    expect(mockSign).toHaveBeenCalledTimes(1);
  });

  it('prepares anew for an applied rate and asks for the high fee to be confirmed', async () => {
    await renderPage();
    await openReview();
    // 40 sat/vB is more than twice the fast rate and its fee more than a tenth of the amount.
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({ rate: 40 }, 'su-2'));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '40' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(mockRelease).toHaveBeenCalledWith('su-1');
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 40 }),
    );
    const confirm = screen.getByRole('button', { name: SPEED_UP_CONFIRM });
    expect(confirm).toBeDisabled();
    const warning = screen.getByTestId('passkey-speed-up-high-fee');
    expect(warning).toHaveTextContent('The network fee is more than a tenth of the amount.');
    expect(warning).toHaveTextContent('This fee rate is far above what the network asks for right now.');
    // Its parts, each on its own line as the send review shows them: the title in bold, each reason a paragraph, the
    // tick's sentence the label of the checkbox.
    const title = within(warning).getByText(HIGH_FEE_TITLE);
    expect([title.tagName, title.className]).toEqual(['STRONG', 'block']);
    expect(within(warning).getByText(HIGH_FEE_SHARE_TEXT).tagName).toBe('P');
    expect(within(warning).getByText(HIGH_FEE_RATE_TEXT).tagName).toBe('P');
    expect(within(warning).getByText(HIGH_FEE_CONFIRM).tagName).toBe('SPAN');
    fireEvent.click(within(warning).getByRole('checkbox', { name: HIGH_FEE_CONFIRM }));
    expect(confirm).toBeEnabled();
  });

  it('warns of a fee that is more than a tenth of the amount also at a moderate rate', async () => {
    // P paid from a coin of 41,000 sat, with further coins of 2,000 and 1,800 sat: at 10 sat/vB wallet-api adds the
    // first (209 vB, 2,090 sat); at 15 sat/vB both (277 vB, 4,155 sat).
    const live: Live = { inputs: [41_000], amount: 40_000, fee: 282, vsize: 141, coins: [2_000, 1_800] };
    mockPrepareSpeedUp.mockResolvedValue(prepared({ live }));
    await renderPage();
    await openReview();
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({ rate: 15, live }, 'su-2'));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.getByText(SPEED_UP_PREPARING)).toBeInTheDocument();
    await settle();
    const warning = screen.getByTestId('passkey-speed-up-high-fee');
    expect(warning).toHaveTextContent('The network fee is more than a tenth of the amount.');
    expect(warning).not.toHaveTextContent('far above');
  });

  it('ends quietly when the review’s data arrive or fail after the page was left', async () => {
    let answerFees: (value: unknown) => void = () => undefined;
    const view = await renderPage();
    mockFees.mockImplementationOnce(() => new Promise((resolve) => (answerFees = resolve)));
    await openReview();
    view.unmount();
    await act(async () => answerFees({ rates: { fast: 10, normal: 5, slow: 1 } }));
    expect(mockPrepareSpeedUp).not.toHaveBeenCalled();

    // A failed read after the review was left ends nothing: no callback of the page is answered.
    let fail: (reason: unknown) => void = () => undefined;
    mockFees.mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)));
    const review = await renderReview();
    review.view.unmount();
    await act(async () => fail(new Error('late')));
    await settle();
    for (const callback of [review.onEnded, review.onRefused, review.onSent, review.onClose]) {
      expect(callback).not.toHaveBeenCalled();
    }
  });

  it('releases the preview when the customer keeps it or leaves the page', async () => {
    const first = await renderPage();
    await openReview();
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_KEEP }));
    await settle();
    expect(mockRelease).toHaveBeenCalledWith('su-1');
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: SPEED_UP })).toBeInTheDocument();
    first.unmount();

    mockRelease.mockClear();
    mockRelease.mockRejectedValueOnce(new Error('offline'));
    const view = await renderPage();
    await openReview();
    view.unmount();
    await settle();
    expect(mockRelease).toHaveBeenCalledWith('su-1');
  });

  it('releases a preview that arrives after the page was left, and answers no later confirmation', async () => {
    let answer: (value: unknown) => void = () => undefined;
    mockPrepareSpeedUp.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const view = await renderPage();
    await openReview();
    view.unmount();
    await act(async () => answer(prepared({}, 'late')));
    await settle();
    expect(mockRelease).toHaveBeenCalledWith('late');

    // A refusal that arrives after the review was left answers no callback of the page (neither the read again of a
    // stale refusal nor the end).
    mockPrepareSpeedUp.mockReset();
    let refuse: (reason: unknown) => void = () => undefined;
    mockPrepareSpeedUp.mockImplementationOnce(() => new Promise((_resolve, reject) => (refuse = reject)));
    const review = await renderReview();
    review.view.unmount();
    await act(async () => refuse(routeRefusal('PaymentAlreadyConfirmed')));
    await settle();
    expect(review.onRefused).not.toHaveBeenCalled();
    expect(review.onEnded).not.toHaveBeenCalled();
  });

  it('declines the confirmation when the page is left while the speed-up is prepared again', async () => {
    let second: (value: unknown) => void = () => undefined;
    const view = await renderPage();
    await openReview();
    mockPrepareSpeedUp.mockImplementationOnce(() => new Promise((resolve) => (second = resolve)));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    view.unmount();
    await act(async () => second(prepared({}, 'su-2')));
    await settle();
    expect(mockSign).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledWith('su-2');
    expect(mockHoldRelease).toHaveBeenCalledTimes(1);
  });

  it('answers no callback when the speed-up finishes or fails after the review was left, and lets the lock go', async () => {
    let signed: (value: unknown) => void = () => undefined;
    mockSign.mockImplementationOnce(() => new Promise((resolve) => (signed = resolve)));
    const first = await renderReview();
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    first.view.unmount();
    await act(async () => signed({ txid: S }));
    await settle();
    expect(first.onSent).not.toHaveBeenCalled();
    expect(mockHoldRelease).toHaveBeenCalledTimes(1);

    let failed: (reason: unknown) => void = () => undefined;
    mockSign.mockImplementationOnce(() => new Promise((_resolve, reject) => (failed = reject)));
    const second = await renderReview();
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-4'));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    second.view.unmount();
    await act(async () => failed(submitError('submit-refused', prepared(), { code: 'PaymentAlreadyConfirmed' })));
    await settle();
    expect(second.onEnded).not.toHaveBeenCalled();
    expect(second.onRefused).not.toHaveBeenCalled();
    expect(mockHoldRelease).toHaveBeenCalledTimes(2);
  });

  it('submits the same signed speed-up again after an unknown outcome, under the wallet lock', async () => {
    await renderPage();
    await openReview();
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
    mockSign.mockRejectedValueOnce(submitError('submit-unknown', prepared({}, 'su-2')));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent(SPEED_UP_MAY_BE_SENT);
    mockSubmit.mockRejectedValueOnce(submitError('submit-unknown', prepared({}, 'su-2')));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_RETRY }));
    await settle();
    expect(mockSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ prepare: expect.objectContaining({ prepareId: 'su-2' }) }),
      SIGNED,
      {
        outcomeUnknown: true,
      },
    );
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(2);
    mockSubmit.mockResolvedValueOnce({ txid: S });
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_RETRY }));
    // The retry shows the sending step at once, without the button of the failure.
    expect(screen.getByText(SPEED_UP_SENDING)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SPEED_UP_RETRY })).not.toBeInTheDocument();
    await settle();
    expect(mockSubmit).toHaveBeenCalledTimes(2);
    expect(mockHold).toHaveBeenCalledTimes(3);
    expect(mockHoldRelease).toHaveBeenCalledTimes(3);
    expect(screen.getByText(SPEED_UP_SENT)).toBeInTheDocument();
  });

  describe("the passkey confirmation of every transaction (wallet-api's transactionPasskeyConfirmation)", () => {
    const CONFIRMATION = { challengeId: 'c', response: { id: 'AQID' } };

    async function confirmSpeedUp(): Promise<void> {
      mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
      await settle();
    }

    it('asks the passkey only after the click on Speed up, then signs and submits with its confirmation', async () => {
      mockGate.mockResolvedValue(CONFIRMATION);
      await renderPage();
      await openReview();
      expect(mockGate).not.toHaveBeenCalled();
      await confirmSpeedUp();
      // The order of the one confirmation point: the shown figures confirmed, then the passkey, then the signature.
      expect(mockGate).toHaveBeenCalledTimes(1);
      expect(mockGate).toHaveBeenCalledWith(
        expect.objectContaining({ prepare: expect.objectContaining({ prepareId: 'su-2' }) }),
      );
      expect(mockSign).toHaveBeenCalledWith(
        expect.objectContaining({ prepare: expect.objectContaining({ prepareId: 'su-2' }) }),
        CONFIRMATION,
      );
      expect(mockSpeedUp.mock.invocationCallOrder[0]).toBeLessThan(mockGate.mock.invocationCallOrder[0]);
      expect(mockGate.mock.invocationCallOrder[0]).toBeLessThan(mockSign.mock.invocationCallOrder[0]);
      expect(screen.getByText(SPEED_UP_SENT)).toBeInTheDocument();
    });

    it('signs as before while the gate answers no confirmation (feature off)', async () => {
      await renderPage();
      await openReview();
      await confirmSpeedUp();
      expect(mockGate).toHaveBeenCalledTimes(1);
      expect(mockSign.mock.calls[0]).toHaveLength(1);
      expect(screen.getByText(SPEED_UP_SENT)).toBeInTheDocument();
    });

    // The live version pays 1,670 sat (11.9 sat/vB), so wallet-api names the rate 12. Its coin comes from an
    // unconfirmed transaction of 1,000 vB paying 11,900 sat, which lacks 100 sat at 12 sat/vB: 1,792 sat. The
    // confirmation's prepare finds that transaction in a block: 1,692 sat.
    const FUNDING = unconfirmed('4'.repeat(64), 1_000, 11_900);
    const AT_12 = { rate: 12, live: liveAt(1_670, { ancestors: [FUNDING] }) };
    const FUNDING_CONFIRMED_AT_12 = { rate: 12, live: liveAt(1_670) };

    it('never asks the passkey for a prepare: not after a wait, a named rate or changed figures', async () => {
      mockGate.mockResolvedValue(CONFIRMATION);
      mockPrepareSpeedUp
        .mockRejectedValueOnce(routeRefusal('AccountSyncPending'))
        .mockRejectedValueOnce(refusedAt({ live: AT_12.live }))
        .mockResolvedValueOnce(prepared(AT_12, 'su-1'));
      await renderPage();
      await openReview();
      // Asked to wait: the customer applies the kept rate again; then wallet-api names 12, which the customer applies.
      expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('10');
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      await settle();
      expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('12');
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      await settle();
      expect(mockGate).not.toHaveBeenCalled();
      expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(3);
      expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeInTheDocument();
      // The confirmation's own prepare answers other figures: declined on the device, prepared again, no passkey.
      mockPrepareSpeedUp
        .mockResolvedValueOnce(prepared(FUNDING_CONFIRMED_AT_12, 'su-2'))
        .mockResolvedValueOnce(prepared(FUNDING_CONFIRMED_AT_12, 'su-3'));
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
      await settle();
      expect(screen.getByText(SPEED_UP_CHANGED)).toBeInTheDocument();
      expect(mockGate).not.toHaveBeenCalled();
      expect(mockSign).not.toHaveBeenCalled();
      // Confirmed again: now the passkey is asked, once.
      mockPrepareSpeedUp.mockResolvedValueOnce(prepared(FUNDING_CONFIRMED_AT_12, 'su-4'));
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
      await settle();
      expect(mockGate).toHaveBeenCalledTimes(1);
      expect(mockSign).toHaveBeenCalledWith(expect.anything(), CONFIRMATION);
    });

    it.each([
      ['declined', PASSKEY_CONFIRMATION_CANCELLED],
      ['failed', PASSKEY_CONFIRMATION_FAILED],
      ['without the passkey of the session', PASSKEY_CONFIRMATION_NO_PASSKEY],
    ])('ends the review when the passkey confirmation is %s: released, nothing signed', async (_name, text) => {
      mockGate.mockRejectedValueOnce(new Error(text));
      await renderPage();
      await openReview();
      await confirmSpeedUp();
      expect(mockRelease).toHaveBeenCalledWith('su-2');
      expect(mockSign).not.toHaveBeenCalled();
      expect(mockSubmit).not.toHaveBeenCalled();
      expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(text);
      expect(screen.queryByRole('button', { name: SPEED_UP_RETRY })).not.toBeInTheDocument();
      expect(mockHoldRelease).toHaveBeenCalledTimes(1);
    });

    it('submits the kept speed-up again with the confirmation it was signed after, without a second passkey', async () => {
      mockGate.mockResolvedValue(CONFIRMATION);
      await renderPage();
      await openReview();
      mockSign.mockRejectedValueOnce(
        Object.assign(submitError('submit-unknown', prepared({}, 'su-2')), { confirmation: CONFIRMATION }),
      );
      await confirmSpeedUp();
      expect(screen.getByRole('alert')).toHaveTextContent(SPEED_UP_MAY_BE_SENT);
      mockSubmit.mockResolvedValueOnce({ txid: S });
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_RETRY }));
      await settle();
      expect(mockSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ prepare: expect.objectContaining({ prepareId: 'su-2' }) }),
        SIGNED,
        { outcomeUnknown: true, confirmation: CONFIRMATION },
      );
      expect(mockGate).toHaveBeenCalledTimes(1);
      expect(screen.getByText(SPEED_UP_SENT)).toBeInTheDocument();
    });

    it('asks for the outcome instead of a second submit after a refused confirmation that followed a lost answer', async () => {
      const lost = () =>
        Object.assign(
          submitError('submit-unknown', prepared({}, 'su-2'), {
            code: 'TransactionConfirmationInvalid',
            userMessage: 'The confirmation of this payment is not valid. Nothing was sent.',
            retryable: false,
          }),
          { confirmation: CONFIRMATION },
        );
      for (const outcome of ['sent', 'not-sent', 'unknown'] as const) {
        mockGate.mockResolvedValue(CONFIRMATION);
        const view = await renderPage();
        await openReview();
        mockSign.mockRejectedValueOnce(lost());
        await confirmSpeedUp();
        // wallet-api's sentence ("Nothing was sent") is not true after a lost answer: the outcome is unknown.
        expect(screen.getByRole('alert')).toHaveTextContent(SPEED_UP_MAY_BE_SENT);
        if (outcome === 'sent') mockOutcome.mockResolvedValueOnce({ txid: S });
        else if (outcome === 'not-sent') mockOutcome.mockRejectedValueOnce(refusal(409, 'PaymentNotSubmitted'));
        else mockOutcome.mockRejectedValueOnce(new Error('offline'));
        fireEvent.click(screen.getByRole('button', { name: SPEED_UP_RETRY }));
        await settle();
        expect(mockOutcome).toHaveBeenLastCalledWith('su-2');
        expect(mockSubmit).not.toHaveBeenCalled();
        if (outcome === 'sent') expect(screen.getByText(SPEED_UP_SENT)).toBeInTheDocument();
        if (outcome === 'not-sent') {
          expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(SPEED_UP_NOT_SENT);
          expect(screen.queryByRole('button', { name: SPEED_UP_RETRY })).not.toBeInTheDocument();
        }
        if (outcome === 'unknown') {
          expect(screen.getByRole('alert')).toHaveTextContent(SPEED_UP_MAY_BE_SENT);
          expect(screen.getByRole('button', { name: SPEED_UP_RETRY })).toBeInTheDocument();
        }
        expect(mockGate).toHaveBeenCalledTimes(1);
        mockGate.mockClear();
        view.unmount();
      }
    });

    it.each(['TransactionConfirmationRequired', 'TransactionConfirmationInvalid'])(
      'ends with "not sent" when wallet-api refuses the confirmation at submit (%s), as Cancel payment',
      async (code) => {
        await renderPage();
        await openReview();
        mockSign.mockRejectedValueOnce(
          submitError('submit-refused', prepared({}, 'su-2'), { code, userMessage: 'x', retryable: false }),
        );
        await confirmSpeedUp();
        expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(SPEED_UP_NOT_SENT);
        expect(screen.queryByRole('button', { name: SPEED_UP_RETRY })).not.toBeInTheDocument();
      },
    );

    // wallet-api's submit answers 409 PaymentSpedUp with `replacedBy` when a speed-up of the payment is in a block
    // meanwhile (submit of bitcoin-send.service.ts; its prepare of a speed-up never answers it): the review ends with
    // that sentence, offers no Try again, and the page reads wallet-api's answer again.
    it('ends with the sped-up sentence and reads again when the submit is refused with PaymentSpedUp', async () => {
      await renderPage();
      await openReview();
      const reads = mockReceiveAccount.mock.calls.length;
      mockSign.mockRejectedValueOnce(
        submitError('submit-refused', prepared({}, 'su-2'), {
          code: 'PaymentSpedUp',
          replacedBy: S,
          userMessage: 'x',
          retryable: false,
        }),
      );
      await confirmSpeedUp();
      expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(PASSKEY_ERROR_SPEED_UP_SPED_UP);
      expect(screen.queryByRole('button', { name: SPEED_UP_RETRY })).not.toBeInTheDocument();
      expect(mockReceiveAccount.mock.calls.length).toBeGreaterThan(reads);
    });

    // DFXswiss/wallet-api#430: the network had taken the speed-up and now refuses it, so it may still be confirmed.
    it.each(['at the submit', 'before the signature'])(
      'never says of a speed-up the network had taken that it was not sent (%s)',
      async (when) => {
        await renderPage();
        await openReview();
        const reads = mockReceiveAccount.mock.calls.length;
        const answer = { code: 'BroadcastRejected', reason: 'refusedAfterSent', userMessage: 'x', retryable: false };
        mockSign.mockRejectedValueOnce(
          when === 'at the submit'
            ? submitError('submit-refused', prepared({}, 'su-2'), answer)
            : Object.assign(new Error('BroadcastRejected'), { statusCode: 422, ...answer }),
        );
        await confirmSpeedUp();
        expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(SPEED_UP_REFUSED_AFTER_SENT);
        expect(screen.queryByRole('button', { name: SPEED_UP_RETRY })).not.toBeInTheDocument();
        expect(mockSign).toHaveBeenCalledTimes(1);
        expect(mockReceiveAccount.mock.calls.length).toBeGreaterThan(reads);
      },
    );
  });

  it("names no recipient in the review of a sale's payment: DFX's deposit address is never shown as one", async () => {
    const sale = { currency: 'EUR', amount: '10.53', payoutAccount: 'CH…2957' };
    mockReceiveAccount.mockResolvedValue(
      account([{ ...outRow(), sale }], [payment({ sale } as Partial<WalletBitcoinOutgoing>)]),
    );
    await renderPage();
    await openReview();
    const review = screen.getByTestId('passkey-speed-up');
    expect(within(review).queryByText(SPEED_UP_RECIPIENT)).not.toBeInTheDocument();
    expect(within(review).queryByText(DEST)).not.toBeInTheDocument();
    expect(within(review).getByText(SPEED_UP_AMOUNT).nextSibling?.textContent).toBe('0.0004 BTC');
    // The confirmation still compares the proven destination: the same speed-up is signed.
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
    fireEvent.click(within(review).getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(shownFigures(prepared() as never, undefined, true).map((figure) => figure.label)).not.toContain(
      SPEED_UP_RECIPIENT,
    );
  });

  it('names a refused submit, offers Try again only when it may help, and reads the page again for stale data', async () => {
    const cases: [Record<string, unknown> | undefined, string, boolean][] = [
      [
        { code: 'PaymentAlreadyConfirmed', userMessage: 'x', retryable: false, statusCode: 409 },
        PASSKEY_ERROR_SPEED_UP_CONFIRMED,
        false,
      ],
      [{ code: 'PaymentUnresolved', userMessage: 'x', retryable: true, statusCode: 409 }, SPEED_UP_NOT_SENT, true],
      [undefined, SPEED_UP_NOT_SENT, false],
    ];
    for (const [answer, text, retry] of cases) {
      const view = await renderPage();
      await openReview();
      mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
      mockSign.mockRejectedValueOnce(submitError('submit-refused', prepared({}, 'su-2'), answer));
      const reads = mockReceiveAccount.mock.calls.length;
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
      await settle();
      expect(screen.getByRole('alert')).toHaveTextContent(text);
      expect(screen.queryByRole('button', { name: SPEED_UP_RETRY }) !== null).toBe(retry);
      if (text === PASSKEY_ERROR_SPEED_UP_CONFIRMED)
        expect(mockReceiveAccount.mock.calls.length).toBeGreaterThan(reads);
      view.unmount();
    }
  });

  // The end of a speed-up that could no longer be sent twice in a row (PrepareExpired at its submit) says that nothing was
  // sent and promises no button: "Speed up prepares a new one." stands below it only while the page shows Speed up, so not once the read after the
  // end no longer offers it, and not offline.
  it.each([
    ['offers Speed up again', true],
    ['no longer offers Speed up', false],
  ] as const)(
    'names the button that prepares a new speed-up after its end only while it is shown, when the read after the end %s',
    async (_case, offers) => {
      await renderPage();
      await openReview();
      const ended = submitError('submit-refused', prepared({}, 'su-2'), {
        code: 'PrepareExpired',
        userMessage: 'x',
        retryable: false,
        statusCode: 410,
      });
      mockPrepareSpeedUp
        .mockResolvedValueOnce(prepared({}, 'su-2'))
        .mockResolvedValueOnce(prepared({}, 'su-3'))
        .mockResolvedValueOnce(prepared({}, 'su-4'));
      mockSign.mockRejectedValueOnce(ended).mockRejectedValueOnce(ended);
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
      await settle();
      expect(screen.getByText(SPEED_UP_PREPARED_AGAIN)).toBeInTheDocument();
      if (!offers) {
        mockReceiveAccount.mockResolvedValue(
          account([outRow(P, true)], [payment({ status: 'confirmed', speedUp: { possible: false } })]),
        );
      }
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
      await settle();
      const end = screen.getByTestId('passkey-speed-up-end');
      expect(end).toHaveTextContent(SPEED_UP_EXPIRED);
      expect(end).not.toHaveTextContent(SPEED_UP_EXPIRED_NEW);
      if (offers) {
        expect(screen.getByRole('button', { name: SPEED_UP })).toBeInTheDocument();
        expect(screen.getByTestId('passkey-speed-up-end-new')).toHaveTextContent(SPEED_UP_EXPIRED_NEW);
        // Offline the button is not shown, and the sentence that names it goes with it.
        offline(true);
        await settle();
        expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
        expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(SPEED_UP_EXPIRED);
      } else {
        expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
      }
      expect(screen.queryByTestId('passkey-speed-up-end-new')).not.toBeInTheDocument();
    },
  );

  it('names a refusal of the prepare and reads the page again when it says the data is old', async () => {
    mockPrepareSpeedUp.mockRejectedValueOnce(routeRefusal('PaymentAlreadyConfirmed'));
    await renderPage();
    const reads = mockReceiveAccount.mock.calls.length;
    await openReview();
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_SPEED_UP_CONFIRMED);
    expect(mockReceiveAccount.mock.calls.length).toBeGreaterThan(reads);
  });

  it('shows the general sentence when the review cannot load its data, also for a failure that is no error', async () => {
    for (const failure of [new Error('broken'), null]) {
      mockFees.mockRejectedValueOnce(failure);
      const view = await renderPage();
      await openReview();
      expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_FALLBACK);
      view.unmount();
    }
  });

  it('keeps the rate field for a suggested rate wallet-api refuses without a usable lowest rate', async () => {
    // Both are answers wallet-api never gives (it names `min` with every FeeRateTooLow, always above the rate asked):
    // the review's defensive handling of them.
    for (const [answer, text, value] of [
      [
        deliberateRefusal(refusal(422, 'FeeRateTooLow'), 'FeeRateTooLow without `min`'),
        PASSKEY_ERROR_SPEED_UP_RATE_TOO_LOW,
        '10',
      ],
      [
        deliberateRefusal(refusal(422, 'FeeRateTooLow', { min: 5 }), 'a `min` below the rate asked'),
        'At 10 sat/vB this speed-up is not possible. The next fee rate to try is 5 sat/vB.',
        '5',
      ],
    ] as const) {
      mockPrepareSpeedUp.mockRejectedValueOnce(answer);
      const view = await renderPage();
      await openReview();
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue(value);
      expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
      mockPrepareSpeedUp.mockClear();
      view.unmount();
    }
  });

  it('treats a failure after signing without the signed speed-up as an error, never as resubmittable', async () => {
    const cases = [
      [Object.assign(new Error('x'), { code: 'submit-unknown' }), PASSKEY_ERROR_OUTCOME_UNKNOWN],
      [Object.assign(new Error('x'), { code: 'submit-unknown', prepared: prepared() }), PASSKEY_ERROR_OUTCOME_UNKNOWN],
      [Object.assign(new Error('x'), { code: 'submit-unknown', signed: SIGNED }), PASSKEY_ERROR_OUTCOME_UNKNOWN],
      [Object.assign(new Error('x'), { code: 'send-cancelled' }), PASSKEY_CONFIRM_CANCELLED],
    ] as const;
    for (const [failure, text] of cases) {
      const view = await renderPage();
      await openReview();
      mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
      mockSign.mockRejectedValueOnce(failure);
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
      await settle();
      // The review ends with the sentence of the failure in its place: no Try again of a speed-up it does not hold.
      expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(text);
      expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(text);
      expect(screen.queryByRole('button', { name: SPEED_UP_RETRY })).not.toBeInTheDocument();
      view.unmount();
    }
  });

  it('ends a resubmit quietly that finishes or fails after the page was left', async () => {
    const errors = jest.spyOn(console, 'error');
    const warnings = jest.spyOn(console, 'warn');
    let attempt = 0;
    for (const outcome of ['done', 'failed'] as const) {
      const view = await renderPage();
      await openReview();
      mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
      mockSign.mockRejectedValueOnce(submitError('submit-unknown', prepared({}, 'su-2')));
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
      await settle();
      let settleSubmit: (value: unknown) => void = () => undefined;
      let failSubmit: (reason: unknown) => void = () => undefined;
      mockSubmit.mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            settleSubmit = resolve;
            failSubmit = reject;
          }),
      );
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_RETRY }));
      await settle();
      // The same signed speed-up is submitted again; the wallet lock of Try again is held until it ends.
      expect(mockSubmit).toHaveBeenCalledTimes(attempt + 1);
      const held = mockHoldRelease.mock.calls.length;
      const reads = mockReceiveAccount.mock.calls.length;
      const submits = mockSubmit.mock.calls.length;
      view.unmount();
      await act(async () =>
        outcome === 'done' ? settleSubmit({ txid: S }) : failSubmit(submitError('submit-unknown')),
      );
      await settle();
      // Ended after the page was left: the lock is released, nothing else happens (no read of wallet-api, no further
      // submit, no error, no warning).
      expect(mockHoldRelease).toHaveBeenCalledTimes(held + 1);
      expect([mockReceiveAccount.mock.calls.length, mockSubmit.mock.calls.length]).toEqual([reads, submits]);
      attempt += 1;
    }
    expect(mockHoldRelease).toHaveBeenCalledTimes(4);
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('hides Speed up offline and keeps the confirmation off while offline', async () => {
    await renderPage();
    offline(true);
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    offline(false);
    await openReview();
    offline(true);
    expect(screen.getByText(SPEED_UP_OFFLINE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeDisabled();
  });

  it('names the reason instead of the button where it helps, and nothing for a confirmed transaction', async () => {
    mockReceiveAccount.mockResolvedValue(
      account([outRow()], [payment({ speedUp: { possible: false, reason: 'PaymentSpentOnward' } })]),
    );
    await renderPage();
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-reason')).toHaveTextContent(PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD);

    mockReceiveAccount.mockResolvedValue(
      account(
        [outRow(P, true)],
        [payment({ status: 'confirmed', speedUp: { possible: false, reason: 'PaymentSpentOnward' } })],
      ),
    );
    await renderPage();
    expect(screen.getAllByTestId('passkey-speed-up-reason')).toHaveLength(1);
  });

  it('names why a payment cannot be sped up at all, only on an unconfirmed row that is no replacement', async () => {
    const reason = (code: string) => ({ possible: false, reason: code });
    // A payment that is not broadcast or has too many versions (SpeedUpNotPossible).
    mockReceiveAccount.mockResolvedValue(account([outRow()], [payment({ speedUp: reason('SpeedUpNotPossible') })]));
    let page = await renderPage();
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-reason')).toHaveTextContent(PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE);
    page.unmount();

    // An unconfirmed outgoing transaction this app did not send: a history row without an outgoing row.
    mockReceiveAccount.mockResolvedValue(account([{ ...outRow(), speedUp: reason('PaymentNotFound') }], []));
    page = await renderPage();
    expect(screen.getByTestId('passkey-speed-up-reason')).toHaveTextContent(PASSKEY_ERROR_SPEED_UP_NOT_FOUND);
    page.unmount();

    // The same reasons on a confirmed row and a cancelling replacement show nothing.
    const C = 'e'.repeat(64);
    const cancelRow = payment({
      txid: C,
      replacesTxid: P,
      replacementKind: 'cancel',
      cancellable: false,
      currentTxid: C,
      speedUp: reason('SpeedUpNotPossible'),
    });
    const childRow = payment({
      txid: CHILD,
      parentTxid: PARENT,
      currentTxid: CHILD,
      speedUp: reason('SpeedUpNotPossible'),
    });
    for (const [id, answer] of [
      [P, account([{ ...outRow(P, true), speedUp: reason('PaymentNotFound') }], [])],
      [P, account([outRow(P, true)], [payment({ status: 'confirmed', speedUp: reason('SpeedUpNotPossible') })])],
      [C, account([outRow(C)], [payment({ cancellable: false }), cancelRow])],
    ] as const) {
      mockReceiveAccount.mockResolvedValue(answer);
      page = await renderPage(id);
      expect(screen.queryByTestId('passkey-speed-up-reason')).not.toBeInTheDocument();
      page.unmount();
    }
    // A child of this wallet is a payment wallet-api sends and speeds up like any other: its reason is named.
    mockReceiveAccount.mockResolvedValue(account([outRow(CHILD)], [childRow]));
    page = await renderPage(CHILD);
    expect(screen.getByTestId('passkey-speed-up-reason')).toHaveTextContent(PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE);
    page.unmount();
  });

  // wallet-api develop (since DFXswiss/wallet-api#204) answers AncestryUnknown on an incoming history row (retryable)
  // while the fee of the transaction or the fee or chain of an unconfirmed ancestor is not stored yet; a reason this app
  // does not know shows
  // the general sentence. Never neither button nor sentence.
  it.each([
    ['AncestryUnknown', PASSKEY_ERROR_SPEED_UP_ANCESTRY],
    ['ParentReplaced', PASSKEY_ERROR_SPEED_UP_SENDER_REPLACED],
    ['OutputAlreadySpent', PASSKEY_ERROR_SPEED_UP_ALREADY_SPENT],
    // Since DFXswiss/wallet-api#204: the unconfirmed ancestors exceed the limits even for the smallest child.
    ['TooManyUnconfirmedAncestors', PASSKEY_ERROR_SPEED_UP_CHAIN],
    ['AReasonOfALaterWalletApi', PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE],
  ])('names the reason %s of an incoming row instead of the button', async (reason, text) => {
    const incoming = {
      txid: PARENT,
      confirmed: false,
      height: null,
      time: null,
      netAmount: 60_000,
      fee: null,
      direction: 'incoming',
      speedUp: { possible: false, reason },
    };
    mockReceiveAccount.mockResolvedValue(account([incoming], []));
    const page = await renderPage(PARENT);
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-reason')).toHaveTextContent(text);
    page.unmount();
    // With wallet-api's switch off the row shows nothing of the speed-up.
    mockGetConfig.mockResolvedValue(speedUpConfig({ bitcoinSpeedUp: false }));
    await renderPage(PARENT);
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-reason')).not.toBeInTheDocument();
  });

  it('offers Speed up again only from the answer read after the review closed', async () => {
    await renderPage();
    await openReview();
    let answer: (value: unknown) => void = () => undefined;
    mockReceiveAccount.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_KEEP }));
    await settle();
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    // The answer of before the review may be old: no button until the new one is in.
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    await act(async () => answer(account([outRow()], [payment()])));
    await settle();
    expect(screen.getByRole('button', { name: SPEED_UP })).toBeInTheDocument();
  });

  it('never offers Speed up on the page of a cancelling replacement; a child offers it where wallet-api does', async () => {
    const C = 'e'.repeat(64);
    const cancelRow = payment({
      txid: C,
      replacesTxid: P,
      replacementKind: 'cancel',
      cancellable: false,
      currentTxid: C,
      speedUp: { possible: true },
    });
    mockReceiveAccount.mockResolvedValue(account([outRow(C)], [payment({ status: 'replaced' }), cancelRow]));
    const cancelPage = await renderPage(C);
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    cancelPage.unmount();

    const childRow = payment({ txid: CHILD, parentTxid: PARENT, currentTxid: CHILD, speedUp: { possible: true } });
    mockReceiveAccount.mockResolvedValue(account([outRow(CHILD)], [childRow]));
    await renderPage(CHILD);
    // wallet-api offers speed-up and cancel for a broadcast child like for any payment; the page shows both.
    expect(screen.getByRole('button', { name: SPEED_UP })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: CANCEL_PAYMENT })).toBeInTheDocument();
  });

  it('offers no speed-up while a cancellation is on its way or done', async () => {
    // wallet-api's row says possible on purpose: the page itself never offers a speed-up next to a cancellation.
    for (const state of ['pending', 'cancelled'] as const) {
      const cancelling = payment({
        cancellable: false,
        cancellation: { txid: 'e'.repeat(64), state, fee: 392, refund: 99_608, reason: null },
        speedUp: { possible: true },
      });
      mockReceiveAccount.mockResolvedValue(account([outRow()], [cancelling, faster({ status: 'replaced' })]));
      const view = await renderPage();
      expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-speed-up-state')).not.toBeInTheDocument();
      expect(screen.getByTestId('passkey-cancellation')).toBeInTheDocument();
      view.unmount();
    }
  });

  it('never offers an incoming speed-up (a child) for an outgoing row, whatever wallet-api says of it', async () => {
    // An outgoing chain row without its outbox row (sent elsewhere): a child would pay for the wallet's own payment.
    mockReceiveAccount.mockResolvedValue(account([{ ...outRow(), speedUp: { possible: true } }], []));
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    expect(mockPrepareSpeedUp).not.toHaveBeenCalled();
    // The same row answered as incoming is offered: the guard is the direction.
    mockReceiveAccount.mockResolvedValue(
      account([{ ...outRow(), direction: 'incoming', netAmount: 40_000, speedUp: { possible: true } }], []),
    );
    const incoming = await renderPage();
    expect(screen.getByRole('button', { name: SPEED_UP })).toBeInTheDocument();
    incoming.unmount();
  });
});

// The review's contract with its page, read from the callbacks themselves: the page re-reads wallet-api's answer on
// `onRefused`, ends the review with a sentence on `onEnded` and notes the sent speed-up on `onSent`. A page test cannot
// tell these apart after the page is gone (nothing renders any more) or where `onEnded` re-reads anyway, so the review
// is rendered here on its own, with the send the page hands it.
describe('the guards of the page around the review', () => {
  it('reads wallet-api again after a sent speed-up and shows what it answers then', async () => {
    await renderPage();
    await openReview();
    // wallet-api's answer after the submit: the faster version on its way.
    mockReceiveAccount.mockResolvedValue(
      account(
        [outRow(S, false, 1_410)],
        [payment({ currentTxid: S, cancellable: true, speedUp: { possible: true } }), faster()],
      ),
    );
    const reads = mockReceiveAccount.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByText(SPEED_UP_SENT)).toBeInTheDocument();
    expect(mockReceiveAccount.mock.calls.length).toBeGreaterThan(reads);
    expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(SPEED_UP_TEXTS.pending);
  });

  it('reads wallet-api again after an ended review and offers only what it answers then', async () => {
    await renderPage();
    await openReview();
    mockReceiveAccount.mockResolvedValue(
      account([outRow()], [payment({ speedUp: { possible: false, reason: 'PaymentSpentOnward' } })]),
    );
    mockPrepareSpeedUp.mockRejectedValueOnce(routeRefusal('TooManyAddresses'));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(
      'The service cannot follow more addresses for this wallet right now. Please try again later.',
    );
    expect(screen.getByTestId('passkey-speed-up-reason')).toHaveTextContent(PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD);
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
  });

  it('keeps the page when a stale refusal ends the review and the read after it fails', async () => {
    // A refusal that says the shown state is old reads wallet-api at once in the background (onRefused): a failure of
    // that read keeps the page with the refusal's sentence instead of replacing it by the load error.
    mockPrepareSpeedUp.mockRejectedValueOnce(routeRefusal('PaymentAlreadyConfirmed'));
    await renderPage();
    // The review's own read of the account answers; the page's read after the refusal fails.
    mockReceiveAccount.mockRejectedValue(new Error('offline'));
    mockReceiveAccount.mockResolvedValueOnce(account([outRow()], [payment()]));
    await openReview();
    await settle();
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(PASSKEY_ERROR_SPEED_UP_CONFIRMED);
    expect(screen.queryByText(TX_LOAD_ERROR)).not.toBeInTheDocument();
  });

  it('offers no Speed up while the review of Cancel payment is open', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_PAYMENT }));
    await settle();
    expect(screen.getByTestId('passkey-cancel-payment')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
  });

  it("speeds up the payment from its faster version's page, never the faster version itself", async () => {
    mockReceiveAccount.mockResolvedValue(account([outRow(S, false, 1_410)], [payment({ currentTxid: S }), faster()]));
    await renderPage(S);
    await openReview();
    expect(mockPrepareSpeedUp).toHaveBeenCalledWith({ direction: 'outgoing', txid: P }, expect.anything());
    expect(mockPrepareSpeedUp).not.toHaveBeenCalledWith({ direction: 'outgoing', txid: S }, expect.anything());
  });

  // wallet-api puts no reason on a row that names the payment (SpeedUpSendsEverything comes only from a prepare): a
  // sale's row reads its reason as every payment's.
  it('names the reason of a sale as the reason of any payment', async () => {
    mockReceiveAccount.mockResolvedValue(
      account(
        [{ ...outRow(), sale: SALE_ROW }],
        [payment({ sale: SALE_ROW, speedUp: { possible: false, reason: 'PaymentSpentOnward' } })],
      ),
    );
    await renderPage();
    expect(screen.getByTestId('passkey-speed-up-reason')).toHaveTextContent(PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD);
  });
});

describe('the page: guards of its reads, its pairs and its offers', () => {
  const X9 = '9'.repeat(64);
  const T7 = '7'.repeat(64);
  const cancel = (state: 'pending' | 'failed') => ({ txid: X9, state, fee: 2_000, refund: 56_336, reason: null });
  const cancelRow = payment({
    txid: X9,
    prepareId: 'prep-x',
    fee: 2_000,
    createdAt: '2026-12-15T00:04:00.000Z',
    destination: OWN,
    amount: 56_336,
    replacesTxid: P,
    replacementKind: 'cancel',
    currentTxid: X9,
    cancellable: false,
    speedUp: { possible: false, reason: 'SpeedUpNotPossible' },
  });
  const waiting = { cancellable: false, speedUp: { possible: false, reason: 'CancelPending' } };
  const chain = (txid: string, height: number | null, fee: number, direction = 'self') => ({
    txid,
    confirmed: height !== null,
    height,
    time: height === null ? null : 1_765_756_800,
    netAmount: -fee,
    fee,
    direction,
  });

  it("reads a payment never sped up as before, also while another payment's faster version is in the answer", async () => {
    // The cancellation of P is in a block while the outbox still says it waits: before the speed-up the outbox decides
    // (Cancelling…), and only a payment with a faster version of its own follows the chain row.
    const B = '5'.repeat(64);
    const S5 = '6'.repeat(64);
    mockReceiveAccount.mockResolvedValue(
      account(
        [chain(X9, 121, 2_000)],
        [
          payment({ cancellation: cancel('pending'), ...waiting }),
          cancelRow,
          payment({ txid: B, currentTxid: S5 }),
          faster({ txid: S5, replacesTxid: B, currentTxid: S5 }),
        ],
      ),
    );
    await renderPage();
    expect(screen.getByTestId('passkey-cancellation')).toHaveTextContent(CANCELLATION_TEXTS.pending);
  });

  it('puts the live faster version first while a cancellation waits, not an older one the outbox still lists', async () => {
    mockReceiveAccount.mockResolvedValue(
      account(
        [chain(X9, null, 2_000)],
        [
          payment({ currentTxid: T7, cancellation: cancel('pending'), ...waiting }),
          faster(),
          faster({ txid: T7, prepareId: 'prep-t', fee: 2_820, createdAt: '2026-12-15T00:02:00.000Z', currentTxid: T7 }),
          cancelRow,
        ],
      ),
    );
    await renderPage();
    const first = within(screen.getByTestId('passkey-cancel-txs')).getByTestId('passkey-tx-original');
    expect(first).toHaveTextContent(T7);
    expect(first).toHaveTextContent('0.0000282 BTC');
  });

  it("keeps the gate's state of wallet-api's passkey confirmation when a read of the config fails", async () => {
    mockGetConfig.mockResolvedValue(speedUpConfig({ bitcoinSpeedUp: true, transactionPasskeyConfirmation: true }));
    await renderPage();
    mockGetConfig.mockRejectedValueOnce(new Error('offline'));
    await act(async () => publishLiveVersion());
    await settle();
    const load = jest.fn();
    await expect(transactionConfirmationOn('wallet-token', load)).resolves.toBe(true);
    expect(load).not.toHaveBeenCalled();
    forgetTransactionConfirmationState('wallet-token');
  });

  it('shows an incoming transaction as received, never as an unrelated payment of the answer', async () => {
    const incoming = {
      ...chain(PARENT, null, 0, 'incoming'),
      netAmount: 60_000,
      fee: null,
      speedUp: { possible: true },
    };
    mockReceiveAccount.mockResolvedValue(account([incoming, outRow()], [payment()]));
    await renderPage(PARENT);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Received Bitcoin');
    expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: SPEED_UP })).toBeInTheDocument();
  });

  it('counts the answer of a reload that a live read replaced for nothing, also when it arrives late', async () => {
    await renderPage();
    await openReview();
    let answerReload: (value: unknown) => void = () => undefined;
    mockReceiveAccount.mockReturnValueOnce(new Promise((resolve) => (answerReload = resolve)));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_KEEP }));
    await settle();
    mockReceiveAccount.mockRejectedValueOnce(new Error('offline'));
    await act(async () => publishLiveVersion());
    await settle();
    await act(async () => answerReload(account([outRow()], [payment()])));
    await settle();
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();
  });

  it('reads on an event while the outbox says the cancellation of a payment never sped up waits, after its chain row is in a block', async () => {
    mockReceiveAccount.mockResolvedValue(
      account([outRow(P, true)], [payment({ cancellation: cancel('pending'), ...waiting }), cancelRow]),
    );
    await renderPage();
    const reads = mockReceiveAccount.mock.calls.length;
    await act(async () => publishLiveVersion());
    await settle();
    expect(mockReceiveAccount.mock.calls.length).toBeGreaterThan(reads);
  });

  // How the review ends: Keep, a sent speed-up, or a refusal that ends it.
  const endings = [
    ['Keep as it is', SPEED_UP_KEEP, false],
    ['a sent speed-up', SPEED_UP_CONFIRM, false],
    ['an ended review', SPEED_UP_CONFIRM, true],
  ] as const;

  it.each(endings)('moves the focus to Cancel payment after %s', async (_case, button, ends) => {
    await renderPage();
    await openReview();
    if (ends) mockPrepareSpeedUp.mockRejectedValueOnce(routeRefusal('TooManyAddresses'));
    fireEvent.click(screen.getByRole('button', { name: button }));
    await settle();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: CANCEL_PAYMENT }));
  });

  it.each(endings)('reads wallet-api again after every review that ends with %s', async (_case, button, ends) => {
    await renderPage();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const reads = mockReceiveAccount.mock.calls.length;
      await openReview();
      if (ends) mockPrepareSpeedUp.mockRejectedValueOnce(routeRefusal('TooManyAddresses'));
      fireEvent.click(screen.getByRole('button', { name: button }));
      await settle();
      // The review's own read of the account, and the page's read after the review.
      expect(mockReceiveAccount.mock.calls.length).toBe(reads + 2);
    }
  });
});

describe('the guards of the review: its opening read, the text of its field, rates off the 0.1 grid', () => {
  // A refusal that only asks to wait, as wallet-api sends it (`retryable: true`).
  const waitAnswer = () =>
    stateRefusal(
      new ApiException(503, 'FeeEstimatesStale', 'FeeEstimatesStale', undefined, true, undefined, 'Wait.'),
      ROUTE_REFUSALS.FeeEstimatesStale.state,
    );

  it('ends the review with the wait sentence when its opening read of the fees is asked to wait (no rate asked yet)', async () => {
    await renderPage();
    mockFees.mockRejectedValueOnce(waitAnswer());
    await openReview();
    expect(mockPrepareSpeedUp).not.toHaveBeenCalled();
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(PASSKEY_ERROR_SYNCING);
  });

  it('keeps the text of the field as typed, a number without its leading zeros, in the figures and the rate step', async () => {
    mockPrepareSpeedUp.mockResolvedValue(prepared({ live: LIVE_ONE_COIN }));
    await renderPage();
    await openReview();
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '012' } });
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('12');
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ rate: 12, live: LIVE_ONE_COIN }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(screen.getByText(SPEED_UP_RATE_FUNDS.replace('{{rate}}', '12'))).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '007,5' } });
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('7,5');
  });

  it('prepares the suggested rate on the 0.1 grid when the fast estimate is off it', async () => {
    // An estimate wallet-api never answers (it stores its rates on the 0.1 grid, `roundUpRate`): the review's defensive
    // rounding, up to the next step.
    mockFees.mockResolvedValue({ rates: { fast: 10.04, normal: 5, slow: 1 }, custom: feesOf().custom });
    mockPrepareSpeedUp.mockResolvedValue(prepared({ rate: 10.1 }));
    await renderPage();
    await openReview();
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 10.1 }),
    );
  });

  it('takes a `min` off the 0.1 grid as the next step up: to offer in the field, to name, to prepare at', async () => {
    await renderPage();
    await openReview();
    // wallet-api names every `min` on the 0.1 grid; one off it is the review's defensive handling. Applied by hand and
    // refused with min 2.15: the field offers 2.2, the sentence names it, and Apply prepares at it.
    const offGrid = (min: number) => deliberateRefusal(refusal(422, 'FeeRateTooLow', { min }), 'a `min` off the grid');
    mockPrepareSpeedUp.mockRejectedValueOnce(offGrid(2.15)).mockResolvedValueOnce(prepared({ rate: 2.2 }, 'su-2'));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('2.2');
    expect(
      screen.getByText('At 2 sat/vB this speed-up is not possible. The next fee rate to try is 2.2 sat/vB.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 2.2 }),
    );
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('2.2');
    // Refused at 20 (another device sped P up to 29.9 sat/vB, 4,215 sat), then at 30, applied, with min 30.05: the
    // field offers 30.1 and the sentence names it.
    mockPrepareSpeedUp
      .mockRejectedValueOnce(refusedAt({ rate: 20, live: liveAt(4_215) }))
      .mockRejectedValueOnce(offGrid(30.05));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('30');
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('30.1');
    expect(
      screen.getByText('At 30 sat/vB this speed-up is not possible. The next fee rate to try is 30.1 sat/vB.'),
    ).toBeInTheDocument();
  });

  it('names the next step of a `min` off the grid above the highest rate', async () => {
    // wallet-api names every `min` on the 0.1 grid: the review's defensive handling of one off it.
    mockPrepareSpeedUp.mockRejectedValueOnce(
      deliberateRefusal(refusal(422, 'FeeRateTooLow', { min: 50.05 }), 'a `min` off the grid'),
    );
    await renderPage();
    await openReview();
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(
      'At 10 sat/vB this speed-up is not possible, and the next fee rate to try, 50.1 sat/vB, is above 50 sat/vB, the highest fee rate offered here.',
    );
  });

  it('compares the replaced version, also a child’s parent, and figures that tell the directions apart, before it signs', () => {
    const child = (parentTxid: string) =>
      ({ ...preparedChild(), prepare: { ...preparedChild().prepare, parentTxid } }) as never;
    expect(sameSpeedUp(child(PARENT), child(PARENT))).toBe(true);
    expect(sameSpeedUp(child(PARENT), child(S))).toBe(false);
    // Another direction never shows the same figures (only a payment's speed-up shows its amount and recipient), so
    // the comparison of the figures alone tells the directions apart.
    const outgoing = prepared() as never;
    const asIncoming = { ...prepared(), direction: 'incoming' } as never;
    expect(shownFigures(outgoing, undefined)).not.toEqual(shownFigures(asIncoming, undefined));
    expect(sameSpeedUp(outgoing, asIncoming)).toBe(false);
  });

  it('shows no sentence of an earlier answer while it prepares anew', async () => {
    mockPrepareSpeedUp.mockResolvedValue(prepared({ live: LIVE_ONE_COIN }));
    await renderPage();
    await openReview();
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ rate: 20, live: LIVE_ONE_COIN }));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(screen.getByText(SPEED_UP_RATE_FUNDS.replace('{{rate}}', '20'))).toBeInTheDocument();
    mockPrepareSpeedUp.mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(screen.getByText(SPEED_UP_PREPARING)).toBeInTheDocument();
    expect(screen.queryByText(SPEED_UP_RATE_FUNDS.replace('{{rate}}', '20'))).not.toBeInTheDocument();
  });

  it('shows no sentence of the review while the speed-up is being sent', async () => {
    await renderPage();
    await openReview();
    // The confirmation's own prepare answers other figures (P's live version moved to 846 sat from another device, as in
    // «shows the new figures again instead of signing when the second prepare differs»): the review prepares once more
    // and shows them with SPEED_UP_CHANGED; that sentence is gone while the confirmed speed-up is being sent.
    mockPrepareSpeedUp
      .mockResolvedValueOnce(prepared({ rate: 10, live: liveAt(846) }, 'su-2'))
      .mockResolvedValueOnce(prepared({ rate: 10, live: liveAt(846) }, 'su-3'));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByText(SPEED_UP_CHANGED)).toBeInTheDocument();
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({ rate: 10, live: liveAt(846) }, 'su-4'));
    mockSign.mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByText(SPEED_UP_SENDING)).toBeInTheDocument();
    expect(screen.queryByText(SPEED_UP_CHANGED)).not.toBeInTheDocument();
  });

  it('asks no second time at the rate a FeeRateTooLow names when that is the rate just asked', async () => {
    await renderPage();
    await openReview();
    // wallet-api's `min` is always above the rate asked: the review's defensive handling of one equal to it.
    mockPrepareSpeedUp.mockRejectedValueOnce(
      deliberateRefusal(refusal(422, 'FeeRateTooLow', { min: 20 }), 'a `min` equal to the rate asked'),
    );
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: SPEED_UP_CONFIRM })).not.toBeInTheDocument();
  });

  it('moves the focus to Speed up after a closed review when Cancel payment is not offered', async () => {
    mockReceiveAccount.mockResolvedValue(account([outRow()], [payment({ cancellable: false })]));
    await renderPage();
    expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();
    await openReview();
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_KEEP }));
    await settle();
    expect(screen.getByRole('button', { name: SPEED_UP })).toHaveFocus();
  });

  it('takes the end of a speed-up away when Cancel payment is pressed', async () => {
    await renderPage();
    mockPrepareSpeedUp.mockRejectedValueOnce(routeRefusal('TooManyAddresses'));
    await openReview();
    expect(screen.getByTestId('passkey-speed-up-end')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: CANCEL_PAYMENT }));
    await settle();
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
  });

  // wallet-api answers the submit before the node does (202): the refusal comes with a later answer.
  it.each([
    ['rejected', SPEED_UP_TEXTS.failed],
    ['failed', SPEED_UP_TEXTS.notSent],
  ] as const)('takes the sentence of a sent speed-up away once wallet-api names it %s', async (status, text) => {
    await renderPage();
    await openReview();
    mockReceiveAccount.mockResolvedValue(account([outRow()], [payment(), faster({ status: 'queued' })]));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByText(SPEED_UP_SENT)).toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(SPEED_UP_TEXTS.pending);

    mockReceiveAccount.mockResolvedValue(account([outRow()], [payment(), faster({ status })]));
    await act(async () => publishLiveVersion());
    await settle();
    expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(text);
    expect(screen.queryByText(SPEED_UP_SENT)).not.toBeInTheDocument();
  });

  it('keeps the sentence of a new speed-up next to an earlier refused one until its own answer is read', async () => {
    mockReceiveAccount.mockResolvedValue(account([outRow()], [payment(), faster({ status: 'rejected' })]));
    await renderPage();
    await openReview();
    let reloaded: (value: unknown) => void = () => undefined;
    mockReceiveAccount.mockReturnValue(new Promise((done) => (reloaded = done)));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByText(SPEED_UP_SENT)).toBeInTheDocument();
    await act(async () =>
      reloaded(
        account(
          [outRow()],
          [
            payment(),
            faster({ status: 'rejected' }),
            faster({ txid: '9'.repeat(64), status: 'queued', createdAt: '2026-12-15T00:02:00.000Z' }),
          ],
        ),
      ),
    );
    await settle();
    expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(SPEED_UP_TEXTS.pending);
    expect(screen.getByText(SPEED_UP_SENT)).toBeInTheDocument();
  });

  it('takes the sentence of a sent speed-up away when Speed up is pressed again', async () => {
    await renderPage();
    await openReview();
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByText(SPEED_UP_SENT)).toBeInTheDocument();
    await openReview();
    expect(screen.getByTestId('passkey-speed-up')).toBeInTheDocument();
    expect(screen.queryByText(SPEED_UP_SENT)).not.toBeInTheDocument();
  });

  it('classifies only codes of its own table, never a property every object has', () => {
    for (const code of ['toString', 'constructor', 'hasOwnProperty']) {
      expect(rateRefusal({ code }, 'outgoing', '7')).toBeUndefined();
    }
  });
});

describe('the guards of the review', () => {
  // The review's high-fee prepare at 40 sat/vB (both reasons of a high fee) and one at 45.
  const high = (rate: number, prepareId: string) => prepared({ rate }, prepareId);

  async function applyRate(rate: number, answer: unknown): Promise<void> {
    mockPrepareSpeedUp.mockResolvedValueOnce(answer);
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: String(rate) } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
  }

  it('asks again for the high fee after every new prepare: a tick at one rate never confirms another', async () => {
    await renderPage();
    await openReview();
    await applyRate(40, high(40, 'su-2'));
    fireEvent.click(screen.getByRole('checkbox', { name: HIGH_FEE_CONFIRM }));
    expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeEnabled();
    await applyRate(45, high(45, 'su-3'));
    expect(screen.getByRole('checkbox', { name: HIGH_FEE_CONFIRM })).not.toBeChecked();
    expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeDisabled();
  });

  // The review signs with the keys of the open wallet: once the wallet locks while it is open (no open wallet, no keys),
  // the review is gone, and nothing is prepared again.
  it('closes the review when the wallet locks while it is open', async () => {
    await renderPage();
    await openReview();
    expect(screen.getByTestId('passkey-speed-up')).toBeInTheDocument();
    const prepares = mockPrepareSpeedUp.mock.calls.length;
    act(() => setOpenPasskey(undefined));
    await settle();
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(prepares);
  });

  // The hint belongs to the incoming review only: a prepared faster version of a payment and a refusal of a later rate
  // leave the review of a payment without it.
  it('never shows the incoming hint in the review of a payment, also after a prepared speed-up and a refused rate', async () => {
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ live: LIVE_CHANGE_ONLY }));
    await renderPage();
    await openReview();
    const review = screen.getByTestId('passkey-speed-up');
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({ rate: 5, live: LIVE_CHANGE_ONLY }, 'su-2'));
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '5' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    expect(within(review).getByText(SPEED_UP_TOTAL_FEE)).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-hint')).not.toBeInTheDocument();
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ live: LIVE_CHANGE_ONLY }));
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '10' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    expect(within(review).getByText(SPEED_UP_RATE_FUNDS.replace('{{rate}}', '10'))).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-hint')).not.toBeInTheDocument();
  });

  it('locks the rate field, Apply and the high-fee tick while the speed-up is sent', async () => {
    await renderPage();
    await openReview();
    await applyRate(40, high(40, 'su-2'));
    fireEvent.click(screen.getByRole('checkbox', { name: HIGH_FEE_CONFIRM }));
    mockPrepareSpeedUp.mockResolvedValueOnce(high(40, 'su-3'));
    mockSign.mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByText(SPEED_UP_SENDING)).toBeInTheDocument();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: HIGH_FEE_CONFIRM })).toBeDisabled();
  });

  it('judges a high fee by the new total network fee, not by the additional fee', async () => {
    await renderPage();
    await openReview();
    // 4,935 sat in all is more than a tenth of the 40,000 sat paid; only 35 sat of it is new (a faster version that
    // pays 4,900 sat is live).
    await applyRate(35, prepared({ rate: 35, live: liveAt(4_900) }, 'su-2'));
    expect(screen.getByTestId('passkey-speed-up-high-fee')).toHaveTextContent(
      'The network fee is more than a tenth of the amount.',
    );
  });

  it("compares wallet-api's values in the display currency before signing", async () => {
    flags.walletFiatValues = true;
    flags.walletDataCentral = true;
    mockWalletSettings.mockResolvedValue({ currency: 'CHF' });
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared(fiatPair('29.01', '1.02')));
    await renderPage();
    await openReview();
    expect(screen.getByText(SPEED_UP_TOTAL_FEE).nextSibling).toHaveTextContent('1.02');
    // The value in the display currency stands on its own line below the amount in BTC, in smaller grey type.
    const fee = screen.getByText(SPEED_UP_TOTAL_FEE).nextSibling as HTMLElement;
    const value = within(fee).getByText(/1\.02/);
    expect(value.tagName).toBe('SPAN');
    expect(value).toHaveClass('block', 'text-sm', 'font-normal', 'text-dfxGray-800');
    expect(fee.firstChild?.textContent).toBe('0.0000141 BTC');
    // Values at the real price: no hint of a test value.
    expect(screen.queryByText(TEST_VALUE_HINT)).not.toBeInTheDocument();
    // The confirmation's prepare has the same sats, but no value of the fee that fits them any more.
    mockPrepareSpeedUp
      .mockResolvedValueOnce(prepared(fiatPair('29.01', '9.99'), 'su-2'))
      .mockResolvedValueOnce(prepared(fiatPair('29.01', '9.99'), 'su-3'));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(mockSign).not.toHaveBeenCalled();
    expect(screen.getByText(SPEED_UP_CHANGED)).toBeInTheDocument();
  });

  // wallet-api marks values at a test price (`testValue`): the review says so below the figures, in a line of its own.
  it('names a test value below the figures', async () => {
    flags.walletFiatValues = true;
    flags.walletDataCentral = true;
    mockWalletSettings.mockResolvedValue({ currency: 'CHF' });
    mockPrepareSpeedUp.mockResolvedValueOnce(
      prepared({ fiat: { chf: { amount: '29.01', fee: '1.02' }, testValue: true } }),
    );
    await renderPage();
    await openReview();
    const hint = screen.getByText(TEST_VALUE_HINT);
    expect([hint.tagName, hint.className]).toEqual(['P', 'pt-1 text-sm text-dfxGray-800']);
  });

  // wallet-api marks values computed from a price that is not current (`stale` of the oldest price, DFXswiss/app#2106):
  // the review marks each shown value as the send review does, and a change of that mark is shown again before signing.
  describe('a value whose price is not current', () => {
    const STALE_ID = 'passkey-speed-up-fiat-stale';
    const chf = (marks: Record<string, unknown>, amount = '29.01', fee = '1.02') => ({
      fiat: { chf: { amount, fee }, sourceTime: 't', ...marks },
    });

    function showCurrency(): void {
      flags.walletFiatValues = true;
      flags.walletDataCentral = true;
      mockWalletSettings.mockResolvedValue({ currency: 'CHF' });
    }

    // The incoming payment PARENT, unconfirmed, whose page offers Speed up (a child).
    function incomingAccount(): void {
      mockReceiveAccount.mockResolvedValue(
        account(
          [
            {
              txid: PARENT,
              confirmed: false,
              height: null,
              time: null,
              netAmount: 60_000,
              fee: null,
              direction: 'incoming',
              speedUp: { possible: true },
            },
          ],
          [],
        ),
      );
    }

    // The review of a payment (fee and amount carry a value) or of an incoming payment (the fee carries one; the child's
    // output of 57,631 sat and its fee of 2,369 sat at 41.80 and 1.72).
    async function openWith(direction: 'outgoing' | 'incoming', marks: Record<string, unknown>) {
      if (direction === 'incoming') {
        incomingAccount();
        mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild(chf(marks, '41.80', '1.72')));
        await renderPage(PARENT);
      } else {
        mockPrepareSpeedUp.mockResolvedValueOnce(prepared(chf(marks)));
        await renderPage();
      }
      await openReview();
      return screen.getByTestId('passkey-speed-up');
    }

    it.each([
      ['outgoing', [SPEED_UP_TOTAL_FEE, SPEED_UP_AMOUNT]],
      ['incoming', [SPEED_UP_TOTAL_FEE]],
    ] as const)(
      'marks each value of a %s review, next to the value, as the send review does',
      async (direction, labels) => {
        showCurrency();
        const review = await openWith(direction, { stale: true });
        const marks = within(review).getAllByTestId(STALE_ID);
        expect(marks).toHaveLength(labels.length);
        labels.forEach((label, index) => {
          const term = within(review).getByText(label);
          const value = term.nextSibling as HTMLElement;
          const mark = marks[index];
          // A line of its own under the row's values (the value in BTC and in the display currency), across the whole
          // row, in the small grey type of the value in the display currency.
          expect(value).toHaveTextContent(/≈/);
          expect(value.nextSibling).toBe(mark);
          expect(mark.parentElement).toBe(term.parentElement);
          expect(mark).toHaveTextContent(PRICES_NOT_CURRENT);
          expect([mark.tagName, mark.className]).toEqual([
            'DD',
            'basis-full whitespace-normal text-right text-sm font-normal text-dfxGray-800',
          ]);
          // The sentence wraps: neither the mark nor anything around it keeps it on one line.
          expect(mark.closest('.whitespace-nowrap')).toBeNull();
          // The row wraps the mark onto its own line, and the label takes the room beside the value.
          expect(term.parentElement).toHaveClass('flex', 'flex-wrap', 'gap-x-3');
          expect(term.parentElement).not.toHaveClass('gap-3');
          expect(term).toHaveClass('min-w-[8rem]', 'flex-1');
        });
        // The rows without a value of wallet-api carry no mark, in the same row markup.
        const additional = within(review).getByText(SPEED_UP_ADDITIONAL_FEE);
        expect(within(additional.parentElement as HTMLElement).queryByTestId(STALE_ID)).toBeNull();
        expect(additional.parentElement).toHaveClass('flex', 'flex-wrap', 'gap-x-3');
        expect(additional.parentElement).not.toHaveClass('gap-3');
        expect(additional).toHaveClass('min-w-[8rem]', 'flex-1');
      },
    );

    it.each([
      ['with', { stale: true }],
      ['without', { stale: false }],
    ] as const)(
      'keeps every amount whole on the right, on a line of its own where the label needs its room (%s the mark), while an address breaks anywhere',
      async (_case, marks) => {
        showCurrency();
        const review = await openWith('outgoing', marks);
        for (const label of [
          SPEED_UP_CURRENT_RATE,
          SPEED_UP_NEW_RATE,
          SPEED_UP_ADDITIONAL_FEE,
          SPEED_UP_TOTAL_FEE,
          SPEED_UP_AMOUNT,
          SPEED_UP_REMAINING,
        ]) {
          const term = within(review).getByText(label);
          const value = term.nextSibling as HTMLElement;
          expect(term.parentElement).toHaveClass('flex', 'flex-wrap', 'justify-between', 'gap-x-3');
          expect(term).toHaveClass('min-w-[8rem]', 'flex-1');
          expect(value).toHaveClass('ml-auto', 'min-w-0', 'shrink-0', 'whitespace-nowrap', 'text-right');
          expect(value).not.toHaveClass('break-all');
        }
        const recipient = within(review).getByText(SPEED_UP_RECIPIENT);
        const address = recipient.nextSibling as HTMLElement;
        expect(recipient.parentElement).toHaveClass('flex', 'justify-between', 'gap-3');
        expect(recipient.parentElement).not.toHaveClass('flex-wrap');
        expect(recipient.parentElement).not.toHaveClass('gap-x-3');
        expect(recipient).not.toHaveClass('min-w-[8rem]');
        expect(recipient).not.toHaveClass('flex-1');
        expect(address).toHaveClass('min-w-0', 'break-all');
        expect(address).not.toHaveClass('shrink-0');
        expect(address).not.toHaveClass('whitespace-nowrap');
        expect(address).not.toHaveClass('ml-auto');
      },
    );

    it.each([
      ['de', de, 'Die Preise sind nicht aktuell.'],
      ['fr', fr, 'Les prix ne sont pas à jour.'],
      ['it', italian, 'I prezzi non sono aggiornati.'],
    ] as const)('marks each value with the whole sentence of %s', async (_lang, catalog, sentence) => {
      const text = (catalog as unknown as Record<string, Record<string, string>>)['screens/home'][PRICES_NOT_CURRENT];
      expect(text).toBe(sentence);
      mockCatalog = { 'screens/home': { [PRICES_NOT_CURRENT]: text } };
      try {
        showCurrency();
        for (const direction of ['outgoing', 'incoming'] as const) {
          const review = await openWith(direction, { stale: true });
          const marks = within(review).getAllByTestId(STALE_ID);
          expect(marks).toHaveLength(direction === 'outgoing' ? 2 : 1);
          for (const mark of marks) expect(mark.textContent).toBe(sentence);
          cleanup();
        }
      } finally {
        mockCatalog = undefined;
      }
    });

    it.each([
      ['outgoing', { stale: false }],
      ['outgoing', {}],
      ['incoming', { stale: false }],
      ['incoming', {}],
    ] as const)('shows no mark on a %s review whose prices are current (%o)', async (direction, marks) => {
      showCurrency();
      const review = await openWith(direction, marks);
      expect(review.textContent).toMatch(/≈/);
      expect(within(review).queryByTestId(STALE_ID)).toBeNull();
      expect(review.textContent).not.toContain(PRICES_NOT_CURRENT);
    });

    it('shows no mark where no value in the display currency is shown', async () => {
      // A pair that does not fit the checked sats shows no value, and so no mark.
      showCurrency();
      mockPrepareSpeedUp.mockResolvedValueOnce(prepared(chf({ stale: true }, '29.01', '500.00')));
      const page = await renderPage();
      await openReview();
      let review = screen.getByTestId('passkey-speed-up');
      expect(review.textContent).not.toMatch(/≈|CHF/);
      expect(within(review).queryByTestId(STALE_ID)).toBeNull();
      expect(review.textContent).not.toContain(PRICES_NOT_CURRENT);
      page.unmount();
      // The switch walletFiatValues off: no display currency, no value, no mark.
      flags.walletFiatValues = false;
      mockPrepareSpeedUp.mockResolvedValueOnce(prepared(chf({ stale: true })));
      await renderPage();
      await openReview();
      review = screen.getByTestId('passkey-speed-up');
      expect(review.textContent).not.toMatch(/≈|CHF/);
      expect(review.textContent).not.toContain(PRICES_NOT_CURRENT);
    });

    it.each([
      ['outgoing', false, true],
      ['outgoing', true, false],
      ['incoming', false, true],
      ['incoming', true, false],
    ] as const)(
      'signs nothing when only the mark changes before the confirmation (%s, stale %s to %s), and shows it again',
      async (direction, before, after) => {
        showCurrency();
        const review = await openWith(direction, { stale: before });
        expect(within(review).queryAllByTestId(STALE_ID)).toHaveLength(before ? (direction === 'outgoing' ? 2 : 1) : 0);
        // The confirmation's prepare has the same sats and values; only the mark of the price differs.
        const again = (id: string) =>
          direction === 'incoming'
            ? preparedChild(chf({ stale: after }, '41.80', '1.72'), id)
            : prepared(chf({ stale: after }), id);
        mockPrepareSpeedUp.mockResolvedValueOnce(again('su-2')).mockResolvedValueOnce(again('su-3'));
        fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
        await settle();
        expect(mockSign).not.toHaveBeenCalled();
        expect(screen.getByText(SPEED_UP_CHANGED)).toBeInTheDocument();
        // The review now shows the new mark, to be confirmed again.
        expect(within(screen.getByTestId('passkey-speed-up')).queryAllByTestId(STALE_ID)).toHaveLength(
          after ? (direction === 'outgoing' ? 2 : 1) : 0,
        );
      },
    );

    it('compares the mark of the price, and only while a value is shown', () => {
      const shown = prepared(chf({ stale: false })) as never;
      expect(sameSpeedUp(prepared(chf({ stale: true }), 'x') as never, shown, 'CHF')).toBe(false);
      expect(sameSpeedUp(prepared(chf({ stale: false }), 'x') as never, shown, 'CHF')).toBe(true);
      // No flag and `false` both show no mark: the same review.
      expect(sameSpeedUp(prepared(chf({}), 'x') as never, shown, 'CHF')).toBe(true);
      // Without a display currency no value and no mark is shown, so none is compared.
      expect(sameSpeedUp(prepared(chf({ stale: true }), 'x') as never, shown)).toBe(true);
      const child = preparedChild(chf({ stale: true }, '41.80', '1.72')) as never;
      expect(sameSpeedUp(preparedChild(chf({ stale: false }, '41.80', '1.72'), 'x') as never, child, 'CHF')).toBe(
        false,
      );
      expect(sameSpeedUp(preparedChild(chf({ stale: true }, '41.80', '1.72'), 'x') as never, child, 'CHF')).toBe(true);
    });
  });

  it('reads no display currency and shows no value of wallet-api while walletFiatValues is off', async () => {
    flags.walletFiatValues = false;
    flags.walletDataCentral = true;
    mockWalletSettings.mockResolvedValue({ currency: 'CHF' });
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared(fiatPair('29.01', '1.02')));
    await renderPage();
    await openReview();
    expect(screen.getByText(SPEED_UP_TOTAL_FEE).nextSibling?.textContent).toBe('0.0000141 BTC');
    expect(screen.getByTestId('passkey-speed-up').textContent).not.toMatch(/CHF|1\.02/);
    expect(mockWalletSettings).not.toHaveBeenCalled();
  });

  // wallet-api's refusals that say the shown state is old: the page reads its answer again, for each of them; a refusal
  // that says nothing of the state does not.
  it.each([
    ['outgoing', 'PaymentNotFound', 404],
    ['outgoing', 'PaymentAlreadyConfirmed', 409],
    ['outgoing', 'PaymentCancelled', 409],
    ['outgoing', 'CancelPending', 409],
    ['outgoing', 'PaymentSpentOnward', 409],
    ['outgoing', 'PaymentNotReplaceable', 409],
    ['outgoing', 'SpeedUpNotPossible', 409],
    ['incoming', 'ParentNotFound', 404],
    ['incoming', 'ParentConfirmed', 409],
    ['incoming', 'ParentReplaced', 409],
    ['incoming', 'OutputAlreadySpent', 409],
  ] as const)('%s, %s: reads the state of the transaction again', async (direction, code, status) => {
    const refused = routeRefusal(code);
    expect(refused.statusCode).toBe(status);
    mockPrepareSpeedUp.mockRejectedValueOnce(refused);
    const review = await renderReview({ direction, txid: direction === 'incoming' ? PARENT : P });
    expect(review.onRefused).toHaveBeenCalledTimes(1);
    expect(review.onEnded).toHaveBeenCalledTimes(1);
  });

  it('reads nothing again for a refusal that says nothing of the state', async () => {
    mockPrepareSpeedUp.mockRejectedValueOnce(routeRefusal('TooManyAddresses'));
    const review = await renderReview();
    expect(review.onRefused).not.toHaveBeenCalled();
    expect(review.onEnded).toHaveBeenCalledTimes(1);
  });
});

describe('the review: guards of its steps, its focus and its prepares', () => {
  const waitAnswer = () =>
    stateRefusal(
      new ApiException(409, 'AccountSyncPending', 'AccountSyncPending', undefined, true, undefined, 'Wait.'),
      ROUTE_REFUSALS.AccountSyncPending.state,
    );
  const title = () => screen.getByRole('heading', { name: SPEED_UP_TITLE_OUTGOING });

  it('reads no settings of wallet-api without an open session', async () => {
    flags.walletDataCentral = true;
    setOpenPasskey(undefined);
    expect(await speedUpCurrency()).toBe('CHF');
    expect(mockWalletSettings).not.toHaveBeenCalled();
  });

  it('is the review of a payment, not of a sale, unless the page names a sale', async () => {
    await renderReview();
    expect(title()).toBeInTheDocument();
    expect(screen.getByText(SPEED_UP_RECIPIENT)).toBeInTheDocument();
  });

  it('offers Keep with the sentence of a wait and its rate field, and asks again only on Apply', async () => {
    let refuseFirst: (reason: unknown) => void = () => undefined;
    mockPrepareSpeedUp
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (refuseFirst = reject)))
      .mockImplementationOnce(() => new Promise(() => undefined));
    await renderPage();
    await openReview();
    expect(screen.getByText(SPEED_UP_PREPARING)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SPEED_UP_KEEP })).not.toBeInTheDocument();
    await act(async () => refuseFirst(waitAnswer()));
    await settle();
    // wallet-api's sentence above the kept field, with Keep; no timer asks again (the test's clock is real: a pending
    // timer of the review would show as a second request after the settles below).
    const review = screen.getByTestId('passkey-speed-up');
    expect(within(review).getByText(PASSKEY_ERROR_SYNCING)).toBeInTheDocument();
    expect(within(review).getByLabelText('Fee rate (sat/vB)')).toHaveValue('10');
    expect(within(review).getByRole('button', { name: SPEED_UP_KEEP })).toBeInTheDocument();
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    // Apply asks again at the kept rate: one request for one click.
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(2);
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 10 }),
    );
    expect(screen.getByText(SPEED_UP_PREPARING)).toBeInTheDocument();
  });

  it("names at most wallet-api's 50 addresses of the account to the prepare", async () => {
    const addresses = Array.from({ length: 51 }, (_unused, index) => ({ address: `bcrt1qaddress${index}` }));
    mockReceiveAccount.mockResolvedValue({ ...account([outRow()], [payment()]), addresses });
    await renderPage();
    await openReview();
    const [, options] = mockPrepareSpeedUp.mock.calls[0] as [unknown, { addresses: string[] }];
    expect(options.addresses).toEqual(addresses.slice(0, 50).map((row) => row.address));
  });

  it('puts the focus on its heading, also after each new step, and keeps the heading out of the tab order', async () => {
    mockPrepareSpeedUp.mockResolvedValue(prepared({ live: LIVE_SMALL }));
    await renderPage();
    await openReview();
    expect(document.activeElement).toBe(title());
    expect(title()).toHaveAttribute('tabindex', '-1');
    // Apply has the focus; the new prepare's step moves it back to the heading. Other payments spent both further
    // coins meanwhile: the change alone cannot pay 10 sat/vB.
    const apply = screen.getByRole('button', { name: 'Apply' });
    apply.focus();
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ live: { ...LIVE_SMALL, coins: [] } }));
    fireEvent.click(apply);
    await settle();
    expect(document.activeElement).toBe(title());
  });

  it('puts the next rate into the field after changed figures, as for a rate the customer applied, and prepares it on Apply', async () => {
    await renderPage();
    await openReview();
    mockPrepareSpeedUp
      .mockResolvedValueOnce(prepared({ rate: 10, live: liveAt(846) }, 'su-2'))
      .mockRejectedValueOnce(refusedAt({ live: liveAt(1_670) }))
      .mockResolvedValueOnce(prepared({ rate: 12, live: liveAt(1_670) }, 'su-3'));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(mockSign).not.toHaveBeenCalled();
    // The confirmation's prepare and the one more prepare of the changed figures: none at 12 yet.
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(3);
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 10 }),
    );
    // The sentence names the rate asked and the next one to try, never a lowest rate (wallet-api develop's `min`, since
    // DFXswiss/wallet-api#204, is the next accepted rate from the one asked upward).
    expect(
      screen.getByText('At 10 sat/vB this speed-up is not possible. The next fee rate to try is 12 sat/vB.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('12');
    expect(screen.queryByRole('button', { name: SPEED_UP_CONFIRM })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(4);
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 12 }),
    );
    expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeInTheDocument();
    expect(mockSign).not.toHaveBeenCalled();
  });

  it('shows the figures without the preparing sentence, with one Keep and without a high-fee box at a usual fee', async () => {
    await renderPage();
    await openReview();
    expect(screen.queryByText(SPEED_UP_PREPARING)).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: SPEED_UP_KEEP })).toHaveLength(1);
    expect(screen.queryByTestId('passkey-speed-up-high-fee')).not.toBeInTheDocument();
    // An address may break anywhere, an amount never; a row without a value in the display currency has no second line.
    const review = within(screen.getByTestId('passkey-speed-up'));
    expect(review.getByText(SPEED_UP_RECIPIENT).nextSibling).toHaveClass('break-all');
    expect(review.getByText(SPEED_UP_AMOUNT).nextSibling).toHaveClass('whitespace-nowrap');
    expect(review.getByText(SPEED_UP_AMOUNT).nextSibling).not.toHaveClass('break-all');
    expect((review.getByText(SPEED_UP_TOTAL_FEE).nextSibling as HTMLElement).querySelector('span')).toBeNull();
  });

  it('asks to apply a typed rate in the rate step, and drops the range error once the rate is typed anew', async () => {
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ live: LIVE_CHANGE_ONLY }));
    await renderPage();
    await openReview();
    const review = screen.getByTestId('passkey-speed-up');
    expect(within(review).getByText(CUSTOM_APPLY_HINT)).toBeInTheDocument();
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '1000' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    expect(within(review).getByRole('alert')).toBeInTheDocument();
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '5' } });
    expect(within(review).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('spaces the hint of the incoming review away from the heading without figures, and below their text with them', async () => {
    const incoming = {
      txid: PARENT,
      confirmed: false,
      height: null,
      time: null,
      netAmount: 60_000,
      fee: null,
      direction: 'incoming',
      speedUp: { possible: true },
    };
    mockReceiveAccount.mockResolvedValue(account([incoming], []));
    let answer: (value: unknown) => void = () => undefined;
    mockPrepareSpeedUp.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await renderPage(PARENT);
    await openReview();
    // Before the first prepared child there is no hint (SPEED_UP_INCOMING_HINT).
    expect(screen.queryByTestId('passkey-speed-up-hint')).not.toBeInTheDocument();
    await act(async () => answer(preparedChild()));
    await settle();
    expect(screen.getByTestId('passkey-speed-up-hint')).toHaveClass('mb-3');
    expect(screen.getByTestId('passkey-speed-up-hint')).not.toHaveClass('my-3');
    // Preparing at another rate: away from the heading, without figures.
    mockPrepareSpeedUp.mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(screen.getByTestId('passkey-speed-up-hint')).toHaveClass('my-3');
  });
});

describe("the review's callbacks to its page", () => {
  const OUTGOING_TARGET: BitcoinSpeedUpTarget = { direction: 'outgoing', txid: P };
  const translate = (text: string, values?: Record<string, string | number>) =>
    text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key])));

  async function renderReview() {
    const callbacks = {
      onClose: jest.fn(),
      onSent: jest.fn(),
      onRefused: jest.fn(),
      onEnded: jest.fn(),
      onWithdrawn: jest.fn(),
      onAccount: jest.fn(() => true),
    };
    const send = (createWalletClient as unknown as () => { bitcoinSend: () => unknown })().bitcoinSend() as never;
    const view = render(
      <PasskeySpeedUp
        target={OUTGOING_TARGET}
        send={send}
        t={translate}
        locale="en-US"
        online
        switchOn
        {...callbacks}
      />,
    );
    await settle();
    return { view, ...callbacks };
  }

  const noCallback = (callbacks: { onSent: jest.Mock; onRefused: jest.Mock; onEnded: jest.Mock }) => {
    expect(callbacks.onSent).not.toHaveBeenCalled();
    expect(callbacks.onRefused).not.toHaveBeenCalled();
    expect(callbacks.onEnded).not.toHaveBeenCalled();
  };

  it('asks the page to read wallet-api again for a refusal that says its data is old, and only for such a refusal', async () => {
    mockPrepareSpeedUp.mockRejectedValueOnce(routeRefusal('PaymentAlreadyConfirmed'));
    const stale = await renderReview();
    expect(stale.onRefused).toHaveBeenCalledTimes(1);
    expect(stale.onEnded).toHaveBeenCalledWith(PASSKEY_ERROR_SPEED_UP_CONFIRMED);
    stale.view.unmount();

    mockPrepareSpeedUp.mockRejectedValueOnce(routeRefusal('PaymentUnresolved'));
    const other = await renderReview();
    expect(other.onRefused).not.toHaveBeenCalled();
    expect(other.onEnded).toHaveBeenCalledTimes(1);
    other.view.unmount();
  });

  it('tells the page nothing when its data fail or a prepare is refused after the page was left', async () => {
    let fail: (reason: unknown) => void = () => undefined;
    mockFees.mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)));
    const early = await renderReview();
    early.view.unmount();
    await act(async () => fail(new Error('late')));
    await settle();
    noCallback(early);

    let refuse: (reason: unknown) => void = () => undefined;
    mockPrepareSpeedUp.mockImplementationOnce(() => new Promise((_resolve, reject) => (refuse = reject)));
    const late = await renderReview();
    late.view.unmount();
    await act(async () => refuse(routeRefusal('PaymentAlreadyConfirmed')));
    await settle();
    noCallback(late);
  });

  it('tells the page nothing when the confirmed speed-up is sent or refused after the page was left', async () => {
    for (const outcome of ['sent', 'refused'] as const) {
      let settleSign: { resolve: (value: unknown) => void; reject: (reason: unknown) => void } = {
        resolve: () => undefined,
        reject: () => undefined,
      };
      mockSign.mockImplementationOnce(() => new Promise((resolve, reject) => (settleSign = { resolve, reject })));
      const review = await renderReview();
      mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
      await settle();
      expect(mockSign).toHaveBeenCalledTimes(1);
      review.view.unmount();
      await act(async () =>
        outcome === 'sent'
          ? settleSign.resolve({ txid: S, prepareId: 'su-2', alreadySubmitted: false })
          : settleSign.reject(refusal(409, 'PaymentAlreadyConfirmed')),
      );
      await settle();
      noCallback(review);
      mockSign.mockReset();
    }
  });

  it('tells the page nothing when Try again ends after the page was left', async () => {
    for (const outcome of ['sent', 'refused'] as const) {
      const review = await renderReview();
      mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
      mockSign.mockRejectedValueOnce(submitError('submit-unknown', prepared({}, 'su-2')));
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
      await settle();
      let settleSubmit: { resolve: (value: unknown) => void; reject: (reason: unknown) => void } = {
        resolve: () => undefined,
        reject: () => undefined,
      };
      mockSubmit.mockImplementationOnce(() => new Promise((resolve, reject) => (settleSubmit = { resolve, reject })));
      fireEvent.click(screen.getByRole('button', { name: SPEED_UP_RETRY }));
      await settle();
      expect(mockSubmit).toHaveBeenCalledTimes(1);
      review.view.unmount();
      await act(async () =>
        outcome === 'sent'
          ? settleSubmit.resolve({ txid: S })
          : settleSubmit.reject(submitError('submit-refused', prepared({}, 'su-2'), { code: 'PrepareExpired' })),
      );
      await settle();
      noCallback(review);
      mockSubmit.mockReset();
    }
  });
});

describe('the states of a speed-up on the transaction page', () => {
  it('shows a pending speed-up once, with both transactions and the fee of the faster one, from either row', async () => {
    const answer = account(
      [outRow(S, false, 1_410)],
      [payment({ currentTxid: S, speedUp: { possible: true } }), faster()],
    );
    mockReceiveAccount.mockResolvedValue(answer);
    for (const id of [P, S]) {
      const view = await renderPage(id);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(SPEEDING_UP_TITLE);
      expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(SPEED_UP_TEXTS.pending);
      const cards = screen.getByTestId('passkey-speed-up-txs');
      expect(within(cards).getByText(SPED_UP_TX)).toBeInTheDocument();
      expect(within(cards).getByTestId('passkey-tx-replacement-status')).toHaveTextContent('Unconfirmed');
      expect(screen.getAllByText('Network fee')[0].nextSibling?.textContent).toBe('0.0000141 BTC');
      expect(screen.getByTestId('passkey-tx-recipient')).toHaveTextContent(DEST);
      // Sped up once more, and cancelled, while wallet-api allows it.
      expect(screen.getByRole('button', { name: SPEED_UP })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: CANCEL_PAYMENT })).toBeInTheDocument();
      view.unmount();
    }
  });

  // Every figure and date of the page from one version: the faster one while it waits or is in a block.
  it('takes headline, fee, total, date, block height and transaction ID from the faster version', async () => {
    const pendingAnswer = account(
      [outRow(P, false)],
      [payment({ currentTxid: S, speedUp: { possible: true } }), faster()],
    );
    mockReceiveAccount.mockResolvedValue(pendingAnswer);
    let view = await renderPage(P);
    const value = (label: string) => screen.getAllByText(label)[0].nextSibling?.textContent;
    expect(screen.getAllByText('-0.0004141 BTC').length).toBeGreaterThan(0);
    expect(screen.queryByText('-0.00040282 BTC')).not.toBeInTheDocument();
    expect(value('Network fee')).toBe('0.0000141 BTC');
    expect(value('Total')).toBe('0.0004141 BTC');
    expect(value('Date')).toBe('Not yet in a block');
    expect(screen.getAllByText(S).length).toBeGreaterThan(0);
    view.unmount();

    // In a block, without a chain row in the answer: the faster version's outbox row gives date and block height.
    const confirmedAt = '2026-12-15T01:00:00.000Z';
    mockReceiveAccount.mockResolvedValue(
      account(
        [],
        [
          payment({ status: 'replaced', currentTxid: S }),
          faster({ status: 'confirmed', confirmedAt, blockHeight: 121 }),
        ],
      ),
    );
    view = await renderPage(P);
    expect(screen.getAllByText('-0.0004141 BTC').length).toBeGreaterThan(0);
    expect(value('Date')).toBe(new Date(confirmedAt).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' }));
    expect(value('Block height')).toBe('121');
    view.unmount();

    // The payment itself won: its own figures, as before.
    mockReceiveAccount.mockResolvedValue(
      account([outRow(P, true)], [payment({ status: 'confirmed' }), faster({ status: 'rejected' })]),
    );
    await renderPage(P);
    expect(screen.getAllByText('-0.00040282 BTC').length).toBeGreaterThan(0);
    expect(value('Network fee')).toBe('0.00000282 BTC');
  });

  // A cancellation of a sped-up payment competes with its live version (`currentTxid` S, still on its way): the fee of S
  // is paid if the cancellation loses, the replaced payment's in no outcome. So both pages show S's transaction ID, fee
  // and total, and S stands first next to the cancellation; P's fee is paid in no outcome.
  it('shows the live faster version while a cancellation of the sped-up payment waits, on both pages', async () => {
    const value = (label: string) => screen.getAllByText(label)[0].nextSibling?.textContent;
    mockReceiveAccount.mockResolvedValue(
      account(
        [outRow(S, false, 1_410)],
        [
          payment({
            currentTxid: S,
            cancellable: false,
            cancellation: { txid: 'c'.repeat(64), state: 'pending', fee: 2_000, refund: 56_000, reason: null },
            speedUp: { possible: false, reason: 'CancelPending' },
          }),
          faster(),
          payment({
            txid: 'c'.repeat(64),
            replacesTxid: P,
            replacementKind: 'cancel',
            fee: 2_000,
            currentTxid: 'c'.repeat(64),
          }),
        ],
      ),
    );
    for (const id of [P, S]) {
      const view = await renderPage(id);
      expect(value('Network fee')).toBe('0.0000141 BTC');
      expect(value('Total')).toBe('0.0004141 BTC');
      expect(value('Transaction ID')).toContain(S);
      expect(screen.getAllByText('-0.0004141 BTC').length).toBeGreaterThan(0);
      expect(screen.queryByText('-0.00040282 BTC')).not.toBeInTheDocument();
      const first = within(screen.getByTestId('passkey-cancel-txs')).getByTestId('passkey-tx-original');
      expect(first).toHaveTextContent(S);
      expect(first).toHaveTextContent(SPED_UP_TX);
      expect(first).toHaveTextContent('0.0000141 BTC');
      view.unmount();
    }
  });

  // The broadcaster sends a payment again once it left the mempool, also while its cancellation is still queued, and
  // ends it `rejected` when the node refuses it (outgoing-store sendNext). wallet-api then answers SpeedUpNotPossible
  // before CancelPending (speedUpRefusal checks the status first), a reason with a sentence of its own: the cancellation
  // on its way says what happens, so the page shows no reason next to it.
  it('shows no reason for a payment the network refused while its cancellation waits', async () => {
    for (const cancelStatus of ['queued', 'broadcast'] as const) {
      mockReceiveAccount.mockResolvedValue(
        account(
          [outRow(P, false)],
          [
            payment({
              status: 'rejected',
              cancellable: false,
              cancellation: { txid: 'c'.repeat(64), state: 'pending', fee: 2_000, refund: 56_000, reason: null },
              speedUp: { possible: false, reason: 'SpeedUpNotPossible' },
            }),
            payment({
              txid: 'c'.repeat(64),
              status: cancelStatus,
              replacesTxid: P,
              replacementKind: 'cancel',
              fee: 2_000,
              currentTxid: 'c'.repeat(64),
            }),
          ],
        ),
      );
      const view = await renderPage(P);
      expect(screen.getByTestId('passkey-cancel-txs')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-speed-up-reason')).not.toBeInTheDocument();
      expect(screen.queryByText(PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
      view.unmount();
    }
  });

  // A page opened by the id of a faster version that is neither the live nor the winning one (only by a typed address)
  // shows the payment itself: every figure from one version.
  it('shows one version on the page of a faster version that neither waits as the live one nor won', async () => {
    const value = (label: string) => screen.getAllByText(label)[0].nextSibling?.textContent;
    // (a) A faster version the network refused while a cancellation waits: the payment is the live version again, with
    // its own fee, total and transaction ID.
    mockReceiveAccount.mockResolvedValue(
      account(
        [outRow(S, false, 1_410)],
        [
          payment({
            currentTxid: P,
            cancellable: false,
            cancellation: { txid: 'c'.repeat(64), state: 'pending', fee: 2_000, refund: 56_000, reason: null },
            speedUp: { possible: false, reason: 'CancelPending' },
          }),
          faster({ status: 'rejected' }),
          payment({
            txid: 'c'.repeat(64),
            replacesTxid: P,
            replacementKind: 'cancel',
            fee: 2_000,
            currentTxid: 'c'.repeat(64),
          }),
        ],
      ),
    );
    let view = await renderPage(S);
    expect(value('Network fee')).toBe('0.00000282 BTC');
    expect(value('Total')).toBe('0.00040282 BTC');
    expect(value('Transaction ID')).toContain(P);
    expect(screen.queryByText('-0.0004141 BTC')).not.toBeInTheDocument();
    view.unmount();
    // (a2) The same while `currentTxid` still names the refused faster version: a refused version is no live version.
    mockReceiveAccount.mockResolvedValue(
      account(
        [outRow(S, false, 1_410)],
        [
          payment({
            currentTxid: S,
            cancellable: false,
            cancellation: { txid: 'c'.repeat(64), state: 'pending', fee: 2_000, refund: 56_000, reason: null },
            speedUp: { possible: false, reason: 'CancelPending' },
          }),
          faster({ status: 'rejected' }),
          payment({
            txid: 'c'.repeat(64),
            replacesTxid: P,
            replacementKind: 'cancel',
            fee: 2_000,
            currentTxid: 'c'.repeat(64),
          }),
        ],
      ),
    );
    view = await renderPage(P);
    expect(value('Network fee')).toBe('0.00000282 BTC');
    expect(value('Transaction ID')).toContain(P);
    view.unmount();
    // (b) The payment itself is in a block while the outbox still sends its faster version: the payment's chain row.
    mockReceiveAccount.mockResolvedValue(
      account([outRow(S, false, 1_410), outRow(P, true)], [payment({ currentTxid: S }), faster()]),
    );
    view = await renderPage(S);
    expect(value('Status')).toBe(CONFIRMED_WITHOUT_SPEED_UP);
    expect(value('Date')).not.toBe('Not yet in a block');
    expect(value('Block height')).toBe('120');
    expect(value('Network fee')).toBe('0.00000282 BTC');
    view.unmount();
  });

  // wallet-api lists a live version's outbox row whenever it lists its payment (outgoingOfAccount); an answer without it
  // is none of wallet-api's, so this fixture is deliberate: the page of S then shows S's chain row as it is, its own fee
  // and total, and none of P's figures.
  it('shows the chain row of a faster version as it is when the answer lacks its outbox row (deliberate)', async () => {
    const value = (label: string) => screen.getAllByText(label)[0].nextSibling?.textContent;
    mockReceiveAccount.mockResolvedValue(account([outRow(S, false, 1_410)], [payment({ currentTxid: S })]));
    await renderPage(S);
    expect(value('Network fee')).toBe('0.0000141 BTC');
    expect(value('Transaction ID')).toContain(S);
    expect(screen.queryByText('0.00000282 BTC')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-cancel-txs')).not.toBeInTheDocument();
  });

  it('shows a sped-up payment as confirmed, and one the original beat as confirmed without the speed-up', async () => {
    mockReceiveAccount.mockResolvedValue(
      account(
        [outRow(S, true, 1_410)],
        [payment({ status: 'replaced', currentTxid: S }), faster({ status: 'confirmed' })],
      ),
    );
    const sped = await renderPage(S);
    expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(SPEED_UP_TEXTS.spedUp);
    expect(screen.getByTestId('passkey-tx-original-status')).toHaveTextContent(REPLACED_BY_FASTER);
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    sped.unmount();

    mockReceiveAccount.mockResolvedValue(
      account([outRow(P, true)], [payment({ status: 'confirmed' }), faster({ status: 'rejected' })]),
    );
    await renderPage(P);
    expect(screen.getByText(CONFIRMED_WITHOUT_SPEED_UP)).toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(SPEED_UP_TEXTS.confirmedFirst);
  });

  it('shows a refused faster version while the payment still waits', async () => {
    mockReceiveAccount.mockResolvedValue(account([outRow()], [payment(), faster({ status: 'rejected' })]));
    await renderPage(P);
    expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(SPEED_UP_TEXTS.failed);
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    fireEvent.click(
      within(screen.getByTestId('passkey-tx-replacement')).getByRole('button', { name: 'Copy transaction ID' }),
    );
    await settle();
    expect(writeText).toHaveBeenCalledWith(S);
    expect(screen.getByTestId('passkey-tx-replacement-status')).toHaveTextContent('Refused by the Bitcoin network');
    expect(screen.getAllByText('Network fee')[0].nextSibling?.textContent).toBe('0.00000282 BTC');
  });

  // wallet-api's outbox may lag behind its chain view: a chain row in a block of any version decides on every page.
  it("lets a faster version in a block decide on the payment's page while the outbox still sends it", async () => {
    mockReceiveAccount.mockResolvedValue(
      account([outRow(S, true, 1_410)], [payment({ currentTxid: S, speedUp: { possible: true } }), faster()]),
    );
    await renderPage(P);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sent Bitcoin');
    expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(SPEED_UP_TEXTS.spedUp);
    expect(screen.getByTestId('passkey-tx-replacement-status')).toHaveTextContent('Confirmed');
    expect(screen.getByTestId('passkey-tx-original-status')).toHaveTextContent(REPLACED_BY_FASTER);
    expect(screen.getAllByText('Block height')[0].nextSibling?.textContent).toBe('120');
    // A version is in a block: nothing is offered, whatever the outbox still says.
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: CANCEL_PAYMENT })).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-reason')).not.toBeInTheDocument();
  });

  it('says nothing of a refused faster version once the payment itself ended', async () => {
    for (const status of ['rejected', 'failed'] as const) {
      mockReceiveAccount.mockResolvedValue(
        account([], [payment({ status, speedUp: { possible: false } }), faster({ status: 'rejected' })]),
      );
      const view = await renderPage(P);
      expect(screen.queryByTestId('passkey-speed-up-state')).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-speed-up-txs')).not.toBeInTheDocument();
      view.unmount();
    }
  });

  it('reads a row whose speedUp is null without failing and offers nothing for it', async () => {
    mockReceiveAccount.mockResolvedValue(
      account([{ ...outRow(), speedUp: null }], [payment({ speedUp: null as never })]),
    );
    await renderPage(P);
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-reason')).not.toBeInTheDocument();
  });

  it('shows a faster version of a child as a transfer to the wallet itself', async () => {
    const child = payment({
      txid: CHILD,
      parentTxid: PARENT,
      destination: OWN,
      amount: 58_336,
      fee: 1_664,
      currentTxid: S,
    });
    const fasterChild = faster({ replacesTxid: CHILD, destination: OWN, amount: 58_336, fee: 2_500 });
    mockReceiveAccount.mockResolvedValue(account([], [child, fasterChild]));
    await renderPage(CHILD);
    expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(SPEED_UP_TEXTS.pending);
    expect(screen.getAllByText('-0.000025 BTC').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('passkey-tx-recipient')).not.toBeInTheDocument();
  });

  // ParentFeeSufficient: the rate asked is not above the transaction's current rate rounded up to 0.1. The review stays
  // open with the rate field; nothing is prepared until a higher rate is applied.
  it('keeps the review open with the rate field when wallet-api answers ParentFeeSufficient', async () => {
    mockReceiveAccount.mockResolvedValue(
      account(
        [
          {
            txid: PARENT,
            confirmed: false,
            height: null,
            time: null,
            netAmount: 60_000,
            fee: null,
            direction: 'incoming',
            speedUp: { possible: true },
          },
        ],
        [],
      ),
    );
    // The parent pays 12 sat/vB (1,692 sat): 10 and 12 are paid already, 20 is not.
    const parent = parentPaying(1_692);
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ parent }));
    await renderPage(PARENT);
    await openReview();
    const review = screen.getByTestId('passkey-speed-up');
    expect(within(review).getByText(SPEED_UP_RATE_PAID.replace('{{rate}}', '10'))).toBeInTheDocument();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('10');
    expect(within(review).queryByText(SPEED_UP_NEW_RATE)).not.toBeInTheDocument();
    expect(within(review).queryByRole('button', { name: SPEED_UP_CONFIRM })).not.toBeInTheDocument();
    expect(within(review).queryByRole('alert')).not.toBeInTheDocument();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    // Outside the bounds: refused at the field, nothing prepared.
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '1000' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    expect(within(review).getByRole('alert')).toBeInTheDocument();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    // The same answer for a rate applied: the review says it for that rate.
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ rate: 12, parent }));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '12' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    expect(within(review).getByText(SPEED_UP_RATE_PAID.replace('{{rate}}', '12'))).toBeInTheDocument();
    // A higher rate prepares the child and shows its figures.
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild({ rate: 20, parent }, 'cp-9'));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '20' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 20 }),
    );
    expect(within(review).getByText(SPEED_UP_NEW_RATE)).toBeInTheDocument();
    expect(within(review).queryByText(/cannot be sped up/)).not.toBeInTheDocument();
    // Keep closes it.
    fireEvent.click(within(review).getByRole('button', { name: SPEED_UP_KEEP }));
    await settle();
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
  });

  // wallet-api develop (since DFXswiss/wallet-api#204) refuses every rate up to `currentFeeRate`, the parent's package
  // rate rounded UP to 0.1: a parent of 300 sat / 141 vB pays 2.13 sat/vB, `currentFeeRate` is 2.2, and 2.2 is refused.
  // A wallet-api before #204 refused a rate the parent and its ancestors already paid. The sentence holds for both: it never says that the transaction
  // already pays the rate asked, nor how its current rate is figured.
  const incomingRow = {
    txid: PARENT,
    confirmed: false,
    height: null,
    time: null,
    netAmount: 60_000,
    fee: null,
    direction: 'incoming',
    speedUp: { possible: true },
  };

  it('says the rule of ParentFeeSufficient at the rounded-up boundary, true for a parent paying 2.13 sat/vB', async () => {
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    const fees = { fast: 2.2, normal: 2, slow: 1 };
    mockFees.mockResolvedValue(feesOf(fees));
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ rate: 2.2, parent: parentPaying(300), api: 'develop', fees }));
    await renderPage(PARENT);
    await openReview();
    const review = screen.getByTestId('passkey-speed-up');
    expect(
      within(review).getByText(
        'At 2.2 sat/vB this transaction cannot be sped up. Only a higher fee rate can speed it up.',
      ),
    ).toBeInTheDocument();
    // The refusal names no rate to prepare at: nothing more is asked.
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    expect(within(review).getByLabelText('Fee rate (sat/vB)')).toHaveValue('2.2');
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
  });

  it('ends the review with a true sentence when even the highest rate the field accepts is refused as sufficient', async () => {
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    // The parent pays 50 sat/vB (7,050 sat), the field's highest rate.
    const parent = parentPaying(7_050);
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ parent }));
    await renderPage(PARENT);
    await openReview();
    // Below the highest rate: the rate field stays.
    expect(screen.getByTestId('passkey-speed-up')).toBeInTheDocument();
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ rate: 50, parent }));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    // It names the maximum the decision used (custom.max of GET fees here), so it stays true whatever wallet-api's
    // maximum did since.
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(
      'No fee rate up to 50 sat/vB can speed up this transaction.',
    );
    // Just below it the rate field stays.
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ parent }));
    await openReview();
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ rate: 49.9, parent }));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '49.9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(screen.getByText(SPEED_UP_RATE_PAID.replace('{{rate}}', '49.9'))).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
  });

  // The bounds wallet-api answers are 0.1 sat/vB up to five times the stored `fast` estimate (at least 10), which moves
  // between requests: GET fees read when the review opened says 0.1 to 50 (fast 10); a later prepare may answer 0.1 to
  // 80 (fast 16), a FeeRateOutOfRange 0.1 to 60 (fast 12). The parent of these cases pays 85.1 sat/vB on its own (12,000
  // sat for 141 vB) and spends an unconfirmed output of G, 2,000 vB paying 200 sat: together 5.7 sat/vB, so a child
  // pays for G as well. Once G is in a block the parent pays every rate up to 85 by itself (ParentFeeSufficient).
  const G2 = '3'.repeat(64);
  const PARENT_OVER_G = parentPaying(12_000, [unconfirmed(G2, 2_000, 200)]);
  const PARENT_ALONE_HIGH = parentPaying(12_000);
  const AT_80 = { fast: 16, normal: 5, slow: 1 };
  const AT_60 = { fast: 12, normal: 5, slow: 1 };
  const AT_90 = { fast: 18, normal: 5, slow: 1 };

  // The newest prepare's limits win over GET fees read when the review opened (the maximum is a multiple of the live fast
  // estimate and moves): the hint, the range refusal of the field, the rate-only step after a refusal and the decision
  // that the highest rate was refused all read them.
  it('bounds the field by the newest prepare’s limits, not those of GET fees, also after a refusal and at the highest rate', async () => {
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild({ parent: PARENT_OVER_G, fees: AT_80 }));
    await renderPage(PARENT);
    await openReview();
    const review = screen.getByTestId('passkey-speed-up');
    expect(within(review).getByText('0.1 to 80 sat/vB')).toBeInTheDocument();
    // Outside the prepare's limits: refused at the field with them, nothing prepared.
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '90' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    expect(within(review).getByRole('alert')).toHaveTextContent('Enter a fee rate from 0.1 to 80 sat/vB.');
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    // Above the maximum of GET fees, within the prepare's: sent; G is in a block meanwhile, so the parent pays 60 by
    // itself, and the refusal keeps the rate field with the same limits.
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ rate: 60, parent: PARENT_ALONE_HIGH, fees: AT_80 }));
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '60' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 60 }),
    );
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
    expect(within(review).getByText(SPEED_UP_RATE_PAID.replace('{{rate}}', '60'))).toBeInTheDocument();
    expect(within(review).getByText('0.1 to 80 sat/vB')).toBeInTheDocument();
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '81' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    expect(within(review).getByRole('alert')).toHaveTextContent('Enter a fee rate from 0.1 to 80 sat/vB.');
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(2);
    // Refused at the prepare's maximum: no rate the field accepts helps, the review ends.
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ rate: 80, parent: PARENT_ALONE_HIGH, fees: AT_80 }));
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '80' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(
      SPEED_UP_RATE_PAID_AT_MAX.replace('{{max}}', '80'),
    );
  });

  // FeeRateOutOfRange names wallet-api's bounds as of that request (its maximum, a multiple of the live fast estimate,
  // fell here): they are the newest word, ahead of the prepare's, so the field shows and checks them and the sentence
  // "within the limits shown" is true. The decision at the highest rate uses them too.
  it('takes the bounds a FeeRateOutOfRange names as the field’s, ahead of the prepare’s', async () => {
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild({ parent: PARENT_OVER_G, fees: AT_80 }));
    await renderPage(PARENT);
    await openReview();
    const review = screen.getByTestId('passkey-speed-up');
    expect(within(review).getByText('0.1 to 80 sat/vB')).toBeInTheDocument();
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ rate: 70, parent: PARENT_OVER_G, fees: AT_60 }));
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '70' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    expect(within(review).getByText(PASSKEY_ERROR_FEE_RATE)).toBeInTheDocument();
    expect(within(review).getByText('0.1 to 60 sat/vB')).toBeInTheDocument();
    expect(within(review).queryByText('0.1 to 80 sat/vB')).not.toBeInTheDocument();
    // 70, accepted by the prepare's limits, is now refused at the field with the named ones; nothing is prepared.
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '70' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    expect(within(review).getByRole('alert')).toHaveTextContent('Enter a fee rate from 0.1 to 60 sat/vB.');
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(2);
    // At the named maximum (G is in a block meanwhile) a ParentFeeSufficient ends the review, naming that maximum.
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ rate: 60, parent: PARENT_ALONE_HIGH, fees: AT_60 }));
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '60' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(
      'No fee rate up to 60 sat/vB can speed up this transaction.',
    );
  });

  // wallet-api develop (since DFXswiss/wallet-api#204) answers FeeRateOutOfRange also for a replacement whose rate guards
  // refuse every rate from the asked one up to the bounds' maximum while a lower step passes: `min` and `max` are the lowest and the highest step
  // below the asked rate that pass. P here pays 120,692 sat for 141 vB over an ancestor of 10,000 vB paying 1,000 sat,
  // with 3,000 sat of change and a further coin of 200,000 sat (as #204's own test): the change pays 12.1 and 12.2; from
  // 12.3 the coin is needed and the larger replacement's own rate is not above P's up to 17.6, beyond the bounds of fast
  // 3 (0.1 to 15). The field takes the named range, says so, and a rate in it prepares.
  it('takes the range below the asked rate that #204 names with FeeRateOutOfRange, and prepares a rate in it', async () => {
    const fees = { fast: 3, normal: 2, slow: 1 };
    const live: Live = {
      inputs: [163_692],
      amount: 40_000,
      fee: 120_692,
      vsize: 141,
      coins: [200_000],
      ancestors: [unconfirmed(ANCESTOR, 10_000, 1_000)],
    };
    mockFees.mockResolvedValue(feesOf(fees));
    mockPrepareSpeedUp
      .mockRejectedValueOnce(refusedAt({ api: 'develop', rate: 3, live, fees }))
      .mockResolvedValueOnce(prepared({ api: 'develop', rate: 12.1, live, fees }));
    await renderPage();
    await openReview();
    const review = screen.getByTestId('passkey-speed-up');
    // FeeRateTooLow at the suggested 3 names 12.1: in the field, prepared once the customer applies it.
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    expect(within(review).getByLabelText('Fee rate (sat/vB)')).toHaveValue('12.1');
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 12.1 }),
    );
    expect(within(review).getByText('0.1 to 15 sat/vB')).toBeInTheDocument();
    const outOfRange = refusedAt({ api: 'develop', rate: 12.3, live, fees });
    expect([outOfRange.code, outOfRange.min, outOfRange.max]).toEqual(['FeeRateOutOfRange', 12.1, 12.2]);
    mockPrepareSpeedUp.mockRejectedValueOnce(outOfRange);
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '12.3' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    expect(within(review).getByText(PASSKEY_ERROR_FEE_RATE)).toBeInTheDocument();
    expect(within(review).getByText('12.1 to 12.2 sat/vB')).toBeInTheDocument();
    // A rate above the named range is refused at the field; nothing is prepared.
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '13' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    expect(within(review).getByRole('alert')).toHaveTextContent('Enter a fee rate from 12.1 to 12.2 sat/vB.');
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(3);
    // 12.2, in the range, prepares: 122,721 sat for 141 vB.
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({ api: 'develop', rate: 12.2, live, fees }, 'su-2'));
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '12.2' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 12.2 }),
    );
    expect(within(review).queryByText(PASSKEY_ERROR_FEE_RATE)).not.toBeInTheDocument();
    expect(within(review).getByText('0.00122721 BTC')).toBeInTheDocument();
  });

  // The suggested rate (the fast estimate) above the field's maximum is no answer of wallet-api (its maximum is at
  // least five times `fast`): the review's defensive handling names the field's maximum, the one the decision used, not
  // the rate asked.
  it('names the field’s maximum, not the rate asked, when the suggested rate above it is refused as sufficient', async () => {
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    const fees = { fast: 120, normal: 60, slow: 1 };
    mockFees.mockResolvedValue({ rates: { fast: 120, normal: 60, slow: 1 }, custom: { min: 0.1, max: 100 } });
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ rate: 120, parent: parentPaying(16_920), fees }));
    await renderPage(PARENT);
    await openReview();
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 120 }),
    );
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(
      'No fee rate up to 100 sat/vB can speed up this transaction.',
    );
  });

  // A newer prepare's limits replace the bounds a FeeRateOutOfRange named (whichever came last wins); a prepare without
  // limits (no answer of wallet-api develop or of a wallet-api before DFXswiss/wallet-api#204, which both send them: the
  // defensive handling) keeps them.
  it('takes the newest of a prepare’s limits and a refusal’s bounds, and keeps them over a prepare without limits', async () => {
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild({ fees: AT_80 }));
    await renderPage(PARENT);
    await openReview();
    const review = screen.getByTestId('passkey-speed-up');
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ rate: 70, parent: PARENT_ALONE, fees: AT_60 }));
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '70' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    mockPrepareSpeedUp.mockResolvedValueOnce(
      deliberately(
        preparedChild({ rate: 20, fees: AT_60, feeRateLimits: undefined }, 'cp-2'),
        'a prepare without limits',
      ),
    );
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '20' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    expect(within(review).getByText('0.1 to 60 sat/vB')).toBeInTheDocument();
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild({ rate: 30, fees: AT_90 }, 'cp-3'));
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '30' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    expect(within(review).getByText('0.1 to 90 sat/vB')).toBeInTheDocument();
  });

  // Without a usable pair the field keeps the limits it has. wallet-api names both bounds with every FeeRateOutOfRange,
  // from 0.1 up to a maximum of at least 10: each of these is the review's defensive handling of an answer it never gives.
  it.each([
    ['without bounds', {}],
    ['with a minimum only', { min: 2 }],
    ['with a maximum below the minimum', { min: 9, max: 3 }],
    ['with a minimum of 0', { min: 0, max: 60 }],
    ['with bounds that are no finite numbers', { min: 2, max: Infinity }],
    ['with bounds that are no numbers', { min: '2', max: '60' }],
  ] as const)('keeps the field’s limits for a FeeRateOutOfRange %s', async (_case, extra) => {
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild({ fees: AT_80 }));
    await renderPage(PARENT);
    await openReview();
    const review = screen.getByTestId('passkey-speed-up');
    mockPrepareSpeedUp.mockRejectedValueOnce(
      deliberateRefusal(refusal(422, 'FeeRateOutOfRange', extra), 'FeeRateOutOfRange without a usable pair of bounds'),
    );
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '70' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    expect(within(review).getByText(PASSKEY_ERROR_FEE_RATE)).toBeInTheDocument();
    expect(within(review).getByText('0.1 to 80 sat/vB')).toBeInTheDocument();
  });

  it('reads the bounds only of a FeeRateOutOfRange', () => {
    expect(refusedRateBounds(refusal(422, 'FeeRateOutOfRange', { min: 2, max: 60 }))).toEqual({ min: 2, max: 60 });
    expect(refusedRateBounds(refusal(422, 'FeeRateOutOfRange', { min: 2, max: 2 }))).toEqual({ min: 2, max: 2 });
    expect(refusedRateBounds(refusal(422, 'FeeRateTooLow', { min: 2, max: 60 }))).toBeUndefined();
    expect(refusedRateBounds(refusal(422, 'FeeRateOutOfRange', { min: 2, max: NaN }))).toBeUndefined();
    expect(refusedRateBounds(refusal(422, 'FeeRateOutOfRange', { min: -1, max: 60 }))).toBeUndefined();
    expect(refusedRateBounds(refusal(422, 'FeeRateOutOfRange', { max: 60 }))).toBeUndefined();
    expect(refusedRateBounds(refusal(422, 'FeeRateOutOfRange', { min: '2', max: 60 }))).toBeUndefined();
    expect(refusedRateBounds(refusal(422, 'FeeRateOutOfRange', { min: 2, max: '60' }))).toBeUndefined();
    expect(refusedRateBounds(refusal(422, 'FeeRateOutOfRange', { min: Infinity, max: Infinity }))).toBeUndefined();
    expect(refusedRateBounds(refusal(422, 'FeeRateOutOfRange', { min: NaN, max: 60 }))).toBeUndefined();
    expect(refusedRateBounds(null)).toBeUndefined();
    expect(refusedRateBounds('FeeRateOutOfRange')).toBeUndefined();
    // No error at all (a refusal the SDK did not hand over): no bounds, and nothing is read from it.
    expect(refusedRateBounds(undefined)).toBeUndefined();
  });

  it('keeps the rate field for another rate refusal at the highest rate the field accepts', async () => {
    mockPrepareSpeedUp.mockResolvedValue(prepared({ live: LIVE_ONE_COIN }));
    await renderPage();
    await openReview();
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ rate: 50, live: LIVE_ONE_COIN }));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(screen.getByText(SPEED_UP_RATE_FUNDS.replace('{{rate}}', '50'))).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
  });

  // A wallet-api before DFXswiss/wallet-api#204 (historical; the app still reads such an answer): a child's
  // `currentFeeRate` was the sum of the fees of the parent and its unconfirmed ancestors over their sizes, and
  // ParentFeeSufficient came only when they already paid the rate, so a child well below `currentFeeRate` was accepted
  // (that planner on a grandparent of 5,000 sat / 100 vB and a parent of 200 sat / 100 vB plans 2.1, 10, 15, 22.9 and 23,
  // each with `currentFeeRate` 26). The field keeps wallet-api's bounds and derives no lower one.
  const GRANDPARENT_AND_PARENT: Parent = {
    txid: PARENT,
    ancestors: [unconfirmed('3'.repeat(64), 100, 5_000), unconfirmed(PARENT, 100, 200, ['3'.repeat(64)])],
    outputs: [60_000],
  };
  it('sends a child rate below currentFeeRate to wallet-api as a wallet-api before #204 answered it, the field refusing nothing', async () => {
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild({ rate: 10, parent: GRANDPARENT_AND_PARENT }));
    await renderPage(PARENT);
    await openReview();
    const review = screen.getByTestId('passkey-speed-up');
    expect(within(review).getByText('0.1 to 50 sat/vB')).toBeInTheDocument();
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild({ rate: 2.1, parent: GRANDPARENT_AND_PARENT }, 'cp-2'));
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '2.1' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    expect(within(review).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(review).queryByText(/Enter a fee rate from/)).not.toBeInTheDocument();
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(2);
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 2.1 }),
    );
    expect(within(review).queryByText(/cannot be sped up/)).not.toBeInTheDocument();
  });

  // wallet-api develop (since DFXswiss/wallet-api#204): every rate up to `currentFeeRate` (2.2 here) answers
  // ParentFeeSufficient. The field sends it all the same; wallet-api's refusal shows its sentence for that rate and the
  // field stays.
  it('sends a child rate at its current rate to wallet-api as wallet-api develop answers it and shows the refusal sentence', async () => {
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    // #204's child of a parent of 141 vB that pays 310 sat (2.2, rounded up) at the suggested 10 sat/vB.
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild({ api: 'develop', rate: 10, parent: parentPaying(310) }));
    await renderPage(PARENT);
    await openReview();
    const review = screen.getByTestId('passkey-speed-up');
    expect(within(review).getByText('0.1 to 50 sat/vB')).toBeInTheDocument();
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ api: 'develop', rate: 2.2, parent: parentPaying(310) }));
    fireEvent.change(within(review).getByLabelText('Fee rate (sat/vB)'), { target: { value: '2.2' } });
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    expect(within(review).queryByRole('alert')).not.toBeInTheDocument();
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(2);
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 2.2 }),
    );
    expect(
      within(review).getByText(
        'At 2.2 sat/vB this transaction cannot be sped up. Only a higher fee rate can speed it up.',
      ),
    ).toBeInTheDocument();
    expect(within(review).getByLabelText('Fee rate (sat/vB)')).toHaveValue('2.2');
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
  });

  it('closes the open rate field with Keep, having prepared nothing', async () => {
    mockReceiveAccount.mockResolvedValue(
      account(
        [
          {
            txid: PARENT,
            confirmed: false,
            height: null,
            time: null,
            netAmount: 60_000,
            fee: null,
            direction: 'incoming',
            speedUp: { possible: true },
          },
        ],
        [],
      ),
    );
    // The parent pays 10 sat/vB already.
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ parent: parentPaying(1_410) }));
    await renderPage(PARENT);
    await openReview();
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '11' } });
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_KEEP }));
    await settle();
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    expect(mockRelease).not.toHaveBeenCalled();
  });

  it('pays for an incoming payment by a child: the hint, no recipient, and its state with both transactions', async () => {
    const incoming = {
      txid: PARENT,
      confirmed: false,
      height: null,
      time: null,
      netAmount: 60_000,
      fee: null,
      direction: 'incoming',
      speedUp: { possible: true },
    };
    mockReceiveAccount.mockResolvedValue(account([incoming], []));
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild());
    const reviewPage = await renderPage(PARENT);
    await openReview();
    expect(mockPrepareSpeedUp).toHaveBeenCalledWith({ direction: 'incoming', txid: PARENT }, expect.anything());
    expect(screen.getByRole('heading', { name: SPEED_UP_TITLE_INCOMING })).toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-hint')).toHaveTextContent(SPEED_UP_INCOMING_HINT);
    expect(screen.queryByText(SPEED_UP_RECIPIENT)).not.toBeInTheDocument();
    // A child has no floor of a replacement: the bounds of wallet-api.
    expect(screen.getByText('0.1 to 50 sat/vB')).toBeInTheDocument();
    reviewPage.unmount();

    // Sent on by the customer (or reserved by a prepared payment): the sentence instead of the button.
    mockReceiveAccount.mockResolvedValue(
      account([{ ...incoming, speedUp: { possible: false, reason: 'OutputAlreadySpent' } }], []),
    );
    const spentPage = await renderPage(PARENT);
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-reason')).toHaveTextContent(PASSKEY_ERROR_SPEED_UP_ALREADY_SPENT);
    spentPage.unmount();

    const child = payment({
      txid: CHILD,
      parentTxid: PARENT,
      destination: OWN,
      amount: 58_336,
      fee: 1_664,
      currentTxid: CHILD,
    });
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    // The incoming payment still waits: a confirmed child without the incoming payment's block says nothing more.
    for (const [status, state] of [
      ['broadcast', 'pending'],
      ['confirmed', 'confirmed'],
      ['rejected', 'refused'],
    ] as const) {
      mockReceiveAccount.mockResolvedValue(
        account([{ ...incoming, speedUp: { possible: false, reason: 'OutputAlreadySpent' } }], [{ ...child, status }]),
      );
      const view = await renderPage(PARENT);
      expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(CHILD_TEXTS[state]);
      // The wallet's own child spends the outputs: no sentence as if the amount had been sent elsewhere.
      expect(screen.queryByTestId('passkey-speed-up-reason')).not.toBeInTheDocument();
      expect(screen.getByTestId('passkey-tx-original')).toHaveTextContent('Incoming transaction');
      fireEvent.click(
        within(screen.getByTestId('passkey-tx-replacement')).getByRole('button', { name: 'Copy transaction ID' }),
      );
      await settle();
      expect(writeText).toHaveBeenLastCalledWith(CHILD);
      view.unmount();
    }
    // The child itself is a transfer to the wallet itself that costs only its fee, with no recipient.
    mockReceiveAccount.mockResolvedValue(account([], [{ ...child, status: 'broadcast' }]));
    await renderPage(CHILD);
    expect(screen.getAllByText('-0.00001664 BTC').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('passkey-tx-recipient')).not.toBeInTheDocument();
  });

  it('says on the page of a child which incoming payment it speeds up, with its state and both transactions', async () => {
    const incoming = {
      txid: PARENT,
      confirmed: false,
      height: null,
      time: null,
      netAmount: 60_000,
      fee: null,
      direction: 'incoming',
      speedUp: { possible: false, reason: 'OutputAlreadySpent' },
    };
    const child = payment({
      txid: CHILD,
      parentTxid: PARENT,
      destination: OWN,
      amount: 58_336,
      fee: 1_664,
      currentTxid: CHILD,
    });
    const childRow = { ...outRow(CHILD, false, 1_664), netAmount: -1_664, direction: 'self' };
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    for (const [status, state, parentStatus] of [
      ['broadcast', 'pending', 'Unconfirmed'],
      ['confirmed', 'together', 'Confirmed'],
      ['rejected', 'refused', 'Unconfirmed'],
    ] as const) {
      const parentRow =
        status === 'confirmed' ? { ...incoming, confirmed: true, height: 120, time: 1_765_756_800 } : incoming;
      // The chain view lists the child while it waits or is in a block, never once the network refused it.
      const chain =
        status === 'rejected'
          ? []
          : [{ ...childRow, ...(status === 'confirmed' ? { confirmed: true, height: 120, time: 1_765_756_800 } : {}) }];
      mockReceiveAccount.mockResolvedValue(
        account([parentRow, ...chain], [{ ...child, status, ...walletApiChild(status) }]),
      );
      const view = await renderPage(CHILD);
      if (chain.length > 0) expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sent to yourself');
      expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(CHILD_OWN_TEXTS[state]);
      expectChildOffers(status);
      const original = screen.getByTestId('passkey-tx-original');
      expect(original).toHaveTextContent('Incoming transaction');
      expect(original).toHaveTextContent(PARENT);
      expect(screen.getByTestId('passkey-tx-original-status')).toHaveTextContent(parentStatus);
      // No «Sent» on the incoming payment's card: its sender's time is not known, and a confirmed row's `time` is the
      // block's (the page's «Date»). The child's card, sent by this wallet, has its outbox time.
      expect(original).not.toHaveTextContent('Sent');
      const replacement = screen.getByTestId('passkey-tx-replacement');
      expect(replacement).toHaveTextContent(SPED_UP_TX);
      expect(replacement).toHaveTextContent(CHILD);
      expect(replacement).toHaveTextContent('Sent');
      fireEvent.click(within(original).getByRole('button', { name: 'Copy transaction ID' }));
      await settle();
      expect(writeText).toHaveBeenLastCalledWith(PARENT);
      view.unmount();
    }

    // Its chain row in a block decides while wallet-api's outbox still says it is on its way.
    mockReceiveAccount.mockResolvedValue(
      account(
        [{ ...childRow, confirmed: true, height: 121, time: 1_765_757_400 }],
        [{ ...child, status: 'broadcast' }],
      ),
    );
    const lagging = await renderPage(CHILD);
    expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(CHILD_OWN_TEXTS.confirmed);
    // The loaded history does not hold the incoming payment: the sentence alone, no pair.
    expect(screen.queryByTestId('passkey-speed-up-txs')).not.toBeInTheDocument();
    lagging.unmount();

    // wallet-api's switch off: its rows carry none of the speed-up's fields, and the page is as before the speed-up, a
    // payment like any other.
    mockGetConfig.mockResolvedValue(speedUpConfig({ bitcoinSpeedUp: false }));
    const plainChild = {
      ...child,
      status: 'broadcast' as const,
      parentTxid: undefined,
      currentTxid: undefined,
      replacementKind: undefined,
      speedUp: undefined,
    };
    mockReceiveAccount.mockResolvedValue(account([incoming], [plainChild]));
    await renderPage(CHILD);
    expect(screen.getByRole('heading', { level: 1 })).not.toHaveTextContent('Sent to yourself');
    expect(screen.queryByTestId('passkey-speed-up-state')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-txs')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-reason')).not.toBeInTheDocument();
    expect(screen.getAllByText('-0.0006 BTC').length).toBeGreaterThan(0);
  });

  // {incoming unconfirmed, confirmed at 120, confirmed without a height} x {child queued, broadcast, confirmed at 120,
  // at 121, without a height, refused, not sent}: the incoming payment may be confirmed before its child (its own fee
  // was enough), and the child is then mined later. Both pages say only what is true; a missing height says neither
  // «together» nor «after».
  it.each([
    [false, null, 'queued', null, 'pending', 'pending'],
    [false, null, 'broadcast', null, 'pending', 'pending'],
    [false, null, 'confirmed', 121, 'confirmed', 'confirmed'],
    [false, null, 'rejected', null, 'refused', 'refused'],
    [false, null, 'failed', null, 'notSent', 'notSent'],
    [true, 120, 'queued', null, 'before', 'before'],
    [true, 120, 'broadcast', null, 'before', 'before'],
    [true, 120, 'confirmed', 120, 'together', 'together'],
    [true, 120, 'confirmed', 121, 'after', 'after'],
    [true, 120, 'confirmed', null, 'confirmed', 'confirmed'],
    [true, null, 'confirmed', 121, 'confirmed', 'confirmed'],
    [true, 120, 'rejected', null, 'without', 'refused'],
    [true, 120, 'failed', null, 'without', 'notSent'],
  ] as const)(
    'says on both pages what is true: incoming confirmed %s at %s, child %s at %s',
    async (confirmed, height, status, childHeight, incomingText, ownText) => {
      const incoming = {
        txid: PARENT,
        confirmed,
        height,
        time: confirmed ? 1_765_756_800 : null,
        netAmount: 60_000,
        fee: null,
        direction: 'incoming',
        speedUp: { possible: false, reason: 'OutputAlreadySpent' },
      };
      const child = payment({
        txid: CHILD,
        status,
        parentTxid: PARENT,
        destination: OWN,
        amount: 58_336,
        fee: 1_664,
        currentTxid: CHILD,
        blockHeight: childHeight,
        ...walletApiChild(status),
      });
      // The chain view lists the child while it waits or is in a block (with its height, where it has one).
      const chain =
        status === 'queued' || status === 'rejected' || status === 'failed'
          ? []
          : [
              {
                txid: CHILD,
                confirmed: status === 'confirmed',
                ...(childHeight === null ? {} : { height: childHeight }),
                time: status === 'confirmed' ? 1_765_757_400 : null,
                netAmount: -1_664,
                fee: 1_664,
                direction: 'self',
              },
            ];
      mockReceiveAccount.mockResolvedValue(account([incoming, ...chain], [child]));
      const incomingPage = await renderPage(PARENT);
      expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(CHILD_TEXTS[incomingText]);
      expect(screen.queryByTestId('passkey-speed-up-reason')).not.toBeInTheDocument();
      incomingPage.unmount();
      await renderPage(CHILD);
      expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(CHILD_OWN_TEXTS[ownText]);
      expectChildOffers(status);
    },
  );

  it('reads a child in a block from its chain row while the outbox still sends it, and drops a replaced child', async () => {
    const incoming = {
      txid: PARENT,
      confirmed: true,
      height: 120,
      time: 1_765_756_800,
      netAmount: 60_000,
      fee: null,
      direction: 'incoming',
      speedUp: { possible: false, reason: 'OutputAlreadySpent' },
    };
    const child = payment({ txid: CHILD, parentTxid: PARENT, currentTxid: CHILD, fee: 1_664, cancellable: false });
    const chainRow = { ...outRow(CHILD, true, 1_664), height: 121, netAmount: -1_664, direction: 'self' };
    mockReceiveAccount.mockResolvedValue(account([incoming, chainRow], [child]));
    const lagging = await renderPage(PARENT);
    expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(CHILD_TEXTS.after);
    expect(screen.getByTestId('passkey-tx-replacement-status')).toHaveTextContent('Confirmed');
    lagging.unmount();

    // A child that was itself replaced (cancelled) pays for nothing: neither page speaks of a speed-up.
    mockReceiveAccount.mockResolvedValue(account([incoming], [{ ...child, status: 'replaced' }]));
    const parentPage = await renderPage(PARENT);
    expect(screen.queryByTestId('passkey-speed-up-state')).not.toBeInTheDocument();
    parentPage.unmount();
    await renderPage(CHILD);
    expect(screen.queryByTestId('passkey-speed-up-state')).not.toBeInTheDocument();
  });

  it("shows the recipient and amount the device proved, never wallet-api's figures of the prepare", async () => {
    mockPrepareSpeedUp.mockResolvedValueOnce(
      deliberately(
        prepared({ destination: 'bcrt1qsomeoneelse', amount: 99, remaining: 98_491, change: 98_491 }),
        'a recipient and an amount wallet-api never names for P: the device shows what it proved',
      ),
    );
    await renderPage();
    await openReview();
    const review = screen.getByTestId('passkey-speed-up');
    const value = (label: string) => within(review).getByText(label).nextSibling?.textContent;
    expect(value(SPEED_UP_RECIPIENT)).toBe(DEST);
    expect(value(SPEED_UP_AMOUNT)).toBe('0.0004 BTC');
    expect(within(review).queryByText('bcrt1qsomeoneelse')).not.toBeInTheDocument();
  });
});

describe('the incoming review shows the hint while it is true, and a refusal that asks to wait waits for Apply', () => {
  const incomingRow = {
    txid: PARENT,
    confirmed: false,
    height: null,
    time: null,
    netAmount: 60_000,
    fee: null,
    direction: 'incoming',
    speedUp: { possible: true },
  };
  // wallet-api's answer while the sync service has not read the named addresses yet (retryable, with Retry-After).
  const waitRefusal = (code = 'AccountSyncPending', status = 409) =>
    stateRefusal(
      new ApiException(status, code, code, undefined, true, undefined, 'Your wallet is still being synchronised.'),
      ROUTE_REFUSALS[code]?.state ?? 'never mocked: a code only isWaitRefusal reads here',
    );
  const hint = () => screen.getByTestId('passkey-speed-up-hint');
  const noHintShown = () => expect(screen.queryByTestId('passkey-speed-up-hint')).not.toBeInTheDocument();

  // OutputBelowCost also comes while a remainder above zero would stay: wallet-api refuses any output below its dust
  // limit (bitcoin-speed-up.ts, DUST_THRESHOLD; the model refuses at 294 sat), so the sentence says that too little would
  // remain, never that the fee would use the amount up. The parent pays the wallet 2,662 sat: at 10 sat/vB the child's fee
  // (2,369 sat) leaves 293 sat; at 5 sat/vB (1,114 sat) 1,548 sat stay.
  it('names a remainder above zero but below the dust limit too little, and prepares at a lower rate', async () => {
    const parent: Parent = { ...PARENT_ALONE, outputs: [2_662] };
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ parent }));
    await renderPage(PARENT);
    await openReview();
    expect(screen.getByText(SPEED_UP_RATE_TOO_SMALL.replace('{{rate}}', '10'))).toBeInTheDocument();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('10');
    expect(screen.queryByText(SPEED_UP_NEW_RATE)).not.toBeInTheDocument();
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild({ rate: 5, parent }, 'cp-2'));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(screen.getByText(SPEED_UP_NEW_RATE)).toBeInTheDocument();
    expect(screen.queryByText(SPEED_UP_RATE_TOO_SMALL.replace('{{rate}}', '10'))).not.toBeInTheDocument();
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      { direction: 'incoming', txid: PARENT },
      expect.objectContaining({ feeRateSatPerVb: 5 }),
    );
  });

  it('shows the hint from the first prepared child on: not while preparing or at a first refusal, then in every step until it is sent', async () => {
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    let answer: (value: unknown) => void = () => undefined;
    mockPrepareSpeedUp.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await renderPage(PARENT);
    await openReview();
    const noHint = () => expect(screen.queryByTestId('passkey-speed-up-hint')).not.toBeInTheDocument();
    // Preparing: wallet-api has not prepared a child of the payment yet.
    expect(screen.getByText(SPEED_UP_PREPARING)).toBeInTheDocument();
    noHint();
    // The rate-only step: the parent pays 10 sat/vB already (1,410 sat) and pays the wallet 10,000 sat, so wallet-api
    // refuses the suggested rate with ParentFeeSufficient, before it looks at the amount: still no hint.
    const parent: Parent = { ...parentPaying(1_410), outputs: [10_000] };
    await act(async () => answer(Promise.reject(refusedAt({ parent }))));
    await settle();
    expect(screen.getByText(SPEED_UP_RATE_PAID.replace('{{rate}}', '10'))).toBeInTheDocument();
    expect(screen.queryByText(SPEED_UP_NEW_RATE)).not.toBeInTheDocument();
    noHint();
    // A refusal at an applied rate (at 50 sat/vB the child would cost 11,140 sat): no hint either.
    const apply = async (rate: number) => {
      fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: String(rate) } });
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      await settle();
    };
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ rate: 50, parent }));
    await apply(50);
    expect(screen.getByText(SPEED_UP_RATE_TOO_SMALL.replace('{{rate}}', '50'))).toBeInTheDocument();
    noHint();
    // The figures of a prepared child: the hint, once.
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild({ rate: 20, parent }, 'cp-2'));
    await apply(20);
    expect(screen.getByText(SPEED_UP_NEW_RATE)).toBeInTheDocument();
    expect(screen.getAllByTestId('passkey-speed-up-hint')).toHaveLength(1);
    expect(hint()).toHaveTextContent(SPEED_UP_INCOMING_HINT);
    // From then on in every step of this review while nothing is sent: a rate refusal, preparing, the figures again.
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ rate: 50, parent }));
    await apply(50);
    expect(screen.getByText(SPEED_UP_RATE_TOO_SMALL.replace('{{rate}}', '50'))).toBeInTheDocument();
    expect(hint()).toHaveTextContent(SPEED_UP_INCOMING_HINT);
    let again: (value: unknown) => void = () => undefined;
    mockPrepareSpeedUp.mockReturnValueOnce(new Promise((resolve) => (again = resolve)));
    await apply(20);
    expect(screen.getByText(SPEED_UP_PREPARING)).toBeInTheDocument();
    expect(hint()).toHaveTextContent(SPEED_UP_INCOMING_HINT);
    await act(async () => again(preparedChild({ rate: 20, parent }, 'cp-3')));
    await settle();
    expect(screen.getByText(SPEED_UP_NEW_RATE)).toBeInTheDocument();
    expect(hint()).toHaveTextContent(SPEED_UP_INCOMING_HINT);
    // Sending: the confirmation prepares the same child again, and its signing does not answer yet. From the submit on
    // a child of this wallet may spend those outputs, so the hint is no longer true and is gone.
    // Its fee is more than a tenth of what stays: confirmed as a high fee.
    fireEvent.click(screen.getByRole('checkbox', { name: HIGH_FEE_CONFIRM }));
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild({ rate: 20, parent }, 'cp-4'));
    mockSign.mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByText(SPEED_UP_SENDING)).toBeInTheDocument();
    noHintShown();
  });

  // After a submit without an outcome, or one refused for a while (as in «names a refused submit, offers Try again only
  // when it may help»), a child of this wallet may already spend those outputs: the hint is no longer true.
  it.each([
    [
      'whose outcome is unknown',
      () => submitError('submit-unknown', preparedChild({}, 'cp-2') as never),
      SPEED_UP_MAY_BE_SENT,
    ],
    [
      'that may be tried again',
      () =>
        submitError('submit-refused', preparedChild({}, 'cp-2') as never, {
          code: 'PaymentUnresolved',
          userMessage: 'x',
          retryable: true,
          statusCode: 409,
        }),
      SPEED_UP_NOT_SENT,
    ],
  ] as const)('shows no hint after a submit %s, with Try again', async (_case, error, sentence) => {
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild());
    await renderPage(PARENT);
    await openReview();
    expect(hint()).toHaveTextContent(SPEED_UP_INCOMING_HINT);
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild({}, 'cp-2'));
    mockSign.mockRejectedValueOnce(error());
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByRole('button', { name: SPEED_UP_RETRY })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(sentence);
    noHintShown();
  });

  // The review and its hint follow the newest account answer: a live event reads that answer while the review is open
  // (passkey-tx-detail.tsx), and wallet-api's history row of the parent decides (historyWithSpeedUp: ParentReplaced, then
  // OutputAlreadySpent; ParentConfirmed once it is in a block). Each step in order: the live read asks the config, then
  // the account (the newest answer), which no longer offers the speed-up; the review releases cp-1 and ends, without the
  // hint and without a confirmation (an action is not shown once its capability is withdrawn, REVIEW.md); the page reads
  // again after the end (config, account). Nothing is asked of wallet-api by itself.
  it.each([
    [
      'says its sender replaced it',
      { ...incomingRow, speedUp: { possible: false, reason: 'ParentReplaced' } },
      PASSKEY_ERROR_SPEED_UP_SENDER_REPLACED,
    ],
    [
      'says its output is spent',
      { ...incomingRow, speedUp: { possible: false, reason: 'OutputAlreadySpent' } },
      PASSKEY_ERROR_SPEED_UP_ALREADY_SPENT,
    ],
    [
      'says it is confirmed',
      {
        ...incomingRow,
        confirmed: true,
        height: 120,
        time: 1_765_756_800,
        speedUp: { possible: false, reason: 'ParentConfirmed' },
      },
      undefined,
    ],
  ] as const)('ends the review and the hint when the newest answer %s', async (_case, newestRow, reason) => {
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild());
    await renderPage(PARENT);
    await openReview();
    expect(hint()).toHaveTextContent(SPEED_UP_INCOMING_HINT);
    mockReceiveAccount.mockResolvedValue(account([newestRow], []));
    await act(async () => publishLiveVersion());
    await settle();
    await settle();
    noHintShown();
    // The review ends (REVIEW.md: a capability the newest answer withdrew is not offered): its preview is released, no
    // confirmation is left, and the page says why: the row's own reason where it shows one, else the general sentence.
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SPEED_UP_CONFIRM })).not.toBeInTheDocument();
    if (reason !== undefined) {
      expect(screen.getByTestId('passkey-speed-up-reason')).toHaveTextContent(reason);
      expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
    } else {
      expect(screen.queryByTestId('passkey-speed-up-reason')).not.toBeInTheDocument();
      expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(SPEED_UP_NOT_OFFERED_NOW);
    }
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    expect(mockRelease).toHaveBeenCalledTimes(1);
    expect(mockRelease).toHaveBeenCalledWith('cp-1');
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    expect(mockSign).not.toHaveBeenCalled();
    // An answer that offers the speed-up again offers Speed up again; nothing is prepared without the click. No sentence
    // that says it cannot be sped up stays next to the button: the row's reason follows the newest answer, and the
    // general sentence speaks of now (`untilOffered`), so it goes as the button comes back.
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    await act(async () => publishLiveVersion());
    await settle();
    expect(screen.getByRole('button', { name: SPEED_UP })).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-reason')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
    noHintShown();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
  });

  // The general sentence of now is cleared when the page offers Speed up again, not only hidden: a later answer that
  // withdraws the offer once more shows the row's state of then, not the old sentence. In order: the live read ends the
  // review (the parent reads confirmed: SPEED_UP_NOT_OFFERED_NOW), the read after the end says the same; a live read
  // offers it again (the sentence goes with the button's return); a live read says confirmed again: no review is open,
  // so nothing ends and no sentence of the earlier end comes back.
  it('clears the sentence of a withdrawn speed-up once it is offered again, so a later withdrawal does not bring it back', async () => {
    const confirmedRow = {
      ...incomingRow,
      confirmed: true,
      height: 120,
      time: 1_765_756_800,
      speedUp: { possible: false, reason: 'ParentConfirmed' },
    };
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild());
    await renderPage(PARENT);
    await openReview();
    mockReceiveAccount.mockResolvedValue(account([confirmedRow], []));
    await act(async () => publishLiveVersion());
    await settle();
    await settle();
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(SPEED_UP_NOT_OFFERED_NOW);
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    await act(async () => publishLiveVersion());
    await settle();
    expect(screen.getByRole('button', { name: SPEED_UP })).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
    mockReceiveAccount.mockResolvedValue(account([confirmedRow], []));
    await act(async () => publishLiveVersion());
    await settle();
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    expect(mockSign).not.toHaveBeenCalled();
  });

  // The same for a payment of the account (a replacement): wallet-api's newest answer says `speedUp.possible` false for
  // it, in each step of a review that has signed nothing (the figures, the rate step of a refusal, a prepare on its way).
  // In order: the live read (config, account) offers no speed-up; the review releases what it shows (a prepare on its way
  // is released when it answers) and ends; the page reads again after the end (config, account).
  it.each([
    ['the figures', 'figures'],
    ['the rate step', 'rate'],
    ['a prepare on its way', 'preparing'],
  ] as const)('ends the review of a payment in %s when the newest answer no longer offers it', async (_case, step) => {
    let answer: (value: unknown) => void = () => undefined;
    if (step === 'rate') mockPrepareSpeedUp.mockRejectedValueOnce(routeRefusal('AccountSyncPending'));
    if (step === 'preparing') mockPrepareSpeedUp.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await renderPage();
    await openReview();
    if (step === 'figures') expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeEnabled();
    if (step === 'rate') expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('10');
    if (step === 'preparing') expect(screen.getByText(SPEED_UP_PREPARING)).toBeInTheDocument();
    mockReceiveAccount.mockResolvedValue(
      account([outRow()], [payment({ speedUp: { possible: false, reason: 'PaymentSpentOnward' } })]),
    );
    await act(async () => publishLiveVersion());
    await settle();
    await settle();
    if (step === 'preparing') {
      await act(async () => answer(prepared()));
      await settle();
    }
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-reason')).toHaveTextContent(PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD);
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    // What was prepared is released (none in the rate step), and nothing is prepared or signed afterwards.
    if (step === 'rate') expect(mockRelease).not.toHaveBeenCalled();
    else expect(mockRelease).toHaveBeenCalledWith('su-1');
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    expect(mockSign).not.toHaveBeenCalled();
  });

  // A failed background read leaves the capability unknown: the page then hides Speed up and Cancel payment while the
  // switch reads on («the buttons after a closed review»), and an unknown capability is not offered (REVIEW.md, "The app
  // holds no authority"), so a review that has signed nothing ends the same way. Its sentence says what happened (the
  // latest state could not be loaded, the speed-up was stopped, nothing was sent), never that the transaction cannot be
  // sped up, which the failed read does not say. In order: the live read (config, then the account read fails), the
  // review releases su-1 and ends with SPEED_UP_READ_FAILED, the page reads again after the end (config, account), which
  // succeeds and offers Speed up again: the sentence stays true next to the button until the next click.
  it('ends a review that has signed nothing when a background read of the account fails, with a sentence true next to the button that comes back', async () => {
    await renderPage();
    await openReview();
    expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeEnabled();
    mockReceiveAccount.mockRejectedValueOnce(new Error('offline'));
    await act(async () => publishLiveVersion());
    await settle();
    await settle();
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(SPEED_UP_READ_FAILED);
    expect(screen.queryByText(SPEED_UP_NOT_OFFERED_NOW)).not.toBeInTheDocument();
    expect(speedUpEnabled()).toBe(true);
    expect(mockRelease).toHaveBeenCalledWith('su-1');
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    expect(mockSign).not.toHaveBeenCalled();
    // The read after the end succeeded: wallet-api offers it again, and only the click prepares.
    expect(screen.getByRole('button', { name: SPEED_UP })).toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(SPEED_UP_READ_FAILED);
    // The click opens a new review: the sentence goes, and wallet-api prepares again.
    await openReview();
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(2);
  });

  // The read after the end fails as well: nothing is offered (the capability is still unknown) and the sentence stays
  // true; a later read that succeeds offers Speed up again, next to the same true sentence. In order: the live read
  // fails (the review ends), the read after the end fails (no button, the page's load error with Try again, as after a
  // failed read on develop), a live read succeeds (Speed up again).
  it('keeps the sentence of a failed read true while the next read fails too and once a later read offers Speed up again', async () => {
    await renderPage();
    await openReview();
    mockReceiveAccount.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'));
    await act(async () => publishLiveVersion());
    await settle();
    await settle();
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(SPEED_UP_READ_FAILED);
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    await act(async () => publishLiveVersion());
    await settle();
    expect(screen.getByRole('button', { name: SPEED_UP })).toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(SPEED_UP_READ_FAILED);
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    expect(mockSign).not.toHaveBeenCalled();
  });

  // A speed-up being sent, or signed and offered Try again, stays when the newest answer no longer offers it: the
  // submit's outcome decides what follows.
  it('keeps a signed speed-up, being sent or offered Try again, when the newest answer no longer offers it', async () => {
    await renderPage();
    await openReview();
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
    mockSign.mockRejectedValueOnce(submitError('submit-unknown', prepared({}, 'su-2')));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByRole('button', { name: SPEED_UP_RETRY })).toBeEnabled();
    mockReceiveAccount.mockResolvedValue(
      account([outRow()], [payment({ speedUp: { possible: false, reason: 'PaymentSpentOnward' } })]),
    );
    await act(async () => publishLiveVersion());
    await settle();
    expect(screen.getByTestId('passkey-speed-up')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: SPEED_UP_RETRY })).toBeEnabled();
    mockSubmit.mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_RETRY }));
    await settle();
    expect(mockSubmit).toHaveBeenCalledTimes(1);
    expect(screen.getByText(SPEED_UP_SENDING)).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
  });

  // A parent that left the answer (its sender replaced it and it left the mempool): the page says the transaction is not
  // found, and the review closes as on Keep, its preview released. In order: the live read (config, account), the review
  // releases cp-1 and closes, the page's reload after the close (config, account) says not found again.
  it('closes the review when the newest answer no longer lists the incoming transaction', async () => {
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild());
    await renderPage(PARENT);
    await openReview();
    expect(hint()).toHaveTextContent(SPEED_UP_INCOMING_HINT);
    expect(mockRelease).not.toHaveBeenCalled();
    mockReceiveAccount.mockResolvedValue(account([], []));
    await act(async () => publishLiveVersion());
    await settle();
    await settle();
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    noHintShown();
    expect(mockRelease).toHaveBeenCalledTimes(1);
    expect(mockRelease).toHaveBeenCalledWith('cp-1');
    // Closed, not ended: no sentence of the review stands in its place, and nothing is offered.
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(TX_NOT_FOUND);
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    expect(mockSign).not.toHaveBeenCalled();
  });

  it('keeps the hint and the review while the newest answer still offers the speed-up', async () => {
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild());
    await renderPage(PARENT);
    await openReview();
    await act(async () => publishLiveVersion());
    await settle();
    expect(screen.getByTestId('passkey-speed-up')).toBeInTheDocument();
    expect(hint()).toHaveTextContent(SPEED_UP_INCOMING_HINT);
    expect(mockRelease).not.toHaveBeenCalled();
  });

  // While the speed-up is being sent the review stays, also when the newest answer no longer lists the transaction: the
  // outcome of the submit decides what follows.
  it('keeps a review that is sending when the newest answer no longer lists the transaction', async () => {
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild());
    await renderPage(PARENT);
    await openReview();
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild({}, 'cp-2'));
    mockSign.mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByText(SPEED_UP_SENDING)).toBeInTheDocument();
    mockReceiveAccount.mockResolvedValue(account([], []));
    await act(async () => publishLiveVersion());
    await settle();
    expect(screen.getByTestId('passkey-speed-up')).toBeInTheDocument();
    expect(screen.getByText(SPEED_UP_SENDING)).toBeInTheDocument();
    expect(mockRelease).not.toHaveBeenCalled();
  });

  // A refusal that ends the review ends the hint with it, before any prepared child and, for a parent that can change
  // after one (replaced, confirmed, its output spent; its ancestry, chain and size cannot), after one.
  it.each([
    ['AncestryUnknown', () => refusedAt({ parent: PARENT_UNKNOWN_PARENTS }), false],
    ['TooManyUnconfirmedAncestors', () => refusedAt({ parent: parentPaying(141, ancestorChain(24)) }), false],
    ['PsbtTooLarge', () => refusedAt({ parent: { ...PARENT_ALONE, bytes: 600_001 } }), false],
    ['ParentReplaced', () => routeRefusal('ParentReplaced'), true],
    ['ParentConfirmed', () => routeRefusal('ParentConfirmed'), true],
    ['OutputAlreadySpent', () => routeRefusal('OutputAlreadySpent'), true],
  ] as const)('shows no hint once %s ends the review', async (_code, answer, afterChild) => {
    mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
    mockPrepareSpeedUp.mockRejectedValueOnce(answer());
    const first = await renderPage(PARENT);
    await openReview();
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-end')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-hint')).not.toBeInTheDocument();
    first.unmount();
    if (!afterChild) return;
    // After a prepared child: the confirmation's own prepare is refused and the review ends.
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild()).mockRejectedValueOnce(answer());
    await renderPage(PARENT);
    await openReview();
    expect(hint()).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByTestId('passkey-speed-up-end')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-hint')).not.toBeInTheDocument();
  });

  it('shows no hint in any step of the review of an outgoing payment', async () => {
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ live: LIVE_CHANGE_ONLY }));
    await renderPage();
    await openReview();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-hint')).not.toBeInTheDocument();
  });

  it('names the refusals that only ask to wait, by wallet-api code and its retryable flag', () => {
    // wallet-api's RETRY_LATER_CODES (src/bitcoin/bitcoin-send.service.ts) but PaymentUnresolved, which names another
    // payment still being sent and ends the review: the sync of the addresses, the chain view, the fee estimates, the
    // spend lock, each `retryable: true` in its catalog. Written out: a code dropped from the list fails here.
    const waits = [
      ['AccountSyncPending', 409],
      ['ChainSyncStale', 503],
      ['FeeEstimatesStale', 503],
      ['SpendLockBusy', 503],
    ] as const;
    expect([...SPEED_UP_WAIT_CODES].sort()).toEqual(waits.map(([code]) => code).sort());
    for (const [code, status] of waits) {
      expect(isWaitRefusal(waitRefusal(code, status))).toBe(true);
      expect(isWaitRefusal(refusal(status, code))).toBe(false);
    }
    // Retryable for wallet-api, but no wait the review keeps its rate field for.
    for (const code of ['PaymentUnresolved', 'PrepareRateLimited', 'FeeEstimatesUnavailable', 'PaymentNotBroadcast']) {
      expect(isWaitRefusal(waitRefusal(code))).toBe(false);
    }
    expect(isWaitRefusal(waitRefusal('InsufficientFunds'))).toBe(false);
    expect(isWaitRefusal(null)).toBe(false);
  });

  // The review asks nothing again by itself (CONTRIBUTING.md, "Where the logic lives": retries belong in the API). The
  // test's clock is real: a timer of the review would show as a further request after the settles.
  it.each([
    ['AccountSyncPending', 409],
    ['ChainSyncStale', 503],
    ['FeeEstimatesStale', 503],
    ['SpendLockBusy', 503],
  ] as const)(
    "shows wallet-api's sentence above the kept rate field on %s (%s), asks nothing by itself, and Apply shows the figures",
    async (code, status) => {
      mockReceiveAccount.mockResolvedValue(account([incomingRow], []));
      mockPrepareSpeedUp.mockRejectedValueOnce(waitRefusal(code, status)).mockResolvedValueOnce(preparedChild());
      await renderPage(PARENT);
      await openReview();
      const review = screen.getByTestId('passkey-speed-up');
      // The rate step: wallet-api's sentence, the kept rate, Keep, and no hint (no child prepared yet); nothing ended.
      expect(screen.queryByText(SPEED_UP_PREPARING)).not.toBeInTheDocument();
      expect(within(review).getByText(speedUpErrorMessage(waitRefusal(code, status)))).toBeInTheDocument();
      expect(within(review).getByLabelText('Fee rate (sat/vB)')).toHaveValue('10');
      expect(within(review).getByRole('button', { name: SPEED_UP_KEEP })).toBeInTheDocument();
      noHintShown();
      expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
      await settle();
      await settle();
      expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
      // Apply asks again at the kept rate, without reopening the review.
      fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
      await settle();
      expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(2);
      expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
        { direction: 'incoming', txid: PARENT },
        expect.objectContaining({ feeRateSatPerVb: 10 }),
      );
      expect(screen.getByText(SPEED_UP_NEW_RATE)).toBeInTheDocument();
      expect(within(review).queryByText(speedUpErrorMessage(waitRefusal(code, status)))).not.toBeInTheDocument();
      expect(mockSpeedUp).not.toHaveBeenCalled();
    },
  );

  it('shows the sentence above the kept rate field of a payment for every wait, one request per click', async () => {
    mockPrepareSpeedUp.mockRejectedValue(waitRefusal());
    await renderPage();
    await openReview();
    const review = screen.getByTestId('passkey-speed-up');
    for (let click = 1; click <= 3; click += 1) {
      expect(within(review).getByText(PASSKEY_ERROR_SYNCING)).toBeInTheDocument();
      expect(within(review).getByLabelText('Fee rate (sat/vB)')).toHaveValue('10');
      expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
      await settle();
      expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(click);
      fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
      await settle();
    }
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(4);
    expect(mockSpeedUp).not.toHaveBeenCalled();
    // Once wallet-api answers, Apply shows the figures.
    mockPrepareSpeedUp.mockReset();
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({ feeRate: 10 }, 'su-9'));
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeInTheDocument();
    expect(screen.queryByText(PASSKEY_ERROR_SYNCING)).not.toBeInTheDocument();
  });

  it('asks each rate once per click: a wait, then a named rate, then a wait at that rate', async () => {
    mockPrepareSpeedUp
      .mockRejectedValueOnce(waitRefusal())
      .mockRejectedValueOnce(refusedAt({ live: liveAt(1_670) }))
      .mockRejectedValue(waitRefusal());
    await renderPage();
    await openReview();
    const review = screen.getByTestId('passkey-speed-up');
    expect(within(review).getByText(PASSKEY_ERROR_SYNCING)).toBeInTheDocument();
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    // wallet-api names 12: in the field, with its sentence; not asked yet.
    expect(
      within(review).getByText('At 10 sat/vB this speed-up is not possible. The next fee rate to try is 12 sat/vB.'),
    ).toBeInTheDocument();
    expect(within(review).getByLabelText('Fee rate (sat/vB)')).toHaveValue('12');
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(2);
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await settle();
    await settle();
    const rates = mockPrepareSpeedUp.mock.calls.map(([, options]) => options.feeRateSatPerVb);
    expect(rates).toEqual([10, 10, 12]);
    expect(within(review).getByText(PASSKEY_ERROR_SYNCING)).toBeInTheDocument();
    expect(within(review).getByLabelText('Fee rate (sat/vB)')).toHaveValue('12');
    expect(mockSpeedUp).not.toHaveBeenCalled();
  });

  it('prepares the changed figures of the confirmation once more at once, and asks no more after a wait refusal there', async () => {
    await renderPage();
    await openReview();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    // The confirmation's own prepare answers other figures; the review prepares once more, and wallet-api asks to wait.
    mockPrepareSpeedUp
      .mockResolvedValueOnce(prepared({ rate: 10, live: liveAt(846) }, 'su-3'))
      .mockRejectedValue(waitRefusal());
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(3);
    expect(screen.getByText(PASSKEY_ERROR_SYNCING)).toBeInTheDocument();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('10');
    expect(mockSign).not.toHaveBeenCalled();
  });

  it('asks nothing more after Keep in the step of a wait', async () => {
    mockPrepareSpeedUp.mockRejectedValueOnce(waitRefusal());
    await renderPage();
    await openReview();
    expect(screen.getByText(PASSKEY_ERROR_SYNCING)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_KEEP }));
    await settle();
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    expect(mockSpeedUp).not.toHaveBeenCalled();
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
  });

  it('asks nothing more once the page is left in the step of a wait', async () => {
    mockPrepareSpeedUp.mockRejectedValueOnce(waitRefusal());
    const view = await renderPage();
    await openReview();
    expect(screen.getByText(PASSKEY_ERROR_SYNCING)).toBeInTheDocument();
    view.unmount();
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    expect(mockSpeedUp).not.toHaveBeenCalled();
  });

  it('keeps the rate field with the sentence when the confirmation’s own prepare is asked to wait', async () => {
    await renderPage();
    await openReview();
    mockPrepareSpeedUp.mockRejectedValueOnce(waitRefusal('SpendLockBusy', 503));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    const review = screen.getByTestId('passkey-speed-up');
    expect(within(review).getByText(speedUpErrorMessage(waitRefusal('SpendLockBusy', 503)))).toBeInTheDocument();
    expect(within(review).getByLabelText('Fee rate (sat/vB)')).toHaveValue('10');
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
    expect(mockSign).not.toHaveBeenCalled();
  });
});

describe('the helpers of the review', () => {
  // Every sentence and label of the speed-up this pull request adds or changes, as the customer reads it in English (the
  // tests above compare most of them with their constants only).
  // Every text of the speed-up, derived from the modules that hold them: each must be pinned here, so a text added or
  // changed there and not here fails.
  it('writes every text of the speed-up as it reads, and pins every one the modules hold', () => {
    const pinned = new Set<unknown>();
    const pin = (value: unknown) => {
      pinned.add(value);
      return expect(value);
    };
    pin(SPEED_UP_TITLE_OUTGOING).toBe('Speed up this payment?');
    pin(SPEED_UP_TITLE_INCOMING).toBe('Speed up this incoming payment?');
    pin(SPEED_UP_PAGE_OUTGOING).toBe('Speed up payment');
    pin(SPEED_UP_PAGE_INCOMING).toBe('Speed up incoming payment');
    pin(SPEED_UP_PAGE_SALE).toBe('Speed up sale');
    pin(SPEED_UP_RATE).toBe('Fee rate');
    pin(SPEED_UP_PREVIOUS_RATE).toBe('previously {{rate}} sat/vB');
    pin(SPEED_UP_PAGE_BODY).toBe(
      'The wallet sends the payment again with a higher fee. Amount and recipient stay the same, only one of the two is confirmed.',
    );
    pin(SPEED_UP_BODY_OUTGOING).toBe(
      'The wallet sends this payment again with a higher network fee, so that it is confirmed sooner. Recipient and amount stay the same. Only one of the two transactions can be confirmed.',
    );
    pin(SPEED_UP_BODY_INCOMING).toBe(
      'The wallet sends the incoming amount on to itself with a higher network fee. That fee also pays for the incoming payment, so both are confirmed sooner.',
    );
    pin(SPEED_UP_INCOMING_HINT).toBe(
      'An unconfirmed incoming amount does not have to be sped up to be used. The wallet can usually send it on while it is unconfirmed, and Send shows whether that is possible right now.',
    );
    pin(SPEED_UP_PREPARING).toBe('Preparing the speed-up…');
    pin(SPEED_UP_SENDING).toBe('Sending the speed-up…');
    pin(SPEED_UP_SENT).toBe('The speed-up was sent. Its status is shown on this page.');
    pin(SPEED_UP_MAY_BE_SENT).toBe('The speed-up may have been sent. Try again submits this same speed-up again.');
    pin(SPEED_UP_NOT_SENT).toBe('The speed-up was not sent. Nothing changed for this transaction.');
    pin(SPEED_UP_REFUSED_AFTER_SENT).toBe(
      'The Bitcoin network had accepted this speed-up and now refuses it. It may still be confirmed. Please check the status in the history.',
    );
    pin(SPEED_UP_EXPIRED).toBe('This speed-up can no longer be sent. Nothing was sent.');
    pin(SPEED_UP_EXPIRED_NEW).toBe('Speed up prepares a new one.');
    pin(SPEED_UP_PREPARED_AGAIN).toBe(
      'This speed-up had to be prepared again. Nothing was sent. Check it and confirm again.',
    );
    pin(SPEED_UP_CHANGED).toBe('The details of the speed-up changed. Check them and confirm again.');
    pin(SPEED_UP_SIGN_CHECK_REFUSED).toBe(
      'This speed-up can no longer be signed. Nothing was sent, and this transaction stays as it is. Please start the speed-up again.',
    );
    pin(SPEED_UP_RATE_FUNDS).toBe(
      'At {{rate}} sat/vB the higher network fee cannot be paid from the confirmed coins of this wallet. A lower fee rate, still above the current one, may be payable.',
    );
    pin(SPEED_UP_RATE_EVERYTHING).toBe(
      'At {{rate}} sat/vB this payment cannot be sped up: it sent everything, and the wallet has no further confirmed coins worth more than their own network fee at this rate.',
    );
    pin(SPEED_UP_RATE_TOO_LARGE).toBe(
      'At {{rate}} sat/vB the speed-up would need more coins than fit into one transaction of this wallet. A lower fee rate may need fewer coins.',
    );
    pin(SPEED_UP_RATE_TOO_LARGE_AT_MIN).toBe(
      'At {{rate}} sat/vB the speed-up would need more coins than fit into one transaction of this wallet.',
    );
    pin(SPEED_UP_RATE_TOO_SMALL).toBe(
      'At {{rate}} sat/vB too little of this incoming amount would remain after the network fee. A lower fee rate, still above the rate it pays already, may speed it up.',
    );
    pin(SPEED_UP_ADDITIONAL_FEE).toBe('Additional network fee');
    pin(SPEED_UP_TOTAL_FEE).toBe('New total network fee');
    pin(SPEED_UP_REMAINING).toBe('Stays in your wallet');
    pin(SPEED_UP_OFFLINE).toBe('You are offline. Sending, receiving and changes need a connection.');
    pin(PASSKEY_ERROR_SPEED_UP_FUNDS).toBe(
      'The higher network fee cannot be paid from the confirmed coins of this wallet.',
    );
    pin(PASSKEY_ERROR_SPEED_UP_NOT_FOUND).toBe(
      'This transaction cannot be sped up here: it is not among the recent payments this wallet sent.',
    );
    pin(PASSKEY_ERROR_SPEED_UP_TOO_LARGE).toBe(
      'The speed-up would be too large for one transaction of this wallet. It cannot be prepared.',
    );
    pin(PASSKEY_ERROR_SPEED_UP_CHAIN).toBe(
      'This transaction depends on too many unconfirmed transactions. Please wait for a confirmation and try again.',
    );
    pin(SPED_UP_TX).toBe('Faster transaction');
    pin(CONFIRMED_WITHOUT_SPEED_UP).toBe('Confirmed, without the speed-up');
    pin(SPEED_UP_TEXTS.pending).toBe('A faster version of this payment is being sent. It waits for confirmation.');
    pin(SPEED_UP_TEXTS.spedUp).toBe('This payment was confirmed with the higher network fee.');
    pin(SPEED_UP_TEXTS.confirmedFirst).toBe(
      'This payment was confirmed before its faster version. It was confirmed without the speed-up.',
    );
    pin(SPEED_UP_TEXTS.failed).toBe(
      'The Bitcoin network refused the faster transaction. The original one is still waiting for confirmation.',
    );
    pin(SPEED_UP_TEXTS.notSent).toBe(
      'The faster transaction could not be sent. The original one is still waiting for confirmation.',
    );
    pin(CHILD_TEXTS.before).toBe(
      'This payment was confirmed before the transaction that was meant to speed it up. It was confirmed without the speed-up.',
    );
    pin(CHILD_TEXTS.pending).toBe(
      'A transaction that speeds up this payment is being sent. It waits for confirmation.',
    );
    pin(CHILD_TEXTS.confirmed).toBe(
      'This payment and the transaction that was meant to speed it up are both confirmed.',
    );
    pin(CHILD_TEXTS.refused).toBe(
      'The Bitcoin network refused the transaction that was meant to speed up this payment. This payment is still waiting for confirmation.',
    );
    pin(CHILD_TEXTS.notSent).toBe(
      'The transaction that was meant to speed up this payment could not be sent. This payment is still waiting for confirmation.',
    );
    pin(CHILD_TEXTS.cancelling).toBe(
      'The transaction that was meant to speed up this payment is being cancelled. This payment is still waiting for confirmation.',
    );
    pin(CHILD_TEXTS.cancellingAfter).toBe(
      'This payment is confirmed. The transaction that was meant to speed it up is being cancelled.',
    );
    pin(CHILD_TEXTS.cancelled).toBe('The transaction that was meant to speed up this payment was cancelled.');
    pin(CHILD_OWN_TEXTS.pending).toBe(
      'This transfer to your wallet was made to speed up an incoming payment. It waits for confirmation.',
    );
    pin(CHILD_OWN_TEXTS.before).toBe(
      'The incoming payment was confirmed without this transfer. This transfer now only moves the amount within your wallet and waits for confirmation.',
    );
    pin(CHILD_OWN_TEXTS.after).toBe(
      'The incoming payment was confirmed without this transfer. This transfer only moved the amount within your wallet and was confirmed later.',
    );
    pin(CHILD_OWN_TEXTS.together).toBe(
      'This transfer to your wallet sped up an incoming payment. Both were confirmed in the same block.',
    );
    pin(CHILD_OWN_TEXTS.confirmed).toBe(
      'This transfer to your wallet was made to speed up an incoming payment. It was confirmed.',
    );
    pin(CHILD_OWN_TEXTS.refused).toBe(
      'The Bitcoin network refused this transfer to your wallet. It does not speed up the incoming payment.',
    );
    pin(CHILD_OWN_TEXTS.notSent).toBe(
      'This transfer to your wallet could not be sent. It does not speed up the incoming payment.',
    );
    pin(SALE_SPEEDING_UP).toBe('Sale is being sped up…');
    pin(SALE_CONFIRMED_WITHOUT_SPEED_UP).toBe('Sale confirmed without the speed-up, DFX is processing it');
    pin(SALE_SPEED_UP_TEXTS.pending).toBe('A faster version of this sale is being sent. It waits for confirmation.');
    pin(SALE_SPEED_UP_TEXTS.spedUp).toBe('This sale was confirmed with the higher network fee. DFX is processing it.');
    pin(SALE_SPEED_UP_TEXTS.confirmedFirst).toBe(
      'This sale was confirmed before its faster version. It was confirmed without the speed-up. DFX is processing it.',
    );
    pin(SALE_SPEED_UP_TEXTS.failed).toBe(
      'The Bitcoin network refused the faster transaction. The sale is still waiting for confirmation.',
    );
    pin(SALE_SPEED_UP_TEXTS.notSent).toBe(
      'The faster transaction could not be sent. The sale is still waiting for confirmation.',
    );
    pin(SALE_SPEED_UP_RATE_EVERYTHING).toBe(
      'At {{rate}} sat/vB this sale cannot be sped up: it sold everything, and the wallet has no further confirmed coins worth more than their own network fee at this rate.',
    );
    pin(SALE_SPEED_UP_REVIEW_TITLE).toBe('Speed up this sale?');
    pin(SALE_SPEED_UP_REVIEW_BODY).toBe(
      'The wallet sends the payment of this sale to DFX again with a higher network fee, so that it is confirmed sooner. The amount sold stays the same. Only one of the two transactions can be confirmed.',
    );
    pin(speedUpTexts.SPEED_UP_AMOUNT).toBe('Amount');
    pin(speedUpTexts.SPEED_UP_APPLY).toBe('Apply');
    pin(speedUpTexts.SPEED_UP_CONFIRM).toBe('Speed up');
    pin(speedUpTexts.SPEED_UP_CURRENT_RATE).toBe('Current fee rate');
    pin(speedUpTexts.SPEED_UP_KEEP).toBe('Keep as it is');
    pin(speedUpTexts.SPEED_UP_NEW_RATE).toBe('New fee rate');
    pin(speedUpTexts.SPEED_UP_RATE_ABOVE_MAX).toBe(
      'At {{requested}} sat/vB this speed-up is not possible, and the next fee rate to try, {{rate}} sat/vB, is above {{max}} sat/vB, the highest fee rate offered here.',
    );
    pin(speedUpTexts.SPEED_UP_RATE_FUNDS_AT_MIN).toBe(
      'At {{rate}} sat/vB the higher network fee cannot be paid from the confirmed coins of this wallet.',
    );
    pin(speedUpTexts.SPEED_UP_RATE_ANCESTORS).toBe(
      'At {{rate}} sat/vB the speed-up would depend on too many unconfirmed transactions. A lower fee rate may fit.',
    );
    pin(speedUpTexts.SPEED_UP_RATE_ANCESTORS_AT_MIN).toBe(
      'At {{rate}} sat/vB the speed-up would depend on too many unconfirmed transactions.',
    );
    pin(SPEED_UP_NOT_OFFERED_NOW).toBe('This transaction cannot be sped up right now. Nothing was sent.');
    pin(SPEED_UP_READ_FAILED).toBe(
      'The latest state of this transaction could not be loaded, so the speed-up was stopped. Nothing was sent.',
    );
    pin(speedUpTexts.SPEED_UP_END_LEAD).toBe('Your last attempt to speed up this transaction ended with this message:');
    pin(speedUpTexts.SPEED_UP_RATE_MIN).toBe(
      'At {{requested}} sat/vB this speed-up is not possible. The next fee rate to try is {{rate}} sat/vB.',
    );
    pin(speedUpTexts.SPEED_UP_RATE_NOT_OFFERED).toBe(
      'At {{rate}} sat/vB this transaction cannot be sped up, and no other fee rate can be chosen here right now. Please try again later.',
    );
    pin(speedUpTexts.SPEED_UP_RATE_PAID).toBe(
      'At {{rate}} sat/vB this transaction cannot be sped up. Only a higher fee rate can speed it up.',
    );
    pin(speedUpTexts.SPEED_UP_RATE_PAID_AT_MAX).toBe('No fee rate up to {{max}} sat/vB can speed up this transaction.');
    pin(speedUpTexts.SPEED_UP_RECIPIENT).toBe('Recipient');
    pin(speedUpTexts.SPEED_UP_RETRY).toBe('Try again');
    pin(speedUpTexts.SPEED_UP_SWITCHED_OFF).toBe('Speeding up is not available right now. Nothing was sent.');
    pin(stateTexts.INCOMING_TX).toBe('Incoming transaction');
    pin(stateTexts.SPEEDING_UP_TITLE).toBe('Speeding up…');
    pin(stateTexts.SPEED_UP).toBe('Speed up');
    pin(stateTexts.CHILD_TEXTS.together).toBe(
      'This payment was confirmed together with the transaction that sped it up.',
    );
    pin(stateTexts.CHILD_TEXTS.without).toBe('This payment was confirmed without the speed-up.');
    pin(errorTexts.PASSKEY_ERROR_SPEED_UP_ALREADY_SPENT).toBe(
      'The amount of this transaction is already used by another payment, so it cannot be sped up now.',
    );
    pin(errorTexts.PASSKEY_ERROR_SPEED_UP_ANCESTRY).toBe(
      'Not everything about this transaction or the unconfirmed transactions it depends on is known yet, so it cannot be sped up now. Please try again later.',
    );
    pin(errorTexts.PASSKEY_ERROR_SPEED_UP_CONFIRMED).toBe(
      'This transaction is already confirmed. It does not need to be sped up.',
    );
    pin(errorTexts.PASSKEY_ERROR_SPEED_UP_MISMATCH).toBe(
      'The prepared speed-up does not match this transaction. Nothing was signed.',
    );
    pin(errorTexts.PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE).toBe('This transaction cannot be sped up.');
    pin(errorTexts.PASSKEY_ERROR_SPEED_UP_NO_FUNDS).toBe(
      'This payment sent everything, and the wallet has no further confirmed coins for the higher network fee.',
    );
    pin(errorTexts.PASSKEY_ERROR_SPEED_UP_OWN_PAYMENT).toBe(
      'This transaction is a payment your account sent. It cannot be sped up as an incoming transaction here.',
    );
    pin(errorTexts.PASSKEY_ERROR_SPEED_UP_RATE_PAID).toBe(
      'This transaction cannot be sped up at this fee rate. Only a higher fee rate can speed it up.',
    );
    pin(errorTexts.PASSKEY_ERROR_SPEED_UP_RATE_TOO_LOW).toBe(
      'The new fee rate must be higher than the current one. Choose a higher fee rate.',
    );
    pin(errorTexts.PASSKEY_ERROR_SPEED_UP_SENDER_REPLACED).toBe(
      'This transaction was replaced, or is being replaced, by another transaction, or the Bitcoin network dropped it. It cannot be sped up.',
    );
    pin(errorTexts.PASSKEY_ERROR_SPEED_UP_SPED_UP).toBe('A faster version of this transaction takes its place.');
    pin(errorTexts.PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD).toBe(
      'Another payment already spends part of this transaction, so it cannot be sped up now.',
    );
    pin(errorTexts.PASSKEY_ERROR_SPEED_UP_TOO_SMALL).toBe(
      'Too little of this incoming amount would remain after the network fee at this fee rate.',
    );
    pin(errorTexts.PASSKEY_ERROR_TOO_MANY_ADDRESSES).toBe(
      'The service cannot follow more addresses for this wallet right now. Please try again later.',
    );
    pin(REPLACED_BY_FASTER).toBe('Replaced by the faster transaction');
    const derived = exportedSpeedUpTexts();
    expect(derived.length).toBeGreaterThan(80);
    expect(derived.filter((each) => !pinned.has(each.text)).map((each) => each.name)).toEqual([]);
  });

  // The changed prepares here change one figure each, so each figure is shown to be compared on its own: inputs of the
  // comparison, no answer wallet-api sends (which changes several figures together).
  it('compares a second prepare with the shown one', () => {
    const shown = prepared() as never;
    expect(sameSpeedUp(prepared({}, 'other') as never, shown)).toBe(true);
    for (const change of [{ fee: 1 }, { destination: OWN }, { amount: 1 }, { remaining: 1 }]) {
      expect(sameSpeedUp(prepared(change) as never, shown)).toBe(false);
    }
    // Another recipient or amount the device proved is another speed-up, whatever wallet-api's figures say.
    expect(sameSpeedUp(prepared({}, 'other', { destination: OWN }) as never, shown)).toBe(false);
    expect(sameSpeedUp(prepared({}, 'other', { amount: 1n }) as never, shown)).toBe(false);
    expect(sameSpeedUp(preparedChild() as never, shown)).toBe(false);
    expect(sameSpeedUp(shown, preparedChild() as never)).toBe(false);
    expect(sameSpeedUp(preparedChild({}, 'other') as never, preparedChild() as never)).toBe(true);
    // The same figures in the other direction are another speed-up.
    expect(sameSpeedUp({ ...prepared(), direction: 'incoming' } as never, shown)).toBe(false);
    // Every figure the review shows is compared (shownFigures), not only the fee: the same fee with another rate paid
    // now, another new rate or another additional fee is shown anew (the live version changed meanwhile).
    for (const change of [{ currentFeeRate: 7.9, currentFee: 1_110 }, { feeRate: 10.1 }, { additionalFee: 300 }]) {
      expect(sameSpeedUp(prepared(change) as never, shown)).toBe(false);
    }
    // Another replaced version is another speed-up.
    expect(sameSpeedUp(prepared({ currentTxid: S }) as never, prepared({ currentTxid: P }) as never)).toBe(false);
    expect(sameSpeedUp(prepared({ currentTxid: P }, 'x') as never, prepared({ currentTxid: P }) as never)).toBe(true);
  });

  it('compares the values in the display currency the review shows, and only those', () => {
    const shown = prepared(fiatPair('29.01', '1.02')) as never;
    expect(speedUpFiat(shown, 'CHF')).toBeDefined();
    expect(sameSpeedUp(prepared(fiatPair('29.01', '1.02'), 'x') as never, shown, 'CHF')).toBe(true);
    // A pair that no longer binds the checked sats shows no value any more: another review.
    expect(sameSpeedUp(prepared(fiatPair('29.01', '500.00'), 'x') as never, shown, 'CHF')).toBe(false);
    // Without a display currency no value is shown, so none is compared.
    expect(sameSpeedUp(prepared(fiatPair('29.01', '500.00'), 'x') as never, shown)).toBe(true);
    // The hint that a value is a test value is shown with the values: another flag is another review.
    const tested = prepared({ fiat: { chf: { amount: '29.01', fee: '1.02' }, testValue: true } }) as never;
    expect(
      sameSpeedUp(
        prepared({ fiat: { chf: { amount: '29.01', fee: '1.02' }, testValue: false } }, 'x') as never,
        tested,
        'CHF',
      ),
    ).toBe(false);
    expect(
      sameSpeedUp(
        prepared({ fiat: { chf: { amount: '29.01', fee: '1.02' }, testValue: true } }, 'x') as never,
        tested,
        'CHF',
      ),
    ).toBe(true);
    // No flag and `false` both show no hint: the same review.
    expect(
      sameSpeedUp(
        prepared({ fiat: { chf: { amount: '29.01', fee: '1.02' } } }, 'x') as never,
        prepared({ fiat: { chf: { amount: '29.01', fee: '1.02' }, testValue: false } }) as never,
        'CHF',
      ),
    ).toBe(true);
    expect(shownFigures(shown, 'CHF').map((figure) => figure.label)).toEqual([
      SPEED_UP_CURRENT_RATE,
      SPEED_UP_NEW_RATE,
      SPEED_UP_ADDITIONAL_FEE,
      SPEED_UP_TOTAL_FEE,
      SPEED_UP_RECIPIENT,
      SPEED_UP_AMOUNT,
      SPEED_UP_REMAINING,
    ]);
    expect(shownFigures(preparedChild() as never, undefined).map((figure) => figure.label)).not.toContain(
      SPEED_UP_RECIPIENT,
    );
  });

  it('reads the lowest rate only from a refusal FeeRateTooLow with a finite number', () => {
    expect(lowestReplacementRate({ code: 'FeeRateTooLow', min: 2.1 })).toBe(2.1);
    for (const error of [
      { code: 'FeeRateTooLow', min: Infinity },
      { code: 'FeeRateTooLow', min: '2.1' },
      { code: 'FeeRateTooLow' },
      { code: 'FeeRateOutOfRange', min: 2.1 },
      null,
      undefined,
      'FeeRateTooLow',
    ]) {
      expect(lowestReplacementRate(error)).toBeUndefined();
    }
  });

  it('bounds the rate by wallet-api’s limits, the fees, or the package limits, with no floor of its own', () => {
    // wallet-api's newest word on the limits (a prepare's `feeRateLimits` or a FeeRateOutOfRange's bounds) as it is: a
    // replacement's floor (current rate + 0.1) is wallet-api's word (FeeRateTooLow), and a child's lowest rate too
    // (ParentFeeSufficient), never derived from `currentFeeRate`, which on a wallet-api before DFXswiss/wallet-api#204
    // could lie far above a rate it accepted (the function takes no prepare at all).
    expect(speedUpRateBounds({ min: 1, max: 100 }, undefined)).toEqual({ min: 1, max: 100 });
    // Both present and different: wallet-api's newest word wins over GET fees, read when the review opened.
    expect(speedUpRateBounds({ min: 2, max: 80 }, { custom: { min: 3, max: 50 } })).toEqual({ min: 2, max: 80 });
    expect(speedUpRateBounds(undefined, { custom: { min: 3, max: 50 } })).toEqual({ min: 3, max: 50 });
    // Neither word of wallet-api: no bounds at all, none of the app's own (it fails closed).
    expect(speedUpRateBounds(undefined, undefined)).toBeUndefined();
    expect(speedUpRateBounds(undefined, {} as never)).toBeUndefined();
  });

  it('binds wallet-api’s values to the checked sats: the proven amount or the child’s output, and the new fee', () => {
    const chf = (amount: string, fee: string) => ({ fiat: { chf: { amount, fee } } });
    // A payment: 40,000 sat proven by the device, 1,410 sat fee.
    expect(speedUpFiat(prepared(fiatPair('29.01', '1.02')) as never, 'CHF')).toEqual({
      amount: '29.01',
      fee: '1.02',
      testValue: false,
      stale: false,
    });
    // A fee value that does not fit 1,410 sat, an amount value that does not fit 40,000 sat: neither shows.
    expect(speedUpFiat(prepared(fiatPair('29.01', '500.00')) as never, 'CHF')).toBeUndefined();
    expect(speedUpFiat(prepared(chf('9000.00', '1.02')) as never, 'CHF')).toBeUndefined();
    // Bound to the amount the device proved, never to wallet-api's figure of the prepare (here 4,000 sat).
    expect(speedUpFiat(prepared({ amount: 4_000, ...chf('2.90', '1.02') }) as never, 'CHF')).toBeUndefined();
    expect(speedUpFiat(prepared({ amount: 4_000, ...chf('29.01', '1.02') }) as never, 'CHF')).toBeDefined();
    // A child: its output of 57,631 sat and its fee of 2,369 sat.
    expect(speedUpFiat(preparedChild(chf('41.80', '1.72')) as never, 'CHF')).toEqual({
      amount: '41.80',
      fee: '1.72',
      testValue: false,
      stale: false,
    });
    expect(speedUpFiat(preparedChild(chf('41.80', '5.00')) as never, 'CHF')).toBeUndefined();
    // No display currency, no values, or none for the display currency.
    expect(speedUpFiat(prepared(chf('29.01', '1.02')) as never, undefined)).toBeUndefined();
    expect(speedUpFiat(prepared() as never, 'CHF')).toBeUndefined();
    expect(speedUpFiat(prepared(chf('29.01', '1.02')) as never, 'EUR')).toBeUndefined();
  });

  it('names a speed-up refusal by its own text where the send flow’s text would not be true', () => {
    expect(speedUpErrorMessage(refusal(422, 'PsbtTooLarge'))).toBe(PASSKEY_ERROR_SPEED_UP_TOO_LARGE);
    expect(speedUpErrorMessage(refusal(404, 'PaymentNotFound'))).toBe(PASSKEY_ERROR_SPEED_UP_NOT_FOUND);
    expect(speedUpErrorMessage(refusal(409, 'PaymentAlreadyConfirmed'))).toBe(PASSKEY_ERROR_SPEED_UP_CONFIRMED);
    expect(speedUpErrorMessage(new Error('broken'))).toBe(PASSKEY_ERROR_FALLBACK);
    expect(speedUpErrorMessage(refusal(422, 'toString'))).toBe(PASSKEY_ERROR_FALLBACK);
  });

  it('reads the display currency as the receipt does', async () => {
    // walletDataCentral off: the device's choice, CHF without one.
    flags.walletDataCentral = false;
    localStorage.setItem('dfx.wallet.currency', 'EUR');
    expect(await speedUpCurrency()).toBe('EUR');
    localStorage.setItem('dfx.wallet.currency', 'USD');
    expect(await speedUpCurrency()).toBe('USD');
    localStorage.removeItem('dfx.wallet.currency');
    expect(await speedUpCurrency()).toBe('CHF');
    expect(mockWalletSettings).not.toHaveBeenCalled();
    flags.walletDataCentral = true;
    mockWalletSettings.mockResolvedValueOnce({ currency: 'EUR' });
    expect(await speedUpCurrency()).toBe('EUR');
    mockWalletSettings.mockResolvedValueOnce({ currency: 'XYZ' });
    expect(await speedUpCurrency()).toBe('CHF');
    mockWalletSettings.mockRejectedValueOnce(new Error('403'));
    expect(await speedUpCurrency()).toBe('CHF');
    setOpenPasskey(undefined);
    expect(await speedUpCurrency()).toBe('CHF');
  });

  it('shows wallet-api’s values in the display currency only while it sends some, with the test-value hint', async () => {
    flags.walletFiatValues = true;
    flags.walletDataCentral = true;
    mockWalletSettings.mockResolvedValue({ currency: 'CHF' });
    mockPrepareSpeedUp.mockResolvedValueOnce(
      prepared({ fiat: { chf: { amount: '29.01', fee: '1.02' }, sourceTime: 't', stale: false, testValue: true } }),
    );
    await renderPage();
    await openReview();
    const review = screen.getByTestId('passkey-speed-up');
    expect(within(review).getByText(SPEED_UP_TOTAL_FEE).nextSibling).toHaveTextContent('1.02');
    expect(within(review).getByText(SPEED_UP_AMOUNT).nextSibling).toHaveTextContent('29.01');
    expect(review.textContent).toMatch(/test/i);
  });

  it('shows no value in the display currency where wallet-api’s pair does not fit the checked sats', async () => {
    flags.walletFiatValues = true;
    flags.walletDataCentral = true;
    mockWalletSettings.mockResolvedValue({ currency: 'CHF' });
    for (const values of [
      { amount: '29.01', fee: '500.00' },
      { amount: '9000.00', fee: '1.02' },
    ]) {
      mockPrepareSpeedUp.mockResolvedValueOnce(prepared({ fiat: { chf: values, testValue: true } }));
      const page = await renderPage();
      await openReview();
      const review = screen.getByTestId('passkey-speed-up');
      // Both lines of the pair are hidden, and so is the test-value hint that belongs to them.
      expect(within(review).getByText(SPEED_UP_TOTAL_FEE).nextSibling?.textContent).toBe('0.0000141 BTC');
      expect(within(review).getByText(SPEED_UP_AMOUNT).nextSibling?.textContent).toBe('0.0004 BTC');
      expect(review.textContent).not.toMatch(/CHF|test/i);
      page.unmount();
    }
  });

  it('renders the review on its own with the props of the page', async () => {
    const send = {
      receiveAccount: mockReceiveAccount,
      fees: mockFees,
      prepareSpeedUp: mockPrepareSpeedUp,
      cancel: mockRelease,
    };
    const onClose = jest.fn();
    render(
      <PasskeySpeedUp
        target={{ direction: 'outgoing', txid: P }}
        send={send as never}
        t={(text) => text}
        locale="de-CH"
        online
        switchOn
        onClose={onClose}
        onSent={jest.fn()}
        onRefused={jest.fn()}
        onEnded={jest.fn()}
        onWithdrawn={jest.fn()}
        onAccount={() => true}
      />,
    );
    await settle();
    await waitFor(() => expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('10'));
    // Keep releases the shown preview itself, also while the page keeps the review mounted.
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_KEEP }));
    await settle();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockRelease).toHaveBeenCalledWith('su-1');
  });
});

describe('the entry of a payment with a speed-up', () => {
  it('reads title and status from the state of the speed-up', () => {
    const row = outRow() as never;
    expect(entryStatus(row, payment(), undefined, 'pending')).toEqual({
      title: SPEEDING_UP_TITLE,
      status: SPEEDING_UP_TITLE,
      waiting: true,
      over: false,
    });
    expect(entryStatus(row, payment(), undefined, 'spedUp')).toMatchObject({ status: 'Confirmed', over: true });
    expect(entryStatus(row, payment(), undefined, 'confirmedFirst')).toMatchObject({
      status: CONFIRMED_WITHOUT_SPEED_UP,
      waiting: false,
    });
    expect(entryStatus(row, payment(), undefined, 'failed')).toMatchObject({ waiting: true });
  });

  it('keeps a faster version a payment to its recipient and a child a transfer to the wallet itself', () => {
    followWalletConfig(speedUpConfig({ bitcoinSpeedUp: true }) as never);
    expect(outgoingRow(faster())).toMatchObject({ direction: 'outgoing', netAmount: -41_410 });
    expect(outgoingRow(payment({ parentTxid: PARENT }))).toMatchObject({ direction: 'self', netAmount: -282 });
    // The row decides, not the last config read; a replacement without `replacementKind` (wallet-api's switch off) is
    // a cancellation that pays the wallet itself, as on develop.
    followWalletConfig(speedUpConfig({ bitcoinSpeedUp: false }) as never);
    expect(outgoingRow(faster())).toMatchObject({ direction: 'outgoing', netAmount: -41_410 });
    expect(outgoingRow(faster({ replacementKind: undefined }))).toMatchObject({ direction: 'self', netAmount: -1_410 });
  });
});

// A config read of wallet-api, failed, late or cancelled, never changes how a shown answer is read: the rows say what
// they are by their own fields (passkey-speed-up-state.ts). The read only switches what is offered.
describe('a config read never re-labels a shown answer', () => {
  const confirmedSpeedUp = () =>
    account(
      [outRow(S, true, 1_410)],
      [payment({ status: 'replaced', currentTxid: S, speedUp: undefined }), faster({ status: 'confirmed' })],
    );
  const deferredConfig = () => {
    let resolve: (value: unknown) => void = () => undefined;
    let reject: (error: unknown) => void = () => undefined;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  it('keeps a confirmed speed-up after a failed refresh that followed a successful read', async () => {
    mockReceiveAccount.mockResolvedValue(confirmedSpeedUp());
    await renderPage(P);
    const shown = () => {
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sent Bitcoin');
      expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(SPEED_UP_TEXTS.spedUp);
      expect(screen.getAllByText('Network fee')[0].nextSibling?.textContent).toBe('0.0000141 BTC');
      expect(screen.queryByText('Cancelled')).not.toBeInTheDocument();
    };
    shown();
    mockGetConfig.mockRejectedValueOnce(new Error('offline'));
    await act(async () => publishLiveVersion());
    await settle();
    expect(speedUpEnabled()).toBe(false);
    shown();
  });

  it('keeps «Speeding up…» and the live version, and takes only the offer away, after a failed refresh', async () => {
    mockReceiveAccount.mockResolvedValue(
      account([outRow(S, false, 1_410)], [payment({ currentTxid: S, speedUp: { possible: true } }), faster()]),
    );
    await renderPage(P);
    expect(screen.getByRole('button', { name: SPEED_UP })).toBeInTheDocument();
    mockGetConfig.mockRejectedValueOnce(new Error('offline'));
    await act(async () => publishLiveVersion());
    await settle();
    // The offer goes; the rows stay as they were read.
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(SPEEDING_UP_TITLE);
    expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(SPEED_UP_TEXTS.pending);
    expect(screen.getAllByText('Network fee')[0].nextSibling?.textContent).toBe('0.0000141 BTC');
  });

  it('lets neither the late answer nor the failure of a cancelled read set the switch', async () => {
    for (const settleOld of ['resolve', 'reject'] as const) {
      const old = deferredConfig();
      mockGetConfig.mockReset();
      mockGetConfig.mockReturnValueOnce(old.promise);
      mockGetConfig.mockResolvedValue(speedUpConfig({ bitcoinSpeedUp: true }));
      mockReceiveAccount.mockResolvedValue(account([outRow()], [payment()]));
      const view = render(<PasskeyTxDetail id={P} onBack={jest.fn()} onUnknown={jest.fn()} />);
      await settle();
      // A live event starts a newer read before the first one answered: the first one is cancelled.
      await act(async () => publishLiveVersion());
      await settle();
      expect(speedUpEnabled()).toBe(true);
      expect(screen.getByRole('button', { name: SPEED_UP })).toBeInTheDocument();
      await act(async () => {
        if (settleOld === 'resolve') old.resolve(speedUpConfig({ bitcoinSpeedUp: false }));
        else old.reject(new Error('late failure'));
      });
      await settle();
      expect(speedUpEnabled()).toBe(true);
      expect(screen.getByRole('button', { name: SPEED_UP })).toBeInTheDocument();
      view.unmount();
    }
  });
});

// The state tables of the pull request text, executable: every reachable row renders both pages and checks the sentence,
// the card of the faster or child transaction and the buttons offered.
const E = 'e'.repeat(64);
const F = 'f'.repeat(64);
const T = '7'.repeat(64);
const X = '9'.repeat(64);
type Offers = readonly [speedUp: number, cancel: number];
type Card = readonly [txid: string, status: string, fee: string];

// wallet-api's answer for a row: `speedUp` (null: possible) and `cancellable`.
const api = (reason: string | null, cancellable: boolean) => ({
  cancellable,
  speedUp: reason === null ? { possible: true } : { possible: false, reason },
});
const LIVE = api(null, true);
const chainOf = (txid: string, fee: number, height: number | null, direction = 'self') => ({
  txid,
  confirmed: height !== null,
  height,
  time: height === null ? null : 1_765_756_800 + (height - 120) * 600,
  netAmount: direction === 'self' ? -fee : -(40_000 + fee),
  fee,
  direction,
});
const cancellationOf = (state: 'pending' | 'cancelled' | 'confirmedFirst' | 'failed', txid = X) => ({
  txid,
  state,
  fee: 2_000,
  refund: 56_336,
  reason: null,
});

function expectState(text: string | null): void {
  const states = screen.queryAllByTestId('passkey-speed-up-state');
  if (text === null) expect(states).toHaveLength(0);
  else {
    expect(states).toHaveLength(1);
    expect(states[0]).toHaveTextContent(text);
  }
}

function expectCard(card: Card | null): void {
  if (card === null) {
    expect(screen.queryByTestId('passkey-speed-up-txs')).not.toBeInTheDocument();
    return;
  }
  const replacement = within(screen.getByTestId('passkey-speed-up-txs')).getByTestId('passkey-tx-replacement');
  expect(replacement).toHaveTextContent(card[0]);
  expect(replacement).toHaveTextContent(card[2]);
  expect(within(replacement).getByTestId('passkey-tx-replacement-status')).toHaveTextContent(card[1]);
}

function expectNote(note: keyof typeof CANCELLATION_TEXTS | null): void {
  if (note === null) expect(screen.queryByTestId('passkey-cancellation')).not.toBeInTheDocument();
  else expect(screen.getByTestId('passkey-cancellation')).toHaveTextContent(CANCELLATION_TEXTS[note].split('{{')[0]);
}

function expectOffers([speedUp, cancel]: Offers, reason: string | null): void {
  expect(screen.queryAllByRole('button', { name: SPEED_UP })).toHaveLength(speedUp);
  expect(screen.queryAllByRole('button', { name: CANCEL_PAYMENT })).toHaveLength(cancel);
  if (reason === null) expect(screen.queryByTestId('passkey-speed-up-reason')).not.toBeInTheDocument();
  else expect(screen.getByTestId('passkey-speed-up-reason')).toHaveTextContent(reason);
}

// The title of each page of the two tables (a child whose faster version is in a block reads «Sent to yourself»).
// 'SENT': «Sent Bitcoin» for a payment, «Sent to yourself» for a child.
const OUTGOING_PAGE_TITLES: Record<string, string | ((kind: 'payment' | 'child') => string)> = {
  queued: 'Being sent',
  broadcast: 'SENT',
  'broadcast, in a block (outbox behind)': 'SENT',
  'broadcast, cancellation waits': 'Cancelling…',
  'broadcast, cancellation waits, the payment in a block (outbox behind)': 'SENT',
  'broadcast, cancellation waits, the cancellation in a block (outbox behind)': (kind) =>
    kind === 'child' ? 'Cancelled' : 'Cancelling…',
  'replaced, cancellation confirmed': 'Cancelled',
  'replaced, cancellation confirmed, the payment in a block (after a reorg)': 'SENT',
  'confirmed before its cancellation': 'SENT',
  'broadcast, cancellation refused': 'SENT',
  'broadcast, cancellation refused, the payment in a block (outbox behind)': 'SENT',
  'broadcast, one faster version waits': 'Speeding up…',
  'broadcast, one faster version queued': 'Speeding up…',
  'broadcast, one faster version queued, cancellation refused': 'Speeding up…',
  'broadcast, one faster version in a block (outbox behind)': 'SENT',
  'broadcast, one faster version waits, cancellation waits': 'Cancelling…',
  'broadcast, one faster version waits, cancellation waits, the faster version in a block (outbox behind)': 'SENT',
  'broadcast, one faster version waits, cancellation waits, the cancellation in a block (outbox behind)': 'Cancelled',
  'replaced, the faster version replaced, cancellation confirmed': 'Cancelled',
  'replaced, the faster version replaced, cancellation confirmed, the faster version in a block (after a reorg)':
    'SENT',
  'broadcast, one faster version waits, cancellation refused': 'Speeding up…',
  'broadcast, one faster version waits, cancellation refused, the faster version in a block (outbox behind)': 'SENT',
  'replaced, one faster version confirmed': 'SENT',
  'replaced, one faster version confirmed before the cancellation': 'SENT',
  'replaced, two faster versions, the older confirmed': 'SENT',
  'replaced, two faster versions, the newer confirmed': 'SENT',
  'broadcast, two faster versions, the newer waits': 'Speeding up…',
  'broadcast, two faster versions, the newer refused, the older waits': 'Speeding up…',
  'broadcast, the faster version refused': 'SENT',
  'broadcast, the faster version not sent': 'SENT',
  'broadcast, the faster version refused, cancellation waits': 'Cancelling…',
  'broadcast, the faster version refused, cancellation waits, the payment in a block (outbox behind)': 'SENT',
  'replaced, the faster version refused, cancellation confirmed': 'Cancelled',
  'replaced, the faster version refused, cancellation confirmed, the payment in a block (after a reorg)': 'SENT',
  'confirmed, the faster version refused, before the cancellation': 'SENT',
  'broadcast, the faster version refused, cancellation refused': 'SENT',
  confirmed: 'SENT',
  'confirmed, the faster version refused': 'SENT',
  'broadcast, one faster version waits, the payment in a block (outbox behind)': 'SENT',
  // A payment to a recipient has an open outcome; a child pays the wallet itself and keeps the refusal.
  'refused by the network': (kind) => (kind === 'child' ? 'Refused by the Bitcoin network' : PAYMENT_NOT_FINAL),
  'not sent': (kind) => (kind === 'child' ? 'Could not be sent' : PAYMENT_NOT_FINAL),
};
// The title of the child's own page (and of the page of its faster version) in the incoming table; the incoming
// payment's page is always «Received Bitcoin».
const CHILD_PAGE_TITLES: Record<string, string> = {
  'child queued': 'Being sent',
  'child broadcast': 'Sent to yourself',
  'child confirmed in the same block': 'Sent to yourself',
  'child confirmed later': 'Sent to yourself',
  'child refused': 'Refused by the Bitcoin network',
  'child not sent': 'Could not be sent',
  'child sped up, its faster version waits': 'Speeding up…',
  'child sped up, its faster version queued': 'Speeding up…',
  'child sped up, its faster version confirmed in the same block': 'Sent to yourself',
  'child sped up, its faster version confirmed later': 'Sent to yourself',
  'child sped up, its faster version refused': 'Sent to yourself',
  'child sped up, its faster version not sent': 'Sent to yourself',
  'child sped up twice, the newer waits': 'Speeding up…',
  'child sped up twice, the newer refused, the older waits': 'Speeding up…',
  'child sped up twice, the older confirmed later': 'Sent to yourself',
  'child sped up twice, the newer confirmed in the same block': 'Sent to yourself',
  'child sped up, its faster version in the same block, the outbox behind': 'Sent to yourself',
  'child sped up, its faster version confirmed later, not in the chain view': 'Sent to yourself',
  'child being cancelled': 'Cancelling…',
  'child cancelled': 'Cancelled',
  'child sped up, its faster version confirmed before the cancellation': 'Sent to yourself',
  'child sped up and being cancelled, its faster version in the same block (outbox behind)': 'Sent to yourself',
  'child being cancelled, the cancellation in a block (outbox behind)': 'Cancelled',
  'child being cancelled, the child in a block (outbox behind)': 'Sent to yourself',
  'child confirmed before its cancellation': 'Sent to yourself',
  'child confirmed later, the outbox naming an older block': 'Sent to yourself',
  'child confirmed later, the chain view behind': 'Sent to yourself',
};

describe('the incoming side: an incoming payment and its child, every reachable combination', () => {
  const C_FEE = '0.00001664 BTC';
  const E_FEE = '0.00003 BTC';
  const F_FEE = '0.00004 BTC';
  const kid = (change: Partial<WalletBitcoinOutgoing> = {}) =>
    payment({
      txid: CHILD,
      parentTxid: PARENT,
      destination: OWN,
      amount: 58_336,
      fee: 1_664,
      currentTxid: CHILD,
      ...LIVE,
      ...change,
    });
  // A faster version of the child: a speed-up row that replaces it (wallet-api speeds up a child like any payment).
  const kidFaster = (txid: string, change: Partial<WalletBitcoinOutgoing> = {}) =>
    payment({
      txid,
      prepareId: `prep-${txid[0]}`,
      fee: txid === E ? 3_000 : 4_000,
      createdAt: txid === E ? '2026-12-15T00:02:00.000Z' : '2026-12-15T00:03:00.000Z',
      destination: OWN,
      amount: 58_336,
      replacesTxid: CHILD,
      // wallet-api stores no parentTxid on a speed-up; it names the child it replaces.
      replacementKind: 'speedUp',
      currentTxid: txid,
      ...api('SpeedUpNotPossible', false),
      ...change,
    });
  // The child's cancellation: a replacement of it that pays everything back to the wallet.
  const kidCancel = (status: WalletBitcoinOutgoing['status']) =>
    payment({
      txid: X,
      prepareId: 'prep-x',
      fee: 2_000,
      createdAt: '2026-12-15T00:04:00.000Z',
      destination: OWN,
      amount: 56_336,
      status,
      replacesTxid: CHILD,
      replacementKind: 'cancel',
      currentTxid: X,
      ...api('SpeedUpNotPossible', false),
    });
  const DONE = api('PaymentAlreadyConfirmed', false);
  const SPENT = { possible: false, reason: 'OutputAlreadySpent' };
  const FREE = { possible: true };
  const PARENT_DONE = { possible: false, reason: 'ParentConfirmed' };

  // [row, incoming confirmed, incoming's speedUp, outbox rows, chain rows of the child side,
  //  incoming page: sentence, card, Speed up offered; child page: sentence, cancellation note, offers, reason]
  // Not reachable: a child, its faster version or its cancellation in a block while the incoming payment is not (each
  // spends an output of it).
  const rows: [
    string,
    boolean,
    { possible: boolean; reason?: string },
    WalletBitcoinOutgoing[],
    ReturnType<typeof chainOf>[],
    string | null,
    Card | null,
    number,
    string | null,
    keyof typeof CANCELLATION_TEXTS | null,
    Offers,
    string | null,
  ][] = [
    ['no child', false, FREE, [], [], null, null, 1, null, null, [0, 0], null],
    ['no child', true, PARENT_DONE, [], [], null, null, 0, null, null, [0, 0], null],
    [
      'child queued',
      false,
      SPENT,
      [kid({ status: 'queued', ...api('PaymentNotBroadcast', false) })],
      [],
      CHILD_TEXTS.pending,
      [CHILD, OUTGOING_TITLES.queued, C_FEE],
      0,
      CHILD_OWN_TEXTS.pending,
      null,
      [0, 0],
      null,
    ],
    [
      'child queued',
      true,
      PARENT_DONE,
      [kid({ status: 'queued', ...api('PaymentNotBroadcast', false) })],
      [],
      CHILD_TEXTS.before,
      [CHILD, OUTGOING_TITLES.queued, C_FEE],
      0,
      CHILD_OWN_TEXTS.before,
      null,
      [0, 0],
      null,
    ],
    [
      'child broadcast',
      false,
      SPENT,
      [kid()],
      [chainOf(CHILD, 1_664, null)],
      CHILD_TEXTS.pending,
      [CHILD, 'Unconfirmed', C_FEE],
      0,
      CHILD_OWN_TEXTS.pending,
      null,
      [1, 1],
      null,
    ],
    [
      'child broadcast',
      true,
      PARENT_DONE,
      [kid()],
      [chainOf(CHILD, 1_664, null)],
      CHILD_TEXTS.before,
      [CHILD, 'Unconfirmed', C_FEE],
      0,
      CHILD_OWN_TEXTS.before,
      null,
      [1, 1],
      null,
    ],
    [
      'child confirmed in the same block',
      true,
      PARENT_DONE,
      [kid({ status: 'confirmed', blockHeight: 120, ...DONE })],
      [chainOf(CHILD, 1_664, 120)],
      CHILD_TEXTS.together,
      [CHILD, 'Confirmed', C_FEE],
      0,
      CHILD_OWN_TEXTS.together,
      null,
      [0, 0],
      null,
    ],
    [
      'child confirmed later',
      true,
      PARENT_DONE,
      [kid({ status: 'confirmed', blockHeight: 121, ...DONE })],
      [chainOf(CHILD, 1_664, 121)],
      CHILD_TEXTS.after,
      [CHILD, 'Confirmed', C_FEE],
      0,
      CHILD_OWN_TEXTS.after,
      null,
      [0, 0],
      null,
    ],
    [
      'child refused',
      false,
      FREE,
      [kid({ status: 'rejected', ...api('SpeedUpNotPossible', false) })],
      [],
      CHILD_TEXTS.refused,
      [CHILD, 'Refused by the Bitcoin network', C_FEE],
      1,
      CHILD_OWN_TEXTS.refused,
      null,
      [0, 0],
      PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
    ],
    [
      'child refused',
      true,
      PARENT_DONE,
      [kid({ status: 'rejected', ...api('SpeedUpNotPossible', false) })],
      [],
      CHILD_TEXTS.without,
      [CHILD, 'Refused by the Bitcoin network', C_FEE],
      0,
      CHILD_OWN_TEXTS.refused,
      null,
      [0, 0],
      PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
    ],
    [
      'child not sent',
      false,
      FREE,
      [kid({ status: 'failed', ...api('SpeedUpNotPossible', false) })],
      [],
      CHILD_TEXTS.notSent,
      [CHILD, 'Could not be sent', C_FEE],
      1,
      CHILD_OWN_TEXTS.notSent,
      null,
      [0, 0],
      PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
    ],
    [
      'child not sent',
      true,
      PARENT_DONE,
      [kid({ status: 'failed', ...api('SpeedUpNotPossible', false) })],
      [],
      CHILD_TEXTS.without,
      [CHILD, 'Could not be sent', C_FEE],
      0,
      CHILD_OWN_TEXTS.notSent,
      null,
      [0, 0],
      PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
    ],
    [
      'child sped up, its faster version waits',
      false,
      SPENT,
      [kid({ currentTxid: E }), kidFaster(E)],
      [chainOf(E, 3_000, null)],
      CHILD_TEXTS.pending,
      [E, 'Unconfirmed', E_FEE],
      0,
      SPEED_UP_TEXTS.pending,
      null,
      [1, 1],
      null,
    ],
    [
      'child sped up, its faster version waits',
      true,
      PARENT_DONE,
      [kid({ currentTxid: E }), kidFaster(E)],
      [chainOf(E, 3_000, null)],
      CHILD_TEXTS.before,
      [E, 'Unconfirmed', E_FEE],
      0,
      SPEED_UP_TEXTS.pending,
      null,
      [1, 1],
      null,
    ],
    // A faster version wallet-api has still queued: the chain view still lists the child, and both pages call the
    // faster version «Being sent», as its own page is titled while it is queued.
    [
      'child sped up, its faster version queued',
      false,
      SPENT,
      [kid({ currentTxid: E, ...api('PaymentNotBroadcast', false) }), kidFaster(E, { status: 'queued' })],
      [chainOf(CHILD, 1_664, null)],
      CHILD_TEXTS.pending,
      [E, OUTGOING_TITLES.queued, E_FEE],
      0,
      SPEED_UP_TEXTS.pending,
      null,
      [0, 0],
      null,
    ],
    [
      'child sped up, its faster version queued',
      true,
      PARENT_DONE,
      [kid({ currentTxid: E, ...api('PaymentNotBroadcast', false) }), kidFaster(E, { status: 'queued' })],
      [chainOf(CHILD, 1_664, null)],
      CHILD_TEXTS.before,
      [E, OUTGOING_TITLES.queued, E_FEE],
      0,
      SPEED_UP_TEXTS.pending,
      null,
      [0, 0],
      null,
    ],
    [
      'child sped up, its faster version confirmed in the same block',
      true,
      PARENT_DONE,
      [kid({ status: 'replaced', currentTxid: E, ...DONE }), kidFaster(E, { status: 'confirmed', blockHeight: 120 })],
      [chainOf(E, 3_000, 120)],
      CHILD_TEXTS.together,
      [E, 'Confirmed', E_FEE],
      0,
      SPEED_UP_TEXTS.spedUp,
      null,
      [0, 0],
      null,
    ],
    [
      'child sped up, its faster version confirmed later',
      true,
      PARENT_DONE,
      [kid({ status: 'replaced', currentTxid: E, ...DONE }), kidFaster(E, { status: 'confirmed', blockHeight: 121 })],
      [chainOf(E, 3_000, 121)],
      CHILD_TEXTS.after,
      [E, 'Confirmed', E_FEE],
      0,
      SPEED_UP_TEXTS.spedUp,
      null,
      [0, 0],
      null,
    ],
    [
      'child sped up, its faster version refused',
      false,
      SPENT,
      [kid(), kidFaster(E, { status: 'rejected' })],
      [chainOf(CHILD, 1_664, null)],
      CHILD_TEXTS.pending,
      [CHILD, 'Unconfirmed', C_FEE],
      0,
      SPEED_UP_TEXTS.failed,
      null,
      [1, 1],
      null,
    ],
    [
      'child sped up, its faster version refused',
      true,
      PARENT_DONE,
      [kid(), kidFaster(E, { status: 'rejected' })],
      [chainOf(CHILD, 1_664, null)],
      CHILD_TEXTS.before,
      [CHILD, 'Unconfirmed', C_FEE],
      0,
      SPEED_UP_TEXTS.failed,
      null,
      [1, 1],
      null,
    ],
    [
      'child sped up, its faster version not sent',
      false,
      SPENT,
      [kid(), kidFaster(E, { status: 'failed' })],
      [chainOf(CHILD, 1_664, null)],
      CHILD_TEXTS.pending,
      [CHILD, 'Unconfirmed', C_FEE],
      0,
      SPEED_UP_TEXTS.notSent,
      null,
      [1, 1],
      null,
    ],
    [
      'child sped up, its faster version not sent',
      true,
      PARENT_DONE,
      [kid(), kidFaster(E, { status: 'failed' })],
      [chainOf(CHILD, 1_664, null)],
      CHILD_TEXTS.before,
      [CHILD, 'Unconfirmed', C_FEE],
      0,
      SPEED_UP_TEXTS.notSent,
      null,
      [1, 1],
      null,
    ],
    [
      'child sped up twice, the newer waits',
      false,
      SPENT,
      [kid({ currentTxid: F }), kidFaster(E), kidFaster(F)],
      [chainOf(F, 4_000, null)],
      CHILD_TEXTS.pending,
      [F, 'Unconfirmed', F_FEE],
      0,
      SPEED_UP_TEXTS.pending,
      null,
      [1, 1],
      null,
    ],
    [
      'child sped up twice, the newer refused, the older waits',
      false,
      SPENT,
      [kid({ currentTxid: E }), kidFaster(E), kidFaster(F, { status: 'rejected' })],
      [chainOf(E, 3_000, null)],
      CHILD_TEXTS.pending,
      [E, 'Unconfirmed', E_FEE],
      0,
      SPEED_UP_TEXTS.pending,
      null,
      [1, 1],
      null,
    ],
    [
      'child sped up twice, the older confirmed later',
      true,
      PARENT_DONE,
      [
        kid({ status: 'replaced', currentTxid: E, ...DONE }),
        kidFaster(E, { status: 'confirmed', blockHeight: 121 }),
        // A newer faster version still sent after an older one is in a block ends `rejected` (followChain).
        kidFaster(F, { status: 'rejected' }),
      ],
      [chainOf(E, 3_000, 121)],
      CHILD_TEXTS.after,
      [E, 'Confirmed', E_FEE],
      0,
      SPEED_UP_TEXTS.spedUp,
      null,
      [0, 0],
      null,
    ],
    [
      'child sped up twice, the newer confirmed in the same block',
      true,
      PARENT_DONE,
      [
        kid({ status: 'replaced', currentTxid: F, ...DONE }),
        // An older faster version of a payment whose newer one is in a block is `replaced` (followChain).
        kidFaster(E, { status: 'replaced' }),
        kidFaster(F, { status: 'confirmed', blockHeight: 120 }),
      ],
      [chainOf(F, 4_000, 120)],
      CHILD_TEXTS.together,
      [F, 'Confirmed', F_FEE],
      0,
      SPEED_UP_TEXTS.spedUp,
      null,
      [0, 0],
      null,
    ],
    // The outbox behind the chain view (the faster version still `broadcast`, its chain row in a block), and a chain view
    // without the faster version (its outbox row in a block): the version's height decides either way.
    [
      'child sped up, its faster version in the same block, the outbox behind',
      true,
      PARENT_DONE,
      [kid({ currentTxid: E }), kidFaster(E)],
      [chainOf(E, 3_000, 120)],
      CHILD_TEXTS.together,
      [E, 'Confirmed', E_FEE],
      0,
      SPEED_UP_TEXTS.spedUp,
      null,
      [0, 0],
      null,
    ],
    [
      'child sped up, its faster version confirmed later, not in the chain view',
      true,
      PARENT_DONE,
      [kid({ status: 'replaced', currentTxid: E, ...DONE }), kidFaster(E, { status: 'confirmed', blockHeight: 121 })],
      [],
      CHILD_TEXTS.after,
      [E, 'Confirmed', E_FEE],
      0,
      SPEED_UP_TEXTS.spedUp,
      null,
      [0, 0],
      null,
    ],
    [
      'child being cancelled',
      false,
      SPENT,
      [kid({ cancellation: cancellationOf('pending'), ...api('CancelPending', false) }), kidCancel('broadcast')],
      [chainOf(X, 2_000, null)],
      CHILD_TEXTS.cancelling,
      [CHILD, 'Cancelling…', C_FEE],
      0,
      null,
      'pending',
      [0, 0],
      null,
    ],
    [
      'child being cancelled',
      true,
      PARENT_DONE,
      [kid({ cancellation: cancellationOf('pending'), ...api('CancelPending', false) }), kidCancel('broadcast')],
      [chainOf(X, 2_000, null)],
      CHILD_TEXTS.cancellingAfter,
      [CHILD, 'Cancelling…', C_FEE],
      0,
      null,
      'pending',
      [0, 0],
      null,
    ],
    [
      'child cancelled',
      true,
      PARENT_DONE,
      [
        kid({ status: 'replaced', cancellation: cancellationOf('cancelled'), ...api('PaymentCancelled', false) }),
        kidCancel('confirmed'),
      ],
      [chainOf(X, 2_000, 121)],
      CHILD_TEXTS.cancelled,
      [CHILD, 'Cancelled', C_FEE],
      0,
      null,
      'cancelled',
      [0, 0],
      null,
    ],
    // A cancellation and a faster version of the child meet: the version in a block wins, also while the outbox still
    // says the cancellation waits; the cancellation in a block wins while the outbox still says it waits.
    [
      'child sped up, its faster version confirmed before the cancellation',
      true,
      PARENT_DONE,
      [
        kid({ status: 'replaced', currentTxid: E, cancellation: cancellationOf('confirmedFirst'), ...DONE }),
        kidFaster(E, { status: 'confirmed', blockHeight: 121 }),
        kidCancel('rejected'),
      ],
      [chainOf(E, 3_000, 121)],
      CHILD_TEXTS.after,
      [E, 'Confirmed', E_FEE],
      0,
      SPEED_UP_TEXTS.spedUp,
      'confirmedFirst',
      [0, 0],
      null,
    ],
    [
      'child sped up and being cancelled, its faster version in the same block (outbox behind)',
      true,
      PARENT_DONE,
      [
        kid({ currentTxid: E, cancellation: cancellationOf('pending'), ...api('CancelPending', false) }),
        kidFaster(E),
        kidCancel('broadcast'),
      ],
      [chainOf(E, 3_000, 120)],
      CHILD_TEXTS.together,
      [E, 'Confirmed', E_FEE],
      0,
      SPEED_UP_TEXTS.spedUp,
      'confirmedFirst',
      [0, 0],
      null,
    ],
    [
      'child being cancelled, the cancellation in a block (outbox behind)',
      true,
      PARENT_DONE,
      [kid({ cancellation: cancellationOf('pending'), ...api('CancelPending', false) }), kidCancel('broadcast')],
      [chainOf(X, 2_000, 121)],
      CHILD_TEXTS.cancelled,
      [CHILD, 'Cancelled', C_FEE],
      0,
      null,
      // A child (its rows exist only with wallet-api's switch on) follows the chain view like a sped-up payment.
      'cancelled',
      [0, 0],
      null,
    ],
    [
      'child being cancelled, the child in a block (outbox behind)',
      true,
      PARENT_DONE,
      [kid({ cancellation: cancellationOf('pending'), ...api('CancelPending', false) }), kidCancel('broadcast')],
      [chainOf(CHILD, 1_664, 121)],
      CHILD_TEXTS.after,
      [CHILD, 'Confirmed', C_FEE],
      0,
      CHILD_OWN_TEXTS.after,
      'confirmedFirst',
      [0, 0],
      null,
    ],
    [
      'child confirmed before its cancellation',
      true,
      PARENT_DONE,
      [
        kid({ status: 'confirmed', blockHeight: 121, cancellation: cancellationOf('confirmedFirst'), ...DONE }),
        kidCancel('rejected'),
      ],
      [chainOf(CHILD, 1_664, 121)],
      CHILD_TEXTS.after,
      [CHILD, 'Confirmed', C_FEE],
      0,
      CHILD_OWN_TEXTS.after,
      'confirmedFirst',
      [0, 0],
      null,
    ],
    // The chain view and the outbox name different blocks (the outbox behind after a reorg): the chain row's decides.
    [
      'child confirmed later, the outbox naming an older block',
      true,
      PARENT_DONE,
      [kid({ status: 'confirmed', blockHeight: 120, ...DONE })],
      [chainOf(CHILD, 1_664, 121)],
      CHILD_TEXTS.after,
      [CHILD, 'Confirmed', C_FEE],
      0,
      CHILD_OWN_TEXTS.after,
      null,
      [0, 0],
      null,
    ],
    // The chain view not yet in a block for the child while the outbox is: the outbox row's block decides.
    [
      'child confirmed later, the chain view behind',
      true,
      PARENT_DONE,
      [kid({ status: 'confirmed', blockHeight: 121, ...DONE })],
      [chainOf(CHILD, 1_664, null)],
      CHILD_TEXTS.after,
      [CHILD, 'Confirmed', C_FEE],
      0,
      CHILD_OWN_TEXTS.after,
      null,
      [0, 0],
      null,
    ],
  ];

  it.each(rows)(
    '%s, incoming confirmed %s: what both pages say and offer',
    async (_row, confirmed, incomingSpeedUp, outbox, chain, text, card, offered, ownText, note, offers, reason) => {
      const incoming = {
        txid: PARENT,
        confirmed,
        height: confirmed ? 120 : null,
        time: confirmed ? 1_765_756_800 : null,
        netAmount: 60_000,
        fee: null,
        direction: 'incoming',
        speedUp: incomingSpeedUp,
      };
      mockReceiveAccount.mockResolvedValue(account([incoming, ...chain], outbox));
      const incomingPage = await renderPage(PARENT);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Received Bitcoin');
      expectState(text);
      expectCard(card);
      expectOffers([offered, 0], null);
      incomingPage.unmount();
      if (outbox.length === 0) return;
      const childPage = await renderPage(CHILD);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(CHILD_PAGE_TITLES[_row]);
      expectState(ownText);
      expectNote(note);
      expectOffers(offers, reason);
      childPage.unmount();
      // The page of the child's faster version is the child's page (paymentOfRow): the same sentence and offers.
      if (card === null || card[0] === CHILD) return;
      await renderPage(card[0]);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(CHILD_PAGE_TITLES[_row]);
      expectState(ownText);
      expectOffers(offers, reason);
    },
  );

  // A child C sped up by its faster version E and then cancelled (X): both pages name one transaction of the child side
  // with its fee. While X waits it competes with E, wallet-api's `currentTxid` of C (cancelledLive of the child's page,
  // liveChild of the incoming page); after a refusal of X, E waits on as C's speed-up; once X is in a block, C is the
  // cancelled payment on both pages.
  it.each([
    [
      'waits',
      false,
      SPENT,
      [
        kid({ currentTxid: E, cancellation: cancellationOf('pending'), ...api('CancelPending', false) }),
        kidFaster(E),
        kidCancel('broadcast'),
      ],
      [chainOf(X, 2_000, null)],
      [E, 'Cancelling…', E_FEE],
    ],
    [
      'was refused',
      false,
      SPENT,
      [kid({ currentTxid: E, cancellation: cancellationOf('failed') }), kidFaster(E), kidCancel('rejected')],
      [chainOf(E, 3_000, null)],
      [E, 'Unconfirmed', E_FEE],
    ],
    [
      'is in a block',
      true,
      PARENT_DONE,
      [
        kid({
          status: 'replaced',
          currentTxid: X,
          cancellation: cancellationOf('cancelled'),
          ...api('PaymentCancelled', false),
        }),
        kidFaster(E, { status: 'replaced' }),
        kidCancel('confirmed'),
      ],
      [chainOf(X, 2_000, 121)],
      [CHILD, 'Cancelled', C_FEE],
    ],
  ] as const)(
    'names the same transaction and fee of a sped-up child on both pages while its cancellation %s',
    async (_state, confirmed, incomingSpeedUp, outbox, chain, card) => {
      const value = (label: string) => screen.getAllByText(label)[0].nextSibling?.textContent;
      const incoming = {
        txid: PARENT,
        confirmed,
        height: confirmed ? 120 : null,
        time: confirmed ? 1_765_756_800 : null,
        netAmount: 60_000,
        fee: null,
        direction: 'incoming',
        speedUp: incomingSpeedUp,
      };
      mockReceiveAccount.mockResolvedValue(account([incoming, ...chain], [...outbox]));
      const incomingPage = await renderPage(PARENT);
      expectCard(card);
      incomingPage.unmount();
      await renderPage(CHILD);
      expect(value('Transaction ID')).toContain(card[0]);
      expect(value('Network fee')).toBe(card[2]);
    },
  );

  // While the child waits or is being cancelled, the incoming payment's page follows it by the live events, also once the
  // incoming payment is in a block, and reads nothing on a timer.
  it.each([
    ['waits', kid()],
    ['is being cancelled', kid({ cancellation: cancellationOf('pending'), ...api('CancelPending', false) })],
  ])('reads wallet-api again on an event while the child %s', async (_state, waiting) => {
    jest.useFakeTimers();
    const incoming = { ...chainOf(PARENT, 0, 120, 'incoming'), netAmount: 60_000, speedUp: PARENT_DONE };
    mockReceiveAccount.mockResolvedValue(account([incoming], [waiting]));
    try {
      await renderPage(PARENT);
      await act(async () => {
        jest.advanceTimersByTime(60 * 60_000);
      });
      await settle();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(1);
      mockReceiveAccount.mockResolvedValue(
        account([incoming, chainOf(CHILD, 1_664, 121)], [kid({ status: 'confirmed', blockHeight: 121, ...DONE })]),
      );
      await act(async () => publishLiveVersion());
      await settle();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  // The desk and the history: a child is no payment to anyone, so the list of payments wallet-api still sends never
  // shows it or any of its versions (one entry: its chain row); its live version is what Cancel payment replaces.
  it('lists a child once, whatever its versions, and cancels its live version', () => {
    const rows = [kid({ currentTxid: F }), kidFaster(E), kidFaster(F), kidCancel('rejected')];
    expect(shownOutgoing(undefined, rows)).toEqual([]);
    expect(outgoingOfHistoryRow(undefined, rows, (row) => row.txid, F, [F])).toBeUndefined();
    expect(cancelTxid(rows[0])).toBe(F);
    expect(cancelTxid(kid())).toBe(CHILD);
    // The hand-off of a pending entry of the merged history: the chain row of the child's live version, a transfer to
    // the wallet itself, opens its Bitcoin page (the child's page above).
    const chain = [chainOf(F, 4_000, null), chainOf(PARENT, 0, null, 'incoming')];
    followWalletConfig(speedUpConfig({ bitcoinSpeedUp: true }) as never);
    expect(pendingBitcoinRow(chain, [F])?.txid).toBe(F);
  });
});

// The sale of the outgoing table's third kind, and how its words replace the payment's where a card names the state of
// the payment; a card that speaks of the transaction alone (replaced by the faster one, not confirmed, refused, not
// sent) reads as for every payment.
const SALE_ROW = { currency: 'EUR', amount: '10.53', payoutAccount: 'CH…2957' };
const SALE_WORDS: Record<string, string> = {
  Unconfirmed: SALE_UNCONFIRMED,
  Confirmed: SALE_CONFIRMED,
  'Sent, waiting for confirmation': SALE_OUTGOING_TITLES.broadcast,
  'Being sent': SALE_OUTGOING_TITLES.queued,
  [CANCELLING_TITLE]: SALE_CANCELLING,
  Cancelled: SALE_OUTGOING_TITLES.replaced,
};
function speedUpKey(text: string): SpeedUpState | undefined {
  return (Object.keys(SPEED_UP_TEXTS) as SpeedUpState[]).find((key) => SPEED_UP_TEXTS[key] === text);
}
// The status line of a sale's page (the title is «Sale of Bitcoin» in every row).
const SALE_PAGE_STATUS: Record<string, string> = {
  queued: SALE_OUTGOING_TITLES.queued,
  broadcast: SALE_UNCONFIRMED,
  'broadcast, in a block (outbox behind)': SALE_CONFIRMED,
  'broadcast, cancellation waits': SALE_CANCELLING,
  'broadcast, cancellation waits, the payment in a block (outbox behind)': SALE_CONFIRMED,
  'broadcast, cancellation waits, the cancellation in a block (outbox behind)': SALE_CANCELLING,
  'replaced, cancellation confirmed': SALE_OUTGOING_TITLES.replaced,
  'replaced, cancellation confirmed, the payment in a block (after a reorg)': SALE_CONFIRMED,
  'confirmed before its cancellation': SALE_CONFIRMED,
  'broadcast, cancellation refused': SALE_UNCONFIRMED,
  'broadcast, cancellation refused, the payment in a block (outbox behind)': SALE_CONFIRMED,
  'broadcast, one faster version waits': SALE_SPEEDING_UP,
  'broadcast, one faster version queued': SALE_SPEEDING_UP,
  'broadcast, one faster version queued, cancellation refused': SALE_SPEEDING_UP,
  'broadcast, one faster version in a block (outbox behind)': SALE_CONFIRMED,
  'broadcast, one faster version waits, cancellation waits': SALE_CANCELLING,
  'broadcast, one faster version waits, cancellation waits, the faster version in a block (outbox behind)':
    SALE_CONFIRMED,
  'broadcast, one faster version waits, cancellation waits, the cancellation in a block (outbox behind)':
    SALE_OUTGOING_TITLES.replaced,
  'replaced, the faster version replaced, cancellation confirmed': SALE_OUTGOING_TITLES.replaced,
  'replaced, the faster version replaced, cancellation confirmed, the faster version in a block (after a reorg)':
    SALE_CONFIRMED,
  'broadcast, one faster version waits, cancellation refused': SALE_SPEEDING_UP,
  'broadcast, one faster version waits, cancellation refused, the faster version in a block (outbox behind)':
    SALE_CONFIRMED,
  'replaced, one faster version confirmed': SALE_CONFIRMED,
  'replaced, one faster version confirmed before the cancellation': SALE_CONFIRMED,
  'replaced, two faster versions, the older confirmed': SALE_CONFIRMED,
  'replaced, two faster versions, the newer confirmed': SALE_CONFIRMED,
  'broadcast, two faster versions, the newer waits': SALE_SPEEDING_UP,
  'broadcast, two faster versions, the newer refused, the older waits': SALE_SPEEDING_UP,
  'broadcast, the faster version refused': SALE_UNCONFIRMED,
  'broadcast, the faster version not sent': SALE_UNCONFIRMED,
  'broadcast, the faster version refused, cancellation waits': SALE_CANCELLING,
  'broadcast, the faster version refused, cancellation waits, the payment in a block (outbox behind)':
    SALE_CONFIRMED_WITHOUT_SPEED_UP,
  'replaced, the faster version refused, cancellation confirmed': SALE_OUTGOING_TITLES.replaced,
  'replaced, the faster version refused, cancellation confirmed, the payment in a block (after a reorg)':
    SALE_CONFIRMED_WITHOUT_SPEED_UP,
  'confirmed, the faster version refused, before the cancellation': SALE_CONFIRMED_WITHOUT_SPEED_UP,
  'broadcast, the faster version refused, cancellation refused': SALE_UNCONFIRMED,
  confirmed: SALE_CONFIRMED,
  'confirmed, the faster version refused': SALE_CONFIRMED_WITHOUT_SPEED_UP,
  'broadcast, one faster version waits, the payment in a block (outbox behind)': SALE_CONFIRMED_WITHOUT_SPEED_UP,
  'refused by the network': SALE_NOT_FINAL,
  'not sent': SALE_NOT_FINAL,
};

describe('the outgoing side: a payment or a child, its faster versions and its cancellation, every reachable combination', () => {
  const S_FEE = '0.0000141 BTC';
  const T_FEE = '0.0000282 BTC';
  // A refused cancellation's first card: «Unconfirmed» next to the cards of a speed-up, wallet-api's status without one.
  const SENT_WAITING = 'Unconfirmed';
  const PLAIN_WAITING = 'Sent, waiting for confirmation';
  const DONE = api('PaymentAlreadyConfirmed', false);
  const CANCEL_WAITS = api('CancelPending', false);
  const CANCELLED = api('PaymentCancelled', false);
  type Own = keyof typeof CHILD_OWN_TEXTS;
  // [row, outbox rows, chain rows, sentence (null: the child's own sentence `own`, or none), card of the faster version,
  //  cancellation note, first card of the cancellation pair (txid, status), offers, reason, the child's own sentence]
  type Row = [
    string,
    WalletBitcoinOutgoing[],
    ReturnType<typeof chainOf>[],
    string | null,
    Card | null,
    keyof typeof CANCELLATION_TEXTS | null,
    readonly [string, string] | null,
    Offers,
    string | null,
    Own | null,
  ];

  // The rows of a payment (P to the recipient) or of a child (P, a transfer to the wallet itself that pays for an
  // incoming payment the loaded history does not hold): wallet-api speeds up and cancels both alike. Its faster
  // versions (S, then T) and its cancellation (X) are replacements of P without `parentTxid` and with `replacementKind`
  // `speedUp` or `cancel`, as wallet-api answers them. "Outbox behind": the chain view has a transaction in a block that
  // wallet-api's outbox still sends (its chain sync and its outbox follow in separate jobs); everything else is "in step".
  // Not reachable: a faster version or a cancellation of a payment that was never broadcast (queued, refused, not sent);
  // a cancellation after a version is in a block (cancelRefusal); a faster version while a cancellation waits
  // (speedUpRefusal: CancelPending); a payment `confirmed` while its faster version is still sent (followChain ends it
  // `rejected` in the same step); a newer faster version still sent after an older one is in a block (ended `rejected`).
  function rowsOf(kind: 'payment' | 'child' | 'sale'): Row[] {
    const child = kind === 'child';
    // A sale: wallet-api names it on the payment, on every faster version and on their history rows (README "Sales":
    // a speed-up carries the same sale, a cancellation none).
    const sold = kind === 'sale' ? { sale: SALE_ROW } : {};
    const P_FEE = child ? 1_664 : 282;
    const pay = (change: Partial<WalletBitcoinOutgoing> = {}) =>
      payment({
        ...(child ? { parentTxid: PARENT, destination: OWN, amount: 58_336, fee: P_FEE } : {}),
        ...sold,
        ...change,
      });
    const fast = (change: Partial<WalletBitcoinOutgoing> = {}) =>
      faster({ ...(child ? { destination: OWN, amount: 58_336 } : {}), ...sold, ...change });
    const newer = (change: Partial<WalletBitcoinOutgoing> = {}) =>
      fast({
        txid: T,
        prepareId: 'prep-t',
        fee: 2_820,
        createdAt: '2026-12-15T00:02:00.000Z',
        currentTxid: T,
        ...change,
      });
    const cancelRow = (status: WalletBitcoinOutgoing['status']) =>
      payment({
        txid: X,
        prepareId: 'prep-x',
        fee: 2_000,
        createdAt: '2026-12-15T00:04:00.000Z',
        destination: OWN,
        amount: 56_336,
        status,
        replacesTxid: P,
        replacementKind: 'cancel',
        currentTxid: X,
        ...api('SpeedUpNotPossible', false),
      });
    const direction = child ? 'self' : 'outgoing';
    const chainP = (height: number | null) => ({ ...chainOf(P, P_FEE, height, direction), ...sold });
    const chainS = (height: number | null) => ({ ...chainOf(S, 1_410, height, direction), ...sold });
    const chainT = (height: number | null) => ({ ...chainOf(T, 2_820, height, direction), ...sold });
    const chainX = (height: number | null) => chainOf(X, 2_000, height);
    const own = (key: Own) => (child ? key : null);
    return [
      // No faster version.
      [
        'queued',
        [pay({ status: 'queued', ...api('PaymentNotBroadcast', false) })],
        [],
        null,
        null,
        null,
        null,
        [0, 0],
        null,
        own('pending'),
      ],
      ['broadcast', [pay()], [chainP(null)], null, null, null, null, [1, 1], null, own('pending')],
      [
        'broadcast, in a block (outbox behind)',
        [pay()],
        [chainP(120)],
        null,
        null,
        null,
        null,
        [0, 0],
        null,
        own('confirmed'),
      ],
      [
        'broadcast, cancellation waits',
        [pay({ cancellation: cancellationOf('pending'), ...CANCEL_WAITS }), cancelRow('broadcast')],
        [chainX(null)],
        null,
        null,
        'pending',
        [P, CANCELLING_TITLE],
        [0, 0],
        null,
        null,
      ],
      [
        'broadcast, cancellation waits, the payment in a block (outbox behind)',
        [pay({ cancellation: cancellationOf('pending'), ...CANCEL_WAITS }), cancelRow('broadcast')],
        [chainP(120)],
        null,
        null,
        'confirmedFirst',
        [P, 'Confirmed'],
        [0, 0],
        null,
        own('confirmed'),
      ],
      // Without a faster version a payment's cancellation shows as before the speed-up (wallet-api's outbox decides);
      // a child, whose rows exist only with wallet-api's switch on, follows the chain view like a sped-up payment.
      [
        'broadcast, cancellation waits, the cancellation in a block (outbox behind)',
        [pay({ cancellation: cancellationOf('pending'), ...CANCEL_WAITS }), cancelRow('broadcast')],
        [chainX(121)],
        null,
        null,
        child ? 'cancelled' : 'pending',
        child ? [P, 'Cancelled'] : [P, CANCELLING_TITLE],
        [0, 0],
        null,
        null,
      ],
      [
        'replaced, cancellation confirmed',
        [pay({ status: 'replaced', cancellation: cancellationOf('cancelled'), ...CANCELLED }), cancelRow('confirmed')],
        [chainX(121)],
        null,
        null,
        'cancelled',
        [P, 'Cancelled'],
        [0, 0],
        null,
        null,
      ],
      // After a reorg: the payment's chain row in a block while the outbox still answers the cancellation `cancelled`. A
      // child follows the chain row (as liveChild); a payment never sped up reads wallet-api's answer as on develop.
      [
        'replaced, cancellation confirmed, the payment in a block (after a reorg)',
        [pay({ status: 'replaced', cancellation: cancellationOf('cancelled'), ...CANCELLED }), cancelRow('confirmed')],
        [chainP(120)],
        null,
        null,
        child ? 'confirmedFirst' : 'cancelled',
        child ? [P, 'Confirmed'] : [P, 'Cancelled'],
        [0, 0],
        null,
        own('confirmed'),
      ],
      [
        'confirmed before its cancellation',
        [
          pay({ status: 'confirmed', blockHeight: 120, cancellation: cancellationOf('confirmedFirst'), ...DONE }),
          cancelRow('rejected'),
        ],
        [chainP(120)],
        null,
        null,
        'confirmedFirst',
        [P, 'Confirmed'],
        [0, 0],
        null,
        own('confirmed'),
      ],
      [
        'broadcast, cancellation refused',
        [pay({ cancellation: cancellationOf('failed') }), cancelRow('rejected')],
        [chainP(null)],
        null,
        null,
        'failed',
        [P, child ? SENT_WAITING : PLAIN_WAITING],
        [1, 1],
        null,
        own('pending'),
      ],
      [
        'broadcast, cancellation refused, the payment in a block (outbox behind)',
        [pay({ cancellation: cancellationOf('failed') }), cancelRow('rejected')],
        [chainP(120)],
        null,
        null,
        child ? 'confirmedFirst' : 'failed',
        child ? [P, 'Confirmed'] : [P, PLAIN_WAITING],
        [0, 0],
        null,
        own('confirmed'),
      ],
      // One faster version that waits.
      [
        'broadcast, one faster version waits',
        [pay({ currentTxid: S }), fast()],
        [chainS(null)],
        SPEED_UP_TEXTS.pending,
        [S, 'Unconfirmed', S_FEE],
        null,
        null,
        [1, 1],
        null,
        null,
      ],
      [
        'broadcast, one faster version queued',
        [pay({ currentTxid: S, ...api('PaymentNotBroadcast', false) }), fast({ status: 'queued' })],
        [chainP(null)],
        SPEED_UP_TEXTS.pending,
        [S, 'Being sent', S_FEE],
        null,
        null,
        [0, 0],
        null,
        null,
      ],
      [
        // A refused cancellation next to a faster version wallet-api still sends: both pairs call it «Being sent».
        'broadcast, one faster version queued, cancellation refused',
        [
          pay({ currentTxid: S, cancellation: cancellationOf('failed'), ...api('PaymentNotBroadcast', false) }),
          fast({ status: 'queued' }),
          cancelRow('rejected'),
        ],
        [chainP(null)],
        SPEED_UP_TEXTS.pending,
        [S, 'Being sent', S_FEE],
        'failed',
        [S, 'Being sent'],
        [0, 0],
        null,
        null,
      ],
      [
        'broadcast, one faster version in a block (outbox behind)',
        [pay({ currentTxid: S }), fast()],
        [chainS(121)],
        SPEED_UP_TEXTS.spedUp,
        [S, 'Confirmed', S_FEE],
        null,
        null,
        [0, 0],
        null,
        null,
      ],
      [
        // The cancellation competes with the live faster version S (`currentTxid`): the first card is S, with its fee.
        'broadcast, one faster version waits, cancellation waits',
        [
          pay({ currentTxid: S, cancellation: cancellationOf('pending'), ...CANCEL_WAITS }),
          fast(),
          cancelRow('broadcast'),
        ],
        [chainX(null)],
        null,
        null,
        'pending',
        [S, CANCELLING_TITLE],
        [0, 0],
        null,
        null,
      ],
      [
        'broadcast, one faster version waits, cancellation waits, the faster version in a block (outbox behind)',
        [
          pay({ currentTxid: S, cancellation: cancellationOf('pending'), ...CANCEL_WAITS }),
          fast(),
          cancelRow('broadcast'),
        ],
        [chainS(121)],
        SPEED_UP_TEXTS.spedUp,
        [S, 'Confirmed', S_FEE],
        'confirmedFirst',
        [S, 'Confirmed'],
        [0, 0],
        null,
        null,
      ],
      [
        'broadcast, one faster version waits, cancellation waits, the cancellation in a block (outbox behind)',
        [
          pay({ currentTxid: S, cancellation: cancellationOf('pending'), ...CANCEL_WAITS }),
          fast(),
          cancelRow('broadcast'),
        ],
        [chainX(121)],
        null,
        null,
        'cancelled',
        [P, 'Cancelled'],
        [0, 0],
        null,
        null,
      ],
      [
        // The confirmation of the cancellation makes every older version `replaced` in one step (followChain), and
        // without a speed-up in a block the payment is its own live version again (`currentTxid` P).
        'replaced, the faster version replaced, cancellation confirmed',
        [
          pay({ status: 'replaced', cancellation: cancellationOf('cancelled'), ...CANCELLED }),
          fast({ status: 'replaced' }),
          cancelRow('confirmed'),
        ],
        [chainX(121)],
        null,
        null,
        'cancelled',
        [P, 'Cancelled'],
        [0, 0],
        null,
        null,
      ],
      // After a reorg the chain view may hold a version in a block while wallet-api's outbox still answers the
      // cancellation `cancelled` (the two follow in separate jobs): the version's chain row decides, as for liveChild.
      [
        'replaced, the faster version replaced, cancellation confirmed, the faster version in a block (after a reorg)',
        [
          pay({ status: 'replaced', cancellation: cancellationOf('cancelled'), ...CANCELLED }),
          fast({ status: 'replaced' }),
          cancelRow('confirmed'),
        ],
        [chainS(121)],
        SPEED_UP_TEXTS.spedUp,
        [S, 'Confirmed', S_FEE],
        'confirmedFirst',
        [S, 'Confirmed'],
        [0, 0],
        null,
        null,
      ],
      [
        'broadcast, one faster version waits, cancellation refused',
        [pay({ currentTxid: S, cancellation: cancellationOf('failed') }), fast(), cancelRow('rejected')],
        [chainS(null)],
        SPEED_UP_TEXTS.pending,
        [S, 'Unconfirmed', S_FEE],
        'failed',
        [S, SENT_WAITING],
        [1, 1],
        null,
        null,
      ],
      [
        'broadcast, one faster version waits, cancellation refused, the faster version in a block (outbox behind)',
        [pay({ currentTxid: S, cancellation: cancellationOf('failed') }), fast(), cancelRow('rejected')],
        [chainS(121)],
        SPEED_UP_TEXTS.spedUp,
        [S, 'Confirmed', S_FEE],
        'confirmedFirst',
        [S, 'Confirmed'],
        [0, 0],
        null,
        null,
      ],
      // One faster version in a block.
      [
        'replaced, one faster version confirmed',
        [pay({ status: 'replaced', currentTxid: S, ...DONE }), fast({ status: 'confirmed', blockHeight: 121 })],
        [chainS(121)],
        SPEED_UP_TEXTS.spedUp,
        [S, 'Confirmed', S_FEE],
        null,
        null,
        [0, 0],
        null,
        null,
      ],
      [
        'replaced, one faster version confirmed before the cancellation',
        [
          pay({ status: 'replaced', currentTxid: S, cancellation: cancellationOf('confirmedFirst'), ...DONE }),
          fast({ status: 'confirmed', blockHeight: 121 }),
          cancelRow('rejected'),
        ],
        [chainS(121)],
        SPEED_UP_TEXTS.spedUp,
        [S, 'Confirmed', S_FEE],
        'confirmedFirst',
        [S, 'Confirmed'],
        [0, 0],
        null,
        null,
      ],
      [
        'replaced, two faster versions, the older confirmed',
        [
          pay({ status: 'replaced', currentTxid: S, ...DONE }),
          fast({ status: 'confirmed', blockHeight: 121 }),
          newer({ status: 'rejected' }),
        ],
        [chainS(121)],
        SPEED_UP_TEXTS.spedUp,
        [S, 'Confirmed', S_FEE],
        null,
        null,
        [0, 0],
        null,
        null,
      ],
      [
        'replaced, two faster versions, the newer confirmed',
        [
          pay({ status: 'replaced', currentTxid: T, ...DONE }),
          // The older faster version is `replaced` once the newer one is in a block (followChain).
          fast({ status: 'replaced' }),
          newer({ status: 'confirmed', blockHeight: 121 }),
        ],
        [chainT(121)],
        SPEED_UP_TEXTS.spedUp,
        [T, 'Confirmed', T_FEE],
        null,
        null,
        [0, 0],
        null,
        null,
      ],
      // Two faster versions on their way.
      [
        'broadcast, two faster versions, the newer waits',
        [pay({ currentTxid: T }), fast(), newer()],
        [chainT(null)],
        SPEED_UP_TEXTS.pending,
        [T, 'Unconfirmed', T_FEE],
        null,
        null,
        [1, 1],
        null,
        null,
      ],
      [
        'broadcast, two faster versions, the newer refused, the older waits',
        [pay({ currentTxid: S }), fast(), newer({ status: 'rejected' })],
        [chainS(null)],
        SPEED_UP_TEXTS.pending,
        [S, 'Unconfirmed', S_FEE],
        null,
        null,
        [1, 1],
        null,
        null,
      ],
      // One faster version refused or not sent.
      [
        'broadcast, the faster version refused',
        [pay(), fast({ status: 'rejected' })],
        [chainP(null)],
        SPEED_UP_TEXTS.failed,
        [S, 'Refused by the Bitcoin network', S_FEE],
        null,
        null,
        [1, 1],
        null,
        null,
      ],
      [
        'broadcast, the faster version not sent',
        [pay(), fast({ status: 'failed' })],
        [chainP(null)],
        SPEED_UP_TEXTS.notSent,
        [S, 'Could not be sent', S_FEE],
        null,
        null,
        [1, 1],
        null,
        null,
      ],
      [
        'broadcast, the faster version refused, cancellation waits',
        [
          pay({ cancellation: cancellationOf('pending'), ...CANCEL_WAITS }),
          fast({ status: 'rejected' }),
          cancelRow('broadcast'),
        ],
        [chainX(null)],
        null,
        null,
        'pending',
        [P, CANCELLING_TITLE],
        [0, 0],
        null,
        null,
      ],
      [
        'broadcast, the faster version refused, cancellation waits, the payment in a block (outbox behind)',
        [
          pay({ cancellation: cancellationOf('pending'), ...CANCEL_WAITS }),
          fast({ status: 'rejected' }),
          cancelRow('broadcast'),
        ],
        [chainP(120)],
        SPEED_UP_TEXTS.confirmedFirst,
        [S, 'Not confirmed', S_FEE],
        'confirmedFirst',
        [P, 'Confirmed'],
        [0, 0],
        null,
        null,
      ],
      [
        'replaced, the faster version refused, cancellation confirmed',
        [
          pay({ status: 'replaced', cancellation: cancellationOf('cancelled'), ...CANCELLED }),
          fast({ status: 'rejected' }),
          cancelRow('confirmed'),
        ],
        [chainX(121)],
        null,
        null,
        'cancelled',
        [P, 'Cancelled'],
        [0, 0],
        null,
        null,
      ],
      [
        'replaced, the faster version refused, cancellation confirmed, the payment in a block (after a reorg)',
        [
          pay({ status: 'replaced', cancellation: cancellationOf('cancelled'), ...CANCELLED }),
          fast({ status: 'rejected' }),
          cancelRow('confirmed'),
        ],
        [chainP(120)],
        SPEED_UP_TEXTS.confirmedFirst,
        [S, 'Not confirmed', S_FEE],
        'confirmedFirst',
        [P, 'Confirmed'],
        [0, 0],
        null,
        null,
      ],
      [
        'confirmed, the faster version refused, before the cancellation',
        [
          pay({ status: 'confirmed', blockHeight: 120, cancellation: cancellationOf('confirmedFirst'), ...DONE }),
          fast({ status: 'rejected' }),
          cancelRow('rejected'),
        ],
        [chainP(120)],
        SPEED_UP_TEXTS.confirmedFirst,
        [S, 'Not confirmed', S_FEE],
        'confirmedFirst',
        [P, 'Confirmed'],
        [0, 0],
        null,
        null,
      ],
      [
        'broadcast, the faster version refused, cancellation refused',
        [pay({ cancellation: cancellationOf('failed') }), fast({ status: 'rejected' }), cancelRow('rejected')],
        [chainP(null)],
        SPEED_UP_TEXTS.failed,
        [S, 'Refused by the Bitcoin network', S_FEE],
        'failed',
        [P, SENT_WAITING],
        [1, 1],
        null,
        null,
      ],
      // The payment itself in a block, or ended.
      [
        'confirmed',
        [pay({ status: 'confirmed', blockHeight: 120, ...DONE })],
        [chainP(120)],
        null,
        null,
        null,
        null,
        [0, 0],
        null,
        own('confirmed'),
      ],
      [
        'confirmed, the faster version refused',
        [pay({ status: 'confirmed', blockHeight: 120, ...DONE }), fast({ status: 'rejected' })],
        [chainP(120)],
        SPEED_UP_TEXTS.confirmedFirst,
        [S, 'Not confirmed', S_FEE],
        null,
        null,
        [0, 0],
        null,
        null,
      ],
      [
        'broadcast, one faster version waits, the payment in a block (outbox behind)',
        [pay({ currentTxid: S }), fast()],
        [chainP(120)],
        SPEED_UP_TEXTS.confirmedFirst,
        [S, 'Not confirmed', S_FEE],
        null,
        null,
        [0, 0],
        null,
        null,
      ],
      [
        'refused by the network',
        [pay({ status: 'rejected', ...api('SpeedUpNotPossible', false) })],
        [],
        null,
        null,
        null,
        null,
        [0, 0],
        PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
        own('refused'),
      ],
      [
        'not sent',
        [pay({ status: 'failed', ...api('SpeedUpNotPossible', false) })],
        [],
        null,
        null,
        null,
        null,
        [0, 0],
        PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
        own('notSent'),
      ],
    ];
  }

  // While a cancellation waits, the page's transaction ID, network fee and total are the version the cancellation
  // competes with: the live faster version (`currentTxid`) where one is on its way, else the payment. [txid, fee, total
  // of a payment to the recipient]
  const SHOWN_WHILE_CANCELLING: Record<string, (kind: string) => [string, string, string]> = {
    'broadcast, cancellation waits': (kind) => [
      P,
      kind === 'child' ? '0.00001664 BTC' : '0.00000282 BTC',
      '0.00040282 BTC',
    ],
    'broadcast, one faster version waits, cancellation waits': () => [S, S_FEE, '0.0004141 BTC'],
    'broadcast, the faster version refused, cancellation waits': (kind) => [
      P,
      kind === 'child' ? '0.00001664 BTC' : '0.00000282 BTC',
      '0.00040282 BTC',
    ],
  };

  it.each([
    ...rowsOf('payment').map((row) => ['payment', ...row] as const),
    ...rowsOf('child').map((row) => ['child', ...row] as const),
    ...rowsOf('sale').map((row) => ['sale', ...row] as const),
  ])(
    '%s, %s: what its page says and offers',
    async (kind, _row, outbox, chain, text, card, note, cancelFirst, offers, reason, own) => {
      mockReceiveAccount.mockResolvedValue(account(chain, outbox));
      await renderPage(P);
      const sale = kind === 'sale';
      // A sale reads in the words of a sale wherever the table names the state of the payment (passkey-sale.ts).
      const words = (value: string) => (sale ? (SALE_WORDS[value] ?? value) : value);
      const title = OUTGOING_PAGE_TITLES[_row];
      const sent = kind === 'child' ? 'Sent to yourself' : 'Sent Bitcoin';
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
        sale ? SALE_TITLE : title === 'SENT' ? sent : typeof title === 'function' ? title(kind as 'payment') : title,
      );
      if (sale) expect(screen.getByText('Status').nextSibling?.textContent).toBe(SALE_PAGE_STATUS[_row]);
      const saleText = sale && text !== null ? speedUpKey(text) : undefined;
      expectState(
        saleText !== undefined
          ? SALE_SPEED_UP_TEXTS[saleText]
          : (text ?? (kind === 'child' && own !== null ? CHILD_OWN_TEXTS[own] : null)),
      );
      expectCard(card === null ? null : [card[0], words(card[1]), card[2]]);
      if (sale && note !== null) {
        expect(screen.getByTestId('passkey-cancellation')).toHaveTextContent(
          SALE_CANCELLATION_TEXTS[note].split('{{')[0],
        );
      } else expectNote(note);
      if (cancelFirst === null) {
        expect(screen.queryByTestId('passkey-cancel-txs')).not.toBeInTheDocument();
      } else {
        const first = within(screen.getByTestId('passkey-cancel-txs')).getByTestId('passkey-tx-original');
        expect(first).toHaveTextContent(cancelFirst[0]);
        expect(within(first).getByTestId('passkey-tx-original-status')).toHaveTextContent(words(cancelFirst[1]));
        // The faster version stands first where it waits or won; never the replaced payment as «Confirmed».
        expect(first).toHaveTextContent(cancelFirst[0] === S ? SPED_UP_TX : 'Original transaction');
        // With the faster version's own fee: the fee really paid by the transaction that stands there.
        if (cancelFirst[0] === S) expect(first).toHaveTextContent(S_FEE);
      }
      const shown = SHOWN_WHILE_CANCELLING[_row]?.(kind);
      if (shown) {
        const value = (label: string) => screen.getAllByText(label)[0].nextSibling?.textContent;
        expect(value('Transaction ID')).toContain(shown[0]);
        expect(value('Network fee')).toBe(shown[1]);
        if (kind === 'payment') expect(value('Total')).toBe(shown[2]);
      }
      // The same txid never shows two different states on one page.
      const states = new Map<string, string>();
      for (const item of screen.queryAllByTestId(/^passkey-tx-(original|replacement)$/)) {
        const txid = [P, S, T, X].find((candidate) => item.textContent?.includes(candidate)) as string;
        const status = within(item).getByTestId(/-status$/).textContent as string;
        expect(states.get(txid) ?? status).toBe(status);
        states.set(txid, status);
      }
      if (sale) {
        // Cancel payment of a sale is «Cancel sale» (passkey-sale.ts).
        expect(screen.queryAllByRole('button', { name: SPEED_UP })).toHaveLength(offers[0]);
        expect(screen.queryAllByRole('button', { name: SALE_CANCEL })).toHaveLength(offers[1]);
        expect(screen.queryAllByRole('button', { name: CANCEL_PAYMENT })).toHaveLength(0);
        if (reason === null) expect(screen.queryByTestId('passkey-speed-up-reason')).not.toBeInTheDocument();
        else expect(screen.getByTestId('passkey-speed-up-reason')).toHaveTextContent(reason);
      } else expectOffers(offers, reason);
    },
  );

  // The page of the cancellation itself (opened by its own id: an unconfirmed «Sent to yourself» row of the history)
  // shows the same pair as the payment's page: the same two transactions, labels, states and fees. One exception, as
  // on develop: a payment never sped up whose own chain row is in a block while the outbox still says the cancellation
  // waits reads wallet-api's answer on the cancellation's page (its page does not read the payment's chain row);
  // passkey-cancel-unchanged.test.tsx pins that page as develop has it.
  const CANCELLATION_PAGE_OF_NEVER_SPED_UP: Record<string, readonly [string, string]> = {
    'broadcast, cancellation waits, the payment in a block (outbox behind)': [P, CANCELLING_TITLE],
  };

  function cancelCards(): string[] {
    return within(screen.getByTestId('passkey-cancel-txs'))
      .getAllByTestId(/^passkey-tx-(original|replacement)$/)
      .map((item) => {
        const fee = within(item)
          .getAllByText(/./)
          .find((node) => node.textContent === 'Network fee')?.nextSibling?.textContent;
        const label = item.querySelector('h2')?.textContent;
        const status = within(item).getByTestId(/-status$/).textContent;
        const txid = [P, S, T, X].find((candidate) => item.textContent?.includes(candidate));
        return `${label} | ${status} | ${txid} | ${fee}`;
      });
  }

  it.each(
    [
      ...rowsOf('payment').map((row) => ['payment', ...row] as const),
      ...rowsOf('child').map((row) => ['child', ...row] as const),
      ...rowsOf('sale').map((row) => ['sale', ...row] as const),
    ].filter((row) => row[7] !== null),
  )(
    "%s, %s: the cancellation's own page shows the same pair as the payment's page",
    async (kind, name, outbox, chain, _text, _card, _note, cancelFirst) => {
      mockReceiveAccount.mockResolvedValue(account(chain, outbox));
      const view = await renderPage(P);
      const ofPayment = cancelCards();
      view.unmount();
      await renderPage(X);
      const first = within(screen.getByTestId('passkey-cancel-txs')).getByTestId('passkey-tx-original');
      const words = (value: string) => (kind === 'sale' ? (SALE_WORDS[value] ?? value) : value);
      const develop = kind === 'child' ? undefined : CANCELLATION_PAGE_OF_NEVER_SPED_UP[name];
      const expected = develop ?? (cancelFirst as readonly [string, string]);
      expect(first).toHaveTextContent(expected[0]);
      expect(within(first).getByTestId('passkey-tx-original-status')).toHaveTextContent(words(expected[1]));
      // The faster version stands first where it waits or won, with its own fee; never the replaced payment.
      expect(first).toHaveTextContent(expected[0] === S ? SPED_UP_TX : 'Original transaction');
      if (expected[0] === S) expect(first).toHaveTextContent(S_FEE);
      if (develop === undefined) expect(cancelCards()).toEqual(ofPayment);
      // The same txid never shows two different states on the cancellation's page either.
      const states = new Map<string, string>();
      for (const item of screen.queryAllByTestId(/^passkey-tx-(original|replacement)$/)) {
        const txid = [P, S, T, X].find((candidate) => item.textContent?.includes(candidate)) as string;
        const status = within(item).getByTestId(/-status$/).textContent as string;
        expect(states.get(txid) ?? status).toBe(status);
        states.set(txid, status);
      }
    },
  );

  it('reads an older, refused cancellation of a sped-up payment by its own status on its page, not by the newer one', async () => {
    const OLDER = '8'.repeat(64);
    mockReceiveAccount.mockResolvedValue(
      account(
        [chainOf(X, 2_000, null)],
        [
          payment({ currentTxid: S, cancellation: cancellationOf('pending'), ...CANCEL_WAITS }),
          faster(),
          payment({
            txid: OLDER,
            prepareId: 'prep-older',
            fee: 1_000,
            createdAt: '2026-12-15T00:00:30.000Z',
            destination: OWN,
            amount: 57_000,
            status: 'rejected',
            replacesTxid: P,
            replacementKind: 'cancel',
            currentTxid: OLDER,
          }),
          payment({
            txid: X,
            prepareId: 'prep-x',
            fee: 2_000,
            createdAt: '2026-12-15T00:04:00.000Z',
            destination: OWN,
            amount: 56_336,
            replacesTxid: P,
            replacementKind: 'cancel',
            currentTxid: X,
          }),
        ],
      ),
    );
    await renderPage(OLDER);
    const cards = within(screen.getByTestId('passkey-cancel-txs'));
    expect(cards.getByTestId('passkey-tx-replacement')).toHaveTextContent(OLDER);
    expect(cards.getByTestId('passkey-tx-replacement-status')).toHaveTextContent('Refused by the Bitcoin network');
    expect(cards.getByTestId('passkey-tx-original')).toHaveTextContent(P);
  });

  it('titles the page of a sped-up payment after the cancellation in a block while the outbox still says it waits, and reads on an event', async () => {
    mockReceiveAccount.mockResolvedValue(
      account(
        [chainOf(X, 2_000, 121)],
        [
          payment({ cancellation: cancellationOf('pending'), ...CANCEL_WAITS }),
          // A faster version the network refused: the payment was sped up, so the chain view decides.
          faster({ status: 'rejected' }),
          payment({ txid: X, replacesTxid: P, replacementKind: 'cancel', status: 'broadcast', fee: 2_000 }),
        ],
      ),
    );
    await renderPage(P);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Cancelled');
    await act(async () => publishLiveVersion());
    await settle();
    expect(mockReceiveAccount).toHaveBeenCalledTimes(2);
  });
});

// A sale and its speed-up (DFXswiss/app#2113, passkey-sale.ts): wallet-api names the sale on the payment and on every
// faster version of it (README "Sales": a speed-up of the payment carries the same sale), so the page is the page of the
// sale in every state of the speed-up, on the page of the payment and on the page of the faster version.
describe('the speed-up of a sale reads as the sale in every state', () => {
  const SALE = { currency: 'EUR', amount: '10.53', payoutAccount: 'CH…2957' };
  const sold = <T extends object>(row: T): T => ({ ...row, sale: SALE });
  const soldPayment = (change: Partial<WalletBitcoinOutgoing> = {}) => sold(payment(change));
  const soldFaster = (change: Partial<WalletBitcoinOutgoing> = {}) => sold(faster(change));

  // state, the answer of wallet-api, the status line, the card of the payment, the card of the faster version
  const SALE_STATES: [SpeedUpState, unknown[], WalletBitcoinOutgoing[], string, string, string][] = [
    [
      'pending',
      [sold(outRow(S, false, 1_410))],
      [soldPayment({ currentTxid: S }), soldFaster()],
      SALE_SPEEDING_UP,
      SALE_UNCONFIRMED,
      SALE_UNCONFIRMED,
    ],
    [
      'spedUp',
      [sold(outRow(S, true, 1_410))],
      [soldPayment({ status: 'replaced', currentTxid: S }), soldFaster({ status: 'confirmed' })],
      SALE_CONFIRMED,
      REPLACED_BY_FASTER,
      SALE_CONFIRMED,
    ],
    [
      'confirmedFirst',
      [sold(outRow(P, true))],
      [soldPayment({ status: 'confirmed' }), soldFaster({ status: 'rejected' })],
      SALE_CONFIRMED_WITHOUT_SPEED_UP,
      SALE_CONFIRMED,
      NOT_CONFIRMED,
    ],
    [
      'failed',
      [sold(outRow())],
      [soldPayment(), soldFaster({ status: 'rejected' })],
      SALE_UNCONFIRMED,
      SALE_UNCONFIRMED,
      OUTGOING_TITLES.rejected,
    ],
    [
      'notSent',
      [sold(outRow())],
      [soldPayment(), soldFaster({ status: 'failed' })],
      SALE_UNCONFIRMED,
      SALE_UNCONFIRMED,
      OUTGOING_TITLES.failed,
    ],
  ];

  it.each(SALE_STATES)(
    'a sale whose speed-up is %s: the title, status, sentence and both cards of a sale, on both pages',
    async (state, history, outgoing, status, original, replacement) => {
      mockReceiveAccount.mockResolvedValue(account(history, outgoing));
      for (const id of [P, S]) {
        const view = await renderPage(id);
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(SALE_TITLE);
        expect(screen.getAllByText(status).length).toBeGreaterThan(0);
        expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(SALE_SPEED_UP_TEXTS[state]);
        const cards = screen.getByTestId('passkey-speed-up-txs');
        expect(within(cards).getByTestId('passkey-tx-original-status')).toHaveTextContent(original);
        expect(within(cards).getByTestId('passkey-tx-replacement-status')).toHaveTextContent(replacement);
        // Never the words of a payment to a recipient.
        expect(screen.queryByText(SPEEDING_UP_TITLE)).not.toBeInTheDocument();
        expect(screen.queryByText(SPEED_UP_TEXTS[state])).not.toBeInTheDocument();
        expect(screen.queryByText('Sent Bitcoin')).not.toBeInTheDocument();
        expect(screen.queryByTestId('passkey-tx-recipient')).not.toBeInTheDocument();
        view.unmount();
      }
    },
  );

  // A refused cancellation next to the sale's speed-up: both card pairs name each transaction in one word, the sale's.
  const X_SALE = 'e'.repeat(64);
  const refusedCancel = { txid: X_SALE, state: 'failed' as const, fee: 2_000, refund: 38_000, reason: null };
  const cancelRow = payment({
    txid: X_SALE,
    prepareId: 'prep-x',
    fee: 2_000,
    destination: OWN,
    amount: 38_000,
    status: 'rejected',
    replacesTxid: P,
    replacementKind: 'cancel',
    currentTxid: X_SALE,
    speedUp: { possible: false, reason: 'SpeedUpNotPossible' },
  });
  const REFUSED_CANCEL_ROWS: [string, unknown[], WalletBitcoinOutgoing[], SpeedUpState][] = [
    [
      'a faster version waits',
      [sold(outRow(S, false, 1_410))],
      [soldPayment({ currentTxid: S, cancellation: refusedCancel }), soldFaster(), cancelRow],
      'pending',
    ],
    [
      'the faster version was refused',
      [sold(outRow())],
      [soldPayment({ cancellation: refusedCancel }), soldFaster({ status: 'rejected' }), cancelRow],
      'failed',
    ],
    [
      'the faster version was not sent',
      [sold(outRow())],
      [soldPayment({ cancellation: refusedCancel }), soldFaster({ status: 'failed' }), cancelRow],
      'notSent',
    ],
  ];

  it.each(REFUSED_CANCEL_ROWS)(
    'names every transaction of a sale once when %s and its cancellation was refused, on both pages',
    async (_name, history, outgoing, state) => {
      mockReceiveAccount.mockResolvedValue(account(history, outgoing));
      for (const id of [P, S]) {
        const view = await renderPage(id);
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(SALE_TITLE);
        expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(SALE_SPEED_UP_TEXTS[state]);
        expect(screen.getByTestId('passkey-cancellation')).toHaveTextContent(SALE_CANCELLATION_TEXTS.failed);
        const states = new Map<string, string>();
        for (const item of screen.queryAllByTestId(/^passkey-tx-(original|replacement)$/)) {
          const txid = [P, S, X_SALE].find((candidate) => item.textContent?.includes(candidate)) as string;
          const status = within(item).getByTestId(/-status$/).textContent as string;
          expect(states.get(txid) ?? status).toBe(status);
          states.set(txid, status);
        }
        // The transaction that waits is named in the words of a sale on both card pairs.
        expect(states.get(state === 'pending' ? S : P)).toBe(SALE_UNCONFIRMED);
        expect([...states.values()]).not.toContain('Unconfirmed');
        view.unmount();
      }
    },
  );

  it('names a sale in the speed-up sentence that names the payment, at a rate in the review', () => {
    const everything = Object.assign(new Error('x'), { code: 'SpeedUpSendsEverything' });
    expect(rateRefusal(everything, 'outgoing', '5', true)).toEqual({
      text: SALE_SPEED_UP_RATE_EVERYTHING,
      values: { rate: '5' },
    });
    expect(rateRefusal(everything, 'outgoing', '5')?.text).not.toBe(SALE_SPEED_UP_RATE_EVERYTHING);
  });

  it('names a sale that sold everything in the words of a sale on its page and in its review', async () => {
    mockReceiveAccount.mockResolvedValue(account([sold(outRow())], [soldPayment()]));
    await renderPage();
    mockPrepareSpeedUp.mockRejectedValueOnce(refusedAt({ live: LIVE_SENT_ALL }));
    await openReview();
    expect(screen.getByTestId('passkey-speed-up')).toHaveTextContent(SALE_SPEED_UP_RATE_EVERYTHING.split('{{')[0]);
    expect(screen.getByTestId('passkey-speed-up')).toHaveTextContent('this sale cannot be sped up: it sold everything');
  });

  it('titles the status of a sale in its words while a faster version waits and once one is in a block', () => {
    expect(
      entryStatus(sold(outRow(S, false, 1_410)) as never, soldPayment({ currentTxid: S }), undefined, 'pending'),
    ).toEqual({ title: SALE_TITLE, status: SALE_SPEEDING_UP, waiting: true, over: false });
    expect(entryStatus(sold(outRow(S, true, 1_410)) as never, soldPayment(), undefined, 'spedUp')).toEqual({
      title: SALE_TITLE,
      status: SALE_CONFIRMED,
      waiting: false,
      over: true,
    });
    expect(entryStatus(sold(outRow(P, true)) as never, soldPayment(), undefined, 'confirmedFirst')).toEqual({
      title: SALE_TITLE,
      status: SALE_CONFIRMED_WITHOUT_SPEED_UP,
      waiting: false,
      over: true,
    });
    // A payment that is no sale keeps the words of a payment.
    expect(entryStatus(outRow(S, false, 1_410) as never, payment({ currentTxid: S }), undefined, 'pending').title).toBe(
      SPEEDING_UP_TITLE,
    );
  });

  it('names the desk and history row of a sale that is being sped up as a sale, and the confirmed one as a sale', () => {
    expect(outgoingTitle(soldPayment({ currentTxid: S }))).toBe(SALE_SPEEDING_UP);
    expect(outgoingTitle(payment({ currentTxid: S }))).toBe(SPEEDING_UP_TITLE);
    expect(outgoingTitle(soldPayment({ status: 'replaced', currentTxid: S }))).toBe(SALE_OUTGOING_TITLES.confirmed);
  });

  it('gives the cards of a sale the words of a sale only where they name the state of the sale', () => {
    const view = {
      state: 'pending' as const,
      original: soldPayment({ currentTxid: S }),
      replacement: soldFaster(),
    };
    expect(speedUpPair(view as never, true).original.status).toBe(SALE_UNCONFIRMED);
    expect(speedUpPair(view as never).original.status).toBe('Unconfirmed');
  });

  it('titles the review of a sale as the review of the sale, without a recipient', async () => {
    mockReceiveAccount.mockResolvedValue(account([sold(outRow())], [soldPayment()]));
    await renderPage();
    await openReview();
    const review = screen.getByTestId('passkey-speed-up');
    expect(within(review).getByRole('heading', { level: 2 })).toHaveTextContent(SALE_SPEED_UP_REVIEW_TITLE);
    expect(within(review).getByText(SALE_SPEED_UP_REVIEW_BODY)).toBeInTheDocument();
    expect(within(review).queryByText(SPEED_UP_TITLE_OUTGOING)).not.toBeInTheDocument();
    expect(within(review).queryByText(SPEED_UP_RECIPIENT)).not.toBeInTheDocument();
  });
});

describe('the sentences the review shows, and the guards of the page around it', () => {
  // The review alone, for a payment, a sale's payment or an incoming payment.
  function review(target: BitcoinSpeedUpTarget, sale = false) {
    const send = (createWalletClient() as unknown as { bitcoinSend: () => unknown }).bitcoinSend();
    const callbacks = {
      onClose: jest.fn(),
      onSent: jest.fn(),
      onRefused: jest.fn(),
      onEnded: jest.fn(),
      onWithdrawn: jest.fn(),
      onAccount: jest.fn(() => true),
    };
    const view = render(
      <PasskeySpeedUp
        target={target}
        send={send as never}
        t={(text) => text}
        locale="en-US"
        online
        switchOn
        sale={sale}
        {...callbacks}
      />,
    );
    return { view, ...callbacks };
  }

  it.each([
    ['a payment', { direction: 'outgoing', txid: P }, false, SPEED_UP_BODY_OUTGOING],
    ["a sale's payment", { direction: 'outgoing', txid: P }, true, SALE_SPEED_UP_REVIEW_BODY],
    ['an incoming payment', { direction: 'incoming', txid: PARENT }, false, SPEED_UP_BODY_INCOMING],
  ] as const)('shows the body of %s with its figures, and no other body', async (_case, target, sale, body) => {
    if (target.direction === 'incoming') mockPrepareSpeedUp.mockResolvedValue(preparedChild());
    review(target, sale);
    await settle();
    const shown = screen.getByTestId('passkey-speed-up');
    expect(within(shown).getByText(SPEED_UP_NEW_RATE)).toBeInTheDocument();
    for (const each of [SPEED_UP_BODY_OUTGOING, SALE_SPEED_UP_REVIEW_BODY, SPEED_UP_BODY_INCOMING]) {
      expect([each, within(shown).queryAllByText(each).length]).toEqual([each, each === body ? 1 : 0]);
    }
  });

  it('names only the rate as the reason of a high fee that is a small share of the amount', async () => {
    // At 25 sat/vB P's speed-up pays 3,525 sat: more than twice the fast rate (10), less than a tenth of 40,000 sat.
    await renderPage();
    await openReview();
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({ rate: 25 }, 'su-2'));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    const warning = screen.getByTestId('passkey-speed-up-high-fee');
    expect(warning).toHaveTextContent(HIGH_FEE_RATE_TEXT);
    expect(warning).not.toHaveTextContent(HIGH_FEE_SHARE_TEXT);
  });

  it('names only the share as the reason of a high fee at a moderate rate', async () => {
    // At 15 sat/vB wallet-api adds both further coins (277 vB, 4,155 sat): more than a tenth of the amount, the rate
    // not more than twice the fast rate.
    const live: Live = { inputs: [41_000], amount: 40_000, fee: 282, vsize: 141, coins: [2_000, 1_800] };
    mockPrepareSpeedUp.mockResolvedValue(prepared({ live }));
    await renderPage();
    await openReview();
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({ rate: 15, live }, 'su-2'));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    const warning = screen.getByTestId('passkey-speed-up-high-fee');
    expect(warning).toHaveTextContent(HIGH_FEE_SHARE_TEXT);
    expect(warning).not.toHaveTextContent(HIGH_FEE_RATE_TEXT);
  });

  it('says it is offline only while offline, with the figures', async () => {
    await renderPage();
    await openReview();
    expect(screen.getByText(SPEED_UP_NEW_RATE)).toBeInTheDocument();
    expect(screen.queryByText(SPEED_UP_OFFLINE)).not.toBeInTheDocument();
    offline(true);
    expect(screen.getByText(SPEED_UP_OFFLINE)).toBeInTheDocument();
    offline(false);
    expect(screen.queryByText(SPEED_UP_OFFLINE)).not.toBeInTheDocument();
  });

  it('shows the range refusal of the field without the hint to apply the rate', async () => {
    await renderPage();
    await openReview();
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '60' } });
    expect(screen.getByText(CUSTOM_APPLY_HINT)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a fee rate from 0.1 to 50 sat/vB.');
    expect(screen.queryByText(CUSTOM_APPLY_HINT)).not.toBeInTheDocument();
  });

  // The rate the speed-up was asked at (the wallet package's `feeRate`, 10) and the rate it pays (wallet-api's
  // `feeRate`, 10.6: LIVE_SMALL_SPENT adds its coin of 1,200 sat and gives the rest of 110 sat to the fee) differ here,
  // so the field and the new fee rate show which one each reads.
  it('keeps the rate of the signed speed-up while Try again submits it again: applied, no hint to apply', async () => {
    mockPrepareSpeedUp.mockResolvedValue(prepared({ live: LIVE_SMALL_SPENT }));
    await renderPage();
    await openReview();
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({ live: LIVE_SMALL_SPENT }, 'su-2'));
    mockSign.mockRejectedValueOnce(submitError('submit-unknown', prepared({ live: LIVE_SMALL_SPENT }, 'su-2')));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    mockSubmit.mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_RETRY }));
    await settle();
    expect(screen.getByText(SPEED_UP_SENDING)).toBeInTheDocument();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('10');
    expect(screen.queryByText(CUSTOM_APPLY_HINT)).not.toBeInTheDocument();
    expect(screen.getByText(SPEED_UP_NEW_RATE).nextSibling?.textContent).toBe('10.6 sat/vB');
  });

  it('closes the review with Keep as it is after a submit without an answer, and submits nothing again', async () => {
    const { onClose } = review({ direction: 'outgoing', txid: P });
    await settle();
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
    mockSign.mockRejectedValueOnce(submitError('submit-unknown', prepared({}, 'su-2')));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent(SPEED_UP_MAY_BE_SENT);
    // The two choices of a decision: Try again and Keep as it is.
    expect(screen.getByRole('button', { name: SPEED_UP_RETRY })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_KEEP }));
    await settle();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  // A transfer of the wallet to itself that was not sent through wallet-api (no outbox row): wallet-api offers a child
  // on it like on an incoming payment, and a child of this wallet that pays for it shows its state there.
  it('offers Speed up on a transfer to itself not sent through wallet-api, and shows the child that pays for it', async () => {
    const selfRow = { ...outRow(PARENT, false, 141), netAmount: -141, direction: 'self', speedUp: { possible: true } };
    mockReceiveAccount.mockResolvedValue(account([selfRow], []));
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild());
    const page = await renderPage(PARENT);
    await openReview();
    expect(mockPrepareSpeedUp).toHaveBeenCalledWith({ direction: 'incoming', txid: PARENT }, expect.anything());
    page.unmount();

    const child = payment({ txid: CHILD, parentTxid: PARENT, destination: OWN, amount: 58_336, fee: 1_664 });
    mockReceiveAccount.mockResolvedValue(
      account(
        [{ ...selfRow, speedUp: { possible: false, reason: 'OutputAlreadySpent' } }],
        [{ ...child, currentTxid: CHILD }],
      ),
    );
    await renderPage(PARENT);
    expect(screen.getByTestId('passkey-speed-up-state')).toHaveTextContent(CHILD_TEXTS.pending);
    expect(screen.queryByTestId('passkey-speed-up-reason')).not.toBeInTheDocument();
  });
});

// Every text of the speed-up, collected from the modules that show it (every exported string, and every string of an
// exported table, of the review, its states, the sale, the page, its pairs, Cancel payment and the error texts), not
// typed a second time: each has a real translation in German, French and Italian, other than the English text, with
// the same placeholders. A text without its key in a catalog fails here.
describe('the translations of every text of the speed-up', () => {
  const MODULES = {
    speedUpTexts,
    stateTexts,
    saleTexts,
    errorTexts,
    breakdownTexts,
    cancelTexts,
    outgoingTexts,
    detailTexts,
  };
  // The texts of a module: its exported strings and the strings of its exported tables. Its exported lists hold wallet-api
  // codes, never texts; a string without a space or an ellipsis is a code or an identifier.
  function textsOf(module: Record<string, unknown>): string[] {
    const texts: string[] = [];
    const walk = (value: unknown) => {
      if (typeof value === 'string') texts.push(value);
      else if (value && typeof value === 'object' && !Array.isArray(value)) Object.values(value).forEach(walk);
    };
    Object.values(module).forEach(walk);
    return texts.filter((text) => /\s|…/.test(text));
  }
  const TEXTS = [...new Set(Object.values(MODULES).flatMap((module) => textsOf(module as Record<string, unknown>)))];
  const placeholders = (text: string) => [...text.matchAll(/{{(\w+)}}/g)].map((match) => match[1]).sort();

  it('collects the speed-up texts from the sources', () => {
    for (const text of [
      SPEED_UP,
      SPEED_UP_TITLE_OUTGOING,
      SPEED_UP_INCOMING_HINT,
      SALE_SPEED_UP_REVIEW_TITLE,
      cancelTexts.CANCEL_SPED_UP_HERE,
      PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
      CHILD_TEXTS.pending,
    ]) {
      expect(TEXTS).toContain(text);
    }
  });

  it.each([
    ['de', de],
    ['fr', fr],
    ['it', italian],
  ])('has a real translation of every one in %s, with its placeholders', (_language, catalog) => {
    const home = (catalog as unknown as Record<string, Record<string, string>>)['screens/home'];
    const faults = TEXTS.flatMap((text) => {
      const translated = home[text];
      if (typeof translated !== 'string' || translated.trim() === '') return [`no translation: ${text}`];
      if (translated === text) return [`the English text: ${text}`];
      if (placeholders(translated).join() !== placeholders(text).join()) return [`other placeholders: ${text}`];
      return [];
    });
    expect(faults).toEqual([]);
  });
});

describe('the guards of the review: no pause of its own, its rates, its confirmation, its newest render, its release', () => {
  function standalone(target: BitcoinSpeedUpTarget = { direction: 'outgoing', txid: P }) {
    const send = (createWalletClient() as unknown as { bitcoinSend: () => unknown }).bitcoinSend();
    const callbacks = {
      onClose: jest.fn(),
      onSent: jest.fn(),
      onRefused: jest.fn(),
      onEnded: jest.fn(),
      onWithdrawn: jest.fn(),
      onAccount: jest.fn(() => true),
    };
    const element = (props: Partial<typeof callbacks> & { send?: unknown } = {}) => (
      <PasskeySpeedUp
        target={target}
        send={(props.send ?? send) as never}
        t={(text) => text}
        locale="en-US"
        online
        switchOn
        {...callbacks}
        {...props}
      />
    );
    const view = render(element());
    return { view, element, ...callbacks };
  }

  it('holds no pause and no count of its own, and reads no wait in what is no refusal', () => {
    // The review asks nothing again by itself (CONTRIBUTING.md, "Where the logic lives"): no timer and no bound of
    // retries are exported, and none is kept.
    expect(Object.keys(speedUpTexts).filter((name) => /WAIT_(MS|RETRIES)|RATE_RAISED/.test(name))).toEqual([]);
    expect(isWaitRefusal(null)).toBe(false);
    expect(isWaitRefusal(undefined)).toBe(false);
  });

  it('reads a package rate below 1 sat/vB as the rate it is', () => {
    expect(newFeeRate({ ...prepared(), prepare: { ...prepared().prepare, packageFeeRate: 0.5 } } as never)).toBe(0.5);
  });

  it('asks for the confirmation of a high fee with one reason, as with both', async () => {
    await renderPage();
    await openReview();
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({ rate: 25 }, 'su-2'));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: HIGH_FEE_CONFIRM }));
    expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeEnabled();
  });

  it('calls the callbacks and the send of the newest render', async () => {
    const { view, element, onSent, onEnded, onRefused } = standalone();
    await settle();
    const newer = { onSent: jest.fn(), onEnded: jest.fn(), onRefused: jest.fn(), onClose: jest.fn() };
    // A send of a newer render: its speed-up is the one that signs.
    const newerSign = jest.fn().mockResolvedValue({ txid: S, prepareId: 'su-2', alreadySubmitted: false });
    const base = (createWalletClient() as unknown as { bitcoinSend: () => Record<string, unknown> }).bitcoinSend();
    const newerSend = {
      ...base,
      speedUp: async (target: unknown, confirm: (prepared: unknown) => Promise<boolean>, options: object) => {
        const next = await mockCheckedPrepare(target, options);
        await confirm(next);
        return newerSign(next);
      },
    };
    view.rerender(element({ ...newer, send: newerSend }));
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(newerSign).toHaveBeenCalledTimes(1);
    expect(mockSign).not.toHaveBeenCalled();
    expect(newer.onSent).toHaveBeenCalledTimes(1);
    expect(onSent).not.toHaveBeenCalled();

    // A refusal that reads wallet-api again and ends the review reaches the newest callbacks too.
    view.unmount();
    const second = standalone();
    await settle();
    const newest = { onSent: jest.fn(), onEnded: jest.fn(), onRefused: jest.fn(), onClose: jest.fn() };
    second.view.rerender(second.element(newest));
    mockPrepareSpeedUp.mockRejectedValueOnce(routeRefusal('PaymentAlreadyConfirmed'));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(newest.onRefused).toHaveBeenCalledTimes(1);
    expect(newest.onEnded).toHaveBeenCalledWith(PASSKEY_ERROR_SPEED_UP_CONFIRMED);
    expect([onEnded, onRefused, second.onEnded, second.onRefused].map((spy) => spy.mock.calls.length)).toEqual([
      0, 0, 0, 0,
    ]);
  });

  it('shows the prepared speed-up when React runs its effect twice (StrictMode)', async () => {
    const send = (createWalletClient() as unknown as { bitcoinSend: () => unknown }).bitcoinSend();
    render(
      <StrictMode>
        <PasskeySpeedUp
          target={{ direction: 'outgoing', txid: P }}
          send={send as never}
          t={(text) => text}
          locale="en-US"
          online
          switchOn
          onClose={jest.fn()}
          onSent={jest.fn()}
          onRefused={jest.fn()}
          onEnded={jest.fn()}
          onWithdrawn={jest.fn()}
          onAccount={() => true}
        />
      </StrictMode>,
    );
    await settle();
    expect(screen.getByText(SPEED_UP_NEW_RATE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeInTheDocument();
  });

  it('releases a shown speed-up once, on Keep, and not again when the review is left', async () => {
    const { view, onClose } = standalone();
    await settle();
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_KEEP }));
    expect(onClose).toHaveBeenCalledTimes(1);
    view.unmount();
    await settle();
    expect(mockRelease.mock.calls.filter(([id]) => id === 'su-1')).toHaveLength(1);
  });

  // A refusal that ends the review hands its sentence to the page and shows nothing more of the review itself.
  // The parent pays 85.1 sat/vB on its own and spends an output of G (2,000 vB paying 200 sat): a child at 10 sat/vB
  // pays for G as well; once G is in a block the parent pays every rate up to 85 by itself.
  const G3 = '4'.repeat(64);
  it.each([
    ['a lowest rate above the highest one', () => refusedAt({ live: liveAt(21_135) })],
    ['ParentFeeSufficient at the highest rate', () => refusedAt({ rate: 50, parent: parentPaying(12_000) })],
  ] as const)('ends the review at %s without a rate step of its own', async (name, answer) => {
    const incoming = name.startsWith('ParentFeeSufficient');
    if (incoming) {
      mockPrepareSpeedUp.mockResolvedValue(
        preparedChild({ parent: parentPaying(12_000, [unconfirmed(G3, 2_000, 200)]) }),
      );
    }
    const { onEnded } = standalone(incoming ? { direction: 'incoming', txid: PARENT } : undefined);
    if (!incoming) mockPrepareSpeedUp.mockReset().mockRejectedValueOnce(answer());
    await settle();
    if (incoming) {
      mockPrepareSpeedUp.mockRejectedValueOnce(answer());
      fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '50' } });
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      await settle();
    }
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('Fee rate (sat/vB)')).not.toBeInTheDocument();
  });
});

// What is offered, the review and its requests included, follows the last config read (passkey-speed-up-state.ts): a
// read that says off or fails ends a review in which nothing is signed, with a true sentence, and releases its preview;
// a speed-up already signed and submitted keeps Try again. Offline the review asks nothing: every button that asks is
// disabled, with the sentence that says why. No request starts after an await once the review was left or the switch
// read off.
describe('the review follows the switch and the connection after every await', () => {
  const field = () => screen.getByLabelText('Fee rate (sat/vB)');
  const apply = () => screen.getByRole('button', { name: 'Apply' });

  // Every config read the case causes is answered: the live read that ends the review, and the read the page starts
  // when the review ended (`onEnded` reads wallet-api again, as after every end), both off or both failed. The page then
  // follows wallet-api's newest word: still off, so nothing is offered, and the sentence stays until the next click (a
  // failed read after the end shows the page's load error with Try again besides, as after every close on develop).
  it.each([
    ['says off', () => mockGetConfig.mockResolvedValue(speedUpConfig({ bitcoinSpeedUp: false })), false],
    ['fails', () => mockGetConfig.mockRejectedValue(new Error('offline')), true],
  ] as const)(
    'ends the open review with a true sentence and releases its preview when a config read %s',
    async (_case, read, loadError) => {
      await renderPage();
      await openReview();
      expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeInTheDocument();
      const readsBefore = mockGetConfig.mock.calls.length;
      read();
      await act(async () => publishLiveVersion());
      await settle();
      // The live read and the read after the end, each answered as set above.
      expect(mockGetConfig.mock.calls.length).toBeGreaterThanOrEqual(readsBefore + 2);
      expect(speedUpEnabled()).toBe(false);
      expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
      expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(SPEED_UP_SWITCHED_OFF);
      expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
      if (loadError) expect(screen.getByText(TX_LOAD_ERROR)).toBeInTheDocument();
      else expect(screen.queryByText(TX_LOAD_ERROR)).not.toBeInTheDocument();
      expect(mockRelease).toHaveBeenCalledWith('su-1');
      expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
      expect(mockSpeedUp).not.toHaveBeenCalled();
      expect(mockSubmit).not.toHaveBeenCalled();
    },
  );

  // SPEED_UP_SWITCHED_OFF says that speeding up is not available now: true while the switch reads off, false once the
  // page offers Speed up again, so it goes as the button comes back (the rule of the page's end sentences).
  it('offers Speed up again once the next read says on, without the sentence of the switch-off, and asks nothing by itself', async () => {
    await renderPage();
    await openReview();
    mockGetConfig.mockResolvedValue(speedUpConfig({ bitcoinSpeedUp: false }));
    await act(async () => publishLiveVersion());
    await settle();
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(SPEED_UP_SWITCHED_OFF);
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    // wallet-api switches it on again: the next read offers the button, and the sentence of the switch-off goes.
    mockGetConfig.mockResolvedValue(speedUpConfig({ bitcoinSpeedUp: true }));
    await act(async () => publishLiveVersion());
    await settle();
    expect(speedUpEnabled()).toBe(true);
    expect(screen.getByRole('button', { name: SPEED_UP })).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    expect(mockSpeedUp).not.toHaveBeenCalled();
    // The click opens a new review, and wallet-api prepares again.
    await openReview();
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(2);
  });

  // A refusal of the click reports wallet-api's answer to it, a past event: it stays until the next click, also next to
  // a Speed up button that the read after the end offers again, and there below the lead-in that names it the answer to
  // the last attempt (the rule of the page's end sentences). In order: the prepare is refused with SpeedUpNotPossible
  // (the review ends with its sentence), the read after the end still offers the speed-up.
  it('keeps the sentence of a refusal of the click below the lead-in next to the button the next read offers, until the next click', async () => {
    mockPrepareSpeedUp.mockRejectedValueOnce(routeRefusal('SpeedUpNotPossible'));
    await renderPage();
    await openReview();
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: SPEED_UP })).toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-end-lead')).toHaveTextContent(speedUpTexts.SPEED_UP_END_LEAD);
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE);
    await openReview();
    expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-speed-up-end-lead')).not.toBeInTheDocument();
  });

  // The refusal of the click speaks of the transaction as it was then: here another payment reserved its output
  // (PaymentSpentOnward), and that reservation is released later. Until a read after the end offers Speed up again the
  // sentence stands alone (it is true: nothing offers otherwise); once one does, the lead-in names it the answer to the
  // last attempt, and it keeps the lead-in when a later answer withdraws the offer again, while the row's own reason
  // follows that newest answer. In order: the review's opening read offers, the prepare is refused, the read after the
  // end waits; it answers with the offer (the reservation released); a live read answers PaymentSpentOnward on the row.
  it('names a kept refusal of the click the answer to the last attempt once a later read offers Speed up again', async () => {
    await renderPage();
    let answer: (value: unknown) => void = () => undefined;
    // Every read after the review's opening one waits for this test to answer it.
    mockReceiveAccount.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    mockReceiveAccount.mockResolvedValueOnce(account([outRow()], [payment()]));
    mockPrepareSpeedUp.mockRejectedValueOnce(routeRefusal('PaymentSpentOnward'));
    await openReview();
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD);
    expect(screen.queryByTestId('passkey-speed-up-end-lead')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    // The reservation was released: the read after the end offers Speed up again.
    await act(async () => answer(account([outRow()], [payment()])));
    await settle();
    expect(screen.getByRole('button', { name: SPEED_UP })).toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-end-lead')).toHaveTextContent(speedUpTexts.SPEED_UP_END_LEAD);
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD);
    // A later answer spends the output again: the row's reason follows it, the kept sentence keeps its lead-in.
    await act(async () => publishLiveVersion());
    await settle();
    await act(async () =>
      answer(account([outRow()], [payment({ speedUp: { possible: false, reason: 'PaymentSpentOnward' } })])),
    );
    await settle();
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-reason')).toHaveTextContent(PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD);
    expect(screen.getByTestId('passkey-speed-up-end-lead')).toHaveTextContent(speedUpTexts.SPEED_UP_END_LEAD);
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD);
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
  });

  // The review's own opening read of the account is the newest answer: the page applies its rule to it before the first
  // prepare (onAccount), and a review whose speed-up that answer no longer offers ends unsigned without any prepare,
  // through the same end as a withdrawal by a later read (or closes when the answer no longer lists the transaction). A
  // failed opening read ends it with wallet-api's sentence for the failure, also without any prepare.
  it.each([
    [
      'withdrawn with a reason of the row',
      () => account([outRow()], [payment({ speedUp: { possible: false, reason: 'PaymentSpentOnward' } })]),
      { reason: PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD },
    ],
    [
      'confirmed',
      () => account([outRow(P, true)], [payment({ status: 'confirmed', speedUp: { possible: false } })]),
      { end: SPEED_UP_NOT_OFFERED_NOW },
    ],
    ['without the row', () => account([], []), { heading: TX_NOT_FOUND }],
  ] as const)(
    'ends the review before any prepare when its opening answer shows the payment %s',
    async (_case, answer, shows) => {
      await renderPage();
      // The review's opening read and every read after it answer the same.
      mockReceiveAccount.mockResolvedValue(answer());
      await openReview();
      expect(mockPrepareSpeedUp).not.toHaveBeenCalled();
      expect(mockSpeedUp).not.toHaveBeenCalled();
      expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
      if ('reason' in shows) {
        expect(screen.getByTestId('passkey-speed-up-reason')).toHaveTextContent(shows.reason);
        expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
      }
      if ('end' in shows) expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(shows.end);
      if ('heading' in shows) expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(shows.heading);
      expect(screen.queryByTestId('passkey-speed-up-end-lead')).not.toBeInTheDocument();
    },
  );

  it('ends the review before any prepare when its opening read fails', async () => {
    await renderPage();
    mockReceiveAccount.mockRejectedValueOnce(new Error('offline'));
    await openReview();
    expect(mockPrepareSpeedUp).not.toHaveBeenCalled();
    expect(mockSpeedUp).not.toHaveBeenCalled();
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(
      errorTexts.speedUpErrorMessage(new Error('offline')),
    );
  });

  // A read of the page that was on its way when Speed up was clicked is older than the review's opening answer, even
  // when it answers after it: it sets nothing once the page took the opening answer (the page orders its reads by their
  // start), so the older answer, which still offers the speed-up, neither keeps the review open nor brings Speed up
  // back. In order: a live read of the page starts and waits; Speed up is clicked; the opening answer (the payment
  // confirmed) and then the older answer (still offered) arrive in one render; every later read answers confirmed.
  it('lets no read started before the click overwrite the opening answer, and ends the review before any prepare', async () => {
    await renderPage();
    const offering = account([outRow()], [payment()]);
    const confirmed = account([outRow(P, true)], [payment({ status: 'confirmed', speedUp: { possible: false } })]);
    let older: (value: unknown) => void = () => undefined;
    let opening: (value: unknown) => void = () => undefined;
    mockReceiveAccount.mockImplementationOnce(() => new Promise((resolve) => (older = resolve)));
    const reads = mockReceiveAccount.mock.calls.length;
    await act(async () => publishLiveVersion());
    await settle();
    expect(mockReceiveAccount).toHaveBeenCalledTimes(reads + 1);
    mockReceiveAccount.mockImplementationOnce(() => new Promise((resolve) => (opening = resolve)));
    mockReceiveAccount.mockResolvedValue(confirmed);
    await openReview();
    expect(mockReceiveAccount).toHaveBeenCalledTimes(reads + 2);
    expect(screen.getByText(SPEED_UP_PREPARING)).toBeInTheDocument();
    await act(async () => {
      opening(confirmed);
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
      older(offering);
    });
    await settle();
    expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
    expect(screen.queryByText(SPEED_UP_PREPARING)).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(SPEED_UP_NOT_OFFERED_NOW);
    expect(screen.queryByRole('button', { name: SPEED_UP })).not.toBeInTheDocument();
    expect(mockPrepareSpeedUp).not.toHaveBeenCalled();
    expect(mockSpeedUp).not.toHaveBeenCalled();
  });

  // The read guard of the page itself (`stale()` of its load effect), apart from the review's own end at its opening:
  // here the opening answer OFFERS the speed-up, so `withdrawnAtOpening` stays false and only the guard decides.
  // Before the click, in order: a live read of the page starts and waits for its account answer (read n); Speed up is
  // clicked (`openingAfter` = n); the review's opening read answers offered (onAccount true, `supersededUpTo` = n); the
  // review prepares su-1 and shows its figures; then read n answers with an answer that withdraws the offer, or fails.
  // Read n started before the click (n <= `supersededUpTo`), so it sets neither the view nor `loaded`: `offered` stays
  // true and the review stays open with su-1. Without the guard the withdrawn answer would set the view (no offer) and
  // the failed one `loaded.read` false (`readAfterClose` false); either makes `offered` false and ends the review.
  // After the click, the mirror: a live read starts while the review is open (the page's read n + 1, above
  // `supersededUpTo`; the review's opening read is not one of the page's numbered reads) and answers the same; it is
  // newer than the opening answer, so it sets the view or `loaded` and ends the review (the row's reason, or
  // SPEED_UP_READ_FAILED), which releases su-1.
  it.each([
    ['withdraws the offer', 'withdraws'],
    ['fails', 'fails'],
  ] as const)(
    'keeps the review open when a read started before the click %s after the opening answer offered the speed-up, and ends it when a read started after the click does',
    async (_case, outcome) => {
      await renderPage();
      const offering = account([outRow()], [payment()]);
      const withdrawn = account([outRow()], [payment({ speedUp: { possible: false, reason: 'PaymentSpentOnward' } })]);
      let resolveOlder: (value: unknown) => void = () => undefined;
      let rejectOlder: (reason: unknown) => void = () => undefined;
      mockReceiveAccount.mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            resolveOlder = resolve;
            rejectOlder = reject;
          }),
      );
      const reads = mockReceiveAccount.mock.calls.length;
      await act(async () => publishLiveVersion());
      await settle();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(reads + 1);
      mockReceiveAccount.mockResolvedValue(offering);
      await openReview();
      // The opening answer offered it: the review prepared su-1 and shows its figures.
      expect(mockReceiveAccount).toHaveBeenCalledTimes(reads + 2);
      expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
      expect(within(screen.getByTestId('passkey-speed-up')).getByText(SPEED_UP_NEW_RATE)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeEnabled();
      // The older read answers now: it sets nothing.
      await act(async () => {
        if (outcome === 'withdraws') resolveOlder(withdrawn);
        else rejectOlder(new Error('offline'));
      });
      await settle();
      await settle();
      expect(within(screen.getByTestId('passkey-speed-up')).getByText(SPEED_UP_NEW_RATE)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeEnabled();
      expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-speed-up-reason')).not.toBeInTheDocument();
      expect(mockRelease).not.toHaveBeenCalled();
      expect(mockReceiveAccount).toHaveBeenCalledTimes(reads + 2);
      // The mirror: a read started after the click answers the same and ends the review.
      if (outcome === 'withdraws') mockReceiveAccount.mockResolvedValue(withdrawn);
      else mockReceiveAccount.mockRejectedValueOnce(new Error('offline'));
      await act(async () => publishLiveVersion());
      await settle();
      await settle();
      expect(mockReceiveAccount.mock.calls.length).toBeGreaterThanOrEqual(reads + 3);
      expect(screen.queryByTestId('passkey-speed-up')).not.toBeInTheDocument();
      if (outcome === 'withdraws') {
        expect(screen.getByTestId('passkey-speed-up-reason')).toHaveTextContent(PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD);
        expect(screen.queryByTestId('passkey-speed-up-end')).not.toBeInTheDocument();
      } else {
        expect(screen.getByTestId('passkey-speed-up-end')).toHaveTextContent(SPEED_UP_READ_FAILED);
      }
      expect(mockRelease).toHaveBeenCalledWith('su-1');
      expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
      expect(mockSign).not.toHaveBeenCalled();
    },
  );

  // The review ends by itself once the page says its opening answer does not offer the speed-up, also while the
  // page's `offered` still reads true (an older answer in the same render): it never stays «preparing».
  it('ends by itself when its opening answer does not offer the speed-up, whatever `offered` still says', async () => {
    const onWithdrawn = jest.fn();
    const onAccount = jest.fn(() => false);
    const send = (createWalletClient() as unknown as { bitcoinSend: () => unknown }).bitcoinSend();
    render(
      <PasskeySpeedUp
        target={{ direction: 'outgoing', txid: P }}
        send={send as never}
        t={(text) => text}
        locale="en-US"
        online
        switchOn
        offered
        listed
        onClose={jest.fn()}
        onSent={jest.fn()}
        onRefused={jest.fn()}
        onEnded={jest.fn()}
        onWithdrawn={onWithdrawn}
        onAccount={onAccount}
      />,
    );
    await settle();
    expect(onAccount).toHaveBeenCalledTimes(1);
    expect(onWithdrawn).toHaveBeenCalledTimes(1);
    expect(mockPrepareSpeedUp).not.toHaveBeenCalled();
  });

  it('ends the rate step of a wait with the sentence when the switch reads off, and Apply asks nothing', async () => {
    mockPrepareSpeedUp.mockRejectedValueOnce(routeRefusal('AccountSyncPending'));
    const { update, onEnded } = await renderReview();
    expect(field()).toHaveValue('10');
    await update({ switchOn: false });
    expect(onEnded).toHaveBeenCalledWith(SPEED_UP_SWITCHED_OFF);
    fireEvent.click(apply());
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
  });

  it('releases the answer of a prepare on its way when the switch reads off, and shows no figures', async () => {
    let answer: (value: unknown) => void = () => undefined;
    mockPrepareSpeedUp.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const { update, onEnded } = await renderReview();
    expect(screen.getByText(SPEED_UP_PREPARING)).toBeInTheDocument();
    await update({ switchOn: false });
    expect(onEnded).toHaveBeenCalledWith(SPEED_UP_SWITCHED_OFF);
    await act(async () => answer(prepared()));
    await settle();
    expect(mockRelease).toHaveBeenCalledWith('su-1');
    expect(screen.queryByText(SPEED_UP_NEW_RATE)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SPEED_UP_CONFIRM })).not.toBeInTheDocument();
  });

  // The last switch check of this device is the confirmation callback, before the passkey ceremony (the gate): a switch
  // read off while the confirmation's prepare runs declines it there.
  it('declines the confirmation before its passkey ceremony when the switch reads off while its prepare runs, and ends with the sentence', async () => {
    const { update, onEnded, onSent } = await renderReview();
    let answer: (value: unknown) => void = () => undefined;
    mockPrepareSpeedUp.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByText(SPEED_UP_SENDING)).toBeInTheDocument();
    // While the confirmation runs, the review is not ended by the switch: the confirmation itself declines.
    await update({ switchOn: false });
    expect(onEnded).not.toHaveBeenCalled();
    await act(async () => answer(prepared({}, 'su-2')));
    await settle();
    expect(mockGate).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledWith('su-2');
    expect(onEnded).toHaveBeenCalledWith(SPEED_UP_SWITCHED_OFF);
    expect(onSent).not.toHaveBeenCalled();
    expect(mockHoldRelease).toHaveBeenCalledTimes(1);
  });

  // During the passkey ceremony (the gate of wallet-client.ts) the device reads the switch no more: @dfx.swiss/wallet's
  // confirmSignSubmit signs right after its gate, with no step for the app. wallet-api refuses the submit of a speed-up
  // with 403 WalletFeatureDisabled while its switch is off (bitcoin-send.service.ts), and the review ends with the
  // sentence of a refused submit; nothing is sent.
  it('ends with the refused submit when the switch reads off during the passkey ceremony and wallet-api refuses it', async () => {
    const { update, onEnded, onSent, onRefused } = await renderReview();
    let pass: (value: unknown) => void = () => undefined;
    mockGate.mockReturnValueOnce(new Promise((resolve) => (pass = resolve)));
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(mockGate).toHaveBeenCalledTimes(1);
    expect(screen.getByText(SPEED_UP_SENDING)).toBeInTheDocument();
    // The ceremony runs: the switch reads off, and the review neither ends nor releases anything by itself.
    await update({ switchOn: false });
    expect(onEnded).not.toHaveBeenCalled();
    expect(mockRelease).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
    mockSign.mockRejectedValueOnce(
      submitError('submit-refused', prepared({}, 'su-2'), {
        code: 'WalletFeatureDisabled',
        userMessage: 'x',
        retryable: false,
        statusCode: 403,
      }),
    );
    await act(async () => pass(undefined));
    await settle();
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(onEnded).toHaveBeenCalledWith(SPEED_UP_NOT_SENT);
    expect(onSent).not.toHaveBeenCalled();
    expect(onRefused).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: SPEED_UP_RETRY })).not.toBeInTheDocument();
    expect(mockHoldRelease).toHaveBeenCalledTimes(1);
  });

  it('keeps Try again of a signed speed-up when the switch reads off: it submits the same speed-up', async () => {
    const { update, onEnded } = await renderReview();
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
    mockSign.mockRejectedValueOnce(submitError('submit-unknown', prepared({}, 'su-2')));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent(SPEED_UP_MAY_BE_SENT);
    await update({ switchOn: false });
    expect(onEnded).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: SPEED_UP_RETRY })).toBeEnabled();
    mockSubmit.mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_RETRY }));
    await settle();
    expect(mockSubmit).toHaveBeenCalledTimes(1);
    expect(screen.getByText(SPEED_UP_SENDING)).toBeInTheDocument();
    expect(onEnded).not.toHaveBeenCalled();
  });

  // The page's newest account answer no longer offers the speed-up (`offered`, passkey-tx-detail.tsx): a review that has
  // signed nothing ends once (onWithdrawn) and releases its preview; the page then unmounts it. Should it stay mounted
  // (here: the spy keeps it), the handlers of Apply and of the confirmation ask nothing.
  it('ends the figures once when the speed-up is no longer offered, and Apply and the confirmation ask nothing', async () => {
    const { update, onWithdrawn, onEnded, onClose } = await renderReview();
    const confirm = () => screen.getByRole('button', { name: SPEED_UP_CONFIRM });
    await update({ offered: false });
    expect(onWithdrawn).toHaveBeenCalledTimes(1);
    expect(onEnded).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledTimes(1);
    expect(mockRelease).toHaveBeenCalledWith('su-1');
    // The confirmation's handler, with the shown figures applied: no prepare, no ceremony, no signature.
    fireEvent.click(confirm());
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    expect(mockGate).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
    expect(screen.queryByText(SPEED_UP_SENDING)).not.toBeInTheDocument();
    // Apply's handler with another valid rate: no prepare.
    fireEvent.change(field(), { target: { value: '12' } });
    fireEvent.click(apply());
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    expect(mockGate).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
    expect(onWithdrawn).toHaveBeenCalledTimes(1);
  });

  it('ends the rate step of a wait once when the speed-up is no longer offered, and Apply asks nothing', async () => {
    mockPrepareSpeedUp.mockRejectedValueOnce(routeRefusal('AccountSyncPending'));
    const { update, onWithdrawn } = await renderReview();
    expect(field()).toHaveValue('10');
    await update({ offered: false });
    expect(onWithdrawn).toHaveBeenCalledTimes(1);
    expect(mockRelease).not.toHaveBeenCalled();
    // Apply's handler, should the page keep the review mounted (the spy does): no prepare.
    fireEvent.click(apply());
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
  });

  // A switch read off ends the review with its own sentence, and an answer without the transaction closes it: neither
  // ends it a second time as withdrawn.
  it.each([
    ['the switch reads off', { switchOn: false }, 'onEnded'],
    ['the answer no longer lists the transaction', { listed: false }, 'onClose'],
  ] as const)('leaves the end to its own rule when %s together with the offer', async (_case, change, callback) => {
    const callbacks = await renderReview();
    await callbacks.update({ ...change, offered: false });
    expect(callbacks[callback]).toHaveBeenCalledTimes(1);
    expect(callbacks.onWithdrawn).not.toHaveBeenCalled();
  });

  // The last check of the offer on this device is the confirmation callback, before the passkey ceremony (the gate), as
  // for the switch: an answer that withdraws the speed-up while the confirmation's prepare runs declines it there.
  it('declines the confirmation before its passkey ceremony when the speed-up is withdrawn while its prepare runs', async () => {
    const { update, onWithdrawn, onEnded, onSent } = await renderReview();
    let answer: (value: unknown) => void = () => undefined;
    mockPrepareSpeedUp.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByText(SPEED_UP_SENDING)).toBeInTheDocument();
    // While the confirmation runs, the review is not ended by the answer: the confirmation itself declines.
    await update({ offered: false });
    expect(onWithdrawn).not.toHaveBeenCalled();
    await act(async () => answer(prepared({}, 'su-2')));
    await settle();
    expect(mockGate).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledWith('su-2');
    expect(onWithdrawn).toHaveBeenCalledTimes(1);
    expect(onEnded).not.toHaveBeenCalled();
    expect(onSent).not.toHaveBeenCalled();
    expect(mockHoldRelease).toHaveBeenCalledTimes(1);
  });

  it('disables Apply and the confirmation in the figures offline, says why, and asks nothing', async () => {
    const { update } = await renderReview();
    expect(screen.queryByText(SPEED_UP_OFFLINE)).not.toBeInTheDocument();
    await update({ online: false });
    expect(screen.getByText(SPEED_UP_OFFLINE)).toBeInTheDocument();
    fireEvent.change(field(), { target: { value: '12' } });
    expect(apply()).toBeDisabled();
    expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeDisabled();
    fireEvent.click(apply());
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    // Online again: Apply asks.
    await update({ online: true });
    expect(screen.queryByText(SPEED_UP_OFFLINE)).not.toBeInTheDocument();
    expect(apply()).toBeEnabled();
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({ rate: 12 }, 'su-2'));
    fireEvent.click(apply());
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(2);
    expect(mockPrepareSpeedUp).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ feeRateSatPerVb: 12 }),
    );
  });

  it('disables Apply in the rate step offline, says why, and keeps Keep', async () => {
    mockPrepareSpeedUp.mockRejectedValueOnce(routeRefusal('AccountSyncPending'));
    const { update, onClose } = await renderReview();
    await update({ online: false });
    expect(screen.getByText(SPEED_UP_OFFLINE)).toBeInTheDocument();
    expect(apply()).toBeDisabled();
    fireEvent.click(apply());
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: SPEED_UP_KEEP })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_KEEP }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('disables Try again offline, says why, and submits only once online again', async () => {
    const { update } = await renderReview();
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({}, 'su-2'));
    mockSign.mockRejectedValueOnce(submitError('submit-unknown', prepared({}, 'su-2')));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    await update({ online: false });
    expect(screen.getByText(SPEED_UP_OFFLINE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: SPEED_UP_RETRY })).toBeDisabled();
    expect(screen.getByRole('button', { name: SPEED_UP_KEEP })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_RETRY }));
    await settle();
    expect(mockSubmit).not.toHaveBeenCalled();
    await update({ online: true });
    expect(screen.getByRole('button', { name: SPEED_UP_RETRY })).toBeEnabled();
    mockSubmit.mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_RETRY }));
    await settle();
    expect(mockSubmit).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the review is left', async (review: Awaited<ReturnType<typeof renderReview>>) => review.view.unmount()],
    [
      'the switch reads off',
      async (review: Awaited<ReturnType<typeof renderReview>>) => review.update({ switchOn: false }),
    ],
  ] as const)('sends no prepare when %s while the shown preview is being released', async (_case, interrupt) => {
    const review = await renderReview();
    let released: () => void = () => undefined;
    mockRelease.mockReturnValueOnce(new Promise<void>((resolve) => (released = resolve)));
    fireEvent.change(field(), { target: { value: '12' } });
    fireEvent.click(apply());
    await settle();
    expect(mockRelease).toHaveBeenCalledWith('su-1');
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
    await interrupt(review);
    await act(async () => released());
    await settle();
    expect(mockPrepareSpeedUp).toHaveBeenCalledTimes(1);
  });
});

// The cancellation of a payment with a faster version, on the payment's page and on its own page (opened by its id):
// while the outbox has it queued and the chain view does not list it, both read «Being sent»; once the chain view
// lists it, its own page keeps its title («Sent to yourself») and the chain view's status, as the card says.
describe("a sped-up payment's cancellation on both pages", () => {
  const queuedX = (status: WalletBitcoinOutgoing['status']) =>
    payment({
      txid: X,
      prepareId: 'prep-x',
      fee: 2_000,
      createdAt: '2026-12-15T00:04:00.000Z',
      destination: OWN,
      amount: 56_336,
      status,
      replacesTxid: P,
      replacementKind: 'cancel',
      currentTxid: X,
      cancellable: false,
      speedUp: { possible: false, reason: 'SpeedUpNotPossible' },
    });
  const answerWith = (status: WalletBitcoinOutgoing['status'], listed: boolean) =>
    account(
      [chainOf(S, 1_410, null, 'outgoing'), ...(listed ? [chainOf(X, 2_000, null)] : [])],
      [
        payment({
          currentTxid: S,
          cancellable: false,
          speedUp: { possible: false, reason: 'CancelPending' },
          cancellation: cancellationOf('pending'),
        }),
        faster(),
        queuedX(status),
      ],
    );
  const xCard = () =>
    within(screen.getByTestId('passkey-cancel-txs')).getByTestId('passkey-tx-replacement-status').textContent;
  const status = () => screen.getByText('Status', { selector: 'dt' }).nextElementSibling?.textContent;

  it.each([
    ['queued, not listed', 'queued', false, OUTGOING_TITLES.queued, OUTGOING_TITLES.queued, OUTGOING_TITLES.queued],
    ['queued, listed', 'queued', true, 'Unconfirmed', 'Sent to yourself', 'Unconfirmed'],
    ['broadcast, listed', 'broadcast', true, 'Unconfirmed', 'Sent to yourself', 'Unconfirmed'],
  ] as const)('%s', async (_name, xStatus, listed, card, title, line) => {
    mockReceiveAccount.mockResolvedValue(answerWith(xStatus, listed));
    const paymentPage = await renderPage(P);
    expect(xCard()).toBe(card);
    paymentPage.unmount();
    await renderPage(X);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(title);
    expect(status()).toBe(line);
    expect(xCard()).toBe(card);
  });

  // The payment's own page reads its chain row before its outbox row; so does the cancellation's page: a payment the
  // outbox calls confirmed while the chain view holds it unconfirmed again (a reorg) beat no cancellation on either.
  it('decides by the payment chain row on both pages, before its outbox row', async () => {
    mockReceiveAccount.mockResolvedValue(
      account(
        [chainOf(P, 282, null, 'outgoing')],
        [
          payment({
            status: 'confirmed',
            ...api('PaymentAlreadyConfirmed', false),
            cancellation: cancellationOf('failed'),
          }),
          faster({ status: 'rejected' }),
          queuedX('rejected'),
        ],
      ),
    );
    const paymentPage = await renderPage(P);
    expect(xCard()).toBe(OUTGOING_TITLES.rejected);
    paymentPage.unmount();
    await renderPage(X);
    expect(xCard()).toBe(OUTGOING_TITLES.rejected);
  });
});

// Every combination of the outbox statuses of a payment P, one faster version S and its cancellation X that wallet-api
// answers (wallet-api develop, since DFXswiss/wallet-api#204, and before it alike: the outbox, `followChain` and the
// refusals of `speedUpRefusal` and `cancelRefusal` are the same), with no chain row in a block or one of P, S or X, for a payment, a child and a sale.
// Two chain views:
// - `every`: every transaction of the outbox listed (in a block where `block` says so), the page of each rendered; on
//   each page every card shows one state per transaction;
// - `mempool`: what wallet-api's chain view can hold (the transaction in a block, else the one transaction of P, S and X
//   the mempool holds, as they spend the same coins: the newest one sent, or confirmed before a reorg, or a queued one
//   the chain sync already saw while the outbox still has it queued, `listed`), for a child with its incoming payment
//   unconfirmed, confirmed or not in the loaded history; rendered are the pages the wallet opens (the payment's, and
//   that of every transaction the chain view lists, the incoming payment's included). One transaction shows one state
//   across all of them: the heading and the status line of a page (for the transaction it shows) and every card.
describe('one state per transaction on every page, for every combination of the outbox wallet-api answers', () => {
  type Status = WalletBitcoinOutgoing['status'] | 'none';
  type Combo = {
    kind: 'payment' | 'child' | 'sale';
    p: Status;
    s: Status;
    x: Status;
    block: 'none' | 'P' | 'S' | 'X';
    chain: 'every' | 'mempool';
    // In the mempool view: whether the chain sync already saw a queued transaction (true where none is queued).
    listed: boolean;
    // The incoming payment a child pays for, in the loaded history ('none' for a payment and a sale).
    parent: 'none' | 'unconfirmed' | 'confirmed';
  };
  const STATUSES: Status[] = ['queued', 'broadcast', 'confirmed', 'replaced', 'rejected', 'failed'];
  const LIVE_STATUSES: Status[] = ['queued', 'broadcast'];
  const CANCELLATION_STATE = {
    queued: 'pending',
    broadcast: 'pending',
    confirmed: 'cancelled',
    replaced: 'confirmedFirst',
    rejected: 'failed',
    failed: 'failed',
  } as const;

  // What wallet-api's outbox can hold at once:
  // - a replacement exists only of a payment that was broadcast (speedUpRefusal, cancelRefusal); a payment that ended
  //   without a block (refused, not sent) can have one from before it ended;
  // - at most one version or the cancellation is confirmed, and followChain ends the others `replaced` (a version the
  //   confirmed one replaced) or `rejected`; a payment is `replaced` only once a replacement is confirmed (or was, before a
  //   reorg took it out of its block: then it stays `replaced`);
  // - a faster version is no more prepared while a cancellation waits (CancelPending), nor a cancellation while a
  //   faster version is still queued (PaymentNotBroadcast);
  // - a chain row in a block of a transaction the outbox has queued, refused or not sent does not exist.
  function reachable({ p, s, x, block }: Combo): boolean {
    if ((s !== 'none' || x !== 'none') && (p === 'queued' || p === 'failed')) return false;
    if (s === 'none' && x === 'none' && p === 'replaced') return false;
    const confirmed = [p, s, x].filter((status) => status === 'confirmed').length;
    if (confirmed > 1) return false;
    if (p === 'replaced' && s !== 'confirmed' && x !== 'confirmed' && s !== 'replaced') return false;
    if (s === 'replaced' && x !== 'confirmed') return false;
    if (x === 'replaced' && p !== 'confirmed' && s !== 'confirmed') return false;
    if (p === 'confirmed' && (LIVE_STATUSES.includes(s) || LIVE_STATUSES.includes(x))) return false;
    if (s === 'confirmed' && (p !== 'replaced' || LIVE_STATUSES.includes(x))) return false;
    if (x === 'confirmed' && (p !== 'replaced' || LIVE_STATUSES.includes(s))) return false;
    if (LIVE_STATUSES.includes(x) && s === 'queued') return false;
    const inBlock = { none: 'broadcast', P: p, S: s, X: x }[block];
    return !['none', 'queued', 'rejected', 'failed'].includes(inBlock);
  }

  // The incoming payment of a child: unconfirmed only while no version of the child and no cancellation of it is or was
  // in a block (each spends an output of it).
  function parentsOf({ kind, p, s, x, block }: Pick<Combo, 'kind' | 'p' | 's' | 'x' | 'block'>): Combo['parent'][] {
    if (kind !== 'child') return ['none'];
    const spent = block !== 'none' || [p, s, x].includes('confirmed') || [p, s].includes('replaced');
    return spent ? ['none', 'confirmed'] : ['none', 'unconfirmed', 'confirmed'];
  }

  const COMBO_COUNT = 727;
  const DEVELOP_LAG = { payment: 15, child: 0, sale: 15 };
  const COMBOS: Combo[] = [];
  for (const kind of ['payment', 'child', 'sale'] as const) {
    for (const p of STATUSES) {
      for (const s of ['none', ...STATUSES] as Status[]) {
        for (const x of ['none', ...STATUSES] as Status[]) {
          for (const block of ['none', 'P', 'S', 'X'] as const) {
            const base = { kind, p, s, x, block };
            if (!reachable({ ...base, chain: 'every', listed: true, parent: 'none' })) continue;
            COMBOS.push({ ...base, chain: 'every', listed: true, parent: 'none' });
            const listings = [p, s, x].includes('queued') ? [true, false] : [true];
            for (const listed of listings) {
              for (const parent of parentsOf(base)) COMBOS.push({ ...base, chain: 'mempool', listed, parent });
            }
          }
        }
      }
    }
  }

  // The transactions the chain view of a combination lists.
  function listedOf({ p, s, x, block, chain, listed }: Combo): ('P' | 'S' | 'X')[] {
    const statusOf = { P: p, S: s, X: x };
    const all = (['P', 'S', 'X'] as const).filter((key) => statusOf[key] !== 'none');
    if (chain === 'every') return all;
    if (block !== 'none') return [block];
    // A transaction the outbox has confirmed while no block holds it lost its block in a reorg: the view no longer
    // lists it.
    const pool = (['X', 'S', 'P'] as const).find(
      (key) => statusOf[key] === 'broadcast' || (statusOf[key] === 'queued' && listed),
    );
    return pool ? [pool] : [];
  }

  // develop's pages of a payment never sped up (no S; every payment while wallet-api's switch is off), whose outbox and
  // chain view disagree about a block (the outbox follows the chain in a separate job, or a reorg took a block away):
  // there the outbox decides the cancellation pair and the chain view the status line, as on develop, which this pull
  // request does not change (reported in the pull request). Every other combination shows one state per transaction.
  function developLag({ kind, p, s, x, block }: Combo): boolean {
    if (kind === 'child' || s !== 'none') return false;
    const statusOf = { P: p, X: x } as Record<string, Status>;
    const confirmed = (['P', 'X'] as const).find((key) => statusOf[key] === 'confirmed');
    return block === 'none' ? confirmed !== undefined : statusOf[block] !== 'confirmed';
  }

  function answerOf(combo: Combo) {
    const { kind, p, s, x, block, parent } = combo;
    const child = kind === 'child';
    const sold = kind === 'sale' ? { sale: SALE_ROW } : {};
    const fee = child ? 1_664 : 282;
    const ended = { cancellable: false, speedUp: { possible: false, reason: 'SpeedUpNotPossible' } };
    const outbox: WalletBitcoinOutgoing[] = [
      payment({
        ...(child ? { parentTxid: PARENT, destination: OWN, amount: 58_336, fee } : {}),
        ...sold,
        ...ended,
        status: p as WalletBitcoinOutgoing['status'],
        currentTxid: s === 'queued' || s === 'broadcast' || s === 'confirmed' ? S : P,
        cancellation: x === 'none' ? null : cancellationOf(CANCELLATION_STATE[x as keyof typeof CANCELLATION_STATE]),
      }),
    ];
    if (s !== 'none') {
      outbox.push(
        faster({
          ...(child ? { destination: OWN, amount: 58_336 } : {}),
          ...sold,
          status: s as WalletBitcoinOutgoing['status'],
        }),
      );
    }
    if (x !== 'none') {
      outbox.push(
        payment({
          txid: X,
          prepareId: 'prep-x',
          fee: 2_000,
          createdAt: '2026-12-15T00:04:00.000Z',
          destination: OWN,
          amount: 56_336,
          status: x as WalletBitcoinOutgoing['status'],
          replacesTxid: P,
          replacementKind: 'cancel',
          currentTxid: X,
          ...ended,
        }),
      );
    }
    const direction = child ? 'self' : 'outgoing';
    const shown = listedOf(combo);
    const chain = [
      ...(shown.includes('P') ? [{ ...chainOf(P, fee, block === 'P' ? 120 : null, direction), ...sold }] : []),
      ...(shown.includes('S') ? [{ ...chainOf(S, 1_410, block === 'S' ? 121 : null, direction), ...sold }] : []),
      ...(shown.includes('X') ? [chainOf(X, 2_000, block === 'X' ? 121 : null)] : []),
      ...(parent === 'none'
        ? []
        : [
            {
              txid: PARENT,
              confirmed: parent === 'confirmed',
              height: parent === 'confirmed' ? 118 : null,
              time: parent === 'confirmed' ? 1_765_755_600 : null,
              netAmount: 60_000,
              fee: null,
              direction: 'incoming',
              speedUp: { possible: false, reason: 'OutputAlreadySpent' },
            },
          ]),
    ];
    return account(chain, outbox);
  }

  // Every text a page shows as the state of one transaction, by the state it names. The words of a sale and the
  // confirmations of the chain view name the same states; a text in none of these fails the test (stateOf).
  const STATE_WORDS: Record<string, string[]> = {
    beingSent: [OUTGOING_TITLES.queued, SALE_OUTGOING_TITLES.queued],
    unconfirmed: ['Unconfirmed', OUTGOING_TITLES.broadcast, SALE_UNCONFIRMED, SALE_OUTGOING_TITLES.broadcast],
    cancelling: [CANCELLING_TITLE, SALE_CANCELLING],
    confirmed: [
      OUTGOING_TITLES.confirmed,
      SALE_CONFIRMED,
      SALE_OUTGOING_TITLES.confirmed,
      CONFIRMED_WITHOUT_SPEED_UP,
      SALE_CONFIRMED_WITHOUT_SPEED_UP,
    ],
    cancelled: [OUTGOING_TITLES.replaced, SALE_OUTGOING_TITLES.replaced],
    refused: [OUTGOING_TITLES.rejected, SALE_OUTGOING_TITLES.rejected],
    notSent: [OUTGOING_TITLES.failed, SALE_OUTGOING_TITLES.failed],
    open: [PAYMENT_NOT_FINAL, PAYMENT_NOT_FINAL_STATUS, SALE_NOT_FINAL],
    replacedByFaster: [REPLACED_BY_FASTER],
    notConfirmed: [NOT_CONFIRMED],
  };
  // Headings that name the kind of a transaction or the course of a payment, not the state of one transaction.
  const NO_STATE = [SPEEDING_UP_TITLE, SALE_SPEEDING_UP, SALE_TITLE, ...Object.values(HISTORY_TITLES)];

  function stateOf(text: string): string | undefined {
    if (NO_STATE.includes(text)) return undefined;
    const state = Object.keys(STATE_WORDS).find((key) => STATE_WORDS[key].includes(text));
    if (state === undefined) throw new Error(`a text of no known state: ${text}`);
    return state;
  }

  // The states the open page shows, by txid: its heading and status line for the transaction it shows (the txid of
  // its facts), and every card of its pairs.
  function shownStates(page: string): [txid: string, state: string | undefined, where: string][] {
    const facts = screen.getByText('Transaction ID', { selector: 'dt' }).parentElement as HTMLElement;
    const own = within(facts).getByText(/^[0-9a-f]{64}$/).textContent as string;
    const status = screen.getByText('Status', { selector: 'dt' }).nextElementSibling?.textContent as string;
    const heading = screen.getByRole('heading', { level: 1 }).textContent as string;
    const on = `page ${page.slice(0, 1)}`;
    const states: [string, string | undefined, string][] = [
      [own, stateOf(heading), `${on} heading «${heading}»`],
      [own, stateOf(status), `${on} status «${status}»`],
    ];
    for (const item of screen.queryAllByTestId(/^passkey-tx-(original|replacement)$/)) {
      const txid = [P, S, X, PARENT].find((candidate) => item.textContent?.includes(candidate)) as string;
      const text = within(item).getByTestId(/-status$/).textContent as string;
      states.push([txid, stateOf(text), `${on} card «${text}»`]);
    }
    return states;
  }

  // The states each transaction shows on the cards of the open page, by txid; a fault for every transaction shown with
  // two (the chain view `every`).
  function twoCardStates(): string[] {
    const states = new Map<string, string>();
    const faults: string[] = [];
    for (const item of screen.queryAllByTestId(/^passkey-tx-(original|replacement)$/)) {
      const txid = [P, S, X].find((candidate) => item.textContent?.includes(candidate)) as string;
      const status = within(item).getByTestId(/-status$/).textContent as string;
      const before = states.get(txid);
      if (before !== undefined && before !== status) faults.push(`${txid.slice(0, 1)}: ${before} / ${status}`);
      states.set(txid, status);
    }
    return faults;
  }

  // The transactions shown with two states across the pages of one answer.
  function twoStates(shown: [string, string | undefined, string][]): string[] {
    const byTxid = new Map<string, Map<string, string>>();
    for (const [txid, state, where] of shown) {
      if (state === undefined) continue;
      const states = byTxid.get(txid) ?? new Map<string, string>();
      if (!states.has(state)) states.set(state, where);
      byTxid.set(txid, states);
    }
    return [...byTxid]
      .filter(([, states]) => states.size > 1)
      .map(([txid, states]) => `${txid.slice(0, 1)}: ${[...states.values()].join(' / ')}`);
  }

  it('names every state in one way only', () => {
    const words = Object.values(STATE_WORDS).map((list) => [...new Set(list)]);
    expect(new Set(words.flat()).size).toBe(words.flat().length);
    expect(words.flat().filter((word) => NO_STATE.includes(word))).toEqual([]);
  });

  it('enumerates every reachable combination', () => {
    // 3 kinds; the rules above leave these combinations of the 6 × 7 × 7 statuses and 4 blocks.
    expect(COMBOS.filter((combo) => combo.chain === 'every')).toHaveLength(426);
    // Each again with the mempool's chain view, a queued transaction seen by the chain sync or not, and a child with
    // its incoming payment unconfirmed (where it can be), confirmed or not loaded.
    expect(COMBOS.filter((combo) => combo.chain === 'mempool')).toHaveLength(COMBO_COUNT);
    expect(COMBOS).toContainEqual({
      kind: 'sale',
      p: 'broadcast',
      s: 'queued',
      x: 'rejected',
      block: 'none',
      chain: 'every',
      listed: true,
      parent: 'none',
    });
    expect(COMBOS).toContainEqual({
      kind: 'child',
      p: 'queued',
      s: 'none',
      x: 'none',
      block: 'none',
      chain: 'mempool',
      listed: false,
      parent: 'unconfirmed',
    });
  });

  it.each(['payment', 'child', 'sale'] as const)(
    'shows one state per transaction on every page of a %s, every transaction listed',
    async (kind) => {
      const faults: string[] = [];
      for (const combo of COMBOS.filter((each) => each.kind === kind && each.chain === 'every')) {
        mockReceiveAccount.mockResolvedValue(answerOf(combo));
        for (const page of [P, ...(combo.s === 'none' ? [] : [S]), ...(combo.x === 'none' ? [] : [X])]) {
          const view = await renderPage(page);
          expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
          for (const fault of twoCardStates()) {
            faults.push(
              `P ${combo.p}, S ${combo.s}, X ${combo.x}, block ${combo.block}, page ${page.slice(0, 1)}: ${fault}`,
            );
          }
          view.unmount();
        }
      }
      expect(faults).toEqual([]);
    },
    300_000,
  );

  it.each(['payment', 'child', 'sale'] as const)(
    'shows one state per transaction across the headings, status lines and cards of every page of a %s',
    async (kind) => {
      const faults: string[] = [];
      const combos = COMBOS.filter((each) => each.kind === kind && each.chain === 'mempool');
      // develop's own pages (developLag) are left out; none of a child, and few of a payment or a sale.
      expect(combos.filter(developLag)).toHaveLength(DEVELOP_LAG[kind]);
      for (const combo of combos.filter((each) => !developLag(each))) {
        mockReceiveAccount.mockResolvedValue(answerOf(combo));
        const shown: [string, string | undefined, string][] = [];
        const listed = listedOf(combo);
        // The cancellation's own page also opened by its id while the chain view does not list it (a typed address), for
        // a payment with a faster version and for a child (a payment never sped up reads as on develop: developLag).
        const spedUp = combo.s !== 'none' || combo.kind === 'child';
        const pages = [
          P,
          ...(listed.includes('S') ? [S] : []),
          ...(listed.includes('X') || (spedUp && combo.x !== 'none') ? [X] : []),
          ...(combo.parent === 'none' ? [] : [PARENT]),
        ];
        for (const page of pages) {
          const view = await renderPage(page);
          shown.push(...shownStates(page));
          view.unmount();
        }
        for (const fault of twoStates(shown)) {
          faults.push(
            `P ${combo.p}, S ${combo.s}, X ${combo.x}, block ${combo.block}, ` +
              `${combo.listed ? 'listed' : 'unlisted'}, parent ${combo.parent}: ${fault}`,
          );
        }
      }
      expect(faults).toEqual([]);
    },
    600_000,
  );
});

describe('the review as a page of its own (glass design)', () => {
  const onBack = jest.fn();
  async function openPage(id = P, name = SPEED_UP): Promise<void> {
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyTxDetail id={id} onBack={onBack} onUnknown={jest.fn()} />
      </GlassDesignContext.Provider>,
    );
    await settle();
    await openReview(name);
  }
  const fold = () => screen.getByRole('button', { name: 'Adjust the fee' });
  const title = () => screen.getByRole('heading', { level: 1 });

  beforeEach(() => onBack.mockReset());

  it('takes the place of the transaction and says what is paid to whom', async () => {
    await openPage();
    expect(title()).toHaveTextContent(SPEED_UP_PAGE_OUTGOING);
    expect(title()).toHaveFocus();
    expect(screen.queryByText('Transaction ID')).not.toBeInTheDocument();
    const sum = screen.getByTestId('passkey-review-sum');
    expect(sum).toHaveTextContent('0.0004 BTC');
    expect(sum).toHaveTextContent((DEST.match(/.{1,4}/g) as string[]).join(' '));
    const review = screen.getByTestId('passkey-speed-up');
    expect(within(review).getByText('previously 2 sat/vB')).toBeInTheDocument();
    expect(within(review).getByText('Stays in your wallet')).toBeInTheDocument();
    expect(within(review).getByText(SPEED_UP_PAGE_BODY)).toBeInTheDocument();
    expect(within(review).queryByText(SPEED_UP_RECIPIENT, { selector: 'dt' })).not.toBeInTheDocument();
    const [confirm, keep] = [SPEED_UP_CONFIRM, SPEED_UP_KEEP].map((name) => screen.getByRole('button', { name }));
    expect(confirm.compareDocumentPosition(keep) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('names a sale and an incoming payment for what they are, and no recipient of either', async () => {
    const sale = { currency: 'EUR', amount: '10.53', payoutAccount: 'CH…2957' };
    mockReceiveAccount.mockResolvedValue(
      account([{ ...outRow(), sale }], [payment({ sale } as Partial<WalletBitcoinOutgoing>)]),
    );
    await openPage();
    expect(title()).toHaveTextContent(SPEED_UP_PAGE_SALE);
    expect(screen.getByTestId('passkey-review-sum')).toHaveTextContent(/^0\.0004 BTC$/);
    cleanup();

    const incoming = {
      txid: PARENT,
      confirmed: false,
      height: null,
      time: null,
      netAmount: 60_000,
      fee: null,
      direction: 'incoming',
      speedUp: { possible: true },
    };
    mockReceiveAccount.mockResolvedValue(account([incoming], []));
    mockPrepareSpeedUp.mockResolvedValueOnce(preparedChild());
    await openPage(PARENT);
    expect(title()).toHaveTextContent(SPEED_UP_PAGE_INCOMING);
    expect(screen.getByTestId('passkey-review-sum')).toHaveTextContent('0.0006 BTC');
    expect(screen.queryByText(SPEED_UP_RECIPIENT)).not.toBeInTheDocument();
  });

  it('has its buttons at the lower edge in the steps of an error, the main one first', async () => {
    mockPrepareSpeedUp.mockRejectedValueOnce(routeRefusal('AccountSyncPending'));
    await openPage();
    const keep = () => screen.getByRole('button', { name: SPEED_UP_KEEP });
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toBeVisible();
    expect(keep().parentElement).toHaveClass('passkey-step-actions');

    mockPrepareSpeedUp.mockResolvedValue(prepared({ rate: 5 }));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    mockSign.mockRejectedValueOnce(submitError('submit-unknown', prepared({ rate: 5 })));
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent(SPEED_UP_MAY_BE_SENT);
    const retry = screen.getByRole('button', { name: SPEED_UP_RETRY });
    expect(retry.parentElement).toHaveClass('passkey-step-actions');
    expect(retry.compareDocumentPosition(keep()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('holds the fold of the fee open until a changed rate is applied', async () => {
    await openPage();
    expect(screen.queryByLabelText('Fee rate (sat/vB)')).not.toBeInTheDocument();
    fireEvent.click(fold());
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '5' } });
    expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeDisabled();
    fireEvent.click(fold());
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toBeVisible();
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared({ rate: 5 }, 'su-2'));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await settle();
    expect(screen.getByRole('button', { name: SPEED_UP_CONFIRM })).toBeEnabled();
  });

  it('shows the value of the fee once with its sign', async () => {
    flags.walletFiatValues = true;
    flags.walletDataCentral = true;
    mockWalletSettings.mockResolvedValue({ currency: 'CHF' });
    mockPrepareSpeedUp.mockResolvedValueOnce(prepared(fiatPair('29.01', '1.02')));
    await openPage();
    expect(screen.getByText('≈ CHF 1.02')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-review-sum')).toHaveTextContent('≈ CHF 29.01');
    expect(document.body).not.toHaveTextContent('≈ ≈');
    expect(document.body).not.toHaveTextContent(PRICES_NOT_CURRENT);
  });

  it('marks the value of the amount and that of the fee while the prices are not current', async () => {
    flags.walletFiatValues = true;
    flags.walletDataCentral = true;
    mockWalletSettings.mockResolvedValue({ currency: 'CHF' });
    mockPrepareSpeedUp.mockResolvedValueOnce(
      prepared({ fiat: { chf: { amount: '29.01', fee: '1.02' }, sourceTime: 't', stale: true } }),
    );
    await openPage();
    const mark = within(screen.getByTestId('passkey-review-sum')).getByTestId('passkey-review-sum-stale');
    expect(mark).toHaveTextContent(PRICES_NOT_CURRENT);
    expect(mark.previousSibling).toHaveTextContent('≈ CHF 29.01');
    expect(screen.getAllByText(PRICES_NOT_CURRENT)).toHaveLength(2);
  });

  it('keeps the payment with Back, and leaves the page with Back while it is sent', async () => {
    await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await settle();
    expect(mockRelease).toHaveBeenCalledWith('su-1');
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.getByText('Transaction ID')).toBeInTheDocument();

    mockPrepareSpeedUp.mockResolvedValue(prepared({}, 'su-2'));
    mockSign.mockReturnValueOnce(new Promise(() => undefined));
    await openReview();
    fireEvent.click(screen.getByRole('button', { name: SPEED_UP_CONFIRM }));
    await settle();
    expect(screen.getByText(SPEED_UP_SENDING)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
