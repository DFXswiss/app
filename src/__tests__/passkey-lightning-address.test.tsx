// The browser's clipboard: the Receive panel writes the shown address to it (passkey-copy.ts).
const mockCopy = jest.fn(async (_text: string) => undefined);
Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: mockCopy } });
const mockShownQr: string[] = [];

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string) => text,
  }),
}));
jest.mock('react-qr-code', () => ({
  __esModule: true,
  default: ({ value }: { value: string }) => {
    mockShownQr.push(value);
    return <svg data-testid="qr">{value}</svg>;
  },
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { KeyRing } from '@dfx.swiss/wallet';
import {
  LIGHTNING_ADDRESS_FAILED,
  LIGHTNING_ADDRESS_FAILED_HINT,
  LIGHTNING_ADDRESS_MISMATCH,
  LIGHTNING_ADDRESS_PENDING,
  LIGHTNING_ADDRESS_PENDING_HINT,
  readLightningAddress,
  type LightningAddressAnswer,
  type LightningAddressSource,
} from '../components/home/wallet/passkey-lightning-address';
import {
  PasskeyReceivePanel,
  type DerivedReceiveFamily,
  type ReceiveFamily,
} from '../components/home/wallet/passkey-transfer';
import { Lnurl } from '../util/lnurl';

// The Spark identity of the test ring: a compressed public key, 33 bytes.
const IDENTITY = Uint8Array.from([0x02, ...Array.from({ length: 32 }, (_, index) => index)]);
const IDENTITY_HEX = `02${Array.from({ length: 32 }, (_, index) => index.toString(16).padStart(2, '0')).join('')}`;
const SPARK_ADDRESS = 'spark1qqqqreceive';
const keys = { sparkIdentity: () => ({ publicKey: IDENTITY, address: SPARK_ADDRESS }) } as unknown as KeyRing;
const DOMAIN = 'example.org';
const OWN = `0123456789abcdef@${DOMAIN}`;

// wallet-api's answer as @dfx.swiss/core raises it: the HTTP status and the code.
function coded(code: string, statusCode = 403): Error {
  return Object.assign(new Error(code), { statusCode, code });
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// WalletApi.sparkLightningAddress and lightningAddressOf as DFXswiss/packages#363 defines them, mocked at that interface.
function source(
  answer: () => Promise<LightningAddressAnswer>,
  domain: string | null = DOMAIN,
): LightningAddressSource & { sparkLightningAddress: jest.Mock; lightningAddressOf: jest.Mock } {
  return {
    sparkLightningAddress: jest.fn((_token?: string) => answer()),
    lightningAddressOf: jest.fn((_domain: string, _identity: string) => OWN),
    domain,
  };
}

describe('readLightningAddress', () => {
  it('is off without a source or an address domain and sends no request', async () => {
    await expect(readLightningAddress(undefined, 'wallet-token', keys)).resolves.toEqual({ status: 'off' });
    const withoutDomain = source(async () => ({ status: 'pending' }), null);
    await expect(readLightningAddress(withoutDomain, 'wallet-token', keys)).resolves.toEqual({ status: 'off' });
    expect(withoutDomain.sparkLightningAddress).not.toHaveBeenCalled();
  });

  it('is off while wallet-api answers that the feature or the spark family is off', async () => {
    const feature = source(() => Promise.reject(coded('WalletFeatureDisabled')));
    await expect(readLightningAddress(feature, 'wallet-token', keys)).resolves.toEqual({ status: 'off' });
    expect(feature.sparkLightningAddress).toHaveBeenCalledWith('wallet-token');
    const family = source(() => Promise.reject(coded('WalletFamilyDisabled')));
    await expect(readLightningAddress(family, 'wallet-token', keys)).resolves.toEqual({ status: 'off' });
    const network = source(() => Promise.reject(coded('WalletNetworkDisabled')));
    await expect(readLightningAddress(network, 'wallet-token', keys)).resolves.toEqual({ status: 'off' });
  });

  it('throws every other failure', async () => {
    const unauthorized = source(() => Promise.reject(coded('SessionInvalid', 401)));
    await expect(readLightningAddress(unauthorized, 'wallet-token', keys)).rejects.toThrow('SessionInvalid');
    const offline = source(() => Promise.reject(null));
    await expect(readLightningAddress(offline, 'wallet-token', keys)).rejects.toBeNull();
  });

  it('answers pending without a name, with or without the id of the row', async () => {
    const withId = source(async () => ({ status: 'pending', id: 'row-1' }));
    await expect(readLightningAddress(withId, 'wallet-token', keys)).resolves.toEqual({ status: 'pending' });
    const withoutId = source(async () => ({ status: 'pending' }));
    await expect(readLightningAddress(withoutId, 'wallet-token', keys)).resolves.toEqual({ status: 'pending' });
    expect(withId.lightningAddressOf).not.toHaveBeenCalled();
  });

  it("shows a registered address only when it is the device's own derivation", async () => {
    const own = source(async () => ({ status: 'registered', address: OWN }));
    await expect(readLightningAddress(own, 'wallet-token', keys)).resolves.toEqual({
      status: 'registered',
      address: OWN,
    });
    expect(own.lightningAddressOf).toHaveBeenCalledWith(DOMAIN, IDENTITY_HEX);
    const other = source(async () => ({ status: 'registered', address: `fedcba9876543210@${DOMAIN}` }));
    await expect(readLightningAddress(other, 'wallet-token', keys)).resolves.toEqual({
      status: 'failed',
      errorCode: LIGHTNING_ADDRESS_MISMATCH,
    });
  });

  it("answers failed with wallet-api's code", async () => {
    const failed = source(async () => ({ status: 'failed', errorCode: 'sign-timeout' }));
    await expect(readLightningAddress(failed, 'wallet-token', keys)).resolves.toEqual({
      status: 'failed',
      errorCode: 'sign-timeout',
    });
  });
});

describe('Receive screen with the Lightning address', () => {
  const previousShare = Object.getOwnPropertyDescriptor(navigator, 'share');
  // Of the panel's families only Bitcoin derives an address on the device; the Spark family shows the receive view of
  // wallet-api (passkey-spark-receive.tsx), here a stand-in, and derives nothing.
  const readReceive = (_family: DerivedReceiveFamily) => 'bcrt1qreceive';
  const SPARK_VIEW = <p data-testid="spark-receive-view">Spark receive</p>;

  afterEach(() => {
    mockCopy.mockClear();
    mockShownQr.length = 0;
    if (previousShare) Object.defineProperty(navigator, 'share', previousShare);
    else Reflect.deleteProperty(navigator, 'share');
  });

  // The panel as the wallet renders it: the Lightning address read through the wallet's reader from the source.
  function renderReceive(answer: () => Promise<LightningAddressAnswer>, families: ReceiveFamily[] = ['spark']) {
    const mocked = source(answer);
    const read = jest.fn(() => readLightningAddress(mocked, 'wallet-token', keys));
    const view = render(
      <PasskeyReceivePanel
        families={families}
        bitcoinLabel="Bitcoin"
        readReceive={readReceive}
        spark={SPARK_VIEW}
        readLightningAddress={read}
        onReceiveError={jest.fn()}
      />,
    );
    return { ...view, read, mocked };
  }

  function shownAddress(): string | null {
    return screen.getByTestId('passkey-receive-address').getAttribute('aria-label');
  }

  // The Spark family's own receive view, and no address card: the device derives no Spark address.
  function expectSparkView(): void {
    expect(screen.getByTestId('spark-receive-view')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-receive-address')).not.toBeInTheDocument();
  }

  it('says that the Lightning address is being set up while it is pending, and shows no name', async () => {
    const answer = deferred<LightningAddressAnswer>();
    const { read } = renderReceive(() => answer.promise);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    // Before the answer the Spark address shows alone.
    expectSparkView();
    expect(screen.queryByTestId('passkey-lightning-address-note')).not.toBeInTheDocument();
    await act(async () => answer.resolve({ status: 'pending', id: 'row-1' }));
    const note = screen.getByTestId('passkey-lightning-address-note');
    expect(note).toHaveAttribute('role', 'status');
    expect(note).toHaveAttribute('data-state', 'pending');
    expect(note).toHaveTextContent(LIGHTNING_ADDRESS_PENDING);
    expect(note).toHaveTextContent(LIGHTNING_ADDRESS_PENDING_HINT);
    expect(screen.queryByTestId('passkey-receive-kind')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lightning address' })).not.toBeInTheDocument();
    expectSparkView();
    expect(mockShownQr).not.toContain(SPARK_ADDRESS);
    expect(document.body).not.toHaveTextContent('@');
  });

  it('shows the registered Lightning address with its QR code, copy and share', async () => {
    const share = jest.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    const answer = deferred<LightningAddressAnswer>();
    const { read, mocked } = renderReceive(() => answer.promise);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    await act(async () => answer.resolve({ status: 'registered', address: OWN }));
    expect(mocked.lightningAddressOf).toHaveBeenCalledWith(DOMAIN, IDENTITY_HEX);

    // The Spark address stays the first choice; the Lightning address is one tap away.
    const sparkChoice = screen.getByRole('button', { name: 'Spark address' });
    const lightningChoice = screen.getByRole('button', { name: 'Lightning address' });
    expect(sparkChoice).toHaveAttribute('aria-pressed', 'true');
    expect(lightningChoice).toHaveAttribute('aria-pressed', 'false');
    expectSparkView();
    expect(screen.queryByTestId('passkey-lightning-address-note')).not.toBeInTheDocument();

    fireEvent.click(lightningChoice);
    expect(screen.getByRole('button', { name: 'Lightning address' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Spark address' })).toHaveAttribute('aria-pressed', 'false');
    const address = screen.getByTestId('passkey-receive-address');
    expect(address).toHaveAttribute('aria-label', OWN);
    expect(address).toHaveClass('passkey-receive-lightning');
    // One word, not in groups of four.
    expect(address.children).toHaveLength(1);
    expect(address).toHaveTextContent(OWN);
    // The QR code holds the https payment link of the address's LNURL (like 21.gifts), not the bare address.
    expect(mockShownQr.at(-1)).toBe(Lnurl.addressToPaymentLink(OWN));
    const qr = new URL(mockShownQr.at(-1) as string);
    expect(qr.pathname).toBe('/pl');
    expect(qr.searchParams.get('lightning')).toBe(Lnurl.addressToLnurl(OWN));
    expect(Lnurl.decode(qr.searchParams.get('lightning') as string)).toBe(
      `https://${DOMAIN}/.well-known/lnurlp/0123456789abcdef`,
    );
    expect(screen.getByTestId('qr')).toHaveTextContent(qr.href);
    expect(screen.queryByTestId('spark-receive-view')).not.toBeInTheDocument();

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy' })));
    expect(mockCopy).toHaveBeenCalledWith(OWN);
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(share).toHaveBeenCalledWith({ text: OWN });

    // The Spark address is not on the clipboard: its tile starts without the feedback of the Lightning address.
    fireEvent.click(screen.getByRole('button', { name: 'Spark address' }));
    expectSparkView();
    expect(mockCopy).toHaveBeenCalledTimes(1);
  });

  it('says that the Lightning address is not available right now when it failed', async () => {
    const answer = deferred<LightningAddressAnswer>();
    const { read } = renderReceive(() => answer.promise);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    await act(async () => answer.resolve({ status: 'failed', errorCode: 'rate-limited' }));
    const note = screen.getByTestId('passkey-lightning-address-note');
    expect(note).toHaveAttribute('data-state', 'failed');
    expect(note).toHaveTextContent(LIGHTNING_ADDRESS_FAILED);
    expect(note).toHaveTextContent(LIGHTNING_ADDRESS_FAILED_HINT);
    // Receiving with the Spark address keeps working.
    expectSparkView();
    expect(screen.queryByRole('button', { name: 'Lightning address' })).not.toBeInTheDocument();
  });

  it("says the same for a registered address that is not the device's own", async () => {
    renderReceive(async () => ({ status: 'registered', address: `fedcba9876543210@${DOMAIN}` }));
    const note = await screen.findByTestId('passkey-lightning-address-note');
    expect(note).toHaveAttribute('data-state', 'failed');
    expect(screen.queryByRole('button', { name: 'Lightning address' })).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('fedcba9876543210');
  });

  it('stays hidden while wallet-api answers 403 WalletFeatureDisabled', async () => {
    const answer = deferred<LightningAddressAnswer>();
    const { read, mocked } = renderReceive(() => answer.promise);
    await waitFor(() => expect(mocked.sparkLightningAddress).toHaveBeenCalledWith('wallet-token'));
    await act(async () => answer.reject(coded('WalletFeatureDisabled')));
    await expect(read.mock.results[0].value).resolves.toEqual({ status: 'off' });
    expect(screen.queryByTestId('passkey-lightning-address-note')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-receive-kind')).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('Lightning');
    expectSparkView();
  });

  it('shows nothing of the address when it cannot be read', async () => {
    const answer = deferred<LightningAddressAnswer>();
    const { read } = renderReceive(() => answer.promise);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    await act(async () => answer.reject(coded('SessionInvalid', 401)));
    expect(document.body).not.toHaveTextContent('Lightning');
    expectSparkView();
  });

  it('reads it only while the Spark family is open, again each time it opens', async () => {
    const { read } = renderReceive(async () => ({ status: 'registered', address: OWN }), ['bitcoin', 'spark']);
    expect(read).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Lightning' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Lightning address' }));
    expect(shownAddress()).toBe(OWN);
    expect(read).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Bitcoin' }));
    expect(shownAddress()).toBe('bcrt1qreceive');
    expect(screen.queryByTestId('passkey-receive-kind')).not.toBeInTheDocument();

    // Back on Spark the Spark address is the choice again, and the address is read again.
    fireEvent.click(screen.getByRole('button', { name: 'Lightning' }));
    expect(await screen.findByRole('button', { name: 'Spark address' })).toHaveAttribute('aria-pressed', 'true');
    expectSparkView();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('starts on the Spark address again after a new list of families moved the open family away and back', async () => {
    const mocked = source(async () => ({ status: 'registered', address: OWN }));
    const read = () => readLightningAddress(mocked, 'wallet-token', keys);
    const panel = (families: ReceiveFamily[]) => (
      <PasskeyReceivePanel
        families={families}
        bitcoinLabel="Bitcoin"
        readReceive={readReceive}
        spark={SPARK_VIEW}
        readLightningAddress={read}
        onReceiveError={jest.fn()}
      />
    );
    const view = render(panel(['spark']));
    fireEvent.click(await screen.findByRole('button', { name: 'Lightning address' }));
    expect(shownAddress()).toBe(OWN);

    // The wallet config drops Spark and brings it back as the only family; no family button is pressed.
    view.rerender(panel(['bitcoin']));
    await waitFor(() => expect(shownAddress()).toBe('bcrt1qreceive'));
    view.rerender(panel(['spark']));
    expect(await screen.findByRole('button', { name: 'Spark address' })).toHaveAttribute('aria-pressed', 'true');
    expectSparkView();
    expect(mockShownQr).not.toContain(SPARK_ADDRESS);
  });

  it('drops an answer that comes after the Spark family was left', async () => {
    const answer = deferred<LightningAddressAnswer>();
    const { read } = renderReceive(() => answer.promise, ['bitcoin', 'spark']);
    fireEvent.click(screen.getByRole('button', { name: 'Lightning' }));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Bitcoin' }));
    await act(async () => answer.resolve({ status: 'pending' }));
    expect(screen.queryByTestId('passkey-lightning-address-note')).not.toBeInTheDocument();
    expect(shownAddress()).toBe('bcrt1qreceive');
  });

  it('reads nothing when the wallet gives no reader', () => {
    render(
      <PasskeyReceivePanel
        families={['spark']}
        bitcoinLabel="Bitcoin"
        readReceive={readReceive}
        spark={SPARK_VIEW}
        onReceiveError={jest.fn()}
      />,
    );
    expectSparkView();
    expect(document.body).not.toHaveTextContent('Lightning');
  });
});
