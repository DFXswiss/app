// The KYC step TaxResidence (tax self-certification, CARF): the form of an individual and of an organization, the
// TIN rule of each country, the confirmation, the findings of a refused submission and the states of its load.

const mockGetTaxResidenceData = jest.fn();
const mockSetTaxResidenceData = jest.fn();

jest.mock('@dfx.swiss/react', () => {
  const TaxEntityType = {
    ACTIVE_ENTITY: 'ActiveEntity',
    EXCLUDED_PERSON: 'ExcludedPerson',
    PASSIVE_ENTITY: 'PassiveEntity',
  };
  const TaxEntityCriterion = {
    PASSIVE_INCOME_BELOW_HALF: 'PassiveIncomeBelowHalf',
    NON_FINANCIAL_GROUP_HOLDING: 'NonFinancialGroupHolding',
    START_UP: 'StartUp',
    LIQUIDATION_OR_REORGANIZATION: 'LiquidationOrReorganization',
    GROUP_FINANCING: 'GroupFinancing',
    NON_PROFIT: 'NonProfit',
    LISTED_ENTITY: 'ListedEntity',
    LISTED_ENTITY_RELATED: 'ListedEntityRelated',
    GOVERNMENTAL_ENTITY: 'GovernmentalEntity',
    INTERNATIONAL_ORGANIZATION: 'InternationalOrganization',
    CENTRAL_BANK: 'CentralBank',
    FINANCIAL_INSTITUTION: 'FinancialInstitution',
  };
  return {
    AccountType: { PERSONAL: 'Personal', ORGANIZATION: 'Organization', SOLE_PROPRIETORSHIP: 'SoleProprietorship' },
    MaxTaxResidences: 10,
    MaxControllingPersons: 20,
    TaxEntityType,
    TaxTinRequirement: { REQUIRED: 'Required', OPTIONAL: 'Optional', NOT_ISSUED: 'NotIssued' },
    TaxEntityCriterion,
    TaxEntityCriteria: {
      ActiveEntity: Object.values(TaxEntityCriterion).slice(0, 6),
      ExcludedPerson: Object.values(TaxEntityCriterion).slice(6),
      PassiveEntity: [],
    },
    ControllingPersonRole: {
      OWNERSHIP: 'Ownership',
      OTHER_MEANS: 'OtherMeans',
      SENIOR_MANAGING_OFFICIAL: 'SeniorManagingOfficial',
      TRUST_SETTLOR: 'TrustSettlor',
      TRUST_TRUSTEE: 'TrustTrustee',
      TRUST_PROTECTOR: 'TrustProtector',
      TRUST_BENEFICIARY: 'TrustBeneficiary',
      TRUST_OTHER: 'TrustOther',
      ARRANGEMENT_SETTLOR: 'ArrangementSettlor',
      ARRANGEMENT_TRUSTEE: 'ArrangementTrustee',
      ARRANGEMENT_PROTECTOR: 'ArrangementProtector',
      ARRANGEMENT_BENEFICIARY: 'ArrangementBeneficiary',
      ARRANGEMENT_OTHER: 'ArrangementOther',
    },
    Utils: {
      createRules: (rules: Record<string, any>) =>
        Object.fromEntries(
          Object.entries(rules).map(([key, value]) => [
            key,
            Array.isArray(value) ? value.reduce((previous, current) => ({ ...previous, ...current }), {}) : value,
          ]),
        ),
    },
    Validations: {
      get Required() {
        return { required: { value: true, message: 'required' } };
      },
      Custom: (validator: (value: any) => true | string) => ({ validate: validator }),
    },
    useKyc: () => ({ getTaxResidenceData: mockGetTaxResidenceData, setTaxResidenceData: mockSetTaxResidenceData }),
  };
});

jest.mock('@dfx.swiss/react-components', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Controller } = require('react-hook-form');

  const errorAt = (errors: any, name: string) => name.split('.').reduce((error, key) => error?.[key], errors);
  const keyOf = (item: any) => (item && typeof item === 'object' ? item.symbol : String(item));

  // the algorithm of the real Form: an element with a name gets the control, its rule and its translated error, and
  // the children of an element are walked, but not the elements of a nested array (a mapped list) nor what a child
  // component renders, so a field there has to be bound by the component itself
  function enrichElements(elements: any, form: any): any {
    if (!elements) return undefined;
    return (Array.isArray(elements) ? elements : [elements]).map((element: any, index: number) => {
      if (!element?.props) return element;
      let props: any = { ...element.props, children: enrichElements(element.props.children, form), key: index };
      if (element.props.name) {
        const error = errorAt(form.errors, element.props.name);
        props = {
          ...props,
          control: form.control,
          rules: form.rules?.[element.props.name],
          error: error && { ...error, message: form.translate(error.message) },
        };
      }
      return React.createElement(element.type, props);
    });
  }

  const Form = ({ children, ...form }: any) =>
    React.createElement('form', { 'data-testid': 'tax-form', onSubmit: form.onSubmit }, enrichElements(children, form));

  const field = (renderField: (props: any) => any) =>
    function Field({ control, name, rules, error, ...props }: any) {
      return React.createElement(Controller, {
        control,
        name,
        rules,
        render: ({ field: rendered }: any) =>
          React.createElement(
            'div',
            { 'data-testid': `${name}-field` },
            props.label ? React.createElement('label', null, props.label) : null,
            renderField({ ...props, ...rendered, name }),
            error ? React.createElement('p', { 'data-testid': `${name}-error` }, error.message) : null,
          ),
      });
    };

  const StyledInput = field(({ name, value, onChange, onBlur, placeholder, disabled }) =>
    React.createElement('input', {
      'data-testid': name,
      placeholder,
      disabled,
      value: value ?? '',
      onBlur,
      onChange: (event: any) => onChange(event.target.value),
    }),
  );

  const dropdown = (multiple: boolean) =>
    field(({ name, value, onChange, onBlur, items = [], labelFunc, descriptionFunc, filterFunc, matchFunc }) => {
      const first = items[0];
      const probes = first
        ? [
            ...(filterFunc ? [undefined, first.name, first.symbol, 'zz-missing'].map((s) => filterFunc(first, s)) : []),
            ...(matchFunc ? [first.name, undefined, 'zz-missing'].map((s) => matchFunc(first, s)) : []),
          ]
        : [];
      const chosen: any[] = multiple ? (value ?? []) : [];
      return React.createElement(
        'div',
        null,
        React.createElement(
          'output',
          { 'data-testid': `${name}-value` },
          multiple ? chosen.join(',') : keyOf(value ?? ''),
        ),
        React.createElement('output', { 'data-testid': `${name}-probes` }, probes.join(',')),
        items.map((item: any) =>
          React.createElement(
            'button',
            {
              key: keyOf(item),
              type: 'button',
              'data-testid': `${name}:${keyOf(item)}`,
              title: descriptionFunc ? descriptionFunc(item) : undefined,
              onClick: () => {
                onChange(
                  multiple ? (chosen.includes(item) ? chosen.filter((c) => c !== item) : [...chosen, item]) : item,
                );
                onBlur();
              },
            },
            labelFunc(item),
          ),
        ),
      );
    });

  const StyledButton = ({ label, onClick, disabled, isLoading }: any) =>
    React.createElement(
      'button',
      { type: 'button', onClick, disabled: Boolean(disabled || isLoading), 'data-loading': String(Boolean(isLoading)) },
      label,
    );

  // the icon of the checkbox rows (src/components/checkbox-row.tsx); the checkboxes themselves are the real ones
  const DfxIcon = ({ icon }: any) => React.createElement('span', { 'data-icon': icon });

  const Stack = ({ children }: any) => React.createElement('div', null, children);

  return {
    Form,
    StyledInput,
    StyledDropdown: dropdown(false),
    StyledSearchDropdown: dropdown(false),
    StyledDropdownMultiChoice: dropdown(true),
    DfxIcon,
    IconVariant: { CHECKBOX_CHECKED: 'checked', CHECKBOX_EMPTY: 'empty' },
    IconSize: { LG: 'lg' },
    StyledButton,
    StyledVerticalStack: Stack,
    StyledHorizontalStack: Stack,
    StyledLoadingSpinner: () => React.createElement('div', { 'data-testid': 'loading-spinner' }),
    SpinnerSize: { LG: 'lg' },
    StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
    StyledButtonWidth: { FULL: 'full', MIN: 'min' },
  };
});

// ErrorHint reports every message it shows to the API's client-error log with the account; the mock records what it
// was given, so a test sees which messages would be reported
const mockReportedErrors = new Set<string>();
jest.mock('../components/error-hint', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  return {
    ErrorHint: ({ message }: { message: string }) => {
      mockReportedErrors.add(message);
      return React.createElement('div', { role: 'alert', 'data-testid': 'error-hint' }, message);
    },
  };
});

const country = (id: number, symbol: string, name: string, tin: Record<string, unknown> = {}) => ({
  id,
  symbol,
  name,
  tinIndividual: 'NotIssued',
  tinEntity: 'NotIssued',
  tinFormat: null,
  tinFormatDescription: null,
  ...tin,
});
const required = { tinIndividual: 'Required', tinEntity: 'Required' };

// the TIN level per person type and the format hint are data of each country: Switzerland issues none, Germany 11
// digits, France any, Austria 9 digits without a description; the form shows the hint and checks no format
const CH = country(1, 'CH', 'Switzerland');
const DE = country(2, 'DE', 'Germany', { ...required, tinFormat: '\\d{11}', tinFormatDescription: '11 digits' });
const FR = country(3, 'FR', 'France', required);
const AT = country(4, 'AT', 'Austria', { ...required, tinFormat: '\\d{9}' });
// a country of an API before the tax self-certification: no TIN level, tinFormat or tinFormatDescription at all
const OLD = { id: 7, symbol: 'OL', name: 'Old API' };
// a TIN optional for both person types, with a format of 9 digits; and two countries where it is optional for one
// person type only
const OP = country(8, 'OP', 'Optional', {
  tinIndividual: 'Optional',
  tinEntity: 'Optional',
  tinFormat: '\\d{9}',
  tinFormatDescription: '9 digits',
});
const EO = country(9, 'EO', 'Entity optional', { tinIndividual: 'Required', tinEntity: 'Optional' });
const IO = country(18, 'IO', 'Individual optional', { tinIndividual: 'Optional', tinEntity: 'Required' });
const EXTRA = Array.from({ length: 8 }, (_, i) => country(10 + i, `C${i}`, `Country ${i}`));

const COUNTRIES: object[] = [CH, DE, FR, AT, OLD, OP, EO, IO, ...EXTRA];

const mockSettings = {
  translate: (_namespace: string, text: string, interpolation?: Record<string, string | number>) =>
    text.replace(/{{(\w+)}}/g, (_, key) => String(interpolation?.[key])),
  translateError: (key: string) => `error:${key}`,
  countries: COUNTRIES,
};
jest.mock('../contexts/settings.context', () => ({ useSettingsContext: () => mockSettings }));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { KycStepSession } from '@dfx.swiss/react';
import { KycTaxResidence, KycTaxResidenceProps } from '../components/kyc-tax-residence';

const STEP = { name: 'TaxResidence', status: 'InProgress', session: { url: 'tax-url' } } as unknown as KycStepSession;
// the form info of an API that requires the confirmation: it does not name confirmationRequired
const PERSONAL = { accountType: 'Personal', birthdayRequired: false };
// the form info of an API that takes the self-certification without the confirmation
const UNCONFIRMED = { ...PERSONAL, confirmationRequired: false };

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const onDone = jest.fn();
const onBack = jest.fn();

function renderStep(props: Partial<KycTaxResidenceProps> = {}) {
  return render(
    <KycTaxResidence
      rootRef={{ current: null }}
      code="CODE"
      isLoading={false}
      step={STEP}
      onDone={onDone}
      onBack={onBack}
      {...props}
    />,
  );
}

async function openForm(info: Record<string, unknown> = PERSONAL, props: Partial<KycTaxResidenceProps> = {}) {
  mockGetTaxResidenceData.mockResolvedValue(info);
  renderStep(props);
  await screen.findByTestId('tax-form');
}

async function pick(testId: string) {
  await act(async () => {
    fireEvent.click(screen.getByTestId(testId));
  });
}

async function type(name: string, value: string) {
  await act(async () => {
    fireEvent.change(screen.getByTestId(name), { target: { value } });
    fireEvent.blur(screen.getByTestId(name));
  });
}

async function click(name: string, index = 0) {
  await act(async () => {
    fireEvent.click(screen.getAllByRole('button', { name })[index]);
  });
}

const next = () => screen.getByRole('button', { name: 'Next' });
// the confirmation of the declaration and the tick "no TIN received" of a row whose TIN is optional
const confirmBox = () =>
  screen.getByRole('checkbox', { name: /^I confirm that the information in this self-certification/ });
const NO_TIN_BOX = /I have not received a TIN from this country$/;

async function tickConfirmation() {
  await act(async () => {
    fireEvent.click(confirmBox());
  });
}

async function confirmAndSubmit() {
  await tickConfirmation();
  await waitFor(() => expect(next()).toBeEnabled());
  await click('Next');
}

async function fillPerson(p: number, residence = 'CH') {
  const prefix = `controllingPersons.${p}`;
  await type(`${prefix}.firstName`, 'Ada');
  await type(`${prefix}.lastName`, 'Lovelace');
  await type(`${prefix}.street`, 'Main Street');
  await type(`${prefix}.zip`, '8000');
  await type(`${prefix}.city`, 'Zurich');
  await pick(`${prefix}.country:CH`);
  await type(`${prefix}.birthday`, '1980-01-31');
  await pick(`${prefix}.roles:Ownership`);
  await pick(`${prefix}.taxResidences.0.country:${residence}`);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockReportedErrors.clear();
  mockSetTaxResidenceData.mockResolvedValue({ name: 'TaxResidence', status: 'InReview' });
});

describe('loading the step', () => {
  it('shows a spinner until the form info of the step session is there', async () => {
    const load = deferred<unknown>();
    mockGetTaxResidenceData.mockReturnValue(load.promise);
    renderStep();

    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    expect(mockGetTaxResidenceData).toHaveBeenCalledWith('CODE', 'tax-url');

    await act(async () => load.resolve(PERSONAL));
    expect(await screen.findByTestId('tax-form')).toBeInTheDocument();
  });

  it('says the step is not available on 404 (switched off or no open step) and goes back', async () => {
    mockGetTaxResidenceData.mockRejectedValue({ statusCode: 404, message: 'Not found' });
    renderStep();

    expect(
      await screen.findByText('This step is currently not available. Please try again later.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await click('Back');
    expect(onBack).toHaveBeenCalled();
  });

  it('says the step is not available without a session and asks nothing', async () => {
    renderStep({ step: { ...STEP, session: undefined } as KycStepSession });

    expect(
      await screen.findByText('This step is currently not available. Please try again later.'),
    ).toBeInTheDocument();
    expect(mockGetTaxResidenceData).not.toHaveBeenCalled();
  });

  it.each([
    [{ statusCode: 400, message: 'Server error' }, 'Server error'],
    [{ statusCode: 400 }, 'Unknown error'],
    [undefined, 'Unknown error'],
  ])('shows another load error %#', async (rejection, message) => {
    mockGetTaxResidenceData.mockRejectedValue(rejection);
    renderStep();

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
  });

  it('drops an answer that arrives after the step is no longer shown', async () => {
    const load = deferred<unknown>();
    const failing = deferred<unknown>();
    mockGetTaxResidenceData.mockReturnValueOnce(load.promise).mockReturnValueOnce(failing.promise);

    const first = renderStep();
    first.unmount();
    const second = renderStep();
    second.unmount();

    await act(async () => {
      load.resolve(PERSONAL);
      failing.reject({ statusCode: 404 });
    });
    expect(mockGetTaxResidenceData).toHaveBeenCalledTimes(2);
  });

  it('loads the form info again for a new session of the step', async () => {
    mockGetTaxResidenceData.mockResolvedValue(PERSONAL);
    const view = renderStep();
    await screen.findByTestId('tax-form');

    mockGetTaxResidenceData.mockReturnValue(new Promise(() => undefined));
    view.rerender(
      <KycTaxResidence
        rootRef={{ current: null }}
        code="CODE"
        isLoading={false}
        step={{ ...STEP, session: { url: 'tax-url-2' } } as KycStepSession}
        onDone={onDone}
        onBack={onBack}
      />,
    );

    expect(await screen.findByTestId('loading-spinner')).toBeInTheDocument();
    expect(mockGetTaxResidenceData).toHaveBeenLastCalledWith('CODE', 'tax-url-2');
  });
});

describe('an individual', () => {
  it('declares Switzerland only: no TIN, the confirmation required', async () => {
    await openForm();

    // the personal form has no introduction, no section heading and no title of its only row
    expect(screen.queryByText(/^Under the automatic exchange of information/)).not.toBeInTheDocument();
    expect(screen.queryByText('Tax residences')).not.toBeInTheDocument();
    expect(screen.queryByText('Tax residence 1')).not.toBeInTheDocument();
    expect(screen.getByTestId('taxResidences.0.country-value')).toHaveTextContent('');
    expect(screen.queryByTestId('birthday')).not.toBeInTheDocument();
    expect(screen.queryByTestId('entityType-field')).not.toBeInTheDocument();
    // the country picker searches by name and code
    expect(screen.getByTestId('taxResidences.0.country-probes')).toHaveTextContent(
      'true,true,true,false,true,false,false',
    );

    await pick('taxResidences.0.country:CH');
    expect(screen.queryByTestId('taxResidences.0.tin')).not.toBeInTheDocument();
    expect(next()).toBeDisabled();

    await confirmAndSubmit();

    expect(mockSetTaxResidenceData).toHaveBeenCalledWith('CODE', 'tax-url', {
      taxResidences: [{ country: { id: 1 } }],
      confirmed: true,
    });
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it('declares one foreign country with its TIN, the format of the country shown as a hint', async () => {
    await openForm();
    await pick('taxResidences.0.country:DE');

    expect(screen.getByTestId('taxResidences.0.tin')).toHaveAttribute('placeholder', '11 digits');
    expect(screen.getByText('Format: 11 digits')).toBeInTheDocument();
    await tickConfirmation();
    expect(next()).toBeDisabled();

    await type('taxResidences.0.tin', ' 123 456 789 01 ');
    expect(screen.queryByTestId('taxResidences.0.tin-error')).not.toBeInTheDocument();
    await waitFor(() => expect(next()).toBeEnabled());
    await click('Next');

    expect(mockSetTaxResidenceData).toHaveBeenCalledWith('CODE', 'tax-url', {
      taxResidences: [{ country: { id: 2 }, tin: '12345678901' }],
      confirmed: true,
    });
  });

  it('declares several countries including Switzerland, each country once', async () => {
    await openForm();
    await pick('taxResidences.0.country:CH');
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();

    await click('Add another country of tax residence');
    // every row can be removed now; only the rows from the second on have a title
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(2);
    expect(screen.queryByText('Tax residence 1')).not.toBeInTheDocument();
    expect(screen.getByText('Tax residence 2')).toBeInTheDocument();
    // Switzerland is chosen already and not offered again
    expect(screen.queryByTestId('taxResidences.1.country:CH')).not.toBeInTheDocument();
    await pick('taxResidences.1.country:FR');
    await type('taxResidences.1.tin', 'FR 123');

    await confirmAndSubmit();

    expect(mockSetTaxResidenceData).toHaveBeenCalledWith('CODE', 'tax-url', {
      taxResidences: [{ country: { id: 1 } }, { country: { id: 3 }, tin: 'FR123' }],
      confirmed: true,
    });
  });

  it('blocks a foreign country without its TIN', async () => {
    await openForm();
    await pick('taxResidences.0.country:DE');
    await type('taxResidences.0.tin', '');
    await tickConfirmation();

    expect(screen.getByTestId('taxResidences.0.tin-error')).toHaveTextContent('error:required');
    expect(next()).toBeDisabled();

    // a submit with Enter sends nothing either
    await act(async () => {
      fireEvent.submit(screen.getByTestId('tax-form'));
    });
    expect(mockSetTaxResidenceData).not.toHaveBeenCalled();
  });

  it('sends no TIN for a country that takes none, also when one was typed before the country changed', async () => {
    await openForm();
    await pick('taxResidences.0.country:DE');
    await type('taxResidences.0.tin', '12345678901');
    await pick('taxResidences.0.country:CH');

    expect(screen.queryByTestId('taxResidences.0.tin')).not.toBeInTheDocument();
    await confirmAndSubmit();

    expect(mockSetTaxResidenceData.mock.calls[0][2].taxResidences).toEqual([{ country: { id: 1 } }]);
  });

  it('keeps an entered TIN when the row changes to another country that takes one', async () => {
    await openForm();
    await pick('taxResidences.0.country:DE');
    await type('taxResidences.0.tin', '12345678901');
    await tickConfirmation();
    await waitFor(() => expect(next()).toBeEnabled());

    // the TIN stays filled for Austria: the form shows no format message, the API checks the format on submit
    await pick('taxResidences.0.country:AT');
    expect(screen.getByTestId('taxResidences.0.tin')).toHaveValue('12345678901');
    expect(screen.queryByTestId('taxResidences.0.tin-error')).not.toBeInTheDocument();
    await waitFor(() => expect(next()).toBeEnabled());
  });

  it('clears a TIN the new country does not take, so it neither shows nor comes back', async () => {
    await openForm();
    await pick('taxResidences.0.country:DE');
    await type('taxResidences.0.tin', '123');
    expect(screen.getByTestId('taxResidences.0.tin')).toHaveValue('123');

    await pick('taxResidences.0.country:CH');
    await pick('taxResidences.0.country:FR');

    expect(screen.getByTestId('taxResidences.0.tin')).toHaveValue('');
    expect(screen.queryByTestId('taxResidences.0.tin-error')).not.toBeInTheDocument();
  });

  it('does not show a message for an empty TIN when a country that takes one is chosen', async () => {
    await openForm();
    await pick('taxResidences.0.country:CH');
    await pick('taxResidences.0.country:DE');

    expect(screen.getByTestId('taxResidences.0.tin')).toHaveValue('');
    expect(screen.queryByTestId('taxResidences.0.tin-error')).not.toBeInTheDocument();
    expect(next()).toBeDisabled();
  });

  it('shows no format hint where the country has no description, and compiles no format of the API', async () => {
    await openForm();
    await pick('taxResidences.0.country:AT');

    expect(screen.getByTestId('taxResidences.0.tin')).toHaveAttribute('placeholder', '');
    expect(screen.queryByText(/^Format:/)).not.toBeInTheDocument();
    // neither its format nor its length is checked here: the API refuses a wrong TIN with a finding
    await type('taxResidences.0.tin', '1'.repeat(65));
    expect(screen.queryByTestId('taxResidences.0.tin-error')).not.toBeInTheDocument();

    await confirmAndSubmit();
    expect(mockSetTaxResidenceData.mock.calls[0][2].taxResidences).toEqual([
      { country: { id: 4 }, tin: '1'.repeat(65) },
    ]);
  });

  it('asks and sends no TIN for a country of an API without the tax residence fields', async () => {
    await openForm();
    await pick('taxResidences.0.country:OL');

    expect(screen.queryByTestId('taxResidences.0.tin')).not.toBeInTheDocument();
    expect(screen.queryByText(/^Format:/)).not.toBeInTheDocument();
    await confirmAndSubmit();
    expect(mockSetTaxResidenceData).toHaveBeenCalledWith('CODE', 'tax-url', {
      taxResidences: [{ country: { id: 7 } }],
      confirmed: true,
    });
  });

  it('removes a row, checks the rows again that moved up, and offers at most 10 rows', async () => {
    await openForm();
    await pick('taxResidences.0.country:CH');
    await click('Add another country of tax residence');
    await pick('taxResidences.1.country:DE');
    await type('taxResidences.1.tin', '');
    expect(screen.getByTestId('taxResidences.1.tin-error')).toBeInTheDocument();

    // removing the first row moves Germany up; its finding follows it
    await click('Remove', 0);
    expect(screen.getByTestId('taxResidences.0.country-value')).toHaveTextContent('DE');
    await waitFor(() => expect(screen.getByTestId('taxResidences.0.tin-error')).toBeInTheDocument());
    expect(screen.queryByTestId('taxResidences.1.country-field')).not.toBeInTheDocument();

    // without findings, nothing is checked again
    await type('taxResidences.0.tin', '12345678901');
    await click('Add another country of tax residence');
    await click('Remove', 1);
    expect(screen.queryByTestId('taxResidences.1.country-field')).not.toBeInTheDocument();

    for (let i = 1; i < 10; i++) await click('Add another country of tax residence');
    expect(screen.getByTestId('taxResidences.9.country-field')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add another country of tax residence' })).not.toBeInTheDocument();
  });

  it('asks the date of birth where the account has none and sends it', async () => {
    await openForm({ accountType: 'Personal', birthdayRequired: true });
    await pick('taxResidences.0.country:CH');
    await tickConfirmation();

    await type('birthday', '31.01.1980');
    expect(screen.getByTestId('birthday-error')).toHaveTextContent('error:date_format');
    expect(next()).toBeDisabled();

    await type('birthday', '');
    expect(screen.getByTestId('birthday-error')).toHaveTextContent('error:required');

    await type('birthday', '1980-01-31');
    await waitFor(() => expect(next()).toBeEnabled());
    await click('Next');

    expect(mockSetTaxResidenceData.mock.calls[0][2]).toEqual({
      taxResidences: [{ country: { id: 1 } }],
      birthday: '1980-01-31',
      confirmed: true,
    });
  });
});

describe('an API that requires no confirmation', () => {
  it('shows neither the confirmation nor the date of birth and sends neither', async () => {
    await openForm(UNCONFIRMED);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText(/^I confirm/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('birthday')).not.toBeInTheDocument();
    expect(next()).toBeDisabled();

    await pick('taxResidences.0.country:CH');
    await waitFor(() => expect(next()).toBeEnabled());
    await click('Next');

    expect(mockSetTaxResidenceData).toHaveBeenCalledWith('CODE', 'tax-url', {
      taxResidences: [{ country: { id: 1 } }],
    });
  });

  it('asks the confirmation for any other value of the signal', async () => {
    await openForm({ ...PERSONAL, confirmationRequired: true });
    expect(confirmBox()).not.toBeChecked();
  });
});

describe('the country of the residence address', () => {
  const at = (country: unknown, info: object = UNCONFIRMED) => ({ ...info, residenceCountry: country });

  it('selects a country that issues no TIN, so the form can be sent at once', async () => {
    await openForm(at({ id: 1, symbol: 'CH' }));

    expect(screen.getByTestId('taxResidences.0.country-value')).toHaveTextContent('CH');
    expect(screen.queryByTestId('taxResidences.0.tin')).not.toBeInTheDocument();
    await waitFor(() => expect(next()).toBeEnabled());
    await click('Next');
    expect(mockSetTaxResidenceData.mock.calls[0][2]).toEqual({ taxResidences: [{ country: { id: 1 } }] });
  });

  it('asks the TIN of the selected country as after a selection by hand, without a message', async () => {
    await openForm(at({ id: 2, symbol: 'DE' }));

    expect(screen.getByTestId('taxResidences.0.tin')).toHaveAttribute('placeholder', '11 digits');
    expect(screen.getByText('Format: 11 digits')).toBeInTheDocument();
    expect(screen.queryByTestId('taxResidences.0.tin-error')).not.toBeInTheDocument();
    expect(next()).toBeDisabled();

    await type('taxResidences.0.tin', '12345678901');
    await waitFor(() => expect(next()).toBeEnabled());
  });

  it('offers the tick "no TIN received", not ticked, where the TIN of the selected country is optional', async () => {
    await openForm(at({ id: 8, symbol: 'OP' }));
    expect(screen.getByRole('checkbox', { name: NO_TIN_BOX })).not.toBeChecked();
  });

  it('can be changed, and another country can be added', async () => {
    await openForm(at({ id: 2, symbol: 'DE' }));
    await pick('taxResidences.0.country:CH');
    await click('Add another country of tax residence');

    expect(screen.getByTestId('taxResidences.0.country-value')).toHaveTextContent('CH');
    expect(screen.getByTestId('taxResidences.1.country-value')).toHaveTextContent('');
    expect(screen.queryByTestId('taxResidences.0.tin')).not.toBeInTheDocument();
  });

  it.each([undefined, null, {}, { id: 999, symbol: 'ZZ' }, 'CH'])('selects nothing for %j', async (country) => {
    await openForm(at(country));
    expect(screen.getByTestId('taxResidences.0.country-value')).toHaveTextContent('');
  });

  it('is selected for an organization known from the onboarding, not for its controlling person', async () => {
    const prefill = { source: 'Onboarding', entityType: 'PassiveEntity' };
    await openForm(at({ id: 2, symbol: 'DE' }, { ...UNCONFIRMED, accountType: 'Organization', prefill }));

    expect(screen.getByTestId('taxResidences.0.country-value')).toHaveTextContent('DE');
    expect(await screen.findByTestId('controllingPersons.0.taxResidences.0.country-value')).toHaveTextContent('');
  });

  it('leaves the tax residences of an earlier self-certification as they are', async () => {
    const prefill = { source: 'SelfCertification', taxResidences: [{ country: { id: 3 }, tin: 'FR1' }] };
    await openForm(at({ id: 2, symbol: 'DE' }, { ...UNCONFIRMED, accountType: 'Organization', prefill }));

    expect(screen.getByTestId('taxResidences.0.country-value')).toHaveTextContent('FR');
    expect(screen.getByTestId('taxResidences.0.tin')).toHaveValue('FR1');
    expect(screen.queryByTestId('taxResidences.1.country-field')).not.toBeInTheDocument();
  });

  it('waits for the country list', async () => {
    mockSettings.countries = [];
    try {
      mockGetTaxResidenceData.mockResolvedValue(at({ id: 1, symbol: 'CH' }));
      const view = renderStep();
      await waitFor(() => expect(mockGetTaxResidenceData).toHaveBeenCalled());
      await act(async () => undefined);
      expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();

      mockSettings.countries = COUNTRIES;
      view.rerender(
        <KycTaxResidence
          rootRef={{ current: null }}
          code="CODE"
          isLoading={false}
          step={STEP}
          onDone={onDone}
          onBack={onBack}
        />,
      );
      expect(await screen.findByTestId('taxResidences.0.country-value')).toHaveTextContent('CH');
    } finally {
      mockSettings.countries = COUNTRIES;
    }
  });

  describe('when the country list does not load', () => {
    const failing = mockSettings as typeof mockSettings & { countriesFailed?: boolean; reloadCountries?: () => void };
    const reloadCountries = jest.fn();
    const MESSAGE = 'The countries could not be loaded.';

    beforeEach(() => {
      Object.assign(failing, { countries: [], countriesFailed: true, reloadCountries });
    });
    afterEach(() => {
      failing.countries = COUNTRIES;
      delete failing.countriesFailed;
      delete failing.reloadCountries;
    });

    const RENEWAL = { source: 'SelfCertification', taxResidences: [{ country: { id: 3 }, tin: 'FR1' }] };
    it.each([
      ['a known residence country', at({ id: 1, symbol: 'CH' })],
      ['earlier answers', { ...UNCONFIRMED, accountType: 'Organization', prefill: RENEWAL }],
    ])('shows an error with a way to try again for %s', async (_case, info) => {
      mockGetTaxResidenceData.mockResolvedValue(info);
      renderStep();

      expect(await screen.findByRole('alert')).toHaveTextContent(MESSAGE);
      expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
      await click('Try again');
      expect(reloadCountries).toHaveBeenCalledTimes(1);
      await click('Back');
      expect(onBack).toHaveBeenCalledTimes(1);
    });

    it('opens the form with the known country once the list is there', async () => {
      mockGetTaxResidenceData.mockResolvedValue(at({ id: 1, symbol: 'CH' }));
      const view = renderStep();
      await screen.findByText(MESSAGE);

      Object.assign(failing, { countries: COUNTRIES, countriesFailed: false });
      view.rerender(
        <KycTaxResidence
          rootRef={{ current: null }}
          code="CODE"
          isLoading={false}
          step={STEP}
          onDone={onDone}
          onBack={onBack}
        />,
      );
      expect(await screen.findByTestId('taxResidences.0.country-value')).toHaveTextContent('CH');
      expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument();
    });
  });
});

describe('the country fields in the app language', () => {
  const settings = mockSettings as typeof mockSettings & { language?: { symbol: string } };
  afterEach(() => {
    delete settings.language;
  });

  it('shows the names in the app language, of a tax residence and of a controlling person', async () => {
    settings.language = { symbol: 'DE' };
    await openForm({ ...UNCONFIRMED, accountType: 'Organization' });
    await pick('entityType:PassiveEntity');

    for (const name of [
      'taxResidences.0.country',
      'controllingPersons.0.country',
      'controllingPersons.0.taxResidences.0.country',
    ]) {
      expect(screen.getByTestId(`${name}:CH`)).toHaveTextContent('Schweiz');
      expect(screen.getByTestId(`${name}:DE`)).toHaveTextContent('Deutschland');
    }
  });
});

describe('an optional TIN', () => {
  const NO_TIN = 'I have not received a TIN from this country';
  const TIN_OR_NO_TIN = 'Enter the TIN or confirm that you have not received one.';
  const ORGANIZATION_INFO = { accountType: 'Organization', birthdayRequired: false };

  const noTinBox = (index = 0) => screen.getAllByRole('checkbox', { name: NO_TIN_BOX })[index];
  async function tickNoTin(index = 0) {
    await act(async () => {
      fireEvent.click(noTinBox(index));
    });
  }

  it('offers the TIN or the tick "no TIN received" without a further hint, and sends a valid TIN', async () => {
    await openForm();
    await pick('taxResidences.0.country:OP');

    expect(screen.getByTestId('taxResidences.0.tin')).toHaveAttribute('placeholder', '9 digits');
    expect(screen.getByText('Format: 9 digits')).toBeInTheDocument();
    expect(noTinBox()).toHaveAccessibleName(`Tax residence 1: ${NO_TIN}`);
    expect(screen.getByText(NO_TIN)).toBeInTheDocument();
    expect(noTinBox()).not.toBeChecked();
    expect(screen.queryByText(/is reviewed by DFX/)).not.toBeInTheDocument();

    await type('taxResidences.0.tin', '123 456 789');
    await confirmAndSubmit();

    expect(mockSetTaxResidenceData.mock.calls[0][2].taxResidences).toEqual([{ country: { id: 8 }, tin: '123456789' }]);
  });

  it('takes an optional TIN in any format and leaves its format to the API', async () => {
    await openForm();
    await pick('taxResidences.0.country:OP');
    await type('taxResidences.0.tin', '12345');

    expect(screen.queryByTestId('taxResidences.0.tin-error')).not.toBeInTheDocument();
    await confirmAndSubmit();
    expect(mockSetTaxResidenceData.mock.calls[0][2].taxResidences).toEqual([{ country: { id: 8 }, tin: '12345' }]);
  });

  it('blocks neither a TIN nor the tick with its own message', async () => {
    await openForm();
    await pick('taxResidences.0.country:OP');
    await type('taxResidences.0.tin', '');
    await tickConfirmation();

    expect(screen.getByTestId('taxResidences.0.tin-error')).toHaveTextContent(TIN_OR_NO_TIN);
    expect(next()).toBeDisabled();
  });

  it('sends noTin without a TIN when the tick is set: it clears and disables the field', async () => {
    await openForm();
    await pick('taxResidences.0.country:OP');
    await type('taxResidences.0.tin', '12345');
    expect(screen.getByTestId('taxResidences.0.tin')).toHaveValue('12345');

    await tickNoTin();
    expect(noTinBox()).toBeChecked();
    expect(screen.getByTestId('taxResidences.0.tin')).toHaveValue('');
    expect(screen.getByTestId('taxResidences.0.tin')).toBeDisabled();
    expect(screen.getByTestId('taxResidences.0.tin')).toHaveAttribute('placeholder', '');
    expect(screen.queryByText('Format: 9 digits')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('taxResidences.0.tin-error')).not.toBeInTheDocument());

    await confirmAndSubmit();
    expect(mockSetTaxResidenceData.mock.calls[0][2].taxResidences).toEqual([{ country: { id: 8 }, noTin: true }]);
  });

  it('toggles between the tick and a TIN', async () => {
    await openForm();
    await pick('taxResidences.0.country:OP');
    await tickConfirmation();

    await tickNoTin();
    await waitFor(() => expect(next()).toBeEnabled());

    // untick: the field is open again, and the row needs a TIN or the tick
    await tickNoTin();
    expect(screen.getByTestId('taxResidences.0.tin')).toBeEnabled();
    await waitFor(() => expect(screen.getByTestId('taxResidences.0.tin-error')).toHaveTextContent(TIN_OR_NO_TIN));
    expect(next()).toBeDisabled();

    await type('taxResidences.0.tin', '987654321');
    await waitFor(() => expect(next()).toBeEnabled());
    await click('Next');
    expect(mockSetTaxResidenceData.mock.calls[0][2].taxResidences).toEqual([{ country: { id: 8 }, tin: '987654321' }]);
  });

  it('offers no tick where the TIN is required or not issued', async () => {
    await openForm();
    await pick('taxResidences.0.country:DE');
    expect(screen.getByTestId('taxResidences.0.tin')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: NO_TIN_BOX })).not.toBeInTheDocument();

    await pick('taxResidences.0.country:CH');
    expect(screen.queryByTestId('taxResidences.0.tin')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: NO_TIN_BOX })).not.toBeInTheDocument();
  });

  it('follows the country of a row between the three levels', async () => {
    await openForm();
    // required and empty: its message goes for an optional country, whose own message comes with the check
    await pick('taxResidences.0.country:DE');
    await type('taxResidences.0.tin', '');
    expect(screen.getByTestId('taxResidences.0.tin-error')).toHaveTextContent('error:required');
    await pick('taxResidences.0.country:OP');
    await waitFor(() => expect(screen.getByTestId('taxResidences.0.tin-error')).toHaveTextContent(TIN_OR_NO_TIN));

    // the tick is kept by another optional country and cleared by a required one
    await tickNoTin();
    await pick('taxResidences.0.country:IO');
    expect(noTinBox()).toBeChecked();
    await pick('taxResidences.0.country:DE');
    expect(screen.queryByRole('checkbox', { name: NO_TIN_BOX })).not.toBeInTheDocument();
    await pick('taxResidences.0.country:OP');
    expect(noTinBox()).not.toBeChecked();

    // an optional TIN is kept by a required country, which takes it as filled, and back
    await type('taxResidences.0.tin', '123456789');
    await pick('taxResidences.0.country:DE');
    expect(screen.getByTestId('taxResidences.0.tin')).toHaveValue('123456789');
    expect(screen.queryByTestId('taxResidences.0.tin-error')).not.toBeInTheDocument();
    await pick('taxResidences.0.country:OP');
    expect(screen.queryByTestId('taxResidences.0.tin-error')).not.toBeInTheDocument();

    // a country that issues no TIN clears the TIN and the tick
    await tickNoTin();
    await pick('taxResidences.0.country:CH');
    expect(screen.queryByTestId('taxResidences.0.tin')).not.toBeInTheDocument();
    await pick('taxResidences.0.country:OP');
    expect(screen.getByTestId('taxResidences.0.tin')).toHaveValue('');
    expect(noTinBox()).not.toBeChecked();

    await pick('taxResidences.0.country:CH');
    await confirmAndSubmit();
    expect(mockSetTaxResidenceData.mock.calls[0][2].taxResidences).toEqual([{ country: { id: 1 } }]);
  });

  it('asks the organization by the entity setting and its controlling person by the individual setting', async () => {
    await openForm(ORGANIZATION_INFO);
    // optional for entities: the organization may declare "no TIN received"
    await pick('taxResidences.0.country:EO');
    await tickNoTin();
    await pick('entityType:PassiveEntity');

    // required for individuals: its controlling person in the same country must give the TIN, no tick is offered
    await fillPerson(0, 'EO');
    expect(screen.getAllByRole('checkbox', { name: NO_TIN_BOX })).toHaveLength(1);
    await type('controllingPersons.0.taxResidences.0.tin', '');
    expect(screen.getByTestId('controllingPersons.0.taxResidences.0.tin-error')).toHaveTextContent('error:required');
    await tickConfirmation();
    expect(next()).toBeDisabled();

    await type('controllingPersons.0.taxResidences.0.tin', 'P-1');
    await waitFor(() => expect(next()).toBeEnabled());
    await click('Next');

    const data = mockSetTaxResidenceData.mock.calls[0][2];
    expect(data.taxResidences).toEqual([{ country: { id: 9 }, noTin: true }]);
    expect(data.controllingPersons[0].taxResidences).toEqual([{ country: { id: 9 }, tin: 'P-1' }]);
  });

  it('asks the reverse: the organization must give the TIN, its controlling person may declare none', async () => {
    await openForm(ORGANIZATION_INFO);
    await pick('taxResidences.0.country:IO');
    expect(screen.queryByRole('checkbox', { name: NO_TIN_BOX })).not.toBeInTheDocument();
    await type('taxResidences.0.tin', 'E-1');
    await pick('entityType:PassiveEntity');

    await fillPerson(0, 'IO');
    await tickNoTin(0);
    await confirmAndSubmit();

    const data = mockSetTaxResidenceData.mock.calls[0][2];
    expect(data.taxResidences).toEqual([{ country: { id: 18 }, tin: 'E-1' }]);
    expect(data.controllingPersons[0].taxResidences).toEqual([{ country: { id: 18 }, noTin: true }]);
  });

  it('asks an individual by the individual setting', async () => {
    await openForm();
    await pick('taxResidences.0.country:EO');
    expect(screen.queryByRole('checkbox', { name: NO_TIN_BOX })).not.toBeInTheDocument();
    await pick('taxResidences.0.country:IO');
    expect(noTinBox()).toBeInTheDocument();
  });
});

describe('the declaration "no tax residence"', () => {
  const ALLOWED = { noTaxResidenceAllowed: true };
  const tick = async (name: string) => {
    await act(async () => {
      fireEvent.click(screen.getByRole('checkbox', { name }));
    });
  };

  it.each([
    ['an API that leaves the field out', PERSONAL],
    ['an API that does not take it', { ...PERSONAL, noTaxResidenceAllowed: false }],
  ])('is not offered for %s', async (_case, info) => {
    await openForm(info);
    expect(screen.queryByText('I have no tax residence')).not.toBeInTheDocument();
  });

  it('replaces the countries and TINs of an individual, also after a message in a row', async () => {
    await openForm({ ...PERSONAL, ...ALLOWED });
    await pick('taxResidences.0.country:DE');
    await type('taxResidences.0.tin', '');
    expect(screen.getByTestId('taxResidences.0.tin-error')).toBeInTheDocument();

    await tick('I have no tax residence');
    expect(screen.queryByTestId('taxResidences.0.country-field')).not.toBeInTheDocument();
    expect(screen.queryByTestId('taxResidences.0.tin')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add another country of tax residence' })).not.toBeInTheDocument();
    expect(next()).toBeDisabled();

    await confirmAndSubmit();
    expect(mockSetTaxResidenceData).toHaveBeenCalledWith('CODE', 'tax-url', { noTaxResidence: true, confirmed: true });
    expect(onDone).toHaveBeenCalled();
  });

  it('replaces the preselected residence country and is sent alone where the API requires no confirmation', async () => {
    await openForm({ ...UNCONFIRMED, ...ALLOWED, residenceCountry: { id: 1, symbol: 'CH' } });
    expect(screen.getByTestId('taxResidences.0.country-value')).toHaveTextContent('CH');

    await tick('I have no tax residence');
    expect(screen.queryByTestId('taxResidences.0.country-field')).not.toBeInTheDocument();
    await waitFor(() => expect(next()).toBeEnabled());
    await click('Next');
    expect(mockSetTaxResidenceData.mock.calls[0][2]).toEqual({ noTaxResidence: true });
  });

  it('brings the rows back as they were when it is taken back, and asks them again', async () => {
    await openForm({ ...PERSONAL, ...ALLOWED });
    await pick('taxResidences.0.country:DE');
    await type('taxResidences.0.tin', '12345678901');
    await tick('I have no tax residence');
    await tick('I have no tax residence');

    expect(screen.getByTestId('taxResidences.0.country-value')).toHaveTextContent('DE');
    expect(screen.getByTestId('taxResidences.0.tin')).toHaveValue('12345678901');
    await confirmAndSubmit();
    expect(mockSetTaxResidenceData).toHaveBeenCalledWith('CODE', 'tax-url', {
      taxResidences: [{ country: { id: 2 }, tin: '12345678901' }],
      confirmed: true,
    });
  });

  it('is declared by an organization and by each controlling person on its own', async () => {
    await openForm({ accountType: 'Organization', birthdayRequired: false, ...ALLOWED });
    await tick('The organisation has no tax residence');
    await pick('entityType:PassiveEntity');
    await click('Add another controlling person');
    await fillPerson(0);
    await fillPerson(1);
    await tick('Controlling person 2: This person has no tax residence');

    expect(screen.getByTestId('controllingPersons.0.taxResidences.0.country-field')).toBeInTheDocument();
    expect(screen.queryByTestId('controllingPersons.1.taxResidences.0.country-field')).not.toBeInTheDocument();

    await confirmAndSubmit();
    const [, , data] = mockSetTaxResidenceData.mock.calls[0];
    expect(data).toMatchObject({
      noTaxResidence: true,
      controllingPersons: [{ taxResidences: [{ country: { id: 1 } }] }, { noTaxResidence: true }],
    });
    expect(data).not.toHaveProperty('taxResidences');
    expect(data.controllingPersons[0]).not.toHaveProperty('noTaxResidence');
    expect(data.controllingPersons[1]).not.toHaveProperty('taxResidences');
  });

  it('opens a renewal as last declared, and asks the country again when it is taken back', async () => {
    await openForm({
      accountType: 'Organization',
      birthdayRequired: false,
      ...ALLOWED,
      prefill: {
        source: 'SelfCertification',
        entityType: 'ExcludedPerson',
        entityCriterion: 'CentralBank',
        noTaxResidence: true,
      },
    });
    expect(screen.getByRole('checkbox', { name: 'The organisation has no tax residence' })).toBeChecked();
    expect(screen.queryByTestId('taxResidences.0.country-field')).not.toBeInTheDocument();

    await tick('The organisation has no tax residence');
    expect(screen.getByTestId('taxResidences.0.country-field')).toBeInTheDocument();
    await tickConfirmation();
    expect(next()).toBeDisabled();
    await pick('taxResidences.0.country:CH');
    await waitFor(() => expect(next()).toBeEnabled());
  });
});

describe('an organization', () => {
  const ORGANIZATION = { accountType: 'Organization', birthdayRequired: true };

  it('explains each classification and asks the criterion of an active entity', async () => {
    await openForm(ORGANIZATION);

    expect(screen.getByText(/DFX must know every country in which the organisation is resident/)).toBeInTheDocument();
    // an organization is never asked for a date of birth
    expect(screen.queryByTestId('birthday')).not.toBeInTheDocument();
    expect(screen.getByTestId('entityType:ActiveEntity')).toHaveAttribute(
      'title',
      expect.stringContaining('mainly carries on a business'),
    );
    expect(screen.getByTestId('entityType:ExcludedPerson')).toHaveAttribute(
      'title',
      expect.stringContaining('central bank'),
    );
    expect(screen.getByTestId('entityType:PassiveEntity')).toHaveAttribute(
      'title',
      expect.stringContaining('controlling persons'),
    );
    expect(screen.queryByTestId('entityCriterion-field')).not.toBeInTheDocument();

    await pick('taxResidences.0.country:CH');
    await pick('entityType:ActiveEntity');
    expect(screen.getByText(/^An entity that mainly carries on a business/)).toBeInTheDocument();
    // only the criteria of an active entity
    expect(screen.getByTestId('entityCriterion:StartUp')).toHaveTextContent('Start-up in its first 24 months');
    expect(screen.queryByTestId('entityCriterion:CentralBank')).not.toBeInTheDocument();
    for (const criterion of [
      'PassiveIncomeBelowHalf',
      'NonFinancialGroupHolding',
      'LiquidationOrReorganization',
      'GroupFinancing',
      'NonProfit',
    ]) {
      expect(screen.getByTestId(`entityCriterion:${criterion}`)).not.toHaveTextContent('undefined');
    }

    await tickConfirmation();
    expect(next()).toBeDisabled();
    await pick('entityCriterion:StartUp');
    await waitFor(() => expect(next()).toBeEnabled());
    await click('Next');

    expect(mockSetTaxResidenceData.mock.calls[0][2]).toEqual({
      taxResidences: [{ country: { id: 1 } }],
      entityType: 'ActiveEntity',
      entityCriterion: 'StartUp',
      confirmed: true,
    });
  });

  it('asks the criterion of an excluded person and drops one of another classification', async () => {
    await openForm(ORGANIZATION);
    await pick('taxResidences.0.country:CH');
    await pick('entityType:ActiveEntity');
    await pick('entityCriterion:StartUp');

    await pick('entityType:ExcludedPerson');
    expect(screen.getByTestId('entityCriterion-value')).toHaveTextContent('');
    for (const criterion of [
      'ListedEntity',
      'ListedEntityRelated',
      'GovernmentalEntity',
      'InternationalOrganization',
      'FinancialInstitution',
    ]) {
      expect(screen.getByTestId(`entityCriterion:${criterion}`)).not.toHaveTextContent('undefined');
    }
    await pick('entityCriterion:CentralBank');
    await confirmAndSubmit();

    expect(mockSetTaxResidenceData.mock.calls[0][2]).toMatchObject({
      entityType: 'ExcludedPerson',
      entityCriterion: 'CentralBank',
    });
  });

  it('declares the controlling persons of a passive entity with their roles and own tax residences', async () => {
    await openForm(ORGANIZATION);
    await pick('taxResidences.0.country:CH');
    await pick('entityType:PassiveEntity');

    expect(screen.queryByTestId('entityCriterion-field')).not.toBeInTheDocument();
    expect(screen.getByText('Controlling person 1')).toBeInTheDocument();
    expect(screen.getByTestId('controllingPersons.0.country-probes')).not.toBeEmptyDOMElement();
    for (const role of [
      'OtherMeans',
      'SeniorManagingOfficial',
      'TrustSettlor',
      'TrustTrustee',
      'TrustProtector',
      'TrustBeneficiary',
      'TrustOther',
      'ArrangementSettlor',
      'ArrangementTrustee',
      'ArrangementProtector',
      'ArrangementBeneficiary',
      'ArrangementOther',
    ]) {
      expect(screen.getByTestId(`controllingPersons.0.roles:${role}`)).not.toHaveTextContent('undefined');
    }

    await fillPerson(0, 'DE');
    // the person's own residence follows the same TIN rule
    await type('controllingPersons.0.taxResidences.0.tin', '12345678901');
    await type('controllingPersons.0.houseNumber', '3ą');
    await pick('controllingPersons.0.roles:SeniorManagingOfficial');
    expect(screen.getByTestId('controllingPersons.0.roles-value')).toHaveTextContent(
      'Ownership,SeniorManagingOfficial',
    );

    await click('Add another controlling person');
    expect(screen.getByText('Controlling person 2')).toBeInTheDocument();
    await fillPerson(1);
    // the API takes any text it can store for the address of a controlling person: letters outside the set of the bank
    // payments are sent as they are typed
    await type('controllingPersons.1.street', 'Křižíkova');
    await type('controllingPersons.1.zip', '90-001 Ł');
    await type('controllingPersons.1.city', 'Łódź');

    await confirmAndSubmit();

    const data = mockSetTaxResidenceData.mock.calls[0][2];
    expect(data.entityType).toBe('PassiveEntity');
    expect(data.entityCriterion).toBeUndefined();
    expect(data.controllingPersons).toEqual([
      {
        firstName: 'Ada',
        lastName: 'Lovelace',
        address: { street: 'Main Street', houseNumber: '3ą', zip: '8000', city: 'Zurich', country: { id: 1 } },
        birthday: '1980-01-31',
        roles: ['Ownership', 'SeniorManagingOfficial'],
        taxResidences: [{ country: { id: 2 }, tin: '12345678901' }],
      },
      {
        firstName: 'Ada',
        lastName: 'Lovelace',
        address: { street: 'Křižíkova', zip: '90-001 Ł', city: 'Łódź', country: { id: 1 } },
        birthday: '1980-01-31',
        roles: ['Ownership'],
        taxResidences: [{ country: { id: 1 } }],
      },
    ]);
  });

  it('checks the fields of a controlling person and keeps the persons when the classification changes back', async () => {
    await openForm(ORGANIZATION);
    await pick('taxResidences.0.country:CH');
    await pick('entityType:PassiveEntity');

    await type('controllingPersons.0.firstName', '');
    expect(screen.getByTestId('controllingPersons.0.firstName-error')).toHaveTextContent('error:required');
    // an address takes every letter (it is used in no bank payment); only an empty mandatory field has a message
    await type('controllingPersons.0.street', 'Křižíkova');
    await type('controllingPersons.0.houseNumber', '12ł');
    await type('controllingPersons.0.zip', '90-001 Ł');
    await type('controllingPersons.0.city', 'Łódź');
    for (const name of ['street', 'houseNumber', 'zip', 'city']) {
      expect(screen.queryByTestId(`controllingPersons.0.${name}-error`)).not.toBeInTheDocument();
    }
    for (const name of ['street', 'zip', 'city']) {
      await type(`controllingPersons.0.${name}`, '');
      expect(screen.getByTestId(`controllingPersons.0.${name}-error`)).toHaveTextContent('error:required');
    }
    await type('controllingPersons.0.houseNumber', '');
    expect(screen.queryByTestId('controllingPersons.0.houseNumber-error')).not.toBeInTheDocument();
    await type('controllingPersons.0.birthday', '1980-02-30');
    expect(screen.getByTestId('controllingPersons.0.birthday-error')).toHaveTextContent('error:date_format');
    await pick('controllingPersons.0.roles:Ownership');
    await pick('controllingPersons.0.roles:Ownership');
    expect(screen.getByTestId('controllingPersons.0.roles-error')).toHaveTextContent('error:required');

    await type('controllingPersons.0.lastName', 'Kept');
    await pick('entityType:ActiveEntity');
    expect(screen.queryByText('Controlling person 1')).not.toBeInTheDocument();
    await pick('entityType:PassiveEntity');
    expect(screen.getByTestId('controllingPersons.0.lastName')).toHaveValue('Kept');
  });

  it('removes a controlling person', async () => {
    await openForm(ORGANIZATION);
    await pick('entityType:PassiveEntity');
    await type('controllingPersons.0.lastName', 'First');
    await click('Add another controlling person');
    await type('controllingPersons.1.lastName', 'Second');
    await type('controllingPersons.1.firstName', '');

    // the persons are the rows with their own Remove; the residence list of each person has one row
    await click('Remove', 0);
    expect(screen.getByTestId('controllingPersons.0.lastName')).toHaveValue('Second');
    expect(screen.queryByText('Controlling person 2')).not.toBeInTheDocument();

    await click('Add another controlling person');
    await click('Remove', 1);
    expect(screen.queryByText('Controlling person 2')).not.toBeInTheDocument();
  });

  it('offers at most 20 controlling persons', async () => {
    await openForm(ORGANIZATION);
    await pick('entityType:PassiveEntity');

    // found by its text: a role query walks every button of the growing form, which made this case slow
    const addPerson = () => screen.queryByText('Add another controlling person');
    const add = () =>
      act(async () => {
        fireEvent.click(addPerson() as HTMLElement);
      });

    for (let p = 1; p < 19; p++) await add();
    expect(screen.getByText('Controlling person 19')).toBeInTheDocument();
    expect(addPerson()).toBeInTheDocument();

    await add();
    expect(screen.getByText('Controlling person 20')).toBeInTheDocument();
    expect(addPerson()).not.toBeInTheDocument();
  });
});

// What the API knows already (the optional `prefill` of the form info of an organization) is entered in advance.
describe('an organization with known answers', () => {
  const ONBOARDING_HINT = /^Selected based on the answer in the onboarding/;
  const RENEWAL_HINT = /^Selected based on the last tax self-certification/;
  const PERSONS_HINT = /^Persons known from earlier answers are already entered/;

  const ref = ({ id, symbol }: { id: number; symbol: string }) => ({ id, symbol });
  const OWNER = {
    origin: 'BeneficialOwner',
    firstName: 'Ada',
    lastName: 'Lovelace',
    address: { street: 'Main Street', houseNumber: '1', zip: '8000', city: 'Zurich', country: ref(CH) },
    roles: ['Ownership'],
  };
  const HOLDER = {
    origin: 'AccountHolder',
    firstName: 'Grace',
    lastName: 'Hopper',
    address: { street: 'Side Street', zip: '1010', city: 'Vienna', country: ref(AT) },
    birthday: '1970-12-09',
  };
  const withPrefill = (prefill: object) => ({ accountType: 'Organization', birthdayRequired: false, prefill });
  const fromOnboarding = (fields: object) => withPrefill({ source: 'Onboarding', ...fields });

  const OWNER_ADDRESS = { street: 'Main Street', houseNumber: '1', zip: '8000', city: 'Zurich', country: { id: 1 } };

  afterEach(() => {
    mockSettings.countries = COUNTRIES;
  });

  it('opens an operating company as an active entity, asks its criterion and sends what the form shows', async () => {
    await openForm(fromOnboarding({ entityType: 'ActiveEntity', controllingPersons: [OWNER] }));

    expect(screen.getByTestId('entityType-value')).toHaveTextContent('ActiveEntity');
    expect(screen.getByText(ONBOARDING_HINT)).toBeInTheDocument();
    // the criterion is never guessed, and the persons are asked of a passive entity only
    expect(screen.getByTestId('entityCriterion-value')).toHaveTextContent('');
    expect(screen.queryByText('Controlling person 1')).not.toBeInTheDocument();
    expect(screen.queryByText(PERSONS_HINT)).not.toBeInTheDocument();
    expect(confirmBox()).not.toBeChecked();

    await pick('taxResidences.0.country:CH');
    await tickConfirmation();
    expect(next()).toBeDisabled();
    await pick('entityCriterion:PassiveIncomeBelowHalf');
    await waitFor(() => expect(next()).toBeEnabled());
    await click('Next');

    expect(mockSetTaxResidenceData).toHaveBeenCalledWith('CODE', 'tax-url', {
      taxResidences: [{ country: { id: 1 } }],
      entityType: 'ActiveEntity',
      entityCriterion: 'PassiveIncomeBelowHalf',
      confirmed: true,
    });
  });

  it('completes a passive entity with only the missing fields of its known persons', async () => {
    await openForm(fromOnboarding({ entityType: 'PassiveEntity', controllingPersons: [OWNER, HOLDER] }));

    expect(screen.getByTestId('entityType-value')).toHaveTextContent('PassiveEntity');
    expect(screen.getByText(ONBOARDING_HINT)).toBeInTheDocument();
    expect(screen.getByText(PERSONS_HINT)).toBeInTheDocument();
    expect(screen.getByTestId('controllingPersons.0.firstName')).toHaveValue('Ada');
    expect(screen.getByTestId('controllingPersons.0.country-value')).toHaveTextContent('CH');
    expect(screen.getByTestId('controllingPersons.0.roles-value')).toHaveTextContent('Ownership');
    expect(screen.getByTestId('controllingPersons.0.birthday')).toHaveValue('');
    expect(screen.getByTestId('controllingPersons.1.birthday')).toHaveValue('1970-12-09');
    expect(screen.getByTestId('controllingPersons.1.roles-value')).toHaveTextContent('');
    expect(screen.queryByText('Controlling person 3')).not.toBeInTheDocument();

    // only what is missing: the states, the owner's date of birth and TIN, the holder's role
    await pick('taxResidences.0.country:CH');
    await type('controllingPersons.0.birthday', '1980-01-31');
    await pick('controllingPersons.0.taxResidences.0.country:DE');
    await type('controllingPersons.0.taxResidences.0.tin', '12345678901');
    await pick('controllingPersons.1.roles:SeniorManagingOfficial');
    await pick('controllingPersons.1.taxResidences.0.country:CH');
    await confirmAndSubmit();

    expect(mockSetTaxResidenceData).toHaveBeenCalledWith('CODE', 'tax-url', {
      taxResidences: [{ country: { id: 1 } }],
      entityType: 'PassiveEntity',
      controllingPersons: [
        {
          firstName: 'Ada',
          lastName: 'Lovelace',
          address: OWNER_ADDRESS,
          birthday: '1980-01-31',
          roles: ['Ownership'],
          taxResidences: [{ country: { id: 2 }, tin: '12345678901' }],
        },
        {
          firstName: 'Grace',
          lastName: 'Hopper',
          address: { street: 'Side Street', zip: '1010', city: 'Vienna', country: { id: 4 } },
          birthday: '1970-12-09',
          roles: ['SeniorManagingOfficial'],
          taxResidences: [{ country: { id: 1 } }],
        },
      ],
      confirmed: true,
    });
  });

  it('shows the known persons when the classification is corrected, and keeps edits when it is switched', async () => {
    await openForm(fromOnboarding({ entityType: 'ActiveEntity', controllingPersons: [OWNER] }));

    await pick('entityType:PassiveEntity');
    // the classification is the customer's own choice now
    expect(screen.queryByText(ONBOARDING_HINT)).not.toBeInTheDocument();
    expect(screen.getByText(PERSONS_HINT)).toBeInTheDocument();
    expect(screen.getByTestId('controllingPersons.0.lastName')).toHaveValue('Lovelace');
    expect(screen.queryByText('Controlling person 2')).not.toBeInTheDocument();

    await type('controllingPersons.0.lastName', 'King');
    await type('controllingPersons.0.birthday', '1980-01-31');
    await pick('controllingPersons.0.taxResidences.0.country:CH');
    await pick('entityType:ActiveEntity');
    expect(screen.getByText(ONBOARDING_HINT)).toBeInTheDocument();
    expect(screen.queryByText('Controlling person 1')).not.toBeInTheDocument();

    await pick('entityType:PassiveEntity');
    expect(screen.getByTestId('controllingPersons.0.lastName')).toHaveValue('King');
    await pick('taxResidences.0.country:CH');
    await confirmAndSubmit();

    expect(mockSetTaxResidenceData.mock.calls[0][2]).toMatchObject({
      entityType: 'PassiveEntity',
      controllingPersons: [{ firstName: 'Ada', lastName: 'King', address: OWNER_ADDRESS, birthday: '1980-01-31' }],
    });
  });

  it('lets an incomplete known person not hold back another classification', async () => {
    await openForm(fromOnboarding({ entityType: 'PassiveEntity', controllingPersons: [OWNER] }));
    await type('controllingPersons.0.firstName', '');
    await pick('taxResidences.0.country:CH');
    await pick('entityType:ExcludedPerson');
    await pick('entityCriterion:CentralBank');
    await confirmAndSubmit();

    expect(mockSetTaxResidenceData).toHaveBeenCalledWith('CODE', 'tax-url', {
      taxResidences: [{ country: { id: 1 } }],
      entityType: 'ExcludedPerson',
      entityCriterion: 'CentralBank',
      confirmed: true,
    });
  });

  it('takes a corrected role, an added person and the removal of a known one', async () => {
    await openForm(fromOnboarding({ entityType: 'PassiveEntity', controllingPersons: [OWNER, HOLDER] }));
    await pick('taxResidences.0.country:CH');

    await click('Remove', 0);
    expect(screen.getByTestId('controllingPersons.0.firstName')).toHaveValue('Grace');
    await pick('controllingPersons.0.roles:Ownership');
    await pick('controllingPersons.0.roles:OtherMeans');
    await pick('controllingPersons.0.roles:Ownership');
    await pick('controllingPersons.0.taxResidences.0.country:CH');

    await click('Add another controlling person');
    expect(screen.getByTestId('controllingPersons.1.firstName')).toHaveValue('');
    await fillPerson(1);
    await confirmAndSubmit();

    expect(mockSetTaxResidenceData.mock.calls[0][2].controllingPersons).toMatchObject([
      { firstName: 'Grace', roles: ['OtherMeans'] },
      { firstName: 'Ada', roles: ['Ownership'] },
    ]);
  });

  it('lets the customer replace a suggested role', async () => {
    await openForm(fromOnboarding({ entityType: 'PassiveEntity', controllingPersons: [OWNER] }));

    await pick('controllingPersons.0.roles:Ownership');
    await pick('controllingPersons.0.roles:SeniorManagingOfficial');
    expect(screen.getByTestId('controllingPersons.0.roles-value')).toHaveTextContent(/^SeniorManagingOfficial$/);
  });

  it('asks the classification where the onboarding answered none, with the known persons ready', async () => {
    await openForm(fromOnboarding({ controllingPersons: [OWNER] }));

    expect(screen.getByTestId('entityType-value')).toHaveTextContent('');
    expect(screen.queryByText(ONBOARDING_HINT)).not.toBeInTheDocument();
    await pick('entityType:PassiveEntity');
    expect(screen.getByTestId('controllingPersons.0.firstName')).toHaveValue('Ada');
  });

  it('asks one empty person of a passive entity whose persons are not known', async () => {
    await openForm(fromOnboarding({ entityType: 'PassiveEntity' }));

    expect(await screen.findByText('Controlling person 1')).toBeInTheDocument();
    expect(screen.getByTestId('controllingPersons.0.firstName')).toHaveValue('');
    expect(screen.queryByText(PERSONS_HINT)).not.toBeInTheDocument();
    expect(screen.queryByText('Controlling person 2')).not.toBeInTheDocument();
  });

  it('renews an active entity with the confirmation alone, and drops its criterion with the classification', async () => {
    const renewal = withPrefill({
      source: 'SelfCertification',
      entityType: 'ActiveEntity',
      entityCriterion: 'StartUp',
      taxResidences: [{ country: ref(CH) }, { country: ref(DE), tin: '12345678901' }],
    });
    await openForm(renewal);

    expect(screen.getByText(RENEWAL_HINT)).toBeInTheDocument();
    expect(screen.queryByText(ONBOARDING_HINT)).not.toBeInTheDocument();
    expect(screen.getByTestId('entityCriterion-value')).toHaveTextContent('StartUp');
    expect(screen.getByTestId('taxResidences.1.tin')).toHaveValue('12345678901');
    expect(next()).toBeDisabled();

    await pick('entityType:ExcludedPerson');
    expect(screen.getByTestId('entityCriterion-value')).toHaveTextContent('');
    await pick('entityType:ActiveEntity');
    expect(screen.getByTestId('entityCriterion-value')).toHaveTextContent('');
    // a criterion chosen by the customer goes with its classification as well
    await pick('entityCriterion:NonProfit');
    await pick('entityType:ExcludedPerson');
    expect(screen.getByTestId('entityCriterion-value')).toHaveTextContent('');
    await pick('entityType:ActiveEntity');
    await pick('entityCriterion:StartUp');
    await confirmAndSubmit();

    expect(mockSetTaxResidenceData).toHaveBeenCalledWith('CODE', 'tax-url', {
      taxResidences: [{ country: { id: 1 } }, { country: { id: 2 }, tin: '12345678901' }],
      entityType: 'ActiveEntity',
      entityCriterion: 'StartUp',
      confirmed: true,
    });
  });

  it('renews a passive entity with every field of its persons', async () => {
    await openForm(
      withPrefill({
        source: 'SelfCertification',
        entityType: 'PassiveEntity',
        taxResidences: [{ country: ref(OP), noTin: true }],
        controllingPersons: [
          {
            ...OWNER,
            origin: 'SelfCertification',
            birthday: '1980-01-31',
            taxResidences: [{ country: ref(CH) }, { country: ref(IO), noTin: true }],
          },
        ],
      }),
    );

    expect(screen.getByText(RENEWAL_HINT)).toBeInTheDocument();
    await confirmAndSubmit();

    expect(mockSetTaxResidenceData).toHaveBeenCalledWith('CODE', 'tax-url', {
      taxResidences: [{ country: { id: 8 }, noTin: true }],
      entityType: 'PassiveEntity',
      controllingPersons: [
        {
          firstName: 'Ada',
          lastName: 'Lovelace',
          address: OWNER_ADDRESS,
          birthday: '1980-01-31',
          roles: ['Ownership'],
          taxResidences: [{ country: { id: 1 } }, { country: { id: 18 }, noTin: true }],
        },
      ],
      confirmed: true,
    });
  });

  it('shows a finding of the API for a known person, and drops it with the correction', async () => {
    mockSetTaxResidenceData.mockRejectedValueOnce({
      statusCode: 400,
      message: ['controllingPersons.0.lastName is not plausible'],
    });
    await openForm(
      withPrefill({
        source: 'SelfCertification',
        entityType: 'PassiveEntity',
        taxResidences: [{ country: ref(CH) }],
        controllingPersons: [
          { ...OWNER, origin: 'SelfCertification', birthday: '1980-01-31', taxResidences: [{ country: ref(CH) }] },
        ],
      }),
    );
    await confirmAndSubmit();

    expect(await screen.findByRole('listitem')).toHaveTextContent('Controlling person 1: lastName is not plausible');
    await type('controllingPersons.0.lastName', 'King');
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
  });

  it.each([
    ['an organization of an API without the field', { accountType: 'Organization', birthdayRequired: false }],
    ['an organization without a known answer', withPrefill({ source: 'Onboarding' })],
  ])('opens the empty form for %s', async (_case, info) => {
    await openForm(info);

    expect(screen.getByTestId('entityType-value')).toHaveTextContent('');
    expect(screen.getByTestId('taxResidences.0.country-value')).toHaveTextContent('');
    expect(screen.queryByText(ONBOARDING_HINT)).not.toBeInTheDocument();
    await pick('entityType:PassiveEntity');
    expect(screen.getByTestId('controllingPersons.0.firstName')).toHaveValue('');
    expect(screen.queryByText(PERSONS_HINT)).not.toBeInTheDocument();
  });

  it.each(['Personal', 'SoleProprietorship'])('ignores a prefill for the account type %s', async (accountType) => {
    await openForm({
      ...withPrefill({ source: 'SelfCertification', taxResidences: [{ country: ref(DE), tin: '1' }] }),
      accountType,
    });

    expect(screen.getByTestId('taxResidences.0.country-value')).toHaveTextContent('');
    expect(screen.queryByTestId('entityType-field')).not.toBeInTheDocument();
  });

  it('waits for the country list and never overwrites an entry afterwards', async () => {
    mockSettings.countries = [];
    mockGetTaxResidenceData.mockResolvedValue(
      fromOnboarding({ entityType: 'PassiveEntity', controllingPersons: [OWNER] }),
    );
    const view = renderStep();
    await act(async () => undefined);
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    expect(screen.queryByTestId('tax-form')).not.toBeInTheDocument();

    const rerender = () =>
      act(async () =>
        view.rerender(
          <KycTaxResidence
            rootRef={{ current: null }}
            code="CODE"
            isLoading={false}
            step={{ ...STEP }}
            onDone={onDone}
            onBack={onBack}
          />,
        ),
      );

    mockSettings.countries = COUNTRIES;
    await rerender();
    expect(screen.getByTestId('controllingPersons.0.country-value')).toHaveTextContent('CH');

    await type('controllingPersons.0.lastName', 'King');
    await pick('entityType:ActiveEntity');
    // the country list is loaded again: a new array with new entries
    mockSettings.countries = COUNTRIES.map((c) => ({ ...c }));
    await rerender();

    expect(screen.getByTestId('entityType-value')).toHaveTextContent('ActiveEntity');
    await pick('entityType:PassiveEntity');
    expect(screen.getByTestId('controllingPersons.0.lastName')).toHaveValue('King');
    expect(mockGetTaxResidenceData).toHaveBeenCalledTimes(1);
  });

  it('opens a form without a prefill before the country list is there', async () => {
    mockSettings.countries = [];
    await openForm({ accountType: 'Organization', birthdayRequired: false });
    expect(screen.getByTestId('entityType-value')).toHaveTextContent('');
  });

  it('writes nothing of the prefill to the console or the browser storage', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => jest.spyOn(console, level));
    await openForm(fromOnboarding({ entityType: 'PassiveEntity', controllingPersons: [OWNER] }));

    const written = JSON.stringify(spies.flatMap((spy) => spy.mock.calls.map((call) => call.map(String))));
    spies.forEach((spy) => spy.mockRestore());
    expect(written).not.toContain('Lovelace');
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('Lovelace');
  });
});

describe('submission', () => {
  it('shows each finding of a refused submission with the row it is about', async () => {
    mockSetTaxResidenceData.mockRejectedValue({
      statusCode: 400,
      message: [
        'taxResidences.0.tin is not given for a tax residence in Switzerland (CH), which issues or requires no TIN',
        'controllingPersons.1.taxResidences.0.country not found',
        'controllingPersons.0.address.country not found',
        'birthday is required',
      ],
    });
    await openForm();
    await pick('taxResidences.0.country:CH');
    await confirmAndSubmit();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Please correct the following:');
    expect(screen.getAllByRole('listitem').map((f) => f.textContent)).toEqual([
      'Tax residence 1: tin is not given for a tax residence in Switzerland (CH), which issues or requires no TIN',
      'Controlling person 2, Tax residence 1: country not found',
      'Controlling person 1: address.country not found',
      'birthday is required',
    ]);
    // an ordinary, correctable answer: shown as plain text, without the generic error sentence and never reported
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(mockReportedErrors.size).toBe(0);
    expect(onDone).not.toHaveBeenCalled();
    await waitFor(() => expect(next()).toHaveAttribute('data-loading', 'false'));
  });

  it('sends a TIN out of format and shows the format finding of the API with its row', async () => {
    mockSetTaxResidenceData.mockRejectedValue({
      statusCode: 400,
      message: ['taxResidences.1.tin does not match the format of Germany (DE): 11 digits'],
    });
    await openForm();
    await pick('taxResidences.0.country:CH');
    await click('Add another country of tax residence');
    await pick('taxResidences.1.country:DE');
    await type('taxResidences.1.tin', '123');
    // the form checks no format: the TIN is filled, so the row is complete and the API decides
    expect(screen.queryByTestId('taxResidences.1.tin-error')).not.toBeInTheDocument();
    await confirmAndSubmit();

    expect(mockSetTaxResidenceData.mock.calls[0][2].taxResidences).toEqual([
      { country: { id: 1 } },
      { country: { id: 2 }, tin: '123' },
    ]);
    expect(await screen.findByRole('listitem')).toHaveTextContent(
      'Tax residence 2: tin does not match the format of Germany (DE): 11 digits',
    );
    expect(mockReportedErrors.size).toBe(0);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('shows the single finding of a refused submission as a finding, not as an error', async () => {
    mockSetTaxResidenceData.mockRejectedValue({ statusCode: 400, message: 'birthday is required' });
    await openForm();
    await pick('taxResidences.0.country:CH');
    await confirmAndSubmit();

    expect(await screen.findByRole('listitem')).toHaveTextContent('birthday is required');
    expect(mockReportedErrors.size).toBe(0);
  });

  it.each([
    [
      { statusCode: 409, message: 'The self-certification of this step is already submitted' },
      'The self-certification of this step is already submitted',
    ],
    [{ statusCode: 400 }, 'Unknown error'],
    [{}, 'Unknown error'],
  ])('shows any other failure as an error %#', async (rejection, text) => {
    mockSetTaxResidenceData.mockRejectedValue(rejection);
    await openForm();
    await pick('taxResidences.0.country:CH');
    await confirmAndSubmit();

    expect(await screen.findByTestId('error-hint')).toHaveTextContent(text);
    expect(screen.queryByText('Please correct the following:')).not.toBeInTheDocument();
    expect([...mockReportedErrors]).toEqual([text]);
  });

  it('clears the findings of an earlier submission when it sends again', async () => {
    mockSetTaxResidenceData.mockRejectedValueOnce({ statusCode: 400, message: ['birthday is required'] });
    await openForm();
    await pick('taxResidences.0.country:CH');
    await confirmAndSubmit();
    expect(await screen.findByRole('listitem')).toHaveTextContent('birthday is required');

    await click('Next');
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
  });

  // The API names the row of a finding by its position in the submission. Once the lists change, or the part a finding
  // names is edited, the finding is gone: the form never names a row that has moved or no longer exists.
  describe('findings after the form changes', () => {
    const TIN_FINDING = 'tin does not match the format of Germany (DE): 11 digits';
    const findings = () => screen.queryAllByRole('listitem').map((f) => f.textContent);

    // Switzerland and Germany with a TIN, refused with a finding for the second row
    async function refuseSecondRow(extra: string[] = []) {
      mockSetTaxResidenceData.mockRejectedValueOnce({
        statusCode: 400,
        message: [`taxResidences.1.${TIN_FINDING}`, ...extra],
      });
      await openForm({ accountType: 'Personal', birthdayRequired: true });
      await pick('taxResidences.0.country:FR');
      await type('taxResidences.0.tin', 'F1');
      await click('Add another country of tax residence');
      await pick('taxResidences.1.country:DE');
      await type('taxResidences.1.tin', '123');
      await type('birthday', '1980-01-31');
      await confirmAndSubmit();
      await waitFor(() => expect(findings()).toEqual([`Tax residence 2: ${TIN_FINDING}`, ...extra]));
    }

    it('drops the findings when the row before the one they name is removed', async () => {
      await refuseSecondRow();

      await click('Remove', 0);
      // the refused row is now "Tax residence 1": no finding names a row 2 that no longer exists
      expect(screen.getByTestId('taxResidences.0.tin')).toHaveValue('123');
      expect(findings()).toEqual([]);
      expect(screen.queryByText('Please correct the following:')).not.toBeInTheDocument();
    });

    it('drops the findings when the row they name is removed', async () => {
      await refuseSecondRow(['birthday is not plausible']);

      await click('Remove', 1);
      expect(findings()).toEqual([]);
    });

    it('drops the findings when a row is added', async () => {
      await refuseSecondRow();

      await click('Add another country of tax residence');
      expect(findings()).toEqual([]);
    });

    it('drops only the finding whose field is edited', async () => {
      await refuseSecondRow(['birthday is not plausible']);

      // an edit of another row: both findings stay
      await type('taxResidences.0.tin', 'F2');
      expect(findings()).toEqual([`Tax residence 2: ${TIN_FINDING}`, 'birthday is not plausible']);

      await type('taxResidences.1.tin', '12345678901');
      expect(findings()).toEqual(['birthday is not plausible']);

      await type('birthday', '1980-02-01');
      expect(findings()).toEqual([]);
    });

    it('drops the TIN finding of a row when the row gets another country, also while its TIN is kept', async () => {
      await refuseSecondRow(['birthday is not plausible']);

      // the finding names the format of Germany: it says nothing about the same TIN under Austria
      await pick('taxResidences.1.country:AT');
      expect(screen.getByTestId('taxResidences.1.tin')).toHaveValue('123');
      expect(findings()).toEqual(['birthday is not plausible']);
    });

    it('drops a finding about a whole row when anything in that row is edited', async () => {
      mockSetTaxResidenceData.mockRejectedValueOnce({
        statusCode: 400,
        message: ['taxResidences.0.Germany (DE) is not accepted', '1 general finding'],
      });
      await openForm();
      await pick('taxResidences.0.country:DE');
      await type('taxResidences.0.tin', '123');
      await confirmAndSubmit();
      await waitFor(() =>
        expect(findings()).toEqual(['Tax residence 1: Germany (DE) is not accepted', '1 general finding']),
      );

      // a finding that names no field of the form is about the whole form
      await type('taxResidences.0.tin', '1234');
      expect(findings()).toEqual([]);
    });

    // a passive entity whose two controlling persons each declare Switzerland and Germany, refused with a finding for
    // the second residence of the second person
    async function refuseNestedRow() {
      mockSetTaxResidenceData.mockRejectedValueOnce({
        statusCode: 400,
        message: [`controllingPersons.1.taxResidences.1.${TIN_FINDING}`, 'controllingPersons.0.address.zip is unknown'],
      });
      await openForm({ accountType: 'Organization', birthdayRequired: false });
      await pick('taxResidences.0.country:CH');
      await pick('entityType:PassiveEntity');
      await fillPerson(0);
      await click('Add another controlling person');
      await fillPerson(1);
      for (const p of [0, 1]) {
        // the residence lists follow the account's own: the account's Add button is the first
        await click('Add another country of tax residence', p + 1);
        await pick(`controllingPersons.${p}.taxResidences.1.country:DE`);
        await type(`controllingPersons.${p}.taxResidences.1.tin`, '123');
      }
      await confirmAndSubmit();
      await waitFor(() =>
        expect(findings()).toEqual([
          `Controlling person 2, Tax residence 2: ${TIN_FINDING}`,
          'Controlling person 1: address.zip is unknown',
        ]),
      );
    }

    it('drops the findings when a residence of a controlling person is removed', async () => {
      await refuseNestedRow();

      // the Remove buttons in the order of the form: person 1, its two residences, person 2, its two residences
      await click('Remove', 4);
      expect(screen.getByTestId('controllingPersons.1.taxResidences.0.tin')).toHaveValue('123');
      expect(findings()).toEqual([]);
    });

    it('drops the findings when the controlling person before the one they name is removed', async () => {
      await refuseNestedRow();

      await click('Remove', 0);
      expect(screen.queryByText('Controlling person 2')).not.toBeInTheDocument();
      expect(findings()).toEqual([]);
    });

    it('drops the finding of a controlling person when that person is edited, and all when the classification changes', async () => {
      await refuseNestedRow();

      // a finding that names no field of the form's person is about the whole person
      await type('controllingPersons.0.city', 'Bern');
      expect(findings()).toEqual([`Controlling person 2, Tax residence 2: ${TIN_FINDING}`]);

      await pick('entityType:ActiveEntity');
      expect(findings()).toEqual([]);
    });

    it('shows no finding that arrives for a row removed while the submission was sent', async () => {
      const update = deferred<unknown>();
      mockSetTaxResidenceData.mockReturnValueOnce(update.promise);
      await openForm();
      await pick('taxResidences.0.country:FR');
      await type('taxResidences.0.tin', 'F1');
      await click('Add another country of tax residence');
      await pick('taxResidences.1.country:DE');
      await type('taxResidences.1.tin', '123');
      await confirmAndSubmit();

      await click('Remove', 0);
      await act(async () => update.reject({ statusCode: 400, message: [`taxResidences.1.${TIN_FINDING}`] }));

      await waitFor(() => expect(next()).toHaveAttribute('data-loading', 'false'));
      expect(findings()).toEqual([]);
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    });

    it('shows a finding that arrives after another part of the form was edited, and not the one of the edited part', async () => {
      const update = deferred<unknown>();
      mockSetTaxResidenceData.mockReturnValueOnce(update.promise);
      await openForm();
      await pick('taxResidences.0.country:FR');
      await type('taxResidences.0.tin', 'F1');
      await click('Add another country of tax residence');
      await pick('taxResidences.1.country:DE');
      await type('taxResidences.1.tin', '123');
      await confirmAndSubmit();

      await type('taxResidences.0.tin', 'F2');
      await act(async () =>
        update.reject({
          statusCode: 400,
          message: ['taxResidences.0.tin is unknown in France (FR)', `taxResidences.1.${TIN_FINDING}`],
        }),
      );

      await waitFor(() => expect(findings()).toEqual([`Tax residence 2: ${TIN_FINDING}`]));
    });
  });

  it('shows progress while it sends, also while the screen loads', async () => {
    const update = deferred<unknown>();
    mockSetTaxResidenceData.mockReturnValue(update.promise);
    await openForm();
    await pick('taxResidences.0.country:CH');
    await confirmAndSubmit();

    expect(next()).toHaveAttribute('data-loading', 'true');
    await act(async () => update.resolve({}));
    expect(next()).toHaveAttribute('data-loading', 'false');
  });

  it('shows the loading of the screen on the button', async () => {
    await openForm(PERSONAL, { isLoading: true });
    expect(next()).toHaveAttribute('data-loading', 'true');
  });

  it('offers Cancel where the step can be canceled', async () => {
    const onCancel = jest.fn();
    await openForm(PERSONAL, { onCancel });

    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveAttribute('data-loading', 'false');
    await click('Cancel');
    expect(onCancel).toHaveBeenCalled();
  });

  it('shows the cancellation in progress', async () => {
    await openForm(PERSONAL, { onCancel: jest.fn(), isCanceling: true });
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveAttribute('data-loading', 'true');
  });

  it('offers no Cancel otherwise', async () => {
    await openForm();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });

  it('sends nothing without the confirmation, also with Enter', async () => {
    await openForm();
    await pick('taxResidences.0.country:CH');

    expect(next()).toBeDisabled();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('tax-form'));
    });
    expect(mockSetTaxResidenceData).not.toHaveBeenCalled();
  });

  it('takes the confirmation back when it is unticked', async () => {
    await openForm();
    await pick('taxResidences.0.country:CH');
    await tickConfirmation();
    await waitFor(() => expect(next()).toBeEnabled());
    await tickConfirmation();

    expect(confirmBox()).not.toBeChecked();
    expect(next()).toBeDisabled();
  });
});

// One failed answer that can pass (a network error or a 5xx) must not leave the step with an error for good.
describe('loading the step after a failed answer that can pass', () => {
  it('asks for the form info again and shows the form, without an error', async () => {
    mockGetTaxResidenceData.mockReset();
    mockGetTaxResidenceData
      .mockRejectedValueOnce({ statusCode: 503, message: 'Service Unavailable' })
      .mockResolvedValue(PERSONAL);
    renderStep();

    expect(await screen.findByTestId('tax-form', undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(mockGetTaxResidenceData).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
