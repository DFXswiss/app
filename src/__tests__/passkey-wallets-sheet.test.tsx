const mockWalletAccount = jest.fn();
// POST wallet/wallets/:id/name of the wallet client (switch walletDataCentral).
const mockRenameWallet = jest.fn();
// The package's check of a secret answers for the two secrets of these tests; the real check (and that nothing is sent)
// runs against the real wallet-api with the real package: e2e-stack/specs/passkey-wallets.spec.ts, "a secret typed into
// a watch-only field or as its name is refused on the device and never sent".
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: {},
  looksLikePlaintextSecret: (input: string) =>
    [
      'cVt4o7BGAig1UXywgGSmARhxMdzP5qvQsxKkSsc1XEkw3tDTQFpy',
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
    ].includes(input),
}));
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    walletAccount: (...args: unknown[]) => mockWalletAccount(...args),
    renameWallet: (...args: unknown[]) => mockRenameWallet(...args),
  }),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, params?: Record<string, string>) =>
      text.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => params?.[key] ?? ''),
  }),
}));

// The camera stage has its own tests; here it only hands over what it read.
jest.mock('../components/home/wallet/passkey-qr-scan', () => {
  const { createElement } = jest.requireActual('react');
  return {
    __esModule: true,
    default: ({ onResult, onCancel }: { onResult: (text: string) => void; onCancel: () => void }) =>
      createElement(
        'div',
        null,
        createElement('button', { onClick: () => onResult('bitcoin:bc1qscanned?amount=0.1') }, 'Read code'),
        createElement('button', { onClick: () => onResult(' xpub-scanned ') }, 'Read key'),
        createElement('button', { onClick: onCancel }, 'Leave camera'),
      ),
  };
});

import {
  listedWalletName,
  type ManagedWallet,
  type WalletManagement,
} from '../components/home/wallet/passkey-wallet-management';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import { WALLET_LABELS_KEY } from '../components/home/wallet/passkey-wallet-labels';
import PasskeyWalletsSheet, {
  addressLines,
  NAME_IS_SECRET,
  NAMES_DISABLED,
  walletMessage,
} from '../components/home/wallet/passkey-wallets-sheet';
import { FeatureFlags } from '../config/feature-flags';

// A regtest private key (WIF) and twelve recovery words, as a user might paste them into the wrong field.
const WIF = 'cVt4o7BGAig1UXywgGSmARhxMdzP5qvQsxKkSsc1XEkw3tDTQFpy';
const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

type Entry = ManagedWallet['wallet'];

function entry(patch: Partial<Entry>): Entry {
  return {
    id: 'id',
    kind: 'address',
    createdAt: '2026-12-08T00:00:00.000Z',
    blockchains: ['BitcoinRegtest'],
    watchOnly: false,
    spendableScriptTypes: [],
    readOnlyReason: null,
    syncState: 'synced',
    descriptor: null,
    descriptors: [],
    addresses: [],
    secret: null,
    ...patch,
  } as Entry;
}

const passkey: ManagedWallet = { wallet: entry({ id: 'passkey', kind: 'passkey' }), name: null, readable: true };
const seed: ManagedWallet = {
  wallet: entry({ id: 'seed-1', kind: 'seed', readOnlyReason: 'ScriptTypeNotSpendable' }),
  name: 'Old wallet',
  readable: true,
};
const lockedKey: ManagedWallet = { wallet: entry({ id: 'key-1', kind: 'private-key' }), name: null, readable: false };
const xpub: ManagedWallet = {
  wallet: entry({
    id: 'xpub-1',
    kind: 'xpub',
    watchOnly: true,
    readOnlyReason: 'WatchOnly',
    descriptor: 'wpkh([00000000/84h/1h/0h]tpubDCaccountkeyaccountkeyaccountkey/0/*)',
    addresses: [
      {
        blockchain: 'BitcoinRegtest',
        address: 'bcrt1qfirstaddressfirstaddress',
        scriptType: 'wpkh',
        descriptor: null,
        chain: 0,
        index: 0,
        syncing: false,
      },
    ],
  }),
  name: null,
  readable: true,
};
const broken: ManagedWallet = {
  wallet: entry({ id: 'addr-1', kind: 'address', watchOnly: true, syncState: 'error' }),
  name: null,
  readable: true,
};

const session: OpenPasskey = { token: 'wallet-token', bitcoinNetwork: 'regtest' };

function management() {
  return {
    list: jest.fn(),
    addAddresses: jest.fn(),
    addExtendedKey: jest.fn(),
    addPrivateKey: jest.fn(),
    remove: jest.fn(),
  };
}

const dataCentralDefault = FeatureFlags.walletDataCentral;
afterAll(() => {
  FeatureFlags.walletDataCentral = dataCentralDefault;
});

function renderSheet(wallets: ReturnType<typeof management>, onClose = jest.fn()) {
  return render(
    <PasskeyWalletsSheet session={session} wallets={wallets as unknown as WalletManagement} onClose={onClose} />,
  );
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('walletMessage and addressLines', () => {
  it('names what to do for the codes of wallet-api and of the wallet package', () => {
    expect(walletMessage({ code: 'AddressInvalid' })).toBe('Enter 1 to 50 valid Bitcoin addresses.');
    expect(walletMessage({ code: 'extended-private-key' })).toBe(
      'This is a private extended key. It was not sent. Enter the extended public key instead.',
    );
    expect(walletMessage({ code: 'plaintext-secret-refused' })).toBe(
      'This is a secret, not a public key or address. It was not sent. Add it as a private key.',
    );
    // Refused by wallet-api, the text has left the device: the message does not say it was not sent.
    expect(walletMessage({ code: 'PlaintextSecretRefused' })).toBe(
      'This is a secret, not a public key or address. It was not saved. Add it as a private key.',
    );
    expect(walletMessage({ code: 'PasskeyWalletNotRemovable' })).toBe('The wallet of your passkey cannot be removed.');
    expect(walletMessage({ code: 'WalletFamilyDisabled' })).toBe('Further Bitcoin wallets are not available yet.');
    expect(walletMessage({ code: 'EncryptedSecretInvalid' })).toBe('The wallet could not be added. Please try again.');
    expect(walletMessage({ code: 'private-key-needs-passkey' })).toBe(
      'This passkey cannot encrypt keys on this device.',
    );
    // The balance route, the session routes and the package's encryption.
    expect(walletMessage({ code: 'AccountRateLimited' })).toBe(
      'Too many attempts. Please wait a moment and try again.',
    );
    expect(walletMessage({ code: 'DescriptorNotRegistered' })).toBe('This wallet no longer exists.');
    expect(walletMessage({ code: 'ImportIdInvalid' })).toBe('This wallet no longer exists.');
    expect(walletMessage({ code: 'WalletSelectorInvalid' })).toBe('The balance could not be loaded. Please try again.');
    expect(walletMessage({ code: 'HistoryLimitInvalid' })).toBe('The balance could not be loaded. Please try again.');
    expect(walletMessage({ code: 'SessionInvalid' })).toBe(
      'Your wallet session has ended. Lock the wallet and open it again.',
    );
    expect(walletMessage({ code: 'SessionRequired' })).toBe(
      'Your wallet session has ended. Lock the wallet and open it again.',
    );
    expect(walletMessage({ code: 'webcrypto-unavailable' })).toBe(
      'This browser cannot encrypt keys. Please use a current browser.',
    );
    expect(walletMessage({ code: 'invalid-prf-output' })).toBe('This passkey cannot encrypt keys on this device.');
    expect(walletMessage({ code: 'invalid-encrypted-secret' })).toBe(
      'This passkey cannot encrypt keys on this device.',
    );
    // The names wallet-api stores (switch walletDataCentral).
    expect(walletMessage({ code: 'WalletNameInvalid' })).toBe('Enter a name of 1 to 64 characters.');
    expect(walletMessage({ code: 'invalid-wallet-name' })).toBe('Enter a name of 1 to 64 characters.');
    expect(walletMessage({ code: 'WalletNameNotSupported' })).toBe('The name could not be saved. Please try again.');
    expect(walletMessage({ code: 'wallet-name-not-supported' })).toBe('The name could not be saved. Please try again.');
    // Anything else shows the general message, never the untranslated text of the service.
    const general = 'Something went wrong. Your bitcoin is safe. Please try again.';
    expect(walletMessage(new Error('Something else'))).toBe(general);
    expect(walletMessage(Object.assign(new Error('Unknown code'), { code: 'Other' }))).toBe(general);
    expect(walletMessage({ code: 'constructor' })).toBe(general);
    expect(walletMessage({ code: 5 })).toBe(general);
    expect(walletMessage(undefined)).toBe(general);
  });

  it('splits pasted addresses at line breaks, spaces, commas and semicolons', () => {
    expect(addressLines(' bc1qa,bc1qb;\n\nbc1qc , bc1qd\tbc1qe ')).toEqual([
      'bc1qa',
      'bc1qb',
      'bc1qc',
      'bc1qd',
      'bc1qe',
    ]);
    expect(addressLines(' , ')).toEqual([]);
  });
});

// The cases of this block keep the names of watch-only wallets on the device: they set the switch walletDataCentral
// off themselves. Its own cases follow in the next block.
describe('PasskeyWalletsSheet', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockWalletAccount.mockReset();
    FeatureFlags.walletDataCentral = false;
  });

  it('offers no rename without the switch walletDataCentral', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([xpub]);
    mockWalletAccount.mockResolvedValue({ balance: { total: 0 } });
    renderSheet(wallets);
    fireEvent.click(await screen.findByRole('button', { name: /Extended public key/ }));
    expect(screen.queryByRole('button', { name: 'Rename wallet' })).not.toBeInTheDocument();
    expect(mockRenameWallet).not.toHaveBeenCalled();
  });

  it('lists the wallets with their names, kinds, watch-only marks and balances', async () => {
    window.localStorage.setItem(WALLET_LABELS_KEY, JSON.stringify({ 'xpub-1': 'Cold storage' }));
    const wallets = management();
    wallets.list.mockResolvedValue([passkey, seed, lockedKey, xpub, broken]);
    const pending = deferred<unknown>();
    mockWalletAccount.mockImplementation((_session: unknown, id: string) => {
      if (id === 'seed-1') return Promise.resolve({ balance: { total: 150000000 }, complete: true });
      if (id === 'key-1') return Promise.reject({ code: 'TooManyAddresses' });
      if (id === 'xpub-1') return Promise.resolve({ balance: { total: 2500 }, complete: false });
      return pending.promise;
    });
    renderSheet(wallets);

    expect(screen.getByRole('heading', { name: 'Wallets' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    const list = await screen.findByRole('list', { name: 'Wallets' });
    const rows = within(list).getAllByRole('button');
    await waitFor(() => expect(rows[3]).toHaveTextContent('0.000025 BTC · Syncing'));
    expect(rows[0]).toHaveTextContent('Passkey wallet');
    expect(rows[0]).toHaveTextContent('Shown on the wallet home');
    expect(rows[1]).toHaveTextContent('Old wallet');
    expect(rows[1]).toHaveTextContent('Recovery words · 1.5 BTC');
    expect(rows[2]).toHaveTextContent('Not readable with this passkey');
    expect(rows[2]).toHaveTextContent('This account watches too many addresses already.');
    expect(rows[3]).toHaveTextContent('Cold storage');
    expect(rows[3]).toHaveTextContent('Watch-only');
    expect(rows[3]).toHaveTextContent('0.000025 BTC · Syncing');
    expect(rows[4]).toHaveTextContent('Addresses');
    expect(rows[4]).toHaveTextContent('Sync error');
    // The wallet whose sync failed shows that error; its balance is not asked.
    expect(mockWalletAccount).toHaveBeenCalledTimes(3);
    expect(mockWalletAccount.mock.calls.map((call) => call[1])).toEqual(['seed-1', 'key-1', 'xpub-1']);
    expect(mockWalletAccount).toHaveBeenCalledWith(session, 'seed-1');
    expect(mockWalletAccount).not.toHaveBeenCalledWith(session, 'passkey');
  });

  it('asks for one balance at a time and stops at the account budget', async () => {
    const wallets = management();
    const third: ManagedWallet = {
      wallet: entry({ id: 'addr-3', kind: 'address', watchOnly: true }),
      name: null,
      readable: true,
    };
    wallets.list.mockResolvedValue([seed, xpub, third]);
    const first = deferred<unknown>();
    mockWalletAccount
      .mockReturnValueOnce(first.promise)
      .mockRejectedValueOnce({ code: 'AccountRateLimited', statusCode: 429 });
    renderSheet(wallets);
    const list = await screen.findByRole('list', { name: 'Wallets' });
    // The second wallet is asked only after the first answered.
    expect(mockWalletAccount).toHaveBeenCalledTimes(1);
    await act(async () => first.resolve({ balance: { total: 100000000 }, complete: true }));
    const rows = within(list).getAllByRole('button');
    await waitFor(() => expect(rows[1]).toHaveTextContent('Too many attempts. Please wait a moment and try again.'));
    expect(rows[0]).toHaveTextContent('1 BTC');
    expect(rows[2]).toHaveTextContent('Too many attempts. Please wait a moment and try again.');
    expect(mockWalletAccount).toHaveBeenCalledTimes(2);
  });

  it('asks a syncing wallet once per list and a removed wallet no more', async () => {
    jest.useFakeTimers();
    try {
      const wallets = management();
      wallets.list.mockResolvedValueOnce([seed, xpub]).mockResolvedValueOnce([seed]);
      mockWalletAccount.mockResolvedValue({ balance: { total: 1 }, complete: false });
      wallets.remove.mockResolvedValue(undefined);
      renderSheet(wallets);
      await act(async () => undefined);
      await act(async () => undefined);
      expect(mockWalletAccount.mock.calls.map((call) => call[1])).toEqual(['seed-1', 'xpub-1']);
      // A wallet still syncing is not asked again by itself.
      await act(async () => {
        jest.advanceTimersByTime(60000);
      });
      expect(mockWalletAccount).toHaveBeenCalledTimes(2);
      fireEvent.click(screen.getByRole('button', { name: /Extended public key/ }));
      click('Remove wallet');
      click('Remove');
      await act(async () => undefined);
      await act(async () => undefined);
      expect(mockWalletAccount.mock.calls.map((call) => call[1])).toEqual(['seed-1', 'xpub-1', 'seed-1']);
    } finally {
      jest.useRealTimers();
    }
  });

  it('drops the balances of an older round when the list is loaded again', async () => {
    const wallets = management();
    wallets.list.mockResolvedValueOnce([seed, xpub]).mockResolvedValueOnce([seed]);
    const first = deferred<unknown>();
    mockWalletAccount.mockReturnValueOnce(first.promise).mockResolvedValue({ balance: { total: 5 }, complete: true });
    wallets.remove.mockResolvedValue(undefined);
    renderSheet(wallets);
    fireEvent.click(await screen.findByRole('button', { name: /Extended public key/ }));
    click('Remove wallet');
    click('Remove');
    const list = await screen.findByRole('list', { name: 'Wallets' });
    await waitFor(() => expect(within(list).getByRole('button')).toHaveTextContent('0.00000005 BTC'));
    // The first round's answer arrives late and is dropped; its next wallet is not asked.
    await act(async () => first.resolve({ balance: { total: 100000000 }, complete: true }));
    expect(within(list).getByRole('button')).toHaveTextContent('0.00000005 BTC');
    expect(mockWalletAccount.mock.calls.map((call) => call[1])).toEqual(['seed-1', 'seed-1']);
  });

  it('ends the running balance round as soon as the list is loaded again', async () => {
    const wallets = management();
    const second = deferred<ManagedWallet[]>();
    wallets.list.mockResolvedValueOnce([seed, xpub]).mockReturnValueOnce(second.promise);
    const first = deferred<unknown>();
    mockWalletAccount.mockReturnValueOnce(first.promise).mockResolvedValue({ balance: { total: 5 }, complete: true });
    wallets.remove.mockResolvedValue(undefined);
    renderSheet(wallets);
    fireEvent.click(await screen.findByRole('button', { name: /Extended public key/ }));
    click('Remove wallet');
    click('Remove');
    await waitFor(() => expect(wallets.list).toHaveBeenCalledTimes(2));
    // The old round's answer arrives while the new list is still loading: the removed wallet is not asked.
    await act(async () => first.resolve({ balance: { total: 100000000 }, complete: true }));
    expect(mockWalletAccount.mock.calls.map((call) => call[1])).toEqual(['seed-1']);
    await act(async () => second.resolve([seed]));
    const list = await screen.findByRole('list', { name: 'Wallets' });
    await waitFor(() => expect(within(list).getByRole('button')).toHaveTextContent('0.00000005 BTC'));
    expect(mockWalletAccount.mock.calls.map((call) => call[1])).toEqual(['seed-1', 'seed-1']);
  });

  it('shows a balance that is still loading', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([seed]);
    mockWalletAccount.mockReturnValue(new Promise(() => undefined));
    renderSheet(wallets);
    const list = await screen.findByRole('list', { name: 'Wallets' });
    expect(within(list).getByRole('button')).toHaveTextContent('Recovery words · Loading…');
  });

  it('reports a list that failed and loads it again', async () => {
    const wallets = management();
    wallets.list.mockRejectedValueOnce({ code: 'WalletFeatureDisabled' }).mockResolvedValueOnce([passkey]);
    renderSheet(wallets);
    expect(await screen.findByRole('alert')).toHaveTextContent('Further wallets are not available yet.');
    click('Try again');
    expect(await screen.findByRole('list', { name: 'Wallets' })).toHaveTextContent('Passkey wallet');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('starts no balance request for a list that arrives after the sheet closed', async () => {
    const wallets = management();
    const answer = deferred<ManagedWallet[]>();
    wallets.list.mockReturnValue(answer.promise);
    const view = renderSheet(wallets);
    view.unmount();
    await act(async () => answer.resolve([seed]));
    expect(mockWalletAccount).not.toHaveBeenCalled();
  });

  it('shows a watch-only wallet with its key, addresses and read-only reason', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([xpub]);
    mockWalletAccount.mockResolvedValue({ balance: { total: 0 } });
    renderSheet(wallets);
    fireEvent.click(await screen.findByRole('button', { name: /Extended public key/ }));

    expect(screen.getByRole('heading', { name: 'Wallet' })).toBeInTheDocument();
    expect(screen.getByText('Watch-only')).toBeInTheDocument();
    expect(screen.getByText('0 BTC')).toBeInTheDocument();
    expect(screen.getByText('This wallet only shows its coins. Nothing can be sent from it.')).toBeInTheDocument();
    expect(screen.getByText('wpkh([00000000/84h/1h/0h…ountkey/0/*)')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Addresses' })).getByRole('listitem')).toHaveTextContent(
      'bcrt1qfirs…taddress',
    );
    click('Back');
    expect(screen.getByRole('heading', { name: 'Wallets' })).toBeInTheDocument();
  });

  it('shows the passkey wallet without a remove action and a wallet whose coins are only partly spendable', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([passkey, seed]);
    mockWalletAccount.mockResolvedValue({ balance: { total: 1 } });
    renderSheet(wallets);
    fireEvent.click(await screen.findByRole('button', { name: /Shown on the wallet home/ }));
    expect(screen.queryByRole('button', { name: 'Remove wallet' })).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Addresses' })).not.toBeInTheDocument();
    click('Back');
    fireEvent.click(screen.getByRole('button', { name: /Old wallet/ }));
    expect(
      screen.getByText('Some coins of this wallet are shown but cannot be sent from here yet.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Watch-only')).not.toBeInTheDocument();
  });

  it('removes a wallet after the confirmation and drops its name on the device', async () => {
    window.localStorage.setItem(WALLET_LABELS_KEY, JSON.stringify({ 'xpub-1': 'Cold storage' }));
    const wallets = management();
    wallets.list.mockResolvedValueOnce([passkey, xpub]).mockResolvedValueOnce([passkey]);
    mockWalletAccount.mockResolvedValue({ balance: { total: 0 } });
    const removal = deferred<void>();
    wallets.remove.mockReturnValue(removal.promise);
    renderSheet(wallets);
    fireEvent.click(await screen.findByRole('button', { name: /Cold storage/ }));
    click('Remove wallet');

    expect(screen.getByRole('heading', { name: 'Remove wallet' })).toBeInTheDocument();
    expect(screen.getByText('Remove Cold storage from this account?')).toBeInTheDocument();
    expect(screen.getByText('Its coins stay on the blockchain. Only this view is removed.')).toBeInTheDocument();
    click('Cancel');
    expect(screen.getByRole('heading', { name: 'Wallet' })).toBeInTheDocument();
    click('Remove wallet');
    click('Remove');
    expect(wallets.remove).toHaveBeenCalledWith('xpub-1');
    expect(screen.getByRole('button', { name: 'Removing…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await act(async () => removal.resolve());

    expect(await screen.findByRole('heading', { name: 'Wallets' })).toBeInTheDocument();
    await waitFor(() => expect(wallets.list).toHaveBeenCalledTimes(2));
    expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBe('{}');
  });

  it('warns before removing a private key and keeps it when a payment is not final', async () => {
    const key: ManagedWallet = {
      wallet: entry({ id: 'key-2', kind: 'private-key' }),
      name: 'Paper key',
      readable: true,
    };
    const wallets = management();
    wallets.list.mockResolvedValue([key]);
    mockWalletAccount.mockResolvedValue({ balance: { total: 0 } });
    wallets.remove.mockRejectedValue({ code: 'wallet-payment-pending' });
    renderSheet(wallets);
    fireEvent.click(await screen.findByRole('button', { name: /Paper key/ }));
    click('Remove wallet');
    expect(
      screen.getByText(
        'Its coins stay on the blockchain. Without your own backup of the key or the recovery words you can no longer reach them.',
      ),
    ).toBeInTheDocument();
    click('Remove');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A payment of this wallet is not final yet. Please try again later.',
    );
    expect(screen.getByRole('button', { name: 'Remove' })).toBeEnabled();
    expect(wallets.list).toHaveBeenCalledTimes(1);
  });

  it.each(['WalletNotFound', 'wallet-not-found'])(
    'treats a wallet wallet-api no longer knows (%s) as removed and loads the list again',
    async (code) => {
      window.localStorage.setItem(WALLET_LABELS_KEY, JSON.stringify({ 'xpub-1': 'Cold storage' }));
      const wallets = management();
      wallets.list.mockResolvedValueOnce([passkey, xpub]).mockResolvedValueOnce([passkey]);
      mockWalletAccount.mockResolvedValue({ balance: { total: 0 } });
      const removal = deferred<void>();
      wallets.remove.mockReturnValue(removal.promise);
      renderSheet(wallets);
      fireEvent.click(await screen.findByRole('button', { name: /Cold storage/ }));
      click('Remove wallet');
      click('Remove');
      await act(async () => removal.reject({ code }));
      expect(await screen.findByRole('heading', { name: 'Wallets' })).toBeInTheDocument();
      await waitFor(() => expect(wallets.list).toHaveBeenCalledTimes(2));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBe('{}');
    },
  );

  it('does not reload after a removal that finishes once the sheet closed', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([seed]);
    mockWalletAccount.mockResolvedValue({ balance: { total: 0 } });
    const removal = deferred<void>();
    wallets.remove.mockReturnValue(removal.promise);
    const view = renderSheet(wallets);
    fireEvent.click(await screen.findByRole('button', { name: /Old wallet/ }));
    click('Remove wallet');
    click('Remove');
    view.unmount();
    await act(async () => removal.resolve());
    expect(wallets.list).toHaveBeenCalledTimes(1);
  });

  it('adds addresses by typing, pasting and scanning, with a name kept on the device', async () => {
    const wallets = management();
    wallets.list.mockResolvedValueOnce([passkey]).mockResolvedValueOnce([passkey, broken]);
    wallets.addAddresses.mockResolvedValue({ id: 'addr-1' });
    const readText = jest.fn().mockResolvedValue('  bcrt1qpasted  ');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } });
    const onClose = jest.fn();
    renderSheet(wallets, onClose);
    await screen.findByRole('list', { name: 'Wallets' });

    click('Add wallet');
    expect(screen.getByText('Keys and recovery words never leave this device unencrypted.')).toBeInTheDocument();
    click('Back');
    click('Add wallet');
    click(/Watch up to 50 Bitcoin addresses/);
    expect(screen.getByRole('heading', { name: 'Add wallet' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add wallet' })).toBeDisabled();

    click('Paste');
    const field = screen.getByLabelText('Addresses, one per line');
    await waitFor(() => expect(field).toHaveValue('bcrt1qpasted'));
    click('Scan QR code');
    expect(screen.getByRole('heading', { name: 'Scan QR code' })).toBeInTheDocument();
    click('Leave camera');
    click('Scan QR code');
    click('Read code');
    // The scanned text is handed on as read; the app does not take a payment request apart.
    expect(screen.getByLabelText('Addresses, one per line')).toHaveValue(
      'bcrt1qpasted\nbitcoin:bc1qscanned?amount=0.1',
    );
    fireEvent.change(screen.getByLabelText('Addresses, one per line'), {
      target: { value: 'bcrt1qpasted\n\nbc1qscanned  bcrt1qthird' },
    });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '  Shop till  ' } });
    click('Add wallet');

    expect(wallets.addAddresses).toHaveBeenCalledWith(['bcrt1qpasted', 'bc1qscanned', 'bcrt1qthird']);
    expect(await screen.findByRole('list', { name: 'Wallets' })).toHaveTextContent('Shop till');
    expect(JSON.parse(window.localStorage.getItem(WALLET_LABELS_KEY) as string)).toEqual({ 'addr-1': 'Shop till' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[1]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('adds an extended public key from a scan without keeping an empty name', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([passkey]);
    const adding = deferred<{ id: string }>();
    wallets.addExtendedKey.mockReturnValue(adding.promise);
    renderSheet(wallets);
    await screen.findByRole('list', { name: 'Wallets' });
    click('Add wallet');
    click(/Watch a whole account/);
    click('Scan QR code');
    click('Read key');
    expect(screen.getByLabelText('Extended public key')).toHaveValue('xpub-scanned');
    click('Add wallet');
    expect(wallets.addExtendedKey).toHaveBeenCalledWith('xpub-scanned');
    expect(screen.getByRole('button', { name: 'Adding…' })).toBeDisabled();
    expect(screen.getByLabelText('Name')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
    await act(async () => adding.resolve({ id: 'xpub-2' }));
    expect(await screen.findByRole('list', { name: 'Wallets' })).toBeInTheDocument();
    expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBeNull();
  });

  it('refuses a secret in a watch-only field with the package message and keeps the input', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([passkey]);
    wallets.addExtendedKey.mockRejectedValue({ code: 'extended-private-key' });
    renderSheet(wallets);
    await screen.findByRole('list', { name: 'Wallets' });
    click('Add wallet');
    click(/Watch a whole account/);
    fireEvent.change(screen.getByLabelText('Extended public key'), { target: { value: 'xprv-pasted' } });
    click('Add wallet');
    expect(await screen.findByRole('alert')).toHaveTextContent('This is a private extended key. It was not sent.');
    expect(screen.getByLabelText('Extended public key')).toHaveValue('xprv-pasted');
    click('Back');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('refuses a private key in the extended public key field on the device with the secret message', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([passkey]);
    renderSheet(wallets);
    await screen.findByRole('list', { name: 'Wallets' });
    click('Add wallet');
    click(/Watch a whole account/);
    fireEvent.change(screen.getByLabelText('Extended public key'), { target: { value: WIF } });
    click('Add wallet');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'This is a secret, not a public key or address. It was not sent. Add it as a private key.',
    );
    expect(wallets.addExtendedKey).not.toHaveBeenCalled();
  });

  it.each([
    ['addresses', /Watch up to 50 Bitcoin addresses/, 'Addresses, one per line', 'bcrt1qone'],
    ['an extended public key', /Watch a whole account/, 'Extended public key', 'tpub-text'],
  ])('keeps no key or recovery words as the name of %s on the device', async (_kind, choice, label, text) => {
    const wallets = management();
    wallets.list.mockResolvedValue([passkey]);
    renderSheet(wallets);
    await screen.findByRole('list', { name: 'Wallets' });
    click('Add wallet');
    click(choice);
    fireEvent.change(screen.getByLabelText(label), { target: { value: text } });
    for (const secret of [MNEMONIC, WIF]) {
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: secret } });
      click('Add wallet');
      expect(screen.getByRole('alert')).toHaveTextContent(NAME_IS_SECRET);
    }
    expect(wallets.addAddresses).not.toHaveBeenCalled();
    expect(wallets.addExtendedKey).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBeNull();
  });

  it('adds a private key with its name inside the encrypted wallet, not on the device', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([passkey]);
    wallets.addPrivateKey.mockResolvedValue({ id: 'key-3' });
    renderSheet(wallets);
    await screen.findByRole('list', { name: 'Wallets' });
    click('Add wallet');
    click(/Add a private key \(WIF\)/);
    expect(
      screen.getByText('The key is encrypted on this device with your passkey. DFX never sees it.'),
    ).toBeInTheDocument();
    const key = screen.getByLabelText('Private key (WIF)');
    // Masked by style, not a password field a password manager would offer to save.
    expect(key).toHaveAttribute('type', 'text');
    expect(key).toHaveClass('[-webkit-text-security:disc]');
    expect(key).toHaveAttribute('autocomplete', 'off');
    expect(key).toHaveAttribute('autocapitalize', 'off');
    expect(key).toHaveAttribute('autocorrect', 'off');
    expect(key).toHaveAttribute('spellcheck', 'false');
    expect(key).toHaveAttribute('data-1p-ignore', 'true');
    expect(key).toHaveAttribute('data-lpignore', 'true');
    expect(screen.getByLabelText('Name')).toBeRequired();
    // A private key needs its name; it goes into the ciphertext.
    fireEvent.change(key, { target: { value: 'cVwif' } });
    expect(screen.getByRole('button', { name: 'Add wallet' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '   ' } });
    expect(screen.getByRole('button', { name: 'Add wallet' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Paper key' } });
    click('Add wallet');
    expect(wallets.addPrivateKey).toHaveBeenCalledWith({ wif: 'cVwif', name: 'Paper key' });
    expect(await screen.findByRole('list', { name: 'Wallets' })).toBeInTheDocument();
    expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBeNull();
  });

  it('says when paste is not available', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([passkey]);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    renderSheet(wallets);
    await screen.findByRole('list', { name: 'Wallets' });
    click('Add wallet');
    click(/Add a private key \(WIF\)/);
    click('Paste');
    expect(await screen.findByRole('alert')).toHaveTextContent('Paste is not available in this browser.');
  });

  it('keeps the newest list when an older one arrives later', async () => {
    const wallets = management();
    const first = deferred<ManagedWallet[]>();
    const firstFails = deferred<ManagedWallet[]>();
    wallets.list
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce([passkey, seed])
      .mockReturnValueOnce(firstFails.promise)
      .mockResolvedValueOnce([passkey]);
    wallets.addAddresses.mockResolvedValue({ id: 'addr-1' });
    mockWalletAccount.mockResolvedValue({ balance: { total: 7 } });
    renderSheet(wallets);
    // Add while the first list still loads; the reload answers first.
    click('Add wallet');
    click(/Watch up to 50 Bitcoin addresses/);
    fireEvent.change(screen.getByLabelText('Addresses, one per line'), { target: { value: 'bcrt1qone' } });
    click('Add wallet');
    const list = await screen.findByRole('list', { name: 'Wallets' });
    await waitFor(() => expect(list).toHaveTextContent('Old wallet'));
    await act(async () => first.resolve([passkey]));
    expect(screen.getByRole('list', { name: 'Wallets' })).toHaveTextContent('Old wallet');

    // The same for a failed older list after a newer one.
    click('Add wallet');
    click(/Watch up to 50 Bitcoin addresses/);
    fireEvent.change(screen.getByLabelText('Addresses, one per line'), { target: { value: 'bcrt1qtwo' } });
    click('Add wallet');
    expect(await screen.findByRole('heading', { name: 'Wallets' })).toBeInTheDocument();
    click('Add wallet');
    click(/Watch up to 50 Bitcoin addresses/);
    fireEvent.change(screen.getByLabelText('Addresses, one per line'), { target: { value: 'bcrt1qthree' } });
    click('Add wallet');
    await waitFor(() => expect(wallets.list).toHaveBeenCalledTimes(4));
    await act(async () => firstFails.reject({ code: 'WalletsRateLimited' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps the newest balance of a wallet when an older answer arrives later', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([seed]);
    const older = deferred<unknown>();
    mockWalletAccount
      .mockReturnValueOnce(older.promise)
      .mockResolvedValueOnce({ balance: { total: 100000000 }, complete: false });
    wallets.addAddresses.mockResolvedValue({ id: 'addr-1' });
    renderSheet(wallets);
    await act(async () => undefined);
    // A reload asks for the same balance again before the first answer came.
    click('Add wallet');
    click(/Watch up to 50 Bitcoin addresses/);
    fireEvent.change(screen.getByLabelText('Addresses, one per line'), { target: { value: 'bcrt1qone' } });
    click('Add wallet');
    await act(async () => undefined);
    expect(screen.getByRole('list', { name: 'Wallets' })).toHaveTextContent('1 BTC · Syncing');
    await act(async () => older.resolve({ balance: { total: 5 }, complete: true }));
    expect(screen.getByRole('list', { name: 'Wallets' })).toHaveTextContent('1 BTC · Syncing');
    expect(mockWalletAccount).toHaveBeenCalledTimes(2);
  });

  it('asks no more balances once the sheet closed', async () => {
    jest.useFakeTimers();
    try {
      const wallets = management();
      wallets.list.mockResolvedValue([seed]);
      const late = deferred<unknown>();
      mockWalletAccount.mockResolvedValueOnce({ balance: { total: 1 }, complete: false });
      const view = renderSheet(wallets);
      await act(async () => undefined);
      view.unmount();
      await act(async () => {
        jest.advanceTimersByTime(15000);
      });
      expect(mockWalletAccount).toHaveBeenCalledTimes(1);

      // An incomplete answer that arrives after the close starts no new question either.
      mockWalletAccount.mockReturnValueOnce(late.promise);
      const second = renderSheet(wallets);
      await act(async () => undefined);
      second.unmount();
      await act(async () => late.resolve({ balance: { total: 1 }, complete: false }));
      await act(async () => {
        jest.advanceTimersByTime(15000);
      });
      expect(mockWalletAccount).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('moves the cursor into each step and keeps the sheet open while an add runs', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([passkey]);
    const adding = deferred<{ id: string }>();
    wallets.addPrivateKey.mockReturnValue(adding.promise);
    const onClose = jest.fn();
    renderSheet(wallets, onClose);
    await screen.findByRole('list', { name: 'Wallets' });
    click('Add wallet');
    expect(screen.getByRole('dialog')).toHaveFocus();
    click(/Add a private key \(WIF\)/);
    expect(screen.getByLabelText('Name')).toHaveFocus();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Paper key' } });
    fireEvent.change(screen.getByLabelText('Private key (WIF)'), { target: { value: 'cVwif' } });
    click('Add wallet');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => adding.reject({ code: 'wallet-locked' }));
    expect(screen.getByRole('alert')).toHaveTextContent('This passkey cannot encrypt keys on this device.');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('forgets a typed private key when the form is left', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([passkey]);
    renderSheet(wallets);
    await screen.findByRole('list', { name: 'Wallets' });
    click('Add wallet');
    click(/Add a private key \(WIF\)/);
    fireEvent.change(screen.getByLabelText('Private key (WIF)'), { target: { value: 'cVwif' } });
    click('Back');
    click(/Add a private key \(WIF\)/);
    expect(screen.getByLabelText('Private key (WIF)')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Private key (WIF)'), { target: { value: 'cVwif' } });
    click('Back');
    click(/Watch a whole account/);
    expect(screen.getByLabelText('Extended public key')).toHaveValue('');
  });

  describe('a private key never leaves the device unencrypted', () => {
    const globals = window as unknown as Record<string, unknown>;
    const saved: Record<string, unknown> = {};
    const network = {
      fetch: jest.fn(),
      sendBeacon: jest.fn(),
      xhrOpen: jest.fn(),
      xhrSend: jest.fn(),
      webSocket: jest.fn(),
      eventSource: jest.fn(),
    };

    // Every way a page can send data, replaced by a recorder; none of them may be used by the sheet.
    beforeEach(() => {
      Object.values(network).forEach((spy) => spy.mockReset());
      for (const name of ['fetch', 'WebSocket', 'EventSource']) saved[name] = globals[name];
      saved.sendBeacon = navigator.sendBeacon;
      saved.xhrOpen = XMLHttpRequest.prototype.open;
      saved.xhrSend = XMLHttpRequest.prototype.send;
      globals.fetch = network.fetch;
      globals.WebSocket = network.webSocket;
      globals.EventSource = network.eventSource;
      Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: network.sendBeacon });
      XMLHttpRequest.prototype.open = network.xhrOpen as unknown as typeof XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.send = network.xhrSend as unknown as typeof XMLHttpRequest.prototype.send;
      window.sessionStorage.clear();
    });

    afterEach(() => {
      for (const name of ['fetch', 'WebSocket', 'EventSource']) globals[name] = saved[name];
      Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: saved.sendBeacon });
      XMLHttpRequest.prototype.open = saved.xhrOpen as typeof XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.send = saved.xhrSend as typeof XMLHttpRequest.prototype.send;
    });

    function expectNowhereOutside(secret: string): void {
      for (const [name, spy] of Object.entries(network)) {
        expect([name, spy.mock.calls.length]).toEqual([name, 0]);
      }
      const stored = [
        ...Object.keys(window.localStorage).map((key) => `${key}=${window.localStorage.getItem(key)}`),
        ...Object.keys(window.sessionStorage).map((key) => `${key}=${window.sessionStorage.getItem(key)}`),
        document.cookie,
      ].join('\n');
      expect(stored).not.toContain(secret);
    }

    async function openPrivateKeyForm(wallets: ReturnType<typeof management>): Promise<void> {
      renderSheet(wallets);
      await screen.findByRole('list', { name: 'Wallets' });
      click('Add wallet');
      click(/Add a private key \(WIF\)/);
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Paper key' } });
      fireEvent.change(screen.getByLabelText('Private key (WIF)'), { target: { value: `  ${WIF}  ` } });
    }

    it('hands the key only to the package, which encrypts it, and keeps no copy after the add', async () => {
      const wallets = management();
      wallets.list.mockResolvedValue([passkey]);
      wallets.addPrivateKey.mockResolvedValue({ id: 'key-4' });
      await openPrivateKeyForm(wallets);
      click('Add wallet');

      expect(wallets.addPrivateKey).toHaveBeenCalledTimes(1);
      expect(wallets.addPrivateKey).toHaveBeenCalledWith({ wif: `  ${WIF}  `, name: 'Paper key' });
      // No other method of the package and no request of the wallet client saw it.
      expect(wallets.addAddresses).not.toHaveBeenCalled();
      expect(wallets.addExtendedKey).not.toHaveBeenCalled();
      expect(JSON.stringify(mockWalletAccount.mock.calls)).not.toContain(WIF);
      await screen.findByRole('list', { name: 'Wallets' });
      expectNowhereOutside(WIF);
      // The form is empty again: the key is not left in the page.
      click('Add wallet');
      click(/Add a private key \(WIF\)/);
      expect(screen.getByLabelText('Private key (WIF)')).toHaveValue('');
      expect(document.body.innerHTML).not.toContain(WIF);
    });

    it('sends nothing and stores nothing when the package refuses the key', async () => {
      const wallets = management();
      wallets.list.mockResolvedValue([passkey]);
      wallets.addPrivateKey.mockRejectedValue({ code: 'invalid-private-key' });
      await openPrivateKeyForm(wallets);
      click('Add wallet');

      expect(await screen.findByRole('alert')).toHaveTextContent('This is not a valid private key (WIF).');
      expectNowhereOutside(WIF);
      // Leaving the form drops the typed key.
      click('Back');
      expect(document.body.innerHTML).not.toContain(WIF);
    });

    it('never offers the key to a password manager or keeps it in a password field', async () => {
      const wallets = management();
      wallets.list.mockResolvedValue([passkey]);
      await openPrivateKeyForm(wallets);
      expect(document.querySelector('input[type="password"]')).toBeNull();
      expect(document.querySelector('form')).toBeNull();
      expectNowhereOutside(WIF);
    });
  });

  it('does not reload after an add that finishes once the sheet closed', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([passkey]);
    const adding = deferred<{ id: string }>();
    wallets.addAddresses.mockReturnValue(adding.promise);
    const view = renderSheet(wallets);
    await screen.findByRole('list', { name: 'Wallets' });
    click('Add wallet');
    click(/Watch up to 50 Bitcoin addresses/);
    fireEvent.change(screen.getByLabelText('Addresses, one per line'), { target: { value: 'bcrt1qone' } });
    click('Add wallet');
    view.unmount();
    await act(async () => adding.resolve({ id: 'addr-9' }));
    expect(wallets.list).toHaveBeenCalledTimes(1);
  });
});

// While the switch walletDataCentral is on (set by this block): wallet-api stores the names of watch-only wallets,
// the device none.
describe('PasskeyWalletsSheet with the names on wallet-api', () => {
  const DEVICE_NAMES = JSON.stringify({ 'xpub-1': 'Device name', 'addr-1': 'Device till' });
  // The name as wallet-api lists it (`name` of the entry); the pinned package hands it on in the entry only.
  const listed = (item: ManagedWallet, name: string | null): ManagedWallet => ({
    ...item,
    wallet: { ...item.wallet, name } as Entry,
  });
  const named = listed(xpub, 'Cold storage');
  const till: ManagedWallet = {
    wallet: entry({ id: 'addr-1', kind: 'address', watchOnly: true, readOnlyReason: 'WatchOnly' }),
    name: null,
    readable: true,
  };

  beforeEach(() => {
    window.localStorage.clear();
    mockWalletAccount.mockReset();
    mockWalletAccount.mockResolvedValue({ balance: { total: 0 } });
    mockRenameWallet.mockReset();
    mockRenameWallet.mockResolvedValue({});
    FeatureFlags.walletDataCentral = true;
  });

  it('reads the listed name only when it is a non-empty text', () => {
    expect(listedWalletName(named.wallet)).toBe('Cold storage');
    expect(listedWalletName(listed(xpub, '').wallet)).toBeUndefined();
    expect(listedWalletName(listed(xpub, null).wallet)).toBeUndefined();
    expect(listedWalletName(xpub.wallet)).toBeUndefined();
  });

  async function openAdd(wallets: ReturnType<typeof management>, choice: RegExp): Promise<void> {
    renderSheet(wallets);
    await screen.findByRole('list', { name: 'Wallets' });
    click('Add wallet');
    click(choice);
  }

  async function openRename(wallets: ReturnType<typeof management>, row: RegExp): Promise<void> {
    renderSheet(wallets);
    fireEvent.click(await screen.findByRole('button', { name: row }));
    click('Rename wallet');
  }

  it('shows the names wallet-api answers and never reads or writes a name on the device', async () => {
    window.localStorage.setItem(WALLET_LABELS_KEY, DEVICE_NAMES);
    const wallets = management();
    wallets.list.mockResolvedValue([passkey, named, till]);
    renderSheet(wallets);
    const rows = within(await screen.findByRole('list', { name: 'Wallets' })).getAllByRole('button');
    expect(rows[1]).toHaveTextContent('Cold storage');
    // A wallet without a name on wallet-api shows its kind, not the name this device kept.
    expect(rows[2]).toHaveTextContent('Addresses');
    expect(screen.queryByText(/Device/)).not.toBeInTheDocument();
    expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBe(DEVICE_NAMES);
  });

  it('stores the name of new addresses on wallet-api right after the create and keeps none on the device', async () => {
    const wallets = management();
    wallets.list.mockResolvedValueOnce([passkey]).mockResolvedValueOnce([passkey, listed(till, 'Shop till')]);
    wallets.addAddresses.mockResolvedValue({ id: 'addr-1' });
    const naming = deferred<unknown>();
    mockRenameWallet.mockReturnValue(naming.promise);
    await openAdd(wallets, /Watch up to 50 Bitcoin addresses/);
    fireEvent.change(screen.getByLabelText('Addresses, one per line'), { target: { value: 'bcrt1qone bcrt1qtwo' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '  Shop till  ' } });
    click('Add wallet');
    expect(wallets.addAddresses).toHaveBeenCalledWith(['bcrt1qone', 'bcrt1qtwo']);
    await waitFor(() => expect(mockRenameWallet).toHaveBeenCalledWith(session, 'addr-1', 'Shop till'));
    // The list waits for the name.
    expect(screen.getByRole('button', { name: 'Adding…' })).toBeDisabled();
    await act(async () => naming.resolve({}));
    expect(await screen.findByRole('list', { name: 'Wallets' })).toHaveTextContent('Shop till');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBeNull();
  });

  it('stores no name for watch-only wallets added without one, and none for a private key', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([passkey]);
    wallets.addAddresses.mockResolvedValue({ id: 'addr-1' });
    wallets.addExtendedKey.mockResolvedValue({ id: 'xpub-2' });
    wallets.addPrivateKey.mockResolvedValue({ id: 'key-3' });
    await openAdd(wallets, /Watch up to 50 Bitcoin addresses/);
    fireEvent.change(screen.getByLabelText('Addresses, one per line'), { target: { value: 'bcrt1qone' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '   ' } });
    click('Add wallet');
    await screen.findByRole('list', { name: 'Wallets' });
    click('Add wallet');
    click(/Watch a whole account/);
    fireEvent.change(screen.getByLabelText('Extended public key'), { target: { value: 'tpub-text' } });
    click('Add wallet');
    await screen.findByRole('list', { name: 'Wallets' });
    // A private key keeps its name inside its ciphertext, as before.
    click('Add wallet');
    click(/Add a private key \(WIF\)/);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Paper key' } });
    fireEvent.change(screen.getByLabelText('Private key (WIF)'), { target: { value: 'cVwif' } });
    click('Add wallet');
    await screen.findByRole('list', { name: 'Wallets' });
    expect(wallets.addAddresses).toHaveBeenCalledWith(['bcrt1qone']);
    expect(wallets.addExtendedKey).toHaveBeenCalledWith('tpub-text');
    expect(wallets.addPrivateKey).toHaveBeenCalledWith({ wif: 'cVwif', name: 'Paper key' });
    expect(mockRenameWallet).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBeNull();
  });

  it.each([
    ['WalletFeatureDisabled', NAMES_DISABLED],
    ['WalletNameInvalid', 'Enter a name of 1 to 64 characters.'],
  ])('keeps a wallet whose name wallet-api refused (%s) and says why', async (code, message) => {
    const wallets = management();
    wallets.list.mockResolvedValueOnce([passkey]).mockResolvedValueOnce([passkey, xpub]);
    wallets.addExtendedKey.mockResolvedValue({ id: 'xpub-1' });
    mockRenameWallet.mockRejectedValue({ code });
    await openAdd(wallets, /Watch a whole account/);
    fireEvent.change(screen.getByLabelText('Extended public key'), { target: { value: 'tpub-text' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Vault' } });
    click('Add wallet');
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    const list = await screen.findByRole('list', { name: 'Wallets' });
    await waitFor(() => expect(within(list).getAllByRole('button')).toHaveLength(2));
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(mockRenameWallet).toHaveBeenCalledWith(session, 'xpub-1', 'Vault');
  });

  it('adds a private key with its name inside the ciphertext, as before', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([passkey]);
    wallets.addPrivateKey.mockResolvedValue({ id: 'key-3' });
    await openAdd(wallets, /Add a private key \(WIF\)/);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Paper key' } });
    fireEvent.change(screen.getByLabelText('Private key (WIF)'), { target: { value: 'cVwif' } });
    click('Add wallet');
    expect(wallets.addPrivateKey).toHaveBeenCalledWith({ wif: 'cVwif', name: 'Paper key' });
    await screen.findByRole('list', { name: 'Wallets' });
    expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBeNull();
  });

  it('removes a wallet without touching the device', async () => {
    window.localStorage.setItem(WALLET_LABELS_KEY, DEVICE_NAMES);
    const wallets = management();
    wallets.list.mockResolvedValueOnce([passkey, named]).mockResolvedValueOnce([passkey]);
    wallets.remove.mockResolvedValue(undefined);
    renderSheet(wallets);
    fireEvent.click(await screen.findByRole('button', { name: /Cold storage/ }));
    click('Remove wallet');
    expect(screen.getByText('Remove Cold storage from this account?')).toBeInTheDocument();
    click('Remove');
    await waitFor(() => expect(wallets.list).toHaveBeenCalledTimes(2));
    expect(wallets.remove).toHaveBeenCalledWith('xpub-1');
    expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBe(DEVICE_NAMES);
  });

  it('renames a watch-only wallet on wallet-api and shows the list it answers', async () => {
    const wallets = management();
    wallets.list.mockResolvedValueOnce([passkey, named]).mockResolvedValueOnce([passkey, listed(xpub, 'Vault')]);
    const renaming = deferred<unknown>();
    mockRenameWallet.mockReturnValue(renaming.promise);
    await openRename(wallets, /Cold storage/);

    expect(screen.getByRole('heading', { name: 'Rename wallet' })).toBeInTheDocument();
    const field = screen.getByLabelText('Name');
    expect(field).toHaveValue('Cold storage');
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: '  Vault  ' } });
    click('Save');
    expect(mockRenameWallet).toHaveBeenCalledWith(session, 'xpub-1', 'Vault');
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByLabelText('Name')).toBeDisabled();
    await act(async () => renaming.resolve({ id: 'xpub-1' }));

    expect(await screen.findByRole('list', { name: 'Wallets' })).toHaveTextContent('Vault');
    expect(wallets.list).toHaveBeenCalledTimes(2);
    expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBeNull();
  });

  it('clears the name with an empty field and starts an unnamed wallet with an empty field', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([passkey, till]);
    await openRename(wallets, /^Addresses/);
    expect(screen.getByLabelText('Name')).toHaveValue('');
    click('Save');
    expect(mockRenameWallet).toHaveBeenCalledWith(session, 'addr-1', null);
    expect(await screen.findByRole('heading', { name: 'Wallets' })).toBeInTheDocument();
  });

  it('refuses a key or recovery words as the new name on the device', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([named]);
    await openRename(wallets, /Cold storage/);
    for (const secret of [MNEMONIC, WIF]) {
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: secret } });
      click('Save');
      expect(screen.getByRole('alert')).toHaveTextContent(NAME_IS_SECRET);
    }
    expect(mockRenameWallet).not.toHaveBeenCalled();
  });

  it.each([
    ['WalletFeatureDisabled', NAMES_DISABLED],
    ['WalletNameInvalid', 'Enter a name of 1 to 64 characters.'],
    ['WalletNameNotSupported', 'The name could not be saved. Please try again.'],
    ['WalletNotFound', 'This wallet no longer exists.'],
  ])('keeps the form with the message of a refused rename (%s)', async (code, message) => {
    const wallets = management();
    wallets.list.mockResolvedValue([named]);
    mockRenameWallet.mockRejectedValue({ code });
    await openRename(wallets, /Cold storage/);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Vault' } });
    click('Save');
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByLabelText('Name')).toHaveValue('Vault');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(wallets.list).toHaveBeenCalledTimes(1);
    click('Cancel');
    expect(screen.getByRole('heading', { name: 'Wallet' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('offers no rename for the passkey wallet, a seed or a private key', async () => {
    const key: ManagedWallet = {
      wallet: entry({ id: 'key-2', kind: 'private-key' }),
      name: 'Paper key',
      readable: true,
    };
    const wallets = management();
    wallets.list.mockResolvedValue([passkey, seed, key]);
    renderSheet(wallets);
    for (const row of [/Shown on the wallet home/, /Old wallet/, /Paper key/]) {
      fireEvent.click(await screen.findByRole('button', { name: row }));
      expect(screen.queryByRole('button', { name: 'Rename wallet' })).not.toBeInTheDocument();
      click('Back');
    }
  });

  it('does not reload after a rename that finishes once the sheet closed', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([named]);
    const renaming = deferred<unknown>();
    mockRenameWallet.mockReturnValue(renaming.promise);
    const view = renderSheet(wallets);
    fireEvent.click(await screen.findByRole('button', { name: /Cold storage/ }));
    click('Rename wallet');
    click('Save');
    view.unmount();
    await act(async () => renaming.resolve({ id: 'xpub-1' }));
    expect(wallets.list).toHaveBeenCalledTimes(1);
  });
});
