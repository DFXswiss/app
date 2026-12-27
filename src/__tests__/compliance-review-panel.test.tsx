const mockStaffName: { name: string | undefined; isLoading: boolean } = { name: 'Test Operator', isLoading: false };

jest.mock('src/hooks/staff-verified-name.hook', () => ({
  useStaffVerifiedName: () => mockStaffName,
}));

jest.mock('src/util/compliance-helpers', () => ({
  extractLegalEntity: (_steps: unknown[], accountType?: string) => `legal-entity-of-${accountType ?? 'none'}`,
  statusBadge: (status: string) => <span>badge-{status}</span>,
  todayAsString: () => '2026-12-21',
}));

jest.mock('src/util/utils', () => ({
  formatSwissDate: (date: string) => `swiss-${date}`,
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));

import { fireEvent, render, screen } from '@testing-library/react';
import { ComplianceReviewPanel, renderResultTable } from 'src/components/compliance/compliance-review-panel';
import { CheckItemConfig, reviewTabs } from 'src/components/compliance/compliance-review-configs';
import { KycFile, KycStepInfo, UserDataDetail } from 'src/hooks/compliance.hook';

type PanelProps = Parameters<typeof ComplianceReviewPanel>[0];

function step(overrides: Partial<KycStepInfo> = {}): KycStepInfo {
  return {
    id: 900001,
    name: 'TaxResidence',
    status: 'ManualReview',
    sequenceNumber: 0,
    created: '2026-12-14T09:30:00.000Z',
    ...overrides,
  };
}

function file(overrides: Partial<KycFile> = {}): KycFile {
  return { id: 1, name: 'statutes.pdf', type: 'Statutes', protected: false, valid: true, uid: 'file-1', ...overrides };
}

const USER_DATA = {
  id: 322190,
  accountType: 'Personal',
  firstname: 'Test',
  surname: 'Customer',
  country: { name: 'Switzerland', symbol: 'CH' },
} as unknown as UserDataDetail;

function renderPanel(overrides: Partial<PanelProps> = {}): { onSave: jest.Mock; onOpenFile: jest.Mock } {
  const onSave = jest.fn().mockResolvedValue(undefined);
  const onOpenFile = jest.fn();
  render(
    <ComplianceReviewPanel
      step={step()}
      files={[]}
      allFiles={[]}
      checkItems={[]}
      decisionLabel="Entscheid:"
      rejectionReasons={[]}
      userData={USER_DATA}
      kycSteps={[]}
      onOpenFile={onOpenFile}
      onSave={onSave}
      isSaving={false}
      {...overrides}
    />,
  );
  return { onSave, onOpenFile };
}

// the select of a row, by its accessible name: the label of the row
function selectOf(label: string): HTMLSelectElement {
  return screen.getByRole('combobox', { name: label });
}

function decide(label: string, value: string): void {
  fireEvent.change(selectOf(label), { target: { value } });
}

function rejectionSelect(): HTMLSelectElement {
  return screen.getByRole('combobox', { name: 'Kommentar' });
}

const TAX_TAB = reviewTabs.find((tab) => tab.key === 'taxResidence');
const TAX_RESULT = JSON.stringify({
  accountType: 'Personal',
  residenceCountry: { id: 1, symbol: 'CH' },
  taxResidences: [{ country: { id: 1, symbol: 'CH' } }],
  confirmed: true,
});
const ORGANIZATION_RESULT = JSON.stringify({
  accountType: 'Organization',
  residenceCountry: { id: 1, symbol: 'CH' },
  taxResidences: [{ country: { id: 1, symbol: 'CH' } }],
  entityType: 'PassiveEntity',
  confirmed: true,
});

beforeEach(() => {
  mockStaffName.name = 'Test Operator';
  mockStaffName.isLoading = false;
});

describe('Save of the tab Steuerlicher Wohnsitz (the API takes the status and a comment only)', () => {
  function renderTaxTab(overrides: Partial<PanelProps> = {}): { onSave: jest.Mock } {
    if (!TAX_TAB) throw new Error('the tab taxResidence is missing');
    const shown = overrides.step ?? step({ result: TAX_RESULT, comment: 'TaxResidenceCountryMismatch' });
    return renderPanel({
      step: shown,
      // as the screen hands it over: the account type the step's declaration was made for
      declaredAccountType: TAX_TAB.declaredAccountType?.(shown),
      checkItems: TAX_TAB.checkItems,
      readOnlyResult: TAX_TAB.readOnlyResult,
      decisionLabel: TAX_TAB.decisionLabel,
      rejectionReasons: TAX_TAB.rejectionReasons,
      reasonRequired: TAX_TAB.reasonRequired,
      ...overrides,
    });
  }

  it('is configured to send no result', () => {
    expect(TAX_TAB?.readOnlyResult).toBe(true);
    expect(reviewTabs.filter((tab) => tab.readOnlyResult).map((tab) => tab.key)).toEqual(['taxResidence']);
  });

  // the four checks of an individual, as the tab shows them (an organization has the two others instead)
  const RESIDENCE =
    'Das Land der Wohnsitzadresse (bei Organisationen: des Sitzes) ist als steuerlicher Wohnsitz angegeben';
  const VERIFIED = 'Das bei der Identifikation verifizierte Land ist als steuerlicher Wohnsitz angegeben';
  const BIRTHDAY = 'Das angegebene Geburtsdatum stimmt mit dem verifizierten überein';
  const TIN = 'Die angegebenen TINs sind plausibel';
  const CLASSIFICATION = 'Die Klassifikation (und das Kriterium) der Organisation ist plausibel';
  const PERSONS = 'Eine passive Organisation nennt alle beherrschenden Personen mit Rollen und steuerlichen Wohnsitzen';

  it('accepts with the status Completed, no comment and no result, and hands the checks to the log', () => {
    const { onSave } = renderTaxTab();
    decide(RESIDENCE, 'Yes');
    decide(TIN, 'No');
    decide('Die Selbstauskunft wird:', 'Akzeptiert');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]).toEqual([
      900001,
      'Completed',
      'Test Operator',
      'TaxResidence',
      undefined,
      undefined,
      {
        checks: [
          { label: RESIDENCE, answer: 'Ja' },
          { label: VERIFIED, answer: '—' },
          { label: BIRTHDAY, answer: '—' },
          { label: TIN, answer: 'Nein' },
        ],
        decisionLabel: 'Die Selbstauskunft wird:',
        decision: 'Akzeptiert',
        rejectionReason: undefined,
        rejectionCode: undefined,
      },
    ]);
  });

  it('rejects with the status Failed and the reason code as the comment, and hands the checks of an organization to the log', () => {
    const { onSave } = renderTaxTab({
      userData: { ...USER_DATA, accountType: 'Organization' } as UserDataDetail,
      step: step({ result: ORGANIZATION_RESULT, comment: 'EntitySelfCertification' }),
    });
    decide(CLASSIFICATION, 'No');
    decide('Die Selbstauskunft wird:', 'Abgelehnt');
    fireEvent.change(rejectionSelect(), { target: { value: 'EntityClassificationNotPlausible' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(onSave.mock.calls[0]).toEqual([
      900001,
      'Failed',
      'Test Operator',
      'TaxResidence',
      'EntityClassificationNotPlausible',
      undefined,
      {
        checks: [
          { label: RESIDENCE, answer: '—' },
          { label: TIN, answer: '—' },
          { label: CLASSIFICATION, answer: 'Nein' },
          { label: PERSONS, answer: '—' },
        ],
        decisionLabel: 'Die Selbstauskunft wird:',
        decision: 'Abgelehnt',
        rejectionReason: 'Klassifikation der Organisation nicht plausibel',
        rejectionCode: 'EntityClassificationNotPlausible',
      },
    ]);
  });

  // The API evaluates a self-certification by the account type it was made for and sends it to staff when the account
  // has another type now (TaxResidenceAccountTypeMismatch). The tab asks the checks of the declared type, shows both
  // types and hands the difference to the log.
  describe('an account type changed after the self-certification', () => {
    const infoValue = (label: string) => screen.getByText(label).nextElementSibling?.textContent;
    const checksAsked = () =>
      screen
        .getAllByRole('combobox')
        .map((select) => select.getAttribute('aria-label'))
        .filter((name) => name !== 'Die Selbstauskunft wird:');

    it('asks the checks of an organization for its declaration when the account is Personal now', () => {
      const { onSave } = renderTaxTab({
        userData: { ...USER_DATA, accountType: 'Personal' } as UserDataDetail,
        step: step({ result: ORGANIZATION_RESULT, comment: 'TaxResidenceAccountTypeMismatch' }),
      });

      expect(infoValue('Kontotyp bei Abgabe')).toBe('Organization');
      expect(infoValue('Aktueller Kontotyp')).toBe('Personal');
      expect(checksAsked()).toEqual([RESIDENCE, TIN, CLASSIFICATION, PERSONS]);

      decide(PERSONS, 'Yes');
      decide('Die Selbstauskunft wird:', 'Akzeptiert');
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

      expect(onSave.mock.calls[0][6]).toEqual({
        accountTypeMismatch: { declared: 'Organization', current: 'Personal' },
        checks: [
          { label: RESIDENCE, answer: '—' },
          { label: TIN, answer: '—' },
          { label: CLASSIFICATION, answer: '—' },
          { label: PERSONS, answer: 'Ja' },
        ],
        decisionLabel: 'Die Selbstauskunft wird:',
        decision: 'Akzeptiert',
        rejectionReason: undefined,
        rejectionCode: undefined,
      });
    });

    it('asks the checks of an individual for its declaration when the account is an organization now', () => {
      const { onSave } = renderTaxTab({
        userData: { ...USER_DATA, accountType: 'Organization' } as UserDataDetail,
        step: step({ result: TAX_RESULT, comment: 'TaxResidenceAccountTypeMismatch' }),
      });

      expect(infoValue('Kontotyp bei Abgabe')).toBe('Personal');
      expect(infoValue('Aktueller Kontotyp')).toBe('Organization');
      expect(checksAsked()).toEqual([RESIDENCE, VERIFIED, BIRTHDAY, TIN]);

      decide(BIRTHDAY, 'No');
      decide('Die Selbstauskunft wird:', 'Abgelehnt');
      fireEvent.change(rejectionSelect(), { target: { value: 'TaxResidenceIncomplete' } });
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

      expect(onSave.mock.calls[0][6]).toEqual({
        accountTypeMismatch: { declared: 'Personal', current: 'Organization' },
        checks: [
          { label: RESIDENCE, answer: '—' },
          { label: VERIFIED, answer: '—' },
          { label: BIRTHDAY, answer: 'Nein' },
          { label: TIN, answer: '—' },
        ],
        decisionLabel: 'Die Selbstauskunft wird:',
        decision: 'Abgelehnt',
        rejectionReason: 'Angaben unvollständig',
        rejectionCode: 'TaxResidenceIncomplete',
      });
    });

    it('names an account without an account type as the current one', () => {
      const { onSave } = renderTaxTab({
        userData: { ...USER_DATA, accountType: undefined } as UserDataDetail,
        step: step({ result: ORGANIZATION_RESULT }),
      });
      expect(infoValue('Aktueller Kontotyp')).toBe('-');
      expect(checksAsked()).toEqual([RESIDENCE, TIN, CLASSIFICATION, PERSONS]);

      decide('Die Selbstauskunft wird:', 'Akzeptiert');
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
      expect(onSave.mock.calls[0][6].accountTypeMismatch).toEqual({ declared: 'Organization', current: '-' });
    });

    it.each([
      ['Personal', TAX_RESULT, [RESIDENCE, VERIFIED, BIRTHDAY, TIN]],
      ['Organization', ORGANIZATION_RESULT, [RESIDENCE, TIN, CLASSIFICATION, PERSONS]],
    ])('records no difference for an unchanged %s account', (accountType, result, asked) => {
      const { onSave } = renderTaxTab({
        userData: { ...USER_DATA, accountType } as UserDataDetail,
        step: step({ result }),
      });
      expect(infoValue('Kontotyp bei Abgabe')).toBe(accountType);
      expect(infoValue('Aktueller Kontotyp')).toBe(accountType);
      expect(checksAsked()).toEqual(asked);

      decide('Die Selbstauskunft wird:', 'Akzeptiert');
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
      expect(onSave.mock.calls[0][6].accountTypeMismatch).toBeUndefined();
    });

    it.each([
      ['Personal', [RESIDENCE, VERIFIED, BIRTHDAY, TIN]],
      ['Organization', [RESIDENCE, TIN, CLASSIFICATION, PERSONS]],
    ])('follows the %s account where the stored self-certification names no account type', (accountType, asked) => {
      const { onSave } = renderTaxTab({
        userData: { ...USER_DATA, accountType } as UserDataDetail,
        step: step({ result: JSON.stringify({ taxResidences: [], confirmed: true }) }),
      });
      expect(infoValue('Kontotyp bei Abgabe')).toBe('-');
      expect(checksAsked()).toEqual(asked);

      decide('Die Selbstauskunft wird:', 'Akzeptiert');
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
      expect(onSave.mock.calls[0][6].accountTypeMismatch).toBeUndefined();
    });
  });

  it.each([
    ['TaxResidenceIncomplete', 'Angaben unvollständig'],
    ['TaxResidenceAddressMismatch', 'Steuerlicher Wohnsitz stimmt nicht mit der Wohnsitzadresse überein'],
    ['TinNotPlausible', 'TIN nicht plausibel'],
    ['EntityClassificationNotPlausible', 'Klassifikation der Organisation nicht plausibel'],
    ['ControllingPersonsIncomplete', 'Beherrschende Personen unvollständig'],
  ])('sends the code %s for the reason "%s" and logs both', (code, label) => {
    const { onSave } = renderTaxTab();
    decide('Die Selbstauskunft wird:', 'Abgelehnt');
    // the tab shows the label and keeps the code as the value of the option
    fireEvent.change(rejectionSelect(), { target: { value: code } });
    expect(rejectionSelect().options[rejectionSelect().selectedIndex].textContent).toBe(label);
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(onSave.mock.calls[0].slice(0, 6)).toEqual([
      900001,
      'Failed',
      'Test Operator',
      'TaxResidence',
      code,
      undefined,
    ]);
    expect(onSave.mock.calls[0][6]).toEqual(
      expect.objectContaining({ decision: 'Abgelehnt', rejectionReason: label, rejectionCode: code }),
    );
  });

  // the API refuses a fail of the step without a reason code (400)
  it('keeps Save disabled for a rejection until a reason is chosen', () => {
    const { onSave } = renderTaxTab();
    decide('Die Selbstauskunft wird:', 'Abgelehnt');
    const button = screen.getByRole('button', { name: 'Speichern' });
    expect(button).toBeDisabled();

    // the guard of the handler itself, behind the disabled button
    const propsKey = Object.keys(button).find((key) => key.startsWith('__reactProps')) as string;
    (button as unknown as Record<string, { onClick: () => void }>)[propsKey].onClick();
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(rejectionSelect(), { target: { value: 'TinNotPlausible' } });
    expect(button).toBeEnabled();
    fireEvent.change(rejectionSelect(), { target: { value: '' } });
    expect(button).toBeDisabled();

    // an acceptance needs no reason
    decide('Die Selbstauskunft wird:', 'Akzeptiert');
    expect(button).toBeEnabled();
  });

  it('logs a restored reason the tab does not offer with its own text', () => {
    const { onSave } = renderPanel({
      readOnlyResult: true,
      step: step({ result: JSON.stringify({ complianceReview: { decision: 'Abgelehnt', rejectionReason: 'Alt' } }) }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(onSave.mock.calls[0][4]).toBe('Alt');
    expect(onSave.mock.calls[0][6]).toEqual(
      expect.objectContaining({ decision: 'Abgelehnt', rejectionReason: 'Alt', rejectionCode: 'Alt' }),
    );
  });

  it('hands every answered kind of check item to the log, as the panel shows it, and nothing else', () => {
    const items: CheckItemConfig[] = [
      { id: 'hidden', label: 'Versteckt', visibleCondition: () => false },
      { id: 'info', label: 'Name', value: '{firstname}', type: 'info' },
      { id: 'link', label: 'Aktennotiz', type: 'link', href: '/kyc/log' },
      { id: 'linkWithoutHref', label: 'Link ohne Ziel', type: 'link' },
      { id: 'file', label: 'Statuten', type: 'fileLink', fileType: 'Statutes' },
      { id: 'count', label: 'Anzahl für {firstname}', type: 'select', options: ['1', '2'] },
      { id: 'selectWithoutOptions', label: 'Auswahl ohne Optionen', type: 'select' },
      { id: 'closed', label: 'Nie gezeigt', type: 'conditional', condition: () => false },
      { id: 'open', label: 'Gezeigt', type: 'conditional', condition: () => true },
      { id: 'alt', label: 'Standard', altLabel: 'Alternative', altCondition: () => true },
    ];
    const { onSave } = renderPanel({ checkItems: items, readOnlyResult: true });
    fireEvent.change(selectOf('Anzahl für Test'), { target: { value: '2' } });
    decide('Alternative', 'Yes');
    decide('Entscheid:', 'Akzeptiert');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(onSave.mock.calls[0][6]).toEqual({
      checks: [
        { label: 'Link ohne Ziel', answer: '—' },
        { label: 'Anzahl für Test', answer: '2' },
        { label: 'Auswahl ohne Optionen', answer: '—' },
        { label: 'Gezeigt', answer: '—' },
        { label: 'Alternative', answer: 'Ja' },
      ],
      decisionLabel: 'Entscheid:',
      decision: 'Akzeptiert',
      rejectionReason: undefined,
      rejectionCode: undefined,
    });
  });

  it('offers the five rejection reasons of the tab as their labels with their codes', () => {
    renderTaxTab();
    decide('Die Selbstauskunft wird:', 'Abgelehnt');

    expect(Array.from(rejectionSelect().options).map((option) => [option.value, option.textContent])).toEqual([
      ['', '—'],
      ['TaxResidenceIncomplete', 'Angaben unvollständig'],
      ['TaxResidenceAddressMismatch', 'Steuerlicher Wohnsitz stimmt nicht mit der Wohnsitzadresse überein'],
      ['TinNotPlausible', 'TIN nicht plausibel'],
      ['EntityClassificationNotPlausible', 'Klassifikation der Organisation nicht plausibel'],
      ['ControllingPersonsIncomplete', 'Beherrschende Personen unvollständig'],
    ]);
  });
});

describe('Save of a tab that stores its review in the result', () => {
  const items: CheckItemConfig[] = [
    { id: 'first', label: 'Erster Check' },
    { id: 'second', label: 'Zweiter Check' },
  ];

  it('accepts with the checks merged into the existing result', () => {
    const { onSave } = renderPanel({ step: step({ name: 'Statutes', result: '{"a":1}' }), checkItems: items });
    decide('Erster Check', 'Yes');
    decide('Entscheid:', 'Akzeptiert');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(onSave.mock.calls[0]).toEqual([
      900001,
      'Completed',
      'Test Operator',
      'Statutes',
      undefined,
      JSON.stringify({ a: 1, complianceReview: { first: 'Yes', decision: 'Akzeptiert' } }),
    ]);
  });

  it('rejects with the reason as comment and in the result', () => {
    const { onSave } = renderPanel({ step: step({ name: 'Statutes' }), rejectionReasons: ['Falsches Dokument'] });
    decide('Entscheid:', 'Abgelehnt');
    fireEvent.change(rejectionSelect(), { target: { value: 'Falsches Dokument' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(onSave.mock.calls[0]).toEqual([
      900001,
      'Failed',
      'Test Operator',
      'Statutes',
      'Falsches Dokument',
      JSON.stringify({ complianceReview: { decision: 'Abgelehnt', rejectionReason: 'Falsches Dokument' } }),
    ]);
  });

  it('rejects without a reason and starts from an empty result when the stored one is no JSON', () => {
    const { onSave } = renderPanel({ step: step({ name: 'Statutes', result: '{' }) });
    expect(screen.queryByText('Kommentar:')).not.toBeInTheDocument();
    decide('Entscheid:', 'Abgelehnt');
    // a tab without rejection reasons offers no comment
    expect(screen.queryByText('Kommentar:')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(onSave.mock.calls[0]).toEqual([
      900001,
      'Failed',
      'Test Operator',
      'Statutes',
      undefined,
      JSON.stringify({ complianceReview: { decision: 'Abgelehnt' } }),
    ]);
  });

  it('saves nothing without a decision or without the clerk', () => {
    const { onSave } = renderPanel();
    const button = screen.getByRole('button', { name: 'Speichern' });
    expect(button).toBeDisabled();
    // the guard of the handler itself, behind the disabled button
    const propsKey = Object.keys(button).find((key) => key.startsWith('__reactProps')) as string;
    (button as unknown as Record<string, { onClick: () => void }>)[propsKey].onClick();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('keeps Save disabled while the clerk loads and shows the running save', () => {
    mockStaffName.isLoading = true;
    renderPanel({ isSaving: true });
    expect(screen.getByRole('button', { name: 'Speichern...' })).toBeDisabled();
  });
});

// After a decision the screen reads the account again; with two attempts in review the tab then shows the other one,
// and nothing of the first attempt's draft may stay for it
describe('the draft after the read-back of a decision', () => {
  const props = {
    files: [],
    allFiles: [],
    checkItems: [],
    decisionLabel: 'Entscheid:',
    rejectionReasons: ['Falsches Dokument'],
    userData: USER_DATA,
    kycSteps: [],
    onOpenFile: jest.fn(),
    isSaving: false,
  };

  it('starts the next attempt in review without the reason chosen for the first', () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <ComplianceReviewPanel {...props} step={step({ id: 1, name: 'Statutes' })} onSave={onSave} />,
    );
    decide('Entscheid:', 'Abgelehnt');
    fireEvent.change(rejectionSelect(), { target: { value: 'Falsches Dokument' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(onSave.mock.calls[0][0]).toBe(1);

    // the next attempt brings its own saved review, with a decision and without a reason
    const next = step({
      id: 2,
      name: 'Statutes',
      result: JSON.stringify({ complianceReview: { decision: 'Akzeptiert' } }),
    });
    rerender(<ComplianceReviewPanel {...props} step={next} onSave={onSave} />);
    decide('Entscheid:', 'Abgelehnt');
    expect(rejectionSelect()).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(onSave.mock.calls[1]).toEqual([
      2,
      'Failed',
      'Test Operator',
      'Statutes',
      undefined,
      JSON.stringify({ complianceReview: { decision: 'Abgelehnt' } }),
    ]);
  });

  it('keeps the draft while the step stays the same', () => {
    const open = step({ id: 1, name: 'Statutes' });
    const { rerender } = render(<ComplianceReviewPanel {...props} step={open} onSave={jest.fn()} />);
    decide('Entscheid:', 'Abgelehnt');
    fireEvent.change(rejectionSelect(), { target: { value: 'Falsches Dokument' } });

    rerender(<ComplianceReviewPanel {...props} step={open} onSave={jest.fn()} isSaving />);

    expect(selectOf('Entscheid:')).toHaveValue('Abgelehnt');
    expect(rejectionSelect()).toHaveValue('Falsches Dokument');
  });
});

describe('restoring a saved review', () => {
  const items: CheckItemConfig[] = [
    { id: 'first', label: 'Erster Check' },
    { id: 'second', label: 'Zweiter Check' },
  ];

  it('restores the checks, the decision and the reason of the result', () => {
    renderPanel({
      step: step({
        result: JSON.stringify({
          complianceReview: { first: 'No', decision: 'Abgelehnt', rejectionReason: 'Grund' },
        }),
      }),
      checkItems: items,
      rejectionReasons: ['Grund'],
    });

    expect(selectOf('Erster Check').value).toBe('No');
    expect(selectOf('Zweiter Check').value).toBe('');
    expect(selectOf('Entscheid:').value).toBe('Abgelehnt');
    expect(selectOf('Entscheid:').className).toContain('text-dfxRed-100');
    expect(rejectionSelect().value).toBe('Grund');
  });

  it('restores checks without a decision or a reason', () => {
    renderPanel({ step: step({ result: JSON.stringify({ complianceReview: { first: 'Yes' } }) }), checkItems: items });
    expect(selectOf('Erster Check').value).toBe('Yes');
    expect(selectOf('Entscheid:').value).toBe('');
    expect(selectOf('Entscheid:').className).toContain('bg-white');
  });

  it.each([
    ['a result without a review', JSON.stringify({ other: 1 })],
    ['a result that is no JSON', '{'],
    ['no result', undefined],
  ])('starts empty for a step in review with %s', (_name, result) => {
    renderPanel({ step: step({ result }), checkItems: items });
    expect(selectOf('Erster Check').value).toBe('');
    expect(selectOf('Entscheid:').value).toBe('');
  });

  it('shows a completed step as decided, without the decision', () => {
    renderPanel({ step: step({ status: 'Completed' }) });
    expect(
      screen.getByText('Steps im Status Manual Review können akzeptiert oder abgelehnt werden.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Speichern' })).not.toBeInTheDocument();
  });

  it.each([
    ['with', 'Abgelehnt: Grund'],
    ['without', undefined],
  ])('takes a failed step %s comment as decided, without the decision', (_name, comment) => {
    renderPanel({ step: step({ status: 'Failed', comment }) });
    expect(screen.getByText('badge-Failed')).toBeInTheDocument();
    expect(screen.queryByText('Entscheid:')).not.toBeInTheDocument();
  });

  it('shows the accepted decision in green', () => {
    renderPanel();
    decide('Entscheid:', 'Akzeptiert');
    expect(selectOf('Entscheid:').className).toContain('text-dfxGreen-100');
  });
});

describe('content of the panel', () => {
  it('says when the review has no step', () => {
    renderPanel({ step: undefined });
    expect(screen.getByText('Kein KYC-Step vorhanden für diese Prüfung.')).toBeInTheDocument();
  });

  it('shows the status, the date and no checks, documents or result when there are none', () => {
    renderPanel({ showResult: true });
    expect(screen.getByText('badge-ManualReview')).toBeInTheDocument();
    expect(screen.getByText('Eingangsdatum: swiss-2026-12-14T09:30:00.000Z')).toBeInTheDocument();
    expect(screen.queryByText('Checks')).not.toBeInTheDocument();
    expect(screen.queryByText('Dokumente')).not.toBeInTheDocument();
    expect(screen.queryByText('Result')).not.toBeInTheDocument();
  });

  it('lists the documents and opens one', () => {
    const { onOpenFile } = renderPanel({ files: [file()] });
    fireEvent.click(screen.getByText('statutes.pdf'));
    expect(onOpenFile).toHaveBeenCalledWith(file());
  });

  it('shows the result of the step when the tab asks for it', () => {
    renderPanel({ showResult: true, step: step({ result: JSON.stringify({ isOperational: true }) }) });
    expect(screen.getByText('Result')).toBeInTheDocument();
    expect(screen.getByText('isOperational')).toBeInTheDocument();
  });

  it('renders every kind of check item', () => {
    const items: CheckItemConfig[] = [
      { id: 'hidden', label: 'Versteckt', visibleCondition: () => false },
      { id: 'shown', label: 'Sichtbar', visibleCondition: () => true },
      { id: 'info', label: 'Name', value: '{firstname} {surname}', type: 'info' },
      { id: 'infoEmpty', label: 'Leer', type: 'info' },
      { id: 'infoPath', label: 'Land', value: '{country}', type: 'info' },
      { id: 'infoMissing', label: 'Fehlt', value: '{organization.name}', type: 'info' },
      { id: 'infoLegal', label: 'Rechtsform', value: '{legalEntity}', type: 'info' },
      { id: 'link', label: 'Aktennotiz', type: 'link', href: '/kyc/log?userDataId={id}&eventDate={today}' },
      { id: 'linkWithoutHref', label: 'Link ohne Ziel', type: 'link' },
      { id: 'fileThere', label: 'Statuten', type: 'fileLink', fileType: 'Statutes' },
      { id: 'fileMissing', label: 'Vollmacht', type: 'fileLink', fileType: 'Authority' },
      { id: 'count', label: 'Anzahl für {firstname}', type: 'select', options: ['1', '2'] },
      { id: 'selectWithoutOptions', label: 'Auswahl ohne Optionen', type: 'select' },
      { id: 'second', label: 'Zweite Person', type: 'conditional', condition: (checks) => checks.count === '2' },
      {
        id: 'alt',
        label: 'Standard',
        altLabel: 'Alternative',
        altCondition: (userData) => userData.accountType === 'Personal',
      },
      { id: 'altOff', label: 'Ohne Alternative', altLabel: 'Nie', altCondition: () => false },
    ];
    const { onOpenFile } = renderPanel({ checkItems: items, allFiles: [file()] });

    expect(screen.getByText('Checks')).toBeInTheDocument();
    expect(screen.queryByText('Versteckt')).not.toBeInTheDocument();
    expect(screen.getByText('Sichtbar')).toBeInTheDocument();
    expect(screen.getByText('Test Customer')).toBeInTheDocument();
    expect(screen.getByText('Switzerland')).toBeInTheDocument();
    expect(screen.getByText('-')).toBeInTheDocument();
    expect(screen.getByText('legal-entity-of-Personal')).toBeInTheDocument();
    expect(screen.getByText('Leer').nextSibling?.textContent).toBe('');
    expect(screen.getByText('Aktennotiz')).toHaveAttribute('href', '/kyc/log?userDataId=322190&eventDate=2026-12-21');
    expect(selectOf('Link ohne Ziel')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Statuten'));
    expect(onOpenFile).toHaveBeenCalledWith(file());
    expect(screen.getByText('Vollmacht (nicht vorhanden)')).toBeInTheDocument();
    expect(selectOf('Auswahl ohne Optionen')).toBeInTheDocument();
    expect(screen.getByText('Alternative')).toBeInTheDocument();
    expect(screen.getByText('Ohne Alternative')).toBeInTheDocument();

    // a conditional item shows once its condition holds
    expect(screen.queryByText('Zweite Person')).not.toBeInTheDocument();
    fireEvent.change(selectOf('Anzahl für Test'), { target: { value: '2' } });
    expect(selectOf('Anzahl für Test').value).toBe('2');
    expect(screen.getByText('Zweite Person')).toBeInTheDocument();
  });

  it('resolves a placeholder of an object without name, symbol or id to a dash', () => {
    renderPanel({
      checkItems: [
        { id: 'symbol', label: 'Symbol', value: '{nationality}', type: 'info' },
        { id: 'id', label: 'Id', value: '{language}', type: 'info' },
        { id: 'none', label: 'Nichts', value: '{bare}', type: 'info' },
        { id: 'primitive', label: 'Pfad', value: '{firstname.length}', type: 'info' },
      ],
      userData: {
        ...USER_DATA,
        nationality: { symbol: 'CH' },
        language: { id: 7 },
        bare: {},
      } as unknown as UserDataDetail,
    });
    expect(screen.getByText('Symbol').nextSibling?.textContent).toBe('CH');
    expect(screen.getByText('Id').nextSibling?.textContent).toBe('7');
    expect(screen.getByText('Nichts').nextSibling?.textContent).toBe('-');
    expect(screen.getByText('Pfad').nextSibling?.textContent).toBe('-');
  });
});

describe('renderResultTable', () => {
  function renderTable(result: string | undefined): HTMLElement {
    const { container } = render(<div>{renderResultTable(result)}</div>);
    return container;
  }

  it('renders nothing without a result', () => {
    expect(renderResultTable(undefined)).toBeNull();
  });

  it('renders a list of key and value entries and marks a risky business', () => {
    const container = renderTable(
      JSON.stringify([
        { key: 'risky', value: 'yes_risky_business' },
        { key: 'link', value: 'https://example.com/doc' },
        { key: 'empty', value: null },
        { key: 'flag', value: false },
        { key: 'nested', value: { a: 1 } },
        { key: 'number', value: 3 },
      ]),
    );
    expect(screen.getByText('risky').parentElement).toHaveClass('bg-dfxRed-100/20');
    expect(screen.getByText('number').parentElement).not.toHaveClass('bg-dfxRed-100/20');
    expect(screen.getByText('https://example.com/doc')).toHaveAttribute('href', 'https://example.com/doc');
    expect(screen.getByText('false')).toBeInTheDocument();
    expect(screen.getByText('{"a":1}')).toBeInTheDocument();
    expect(container.querySelectorAll('tr')).toHaveLength(6);
  });

  it('renders a list without key entries as an object of its indices', () => {
    renderTable(JSON.stringify(['x']));
    expect(screen.getByText('0')).toBeInTheDocument();
    expect(screen.getByText('x')).toBeInTheDocument();
  });

  it('renders a flat object', () => {
    renderTable(JSON.stringify({ name: 'Example AG' }));
    expect(screen.getByText('name')).toBeInTheDocument();
    expect(screen.getByText('Example AG')).toBeInTheDocument();
  });

  it.each([
    ['text that is no JSON', 'plain text', 'plain text'],
    ['a JSON number', '42', '42'],
  ])('renders %s as preformatted text', (_name, result, text) => {
    const container = renderTable(result);
    expect(container.querySelector('pre')?.textContent).toBe(text);
  });
});
