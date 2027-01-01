const mockWalletAccount = jest.fn();
const mockRecognize = jest.fn();
const mockPreview = jest.fn();
const mockCaptureMounts = jest.fn();
// The package's recognition and preview are the package's own (DFXswiss/packages, tested there); here they answer what
// each case needs. The real recognition with the real package and wallet-api runs in
// e2e-stack/specs/passkey-wallets-recognition.spec.ts.
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: {},
  looksLikePlaintextSecret: (input: string) =>
    [
      'cVt4o7BGAig1UXywgGSmARhxMdzP5qvQsxKkSsc1XEkw3tDTQFpy',
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
    ].includes(input.trim()),
  recognizeWalletImport: (...args: unknown[]) => mockRecognize(...args),
  importPreview: (...args: unknown[]) => mockPreview(...args),
}));
const mockPasswordWallets = jest.fn();
const mockUpdateOpenPasskey = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    walletAccount: (...args: unknown[]) => mockWalletAccount(...args),
    passwordWallets: (...args: unknown[]) => mockPasswordWallets(...args),
  }),
}));
// The open session of the tab: the sheet puts the further wallets with the password key into it.
jest.mock('../components/home/wallet/passkey-session', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-session'),
  updateOpenPasskey: (...args: unknown[]) => mockUpdateOpenPasskey(...args),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, params?: Record<string, string>) =>
      text.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => params?.[key] ?? ''),
  }),
}));
// The recipient field of Send has its own tests (passkey-send-scan.test.tsx, passkey-recipient-capture.test.tsx); here
// it hands on what a field of the stub holds, shows the host's notices and tiles, and counts its mounts (a new field
// starts a new camera).
jest.mock('../components/home/wallet/passkey-transfer', () => {
  const { createElement, useEffect } = jest.requireActual('react');
  return {
    __esModule: true,
    DangerNotice: ({ title, testId }: { title: string; testId?: string }) =>
      createElement('p', { role: 'alert', 'data-testid': testId }, title),
    PasskeyRecipientCapture: ({
      onSelect,
      onManual,
      notices,
      tiles,
      texts,
    }: {
      onSelect: (text: string) => void;
      onManual?: () => void;
      notices: unknown;
      tiles: unknown;
      texts: { hint: string };
    }) => {
      useEffect(() => {
        mockCaptureMounts();
      }, []);
      return createElement(
        'div',
        { 'data-testid': 'capture' },
        createElement('p', null, texts.hint),
        notices,
        createElement('input', { 'aria-label': 'Read text', id: 'read-text' }),
        createElement(
          'button',
          { onClick: () => onSelect((globalThis.document.getElementById('read-text') as HTMLInputElement).value) },
          'Hand on',
        ),
        onManual && createElement('button', { onClick: onManual }, 'Enter'),
        tiles,
      );
    },
  };
});

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import { SheetPageContext } from '../components/home/wallet/passkey-sheet';
import PasskeyWalletPage from '../components/home/wallet/passkey-wallet-page';
import { WALLET_LABELS_KEY } from '../components/home/wallet/passkey-wallet-labels';
import type {
  ManagedWallet,
  WalletImportTarget,
  WalletManagement,
} from '../components/home/wallet/passkey-wallet-management';
import PasskeyWalletsSheet, {
  ADD_WALLET_TEXTS,
  addManual,
  addTarget,
  CANDIDATES_MAX_POLLS,
  CANDIDATES_POLL_MS,
  CANDIDATES_RUNNING,
  CANDIDATES_STOPPED,
  ENTER_PASSWORD,
  NAME_IS_SECRET,
  NAME_NEEDS_PASSWORD,
  PASSWORD_FOR_KEY,
  PASSWORD_FOR_NAMES,
  previewBadge,
  previewLines,
  unsupportedMessage,
  walletMessage,
} from '../components/home/wallet/passkey-wallets-sheet';
import { FeatureFlags } from '../config/feature-flags';

// The cases of this file keep the names of watch-only wallets on the device: they set the switch walletDataCentral off
// themselves. Its names on wallet-api are tested in passkey-wallets-sheet.test.tsx.
const dataCentralDefault = FeatureFlags.walletDataCentral;
beforeEach(() => {
  FeatureFlags.walletDataCentral = false;
});
afterAll(() => {
  FeatureFlags.walletDataCentral = dataCentralDefault;
});

const WIF = 'cVt4o7BGAig1UXywgGSmARhxMdzP5qvQsxKkSsc1XEkw3tDTQFpy';
const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const TPUB = 'tpubDCaccountkeyaccountkeyaccountkey';
const DESCRIPTOR = 'wpkh([00000000/84h/1h/0h]tpubDCaccountkeyaccountkeyaccountkey/0/*)#abcdefgh';

const passkey: ManagedWallet = {
  wallet: {
    id: 'passkey',
    kind: 'passkey',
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
  } as unknown as ManagedWallet['wallet'],
  name: null,
  readable: true,
};
const lockedKey: ManagedWallet = {
  wallet: { ...passkey.wallet, id: 'key-1', kind: 'private-key' } as ManagedWallet['wallet'],
  name: null,
  readable: false,
};

const session: OpenPasskey = { token: 'wallet-token', bitcoinNetwork: 'regtest' };
const passwordSession = { ...session, accountId: 'account-9', password: {} } as unknown as OpenPasskey;

function management() {
  return {
    list: jest.fn().mockResolvedValue([passkey]),
    addAddresses: jest.fn(),
    addExtendedKey: jest.fn(),
    addDescriptor: jest.fn(),
    addPrivateKey: jest.fn(),
    addSeed: jest.fn(),
    xpubCandidates: jest.fn(),
    remove: jest.fn(),
    wipe: jest.fn(),
  };
}

// One script type of wallet-api's answer for an extended public key.
function candidate(scriptType: string, state: string, txCount = 0, total = 0) {
  return { scriptType, descriptor: `${scriptType}(…)`, state, txCount, balance: { total } };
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

async function renderSheet(
  wallets: ReturnType<typeof management>,
  open: OpenPasskey = session,
  onClose: () => void = jest.fn(),
) {
  const view = render(
    <PasskeyWalletsSheet session={open} wallets={wallets as unknown as WalletManagement} onClose={onClose} />,
  );
  await screen.findByRole('list', { name: 'Wallets' });
  return view;
}

// The Add wallet screen: the recipient field of Send.
async function openAdd(
  wallets: ReturnType<typeof management>,
  open: OpenPasskey = session,
  onClose: () => void = jest.fn(),
) {
  const view = await renderSheet(wallets, open, onClose);
  click('Add wallet');
  return view;
}

async function handOn(text: string): Promise<void> {
  fireEvent.change(screen.getByLabelText('Read text'), { target: { value: text } });
  await act(async () => click('Hand on'));
}

describe('the texts and the calls of Add wallet', () => {
  it('maps the descriptor and import codes of wallet-api and the package', () => {
    expect(walletMessage({ code: 'DescriptorInvalid' })).toBe('This is not a valid descriptor.');
    expect(walletMessage({ code: 'DescriptorChecksumInvalid' })).toBe(
      'The checksum of this descriptor is wrong. Check that it was copied completely.',
    );
    expect(walletMessage({ code: 'DescriptorKindNotSupported' })).toBe(
      'This kind of descriptor cannot be added. Multisig wallets are not supported yet.',
    );
    expect(walletMessage({ code: 'import-duplicate' })).toBe('This wallet is already in this account.');
    expect(walletMessage({ code: 'import-registered-elsewhere' })).toBe('This wallet cannot be added to this account.');
    expect(walletMessage({ code: 'import-limit-reached' })).toBe(
      'This account already has the most wallets of this kind.',
    );
    expect(walletMessage({ code: 'import-unavailable-no-prf' })).toBe(
      'This passkey cannot hold a wallet on this device.',
    );
    expect(walletMessage({ code: 'invalid-mnemonic' })).toBe(
      'These recovery words are not valid. Check every word and its order.',
    );
  });

  it('names why a recognised text cannot be added, and the general reason for one it does not know', () => {
    expect(unsupportedMessage('extended-private-key')).toBe(
      'This is a private extended key. It was not sent. Enter the extended public key instead.',
    );
    expect(unsupportedMessage('wrong-network')).toBe('This belongs to another network.');
    expect(unsupportedMessage('descriptor-checksum')).toContain('checksum');
    expect(unsupportedMessage('descriptor-not-supported')).toContain('Multisig');
    expect(unsupportedMessage('descriptor-private-key')).toContain('It was not sent.');
    expect(unsupportedMessage('seed-checksum')).toContain('recovery words are not valid');
    expect(unsupportedMessage('too-many-addresses')).toBe('Enter 1 to 50 valid Bitcoin addresses.');
    const general =
      'This is not an address, key, descriptor or recovery words that can be added. Choose the type instead.';
    expect(unsupportedMessage('unknown')).toBe(general);
    expect(unsupportedMessage('compact-seed-qr' as never)).toBe(general);
    expect(unsupportedMessage('constructor' as never)).toBe(general);
  });

  it('adds each recognised target with the call of its kind', async () => {
    const wallets = management();
    for (const method of ['addAddresses', 'addExtendedKey', 'addDescriptor', 'addPrivateKey', 'addSeed'] as const) {
      wallets[method].mockResolvedValue({ id: method });
    }
    const run = (target: unknown, passphrase = '') =>
      addTarget(wallets as unknown as WalletManagement, target as WalletImportTarget, 'Name', passphrase);
    await expect(run({ kind: 'addresses', addresses: ['bcrt1qa'] })).resolves.toEqual({ id: 'addAddresses' });
    expect(wallets.addAddresses).toHaveBeenCalledWith(['bcrt1qa']);
    await run({ kind: 'xpub', extendedKey: TPUB, scriptType: 'tr' });
    expect(wallets.addExtendedKey).toHaveBeenCalledWith(TPUB, 'tr');
    await run({ kind: 'descriptor', descriptor: DESCRIPTOR, scriptType: 'wpkh' });
    expect(wallets.addDescriptor).toHaveBeenCalledWith(DESCRIPTOR);
    await run({ kind: 'private-key', wif: WIF });
    expect(wallets.addPrivateKey).toHaveBeenCalledWith({ wif: WIF, name: 'Name' });
    await run({ kind: 'seed', mnemonic: MNEMONIC, wordCount: 12 });
    expect(wallets.addSeed).toHaveBeenLastCalledWith({ mnemonic: MNEMONIC, name: 'Name' });
    await run({ kind: 'seed', mnemonic: MNEMONIC, wordCount: 12 }, 'extra');
    expect(wallets.addSeed).toHaveBeenLastCalledWith({ mnemonic: MNEMONIC, passphrase: 'extra', name: 'Name' });
  });

  it('hands a kind entered by hand to the package as typed', async () => {
    const wallets = management();
    for (const method of ['addAddresses', 'addExtendedKey', 'addDescriptor', 'addPrivateKey', 'addSeed'] as const) {
      wallets[method].mockResolvedValue({ id: method });
    }
    const run = (kind: Parameters<typeof addManual>[1], value: string, passphrase = '') =>
      addManual(wallets as unknown as WalletManagement, kind, value, 'Name', passphrase);
    await run('address', 'bcrt1qa, bcrt1qb');
    expect(wallets.addAddresses).toHaveBeenCalledWith(['bcrt1qa', 'bcrt1qb']);
    await run('xpub', ` ${TPUB} `);
    expect(wallets.addExtendedKey).toHaveBeenCalledWith(` ${TPUB} `);
    await run('descriptor', DESCRIPTOR);
    expect(wallets.addDescriptor).toHaveBeenCalledWith(DESCRIPTOR);
    await run('private-key', WIF);
    expect(wallets.addPrivateKey).toHaveBeenCalledWith({ wif: WIF, name: 'Name' });
    await run('seed', MNEMONIC);
    expect(wallets.addSeed).toHaveBeenLastCalledWith({ mnemonic: MNEMONIC, name: 'Name' });
    await run('seed', MNEMONIC, 'extra');
    expect(wallets.addSeed).toHaveBeenLastCalledWith({ mnemonic: MNEMONIC, passphrase: 'extra', name: 'Name' });
  });
});

describe('the confirmation of a recognised wallet', () => {
  it('marks it as watch-only, able to send, or a key this app cannot send from yet', () => {
    expect(previewBadge({ kind: 'xpub', watchOnly: true, canSend: false })).toBe('Watch-only');
    expect(previewBadge({ kind: 'seed', watchOnly: false, canSend: true })).toBe('Can send');
    expect(previewBadge({ kind: 'private-key', watchOnly: false, canSend: false })).toBe('Cannot send from here yet');
  });

  it('words the fields of the package preview, never a secret', () => {
    expect(
      previewLines({
        kind: 'seed',
        watchOnly: false,
        canSend: true,
        wordCount: 24,
        firstAddress: 'bcrt1qfirstaddressfirstaddress',
      }),
    ).toEqual([
      ['{{count}} recovery words', undefined, { count: '24' }],
      ['First address', 'bcrt1qfirs…taddress', undefined],
    ]);
    expect(previewLines({ kind: 'addresses', watchOnly: true, canSend: false, addressCount: 1 })).toEqual([
      ['1 address', undefined, { count: '1' }],
    ]);
    expect(previewLines({ kind: 'addresses', watchOnly: true, canSend: false, addressCount: 3 })).toEqual([
      ['{{count}} addresses', undefined, { count: '3' }],
    ]);
    expect(
      previewLines({
        kind: 'descriptor',
        watchOnly: true,
        canSend: false,
        keyShort: 'tpubDCac...ntkey1',
        scriptType: 'tr',
      }),
    ).toEqual([
      ['Taproot (bc1p…)', undefined, undefined],
      ['Key', 'tpubDCac...ntkey1', undefined],
    ]);
    expect(previewLines({ kind: 'xpub', watchOnly: true, canSend: false })).toEqual([]);
  });

  // The package derives the first address of recovery words without a passphrase: with one, it is not their address.
  it('leaves out the first address of recovery words that come with a passphrase', () => {
    const preview = {
      kind: 'seed' as const,
      watchOnly: false,
      canSend: true,
      wordCount: 12,
      firstAddress: 'bcrt1qfirstaddressfirstaddress',
    };
    expect(previewLines(preview, true)).toEqual([['{{count}} recovery words', undefined, { count: '12' }]]);
    expect(previewLines(preview, false)).toHaveLength(2);
  });
});

describe('Add wallet with content recognition', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockWalletAccount.mockReset().mockResolvedValue({ balance: { total: 0 } });
    mockRecognize.mockReset();
    mockPreview.mockReset();
    mockCaptureMounts.mockReset();
  });

  it('opens the recipient field of Send with the texts of a wallet and goes back to the list', async () => {
    await openAdd(management());
    expect(screen.getByRole('heading', { name: 'Add wallet' })).toBeInTheDocument();
    expect(screen.getByText('Keys and recovery words never leave this device unencrypted.')).toBeInTheDocument();
    expect(screen.getByText(ADD_WALLET_TEXTS.hint)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose type' })).toBeInTheDocument();
    click('Back');
    expect(screen.getByRole('heading', { name: 'Wallets' })).toBeInTheDocument();
  });

  it('says why a text cannot be added and starts a new field, and drops the reason with the next text', async () => {
    const wallets = management();
    await openAdd(wallets);
    expect(mockCaptureMounts).toHaveBeenCalledTimes(1);
    mockRecognize.mockReturnValueOnce({ kind: 'unsupported', reason: 'descriptor-not-supported' });
    await handOn('wsh(multi(2,…))');
    expect(mockRecognize).toHaveBeenCalledWith('wsh(multi(2,…))', 'regtest');
    expect(screen.getByTestId('passkey-add-wallet-error')).toHaveTextContent(
      'This kind of descriptor cannot be added. Multisig wallets are not supported yet.',
    );
    // The field stopped its camera when it handed the text on: a new one starts.
    expect(mockCaptureMounts).toHaveBeenCalledTimes(2);
    expect(wallets.addDescriptor).not.toHaveBeenCalled();

    mockRecognize.mockReturnValueOnce({ kind: 'addresses', addresses: ['bcrt1qone'] });
    mockPreview.mockReturnValueOnce({ kind: 'addresses', watchOnly: true, canSend: false });
    await handOn('bcrt1qone');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Recognised')).toBeInTheDocument();
  });

  it('confirms recognised addresses as watch-only and keeps their name on this device', async () => {
    const wallets = management();
    wallets.list.mockResolvedValueOnce([passkey]).mockResolvedValueOnce([passkey]);
    wallets.addAddresses.mockResolvedValue({ id: 'addr-1' });
    await openAdd(wallets);
    const target = { kind: 'addresses', addresses: ['bcrt1qone', 'bcrt1qtwo'] };
    mockRecognize.mockReturnValueOnce(target);
    mockPreview.mockReturnValueOnce({
      kind: 'addresses',
      watchOnly: true,
      canSend: false,
      addressCount: 2,
      firstAddress: 'bcrt1qoneoneoneoneoneoneone',
    });
    await handOn('bcrt1qone bcrt1qtwo');

    expect(mockPreview).toHaveBeenCalledWith(target, 'regtest');
    expect(screen.getByText('Addresses')).toBeInTheDocument();
    expect(screen.getByText('Watch-only')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Preview' })).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('list', { name: 'Preview' })).toHaveTextContent('2 addresses');
    expect(screen.getByRole('list', { name: 'Preview' })).toHaveTextContent('First address');
    expect(screen.getByText('This wallet only shows its coins. Nothing can be sent from it.')).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).not.toBeRequired();
    expect(screen.getByLabelText('Name')).toHaveFocus();
    expect(screen.queryByLabelText('Passphrase (optional)')).not.toBeInTheDocument();

    // A key as the name of a watch-only wallet is refused before anything is sent or kept.
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: WIF } });
    click('Add wallet');
    expect(screen.getByRole('alert')).toHaveTextContent(NAME_IS_SECRET);
    expect(wallets.addAddresses).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' Shop till ' } });
    await act(async () => click('Add wallet'));
    expect(wallets.addAddresses).toHaveBeenCalledWith(['bcrt1qone', 'bcrt1qtwo']);
    expect(await screen.findByRole('heading', { name: 'Wallets' })).toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem(WALLET_LABELS_KEY) as string)).toEqual({ 'addr-1': 'Shop till' });
    await waitFor(() => expect(wallets.list).toHaveBeenCalledTimes(2));
  });

  it('confirms a recognised private key, which needs its name and is encrypted with the passkey', async () => {
    const wallets = management();
    const adding = deferred<{ id: string }>();
    wallets.addPrivateKey.mockReturnValue(adding.promise);
    await openAdd(wallets);
    mockRecognize.mockReturnValueOnce({ kind: 'private-key', wif: WIF });
    mockPreview.mockReturnValueOnce({ kind: 'private-key', watchOnly: false, canSend: true });
    await handOn(WIF);

    expect(screen.getByText('Private key')).toBeInTheDocument();
    expect(screen.getByText('Can send')).toBeInTheDocument();
    expect(
      screen.getByText('The key is encrypted on this device with your passkey. DFX never sees it.'),
    ).toBeInTheDocument();
    // The key itself is never shown.
    expect(document.body.innerHTML).not.toContain(WIF);
    expect(screen.getByLabelText('Name')).toBeRequired();
    expect(screen.getByRole('button', { name: 'Add wallet' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Paper key' } });
    click('Add wallet');
    expect(wallets.addPrivateKey).toHaveBeenCalledWith({ wif: WIF, name: 'Paper key' });
    expect(screen.getByRole('button', { name: 'Adding…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    await act(async () => adding.reject({ code: 'import-duplicate' }));
    expect(screen.getByRole('alert')).toHaveTextContent('This wallet is already in this account.');

    // Back drops the recognised key: a new field opens.
    click('Back');
    expect(screen.getByTestId('capture')).toBeInTheDocument();
    expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBeNull();
  });

  it('shows a private key whose coins this app cannot send yet', async () => {
    await openAdd(management());
    mockRecognize.mockReturnValueOnce({ kind: 'private-key', wif: WIF });
    mockPreview.mockReturnValueOnce({
      kind: 'private-key',
      watchOnly: false,
      canSend: false,
      scriptType: 'pkh',
      firstAddress: 'mkeyaddresskeyaddresskeyaddress',
    });
    await handOn(WIF);
    expect(screen.getByText('Cannot send from here yet')).toBeInTheDocument();
    expect(
      screen.getByText('Some coins of this wallet are shown but cannot be sent from here yet.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Preview' })).toHaveTextContent('Legacy (1…)');
  });

  it('tells a PRF session without its key that the passkey cannot encrypt keys', async () => {
    const wallets = management();
    wallets.addPrivateKey.mockRejectedValue({ code: 'wallet-locked' });
    await openAdd(wallets);
    mockRecognize.mockReturnValueOnce({ kind: 'private-key', wif: WIF });
    mockPreview.mockReturnValueOnce({ kind: 'private-key', watchOnly: false, canSend: true });
    await handOn(WIF);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Paper key' } });
    await act(async () => click('Add wallet'));
    expect(screen.getByRole('alert')).toHaveTextContent('This passkey cannot encrypt keys on this device.');
    expect(screen.queryByText(PASSWORD_FOR_KEY)).not.toBeInTheDocument();
  });

  describe('a password session without its password key', () => {
    // A recognised key whose add the package refuses with `wallet-locked`: the session holds no password key.
    async function lockedAdd(
      wallets: ReturnType<typeof management>,
      name = 'Paper key',
      onClose: () => void = jest.fn(),
    ) {
      wallets.addPrivateKey.mockRejectedValue({ code: 'wallet-locked' });
      const view = await openAdd(wallets, passwordSession, onClose);
      mockRecognize.mockReturnValueOnce({ kind: 'private-key', wif: WIF });
      mockPreview.mockReturnValueOnce({ kind: 'private-key', watchOnly: false, canSend: true });
      await handOn(WIF);
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: name } });
      await act(async () => click('Add wallet'));
      return view;
    }

    // Review 2: only `busy` blocked the close, so the sheet could be closed while the password was checked, and the
    // add that waited for it then ran after the sheet was gone.
    it('cannot be closed while the password is checked: not by Escape, the backdrop or the header', async () => {
      const onClose = jest.fn();
      const wallets = management();
      await lockedAdd(wallets, 'Paper key', onClose);
      const derived = deferred<unknown>();
      const next = management();
      next.addPrivateKey.mockResolvedValue({ id: 'key-2' });
      mockPasswordWallets.mockReturnValueOnce(derived.promise);
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct horse battery' } });
      click('Unlock');

      fireEvent.keyDown(document, { key: 'Escape' });
      const dialog = screen.getByRole('dialog');
      fireEvent.mouseDown(dialog.parentElement as HTMLElement);
      const header = within(dialog).getByRole('button', { name: 'Close' });
      expect(header).toBeDisabled();
      fireEvent.click(header);
      expect(onClose).not.toHaveBeenCalled();

      await act(async () => derived.resolve(next));
      expect(next.addPrivateKey).toHaveBeenCalledWith({ wif: WIF, name: 'Paper key' });
      expect(await screen.findByRole('heading', { name: 'Wallets' })).toBeInTheDocument();
      // Once the check and the add are done, Escape closes the sheet again.
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('drops the add that waited for the password when the sheet is gone before the check ends', async () => {
      const wallets = management();
      const view = await lockedAdd(wallets);
      const derived = deferred<unknown>();
      const next = management();
      mockPasswordWallets.mockReturnValueOnce(derived.promise);
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct horse battery' } });
      click('Unlock');
      view.unmount();
      await act(async () => derived.resolve(next));
      // The session holds the wallets with the password key, as after any check; nothing is added and nothing loaded.
      expect(mockUpdateOpenPasskey).toHaveBeenCalledWith(passwordSession, { wallets: next, walletsWithoutKey: false });
      expect(next.addPrivateKey).not.toHaveBeenCalled();
      expect(next.list).not.toHaveBeenCalled();
      expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBeNull();
    });

    beforeEach(() => {
      mockPasswordWallets.mockReset();
      mockUpdateOpenPasskey.mockReset().mockReturnValue(true);
    });

    it('asks for the password in place, derives its key and goes on with the add', async () => {
      const wallets = management();
      await lockedAdd(wallets);
      expect(screen.getByText(PASSWORD_FOR_KEY)).toBeInTheDocument();
      const field = screen.getByLabelText('Password');
      expect(field).toHaveAttribute('type', 'password');
      expect(field).toHaveFocus();
      // The password manager saves the password under this wallet, never under another login of this origin.
      const username = screen.getByTestId('passkey-password-username');
      expect(username).toHaveAttribute('autocomplete', 'username');
      expect(username).toHaveValue('DFX Wallet account-9');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();

      // The password rules of the unlock step: an empty password is not sent.
      click('Unlock');
      expect(screen.getByRole('alert')).toHaveTextContent('Please enter the password.');
      expect(mockPasswordWallets).not.toHaveBeenCalled();

      // A wrong password stays in the prompt with its message.
      mockPasswordWallets.mockRejectedValueOnce({ code: 'encrypted-secret-unreadable', reason: 'slot-auth-failed' });
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong password' } });
      await act(async () => click('Unlock'));
      expect(mockPasswordWallets).toHaveBeenCalledWith(passwordSession, 'wrong password');
      expect(screen.getByText('This password is not correct.')).toBeInTheDocument();
      expect(screen.getByLabelText('Password')).toHaveValue('');

      // Any other refusal shows the message of its code.
      mockPasswordWallets.mockRejectedValueOnce({ code: 'wallet-seed-missing' });
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'another password' } });
      await act(async () => click('Unlock'));
      expect(screen.getByText(walletMessage({ code: 'wallet-seed-missing' }))).toBeInTheDocument();

      // The right password: the further wallets with its key replace the old ones in the session and the add runs.
      const derived = deferred<unknown>();
      const next = management();
      next.addPrivateKey.mockResolvedValue({ id: 'key-9' });
      mockPasswordWallets.mockReturnValueOnce(derived.promise);
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct horse battery' } });
      click('Unlock');
      expect(screen.getByText('Securing your wallet. This can take a few seconds…')).toBeInTheDocument();
      await act(async () => derived.resolve(next));
      expect(mockUpdateOpenPasskey).toHaveBeenCalledWith(passwordSession, { wallets: next, walletsWithoutKey: false });
      expect(next.addPrivateKey).toHaveBeenCalledWith({ wif: WIF, name: 'Paper key' });
      expect(await screen.findByRole('heading', { name: 'Wallets' })).toBeInTheDocument();
      expect(document.body.innerHTML).not.toContain('correct horse battery');
    });

    it('shows a refusal of the add that runs after the password', async () => {
      const wallets = management();
      await lockedAdd(wallets);
      const next = management();
      next.addPrivateKey.mockRejectedValue({ code: 'import-duplicate' });
      mockPasswordWallets.mockResolvedValueOnce(next);
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct horse battery' } });
      await act(async () => click('Unlock'));
      expect(screen.getByRole('alert')).toHaveTextContent('This wallet is already in this account.');
      expect(screen.getByText('Recognised')).toBeInTheDocument();
    });

    it('goes back from the password to the confirmation', async () => {
      await lockedAdd(management());
      click('Back');
      expect(screen.queryByText(PASSWORD_FOR_KEY)).not.toBeInTheDocument();
      expect(screen.getByText('Recognised')).toBeInTheDocument();
      expect(mockPasswordWallets).not.toHaveBeenCalled();
    });

    // The wallets of the password replace the old ones, which passwordWallets wiped: the list after the add, and every
    // later call of the sheet, runs on the new ones, so the key just added shows its name.
    it('loads the list after the password with the new wallets, never the wiped old ones', async () => {
      const wallets = management();
      await lockedAdd(wallets);
      expect(wallets.list).toHaveBeenCalledTimes(1);
      const next = management();
      const named: ManagedWallet = { ...lockedKey, name: 'Paper key', readable: true };
      next.addPrivateKey.mockResolvedValue({ id: 'key-1' });
      next.list.mockResolvedValue([passkey, named]);
      next.remove.mockResolvedValue(undefined);
      mockPasswordWallets.mockResolvedValueOnce(next);
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct horse battery' } });
      await act(async () => click('Unlock'));

      await waitFor(() => expect(next.list).toHaveBeenCalledTimes(1));
      expect(wallets.list).toHaveBeenCalledTimes(1);
      const list = await screen.findByRole('list', { name: 'Wallets' });
      expect(list).toHaveTextContent('Paper key');
      expect(list).not.toHaveTextContent('Not readable');

      // A removal afterwards goes to the new wallets as well.
      fireEvent.click(within(list).getByRole('button', { name: /Paper key/ }));
      click('Remove wallet');
      await act(async () => click('Remove'));
      expect(next.remove).toHaveBeenCalledWith('key-1');
      expect(wallets.remove).not.toHaveBeenCalled();
    });

    // Small fix of the review: the old wallets are wiped before the session is asked; when it changed meanwhile, the
    // new ones with the password key are wiped too and nothing is added.
    it('wipes the new wallets and adds nothing when the session changed while the password was checked', async () => {
      const wallets = management();
      await lockedAdd(wallets);
      const next = management();
      mockPasswordWallets.mockResolvedValueOnce(next);
      mockUpdateOpenPasskey.mockReturnValueOnce(false);
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct horse battery' } });
      await act(async () => click('Unlock'));
      expect(next.wipe).toHaveBeenCalledTimes(1);
      expect(next.addPrivateKey).not.toHaveBeenCalled();
      expect(next.list).not.toHaveBeenCalled();
      expect(screen.queryByText(PASSWORD_FOR_KEY)).not.toBeInTheDocument();
    });

    it('keeps the name of a watch-only wallet entered by hand on the device after the password', async () => {
      // A watch-only add never needs the key; the prompt keeps the name of whatever add waits for it.
      const wallets = management();
      wallets.addAddresses.mockRejectedValueOnce({ code: 'wallet-locked' });
      await openAdd(wallets, passwordSession);
      click('Choose type');
      click(/Watch up to 50 Bitcoin addresses/);
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Watch' } });
      fireEvent.change(screen.getByLabelText('Addresses, one per line'), { target: { value: 'bcrt1qwatch' } });
      await act(async () => click('Add wallet'));
      const next = management();
      next.addAddresses.mockResolvedValue({ id: 'a-1' });
      mockPasswordWallets.mockResolvedValueOnce(next);
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct horse battery' } });
      await act(async () => click('Unlock'));
      expect(next.addAddresses).toHaveBeenCalledWith(['bcrt1qwatch']);
      expect(JSON.parse(window.localStorage.getItem(WALLET_LABELS_KEY) as string)).toEqual({ 'a-1': 'Watch' });
    });

    it('stores no name of a descriptor wallet entered by hand after the password', async () => {
      const wallets = management();
      wallets.addDescriptor.mockRejectedValueOnce({ code: 'wallet-locked' });
      await openAdd(wallets, passwordSession);
      click('Choose type');
      click(/output descriptor/);
      expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Descriptor'), { target: { value: DESCRIPTOR } });
      await act(async () => click('Add wallet'));
      const next = management();
      next.addDescriptor.mockResolvedValue({ id: 'd-1' });
      mockPasswordWallets.mockResolvedValueOnce(next);
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct horse battery' } });
      await act(async () => click('Unlock'));
      expect(next.addDescriptor).toHaveBeenCalledWith(DESCRIPTOR);
      expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBeNull();
    });

    // Opened with the key this device kept: the session's wallets hold no password key, so the names of keys and
    // recovery words wait for the password instead of being called not readable.
    it('asks for the password to show the names of a session whose wallets hold no password key', async () => {
      const wallets = management();
      wallets.list.mockResolvedValue([passkey, lockedKey]);
      await renderSheet(wallets, { ...passwordSession, walletsWithoutKey: true });
      const list = screen.getByRole('list', { name: 'Wallets' });
      expect(list).toHaveTextContent(NAME_NEEDS_PASSWORD);
      expect(list).not.toHaveTextContent('Not readable');

      click(ENTER_PASSWORD);
      expect(screen.getByText(PASSWORD_FOR_NAMES)).toBeInTheDocument();
      expect(screen.getByLabelText('Password')).toHaveFocus();
      click('Back');
      expect(screen.getByRole('list', { name: 'Wallets' })).toBeInTheDocument();

      click(ENTER_PASSWORD);
      const next = management();
      next.list.mockResolvedValue([passkey, { ...lockedKey, name: 'Paper key', readable: true }]);
      mockPasswordWallets.mockResolvedValueOnce(next);
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct horse battery' } });
      await act(async () => click('Unlock'));
      expect(mockUpdateOpenPasskey).toHaveBeenCalledWith(expect.objectContaining({ walletsWithoutKey: true }), {
        wallets: next,
        walletsWithoutKey: false,
      });
      expect(await screen.findByRole('list', { name: 'Wallets' })).toHaveTextContent('Paper key');
      expect(screen.queryByRole('button', { name: ENTER_PASSWORD })).not.toBeInTheDocument();
      expect(wallets.list).toHaveBeenCalledTimes(1);
    });

    it('loads no list with the password of the names once the sheet closed', async () => {
      const wallets = management();
      wallets.list.mockResolvedValue([passkey, lockedKey]);
      const view = await renderSheet(wallets, { ...passwordSession, walletsWithoutKey: true });
      click(ENTER_PASSWORD);
      const derived = deferred<unknown>();
      const next = management();
      mockPasswordWallets.mockReturnValueOnce(derived.promise);
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct horse battery' } });
      click('Unlock');
      view.unmount();
      await act(async () => derived.resolve(next));
      expect(next.list).not.toHaveBeenCalled();
    });

    it('offers no password for the names when every wallet of such a session is readable', async () => {
      const wallets = management();
      await renderSheet(wallets, { ...passwordSession, walletsWithoutKey: true });
      expect(screen.queryByRole('button', { name: ENTER_PASSWORD })).not.toBeInTheDocument();
    });

    it('calls a name another password encrypted not readable once the session holds the password key', async () => {
      const wallets = management();
      wallets.list.mockResolvedValue([passkey, lockedKey]);
      await renderSheet(wallets, { ...passwordSession, walletsWithoutKey: false });
      expect(screen.getByRole('list', { name: 'Wallets' })).toHaveTextContent('Not readable with this password');
      expect(screen.queryByRole('button', { name: ENTER_PASSWORD })).not.toBeInTheDocument();
    });
  });

  // The sheet follows the session's newest wallets also when the open session hands new ones in.
  it('sends every later call to the wallets of the newest props', async () => {
    const first = management();
    const second = management();
    second.addAddresses.mockResolvedValue({ id: 'addr-2' });
    const view = await renderSheet(first);
    view.rerender(
      <PasskeyWalletsSheet session={session} wallets={second as unknown as WalletManagement} onClose={jest.fn()} />,
    );
    click('Add wallet');
    click('Choose type');
    click(/Watch up to 50 Bitcoin addresses/);
    fireEvent.change(screen.getByLabelText('Addresses, one per line'), { target: { value: 'bcrt1qone' } });
    await act(async () => click('Add wallet'));
    expect(second.addAddresses).toHaveBeenCalledWith(['bcrt1qone']);
    await waitFor(() => expect(second.list).toHaveBeenCalledTimes(1));
    expect(first.addAddresses).not.toHaveBeenCalled();
    expect(first.list).toHaveBeenCalledTimes(1);
  });

  it('names the password as the factor of a password account', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([passkey, lockedKey]);
    await openAdd(wallets, passwordSession);
    click('Back');
    expect(screen.getByRole('list', { name: 'Wallets' })).toHaveTextContent('Not readable with this password');
    click('Add wallet');
    mockRecognize.mockReturnValueOnce({ kind: 'seed', mnemonic: MNEMONIC, wordCount: 12 });
    mockPreview.mockReturnValueOnce({ kind: 'seed', watchOnly: false, canSend: true });
    await handOn(MNEMONIC);
    expect(
      screen.getByText('The key is encrypted on this device with your password. DFX never sees it.'),
    ).toBeInTheDocument();
  });

  it('confirms recognised recovery words with an optional passphrase', async () => {
    const wallets = management();
    wallets.addSeed.mockResolvedValue({ id: 'seed-2' });
    await openAdd(wallets);
    mockRecognize.mockReturnValueOnce({ kind: 'seed', mnemonic: MNEMONIC, wordCount: 12 });
    mockPreview.mockReturnValueOnce({
      kind: 'seed',
      watchOnly: false,
      canSend: true,
      wordCount: 12,
      firstAddress: 'bcrt1qfirstaddressfirstaddress',
    });
    await handOn(MNEMONIC);
    expect(screen.getByText('Recovery words')).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain('abandon');
    expect(screen.getByRole('list', { name: 'Preview' })).toHaveTextContent('First address');
    const passphrase = screen.getByLabelText('Passphrase (optional)');
    expect(passphrase).toHaveAttribute('type', 'text');
    expect(passphrase).toHaveClass('[-webkit-text-security:disc]');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Old wallet' } });
    fireEvent.change(passphrase, { target: { value: 'extra' } });
    // The first address the package derived without the passphrase is not the wallet's: it is no longer shown.
    expect(screen.getByRole('list', { name: 'Preview' })).not.toHaveTextContent('First address');
    expect(screen.getByRole('list', { name: 'Preview' })).toHaveTextContent('12 recovery words');
    await act(async () => click('Add wallet'));
    expect(wallets.addSeed).toHaveBeenCalledWith({ mnemonic: MNEMONIC, passphrase: 'extra', name: 'Old wallet' });
    expect(await screen.findByRole('heading', { name: 'Wallets' })).toBeInTheDocument();
    expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBeNull();
  });

  it.each([
    [
      'a descriptor',
      { kind: 'descriptor', descriptor: DESCRIPTOR, scriptType: 'wpkh' },
      'Descriptor',
      'addDescriptor',
      [DESCRIPTOR],
    ],
    [
      'an extended public key that tells its script type',
      { kind: 'xpub', extendedKey: TPUB, scriptType: 'wpkh' },
      'Extended public key',
      'addExtendedKey',
      [TPUB, 'wpkh'],
    ],
  ] as const)('confirms %s and adds it without a name', async (_label, target, title, method, args) => {
    const wallets = management();
    wallets[method].mockResolvedValue({ id: 'w-1' });
    await openAdd(wallets);
    mockRecognize.mockReturnValueOnce(target);
    mockPreview.mockReturnValueOnce({ kind: target.kind, watchOnly: true, canSend: false });
    await handOn('text');
    expect(screen.getByText(title)).toBeInTheDocument();
    expect(wallets.xpubCandidates).not.toHaveBeenCalled();
    await act(async () => click('Add wallet'));
    expect(wallets[method]).toHaveBeenCalledWith(...args);
    expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBeNull();
  });

  // The device never stores wallet data: a descriptor wallet, new in this flow, gets no name on the device. Addresses and
  // extended public keys keep theirs (the known violation #1930 removes).
  it('offers no name for a recognised descriptor, but for an extended public key', async () => {
    const wallets = management();
    wallets.addDescriptor.mockResolvedValue({ id: 'd-2' });
    await openAdd(wallets);
    mockRecognize.mockReturnValueOnce({ kind: 'descriptor', descriptor: DESCRIPTOR, scriptType: 'wpkh' });
    mockPreview.mockReturnValueOnce({ kind: 'descriptor', watchOnly: true, canSend: false });
    await handOn('text');
    expect(screen.getByText('Descriptor')).toBeInTheDocument();
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
    await act(async () => click('Add wallet'));
    expect(wallets.addDescriptor).toHaveBeenCalledWith(DESCRIPTOR);
    expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBeNull();

    click('Add wallet');
    mockRecognize.mockReturnValueOnce({ kind: 'xpub', extendedKey: TPUB, scriptType: 'wpkh' });
    mockPreview.mockReturnValueOnce({ kind: 'xpub', watchOnly: true, canSend: false });
    await handOn(TPUB);
    expect(screen.getByLabelText('Name')).toBeInTheDocument();
  });

  it('offers no name for a descriptor entered under Choose type and stores none', async () => {
    const wallets = management();
    wallets.addDescriptor.mockResolvedValue({ id: 'd-3' });
    await openAdd(wallets);
    click('Choose type');
    click(/output descriptor/);
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Descriptor')).toHaveFocus();
    fireEvent.change(screen.getByLabelText('Descriptor'), { target: { value: DESCRIPTOR } });
    await act(async () => click('Add wallet'));
    expect(wallets.addDescriptor).toHaveBeenCalledWith(DESCRIPTOR);
    expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBeNull();
  });

  it('takes the one script type of an extended public key that is in use', async () => {
    const wallets = management();
    const answer = deferred<unknown>();
    wallets.xpubCandidates.mockReturnValue(answer.promise);
    await openAdd(wallets);
    mockRecognize.mockReturnValueOnce({ kind: 'xpub', extendedKey: TPUB });
    mockPreview.mockReturnValueOnce({ kind: 'xpub', watchOnly: true, canSend: false });
    await handOn(TPUB);
    expect(wallets.xpubCandidates).toHaveBeenCalledWith(TPUB);
    expect(screen.getByRole('status')).toHaveTextContent('Checking which addresses of this key are in use…');
    await act(async () =>
      answer.resolve({
        complete: true,
        candidates: [
          { scriptType: 'wpkh', descriptor: 'wpkh(…)', state: 'unused', txCount: 0, balance: { total: 0 } },
          { scriptType: 'tr', descriptor: 'tr(…)', state: 'used', txCount: 3, balance: { total: 5000 } },
        ],
      }),
    );
    expect(mockPreview).toHaveBeenCalledWith({ kind: 'xpub', extendedKey: TPUB, scriptType: 'tr' }, 'regtest');
    expect(screen.getByText('Extended public key')).toBeInTheDocument();
  });

  it.each([
    ['none is in use', ['unused', 'unused']],
    ['several are in use', ['used', 'used']],
  ] as const)('lists the script types of an extended public key when %s', async (_label, states) => {
    const wallets = management();
    wallets.xpubCandidates.mockResolvedValue({
      complete: true,
      candidates: [
        { scriptType: 'wpkh', descriptor: 'wpkh(…)', state: states[0], txCount: 2, balance: { total: 150000000 } },
        { scriptType: 'pkh', descriptor: 'pkh(…)', state: states[1], txCount: 1, balance: { total: 0 } },
      ],
    });
    wallets.addExtendedKey.mockResolvedValue({ id: 'x-1' });
    await openAdd(wallets);
    mockRecognize.mockReturnValueOnce({ kind: 'xpub', extendedKey: TPUB });
    await handOn(TPUB);
    const list = await screen.findByRole('list', { name: 'Address types' });
    const rows = within(list).getAllByRole('button');
    expect(rows[0]).toHaveTextContent('Native SegWit (bc1q…)');
    expect(rows[1]).toHaveTextContent('Legacy (1…)');
    if (states[0] === 'used') expect(rows[0]).toHaveTextContent('In use · 1.5 BTC · 2 transactions');
    else expect(rows[0]).toHaveTextContent('Not used yet');
    // Every script type is read: nothing says the list still updates.
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    mockPreview.mockReturnValueOnce({ kind: 'xpub', watchOnly: true, canSend: false });
    fireEvent.click(rows[1]);
    expect(mockPreview).toHaveBeenCalledWith({ kind: 'xpub', extendedKey: TPUB, scriptType: 'pkh' }, 'regtest');
    await act(async () => click('Add wallet'));
    expect(wallets.addExtendedKey).toHaveBeenCalledWith(TPUB, 'pkh');
  });

  it('goes back from the script types to the field', async () => {
    const wallets = management();
    wallets.xpubCandidates.mockResolvedValue({
      complete: true,
      candidates: [{ scriptType: 'tr', descriptor: 'tr(…)', state: 'unused', txCount: 0, balance: { total: 0 } }],
    });
    await openAdd(wallets);
    mockRecognize.mockReturnValueOnce({ kind: 'xpub', extendedKey: TPUB });
    await handOn(TPUB);
    expect(await screen.findByText('Taproot (bc1p…)')).toBeInTheDocument();
    click('Back');
    expect(screen.getByTestId('capture')).toBeInTheDocument();
  });

  it('says when wallet-api cannot check an extended public key and shows the field again', async () => {
    const wallets = management();
    wallets.xpubCandidates.mockRejectedValue({ code: 'WalletsRateLimited' });
    await openAdd(wallets);
    mockRecognize.mockReturnValueOnce({ kind: 'xpub', extendedKey: TPUB });
    await handOn(TPUB);
    expect(await screen.findByTestId('passkey-add-wallet-error')).toHaveTextContent(
      'Too many changes. Please try again later.',
    );
    expect(screen.getByTestId('capture')).toBeInTheDocument();
  });

  it.each(['resolve', 'reject'] as const)(
    'drops a check of an extended public key that answers (%s) after the user went back',
    async (outcome) => {
      const wallets = management();
      const answer = deferred<unknown>();
      wallets.xpubCandidates.mockReturnValue(answer.promise);
      await openAdd(wallets);
      mockRecognize.mockReturnValueOnce({ kind: 'xpub', extendedKey: TPUB });
      await handOn(TPUB);
      click('Back');
      click('Back');
      expect(screen.getByRole('heading', { name: 'Wallets' })).toBeInTheDocument();
      await act(async () =>
        outcome === 'resolve' ? answer.resolve({ complete: true, candidates: [] }) : answer.reject({ code: 'x' }),
      );
      expect(screen.getByRole('heading', { name: 'Wallets' })).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    },
  );

  it.each(['resolve', 'reject'] as const)(
    'drops a check of an extended public key that answers (%s) after the sheet closed',
    async (outcome) => {
      const wallets = management();
      const answer = deferred<unknown>();
      wallets.xpubCandidates.mockReturnValue(answer.promise);
      const view = await openAdd(wallets);
      mockRecognize.mockReturnValueOnce({ kind: 'xpub', extendedKey: TPUB });
      await handOn(TPUB);
      view.unmount();
      await act(async () =>
        outcome === 'resolve' ? answer.resolve({ complete: true, candidates: [] }) : answer.reject({ code: 'x' }),
      );
      expect(mockPreview).not.toHaveBeenCalled();
    },
  );
});

// wallet-api reads the script types of an extended public key in the background (`complete: false` until it has read
// them all) and asks to be asked again at most every 5 seconds.
describe('the check of an extended public key while wallet-api still reads it', () => {
  const reading = (complete: boolean, second: string) => ({
    complete,
    candidates: [candidate('wpkh', 'used', 2, 150000000), candidate('pkh', second)],
  });

  async function checkKey(wallets: ReturnType<typeof management>) {
    const view = await openAdd(wallets);
    mockRecognize.mockReturnValueOnce({ kind: 'xpub', extendedKey: TPUB });
    await handOn(TPUB);
    return view;
  }

  async function wait(ms: number): Promise<void> {
    await act(async () => {
      jest.advanceTimersByTime(ms);
    });
  }

  beforeEach(() => {
    window.localStorage.clear();
    mockWalletAccount.mockReset().mockResolvedValue({ balance: { total: 0 } });
    mockRecognize.mockReset();
    mockPreview.mockReset();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('asks again every 5 seconds, keeps a script type still being read from being chosen and decides only once complete', async () => {
    const wallets = management();
    wallets.xpubCandidates
      .mockResolvedValueOnce(reading(false, 'syncing'))
      .mockResolvedValueOnce(reading(false, 'syncing'))
      .mockResolvedValueOnce(reading(true, 'unused'));
    await checkKey(wallets);

    // One script type is in use, but wallet-api has not read them all: nothing is taken yet.
    const rows = within(screen.getByRole('list', { name: 'Address types' })).getAllByRole('button');
    expect(rows[0]).toBeEnabled();
    expect(rows[1]).toBeDisabled();
    expect(rows[1]).toHaveTextContent('Still checking');
    expect(screen.getByRole('status')).toHaveTextContent(CANDIDATES_RUNNING);
    expect(mockPreview).not.toHaveBeenCalled();
    const focused = document.activeElement;

    await wait(CANDIDATES_POLL_MS - 1);
    expect(wallets.xpubCandidates).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(wallets.xpubCandidates).toHaveBeenCalledTimes(2);
    expect(wallets.xpubCandidates).toHaveBeenLastCalledWith(TPUB);
    // The update keeps the cursor where it was.
    expect(document.activeElement).toBe(focused);
    expect(mockPreview).not.toHaveBeenCalled();

    // Complete with exactly one script type in use: that one is taken.
    mockPreview.mockReturnValueOnce({ kind: 'xpub', watchOnly: true, canSend: false });
    await wait(CANDIDATES_POLL_MS);
    expect(wallets.xpubCandidates).toHaveBeenCalledTimes(3);
    expect(mockPreview).toHaveBeenCalledWith({ kind: 'xpub', extendedKey: TPUB, scriptType: 'wpkh' }, 'regtest');
    expect(screen.getByText('Recognised')).toBeInTheDocument();
    await wait(CANDIDATES_POLL_MS * 3);
    expect(wallets.xpubCandidates).toHaveBeenCalledTimes(3);
  });

  it('lets the user choose a script type already read while the others are still being read', async () => {
    const wallets = management();
    wallets.xpubCandidates.mockResolvedValue(reading(false, 'syncing'));
    wallets.addExtendedKey.mockResolvedValue({ id: 'x-1' });
    await checkKey(wallets);
    mockPreview.mockReturnValueOnce({ kind: 'xpub', watchOnly: true, canSend: false });
    fireEvent.click(within(screen.getByRole('list', { name: 'Address types' })).getAllByRole('button')[0]);
    expect(mockPreview).toHaveBeenCalledWith({ kind: 'xpub', extendedKey: TPUB, scriptType: 'wpkh' }, 'regtest');
    // Choosing ends the check: no further request.
    await wait(CANDIDATES_POLL_MS * 2);
    expect(wallets.xpubCandidates).toHaveBeenCalledTimes(1);
    await act(async () => click('Add wallet'));
    expect(wallets.addExtendedKey).toHaveBeenCalledWith(TPUB, 'wpkh');
  });

  it('lists the script types once complete when several are in use', async () => {
    const wallets = management();
    wallets.xpubCandidates
      .mockResolvedValueOnce(reading(false, 'syncing'))
      .mockResolvedValueOnce(reading(true, 'used'));
    await checkKey(wallets);
    await wait(CANDIDATES_POLL_MS);
    const rows = within(screen.getByRole('list', { name: 'Address types' })).getAllByRole('button');
    expect(rows[1]).toBeEnabled();
    expect(rows[1]).toHaveTextContent('In use');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(mockPreview).not.toHaveBeenCalled();
  });

  it('stops asking after the longest wait and says so', async () => {
    const wallets = management();
    wallets.xpubCandidates.mockResolvedValue(reading(false, 'syncing'));
    await checkKey(wallets);
    for (let poll = 1; poll <= CANDIDATES_MAX_POLLS; poll += 1) {
      await wait(CANDIDATES_POLL_MS);
      expect(wallets.xpubCandidates).toHaveBeenCalledTimes(poll + 1);
    }
    expect(screen.getByRole('status')).toHaveTextContent(CANDIDATES_STOPPED);
    await wait(CANDIDATES_POLL_MS * 5);
    expect(wallets.xpubCandidates).toHaveBeenCalledTimes(CANDIDATES_MAX_POLLS + 1);
    // The script type still being read stays out of reach; the one read can still be chosen.
    const rows = within(screen.getByRole('list', { name: 'Address types' })).getAllByRole('button');
    expect(rows[1]).toBeDisabled();
    expect(rows[0]).toBeEnabled();
  });

  it('stops asking when the user goes back', async () => {
    const wallets = management();
    wallets.xpubCandidates.mockResolvedValue(reading(false, 'syncing'));
    await checkKey(wallets);
    click('Back');
    expect(screen.getByTestId('capture')).toBeInTheDocument();
    await wait(CANDIDATES_POLL_MS * 3);
    expect(wallets.xpubCandidates).toHaveBeenCalledTimes(1);
  });

  it('stops asking when the sheet closes', async () => {
    const wallets = management();
    wallets.xpubCandidates.mockResolvedValue(reading(false, 'syncing'));
    const view = await checkKey(wallets);
    view.unmount();
    await wait(CANDIDATES_POLL_MS * 3);
    expect(wallets.xpubCandidates).toHaveBeenCalledTimes(1);
  });

  it('shows the field with the reason when a later check fails', async () => {
    const wallets = management();
    wallets.xpubCandidates
      .mockResolvedValueOnce(reading(false, 'syncing'))
      .mockRejectedValueOnce({ code: 'WalletsRateLimited' });
    await checkKey(wallets);
    await wait(CANDIDATES_POLL_MS);
    expect(screen.getByTestId('passkey-add-wallet-error')).toHaveTextContent(
      'Too many changes. Please try again later.',
    );
    expect(screen.getByTestId('capture')).toBeInTheDocument();
  });
});

describe('Add wallet: choose the type by hand', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockWalletAccount.mockReset().mockResolvedValue({ balance: { total: 0 } });
    // The package recognises nothing by default: a value typed by hand goes to the package as typed.
    mockRecognize.mockReset().mockReturnValue({ kind: 'unsupported', reason: 'unknown' });
    mockPreview.mockReset();
  });

  async function openKinds(wallets: ReturnType<typeof management>) {
    await openAdd(wallets);
    click('Choose type');
  }

  it('lists the five kinds and goes back to the field', async () => {
    await openKinds(management());
    for (const kind of [
      /Watch up to 50 Bitcoin addresses/,
      /Watch a whole account/,
      /output descriptor/,
      /Add a private key \(WIF\)/,
      /12, 15, 18, 21 or 24 recovery words/,
    ]) {
      expect(screen.getByRole('button', { name: kind })).toBeInTheDocument();
    }
    click('Back');
    expect(screen.getByTestId('capture')).toBeInTheDocument();
  });

  it('adds addresses typed and pasted, with a name kept on the device', async () => {
    const wallets = management();
    wallets.addAddresses.mockResolvedValue({ id: 'addr-1' });
    const readText = jest.fn().mockResolvedValue('  bcrt1qpasted  ');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } });
    await openKinds(wallets);
    click(/Watch up to 50 Bitcoin addresses/);
    expect(screen.getByLabelText('Name')).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Add wallet' })).toBeDisabled();
    await act(async () => click('Paste'));
    expect(screen.getByLabelText('Addresses, one per line')).toHaveValue('bcrt1qpasted');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Shop till' } });
    await act(async () => click('Add wallet'));
    expect(wallets.addAddresses).toHaveBeenCalledWith(['bcrt1qpasted']);
    expect(JSON.parse(window.localStorage.getItem(WALLET_LABELS_KEY) as string)).toEqual({ 'addr-1': 'Shop till' });
  });

  it('drops a paste that answers after its step was left', async () => {
    const late = [deferred<string>(), deferred<string>()];
    const readText = jest.fn().mockReturnValueOnce(late[0].promise).mockReturnValueOnce(late[1].promise);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } });
    await openKinds(management());
    const watch = /Watch up to 50 Bitcoin addresses/;
    for (const answer of [() => late[0].resolve('bcrt1qlate'), () => late[1].reject(new Error('refused'))]) {
      click(watch);
      click('Paste');
      click('Back');
      click(watch);
      await act(async () => answer());
      expect(screen.getByLabelText('Addresses, one per line')).toHaveValue('');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      click('Back');
    }
  });

  it('says when paste is not available', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    await openKinds(management());
    click(/Watch up to 50 Bitcoin addresses/);
    await act(async () => click('Paste'));
    expect(screen.getByRole('alert')).toHaveTextContent('Paste is not available in this browser.');
  });

  it.each([
    [/Watch a whole account/, 'Extended public key', 'addExtendedKey'],
    [/output descriptor/, 'Descriptor', 'addDescriptor'],
  ] as const)('refuses a secret in the %s field on the device', async (choice, label, method) => {
    const wallets = management();
    await openKinds(wallets);
    click(choice);
    fireEvent.change(screen.getByLabelText(label), { target: { value: WIF } });
    click('Add wallet');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'This is a secret, not a public key or address. It was not sent. Add it as a private key.',
    );
    expect(wallets[method]).not.toHaveBeenCalled();
    // The package's refusal of a public value it cannot read.
    wallets[method].mockRejectedValueOnce({ code: 'DescriptorInvalid' });
    fireEvent.change(screen.getByLabelText(label), { target: { value: 'not-a-key' } });
    await act(async () => click('Add wallet'));
    expect(screen.getByRole('alert')).toHaveTextContent('This is not a valid descriptor.');
    expect(screen.getByLabelText(label)).toHaveValue('not-a-key');
    click('Back');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // A key typed into the extended public key field whose script type it does not tell is never added without one: it
  // goes through the same check of its script types as a recognised key.
  describe('an extended public key typed by hand', () => {
    async function typeKey(wallets: ReturnType<typeof management>, key: string, label = '') {
      await openKinds(wallets);
      click(/Watch a whole account/);
      if (label !== '') fireEvent.change(screen.getByLabelText('Name'), { target: { value: label } });
      fireEvent.change(screen.getByLabelText('Extended public key'), { target: { value: key } });
    }

    it('checks the script types of a key that does not tell its own and adds the chosen one with its name', async () => {
      const wallets = management();
      wallets.xpubCandidates.mockResolvedValue({
        complete: true,
        candidates: [candidate('wpkh', 'used', 1, 1000), candidate('tr', 'used', 2, 2000)],
      });
      wallets.addExtendedKey.mockResolvedValue({ id: 'x-7' });
      await typeKey(wallets, TPUB, 'Cold storage');
      mockRecognize.mockReturnValueOnce({ kind: 'xpub', extendedKey: TPUB });
      await act(async () => click('Add wallet'));
      expect(mockRecognize).toHaveBeenCalledWith(TPUB, 'regtest');
      expect(wallets.xpubCandidates).toHaveBeenCalledWith(TPUB);
      expect(wallets.addExtendedKey).not.toHaveBeenCalled();

      mockPreview.mockReturnValueOnce({ kind: 'xpub', watchOnly: true, canSend: false, scriptType: 'tr' });
      fireEvent.click(
        within(screen.getByRole('list', { name: 'Address types' })).getByRole('button', { name: /Taproot/ }),
      );
      expect(screen.getByLabelText('Name')).toHaveValue('Cold storage');
      await act(async () => click('Add wallet'));
      expect(wallets.addExtendedKey).toHaveBeenCalledWith(TPUB, 'tr');
      expect(JSON.parse(window.localStorage.getItem(WALLET_LABELS_KEY) as string)).toEqual({ 'x-7': 'Cold storage' });
    });

    it('adds a key that tells its script type with it, without asking wallet-api', async () => {
      const wallets = management();
      wallets.addExtendedKey.mockResolvedValue({ id: 'x-8' });
      await typeKey(wallets, 'vpubKEY');
      mockRecognize.mockReturnValueOnce({ kind: 'xpub', extendedKey: 'vpubKEY', scriptType: 'wpkh' });
      await act(async () => click('Add wallet'));
      expect(wallets.xpubCandidates).not.toHaveBeenCalled();
      expect(wallets.addExtendedKey).toHaveBeenCalledWith('vpubKEY', 'wpkh');
    });

    // Back from the check, the script types and the confirmation returns to the key field with the typed key and name.
    it('goes back to the key field with the key and the name from the check, the script types and the confirmation', async () => {
      const wallets = management();
      const answer = deferred<unknown>();
      wallets.xpubCandidates.mockReturnValueOnce(answer.promise).mockResolvedValue({
        complete: true,
        candidates: [candidate('wpkh', 'used', 1, 10), candidate('tr', 'used', 1, 10)],
      });
      const typed = ` ${TPUB} `;
      await typeKey(wallets, typed, 'Cold storage');
      const expectKeyField = () => {
        expect(screen.getByLabelText('Extended public key')).toHaveValue(typed);
        expect(screen.getByLabelText('Name')).toHaveValue('Cold storage');
        expect(screen.queryByTestId('capture')).not.toBeInTheDocument();
      };

      mockRecognize.mockReturnValueOnce({ kind: 'xpub', extendedKey: TPUB });
      click('Add wallet');
      expect(screen.getByRole('status')).toHaveTextContent('Checking which addresses of this key are in use…');
      click('Back');
      expectKeyField();

      mockRecognize.mockReturnValueOnce({ kind: 'xpub', extendedKey: TPUB });
      await act(async () => click('Add wallet'));
      expect(screen.getByRole('list', { name: 'Address types' })).toBeInTheDocument();
      click('Back');
      expectKeyField();

      mockRecognize.mockReturnValueOnce({ kind: 'xpub', extendedKey: TPUB });
      await act(async () => click('Add wallet'));
      mockPreview.mockReturnValueOnce({ kind: 'xpub', watchOnly: true, canSend: false, scriptType: 'tr' });
      fireEvent.click(
        within(screen.getByRole('list', { name: 'Address types' })).getByRole('button', { name: /Taproot/ }),
      );
      expect(screen.getByText('Recognised')).toBeInTheDocument();
      click('Back');
      expectKeyField();
    });

    it('goes back from the confirmation of a key taken without a question to the key field', async () => {
      const wallets = management();
      wallets.xpubCandidates.mockResolvedValue({ complete: true, candidates: [candidate('wpkh', 'used', 1, 10)] });
      await typeKey(wallets, TPUB, 'Cold storage');
      mockRecognize.mockReturnValueOnce({ kind: 'xpub', extendedKey: TPUB });
      mockPreview.mockReturnValueOnce({ kind: 'xpub', watchOnly: true, canSend: false, scriptType: 'wpkh' });
      await act(async () => click('Add wallet'));
      expect(screen.getByText('Recognised')).toBeInTheDocument();
      click('Back');
      expect(screen.getByLabelText('Extended public key')).toHaveValue(TPUB);
      expect(screen.getByLabelText('Name')).toHaveValue('Cold storage');
    });

    it('keeps the typed key and name with the reason when wallet-api cannot check the key', async () => {
      const wallets = management();
      wallets.xpubCandidates.mockRejectedValue({ code: 'ExtendedKeyInvalid' });
      await typeKey(wallets, TPUB, 'Cold storage');
      mockRecognize.mockReturnValueOnce({ kind: 'xpub', extendedKey: TPUB });
      await act(async () => click('Add wallet'));
      expect(screen.getByLabelText('Extended public key')).toHaveValue(TPUB);
      expect(screen.getByLabelText('Name')).toHaveValue('Cold storage');
      expect(screen.getByRole('alert')).toHaveTextContent('This is not an account extended public key.');
    });

    it('refuses a secret as the name before anything is checked', async () => {
      const wallets = management();
      await typeKey(wallets, TPUB, WIF);
      click('Add wallet');
      expect(screen.getByRole('alert')).toHaveTextContent(NAME_IS_SECRET);
      expect(mockRecognize).not.toHaveBeenCalled();
      expect(wallets.xpubCandidates).not.toHaveBeenCalled();
    });
  });

  it('adds a private key with a masked field and forgets it when the form is left', async () => {
    const wallets = management();
    wallets.addPrivateKey.mockResolvedValue({ id: 'key-3' });
    await openKinds(wallets);
    click(/Add a private key \(WIF\)/);
    expect(
      screen.getByText('The key is encrypted on this device with your passkey. DFX never sees it.'),
    ).toBeInTheDocument();
    const key = screen.getByLabelText('Private key (WIF)');
    expect(key).toHaveAttribute('type', 'text');
    expect(key).toHaveClass('[-webkit-text-security:disc]');
    expect(key).toHaveAttribute('autocomplete', 'off');
    expect(key).toHaveAttribute('data-1p-ignore', 'true');
    fireEvent.change(key, { target: { value: WIF } });
    click('Back');
    click(/Add a private key \(WIF\)/);
    expect(screen.getByLabelText('Private key (WIF)')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Private key (WIF)'), { target: { value: WIF } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Paper key' } });
    await act(async () => click('Add wallet'));
    expect(wallets.addPrivateKey).toHaveBeenCalledWith({ wif: WIF, name: 'Paper key' });
    expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBeNull();
    expect(document.body.innerHTML).not.toContain(WIF);
  });

  it('adds recovery words with a masked field and an optional passphrase', async () => {
    const wallets = management();
    wallets.addSeed.mockResolvedValue({ id: 'seed-3' });
    await openKinds(wallets);
    click(/12, 15, 18, 21 or 24 recovery words/);
    const words = screen.getByLabelText('Recovery words');
    expect(words.tagName).toBe('TEXTAREA');
    expect(words).toHaveClass('[-webkit-text-security:disc]');
    expect(screen.getByLabelText('Name')).toBeRequired();
    fireEvent.change(words, { target: { value: MNEMONIC } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Old wallet' } });
    await act(async () => click('Add wallet'));
    expect(wallets.addSeed).toHaveBeenCalledWith({ mnemonic: MNEMONIC, name: 'Old wallet' });
    expect(await screen.findByRole('heading', { name: 'Wallets' })).toBeInTheDocument();
  });

  // The codes WalletManagement.addSeed throws for words it refuses on this device (normalizeImportMnemonic of
  // DFXswiss/packages#325): each shows what the person can do, and the words stay in the field to correct them.
  it.each([
    ['mnemonic-unknown-word', 'These recovery words are not valid. Check every word and its order.'],
    ['mnemonic-checksum', 'These recovery words are not valid. Check every word and its order.'],
    ['mnemonic-word-count', 'Enter 12, 15, 18, 21 or 24 recovery words.'],
    ['mnemonic-electrum', 'These are Electrum recovery words. Only recovery words of a BIP-39 wallet can be added.'],
    ['mnemonic-empty', 'Enter the recovery words.'],
  ])('shows the text of %s for recovery words typed under Choose type', async (code, text) => {
    const wallets = management();
    wallets.addSeed.mockRejectedValueOnce({ code });
    await openKinds(wallets);
    click(/12, 15, 18, 21 or 24 recovery words/);
    fireEvent.change(screen.getByLabelText('Recovery words'), { target: { value: 'abandon abandon' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Old wallet' } });
    await act(async () => click('Add wallet'));
    expect(screen.getByRole('alert')).toHaveTextContent(text);
    expect(walletMessage({ code })).toBe(text);
    expect(screen.getByLabelText('Recovery words')).toHaveValue('abandon abandon');
  });
});

describe('Add wallet as a page of the glass design', () => {
  const leave = jest.fn();
  const heading = (name: string) => screen.getByRole('heading', { level: 1, name });
  const recognised = (preview: Record<string, unknown> = {}) => {
    mockRecognize.mockReturnValueOnce({ kind: 'addresses', addresses: ['bcrt1qone'] });
    mockPreview.mockReturnValueOnce({ kind: 'addresses', watchOnly: true, canSend: false, ...preview });
  };

  async function openChoice(wallets = management(), open: OpenPasskey = session) {
    const view = render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyWalletPage title="Wallets" onBack={leave}>
          <SheetPageContext.Provider value>
            <PasskeyWalletsSheet session={open} wallets={wallets as unknown as WalletManagement} onClose={jest.fn()} />
          </SheetPageContext.Provider>
        </PasskeyWalletPage>
      </GlassDesignContext.Provider>,
    );
    await screen.findByRole('list', { name: 'Wallets' });
    click('Add wallet');
    return view;
  }

  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const readText = jest.fn();
  beforeEach(() => {
    window.localStorage.clear();
    for (const mock of [leave, readText, mockRecognize, mockPreview, mockCaptureMounts]) mock.mockReset();
    mockWalletAccount.mockReset().mockResolvedValue({ balance: { total: 0 } });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } });
  });
  afterAll(() => {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else delete (navigator as { clipboard?: unknown }).clipboard;
  });

  it('asks for the password with the one way back in the bar', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([passkey, lockedKey]);
    await openChoice(wallets, { ...passwordSession, walletsWithoutKey: true });
    click('Back');
    click(ENTER_PASSWORD);
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Back' })).toHaveLength(1);
    click('Back');
    expect(screen.getByRole('list', { name: 'Wallets' })).toBeInTheDocument();
    expect(leave).not.toHaveBeenCalled();
  });

  it('starts with the choice, without the camera, and leads each step back in the bar', async () => {
    await openChoice();
    expect(heading('Add wallet')).toHaveFocus();
    expect(screen.getByText('Add a wallet you already have.')).toBeInTheDocument();
    expect(screen.getByText('Keys and recovery words never leave this device unencrypted.')).toBeInTheDocument();
    expect(mockCaptureMounts).not.toHaveBeenCalled();
    click(/^Scan QR code/);
    expect(heading('Scan QR code')).toBeInTheDocument();
    expect(mockCaptureMounts).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('button', { name: 'Back' })).toHaveLength(1);
    click('Enter');
    expect(screen.getByLabelText('Words, key or address')).toBeInTheDocument();
    click('Back');
    click(/^Scan QR code/);
    click('Choose type');
    expect(heading('Add wallet')).toBeInTheDocument();
    click('Back');
    expect(heading('Wallets')).toBeInTheDocument();
    expect(leave).not.toHaveBeenCalled();
    click('Back');
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('gives each wallet one gray line, and its page one line without pills', async () => {
    FeatureFlags.walletDataCentral = true;
    const wallets = management();
    const watched = {
      wallet: { ...passkey.wallet, id: 'address-1', kind: 'address', watchOnly: true } as ManagedWallet['wallet'],
      name: 'Savings',
      readable: true,
    };
    wallets.list.mockResolvedValue([passkey, watched]);
    await openChoice(wallets);
    click('Back');
    const [own, further] = within(screen.getByRole('list', { name: 'Wallets' })).getAllByRole('button');
    expect(own).toHaveTextContent('Shown on the wallet home');
    expect(further).toHaveTextContent('Watch-only · ');
    fireEvent.click(further);
    expect(screen.getByText(/· Watch-only$/)).toBeInTheDocument();
    const [rename, remove] = ['Rename wallet', 'Remove wallet'].map((name) => screen.getByRole('button', { name }));
    expect(rename.nextElementSibling).toBe(remove);
  });

  it('names a key as full access before it is added', async () => {
    await openChoice();
    click(/^Enter/);
    mockRecognize.mockReturnValue({ kind: 'private-key' });
    mockPreview.mockReturnValue({ kind: 'private-key', watchOnly: false, canSend: true });
    fireEvent.change(screen.getByLabelText('Words, key or address'), { target: { value: 'key' } });
    expect(screen.getByTestId('passkey-wallet-recognised')).toHaveTextContent('Full access');
    fireEvent.blur(screen.getByLabelText('Words, key or address'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Words, key or address'), { target: { value: ' ' } });
    fireEvent.blur(screen.getByLabelText('Words, key or address'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([
    ['two words', 'abandon ab', true],
    ['the beginning of a private key', 'L1aW4', true],
    ['an extended private key', 'xprv9s21', true],
    ['numbered words', '1. abandon 2. ability', true],
    ['words with commas', 'abandon,ability', true],
    ['the beginning of a private key in a descriptor', 'wpkh(L1aW4', true],
    ['a private key with its origin in a descriptor', 'wsh(multi(1,[d34db33f/84h]L1aW4aubDF))', true],
    ['a private key behind a prefix', 'p2wpkh:L1aW4', true],
    ['a private key with a mistyped character', 'L1aW40ubDFB7yfras2S1mN3bqg9nwySY8nkoLmJebSLD5BWv3ENZ', true],
    ['a private key on a later line', 'bc1qw508d6qejx\nL1aW4aubDF\nbc1q', true],
    ['one word', 'abandon', false],
    ['public keys in hex on separate lines', '5a3b0c9d8e7f\n9a3b0c9d8e7f', false],
    ['two addresses', 'bc1qw508d6qejx\nbc1qrp33g0q5c5', false],
    ['an address that begins with a number', '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2', false],
    ['a public key in hex in a descriptor', 'tr(5a3b0c9d8e7f)', false],
    ['a number in a descriptor', 'wsh(and_v(v:pk(xpub6CUGRUo),older(52561)))', false],
    ['an address', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', false],
    ['an extended public key', 'xpub6CUGRUo', false],
    ['a descriptor of public keys', 'combo(xpub6CUGRUo)', false],
  ])('masks %s while it is typed: %s, %s', async (_name, text, masked) => {
    await openChoice();
    click(/^Enter/);
    mockRecognize.mockReturnValue({ kind: 'unsupported' });
    const field = screen.getByLabelText('Words, key or address');
    fireEvent.change(field, { target: { value: text } });
    expect(field.className.includes('[-webkit-text-security:disc]')).toBe(masked);
    // What the package recognises as words or a key is masked whatever it looks like.
    mockRecognize.mockReturnValue({ kind: 'seed' });
    fireEvent.change(field, { target: { value: `${text} ` } });
    expect(field).toHaveClass('[-webkit-text-security:disc]');
  });

  it.each([
    ['descriptor-private-key', true],
    ['extended-private-key', true],
    ['seed-checksum', true],
    ['wrong-network', false],
  ])('masks what is refused as %s: %s', async (reason, masked) => {
    await openChoice();
    click(/^Enter/);
    mockRecognize.mockReturnValue({ kind: 'unsupported', reason });
    const field = screen.getByLabelText('Words, key or address');
    fireEvent.change(field, { target: { value: 'refused' } });
    expect(field.className.includes('[-webkit-text-security:disc]')).toBe(masked);
  });

  it('leads the steps of a listed wallet back one by one', async () => {
    const wallets = management();
    wallets.list.mockResolvedValue([lockedKey]);
    await openChoice(wallets);
    click('Back');
    fireEvent.click(within(screen.getByRole('list', { name: 'Wallets' })).getByRole('button'));
    expect(heading('Wallet')).toBeInTheDocument();
    click('Remove wallet');
    expect(heading('Remove wallet')).toBeInTheDocument();
    click('Back');
    expect(heading('Wallet')).toBeInTheDocument();
    click('Back');
    expect(heading('Wallets')).toBeInTheDocument();
  });

  it.each([
    [/^Recovery words/, 'Recovery words'],
    [/^Private key/, 'Private key (WIF)'],
    [/^Extended public key/, 'Extended public key'],
    [/^Address/, 'Addresses, one per line'],
    [/^Descriptor/, 'Descriptor'],
  ])('opens the field of the kind %s and returns to the choice', async (row, label) => {
    await openChoice();
    click(row);
    expect(screen.getByLabelText(label)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Back' })).toHaveLength(1);
    click('Back');
    expect(screen.getByRole('heading', { name: 'By kind' })).toBeInTheDocument();
  });

  it('recognises what was entered, names what it cannot use, and returns to the choice', async () => {
    await openChoice();
    click(/^Enter/);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    const field = screen.getByLabelText('Words, key or address');
    mockRecognize.mockReturnValue({ kind: 'unsupported', reason: 'wrong-network' });
    fireEvent.change(field, { target: { value: ' nothing ' } });
    // Half an entry is no mistake yet: the reason comes when the field is left.
    expect(mockRecognize).toHaveBeenCalledWith('nothing', 'regtest');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    fireEvent.blur(field);
    expect(screen.getByRole('alert')).toHaveTextContent('This belongs to another network.');

    mockRecognize.mockReturnValue({ kind: 'addresses', addresses: ['bcrt1qone'] });
    mockPreview.mockReturnValue({ kind: 'addresses', watchOnly: true, canSend: false });
    fireEvent.change(field, { target: { value: 'bcrt1qone' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-wallet-recognised')).toHaveTextContent('Addresses');
    expect(screen.getByTestId('passkey-wallet-recognised')).toHaveTextContent('Watch-only');
    click('Continue');
    expect(screen.getByLabelText('Name (optional)')).toBeInTheDocument();
    click('Back');
    expect(screen.getByRole('heading', { name: 'By kind' })).toBeInTheDocument();
  });

  it('takes a pasted wallet the way of a scanned one', async () => {
    await openChoice();
    readText.mockResolvedValueOnce('  ');
    await act(async () => click(/^Paste/));
    expect(screen.getByTestId('passkey-add-wallet-error')).toHaveTextContent(
      'Copy an address, a key or recovery words first, or enter it by hand.',
    );
    recognised();
    readText.mockResolvedValueOnce(' bcrt1qone ');
    await act(async () => click(/^Paste/));
    expect(mockRecognize).toHaveBeenCalledWith('bcrt1qone', 'regtest');
    expect(screen.getByTestId('passkey-wallet-recognised')).toHaveTextContent('Recognised');
  });

  it('pastes into the field, names what it cannot use, and leads from the field to the camera', async () => {
    await openChoice();
    click(/^Enter/);
    mockRecognize.mockReturnValue({ kind: 'unsupported', reason: 'wrong-network' });
    readText.mockResolvedValueOnce(' other ');
    await act(async () => click('Paste'));
    expect(screen.getByLabelText('Words, key or address')).toHaveValue('other');
    expect(screen.getByRole('alert')).toHaveTextContent('This belongs to another network.');
    click('Scan');
    expect(heading('Scan QR code')).toBeInTheDocument();
  });

  it('leads to the field when the browser does not hand over the clipboard', async () => {
    await openChoice();
    readText.mockRejectedValueOnce(new Error('denied'));
    await act(async () => click(/^Paste/));
    expect(screen.getByLabelText('Words, key or address')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Paste is not available in this browser.');
  });

  it('drops a paste that answers after the choice was left', async () => {
    await openChoice();
    const pasted = deferred<string>();
    readText.mockReturnValueOnce(pasted.promise);
    click(/^Paste/);
    click('Back');
    await act(async () => pasted.resolve('bcrt1qone'));
    expect(mockRecognize).not.toHaveBeenCalled();
    expect(heading('Wallets')).toBeInTheDocument();
  });

  it.each([
    [/^Enter/, 'Words, key or address'],
    [/^Private key/, 'Private key (WIF)'],
    [/^Recovery words/, 'Recovery words'],
  ])('keeps what was typed when a paste into the field of %s answers later', async (row, label) => {
    await openChoice();
    click(row);
    mockRecognize.mockReturnValue({ kind: 'unsupported', reason: 'wrong-network' });
    for (const answer of ['resolve', 'reject'] as const) {
      const pasted = deferred<string>();
      readText.mockReturnValueOnce(pasted.promise);
      click('Paste');
      fireEvent.change(screen.getByLabelText(label), { target: { value: `typed ${answer}` } });
      await act(async () => (answer === 'resolve' ? pasted.resolve('older') : pasted.reject(new Error('denied'))));
      expect(screen.getByLabelText(label)).toHaveValue(`typed ${answer}`);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    }
  });

  it('leads back from the password prompt to the step that asked', async () => {
    const wallets = management();
    wallets.addPrivateKey.mockRejectedValue({ code: 'wallet-locked' });
    await openChoice(wallets, passwordSession);
    click(/^Private key/);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Old' } });
    fireEvent.change(screen.getByLabelText('Private key (WIF)'), { target: { value: WIF } });
    await act(async () => click('Add wallet'));
    expect(screen.getByText(PASSWORD_FOR_KEY)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Back' })[0]);
    expect(screen.getByLabelText('Private key (WIF)')).toBeInTheDocument();
  });
});
