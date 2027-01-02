// The record of the signed payments of a device account (passkey-hardware-kept.ts) in the IndexedDB two tabs of one
// browser share. A tab is a copy of the module with its own queue and its own store of the package; `fake-indexeddb` runs
// the transactions of both as a browser does: one that writes is alone.
import { IDBDatabase, IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { deserialize, serialize } from 'node:v8';
import type * as Kept from '../components/home/wallet/passkey-hardware-kept';
import type { KeptPayment } from '../components/home/wallet/passkey-hardware-kept';

jest.mock('../components/home/wallet/wallet-client', () => {
  const { createDefaultKeyValueStore } = jest.requireActual('@dfx.swiss/wallet');
  const store = createDefaultKeyValueStore();
  return { passwordDeviceStore: () => store };
});

// jsdom has neither.
globalThis.structuredClone ??= (value) => deserialize(serialize(value));
const browser = globalThis as unknown as { indexedDB?: unknown; IDBKeyRange?: unknown };

type Tab = typeof Kept;
function openTab(): Tab {
  let tab!: Tab;
  jest.isolateModules(() => {
    tab = jest.requireActual('../components/home/wallet/passkey-hardware-kept');
  });
  return tab;
}

const X = 'prep-x';
const Y = 'prep-y';
const TXID = 'a'.repeat(64);
const SHOWN = {
  input: { destination: 'bc1qto', amount: '15000', feeRate: 'normal' as const },
  review: { destination: 'bc1qto', amount: 15000, fee: 141, feeRate: 1, change: 1 },
};

// Payments of the account that differ in nothing but their `prepareId`, unless a case names a transaction.
function keep(
  tab: Tab,
  prepareId: string,
  landed: (kept: KeptPayment) => boolean = () => false,
  txid = TXID,
  view = 'view-1',
) {
  return tab.keepPayment('w1', view, ...signedPayment(prepareId, txid), undefined, SHOWN, landed);
}
const hold = (tab: Tab, prepareId: string) =>
  tab.holdPayment('w1', ...signedPayment(prepareId, TXID), undefined, SHOWN);
function signedPayment(prepareId: string, txid: string): [Parameters<Tab['keepPayment']>[2], Kept.SignedTransaction] {
  const prepared = { blockchain: 'Bitcoin', prepare: { prepareId, expiresAt: '2030-01-01', psbt: 'psbt', txid } };
  return [prepared as unknown as Parameters<Tab['keepPayment']>[2], { hex: '00', txid } as Kept.SignedTransaction];
}
const idOf = (kept: KeptPayment) => kept.prepared.prepare.prepareId;
const keptIds = async (tab: Tab) => (await tab.keptPayments('w1')).map(idOf);

describe('the kept payments of an account in two tabs of a browser', () => {
  let first: Tab;
  let second: Tab;

  beforeEach(() => {
    Object.assign(browser, { indexedDB: new IDBFactory(), IDBKeyRange });
    first = openTab();
    second = openTab();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete browser.indexedDB;
    delete browser.IDBKeyRange;
  });

  it('are read as they were written, by either tab', async () => {
    await keep(first, X);
    expect(await second.keptPayments('w1')).toEqual([
      {
        prepared: {
          blockchain: 'Bitcoin',
          prepare: { prepareId: X, expiresAt: '2030-01-01', psbt: 'psbt', txid: TXID },
        },
        signed: { hex: '00', txid: TXID },
        ...SHOWN,
        views: ['view-1'],
      },
    ]);
    expect(await second.keptPayments('w2')).toEqual([]);
  });

  it('take no second one beside one that is not known to be on the network, whoever asks', async () => {
    await keep(first, X);
    await expect(keep(second, Y)).rejects.toMatchObject({ code: 'PaymentUnresolved' });
    expect(await keptIds(first)).toEqual([X]);
    // The network has the first one: both are kept, and the first stays with its own transaction.
    await keep(second, Y, (kept) => idOf(kept) === X, 'b'.repeat(64));
    expect((await first.keptPayments('w1')).map(({ signed }) => signed.txid)).toEqual([TXID, 'b'.repeat(64)]);
    // The same payment submitted again is no second one.
    await keep(first, Y, (kept) => idOf(kept) === X);
    expect(await keptIds(first)).toEqual([X, Y]);
  });

  // Tab A has read X as over and has not written yet. Until then tab B removes X and keeps the next payment Y.
  it('lose no payment to a late removal of another one', async () => {
    await keep(first, X);
    let other: Promise<void> | undefined;
    await first.forgetPayments('w1', (kept) => {
      other ??= second.forgetPayment('w1', X).then(() => keep(second, Y));
      return idOf(kept) === X;
    });
    expect(other).toBeDefined();
    await other;
    expect(await keptIds(first)).toEqual([Y]);
  });

  it('go by their own id: one with the same transaction stays', async () => {
    await keep(first, Y);
    await second.forgetPayment('w1', X);
    expect(await keptIds(first)).toEqual([Y]);
  });

  it('take one of two payments two tabs submit at the same moment', async () => {
    const answers = await Promise.allSettled([keep(first, X), keep(second, Y)]);
    const refused = answers.filter((answer): answer is PromiseRejectedResult => answer.status === 'rejected');
    expect(refused.map(({ reason }) => reason.code)).toEqual(['PaymentUnresolved']);
    expect(await keptIds(second)).toEqual([answers[0].status === 'fulfilled' ? X : Y]);
  });

  const viewsOf = async (tab: Tab) => (await tab.keptPayments('w1')).map(({ views }) => views);

  // The first view is refused, the second one may have sent the payment: in either order the record outlives the refusal.
  it('stay for the view that submits one again when another view was refused', async () => {
    await keep(first, X);
    await second.claimPayment('w1', 'view-2', X);
    expect(await viewsOf(first)).toEqual([['view-1', 'view-2']]);
    expect(await first.leavePayment('w1', 'view-1', X)).toBe('held');
    expect(await viewsOf(second)).toEqual([['view-2']]);
    // It left already; the other one still may have sent it.
    expect(await first.leavePayment('w1', 'view-1', X)).toBe('held');
    expect(await second.leavePayment('w1', 'view-2', X)).toBe('unsent');
    expect(await keptIds(first)).toEqual([]);
    expect(await first.leavePayment('w1', 'view-1', X)).toBe('unknown');
  });

  it('are unsent for a view that never wrote them, and for one that removed them before', async () => {
    expect(await first.leavePayment('w1', 'view-1', X)).toBe('unsent');
    await keep(first, X);
    expect(await first.leavePayment('w1', 'view-1', X)).toBe('unsent');
    expect(await first.leavePayment('w1', 'view-1', X)).toBe('unsent');
  });

  it('are not called unsent by a view whose record another tab removed', async () => {
    await keep(first, X);
    await second.claimPayment('w1', 'view-2', X);
    await second.forgetPayments('w1', () => true);
    expect(await first.leavePayment('w1', 'view-1', X)).toBe('unknown');
  });

  it('are not called unsent, and stay, when the record names no views', async () => {
    await keep(first, X);
    const database = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('dfx-wallet');
      request.onsuccess = () => resolve(request.result as unknown as IDBDatabase);
    });
    await new Promise<void>((resolve) => {
      const transaction = database.transaction('kv', 'readwrite');
      const store = transaction.objectStore('kv');
      const key = ['hardware-kept-payment', 'w1'];
      const request = store.get(key);
      request.onsuccess = () => {
        const [{ views: _views, ...payment }] = request.result as KeptPayment[];
        store.put([payment], key);
      };
      transaction.oncomplete = () => resolve();
    });
    database.close();
    expect(await first.leavePayment('w1', 'view-1', X)).toBe('unknown');
    expect(await keptIds(second)).toEqual([X]);
  });

  it('are put back only for their outcome: they hold the next one off and are submitted no more', async () => {
    await hold(first, X);
    expect(await second.keptPayments('w1')).toMatchObject([{ views: [], outcomeOnly: true, ...SHOWN }]);
    await expect(keep(second, Y)).rejects.toMatchObject({ code: 'PaymentUnresolved' });
    await expect(second.claimPayment('w1', 'view-2', X)).rejects.toMatchObject({ code: 'payment-record-gone' });
    await expect(keep(first, X)).rejects.toMatchObject({ code: 'payment-record-gone' });
    await first.forgetPayment('w1', X);
    expect(await keptIds(second)).toEqual([]);
  });

  it('stay as they are when one that is there is put back', async () => {
    await keep(first, X);
    await hold(second, X);
    const [payment] = await first.keptPayments('w1');
    expect(payment.views).toEqual(['view-1']);
    expect(payment).not.toHaveProperty('outcomeOnly');
  });

  it('are submitted again only while they are there', async () => {
    await keep(first, X);
    expect(await first.leavePayment('w1', 'view-1', X)).toBe('unsent');
    await expect(second.claimPayment('w1', 'view-2', X)).rejects.toMatchObject({ code: 'payment-record-gone' });
    // Neither brings it back beside the next payment, and a refusal of the one that is gone leaves that alone.
    await keep(first, Y);
    await expect(second.claimPayment('w1', 'view-2', X)).rejects.toMatchObject({ code: 'payment-record-gone' });
    expect(await second.leavePayment('w1', 'view-2', X)).toBe('unsent');
    expect(await keptIds(second)).toEqual([Y]);
  });

  it('either stay or are refused when a refusal and a new submit meet', async () => {
    await keep(first, X);
    const [stays, claim] = await Promise.allSettled([
      first.leavePayment('w1', 'view-1', X),
      second.claimPayment('w1', 'view-2', X),
    ]);
    const claimed = claim.status === 'fulfilled';
    expect(stays).toEqual({ status: 'fulfilled', value: claimed ? 'held' : 'unsent' });
    expect(await keptIds(first)).toEqual(claimed ? [X] : []);
  });

  it('name a view once, and keep the other views when one writes the payment again', async () => {
    await keep(first, X);
    await second.claimPayment('w1', 'view-2', X);
    await second.claimPayment('w1', 'view-2', X);
    await keep(first, X);
    expect(await viewsOf(second)).toEqual([['view-2', 'view-1']]);
  });

  it('are over for every view at once when wallet-api never takes them', async () => {
    await keep(first, X);
    await second.claimPayment('w1', 'view-2', X);
    await first.forgetPayment('w1', X);
    expect(await keptIds(second)).toEqual([]);
  });

  it('all go with the account', async () => {
    await keep(first, X);
    await keep(first, Y, () => true);
    await second.forgetPayments('w1');
    expect(await keptIds(first)).toEqual([]);
  });
});

describe('a browser without IndexedDB', () => {
  it('reads no payments and keeps none, so that none is sent', async () => {
    const tab = openTab();
    await expect(tab.keptPayments('w1')).rejects.toMatchObject({ code: 'payment-record-unavailable' });
    await expect(keep(tab, X)).rejects.toMatchObject({ code: 'PaymentNotSubmitted' });
    await expect(tab.keptPayments('w1')).rejects.toMatchObject({ code: 'payment-record-unavailable' });
  });

  it('has nothing to remove with the account', async () => {
    await expect(openTab().forgetPayments('w1')).resolves.toBeUndefined();
  });
});

describe('a change of the record', () => {
  beforeEach(() => void Object.assign(browser, { indexedDB: new IDBFactory(), IDBKeyRange }));
  afterEach(() => {
    jest.restoreAllMocks();
    delete browser.indexedDB;
    delete browser.IDBKeyRange;
  });

  it('reads and writes in one transaction', async () => {
    const tab = openTab();
    // The first use creates the database, in a transaction of its own.
    await tab.keptPayments('w1');
    const transactions = jest.spyOn(IDBDatabase.prototype, 'transaction');
    await keep(tab, X);
    await tab.forgetPayment('w1', X);
    expect(transactions.mock.calls.map(([, mode]) => mode)).toEqual(['readwrite', 'readwrite']);
  });

  it('says that nothing was sent when the device cannot write it, and leaves the record when it cannot remove it', async () => {
    const tab = openTab();
    await keep(tab, X);
    jest.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(() => {
      throw new Error('no space');
    });
    await expect(keep(tab, Y, () => true)).rejects.toMatchObject({ code: 'PaymentNotSubmitted' });
    await expect(tab.claimPayment('w1', 'view-2', X)).rejects.toMatchObject({ code: 'payment-record-unavailable' });
    await tab.forgetPayment('w1', X);
    expect(await tab.leavePayment('w1', 'view-1', X)).toBe('unknown');
    jest.restoreAllMocks();
    expect(await keptIds(tab)).toEqual([X]);
  });

  it('reads no payments until one it has to put back is written', async () => {
    const tab = openTab();
    await keep(tab, X);
    await tab.forgetPayment('w1', X);
    const broken = () =>
      jest.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(() => {
        throw new Error('no space');
      });
    broken();
    await hold(tab, X);
    await expect(tab.keptPayments('w1')).rejects.toThrow('no space');
    jest.restoreAllMocks();
    expect(await keptIds(tab)).toEqual([X]);
    expect(await keptIds(openTab())).toEqual([X]);
    // One that is over by then is not written any more.
    broken();
    await hold(tab, Y);
    await tab.forgetPayment('w1', Y);
    jest.restoreAllMocks();
    expect(await keptIds(tab)).toEqual([X]);
  });

  it('fails as well when the browser opens no database', async () => {
    const tab = openTab();
    browser.indexedDB = {
      open: () => {
        const request = { error: new Error('denied'), onerror: () => undefined };
        setTimeout(() => request.onerror(), 0);
        return request;
      },
    };
    await expect(keep(tab, X)).rejects.toMatchObject({ code: 'PaymentNotSubmitted' });
  });
});
