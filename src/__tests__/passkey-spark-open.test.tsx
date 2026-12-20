const mockUsePasskeySpark = jest.fn();

jest.mock('../components/home/wallet/passkey-spark', () => ({
  usePasskeySpark: () => mockUsePasskeySpark(),
}));
jest.mock('../components/home/wallet/passkey-spark-receive', () => ({ PRIMARY: 'primary', QUIET: 'quiet' }));
jest.mock('../components/home/wallet/passkey-transfer', () => ({
  DangerNotice: ({ title }: { title: string }) => <div role="alert">{title}</div>,
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ locale: 'en-US', translate: (_namespace: string, text: string) => text }),
}));

import { fireEvent, render, screen } from '@testing-library/react';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import type { PasskeySpark } from '../components/home/wallet/passkey-spark';
import {
  askSparkOpenSends,
  PasskeySparkOpenHint,
  sparkOpenSendsAsked,
  SPARK_OPEN_HINT,
  sparkSendCanBeTakenUp,
} from '../components/home/wallet/passkey-spark-open';

type Wallet = Extract<PasskeySpark, { status: 'open' }>['wallet'];
type Listed = Wallet['sends']['open'][number];

const row = (patch: Record<string, unknown> = {}): Listed =>
  ({ id: 'send-1', status: 'prepared', signedAt: null, clientRequestId: 'request-1', ...patch }) as unknown as Listed;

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
    expect(sparkSendCanBeTakenUp([row()], 'send-1')).toBe(true);
    expect(sparkSendCanBeTakenUp([row({ status: 'requested' })], 'send-1')).toBe(true);
    expect(sparkSendCanBeTakenUp([row({ clientRequestId: null })], 'send-1')).toBe(false);
    expect(sparkSendCanBeTakenUp([row({ status: 'signed', signedAt: '2026-12-01T10:00:00.000Z' })], 'send-1')).toBe(
      false,
    );
    expect(sparkSendCanBeTakenUp([row({ status: 'unknown' })], 'send-1')).toBe(false);
    expect(sparkSendCanBeTakenUp([row()], 'send-2')).toBe(false);
    expect(sparkSendCanBeTakenUp([], 'send-1')).toBe(false);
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
