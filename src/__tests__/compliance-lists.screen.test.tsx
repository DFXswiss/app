// Unit tests of the three compliance list screens whose CSV export goes through the shared cell
// escaper: loading, errors, filters, row actions and the export of entries with and without data.
// They do not claim to cover the website function; its real test is in e2e-stack/specs/compliance.spec.ts.

let mockLoggedIn = true;
jest.mock('@dfx.swiss/react', () => ({ useSessionContext: () => ({ isLoggedIn: mockLoggedIn }) }));
jest.mock('@dfx.swiss/react-components', () => ({
  DfxIcon: () => null,
  IconColor: { BLUE: 'blue' },
  IconSize: { MD: 'md', SM: 'sm' },
  IconVariant: { INFO: 'info', ARROW_DOWN: 'arrow-down', SEARCH: 'search', FILE: 'file' },
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: () => <div>loading</div>,
  StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
jest.mock('src/components/error-hint', () => ({ ErrorHint: ({ message }: { message: string }) => <p>{message}</p> }));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));
jest.mock('src/hooks/guard.hook', () => ({ useComplianceGuard: () => undefined }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));
const mockNavigate = jest.fn();
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

const mockGetKycFileList = jest.fn();
const mockGetTransactionList = jest.fn();
const mockDownloadUserFiles = jest.fn();
const mockCheckUserFiles = jest.fn();
jest.mock('src/hooks/compliance.hook', () => ({
  useCompliance: () => ({
    getKycFileList: mockGetKycFileList,
    getTransactionList: mockGetTransactionList,
    downloadUserFiles: mockDownloadUserFiles,
    checkUserFiles: mockCheckUserFiles,
  }),
}));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ComplianceKycFilesDetailsScreen from 'src/screens/compliance-kyc-files-details.screen';
import ComplianceKycFilesScreen from 'src/screens/compliance-kyc-files.screen';
import ComplianceTransactionListScreen from 'src/screens/compliance-transaction-list.screen';

const FULL_FILE = {
  id: 1,
  kycFileId: 11,
  amlAccountType: 'Sitzgesellschaft',
  verifiedName: 'Full Name',
  country: { name: 'Switzerland' },
  allBeneficialOwnersDomicile: 'Liechtenstein',
  amlListAddedDate: '2024-01-10T00:00:00.000Z',
  amlListExpiredDate: '2024-06-01T00:00:00.000Z',
  newOpeningInAuditPeriod: true,
  highRisk: true,
  pep: true,
  complexOrgStructure: true,
  totalVolumeChfAuditPeriod: 10,
  totalCustodyBalanceChfAuditPeriod: 5,
};
const BARE_FILE = { id: 2, kycFileId: 12 };
const OLD_FILE = { id: 3, kycFileId: 13, amlListAddedDate: '2023-01-01T00:00:00.000Z' };

let exported: string[];
const BlobOrig = global.Blob;

beforeEach(() => {
  jest.clearAllMocks();
  mockLoggedIn = true;
  exported = [];
  global.Blob = class extends BlobOrig {
    constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
      exported.push((parts ?? []).join(''));
      super(parts, options);
    }
  } as typeof Blob;
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: () => 'blob:csv' });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => undefined });
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
});

afterEach(() => {
  global.Blob = BlobOrig;
  jest.restoreAllMocks();
});

function rows(): HTMLElement[] {
  return screen.getAllByRole('row').slice(1);
}

describe('ComplianceKycFilesScreen', () => {
  it('waits for the session before it loads', () => {
    mockLoggedIn = false;
    render(<ComplianceKycFilesScreen />);

    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(mockGetKycFileList).not.toHaveBeenCalled();
  });

  it('shows a load error', async () => {
    mockGetKycFileList.mockRejectedValue(new Error('load failed'));
    render(<ComplianceKycFilesScreen />);

    expect(await screen.findByText('load failed')).toBeInTheDocument();
  });

  it('lists the files, opens a user and the details, and exports them', async () => {
    mockGetKycFileList.mockResolvedValue([FULL_FILE, BARE_FILE]);
    render(<ComplianceKycFilesScreen />);

    expect(await screen.findByText('Full Name')).toBeInTheDocument();
    expect(within(rows()[1]).getAllByText('-')).toHaveLength(2);

    fireEvent.click(screen.getByText('Full Name'));
    expect(mockNavigate).toHaveBeenCalledWith('compliance/user/1');

    fireEvent.click(screen.getByTitle('Details'));
    expect(mockNavigate).toHaveBeenCalledWith('compliance/kyc-files/details');

    fireEvent.click(screen.getByTitle('Export CSV'));
    expect(exported).toEqual([
      '"KycFileId","AccountId","Type","Name"\n"11","1","Sitzgesellschaft","Full Name"\n"12","2","",""',
    ]);
  });

  it('says so when there are no files', async () => {
    mockGetKycFileList.mockResolvedValue([]);
    render(<ComplianceKycFilesScreen />);

    expect(await screen.findByText('No entries found')).toBeInTheDocument();
    expect(screen.getByTitle('Export CSV')).toBeDisabled();
  });
});

describe('ComplianceKycFilesDetailsScreen', () => {
  async function renderDetails(files: unknown[] = [FULL_FILE, BARE_FILE, OLD_FILE]): Promise<void> {
    mockGetKycFileList.mockResolvedValue(files);
    render(<ComplianceKycFilesDetailsScreen />);
    await screen.findByText('Full Name');
  }

  function setDate(index: number, value: string): void {
    const inputs = document.querySelectorAll('input[type="date"]');
    fireEvent.change(inputs[index], { target: { value } });
  }

  it('waits for the session before it loads', () => {
    mockLoggedIn = false;
    render(<ComplianceKycFilesDetailsScreen />);

    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(mockGetKycFileList).not.toHaveBeenCalled();
  });

  it('shows a load error', async () => {
    mockGetKycFileList.mockRejectedValue(new Error('load failed'));
    render(<ComplianceKycFilesDetailsScreen />);

    expect(await screen.findByText('load failed')).toBeInTheDocument();
  });

  it('shows every column, with placeholders for missing values', async () => {
    await renderDetails();

    const full = within(rows()[0]);
    expect(full.getByText('closed')).toBeInTheDocument();
    expect(full.getByText('Switzerland')).toBeInTheDocument();
    expect(full.getByText('Liechtenstein')).toBeInTheDocument();
    expect(full.getAllByText('Ja')).toHaveLength(5);
    expect(full.getByText('10.00')).toBeInTheDocument();
    expect(full.getByText('5.00')).toBeInTheDocument();

    const bare = within(rows()[1]);
    expect(bare.getByText('open')).toBeInTheDocument();
    expect(bare.getAllByText('Nein')).toHaveLength(5);
    expect(bare.getAllByText('-')).toHaveLength(8);
  });

  it('filters by status and opening date, and resets the filters', async () => {
    await renderDetails();

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'closed' } });
    expect(rows()).toHaveLength(1);
    expect(screen.getByText('Full Name')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'open' } });
    expect(rows()).toHaveLength(2);

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'all' } });
    setDate(0, '2024-01-01');
    expect(rows()).toHaveLength(1);
    expect(screen.getByText('Full Name')).toBeInTheDocument();

    setDate(0, '');
    setDate(1, '2023-06-01');
    expect(rows()).toHaveLength(1);
    expect(within(rows()[0]).getByText('13')).toBeInTheDocument();

    setDate(1, '2022-01-01');
    expect(screen.getByText('No entries found')).toBeInTheDocument();
    expect(screen.getByTitle('Export CSV')).toBeDisabled();

    fireEvent.click(screen.getByText('Reset'));
    expect(rows()).toHaveLength(3);
  });

  it('opens a user from its row', async () => {
    await renderDetails();

    fireEvent.click(screen.getByText('Full Name'));
    expect(mockNavigate).toHaveBeenCalledWith('compliance/user/1');
  });

  it('checks the files of the filtered entries', async () => {
    mockCheckUserFiles.mockResolvedValue(undefined);
    await renderDetails();

    await act(async () => fireEvent.click(screen.getByTitle('Check Filtered Files (3)')));
    expect(mockCheckUserFiles).toHaveBeenCalledWith([1, 2, 3]);
  });

  it.each([
    [new Error('check failed'), 'check failed'],
    ['nope', 'Check files failed'],
  ])('shows a failed check of the filtered files (%p)', async (failure, message) => {
    mockCheckUserFiles.mockRejectedValue(failure);
    await renderDetails();

    fireEvent.click(screen.getByTitle('Check Filtered Files (3)'));
    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it('checks and downloads the files of one entry without opening it', async () => {
    mockCheckUserFiles.mockResolvedValue(undefined);
    mockDownloadUserFiles.mockResolvedValue(undefined);
    await renderDetails();

    await act(async () => fireEvent.click(within(rows()[0]).getByTitle('Check Files')));
    await act(async () => fireEvent.click(within(rows()[0]).getByTitle('Download Files')));
    expect(mockCheckUserFiles).toHaveBeenCalledWith([1]);
    expect(mockDownloadUserFiles).toHaveBeenCalledWith([1]);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it.each([
    ['Check Files', mockCheckUserFiles, new Error('check failed'), 'check failed'],
    ['Check Files', mockCheckUserFiles, 'nope', 'Check files failed'],
    ['Download Files', mockDownloadUserFiles, new Error('download failed'), 'download failed'],
    ['Download Files', mockDownloadUserFiles, 'nope', 'Download failed'],
  ])('shows a failed %s of one entry', async (title, action, failure, message) => {
    action.mockRejectedValue(failure);
    await renderDetails();

    fireEvent.click(within(rows()[0]).getByTitle(title));
    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it('exports the filtered entries with placeholders for missing values', async () => {
    await renderDetails([FULL_FILE, BARE_FILE]);

    fireEvent.click(screen.getByTitle('Export CSV'));

    const [header, full, bare] = exported[0].split('\n');
    expect(header.startsWith('"KycFileId","AccountId","Type","Name","Status"')).toBe(true);
    expect(full).toContain('"11","1","Sitzgesellschaft","Full Name","closed","Switzerland","Liechtenstein","Ja"');
    expect(full).toContain('"Ja","Ja","Ja","Ja","10.00","5.00"');
    expect(bare).toBe('"12","2","","","open","","","Nein","-","-","Nein","Nein","Nein","Nein","-","-"');
  });
});

describe('ComplianceTransactionListScreen', () => {
  const FULL_TX = {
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
    amountInChf: 1234.5,
    highRisk: true,
  };
  const BARE_TX = { id: 2 };
  const ZERO_FILE_TX = { id: 3, kycFileId: 0, name: 'No File' };

  async function renderList(list: unknown[] = [FULL_TX, BARE_TX, ZERO_FILE_TX]): Promise<void> {
    mockGetTransactionList.mockResolvedValue(list);
    render(<ComplianceTransactionListScreen />);
    await waitFor(() => expect(screen.getByText('Search')).toBeInTheDocument());
  }

  it('waits for the session before it loads', () => {
    mockLoggedIn = false;
    render(<ComplianceTransactionListScreen />);

    expect(mockGetTransactionList).not.toHaveBeenCalled();
    expect(screen.getByText('loading')).toBeInTheDocument();
  });

  it('shows a load error', async () => {
    mockGetTransactionList.mockRejectedValue(new Error('load failed'));
    render(<ComplianceTransactionListScreen />);

    expect(await screen.findByText('load failed')).toBeInTheDocument();
  });

  it('shows every column, with placeholders for missing values', async () => {
    await renderList();

    const full = within(rows()[0]);
    expect(full.getByText('BuyCrypto')).toBeInTheDocument();
    expect(full.getByText('1234.50')).toBeInTheDocument();
    expect(full.getByText('Ja')).toBeInTheDocument();

    const bare = within(rows()[1]);
    expect(bare.getAllByText('-')).toHaveLength(10);
    expect(bare.getByText('Nein')).toBeInTheDocument();
  });

  it('opens a user only from a row with an account', async () => {
    await renderList();

    fireEvent.click(screen.getByText('Full Name'));
    expect(mockNavigate).toHaveBeenCalledWith('compliance/user/7');

    mockNavigate.mockClear();
    fireEvent.click(within(rows()[1]).getByText('2'));
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('shows only entries with a KYC file when asked', async () => {
    await renderList();

    fireEvent.click(screen.getByRole('checkbox'));
    expect(rows()).toHaveLength(1);
    expect(screen.getByText('Full Name')).toBeInTheDocument();
  });

  it('searches with the chosen dates, also with none after a reset', async () => {
    await renderList();
    const dates = document.querySelectorAll('input[type="date"]');
    ['2024-01-01', '2024-01-31', '2024-02-01', '2024-02-29'].forEach((value, i) =>
      fireEvent.change(dates[i], { target: { value } }),
    );

    let resolve!: (value: unknown) => void;
    mockGetTransactionList.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    fireEvent.click(screen.getByText('Search'));
    expect(mockGetTransactionList).toHaveBeenLastCalledWith({
      createdFrom: '2024-01-01',
      createdTo: '2024-01-31',
      outputFrom: '2024-02-01',
      outputTo: '2024-02-29',
    });
    // A search over loaded data keeps the table and shows that it is loading.
    expect(screen.getByText('Loading...')).toBeDisabled();
    expect(screen.getByText('Full Name')).toBeInTheDocument();
    await act(async () => resolve([]));
    expect(screen.getByText('No entries found')).toBeInTheDocument();
    expect(screen.getByTitle('Export CSV')).toBeDisabled();

    fireEvent.click(screen.getByText('Reset'));
    fireEvent.click(screen.getByText('Search'));
    expect(mockGetTransactionList).toHaveBeenLastCalledWith({
      createdFrom: undefined,
      createdTo: undefined,
      outputFrom: undefined,
      outputTo: undefined,
    });
    await waitFor(() => expect(screen.getByText('Search')).toBeInTheDocument());
  });

  it('exports the entries with placeholders for missing values', async () => {
    await renderList([FULL_TX, BARE_TX]);

    fireEvent.click(screen.getByTitle('Export CSV'));

    const [, full, bare] = exported[0].split('\n');
    expect(full).toContain('"1","BuyCrypto","7","11","Full Name","CH"');
    expect(full).toContain('"BTC","1234.50","Ja"');
    expect(bare).toBe('"2","","","","","","-","-","-","","-","Nein"');
  });
});
