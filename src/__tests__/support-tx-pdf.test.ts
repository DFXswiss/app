const mockDoc = {
  internal: { pageSize: { getWidth: () => 210, getHeight: () => 297 } },
  setFontSize: jest.fn(),
  setFont: jest.fn(),
  setTextColor: jest.fn(),
  setDrawColor: jest.fn(),
  line: jest.fn(),
  text: jest.fn(),
  save: jest.fn(),
};

const mockTableBodies: Row[][] = [];

// Plain functions, not jest.fn: the test setup resets mock implementations before each test.
jest.mock('jspdf', () => ({
  jsPDF: function MockJsPdf() {
    return mockDoc;
  },
}));

jest.mock('jspdf-autotable', () => ({
  __esModule: true,
  default: (doc: { lastAutoTable?: { finalY: number } }, options: { body: Row[] }) => {
    mockTableBodies.push(options.body);
    doc.lastAutoTable = { finalY: 120 };
  },
}));

import type { BankTxInfo, CryptoInputInfo, TransactionInfo } from 'src/hooks/compliance.hook';
import { generateTransactionPdf } from 'src/util/pdf/support-tx-pdf';

interface Cell {
  content: string;
  styles?: { fillColor?: number[]; textColor?: number[] };
}
type Row = (Cell | string)[];

const tx: TransactionInfo = {
  id: 351784,
  uid: 'T351784',
  buyCryptoId: 9001,
  type: 'BuyCrypto',
  sourceType: 'BankTx',
  inputAmount: 1000,
  inputAsset: 'CHF',
  inputTxId: 'input-tx',
  outputAmount: 0.01,
  outputAsset: 'BTC',
  amlCheck: 'Pass',
  isCompleted: false,
  created: '2026-12-01T11:32:13.964Z',
};

const bankTx: BankTxInfo = {
  id: 5,
  transactionId: 351784,
  accountServiceRef: 'ref',
  amount: 1000,
  currency: 'CHF',
  type: 'BuyCrypto',
  iban: 'CH0000000000000000000',
  remittanceInfo: 'remittance',
};

const cryptoInput: CryptoInputInfo = { id: 7, transactionId: 351784, inTxId: 'crypto-in-tx', amount: 1 };

type Input = Parameters<typeof generateTransactionPdf>[0];

function generate(overrides: Partial<Input> = {}, txOverrides: Partial<TransactionInfo> = {}): Row[][] {
  generateTransactionPdf({
    transaction: { ...tx, ...txOverrides },
    userData: { mail: 'mail@example.com', kycLevel: 30, kycStatus: 'Completed' },
    ramp: 'onramp',
    lang: 'en',
    ...overrides,
  });
  return mockTableBodies;
}

function cell(rows: Row[], label: string, column = 1): Cell | string | undefined {
  return rows.find((r) => typeof r[0] !== 'string' && r[0].content === `${label}:`)?.[column];
}

function content(rows: Row[], label: string, column = 1): string | undefined {
  const c = cell(rows, label, column);
  return typeof c === 'string' ? c : c?.content;
}

beforeEach(() => {
  mockTableBodies.length = 0;
});

describe('generateTransactionPdf', () => {
  describe('order status', () => {
    it.each<[string, Input['ramp'], Partial<TransactionInfo>, string]>([
      ['a delivered buy', 'onramp', { isCompleted: true }, 'done · crypto delivered'],
      [
        'a delivered sell',
        'offramp',
        { buyFiatId: 9002, type: 'BuyFiat', isCompleted: true },
        'done · money transferred',
      ],
      ['an open buy', 'onramp', {}, 'Pass'],
      ['an open buy without AML check', 'onramp', { amlCheck: undefined }, '-'],
      [
        'a confirmed return of a buy deposit',
        'onramp',
        { type: 'CryptoInputReturn', isCompleted: true },
        'done · returned to sender',
      ],
      [
        'a confirmed return of a sell deposit',
        'offramp',
        { buyCryptoId: undefined, buyFiatId: 9002, type: 'CryptoInputReturn', isCompleted: true },
        'done · returned to sender',
      ],
      [
        'a failed sell returned by payout order',
        'offramp',
        { buyCryptoId: undefined, buyFiatId: 9002, type: 'BuyFiat', isCompleted: true, isReturned: true },
        'done · returned to sender',
      ],
      ['an open return', 'offramp', { type: 'CryptoInputReturn', amlCheck: 'Fail' }, 'Fail'],
    ])('prints %s', (_label, ramp, txOverrides, expected) => {
      const [body] = generate({ ramp }, txOverrides);

      expect(content(body, ramp === 'onramp' ? 'Buy order' : 'Payout')).toBe(expected);
    });

    it('prints a confirmed return in German', () => {
      const [body] = generate({ lang: 'de' }, { type: 'CryptoInputReturn', isCompleted: true });

      expect(content(body, 'Kaufauftrag')).toBe('erledigt - an Absender zurückgesendet');
    });
  });

  it('prints an onramp report with all optional data', () => {
    const [body, extra] = generate({
      bankTx,
      cryptoInput,
      dfxIban: 'CH9300762011623852957',
      bankName: 'Bank',
      refCode: '123-456',
      wallet: 'DFX',
      cryptoDeliveryDate: '2026-12-02T08:00:00.000Z',
    });

    expect(mockDoc.text).toHaveBeenCalledWith(
      'Analysis Report on an Onramp (Fiat2Crypto / Buy) Search Request',
      10,
      15,
    );
    expect(content(body, 'BuyCrypto- / Tx-ID')).toBe('9001 / 351784');
    expect(content(body, 'Payment amount')).toBe(`${(1000).toLocaleString('de-CH', { minimumFractionDigits: 2 })} CHF`);
    expect(content(body, 'Payment amount', 2)).toBe('from IBAN CH0000000000000000000');
    expect(content(body, 'KYC status')).toBe('30 (Completed)');
    expect(content(body, 'WIP-status')).toBe('Pass');
    expect((cell(body, 'WIP-status') as Cell).styles?.fillColor).toEqual([220, 245, 220]);
    expect(content(body, 'RefCode / Wallet')).toBe('123-456   DFX');
    expect(content(body, 'Amount / Crypto- / Asset')).toBe('0.01 BTC');
    expect(content(body, 'Crypto Delivery')).toBe('2026-12-02 08:00:00 UTC');
    expect(content(body, 'Transaction ID')).toBe('crypto-in-tx');
    expect(mockDoc.text).toHaveBeenCalledWith('Additional Info on the SEPA Bank Transfer:', 10, 126);
    expect(content(extra, 'Remittance Info')).toBe('remittance');
    expect(content(extra, 'DFX-IBAN (Bank)')).toBe('CH9300762011623852957 (Bank)');
    expect(mockDoc.save).toHaveBeenCalledWith('DFX_OnRamp_T351784_EN.pdf');
  });

  it('prints an offramp report without optional data', () => {
    const [body, extra] = generate(
      { ramp: 'offramp', lang: 'de', userData: {} },
      {
        buyCryptoId: undefined,
        inputAmount: undefined,
        inputTxId: undefined,
        outputAmount: undefined,
        amlCheck: 'Fail',
        amlReason: 'NameCheckWithoutKyc',
      },
    );

    expect(mockDoc.text).toHaveBeenCalledWith(
      'Analysebericht zu deiner Offramp (Krypto2Fiat-Verkauf) Suchanfrage',
      10,
      15,
    );
    expect(content(body, 'BuyCrypto- / Tx-ID')).toBe('- / 351784');
    expect(content(body, 'Einzahlungsbetrag')).toBe('-');
    expect(content(body, 'Einzahlungsbetrag', 2)).toBe('');
    expect(content(body, 'KYC-Status')).toBe('-');
    expect(content(body, 'Bearbeitungsstatus')).toBe('Fail (NameCheckWithoutKyc)');
    expect((cell(body, 'Bearbeitungsstatus') as Cell).styles?.fillColor).toEqual([253, 230, 230]);
    expect(content(body, 'RefCode / Wallet')).toBe('-   -');
    expect(content(body, 'Betrag / Crypto- / Asset')).toBe('-');
    expect(content(body, 'Krypto-Lieferung')).toBe('- -');
    expect(content(body, 'Email-Adresse')).toBe('-');
    expect(content(body, 'Transaktions-ID')).toBe('');
    expect(mockDoc.text).toHaveBeenCalledWith('Zusatzinfo zu deiner Auszahlung:', 10, 126);
    expect(content(extra, 'Remittance Info')).toBe('-');
    expect(content(extra, 'DFX-IBAN (Bank)')).toBe('-');
    expect(mockDoc.save).toHaveBeenCalledWith('DFX_OffRamp_T351784_DE.pdf');
  });

  it('falls back to the BuyFiat id, bare amounts and the input transaction id', () => {
    const [body] = generate(
      { ramp: 'offramp', userData: { kycLevel: 0 } },
      {
        buyCryptoId: undefined,
        buyFiatId: 9002,
        inputAsset: undefined,
        outputAsset: undefined,
        amlCheck: 'Pending',
      },
    );

    expect(content(body, 'BuyCrypto- / Tx-ID')).toBe('9002 / 351784');
    expect(content(body, 'Payment amount')).toBe((1000).toLocaleString('de-CH', { minimumFractionDigits: 2 }));
    expect(content(body, 'Amount / Crypto- / Asset')).toBe('0.01');
    expect(content(body, 'KYC status')).toBe('0');
    expect((cell(body, 'WIP-status') as Cell).styles?.fillColor).toEqual([255, 250, 220]);
    expect(content(body, 'Transaction ID')).toBe('input-tx');
  });
});
