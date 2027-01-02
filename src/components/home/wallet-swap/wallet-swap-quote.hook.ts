import { useEffect, useRef, useState } from 'react';
import useDebounce from '../../../hooks/debounce.hook';
import { noteLiveChange, useLiveVersion } from '../wallet/passkey-live';
import { readUntilAnswered } from '../wallet/passkey-read-again';
import { isOrderExpired, orderExpiresAt } from './wallet-swap-deposit';
import { swapOf } from './wallet-swap-pairs';
import { judgeSwapOrder, swapRequestFailure, type SwapQuoteState } from './wallet-swap-quote';
import { swapAmount } from './wallet-swap-texts';
import type { SwapBalance, SwapClient, SwapOrder, SwapPair, SwapRequest } from './wallet-swap-types';

// How long the typing settles before an order is asked for: every request creates an order at DFX.
export const SWAP_QUOTE_DEBOUNCE_MS = 500;
// How long DFX may take before the page says it could not be reached (as the wallet's sale).
export const SWAP_QUOTE_TIMEOUT_MS = 30_000;

// Whether an order has run out, true from the moment it does.
export function useOrderExpired(order: SwapOrder | undefined): boolean {
  const [checks, setChecks] = useState(0);
  const expired = order !== undefined && isOrderExpired(order, Date.now());
  useEffect(() => {
    if (!order || expired) return;
    const timer = setTimeout(
      () => setChecks((count) => count + 1),
      Math.max(0, (orderExpiresAt(order) as number) - Date.now()),
    );
    return () => clearTimeout(timer);
    // `checks`: a timer that fired a moment early is set again.
  }, [order, expired, checks]);
  return expired;
}

export interface WalletSwapQuote {
  // Undefined while unknown.
  balance?: number;
  balanceLoading: boolean;
  overBalance: boolean;
  state: SwapQuoteState;
  // Asks for a new order for the same amount.
  retry: () => void;
}

// The balance and the order of one pair and amount. A change of either asks anew and drops an answer on its way;
// without a pair, or `paused` (a payment is kept or went through), no order is asked for. Every source is paid from the
// wallet's Bitcoin (swapPairs of passkey-swap.ts): its balance is asked for here, again with every change of the
// wallet's live version.
export function useWalletSwapQuote(
  client: SwapClient,
  pair: SwapPair | undefined,
  amountText: string,
  paused: boolean,
): WalletSwapQuote {
  const [balance, setBalance] = useState<SwapBalance>({ loading: true });
  const [state, setState] = useState<SwapQuoteState>({ kind: 'idle' });
  const [round, setRound] = useState(0);

  const source = pair?.source;
  const paysBitcoin = pair !== undefined;
  // The Bitcoin balance follows the open wallet's live version (passkey-live.ts), like every screen that shows
  // wallet-api data: an event of the account (a receipt, a payment from another device) and every `ready` of the event
  // stream, also after a reconnect, read it again in the background. The balance shown stays until the answer is in.
  // A read wallet-api did not answer says nothing about the balance, and the event that announced the change is not
  // sent again: the read is repeated until it is answered (readUntilAnswered) or the next event takes over, so an old
  // amount never stays until unrelated news arrive.
  const live = useLiveVersion();
  const shownBalance = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!paysBitcoin) return;
    return readUntilAnswered(
      () => client.balance(),
      (value) => {
        if (value !== undefined && shownBalance.current !== undefined && value !== shownBalance.current) {
          noteLiveChange(live, 'the Bitcoin balance of the swap');
        }
        shownBalance.current = value ?? shownBalance.current;
        setBalance((shown) => ({ value: value ?? shown.value, loading: false }));
      },
    );
  }, [client, paysBitcoin, live]);

  const available = balance.value;
  const amount = source && swapAmount(amountText, source.decimals);
  const overBalance = available !== undefined && amount !== undefined && amount > available;

  const asked: SwapRequest | undefined =
    !pair || paused || amount === undefined || overBalance ? undefined : { ...pair, amount };
  // The whole swap names the request (swapOf), not only its two assets: when wallet-api maps an asset to another one
  // of DFX or names another sign-in for the pair, the order shown was made for something else and is asked for anew.
  const request = asked && JSON.stringify([swapOf(asked), asked.amount]);
  const settled = useDebounce(request, SWAP_QUOTE_DEBOUNCE_MS);

  useEffect(() => {
    if (!asked) {
      setState({ kind: 'idle' });
      return;
    }
    setState({ kind: 'loading' });
    if (settled !== request) return;

    // The first of the answer, the refusal and the deadline decides; leaving the page or a new request ends it unread.
    let open = true;
    const decide = (next: SwapQuoteState) => {
      if (!open) return;
      open = false;
      clearTimeout(deadline);
      setState(next);
    };
    const deadline = setTimeout(() => decide({ kind: 'fault', fault: 'unreachable' }), SWAP_QUOTE_TIMEOUT_MS);
    client.order(asked).then(
      (order) => decide(judgeSwapOrder(order, asked, Date.now())),
      (error) => decide(swapRequestFailure(error ?? {})),
    );
    return () => {
      open = false;
      clearTimeout(deadline);
    };
  }, [client, request, settled, round]);

  return {
    balance: available,
    balanceLoading: pair !== undefined && balance.loading,
    overBalance,
    state,
    retry: () => setRound((value) => value + 1),
  };
}
