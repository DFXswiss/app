// The Freigabe panel decides the step the screen hands it. When that step changes under the open tab (after a decision
// the read-back can name another attempt in review), its editor starts with a clean draft, so the decision and the
// fields filled in for one step are never saved against another.

import { fireEvent, render, screen } from '@testing-library/react';
import { ComplianceReviewFreigabePanel } from 'src/components/compliance/freigabe-panel';
import type { KycStepInfo, UserDataDetail } from 'src/hooks/compliance.hook';

jest.mock('src/hooks/staff-verified-name.hook', () => ({
  useStaffVerifiedName: () => ({ name: 'Test Clerk', isLoading: false }),
}));

function step(id: number, status = 'ManualReview'): KycStepInfo {
  return { id, name: 'DfxApproval', status, sequenceNumber: 0, created: '2026-01-01T00:00:00.000Z' };
}

const USER_DATA = {
  id: 42,
  accountType: 'Organization',
  firstname: 'Test',
  surname: 'Customer',
  organization: { name: 'Muster AG' },
} as unknown as UserDataDetail;

function selectOf(label: string): HTMLSelectElement {
  return screen.getByText(label).closest('tr')?.querySelector('select') as HTMLSelectElement;
}

function renderPanel(shown: KycStepInfo, onSave: jest.Mock): (next: KycStepInfo) => void {
  const props = { userData: USER_DATA, kycSteps: [], kycFiles: [], onOpenFile: jest.fn(), onSave, isSaving: false };
  const { rerender } = render(<ComplianceReviewFreigabePanel {...props} step={shown} />);
  return (next) => rerender(<ComplianceReviewFreigabePanel {...props} step={next} />);
}

describe('ComplianceReviewFreigabePanel after the read-back of a decision', () => {
  it('starts the next approval step with an empty draft', () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const reload = renderPanel(step(8), onSave);

    fireEvent.change(selectOf('Complex organization structure:'), { target: { value: 'Ja' } });
    fireEvent.change(selectOf('amlAccountType:'), { target: { value: 'Sitzgesellschaft' } });
    for (const field of screen.getAllByRole('textbox')) fireEvent.change(field, { target: { value: 'Entwurf' } });
    fireEvent.change(selectOf('Finaler Entscheid:'), { target: { value: 'Abgelehnt' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(onSave.mock.calls[0][0]).toEqual(expect.objectContaining({ stepId: 8, status: 'Failed' }));

    // the screen now hands over the other attempt in review
    reload(step(7));

    expect(selectOf('Finaler Entscheid:')).toHaveValue('');
    expect(selectOf('Complex organization structure:')).toHaveValue('');
    expect(selectOf('amlAccountType:')).toHaveValue('');
    for (const field of screen.getAllByRole('textbox')) expect(field).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();

    fireEvent.change(selectOf('Finaler Entscheid:'), { target: { value: 'Akzeptiert' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    const saved = onSave.mock.calls[1][0];
    expect(saved.stepId).toBe(7);
    expect(saved.status).toBe('Completed');
    expect(saved.comment).toBeUndefined();
    expect(saved.userDataUpdate).toEqual({ depositLimit: 100000 });
    expect(saved.pdfData).toEqual({ finalDecision: 'Akzeptiert', processedBy: 'Test Clerk', depositLimit: '100000' });
  });

  it('keeps the draft while the step stays the same', () => {
    const open = step(8);
    const reload = renderPanel(open, jest.fn());
    fireEvent.change(selectOf('Finaler Entscheid:'), { target: { value: 'Abgelehnt' } });
    fireEvent.change(selectOf('Complex organization structure:'), { target: { value: 'Ja' } });

    reload({ ...open });

    expect(selectOf('Finaler Entscheid:')).toHaveValue('Abgelehnt');
    expect(selectOf('Complex organization structure:')).toHaveValue('Ja');
  });
});
