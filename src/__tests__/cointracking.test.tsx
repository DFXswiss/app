// Unit tests of the CoinTracking component, as the coverage rule requires. The user context (the SDK), the
// settings, the window size, the app parameters and the component package are replaced, so these are not the real
// test of a website function. The form state is the real react-hook-form: the fake dropdowns read and write their
// field through useController, as the package's dropdowns do. The confirmation of a delete is the real
// ConfirmationOverlay on the same fake components. Whether the screen lists every key is the DFX API's switch
// historyApiKeyList, which the user of the context carries as the capability canManageHistoryApiKeys and which the
// real reader (cointracking-key-list-capability.util.ts) reads: the existing view runs with a user without it, the
// block 'key list (DFX API switch historyApiKeyList on)' with a user that has it.

const mockGenerateKeyCT = jest.fn();
const mockDeleteKeyCT = jest.fn();
const mockUpdateFilterCT = jest.fn();
const mockGetKeysCT = jest.fn();
const mockDeleteChosenKeyCT = jest.fn();
const mockCopy = jest.fn();
const mockBlankedAddress = jest.fn();
let mockUser: object | undefined = undefined;
let mockFilterCT: string[] | undefined = [];
let mockKeyCT: string | undefined = undefined;
let mockLang: string | undefined = undefined;

jest.mock('@dfx.swiss/react', () => ({
  ApiKeyType: { ACCOUNT: 'Account', WALLET: 'Wallet' },
  useUserContext: () => ({
    user: mockUser,
    filterCT: mockFilterCT,
    keyCT: mockKeyCT,
    generateKeyCT: mockGenerateKeyCT,
    deleteKeyCT: mockDeleteKeyCT,
    updateFilterCT: mockUpdateFilterCT,
    getKeysCT: mockGetKeysCT,
    deleteChosenKeyCT: mockDeleteChosenKeyCT,
  }),
}));

interface MockItem {
  key: string;
}

interface MockDropdownProps {
  name: string;
  label?: string;
  placeholder: string;
  items: MockItem[];
  labelFunc: (item: MockItem) => string;
  descriptionFunc: (item: MockItem) => string;
}

jest.mock('@dfx.swiss/react-components', () => {
  const React = jest.requireActual('react');
  const { useController } = jest.requireActual('react-hook-form');
  const ControlContext = React.createContext(undefined);

  const Option = ({ item, props, onPick }: { item: MockItem; props: MockDropdownProps; onPick: () => void }) => (
    <button type="button" onClick={onPick}>
      {`${props.labelFunc(item)}: ${props.descriptionFunc(item)}`}
    </button>
  );

  return {
    AlignContent: { RIGHT: 'right' },
    IconVariant: { COPY: 'copy' },
    SpinnerSize: { LG: 'lg' },
    StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
    StyledButtonWidth: { FULL: 'full' },
    StyledHorizontalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    StyledLoadingSpinner: () => <div data-testid="spinner" />,
    Form: ({ control, children }: { control: unknown; children: React.ReactNode }) => (
      <ControlContext.Provider value={control}>
        <form>{children}</form>
      </ControlContext.Provider>
    ),
    StyledButton: ({ label, onClick, isLoading }: { label: string; onClick: () => void; isLoading?: boolean }) => (
      <button type="button" onClick={onClick} disabled={isLoading}>
        {label}
      </button>
    ),
    StyledIconButton: ({ onClick }: { onClick: () => void }) => (
      <button type="button" aria-label="Copy" onClick={onClick} />
    ),
    StyledDataTable: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    StyledDataTableRow: ({ label, children }: { label: string; children: React.ReactNode }) => (
      <div>
        <span>{label}</span>
        {children}
      </div>
    ),
    StyledSpacer: () => null,
    StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    StyledDropdown: (props: MockDropdownProps) => {
      const { field } = useController({ name: props.name, control: React.useContext(ControlContext) });
      const selected = field.value as MockItem | undefined;
      return (
        <div data-testid={`dropdown-${props.name}`}>
          <span>{props.label}</span>
          <output>{selected ? props.labelFunc(selected) : props.placeholder}</output>
          {props.items.map((item) => (
            <Option key={item.key} item={item} props={props} onPick={() => field.onChange(item)} />
          ))}
        </div>
      );
    },
    StyledDropdownMultiChoice: (props: MockDropdownProps) => {
      const { field } = useController({ name: props.name, control: React.useContext(ControlContext) });
      const selected = (field.value as MockItem[] | undefined) ?? [];
      const toggle = (item: MockItem) =>
        field.onChange(
          selected.some((s) => s.key === item.key) ? selected.filter((s) => s.key !== item.key) : [...selected, item],
        );
      return (
        <div data-testid={`dropdown-${props.name}`}>
          <output>{selected.length ? selected.map(props.labelFunc).join(', ') : props.placeholder}</output>
          {props.items.map((item) => (
            <Option key={item.key} item={item} props={props} onPick={() => toggle(item)} />
          ))}
        </div>
      );
    },
  };
});

jest.mock(
  'copy-to-clipboard',
  () =>
    (...args: unknown[]) =>
      mockCopy(...args),
);
jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <p data-testid="error-hint">{message}</p>,
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));
jest.mock('src/contexts/window.context', () => ({
  useWindowContext: () => ({ width: 800 }),
}));
jest.mock('src/hooks/app-params.hook', () => ({
  useAppParams: () => ({ lang: mockLang }),
}));
jest.mock('src/util/utils', () => ({
  blankedAddress: (...args: unknown[]) => mockBlankedAddress(...args),
  formatSwissDateTime: (value: string) => `date:${value}`,
}));
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import CoinTracking from 'src/components/cointracking';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

// Holds the answer of one SDK call, so a test can assert the state while the request is open.
function holdNext<T>(mock: jest.Mock): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  mock.mockReturnValueOnce(promise);
  return { promise, resolve, reject };
}

async function settle(action: () => void): Promise<void> {
  await act(async () => {
    action();
  });
}

function renderCoinTracking() {
  return render(<CoinTracking rootRef={{ current: null }} />);
}

function modeDropdown() {
  return within(screen.getByTestId('dropdown-filterMode'));
}

function filterDropdown() {
  return within(screen.getByTestId('dropdown-filter'));
}

function chooseMode(mode: 'All' | 'Filtered'): void {
  modeDropdown()
    .getAllByRole('button')
    .find((button) => button.textContent?.startsWith(`${mode}:`))
    ?.click();
}

function toggleType(label: string): void {
  fireEvent.click(
    filterDropdown()
      .getAllByRole('button')
      .find((button) => button.textContent?.startsWith(`${label}:`)) as HTMLElement,
  );
}

function savedHint(): HTMLElement {
  return screen.getByText('Saved!');
}

describe('CoinTracking', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    // a user of the API without the capability canManageHistoryApiKeys: the switch historyApiKeyList counts as off
    mockUser = { id: 1 };
    mockFilterCT = [];
    mockKeyCT = undefined;
    mockLang = undefined;
    mockBlankedAddress.mockImplementation((address: string) => `blanked:${address}`);
    // An unexpected SDK call stays open instead of failing on a missing promise.
    mockGenerateKeyCT.mockReturnValue(new Promise(() => undefined));
    mockDeleteKeyCT.mockReturnValue(new Promise(() => undefined));
    mockUpdateFilterCT.mockReturnValue(new Promise(() => undefined));
    mockGetKeysCT.mockReturnValue(new Promise(() => undefined));
    mockDeleteChosenKeyCT.mockReturnValue(new Promise(() => undefined));
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  describe('Cointracking homepage', () => {
    let openSpy: jest.SpyInstance;

    beforeEach(() => {
      openSpy = jest.spyOn(window, 'open').mockImplementation(() => null);
    });

    afterEach(() => {
      openSpy.mockRestore();
    });

    it('opens the referral link in a new tab in the language of the app', () => {
      mockLang = 'DE';
      renderCoinTracking();

      expect(screen.getByText('You can link your DFX account to your Cointracking account.')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Cointracking homepage' }));

      expect(openSpy).toHaveBeenCalledTimes(1);
      expect(openSpy).toHaveBeenCalledWith('https://cointracking.info/?ref=D270827&language=de', '_blank');
    });

    it('opens the referral link without a language when the app has none', () => {
      renderCoinTracking();

      fireEvent.click(screen.getByRole('button', { name: 'Cointracking homepage' }));

      expect(openSpy).toHaveBeenCalledWith('https://cointracking.info/?ref=D270827', '_blank');
    });
  });

  describe('API key', () => {
    it('offers to generate a key while the account has none', () => {
      renderCoinTracking();

      expect(screen.getByRole('button', { name: 'Generate API key' })).toBeEnabled();
      expect(screen.queryByRole('button', { name: 'Delete API key' })).not.toBeInTheDocument();
      expect(screen.queryByText('API key')).not.toBeInTheDocument();
      expect(mockGenerateKeyCT).not.toHaveBeenCalled();
    });

    it('generates a key with the stored filter and shows key and secret, both copyable', async () => {
      mockFilterCT = ['buy', 'sell'];
      const generated = holdNext<{ key: string; secret: string }>(mockGenerateKeyCT);
      renderCoinTracking();

      fireEvent.click(screen.getByRole('button', { name: 'Generate API key' }));

      expect(mockGenerateKeyCT).toHaveBeenCalledTimes(1);
      expect(mockGenerateKeyCT).toHaveBeenCalledWith(['buy', 'sell']);
      expect(screen.getByRole('button', { name: 'Generate API key' })).toBeDisabled();

      // the user context holds the new key once the SDK answered
      mockKeyCT = 'key-1';
      await settle(() => generated.resolve({ key: 'key-1', secret: 'secret-1' }));

      expect(screen.queryByRole('button', { name: 'Generate API key' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Delete API key' })).toBeEnabled();
      expect(screen.getByText('API key')).toBeInTheDocument();
      expect(screen.getByText('blanked:key-1')).toBeInTheDocument();
      expect(screen.getByText('API secret')).toBeInTheDocument();
      expect(screen.getByText('blanked:secret-1')).toBeInTheDocument();
      expect(mockBlankedAddress).toHaveBeenCalledWith('key-1', { width: 800 });
      expect(mockBlankedAddress).toHaveBeenCalledWith('secret-1', { width: 800 });

      const [copyKey, copySecret] = screen.getAllByRole('button', { name: 'Copy' });
      fireEvent.click(copyKey);
      expect(mockCopy).toHaveBeenLastCalledWith('key-1');
      fireEvent.click(copySecret);
      expect(mockCopy).toHaveBeenLastCalledWith('secret-1');
      expect(mockCopy).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['no key', undefined],
      ['another key', 'key-2'],
    ])('drops the generated key and its secret once the user context reports %s', async (_label, next) => {
      const generated = holdNext<{ key: string; secret: string }>(mockGenerateKeyCT);
      const view = renderCoinTracking();
      fireEvent.click(screen.getByRole('button', { name: 'Generate API key' }));
      mockKeyCT = 'key-1';
      await settle(() => generated.resolve({ key: 'key-1', secret: 'secret-1' }));
      expect(screen.getByText('blanked:secret-1')).toBeInTheDocument();

      // the key was deleted or replaced elsewhere
      mockKeyCT = next;
      await settle(() => view.rerender(<CoinTracking rootRef={{ current: null }} />));
      expect(screen.queryByText('blanked:secret-1')).not.toBeInTheDocument();
      expect(screen.queryByText('API secret')).not.toBeInTheDocument();

      // the secret does not come back, also when the context names the key again
      mockKeyCT = 'key-1';
      await settle(() => view.rerender(<CoinTracking rootRef={{ current: null }} />));
      expect(screen.getByText('blanked:key-1')).toBeInTheDocument();
      expect(screen.queryByText('API secret')).not.toBeInTheDocument();
    });

    it('shows no secret when generating answers without keys', async () => {
      const generated = holdNext<undefined>(mockGenerateKeyCT);
      renderCoinTracking();

      fireEvent.click(screen.getByRole('button', { name: 'Generate API key' }));
      expect(mockGenerateKeyCT).toHaveBeenCalledWith([]);

      mockKeyCT = 'key-1';
      await settle(() => generated.resolve(undefined));

      expect(screen.getByText('blanked:key-1')).toBeInTheDocument();
      expect(screen.queryByText('API secret')).not.toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: 'Copy' })).toHaveLength(1);
    });

    it('shows the message of a failed key generation', async () => {
      const generated = holdNext<never>(mockGenerateKeyCT);
      renderCoinTracking();

      fireEvent.click(screen.getByRole('button', { name: 'Generate API key' }));
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();

      await settle(() => generated.reject({ statusCode: 500, message: 'Key generation failed' }));

      expect(screen.getByTestId('error-hint')).toHaveTextContent('Key generation failed');
      expect(screen.queryByRole('button', { name: 'Generate API key' })).not.toBeInTheDocument();
      expect(screen.queryByText('Import filter')).not.toBeInTheDocument();
    });

    it('shows "Unknown error" when a failed key generation has no message', async () => {
      const generated = holdNext<never>(mockGenerateKeyCT);
      renderCoinTracking();

      fireEvent.click(screen.getByRole('button', { name: 'Generate API key' }));
      await settle(() => generated.reject({ statusCode: 500 }));

      expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error');
    });

    it('shows an existing key without a secret and copies it', () => {
      mockKeyCT = 'key-1';
      renderCoinTracking();

      expect(screen.getByText('blanked:key-1')).toBeInTheDocument();
      expect(screen.queryByText('API secret')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Generate API key' })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));

      expect(mockCopy).toHaveBeenCalledTimes(1);
      expect(mockCopy).toHaveBeenCalledWith('key-1');
    });

    it('deletes the key and offers to generate a new one', async () => {
      mockKeyCT = 'key-1';
      const deleted = holdNext<void>(mockDeleteKeyCT);
      renderCoinTracking();

      fireEvent.click(screen.getByRole('button', { name: 'Delete API key' }));

      expect(mockDeleteKeyCT).toHaveBeenCalledTimes(1);
      expect(mockDeleteKeyCT).toHaveBeenCalledWith();
      expect(screen.getByRole('button', { name: 'Delete API key' })).toBeDisabled();

      // the user context holds no key once the SDK answered
      mockKeyCT = undefined;
      await settle(() => deleted.resolve());

      expect(screen.queryByRole('button', { name: 'Delete API key' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Generate API key' })).toBeEnabled();
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    });

    it('keeps the secret of a generated key while the context still names it after a delete', async () => {
      const generated = holdNext<{ key: string; secret: string }>(mockGenerateKeyCT);
      renderCoinTracking();
      fireEvent.click(screen.getByRole('button', { name: 'Generate API key' }));
      mockKeyCT = 'key-1';
      await settle(() => generated.resolve({ key: 'key-1', secret: 'secret-1' }));
      expect(screen.getByText('blanked:secret-1')).toBeInTheDocument();

      // the SDK answers the delete at once and reloads the user afterwards; only that reload confirms the removal
      const deleted = holdNext<void>(mockDeleteKeyCT);
      fireEvent.click(screen.getByRole('button', { name: 'Delete API key' }));
      await settle(() => deleted.resolve());

      expect(screen.getByText('blanked:key-1')).toBeInTheDocument();
      expect(screen.getByText('blanked:secret-1')).toBeInTheDocument();
    });

    it('shows the message of a failed key deletion', async () => {
      mockKeyCT = 'key-1';
      const deleted = holdNext<never>(mockDeleteKeyCT);
      renderCoinTracking();

      fireEvent.click(screen.getByRole('button', { name: 'Delete API key' }));
      await settle(() => deleted.reject({ statusCode: 500, message: 'Key deletion failed' }));

      expect(screen.getByTestId('error-hint')).toHaveTextContent('Key deletion failed');
    });

    it('shows "Unknown error" when a failed key deletion has no message', async () => {
      mockKeyCT = 'key-1';
      const deleted = holdNext<never>(mockDeleteKeyCT);
      renderCoinTracking();

      fireEvent.click(screen.getByRole('button', { name: 'Delete API key' }));
      await settle(() => deleted.reject({ statusCode: 500 }));

      expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error');
    });
  });

  describe('import filter', () => {
    it('selects "All" without saving when the account has an empty filter', () => {
      renderCoinTracking();

      expect(screen.getByText('Import filter')).toBeInTheDocument();
      expect(modeDropdown().getByRole('status')).toHaveTextContent('All');
      expect(screen.queryByTestId('dropdown-filter')).not.toBeInTheDocument();
      expect(savedHint()).toHaveClass('opacity-0');
      expect(mockUpdateFilterCT).not.toHaveBeenCalled();
    });

    it('selects "Filtered" with the stored types without saving them again', () => {
      mockFilterCT = ['buy', 'ref'];
      renderCoinTracking();

      expect(modeDropdown().getByRole('status')).toHaveTextContent('Filtered');
      expect(filterDropdown().getByRole('status')).toHaveTextContent('Buy, Referral');
      expect(mockUpdateFilterCT).not.toHaveBeenCalled();
    });

    it('saves an empty filter when the account has no filter yet', () => {
      mockFilterCT = undefined;
      renderCoinTracking();

      expect(modeDropdown().getByRole('status')).toHaveTextContent('All');
      expect(mockUpdateFilterCT).toHaveBeenCalledWith([]);
    });

    it('saves a selected type and shows "Saved!" for two seconds', async () => {
      const saved = holdNext<void>(mockUpdateFilterCT);
      renderCoinTracking();

      act(() => chooseMode('Filtered'));
      expect(modeDropdown().getByRole('status')).toHaveTextContent('Filtered');
      expect(filterDropdown().getByRole('status')).toHaveTextContent('Select data to import...');
      expect(mockUpdateFilterCT).not.toHaveBeenCalled();

      toggleType('Staking');

      expect(mockUpdateFilterCT).toHaveBeenCalledTimes(1);
      expect(mockUpdateFilterCT).toHaveBeenCalledWith(['staking']);
      expect(savedHint()).toHaveClass('opacity-0');

      // the user context holds the saved filter once the SDK answered
      mockFilterCT = ['staking'];
      await settle(() => saved.resolve());

      expect(savedHint()).toHaveClass('opacity-100');
      expect(filterDropdown().getByRole('status')).toHaveTextContent('Staking');

      act(() => {
        jest.advanceTimersByTime(1999);
      });
      expect(savedHint()).toHaveClass('opacity-100');

      act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(savedHint()).toHaveClass('opacity-0');
      expect(mockUpdateFilterCT).toHaveBeenCalledTimes(1);
    });

    it('saves a selection of the same size with other types', () => {
      mockFilterCT = ['buy'];
      renderCoinTracking();

      toggleType('Sell');
      expect(mockUpdateFilterCT).toHaveBeenLastCalledWith(['buy', 'sell']);

      // still the stored ['buy'] in the user context: same size as ['sell'], other content
      toggleType('Buy');
      expect(mockUpdateFilterCT).toHaveBeenLastCalledWith(['sell']);
      expect(filterDropdown().getByRole('status')).toHaveTextContent('Sell');
    });

    it('clears the stored filter when "All" is selected', async () => {
      mockFilterCT = ['buy', 'sell'];
      const saved = holdNext<void>(mockUpdateFilterCT);
      renderCoinTracking();

      act(() => chooseMode('All'));

      expect(mockUpdateFilterCT).toHaveBeenCalledTimes(1);
      expect(mockUpdateFilterCT).toHaveBeenCalledWith(undefined);
      expect(modeDropdown().getByRole('status')).toHaveTextContent('All');
      expect(screen.queryByTestId('dropdown-filter')).not.toBeInTheDocument();

      mockFilterCT = [];
      await settle(() => saved.resolve());

      expect(savedHint()).toHaveClass('opacity-100');
      expect(mockUpdateFilterCT).toHaveBeenCalledTimes(1);

      // "Filtered" starts from an empty selection again
      act(() => chooseMode('Filtered'));
      expect(filterDropdown().getByRole('status')).toHaveTextContent('Select data to import...');
      expect(mockUpdateFilterCT).toHaveBeenCalledTimes(1);
    });

    it('shows the message of a failed filter update', async () => {
      const saved = holdNext<never>(mockUpdateFilterCT);
      renderCoinTracking();

      act(() => chooseMode('Filtered'));
      toggleType('Referral');
      expect(mockUpdateFilterCT).toHaveBeenCalledWith(['ref']);

      await settle(() => saved.reject({ statusCode: 500, message: 'Filter update failed' }));

      expect(screen.getByTestId('error-hint')).toHaveTextContent('Filter update failed');
      expect(screen.queryByText('Import filter')).not.toBeInTheDocument();
    });

    it('shows "Unknown error" when a failed filter update has no message', async () => {
      mockFilterCT = ['buy'];
      const saved = holdNext<never>(mockUpdateFilterCT);
      renderCoinTracking();

      act(() => chooseMode('All'));
      expect(mockUpdateFilterCT).toHaveBeenCalledWith(undefined);

      await settle(() => saved.reject({ statusCode: 500 }));

      expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error');
    });
  });

  describe('key list (DFX API switch historyApiKeyList on)', () => {
    const accountKey = {
      type: 'Account',
      key: 'account-key',
      filter: ['buy', 'staking'],
      lastUsed: '2026-12-01T10:00:00.000Z',
    };
    const labelledWalletKey = { type: 'Wallet', key: 'wallet-key-1', address: '0xabc', label: 'My wallet' };
    const walletKey = { type: 'Wallet', key: 'wallet-key-2', address: 'bc1qwallet', filter: ['ref'] };

    const deleteMessageOfAccount =
      'Do you really want to delete the API key of your account? A tax tool that uses this key can no longer download your transactions with it.';
    const deleteMessageOfWallet =
      'Do you really want to delete the API key of the wallet {{wallet}}? A tax tool that uses this key can no longer download your transactions with it.';
    const walletHint =
      'Keys of a wallet are old keys from before 2022. You can view and delete them, but not change them.';

    // A new user object of the API with the switch on, as the SDK holds one after each load of the user.
    const userWithKeyList = () => ({ id: 1, capabilities: { canManageHistoryApiKeys: true } });

    beforeEach(() => {
      mockUser = userWithKeyList();
    });

    function deleteButtons(): HTMLElement[] {
      return screen.queryAllByRole('button', { name: 'Delete API key' });
    }

    async function renderWithKeys(keys: unknown[] | undefined) {
      const loaded = holdNext<unknown[] | undefined>(mockGetKeysCT);
      const view = renderCoinTracking();
      await settle(() => loaded.resolve(keys));
      return view;
    }

    it('shows a spinner until the list of the signed-in user arrived, then every key with its details', async () => {
      mockKeyCT = 'account-key';
      // a stored filter, so the import filter shows "Filtered" and "All" is only the filter of a key
      mockFilterCT = ['buy'];
      const loaded = holdNext<unknown[]>(mockGetKeysCT);
      renderCoinTracking();

      expect(mockGetKeysCT).toHaveBeenCalledTimes(1);
      expect(mockGetKeysCT).toHaveBeenCalledWith();
      expect(screen.getByTestId('spinner')).toBeInTheDocument();
      expect(deleteButtons()).toHaveLength(0);

      await settle(() => loaded.resolve([accountKey, labelledWalletKey, walletKey]));

      expect(screen.queryByTestId('spinner')).not.toBeInTheDocument();
      expect(screen.getByText(walletHint)).toBeInTheDocument();
      expect(screen.getByText('API key of your account')).toBeInTheDocument();
      expect(screen.getAllByText('API key of a wallet')).toHaveLength(2);
      expect(screen.getByText('blanked:account-key')).toBeInTheDocument();
      expect(screen.getByText('blanked:wallet-key-1')).toBeInTheDocument();
      expect(screen.getByText('blanked:wallet-key-2')).toBeInTheDocument();
      // the wallet by its label, else by its address; the account key has no wallet row
      expect(screen.getAllByText('Wallet')).toHaveLength(2);
      expect(screen.getByText('My wallet')).toBeInTheDocument();
      expect(screen.getByText('blanked:bc1qwallet')).toBeInTheDocument();
      // the filter of each key, "All" for a key without one; the last use where one was recorded
      expect(screen.getByText('Buy, Staking')).toBeInTheDocument();
      expect(screen.getByText('Referral')).toBeInTheDocument();
      expect(screen.getAllByText('All')).toHaveLength(1);
      expect(screen.getAllByText('Last used')).toHaveLength(1);
      expect(screen.getByText('date:2026-12-01T10:00:00.000Z')).toBeInTheDocument();
      // one delete per key; no generate while the account has a key, no secret, no delete of keyCT
      expect(deleteButtons()).toHaveLength(3);
      expect(screen.queryByRole('button', { name: 'Generate API key' })).not.toBeInTheDocument();
      expect(screen.queryByText('API secret')).not.toBeInTheDocument();

      const copyButtons = screen.getAllByRole('button', { name: 'Copy' });
      expect(copyButtons).toHaveLength(3);
      fireEvent.click(copyButtons[1]);
      expect(mockCopy).toHaveBeenLastCalledWith('wallet-key-1');
      fireEvent.click(copyButtons[2]);
      expect(mockCopy).toHaveBeenLastCalledWith('wallet-key-2');

      expect(mockDeleteKeyCT).not.toHaveBeenCalled();
      expect(mockDeleteChosenKeyCT).not.toHaveBeenCalled();
      expect(mockGetKeysCT).toHaveBeenCalledTimes(1);
      // the import filter stays as it is, and its stored filter is not saved again
      expect(modeDropdown().getByRole('status')).toHaveTextContent('Filtered');
      expect(filterDropdown().getByRole('status')).toHaveTextContent('Buy');
      expect(mockUpdateFilterCT).not.toHaveBeenCalled();
    });

    it('shows a filter key the screen does not know by its name', async () => {
      await renderWithKeys([{ type: 'Account', key: 'account-key', filter: ['buy', 'otherType'] }]);

      expect(screen.getByText('Buy, otherType')).toBeInTheDocument();
      expect(screen.queryByText(walletHint)).not.toBeInTheDocument();
    });

    it('counts the switch as off and asks for no list while the user has not arrived or failed to load', () => {
      mockUser = undefined;
      mockKeyCT = 'key-1';
      renderCoinTracking();

      expect(mockGetKeysCT).not.toHaveBeenCalled();
      expect(screen.queryByTestId('spinner')).not.toBeInTheDocument();
      expect(screen.getByText('blanked:key-1')).toBeInTheDocument();
      expect(deleteButtons()).toHaveLength(1);
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    });

    it.each([
      ['an empty list', []],
      ['no list', undefined],
    ])('offers only to generate a key when the SDK answers %s', async (_name, keys) => {
      await renderWithKeys(keys);

      expect(screen.queryByTestId('spinner')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Generate API key' })).toBeEnabled();
      expect(deleteButtons()).toHaveLength(0);
      expect(screen.queryByText(walletHint)).not.toBeInTheDocument();
      expect(screen.queryByText('API key')).not.toBeInTheDocument();
    });

    it('offers to generate a key beside the old wallet keys while the account has no key', async () => {
      await renderWithKeys([walletKey]);

      expect(screen.getByRole('button', { name: 'Generate API key' })).toBeEnabled();
      expect(deleteButtons()).toHaveLength(1);
    });

    it('asks before it deletes a wallet key, deletes exactly that key and loads the list again', async () => {
      mockKeyCT = 'account-key';
      await renderWithKeys([accountKey, labelledWalletKey, walletKey]);

      fireEvent.click(deleteButtons()[1]);

      expect(screen.getByText(deleteMessageOfWallet)).toBeInTheDocument();
      expect(deleteButtons()).toHaveLength(0);
      expect(mockDeleteChosenKeyCT).not.toHaveBeenCalled();

      // Cancel keeps every key
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByText(deleteMessageOfWallet)).not.toBeInTheDocument();
      expect(deleteButtons()).toHaveLength(3);
      expect(mockDeleteChosenKeyCT).not.toHaveBeenCalled();

      fireEvent.click(deleteButtons()[1]);
      const deleted = holdNext<void>(mockDeleteChosenKeyCT);
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

      expect(mockDeleteChosenKeyCT).toHaveBeenCalledTimes(1);
      expect(mockDeleteChosenKeyCT).toHaveBeenCalledWith(labelledWalletKey);
      expect(mockDeleteKeyCT).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();

      // the SDK reloaded the user after the delete: a new user object
      mockUser = userWithKeyList();
      const reloaded = holdNext<unknown[]>(mockGetKeysCT);
      await settle(() => deleted.resolve());

      expect(screen.queryByText(deleteMessageOfWallet)).not.toBeInTheDocument();
      expect(screen.queryByText('My wallet')).not.toBeInTheDocument();
      expect(screen.getByText('blanked:account-key')).toBeInTheDocument();
      expect(screen.getByText('blanked:bc1qwallet')).toBeInTheDocument();
      expect(deleteButtons()).toHaveLength(2);
      expect(mockGetKeysCT).toHaveBeenCalledTimes(2);

      await settle(() => reloaded.resolve([accountKey]));

      expect(screen.queryByText('blanked:bc1qwallet')).not.toBeInTheDocument();
      expect(screen.queryByText(walletHint)).not.toBeInTheDocument();
      expect(deleteButtons()).toHaveLength(1);
      expect(mockDeleteChosenKeyCT).toHaveBeenCalledTimes(1);
    });

    it('keeps the list without the deleted key when the user is not reloaded', async () => {
      await renderWithKeys([labelledWalletKey, walletKey]);

      fireEvent.click(deleteButtons()[1]);
      expect(screen.getByText(deleteMessageOfWallet)).toBeInTheDocument();
      const deleted = holdNext<void>(mockDeleteChosenKeyCT);
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      expect(mockDeleteChosenKeyCT).toHaveBeenCalledWith(walletKey);

      await settle(() => deleted.resolve());

      expect(mockGetKeysCT).toHaveBeenCalledTimes(1);
      expect(screen.getByText('My wallet')).toBeInTheDocument();
      expect(screen.queryByText('blanked:bc1qwallet')).not.toBeInTheDocument();
      expect(deleteButtons()).toHaveLength(1);
    });

    it('generates the account key, shows its secret in the list and drops it when that key is deleted', async () => {
      await renderWithKeys([walletKey]);

      const generated = holdNext<{ key: string; secret: string }>(mockGenerateKeyCT);
      fireEvent.click(screen.getByRole('button', { name: 'Generate API key' }));
      expect(mockGenerateKeyCT).toHaveBeenCalledWith([]);

      // the user context holds the new key and a reloaded user once the SDK answered
      mockKeyCT = 'account-key';
      mockUser = userWithKeyList();
      const reloaded = holdNext<unknown[]>(mockGetKeysCT);
      await settle(() => generated.resolve({ key: 'account-key', secret: 'secret-1' }));
      await settle(() => reloaded.resolve([accountKey, walletKey]));

      expect(screen.queryByRole('button', { name: 'Generate API key' })).not.toBeInTheDocument();
      expect(screen.getByText('API secret')).toBeInTheDocument();
      expect(screen.getByText('blanked:secret-1')).toBeInTheDocument();
      const copyButtons = screen.getAllByRole('button', { name: 'Copy' });
      expect(copyButtons).toHaveLength(3);
      fireEvent.click(copyButtons[1]);
      expect(mockCopy).toHaveBeenLastCalledWith('secret-1');

      fireEvent.click(deleteButtons()[0]);
      expect(screen.getByText(deleteMessageOfAccount)).toBeInTheDocument();
      const deleted = holdNext<void>(mockDeleteChosenKeyCT);
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      expect(mockDeleteChosenKeyCT).toHaveBeenCalledWith(accountKey);

      mockKeyCT = undefined;
      await settle(() => deleted.resolve());

      expect(screen.queryByText('API secret')).not.toBeInTheDocument();
      expect(screen.queryByText('blanked:account-key')).not.toBeInTheDocument();
      expect(screen.getByText('blanked:wallet-key-2')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Generate API key' })).toBeEnabled();
    });

    it('keeps the secret of the account key when a wallet key is deleted', async () => {
      await renderWithKeys([walletKey]);
      const generated = holdNext<{ key: string; secret: string }>(mockGenerateKeyCT);
      fireEvent.click(screen.getByRole('button', { name: 'Generate API key' }));
      mockKeyCT = 'account-key';
      mockUser = userWithKeyList();
      const reloaded = holdNext<unknown[]>(mockGetKeysCT);
      await settle(() => generated.resolve({ key: 'account-key', secret: 'secret-1' }));
      await settle(() => reloaded.resolve([accountKey, walletKey]));

      fireEvent.click(deleteButtons()[1]);
      const deleted = holdNext<void>(mockDeleteChosenKeyCT);
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      await settle(() => deleted.resolve());

      expect(screen.getByText('blanked:secret-1')).toBeInTheDocument();
      expect(screen.queryByText('blanked:wallet-key-2')).not.toBeInTheDocument();
    });

    it('shows the message of a failed delete in the confirmation and keeps the key', async () => {
      await renderWithKeys([walletKey]);

      fireEvent.click(deleteButtons()[0]);
      const deleted = holdNext<never>(mockDeleteChosenKeyCT);
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      await settle(() => deleted.reject({ statusCode: 404, message: 'Address not found' }));

      expect(screen.getByText(deleteMessageOfWallet)).toBeInTheDocument();
      expect(screen.getByTestId('error-hint')).toHaveTextContent('Address not found');
      expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled();

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByText('blanked:wallet-key-2')).toBeInTheDocument();
      expect(deleteButtons()).toHaveLength(1);
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    });

    it('names a wallet without label and address by an empty address and shows the refusal of the SDK', async () => {
      const keyWithoutAddress = { type: 'Wallet', key: 'wallet-key-3' };
      await renderWithKeys([keyWithoutAddress]);

      expect(mockBlankedAddress).toHaveBeenCalledWith('', { width: 800 });
      fireEvent.click(deleteButtons()[0]);
      const deleted = holdNext<never>(mockDeleteChosenKeyCT);
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      expect(mockDeleteChosenKeyCT).toHaveBeenCalledWith(keyWithoutAddress);
      await settle(() => deleted.reject(new Error('Wallet key without an address')));

      expect(screen.getByTestId('error-hint')).toHaveTextContent('Wallet key without an address');
    });

    it.each([
      ['its message', { statusCode: 500, message: 'List failed' }, 'List failed'],
      ['"Unknown error" without a message', { statusCode: 500 }, 'Unknown error'],
    ])('shows %s in the place of the list when it cannot be loaded', async (_name, reason, message) => {
      const loaded = holdNext<never>(mockGetKeysCT);
      renderCoinTracking();

      await settle(() => loaded.reject(reason));

      expect(screen.getByTestId('error-hint')).toHaveTextContent(message);
      expect(deleteButtons()).toHaveLength(0);
      expect(screen.queryByTestId('spinner')).not.toBeInTheDocument();
      // the rest of the screen stays usable
      expect(screen.getByRole('button', { name: 'Cointracking homepage' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Generate API key' })).toBeEnabled();
      expect(screen.getByText('Import filter')).toBeInTheDocument();
    });

    it('shows the list again when a reload of the user loads it after a failure', async () => {
      const failed = holdNext<never>(mockGetKeysCT);
      const view = renderCoinTracking();
      await settle(() => failed.reject({ statusCode: 500, message: 'List failed' }));
      expect(screen.getByTestId('error-hint')).toHaveTextContent('List failed');

      mockUser = userWithKeyList();
      const loaded = holdNext<unknown[]>(mockGetKeysCT);
      view.rerender(<CoinTracking rootRef={{ current: null }} />);
      await settle(() => loaded.resolve([walletKey]));

      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
      expect(deleteButtons()).toHaveLength(1);
    });

    describe('when the API withdraws the switch or another account signs in', () => {
      const userWithoutKeyList = () => ({ id: 1, capabilities: { canManageHistoryApiKeys: false } });

      function rerenderWith(view: ReturnType<typeof renderCoinTracking>, user: object | undefined): void {
        mockUser = user;
        view.rerender(<CoinTracking rootRef={{ current: null }} />);
      }

      function expectLegacyView(): void {
        expect(screen.getByText('blanked:key-1')).toBeInTheDocument();
        expect(deleteButtons()).toHaveLength(1);
        expect(screen.queryByText('API key of your account')).not.toBeInTheDocument();
        expect(screen.queryByText('API key of a wallet')).not.toBeInTheDocument();
        expect(screen.queryByText(walletHint)).not.toBeInTheDocument();
        expect(screen.queryByTestId('spinner')).not.toBeInTheDocument();
        expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
      }

      it.each([
        ['reports it off', userWithoutKeyList()],
        ['sends no capability any more', { id: 1 }],
        ['has no user any more', undefined],
      ])('closes an open confirmation and sends no delete when the API %s', async (_label, user) => {
        mockKeyCT = 'key-1';
        const view = await renderWithKeys([accountKey, walletKey]);
        fireEvent.click(deleteButtons()[1]);
        expect(screen.getByText(deleteMessageOfWallet)).toBeInTheDocument();

        await settle(() => rerenderWith(view, user));

        expect(screen.queryByText(deleteMessageOfWallet)).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
        expectLegacyView();

        // the switch on again: a new list, and no confirmation of before comes back
        const reloaded = holdNext<unknown[]>(mockGetKeysCT);
        await settle(() => rerenderWith(view, userWithKeyList()));
        expect(screen.queryByText(deleteMessageOfWallet)).not.toBeInTheDocument();
        await settle(() => reloaded.resolve([accountKey, walletKey]));
        expect(deleteButtons()).toHaveLength(2);
        expect(mockDeleteChosenKeyCT).not.toHaveBeenCalled();
      });

      it('closes an open confirmation and drops the list when another account signs in', async () => {
        mockUser = { accountId: 1, capabilities: { canManageHistoryApiKeys: true } };
        const view = await renderWithKeys([accountKey, walletKey]);
        fireEvent.click(deleteButtons()[1]);
        expect(screen.getByText(deleteMessageOfWallet)).toBeInTheDocument();

        const otherList = holdNext<unknown[]>(mockGetKeysCT);
        await settle(() => rerenderWith(view, { accountId: 2, capabilities: { canManageHistoryApiKeys: true } }));

        expect(screen.queryByText(deleteMessageOfWallet)).not.toBeInTheDocument();
        // the keys of the first account are gone while the list of the other account loads
        expect(screen.getByTestId('spinner')).toBeInTheDocument();
        expect(deleteButtons()).toHaveLength(0);

        await settle(() => otherList.resolve([labelledWalletKey]));
        expect(screen.getByText('My wallet')).toBeInTheDocument();
        expect(deleteButtons()).toHaveLength(1);
        expect(mockDeleteChosenKeyCT).not.toHaveBeenCalled();
      });

      it('applies nothing of a delete that answers after the API withdrew the switch', async () => {
        mockKeyCT = 'key-1';
        const view = await renderWithKeys([walletKey]);
        fireEvent.click(deleteButtons()[0]);
        const deleted = holdNext<void>(mockDeleteChosenKeyCT);
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        expect(mockDeleteChosenKeyCT).toHaveBeenCalledTimes(1);

        await settle(() => rerenderWith(view, userWithoutKeyList()));
        await settle(() => deleted.resolve());

        expectLegacyView();
        expect(mockDeleteChosenKeyCT).toHaveBeenCalledTimes(1);
      });

      it.each([
        ['fails', (request: Deferred<unknown[]>) => request.reject({ statusCode: 404, message: 'Not found' })],
        ['answers', (request: Deferred<unknown[]>) => request.resolve([accountKey, walletKey])],
      ])(
        'shows the one key of keyCT when a list request made while on %s after the API withdrew the switch',
        async (_label, answer) => {
          mockKeyCT = 'key-1';
          const pending = holdNext<unknown[]>(mockGetKeysCT);
          const view = renderCoinTracking();
          expect(screen.getByTestId('spinner')).toBeInTheDocument();

          await settle(() => rerenderWith(view, userWithoutKeyList()));
          expectLegacyView();

          await settle(() => answer(pending));

          expectLegacyView();
          expect(mockGetKeysCT).toHaveBeenCalledTimes(1);
          expect(screen.getByText('Import filter')).toBeInTheDocument();
        },
      );
    });

    it('shows only the answer of the newest list request', async () => {
      const first = holdNext<unknown[]>(mockGetKeysCT);
      const view = renderCoinTracking();

      mockUser = userWithKeyList();
      const second = holdNext<never>(mockGetKeysCT);
      view.rerender(<CoinTracking rootRef={{ current: null }} />);
      mockUser = userWithKeyList();
      const third = holdNext<unknown[]>(mockGetKeysCT);
      view.rerender(<CoinTracking rootRef={{ current: null }} />);
      expect(mockGetKeysCT).toHaveBeenCalledTimes(3);

      await settle(() => third.resolve([walletKey]));
      await settle(() => first.resolve([accountKey, labelledWalletKey]));
      await settle(() => second.reject({ statusCode: 500, message: 'Stale failure' }));

      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
      expect(screen.getByText('blanked:wallet-key-2')).toBeInTheDocument();
      expect(screen.queryByText('blanked:account-key')).not.toBeInTheDocument();
      expect(deleteButtons()).toHaveLength(1);
    });

    it.each([
      ['reports it off', { id: 1, capabilities: { canManageHistoryApiKeys: false } }],
      ['sends no such capability (older API)', { id: 1, capabilities: {} }],
      ['sends no capabilities (older API)', { id: 1 }],
      ['sends it as no boolean', { id: 1, capabilities: { canManageHistoryApiKeys: 'true' } }],
    ])('asks for no list and shows the one key of keyCT when the API %s', (_label, user) => {
      mockUser = user;
      mockKeyCT = 'key-1';
      renderCoinTracking();

      expect(mockGetKeysCT).not.toHaveBeenCalled();
      expect(screen.queryByTestId('spinner')).not.toBeInTheDocument();
      expect(screen.getByText('blanked:key-1')).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: 'Delete API key' })).toHaveLength(1);
      expect(screen.queryByText('API key of your account')).not.toBeInTheDocument();
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    });

    describe('the keys and the generated secret belong to the account', () => {
      const accountA = (on: boolean) => ({ accountId: 1, capabilities: { canManageHistoryApiKeys: on } });
      const accountB = (on: boolean) => ({ accountId: 2, capabilities: { canManageHistoryApiKeys: on } });

      function switchTo(view: ReturnType<typeof renderCoinTracking>, user: object, keyCT: string | undefined): void {
        mockUser = user;
        mockKeyCT = keyCT;
        view.rerender(<CoinTracking rootRef={{ current: null }} />);
      }

      it.each([
        ['off (one key)', false],
        ['on (list)', true],
      ])('drops a generation answer that arrives after another account signed in, switch %s', async (_label, on) => {
        mockUser = accountA(on);
        if (on) holdNext<unknown[]>(mockGetKeysCT).resolve([]);
        const generated = holdNext<{ key: string; secret: string }>(mockGenerateKeyCT);
        const view = renderCoinTracking();
        await settle(() => undefined);
        fireEvent.click(screen.getByRole('button', { name: 'Generate API key' }));

        if (on) holdNext<unknown[]>(mockGetKeysCT).resolve([{ type: 'Account', key: 'key-b' }]);
        await settle(() => switchTo(view, accountB(on), 'key-b'));
        await settle(() => generated.resolve({ key: 'key-a', secret: 'secret-a' }));

        expect(screen.getByText('blanked:key-b')).toBeInTheDocument();
        expect(screen.queryByText('blanked:key-a')).not.toBeInTheDocument();
        expect(screen.queryByText('blanked:secret-a')).not.toBeInTheDocument();
        expect(screen.queryByText('API secret')).not.toBeInTheDocument();
      });

      it('drops a failed generation of the account before', async () => {
        mockUser = accountA(false);
        const generated = holdNext<never>(mockGenerateKeyCT);
        const view = renderCoinTracking();
        fireEvent.click(screen.getByRole('button', { name: 'Generate API key' }));

        await settle(() => switchTo(view, accountB(false), 'key-b'));
        await settle(() => generated.reject({ statusCode: 500, message: 'Key generation failed' }));

        expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
        expect(screen.getByText('blanked:key-b')).toBeInTheDocument();
      });

      it('shows no secret of the account before in the one-key view, in no render after the switch', async () => {
        mockUser = accountA(false);
        const generated = holdNext<{ key: string; secret: string }>(mockGenerateKeyCT);
        const view = renderCoinTracking();
        fireEvent.click(screen.getByRole('button', { name: 'Generate API key' }));
        mockKeyCT = 'key-a';
        await settle(() => generated.resolve({ key: 'key-a', secret: 'secret-a' }));
        expect(screen.getByText('blanked:secret-a')).toBeInTheDocument();

        mockBlankedAddress.mockClear();
        mockCopy.mockClear();
        switchTo(view, accountB(false), 'key-b');

        expect(mockBlankedAddress).not.toHaveBeenCalledWith('secret-a', expect.anything());
        expect(screen.queryByText('blanked:secret-a')).not.toBeInTheDocument();
        expect(screen.queryByText('API secret')).not.toBeInTheDocument();
        expect(screen.getAllByRole('button', { name: 'Copy' })).toHaveLength(1);
        fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
        expect(mockCopy).toHaveBeenCalledWith('key-b');

        // back to the first account: the secret was dropped with the switch
        await settle(() => switchTo(view, accountA(false), 'key-a'));
        expect(screen.queryByText('blanked:secret-a')).not.toBeInTheDocument();
      });

      it('shows account B without a row or the secret of account A from the first render on', async () => {
        mockUser = accountA(true);
        const loaded = holdNext<unknown[]>(mockGetKeysCT);
        const generated = holdNext<{ key: string; secret: string }>(mockGenerateKeyCT);
        const view = renderCoinTracking();
        await settle(() => loaded.resolve([walletKey]));
        fireEvent.click(screen.getByRole('button', { name: 'Generate API key' }));
        mockKeyCT = 'account-key';
        mockUser = accountA(true);
        const reloaded = holdNext<unknown[]>(mockGetKeysCT);
        await settle(() => generated.resolve({ key: 'account-key', secret: 'secret-1' }));
        await settle(() => reloaded.resolve([accountKey, walletKey]));
        expect(screen.getByText('blanked:secret-1')).toBeInTheDocument();

        // account B signs in; its list request stays open
        holdNext<unknown[]>(mockGetKeysCT);
        mockBlankedAddress.mockClear();
        switchTo(view, accountB(true), 'other-key');

        for (const value of ['account-key', 'secret-1', 'wallet-key-2', 'bc1qwallet']) {
          expect(mockBlankedAddress).not.toHaveBeenCalledWith(value, expect.anything());
        }
        expect(screen.getByTestId('spinner')).toBeInTheDocument();
        expect(deleteButtons()).toHaveLength(0);
        expect(screen.queryByText('API secret')).not.toBeInTheDocument();
        expect(screen.queryAllByRole('button', { name: 'Copy' })).toHaveLength(0);
      });

      it('keeps a generated key and its secret when the reload of the list fails', async () => {
        await renderWithKeys([walletKey]);

        const generated = holdNext<{ key: string; secret: string }>(mockGenerateKeyCT);
        fireEvent.click(screen.getByRole('button', { name: 'Generate API key' }));
        mockKeyCT = 'account-key';
        mockUser = userWithKeyList();
        const reloaded = holdNext<never>(mockGetKeysCT);
        await settle(() => generated.resolve({ key: 'account-key', secret: 'secret-1' }));

        // while the list loads again, the new key shows on its own
        expect(screen.getByText('API key of your account')).toBeInTheDocument();
        expect(screen.getByText('blanked:secret-1')).toBeInTheDocument();

        await settle(() => reloaded.reject({ statusCode: 500, message: 'List failed' }));

        expect(screen.getByTestId('error-hint')).toHaveTextContent('List failed');
        expect(screen.getByText('API key of your account')).toBeInTheDocument();
        expect(screen.getByText('blanked:account-key')).toBeInTheDocument();
        expect(screen.getByText('blanked:secret-1')).toBeInTheDocument();
        const [copyKey, copySecret] = screen.getAllByRole('button', { name: 'Copy' });
        fireEvent.click(copyKey);
        expect(mockCopy).toHaveBeenLastCalledWith('account-key');
        fireEvent.click(copySecret);
        expect(mockCopy).toHaveBeenLastCalledWith('secret-1');
      });

      // Generates the account key beside the wallet key; the reload of the user that follows lists it.
      async function generateAccountKey(): Promise<ReturnType<typeof renderCoinTracking>> {
        const view = await renderWithKeys([walletKey]);
        const generated = holdNext<{ key: string; secret: string }>(mockGenerateKeyCT);
        fireEvent.click(screen.getByRole('button', { name: 'Generate API key' }));
        mockKeyCT = 'account-key';
        mockUser = userWithKeyList();
        const reloaded = holdNext<unknown[]>(mockGetKeysCT);
        await settle(() => generated.resolve({ key: 'account-key', secret: 'secret-1' }));
        await settle(() => reloaded.resolve([accountKey, walletKey]));
        return view;
      }

      function rerenderWith(view: ReturnType<typeof renderCoinTracking>, user: object | undefined): void {
        mockUser = user;
        view.rerender(<CoinTracking rootRef={{ current: null }} />);
      }

      it('shows the generated key and its secret on their own when a reload fails after one that listed its row', async () => {
        const view = await generateAccountKey();

        // the row of the list holds the secret, and nothing shows twice
        expect(screen.getAllByText('API key of your account')).toHaveLength(1);
        expect(screen.getAllByText('blanked:secret-1')).toHaveLength(1);
        expect(deleteButtons()).toHaveLength(2);

        // a later reload of the user loads the list again, and that request fails
        const failed = holdNext<never>(mockGetKeysCT);
        await settle(() => rerenderWith(view, userWithKeyList()));
        await settle(() => failed.reject({ statusCode: 500, message: 'List failed' }));

        expect(screen.getByTestId('error-hint')).toHaveTextContent('List failed');
        expect(deleteButtons()).toHaveLength(0);
        expect(screen.getAllByText('API key of your account')).toHaveLength(1);
        expect(screen.getByText('blanked:account-key')).toBeInTheDocument();
        expect(screen.getByText('blanked:secret-1')).toBeInTheDocument();
        const copyButtons = screen.getAllByRole('button', { name: 'Copy' });
        expect(copyButtons).toHaveLength(2);
        fireEvent.click(copyButtons[0]);
        expect(mockCopy).toHaveBeenLastCalledWith('account-key');
        fireEvent.click(copyButtons[1]);
        expect(mockCopy).toHaveBeenLastCalledWith('secret-1');
      });

      it('shows no deleted key or secret when the switch comes back after a delete in the one-key view', async () => {
        const view = await generateAccountKey();
        expect(screen.getByText('blanked:secret-1')).toBeInTheDocument();

        // the API withdraws the switch: the one-key view shows the key with its secret
        await settle(() => rerenderWith(view, { id: 1, capabilities: { canManageHistoryApiKeys: false } }));
        expect(screen.getByText('blanked:account-key')).toBeInTheDocument();
        expect(screen.getByText('blanked:secret-1')).toBeInTheDocument();

        const deleted = holdNext<void>(mockDeleteKeyCT);
        fireEvent.click(deleteButtons()[0]);
        expect(mockDeleteKeyCT).toHaveBeenCalledTimes(1);
        mockKeyCT = undefined;
        await settle(() => deleted.resolve());
        expect(screen.getByRole('button', { name: 'Generate API key' })).toBeEnabled();
        expect(screen.queryByText('blanked:secret-1')).not.toBeInTheDocument();

        // the switch on again: neither while its list loads nor after does the deleted key or its secret show
        const reloaded = holdNext<unknown[]>(mockGetKeysCT);
        await settle(() => rerenderWith(view, userWithKeyList()));
        expect(screen.getByTestId('spinner')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Generate API key' })).toBeEnabled();
        expect(screen.queryByText('blanked:account-key')).not.toBeInTheDocument();
        expect(screen.queryByText('API secret')).not.toBeInTheDocument();

        await settle(() => reloaded.resolve([walletKey]));
        expect(screen.queryByText('blanked:account-key')).not.toBeInTheDocument();
        expect(screen.queryByText('API secret')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Generate API key' })).toBeEnabled();
      });

      it('drops the generated key and its secret when a later list of the account no longer has it', async () => {
        const view = await generateAccountKey();
        expect(screen.getByText('blanked:secret-1')).toBeInTheDocument();

        // the key was deleted elsewhere; the next list has no account key (keyCT of the context is not renewed yet)
        const next = holdNext<unknown[]>(mockGetKeysCT);
        await settle(() => rerenderWith(view, userWithKeyList()));
        await settle(() => next.resolve([walletKey]));

        expect(screen.queryByText('API key of your account')).not.toBeInTheDocument();
        expect(screen.queryByText('blanked:account-key')).not.toBeInTheDocument();
        expect(screen.queryByText('blanked:secret-1')).not.toBeInTheDocument();

        // a failed reload afterwards brings nothing of it back
        const failed = holdNext<never>(mockGetKeysCT);
        await settle(() => rerenderWith(view, userWithKeyList()));
        await settle(() => failed.reject({ statusCode: 500, message: 'List failed' }));
        expect(screen.getByTestId('error-hint')).toHaveTextContent('List failed');
        expect(screen.queryByText('blanked:secret-1')).not.toBeInTheDocument();
        expect(screen.queryByText('API secret')).not.toBeInTheDocument();
      });

      it('keeps the generated key when a list requested before it arrived does not hold it yet', async () => {
        const loaded = holdNext<unknown[]>(mockGetKeysCT);
        const generated = holdNext<{ key: string; secret: string }>(mockGenerateKeyCT);
        renderCoinTracking();
        fireEvent.click(screen.getByRole('button', { name: 'Generate API key' }));
        await settle(() => generated.resolve({ key: 'account-key', secret: 'secret-1' }));

        await settle(() => loaded.resolve([walletKey]));

        expect(screen.getByText('API key of your account')).toBeInTheDocument();
        expect(screen.getByText('blanked:account-key')).toBeInTheDocument();
        expect(screen.getByText('blanked:secret-1')).toBeInTheDocument();
      });
    });

    it('loads the list once the user arrives with the switch on after the screen opened', async () => {
      mockUser = undefined;
      mockKeyCT = 'account-key';
      const view = renderCoinTracking();
      expect(mockGetKeysCT).not.toHaveBeenCalled();
      expect(screen.getByText('blanked:account-key')).toBeInTheDocument();

      mockUser = userWithKeyList();
      const loaded = holdNext<unknown[]>(mockGetKeysCT);
      view.rerender(<CoinTracking rootRef={{ current: null }} />);
      expect(mockGetKeysCT).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('spinner')).toBeInTheDocument();

      await settle(() => loaded.resolve([accountKey, walletKey]));

      expect(screen.getByText('API key of your account')).toBeInTheDocument();
      expect(deleteButtons()).toHaveLength(2);
    });
  });
});
