// The submitted tax self-certification as staff see it in the review tab Steuerlicher Wohnsitz.

import { render, screen, within } from '@testing-library/react';
import { TaxResidenceResult } from 'src/components/compliance/tax-residence-result';
import { KycStepInfo } from 'src/hooks/compliance.hook';
import { formatDateTime } from 'src/util/compliance-helpers';

const step = (result?: unknown, comment?: string): KycStepInfo => ({
  id: 1,
  name: 'TaxResidence',
  status: 'ManualReview',
  sequenceNumber: 0,
  result: typeof result === 'string' || result === undefined ? (result as string) : JSON.stringify(result),
  comment,
  created: '2026-12-15',
});

const rowValue = (label: string) => {
  const cell = screen.getAllByText(label)[0].closest('tr') as HTMLElement;
  return within(cell).getAllByRole('cell')[1];
};

describe('TaxResidenceResult', () => {
  it.each([
    ['no step', undefined],
    ['no result', step()],
    ['a result that is no JSON', step('not json')],
    ['a result that is no object', step('[1,2]')],
    ['a JSON null', step('null')],
  ])('shows nothing for %s', (_case, value) => {
    const { container } = render(<TaxResidenceResult step={value} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the states, TINs and date of birth of an individual with the reasons of the review', () => {
    render(
      <TaxResidenceResult
        step={step(
          {
            accountType: 'Personal',
            residenceCountry: { id: 1, symbol: 'CH' },
            taxResidences: [
              { country: { id: 1, symbol: 'CH' } },
              { country: { id: 2, symbol: 'DE' }, tin: '12345678901' },
              { country: { id: 3, symbol: 'AT' }, noTin: true },
            ],
            birthday: '1980-01-31',
            confirmed: true,
            confirmedAt: '2026-12-15T10:00:00.000Z',
          },
          'TaxResidenceVerifiedCountryMismatch',
        )}
      />,
    );

    expect(screen.getByText('Selbstauskunft')).toBeInTheDocument();
    expect(rowValue('Gründe der manuellen Prüfung')).toHaveTextContent('TaxResidenceVerifiedCountryMismatch');
    expect(rowValue('Kontotyp bei Abgabe')).toHaveTextContent('Personal');
    expect(rowValue('Land der Wohnsitzadresse')).toHaveTextContent(/^Schweiz \(CH\)$/);
    expect(rowValue('Geburtsdatum')).toHaveTextContent('1980-01-31');
    // the format of the other compliance screens, in the time zone of the browser
    expect(rowValue('Bestätigt').textContent).toBe(`Ja (${formatDateTime('2026-12-15T10:00:00.000Z')})`);
    expect(rowValue('Bestätigt')).toHaveTextContent(/^Ja \(\d{2}\.\d{2}\.2026, \d{2}:\d{2}:\d{2}\)$/);
    const residences = within(rowValue('Steuerliche Wohnsitze')).getAllByRole('row').slice(1);
    // a country without a TIN, a TIN, and the declaration "no TIN received" of an optional TIN
    expect(residences.map((r) => r.textContent)).toEqual([
      'Schweiz (CH)keine TIN',
      'Deutschland (DE)12345678901',
      'Österreich (AT)keine TIN erhalten (erklärt)',
    ]);
    expect(screen.queryByText('Klassifikation')).not.toBeInTheDocument();
    expect(screen.queryByText(/Beherrschende Person/)).not.toBeInTheDocument();
  });

  it.each([
    ['a code without a known name', 'XO'],
    ['a code that is no region', 'not a code'],
  ])('shows the code alone for %s', (_case, symbol) => {
    render(<TaxResidenceResult step={step({ residenceCountry: { id: 4, symbol }, confirmed: true })} />);

    expect(rowValue('Land der Wohnsitzadresse').textContent).toBe(symbol);
  });

  it('shows the classification and the controlling persons of an organization', () => {
    render(
      <TaxResidenceResult
        step={step({
          accountType: 'Organization',
          taxResidences: [{ country: { id: 7 } }],
          entityType: 'PassiveEntity',
          entityCriterion: 'StartUp',
          controllingPersons: [
            {
              firstName: 'Ada',
              lastName: 'Lovelace',
              address: {
                street: 'Main Street',
                houseNumber: '1',
                zip: '8000',
                city: 'Zurich',
                country: { id: 1, symbol: 'CH' },
              },
              birthday: '1980-01-31',
              roles: ['Ownership', 'SeniorManagingOfficial'],
              taxResidences: [{ country: { id: 2, symbol: 'DE' }, tin: '12345678901' }],
            },
            {},
          ],
          confirmed: true,
        })}
      />,
    );

    expect(rowValue('Klassifikation')).toHaveTextContent('PassiveEntity');
    expect(rowValue('Kriterium')).toHaveTextContent('StartUp');
    expect(rowValue('Land der Wohnsitzadresse')).toHaveTextContent('-');
    expect(within(rowValue('Steuerliche Wohnsitze')).getAllByRole('row')[1]).toHaveTextContent('#7');
    expect(rowValue('Bestätigt')).toHaveTextContent(/^Ja$/);

    const [first, second] = screen.getAllByText(/^Beherrschende Person \d$/).map((h) => h.parentElement as HTMLElement);
    expect(
      within(first)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(
      expect.arrayContaining([
        'Ada Lovelace',
        'Main Street 1, 8000 Zurich, Schweiz (CH)',
        'Deutschland (DE)',
        '1980-01-31',
        'Ownership, SeniorManagingOfficial',
      ]),
    );
    // a person the record holds without data shows dashes
    expect(
      within(second)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(expect.arrayContaining(['Name', '-', 'Adresse', 'Geburtsdatum', 'Rollen', 'Steuerliche Wohnsitze']));
  });

  it('shows the declaration "no tax residence" of the account and of a controlling person, with its review reason', () => {
    render(
      <TaxResidenceResult
        step={step(
          {
            accountType: 'Organization',
            residenceCountry: { id: 1, symbol: 'CH' },
            taxResidences: [],
            noTaxResidence: true,
            controllingPersons: [
              { lastName: 'Lovelace', taxResidences: [], noTaxResidence: true },
              { lastName: 'Hopper', taxResidences: [{ country: { id: 1, symbol: 'CH' } }] },
            ],
            confirmed: true,
          },
          'EntitySelfCertification;NoTaxResidenceDeclared',
        )}
      />,
    );

    expect(rowValue('Gründe der manuellen Prüfung')).toHaveTextContent('NoTaxResidenceDeclared');
    const lists = screen
      .getAllByText('Steuerliche Wohnsitze')
      .map((label) => (label.closest('tr') as HTMLElement).cells[1].textContent);
    expect(lists).toEqual([
      'kein steuerlicher Wohnsitz (erklärt)',
      'kein steuerlicher Wohnsitz (erklärt)',
      'LandTINSchweiz (CH)keine TIN',
    ]);
  });

  describe('the onboarding answer on the operational activity', () => {
    const LABEL = 'Angabe im Onboarding';
    const NOTE = '(weicht von der Klassifikation der Selbstauskunft ab)';
    const organization = (fields: object) => step({ accountType: 'Organization', confirmed: true, ...fields });

    it.each([
      ['ActiveEntity', false, 'PassiveEntity', 'Nein'],
      ['PassiveEntity', true, 'ActiveEntity', 'Ja'],
      ['ExcludedPerson', true, 'ActiveEntity', 'Ja'],
    ])('stands in red beside %s when it suggests another one', (entityType, isOperational, suggested, answer) => {
      render(
        <TaxResidenceResult
          step={organization({
            entityType,
            onboardingClassification: { isOperational, entityType: suggested, kycStepId: 7 },
          })}
        />,
      );

      expect(rowValue('Klassifikation')).toHaveTextContent(new RegExp(`^${entityType}$`));
      expect(rowValue(LABEL).textContent).toBe(`Operativ tätig: ${answer}, entspricht ${suggested} ${NOTE}`);
      expect(rowValue(LABEL).firstChild).toHaveClass('text-dfxRed-100');
    });

    it('stands plain beside the same classification', () => {
      render(
        <TaxResidenceResult
          step={organization({
            entityType: 'ActiveEntity',
            onboardingClassification: { isOperational: true, entityType: 'ActiveEntity', kycStepId: 7 },
          })}
        />,
      );

      expect(rowValue(LABEL).textContent).toBe('Operativ tätig: Ja, entspricht ActiveEntity');
      expect(rowValue(LABEL).firstChild).not.toHaveClass('text-dfxRed-100');
    });

    it.each([
      ['a result of an older API', { entityType: 'ActiveEntity' }],
      ['a null', { entityType: 'ActiveEntity', onboardingClassification: null }],
      ['an answer without a classification', { entityType: 'ActiveEntity', onboardingClassification: {} }],
      ['a result without a classification', { onboardingClassification: { entityType: 'ActiveEntity' } }],
    ])('is not shown for %s', (_case, fields) => {
      render(<TaxResidenceResult step={organization(fields)} />);
      expect(screen.queryByText(LABEL)).not.toBeInTheDocument();
    });

    it('shows the review reason of a contradiction as a reason of the review, not of a rejection', () => {
      render(
        <TaxResidenceResult step={step({ confirmed: true }, 'EntitySelfCertification;TaxEntityOnboardingMismatch')} />,
      );

      expect(rowValue('Gründe der manuellen Prüfung')).toHaveTextContent(
        /^EntitySelfCertification;TaxEntityOnboardingMismatch$/,
      );
      expect(screen.queryByText('Ablehnungsgründe')).not.toBeInTheDocument();
    });
  });

  // the API adds the reason codes of a staff fail to the codes of the review job in the stored comment
  it('shows the reasons of the review and the labels of the reason codes of a fail in rows of their own', () => {
    render(
      <TaxResidenceResult
        step={step(
          { confirmed: true },
          'EntitySelfCertification;NoTinDeclared;ControllingPersonsIncomplete;TinNotPlausible',
        )}
      />,
    );

    expect(rowValue('Gründe der manuellen Prüfung')).toHaveTextContent(/^EntitySelfCertification;NoTinDeclared$/);
    expect(rowValue('Ablehnungsgründe')).toHaveTextContent(
      /^Beherrschende Personen unvollständig; TIN nicht plausibel$/,
    );
  });

  it('shows only the reasons of a fail when the comment holds no reason of the review', () => {
    render(<TaxResidenceResult step={step({ confirmed: true }, 'TinNotPlausible')} />);

    expect(screen.queryByText('Gründe der manuellen Prüfung')).not.toBeInTheDocument();
    expect(rowValue('Ablehnungsgründe')).toHaveTextContent(/^TIN nicht plausibel$/);
  });

  it('shows neither row without a comment', () => {
    render(<TaxResidenceResult step={step({ confirmed: true })} />);

    expect(screen.queryByText('Gründe der manuellen Prüfung')).not.toBeInTheDocument();
    expect(screen.queryByText('Ablehnungsgründe')).not.toBeInTheDocument();
  });

  it('shows a self-certification without a confirmation and without a date of birth', () => {
    render(
      <TaxResidenceResult
        step={step({
          accountType: 'Personal',
          residenceCountry: { id: 1, symbol: 'CH' },
          taxResidences: [{ country: { id: 1, symbol: 'CH' } }],
          submittedAt: '2027-01-15T10:00:00.000Z',
        })}
      />,
    );

    expect(within(rowValue('Steuerliche Wohnsitze')).getAllByRole('row')[1]).toHaveTextContent('Schweiz (CH)keine TIN');
    // the form asked no confirmation, so the tab does not say that the customer refused one
    expect(rowValue('Bestätigt')).toHaveTextContent(/^nicht abgefragt$/);
    // the time of the submission shows although nothing was confirmed
    expect(rowValue('Eingereicht am').textContent).toBe(formatDateTime('2027-01-15T10:00:00.000Z'));
    expect(screen.queryByText('Geburtsdatum')).not.toBeInTheDocument();
  });

  it('shows an unconfirmed record without states', () => {
    render(<TaxResidenceResult step={step({ confirmed: false })} />);

    expect(rowValue('Kontotyp bei Abgabe')).toHaveTextContent('-');
    expect(rowValue('Steuerliche Wohnsitze')).toHaveTextContent('-');
    expect(rowValue('Bestätigt')).toHaveTextContent(/^Nein$/);
    // a result of an older API names no submission time
    expect(screen.queryByText('Eingereicht am')).not.toBeInTheDocument();
  });

  describe('the account type of the account now', () => {
    it.each([
      ['Organization', 'Personal'],
      ['Personal', 'Organization'],
    ])('names both types when the declaration was made as %s and the account is %s now', (declared, current) => {
      render(
        <TaxResidenceResult step={step({ accountType: declared, confirmed: true })} currentAccountType={current} />,
      );

      expect(rowValue('Kontotyp bei Abgabe')).toHaveTextContent(new RegExp(`^${declared}$`));
      expect(rowValue('Aktueller Kontotyp')).toHaveTextContent(
        `${current} (weicht vom Kontotyp bei Abgabe ab; die Checks folgen dem Kontotyp bei Abgabe)`,
      );
    });

    it.each([
      ['the same type', { accountType: 'Personal', confirmed: true }, 'Personal'],
      ['an account without a type', { accountType: 'Personal', confirmed: true }, undefined],
      ['a declaration that names no type', { confirmed: true }, 'Personal'],
    ])('shows the declared type alone for %s', (_case, result, current) => {
      render(<TaxResidenceResult step={step(result)} currentAccountType={current} />);

      expect(rowValue('Kontotyp bei Abgabe')).toBeInTheDocument();
      expect(screen.queryByText('Aktueller Kontotyp')).not.toBeInTheDocument();
    });
  });
});
