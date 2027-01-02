// The one Receive flow and the one Send of every network (switch walletExpertMode,
// passkey-network-receive.tsx): the exact choices of each mode, the same deposit view, steps and states for all five
// networks, the QR code that decodes to exactly what Copy and Share hand over (for a Lightning address its https payment
// link), the unavailable state, Try again, and late
// answers after the mode changed. Waystone's own wallet is tested in passkey-waystone-deposit.test.tsx; here it is the
// deposit the Waystone source hands over.
const mockWaystoneDeposit = jest.fn();
const mockWaystoneSheet = jest.fn();
const mockGetConfig = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  ...jest.requireActual('@dfx.swiss/react'),
  useWalletApi: () => ({ getConfig: mockGetConfig }),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
  }),
}));
jest.mock('../components/home/wallet/passkey-waystone', () => ({
  WaystoneDepositSource: ({ children }: { children: (deposit: unknown) => JSX.Element }) =>
    children(mockWaystoneDeposit()),
  // The steps of a Waystone payment on the Send page itself (no sheet over it); `unavailable` is the page's own state.
  WaystoneSendPanel: (props: { onDone: () => void; unavailable: (state: unknown) => JSX.Element }) => {
    mockWaystoneSheet(props);
    const state = mockWaystoneSendState();
    if (state) return props.unavailable(state);
    return (
      <div data-testid="waystone-send-inline-stub">
        <button type="button" onClick={props.onDone}>
          Done on Waystone
        </button>
      </div>
    );
  },
}));
const mockWaystoneSendState = jest.fn();

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import jsQR from 'jsqr';
import { RECEIVE_PENDING } from '../components/home/wallet/passkey-bitcoin';
import { passkeyMessage } from '../components/home/wallet/passkey-host';
import {
  LIGHTNING_ADDRESS_FAILED,
  LIGHTNING_ADDRESS_PENDING,
} from '../components/home/wallet/passkey-lightning-address';
import {
  modeLoaded,
  modeLoading,
  resetModeState,
  type WalletNetwork,
} from '../components/home/wallet/passkey-network-mode';
import {
  ADDRESS_LOADING,
  CHOOSE_RECEIVE,
  LIGHTNING_READ_FAILED,
  modeLabel,
  networkLabel,
  PasskeyMainnetOnly,
  PasskeyNetworkReceive,
  PasskeyNetworkSend,
  pageStart,
  TESTNET_NOTICE,
  WAYSTONE_DRAFTS_NOTICE,
  type NetworkSources,
} from '../components/home/wallet/passkey-network-receive';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import { SendPageStepContext } from '../components/home/wallet/passkey-wallet-page';
import * as featureFlagsModule from '../config/feature-flags';
import { FeatureFlags } from '../config/feature-flags';
import { Lnurl } from '../util/lnurl';

const configuredFlags = { ...FeatureFlags };
const writeText = jest.fn();
let share: jest.Mock | undefined;

beforeEach(() => {
  FeatureFlags.walletExpertMode = true;
  mockGetConfig
    .mockReset()
    .mockResolvedValue({ families: { evm: false }, networks: { Bitcoin: true, Waystone: true } });
  resetModeState();
  mockWaystoneSendState.mockReset();
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  share = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'share', { configurable: true, value: share });
  mockWaystoneDeposit.mockReset().mockReturnValue({ status: 'ready', address: WAYSTONE });
  mockWaystoneSheet.mockReset();
});
afterAll(() => {
  Object.assign(FeatureFlags, configuredFlags);
  Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
});

const BITCOIN = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const SPARK = 'spark1pgssyuuuhnrrdjswal5c3s3rafw9w3y5dd4cjy3duxlf7hjzkp0rqx6dj6mrhu';
// What wallet-api's Lightning receive of the Spark family shows (passkey-spark-receive.tsx), as the desk hands it.
const SPARK_VIEW = 'Lightning receive of wallet-api';
const LIGHTNING = 'satoshi@dfx.swiss';
const MUTINYNET = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx';
const WAYSTONE = 'bcrt1zqpzry9x8gf2tvdw0s3jn54khce6mua7lqpzry9x8gf2tvdw0s3jn54kh';
const SESSION = { token: 'token-1', credentialId: 'c', bitcoinNetwork: 'mainnet' } as unknown as OpenPasskey;

// Every network of each mode, as a wallet-api that offers all of them names them (a case passes its own list).
const OFFERED = {
  mainnet: ['bitcoin', 'spark', 'lightning'],
  testnet: ['mutinynet', 'waystone'],
} as const satisfies Record<string, readonly WalletNetwork[]>;

function sources(patch: Partial<NetworkSources> = {}): NetworkSources {
  return {
    bitcoinLabel: 'Bitcoin Onchain',
    bitcoin: { read: () => BITCOIN, receiveIndex: 0, reading: false },
    spark: { view: <p data-testid="spark-receive-view">{SPARK_VIEW}</p> },
    lightning: async () => ({ status: 'registered', address: LIGHTNING }),
    mutinynet: async () => ({ address: MUTINYNET, balanceSats: 0 }),
    waystone: { open: SESSION, walletApi: {} },
    ...patch,
  };
}

// The text the rendered QR code holds: react-qr-code draws each dark module as `M x y l 1 0 0 1 -1 0 Z` in a view box of
// one unit per module; the test paints those modules with a quiet zone into an RGBA image and lets jsQR read it.
function decodeQr(card: HTMLElement): string | undefined {
  const svg = card.querySelector('svg') as SVGSVGElement;
  const size = Number(svg.getAttribute('viewBox')?.split(' ')[2]);
  const paths = svg.querySelectorAll('path');
  const dark = paths[paths.length - 1].getAttribute('d') ?? '';
  const scale = 6;
  const quiet = 4;
  const side = (size + 2 * quiet) * scale;
  const pixels = new Uint8ClampedArray(side * side * 4).fill(255);
  for (const match of dark.matchAll(/M (\d+) (\d+)/g)) {
    const [x, y] = [Number(match[1]), Number(match[2])];
    for (let dy = 0; dy < scale; dy++) {
      for (let dx = 0; dx < scale; dx++) {
        const offset = (((y + quiet) * scale + dy) * side + (x + quiet) * scale + dx) * 4;
        pixels[offset] = 0;
        pixels[offset + 1] = 0;
        pixels[offset + 2] = 0;
      }
    }
  }
  return jsQR(pixels, side, side)?.data;
}

function choice(): HTMLElement {
  return screen.getByRole('group', { name: 'Network' });
}

async function choose(network: string): Promise<void> {
  await act(async () => {
    fireEvent.click(within(choice()).getByRole('button', { name: network }));
  });
}

async function renderReceive(
  mode: 'mainnet' | 'testnet',
  patch: Partial<NetworkSources> = {},
  props: Partial<Parameters<typeof PasskeyNetworkReceive>[0]> = {},
) {
  const onBuy = jest.fn();
  const view = render(
    <main>
      <PasskeyNetworkReceive
        mode={mode}
        networks={OFFERED[mode]}
        sources={sources(patch)}
        onBuy={onBuy}
        onDone={jest.fn()}
        {...props}
      />
    </main>,
  );
  await act(async () => undefined);
  return { ...view, onBuy };
}

// One receive flow: the number of steps from the page to the copied address, the same for every network.
async function receiveFlow(mode: 'mainnet' | 'testnet', label: string, expected: string, expectedQr = expected) {
  const steps: string[] = [];
  await renderReceive(mode);
  steps.push('choice');
  await choose(label);
  steps.push('deposit');
  const card = screen.getByTestId('passkey-receive-card');
  const address = screen.getByTestId('passkey-receive-address');
  expect(screen.getByTestId('passkey-deposit-network')).toHaveTextContent(label);
  expect(address).toHaveAttribute('aria-label', expected);
  expect(address.textContent).toBe(expected);
  expect(decodeQr(card)).toBe(expectedQr);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
  });
  steps.push('copy');
  expect(writeText).toHaveBeenLastCalledWith(expected);
  expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
  });
  expect(share).toHaveBeenLastCalledWith({ text: expected });
  return steps;
}

describe('PasskeyNetworkReceive', () => {
  it('offers exactly the three networks of Mainnet and the two of Testnet, as equal choices, none chosen', async () => {
    const { unmount } = await renderReceive('mainnet');
    expect(
      within(choice())
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Bitcoin Onchain', 'Spark', 'Lightning']);
    for (const button of within(choice()).getAllByRole('button')) {
      expect(button).toHaveAttribute('aria-pressed', 'false');
    }
    expect(screen.getByTestId('passkey-network-hint')).toHaveTextContent(CHOOSE_RECEIVE);
    expect(screen.queryByTestId('passkey-receive-card')).toBeNull();
    unmount();
    await renderReceive('testnet');
    expect(
      within(choice())
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Bitcoin Testnet (Mutinynet)', 'Waystone']);
    expect(screen.queryByText(/regtest/i)).toBeNull();
  });

  it.each([
    ['mainnet', 'Bitcoin Onchain', BITCOIN],
    ['testnet', 'Bitcoin Testnet (Mutinynet)', MUTINYNET],
    ['testnet', 'Waystone', WAYSTONE],
  ] as const)(
    'receives on %s %s with the same steps: the QR code decodes to the address that Copy and Share hand over',
    async (mode, label, expected) => {
      expect(await receiveFlow(mode, label, expected)).toEqual(['choice', 'deposit', 'copy']);
    },
  );

  it('receives on Lightning with the same steps: the QR code decodes to the https payment link of the address', async () => {
    const link = Lnurl.addressToPaymentLink(LIGHTNING);
    expect(await receiveFlow('mainnet', 'Lightning', LIGHTNING, link)).toEqual(['choice', 'deposit', 'copy']);
    const qr = new URL(link);
    expect(qr.pathname).toBe('/pl');
    expect(Lnurl.decode(qr.searchParams.get('lightning') as string)).toBe(
      'https://dfx.swiss/.well-known/lnurlp/satoshi',
    );
  });

  it("shows wallet-api's Lightning receive under Spark, never an address the device derives", async () => {
    await renderReceive('mainnet');
    await choose('Spark');
    expect(screen.getByTestId('passkey-network-spark')).toHaveTextContent(SPARK_VIEW);
    expect(screen.queryByTestId('passkey-receive-card')).toBeNull();
    expect(screen.queryByText(SPARK)).toBeNull();
  });

  it('shows a Lightning address whole and an address in groups of four', async () => {
    await renderReceive('mainnet');
    await choose('Lightning');
    expect(screen.getByTestId('passkey-receive-address')).toHaveClass('passkey-receive-lightning');
    await choose('Bitcoin Onchain');
    const address = screen.getByTestId('passkey-receive-address');
    expect(address).not.toHaveClass('passkey-receive-lightning');
    expect(address.querySelectorAll('span')[0]).toHaveTextContent('bc1q');
  });

  it('starts another network without the address and the copy feedback of the one before', async () => {
    await renderReceive('mainnet');
    await choose('Lightning');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    });
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    await choose('Bitcoin Onchain');
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', BITCOIN);
    // Choosing the network that is shown changes nothing.
    await choose('Bitcoin Onchain');
    expect(within(choice()).getByRole('button', { name: 'Bitcoin Onchain' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('offers Bank purchase on Mainnet only once the address shows, never on Testnet', async () => {
    const first = await renderReceive('mainnet', {}, { buyDisabled: false });
    expect(screen.queryByRole('button', { name: 'Bank purchase' })).toBeNull();
    await choose('Bitcoin Onchain');
    fireEvent.click(screen.getByRole('button', { name: 'Bank purchase' }));
    expect(first.onBuy).toHaveBeenCalledTimes(1);
    first.unmount();
    const second = await renderReceive('mainnet', {}, { buyDisabled: true });
    await choose('Lightning');
    expect(screen.getByRole('button', { name: 'Bank purchase' })).toBeDisabled();
    second.unmount();
    await renderReceive('testnet', {}, { dfxUnreachable: true });
    await choose('Waystone');
    expect(screen.queryByRole('button', { name: 'Bank purchase' })).toBeNull();
    expect(screen.queryByTestId('passkey-receive-dfx')).toBeNull();
  });

  it('says that DFX could not be reached on Mainnet', async () => {
    await renderReceive('mainnet', {}, { dfxUnreachable: true });
    await choose('Lightning');
    expect(screen.getByTestId('passkey-receive-dfx')).toBeInTheDocument();
  });

  it('says once on Testnet that test coins have no value, and nothing of it on Mainnet', async () => {
    const { unmount } = await renderReceive('testnet');
    expect(screen.getAllByTestId('passkey-testnet-notice')).toHaveLength(1);
    await choose('Waystone');
    expect(screen.getAllByTestId('passkey-testnet-notice')).toHaveLength(1);
    expect(screen.getByTestId('passkey-testnet-notice')).toHaveTextContent(TESTNET_NOTICE);
    unmount();
    await renderReceive('mainnet');
    await choose('Lightning');
    expect(screen.queryByTestId('passkey-testnet-notice')).toBeNull();
  });

  it('says that the Waystone rules are drafts and not active Bitcoin consensus, where Waystone is offered', async () => {
    const { unmount } = await renderReceive('testnet');
    expect(screen.getByTestId('passkey-testnet-notice').textContent).toBe(
      `${TESTNET_NOTICE} ${WAYSTONE_DRAFTS_NOTICE}`,
    );
    unmount();
    await renderReceive('testnet', {}, { networks: ['mutinynet'] });
    expect(screen.getByTestId('passkey-testnet-notice').textContent).toBe(TESTNET_NOTICE);
  });

  it('opens a network named by the link at once', async () => {
    await renderReceive('testnet', {}, { linked: 'waystone' });
    expect(within(choice()).getByRole('button', { name: 'Waystone' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', WAYSTONE);
  });

  it.each([
    ['mainnet', 'Bitcoin Onchain', { bitcoin: undefined }],
    ['mainnet', 'Spark', { spark: undefined }],
    ['mainnet', 'Lightning', { lightning: undefined }],
    ['testnet', 'Bitcoin Testnet (Mutinynet)', { mutinynet: undefined }],
    ['testnet', 'Bitcoin Testnet (Mutinynet)', { mutinynet: async () => undefined }],
  ] as const)(
    'shows %s %s that the wallet cannot offer as unavailable, never another network',
    async (mode, label, patch) => {
      await renderReceive(mode, patch as Partial<NetworkSources>);
      await choose(label);
      expect(screen.getByTestId('passkey-deposit-unavailable')).toHaveTextContent(
        `${label} is not available for this wallet right now.`,
      );
      expect(screen.queryByTestId('passkey-receive-card')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull();
    },
  );

  it('shows the same states for Mutinynet: loading, failed with Try again, then its address', async () => {
    let answer: (value: { address: string; balanceSats: number } | undefined) => void = () => undefined;
    const mutinynet = jest
      .fn()
      .mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      )
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ address: MUTINYNET, balanceSats: 0 });
    await renderReceive('testnet', { mutinynet });
    await choose('Bitcoin Testnet (Mutinynet)');
    expect(screen.getByTestId('passkey-deposit-loading')).toBeInTheDocument();
    await act(async () => answer({ address: MUTINYNET, balanceSats: 0 }));
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', MUTINYNET);
    // Chosen again: read again, and this time it fails.
    await choose('Waystone');
    await choose('Bitcoin Testnet (Mutinynet)');
    expect(screen.getByRole('alert')).toHaveTextContent('Your Bitcoin Testnet address could not be loaded.');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', MUTINYNET);
    expect(mutinynet).toHaveBeenCalledTimes(3);
    // Testnet has no Bank purchase.
    expect(screen.queryByRole('button', { name: 'Bank purchase' })).toBeNull();
  });

  it('drops a Mutinynet answer or failure that arrives after its deposit view was left', async () => {
    let answer: (value: { address: string; balanceSats: number } | undefined) => void = () => undefined;
    let fail: (reason: Error) => void = () => undefined;
    const mutinynet = jest
      .fn()
      .mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      )
      .mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
      )
      .mockResolvedValue({ address: MUTINYNET, balanceSats: 0 });
    mockWaystoneDeposit.mockReturnValue({ status: 'loading' });
    await renderReceive('testnet', { mutinynet });
    // Left while its read runs; the answer that comes later changes nothing.
    await choose('Bitcoin Testnet (Mutinynet)');
    await choose('Waystone');
    await act(async () => answer({ address: 'tb1qlateanswer', balanceSats: 0 }));
    expect(screen.queryByLabelText('tb1qlateanswer')).toBeNull();
    // Left again; the failure that comes later shows nothing either.
    await choose('Bitcoin Testnet (Mutinynet)');
    await choose('Waystone');
    await act(async () => fail(new Error('offline')));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('passkey-deposit-loading')).toHaveTextContent(ADDRESS_LOADING);
    // Chosen once more: its own read.
    await choose('Bitcoin Testnet (Mutinynet)');
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', MUTINYNET);
    expect(mutinynet).toHaveBeenCalledTimes(3);
  });

  it('shows the same states for Waystone: loading, unavailable with its reason, failed with Try again', async () => {
    const retry = jest.fn();
    mockWaystoneDeposit.mockReturnValue({ status: 'loading' });
    const { rerender } = await renderReceive('testnet', {}, { linked: 'waystone' });
    expect(screen.getByTestId('passkey-deposit-loading')).toHaveTextContent(ADDRESS_LOADING);
    mockWaystoneDeposit.mockReturnValue({ status: 'unavailable', text: 'Waystone stopped.' });
    rerender(
      <main>
        <PasskeyNetworkReceive
          mode="testnet"
          networks={OFFERED.testnet}
          sources={sources()}
          onBuy={jest.fn()}
          onDone={jest.fn()}
          linked="waystone"
        />
      </main>,
    );
    expect(screen.getByTestId('passkey-deposit-unavailable')).toHaveTextContent('Waystone stopped.');
    mockWaystoneDeposit.mockReturnValue({ status: 'error', text: 'The node did not answer.', retry });
    rerender(
      <main>
        <PasskeyNetworkReceive
          mode="testnet"
          networks={OFFERED.testnet}
          sources={sources()}
          onBuy={jest.fn()}
          onDone={jest.fn()}
          linked="waystone"
        />
      </main>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('The node did not answer.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('loads the Bitcoin address until wallet-api names the receive index, then shows it', async () => {
    const chain: { index?: number } = {};
    const read = () => {
      if (chain.index === undefined) throw new Error(RECEIVE_PENDING);
      return `${BITCOIN}${chain.index}`;
    };
    const { rerender } = await renderReceive(
      'mainnet',
      { bitcoin: { read, receiveIndex: undefined, reading: true } },
      { linked: 'bitcoin' },
    );
    expect(screen.getByTestId('passkey-deposit-loading')).toBeInTheDocument();
    chain.index = 3;
    rerender(
      <main>
        <PasskeyNetworkReceive
          mode="mainnet"
          networks={OFFERED.mainnet}
          sources={sources({ bitcoin: { read, receiveIndex: 3, reading: false } })}
          onBuy={jest.fn()}
          onDone={jest.fn()}
          linked="bitcoin"
        />
      </main>,
    );
    await act(async () => undefined);
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', `${BITCOIN}3`);
  });

  it('after an account read that named no receive index: says the address is not known yet, no address, recovers on new data', async () => {
    const chain: { index?: number } = {};
    const read = () => {
      if (chain.index === undefined) throw new Error(RECEIVE_PENDING);
      return `${BITCOIN}${chain.index}`;
    };
    const page = (bitcoin: NetworkSources['bitcoin']) => (
      <main>
        <PasskeyNetworkReceive
          mode="mainnet"
          networks={OFFERED.mainnet}
          sources={sources({ bitcoin })}
          onBuy={jest.fn()}
          onDone={jest.fn()}
          linked="bitcoin"
        />
      </main>
    );
    const { rerender } = await renderReceive(
      'mainnet',
      { bitcoin: { read, receiveIndex: undefined, reading: false } },
      { linked: 'bitcoin' },
    );
    // The read ended without an index (for example refused with AccountRateLimited): the sentence, no loading, no address.
    expect(screen.getByRole('alert')).toHaveTextContent(RECEIVE_PENDING);
    expect(screen.queryByTestId('passkey-deposit-loading')).toBeNull();
    expect(screen.queryByTestId('passkey-receive-address')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    // A new read starts: loading again while it runs.
    rerender(page({ read, receiveIndex: undefined, reading: true }));
    await act(async () => undefined);
    expect(screen.getByTestId('passkey-deposit-loading')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    // It names an index: the address shows.
    chain.index = 5;
    rerender(page({ read, receiveIndex: 5, reading: false }));
    await act(async () => undefined);
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', `${BITCOIN}5`);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Lightning without the network Spark: the invoice of the Spark session, with or without the Lightning address', async () => {
    const invoice = <p data-testid="lightning-invoice-view">invoice of wallet-api</p>;
    const view = await renderReceive('mainnet', { invoice }, { linked: 'lightning' });
    expect(screen.getByTestId('passkey-network-lightning-invoice')).toContainElement(
      screen.getByTestId('lightning-invoice-view'),
    );
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', LIGHTNING);
    view.unmount();
    // No Lightning address (its feature off): the invoice alone, no unavailable note of the address.
    await renderReceive('mainnet', { invoice, lightning: undefined }, { linked: 'lightning' });
    expect(screen.getByTestId('lightning-invoice-view')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-receive-card')).toBeNull();
    expect(screen.queryByTestId('passkey-deposit-unavailable')).toBeNull();
  });

  it('says why an address could not be derived and reads it again on Try again', async () => {
    let fail = true;
    const read = () => {
      if (fail) throw new Error('The wallet is locked.');
      return BITCOIN;
    };
    await renderReceive('mainnet', { bitcoin: { read, receiveIndex: 0, reading: false } }, { linked: 'bitcoin' });
    expect(screen.getByRole('alert')).toHaveTextContent(passkeyMessage(new Error('The wallet is locked.')));
    fail = false;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', BITCOIN);
  });

  it.each([
    [{ status: 'pending' }, LIGHTNING_ADDRESS_PENDING],
    [{ status: 'failed', errorCode: 'x' }, LIGHTNING_ADDRESS_FAILED],
    [{ status: 'off' }, undefined],
  ] as const)('shows a Lightning address that is %j as unavailable', async (answer, detail) => {
    await renderReceive('mainnet', { lightning: async () => answer }, { linked: 'lightning' });
    const note = screen.getByTestId('passkey-deposit-unavailable');
    expect(note).toHaveTextContent('Lightning is not available for this wallet right now.');
    if (detail) expect(note).toHaveTextContent(detail);
    else expect(note.querySelector('p')).toBeNull();
  });

  it('reads the Lightning address again on Try again after a failed read', async () => {
    const lightning = jest
      .fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce({ status: 'registered', address: LIGHTNING });
    await renderReceive('mainnet', { lightning }, { linked: 'lightning' });
    expect(screen.getByRole('alert')).toHaveTextContent(LIGHTNING_READ_FAILED);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(lightning).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', LIGHTNING);
  });

  it('drops a Lightning answer that arrives after the mode changed or the view was left', async () => {
    let answer: (value: unknown) => void = () => undefined;
    let refuse: (reason: unknown) => void = () => undefined;
    const lightning = jest.fn(
      () =>
        new Promise((resolve, reject) => {
          answer = resolve;
          refuse = reject;
        }),
    ) as unknown as NetworkSources['lightning'];
    modeLoading('token-1');
    modeLoaded('token-1', { expertMode: false, networkMode: 'mainnet' });
    await renderReceive('mainnet', { lightning }, { linked: 'lightning' });
    // The mode changes while the read runs: its answer must not show.
    act(() => modeLoaded('token-1', { expertMode: true, networkMode: 'testnet' }));
    await act(async () => answer({ status: 'registered', address: LIGHTNING }));
    expect(screen.queryByTestId('passkey-receive-card')).toBeNull();
    expect(screen.getByTestId('passkey-deposit-loading')).toBeInTheDocument();
    await act(async () => refuse(new Error('late')));
    expect(screen.queryByRole('alert')).toBeNull();
    // Leaving the view drops its answer as well.
    await choose('Bitcoin Onchain');
    await act(async () => answer({ status: 'registered', address: LIGHTNING }));
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', BITCOIN);
  });

  it('drops a Lightning answer once the view was left', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const lightning = (() => new Promise((resolve) => (answer = resolve))) as NetworkSources['lightning'];
    await renderReceive('mainnet', { lightning }, { linked: 'lightning' });
    await choose('Bitcoin Onchain');
    await act(async () => answer({ status: 'registered', address: LIGHTNING }));
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', BITCOIN);
  });

  it('drops a failed Lightning read once the view was left', async () => {
    let refuse: (reason: unknown) => void = () => undefined;
    const lightning = (() => new Promise((_resolve, reject) => (refuse = reject))) as NetworkSources['lightning'];
    await renderReceive('mainnet', { lightning }, { linked: 'lightning' });
    await choose('Bitcoin Onchain');
    await act(async () => refuse(new Error('late')));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  describe('with the EVM address', () => {
    const evm = <p data-testid="evm-view">The EVM view</p>;
    const names = () =>
      within(choice())
        .getAllByRole('button')
        .map((button) => button.textContent);

    it('offers it as one more choice of Mainnet, whose view names its network itself', async () => {
      await renderReceive('mainnet', { evm });
      expect(names()).toEqual(['Bitcoin Onchain', 'Spark', 'Lightning', 'EVM']);
      expect(screen.queryByTestId('evm-view')).toBeNull();
      await choose('EVM');
      expect(screen.getByTestId('evm-view')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-deposit-network')).toBeNull();
      expect(screen.queryByTestId('passkey-network-hint')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Bank purchase' })).toBeNull();
      await choose('Bitcoin Onchain');
      expect(screen.queryByTestId('evm-view')).toBeNull();
      expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', BITCOIN);
    });

    it('waits for the choice where one other network is offered beside it', async () => {
      await renderReceive('mainnet', { evm }, { networks: ['bitcoin'] });
      expect(names()).toEqual(['Bitcoin Onchain', 'EVM']);
      expect(screen.getByTestId('passkey-network-hint')).toHaveTextContent(CHOOSE_RECEIVE);
      expect(screen.queryByTestId('passkey-receive-card')).toBeNull();
    });

    it('opens it at once, without a choice, where wallet-api offers no other network', async () => {
      await renderReceive('mainnet', { evm }, { networks: [] });
      expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
      expect(screen.getByTestId('evm-view')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-no-network')).toBeNull();
    });

    it('opens the network a link names, or says that it is not available, never the EVM address in its place', async () => {
      const { unmount } = await renderReceive('mainnet', { evm }, { networks: ['bitcoin'], linked: 'bitcoin' });
      expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', BITCOIN);
      unmount();
      await renderReceive('mainnet', { evm }, { networks: [], linked: 'bitcoin' });
      expect(screen.getByTestId('passkey-link-unavailable')).toHaveTextContent('Bitcoin Onchain is not available');
      expect(screen.queryByTestId('evm-view')).toBeNull();
    });

    describe('that goes and comes back while the page is open', () => {
      const page = (withEvm: boolean, networks: readonly WalletNetwork[]) => (
        <main>
          <PasskeyNetworkReceive
            mode="mainnet"
            networks={networks}
            sources={sources(withEvm ? { evm } : {})}
            onBuy={jest.fn()}
            onDone={jest.fn()}
          />
        </main>
      );
      const update = (view: { rerender: (ui: JSX.Element) => void }, next: JSX.Element) =>
        act(async () => view.rerender(next));

      it('gives an open EVM view back to the choice', async () => {
        const view = await renderReceive('mainnet', { evm });
        await choose('EVM');
        await update(view, page(false, OFFERED.mainnet));
        expect(screen.queryByTestId('evm-view')).toBeNull();
        expect(names()).toEqual(['Bitcoin Onchain', 'Spark', 'Lightning']);
        expect(screen.getByTestId('passkey-network-hint')).toHaveTextContent(CHOOSE_RECEIVE);
      });

      it('leaves the open view of another network as it is', async () => {
        const view = await renderReceive('mainnet', { evm });
        await choose('Bitcoin Onchain');
        await update(view, page(false, OFFERED.mainnet));
        expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', BITCOIN);
        await update(view, page(true, OFFERED.mainnet));
        expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', BITCOIN);
      });

      it('opens it at once where it comes back as the only choice', async () => {
        const view = await renderReceive('mainnet', { evm }, { networks: [] });
        await update(view, page(false, []));
        expect(screen.queryByTestId('evm-view')).toBeNull();
        await update(view, page(true, []));
        expect(screen.getByTestId('evm-view')).toBeInTheDocument();
      });
    });

    it('offers nothing of it on Testnet', async () => {
      await renderReceive('testnet', { evm });
      expect(names()).toEqual(['Bitcoin Testnet (Mutinynet)', 'Waystone']);
    });
  });

  it('offers no Share where the browser cannot share', async () => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    await renderReceive('mainnet', {}, { linked: 'bitcoin' });
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
  });
});

describe('PasskeyNetworkSend', () => {
  function renderSend(mode: 'mainnet' | 'testnet', patch: Partial<NetworkSources> = {}) {
    return render(
      <PasskeyNetworkSend
        mode={mode}
        networks={OFFERED[mode]}
        sources={sources(patch)}
        bitcoin={<div data-testid="bitcoin-send-panel" />}
      />,
    );
  }

  it('shows Mainnet the one destination field without a network choice or a network name', () => {
    renderSend('mainnet');
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    expect(screen.queryByTestId('passkey-deposit-network')).toBeNull();
    expect(screen.getByTestId('bitcoin-send-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-send-unavailable')).toBeNull();
    expect(screen.queryByTestId('waystone-send-inline-stub')).toBeNull();
  });

  it('says that Bitcoin is unavailable where the wallet has no Bitcoin network of Mainnet', () => {
    renderSend('mainnet', { bitcoin: undefined });
    expect(screen.queryByTestId('bitcoin-send-panel')).toBeNull();
    expect(screen.getByTestId('passkey-send-unavailable')).toHaveTextContent(
      'Bitcoin Onchain is not available for this wallet right now.',
    );
  });

  it('shows Testnet Waystone at once, without a choice and without the Mainnet send panel', async () => {
    const onDone = jest.fn();
    render(
      <PasskeyNetworkSend
        mode="testnet"
        networks={OFFERED.testnet}
        sources={sources()}
        bitcoin={<div data-testid="bitcoin-send-panel" />}
        onDone={onDone}
      />,
    );
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    expect(screen.queryByTestId('bitcoin-send-panel')).toBeNull();
    expect(screen.getAllByTestId('passkey-testnet-notice')).toHaveLength(1);
    expect(screen.getByTestId('passkey-testnet-notice').textContent).toBe(
      `${TESTNET_NOTICE} ${WAYSTONE_DRAFTS_NOTICE}`,
    );
    expect(screen.getByTestId('passkey-deposit-network')).toHaveTextContent('Waystone');
    // No sheet over the page: the steps are the page's own.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('waystone-send-inline-stub')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Done on Waystone' }));
    });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('shows the Mainnet send panel while the payment is past its camera step, and no choice before either', () => {
    const step = (formShown: boolean) => ({
      report: jest.fn(),
      setBack: jest.fn(),
      name: jest.fn(),
      barHidden: false,
      formShown,
    });
    const view = render(
      <SendPageStepContext.Provider value={step(true)}>
        <PasskeyNetworkSend
          mode="mainnet"
          networks={OFFERED.mainnet}
          sources={sources()}
          bitcoin={<div data-testid="bitcoin-send-panel" />}
        />
      </SendPageStepContext.Provider>,
    );
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    expect(screen.getByTestId('bitcoin-send-panel')).toBeInTheDocument();
    view.rerender(
      <SendPageStepContext.Provider value={step(false)}>
        <PasskeyNetworkSend
          mode="mainnet"
          networks={OFFERED.mainnet}
          sources={sources()}
          bitcoin={<div data-testid="bitcoin-send-panel" />}
        />
      </SendPageStepContext.Provider>,
    );
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    expect(screen.getByTestId('bitcoin-send-panel')).toBeInTheDocument();
  });

  it('steps the notice of Testnet aside once Waystone is past its recipient, so its payment cannot be left', () => {
    const step = { report: jest.fn(), setBack: jest.fn(), name: jest.fn(), barHidden: false, formShown: true };
    render(
      <SendPageStepContext.Provider value={step}>
        <PasskeyNetworkSend mode="testnet" networks={OFFERED.testnet} sources={sources()} bitcoin={null} />
      </SendPageStepContext.Provider>,
    );
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    expect(screen.queryByTestId('passkey-testnet-notice')).toBeNull();
    expect(screen.getByTestId('waystone-send-inline-stub')).toBeInTheDocument();
  });

  it('gives the network name the distance to the top of the page bar once the result hides the bar', () => {
    const step = (barHidden: boolean) => ({
      report: jest.fn(),
      setBack: jest.fn(),
      name: jest.fn(),
      barHidden,
      formShown: true,
    });
    const view = render(
      <SendPageStepContext.Provider value={step(false)}>
        <PasskeyNetworkSend mode="testnet" networks={OFFERED.testnet} sources={sources()} bitcoin={null} />
      </SendPageStepContext.Provider>,
    );
    // Under the page bar (amount, review) the name keeps its place.
    expect(screen.getByTestId('passkey-deposit-network')).not.toHaveClass('pt-6');
    view.rerender(
      <SendPageStepContext.Provider value={step(true)}>
        <PasskeyNetworkSend mode="testnet" networks={OFFERED.testnet} sources={sources()} bitcoin={null} />
      </SendPageStepContext.Provider>,
    );
    // The result hides the bar: the name is the first line of the screen and does not sit flush at its top.
    expect(screen.getByTestId('passkey-deposit-network')).toHaveClass('pt-6');
    expect(screen.getByTestId('passkey-deposit-network')).toHaveTextContent('Waystone');
  });

  it('starts a new Waystone payment when one is done on a page without its own way back', async () => {
    renderSend('testnet');
    expect(mockWaystoneSheet).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Done on Waystone' }));
    });
    // A new panel: nothing of the payment before stays.
    expect(screen.getByTestId('waystone-send-inline-stub')).toBeInTheDocument();
    expect(mockWaystoneSheet).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
  });

  it('shows a Waystone that cannot send in the same unavailable state, with Try again while it can recover', async () => {
    const retry = jest.fn();
    mockWaystoneSendState.mockReturnValue({ status: 'error', text: 'The DFX server did not answer.', retry });
    const view = renderSend('testnet');
    expect(screen.getByTestId('passkey-send-error')).toHaveTextContent(
      'Waystone is not available for this wallet right now.',
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(retry).toHaveBeenCalledTimes(1);
    view.unmount();
    mockWaystoneSendState.mockReturnValue({ status: 'unavailable' });
    renderSend('testnet');
    expect(screen.getByTestId('passkey-send-unavailable')).toHaveTextContent(
      'Waystone is not available for this wallet right now.',
    );
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('insets every note of the Send page from both edges instead of stretching it past the right one', () => {
    const inset = (testId: string) => {
      const note = screen.getByTestId(testId);
      expect(note).toHaveClass('mx-4');
      expect(note).not.toHaveClass('w-full');
    };
    const bitcoin = renderSend('mainnet', { bitcoin: undefined });
    inset('passkey-send-unavailable');
    bitcoin.unmount();
    for (const [state, testId] of [
      [{ status: 'loading' }, 'passkey-send-loading'],
      [{ status: 'error', text: 'The DFX server did not answer.', retry: jest.fn() }, 'passkey-send-error'],
      [{ status: 'unavailable' }, 'passkey-send-unavailable'],
    ] as const) {
      mockWaystoneSendState.mockReturnValue(state);
      const view = renderSend('testnet');
      inset(testId);
      view.unmount();
    }
  });
});

describe('the networks wallet-api offers (`networks` of GET /v1/wallet/config)', () => {
  it("opens Receive on the one offered network's deposit view at once: no choice, no hint, Copy and Share", async () => {
    const mutinynet = jest.fn().mockResolvedValue({ address: MUTINYNET, balanceSats: 0 });
    const steps: string[] = [];
    // DEV: Waystone alone on Testnet.
    await renderReceive('testnet', { mutinynet }, { networks: ['waystone'] });
    steps.push('deposit');
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    expect(screen.queryByTestId('passkey-network-hint')).toBeNull();
    expect(screen.getByTestId('passkey-receive-stage')).toHaveAttribute('data-network', 'waystone');
    expect(screen.getByTestId('passkey-deposit-network')).toHaveTextContent('Waystone');
    expect(screen.getAllByTestId('passkey-testnet-notice')).toHaveLength(1);
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', WAYSTONE);
    expect(decodeQr(screen.getByTestId('passkey-receive-card'))).toBe(WAYSTONE);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    });
    steps.push('copy');
    expect(writeText).toHaveBeenLastCalledWith(WAYSTONE);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    });
    expect(share).toHaveBeenLastCalledWith({ text: WAYSTONE });
    expect(steps).toEqual(['deposit', 'copy']);
    expect(mutinynet).not.toHaveBeenCalled();
    expect(screen.queryByText(/Mutinynet/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Bank purchase' })).toBeNull();
  });

  it('opens whichever network is the only one, never Waystone by default', async () => {
    const mutinynet = jest.fn().mockResolvedValue({ address: MUTINYNET, balanceSats: 0 });
    const first = await renderReceive('testnet', { mutinynet }, { networks: ['mutinynet'] });
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', MUTINYNET);
    expect(mockWaystoneDeposit).not.toHaveBeenCalled();
    first.unmount();
    // Lightning alone on Mainnet, without the network Spark.
    await renderReceive('mainnet', {}, { networks: ['lightning'] });
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', LIGHTNING);
  });

  it('says that no network is available where wallet-api offers none, and reads nothing', async () => {
    const mutinynet = jest.fn();
    const first = await renderReceive('testnet', { mutinynet }, { networks: [] });
    expect(screen.getByTestId('passkey-no-network')).toHaveTextContent(
      'No network is available for this wallet right now.',
    );
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    expect(screen.queryByTestId('passkey-receive-card')).toBeNull();
    expect(mutinynet).not.toHaveBeenCalled();
    expect(mockWaystoneDeposit).not.toHaveBeenCalled();
    // The same box as on Send (p-3), inset from the page's edges like the Receive page's deposit notes, never edge to
    // edge (no w-full, no padding of its own that replaces the box's).
    const receiveNote = screen.getByTestId('passkey-no-network');
    expect(receiveNote).toHaveClass('mx-5', 'shrink-0', 'rounded-[16px]', 'bg-dfxGray-300', 'p-3');
    expect(receiveNote).not.toHaveClass('w-full');
    expect(receiveNote).not.toHaveClass('px-5');
    expect(receiveNote).not.toHaveClass('pt-2');
    first.unmount();
    render(
      <PasskeyNetworkSend
        mode="mainnet"
        networks={[]}
        sources={sources()}
        bitcoin={<div data-testid="bitcoin-send-panel" />}
      />,
    );
    expect(screen.getByTestId('passkey-no-network')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-no-network')).toHaveClass('mx-4', 'rounded-[16px]', 'bg-dfxGray-300', 'p-3');
    expect(screen.queryByTestId('bitcoin-send-panel')).toBeNull();
  });

  it('never opens another network for a link to one that is not offered', async () => {
    const mutinynet = jest.fn().mockResolvedValue({ address: MUTINYNET, balanceSats: 0 });
    // A stale `?network=mutinynet` on DEV: Mutinynet is said to be unavailable, Waystone is not opened in its place.
    const first = await renderReceive('testnet', { mutinynet }, { networks: ['waystone'], linked: 'mutinynet' });
    expect(screen.getByTestId('passkey-link-unavailable')).toHaveTextContent(
      'Bitcoin Testnet (Mutinynet) is not available for this wallet right now.',
    );
    expect(screen.getByTestId('passkey-link-unavailable')).toHaveClass('mx-5', 'p-3');
    expect(screen.getByTestId('passkey-link-unavailable')).not.toHaveClass('w-full');
    expect(screen.queryByTestId('passkey-receive-card')).toBeNull();
    expect(mutinynet).not.toHaveBeenCalled();
    expect(mockWaystoneDeposit).not.toHaveBeenCalled();
    first.unmount();
    // The Bitcoin address page on Testnet, where both test networks are offered: the choice, nothing preselected.
    const second = await renderReceive('testnet', {}, { linked: 'bitcoin' });
    expect(screen.getByTestId('passkey-link-unavailable')).toHaveTextContent('Bitcoin Onchain is not available');
    expect(
      within(choice())
        .getAllByRole('button')
        .every((button) => button.getAttribute('aria-pressed') === 'false'),
    ).toBe(true);
    await choose('Waystone');
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', WAYSTONE);
    second.unmount();
    // A Send link to Bitcoin while Mainnet does not offer it: no Bitcoin send panel, no other network.
    render(
      <PasskeyNetworkSend
        mode="mainnet"
        networks={['spark']}
        linked="bitcoin"
        sources={sources()}
        bitcoin={<div data-testid="bitcoin-send-panel" />}
      />,
    );
    expect(screen.getByTestId('passkey-link-unavailable')).toHaveTextContent('Bitcoin Onchain is not available');
    expect(screen.queryByTestId('bitcoin-send-panel')).toBeNull();
    expect(screen.queryByTestId('passkey-send-unavailable')).toBeNull();
  });

  it("opens Send on the one offered network's steps at once and starts a new payment when one is done", async () => {
    render(
      <PasskeyNetworkSend
        mode="testnet"
        networks={['waystone']}
        sources={sources()}
        bitcoin={<div data-testid="bitcoin-send-panel" />}
      />,
    );
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    expect(screen.queryByTestId('passkey-network-hint')).toBeNull();
    expect(screen.queryByTestId('bitcoin-send-panel')).toBeNull();
    expect(screen.getByTestId('passkey-send-networks')).toHaveAttribute('data-network', 'waystone');
    expect(screen.getByTestId('passkey-deposit-network')).toHaveTextContent('Waystone');
    expect(screen.getByTestId('waystone-send-inline-stub')).toBeInTheDocument();
    expect(mockWaystoneSheet).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Done on Waystone' }));
    });
    expect(screen.getByTestId('waystone-send-inline-stub')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-network-hint')).toBeNull();
    expect(mockWaystoneSheet.mock.calls.length).toBeGreaterThan(1);
  });

  it('says that Send of Mainnet is not available where Bitcoin Onchain is not offered', () => {
    render(
      <PasskeyNetworkSend
        mode="mainnet"
        networks={['spark']}
        sources={sources()}
        bitcoin={<div data-testid="bitcoin-send-panel" />}
      />,
    );
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    // No network choice: the page says that the network it sends on is not offered.
    expect(screen.getByTestId('passkey-send-unavailable')).toHaveTextContent(
      'Bitcoin Onchain is not available for this wallet right now.',
    );
    expect(screen.queryByTestId('bitcoin-send-panel')).toBeNull();
  });

  it("shows Bitcoin Onchain's note only under its own deposit view and only where Bitcoin Onchain shows", async () => {
    const note = <p data-testid="bitcoin-note">Every receive address is used.</p>;
    const first = await renderReceive('mainnet', {}, { linked: 'bitcoin', bitcoinNote: note });
    expect(screen.getByTestId('bitcoin-note')).toBeInTheDocument();
    first.unmount();
    const second = await renderReceive('mainnet', { bitcoin: undefined }, { linked: 'bitcoin', bitcoinNote: note });
    expect(screen.queryByTestId('bitcoin-note')).toBeNull();
    second.unmount();
    await renderReceive('mainnet', {}, { linked: 'spark', bitcoinNote: note });
    expect(screen.queryByTestId('bitcoin-note')).toBeNull();
  });
});

describe('pageStart', () => {
  it('opens a linked network that is offered, refuses one that is not, and starts on `start` without a link', () => {
    expect(pageStart(['mutinynet', 'waystone'], 'waystone', undefined)).toEqual({
      chosen: 'waystone',
      refused: undefined,
    });
    expect(pageStart(['waystone'], 'mutinynet', 'waystone')).toEqual({ chosen: undefined, refused: 'mutinynet' });
    expect(pageStart(['waystone'], undefined, 'waystone')).toEqual({ chosen: 'waystone', refused: undefined });
    expect(pageStart([], undefined, undefined)).toEqual({ chosen: undefined, refused: undefined });
  });
});

describe('PasskeyMainnetOnly', () => {
  function renderPage(
    read: () => Promise<unknown>,
    onLeave = jest.fn(),
    network: OpenPasskey['bitcoinNetwork'] = 'mainnet',
  ) {
    render(
      <PasskeyMainnetOnly token="token-1" network={network} read={read} onLeave={onLeave}>
        <p>A transaction of Mainnet</p>
      </PasskeyMainnetOnly>,
    );
    return onLeave;
  }

  it('without Expert mode reads the policy but no stored preference', async () => {
    FeatureFlags.walletExpertMode = false;
    const read = jest.fn();
    renderPage(read);
    expect(await screen.findByText('A transaction of Mainnet')).toBeInTheDocument();
    expect(mockGetConfig).toHaveBeenCalledTimes(1);
    expect(read).not.toHaveBeenCalled();
  });

  it('opens a Mainnet transaction where Mainnet offers only the EVM address (family and network on)', async () => {
    FeatureFlags.walletExpertMode = false;
    mockGetConfig.mockResolvedValue({ families: { evm: true }, networks: { Ethereum: true } });
    const leave = renderPage(jest.fn());
    expect(await screen.findByText('A transaction of Mainnet')).toBeInTheDocument();
    expect(leave).not.toHaveBeenCalled();
  });

  it('leaves where the EVM family is on but wallet-api does not offer the network Ethereum', async () => {
    FeatureFlags.walletExpertMode = false;
    mockGetConfig.mockResolvedValue({ families: { evm: true }, networks: {} });
    const leave = renderPage(jest.fn());
    await act(async () => undefined);
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('opens Mainnet history despite stored Testnet when only Mainnet is offered', async () => {
    modeLoading('token-1');
    modeLoaded('token-1', { expertMode: true, networkMode: 'testnet' });
    mockGetConfig.mockResolvedValue({ families: { evm: false }, networks: { Bitcoin: true } });
    const leave = renderPage(jest.fn());
    expect(await screen.findByText('A transaction of Mainnet')).toBeInTheDocument();
    expect(leave).not.toHaveBeenCalled();
  });

  it.each([
    ['Waystone only', { Waystone: true }],
    ['no networks', {}],
  ] as const)('leaves a Mainnet link without opening it when wallet-api offers %s', async (_name, networks) => {
    FeatureFlags.walletExpertMode = false;
    mockGetConfig.mockResolvedValue({ families: { evm: false }, networks });
    const leave = renderPage(jest.fn());
    await act(async () => undefined);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('A transaction of Mainnet')).toBeNull();
  });

  it.each([
    [
      'answers',
      (settle: { resolve: (value: unknown) => void; reject: (error: unknown) => void }) =>
        settle.resolve({ families: { evm: false }, networks: { Bitcoin: true } }),
    ],
    [
      'fails',
      (settle: { resolve: (value: unknown) => void; reject: (error: unknown) => void }) =>
        settle.reject(new Error('offline')),
    ],
  ])('ignores a config read that %s after the page is gone', async (_name, finish) => {
    FeatureFlags.walletExpertMode = false;
    const settle = { resolve: (_value: unknown) => undefined, reject: (_error: unknown) => undefined } as {
      resolve: (value: unknown) => void;
      reject: (error: unknown) => void;
    };
    mockGetConfig.mockReturnValue(
      new Promise((resolve, reject) => {
        settle.resolve = resolve;
        settle.reject = reject;
      }),
    );
    const leave = jest.fn();
    const { unmount } = render(
      <PasskeyMainnetOnly token="token-1" network="mainnet" read={jest.fn()} onLeave={leave}>
        <p>A transaction of Mainnet</p>
      </PasskeyMainnetOnly>,
    );
    unmount();
    await act(async () => finish(settle));
    expect(leave).not.toHaveBeenCalled();
  });

  it('does not show a transaction if the policy read fails', async () => {
    FeatureFlags.walletExpertMode = false;
    mockGetConfig.mockRejectedValue(new Error('offline'));
    const leave = renderPage(jest.fn());
    await act(async () => undefined);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('A transaction of Mainnet')).toBeNull();
  });

  it('reads the mode itself, waits while it loads and shows the page on Mainnet', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const read = jest.fn(() => new Promise((resolve) => (answer = resolve)));
    const onTestnet = renderPage(read);
    expect(read).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('passkey-mode-loading')).toHaveTextContent('Loading your network setting …');
    expect(screen.queryByText('A transaction of Mainnet')).toBeNull();
    await act(async () => answer({ currency: 'CHF' }));
    expect(screen.getByText('A transaction of Mainnet')).toBeInTheDocument();
    expect(onTestnet).not.toHaveBeenCalled();
  });

  it('opens a Mainnet transaction without waiting for the stored mode where wallet-api offers no Testnet', async () => {
    mockGetConfig.mockResolvedValue({ families: { evm: false }, networks: { Bitcoin: true, Lightning: true } });
    const leave = renderPage(jest.fn(() => new Promise<never>(() => undefined)));
    expect(await screen.findByText('A transaction of Mainnet')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-mode-loading')).toBeNull();
    expect(leave).not.toHaveBeenCalled();
  });

  it('leaves for the wallet home on Testnet, without reading again where the mode is known', async () => {
    modeLoading('token-1');
    modeLoaded('token-1', { expertMode: true, networkMode: 'testnet' });
    const read = jest.fn();
    const onTestnet = renderPage(read);
    await act(async () => undefined);
    expect(read).not.toHaveBeenCalled();
    expect(onTestnet).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('A transaction of Mainnet')).toBeNull();
  });
});

describe('PasskeyMainnetOnly on a hosted test chain', () => {
  const environment = featureFlagsModule.FEATURE_ENVIRONMENT;
  afterEach(() => {
    (featureFlagsModule as { FEATURE_ENVIRONMENT: string }).FEATURE_ENVIRONMENT = environment;
  });

  it('leaves for the wallet home instead of showing a test chain transaction under Mainnet', async () => {
    (featureFlagsModule as { FEATURE_ENVIRONMENT: string }).FEATURE_ENVIRONMENT = 'dev';
    modeLoading('token-1');
    modeLoaded('token-1', { currency: 'CHF', expertMode: false, networkMode: 'mainnet' });
    const onLeave = jest.fn();
    render(
      <PasskeyMainnetOnly token="token-1" network="regtest" read={jest.fn()} onLeave={onLeave}>
        <p>A transaction of the test chain</p>
      </PasskeyMainnetOnly>,
    );
    await act(async () => undefined);
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('A transaction of the test chain')).toBeNull();
  });
});

describe('labels', () => {
  it('names the Bitcoin network of Mainnet by its source and the others by their names', () => {
    expect(networkLabel('bitcoin', { bitcoinLabel: 'Bitcoin Regtest' })).toBe('Bitcoin Regtest');
    expect(networkLabel('mutinynet', { bitcoinLabel: 'x' })).toBe('Bitcoin Testnet (Mutinynet)');
    expect(modeLabel('testnet')).toBe('Testnet');
  });
});
