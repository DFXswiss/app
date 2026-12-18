const mockChangeLanguage = jest.fn();
// The API may answer a language without a foreign name; the sheet then shows its name.
const LANGUAGES = [
  { id: 1, symbol: 'DE', name: 'German', foreignName: 'Deutsch' },
  { id: 2, symbol: 'EN', name: 'English', foreignName: 'English' },
  { id: 3, symbol: 'IT', name: 'Italian', foreignName: '' },
];

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string) => text,
    availableLanguages: LANGUAGES,
    language: LANGUAGES[1],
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

// The Waystone experiment: whether this app version can offer it (the adapter; tested in waystone-experiment.test.ts)
// and wallet-api's config, read by the one reader of wallet-api's switches.
const mockWaystoneAvailable = jest.fn();
jest.mock('../util/waystone-experiment', () => ({
  WAYSTONE_FEATURE: 'waystoneRegtest',
  waystoneAvailable: () => mockWaystoneAvailable(),
}));
const mockWalletConfig = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  ...jest.requireActual('../components/home/wallet/wallet-client'),
  createWalletClient: () => ({ walletConfig: () => mockWalletConfig() }),
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { EXPORT_SCOPE_HINT } from '../components/home/wallet/passkey-business-history';
import { resetWalletFeatures } from '../components/home/wallet/passkey-wallet-features';
import PasskeySettingsSheet from '../components/home/wallet/passkey-settings-sheet';
import { FeatureFlags } from '../config/feature-flags';

// The cases set the switches they depend on themselves: Security and Help open in place and the Support row shows
// (walletSettingsGroups on), the imported wallets and the hardware wallets have their rows; the block "with the switch
// walletSettingsGroups off" tests the other position. Export and the danger zone open in place in both positions.
const configuredFlags = { ...FeatureFlags };
beforeEach(() => {
  FeatureFlags.walletSettingsGroups = true;
  FeatureFlags.walletSeedImport = true;
  FeatureFlags.hardwareWallets = true;
  // The Open source group has its own block below, which switches it on.
  FeatureFlags.walletSourceLinks = false;
  mockNavigate.mockClear();
  mockWaystoneAvailable.mockReturnValue(false);
  mockWalletConfig.mockReset();
  resetWalletFeatures();
});
afterAll(() => {
  Object.assign(FeatureFlags, configuredFlags);
});

function renderSheet(overrides: Partial<Parameters<typeof PasskeySettingsSheet>[0]> = {}) {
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
  const view = render(<PasskeySettingsSheet {...props} />);
  return { ...props, view };
}

function exportClient(getCoinTrackingExport = jest.fn()) {
  return { getHistory: jest.fn(), getHistoryEntry: jest.fn(), getHistoryReceipt: jest.fn(), getCoinTrackingExport };
}

function follows(first: HTMLElement, second: HTMLElement): boolean {
  return Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
}

describe('PasskeySettingsSheet', () => {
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
      expect(within(group).getAllByRole('button').map((button) => button.textContent)).toEqual([
        'Export recovery phrase',
      ]);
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

  describe('Open source (switch walletSourceLinks)', () => {
    beforeEach(() => {
      FeatureFlags.walletSourceLinks = true;
    });

    it.each([true, false])(
      'links both repositories after Support and before Security (walletSettingsGroups %s)',
      (grouped) => {
        FeatureFlags.walletSettingsGroups = grouped;
        renderSheet({ busy: true, onPassword: jest.fn() });
        const heading = screen.getByRole('heading', { name: 'Open source' });
        const app = screen.getByRole('link', { name: /Source code of the wallet app/ });
        const api = screen.getByRole('link', { name: /Source code of the wallet API/ });
        expect(app).toHaveTextContent('github.com/DFXswiss/app, opens in a new tab');
        expect(api).toHaveTextContent('github.com/DFXswiss/wallet-api, opens in a new tab');
        expect(app).toHaveAttribute('href', 'https://github.com/DFXswiss/app');
        expect(api).toHaveAttribute('href', 'https://github.com/DFXswiss/wallet-api');
        for (const link of [app, api]) {
          // Visible at once, also while the wallet is busy: another site in a new tab.
          expect(link).toBeVisible();
          expect(link).toHaveAttribute('target', '_blank');
          expect(link).toHaveAttribute('rel', 'noopener noreferrer');
        }
        const headings = screen.getAllByRole('heading', { level: 3 }).map((item) => item.textContent);
        const open = headings.indexOf('Open source');
        expect(headings[open - 1]).toBe(grouped ? 'Support' : 'Display');
        expect(headings[open + 1]).toBe('Security');
        expect(follows(heading, app)).toBe(true);
        expect(follows(app, api)).toBe(true);
        fireEvent.click(app);
        expect(mockNavigate).not.toHaveBeenCalled();
      },
    );

    it('shows no Open source group with the switch off', () => {
      FeatureFlags.walletSourceLinks = false;
      renderSheet();
      expect(screen.queryByRole('heading', { name: 'Open source' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Source code/ })).not.toBeInTheDocument();
    });
  });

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

  // wallet-api's switch waystoneRegtest (no switch of this app): the entry shows only while this app version can offer
  // the experiment and wallet-api's config names the switch as on.
  describe('Waystone experiment (wallet-api switch waystoneRegtest)', () => {
    const ENTRY = /Waystone experiment \(regtest\)/;

    it('opens the experiment from its own group while the switch is on', async () => {
      mockWaystoneAvailable.mockReturnValue(true);
      mockWalletConfig.mockResolvedValue({ families: {}, features: { waystoneRegtest: true } });
      renderSheet();

      const entry = await screen.findByRole('button', { name: ENTRY });
      expect(entry).toHaveTextContent('P2MR test with a disposable key, no real coins');
      expect(screen.getByRole('heading', { level: 3, name: 'Experiments' })).toBeInTheDocument();
      // Below Security, above Export.
      const headings = screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
      expect(headings.indexOf('Experiments')).toBe(headings.indexOf('Security') + 1);
      expect(headings.indexOf('Export')).toBe(headings.indexOf('Experiments') + 1);

      fireEvent.click(entry);
      expect(mockNavigate).toHaveBeenCalledWith('/wallet/waystone');
      expect(mockWalletConfig).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['an e-mail account', { emailAccount: true }],
      ['a password account', { onPassword: jest.fn() }],
    ])('shows the entry alike for %s, which needs no key for it', async (_case, overrides) => {
      mockWaystoneAvailable.mockReturnValue(true);
      mockWalletConfig.mockResolvedValue({ features: { waystoneRegtest: true } });
      renderSheet(overrides);

      expect(await screen.findByRole('button', { name: ENTRY })).toBeEnabled();
    });

    it('keeps the entry disabled while the sheet is busy', async () => {
      mockWaystoneAvailable.mockReturnValue(true);
      mockWalletConfig.mockResolvedValue({ features: { waystoneRegtest: true } });
      renderSheet({ busy: true });

      expect(await screen.findByRole('button', { name: ENTRY })).toBeDisabled();
    });

    it.each([
      ['off', { features: { waystoneRegtest: false } }],
      ['absent', { families: {}, features: { liveUpdates: true } }],
      ['absent from an older wallet-api without features', { families: {} }],
    ])('shows no entry while the switch is %s', async (_case, config) => {
      mockWaystoneAvailable.mockReturnValue(true);
      mockWalletConfig.mockResolvedValue(config);
      renderSheet();

      await act(async () => undefined);
      expect(mockWalletConfig).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('button', { name: ENTRY })).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Experiments' })).not.toBeInTheDocument();
    });

    it('shows no entry while the config cannot be loaded', async () => {
      mockWaystoneAvailable.mockReturnValue(true);
      mockWalletConfig.mockRejectedValue(new Error('offline'));
      const { view } = renderSheet();

      await act(async () => undefined);
      expect(screen.queryByRole('button', { name: ENTRY })).not.toBeInTheDocument();
      view.unmount();
    });

    it('neither shows the entry nor reads the config where this app version cannot offer the experiment', async () => {
      mockWalletConfig.mockResolvedValue({ features: { waystoneRegtest: true } });
      renderSheet();

      await act(async () => undefined);
      expect(screen.queryByRole('button', { name: ENTRY })).not.toBeInTheDocument();
      expect(mockWalletConfig).not.toHaveBeenCalled();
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
