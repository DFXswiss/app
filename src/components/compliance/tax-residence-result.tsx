import { type JSX, type ReactNode } from 'react';
import { KycStepInfo } from 'src/hooks/compliance.hook';
import { formatDateTime } from 'src/util/compliance-helpers';
import { regionName } from 'src/util/country.util';
import { splitTaxResidenceComment } from 'src/util/tax-residence-reject-reason';

// The tax self-certification of a TaxResidence step as the API stores it in the step result (DFXswiss/backend,
// KycTaxResidenceResult), for the manual review: the declared states with their TINs, the date of birth of an
// individual, and the classification and controlling persons of an entity. Countries come as id and ISO code.

interface ResultCountry {
  id?: number;
  symbol?: string;
}

interface ResultResidence {
  country?: ResultCountry;
  tin?: string;
  // the customer declared that no TIN was received from this country (a country whose TIN is optional)
  noTin?: boolean;
}

function tinText(residence: ResultResidence): string {
  if (residence.tin != null) return residence.tin;
  return residence.noTin ? 'keine TIN erhalten (erklärt)' : 'keine TIN';
}

// The API stores `confirmed` only when the submission carried the confirmation. Without it the form asked none, which is
// no refusal of the customer.
function confirmationText({ confirmed, confirmedAt }: TaxResidenceStepResult): string {
  if (confirmed == null) return 'nicht abgefragt';
  if (!confirmed) return 'Nein';
  return confirmedAt ? `Ja (${formatDateTime(confirmedAt)})` : 'Ja';
}

interface ResultControllingPerson {
  firstName?: string;
  lastName?: string;
  address?: { street?: string; houseNumber?: string; zip?: string; city?: string; country?: ResultCountry };
  birthday?: string;
  roles?: string[];
  taxResidences?: ResultResidence[];
  noTaxResidence?: boolean;
}

// The onboarding answer of an organization on its operational activity as it was when the self-certification was
// submitted, with the classification it suggests; the result of an individual or of an older API has none.
interface ResultOnboardingClassification {
  isOperational?: boolean;
  entityType?: string;
  kycStepId?: number;
}

interface TaxResidenceStepResult {
  onboardingClassification?: ResultOnboardingClassification;
  accountType?: string;
  residenceCountry?: ResultCountry;
  taxResidences?: ResultResidence[];
  // the customer declared to have no tax residence, here for the account and above for a controlling person; the list
  // of tax residences is empty then
  noTaxResidence?: boolean;
  birthday?: string;
  entityType?: string;
  entityCriterion?: string;
  controllingPersons?: ResultControllingPerson[];
  confirmed?: boolean;
  confirmedAt?: string;
  // the time of the submission, also without a confirmation; the result of an older API has none
  submittedAt?: string;
}

function parseResult(result: string | undefined): TaxResidenceStepResult | undefined {
  if (!result) return undefined;

  try {
    const parsed: unknown = JSON.parse(result);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as TaxResidenceStepResult)
      : undefined;
  } catch {
    return undefined;
  }
}

// The German name with the ISO code, as the whole tab is in German; the code alone when the browser knows no name.
function countryText(country: ResultCountry | undefined): string {
  if (country?.symbol == null) return country?.id != null ? `#${country.id}` : '-';

  const name = regionName(country.symbol, 'de');
  return name ? `${name} (${country.symbol})` : country.symbol;
}

// The onboarding answer beside the submitted classification: plain when it suggests the same one, in red when it
// suggests another. Both can be right, as the tax definition differs from the question of the onboarding.
function OnboardingRow({
  classification,
  onboarding,
}: {
  classification: string;
  onboarding: ResultOnboardingClassification;
}): JSX.Element {
  const isDifferent = onboarding.entityType !== classification;

  return (
    <Row label="Angabe im Onboarding">
      <span className={isDifferent ? 'text-dfxRed-100 font-semibold' : undefined}>
        Operativ tätig: {onboarding.isOperational ? 'Ja' : 'Nein'}, entspricht {onboarding.entityType}
        {isDifferent && ' (weicht von der Klassifikation der Selbstauskunft ab)'}
      </span>
    </Row>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <tr>
      <td className="py-0.5 pr-4 text-left text-sm text-dfxBlue-800 w-56 align-top">{label}</td>
      <td className="py-0.5 text-left text-sm text-dfxBlue-800">{children}</td>
    </tr>
  );
}

function ResidenceTable({
  residences,
  noTaxResidence,
}: {
  residences: ResultResidence[] | undefined;
  noTaxResidence: boolean | undefined;
}): JSX.Element {
  if (noTaxResidence) return <span className="font-semibold">kein steuerlicher Wohnsitz (erklärt)</span>;
  if (!residences?.length) return <span>-</span>;

  return (
    <table className="w-full">
      <thead>
        <tr>
          <th className="text-left text-xs text-dfxGray-700 font-semibold pr-4">Land</th>
          <th className="text-left text-xs text-dfxGray-700 font-semibold">TIN</th>
        </tr>
      </thead>
      <tbody>
        {residences.map((residence, i) => (
          <tr key={i}>
            <td className="py-0.5 pr-4 text-left text-sm text-dfxBlue-800">{countryText(residence.country)}</td>
            <td className="py-0.5 text-left text-sm text-dfxBlue-800 font-mono">{tinText(residence)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function TaxResidenceResult({
  step,
  currentAccountType,
}: {
  step: KycStepInfo | undefined;
  // the account type of the account now; the self-certification names the one it was made for
  currentAccountType?: string;
}): JSX.Element | null {
  const result = parseResult(step?.result);
  if (!step || !result) return null;

  const persons = result.controllingPersons ?? [];
  // the review job's reasons and the reason codes of a staff fail, which the API stores in one comment
  const { reviewReasons, rejectionLabels } = splitTaxResidenceComment(step.comment ?? '');

  return (
    <div>
      <h3 className="text-dfxGray-700 mb-2 font-semibold text-sm">Selbstauskunft</h3>
      <div className="bg-white rounded-lg shadow-sm p-3 flex flex-col gap-3">
        <table className="w-full">
          <tbody>
            {reviewReasons.length > 0 && <Row label="Gründe der manuellen Prüfung">{reviewReasons.join(';')}</Row>}
            {rejectionLabels.length > 0 && <Row label="Ablehnungsgründe">{rejectionLabels.join('; ')}</Row>}
            <Row label="Kontotyp bei Abgabe">{result.accountType ?? '-'}</Row>
            {result.accountType && currentAccountType && result.accountType !== currentAccountType && (
              <Row label="Aktueller Kontotyp">
                <span className="text-dfxRed-100 font-semibold">
                  {currentAccountType} (weicht vom Kontotyp bei Abgabe ab; die Checks folgen dem Kontotyp bei Abgabe)
                </span>
              </Row>
            )}
            <Row label="Land der Wohnsitzadresse">{countryText(result.residenceCountry)}</Row>
            <Row label="Steuerliche Wohnsitze">
              <ResidenceTable residences={result.taxResidences} noTaxResidence={result.noTaxResidence} />
            </Row>
            {result.birthday && <Row label="Geburtsdatum">{result.birthday}</Row>}
            {result.entityType && <Row label="Klassifikation">{result.entityType}</Row>}
            {result.entityType && result.onboardingClassification?.entityType && (
              <OnboardingRow classification={result.entityType} onboarding={result.onboardingClassification} />
            )}
            {result.entityCriterion && <Row label="Kriterium">{result.entityCriterion}</Row>}
            {result.submittedAt && <Row label="Eingereicht am">{formatDateTime(result.submittedAt)}</Row>}
            <Row label="Bestätigt">{confirmationText(result)}</Row>
          </tbody>
        </table>

        {persons.map((person, i) => (
          <div key={i} className="border-t border-dfxGray-300 pt-2">
            <h4 className="text-dfxGray-700 mb-1 font-semibold text-xs uppercase">Beherrschende Person {i + 1}</h4>
            <table className="w-full">
              <tbody>
                <Row label="Name">{[person.firstName, person.lastName].filter(Boolean).join(' ') || '-'}</Row>
                <Row label="Adresse">
                  {[
                    [person.address?.street, person.address?.houseNumber].filter(Boolean).join(' '),
                    [person.address?.zip, person.address?.city].filter(Boolean).join(' '),
                    countryText(person.address?.country),
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </Row>
                <Row label="Geburtsdatum">{person.birthday ?? '-'}</Row>
                <Row label="Rollen">{person.roles?.length ? person.roles.join(', ') : '-'}</Row>
                <Row label="Steuerliche Wohnsitze">
                  <ResidenceTable residences={person.taxResidences} noTaxResidence={person.noTaxResidence} />
                </Row>
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </div>
  );
}
