import type { SimulateBankPayment } from '@dfx.swiss/core';
import { Buy, useBuy } from '@dfx.swiss/react';
import { useState } from 'react';
import { isTestNetwork } from '../util/test-network';

// One idempotency key per payment intent: the buy's transaction request, its amount and a nonce
// drawn once per completion screen. A double click or a retry after a timeout on that screen sends
// the same key, so the API books that payment once. A route is reused for every buy of the same
// asset, so a second buy on the route (a new transaction request and a new completion screen)
// gets a new key and is booked as well.
let nonceCount = 0;

export function simulationNonce(): string {
  nonceCount += 1;
  return `${Date.now().toString(36)}${nonceCount.toString(36)}`;
}

export function simulationKey(buy: Pick<Buy, 'id' | 'amount'>, nonce: string): string {
  return `simulate-buy-${buy.id}-${buy.amount}-${nonce}`;
}

type SimulationState = 'idle' | 'busy' | 'done' | 'failed';

function messageOf(error: unknown): string | undefined {
  return error instanceof Error && error.message.trim() !== '' ? error.message : undefined;
}

interface Simulation {
  state: SimulationState;
  error?: string;
  start: () => Promise<void>;
}

/** Runs a simulation once at a time and keeps how it ended. */
export function useSimulation(run: () => Promise<unknown>): Simulation {
  const [state, setState] = useState<SimulationState>('idle');
  const [error, setError] = useState<string>();

  async function start(): Promise<void> {
    setState('busy');
    setError(undefined);
    try {
      await run();
      setState('done');
    } catch (caught) {
      setError(messageOf(caught));
      setState('failed');
    }
  }

  return { state, error, start };
}

/** DEV/STG only: books a simulated bank payment for the pending buy; undefined on every other network. */
export function useSimulatedPayment(buy: Buy): (() => Promise<unknown>) | undefined {
  const { simulatePaymentFor } = useBuy();
  const [nonce] = useState(simulationNonce);
  if (!isTestNetwork()) return undefined;
  const payment: SimulateBankPayment = {
    amount: buy.amount,
    currency: buy.currency.name,
    idempotencyKey: simulationKey(buy, nonce),
  };
  return () => simulatePaymentFor(buy.routeId, payment);
}
