// After a decision the screen reads the account again. With two change requests of one name in review, the Stammdaten
// section then shows the other one: its editor starts with a clean draft, so the decision and the comment chosen for the
// first request are never saved against the second.

import { fireEvent, render, screen } from '@testing-library/react';
import { StammdatenPanel } from 'src/components/compliance/stammdaten-panel';
import type { ComplianceUserData, KycStepInfo } from 'src/hooks/compliance.hook';

jest.mock('src/hooks/staff-verified-name.hook', () => ({
  useStaffVerifiedName: () => ({ name: 'Test Clerk', isLoading: false }),
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ countries: [] }),
}));

function step(overrides: Partial<KycStepInfo> & Pick<KycStepInfo, 'id' | 'status' | 'sequenceNumber'>): KycStepInfo {
  return { name: 'NameChange', created: '2026-01-01T00:00:00.000Z', ...overrides };
}

function data(kycSteps: KycStepInfo[]): ComplianceUserData {
  return {
    userData: { id: 42, accountType: 'Personal' },
    kycSteps,
    kycFiles: [],
  } as unknown as ComplianceUserData;
}

function decisionSelect(): HTMLSelectElement {
  return screen.getByText('Entscheid:').parentElement?.querySelector('select') as HTMLSelectElement;
}

function renderPanel(kycSteps: KycStepInfo[], onSave: jest.Mock): (next: KycStepInfo[]) => void {
  const { rerender } = render(
    <StammdatenPanel data={data(kycSteps)} onOpenFile={jest.fn()} onSave={onSave} isSaving={false} />,
  );
  return (next) =>
    rerender(<StammdatenPanel data={data(next)} onOpenFile={jest.fn()} onSave={onSave} isSaving={false} />);
}

describe('StammdatenPanel after the read-back of a decision', () => {
  it('starts the next change request in review with an empty draft', () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const first = step({ id: 5, status: 'ManualReview', sequenceNumber: 1 });
    const second = step({ id: 3, status: 'ManualReview', sequenceNumber: 0 });
    const reload = renderPanel([first, second], onSave);

    fireEvent.change(decisionSelect(), { target: { value: 'Abgelehnt' } });
    fireEvent.change(screen.getByPlaceholderText('Ablehnungsgrund...'), { target: { value: 'Falscher Name' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(onSave).toHaveBeenLastCalledWith(
      5,
      'Failed',
      'Test Clerk',
      'NameChange',
      'Falscher Name',
      JSON.stringify({ complianceReview: { decision: 'Abgelehnt', rejectionComment: 'Falscher Name' } }),
    );

    reload([{ ...first, status: 'Failed', comment: 'Falscher Name' }, second]);

    expect(decisionSelect()).toHaveValue('');
    expect(screen.queryByPlaceholderText('Ablehnungsgrund...')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();

    fireEvent.change(decisionSelect(), { target: { value: 'Akzeptiert' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(onSave).toHaveBeenLastCalledWith(
      3,
      'Completed',
      'Test Clerk',
      'NameChange',
      undefined,
      JSON.stringify({ complianceReview: { decision: 'Akzeptiert' } }),
    );
  });

  it('keeps the draft while the step stays the same', () => {
    const open = step({ id: 5, status: 'ManualReview', sequenceNumber: 0 });
    const reload = renderPanel([open], jest.fn());
    fireEvent.change(decisionSelect(), { target: { value: 'Abgelehnt' } });
    fireEvent.change(screen.getByPlaceholderText('Ablehnungsgrund...'), { target: { value: 'Falscher Name' } });

    reload([{ ...open }]);

    expect(decisionSelect()).toHaveValue('Abgelehnt');
    expect(screen.getByPlaceholderText('Ablehnungsgrund...')).toHaveValue('Falscher Name');
  });
});
