// The shared compliance helpers: the detail rows of a transaction, the status badges and the formatting
// and lookup helpers of the compliance screens.

const mockNavigate = jest.fn();

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

import type { Transaction } from '@dfx.swiss/react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MrosStatus } from 'src/dto/mros.dto';
import type { KycStepInfo } from 'src/hooks/compliance.hook';
import {
  BankTxUnassignedTypes,
  boolBadge,
  buildAddress,
  amlDecisionLogResults,
  buildKycLogMessage,
  DEFAULT_REF,
  DetailRow,
  display,
  extractLegalEntity,
  findLatestStep,
  formatBirthday,
  formatDate,
  formatDateTime,
  formatDateTimeShort,
  formatValue,
  mrosStatusBadge,
  refName,
  statusBadge,
  todayAsString,
  TransactionDetailRows,
} from 'src/util/compliance-helpers';
import { formatSwissDate, formatSwissDateTimeWithSeconds } from 'src/util/utils';

function renderInTable(element: JSX.Element): void {
  render(
    <table>
      <tbody>
        <tr>
          <td>{element}</td>
        </tr>
      </tbody>
    </table>,
  );
}

function row(label: string): HTMLElement | null {
  return screen.queryByText(`${label}:`)?.closest('tr') ?? null;
}

describe('DetailRow', () => {
  it.each([null, undefined, ''])('renders nothing for the value %p', (value) => {
    const { container } = render(
      <table>
        <tbody>
          <DetailRow label="Empty" value={value} />
        </tbody>
      </table>,
    );

    expect(container.querySelector('tr')).toBeNull();
  });

  it('renders a link in a mono cell and a plain number', () => {
    render(
      <table>
        <tbody>
          <DetailRow label="TX" value="0xabc" url="https://explorer.example/tx/0xabc" mono />
          <DetailRow label="Amount" value={0} />
        </tbody>
      </table>,
    );

    const link = screen.getByRole('link', { name: '0xabc' });
    expect(link).toHaveAttribute('href', 'https://explorer.example/tx/0xabc');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.closest('td')).toHaveClass('font-mono');
    expect(screen.getByText('0').closest('td')).not.toHaveClass('font-mono');
  });
});

describe('TransactionDetailRows', () => {
  beforeEach(() => mockNavigate.mockReset());

  it('renders every row of a complete transaction', () => {
    const tx = {
      date: '2026-03-01T10:00:00Z',
      type: 'Buy',
      inputAmount: 100,
      inputAsset: 'EUR',
      inputBlockchain: 'Ethereum',
      inputTxId: '0xin',
      inputTxUrl: 'https://explorer.example/in',
      state: 'Completed',
      outputAmount: 0.01,
      outputAsset: 'BTC',
      outputBlockchain: 'Bitcoin',
      outputTxId: '0xout',
      outputTxUrl: 'https://explorer.example/out',
      exchangeRate: 10000,
      fees: { total: 1.5, dfx: 1, network: 0.2, bankFixed: 0.1, bankVariable: 0.2, bank: 0.3 },
      chargebackAmount: 50,
      chargebackAsset: 'EUR',
      chargebackTarget: 'CH00',
      chargeBackTxId: 'CB1',
      chargeBackTxUrl: 'https://explorer.example/cb',
      chargebackDate: '2026-03-02T10:00:00Z',
    } as unknown as Transaction;

    renderInTable(
      <TransactionDetailRows
        tx={tx}
        amlCheck="Pass"
        amlReason="NA"
        comment="checked"
        chargebackAllowedDate="2026-03-03T10:00:00Z"
        chargebackAllowedDateUser="2026-03-04T10:00:00Z"
      />,
    );

    const expected: [string, string][] = [
      ['Date', formatSwissDateTimeWithSeconds('2026-03-01T10:00:00Z')],
      ['Type', 'Buy'],
      ['AmlCheck', 'Pass'],
      ['AmlReason', 'NA'],
      ['Comment', 'checked'],
      ['Input', '100 EUR (Ethereum)'],
      ['Input TX', '0xin'],
      ['Output', '0.01 BTC (Bitcoin)'],
      ['Output TX', '0xout'],
      ['Exchange Rate', '10000'],
      ['Fee Total', '1.5%'],
      ['Fee DFX', '1%'],
      ['Fee Network', '0.2%'],
      ['Fee Bank (fixed)', '0.1%'],
      ['Fee Bank (variable)', '0.2%'],
      ['Fee Bank', '0.3%'],
      ['Chargeback Amount', '50 EUR'],
      ['Chargeback Target', 'CH00'],
      ['Chargeback TX', 'CB1'],
      ['Chargeback Date', formatSwissDateTimeWithSeconds('2026-03-02T10:00:00Z')],
      ['Chargeback Allowed Date Compliance', formatSwissDateTimeWithSeconds('2026-03-03T10:00:00Z')],
      ['Chargeback Allowed Date User', formatSwissDateTimeWithSeconds('2026-03-04T10:00:00Z')],
    ];
    for (const [label, value] of expected) expect(row(label)).toHaveTextContent(`${label}:${value}`);
    expect(screen.getByRole('link', { name: '0xin' })).toHaveAttribute('href', 'https://explorer.example/in');
  });

  it('leaves out the empty rows of a returned transaction with zero fees and a bare chargeback', () => {
    const tx = {
      inputAmount: 5,
      state: 'Returned',
      outputAmount: 1,
      fees: { total: 0, dfx: 0, network: 0, bankFixed: null, bankVariable: null, bank: 0 },
      chargebackAmount: 5,
    } as unknown as Transaction;

    renderInTable(<TransactionDetailRows tx={tx} />);

    expect(row('Date')).toBeNull();
    expect(row('Input')).toHaveTextContent(/^Input:5\s*$/);
    expect(row('Output')).toBeNull();
    expect(row('Fee Total')).toHaveTextContent('Fee Total:0%');
    for (const label of ['Fee Network', 'Fee Bank (fixed)', 'Fee Bank (variable)', 'Fee Bank', 'Chargeback Date'])
      expect(row(label)).toBeNull();
    expect(row('Chargeback Amount')).toHaveTextContent(/^Chargeback Amount:5\s*$/);
    expect(row('Chargeback Allowed Date Compliance')).toBeNull();
    expect(row('Chargeback Allowed Date User')).toBeNull();
  });

  it('shows an output without asset and leaves out input, fees and chargeback when absent', () => {
    renderInTable(<TransactionDetailRows tx={{ outputAmount: 2 } as unknown as Transaction} />);

    expect(row('Output')).toHaveTextContent(/^Output:2\s*$/);
    for (const label of ['Input', 'Fee Total', 'Chargeback Amount']) expect(row(label)).toBeNull();
  });

  it('leaves out the output row without an output amount', () => {
    renderInTable(<TransactionDetailRows tx={{} as Transaction} />);

    expect(screen.queryAllByRole('row')).toHaveLength(1);
  });

  it('links the comment to the highlighted screening for a ScorechainHighRisk hold', () => {
    renderInTable(
      <TransactionDetailRows
        tx={{} as Transaction}
        comment="ScorechainHighRisk"
        amlHolds={['ScorechainHighRisk']}
        scorechainLink={{ userDataId: 7, buyFiatId: 9 }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'ScorechainHighRisk' }));

    expect(mockNavigate).toHaveBeenCalledWith(
      { pathname: '/compliance/scorechain/user/7', search: '?highlight=buyFiat:9' },
      { clearParams: ['status', 'search'] },
    );
  });

  it('shows the comment as plain text without the hold list', () => {
    renderInTable(
      <TransactionDetailRows tx={{} as Transaction} comment="ScorechainHighRisk" scorechainLink={{ userDataId: 7 }} />,
    );

    expect(row('Comment')).toHaveTextContent('Comment:ScorechainHighRisk');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('badges', () => {
  it.each([
    ['Completed', 'text-dfxGreen-100'],
    ['Fail', 'text-primary-red'],
    ['Created', 'text-dfxBlue-300'],
    ['Unknown', 'text-dfxBlue-800'],
  ])('colours the status %s', (status, colour) => {
    render(statusBadge(status));

    expect(screen.getByText(status)).toHaveClass(colour);
  });

  it('shows Yes and No or the given labels', () => {
    render(
      <>
        {boolBadge(true)}
        {boolBadge(false)}
        {boolBadge(true, 'An', 'Aus')}
        {boolBadge(false, 'An', 'Aus')}
      </>,
    );

    for (const label of ['Yes', 'No', 'An', 'Aus']) expect(screen.getByText(label)).toBeInTheDocument();
  });

  it.each([
    [MrosStatus.DRAFT, 'text-dfxBlue-800'],
    [MrosStatus.SUBMITTED, 'text-dfxBlue-400'],
    [MrosStatus.CONFIRMED, 'text-dfxGreen-300'],
    [MrosStatus.CLOSED, 'text-dfxGray-800'],
    ['Archived' as MrosStatus, 'bg-dfxGray-400'],
  ])('colours the MROS status %s', (status, colour) => {
    render(mrosStatusBadge(status));

    expect(screen.getByText(status)).toHaveClass(colour);
  });
});

describe('dates', () => {
  afterEach(() => jest.useRealTimers());

  it('formats dates with the Swiss formatters', () => {
    expect(formatDate('2026-03-01T10:00:00Z')).toBe(formatSwissDate('2026-03-01T10:00:00Z'));
    expect(formatDateTime('2026-03-01T10:00:00Z')).toBe(formatSwissDateTimeWithSeconds('2026-03-01T10:00:00Z'));
    expect(formatDateTimeShort('2026-03-01T10:00:00Z')).toMatch(/^\d{2}\.\d{2}\.\d{2},? \d{2}:\d{2}$/);
  });

  it('gives today as an ISO date', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-06-15T12:00:00Z'));

    expect(todayAsString()).toBe('2026-06-15');
  });

  it.each([
    ['2000-05-20', 26],
    ['2000-06-14', 26],
    ['2000-06-16', 25],
    ['2000-07-01', 25],
  ])('gives the age for the birthday %s', (birthday, age) => {
    jest.useFakeTimers().setSystemTime(new Date('2026-06-15T12:00:00'));

    expect(formatBirthday(birthday)).toBe(`${formatSwissDate(birthday)} (${age} Jahre)`);
  });
});

describe('values', () => {
  it.each<[unknown, string]>([
    [null, '-'],
    [undefined, '-'],
    ['text', 'text'],
    [3, '3'],
    [false, 'false'],
    [{ a: 1 }, '{"a":1}'],
  ])('formats %p', (value, expected) => {
    expect(formatValue(value)).toBe(expected);
  });

  it('reports a value that cannot be serialised', () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    expect(formatValue(circular)).toBe('Fehler: Wert kann nicht ermittelt werden');
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it.each<[string | number | boolean | null | undefined, string]>([
    [null, '-'],
    [undefined, '-'],
    ['', '-'],
    [true, 'true'],
    [false, 'false'],
    [0, '0'],
    ['x', 'x'],
  ])('displays %p', (value, expected) => {
    expect(display(value)).toBe(expected);
  });

  it('resolves a reference to its name, then its symbol', () => {
    expect(refName({ name: 'Switzerland', symbol: 'CH' })).toBe('Switzerland');
    expect(refName({ symbol: 'CH' })).toBe('CH');
    expect(refName({})).toBe('-');
    expect(refName()).toBe('-');
  });

  it('keeps the shared constants', () => {
    expect(BankTxUnassignedTypes).toEqual(['GSheet', 'Unknown', 'Pending']);
    expect(DEFAULT_REF).toBe('000-000');
  });
});

describe('extractLegalEntity', () => {
  const step = (sequenceNumber: number, result?: string, name = 'LegalEntity'): KycStepInfo =>
    ({ id: sequenceNumber, name, status: 'Completed', sequenceNumber, result, created: '' }) as KycStepInfo;

  it('treats a sole proprietorship as Einzelunternehmen', () => {
    expect(extractLegalEntity([], 'SoleProprietorship')).toBe('Einzelunternehmen');
  });

  it('reads the latest LegalEntity step', () => {
    expect(
      extractLegalEntity([
        step(1, '{"legalEntity":"GmbH"}'),
        step(3, '{"legalEntity":"AG"}'),
        step(4, '{"legalEntity":"Other"}', 'Ident'),
      ]),
    ).toBe('AG');
  });

  it.each([
    ['without a step', []],
    ['for a step without result', [step(1)]],
    ['for a result without legal entity', [step(1, '{}')]],
    ['for a result that is no JSON', [step(1, 'not json')]],
  ])('gives - %s', (_case, steps) => {
    expect(extractLegalEntity(steps)).toBe('-');
  });

  it('reads the open review, not a step with a higher sequence number', () => {
    expect(
      extractLegalEntity([
        { ...step(5, '{"legalEntity":"GmbH"}'), id: 1, status: 'ManualReview' },
        { ...step(6, '{"legalEntity":"AG"}'), id: 2, sequenceNumber: 9 },
      ]),
    ).toBe('GmbH');
  });
});

describe('findLatestStep', () => {
  const step = (id: number, sequenceNumber: number, status = 'Completed', name = 'Ident'): KycStepInfo => ({
    id,
    name,
    status,
    sequenceNumber,
    created: '',
  });

  it('gives undefined without a step of the name', () => {
    expect(findLatestStep([], 'Ident')).toBeUndefined();
    expect(findLatestStep([step(1, 0, 'Completed', 'LegalEntity')], 'Ident')).toBeUndefined();
  });

  it('gives the only step of the name', () => {
    const only = step(1, 0, 'Failed');
    expect(findLatestStep([only, step(2, 5, 'Completed', 'LegalEntity')], 'Ident')).toBe(only);
  });

  // The API counts the sequence number per name and type: a new video ident starts at 0 beside an auto ident at 1
  it('gives a new video ident in ManualReview with sequence 0 before a completed auto ident with sequence 1', () => {
    const video = { ...step(20, 0, 'ManualReview'), type: 'SumsubVideo' };
    const auto = { ...step(10, 1, 'Completed'), type: 'SumsubAuto' };
    expect(findLatestStep([auto, video], 'Ident')).toBe(video);
    expect(findLatestStep([video, auto], 'Ident')).toBe(video);
  });

  it('gives an open review before a newer completed step', () => {
    const open = step(1, 0, 'ManualReview');
    expect(findLatestStep([open, step(2, 1, 'Completed')], 'Ident')).toBe(open);
  });

  it('gives the newest step by id when none is in review, whatever its sequence number', () => {
    const newest = step(7, 0, 'Failed');
    expect(findLatestStep([step(3, 4, 'Completed'), newest, step(5, 2, 'InProgress')], 'Ident')).toBe(newest);
  });

  // An account merge keeps the id of the inherited rows and gives them a negative sequence number
  it('gives the account own step before an inherited completed step with a higher id', () => {
    const own = step(4, 0, 'Failed');
    expect(findLatestStep([step(9, -101, 'Completed'), own], 'Ident')).toBe(own);
  });

  it('gives the newest inherited step when the account has no own step', () => {
    const newer = step(9, -101, 'Completed');
    expect(findLatestStep([step(3, -102, 'Completed'), newer], 'Ident')).toBe(newer);
  });

  // Rule 1 before rule 2: an inherited step still in ManualReview is an open review of this account. The API cancels
  // open steps at a merge, so only an older merge or a late provider update leaves one; hiding it would hide a review.
  it('gives an inherited open review before an own completed step', () => {
    const inheritedOpen = step(2, -101, 'ManualReview');
    expect(findLatestStep([step(8, 0, 'Completed'), inheritedOpen], 'Ident')).toBe(inheritedOpen);
  });

  it('gives an own open review before an inherited open review', () => {
    const ownOpen = step(2, 0, 'ManualReview');
    expect(findLatestStep([step(8, -101, 'ManualReview'), ownOpen], 'Ident')).toBe(ownOpen);
  });

  it('gives the newest of several open reviews', () => {
    const newer = step(6, 0, 'ManualReview');
    expect(findLatestStep([step(5, 1, 'ManualReview'), newer], 'Ident')).toBe(newer);
  });

  it('leaves the given list in its order', () => {
    const steps = [step(1, 1), step(2, 0, 'ManualReview')];
    findLatestStep(steps, 'Ident');
    expect(steps.map((s) => s.id)).toEqual([1, 2]);
  });
});

describe('buildAddress', () => {
  it('joins street, place and country', () => {
    expect(
      buildAddress({
        street: 'Bahnhofstrasse',
        houseNumber: '1',
        zip: '8001',
        location: 'Zurich',
        country: { name: 'Switzerland' },
      }),
    ).toBe('Bahnhofstrasse 1, 8001 Zurich, Switzerland');
    expect(buildAddress({ location: 'Zurich' })).toBe('Zurich');
  });

  it('gives - without an address part', () => {
    expect(buildAddress()).toBe('-');
    expect(buildAddress({})).toBe('-');
  });
});

describe('amlDecisionLogResults', () => {
  const tx = { table: 'buyCrypto' as const, id: 12, transactionId: 7, amlCheck: 'Pending', amlReason: 'ManualCheck' };
  const text = (...args: Parameters<typeof amlDecisionLogResults>) =>
    amlDecisionLogResults(...args).map((r) => `${r.table}-${r.column}-${r.value}`);

  it('names the transaction and what the decision set', () => {
    expect(text(tx, { amlCheck: 'Pass', amlReason: 'NA', priceDefinitionAllowedDate: '2026-02-01' })).toEqual([
      'buyCrypto-id-12',
      'transaction-id-7',
      'buyCrypto-amlCheck-Pass',
      'buyCrypto-amlReason-NA',
      'buyCrypto-priceDefinitionAllowedDate-2026-02-01',
    ]);
  });

  it('names what a reset removed', () => {
    expect(text(tx, { amlCheck: 'Reset' })).toEqual([
      'buyCrypto-id-12',
      'transaction-id-7',
      'buyCrypto-amlCheck-Reset',
      'buyCrypto-previousAmlCheck-Pending',
      'buyCrypto-previousAmlReason-ManualCheck',
    ]);
  });

  it('says none for a reset of a transaction without a check or a reason, and leaves an unknown transaction out', () => {
    expect(text({ table: 'buyFiat', id: 13 }, { amlCheck: 'Reset' })).toEqual([
      'buyFiat-id-13',
      'buyFiat-amlCheck-Reset',
      'buyFiat-previousAmlCheck-none',
      'buyFiat-previousAmlReason-none',
    ]);
  });
});

describe('buildKycLogMessage', () => {
  const parts = {
    description: 'BankData',
    clerk: ' E2E Clerk ',
    results: [
      { table: 'bankData', column: 'approved', value: 'true' },
      { table: 'bankData', column: 'status', value: 'Completed' },
    ],
  };

  it('writes description, editor and results', () => {
    expect(buildKycLogMessage(parts)).toBe(
      'Services - BankData; Editor: E2E Clerk; result: bankData-approved-true, bankData-status-Completed',
    );
    expect(buildKycLogMessage({ ...parts, comment: '   ' })).toBe(buildKycLogMessage(parts));
  });

  it('adds a trimmed comment', () => {
    expect(buildKycLogMessage({ ...parts, comment: ' checked ' })).toBe(
      `${buildKycLogMessage(parts)}; comment: checked`,
    );
  });
});
