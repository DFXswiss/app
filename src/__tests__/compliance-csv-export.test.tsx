// The compliance lists export names and other free text that customers chose. A cell must reach the
// file as text: an embedded quote must not end the cell early, and a leading = + - @ must not turn it
// into a formula once the file is opened in a spreadsheet.
//
// SEC-073 does not reproduce on the CSV exports of the compliance lists: they build their own
// text/csv blob from list rows, hand it to a download link and revoke it at once. No customer file
// bytes and no customer-declared type reach a blob: URL, and the URL is never opened or rendered.

const mockGetKycFileList = jest.fn();
const mockGetTransactionList = jest.fn();
const mockNavigate = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  useSessionContext: () => ({ isLoggedIn: true }),
  Utils: {},
}));

jest.mock('@dfx.swiss/react-components', () => ({
  DfxIcon: () => null,
  IconColor: { BLUE: 'blue' },
  IconSize: { SM: 'sm', MD: 'md' },
  IconVariant: { INFO: 'info', ARROW_DOWN: 'arrow-down', SEARCH: 'search', FILE: 'file' },
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: () => <div data-testid="loading-spinner" />,
  StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, key: string) => key }),
}));
jest.mock('src/hooks/compliance.hook', () => ({
  useCompliance: () => ({
    getKycFileList: mockGetKycFileList,
    getTransactionList: mockGetTransactionList,
    downloadUserFiles: jest.fn(),
    checkUserFiles: jest.fn(),
  }),
}));
jest.mock('src/hooks/guard.hook', () => ({ useComplianceGuard: () => undefined }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ComplianceKycFilesDetailsScreen from 'src/screens/compliance-kyc-files-details.screen';
import ComplianceKycFilesScreen from 'src/screens/compliance-kyc-files.screen';
import ComplianceTransactionListScreen from 'src/screens/compliance-transaction-list.screen';

describe('compliance CSV exports', () => {
  const FORMULA = '=HYPERLINK("http://example.com","x")';
  const QUOTED = 'Mc"Q", "=1+1';

  const BlobOrig = global.Blob;
  let exported: string[];

  beforeEach(() => {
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

    mockGetKycFileList.mockResolvedValue([
      { id: 1, kycFileId: 11, amlAccountType: 'Natural', verifiedName: FORMULA },
      { id: 2, kycFileId: 12, amlAccountType: 'Natural', verifiedName: QUOTED },
    ]);
    mockGetTransactionList.mockResolvedValue([
      { id: 1, type: 'BuyCrypto', accountId: 1, kycFileId: 11, name: FORMULA, amountInChf: -5 },
      { id: 2, type: 'BuyCrypto', accountId: 2, kycFileId: 12, name: QUOTED, amountInChf: 10 },
    ]);
  });

  afterEach(() => {
    global.Blob = BlobOrig;
    jest.restoreAllMocks();
  });

  async function exportFrom(screenElement: JSX.Element): Promise<string> {
    render(screenElement);
    const button = await screen.findByTitle('Export CSV');
    await waitFor(() => expect(button).not.toBeDisabled());
    fireEvent.click(button);
    expect(exported).toHaveLength(1);
    return exported[0];
  }

  it.each([
    ['KYC file list', <ComplianceKycFilesScreen key="list" />],
    ['KYC file details', <ComplianceKycFilesDetailsScreen key="details" />],
    ['transaction list', <ComplianceTransactionListScreen key="tx" />],
  ])('%s: writes free text as a text cell, never as a formula', async (_name, element) => {
    const csv = await exportFrom(element);

    expect(csv).toContain('"\'=HYPERLINK(""http://example.com"",""x"")"');
    expect(csv).toContain('"Mc""Q"", ""=1+1"');
    expect(csv).not.toContain(',"=');
  });

  it('keeps a negative amount numeric', async () => {
    const csv = await exportFrom(<ComplianceTransactionListScreen />);

    expect(csv).toContain('"-5.00"');
  });
});

describe('compliance CSV exports (SEC-073)', () => {
  const SCRIPT_NAME = '<svg onload=alert(document.domain)>';

  const blobs = new Map<string, Blob>();
  const revoked: string[] = [];
  const originalOpen = window.open;
  let open: jest.Mock;
  let anchorClicks: HTMLAnchorElement[];
  let clickSpy: jest.SpyInstance;

  beforeEach(() => {
    blobs.clear();
    revoked.length = 0;
    anchorClicks = [];
    open = jest.fn();
    window.open = open;
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: (blob: Blob) => {
        const url = `blob:${blobs.size + 1}`;
        blobs.set(url, blob);
        return url;
      },
    });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: (url: string) => revoked.push(url) });
    clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      anchorClicks.push(this);
    });
    mockGetKycFileList.mockResolvedValue([
      { id: 7, kycFileId: 3, amlAccountType: 'Personal', verifiedName: SCRIPT_NAME, amlListAddedDate: '2026-01-01' },
    ]);
    mockGetTransactionList.mockResolvedValue([
      { id: 9, type: 'BuyCrypto', accountId: 7, kycFileId: 3, name: SCRIPT_NAME },
    ]);
  });

  afterEach(() => {
    clickSpy.mockRestore();
    window.open = originalOpen;
  });

  it.each([
    ['KYC file list', () => <ComplianceKycFilesScreen />, /^kyc-files-\d{4}-\d{2}-\d{2}\.csv$/],
    ['KYC file details', () => <ComplianceKycFilesDetailsScreen />, /^kyc-files-details-\d{4}-\d{2}-\d{2}\.csv$/],
    ['transaction list', () => <ComplianceTransactionListScreen />, /^transaction-list-\d{4}-\d{2}-\d{2}\.csv$/],
  ])('%s exports a text/csv download that is never opened', async (_name, renderScreen, fileName) => {
    render(renderScreen());
    const exportButton = await screen.findByTitle('Export CSV');
    await waitFor(() => expect(exportButton).toBeEnabled());

    fireEvent.click(exportButton);

    expect(anchorClicks).toHaveLength(1);
    const [anchor] = anchorClicks;
    expect(anchor.download).toMatch(fileName);
    expect(blobs.get(anchor.href)?.type).toBe('text/csv;charset=utf-8');
    expect(revoked).toEqual([anchor.href]);
    expect(open).not.toHaveBeenCalled();
    expect(document.querySelector(`[src="${anchor.href}"]`)).toBeNull();
  });
});
