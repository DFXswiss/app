jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string, params?: Record<string, string | number>) =>
      Object.entries(params ?? {}).reduce((text, [name, value]) => text.replace(`{{${name}}}`, String(value)), key),
  }),
}));

jest.mock('src/util/compliance-helpers', () => ({
  formatDateTime: (value: string) => `at ${value}`,
}));

import { fireEvent, render, screen, within } from '@testing-library/react';
import { SupportUserOverviewPanel } from 'src/components/compliance/support-user-overview-panel';
import type {
  BankTxInfo,
  ComplianceUserData,
  CryptoInputInfo,
  RecallInfo,
  SupportIssueInfo,
  TransactionInfo,
} from 'src/hooks/compliance.hook';

function tx(overrides: Partial<TransactionInfo>): TransactionInfo {
  return {
    id: 1,
    uid: 'T1',
    sourceType: 'BankTx',
    isCompleted: false,
    created: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function issue(state: string): SupportIssueInfo {
  return { id: 1, uid: 'I1', type: 'GenericIssue', state, reason: 'Other', name: 'n', messages: [], created: '' };
}

function data(overrides: Partial<ComplianceUserData> = {}): ComplianceUserData {
  return {
    userData: { id: 42, status: 'Active', riskStatus: 'NA', kycLevel: 30, country: { name: 'Switzerland' } },
    kycSteps: [],
    transactions: [],
    bankTxs: [],
    cryptoInputs: [],
    supportIssues: [issue('Created'), issue('Completed')],
    users: [],
    bankDatas: [],
    buyRoutes: [],
    sellRoutes: [],
    swapRoutes: [],
    virtualIbans: [],
    refRewards: [],
    notifications: [],
    notes: [],
    permissions: {} as ComplianceUserData['permissions'],
    ...overrides,
  };
}

function card(label: string): HTMLElement {
  return screen.getByText(label).parentElement as HTMLElement;
}

function search(query: string): void {
  fireEvent.change(screen.getByPlaceholderText('TX-ID, UID, BuyCrypto-ID or BuyFiat-ID'), {
    target: { value: query },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
}

// The first row with that label in the open transaction detail (its own grid comes before bank-tx and crypto-input).
function detailValue(label: string): string | null {
  const detail = screen.getByText(/^Transaction #/).parentElement as HTMLElement;
  return within(detail).getAllByText(label)[0].nextElementSibling?.textContent ?? null;
}

describe('SupportUserOverviewPanel', () => {
  describe('ramp counts', () => {
    it('counts delivered buys and sells only, not returned deposits', () => {
      render(
        <SupportUserOverviewPanel
          data={data({
            transactions: [
              tx({ id: 1, buyCryptoId: 11, type: 'BuyCrypto', isCompleted: true }),
              tx({ id: 2, buyCryptoId: 12, type: 'BuyCrypto', isCompleted: false }),
              tx({ id: 3, buyCryptoId: 13, type: 'CryptoInputReturn', isCompleted: true }),
              tx({ id: 4, buyFiatId: 21, type: 'BuyFiat', isCompleted: true }),
              tx({ id: 5, buyFiatId: 22, type: 'BuyFiat', isCompleted: true }),
              tx({ id: 6, buyFiatId: 23, type: 'CryptoInputReturn', isCompleted: true }),
              tx({ id: 7, type: 'BuyCrypto', isCompleted: true }),
              tx({ id: 8, buyFiatId: 24, type: 'BuyFiat', isCompleted: true, isReturned: true }),
              tx({ id: 9, buyCryptoId: 14, type: 'BuyCrypto', isCompleted: true, isReturned: true }),
            ],
          })}
        />,
      );

      expect(card('Onramp (Buy)').textContent).toBe('Onramp (Buy)1');
      expect(card('Offramp (Sell)').textContent).toBe('Offramp (Sell)2');
    });
  });

  describe('last withdrawal', () => {
    it.each<[string, Partial<TransactionInfo>, string]>([
      ['a processing sell', { type: 'BuyFiat' }, 'CHF · Processing'],
      ['a completed sell', { type: 'BuyFiat', isCompleted: true }, 'CHF · Completed'],
      ['an open return', { type: 'CryptoInputReturn' }, 'CHF · Processing'],
      ['a confirmed return', { type: 'CryptoInputReturn', isCompleted: true }, 'CHF · Returned to sender'],
      [
        'a sell returned by payout',
        { type: 'BuyFiat', isCompleted: true, isReturned: true },
        'CHF · Returned to sender',
      ],
      ['a withdrawal without asset', { type: 'BuyFiat', outputAsset: undefined }, '- · Processing'],
    ])('shows %s', (_label, overrides, hint) => {
      render(
        <SupportUserOverviewPanel
          data={data({
            transactions: [
              tx({ id: 1, buyFiatId: 21, outputAsset: 'EUR', created: '2026-11-01T00:00:00.000Z' }),
              tx({ id: 2, buyFiatId: 22, outputAsset: 'CHF', created: '2026-12-01T00:00:00.000Z', ...overrides }),
            ],
          })}
        />,
      );

      expect(card('Last Withdrawal')).toHaveTextContent(`at 2026-12-01T00:00:00.000Z${hint}`);
    });
  });

  it('shows the user, status and issue cards', () => {
    render(<SupportUserOverviewPanel data={data()} />);

    expect(card('User')).toHaveTextContent('#42Switzerland · KYC Level 30');
    expect(card('Status')).toHaveTextContent('ActiveRisk: NA');
    expect(card('Support Issues')).toHaveTextContent('2open: 1');
    expect(card('Last Deposit')).toHaveTextContent('-');
    expect(card('Last Withdrawal')).toHaveTextContent('-');
    expect(card('Last Deposit')).not.toHaveAttribute('role');
  });

  it('shows placeholders for missing user data and issues', () => {
    render(<SupportUserOverviewPanel data={data({ userData: { id: 42 }, supportIssues: undefined })} />);

    expect(card('User')).toHaveTextContent('#42- · KYC Level -');
    expect(card('Status').textContent).toBe('Status-Risk: -');
    expect(card('Support Issues')).toHaveTextContent('0open: 0');
  });

  it('shows a dash for an empty card value', () => {
    render(<SupportUserOverviewPanel data={data({ userData: { id: 42, status: '' } })} />);

    expect(card('Status').textContent).toBe('Status-Risk: -');
  });

  it('shows the last deposit and opens it on click and by keyboard', () => {
    render(
      <SupportUserOverviewPanel
        data={data({
          transactions: [
            tx({ id: 7, buyCryptoId: 70, inputAmount: 100, inputAsset: 'CHF', outputAsset: 'BTC' }),
            tx({ id: 8, buyCryptoId: 80, created: '2026-12-02T00:00:00.000Z' }),
          ],
        })}
      />,
    );

    const lastDeposit = card('Last Deposit');
    expect(lastDeposit).toHaveTextContent('at 2026-12-02T00:00:00.000Z- →');

    fireEvent.keyDown(lastDeposit, { key: 'a' });
    expect(screen.queryByText(/Transaction #8/)).not.toBeInTheDocument();

    fireEvent.keyDown(lastDeposit, { key: 'Enter' });
    expect(screen.getByText(/Transaction #8/)).toHaveTextContent('Transaction #8 · BuyCrypto #80');

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByText(/Transaction #8/)).not.toBeInTheDocument();

    fireEvent.keyDown(lastDeposit, { key: ' ' });
    expect(screen.getByText(/Transaction #8/)).toBeInTheDocument();
  });

  it('opens the last withdrawal on click', () => {
    render(
      <SupportUserOverviewPanel
        data={data({
          transactions: [
            tx({ id: 9, buyFiatId: 90 }),
            tx({ id: 7, buyCryptoId: 70, inputAmount: 100, inputAsset: 'CHF', outputAsset: 'BTC' }),
          ],
        })}
      />,
    );

    expect(card('Last Deposit')).toHaveTextContent('100 CHF → BTC');
    fireEvent.click(card('Last Withdrawal'));

    expect(screen.getByText(/Transaction #9/)).toHaveTextContent('Transaction #9 · BuyFiat #90');
  });

  describe('transaction search', () => {
    const recall: RecallInfo = { id: 3, created: '', sequence: 2, reason: 'Fraud', comment: '', fee: 0 };
    const bankTx: BankTxInfo = {
      id: 51,
      transactionId: 1,
      accountServiceRef: 'ASR-1',
      amount: 100,
      currency: 'CHF',
      type: 'BuyCrypto',
      name: 'Account Holder',
      iban: 'CH00',
      remittanceInfo: 'remit',
      recall,
    };
    const cryptoInput: CryptoInputInfo = {
      id: 61,
      transactionId: 2,
      inTxId: 'in-tx',
      status: 'ReturnConfirmed',
      amount: 0.5,
      assetName: 'ETH',
      blockchain: 'Ethereum',
      senderAddresses: '0xsender',
      returnTxId: 'return-tx',
      purpose: 'BuyCrypto',
    };
    const transactions = [
      tx({
        id: 1,
        uid: 'T1',
        buyCryptoId: 11,
        type: 'BuyCrypto',
        inputAmount: 100,
        inputAsset: 'CHF',
        outputAmount: 0.001,
        outputAsset: 'BTC',
        amountInChf: 100,
        amountInEur: 105,
        amlCheck: 'Pass',
        amlReason: 'Manual',
        chargebackDate: '2026-12-03T00:00:00.000Z',
        comment: 'checked',
        isCompleted: true,
      }),
      tx({ id: 2, uid: 'T2', buyCryptoId: 12, type: 'CryptoInputReturn', inputAmount: 0.5, isCompleted: true }),
      tx({ id: 3, uid: 'T3', buyFiatId: 31, outputAmount: 50 }),
      tx({ id: 4, uid: 'T4' }),
    ];

    function renderSearch(): void {
      render(
        <SupportUserOverviewPanel data={data({ transactions, bankTxs: [bankTx], cryptoInputs: [cryptoInput] })} />,
      );
    }

    it('finds a transaction by id with its bank transaction', () => {
      renderSearch();
      search(' 1 ');

      expect(screen.getByText(/Transaction #1/)).toHaveTextContent('Transaction #1 · BuyCrypto #11');
      expect(detailValue('Status')).toBe('Completed');
      expect(detailValue('Amount')).toBe('100 CHF → 0.001 BTC');
      expect(detailValue('Volume')).toBe('100 CHF');
      expect(detailValue('EUR')).toBe('105 EUR');
      expect(detailValue('AML Reason')).toBe('Manual');
      expect(detailValue('Chargeback')).toBe('at 2026-12-03T00:00:00.000Z');
      expect(detailValue('Comment')).toBe('checked');
      expect(screen.getByText('Bank-TX #51')).toBeInTheDocument();
      expect(detailValue('Remittance Info')).toBe('remit');
      expect(detailValue('Recall')).toBe('#3 · Seq 2 · Fraud');
    });

    it('finds a returned deposit by BuyCrypto id with its crypto input', () => {
      renderSearch();
      search('12');

      expect(screen.getByText(/Transaction #2/)).toBeInTheDocument();
      expect(detailValue('Type')).toBe('CryptoInputReturn');
      expect(detailValue('Amount')).toBe('0.5');
      expect(screen.getByText('Crypto-Input #61')).toBeInTheDocument();
      expect(detailValue('Blockchain')).toBe('Ethereum');
      expect(detailValue('Sender')).toBe('0xsender');
      expect(detailValue('Return-TX')).toBe('return-tx');
      expect(detailValue('Purpose')).toBe('BuyCrypto');
    });

    it('finds a transaction by BuyFiat id and by uid', () => {
      renderSearch();
      search('31');
      expect(screen.getByText(/Transaction #3/)).toHaveTextContent('Transaction #3 · BuyFiat #31');
      expect(detailValue('Amount')).toBe('50');
      expect(detailValue('Status')).toBe('Processing');

      search('T4');
      expect(screen.getByText(/Transaction #4/)).toBeInTheDocument();
      expect(detailValue('Amount')).toBe('-');
      expect(detailValue('Volume')).toBe('-');
      expect(detailValue('EUR')).toBe('-');
      expect(screen.queryByText('AML Reason')).not.toBeInTheDocument();
    });

    it('shows the optional rows of a bank transaction and a crypto input only when present', () => {
      render(
        <SupportUserOverviewPanel
          data={data({
            transactions,
            bankTxs: [
              { ...bankTx, remittanceInfo: undefined, recall: { ...recall, reason: undefined } },
              { ...bankTx, id: 52, transactionId: 2, recall: undefined },
            ],
            cryptoInputs: [{ id: 62, transactionId: 1, inTxId: 'in', amount: 1 }],
          })}
        />,
      );
      search('1');

      expect(detailValue('Recall')).toBe('#3 · Seq 2 · -');
      expect(screen.queryByText('Remittance Info')).not.toBeInTheDocument();
      expect(screen.getByText('Crypto-Input #62')).toBeInTheDocument();
      expect(screen.queryByText('Sender')).not.toBeInTheDocument();
      expect(screen.queryByText('Return-TX')).not.toBeInTheDocument();
      expect(screen.queryByText('Purpose')).not.toBeInTheDocument();

      search('2');
      expect(screen.getByText('Bank-TX #52')).toBeInTheDocument();
      expect(screen.queryByText('Recall')).not.toBeInTheDocument();
    });

    it('reports an unknown number and searches by Enter', () => {
      renderSearch();
      const input = screen.getByPlaceholderText('TX-ID, UID, BuyCrypto-ID or BuyFiat-ID');

      expect(screen.getByRole('button', { name: 'Search' })).toBeDisabled();
      fireEvent.change(input, { target: { value: '999' } });
      fireEvent.keyDown(input, { key: 'a' });
      expect(screen.queryByText(/No transaction found/)).not.toBeInTheDocument();

      fireEvent.keyDown(input, { key: 'Enter' });
      expect(screen.getByText('No transaction found for 999')).toBeInTheDocument();
    });
  });
});
