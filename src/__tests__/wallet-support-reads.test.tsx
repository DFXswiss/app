// The first reads of a support page (src/components/wallet-support/support-reads.ts) and the slot that starts them
// (src/components/home/wallet-support.tsx). The slot starts the reads a page shows first while the pages' code is still
// on its way, so the data never waits for the code, also on the first support page of a fresh page load
// (docs/response-time-rule.md); the page then takes them, and reads anew only on its Try again. Each test of the slot
// loads it afresh (jest.resetModules), so the pages' code is not loaded yet when it shows. The pages' code is replaced
// by a page that takes its first read and shows what it got; the real pages take them in wallet-support.test.tsx.

import type { WalletSupportActions } from '../components/home/wallet/passkey-desk';
import { SupportReads } from '../components/wallet-support/support-reads';

const mockLoadTickets = jest.fn();
const mockLoadSupportIssue = jest.fn();
const mockGetUser = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  SupportChatContextProvider: ({ children }: { children: unknown }) => children,
  useSupportChatContext: () => ({ loadTickets: mockLoadTickets, loadSupportIssue: mockLoadSupportIssue }),
  useUser: () => ({ getUser: mockGetUser }),
}));
jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'LG' },
  StyledLoadingSpinner: () => <div data-testid="spinner" />,
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));
jest.mock('../components/wallet-support/wallet-support', () => {
  const { createElement, useEffect, useState } = jest.requireActual('react');
  const first: Record<string, string> = { support: 'tickets', 'support-new': 'account', 'support-ticket': 'ticket' };
  return {
    __esModule: true,
    default: function Page({
      page,
      reads,
    }: {
      page: string;
      reads: { take: (name: string, read: () => Promise<unknown>) => Promise<unknown> };
    }) {
      const [shown, setShown] = useState('loading');
      useEffect(() => {
        reads.take(first[page], () => Promise.resolve('read by the page')).then((value) => setShown(String(value)));
      }, []);
      return createElement('p', null, `${page}: ${shown}`);
    },
  };
});

const actions: WalletSupportActions = {
  account: 'account-1',
  open: jest.fn(),
  replace: jest.fn(),
  renewSignIn: jest.fn(),
};

// The slot and what the test needs beside it, loaded afresh: the pages' code is not loaded yet.
async function freshSlot() {
  jest.resetModules();
  const testing = await import('@testing-library/react/pure');
  const { WalletSupport } = await import('../components/home/wallet-support');
  const { chooseTicket } = await import('../components/wallet-support/support-memory');
  return { ...testing, WalletSupport, chooseTicket };
}

beforeEach(() => {
  mockLoadTickets.mockReset().mockResolvedValue(undefined);
  mockLoadSupportIssue.mockReset().mockResolvedValue(undefined);
  mockGetUser.mockReset().mockResolvedValue(undefined);
});

describe('the slot of the support pages on a fresh page load', () => {
  it('reads the tickets of the list while the code of the pages is still on its way', async () => {
    const { act, cleanup, render, screen, WalletSupport } = await freshSlot();
    mockLoadTickets.mockReturnValue(Promise.resolve('the tickets the slot read'));
    render(<WalletSupport page="support" actions={actions} />);
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
    expect(screen.queryByText(/^support:/)).not.toBeInTheDocument();
    expect(mockLoadTickets).toHaveBeenCalledTimes(1);
    // The code arrives: the page shows the read the slot started, and reads nothing itself.
    await act(async () => undefined);
    expect(await screen.findByText('support: the tickets the slot read')).toBeInTheDocument();
    expect(mockLoadTickets).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it('reads the account and the tickets of a new ticket side by side before the code is there', async () => {
    const { act, cleanup, render, screen, WalletSupport } = await freshSlot();
    mockGetUser.mockReturnValue(Promise.resolve('the account the slot read'));
    render(<WalletSupport page="support-new" actions={actions} />);
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
    expect(mockGetUser).toHaveBeenCalledTimes(1);
    expect(mockLoadTickets).toHaveBeenCalledTimes(1);
    await act(async () => undefined);
    expect(await screen.findByText('support-new: the account the slot read')).toBeInTheDocument();
    expect(mockGetUser).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it('reads the chosen ticket of the chat before the code is there, and nothing without one', async () => {
    const first = await freshSlot();
    first.chooseTicket('account-1', 'uid-7');
    mockLoadSupportIssue.mockReturnValue(Promise.resolve('the ticket the slot read'));
    first.render(<first.WalletSupport page="support-ticket" actions={actions} />);
    expect(first.screen.getByTestId('spinner')).toBeInTheDocument();
    expect(mockLoadSupportIssue).toHaveBeenCalledWith('uid-7');
    await first.act(async () => undefined);
    expect(await first.screen.findByText('support-ticket: the ticket the slot read')).toBeInTheDocument();
    first.cleanup();

    // Without a chosen ticket (a reload, a link) the chat gives way to the list: the slot reads no ticket.
    const second = await freshSlot();
    mockLoadSupportIssue.mockClear();
    second.render(<second.WalletSupport page="support-ticket" actions={actions} />);
    expect(mockLoadSupportIssue).not.toHaveBeenCalled();
    await second.act(async () => undefined);
    expect(await second.screen.findByText('support-ticket: read by the page')).toBeInTheDocument();
    second.cleanup();
  });
});

describe('the first reads of a support page', () => {
  it('gives the page the started read once; a later read is a new one', async () => {
    const reads = new SupportReads();
    const started = Promise.resolve('started');
    reads.start('tickets', () => started);
    const own = jest.fn(() => Promise.resolve('again'));
    expect(reads.take('tickets', own)).toBe(started);
    expect(own).not.toHaveBeenCalled();
    await expect(reads.take('tickets', own)).resolves.toBe('again');
    expect(own).toHaveBeenCalledTimes(1);
  });

  it('starts nothing when the page read first (its code was there already)', () => {
    const reads = new SupportReads();
    const own = jest.fn(() => Promise.resolve('page'));
    const slot = jest.fn(() => Promise.resolve('slot'));
    void reads.take('account', own);
    reads.start('account', slot);
    expect(own).toHaveBeenCalledTimes(1);
    expect(slot).not.toHaveBeenCalled();
  });

  it('gives a failed read to the page, and drops it quietly when no page takes it', async () => {
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    const reads = new SupportReads();
    reads.start('ticket', () => Promise.reject(new Error('offline')));
    reads.start('tickets', () => Promise.reject(new Error('offline')));
    await expect(reads.take('ticket', jest.fn())).rejects.toThrow('offline');
    await new Promise((resolve) => setTimeout(resolve, 0));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });
});
