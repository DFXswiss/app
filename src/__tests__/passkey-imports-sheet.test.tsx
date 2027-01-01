import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ImportedWalletEntry } from '@dfx.swiss/wallet';

const mockSend = jest.fn();
const mockSubmit = jest.fn();
const mockOutcome = jest.fn();
const mockOpenImportsWithPassword = jest.fn();
// The lock hold of a payment (passkey-guard.ts): plain counters, which the Jest setup does not reset.
const mockHold = { held: 0, taken: 0 };
jest.mock('../components/home/wallet/passkey-guard', () => ({
  holdWalletLock: () => {
    mockHold.held += 1;
    mockHold.taken += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      mockHold.held -= 1;
    };
  },
}));
// The catalogue of a test: a key in `marked` is translated as «key», so a case sees whether the sheet passed that
// sentence through the translation (empty by default: every other text reads as it is).
const mockTranslation = { marked: new Set<string>() };
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string, params?: Record<string, string | number>) => {
      const text = Object.entries(params ?? {}).reduce(
        (result, [name, value]) => result.replace(`{{${name}}}`, String(value)),
        key,
      );
      return mockTranslation.marked.has(key) ? `«${text}»` : text;
    },
  }),
}));
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    importSend: () => ({ send: mockSend, submit: mockSubmit, outcome: mockOutcome }),
    openImportsWithPassword: (...args: unknown[]) => mockOpenImportsWithPassword(...args),
  }),
}));
// The payment the sheet follows after its submit (passkey-payment-status.ts, with its own test).
let mockFollowed: { txid?: string; load: (txid: string) => Promise<unknown> };
let mockRow: Record<string, unknown> | undefined;
jest.mock('../components/home/wallet/passkey-payment-status', () => ({
  useSubmittedPayment: (txid: string | undefined, load: (txid: string) => Promise<unknown>) => {
    mockFollowed = { txid, load };
    return txid && mockRow;
  },
}));
// The package's checks of recovery words and names are tested in DFXswiss/packages; here stand-ins with the same codes.
jest.mock('@dfx.swiss/wallet', () => ({
  IMPORT_SCRIPT_TYPES: ['wpkh', 'tr', 'sh-wpkh', 'pkh'],
  MAX_IMPORTED_WALLETS: 20,
  suggestBip39Words: (prefix: string) =>
    ['ability', 'able', 'about', 'above'].filter((word) => word.startsWith(prefix)),
  normalizeImportName: (name: string) => {
    const trimmed = name.trim();
    // eslint-disable-next-line no-control-regex
    if (!trimmed || [...trimmed].length > 64 || /[\u0000-\u001f]/.test(trimmed)) {
      throw Object.assign(new Error('name'), { code: 'invalid-import-name' });
    }
    return trimmed;
  },
  normalizeImportMnemonic: (input: string) => {
    const words = input.trim().split(/\s+/);
    const fail = (code: string, wordIndex?: number) => {
      throw Object.assign(new Error(code), { code, wordIndex });
    };
    if (![12, 15, 18, 21, 24].includes(words.length)) fail('mnemonic-word-count');
    const unknown = words.indexOf('bitcoin');
    if (unknown >= 0) fail('mnemonic-unknown-word', unknown);
    if (words.every((word) => word === 'abandon')) fail('mnemonic-checksum');
    if (words[0] === 'electrum') fail('mnemonic-electrum');
    if (words[0] === 'noindex') fail('mnemonic-unknown-word');
    if (words[0] === 'strange') fail('mnemonic-strange');
    if (words[0] === 'nocode') throw new Error('plain');
    return {
      mnemonic: words.join(' '),
      language: 'english',
      wordCount: words.length,
      electrumLike: words[1] === 'zoo',
    };
  },
}));

import { FeatureFlags } from '../config/feature-flags';
import PasskeyImportsSheet, {
  attachImports,
  btcToSats,
  importsOnlyThisPasskeyOpens,
  paymentsOf,
} from '../components/home/wallet/passkey-imports-sheet';
import {
  getOpenPasskey,
  setOpenPasskey,
  submittedPayment,
  wipeImports,
  type OpenPasskey,
} from '../components/home/wallet/passkey-session';

const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

// What BitcoinSend hands to confirm(): the device-checked summary next to wallet-api's own figures, which differ here
// so a test sees which ones the screen shows.
const PREPARED = {
  prepare: { amount: 9999, fee: 9999, destination: 'server-says' },
  summary: {
    outputs: [
      { address: 'bc1qdest', amount: BigInt(1500), change: false },
      { address: 'wpkh-1-address', amount: BigInt(700), change: true },
    ],
    fee: BigInt(200),
  },
};

function later<T>() {
  let settle: { resolve: (value: T) => void; reject: (error: unknown) => void } = {
    resolve: () => undefined,
    reject: () => undefined,
  };
  const promise = new Promise<T>((resolve, reject) => (settle = { resolve, reject }));
  return { promise, ...settle };
}

function submitFailure(
  code: 'submit-unknown' | 'submit-refused',
  refusal?: { userMessage: string; retryable: boolean },
) {
  return Object.assign(new Error(code), {
    code,
    prepared: PREPARED,
    signed: { hex: 'signed' },
    cause: new Error('Rejected by the node'),
    ...(refusal ? { refusal } : {}),
  });
}

function fakeImports(overrides: Record<string, unknown> = {}) {
  const entries: ImportedWalletEntry[] = [
    { id: 'one', createdAt: 'c', readable: true, name: 'Savings', wordCount: 12, hasPassphrase: false },
    { id: 'two', createdAt: 'c', readable: false, reason: 'no-slot' },
  ];
  const opened = { id: 'one', name: 'Savings', keys: {}, accounts: [], wipe: jest.fn() };
  return {
    opened,
    available: true,
    list: jest.fn(async () => entries),
    add: jest.fn(async () => entries[0]),
    preview: jest.fn(() => ({ firstAddress: 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu', wordCount: 12 })),
    open: jest.fn(async () => opened),
    account: jest.fn(async (_id: string, type?: string) => ({
      balance: { total: type === 'tr' ? 5000 : type ? 1000 : 6000 },
      history: [
        { txid: 'a'.repeat(64), netAmount: 6000, confirmed: true },
        { txid: 'b'.repeat(64), netAmount: -100, confirmed: false },
      ],
    })),
    canSpend: (type: string) => type === 'wpkh',
    nextAddress: jest.fn(async (_opened: unknown, chain: number, type = 'wpkh') => `${type}-${chain}-address`),
    spendableAddresses: jest.fn(async () => ['bc1qspend']),
    revealWords: jest.fn(async () => ({ words: ABANDON.split(' '), passphrase: 'extra' })),
    remove: jest.fn(async () => undefined),
    onlySlotOf: jest.fn(async () => ['one']),
    ...overrides,
  };
}

function session(imports: unknown): OpenPasskey {
  return { token: 't', bitcoinNetwork: 'mainnet', imports: imports as never, slotCredentialId: 'cred' };
}

async function openSavings(imports: ReturnType<typeof fakeImports>, onClose = jest.fn()) {
  const view = render(<PasskeyImportsSheet session={session(imports)} onClose={onClose} />);
  fireEvent.click(await screen.findByText('Savings'));
  await screen.findByText('wpkh-0-address');
  return view;
}

async function reviewPayment() {
  fireEvent.change(screen.getByLabelText('Recipient address'), { target: { value: 'bc1qdest' } });
  fireEvent.change(screen.getByLabelText('Amount in BTC'), { target: { value: '0.000015' } });
  await act(async () => {
    fireEvent.click(screen.getByText('Review payment'));
  });
}

// The cases run with the switch walletSeedImport on, whatever src/config/features/ holds; the case of the switch off
// sets it itself.
const configuredSeedImport = FeatureFlags.walletSeedImport;

beforeEach(() => {
  FeatureFlags.walletSeedImport = true;
  mockTranslation.marked.clear();
});

afterAll(() => {
  FeatureFlags.walletSeedImport = configuredSeedImport;
});

describe('imported wallets sheet (M-03 part B)', () => {
  beforeEach(() => {
    mockSend.mockReset();
    mockSubmit.mockReset();
    mockHold.held = 0;
    mockHold.taken = 0;
  });

  it('lists the imports, marks the ones this passkey cannot open, and closes', async () => {
    const onClose = jest.fn();
    render(<PasskeyImportsSheet session={session(fakeImports())} onClose={onClose} />);
    expect(await screen.findByText('Savings')).toBeTruthy();
    expect(screen.getByText('This passkey cannot open this wallet.')).toBeTruthy();
    // the X at the top left, the sheet's only Close (CONTRIBUTING.md, "Navigation: the way back")
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('removes an import this passkey cannot open, after a confirmation', async () => {
    const imports = fakeImports();
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    await screen.findByText('Savings');
    fireEvent.click(screen.getByText('Remove wallet'));
    expect(
      screen.getByText('To add this wallet again later, you need its recovery words. Remove it now?'),
    ).toBeTruthy();
    fireEvent.click(screen.getByText('Cancel'));
    fireEvent.click(screen.getByText('Remove wallet'));
    await act(async () => {
      fireEvent.click(screen.getAllByText('Remove wallet').at(-1) as HTMLElement);
    });
    expect(imports.remove).toHaveBeenCalledWith('two');
    expect(imports.list).toHaveBeenCalledTimes(2);
  });

  it('keeps the list when removing an unreadable import fails, and drops a late answer', async () => {
    const failing = fakeImports({ remove: jest.fn(async () => Promise.reject(new Error('offline'))) });
    const first = render(<PasskeyImportsSheet session={session(failing)} onClose={jest.fn()} />);
    await screen.findByText('Savings');
    fireEvent.click(screen.getByText('Remove wallet'));
    await act(async () => {
      fireEvent.click(screen.getAllByText('Remove wallet').at(-1) as HTMLElement);
    });
    expect(screen.getByRole('alert').textContent).toBe('Something went wrong. Please try again.');
    first.unmount();

    const removal = later<undefined>();
    const slow = fakeImports({ remove: jest.fn(() => removal.promise) });
    const view = render(<PasskeyImportsSheet session={session(slow)} onClose={jest.fn()} />);
    await screen.findByText('Savings');
    fireEvent.click(screen.getByText('Remove wallet'));
    fireEvent.click(screen.getAllByText('Remove wallet').at(-1) as HTMLElement);
    expect(slow.remove).toHaveBeenCalledWith('two');
    view.unmount();
    await act(async () => removal.resolve(undefined));
    expect(slow.list).toHaveBeenCalledTimes(1);
  });

  it('says so when the passkey gave no slot key', () => {
    render(<PasskeyImportsSheet session={session(fakeImports({ available: false }))} onClose={jest.fn()} />);
    expect(screen.getByRole('alert').textContent).toBe('This passkey cannot open imported wallets.');
  });

  // A password account has the same imported wallets as a PRF account (CONTRIBUTING.md, "Password wallets are equal to
  // PRF wallets"): its password key opens them, and every text names the password instead of a passkey.
  function passwordSession(imports?: unknown): OpenPasskey {
    return {
      token: 't',
      accountId: 'account-1',
      bitcoinNetwork: 'mainnet',
      password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
      ...(imports ? { imports: imports as never } : {}),
    };
  }

  it('shows a password account its imports, opened with its password key, and names the password', async () => {
    const imports = fakeImports();
    render(<PasskeyImportsSheet session={passwordSession(imports)} onClose={jest.fn()} />);
    expect(await screen.findByText('Savings')).toBeTruthy();
    expect(screen.getByText('Your password cannot open this wallet.')).toBeTruthy();
    expect(screen.queryByText('This passkey cannot open this wallet.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Add existing wallet'));
    expect(
      screen.getByText(
        'If you forget your password, DFX cannot open this wallet any more. Keep your recovery words: with them you can add the wallet again.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/If you lose all your passkeys/)).not.toBeInTheDocument();
  });

  it('asks a password account for its password when the key is not in memory, and opens the imports with it', async () => {
    const open = passwordSession();
    setOpenPasskey(open);
    const imports = fakeImports();
    const answer = later<unknown>();
    mockOpenImportsWithPassword.mockReturnValueOnce(answer.promise);
    const onClose = jest.fn();
    render(<PasskeyImportsSheet session={open} onClose={onClose} />);
    expect(screen.getByText('Enter your password to open your imported wallets.')).toBeTruthy();
    expect(screen.queryByText('This passkey cannot open imported wallets.')).not.toBeInTheDocument();

    // Nothing entered: the step says so and sends nothing.
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(screen.getByRole('alert').textContent).toBe('Please enter the password.');
    expect(mockOpenImportsWithPassword).not.toHaveBeenCalled();

    const field = screen.getByLabelText('Password') as HTMLInputElement;
    expect(field.type).toBe('password');
    // The password manager saves the password under this wallet, never under another login of this origin.
    const username = screen.getByTestId('passkey-password-username') as HTMLInputElement;
    expect(username).toHaveAttribute('autocomplete', 'username');
    expect(username).toHaveValue('DFX Wallet account-1');
    expect(username.readOnly).toBe(true);
    expect(username.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(field, { target: { value: 'correct horse battery' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(mockOpenImportsWithPassword).toHaveBeenCalledWith(open, 'correct horse battery');
    // While the password is checked the sheet stays open and takes no second submit.
    expect(field.disabled).toBe(true);
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(mockOpenImportsWithPassword).toHaveBeenCalledTimes(1);

    await act(async () => answer.resolve(imports));
    // The session carries the opened imports from now on, so the lock and the sign-out wipe them.
    expect(getOpenPasskey()?.imports).toBe(imports);
    setOpenPasskey(undefined);
  });

  it('shows the wrong password, a rate limit and any other failure of the password step', async () => {
    const open = passwordSession();
    const view = render(<PasskeyImportsSheet session={open} onClose={jest.fn()} />);
    const field = screen.getByLabelText('Password');
    fireEvent.change(field, { target: { value: 'wrong password' } });

    mockOpenImportsWithPassword.mockRejectedValueOnce(
      Object.assign(new Error('unreadable'), { code: 'encrypted-secret-unreadable', reason: 'slot-auth-failed' }),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    });
    expect(screen.getByRole('alert').textContent).toBe('This password is not correct.');

    mockOpenImportsWithPassword.mockRejectedValueOnce(Object.assign(new Error('slow'), { statusCode: 429 }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    });
    expect(screen.getByRole('alert').textContent).toBe('Too many attempts. Please wait a while and try again.');

    mockOpenImportsWithPassword.mockRejectedValueOnce(new Error('offline'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    });
    expect(screen.getByRole('alert').textContent).toBe('Something went wrong. Please try again.');

    // An answer after the screen closed changes nothing on it.
    const late = later<unknown>();
    mockOpenImportsWithPassword.mockReturnValueOnce(late.promise);
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    view.unmount();
    await act(async () => late.reject(new Error('late')));
  });

  it('asks a restored PRF session for a new passkey sign-in instead of refusing', () => {
    // A reload keeps no slot key: the session comes back without imports and without a password wallet.
    render(<PasskeyImportsSheet session={{ token: 't', bitcoinNetwork: 'mainnet' }} onClose={jest.fn()} />);
    expect(screen.getByRole('status').textContent).toBe(
      'Sign in with your passkey again to open your imported wallets.',
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add existing wallet' })).not.toBeInTheDocument();
  });

  it('puts renewed imports into the open session, wipes the ones they replace, and wipes a late answer', () => {
    const previous = { wipe: jest.fn() };
    const next = { wipe: jest.fn() };
    const open = { ...passwordSession(previous) };
    setOpenPasskey(open);

    attachImports(open, undefined);
    expect(getOpenPasskey()?.imports).toBe(previous);

    attachImports(open, next as never);
    expect(getOpenPasskey()?.imports).toBe(next);
    expect(previous.wipe).toHaveBeenCalledTimes(1);
    expect(next.wipe).not.toHaveBeenCalled();

    // The same object again is kept, not wiped.
    attachImports(open, next as never);
    expect(next.wipe).not.toHaveBeenCalled();

    // Without imports before, nothing is wiped.
    const bare = passwordSession();
    setOpenPasskey(bare);
    const first = { wipe: jest.fn() };
    attachImports(bare, first as never);
    expect(getOpenPasskey()?.imports).toBe(first);

    // Another session or none open: the answer is wiped and the open session stays as it is.
    const other = { ...passwordSession(), token: 'other' };
    const stray = { wipe: jest.fn() };
    attachImports(other, stray as never);
    expect(stray.wipe).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()?.imports).toBe(first);
    setOpenPasskey(undefined);
    const gone = { wipe: jest.fn() };
    attachImports(bare, gone as never);
    expect(gone.wipe).toHaveBeenCalledTimes(1);
  });

  it('adds a wallet: checks the words, shows the first address, and passes words, passphrase and name', async () => {
    const imports = fakeImports();
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    // The list has loaded (the sheet is no longer busy) before Add is pressed.
    await screen.findByText('Savings');
    fireEvent.click(screen.getByText('Add existing wallet'));
    const words = screen.getByLabelText('Recovery words') as HTMLTextAreaElement;
    fireEvent.change(words, { target: { value: 'abandon ab' } });
    expect(screen.getByText('Recovery words are 12, 15, 18, 21 or 24 words.')).toBeTruthy();
    expect(words.getAttribute('aria-invalid')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'ability' }));
    expect(words.value).toBe('abandon ability ');
    // After a line break the next word starts; a suggestion completes only the word being typed.
    fireEvent.change(words, { target: { value: 'abandon\nab' } });
    fireEvent.click(screen.getByRole('button', { name: 'able' }));
    expect(words.value).toBe('abandon\nable ');
    fireEvent.change(words, { target: { value: 'abandon\n' } });
    expect(screen.queryByRole('button', { name: 'ability' })).toBeNull();
    fireEvent.change(words, { target: { value: `${'abandon '.repeat(11)}bitcoin` } });
    expect(screen.getByText('Word 12 is not a recovery word.')).toBeTruthy();
    fireEvent.change(words, { target: { value: 'abandon '.repeat(12) } });
    expect(screen.getByText('These words do not fit together. Check each word and its order.')).toBeTruthy();
    fireEvent.change(words, { target: { value: `electrum ${'abandon '.repeat(11)}` } });
    expect(screen.getByText('These are Electrum recovery words. Only BIP39 recovery words can be added.')).toBeTruthy();
    fireEvent.change(words, { target: { value: `abandon zoo ${'abandon '.repeat(10)}` } });
    expect(screen.getByText(/could also come from Electrum/)).toBeTruthy();
    fireEvent.change(words, { target: { value: ABANDON } });
    expect(words.getAttribute('aria-invalid')).toBeNull();
    expect(screen.getByText('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu')).toBeTruthy();
    expect(
      screen.getByText('Your words are encrypted on this device. DFX only stores encrypted data and cannot read it.'),
    ).toBeTruthy();
    expect((screen.getByText('Add') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('This wallet uses a BIP39 passphrase (advanced)'));
    // The passphrase is masked by style, not a password field, so no password manager offers to save it.
    const passphrase = screen.getByLabelText(/^BIP39 passphrase/);
    expect(passphrase).toHaveAttribute('type', 'text');
    expect(passphrase).toHaveAttribute('autocomplete', 'off');
    expect(passphrase).toHaveAttribute('data-1p-ignore', 'true');
    expect(passphrase).toHaveAttribute('data-lpignore', 'true');
    expect(passphrase).toHaveAttribute('data-form-type', 'other');
    expect(passphrase).toHaveClass('[-webkit-text-security:disc]');
    expect(document.querySelector('input[type="password"]')).toBeNull();
    fireEvent.change(passphrase, { target: { value: 'extra' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Bad\u0007name' } });
    expect(screen.getByText('Give the wallet a name of 1 to 64 characters.')).toBeTruthy();
    expect((screen.getByText('Add') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Savings' } });
    await act(async () => {
      fireEvent.click(screen.getByText('Add'));
    });
    expect(imports.add).toHaveBeenCalledWith({ mnemonic: ABANDON, passphrase: 'extra', name: 'Savings' });
    expect(await screen.findByText('Add existing wallet')).toBeTruthy();
  });

  it('derives the first address only when words or passphrase change', async () => {
    const imports = fakeImports();
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    await screen.findByText('Savings');
    fireEvent.click(screen.getByText('Add existing wallet'));
    fireEvent.change(screen.getByLabelText('Recovery words'), { target: { value: ABANDON } });
    const derived = imports.preview.mock.calls.length;
    for (const name of ['S', 'Sa', 'Sav']) fireEvent.change(screen.getByLabelText('Name'), { target: { value: name } });
    expect(imports.preview).toHaveBeenCalledTimes(derived);
  });

  it('shows the plain reason of a refused import', async () => {
    for (const [code, text] of [
      ['import-duplicate', 'This wallet is already in your account.'],
      ['import-limit-reached', 'You can add up to 20 wallets.'],
    ]) {
      const imports = fakeImports({
        add: jest.fn(async () => Promise.reject(Object.assign(new Error('x'), { code }))),
      });
      const view = render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
      await screen.findByText('Savings');
      fireEvent.click(screen.getByText('Add existing wallet'));
      fireEvent.change(screen.getByLabelText('Recovery words'), { target: { value: ABANDON } });
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Mine' } });
      await act(async () => {
        fireEvent.click(screen.getByText('Add'));
      });
      expect(screen.getByRole('alert').textContent).toBe(text);
      // Leaving the form drops its message.
      fireEvent.click(screen.getByText('Cancel'));
      expect(await screen.findByText('Add existing wallet')).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
      view.unmount();
    }
  });

  it('opens an import: balances per type, history, receive, read-only note, words, remove', async () => {
    const imports = fakeImports();
    await openSavings(imports);
    expect(await screen.findByText('0.00005000 BTC')).toBeTruthy();
    expect(screen.getByText(/cannot be sent from this app yet. To move them/)).toBeTruthy();
    expect(screen.getByText('+0.00006000 BTC')).toBeTruthy();
    expect(screen.getByText('Pending')).toBeTruthy();
    // Receiving only on BIP-84, the type this app can send from; the read-only types offer no address.
    expect(await screen.findByText('wpkh-0-address')).toBeTruthy();
    expect(screen.queryByLabelText('Address type')).toBeNull();
    expect(imports.nextAddress).toHaveBeenCalledWith(imports.opened, 0, 'wpkh');
    expect(imports.nextAddress).not.toHaveBeenCalledWith(expect.anything(), 0, 'tr');

    const show = screen.getByText('Show recovery words') as HTMLButtonElement;
    expect(show.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/Anyone who sees these words/));
    await act(async () => {
      fireEvent.click(show);
    });
    expect(screen.getByText('12. about')).toBeTruthy();
    expect(screen.getByText('extra')).toBeTruthy();
    fireEvent.click(screen.getByText('Hide'));
    expect(screen.queryByText('12. about')).toBeNull();

    fireEvent.click(screen.getByText('Remove wallet'));
    fireEvent.click(screen.getAllByText('Cancel')[0]);
    fireEvent.click(screen.getByText('Remove wallet'));
    await act(async () => {
      fireEvent.click(screen.getAllByText('Remove wallet').at(-1) as HTMLElement);
    });
    expect(imports.remove).toHaveBeenCalledWith('one');
    expect(imports.opened.wipe).toHaveBeenCalled();
  });

  it('goes back to the list and says why when an import cannot be removed yet', async () => {
    const imports = fakeImports({
      remove: jest.fn(async () =>
        Promise.reject(Object.assign(new Error('pending'), { code: 'import-payment-pending' })),
      ),
    });
    await openSavings(imports);
    fireEvent.click(screen.getByText('Remove wallet'));
    await act(async () => {
      fireEvent.click(screen.getAllByText('Remove wallet').at(-1) as HTMLElement);
    });
    expect(await screen.findByText('Add existing wallet')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe(
      'A payment from this wallet is not final yet. You can remove the wallet once it is confirmed.',
    );
  });

  it('drops a receive address that arrives after the wallet screen was left', async () => {
    const address = later<string>();
    const imports = fakeImports({ nextAddress: jest.fn(() => address.promise) });
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByText('Savings'));
    await waitFor(() => expect(imports.nextAddress).toHaveBeenCalled());
    fireEvent.click(screen.getByText('Back'));
    expect(await screen.findByText('Add existing wallet')).toBeTruthy();
    await act(async () => address.resolve('wpkh-0-late'));
    expect(screen.queryByText('wpkh-0-late')).toBeNull();
  });

  it('sends from the BIP-84 coins of an import after a review of the device-checked payment', async () => {
    const imports = fakeImports();
    mockSend.mockImplementation(async (params, confirm) => {
      expect(params).toEqual({
        addresses: ['bc1qspend'],
        changeAddress: 'wpkh-1-address',
        destination: 'bc1qdest',
        amount: 1500,
        feeRate: 'normal',
        // The shown balance of an import counts unconfirmed outputs, so they are spendable too.
        includeUnconfirmed: true,
      });
      expect(mockHold.held).toBe(0);
      const ok = await confirm(PREPARED);
      if (!ok) throw Object.assign(new Error('no'), { code: 'send-cancelled' });
      // From the confirmation to its end the payment holds every lock off, as a payment of the passkey wallet does.
      expect(mockHold.held).toBe(1);
      return { txid: 'c'.repeat(64) };
    });
    await openSavings(imports);
    await reviewPayment();
    // The device-decoded outputs and fee, not wallet-api's figures.
    expect(screen.getByText('0.00001500 BTC')).toBeTruthy();
    expect(screen.getByText('0.00000200 BTC')).toBeTruthy();
    expect(screen.queryByText('server-says')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    expect(await screen.findByText(`Sent. Transaction: ${'c'.repeat(64)}`)).toBeTruthy();
    // A lock asked for meanwhile applies now.
    expect(mockHold).toEqual({ held: 0, taken: 1 });
  });

  it('follows a sent payment of an import by the account answer of that import', async () => {
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      return { txid: 'c'.repeat(64) };
    });
    const imports = fakeImports();
    await openSavings(imports);
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    expect(await screen.findByText(`Sent. Transaction: ${'c'.repeat(64)}`)).toBeTruthy();
    expect(mockFollowed.txid).toBe('c'.repeat(64));

    // The payment's row comes from the account answer of this import; a failed read rejects, so it is repeated.
    const row = { txid: 'c'.repeat(64), status: 'queued', broadcastAt: null };
    (imports.account as jest.Mock).mockResolvedValueOnce({ outgoing: [row] });
    await expect(mockFollowed.load(row.txid)).resolves.toEqual(row);
    expect(imports.account).toHaveBeenLastCalledWith('one');
    (imports.account as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    await expect(mockFollowed.load(row.txid)).rejects.toThrow('offline');
  });

  it('shows a refusal of Try again as an open outcome, whatever the row says of the network, and offers no new payment', async () => {
    const txid = 'c'.repeat(64);
    const payable = { ...PREPARED, prepare: { ...PREPARED.prepare, txid } };
    const refused = Object.assign(submitFailure('submit-refused'), {
      prepared: payable,
      refusal: { code: 'BroadcastRejected', userMessage: 'Nothing left your wallet.', retryable: false },
    });
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(payable);
      throw submitFailure('submit-unknown');
    });
    mockSubmit.mockRejectedValue(refused);
    try {
      for (const broadcastAt of [null, '2026-12-30T10:00:00.000Z']) {
        const imports = fakeImports();
        setOpenPasskey(session(imports));
        const view = await openSavings(imports);
        await reviewPayment();
        await act(async () => {
          fireEvent.click(screen.getByText('Confirm and send'));
        });
        mockRow = { txid, status: 'rejected', broadcastAt };
        (imports.account as jest.Mock).mockResolvedValueOnce({ outgoing: [mockRow] });
        await act(async () => {
          fireEvent.click(screen.getByText('Try again'));
        });
        // The row of this import's own account answer is the one the sheet starts from (useSubmittedPayment).
        expect(submittedPayment(txid)).toEqual(mockRow);
        expect(screen.queryByText('Try again')).toBeNull();
        expect(screen.queryByText(/^Sent\. Transaction/)).toBeNull();
        const open = screen.getByTestId('passkey-import-not-final');
        expect(open.textContent).toContain('Payment sent, outcome open');
        expect(open.textContent).toContain('please do not pay again');
        // The history of an import holds no state of a payment, so the sheet promises none.
        expect(open.textContent).toContain('the history of this wallet lists it when you open the wallet again');
        expect(open.textContent).not.toContain('shows its state');
        expect(open.textContent).toContain(txid);
        expect(screen.queryByText(/Nothing left your wallet/)).toBeNull();
        expect(screen.queryByText('Review payment')).toBeNull();
        view.unmount();
      }
    } finally {
      mockRow = undefined;
      setOpenPasskey(undefined);
    }
  });

  // The kept payment is followed by the transaction it was prepared as: once wallet-api names it, it was sent.
  it('shows a kept payment as sent once wallet-api names its prepared transaction, without Try again', async () => {
    const txid = 'e'.repeat(64);
    const payable = { ...PREPARED, prepare: { ...PREPARED.prepare, txid } };
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(payable);
      throw Object.assign(submitFailure('submit-unknown'), { prepared: payable });
    });
    mockRow = { txid, status: 'broadcast', broadcastAt: '2026-12-30T10:00:00.000Z' };
    try {
      await openSavings(fakeImports());
      await reviewPayment();
      await act(async () => {
        fireEvent.click(screen.getByText('Confirm and send'));
      });
      expect(await screen.findByText(`Sent. Transaction: ${txid}`)).toBeTruthy();
      expect(mockFollowed.txid).toBe(txid);
      expect(screen.queryByText('Try again')).toBeNull();
      expect(screen.queryByText('The payment may have been sent.')).toBeNull();
      expect(mockSubmit).not.toHaveBeenCalled();
      expect(mockSend).toHaveBeenCalledTimes(1);
    } finally {
      mockRow = undefined;
    }
  });

  it('cancels at the review without sending, and closes the review after a failure', async () => {
    mockSend.mockImplementation(async (_params, confirm) => {
      const ok = await confirm(PREPARED);
      if (!ok) throw Object.assign(new Error('no'), { code: 'send-cancelled' });
      throw new Error('signing failed');
    });
    await openSavings(fakeImports());
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getAllByText('Cancel')[0]);
    });
    expect(await screen.findByText('The payment was not sent.')).toBeTruthy();
    // A cancelled review takes no hold.
    expect(mockHold.taken).toBe(0);
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    expect(screen.queryByText('Confirm and send')).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('Something went wrong. Please try again.');
    // A failed payment ends its hold too.
    expect(mockHold).toEqual({ held: 0, taken: 1 });
    expect(screen.getByText('Review payment')).toBeTruthy();
  });

  it('drops the message of a cancelled review when the next payment is sent', async () => {
    mockSend.mockImplementationOnce(async (_params, confirm) => {
      await confirm(PREPARED);
      throw Object.assign(new Error('no'), { code: 'send-cancelled' });
    });
    await openSavings(fakeImports());
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getAllByText('Cancel')[0]);
    });
    expect(await screen.findByText('The payment was not sent.')).toBeTruthy();
    mockSend.mockImplementationOnce(async (_params, confirm) => {
      await confirm(PREPARED);
      return { txid: 'd'.repeat(64) };
    });
    await reviewPayment();
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    expect(await screen.findByText(`Sent. Transaction: ${'d'.repeat(64)}`)).toBeTruthy();
    expect(screen.queryByText('The payment was not sent.')).toBeNull();
  });

  it('submits a kept payment again with the passkey confirmation it was signed after (no second ceremony)', async () => {
    const confirmation = { challengeId: 'c', response: { id: 'AQID' } };
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      throw Object.assign(submitFailure('submit-unknown'), { confirmation });
    });
    mockSubmit.mockResolvedValueOnce({ txid: 'd'.repeat(64) });
    await openSavings(fakeImports());
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Try again'));
    });
    expect(mockSubmit).toHaveBeenLastCalledWith(PREPARED, { hex: 'signed' }, { outcomeUnknown: true, confirmation });
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('keeps a payment whose outcome is unknown and submits that same payment again, never a new one', async () => {
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      throw submitFailure('submit-unknown');
    });
    const second = later<{ txid: string }>();
    mockSubmit.mockRejectedValueOnce(submitFailure('submit-unknown')).mockReturnValueOnce(second.promise);
    await openSavings(fakeImports());
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    expect(screen.getByText('The payment may have been sent.')).toBeTruthy();
    expect(screen.getByText('Try again submits this same payment again.')).toBeTruthy();
    // No new payment and no way to drop this one while its outcome is unknown.
    expect(screen.queryByText('Review payment')).toBeNull();
    expect(screen.queryByText('Cancel')).toBeNull();
    expect((screen.getByText('Remove wallet') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      fireEvent.click(screen.getByText('Try again'));
    });
    expect(mockSubmit).toHaveBeenLastCalledWith(PREPARED, { hex: 'signed' }, { outcomeUnknown: true });
    expect(screen.getByText('The payment may have been sent.')).toBeTruthy();
    fireEvent.click(screen.getByText('Try again'));
    expect(await screen.findByText('Sending…')).toBeTruthy();
    // The resubmit holds every lock off until it ends: the send and the first resubmit ended theirs.
    expect(mockHold).toEqual({ held: 1, taken: 3 });
    await act(async () => second.resolve({ txid: 'd'.repeat(64) }));
    expect(screen.getByText(`Sent. Transaction: ${'d'.repeat(64)}`)).toBeTruthy();
    expect(mockHold.held).toBe(0);
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('asks for the outcome, not a second submit, after a refused confirmation that followed a lost answer', async () => {
    // wallet-api's sentence of the refusal says nothing was sent, which does not hold after a lost answer: the sheet
    // never shows it while the outcome is unknown (paymentFailure, as the desk and the sell page).
    const refused = {
      code: 'TransactionConfirmationInvalid',
      userMessage: 'The confirmation of this payment is not valid. Nothing was sent.',
      retryable: false,
    };
    // The refusal of a confirmation carries its code as well (submitFailure types only the two fields it shows).
    // wallet-api#176 outcome(): queued, or its answer that nothing was ever queued (410 and 404 have their own test).
    const notSent: Record<string, [number, string]> = {
      PaymentNotSubmitted: [409, 'This payment was not sent. Nothing left your wallet.'],
    };
    for (const answer of ['sent', ...Object.keys(notSent)]) {
      mockSend.mockReset();
      mockSubmit.mockReset();
      mockOutcome.mockReset();
      mockSend.mockImplementation(async (_params, confirm) => {
        await confirm(PREPARED);
        throw submitFailure('submit-unknown', refused);
      });
      if (answer === 'sent') mockOutcome.mockResolvedValueOnce({ txid: 'e'.repeat(64) });
      else {
        const [statusCode, userMessage] = notSent[answer];
        mockOutcome.mockRejectedValueOnce(
          Object.assign(new Error('x'), { statusCode, code: answer, userMessage, retryable: false }),
        );
      }
      const view = await openSavings(fakeImports());
      await reviewPayment();
      await act(async () => {
        fireEvent.click(screen.getByText('Confirm and send'));
      });
      expect(screen.getByText('The payment may have been sent.')).toBeTruthy();
      expect(screen.queryByText(/Nothing was sent/)).toBeNull();
      await act(async () => {
        fireEvent.click(screen.getByText('Try again'));
      });
      expect(mockOutcome).toHaveBeenCalledTimes(1);
      expect(mockSubmit).not.toHaveBeenCalled();
      if (answer === 'sent') expect(screen.getByText(`Sent. Transaction: ${'e'.repeat(64)}`)).toBeTruthy();
      else {
        // Nothing was sent: the payment is over with wallet-api's sentence, no Try again of it.
        expect(screen.getByText(notSent[answer][1])).toBeTruthy();
        expect(screen.queryByText('Try again')).toBeNull();
      }
      view.unmount();
    }
  });

  // Try again established that the kept payment was never sent and no longer can be: as on the other pages it is prepared
  // again once, and sent only after its new review was confirmed.
  it.each<[string, number, 'outcome' | 'submit', boolean]>([
    ['PrepareExpired', 410, 'outcome', false],
    ['PrepareNotFound', 404, 'outcome', true],
    ['PrepareExpired', 410, 'submit', true],
    ['PrepareNotFound', 404, 'submit', false],
  ])(
    'prepares a kept payment again once when Try again ends in %s (%s, by the %s, screen opened again: %s)',
    async (code, statusCode, by, reopened) => {
      const answer = Object.assign(new Error('x'), { statusCode, code, reason: 'superseded', retryable: false });
      const refused = { code: 'TransactionConfirmationInvalid', userMessage: 'Not valid.', retryable: false };
      const risen = { ...PREPARED, summary: { ...PREPARED.summary, fee: BigInt(500) } };
      mockSend
        .mockImplementationOnce(async (_params, confirm) => {
          await confirm(PREPARED);
          throw submitFailure('submit-unknown', by === 'outcome' ? refused : undefined);
        })
        .mockImplementationOnce(async (_params, confirm) => {
          if (!(await confirm(risen))) throw Object.assign(new Error('no'), { code: 'send-cancelled' });
          return { txid: 'c'.repeat(64) };
        });
      if (by === 'outcome') mockOutcome.mockRejectedValueOnce(answer);
      else mockSubmit.mockRejectedValueOnce(Object.assign(submitFailure('submit-refused'), { cause: answer }));
      await openSavings(fakeImports());
      await reviewPayment();
      await act(async () => {
        fireEvent.click(screen.getByText('Confirm and send'));
      });
      if (reopened) {
        // The form of the new screen is empty: the kept review names what is paid.
        fireEvent.click(screen.getByText('Back'));
        fireEvent.click(await screen.findByText('Savings'));
      }
      expect(await screen.findByText('The payment may have been sent.')).toBeTruthy();
      expect(mockSend).toHaveBeenCalledTimes(1);
      await act(async () => {
        fireEvent.click(screen.getByText('Try again'));
      });
      expect(await screen.findByText(/This payment had to be prepared again\. Nothing was sent\./)).toHaveTextContent(
        'A newer payment was prepared in this wallet, for example on another device. The network fee changed from 0.00000200 BTC to 0.00000500 BTC.',
      );
      expect(mockSend).toHaveBeenCalledTimes(2);
      expect(mockSend.mock.calls[1][0]).toEqual(mockSend.mock.calls[0][0]);
      expect(screen.queryByRole('alert')).toBeNull();
      // Nothing is being sent until the new review is confirmed.
      expect(mockHold.held).toBe(0);
      await act(async () => {
        fireEvent.click(screen.getByText('Confirm and send'));
      });
      expect(await screen.findByText(`Sent. Transaction: ${'c'.repeat(64)}`)).toBeTruthy();
      expect(mockSend).toHaveBeenCalledTimes(2);
      expect(mockHold.held).toBe(0);
    },
  );

  it('prepares no kept payment a third time, and none for a refusal of the node at Try again', async () => {
    const answer = Object.assign(new Error('x'), { statusCode: 410, code: 'PrepareExpired', retryable: false });
    mockSend.mockImplementationOnce(async (_params, confirm) => {
      await confirm(PREPARED);
      throw submitFailure('submit-unknown');
    });
    mockSend.mockImplementationOnce(async (_params, confirm) => {
      await confirm(PREPARED);
      throw answer;
    });
    mockSubmit.mockRejectedValueOnce(Object.assign(submitFailure('submit-refused'), { cause: answer }));
    const view = await openSavings(fakeImports());
    await reviewPayment();
    for (const name of ['Confirm and send', 'Try again', 'Confirm and send']) {
      await act(async () => {
        fireEvent.click(screen.getByText(name));
      });
    }
    expect(screen.getByRole('alert').textContent).toBe(
      'This payment can no longer be sent. Nothing was sent. Please start it again.',
    );
    expect(mockSend).toHaveBeenCalledTimes(2);
    view.unmount();

    // The network may have had this payment before and may still confirm it.
    mockSend.mockReset();
    mockSend.mockImplementationOnce(async (_params, confirm) => {
      await confirm(PREPARED);
      throw submitFailure('submit-unknown');
    });
    const rejected = { code: 'BroadcastRejected', reason: 'feeTooLow', userMessage: 'Refused.', retryable: false };
    mockSubmit.mockRejectedValueOnce(submitFailure('submit-refused', rejected));
    await openSavings(fakeImports());
    await reviewPayment();
    for (const name of ['Confirm and send', 'Try again']) {
      await act(async () => {
        fireEvent.click(screen.getByText(name));
      });
    }
    expect(screen.getByText('The payment may have been sent.')).toBeTruthy();
    expect(screen.queryByText('Refused.')).toBeNull();
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  // A refusal of the node does not prove that no node has the payment, and a payment prepared again could spend other
  // coins: it is shown as sent by its row, or kept as unknown without one, and never prepared again.
  it.each([
    ['BroadcastRejected', 'feeTooLow', 'rejected'],
    ['BroadcastRejected', 'inputsSpent', 'rejected'],
    ['BroadcastRejected', 'refusedAfterSent', 'rejected'],
    ['PaymentSpedUp', undefined, 'replaced'],
  ])('never prepares a payment again whose submit was refused with %s (%s)', async (code, reason, status) => {
    const txid = 'c'.repeat(64);
    const payable = { ...PREPARED, prepare: { ...PREPARED.prepare, txid } };
    const refusal = { code, reason, userMessage: 'Nothing left your wallet.', retryable: false };
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(payable);
      throw Object.assign(submitFailure('submit-refused', refusal as never), { prepared: payable });
    });
    try {
      for (const row of [{ txid, status, broadcastAt: null }, undefined]) {
        const imports = fakeImports();
        setOpenPasskey(session(imports));
        mockSend.mockClear();
        const view = await openSavings(imports);
        await reviewPayment();
        mockRow = row;
        (imports.account as jest.Mock).mockResolvedValueOnce({ outgoing: row ? [row] : [] });
        await act(async () => {
          fireEvent.click(screen.getByText('Confirm and send'));
        });
        if (!row) expect(screen.getByText('The payment may have been sent.')).toBeTruthy();
        else if (status === 'rejected') expect(screen.getByTestId('passkey-import-not-final')).toBeTruthy();
        else expect(screen.getByText(`Sent. Transaction: ${txid}`)).toBeTruthy();
        expect(screen.queryByText('Try again') !== null).toBe(!row);
        expect(screen.queryByText(/had to be prepared again/)).toBeNull();
        expect(screen.queryByText(/Nothing left your wallet/)).toBeNull();
        expect(mockSend).toHaveBeenCalledTimes(1);
        view.unmount();
      }
    } finally {
      mockRow = undefined;
      setOpenPasskey(undefined);
    }
  });

  // DFXswiss/wallet-api#430: the prepare built exactly a transaction that was sent already.
  it('says that exactly this payment was already sent, and prepares nothing by itself', async () => {
    const sentence =
      'This payment is already on its way, so it is not sent a second time. If it is not confirmed yet, you can speed it up or cancel it where the wallet offers this.';
    mockSend.mockRejectedValueOnce(
      Object.assign(new Error('PaymentUnresolved'), {
        statusCode: 409,
        code: 'PaymentUnresolved',
        reason: 'alreadySent',
        userMessage: sentence,
        retryable: false,
      }),
    );
    await openSavings(fakeImports());
    await reviewPayment();
    expect((await screen.findByRole('alert')).textContent).toBe(sentence);
    expect(screen.queryByText('Try again')).toBeNull();
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  // The passkey gate of the payment (wallet-api transactionPasskeyConfirmation) stopped it after the review: nothing was
  // signed, and the sheet shows the gate's own sentence, not the general error.
  it.each([
    'Not confirmed with your passkey. Nothing was sent.',
    'Your passkey could not confirm this. Nothing was sent. Please try again.',
    'Nothing was sent. To confirm payments, sign out and open your wallet again with your passkey.',
  ])('shows "%s" when the passkey gate stops the payment', async (text) => {
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      throw new Error(text);
    });
    await openSavings(fakeImports());
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText('Something went wrong. Please try again.')).toBeNull();
    expect(screen.queryByText('Try again')).toBeNull();
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  // The re-check of @dfx.swiss/wallet 2.0.0-beta.10 between the confirmation and the signature (DFXswiss/packages#405):
  // the prepare expired or changed, or the app's check before the signature (beforeSign: the session ended, the ring was
  // wiped) refused. Nothing was signed, the prepare is released: the sheet names that, never the package's own English
  // sentence, and offers no Try again of a payment that no longer exists.
  it.each([
    [
      'prepare-changed',
      'The payment no longer matches what you confirmed. Nothing was sent. Please start the payment again.',
    ],
    ['sign-check-refused', 'This payment can no longer be signed. Nothing was sent. Please start it again.'],
  ])('names the refusal %s of the re-check before the signature', async (code, text) => {
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      throw Object.assign(new Error('package detail of the re-check'), { code });
    });
    const view = await openSavings(fakeImports());
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    expect(screen.getByRole('alert').textContent).toBe(text);
    expect(screen.queryByText('Something went wrong. Please try again.')).toBeNull();
    expect(screen.queryByText(/package detail/)).toBeNull();
    expect(screen.queryByText('Try again')).toBeNull();
    expect(mockSubmit).not.toHaveBeenCalled();
    view.unmount();
  });

  it('prepares a payment that can no longer be sent again once and sends it only after a new confirmation', async () => {
    const risen = { ...PREPARED, summary: { ...PREPARED.summary, fee: BigInt(500) } };
    const ended = Object.assign(new Error('gone'), { code: 'PrepareExpired', reason: 'superseded' });
    const run = (prepared: unknown, end?: unknown) =>
      mockSend.mockImplementationOnce(async (_params, confirm) => {
        if (!(await confirm(prepared))) throw Object.assign(new Error('no'), { code: 'send-cancelled' });
        if (end) throw end;
        return { txid: 'c'.repeat(64) };
      });
    const confirm = () =>
      act(async () => {
        fireEvent.click(screen.getByText('Confirm and send'));
      });
    run(PREPARED, ended);
    run(risen);
    const view = await openSavings(fakeImports());
    await reviewPayment();
    await confirm();
    expect(await screen.findByText(/This payment had to be prepared again\. Nothing was sent\./)).toHaveTextContent(
      'A newer payment was prepared in this wallet, for example on another device. The network fee changed from 0.00000200 BTC to 0.00000500 BTC.',
    );
    expect(mockSend).toHaveBeenCalledTimes(2);
    expect(mockSend.mock.calls[1][0]).toEqual(mockSend.mock.calls[0][0]);
    await confirm();
    expect(await screen.findByText(`Sent. Transaction: ${'c'.repeat(64)}`)).toBeTruthy();
    expect(mockSend).toHaveBeenCalledTimes(2);
    expect(mockHold.held).toBe(0);
    view.unmount();

    // The second end in a row shows the message; nothing is prepared a third time.
    // Also as the refusal of the submit, whatever sentence wallet-api sends with it.
    const expired = { code: 'PrepareExpired', userMessage: 'This payment has expired.', retryable: false };
    const refused = submitFailure('submit-refused', expired);
    for (const end of [ended, refused]) {
      mockSend.mockClear();
      run(PREPARED, end);
      run(PREPARED, end);
      const again = await openSavings(fakeImports());
      await reviewPayment();
      await confirm();
      await screen.findByText(/This payment had to be prepared again/);
      await confirm();
      expect(screen.getByRole('alert').textContent).toBe(
        'This payment can no longer be sent. Nothing was sent. Please start it again.',
      );
      expect(screen.queryByText('Try again')).toBeNull();
      expect(mockSend).toHaveBeenCalledTimes(2);
      again.unmount();
    }
  });

  it.each([
    ['a message no wallet module throws', new Error('internal detail')],
    ['a thrown value that is no error', { reason: 'internal detail' }],
  ])('shows the general error for %s', async (_name, thrown) => {
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      throw thrown;
    });
    const view = await openSavings(fakeImports());
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    expect(screen.getByText('Something went wrong. Please try again.')).toBeTruthy();
    expect(screen.queryByText('internal detail')).toBeNull();
    view.unmount();
  });

  it('shows a final refusal with wallet-api words and offers only to drop it', async () => {
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      throw submitFailure('submit-refused', { userMessage: 'The network refused this payment.', retryable: false });
    });
    await openSavings(fakeImports());
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    expect(screen.getByText('The payment was refused.')).toBeTruthy();
    expect(screen.getByText('The network refused this payment.')).toBeTruthy();
    expect(screen.queryByText('Try again')).toBeNull();
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.getByText('Review payment')).toBeTruthy();
  });

  // DFXswiss/wallet-api#430: the payment was submitted already or cancelled in a block, not refused.
  it.each([
    ['PrepareAlreadySubmitted', 'This payment was already submitted.', 'Close'],
    ['PaymentCancelled', 'This payment was cancelled. The coins are back in your wallet.', 'Cancel'],
  ])('shows only the sentence of %s, and prepares and submits nothing again', async (code, userMessage, leave) => {
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      throw submitFailure('submit-refused', { code, userMessage, retryable: false } as never);
    });
    await openSavings(fakeImports());
    mockSend.mockClear();
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    expect(screen.getByRole('alert').textContent).toBe(userMessage);
    expect(screen.queryByText('Try again')).toBeNull();
    // A payment that is or may be out is not offered a second time: its form is empty.
    const kept = screen.getAllByRole('button', { name: leave });
    fireEvent.click(kept[kept.length - 1]);
    const out = leave === 'Close';
    expect(screen.getByLabelText('Recipient address')).toHaveValue(out ? '' : 'bc1qdest');
    expect(screen.getByLabelText('Amount in BTC')).toHaveValue(out ? '' : '0.000015');
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('shows wallet-api words next to a payment whose outcome is unknown, and offers to submit it again', async () => {
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      throw submitFailure('submit-unknown', { userMessage: 'Another payment is still being sent.', retryable: true });
    });
    await openSavings(fakeImports());
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    expect(screen.getByText('The payment may have been sent.')).toBeTruthy();
    expect(screen.getByText('Another payment is still being sent.')).toBeTruthy();
    expect(screen.getByText('Try again')).toBeTruthy();
  });

  it('never says nothing was sent for a payment kept after wallet-api asked for a confirmation following a lost answer', async () => {
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      throw submitFailure('submit-unknown', {
        code: 'TransactionConfirmationRequired',
        userMessage: 'Please confirm this payment. Nothing was sent.',
        retryable: false,
      });
    });
    await openSavings(fakeImports());
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    expect(screen.getByText('The payment may have been sent.')).toBeTruthy();
    expect(screen.queryByText(/Nothing was sent/)).toBeNull();
    expect(screen.getByText('Try again')).toBeTruthy();
  });

  // A German, French or Italian customer reads wallet-api's sentence in the catalogue's words: the sheet translates it.
  it.each<[string, string, Record<string, unknown>]>([
    [
      'a payment whose outcome is unknown',
      'submit-unknown',
      { userMessage: 'Another payment is still being sent.', retryable: true },
    ],
    ['a refused payment', 'submit-refused', { userMessage: 'The network refused this payment.', retryable: false }],
  ])("translates wallet-api's sentence of %s", async (_name, code, refusal) => {
    mockTranslation.marked.add(refusal.userMessage as string);
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      throw submitFailure(code, refusal);
    });
    await openSavings(fakeImports());
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    expect(screen.getByText(`«${refusal.userMessage as string}»`)).toBeTruthy();
  });

  it("translates wallet-api's sentence of an outcome that says nothing was sent", async () => {
    const text = 'This payment was not sent. Nothing left your wallet.';
    mockTranslation.marked.add(text);
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      throw submitFailure('submit-unknown', {
        code: 'TransactionConfirmationInvalid',
        userMessage: 'The confirmation of this payment is not valid. Nothing was sent.',
        retryable: false,
      });
    });
    mockOutcome.mockRejectedValueOnce(
      Object.assign(new Error('x'), {
        statusCode: 409,
        code: 'PaymentNotSubmitted',
        userMessage: text,
        retryable: false,
      }),
    );
    await openSavings(fakeImports());
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Try again'));
    });
    expect(screen.getByText(`«${text}»`)).toBeTruthy();
  });

  it('offers no new submit of a refusal without retry hint, and shows no raw text of the node', async () => {
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      throw submitFailure('submit-refused');
    });
    await openSavings(fakeImports());
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    expect(screen.getByText('The payment was refused.')).toBeTruthy();
    expect(screen.queryByText('Rejected by the node')).toBeNull();
    expect(screen.queryByText('Try again')).toBeNull();
  });

  it('shows why a payment was refused, submits it again on request, or drops it', async () => {
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      throw submitFailure('submit-refused', { userMessage: 'Another payment is still being sent.', retryable: true });
    });
    mockSubmit.mockRejectedValueOnce(new Error('offline'));
    await openSavings(fakeImports());
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    expect(screen.getByText('The payment was refused.')).toBeTruthy();
    expect(screen.getByText('Another payment is still being sent.')).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByText('Try again'));
    });
    expect(mockSubmit).toHaveBeenLastCalledWith(PREPARED, { hex: 'signed' }, { outcomeUnknown: false });
    expect(screen.getAllByRole('alert')[0].textContent).toBe('Something went wrong. Please try again.');
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.getByText('Review payment')).toBeTruthy();
  });

  it('keeps the sheet open during a payment and answers an open review with no when the screen closes', async () => {
    const imports = fakeImports();
    const onClose = jest.fn();
    let answer: Promise<boolean> | undefined;
    mockSend.mockImplementation(async (_params, confirm) => {
      answer = confirm(PREPARED);
      const ok = await answer;
      if (!ok) throw Object.assign(new Error('no'), { code: 'send-cancelled' });
      return { txid: 'x' };
    });
    const view = await openSavings(imports, onClose);
    await reviewPayment();
    // Close and Escape do nothing while the payment is running; Back waits as well.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByText('Back') as HTMLButtonElement).disabled).toBe(true);
    view.unmount();
    await expect(answer).resolves.toBe(false);
    // A ring that was busy when the screen closed is left to the lock or sign-out: the next screen may hold it.
    expect(imports.opened.wipe).not.toHaveBeenCalled();
  });

  it('shows a payment still being sent on the next screen, and its result, never a second payment', async () => {
    const gate = later<{ txid: string }>();
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      return gate.promise;
    });
    const imports = fakeImports();
    const first = await openSavings(imports);
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    // Answered: no button of the review is left while it is sent.
    expect(screen.queryByText('Confirm and send')).toBeNull();
    expect(screen.queryByText('Cancel')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Sending…');
    // A page change closes the sheet while the payment is sent.
    first.unmount();
    expect(imports.opened.wipe).not.toHaveBeenCalled();
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByText('Savings'));
    expect(await screen.findByText('Sending…')).toBeTruthy();
    expect(screen.queryByText('Review payment')).toBeNull();
    expect((screen.getByText('Remove wallet') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => gate.resolve({ txid: 'f'.repeat(64) }));
    expect(screen.getByText(`Sent. Transaction: ${'f'.repeat(64)}`)).toBeTruthy();
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('shows a payment sent after its screen closed once on the next screen', async () => {
    const gate = later<{ txid: string }>();
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      return gate.promise;
    });
    const imports = fakeImports();
    const first = await openSavings(imports);
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    first.unmount();
    await act(async () => gate.resolve({ txid: 'a'.repeat(64) }));
    const second = render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByText('Savings'));
    expect(await screen.findByText(`Sent. Transaction: ${'a'.repeat(64)}`)).toBeTruthy();
    second.unmount();
    // Shown once: the next opening offers a new payment.
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByText('Savings'));
    expect(await screen.findByText('Review payment')).toBeTruthy();
  });

  it('leaves a payment sent after two screens closed for the third screen to show once', async () => {
    const gate = later<{ txid: string }>();
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      return gate.promise;
    });
    const imports = fakeImports();
    const first = await openSavings(imports);
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    first.unmount();
    const second = render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByText('Savings'));
    expect(await screen.findByText('Sending…')).toBeTruthy();
    second.unmount();
    // The ring of a payment still being sent is left alone, also by a screen that only followed it.
    expect(imports.opened.wipe).not.toHaveBeenCalled();
    await act(async () => gate.resolve({ txid: 'b'.repeat(64) }));
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByText('Savings'));
    expect(await screen.findByText(`Sent. Transaction: ${'b'.repeat(64)}`)).toBeTruthy();
  });

  it('follows a payment that fails after its screen closed into the kept payment on the next screen', async () => {
    const gate = later<{ txid: string }>();
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      return gate.promise;
    });
    const imports = fakeImports();
    const first = await openSavings(imports);
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    first.unmount();
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByText('Savings'));
    expect(await screen.findByText('Sending…')).toBeTruthy();
    await act(async () => gate.reject(submitFailure('submit-unknown')));
    expect(screen.getByText('The payment may have been sent.')).toBeTruthy();
    expect(screen.getByText('Try again')).toBeTruthy();
  });

  it('offers a new payment on the next screen when a followed payment fails before it was submitted', async () => {
    const gate = later<{ txid: string }>();
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      return gate.promise;
    });
    const imports = fakeImports();
    const first = await openSavings(imports);
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    first.unmount();
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByText('Savings'));
    expect(await screen.findByText('Sending…')).toBeTruthy();
    // A failure that is no submit failure records nothing: nothing was sent, a new payment is possible.
    await act(async () => gate.reject(new Error('sign')));
    expect(screen.queryByText('Sending…')).toBeNull();
    expect(screen.getByText('Review payment')).toBeTruthy();
  });

  it('keeps a payment with an unknown outcome when the screen closes and shows it again, never a new send', async () => {
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      throw submitFailure('submit-unknown');
    });
    mockSubmit.mockResolvedValueOnce({ txid: 'e'.repeat(64) });
    const imports = fakeImports();
    await openSavings(imports);
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    expect(screen.getByText('The payment may have been sent.')).toBeTruthy();
    // Back is possible; the payment stays with the session's imports.
    fireEvent.click(screen.getByText('Back'));
    fireEvent.click(await screen.findByText('Savings'));
    expect(await screen.findByText('The payment may have been sent.')).toBeTruthy();
    expect(screen.queryByText('Review payment')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByText('Try again'));
    });
    expect(screen.getByText(`Sent. Transaction: ${'e'.repeat(64)}`)).toBeTruthy();
    // Sent: the next opening offers a new payment again.
    fireEvent.click(screen.getByText('Back'));
    fireEvent.click(await screen.findByText('Savings'));
    expect(await screen.findByText('Review payment')).toBeTruthy();
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('closes an open remove confirmation when a payment is kept', async () => {
    mockSend.mockImplementation(async (_params, confirm) => {
      await confirm(PREPARED);
      throw submitFailure('submit-unknown');
    });
    await openSavings(fakeImports());
    fireEvent.click(screen.getByText('Remove wallet'));
    const question = 'To add this wallet again later, you need its recovery words. Remove it now?';
    expect(screen.getByText(question)).toBeTruthy();
    await reviewPayment();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    expect(screen.getByText('The payment may have been sent.')).toBeTruthy();
    expect(screen.queryByText(question)).toBeNull();
    const remove = screen.getAllByText('Remove wallet');
    expect(remove).toHaveLength(1);
    expect((remove[0] as HTMLButtonElement).disabled).toBe(true);
    // Once the kept payment is sent, the confirmation does not come back by itself.
    mockSubmit.mockResolvedValueOnce({ txid: 'e'.repeat(64) });
    await act(async () => {
      fireEvent.click(screen.getByText('Try again'));
    });
    expect(await screen.findByText(`Sent. Transaction: ${'e'.repeat(64)}`)).toBeTruthy();
    expect(screen.queryByText(question)).toBeNull();
    const enabled = screen.getAllByText('Remove wallet');
    expect(enabled).toHaveLength(1);
    expect((enabled[0] as HTMLButtonElement).disabled).toBe(false);
  });

  it('brings the remove question with both of its buttons into view when it opens', async () => {
    const scrollIntoView = jest.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      await openSavings(fakeImports());
      scrollIntoView.mockClear();
      fireEvent.click(screen.getByText('Remove wallet'));
      const question = screen.getByText('To add this wallet again later, you need its recovery words. Remove it now?');
      const block = question.parentElement as HTMLElement;
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
      expect(scrollIntoView.mock.instances.at(-1)).toBe(block);
      expect(within(block).getByText('Cancel')).toBeTruthy();
      expect(within(block).getByText('Remove wallet')).toBeTruthy();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('brings the open remove question into view again when the balances and history arrive above it', async () => {
    const scrollIntoView = jest.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const balance = later<unknown>();
      await openSavings(fakeImports({ account: jest.fn(() => balance.promise) }));
      // The receive address is there, the balances and history are not yet.
      expect(screen.queryByText('a'.repeat(12))).toBeNull();
      fireEvent.click(screen.getByText('Remove wallet'));
      const question = screen.getByText('To add this wallet again later, you need its recovery words. Remove it now?');
      const block = question.parentElement as HTMLElement;
      scrollIntoView.mockClear();
      await act(async () =>
        balance.resolve({
          balance: { total: 1000 },
          history: [{ txid: 'a'.repeat(64), netAmount: 6000, confirmed: true }],
        }),
      );
      expect(screen.getByText('a'.repeat(12))).toBeTruthy();
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
      expect(scrollIntoView.mock.instances.at(-1)).toBe(block);
      expect(screen.getByText(question.textContent as string)).toBe(question);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('names the refusals of a payment before anything was signed', async () => {
    for (const [code, text] of [
      ['InsufficientFunds', 'The amount and the network fee are more than the balance of this wallet.'],
      ['prepare-mismatch', 'The prepared payment does not match your request. Nothing was signed.'],
      ['AccountSyncPending', 'The balance is being updated. Please try again in a moment.'],
    ]) {
      mockSend.mockRejectedValueOnce(Object.assign(new Error(code), { code }));
      const view = await openSavings(fakeImports());
      await reviewPayment();
      expect(screen.getByRole('alert').textContent).toBe(text);
      view.unmount();
    }
  });

  it('shows wallet-api words for a refusal it has no text of its own for', async () => {
    mockSend.mockRejectedValueOnce(
      Object.assign(new Error('dust'), { code: 'AmountBelowDust', userMessage: 'The amount is too small to send.' }),
    );
    await openSavings(fakeImports());
    await reviewPayment();
    expect(screen.getByRole('alert').textContent).toBe('The amount is too small to send.');
  });

  it('refuses a payment from an import without BIP-84 coins before asking wallet-api', async () => {
    await openSavings(fakeImports({ spendableAddresses: jest.fn(async () => []) }));
    await reviewPayment();
    expect(mockSend).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(
      'The amount and the network fee are more than the balance of this wallet.',
    );
  });

  it('answers a review with no when it arrives after the screen closed', async () => {
    const preparing = later<void>();
    let answer: Promise<boolean> | undefined;
    mockSend.mockImplementation(async (_params, confirm) => {
      await preparing.promise;
      answer = confirm(PREPARED);
      if (!(await answer)) throw Object.assign(new Error('no'), { code: 'send-cancelled' });
      return { txid: 'c'.repeat(64) };
    });
    const view = await openSavings(fakeImports());
    await reviewPayment();
    view.unmount();
    await act(async () => preparing.resolve());
    await expect(answer).resolves.toBe(false);
  });

  it('offers Back when the wallet cannot be opened', async () => {
    const imports = fakeImports({
      open: jest.fn(async () => Promise.reject(Object.assign(new Error('gone'), { code: 'import-not-found' }))),
    });
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByText('Savings'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('This wallet is no longer there.'));
    expect(screen.queryByText('Opening the wallet…')).toBeNull();
    fireEvent.click(screen.getByText('Back'));
    expect(await screen.findByText('Add existing wallet')).toBeTruthy();
  });

  it('wipes the opened key ring when the screen closes, and leaves a late one to the next screen', async () => {
    const imports = fakeImports();
    const first = await openSavings(imports);
    fireEvent.click(screen.getByText('Back'));
    expect(imports.opened.wipe).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Add existing wallet')).toBeTruthy();
    first.unmount();

    const opening = later<typeof imports.opened>();
    const late = fakeImports({ open: jest.fn(() => opening.promise) });
    const view = render(<PasskeyImportsSheet session={session(late)} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByText('Savings'));
    view.unmount();
    await act(async () => opening.resolve(late.opened));
    // ImportedWallets hands the same ring to a screen opened meanwhile; the lock or sign-out wipes it.
    expect(late.opened.wipe).not.toHaveBeenCalled();
    expect(late.account).not.toHaveBeenCalled();
  });

  it('shows a general error for an unknown failure', async () => {
    const imports = fakeImports({ open: jest.fn(async () => Promise.reject(new Error('boom'))) });
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByText('Savings'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Something went wrong. Please try again.'));
  });

  it('says so while the addresses of a new import are still being read', async () => {
    const imports = fakeImports({
      nextAddress: jest.fn(async () => Promise.reject(Object.assign(new Error('syncing'), { code: 'import-syncing' }))),
    });
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByText('Savings'));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'This wallet is still being read. Please try again in a moment.',
      ),
    );
  });

  it('shows the general error when no receive address can be derived', async () => {
    const imports = fakeImports({ nextAddress: jest.fn(async () => Promise.reject(new Error('derive'))) });
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByText('Savings'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Something went wrong. Please try again.'));
  });

  it('shows no first address when the preview fails, and still checks the words', async () => {
    const imports = fakeImports({
      preview: jest.fn(() => {
        throw new Error('preview');
      }),
    });
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    await screen.findByText('Savings');
    fireEvent.click(screen.getByText('Add existing wallet'));
    fireEvent.change(screen.getByLabelText('Recovery words'), { target: { value: ABANDON } });
    expect(imports.preview).toHaveBeenCalled();
    expect(screen.queryByText('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu')).toBeNull();
  });

  it('falls back to a general hint for a word check without a known code or word number', async () => {
    render(<PasskeyImportsSheet session={session(fakeImports())} onClose={jest.fn()} />);
    await screen.findByText('Savings');
    fireEvent.click(screen.getByText('Add existing wallet'));
    const words = screen.getByLabelText('Recovery words');
    for (const first of ['noindex', 'strange', 'nocode']) {
      fireEvent.change(words, { target: { value: `${first} ${'abandon '.repeat(11)}` } });
      expect(screen.getByText('Check the recovery words.')).toBeTruthy();
    }
  });

  it('shows dots until the balances arrive, and says when there is no history', async () => {
    let finish: (value: unknown) => void = () => undefined;
    const imports = fakeImports({
      account: jest.fn(
        (_id: string, type?: string) =>
          new Promise((resolve) => {
            if (type === 'pkh') finish = resolve;
            else resolve({ balance: { total: 0 }, history: [] });
          }),
      ),
    });
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByText('Savings'));
    await screen.findByRole('heading', { name: 'Savings' });
    expect(screen.getAllByText('…')).toHaveLength(4);
    await act(async () => finish({ balance: { total: 0 }, history: [] }));
    expect(await screen.findByText('No transactions yet.')).toBeTruthy();
    expect(screen.queryByText(/cannot be sent from this app yet. To move them/)).toBeNull();
  });

  it('drops late answers after the sheet closed', async () => {
    // The list answers after the sheet closed, once with a list and once with a failure.
    for (const outcome of ['resolve', 'reject'] as const) {
      const list = later<ImportedWalletEntry[]>();
      const view = render(
        <PasskeyImportsSheet
          session={session(fakeImports({ list: jest.fn(() => list.promise) }))}
          onClose={jest.fn()}
        />,
      );
      view.unmount();
      await act(async () => (outcome === 'resolve' ? list.resolve([]) : list.reject(new Error('late'))));
    }

    // Adding answers after the sheet closed.
    const added = later<unknown>();
    const adding = fakeImports({ add: jest.fn(() => added.promise) });
    const addView = render(<PasskeyImportsSheet session={session(adding)} onClose={jest.fn()} />);
    await screen.findByText('Savings');
    fireEvent.click(screen.getByText('Add existing wallet'));
    fireEvent.change(screen.getByLabelText('Recovery words'), { target: { value: ABANDON } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Late' } });
    fireEvent.click(screen.getByText('Add'));
    addView.unmount();
    await act(async () => added.resolve(undefined));
    expect(adding.list).toHaveBeenCalledTimes(1);

    // Opening answers after the screen closed: with a failure, and with the balances.
    for (const stage of ['open-fails', 'account'] as const) {
      const opening = later<unknown>();
      const balance = later<unknown>();
      const imports = fakeImports(
        stage === 'account' ? { account: jest.fn(() => balance.promise) } : { open: jest.fn(() => opening.promise) },
      );
      const view = render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
      fireEvent.click(await screen.findByText('Savings'));
      if (stage === 'account') await screen.findByRole('heading', { name: 'Savings' });
      view.unmount();
      await act(async () => {
        if (stage === 'open-fails') opening.reject(new Error('late'));
        else balance.resolve({ balance: { total: 1 }, history: [] });
      });
    }
  });

  it('never writes words, passphrase or name to web storage', async () => {
    const imports = fakeImports();
    const setItem = jest.spyOn(Storage.prototype, 'setItem');
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    // The list has loaded (the sheet is no longer busy) before Add is pressed.
    await screen.findByText('Savings');
    fireEvent.click(screen.getByText('Add existing wallet'));
    fireEvent.change(screen.getByLabelText('Recovery words'), { target: { value: ABANDON } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Hidden' } });
    expect(setItem).not.toHaveBeenCalled();
    expect(window.location.href).not.toContain('abandon');
    setItem.mockRestore();
  });
});

describe('helpers', () => {
  it('reads BTC amounts without floating point', () => {
    expect(btcToSats('0.00001500')).toBe(1500);
    expect(btcToSats('1,5')).toBe(150000000);
    expect(btcToSats('2')).toBe(200000000);
    expect(btcToSats('0')).toBeUndefined();
    expect(btcToSats('0.000000001')).toBeUndefined();
    expect(btcToSats('abc')).toBeUndefined();
  });

  it('names the imports only the session passkey can open, and undefined when they cannot be checked', async () => {
    expect(await importsOnlyThisPasskeyOpens(session(fakeImports()))).toEqual(['Savings']);
    expect(await importsOnlyThisPasskeyOpens(undefined)).toEqual([]);
    expect(await importsOnlyThisPasskeyOpens({ ...session(fakeImports()), slotCredentialId: undefined })).toEqual([]);
    expect(await importsOnlyThisPasskeyOpens(session(fakeImports({ available: false })))).toEqual([]);
    expect(
      await importsOnlyThisPasskeyOpens(
        session(fakeImports({ onlySlotOf: jest.fn(async () => Promise.reject(new Error('x'))) })),
      ),
    ).toBeUndefined();
    // A PRF session a reload restored holds no imports to check: the revoke sheet warns in general terms.
    expect(await importsOnlyThisPasskeyOpens({ token: 't', bitcoinNetwork: 'mainnet' })).toBeUndefined();
    // A password session's imports open with the password, never with a slot of this passkey.
    const onlySlotOf = jest.fn();
    expect(
      await importsOnlyThisPasskeyOpens({
        ...session(fakeImports({ onlySlotOf })),
        password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
      }),
    ).toEqual([]);
    expect(onlySlotOf).not.toHaveBeenCalled();
    // Without the switch walletSeedImport there is nothing to check, also for a restored session.
    const original = FeatureFlags.walletSeedImport;
    FeatureFlags.walletSeedImport = false;
    try {
      expect(await importsOnlyThisPasskeyOpens({ token: 't', bitcoinNetwork: 'mainnet' })).toEqual([]);
    } finally {
      FeatureFlags.walletSeedImport = original;
    }
  });

  it('moves the payments of replaced imports to the new ones and wipes the old ones once no payment is sent', async () => {
    // A payment of the old imports is being sent and another one is kept, as the screen records them.
    const previous = fakeImports();
    const open = { ...session(previous), password: { lock: jest.fn() } as never };
    setOpenPasskey(open);
    const payments = paymentsOf(previous as never);
    let settle!: () => void;
    const settled = new Promise<void>((resolve) => (settle = resolve));
    payments.set('one', { kind: 'sending', review: {} as never, settled });
    payments.set('two', { kind: 'kept', payment: {} as never });
    const previousWipe = jest.fn();
    (previous as unknown as { wipe: () => void }).wipe = previousWipe;

    const next = { wipe: jest.fn() };
    attachImports(open, next as never);
    expect(paymentsOf(next as never)).toBe(payments);
    // The sending payment still signs with the old ring: the old imports go only after it settled.
    await act(async () => undefined);
    expect(previousWipe).not.toHaveBeenCalled();
    await act(async () => settle());
    expect(previousWipe).toHaveBeenCalledTimes(1);
    expect(next.wipe).not.toHaveBeenCalled();

    // A lock while the payment is still sent wipes the replaced imports with the new ones at once.
    const old = { wipe: jest.fn() };
    const current = { ...open, imports: old as never };
    setOpenPasskey(current);
    paymentsOf(old).set('one', { kind: 'sending', review: {} as never, settled: new Promise<void>(() => undefined) });
    const renewed = { wipe: jest.fn() };
    attachImports(current, renewed as never);
    expect(old.wipe).not.toHaveBeenCalled();
    wipeImports(getOpenPasskey()?.imports);
    expect(renewed.wipe).toHaveBeenCalledTimes(1);
    expect(old.wipe).toHaveBeenCalledTimes(1);
    setOpenPasskey(undefined);
  });
});
