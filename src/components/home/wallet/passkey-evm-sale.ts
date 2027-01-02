import type { WalletAssetRegistry, WalletEvmNetworkId, WalletEvmPayment as EvmPaid } from '@dfx.swiss/core';
import type { EvmPaymentReview, EvmSendParams, KeyRing } from '@dfx.swiss/wallet';
import BigNumber from 'bignumber.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { WalletEvmAsset, WalletEvmPayment, WalletEvmPayments } from './passkey-desk';
import { PASSKEY_ERROR_NOT_SENT, passkeyErrorCode } from './passkey-error-text';
import { evmAssetOf, evmAssets, parseAssetAmount, type EvmAsset } from './passkey-evm-assets';
import { EVM_ERROR_FALLBACK, evmErrorText } from './passkey-evm-error-text';
import {
  clearEvmProgress,
  evmAccount,
  evmPaymentOpen,
  evmTxId,
  getEvmProgress,
  payEvm,
  readEvmRecordOutcome,
  readEvmSent,
  restoreEvmPayments,
  retryEvmPayment,
  type EvmEnded,
} from './passkey-evm-payment';
import type { EvmPaymentRecord } from './passkey-evm-records';
import { PASSKEY_LOCKED } from './passkey-payment';
import { EvmSaleFailure, type EvmSaleCheck, type EvmSaleStatus } from './passkey-sale';
import { getOpenPasskey, sameSession, type OpenPasskey } from './passkey-session';
import { createWalletClient } from './wallet-client';

// The payments of a sale of an EVM asset (WalletEvmPayments of passkey-desk.tsx), made of the wallet's own EVM payments
// (passkey-evm-payment.ts): this module prepares, signs and keeps nothing itself. A sale's payment is one like any other
// there, with the same record on the device and the same rule that no new one starts while its outcome is unknown. The
// page of a payment without an outcome is Send on Ethereum & EVM, and the sale shows the same payment while it is open;
// whichever asks first settles it for both.
//
// wallet-api's prepare takes no `sale` for an EVM payment yet, so `sale` of the payment goes nowhere.

/** The registry's assets on `networks`, for a sale. `load` reads the registry where the desk has none of its own. */
export function useEvmSaleAssets(
  known: WalletAssetRegistry | undefined,
  networks: readonly WalletEvmNetworkId[],
  load: (() => Promise<WalletAssetRegistry>) | undefined,
): EvmAsset[] | undefined {
  const [loaded, setLoaded] = useState<WalletAssetRegistry>();
  const loads = load !== undefined;
  useEffect(() => {
    if (!load) return undefined;
    let current = true;
    // Without the registry the sale offers no EVM asset; the next visit of the page reads it again.
    load().then(
      (answer) => current && setLoaded(answer),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [loads]);
  // A reload of the desk drops its registry for a moment; a sale that is open keeps what it offered.
  const last = useRef<WalletAssetRegistry | undefined>(undefined);
  last.current = known ?? loaded ?? last.current;
  const registry = last.current;
  const offered = networks.join(',');
  return useMemo(() => registry && evmAssets(registry, networks), [registry, offered]);
}

type Params = EvmSendParams & { amount: string };

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

// Whether the transaction the device would sign pays exactly the sale: what the package checked of it (`summary`, read
// from the transaction itself) and what it says the payment does.
function paysExactly({ kind, network, payment, summary }: Readonly<EvmPaymentReview>, params: Params): boolean {
  const { asset, recipient, amount } = params;
  const moves =
    asset === 'native'
      ? payment.asset === 'native' && summary.token === undefined
      : payment.asset !== 'native' &&
        same(payment.asset.token, asset.token) &&
        summary.token !== undefined &&
        same(summary.token.address, asset.token);
  return (
    kind === 'payment' &&
    network === params.network &&
    moves &&
    same(payment.recipient, recipient) &&
    same(summary.recipient, recipient) &&
    payment.amount === amount &&
    summary.amount.toString() === amount
  );
}

function mismatch(): Error {
  return Object.assign(new Error('The prepared payment is not the one of this sale'), { code: 'prepare-mismatch' });
}

// A sale's check and its payment prepare one after the other: on wallet-api a new prepare of the account ends the one
// before it. A check that waits starts only while no newer check or payment was asked for.
let turn: Promise<unknown> = Promise.resolve();
let newest = 0;

function inTurn<T>(run: (latest: () => boolean) => Promise<T>): Promise<T> {
  const own = ++newest;
  const result = turn.then(() => run(() => own === newest));
  turn = result.catch(() => undefined);
  return result;
}

// The states of a payment wallet-api took, as the sale shows them; a `replaced` one is decided by its other version.
const SALE_STATUS: Partial<Record<EvmPaid['state'], EvmSaleStatus>> = {
  queued: 'queued',
  broadcast: 'broadcast',
  confirmed: 'confirmed',
  rejected: 'rejected',
  reverted: 'reverted',
  expired: 'failed',
  refused: 'failed',
};

// The record a kept sale carries in its failure (finish below).
function recordOf(failure: unknown): EvmPaymentRecord | undefined {
  return (failure as { record?: EvmPaymentRecord } | null | undefined)?.record;
}

/**
 * The EVM payments of the sale for the open wallet `session`. `assets`: what its registry lists on the offered networks;
 * the sale offers those the wallet may send.
 */
export function evmSalePayments(
  session: OpenPasskey & { keys: KeyRing },
  assets: readonly EvmAsset[],
): WalletEvmPayments {
  const sellable = assets.filter((item) => item.send);

  function sessionOpen(): boolean {
    return sameSession(getOpenPasskey(), session);
  }

  function assetOf({ network, contract }: WalletEvmAsset): EvmAsset {
    const asset = evmAssetOf(
      sellable,
      network as WalletEvmNetworkId,
      contract === null ? 'native' : { token: contract },
    );
    if (!asset) throw new Error('wallet-api does not list this asset for a payment');
    return asset;
  }

  function paramsOf(payment: WalletEvmPayment): Params {
    if (!sessionOpen()) throw new Error(PASSKEY_LOCKED);
    const { network, asset, decimals } = assetOf(payment);
    const amount = parseAssetAmount(payment.amount, decimals);
    if (amount === undefined) throw new Error('The amount of this sale has more decimals than its asset');
    return { network, asset, recipient: payment.to, amount, fee: 'normal' };
  }

  // What a payment that was submitted means for the sale. The sale shows its end itself, so the progress goes with it; one
  // without an outcome stays there and on the device.
  function finish(ended: EvmEnded): string {
    if (ended.status === 'done') {
      clearEvmProgress();
      return evmTxId(ended.payment);
    }
    if (ended.status === 'refused') {
      clearEvmProgress();
      throw refused(ended.error);
    }
    const { review, cancels, signed, error } = ended;
    throw Object.assign(new Error('The payment of this sale may have been sent'), {
      code: 'submit-unknown',
      record: { review, cancels, signed },
      cause: error,
    });
  }

  // wallet-api's final refusal of the payment: never submitted again. Its text is the one Send shows for it.
  function refused(error: unknown): Error {
    const { text, values } = evmErrorText(error, assets);
    const userMessage = text === EVM_ERROR_FALLBACK || values ? PASSKEY_ERROR_NOT_SENT : text;
    return Object.assign(new Error(userMessage), {
      code: 'submit-refused',
      refusal: { code: passkeyErrorCode(error), userMessage, retryable: false },
      cause: error,
    });
  }

  function notSigned(error: unknown): EvmSaleFailure {
    const shown = evmErrorText(error, assets);
    return new EvmSaleFailure(error, passkeyErrorCode(error), shown.text === EVM_ERROR_FALLBACK ? undefined : shown);
  }

  async function check(payment: WalletEvmPayment): Promise<EvmSaleCheck> {
    const params = paramsOf(payment);
    await restoreEvmPayments();
    if (evmPaymentOpen()) return 'open';
    let payable = false;
    try {
      // Declined as soon as the device checked it: nothing is signed, and the package releases it again.
      await createWalletClient()
        .evmSend(session, session.keys)
        .send(params, (review) => {
          payable = paysExactly(review, params);
          return false;
        });
    } catch (error) {
      if (payable) return 'payable';
      const code = passkeyErrorCode(error);
      if (code === 'PaymentUnresolved') return 'open';
      // The refusal of a coin's own payment counts its amount and the fee together.
      if (code === 'InsufficientFundsForFee' || (code === 'InsufficientFunds' && params.asset === 'native')) {
        return 'feeCoinMissing';
      }
      throw error;
    }
    throw mismatch();
  }

  async function send(payment: WalletEvmPayment): Promise<string> {
    let ended: EvmEnded;
    try {
      const params = paramsOf(payment);
      let differs = false;
      ended = await payEvm(
        (sender, confirm) => sender.send(params, confirm),
        async (review) => {
          differs = !sessionOpen() || !paysExactly(review, params);
          return !differs;
        },
      ).catch((error: unknown) => {
        throw differs ? mismatch() : error;
      });
    } catch (error) {
      throw notSigned(error);
    }
    return finish(ended);
  }

  return {
    assets: sellable.map(({ network, asset }) => ({ network, contract: asset === 'native' ? null : asset.token })),

    spendable: async (asset) => {
      const { id, decimals, network } = assetOf(asset);
      const coin = evmAssetOf(assets, network, 'native') as EvmAsset;
      const { balances } = await evmAccount(network);
      const held = (assetId: string) => balances.find((item) => item.assetId === assetId)?.amount ?? '0';
      return {
        amount: new BigNumber(held(id)).shiftedBy(-decimals).toFixed(),
        feeCoinMissing: !new BigNumber(held(coin.id)).gt(0),
      };
    },

    check: (payment) => inTurn(async (latest) => (latest() ? check(payment) : undefined)),

    send: (payment) => inTurn(() => send(payment)),

    resubmit: async (failure) => {
      const record = recordOf(failure);
      if (!record) throw failure;
      await restoreEvmPayments();
      const progress = getEvmProgress();
      const open = progress?.status === 'unknown' && progress.review.prepareId === record.review.prepareId;
      // Settled on another page or in another tab: its outcome is asked for, and nothing is submitted again.
      const ended = open ? await retryEvmPayment() : await readEvmRecordOutcome(record);
      if (!ended) throw failure;
      return finish(ended);
    },

    outcome: async (failure) => {
      const record = recordOf(failure);
      const ended = record && (await readEvmRecordOutcome(record));
      if (!ended) return undefined;
      try {
        return { txId: finish(ended) };
      } catch (error) {
        return { failure: error };
      }
    },

    status: async (txId) => {
      const paid = await readEvmSent(txId);
      if (paid?.state !== 'replaced') return paid && SALE_STATUS[paid.state];
      // wallet-api lists every version of a payment of the last days. The one in a block says what became of the sale.
      const { outgoing } = await evmAccount(paid.network);
      const version = outgoing.find(
        (item) => item.replaces === (paid.replaces ?? paid.prepareId) && ['confirmed', 'reverted'].includes(item.state),
      );
      return version && (version.kind === 'cancel' ? 'replaced' : SALE_STATUS[version.state]);
    },
  };
}
