// Unit tests of the CoinTracking component, as the coverage rule requires. The user context (the SDK), the
// settings, the window size, the app parameters and the component package are replaced, so these are not the real
// test of a website function. The form state is the real react-hook-form: the fake dropdowns read and write their
// field through useController, as the package's dropdowns do.

const mockGenerateKeyCT = jest.fn();
const mockDeleteKeyCT = jest.fn();
const mockUpdateFilterCT = jest.fn();
const mockCopy = jest.fn();
const mockBlankedAddress = jest.fn();
let mockFilterCT: string[] | undefined = [];
let mockKeyCT: string | undefined = undefined;
let mockLang: string | undefined = undefined;

jest.mock('@dfx.swiss/react', () => ({
  useUserContext: () => ({
    filterCT: mockFilterCT,
    keyCT: mockKeyCT,
    generateKeyCT: mockGenerateKeyCT,
    deleteKeyCT: mockDeleteKeyCT,
    updateFilterCT: mockUpdateFilterCT,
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
    StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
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
    mockFilterCT = [];
    mockKeyCT = undefined;
    mockLang = undefined;
    mockBlankedAddress.mockImplementation((address: string) => `blanked:${address}`);
    // An unexpected SDK call stays open instead of failing on a missing promise.
    mockGenerateKeyCT.mockReturnValue(new Promise(() => undefined));
    mockDeleteKeyCT.mockReturnValue(new Promise(() => undefined));
    mockUpdateFilterCT.mockReturnValue(new Promise(() => undefined));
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
});
