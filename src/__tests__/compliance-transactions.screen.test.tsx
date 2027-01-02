// Unit tests of /compliance/transactions in the look of the standalone app (DESIGN.md): what the table, the filters and
// the header say and do. The look outside of it, and the loading and the export they share, are tested in
// compliance-lists.screen.test.tsx and compliance-csv-export.test.tsx.

jest.mock('@dfx.swiss/react', () => ({
  useSessionContext: () => ({ isLoggedIn: true }),
  useUserContext: () => ({ user: undefined }),
}));
jest.mock('@dfx.swiss/react-components', () => ({}));
jest.mock('src/dto/safe.dto', () => ({}));
jest.mock('src/screens/compliance-transaction-list.screen', () => ({
  __esModule: true,
  default: () => 'the old look',
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string, values: Record<string, unknown> = {}) =>
      key.replace(/{{(\w+)}}/g, (_match, name: string) => String(values[name])),
  }),
}));
jest.mock('src/hooks/guard.hook', () => ({ useComplianceGuard: () => undefined }));
const mockLayoutOptions = jest.fn();
jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: object) => mockLayoutOptions(options),
}));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
const mockReportClientError = jest.fn();
jest.mock('src/util/client-error', () => ({
  reportClientError: (...args: unknown[]) => mockReportClientError(...args),
}));
const mockGetTransactionList = jest.fn();
jest.mock('src/hooks/compliance.hook', () => ({
  useCompliance: () => ({ getTransactionList: mockGetTransactionList }),
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { Suspense } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { WalletDesignProvider } from 'src/contexts/wallet-design.context';
import ComplianceTransactionsScreen from 'src/screens/compliance-transactions.screen';

const FULL = {
  id: 1,
  type: 'BuyCrypto',
  accountId: 7,
  kycFileId: 11,
  name: 'Full Name',
  domicile: 'CH',
  created: '2024-01-10T00:00:00.000Z',
  eventDate: '2024-01-11T00:00:00.000Z',
  outputDate: '2024-01-12T00:00:00.000Z',
  assets: 'BTC',
  amountInChf: 98000.5,
  highRisk: true,
};
const BARE = { id: 2 };
const DATES = ['Created von', 'Created bis', 'Output Datum von', 'Output Datum bis'];

function Address(): JSX.Element {
  const { pathname, search } = useLocation();
  return <p data-testid="address">{`${pathname}${search}`}</p>;
}

function show(isStandalone = true, address = '/compliance/transactions?lang=de'): void {
  render(
    <MemoryRouter initialEntries={[address]}>
      <WalletDesignProvider enabled={isStandalone}>
        <Suspense fallback={null}>
          <ComplianceTransactionsScreen />
        </Suspense>
      </WalletDesignProvider>
      <Address />
    </MemoryRouter>,
  );
}

async function showList(list: unknown[] = [FULL, BARE]): Promise<void> {
  mockGetTransactionList.mockResolvedValue(list);
  await act(async () => show());
}

const button = (name: string) => screen.getByRole('button', { name });
const bodyRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
const results = () => document.querySelector('.ds-filters-results');

beforeEach(() => jest.clearAllMocks());

it.each([
  ['outside the standalone app', false, '/compliance/transactions'],
  ['in the wallet area', true, '/wallet'],
])('leaves the rendering %s to the old screen, which loads the list itself', async (_name, isStandalone, address) => {
  await act(async () => show(isStandalone, address));

  expect(await screen.findByText('the old look')).toBeInTheDocument();
  expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  expect(mockGetTransactionList).not.toHaveBeenCalled();
});

it('brings its own heading and padding, and asks for the list once', async () => {
  await showList();

  expect(mockLayoutOptions).toHaveBeenLastCalledWith({
    title: 'Transaction List',
    noMaxWidth: true,
    hasPageHeading: true,
    noPadding: true,
  });
  expect(screen.getByRole('heading', { level: 1, name: 'Transaction List' })).toBeInTheDocument();
  expect(mockGetTransactionList).toHaveBeenCalledTimes(1);
});

it('shows the twelve columns in their order, with a dash for what is missing', async () => {
  await showList();

  const table = screen.getByRole('table', { name: 'Transaction List' });
  expect(
    within(table)
      .getAllByRole('columnheader')
      .map((head) => head.textContent),
  ).toEqual([
    'Id',
    'Type',
    'AccountId',
    'KycFileId',
    'Name',
    'Domizil',
    'Created',
    'Transaktionsdatum',
    'Output Datum',
    'Assets',
    'CHF Value',
    'TMER',
  ]);
  const texts = (row: HTMLElement) =>
    within(row)
      .getAllByRole('cell')
      .map((cell) => cell.textContent);
  expect(texts(bodyRows()[0])).toEqual([
    '1',
    'BuyCrypto',
    '7',
    '11',
    'Full Name',
    'CH',
    '10.01.2024',
    '11.01.2024',
    '12.01.2024',
    'BTC',
    '98000.50',
    'Ja',
  ]);
  expect(texts(bodyRows()[1])).toEqual(['2', ...Array(10).fill('-'), 'Nein']);
});

it('opens the account by the link of a row or a press on it, and nothing from a row without an account', async () => {
  await showList();

  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(screen.getByRole('link', { name: '1' })).toHaveAttribute('href', '/compliance/user/7?lang=de');
  fireEvent.click(screen.getByText('2'));
  expect(screen.getByTestId('address')).toHaveTextContent('/compliance/transactions?lang=de');
  fireEvent.click(screen.getByText('Full Name'));
  expect(screen.getByTestId('address')).toHaveTextContent('/compliance/user/7?lang=de');
});

it('counts the entries, and hides those without a KYC file without a request', async () => {
  await showList();

  expect(results()).toHaveTextContent('2 entries');
  expect(button('Filters (4)')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Nur mit KYC-File' }));
  expect(bodyRows()).toHaveLength(1);
  expect(results()).toHaveTextContent('1 entries');
  expect(button('Filters (5)')).toBeInTheDocument();
  expect(mockGetTransactionList).toHaveBeenCalledTimes(1);
});

it('searches with its button only, and keeps the rows while it loads', async () => {
  await showList();
  DATES.forEach((label, index) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value: `2024-01-0${index + 1}` } }),
  );
  fireEvent.submit(screen.getByRole('search'));
  expect(mockGetTransactionList).toHaveBeenCalledTimes(1);

  let resolve!: (value: unknown) => void;
  mockGetTransactionList.mockReturnValueOnce(new Promise((done) => (resolve = done)));
  fireEvent.click(button('Search'));
  fireEvent.click(button('Search'));
  expect(mockGetTransactionList).toHaveBeenCalledTimes(2);
  expect(mockGetTransactionList).toHaveBeenLastCalledWith({
    createdFrom: '2024-01-01',
    createdTo: '2024-01-02',
    outputFrom: '2024-01-03',
    outputTo: '2024-01-04',
  });
  expect(button('Search')).toHaveAttribute('aria-busy', 'true');
  expect(results()).toHaveTextContent('Loading...');
  expect(screen.getByText('Full Name')).toBeInTheDocument();

  await act(async () => resolve([]));
  expect(screen.getByText('No entries found')).toBeInTheDocument();
  expect(results()).toHaveTextContent('0 entries');
  expect(button('Export CSV')).toBeDisabled();
});

it('empties the dates with Reset and asks for nothing', async () => {
  await showList();

  fireEvent.click(button('Reset'));
  DATES.forEach((label) => expect(screen.getByLabelText(label)).toHaveValue(''));
  expect(button('Filters')).toBeInTheDocument();
  expect(mockGetTransactionList).toHaveBeenCalledTimes(1);
});

it('says in the table that it loads for the first time', () => {
  mockGetTransactionList.mockReturnValue(new Promise(() => undefined));
  show();

  expect(within(screen.getByRole('table')).getByRole('status')).toHaveTextContent('Loading...');
  expect(results()).toBeEmptyDOMElement();
});

it('says in the table that it failed, reports it, and keeps the old rows after a failed search', async () => {
  mockGetTransactionList.mockRejectedValue(new Error('load failed'));
  await act(async () => show());

  const alert = within(screen.getByRole('table')).getByRole('alert');
  expect(alert).toHaveTextContent(/^Something went wrong\..*load failed$/);
  expect(screen.queryByText('No entries found')).not.toBeInTheDocument();
  expect(results()).toBeEmptyDOMElement();
  expect(mockReportClientError).toHaveBeenCalledTimes(1);

  mockGetTransactionList.mockResolvedValueOnce([FULL]);
  await act(async () => fireEvent.click(button('Search')));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  await act(async () => fireEvent.click(button('Search')));
  expect(screen.getByRole('alert')).toBeInTheDocument();
  expect(screen.getByText('Full Name')).toBeInTheDocument();
  expect(results()).toHaveTextContent('1 entries');
});

it('exports the entries with the button in the header', async () => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: () => 'blob:csv' });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => undefined });
  const download = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  await showList();

  fireEvent.click(screen.getByTitle('Export CSV'));
  expect(download).toHaveBeenCalledTimes(1);
  download.mockRestore();
});
