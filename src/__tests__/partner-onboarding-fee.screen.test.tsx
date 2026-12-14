// Partner onboarding-fee screen: the free amount input with its range rule and suggested amounts, the
// assign flow, the remove confirmation, the double-submit and unmount guards, and every API failure
// the screen turns into a message.

const mockGetOnboardingFeeAmounts = jest.fn();
const mockSetPartnerOnboardingFee = jest.fn();
const mockRemovePartnerOnboardingFee = jest.fn();

let mockUser: object | undefined;

// The user of the current session (SessionUserProvider).
jest.mock('src/contexts/session-user.context', () => ({
  useSessionUser: () => ({ user: mockUser }),
}));

jest.mock('@dfx.swiss/react', () => ({
  Utils: {
    createRules: (rules: Record<string, any>) =>
      Object.fromEntries(
        Object.entries(rules).map(([key, value]) => [
          key,
          Array.isArray(value) ? value.reduce((prev, curr) => ({ ...prev, ...curr }), {}) : value,
        ]),
      ),
  },
  Validations: {
    get Required() {
      return { required: { value: true, message: 'required' } };
    },
    Custom: (validator: (value: any) => true | string) => ({ validate: validator }),
  },
}));

jest.mock('@dfx.swiss/react-components', () => {
  // babel-plugin-jest-hoist runs this factory before file imports — require React / RHF here.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Controller } = require('react-hook-form');

  const errorAt = (errors: any, name: string) => name.split('.').reduce((e, key) => e?.[key], errors);

  function enrich(children: any, form: any): any {
    return React.Children.map(children, (child: any) => {
      if (!React.isValidElement(child)) return child;
      const props: any = child.props;
      const nested = enrich(props.children, form);
      if (!props.name) return React.cloneElement(child, { children: nested });
      return React.cloneElement(child, {
        control: form.control,
        rules: form.rules?.[props.name],
        error: errorAt(form.errors, props.name),
        translate: form.translate,
        children: nested,
      });
    });
  }

  const Form = ({ children, ...form }: any) => React.createElement('form', null, enrich(children, form));

  const field = (render: (field: any) => any) =>
    function Field({ control, name, rules, error, translate, label, type }: any) {
      return React.createElement(Controller, {
        control,
        name,
        rules,
        render: ({ field: f }: any) =>
          React.createElement(
            'div',
            null,
            render({ ...f, name, label, type }),
            error ? React.createElement('p', null, translate(error.message)) : null,
          ),
      });
    };

  // The requested input type is exposed as data-type so a test can assert it: the screen must ask for
  // a text field, because a number field would drop a partly typed value before its rule judged it.
  const StyledInput = field(({ name, label, type, value, onChange, onBlur }) =>
    React.createElement('input', {
      'data-testid': name,
      'data-type': type,
      'aria-label': label,
      value: value ?? '',
      onBlur,
      onChange: (e: any) => onChange(e.target.value),
    }),
  );

  const StyledButton = ({ label, onClick, disabled, isLoading }: any) =>
    React.createElement('button', { type: 'button', onClick, disabled: disabled || isLoading }, label);

  const Stack = ({ children }: any) => React.createElement('div', null, children);

  return {
    Form,
    StyledInput,
    StyledButton,
    StyledVerticalStack: Stack,
    StyledButtonColor: { WHITE: 'white' },
    StyledButtonWidth: { FULL: 'full' },
  };
});

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <p data-testid="error-hint">{message}</p>,
}));

// The screen translates the shared API-off constant; the mock below maps it so the assertions see
// the translated text rather than the English source key.
const API_OFF_KEY = 'The onboarding fee API is switched off.';
const API_OFF_TRANSLATED = 'Die Onboarding-Gebühren-API ist ausgeschaltet.';

const mockSettings = {
  translate: (_namespace: string, key: string, params?: Record<string, string>) => {
    const text = key === API_OFF_KEY ? API_OFF_TRANSLATED : key;
    return params ? text.replace(/\{\{(\w+)\}\}/g, (_match, name) => params[name] ?? '') : text;
  },
  translateError: (key: string) => key,
};

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => mockSettings,
}));

const mockGuard = jest.fn();

jest.mock('src/hooks/guard.hook', () => ({
  usePartnerOnboardingFeeGuard: () => mockGuard(),
}));

jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: () => undefined,
}));

jest.mock('src/hooks/onboarding-fee.hook', () => ({
  useOnboardingFee: () => ({
    getOnboardingFeeAmounts: mockGetOnboardingFeeAmounts,
    setPartnerOnboardingFee: mockSetPartnerOnboardingFee,
    removePartnerOnboardingFee: mockRemovePartnerOnboardingFee,
  }),
}));

// The requests of the real overview and its real hook (capability tests) reach this mock.
const mockCall = jest.fn();

jest.mock('src/hooks/guarded-api.hook', () => ({
  useGuardedApi: () => ({ call: mockCall }),
}));

// The overview has its own test (partner-customer-overview.test.tsx); here it only exposes what the screen
// hands it, so the wiring between the list and the forms is tested. The capability tests mount the real one.
let mockOverviewProps: any;
let mockRealOverview = false;

jest.mock('src/components/partner/partner-customer-overview', () => {
  const actual = jest.requireActual('src/components/partner/partner-customer-overview');
  return {
    PartnerCustomerOverview: (props: any) => {
      mockOverviewProps = props;
      if (mockRealOverview) return <actual.PartnerCustomerOverview {...props} />;
      const { reloadKey, isSaving, onAssign, onRemove } = props;
      return (
        <div data-testid="overview" data-reload-key={reloadKey} data-saving={String(isSaving)}>
          <button type="button" onClick={() => onAssign('0xlisted')}>
            overview set fee
          </button>
          <button type="button" onClick={() => onRemove('0xlisted')}>
            overview remove fee
          </button>
        </div>
      );
    },
  };
});

jest.mock('src/util/utils', () => ({
  formatChf: (value: number) => value.toLocaleString('de-CH', { minimumFractionDigits: 0, maximumFractionDigits: 0 }),
}));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import PartnerOnboardingFeeScreen from 'src/screens/partner-onboarding-fee.screen';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function suggestedAmounts(): HTMLElement {
  return screen.getByRole('group', { name: 'Suggested amounts' });
}

async function renderLoaded(): Promise<ReturnType<typeof render>> {
  const result = render(<PartnerOnboardingFeeScreen />);
  await screen.findByRole('group', { name: 'Suggested amounts' });
  return result;
}

function amountInput(): HTMLInputElement {
  return screen.getByTestId('amount') as HTMLInputElement;
}

// Same grouping as the mocked number formatter, so the expectation does not hard-code the separator.
function swiss(value: number): string {
  return value.toLocaleString('de-CH', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

const AMOUNT_INVALID_TEXT = `Enter a whole CHF amount between ${swiss(1)} and ${swiss(1000000)}.`;

function assignAddress(): HTMLInputElement {
  return screen.getAllByTestId('address')[0] as HTMLInputElement;
}

function removeAddress(): HTMLInputElement {
  return screen.getAllByTestId('address')[1] as HTMLInputElement;
}

function type(input: HTMLInputElement, value: string, blur = true): void {
  fireEvent.change(input, { target: { value } });
  if (blur) fireEvent.blur(input);
}

function pickAmount(index: number): void {
  fireEvent.click(within(suggestedAmounts()).getAllByRole('button')[index]);
}

function assignButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Assign' });
}

function removeButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Remove' });
}

const PARTNER_CAPABILITIES = {
  canManagePartnerOnboardingFee: true,
  partnerOnboardingFeeAttributesToCaller: true,
  canViewPartnerCustomerOverview: true,
};

describe('PartnerOnboardingFeeScreen', () => {
  beforeEach(() => {
    mockUser = { capabilities: PARTNER_CAPABILITIES };
    mockGuard.mockReset();
    mockGetOnboardingFeeAmounts.mockReset().mockResolvedValue([400, 800]);
    mockSetPartnerOnboardingFee.mockReset();
    mockRemovePartnerOnboardingFee.mockReset();
    mockCall.mockReset();
    mockRealOverview = false;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // Whether the overview is shown is the API's decision (canViewPartnerCustomerOverview); the screen compares no
  // role and reads no switch of its own.
  describe('capability canViewPartnerCustomerOverview', () => {
    const urls = (): string[] => mockCall.mock.calls.map(([request]) => request.url);

    beforeEach(() => {
      // The real overview and hook; their answers stay pending, so only the requests sent are checked.
      mockRealOverview = true;
      mockCall.mockReturnValue(new Promise(() => undefined));
    });

    it('shows the customer overview and loads the customers and the commission when the API grants it', async () => {
      await renderLoaded();

      expect(screen.getByTestId('partner-customer-overview')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Your customers' })).toBeInTheDocument();
      await waitFor(() => expect(urls()).toEqual(['partner/customers?skip=0&take=20', 'partner/commission']));
    });

    it.each([
      ['the API refuses it', { ...PARTNER_CAPABILITIES, canViewPartnerCustomerOverview: false }],
      [
        'an older API leaves it out',
        { canManagePartnerOnboardingFee: true, partnerOnboardingFeeAttributesToCaller: true },
      ],
    ])('shows no overview and sends no request to its three endpoints when %s', async (_label, capabilities) => {
      mockUser = { capabilities };
      mockSetPartnerOnboardingFee.mockResolvedValue(undefined);
      mockRemovePartnerOnboardingFee.mockResolvedValue(undefined);
      await renderLoaded();

      expect(screen.queryByTestId('partner-customer-overview')).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Your customers' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Set fee' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Remove fee' })).not.toBeInTheDocument();

      // The two forms work as without the overview, and a successful action loads no list either.
      type(assignAddress(), '0xabc');
      pickAmount(0);
      fireEvent.click(assignButton());
      expect(await screen.findByText('Onboarding fee of CHF 400 assigned to 0xabc.')).toBeInTheDocument();

      type(removeAddress(), '0xabc');
      fireEvent.click(removeButton());
      expect(await screen.findByText('Remove the onboarding fee of 0xabc?')).toBeInTheDocument();
      fireEvent.click(removeButton());
      expect(await screen.findByText('Onboarding fee of 0xabc removed.')).toBeInTheDocument();

      expect(mockSetPartnerOnboardingFee).toHaveBeenCalledWith({ address: '0xabc', amount: 400 });
      expect(mockRemovePartnerOnboardingFee).toHaveBeenCalledWith('0xabc');
      expect(mockCall).not.toHaveBeenCalled();
      expect(screen.queryByTestId('partner-customer-overview')).not.toBeInTheDocument();
    });
  });

  // Whether an assignment attributes the customer to the caller's referral code is the API's
  // decision (partnerOnboardingFeeAttributesToCaller); the screen only names it when the API says so.
  it.each([
    [
      'the API does not attribute the customer',
      { canManagePartnerOnboardingFee: true, partnerOnboardingFeeAttributesToCaller: false },
    ],
    ['the capabilities lack the attribution flag', { canManagePartnerOnboardingFee: true }],
  ])('leaves out the referral-code sentence when %s', async (_label, capabilities) => {
    mockUser = { capabilities };
    await renderLoaded();

    const intro = screen.getByText('Enter the wallet address of your customer and the onboarding fee.');
    expect(intro.textContent).toBe('Enter the wallet address of your customer and the onboarding fee.');
    expect(screen.queryByText(/referral code/)).not.toBeInTheDocument();
  });

  it('leaves out the referral-code sentence while no user is loaded', async () => {
    mockUser = undefined;
    await renderLoaded();

    expect(screen.getByText('Enter the wallet address of your customer and the onboarding fee.')).toBeInTheDocument();
    expect(screen.queryByText(/referral code/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('overview')).not.toBeInTheDocument();
  });

  it('shows the explanation, loads the suggestions once, and keeps Assign disabled until the form is complete', async () => {
    render(<PartnerOnboardingFeeScreen />);

    expect(mockGuard).toHaveBeenCalled();
    expect(mockGetOnboardingFeeAmounts).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText(
        'Enter the wallet address of your customer and the onboarding fee. The customer is attributed to your referral code.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Assign onboarding fee' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Remove onboarding fee' })).toBeInTheDocument();
    expect(screen.getByLabelText('Onboarding fee (CHF)')).toBe(amountInput());
    expect(amountInput()).toHaveAttribute('data-type', 'text');
    expect(amountInput().value).toBe('');
    expect(assignButton()).toBeDisabled();
    expect(removeButton()).toBeDisabled();

    await screen.findByRole('group', { name: 'Suggested amounts' });

    const picks = within(suggestedAmounts()).getAllByRole('button');
    expect(picks.map((button) => button.textContent)).toEqual(['CHF 400', 'CHF 800']);
    picks.forEach((button) => expect(button).toHaveAttribute('type', 'button'));

    type(assignAddress(), '0xabc');
    expect(assignButton()).toBeDisabled();

    type(amountInput(), '400');
    expect(assignButton()).toBeEnabled();
  });

  it('enables Assign for a typed amount that is not a suggestion and sends it as a number', async () => {
    mockSetPartnerOnboardingFee.mockResolvedValue(undefined);
    await renderLoaded();

    type(assignAddress(), '0xabc');
    type(amountInput(), '14000');
    expect(assignButton()).toBeEnabled();
    fireEvent.click(assignButton());

    await waitFor(() => expect(mockSetPartnerOnboardingFee).toHaveBeenCalledWith({ address: '0xabc', amount: 14000 }));
    expect(await screen.findByText(`Onboarding fee of CHF ${swiss(14000)} assigned to 0xabc.`)).toBeInTheDocument();
    expect(amountInput().value).toBe('');
  });

  // The partly typed values ("1.", "1e", "-") are the ones a number field would report as empty; the
  // text field keeps them, so the visitor sees the range sentence rather than "required".
  it.each(['0', '1000001', '800.5', 'abc', '-400', '1.', '1e', '-'])(
    'keeps Assign disabled and names the range for the amount "%s"',
    async (value) => {
      await renderLoaded();

      type(assignAddress(), '0xabc');
      type(amountInput(), value);

      expect(assignButton()).toBeDisabled();
      expect(amountInput().value).toBe(value);
      expect(await screen.findByText(AMOUNT_INVALID_TEXT)).toBeInTheDocument();
      expect(screen.queryByText('required')).not.toBeInTheDocument();
    },
  );

  it('asks for an amount when the touched amount is left empty', async () => {
    await renderLoaded();

    type(amountInput(), '');

    expect(await screen.findByText('required')).toBeInTheDocument();
    expect(screen.queryByText(AMOUNT_INVALID_TEXT)).not.toBeInTheDocument();
  });

  it('fills the input from a suggested amount, clears the range error and enables Assign', async () => {
    mockSetPartnerOnboardingFee.mockResolvedValue(undefined);
    await renderLoaded();

    type(assignAddress(), '0xabc');
    type(amountInput(), '1000001');
    expect(await screen.findByText(AMOUNT_INVALID_TEXT)).toBeInTheDocument();

    fireEvent.click(within(suggestedAmounts()).getByRole('button', { name: 'CHF 800' }));

    expect(amountInput().value).toBe('800');
    await waitFor(() => expect(screen.queryByText(AMOUNT_INVALID_TEXT)).not.toBeInTheDocument());
    expect(assignButton()).toBeEnabled();

    fireEvent.click(assignButton());
    await waitFor(() => expect(mockSetPartnerOnboardingFee).toHaveBeenCalledWith({ address: '0xabc', amount: 800 }));
  });

  it('shows no suggestions while they load and enables Assign for a typed amount meanwhile', async () => {
    const deferred = createDeferred<number[]>();
    mockGetOnboardingFeeAmounts.mockReturnValue(deferred.promise);
    render(<PartnerOnboardingFeeScreen />);

    expect(screen.queryByRole('group', { name: 'Suggested amounts' })).not.toBeInTheDocument();
    type(assignAddress(), '0xabc');
    type(amountInput(), '14000');
    expect(assignButton()).toBeEnabled();

    await act(async () => {
      deferred.resolve([400, 800]);
      await deferred.promise;
    });

    expect(suggestedAmounts()).toBeInTheDocument();
    expect(amountInput().value).toBe('14000');
  });

  it('shows no suggestions when the list is empty', async () => {
    mockGetOnboardingFeeAmounts.mockResolvedValue([]);
    render(<PartnerOnboardingFeeScreen />);

    await waitFor(() => expect(mockGetOnboardingFeeAmounts).toHaveBeenCalledTimes(1));
    await act(async () => undefined);

    expect(screen.queryByRole('group', { name: 'Suggested amounts' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(amountInput()).toBeInTheDocument();
  });

  it('shows the error when the suggestions cannot be loaded and still assigns a typed amount', async () => {
    mockGetOnboardingFeeAmounts.mockRejectedValue(new Error('boom'));
    mockSetPartnerOnboardingFee.mockResolvedValue(undefined);
    render(<PartnerOnboardingFeeScreen />);

    expect(await screen.findByTestId('error-hint')).toHaveTextContent('boom');
    expect(screen.queryByRole('group', { name: 'Suggested amounts' })).not.toBeInTheDocument();
    expect(assignButton()).toBeDisabled();

    type(assignAddress(), '0xabc');
    type(amountInput(), '14000');
    expect(assignButton()).toBeEnabled();
    fireEvent.click(assignButton());

    await waitFor(() => expect(mockSetPartnerOnboardingFee).toHaveBeenCalledWith({ address: '0xabc', amount: 14000 }));
    expect(await screen.findByText(`Onboarding fee of CHF ${swiss(14000)} assigned to 0xabc.`)).toBeInTheDocument();
  });

  it('falls back to a generic message when loading the amounts rejects without a message', async () => {
    mockGetOnboardingFeeAmounts.mockRejectedValue({ statusCode: 500 });
    render(<PartnerOnboardingFeeScreen />);

    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Failed to load the onboarding fee amounts');
    expect(assignButton()).toBeDisabled();
  });

  it('says the API is switched off when loading the amounts hits a bare 404', async () => {
    mockGetOnboardingFeeAmounts.mockRejectedValue({ statusCode: 404 });
    render(<PartnerOnboardingFeeScreen />);

    expect(await screen.findByTestId('error-hint')).toHaveTextContent(API_OFF_TRANSLATED);
  });

  it('ignores a successful amount load that finishes after unmount', async () => {
    const deferred = createDeferred<number[]>();
    mockGetOnboardingFeeAmounts.mockReturnValue(deferred.promise);
    const { unmount } = render(<PartnerOnboardingFeeScreen />);
    await waitFor(() => expect(mockGetOnboardingFeeAmounts).toHaveBeenCalledTimes(1));
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    unmount();

    await act(async () => {
      deferred.resolve([400]);
      await deferred.promise;
    });

    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('ignores a failed amount load that finishes after unmount', async () => {
    const deferred = createDeferred<number[]>();
    mockGetOnboardingFeeAmounts.mockReturnValue(deferred.promise);
    const { unmount } = render(<PartnerOnboardingFeeScreen />);
    await waitFor(() => expect(mockGetOnboardingFeeAmounts).toHaveBeenCalledTimes(1));
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    unmount();

    await act(async () => {
      deferred.reject(new Error('late'));
      await deferred.promise.catch(() => undefined);
    });

    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('assigns the trimmed address and the chosen fee and reports the result', async () => {
    mockSetPartnerOnboardingFee.mockResolvedValue(undefined);
    await renderLoaded();

    type(assignAddress(), '  0xabc  ');
    pickAmount(0);
    fireEvent.click(assignButton());

    await waitFor(() => expect(mockSetPartnerOnboardingFee).toHaveBeenCalledWith({ address: '0xabc', amount: 400 }));
    expect(await screen.findByText('Onboarding fee of CHF 400 assigned to 0xabc.')).toBeInTheDocument();
    expect(assignAddress().value).toBe('');
    expect(assignButton()).toBeDisabled();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('offers and assigns the only fee when the list has a single amount', async () => {
    mockGetOnboardingFeeAmounts.mockResolvedValue([400]);
    mockSetPartnerOnboardingFee.mockResolvedValue(undefined);
    await renderLoaded();

    const picks = within(suggestedAmounts()).getAllByRole('button');
    expect(picks).toHaveLength(1);
    expect(picks[0]).toBeEnabled();

    type(assignAddress(), '0xabc');
    pickAmount(0);
    fireEvent.click(assignButton());

    await waitFor(() => expect(mockSetPartnerOnboardingFee).toHaveBeenCalledWith({ address: '0xabc', amount: 400 }));
    expect(await screen.findByText('Onboarding fee of CHF 400 assigned to 0xabc.')).toBeInTheDocument();
  });

  it('shows the API message and keeps the input when assigning is refused', async () => {
    mockSetPartnerOnboardingFee.mockRejectedValue(new Error('Address is blocked or deleted'));
    await renderLoaded();

    type(assignAddress(), '0xabc');
    pickAmount(0);
    fireEvent.click(assignButton());

    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Address is blocked or deleted');
    expect(assignAddress().value).toBe('0xabc');
    expect(assignButton()).toBeEnabled();
  });

  it('shows the API-off message for a bare 404', async () => {
    mockSetPartnerOnboardingFee.mockRejectedValue({ statusCode: 404 });
    await renderLoaded();

    type(assignAddress(), '0xabc');
    pickAmount(0);
    fireEvent.click(assignButton());

    expect(await screen.findByTestId('error-hint')).toHaveTextContent(API_OFF_TRANSLATED);
  });

  it('falls back to a generic message when the assignment failure is not an Error', async () => {
    mockSetPartnerOnboardingFee.mockRejectedValue('boom');
    await renderLoaded();

    type(assignAddress(), '0xabc');
    pickAmount(0);
    fireEvent.click(assignButton());

    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Failed to assign the onboarding fee');
  });

  it('starts one assignment for two clicks in the same tick and locks the form while it runs', async () => {
    const deferred = createDeferred<void>();
    mockSetPartnerOnboardingFee.mockReturnValue(deferred.promise);
    await renderLoaded();

    type(assignAddress(), '0xabc');
    pickAmount(0);
    const button = assignButton();

    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });

    await waitFor(() => expect(mockSetPartnerOnboardingFee).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'Assign' })).toBeDisabled();
    expect(within(suggestedAmounts()).getByRole('button', { name: 'CHF 400' })).toBeDisabled();

    await act(async () => {
      deferred.resolve();
      await deferred.promise;
    });

    expect(await screen.findByText('Onboarding fee of CHF 400 assigned to 0xabc.')).toBeInTheDocument();
  });

  it('ignores an assignment that finishes after unmount', async () => {
    const deferred = createDeferred<void>();
    mockSetPartnerOnboardingFee.mockReturnValue(deferred.promise);
    const { unmount } = await renderLoaded();

    type(assignAddress(), '0xabc');
    pickAmount(0);
    fireEvent.click(assignButton());
    await waitFor(() => expect(mockSetPartnerOnboardingFee).toHaveBeenCalledTimes(1));
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    unmount();

    await act(async () => {
      deferred.resolve();
      await deferred.promise;
    });

    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('ignores a failed assignment that finishes after unmount', async () => {
    const deferred = createDeferred<void>();
    mockSetPartnerOnboardingFee.mockReturnValue(deferred.promise);
    const { unmount } = await renderLoaded();

    type(assignAddress(), '0xabc');
    pickAmount(0);
    fireEvent.click(assignButton());
    await waitFor(() => expect(mockSetPartnerOnboardingFee).toHaveBeenCalledTimes(1));
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    unmount();

    await act(async () => {
      deferred.reject(new Error('late'));
      await deferred.promise.catch(() => undefined);
    });

    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('validates the assign address on blur', async () => {
    await renderLoaded();

    // Whitespace is not an address; the custom rule rejects it.
    type(assignAddress(), '   ');
    expect(await screen.findByText('required')).toBeInTheDocument();
    expect(assignButton()).toBeDisabled();

    type(assignAddress(), '0xabc');
    // Validation runs asynchronously after the change, so wait for the stale error to clear.
    await waitFor(() => expect(screen.queryByText('required')).not.toBeInTheDocument());

    // Clearing the field exercises the falsy branch of the rule.
    type(assignAddress(), '');
    expect(await screen.findByText('required')).toBeInTheDocument();
  });

  it('disables the initial Remove button while an assignment is pending', async () => {
    const deferred = createDeferred<void>();
    mockSetPartnerOnboardingFee.mockReturnValue(deferred.promise);
    await renderLoaded();

    // A removable address keeps the button independent of the empty-input rule, so only isSaving
    // can disable it.
    type(removeAddress(), '0xdef');
    expect(removeButton()).toBeEnabled();

    type(assignAddress(), '0xabc');
    pickAmount(0);
    fireEvent.click(assignButton());
    await waitFor(() => expect(mockSetPartnerOnboardingFee).toHaveBeenCalledTimes(1));

    await waitFor(() => expect(removeButton()).toBeDisabled());

    await act(async () => {
      deferred.resolve();
      await deferred.promise;
    });

    await waitFor(() => expect(removeButton()).toBeEnabled());
  });

  it('asks for confirmation before removing and cancels without calling the API', async () => {
    await renderLoaded();

    expect(removeButton()).toBeDisabled();

    type(removeAddress(), '0xdef');
    expect(removeButton()).toBeEnabled();
    fireEvent.click(removeButton());

    expect(await screen.findByText('Remove the onboarding fee of 0xdef?')).toBeInTheDocument();
    expect(mockRemovePartnerOnboardingFee).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByText('Remove the onboarding fee of 0xdef?')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('address')).toHaveLength(2);
    expect(mockRemovePartnerOnboardingFee).not.toHaveBeenCalled();
  });

  it('removes the fee after confirmation and reports the result', async () => {
    mockRemovePartnerOnboardingFee.mockResolvedValue(undefined);
    await renderLoaded();

    type(removeAddress(), '  0xdef  ');
    fireEvent.click(removeButton());
    await screen.findByText('Remove the onboarding fee of 0xdef?');
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(mockRemovePartnerOnboardingFee).toHaveBeenCalledWith('0xdef'));
    expect(await screen.findByText('Onboarding fee of 0xdef removed.')).toBeInTheDocument();
    expect(screen.queryByText('Remove the onboarding fee of 0xdef?')).not.toBeInTheDocument();
    expect(removeAddress().value).toBe('');
    expect(removeButton()).toBeDisabled();
  });

  it('shows the API message and keeps the confirmation when removing is refused', async () => {
    mockRemovePartnerOnboardingFee.mockRejectedValue(new Error('Account has no onboarding fee'));
    await renderLoaded();

    type(removeAddress(), '0xdef');
    fireEvent.click(removeButton());
    await screen.findByText('Remove the onboarding fee of 0xdef?');
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Account has no onboarding fee');
    expect(screen.getByText('Remove the onboarding fee of 0xdef?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeEnabled();
  });

  it('falls back to a generic message when the removal failure is not an Error', async () => {
    mockRemovePartnerOnboardingFee.mockRejectedValue('boom');
    await renderLoaded();

    type(removeAddress(), '0xdef');
    fireEvent.click(removeButton());
    await screen.findByText('Remove the onboarding fee of 0xdef?');
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Failed to remove the onboarding fee');
  });

  it('starts one removal for two clicks in the same tick and locks the confirmation while it runs', async () => {
    const deferred = createDeferred<void>();
    mockRemovePartnerOnboardingFee.mockReturnValue(deferred.promise);
    await renderLoaded();

    type(removeAddress(), '0xdef');
    fireEvent.click(removeButton());
    await screen.findByText('Remove the onboarding fee of 0xdef?');
    const confirm = screen.getByRole('button', { name: 'Remove' });

    act(() => {
      fireEvent.click(confirm);
      fireEvent.click(confirm);
    });

    await waitFor(() => expect(mockRemovePartnerOnboardingFee).toHaveBeenCalledTimes(1));
    const removing = await screen.findByRole('button', { name: 'Removing…' });
    expect(removing).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();

    await act(async () => {
      deferred.resolve();
      await deferred.promise;
    });

    expect(await screen.findByText('Onboarding fee of 0xdef removed.')).toBeInTheDocument();
  });

  it('ignores a removal that finishes after unmount', async () => {
    const deferred = createDeferred<void>();
    mockRemovePartnerOnboardingFee.mockReturnValue(deferred.promise);
    const { unmount } = await renderLoaded();

    type(removeAddress(), '0xdef');
    fireEvent.click(removeButton());
    await screen.findByText('Remove the onboarding fee of 0xdef?');
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(mockRemovePartnerOnboardingFee).toHaveBeenCalledTimes(1));
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    unmount();

    await act(async () => {
      deferred.resolve();
      await deferred.promise;
    });

    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('ignores a failed removal that finishes after unmount', async () => {
    const deferred = createDeferred<void>();
    mockRemovePartnerOnboardingFee.mockReturnValue(deferred.promise);
    const { unmount } = await renderLoaded();

    type(removeAddress(), '0xdef');
    fireEvent.click(removeButton());
    await screen.findByText('Remove the onboarding fee of 0xdef?');
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(mockRemovePartnerOnboardingFee).toHaveBeenCalledTimes(1));
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    unmount();

    await act(async () => {
      deferred.reject(new Error('late'));
      await deferred.promise.catch(() => undefined);
    });

    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('validates the remove address on blur', async () => {
    await renderLoaded();

    type(removeAddress(), '   ');
    expect(await screen.findByText('required')).toBeInTheDocument();
    expect(removeButton()).toBeDisabled();

    type(removeAddress(), '0xdef');
    // Validation runs asynchronously after the change, so wait for the stale error to clear.
    await waitFor(() => expect(screen.queryByText('required')).not.toBeInTheDocument());
  });

  describe('customer overview', () => {
    const overview = (): HTMLElement => screen.getByTestId('overview');

    it('reloads the overview after a successful assignment and removal, and not after a refusal', async () => {
      mockSetPartnerOnboardingFee.mockRejectedValueOnce(new Error('Address is blocked or deleted'));
      mockSetPartnerOnboardingFee.mockResolvedValue(undefined);
      mockRemovePartnerOnboardingFee.mockResolvedValue(undefined);
      await renderLoaded();
      expect(overview()).toHaveAttribute('data-reload-key', '0');

      type(assignAddress(), '0xabc');
      pickAmount(0);
      fireEvent.click(assignButton());
      expect(await screen.findByTestId('error-hint')).toHaveTextContent('Address is blocked or deleted');
      expect(overview()).toHaveAttribute('data-reload-key', '0');

      fireEvent.click(assignButton());
      expect(await screen.findByText('Onboarding fee of CHF 400 assigned to 0xabc.')).toBeInTheDocument();
      expect(overview()).toHaveAttribute('data-reload-key', '1');

      type(removeAddress(), '0xabc');
      fireEvent.click(removeButton());
      expect(await screen.findByText('Remove the onboarding fee of 0xabc?')).toBeInTheDocument();
      fireEvent.click(removeButton());
      expect(await screen.findByText('Onboarding fee of 0xabc removed.')).toBeInTheDocument();
      expect(overview()).toHaveAttribute('data-reload-key', '2');
    });

    it('passes the saving state to the overview', async () => {
      const deferred = createDeferred<void>();
      mockSetPartnerOnboardingFee.mockReturnValue(deferred.promise);
      await renderLoaded();
      expect(overview()).toHaveAttribute('data-saving', 'false');

      type(assignAddress(), '0xabc');
      pickAmount(0);
      fireEvent.click(assignButton());
      await waitFor(() => expect(overview()).toHaveAttribute('data-saving', 'true'));

      await act(async () => {
        deferred.resolve();
        await deferred.promise;
      });
      expect(overview()).toHaveAttribute('data-saving', 'false');
    });

    it('fills the assign form with the listed customer and brings the form into view', async () => {
      const scrollIntoView = jest.fn();
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
      mockSetPartnerOnboardingFee.mockRejectedValueOnce(new Error('Address is blocked or deleted'));
      mockSetPartnerOnboardingFee.mockResolvedValue(undefined);

      try {
        await renderLoaded();
        type(assignAddress(), '0xother');
        pickAmount(1);
        fireEvent.click(assignButton());
        expect(await screen.findByTestId('error-hint')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'overview set fee' }));

        await waitFor(() => expect(assignAddress().value).toBe('0xlisted'));
        expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
        expect(scrollIntoView).toHaveBeenCalledTimes(1);

        fireEvent.click(assignButton());
        await waitFor(() =>
          expect(mockSetPartnerOnboardingFee).toHaveBeenLastCalledWith({ address: '0xlisted', amount: 800 }),
        );
      } finally {
        delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
      }
    });

    it('fills the assign form also where the browser cannot scroll an element into view', async () => {
      await renderLoaded();

      fireEvent.click(screen.getByRole('button', { name: 'overview set fee' }));

      await waitFor(() => expect(assignAddress().value).toBe('0xlisted'));
    });

    it('asks to confirm the removal of the listed customer, brings the confirmation into view and removes it', async () => {
      const scrollIntoView = jest.fn();
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
      mockRemovePartnerOnboardingFee.mockResolvedValue(undefined);

      try {
        await renderLoaded();

        fireEvent.click(screen.getByRole('button', { name: 'overview remove fee' }));

        expect(await screen.findByText('Remove the onboarding fee of 0xlisted?')).toBeInTheDocument();
        expect(scrollIntoView).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

        await waitFor(() => expect(mockRemovePartnerOnboardingFee).toHaveBeenCalledWith('0xlisted'));
        expect(await screen.findByText('Onboarding fee of 0xlisted removed.')).toBeInTheDocument();
      } finally {
        delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
      }
    });

    it('opens the confirmation also where the browser cannot scroll an element into view', async () => {
      await renderLoaded();

      fireEvent.click(screen.getByRole('button', { name: 'overview remove fee' }));

      expect(await screen.findByText('Remove the onboarding fee of 0xlisted?')).toBeInTheDocument();
    });

    it('scrolls nothing for an action that reaches the screen after it is gone', async () => {
      const { unmount } = await renderLoaded();
      const { onAssign, onRemove } = mockOverviewProps;
      unmount();

      expect(() => onAssign('0xlate')).not.toThrow();
      expect(() => onRemove('0xlate')).not.toThrow();
    });
  });
});
