import type { ApiError, Country } from '@dfx.swiss/react';
import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { ErrorHint } from 'src/components/error-hint';
import { useSettingsContext } from 'src/contexts/settings.context';
import type { OrganizationDetail } from 'src/hooks/compliance.hook';
import { useStaffVerifiedName } from 'src/hooks/staff-verified-name.hook';
import {
  EDITABLE_ORGANIZATION_FIELDS,
  EditableOrganizationField,
  initialOrganizationEditValues,
  OrganizationEditValues,
  planOrganizationEdit,
} from 'src/util/organization-edit.util';
import { STAFF_NAME_MISSING, staffNameLoadError } from './staff-identity';

// The API answers 404 while its switch userDataOperatorMutation is off.
const OPERATOR_MUTATION_DISABLED = 'Editing organization data is not enabled on this environment yet.';

interface Props {
  userDataId: number;
  organization: OrganizationDetail;
  // The text fields the role may change; the others are shown read only and never sent.
  fields: readonly EditableOrganizationField[];
  onSave: (userDataId: number, payload: Record<string, string | number>, comment: string) => Promise<void>;
  onCancel: () => void;
}

interface FieldsProps extends Props {
  countries: Country[];
}

// The colours are per state: Tailwind decides between two background classes by the order of its CSS, not of the
// attribute, so a read-only field must not carry the editable colours as well.
const inputBaseClass =
  'w-full px-3 py-2 text-sm border border-dfxGray-300 rounded focus:outline-none focus:border-dfxBlue-800';
const inputClass = `${inputBaseClass} bg-white text-dfxBlue-800`;
const readOnlyInputClass = `${inputBaseClass} bg-dfxGray-300 text-dfxGray-700 cursor-not-allowed`;
const labelClass = 'text-sm font-medium text-dfxBlue-800';
const buttonClass =
  'px-3 py-1 text-xs text-white bg-dfxBlue-800 hover:bg-dfxBlue-800/80 rounded transition-colors whitespace-nowrap';
const secondaryButtonClass =
  'px-3 py-1 text-xs bg-white text-dfxBlue-800 border border-dfxBlue-800 rounded hover:bg-dfxGray-300 transition-colors whitespace-nowrap';

export function OrganizationEditForm({
  userDataId,
  organization,
  fields,
  onSave,
  onCancel,
}: Readonly<Props>): JSX.Element {
  const { countries } = useSettingsContext();

  // The country list is fetched after the panel mounts. Editing before it arrives would lock the
  // preselected country as "none", so an organization with a country waits for the list.
  if (countries.length === 0 && organization.country?.symbol) {
    return (
      <>
        <div className="px-3 py-2 text-sm text-dfxGray-700">Loading countries…</div>
        <div className="px-3 py-2">
          <button type="button" className={secondaryButtonClass} onClick={onCancel}>
            Cancel
          </button>
        </div>
      </>
    );
  }

  return (
    <OrganizationEditFields
      userDataId={userDataId}
      organization={organization}
      fields={fields}
      countries={countries}
      onSave={onSave}
      onCancel={onCancel}
    />
  );
}

function saveErrorMessage(e: unknown): string {
  const apiError = e as Partial<ApiError> | null | undefined;
  if (apiError?.statusCode === 404) return OPERATOR_MUTATION_DISABLED;
  if (apiError?.message) return apiError.message;
  return 'Failed to save the organization data';
}

function OrganizationEditFields({
  userDataId,
  organization,
  fields,
  countries,
  onSave,
  onCancel,
}: Readonly<FieldsProps>): JSX.Element {
  const { name: clerk, isLoading: isLoadingClerk, error: clerkError } = useStaffVerifiedName();

  // Captured once, with the countries already loaded: the initial values must not drift apart from
  // the edited ones while the user is typing.
  const [initial] = useState(() => initialOrganizationEditValues(organization, countries));
  const [values, setValues] = useState<OrganizationEditValues>(initial);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const userDataIdRef = useRef(userDataId);
  userDataIdRef.current = userDataId;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    savingRef.current = false;
    setSaving(false);
    setError(undefined);
  }, [userDataId]);

  const plan = useMemo(() => planOrganizationEdit(initial, values, fields), [initial, values, fields]);
  const hasChanges = Object.keys(plan.payload).length > 0;
  const hasErrors = plan.errors.length > 0;
  const hasReason = reason.trim().length > 0;
  const requiredInputsPresent = hasChanges && !hasErrors && hasReason;
  const canSave = !!clerk && !isLoadingClerk && !saving && requiredInputsPresent;

  function updateText(field: EditableOrganizationField, value: string): void {
    setValues((current) => ({ ...current, text: { ...current.text, [field]: value } }));
  }

  async function save(): Promise<void> {
    if (savingRef.current || !clerk || isLoadingClerk || !requiredInputsPresent) return;

    savingRef.current = true;
    setSaving(true);
    setError(undefined);
    const requestedId = userDataId;
    const editPlan = plan;
    const comment = reason.trim();

    // The panel sends the request, and on success closes this form and reloads the account.
    try {
      await onSave(requestedId, editPlan.payload, comment);
    } catch (e: unknown) {
      if (mountedRef.current && userDataIdRef.current === requestedId) setError(saveErrorMessage(e));
      if (userDataIdRef.current === requestedId) {
        savingRef.current = false;
        if (mountedRef.current) setSaving(false);
      }
      return;
    }

    if (userDataIdRef.current === requestedId) {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  }

  return (
    <form
      className="px-3 py-2 flex flex-col gap-2"
      data-testid="organization-edit-form"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      {EDITABLE_ORGANIZATION_FIELDS.map((field) => {
        const editable = fields.includes(field);
        return (
          <div key={field} className="flex flex-col gap-1">
            <label htmlFor={`organization-edit-${field}`} className={labelClass}>
              {field}
            </label>
            <input
              id={`organization-edit-${field}`}
              className={editable ? inputClass : readOnlyInputClass}
              value={editable ? values.text[field] : initial.text[field]}
              readOnly={!editable}
              onChange={(e) => updateText(field, e.target.value)}
            />
          </div>
        );
      })}

      <div className="flex flex-col gap-1">
        <label htmlFor="organization-edit-country" className={labelClass}>
          country
        </label>
        <select
          id="organization-edit-country"
          className={inputClass}
          value={values.countryId ?? ''}
          onChange={(e) =>
            setValues({ ...values, countryId: e.target.value === '' ? undefined : Number(e.target.value) })
          }
        >
          {initial.countryId === undefined && <option value="">No country</option>}
          {countries.map((country) => (
            <option key={country.id} value={country.id}>
              {country.name}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="organization-edit-reason" className={labelClass}>
          Reason
        </label>
        <textarea
          id="organization-edit-reason"
          className={inputClass}
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>

      {hasErrors &&
        plan.errors.map((message) => (
          <p key={message} data-testid="organization-edit-validation" className="text-sm text-dfxRed-100">
            {message}
          </p>
        ))}
      {!isLoadingClerk && !clerk && (
        <ErrorHint message={clerkError ? staffNameLoadError(clerkError) : STAFF_NAME_MISSING} />
      )}
      {error && <ErrorHint message={error} />}

      <div className="flex gap-2">
        <button type="submit" className={buttonClass} disabled={!canSave}>
          Save
        </button>
        <button type="button" className={secondaryButtonClass} onClick={onCancel} disabled={saving}>
          Cancel
        </button>
      </div>
    </form>
  );
}
