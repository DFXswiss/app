// The compliance lists export names and other free text that customers chose. A cell must reach the
// file as text: an embedded quote must not end the cell early, and a leading = + - @ must not turn it
// into a formula once the file is opened in a spreadsheet.

jest.mock('@dfx.swiss/react', () => ({ useSessionContext: () => ({ isLoggedIn: true }) }));
jest.mock('@dfx.swiss/react-components', () => ({
  DfxIcon: () => null,
  IconColor: { BLUE: 'blue' },
  IconSize: { MD: 'md' },
  IconVariant: { INFO: 'info', ARROW_DOWN: 'arrow-down', SEARCH: 'search' },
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
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));

const FORMULA = '=HYPERLINK("http://example.com","x")';
const QUOTED = 'Mc"Q", "=1+1';

const mockGetKycFileList = jest.fn();
const mockGetTransactionList = jest.fn();
jest.mock('src/hooks/compliance.hook', () => ({
  useCompliance: () => ({
    getKycFileList: mockGetKycFileList,
    getTransactionList: mockGetTransactionList,
    downloadUserFiles: jest.fn(),
    checkUserFiles: jest.fn(),
  }),
}));

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ComplianceKycFilesDetailsScreen from 'src/screens/compliance-kyc-files-details.screen';
import ComplianceKycFilesScreen from 'src/screens/compliance-kyc-files.screen';
import ComplianceTransactionListScreen from 'src/screens/compliance-transaction-list.screen';

describe('compliance CSV exports', () => {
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
