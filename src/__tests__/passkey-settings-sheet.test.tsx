const mockChangeLanguage = jest.fn();
let mockLanguageIndex = 1;
// The API may answer a language without a foreign name; the sheet then shows its name.
const LANGUAGES = [
  { id: 1, symbol: 'DE', name: 'German', foreignName: 'Deutsch' },
  { id: 2, symbol: 'EN', name: 'English', foreignName: 'English' },
  { id: 3, symbol: 'IT', name: 'Italian', foreignName: '' },
];

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (namespace: string, text: string): string => {
      if (mockLanguageIndex !== 0 || (text !== 'On' && text !== 'Off')) return text;
      const german = jest.requireActual<Record<string, Record<string, string>>>('../translations/languages/de.json');
      return german[namespace][text];
    },
    availableLanguages: LANGUAGES,
    language: LANGUAGES[mockLanguageIndex],
    changeLanguage: (language: unknown) => mockChangeLanguage(language),
  }),
}));

// The hardware-key and the support rows navigate; the test records it.
const mockNavigate = jest.fn();
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
// The CoinTracking export saves its file through the browser; the test only records it.
const mockSaveFile = jest.fn();
jest.mock('../components/home/wallet/passkey-business', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-business'),
  saveFile: (...args: unknown[]) => mockSaveFile(...args),
}));

// wallet-api's config, read by the one reader of wallet-api's switches.
const mockWalletConfig = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  ...jest.requireActual('../components/home/wallet/wallet-client'),
  createWalletClient: () => ({ walletConfig: () => mockWalletConfig() }),
}));

import type { ContextType } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { EXPORT_SCOPE_HINT } from '../components/home/wallet/passkey-business-history';
import { GlassChoiceContext } from '../components/home/wallet/passkey-glass/choice';
import type { ModeState } from '../components/home/wallet/passkey-network-mode';
import { resetWalletFeatures } from '../components/home/wallet/passkey-wallet-features';
import PasskeySettingsSheet from '../components/home/wallet/passkey-settings-sheet';
import { FeatureFlags } from '../config/feature-flags';

// The cases set the switches they depend on themselves: Security and Help open in place and the FAQ row of Support
// shows (walletSettingsGroups on, no onSupport: the switch walletSupport off), the imported wallets and the hardware
// wallets have their rows; the block "with the switch walletSettingsGroups off" tests the other position. Export and the danger zone open in place in both positions.
const configuredFlags = { ...FeatureFlags };
beforeEach(() => {
  mockLanguageIndex = 1;
  FeatureFlags.walletSettingsGroups = true;
  FeatureFlags.walletSeedImport = true;
  FeatureFlags.hardwareWallets = true;
  mockNavigate.mockClear();
  mockWalletConfig.mockReset();
  resetWalletFeatures();
});
afterAll(() => {
  Object.assign(FeatureFlags, configuredFlags);
});

function renderSheet(
  overrides: Partial<Parameters<typeof PasskeySettingsSheet>[0]> = {},
  glass: ContextType<typeof GlassChoiceContext> = null,
) {
  const props = {
    busy: false,
    currency: 'CHF' as const,
    onCurrencyChange: jest.fn(),
    onWords: jest.fn(),
    onRefresh: jest.fn(),
    onStatus: jest.fn(),
    onDiagnostics: jest.fn(),
    onAnotherPasskey: jest.fn(),
    onSignOut: jest.fn(),
    onRevoke: jest.fn(),
    onClose: jest.fn(),
    ...overrides,
  };
  const view = render(<PasskeySettingsSheet {...props} />, {
    wrapper: ({ children }) => <GlassChoiceContext.Provider value={glass}>{children}</GlassChoiceContext.Provider>,
  });
  return { ...props, view };
}

function exportClient(getCoinTrackingExport = jest.fn()) {
  return { getHistory: jest.fn(), getHistoryEntry: jest.fn(), getHistoryReceipt: jest.fn(), getCoinTrackingExport };
}

function follows(first: HTMLElement, second: HTMLElement): boolean {
  return Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
}

describe('PasskeySettingsSheet', () => {
  it('only offers the effect inside the glass layout, as Off and On', () => {
    renderSheet();
    expect(screen.queryByRole('group', { name: 'Glass effect' })).toBeNull();
    cleanup();
    const toggle = jest.fn();
    renderSheet({}, { checked: true, effect: true, available: true, toggle, settle: jest.fn() });
    fireEvent.click(screen.getByRole('button', { name: 'Display' }));
    const control = screen.getByRole('group', { name: 'Glass effect' });
    const on = within(control).getByRole('button', { name: 'On' });
    expect(on).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(on);
    expect(toggle).not.toHaveBeenCalled();
    fireEvent.click(within(control).getByRole('button', { name: 'Off', pressed: false }));
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it('labels the glass effect An in German and disables it when the browser requires opaque controls', () => {
    mockLanguageIndex = 0;
    renderSheet({}, { checked: false, effect: false, available: false, toggle: jest.fn(), settle: jest.fn() });
    fireEvent.click(screen.getByRole('button', { name: 'Display' }));
    const control = screen.getByRole('group', { name: 'Glass effect' });
    expect(within(control).getByRole('button', { name: 'An' })).toBeDisabled();
    expect(within(control).getByRole('button', { name: 'Aus', pressed: true })).toBeDisabled();
  });

  it('lists the languages, marks the current one and changes it', () => {
    renderSheet();
    const group = screen.getByRole('group', { name: 'Language' });
    const german = within(group).getByRole('button', { name: 'Deutsch' });
    expect(german).toHaveAttribute('aria-pressed', 'false');
    expect(german).toHaveAttribute('lang', 'de');
    expect(within(group).getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group).getByRole('button', { name: 'Italian' })).toHaveAttribute('lang', 'it');
    fireEvent.click(german);
    expect(mockChangeLanguage).toHaveBeenCalledWith(LANGUAGES[0]);
  });

  describe('Recommendations (switch walletReferral)', () => {
    const referralRow = /^Recommendations/;

    it.each([
      ['a passkey account', false],
      ['an e-mail account', true],
    ])('shows the row first, right below the tile, for %s and opens the page', (_kind, emailAccount) => {
      const { onReferral } = renderSheet({ onReferral: jest.fn(), emailAccount });
      const dialog = screen.getByRole('dialog', { name: 'Settings' });
      const row = within(dialog).getByRole('button', { name: referralRow });
      expect(row).toHaveTextContent('Referral link and invitations');
      // The first entry after the X: a box of its own, no group heading above it, before Display.
      expect(within(dialog).getAllByRole('button')[1]).toBe(row);
      expect(follows(row, screen.getByText('Display'))).toBe(true);
      expect(row.closest('div')?.previousElementSibling).toHaveTextContent(
        emailAccount ? 'E-mail and password' : 'Passkey on this device',
      );
      expect(row.closest('div')?.previousElementSibling).toHaveClass('mb-3');
      fireEvent.click(row);
      expect(onReferral).toHaveBeenCalledTimes(1);
    });

    it('is disabled while the wallet is busy', () => {
      renderSheet({ onReferral: jest.fn(), busy: true });
      expect(screen.getByRole('button', { name: referralRow })).toBeDisabled();
    });

    it('shows no row without its action, and the tile keeps its spacing', () => {
      renderSheet();
      expect(screen.queryByRole('button', { name: referralRow })).not.toBeInTheDocument();
      expect(screen.getByText('Passkey on this device').closest('div.flex')).toHaveClass('mb-5');
    });
  });

  describe('Export (owner order of 2026-12-15)', () => {
    it('holds the recovery phrase, the way out of DFX and the CoinTracking exports, closed at first', async () => {
      const file = { data: new Blob(['csv']), headers: {} };
      const client = exportClient(jest.fn().mockResolvedValue(file));
      const props = renderSheet({ onExit: jest.fn(), exportClient: client });
      const toggle = screen.getByRole('button', { name: 'Export' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(toggle).toHaveAttribute('aria-controls', 'passkey-settings-export');
      expect(toggle.closest('h3')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Export recovery phrase' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Open your wallet outside DFX/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /CSV/ })).not.toBeInTheDocument();

      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const group = document.getElementById('passkey-settings-export') as HTMLElement;
      const words = within(group).getByRole('button', { name: 'Export recovery phrase' });
      const exit = within(group).getByRole('button', { name: /Open your wallet outside DFX/ });
      const coinTracking = within(group).getByRole('button', { name: 'Export for CoinTracking (CSV)' });
      // In this order: the recovery phrase, the way out of DFX, then the CoinTracking exports with their hint.
      expect(follows(words, exit)).toBe(true);
      expect(follows(exit, coinTracking)).toBe(true);
      expect(exit).toHaveTextContent('Standard wallets and watch-only');
      expect(within(group).getByText(EXPORT_SCOPE_HINT)).toBeInTheDocument();

      fireEvent.click(words);
      expect(props.onWords).toHaveBeenCalledTimes(1);
      fireEvent.click(exit);
      expect(props.onExit).toHaveBeenCalledTimes(1);
      await act(async () => fireEvent.click(coinTracking));
      expect(client.getCoinTrackingExport).toHaveBeenCalledWith({ scope: 'all' });
      expect(mockSaveFile).toHaveBeenCalledWith(file, 'dfx-wallet-cointracking-all.csv');

      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('button', { name: 'Export recovery phrase' })).not.toBeInTheDocument();
    });

    it('holds only the recovery phrase without the way out of DFX and without the merged history', () => {
      renderSheet();
      fireEvent.click(screen.getByRole('button', { name: 'Export' }));
      const group = document.getElementById('passkey-settings-export') as HTMLElement;
      expect(
        within(group)
          .getAllByRole('button')
          .map((button) => button.textContent),
      ).toEqual(['Export recovery phrase']);
      expect(screen.queryByText('Open your wallet outside DFX')).not.toBeInTheDocument();
      expect(screen.queryByText(EXPORT_SCOPE_HINT)).not.toBeInTheDocument();
    });

    it('opens while the wallet is busy and shows its entries disabled', () => {
      renderSheet({ busy: true, onExit: jest.fn() });
      const toggle = screen.getByRole('button', { name: 'Export' });
      expect(toggle).toBeEnabled();
      fireEvent.click(toggle);
      expect(screen.getByRole('button', { name: 'Export recovery phrase' })).toBeDisabled();
      expect(screen.getByRole('button', { name: /Open your wallet outside DFX/ })).toBeDisabled();
    });

    it('has no group Advanced any more and no recovery phrase under Security', () => {
      renderSheet({ onExit: jest.fn(), onPassword: jest.fn() });
      expect(screen.queryByRole('button', { name: 'Advanced' })).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Advanced' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Security' }));
      const security = document.getElementById('passkey-settings-security') as HTMLElement;
      expect(within(security).queryByRole('button', { name: 'Export recovery phrase' })).not.toBeInTheDocument();
      expect(within(security).queryByRole('button', { name: /Open your wallet outside DFX/ })).not.toBeInTheDocument();
    });
  });

  describe('Sign out (owner order of 2026-12-15)', () => {
    it('is a tile of its own at the very bottom, outside every group, with the sentence what it does', () => {
      const props = renderSheet({ onExit: jest.fn(), exportClient: exportClient() });
      const signOut = screen.getByRole('button', { name: 'Sign out' });
      // Visible at once, without opening a group.
      expect(signOut).toBeVisible();
      expect(signOut).toHaveTextContent('Locks the wallet. Your passkey opens it again.');
      expect(signOut.closest('[id^="passkey-settings-"]')).toBeNull();
      // Below the danger zone, and the last button of the sheet.
      expect(follows(screen.getByRole('button', { name: 'Danger zone' }), signOut)).toBe(true);
      const buttons = screen.getAllByRole('button');
      expect(buttons[buttons.length - 1]).toBe(signOut);
      fireEvent.click(screen.getByRole('button', { name: 'Help' }));
      const help = document.getElementById('passkey-settings-help') as HTMLElement;
      expect(within(help).queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
      fireEvent.click(signOut);
      expect(props.onSignOut).toHaveBeenCalledTimes(1);
    });

    it('is disabled while the wallet is busy', () => {
      renderSheet({ busy: true });
      expect(screen.getByRole('button', { name: 'Sign out' })).toBeDisabled();
    });

    it('stays the last tile with the switch walletSettingsGroups off', () => {
      FeatureFlags.walletSettingsGroups = false;
      renderSheet();
      const buttons = screen.getAllByRole('button');
      expect(buttons[buttons.length - 1]).toBe(screen.getByRole('button', { name: 'Sign out' }));
    });
  });

  describe('groups that open in place (switch walletSettingsGroups on)', () => {
    const groups = [
      {
        name: 'Security',
        id: 'passkey-settings-security',
        entries: ['Change password', /^Imported wallets/, 'DFX Ultra', /^Hardware wallets/],
      },
      {
        name: 'Export',
        id: 'passkey-settings-export',
        entries: [
          'Export recovery phrase',
          /Open your wallet outside DFX/,
          'Export for CoinTracking (CSV)',
          'Export without the DFX account (CSV)',
        ],
      },
      {
        name: 'Help',
        id: 'passkey-settings-help',
        entries: ['Reload data', 'Check passkey status', 'Record a diagnostic', 'Use another passkey'],
      },
      { name: 'Danger zone', id: 'passkey-settings-danger', entries: ['Block passkey'] },
    ];
    const everyEntry = {
      onPassword: jest.fn(),
      onUltra: jest.fn(),
      onExit: jest.fn(),
      onWallets: jest.fn(),
      exportClient: exportClient(),
    };

    it('starts with Security, Export, Help and the danger zone closed, Display and Wallets open', () => {
      renderSheet(everyEntry);
      for (const { name, id, entries } of groups) {
        const toggle = screen.getByRole('button', { name });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(toggle).toHaveAttribute('aria-controls', id);
        expect(toggle.closest('h3')).toBeInTheDocument();
        expect(document.getElementById(id)).not.toBeVisible();
        for (const entry of entries) expect(screen.queryByRole('button', { name: entry })).not.toBeInTheDocument();
      }
      expect(screen.getByRole('group', { name: 'Currency' })).toBeVisible();
      expect(screen.getByRole('group', { name: 'Language' })).toBeVisible();
      expect(screen.getByRole('button', { name: /Manage wallets/ })).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Display' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Wallets' })).not.toBeInTheDocument();
      const headings = screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
      expect(headings).toEqual(['Display', 'Wallets', 'Support', 'Security', 'Export', 'Help', 'Danger zone']);
    });

    it.each(groups)('opens and closes $name in place and reaches each of its entries', ({ name, entries }) => {
      renderSheet(everyEntry);
      const toggle = screen.getByRole('button', { name });
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      for (const entry of entries) expect(screen.getByRole('button', { name: entry })).toBeVisible();
      // The other groups stay closed.
      for (const other of groups.filter((group) => group.name !== name)) {
        expect(screen.getByRole('button', { name: other.name })).toHaveAttribute('aria-expanded', 'false');
      }
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      for (const entry of entries) expect(screen.queryByRole('button', { name: entry })).not.toBeInTheDocument();
    });

    it('opens a group through a native button that takes the keyboard focus', () => {
      renderSheet(everyEntry);
      const toggle = screen.getByRole('button', { name: 'Help' });
      // A native button: Enter and Space click it.
      expect(toggle.tagName).toBe('BUTTON');
      toggle.focus();
      expect(toggle).toHaveFocus();
      fireEvent.click(toggle);
      expect(screen.getByRole('button', { name: 'Reload data' })).toBeVisible();
    });

    it('keeps the result of a Help entry in the open group', () => {
      renderSheet({ note: 'Data reloaded.', noteKind: 'refresh' });
      fireEvent.click(screen.getByRole('button', { name: 'Help' }));
      expect(within(screen.getByRole('button', { name: 'Reload data' })).getByRole('status')).toHaveTextContent(
        'Data reloaded.',
      );
    });

    it('shows no Security group while it has no entry', () => {
      FeatureFlags.walletSeedImport = false;
      FeatureFlags.hardwareWallets = false;
      renderSheet();
      expect(screen.queryByRole('button', { name: 'Security' })).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Security' })).not.toBeInTheDocument();
    });

    it.each([
      ['a password wallet', { onPassword: jest.fn() }, {}, 'Change password'],
      ['DFX Ultra', { onUltra: jest.fn() }, {}, 'DFX Ultra'],
      ['the imported wallets', {}, { walletSeedImport: true }, /^Imported wallets/],
      ['the hardware wallets', {}, { hardwareWallets: true }, /^Hardware wallets/],
    ] as const)('shows Security for %s alone', (_name, props, flags, entry) => {
      FeatureFlags.walletSeedImport = false;
      FeatureFlags.hardwareWallets = false;
      Object.assign(FeatureFlags, flags);
      renderSheet(props);
      fireEvent.click(screen.getByRole('button', { name: 'Security' }));
      const security = document.getElementById('passkey-settings-security') as HTMLElement;
      expect(within(security).getAllByRole('button')).toHaveLength(1);
      expect(within(security).getByRole('button', { name: entry })).toBeVisible();
    });

    it('shows the Support row visible after Wallets and before Security, linking the FAQ in the app language', () => {
      renderSheet(everyEntry);
      const heading = screen.getByRole('heading', { name: 'Support' });
      const support = screen.getByRole('link', { name: /Support for your questions/ });
      expect(support).toBeVisible();
      expect(support).toHaveTextContent('FAQ on docs.dfx.swiss, opens in a new tab');
      // The app language of the mocked context is English; another site in a new tab, never a page of the main app.
      expect(support).toHaveAttribute('href', 'https://docs.dfx.swiss/en/faq.html');
      expect(support).toHaveAttribute('target', '_blank');
      expect(support).toHaveAttribute('rel', 'noopener noreferrer');
      expect(follows(screen.getByRole('heading', { name: 'Wallets' }), heading)).toBe(true);
      expect(follows(heading, screen.getByRole('heading', { name: 'Security' }))).toBe(true);
      fireEvent.click(support);
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('keeps the Support link usable while the wallet is busy: it opens another site and changes nothing here', () => {
      renderSheet({ busy: true });
      expect(screen.getByRole('link', { name: /Support for your questions/ })).toHaveAttribute(
        'href',
        'https://docs.dfx.swiss/en/faq.html',
      );
    });
  });

  describe('with the switch walletSettingsGroups off', () => {
    beforeEach(() => {
      FeatureFlags.walletSettingsGroups = false;
    });

    it('shows Security and Help as open groups with plain headings and no Support row; Export still opens in place', () => {
      renderSheet({ exportClient: exportClient(), onUltra: jest.fn(), onExit: jest.fn() });
      for (const name of ['Security', 'Help']) {
        expect(screen.getByRole('heading', { name })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
      }
      for (const entry of ['DFX Ultra', 'Reload data', 'Sign out']) {
        expect(screen.getByRole('button', { name: entry })).toBeVisible();
      }
      // The entries of an open group sit in its card, right after its heading.
      for (const [heading, entry] of [
        ['Security', 'DFX Ultra'],
        ['Help', 'Reload data'],
      ]) {
        const card = screen.getByRole('button', { name: entry }).parentElement as HTMLElement;
        expect(card).toHaveClass('rounded-[16px]', 'bg-dfxGray-300');
        expect(screen.getByRole('heading', { name: heading }).nextElementSibling).toBe(card);
      }
      expect(screen.queryByRole('heading', { name: 'Support' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Support for your questions/ })).not.toBeInTheDocument();
      // Export and the danger zone open in place in both positions.
      const toggle = screen.getByRole('button', { name: 'Export' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('button', { name: 'Export recovery phrase' })).not.toBeInTheDocument();
      fireEvent.click(toggle);
      expect(screen.getByRole('button', { name: 'Export recovery phrase' })).toBeVisible();
      expect(screen.getByRole('button', { name: /Open your wallet outside DFX/ })).toBeVisible();
      expect(screen.getByRole('button', { name: 'Export for CoinTracking (CSV)' })).toBeVisible();
      expect(screen.getByRole('button', { name: 'Danger zone' })).toHaveAttribute('aria-expanded', 'false');
    });
  });

  it.each([true, false])(
    'shows no source code links and follows Support or Display with Security (walletSettingsGroups %s)',
    (grouped) => {
      FeatureFlags.walletSettingsGroups = grouped;
      renderSheet({ onPassword: jest.fn() });
      expect(screen.queryByRole('heading', { name: 'Open source' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Source code/ })).not.toBeInTheDocument();
      const headings = screen.getAllByRole('heading', { level: 3 }).map((item) => item.textContent);
      const security = headings.indexOf('Security');
      expect(headings[security - 1]).toBe(grouped ? 'Support' : 'Display');
    },
  );

  it('marks the current currency and changes it', () => {
    const props = renderSheet();
    const group = screen.getByRole('group', { name: 'Currency' });
    const chf = within(group).getByRole('button', { name: 'CHF' });
    expect(chf).toHaveAttribute('aria-pressed', 'true');
    const other = within(group)
      .getAllByRole('button')
      .find((button) => button.textContent !== 'CHF') as HTMLElement;
    expect(other).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(other);
    expect(props.onCurrencyChange).toHaveBeenCalledWith(other.textContent);
  });

  it('opens the hardware wallets page from Security', () => {
    renderSheet();
    fireEvent.click(screen.getByRole('button', { name: 'Security' }));
    fireEvent.click(screen.getByRole('button', { name: /Hardware wallets/ }));
    expect(mockNavigate).toHaveBeenCalledWith('/wallet/hardware');
  });

  describe('the note of the last action', () => {
    const scrollIntoView = jest.fn();
    beforeAll(() => {
      Element.prototype.scrollIntoView = scrollIntoView;
    });
    afterAll(() => {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    });
    beforeEach(() => scrollIntoView.mockClear());

    it('shows a failed action at the top and scrolls it into view', () => {
      renderSheet({ note: 'Reloading failed.', noteKind: 'message' });
      expect(screen.getByRole('alert')).toHaveTextContent('Reloading failed.');
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    });

    it('shows a note without a kind as an alert too', () => {
      renderSheet({ note: 'Something went wrong.' });
      expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong.');
    });

    it.each([
      ['refresh', 'Reload data', 'Data reloaded.'],
      ['status', 'Check passkey status', 'Your passkey is active.'],
      ['diagnostics', 'Record a diagnostic', 'Diagnostic recorded.'],
    ] as const)('shows the result of %s in its own row, not as an alert', (noteKind, row, text) => {
      renderSheet({ note: text, noteKind });
      fireEvent.click(screen.getByRole('button', { name: 'Help' }));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(within(screen.getByRole('button', { name: row })).getByRole('status')).toHaveTextContent(text);
      expect(scrollIntoView).not.toHaveBeenCalled();
    });
  });

  // Waystone is a network of the main wallet (passkey-waystone.tsx), no page of its own (owner decision of 2026-12-18):
  // the settings have no Experiments group, no Waystone entry and no way to /wallet/waystone or an offline demo.
  describe('no Waystone entry', () => {
    it('shows no Experiments group and reads no config for it, also while the switch waystoneRegtest is on', async () => {
      mockWalletConfig.mockResolvedValue({
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: true,
          BitcoinTestnet4: true,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: true,
        },
        families: {},
        features: { waystoneRegtest: true },
      });
      renderSheet();

      await act(async () => undefined);
      expect(screen.queryByRole('heading', { name: 'Experiments' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Waystone/ })).not.toBeInTheDocument();
      expect(screen.queryByText(/offline demo/i)).not.toBeInTheDocument();
      expect(mockWalletConfig).not.toHaveBeenCalled();
      expect(mockNavigate).not.toHaveBeenCalledWith('/wallet/waystone');
    });
  });

  // The desk hands onSupport only while the switch walletSupport is on (passkey-desk.test.tsx).
  describe('the wallet support pages (switch walletSupport)', () => {
    it.each([true, false])(
      'shows "Contact support" in the group Support instead of the FAQ, walletSettingsGroups %s',
      (grouped) => {
        FeatureFlags.walletSettingsGroups = grouped;
        const onSupport = jest.fn();
        renderSheet({ onSupport, onWallets: jest.fn() });
        const heading = screen.getByRole('heading', { name: 'Support' });
        const row = screen.getByRole('button', { name: /Contact support/ });
        expect(row).toBeVisible();
        expect(row).toHaveTextContent('Write us a ticket');
        expect(follows(screen.getByRole('heading', { name: 'Wallets' }), heading)).toBe(true);
        expect(follows(heading, row)).toBe(true);
        // The FAQ is on the support page now.
        expect(screen.queryByRole('link', { name: /Support for your questions/ })).not.toBeInTheDocument();
        fireEvent.click(row);
        expect(onSupport).toHaveBeenCalledTimes(1);
        expect(mockNavigate).not.toHaveBeenCalled();
      },
    );

    it('holds the row while the wallet is busy', () => {
      const onSupport = jest.fn();
      renderSheet({ onSupport, busy: true });
      const row = screen.getByRole('button', { name: /Contact support/ });
      expect(row).toBeDisabled();
      fireEvent.click(row);
      expect(onSupport).not.toHaveBeenCalled();
    });

    it('has no row without it, and the FAQ row of walletSettingsGroups stays', () => {
      renderSheet();
      expect(screen.queryByRole('button', { name: /Contact support/ })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Support for your questions/ })).toBeVisible();
    });
  });

  describe('Danger zone', () => {
    it('hides Block passkey until the danger zone is opened', () => {
      const props = renderSheet();
      expect(screen.queryByRole('button', { name: 'Block passkey' })).not.toBeInTheDocument();
      expect(screen.getByText('Block passkey')).not.toBeVisible();

      const danger = screen.getByRole('button', { name: 'Danger zone' });
      expect(danger).toHaveAttribute('aria-expanded', 'false');
      expect(danger).toHaveAttribute('aria-controls', 'passkey-settings-danger');
      expect(screen.getByRole('heading', { name: 'Danger zone' })).toContainElement(danger);

      fireEvent.click(danger);
      expect(danger).toHaveAttribute('aria-expanded', 'true');
      const block = screen.getByRole('button', { name: 'Block passkey' });
      expect(block.parentElement).toHaveAttribute('id', 'passkey-settings-danger');
      fireEvent.click(block);
      expect(props.onRevoke).toHaveBeenCalledTimes(1);

      fireEvent.click(danger);
      expect(danger).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('button', { name: 'Block passkey' })).not.toBeInTheDocument();
    });

    it('stays the last group, below Help', () => {
      renderSheet({ onExit: jest.fn() });
      const headings = screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
      expect(headings.slice(-2)).toEqual(['Help', 'Danger zone']);
    });

    it('is closed again each time the sheet opens', () => {
      const { view } = renderSheet({ onExit: jest.fn() });
      fireEvent.click(screen.getByRole('button', { name: 'Danger zone' }));
      fireEvent.click(screen.getByRole('button', { name: 'Export' }));
      expect(screen.getByRole('button', { name: 'Block passkey' })).toBeInTheDocument();

      // A new render with other props (a note, busy) keeps the choice while the sheet stays open.
      view.rerender(
        <PasskeySettingsSheet
          busy
          currency="CHF"
          onCurrencyChange={jest.fn()}
          onWords={jest.fn()}
          onImports={jest.fn()}
          onExit={jest.fn()}
          onRefresh={jest.fn()}
          onStatus={jest.fn()}
          onDiagnostics={jest.fn()}
          onAnotherPasskey={jest.fn()}
          onSignOut={jest.fn()}
          onRevoke={jest.fn()}
          onClose={jest.fn()}
        />,
      );
      expect(screen.getByRole('button', { name: 'Danger zone' })).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByRole('button', { name: 'Block passkey' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Export' })).toHaveAttribute('aria-expanded', 'true');

      // The desk unmounts the sheet when it closes; the next opening starts closed.
      view.unmount();
      renderSheet({ onExit: jest.fn() });
      expect(screen.getByRole('button', { name: 'Danger zone' })).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByRole('button', { name: 'Export' })).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('button', { name: 'Block passkey' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Open your wallet outside DFX/ })).not.toBeInTheDocument();
    });
  });
});

// Switch walletExpertMode: Expert mode in the Display group, with the choice of Mainnet or Testnet while it is on.
describe('PasskeySettingsSheet with Expert mode', () => {
  const ready = (expertMode: boolean, networkMode: 'mainnet' | 'testnet' = 'mainnet', patch = {}) => ({
    token: 't',
    status: 'ready' as const,
    settings: { expertMode, networkMode },
    ...patch,
  });

  function renderExpert(state: ModeState | undefined, busy = false, testnetOffered = true) {
    const expert = {
      state,
      testnetOffered,
      onExpertMode: jest.fn(),
      onNetworkMode: jest.fn(),
      onRetry: jest.fn(),
    };
    renderSheet({ expert, busy });
    return expert;
  }

  function group(name: string): HTMLElement {
    return screen.getByRole('group', { name });
  }

  it('names the choice Ein in German', () => {
    mockLanguageIndex = 0;
    renderExpert(ready(true));
    expect(within(group('Expert mode')).getByRole('button', { name: 'Ein' })).toBeVisible();
  });

  it('shows no Expert mode without the switch (no expert settings)', () => {
    renderSheet();
    expect(screen.queryByTestId('passkey-settings-expert')).toBeNull();
    expect(screen.queryByText('Expert mode')).toBeNull();
  });

  it('is off by default: Off pressed and no network choice; On asks to switch it on', () => {
    const expert = renderExpert(ready(false));
    const buttons = within(group('Expert mode')).getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual(['Off', 'On']);
    expect(within(group('Expert mode')).getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    fireEvent.click(within(group('Expert mode')).getByRole('button', { name: 'Off' }));
    expect(expert.onExpertMode).not.toHaveBeenCalled();
    fireEvent.click(within(group('Expert mode')).getByRole('button', { name: 'On' }));
    expect(expert.onExpertMode).toHaveBeenCalledWith(true);
  });

  it('offers Mainnet and Testnet while it is on, and switches it off again', () => {
    const expert = renderExpert(ready(true, 'testnet'));
    const network = group('Network');
    expect(
      within(network)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Mainnet', 'Testnet']);
    expect(within(network).getByRole('button', { name: 'Testnet' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(network).getByRole('button', { name: 'Testnet' }));
    expect(expert.onNetworkMode).not.toHaveBeenCalled();
    fireEvent.click(within(network).getByRole('button', { name: 'Mainnet' }));
    expect(expert.onNetworkMode).toHaveBeenCalledWith('mainnet');
    fireEvent.click(within(group('Expert mode')).getByRole('button', { name: 'On' }));
    expect(expert.onExpertMode).not.toHaveBeenCalled();
    fireEvent.click(within(group('Expert mode')).getByRole('button', { name: 'Off' }));
    expect(expert.onExpertMode).toHaveBeenCalledWith(false);
  });

  it('waits while a choice is saved or the wallet is busy, and says when a save failed', () => {
    const view = renderExpert(ready(true, 'mainnet', { saving: 'networkMode' }));
    for (const button of [
      ...within(group('Expert mode')).getAllByRole('button'),
      ...within(group('Network')).getAllByRole('button'),
    ]) {
      expect(button).toBeDisabled();
    }
    expect(view.onExpertMode).not.toHaveBeenCalled();
    cleanup();
    renderExpert(ready(true, 'mainnet', { error: 'Your choice could not be saved. Please try again.' }), true);
    expect(within(group('Expert mode')).getByRole('button', { name: 'On' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Your choice could not be saved. Please try again.');
  });

  it.each([undefined, { token: 't', status: 'loading' as const }])(
    'shows the loading line and no choice as made while the mode is read (%j)',
    (state) => {
      renderExpert(state);
      expect(screen.getByRole('status')).toHaveTextContent('Loading your network setting …');
      for (const button of within(group('Expert mode')).getAllByRole('button')) {
        expect(button).toBeDisabled();
        expect(button).toHaveAttribute('aria-pressed', 'false');
      }
      expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    },
  );

  it('offers an account that stored Expert mode only Off where wallet-api offers no network of Testnet', () => {
    const expert = renderExpert(ready(true, 'testnet'), false, false);
    expect(within(group('Expert mode')).getByRole('button', { name: 'On' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    expect(screen.queryByText('Testnet')).toBeNull();
    fireEvent.click(within(group('Expert mode')).getByRole('button', { name: 'Off' }));
    expect(expert.onExpertMode).toHaveBeenCalledWith(false);
  });

  it('shows Expert mode disabled with the reason where wallet-api cannot store it', () => {
    renderExpert({ token: 't', status: 'unavailable' });
    expect(screen.getByTestId('passkey-settings-expert-unavailable')).toHaveTextContent(
      'Expert mode cannot be saved for this wallet yet, so it stays off.',
    );
    for (const button of within(group('Expert mode')).getAllByRole('button')) expect(button).toBeDisabled();
    // It is off: Off shows as the choice, described by the reason.
    expect(within(group('Expert mode')).getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group('Expert mode')).getByRole('button', { name: 'On' })).toHaveAttribute('aria-pressed', 'false');
    expect(group('Expert mode')).toHaveAccessibleDescription(
      'Expert mode cannot be saved for this wallet yet, so it stays off.',
    );
  });

  it('offers Try again after a failed read', () => {
    const expert = renderExpert({ token: 't', status: 'failed' });
    expect(screen.getByRole('alert')).toHaveTextContent('Your network setting could not be loaded.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(expert.onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('PasskeySettingsSheet of an e-mail account', () => {
  it('names the e-mail and password and offers no passkey entries', () => {
    renderSheet({ emailAccount: true });
    expect(screen.getByText('E-mail and password')).toBeInTheDocument();
    expect(screen.getByText('Locks the wallet. Your e-mail address and password open it again.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check passkey status' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use another passkey' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Danger zone' })).toBeNull();
  });
});

describe('PasskeySettingsSheet in the glass design', () => {
  const glass = { checked: true, effect: true, available: true, toggle: jest.fn(), settle: jest.fn() };
  const mode = (expertMode: boolean, networkMode: 'mainnet' | 'testnet' = 'mainnet', patch = {}): ModeState => ({
    token: 't',
    status: 'ready' as const,
    settings: { expertMode, networkMode },
    ...patch,
  });

  function renderExpert(state: ModeState | undefined, busy = false, testnetOffered = true) {
    const expert = {
      state,
      testnetOffered,
      onExpertMode: jest.fn(),
      onNetworkMode: jest.fn(),
      onRetry: jest.fn(),
    };
    renderSheet({ expert, busy }, glass);
    return expert;
  }

  const expertRow = () => screen.getByRole('button', { name: 'Expert mode' });
  const features = () => screen.getByRole('group', { name: 'Additional features' });
  const headings = () => screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);

  it('folds Display like the other groups and names what is in it', () => {
    renderSheet({}, glass);
    const display = screen.getByRole('button', { name: 'Display' });
    expect(display).toHaveAttribute('aria-expanded', 'false');
    expect(display).toHaveAccessibleDescription('Currency, Language, Glass effect');
    expect(screen.queryByRole('group', { name: 'Currency' })).toBeNull();
    fireEvent.click(display);
    for (const name of ['Currency', 'Language', 'Glass effect']) {
      expect(screen.getByRole('group', { name })).toBeVisible();
    }
  });

  it.each([
    [undefined, undefined],
    [0, 'Not verified yet'],
    [30, 'KYC level 30'],
  ])('shows the account on top with the KYC level %s as the app holds it', (kycLevel, line) => {
    renderSheet({ kycLevel }, glass);
    const account = screen.getByTestId('passkey-settings-account');
    expect(account).toHaveTextContent('Your account');
    expect(account).toHaveTextContent('Passkey on this device: Unlocked');
    if (line) expect(screen.getByTestId('passkey-settings-kyc')).toHaveTextContent(line);
    else expect(screen.queryByTestId('passkey-settings-kyc')).toBeNull();
  });

  it('groups the entries under Advanced, Wallet and support, Security and help', () => {
    const expert = {
      state: mode(false),
      testnetOffered: true,
      onExpertMode: jest.fn(),
      onNetworkMode: jest.fn(),
      onRetry: jest.fn(),
    };
    const props = renderSheet({ expert, onWallets: jest.fn(), onSupport: jest.fn(), onReferral: jest.fn() }, glass);
    expect(headings()).toEqual(['Advanced', 'Wallet and support', 'Security and help']);
    // The settings alone come up from below (wallet-glass.css).
    expect(screen.getByRole('dialog', { name: 'Settings' })).toHaveClass('passkey-settings-sheet');
    const wallets = screen.getByRole('button', { name: /Manage wallets/ });
    expect(wallets).toHaveTextContent('Add addresses and keys');
    expect(screen.getByRole('button', { name: /Contact support/ }).parentElement).toBe(wallets.parentElement);
    const signOut = screen.getByRole('button', { name: 'Sign out' });
    expect(screen.queryByText('Locks the wallet. Your passkey opens it again.')).toBeNull();
    expect(screen.getAllByRole('button').at(-1)).toBe(signOut);
    fireEvent.click(signOut);
    expect(props.onSignOut).toHaveBeenCalledTimes(1);
  });

  it('leaves out the groups without an entry, and shows the FAQ where there are no support pages', () => {
    renderSheet({}, glass);
    expect(headings()).toEqual(['Wallet and support', 'Security and help']);
    expect(screen.getByRole('link', { name: /Support for your questions/ })).toBeVisible();
    cleanup();
    FeatureFlags.walletSettingsGroups = false;
    renderSheet({}, glass);
    expect(headings()).toEqual(['Security and help']);
    expect(screen.getByRole('button', { name: 'Security' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: 'Help' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens Security, Export, Help and the danger zone in place, each naming what it holds', () => {
    const props = renderSheet(
      { onPassword: jest.fn(), onUltra: jest.fn(), onExit: jest.fn(), exportClient: exportClient() },
      glass,
    );
    for (const [name, line, entry] of [
      ['Security', 'Change password, Imported wallets, DFX Ultra, Hardware wallets', 'DFX Ultra'],
      ['Export', 'Recovery words and exit', 'Recovery words'],
      ['Help', 'Reload, check the passkey, diagnostic', 'Reload data'],
      ['Danger zone', 'Block passkey', /^Block passkey/],
    ] as const) {
      const toggle = screen.getByRole('button', { name });
      expect(toggle).toHaveTextContent(`${name}${line}`);
      expect(screen.queryByRole('button', { name: entry })).not.toBeInTheDocument();
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const panel = document.getElementById(toggle.getAttribute('aria-controls') as string) as HTMLElement;
      expect(within(panel).getByRole('button', { name: entry })).toBeVisible();
    }
    // Each row has the name of the page it opens.
    expect(screen.getByRole('button', { name: /^Open in another app/ })).toHaveTextContent(
      'With your 12 words, also without DFX',
    );
    expect(screen.getByRole('button', { name: 'Export for CoinTracking (CSV)' })).toBeVisible();
    const block = screen.getByRole('button', { name: /^Block passkey/ });
    expect(block).toHaveTextContent('This passkey then no longer opens your wallet');
    fireEvent.click(block);
    expect(props.onRevoke).toHaveBeenCalledTimes(1);
  });

  it('names only what an e-mail account and a wallet without the way out of DFX have', () => {
    renderSheet({ emailAccount: true }, glass);
    expect(screen.getByRole('button', { name: 'Help' })).toHaveTextContent('HelpReload data, Record a diagnostic');
    expect(screen.getByRole('button', { name: 'Export' })).toHaveTextContent('ExportRecovery words');
    expect(screen.queryByRole('button', { name: 'Danger zone' })).not.toBeInTheDocument();
  });

  it('unfolds Expert mode in place, closed at first, and has no switch of its own', () => {
    renderExpert(mode(true));
    expect(expertRow()).toHaveAttribute('aria-expanded', 'false');
    expect(expertRow()).toHaveAttribute('aria-controls', 'passkey-settings-expert');
    expect(screen.queryByRole('group', { name: 'Additional features' })).toBeNull();
    fireEvent.click(expertRow());
    expect(expertRow()).toHaveAttribute('aria-expanded', 'true');
    expect(features()).toBeVisible();
    expect(features()).toHaveAccessibleDescription('For experienced users');
    expect(screen.queryByRole('switch')).toBeNull();
    fireEvent.click(expertRow());
    expect(screen.queryByRole('group', { name: 'Additional features' })).toBeNull();
  });

  it.each([
    ['Off', mode(false)],
    ['On · Mainnet', mode(true)],
    ['On · Testnet', mode(true, 'testnet')],
    // The choice counts once it is saved: until then the line keeps what applies.
    ['On · Testnet', mode(true, 'testnet', { saving: 'expertMode' })],
    ['Off', { token: 't', status: 'unavailable' }],
    ['Loading your network setting …', { token: 't', status: 'loading' }],
    ['Loading your network setting …', undefined],
    ['Your network setting could not be loaded.', { token: 't', status: 'failed' }],
  ] as [string, ModeState | undefined][])('says "%s" below the closed row', (line, state) => {
    renderExpert(state);
    expect(expertRow()).toHaveTextContent(`Expert mode${line}`);
    expect(expertRow()).toHaveAccessibleDescription(line);
  });

  it('uses the word An of the glass effect in German', () => {
    mockLanguageIndex = 0;
    renderExpert(mode(true, 'testnet'));
    expect(expertRow()).toHaveTextContent('Expert modeAn · Testnet');
    fireEvent.click(expertRow());
    expect(within(features()).getByRole('button', { name: 'An', pressed: true })).toBeVisible();
  });

  it('names Mainnet and hides the choice of the network where wallet-api offers no network of Testnet', () => {
    renderExpert(mode(true, 'testnet'), false, false);
    expect(expertRow()).toHaveTextContent('Expert modeOn · Mainnet');
    fireEvent.click(expertRow());
    expect(within(features()).getByRole('button', { name: 'On', pressed: true })).toBeVisible();
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    expect(document.getElementById('passkey-settings-expert-functions')).toHaveAttribute('hidden');
  });

  it('hides the functions while it is off, also from the tab order', () => {
    const expert = renderExpert(mode(false));
    fireEvent.click(expertRow());
    expect(within(features()).getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    // `hidden` takes the content out of sight, of the tab order and of screen readers.
    expect(document.getElementById('passkey-settings-expert-functions')).toHaveAttribute('hidden');
    fireEvent.click(within(features()).getByRole('button', { name: 'Off' }));
    expect(expert.onExpertMode).not.toHaveBeenCalled();
    fireEvent.click(within(features()).getByRole('button', { name: 'On' }));
    expect(expert.onExpertMode).toHaveBeenCalledWith(true);
    expect(expert.onNetworkMode).not.toHaveBeenCalled();
  });

  it('shows the network as a block of its own while it is on, with what the choice means', () => {
    let expert = renderExpert(mode(true));
    fireEvent.click(expertRow());
    expect(screen.getByText('Real bitcoin')).toBeVisible();
    const network = screen.getByRole('group', { name: 'Network' });
    fireEvent.click(within(network).getByRole('button', { name: 'Mainnet', pressed: true }));
    expect(expert.onNetworkMode).not.toHaveBeenCalled();
    fireEvent.click(within(network).getByRole('button', { name: 'Testnet' }));
    expect(expert.onNetworkMode).toHaveBeenCalledWith('testnet');
    cleanup();

    expert = renderExpert(mode(true, 'testnet'));
    fireEvent.click(expertRow());
    expect(screen.getByText('Test coins have no value')).toBeVisible();
    fireEvent.click(within(features()).getByRole('button', { name: 'Off' }));
    expect(expert.onExpertMode).toHaveBeenCalledWith(false);
  });

  it('holds the choices and says why while the mode is not known, cannot be stored or was not saved', () => {
    const held = () => {
      fireEvent.click(expertRow());
      for (const button of within(features()).getAllByRole('button')) expect(button).toBeDisabled();
    };
    renderExpert({ token: 't', status: 'unavailable' });
    held();
    expect(features()).toHaveAccessibleDescription(
      'For experienced users Expert mode cannot be saved for this wallet yet, so it stays off.',
    );
    cleanup();
    renderExpert(undefined);
    held();
    expect(screen.getByRole('status')).toHaveTextContent('Loading your network setting …');
    cleanup();
    const expert = renderExpert({ token: 't', status: 'failed' });
    held();
    expect(screen.getByRole('alert')).toHaveTextContent('Your network setting could not be loaded.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(expert.onRetry).toHaveBeenCalledTimes(1);
    cleanup();
    renderExpert(mode(true, 'mainnet', { saving: 'networkMode' }));
    held();
    for (const button of within(screen.getByRole('group', { name: 'Network' })).getAllByRole('button')) {
      expect(button).toBeDisabled();
    }
    cleanup();
    renderExpert(mode(true, 'mainnet', { error: 'Your choice could not be saved. Please try again.' }), true);
    held();
    expect(screen.getByRole('alert')).toHaveTextContent('Your choice could not be saved. Please try again.');
  });
});
