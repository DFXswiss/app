const mockGrantHistory = jest.fn();

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));
jest.mock('../components/home/wallet/passkey-dfx-account', () => ({
  usePasskeyDfxAccount: () => ({ connect: jest.fn(), disconnect: jest.fn(), grantHistory: mockGrantHistory }),
}));

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  DFX_LINK_ACTION,
  DFX_LINK_ACTIVE,
  DFX_LINK_BUSY,
  DFX_LINK_FAILED,
  DFX_LINK_GRANT,
  DFX_LINK_NOTICES,
  type BusinessHistoryClient,
  type DfxLinkState,
} from '../components/home/wallet/passkey-business';
import PasskeyDfxLink from '../components/home/wallet/passkey-dfx-link';
import { setOpenPasskey } from '../components/home/wallet/passkey-session';

const CREDENTIAL = `dfxh_${'A'.repeat(43)}`;
// Stand-ins for what must never leave the device with the link.
const SEED = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const PRIVATE_KEY = 'xprv-private-key-of-the-ring';
const PASSWORD = 'wallet password 1234';
const WALLET_TOKEN = 'wallet-session-token';
const keys = { mnemonic: SEED, xprv: PRIVATE_KEY, bitcoinAddress: jest.fn() };

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function client(patch: Partial<BusinessHistoryClient> = {}): BusinessHistoryClient {
  return {
    getHistory: jest.fn(),
    getHistoryEntry: jest.fn(),
    getHistoryReceipt: jest.fn(),
    getCoinTrackingExport: jest.fn(),
    saveDfxLink: jest.fn().mockResolvedValue({ state: 'active' }),
    ...patch,
  };
}

const onLinked = jest.fn();

function show(state: DfxLinkState | undefined, api: BusinessHistoryClient = client()) {
  return render(<PasskeyDfxLink state={state} client={api} onLinked={onLinked} />);
}

async function clickLink(): Promise<void> {
  await act(async () => fireEvent.click(screen.getByRole('button', { name: DFX_LINK_ACTION })));
}

describe('PasskeyDfxLink', () => {
  beforeEach(() => {
    mockGrantHistory.mockReset();
    mockGrantHistory.mockResolvedValue(CREDENTIAL);
    onLinked.mockReset();
    setOpenPasskey({
      token: WALLET_TOKEN,
      bitcoinNetwork: 'mainnet',
      keys: keys as never,
      password: { secret: PASSWORD } as never,
    });
  });

  afterEach(() => {
    cleanup();
    setOpenPasskey(undefined);
  });

  it('shows nothing while the link state is not known', () => {
    const { container } = show(undefined);
    expect(container).toBeEmptyDOMElement();
  });

  it('says that the DFX account is linked', () => {
    show('active');
    expect(screen.getByText(DFX_LINK_ACTIVE)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('names a link being removed without offering a new one', () => {
    show('revoking');
    expect(screen.getByRole('status')).toHaveTextContent(DFX_LINK_NOTICES.revoking);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it.each(['none', 'revoked', 'refused'] as const)('offers the grant with what it grants (%s)', (state) => {
    show(state);
    expect(screen.getByRole('status')).toHaveTextContent(DFX_LINK_NOTICES[state]);
    expect(screen.getByText(DFX_LINK_GRANT)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: DFX_LINK_ACTION })).toBeEnabled();
  });

  it('offers no grant without the link call of the package or without the keys of the wallet', () => {
    const view = show('none', client({ saveDfxLink: undefined }));
    expect(screen.getByRole('status')).toHaveTextContent(DFX_LINK_NOTICES.none);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    view.unmount();

    setOpenPasskey({ token: WALLET_TOKEN, bitcoinNetwork: 'mainnet' });
    show('none');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('signs in to DFX, hands only the credential to wallet-api and reports the new state', async () => {
    const api = client();
    show('none', api);

    await clickLink();

    expect(mockGrantHistory).toHaveBeenCalledWith(keys);
    expect(api.saveDfxLink).toHaveBeenCalledTimes(1);
    expect(api.saveDfxLink).toHaveBeenCalledWith({ credential: CREDENTIAL });
    expect(onLinked).toHaveBeenCalledWith('active');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('sends no seed, key, password or wallet session to wallet-api', async () => {
    const api = client();
    show('refused', api);

    await clickLink();

    const sent = JSON.stringify((api.saveDfxLink as jest.Mock).mock.calls);
    expect(Object.keys((api.saveDfxLink as jest.Mock).mock.calls[0][0])).toEqual(['credential']);
    for (const secret of [SEED, PRIVATE_KEY, PASSWORD, WALLET_TOKEN, 'mnemonic', 'xprv']) {
      expect(sent).not.toContain(secret);
    }
  });

  it('shows the busy state and takes no second click while the link runs', async () => {
    const grant = deferred<string>();
    mockGrantHistory.mockReturnValueOnce(grant.promise);
    const api = client();
    show('none', api);

    await clickLink();
    const busy = screen.getByRole('button', { name: DFX_LINK_BUSY });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('aria-busy', 'true');
    await act(async () => fireEvent.click(busy));
    expect(mockGrantHistory).toHaveBeenCalledTimes(1);

    await act(async () => grant.resolve(CREDENTIAL));
    expect(api.saveDfxLink).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: DFX_LINK_ACTION })).toBeEnabled();
  });

  it('says that the link failed when the DFX login or the credential fails, and nothing reaches wallet-api', async () => {
    mockGrantHistory.mockRejectedValueOnce(new Error('Signature rejected'));
    const api = client();
    show('none', api);

    await clickLink();

    expect(screen.getByRole('alert')).toHaveTextContent(DFX_LINK_FAILED);
    expect(api.saveDfxLink).not.toHaveBeenCalled();
    expect(onLinked).not.toHaveBeenCalled();

    // A new try clears the failure and links.
    await clickLink();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onLinked).toHaveBeenCalledWith('active');
  });

  it.each([
    ['DfxCredentialInvalid', { statusCode: 400, code: 'DfxCredentialInvalid' }],
    ['DfxLinkNotConfigured', { statusCode: 503, code: 'DfxLinkNotConfigured' }],
    ['a network failure', new Error('down')],
    ['an empty failure', null],
  ])('says that the link failed when wallet-api refuses it (%s)', async (_name, error) => {
    show('none', client({ saveDfxLink: jest.fn().mockRejectedValue(error) }));

    await clickLink();

    expect(screen.getByRole('alert')).toHaveTextContent(DFX_LINK_FAILED);
    expect(onLinked).not.toHaveBeenCalled();
  });

  it('counts a link that is already active as linked', async () => {
    show('none', client({ saveDfxLink: jest.fn().mockRejectedValue({ statusCode: 409, code: 'DfxLinkActive' }) }));

    await clickLink();

    expect(onLinked).toHaveBeenCalledWith('active');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('starts nothing when the wallet was closed before the click', async () => {
    show('none');
    setOpenPasskey(undefined);

    await clickLink();

    expect(mockGrantHistory).not.toHaveBeenCalled();
  });
});
