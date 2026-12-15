import {
  AccountType,
  ApiError,
  ControllingPersonRole,
  Country,
  KycStepSession,
  KycTaxResidenceInfo,
  MaxControllingPersons,
  MaxTaxResidences,
  MaxTinLength,
  TaxEntityCriterion,
  TaxEntityType,
  useKyc,
} from '@dfx.swiss/react';
import {
  Form,
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledCheckboxRow,
  StyledDropdown,
  StyledDropdownMultiChoice,
  StyledHorizontalStack,
  StyledInput,
  StyledLoadingSpinner,
  StyledSearchDropdown,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { RefObject, useEffect, useState, type JSX, type ReactNode } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useSettingsContext } from '../contexts/settings.context';
import {
  TaxResidenceForm,
  TaxResidenceFormContext,
  TaxResidenceRow,
  TinError,
  checkTin,
  chosenCountryIds,
  criteriaOf,
  emptyControllingPerson,
  emptyResidence,
  emptyTaxResidenceForm,
  getApiFindings,
  isTaxResidenceFormComplete,
  isTinRequired,
  isValidBirthday,
  locateFinding,
  needsCriterion,
  toTaxResidenceData,
} from '../util/tax-residence';
import { RequiredSwissPaymentTextValidation, SwissPaymentTextValidation } from '../util/validation-rules';
import { ErrorHint } from './error-hint';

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
// hands out for the step (GET data/tax/:id: the account type and whether the date of birth is asked); a 404 means
// the step is switched off or no longer open.
export function KycTaxResidence(props: KycTaxResidenceProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { getTaxResidenceData } = useKyc();
  const { code, step, onBack } = props;

  const [info, setInfo] = useState<KycTaxResidenceInfo>();
  const [loadError, setLoadError] = useState<{ unavailable: boolean; message?: string }>();

  useEffect(() => {
    const url = step.session?.url;
    if (!url) {
      setLoadError({ unavailable: true });
      return;
    }

    // an answer for a step that is no longer shown is dropped
    let isCurrent = true;
    getTaxResidenceData(code, url)
      .then((data) => isCurrent && setInfo(data))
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

  if (!info) return <StyledLoadingSpinner size={SpinnerSize.LG} />;

  return <TaxResidenceFormView {...props} info={info} />;
}

// texts of the classification, the criteria and the roles; the keys are the English texts of the catalogs
const EntityTypeTexts: Record<TaxEntityType, { label: string; description: string }> = {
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
};

const CriterionTexts: Record<TaxEntityCriterion, string> = {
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
};

const RoleTexts: Record<ControllingPersonRole, string> = {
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
};

// error keys the shared validation texts know; every other message of a rule below is already translated
const SharedErrorKeys = ['required', 'date_format', 'unsupported_characters'];

function TaxResidenceFormView({
  rootRef,
  code,
  isLoading,
  step,
  onDone,
  onCancel,
  isCanceling,
  info,
}: KycTaxResidenceProps & { info: KycTaxResidenceInfo }): JSX.Element {
  const { translate, translateError, countries } = useSettingsContext();
  const { setTaxResidenceData } = useKyc();

  const isOrganization = info.accountType === AccountType.ORGANIZATION;
  const context: TaxResidenceFormContext = {
    isOrganization,
    birthdayRequired: !isOrganization && info.birthdayRequired,
  };

  const [isUpdating, setIsUpdating] = useState(false);
  const [findings, setFindings] = useState<string[]>([]);

  const {
    control,
    handleSubmit,
    setValue,
    getValues,
    trigger,
    formState: { errors },
  } = useForm<TaxResidenceForm>({ mode: 'onTouched', defaultValues: emptyTaxResidenceForm() });

  const form = useWatch({ control }) as TaxResidenceForm;
  const residences = form.taxResidences ?? [];
  const persons = form.controllingPersons ?? [];
  const entityType = form.entityType;

  // a criterion of another classification is no longer offered; a passive entity starts with one controlling person
  useEffect(() => {
    if (form.entityCriterion && !criteriaOf(entityType).includes(form.entityCriterion)) {
      setValue('entityCriterion', undefined);
    }
    if (entityType === TaxEntityType.PASSIVE_ENTITY && !persons.length) {
      setValue('controllingPersons', [emptyControllingPerson()]);
    }
  }, [entityType]);

  function formError(message: string): string {
    return SharedErrorKeys.includes(message) ? translateError(message) : message;
  }

  function tinMessage(error: TinError, country: Country | undefined): string {
    switch (error) {
      case TinError.REQUIRED:
        return 'required';

      case TinError.TOO_LONG:
        return translate('screens/kyc', 'The TIN can have at most {{max}} characters.', { max: MaxTinLength });

      case TinError.FORMAT:
        return translate('screens/kyc', 'The TIN does not match the format of {{country}}: {{format}}', {
          country: country?.name ?? '',
          format: country?.tinFormatDescription || country?.tinFormat || '',
        });
    }
  }

  // rules of every field the form shows now; the country of a row decides about its TIN
  function residenceRules(prefix: string, rows: TaxResidenceRow[]): Record<string, unknown> {
    return Object.fromEntries(
      rows.flatMap((_, i) => [
        [`${prefix}.${i}.country`, { required: { value: true, message: 'required' } }],
        [
          `${prefix}.${i}.tin`,
          {
            validate: (tin: string) => {
              const country = getValues(`${prefix}.${i}.country` as `taxResidences.${number}.country`);
              const error = checkTin(country, tin);
              return error ? tinMessage(error, country) : true;
            },
          },
        ],
      ]),
    );
  }

  const birthdayRule = {
    required: { value: true, message: 'required' },
    validate: (value: string) => (isValidBirthday(value) ? true : 'date_format'),
  };

  const rules = {
    ...residenceRules('taxResidences', residences),
    birthday: birthdayRule,
    entityType: { required: { value: true, message: 'required' } },
    entityCriterion: { required: { value: true, message: 'required' } },
    ...Object.fromEntries(
      persons.flatMap((person, p) => [
        [`controllingPersons.${p}.firstName`, { required: { value: true, message: 'required' } }],
        [`controllingPersons.${p}.lastName`, { required: { value: true, message: 'required' } }],
        [`controllingPersons.${p}.street`, RequiredSwissPaymentTextValidation],
        [`controllingPersons.${p}.houseNumber`, SwissPaymentTextValidation],
        [`controllingPersons.${p}.zip`, RequiredSwissPaymentTextValidation],
        [`controllingPersons.${p}.city`, RequiredSwissPaymentTextValidation],
        [`controllingPersons.${p}.country`, { required: { value: true, message: 'required' } }],
        [`controllingPersons.${p}.birthday`, birthdayRule],
        [
          `controllingPersons.${p}.roles`,
          { validate: (roles?: ControllingPersonRole[]) => (roles?.length ? true : 'required') },
        ],
        ...Object.entries(residenceRules(`controllingPersons.${p}.taxResidences`, person.taxResidences ?? [])),
      ]),
    ),
  };

  // --- LISTS --- //

  function setResidences(
    path: 'taxResidences' | `controllingPersons.${number}.taxResidences`,
    rows: TaxResidenceRow[],
  ) {
    setValue(path, rows);
    // the rows behind a removed one move up: check them again where they were checked before
    if (Object.keys(errors).length) trigger();
  }

  function setPersons(rows: TaxResidenceForm['controllingPersons']) {
    setValue('controllingPersons', rows);
    if (Object.keys(errors).length) trigger();
  }

  // --- SUBMIT --- //

  const isComplete = isTaxResidenceFormComplete(form, context);

  function onSubmit(data: TaxResidenceForm) {
    if (!step.session || !isTaxResidenceFormComplete(data, context)) return;

    setIsUpdating(true);
    setFindings([]);
    setTaxResidenceData(code, step.session.url, toTaxResidenceData(data, context))
      .then(onDone)
      .catch((error: ApiError) => {
        const list = getApiFindings(error);
        setFindings(list.length ? list : ['Unknown error']);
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

  // the rows of a list of tax residences; a function, not a component, so the form reaches its fields
  function residenceRows(
    path: 'taxResidences' | `controllingPersons.${number}.taxResidences`,
    rows: TaxResidenceRow[],
  ): ReactNode {
    return (
      <StyledVerticalStack gap={4} full>
        {rows.map((row, i) => {
          const taken = chosenCountryIds(rows, i);
          const country = row.country;

          return (
            <StyledVerticalStack key={i} gap={2} full>
              <StyledHorizontalStack gap={2} spanAcross>
                <p className="text-dfxGray-700 text-sm font-semibold text-start ml-3">
                  {translate('screens/kyc', 'Tax residence {{number}}', { number: i + 1 })}
                </p>
                {rows.length > 1 && (
                  <StyledButton
                    type="button"
                    width={StyledButtonWidth.MIN}
                    color={StyledButtonColor.STURDY_WHITE}
                    label={translate('general/actions', 'Remove')}
                    onClick={() =>
                      setResidences(
                        path,
                        rows.filter((_, j) => j !== i),
                      )
                    }
                  />
                )}
              </StyledHorizontalStack>
              <StyledSearchDropdown<Country>
                rootRef={rootRef}
                name={`${path}.${i}.country`}
                autocomplete="off"
                label={translate('screens/kyc', 'Country of tax residence')}
                placeholder={translate('general/actions', 'Select') + '...'}
                items={countries.filter((c) => !taken.includes(c.id))}
                labelFunc={(item) => item.name}
                filterFunc={(item, search) =>
                  !search || [item.name, item.symbol].some((w) => w.toLowerCase().includes(search.toLowerCase()))
                }
                matchFunc={(item, search) => item.name.toLowerCase() === search?.toLowerCase()}
                full
                smallLabel
              />
              {isTinRequired(country) && (
                <StyledVerticalStack gap={1} full>
                  <StyledInput
                    name={`${path}.${i}.tin`}
                    autocomplete="off"
                    label={translate('screens/kyc', 'Tax identification number (TIN)')}
                    placeholder={country?.tinFormatDescription ?? ''}
                    full
                    smallLabel
                  />
                  {country?.tinFormatDescription && (
                    <p className="text-dfxGray-700 text-xs text-start ml-3">
                      {translate('screens/kyc', 'Format: {{format}}', { format: country.tinFormatDescription })}
                    </p>
                  )}
                </StyledVerticalStack>
              )}
            </StyledVerticalStack>
          );
        })}
        {rows.length < MaxTaxResidences && (
          <StyledButton
            type="button"
            width={StyledButtonWidth.FULL}
            color={StyledButtonColor.STURDY_WHITE}
            label={translate('screens/kyc', 'Add another country of tax residence')}
            onClick={() => setResidences(path, [...rows, emptyResidence()])}
          />
        )}
      </StyledVerticalStack>
    );
  }

  function personRows(): ReactNode {
    return (
      <StyledVerticalStack gap={6} full>
        {persons.map((person, p) => {
          const prefix = `controllingPersons.${p}` as const;

          return (
            <StyledVerticalStack key={p} gap={2} full>
              <StyledHorizontalStack gap={2} spanAcross>
                <p className="text-dfxGray-700 text-xs font-semibold uppercase text-start ml-3">
                  {translate('screens/kyc', 'Controlling person {{number}}', { number: p + 1 })}
                </p>
                {persons.length > 1 && (
                  <StyledButton
                    type="button"
                    width={StyledButtonWidth.MIN}
                    color={StyledButtonColor.STURDY_WHITE}
                    label={translate('general/actions', 'Remove')}
                    onClick={() => setPersons(persons.filter((_, j) => j !== p))}
                  />
                )}
              </StyledHorizontalStack>
              <StyledHorizontalStack gap={2}>
                <StyledInput
                  name={`${prefix}.firstName`}
                  label={translate('screens/kyc', 'First name')}
                  placeholder={translate('screens/kyc', 'John')}
                  full
                  smallLabel
                />
                <StyledInput
                  name={`${prefix}.lastName`}
                  label={translate('screens/kyc', 'Last name')}
                  placeholder={translate('screens/kyc', 'Doe')}
                  full
                  smallLabel
                />
              </StyledHorizontalStack>
              <StyledHorizontalStack gap={2}>
                <StyledInput
                  name={`${prefix}.street`}
                  label={translate('screens/kyc', 'Street')}
                  placeholder={translate('screens/kyc', 'Street')}
                  full
                  smallLabel
                />
                <StyledInput
                  name={`${prefix}.houseNumber`}
                  label={translate('screens/kyc', 'House nr.')}
                  placeholder="xx"
                  small
                  smallLabel
                />
              </StyledHorizontalStack>
              <StyledHorizontalStack gap={2}>
                <StyledInput
                  name={`${prefix}.zip`}
                  label={translate('screens/kyc', 'ZIP code')}
                  placeholder="12345"
                  small
                  smallLabel
                />
                <StyledInput
                  name={`${prefix}.city`}
                  label={translate('screens/kyc', 'City')}
                  placeholder="Berlin"
                  full
                  smallLabel
                />
              </StyledHorizontalStack>
              <StyledSearchDropdown<Country>
                rootRef={rootRef}
                name={`${prefix}.country`}
                autocomplete="off"
                label={translate('screens/kyc', 'Country')}
                placeholder={translate('general/actions', 'Select') + '...'}
                items={countries}
                labelFunc={(item) => item.name}
                filterFunc={(item, search) =>
                  !search || [item.name, item.symbol].some((w) => w.toLowerCase().includes(search.toLowerCase()))
                }
                matchFunc={(item, search) => item.name.toLowerCase() === search?.toLowerCase()}
                full
                smallLabel
              />
              <StyledInput
                name={`${prefix}.birthday`}
                label={translate('screens/kyc', 'Birthday')}
                placeholder={translate('screens/kyc', 'YYYY-MM-DD')}
                full
                smallLabel
              />
              <StyledDropdownMultiChoice<ControllingPersonRole>
                rootRef={rootRef}
                name={`${prefix}.roles`}
                label={translate('screens/kyc', 'Role')}
                placeholder={translate('general/actions', 'Select') + '...'}
                items={Object.values(ControllingPersonRole)}
                labelFunc={(item) => translate('screens/kyc', RoleTexts[item])}
                full
                smallLabel
              />
              {residenceRows(`${prefix}.taxResidences`, person.taxResidences ?? [])}
            </StyledVerticalStack>
          );
        })}
        {persons.length < MaxControllingPersons && (
          <StyledButton
            type="button"
            width={StyledButtonWidth.FULL}
            color={StyledButtonColor.STURDY_WHITE}
            label={translate('screens/kyc', 'Add another controlling person')}
            onClick={() => setPersons([...persons, emptyControllingPerson()])}
          />
        )}
      </StyledVerticalStack>
    );
  }

  return (
    <Form control={control} rules={rules} errors={errors} onSubmit={handleSubmit(onSubmit)} translate={formError}>
      <StyledVerticalStack gap={6} full center>
        <p className="text-dfxGray-700 text-start w-full">
          {translate(
            'screens/kyc',
            isOrganization
              ? 'Under the automatic exchange of information on crypto-assets, DFX must know every country in which the organisation is resident for tax purposes, its tax identification number (TIN) where the country issues one, and its classification.'
              : 'Under the automatic exchange of information on crypto-assets, DFX must know every country in which you are resident for tax purposes and your tax identification number (TIN) where the country issues one.',
          )}
        </p>

        <StyledVerticalStack gap={2} full>
          <p className="text-dfxGray-700 text-xs font-semibold uppercase text-start ml-3">
            {translate('screens/kyc', 'Tax residences')}
          </p>
          {residenceRows('taxResidences', residences)}
        </StyledVerticalStack>

        {context.birthdayRequired && (
          <StyledInput
            name="birthday"
            autocomplete="bday"
            label={translate('screens/kyc', 'Birthday')}
            placeholder={translate('screens/kyc', 'YYYY-MM-DD')}
            full
            smallLabel
          />
        )}

        {isOrganization && (
          <StyledVerticalStack gap={2} full>
            <StyledDropdown<TaxEntityType>
              rootRef={rootRef}
              name="entityType"
              label={translate('screens/kyc', 'Classification of the organisation')}
              placeholder={translate('general/actions', 'Select') + '...'}
              items={Object.values(TaxEntityType)}
              labelFunc={(item) => translate('screens/kyc', EntityTypeTexts[item].label)}
              descriptionFunc={(item) => translate('screens/kyc', EntityTypeTexts[item].description)}
              full
              smallLabel
            />
            {entityType && (
              <p className="text-dfxGray-700 text-sm text-start ml-3">
                {translate('screens/kyc', EntityTypeTexts[entityType].description)}
              </p>
            )}
          </StyledVerticalStack>
        )}

        {isOrganization && needsCriterion(entityType) && (
          <StyledDropdown<TaxEntityCriterion>
            rootRef={rootRef}
            name="entityCriterion"
            label={translate('screens/kyc', 'Criterion the organisation meets')}
            placeholder={translate('general/actions', 'Select') + '...'}
            items={criteriaOf(entityType)}
            labelFunc={(item) => translate('screens/kyc', CriterionTexts[item])}
            full
            smallLabel
          />
        )}

        {isOrganization && entityType === TaxEntityType.PASSIVE_ENTITY && personRows()}

        <StyledCheckboxRow isChecked={form.confirmed} onChange={(checked) => setValue('confirmed', checked)} centered>
          {translate(
            'screens/kyc',
            'I confirm that the information in this self-certification is correct and complete. I will inform DFX of any change of circumstances that makes it incorrect or incomplete within 30 days and provide an updated self-certification.',
          )}
        </StyledCheckboxRow>

        {findings.length > 0 && (
          <StyledVerticalStack gap={2} full>
            <p className="text-dfxRed-100 text-sm text-start">
              {translate('screens/kyc', 'Please correct the following:')}
            </p>
            {findings.map((finding, i) => (
              <div key={i}>
                <ErrorHint message={findingText(finding)} />
              </div>
            ))}
          </StyledVerticalStack>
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
      </StyledVerticalStack>
    </Form>
  );
}
