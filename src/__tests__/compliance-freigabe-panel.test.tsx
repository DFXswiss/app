// The Freigabe panel decides the step the screen hands it. When that step changes under the open tab (after a decision
// the read-back can name another attempt in review), its editor starts with a clean draft, so the decision and the
// fields filled in for one step are never saved against another.
//
// With several attempts of a predecessor step, the derived decisions and the data the panel shows all come from the
// attempt findLatestStep picks: an attempt in ManualReview first, the account's own attempts (sequenceNumber >= 0)
// before inherited ones, then the highest id. Most attempts below carry the lower sequenceNumber on the attempt that
// must win, so a lookup by the highest sequenceNumber would show the other one.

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

// --- Competing attempts of the predecessor steps ---

function attempt(name: string, id: number, status: string, sequenceNumber: number, result?: unknown): KycStepInfo {
  return {
    id,
    name,
    status,
    sequenceNumber,
    created: '2026-01-01T00:00:00.000Z',
    result: result === undefined ? undefined : JSON.stringify(result),
  };
}

// null renders the panel without an approval step
function renderWithSteps(kycSteps: KycStepInfo[], approval: KycStepInfo | null = step(100)): void {
  render(
    <ComplianceReviewFreigabePanel
      step={approval ?? undefined}
      userData={USER_DATA}
      kycSteps={kycSteps}
      kycFiles={[]}
      onOpenFile={jest.fn()}
      onSave={jest.fn()}
      isSaving={false}
    />,
  );
}

function rowOf(label: string): HTMLTableRowElement {
  return screen.getByText(label).closest('tr') as HTMLTableRowElement;
}

// the read-only decision a document row derives from its predecessor step ('' while undecided)
function decisionOf(label: string): string {
  return rowOf(label).cells[2].textContent ?? '';
}

function infoValue(label: string): string {
  return rowOf(label).cells[1].textContent ?? '';
}

const COMMERCIAL_REGISTER = 'Entscheid zum Handelsregisterauszug:';
const AUTHORITY = 'Entscheid zur Vollmacht:';
const STOCK_REGISTER = 'Entscheid zum Aktienbuch:';

describe('ComplianceReviewFreigabePanel derives its decisions from the attempt findLatestStep picks', () => {
  it('shows an open attempt as undecided beside a settled one, older or newer', () => {
    renderWithSteps([
      attempt('OwnerDirectory', 10, 'Completed', 1),
      attempt('OwnerDirectory', 11, 'ManualReview', 0),
      attempt('LegalEntity', 12, 'Failed', 2, { legalEntity: 'AG' }),
      attempt('LegalEntity', 13, 'ManualReview', 1, { legalEntity: 'AG' }),
      // the attempt in review wins over a newer settled one as well
      attempt('Authority', 14, 'ManualReview', 0),
      attempt('Authority', 15, 'Completed', 1),
    ]);

    expect(decisionOf(STOCK_REGISTER)).toBe('');
    expect(decisionOf(COMMERCIAL_REGISTER)).toBe('');
    expect(decisionOf(AUTHORITY)).toBe('');
  });

  it("shows the account's own attempt beside a newer inherited one", () => {
    renderWithSteps([
      attempt('OwnerDirectory', 30, 'Failed', -1),
      attempt('OwnerDirectory', 20, 'Completed', 0),
      attempt('LegalEntity', 21, 'Failed', 0, { legalEntity: 'AG' }),
      attempt('LegalEntity', 31, 'Completed', -2, { legalEntity: 'AG' }),
      attempt('Authority', 32, 'Failed', -1),
      attempt('Authority', 22, 'Completed', 0),
    ]);

    expect(decisionOf(STOCK_REGISTER)).toBe('Akzeptiert');
    expect(decisionOf(COMMERCIAL_REGISTER)).toBe('Abgelehnt');
    expect(decisionOf(AUTHORITY)).toBe('Akzeptiert');
  });

  it('shows an inherited attempt in review as undecided beside an own settled one', () => {
    renderWithSteps([
      attempt('OwnerDirectory', 20, 'Completed', 0),
      attempt('OwnerDirectory', 30, 'ManualReview', -1),
      attempt('LegalEntity', 21, 'Completed', 0, { legalEntity: 'AG' }),
      attempt('LegalEntity', 31, 'ManualReview', -1, { legalEntity: 'AG' }),
      attempt('Authority', 22, 'Failed', 0),
      attempt('Authority', 32, 'ManualReview', -1),
    ]);

    expect(decisionOf(STOCK_REGISTER)).toBe('');
    expect(decisionOf(COMMERCIAL_REGISTER)).toBe('');
    expect(decisionOf(AUTHORITY)).toBe('');
  });

  it('follows the newest id among settled own attempts', () => {
    renderWithSteps([
      attempt('OwnerDirectory', 40, 'Completed', 1),
      attempt('OwnerDirectory', 41, 'Failed', 0),
      attempt('LegalEntity', 43, 'Completed', 2, { legalEntity: 'AG' }),
      attempt('LegalEntity', 42, 'Failed', 3, { legalEntity: 'AG' }),
      attempt('Authority', 44, 'Completed', 1),
      attempt('Authority', 45, 'Failed', 0),
    ]);

    expect(decisionOf(STOCK_REGISTER)).toBe('Abgelehnt');
    expect(decisionOf(COMMERCIAL_REGISTER)).toBe('Akzeptiert');
    expect(decisionOf(AUTHORITY)).toBe('Abgelehnt');
  });
});

describe('ComplianceReviewFreigabePanel shows the data of the attempt findLatestStep picks', () => {
  it('shows the attempt in review, not a settled one with a higher sequence number', () => {
    renderWithSteps([
      attempt('LegalEntity', 50, 'ManualReview', 0, { legalEntity: 'AG' }),
      attempt('LegalEntity', 51, 'Completed', 1, { legalEntity: 'GmbH' }),
      attempt('FinancialData', 52, 'ManualReview', 0, [{ key: 'annualRevenue', value: 'Offener Umsatz' }]),
      attempt('FinancialData', 53, 'Completed', 1, [{ key: 'annualRevenue', value: 'Alter Umsatz' }]),
      attempt('BeneficialOwner', 54, 'ManualReview', 0, { ownerShare: 'Offener Anteil' }),
      attempt('BeneficialOwner', 55, 'Completed', 1, { ownerShare: 'Alter Anteil' }),
      attempt('SignatoryPower', 56, 'ManualReview', 0, { signatoryPower: 'Single' }),
      attempt('SignatoryPower', 57, 'Completed', 1, { signatoryPower: 'Collective' }),
      attempt('OperationalActivity', 58, 'ManualReview', 0, {
        isOperational: true,
        websiteUrl: 'https://open.example',
      }),
      attempt('OperationalActivity', 59, 'Completed', 1, {
        isOperational: false,
        websiteUrl: 'https://settled.example',
      }),
    ]);

    expect(infoValue('Legal Entity')).toBe('AG');
    // not a GmbH, so the stock register decision is asked for
    expect(screen.getByText(STOCK_REGISTER)).toBeInTheDocument();
    expect(infoValue('annualRevenue')).toBe('Offener Umsatz');
    expect(screen.queryByText('Alter Umsatz')).not.toBeInTheDocument();
    expect(infoValue('ownerShare')).toBe('Offener Anteil');
    expect(screen.queryByText('Alter Anteil')).not.toBeInTheDocument();
    expect(infoValue('SignatoryPower')).toBe('Single');
    expect(infoValue('OperationalActivity')).toBe('true');
    expect(screen.getByRole('link', { name: 'https://open.example' })).toHaveAttribute('href', 'https://open.example');
    expect(screen.queryByText('https://settled.example')).not.toBeInTheDocument();
  });

  it("shows the account's own attempt, not a newer inherited one", () => {
    renderWithSteps([
      attempt('LegalEntity', 70, 'Completed', -1, { legalEntity: 'AG' }),
      attempt('LegalEntity', 60, 'Completed', 0, { legalEntity: 'GmbH' }),
      attempt('FinancialData', 71, 'Completed', -1, [{ key: 'annualRevenue', value: 'Geerbter Umsatz' }]),
      attempt('FinancialData', 61, 'Completed', 0, [{ key: 'annualRevenue', value: 'Eigener Umsatz' }]),
      attempt('BeneficialOwner', 72, 'Completed', -1, { ownerShare: 'Geerbter Anteil' }),
      attempt('BeneficialOwner', 62, 'Completed', 0, { ownerShare: 'Eigener Anteil' }),
      attempt('SignatoryPower', 73, 'Completed', -1, { signatoryPower: 'Collective' }),
      attempt('SignatoryPower', 63, 'Completed', 0, { signatoryPower: 'Single' }),
      attempt('OperationalActivity', 74, 'Completed', -1, { isOperational: true }),
      attempt('OperationalActivity', 64, 'Completed', 0, { isOperational: false }),
    ]);

    expect(infoValue('Legal Entity')).toBe('GmbH');
    // a GmbH has no stock register decision
    expect(screen.queryByText(STOCK_REGISTER)).not.toBeInTheDocument();
    expect(infoValue('annualRevenue')).toBe('Eigener Umsatz');
    expect(infoValue('ownerShare')).toBe('Eigener Anteil');
    expect(infoValue('SignatoryPower')).toBe('Single');
    expect(infoValue('OperationalActivity')).toBe('false');
    expect(infoValue('WebsiteUrl')).toBe('-');
  });

  it('shows the newest settled own attempt, not one with a higher sequence number', () => {
    renderWithSteps([
      attempt('LegalEntity', 83, 'Completed', 0, { legalEntity: 'GmbH' }),
      attempt('LegalEntity', 78, 'Completed', 1, { legalEntity: 'AG' }),
      attempt('FinancialData', 77, 'Completed', 1, [{ key: 'annualRevenue', value: 'Alter Umsatz' }]),
      attempt('FinancialData', 82, 'Failed', 0, [{ key: 'annualRevenue', value: 'Neuer Umsatz' }]),
      attempt('BeneficialOwner', 80, 'Completed', 0, { ownerShare: 'Neuer Anteil' }),
      attempt('BeneficialOwner', 75, 'Completed', 1, { ownerShare: 'Alter Anteil' }),
      attempt('SignatoryPower', 76, 'Completed', 1, { signatoryPower: 'Collective' }),
      attempt('SignatoryPower', 81, 'Completed', 0, { signatoryPower: 'Single' }),
      attempt('OperationalActivity', 84, 'Completed', 0, { isOperational: true, websiteUrl: 'https://new.example' }),
      attempt('OperationalActivity', 79, 'Completed', 1, { isOperational: false, websiteUrl: 'https://old.example' }),
    ]);

    expect(infoValue('Legal Entity')).toBe('GmbH');
    expect(screen.queryByText(STOCK_REGISTER)).not.toBeInTheDocument();
    expect(infoValue('annualRevenue')).toBe('Neuer Umsatz');
    expect(infoValue('ownerShare')).toBe('Neuer Anteil');
    expect(infoValue('SignatoryPower')).toBe('Single');
    expect(infoValue('OperationalActivity')).toBe('true');
    expect(infoValue('WebsiteUrl')).toBe('https://new.example');
  });
});

describe('ComplianceReviewFreigabePanel without an approval step', () => {
  it('shows only the notice that there is no approval step', () => {
    renderWithSteps(
      [attempt('LegalEntity', 1, 'Completed', 0, { legalEntity: 'AG' }), attempt('OwnerDirectory', 2, 'Failed', 0)],
      null,
    );

    expect(screen.getByText('Kein DfxApproval-Step vorhanden.')).toBeInTheDocument();
    expect(screen.queryByText('GwG Kunden Onboarding')).not.toBeInTheDocument();
    expect(screen.queryByText(STOCK_REGISTER)).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Speichern' })).not.toBeInTheDocument();
  });
});

describe('ComplianceReviewFreigabePanel restores a saved approval', () => {
  const GMER = /^Wenn GmeR:/;
  const SEATING = /^Wenn Sitzgesellschaft:/;
  const ACTIVITIES = /^Bei Einzelunternehmen und Organisationen:/;

  function textareaOf(label: RegExp): HTMLTextAreaElement {
    return screen.getByText(label).closest('tr')?.querySelector('textarea') as HTMLTextAreaElement;
  }

  function renderApproval(approval: KycStepInfo, onSave: jest.Mock = jest.fn()): void {
    const props = { userData: USER_DATA, kycSteps: [], kycFiles: [], onOpenFile: jest.fn(), onSave, isSaving: false };
    render(<ComplianceReviewFreigabePanel {...props} step={approval} />);
  }

  it('fills in the fields its result holds and saves them again', () => {
    const saved = {
      otherKey: 'bleibt',
      CommentGmeR: 'Kommentar GmeR',
      ReasonSeatingCompany: 'Grund Sitzgesellschaft',
      BusinessActivities: 'Beschreibung Tätigkeit',
      complianceReview: {
        complexOrgStructure: 'Ja',
        highRisk: 'Nein',
        depositLimit: '100000',
        amlAccountType: 'Sitzgesellschaft',
        processedBy: 'Frühere Bearbeitung',
        finalDecision: 'Abgelehnt',
      },
    };
    const onSave = jest.fn().mockResolvedValue(undefined);
    renderApproval({ ...step(90), result: JSON.stringify(saved) }, onSave);

    expect(selectOf('Complex organization structure:')).toHaveValue('Ja');
    expect(selectOf('Risiko Einstufung als "Geschäftsbeziehung mit erhöhtem Risiko":')).toHaveValue('Nein');
    expect(selectOf('amlAccountType:')).toHaveValue('Sitzgesellschaft');
    expect(selectOf('Finaler Entscheid:')).toHaveValue('Abgelehnt');
    expect(textareaOf(GMER)).toHaveValue('Kommentar GmeR');
    expect(textareaOf(SEATING)).toHaveValue('Grund Sitzgesellschaft');
    expect(textareaOf(ACTIVITIES)).toHaveValue('Beschreibung Tätigkeit');
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    const params = onSave.mock.calls[0][0];
    expect(params.stepId).toBe(90);
    expect(params.status).toBe('Failed');
    expect(params.comment).toBe('Blocked');
    expect(JSON.parse(params.result)).toEqual({
      ...saved,
      complianceReview: { ...saved.complianceReview, processedBy: 'Test Clerk' },
    });
    expect(params.userDataUpdate).toEqual({
      complexOrgStructure: true,
      highRisk: false,
      depositLimit: 100000,
      amlAccountType: 'Sitzgesellschaft',
    });
  });

  it.each<{ name: string; result: string | undefined }>([
    { name: 'without a result', result: undefined },
    { name: 'with a result that holds no saved fields', result: JSON.stringify({ otherKey: 'bleibt' }) },
    { name: 'with a result that is no JSON', result: 'kein JSON' },
  ])('starts empty for a step $name', ({ result }) => {
    renderApproval({ ...step(91), result });

    expect(selectOf('Complex organization structure:')).toHaveValue('');
    expect(selectOf('Risiko Einstufung als "Geschäftsbeziehung mit erhöhtem Risiko":')).toHaveValue('');
    expect(selectOf('amlAccountType:')).toHaveValue('');
    expect(selectOf('Finaler Entscheid:')).toHaveValue('');
    for (const label of [GMER, SEATING, ACTIVITIES]) expect(textareaOf(label)).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
  });
});
