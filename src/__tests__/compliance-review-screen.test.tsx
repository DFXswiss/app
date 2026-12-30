jest.mock('@dfx.swiss/react', () => ({
  KycStatus: { CHECK: 'Check', COMPLETED: 'Completed' },
  CheckStatus: { PENDING: 'Pending' },
  AmlReason: { MANUAL_CHECK: 'ManualCheck', NA: 'Na' },
}));

import { AmlReason, CheckStatus, KycStatus } from '@dfx.swiss/react';
import type { JSX } from 'react';
import { act, fireEvent, render, RenderResult, screen, waitFor } from '@testing-library/react';
import { ComplianceReviewFreigabeSaveParams } from 'src/components/compliance/freigabe-panel';
import { type RejectionReason, reviewTabs } from 'src/components/compliance/compliance-review-configs';
import {
  AmlDecision,
  BankDataInfo,
  ComplianceUserData,
  KycFile,
  KycStepInfo,
  TransactionInfo,
  UserDataDetail,
} from 'src/hooks/compliance.hook';
import { saveBufferedFile as mockSaveBufferedFile } from 'src/util/utils';
import type { ReviewLogRecord } from 'src/util/review-log';

type SaveHandler = (
  stepId: number,
  status: string,
  clerk: string,
  description: string,
  comment?: string,
  result?: string,
  review?: ReviewLogRecord,
) => Promise<void>;

interface HeaderProps {
  userData: UserDataDetail;
  onSetKycStatusCheck: () => Promise<void>;
}

interface ReviewProps {
  step?: KycStepInfo;
  kycSteps: KycStepInfo[];
  files: KycFile[];
  readOnlyResult?: boolean;
  rejectionReasons: RejectionReason[];
  reasonRequired?: boolean;
  declaredAccountType?: string;
  isSaving: boolean;
  onOpenFile: (file: KycFile) => Promise<void>;
  onSave: SaveHandler;
}

interface FreigabeProps {
  kycFiles: KycFile[];
  onOpenFile: (file: KycFile) => Promise<void>;
  onSave: (params: ComplianceReviewFreigabeSaveParams) => Promise<void>;
}

interface BankProps {
  onApprove: (bankDataId: number) => Promise<void>;
  onReject: (bankDataId: number) => Promise<void>;
  onReReview: (bankDataId: number) => Promise<void>;
  isSaving: boolean;
}

interface AmlProps {
  onUpdate: (tx: TransactionInfo, decision: AmlDecision, logClerk?: string) => Promise<boolean>;
  onReset: (tx: TransactionInfo, note: string, logClerk?: string) => Promise<boolean>;
  onRefUserKycCleared?: () => Promise<void>;
  onScorechainCleared?: () => Promise<void>;
}

const PDF = Array.from(Buffer.from('%PDF-1.7\n'));
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10];
const SVG_WITH_SCRIPT = Array.from(
  Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(document.domain)</script></svg>'),
);

interface PreviewProps {
  preview?: { url?: string; contentType: string; name: string; uid?: string };
  onClose: () => void;
  onDownload: () => Promise<void>;
}

interface LayoutOptions {
  onBack: () => void;
}

let mockRouteId: string | undefined = '42';
let mockTabParam: string | null = null;
let mockStepParam: string | null = null;
let capturePanelCreate = false;

function mockRecording<P>(renderPanel: (props: P) => JSX.Element): (props: P) => JSX.Element {
  const panel = (props: P) => renderPanel(props);
  return Object.assign(panel, { recordProps: true as const });
}

function mockCallRecordingPanel(type: unknown, props: unknown): void {
  if (!capturePanelCreate || props == null || typeof type !== 'function') return;
  if (!(type as { recordProps?: boolean }).recordProps) return;
  (type as (nextProps: object) => unknown)(props as object);
}

interface JsxDevRuntime {
  jsxDEV: (
    type: unknown,
    props: unknown,
    key: unknown,
    isStaticChildren: boolean,
    source: unknown,
    self: unknown,
  ) => unknown;
}
let mockHeaderProps: HeaderProps | undefined;
let mockReviewProps: ReviewProps | undefined;
let mockStammdatenProps: ReviewProps | undefined;
let mockIdentProps: ReviewProps | undefined;
let mockFreigabeProps: FreigabeProps | undefined;
let mockBankProps: BankProps | undefined;
let mockAmlProps: AmlProps | undefined;
let mockPreviewProps: PreviewProps | undefined;
let mockLayoutOptions: LayoutOptions | undefined;
const mockHeaderHistory: HeaderProps[] = [];
const mockReviewHistory: ReviewProps[] = [];
const mockStammdatenHistory: ReviewProps[] = [];
const mockIdentHistory: ReviewProps[] = [];
const mockFreigabeHistory: FreigabeProps[] = [];
const mockBankHistory: BankProps[] = [];
const mockAmlHistory: AmlProps[] = [];

const mockNavigate = jest.fn();
const mockSplitDrag = jest.fn();
const mockGetUserData = jest.fn();
const mockSetKycStatusCheck = jest.fn();
const mockUpdateKycStep = jest.fn();
const mockUpdateUserData = jest.fn();
const mockUpdateBankData = jest.fn();
const mockUpdateBuyCrypto = jest.fn();
const mockUpdateBuyFiat = jest.fn();
const mockResetBuyCryptoReviewAml = jest.fn();
const mockResetBuyFiatAml = jest.fn();
const mockGenerateOnboardingPdf = jest.fn();
const mockCreateKycLog = jest.fn();
const mockGetKycFile = jest.fn();
const mockCreateObjectURL = jest.fn(() => 'blob:preview');
const mockRevokeObjectURL = jest.fn();

jest.mock('react/jsx-dev-runtime', () => {
  const actual = jest.requireActual('react/jsx-dev-runtime') as JsxDevRuntime;
  return {
    ...actual,
    jsxDEV: (
      type: unknown,
      props: unknown,
      key: unknown,
      isStaticChildren: boolean,
      source: unknown,
      self: unknown,
    ) => {
      mockCallRecordingPanel(type, props);
      return actual.jsxDEV(type, props, key, isStaticChildren, source, self);
    },
  };
});

jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useParams: () => ({ id: mockRouteId }),
  useSearchParams: () => [
    new URLSearchParams({
      ...(mockTabParam ? { tab: mockTabParam } : {}),
      ...(mockStepParam != null ? { step: mockStepParam } : {}),
    }),
    jest.fn(),
  ],
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'LG' },
  StyledLoadingSpinner: () => <div>loading</div>,
}));

jest.mock('src/hooks/guard.hook', () => ({ useComplianceGuard: jest.fn() }));
jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: LayoutOptions) => {
    mockLayoutOptions = options;
  },
}));
jest.mock('src/hooks/split-pane.hook', () => ({
  useSplitPane: () => ({ containerRef: { current: null }, splitPercent: 60, handleSplitDrag: mockSplitDrag }),
}));
jest.mock('src/hooks/compliance.hook', () => ({
  useCompliance: () => ({
    getUserData: mockGetUserData,
    setKycStatusCheck: mockSetKycStatusCheck,
    updateKycStep: mockUpdateKycStep,
    updateUserData: mockUpdateUserData,
    updateBankData: mockUpdateBankData,
    updateBuyCrypto: mockUpdateBuyCrypto,
    updateBuyFiat: mockUpdateBuyFiat,
    resetBuyCryptoReviewAml: mockResetBuyCryptoReviewAml,
    resetBuyFiatAml: mockResetBuyFiatAml,
    generateOnboardingPdf: mockGenerateOnboardingPdf,
    createKycLog: mockCreateKycLog,
    getKycFile: mockGetKycFile,
  }),
}));

jest.mock('src/util/utils', () => ({ saveBufferedFile: jest.fn() }));
jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div>error:{message}</div>,
}));
jest.mock('src/components/compliance/compliance-review-header', () => ({
  ComplianceReviewHeader: mockRecording((props: HeaderProps) => {
    mockHeaderProps = props;
    mockHeaderHistory.push(props);
    return (
      <div>
        <span>account-{props.userData.id}</span>
        <button type="button" onClick={() => void props.onSetKycStatusCheck()}>
          set-status
        </button>
      </div>
    );
  }),
}));
jest.mock('src/components/compliance/compliance-review-panel', () => ({
  ComplianceReviewPanel: mockRecording((props: ReviewProps) => {
    mockReviewProps = props;
    mockReviewHistory.push(props);
    return (
      <div>
        <button type="button" onClick={() => void props.onOpenFile(mockFile())}>
          review-open
        </button>
        <button type="button" onClick={() => void props.onSave(7, 'Completed', 'Clerk', 'Review')}>
          review-save
        </button>
      </div>
    );
  }),
}));
jest.mock('src/components/compliance/freigabe-panel', () => ({
  ComplianceReviewFreigabePanel: mockRecording((props: FreigabeProps) => {
    mockFreigabeProps = props;
    mockFreigabeHistory.push(props);
    return (
      <div>
        <button type="button" onClick={() => void props.onOpenFile(mockFile())}>
          freigabe-open
        </button>
        <button type="button" onClick={() => void props.onSave({ stepId: 8, status: 'Completed' })}>
          freigabe-save
        </button>
      </div>
    );
  }),
}));
jest.mock('src/components/compliance/stammdaten-panel', () => ({
  StammdatenPanel: mockRecording((props: ReviewProps) => {
    mockStammdatenProps = props;
    mockStammdatenHistory.push(props);
    return (
      <div>
        <button type="button" onClick={() => void props.onOpenFile(mockFile())}>
          stammdaten-open
        </button>
        <button type="button" onClick={() => void props.onSave(9, 'Completed', 'Clerk', 'Stammdaten')}>
          stammdaten-save
        </button>
      </div>
    );
  }),
}));
jest.mock('src/components/compliance/ident-panel', () => ({
  IdentPanel: mockRecording((props: ReviewProps) => {
    mockIdentProps = props;
    mockIdentHistory.push(props);
    return (
      <div>
        <button type="button" onClick={() => void props.onOpenFile(mockFile())}>
          ident-open
        </button>
        <button type="button" onClick={() => void props.onSave(10, 'Completed', 'Clerk', 'Ident')}>
          ident-save
        </button>
      </div>
    );
  }),
}));
jest.mock('src/components/compliance/bank-data-panel', () => ({
  BankDataReviewPanel: mockRecording((props: BankProps) => {
    mockBankProps = props;
    mockBankHistory.push(props);
    return (
      <div>
        <button type="button" onClick={() => void props.onApprove(11)}>
          bank-approve
        </button>
        <button type="button" onClick={() => void props.onReject(11)}>
          bank-reject
        </button>
      </div>
    );
  }),
}));
jest.mock('src/components/compliance/aml-check-panel', () => ({
  AmlCheckPendingPanel: mockRecording((props: AmlProps) => {
    mockAmlProps = props;
    mockAmlHistory.push(props);
    return (
      <div>
        <button type="button" onClick={() => void props.onUpdate(mockTransaction(), mockDecision())}>
          aml-update
        </button>
        <button type="button" onClick={() => void props.onReset(mockTransaction(), 'checked')}>
          aml-reset
        </button>
        <button type="button" onClick={() => void props.onRefUserKycCleared?.()}>
          ref-reload
        </button>
        <button type="button" onClick={() => void props.onScorechainCleared?.()}>
          scorechain-reload
        </button>
      </div>
    );
  }),
}));
jest.mock('src/components/compliance/file-preview-panel', () => ({
  FilePreviewPanel: (props: PreviewProps) => {
    mockPreviewProps = props;
    return (
      <div>
        <span>{props.preview?.name ?? 'no-preview'}</span>
        <button type="button" onClick={props.onClose}>
          preview-close
        </button>
        <button type="button" onClick={() => void props.onDownload()}>
          preview-download
        </button>
      </div>
    );
  },
}));

import ComplianceReviewScreen from 'src/screens/compliance-review.screen';

function mockStep(name: string, status = 'Pending', sequenceNumber = 1, result?: string): KycStepInfo {
  return { id: sequenceNumber, name, status, sequenceNumber, result, created: '2026-01-01' };
}

function mockFile(overrides: Partial<KycFile> = {}): KycFile {
  return {
    id: 1,
    uid: 'file-1',
    name: 'document.pdf',
    type: 'ResidencePermit',
    protected: false,
    valid: true,
    ...overrides,
  };
}

function mockTransaction(overrides: Partial<TransactionInfo> = {}): TransactionInfo {
  return {
    id: 1,
    uid: 'tx-1',
    buyCryptoId: 12,
    type: 'Buy',
    sourceType: 'BuyCrypto',
    amlCheck: CheckStatus.PENDING,
    amlReason: AmlReason.MANUAL_CHECK,
    isCompleted: false,
    created: '2026-01-01',
    ...overrides,
  };
}

function mockDecision(overrides: Partial<AmlDecision> = {}): AmlDecision {
  return { amlCheck: 'Fail', amlReason: 'NA', note: 'checked', ...overrides };
}

function mockBank(status?: string): BankDataInfo {
  return {
    id: 1,
    iban: 'CH9300762011623852957',
    name: 'Test',
    status,
    approved: false,
    active: true,
    created: '2026-01-01',
  };
}

function mockData(
  options: {
    accountType?: string;
    kycStatus?: string;
    kycSteps?: KycStepInfo[];
    kycFiles?: KycFile[];
    bankDatas?: BankDataInfo[];
    transactions?: TransactionInfo[];
  } = {},
): ComplianceUserData {
  const kycStatus = 'kycStatus' in options ? options.kycStatus : KycStatus.COMPLETED;
  const userData: UserDataDetail = { id: 42, kycStatus };
  if (!('accountType' in options)) userData.accountType = 'Personal';
  else if (options.accountType !== undefined) userData.accountType = options.accountType;

  const data: ComplianceUserData = {
    userData,
    kycSteps: options.kycSteps ?? [],
    bankDatas: options.bankDatas ?? [],
    transactions: options.transactions ?? [],
    bankTxs: [],
    cryptoInputs: [],
    users: [],
    buyRoutes: [],
    sellRoutes: [],
    swapRoutes: [],
    virtualIbans: [],
    refRewards: [],
    notifications: [],
    notes: [],
    permissions: {
      viewKycFiles: true,
      viewKycLogs: true,
      viewIpLogs: true,
      viewSupportIssues: true,
      canRequestLimit: true,
      canPerformTransactionActions: true,
      viewRecommendation: true,
    },
  };
  if (!('kycFiles' in options) || options.kycFiles !== undefined) data.kycFiles = options.kycFiles ?? [];
  return data;
}

async function renderLoaded(data: ComplianceUserData = mockData()): Promise<RenderResult> {
  mockGetUserData.mockResolvedValue(data);
  const result = render(<ComplianceReviewScreen />);
  await screen.findByText('account-42');
  return result;
}

async function invoke(operation: () => Promise<unknown>): Promise<void> {
  await act(async () => {
    await operation();
  });
}

// the props the AML panel got last
function amlProps(): AmlProps {
  if (!mockAmlProps) throw new Error('the AML panel is not shown');
  return mockAmlProps;
}

// what an AML action resolves to: whether the API saved it
async function outcomeOf(operation: () => Promise<boolean>): Promise<boolean | undefined> {
  let saved: boolean | undefined;
  await act(async () => {
    saved = await operation();
  });
  return saved;
}

function tab(label: string): HTMLButtonElement {
  return screen.getByRole('button', { name: new RegExp(`^${label}`) }) as HTMLButtonElement;
}

function expectError(message: string): void {
  expect(screen.getByText(`error:${message}`)).toBeInTheDocument();
}

beforeAll(() => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: mockCreateObjectURL });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: mockRevokeObjectURL });
});

beforeEach(() => {
  jest.clearAllMocks();
  mockCreateObjectURL.mockImplementation(() => 'blob:preview');
  mockRouteId = '42';
  mockTabParam = null;
  mockStepParam = null;
  capturePanelCreate = false;
  mockHeaderProps = undefined;
  mockReviewProps = undefined;
  mockStammdatenProps = undefined;
  mockIdentProps = undefined;
  mockFreigabeProps = undefined;
  mockBankProps = undefined;
  mockAmlProps = undefined;
  mockPreviewProps = undefined;
  mockLayoutOptions = undefined;
  mockHeaderHistory.length = 0;
  mockReviewHistory.length = 0;
  mockStammdatenHistory.length = 0;
  mockIdentHistory.length = 0;
  mockFreigabeHistory.length = 0;
  mockBankHistory.length = 0;
  mockAmlHistory.length = 0;
  mockSetKycStatusCheck.mockResolvedValue(undefined);
  mockUpdateKycStep.mockResolvedValue(undefined);
  mockUpdateUserData.mockResolvedValue(undefined);
  mockUpdateBankData.mockResolvedValue(undefined);
  mockUpdateBuyCrypto.mockResolvedValue(undefined);
  mockUpdateBuyFiat.mockResolvedValue(undefined);
  mockResetBuyCryptoReviewAml.mockResolvedValue(undefined);
  mockResetBuyFiatAml.mockResolvedValue(undefined);
  mockGenerateOnboardingPdf.mockResolvedValue({ pdfData: btoa('%PDF-1.7'), fileName: 'onboarding.pdf' });
  mockCreateKycLog.mockResolvedValue(undefined);
  mockGetKycFile.mockResolvedValue({ content: { type: 'Buffer', data: PDF }, contentType: 'application/pdf' });
});

describe('loading and routing', () => {
  it('handles a missing id, load failures, empty data, navigation and split dragging', async () => {
    mockRouteId = undefined;
    render(<ComplianceReviewScreen />);
    expect(await screen.findByText('error:No ID provided')).toBeInTheDocument();

    mockRouteId = '42';
    mockGetUserData.mockRejectedValueOnce(new Error('load failed'));
    const failed = render(<ComplianceReviewScreen />);
    expect(await screen.findByText('error:load failed')).toBeInTheDocument();
    failed.unmount();

    mockGetUserData.mockRejectedValueOnce('load failed');
    const unknown = render(<ComplianceReviewScreen />);
    expect(await screen.findByText('error:Unknown error')).toBeInTheDocument();
    unknown.unmount();

    mockGetUserData.mockResolvedValueOnce(undefined);
    const empty = render(<ComplianceReviewScreen />);
    expect(await screen.findByText('error:No data')).toBeInTheDocument();
    empty.unmount();

    await renderLoaded();
    act(() => mockLayoutOptions?.onBack());
    expect(mockNavigate).toHaveBeenCalledWith('/compliance');
    const splitter = document.querySelector('.cursor-col-resize');
    expect(splitter).not.toBeNull();
    fireEvent.mouseDown(splitter as Element);
    expect(mockSplitDrag).toHaveBeenCalled();
  });

  it('ignores a stale success and keeps loading until the current route resolves', async () => {
    let resolveOld: ((data: ComplianceUserData) => void) | undefined;
    let resolveNew: ((data: ComplianceUserData) => void) | undefined;
    mockGetUserData
      .mockImplementationOnce(() => new Promise<ComplianceUserData>((resolve) => (resolveOld = resolve)))
      .mockImplementationOnce(() => new Promise<ComplianceUserData>((resolve) => (resolveNew = resolve)));
    const view = render(<ComplianceReviewScreen />);
    await waitFor(() => expect(mockGetUserData).toHaveBeenCalledWith(42));

    mockRouteId = '43';
    view.rerender(<ComplianceReviewScreen />);
    await waitFor(() => expect(mockGetUserData).toHaveBeenCalledWith(43));
    await act(async () => resolveOld?.(mockData()));
    expect(screen.getByText('loading')).toBeInTheDocument();

    await act(async () => resolveNew?.({ ...mockData(), userData: { ...mockData().userData, id: 43 } }));
    expect(await screen.findByText('account-43')).toBeInTheDocument();
  });

  it('ignores a stale rejection without clearing the current loading state', async () => {
    let rejectOld: ((reason: unknown) => void) | undefined;
    let resolveNew: ((data: ComplianceUserData) => void) | undefined;
    mockGetUserData
      .mockImplementationOnce(() => new Promise<ComplianceUserData>((_, reject) => (rejectOld = reject)))
      .mockImplementationOnce(() => new Promise<ComplianceUserData>((resolve) => (resolveNew = resolve)));
    const view = render(<ComplianceReviewScreen />);
    await waitFor(() => expect(mockGetUserData).toHaveBeenCalledWith(42));

    mockRouteId = '43';
    view.rerender(<ComplianceReviewScreen />);
    await waitFor(() => expect(mockGetUserData).toHaveBeenCalledWith(43));
    await act(async () => rejectOld?.(new Error('stale')));
    expect(screen.getByText('loading')).toBeInTheDocument();

    await act(async () => resolveNew?.({ ...mockData(), userData: { ...mockData().userData, id: 43 } }));
    expect(await screen.findByText('account-43')).toBeInTheDocument();
  });
});

describe('file preview', () => {
  it('opens, downloads, closes and revokes a valid file preview', async () => {
    const view = await renderLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'Nationalität' }));
    await invoke(() => mockReviewProps?.onOpenFile(mockFile()) ?? Promise.resolve());
    expect(mockGetKycFile).toHaveBeenCalledWith('file-1', 'View');
    expect(mockCreateObjectURL).toHaveBeenCalled();
    expect(screen.getByText('document.pdf')).toBeInTheDocument();

    await invoke(() => mockPreviewProps?.onDownload() ?? Promise.resolve());
    expect(mockGetKycFile).toHaveBeenLastCalledWith('file-1', 'Download');
    expect(mockSaveBufferedFile).toHaveBeenCalledWith({ type: 'Buffer', data: PDF }, 'application/pdf', 'document.pdf');
    view.unmount();
    expect(mockRevokeObjectURL).toHaveBeenCalledWith('blob:preview');
  });

  describe('SEC-073: customer file content decides the preview, not the declared type', () => {
    // Compared by type: a failing diff of jsdom Blob objects crashes Jest's matcher output
    function createdBlobTypes(): string[] {
      return (mockCreateObjectURL.mock.calls as unknown as [Blob][]).map(([blob]) => blob.type);
    }

    it.each(['image/svg+xml', 'image/png', 'application/pdf', 'text/html', ''])(
      'creates no blob URL for an SVG with script declared as "%s"',
      async (contentType) => {
        const view = await renderLoaded();
        fireEvent.click(screen.getByRole('button', { name: 'Nationalität' }));
        mockGetKycFile.mockResolvedValueOnce({ content: { type: 'Buffer', data: SVG_WITH_SCRIPT }, contentType });

        await invoke(() => mockReviewProps?.onOpenFile(mockFile({ name: 'ausweis.svg' })) ?? Promise.resolve());

        expect(createdBlobTypes()).toEqual([]);
        expect(mockPreviewProps?.preview).toEqual({
          url: undefined,
          contentType: 'application/octet-stream',
          name: 'ausweis.svg',
          uid: 'file-1',
        });
        view.unmount();
        expect(mockRevokeObjectURL).not.toHaveBeenCalled();
      },
    );

    it('downloads an SVG through a second API fetch instead of showing it', async () => {
      await renderLoaded();
      fireEvent.click(screen.getByRole('button', { name: 'Nationalität' }));
      const svg = { content: { type: 'Buffer', data: SVG_WITH_SCRIPT }, contentType: 'image/svg+xml' };
      mockGetKycFile.mockResolvedValueOnce(svg).mockResolvedValueOnce(svg);

      await invoke(() => mockReviewProps?.onOpenFile(mockFile({ name: 'ausweis.svg' })) ?? Promise.resolve());
      await invoke(() => mockPreviewProps?.onDownload() ?? Promise.resolve());

      expect(mockGetKycFile).toHaveBeenLastCalledWith('file-1', 'Download');
      expect(mockSaveBufferedFile).toHaveBeenCalledWith(svg.content, 'image/svg+xml', 'ausweis.svg');
    });

    it('shows a real JPEG with its sniffed type even when the declared type is SVG', async () => {
      await renderLoaded();
      fireEvent.click(screen.getByRole('button', { name: 'Nationalität' }));
      mockGetKycFile.mockResolvedValueOnce({ content: { type: 'Buffer', data: JPEG }, contentType: 'image/svg+xml' });

      await invoke(() => mockReviewProps?.onOpenFile(mockFile({ name: 'ausweis.jpg' })) ?? Promise.resolve());

      expect(createdBlobTypes()).toEqual(['image/jpeg']);
      expect(mockPreviewProps?.preview).toMatchObject({ url: 'blob:preview', contentType: 'image/jpeg' });
    });

    it('does not show a generated onboarding document that is not a PDF', async () => {
      mockTabParam = 'freigabe';
      mockGenerateOnboardingPdf.mockResolvedValueOnce({ pdfData: btoa('<svg><script/></svg>'), fileName: 'x.pdf' });
      await renderLoaded();

      await invoke(
        () =>
          mockFreigabeProps?.onSave({
            stepId: 8,
            status: 'Completed',
            pdfData: { finalDecision: 'Pass', processedBy: 'Clerk' },
          }) ?? Promise.resolve(),
      );

      expect(createdBlobTypes()).toEqual([]);
      expect(mockPreviewProps?.preview).toEqual({
        url: undefined,
        contentType: 'application/octet-stream',
        name: 'x.pdf',
      });
    });
  });

  it.each([
    ['missing content', { content: undefined, contentType: 'application/pdf' }],
    ['wrong content type', { content: { type: 'String', data: [1] }, contentType: 'application/pdf' }],
    ['non-array data', { content: { type: 'Buffer', data: 'bad' }, contentType: 'application/pdf' }],
  ])('rejects %s while opening', async (_name, response) => {
    await renderLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'Nationalität' }));
    mockGetKycFile.mockResolvedValueOnce(response);
    await invoke(() => mockReviewProps?.onOpenFile(mockFile()) ?? Promise.resolve());
    expectError('Invalid file type');
  });

  it.each([
    ['an Error', new Error('open failed'), 'open failed'],
    ['a non-Error', 'open failed', 'Error loading file'],
  ])('handles %s while opening', async (_name, reason, message) => {
    await renderLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'Nationalität' }));
    mockGetKycFile.mockRejectedValueOnce(reason);
    await invoke(() => mockReviewProps?.onOpenFile(mockFile()) ?? Promise.resolve());
    expectError(message);
  });

  it.each([
    ['missing content', { content: undefined, contentType: 'application/pdf' }],
    ['wrong content type', { content: { type: 'String', data: [1] }, contentType: 'application/pdf' }],
    ['non-array data', { content: { type: 'Buffer', data: 'bad' }, contentType: 'application/pdf' }],
  ])('rejects %s while downloading', async (_name, response) => {
    await renderLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'Nationalität' }));
    await invoke(() => mockReviewProps?.onOpenFile(mockFile()) ?? Promise.resolve());
    mockGetKycFile.mockResolvedValueOnce(response);
    await invoke(() => mockPreviewProps?.onDownload() ?? Promise.resolve());
    expectError('Invalid file type');
  });

  it.each([
    ['an Error', new Error('download failed'), 'download failed'],
    ['a non-Error', 'download failed', 'Error downloading file'],
  ])('handles %s while downloading', async (_name, reason, message) => {
    await renderLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'Nationalität' }));
    await invoke(() => mockReviewProps?.onOpenFile(mockFile()) ?? Promise.resolve());
    mockGetKycFile.mockRejectedValueOnce(reason);
    await invoke(() => mockPreviewProps?.onDownload() ?? Promise.resolve());
    expectError(message);
  });
});

// One customer's KYC file must never be shown, downloaded or reported under another customer's account
describe('file preview across an account change', () => {
  type Deferred = { resolve: (value: unknown) => void; reject: (reason: unknown) => void };

  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  async function openAccount43(view: RenderResult): Promise<void> {
    mockRouteId = '43';
    mockGetUserData.mockResolvedValueOnce({ ...mockData(), userData: { ...mockData().userData, id: 43 } });
    view.rerender(<ComplianceReviewScreen />);
    expect(await screen.findByText('account-43')).toBeInTheDocument();
  }

  function errorShown(): boolean {
    return screen.queryByText(/^error:/) !== null;
  }

  it('keeps the file opened last when an earlier file answer of the same account arrives later', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'Nationalität' }));
    const older = deferred<unknown>();
    mockGetKycFile
      .mockReturnValueOnce(older.promise)
      .mockResolvedValueOnce({ content: { type: 'Buffer', data: JPEG } });
    const olderOpening = mockReviewProps?.onOpenFile(mockFile({ uid: 'file-old', name: 'old.pdf' }));
    await invoke(
      () => mockReviewProps?.onOpenFile(mockFile({ uid: 'file-new', name: 'new.jpg' })) ?? Promise.resolve(),
    );

    await act(async () => {
      older.resolve({ content: { type: 'Buffer', data: PDF } });
      await olderOpening;
    });

    expect(mockPreviewProps?.preview).toMatchObject({ name: 'new.jpg', uid: 'file-new', contentType: 'image/jpeg' });
    expect(mockCreateObjectURL).toHaveBeenCalledTimes(1);
  });

  it('drops an earlier file error after a newer file of the same account opened', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'Nationalität' }));
    const older = deferred<unknown>();
    mockGetKycFile.mockReturnValueOnce(older.promise);
    const olderOpening = mockReviewProps?.onOpenFile(mockFile({ uid: 'file-old', name: 'old.pdf' }));
    await invoke(
      () => mockReviewProps?.onOpenFile(mockFile({ uid: 'file-new', name: 'new.pdf' })) ?? Promise.resolve(),
    );

    await act(async () => {
      older.reject(new Error('open failed'));
      await olderOpening;
    });

    expect(mockPreviewProps?.preview?.name).toBe('new.pdf');
    expect(errorShown()).toBe(false);
  });

  it('drops an earlier download answer after a newer file of the same account opened', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'Nationalität' }));
    await invoke(
      () => mockReviewProps?.onOpenFile(mockFile({ uid: 'file-old', name: 'old.pdf' })) ?? Promise.resolve(),
    );
    const download = deferred<unknown>();
    mockGetKycFile.mockReturnValueOnce(download.promise);
    const downloading = mockPreviewProps?.onDownload();
    await invoke(
      () => mockReviewProps?.onOpenFile(mockFile({ uid: 'file-new', name: 'new.pdf' })) ?? Promise.resolve(),
    );

    await act(async () => {
      download.reject(new Error('download failed'));
      await downloading;
    });

    expect(mockPreviewProps?.preview?.name).toBe('new.pdf');
    expect(errorShown()).toBe(false);
    expect(mockSaveBufferedFile).not.toHaveBeenCalled();
  });

  it('closes and revokes the open file when another account is opened', async () => {
    const view = await renderLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'Nationalität' }));
    await invoke(() => mockReviewProps?.onOpenFile(mockFile()) ?? Promise.resolve());
    expect(mockPreviewProps?.preview?.name).toBe('document.pdf');

    await openAccount43(view);

    expect(mockPreviewProps?.preview).toBeUndefined();
    expect(mockRevokeObjectURL).toHaveBeenCalledWith('blob:preview');
  });

  it.each([
    ['a late file', (file: Deferred) => file.resolve({ content: { type: 'Buffer', data: PDF } })],
    ['a late file error', (file: Deferred) => file.reject(new Error('open failed'))],
  ])('drops %s of the previous account', async (_name, settle) => {
    const view = await renderLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'Nationalität' }));
    const file = deferred<unknown>();
    mockGetKycFile.mockReturnValueOnce(file.promise);
    const opening = mockReviewProps?.onOpenFile(mockFile());

    await openAccount43(view);
    await act(async () => {
      settle(file);
      await opening;
    });

    expect(mockPreviewProps?.preview).toBeUndefined();
    expect(mockCreateObjectURL).not.toHaveBeenCalled();
    expect(errorShown()).toBe(false);
  });

  it.each([
    [
      'a late download',
      (file: Deferred) => file.resolve({ content: { type: 'Buffer', data: PDF }, contentType: 'application/pdf' }),
    ],
    ['a late download error', (file: Deferred) => file.reject(new Error('download failed'))],
  ])('drops %s of the previous account', async (_name, settle) => {
    const view = await renderLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'Nationalität' }));
    await invoke(() => mockReviewProps?.onOpenFile(mockFile()) ?? Promise.resolve());
    const file = deferred<unknown>();
    mockGetKycFile.mockReturnValueOnce(file.promise);
    const downloading = mockPreviewProps?.onDownload();

    await openAccount43(view);
    await act(async () => {
      settle(file);
      await downloading;
    });

    expect(mockSaveBufferedFile).not.toHaveBeenCalled();
    expect(errorShown()).toBe(false);
  });

  it('does not show the onboarding PDF of the previous account', async () => {
    mockTabParam = 'freigabe';
    const view = await renderLoaded();
    const pdf = deferred<{ pdfData: string; fileName: string }>();
    mockGenerateOnboardingPdf.mockReturnValueOnce(pdf.promise);
    let saving: Promise<void> | undefined;
    act(() => {
      saving = mockFreigabeProps?.onSave({
        stepId: 8,
        status: 'Completed',
        pdfData: { finalDecision: 'Pass', processedBy: 'Clerk' },
      });
    });
    await waitFor(() => expect(mockGenerateOnboardingPdf).toHaveBeenCalled());

    await openAccount43(view);
    await act(async () => {
      pdf.resolve({ pdfData: btoa('%PDF-1.7'), fileName: 'onboarding.pdf' });
      await saving;
    });

    expect(mockPreviewProps?.preview).toBeUndefined();
    expect(mockCreateObjectURL).not.toHaveBeenCalled();
  });
});

describe('save handlers', () => {
  it('saves a basic Freigabe step', async () => {
    mockTabParam = 'freigabe';
    await renderLoaded();
    await invoke(() => mockFreigabeProps?.onSave({ stepId: 8, status: 'Completed' }) ?? Promise.resolve());
    expect(mockUpdateKycStep).toHaveBeenCalledWith(8, {
      status: 'Completed',
      result: undefined,
      comment: undefined,
    });
    expect(mockUpdateUserData).not.toHaveBeenCalled();
    expect(mockCreateKycLog).not.toHaveBeenCalled();
  });

  it('updates non-null user data, logs the clerk and creates a PDF preview without a downloadable uid', async () => {
    mockTabParam = 'freigabe';
    await renderLoaded();
    const params: ComplianceReviewFreigabeSaveParams = {
      stepId: 8,
      status: 'Completed',
      userDataUpdate: { depositLimit: null, highRisk: false, moderator: 'Clerk' },
      pdfData: { finalDecision: 'Pass', processedBy: 'Clerk' },
    };
    await invoke(() => mockFreigabeProps?.onSave(params) ?? Promise.resolve());
    expect(mockUpdateUserData).toHaveBeenCalledWith(42, params.userDataUpdate);
    expect(mockCreateKycLog).toHaveBeenCalledWith(42, expect.not.stringContaining('depositLimit'));
    expect(mockCreateKycLog).toHaveBeenCalledWith(42, expect.stringContaining('DfxApproval'));
    expect(mockGenerateOnboardingPdf).toHaveBeenCalledWith(42, params.pdfData);
    expect(screen.getByText('onboarding.pdf')).toBeInTheDocument();

    mockGetKycFile.mockClear();
    await invoke(() => mockPreviewProps?.onDownload() ?? Promise.resolve());
    expect(mockGetKycFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'preview-close' }));
    expect(screen.getByText('no-preview')).toBeInTheDocument();
  });

  it('continues reloading when PDF generation fails', async () => {
    mockTabParam = 'freigabe';
    await renderLoaded();
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockGenerateOnboardingPdf.mockRejectedValueOnce(new Error('pdf failed'));
    await invoke(
      () =>
        mockFreigabeProps?.onSave({
          stepId: 8,
          status: 'Completed',
          pdfData: { finalDecision: 'Pass', processedBy: 'Clerk' },
        }) ?? Promise.resolve(),
    );
    expect(errorSpy).toHaveBeenCalledWith('Failed to generate PDF:', expect.any(Error));
    expect(mockGetUserData).toHaveBeenCalledTimes(2);
    errorSpy.mockRestore();
  });

  it.each([
    ['an Error', new Error('save failed'), 'save failed'],
    ['a non-Error', 'save failed', 'Error saving'],
  ])('handles %s from the outer Freigabe save', async (_name, reason, message) => {
    mockTabParam = 'freigabe';
    await renderLoaded();
    mockUpdateKycStep.mockRejectedValueOnce(reason);
    await invoke(() => mockFreigabeProps?.onSave({ stepId: 8, status: 'Failed' }) ?? Promise.resolve());
    expectError(message);
  });

  it('saves a default review tab and filters its files', async () => {
    mockTabParam = 'residencePermit';
    await renderLoaded(mockData({ kycFiles: [mockFile(), mockFile({ id: 2, uid: 'other', type: 'Identification' })] }));
    expect(mockReviewProps?.files).toEqual([expect.objectContaining({ uid: 'file-1' })]);
    await invoke(() => mockReviewProps?.onSave(7, 'Completed', 'Clerk', 'Residence', 'ok', '{}') ?? Promise.resolve());
    expect(mockUpdateKycStep).toHaveBeenCalledWith(7, { status: 'Completed', comment: 'ok', result: '{}' });
    expect(mockCreateKycLog).toHaveBeenCalled();
  });

  it.each([
    ['without a step', []],
    ['without a result', [mockStep('OperationalActivity')]],
    ['with a non-operational result', [mockStep('OperationalActivity', 'Pending', 1, '{"isOperational":false}')]],
    ['with invalid JSON', [mockStep('OperationalActivity', 'Pending', 1, '{')]],
  ])('saves operational activity %s without writing the AML account type', async (_name, kycSteps) => {
    mockTabParam = 'operationalActivity';
    await renderLoaded(mockData({ accountType: 'Organization', kycSteps }));
    await invoke(() => mockReviewProps?.onSave(7, 'Completed', 'Clerk', 'Operational') ?? Promise.resolve());
    expect(mockUpdateUserData).not.toHaveBeenCalled();
  });

  it('writes the derived AML account type from the latest operational step', async () => {
    mockTabParam = 'operationalActivity';
    await renderLoaded(
      mockData({
        accountType: 'Organization',
        kycSteps: [
          mockStep('OperationalActivity', 'Pending', 1, '{"isOperational":false}'),
          mockStep('OperationalActivity', 'Pending', 2, '{"isOperational":true}'),
        ],
      }),
    );
    await invoke(() => mockReviewProps?.onSave(7, 'Completed', 'Clerk', 'Operational') ?? Promise.resolve());
    expect(mockUpdateUserData).toHaveBeenCalledWith(42, { amlAccountType: 'operativ tätige Gesellschaft' });
    expect(mockCreateKycLog).toHaveBeenCalledWith(42, expect.stringContaining('amlAccountType'));
  });

  it('does not write an AML account type when the operational step sits on a non-organization account', async () => {
    mockTabParam = 'operationalActivity';
    await renderLoaded(
      mockData({
        accountType: undefined,
        kycSteps: [mockStep('OperationalActivity', 'Pending', 1, '{"isOperational":true}')],
      }),
    );
    await invoke(() => mockReviewProps?.onSave(7, 'Failed', 'Clerk', 'Operational') ?? Promise.resolve());
    expect(mockUpdateKycStep).toHaveBeenCalled();
    expect(mockUpdateUserData).not.toHaveBeenCalled();
    expect(mockCreateKycLog).toHaveBeenCalledWith(42, expect.not.stringContaining('amlAccountType'));
  });

  it.each([
    ['an Error', new Error('review failed'), 'review failed'],
    ['a non-Error', 'review failed', 'Error saving'],
  ])('handles %s from a review save', async (_name, reason, message) => {
    mockTabParam = 'nationalityData';
    await renderLoaded();
    mockUpdateKycStep.mockRejectedValueOnce(reason);
    const loads = mockGetUserData.mock.calls.length;
    await invoke(() => mockReviewProps?.onSave(7, 'Failed', 'Clerk', 'Review') ?? Promise.resolve());
    expectError(message);
    // nothing was saved: no log, no reload, the panel keeps the clerk's decision
    expect(mockCreateKycLog).not.toHaveBeenCalled();
    expect(mockGetUserData).toHaveBeenCalledTimes(loads);
  });

  // The step update answers without a body: the screen reads the step back before it writes the KYC log entry, so the
  // panel shows the stored step and offers no second decision, and the error says what is missing.
  it('reads the step back before the log and names the missing log entry when the KYC log fails', async () => {
    mockTabParam = 'nationalityData';
    await renderLoaded(mockData({ kycSteps: [mockStep('NationalityData', 'ManualReview', 7)] }));
    const loads = mockGetUserData.mock.calls.length;
    mockCreateKycLog.mockRejectedValueOnce(new Error('Internal server error'));
    mockGetUserData.mockResolvedValueOnce(mockData({ kycSteps: [mockStep('NationalityData', 'Failed', 7)] }));

    await invoke(() => mockReviewProps?.onSave(7, 'Failed', 'Clerk', 'Review') ?? Promise.resolve());

    expect(mockUpdateKycStep).toHaveBeenCalledTimes(1);
    expect(mockGetUserData).toHaveBeenCalledTimes(loads + 1);
    expect(mockUpdateKycStep.mock.invocationCallOrder[0]).toBeLessThan(mockGetUserData.mock.invocationCallOrder[loads]);
    expect(mockGetUserData.mock.invocationCallOrder[loads]).toBeLessThan(mockCreateKycLog.mock.invocationCallOrder[0]);
    expect(mockCreateKycLog).toHaveBeenCalledWith(
      42,
      'Services - Review; Editor: Clerk; result: kycStep-status-Failed',
    );
    expectError('The decision was saved, but the KYC log entry failed: Internal server error');
    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Failed' }));
    expect(mockReviewProps?.isSaving).toBe(false);
  });

  it('names the failed read-back next to the missing log entry', async () => {
    mockTabParam = 'nationalityData';
    await renderLoaded(mockData({ kycSteps: [mockStep('NationalityData', 'ManualReview', 7)] }));
    mockCreateKycLog.mockRejectedValueOnce('log refused');
    mockGetUserData.mockRejectedValueOnce(new Error('load failed'));

    await invoke(() => mockReviewProps?.onSave(7, 'Completed', 'Clerk', 'Review') ?? Promise.resolve());

    expectError(
      'The decision Completed was sent, but the stored status could not be read back: load failed. ' +
        'In addition, the KYC log entry failed: Error saving',
    );
    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Unconfirmed' }));
  });

  it('reads the step back when the AML account type fails after the step update', async () => {
    mockTabParam = 'operationalActivity';
    await renderLoaded(
      mockData({
        accountType: 'Organization',
        kycSteps: [mockStep('OperationalActivity', 'ManualReview', 7, '{"isOperational":true}')],
      }),
    );
    const loads = mockGetUserData.mock.calls.length;
    mockUpdateUserData.mockRejectedValueOnce(new Error('userData refused'));
    mockGetUserData.mockResolvedValueOnce(
      mockData({
        accountType: 'Organization',
        kycSteps: [mockStep('OperationalActivity', 'Completed', 7, '{"isOperational":true}')],
      }),
    );

    await invoke(() => mockReviewProps?.onSave(7, 'Completed', 'Clerk', 'Operational') ?? Promise.resolve());

    expect(mockCreateKycLog).not.toHaveBeenCalled();
    expect(mockGetUserData).toHaveBeenCalledTimes(loads + 1);
    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Completed' }));
    expectError(
      'The decision was saved, but the AML account type could not be set and no KYC log entry was written: userData refused',
    );
  });

  it('names a non-Error from the AML account type and the stored status next to each other', async () => {
    mockTabParam = 'operationalActivity';
    await renderLoaded(
      mockData({
        accountType: 'Organization',
        kycSteps: [mockStep('OperationalActivity', 'ManualReview', 7, '{"isOperational":true}')],
      }),
    );
    mockUpdateUserData.mockRejectedValueOnce('userData refused');

    await invoke(() => mockReviewProps?.onSave(7, 'Completed', 'Clerk', 'Operational') ?? Promise.resolve());

    expect(mockCreateKycLog).not.toHaveBeenCalled();
    expectError(
      'The decision Completed was sent, but the API stored the step as ManualReview. In addition, the AML account ' +
        'type could not be set and no KYC log entry was written: Error saving',
    );
  });

  // The API can store another status than the one sent: an accepted step can stay in ManualReview.
  it('records and shows the status the API stored and the status asked for when they differ', async () => {
    mockTabParam = 'nationalityData';
    await renderLoaded(mockData({ kycSteps: [mockStep('NationalityData', 'ManualReview', 7)] }));
    mockGetUserData.mockResolvedValueOnce(
      mockData({ kycSteps: [{ ...mockStep('NationalityData', 'ManualReview', 7), comment: 'OrganizationMissing' }] }),
    );

    await invoke(() => mockReviewProps?.onSave(7, 'Completed', 'Clerk', 'Review') ?? Promise.resolve());

    expect(mockCreateKycLog.mock.calls).toEqual([
      [42, 'Services - Review; Editor: Clerk; result: kycStep-status-ManualReview, kycStep-requestedStatus-Completed'],
    ]);
    expect(mockReviewProps?.step).toEqual(
      expect.objectContaining({ status: 'ManualReview', comment: 'OrganizationMissing' }),
    );
    expectError('The decision Completed was sent, but the API stored the step as ManualReview');
    expect(screen.queryByText(/The decision was saved/)).not.toBeInTheDocument();
  });

  it('records and shows the step as unconfirmed when the read-back fails', async () => {
    mockTabParam = 'nationalityData';
    await renderLoaded(
      mockData({ kycSteps: [mockStep('NationalityData', 'ManualReview', 7), mockStep('Ident', 'ManualReview', 3)] }),
    );
    mockGetUserData.mockRejectedValueOnce(new Error('load failed'));

    await invoke(() => mockReviewProps?.onSave(7, 'Completed', 'Clerk', 'Review') ?? Promise.resolve());

    expect(mockCreateKycLog.mock.calls).toEqual([
      [42, 'Services - Review; Editor: Clerk; result: kycStep-status-Unconfirmed, kycStep-requestedStatus-Completed'],
    ]);
    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Unconfirmed' }));
    // only the step of the decision is marked
    expect(mockReviewProps?.kycSteps).toEqual([
      expect.objectContaining({ id: 7, status: 'Unconfirmed' }),
      expect.objectContaining({ id: 3, status: 'ManualReview' }),
    ]);
    expectError('The decision Completed was sent, but the stored status could not be read back: load failed');
    expect(screen.queryByText(/The decision was saved/)).not.toBeInTheDocument();
    expect(mockReviewProps?.isSaving).toBe(false);
  });

  it('shows the stored step again once a later load reads it', async () => {
    mockTabParam = 'amlPending';
    await renderLoaded(mockData({ kycSteps: [mockStep('NationalityData', 'ManualReview', 7)] }));
    const reload = mockAmlProps?.onRefUserKycCleared as () => Promise<void>;
    fireEvent.click(tab('Nationalität'));
    mockGetUserData.mockRejectedValueOnce(new Error('load failed'));
    await invoke(() => mockReviewProps?.onSave(7, 'Completed', 'Clerk', 'Review') ?? Promise.resolve());
    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Unconfirmed' }));

    mockGetUserData.mockResolvedValueOnce(mockData({ kycSteps: [mockStep('NationalityData', 'Completed', 7)] }));
    await invoke(reload);

    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Completed' }));
  });

  it('records a step the read-back does not hold as unconfirmed and shows the account as it was read', async () => {
    mockTabParam = 'nationalityData';
    await renderLoaded(mockData({ kycSteps: [mockStep('NationalityData', 'ManualReview', 7)] }));
    mockGetUserData.mockResolvedValueOnce(mockData({ kycSteps: [] }));

    await invoke(() => mockReviewProps?.onSave(7, 'Failed', 'Clerk', 'Review') ?? Promise.resolve());

    expect(mockCreateKycLog).toHaveBeenCalledWith(
      42,
      'Services - Review; Editor: Clerk; result: kycStep-status-Unconfirmed, kycStep-requestedStatus-Failed',
    );
    expect(mockReviewProps?.step).toBeUndefined();
    expectError('The decision Failed was sent, but the stored status could not be read back');
  });
});

// A review save answered after the clerk opened another account must not reload or show its error on that account; the
// writes for the account it was made on still complete.
describe('review save across an account change', () => {
  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  async function openAccount43(view: RenderResult): Promise<void> {
    mockRouteId = '43';
    mockGetUserData.mockResolvedValueOnce({ ...mockData(), userData: { ...mockData().userData, id: 43 } });
    view.rerender(<ComplianceReviewScreen />);
    expect(await screen.findByText('account-43')).toBeInTheDocument();
  }

  function errorShown(): boolean {
    return screen.queryByText(/^error:/) !== null;
  }

  // back to the account the decision was made on (A → B → A)
  async function openAccount42Again(view: RenderResult): Promise<void> {
    await openAccount43(view);
    mockRouteId = '42';
    mockGetUserData.mockResolvedValueOnce(mockData({ kycSteps: [mockStep('NationalityData', 'ManualReview', 7)] }));
    view.rerender(<ComplianceReviewScreen />);
    expect(await screen.findByText('account-42')).toBeInTheDocument();
  }

  type PendingLoad = { resolve: (data: ComplianceUserData) => void; reject: (reason: unknown) => void };

  function undecided(): ComplianceUserData {
    return mockData({ kycSteps: [mockStep('NationalityData', 'ManualReview', 7)] });
  }

  async function renderReview(): Promise<RenderResult> {
    mockTabParam = 'nationalityData';
    return renderLoaded(undecided());
  }

  function startSave(): Promise<void> {
    let saving!: Promise<void>;
    act(() => {
      saving = mockReviewProps?.onSave(7, 'Failed', 'Clerk', 'Review') ?? Promise.resolve();
    });
    return saving;
  }

  it('shows no error and reloads nothing on the new account when the KYC log fails after the switch', async () => {
    const view = await renderReview();
    const log = deferred<void>();
    mockCreateKycLog.mockReturnValueOnce(log.promise);
    const saving = startSave();
    await waitFor(() => expect(mockCreateKycLog).toHaveBeenCalledWith(42, expect.any(String)));

    await openAccount43(view);
    const loads = mockGetUserData.mock.calls.length;
    await act(async () => {
      log.reject(new Error('Internal server error'));
      await saving;
    });

    expect(mockGetUserData).toHaveBeenCalledTimes(loads);
    expect(errorShown()).toBe(false);
    expect(screen.getByText('account-43')).toBeInTheDocument();
    expect(mockReviewProps?.isSaving).toBe(false);
  });

  it('shows no error on the new account when the step update fails after the switch', async () => {
    const view = await renderReview();
    const update = deferred<void>();
    mockUpdateKycStep.mockReturnValueOnce(update.promise);
    const saving = startSave();
    await waitFor(() => expect(mockUpdateKycStep).toHaveBeenCalled());

    await openAccount43(view);
    const loads = mockGetUserData.mock.calls.length;
    await act(async () => {
      update.reject(new Error('review failed'));
      await saving;
    });

    expect(mockCreateKycLog).not.toHaveBeenCalled();
    expect(mockGetUserData).toHaveBeenCalledTimes(loads);
    expect(errorShown()).toBe(false);
  });

  // The log of the account left needs the stored status: the screen reads that account once, shows it nowhere and
  // loads nothing for the account now open.
  it.each([
    [
      'answers',
      (read: PendingLoad) => read.resolve(mockData({ kycSteps: [mockStep('NationalityData', 'Failed', 7)] })),
      'kycStep-status-Failed',
    ],
    [
      'fails',
      (read: PendingLoad) => read.reject(new Error('load failed')),
      'kycStep-status-Unconfirmed, kycStep-requestedStatus-Failed',
    ],
  ])(
    'writes the log of the account left and shows nothing of it when the step update resolves after the switch and the read-back %s',
    async (_name, settleRead, logged) => {
      const view = await renderReview();
      const update = deferred<void>();
      mockUpdateKycStep.mockReturnValueOnce(update.promise);
      const saving = startSave();
      await waitFor(() => expect(mockUpdateKycStep).toHaveBeenCalled());

      await openAccount43(view);
      const loads = mockGetUserData.mock.calls.length;
      const read = deferred<ComplianceUserData>();
      mockGetUserData.mockReturnValueOnce(read.promise);
      await act(async () => {
        update.resolve();
      });
      await waitFor(() => expect(mockGetUserData).toHaveBeenCalledTimes(loads + 1));
      expect(mockGetUserData).toHaveBeenLastCalledWith(42);
      expect(mockCreateKycLog).not.toHaveBeenCalled();

      await act(async () => {
        settleRead(read);
        await saving;
      });

      expect(mockCreateKycLog.mock.calls).toEqual([[42, `Services - Review; Editor: Clerk; result: ${logged}`]]);
      expect(mockGetUserData).toHaveBeenCalledTimes(loads + 1);
      expect(screen.getByText('account-43')).toBeInTheDocument();
      expect(errorShown()).toBe(false);
      expect(mockReviewProps?.isSaving).toBe(false);
    },
  );

  it('shows no error on the new account when the clerk switches during the read-back and the KYC log fails', async () => {
    const view = await renderReview();
    const loads = mockGetUserData.mock.calls.length;
    mockCreateKycLog.mockRejectedValueOnce(new Error('Internal server error'));
    const reload = deferred<ComplianceUserData>();
    mockGetUserData.mockReturnValueOnce(reload.promise);
    const saving = startSave();
    await waitFor(() => expect(mockGetUserData).toHaveBeenCalledTimes(loads + 1));

    await openAccount43(view);
    await act(async () => {
      reload.resolve(mockData({ kycSteps: [mockStep('NationalityData', 'Failed', 7)] }));
      await saving;
    });

    expect(mockCreateKycLog).toHaveBeenCalledWith(
      42,
      'Services - Review; Editor: Clerk; result: kycStep-status-Failed',
    );
    expect(screen.getByText('account-43')).toBeInTheDocument();
    expect(errorShown()).toBe(false);
  });

  // A is open again and may show the step undecided (its load can answer before the step update commits): the save
  // reloads A, as decideBankData does, but shows no error after the switch
  it('reloads A when the step update resolves after A -> B -> A', async () => {
    const view = await renderReview();
    const update = deferred<void>();
    mockUpdateKycStep.mockReturnValueOnce(update.promise);
    const saving = startSave();
    await waitFor(() => expect(mockUpdateKycStep).toHaveBeenCalled());

    await openAccount42Again(view);
    const loads = mockGetUserData.mock.calls.length;
    await act(async () => {
      update.resolve();
      await saving;
    });

    expect(mockCreateKycLog).toHaveBeenCalledWith(42, expect.any(String));
    expect(mockGetUserData).toHaveBeenCalledTimes(loads + 1);
    expect(mockGetUserData).toHaveBeenLastCalledWith(42);
    expect(errorShown()).toBe(false);
    expect(mockReviewProps?.isSaving).toBe(false);
  });

  // Two loads of A run at once after A -> B -> A: the one started by the return to A and the save's reload. Only the
  // newest applies its answer, so the older one, answering last, neither shows the step undecided nor its error.
  it.each([
    ['answers', (load: PendingLoad) => load.resolve(undecided())],
    ['fails', (load: PendingLoad) => load.reject(new Error('stale load failed'))],
  ])("keeps A decided when the load of the return to A %s after the save's reload", async (_name, settleReturnLoad) => {
    const view = await renderReview();
    const update = deferred<void>();
    mockUpdateKycStep.mockReturnValueOnce(update.promise);
    const saving = startSave();
    await waitFor(() => expect(mockUpdateKycStep).toHaveBeenCalled());

    await openAccount43(view);
    const returnLoad = deferred<ComplianceUserData>();
    mockRouteId = '42';
    mockGetUserData.mockReturnValueOnce(returnLoad.promise);
    view.rerender(<ComplianceReviewScreen />);
    await waitFor(() => expect(mockGetUserData).toHaveBeenLastCalledWith(42));

    mockGetUserData.mockResolvedValueOnce(mockData({ kycSteps: [mockStep('NationalityData', 'Failed', 7)] }));
    await act(async () => {
      update.resolve();
      await saving;
    });
    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Failed' }));

    await act(async () => {
      settleReturnLoad(returnLoad);
      await returnLoad.promise.catch(() => undefined);
    });

    expect(screen.getByText('account-42')).toBeInTheDocument();
    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Failed' }));
    expect(mockReviewProps?.isSaving).toBe(false);
    expect(errorShown()).toBe(false);
  });

  // A clear row of the AML tab reloads the account when its request answers, also during a save on another tab: the
  // save's reload and that load overlap. Once the step update resolved, the panel shows the step decided, whatever the
  // later load answers.
  it.each([
    [
      'answers',
      (load: PendingLoad) => load.resolve(mockData({ kycSteps: [mockStep('NationalityData', 'Failed', 7)] })),
    ],
    ['fails', (load: PendingLoad) => load.reject(new Error('load failed'))],
  ])('keeps the step decided when a clear row reloads during the save and that load %s', async (_name, settle) => {
    mockTabParam = 'amlPending';
    await renderLoaded(undecided());
    const clearReload = mockAmlProps?.onRefUserKycCleared as () => Promise<void>;
    fireEvent.click(tab('Nationalität'));
    const loads = mockGetUserData.mock.calls.length;

    const saveReload = deferred<ComplianceUserData>();
    const clearLoad = deferred<ComplianceUserData>();
    mockGetUserData.mockReturnValueOnce(saveReload.promise).mockReturnValueOnce(clearLoad.promise);
    const saving = startSave();
    await waitFor(() => expect(mockGetUserData).toHaveBeenCalledTimes(loads + 1));
    let clearing!: Promise<void>;
    act(() => {
      clearing = clearReload();
    });
    expect(mockGetUserData).toHaveBeenCalledTimes(loads + 2);

    await act(async () => {
      saveReload.resolve(mockData({ kycSteps: [mockStep('NationalityData', 'Failed', 7)] }));
      await saving;
    });
    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Failed' }));
    expect(mockReviewProps?.isSaving).toBe(false);

    await act(async () => {
      settle(clearLoad);
      await clearing;
    });
    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Failed' }));
  });

  it('shows the step unconfirmed, never decided, when the read-back after a save fails', async () => {
    await renderReview();
    mockGetUserData.mockRejectedValueOnce(new Error('load failed'));

    await invoke(() => mockReviewProps?.onSave(7, 'Failed', 'Clerk', 'Review') ?? Promise.resolve());

    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Unconfirmed' }));
    expect(
      screen.getByText('error:The decision Failed was sent, but the stored status could not be read back: load failed'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/The decision was saved/)).not.toBeInTheDocument();
    expect(mockReviewProps?.isSaving).toBe(false);
  });

  it('shows the step unconfirmed when the read-back and then the KYC log fail after the step update', async () => {
    await renderReview();
    mockCreateKycLog.mockRejectedValueOnce(new Error('Internal server error'));
    mockGetUserData.mockRejectedValueOnce(new Error('load failed'));

    await invoke(() => mockReviewProps?.onSave(7, 'Failed', 'Clerk', 'Review') ?? Promise.resolve());

    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Unconfirmed' }));
    expect(
      screen.getByText(
        'error:The decision Failed was sent, but the stored status could not be read back: load failed. ' +
          'In addition, the KYC log entry failed: Internal server error',
      ),
    ).toBeInTheDocument();
  });

  // After A -> B -> A the load of the return to A is still pending when the step update resolves: the floor drops its
  // answer, and no data is shown yet. The screen keeps loading until the save's read-back answers, never "No data".
  it.each([
    ['is written', (log: { resolve: () => void; reject: (reason: unknown) => void }) => log.resolve()],
    ['fails', (log: { resolve: () => void; reject: (reason: unknown) => void }) => log.reject(new Error('log failed'))],
  ])("keeps loading, never 'No data', when the return load is dropped and the KYC log %s", async (_name, settleLog) => {
    const view = await renderReview();
    const update = deferred<void>();
    mockUpdateKycStep.mockReturnValueOnce(update.promise);
    const saving = startSave();
    await waitFor(() => expect(mockUpdateKycStep).toHaveBeenCalled());

    await openAccount43(view);
    const returnLoad = deferred<ComplianceUserData>();
    mockRouteId = '42';
    mockGetUserData.mockReturnValueOnce(returnLoad.promise);
    view.rerender(<ComplianceReviewScreen />);
    await waitFor(() => expect(mockGetUserData).toHaveBeenLastCalledWith(42));
    const loads = mockGetUserData.mock.calls.length;

    const log = deferred<void>();
    mockCreateKycLog.mockReturnValueOnce(log.promise);
    const saveReload = deferred<ComplianceUserData>();
    mockGetUserData.mockReturnValueOnce(saveReload.promise);
    await act(async () => {
      update.resolve();
    });
    await waitFor(() => expect(mockGetUserData).toHaveBeenCalledTimes(loads + 1));
    expect(mockCreateKycLog).not.toHaveBeenCalled();

    await act(async () => {
      returnLoad.resolve(undecided());
      await returnLoad.promise;
    });
    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(screen.queryByText('error:No data')).not.toBeInTheDocument();

    await act(async () => {
      saveReload.resolve(mockData({ kycSteps: [mockStep('NationalityData', 'Failed', 7)] }));
    });
    await waitFor(() =>
      expect(mockCreateKycLog).toHaveBeenCalledWith(
        42,
        'Services - Review; Editor: Clerk; result: kycStep-status-Failed',
      ),
    );
    expect(screen.getByText('account-42')).toBeInTheDocument();
    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Failed' }));
    expect(mockReviewProps?.isSaving).toBe(true);

    await act(async () => {
      settleLog(log);
      await saving;
    });
    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Failed' }));
    expect(mockReviewProps?.isSaving).toBe(false);
    expect(errorShown()).toBe(false);
  });

  // An error shown during the save's reload that is not the reload's own (a file request) is never reported as a
  // failed refresh.
  it('shows the error of a file request that fails during the reload after a save as it is', async () => {
    await renderReview();
    const loads = mockGetUserData.mock.calls.length;
    const saveReload = deferred<ComplianceUserData>();
    mockGetUserData.mockReturnValueOnce(saveReload.promise);
    const saving = startSave();
    await waitFor(() => expect(mockGetUserData).toHaveBeenCalledTimes(loads + 1));

    mockGetKycFile.mockRejectedValueOnce(new Error('file failed'));
    await invoke(() => mockReviewProps?.onOpenFile(mockFile()) ?? Promise.resolve());
    await act(async () => {
      saveReload.resolve(mockData({ kycSteps: [mockStep('NationalityData', 'Failed', 7)] }));
      await saving;
    });

    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Failed' }));
    expect(screen.getByText('error:file failed')).toBeInTheDocument();
    expect(screen.queryByText(/data refresh failed/i)).not.toBeInTheDocument();
  });

  it('shows only the warning of a failed KYC log when a file request fails during the reload after it', async () => {
    await renderReview();
    const loads = mockGetUserData.mock.calls.length;
    mockCreateKycLog.mockRejectedValueOnce(new Error('Internal server error'));
    const saveReload = deferred<ComplianceUserData>();
    mockGetUserData.mockReturnValueOnce(saveReload.promise);
    const saving = startSave();
    await waitFor(() => expect(mockGetUserData).toHaveBeenCalledTimes(loads + 1));

    mockGetKycFile.mockRejectedValueOnce(new Error('file failed'));
    await invoke(() => mockReviewProps?.onOpenFile(mockFile()) ?? Promise.resolve());
    await act(async () => {
      saveReload.resolve(mockData({ kycSteps: [mockStep('NationalityData', 'Failed', 7)] }));
      await saving;
    });

    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Failed' }));
    expect(
      screen.getByText('error:The decision was saved, but the KYC log entry failed: Internal server error'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Data refresh failed/)).not.toBeInTheDocument();
  });

  it("shows a clear row's failed load as it is when the save's reload, started before it, succeeds", async () => {
    mockTabParam = 'amlPending';
    await renderLoaded(undecided());
    const clearReload = mockAmlProps?.onRefUserKycCleared as () => Promise<void>;
    fireEvent.click(tab('Nationalität'));
    const loads = mockGetUserData.mock.calls.length;

    const saveReload = deferred<ComplianceUserData>();
    const clearLoad = deferred<ComplianceUserData>();
    mockGetUserData.mockReturnValueOnce(saveReload.promise).mockReturnValueOnce(clearLoad.promise);
    const saving = startSave();
    await waitFor(() => expect(mockGetUserData).toHaveBeenCalledTimes(loads + 1));
    let clearing!: Promise<void>;
    act(() => {
      clearing = clearReload();
    });

    await act(async () => {
      clearLoad.reject(new Error('load failed'));
      await clearing;
    });
    await act(async () => {
      saveReload.resolve(mockData({ kycSteps: [mockStep('NationalityData', 'Failed', 7)] }));
      await saving;
    });

    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Failed' }));
    expect(screen.getByText('error:load failed')).toBeInTheDocument();
    expect(screen.queryByText(/data refresh failed/i)).not.toBeInTheDocument();
  });

  it('names an unknown error when the read-back after a save rejects without an Error', async () => {
    await renderReview();
    mockGetUserData.mockRejectedValueOnce('refused');

    await invoke(() => mockReviewProps?.onSave(7, 'Failed', 'Clerk', 'Review') ?? Promise.resolve());

    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Unconfirmed' }));
    expect(
      screen.getByText(
        'error:The decision Failed was sent, but the stored status could not be read back: Unknown error',
      ),
    ).toBeInTheDocument();
  });

  // A clear row's load, started after the update, answers first and shows the stored step; the save's own read-back
  // then fails as an overtaken load: the log names the status as unconfirmed, and the step shown stays the one read.
  it("keeps the step a later load read when the save's overtaken read-back fails", async () => {
    mockTabParam = 'amlPending';
    await renderLoaded(undecided());
    const clearReload = mockAmlProps?.onRefUserKycCleared as () => Promise<void>;
    fireEvent.click(tab('Nationalität'));
    const loads = mockGetUserData.mock.calls.length;

    const saveReload = deferred<ComplianceUserData>();
    const clearLoad = deferred<ComplianceUserData>();
    mockGetUserData.mockReturnValueOnce(saveReload.promise).mockReturnValueOnce(clearLoad.promise);
    const saving = startSave();
    await waitFor(() => expect(mockGetUserData).toHaveBeenCalledTimes(loads + 1));
    let clearing!: Promise<void>;
    act(() => {
      clearing = clearReload();
    });

    await act(async () => {
      clearLoad.resolve(mockData({ kycSteps: [mockStep('NationalityData', 'Failed', 7)] }));
      await clearing;
    });
    await act(async () => {
      saveReload.reject(new Error('load failed'));
      await saving;
    });

    expect(mockCreateKycLog).toHaveBeenCalledWith(
      42,
      'Services - Review; Editor: Clerk; result: kycStep-status-Unconfirmed, kycStep-requestedStatus-Failed',
    );
    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Failed' }));
    expect(
      screen.getByText('error:The decision Failed was sent, but the stored status could not be read back'),
    ).toBeInTheDocument();
  });

  it("shows the step unconfirmed and only the load's own error when the save's read-back fails after A -> B -> A", async () => {
    const view = await renderReview();
    const update = deferred<void>();
    mockUpdateKycStep.mockReturnValueOnce(update.promise);
    const saving = startSave();
    await waitFor(() => expect(mockUpdateKycStep).toHaveBeenCalled());

    await openAccount42Again(view);
    mockGetUserData.mockRejectedValueOnce(new Error('load failed'));
    await act(async () => {
      update.resolve();
      await saving;
    });

    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Unconfirmed' }));
    expect(screen.getByText('error:load failed')).toBeInTheDocument();
    expect(screen.queryByText(/The decision/)).not.toBeInTheDocument();
    expect(mockReviewProps?.isSaving).toBe(false);
  });

  it('shows no error and reloads nothing when the step update is refused after A -> B -> A', async () => {
    const view = await renderReview();
    const update = deferred<void>();
    mockUpdateKycStep.mockReturnValueOnce(update.promise);
    const saving = startSave();
    await waitFor(() => expect(mockUpdateKycStep).toHaveBeenCalled());

    await openAccount42Again(view);
    const loads = mockGetUserData.mock.calls.length;
    await act(async () => {
      update.reject(new Error('review failed'));
      await saving;
    });

    expect(mockCreateKycLog).not.toHaveBeenCalled();
    expect(mockGetUserData).toHaveBeenCalledTimes(loads);
    expect(errorShown()).toBe(false);
    expect(mockReviewProps?.isSaving).toBe(false);
  });

  // A clear row of the AML tab starts a load of A; the clerk saves on another tab and opens B; the save ends entirely
  // while B is open (its read-back of A is shown nowhere); back on A, the old load answers before the load of the
  // return. The switch already dropped every load started before it, so the old answer never shows the step undecided
  // with Save enabled.
  it('drops a load of A started before the switch when the save ends on B and the clerk returns to A', async () => {
    mockTabParam = 'amlPending';
    const view = await renderLoaded(undecided());
    const clearReload = mockAmlProps?.onRefUserKycCleared as () => Promise<void>;
    const clearLoad = deferred<ComplianceUserData>();
    mockGetUserData.mockReturnValueOnce(clearLoad.promise);
    let clearing!: Promise<void>;
    act(() => {
      clearing = clearReload();
    });
    fireEvent.click(tab('Nationalität'));

    const update = deferred<void>();
    mockUpdateKycStep.mockReturnValueOnce(update.promise);
    const saving = startSave();
    await waitFor(() => expect(mockUpdateKycStep).toHaveBeenCalled());

    const loadOfB = deferred<ComplianceUserData>();
    mockRouteId = '43';
    mockGetUserData.mockReturnValueOnce(loadOfB.promise);
    view.rerender(<ComplianceReviewScreen />);
    await waitFor(() => expect(mockGetUserData).toHaveBeenLastCalledWith(43));
    mockGetUserData.mockResolvedValueOnce(mockData({ kycSteps: [mockStep('NationalityData', 'Failed', 7)] }));
    await act(async () => {
      update.resolve();
      await saving;
    });
    expect(mockCreateKycLog).toHaveBeenCalledWith(
      42,
      'Services - Review; Editor: Clerk; result: kycStep-status-Failed',
    );
    const loads = mockGetUserData.mock.calls.length;
    expect(mockGetUserData).toHaveBeenLastCalledWith(42);
    expect(screen.queryByText('account-42')).not.toBeInTheDocument();

    const returnLoad = deferred<ComplianceUserData>();
    mockRouteId = '42';
    mockGetUserData.mockReturnValueOnce(returnLoad.promise);
    view.rerender(<ComplianceReviewScreen />);
    await waitFor(() => expect(mockGetUserData).toHaveBeenCalledTimes(loads + 1));
    expect(mockGetUserData).toHaveBeenLastCalledWith(42);
    const shownBefore = mockReviewHistory.length;

    await act(async () => {
      clearLoad.resolve(undecided());
      await clearing;
    });
    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(screen.queryByText('account-42')).not.toBeInTheDocument();
    expect(mockReviewHistory.length).toBe(shownBefore);

    await act(async () => {
      loadOfB.resolve({ ...mockData(), userData: { ...mockData().userData, id: 43 } });
      await loadOfB.promise;
    });
    expect(screen.getByText('loading')).toBeInTheDocument();

    await act(async () => {
      returnLoad.resolve(mockData({ kycSteps: [mockStep('NationalityData', 'Failed', 7)] }));
      await returnLoad.promise;
    });
    expect(await screen.findByText('account-42')).toBeInTheDocument();
    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Failed' }));
    expect(mockReviewProps?.isSaving).toBe(false);
    expect(errorShown()).toBe(false);
  });

  // the step was read back before the log, and the load of the return to A started after the update: nothing reloads
  it('shows no error and loads nothing more when the KYC log fails after A -> B -> A', async () => {
    const view = await renderReview();
    const log = deferred<void>();
    mockCreateKycLog.mockReturnValueOnce(log.promise);
    const saving = startSave();
    await waitFor(() => expect(mockCreateKycLog).toHaveBeenCalledWith(42, expect.any(String)));

    await openAccount42Again(view);
    const loads = mockGetUserData.mock.calls.length;
    await act(async () => {
      log.reject(new Error('Internal server error'));
      await saving;
    });

    expect(mockGetUserData).toHaveBeenCalledTimes(loads);
    expect(errorShown()).toBe(false);
    expect(mockReviewProps?.isSaving).toBe(false);
  });
});

// The tab shows for every account whose data hold a step TaxResidence, independent of the API's switch for customers.
describe('tax residence tab (shown only for a user who has the step)', () => {
  const result = JSON.stringify({
    accountType: 'Personal',
    taxResidences: [{ country: { id: 1, symbol: 'CH' } }],
    confirmed: true,
  });

  it('shows the submitted self-certification above the review of the step', async () => {
    mockTabParam = 'taxResidence';
    await renderLoaded(mockData({ kycSteps: [mockStep('TaxResidence', 'ManualReview', 2, result)] }));

    expect(tab('Steuerlicher Wohnsitz')).toBeInTheDocument();
    expect(screen.getByText('Selbstauskunft')).toBeInTheDocument();
    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ name: 'TaxResidence' }));
  });

  it.each([
    ['Organization', 'Personal'],
    ['Personal', 'Organization'],
  ])(
    'reviews a self-certification made as %s by that account type and names that the account is %s now',
    async (declared, current) => {
      mockTabParam = 'taxResidence';
      const declaration = JSON.stringify({ accountType: declared, confirmed: true });
      await renderLoaded(
        mockData({ accountType: current, kycSteps: [mockStep('TaxResidence', 'ManualReview', 2, declaration)] }),
      );

      expect(mockReviewProps?.declaredAccountType).toBe(declared);
      const row = (label: string) => (screen.getByText(label).closest('tr') as HTMLElement).textContent;
      expect(row('Kontotyp bei Abgabe')).toBe(`Kontotyp bei Abgabe${declared}`);
      expect(row('Aktueller Kontotyp')).toContain(`${current} (weicht vom Kontotyp bei Abgabe ab`);
    },
  );

  it('names no other account type while the account has the type of its self-certification', async () => {
    mockTabParam = 'taxResidence';
    await renderLoaded(mockData({ kycSteps: [mockStep('TaxResidence', 'ManualReview', 2, result)] }));

    expect(mockReviewProps?.declaredAccountType).toBe('Personal');
    expect(screen.queryByText('Aktueller Kontotyp')).not.toBeInTheDocument();
  });

  it('hands no declared account type to the review of another step', async () => {
    mockTabParam = 'residencePermit';
    await renderLoaded(mockData({ kycSteps: [mockStep('TaxResidence', 'ManualReview', 2, result)] }));

    expect(mockReviewProps).toBeDefined();
    expect(mockReviewProps?.declaredAccountType).toBeUndefined();
  });

  it('shows the self-certification only on its own tab', async () => {
    mockTabParam = 'residencePermit';
    await renderLoaded(mockData({ kycSteps: [mockStep('TaxResidence', 'ManualReview', 2, result)] }));

    expect(screen.queryByText('Selbstauskunft')).not.toBeInTheDocument();
    // another tab keeps storing its review in the result and saves a rejection without a reason
    expect(mockReviewProps?.readOnlyResult).toBeUndefined();
    expect(mockReviewProps?.reasonRequired).toBeUndefined();
  });

  it('hands the reason codes of the API to the review and requires one for a rejection', async () => {
    mockTabParam = 'taxResidence';
    await renderLoaded(mockData({ kycSteps: [mockStep('TaxResidence', 'ManualReview', 2, result)] }));

    expect(mockReviewProps?.reasonRequired).toBe(true);
    expect(mockReviewProps?.rejectionReasons).toEqual(
      expect.arrayContaining([{ value: 'TinNotPlausible', label: 'TIN nicht plausibel' }]),
    );
  });

  it('shows the reasons of the review and the reason codes of a failed step with their labels apart', async () => {
    mockTabParam = 'taxResidence';
    await renderLoaded(
      mockData({
        kycSteps: [{ ...mockStep('TaxResidence', 'Failed', 2, result), comment: 'NoTinDeclared;TinNotPlausible' }],
      }),
    );

    expect(screen.getByText('Gründe der manuellen Prüfung').nextElementSibling).toHaveTextContent(/^NoTinDeclared$/);
    expect(screen.getByText('Ablehnungsgründe').nextElementSibling).toHaveTextContent(/^TIN nicht plausibel$/);
  });

  // the API takes only the status and a comment for this step and refuses a result (400); the checks of the review go
  // into the KYC log entry, written only after the step update succeeded
  const checks = [
    { label: 'Die angegebenen TINs sind plausibel', answer: 'Nein' },
    { label: 'Das angegebene Geburtsdatum stimmt mit dem verifizierten überein', answer: '—' },
  ];
  const rejection: ReviewLogRecord = {
    checks,
    decisionLabel: 'Die Selbstauskunft wird:',
    decision: 'Abgelehnt',
    rejectionReason: 'TIN nicht plausibel',
    rejectionCode: 'TinNotPlausible',
  };
  const acceptance: ReviewLogRecord = { checks, decisionLabel: 'Die Selbstauskunft wird:', decision: 'Akzeptiert' };

  it('saves a rejection as status and reason code only and logs the checks, the decision and the reason', async () => {
    mockTabParam = 'taxResidence';
    await renderLoaded(mockData({ kycSteps: [mockStep('TaxResidence', 'ManualReview', 2, result)] }));
    expect(mockReviewProps?.readOnlyResult).toBe(true);
    mockGetUserData.mockResolvedValueOnce(
      mockData({ kycSteps: [{ ...mockStep('TaxResidence', 'Failed', 2, result), comment: 'TinNotPlausible' }] }),
    );

    await invoke(
      () =>
        mockReviewProps?.onSave(2, 'Failed', 'Clerk', 'TaxResidence', 'TinNotPlausible', undefined, rejection) ??
        Promise.resolve(),
    );
    expect(mockUpdateKycStep).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mockUpdateKycStep.mock.calls[0][1])).toBe('{"status":"Failed","comment":"TinNotPlausible"}');
    expect(mockCreateKycLog.mock.calls).toEqual([
      [
        42,
        'Services - TaxResidence; Editor: Clerk; result: kycStep-status-Failed; comment: ' +
          'Die angegebenen TINs sind plausibel: Nein | ' +
          'Das angegebene Geburtsdatum stimmt mit dem verifizierten überein: — | ' +
          'Die Selbstauskunft wird: Abgelehnt | Ablehnungsgrund: TIN nicht plausibel (TinNotPlausible)',
      ],
    ]);
    expect(mockUpdateKycStep.mock.invocationCallOrder[0]).toBeLessThan(mockCreateKycLog.mock.invocationCallOrder[0]);
  });

  it('saves an acceptance as status only and logs the checks and the decision', async () => {
    mockTabParam = 'taxResidence';
    await renderLoaded(mockData({ kycSteps: [mockStep('TaxResidence', 'ManualReview', 2, result)] }));

    mockGetUserData.mockResolvedValueOnce(mockData({ kycSteps: [mockStep('TaxResidence', 'Completed', 2, result)] }));

    await invoke(
      () =>
        mockReviewProps?.onSave(2, 'Completed', 'Clerk', 'TaxResidence', undefined, undefined, acceptance) ??
        Promise.resolve(),
    );
    expect(JSON.stringify(mockUpdateKycStep.mock.calls[0][1])).toBe('{"status":"Completed"}');
    expect(mockCreateKycLog.mock.calls).toEqual([
      [
        42,
        'Services - TaxResidence; Editor: Clerk; result: kycStep-status-Completed; comment: ' +
          'Die angegebenen TINs sind plausibel: Nein | ' +
          'Das angegebene Geburtsdatum stimmt mit dem verifizierten überein: — | ' +
          'Die Selbstauskunft wird: Akzeptiert',
      ],
    ]);
    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Completed' }));
    expect(screen.queryByText(/^error:/)).not.toBeInTheDocument();
  });

  // The API writes an accepted entity declaration whose organization is missing as ManualReview with
  // OrganizationMissing and answers the step update normally.
  it('logs and shows ManualReview with OrganizationMissing when the API keeps an accepted declaration in review', async () => {
    mockTabParam = 'taxResidence';
    const entity = JSON.stringify({ accountType: 'Organization', confirmed: true });
    await renderLoaded(
      mockData({ accountType: 'Organization', kycSteps: [mockStep('TaxResidence', 'ManualReview', 2, entity)] }),
    );
    const loads = mockGetUserData.mock.calls.length;
    mockGetUserData.mockResolvedValueOnce(
      mockData({
        accountType: 'Organization',
        kycSteps: [{ ...mockStep('TaxResidence', 'ManualReview', 2, entity), comment: 'OrganizationMissing' }],
      }),
    );

    await invoke(
      () =>
        mockReviewProps?.onSave(2, 'Completed', 'Clerk', 'TaxResidence', undefined, undefined, acceptance) ??
        Promise.resolve(),
    );

    expect(mockUpdateKycStep).toHaveBeenCalledTimes(1);
    expect(mockGetUserData.mock.invocationCallOrder[loads]).toBeLessThan(mockCreateKycLog.mock.invocationCallOrder[0]);
    expect(mockCreateKycLog.mock.calls).toEqual([
      [
        42,
        'Services - TaxResidence; Editor: Clerk; result: kycStep-status-ManualReview, ' +
          'kycStep-requestedStatus-Completed; comment: ' +
          'Die angegebenen TINs sind plausibel: Nein | ' +
          'Das angegebene Geburtsdatum stimmt mit dem verifizierten überein: — | ' +
          'Die Selbstauskunft wird: Akzeptiert (angefragt; gespeicherter Status: ManualReview)',
      ],
    ]);
    expect(mockReviewProps?.step).toEqual(
      expect.objectContaining({ status: 'ManualReview', comment: 'OrganizationMissing' }),
    );
    expect(screen.getByText('Gründe der manuellen Prüfung').nextElementSibling).toHaveTextContent(
      /^OrganizationMissing$/,
    );
    expectError('The decision Completed was sent, but the API stored the step as ManualReview');
    expect(screen.queryByText(/The decision was saved/)).not.toBeInTheDocument();
  });

  it('logs and shows the declaration as unconfirmed when the read-back of an acceptance fails', async () => {
    mockTabParam = 'taxResidence';
    await renderLoaded(mockData({ kycSteps: [mockStep('TaxResidence', 'ManualReview', 2, result)] }));
    mockGetUserData.mockRejectedValueOnce(new Error('load failed'));

    await invoke(
      () =>
        mockReviewProps?.onSave(2, 'Completed', 'Clerk', 'TaxResidence', undefined, undefined, acceptance) ??
        Promise.resolve(),
    );

    expect(mockCreateKycLog.mock.calls).toEqual([
      [
        42,
        'Services - TaxResidence; Editor: Clerk; result: kycStep-status-Unconfirmed, ' +
          'kycStep-requestedStatus-Completed; comment: ' +
          'Die angegebenen TINs sind plausibel: Nein | ' +
          'Das angegebene Geburtsdatum stimmt mit dem verifizierten überein: — | ' +
          'Die Selbstauskunft wird: Akzeptiert (angefragt; gespeicherter Status: Unconfirmed)',
      ],
    ]);
    expect(mockReviewProps?.step).toEqual(expect.objectContaining({ status: 'Unconfirmed' }));
    expectError('The decision Completed was sent, but the stored status could not be read back: load failed');
    expect(screen.queryByText(/The decision was saved/)).not.toBeInTheDocument();
  });

  it('writes no log when the API refuses the step update', async () => {
    mockTabParam = 'taxResidence';
    await renderLoaded(mockData({ kycSteps: [mockStep('TaxResidence', 'ManualReview', 2, result)] }));
    mockUpdateKycStep.mockRejectedValueOnce(
      new Error('Staff identification requires a verified name of at most 245 characters on this account.'),
    );

    await invoke(
      () =>
        mockReviewProps?.onSave(2, 'Failed', 'Clerk', 'TaxResidence', 'TinNotPlausible', undefined, rejection) ??
        Promise.resolve(),
    );
    expect(mockCreateKycLog).not.toHaveBeenCalled();
    expectError('Staff identification requires a verified name of at most 245 characters on this account.');
  });

  it.each(['Personal', 'Organization'])(
    'has no tab for a %s user without the step, also when the URL names it, and requests nothing more',
    async (accountType) => {
      mockTabParam = 'taxResidence';
      await renderLoaded(mockData({ accountType, kycSteps: [mockStep('Ident', 'Completed', 1)] }));

      expect(screen.queryByRole('button', { name: /^Steuerlicher Wohnsitz/ })).not.toBeInTheDocument();
      expect(screen.queryByText('Selbstauskunft')).not.toBeInTheDocument();
      expect(mockGetUserData).toHaveBeenCalledTimes(1);
      expect(mockGetKycFile).not.toHaveBeenCalled();
    },
  );

  // The API can send several self-certifications of one account to review, and the Pending Reviews overview lists each
  // with the id of its step: the link names the step, and the tab reviews exactly that one.
  describe('a step named by the link', () => {
    const declaration = (tin: string, accountType = 'Personal'): string =>
      JSON.stringify({ accountType, taxResidences: [{ country: { id: 2, symbol: 'AT' }, tin }], confirmed: true });
    const older = (status = 'ManualReview'): KycStepInfo => ({
      ...mockStep('TaxResidence', status, 1, declaration('11-111/1111', 'Organization')),
      id: 21,
    });
    const newer = (status = 'ManualReview'): KycStepInfo => ({
      ...mockStep('TaxResidence', status, 2, declaration('22-222/2222')),
      id: 22,
    });

    it.each([
      ['21', '11-111/1111', '22-222/2222', 'Organization'],
      ['22', '22-222/2222', '11-111/1111', 'Personal'],
    ])(
      'reviews step %s of two attempts in review: its declaration, its declared account type and its status',
      async (stepId, shownTin, otherTin, declared) => {
        mockTabParam = 'taxResidence';
        mockStepParam = stepId;
        await renderLoaded(mockData({ kycSteps: [older(), newer()] }));

        expect(screen.getByText(shownTin)).toBeInTheDocument();
        expect(screen.queryByText(otherTin)).not.toBeInTheDocument();
        expect(mockReviewProps?.step).toEqual(expect.objectContaining({ id: Number(stepId), status: 'ManualReview' }));
        expect(mockReviewProps?.declaredAccountType).toBe(declared);
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      },
    );

    it.each([null, ''])('reviews the newest attempt without a step in the link (%p)', async (stepId) => {
      mockTabParam = 'taxResidence';
      mockStepParam = stepId;
      await renderLoaded(mockData({ kycSteps: [older(), newer()] }));

      expect(mockReviewProps?.step).toEqual(expect.objectContaining({ id: 22 }));
      expect(screen.getByText('22-222/2222')).toBeInTheDocument();
      expect(screen.queryByText('11-111/1111')).not.toBeInTheDocument();
    });

    it('decides the older attempt by its id alone, reads it back by that id, and the newer one stays in review', async () => {
      mockTabParam = 'taxResidence';
      mockStepParam = '21';
      await renderLoaded(mockData({ kycSteps: [older(), newer()] }));
      mockGetUserData.mockResolvedValueOnce(mockData({ kycSteps: [older('Completed'), newer()] }));

      await invoke(
        () =>
          mockReviewProps?.onSave(mockReviewProps.step?.id as number, 'Completed', 'Clerk', 'TaxResidence') ??
          Promise.resolve(),
      );

      expect(mockUpdateKycStep.mock.calls).toEqual([
        [21, { status: 'Completed', comment: undefined, result: undefined }],
      ]);
      expect(mockCreateKycLog.mock.calls).toEqual([
        [42, 'Services - TaxResidence; Editor: Clerk; result: kycStep-status-Completed'],
      ]);
      // the tab still shows the decided attempt of the link, not the newer one that is still in review
      expect(mockReviewProps?.step).toEqual(expect.objectContaining({ id: 21, status: 'Completed' }));
      expect(screen.getByText('11-111/1111')).toBeInTheDocument();
      expect(screen.queryByText(/^error:/)).not.toBeInTheDocument();
    });

    // Dot, colour and panel of the open tab speak about the step of the link, not about the step findLatestStep picks
    it('gives the dot and the colour of the tab the older completed attempt of the link beside a newer one in review', async () => {
      mockTabParam = 'taxResidence';
      mockStepParam = '21';
      await renderLoaded(mockData({ kycSteps: [older('Completed'), newer()] }));

      const button = tab('Steuerlicher Wohnsitz');
      expect(button.querySelector('span')).toHaveClass('bg-dfxGreen-100');
      expect(button.querySelector('span')).not.toHaveClass('bg-dfxYellow-500');
      // the open tab carries the active colour, never the colour of another attempt
      expect(button).toHaveClass('bg-white');
      expect(button).not.toHaveClass('bg-dfxGray-300');
      expect(mockReviewProps?.step).toEqual(expect.objectContaining({ id: 21, status: 'Completed' }));
    });

    it('gives the dot of the tab the step of the link, not the newer completed attempt', async () => {
      mockTabParam = 'taxResidence';
      mockStepParam = '21';
      await renderLoaded(mockData({ kycSteps: [older('Failed'), newer('Completed')] }));

      expect(tab('Steuerlicher Wohnsitz').querySelector('span')).toHaveClass('bg-dfxRed-100');
      expect(mockReviewProps?.step).toEqual(expect.objectContaining({ id: 21, status: 'Failed' }));
    });

    it('keeps the dot of the tab on its newest attempt when the link names a step the account does not have', async () => {
      mockTabParam = 'taxResidence';
      mockStepParam = '99';
      await renderLoaded(mockData({ kycSteps: [older('Failed'), newer('Completed')] }));

      expect(tab('Steuerlicher Wohnsitz').querySelector('span')).toHaveClass('bg-dfxGreen-100');
      expect(screen.getByRole('alert')).toHaveTextContent('Der Step 99 ist kein TaxResidence-Step dieses Kontos.');
      expect(mockReviewProps).toBeUndefined();
    });

    it('still opens the older attempt in review after the newer one was decided', async () => {
      mockTabParam = 'taxResidence';
      mockStepParam = '21';
      await renderLoaded(mockData({ kycSteps: [older(), newer('Completed')] }));

      expect(mockReviewProps?.step).toEqual(expect.objectContaining({ id: 21, status: 'ManualReview' }));
      expect(screen.getByText('11-111/1111')).toBeInTheDocument();
    });

    it('marks only the attempt of the link as unconfirmed when its read-back fails', async () => {
      mockTabParam = 'taxResidence';
      mockStepParam = '21';
      await renderLoaded(mockData({ kycSteps: [older(), newer()] }));
      mockGetUserData.mockRejectedValueOnce(new Error('load failed'));

      await invoke(() => mockReviewProps?.onSave(21, 'Completed', 'Clerk', 'TaxResidence') ?? Promise.resolve());

      expect(mockReviewProps?.step).toEqual(expect.objectContaining({ id: 21, status: 'Unconfirmed' }));
      expect(mockReviewProps?.kycSteps.find((s) => s.id === 22)?.status).toBe('ManualReview');
    });

    it.each([
      ['a step the account does not have', '99'],
      ['a step of the account under another name', '5'],
      ['no number', 'abc'],
    ])('says that the step is not on the account for %s and shows no other attempt', async (_case, stepId) => {
      mockTabParam = 'taxResidence';
      mockStepParam = stepId;
      await renderLoaded(mockData({ kycSteps: [older(), newer(), { ...mockStep('Ident', 'ManualReview'), id: 5 }] }));

      expect(screen.getByRole('alert')).toHaveTextContent(
        `Der Step ${stepId} ist kein TaxResidence-Step dieses Kontos.`,
      );
      expect(screen.queryByText('Selbstauskunft')).not.toBeInTheDocument();
      expect(mockReviewProps).toBeUndefined();
      expect(mockUpdateKycStep).not.toHaveBeenCalled();
    });

    it('reviews the newest attempt on a tab that takes no step from the link', async () => {
      mockTabParam = 'residencePermit';
      mockStepParam = '99';
      await renderLoaded(
        mockData({
          kycSteps: [mockStep('ResidencePermit', 'Completed', 1), mockStep('ResidencePermit', 'ManualReview', 2)],
        }),
      );

      expect(mockReviewProps?.step).toEqual(expect.objectContaining({ name: 'ResidencePermit', sequenceNumber: 2 }));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });
});

describe('bank data actions', () => {
  beforeEach(() => {
    mockTabParam = 'bankDataReview';
  });

  // One audited operation: the API writes the decision and its KYC log, so the screen sends one request and no log.
  it('approves and rejects in one request each and reloads, without a log of its own', async () => {
    await renderLoaded();
    const loads = mockGetUserData.mock.calls.length;
    await invoke(() => mockBankProps?.onApprove(11) ?? Promise.resolve());
    expect(mockUpdateBankData).toHaveBeenCalledWith(11, {
      manualApproved: true,
      approved: true,
      status: 'Completed',
    });
    expect(mockGetUserData).toHaveBeenCalledTimes(loads + 1);

    await invoke(() => mockBankProps?.onReject(11) ?? Promise.resolve());
    expect(mockUpdateBankData).toHaveBeenLastCalledWith(11, {
      manualApproved: false,
      approved: false,
      status: 'Failed',
    });
    expect(mockUpdateBankData).toHaveBeenCalledTimes(2);
    expect(mockCreateKycLog).not.toHaveBeenCalled();
  });

  // Staff screens, late answers: a failed decision that answers after A -> B -> A shows no error on the account now
  // open.
  it('drops the error of a late failed decision after the clerk switched accounts and back', async () => {
    const view = await renderLoaded();
    let rejectLate!: (reason: unknown) => void;
    mockUpdateBankData.mockImplementationOnce(() => new Promise((_, reject) => (rejectLate = reject)));
    let pending!: Promise<void>;
    act(() => {
      pending = mockBankProps?.onApprove(11) ?? Promise.resolve();
    });
    await waitFor(() => expect(mockUpdateBankData).toHaveBeenCalledWith(11, expect.anything()));

    mockRouteId = '43';
    mockGetUserData.mockResolvedValueOnce({ ...mockData(), userData: { ...mockData().userData, id: 43 } });
    view.rerender(<ComplianceReviewScreen />);
    expect(await screen.findByText('account-43')).toBeInTheDocument();
    mockRouteId = '42';
    view.rerender(<ComplianceReviewScreen />);
    expect(await screen.findByText('account-42')).toBeInTheDocument();

    await act(async () => {
      rejectLate(new Error('late failure'));
      await pending;
    });
    expect(screen.queryByText('error:late failure')).not.toBeInTheDocument();
    expect(mockBankProps?.isSaving).toBe(false);
  });

  // A late success reloads the account it was made on only while that account is shown: answered on B (A -> B) it
  // neither reloads nor clears the account the clerk has opened since; answered after A -> B -> A it reloads A.
  it('reloads after a late successful decision only on the account it was made on', async () => {
    const view = await renderLoaded();
    const resolvers: (() => void)[] = [];
    mockUpdateBankData.mockImplementation(() => new Promise<void>((resolve) => resolvers.push(resolve)));
    let first!: Promise<void>;
    act(() => {
      first = mockBankProps?.onApprove(11) ?? Promise.resolve();
    });
    await waitFor(() => expect(resolvers).toHaveLength(1));

    mockRouteId = '43';
    mockGetUserData.mockResolvedValueOnce({ ...mockData(), userData: { ...mockData().userData, id: 43 } });
    view.rerender(<ComplianceReviewScreen />);
    expect(await screen.findByText('account-43')).toBeInTheDocument();
    const loadsOnB = mockGetUserData.mock.calls.length;

    await act(async () => {
      resolvers[0]();
      await first;
    });
    expect(mockGetUserData).toHaveBeenCalledTimes(loadsOnB);
    expect(screen.getByText('account-43')).toBeInTheDocument();

    mockRouteId = '42';
    view.rerender(<ComplianceReviewScreen />);
    expect(await screen.findByText('account-42')).toBeInTheDocument();
    let second!: Promise<void>;
    act(() => {
      second = mockBankProps?.onReject(11) ?? Promise.resolve();
    });
    await waitFor(() => expect(resolvers).toHaveLength(2));

    // the second decision answers only after A -> B -> A
    mockRouteId = '43';
    mockGetUserData.mockResolvedValueOnce({ ...mockData(), userData: { ...mockData().userData, id: 43 } });
    view.rerender(<ComplianceReviewScreen />);
    expect(await screen.findByText('account-43')).toBeInTheDocument();
    mockRouteId = '42';
    view.rerender(<ComplianceReviewScreen />);
    expect(await screen.findByText('account-42')).toBeInTheDocument();
    const loadsOnA = mockGetUserData.mock.calls.length;
    await act(async () => {
      resolvers[1]();
      await second;
    });
    expect(mockGetUserData).toHaveBeenCalledTimes(loadsOnA + 1);
    expect(mockGetUserData).toHaveBeenLastCalledWith(42);
  });

  // Erneut prüfen: only the status goes back to ManualReview, so the row is pending again; approved and manualApproved
  // stay for the next decision to overwrite, and no payment is touched.
  it('sends a rejected row back to ManualReview in one request and reloads, without a log of its own', async () => {
    await renderLoaded();
    const loads = mockGetUserData.mock.calls.length;
    await invoke(() => mockBankProps?.onReReview(11) ?? Promise.resolve());
    expect(mockUpdateBankData).toHaveBeenCalledTimes(1);
    expect(mockUpdateBankData).toHaveBeenCalledWith(11, { status: 'ManualReview' });
    expect(mockGetUserData).toHaveBeenCalledTimes(loads + 1);
    expect(mockCreateKycLog).not.toHaveBeenCalled();
    expect(mockResetBuyCryptoReviewAml).not.toHaveBeenCalled();
    expect(mockResetBuyFiatAml).not.toHaveBeenCalled();
    expect(mockBankProps?.isSaving).toBe(false);
  });

  it.each([
    ['approve', new Error('approve failed'), 'approve failed'],
    ['approve', 'approve failed', 'Error approving'],
    ['reject', new Error('reject failed'), 'reject failed'],
    ['reject', 'reject failed', 'Error rejecting'],
    ['re-review', new Error('re-review failed'), 're-review failed'],
    ['re-review', 're-review failed', 'Error resetting to manual review'],
  ])('handles %s failure', async (action, reason, message) => {
    await renderLoaded();
    mockUpdateBankData.mockRejectedValueOnce(reason);
    if (action === 'approve') await invoke(() => mockBankProps?.onApprove(11) ?? Promise.resolve());
    else if (action === 'reject') await invoke(() => mockBankProps?.onReject(11) ?? Promise.resolve());
    else await invoke(() => mockBankProps?.onReReview(11) ?? Promise.resolve());
    expectError(message);
  });
});

describe('KYC status action', () => {
  it('returns for a missing status and for Check', async () => {
    await renderLoaded(mockData({ kycStatus: undefined }));
    await invoke(() => mockHeaderProps?.onSetKycStatusCheck() ?? Promise.resolve());
    expect(mockSetKycStatusCheck).not.toHaveBeenCalled();

    const checked = mockData({ kycStatus: KycStatus.CHECK });
    mockGetUserData.mockResolvedValueOnce(checked);
    const view = render(<ComplianceReviewScreen />);
    await screen.findByText('account-42');
    await invoke(() => mockHeaderProps?.onSetKycStatusCheck() ?? Promise.resolve());
    expect(mockSetKycStatusCheck).not.toHaveBeenCalled();
    view.unmount();
  });

  it('sets Check and reloads successfully', async () => {
    await renderLoaded();
    await invoke(() => mockHeaderProps?.onSetKycStatusCheck() ?? Promise.resolve());
    expect(mockSetKycStatusCheck).toHaveBeenCalledWith(42, KycStatus.COMPLETED);
    expect(mockGetUserData).toHaveBeenCalledTimes(2);
  });

  it('reports an Error from the update after a successful direct reload', async () => {
    await renderLoaded();
    mockSetKycStatusCheck.mockRejectedValueOnce(new Error('conflict'));
    await invoke(() => mockHeaderProps?.onSetKycStatusCheck() ?? Promise.resolve());
    expectError('KYC status could not be changed to Check: conflict');
  });

  it.each([
    ['a string update error and Error reload', 'conflict', new Error('reload failed'), 'conflict', 'reload failed'],
    [
      'an unknown update error and unknown reload',
      { conflict: true },
      'reload failed',
      'Unknown error',
      'Unknown error',
    ],
  ])('reports %s', async (_name, updateReason, reloadReason, updateMessage, reloadMessage) => {
    await renderLoaded();
    mockSetKycStatusCheck.mockRejectedValueOnce(updateReason);
    mockGetUserData.mockRejectedValueOnce(reloadReason);
    await invoke(() => mockHeaderProps?.onSetKycStatusCheck() ?? Promise.resolve());
    expectError(`KYC status could not be changed to Check: ${updateMessage}. Reload failed: ${reloadMessage}`);
  });

  it.each([
    ['an Error', new Error('refresh failed'), 'refresh failed'],
    ['a non-Error', 'refresh failed', 'Unknown error'],
  ])('reports %s when the update succeeds but reload fails', async (_name, reason, message) => {
    await renderLoaded();
    mockGetUserData.mockRejectedValueOnce(reason);
    await invoke(() => mockHeaderProps?.onSetKycStatusCheck() ?? Promise.resolve());
    expectError(`KYC status was changed to Check, but the data refresh failed: ${message}`);
  });
});

describe('AML update', () => {
  beforeEach(() => {
    mockTabParam = 'amlPending';
  });

  it('sends the BuyCrypto decision with its note in one request and writes no log of its own', async () => {
    await renderLoaded();
    const decision = mockDecision({ amlCheck: 'Pass', priceDefinitionAllowedDate: '2026-02-01' });
    expect(await outcomeOf(() => amlProps().onUpdate(mockTransaction(), decision))).toBe(true);
    expect(mockUpdateBuyCrypto).toHaveBeenCalledTimes(1);
    expect(mockUpdateBuyCrypto).toHaveBeenCalledWith(12, decision);
    expect(mockCreateKycLog).not.toHaveBeenCalled();
    expect(screen.queryByText(/^error:/)).not.toBeInTheDocument();
  });

  it('sends the BuyFiat decision with its note in one request', async () => {
    await renderLoaded();
    const tx = mockTransaction({ buyCryptoId: undefined, buyFiatId: 13, sourceType: 'BuyFiat' });
    expect(await outcomeOf(() => amlProps().onUpdate(tx, mockDecision()))).toBe(true);
    expect(mockUpdateBuyFiat).toHaveBeenCalledWith(13, mockDecision());
    expect(mockUpdateBuyCrypto).not.toHaveBeenCalled();
    expect(mockCreateKycLog).not.toHaveBeenCalled();
  });

  it.each([
    ['an Error', new Error('update failed'), 'update failed'],
    ['a non-Error', 'update failed', 'Unknown error'],
  ])('reports %s of a refused decision as not saved', async (_name, reason, message) => {
    await renderLoaded();
    mockUpdateBuyCrypto.mockRejectedValueOnce(reason);
    expect(await outcomeOf(() => amlProps().onUpdate(mockTransaction(), mockDecision()))).toBe(false);
    expectError(`Saving the AML decision failed: ${message}`);
  });

  it('reports a saved decision whose reload failed as saved', async () => {
    await renderLoaded();
    mockGetUserData.mockRejectedValueOnce(new Error('refresh failed'));
    expect(await outcomeOf(() => amlProps().onUpdate(mockTransaction(), mockDecision()))).toBe(true);
    expectError('The AML decision was saved, but the data refresh failed: refresh failed');
  });
});

describe('AML decision that could not be logged', () => {
  beforeEach(() => {
    mockTabParam = 'amlPending';
  });

  const withoutId = { buyCryptoId: undefined, buyFiatId: undefined };

  it.each([
    ['an empty note', {}, '', 'a note is required'],
    ['a note of whitespace only', {}, ' \n\t ', 'a note is required'],
    ['neither a BuyCrypto nor a BuyFiat', withoutId, 'checked', 'the transaction has no BuyCrypto or BuyFiat'],
  ])('sends nothing for %s and says so', async (_name, overrides, note, reason) => {
    await renderLoaded();
    const loads = mockGetUserData.mock.calls.length;

    expect(await outcomeOf(() => amlProps().onUpdate(mockTransaction(overrides), mockDecision({ note })))).toBe(false);
    expectError(`Saving the AML decision failed: ${reason}. Nothing was saved.`);
    expect(await outcomeOf(() => amlProps().onReset(mockTransaction(overrides), note))).toBe(false);
    expectError(`Resetting the AML check failed: ${reason}. Nothing was saved.`);

    expect(mockUpdateBuyCrypto).not.toHaveBeenCalled();
    expect(mockUpdateBuyFiat).not.toHaveBeenCalled();
    expect(mockResetBuyCryptoReviewAml).not.toHaveBeenCalled();
    expect(mockResetBuyFiatAml).not.toHaveBeenCalled();
    expect(mockGetUserData).toHaveBeenCalledTimes(loads);
  });
});

describe('AML reset', () => {
  beforeEach(() => {
    mockTabParam = 'amlPending';
  });

  it('rejects BuyCrypto without a current AML status before calling the API', async () => {
    await renderLoaded();
    expect(await outcomeOf(() => amlProps().onReset(mockTransaction({ amlCheck: undefined }), 'checked'))).toBe(false);
    expect(mockResetBuyCryptoReviewAml).not.toHaveBeenCalled();
    expectError('Resetting the AML check failed: Current BuyCrypto AML status is missing; reload the transaction');
  });

  it.each([
    ['with', AmlReason.NA, AmlReason.NA],
    ['without', undefined, null],
  ])('resets BuyCrypto %s an AML reason and sends the note with it', async (_name, amlReason, expectedAmlReason) => {
    await renderLoaded();
    expect(await outcomeOf(() => amlProps().onReset(mockTransaction({ amlReason }), 'checked'))).toBe(true);
    expect(mockResetBuyCryptoReviewAml).toHaveBeenCalledTimes(1);
    expect(mockResetBuyCryptoReviewAml).toHaveBeenCalledWith(12, {
      expectedAmlCheck: CheckStatus.PENDING,
      expectedAmlReason,
      note: 'checked',
    });
    expect(mockCreateKycLog).not.toHaveBeenCalled();
  });

  it('resets BuyFiat and sends the note with it', async () => {
    await renderLoaded();
    const tx = mockTransaction({ buyCryptoId: undefined, buyFiatId: 13, sourceType: 'BuyFiat' });
    expect(await outcomeOf(() => amlProps().onReset(tx, 'checked'))).toBe(true);
    expect(mockResetBuyFiatAml).toHaveBeenCalledWith(13, 'checked');
    expect(mockCreateKycLog).not.toHaveBeenCalled();
  });

  it('reports an API Error after a successful reload', async () => {
    await renderLoaded();
    mockResetBuyCryptoReviewAml.mockRejectedValueOnce(new Error('reset failed'));
    expect(await outcomeOf(() => amlProps().onReset(mockTransaction(), 'checked'))).toBe(false);
    expectError('Resetting the AML check failed: reset failed');
  });

  it.each([
    ['Error reload', 'reset failed', new Error('reload failed'), 'Unknown error', 'reload failed'],
    ['unknown reload', new Error('reset failed'), 'reload failed', 'reset failed', 'Unknown error'],
  ])('reports an API failure with %s', async (_name, resetReason, reloadReason, resetMessage, reloadMessage) => {
    await renderLoaded();
    mockResetBuyCryptoReviewAml.mockRejectedValueOnce(resetReason);
    mockGetUserData.mockRejectedValueOnce(reloadReason);
    expect(await outcomeOf(() => amlProps().onReset(mockTransaction(), 'checked'))).toBe(false);
    expectError(`Resetting the AML check failed: ${resetMessage}. Reload failed: ${reloadMessage}`);
  });

  it.each([
    ['an Error', new Error('refresh failed'), 'refresh failed'],
    ['a non-Error', 'refresh failed', 'Unknown error'],
  ])('reports %s when the reload fails after a saved reset', async (_name, reason, message) => {
    await renderLoaded();
    mockGetUserData.mockRejectedValueOnce(reason);
    expect(await outcomeOf(() => amlProps().onReset(mockTransaction(), 'checked'))).toBe(true);
    expectError(`The AML check was reset, but the data refresh failed: ${message}`);
  });
});

// An API that does not say it stores the note (canSendAmlNote off or absent): the panel names the clerk, the API gets no
// note, and the screen writes the log entry after the decision.
describe('AML decision the screen logs itself', () => {
  const sell = { buyCryptoId: undefined, buyFiatId: 13, sourceType: 'BuyFiat' };

  beforeEach(() => {
    mockTabParam = 'amlPending';
  });

  it.each([
    ['BuyCrypto', {}, mockUpdateBuyCrypto, 12, 'buyCrypto'],
    ['BuyFiat', sell, mockUpdateBuyFiat, 13, 'buyFiat'],
  ])('sends the %s decision without the note and logs it once', async (_name, overrides, update, id, table) => {
    await renderLoaded();
    const loads = mockGetUserData.mock.calls.length;
    const decision = mockDecision({ amlCheck: 'Pass', priceDefinitionAllowedDate: '2026-02-01' });
    expect(await outcomeOf(() => amlProps().onUpdate(mockTransaction(overrides), decision, 'Alice'))).toBe(true);
    expect(update.mock.calls).toEqual([
      [id, { amlCheck: 'Pass', amlReason: 'NA', priceDefinitionAllowedDate: '2026-02-01' }],
    ]);
    expect(mockCreateKycLog.mock.calls).toEqual([
      [
        42,
        `Services - AmlCheck; Editor: Alice; result: ${table}-id-${id}, transaction-id-1, ${table}-amlCheck-Pass, ${table}-amlReason-NA, ${table}-priceDefinitionAllowedDate-2026-02-01; comment: checked`,
      ],
    ]);
    expect(mockGetUserData).toHaveBeenCalledTimes(loads + 1);
    expect(screen.queryByText(/^error:/)).not.toBeInTheDocument();
  });

  it('resets BuyCrypto without the note and logs it once', async () => {
    await renderLoaded();
    expect(await outcomeOf(() => amlProps().onReset(mockTransaction(), 'checked', 'Alice'))).toBe(true);
    expect(mockResetBuyCryptoReviewAml.mock.calls).toEqual([
      [12, { expectedAmlCheck: CheckStatus.PENDING, expectedAmlReason: AmlReason.MANUAL_CHECK }],
    ]);
    expect(mockCreateKycLog.mock.calls).toEqual([
      [
        42,
        'Services - AmlCheck; Editor: Alice; result: buyCrypto-id-12, transaction-id-1, buyCrypto-amlCheck-Reset, buyCrypto-previousAmlCheck-Pending, buyCrypto-previousAmlReason-ManualCheck; comment: checked',
      ],
    ]);
  });

  it('resets BuyFiat without the note and logs it once', async () => {
    await renderLoaded();
    expect(await outcomeOf(() => amlProps().onReset(mockTransaction(sell), 'checked', 'Alice'))).toBe(true);
    expect(mockResetBuyFiatAml.mock.calls).toEqual([[13, undefined]]);
    expect(mockCreateKycLog.mock.calls).toEqual([
      [
        42,
        'Services - AmlCheck; Editor: Alice; result: buyFiat-id-13, transaction-id-1, buyFiat-amlCheck-Reset, buyFiat-previousAmlCheck-Pending, buyFiat-previousAmlReason-ManualCheck; comment: checked',
      ],
    ]);
  });

  it('names in each entry the transaction it was made on, for a customer with several', async () => {
    await renderLoaded();
    const first = mockTransaction({ id: 1, buyCryptoId: 12 });
    const second = mockTransaction({ id: 2, uid: 'tx-2', buyCryptoId: 14, amlReason: 'HighRiskKycNeeded' });
    await outcomeOf(() => amlProps().onUpdate(first, mockDecision(), 'Alice'));
    await outcomeOf(() => amlProps().onReset(second, 'checked', 'Alice'));
    expect(mockCreateKycLog.mock.calls.map(([, entry]) => entry)).toEqual([
      'Services - AmlCheck; Editor: Alice; result: buyCrypto-id-12, transaction-id-1, buyCrypto-amlCheck-Fail, buyCrypto-amlReason-NA; comment: checked',
      'Services - AmlCheck; Editor: Alice; result: buyCrypto-id-14, transaction-id-2, buyCrypto-amlCheck-Reset, buyCrypto-previousAmlCheck-Pending, buyCrypto-previousAmlReason-HighRiskKycNeeded; comment: checked',
    ]);
  });

  it('logs nothing for a refused decision', async () => {
    await renderLoaded();
    mockUpdateBuyCrypto.mockRejectedValueOnce(new Error('update failed'));
    expect(await outcomeOf(() => amlProps().onUpdate(mockTransaction(), mockDecision(), 'Alice'))).toBe(false);
    expect(mockCreateKycLog).not.toHaveBeenCalled();
    expectError('Saving the AML decision failed: update failed');
  });

  const RETRY = 'Nur den Log-Eintrag nochmals schreiben';
  const FAIL_ENTRY =
    'Services - AmlCheck; Editor: Alice; result: buyCrypto-id-12, transaction-id-1, buyCrypto-amlCheck-Fail, buyCrypto-amlReason-NA; comment: checked';

  const scrollIntoView = jest.fn();
  beforeAll(() => {
    // jsdom has no layout and no scrollIntoView
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
  });
  afterAll(() => {
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });

  it('brings a missing entry into view, and nothing without one', async () => {
    await renderLoaded();
    await outcomeOf(() => amlProps().onUpdate(mockTransaction(), mockDecision(), 'Alice'));
    expect(scrollIntoView).not.toHaveBeenCalled();
    mockCreateKycLog.mockRejectedValueOnce(new Error('log down'));
    await outcomeOf(() => amlProps().onReset(mockTransaction(), 'checked', 'Alice'));
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.instances[0]).toContainElement(screen.getByRole('button', { name: RETRY }));
  });

  // The decision is saved, so the panel is done with it. The screen keeps the entry and writes only that.
  it.each([
    ['an Error', new Error('log down'), 'log down'],
    ['a non-Error', 'log down', 'Unknown error'],
  ])('keeps the entry after %s and writes only it again', async (_name, reason, message) => {
    await renderLoaded();
    const loads = mockGetUserData.mock.calls.length;
    mockCreateKycLog.mockRejectedValueOnce(reason);
    expect(await outcomeOf(() => amlProps().onUpdate(mockTransaction(), mockDecision(), 'Alice'))).toBe(true);
    expectError(`The AML decision was saved, but the note could not be logged: ${message}`);
    expect(screen.getByText(FAIL_ENTRY)).toBeInTheDocument();
    expect(mockGetUserData).toHaveBeenCalledTimes(loads + 1);

    // a second failure keeps the entry and shows its own reason
    mockCreateKycLog.mockRejectedValueOnce(typeof reason === 'string' ? reason : new Error('still down'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: RETRY })));
    expectError(
      `The AML decision was saved, but the note could not be logged: ${typeof reason === 'string' ? message : 'still down'}`,
    );
    expect(mockGetUserData).toHaveBeenCalledTimes(loads + 1);

    await act(async () => fireEvent.click(screen.getByRole('button', { name: RETRY })));
    expect(screen.queryByRole('button', { name: RETRY })).not.toBeInTheDocument();
    expect(screen.queryByText(/^error:/)).not.toBeInTheDocument();
    expect(mockCreateKycLog.mock.calls).toEqual([
      [42, FAIL_ENTRY],
      [42, FAIL_ENTRY],
      [42, FAIL_ENTRY],
    ]);
    expect(mockUpdateBuyCrypto).toHaveBeenCalledTimes(1);
    expect(mockGetUserData).toHaveBeenCalledTimes(loads + 2);
  });

  it('keeps several missing entries and writes each on its own', async () => {
    await renderLoaded();
    mockCreateKycLog.mockRejectedValueOnce(new Error('log down')).mockRejectedValueOnce(new Error('log down'));
    await outcomeOf(() => amlProps().onUpdate(mockTransaction(), mockDecision(), 'Alice'));
    await outcomeOf(() => amlProps().onReset(mockTransaction(sell), 'reset note', 'Alice'));
    const buttons = screen.getAllByRole('button', { name: RETRY });
    expect(buttons).toHaveLength(2);
    expectError('The AML check was reset, but the note could not be logged: log down');

    mockCreateKycLog.mockRejectedValueOnce(new Error('still down'));
    await act(async () => fireEvent.click(buttons[0]));
    expectError('The AML decision was saved, but the note could not be logged: still down');
    expectError('The AML check was reset, but the note could not be logged: log down');

    await act(async () => fireEvent.click(screen.getAllByRole('button', { name: RETRY })[1]));
    expect(mockCreateKycLog.mock.calls[3][1]).toContain('comment: reset note');
    expect(screen.getAllByRole('button', { name: RETRY })).toHaveLength(1);
    expect(screen.getByText(FAIL_ENTRY)).toBeInTheDocument();
  });

  it('writes a missing entry on its own account when the clerk opens another one meanwhile', async () => {
    const view = await renderLoaded();
    mockCreateKycLog.mockRejectedValueOnce(new Error('log down'));
    await outcomeOf(() => amlProps().onUpdate(mockTransaction(), mockDecision(), 'Alice'));
    let written: () => void = () => undefined;
    mockCreateKycLog.mockReturnValueOnce(new Promise<void>((resolve) => (written = resolve)));
    fireEvent.click(screen.getByRole('button', { name: RETRY }));
    await waitFor(() => expect(screen.getByRole('button', { name: RETRY })).toBeDisabled());

    mockRouteId = '43';
    mockGetUserData.mockResolvedValue({ ...mockData(), userData: { ...mockData().userData, id: 43 } });
    view.rerender(<ComplianceReviewScreen />);
    expect(await screen.findByText('account-43')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: RETRY })).not.toBeInTheDocument();
    const loads = mockGetUserData.mock.calls.length;
    await act(async () => written());

    expect(mockCreateKycLog).toHaveBeenLastCalledWith(42, FAIL_ENTRY);
    expect(mockGetUserData).toHaveBeenCalledTimes(loads);
  });

  it('shows a failed log entry on no other account and keeps it for its own', async () => {
    const view = await renderLoaded();
    let refuse: (reason: Error) => void = () => undefined;
    mockCreateKycLog.mockReturnValueOnce(new Promise<void>((_resolve, reject) => (refuse = reject)));
    let acting!: Promise<boolean>;
    act(() => {
      acting = amlProps().onReset(mockTransaction(), 'checked', 'Alice');
    });
    await waitFor(() => expect(mockCreateKycLog).toHaveBeenCalledTimes(1));

    mockRouteId = '43';
    mockGetUserData.mockResolvedValueOnce({ ...mockData(), userData: { ...mockData().userData, id: 43 } });
    view.rerender(<ComplianceReviewScreen />);
    expect(await screen.findByText('account-43')).toBeInTheDocument();
    await act(async () => {
      refuse(new Error('log down'));
      await acting;
    });
    expect(screen.queryByText(/^error:/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: RETRY })).not.toBeInTheDocument();

    mockRouteId = '42';
    mockGetUserData.mockResolvedValueOnce(mockData());
    view.rerender(<ComplianceReviewScreen />);
    expect(await screen.findByText('account-42')).toBeInTheDocument();
    expectError('The AML check was reset, but the note could not be logged');
    expect(screen.getByRole('button', { name: RETRY })).toBeEnabled();
  });

  // Opens account 43 and then 42 again while a request of the first visit is still running.
  async function leaveAndReturn(view: RenderResult): Promise<void> {
    for (const id of [43, 42]) {
      mockRouteId = `${id}`;
      mockGetUserData.mockResolvedValueOnce({ ...mockData(), userData: { ...mockData().userData, id } });
      view.rerender(<ComplianceReviewScreen />);
      expect(await screen.findByText(`account-${id}`)).toBeInTheDocument();
    }
  }

  it('keeps an entry that fails after the account was left and opened again, without its reason and in place', async () => {
    const view = await renderLoaded();
    let refuse: (reason: Error) => void = () => undefined;
    mockCreateKycLog.mockReturnValueOnce(new Promise<void>((_resolve, reject) => (refuse = reject)));
    let acting!: Promise<boolean>;
    act(() => {
      acting = amlProps().onReset(mockTransaction(), 'checked', 'Alice');
    });
    await waitFor(() => expect(mockCreateKycLog).toHaveBeenCalledTimes(1));

    await leaveAndReturn(view);
    await act(async () => {
      refuse(new Error('log down'));
      await acting;
    });

    expectError('The AML check was reset, but the note could not be logged');
    expect(screen.getByRole('button', { name: RETRY })).toBeEnabled();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('changes no message when a retry fails after the account was left and opened again', async () => {
    const view = await renderLoaded();
    mockCreateKycLog.mockRejectedValueOnce(new Error('log down'));
    await outcomeOf(() => amlProps().onUpdate(mockTransaction(), mockDecision(), 'Alice'));
    let refuse: (reason: Error) => void = () => undefined;
    mockCreateKycLog.mockReturnValueOnce(new Promise<void>((_resolve, reject) => (refuse = reject)));
    fireEvent.click(screen.getByRole('button', { name: RETRY }));
    await waitFor(() => expect(mockCreateKycLog).toHaveBeenCalledTimes(2));

    await leaveAndReturn(view);
    await act(async () => refuse(new Error('still down')));

    expectError('The AML decision was saved, but the note could not be logged: log down');
    expect(screen.getByText(FAIL_ENTRY)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: RETRY })).toBeEnabled();
  });
});

// A failed action reloads the account it was made on. When the clerk opens another account before that reload answers,
// the other account keeps its own data (no data of the first account under its route, so Save and every action act on
// the open account) and shows no error of the first account.
describe('actions across an account change', () => {
  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  function account43(): ComplianceUserData {
    return { ...mockData(), userData: { ...mockData().userData, id: 43 } };
  }

  function errorShown(): boolean {
    return screen.queryByText(/^error:/) !== null;
  }

  // starts the action on account 42 with its reload pending, then opens account 43
  async function actThenSwitch(
    view: RenderResult,
    start: () => Promise<unknown>,
  ): Promise<{ acting: Promise<unknown>; reload: ReturnType<typeof deferred<ComplianceUserData>> }> {
    const loads = mockGetUserData.mock.calls.length;
    const reload = deferred<ComplianceUserData>();
    mockGetUserData.mockReturnValueOnce(reload.promise);
    let acting!: Promise<unknown>;
    act(() => {
      acting = start();
    });
    await waitFor(() => expect(mockGetUserData).toHaveBeenCalledTimes(loads + 1));
    expect(mockGetUserData).toHaveBeenLastCalledWith(42);

    mockRouteId = '43';
    mockGetUserData.mockResolvedValueOnce(account43());
    view.rerender(<ComplianceReviewScreen />);
    expect(await screen.findByText('account-43')).toBeInTheDocument();
    return { acting, reload };
  }

  const actions: [string, () => void, () => Promise<unknown>][] = [
    [
      'the KYC status action',
      () => mockSetKycStatusCheck.mockRejectedValueOnce(new Error('conflict')),
      () => mockHeaderProps?.onSetKycStatusCheck() ?? Promise.resolve(),
    ],
    [
      'the AML reset',
      () => mockResetBuyCryptoReviewAml.mockRejectedValueOnce(new Error('reset failed')),
      () => amlProps().onReset(mockTransaction(), 'checked'),
    ],
  ];

  it.each(
    actions.flatMap(([name, fail, start]) => [
      [name, 'answers', fail, start] as const,
      [name, 'fails', fail, start] as const,
    ]),
  )('%s fails and the clerk opens another account before its reload %s', async (_name, outcome, fail, start) => {
    mockTabParam = 'amlPending';
    const view = await renderLoaded();
    fail();
    const { acting, reload } = await actThenSwitch(view, start);

    await act(async () => {
      if (outcome === 'answers') reload.resolve(mockData());
      else reload.reject(new Error('reload failed'));
      await acting;
    });

    expect(screen.getByText('account-43')).toBeInTheDocument();
    expect(screen.queryByText('account-42')).not.toBeInTheDocument();
    expect(mockHeaderProps?.userData.id).toBe(43);
    expect(errorShown()).toBe(false);

    // an action of the open account acts on that account
    mockGetUserData.mockResolvedValue(account43());
    await invoke(() => mockHeaderProps?.onSetKycStatusCheck() ?? Promise.resolve());
    expect(mockSetKycStatusCheck).toHaveBeenLastCalledWith(43, KycStatus.COMPLETED);
    expect(errorShown()).toBe(false);
  });

  // An action whose write is answered only after the clerk opened another account. Its reload belongs to the account it
  // was made on: the open account is not asked again, so the review the clerk has begun there (the panel resets its
  // answers whenever it gets a new step object) and an error of that account's own request stay as they are.
  // [name, the tab the action is on, holds the write, starts the action, whether a failed write reloads its account]
  const lateActions: [string, string, (pending: Promise<void>) => void, () => Promise<unknown>, boolean][] = [
    [
      'the KYC status action',
      'amlPending',
      (pending) => mockSetKycStatusCheck.mockReturnValueOnce(pending),
      () => mockHeaderProps?.onSetKycStatusCheck() ?? Promise.resolve(),
      true,
    ],
    [
      'the AML reset',
      'amlPending',
      (pending) => mockResetBuyCryptoReviewAml.mockReturnValueOnce(pending),
      () => amlProps().onReset(mockTransaction(), 'checked'),
      true,
    ],
    [
      'the AML update',
      'amlPending',
      (pending) => mockUpdateBuyCrypto.mockReturnValueOnce(pending),
      () => amlProps().onUpdate(mockTransaction(), mockDecision()),
      true,
    ],
    [
      'the Freigabe save',
      'freigabe',
      (pending) => mockUpdateKycStep.mockReturnValueOnce(pending),
      () => mockFreigabeProps?.onSave({ stepId: 8, status: 'Completed' }) ?? Promise.resolve(),
      false,
    ],
  ];

  // starts the action on account 42 with its write pending
  async function startHeld(
    tabKey: string,
    hold: (pending: Promise<void>) => void,
    start: () => Promise<unknown>,
  ): Promise<{ view: RenderResult; action: ReturnType<typeof deferred<void>>; acting: Promise<unknown> }> {
    mockTabParam = tabKey;
    const view = await renderLoaded();
    const action = deferred<void>();
    hold(action.promise);
    let acting!: Promise<unknown>;
    act(() => {
      acting = start();
    });
    return { view, action, acting };
  }

  // The clerk opens account 43, which has a tax self-certification in review, opens that tab and gets an error of a
  // request of this account. Returns what the account shows then.
  async function openOtherAccountInReview(view: RenderResult): Promise<{ step?: KycStepInfo; loads: number }> {
    mockRouteId = '43';
    mockGetUserData.mockResolvedValueOnce({ ...account43(), kycSteps: [mockStep('TaxResidence', 'ManualReview')] });
    view.rerender(<ComplianceReviewScreen />);
    expect(await screen.findByText('account-43')).toBeInTheDocument();
    fireEvent.click(tab('Steuerlicher Wohnsitz'));

    mockGetKycFile.mockRejectedValueOnce(new Error('file failed'));
    await invoke(() => mockReviewProps?.onOpenFile(mockFile()) ?? Promise.resolve());
    expectError('file failed');
    expect(mockReviewProps?.step?.name).toBe('TaxResidence');
    return { step: mockReviewProps?.step, loads: mockGetUserData.mock.calls.length };
  }

  it.each(
    lateActions.flatMap(([name, tabKey, hold, start]) => [
      [name, 'succeeds', tabKey, hold, start] as const,
      [name, 'fails', tabKey, hold, start] as const,
    ]),
  )(
    '%s %s after the clerk opened another account and began its review: that account is not reloaded',
    async (_name, outcome, tabKey, hold, start) => {
      const { view, action, acting } = await startHeld(tabKey, hold, start);
      const before = await openOtherAccountInReview(view);

      // a reload would fail and replace the error shown
      mockGetUserData.mockRejectedValue(new Error('load failed'));
      await act(async () => {
        if (outcome === 'succeeds') action.resolve();
        else action.reject(new Error('action failed'));
        await acting;
      });

      // no request for the open account, the same step object in its panel, its own error unchanged
      expect(mockGetUserData).toHaveBeenCalledTimes(before.loads);
      expect(mockReviewProps?.step).toBe(before.step);
      expect(screen.getByText('account-43')).toBeInTheDocument();
      expectError('file failed');
      expect(screen.getAllByText(/^error:/)).toHaveLength(1);
    },
  );

  // The end of an action of an account the clerk has left must not offer Save again while a save of the open account
  // is in flight: a second click would send a second decision.
  it.each(['succeeds', 'fails'])(
    'keeps a save of the open account in flight when an action of the account left %s meanwhile',
    async (outcome) => {
      const [, tabKey, hold, start] = lateActions[0];
      const { view, action, acting } = await startHeld(tabKey, hold, start);
      await openOtherAccountInReview(view);

      const save = deferred<void>();
      mockUpdateKycStep.mockReturnValueOnce(save.promise);
      mockGetUserData.mockResolvedValue({ ...account43(), kycSteps: [mockStep('TaxResidence', 'Completed')] });
      let saving!: Promise<void>;
      act(() => {
        saving = mockReviewProps?.onSave(7, 'Completed', 'Clerk', 'TaxResidence') ?? Promise.resolve();
      });
      expect(mockReviewProps?.isSaving).toBe(true);

      await act(async () => {
        if (outcome === 'succeeds') action.resolve();
        else action.reject(new Error('action failed'));
        await acting;
      });
      expect(mockReviewProps?.isSaving).toBe(true);
      expect(mockUpdateKycStep).toHaveBeenCalledTimes(1);

      await act(async () => {
        save.resolve();
        await saving;
      });
      expect(mockReviewProps?.isSaving).toBe(false);
      expect(mockCreateKycLog).toHaveBeenCalledWith(43, expect.any(String));
    },
  );

  it.each(
    lateActions.flatMap(([name, tabKey, hold, start, reloadsAfterFailure]) => [
      [name, 'succeeds', tabKey, hold, start, true] as const,
      [name, 'fails', tabKey, hold, start, reloadsAfterFailure] as const,
    ]),
  )(
    '%s %s after the clerk opened another account and came back: only its own account is reloaded, without a message',
    async (_name, outcome, tabKey, hold, start, reloads) => {
      const { view, action, acting } = await startHeld(tabKey, hold, start);

      mockRouteId = '43';
      mockGetUserData.mockResolvedValueOnce(account43());
      view.rerender(<ComplianceReviewScreen />);
      expect(await screen.findByText('account-43')).toBeInTheDocument();
      mockRouteId = '42';
      mockGetUserData.mockResolvedValueOnce(mockData());
      view.rerender(<ComplianceReviewScreen />);
      expect(await screen.findByText('account-42')).toBeInTheDocument();
      const loads = mockGetUserData.mock.calls.length;

      mockGetUserData.mockResolvedValue(mockData());
      await act(async () => {
        if (outcome === 'succeeds') action.resolve();
        else action.reject(new Error('action failed'));
        await acting;
      });

      expect(mockGetUserData).toHaveBeenCalledTimes(loads + (reloads ? 1 : 0));
      expect(mockGetUserData).toHaveBeenLastCalledWith(42);
      expect(screen.getByText('account-42')).toBeInTheDocument();
      expect(errorShown()).toBe(false);
    },
  );

  it.each(lateActions.slice(0, 3))(
    "%s succeeds after the clerk opened another account and came back, and its reload fails: the load's own error only",
    async (_name, tabKey, hold, start) => {
      const { view, action, acting } = await startHeld(tabKey, hold, start);

      mockRouteId = '43';
      mockGetUserData.mockResolvedValueOnce(account43());
      view.rerender(<ComplianceReviewScreen />);
      expect(await screen.findByText('account-43')).toBeInTheDocument();
      mockRouteId = '42';
      mockGetUserData.mockResolvedValueOnce(mockData());
      view.rerender(<ComplianceReviewScreen />);
      expect(await screen.findByText('account-42')).toBeInTheDocument();

      mockGetUserData.mockRejectedValueOnce(new Error('load failed'));
      await act(async () => {
        action.resolve();
        await acting;
      });

      expect(mockGetUserData).toHaveBeenLastCalledWith(42);
      expectError('load failed');
      expect(screen.queryByText(/but the data refresh failed|Data refresh failed/)).not.toBeInTheDocument();
    },
  );

  it('reloads nothing when a clear row of an account the clerk has left reports its waiver', async () => {
    mockTabParam = 'amlPending';
    const view = await renderLoaded();
    const reloadOfLeftAccount = mockAmlProps?.onRefUserKycCleared;
    const before = await openOtherAccountInReview(view);

    await invoke(() => reloadOfLeftAccount?.() ?? Promise.resolve());
    expect(mockGetUserData).toHaveBeenCalledTimes(before.loads);
    expect(mockReviewProps?.step).toBe(before.step);
    expectError('file failed');

    // a clear row of the open account reloads that account
    fireEvent.click(tab('AML Pending'));
    mockGetUserData.mockResolvedValueOnce(account43());
    await invoke(() => mockAmlProps?.onScorechainCleared?.() ?? Promise.resolve());
    expect(mockGetUserData).toHaveBeenCalledTimes(before.loads + 1);
    expect(mockGetUserData).toHaveBeenLastCalledWith(43);
  });
});

describe('tab badges, colors and panels', () => {
  beforeEach(() => {
    mockTabParam = 'nationalityData';
  });

  it.each([
    ['empty', [], 'bg-dfxGray-300', null],
    ['failed', [mockBank('Failed')], 'bg-dfxRed-100/20', null],
    ['completed', [mockBank('Completed')], 'bg-dfxGreen-100/20', null],
    ['manual review', [mockBank('ManualReview')], 'bg-dfxGray-300', '1'],
    // A customer-entered row without status can be decided in the panel, but it is no pending review: no badge.
    // As parsed from the API, which sends `"approved": null` for it.
    [
      'unchecked customer',
      [JSON.parse(JSON.stringify({ ...mockBank(), type: 'User', approved: null })) as BankDataInfo],
      'bg-dfxGreen-100/20',
      null,
    ],
  ])('renders the bank tab for %s rows', async (_name, bankDatas, color, badge) => {
    await renderLoaded(mockData({ bankDatas }));
    const button = tab('BankData Review');
    expect(button).toHaveClass(color);
    if (badge) expect(button).toHaveTextContent(badge);
    else expect(button.querySelector('span')).toBeNull();
  });

  it.each([
    ['no manual checks', [], 'bg-dfxGray-300', null],
    ['a failed manual check', [mockTransaction({ amlCheck: 'Fail' })], 'bg-dfxRed-100/20', null],
    ['a pending manual check', [mockTransaction()], 'bg-dfxGray-300', '1'],
    ['only completed manual checks', [mockTransaction({ amlCheck: 'Pass' })], 'bg-dfxGreen-100/20', null],
    ['a transaction without type', [mockTransaction({ type: undefined })], 'bg-dfxGray-300', null],
    [
      'a pending buy that is not a manual check',
      [mockTransaction({ type: 'Buy', amlReason: AmlReason.NA })],
      'bg-dfxGray-300',
      null,
    ],
  ])('renders the AML tab for %s', async (_name, transactions, color, badge) => {
    await renderLoaded(mockData({ transactions }));
    const button = tab('AML Pending');
    expect(button).toHaveClass(color);
    if (badge) expect(button).toHaveTextContent(badge);
    else expect(button.querySelector('span')).toBeNull();
  });

  it.each([
    ['no changes', [], 'bg-dfxGray-300', false],
    ['a failed change', [mockStep('NameChange', 'Failed')], 'bg-dfxRed-100/20', false],
    [
      'only completed changes',
      [mockStep('NameChange', 'Completed'), mockStep('AddressChange', 'Completed')],
      'bg-dfxGreen-100/20',
      false,
    ],
    ['an open change', [mockStep('AddressChange', 'Pending')], 'bg-dfxGray-300', true],
    // The tab speaks about the change step the Stammdaten panel shows (findLatestStep), not about older attempts
    [
      'an old failed change beside a newer completed one',
      [mockStep('NameChange', 'Failed', 1), mockStep('NameChange', 'Completed', 2)],
      'bg-dfxGreen-100/20',
      false,
    ],
    [
      'an open review beside an older failed change',
      [mockStep('NameChange', 'Failed', 1), mockStep('NameChange', 'ManualReview', 2)],
      'bg-dfxGray-300',
      true,
    ],
    [
      'a newer failed address change beside a completed name change',
      [
        mockStep('NameChange', 'Completed', 1),
        mockStep('AddressChange', 'Completed', 2),
        mockStep('AddressChange', 'Failed', 3),
      ],
      'bg-dfxRed-100/20',
      false,
    ],
  ])('renders Stammdaten for %s', async (_name, kycSteps, color, hasBadge) => {
    await renderLoaded(mockData({ kycSteps }));
    const button = tab('Stammdaten');
    expect(button).toHaveClass(color);
    expect(button.querySelector('span') != null).toBe(hasBadge);
  });

  it.each([
    ['without a step', [], 'bg-dfxGray-300', null],
    ['completed', [mockStep('Recommendation', 'Completed')], 'bg-dfxGreen-100/20', 'bg-dfxGreen-100'],
    ['failed', [mockStep('Recommendation', 'Failed')], 'bg-dfxRed-100/20', 'bg-dfxRed-100'],
    ['pending', [mockStep('Recommendation', 'Pending')], 'bg-dfxGray-300', 'bg-dfxYellow-500'],
  ])('renders a KYC step tab %s', async (_name, kycSteps, color, badgeColor) => {
    await renderLoaded(mockData({ kycSteps }));
    const button = tab('Recommendation');
    expect(button).toHaveClass(color);
    const badge = button.querySelector('span');
    if (badgeColor) expect(badge).toHaveClass(badgeColor);
    else expect(badge).toBeNull();
  });

  it('uses the newer step for a duplicated step name', async () => {
    await renderLoaded(
      mockData({
        kycSteps: [mockStep('Recommendation', 'Failed', 1), mockStep('Recommendation', 'Completed', 2)],
      }),
    );
    expect(tab('Recommendation')).toHaveClass('bg-dfxGreen-100/20');
    expect(tab('Recommendation').querySelector('span')).toHaveClass('bg-dfxGreen-100');
  });

  // The API counts the sequence number per name and type: a new video ident starts at 0 beside an auto ident at 1
  it('shows the Ident tab open for a new video ident in ManualReview beside a completed auto ident', async () => {
    await renderLoaded(
      mockData({
        kycSteps: [
          { ...mockStep('Ident', 'Completed', 1), id: 10, type: 'SumsubAuto' },
          { ...mockStep('Ident', 'ManualReview', 0), id: 20, type: 'SumsubVideo' },
        ],
      }),
    );
    expect(tab('Ident')).toHaveClass('bg-dfxGray-300');
    expect(tab('Ident')).not.toHaveClass('bg-dfxGreen-100/20');
    expect(tab('Ident').querySelector('span')).toHaveClass('bg-dfxYellow-500');
  });

  it('gives the tab and the panel the open review, not a newer completed step', async () => {
    mockTabParam = 'recommendation';
    await renderLoaded(
      mockData({
        kycSteps: [
          { ...mockStep('Recommendation', 'ManualReview', 0), id: 1 },
          { ...mockStep('Recommendation', 'Completed', 1), id: 2 },
        ],
      }),
    );
    expect(tab('Recommendation').querySelector('span')).toHaveClass('bg-dfxYellow-500');
    expect(mockReviewProps?.step?.id).toBe(1);
  });

  it('gives the tab and the panel the account own step, not an inherited completed step with a higher id', async () => {
    mockTabParam = 'recommendation';
    await renderLoaded(
      mockData({
        kycSteps: [
          { ...mockStep('Recommendation', 'Completed', -101), id: 9 },
          { ...mockStep('Recommendation', 'Failed', 0), id: 4 },
        ],
      }),
    );
    expect(tab('Recommendation').querySelector('span')).toHaveClass('bg-dfxRed-100');
    expect(mockReviewProps?.step?.id).toBe(4);
  });

  it('gives the tab and the panel an inherited open review before an own completed step', async () => {
    mockTabParam = 'recommendation';
    await renderLoaded(
      mockData({
        kycSteps: [
          { ...mockStep('Recommendation', 'Completed', 0), id: 8 },
          { ...mockStep('Recommendation', 'ManualReview', -101), id: 2 },
        ],
      }),
    );
    expect(tab('Recommendation').querySelector('span')).toHaveClass('bg-dfxYellow-500');
    expect(mockReviewProps?.step?.id).toBe(2);
  });

  it('hides organization tabs for Personal and shows them with the group separator for Organization', async () => {
    const personal = await renderLoaded();
    expect(screen.queryByRole('button', { name: 'Operational Activity' })).not.toBeInTheDocument();
    personal.unmount();

    mockGetUserData.mockResolvedValue(mockData({ accountType: 'Organization' }));
    const organization = render(<ComplianceReviewScreen />);
    expect(await screen.findByRole('button', { name: 'Operational Activity' })).toBeInTheDocument();
    expect(organization.container.querySelector('[class*="w-0.5"]')).not.toBeNull();
  });

  it('shows an organization tab on an account without that account type when the account has its step', async () => {
    mockTabParam = 'statutes';
    await renderLoaded(mockData({ accountType: undefined, kycSteps: [mockStep('Statutes', 'ManualReview')] }));
    expect(tab('Statuten')).toHaveClass('bg-white', 'border-dfxBlue-800');
    expect(mockReviewProps?.step?.name).toBe('Statutes');
    expect(screen.queryByRole('button', { name: 'Operational Activity' })).not.toBeInTheDocument();
  });

  it('falls back from an invisible requested tab and changes the active style when clicked', async () => {
    mockTabParam = 'operationalActivity';
    await renderLoaded();
    expect(tab('AML Pending')).toHaveClass('bg-white', 'border-dfxBlue-800');
    fireEvent.click(tab('BankData Review'));
    expect(tab('BankData Review')).toHaveClass('bg-white', 'border-dfxBlue-800');
    expect(tab('AML Pending')).not.toHaveClass('bg-white');
  });

  it('renders omitted files as empty lists and hides organization tabs without an account type', async () => {
    const omittedFiles = await renderLoaded(mockData({ kycFiles: undefined }));
    fireEvent.click(tab('Freigabe'));
    expect(mockFreigabeProps?.kycFiles).toEqual([]);
    fireEvent.click(tab('Nationalität'));
    expect(mockReviewProps?.files).toEqual([]);
    omittedFiles.unmount();

    await renderLoaded(mockData({ accountType: undefined }));
    expect(screen.queryByRole('button', { name: 'Operational Activity' })).not.toBeInTheDocument();
  });

  it('renders every custom panel branch', async () => {
    await renderLoaded();
    fireEvent.click(tab('Stammdaten'));
    expect(mockStammdatenHistory[mockStammdatenHistory.length - 1]).toBe(mockStammdatenProps);
    expect(mockStammdatenProps?.onSave).toBeDefined();
    expect(screen.getByRole('button', { name: 'stammdaten-save' })).toBeInTheDocument();
    fireEvent.click(tab('Ident'));
    expect(mockIdentHistory[mockIdentHistory.length - 1]).toBe(mockIdentProps);
    expect(mockIdentProps?.onOpenFile).toBeDefined();
    expect(screen.getByRole('button', { name: 'ident-save' })).toBeInTheDocument();
    fireEvent.click(tab('BankData Review'));
    expect(screen.getByRole('button', { name: 'bank-approve' })).toBeInTheDocument();
    fireEvent.click(tab('AML Pending'));
    expect(screen.getByRole('button', { name: 'aml-update' })).toBeInTheDocument();
    fireEvent.click(tab('Freigabe'));
    expect(screen.getByRole('button', { name: 'freigabe-save' })).toBeInTheDocument();
    fireEvent.click(tab('Nationalität'));
    expect(screen.getByRole('button', { name: 'review-save' })).toBeInTheDocument();
  });

  it('renders no badge when a tab has an empty step name', async () => {
    const freigabe = reviewTabs.find((entry) => entry.key === 'freigabe');
    if (!freigabe) throw new Error('missing freigabe tab');
    reviewTabs.push({ ...freigabe, stepName: '', label: 'Fallback' });
    try {
      await renderLoaded();
      expect(tab('Fallback').querySelector('span')).toBeNull();
    } finally {
      reviewTabs.pop();
    }
  });
});

describe('empty route callbacks', () => {
  async function changeToEmptyRoute(view: RenderResult): Promise<void> {
    mockRouteId = undefined;
    capturePanelCreate = true;
    try {
      act(() => view.rerender(<ComplianceReviewScreen />));
    } finally {
      capturePanelCreate = false;
    }
    await screen.findByText('error:No ID provided');
  }

  it('skips Freigabe user updates, logging and PDF generation', async () => {
    mockTabParam = 'freigabe';
    const view = await renderLoaded();
    const historyIndex = mockFreigabeHistory.length;
    await changeToEmptyRoute(view);
    const props = mockFreigabeHistory[historyIndex];
    expect(props).toBeDefined();
    await invoke(() =>
      props.onSave({
        stepId: 8,
        status: 'Completed',
        userDataUpdate: { highRisk: true },
        pdfData: { finalDecision: 'Pass', processedBy: 'Clerk' },
      }),
    );
    expect(mockUpdateUserData).not.toHaveBeenCalled();
    expect(mockCreateKycLog).not.toHaveBeenCalled();
    expect(mockGenerateOnboardingPdf).not.toHaveBeenCalled();
  });

  it('skips the review log on an empty route and sends no bank log', async () => {
    mockTabParam = 'bankDataReview';
    const bankView = await renderLoaded();
    const bankIndex = mockBankHistory.length;
    await changeToEmptyRoute(bankView);
    const bankProps = mockBankHistory[bankIndex];
    expect(bankProps).toBeDefined();
    await invoke(() => bankProps.onApprove(11));
    await invoke(() => bankProps.onReject(11));
    expect(mockCreateKycLog).not.toHaveBeenCalled();
    bankView.unmount();

    mockRouteId = '42';
    mockTabParam = 'nationalityData';
    mockGetUserData.mockResolvedValue(mockData());
    const reviewView = render(<ComplianceReviewScreen />);
    await screen.findByText('account-42');
    const reviewIndex = mockReviewHistory.length;
    await changeToEmptyRoute(reviewView);
    const reviewProps = mockReviewHistory[reviewIndex];
    expect(reviewProps).toBeDefined();
    await invoke(() => reviewProps.onSave(7, 'Completed', 'Clerk', 'Review'));
    expect(mockCreateKycLog).not.toHaveBeenCalled();
    expectError('The decision Completed was sent, but the stored status could not be read back');
  });

  it('reads no account back when a review save started without an account ends after an account was opened', async () => {
    mockTabParam = 'nationalityData';
    const view = await renderLoaded();
    const reviewIndex = mockReviewHistory.length;
    await changeToEmptyRoute(view);
    const reviewProps = mockReviewHistory[reviewIndex];
    let resolveUpdate!: () => void;
    mockUpdateKycStep.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        resolveUpdate = resolve;
      }),
    );
    let saving!: Promise<void>;
    act(() => {
      saving = reviewProps.onSave(7, 'Completed', 'Clerk', 'Review');
    });

    mockRouteId = '42';
    view.rerender(<ComplianceReviewScreen />);
    await screen.findByText('account-42');
    const loads = mockGetUserData.mock.calls.length;
    await act(async () => {
      resolveUpdate();
      await saving;
    });

    expect(mockGetUserData).toHaveBeenCalledTimes(loads);
    expect(mockCreateKycLog).not.toHaveBeenCalled();
    expect(screen.queryByText(/^error:/)).not.toBeInTheDocument();
  });

  it('returns from KYC status and refuses every AML decision without a customer', async () => {
    mockTabParam = 'amlPending';
    const view = await renderLoaded();
    const headerIndex = mockHeaderHistory.length;
    const amlIndex = mockAmlHistory.length;
    await changeToEmptyRoute(view);
    const headerProps = mockHeaderHistory[headerIndex];
    const emptyRouteProps = mockAmlHistory[amlIndex];
    expect(headerProps).toBeDefined();
    expect(emptyRouteProps).toBeDefined();
    const loads = mockGetUserData.mock.calls.length;

    await invoke(() => headerProps.onSetKycStatusCheck());
    expect(mockSetKycStatusCheck).not.toHaveBeenCalled();

    const reason = 'no customer is assigned, so the note cannot be logged. Nothing was saved.';
    expect(await outcomeOf(() => emptyRouteProps.onUpdate(mockTransaction(), mockDecision()))).toBe(false);
    expectError(`Saving the AML decision failed: ${reason}`);
    expect(await outcomeOf(() => emptyRouteProps.onReset(mockTransaction(), 'checked'))).toBe(false);
    expectError(`Resetting the AML check failed: ${reason}`);

    expect(mockUpdateBuyCrypto).not.toHaveBeenCalled();
    expect(mockResetBuyCryptoReviewAml).not.toHaveBeenCalled();
    expect(mockCreateKycLog).not.toHaveBeenCalled();
    expect(mockGetUserData).toHaveBeenCalledTimes(loads);
  });

  it('skips operational activity updates when the route id is empty', async () => {
    mockTabParam = 'operationalActivity';
    const view = await renderLoaded(
      mockData({
        accountType: 'Organization',
        kycSteps: [mockStep('OperationalActivity', 'Pending', 2, '{"isOperational":true}')],
      }),
    );
    const reviewIndex = mockReviewHistory.length;
    await changeToEmptyRoute(view);
    const reviewProps = mockReviewHistory[reviewIndex];
    expect(reviewProps).toBeDefined();
    await invoke(() => reviewProps.onSave(7, 'Completed', 'Clerk', 'Operational'));
    expect(mockUpdateKycStep).toHaveBeenCalled();
    expect(mockUpdateUserData).not.toHaveBeenCalled();
    expect(mockCreateKycLog).not.toHaveBeenCalled();
  });
});
