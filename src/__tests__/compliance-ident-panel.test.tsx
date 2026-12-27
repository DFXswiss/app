// The Ident panel of the KYC review shows and decides the step findLatestStep picks: an open review first, then the
// account's own steps, then the newest row. The API counts the sequence number per name and type, so a new video
// ident can carry a lower number than an older auto ident.

import { fireEvent, render, screen } from '@testing-library/react';
import { IdentPanel } from 'src/components/compliance/ident-panel';
import type { ComplianceUserData, KycStepInfo } from 'src/hooks/compliance.hook';

const mockStaff: { name?: string; isLoading: boolean; error?: string } = { name: 'Test Clerk', isLoading: false };

jest.mock('src/hooks/staff-verified-name.hook', () => ({
  useStaffVerifiedName: () => mockStaff,
}));

const HINT = 'Steps im Status Manual Review können akzeptiert oder abgelehnt werden.';

function step(overrides: Partial<KycStepInfo> & Pick<KycStepInfo, 'id' | 'status' | 'sequenceNumber'>): KycStepInfo {
  return { name: 'Ident', created: '2026-01-01T00:00:00.000Z', ...overrides };
}

function data(kycSteps: KycStepInfo[]): ComplianceUserData {
  return {
    userData: { id: 42 },
    kycSteps,
    kycFiles: [],
    ipLogs: [],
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
  } as unknown as ComplianceUserData;
}

function renderPanel(kycSteps: KycStepInfo[]): jest.Mock {
  const onSave = jest.fn().mockResolvedValue(undefined);
  render(<IdentPanel data={data(kycSteps)} onOpenFile={jest.fn()} onSave={onSave} isSaving={false} />);
  return onSave;
}

beforeEach(() => {
  mockStaff.name = 'Test Clerk';
  mockStaff.isLoading = false;
});

describe('IdentPanel step lookup', () => {
  it('offers accept and reject for a new video ident in ManualReview beside a completed auto ident', () => {
    const onSave = renderPanel([
      step({ id: 10, status: 'Completed', sequenceNumber: 1, type: 'SumsubAuto', comment: 'auto ident' }),
      step({ id: 20, status: 'ManualReview', sequenceNumber: 0, type: 'SumsubVideo', comment: 'video ident' }),
    ]);

    expect(screen.getByText('Identifikation wird:')).toBeInTheDocument();
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
    expect(screen.getByText('video ident')).toBeInTheDocument();
    expect(screen.queryByText('auto ident')).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Akzeptiert' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(onSave).toHaveBeenCalledWith(20, 'Completed', 'Test Clerk', 'Ident', undefined);
  });

  it('decides an open review, not a newer completed ident', () => {
    const onSave = renderPanel([
      step({ id: 1, status: 'ManualReview', sequenceNumber: 0 }),
      step({ id: 2, status: 'Completed', sequenceNumber: 1 }),
    ]);

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Akzeptiert' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(onSave).toHaveBeenCalledWith(1, 'Completed', 'Test Clerk', 'Ident', undefined);
  });

  it('shows the account own ident, not an inherited completed one with a higher id', () => {
    renderPanel([
      step({ id: 9, status: 'Completed', sequenceNumber: -101, comment: 'inherited ident' }),
      step({ id: 4, status: 'Failed', sequenceNumber: 0, comment: 'own ident' }),
    ]);

    expect(screen.getByText('own ident')).toBeInTheDocument();
    expect(screen.queryByText('inherited ident')).not.toBeInTheDocument();
    expect(screen.getByText(HINT)).toBeInTheDocument();
  });

  it('offers accept and reject for an inherited open review beside an own completed ident', () => {
    const onSave = renderPanel([
      step({ id: 8, status: 'Completed', sequenceNumber: 0 }),
      step({ id: 2, status: 'ManualReview', sequenceNumber: -101 }),
    ]);

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Akzeptiert' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(onSave).toHaveBeenCalledWith(2, 'Completed', 'Test Clerk', 'Ident', undefined);
  });

  it('shows a single completed ident without a decision', () => {
    renderPanel([step({ id: 1, status: 'Completed', sequenceNumber: 0 })]);
    expect(screen.getByText(HINT)).toBeInTheDocument();
    expect(screen.queryByText('Identifikation wird:')).not.toBeInTheDocument();
  });

  it('says so without an ident step', () => {
    renderPanel([step({ id: 1, name: 'LegalEntity', status: 'ManualReview', sequenceNumber: 0 })]);
    expect(screen.getByText('Kein KYC-Step vorhanden für diese Prüfung.')).toBeInTheDocument();
  });

  // After a decision the screen reads the account again; with two idents in review the panel then shows the other one,
  // and the draft of the first (decision and reason) must not stay for it.
  it('starts the next ident in review with an empty draft after the read-back of a decision', () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const first = step({ id: 20, status: 'ManualReview', sequenceNumber: 0, type: 'SumsubVideo' });
    const second = step({ id: 10, status: 'ManualReview', sequenceNumber: 1, type: 'SumsubAuto' });
    const { rerender } = render(
      <IdentPanel data={data([first, second])} onOpenFile={jest.fn()} onSave={onSave} isSaving={false} />,
    );

    const [decision] = screen.getAllByRole('combobox');
    fireEvent.change(decision, { target: { value: 'Abgelehnt' } });
    fireEvent.change(screen.getAllByRole('combobox')[1], { target: { value: 'Name mismatch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(onSave).toHaveBeenLastCalledWith(20, 'Failed', 'Test Clerk', 'Ident', 'Name mismatch');

    rerender(
      <IdentPanel
        data={data([{ ...first, status: 'Failed', comment: 'Name mismatch' }, second])}
        onOpenFile={jest.fn()}
        onSave={onSave}
        isSaving={false}
      />,
    );

    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    expect(screen.getByRole('combobox')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Akzeptiert' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(onSave).toHaveBeenLastCalledWith(10, 'Completed', 'Test Clerk', 'Ident', undefined);
  });

  it('keeps the draft while the step stays the same', () => {
    const open = step({ id: 20, status: 'ManualReview', sequenceNumber: 0 });
    const { rerender } = render(
      <IdentPanel data={data([open])} onOpenFile={jest.fn()} onSave={jest.fn()} isSaving={false} />,
    );
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Akzeptiert' } });

    rerender(<IdentPanel data={data([{ ...open }])} onOpenFile={jest.fn()} onSave={jest.fn()} isSaving />);

    expect(screen.getByRole('combobox')).toHaveValue('Akzeptiert');
  });

  it('reads the nationality of the open NationalityData review', () => {
    renderPanel([
      step({ id: 1, status: 'Completed', sequenceNumber: 0 }),
      step({
        id: 2,
        name: 'NationalityData',
        status: 'ManualReview',
        sequenceNumber: 0,
        result: '{"nationality":{"name":"Switzerland"}}',
      }),
      step({
        id: 3,
        name: 'NationalityData',
        status: 'Completed',
        sequenceNumber: 1,
        result: '{"nationality":{"name":"Germany"}}',
      }),
    ]);
    expect(screen.getByText('Switzerland')).toBeInTheDocument();
    expect(screen.queryByText('Germany')).not.toBeInTheDocument();
  });
});
