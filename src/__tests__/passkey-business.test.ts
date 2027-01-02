import {
  assetSymbol,
  businessExplorerTxUrl,
  businessHistoryClient,
  businessRefusal,
  businessRow,
  entryLegs,
  fiatLegsText,
  fiatMovementText,
  fileName,
  formatTime,
  legsText,
  receiptLanguage,
  returnedText,
  saveFile,
  signedAmount,
  type BusinessEntry,
} from '../components/home/wallet/passkey-business';

const t = (key: string) => `t:${key}`;
const TIME = '2026-12-01T10:30:00.000Z';
const shown = (iso: string) => new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

function entry(patch: Partial<BusinessEntry> = {}): BusinessEntry {
  return {
    id: 'h1',
    kind: 'swap',
    state: 'completed',
    time: TIME,
    legs: [
      { assetId: 'bitcoin:BTC', amount: '1', direction: 'out' },
      { assetId: 'ethereum:ETH', amount: '22', direction: 'in' },
    ],
    fiatLegs: [],
    chainTxIds: [],
    dfxReference: null,
    ...patch,
  };
}

describe('businessExplorerTxUrl', () => {
  it('links a transaction of Bitcoin and Bitcoin Testnet4 on mempool.space', () => {
    expect(businessExplorerTxUrl('Bitcoin', 'a'.repeat(64))).toBe(`https://mempool.space/tx/${'a'.repeat(64)}`);
    expect(businessExplorerTxUrl('BitcoinTestnet4', 'b'.repeat(64))).toBe(
      `https://mempool.space/testnet4/tx/${'b'.repeat(64)}`,
    );
  });

  it('links a transaction of Bitcoin Testnet (Mutinynet) on its own explorer', () => {
    expect(businessExplorerTxUrl('BitcoinMutinynet', 'a'.repeat(64))).toBe(
      `https://mutinynet.com/tx/${'a'.repeat(64)}`,
    );
  });

  it('gives no link on a regtest chain, another chain or a name the map does not list itself', () => {
    expect(businessExplorerTxUrl('BitcoinRegtest', 'c'.repeat(64))).toBeUndefined();
    expect(businessExplorerTxUrl('Ethereum', `0x${'d'.repeat(64)}`)).toBeUndefined();
    expect(businessExplorerTxUrl('bitcoin', 'e'.repeat(64))).toBeUndefined();
    expect(businessExplorerTxUrl('constructor', 'f'.repeat(64))).toBeUndefined();
  });
});

describe('businessHistoryClient', () => {
  const calls = {
    getHistory: jest.fn(),
    getHistoryEntry: jest.fn(),
    getHistoryReceipt: jest.fn(),
    getCoinTrackingExport: jest.fn(),
  };

  it('takes a client that offers every call', () => {
    expect(businessHistoryClient(calls)).toBe(calls);
  });

  it('refuses a client that lacks a call, and no client', () => {
    expect(businessHistoryClient({ ...calls, getCoinTrackingExport: undefined })).toBeUndefined();
    expect(businessHistoryClient({ getConfig: jest.fn() })).toBeUndefined();
    expect(businessHistoryClient(undefined)).toBeUndefined();
  });
});

describe('businessRefusal', () => {
  it.each([
    [403, 'WalletFeatureDisabled'],
    [404, 'HistoryEntryNotFound'],
    [409, 'TransactionDropped'],
    [503, 'PricesNotSynced'],
    [429, 'ReceiptRateLimited'],
  ])('reads the code of a %s %s', (statusCode, code) => {
    expect(businessRefusal({ statusCode, code, message: code })).toBe(code);
  });

  it('reads nothing else', () => {
    expect(businessRefusal({ statusCode: 429, code: 'DfxHistoryRateLimited' })).toBeUndefined();
    expect(businessRefusal({ code: 'feature_disabled' })).toBeUndefined();
    expect(businessRefusal(new Error('x'))).toBeUndefined();
    expect(businessRefusal('HistoryEntryNotFound')).toBeUndefined();
    expect(businessRefusal(null)).toBeUndefined();
  });
});

describe('amount texts', () => {
  it('names the asset by its symbol', () => {
    expect(assetSymbol('bitcoin:BTC')).toBe('BTC');
    expect(assetSymbol('BTC')).toBe('BTC');
  });

  it('signs an amount by its direction', () => {
    expect(signedAmount('1', 'in', 'BTC')).toBe('+1 BTC');
    expect(signedAmount('1', 'out', 'CHF')).toBe('−1 CHF');
    expect(signedAmount('1', 'self', 'BTC')).toBe('1 BTC');
  });

  it('joins the legs in the order wallet-api gave them', () => {
    expect(legsText(entry().legs)).toBe('−1 BTC / +22 ETH');
    expect(legsText(undefined)).toBe('');
    expect(fiatLegsText([{ currency: 'CHF', amount: '100', direction: 'out' }])).toBe('−100 CHF');
    expect(fiatLegsText(undefined)).toBe('');
  });

  it('formats a time and leaves out a missing or broken one', () => {
    expect(formatTime(TIME, 'en-US')).toBe(shown(TIME));
    expect(formatTime(undefined, 'en-US')).toBeUndefined();
    expect(formatTime(null, 'en-US')).toBeUndefined();
    expect(formatTime('not a time', 'en-US')).toBeUndefined();
  });
});

describe('businessRow', () => {
  it('shows a swap as one completed row with both legs', () => {
    expect(businessRow(entry(), t, 'en-US')).toEqual({
      txid: 'h1',
      type: 'swap',
      title: 't:Swapped',
      date: shown(TIME),
      amount: '−1 BTC / +22 ETH',
      direction: 'out',
      fiatValue: '',
      pending: false,
      pendingLabel: 'Completed',
    });
  });

  it('shows a pending buy with its fiat leg under the crypto leg', () => {
    const row = businessRow(
      entry({
        kind: 'buy',
        state: 'pending',
        legs: [{ assetId: 'bitcoin:BTC', amount: '0.01', direction: 'in' }],
        fiatLegs: [{ currency: 'CHF', amount: '1000', direction: 'out' }],
      }),
      t,
      'en-US',
    );
    expect(row).toMatchObject({
      type: 'buy',
      title: 't:Bought',
      amount: '+0.01 BTC',
      direction: 'in',
      fiatValue: '−1000 CHF',
      pending: true,
      pendingLabel: 'Pending',
    });
  });

  it('shows an unassigned bank deposit by its fiat amount, and an entry without lists', () => {
    const deposit = businessRow(
      entry({
        kind: 'deposit',
        state: 'unassigned',
        legs: [],
        fiatLegs: [{ currency: 'EUR', amount: '50', direction: 'in' }],
      }),
      t,
      'en-US',
    );
    expect(deposit).toMatchObject({
      type: 'receive',
      title: 't:Unassigned bank deposit',
      ownTitle: true,
      amount: '+50 EUR',
      direction: 'in',
      fiatValue: '',
      pendingLabel: 'Not yet assigned',
    });
    const bare = businessRow({ id: 'h2', kind: 'referral', state: 'failed', time: 'broken' }, t, 'en-US');
    expect(bare).toMatchObject({ type: 'receive', title: 't:Referral reward', date: '', amount: '', fiatValue: '' });
  });

  it.each([
    ['pending', true, undefined],
    ['processing', true, undefined],
    ['unassigned', true, undefined],
    ['completed', false, undefined],
    ['failed', false, 'Failed'],
    ['returned', false, 'Returned'],
  ] as const)('marks a %s entry as pending: %s, and names an ended failure (%s)', (state, pending, statusLabel) => {
    const row = businessRow(entry({ state }), t, 'en-US');
    expect(row.pending).toBe(pending);
    expect(row.statusLabel).toBe(statusLabel);
  });

  it.each([
    ['deposit', 'receive', 't:Bank deposit', true],
    ['referral', 'receive', 't:Referral reward', true],
    ['buy', 'buy', 't:Bought', undefined],
    ['sell', 'sell', 't:Sold', undefined],
    ['swap', 'swap', 't:Swapped', undefined],
    ['send', 'send', 't:Sent', undefined],
    ['receive', 'receive', 't:Received', undefined],
    ['self', 'send', 't:Sent to yourself', true],
    ['payout', 'send', 't:Bank payout', true],
  ] as const)('maps the icon, title and glass label for %s', (kind, type, title, ownTitle) => {
    const row = businessRow(entry({ kind }), t, 'en-US');
    expect(row).toMatchObject({ type, title });
    expect(row.ownTitle).toBe(ownTitle);
  });

  it.each([
    ['in', 'receive', '+1.5 USDC'],
    ['out', 'send', '−1.5 USDC'],
  ] as const)('shows a balance adjustment (%s) with the icon of its direction', (direction, type, amount) => {
    const row = businessRow(
      entry({ kind: 'adjustment', legs: [{ assetId: 'Ethereum:USDC', amount: '1.5', direction }] }),
      t,
      'en-US',
    );
    expect(row).toMatchObject({ type, title: 't:Balance adjustment', ownTitle: true, amount, direction });
    expect(row).not.toHaveProperty('onchain');
  });

  it.each([
    ['send', true],
    ['receive', true],
    ['self', true],
    ['buy', false],
    ['sell', false],
    ['swap', false],
    ['deposit', false],
    ['payout', false],
    ['referral', false],
    ['adjustment', false],
  ] as const)('marks a %s as a transaction on the blockchain: %s', (kind, onchain) => {
    const row = businessRow(entry({ kind }), t, 'en-US');
    expect(row.onchain === true).toBe(onchain);
    if (!onchain) expect(row).not.toHaveProperty('onchain');
  });

  it.each([
    ['in', 'receive', '+5 USDT'],
    ['out', 'send', '−5 USDT'],
  ] as const)(
    'shows a balance adjustment %s with its own title and the icon of its direction',
    (direction, type, amount) => {
      const legs = [{ assetId: 'Ethereum:USDT', amount: '5', direction }];
      expect(businessRow(entry({ kind: 'adjustment', legs, fiatLegs: [] }), t, 'en-US')).toMatchObject({
        type,
        title: 't:Balance adjustment',
        ownTitle: true,
        direction,
        amount,
      });
    },
  );

  it('shows a bank payout of the fiat balance by its fiat leg', () => {
    const row = businessRow(
      entry({
        id: 'f-Zm9vYmFy',
        kind: 'payout',
        state: 'completed',
        legs: [],
        fiatLegs: [{ currency: 'EUR', amount: '50.00', direction: 'out' }],
        dfxReference: '4711',
      }),
      t,
      'en-US',
    );
    expect(row).toMatchObject({
      txid: 'f-Zm9vYmFy',
      type: 'send',
      title: 't:Bank payout',
      amount: '−50.00 EUR',
      direction: 'out',
      fiatValue: '',
      statusLabel: undefined,
    });
  });

  it('shows what a returned payout paid, not what came back', () => {
    const row = businessRow(
      entry({
        kind: 'payout',
        state: 'returned',
        legs: [],
        fiatLegs: [
          { currency: 'CHF', amount: '20.00', direction: 'out' },
          { currency: 'CHF', amount: '20.00', direction: 'in' },
        ],
      }),
      t,
      'en-US',
    );
    expect(row).toMatchObject({ amount: '−20.00 CHF', direction: 'out', statusLabel: 'Returned' });
  });
});

describe('entryLegs', () => {
  it('splits a failed buy from the fiat balance into what it paid and what came back', () => {
    const split = entryLegs(
      entry({
        kind: 'buy',
        state: 'failed',
        legs: [],
        fiatLegs: [
          { currency: 'EUR', amount: '30.00', direction: 'out' },
          { currency: 'EUR', amount: '30.00', direction: 'in' },
        ],
      }),
    );
    expect(split.fiatLegs).toEqual([{ currency: 'EUR', amount: '30.00', direction: 'out' }]);
    expect(split.returnedFiatLegs).toEqual([{ currency: 'EUR', amount: '30.00', direction: 'in' }]);
    expect(returnedText(split)).toBe('+30.00 EUR');
  });

  it('names crypto and fiat that came back of a returned entry together', () => {
    const split = entryLegs(
      entry({
        state: 'returned',
        legs: [
          { assetId: 'bitcoin:BTC', amount: '0.01', direction: 'out' },
          { assetId: 'bitcoin:BTC', amount: '0.009', direction: 'in' },
        ],
        fiatLegs: [{ currency: 'CHF', amount: '5.00', direction: 'in' }],
      }),
    );
    expect(legsText(split.legs)).toBe('−0.01 BTC');
    expect(returnedText(split)).toBe('+0.009 BTC / +5.00 CHF');
  });

  it('never splits a returned bank deposit: its out leg is the chargeback to the sender, not what came back', () => {
    const deposit = entry({
      kind: 'deposit',
      state: 'returned',
      legs: [],
      fiatLegs: [
        { currency: 'EUR', amount: '100.00', direction: 'in' },
        { currency: 'EUR', amount: '99.00', direction: 'out' },
      ],
    });
    const split = entryLegs(deposit);
    expect(split.fiatLegs).toHaveLength(2);
    expect(returnedText(split)).toBe('');
    expect(businessRow(deposit, t, 'en-US')).toMatchObject({
      amount: '+100.00 EUR / −99.00 EUR',
      direction: 'out',
      statusLabel: 'Returned',
    });
    expect(returnedText(entryLegs({ ...deposit, kind: 'receive' }))).toBe('');
    expect(returnedText(entryLegs({ ...deposit, kind: 'referral' }))).toBe('');
  });

  it('keeps every leg of a completed entry, and of a failed one that only paid or only received', () => {
    const completed = entryLegs(entry());
    expect(completed.legs).toHaveLength(2);
    expect(returnedText(completed)).toBe('');
    const onlyPaid = entryLegs(
      entry({ state: 'failed', legs: [], fiatLegs: [{ currency: 'EUR', amount: '1.00', direction: 'out' }] }),
    );
    expect(onlyPaid.fiatLegs).toHaveLength(1);
    expect(returnedText(onlyPaid)).toBe('');
    expect(entryLegs({ id: 'h3', kind: 'buy', state: 'returned', time: TIME })).toEqual({
      legs: [],
      fiatLegs: [],
      returnedLegs: [],
      returnedFiatLegs: [],
    });
  });
});

describe('fiatMovementText', () => {
  it('names every movement type of the fiat balance, and the generic text for any other', () => {
    expect(fiatMovementText('PayoutReturned')).toBe('Payout returned');
    expect(fiatMovementText('BuyReservationReleased')).toBe('Buy reservation released');
    expect(fiatMovementText('SomethingNew')).toBe('Balance movement');
    expect(fiatMovementText('constructor')).toBe('Balance movement');
  });
});

describe('receiptLanguage', () => {
  it('takes the app language when the receipt has it, else English', () => {
    expect(receiptLanguage('DE')).toBe('de');
    expect(receiptLanguage('fr')).toBe('fr');
    expect(receiptLanguage('IT')).toBe('it');
    expect(receiptLanguage('ES')).toBe('en');
    expect(receiptLanguage(undefined)).toBe('en');
  });
});

describe('fileName', () => {
  const data = new Blob(['x']);

  it('takes the name wallet-api sends', () => {
    expect(
      fileName({ data, headers: { 'Content-Disposition': 'attachment; filename="receipt-1.pdf"' } }, 'f.pdf'),
    ).toBe('receipt-1.pdf');
    expect(fileName({ data, headers: { 'content-disposition': 'attachment; filename=plain.csv' } }, 'f.csv')).toBe(
      'plain.csv',
    );
  });

  it('uses its own name without one', () => {
    expect(fileName({ data, headers: { 'content-disposition': 'inline' } }, 'f.pdf')).toBe('f.pdf');
    expect(fileName({ data, headers: {} }, 'f.pdf')).toBe('f.pdf');
    expect(fileName({ data }, 'f.pdf')).toBe('f.pdf');
  });
});

describe('saveFile', () => {
  const urlApi = URL as unknown as { createObjectURL?: unknown; revokeObjectURL?: unknown };
  const original = { create: urlApi.createObjectURL, revoke: urlApi.revokeObjectURL };

  afterEach(() => {
    urlApi.createObjectURL = original.create;
    urlApi.revokeObjectURL = original.revoke;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('downloads the blob through a blob: link and frees it again', () => {
    jest.useFakeTimers();
    const create = jest.fn(() => 'blob:http://localhost/1');
    const revoke = jest.fn();
    urlApi.createObjectURL = create;
    urlApi.revokeObjectURL = revoke;
    const clicked: HTMLAnchorElement[] = [];
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
    });
    const data = new Blob(['%PDF']);

    saveFile({ data }, 'receipt.pdf');

    expect(create).toHaveBeenCalledWith(data);
    expect(clicked).toHaveLength(1);
    expect(clicked[0].href).toBe('blob:http://localhost/1');
    expect(clicked[0].download).toBe('receipt.pdf');
    expect(clicked[0].isConnected).toBe(false);
    expect(revoke).not.toHaveBeenCalled();
    jest.runAllTimers();
    expect(revoke).toHaveBeenCalledWith('blob:http://localhost/1');
  });
});
