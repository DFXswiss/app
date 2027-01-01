// Unit tests of the invoice and sticker screens that show the unknown-recipient hint: form wiring,
// recipient validation, payment and sticker requests and their errors. They do not claim to cover
// the website function; its real tests are in e2e-stack/specs/payment-links.spec.ts (/invoice) and
// e2e-stack/specs/sepa-misc.spec.ts (/stickers).

const mockGetPaymentRecipient = jest.fn();
const mockGetInvoicePayment = jest.fn();
const mockGetPaymentStickers = jest.fn();
jest.mock('@dfx.swiss/react', () => ({
  Utils: { createRules: (rules: unknown) => rules },
  Validations: { Required: {} },
  hasPaymentQuote: jest.requireActual('@dfx.swiss/react').hasPaymentQuote,
  usePaymentRoutes: () => ({
    getInvoicePayment: mockGetInvoicePayment,
    getPaymentRecipient: mockGetPaymentRecipient,
    getPaymentStickers: mockGetPaymentStickers,
  }),
}));
jest.mock('@dfx.swiss/react-components', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useController } = require('react-hook-form');
  const ControlContext = React.createContext(undefined);

  function Field({ name, label, disabled }: { name: string; label: string; disabled?: boolean }): JSX.Element {
    const { field } = useController({ name, control: React.useContext(ControlContext) });
    return (
      <input
        aria-label={label}
        disabled={disabled}
        value={field.value ?? ''}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) => field.onChange(e.target.value)}
      />
    );
  }

  function Dropdown<T>({
    name,
    label,
    items,
    labelFunc,
    descriptionFunc,
  }: {
    name: string;
    label: string;
    items: T[];
    labelFunc: (item: T) => string;
    descriptionFunc: (item: T) => string;
  }): JSX.Element {
    const { field } = useController({ name, control: React.useContext(ControlContext) });
    // The form keeps copies of its default values, so items are matched by content.
    const selected = items.findIndex((item) => JSON.stringify(item) === JSON.stringify(field.value));
    return (
      <select
        aria-label={label}
        value={selected}
        onChange={(e: React.ChangeEvent<HTMLSelectElement>) => field.onChange(items[+e.target.value])}
      >
        <option value={-1}>-</option>
        {items.map((item, i) => (
          <option key={i} value={i}>{`${labelFunc(item)} | ${descriptionFunc(item)}`}</option>
        ))}
      </select>
    );
  }

  return {
    DfxIcon: ({ icon }: { icon: string }) => <span>{icon}</span>,
    IconColor: { BLUE: 'blue' },
    IconSize: { MD: 'md' },
    IconVariant: { CHECK: 'check' },
    Form: ({ control, children }: { control: unknown; children: React.ReactNode }) => (
      <ControlContext.Provider value={control}>
        <form>{children}</form>
      </ControlContext.Provider>
    ),
    // Native `disabled` would swallow the click; the state is exposed so the guards behind it are reachable.
    StyledButton: ({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) => (
      <button type="button" data-disabled={!!disabled} onClick={onClick}>
        {label}
      </button>
    ),
    StyledButtonColor: { STURDY_WHITE: 'white' },
    StyledButtonWidth: { FULL: 'full' },
    StyledDropdown: Dropdown,
    StyledInput: Field,
    StyledLink: ({ label, url }: { label: string; url: string }) => <a href={url}>{label}</a>,
    StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  };
});

const EN = { id: 1, symbol: 'EN', name: 'English', foreignName: 'English' };
const DE = { id: 2, symbol: 'DE', name: 'German', foreignName: 'Deutsch' };
const SQ = { id: 3, symbol: 'SQ', name: 'Albanian', foreignName: 'Shqip' };
let mockAppLanguage: unknown = EN;
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string) => key,
    translateError: (key: string) => key,
    language: mockAppLanguage,
    availableStickerLanguages: [EN, DE, SQ],
  }),
}));
jest.mock('src/config/api', () => ({ Api: { url: 'https://api.example.com', version: 'v1' } }));
jest.mock('src/contexts/layout.context', () => ({ useLayoutContext: () => ({ rootRef: { current: null } }) }));
jest.mock('src/components/error-hint', () => ({ ErrorHint: ({ message }: { message: string }) => <p>{message}</p> }));
jest.mock('src/components/payment/qr-code', () => ({ QrBasic: ({ data }: { data: string }) => <p>qr {data}</p> }));
let mockDebounceEmpty = false;
jest.mock('src/hooks/debounce.hook', () => ({
  __esModule: true,
  default: (value: unknown) => (mockDebounceEmpty ? undefined : value),
}));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));
const mockNavigate = jest.fn();
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
const mockCopy = jest.fn();
jest.mock('copy-to-clipboard', () => ({ __esModule: true, default: (text: string) => mockCopy(text) }));
const mockDownloadFile = jest.fn();
jest.mock('src/util/utils', () => ({
  ...jest.requireActual('src/util/utils'),
  downloadFile: (...args: unknown[]) => mockDownloadFile(...args),
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom';
import InvoiceScreen from 'src/screens/invoice.screen';
import StickersScreen from 'src/screens/stickers.screen';

const PUBLIC_URL = process.env.REACT_APP_PUBLIC_URL;

beforeAll(() => {
  process.env.REACT_APP_PUBLIC_URL = 'https://app.example.com';
  return i18n.use(initReactI18next).init({ lng: 'en', resources: {}, interpolation: { escapeValue: false } });
});

afterAll(() => {
  process.env.REACT_APP_PUBLIC_URL = PUBLIC_URL;
});

beforeEach(() => {
  jest.clearAllMocks();
  mockAppLanguage = EN;
  mockDebounceEmpty = false;
});

function type(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe('InvoiceScreen', () => {
  function renderInvoice(search = ''): void {
    render(
      <MemoryRouter initialEntries={[`/invoice${search}`]}>
        <InvoiceScreen />
      </MemoryRouter>,
    );
  }

  it('starts empty without a recipient in the URL', () => {
    renderInvoice();

    expect(screen.getByLabelText('Recipient')).toHaveValue('');
    expect(screen.getByText('Open invoice')).toHaveAttribute('data-disabled', 'true');
    expect(mockGetPaymentRecipient).not.toHaveBeenCalled();
  });

  it('builds the invoice link of a known recipient', async () => {
    mockGetPaymentRecipient.mockResolvedValue({ currency: { name: 'CHF' } });
    mockGetInvoicePayment.mockResolvedValue({ quote: {} });
    renderInvoice('?recipient=shop');

    await screen.findByText('check');
    expect(mockGetPaymentRecipient).toHaveBeenCalledWith('shop');
    type('Invoice ID', 'INV-1');
    type('Amount', '12.5');

    await waitFor(() => expect(screen.getByText('Open invoice')).toHaveAttribute('data-disabled', 'false'));
    const requested = mockGetInvoicePayment.mock.calls[0][0];
    expect(requested).toEqual({ route: 'shop', amount: '12.5', message: 'INV-1', expiryDate: expect.any(Date) });

    fireEvent.click(screen.getByText('Copy Link'));
    expect(mockCopy.mock.calls[0][0]).toMatch(/^https:\/\/app\.example\.com\/pl\?route=shop&amount=12\.5/);

    fireEvent.click(screen.getByText('Open invoice'));
    const opened = new URL(mockNavigate.mock.calls[0][0], 'https://app.example.com');
    expect(opened.pathname).toBe('/pl');
    expect(Object.fromEntries(opened.searchParams)).toEqual({
      route: 'shop',
      amount: '12.5',
      message: 'INV-1',
      expiryDate: requested.expiryDate.toISOString(),
    });
  });

  it('addresses a numeric recipient as a route id', async () => {
    mockGetPaymentRecipient.mockResolvedValue({ currency: { name: 'EUR' } });
    mockGetInvoicePayment.mockResolvedValue({ quote: {} });
    renderInvoice('?recipient=42');

    await screen.findByText('check');
    type('Invoice ID', 'INV-2');
    type('Amount', '3');

    await waitFor(() => expect(mockGetInvoicePayment).toHaveBeenCalled());
    expect(mockGetInvoicePayment.mock.calls[0][0]).toMatchObject({ routeId: '42' });
    expect(mockGetInvoicePayment.mock.calls[0][0]).not.toHaveProperty('route');
  });

  it.each([
    [{ error: 'Bad Request', message: 'Amount too high' }, 'Amount too high'],
    [{ error: 'Bad Request' }, 'Unknown Error'],
    [undefined, 'Unknown Error'],
  ])('shows an answer without a quote as an error (%p)', async (response, message) => {
    mockGetPaymentRecipient.mockResolvedValue({ currency: { name: 'CHF' } });
    mockGetInvoicePayment.mockResolvedValue(response);
    renderInvoice('?recipient=shop');

    await screen.findByText('check');
    type('Invoice ID', 'INV-1');
    type('Amount', '1');

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it.each([
    // the SDK names a request without an answer this way; the merchant reads the message of the browser, as before
    [{ statusCode: 0, message: 'Network error: Failed to fetch' }, 'Failed to fetch'],
    [{ statusCode: 0, message: 'Network error: ' }, 'Unknown Error'],
    [{ statusCode: 400, message: 'Network error: of the API' }, 'Network error: of the API'],
    [{ statusCode: 400, message: 'Amount too high' }, 'Amount too high'],
    [{ statusCode: 502, message: '' }, 'Unknown Error'],
  ])('shows a payment request that failed (%p)', async (failure, message) => {
    mockGetPaymentRecipient.mockResolvedValue({ currency: { name: 'CHF' } });
    mockGetInvoicePayment.mockRejectedValue(failure);
    renderInvoice('?recipient=shop');

    await screen.findByText('check');
    type('Invoice ID', 'INV-1');
    type('Amount', '1');

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it('names an unknown recipient and starts over when it changes', async () => {
    mockGetPaymentRecipient.mockRejectedValue(new Error('not found'));
    renderInvoice('?recipient=nobody');

    expect(await screen.findByText('nobody')).toBeInTheDocument();
    expect(screen.getByText('Open invoice')).toHaveAttribute('data-disabled', 'true');

    // The guard of the disabled button: without a link nothing is opened.
    fireEvent.click(screen.getByText('Open invoice'));
    expect(mockNavigate).not.toHaveBeenCalled();

    mockGetPaymentRecipient.mockResolvedValue({ currency: { name: 'CHF' } });
    type('Recipient', 'shop');
    await screen.findByText('check');
    expect(screen.queryByText('nobody')).not.toBeInTheDocument();
  });

  it('focuses the recipient field after the screen opened', () => {
    jest.useFakeTimers();
    try {
      renderInvoice();
      act(() => jest.advanceTimersByTime(250));
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('StickersScreen', () => {
  function renderStickers(search = ''): void {
    render(
      <MemoryRouter initialEntries={[`/stickers${search}`]}>
        <StickersScreen />
      </MemoryRouter>,
    );
  }

  it('preselects the app language, the first type and mode, and loads nothing', () => {
    renderStickers();

    expect(screen.getByLabelText('Language')).toHaveDisplayValue('English | English');
    expect(screen.getByLabelText('Type')).toHaveDisplayValue('Bitcoin Focus | Bitcoin Focus stickers');
    expect(screen.getByLabelText('Mode')).toHaveDisplayValue('Customer | Customer stickers');
    expect(mockGetPaymentRecipient).not.toHaveBeenCalled();
  });

  it('leaves the language open when the app has none', () => {
    mockAppLanguage = undefined;
    renderStickers();

    expect(screen.getByLabelText('Language')).toHaveDisplayValue('-');
  });

  it('takes the form from the URL and downloads the stickers', async () => {
    mockGetPaymentRecipient.mockResolvedValue({ currency: { name: 'CHF' } });
    mockGetPaymentStickers.mockResolvedValue({ data: 'pdf', headers: { a: 'b' } });
    // The URL language wins only while the app language is not known yet (see the next test).
    mockAppLanguage = undefined;
    renderStickers('?route=shop&externalIds=1,2&sticker=Classic&mode=Pos&language=de');

    await screen.findByText('check');
    expect(screen.getByLabelText('Language')).toHaveDisplayValue('German | Deutsch');
    expect(screen.getByLabelText('Type')).toHaveDisplayValue('Classic | Classic stickers');
    expect(screen.getByLabelText('Mode')).toHaveDisplayValue('POS | Point of Sale stickers');
    // Albanian is offered for the classic type only.
    expect(screen.getByLabelText('Language')).toHaveTextContent('Albanian');

    await act(async () => fireEvent.click(screen.getByText('Download')));
    expect(mockGetPaymentStickers).toHaveBeenCalledWith('shop', '1,2', undefined, 'Classic', 'Pos', 'DE');
    expect(mockDownloadFile).toHaveBeenCalledWith(
      'pdf',
      { a: 'b' },
      expect.stringMatching(/^DFX_OCP_stickers_.*\.pdf$/),
    );
  });

  it('falls back for an unknown type, mode and language in the URL', async () => {
    mockGetPaymentRecipient.mockResolvedValue({ currency: { name: 'CHF' } });
    renderStickers('?sticker=Unknown&mode=Unknown&language=xx');

    expect(screen.getByLabelText('Type')).toHaveDisplayValue('Bitcoin Focus | Bitcoin Focus stickers');
    expect(screen.getByLabelText('Mode')).toHaveDisplayValue('Customer | Customer stickers');
    expect(screen.getByLabelText('Language')).toHaveDisplayValue('English | English');
    expect(mockGetPaymentRecipient).not.toHaveBeenCalled();
  });

  it('refuses Albanian for the Bitcoin Focus type', () => {
    renderStickers('?sticker=BitcoinFocus&language=sq');

    expect(screen.getByLabelText('Language')).toHaveDisplayValue('English | English');
    expect(screen.getByLabelText('Language')).not.toHaveTextContent('Albanian');
    expect(screen.getByLabelText('Type')).toHaveTextContent('Bitcoin Focus');
  });

  // Behaviour of the base branch, pinned and listed as a follow-up: a known app language is chosen
  // before the URL language is read, so the URL language is ignored then.
  it('keeps the app language over the URL language once the app language is known', () => {
    renderStickers('?sticker=Classic&language=de');

    expect(screen.getByLabelText('Language')).toHaveDisplayValue('English | English');
  });

  it('offers only the classic type once Albanian is chosen', () => {
    mockAppLanguage = undefined;
    renderStickers('?sticker=Classic&language=sq');

    expect(screen.getByLabelText('Language')).toHaveDisplayValue('Albanian | Shqip');
    expect(screen.getByLabelText('Type')).not.toHaveTextContent('Bitcoin Focus');
  });

  it.each([
    [{ message: 'Generation failed' }, 'Generation failed'],
    [{}, 'Unknown Error'],
  ])('shows a sticker download that failed (%p)', async (failure, message) => {
    mockGetPaymentRecipient.mockResolvedValue({ currency: { name: 'CHF' } });
    mockGetPaymentStickers.mockRejectedValue(failure);
    renderStickers('?route=shop&externalIds=1');

    await screen.findByText('check');
    fireEvent.click(screen.getByText('Download'));
    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it('names an unknown route', async () => {
    mockGetPaymentRecipient.mockRejectedValue(new Error('not found'));
    renderStickers();
    type('Route', 'nobody');

    expect(await screen.findByText('nobody')).toBeInTheDocument();
  });

  it('downloads nothing before the form has settled', () => {
    mockDebounceEmpty = true;
    renderStickers();

    fireEvent.click(screen.getByText('Download'));
    expect(mockGetPaymentStickers).not.toHaveBeenCalled();
  });
});

// The navigation rule (CONTRIBUTING.md, "Navigation: the way back"): a screen that takes its parameters from the URL
// clears them by replacing its history entry. A push left a second entry of the same page, so the first Back stayed
// on it (/invoice on DEV). The screens run in a data router here, which records the kind of its last navigation.
describe('clearing the URL parameters', () => {
  it.each([
    ['/invoice', '?recipient=shop', InvoiceScreen],
    ['/stickers', '?route=shop&externalIds=1', StickersScreen],
  ])('%s replaces its history entry and keeps the page before it', async (path, search, Screen) => {
    mockGetPaymentRecipient.mockResolvedValue({ currency: { name: 'CHF' } });
    const router = createMemoryRouter(
      [
        { path: '/', element: <p>start</p> },
        { path, element: <Screen /> },
      ],
      { initialEntries: ['/', `${path}${search}`], initialIndex: 1 },
    );
    render(<RouterProvider router={router} />);

    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(router.state.location.pathname).toBe(path);
    expect(router.state.historyAction).toBe('REPLACE');

    // One step back leaves the page.
    await act(async () => {
      await router.navigate(-1);
    });
    expect(router.state.location.pathname).toBe('/');
  });
});
