// From the Pending Reviews overview to the review of one self-certification, through the real navigation hook and a
// router: the item's own tab and step reach the address of the review, whatever the overview's address carries, and
// the review shows and decides exactly that step.

const mockGetPendingReviewItems = jest.fn();
const mockGetUserData = jest.fn();
const mockUpdateKycStep = jest.fn();
const mockCreateKycLog = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  PendingReviewType: { KYC_STEP: 'KycStep', BANK_DATA: 'BankData' },
  PendingReviewStatus: { MANUAL_REVIEW: 'ManualReview', INTERNAL_REVIEW: 'InternalReview' },
  KycStatus: { CHECK: 'Check', COMPLETED: 'Completed' },
  CheckStatus: { PENDING: 'Pending' },
  AmlReason: { MANUAL_CHECK: 'ManualCheck', NA: 'Na' },
}));
jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'LG' },
  StyledLoadingSpinner: () => <div>loading</div>,
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));
jest.mock('src/contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ redirectPath: undefined, setRedirectPath: jest.fn(), params: {} }),
}));

jest.mock('src/hooks/guard.hook', () => ({ useComplianceGuard: jest.fn() }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: jest.fn() }));
jest.mock('src/hooks/split-pane.hook', () => ({
  useSplitPane: () => ({ containerRef: { current: null }, splitPercent: 60, handleSplitDrag: jest.fn() }),
}));
jest.mock('src/hooks/compliance.hook', () => ({
  useCompliance: () => ({
    getPendingReviewItems: mockGetPendingReviewItems,
    getUserData: mockGetUserData,
    updateKycStep: mockUpdateKycStep,
    createKycLog: mockCreateKycLog,
  }),
}));

jest.mock('src/components/compliance/collapsible-section', () => ({
  CollapsibleSection: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
}));
jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div>error:{message}</div>,
}));
jest.mock('src/components/compliance/compliance-review-header', () => ({
  ComplianceReviewHeader: ({ userData }: { userData: { id: number } }) => <span>account-{userData.id}</span>,
}));
jest.mock('src/components/compliance/compliance-review-panel', () => ({
  ComplianceReviewPanel: ({
    step,
    onSave,
  }: {
    step?: { id: number };
    onSave: (stepId: number, status: string, clerk: string, description: string) => Promise<void>;
  }) => (
    <button type="button" onClick={() => void onSave(step?.id as number, 'Completed', 'Clerk', 'TaxResidence')}>
      review-save-{step?.id}
    </button>
  ),
}));
jest.mock('src/components/compliance/freigabe-panel', () => ({ ComplianceReviewFreigabePanel: () => null }));
jest.mock('src/components/compliance/stammdaten-panel', () => ({ StammdatenPanel: () => null }));
jest.mock('src/components/compliance/ident-panel', () => ({ IdentPanel: () => null }));
jest.mock('src/components/compliance/bank-data-panel', () => ({ BankDataReviewPanel: () => null }));
jest.mock('src/components/compliance/aml-check-panel', () => ({ AmlCheckPendingPanel: () => null }));
jest.mock('src/components/compliance/file-preview-panel', () => ({ FilePreviewPanel: () => null }));

import { PendingReviewType } from '@dfx.swiss/react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { JSX } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { PendingReviewsSection } from 'src/components/compliance/pending-reviews-section';
import { FeatureFlags } from 'src/config/feature-flags';
import type { ComplianceUserData, KycStepInfo } from 'src/hooks/compliance.hook';
import ComplianceReviewScreen from 'src/screens/compliance-review.screen';

const TINS: Record<number, string> = { 21: '11-111/1111', 22: '22-222/2222' };

function taxStep(id: number, sequenceNumber: number): KycStepInfo {
  return {
    id,
    name: 'TaxResidence',
    status: 'ManualReview',
    sequenceNumber,
    result: JSON.stringify({
      accountType: 'Personal',
      taxResidences: [{ country: { id: 2, symbol: 'AT' }, tin: TINS[id] }],
      confirmed: true,
    }),
    created: '2026-01-01',
  };
}

function account(): ComplianceUserData {
  return {
    userData: { id: 7, kycStatus: 'Completed', accountType: 'Personal' },
    kycSteps: [taxStep(21, 1), taxStep(22, 2)],
    kycFiles: [],
    bankDatas: [],
    transactions: [],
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
}

function Address(): JSX.Element {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{`${pathname}${search}`}</output>;
}

function address(): { pathname: string; params: Record<string, string> } {
  const [pathname, search = ''] = (screen.getByTestId('address').textContent as string).split('?');
  return { pathname, params: Object.fromEntries(new URLSearchParams(search)) };
}

function renderOverviewAt(start: string): void {
  render(
    <MemoryRouter initialEntries={[start]}>
      <Address />
      <Routes>
        <Route
          path="/compliance"
          element={
            <PendingReviewsSection
              entries={[{ type: PendingReviewType.KYC_STEP, name: 'TaxResidence', manualReview: 2, internalReview: 0 }]}
            />
          }
        />
        <Route path="/compliance/user/:id/kyc" element={<ComplianceReviewScreen />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function openItem(stepId: number): Promise<void> {
  const row = screen
    .getAllByRole('row')
    .find((r) => within(r).queryAllByRole('cell')[1]?.textContent === 'TaxResidence');
  fireEvent.click(row as HTMLElement);
  // the items carry the date of their step: 22 first, 21 second
  const items = await screen.findAllByText('Fixture User');
  expect(items).toHaveLength(2);
  fireEvent.click(items[stepId === 22 ? 0 : 1]);
  await screen.findByText('account-7');
}

describe('from a Pending Reviews item to the review of its step', () => {
  const shippedInternalPages = FeatureFlags.internalPages;

  afterAll(() => {
    FeatureFlags.internalPages = shippedInternalPages;
  });

  beforeEach(() => {
    // the real navigation opens a staff page only while the switch internalPages is on
    FeatureFlags.internalPages = true;
    jest.clearAllMocks();
    mockGetPendingReviewItems.mockResolvedValue([
      { id: 22, userDataId: 7, userName: 'Fixture User', date: '2026-09-12' },
      { id: 21, userDataId: 7, userName: 'Fixture User', date: '2026-09-11' },
    ]);
    mockGetUserData.mockImplementation(() => Promise.resolve(account()));
    mockUpdateKycStep.mockResolvedValue(undefined);
    mockCreateKycLog.mockResolvedValue(undefined);
  });

  it.each([
    ['another step and another tab', '/compliance?step=22&tab=ident', 21, 22],
    ['another step and the same tab', '/compliance?tab=taxResidence&step=21', 22, 21],
    ['a step no account has and an unknown tab', '/compliance?step=99&tab=nothing', 21, 22],
    ['no parameter', '/compliance', 22, 21],
  ])(
    'opens the item on its own tab and step when the overview address carries %s',
    async (_case, start, stepId, otherId) => {
      renderOverviewAt(start);

      await openItem(stepId);

      expect(address()).toEqual({
        pathname: '/compliance/user/7/kyc',
        params: { tab: 'taxResidence', step: String(stepId) },
      });
      expect(screen.getByText(TINS[stepId])).toBeInTheDocument();
      expect(screen.queryByText(TINS[otherId])).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: `review-save-${stepId}` }));

      await waitFor(() => expect(mockCreateKycLog).toHaveBeenCalledTimes(1));
      expect(mockUpdateKycStep.mock.calls).toEqual([
        [stepId, { status: 'Completed', comment: undefined, result: undefined }],
      ]);
      expect(mockCreateKycLog.mock.calls[0][0]).toBe(7);
    },
  );

  it('keeps a parameter of the overview address that the item does not name', async () => {
    renderOverviewAt('/compliance?lang=de&step=22');

    await openItem(21);

    expect(address()).toEqual({
      pathname: '/compliance/user/7/kyc',
      params: { lang: 'de', tab: 'taxResidence', step: '21' },
    });
    expect(screen.getByText(TINS[21])).toBeInTheDocument();
  });
});
