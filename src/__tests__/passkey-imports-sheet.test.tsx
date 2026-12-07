import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ImportedWalletEntry } from '@dfx.swiss/wallet';

const mockSend = jest.fn();
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string, params?: Record<string, string | number>) =>
      Object.entries(params ?? {}).reduce((text, [name, value]) => text.replace(`{{${name}}}`, String(value)), key),
  }),
}));
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ importSend: () => ({ send: mockSend }) }),
}));
// The package's checks of recovery words are tested in DFXswiss/packages; here a stand-in with the same codes.
jest.mock('@dfx.swiss/wallet', () => ({
  IMPORT_SCRIPT_TYPES: ['wpkh', 'tr', 'sh-wpkh', 'pkh'],
  suggestBip39Words: (prefix: string) => ['ability', 'able', 'about', 'above'].filter((word) => word.startsWith(prefix)),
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
    return { mnemonic: words.join(' '), language: 'english', wordCount: words.length, electrumLike: words[1] === 'zoo' };
  },
}));

import PasskeyImportsSheet, {
  btcToSats,
  importsOnlyThisPasskeyOpens,
} from '../components/home/wallet/passkey-imports-sheet';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';

const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

function fakeImports(overrides: Record<string, unknown> = {}) {
  const entries: ImportedWalletEntry[] = [
    { id: 'one', createdAt: 'c', readable: true, name: 'Savings', wordCount: 12, hasPassphrase: false },
    { id: 'two', createdAt: 'c', readable: false, reason: 'no-slot' },
  ];
  const opened = { id: 'one', name: 'Savings', keys: {}, accounts: [], wipe: jest.fn() };
  return {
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

describe('imported wallets sheet (M-03 part B)', () => {
  beforeEach(() => mockSend.mockReset());

  it('lists the imports, marks the ones this passkey cannot open, and closes', async () => {
    const onClose = jest.fn();
    render(<PasskeyImportsSheet session={session(fakeImports())} onClose={onClose} />);
    expect(await screen.findByText('Savings')).toBeTruthy();
    expect(screen.getByText('This passkey cannot open this wallet.')).toBeTruthy();
    fireEvent.click(screen.getAllByText('Close').at(-1) as HTMLElement);
    expect(onClose).toHaveBeenCalled();
  });

  it('says so when the passkey gave no slot key', () => {
    render(<PasskeyImportsSheet session={session(fakeImports({ available: false }))} onClose={jest.fn()} />);
    expect(screen.getByRole('alert').textContent).toBe('This passkey cannot open imported wallets.');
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
    fireEvent.click(screen.getByRole('button', { name: 'ability' }));
    expect(words.value).toBe('abandon ability ');
    fireEvent.change(words, { target: { value: `${'abandon '.repeat(11)}bitcoin` } });
    expect(screen.getByText('Word 12 is not a recovery word.')).toBeTruthy();
    fireEvent.change(words, { target: { value: 'abandon '.repeat(12) } });
    expect(screen.getByText('These words do not fit together. Check each word and its order.')).toBeTruthy();
    fireEvent.change(words, { target: { value: `electrum ${'abandon '.repeat(11)}` } });
    expect(screen.getByText('These are Electrum recovery words. Only BIP39 recovery words can be added.')).toBeTruthy();
    fireEvent.change(words, { target: { value: `abandon zoo ${'abandon '.repeat(10)}` } });
    expect(screen.getByText(/could also come from Electrum/)).toBeTruthy();
    fireEvent.change(words, { target: { value: ABANDON } });
    expect(screen.getByText('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu')).toBeTruthy();
    expect(screen.getByText('Your words are encrypted on this device. DFX only stores encrypted data and cannot read it.')).toBeTruthy();
    expect((screen.getByText('Add') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('This wallet uses a BIP39 passphrase (advanced)'));
    fireEvent.change(screen.getByLabelText(/^BIP39 passphrase/), { target: { value: 'extra' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Savings' } });
    await act(async () => {
      fireEvent.click(screen.getByText('Add'));
    });
    expect(imports.add).toHaveBeenCalledWith({ mnemonic: ABANDON, passphrase: 'extra', name: 'Savings' });
    expect(await screen.findByText('Add existing wallet')).toBeTruthy();
  });

  it('shows the plain reason of a refused import', async () => {
    const imports = fakeImports({ add: jest.fn(async () => Promise.reject(Object.assign(new Error('x'), { code: 'import-duplicate' }))) });
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    // The list has loaded (the sheet is no longer busy) before Add is pressed.
    await screen.findByText('Savings');
    fireEvent.click(screen.getByText('Add existing wallet'));
    fireEvent.change(screen.getByLabelText('Recovery words'), { target: { value: ABANDON } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Mine' } });
    await act(async () => {
      fireEvent.click(screen.getByText('Add'));
    });
    expect(screen.getByRole('alert').textContent).toBe('This wallet is already in your account.');
    fireEvent.click(screen.getByText('Cancel'));
    expect(await screen.findByText('Add existing wallet')).toBeTruthy();
  });

  it('opens an import: balances per type, history, receive, read-only note, words, remove', async () => {
    const imports = fakeImports();
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByText('Savings'));
    expect(await screen.findByText('0.00005000 BTC')).toBeTruthy();
    expect(screen.getByText(/cannot be sent from this app yet. To move them/)).toBeTruthy();
    expect(screen.getByText('+0.00006000 BTC')).toBeTruthy();
    expect(screen.getByText('Pending')).toBeTruthy();
    expect(await screen.findByText('wpkh-0-address')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Address type'), { target: { value: 'tr' } });
    expect(await screen.findByText('tr-0-address')).toBeTruthy();
    expect(screen.getByText('Coins sent to this address type cannot be sent from this app yet.')).toBeTruthy();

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
  });

  it('sends from the BIP-84 coins of an import after the review', async () => {
    const imports = fakeImports();
    mockSend.mockImplementation(async (params, confirm) => {
      expect(params).toEqual({
        addresses: ['bc1qspend'],
        changeAddress: 'wpkh-1-address',
        destination: 'bc1qdest',
        amount: 1500,
        feeRate: 'normal',
      });
      const ok = await confirm({ prepare: { amount: 1500, fee: 200, destination: 'bc1qdest' } });
      if (!ok) throw Object.assign(new Error('no'), { code: 'send-cancelled' });
      return { txid: 'c'.repeat(64) };
    });
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByText('Savings'));
    await screen.findByText('wpkh-0-address');
    fireEvent.change(screen.getByLabelText('Recipient address'), { target: { value: 'bc1qdest' } });
    fireEvent.change(screen.getByLabelText('Amount in BTC'), { target: { value: '0.000015' } });
    await act(async () => {
      fireEvent.click(screen.getByText('Review payment'));
    });
    expect(await screen.findByText('0.00000200 BTC')).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm and send'));
    });
    expect(await screen.findByText(`Sent. Transaction: ${'c'.repeat(64)}`)).toBeTruthy();
  });

  it('cancels at the review without sending', async () => {
    mockSend.mockImplementation(async (_params, confirm) => {
      const ok = await confirm({ prepare: { amount: 1, fee: 1, destination: 'd' } });
      if (!ok) throw Object.assign(new Error('no'), { code: 'send-cancelled' });
      return { txid: 'x' };
    });
    render(<PasskeyImportsSheet session={session(fakeImports())} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByText('Savings'));
    await screen.findByText('wpkh-0-address');
    fireEvent.change(screen.getByLabelText('Recipient address'), { target: { value: 'd' } });
    fireEvent.change(screen.getByLabelText('Amount in BTC'), { target: { value: '1' } });
    await act(async () => {
      fireEvent.click(screen.getByText('Review payment'));
    });
    await act(async () => {
      fireEvent.click((await screen.findAllByText('Cancel'))[0]);
    });
    expect(await screen.findByText('The payment was not sent.')).toBeTruthy();
  });

  it('shows a general error for an unknown failure and goes back to the list', async () => {
    const imports = fakeImports({ open: jest.fn(async () => Promise.reject(new Error('boom'))) });
    render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByText('Savings'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Something went wrong. Please try again.'));
  });

  it('goes back from an opened import to the list', async () => {
    render(<PasskeyImportsSheet session={session(fakeImports())} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByText('Savings'));
    await screen.findByText('wpkh-0-address');
    fireEvent.click(screen.getByText('Back'));
    expect(await screen.findByText('Add existing wallet')).toBeTruthy();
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
    await screen.findByText('Back');
    expect(screen.getAllByText('…')).toHaveLength(4);
    await act(async () => finish({ balance: { total: 0 }, history: [] }));
    expect(await screen.findByText('No transactions yet.')).toBeTruthy();
    expect(screen.queryByText(/cannot be sent from this app yet. To move them/)).toBeNull();
  });

  it('drops late answers after the sheet closed', async () => {
    const late = <T,>() => {
      let settle: { resolve: (value: T) => void; reject: (error: unknown) => void } = {
        resolve: () => undefined,
        reject: () => undefined,
      };
      const promise = new Promise<T>((resolve, reject) => (settle = { resolve, reject }));
      return { promise, ...settle };
    };

    // The list answers after the sheet closed, once with a list and once with a failure.
    for (const outcome of ['resolve', 'reject'] as const) {
      const list = late<ImportedWalletEntry[]>();
      const view = render(
        <PasskeyImportsSheet session={session(fakeImports({ list: jest.fn(() => list.promise) }))} onClose={jest.fn()} />,
      );
      view.unmount();
      await act(async () => (outcome === 'resolve' ? list.resolve([]) : list.reject(new Error('late'))));
    }

    // Adding answers after the sheet closed.
    const added = late<unknown>();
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

    // Opening answers after the screen closed: with the wallet, with a failure, and with the balances.
    for (const stage of ['open', 'open-fails', 'account'] as const) {
      const opening = late<unknown>();
      const balance = late<unknown>();
      const imports = fakeImports(
        stage === 'account'
          ? { account: jest.fn(() => balance.promise) }
          : { open: jest.fn(() => opening.promise) },
      );
      const view = render(<PasskeyImportsSheet session={session(imports)} onClose={jest.fn()} />);
      fireEvent.click(await screen.findByText('Savings'));
      if (stage === 'account') await screen.findByText('Back');
      view.unmount();
      await act(async () => {
        if (stage === 'open') opening.resolve({ id: 'one', name: 'Savings', keys: {}, accounts: [], wipe: jest.fn() });
        else if (stage === 'open-fails') opening.reject(new Error('late'));
        else balance.resolve({ balance: { total: 1 }, history: [] });
      });
      if (stage === 'open') expect(imports.account).not.toHaveBeenCalled();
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

  it('names the imports only the session passkey can open', async () => {
    expect(await importsOnlyThisPasskeyOpens(session(fakeImports()))).toEqual(['Savings']);
    expect(await importsOnlyThisPasskeyOpens(undefined)).toEqual([]);
    expect(await importsOnlyThisPasskeyOpens({ ...session(fakeImports()), slotCredentialId: undefined })).toEqual([]);
    expect(await importsOnlyThisPasskeyOpens(session(fakeImports({ available: false })))).toEqual([]);
    expect(
      await importsOnlyThisPasskeyOpens(session(fakeImports({ onlySlotOf: jest.fn(async () => Promise.reject(new Error('x'))) }))),
    ).toEqual([]);
  });
});
