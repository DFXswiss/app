import { ReactNode } from 'react';

const mockGetRef = jest.fn();
const mockGetProfile = jest.fn();
const mockGetDetailTransactions = jest.fn();
const mockGetUnassignedTransactions = jest.fn();
const mockCall = jest.fn();
const mockNavigate = jest.fn();
const mockCopy = jest.fn();
const mockStartStep = jest.fn();
const mockSetWallet = jest.fn();
const mockChangeAddress = jest.fn();
const mockDownloadPdfFromString = jest.fn();

let mockSettings = {
  translate: (_namespace: string, key: string) => key,
  language: undefined as { symbol: string } | undefined,
};
let mockWindow = { width: 400 };
let mockAppHandling = { canClose: false, isEmbedded: false };
let mockWallet = { isInitialized: true };
let mockSession = { isLoggedIn: true };
let mockUserState: { user?: any; isUserLoading: boolean; userAddresses: any[] } = {
  user: undefined,
  isUserLoading: false,
  userAddresses: [],
};
// The account of the signed-in session (useAuthContext); makeUser's users belong to it unless a test names another one.
let mockSessionAccount = 1;
// The answer SessionUserProvider loaded for the current session itself (it has its own tests): loaded once per session,
// it does not follow the SDK's updates; undefined while it is not in. The screen reads it only while the SDK holds no
// user of the session's account.
let mockSessionUser: { user?: any } | undefined;
let mockLastLayoutOptions: { title: string; backButton: boolean; onBack?: () => void } | undefined;
const mockRootRef = { current: null };

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { ETHEREUM: 'Ethereum', BITCOIN: 'Bitcoin' },
  KycStepName: { PHONE_CHANGE: 'PhoneChange', ADDRESS_CHANGE: 'AddressChange', NAME_CHANGE: 'NameChange' },
  Utils: { formatAmount: (value?: number) => `${value ?? ''}` },
  useUserContext: () => ({ ...mockUserState, changeAddress: mockChangeAddress }),
  useAuthContext: () => ({ getAuthToken: () => undefined, session: { account: mockSessionAccount } }),
  useSessionContext: () => mockSession,
  useApi: () => ({ call: mockCall }),
  useUser: () => ({ getRef: mockGetRef, getProfile: mockGetProfile }),
  useTransaction: () => ({
    getDetailTransactions: mockGetDetailTransactions,
    getUnassignedTransactions: mockGetUnassignedTransactions,
  }),
}));

// the identity of the session as the app hands it out
let mockSessionIdentity: string | undefined;

jest.mock('src/contexts/session-user.context', () => ({
  useSessionUser: () => ({
    user: mockSessionUser?.user,
    isSettled: mockSessionUser !== undefined,
    session: mockSessionIdentity,
  }),
}));

jest.mock('@dfx.swiss/react-components', () => {
  const Passthrough = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const components = {
    __esModule: true,
    AlignContent: { RIGHT: 'right' },
    IconVariant: { EDIT: 'edit', ARROW_RIGHT: 'arrow-right' },
    SpinnerSize: { LG: 'large' },
    StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
    StyledButtonWidth: { FULL: 'full' },
    Form: ({ children, onSubmit }: { children?: ReactNode; onSubmit?: () => void }) => (
      <form data-testid={onSubmit ? 'pdf-form' : 'address-form'} onSubmit={onSubmit}>
        {children}
      </form>
    ),
    StyledVerticalStack: Passthrough,
    StyledDataTable: ({ label, children }: { label?: string; children?: ReactNode }) => (
      <section>
        {label && <h2>{label}</h2>}
        {children}
      </section>
    ),
    StyledDataTableRow: ({ label, children }: { label: string; children?: ReactNode }) => (
      <section data-testid="data-row">
        <span>{label}</span>
        {children}
      </section>
    ),
    StyledDataTableExpandableRow: ({
      label,
      children,
      expansionItems = [],
    }: {
      label: string;
      children?: ReactNode;
      expansionItems?: { label: string; text?: string; onClick?: () => void }[];
    }) => (
      <section>
        <span>{label}</span>
        {children}
        {expansionItems.map((item, index) => (
          <button key={`${item.label}-${index}`} type="button" onClick={item.onClick}>
            {item.label} {item.text}
          </button>
        ))}
      </section>
    ),
    StyledDropdown: ({
      name,
      items,
      labelFunc,
      descriptionFunc,
    }: {
      name: string;
      items: any[];
      labelFunc: (item: any) => ReactNode;
      descriptionFunc?: (item: any) => ReactNode;
    }) => (
      <div data-testid={`dropdown-${name}`}>
        {items.map((item, index) => (
          <span key={`${name}-${index}`}>
            {labelFunc(item)} {descriptionFunc?.(item)}
          </span>
        ))}
      </div>
    ),
    StyledInput: ({ name, type }: { name: string; type: string }) => <input name={name} type={type} />,
    StyledButton: ({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) => (
      <button type="button" onClick={onClick} disabled={disabled}>
        {label}
      </button>
    ),
    StyledIconButton: ({ onClick }: { onClick: () => void }) => (
      <button type="button" aria-label="edit" onClick={onClick}>
        edit
      </button>
    ),
    CopyButton: ({ onCopy }: { onCopy: () => void }) => (
      <button type="button" onClick={onCopy}>
        Copy
      </button>
    ),
    StyledLoadingSpinner: () => <div data-testid="spinner" />,
  };
  return components;
});

jest.mock('src/components/overlay/confirmation-overlay', () => ({
  ConfirmationOverlay: ({
    message,
    cancelLabel,
    confirmLabel,
    onCancel,
    onConfirm,
  }: {
    message: string;
    cancelLabel: string;
    confirmLabel: string;
    onCancel: () => void;
    onConfirm: () => Promise<void>;
  }) => (
    <div>
      <p>{message}</p>
      <button type="button" onClick={onCancel}>
        {cancelLabel}
      </button>
      <button type="button" onClick={() => void onConfirm()}>
        {confirmLabel}
      </button>
    </div>
  ),
}));

jest.mock('src/components/account/recommendations-section', () => ({
  RecommendationsSection: ({ setShowRecommendationModal }: { setShowRecommendationModal: (show: boolean) => void }) => (
    <button type="button" onClick={() => setShowRecommendationModal(true)}>
      Open invitation
    </button>
  ),
}));

jest.mock('src/components/kyc-status', () => ({ KycStatus: () => null }));

jest.mock('src/components/modal', () => ({
  Modal: ({ isOpen, children }: { isOpen: boolean; children?: ReactNode }) => (
    <div data-testid="modal" data-open={String(isOpen)}>
      {children}
    </div>
  ),
}));

jest.mock('copy-to-clipboard', () => ({
  __esModule: true,
  default: (...args: unknown[]) => mockCopy(...args),
}));

jest.mock('src/config/labels', () => ({
  addressLabel: (item: { address?: string }) => item.address ?? '',
}));

jest.mock('src/config/urls', () => ({ Urls: { referral: 'https://example.test/referral' } }));

jest.mock('src/util/utils', () => ({
  blankedAddress: (address: string) => address,
  downloadPdfFromString: (...args: unknown[]) => mockDownloadPdfFromString(...args),
  formatSwissDateTimeWithSeconds: (value: unknown) => String(value),
  sortAddressesByBlockchain: () => 0,
  url: ({ base, params }: { base: string; params: URLSearchParams }) => `${base}?${params.toString()}`,
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => mockSettings,
}));

jest.mock('src/contexts/window.context', () => ({
  useWindowContext: () => mockWindow,
}));

jest.mock('src/contexts/app-handling.context', () => ({
  useAppHandlingContext: () => mockAppHandling,
}));

jest.mock('src/contexts/wallet.context', () => ({
  useWalletContext: () => ({ ...mockWallet, setWallet: mockSetWallet }),
}));

jest.mock('src/contexts/layout.context', () => ({
  useLayoutContext: () => ({ rootRef: mockRootRef }),
}));

jest.mock('src/hooks/anchor.hook', () => ({ useAnchor: () => undefined }));
jest.mock('src/hooks/guard.hook', () => ({ useUserGuard: () => undefined }));
jest.mock('src/hooks/kyc-helper.hook', () => ({ useKycHelper: () => ({ startStep: mockStartStep }) }));
jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: { title: string; backButton: boolean; onBack?: () => void }) => {
    mockLastLayoutOptions = options;
  },
}));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

import { KycStepName } from '@dfx.swiss/react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import AccountScreen from '../screens/account.screen';
import { READ_RETRY_DELAYS_MS } from '../util/retried-read.util';

const VOLUMES = {
  buy: { total: 1, annual: 2 },
  sell: { total: 3, annual: 4 },
  swap: { total: 5, annual: 6 },
};

const ADDRESS_A = {
  address: '0xAA',
  blockchains: ['Ethereum', 'Bitcoin'],
  label: 'Primary',
  wallet: 'Wallet A',
};

const ADDRESS_B = {
  address: '0xBB',
  blockchains: ['Ethereum'],
  wallet: 'Wallet B',
};

function makeUser(overrides: Record<string, unknown> = {}): any {
  return {
    accountId: 1,
    activeAddress: ADDRESS_A,
    kyc: { level: 49 },
    volumes: VOLUMES,
    ...overrides,
  };
}

function dataRow(label: string): HTMLElement {
  const row = screen.getByText(label).closest('[data-testid="data-row"]');
  if (!row) throw new Error(`Missing row: ${label}`);
  return row as HTMLElement;
}

function balanceCalls(): unknown[][] {
  return mockCall.mock.calls.filter(([request]) => String(request.url).startsWith('balance/pdf?'));
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function renderLoaded(): Promise<ReturnType<typeof render>> {
  const view = render(<AccountScreen />);
  await waitFor(() => expect(screen.queryByTestId('spinner')).toBeNull());
  return view;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSettings = { translate: (_namespace: string, key: string) => key, language: undefined };
  mockWindow = { width: 400 };
  mockAppHandling = { canClose: false, isEmbedded: false };
  mockWallet = { isInitialized: true };
  mockSession = { isLoggedIn: true };
  mockUserState = { user: makeUser(), isUserLoading: false, userAddresses: [] };
  mockSessionAccount = 1;
  mockSessionUser = undefined;
  mockSessionIdentity = undefined;
  mockLastLayoutOptions = undefined;
  mockGetRef.mockResolvedValue(undefined);
  mockGetProfile.mockResolvedValue(undefined);
  mockGetDetailTransactions.mockResolvedValue([]);
  mockGetUnassignedTransactions.mockResolvedValue([]);
  mockChangeAddress.mockResolvedValue(undefined);
  mockCall.mockImplementation(({ url }: { url: string }) =>
    url === 'balance/pdf/blockchains' ? Promise.resolve([]) : Promise.resolve({ pdfData: 'JVBE' }),
  );
});

describe('loading and image', () => {
  it.each([
    ['the user is loading', true, true, true],
    ['the session is logged out', false, false, true],
  ])('keeps the spinner when %s', async (_name, isUserLoading, isLoggedIn, isInitialized) => {
    mockUserState = { user: makeUser(), isUserLoading, userAddresses: [] };
    mockSession = { isLoggedIn };
    mockWallet = { isInitialized };

    const { container } = render(<AccountScreen />);
    await settle();

    expect(screen.getByTestId('spinner')).toBeInTheDocument();
    expect(mockGetRef).not.toHaveBeenCalled();
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://dfx.swiss/images/app/berge.jpg');
  });

  it('keeps the spinner while the wallet is uninitialized after data settles', async () => {
    mockWallet = { isInitialized: false };

    render(<AccountScreen />);
    await waitFor(() => expect(mockGetProfile).toHaveBeenCalledTimes(1));
    await settle();

    expect(screen.getByTestId('spinner')).toBeInTheDocument();
  });

  it('shows pending loading and removes it after both profile promises resolve', async () => {
    let resolveRef: (value: undefined) => void = () => undefined;
    let resolveProfile: (value: undefined) => void = () => undefined;
    mockGetRef.mockReturnValue(
      new Promise((resolve) => {
        resolveRef = resolve;
      }),
    );
    mockGetProfile.mockReturnValue(
      new Promise((resolve) => {
        resolveProfile = resolve;
      }),
    );

    render(<AccountScreen />);
    expect(screen.getByTestId('spinner')).toBeInTheDocument();

    await act(async () => {
      resolveRef(undefined);
      resolveProfile(undefined);
    });

    await waitFor(() => expect(screen.queryByTestId('spinner')).toBeNull());
  });

  it('clears loading when referral and profile requests reject', async () => {
    mockGetRef.mockRejectedValue(new Error('referral'));
    mockGetProfile.mockRejectedValue(new Error('profile'));

    await renderLoaded();

    expect(screen.getByText('Activity')).toBeInTheDocument();
    expect(screen.queryByText('Profile')).toBeNull();
    expect(screen.queryByText('Referral')).toBeNull();
  });
});

describe('profile data and editing', () => {
  it('formats the complete profile and runs all edit outcomes', async () => {
    mockGetProfile.mockResolvedValue({
      mail: 'person@example.test',
      phone: '+41000000000',
      firstName: 'Ada',
      lastName: 'Lovelace',
      organizationName: 'Example Org',
      address: {
        street: 'Main Street',
        houseNumber: '7',
        zip: '8000',
        city: 'Zurich',
        country: { name: 'Switzerland' },
      },
    });

    await renderLoaded();

    expect(screen.getByText('Main Street 7, 8000 Zurich, Switzerland')).toBeInTheDocument();
    fireEvent.click(within(dataRow('Email')).getByRole('button', { name: 'edit' }));
    expect(mockNavigate).toHaveBeenCalledWith('/account/mail', { setRedirect: true });

    fireEvent.click(within(dataRow('Phone number')).getByRole('button', { name: 'edit' }));
    expect(mockLastLayoutOptions?.title).toBe('Change phone number');
    expect(screen.getByText('Do you really want to change your phone number?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(mockStartStep).toHaveBeenCalledWith(KycStepName.PHONE_CHANGE));

    fireEvent.click(within(dataRow('Name')).getByRole('button', { name: 'edit' }));
    expect(mockLastLayoutOptions?.title).toBe('Change name');
    const namePrompt = screen.getByText('Do you really want to change your name?');
    const nameDialog = namePrompt.parentElement;
    if (!nameDialog) throw new Error('missing name dialog');
    fireEvent.click(within(nameDialog).getByRole('button', { name: 'Cancel' }));

    fireEvent.click(within(dataRow('Address')).getByRole('button', { name: 'edit' }));
    expect(mockLastLayoutOptions?.title).toBe('Change address');
    expect(screen.getByText('Do you really want to change your address?')).toBeInTheDocument();
    act(() => mockLastLayoutOptions?.onBack?.());
    expect(screen.getByText('Activity')).toBeInTheDocument();
    expect(screen.getByText('Example Org')).toBeInTheDocument();
  });

  it.each([
    ['omits empty address parts', { address: { street: 'Side Road', city: 'Bern' } }, 'Side Road, Bern'],
    ['renders a last-name-only profile', { lastName: 'Single' }, 'Single'],
    ['renders an address-only profile', { address: { street: 'River Road', city: 'Basel' } }, 'River Road, Basel'],
  ])('%s', async (_name, profile, expected) => {
    mockGetProfile.mockResolvedValue(profile);

    await renderLoaded();

    expect(screen.getByText(expected)).toBeInTheDocument();
  });

  it('renders only the mail row for a mail-only profile', async () => {
    mockGetProfile.mockResolvedValue({ mail: 'only@example.test' });

    await renderLoaded();

    expect(screen.getByText('only@example.test')).toBeInTheDocument();
    expect(screen.queryByText('Phone number')).toBeNull();
    expect(screen.queryByText('Name')).toBeNull();
    expect(screen.queryByText('Address')).toBeNull();
    expect(screen.queryByText('Organization')).toBeNull();
  });

  it('skips a truthy profile without display fields', async () => {
    mockGetProfile.mockResolvedValue({});

    await renderLoaded();

    expect(screen.queryByText('Profile')).toBeNull();
  });

  it('skips an undefined profile', async () => {
    mockGetProfile.mockResolvedValue(undefined);

    await renderLoaded();

    expect(screen.queryByText('Profile')).toBeNull();
  });
});

describe('layout states', () => {
  it('covers standalone and embedded base layout options', async () => {
    mockAppHandling = { canClose: true, isEmbedded: false };
    const view = await renderLoaded();

    expect(mockLastLayoutOptions).toEqual({ title: 'Account', backButton: true, onBack: undefined });

    mockAppHandling = { canClose: true, isEmbedded: true };
    view.rerender(<AccountScreen />);
    // every page keeps its way back (CONTRIBUTING.md, "Navigation: the way back"), embedded as well
    expect(mockLastLayoutOptions).toEqual({ title: 'DFX', backButton: true, onBack: undefined });

    mockAppHandling = { canClose: false, isEmbedded: true };
    view.rerender(<AccountScreen />);
    expect(mockLastLayoutOptions).toEqual({ title: 'DFX', backButton: true, onBack: undefined });
  });

  it('opens and closes the recommendation layout state', async () => {
    mockUserState = {
      user: makeUser({ kyc: { level: 50 }, capabilities: { canRecommend: true } }),
      isUserLoading: false,
      userAddresses: [],
    };
    await renderLoaded();

    expect(screen.getByText('Recommendations')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open invitation' }));
    expect(mockLastLayoutOptions).toEqual(expect.objectContaining({ title: 'Create Invitation', backButton: true }));

    act(() => mockLastLayoutOptions?.onBack?.());
    expect(mockLastLayoutOptions).toEqual({ title: 'Account', backButton: true, onBack: undefined });
  });

  it('does not render recommendations when the API denies them', async () => {
    mockUserState = {
      user: makeUser({ kyc: { level: 50 }, capabilities: { canRecommend: false } }),
      isUserLoading: false,
      userAddresses: [],
    };
    await renderLoaded();

    expect(screen.queryByText('Recommendations')).toBeNull();
  });

  // The section follows the capability only: the level alone shows nothing, and an API without the capability hides
  // the section (it would refuse the recommendation anyway).
  it('does not render recommendations from the KYC level alone', async () => {
    mockUserState = { user: makeUser({ kyc: { level: 50 } }), isUserLoading: false, userAddresses: [] };
    await renderLoaded();

    expect(screen.queryByText('Recommendations')).toBeNull();
  });

  // A signed-in session that replaced another one keeps the previous account's user in the SDK's user context, and the
  // SDK loads no new one; the section follows the answer the new session loaded itself. Each case starts with one fixed
  // answer of the new session and the opposite answer in the SDK's stale user.
  it.each([
    ['renders', true],
    ['does not render', false],
  ])(
    '%s recommendations from the answer of the session, not from a user the SDK still holds from another account',
    async (_, canRecommend) => {
      mockSessionAccount = 2;
      mockUserState = {
        user: makeUser({ accountId: 1, kyc: { level: 50 }, capabilities: { canRecommend: !canRecommend } }),
        isUserLoading: false,
        userAddresses: [],
      };
      mockSessionUser = { user: makeUser({ accountId: 2, kyc: { level: 50 }, capabilities: { canRecommend } }) };
      await renderLoaded();

      expect(screen.queryByText('Recommendations') !== null).toBe(canRecommend);
    },
  );

  // A reload of the SDK user within the same session (a KYC step) reaches the section, while the session's own answer,
  // loaded once, stays fixed at the state from before; each case changes only the SDK user.
  it.each([
    ['renders', true],
    ['hides', false],
  ])('%s recommendations after a reload of the user within the session', async (_, canRecommend) => {
    mockSessionUser = { user: makeUser({ kyc: { level: 50 }, capabilities: { canRecommend: !canRecommend } }) };
    mockUserState = { user: mockSessionUser.user, isUserLoading: false, userAddresses: [] };
    const view = await renderLoaded();

    expect(screen.queryByText('Recommendations') !== null).toBe(!canRecommend);

    mockUserState = {
      user: makeUser({ kyc: { level: 50 }, capabilities: { canRecommend } }),
      isUserLoading: false,
      userAddresses: [],
    };
    view.rerender(<AccountScreen />);

    expect(screen.queryByText('Recommendations') !== null).toBe(canRecommend);
  });

  it('renders recommendations whenever the API allows them', async () => {
    mockUserState = {
      user: makeUser({ kyc: { level: 0 }, capabilities: { canRecommend: true } }),
      isUserLoading: false,
      userAddresses: [],
    };
    await renderLoaded();

    expect(screen.getByText('Recommendations')).toBeInTheDocument();
  });
});

describe('transactions', () => {
  it('sorts ascending input and maps every transaction text shape in the first five', async () => {
    mockGetDetailTransactions.mockResolvedValue([
      { id: 'id-input', date: '2020-01-01', inputAsset: 'IN', inputAmount: 1 },
      { uid: 'uid-output', date: '2021-01-01', outputAsset: 'OUT', outputAmount: 2 },
      {
        id: 'id-both',
        date: '2022-01-01',
        inputAsset: 'LEFT',
        inputAmount: 3,
        outputAsset: 'RIGHT',
        outputAmount: 4,
      },
    ]);
    mockGetUnassignedTransactions.mockResolvedValue([
      { id: 'id-empty', date: '2023-01-01' },
      { id: 'id-null-input', date: '2024-01-01', inputAsset: 'NULLIN', inputAmount: null },
      { id: 'id-sliced', date: '2019-01-01', outputAsset: 'SLICED', outputAmount: 9 },
    ]);

    await renderLoaded();
    await waitFor(() => expect(screen.getByText('Latest transactions')).toBeInTheDocument());

    expect(screen.getByRole('button', { name: /3 LEFT.*→.*4 RIGHT/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /NULLIN/ })).toBeInTheDocument();
    expect(screen.queryByText(/SLICED/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /1 IN/ }));
    fireEvent.click(screen.getByRole('button', { name: /2 OUT/ }));
    expect(mockNavigate).toHaveBeenCalledWith('/tx/id-input');
    expect(mockNavigate).toHaveBeenCalledWith('/tx/uid-output');
  });

  it('sorts descending input and formats a null output amount', async () => {
    mockGetDetailTransactions.mockResolvedValue([
      { id: 'newer', date: '2022-01-01', outputAsset: 'NULLOUT', outputAmount: null },
      { id: 'older', date: '2020-01-01', inputAsset: 'OLD', inputAmount: 1 },
    ]);

    await renderLoaded();
    await waitFor(() => expect(screen.getByRole('button', { name: /NULLOUT/ })).toBeInTheDocument());
  });

  it('omits latest transactions for an empty result', async () => {
    await renderLoaded();
    await settle();

    expect(screen.queryByText('Latest transactions')).toBeNull();
  });

  it('keeps transactions undefined when both requests reject', async () => {
    mockGetDetailTransactions.mockRejectedValue(new Error('detail'));
    mockGetUnassignedTransactions.mockRejectedValue(new Error('unassigned'));

    await renderLoaded();
    await settle();

    expect(screen.queryByText('Latest transactions')).toBeNull();
  });
});

// The page does not show a failed load of its parts, so one failed answer (a network error or a 5xx) left it without
// the part for good. Each of these reads is asked again by itself.
describe('a failed answer that can pass', () => {
  const unavailable = { statusCode: 503, message: 'Service Unavailable' };

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  // Lets the answers so far arrive, then the time pass, then the answers of what the time started.
  async function pass(ms: number): Promise<void> {
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
      jest.advanceTimersByTime(ms);
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
  }

  const blockchainReads = () => mockCall.mock.calls.filter(([request]) => request.url === 'balance/pdf/blockchains');

  it.each([
    ['the referral', mockGetRef],
    ['the profile', mockGetProfile],
    ['the transactions', mockGetDetailTransactions],
    ['the unassigned transactions', mockGetUnassignedTransactions],
  ])('asks for %s again by itself after a 503, once', async (_name, read) => {
    read.mockRejectedValueOnce(unavailable);
    render(<AccountScreen />);
    await pass(999);
    expect(read).toHaveBeenCalledTimes(1);

    await pass(1);
    expect(read).toHaveBeenCalledTimes(2);

    await pass(600_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('shows the latest transactions that came with the second answer', async () => {
    mockGetDetailTransactions
      .mockRejectedValueOnce(unavailable)
      .mockResolvedValue([{ id: 1, uid: 'T1', date: '2026-01-02T00:00:00.000Z', inputAmount: 1, outputAmount: 2 }]);
    render(<AccountScreen />);
    await pass(999);
    expect(screen.queryByText('Latest transactions')).toBeNull();

    await pass(1);
    expect(screen.getByText('Latest transactions')).toBeInTheDocument();
  });

  it('asks for the blockchains of the PDF report again by itself after a 503, once', async () => {
    let failures = 1;
    mockCall.mockImplementation(({ url }: { url: string }) => {
      if (url !== 'balance/pdf/blockchains') return Promise.resolve({ pdfData: 'JVBE' });
      return failures-- > 0 ? Promise.reject(unavailable) : Promise.resolve([]);
    });
    render(<AccountScreen />);
    await pass(999);
    expect(blockchainReads()).toHaveLength(1);

    await pass(1);
    expect(blockchainReads()).toHaveLength(2);

    await pass(600_000);
    expect(blockchainReads()).toHaveLength(2);
  });

  it.each([401, 403])('never asks again after the answer %s', async (statusCode) => {
    const refused = { statusCode, message: 'refused' };
    mockGetRef.mockRejectedValue(refused);
    mockGetProfile.mockRejectedValue(refused);
    mockGetDetailTransactions.mockRejectedValue(refused);
    mockGetUnassignedTransactions.mockRejectedValue(refused);
    mockCall.mockRejectedValue(refused);
    render(<AccountScreen />);
    await pass(600_000);

    for (const read of [mockGetRef, mockGetProfile, mockGetDetailTransactions, mockGetUnassignedTransactions]) {
      expect(read).toHaveBeenCalledTimes(1);
    }
    expect(blockchainReads()).toHaveLength(1);
  });

  it('gives up after a bounded number of tries and asks no more once the page is left', async () => {
    mockGetProfile.mockRejectedValue(unavailable);
    const view = render(<AccountScreen />);
    for (const delay of READ_RETRY_DELAYS_MS) await pass(delay);
    await pass(600_000);
    expect(mockGetProfile).toHaveBeenCalledTimes(READ_RETRY_DELAYS_MS.length + 1);
    view.unmount();

    mockGetRef.mockClear();
    mockGetRef.mockRejectedValue(unavailable);
    const left = render(<AccountScreen />);
    await pass(0);
    left.unmount();
    await pass(600_000);
    expect(mockGetRef).toHaveBeenCalledTimes(1);
  });
});

// The reads of the page are bound to the session: what was asked for the session before reaches no page of the next.
describe('a switch of the session while a read waits', () => {
  it('drops the late answers of the session before and shows the data of the session shown now', async () => {
    let answerProfile: (profile: unknown) => void = () => undefined;
    let answerTransactions: (list: unknown[]) => void = () => undefined;
    mockGetProfile.mockReturnValueOnce(new Promise((resolve) => (answerProfile = resolve)));
    mockGetDetailTransactions.mockReturnValueOnce(new Promise((resolve) => (answerTransactions = resolve)));
    mockSessionIdentity = 'first session';
    const view = render(<AccountScreen />);
    await waitFor(() => expect(mockGetProfile).toHaveBeenCalledTimes(1));
    expect(mockGetDetailTransactions).toHaveBeenCalledTimes(1);

    mockGetProfile.mockResolvedValue({ mail: 'second@example.test' });
    mockGetDetailTransactions.mockResolvedValue([
      { id: 2, uid: 'T2', date: '2026-01-02T00:00:00.000Z', inputAsset: 'SECOND', inputAmount: 1, outputAmount: 2 },
    ]);
    mockSessionIdentity = 'second session';
    view.rerender(<AccountScreen />);
    expect(await screen.findByText('second@example.test')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /SECOND/ })).toBeInTheDocument();

    await act(async () => {
      answerProfile({ mail: 'first@example.test' });
      answerTransactions([
        { id: 1, uid: 'T1', date: '2026-01-03T00:00:00.000Z', inputAsset: 'FIRST', inputAmount: 1, outputAmount: 2 },
      ]);
    });
    expect(screen.getByText('second@example.test')).toBeInTheDocument();
    expect(screen.queryByText('first@example.test')).toBeNull();
    expect(screen.getByRole('button', { name: /SECOND/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /FIRST/ })).toBeNull();
  });

  it('shows nothing of the session before when every read for the session shown now fails', async () => {
    mockUserState = { user: makeUser(), isUserLoading: false, userAddresses: [ADDRESS_A] };
    mockGetRef.mockResolvedValue({
      code: 'REF',
      commission: 0.25,
      volume: 12,
      credit: 1,
      paidCredit: 2,
      userCount: 3,
      activeUserCount: 4,
    });
    mockGetProfile.mockResolvedValue({ mail: 'first@example.test' });
    mockGetDetailTransactions.mockResolvedValue([
      { id: 1, uid: 'T1', date: '2026-01-03T00:00:00.000Z', inputAsset: 'FIRST', inputAmount: 1, outputAmount: 2 },
    ]);
    mockSessionIdentity = 'first session';
    const view = await renderLoaded();
    expect(screen.getByText('first@example.test')).toBeInTheDocument();
    expect(screen.getByText('25.00%')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /FIRST/ })).toBeInTheDocument();

    const refused = { statusCode: 400, message: 'refused' };
    mockGetRef.mockRejectedValue(refused);
    mockGetProfile.mockRejectedValue(refused);
    mockGetDetailTransactions.mockRejectedValue(refused);
    mockGetUnassignedTransactions.mockRejectedValue(refused);
    mockSessionIdentity = 'second session';
    view.rerender(<AccountScreen />);
    await waitFor(() => expect(mockGetProfile).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByTestId('spinner')).toBeNull());

    expect(screen.queryByText('first@example.test')).toBeNull();
    expect(screen.queryByText('25.00%')).toBeNull();
    expect(screen.queryByRole('button', { name: /FIRST/ })).toBeNull();
    expect(screen.queryByText('Latest transactions')).toBeNull();
  });
});

describe('address effects', () => {
  it('retains the selected form address across loading and a missing active address', async () => {
    mockUserState = {
      user: makeUser(),
      isUserLoading: false,
      userAddresses: [ADDRESS_A, ADDRESS_B],
    };
    const view = await renderLoaded();
    await waitFor(() => expect(screen.getByTestId('dropdown-address')).toBeInTheDocument());
    mockChangeAddress.mockClear();

    mockUserState = {
      user: makeUser({ activeAddress: { ...ADDRESS_B, address: '0xCC' } }),
      isUserLoading: true,
      userAddresses: [ADDRESS_A, ADDRESS_B],
    };
    view.rerender(<AccountScreen />);
    await settle();
    expect(mockChangeAddress).not.toHaveBeenCalled();

    mockUserState = {
      user: makeUser({ activeAddress: undefined }),
      isUserLoading: false,
      userAddresses: [ADDRESS_A, ADDRESS_B],
    };
    view.rerender(<AccountScreen />);

    await waitFor(() => expect(mockChangeAddress).toHaveBeenCalledWith(ADDRESS_A.address));
  });

  it('changes the stored address when the user disappears after a selection', async () => {
    mockUserState = {
      user: makeUser(),
      isUserLoading: false,
      userAddresses: [ADDRESS_A, ADDRESS_B],
    };
    const view = await renderLoaded();
    await waitFor(() => expect(screen.getByTestId('dropdown-address')).toBeInTheDocument());
    mockChangeAddress.mockClear();

    mockUserState = { user: undefined, isUserLoading: false, userAddresses: [ADDRESS_A, ADDRESS_B] };
    view.rerender(<AccountScreen />);

    await waitFor(() => expect(mockChangeAddress).toHaveBeenCalledWith(ADDRESS_A.address));
    await waitFor(() => expect(screen.queryByTestId('spinner')).toBeNull());
    expect(screen.getByTestId('dropdown-address')).toBeInTheDocument();
  });
});

describe('referral and account data', () => {
  it('renders referral details and copies the referral URL', async () => {
    mockUserState = {
      user: makeUser(),
      isUserLoading: false,
      userAddresses: [ADDRESS_A],
    };
    mockGetRef.mockResolvedValue({
      code: 'REF',
      commission: 0.25,
      volume: 12,
      credit: 1,
      paidCredit: 2,
      userCount: 3,
      activeUserCount: 4,
    });

    await renderLoaded();

    expect(screen.getByText('25.00%')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /User count 3/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Active user count 4/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(mockCopy).toHaveBeenCalledWith('https://example.test/referral?code=REF');
  });

  it('renders account totals safely without a user', async () => {
    mockUserState = { user: undefined, isUserLoading: false, userAddresses: [] };

    await renderLoaded();

    expect(screen.getByText('Activity')).toBeInTheDocument();
    expect(screen.queryByText('Referral')).toBeNull();
    expect(screen.queryByText('Recommendations')).toBeNull();
  });
});

describe('PDF report', () => {
  function useAddressesAndChains(
    chains: string[],
    activeAddress: typeof ADDRESS_A | typeof ADDRESS_B = ADDRESS_A,
  ): void {
    mockUserState = {
      user: makeUser({ activeAddress }),
      isUserLoading: false,
      userAddresses: [ADDRESS_A, ADDRESS_B],
    };
    mockCall.mockImplementation(({ url }: { url: string }) =>
      url === 'balance/pdf/blockchains' ? Promise.resolve(chains) : Promise.resolve({ pdfData: 'JVBE' }),
    );
  }

  it('renders both address descriptions and returns when a multi-chain form has no blockchain', async () => {
    useAddressesAndChains(['Ethereum', 'Bitcoin']);
    await renderLoaded();

    await waitFor(() => expect(screen.getByTestId('dropdown-blockchain')).toBeInTheDocument());
    expect(screen.getByTestId('dropdown-address')).toHaveTextContent('Primary');
    expect(screen.getByTestId('dropdown-address')).toHaveTextContent('Wallet B');
    expect(screen.getByTestId('dropdown-blockchain')).toHaveTextContent('Ethereum');
    expect(screen.getByTestId('dropdown-blockchain')).toHaveTextContent('Bitcoin');
    expect(screen.getByTestId('dropdown-currency')).toHaveTextContent('CHF');
    expect(screen.getByTestId('dropdown-currency')).toHaveTextContent('EUR');
    expect(screen.getByTestId('dropdown-currency')).toHaveTextContent('USD');

    fireEvent.submit(screen.getByTestId('pdf-form'));
    await settle();
    expect(balanceCalls()).toHaveLength(0);
  });

  it('uses one supported chain when the form blockchain is empty', async () => {
    useAddressesAndChains(['Ethereum'], ADDRESS_B);
    await renderLoaded();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'PDF Download Address Report' })).toBeInTheDocument(),
    );

    fireEvent.submit(screen.getByTestId('pdf-form'));

    await waitFor(() => expect(balanceCalls()).toHaveLength(1));
    await waitFor(() => expect(mockDownloadPdfFromString).toHaveBeenCalled());
    expect(String((balanceCalls()[0][0] as { url: string }).url)).toContain('blockchain=Ethereum');
  });

  it('uses the only supported chain, defaults language, downloads, and closes', async () => {
    useAddressesAndChains(['Ethereum'], ADDRESS_B);
    await renderLoaded();

    const openButton = await screen.findByRole('button', { name: 'PDF Download Address Report' });
    fireEvent.click(openButton);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));

    await waitFor(() => expect(mockDownloadPdfFromString).toHaveBeenCalled());
    expect(mockDownloadPdfFromString).toHaveBeenCalledWith(
      'JVBE',
      expect.stringMatching(/_DFX_Balance_Report_Ethereum\.pdf$/),
    );
    expect(String((balanceCalls()[0][0] as { url: string }).url)).toContain('blockchain=Ethereum');
    expect(String((balanceCalls()[0][0] as { url: string }).url)).toContain('language=EN');
    expect(screen.getByTestId('modal')).toHaveAttribute('data-open', 'false');
  });

  it.each([
    [{ message: 'nope' }, 'nope'],
    [{}, 'Unknown error'],
  ])('shows a report error %#', async (error, expected) => {
    useAddressesAndChains(['Ethereum'], ADDRESS_B);
    mockSettings = { translate: (_namespace: string, key: string) => key, language: { symbol: 'DE' } };
    mockCall.mockImplementation(({ url }: { url: string }) =>
      url === 'balance/pdf/blockchains' ? Promise.resolve(['Ethereum']) : Promise.reject(error),
    );
    await renderLoaded();

    fireEvent.click(await screen.findByRole('button', { name: 'PDF Download Address Report' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));

    expect(await screen.findByText(expected)).toBeInTheDocument();
    expect(String((balanceCalls()[0][0] as { url: string }).url)).toContain('language=DE');
  });

  it('returns before a report request when no address is selected', async () => {
    mockUserState = {
      user: makeUser({ activeAddress: undefined }),
      isUserLoading: false,
      userAddresses: [],
    };
    mockCall.mockImplementation(({ url }: { url: string }) =>
      url === 'balance/pdf/blockchains' ? Promise.resolve(['Ethereum']) : Promise.resolve({ pdfData: 'JVBE' }),
    );
    await renderLoaded();

    fireEvent.submit(screen.getByTestId('pdf-form'));
    await settle();

    expect(balanceCalls()).toHaveLength(0);
  });

  it('handles failure to load supported chains', async () => {
    mockCall.mockRejectedValue(new Error('chains'));

    await renderLoaded();
    await settle();

    expect(screen.queryByRole('button', { name: 'PDF Download Address Report' })).toBeNull();
  });

  it('uses PDF back and cancel handlers while the standalone back arm is false', async () => {
    useAddressesAndChains(['Ethereum', 'Bitcoin']);
    mockAppHandling = { canClose: false, isEmbedded: false };
    await renderLoaded();

    fireEvent.click(await screen.findByRole('button', { name: 'PDF Download Address Report' }));
    expect(mockLastLayoutOptions).toEqual(
      expect.objectContaining({ title: 'PDF Download Address Report', backButton: true }),
    );
    act(() => mockLastLayoutOptions?.onBack?.());
    expect(screen.getByTestId('modal')).toHaveAttribute('data-open', 'false');

    fireEvent.click(screen.getByRole('button', { name: 'PDF Download Address Report' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('modal')).toHaveAttribute('data-open', 'false');
  });
});
