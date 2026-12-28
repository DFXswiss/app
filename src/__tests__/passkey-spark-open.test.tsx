const mockUsePasskeySpark = jest.fn();

jest.mock('../components/home/wallet/passkey-spark', () => ({
  usePasskeySpark: () => mockUsePasskeySpark(),
  sparkNetworkFor: (send: { kind: string }) => (send.kind === 'sparkAddress' ? 'Spark' : 'Lightning'),
}));
jest.mock('../components/home/wallet/passkey-network-receive', () => ({
  NETWORK_UNAVAILABLE: '{{network}} is not available for this wallet right now.',
}));
jest.mock('../components/home/wallet/passkey-spark-receive', () => ({ PRIMARY: 'primary', QUIET: 'quiet' }));
jest.mock('../components/home/wallet/passkey-transfer', () => ({
  DangerNotice: ({ title }: { title: string }) => <div role="alert">{title}</div>,
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => values?.[key] ?? key),
  }),
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import type { PasskeySpark } from '../components/home/wallet/passkey-spark';
import {
  askSparkOpenSends,
  PasskeySparkOpenHint,
  PasskeySparkOpenSends,
  sparkOpenSendsAsked,
  SPARK_OPEN_HINT,
  sparkSendCanBeTakenUp,
} from '../components/home/wallet/passkey-spark-open';

type Wallet = Extract<PasskeySpark, { status: 'open' }>['wallet'];
type Listed = Wallet['sends']['open'][number];

const BOTH = { Spark: true, Lightning: true } as const;
const SPARK_ONLY = { Spark: true, Lightning: false } as const;
const LIGHTNING_ONLY = { Spark: false, Lightning: true } as const;

const row = (patch: Record<string, unknown> = {}): Listed =>
  ({
    id: 'send-1',
    kind: 'bolt11',
    destination: 'lnbc1invoice',
    amountSats: 100,
    amountFiat: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    status: 'prepared',
    signedAt: null,
    clientRequestId: 'request-1',
    ...patch,
  }) as unknown as Listed;

function spark(open: Listed[], status = 'running'): PasskeySpark {
  return {
    status: 'open',
    wallet: { session: { status }, sends: { open, recent: [], loadedAt: 1, loading: false } } as unknown as Wallet,
    confirmation: 'passkey',
  };
}

const onShow = jest.fn();

function hint(state: PasskeySpark | undefined) {
  mockUsePasskeySpark.mockReturnValue(state);
  return render(<PasskeySparkOpenHint onShow={onShow} />);
}

describe('PasskeySparkOpenHint', () => {
  it.each([
    ['Lightning is off', undefined],
    ['the Spark session could not be started', { status: 'unavailable' } as PasskeySpark],
    ['wallet-api lists no open send', spark([])],
  ])('renders nothing while %s', (_name, state) => {
    const view = hint(state);

    expect(view.container).toBeEmptyDOMElement();
  });

  it('says that a Lightning payment is unfinished as soon as wallet-api lists an open send, and shows it on request', () => {
    hint(spark([row()]));

    expect(screen.getByRole('status')).toHaveTextContent(SPARK_OPEN_HINT);
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(onShow).toHaveBeenCalledTimes(1);
  });

  it('follows the list: the hint goes when the last open send has ended, and stays while the session is paused', () => {
    const view = hint(spark([row(), row({ id: 'send-2' })], 'paused'));
    expect(screen.getByRole('status')).toBeInTheDocument();

    mockUsePasskeySpark.mockReturnValue(spark([]));
    view.rerender(<PasskeySparkOpenHint onShow={onShow} />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

describe('the list asked for from the wallet home', () => {
  it('is remembered by the running page only, until it is taken back', () => {
    expect(sparkOpenSendsAsked()).toBe(false);
    askSparkOpenSends(true);
    expect(sparkOpenSendsAsked()).toBe(true);
    // Reading it does not use it up: the send page may render more than once before its Lightning view is there.
    expect(sparkOpenSendsAsked()).toBe(true);
    askSparkOpenSends(false);
    expect(sparkOpenSendsAsked()).toBe(false);
    expect(Object.keys(window.sessionStorage)).toEqual([]);
    expect(Object.keys(window.localStorage)).toEqual([]);
  });
});

describe('sparkSendCanBeTakenUp', () => {
  it('is what the package answers for the row of the list: only an unsigned send with its request id', () => {
    expect(sparkSendCanBeTakenUp([row()], 'send-1', BOTH)).toBe(true);
    expect(sparkSendCanBeTakenUp([row({ status: 'requested' })], 'send-1', BOTH)).toBe(true);
    expect(sparkSendCanBeTakenUp([row({ clientRequestId: null })], 'send-1', BOTH)).toBe(false);
    expect(
      sparkSendCanBeTakenUp([row({ status: 'signed', signedAt: '2026-12-01T10:00:00.000Z' })], 'send-1', BOTH),
    ).toBe(false);
    expect(sparkSendCanBeTakenUp([row({ status: 'unknown' })], 'send-1', BOTH)).toBe(false);
    expect(sparkSendCanBeTakenUp([row()], 'send-2', BOTH)).toBe(false);
    expect(sparkSendCanBeTakenUp([], 'send-1', BOTH)).toBe(false);
  });

  it('only while wallet-api offers the network the send pays on', () => {
    expect(sparkSendCanBeTakenUp([row()], 'send-1', LIGHTNING_ONLY)).toBe(true);
    expect(sparkSendCanBeTakenUp([row()], 'send-1', SPARK_ONLY)).toBe(false);
    expect(sparkSendCanBeTakenUp([row({ kind: 'sparkAddress' })], 'send-1', SPARK_ONLY)).toBe(true);
    expect(sparkSendCanBeTakenUp([row({ kind: 'sparkAddress' })], 'send-1', LIGHTNING_ONLY)).toBe(false);
  });
});

describe('PasskeySparkOpenSends, each send on its own network', () => {
  const resumeSend = jest.fn();
  const followSend = jest.fn();
  const declineOpenSend = jest.fn();
  const onBack = jest.fn();

  function list(open: Listed[], networks: { Spark: boolean; Lightning: boolean }) {
    const wallet = {
      sends: { open, recent: [], loadedAt: 1, loading: false },
      resumeSend,
      followSend,
      declineOpenSend,
    } as unknown as Wallet;
    return render(<PasskeySparkOpenSends wallet={wallet} networks={networks} onBack={onBack} />);
  }

  beforeEach(() => {
    for (const action of [resumeSend, followSend, declineOpenSend]) action.mockReset().mockResolvedValue(undefined);
  });

  it('takes up a Lightning send while Lightning is offered', () => {
    list([row()], LIGHTNING_ONLY);

    const item = screen.getByTestId('passkey-spark-open-send');
    expect(item).not.toHaveAttribute('data-refused');
    fireEvent.click(screen.getByRole('button', { name: 'Continue this payment' }));
    expect(resumeSend).toHaveBeenCalledWith('send-1');
  });

  it.each([
    ['a Lightning send with only Spark offered', row(), SPARK_ONLY, 'Lightning'],
    ['a Spark address send with only Lightning offered', row({ kind: 'sparkAddress' }), LIGHTNING_ONLY, 'Spark'],
  ])(
    'never takes up %s, says the network is not available and keeps the decline',
    async (_name, send, networks, network) => {
      list([send], networks);

      const item = screen.getByTestId('passkey-spark-open-send');
      expect(item).toHaveAttribute('data-refused', network);
      expect(item).toHaveTextContent(`${network} is not available for this wallet right now.`);
      expect(screen.queryByRole('button', { name: 'Continue this payment' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Decline this payment' }));
      expect(declineOpenSend).toHaveBeenCalledWith('send-1');
      // The decline's answer ends the wait of the row.
      await act(async () => undefined);
      expect(screen.getByRole('button', { name: 'Decline this payment' })).toBeEnabled();
      expect(resumeSend).not.toHaveBeenCalled();
    },
  );

  it('still checks a signed send whose network is off: it is only followed, never paid again', () => {
    list([row({ status: 'signed', signedAt: '2026-12-01T10:00:00.000Z' })], SPARK_ONLY);

    expect(screen.getByTestId('passkey-spark-open-send')).not.toHaveAttribute('data-refused');
    fireEvent.click(screen.getByRole('button', { name: 'Check this payment' }));
    expect(resumeSend).toHaveBeenCalledWith('send-1');
  });

  it('follows a switch change of a list read before it: the same row is refused after the rerender', () => {
    const view = list([row()], BOTH);
    expect(screen.getByRole('button', { name: 'Continue this payment' })).toBeInTheDocument();

    const wallet = {
      sends: { open: [row()], recent: [], loadedAt: 1, loading: false },
      resumeSend,
      followSend,
      declineOpenSend,
    } as unknown as Wallet;
    view.rerender(<PasskeySparkOpenSends wallet={wallet} networks={SPARK_ONLY} onBack={onBack} />);
    expect(screen.queryByRole('button', { name: 'Continue this payment' })).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-spark-open-send')).toHaveAttribute('data-refused', 'Lightning');
  });
});

// Owner decision of 2026-12-11 (Q13): wallet-api's list of open payments is the source of truth. No file of the
// Lightning views reads or writes a browser storage, and the record of the earlier version is gone.
describe('nothing about a Lightning payment is kept in the browser', () => {
  const WALLET_DIR = join(__dirname, '..', 'components', 'home', 'wallet');
  const STORES = /\b(sessionStorage|localStorage|indexedDB|document\.cookie)\b/;
  const sparkFiles = readdirSync(WALLET_DIR).filter((name) => /^passkey-spark.*\.tsx?$/.test(name));

  it('has no storage record of a send any more', () => {
    expect(sparkFiles).toContain('passkey-spark-open.tsx');
    expect(sparkFiles).toContain('passkey-spark-send.tsx');
    expect(sparkFiles).not.toContain('passkey-spark-progress.ts');
  });

  it.each(sparkFiles)('%s touches no browser storage', (name) => {
    expect(STORES.test(readFileSync(join(WALLET_DIR, name), 'utf8'))).toBe(false);
  });

  it('recognises a storage access', () => {
    expect(STORES.test('window.sessionStorage.setItem(key, value)')).toBe(true);
    expect(STORES.test('localStorage.getItem(key)')).toBe(true);
    expect(STORES.test('const open = wallet.sends.open;')).toBe(false);
  });
});
