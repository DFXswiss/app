// The buy page in the app's own design (src/screens/buy-page.screen.tsx, src/components/buy): which look it picks, what
// stands on it in each state, its one main action, its names and the order of the keyboard. What the page does is in
// src/hooks/buy-page.hook.ts, which the tests of buy.screen.tsx run.
const mockCopy = jest.fn();
const mockNavigate = jest.fn();
const mockLogout = jest.fn();
const mockStartKyc = jest.fn();
const mockStartStep = jest.fn();
const mockInvoiceFor = jest.fn();
const mockClose = jest.fn();
const mockTradeClick = jest.fn();
const mockLayoutOptions = jest.fn();
let mockWalletDesign = true;
let mockState: Record<string, unknown> = {};
let mockMail: Record<string, unknown> = {};
let mockUser: Record<string, unknown> | undefined;
let mockCanRequestLimit = false;
let mockSimulate: jest.Mock | undefined;

jest.mock('copy-to-clipboard', () => (text: string) => mockCopy(text));
jest.mock('@dfx.swiss/react', () => ({
  ...jest.requireActual('@dfx.swiss/react'),
  useSessionContext: () => ({ logout: mockLogout }),
  useUserContext: () => ({ user: { kyc: { dataComplete: true } } }),
  useApiSession: () => ({ session: { account: 1, user: 2 } }),
  useBuy: () => ({ invoiceFor: mockInvoiceFor }),
  useFiat: () => ({ toDescription: ({ name }: { name: string }) => `Money ${name}` }),
}));
jest.mock('@dfx.swiss/react-components', () => ({ DfxAssetIcon: () => null }));
jest.mock('../screens/buy.screen', () => ({ __esModule: true, default: () => <p>the earlier look</p> }));
jest.mock('../contexts/wallet-design.context', () => ({ useWalletDesign: () => mockWalletDesign }));
jest.mock('../contexts/window.context', () => ({ useWindowContext: () => ({ width: 1280 }) }));
jest.mock('../contexts/app-handling.context', () => ({
  CloseType: { BUY: 'buy' },
  useAppHandlingContext: () => ({ closeServices: mockClose }),
}));
jest.mock('../contexts/settings.context', () => {
  const fill = (key: string, values: Record<string, string> = {}) =>
    Object.entries(values).reduce((text, [name, value]) => text.replace(`{{${name}}}`, value), key);
  const settings = {
    translate: (_namespace: string, key: string, values?: Record<string, string>) => fill(key, values),
    translateError: (key: string) => key,
  };
  return { useSettingsContext: () => settings };
});
jest.mock('../hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => mockLayoutOptions(options),
}));
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('../hooks/report-displayed-error.hook', () => ({ useReportDisplayedError: () => undefined }));
jest.mock('../hooks/customer-user.hook', () => ({ useCustomerUser: () => ({ user: mockUser, isSettled: true }) }));
jest.mock('../hooks/kyc-helper.hook', () => ({
  useKycHelper: () => ({
    start: mockStartKyc,
    startStep: mockStartStep,
    limit: '1000 CHF',
    defaultLimit: 1000,
    limitToString: String,
    canRequestLimitIncrease: mockCanRequestLimit,
  }),
}));
jest.mock('../hooks/trade-navigation.hook', () => ({
  useTradeNavigation: () => ({ href: (path: string) => path, onClick: mockTradeClick }),
}));
jest.mock('../hooks/simulate-payment.hook', () => ({
  ...jest.requireActual('../hooks/simulate-payment.hook'),
  useSimulatedPayment: () => mockSimulate,
}));
jest.mock('../hooks/mail-edit.hook', () => {
  const { useForm } = jest.requireActual('react-hook-form');
  return {
    useMailEdit: (onSubmit: (mail?: string) => void) => {
      const { control, handleSubmit } = useForm({ defaultValues: { email: '' } });
      return {
        control,
        rules: {},
        onEnter: handleSubmit(({ email }: { email: string }) => onSubmit(email)),
        ...mockMail,
      };
    },
  };
});
jest.mock('../hooks/buy-page.hook', () => {
  const { useForm } = jest.requireActual('react-hook-form');
  return {
    Side: { SPEND: 'SPEND', GET: 'GET' },
    useBuyPage: () => {
      const { control, watch } = useForm({
        defaultValues: {
          amount: '200',
          targetAmount: '0.05',
          currency: mockState.selectedCurrency,
          asset: mockState.selectedAsset,
          address: mockState.selectedAddress,
        },
      });
      return {
        title: 'Buy',
        control,
        rules: {},
        handleFormSubmit: (event: { preventDefault: () => void }) => event.preventDefault(),
        ...mockState,
        selectedCurrency: watch('currency'),
        selectedAsset: watch('asset'),
      };
    },
  };
});

import { Blockchain, TransactionError } from '@dfx.swiss/react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { Suspense } from 'react';
import { MemoryRouter } from 'react-router-dom';
import BuyPageScreen from '../screens/buy-page.screen';
import { SESSION_EXPIRED_ERROR } from '../util/session-expired';

const CHF = { name: 'CHF' };
const EUR = { name: 'EUR' };
const ETH = { name: 'ETH', uniqueName: 'Ethereum/ETH', description: 'Ether', blockchain: Blockchain.ETHEREUM };
const WBTC = { name: 'WBTC', uniqueName: 'Ethereum/WBTC', description: 'Bitcoin', blockchain: Blockchain.ETHEREUM };
const ADDRESS = {
  address: '0x1111111111111111111111111111111111111111',
  label: 'Ethereum',
  chain: Blockchain.ETHEREUM,
};
const OTHER = { address: 'Switch address', label: 'Login with a different address' };
const IBAN = 'CH9300762011623852957';
const COLLECTION = { iban: 'DE89370400440532013000', bic: 'COBADEFF', bank: 'Synthetic Bank', sepaInstant: false };
const FEES = { dfx: 2, rate: 0.01, min: 0, platform: 0, bank: 3, network: 1, total: 6 };
const CONFIRM = 'Click here once you have issued the transfer';

const offer = (more: Record<string, unknown> = {}) => ({
  id: 7,
  amount: 200,
  currency: CHF,
  asset: ETH,
  estimatedAmount: 0.05,
  rate: 4000,
  iban: IBAN,
  bic: 'KRCHCH22',
  bank: 'Synthetic Bank',
  sepaInstant: true,
  remittanceInfo: 'AAAA-BBBB-CCCC',
  name: 'Synthetic AG',
  street: 'Main Street',
  number: '1',
  zip: '8000',
  city: 'Zurich',
  country: 'Switzerland',
  paymentRequest: 'synthetic-payment-request',
  ...more,
});

const ready = (more: Record<string, unknown> = {}) => ({
  availableCurrencies: [CHF, EUR],
  availableAssets: [ETH, WBTC],
  addressItems: [ADDRESS, OTHER],
  selectedCurrency: CHF,
  selectedAsset: ETH,
  selectedAddress: ADDRESS,
  hasAuthenticatedCustomer: true,
  ...more,
});
const withOffer = (more: Record<string, unknown> = {}, info: Record<string, unknown> = {}) => {
  const paymentInfo = offer(info);
  return ready({
    paymentInfo,
    shownQuote: paymentInfo,
    disclosedQuote: { rate: 4000, currency: CHF, asset: ETH, fees: FEES },
    isQuoteFinal: true,
    showBank: false,
    onConfirm: jest.fn(),
    ...more,
  });
};

const show = (state: Record<string, unknown>) => {
  mockState = state;
  return render(
    <MemoryRouter initialEntries={['/buy']}>
      <Suspense fallback={null}>
        <BuyPageScreen />
      </Suspense>
    </MemoryRouter>,
  );
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const mainActions = () => Array.from(document.querySelectorAll('.ds-button-primary')).map((item) => item.textContent);

beforeEach(() => {
  jest.clearAllMocks();
  mockWalletDesign = true;
  mockUser = undefined;
  mockMail = {};
  mockCanRequestLimit = false;
  mockSimulate = undefined;
  mockClose.mockReturnValue(true);
});

describe('the look of the page', () => {
  it('is the earlier one where the app does not show its own design', async () => {
    mockWalletDesign = false;
    show(withOffer());
    expect(await screen.findByText('the earlier look')).toBeInTheDocument();
    expect(mockLayoutOptions).not.toHaveBeenCalled();
  });

  it('brings its own title, which the layout then leaves out', () => {
    show(withOffer());
    expect(screen.getByRole('heading', { level: 1, name: 'Buy' })).toBeInTheDocument();
    expect(mockLayoutOptions).toHaveBeenLastCalledWith({ title: 'Buy', hasPageHeading: true, noPadding: true });
  });

  it('links Buy, Sell and Swap and drops the entries when it is left', () => {
    show(withOffer());
    const tabs = within(screen.getByRole('navigation', { name: 'Buy, Sell, Swap' }));
    expect(tabs.getByRole('link', { name: 'Buy' })).toHaveAttribute('aria-current', 'page');
    fireEvent.click(tabs.getByRole('link', { name: 'Sell' }));
    expect(mockTradeClick).toHaveBeenCalledWith(expect.anything(), '/sell');
  });
});

describe('an offer', () => {
  it('has one main action, which confirms the transfer', () => {
    const state = withOffer();
    show(state);
    expect(mainActions()).toEqual([CONFIRM]);
    press(CONFIRM);
    expect(state.onConfirm).toHaveBeenCalledTimes(1);
  });

  it('waits with the confirmation for the exact price', () => {
    show(withOffer({ isQuoteFinal: false }));
    expect(button(CONFIRM)).toBeDisabled();
  });

  it('keeps the focus on the confirmation while it runs, and takes no second press', () => {
    const state = withOffer({ isConfirming: true });
    show(state);
    expect(button(CONFIRM)).toHaveAttribute('aria-busy', 'true');
    expect(button(CONFIRM)).toBeEnabled();
    press(CONFIRM);
    expect(state.onConfirm).not.toHaveBeenCalled();
  });

  it('names every copy button after its value and copies what the offer holds', () => {
    show(withOffer({ showBank: true }));
    const copied = screen.getAllByRole('button', { name: /^Copy / }).map((item) => {
      mockCopy.mockReset();
      fireEvent.click(item);
      return [item.getAttribute('aria-label'), mockCopy.mock.calls[0][0]];
    });
    expect(copied).toEqual([
      ['Copy Amount', '200'],
      ['Copy IBAN', IBAN],
      ['Copy BIC', 'KRCHCH22'],
      ['Copy Bank', 'Synthetic Bank'],
      ['Copy Remittance info', 'AAAA-BBBB-CCCC'],
      ['Copy Name', 'Synthetic AG'],
      ['Copy Address', 'Main Street 1'],
      ['Copy ZIP code', '8000'],
      ['Copy City', 'Zurich'],
      ['Copy Country', 'Switzerland'],
    ]);
  });

  it('leaves out what the address of the recipient does not have', () => {
    show(withOffer({}, { number: undefined, zip: undefined }));
    const recipient = screen.getByRole('list', { name: 'Recipient' });
    expect(recipient.textContent).not.toMatch(/undefined|null/);
    press('Copy Address');
    expect(mockCopy).toHaveBeenLastCalledWith('Main Street');
    expect(screen.queryByRole('button', { name: 'Copy ZIP code' })).not.toBeInTheDocument();
  });

  it('leads the keyboard from the top to the main action', () => {
    show(withOffer({}, { paymentRequest: undefined }));
    const stops = Array.from(document.querySelectorAll<HTMLElement>('a[href], button, input')).filter(
      (item) => item.tabIndex >= 0 && !item.matches(':disabled'),
    );
    const nameOf = (item: HTMLElement) =>
      item.getAttribute('aria-label') ??
      (item.getAttribute('aria-labelledby') && document.getElementById(item.getAttribute('aria-labelledby') ?? '')
        ? document.getElementById(item.getAttribute('aria-labelledby') ?? '')?.textContent
        : ((item as HTMLInputElement).labels?.[0]?.textContent ?? item.textContent));
    expect(stops.map(nameOf).map((name) => name?.trim())).toEqual([
      'Buy',
      'Sell',
      'Swap',
      'You spend',
      'CHF',
      'EUR',
      'You get about',
      'Asset',
      'Target address',
      expect.stringMatching(/^Exchange rate/),
      'Copy Amount',
      'Copy IBAN',
      'Copy BIC',
      'Copy Remittance info',
      'Copy Name',
      'Copy Address',
      'Copy ZIP code',
      'Copy City',
      'Copy Country',
      expect.stringMatching(/^Please note that by using this service/),
      CONFIRM,
    ]);
  });

  it('says that the IBAN is enough where there is no remittance info', () => {
    show(withOffer({}, { remittanceInfo: undefined }));
    expect(screen.getByText(/This IBAN is unique to this asset/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy Remittance info' })).not.toBeInTheDocument();
  });

  it('opens the rate and the fees', () => {
    show(withOffer());
    const row = button(/^Exchange rate/);
    expect(row).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByRole('term').map((term) => term.textContent)).toEqual([
      'DFX fee',
      'Platform fee',
      'Bank fee',
      'Network fee',
      'Total fee',
    ]);
    expect(screen.getByText(/Arbitrum \/ Optimism|as a Layer 2 solution/)).toBeInTheDocument();
  });

  it('has nothing to confirm for an account that is only provisionally approved', () => {
    show(withOffer({}, { provisionalApproval: true }));
    expect(screen.getByText(/only provisionally approved/)).toBeInTheDocument();
    expect(mainActions()).toEqual([]);
  });

  it('notes what the customer should know about the offer', () => {
    mockUser = { capabilities: { screeningNoticeRequired: true } };
    const onCreatePersonalIban = jest.fn();
    show(
      withOffer({
        showsFrickKycFallbackHint: true,
        showsPersonalIbanMismatch: true,
        personalIbanMismatch: 'No personal IBAN for this currency',
        offersPersonalIban: true,
        onCreatePersonalIban,
      }),
    );
    expect(screen.getByText(/^Note: Your account is not verified/)).toBeInTheDocument();
    expect(screen.getByText(/requires KYC level 50/)).toBeInTheDocument();
    expect(screen.getByText('No personal IBAN for this currency')).toBeInTheDocument();
    press('Generate personal IBAN');
    expect(onCreatePersonalIban).toHaveBeenCalledWith('CHF');
    expect(mainActions()).toEqual([CONFIRM]);
  });
});

describe('the bank details', () => {
  it('change to the collection account of the API and back, all of one account', () => {
    show(withOffer({}, { isPersonalIban: true, collectionAccount: COLLECTION }));
    const values = () => screen.getByRole('list', { name: 'Payment Information' }).textContent;
    expect(values()).toContain('KRCHCH22');
    press(/^Show collection IBAN/);
    expect(values()).toContain('COBADEFF');
    expect(values()).not.toContain('KRCHCH22');
    expect(screen.getByText(/^This is the collection account of DFX AG/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'QR Code' }));
    expect(screen.getByText(/^No QR code is available for the collection account/)).toBeInTheDocument();
  });

  it('show the code of the offer and its invoice, and what went wrong with that', async () => {
    mockInvoiceFor.mockRejectedValue({ message: 'Synthetic refusal' });
    jest.spyOn(window, 'open').mockReturnValue(null);
    show(withOffer());
    fireEvent.click(screen.getByRole('tab', { name: 'QR Code' }));
    expect(screen.getByText('GiroCode')).toBeInTheDocument();
    await act(async () => press('PDF Invoice'));
    expect(mockInvoiceFor).toHaveBeenCalledWith(7, false);
    expect(screen.getByText('Synthetic refusal')).toBeInTheDocument();
  });

  it('show a Swiss QR-bill as the picture it is', () => {
    show(withOffer({}, { paymentRequest: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' }));
    fireEvent.click(screen.getByRole('tab', { name: 'QR Code' }));
    expect(screen.getByRole('img', { name: 'Swiss QR Bill' })).toBeInTheDocument();
    expect(screen.getByText('QR-bill')).toBeInTheDocument();
    // one such element would turn the app bar light on a dark page (src/styles/dark-mode.css)
    expect(document.querySelector("[data-dfx-theme='light']")).toBeNull();
  });
});

describe('the form', () => {
  it.each([
    ['no choice for one currency', [CHF], []],
    ['segments for a few', [CHF, EUR], ['radiogroup']],
    ['a list for many', [CHF, EUR, { name: 'USD' }, { name: 'GBP' }, { name: 'AED' }], ['combobox']],
  ])('shows %s', (_name, availableCurrencies, roles) => {
    show(withOffer({ availableCurrencies }));
    const shown = ['radiogroup', 'combobox'].filter((role) => screen.queryByRole(role, { name: 'Currency' }));
    expect(shown).toEqual(roles);
  });

  it('changes the currency, and the unit of the amount with it', () => {
    show(withOffer());
    fireEvent.click(screen.getByRole('radio', { name: 'EUR' }));
    expect(screen.getByRole('radio', { name: 'EUR' })).toBeChecked();
    expect(screen.getAllByText('EUR')).toHaveLength(2);
  });

  it('changes the currency and the asset in their lists', () => {
    const many = [CHF, EUR, { name: 'USD' }, { name: 'GBP' }, { name: 'AED' }];
    show(withOffer({ availableCurrencies: many }));
    for (const [list, entry] of [
      ['Currency', /^USD/],
      ['Asset', /^WBTC/],
    ] as const) {
      fireEvent.click(screen.getByRole('combobox', { name: list }));
      fireEvent.click(screen.getByRole('option', { name: entry }));
      expect(screen.getByRole('combobox', { name: list })).toHaveTextContent(entry);
    }
  });

  it('shows an address that is fixed in full, and no choice', () => {
    show(withOffer({ hideTargetSelection: true }));
    expect(screen.getByTestId('receiving-address')).toHaveTextContent(ADDRESS.address);
    expect(screen.queryByRole('combobox', { name: 'Target address' })).not.toBeInTheDocument();
  });

  it('offers another address at the end of the list of addresses', () => {
    show(withOffer());
    fireEvent.click(screen.getByRole('combobox', { name: 'Target address' }));
    expect(screen.getAllByRole('option')).toHaveLength(1);
    press(OTHER.label);
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
  });

  it('names an amount outside the limits at its field, and shows no offer', () => {
    show(withOffer({ customAmountError: 'Entered amount is below minimum deposit of 10 CHF' }));
    const amount = screen.getByRole('spinbutton', { name: 'You spend' });
    expect(amount).toBeInvalid();
    expect(amount).toHaveAccessibleDescription(/below minimum deposit/);
    expect(mainActions()).toEqual([]);
  });

  it('waits with the other amount while the offer loads', () => {
    show(ready({ isLoading: 'GET' }));
    expect(screen.getByRole('spinbutton', { name: 'You get about' })).toBeDisabled();
    expect(screen.getByText('Loading offer')).toBeInTheDocument();
    expect(mainActions()).toEqual([]);
  });

  it('says that the fees follow with the offer', () => {
    show(ready());
    press(/^Exchange rate/);
    expect(screen.getByText('Fees are shown as soon as an offer is available.')).toBeInTheDocument();
  });

  it('is a wait until the currencies and assets are known', () => {
    show({ ...ready(), availableCurrencies: undefined });
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
  });
});

describe('what stands in the way of an offer', () => {
  it.each([
    [TransactionError.KYC_REQUIRED, 'Complete KYC', () => expect(mockStartKyc).toHaveBeenCalled()],
    [
      TransactionError.VIDEO_IDENT_REQUIRED,
      'Start video identification',
      () => expect(mockStartStep).toHaveBeenCalled(),
    ],
    [TransactionError.EMAIL_REQUIRED, 'Enter email', () => expect(mockStartStep).toHaveBeenCalled()],
    [
      TransactionError.KYC_DATA_REQUIRED,
      'Enter user data',
      () => expect(mockNavigate).toHaveBeenCalledWith('/profile', { setRedirect: true }),
    ],
  ])('%s: its step is the main action', (kycError, label, expectRun) => {
    show(ready({ kycError }));
    expect(mainActions()).toEqual([label]);
    press(label);
    expectRun();
  });

  it('a restriction that nothing lifts has no action', () => {
    show(ready({ kycError: TransactionError.NATIONALITY_NOT_ALLOWED }));
    expect(screen.getByText(/based on your nationality/)).toBeInTheDocument();
    expect(mainActions()).toEqual([]);
  });

  it('a customer who was verified before has a second way', () => {
    show(ready({ kycError: TransactionError.KYC_REQUIRED, canLinkVerifiedAccount: true }));
    press('I am already verified with DFX');
    expect(mockNavigate).toHaveBeenCalledWith('/link', { setRedirect: true });
    expect(mainActions()).toEqual(['Complete KYC']);
  });

  it('an error of the API can be tried again', () => {
    const onRetry = jest.fn();
    show(ready({ errorMessage: 'Synthetic error of the API', onRetry }));
    expect(screen.getByRole('alert')).toHaveTextContent('Synthetic error of the API');
    press('Retry');
    expect(onRetry).toHaveBeenCalled();
  });

  it('an expired login leads to the login', () => {
    show(ready({ errorMessage: SESSION_EXPIRED_ERROR }));
    press('Login');
    expect(mockLogout).toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('/login', { setRedirect: true });
  });

  it('a personal IBAN the account does not have leads to the one it has', () => {
    const onShowAvailableIban = jest.fn();
    show(ready({ errorMessage: 'Not available', isPersonalIbanUnavailable: true, onShowAvailableIban }));
    press('Show available IBAN');
    expect(onShowAvailableIban).toHaveBeenCalled();
    expect(button('Retry')).toBeInTheDocument();
  });

  it('a personal IBAN of an unknown bank can be left out', () => {
    const onIgnoreUnrecognizedIban = jest.fn();
    show(ready({ errorMessage: 'Unknown bank', isUnrecognizedBlocked: true, onIgnoreUnrecognizedIban }));
    press('Continue without personal IBAN');
    expect(onIgnoreUnrecognizedIban).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it.each([
    [false, 'No personal IBAN for this currency'],
    [true, /could not be verified for this offer/],
  ])('bank details without the personal IBAN wait for a yes (not verified: %s)', (failed, text) => {
    const onContinueWithoutPersonalIban = jest.fn();
    show(
      withOffer({
        needsPersonalIbanAcknowledgement: true,
        personalIbanProviderVerificationFailed: failed,
        personalIbanMismatch: 'No personal IBAN for this currency',
        onContinueWithoutPersonalIban,
      }),
    );
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByText('BIC')).not.toBeInTheDocument();
    expect(mainActions()).toEqual([]);
    press('Continue without personal IBAN');
    expect(onContinueWithoutPersonalIban).toHaveBeenCalled();
  });

  it('an asset DFX does not sell leads to its website', () => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null);
    show(withOffer({ isHiddenPrivateAsset: true, selectedAsset: { ...ETH, name: 'EDLC' } }));
    expect(mainActions()).toEqual(['Open website']);
    press('Open website');
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/^https:/), '_self');
    expect(button('Open website')).toHaveAttribute('aria-busy', 'true');
  });
});

describe('after the form', () => {
  it('asks before the asset goes to another address', () => {
    const onAddressSwitch = jest.fn();
    const onCloseSwitchScreen = jest.fn();
    show(ready({ showsSwitchScreen: true, onAddressSwitch, onCloseSwitchScreen }));
    expect(mainActions()).toEqual(['Yes']);
    press('Yes');
    press('No');
    expect(onAddressSwitch).toHaveBeenCalledTimes(1);
    expect(onCloseSwitchScreen).toHaveBeenCalledTimes(1);
  });

  it('sums up the order and closes the page', () => {
    show(ready({ user: { mail: 'synthetic@example.com' }, completedPaymentInfo: offer() }));
    expect(screen.getByText('200 CHF')).toBeInTheDocument();
    expect(screen.getByText('0.05 ETH')).toBeInTheDocument();
    expect(mainActions()).toEqual(['Close']);
    press('Close');
    expect(mockClose).toHaveBeenCalled();
    expect(screen.queryByText('200 CHF')).not.toBeInTheDocument();
  });

  it('waits for the user', () => {
    show(ready({ completedPaymentInfo: offer() }));
    expect(screen.getByRole('status')).toBeInTheDocument();
  });

  it('asks for a first e-mail address, which may stay empty', async () => {
    show(ready({ user: {}, completedPaymentInfo: offer() }));
    expect(screen.getByRole('textbox', { name: /^Email address/ })).toBeInTheDocument();
    expect(mainActions()).toEqual(['Finish']);
    await act(async () => press('Finish'));
    expect(mockClose).toHaveBeenCalled();
  });

  it('confirms the address before it is saved', () => {
    const saveUser = jest.fn().mockResolvedValue(undefined);
    const onChange = jest.fn();
    mockMail = { pendingEmail: 'synthetic@example.com', saveUser, onChange, error: 'Synthetic refusal' };
    show(ready({ user: {}, completedPaymentInfo: offer() }));
    expect(screen.getByRole('alert')).toHaveTextContent('Synthetic refusal');
    press('Confirm');
    press('Change');
    expect(saveUser).toHaveBeenCalledWith('synthetic@example.com');
    expect(onChange).toHaveBeenCalled();
  });

  it.each([
    [{ showAccountHint: true }, /^This account already has an email address/],
    [{ showLinkHint: true }, /already have an account with DFX/],
  ])('says what the API made of the address: %o', (mail, text) => {
    mockMail = mail;
    show(ready({ user: {}, completedPaymentInfo: offer() }));
    expect(screen.getByText(text)).toBeInTheDocument();
    press('OK');
    expect(mockClose).toHaveBeenCalled();
  });

  it('simulates the transfer on a test environment', async () => {
    mockSimulate = jest.fn().mockRejectedValueOnce(new Error('Synthetic failure')).mockResolvedValueOnce(undefined);
    show(ready({ user: { mail: 'synthetic@example.com' }, completedPaymentInfo: offer() }));
    await act(async () => press('Simulate payment'));
    expect(screen.getByText('Synthetic failure')).toBeInTheDocument();
    await act(async () => press('Simulate payment'));
    expect(screen.getByText(/^Payment simulated/)).toBeInTheDocument();
  });
});
