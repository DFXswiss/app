// Waystone in the one receive flow of every network (switch walletExpertMode): WaystoneDepositSource of
// passkey-waystone.tsx hands over the same wallet the section opens (its registration, its grant, the shared mode) as a
// deposit: the address once Waystone is ready, loading, a refusal with Try again, and unavailable where the wallet
// offers no Waystone or Waystone stopped. The section's own behaviour is tested in passkey-waystone.test.tsx.
const mockAllowed = jest.fn();
const mockOpen = jest.fn();
const mockFeature = jest.fn();

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));
jest.mock('../util/waystone-wallet', () => ({
  ...jest.requireActual('../util/waystone-wallet'),
  waystoneEnvironmentAllowed: () => mockAllowed(),
  openWaystoneWallet: () => mockOpen(),
}));
jest.mock('../components/home/wallet/passkey-wallet-features', () => ({
  useWalletFeature: () => mockFeature(),
  loadedWalletConfig: () => ({ families: {}, features: { waystoneRegtest: true } }),
  refreshWalletFeatures: async () => undefined,
}));
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    waystoneConfirmation: () => async () => undefined,
    waystoneConfirmationRejected: async () => undefined,
  }),
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import PasskeyWaystone, {
  WaystoneDepositSource,
  type WaystoneDeposit,
} from '../components/home/wallet/passkey-waystone';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import { setWaystoneReady } from '../components/home/wallet/passkey-waystone-entry';

const OWN = 'bcrt1zqpzry9x8gf2tvdw0s3jn54khce6mua7l';
const SESSION = {
  token: 'token-1',
  credentialId: 'cred',
  bitcoinNetwork: 'mainnet',
  keys: { wiped: false },
} as unknown as OpenPasskey;

const ok = <T,>(value: T) => ({ kind: 'ok' as const, value });
const account = (mode = 'shared') => ({
  address: OWN,
  utxos: [],
  payments: [],
  node: { status: 'ok', height: 1 },
  explorerUrl: 'https://waystone.info/',
  mode,
});

function wallet(patch: Record<string, jest.Mock> = {}) {
  return {
    ownAddress: OWN,
    address: jest.fn().mockResolvedValue(ok({ address: OWN, scriptPubKey: '5220', keyType: 't', welcomeGrant: null })),
    account: jest.fn().mockResolvedValue(ok(account())),
    send: jest.fn(),
    dispose: jest.fn(),
    ...patch,
  };
}

let shown: WaystoneDeposit[] = [];
function renderDeposit() {
  shown = [];
  return render(
    <WaystoneDepositSource open={SESSION} walletApi={{}}>
      {(deposit) => {
        shown.push(deposit);
        return <p data-testid="deposit">{deposit.status}</p>;
      }}
    </WaystoneDepositSource>,
  );
}

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

beforeEach(() => {
  mockAllowed.mockReturnValue(true);
  mockFeature.mockReturnValue(true);
  mockOpen.mockReset();
});
afterEach(() => {
  act(() => setWaystoneReady(undefined));
});

describe('WaystoneDepositSource', () => {
  it('is unavailable and opens nothing outside the environment that offers Waystone', () => {
    mockAllowed.mockReturnValue(false);
    renderDeposit();
    expect(screen.getByTestId('deposit')).toHaveTextContent('unavailable');
    expect(mockOpen).not.toHaveBeenCalled();
  });

  it('loads, registers the same address and hands it over once Waystone is ready in the shared mode', async () => {
    const target = wallet();
    mockOpen.mockReturnValue({ kind: 'open', wallet: target });
    renderDeposit();
    expect(shown[0]).toEqual({ status: 'loading' });
    await flush();
    expect(target.address).toHaveBeenCalledTimes(1);
    expect(shown[shown.length - 1]).toEqual({ status: 'ready', address: OWN });
  });

  it('is unavailable while wallet-api has its switch off or the package opens no wallet', async () => {
    mockFeature.mockReturnValue(false);
    const view = renderDeposit();
    await flush();
    expect(shown[shown.length - 1]).toEqual({ status: 'unavailable' });
    view.unmount();
    mockFeature.mockReturnValue(true);
    mockOpen.mockReturnValue({ kind: 'unavailable', reason: 'package' });
    renderDeposit();
    await flush();
    expect(shown[shown.length - 1]).toEqual({ status: 'unavailable' });
  });

  it('is unavailable in another mode than shared', async () => {
    mockOpen.mockReturnValue({
      kind: 'open',
      wallet: wallet({ account: jest.fn().mockResolvedValue(ok(account('isolated'))) }),
    });
    renderDeposit();
    await flush();
    expect(shown[shown.length - 1]).toEqual({ status: 'unavailable' });
  });

  it('says why Waystone stopped', async () => {
    mockOpen.mockReturnValue({
      kind: 'open',
      wallet: wallet({
        address: jest.fn().mockResolvedValue({ kind: 'error', code: 'waystone-stable-address-locked' }),
      }),
    });
    renderDeposit();
    await flush();
    const last = shown[shown.length - 1];
    expect(last.status).toBe('unavailable');
    expect(last.status === 'unavailable' && last.text).toEqual(expect.any(String));
  });

  it('hands over a refusal with Try again, which starts again and ends ready', async () => {
    const accountRead = jest
      .fn()
      .mockResolvedValueOnce({ kind: 'error', code: 'waystone-request-failed' })
      .mockResolvedValue(ok(account()));
    mockOpen.mockReturnValue({ kind: 'open', wallet: wallet({ account: accountRead }) });
    renderDeposit();
    await flush();
    const failed = shown[shown.length - 1];
    expect(failed.status).toBe('error');
    await act(async () => {
      if (failed.status === 'error') failed.retry();
    });
    await flush();
    expect(shown[shown.length - 1]).toEqual({ status: 'ready', address: OWN });
  });
});

describe('the Waystone section of Testnet', () => {
  it('shows its fallback where the wallet offers no Waystone and where the section hides', async () => {
    mockAllowed.mockReturnValue(false);
    const view = render(<PasskeyWaystone open={SESSION} walletApi={{}} fallback={<p>Waystone is not available</p>} />);
    expect(screen.getByText('Waystone is not available')).toBeInTheDocument();
    view.unmount();
    mockAllowed.mockReturnValue(true);
    mockFeature.mockReturnValue(false);
    render(<PasskeyWaystone open={SESSION} walletApi={{}} fallback={<p>Waystone is not available</p>} />);
    await flush();
    expect(screen.getByText('Waystone is not available')).toBeInTheDocument();
  });

  it('shows nothing where it offers no Waystone and has no fallback', () => {
    mockAllowed.mockReturnValue(false);
    const { container } = render(<PasskeyWaystone open={SESSION} walletApi={{}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('opens Receive and Send of the wallet pages instead of its own sheets', async () => {
    mockOpen.mockReturnValue({ kind: 'open', wallet: wallet() });
    const onAction = jest.fn();
    render(<PasskeyWaystone open={SESSION} walletApi={{}} onAction={onAction} />);
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Receive' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onAction.mock.calls).toEqual([['receive'], ['send']]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
