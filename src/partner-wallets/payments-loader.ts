import type { ClientPayment } from '@dfx.swiss/react';
import { isSafeFiatSum } from './aggregate';

const PAGE_SIZE = 1000;
const MAX_PAGES = 30;

export class PaymentsPaginationError extends Error {
  constructor() {
    super('Payment pagination did not advance');
    this.name = 'PaymentsPaginationError';
  }
}

export class TooManyPaymentsError extends Error {
  constructor() {
    super('Too many payments to load');
    this.name = 'TooManyPaymentsError';
  }
}

export class InvalidPaymentIdError extends Error {
  constructor() {
    super('Payment is missing a numeric id');
    this.name = 'InvalidPaymentIdError';
  }
}

export class InvalidPaymentAmountError extends Error {
  constructor() {
    super('Completed payment has an invalid fiat amount');
    this.name = 'InvalidPaymentAmountError';
  }
}

export class PaymentAmountLimitError extends Error {
  constructor() {
    super('Completed payment fiat total exceeds the safe display range');
    this.name = 'PaymentAmountLimitError';
  }
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
}

export async function loadPayments(
  getPage: (query: { from: Date; to: Date; limit: number }) => Promise<ClientPayment[]>,
  from: Date,
  to: Date,
  signal: AbortSignal,
): Promise<ClientPayment[]> {
  const payments: ClientPayment[] = [];
  const fiatAmountsByCurrency = new Map<string | undefined, number[]>();
  const seen = new Set<number>();
  let pageTo = to;
  let pageNumber = 0;

  while (true) {
    if (pageNumber === MAX_PAGES) throw new TooManyPaymentsError();
    pageNumber += 1;
    throwIfAborted(signal);
    const page = await getPage({ from, to: pageTo, limit: PAGE_SIZE });
    let added = 0;

    for (const payment of page) {
      const id = payment.id;
      if (typeof id !== 'number' || !Number.isFinite(id)) throw new InvalidPaymentIdError();
      if (seen.has(id)) continue;
      seen.add(id);

      if (payment.state === 'Completed' && (payment.type === 'Buy' || payment.type === 'Sell')) {
        const amount = payment.type === 'Buy' ? payment.inputAmount : payment.outputAmount;
        const currency = payment.type === 'Buy' ? payment.inputAsset : payment.outputAsset;
        if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) {
          throw new InvalidPaymentAmountError();
        }
        const amounts = fiatAmountsByCurrency.get(currency) ?? [];
        amounts.push(amount);
        fiatAmountsByCurrency.set(currency, amounts);
      }

      payments.push(payment);
      added += 1;
    }

    if (page.length !== PAGE_SIZE) {
      if ([...fiatAmountsByCurrency.values()].some((amounts) => !isSafeFiatSum(amounts))) {
        throw new PaymentAmountLimitError();
      }
      return payments;
    }
    if (added === 0) throw new PaymentsPaginationError();
    // The API returns dates truncated to milliseconds but stores and filters timestamps in microseconds.
    pageTo = new Date(Math.min(to.getTime(), new Date(page[page.length - 1].date).getTime() + 1));
  }
}
