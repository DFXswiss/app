// Partner onboarding-fee screen: both branches of the API's capability canViewPartnerCustomerOverview (the customer
// overview, or the actions by wallet address alone without any customer request), the assign dialog with its address,
// its one CHF amount, its range rule and the referral disclosure, the removal with its confirmation and Cancel, the
// focus on opening and closing, the notice after a change, the double-submit and unmount guards, and every API
// failure the screen turns into a message. The dialogs are the real ones inside the real Modal.

const mockSetPartnerOnboardingFee = jest.fn();
const mockRemovePartnerOnboardingFee = jest.fn();

let mockUser: object | undefined;

// The session of the current sign-in; its role decides only whether customer names are shown (VipPartner).
let mockSession: { role?: string } | undefined;

jest.mock('@dfx.swiss/react', () => ({ UserRole: {}, Utils: {}, useAuthContext: () => ({ session: mockSession }) }));

// The user of the current session (SessionUserProvider).
jest.mock('src/contexts/session-user.context', () => ({
  useSessionUser: () => ({ user: mockUser }),
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <p data-testid="error-hint">{message}</p>,
}));

// The screen translates the shared API-off constant; the mock maps it so the assertions see the translated text
// rather than the English source key.
const API_OFF_KEY = 'The onboarding fee API is switched off.';
const API_OFF_TRANSLATED = 'Die Onboarding-Gebühren-API ist ausgeschaltet.';

const mockSettings = {
  translate: (_namespace: string, key: string, params?: Record<string, string>) => {
    const text = key === API_OFF_KEY ? API_OFF_TRANSLATED : key;
    return params ? text.replace(/\{\{(\w+)\}\}/g, (_match, name) => params[name] ?? '') : text;
  },
  translateError: (key: string) => `error:${key}`,
};

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => mockSettings,
}));

const mockGuard = jest.fn();

jest.mock('src/hooks/guard.hook', () => ({
  usePartnerOnboardingFeeGuard: () => mockGuard(),
}));

const mockLayoutOptions = jest.fn();

jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => mockLayoutOptions(options),
}));

jest.mock('src/hooks/onboarding-fee.hook', () => ({
  useOnboardingFee: () => ({
    setPartnerOnboardingFee: mockSetPartnerOnboardingFee,
    removePartnerOnboardingFee: mockRemovePartnerOnboardingFee,
  }),
}));

// The requests of the real overview and its real hook (capability tests) reach this mock.
const mockCall = jest.fn();

jest.mock('src/hooks/guarded-api.hook', () => ({
  useGuardedApi: () => ({ call: mockCall }),
}));

// The overview has its own test (partner-customer-overview.test.tsx); here it exposes what the screen hands it, so the
// wiring between a row and the dialogs is tested. The capability tests mount the real one.
let mockOverviewProps: any;
let mockRealOverview = false;
let mockHideRow = false;

jest.mock('src/components/partner/partner-customer-overview', () => {
  const actual = jest.requireActual('src/components/partner/partner-customer-overview');
  const { PartnerOnboardingFeeState } = jest.requireActual('src/hooks/partner-customer.hook');
  const customer = (address: string, amount?: number) => ({
    address,
    registered: '2026-12-01T10:00:00.000Z',
    onboardingFee: {
      state: amount == null ? PartnerOnboardingFeeState.NOT_ASSIGNED : PartnerOnboardingFeeState.ASSIGNED,
      amount,
      chargeCount: 0,
      charges: [],
    },
    transactionCount: 0,
    commissionEur: 0,
  });
  return {
    PartnerCustomerOverview: (props: any) => {
      mockOverviewProps = props;
      if (mockRealOverview) return <actual.PartnerCustomerOverview {...props} />;
      const { reloadKey, isSaving, onAssign, onRemove } = props;
      return (
        <div data-testid="overview" data-reload-key={reloadKey} data-saving={String(isSaving)}>
          <button type="button" onClick={() => onAssign(customer('0xlisted', 800))}>
            row assign
          </button>
          <button type="button" onClick={() => onAssign(customer('0xnew'))}>
            row assign new
          </button>
          {!mockHideRow && (
            <button type="button" onClick={() => onRemove('0xlisted')}>
              row remove
            </button>
          )}
        </div>
      );
    },
  };
});

jest.mock('src/util/utils', () => ({
  formatChf: (value: number) => value.toLocaleString('de-CH', { minimumFractionDigits: 0, maximumFractionDigits: 0 }),
  formatCurrency: (value: number) => value.toFixed(2),
  formatSwissDate: (value: string) => value,
}));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useRef } from 'react';
import { LayoutContextProvider } from 'src/contexts/layout.context';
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

// Same grouping as the mocked number formatter, so the expectation does not hard-code the separator.
function swiss(value: number): string {
  return value.toLocaleString('de-CH', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

const RANGE_SENTENCE = `Enter a whole CHF amount between ${swiss(1)} and ${swiss(1000000)}.`;
const INTRO = 'Enter the wallet address of your customer and the onboarding fee.';
const REFERRAL = 'The customer is attributed to your referral code.';

// The layout's portal roots, kept across renders like the layout keeps them.
function Screen(): JSX.Element {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const modalRootRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  return (
    <>
      <div ref={rootRef} />
      <div ref={modalRootRef} />
      <LayoutContextProvider modalRootRef={modalRootRef} scrollRef={scrollRef} rootRef={rootRef}>
        <PartnerOnboardingFeeScreen />
      </LayoutContextProvider>
    </>
  );
}

function renderScreen(): ReturnType<typeof render> {
  return render(<Screen />);
}

function dialog(name: string): HTMLElement {
  return screen.getByRole('dialog', { name });
}

function assignDialog(): HTMLElement {
  return dialog('Assign onboarding fee');
}

function removeDialog(): HTMLElement {
  return dialog('Remove onboarding fee');
}

function field(container: HTMLElement, label: string): HTMLInputElement {
  return within(container).getByLabelText(label) as HTMLInputElement;
}

function type(input: HTMLInputElement, value: string, blur = true): void {
  fireEvent.change(input, { target: { value } });
  if (blur) fireEvent.blur(input);
}

function fillAssign(address: string, amount: string): void {
  type(field(assignDialog(), 'Customer address'), address);
  type(field(assignDialog(), 'Onboarding fee (CHF)'), amount);
}

// The address of a listed customer in the assign dialog: text named by its label, no field.
function listedAddress(): HTMLElement {
  const address = within(assignDialog()).getByLabelText('Customer address');
  expect(address.tagName).toBe('DD');
  return address;
}

function submitButton(container: HTMLElement, name: string): HTMLButtonElement {
  return within(container).getByRole('button', { name }) as HTMLButtonElement;
}

function notice(): HTMLElement {
  return screen.getByRole('status');
}

const PARTNER_CAPABILITIES = {
  canManagePartnerOnboardingFee: true,
  partnerOnboardingFeeAttributesToCaller: true,
  canViewPartnerCustomerOverview: true,
};

describe('PartnerOnboardingFeeScreen', () => {
  beforeEach(() => {
    mockUser = { capabilities: PARTNER_CAPABILITIES };
    mockSession = { role: 'VipPartner' };
    mockGuard.mockReset();
    mockLayoutOptions.mockReset();
    mockSetPartnerOnboardingFee.mockReset();
    mockRemovePartnerOnboardingFee.mockReset();
    mockCall.mockReset();
    mockRealOverview = false;
    mockHideRow = false;
    mockOverviewProps = undefined;
  });

  it('guards the route and uses the wide layout with the title of the page', () => {
    renderScreen();

    expect(mockGuard).toHaveBeenCalled();
    expect(mockLayoutOptions).toHaveBeenCalledWith({ title: 'Onboarding fee', noMaxWidth: true, textStart: true });
  });

  it('tells a caller the API attributes to its referral code, in the intro and in the assign dialog', () => {
    renderScreen();

    expect(screen.getByText(`${INTRO} ${REFERRAL}`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Assign by address' }));
    expect(within(assignDialog()).getByText(REFERRAL)).toBeInTheDocument();
  });

  it('leaves the referral sentence out where the API does not attribute the customer to the caller', () => {
    mockUser = { capabilities: { ...PARTNER_CAPABILITIES, partnerOnboardingFeeAttributesToCaller: false } };

    renderScreen();

    expect(screen.getByText(INTRO)).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(REFERRAL))).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Assign by address' }));
    expect(within(assignDialog()).queryByText(REFERRAL)).toBeNull();
  });

  // Whether the overview is shown is the API's decision (canViewPartnerCustomerOverview); the screen compares no role
  // and reads no switch of its own.
  describe('capability canViewPartnerCustomerOverview', () => {
    const urls = (): string[] => mockCall.mock.calls.map(([request]) => request.url);

    beforeEach(() => {
      // The real overview and hook; their answers stay pending, so only the requests sent are checked.
      mockRealOverview = true;
      mockCall.mockReturnValue(new Promise(() => undefined));
    });

    it('shows the customer overview at the centre and the actions by address beside it when the API grants it', () => {
      renderScreen();

      expect(screen.getByTestId('partner-customer-overview')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Your customers' })).toBeInTheDocument();
      expect(urls()).toEqual(['partner/customers?skip=0&take=20', 'partner/commission']);
      expect(screen.getByRole('button', { name: 'Assign by address' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Remove by address' })).toBeEnabled();
      expect(screen.queryByRole('heading', { name: 'Manage by wallet address' })).toBeNull();
    });

    it.each([
      ['denies it', { ...PARTNER_CAPABILITIES, canViewPartnerCustomerOverview: false }],
      ['leaves it out', { canManagePartnerOnboardingFee: true, partnerOnboardingFeeAttributesToCaller: true }],
      ['sends it as no boolean', { ...PARTNER_CAPABILITIES, canViewPartnerCustomerOverview: 'true' }],
    ])('requests no customer data and offers the actions by address when the API %s', (_case, capabilities) => {
      mockUser = { capabilities };

      renderScreen();

      expect(screen.queryByTestId('partner-customer-overview')).toBeNull();
      expect(screen.queryByText('Your customers')).toBeNull();
      expect(mockCall).not.toHaveBeenCalled();
      const manual = screen.getByRole('region', { name: 'Manage by wallet address' });
      expect(within(manual).getByRole('button', { name: 'Assign by address' })).toBeEnabled();
      expect(within(manual).getByRole('button', { name: 'Remove by address' })).toBeEnabled();
    });

    it('shows a loading state and offers no action while the session has no user yet', () => {
      mockUser = undefined;

      const { rerender } = renderScreen();

      expect(screen.queryByTestId('partner-customer-overview')).toBeNull();
      expect(screen.queryByRole('region', { name: 'Manage by wallet address' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Assign by address' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Remove by address' })).toBeNull();
      expect(screen.getByText('Loading')).toBeInTheDocument();
      expect(mockCall).not.toHaveBeenCalled();

      // The user arrives: the branch the API grants replaces the loading state.
      mockUser = { capabilities: PARTNER_CAPABILITIES };
      rerender(<Screen />);
      expect(screen.queryByText('Loading')).toBeNull();
      expect(screen.getByTestId('partner-customer-overview')).toBeInTheDocument();
    });
  });

  // Customer names are shown to exactly the VipPartner role. The dashboard itself stays the API's decision: a staff
  // role or the legacy Partner the API grants the capabilities keeps the overview, without names.
  describe('customer names for the VipPartner role', () => {
    it('lets the overview show names for a VipPartner session', () => {
      renderScreen();

      expect(mockOverviewProps.showCustomerNames).toBe(true);
    });

    it.each([
      ['the legacy Partner', { role: 'Partner' }],
      ['VIP', { role: 'VIP' }],
      ['an Admin', { role: 'Admin' }],
      ['a SuperAdmin', { role: 'SuperAdmin' }],
      ['a role in another case', { role: 'vippartner' }],
      ['a session without a role', {}],
      ['no session', undefined],
    ])('keeps the overview but shows no names for %s', (_label, session) => {
      mockSession = session;

      renderScreen();

      expect(screen.getByTestId('overview')).toBeInTheDocument();
      expect(mockOverviewProps.showCustomerNames).toBe(false);
    });

    it('follows a switch of the session at once, in both directions', () => {
      const { rerender } = renderScreen();
      expect(mockOverviewProps.showCustomerNames).toBe(true);

      mockSession = { role: 'Admin' };
      rerender(<Screen />);
      expect(mockOverviewProps.showCustomerNames).toBe(false);

      mockSession = { role: 'VipPartner' };
      rerender(<Screen />);
      expect(mockOverviewProps.showCustomerNames).toBe(true);
    });
  });

  describe('without the customer overview', () => {
    beforeEach(() => {
      mockUser = { capabilities: { ...PARTNER_CAPABILITIES, canViewPartnerCustomerOverview: false } };
    });

    it('assigns a fee to a typed address, the way a customer the list does not show is assigned', async () => {
      mockSetPartnerOnboardingFee.mockResolvedValue(undefined);
      renderScreen();

      fireEvent.click(screen.getByRole('button', { name: 'Assign by address' }));
      fillAssign('  0xmanual  ', '400');
      fireEvent.click(submitButton(assignDialog(), 'Assign'));

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(mockSetPartnerOnboardingFee).toHaveBeenCalledWith({ address: '0xmanual', amount: 400 });
      expect(notice()).toHaveTextContent('Onboarding fee of CHF 400 assigned to 0xmanual.');
    });

    it('removes the fee of a typed address after the confirmation', async () => {
      mockRemovePartnerOnboardingFee.mockResolvedValue(undefined);
      renderScreen();

      fireEvent.click(screen.getByRole('button', { name: 'Remove by address' }));
      type(field(removeDialog(), 'Customer address'), ' 0xmanual ');
      fireEvent.click(submitButton(removeDialog(), 'Continue'));
      expect(within(removeDialog()).getByText('Remove the onboarding fee of 0xmanual?')).toBeInTheDocument();
      expect(mockRemovePartnerOnboardingFee).not.toHaveBeenCalled();

      fireEvent.click(submitButton(removeDialog(), 'Remove'));

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(mockRemovePartnerOnboardingFee).toHaveBeenCalledWith('0xmanual');
      expect(notice()).toHaveTextContent('Onboarding fee of 0xmanual removed.');
    });
  });

  describe('the assign dialog', () => {
    it('opens for a listed customer with its address and its fee, and with the focus on the amount', () => {
      renderScreen();

      fireEvent.click(screen.getByRole('button', { name: 'row assign' }));

      // The address of a listed customer is shown in full under its label and cannot be edited: one field only.
      expect(listedAddress()).toHaveTextContent(/^0xlisted$/);
      expect(within(assignDialog()).getAllByRole('textbox')).toHaveLength(1);
      expect(field(assignDialog(), 'Onboarding fee (CHF)')).toHaveValue('800');
      expect(field(assignDialog(), 'Onboarding fee (CHF)')).toHaveFocus();
      expect(submitButton(assignDialog(), 'Assign')).toBeEnabled();
    });

    it('opens for a listed customer without a fee with an empty amount', () => {
      renderScreen();

      fireEvent.click(screen.getByRole('button', { name: 'row assign new' }));

      expect(listedAddress()).toHaveTextContent(/^0xnew$/);
      expect(field(assignDialog(), 'Onboarding fee (CHF)')).toHaveValue('');
      expect(submitButton(assignDialog(), 'Assign')).toBeDisabled();
    });

    it('opens by address with empty fields, the focus on the address and one amount field without presets', () => {
      renderScreen();

      fireEvent.click(screen.getByRole('button', { name: 'Assign by address' }));

      const address = field(assignDialog(), 'Customer address');
      const amount = field(assignDialog(), 'Onboarding fee (CHF)');
      expect(address).toHaveValue('');
      expect(address).toHaveFocus();
      // 16px on a phone, so the browser does not zoom into the focused field; smaller only from the md breakpoint.
      expect(address.className).toMatch(/\btext-base\b/);
      expect(address.className).not.toMatch(/(^|\s)text-sm\b/);
      expect(address.className).toMatch(/\bmd:text-sm\b/);
      expect(amount).toHaveValue('');
      // A text field: a number field would drop a partly typed value before its rule judged it.
      expect(amount).toHaveAttribute('type', 'text');
      expect(amount).toHaveAttribute('inputmode', 'numeric');
      expect(within(assignDialog()).getAllByRole('textbox')).toHaveLength(2);
      expect(
        within(assignDialog())
          .getAllByRole('button')
          .map((button) => button.textContent),
      ).toEqual(['', 'Assign']);
      // The range is named before anything is typed.
      expect(within(assignDialog()).getByText(RANGE_SENTENCE)).toBeInTheDocument();
      expect(submitButton(assignDialog(), 'Assign')).toBeDisabled();
    });

    it('names a missing address and a missing or invalid amount once a field is left, and keeps Assign disabled', () => {
      renderScreen();
      fireEvent.click(screen.getByRole('button', { name: 'Assign by address' }));
      const address = field(assignDialog(), 'Customer address');
      const amount = field(assignDialog(), 'Onboarding fee (CHF)');

      // Typing alone shows no error yet.
      type(address, '   ', false);
      expect(address).toHaveAttribute('aria-invalid', 'false');
      fireEvent.blur(address);
      expect(address).toHaveAttribute('aria-invalid', 'true');
      expect(address).toHaveAccessibleDescription('error:required');

      fireEvent.blur(amount);
      expect(amount).toHaveAttribute('aria-invalid', 'true');
      expect(amount).toHaveAccessibleDescription('error:required');

      for (const invalid of ['0', '1000001', '1.5', '-3', '1e3', "1'0000"]) {
        type(amount, invalid);
        expect(amount).toHaveAccessibleDescription(RANGE_SENTENCE);
        expect(amount).toHaveAttribute('aria-invalid', 'true');
      }
      expect(submitButton(assignDialog(), 'Assign')).toBeDisabled();

      type(address, '0xcustomer');
      expect(address).toHaveAttribute('aria-invalid', 'false');
      expect(address).not.toHaveAttribute('aria-describedby');
      type(amount, '1’000’000');
      expect(amount).toHaveAttribute('aria-invalid', 'false');
      expect(submitButton(assignDialog(), 'Assign')).toBeEnabled();
    });

    it('sends nothing on Enter while a field is invalid and shows what is missing', () => {
      renderScreen();
      fireEvent.click(screen.getByRole('button', { name: 'Assign by address' }));

      fireEvent.submit(field(assignDialog(), 'Customer address'));

      expect(mockSetPartnerOnboardingFee).not.toHaveBeenCalled();
      expect(field(assignDialog(), 'Customer address')).toHaveAttribute('aria-invalid', 'true');
      expect(field(assignDialog(), 'Onboarding fee (CHF)')).toHaveAttribute('aria-invalid', 'true');

      // A valid address alone is not enough either.
      type(field(assignDialog(), 'Customer address'), '0xcustomer');
      fireEvent.submit(field(assignDialog(), 'Customer address'));
      expect(mockSetPartnerOnboardingFee).not.toHaveBeenCalled();
    });

    it('assigns on Enter once both fields are valid, closes, names the result, reloads the overview and focuses the notice', async () => {
      mockSetPartnerOnboardingFee.mockResolvedValue(undefined);
      renderScreen();
      expect(mockOverviewProps.reloadKey).toBe(0);

      fireEvent.click(screen.getByRole('button', { name: 'Assign by address' }));
      fillAssign('0xcustomer', '14000');
      fireEvent.submit(field(assignDialog(), 'Onboarding fee (CHF)'));

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(mockSetPartnerOnboardingFee).toHaveBeenCalledTimes(1);
      expect(mockSetPartnerOnboardingFee).toHaveBeenCalledWith({ address: '0xcustomer', amount: 14000 });
      expect(notice()).toHaveTextContent(`Onboarding fee of CHF ${swiss(14000)} assigned to 0xcustomer.`);
      expect(notice()).toHaveFocus();
      expect(mockOverviewProps.reloadKey).toBe(1);
    });

    it('changes the fee of a listed customer to the amount typed over the one it had', async () => {
      mockSetPartnerOnboardingFee.mockResolvedValue(undefined);
      renderScreen();

      fireEvent.click(screen.getByRole('button', { name: 'row assign' }));
      type(field(assignDialog(), 'Onboarding fee (CHF)'), '900');
      fireEvent.click(submitButton(assignDialog(), 'Assign'));

      await waitFor(() =>
        expect(mockSetPartnerOnboardingFee).toHaveBeenCalledWith({ address: '0xlisted', amount: 900 }),
      );
    });

    it('cannot be left while the request runs and sends a second submit nowhere', async () => {
      const save = createDeferred<void>();
      mockSetPartnerOnboardingFee.mockReturnValue(save.promise);
      renderScreen();
      fireEvent.click(screen.getByRole('button', { name: 'row assign' }));
      const form = field(assignDialog(), 'Onboarding fee (CHF)').closest('form') as HTMLFormElement;

      // Two submits in the same tick, before the screen renders the saving state.
      act(() => {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      expect(mockSetPartnerOnboardingFee).toHaveBeenCalledTimes(1);

      const button = submitButton(assignDialog(), 'Assigning…');
      expect(button).toBeDisabled();
      expect(field(assignDialog(), 'Onboarding fee (CHF)')).toBeDisabled();
      expect(screen.getByTestId('modal-close')).toBeDisabled();
      expect(screen.getByTestId('overview')).toHaveAttribute('data-saving', 'true');
      expect(screen.getByRole('button', { name: 'Assign by address' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Remove by address' })).toBeDisabled();

      // Neither Escape nor another submit gets through meanwhile.
      fireEvent.keyDown(document, { key: 'Escape' });
      fireEvent.submit(form);
      expect(assignDialog()).toBeInTheDocument();
      expect(mockSetPartnerOnboardingFee).toHaveBeenCalledTimes(1);

      await act(async () => {
        save.resolve();
      });
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it.each([
      ['the API message', { statusCode: 409, message: 'Address already attributed' }, 'Address already attributed'],
      [
        'the translated sentence of the switched-off API',
        { statusCode: 404, message: 'Not Found' },
        API_OFF_TRANSLATED,
      ],
      ['its own sentence for an error without a message', { statusCode: 500 }, 'Failed to assign the onboarding fee'],
    ])('keeps the dialog open with the fields and shows %s when the API refuses', async (_case, error, message) => {
      mockSetPartnerOnboardingFee.mockRejectedValue(error);
      renderScreen();

      fireEvent.click(screen.getByRole('button', { name: 'Assign by address' }));
      fillAssign('0xcustomer', '400');
      fireEvent.click(submitButton(assignDialog(), 'Assign'));

      expect(await within(assignDialog()).findByRole('alert')).toHaveTextContent(message);
      expect(field(assignDialog(), 'Customer address')).toHaveValue('0xcustomer');
      expect(field(assignDialog(), 'Onboarding fee (CHF)')).toHaveValue('400');
      expect(submitButton(assignDialog(), 'Assign')).toBeEnabled();
      expect(notice()).toHaveTextContent('');
      expect(mockOverviewProps.reloadKey).toBe(0);
    });

    it('starts fresh when it is opened again, without the earlier fields or error', async () => {
      mockSetPartnerOnboardingFee.mockRejectedValue({ statusCode: 500, message: 'Refused' });
      renderScreen();

      fireEvent.click(screen.getByRole('button', { name: 'Assign by address' }));
      fillAssign('0xcustomer', '400');
      fireEvent.click(submitButton(assignDialog(), 'Assign'));
      expect(await within(assignDialog()).findByRole('alert')).toHaveTextContent('Refused');
      fireEvent.click(screen.getByTestId('modal-close'));
      expect(screen.queryByRole('dialog')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Assign by address' }));
      expect(field(assignDialog(), 'Customer address')).toHaveValue('');
      expect(field(assignDialog(), 'Onboarding fee (CHF)')).toHaveValue('');
      expect(within(assignDialog()).queryByRole('alert')).toBeNull();
    });
  });

  describe('the removal', () => {
    it('asks for a listed customer at once, with Cancel focused, and Cancel sends nothing', () => {
      renderScreen();
      const trigger = screen.getByRole('button', { name: 'row remove' });
      trigger.focus();

      fireEvent.click(trigger);

      expect(within(removeDialog()).getByText('Remove the onboarding fee of 0xlisted?')).toBeInTheDocument();
      expect(
        within(removeDialog()).getByText('Only the fee is removed. The attribution to a referral code stays.'),
      ).toBeInTheDocument();
      expect(within(removeDialog()).queryByRole('textbox')).toBeNull();
      expect(submitButton(removeDialog(), 'Cancel')).toHaveFocus();
      // No form: Enter in the question sends nothing by itself.
      expect(removeDialog().querySelector('form')).toBeNull();

      fireEvent.click(submitButton(removeDialog(), 'Cancel'));

      expect(screen.queryByRole('dialog')).toBeNull();
      expect(mockRemovePartnerOnboardingFee).not.toHaveBeenCalled();
      // The focus returns to the row's button.
      expect(trigger).toHaveFocus();
    });

    it('removes the fee of a listed customer after the confirmation and reloads the overview', async () => {
      mockRemovePartnerOnboardingFee.mockResolvedValue(undefined);
      renderScreen();

      fireEvent.click(screen.getByRole('button', { name: 'row remove' }));
      fireEvent.click(submitButton(removeDialog(), 'Remove'));

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(mockRemovePartnerOnboardingFee).toHaveBeenCalledWith('0xlisted');
      expect(notice()).toHaveTextContent('Onboarding fee of 0xlisted removed.');
      expect(notice()).toHaveFocus();
      expect(mockOverviewProps.reloadKey).toBe(1);
    });

    it('asks by address for the address first, and Enter only leads to the question', () => {
      renderScreen();

      fireEvent.click(screen.getByRole('button', { name: 'Remove by address' }));
      const address = field(removeDialog(), 'Customer address');
      expect(address).toHaveFocus();
      expect(submitButton(removeDialog(), 'Continue')).toBeDisabled();

      fireEvent.submit(address);
      expect(address).toHaveAttribute('aria-invalid', 'true');
      expect(address).toHaveAccessibleDescription('error:required');

      type(address, '0xtyped', false);
      expect(address).toHaveAttribute('aria-invalid', 'false');
      fireEvent.submit(address);

      expect(within(removeDialog()).getByText('Remove the onboarding fee of 0xtyped?')).toBeInTheDocument();
      expect(submitButton(removeDialog(), 'Cancel')).toHaveFocus();
      expect(mockRemovePartnerOnboardingFee).not.toHaveBeenCalled();
    });

    it('names a missing address once the field is left', () => {
      renderScreen();

      fireEvent.click(screen.getByRole('button', { name: 'Remove by address' }));
      const address = field(removeDialog(), 'Customer address');
      fireEvent.blur(address);

      expect(address).toHaveAttribute('aria-invalid', 'true');
    });

    it('cannot be left while the request runs', async () => {
      const removal = createDeferred<void>();
      mockRemovePartnerOnboardingFee.mockReturnValue(removal.promise);
      renderScreen();

      fireEvent.click(screen.getByRole('button', { name: 'row remove' }));
      fireEvent.click(submitButton(removeDialog(), 'Remove'));

      expect(submitButton(removeDialog(), 'Removing…')).toBeDisabled();
      expect(submitButton(removeDialog(), 'Cancel')).toBeDisabled();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(removeDialog()).toBeInTheDocument();

      await act(async () => {
        removal.resolve();
      });
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it.each([
      ['the API message', { statusCode: 404, message: 'Address not found' }, 'Address not found'],
      ['the translated sentence of the switched-off API', { statusCode: 404 }, API_OFF_TRANSLATED],
      ['its own sentence for an error without a message', null, 'Failed to remove the onboarding fee'],
    ])('keeps the question open and shows %s when the API refuses', async (_case, error, message) => {
      mockRemovePartnerOnboardingFee.mockRejectedValue(error);
      renderScreen();

      fireEvent.click(screen.getByRole('button', { name: 'row remove' }));
      fireEvent.click(submitButton(removeDialog(), 'Remove'));

      expect(await within(removeDialog()).findByRole('alert')).toHaveTextContent(message);
      expect(submitButton(removeDialog(), 'Remove')).toBeEnabled();
      expect(mockOverviewProps.reloadKey).toBe(0);
    });
  });

  describe('the focus and the notice', () => {
    it('returns the focus to the notice when the control that opened a dialog is gone', () => {
      const { rerender } = renderScreen();
      const trigger = screen.getByRole('button', { name: 'row remove' });
      trigger.focus();
      fireEvent.click(trigger);

      mockHideRow = true;
      rerender(<Screen />);
      fireEvent.keyDown(document, { key: 'Escape' });

      expect(screen.queryByRole('dialog')).toBeNull();
      expect(notice()).toHaveFocus();
    });

    it('returns the focus to the notice when no control had it', () => {
      renderScreen();

      // A click that does not move the focus, as on Safari.
      fireEvent.click(screen.getByRole('button', { name: 'Assign by address' }));
      fireEvent.keyDown(document, { key: 'Escape' });

      expect(screen.queryByRole('dialog')).toBeNull();
      expect(notice()).toHaveFocus();
    });

    it('hides the notice on request and when the next dialog opens', async () => {
      mockSetPartnerOnboardingFee.mockResolvedValue(undefined);
      renderScreen();

      const assignOnce = async (): Promise<void> => {
        fireEvent.click(screen.getByRole('button', { name: 'row assign' }));
        fireEvent.click(submitButton(assignDialog(), 'Assign'));
        await waitFor(() => expect(notice()).toHaveTextContent('assigned to 0xlisted'));
      };

      await assignOnce();
      fireEvent.click(within(notice()).getByRole('button', { name: 'Dismiss' }));
      expect(notice()).toHaveTextContent('');

      await assignOnce();
      fireEvent.click(screen.getByRole('button', { name: 'row remove' }));
      expect(notice()).toHaveTextContent('');
    });
  });

  describe('a screen that is gone', () => {
    it.each([
      ['an assignment', 'resolve'],
      ['a failed assignment', 'reject'],
    ])('changes nothing when %s answers after the screen is gone', async (_case, outcome) => {
      const save = createDeferred<void>();
      mockSetPartnerOnboardingFee.mockReturnValue(save.promise);
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);

      const { unmount } = renderScreen();
      fireEvent.click(screen.getByRole('button', { name: 'row assign' }));
      fireEvent.click(submitButton(assignDialog(), 'Assign'));
      unmount();

      await act(async () => {
        if (outcome === 'resolve') save.resolve();
        else save.reject({ statusCode: 500, message: 'Late' });
      });

      expect(consoleError).not.toHaveBeenCalled();
      consoleError.mockRestore();
    });
  });
});
