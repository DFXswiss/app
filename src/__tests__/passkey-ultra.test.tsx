// The page of DFX Ultra: its explanation and the choice of a setup, and where the wallets of the user's own keys appear
// (SWI-2 of docs/own-key-wallets.md). Their views have their own tests (passkey-hardware-multisig*.test.tsx).
const mockAccount = jest.fn();
let mockFeature = false;
let mockOwn: Record<string, unknown> | undefined;

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values: Record<string, string> = {}) =>
      text.replace(/{{(\w+)}}/g, (_match, name: string) => values[name]),
  }),
}));
jest.mock('../components/home/wallet/passkey-wallet-features', () => ({
  useWalletFeature: (name: string) => name === 'ultra' && mockFeature,
}));
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ ultraAccount: (...args: unknown[]) => mockAccount(...args) }),
}));
jest.mock('../components/home/wallet/passkey-hardware-multisig', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => {
    mockOwn = props;
    return <div data-testid="own-keys" />;
  },
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { KEYS_CHANGED } from '../components/home/wallet/passkey-hardware-multisig-account';
import { COMPARE_BEFORE_ADDING } from '../components/home/wallet/passkey-hardware-multisig-parts';
import { KEY_SET_WITHDRAWN } from '../components/home/wallet/passkey-hardware-multisig-send';
import { setOpenPasskey } from '../components/home/wallet/passkey-session';
import PasskeyUltra from '../components/home/wallet/passkey-ultra';
import PasskeyWalletPage from '../components/home/wallet/passkey-wallet-page';
import { LayoutContextProvider } from '../contexts/layout.context';
import { THREE_DEVICES, WITH_WALLET, accountView, coded, listed, walletRing } from '../test-utils/multisig';
import { openSession } from '../test-utils/multisig-view';
import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import italian from '../translations/languages/it.json';

const onHeld = jest.fn();
const SESSION = openSession();
const page = (session = SESSION) => <PasskeyUltra session={session} onHeld={onHeld} />;

beforeEach(() => {
  mockFeature = false;
  mockOwn = undefined;
  mockAccount.mockReset().mockResolvedValue(accountView([]));
});
afterEach(() => setOpenPasskey(undefined));

function click(name: string): void {
  fireEvent.click(screen.getByRole('button', { name }));
}

function setups(): HTMLElement[] {
  return within(screen.getByRole('group', { name: 'Choose your setup' })).getAllByRole('button');
}

describe('PasskeyUltra', () => {
  it('explains the 2-of-3 model and who signs what', () => {
    render(page());

    const intro = screen.getByTestId('passkey-ultra-intro');
    expect(within(intro).getByRole('heading', { name: 'A separate high-security wallet' })).not.toHaveFocus();
    expect(
      within(intro).getByText(
        /separate high-security wallet for Bitcoin and Ethereum\. Your DFX Web Wallet stays as it is\./,
      ),
    ).toBeInTheDocument();
    const keys = within(intro).getByRole('list', { name: 'The three keys' });
    expect(
      within(keys)
        .getAllByRole('listitem')
        .map((key) => key.textContent),
    ).toEqual(['Your key 1', 'Your key 2', 'DFX key']);
    expect(within(intro).getByText(/Any two of them are needed to move funds/)).toBeInTheDocument();
    expect(within(intro).getByRole('heading', { name: 'Who signs what' })).toBeInTheDocument();
    expect(within(intro).getByText('Receiving needs no signature.', { exact: false })).toBeInTheDocument();
    expect(within(intro).getByText('Both of your own keys sign. DFX does not sign transfers.')).toBeInTheDocument();
    expect(
      within(intro).getByText(
        'One of your keys signs together with DFX. DFX co-signs only a sale paid out to your own bank account.',
      ),
    ).toBeInTheDocument();
  });

  it('chooses the recommended setup with two hardware wallets and moves the focus to each new step', () => {
    render(page());
    click('Choose your setup');
    expect(screen.getByRole('heading', { name: 'Choose your setup' })).toHaveFocus();

    const [recommended, alternative] = setups();
    expect(recommended).toHaveTextContent('DFX key + two hardware wallets');
    expect(recommended).toHaveTextContent('Recommended');
    expect(recommended).toHaveTextContent('Two devices from the same maker are allowed too.');
    expect(recommended).not.toHaveTextContent('recommended maximum security standard');
    expect(alternative).toHaveTextContent('DFX key + one hardware wallet + your DFX Web Wallet');
    expect(alternative).not.toHaveTextContent('Recommended');
    expect(alternative).toHaveTextContent('This setup does not meet the recommended maximum security standard.');
    expect(recommended).toHaveAttribute('aria-pressed', 'false');
    expect(alternative).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();

    fireEvent.click(recommended);
    expect(setups()[0]).toHaveAttribute('aria-pressed', 'true');
    expect(setups()[1]).toHaveAttribute('aria-pressed', 'false');
    click('Continue');

    const summary = screen.getByTestId('passkey-ultra-summary');
    expect(within(summary).getByRole('heading', { name: 'Your setup' })).toHaveFocus();
    expect(within(summary).getByText('DFX key + two hardware wallets')).toBeInTheDocument();
    expect(within(summary).queryByRole('note')).not.toBeInTheDocument();
    expect(
      within(summary)
        .getAllByRole('listitem')
        .map((key) => key.textContent),
    ).toEqual([
      'Hardware wallet 1 (Ledger, Trezor or BitBox)',
      'Hardware wallet 2 (Ledger, Trezor or BitBox)',
      'DFX key',
    ]);
    expect(within(summary).getByText('Activating DFX Ultra is not available yet.')).toBeInTheDocument();
    expect(within(summary).getByRole('button', { name: 'Activate DFX Ultra' })).toBeDisabled();
  });

  it('marks the passkey setup as below the recommended standard and lets the customer change it', () => {
    render(page());
    click('Choose your setup');
    fireEvent.click(setups()[1]);
    click('Continue');

    const summary = screen.getByTestId('passkey-ultra-summary');
    expect(within(summary).getByRole('note')).toHaveTextContent(
      'This setup does not meet the recommended maximum security standard.',
    );
    expect(
      within(summary)
        .getAllByRole('listitem')
        .map((key) => key.textContent),
    ).toEqual(['Hardware wallet (Ledger, Trezor or BitBox)', 'Your DFX Web Wallet', 'DFX key']);

    click('Change setup');
    expect(screen.getByRole('heading', { name: 'Choose your setup' })).toHaveFocus();
    expect(setups()[1]).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  it('walks Back of the page through the steps and leaves Ultra only from the explanation', () => {
    const onBack = jest.fn();
    render(
      <PasskeyWalletPage title="DFX Ultra" onBack={onBack}>
        {page()}
      </PasskeyWalletPage>,
    );
    click('Choose your setup');
    fireEvent.click(setups()[1]);
    click('Continue');
    expect(screen.getByTestId('passkey-ultra-summary')).toBeInTheDocument();

    click('Back');
    expect(screen.getByRole('heading', { name: 'Choose your setup' })).toHaveFocus();
    expect(setups()[1]).toHaveAttribute('aria-pressed', 'true');
    click('Back');
    expect(screen.getByTestId('passkey-ultra-intro')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'A separate high-security wallet' })).toHaveFocus();
    expect(onBack).not.toHaveBeenCalled();

    click('Back');
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('shows each step from its top, and keeps its place while a setup is chosen', () => {
    const scroller = document.createElement('div');
    const scrollTo = jest.fn();
    scroller.scrollTo = scrollTo;
    render(
      <LayoutContextProvider
        scrollRef={{ current: scroller }}
        modalRootRef={{ current: null }}
        rootRef={{ current: null }}
      >
        {page()}
      </LayoutContextProvider>,
    );
    scrollTo.mockClear();
    click('Choose your setup');
    expect(scrollTo.mock.calls).toEqual([[0, 0]]);
    fireEvent.click(setups()[1]);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    click('Continue');
    expect(scrollTo).toHaveBeenCalledTimes(2);
    click('Change setup');
    expect(scrollTo).toHaveBeenCalledTimes(3);
  });

  describe('the wallets of own keys', () => {
    const OWN = 'Your own keys only';

    async function open(session = SESSION, answer: unknown = accountView([])) {
      mockFeature = true;
      if (answer instanceof Error) mockAccount.mockRejectedValue(answer);
      else mockAccount.mockResolvedValue(answer);
      setOpenPasskey(session);
      const view = render(page(session));
      await act(async () => undefined);
      return view;
    }
    // One group holds every setup; those of own keys follow the two with a key of DFX.
    const own = () => setups().slice(2);
    const connection = (online: boolean) =>
      act(async () => {
        Object.defineProperty(navigator, 'onLine', { configurable: true, value: online });
        window.dispatchEvent(new Event(online ? 'online' : 'offline'));
      });

    // SWI-2: without the feature, without the signal and without the route the page is the one before.
    it.each([
      ['its feature is off', () => Promise.resolve(render(page())), 0],
      ['its answer has no signal', () => open(SESSION, { wallets: [listed(THREE_DEVICES)] }), 1],
      ['it knows no such route', () => open(SESSION, coded('NotFound', { statusCode: 404 })), 1],
    ])('are not there while wallet-api says so little: %s', async (_name, start, asked) => {
      await start();
      expect(mockAccount).toHaveBeenCalledTimes(asked);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByText('Your multisig wallets')).not.toBeInTheDocument();
      click('Choose your setup');
      expect(setups()).toHaveLength(2);
      expect(screen.queryByText(OWN)).not.toBeInTheDocument();
    });

    it('are a choice of their own beside the setups with a key of DFX', async () => {
      await open(openSession(walletRing()));
      click('Choose your setup');
      expect(screen.getByRole('heading', { name: OWN })).toBeInTheDocument();
      expect(own().map((button) => button.querySelector('b')?.textContent)).toEqual([
        'Three BitBox02',
        'Two BitBox02 and this wallet',
        'Add an existing multisig wallet',
      ]);
      fireEvent.click(own()[1]);
      expect(own().map((button) => button.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
      fireEvent.click(setups()[0]);
      expect(own()[1]).toHaveAttribute('aria-pressed', 'false');
      fireEvent.click(own()[1]);
      click('Continue');
      expect(mockOwn).toMatchObject({ start: 'two-devices-and-wallet', online: true });
      act(() => (mockOwn?.onLeave as () => void)());
      expect(screen.getByRole('heading', { name: 'A separate high-security wallet' })).toHaveFocus();
    });

    it('need the open key ring for the setup with the key of this wallet', async () => {
      await open();
      click('Choose your setup');
      expect(own()).toHaveLength(2);
      fireEvent.click(own()[0]);
      click('Continue');
      expect(mockOwn).toMatchObject({ start: 'three-devices' });
    });

    it('are listed with their balance and whether they are confirmed, and open from there', async () => {
      await open(SESSION, accountView([listed(THREE_DEVICES), listed(WITH_WALLET, { id: 'set-2', bound: false })]));
      const rows = within(screen.getByRole('region', { name: 'Your multisig wallets' })).getAllByRole('button');
      expect(rows).toHaveLength(2);
      expect(rows[0]).toHaveTextContent(`Multisig wallet ${THREE_DEVICES.checksum}`);
      expect(rows[0]).toHaveTextContent('0.001');
      expect(rows[0]).not.toHaveTextContent('Not confirmed yet');
      expect(rows[1]).toHaveTextContent('Not confirmed yet');
      fireEvent.click(rows[1]);
      expect(mockOwn).toMatchObject({ start: { id: 'set-2' }, keys: { offered: true } });
    });

    it('are gone without internet, also a choice made before', async () => {
      await open(SESSION, accountView([listed(THREE_DEVICES)]));
      try {
        await connection(false);
        expect(screen.queryByText('Your multisig wallets')).not.toBeInTheDocument();
        await connection(true);
        click('Choose your setup');
        fireEvent.click(own()[0]);
        await connection(false);
        expect(screen.queryByText(OWN)).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
      } finally {
        await connection(true);
      }
      expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
    });

    // A fresh answer of wallet-api takes the open views with it, also one of code that is loaded already.
    it('close when wallet-api offers them no longer, but not over a payment that is being sent', async () => {
      await open(SESSION, accountView([listed(THREE_DEVICES)]));
      const answer = (next: unknown) => {
        mockAccount.mockResolvedValueOnce(next);
        return act(async () => void (await (mockOwn?.keys as { load(): Promise<unknown> }).load()));
      };
      const wallet = () => fireEvent.click(screen.getByRole('button', { name: /^Multisig wallet/ }));
      wallet();
      act(() => (mockOwn?.onHeld as (held: boolean) => void)(true));
      expect(onHeld).toHaveBeenLastCalledWith(true);
      await answer({ wallets: [] });
      expect(screen.getByTestId('own-keys')).toBeInTheDocument();
      act(() => (mockOwn?.onHeld as (held: boolean) => void)(false));
      expect(onHeld).toHaveBeenLastCalledWith(false);
      expect(screen.queryByTestId('own-keys')).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'A separate high-security wallet' })).toHaveFocus();
      expect(screen.queryByText('Your multisig wallets')).not.toBeInTheDocument();
      click('Choose your setup');
      expect(screen.queryByText(OWN)).not.toBeInTheDocument();

      await answer(accountView([]));
      expect(screen.getByText(OWN)).toBeInTheDocument();
      fireEvent.click(own()[0]);
      click('Continue');
      expect(screen.getByTestId('own-keys')).toBeInTheDocument();
      await answer({ wallets: [] });
      expect(screen.queryByTestId('own-keys')).not.toBeInTheDocument();
    });

    it('say after they closed how the payment ended, until the visitor goes on', async () => {
      await open(SESSION, accountView([listed(THREE_DEVICES)]));
      fireEvent.click(screen.getByRole('button', { name: /^Multisig wallet/ }));
      act(() => (mockOwn?.onHeld as (held: boolean) => void)(true));
      mockAccount.mockResolvedValueOnce({ wallets: [] });
      await act(async () => void (await (mockOwn?.keys as { load(): Promise<unknown> }).load()));
      act(() => {
        (mockOwn?.onEnded as (sentence: string) => void)('It ended.');
        (mockOwn?.onHeld as (held: boolean) => void)(false);
      });
      expect(screen.queryByTestId('own-keys')).not.toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent('It ended.');
      click('Choose your setup');
      expect(screen.queryByText('It ended.')).not.toBeInTheDocument();
    });

    it('are not listed while wallet-api names other keys for them than before, and the page says so', async () => {
      await open(SESSION, accountView([listed(THREE_DEVICES)]));
      mockAccount.mockResolvedValue(accountView([listed(THREE_DEVICES, { descriptor: WITH_WALLET.descriptor })]));
      try {
        await connection(false);
      } finally {
        await connection(true);
      }
      expect(screen.getByRole('alert')).toHaveTextContent(KEYS_CHANGED);
      expect(screen.queryByText('Your multisig wallets')).not.toBeInTheDocument();
    });

    it('stay as they were, marked as older, when they cannot be loaded again', async () => {
      await open(SESSION, accountView([listed(THREE_DEVICES)]));
      mockAccount.mockRejectedValue(coded('x'));
      try {
        await connection(false);
      } finally {
        await connection(true);
      }
      expect(screen.getByRole('alert')).toHaveTextContent('The data shown is older.');
      expect(screen.getByText('Your multisig wallets')).toBeInTheDocument();
    });
  });

  it('has every text in German, French and Italian', () => {
    const texts = [
      'DFX Ultra',
      'High-security wallet with 2 of 3 keys',
      'A separate high-security wallet',
      'Who signs what',
      'Choose your setup',
      'Recommended',
      'This setup does not meet the recommended maximum security standard.',
      'Activating DFX Ultra is not available yet.',
      'Activate DFX Ultra',
      'Change setup',
      'Your own keys only',
      'Your multisig wallets',
      'Three BitBox02',
      'Two BitBox02 and this wallet',
      'Add an existing multisig wallet',
      COMPARE_BEFORE_ADDING,
      KEYS_CHANGED,
      KEY_SET_WITHDRAWN,
    ];
    for (const messages of [de['screens/home'], fr['screens/home'], italian['screens/home']]) {
      const home = messages as Record<string, string>;
      for (const text of texts) {
        expect(typeof home[text]).toBe('string');
        expect(home[text].trim()).not.toBe('');
        if (text !== 'DFX Ultra') expect(home[text]).not.toBe(text);
      }
    }
  });

  it('names a hardware wallet with the word the catalogs already use for it', () => {
    const keys = [
      'DFX key + two hardware wallets',
      'Hardware wallet 1 (Ledger, Trezor or BitBox)',
      'Hardware wallet (Ledger, Trezor or BitBox)',
      'Your DFX Web Wallet takes the place of the second hardware wallet.',
    ];
    const word: [Record<string, string>, RegExp][] = [
      [fr['screens/home'] as Record<string, string>, /portefeuilles? matériels?/i],
      [italian['screens/home'] as Record<string, string>, /portafogli[o]? hardware/i],
    ];
    for (const [home, pattern] of word) {
      for (const key of keys) expect(home[key]).toMatch(pattern);
    }
  });
});
