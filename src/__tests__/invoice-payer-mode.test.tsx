// Unit tests of /invoice for the person who pays (switch invoicePayerMode, `?pay=1`), in both positions of the switch,
// and of the code and the link of the merchant's page when answers arrive late.
// The page, its form, its fields, the debounce, the router and useNavigation are the real ones; the answers of the API
// are made here, and the QR code is written as the text it holds. They do not claim to cover the website function: its
// real tests, from /invoice to /pl and for Copy Link against the API, are in e2e-stack/specs/payment-links.spec.ts.

const mockGetPaymentRecipient = jest.fn();
const mockGetInvoicePayment = jest.fn();
jest.mock('@dfx.swiss/react', () => ({
  ...jest.requireActual('@dfx.swiss/react'),
  usePaymentRoutes: () => ({
    getPaymentRecipient: mockGetPaymentRecipient,
    getInvoicePayment: mockGetInvoicePayment,
  }),
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string) => key,
    translateError: (key: string) => key,
  }),
}));
jest.mock('src/contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ params: {}, setRedirectPath: jest.fn() }),
}));
jest.mock('src/hooks/report-displayed-error.hook', () => ({ useReportDisplayedError: () => undefined }));
const mockTitles: (string | undefined)[] = [];
jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: ({ title }: { title?: string }) => mockTitles.push(title),
}));
jest.mock('src/components/payment/qr-code', () => ({
  QrBasic: ({ data, isLoading }: { data: string; isLoading?: boolean }) => (
    <p data-testid="code">{isLoading ? 'waiting' : data}</p>
  ),
}));
const mockCopy = jest.fn();
jest.mock('copy-to-clipboard', () => ({ __esModule: true, default: (text: string) => mockCopy(text) }));

import { PaymentLinksUrl } from '@dfx.swiss/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { FeatureFlags } from 'src/config/feature-flags';
import InvoiceScreen from 'src/screens/invoice.screen';

const GUIDE = 'Enter the invoice number and the amount exactly as they are printed on your invoice.';
const UNKNOWN_MERCHANT = 'DFX does not know this merchant. Please check your invoice or contact the merchant.';
const REFUSED =
  'This invoice is already paid or cannot be paid here. Please check the invoice number and the amount, or contact the merchant.';
const TOO_MANY = 'Too many invoices are being opened right now. Please reload the page in a few minutes.';
const TECHNICAL = 'Something went wrong. Please try again. If the issue persists please reach out to our support.';

const PUBLIC_URL = process.env.REACT_APP_PUBLIC_URL;
const configuredPayerMode = FeatureFlags.invoicePayerMode;

type Answer = { resolve: (value: unknown) => Promise<void>; reject: (error: unknown) => Promise<void> };

// the next call of the mock stays open until the test answers it
function openAnswer(mock: jest.Mock): Answer {
  let settle: { resolve: (value: unknown) => void; reject: (error: unknown) => void };
  mock.mockReturnValueOnce(new Promise((resolve, reject) => (settle = { resolve, reject })));
  return {
    resolve: (value) => act(async () => settle.resolve(value)),
    reject: (error) => act(async () => settle.reject(error)),
  };
}

function openPage(search: string) {
  const router = createMemoryRouter(
    [
      { path: '/', element: <p>start</p> },
      { path: '/invoice', element: <InvoiceScreen /> },
      { path: '/pl', element: <p>payment page</p> },
    ],
    { initialEntries: ['/', `/invoice${search}`], initialIndex: 1 },
  );
  const view = render(<RouterProvider router={router} />);
  return { router, ...view };
}

// lets the debounce of the form pass and the answers of the API arrive
async function settle(): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(600);
  });
}

function type(placeholder: string, value: string): void {
  fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });
}

async function openChecked(search = '?recipient=shop&pay=1') {
  const page = openPage(search);
  await settle();
  return page;
}

async function fillInvoice(invoiceNumber = 'INV-1', amount = '12.5'): Promise<void> {
  type('Invoice number', invoiceNumber);
  type('Amount', amount);
  await settle();
}

const payButton = () => screen.getByRole('button', { name: 'Continue to payment' });

// the spinner of the components has no accessible name; it is the only drawing of the page with circles
const spinner = (container: HTMLElement) => container.querySelector('svg circle');

beforeAll(() => i18n.use(initReactI18next).init({ lng: 'en', resources: {}, interpolation: { escapeValue: false } }));

beforeEach(() => {
  jest.useFakeTimers();
  process.env.REACT_APP_PUBLIC_URL = 'https://app.example.com';
  FeatureFlags.invoicePayerMode = true;
  mockTitles.length = 0;
  mockCopy.mockReset();
  mockGetPaymentRecipient.mockReset().mockResolvedValue({ currency: { name: 'CHF' } });
  mockGetInvoicePayment.mockReset().mockResolvedValue({ quote: {} });
});

afterEach(() => {
  jest.useRealTimers();
  process.env.REACT_APP_PUBLIC_URL = PUBLIC_URL;
  FeatureFlags.invoicePayerMode = configuredPayerMode;
});

describe('/invoice in the words of the payer', () => {
  it.each(['1', 'true', 'yes'])('speaks to the payer from the first frame with pay=%s', async (pay) => {
    openPage(`?recipient=shop&pay=${pay}`);

    // the first frame, before any effect of a later render
    expect(mockTitles[0]).toBe('Pay invoice');
    expect(screen.getByText(GUIDE)).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Merchant' })).toHaveTextContent('shop');

    await settle();
    await fillInvoice();
    expect(new Set(mockTitles)).toEqual(new Set(['Pay invoice']));
    expect(screen.getByPlaceholderText('Invoice number')).toBeInTheDocument();
    expect(payButton()).toBeInTheDocument();
    for (const word of ['Recipient', 'Invoice ID', 'Open invoice', 'Copy Link'])
      expect(screen.queryByText(word)).not.toBeInTheDocument();
  });

  it.each(['', '?pay=', '?pay=0', '?pay=false', '?pay=2', '?pay=YES', '?pay=1x', '?paying=1'])(
    'stays the page of the merchant with "%s"',
    async (search) => {
      openPage(search);
      await settle();

      expect(new Set(mockTitles)).toEqual(new Set(['Create Invoice']));
      expect(screen.getByText('Copy Link')).toBeInTheDocument();
      expect(screen.getByText('Recipient')).toBeInTheDocument();
      expect(screen.getByPlaceholderText('John Doe')).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Invoice ID')).toBeInTheDocument();
      expect(screen.getByText('Open invoice')).toBeInTheDocument();
      expect(screen.queryByText(GUIDE)).not.toBeInTheDocument();
    },
  );

  it('ignores pay while the switch is off', async () => {
    FeatureFlags.invoicePayerMode = false;
    const { router } = await openChecked();

    expect(new Set(mockTitles)).toEqual(new Set(['Create Invoice']));
    expect(screen.getByPlaceholderText('John Doe')).toHaveValue('shop');
    expect(screen.getByText('Copy Link')).toBeInTheDocument();
    expect(screen.queryByText(GUIDE)).not.toBeInTheDocument();
    // the page of the merchant clears every parameter
    expect(router.state.location.search).toBe('');

    type('Invoice ID', 'INV-1');
    type('Amount', '12.5');
    await settle();
    fireEvent.click(screen.getByText('Open invoice'));
    expect(router.state.location.pathname).toBe('/pl');
  });
});

describe('the merchant of the invoice', () => {
  it('shows a printed merchant as text and marks it once DFX knows it', async () => {
    const answer = openAnswer(mockGetPaymentRecipient);
    openPage('?recipient=shop&pay=1');
    // no timer has run: nobody types a printed merchant
    expect(mockGetPaymentRecipient).toHaveBeenCalledWith('shop');

    const merchant = screen.getByRole('group', { name: 'Merchant' });
    expect(merchant).toHaveTextContent('shop');
    expect(merchant).not.toHaveAccessibleDescription();
    expect(screen.queryByPlaceholderText('Merchant')).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Merchant found' })).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Invoice number')).toBeDisabled();

    expect(merchant).toHaveAttribute('aria-busy', 'true');
    await answer.resolve({ currency: { name: 'CHF' } });

    expect(merchant).toHaveAttribute('aria-busy', 'false');
    expect(screen.getByRole('img', { name: 'Merchant found' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Invoice number')).toBeEnabled();
    expect(screen.getByText('CHF')).toBeInTheDocument();

    await settle();
    await fillInvoice();
    expect(payButton()).toBeEnabled();
    expect(mockGetPaymentRecipient).toHaveBeenCalledTimes(1);
  });

  it.each(['?recipient=shop', '?pay=1'])('waits for the end of the typing with "%s"', async (search) => {
    openPage(search);
    if (search === '?pay=1') type('Merchant', 'shop');
    expect(mockGetPaymentRecipient).not.toHaveBeenCalled();
    await settle();
    expect(mockGetPaymentRecipient).toHaveBeenCalledTimes(1);
  });

  it.each(['?pay=1', '?recipient=&pay=1'])('lets the payer type the merchant with "%s"', async (search) => {
    await openChecked(search);
    expect(mockGetPaymentRecipient).not.toHaveBeenCalled();
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('John Doe')).not.toBeInTheDocument();

    type('Merchant', 'shop');
    await settle();

    expect(mockGetPaymentRecipient).toHaveBeenCalledWith('shop');
    expect(screen.getByRole('img', { name: 'Merchant found' })).toBeInTheDocument();
  });

  it('says that DFX does not know the merchant only for a not-found answer', async () => {
    mockGetPaymentRecipient.mockRejectedValue({ statusCode: 404, message: 'Payment route not found' });
    await openChecked();

    const merchant = screen.getByRole('group', { name: 'Merchant' });
    expect(screen.getByRole('alert')).toHaveTextContent(UNKNOWN_MERCHANT);
    expect(merchant).toHaveAccessibleDescription(UNKNOWN_MERCHANT);
    expect(screen.queryByText(TECHNICAL)).not.toBeInTheDocument();
    // no text for merchants and no detail of the API
    expect(screen.queryByText(/active account with DFX|Payment route/)).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Invoice number')).toBeDisabled();
  });

  it.each([
    [{ statusCode: 0, message: 'Network error: Failed to fetch' }, 'Network error: Failed to fetch'],
    [{ statusCode: 500, message: 'Internal server error' }, 'Internal server error'],
    [{ statusCode: 429, message: 'Too many requests' }, 'Too many requests'],
    [{ statusCode: 502, message: '' }, 'Unknown Error'],
  ])('shows a failed lookup as a failure, not as an unknown merchant (%p)', async (error, message) => {
    mockGetPaymentRecipient.mockRejectedValue(error);
    await openChecked();

    expect(screen.getByText(TECHNICAL)).toBeInTheDocument();
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.queryByText(UNKNOWN_MERCHANT)).not.toBeInTheDocument();
    // announced, and read with the merchant it belongs to
    expect(screen.getByRole('alert')).toHaveTextContent(TECHNICAL);
    expect(screen.getByRole('group', { name: 'Merchant' })).toHaveAccessibleDescription(`${TECHNICAL} ${message}`);
  });

  it('shows every failed lookup to the merchant as before', async () => {
    mockGetPaymentRecipient.mockRejectedValue({ statusCode: 500, message: 'Internal server error' });
    await openChecked('?recipient=shop');

    expect(screen.getByText('shop').tagName).toBe('STRONG');
    expect(screen.queryByText(TECHNICAL)).not.toBeInTheDocument();
  });

  it('drops a failed lookup once the merchant changes', async () => {
    mockGetPaymentRecipient.mockRejectedValueOnce({ statusCode: 500, message: 'Internal server error' });
    await openChecked('?pay=1');
    type('Merchant', 'first');
    await settle();
    expect(screen.getByText(TECHNICAL)).toBeInTheDocument();

    type('Merchant', 'second');
    await settle();
    expect(screen.queryByText(TECHNICAL)).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Merchant found' })).toBeInTheDocument();
  });
});

describe('the way to the payment', () => {
  it.each([
    ['shop', { route: 'shop' }],
    ['A+B & Co', { route: 'A+B & Co' }],
    ['42', { routeId: '42' }],
    [' 42', { routeId: ' 42' }],
    ['2147483647', { routeId: '2147483647' }],
    // no IDs for the API: outside of their range, or no digits
    ['0', { route: '0' }],
    ['2147483648', { route: '2147483648' }],
    ['1e3', { route: '1e3' }],
  ])('takes only the checked payment of %s to /pl', async (recipient, route) => {
    const { router } = await openChecked(
      `?lightning=LNURL1FOREIGN&merchant=foreign&recipient=${encodeURIComponent(recipient)}&pay=1&route=foreign&routeId=7&amount=999` +
        '&message=foreign&externalId=foreign&redirect-uri=https%3A%2F%2Fexample.com&version=2',
    );
    await fillInvoice();
    fireEvent.click(payButton());

    expect(router.state.location.pathname).toBe('/pl');
    // the URL the SDK makes of it asks for exactly this recipient
    const lookup = PaymentLinksUrl.recipient(mockGetPaymentRecipient.mock.calls[0][0]);
    expect([...new URL(lookup, 'https://api.example.com').searchParams]).toEqual([['id', recipient]]);
    const { expiryDate } = mockGetInvoicePayment.mock.calls[0][0];
    expect(mockGetInvoicePayment.mock.calls[0][0]).toEqual({ ...route, amount: '12.5', message: 'INV-1', expiryDate });
    expect([...new URLSearchParams(router.state.location.search)].sort()).toEqual(
      Object.entries({ ...route, amount: '12.5', message: 'INV-1', expiryDate: expiryDate.toISOString() }).sort(),
    );
    expect(screen.getByText('payment page')).toBeInTheDocument();
  });

  it.each([
    ['A+B', { route: 'A+B' }],
    ['1e3', { routeId: '1e3' }],
  ])('sends the recipient %s of the merchant page as before', async (recipient, route) => {
    await openChecked(`?recipient=${encodeURIComponent(recipient)}`);
    type('Invoice ID', 'INV-1');
    type('Amount', '12.5');
    await settle();

    expect(mockGetPaymentRecipient).toHaveBeenCalledWith(recipient);
    expect(mockGetInvoicePayment.mock.calls[0][0]).toMatchObject(route);
  });

  // the page itself keeps nothing foreign, and a parameter that comes back into its URL still stays behind
  it('drops a foreign parameter that enters the URL after the page opened', async () => {
    const { router } = await openChecked();
    const foreign = '/invoice?recipient=shop&pay=1&lightning=LNURL1FOREIGN&amount=999&route=foreign';
    await act(async () => router.navigate(foreign, { replace: true }));
    await fillInvoice();
    fireEvent.click(payButton());

    const params = new URLSearchParams(router.state.location.search);
    expect([...params.keys()].sort()).toEqual(['amount', 'expiryDate', 'message', 'route']);
    expect([params.get('amount'), params.get('route')]).toEqual(['12.5', 'shop']);
  });

  it('keeps the page over a reload and replaces its history entry', async () => {
    const { router, unmount } = await openChecked('?recipient=shop&pay=1&lightning=LNURL1FOREIGN');

    expect(router.state.historyAction).toBe('REPLACE');
    expect(router.state.location.search).toBe('?recipient=shop&pay=1');

    // a reload opens the page again with the URL of the address bar
    unmount();
    const reloaded = await openChecked(router.state.location.search);
    expect(screen.getByRole('group', { name: 'Merchant' })).toHaveTextContent('shop');
    expect(payButton()).toBeInTheDocument();

    // one step back leaves the page
    await act(async () => reloaded.router.navigate(-1));
    expect(reloaded.router.state.location.pathname).toBe('/');
  });

  it('opens nothing before the invoice is checked', async () => {
    const { router } = await openChecked();
    expect(payButton()).toBeDisabled();

    const answer = openAnswer(mockGetInvoicePayment);
    await fillInvoice();
    fireEvent.click(payButton());
    expect(router.state.location.pathname).toBe('/invoice');

    await answer.resolve({ quote: {} });
    expect(payButton()).toBeEnabled();
  });

  it.each([400, 403, 404, 409, 499])('explains a refusal of the invoice to the payer (%s)', async (statusCode) => {
    mockGetInvoicePayment.mockRejectedValue({ statusCode, message: 'Invoices are not enabled for this route' });
    await openChecked();
    await fillInvoice();

    expect(screen.getByRole('alert')).toHaveTextContent(REFUSED);
    expect(screen.queryByText(/not enabled/)).not.toBeInTheDocument();
    expect(screen.queryByText(TECHNICAL)).not.toBeInTheDocument();
    expect(payButton()).toBeDisabled();
  });

  it('asks the payer to come back when too many invoices are opened', async () => {
    const message = 'Too many new anonymous invoices for this route';
    mockGetInvoicePayment.mockRejectedValue({ statusCode: 429, message });
    await openChecked();
    await fillInvoice();

    expect(screen.getByRole('alert')).toHaveTextContent(TOO_MANY);
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.queryByText(TECHNICAL)).not.toBeInTheDocument();
    expect(payButton()).toBeDisabled();
  });

  it('shows the merchant the message of the API for a refusal, as before', async () => {
    mockGetInvoicePayment.mockRejectedValue({ statusCode: 409, message: 'Payment complete' });
    await openChecked('?recipient=shop');
    type('Invoice ID', 'INV-1');
    type('Amount', '12.5');
    await settle();

    expect(screen.getByText('Payment complete')).toBeInTheDocument();
    expect(screen.queryByText(REFUSED)).not.toBeInTheDocument();
  });

  it.each([
    [0, 'Network error: Failed to fetch'],
    [500, 'No answer'],
    [503, 'No answer'],
  ])('shows a check that failed as a failure (%s)', async (statusCode, message) => {
    mockGetInvoicePayment.mockRejectedValue({ statusCode, message });
    await openChecked();
    await fillInvoice();

    expect(screen.getByRole('alert')).toHaveTextContent(TECHNICAL);
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.queryByText(REFUSED)).not.toBeInTheDocument();
    expect(payButton()).toBeDisabled();
  });

  it('shows the merchant a failed check as before, without an alert', async () => {
    mockGetInvoicePayment.mockRejectedValue({ statusCode: 503, message: 'No answer' });
    await openChecked('?recipient=shop');
    type('Invoice ID', 'INV-1');
    type('Amount', '12.5');
    await settle();

    expect(screen.getByText(TECHNICAL)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a failure after a refusal as a failure', async () => {
    mockGetInvoicePayment.mockRejectedValueOnce({ statusCode: 409, message: 'Payment complete' });
    await openChecked();
    await fillInvoice();
    expect(screen.getByText(REFUSED)).toBeInTheDocument();

    mockGetInvoicePayment.mockResolvedValueOnce({ message: 'No quote' });
    await fillInvoice('INV-2');
    expect(screen.queryByText(REFUSED)).not.toBeInTheDocument();
    expect(screen.getByText('No quote')).toBeInTheDocument();
  });
});

describe('answers that no longer match the form', () => {
  it.each([
    ['Invoice number', 'INV-2'],
    ['Amount', '13'],
  ])('removes the link at once when the %s changes, until the new value is checked', async (field, value) => {
    const { router } = await openChecked();
    await fillInvoice();
    expect(payButton()).toBeEnabled();

    const answer = openAnswer(mockGetInvoicePayment);
    type(field, value);
    expect(payButton()).toBeDisabled();
    await settle();
    expect(payButton()).toBeDisabled();

    await answer.resolve({ quote: {} });
    fireEvent.click(payButton());
    const params = new URLSearchParams(router.state.location.search);
    expect([params.get('message'), params.get('amount')]).toContain(value);
  });

  it('removes the link at once when the merchant changes, and asks for a new invoice', async () => {
    await openChecked('?pay=1');
    type('Merchant', 'shop');
    await settle();
    await fillInvoice();
    expect(payButton()).toBeEnabled();

    type('Merchant', 'other');
    expect(payButton()).toBeDisabled();
    await settle();
    expect(payButton()).toBeDisabled();
    expect(screen.getByPlaceholderText('Invoice number')).toHaveValue('');
  });

  // the check of an invoice opens it at the API
  it('opens no invoice of a new merchant with the values typed for the one before', async () => {
    await openChecked('?pay=1');
    type('Merchant', 'shop');
    await settle();
    await fillInvoice();
    expect(mockGetInvoicePayment).toHaveBeenCalledTimes(1);

    type('Merchant', 'other');
    await settle();
    await settle();
    expect(screen.getByRole('img', { name: 'Merchant found' })).toBeInTheDocument();
    expect(mockGetInvoicePayment).toHaveBeenCalledTimes(1);

    await fillInvoice('INV-2', '3');
    expect(mockGetInvoicePayment).toHaveBeenCalledTimes(2);
    expect(mockGetInvoicePayment.mock.calls[1][0]).toMatchObject({ route: 'other', message: 'INV-2', amount: '3' });
  });

  it('checks the same number and amount for a new merchant, however fast they are typed again', async () => {
    const { router } = await openChecked('?pay=1');
    type('Merchant', 'shop');
    await settle();
    await fillInvoice();

    type('Merchant', 'other');
    await settle();
    // both values are back before the debounce of the emptied form passes
    await fillInvoice();
    expect(mockGetInvoicePayment).toHaveBeenCalledTimes(2);
    expect(mockGetInvoicePayment.mock.calls[1][0]).toMatchObject({ route: 'other', message: 'INV-1', amount: '12.5' });
    fireEvent.click(payButton());
    expect(new URLSearchParams(router.state.location.search).get('route')).toBe('other');
  });

  it('takes back what it said about a found merchant as soon as another one is typed', async () => {
    await openChecked('?pay=1');
    type('Merchant', 'shop');
    await settle();
    expect(screen.getByText('CHF')).toBeInTheDocument();

    // no timer runs in between
    type('Merchant', 'other');
    expect(screen.queryByRole('img', { name: 'Merchant found' })).not.toBeInTheDocument();
    expect(screen.queryByText('CHF')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Invoice number')).toBeDisabled();
    expect(screen.getByPlaceholderText('Amount')).toBeDisabled();

    type('Merchant', 'shop');
    expect(screen.getByRole('img', { name: 'Merchant found' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Invoice number')).toBeEnabled();
  });

  it.each([
    [404, UNKNOWN_MERCHANT],
    [500, TECHNICAL],
  ])('takes back a failed lookup (%s) as soon as another merchant is typed', async (statusCode, sentence) => {
    mockGetPaymentRecipient.mockRejectedValueOnce({ statusCode, message: 'No answer' });
    await openChecked('?pay=1');
    type('Merchant', 'shop');
    await settle();
    expect(screen.getByText(sentence)).toBeInTheDocument();
    if (statusCode === 404) expect(screen.getByPlaceholderText('Merchant')).toHaveClass('text-dfxRed-100');

    type('Merchant', 'other');
    expect(screen.queryByText(sentence)).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Merchant')).not.toHaveClass('text-dfxRed-100');
  });

  it('never shows the failed lookup of one merchant for the next one, not even for one render', async () => {
    mockGetPaymentRecipient.mockRejectedValueOnce({ statusCode: 503, message: 'No answer' });
    const { container } = await openChecked('?pay=1');
    type('Merchant', 'shop');
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent('No answer');

    type('Merchant', 'other');
    // what one render adds and the next one removes is still in the records
    const observer = new MutationObserver(() => undefined);
    observer.observe(container, { childList: true, subtree: true });
    act(() => void jest.advanceTimersByTime(600));
    const added = observer.takeRecords().flatMap((record) => [...record.addedNodes]);
    observer.disconnect();

    expect(mockGetPaymentRecipient).toHaveBeenLastCalledWith('other');
    // the spinner of the new lookup shows that the records hold the renders
    expect(added).not.toHaveLength(0);
    expect(added.map((node) => node.textContent).join()).not.toContain('No answer');
    await settle();
  });

  it('starts over when another printed code opens on the same page', async () => {
    const { router } = await openChecked('?recipient=first&pay=1');
    await fillInvoice();
    expect(payButton()).toBeEnabled();

    await act(async () => router.navigate('/invoice?recipient=second&pay=1'));
    expect(screen.getByRole('group', { name: 'Merchant' })).toHaveTextContent('second');
    expect(payButton()).toBeDisabled();

    await settle();
    expect(screen.getByPlaceholderText('Invoice number')).toHaveValue('');
    await fillInvoice('INV-2', '3');
    fireEvent.click(payButton());
    const params = new URLSearchParams(router.state.location.search);
    expect([params.get('route'), params.get('message'), params.get('amount')]).toEqual(['second', 'INV-2', '3']);
  });

  it('gives the link back when the payer returns to the checked values', async () => {
    await openChecked();
    await fillInvoice();

    type('Amount', '13');
    expect(payButton()).toBeDisabled();
    type('Amount', '12.5');
    expect(payButton()).toBeEnabled();
    await settle();
    expect(payButton()).toBeEnabled();
    expect(mockGetInvoicePayment).toHaveBeenCalledTimes(1);
  });

  it('checks values again for the merchant who returns to them after other ones were checked, as before', async () => {
    await openChecked('?recipient=shop');
    type('Invoice ID', 'INV-1');
    type('Amount', '12.5');
    await settle();
    type('Amount', '13');
    await settle();
    expect(mockGetInvoicePayment).toHaveBeenCalledTimes(2);

    // only the payer's page keeps an answer
    type('Amount', '12.5');
    await settle();
    expect(mockGetInvoicePayment).toHaveBeenCalledTimes(3);
  });

  it('hides the refusal of other values', async () => {
    mockGetInvoicePayment.mockRejectedValueOnce({ statusCode: 409, message: 'Payment complete' });
    await openChecked();
    await fillInvoice();
    expect(screen.getByText(REFUSED)).toBeInTheDocument();

    type('Amount', '13');
    expect(screen.queryByText(REFUSED)).not.toBeInTheDocument();
  });

  it.each([
    ['a quote', (answer: Answer) => answer.resolve({ quote: {} })],
    ['an answer without a quote', (answer: Answer) => answer.resolve({ message: 'No quote' })],
    ['a refusal', (answer: Answer) => answer.reject({ statusCode: 409, message: 'Payment complete' })],
  ])('keeps the newest check when %s for older values arrives late', async (_name, arrive) => {
    const { router } = await openChecked();
    const late = openAnswer(mockGetInvoicePayment);
    await fillInvoice('INV-1', '1');
    await fillInvoice('INV-1', '2');
    expect(payButton()).toBeEnabled();

    await arrive(late);
    expect(payButton()).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText(TECHNICAL)).not.toBeInTheDocument();

    fireEvent.click(payButton());
    expect(new URLSearchParams(router.state.location.search).get('amount')).toBe('2');
  });

  it.each([
    ['a found merchant', (answer: Answer) => answer.resolve({ currency: { name: 'EUR' } })],
    ['an unknown merchant', (answer: Answer) => answer.reject({ statusCode: 404, message: 'Not found' })],
    ['a failure', (answer: Answer) => answer.reject({ statusCode: 500, message: 'Internal server error' })],
  ])('keeps the newest merchant when %s of an older one arrives late', async (_name, arrive) => {
    const { router } = await openChecked('?pay=1');
    const late = openAnswer(mockGetPaymentRecipient);
    type('Merchant', 'first');
    await settle();
    type('Merchant', 'second');
    await settle();

    await arrive(late);
    expect(screen.getByText('CHF')).toBeInTheDocument();
    expect(screen.queryByText('EUR')).not.toBeInTheDocument();
    expect(screen.queryByText(UNKNOWN_MERCHANT)).not.toBeInTheDocument();
    expect(screen.queryByText(TECHNICAL)).not.toBeInTheDocument();

    await fillInvoice();
    fireEvent.click(payButton());
    expect(new URLSearchParams(router.state.location.search).get('route')).toBe('second');
  });

  it('keeps the spinner of the newest merchant when an older answer arrives late', async () => {
    const { container } = await openChecked('?pay=1');
    const older = openAnswer(mockGetPaymentRecipient);
    type('Merchant', 'first');
    await settle();
    const newest = openAnswer(mockGetPaymentRecipient);
    type('Merchant', 'second');
    await settle();

    await older.resolve({ currency: { name: 'EUR' } });
    expect(spinner(container)).toBeInTheDocument();
    await newest.resolve({ currency: { name: 'CHF' } });
    expect(spinner(container)).not.toBeInTheDocument();
  });

  it.each([
    ['payer', '?pay=1', 'Merchant'],
    ['merchant', '', 'John Doe'],
  ])('stops the spinner of the lookup on the page of the %s once the field is empty', async (_name, search, field) => {
    const { container } = await openChecked(search);
    openAnswer(mockGetPaymentRecipient);
    type(field, 'first');
    await settle();
    expect(spinner(container)).toBeInTheDocument();

    type(field, '');
    await settle();
    expect(spinner(container)).not.toBeInTheDocument();
  });

  it('keeps the spinner of the newest check when an older answer arrives late', async () => {
    const { container } = await openChecked();
    const older = openAnswer(mockGetInvoicePayment);
    await fillInvoice('INV-1', '1');
    const newest = openAnswer(mockGetInvoicePayment);
    await fillInvoice('INV-1', '2');

    await older.resolve({ quote: {} });
    expect(spinner(container)).toBeInTheDocument();
    await newest.resolve({ quote: {} });
    expect(spinner(container)).not.toBeInTheDocument();
  });

  // the page stays open while its URL changes from the merchant's to the payer's or back
  it('never opens the invoice checked on the page of the merchant for the payer of another one', async () => {
    const { router } = await openChecked('?recipient=first');
    const late = openAnswer(mockGetInvoicePayment);
    type('Invoice ID', 'INV-1');
    type('Amount', '12.5');
    await settle();
    expect(mockGetInvoicePayment).toHaveBeenCalledTimes(1);

    await act(async () => router.navigate('/invoice?recipient=second&pay=1'));
    await settle();
    await fillInvoice('INV-2', '3');
    expect(payButton()).toBeEnabled();

    await late.resolve({ quote: {} });
    fireEvent.click(payButton());
    const params = new URLSearchParams(router.state.location.search);
    expect([params.get('route'), params.get('message'), params.get('amount')]).toEqual(['second', 'INV-2', '3']);
  });

  it('never opens the invoice checked for the payer on the page of the merchant', async () => {
    const { router } = await openChecked('?recipient=first&pay=1');
    const late = openAnswer(mockGetInvoicePayment);
    await fillInvoice();

    await act(async () => router.navigate('/invoice?recipient=second'));
    await settle();
    await late.resolve({ quote: {} });

    expect(screen.getByPlaceholderText('John Doe')).toHaveValue('second');
    expect(screen.getByPlaceholderText('Invoice ID')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Open invoice' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Copy Link' })).toBeDisabled();
  });

  it.each([
    ['a found recipient', (answer: Answer) => answer.resolve({ currency: { name: 'EUR' } })],
    ['an unknown recipient', (answer: Answer) => answer.reject({ statusCode: 404, message: 'Not found' })],
  ])('keeps the merchant of the payer when %s of the merchant page arrives late', async (_name, arrive) => {
    const late = openAnswer(mockGetPaymentRecipient);
    const { router } = await openChecked('?recipient=first');

    await act(async () => router.navigate('/invoice?recipient=second&pay=1'));
    await settle();
    await arrive(late);

    expect(screen.getByRole('img', { name: 'Merchant found' })).toBeInTheDocument();
    expect(screen.getByText('CHF')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Invoice number')).toBeEnabled();
  });

  // the check of an invoice opens it at the API
  it.each([
    ['before the other value is checked', false],
    ['while the other value is checked too', true],
  ])('asks once when the payer returns to values under check, %s', async (_name, isOtherChecked) => {
    const { router, container } = await openChecked();
    const answer = openAnswer(mockGetInvoicePayment);
    await fillInvoice('INV-1', '12');
    const other = isOtherChecked ? openAnswer(mockGetInvoicePayment) : undefined;

    type('Amount', '13');
    if (isOtherChecked) await settle();
    type('Amount', '12');
    await settle();
    expect(mockGetInvoicePayment).toHaveBeenCalledTimes(isOtherChecked ? 2 : 1);
    expect(spinner(container)).toBeInTheDocument();

    await other?.reject({ statusCode: 409, message: 'Payment complete' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await answer.resolve({ quote: {} });
    expect(spinner(container)).not.toBeInTheDocument();

    fireEvent.click(payButton());
    const params = new URLSearchParams(router.state.location.search);
    const { expiryDate } = mockGetInvoicePayment.mock.calls[0][0];
    expect([params.get('amount'), params.get('expiryDate')]).toEqual(['12', expiryDate.toISOString()]);
  });

  // the answer arrives while the debounce still holds the other value
  it.each([
    ['before the payer returns', true],
    ['before the debounce of the return passes', false],
  ])('uses the answer that arrives %s, without a second check', async (_name, isEarly) => {
    const { router } = await openChecked();
    const answer = openAnswer(mockGetInvoicePayment);
    await fillInvoice('INV-1', '12');
    openAnswer(mockGetInvoicePayment);
    await fillInvoice('INV-1', '13');

    if (isEarly) await answer.resolve({ quote: {} });
    type('Amount', '12');
    if (!isEarly) await answer.resolve({ quote: {} });
    await settle();
    expect(mockGetInvoicePayment).toHaveBeenCalledTimes(2);

    fireEvent.click(payButton());
    const params = new URLSearchParams(router.state.location.search);
    const { expiryDate } = mockGetInvoicePayment.mock.calls[0][0];
    expect([params.get('amount'), params.get('expiryDate')]).toEqual(['12', expiryDate.toISOString()]);
  });

  it('checks the same number and amount for a new merchant while the check of the one before is open', async () => {
    const { router } = await openChecked('?pay=1');
    type('Merchant', 'shop');
    await settle();
    const late = openAnswer(mockGetInvoicePayment);
    await fillInvoice();

    type('Merchant', 'other');
    await settle();
    await fillInvoice();
    expect(mockGetInvoicePayment).toHaveBeenCalledTimes(2);

    await late.resolve({ quote: {} });
    fireEvent.click(payButton());
    expect(new URLSearchParams(router.state.location.search).get('route')).toBe('other');
  });

  it.each([
    ['were refused', () => Promise.reject({ statusCode: 0, message: 'Network error: Failed to fetch' })],
    ['got no quote', () => Promise.resolve({ message: 'No quote' })],
  ])('checks values again that %s before', async (_name, answer) => {
    mockGetInvoicePayment.mockImplementationOnce(answer);
    await openChecked();
    await fillInvoice('INV-1', '12');
    expect(payButton()).toBeDisabled();

    await fillInvoice('INV-1', '13');
    await fillInvoice('INV-1', '12');
    expect(mockGetInvoicePayment).toHaveBeenCalledTimes(3);
    expect(payButton()).toBeEnabled();
  });

  it('shows no merchant as found once the field is empty', async () => {
    await openChecked('?pay=1');
    const late = openAnswer(mockGetPaymentRecipient);
    type('Merchant', 'first');
    await settle();
    type('Merchant', '');
    await settle();
    await late.resolve({ currency: { name: 'EUR' } });

    expect(screen.queryByRole('img', { name: 'Merchant found' })).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Invoice number')).toBeDisabled();
  });
});

describe('the code and the link of the merchant belong to the entries shown', () => {
  const copyButton = () => screen.getByRole('button', { name: 'Copy Link' });
  const openButton = () => screen.getByRole('button', { name: 'Open invoice' });
  const code = () => screen.getByTestId('code').textContent ?? '';

  function valuesOf(link: string): (string | null)[] {
    const params = new URL(link).searchParams;
    return [params.get('route'), params.get('message'), params.get('amount')];
  }

  async function fillEntries(invoiceId: string, amount: string): Promise<void> {
    type('Invoice ID', invoiceId);
    type('Amount', amount);
    await settle();
  }

  function expectLinkOf(...values: string[]): void {
    expect(valuesOf(code())).toEqual(values);
    mockCopy.mockClear();
    fireEvent.click(copyButton());
    expect(mockCopy.mock.calls.map(([link]) => valuesOf(link))).toEqual([values]);
    expect(openButton()).toBeEnabled();
  }

  function expectWaiting(): void {
    expect(code()).toBe('waiting');
    expect(copyButton()).toBeDisabled();
    mockCopy.mockClear();
    fireEvent.click(copyButton());
    expect(mockCopy).not.toHaveBeenCalled();
    expect(openButton()).toBeDisabled();
  }

  const CHANGES: [string, string, string[]][] = [
    ['John Doe', 'other', ['other', 'INV-2', '3']],
    ['Invoice ID', 'INV-2', ['shop', 'INV-2', '12.5']],
    ['Amount', '13', ['shop', 'INV-1', '13']],
  ];

  it.each([
    ['a quote', (answer: Answer) => answer.resolve({ quote: {} })],
    ['an answer without a quote', (answer: Answer) => answer.resolve({ message: 'No quote' })],
    ['a failure', (answer: Answer) => answer.reject({ statusCode: 503, message: 'No answer' })],
  ])('keeps the newest link when %s for older entries arrives last', async (_name, arrive) => {
    await openChecked('?recipient=shop');
    const older = openAnswer(mockGetInvoicePayment);
    await fillEntries('INV-1', '1');
    const newest = openAnswer(mockGetInvoicePayment);
    await fillEntries('INV-1', '2');

    await newest.resolve({ quote: {} });
    expectLinkOf('shop', 'INV-1', '2');
    await arrive(older);
    expectLinkOf('shop', 'INV-1', '2');
    expect(screen.queryByText(TECHNICAL)).not.toBeInTheDocument();
  });

  it.each(CHANGES)('drops the running answer when %s changes and waits for the next', async (field, value, shown) => {
    await openChecked('?recipient=shop');
    const older = openAnswer(mockGetInvoicePayment);
    await fillEntries('INV-1', '12.5');

    type(field, value);
    await older.resolve({ quote: {} });
    expectWaiting();

    const newest = openAnswer(mockGetInvoicePayment);
    await settle();
    expectWaiting();
    // a new recipient starts with empty fields
    if (field === 'John Doe') await fillEntries('INV-2', '3');
    expectWaiting();
    await newest.resolve({ quote: {} });
    expectLinkOf(...shown);
  });

  it.each(CHANGES)('copies no link right after a change of %s', async (field, value) => {
    await openChecked('?recipient=shop');
    await fillEntries('INV-1', '12.5');
    expectLinkOf('shop', 'INV-1', '12.5');

    // no timer runs in between
    type(field, value);
    expectWaiting();
  });

  it.each(CHANGES)('shows no failure of the entries before a change of %s', async (field, value) => {
    await openChecked('?recipient=shop');
    const older = openAnswer(mockGetInvoicePayment);
    await fillEntries('INV-1', '12.5');

    type(field, value);
    await older.reject({ statusCode: 409, message: 'Payment complete' });
    expect(screen.queryByText('Payment complete')).not.toBeInTheDocument();
    expectWaiting();
  });

  it('asks once for entries that are typed back before the other ones are checked', async () => {
    await openChecked('?recipient=shop');
    const answer = openAnswer(mockGetInvoicePayment);
    await fillEntries('INV-1', '12.5');

    type('Amount', '13');
    type('Amount', '12.5');
    await settle();
    expect(mockGetInvoicePayment).toHaveBeenCalledTimes(1);

    type('Amount', '13');
    await answer.resolve({ quote: {} });
    expectWaiting();
    type('Amount', '12.5');
    expectLinkOf('shop', 'INV-1', '12.5');
    await settle();
    expectLinkOf('shop', 'INV-1', '12.5');
    expect(mockGetInvoicePayment).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a found recipient', (answer: Answer) => answer.resolve({ currency: { name: 'EUR' } })],
    ['an unknown recipient', (answer: Answer) => answer.reject({ statusCode: 404, message: 'Not found' })],
  ])('keeps the newest recipient and its currency when %s before it arrives last', async (_name, arrive) => {
    await openChecked('');
    const older = openAnswer(mockGetPaymentRecipient);
    type('John Doe', 'first');
    await settle();
    type('John Doe', 'second');
    await settle();

    await arrive(older);
    expect(screen.getByText('CHF')).toBeInTheDocument();
    expect(screen.queryByText('EUR')).not.toBeInTheDocument();
    expect(screen.queryByText('first')).not.toBeInTheDocument();

    await fillEntries('INV-1', '12.5');
    expectLinkOf('second', 'INV-1', '12.5');
  });

  it.each([
    ['a quote', (answer: Answer) => answer.resolve({ quote: {} })],
    ['a failure', (answer: Answer) => answer.reject({ statusCode: 409, message: 'Payment complete' })],
  ])('checks the same entries again after a new lookup and drops %s from before it', async (_name, arrive) => {
    const { container } = await openChecked('?recipient=shop');
    const older = openAnswer(mockGetInvoicePayment);
    await fillEntries('INV-1', '12.5');

    type('John Doe', 'other');
    await settle();
    expect(spinner(container)).not.toBeInTheDocument();
    mockGetPaymentRecipient.mockResolvedValueOnce({ currency: { name: 'EUR' } });
    type('John Doe', 'shop');
    await settle();
    expect(screen.getByText('EUR')).toBeInTheDocument();

    const newest = openAnswer(mockGetInvoicePayment);
    await fillEntries('INV-1', '12.5');
    expect(mockGetInvoicePayment).toHaveBeenCalledTimes(2);
    await arrive(older);
    expect(screen.queryByText('Payment complete')).not.toBeInTheDocument();
    expectWaiting();
    await newest.resolve({ quote: {} });
    expectLinkOf('shop', 'INV-1', '12.5');
  });

  it('takes back the currency and the fields of a recipient as soon as another one is typed', async () => {
    await openChecked('?recipient=shop');
    expect(screen.getByText('CHF')).toBeInTheDocument();

    type('John Doe', 'other');
    expect(screen.queryByText('CHF')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Invoice ID')).toBeDisabled();
    expect(screen.getByPlaceholderText('Amount')).toBeDisabled();
  });

  // the check of an invoice opens it at the API
  it('opens no invoice of a new recipient with the entries typed for the one before', async () => {
    await openChecked('?recipient=shop');
    await fillEntries('INV-1', '12.5');

    type('John Doe', 'other');
    await settle();
    await settle();
    expect(mockGetPaymentRecipient).toHaveBeenLastCalledWith('other');
    expect(mockGetInvoicePayment).toHaveBeenCalledTimes(1);
    expectWaiting();
  });
});
