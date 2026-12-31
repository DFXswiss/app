// Receive in the glass design (passkey-receive-code.tsx): one code for each of On-Chain, Spark and Lightning, its
// address in one line that opens on a tap, Copy, and Share where the browser shares; no invoice and no Bank purchase.
const mockSpark = jest.fn();

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ locale: 'en-US', translate: (_namespace: string, text: string) => text }),
}));
jest.mock('@dfx.swiss/react', () => ({
  ...jest.requireActual('@dfx.swiss/react'),
  useWalletApi: () => ({ getPrices: () => new Promise(() => undefined) }),
}));
jest.mock('../components/home/wallet/passkey-spark', () => ({
  usePasskeySpark: () => mockSpark(),
  sparkStatusText: () => undefined,
  PasskeySparkBalance: () => <p data-testid="spark-balance" />,
}));
jest.mock('react-qr-code', () => ({
  __esModule: true,
  default: ({ value, fgColor, bgColor }: { value: string; fgColor: string; bgColor: string }) => (
    <svg data-testid="qr" data-value={value} data-ink={`${fgColor} on ${bgColor}`} />
  ),
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import {
  PasskeyLightningReceive,
  PasskeyNetworkReceive,
  type NetworkSources,
} from '../components/home/wallet/passkey-network-receive';
import PasskeySparkReceive from '../components/home/wallet/passkey-spark-receive';
import { ReceiveDeposit } from '../components/home/wallet/passkey-transfer';
import { Lnurl } from '../util/lnurl';

const BITCOIN = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const SPARK = `sparkrt1${'p'.repeat(54)}receive1`;
const LIGHTNING = 'satoshi@example.org';
const writeText = jest.fn();

const glass = (view: ReactNode) => (
  <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
    <main>{view}</main>
  </GlassDesignContext.Provider>
);
const share = (value: unknown) => Object.defineProperty(navigator, 'share', { configurable: true, value });
const address = () => screen.getByTestId('passkey-receive-address');
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })));

function sparkOpen(receiving: object): void {
  mockSpark.mockReturnValue({ status: 'open', wallet: { receiving, receive: jest.fn(), resetReceive: jest.fn() } });
}

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  share(undefined);
  sparkOpen({ status: 'ready', request: { method: 'sparkAddress' }, paymentRequest: SPARK, receive: {} });
});
afterAll(() => share(undefined));

describe('ReceiveDeposit in the glass design', () => {
  it('shows a black code on white and the address in one line that opens and closes on a tap', () => {
    const view = render(glass(<ReceiveDeposit shown={BITCOIN} whole={false} />));
    expect(screen.getByTestId('qr')).toHaveAttribute('data-value', BITCOIN);
    expect(screen.getByTestId('qr')).toHaveAttribute('data-ink', '#000000 on #ffffff');
    expect(address()).toHaveTextContent('bc1qar0s…zzwf5mdq');
    expect(address()).toHaveAttribute('aria-label', BITCOIN);
    expect(address()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(address());
    expect(address()).toHaveAttribute('aria-expanded', 'true');
    expect(address().textContent).toBe(BITCOIN);
    fireEvent.click(address());
    expect(address()).toHaveAttribute('aria-expanded', 'false');

    // Another address starts in one line again.
    fireEvent.click(address());
    view.rerender(glass(<ReceiveDeposit shown={SPARK} whole={false} />));
    expect(address()).toHaveAttribute('aria-expanded', 'false');
  });

  it('copies the whole address, says so, and says when the clipboard refused it', async () => {
    render(glass(<ReceiveDeposit shown={BITCOIN} whole={false} />));
    await press('Copy');
    expect(writeText).toHaveBeenCalledWith(BITCOIN);
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(screen.getByTestId('passkey-receive-copy-status')).toHaveTextContent('Address copied');
    writeText.mockRejectedValue(new Error('refused'));
    await press('Copied');
    expect(screen.getByRole('button', { name: 'Not copied' })).toBeInTheDocument();
  });

  it('shares only where the browser shares, also when the person cancels', async () => {
    const view = render(glass(<ReceiveDeposit shown={BITCOIN} whole={false} />));
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
    const send = jest.fn().mockRejectedValue(new Error('cancelled'));
    share(send);
    view.rerender(glass(<ReceiveDeposit shown={BITCOIN} whole={false} notice={<p>Notice</p>} />));
    await press('Share');
    expect(send).toHaveBeenCalledWith({ text: BITCOIN });
    expect(screen.getByText('Notice')).toBeInTheDocument();
  });

  it('keeps a Lightning address whole, with its payment link in the code', () => {
    render(glass(<ReceiveDeposit shown={LIGHTNING} whole />));
    expect(screen.getByTestId('qr')).toHaveAttribute('data-value', Lnurl.addressToPaymentLink(LIGHTNING));
    expect(address()).toHaveTextContent(LIGHTNING);
    expect(address().firstElementChild).toHaveClass('truncate');
    fireEvent.click(address());
    expect(address().firstElementChild).toHaveClass('break-all');
  });

  it('draws no code of an empty address and offers nothing to copy without one', () => {
    const buy = { onClick: jest.fn(), disabled: false };
    const view = render(glass(<ReceiveDeposit shown="" whole={false} buy={buy} />));
    expect(screen.queryByTestId('qr')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Bank purchase' })).toBeNull();
    view.rerender(glass(<ReceiveDeposit shown={undefined} whole={false} buy={buy} notice={<p>Notice</p>} />));
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByText('Notice')).toBeInTheDocument();
  });

  it('stays the view with the tiles without the glass design', () => {
    render(<ReceiveDeposit shown={BITCOIN} whole={false} buy={{ onClick: jest.fn(), disabled: false }} />);
    expect(address().tagName).toBe('P');
    expect(address().textContent).toBe(BITCOIN);
    expect(screen.getByTestId('qr')).toHaveAttribute('data-ink', '#072440 on #ffffff');
    expect(screen.getByRole('button', { name: 'Bank purchase' })).toBeInTheDocument();
  });
});

describe('the kinds of Receive in the glass design', () => {
  const sources: NetworkSources = {
    bitcoinLabel: 'Bitcoin Onchain',
    bitcoin: { read: () => BITCOIN, receiveIndex: 0, reading: false },
    spark: { view: <PasskeySparkReceive currency="CHF" methods={['sparkAddress']} /> },
    lightning: async () => ({ status: 'registered', address: LIGHTNING }),
    invoice: <p>Invoice form</p>,
    waystone: { open: { token: 't' } as NetworkSources['waystone']['open'], walletApi: {} },
  };

  it('opens On-Chain at once and shows Spark and Lightning the same way, without an invoice', async () => {
    render(
      glass(
        <PasskeyNetworkReceive
          mode="mainnet"
          networks={['bitcoin', 'spark', 'lightning']}
          sources={sources}
          onDone={jest.fn()}
        />,
      ),
    );
    const kinds = within(screen.getByRole('group', { name: 'Network' })).getAllByRole('button');
    expect(kinds.map((kind) => kind.textContent)).toEqual(['On-Chain', 'Spark', 'Lightning']);
    expect(kinds[0]).toHaveAttribute('aria-pressed', 'true');
    expect(address()).toHaveAttribute('aria-label', BITCOIN);
    // The choice names the kind; no second line does.
    expect(screen.queryByTestId('passkey-deposit-network')).toBeNull();
    await press('Spark');
    expect(address()).toHaveAttribute('aria-label', SPARK);
    expect(screen.queryByTestId('spark-balance')).toBeNull();
    await press('Lightning');
    expect(address()).toHaveAttribute('aria-label', LIGHTNING);
    expect(screen.queryByText('Invoice form')).toBeNull();
  });

  it('names the kind where there is no choice', async () => {
    render(
      glass(<PasskeyNetworkReceive mode="mainnet" networks={['lightning']} sources={sources} onDone={jest.fn()} />),
    );
    await act(async () => undefined);
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    expect(screen.getByTestId('passkey-deposit-network')).toHaveTextContent('Lightning');
  });

  it('waits for the Spark address without the Spark balance', () => {
    sparkOpen({ status: 'pending', request: { method: 'sparkAddress' } });
    render(glass(<PasskeySparkReceive currency="CHF" methods={['sparkAddress']} />));
    expect(screen.getByTestId('passkey-spark-receive-pending')).toBeInTheDocument();
    expect(screen.queryByTestId('spark-balance')).toBeNull();
  });

  it('shows the Lightning address alone, without a choice of another address', async () => {
    render(glass(<PasskeyLightningReceive read={async () => ({ status: 'registered', address: LIGHTNING })} />));
    await act(async () => undefined);
    expect(address()).toHaveAttribute('aria-label', LIGHTNING);
    expect(screen.queryByTestId('passkey-receive-kind')).toBeNull();
  });

  it.each([
    ['is off', { status: 'off' }, undefined],
    ['is being set up', { status: 'pending' }, 'Your Lightning address is being set up.'],
    ['failed', { status: 'failed', errorCode: 'x' }, 'Your Lightning address is not available right now.'],
  ] as const)(
    'says that Lightning is not available while its address %s, and names no Spark address',
    async (_n, answer, detail) => {
      render(glass(<PasskeyLightningReceive read={async () => answer} />));
      expect(screen.getByTestId('passkey-deposit-loading')).toHaveTextContent('Loading address …');
      await act(async () => undefined);
      const note = screen.getByTestId('passkey-deposit-unavailable');
      expect(note).toHaveTextContent('is not available for this wallet right now.');
      if (detail) expect(note).toHaveTextContent(detail);
      expect(note).not.toHaveTextContent('Spark');
      expect(screen.queryByTestId('passkey-receive-address')).toBeNull();
    },
  );

  it('says that Lightning is not available where wallet-api has no address of it', () => {
    render(glass(<PasskeyLightningReceive />));
    expect(screen.getByTestId('passkey-deposit-unavailable')).toBeInTheDocument();
  });

  it('reads a Lightning address that could not be loaded again', async () => {
    const read = jest
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ status: 'registered', address: LIGHTNING });
    render(glass(<PasskeyLightningReceive read={read} />));
    await act(async () => undefined);
    expect(screen.getByRole('alert')).toHaveTextContent('Your Lightning address could not be loaded.');
    await press('Try again');
    expect(address()).toHaveAttribute('aria-label', LIGHTNING);
  });
});
