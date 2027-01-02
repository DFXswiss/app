import type { WalletEvmPayment } from '@dfx.swiss/core';
import {
  evmPaymentNews,
  getLiveVersion,
  liveReadRefused,
  liveRetryDelay,
  liveVersionPolled,
  noteNews,
  subscribeLiveVersion,
} from './passkey-live';
import { isOnline } from './passkey-offline';

// wallet-api answers the prepare of an EVM payment at once, as `estimating`, and announces the end of the estimate with
// its live event `chain` (docs/evm-foundation.md of DFXswiss/wallet-api, sections 9 and 12). EvmSend of
// @dfx.swiss/wallet asks for such a payment again every second. So the wallet client hands it prepares that answer only
// once the estimate has ended (wallet-client.ts), and waits for that end here: each live update reads the payment once
// (CONTRIBUTING.md, "Hard rule: every event reaches the user in under one second"). The live updates run with the open
// wallet (passkey-live.ts), and their load every 60 s while the stream is down reads the payment as well.

/**
 * How long an estimate may take. wallet-api gives one up after 30 s and then answers a read with 503 `ChainSyncStale`:
 * time alone ends it there, so no event says so, and the payment is compared with wallet-api once more at this limit. An
 * estimate that this read finds done was announced by no event that arrived: it is logged as a lost one (noteNews).
 */
export const EVM_ESTIMATE_LIMIT_MS = 35_000;

interface EstimateCalls {
  prepare: () => Promise<WalletEvmPayment>;
  read: (prepareId: string) => Promise<WalletEvmPayment>;
  release: (prepareId: string) => Promise<unknown>;
}

const failure = (code: string, message: string): Error => Object.assign(new Error(message), { code });

// An answer of wallet-api that stands, as EvmSend takes it: a refusal for good, and every one with wallet-api's own
// sentence (`retryable` comes with it), such as `ChainSyncStale`. Any other failed read is repeated.
function refused(error: unknown): boolean {
  return liveReadRefused(error) || typeof (error as { retryable?: unknown } | undefined)?.retryable === 'boolean';
}

/**
 * Prepares a payment and answers it once wallet-api has ended its estimate, whatever the end is: EvmSend checks it. When
 * `ended` aborts (the lock, the sign-out), the payment is answered as it is, and EvmSend, which has ended by then,
 * releases it. A payment whose estimate fails here is released here, because EvmSend never learns of it.
 */
export async function estimatedEvmPayment(calls: EstimateCalls, ended: AbortSignal): Promise<WalletEvmPayment> {
  const version = getLiveVersion();
  const payment = await calls.prepare();
  if (payment.state !== 'estimating' || ended.aborted) return payment;
  try {
    // The event can arrive before the answer of the prepare.
    return await estimateEnd(payment, calls.read, ended, getLiveVersion() !== version);
  } catch (error) {
    await calls.release(payment.prepareId).catch(() => undefined);
    throw error;
  }
}

function estimateEnd(
  estimating: WalletEvmPayment,
  read: EstimateCalls['read'],
  ended: AbortSignal,
  announced: boolean,
): Promise<WalletEvmPayment> {
  const { prepareId, network } = estimating;
  return new Promise((resolve, reject) => {
    const news = { current: evmPaymentNews(estimating) };
    let over = false;
    let overdue = false;
    // A read an event asked for has not succeeded yet: the next one delivers what that event announced.
    let undelivered = false;
    let started = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const close = (): void => {
      over = true;
      clearTimeout(limit);
      clearTimeout(retry);
      unsubscribe();
      ended.removeEventListener('abort', onEnded);
    };
    const done = (payment: WalletEvmPayment): void => {
      close();
      resolve(payment);
    };
    const fail = (error: unknown): void => {
      close();
      reject(error);
    };
    const onEnded = (): void => done(estimating);
    const tooLong = (): void => fail(failure('evm-estimate-timeout', 'The fee estimate took too long'));

    const look = (byPoll: boolean, failures = 0): void => {
      clearTimeout(retry);
      const polled = byPoll && !undelivered;
      if (!polled) undelivered = true;
      started += 1;
      const own = started;
      // An offline browser sends nothing; the live updates read again when it is back.
      const answer = isOnline() ? read(prepareId) : Promise.reject(new Error('The browser is offline'));
      answer.then(
        (payment) => {
          if (over) return;
          if (payment.prepareId !== prepareId || payment.network !== network) {
            fail(failure('prepare-mismatch', 'The answer is about another payment'));
            return;
          }
          noteNews(news, evmPaymentNews(payment), polled);
          if (payment.state !== 'estimating') {
            done(payment);
            return;
          }
          // The newest read alone says that nothing is owed: an older answer may be from before the last event.
          if (own !== started) return;
          undelivered = false;
          if (overdue) tooLong();
        },
        (error: unknown) => {
          if (over) return;
          if (refused(error)) {
            fail(error);
            return;
          }
          if (own !== started) return;
          if (overdue) tooLong();
          // The safety poll announced nothing: its next load or an event reads again.
          else if (!polled) retry = setTimeout(() => look(false, failures + 1), liveRetryDelay(failures));
        },
      );
    };

    const unsubscribe = subscribeLiveVersion(() => look(liveVersionPolled()));
    const limit = setTimeout(() => {
      overdue = true;
      // A hidden tab has closed its stream itself: what happened meanwhile is no lost event.
      look(document.visibilityState !== 'hidden');
    }, EVM_ESTIMATE_LIMIT_MS);
    ended.addEventListener('abort', onEnded);
    if (announced) look(liveVersionPolled());
  });
}
