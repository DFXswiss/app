import {
  AccountType,
  ApiError,
  ControllingPersonRole,
  Country,
  KycStepSession,
  KycTaxResidenceData,
  KycTaxResidenceInfo,
  MaxControllingPersons,
  MaxTaxResidences,
  TaxEntityCriterion,
  TaxEntityType,
  TaxTinRequirement,
  Utils,
  Validations,
  useKyc,
} from '@dfx.swiss/react';
import {
  Form,
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledDropdown,
  StyledDropdownMultiChoice,
  StyledHorizontalStack,
  StyledInput,
  StyledLoadingSpinner,
  StyledSearchDropdown,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { Fragment, PropsWithChildren, RefObject, useEffect, useRef, useState, type JSX } from 'react';
import {
  Control,
  FieldError,
  UseFormGetFieldState,
  UseFormSetValue,
  UseFormTrigger,
  useFieldArray,
  useForm,
  useWatch,
} from 'react-hook-form';
import { useSettingsContext } from '../contexts/settings.context';
import { useCountryField } from '../hooks/country-field.hook';
import { retriedRead } from '../util/retried-read.util';
import {
  ShownFinding,
  TaxResidenceForm,
  TaxResidenceFormContext,
  TaxResidenceRow,
  TinError,
  checkTin,
  chosenCountryIds,
  criteriaOf,
  currentFindings,
  emptyControllingPerson,
  emptyResidence,
  getApiFindings,
  isTaxResidenceFormComplete,
  isValidBirthday,
  locateFinding,
  needsCriterion,
  normalizeTin,
  tinRequirement,
  toShownFindings,
  toTaxResidenceData,
} from '../util/tax-residence';
import {
  TaxPrefillSource,
  hasResidenceCountry,
  hasTaxResidencePrefill,
  initialTaxResidenceForm,
  isConfirmationRequired,
  isNoTaxResidenceAllowed,
  readResidenceCountry,
  readTaxResidencePrefill,
} from '../util/tax-residence-prefill';
import { CheckboxRow } from './checkbox-row';
import { ErrorHint } from './error-hint';
import { KycTaxResidenceFaq } from './kyc-tax-residence-faq';

export interface KycTaxResidenceProps {
  rootRef: RefObject<HTMLDivElement | null>;
  code: string;
  isLoading: boolean;
  step: KycStepSession;
  onDone: () => void;
  onBack: () => void;
  onCancel?: () => void;
  isCanceling?: boolean;
}

// The KYC step TaxResidence: the tax self-certification of the crypto AEOI (CARF). The form follows what the API
// hands out for the step (GET data/tax/:id: the account type, whether the date of birth and the confirmation are asked,
// the country of the residence address and, for an organization, what is known already); a 404 means the step is
// switched off or no longer open.
export function KycTaxResidence(props: KycTaxResidenceProps): JSX.Element {
  const { translate, countries, countriesFailed, reloadCountries } = useSettingsContext();
  const { getTaxResidenceData } = useKyc();
  const { code, step, onBack } = props;

  // the form info with the session URL it belongs to
  const [info, setInfo] = useState<{ data: KycTaxResidenceInfo; url: string }>();
  const [loadError, setLoadError] = useState<{ unavailable: boolean; message?: string }>();

  useEffect(() => {
    // a new session of the step loads its own form info
    setInfo(undefined);
    setLoadError(undefined);

    const url = step.session?.url;
    if (!url) {
      setLoadError({ unavailable: true });
      return;
    }

    // an answer for a step that is no longer shown is dropped
    let isCurrent = true;
    retriedRead(() => getTaxResidenceData(code, url), { isCurrent: () => isCurrent })
      .then((data) => isCurrent && setInfo({ data, url }))
      .catch((error: ApiError) => {
        if (!isCurrent) return;
        setLoadError(
          error?.statusCode === 404 ? { unavailable: true } : { unavailable: false, message: error?.message },
        );
      });

    return () => {
      isCurrent = false;
    };
  }, [code, step.session?.url]);

  if (loadError) {
    return (
      <StyledVerticalStack gap={6} full center>
        {loadError.unavailable ? (
          <p className="text-dfxGray-700">
            {translate('screens/kyc', 'This step is currently not available. Please try again later.')}
          </p>
        ) : (
          <div>
            <ErrorHint message={loadError.message ?? 'Unknown error'} />
          </div>
        )}
        <StyledButton
          type="button"
          width={StyledButtonWidth.MIN}
          label={translate('general/actions', 'Back')}
          onClick={onBack}
        />
      </StyledVerticalStack>
    );
  }

  // the form takes what is known once, when it opens: a prefill and the residence country name countries by id, so they
  // wait for the country list; when that did not load, the customer can try again
  const waitsForCountries =
    info && !countries.length && (hasTaxResidencePrefill(info.data) || hasResidenceCountry(info.data));
  if (waitsForCountries && countriesFailed) {
    return (
      <StyledVerticalStack gap={6} full center>
        <p role="alert" className="text-dfxRed-100">
          {translate('screens/kyc', 'The countries could not be loaded.')}
        </p>
        <StyledHorizontalStack gap={4} center>
          <StyledButton
            type="button"
            color={StyledButtonColor.STURDY_WHITE}
            width={StyledButtonWidth.MIN}
            label={translate('general/actions', 'Back')}
            onClick={onBack}
          />
          <StyledButton
            type="button"
            width={StyledButtonWidth.MIN}
            label={translate('general/actions', 'Try again')}
            onClick={reloadCountries}
          />
        </StyledHorizontalStack>
      </StyledVerticalStack>
    );
  }
  if (!info || waitsForCountries) return <StyledLoadingSpinner size={SpinnerSize.LG} />;

  return <TaxResidenceFormView {...props} url={info.url} info={info.data} />;
}

// texts of the classification, the criteria and the roles; the keys are the English texts of the catalogs. Built when
// the form renders, not when the module loads, so a screen that never shows the step does not need its enums.
const entityTypeTexts = (): Record<TaxEntityType, { label: string; description: string }> => ({
  [TaxEntityType.ACTIVE_ENTITY]: {
    label: 'Active entity',
    description:
      'An entity that mainly carries on a business: less than 50% of its income is passive income (such as interest, dividends or rents) and less than 50% of its assets produce passive income, or it meets one of the other criteria below.',
  },
  [TaxEntityType.EXCLUDED_PERSON]: {
    label: 'Excluded person',
    description:
      'A company whose shares are regularly traded on an established securities market or a company related to it, a governmental entity, an international organisation, a central bank or a financial institution.',
  },
  [TaxEntityType.PASSIVE_ENTITY]: {
    label: 'Passive entity',
    description:
      'Any other entity, in particular one whose income is mainly passive (such as interest, dividends or rents). Its controlling persons and their tax residences must be declared.',
  },
});

const criterionTexts = (): Record<TaxEntityCriterion, string> => ({
  [TaxEntityCriterion.PASSIVE_INCOME_BELOW_HALF]:
    'Less than 50% of the gross income of the preceding year is passive income, and less than 50% of the assets produce passive income',
  [TaxEntityCriterion.NON_FINANCIAL_GROUP_HOLDING]:
    'Holds shares of, or finances and serves, subsidiaries that carry on a business other than that of a financial institution',
  [TaxEntityCriterion.START_UP]:
    'Start-up in its first 24 months that invests in a business other than that of a financial institution',
  [TaxEntityCriterion.LIQUIDATION_OR_REORGANIZATION]:
    'In liquidation or reorganisation and not a financial institution in the past five years',
  [TaxEntityCriterion.GROUP_FINANCING]:
    'Mainly finances and hedges for related entities that are not financial institutions',
  [TaxEntityCriterion.NON_PROFIT]:
    'Non-profit organisation exempt from income tax (e.g. charitable, religious, cultural, scientific or educational purpose)',
  [TaxEntityCriterion.LISTED_ENTITY]: 'Its shares are regularly traded on an established securities market',
  [TaxEntityCriterion.LISTED_ENTITY_RELATED]:
    'Related entity of a company whose shares are regularly traded on an established securities market',
  [TaxEntityCriterion.GOVERNMENTAL_ENTITY]: 'Governmental entity',
  [TaxEntityCriterion.INTERNATIONAL_ORGANIZATION]: 'International organisation',
  [TaxEntityCriterion.CENTRAL_BANK]: 'Central bank',
  [TaxEntityCriterion.FINANCIAL_INSTITUTION]: 'Financial institution',
});

const roleTexts = (): Record<ControllingPersonRole, string> => ({
  [ControllingPersonRole.OWNERSHIP]: 'Controls the legal person by ownership',
  [ControllingPersonRole.OTHER_MEANS]: 'Controls the legal person by other means',
  [ControllingPersonRole.SENIOR_MANAGING_OFFICIAL]: 'Senior managing official of the legal person',
  [ControllingPersonRole.TRUST_SETTLOR]: 'Settlor of the trust',
  [ControllingPersonRole.TRUST_TRUSTEE]: 'Trustee of the trust',
  [ControllingPersonRole.TRUST_PROTECTOR]: 'Protector of the trust',
  [ControllingPersonRole.TRUST_BENEFICIARY]: 'Beneficiary of the trust',
  [ControllingPersonRole.TRUST_OTHER]: 'Other controlling person of the trust',
  [ControllingPersonRole.ARRANGEMENT_SETTLOR]: 'Settlor-equivalent of another legal arrangement',
  [ControllingPersonRole.ARRANGEMENT_TRUSTEE]: 'Trustee-equivalent of another legal arrangement',
  [ControllingPersonRole.ARRANGEMENT_PROTECTOR]: 'Protector-equivalent of another legal arrangement',
  [ControllingPersonRole.ARRANGEMENT_BENEFICIARY]: 'Beneficiary-equivalent of another legal arrangement',
  [ControllingPersonRole.ARRANGEMENT_OTHER]: 'Other controlling person of another legal arrangement',
});

// where a classification selected in advance comes from
const prefillTexts: Record<TaxPrefillSource, string> = {
  [TaxPrefillSource.ONBOARDING]:
    'Selected based on the answer in the onboarding on whether the organisation is operationally active. Please check it, because the tax definition differs: a holding company of operating subsidiaries can be an active entity without being operationally active itself, and an operationally active company can be a passive entity if at least 50% of its income or assets are passive.',
  [TaxPrefillSource.SELF_CERTIFICATION]:
    'Selected based on the last tax self-certification of the organisation. Please check whether it still applies.',
};

// error keys the shared validation texts know; every other message of a rule below is already translated
const SharedErrorKeys = ['required', 'date_format'];

type ResidencePath = 'taxResidences' | `controllingPersons.${number}.taxResidences`;

// The props that tie a field to the form. Every field gets them itself: the Form of the component library does not
// reach the fields of a mapped list or of a child component.
type Bind = (name: string) => { name: string; control: Control<TaxResidenceForm>; rules: unknown; error?: FieldError };

// The accessible name of a control whose visible label repeats in the form (every row has a country and a TIN, every
// controlling person a name and an address): the row or person it belongs to, then its label.
function nameIn(context: string, label: string): string {
  return `${context}: ${label}`;
}

// The accessible name of a list that opens from a button: its label and what is chosen, as the button shows it.
function nameWithValue(name: string, value: string): string {
  return `${name}: ${value}`;
}

// Mounts its children anew whenever `on` changes. The key stands in a component of its own, because the Form of the
// component library replaces the key of every element it reaches by the element's position.
function MountedAnew({ on, children }: PropsWithChildren<{ on: number }>): JSX.Element {
  return <Fragment key={on}>{children}</Fragment>;
}

// A list of tax residences (of the account or of a controlling person): 1 to MaxTaxResidences rows, each country once.
// The first row has no title of its own; the accessible names and the findings call it "Tax residence 1".
// The TIN of a row follows the level of its country for the person type of the list (tinRequirement): Required a TIN
// field, Optional a TIN field or the tick "no TIN received", NotIssued neither. Where the API takes it, a tick below the
// list declares "no tax residence" instead: the rows are not shown then, and come back as they were when it is unticked.
function ResidenceList({
  path,
  context,
  isEntity,
  offersNoTaxResidence,
  control,
  bind,
  rootRef,
  setValue,
  trigger,
  getFieldState,
}: {
  path: ResidencePath;
  // the controlling person the list belongs to, as the form names it ("Controlling person 2"); none for the account
  context?: string;
  isEntity: boolean;
  offersNoTaxResidence: boolean;
  control: Control<TaxResidenceForm>;
  bind: Bind;
  rootRef: RefObject<HTMLDivElement | null>;
  setValue: UseFormSetValue<TaxResidenceForm>;
  trigger: UseFormTrigger<TaxResidenceForm>;
  getFieldState: UseFormGetFieldState<TaxResidenceForm>;
}): JSX.Element {
  const { translate, countries } = useSettingsContext();
  const countryField = useCountryField(countries);
  const { fields, append, remove } = useFieldArray({ control, name: path as 'taxResidences' });
  const rows = useWatch({ control, name: path as 'taxResidences' });

  const noTaxResidencePath = path.replace(/taxResidences$/, 'noTaxResidence') as 'noTaxResidence';
  const noTaxResidence = !!useWatch({ control, name: noTaxResidencePath });
  const noTaxResidenceText = translate(
    'screens/kyc',
    isEntity
      ? 'The organisation has no tax residence'
      : context
        ? 'This person has no tax residence'
        : 'I have no tax residence',
  );

  const tinPath = (i: number) => `${path}.${i}.tin` as `taxResidences.${number}.tin`;
  const noTinPath = (i: number) => `${path}.${i}.noTin` as `taxResidences.${number}.noTin`;

  // The country of each row as last seen, by the row's field id (a removed row moves the others up with their ids).
  // When the country of a row changes, the row follows the level of the new country at once: a TIN or a tick the new
  // level does not allow is cleared (it is not sent either way), and a TIN, a tick or a message it keeps is checked
  // again against the new country, so a disabled Next never comes without its message and no stale message stays.
  const seenCountries = useRef(new Map<string, number | undefined>());
  useEffect(() => {
    fields.forEach((field, i) => {
      const row = rows[i];
      const countryId = row?.country?.id;
      const isKnown = seenCountries.current.has(field.id);
      const previous = seenCountries.current.get(field.id);
      seenCountries.current.set(field.id, countryId);
      if (!isKnown || previous === countryId) return;

      const level = tinRequirement(row?.country, isEntity);
      if (row?.noTin && level !== TaxTinRequirement.OPTIONAL) setValue(noTinPath(i), false);

      if (level === TaxTinRequirement.NOT_ISSUED) {
        if (row?.tin) setValue(tinPath(i), '', { shouldValidate: true });
      } else if (normalizeTin(row?.tin) || getFieldState(tinPath(i)).error) {
        trigger(tinPath(i));
      }
    });
  }, [rows, fields]);

  // "no TIN received" replaces the TIN: ticking it clears the field, and the row is checked again either way
  function setNoTin(i: number, noTin: boolean) {
    setValue(noTinPath(i), noTin);
    if (noTin) setValue(tinPath(i), '');
    trigger(tinPath(i));
  }

  return (
    <StyledVerticalStack gap={4} full>
      {(noTaxResidence ? [] : fields).map((field, i) => {
        const taken = chosenCountryIds(rows, i);
        const country = rows[i]?.country;
        const level = tinRequirement(country, isEntity);
        const noTin = level === TaxTinRequirement.OPTIONAL && !!rows[i]?.noTin;
        const rowTitle = translate('screens/kyc', 'Tax residence {{number}}', { number: i + 1 });
        const rowName = context ? `${context}, ${rowTitle}` : rowTitle;

        return (
          <StyledVerticalStack key={field.id} gap={2} full>
            {fields.length > 1 && (
              <StyledHorizontalStack gap={2} spanAcross>
                {i > 0 ? (
                  <p className="text-dfxGray-700 text-sm font-semibold text-start ml-3">{rowTitle}</p>
                ) : (
                  // keeps the button on the right
                  <span />
                )}
                <StyledButton
                  type="button"
                  width={StyledButtonWidth.MIN}
                  color={StyledButtonColor.STURDY_WHITE}
                  label={translate('general/actions', 'Remove')}
                  onClick={() => remove(i)}
                />
              </StyledHorizontalStack>
            )}
            <StyledSearchDropdown<Country>
              {...bind(`${path}.${i}.country`)}
              rootRef={rootRef}
              autocomplete="off"
              label={translate('screens/kyc', 'Country of tax residence')}
              aria-label={nameIn(rowName, translate('screens/kyc', 'Country of tax residence'))}
              placeholder={translate('general/actions', 'Select') + '...'}
              {...countryField}
              items={countryField.items.filter((c) => !taken.includes(c.id))}
              full
              smallLabel
            />
            {country && level !== TaxTinRequirement.NOT_ISSUED && (
              <StyledVerticalStack gap={1} full>
                <StyledInput
                  {...bind(tinPath(i))}
                  autocomplete="off"
                  label={translate('screens/kyc', 'Tax identification number (TIN)')}
                  aria-label={nameIn(rowName, translate('screens/kyc', 'Tax identification number (TIN)'))}
                  placeholder={noTin ? '' : (country.tinFormatDescription ?? '')}
                  disabled={noTin}
                  full
                  smallLabel
                />
                {country.tinFormatDescription && !noTin && (
                  <p className="text-dfxGray-700 text-xs text-start ml-3">
                    {translate('screens/kyc', 'Format: {{format}}', { format: country.tinFormatDescription })}
                  </p>
                )}
                {level === TaxTinRequirement.OPTIONAL && (
                  <CheckboxRow
                    checked={noTin}
                    onChange={(checked) => setNoTin(i, checked)}
                    name={nameIn(rowName, translate('screens/kyc', 'I have not received a TIN from this country'))}
                  >
                    {translate('screens/kyc', 'I have not received a TIN from this country')}
                  </CheckboxRow>
                )}
              </StyledVerticalStack>
            )}
          </StyledVerticalStack>
        );
      })}
      {!noTaxResidence && fields.length < MaxTaxResidences && (
        <StyledButton
          type="button"
          width={StyledButtonWidth.FULL}
          color={StyledButtonColor.STURDY_WHITE}
          label={translate('screens/kyc', 'Add another country of tax residence')}
          onClick={() => append(emptyResidence(), { shouldFocus: false })}
        />
      )}
      {offersNoTaxResidence && (
        <CheckboxRow
          checked={noTaxResidence}
          onChange={(checked) => setValue(noTaxResidencePath, checked)}
          name={context ? nameIn(context, noTaxResidenceText) : noTaxResidenceText}
        >
          {noTaxResidenceText}
        </CheckboxRow>
      )}
    </StyledVerticalStack>
  );
}

function TaxResidenceFormView({
  rootRef,
  code,
  isLoading,
  url,
  onDone,
  onCancel,
  isCanceling,
  info,
}: KycTaxResidenceProps & { url: string; info: KycTaxResidenceInfo }): JSX.Element {
  const { translate, translateError, countries } = useSettingsContext();
  const { setTaxResidenceData } = useKyc();

  const isOrganization = info.accountType === AccountType.ORGANIZATION;
  const context: TaxResidenceFormContext = {
    isOrganization,
    birthdayRequired: !isOrganization && info.birthdayRequired,
    confirmationRequired: isConfirmationRequired(info),
  };
  const offersNoTaxResidence = isNoTaxResidenceAllowed(info);
  const countryField = useCountryField(countries);

  const [isUpdating, setIsUpdating] = useState(false);
  // the findings of a refused submission (ordinary, correctable answers of the API: shown, never reported), or the
  // error of a submission that failed without findings
  const [findings, setFindings] = useState<ShownFinding[]>([]);
  const [submitError, setSubmitError] = useState<string>();

  // what the API knows already, read once when the form opens: a later render or a reload of the country list never
  // overwrites what the customer entered
  const [prefill] = useState(() => readTaxResidencePrefill(info, countries));

  const { control, handleSubmit, setValue, getValues, getFieldState, formState, trigger, unregister } =
    useForm<TaxResidenceForm>({
      mode: 'onTouched',
      defaultValues: initialTaxResidenceForm(prefill, readResidenceCountry(info, countries)),
    });
  // counts how often the criterion was dropped; each time its list is mounted anew (see below)
  const [criterionResets, setCriterionResets] = useState(0);

  const personList = useFieldArray({ control, name: 'controllingPersons' });
  const form = useWatch({ control }) as TaxResidenceForm;
  const entityType = form.entityType;

  // The API names the rows of a finding by their position in the submission. A finding stays only while that still
  // holds: once a row or controlling person is added or removed or the classification changes, or the part a finding
  // names is edited, it is gone, so the form never names a row that has moved or no longer exists.
  useEffect(() => {
    setFindings((shown) => currentFindings(shown, form));
  }, [form]);

  // A criterion belongs to one classification, so a new classification starts without one. A field of react-hook-form
  // that opened with a value shows it again when it is set to undefined, so a known criterion goes with its default
  // value (unregister), and its list is mounted anew. A passive entity starts with one controlling person. The persons
  // stay in the form while another classification is chosen, so switching back shows them as they were.
  useEffect(() => {
    if (form.entityCriterion && !criteriaOf(entityType).includes(form.entityCriterion)) {
      unregister('entityCriterion');
      setCriterionResets((resets) => resets + 1);
    }
    if (entityType === TaxEntityType.PASSIVE_ENTITY && !personList.fields.length) {
      personList.append(emptyControllingPerson(), { shouldFocus: false });
    }
  }, [entityType]);

  function formError(message: string): string {
    return SharedErrorKeys.includes(message) ? translateError(message) : message;
  }

  // the form checks only that the TIN is there where its level asks one; its length and format are checked by the API,
  // which refuses a wrong TIN with a finding for the row
  function tinMessage(error: TinError): string {
    return error === TinError.REQUIRED
      ? 'required'
      : translate('screens/kyc', 'Enter the TIN or confirm that you have not received one.');
  }

  // the rules of a list of tax residences: its country and the person type decide whether a row takes a TIN and
  // whether "no TIN received" may replace it
  function residenceRules(prefix: string, rows: TaxResidenceRow[], isEntity: boolean): [string, unknown][] {
    return rows.flatMap((_, i) => [
      [`${prefix}.${i}.country`, Validations.Required],
      [
        `${prefix}.${i}.tin`,
        Validations.Custom((tin: string) => {
          const country = getValues(`${prefix}.${i}.country` as `taxResidences.${number}.country`);
          const noTin = getValues(`${prefix}.${i}.noTin` as `taxResidences.${number}.noTin`);
          const error = checkTin(country, tin, isEntity, noTin);
          return error ? tinMessage(error) : true;
        }),
      ],
    ]);
  }

  const birthdayRule = [
    Validations.Required,
    Validations.Custom((value: string) => (isValidBirthday(value) ? true : 'date_format')),
  ];

  const rules: Record<string, unknown> = Utils.createRules(
    Object.fromEntries([
      ...residenceRules('taxResidences', form.taxResidences, isOrganization),
      ['birthday', birthdayRule],
      ['entityType', Validations.Required],
      ['entityCriterion', Validations.Required],
      ...form.controllingPersons.flatMap((person, p): [string, unknown][] => [
        [`controllingPersons.${p}.firstName`, Validations.Required],
        [`controllingPersons.${p}.lastName`, Validations.Required],
        // the address is stored with the self-certification and used in no bank payment: the API takes any text it
        // can store, so the form asks only that street, ZIP code and city are filled; the house number is optional
        [`controllingPersons.${p}.street`, Validations.Required],
        [`controllingPersons.${p}.zip`, Validations.Required],
        [`controllingPersons.${p}.city`, Validations.Required],
        [`controllingPersons.${p}.country`, Validations.Required],
        [`controllingPersons.${p}.birthday`, birthdayRule],
        [
          `controllingPersons.${p}.roles`,
          Validations.Custom((roles?: ControllingPersonRole[]) => (roles?.length ? true : 'required')),
        ],
        // a controlling person is a natural person: the individuals setting applies
        ...residenceRules(`controllingPersons.${p}.taxResidences`, person.taxResidences, false),
      ]),
    ]),
  );

  const bind: Bind = (name) => {
    const { error } = getFieldState(name as 'birthday', formState);
    return {
      name,
      control,
      rules: rules[name],
      error: error && { ...error, message: formError(error.message as string) },
    };
  };

  // --- SUBMIT --- //

  const isComplete = isTaxResidenceFormComplete(form, context);
  const selectText = translate('general/actions', 'Select') + '...';

  function onSubmit(data: TaxResidenceForm) {
    // a submit with Enter while the button is disabled sends nothing
    if (!isTaxResidenceFormComplete(data, context)) return;

    setIsUpdating(true);
    setFindings([]);
    setSubmitError(undefined);
    // the SDK's request type does not declare "no tax residence" yet (TaxResidenceRequest); the SDK sends the data as is
    setTaxResidenceData(code, url, toTaxResidenceData(data, context) as KycTaxResidenceData)
      .then(onDone)
      .catch((error: ApiError) => {
        const list = getApiFindings(error);
        // findings are shown for the form as it is now: one about a part the customer has changed since the
        // submission was sent is not shown
        if (error?.statusCode === 400 && list.length)
          setFindings(currentFindings(toShownFindings(list, data), getValues()));
        else setSubmitError(list[0] ?? 'Unknown error');
      })
      .finally(() => setIsUpdating(false));
  }

  function findingText(finding: string): string {
    const { person, residence, text } = locateFinding(finding);
    const where = [
      person && translate('screens/kyc', 'Controlling person {{number}}', { number: person }),
      residence && translate('screens/kyc', 'Tax residence {{number}}', { number: residence }),
    ].filter(Boolean);

    return where.length ? `${where.join(', ')}: ${text}` : text;
  }

  // --- RENDERING --- //

  return (
    <Form
      control={control}
      rules={rules}
      errors={formState.errors}
      onSubmit={handleSubmit(onSubmit)}
      translate={formError}
    >
      <StyledVerticalStack gap={6} full center>
        {isOrganization && (
          <p className="text-dfxGray-700 text-start w-full">
            {translate(
              'screens/kyc',
              'Under the automatic exchange of information on crypto-assets, DFX must know every country in which the organisation is resident for tax purposes, its tax identification number (TIN) where this form asks for it, and its classification.',
            )}
          </p>
        )}

        <ResidenceList
          path="taxResidences"
          isEntity={isOrganization}
          offersNoTaxResidence={offersNoTaxResidence}
          control={control}
          bind={bind}
          rootRef={rootRef}
          setValue={setValue}
          trigger={trigger}
          getFieldState={getFieldState}
        />

        {context.birthdayRequired && (
          <StyledInput
            {...bind('birthday')}
            autocomplete="bday"
            label={translate('screens/kyc', 'Birthday')}
            aria-label={translate('screens/kyc', 'Birthday')}
            placeholder={translate('screens/kyc', 'YYYY-MM-DD')}
            full
            smallLabel
          />
        )}

        {isOrganization && (
          <StyledVerticalStack gap={2} full>
            <StyledDropdown<TaxEntityType>
              {...bind('entityType')}
              rootRef={rootRef}
              label={translate('screens/kyc', 'Classification of the organisation')}
              aria-label={nameWithValue(
                translate('screens/kyc', 'Classification of the organisation'),
                entityType ? translate('screens/kyc', entityTypeTexts()[entityType].label) : selectText,
              )}
              placeholder={selectText}
              items={Object.values(TaxEntityType)}
              labelFunc={(item) => translate('screens/kyc', entityTypeTexts()[item].label)}
              descriptionFunc={(item) => translate('screens/kyc', entityTypeTexts()[item].description)}
              full
              smallLabel
            />
            {entityType && (
              <p className="text-dfxGray-700 text-sm text-start ml-3">
                {translate('screens/kyc', entityTypeTexts()[entityType].description)}
              </p>
            )}
            {/* only while the classification is the one selected in advance: another one is the customer's own choice */}
            {prefill?.entityType && entityType === prefill.entityType && (
              <p className="text-dfxGray-700 text-xs text-start ml-3">
                {translate('screens/kyc', prefillTexts[prefill.source])}
              </p>
            )}
          </StyledVerticalStack>
        )}

        {isOrganization && needsCriterion(entityType) && (
          <MountedAnew on={criterionResets}>
            <StyledDropdown<TaxEntityCriterion>
              {...bind('entityCriterion')}
              rootRef={rootRef}
              label={translate('screens/kyc', 'Criterion the organisation meets')}
              aria-label={nameWithValue(
                translate('screens/kyc', 'Criterion the organisation meets'),
                form.entityCriterion ? translate('screens/kyc', criterionTexts()[form.entityCriterion]) : selectText,
              )}
              placeholder={selectText}
              items={criteriaOf(entityType)}
              labelFunc={(item) => translate('screens/kyc', criterionTexts()[item])}
              full
              smallLabel
            />
          </MountedAnew>
        )}

        {isOrganization && entityType === TaxEntityType.PASSIVE_ENTITY && (
          <StyledVerticalStack gap={6} full>
            {!!prefill?.controllingPersons.length && (
              <p className="text-dfxGray-700 text-xs text-start ml-3">
                {translate(
                  'screens/kyc',
                  'Persons known from earlier answers are already entered. Please check them, complete what is missing, and add or remove persons if needed: the onboarding only asks for owners of 25% or more, but every person who controls the organisation must be declared here.',
                )}
              </p>
            )}
            {personList.fields.map((field, p) => {
              const prefix = `controllingPersons.${p}` as const;
              const personTitle = translate('screens/kyc', 'Controlling person {{number}}', { number: p + 1 });
              const roles = form.controllingPersons[p]?.roles ?? [];
              const personField = (name: string, label: string) => ({
                ...bind(`${prefix}.${name}`),
                label,
                'aria-label': nameIn(personTitle, label),
              });

              return (
                <StyledVerticalStack key={field.id} gap={2} full>
                  <StyledHorizontalStack gap={2} spanAcross>
                    <p className="text-dfxGray-700 text-xs font-semibold uppercase text-start ml-3">{personTitle}</p>
                    {personList.fields.length > 1 && (
                      <StyledButton
                        type="button"
                        width={StyledButtonWidth.MIN}
                        color={StyledButtonColor.STURDY_WHITE}
                        label={translate('general/actions', 'Remove')}
                        onClick={() => personList.remove(p)}
                      />
                    )}
                  </StyledHorizontalStack>
                  <StyledHorizontalStack gap={2}>
                    <StyledInput
                      {...personField('firstName', translate('screens/kyc', 'First name'))}
                      placeholder={translate('screens/kyc', 'John')}
                      full
                      smallLabel
                    />
                    <StyledInput
                      {...personField('lastName', translate('screens/kyc', 'Last name'))}
                      placeholder={translate('screens/kyc', 'Doe')}
                      full
                      smallLabel
                    />
                  </StyledHorizontalStack>
                  <StyledHorizontalStack gap={2}>
                    <StyledInput
                      {...personField('street', translate('screens/kyc', 'Street'))}
                      placeholder={translate('screens/kyc', 'Street')}
                      full
                      smallLabel
                    />
                    <StyledInput
                      {...personField('houseNumber', translate('screens/kyc', 'House nr.'))}
                      placeholder="xx"
                      small
                      smallLabel
                    />
                  </StyledHorizontalStack>
                  <StyledHorizontalStack gap={2}>
                    <StyledInput
                      {...personField('zip', translate('screens/kyc', 'ZIP code'))}
                      placeholder="12345"
                      small
                      smallLabel
                    />
                    <StyledInput
                      {...personField('city', translate('screens/kyc', 'City'))}
                      placeholder="Berlin"
                      full
                      smallLabel
                    />
                  </StyledHorizontalStack>
                  <StyledSearchDropdown<Country>
                    {...personField('country', translate('screens/kyc', 'Country'))}
                    rootRef={rootRef}
                    autocomplete="off"
                    placeholder={translate('general/actions', 'Select') + '...'}
                    {...countryField}
                    full
                    smallLabel
                  />
                  <StyledInput
                    {...personField('birthday', translate('screens/kyc', 'Birthday'))}
                    placeholder={translate('screens/kyc', 'YYYY-MM-DD')}
                    full
                    smallLabel
                  />
                  <StyledDropdownMultiChoice<ControllingPersonRole>
                    {...bind(`${prefix}.roles`)}
                    rootRef={rootRef}
                    label={translate('screens/kyc', 'Role')}
                    aria-label={nameWithValue(
                      nameIn(personTitle, translate('screens/kyc', 'Role')),
                      roles.length
                        ? roles.map((role) => translate('screens/kyc', roleTexts()[role])).join(', ')
                        : selectText,
                    )}
                    placeholder={selectText}
                    items={Object.values(ControllingPersonRole)}
                    labelFunc={(item) => translate('screens/kyc', roleTexts()[item])}
                    full
                    smallLabel
                  />
                  <ResidenceList
                    path={`${prefix}.taxResidences`}
                    context={personTitle}
                    isEntity={false}
                    offersNoTaxResidence={offersNoTaxResidence}
                    control={control}
                    bind={bind}
                    rootRef={rootRef}
                    setValue={setValue}
                    trigger={trigger}
                    getFieldState={getFieldState}
                  />
                </StyledVerticalStack>
              );
            })}
            {personList.fields.length < MaxControllingPersons && (
              <StyledButton
                type="button"
                width={StyledButtonWidth.FULL}
                color={StyledButtonColor.STURDY_WHITE}
                label={translate('screens/kyc', 'Add another controlling person')}
                onClick={() => personList.append(emptyControllingPerson(), { shouldFocus: false })}
              />
            )}
          </StyledVerticalStack>
        )}

        {context.confirmationRequired && (
          <CheckboxRow checked={form.confirmed} onChange={(checked) => setValue('confirmed', checked)} centered>
            {translate(
              'screens/kyc',
              'I confirm that the information in this self-certification is correct and complete. I will inform DFX of any change of circumstances that makes it incorrect or incomplete within 30 days and provide an updated self-certification.',
            )}
          </CheckboxRow>
        )}

        {findings.length > 0 && (
          <div role="alert" className="w-full flex flex-col gap-1 text-start">
            <p className="text-dfxRed-100 text-sm font-semibold">
              {translate('screens/kyc', 'Please correct the following:')}
            </p>
            <ul className="list-disc ml-5 flex flex-col gap-1">
              {findings.map((finding, i) => (
                <li key={i} className="text-dfxRed-100 text-sm">
                  {findingText(finding.text)}
                </li>
              ))}
            </ul>
          </div>
        )}

        {submitError && (
          <div>
            <ErrorHint message={submitError} />
          </div>
        )}

        <StyledHorizontalStack gap={4} spanAcross>
          {onCancel && (
            <StyledButton
              type="button"
              color={StyledButtonColor.STURDY_WHITE}
              width={StyledButtonWidth.FULL}
              label={translate('general/actions', 'Cancel')}
              onClick={onCancel}
              isLoading={isCanceling}
            />
          )}
          <StyledButton
            type="submit"
            label={translate('general/actions', 'Next')}
            onClick={handleSubmit(onSubmit)}
            width={StyledButtonWidth.FULL}
            disabled={!isComplete}
            isLoading={isUpdating || isLoading}
          />
        </StyledHorizontalStack>

        <KycTaxResidenceFaq />
      </StyledVerticalStack>
    </Form>
  );
}
