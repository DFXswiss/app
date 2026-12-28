// Component tests for the RealUnit referral admin detail screen: the single-relation read (never the
// whole list), action-button gating against the backend state machine, the required-reason guard, a
// successful action updating local state, the not-found path (404 and an id that names no relation),
// and late answers after an id change. ConfirmationOverlay and StyledButton are replaced with minimal
// test doubles so the screen's own action logic can be driven directly.

import type { JSX } from 'react';

let mockId = '1';
let mockPathname = '/realunit/referral/1';
jest.mock('react-router-dom', () => ({
  useParams: () => ({ id: mockId }),
  useLocation: () => ({ pathname: mockPathname }),
}));

// The API decides the manual prize (capability canGrantRealUnitManualPrize of GET /v2/user); granted unless a case
// withholds it.
let mockCanGrantManualPrize = true;
jest.mock('src/hooks/realunit-access.hook', () => ({
  useRealunitAccess: () => ({
    state: 'ready',
    capabilities: {
      dashboard: { available: true },
      quotes: { available: true },
      canConfirmPayment: false,
      canGrantManualPrize: mockCanGrantManualPrize,
      canManageTransferCostLimits: false,
    },
  }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { SM: 'sm', LG: 'lg' },
  StyledLoadingSpinner: () => <div>loading</div>,
  StyledButtonWidth: { FULL: 'full', MIN: 'min' },
  StyledButton: ({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) => (
    <button onClick={onClick} disabled={disabled}>
      {label}
    </button>
  ),
}));
jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div>{message}</div>,
}));
jest.mock('src/components/overlay/confirmation-overlay', () => ({
  ConfirmationOverlay: ({
    messageContent,
    confirmLabel,
    cancelLabel,
    onConfirm,
    onCancel,
  }: {
    messageContent?: JSX.Element;
    confirmLabel: string;
    cancelLabel: string;
    onConfirm: () => Promise<void>;
    onCancel: () => void;
  }) => (
    <div>
      {messageContent}
      <button onClick={() => onConfirm().catch(() => undefined)}>{`confirm:${confirmLabel}`}</button>
      <button onClick={onCancel}>{`cancel:${cancelLabel}`}</button>
    </div>
  ),
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));
const mockLayoutOptions = jest.fn();
jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => mockLayoutOptions(options),
}));

const mockNavigate = jest.fn();
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

const mockGetRelation = jest.fn();
const mockGetRelations = jest.fn();
const mockApprove = jest.fn();
const mockReject = jest.fn();
const mockManualPrize = jest.fn();
jest.mock('src/hooks/realunit-referral.hook', () => ({
  useRealunitReferral: () => ({
    getRelation: mockGetRelation,
    getRelations: mockGetRelations,
    approveRelation: mockApprove,
    rejectRelation: mockReject,
    createManualPrize: mockManualPrize,
  }),
}));
jest.mock('src/util/utils', () => ({ formatSwissDateTimeWithSeconds: (v: string) => v }));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  RealUnitCodeKind,
  RealUnitManualReviewStatus,
  RealUnitReferralRelationDetail,
} from 'src/dto/realunit-referral.dto';
import RealunitReferralDetailScreen from 'src/screens/realunit-referral-detail.screen';

const PENDING: RealUnitReferralRelationDetail = {
  id: 1,
  kind: RealUnitCodeKind.INVITE,
  userId: 10,
  code: 'AB12CD',
  credited: false,
  created: '2026-09-01T10:00:00Z',
  reviewStatus: RealUnitManualReviewStatus.PENDING,
};
const APPROVED: RealUnitReferralRelationDetail = {
  ...PENDING,
  id: 2,
  reviewStatus: RealUnitManualReviewStatus.APPROVED,
};
const PROMO: RealUnitReferralRelationDetail = {
  id: 3,
  kind: RealUnitCodeKind.PROMO,
  userId: 20,
  code: 'WOV2026',
  credited: true,
  qualifyingBuyReference: 'REALU-100003',
  created: '2026-10-01T10:00:00Z',
};

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void } {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('RealunitReferralDetailScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockId = '1';
    mockPathname = '/realunit/referral/1';
    mockCanGrantManualPrize = true;
  });

  // Only a session the API grants POST realunit/referral/admin/relations/:id/manual-prize sees the action (DFX internal
  // staff today); the review actions stay with every session that opens the dashboard.
  it('shows Award manual prize with the capability for an approved, uncredited relation', async () => {
    mockId = '2';
    mockGetRelation.mockResolvedValue(APPROVED);
    render(<RealunitReferralDetailScreen />);

    await waitFor(() => expect(screen.getByText('Award manual prize')).toBeInTheDocument());
  });

  it.each([['the RealUnit role'], ['Support'], ['a missing capability']])(
    'hides Award manual prize from %s (no capability) for an approved, uncredited relation',
    async () => {
      mockCanGrantManualPrize = false;
      mockId = '2';
      mockGetRelation.mockResolvedValue(APPROVED);
      render(<RealunitReferralDetailScreen />);

      await waitFor(() => expect(screen.getByText('AB12CD')).toBeInTheDocument());
      expect(screen.queryByText('Award manual prize')).not.toBeInTheDocument();
      expect(screen.getByText('Back')).toBeInTheDocument();
    },
  );

  it('shows Approve and Reject without the manual-prize capability and approves with its reason', async () => {
    mockCanGrantManualPrize = false;
    mockGetRelation.mockResolvedValue(PENDING);
    mockApprove.mockResolvedValue({ ...PENDING, reviewStatus: RealUnitManualReviewStatus.APPROVED });
    render(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(screen.getByText('Approve')).toBeInTheDocument());
    expect(screen.getByText('Reject')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Approve'));
    fireEvent.change(screen.getByPlaceholderText('Enter a reason'), { target: { value: 'checked' } });
    fireEvent.click(screen.getByText('confirm:Approve'));

    await waitFor(() => expect(mockApprove).toHaveBeenCalledWith(1, 'checked'));
    // Approved and uncredited now, but the manual prize stays hidden without the capability.
    await waitFor(() => expect(screen.queryByText('Approve')).not.toBeInTheDocument());
    expect(screen.queryByText('Award manual prize')).not.toBeInTheDocument();
  });

  it('loads the relation by its id from the single-relation read and never the list', async () => {
    const load = deferred<RealUnitReferralRelationDetail>();
    mockGetRelation.mockReturnValue(load.promise);
    render(<RealunitReferralDetailScreen />);

    await waitFor(() => expect(mockGetRelation).toHaveBeenCalledWith(1));
    expect(screen.getByText('loading')).toBeInTheDocument();

    await act(async () => load.resolve({ ...PENDING, qualifyingBuyReference: 'REALU-100001' }));

    expect(screen.getByText('AB12CD')).toBeInTheDocument();
    expect(screen.getByText('Remittance info')).toBeInTheDocument();
    expect(screen.getByText('REALU-100001')).toBeInTheDocument();
    expect(mockGetRelation).toHaveBeenCalledTimes(1);
    expect(mockGetRelations).not.toHaveBeenCalled();
  });

  it('shows a dash for the remittance info while the relation has no payment reference', async () => {
    mockGetRelation.mockResolvedValue(PENDING);
    render(<RealunitReferralDetailScreen />);

    await waitFor(() => expect(screen.getByText('AB12CD')).toBeInTheDocument());
    const row = screen.getByText('Remittance info').closest('tr');
    expect(row).toHaveTextContent('Remittance info-');
  });

  it('shows Approve/Reject (not manual prize) for a pending, uncredited relation', async () => {
    mockGetRelation.mockResolvedValue(PENDING);
    render(<RealunitReferralDetailScreen />);

    await waitFor(() => expect(screen.getByText('AB12CD')).toBeInTheDocument());
    expect(screen.getByText('Invite')).toBeInTheDocument();
    expect(screen.getByText('Open')).toBeInTheDocument();
    expect(screen.getByText('Referrer account')).toBeInTheDocument();
    expect(mockLayoutOptions).toHaveBeenCalledWith({ title: 'Referral Detail', backButton: true });
    expect(screen.getByText('Approve')).toBeInTheDocument();
    expect(screen.getByText('Reject')).toBeInTheDocument();
    expect(screen.queryByText('Award manual prize')).not.toBeInTheDocument();
  });

  it('shows only Award manual prize for an approved, uncredited relation', async () => {
    mockId = '2';
    mockGetRelation.mockResolvedValue(APPROVED);
    render(<RealunitReferralDetailScreen />);

    await waitFor(() => expect(screen.getByText('Award manual prize')).toBeInTheDocument());
    expect(mockGetRelation).toHaveBeenCalledWith(2);
    expect(screen.queryByText('Approve')).not.toBeInTheDocument();
    expect(screen.queryByText('Reject')).not.toBeInTheDocument();
  });

  it('requires a non-empty reason before calling the action', async () => {
    mockGetRelation.mockResolvedValue(PENDING);
    render(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(screen.getByText('Approve')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Approve'));
    fireEvent.click(screen.getByText('confirm:Approve')); // reason still empty

    await waitFor(() => expect(mockApprove).not.toHaveBeenCalled());
  });

  it('approves with the entered reason and shows the answered relation with its reference', async () => {
    mockGetRelation.mockResolvedValue(PENDING);
    mockApprove.mockResolvedValue({
      ...PENDING,
      reviewStatus: RealUnitManualReviewStatus.APPROVED,
      qualifyingBuyReference: 'REALU-200001',
    });
    render(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(screen.getByText('Approve')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Approve'));
    fireEvent.change(screen.getByPlaceholderText('Enter a reason'), { target: { value: 'looks legit' } });
    fireEvent.click(screen.getByText('confirm:Approve'));

    await waitFor(() => expect(mockApprove).toHaveBeenCalledWith(1, 'looks legit'));
    // after approval the relation is Approved+uncredited → manual prize becomes available
    await waitFor(() => expect(screen.getByText('Award manual prize')).toBeInTheDocument());
    expect(screen.getByText('REALU-200001')).toBeInTheDocument();
    expect(mockGetRelations).not.toHaveBeenCalled();
  });

  it('renders all optional fields and the review/reward history when present', async () => {
    const FULL: RealUnitReferralRelationDetail = {
      ...PENDING,
      guestAccountId: 501,
      guestName: 'Test Guest',
      qualifyingBuyReference: 'REALU-100001',
      referrerAccountId: 777,
      consumedAt: '2026-09-03T12:00:00Z',
      reviewStatus: RealUnitManualReviewStatus.APPROVED,
      credited: true,
      reviewedBy: 'clerk-a',
      reviewedAt: '2026-09-02T09:00:00Z',
      reviewReason: 'ok',
      manualRewardedBy: 'clerk-b',
      manualRewardedAt: '2026-09-04T08:00:00Z',
      manualRewardReason: 'paid',
    };
    mockGetRelation.mockResolvedValue(FULL);
    render(<RealunitReferralDetailScreen />);

    await waitFor(() => expect(screen.getByText('AB12CD')).toBeInTheDocument());
    expect(screen.getByText('501')).toBeInTheDocument();
    expect(screen.getByText('Test Guest')).toBeInTheDocument();
    expect(screen.getByText('REALU-100001')).toBeInTheDocument();
    expect(screen.getByText('777')).toBeInTheDocument();
    expect(screen.getByText('clerk-a')).toBeInTheDocument();
    expect(screen.getByText('clerk-b')).toBeInTheDocument();
    // credited + already rewarded → no action buttons
    expect(screen.queryByText('Award manual prize')).not.toBeInTheDocument();
    expect(screen.queryByText('Approve')).not.toBeInTheDocument();
  });

  it('rejects with the entered reason', async () => {
    mockGetRelation.mockResolvedValue(PENDING);
    mockReject.mockResolvedValue({ ...PENDING, reviewStatus: RealUnitManualReviewStatus.REJECTED });
    render(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(screen.getByText('Reject')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Reject'));
    fireEvent.change(screen.getByPlaceholderText('Enter a reason'), { target: { value: 'fraud' } });
    fireEvent.click(screen.getByText('confirm:Reject'));

    await waitFor(() => expect(mockReject).toHaveBeenCalledWith(1, 'fraud'));
  });

  it('awards a manual prize with the entered reason', async () => {
    mockId = '2';
    mockGetRelation.mockResolvedValue(APPROVED);
    mockManualPrize.mockResolvedValue({ ...APPROVED, credited: true });
    render(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(screen.getByText('Award manual prize')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Award manual prize'));
    fireEvent.change(screen.getByPlaceholderText('Enter a reason'), { target: { value: 'manual payout' } });
    fireEvent.click(screen.getByText('confirm:Award manual prize'));

    await waitFor(() => expect(mockManualPrize).toHaveBeenCalledWith(2, 'manual payout'));
    // credited now → no action buttons remain
    await waitFor(() => expect(screen.queryByText('Award manual prize')).not.toBeInTheDocument());
  });

  it('closes the overlay on cancel without calling an action', async () => {
    mockGetRelation.mockResolvedValue(PENDING);
    render(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(screen.getByText('Approve')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Approve'));
    expect(screen.getByText('cancel:Cancel')).toBeInTheDocument();
    fireEvent.click(screen.getByText('cancel:Cancel'));

    await waitFor(() => expect(screen.queryByText('cancel:Cancel')).not.toBeInTheDocument());
    expect(mockApprove).not.toHaveBeenCalled();
  });

  it('navigates back to the list', async () => {
    mockGetRelation.mockResolvedValue(PENDING);
    render(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(screen.getByText('AB12CD')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Back'));

    expect(mockNavigate).toHaveBeenCalledWith('/realunit/referral');
  });

  it('shows a promo redemption with its own title, its reference, no referrer row and back to the promo list', async () => {
    mockId = '3';
    mockPathname = '/realunit/promo/3';
    mockGetRelation.mockResolvedValue(PROMO);
    render(<RealunitReferralDetailScreen />);

    await waitFor(() => expect(screen.getByText('WOV2026')).toBeInTheDocument());
    expect(mockGetRelation).toHaveBeenCalledWith(3);
    expect(mockLayoutOptions).toHaveBeenCalledWith({ title: 'Promo redemption', backButton: true });
    expect(screen.getAllByText('Promo redemption').length).toBeGreaterThan(0);
    expect(screen.getByText('Promo')).toBeInTheDocument();
    expect(screen.getByText('REALU-100003')).toBeInTheDocument();
    expect(screen.queryByText('Referrer account')).not.toBeInTheDocument();
    expect(screen.queryByText('Approve')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Back'));
    expect(mockNavigate).toHaveBeenCalledWith('/realunit/promo');
  });

  it('moves an old referral link of a promo redemption to the promo route', async () => {
    mockId = '3';
    mockPathname = '/realunit/referral/3';
    mockGetRelation.mockResolvedValue(PROMO);
    render(<RealunitReferralDetailScreen />);

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/realunit/promo/3', { replace: true }));
  });

  it('moves an invite opened under the promo route to the referral route', async () => {
    mockId = String(PENDING.id);
    mockPathname = `/realunit/promo/${PENDING.id}`;
    mockGetRelation.mockResolvedValue(PENDING);
    render(<RealunitReferralDetailScreen />);

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith(`/realunit/referral/${PENDING.id}`, { replace: true }),
    );
  });

  it('translates a rejected review status', async () => {
    mockGetRelation.mockResolvedValue({ ...PENDING, reviewStatus: RealUnitManualReviewStatus.REJECTED });
    render(<RealunitReferralDetailScreen />);

    await waitFor(() => expect(screen.getByText('Rejected')).toBeInTheDocument());
  });

  it('shows "Relation not found" when the API answers 404', async () => {
    mockId = '999';
    const load = deferred<RealUnitReferralRelationDetail>();
    mockGetRelation.mockReturnValue(load.promise);
    render(<RealunitReferralDetailScreen />);

    await waitFor(() => expect(mockGetRelation).toHaveBeenCalledWith(999));
    await act(async () => load.reject({ statusCode: 404, message: 'Relation not found' }));

    expect(screen.getByText('Relation not found')).toBeInTheDocument();
    expect(screen.queryByText('loading')).not.toBeInTheDocument();
    expect(mockGetRelations).not.toHaveBeenCalled();
  });

  it('shows the error hint, not "Relation not found", for another API error', async () => {
    mockGetRelation.mockRejectedValue({ statusCode: 500, message: 'boom' });
    render(<RealunitReferralDetailScreen />);

    await waitFor(() => expect(screen.getByText('boom')).toBeInTheDocument());
    expect(screen.queryByText('Relation not found')).not.toBeInTheDocument();
  });

  it('shows the error hint for a failed request without a status', async () => {
    mockGetRelation.mockRejectedValue(new Error('network down'));
    render(<RealunitReferralDetailScreen />);

    await waitFor(() => expect(screen.getByText('network down')).toBeInTheDocument());
  });

  it('falls back to Unknown error when the read rejects without a message', async () => {
    mockGetRelation.mockRejectedValue({ message: undefined });
    render(<RealunitReferralDetailScreen />);

    await waitFor(() => expect(screen.getByText('Unknown error')).toBeInTheDocument());
  });

  it.each(['abc', '0', '-1', '1.5', ''])(
    'shows "Relation not found" without a request for the path id %p',
    async (id) => {
      mockId = id;
      render(<RealunitReferralDetailScreen />);

      await waitFor(() => expect(screen.getByText('Relation not found')).toBeInTheDocument());
      expect(mockGetRelation).not.toHaveBeenCalled();
      expect(mockGetRelations).not.toHaveBeenCalled();
    },
  );

  it('ignores the late answer for an id the screen has left', async () => {
    const first = deferred<RealUnitReferralRelationDetail>();
    const second = deferred<RealUnitReferralRelationDetail>();
    mockGetRelation.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { rerender } = render(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(mockGetRelation).toHaveBeenCalledWith(1));

    mockId = '2';
    rerender(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(mockGetRelation).toHaveBeenCalledWith(2));

    await act(async () => second.resolve(APPROVED));
    expect(screen.getByText('Award manual prize')).toBeInTheDocument();

    // The answer for relation 1 arrives after the switch: it must not replace relation 2.
    await act(async () => first.resolve(PENDING));
    expect(screen.getByText('Award manual prize')).toBeInTheDocument();
    expect(screen.queryByText('Approve')).not.toBeInTheDocument();
  });

  it('ignores a late failure for an id the screen has left', async () => {
    const first = deferred<RealUnitReferralRelationDetail>();
    mockGetRelation.mockReturnValueOnce(first.promise).mockResolvedValueOnce(APPROVED);
    const { rerender } = render(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(mockGetRelation).toHaveBeenCalledWith(1));

    mockId = '2';
    rerender(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(screen.getByText('Award manual prize')).toBeInTheDocument());

    await act(async () => first.reject({ statusCode: 404, message: 'Relation not found' }));
    expect(screen.queryByText('Relation not found')).not.toBeInTheDocument();
    expect(screen.getByText('Award manual prize')).toBeInTheDocument();
  });

  it('shows the current answer after A → B → A and ignores the late answers of both earlier reads', async () => {
    const firstA = deferred<RealUnitReferralRelationDetail>();
    const b = deferred<RealUnitReferralRelationDetail>();
    const secondA = deferred<RealUnitReferralRelationDetail>();
    mockGetRelation
      .mockReturnValueOnce(firstA.promise)
      .mockReturnValueOnce(b.promise)
      .mockReturnValueOnce(secondA.promise);
    const { rerender } = render(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(mockGetRelation).toHaveBeenCalledTimes(1));

    mockId = '2';
    rerender(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(mockGetRelation).toHaveBeenCalledTimes(2));
    mockId = '1';
    rerender(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(mockGetRelation).toHaveBeenCalledTimes(3));

    await act(async () => secondA.resolve({ ...PENDING, qualifyingBuyReference: 'REALU-CURRENT' }));
    expect(screen.getByText('REALU-CURRENT')).toBeInTheDocument();

    await act(async () => b.resolve(APPROVED));
    await act(async () => firstA.resolve({ ...PENDING, qualifyingBuyReference: 'REALU-STALE' }));
    expect(screen.getByText('REALU-CURRENT')).toBeInTheDocument();
    expect(screen.queryByText('REALU-STALE')).not.toBeInTheDocument();
    expect(screen.queryByText('Award manual prize')).not.toBeInTheDocument();
  });

  it('drops the answer of an action on A once the screen moved to B', async () => {
    const approve = deferred<RealUnitReferralRelationDetail>();
    const B: RealUnitReferralRelationDetail = { ...PENDING, id: 4, code: 'CODE-B' };
    mockGetRelation.mockResolvedValueOnce(PENDING).mockResolvedValueOnce(B);
    mockApprove.mockReturnValue(approve.promise);
    const { rerender } = render(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(screen.getByText('Approve')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Approve'));
    fireEvent.change(screen.getByPlaceholderText('Enter a reason'), { target: { value: 'reason for A' } });
    fireEvent.click(screen.getByText('confirm:Approve'));
    await waitFor(() => expect(mockApprove).toHaveBeenCalledWith(1, 'reason for A'));

    mockId = '4';
    mockPathname = '/realunit/referral/4';
    rerender(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(screen.getByText('CODE-B')).toBeInTheDocument());

    // The answer for A arrives on B's screen: B stays shown and nothing navigates.
    await act(async () =>
      approve.resolve({
        ...PROMO,
        id: 1,
        reviewStatus: RealUnitManualReviewStatus.APPROVED,
        qualifyingBuyReference: 'REALU-STALE',
      }),
    );
    expect(screen.getByText('CODE-B')).toBeInTheDocument();
    expect(screen.queryByText('REALU-STALE')).not.toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByText('Approve')).not.toBeDisabled();
    // B is not the acted-on relation, so it is not read again.
    expect(mockGetRelation).toHaveBeenCalledTimes(2);
  });

  it('drops the answer of an action on A after A → B → A and reads A again once that action succeeded', async () => {
    const approve = deferred<RealUnitReferralRelationDetail>();
    const B: RealUnitReferralRelationDetail = { ...PENDING, id: 4, code: 'CODE-B' };
    mockGetRelation
      .mockResolvedValueOnce(PENDING)
      .mockResolvedValueOnce(B)
      // the read on the return to A runs while the approve is still in flight, so it shows A before the approve
      .mockResolvedValueOnce({ ...PENDING, qualifyingBuyReference: 'REALU-FRESH' })
      .mockResolvedValueOnce({
        ...PENDING,
        reviewStatus: RealUnitManualReviewStatus.APPROVED,
        qualifyingBuyReference: 'REALU-RELOADED',
      });
    mockApprove.mockReturnValue(approve.promise);
    const { rerender } = render(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(screen.getByText('Approve')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Approve'));
    fireEvent.change(screen.getByPlaceholderText('Enter a reason'), { target: { value: 'reason for A' } });
    fireEvent.click(screen.getByText('confirm:Approve'));
    await waitFor(() => expect(mockApprove).toHaveBeenCalledWith(1, 'reason for A'));

    mockId = '4';
    rerender(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(screen.getByText('CODE-B')).toBeInTheDocument());
    mockId = '1';
    rerender(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(screen.getByText('REALU-FRESH')).toBeInTheDocument());
    expect(mockGetRelation).toHaveBeenCalledTimes(3);

    await act(async () =>
      approve.resolve({
        ...PENDING,
        reviewStatus: RealUnitManualReviewStatus.APPROVED,
        qualifyingBuyReference: 'REALU-STALE',
      }),
    );
    // The answer itself is not shown; the shown relation is read again and the read after the approve wins.
    await waitFor(() => expect(screen.getByText('REALU-RELOADED')).toBeInTheDocument());
    expect(mockGetRelation).toHaveBeenCalledTimes(4);
    expect(mockGetRelation).toHaveBeenLastCalledWith(1);
    expect(screen.queryByText('REALU-STALE')).not.toBeInTheDocument();
    expect(screen.queryByText('REALU-FRESH')).not.toBeInTheDocument();
    expect(screen.queryByText('Approve')).not.toBeInTheDocument();
    expect(screen.getByText('Award manual prize')).toBeInTheDocument();
  });

  it('closes a dialog opened for A and clears its reason when the screen moves to B', async () => {
    const B: RealUnitReferralRelationDetail = { ...PENDING, id: 4, code: 'CODE-B' };
    mockGetRelation.mockResolvedValueOnce(PENDING).mockResolvedValueOnce(B);
    const { rerender } = render(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(screen.getByText('Approve')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Reject'));
    fireEvent.change(screen.getByPlaceholderText('Enter a reason'), { target: { value: 'reason for A' } });

    mockId = '4';
    rerender(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(screen.getByText('CODE-B')).toBeInTheDocument());

    expect(screen.queryByText('confirm:Reject')).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue('reason for A')).not.toBeInTheDocument();

    // A new dialog on B starts with an empty reason.
    fireEvent.click(screen.getByText('Reject'));
    expect(screen.getByPlaceholderText('Enter a reason')).toHaveValue('');
    expect(mockReject).not.toHaveBeenCalled();
  });

  it('keeps the overlay open when cancel is pressed while the action is still running', async () => {
    mockGetRelation.mockResolvedValue(PENDING);
    mockApprove.mockReturnValue(new Promise(() => undefined));
    render(<RealunitReferralDetailScreen />);
    await waitFor(() => expect(screen.getByText('Approve')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Approve'));
    fireEvent.change(screen.getByPlaceholderText('Enter a reason'), { target: { value: 'looks legit' } });
    fireEvent.click(screen.getByText('confirm:Approve'));
    await waitFor(() => expect(mockApprove).toHaveBeenCalledWith(1, 'looks legit'));

    fireEvent.click(screen.getByText('cancel:Cancel'));

    expect(screen.getByText('cancel:Cancel')).toBeInTheDocument();
  });
});
