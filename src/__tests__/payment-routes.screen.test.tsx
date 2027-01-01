import { ReactNode } from 'react';

const mockNavigate = jest.fn();
const mockUseLayoutOptions = jest.fn();
const mockUseAddressGuard = jest.fn();
const mockCopy = jest.fn();
const mockCreatePosLink = jest.fn();
const mockUpdatePaymentLink = jest.fn();
const mockUpdateUserPaymentLinksConfig = jest.fn();
const mockCancelPaymentLinkPayment = jest.fn();
const mockDeletePaymentRoute = jest.fn();
const mockCreatePaymentLink = jest.fn();
const mockCreatePaymentLinkPayment = jest.fn();

let mockWidth: number | undefined = 1000;
let mockIsInitialized = true;
let mockRenderQrSvg = true;
let mockAllowedCountries: { symbol: string; name: string }[] | undefined;
let mockUserContext: { user?: any; isUserLoading: boolean } = { isUserLoading: false };
let mockRoutesContext: Record<string, any> = {};

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { LIGHTNING: 'Lightning', ETHEREUM: 'Ethereum', POLYGON: 'Polygon', BITCOIN: 'Bitcoin' },
  MinCompletionStatus: {
    TX_RECEIVED: 'TxReceived',
    TX_MEMPOOL: 'TxMempool',
    TX_BLOCKCHAIN: 'TxBlockchain',
    TX_COMPLETED: 'TxCompleted',
  },
  PaymentLinkMode: { SINGLE: 'Single', MULTIPLE: 'Multiple', PUBLIC: 'Public' },
  PaymentLinkPaymentMode: { SINGLE: 'Single', MULTIPLE: 'Multiple' },
  PaymentLinkPaymentStatus: { PENDING: 'Pending', COMPLETED: 'Completed', CANCELLED: 'Cancelled', EXPIRED: 'Expired' },
  PaymentLinkStatus: { ACTIVE: 'Active', INACTIVE: 'Inactive' },
  PaymentStandardType: {
    OPEN_CRYPTO_PAY: 'OpenCryptoPay',
    LIGHTNING_BOLT11: 'LightningBolt11',
    PAY_TO_ADDRESS: 'PayToAddress',
  },
  usePaymentRoutes: () => ({ createPosLink: mockCreatePosLink }),
  usePaymentRoutesContext: () => mockRoutesContext,
  useUserContext: () => mockUserContext,
  Utils: { createRules: (rules: unknown) => rules },
  Validations: {
    Required: { required: { value: true, message: 'required' } },
    Custom: (validator: (value: any) => true | string) => ({ validate: validator }),
  },
}));

jest.mock('@dfx.swiss/react-components', () => {
  const React = jest.requireActual('react');
  const { useController } = jest.requireActual('react-hook-form');

  const Stack = ({ children }: { children?: ReactNode }) => <div>{children}</div>;

  // like the real Form: hands control and the rule of its name to every named field
  const Form = ({ children, control, rules }: { children?: ReactNode; control: unknown; rules?: any }) => {
    const enrich = (nodes: ReactNode): ReactNode =>
      React.Children.map(nodes, (node: any) => {
        if (!React.isValidElement(node)) return node;
        const element = node as any;
        const props: any = { children: enrich(element.props.children) };
        if (element.props.name) {
          props.control = control;
          props.rules = rules?.[element.props.name];
        }
        return React.cloneElement(element, props);
      });
    return <div data-testid="form">{enrich(children)}</div>;
  };

  const StyledInput = ({ name, label, control, rules, prefix }: any) => {
    const { field } = useController({ name, control, rules });
    return (
      <label>
        {label}
        {prefix && <span data-testid={`prefix-${name}`}>{prefix}</span>}
        <input aria-label={name} value={field.value ?? ''} onChange={(e) => field.onChange(e.target.value)} />
      </label>
    );
  };

  const StyledDateAndTimePicker = ({ name, control, rules }: any) => {
    const { field } = useController({ name, control, rules });
    return (
      <input
        aria-label={name}
        value={field.value ? (field.value as Date).toISOString() : ''}
        onChange={(e) => field.onChange(e.target.value ? new Date(e.target.value) : undefined)}
      />
    );
  };

  const StyledDropdown = ({ name, label, control, rules, items, labelFunc, descriptionFunc }: any) => {
    const { field, fieldState } = useController({ name, control, rules });
    return (
      <div data-testid={`dropdown-${name}`} data-label={label} data-value={JSON.stringify(field.value)}>
        {/* like the real dropdown button, leaving it marks the field as touched and validates it */}
        <button type="button" data-testid={`${name}-button`} onBlur={field.onBlur} />
        {fieldState.error && <span data-testid={`${name}-error`}>{fieldState.error.message}</span>}
        {items.map((item: unknown, index: number) => (
          <button key={index} type="button" data-testid={`${name}-${index}`} onClick={() => field.onChange(item)}>
            {labelFunc(item)}
            {descriptionFunc && ` (${descriptionFunc(item)})`}
          </button>
        ))}
      </div>
    );
  };

  const StyledDropdownMultiChoice = ({ name, control, rules, items, labelFunc }: any) => {
    const { field } = useController({ name, control, rules });
    const selected: unknown[] = field.value ?? [];
    return (
      <div data-testid={`dropdown-${name}`} data-value={JSON.stringify(field.value)}>
        {items.map((item: unknown, index: number) => (
          <button
            key={index}
            type="button"
            data-testid={`${name}-${index}`}
            onClick={() =>
              field.onChange(selected.includes(item) ? selected.filter((i) => i !== item) : [...selected, item])
            }
          >
            {labelFunc(item)}
          </button>
        ))}
      </div>
    );
  };

  // Like the real StyledSearchDropdown: a text selects the one item matchFunc accepts; any other text sets the value
  // to null and shows unmatchedMessage, an empty text sets null without it.
  const StyledSearchDropdown = ({
    name,
    control,
    rules,
    items,
    labelFunc,
    filterFunc,
    matchFunc,
    unmatchedMessage,
  }: any) => {
    const { field } = useController({ name, control, rules });
    const [search, setSearch] = React.useState('');
    return (
      <div data-testid={`dropdown-${name}`} data-value={JSON.stringify(field.value)}>
        <input
          aria-label={`${name}-search`}
          value={search}
          onChange={(e: any) => {
            const text = e.target.value;
            setSearch(text);
            const matches = items.filter((item: unknown) => matchFunc(item, text));
            field.onChange(matches.length === 1 ? matches[0] : null);
          }}
        />
        {field.value === null && search.trim() && <p data-testid={`${name}-unmatched`}>{unmatchedMessage}</p>}
        {items
          .filter((item: unknown) => filterFunc(item, search))
          .map((item: unknown, index: number) => (
            <button key={index} type="button" data-testid={`${name}-${index}`} onClick={() => field.onChange(item)}>
              {labelFunc(item)}
            </button>
          ))}
      </div>
    );
  };

  return {
    AlignContent: { RIGHT: 'right' },
    CopyButton: ({ onCopy }: { onCopy: () => void }) => (
      <button type="button" data-testid="copy" onClick={onCopy}>
        copy
      </button>
    ),
    DfxIcon: ({ icon }: { icon: string }) => <span data-testid={`dfx-icon-${icon}`} />,
    Form,
    IconSize: { SM: 'sm' },
    IconVariant: { EDIT: 'edit', SWAP: 'swap' },
    SpinnerSize: { LG: 'lg' },
    // data-type is the type the screen passes on to the native button (the real StyledButton renders it as type)
    StyledButton: ({ label, onClick, hidden, disabled, isLoading, type }: any) =>
      hidden ? null : (
        <button
          type="button"
          data-type={type ?? 'button'}
          onClick={onClick}
          disabled={disabled || isLoading}
          data-loading={String(!!isLoading)}
        >
          {label}
        </button>
      ),
    StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
    StyledButtonWidth: { FULL: 'full' },
    StyledCollapsible: ({ children, titleContent, isExpanded }: any) => (
      <div data-testid="collapsible" data-expanded={String(isExpanded)}>
        <div data-testid="collapsible-title">{titleContent}</div>
        {children}
      </div>
    ),
    StyledDataTable: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    StyledDataTableExpandableRow: ({
      label,
      children,
      expansionItems,
      expansionContent,
      isExpanded,
      discreet,
      isLoading,
    }: any) => (
      <div
        data-testid={`expand-${label}`}
        data-expanded={String(isExpanded)}
        data-discreet={String(discreet)}
        data-loading={String(!!isLoading)}
      >
        {children}
        {expansionItems?.map((item: { label: string; text: string; onClick?: () => void }) => (
          <button key={item.label} type="button" data-testid={`item-${label}-${item.label}`} onClick={item.onClick}>
            {item.text}
          </button>
        ))}
        {expansionContent}
      </div>
    ),
    StyledDataTableRow: ({ label, children }: any) => <div data-testid={`row-${label}`}>{children}</div>,
    StyledDateAndTimePicker,
    StyledDropdown,
    StyledDropdownMultiChoice,
    StyledHorizontalStack: Stack,
    StyledIconButton: ({ icon, onClick, isLoading }: any) => (
      <button type="button" data-testid={`icon-${icon}`} data-loading={String(!!isLoading)} onClick={onClick} />
    ),
    StyledInput,
    StyledLoadingSpinner: () => <div role="progressbar" />,
    StyledSearchDropdown,
    StyledVerticalStack: Stack,
  };
});

jest.mock('copy-to-clipboard', () => (text: string) => mockCopy(text));

jest.mock('react-i18next', () => ({
  Trans: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));

jest.mock('src/components/overlay/confirmation-overlay', () => ({
  ConfirmationOverlay: ({ messageContent, cancelLabel, confirmLabel, onCancel, onConfirm }: any) => (
    <div data-testid="confirmation">
      {messageContent}
      <button type="button" onClick={onCancel}>
        {cancelLabel}
      </button>
      <button type="button" onClick={onConfirm}>
        {confirmLabel}
      </button>
    </div>
  ),
}));

jest.mock('src/components/overlay/edit-overlay', () => {
  const React = jest.requireActual('react');
  return {
    EditOverlay: ({ label, prefill, onCancel, onEdit }: any) => {
      const [value, setValue] = React.useState(prefill ?? '');
      return (
        <div data-testid="edit-overlay">
          <input aria-label={label} value={value} onChange={(e: any) => setValue(e.target.value)} />
          <button type="button" onClick={onCancel}>
            edit-cancel
          </button>
          <button type="button" onClick={() => onEdit(value)}>
            edit-save
          </button>
        </div>
      );
    },
  };
});

jest.mock('src/components/payment/qr-code', () => ({
  QrBasic: ({ data }: { data: string }) =>
    mockRenderQrSvg ? (
      <svg data-testid="qr" data-data={data}>
        <rect fill="#072440" />
      </svg>
    ) : (
      <div data-testid="qr" data-data={data} />
    ),
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));

jest.mock('src/components/styled-link-button', () => ({
  StyledLinkButton: ({ label, href, isLoading }: { label: string; href: string; isLoading: boolean }) => (
    <a href={href} data-testid="pos-link" data-loading={String(isLoading)}>
      {label}
    </a>
  ),
}));

jest.mock('src/config/labels', () => ({
  PaymentQuoteStatusLabels: {
    TxReceived: 'Transaction received',
    TxMempool: 'Transaction in mempool',
    TxBlockchain: 'Transaction on blockchain',
    TxCompleted: 'Transaction completed',
  },
}));

jest.mock('src/contexts/layout.context', () => ({
  useLayoutContext: () => ({ rootRef: { current: null } }),
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string) => key,
    translateError: (key: string) => key,
    allowedCountries: mockAllowedCountries,
  }),
}));

jest.mock('src/contexts/wallet.context', () => ({
  useWalletContext: () => ({ isInitialized: mockIsInitialized }),
}));

jest.mock('src/contexts/window.context', () => ({
  useWindowContext: () => ({ width: mockWidth }),
}));

jest.mock('src/hooks/blockchain.hook', () => ({
  useBlockchain: () => ({ toString: (blockchain: string) => `chain ${blockchain}` }),
}));

jest.mock('src/hooks/guard.hook', () => ({
  useAddressGuard: (...args: unknown[]) => mockUseAddressGuard(...args),
}));

jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (...args: unknown[]) => mockUseLayoutOptions(...args),
}));

let mockWithRouter = false;
jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () =>
    mockWithRouter ? jest.requireActual('src/hooks/navigation.hook').useNavigation() : { navigate: mockNavigate },
}));
jest.mock('src/contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ params: {}, setRedirectPath: jest.fn() }),
}));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { FeatureFlags } from 'src/config/feature-flags';
import PaymentRoutesScreen from 'src/screens/payment-routes.screen';

// --- fixtures --- //

const config = {
  standards: ['OpenCryptoPay', 'LightningBolt11'],
  minCompletionStatus: 'TxMempool',
  displayQr: true,
  fee: 0.002,
  paymentTimeout: 60,
  cancellable: true,
};

const buyRoute = {
  id: 7,
  asset: { name: 'BTC', blockchain: 'Bitcoin' },
  bankUsage: 'ABCD-1234-EFGH',
  volume: 100,
  annualVolume: 1000,
};

const sellRoute = {
  id: 12,
  currency: { name: 'CHF' },
  iban: 'CH9300762011623852957',
  deposit: { address: '0x1111111111111111111111111111111111111111', blockchains: ['Ethereum', 'Polygon'] },
  volume: 200,
  annualVolume: 2000,
};

const sellRouteLowId = { ...sellRoute, id: 3, currency: { name: 'EUR' }, iban: 'DE89370400440532013000' };

// a sell route on a switched-off chain: the API sends it without deposit (backend sell.controller.ts)
const sellRouteWithoutDeposit = { ...sellRoute, id: 13, deposit: undefined };

const swapRoute = {
  id: 21,
  asset: { name: 'USDT', blockchain: 'Ethereum' },
  deposit: { address: 'bc1qswapdeposit0000000000000000000000000', blockchains: ['Bitcoin'] },
  volume: 300,
  annualVolume: 3000,
};

// a swap route on a switched-off chain: the API sends it without deposit (backend swap.controller.ts)
const swapRouteWithoutDeposit = { ...swapRoute, id: 22, deposit: undefined };

const recipient = {
  name: 'Shop AG',
  address: { street: 'Main', houseNumber: '1', zip: '8000', city: 'Zurich', country: 'CH' },
  phone: '+41 44 000 00 00',
  mail: 'shop@example.com',
  website: 'shop.example.com',
};

function link(overrides: Record<string, unknown> = {}): any {
  return {
    id: 'pl1',
    routeId: '12',
    externalId: 'ext-1',
    label: 'Shop',
    status: 'Active',
    mode: 'Public',
    lnurl: 'LNURL1DP68GURN8GHJ7',
    url: 'https://api.example.com/v1/lnurlp/pl1',
    recipient,
    config,
    payment: {
      id: 5,
      externalId: 'pay-1',
      mode: 'Single',
      amount: 10,
      currency: 'CHF',
      status: 'Pending',
      expiryDate: '2026-12-31T00:00:00.000Z',
    },
    ...overrides,
  };
}

const linkPending = link();
const linkCompleted = link({
  id: 'pl2',
  label: undefined,
  externalId: 'ext-2',
  mode: 'Multiple',
  recipient: undefined,
  config: { standards: null, minCompletionStatus: null, displayQr: false, cancellable: false },
  payment: { ...link().payment, externalId: undefined, status: 'Completed' },
});
const linkInactive = link({
  id: 'pl3',
  label: undefined,
  externalId: undefined,
  status: 'Inactive',
  mode: 'Single',
  recipient: { website: 'http://plain.example.com' },
  payment: undefined,
});
const linkActiveWithoutPayment = link({
  id: 'pl4',
  label: 'Kiosk',
  recipient: { name: 'Kiosk', website: 'https://kiosk.example.com' },
  payment: undefined,
  config: undefined,
});

const user = {
  accountId: 42,
  paymentLink: { active: true },
  activeAddress: { blockchains: ['Ethereum', 'Lightning'] },
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setContext(overrides: Record<string, any> = {}) {
  mockRoutesContext = {
    paymentRoutes: { buy: [buyRoute], sell: [sellRoute], swap: [swapRoute] },
    paymentLinks: [linkPending],
    paymentRoutesLoading: false,
    paymentLinksLoading: false,
    userPaymentLinksConfig: config,
    userPaymentLinksConfigLoading: false,
    updatePaymentLink: mockUpdatePaymentLink,
    updateUserPaymentLinksConfig: mockUpdateUserPaymentLinksConfig,
    cancelPaymentLinkPayment: mockCancelPaymentLinkPayment,
    deletePaymentRoute: mockDeletePaymentRoute,
    createPaymentLink: mockCreatePaymentLink,
    createPaymentLinkPayment: mockCreatePaymentLinkPayment,
    error: undefined,
    ...overrides,
  };
}

function lastLayout(): { title: string; onBack?: () => void } {
  const calls = mockUseLayoutOptions.mock.calls;
  return calls[calls.length - 1][0];
}

function goBack() {
  const { onBack } = lastLayout();
  expect(onBack).toBeDefined();
  act(() => onBack?.());
}

function linkCard(title: string): HTMLElement {
  const card = screen
    .getAllByTestId('collapsible-title')
    .find((t) => within(t).queryByText(title, { exact: true }))
    ?.closest('[data-testid="collapsible"]') as HTMLElement | null;
  if (!card) throw new Error(`no card ${title}`);
  return card;
}

function click(element: HTMLElement) {
  fireEvent.click(element);
}

// clicks a form button once the form's (asynchronous) validation has enabled it
async function press(label: string) {
  const button = screen.getByText(label);
  await waitFor(() => expect(button).toBeEnabled());
  await act(async () => fireEvent.click(button));
}

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function renderScreen() {
  return render(<PaymentRoutesScreen />);
}

// every listed link has loaded its POS link
async function settlePosLinks() {
  await waitFor(() =>
    screen
      .queryAllByTestId('pos-link')
      .forEach((pos) => expect(pos.getAttribute('href')).toMatch(/^https:\/\/pos\.example\.com\//)),
  );
}

const originalPublicUrl = process.env.REACT_APP_PUBLIC_URL;
const configuredQrByDevice = FeatureFlags.paymentPageQrByDevice;

afterAll(() => {
  FeatureFlags.paymentPageQrByDevice = configuredQrByDevice;
  if (originalPublicUrl === undefined) delete process.env.REACT_APP_PUBLIC_URL;
  else process.env.REACT_APP_PUBLIC_URL = originalPublicUrl;
});

beforeEach(() => {
  jest.clearAllMocks();
  // "QR code setting" below tests both positions
  FeatureFlags.paymentPageQrByDevice = false;
  process.env.REACT_APP_PUBLIC_URL = 'https://app.example.com';
  mockWidth = 1000;
  mockIsInitialized = true;
  mockRenderQrSvg = true;
  mockAllowedCountries = [
    { symbol: 'CH', name: 'Switzerland' },
    { symbol: 'DE', name: 'Germany' },
  ];
  mockUserContext = { user, isUserLoading: false };
  mockCreatePosLink.mockImplementation((id: string) => Promise.resolve({ url: `https://pos.example.com/${id}` }));
  mockUpdatePaymentLink.mockResolvedValue(undefined);
  mockUpdateUserPaymentLinksConfig.mockResolvedValue(undefined);
  mockCancelPaymentLinkPayment.mockResolvedValue(undefined);
  mockDeletePaymentRoute.mockResolvedValue(undefined);
  mockCreatePaymentLink.mockResolvedValue({ id: 'pl-new' });
  mockCreatePaymentLinkPayment.mockResolvedValue(undefined);
  Element.prototype.scrollIntoView = jest.fn();
  setContext();
});

// --- route lists --- //

describe('PaymentRoutesScreen route lists', () => {
  it('lists buy, sell and swap routes with their details and guards the address', async () => {
    renderScreen();

    expect(mockUseAddressGuard).toHaveBeenCalledWith('/login');
    expect(lastLayout().title).toBe('Payment routes');
    expect(lastLayout().onBack).toBeUndefined();

    expect(screen.getByText('Buy')).toBeInTheDocument();
    expect(screen.getByText('Sell')).toBeInTheDocument();
    expect(screen.getByText('Swap')).toBeInTheDocument();

    expect(screen.getByText('Route 7')).toBeInTheDocument();
    expect(screen.getByText('Bitcoin / BTC')).toBeInTheDocument();
    expect(screen.getByText('CHF / CH9300762011623852957')).toBeInTheDocument();
    expect(screen.getByText('Ethereum / USDT')).toBeInTheDocument();

    // sell route deposit
    const sellCard = screen.getByText('Route 12').closest('[data-testid="collapsible"]') as HTMLElement;
    expect(within(sellCard).getByTestId('row-Deposit address')).toBeInTheDocument();
    expect(within(sellCard).getByTestId('row-Deposit blockchains')).toHaveTextContent('chain Ethereum, chain Polygon');

    // swap route deposit
    const swapCard = screen.getByText('Route 21').closest('[data-testid="collapsible"]') as HTMLElement;
    expect(within(swapCard).getByTestId('row-Deposit blockchains')).toHaveTextContent('chain Bitcoin');

    // only the buy route has a copyable purpose of payment
    const buyCard = screen.getByText('Route 7').closest('[data-testid="collapsible"]') as HTMLElement;
    expect(within(buyCard).getByTestId('row-Purpose of payment')).toHaveTextContent('ABCD-1234-EFGH');
    click(within(buyCard).getByTestId('copy'));
    expect(mockCopy).toHaveBeenCalledWith('ABCD-1234-EFGH');
    expect(within(sellCard).queryByTestId('copy')).not.toBeInTheDocument();

    await settlePosLinks();
  });

  it('shows sell and swap routes the API sends without deposit', async () => {
    mockWidth = undefined;
    setContext({
      paymentRoutes: { buy: [], sell: [sellRouteWithoutDeposit], swap: [swapRouteWithoutDeposit] },
      paymentLinks: [],
    });

    renderScreen();

    const sellCard = screen.getByText('Route 13').closest('[data-testid="collapsible"]') as HTMLElement;
    expect(within(sellCard).getByTestId('row-IBAN')).toHaveTextContent('CH9300762011623852957');
    expect(within(sellCard).queryByTestId('row-Deposit address')).not.toBeInTheDocument();
    expect(within(sellCard).queryByTestId('row-Deposit blockchains')).not.toBeInTheDocument();
    expect(within(sellCard).getByTestId('row-Volume')).toHaveTextContent('200 CHF');

    const swapCard = screen.getByText('Route 22').closest('[data-testid="collapsible"]') as HTMLElement;
    expect(within(swapCard).getByTestId('row-Asset')).toHaveTextContent('USDT');
    expect(within(swapCard).queryByTestId('row-Deposit address')).not.toBeInTheDocument();
    expect(within(swapCard).getByTestId('row-Annual volume')).toHaveTextContent('3000 CHF');

    expect(screen.queryByText('Buy')).not.toBeInTheDocument();
    expect(screen.queryByText('Payment Links')).not.toBeInTheDocument();
  });

  it('shows the deposit address of a sell route without a known width', () => {
    mockWidth = 0;
    setContext({ paymentRoutes: { buy: [], sell: [sellRoute], swap: [] }, paymentLinks: [] });

    renderScreen();

    expect(screen.getByTestId('row-Deposit address')).toBeInTheDocument();
    expect(screen.queryByText('Swap')).not.toBeInTheDocument();
  });

  it('shows the empty state when there are no routes', () => {
    setContext({ paymentRoutes: { buy: [], sell: [], swap: [] }, paymentLinks: [] });

    renderScreen();

    expect(screen.getByText('You have no payment routes yet')).toBeInTheDocument();
  });

  // GET /v1/route lists a sell route only while it is active and its chain sellable; the links of the account are
  // listed regardless and must show (full-stack case payment-links.spec.ts "/routes: Download QR code ...").
  it('shows the payment links of an account without a listed buy, sell or swap route', () => {
    setContext({ paymentRoutes: { buy: [], sell: [], swap: [] }, paymentLinks: [link()] });

    renderScreen();

    expect(screen.queryByText('You have no payment routes yet')).not.toBeInTheDocument();
    expect(screen.getByText('Payment Links')).toBeInTheDocument();
    expect(linkCard('Shop')).toBeInTheDocument();
  });

  it('shows only the actions while the routes are not known yet', () => {
    setContext({ paymentRoutes: undefined, paymentLinks: undefined });

    renderScreen();

    expect(screen.queryByText('You have no payment routes yet')).not.toBeInTheDocument();
    expect(screen.queryByText('Create Payment Link')).not.toBeInTheDocument();
    click(screen.getByText('Create Invoice'));
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/invoice' }, expect.anything());
  });

  // the real router and the real useNavigation, which carries the parameters of the URL to the next page
  it.each([
    [true, '?lang=de'],
    [false, '?recipient=shop&pay=1&lang=de'],
  ])('opens the invoice page without the parameters of a printed code (payer mode %s)', (payerMode, search) => {
    const configured = FeatureFlags.invoicePayerMode;
    FeatureFlags.invoicePayerMode = payerMode;
    mockWithRouter = true;
    setContext({ paymentRoutes: undefined, paymentLinks: undefined });
    try {
      const router = createMemoryRouter(
        [
          { path: '/routes', element: <PaymentRoutesScreen /> },
          { path: '/invoice', element: <p>invoice page</p> },
        ],
        { initialEntries: ['/routes?recipient=shop&pay=1&lang=de'] },
      );
      render(<RouterProvider router={router} />);
      click(screen.getByText('Create Invoice'));

      expect(router.state.location.pathname).toBe('/invoice');
      expect(router.state.location.search).toBe(search);
    } finally {
      mockWithRouter = false;
      FeatureFlags.invoicePayerMode = configured;
    }
  });

  it('shows the swap list when only swap routes exist', () => {
    setContext({ paymentRoutes: { buy: [], sell: [], swap: [swapRoute] }, paymentLinks: [] });

    renderScreen();

    expect(screen.getByText('Swap')).toBeInTheDocument();
    expect(screen.queryByText('You have no payment routes yet')).not.toBeInTheDocument();
  });
});

// --- loading and errors --- //

describe('PaymentRoutesScreen states', () => {
  it.each<[string, Record<string, any>, Record<string, any>]>([
    ['the payment link config', { userPaymentLinksConfigLoading: true }, {}],
    ['the user', {}, { isUserLoading: true }],
  ])('shows a spinner while %s loads', (_name, context, userContext) => {
    setContext(context);
    mockUserContext = { user, isUserLoading: false, ...userContext };

    renderScreen();

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('shows a spinner while the wallet is not initialized', () => {
    mockIsInitialized = false;

    renderScreen();

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it.each([{ paymentRoutesLoading: true }, { paymentLinksLoading: true }])(
    'shows a spinner while routes or links load (%o)',
    (context) => {
      setContext(context);

      renderScreen();

      expect(screen.getByRole('progressbar')).toBeInTheDocument();
      expect(screen.queryByText('Route 7')).not.toBeInTheDocument();
    },
  );

  it('shows an API error', () => {
    setContext({ error: 'Something failed' });

    renderScreen();

    expect(screen.getByTestId('error-hint')).toHaveTextContent('Something failed');
  });

  it('ignores a permission denied error of the API', () => {
    setContext({ error: 'permission denied' });

    renderScreen();

    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.getByText('Route 7')).toBeInTheDocument();
  });
});

// --- create payment link button --- //

describe('PaymentRoutesScreen create payment link button', () => {
  it.each<[string, Record<string, any>, any]>([
    ['without sell route', { paymentRoutes: { buy: [buyRoute], sell: [], swap: [] } }, user],
    ['with inactive payment links', {}, { ...user, paymentLink: { active: false } }],
    ['without Lightning address', {}, { ...user, activeAddress: { blockchains: ['Ethereum'] } }],
    ['without active address', {}, { ...user, activeAddress: undefined }],
  ])('is hidden %s', (_name, context, currentUser) => {
    setContext(context);
    mockUserContext = { user: currentUser, isUserLoading: false };

    renderScreen();

    expect(screen.queryByText('Create Payment Link')).not.toBeInTheDocument();
  });

  it('is hidden without user and hides the invoice while routes load during an update', () => {
    mockUserContext = { user: undefined, isUserLoading: false };
    setContext({ paymentLinks: [] });

    renderScreen();

    expect(screen.queryByText('Create Payment Link')).not.toBeInTheDocument();
    expect(screen.getByText('Create Invoice')).toBeInTheDocument();
  });
});

// --- delete route --- //

describe('PaymentRoutesScreen delete route', () => {
  it.each([
    ['Route 7', 'buy', 7],
    ['Route 12', 'sell', 12],
    ['Route 21', 'swap', 21],
  ])('deletes %s after confirmation and keeps the list while it reloads', async (title, type, id) => {
    const deletion = deferred<void>();
    mockDeletePaymentRoute.mockReturnValue(deletion.promise);
    const { rerender } = renderScreen();

    const card = screen.getByText(title).closest('[data-testid="collapsible"]') as HTMLElement;
    click(within(card).getByText('Delete'));

    expect(lastLayout().title).toBe('Delete payment route?');
    const confirmation = screen.getByTestId('confirmation');
    expect(confirmation).toHaveTextContent(`${type.toUpperCase()} route`);
    expect(confirmation).toHaveTextContent(`ID ${id}`);

    click(within(confirmation).getByText('Delete'));
    expect(mockDeletePaymentRoute).toHaveBeenCalledWith(id, type);

    // the routes reload while the deletion runs: the list stays with a loading delete button
    setContext({ paymentRoutesLoading: true });
    rerender(<PaymentRoutesScreen />);
    const reloadedCard = screen.getByText(title).closest('[data-testid="collapsible"]') as HTMLElement;
    expect(within(reloadedCard).getByText('Delete')).toHaveAttribute('data-loading', 'true');

    // once the deletion is done, the reload shows the spinner
    await act(async () => deletion.resolve());
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('cancels the deletion with the cancel button and with back', () => {
    renderScreen();

    click(
      within(screen.getByText('Route 7').closest('[data-testid="collapsible"]') as HTMLElement).getByText('Delete'),
    );
    click(within(screen.getByTestId('confirmation')).getByText('Cancel'));
    expect(screen.queryByTestId('confirmation')).not.toBeInTheDocument();

    click(
      within(screen.getByText('Route 7').closest('[data-testid="collapsible"]') as HTMLElement).getByText('Delete'),
    );
    goBack();
    expect(screen.queryByTestId('confirmation')).not.toBeInTheDocument();
    expect(mockDeletePaymentRoute).not.toHaveBeenCalled();
  });
});

// --- payment links --- //

describe('PaymentRoutesScreen payment links', () => {
  beforeEach(() => {
    setContext({ paymentLinks: [linkPending, linkCompleted, linkInactive, linkActiveWithoutPayment] });
  });

  it('shows the default configuration', async () => {
    renderScreen();

    const defaults = screen.getByTestId('expand-Default configuration');
    expect(within(defaults).getByTestId('item-Default configuration-Payment standards')).toHaveTextContent(
      'OpenCryptoPay, LightningBolt11',
    );
    expect(within(defaults).getByTestId('item-Default configuration-Min. completion status')).toHaveTextContent(
      'Transaction in mempool',
    );
    expect(within(defaults).getByTestId('item-Default configuration-Display QR code')).toHaveTextContent('Yes');
    expect(within(defaults).getByTestId('item-Default configuration-Fee')).toHaveTextContent('0.002');
    expect(within(defaults).getByTestId('item-Default configuration-Payment timeout (seconds)')).toHaveTextContent(
      '60',
    );
    expect(within(defaults).getByTestId('item-Default configuration-Payment cancellable')).toHaveTextContent('Yes');
    expect(defaults).toHaveAttribute('data-loading', 'false');
    await settlePosLinks();
  });

  it('shows a default configuration without values', async () => {
    setContext({ paymentLinks: [linkCompleted], userPaymentLinksConfig: {} });

    renderScreen();

    const defaults = screen.getByTestId('expand-Default configuration');
    expect(within(defaults).queryByTestId('item-Default configuration-Payment standards')).not.toBeInTheDocument();
    expect(within(defaults).getByTestId('item-Default configuration-Display QR code')).toHaveTextContent('No');
    expect(within(defaults).getByTestId('item-Default configuration-Payment cancellable')).toHaveTextContent('No');

    // the link config falls back to the (empty) defaults for its null fields
    const card = linkCard('ext-2');
    const configRow = within(card).getByTestId('expand-Configuration');
    expect(within(configRow).queryByTestId('item-Configuration-Payment standards')).not.toBeInTheDocument();
    expect(within(configRow).getByTestId('item-Configuration-Display QR code')).toHaveTextContent('No');
    await settlePosLinks();
  });

  it('shows every link with its title, details, recipient, payment and configuration', async () => {
    renderScreen();

    expect(screen.getByText('Payment Links')).toBeInTheDocument();

    // title: label, external ID, or the ID
    const pending = linkCard('Shop');
    const completed = linkCard('ext-2');
    const inactive = linkCard('Payment Link pl3');
    expect(within(pending).getAllByText('Payment route 12').length).toBeGreaterThan(0);

    // details
    expect(within(pending).getByTestId('row-ID')).toHaveTextContent('pl1');
    expect(within(pending).getByTestId('row-External ID')).toHaveTextContent('ext-1');
    expect(within(inactive).queryByTestId('row-External ID')).not.toBeInTheDocument();
    expect(within(pending).getByTestId('row-Label')).toHaveTextContent('Shop');
    expect(within(completed).getByTestId('row-Label')).toHaveTextContent('N/A');
    expect(within(pending).getByTestId('row-State')).toHaveTextContent('Active');
    expect(within(inactive).getByTestId('row-State')).toHaveTextContent('Inactive');
    expect(within(pending).getByTestId('row-Public')).toHaveTextContent('Yes');
    expect(within(completed).getByTestId('row-Public')).toHaveTextContent('No');

    // LNURL
    click(within(pending).getByTestId('item-LNURL-Link'));
    expect(mockCopy).toHaveBeenLastCalledWith(expect.stringContaining('pl?lightning=LNURL1DP68GURN8GHJ7'));
    click(within(pending).getByTestId('item-LNURL-LNURL'));
    expect(mockCopy).toHaveBeenLastCalledWith('LNURL1DP68GURN8GHJ7');
    click(within(pending).getByTestId('item-LNURL-LNURL decoded'));
    expect(mockCopy).toHaveBeenLastCalledWith('https://api.example.com/v1/lnurlp/pl1');

    // recipient
    const recipientRow = within(pending).getByTestId('expand-Recipient');
    expect(recipientRow).toHaveTextContent('Shop AG');
    expect(within(recipientRow).getByTestId('item-Recipient-Address')).toHaveTextContent('Main 1, 8000 Zurich, CH');
    expect(within(recipientRow).getByTestId('item-Recipient-Phone number')).toHaveTextContent('+41 44 000 00 00');
    expect(within(recipientRow).getByTestId('item-Recipient-Email address')).toHaveTextContent('shop@example.com');
    expect(within(completed).queryByTestId('expand-Recipient')).not.toBeInTheDocument();
    const inactiveRecipient = within(inactive).getByTestId('expand-Recipient');
    expect(within(inactiveRecipient).queryByTestId('item-Recipient-Name')).not.toBeInTheDocument();
    expect(within(inactiveRecipient).queryByTestId('item-Recipient-Address')).not.toBeInTheDocument();

    // payment
    const paymentRow = within(pending).getByTestId('expand-Payment');
    expect(within(paymentRow).getByTestId('item-Payment-ID')).toHaveTextContent('5');
    expect(within(paymentRow).getByTestId('item-Payment-External ID')).toHaveTextContent('pay-1');
    expect(within(paymentRow).getByTestId('item-Payment-Mode')).toHaveTextContent('Single');
    expect(within(paymentRow).getByTestId('item-Payment-Amount')).toHaveTextContent('10 CHF');
    expect(within(paymentRow).getByTestId('item-Payment-State')).toHaveTextContent('Pending');
    expect(within(paymentRow).getByTestId('item-Payment-Expiry date')).toHaveTextContent(
      new Date('2026-12-31T00:00:00.000Z').toLocaleString(),
    );
    expect(within(completed).getByTestId('item-Payment-External ID')).toHaveTextContent('-');
    expect(within(inactive).queryByTestId('expand-Payment')).not.toBeInTheDocument();

    // configuration: own values, and the defaults for null fields
    const pendingConfig = within(pending).getByTestId('expand-Configuration');
    expect(within(pendingConfig).getByTestId('item-Configuration-Min. completion status')).toHaveTextContent(
      'Transaction in mempool',
    );
    expect(within(pendingConfig).getByTestId('item-Configuration-Display QR code')).toHaveTextContent('Yes');
    expect(within(pendingConfig).getByTestId('item-Configuration-Payment cancellable')).toHaveTextContent('Yes');
    expect(within(pendingConfig).getByTestId('item-Configuration-Fee')).toHaveTextContent('0.002');
    const completedConfig = within(completed).getByTestId('expand-Configuration');
    expect(within(completedConfig).getByTestId('item-Configuration-Payment standards')).toHaveTextContent(
      'OpenCryptoPay, LightningBolt11',
    );
    expect(within(completedConfig).getByTestId('item-Configuration-Display QR code')).toHaveTextContent('No');
    expect(within(completedConfig).getByTestId('item-Configuration-Payment cancellable')).toHaveTextContent('No');

    // QR code of the LNURL
    expect(within(pending).getByTestId('qr').getAttribute('data-data')).toContain('lightning=LNURL1DP68GURN8GHJ7');

    // nothing is expanded until the screen scrolls to a link
    expect(pending).toHaveAttribute('data-expanded', 'undefined');

    await settlePosLinks();
  });

  it('opens the recipient website as an absolute URL', async () => {
    const open = jest.spyOn(window, 'open').mockImplementation(() => null);
    renderScreen();

    click(within(linkCard('Shop')).getByTestId('item-Recipient-Website'));
    expect(open).toHaveBeenLastCalledWith('https://shop.example.com', '_blank');

    click(within(linkCard('Payment Link pl3')).getByTestId('item-Recipient-Website'));
    expect(open).toHaveBeenLastCalledWith('http://plain.example.com', '_blank');

    click(within(linkCard('Kiosk')).getByTestId('item-Recipient-Website'));
    expect(open).toHaveBeenLastCalledWith('https://kiosk.example.com', '_blank');

    open.mockRestore();
    await settlePosLinks();
  });

  it('shows the actions that fit the status and payment of each link', async () => {
    renderScreen();

    // active with pending payment: cancel payment and no new payment or deactivation
    const pending = linkCard('Shop');
    expect(within(pending).queryByText('Create payment')).not.toBeInTheDocument();
    expect(within(pending).getByText('Cancel payment')).toBeInTheDocument();
    expect(within(pending).queryByText('Deactivate')).not.toBeInTheDocument();
    expect(within(pending).queryByText('Activate')).not.toBeInTheDocument();

    // active with completed payment
    const completed = linkCard('ext-2');
    expect(within(completed).getByText('Create payment')).toBeInTheDocument();
    expect(within(completed).queryByText('Cancel payment')).not.toBeInTheDocument();
    expect(within(completed).getByText('Deactivate')).toBeInTheDocument();

    // active without payment
    const withoutPayment = linkCard('Kiosk');
    expect(within(withoutPayment).getByText('Create payment')).toBeInTheDocument();
    expect(within(withoutPayment).getByText('Deactivate')).toBeInTheDocument();

    // inactive
    const inactive = linkCard('Payment Link pl3');
    expect(within(inactive).queryByText('Create payment')).not.toBeInTheDocument();
    expect(within(inactive).queryByText('Cancel payment')).not.toBeInTheDocument();
    expect(within(inactive).queryByText('Deactivate')).not.toBeInTheDocument();
    expect(within(inactive).getByText('Activate')).toBeInTheDocument();

    await settlePosLinks();
  });

  it('switches status and mode and cancels a payment, with a loading state while it runs', async () => {
    const update = deferred<void>();
    mockUpdatePaymentLink.mockReturnValueOnce(update.promise);
    const { rerender } = renderScreen();

    click(within(linkCard('ext-2')).getByText('Deactivate'));
    expect(mockUpdatePaymentLink).toHaveBeenLastCalledWith({ status: 'Inactive' }, 'pl2');
    expect(within(linkCard('ext-2')).getByText('Deactivate')).toHaveAttribute('data-loading', 'true');

    // the links reload while the update runs: the list stays
    setContext({ paymentLinks: mockRoutesContext.paymentLinks, paymentLinksLoading: true });
    rerender(<PaymentRoutesScreen />);
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();

    // once the update is done, the reload shows the spinner
    await act(async () => update.resolve());
    expect(screen.getByRole('progressbar')).toBeInTheDocument();

    setContext({ paymentLinks: [linkPending, linkCompleted, linkInactive, linkActiveWithoutPayment] });
    rerender(<PaymentRoutesScreen />);
    expect(within(linkCard('ext-2')).getByText('Deactivate')).toHaveAttribute('data-loading', 'false');

    click(within(linkCard('Payment Link pl3')).getByText('Activate'));
    expect(mockUpdatePaymentLink).toHaveBeenLastCalledWith({ status: 'Active' }, 'pl3');

    click(within(linkCard('Shop')).getByTestId('icon-swap'));
    expect(mockUpdatePaymentLink).toHaveBeenLastCalledWith({ mode: 'Multiple' }, 'pl1');

    click(within(linkCard('ext-2')).getByTestId('icon-swap'));
    expect(mockUpdatePaymentLink).toHaveBeenLastCalledWith({ mode: 'Public' }, 'pl2');

    // the buttons of a link are busy while its mode changes
    await waitFor(() => expect(within(linkCard('Shop')).getByText('Cancel payment')).toBeEnabled());
    click(within(linkCard('Shop')).getByText('Cancel payment'));
    expect(mockCancelPaymentLinkPayment).toHaveBeenCalledWith('pl1');

    await waitFor(() =>
      expect(within(linkCard('Shop')).getByTestId('icon-swap')).toHaveAttribute('data-loading', 'false'),
    );
  });

  it('edits the label of a link and scrolls back to it', async () => {
    renderScreen();

    click(within(within(linkCard('Shop')).getByTestId('row-Label')).getByRole('button'));
    const overlay = screen.getByTestId('edit-overlay');
    expect(within(overlay).getByLabelText('Label')).toHaveValue('Shop');

    fireEvent.change(within(overlay).getByLabelText('Label'), { target: { value: 'Shop 2' } });
    await act(async () => click(within(overlay).getByText('edit-save')));

    expect(mockUpdatePaymentLink).toHaveBeenCalledWith({ label: 'Shop 2' }, 'pl1');
    expect(screen.queryByTestId('edit-overlay')).not.toBeInTheDocument();
    expect(linkCard('Shop')).toHaveAttribute('data-expanded', 'true');
    expect(linkCard('ext-2')).toHaveAttribute('data-expanded', 'false');
    expect(within(linkCard('Shop')).getByTestId('expand-Payment')).toHaveAttribute('data-expanded', 'true');
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth' }));
  });

  it('cancels the label editing of a link without label', async () => {
    renderScreen();

    click(within(within(linkCard('ext-2')).getByTestId('row-Label')).getByRole('button'));
    const overlay = screen.getByTestId('edit-overlay');
    expect(within(overlay).getByLabelText('Label')).toHaveValue('');

    click(within(overlay).getByText('edit-cancel'));

    expect(mockUpdatePaymentLink).not.toHaveBeenCalled();
    expect(linkCard('ext-2')).toHaveAttribute('data-expanded', 'true');
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled());
  });

  it('downloads the QR code as PNG named after the account and the external ID or the ID', async () => {
    const images: { onload?: () => void; src?: string }[] = [];
    const OriginalImage = window.Image;
    (window as any).Image = class {
      onload?: () => void;
      src?: string;
      constructor() {
        images.push(this);
      }
    };
    const context = { fillStyle: '', fillRect: jest.fn(), drawImage: jest.fn() };
    const getContext = jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => context) as any);
    const toDataURL = jest.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,QR');
    const anchors: HTMLAnchorElement[] = [];
    const anchorClick = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      anchors.push(this);
    });

    renderScreen();

    click(within(linkCard('Shop')).getByText('Download QR code'));
    expect(context.fillStyle).toBe('white');
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, 1000, 1000);
    expect(images[0].src).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(atob((images[0].src as string).split(',')[1])).toContain('#000000');
    act(() => images[0].onload?.());
    expect(context.drawImage).toHaveBeenCalledWith(images[0], 0, 0, 1000, 1000);
    expect(anchors[0].download).toBe('42_ext-1');
    expect(anchors[0].href).toBe('data:image/png;base64,QR');

    click(within(linkCard('Payment Link pl3')).getByText('Download QR code'));
    act(() => images[1].onload?.());
    expect(anchors[1].download).toBe('42_pl3');

    // without canvas context nothing is downloaded
    getContext.mockImplementation((() => null) as any);
    click(within(linkCard('Shop')).getByText('Download QR code'));
    expect(images).toHaveLength(2);

    window.Image = OriginalImage;
    getContext.mockRestore();
    toDataURL.mockRestore();
    anchorClick.mockRestore();
    await settlePosLinks();
  });

  it('replaces every space of the QR file name and writes it in lower case', async () => {
    const images: { onload?: () => void }[] = [];
    const OriginalImage = window.Image;
    (window as any).Image = class {
      onload?: () => void;
      constructor() {
        images.push(this);
      }
    };
    const context = { fillStyle: '', fillRect: jest.fn(), drawImage: jest.fn() };
    const getContext = jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => context) as any);
    const toDataURL = jest.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,QR');
    const anchors: HTMLAnchorElement[] = [];
    const anchorClick = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      anchors.push(this);
    });
    setContext({ paymentLinks: [link({ id: 'pl7', externalId: 'My Shop Till 2', label: 'Till' })] });

    renderScreen();

    click(within(linkCard('Till')).getByText('Download QR code'));
    act(() => images[0].onload?.());
    expect(anchors[0].download).toBe('42_my_shop_till_2');

    window.Image = OriginalImage;
    getContext.mockRestore();
    toDataURL.mockRestore();
    anchorClick.mockRestore();
    await settlePosLinks();
  });

  it('downloads nothing while the QR code is not rendered', async () => {
    mockRenderQrSvg = false;
    const createElement = jest.spyOn(document, 'createElement');
    renderScreen();
    createElement.mockClear();

    click(within(linkCard('Shop')).getByText('Download QR code'));

    expect(createElement).not.toHaveBeenCalledWith('canvas');
    createElement.mockRestore();
    await settlePosLinks();
  });

  it('opens the sticker of a link with and without external ID', async () => {
    const open = jest.spyOn(window, 'open').mockImplementation(() => null);
    renderScreen();

    click(within(linkCard('Shop')).getByText('Download sticker'));
    expect(open).toHaveBeenLastCalledWith(expect.stringContaining('/stickers?route=12&externalIds=ext-1'), '_blank');

    click(within(linkCard('Payment Link pl3')).getByText('Download sticker'));
    expect(open).toHaveBeenLastCalledWith(expect.stringMatching(/\/stickers\?route=12$/), '_blank');

    open.mockRestore();
    await settlePosLinks();
  });

  it('loads the POS link of each link and falls back to the local POS page', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const pos = deferred<{ url: string }>();
    mockCreatePosLink.mockImplementation((id: string) => {
      if (id === 'pl1') return pos.promise;
      // every request of pl3 fails
      return Promise.reject(new Error('no POS'));
    });
    setContext({ paymentLinks: [linkPending, linkInactive] });

    const { rerender } = renderScreen();

    const pendingLink = within(linkCard('Shop')).getByTestId('pos-link');
    expect(pendingLink).toHaveAttribute('href', `${window.location.origin}/pos/payment-link/pl1`);
    await waitFor(() => expect(consoleError).toHaveBeenCalledWith('Failed to fetch POS URL:', expect.any(Error)));

    await act(async () => pos.resolve({ url: 'https://pos.example.com/pl1' }));
    expect(within(linkCard('Shop')).getByTestId('pos-link')).toHaveAttribute('href', 'https://pos.example.com/pl1');

    // the failed link keeps the local POS page and is not requested again on later renders
    rerender(<PaymentRoutesScreen />);
    await act(async () => undefined);
    expect(within(linkCard('Payment Link pl3')).getByTestId('pos-link')).toHaveAttribute(
      'href',
      `${window.location.origin}/pos/payment-link/pl3`,
    );
    expect(mockCreatePosLink.mock.calls.filter(([id]) => id === 'pl3')).toHaveLength(1);

    // a link that is loading or loaded is not fetched again on later renders
    expect(mockCreatePosLink.mock.calls.filter(([id]) => id === 'pl1')).toHaveLength(1);
    const calls = mockCreatePosLink.mock.calls.length;
    rerender(<PaymentRoutesScreen />);
    expect(mockCreatePosLink).toHaveBeenCalledTimes(calls);
    consoleError.mockRestore();
  });
});

// --- payment link forms --- //

describe('PaymentRoutesScreen create payment link', () => {
  beforeEach(() => {
    setContext({
      paymentRoutes: { buy: [], sell: [sellRoute, sellRouteLowId], swap: [] },
      paymentLinks: [linkPending],
    });
  });

  it('creates a payment link with route, recipient, payment and configuration', async () => {
    renderScreen();

    click(screen.getByText('Create Payment Link'));
    expect(lastLayout().title).toBe('Payment Link: Route');

    // the route with the lowest ID is preselected
    await waitFor(() =>
      expect(screen.getByTestId('dropdown-routeId')).toHaveAttribute(
        'data-value',
        JSON.stringify({ id: '3', description: 'EUR / DE89370400440532013000' }),
      ),
    );
    expect(screen.getByTestId('routeId-0')).toHaveTextContent('12 (CHF / CH9300762011623852957)');
    click(screen.getByTestId('routeId-0'));
    type('externalId', 'shop-ext');
    type('label', 'My shop');
    expect(screen.queryByText('Skip')).not.toBeInTheDocument();
    await press('Next');

    // recipient
    expect(lastLayout().title).toBe('Payment Link: Recipient');
    expect(screen.getByText('Skip')).toBeInTheDocument();
    expect(screen.getByText('Next')).toBeDisabled();
    type('recipientName', 'Shop AG');
    type('recipientStreet', 'Main');
    type('recipientHouseNumber', '1');
    type('recipientZip', '8000');
    type('recipientCity', 'Zurich');
    type('recipientCountry-search', 'switz');
    expect(screen.queryByTestId('recipientCountry-1')).not.toBeInTheDocument();
    type('recipientCountry-search', 'de');
    click(screen.getByTestId('recipientCountry-0'));
    type('recipientCountry-search', 'switzerland');
    expect(screen.getByTestId('dropdown-recipientCountry')).toHaveAttribute(
      'data-value',
      JSON.stringify({ symbol: 'CH', name: 'Switzerland' }),
    );
    type('recipientPhone', '+41 44');
    type('recipientEmail', 'shop@example.com');
    type('recipientWebsite', 'shop.example.com');
    expect(screen.queryByText('Skip')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Next')).toBeEnabled());
    await press('Next');

    // payment
    expect(lastLayout().title).toBe('Payment Link: Payment');
    expect(screen.getByTestId('prefix-paymentAmount')).toHaveTextContent('CHF');
    expect(screen.getByText('Skip')).toBeInTheDocument();
    click(screen.getByText('Single'));
    type('paymentAmount', '12.5');
    type('paymentExternalId', 'inv-1');
    type('paymentExpiryDate', '2027-01-01T10:00:00.000Z');
    await waitFor(() => expect(screen.getByText('Next')).toBeEnabled());
    await press('Next');

    // configuration: prefilled with the defaults
    expect(lastLayout().title).toBe('Payment Link: Configuration');
    expect(screen.getByTestId('dropdown-configStandards')).toHaveAttribute(
      'data-value',
      JSON.stringify(config.standards),
    );
    expect(screen.getByTestId('configMinCompletionStatus-1')).toHaveTextContent('Transaction in mempool');
    expect(screen.getByTestId('configDisplayQr-1')).toHaveTextContent('No');
    click(screen.getByTestId('configStandards-0')); // deselect OpenCryptoPay
    click(screen.getByTestId('configCancellable-1')); // not cancellable
    await waitFor(() => expect(screen.getByText('Next')).toBeEnabled());
    await press('Next');

    // summary
    expect(lastLayout().title).toBe('Payment Link: Summary');
    expect(screen.getByTestId('row-Route ID')).toHaveTextContent('12');
    expect(screen.getByTestId('row-External ID')).toHaveTextContent('shop-ext');
    expect(screen.getByTestId('row-Label')).toHaveTextContent('My shop');
    const recipientSummary = screen.getByTestId('expand-Recipient');
    expect(recipientSummary).toHaveAttribute('data-expanded', 'true');
    expect(within(recipientSummary).getByTestId('item-Recipient-Address')).toHaveTextContent(
      'Main 1, 8000 Zurich, Switzerland',
    );
    expect(within(recipientSummary).getByTestId('item-Recipient-Website')).toHaveTextContent('shop.example.com');
    const configSummary = screen.getByTestId('expand-Configuration');
    expect(within(configSummary).getByTestId('item-Configuration-Payment standards')).toHaveTextContent(
      'LightningBolt11',
    );
    expect(within(configSummary).getByTestId('item-Configuration-Min. completion status')).toHaveTextContent(
      'Transaction in mempool',
    );
    expect(within(configSummary).getByTestId('item-Configuration-Display QR code')).toHaveTextContent('Yes');
    expect(within(configSummary).getByTestId('item-Configuration-Payment cancellable')).toHaveTextContent('No');
    expect(within(configSummary).getByTestId('item-Configuration-Payment timeout (seconds)')).toHaveTextContent('60');
    const paymentSummary = screen.getByTestId('expand-Payment');
    expect(paymentSummary).toHaveAttribute('data-expanded', 'true');
    expect(within(paymentSummary).getByTestId('item-Payment-Mode')).toHaveTextContent('Single');
    expect(within(paymentSummary).getByTestId('item-Payment-Amount')).toHaveTextContent('12.5 CHF');
    expect(within(paymentSummary).getByTestId('item-Payment-External ID')).toHaveTextContent('inv-1');

    await press('Create');

    expect(mockCreatePaymentLink).toHaveBeenCalledWith({
      routeId: 12,
      externalId: 'shop-ext',
      label: 'My shop',
      config: {
        recipient: {
          name: 'Shop AG',
          address: { street: 'Main', houseNumber: '1', zip: '8000', city: 'Zurich', country: 'CH' },
          phone: '+41 44',
          mail: 'shop@example.com',
          website: 'shop.example.com',
        },
        standards: ['LightningBolt11'],
        minCompletionStatus: 'TxMempool',
        displayQr: true,
        paymentTimeout: 60,
        cancellable: false,
      },
      payment: {
        mode: 'Single',
        amount: 12.5,
        externalId: 'inv-1',
        currency: 'CHF',
        expiryDate: new Date('2027-01-01T10:00:00.000Z'),
      },
    });

    // back on the list, the new link (not listed yet) is the one to scroll to
    expect(lastLayout().title).toBe('Payment routes');
    expect(linkCard('Shop')).toHaveAttribute('data-expanded', 'false');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 150)));
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it('skips recipient and payment and shows the missing values in the summary', async () => {
    renderScreen();

    click(screen.getByText('Create Payment Link'));
    await press('Next');

    click(screen.getByText('Skip'));
    expect(lastLayout().title).toBe('Payment Link: Payment');

    // expiry date is set by default, the remaining payment fields are empty
    type('paymentAmount', '5');
    click(screen.getByText('Skip'));
    expect(lastLayout().title).toBe('Payment Link: Configuration');
    click(screen.getByTestId('configDisplayQr-1'));
    await press('Next');

    expect(lastLayout().title).toBe('Payment Link: Summary');
    expect(screen.getByTestId('row-External ID')).toHaveTextContent('N/A');
    expect(screen.getByTestId('row-Label')).toHaveTextContent('N/A');
    const recipientSummary = screen.getByTestId('expand-Recipient');
    expect(recipientSummary).toHaveAttribute('data-discreet', 'true');
    expect(within(recipientSummary).getByTestId('item-Recipient-Name')).toHaveTextContent('N/A');
    expect(within(recipientSummary).getByTestId('item-Recipient-Address')).toHaveTextContent('N/A');
    expect(within(recipientSummary).getByTestId('item-Recipient-Phone number')).toHaveTextContent('N/A');
    expect(within(recipientSummary).getByTestId('item-Recipient-Email address')).toHaveTextContent('N/A');
    expect(within(recipientSummary).getByTestId('item-Recipient-Website')).toHaveTextContent('N/A');
    expect(screen.getByTestId('item-Configuration-Display QR code')).toHaveTextContent('No');
    const paymentSummary = screen.getByTestId('expand-Payment');
    expect(paymentSummary).toHaveAttribute('data-expanded', 'false');
    expect(paymentSummary).toHaveAttribute('data-discreet', 'true');
    expect(within(paymentSummary).getByTestId('item-Payment-Mode')).toHaveTextContent('N/A');
    expect(within(paymentSummary).getByTestId('item-Payment-External ID')).toHaveTextContent('N/A');
    expect(within(paymentSummary).getByTestId('item-Payment-Amount')).toHaveTextContent('N/A');
    expect(within(paymentSummary).getByTestId('item-Payment-Expiry date')).toHaveTextContent('N/A');

    // a failing creation shows the API error, then a generic one
    mockCreatePaymentLink.mockRejectedValueOnce({ message: 'Route not found' });
    await press('Create');
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Route not found');
    expect(screen.getByText('Create')).toHaveAttribute('data-loading', 'false');

    mockCreatePaymentLink.mockRejectedValueOnce({});
    await press('Create');
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error');

    // the error is gone on another step
    goBack();
    expect(lastLayout().title).toBe('Payment Link: Configuration');
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();

    mockCreatePaymentLink.mockResolvedValueOnce(undefined);
    await press('Next');
    await press('Create');
    expect(mockCreatePaymentLink).toHaveBeenLastCalledWith({
      routeId: 3,
      externalId: undefined,
      label: undefined,
      config: {
        standards: config.standards,
        minCompletionStatus: 'TxMempool',
        displayQr: false,
        paymentTimeout: 60,
        cancellable: true,
      },
    });

    // without a new link the screen scrolls to the last listed link
    expect(linkCard('Shop')).toHaveAttribute('data-expanded', 'true');
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth' }));
  });

  it('goes back step by step and closes the form from the first step', async () => {
    setContext({ paymentRoutes: { buy: [], sell: [sellRouteLowId, sellRoute], swap: [] }, paymentLinks: [] });
    renderScreen();

    click(screen.getByText('Create Payment Link'));
    // the route with the lowest ID is preselected, also when it is listed first
    await waitFor(() =>
      expect(screen.getByTestId('dropdown-routeId')).toHaveAttribute(
        'data-value',
        JSON.stringify({ id: '3', description: 'EUR / DE89370400440532013000' }),
      ),
    );
    await press('Next');
    expect(lastLayout().title).toBe('Payment Link: Recipient');

    goBack();
    expect(lastLayout().title).toBe('Payment Link: Route');

    goBack();
    expect(lastLayout().title).toBe('Payment routes');
  });

  it('skips the recipient after the payment was entered', async () => {
    renderScreen();

    click(screen.getByText('Create Payment Link'));
    await press('Next');
    type('recipientName', 'Shop');
    await waitFor(() => expect(screen.getByText('Next')).toBeEnabled());
    await press('Next');
    click(screen.getByText('Multiple'));
    type('paymentAmount', '3');
    type('paymentExternalId', 'p-1');
    await waitFor(() => expect(screen.getByText('Next')).toBeEnabled());

    goBack();
    type('recipientName', '');
    click(screen.getByText('Skip'));

    expect(lastLayout().title).toBe('Payment Link: Payment');
    expect(screen.getByTestId('dropdown-paymentMode')).toHaveAttribute('data-value', JSON.stringify('Multiple'));
  });

  it('cancels the summary and scrolls to nothing without links', async () => {
    setContext({ paymentRoutes: { buy: [], sell: [sellRoute], swap: [] }, paymentLinks: [] });
    renderScreen();

    click(screen.getByText('Create Payment Link'));
    await press('Next');
    click(screen.getByText('Skip'));
    click(screen.getByText('Skip'));
    await press('Next');
    // a plain button: as a submit button inside the form it would submit the form natively and reload the page
    expect(screen.getByText('Cancel')).toHaveAttribute('data-type', 'button');
    click(screen.getByText('Cancel'));

    expect(lastLayout().title).toBe('Payment routes');
    expect(mockCreatePaymentLink).not.toHaveBeenCalled();
  });
});

describe('PaymentRoutesScreen QR code setting', () => {
  it.each([
    [true, 'Always show QR code', 'Display QR code'],
    [false, 'Display QR code', 'Always show QR code'],
  ])('with paymentPageQrByDevice %s is called "%s" in every place', async (isOn, label, otherLabel) => {
    FeatureFlags.paymentPageQrByDevice = isOn;
    renderScreen();

    expect(screen.getByTestId(`item-Default configuration-${label}`)).toHaveTextContent('Yes');
    expect(screen.queryByTestId(`item-Default configuration-${otherLabel}`)).not.toBeInTheDocument();
    expect(within(linkCard('Shop')).getByTestId(`item-Configuration-${label}`)).toHaveTextContent('Yes');
    expect(within(linkCard('Shop')).queryByTestId(`item-Configuration-${otherLabel}`)).not.toBeInTheDocument();

    click(screen.getByText('Create Payment Link'));
    await press('Next');
    click(screen.getByText('Skip'));
    click(screen.getByText('Skip'));
    expect(screen.getByTestId('dropdown-configDisplayQr')).toHaveAttribute('data-label', label);
    click(screen.getByTestId('configDisplayQr-1'));
    await press('Next');

    expect(screen.getByTestId(`item-Configuration-${label}`)).toHaveTextContent('No');
    expect(screen.queryByTestId(`item-Configuration-${otherLabel}`)).not.toBeInTheDocument();

    // the field of the API keeps its name and its values
    await press('Create');
    expect(mockCreatePaymentLink).toHaveBeenCalledWith(
      expect.objectContaining({ config: expect.objectContaining({ displayQr: false }) }),
    );
  });
});

describe('PaymentRoutesScreen edit payment link', () => {
  beforeEach(() => {
    setContext({ paymentLinks: [linkPending, linkCompleted] });
  });

  it('edits the recipient of a link, prefilled with its data', async () => {
    renderScreen();

    click(within(linkCard('Shop')).getByText('Edit recipient'));
    expect(lastLayout().title).toBe('Payment Link: Recipient');
    await waitFor(() => expect(screen.getByLabelText('recipientName')).toHaveValue('Shop AG'));
    expect(screen.getByLabelText('recipientStreet')).toHaveValue('Main');
    expect(screen.getByTestId('dropdown-recipientCountry')).toHaveAttribute(
      'data-value',
      JSON.stringify({ symbol: 'CH', name: 'Switzerland' }),
    );
    expect(screen.queryByText('Next')).not.toBeInTheDocument();

    type('recipientCity', 'Bern');
    await press('Save');

    expect(mockUpdatePaymentLink).toHaveBeenCalledWith(
      {
        routeId: 12,
        config: {
          recipient: {
            name: 'Shop AG',
            address: { street: 'Main', houseNumber: '1', zip: '8000', city: 'Bern', country: 'CH' },
            phone: '+41 44 000 00 00',
            mail: 'shop@example.com',
            website: 'shop.example.com',
          },
          standards: config.standards,
          minCompletionStatus: 'TxMempool',
          displayQr: true,
          paymentTimeout: 60,
          cancellable: true,
        },
      },
      'pl1',
    );
    expect(linkCard('Shop')).toHaveAttribute('data-expanded', 'true');
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth' }));
  });

  it('edits the recipient without allowed countries and closes the form with back', async () => {
    mockAllowedCountries = undefined;
    renderScreen();

    click(within(linkCard('Shop')).getByText('Edit recipient'));
    expect(screen.getByLabelText('recipientName')).toHaveValue('');
    expect(screen.queryByTestId('recipientCountry-0')).not.toBeInTheDocument();

    goBack();
    expect(lastLayout().title).toBe('Payment routes');
  });

  it('edits the configuration of a link, prefilled with its config and the defaults', async () => {
    renderScreen();

    click(within(linkCard('ext-2')).getByText('Edit configuration'));
    expect(lastLayout().title).toBe('Payment Link: Configuration');
    await waitFor(() => expect(screen.getByTestId('dropdown-configDisplayQr')).toHaveAttribute('data-value', 'false'));
    expect(screen.getByTestId('dropdown-configStandards')).toHaveAttribute(
      'data-value',
      JSON.stringify(config.standards),
    );

    type('configPaymentTimeout', '120');
    await press('Save');

    expect(mockUpdatePaymentLink).toHaveBeenCalledWith(
      {
        routeId: 12,
        config: {
          standards: config.standards,
          minCompletionStatus: 'TxMempool',
          displayQr: false,
          paymentTimeout: 120,
          cancellable: false,
        },
      },
      'pl2',
    );
  });

  it('edits the configuration of a link when no sell route is listed', async () => {
    setContext({ paymentRoutes: { buy: [buyRoute], sell: [], swap: [] }, paymentLinks: [linkPending] });
    renderScreen();

    click(within(linkCard('Shop')).getByText('Edit configuration'));
    await press('Save');

    // the form is prefilled with the link's recipient and sends it along with the configuration
    expect(mockUpdatePaymentLink).toHaveBeenCalledWith(
      {
        routeId: undefined,
        externalId: undefined,
        label: undefined,
        config: {
          recipient,
          standards: config.standards,
          minCompletionStatus: 'TxMempool',
          displayQr: true,
          paymentTimeout: 60,
          cancellable: true,
        },
      },
      'pl1',
    );
  });

  it('creates a payment for a link and shows its errors', async () => {
    renderScreen();

    click(within(linkCard('ext-2')).getByText('Create payment'));
    expect(lastLayout().title).toBe('Payment Link: Payment');
    expect(screen.getByTestId('prefix-paymentAmount')).toHaveTextContent('CHF');
    expect(screen.getByText('Save')).toBeDisabled();

    click(screen.getByText('Single'));
    type('paymentAmount', '20');
    type('paymentExternalId', 'order-9');
    await waitFor(() => expect(screen.getByText('Save')).toBeEnabled());

    mockCreatePaymentLinkPayment.mockRejectedValueOnce({ message: 'Payment pending' });
    await press('Save');
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Payment pending');

    await press('Save');
    expect(mockCreatePaymentLinkPayment).toHaveBeenLastCalledWith(
      expect.objectContaining({ mode: 'Single', amount: 20, externalId: 'order-9', currency: 'CHF' }),
      'pl2',
    );
    expect(lastLayout().title).toBe('Payment routes');
  });

  it('creates a payment for a link whose route is not listed', async () => {
    setContext({
      paymentRoutes: { buy: [buyRoute], sell: [], swap: [] },
      paymentLinks: [link({ id: 'pl9', routeId: '99', payment: undefined, label: 'Other' })],
    });
    renderScreen();

    click(within(linkCard('Other')).getByText('Create payment'));
    expect(screen.queryByTestId('prefix-paymentAmount')).not.toBeInTheDocument();
    click(screen.getByText('Cancel'));
    expect(lastLayout().title).toBe('Payment routes');
  });
});

describe('PaymentRoutesScreen default configuration', () => {
  it('saves the default configuration', async () => {
    renderScreen();

    click(screen.getAllByText('Edit configuration')[0]);
    expect(lastLayout().title).toBe('Default configuration');
    expect(screen.getByTestId('dropdown-configStandards')).toHaveAttribute(
      'data-value',
      JSON.stringify(config.standards),
    );

    click(screen.getByTestId('configMinCompletionStatus-3'));
    await press('Save');

    expect(mockUpdateUserPaymentLinksConfig).toHaveBeenCalledWith({
      standards: config.standards,
      minCompletionStatus: 'TxCompleted',
      displayQr: true,
      paymentTimeout: 60,
      cancellable: true,
    });
    expect(lastLayout().title).toBe('Payment routes');
  });

  it('closes the default configuration with cancel and with back', () => {
    renderScreen();

    click(screen.getAllByText('Edit configuration')[0]);
    click(screen.getByText('Cancel'));
    expect(lastLayout().title).toBe('Payment routes');

    click(screen.getAllByText('Edit configuration')[0]);
    goBack();
    expect(lastLayout().title).toBe('Payment routes');
    expect(mockUpdateUserPaymentLinksConfig).not.toHaveBeenCalled();
  });

  it('keeps Enter in a field from submitting the form natively', () => {
    renderScreen();

    click(screen.getAllByText('Edit configuration')[0]);
    const timeout = screen.getByLabelText('configPaymentTimeout');

    // fireEvent returns false when a handler prevented the default action (the native submit)
    expect(fireEvent.keyDown(timeout, { key: 'Enter' })).toBe(false);
    expect(fireEvent.keyDown(timeout, { key: 'a' })).toBe(true);
    expect(fireEvent.keyDown(screen.getByText('Cancel'), { key: 'Enter' })).toBe(true);
    expect(mockUpdateUserPaymentLinksConfig).not.toHaveBeenCalled();
  });

  it.each([
    [{ message: 'Invalid config' }, 'Invalid config'],
    [{}, 'Unknown error'],
  ])('shows the error of a failed save in the open form (%o)', async (error, message) => {
    mockUpdateUserPaymentLinksConfig.mockRejectedValueOnce(error);
    renderScreen();

    click(screen.getAllByText('Edit configuration')[0]);
    await press('Save');

    // the form stays open with the error, so the user can try again
    expect(lastLayout().title).toBe('Default configuration');
    expect(screen.getByTestId('error-hint')).toHaveTextContent(message);
    expect(screen.getByText('Save')).toBeInTheDocument();

    // a second save that succeeds closes the form and shows the routes without the error
    await press('Save');
    expect(mockUpdateUserPaymentLinksConfig).toHaveBeenCalledTimes(2);
    expect(lastLayout().title).toBe('Payment routes');
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('keeps the open form, its values and the error while the configuration loads during a failed save', async () => {
    // the context of @dfx.swiss/react sets userPaymentLinksConfigLoading while it saves the configuration
    const save = deferred<void>();
    mockUpdateUserPaymentLinksConfig.mockReturnValueOnce(save.promise);
    const { rerender } = renderScreen();

    click(screen.getAllByText('Edit configuration')[0]);
    type('configPaymentTimeout', '90');
    await press('Save');

    setContext({ userPaymentLinksConfigLoading: true });
    rerender(<PaymentRoutesScreen />);
    expect(lastLayout().title).toBe('Default configuration');
    expect(screen.getByLabelText('configPaymentTimeout')).toHaveValue('90');

    setContext({ userPaymentLinksConfigLoading: false });
    rerender(<PaymentRoutesScreen />);
    await act(async () => save.reject({ message: 'Invalid config' }));

    expect(lastLayout().title).toBe('Default configuration');
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Invalid config');
    expect(screen.getByLabelText('configPaymentTimeout')).toHaveValue('90');
  });

  it('shows the spinner while the configuration loads and no form is open', () => {
    setContext({ userPaymentLinksConfigLoading: true });
    renderScreen();

    expect(screen.queryAllByText('Edit configuration')).toHaveLength(0);
  });

  it('leaves a failed save with cancel and shows the routes without the error', async () => {
    mockUpdateUserPaymentLinksConfig.mockRejectedValueOnce({ message: 'Invalid config' });
    renderScreen();

    click(screen.getAllByText('Edit configuration')[0]);
    await press('Save');
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Invalid config');

    click(screen.getByText('Cancel'));
    expect(lastLayout().title).toBe('Payment routes');
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.getAllByText('Edit configuration')[0]).toBeInTheDocument();
  });

  it('validates an empty configuration and takes the defaults once they are loaded', async () => {
    setContext({ userPaymentLinksConfig: undefined, paymentRoutes: undefined });
    const { rerender } = renderScreen();

    click(screen.getAllByText('Edit configuration')[0]);
    await waitFor(() => expect(screen.getByText('Save')).toBeDisabled());

    // the defaults arrive: every empty field takes its default, except the ones without a default
    setContext({
      userPaymentLinksConfig: { ...config, paymentTimeout: undefined },
      paymentRoutes: undefined,
    });
    rerender(<PaymentRoutesScreen />);
    await waitFor(() =>
      expect(screen.getByTestId('dropdown-configStandards')).toHaveAttribute(
        'data-value',
        JSON.stringify(config.standards),
      ),
    );
    expect(screen.getByLabelText('configPaymentTimeout')).toHaveValue('');
    expect(screen.getByText('Save')).toBeDisabled();

    type('configPaymentTimeout', '30');
    await waitFor(() => expect(screen.getByText('Save')).toBeEnabled());
    await press('Save');

    expect(mockUpdateUserPaymentLinksConfig).toHaveBeenCalledWith({
      standards: config.standards,
      minCompletionStatus: 'TxMempool',
      displayQr: true,
      paymentTimeout: 30,
      cancellable: true,
    });
  });

  it('fills an empty configuration by hand', async () => {
    setContext({ userPaymentLinksConfig: undefined });
    renderScreen();

    click(screen.getAllByText('Edit configuration')[0]);

    // leaving the yes/no dropdowns without a choice shows their validation errors
    fireEvent.blur(screen.getByTestId('configDisplayQr-button'));
    fireEvent.blur(screen.getByTestId('configCancellable-button'));
    expect(await screen.findByTestId('configDisplayQr-error')).toHaveTextContent('invalid configDisplayQr');
    expect(await screen.findByTestId('configCancellable-error')).toHaveTextContent('invalid configCancellable');

    click(screen.getByTestId('configStandards-2'));
    click(screen.getByTestId('configMinCompletionStatus-0'));
    type('configPaymentTimeout', '45');
    click(screen.getByTestId('configDisplayQr-1'));
    await waitFor(() => expect(screen.queryByTestId('configDisplayQr-error')).not.toBeInTheDocument());
    expect(screen.getByText('Save')).toBeDisabled();
    click(screen.getByTestId('configCancellable-0'));
    await waitFor(() => expect(screen.getByText('Save')).toBeEnabled());

    await press('Save');

    expect(mockUpdateUserPaymentLinksConfig).toHaveBeenCalledWith({
      standards: ['PayToAddress'],
      minCompletionStatus: 'TxReceived',
      displayQr: false,
      paymentTimeout: 45,
      cancellable: true,
    });
  });
});
