import { chooseContact, chosenContact, forgetChosenContact } from '../components/home/wallet/passkey-contact-choice';
import { knownWalletCurrency, noteWalletCurrency } from '../components/home/wallet/passkey-price';
import {
  clearDeskSendProgress,
  deskOutcomeBehindSale,
  dropKeptSellPayment,
  dropKeptSwapPayment,
  dropSubmittedPayment,
  getDeskSend,
  keepSellPayment,
  keepSubmittedPayment,
  keepSwapPayment,
  keptSellPayment,
  keptSwapPayment,
  getOpenPasskey,
  installHandbookSessionHook,
  keepReplacedImports,
  noteSwapPaymentSent,
  reserveDeskSend,
  reserveSellPayment,
  sameSession,
  setOpenPasskey,
  settleDeskSend,
  settleSellPayment,
  submittedPayment,
  subscribeDeskSend,
  subscribeOpenPasskey,
  swapPaymentSent,
  updateOpenPasskey,
  wipeImports,
  withDeskRevocation,
  type OpenPasskey,
} from '../components/home/wallet/passkey-session';
import {
  forgetTransactionConfirmationState,
  rememberWalletConfig,
  transactionConfirmationOn,
} from '../components/home/wallet/passkey-transaction-gate';

function settlePendingPayment(): void {
  const pending = getDeskSend();
  if (!pending?.operation) return;
  if (pending.kind === 'desk') settleDeskSend(pending.session, pending.operation, undefined);
  else settleSellPayment(pending.session, pending.operation);
}

const session: OpenPasskey = { token: 'token', credentialId: 'credential', bitcoinNetwork: 'regtest' };

// The state of wallet-api's transactionPasskeyConfirmation the tab keeps per session token
// (passkey-transaction-gate.ts) ends with the session.
describe('the kept state of the passkey confirmation', () => {
  const config = {
    networks: {
      Bitcoin: true,
      BitcoinMutinynet: true,
      BitcoinTestnet4: true,
      BitcoinRegtest: true,
      Spark: true,
      Lightning: true,
      Ethereum: true,
      Waystone: true,
    },
    families: { bitcoin: true, evm: false, spark: false },
    features: { transactionPasskeyConfirmation: true },
  };
  // Whether the state of `token` is still kept: a kept state answers without loading the config.
  async function kept(token: string): Promise<boolean> {
    const load = jest.fn(async () => config as never);
    await transactionConfirmationOn(token, load);
    const wasKept = load.mock.calls.length === 0;
    forgetTransactionConfirmationState(token);
    return wasKept;
  }

  afterEach(() => setOpenPasskey(undefined));

  it('is forgotten when the session ends, and when another session opens', async () => {
    setOpenPasskey(session);
    rememberWalletConfig('token', config as never);
    setOpenPasskey(undefined);
    expect(await kept('token')).toBe(false);

    setOpenPasskey(session);
    rememberWalletConfig('token', config as never);
    setOpenPasskey({ ...session, token: 'next-token' });
    expect(await kept('token')).toBe(false);
  });

  it('stays while the same session changes, and for the session that opens', async () => {
    setOpenPasskey(session);
    rememberWalletConfig('token', config as never);
    updateOpenPasskey(session, { receiveIndex: 3 });
    setOpenPasskey({ ...session, receiveIndex: 4 });
    expect(await kept('token')).toBe(true);

    rememberWalletConfig('next-token', config as never);
    setOpenPasskey({ ...session, token: 'next-token' });
    expect(await kept('next-token')).toBe(true);
  });
});

// The contact chosen for a payment (passkey-contact-choice.ts) ends with the session that chose it.
describe('the contact chosen for a payment', () => {
  const anna = { name: 'Anna', address: 'bc1q' };

  beforeEach(() => {
    setOpenPasskey(session);
    chooseContact('token', anna);
  });
  afterEach(() => {
    setOpenPasskey(undefined);
    forgetChosenContact();
  });

  it('is forgotten when the session ends (sign-out, lock), also for a later session with the same token', () => {
    setOpenPasskey(undefined);
    expect(chosenContact('token')).toBeUndefined();
    setOpenPasskey(session);
    expect(chosenContact('token')).toBeUndefined();
  });

  it('is forgotten when another session opens, and stays while the same session changes', () => {
    updateOpenPasskey(session, { receiveIndex: 3 });
    expect(chosenContact('token')).toBe(anna);
    setOpenPasskey({ ...session, token: 'next-token' });
    expect(chosenContact('token')).toBeUndefined();
  });
});

// So does the display currency known for a session (passkey-price.ts).
it('forgets the known display currency with the session, and keeps it while the same session changes', () => {
  setOpenPasskey(session);
  noteWalletCurrency('token', 'EUR');
  setOpenPasskey({ ...session, receiveIndex: 4 });
  expect(knownWalletCurrency('token')).toBe('EUR');
  setOpenPasskey({ ...session, token: 'next-token' });
  setOpenPasskey(session);
  expect(knownWalletCurrency('token')).toBeUndefined();
  setOpenPasskey(undefined);
});

it('compares sessions by wallet token and credential', () => {
  expect(sameSession({ ...session }, session)).toBe(true);
  expect(sameSession({ ...session, receiveIndex: 4 }, session)).toBe(true);
  expect(sameSession(undefined, session)).toBe(false);
  expect(sameSession({ ...session, token: 'other' }, session)).toBe(false);
  expect(sameSession({ ...session, credentialId: 'other' }, session)).toBe(false);
});

it('compares sessions without a credential id by wallet token alone', () => {
  const withoutId: OpenPasskey = { token: 'token', bitcoinNetwork: 'regtest' };
  expect(sameSession({ ...withoutId }, withoutId)).toBe(true);
  expect(sameSession({ ...withoutId, token: 'other' }, withoutId)).toBe(false);
  expect(sameSession(session, withoutId)).toBe(false);
});

it('keeps a failed sell payment for its own session only, until it is dropped', () => {
  const own: OpenPasskey = { token: 'kept-a', bitcoinNetwork: 'regtest' };
  const other: OpenPasskey = { token: 'kept-b', bitcoinNetwork: 'regtest' };
  const kept = { failure: { code: 'submit-unknown' } };
  expect(keptSellPayment(undefined)).toBeUndefined();
  keepSellPayment(own, kept);
  expect(keptSellPayment({ ...own })).toBe(kept);
  expect(keptSellPayment(other)).toBeUndefined();
  expect(keptSellPayment(undefined)).toBeUndefined();
  // Another session or none drops nothing.
  dropKeptSellPayment(other);
  dropKeptSellPayment(undefined);
  expect(keptSellPayment(own)).toBe(kept);
  dropKeptSellPayment(own);
  expect(keptSellPayment(own)).toBeUndefined();
  dropKeptSellPayment(own);
  expect(keptSellPayment(own)).toBeUndefined();
});

it('keeps a failed swap payment for its own session only, beside a kept sell payment', () => {
  const own: OpenPasskey = { token: 'swap-a', bitcoinNetwork: 'regtest' };
  const other: OpenPasskey = { token: 'swap-b', bitcoinNetwork: 'regtest' };
  const kept = { failure: { code: 'submit-unknown' } };
  const sell = { failure: { code: 'submit-rejected' } };
  setOpenPasskey(own);
  expect(keptSwapPayment(own)).toBeUndefined();
  keepSwapPayment(own, kept);
  keepSellPayment(own, sell);
  expect(keptSwapPayment({ ...own })).toBe(kept);
  expect(keptSellPayment(own)).toBe(sell);
  expect(keptSwapPayment(other)).toBeUndefined();
  expect(keptSwapPayment(undefined)).toBeUndefined();
  // Another session or none drops nothing.
  dropKeptSwapPayment(other);
  dropKeptSwapPayment(undefined);
  expect(keptSwapPayment(own)).toBe(kept);
  dropKeptSwapPayment(own);
  expect(keptSwapPayment(own)).toBeUndefined();
  dropKeptSwapPayment(own);
  expect(keptSellPayment(own)).toBe(sell);
  dropKeptSellPayment(own);
  setOpenPasskey(undefined);
});

// The kept signed payment of a swap is memory of the open session: it holds the session and the signed transaction,
// and a later session must find its payment in wallet-api's list instead of submitting what another one signed.
it('drops the kept swap payment with its session, also for a later session with the same token and passkey', () => {
  const own: OpenPasskey = { token: 'swap-end', credentialId: 'cred', bitcoinNetwork: 'regtest' };
  const other: OpenPasskey = { token: 'swap-next', credentialId: 'cred', bitcoinNetwork: 'regtest' };
  const kept = { failure: { code: 'submit-unknown' } };
  setOpenPasskey(own);
  keepSwapPayment(own, kept);
  // An update of the same session keeps it.
  setOpenPasskey({ ...own, receiveIndex: 1 });
  expect(keptSwapPayment(own)).toBe(kept);

  // The session ends (lock, sign-out) and one with the same token and passkey opens.
  setOpenPasskey(undefined);
  expect(keptSwapPayment(own)).toBeUndefined();
  setOpenPasskey({ ...own });
  expect(keptSwapPayment(own)).toBeUndefined();

  // Another session replaces it without an end between the two.
  keepSwapPayment(own, kept);
  setOpenPasskey(other);
  expect(keptSwapPayment(own)).toBeUndefined();
  setOpenPasskey(own);
  expect(keptSwapPayment(own)).toBeUndefined();
  setOpenPasskey(undefined);
});

it('keeps no swap payment for a session that is not the open one: a late answer leaves nothing behind', () => {
  const own: OpenPasskey = { token: 'swap-late', credentialId: 'cred', bitcoinNetwork: 'regtest' };
  const other: OpenPasskey = { token: 'swap-open', credentialId: 'cred', bitcoinNetwork: 'regtest' };
  const kept = { failure: { code: 'submit-unknown' } };
  setOpenPasskey(undefined);
  keepSwapPayment(own, kept);
  expect(keptSwapPayment(own)).toBeUndefined();

  setOpenPasskey(other);
  keepSwapPayment(own, kept);
  expect(keptSwapPayment(own)).toBeUndefined();
  expect(keptSwapPayment(other)).toBeUndefined();
  // Also not for the session with the same token that opens afterwards.
  setOpenPasskey(undefined);
  setOpenPasskey({ ...own });
  expect(keptSwapPayment(own)).toBeUndefined();
  setOpenPasskey(undefined);
});

// What the tab knows of the payments of swaps is memory of the open session: it ends with it and is stored nowhere.
it('notes the swap payments it saw go out for the open session only', () => {
  const own: OpenPasskey = { token: 'known-a', bitcoinNetwork: 'regtest' };
  const other: OpenPasskey = { token: 'known-b', bitcoinNetwork: 'regtest' };
  setOpenPasskey(undefined);
  // No session is open: nothing is noted.
  noteSwapPaymentSent(own, 'tx-1');
  noteSwapPaymentSent(undefined, 'tx-1');
  expect(swapPaymentSent(own, 'tx-1')).toBe(false);
  expect(swapPaymentSent(undefined, 'tx-1')).toBe(false);

  setOpenPasskey(own);
  // A late answer of another session leaves nothing behind.
  noteSwapPaymentSent(other, 'tx-1');
  expect(swapPaymentSent(other, 'tx-1')).toBe(false);

  noteSwapPaymentSent(own, 'tx-1');
  expect(swapPaymentSent({ ...own }, 'tx-1')).toBe(true);
  expect(swapPaymentSent(own, 'tx-2')).toBe(false);
  noteSwapPaymentSent(own, 'tx-2');
  expect(swapPaymentSent(own, 'tx-1')).toBe(true);
  expect(swapPaymentSent(own, 'tx-2')).toBe(true);
  expect(swapPaymentSent(other, 'tx-1')).toBe(false);

  // An update of the same session keeps it; another session or the end of the session drops it.
  setOpenPasskey({ ...own });
  expect(swapPaymentSent(own, 'tx-1')).toBe(true);
  setOpenPasskey(other);
  expect(swapPaymentSent(own, 'tx-1')).toBe(false);
  setOpenPasskey(own);
  expect(swapPaymentSent(own, 'tx-1')).toBe(false);
  setOpenPasskey(undefined);
});

it('keeps the rows of submitted payments for the open session only, each until it is dropped', () => {
  const own: OpenPasskey = { token: 'rows-a', bitcoinNetwork: 'regtest' };
  const row = (txid: string) => ({ txid, status: 'rejected' }) as never;
  keepSubmittedPayment(undefined, row('a'));
  keepSubmittedPayment(own, row('a'));
  expect(submittedPayment('a')).toBeUndefined();

  setOpenPasskey(own);
  keepSubmittedPayment({ ...own, token: 'rows-b' }, row('a'));
  expect(submittedPayment('a')).toBeUndefined();
  keepSubmittedPayment(own, row('a'));
  keepSubmittedPayment(own, row('b'));
  updateOpenPasskey(own, { receiveIndex: 1 });
  expect(submittedPayment('a')).toEqual(row('a'));
  expect(submittedPayment(undefined)).toBeUndefined();
  dropSubmittedPayment('a');
  expect(submittedPayment('a')).toBeUndefined();
  expect(submittedPayment('b')).toEqual(row('b'));

  setOpenPasskey({ ...own, token: 'rows-b' });
  expect(submittedPayment('b')).toBeUndefined();
  setOpenPasskey(undefined);
});

describe('replaced imported seeds', () => {
  it('wipes replaced imports with the ones that replaced them, or on their release, and only once', () => {
    const first = { wipe: jest.fn() };
    const second = { wipe: jest.fn() };
    const third = { wipe: jest.fn() };
    // A second password change during the same payment: first goes with second, second with third.
    keepReplacedImports(second, first);
    keepReplacedImports(third, second);
    wipeImports(third);
    expect(third.wipe).toHaveBeenCalledTimes(1);
    expect(second.wipe).toHaveBeenCalledTimes(1);
    expect(first.wipe).toHaveBeenCalledTimes(1);
    // Nothing is held any more: a later wipe of the newest set wipes only that one.
    wipeImports(third);
    expect(second.wipe).toHaveBeenCalledTimes(1);

    const next = { wipe: jest.fn() };
    const previous = { wipe: jest.fn() };
    const release = keepReplacedImports(next, previous);
    keepReplacedImports(next, { wipe: jest.fn() });
    release();
    expect(previous.wipe).toHaveBeenCalledTimes(1);
    // Released already: the lock afterwards does not wipe it again; a second release does nothing.
    wipeImports(next);
    release();
    expect(previous.wipe).toHaveBeenCalledTimes(1);
    expect(next.wipe).toHaveBeenCalledTimes(1);

    // A release after the lock wiped everything wipes nothing twice.
    const later = { wipe: jest.fn() };
    const held = { wipe: jest.fn() };
    const releaseHeld = keepReplacedImports(later, held);
    wipeImports(later);
    releaseHeld();
    expect(held.wipe).toHaveBeenCalledTimes(1);
    expect(() => wipeImports(undefined)).not.toThrow();
  });
});

describe('installHandbookSessionHook', () => {
  it('skips production and a missing window', () => {
    const target = {} as Window;
    installHandbookSessionHook(target, 'production');
    expect('__dfxSetOpenPasskey' in target).toBe(false);
    expect('__dfxGetOpenPasskey' in target).toBe(false);
    expect('__dfxReserveDeskSend' in target).toBe(false);
    expect(() => installHandbookSessionHook(undefined, 'test')).not.toThrow();
  });

  it('installs setOpenPasskey, getOpenPasskey and reserveDeskSend when env is test', () => {
    const target = {} as Window;
    installHandbookSessionHook(target, 'test');
    expect(target.__dfxSetOpenPasskey).toBe(setOpenPasskey);
    expect(target.__dfxGetOpenPasskey).toBe(getOpenPasskey);
    expect(target.__dfxReserveDeskSend).toBe(reserveDeskSend);
  });

  it('skips the hook when the bundle is a production build', () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const target = {} as Window;
      installHandbookSessionHook(target, 'test');
      expect('__dfxSetOpenPasskey' in target).toBe(false);
      expect('__dfxReserveDeskSend' in target).toBe(false);
    } finally {
      process.env.NODE_ENV = previous;
    }
  });
});

describe('open passkey store', () => {
  afterEach(() => {
    setOpenPasskey(undefined);
    settlePendingPayment();
  });

  it('notifies subscribers until they unsubscribe', () => {
    const seen: Array<OpenPasskey | undefined> = [];
    const unsubscribe = subscribeOpenPasskey(() => seen.push(getOpenPasskey()));
    setOpenPasskey(session);
    expect(getOpenPasskey()).toBe(session);
    unsubscribe();
    setOpenPasskey(undefined);
    expect(seen).toEqual([session]);
    expect(getOpenPasskey()).toBeUndefined();
  });

  it('updates the receive index only on the same open session and says whether it did', () => {
    expect(updateOpenPasskey(session, { receiveIndex: 1 })).toBe(false);
    expect(getOpenPasskey()).toBeUndefined();

    setOpenPasskey({ ...session, token: 'newer' });
    expect(updateOpenPasskey(session, { receiveIndex: 2 })).toBe(false);
    expect(getOpenPasskey()?.receiveIndex).toBeUndefined();

    setOpenPasskey(session);
    expect(updateOpenPasskey(session, { receiveIndex: 3 })).toBe(true);
    expect(getOpenPasskey()).toEqual({ ...session, receiveIndex: 3 });
  });

  // The wallets sheet and a password change put further wallets with or without the password key into the session.
  it('puts new further wallets and whether they hold the password key into the same open session', () => {
    const wallets = { wallets: true } as unknown as NonNullable<OpenPasskey['wallets']>;
    setOpenPasskey(session);
    expect(updateOpenPasskey(session, { wallets, walletsWithoutKey: true })).toBe(true);
    expect(getOpenPasskey()).toEqual({ ...session, wallets, walletsWithoutKey: true });
    expect(updateOpenPasskey(session, { walletsWithoutKey: false })).toBe(true);
    expect(getOpenPasskey()?.walletsWithoutKey).toBe(false);
  });
});

describe('desk send lock', () => {
  afterEach(() => {
    setOpenPasskey(undefined);
    settlePendingPayment();
  });

  it('does nothing when no send is reserved', () => {
    expect(getDeskSend()).toBeUndefined();
    settleDeskSend(session, Promise.resolve('none'), 'progress');
    clearDeskSendProgress(undefined);
    clearDeskSendProgress(session);
    expect(getDeskSend()).toBeUndefined();
  });

  it('keeps the first reservation and ignores a settle or clear from anyone else', () => {
    const operation = Promise.resolve('one');
    expect(reserveDeskSend(session, operation, 'progress')).toBe(false);

    setOpenPasskey(session);
    expect(reserveDeskSend({ ...session, token: 'other' }, operation, 'progress')).toBe(false);
    expect(getDeskSend()).toBeUndefined();

    expect(reserveDeskSend(session, operation, 'first')).toBe(true);
    expect(reserveDeskSend(session, Promise.resolve('two'), 'second')).toBe(false);
    expect(getDeskSend()?.operation).toBe(operation);
    expect(getDeskSend()?.progress).toBe('first');

    settleDeskSend({ ...session, token: 'other' }, operation, 'nope');
    settleDeskSend(session, Promise.resolve('two'), 'nope');
    clearDeskSendProgress(undefined);
    clearDeskSendProgress(session);
    expect(getDeskSend()?.operation).toBe(operation);
    expect(getDeskSend()?.progress).toBe('first');
  });

  it('stores the outcome for the open session and drops it when that session changes', () => {
    const events: string[] = [];
    const unsubscribe = subscribeDeskSend(() => events.push('desk'));
    try {
      setOpenPasskey(session);
      const operation = Promise.resolve('ok');
      expect(reserveDeskSend(session, operation, 'submitting')).toBe(true);
      updateOpenPasskey(session, { receiveIndex: 4 });
      expect(getOpenPasskey()?.receiveIndex).toBe(4);
      expect(getDeskSend()?.operation).toBe(operation);
      expect(events).toEqual(['desk']);

      settleDeskSend(session, operation, 'done');
      expect(getDeskSend()).toEqual({ kind: 'desk', session, progress: 'done' });
      expect(getDeskSend()?.operation).toBeUndefined();
      settleDeskSend(session, operation, 'later');
      expect(getDeskSend()?.progress).toBe('done');
      expect(events).toEqual(['desk', 'desk']);

      clearDeskSendProgress({ ...session, token: 'other' });
      expect(getDeskSend()?.progress).toBe('done');
      clearDeskSendProgress(session);
      expect(getDeskSend()).toBeUndefined();
      expect(events).toEqual(['desk', 'desk', 'desk']);

      const again = Promise.resolve('again');
      expect(reserveDeskSend(session, again, 'submitting')).toBe(true);
      settleDeskSend(session, again, 'kept');
      const afterSettle = events.length;
      setOpenPasskey({ ...session, receiveIndex: 8 });
      expect(getDeskSend()?.progress).toBe('kept');
      expect(events).toHaveLength(afterSettle);

      setOpenPasskey({ ...session, token: 'other' });
      expect(getDeskSend()).toBeUndefined();
      expect(events).toHaveLength(afterSettle + 1);

      setOpenPasskey(session);
      const credentialed = Promise.resolve('credential');
      expect(reserveDeskSend(session, credentialed, 'progress')).toBe(true);
      settleDeskSend(session, credentialed, 'progress');
      setOpenPasskey({ ...session, credentialId: 'other' });
      expect(getDeskSend()).toBeUndefined();

      setOpenPasskey(session);
      const signedOut = Promise.resolve('signed-out');
      expect(reserveDeskSend(session, signedOut, 'progress')).toBe(true);
      settleDeskSend(session, signedOut, 'progress');
      setOpenPasskey(undefined);
      expect(getDeskSend()).toBeUndefined();
    } finally {
      unsubscribe();
    }
  });

  it('drops a settled send when the session is gone and stops notifying after unsubscribe', () => {
    const events: string[] = [];
    const unsubscribe = subscribeDeskSend(() => events.push('desk'));
    try {
      setOpenPasskey(session);
      const operation = Promise.resolve('flight');
      expect(reserveDeskSend(session, operation, 'submitting')).toBe(true);
      const afterReserve = events.length;
      setOpenPasskey({ ...session, token: 'newer' });
      expect(getDeskSend()?.operation).toBe(operation);
      expect(events).toHaveLength(afterReserve);

      settleDeskSend(session, operation, 'late');
      expect(getDeskSend()).toBeUndefined();
      expect(events).toHaveLength(afterReserve + 1);
    } finally {
      unsubscribe();
    }

    setOpenPasskey(session);
    const operation = Promise.resolve('after');
    expect(reserveDeskSend(session, operation, 'progress')).toBe(true);
    settleDeskSend(session, operation, 'progress');
    expect(events).toHaveLength(2);
    setOpenPasskey(undefined);
    expect(getDeskSend()).toBeUndefined();
    expect(events).toHaveLength(2);
  });

  it('shares one slot between desk and sell payments and ignores stale sell settlements', () => {
    setOpenPasskey(session);
    const deskOperation = Promise.resolve('desk');
    const sellOperation = Promise.resolve('sell');

    expect(reserveDeskSend(session, deskOperation, 'submitting')).toBe(true);
    expect(getDeskSend()).toMatchObject({ kind: 'desk', session, operation: deskOperation });
    expect(reserveSellPayment(session, sellOperation)).toBe(false);
    settleSellPayment(session, deskOperation);
    expect(getDeskSend()?.operation).toBe(deskOperation);

    settleDeskSend(session, deskOperation, 'done');
    expect(reserveSellPayment(session, sellOperation)).toBe(true);
    expect(getDeskSend()).toEqual({ kind: 'sell', session, operation: sellOperation });
    expect(reserveDeskSend(session, Promise.resolve('other'), 'submitting')).toBe(false);
    settleDeskSend(session, sellOperation, 'not-desk-progress');
    clearDeskSendProgress(session);
    expect(getDeskSend()?.operation).toBe(sellOperation);

    settleSellPayment({ ...session, token: 'other' }, sellOperation);
    expect(getDeskSend()?.operation).toBe(sellOperation);
    settleSellPayment(session, Promise.resolve('stale'));
    expect(getDeskSend()?.operation).toBe(sellOperation);
    setOpenPasskey({ ...session, token: 'newer' });
    expect(getDeskSend()?.operation).toBe(sellOperation);
    settleSellPayment(session, sellOperation);
    expect(getDeskSend()).toBeUndefined();

    setOpenPasskey(session);
    const newerDesk = Promise.resolve('newer');
    expect(reserveDeskSend(session, newerDesk, 'submitting')).toBe(true);
    settleSellPayment(session, sellOperation);
    expect(getDeskSend()?.operation).toBe(newerDesk);
  });

  // The outcome of a desk payment, settled, with a sale running in front of it.
  const saleOver = (progress: unknown) => {
    setOpenPasskey(session);
    const deskOperation = Promise.resolve('desk');
    expect(reserveDeskSend(session, deskOperation, 'submitting')).toBe(true);
    settleDeskSend(session, deskOperation, progress);
    const sale = Promise.resolve('sale');
    expect(reserveSellPayment(session, sale)).toBe(true);
    return sale;
  };

  it('gives the outcome a sale found in the slot back once the sale settled', () => {
    const kept = { status: 'failed', failure: { code: 'submit-unknown' } };
    expect(deskOutcomeBehindSale(session)).toBeUndefined();
    const sale = saleOver(kept);
    expect(getDeskSend()?.kind).toBe('sell');
    expect(deskOutcomeBehindSale(session)).toBe(kept);
    expect(deskOutcomeBehindSale({ ...session, token: 'other' })).toBeUndefined();
    expect(deskOutcomeBehindSale(undefined)).toBeUndefined();

    settleSellPayment(session, sale);
    expect(getDeskSend()).toEqual({ kind: 'desk', session, progress: kept });
    expect(deskOutcomeBehindSale(session)).toBeUndefined();

    // A second sale puts it aside again; nothing of it is lost.
    const next = Promise.resolve('next');
    expect(reserveSellPayment(session, next)).toBe(true);
    settleSellPayment(session, next);
    expect(getDeskSend()?.progress).toBe(kept);
  });

  it('drops the outcome behind a sale with its session, and when it is dismissed during the sale', () => {
    const sale = saleOver('kept');
    setOpenPasskey({ ...session, receiveIndex: 5 });
    expect(deskOutcomeBehindSale(session)).toBe('kept');
    setOpenPasskey({ ...session, token: 'newer' });
    setOpenPasskey(session);
    expect(deskOutcomeBehindSale(session)).toBeUndefined();
    settleSellPayment(session, sale);
    expect(getDeskSend()).toBeUndefined();

    const second = saleOver('done');
    clearDeskSendProgress({ ...session, token: 'other' });
    clearDeskSendProgress(undefined);
    expect(deskOutcomeBehindSale(session)).toBe('done');
    clearDeskSendProgress(session);
    expect(deskOutcomeBehindSale(session)).toBeUndefined();
    expect(getDeskSend()?.operation).toBe(second);
    settleSellPayment(session, second);
    expect(getDeskSend()).toBeUndefined();
  });
});

describe('desk revoke lock', () => {
  let releaseRevoke = (): void => undefined;
  let revokeSettled: Promise<unknown> = Promise.resolve();

  afterEach(async () => {
    releaseRevoke();
    releaseRevoke = () => undefined;
    await revokeSettled;
    revokeSettled = Promise.resolve();
    settlePendingPayment();
    setOpenPasskey(undefined);
  });

  it('refuses another revoke and a send while a revoke is running, then releases the lock', async () => {
    setOpenPasskey(session);
    const called = jest.fn();
    revokeSettled = withDeskRevocation(
      () =>
        new Promise<void>((resolve) => {
          releaseRevoke = resolve;
        }),
    );
    const overlap = withDeskRevocation(async () => {
      called();
    });
    await expect(overlap).resolves.toBe(false);
    expect(called).not.toHaveBeenCalled();
    const operation = Promise.resolve('send');
    expect(reserveDeskSend(session, operation, 'progress')).toBe(false);
    expect(getDeskSend()).toBeUndefined();

    releaseRevoke();
    await expect(revokeSettled).resolves.toBe(true);
    expect(reserveDeskSend(session, operation, 'progress')).toBe(true);
    expect(getDeskSend()?.operation).toBe(operation);
    expect(getDeskSend()).toMatchObject({ session, progress: 'progress' });
  });

  it('refuses a revoke while a desk send is in flight and allows one after it settles', async () => {
    setOpenPasskey(session);
    const operation = Promise.resolve('send');
    expect(reserveDeskSend(session, operation, 'submitting')).toBe(true);
    const called = jest.fn();
    await expect(
      withDeskRevocation(async () => {
        called();
      }),
    ).resolves.toBe(false);
    expect(called).not.toHaveBeenCalled();

    settleDeskSend(session, operation, 'done');
    expect(getDeskSend()).toEqual({ kind: 'desk', session, progress: 'done' });
    await expect(
      withDeskRevocation(async () => {
        called();
      }),
    ).resolves.toBe(true);
    expect(called).toHaveBeenCalledTimes(1);
  });

  it('refuses a revoke while a sell payment is in flight', async () => {
    setOpenPasskey(session);
    const operation = Promise.resolve('sell');
    expect(reserveSellPayment(session, operation)).toBe(true);
    const called = jest.fn();

    await expect(
      withDeskRevocation(async () => {
        called();
      }),
    ).resolves.toBe(false);
    expect(called).not.toHaveBeenCalled();

    settleSellPayment(session, operation);
    await expect(
      withDeskRevocation(async () => {
        called();
      }),
    ).resolves.toBe(true);
    expect(called).toHaveBeenCalledTimes(1);
  });

  it('clears the revoke lock when the callback fails', async () => {
    setOpenPasskey(session);
    await expect(
      withDeskRevocation(async () => {
        throw new Error('PasskeyInvalid');
      }),
    ).rejects.toThrow('PasskeyInvalid');
    const operation = Promise.resolve('after');
    expect(reserveDeskSend(session, operation, 'progress')).toBe(true);
    settleDeskSend(session, operation, 'done');
    setOpenPasskey(undefined);
    expect(getDeskSend()).toBeUndefined();
  });
});
