// The support pages of the passkey wallet (src/components/wallet-support/): the list, a new ticket with the first e-mail
// address of the account, and the chat, through their slot (components/home/wallet-support.tsx) inside the wallet's real
// page frame (PasskeyWalletPage). @dfx.swiss/react is mocked (its ESM build does not load under this repo's test
// command): the support context answers as the SDK does, held in the test. Its submitMessage and retryMessage behave as
// those of @dfx.swiss/react 2.0.0-beta.9 (dist/contexts/support.context.js, dist/support-messages.js): see sdkSubmit
// below. The real test of the function runs against the real API in e2e-stack/specs/wallet-support.spec.ts.

// Renders the pages again after the SDK double changed its state, as a state change of the SDK's provider does.
let mockRefresh: () => void = () => undefined;
// The language of the settings, English unless a test chooses another one.
let mockLanguage = 'EN';

const mockChat = {
  tickets: [] as unknown[],
  supportIssue: undefined as unknown,
  loadTickets: jest.fn(),
  loadSupportIssue: jest.fn(),
  submitMessage: jest.fn(),
  retryMessage: jest.fn(),
  loadFileData: jest.fn(),
  setSync: jest.fn(),
};
// The SDK's plain request of a new ticket (useSupportChat().createIssue); the test's mock answers the ticket's uid.
const mockSupportChat = { createIssue: jest.fn() };
const mockUserContext = {
  user: undefined as { mail?: string } | undefined,
  updateMail: jest.fn(),
  isUserUpdating: false,
  reloadUser: jest.fn(),
};
const mockGetUser = jest.fn();
// The SDK's plain PUT of the first e-mail address (useUser().updateMail).
const mockUser = { updateMail: jest.fn() };

jest.mock('@dfx.swiss/react', () => {
  const { createContext, createElement, useContext, useEffect, useState } = jest.requireActual('react');
  // As the SDK: the support context exists only inside SupportChatContextProvider; outside it the hook answers
  // undefined and a page that reads it fails (the wallet page crashed so before it gave the provider). A change of the
  // SDK double's state renders the pages again (mockRefresh), as the provider's state does.
  const Provided = createContext(undefined);
  function SupportChatContextProvider({ children }: { children: unknown }) {
    const [version, setVersion] = useState(0);
    useEffect(() => {
      mockRefresh = () => setVersion((value: number) => value + 1);
    }, []);
    return createElement(Provided.Provider, { value: { version } }, children);
  }
  return {
    SupportChatContextProvider,
    useSupportChatContext: () => (useContext(Provided) ? mockChat : undefined),
    SupportIssueType: {
      GENERIC_ISSUE: 'GenericIssue',
      TRANSACTION_ISSUE: 'TransactionIssue',
      KYC_ISSUE: 'KycIssue',
      BUG_REPORT: 'BugReport',
    },
    SupportIssueReason: { OTHER: 'Other' },
    SupportIssueState: { CREATED: 'Created', PENDING: 'Pending', COMPLETED: 'Completed', CANCELED: 'Canceled' },
    SupportMessageStatus: { SENT: 'Sent', RECEIVED: 'Received', FAILED: 'Failed' },
    // The SDK's own pattern of an e-mail address (@dfx.swiss/core validations).
    Validations: {
      get Mail() {
        return { pattern: { value: /^[^@\s]+@([a-zA-Z\-0-9]+\.)+[a-zA-Z]{2,}$/, message: 'pattern' } };
      },
    },
    // A new ticket goes through the SDK's plain request, answered with the ticket; the test's mock answers its uid.
    useSupportChat: () => ({
      createIssue: (request: unknown) =>
        Promise.resolve(mockSupportChat.createIssue(request)).then((uid: unknown) => ({ uid })),
    }),
    useUserContext: () => mockUserContext,
    useUser: () => ({ getUser: mockGetUser, updateMail: mockUser.updateMail }),
  };
});
jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'LG' },
  StyledLoadingSpinner: () => <div data-testid="spinner" />,
}));
jest.mock('../config/labels', () => ({
  IssueTypeLabels: {
    GenericIssue: 'Generic issue',
    TransactionIssue: 'Transaction issue',
    KycIssue: 'KYC issue',
    BugReport: 'Bug report',
  },
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    language: { symbol: mockLanguage },
    translate: (namespace: string, text: string, values?: Record<string, string>) =>
      `${namespace === 'screens/support' ? '' : ''}${text.replace(/{{(\w+)}}/g, (_m, key: string) => values?.[key] ?? '')}`,
  }),
}));
jest.mock('../contexts/layout.context', () => ({ useLayoutContext: () => undefined }));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode, type JSX } from 'react';
import { preloadWalletSupport, WalletSupport } from '../components/home/wallet-support';
import type { SupportPage, WalletSupportActions } from '../components/home/wallet/passkey-desk';
import PasskeyWalletPage from '../components/home/wallet/passkey-wallet-page';
import {
  chooseTicket,
  chosenTicket,
  endMailCheck,
  forgetChosenTicket,
  pendingMailCheck,
  startMailCheck,
  ticketSeen,
  type MailCheckResult,
} from '../components/wallet-support/support-memory';
import WalletSupportScreen from '../components/wallet-support/wallet-support';
import * as attachment from '../util/attachment-type';
import * as utils from '../util/utils';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00];

function png(name = 'shot.png'): File {
  return new File([new Uint8Array(PNG)], name, { type: 'image/png' });
}

function html(name = 'x.png'): File {
  return new File(['<html></html>'], name, { type: 'image/png' });
}

function deferred<T = void>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// The DFX API's GET /v2/user answer with the capabilities the page of a new ticket goes by: with an address it takes a
// ticket; without one it asks for the address first (missingPrerequisite Email), which the account may set unless
// `canEditMail` is false (a KYC-terminated account).
function dfxAccount(mail?: string, canEditMail = true): { mail?: string; capabilities: unknown } {
  return mail
    ? { mail, capabilities: { canEditMail, createSupportTicket: { available: true } } }
    : { capabilities: { canEditMail, createSupportTicket: { available: false, missingPrerequisite: 'Email' } } };
}

// The SDK double's support state: the messages of the ticket it holds, changed as the SDK changes them.
type Message = { id: number; status?: string; author?: string; [field: string]: unknown };
function changeMessages(change: (messages: Message[]) => Message[]): void {
  const issue = mockChat.supportIssue as { messages: Message[] } | undefined;
  if (!issue) return;
  mockChat.supportIssue = { ...issue, messages: change(issue.messages) };
  mockRefresh();
}

// The requests of the SDK double still waiting for the DFX API, by the id of their message; answer() answers them.
const pending = new Map<number, (taken: boolean) => void>();
let lastId = 0;
let serverId = 1000;
// The SDK reads an attached file before it shows the message (mapFileToDataFile); a test may hold that read.
let fileRead: Promise<void> = Promise.resolve();

// As the SDK settles a message once the DFX API answered (support-messages.js, settleMessage): taken, it carries the
// API's answer, its id and the file name as the DFX API stores and answers it, `<isoDateTime>_<author>_<randomId>_<name>`
// (support-issue.service.ts, createMessage; support-issue-dto.mapper.ts), with the status Received; when the sync already
// brought the API's copy (that id), the SDK's copy is dropped. Refused, it keeps its id with the status Failed (Not sent,
// with Try again).
function settle(id: number, taken: boolean): void {
  pending.delete(id);
  if (!taken) {
    changeMessages((messages) =>
      messages.map((message) => (message.id === id ? { ...message, status: 'Failed' } : message)),
    );
    return;
  }
  const apiId = (serverId += 1);
  changeMessages((messages) => {
    if (messages.some((message) => message.id === apiId)) return messages.filter((message) => message.id !== id);
    return messages.map((message) => {
      if (message.id !== id) return message;
      const fileName =
        typeof message.fileName === 'string'
          ? `${new Date().toISOString()}_Customer_r${apiId}_${message.fileName}`
          : message.fileName;
      return { ...message, id: apiId, fileName, author: 'Customer', status: 'Received' };
    });
  });
}

// As the SDK's submitMessage: it shows the message at once as Sent with the next negative id (with a file, once it has
// read the file), starts the request and resolves at once, before the DFX API answers; it never rejects. The answer
// settles the message later (answer()).
function sdkSubmit(message?: string, files: File[] = []): Promise<void> {
  if (!mockChat.supportIssue) return Promise.resolve();
  const show = () => {
    // The SDK counts its ids down from -1 for each provider; a message the test planted as the SDK's took one of them.
    const ids = (mockChat.supportIssue as { messages: Message[] }).messages.map((planted) => planted.id);
    lastId = Math.min(lastId, ...ids) - 1;
    const id = lastId;
    changeMessages((messages) => [
      ...messages,
      { id, message, fileName: files[0]?.name, created: new Date(), status: 'Sent' },
    ]);
    pending.set(id, (taken) => settle(id, taken));
  };
  if (files.length > 0) void fileRead.then(show);
  else show();
  return Promise.resolve();
}

// As the SDK's retryMessage: it marks the message Sent again and resolves once the DFX API answered (it never rejects).
function sdkRetry(id: number): Promise<void> {
  changeMessages((messages) =>
    messages.map((message) =>
      message.id === id && message.status === 'Failed' ? { ...message, status: 'Sent' } : message,
    ),
  );
  return new Promise((resolve) =>
    pending.set(id, (taken) => {
      settle(id, taken);
      resolve();
    }),
  );
}

// The DFX API answers the request of the message `id`: taken, or refused.
async function answer(id: number, taken: boolean): Promise<void> {
  await act(async () => pending.get(id)?.(taken));
}

function actions(): WalletSupportActions & { open: jest.Mock; replace: jest.Mock; renewSignIn: jest.Mock } {
  return {
    account: 'account-1',
    open: jest.fn(),
    replace: jest.fn(),
    renewSignIn: jest.fn().mockResolvedValue(undefined),
  };
}

const onBack = jest.fn();
let current: { page: SupportPage; actions: WalletSupportActions };

function tree(): JSX.Element {
  return (
    <PasskeyWalletPage title={`route:${current.page}`} onBack={onBack} fit>
      <WalletSupport page={current.page} actions={current.actions} />
    </PasskeyWalletPage>
  );
}

let view: ReturnType<typeof render>;
async function show(page: SupportPage, given = actions()) {
  current = { page, actions: given };
  view = render(tree());
  await act(async () => undefined);
  return given;
}

// The SDK's context changed: the page renders again with it.
async function update(patch: Partial<typeof mockChat>): Promise<void> {
  Object.assign(mockChat, patch);
  await act(async () => view.rerender(tree()));
}

function heading(): HTMLElement {
  return screen.getByRole('heading', { level: 1 });
}

async function click(name: string | RegExp, root: HTMLElement = document.body): Promise<void> {
  await act(async () => {
    fireEvent.click(within(root).getByRole('button', { name }));
  });
}

async function choose(input: HTMLElement, files: File[]): Promise<void> {
  await act(async () => {
    fireEvent.change(input, { target: { files } });
  });
  // The content check reads the file (FileReader) before the page shows it.
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
}

// The value of a file input, which the browser holds (the path of the chosen file) until the page empties it.
function fileValue(input: HTMLElement): { value: string } {
  const held = { value: '' };
  Object.defineProperty(input, 'value', {
    configurable: true,
    get: () => held.value,
    set: (next: string) => {
      held.value = String(next);
    },
  });
  return held;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function ticket(fields: Record<string, unknown>): any {
  return {
    uid: 'a',
    type: 'GenericIssue',
    reason: 'Other',
    state: 'Created',
    created: '2026-12-16T15:42:00.000Z',
    messages: [],
    ...fields,
  };
}

// The pages' code, loaded once before the tests: the slot then shows a page at once (its first load is tested below
// and in wallet-support-reads.test.tsx).
beforeAll(async () => {
  await preloadWalletSupport();
});

beforeEach(() => {
  forgetChosenTicket();
  endMailCheck();
  mockLanguage = 'EN';
  onBack.mockReset();
  mockSupportChat.createIssue = jest.fn();
  pending.clear();
  lastId = 0;
  fileRead = Promise.resolve();
  Object.assign(mockChat, {
    tickets: [],
    supportIssue: undefined,
    loadTickets: jest.fn().mockResolvedValue(undefined),
    loadSupportIssue: jest.fn().mockResolvedValue(undefined),
    submitMessage: jest.fn(sdkSubmit),
    retryMessage: jest.fn(sdkRetry),
    loadFileData: jest.fn().mockResolvedValue(undefined),
    setSync: jest.fn(),
  });
  Object.assign(mockUserContext, {
    user: dfxAccount('name@example.com'),
    // As the SDK's updateMail: the PUT, then its own read of the account (dist/contexts/user.context.js).
    updateMail: jest.fn((mail: string) => mockUser.updateMail(mail).then(() => mockGetUser())),
    isUserUpdating: false,
    // As the SDK's reloadUser: it starts the read and resolves at once, never rejecting (dist/contexts/user.context.js).
    reloadUser: jest.fn().mockResolvedValue(undefined),
  });
  mockUser.updateMail = jest.fn().mockResolvedValue(undefined);
  // The DFX API's account: the one the user context holds, read anew by the page of a new ticket.
  mockGetUser.mockReset().mockImplementation(() => Promise.resolve(mockUserContext.user));
});

describe('the chosen ticket in the page memory', () => {
  it('belongs to its account and says once that its message was sent', () => {
    expect(chosenTicket('account-1')).toBeUndefined();
    chooseTicket('account-1', 'uid-1', 'name@example.com');
    expect(chosenTicket('account-1')).toEqual({ uid: 'uid-1', sentTo: 'name@example.com' });
    expect(chosenTicket('account-2')).toBeUndefined();
    ticketSeen('account-2');
    expect(chosenTicket('account-1')).toEqual({ uid: 'uid-1', sentTo: 'name@example.com' });
    ticketSeen('account-1');
    expect(chosenTicket('account-1')?.sentTo).toBeUndefined();
    expect(chosenTicket('account-1')?.uid).toBe('uid-1');
    chooseTicket('account-1', 'uid-2');
    expect(chosenTicket('account-1')?.sentTo).toBeUndefined();
    expect(chosenTicket('account-1')?.uid).toBe('uid-2');
    forgetChosenTicket();
    expect(chosenTicket('account-1')).toBeUndefined();
  });
});

describe('the check of the merge mail in the page memory', () => {
  it('belongs to its account and ends only with its own result', () => {
    const first = Promise.resolve<MailCheckResult>('unconfirmed');
    const second = Promise.resolve<MailCheckResult>({ mail: 'name@example.com' });
    expect(pendingMailCheck('account-1')).toBeUndefined();
    startMailCheck('account-1', 'name@example.com', first);
    expect(pendingMailCheck('account-1')).toEqual({ mail: 'name@example.com', result: first });
    expect(pendingMailCheck('account-2')).toBeUndefined();
    startMailCheck('account-1', 'name@example.com', second);
    // An older check that answers late leaves the newer one in place.
    endMailCheck(first);
    expect(pendingMailCheck('account-1')).toEqual({ mail: 'name@example.com', result: second });
    endMailCheck(second);
    expect(pendingMailCheck('account-1')).toBeUndefined();
    startMailCheck('account-1', 'name@example.com', first);
    endMailCheck();
    expect(pendingMailCheck('account-1')).toBeUndefined();
  });
});

describe('the support list (/wallet/support)', () => {
  it('shows still placeholders while the tickets load, then the empty list', async () => {
    const load = deferred();
    mockChat.loadTickets = jest.fn(() => load.promise);
    await show('support');
    const placeholder = screen.getByRole('status', { name: 'Loading tickets' });
    expect(placeholder).toHaveAttribute('aria-busy', 'true');
    expect(placeholder.querySelector('.animate-pulse, .animate-spin')).toBeNull();
    await act(async () => load.resolve());
    expect(
      screen.getByText(
        'No tickets yet. As soon as you write to us, you will find the conversation and our answers here.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading tickets' })).not.toBeInTheDocument();
  });

  it('lists the tickets newest first with their kind, date and state, and opens the chat of one', async () => {
    const given = await show('support');
    await update({
      tickets: [
        ticket({ uid: 'old', type: 'BugReport', state: 'Completed', created: '2026-12-01T18:03:00.000Z' }),
        ticket({ uid: 'new', created: '2026-12-16T15:42:00.000Z' }),
        ticket({ uid: 'tx', type: 'TransactionIssue', state: 'Canceled', created: '2026-12-10T10:00:00.000Z' }),
        ticket({ uid: 'kyc', type: 'KycIssue', state: 'Pending', created: '2026-12-12T10:00:00.000Z' }),
      ],
    });
    const rows = screen.getAllByRole('button').filter((button) => /Created on/.test(button.textContent ?? ''));
    expect(rows.map((row) => row.textContent)).toEqual([
      'Generic issueCreated on 16.12.2026Open',
      'KYC issueCreated on 12.12.2026Open',
      'Transaction issueCreated on 10.12.2026Completed',
      'Bug reportCreated on 01.12.2026Completed',
    ]);
    await act(async () => {
      fireEvent.click(rows[1]);
    });
    expect(chosenTicket('account-1')).toEqual({ uid: 'kyc', sentTo: undefined });
    expect(given.open).toHaveBeenCalledWith('support-ticket');
  });

  it('says when the tickets could not be loaded and loads them again', async () => {
    const again = deferred();
    mockChat.loadTickets = jest
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementation(() => again.promise);
    await show('support');
    expect(screen.getByRole('alert')).toHaveTextContent('Your tickets could not be loaded.');
    await click('Try again');
    expect(mockChat.loadTickets).toHaveBeenCalledTimes(2);
    // While they load again, the list shows its placeholder, not the failure of the load before.
    expect(screen.getByRole('status', { name: 'Loading tickets' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await act(async () => again.resolve());
    expect(screen.queryByRole('status', { name: 'Loading tickets' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('opens a new ticket and links the FAQ on docs.dfx.swiss in a new tab', async () => {
    const given = await show('support');
    await click(/Create ticket/);
    expect(given.open).toHaveBeenCalledWith('support-new');
    const faq = screen.getByRole('link', { name: /Frequently asked questions/ });
    expect(faq).toHaveAttribute('href', 'https://docs.dfx.swiss/en/faq.html');
    expect(faq).toHaveAttribute('target', '_blank');
    expect(faq).toHaveAttribute('rel', 'noopener noreferrer');
    expect(faq).toHaveTextContent('FAQ on docs.dfx.swiss, opens in a new tab');
    expect(heading()).toHaveTextContent('route:support');
  });

  it('links the FAQ in the language of the settings', async () => {
    mockLanguage = 'DE';
    await show('support');
    expect(screen.getByRole('link', { name: /Frequently asked questions/ })).toHaveAttribute(
      'href',
      'https://docs.dfx.swiss/de/faq.html',
    );
  });
});

describe('a new ticket (/wallet/support/new)', () => {
  const textarea = () => screen.getByRole('textbox', { name: 'Your message' });
  // The main button: Send, and Sending… while it sends.
  const sendButton = () => screen.getByRole('button', { name: /^(Send|Sending…)$/ });
  const fileInput = () => screen.getByTestId('wallet-support-file');

  // The page reads the account itself (the SDK's user context keeps no error of its own read).
  it('reads the account before it shows anything, and offers to try again when that fails', async () => {
    const first = deferred<unknown>();
    mockGetUser.mockReset().mockImplementationOnce(() => first.promise);
    await show('support-new');
    expect(screen.getByRole('status', { name: 'Loading your account' })).toBeInTheDocument();
    await act(async () => first.reject(new Error('500')));
    expect(screen.getByRole('alert')).toHaveTextContent('Your account could not be loaded.');
    expect(screen.queryByRole('status', { name: 'Loading your account' })).not.toBeInTheDocument();

    const second = deferred<unknown>();
    mockGetUser.mockImplementationOnce(() => second.promise);
    await click('Try again');
    expect(mockGetUser).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status', { name: 'Loading your account' })).toBeInTheDocument();
    await act(async () => second.resolve(dfxAccount('name@example.com')));
    expect(screen.getByRole('radiogroup', { name: 'Issue type' })).toBeInTheDocument();
    // The tickets were read once, on arrival; Try again of the account does not read them again.
    expect(mockChat.loadTickets).toHaveBeenCalledTimes(1);
  });

  // The response time rule (docs/response-time-rule.md): the requests a page waits for run side by side, so the tickets
  // are not read only after the account answered.
  it('reads the account and the tickets side by side on arrival', async () => {
    const account = deferred<unknown>();
    const load = deferred();
    mockGetUser.mockReset().mockImplementationOnce(() => account.promise);
    mockChat.loadTickets = jest.fn(() => load.promise);
    mockChat.tickets = [ticket({ uid: 'g', type: 'GenericIssue' })];
    await show('support-new');
    // Both requests are out before either answered.
    expect(mockGetUser).toHaveBeenCalledTimes(1);
    expect(mockChat.loadTickets).toHaveBeenCalledTimes(1);
    await act(async () => load.resolve());
    expect(screen.getByRole('status', { name: 'Loading your account' })).toBeInTheDocument();
    await act(async () => account.resolve(dfxAccount('name@example.com')));
    // The form shows the note at once: the tickets were there before the account.
    expect(screen.getByRole('radiogroup', { name: 'Issue type' })).toBeInTheDocument();
    expect(screen.getByText('You already have a ticket about this. Your message will be added to it.')).toBeVisible();
    expect(mockChat.loadTickets).toHaveBeenCalledTimes(1);
  });

  it('reads the tickets again with Try again when both reads of the arrival failed', async () => {
    mockGetUser.mockReset().mockRejectedValueOnce(new Error('500')).mockResolvedValue(dfxAccount('name@example.com'));
    mockChat.loadTickets = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    mockChat.tickets = [ticket({ uid: 'g', type: 'GenericIssue' })];
    await show('support-new');
    expect(screen.getByRole('alert')).toHaveTextContent('Your account could not be loaded.');
    await click('Try again');
    expect(mockChat.loadTickets).toHaveBeenCalledTimes(2);
    expect(screen.getByText('You already have a ticket about this. Your message will be added to it.')).toBeVisible();
  });

  // The DFX API decides what the page offers, by the capabilities of its GET /v2/user answer, not by the address
  // (CONTRIBUTING.md, "The single authority").
  it('shows the form when the DFX API takes a ticket from the account', async () => {
    mockGetUser.mockReset().mockResolvedValue(dfxAccount('name@example.com'));
    await show('support-new');
    expect(screen.getByRole('radiogroup', { name: 'Issue type' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'E-mail address' })).not.toBeInTheDocument();
  });

  it('asks for the first e-mail address when the DFX API asks for it, also beside an address it answers', async () => {
    mockGetUser.mockReset().mockResolvedValue({ ...dfxAccount(), mail: 'old@example.com' });
    await show('support-new');
    expect(screen.getByRole('textbox', { name: 'E-mail address' })).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Issue type' })).not.toBeInTheDocument();
  });

  it('says so instead of the e-mail steps when the account may not set an address', async () => {
    mockGetUser.mockReset().mockResolvedValue(dfxAccount(undefined, false));
    await show('support-new');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'This account cannot get an e-mail address, so no ticket can be sent from here.',
    );
    expect(screen.queryByRole('textbox', { name: 'E-mail address' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Issue type' })).not.toBeInTheDocument();
  });

  it('fails closed when the answer carries no capability the page knows, and Try again reads it anew', async () => {
    mockGetUser
      .mockReset()
      .mockResolvedValueOnce({ mail: 'name@example.com' })
      .mockResolvedValue(dfxAccount('name@example.com'));
    await show('support-new');
    expect(screen.getByRole('alert')).toHaveTextContent('Your account could not be loaded.');
    expect(screen.queryByRole('radiogroup', { name: 'Issue type' })).not.toBeInTheDocument();
    await click('Try again');
    expect(screen.getByRole('radiogroup', { name: 'Issue type' })).toBeInTheDocument();
  });

  it.each([
    ['takes a ticket without naming an address', { capabilities: { createSupportTicket: { available: true } } }],
    ['is empty (the SDK answers no account)', undefined],
    [
      'misses another prerequisite than the address',
      { capabilities: { canEditMail: true, createSupportTicket: { available: false, missingPrerequisite: 'Kyc' } } },
    ],
  ])('fails closed when the answer %s', async (_label, answer) => {
    mockGetUser.mockReset().mockResolvedValue(answer);
    await show('support-new');
    expect(screen.getByRole('alert')).toHaveTextContent('Your account could not be loaded.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Issue type' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'E-mail address' })).not.toBeInTheDocument();
  });

  it('offers no e-mail step when the answer does not say the account may set an address', async () => {
    mockGetUser.mockReset().mockResolvedValue({
      capabilities: { createSupportTicket: { available: false, missingPrerequisite: 'Email' } },
    });
    await show('support-new');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'This account cannot get an e-mail address, so no ticket can be sent from here.',
    );
    expect(screen.queryByRole('textbox', { name: 'E-mail address' })).not.toBeInTheDocument();
  });

  it('fails the merge step when the account read after the new sign-in may not set an address', async () => {
    mockUser.updateMail = jest.fn().mockRejectedValue({ statusCode: 409, code: 'ACCOUNT_MERGE_REQUESTED' });
    mockGetUser.mockReset().mockResolvedValueOnce(dfxAccount()).mockResolvedValueOnce(dfxAccount(undefined, false));
    await show('support-new');
    fireEvent.change(screen.getByRole('textbox', { name: 'E-mail address' }), {
      target: { value: 'name@example.com' },
    });
    await click('Next');
    await click('Confirm');
    await click('I have confirmed');
    expect(screen.getByRole('alert')).toHaveTextContent('That did not work. Please try again.');
    expect(screen.queryByText(/Your e-mail address is not confirmed yet/)).not.toBeInTheDocument();
  });

  it('offers the three kinds as one radio group, moved with the arrow keys', async () => {
    await show('support-new');
    const group = screen.getByRole('radiogroup', { name: 'Issue type' });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((radio) => radio.textContent)).toEqual([
      'Generic issueWallet, buying and selling',
      'Bug reportSomething does not work',
      'KYC issueIdentity and verification',
    ]);
    const checked = () => radios.map((radio) => radio.getAttribute('aria-checked'));
    expect(checked()).toEqual(['true', 'false', 'false']);
    expect(radios.map((radio) => radio.tabIndex)).toEqual([0, -1, -1]);
    fireEvent.keyDown(radios[0], { key: 'ArrowDown' });
    expect(checked()).toEqual(['false', 'true', 'false']);
    expect(radios[1]).toHaveFocus();
    fireEvent.keyDown(radios[1], { key: 'ArrowRight' });
    expect(checked()).toEqual(['false', 'false', 'true']);
    fireEvent.keyDown(radios[2], { key: 'ArrowRight' });
    expect(checked()).toEqual(['true', 'false', 'false']);
    fireEvent.keyDown(radios[0], { key: 'ArrowUp' });
    expect(checked()).toEqual(['false', 'false', 'true']);
    fireEvent.keyDown(radios[2], { key: 'ArrowLeft' });
    expect(checked()).toEqual(['false', 'true', 'false']);
    fireEvent.keyDown(radios[1], { key: 'a' });
    expect(checked()).toEqual(['false', 'true', 'false']);
    fireEvent.click(radios[0]);
    expect(checked()).toEqual(['true', 'false', 'false']);
    expect(heading()).toHaveTextContent('route:support-new');
  });

  it('says that a message joins a ticket exactly when the DFX API would add it there', async () => {
    const load = deferred();
    mockChat.loadTickets = jest.fn(() => load.promise);
    mockChat.tickets = [
      ticket({ uid: 'g', type: 'GenericIssue', state: 'Completed' }),
      ticket({ uid: 'k', type: 'KycIssue', transaction: { uid: 't', url: 'x' } }),
    ];
    await show('support-new');
    const note = 'You already have a ticket about this. Your message will be added to it.';
    // Not before this page loaded the account's tickets.
    expect(screen.queryByText(note)).not.toBeInTheDocument();
    await act(async () => load.resolve());
    expect(screen.getByRole('status')).toHaveTextContent(note);
    fireEvent.click(screen.getByRole('radio', { name: /KYC issue/ }));
    expect(screen.queryByText(note)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /Bug report/ }));
    expect(screen.queryByText(note)).not.toBeInTheDocument();
  });

  // A message that the DFX API adds to a ticket of the list goes as the plain request too (the chat context of the form
  // offers no other way here): the chat then loads that ticket by the uid the request answers.
  it('sends a message that joins a ticket of the list as the plain request', async () => {
    mockChat.tickets = [ticket({ uid: 'g', type: 'GenericIssue' })];
    mockSupportChat.createIssue = jest.fn().mockResolvedValue('g');
    const given = await show('support-new');
    expect(screen.getByRole('status')).toHaveTextContent(
      'You already have a ticket about this. Your message will be added to it.',
    );
    fireEvent.change(textarea(), { target: { value: 'One more question' } });
    await click('Send');
    await waitFor(() => expect(given.replace).toHaveBeenCalledWith('support-ticket', true));
    expect(mockSupportChat.createIssue).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'One more question', type: 'GenericIssue' }),
    );
    expect(chosenTicket('account-1')).toEqual({ uid: 'g', sentTo: 'name@example.com' });
  });

  it('shows no note when the tickets could not be loaded, and still sends', async () => {
    mockChat.loadTickets = jest.fn().mockRejectedValue(new Error('offline'));
    mockChat.tickets = [ticket({})];
    mockSupportChat.createIssue = jest.fn().mockResolvedValue('uid-without-list');
    const given = await show('support-new');
    // The form is there, only the note is not.
    expect(screen.getByRole('radiogroup', { name: 'Issue type' })).toBeInTheDocument();
    expect(mockChat.loadTickets).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByText('You already have a ticket about this. Your message will be added to it.'),
    ).not.toBeInTheDocument();
    fireEvent.change(textarea(), { target: { value: 'Hello' } });
    await click('Send');
    await waitFor(() => expect(given.replace).toHaveBeenCalledWith('support-ticket', true));
    expect(chosenTicket('account-1')).toEqual({ uid: 'uid-without-list', sentTo: 'name@example.com' });
  });

  it('sends the ticket with its kind as the name and the file, then the chat takes the place of the form', async () => {
    const created = deferred<string>();
    mockSupportChat.createIssue = jest.fn(() => created.promise);
    const given = await show('support-new');
    expect(sendButton()).toBeDisabled();
    fireEvent.change(textarea(), { target: { value: '   ' } });
    expect(sendButton()).toBeDisabled();
    expect(textarea()).toHaveAttribute('maxLength', '4000');
    expect(textarea()).toHaveAccessibleDescription('Never write your 12 words in a message. DFX never asks for them.');
    fireEvent.click(screen.getByRole('radio', { name: /Bug report/ }));
    fireEvent.change(textarea(), { target: { value: 'The camera stays black.' } });
    await choose(fileInput(), [png()]);
    expect(screen.getByText('shot.png')).toBeInTheDocument();

    await click('Send');
    expect(sendButton()).toBeDisabled();
    expect(sendButton()).toHaveTextContent('Sending…');
    expect(sendButton()).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'Remove attachment' })).toBeDisabled();
    // A second click while it sends sends nothing.
    fireEvent.click(sendButton());
    await waitFor(() => expect(mockSupportChat.createIssue).toHaveBeenCalled());
    fireEvent.click(sendButton());
    expect(mockSupportChat.createIssue).toHaveBeenCalledTimes(1);
    const [request] = mockSupportChat.createIssue.mock.calls[0];
    expect(request).toEqual({
      type: 'BugReport',
      reason: 'Other',
      name: 'Bug report',
      message: 'The camera stays black.',
      file: expect.stringMatching(/^data:image\/png;base64,/),
      fileName: 'shot.png',
    });
    await act(async () => created.resolve('uid-new'));
    expect(chosenTicket('account-1')).toEqual({ uid: 'uid-new', sentTo: 'name@example.com' });
    expect(given.replace).toHaveBeenCalledWith('support-ticket', true);
  });

  // The address of the note comes from the account the page read, not from the SDK's user context, which holds no user
  // when its own read failed.
  it('hands the address of the account it read to the chat, also when the user context holds no user', async () => {
    mockUserContext.user = undefined;
    mockGetUser.mockReset().mockResolvedValue(dfxAccount('read@example.com'));
    mockSupportChat.createIssue = jest.fn().mockResolvedValue('uid-read');
    await show('support-new');
    fireEvent.change(textarea(), { target: { value: 'Hello' } });
    await click('Send');
    await waitFor(() => expect(chosenTicket('account-1')).toEqual({ uid: 'uid-read', sentTo: 'read@example.com' }));
    view.unmount();
    mockChat.supportIssue = ticket({ uid: 'uid-read', messages: [] });
    await show('support-ticket');
    expect(screen.getByRole('status')).toHaveTextContent(
      'Your message has arrived. We will answer you here and then send you an e-mail to read@example.com.',
    );
  });

  it('keeps text and file after a failure and sends them again', async () => {
    const again = deferred<string>();
    mockSupportChat.createIssue = jest
      .fn()
      .mockRejectedValueOnce(new Error('500'))
      .mockImplementation(() => again.promise);
    const given = await show('support-new');
    fireEvent.change(textarea(), { target: { value: 'Hello' } });
    await choose(fileInput(), [png('beleg.png')]);
    await click('Send');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That did not work. Your message is still here, please try again.',
    );
    expect(textarea()).toHaveValue('Hello');
    expect(screen.getByText('beleg.png')).toBeInTheDocument();
    await click('Send');
    // While it is sent again, the failure of the send before does not show.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await act(async () => again.resolve('uid-2'));
    await waitFor(() => expect(given.replace).toHaveBeenCalledWith('support-ticket', true));
    expect(mockSupportChat.createIssue).toHaveBeenCalledTimes(2);
  });

  // React's strict mode mounts every page twice in development: the page still knows it is shown, so a sent ticket
  // opens its chat.
  it('opens the chat of a sent ticket also when React mounted the page twice', async () => {
    mockSupportChat.createIssue = jest.fn().mockResolvedValue('uid-strict');
    const given = actions();
    current = { page: 'support-new', actions: given };
    view = render(<StrictMode>{tree()}</StrictMode>);
    await act(async () => undefined);
    fireEvent.change(textarea(), { target: { value: 'Hello' } });
    await click('Send');
    await waitFor(() => expect(given.replace).toHaveBeenCalledWith('support-ticket', true));
    expect(chosenTicket('account-1')).toEqual({ uid: 'uid-strict', sentTo: 'name@example.com' });
  });

  // A second Try again while the tickets are still read again starts no second read of them.
  it('reads the tickets once more per failure, never twice at a time', async () => {
    const tickets = deferred();
    mockGetUser.mockReset().mockRejectedValue(new Error('500'));
    mockChat.loadTickets = jest
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementation(() => tickets.promise);
    await show('support-new');
    expect(screen.getByRole('alert')).toHaveTextContent('Your account could not be loaded.');
    await click('Try again');
    expect(mockChat.loadTickets).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('alert')).toHaveTextContent('Your account could not be loaded.');
    await click('Try again');
    expect(mockGetUser).toHaveBeenCalledTimes(3);
    expect(mockChat.loadTickets).toHaveBeenCalledTimes(2);
    await act(async () => tickets.resolve());
  });

  it('refuses a file that is no PDF, JPG or PNG, and removes a file', async () => {
    await show('support-new');
    const picked = fileValue(fileInput());
    picked.value = 'C:\\fakepath\\x.png';
    await choose(fileInput(), [html()]);
    expect(screen.getByRole('alert')).toHaveTextContent('This file does not work. Please choose a PDF, JPG or PNG.');
    expect(screen.queryByText('x.png')).not.toBeInTheDocument();
    // The input forgets each choice, so the same file can be chosen again.
    expect(picked.value).toBe('');
    await choose(fileInput(), []);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    picked.value = 'C:\\fakepath\\shot.png';
    await choose(fileInput(), [png()]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(picked.value).toBe('');
    await click('Remove attachment');
    expect(screen.queryByText('shot.png')).not.toBeInTheDocument();
    expect(picked.value).toBe('');
    // Attach file opens the browser's file choice.
    const opened = jest.spyOn(fileInput() as HTMLInputElement, 'click');
    await click(/Attach file/);
    expect(opened).toHaveBeenCalled();
  });

  // Only the newest choice of a file counts: the check of an earlier one that answers later is dropped.
  it('keeps the newest file when the check of an earlier choice answers last', async () => {
    const firstCheck = deferred<File | undefined>();
    const check = jest.spyOn(attachment, 'toAttachment').mockImplementationOnce(() => firstCheck.promise);
    await show('support-new');
    await choose(fileInput(), [png('first.png')]);
    await choose(fileInput(), [png('second.png')]);
    expect(screen.getByText('second.png')).toBeInTheDocument();
    await act(async () => firstCheck.resolve(png('first.png')));
    expect(screen.getByText('second.png')).toBeInTheDocument();
    expect(screen.queryByText('first.png')).not.toBeInTheDocument();
    check.mockRestore();
  });

  // A Send drops the choice of a file still checked: its file does not join the form while the ticket is sent.
  it('drops the file of a choice still checked when Send starts', async () => {
    const created = deferred<string>();
    mockSupportChat.createIssue = jest.fn(() => created.promise);
    const lateCheck = deferred<File | undefined>();
    const check = jest.spyOn(attachment, 'toAttachment').mockImplementationOnce(() => lateCheck.promise);
    await show('support-new');
    await choose(fileInput(), [png('late.png')]);
    fireEvent.change(textarea(), { target: { value: 'Hello' } });
    await click('Send');
    await waitFor(() => expect(mockSupportChat.createIssue).toHaveBeenCalled());
    expect(mockSupportChat.createIssue.mock.calls[0][0]).not.toHaveProperty('fileName');
    await act(async () => lateCheck.resolve(png('late.png')));
    expect(screen.queryByText('late.png')).not.toBeInTheDocument();
    check.mockRestore();
  });

  it('holds the way back while the ticket is sent, and shows the refusal on the form', async () => {
    const created = deferred<string>();
    mockSupportChat.createIssue = jest.fn(() => created.promise);
    await show('support-new');
    const back = () => screen.getByRole('button', { name: 'Back' });
    expect(back()).toBeEnabled();
    fireEvent.change(textarea(), { target: { value: 'Hello' } });
    await click('Send');
    expect(back()).toBeDisabled();
    // The whole form waits with it: the kinds, the message and Attach file.
    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled();
    expect(textarea()).toBeDisabled();
    expect(screen.getByRole('button', { name: /Attach file/ })).toBeDisabled();
    await act(async () => created.reject(new Error('refused')));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'That did not work. Your message is still here, please try again.',
    );
    expect(back()).toBeEnabled();
  });

  // The form gives the hold back when it goes while it sends, so the page frame it leaves never stays held.
  it('frees the way back of the page frame when the form goes while it sends', async () => {
    mockSupportChat.createIssue = jest.fn(() => new Promise<string>(() => undefined));
    await show('support-new');
    fireEvent.change(textarea(), { target: { value: 'Hello' } });
    await click('Send');
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    current = { ...current, page: 'support' };
    await act(async () => view.rerender(tree()));
    expect(screen.getByRole('heading', { name: 'Your tickets' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
  });

  it.each([
    ['an answer', 'resolve'],
    ['a refusal', 'reject'],
  ])('changes nothing on %s of the send after the page was left', async (_label, how) => {
    const created = deferred<string>();
    mockSupportChat.createIssue = jest.fn(() => created.promise);
    const given = await show('support-new');
    fireEvent.change(textarea(), { target: { value: 'Hello' } });
    await click('Send');
    view.unmount();
    await act(async () => (how === 'resolve' ? created.resolve('late') : created.reject(new Error('late'))));
    expect(given.replace).not.toHaveBeenCalled();
    expect(chosenTicket('account-1')).toBeUndefined();
  });

  describe('the first e-mail address', () => {
    const mailField = () => screen.getByRole('textbox', { name: 'E-mail address' });
    const backButton = () => screen.getByRole('button', { name: 'Back' });

    beforeEach(() => {
      mockUserContext.user = dfxAccount();
    });

    it('asks for the address first, checks it, and names the step in the bar', async () => {
      await show('support-new');
      expect(heading()).toHaveTextContent('E-mail address');
      expect(heading()).toHaveFocus();
      expect(document.title).toBe('E-mail address · DFX Web Wallet');
      expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
      expect(
        screen.getByText(
          'For a ticket we need your e-mail address. We will write to you there as soon as we have answered.',
        ),
      ).toBeInTheDocument();
      expect(mailField()).toHaveAttribute('placeholder', 'name@example.com');
      expect(mailField()).toHaveAttribute('type', 'email');
      const next = screen.getByRole('button', { name: 'Next' });
      expect(next).toBeDisabled();
      fireEvent.keyDown(mailField(), { key: 'Enter' });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();

      fireEvent.change(mailField(), { target: { value: 'name@beispiel' } });
      await click('Next');
      expect(screen.getByRole('alert')).toHaveTextContent('Please enter a valid e-mail address.');
      expect(mailField()).toHaveAttribute('aria-invalid', 'true');
      expect(mailField()).toHaveAccessibleDescription('Please enter a valid e-mail address.');

      // From the address the way back is the page's own.
      fireEvent.click(backButton());
      expect(onBack).toHaveBeenCalledTimes(1);

      fireEvent.change(mailField(), { target: { value: ' name@example.com ' } });
      fireEvent.keyDown(mailField(), { key: 'a' });
      await act(async () => {
        fireEvent.keyDown(mailField(), { key: 'Enter' });
      });
      expect(screen.getByText('Is this email address correct?')).toBeInTheDocument();
      expect(screen.getByText('name@example.com')).toBeInTheDocument();

      // Back and Change return to the address.
      await act(async () => fireEvent.click(backButton()));
      expect(mailField()).toHaveValue('name@example.com');
      expect(mailField()).toHaveAttribute('aria-invalid', 'false');
      await click('Next');
      await click('Change');
      expect(mailField()).toBeInTheDocument();
      expect(onBack).toHaveBeenCalledTimes(1);
    });

    async function toCheck(): Promise<void> {
      fireEvent.change(mailField(), { target: { value: 'name@example.com' } });
      await click('Next');
    }

    it('saves the address, reads the account again and goes on to the form', async () => {
      mockGetUser.mockReset().mockResolvedValueOnce(dfxAccount()).mockResolvedValueOnce(dfxAccount('name@example.com'));
      await show('support-new');
      await toCheck();
      await click('Confirm');
      expect(mockUser.updateMail).toHaveBeenCalledWith('name@example.com');
      // One read on arrival and one after the save: the address goes with the plain PUT, not the context's updateMail.
      expect(mockGetUser).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('radiogroup', { name: 'Issue type' })).toBeInTheDocument();
      expect(heading()).toHaveTextContent('route:support-new');
      // The chat of the ticket names the address the account answers, though the user context still holds none.
      mockSupportChat.createIssue = jest.fn().mockResolvedValue('uid-saved');
      fireEvent.change(screen.getByRole('textbox', { name: 'Your message' }), { target: { value: 'Hello' } });
      await click('Send');
      await waitFor(() => expect(chosenTicket('account-1')).toEqual({ uid: 'uid-saved', sentTo: 'name@example.com' }));
      // Back leaves the page again.
      fireEvent.click(backButton());
      expect(onBack).toHaveBeenCalledTimes(1);
    });

    // The step held the way back while it saved; once it gave way to the account's read, the way back is free again,
    // also when that read fails.
    it('frees the way back once the saved address gave way to the read of the account', async () => {
      mockGetUser.mockReset().mockResolvedValueOnce(dfxAccount()).mockRejectedValueOnce(new Error('500'));
      await show('support-new');
      await toCheck();
      await click('Confirm');
      expect(screen.getByRole('alert')).toHaveTextContent('Your account could not be loaded.');
      expect(backButton()).toBeEnabled();
    });

    // The DFX API takes the address with 202 when the account has another one already (another client set it meanwhile,
    // with 2FA): it only sends a code to the new address, and the account keeps its address. The page names that one.
    it('names the address the account has after a save that only sent a code', async () => {
      mockGetUser.mockReset().mockResolvedValueOnce(dfxAccount()).mockResolvedValueOnce(dfxAccount('old@example.com'));
      await show('support-new');
      await toCheck();
      await click('Confirm');
      expect(mockUser.updateMail).toHaveBeenCalledWith('name@example.com');
      expect(screen.getByRole('radiogroup', { name: 'Issue type' })).toBeInTheDocument();
      mockSupportChat.createIssue = jest.fn().mockResolvedValue('uid-kept');
      fireEvent.change(screen.getByRole('textbox', { name: 'Your message' }), { target: { value: 'Hello' } });
      await click('Send');
      await waitFor(() => expect(chosenTicket('account-1')).toEqual({ uid: 'uid-kept', sentTo: 'old@example.com' }));
    });

    // Another DFX account has the address and cannot be merged with this one (ACCOUNT_EXISTS): no mail was sent, and
    // every retry fails the same way, so the step says so and Change leads to another address.
    it('says that the address belongs to another account that cannot be merged, and Change leads on', async () => {
      mockUser.updateMail = jest
        .fn()
        .mockRejectedValue({ statusCode: 409, code: 'ACCOUNT_EXISTS', message: 'Account already exists' });
      await show('support-new');
      await toCheck();
      await click('Confirm');
      expect(screen.getByRole('alert')).toHaveTextContent(
        'This address belongs to another DFX account. Please use another address.',
      );
      expect(screen.queryByText('That did not work. Please try again.')).not.toBeInTheDocument();
      expect(screen.getByText('Is this email address correct?')).toBeInTheDocument();
      expect(heading()).toHaveTextContent('E-mail address');
      expect(mockUserContext.reloadUser).not.toHaveBeenCalled();
      expect(backButton()).toBeEnabled();
      await click('Change');
      expect(mailField()).toHaveValue('name@example.com');
      // The check of another address starts without the refusal of the one before.
      fireEvent.change(mailField(), { target: { value: 'other@example.com' } });
      await click('Next');
      expect(screen.getByText('Is this email address correct?')).toBeInTheDocument();
      expect(screen.getByText('other@example.com')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled();
    });

    it('holds the way back while the address is saved, and shows the answer on the step', async () => {
      const saved = deferred();
      const again = deferred();
      const third = deferred();
      mockUser.updateMail = jest
        .fn()
        .mockImplementationOnce(() => saved.promise)
        .mockImplementationOnce(() => again.promise)
        .mockImplementationOnce(() => third.promise);
      await show('support-new');
      await toCheck();
      await click('Confirm');
      expect(backButton()).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Change' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled();
      await act(async () => saved.reject({ statusCode: 400, message: 'Invalid' }));
      expect(screen.getByRole('alert')).toHaveTextContent('That did not work. Please try again.');
      expect(backButton()).toBeEnabled();
      // Back to the address and on to its check again: the failure of the step before does not show there.
      await act(async () => fireEvent.click(backButton()));
      expect(mailField()).toBeInTheDocument();
      await click('Next');
      expect(screen.getByText('Is this email address correct?')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      // Confirm again after a failure: while it saves, that failure does not show.
      await click('Confirm');
      await act(async () => again.reject({ statusCode: 400, message: 'Invalid' }));
      expect(screen.getByRole('alert')).toHaveTextContent('That did not work. Please try again.');
      await click('Confirm');
      expect(backButton()).toBeDisabled();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      await act(async () => third.reject({ statusCode: 400, message: 'Invalid' }));
      expect(mockUser.updateMail).toHaveBeenCalledTimes(3);
    });

    // The step gives the bar back when it goes another way than to the form: the route's title, and Back of the page.
    it('gives the bar back when the e-mail step goes', async () => {
      await show('support-new');
      await toCheck();
      expect(heading()).toHaveTextContent('E-mail address');
      current = { ...current, page: 'support' };
      await act(async () => view.rerender(tree()));
      expect(heading()).toHaveTextContent('route:support');
      fireEvent.click(backButton());
      expect(onBack).toHaveBeenCalledTimes(1);
    });

    // React's strict mode mounts every page twice in development: the step still knows it is shown, so a saved address
    // leads on to the form.
    it('goes on to the form after a save also when React mounted the step twice', async () => {
      let stored: string | undefined;
      mockGetUser.mockReset().mockImplementation(() => Promise.resolve(stored ? dfxAccount(stored) : dfxAccount()));
      mockUser.updateMail = jest.fn((mail: string) => {
        stored = mail;
        return Promise.resolve();
      });
      current = { page: 'support-new', actions: actions() };
      view = render(<StrictMode>{tree()}</StrictMode>);
      await act(async () => undefined);
      await toCheck();
      await click('Confirm');
      expect(screen.getByRole('radiogroup', { name: 'Issue type' })).toBeInTheDocument();
    });

    // The account has another address already: the page reads it, and the chat names that one.
    it('reads the account again and goes on with its address when it has one already', async () => {
      mockUser.updateMail = jest.fn().mockRejectedValue({ statusCode: 403, code: 'TFA_REQUIRED' });
      mockGetUser.mockReset().mockResolvedValueOnce(dfxAccount()).mockResolvedValueOnce(dfxAccount('old@example.com'));
      await show('support-new');
      await toCheck();
      await click('Confirm');
      expect(mockUserContext.reloadUser).not.toHaveBeenCalled();
      expect(mockGetUser).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('radiogroup', { name: 'Issue type' })).toBeInTheDocument();
      mockSupportChat.createIssue = jest.fn().mockResolvedValue('uid-old');
      fireEvent.change(screen.getByRole('textbox', { name: 'Your message' }), { target: { value: 'Hello' } });
      await click('Send');
      await waitFor(() => expect(chosenTicket('account-1')).toEqual({ uid: 'uid-old', sentTo: 'old@example.com' }));
    });

    it.each([['another refusal', { statusCode: 400, message: 'Invalid' }]])(
      'stays in the wallet and offers to try again after %s',
      async (_label, refusal) => {
        mockUser.updateMail = jest.fn().mockRejectedValue(refusal);
        await show('support-new');
        await toCheck();
        await click('Confirm');
        expect(screen.getByRole('alert')).toHaveTextContent('That did not work. Please try again.');
        expect(screen.getByText('Is this email address correct?')).toBeInTheDocument();
      },
    );

    // A merged account: the DFX API refuses the session (401 with switchToCode). In the app the SDK then drops the DFX
    // session and the wallet locks (wallet.context.tsx), which this test of the page alone does not render; the page
    // itself opens neither the form nor the merge step and reads no account, so nothing goes on over the refused session;
    // until the wallet locks, the step says that it did not work and offers both of its buttons again.
    it('opens nothing and reads no account after the refusal of a merged account', async () => {
      mockUser.updateMail = jest.fn().mockRejectedValue({ statusCode: 401, switchToCode: 'master' });
      await show('support-new');
      await toCheck();
      const reads = mockGetUser.mock.calls.length;
      await click('Confirm');
      expect(screen.queryByRole('radiogroup', { name: 'Issue type' })).not.toBeInTheDocument();
      expect(screen.queryByText(/There is already a DFX account/)).not.toBeInTheDocument();
      expect(mockUserContext.reloadUser).not.toHaveBeenCalled();
      expect(mockGetUser).toHaveBeenCalledTimes(reads);
      expect(screen.getByRole('alert')).toHaveTextContent('That did not work. Please try again.');
      expect(screen.getByText('Is this email address correct?')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Change' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled();
      expect(backButton()).toBeEnabled();
    });

    describe('when another DFX account has the address', () => {
      beforeEach(() => {
        mockUser.updateMail = jest.fn().mockRejectedValue({
          statusCode: 409,
          code: 'ACCOUNT_MERGE_REQUESTED',
          message: 'Account already exists - account merge request sent',
        });
      });

      async function toMerge(): Promise<void> {
        await toCheck();
        await click('Confirm');
      }

      it('asks to confirm the mail; Back returns to the check', async () => {
        await show('support-new');
        await toCheck();
        // The visitor's focus is on Confirm when the step changes its name: the heading takes it, so a screen reader
        // announces the new name (PasskeyWalletPage, SendPageStep.name).
        const confirm = screen.getByRole('button', { name: 'Confirm' });
        confirm.focus();
        expect(confirm).toHaveFocus();
        await act(async () => fireEvent.click(confirm));
        expect(heading()).toHaveTextContent('Confirm e-mail');
        expect(heading()).toHaveFocus();
        expect(
          screen.getByText(
            'There is already a DFX account for this address. We have just sent you an e-mail. Click the link in it and then come back here.',
          ),
        ).toBeInTheDocument();
        backButton().focus();
        await act(async () => fireEvent.click(backButton()));
        expect(screen.getByText('Is this email address correct?')).toBeInTheDocument();
        expect(heading()).toHaveTextContent('E-mail address');
        expect(heading()).toHaveFocus();
      });

      it('signs in again, reads the account and goes on to the form once the mail is confirmed', async () => {
        const given = await show('support-new');
        await toMerge();
        mockGetUser.mockResolvedValueOnce(dfxAccount()).mockResolvedValueOnce(dfxAccount('name@example.com'));
        await click('I have confirmed');
        expect(given.renewSignIn).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Your e-mail address is not confirmed yet. Please click the link in our e-mail.',
        );
        // As the SDK's reloadUser, which reads the account (getUser): every read of the account is counted.
        mockUserContext.reloadUser.mockImplementation(() => mockGetUser());
        const reads = mockGetUser.mock.calls.length;
        await click('I have confirmed');
        expect(given.renewSignIn).toHaveBeenCalledTimes(2);
        // The account is read once after the new sign-in: the page's own read.
        expect(mockGetUser).toHaveBeenCalledTimes(reads + 1);
        expect(screen.getByRole('radiogroup', { name: 'Issue type' })).toBeInTheDocument();
        // The chat names the confirmed address.
        mockSupportChat.createIssue = jest.fn().mockResolvedValue('uid-merged');
        fireEvent.change(screen.getByRole('textbox', { name: 'Your message' }), { target: { value: 'Hello' } });
        await click('Send');
        await waitFor(() =>
          expect(chosenTicket('account-1')).toEqual({ uid: 'uid-merged', sentTo: 'name@example.com' }),
        );
      });

      it('names the address the DFX API answers after the merge mail, not the one typed', async () => {
        await show('support-new');
        await toMerge();
        mockGetUser.mockResolvedValueOnce(dfxAccount('merged@example.com'));
        await click('I have confirmed');
        expect(screen.getByRole('radiogroup', { name: 'Issue type' })).toBeInTheDocument();
        mockSupportChat.createIssue = jest.fn().mockResolvedValue('uid-merged');
        fireEvent.change(screen.getByRole('textbox', { name: 'Your message' }), { target: { value: 'Hello' } });
        await click('Send');
        await waitFor(() =>
          expect(chosenTicket('account-1')).toEqual({ uid: 'uid-merged', sentTo: 'merged@example.com' }),
        );
      });

      it('holds the way back while the merge mail is checked', async () => {
        const signedIn = deferred();
        const given = actions();
        given.renewSignIn = jest.fn(() => signedIn.promise);
        await show('support-new', given);
        await toMerge();
        expect(backButton()).toBeEnabled();
        await click('I have confirmed');
        expect(backButton()).toBeDisabled();
        mockGetUser.mockResolvedValueOnce(dfxAccount());
        await act(async () => signedIn.resolve());
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Your e-mail address is not confirmed yet. Please click the link in our e-mail.',
        );
        expect(backButton()).toBeEnabled();
        // I have confirmed again: while it checks, the answer of the check before does not show.
        const again = deferred();
        given.renewSignIn = jest.fn(() => again.promise);
        await click('I have confirmed');
        expect(backButton()).toBeDisabled();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        mockGetUser.mockResolvedValueOnce(dfxAccount());
        await act(async () => again.resolve());
        expect(screen.getByRole('alert')).toHaveTextContent('Your e-mail address is not confirmed yet.');
      });

      it('offers to try again when the new sign-in fails', async () => {
        const given = await show('support-new');
        await toMerge();
        given.renewSignIn.mockRejectedValueOnce(new Error('DFX down'));
        await click('I have confirmed');
        expect(screen.getByRole('alert')).toHaveTextContent('That did not work. Please try again.');
        // Only the page's own read on arrival: no account is read after the failed sign-in.
        expect(mockGetUser).toHaveBeenCalledTimes(1);
        // Back to the check of the address: the failure of the merge step does not show there.
        await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Back' })));
        expect(screen.getByText('Is this email address correct?')).toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      });

      it.each([
        ['an answer', 'resolve'],
        ['a refusal', 'reject'],
      ])('changes nothing on %s after the page was left', async (_label, how) => {
        const renewed = deferred();
        const given = await show('support-new');
        await toMerge();
        given.renewSignIn.mockImplementation(() => renewed.promise);
        mockGetUser.mockResolvedValue(dfxAccount('name@example.com'));
        await click('I have confirmed');
        view.unmount();
        await act(async () => (how === 'resolve' ? renewed.resolve() : renewed.reject(new Error('late'))));
        expect(mockUserContext.reloadUser).not.toHaveBeenCalled();
      });

      // The new DFX sign-in mounts the wallet's page afresh (the browser run of passkey-wallet-support.spec.ts showed
      // it): the page that shows then carries on with the check of the page before it.
      describe('after the new sign-in mounted the page afresh', () => {
        async function remountDuringCheck(account?: string, beforeRemount?: () => void) {
          const renewed = deferred();
          const given = await show('support-new');
          await toMerge();
          given.renewSignIn.mockImplementation(() => renewed.promise);
          await click('I have confirmed');
          view.unmount();
          beforeRemount?.();
          await show('support-new', account ? { ...actions(), account } : given);
          return renewed;
        }

        it('keeps the step of the merge mail and says that the mail is not confirmed yet', async () => {
          mockGetUser.mockResolvedValue(dfxAccount());
          const renewed = await remountDuringCheck();
          expect(heading()).toHaveTextContent('Confirm e-mail');
          expect(screen.getByText('name@example.com')).toBeInTheDocument();
          expect(screen.getByRole('button', { name: 'I have confirmed' })).toBeDisabled();
          await act(async () => renewed.resolve());
          expect(screen.getByRole('alert')).toHaveTextContent(
            'Your e-mail address is not confirmed yet. Please click the link in our e-mail.',
          );
          expect(screen.getByRole('button', { name: 'I have confirmed' })).toBeEnabled();
          expect(pendingMailCheck('account-1')).toBeUndefined();
        });

        // The page that shows after the new sign-in reads the account itself: confirmed, it has the address, and the
        // form follows at once.
        it('goes on to the form once the mail is confirmed', async () => {
          const renewed = await remountDuringCheck(undefined, () =>
            mockGetUser.mockResolvedValue(dfxAccount('name@example.com')),
          );
          expect(screen.getByRole('radiogroup', { name: 'Issue type' })).toBeInTheDocument();
          await act(async () => renewed.resolve());
          expect(screen.getByRole('radiogroup', { name: 'Issue type' })).toBeInTheDocument();
        });

        it('offers to try again when the new sign-in failed', async () => {
          const renewed = await remountDuringCheck();
          await act(async () => renewed.reject(new Error('DFX down')));
          expect(screen.getByRole('alert')).toHaveTextContent('That did not work. Please try again.');
          expect(heading()).toHaveTextContent('Confirm e-mail');
        });

        it('leaves the check to its own wallet account', async () => {
          await remountDuringCheck('account-2');
          expect(heading()).toHaveTextContent('E-mail address');
          expect(screen.getByRole('textbox', { name: 'E-mail address' })).toHaveValue('');
        });

        // The check answers after the page that started it was gone and before the new one mounted: the page that shows
        // then still finds it in the page memory and shows its result on the step of the merge mail.
        it('shows the result of a check that answered between the two pages', async () => {
          mockGetUser.mockResolvedValue(dfxAccount());
          const renewed = deferred();
          const given = await show('support-new');
          await toMerge();
          given.renewSignIn.mockImplementation(() => renewed.promise);
          await click('I have confirmed');
          view.unmount();
          await act(async () => renewed.resolve());
          expect(pendingMailCheck('account-1')).toBeDefined();
          await show('support-new', given);
          expect(heading()).toHaveTextContent('Confirm e-mail');
          expect(screen.getByText('name@example.com')).toBeInTheDocument();
          expect(screen.getByRole('alert')).toHaveTextContent(
            'Your e-mail address is not confirmed yet. Please click the link in our e-mail.',
          );
          expect(screen.getByRole('button', { name: 'I have confirmed' })).toBeEnabled();
          expect(pendingMailCheck('account-1')).toBeUndefined();
        });
      });
    });

    // The account has an address already (TFA_REQUIRED): a page that was left meanwhile reads no account again.
    it('reads no account again when the answer of the save comes after the page was left', async () => {
      const saved = deferred();
      mockUser.updateMail = jest.fn(() => saved.promise);
      await show('support-new');
      await toCheck();
      await click('Confirm');
      view.unmount();
      await act(async () => saved.reject({ statusCode: 403, code: 'TFA_REQUIRED' }));
      expect(mockGetUser).toHaveBeenCalledTimes(1);
    });
  });
});

describe('the chat (/wallet/support/ticket)', () => {
  const composer = () => screen.getByRole('textbox', { name: 'Message' });
  const send = () => screen.getByRole('button', { name: 'Send' });

  it('gives way to the list without a chosen ticket', async () => {
    const given = await show('support-ticket');
    expect(given.replace).toHaveBeenCalledWith('support', false);
    expect(mockChat.loadSupportIssue).not.toHaveBeenCalled();
    expect(mockChat.setSync).not.toHaveBeenCalled();
  });

  it('loads only the chosen ticket, asks for news while open and names the bar after the ticket', async () => {
    chooseTicket('account-1', 'b');
    // The SDK still holds the ticket of an earlier visit: it never shows.
    mockChat.supportIssue = ticket({ uid: 'a', messages: [{ id: 1, message: 'Earlier ticket', created: new Date() }] });
    const load = deferred();
    mockChat.loadSupportIssue = jest.fn(() => load.promise);
    await show('support-ticket');
    expect(mockChat.loadSupportIssue).toHaveBeenCalledWith('b');
    expect(mockChat.setSync).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole('status', { name: 'Loading the ticket' })).toBeInTheDocument();
    expect(screen.queryByText('Earlier ticket')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Message' })).not.toBeInTheDocument();

    await act(async () => load.resolve());
    expect(screen.queryByText('Earlier ticket')).not.toBeInTheDocument();
    // The visitor moved on to Back while the ticket loaded: once the chat names itself after the ticket's kind, the
    // heading takes the focus, so a screen reader announces the new name.
    screen.getByRole('button', { name: 'Back' }).focus();
    await update({
      supportIssue: ticket({
        uid: 'b',
        type: 'BugReport',
        messages: [{ id: 5, message: 'New ticket', created: new Date('2026-12-17T09:27:00.000Z') }],
      }),
    });
    expect(screen.getByText('New ticket')).toBeInTheDocument();
    expect(heading()).toHaveTextContent('Bug report');
    expect(heading()).toHaveFocus();
    expect(document.title).toBe('Bug report · DFX Web Wallet');
    expect(screen.getByText('Open')).toBeInTheDocument();

    view.unmount();
    expect(mockChat.setSync).toHaveBeenLastCalledWith(false);
  });

  it('shows the messages by day, names the support, renders text as text and offers to send again', async () => {
    chooseTicket('account-1', 'a');
    mockChat.supportIssue = ticket({
      messages: [
        { id: 1, message: 'I bought Bitcoin <b>yesterday</b>.', created: new Date(2026, 11, 16, 16, 42) },
        { id: 6, author: 'Anna', message: 'We look into it.', created: new Date(2026, 11, 16, 17, 0) },
        { id: 2, author: 'Anna', message: 'Your transfer arrived.', created: new Date(2026, 11, 17, 9, 15) },
        { id: 3, author: 'Anna', message: 'The Bitcoin are on their way.', created: new Date(2026, 11, 17, 9, 16) },
        { id: 4, author: 'Customer', message: 'Thank you.', created: new Date(2026, 11, 17, 9, 21) },
        { id: -1, message: 'Not through', status: 'Failed', created: new Date(2026, 11, 17, 9, 22) },
      ],
    });
    await show('support-ticket');
    expect(screen.getByText('Wednesday, December 16')).toBeInTheDocument();
    expect(screen.getByText('Thursday, December 17')).toBeInTheDocument();
    // The support is named once before its messages of each day.
    expect(screen.getAllByText('Support')).toHaveLength(2);
    expect(screen.getByText('I bought Bitcoin <b>yesterday</b>.')).toBeInTheDocument();
    expect(document.querySelector('b')).toBeNull();
    const failed = screen.getByRole('alert');
    expect(failed).toHaveTextContent('Not sent');
    await click('Try again', failed);
    expect(mockChat.retryMessage).toHaveBeenCalledWith(-1);
  });

  // The address comes with the chosen ticket from the page that sent it, never from the SDK's user context, which may
  // hold no user or another address.
  it('says after a send that the message arrived and names the address the page sent it with, once', async () => {
    chooseTicket('account-1', 'a', 'sent@example.com');
    mockUserContext.user = undefined;
    mockChat.supportIssue = ticket({ messages: [] });
    await show('support-ticket');
    expect(screen.getByRole('status')).toHaveTextContent(
      'Your message has arrived. We will answer you here and then send you an e-mail to sent@example.com.',
    );
    view.unmount();
    expect(chosenTicket('account-1')?.sentTo).toBeUndefined();
    // Opened again, the chat says it no more.
    await show('support-ticket');
    expect(screen.queryByText(/Your message has arrived/)).not.toBeInTheDocument();
  });

  it.each(['Completed', 'Canceled'])('says that a %s ticket opens again with a new message', async (state) => {
    chooseTicket('account-1', 'a', 'sent@example.com');
    mockChat.supportIssue = ticket({ state, messages: [] });
    await show('support-ticket');
    expect(screen.getByText('This ticket is closed. Just keep writing and it will open again.')).toBeInTheDocument();
    expect(screen.queryByText(/Your message has arrived/)).not.toBeInTheDocument();
    expect(screen.getByText('Completed')).toBeInTheDocument();
  });

  // The DFX API opens a closed ticket again when the customer writes; the SDK's sync reads only the messages, so the chat
  // takes the reopening from the customer's message that the API took, not from a message still on its way or refused.
  it('shows a closed ticket as open once the DFX API took a new message of the customer', async () => {
    chooseTicket('account-1', 'a');
    const old = { id: 1, author: 'Customer', message: 'Before', created: new Date(2026, 11, 16, 9, 0) };
    mockChat.supportIssue = ticket({ state: 'Completed', messages: [old] });
    await show('support-ticket');
    const note = 'This ticket is closed. Just keep writing and it will open again.';
    expect(screen.getByText(note)).toBeInTheDocument();
    const onWay = { id: -2, message: 'On its way', status: 'Sent', created: new Date(2026, 11, 17, 9, 0) };
    const refused = { id: -3, message: 'Refused', status: 'Failed', created: new Date(2026, 11, 17, 9, 1) };
    const support = { id: 5, author: 'Anna', message: 'From the support', created: new Date(2026, 11, 17, 9, 2) };
    await update({ supportIssue: ticket({ state: 'Completed', messages: [old, onWay, refused, support] }) });
    expect(screen.getByText(note)).toBeInTheDocument();
    expect(screen.getByText('Completed')).toBeInTheDocument();
    const taken = { id: 7, author: 'Customer', message: 'On its way', status: 'Received', created: onWay.created };
    await update({ supportIssue: ticket({ state: 'Completed', messages: [old, taken, refused, support] }) });
    expect(screen.queryByText(note)).not.toBeInTheDocument();
    expect(screen.getByText('Open')).toBeInTheDocument();
    expect(screen.queryByText('Completed')).not.toBeInTheDocument();
    // It stays open with the next sync.
    const more = { id: 8, author: 'Anna', message: 'Thanks', created: new Date(2026, 11, 17, 9, 5) };
    await update({ supportIssue: ticket({ state: 'Completed', messages: [old, taken, refused, support, more] }) });
    expect(screen.queryByText(note)).not.toBeInTheDocument();
  });

  it('keeps an open ticket open when a message arrives', async () => {
    chooseTicket('account-1', 'a');
    mockChat.supportIssue = ticket({ messages: [] });
    await show('support-ticket');
    const mine = { id: 3, author: 'Customer', message: 'Hello', status: 'Received', created: new Date(2026, 11, 17) };
    await update({ supportIssue: ticket({ messages: [mine] }) });
    expect(screen.getByText('Open')).toBeInTheDocument();
    expect(screen.queryByText(/This ticket is closed/)).not.toBeInTheDocument();
  });

  it('says when the ticket could not be loaded and loads it again', async () => {
    chooseTicket('account-1', 'a');
    const again = deferred();
    mockChat.loadSupportIssue = jest
      .fn()
      .mockRejectedValueOnce(new Error('404'))
      .mockImplementation(() => again.promise);
    await show('support-ticket');
    expect(screen.getByRole('alert')).toHaveTextContent('The ticket could not be loaded.');
    await update({ supportIssue: ticket({ messages: [] }) });
    await click('Try again');
    expect(mockChat.loadSupportIssue).toHaveBeenCalledTimes(2);
    // While it loads again, the chat shows its placeholder, not the failure of the load before.
    expect(screen.getByRole('status', { name: 'Loading the ticket' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await act(async () => again.resolve());
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument();
  });

  it('keeps Send disabled for a message of spaces only', async () => {
    chooseTicket('account-1', 'a');
    mockChat.supportIssue = ticket({ messages: [] });
    await show('support-ticket');
    fireEvent.change(composer(), { target: { value: '   ' } });
    expect(send()).toBeDisabled();
    fireEvent.click(send());
    expect(mockChat.submitMessage).not.toHaveBeenCalled();
  });

  it('sends text and a file, keeps nothing in the input line, and refuses a wrong file', async () => {
    chooseTicket('account-1', 'a');
    mockChat.supportIssue = ticket({ messages: [] });
    await show('support-ticket');
    expect(send()).toBeDisabled();
    expect(composer()).toHaveAttribute('maxLength', '4000');
    fireEvent.change(composer(), { target: { value: 'Thanks' } });
    await click('Send');
    expect(mockChat.submitMessage).toHaveBeenCalledWith('Thanks', []);
    expect(composer()).toHaveValue('');
    // The SDK shows the message at once; the next one, while the first is still on its way, is a message of its own.
    expect(screen.getByText('Thanks')).toBeInTheDocument();
    fireEvent.change(composer(), { target: { value: 'Again' } });
    await click('Send');
    expect(mockChat.submitMessage).toHaveBeenCalledTimes(2);
    expect(mockChat.submitMessage).toHaveBeenLastCalledWith('Again', []);
    await answer(-1, true);
    await answer(-2, true);

    const input = screen.getByTestId('wallet-support-chat-file');
    const picked = fileValue(input);
    picked.value = 'C:\\fakepath\\x.png';
    await choose(input, [html()]);
    expect(screen.getByRole('alert')).toHaveTextContent('This file does not work. Please choose a PDF, JPG or PNG.');
    // The input forgets each choice, so the same file can be chosen again.
    expect(picked.value).toBe('');
    await choose(input, []);
    picked.value = 'C:\\fakepath\\photo.png';
    await choose(input, [png('photo.png')]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('photo.png')).toBeInTheDocument();
    expect(picked.value).toBe('');
    await click('Remove attachment');
    await choose(input, [png('photo.png')]);
    fireEvent.change(composer(), { target: { value: '  ' } });
    await click('Send');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(mockChat.submitMessage).toHaveBeenLastCalledWith(undefined, [
      expect.objectContaining({ name: 'photo.png' }),
    ]);
    // The input line keeps nothing; the file shows in the message the SDK shows.
    expect(screen.queryByRole('button', { name: 'Remove attachment' })).not.toBeInTheDocument();
    expect(within(screen.getByTestId('wallet-support-messages')).getByText('photo.png')).toBeInTheDocument();
    const opened = jest.spyOn(input as HTMLInputElement, 'click');
    await click('Attach file');
    expect(opened).toHaveBeenCalled();
  });

  // A message of the customer holds the way back while the SDK shows it as Sent, until the DFX API answered (taken, or
  // Not sent with Try again), so that mark is never left behind; Try again of such a message holds it the same way. The
  // SDK's send resolves before that answer, so the hold cannot wait for that call.
  it('holds the way back while a message or its Try again is on its way', async () => {
    chooseTicket('account-1', 'a');
    const failed = { id: -1, message: 'Not through', status: 'Failed', created: new Date(2026, 11, 17, 9, 22) };
    mockChat.supportIssue = ticket({ messages: [failed] });
    await show('support-ticket');
    const back = () => screen.getByRole('button', { name: 'Back' });
    expect(back()).toBeEnabled();
    fireEvent.change(composer(), { target: { value: 'Hello' } });
    await click('Send');
    await expect(mockChat.submitMessage.mock.results[0].value).resolves.toBeUndefined();
    expect(back()).toBeDisabled();
    // Refused: the SDK marks it Not sent; the way back is free again.
    await answer(-2, false);
    expect(back()).toBeEnabled();
    expect(screen.getAllByRole('alert')).toHaveLength(2);
    await click('Try again', screen.getAllByRole('alert')[0]);
    expect(mockChat.retryMessage).toHaveBeenCalledWith(-1);
    expect(back()).toBeDisabled();
    // A second message while the first is still on its way keeps the hold until both answered.
    fireEvent.change(composer(), { target: { value: 'Again' } });
    await click('Send');
    await answer(-1, true);
    expect(back()).toBeDisabled();
    await answer(-3, true);
    expect(back()).toBeEnabled();
  });

  // With a file, the SDK shows the message only once it has read the file; the page holds from Send already.
  it('holds the way back from the send of a file until the SDK shows and settles its message', async () => {
    chooseTicket('account-1', 'a');
    mockChat.supportIssue = ticket({ messages: [] });
    const read = deferred();
    fileRead = read.promise;
    await show('support-ticket');
    const back = () => screen.getByRole('button', { name: 'Back' });
    await choose(screen.getByTestId('wallet-support-chat-file'), [png('photo.png')]);
    await click('Send');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.queryByText('photo.png')).not.toBeInTheDocument();
    expect(back()).toBeDisabled();
    await act(async () => read.resolve());
    expect(screen.getByText('photo.png')).toBeInTheDocument();
    expect(back()).toBeDisabled();
    await answer(-1, true);
    expect(back()).toBeEnabled();
  });

  // Two sends of a file of the same name: the first settles (the API's id and stamped name) while the file of the second
  // is read. The second send's message still ends its hold once it shows, and the way back is free once it settled.
  it('frees the way back after a second send of a file of the same name whose first settled during the read', async () => {
    chooseTicket('account-1', 'a');
    mockChat.supportIssue = ticket({ messages: [] });
    await show('support-ticket');
    const back = () => screen.getByRole('button', { name: 'Back' });
    await choose(screen.getByTestId('wallet-support-chat-file'), [png('image.png')]);
    await click('Send');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.getByText('image.png')).toBeInTheDocument();
    const read = deferred();
    fileRead = read.promise;
    await choose(screen.getByTestId('wallet-support-chat-file'), [png('image.png')]);
    await click('Send');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    await answer(-1, true);
    expect(screen.getByText(/_Customer_r\d+_image\.png$/)).toBeInTheDocument();
    expect(back()).toBeDisabled();
    await act(async () => read.resolve());
    expect(back()).toBeDisabled();
    await answer(-2, true);
    expect(back()).toBeEnabled();
  });

  // The sync brings the API's copy of an earlier message with the same file while the file of a send is read, and the
  // SDK then drops its own copy: the hold of the send lasts until this send's message shows, and ends after it settled.
  it("keeps the hold of a file send while the sync brings an earlier message's copy, until its own message shows", async () => {
    chooseTicket('account-1', 'a');
    mockChat.supportIssue = ticket({ messages: [] });
    await show('support-ticket');
    const back = () => screen.getByRole('button', { name: 'Back' });
    await choose(screen.getByTestId('wallet-support-chat-file'), [png('image.png')]);
    await click('Send');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    const read = deferred();
    fileRead = read.promise;
    await choose(screen.getByTestId('wallet-support-chat-file'), [png('image.png')]);
    await click('Send');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    const copy = {
      id: serverId + 1,
      author: 'Customer',
      fileName: `2026-12-24T10:00:00.000Z_Customer_sync_image.png`,
      status: 'Received',
      created: new Date(),
    };
    await act(async () => changeMessages((messages) => [...messages, copy]));
    expect(back()).toBeDisabled();
    await answer(-1, true);
    expect(screen.queryByText('image.png')).not.toBeInTheDocument();
    expect(back()).toBeDisabled();
    await act(async () => read.resolve());
    expect(screen.getByText('image.png')).toBeInTheDocument();
    expect(back()).toBeDisabled();
    await answer(-2, true);
    expect(back()).toBeEnabled();
  });

  // An earlier message that settles while the SDK still reads the file of a later send does not end that send's hold.
  it('keeps the hold of a file send when an earlier message settles during the read', async () => {
    chooseTicket('account-1', 'a');
    mockChat.supportIssue = ticket({ messages: [] });
    await show('support-ticket');
    const back = () => screen.getByRole('button', { name: 'Back' });
    fireEvent.change(composer(), { target: { value: 'First' } });
    await click('Send');
    const read = deferred();
    fileRead = read.promise;
    await choose(screen.getByTestId('wallet-support-chat-file'), [png('photo.png')]);
    await click('Send');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    await answer(-1, true);
    expect(screen.queryByText('photo.png')).not.toBeInTheDocument();
    expect(back()).toBeDisabled();
    await act(async () => read.resolve());
    expect(screen.getByText('photo.png')).toBeInTheDocument();
    expect(back()).toBeDisabled();
  });

  // A message of the customer without that file that arrives during the read (the SDK's sync, sent from the main app)
  // does not end the hold of a file send.
  it('keeps the hold of a file send when a message without its file arrives during the read', async () => {
    chooseTicket('account-1', 'a');
    mockChat.supportIssue = ticket({ messages: [] });
    await show('support-ticket');
    const back = () => screen.getByRole('button', { name: 'Back' });
    const read = deferred();
    fileRead = read.promise;
    await choose(screen.getByTestId('wallet-support-chat-file'), [png('photo.png')]);
    await click('Send');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    await act(async () =>
      changeMessages((messages) => [
        ...messages,
        { id: 2000, author: 'Customer', message: 'From the main app', status: 'Received', created: new Date() },
      ]),
    );
    expect(screen.getByText('From the main app')).toBeInTheDocument();
    expect(back()).toBeDisabled();
    await act(async () => read.resolve());
    expect(screen.getByText('photo.png')).toBeInTheDocument();
    expect(back()).toBeDisabled();
  });

  // The note of a refused file goes with the next send.
  it('clears the note of a refused file once the next message is sent', async () => {
    chooseTicket('account-1', 'a');
    mockChat.supportIssue = ticket({ messages: [] });
    await show('support-ticket');
    await choose(screen.getByTestId('wallet-support-chat-file'), [html()]);
    expect(screen.getByRole('alert')).toHaveTextContent('This file does not work. Please choose a PDF, JPG or PNG.');
    fireEvent.change(composer(), { target: { value: 'After' } });
    await click('Send');
    expect(screen.getByText('After')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // A file that can no longer be read gives no message: the hold of its send ends, and text and file stay with the alert.
  it('frees the way back and keeps text and file with the alert when the file of a send cannot be read', async () => {
    chooseTicket('account-1', 'a');
    mockChat.supportIssue = ticket({ messages: [] });
    fileRead = new Promise<void>(() => undefined);
    await show('support-ticket');
    fireEvent.change(composer(), { target: { value: 'See the file' } });
    await choose(screen.getByTestId('wallet-support-chat-file'), [png('moved.png')]);
    const unreadable = jest.spyOn(utils, 'toBase64').mockRejectedValueOnce(new Error('NotFoundError'));
    await click('Send');
    expect(unreadable).toHaveBeenCalledWith(expect.objectContaining({ name: 'moved.png' }));
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
    expect(mockChat.submitMessage).not.toHaveBeenCalled();
    expect(composer()).toHaveValue('See the file');
    expect(screen.getByText('moved.png')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'That did not work. Your message is still here, please try again.',
    );
    // The next Send reads the file and sends it; the alert goes.
    await click('Send');
    await waitFor(() => expect(mockChat.submitMessage).toHaveBeenCalledTimes(1));
    expect(mockChat.submitMessage).toHaveBeenLastCalledWith('See the file', [
      expect.objectContaining({ name: 'moved.png' }),
    ]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    unreadable.mockRestore();
  });

  // While the page reads the file of a Send, the input line waits: a second Send cannot send the same message twice, and
  // after the read the next message sends as its own.
  it('allows no second Send while the file of a send is read, and sends the next message after it', async () => {
    chooseTicket('account-1', 'a');
    mockChat.supportIssue = ticket({ messages: [] });
    const fileOfSend = deferred<string | undefined>();
    const read = jest.spyOn(utils, 'toBase64').mockImplementationOnce(() => fileOfSend.promise);
    await show('support-ticket');
    fireEvent.change(composer(), { target: { value: 'See the file' } });
    await choose(screen.getByTestId('wallet-support-chat-file'), [png('photo.png')]);
    await click('Send');
    expect(send()).toBeDisabled();
    expect(composer()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Attach file' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove attachment' })).toBeDisabled();
    await click('Send');
    expect(read).toHaveBeenCalledTimes(1);
    expect(mockChat.submitMessage).not.toHaveBeenCalled();
    await act(async () => fileOfSend.resolve('data:image/png;base64,'));
    expect(mockChat.submitMessage).toHaveBeenCalledTimes(1);
    expect(mockChat.submitMessage).toHaveBeenLastCalledWith('See the file', [
      expect.objectContaining({ name: 'photo.png' }),
    ]);
    expect(composer()).toBeEnabled();
    fireEvent.change(composer(), { target: { value: 'Next' } });
    await click('Send');
    expect(mockChat.submitMessage).toHaveBeenCalledTimes(2);
    expect(mockChat.submitMessage).toHaveBeenLastCalledWith('Next', []);
    read.mockRestore();
  });

  // Nothing of the support pages is stored on the device: the chosen ticket and its address live in the page memory.
  it('stores nothing on the device when a ticket is sent and chosen and a message of its chat is sent', async () => {
    const stored = () =>
      [window.localStorage, window.sessionStorage].map((store) =>
        Array.from({ length: store.length }, (_, index) => {
          const key = store.key(index) as string;
          return [key, store.getItem(key)];
        }),
      );
    const before = stored();
    mockSupportChat.createIssue = jest.fn().mockResolvedValue('uid-kept');
    await show('support-new');
    fireEvent.change(screen.getByRole('textbox', { name: 'Your message' }), { target: { value: 'Hello' } });
    await click('Send');
    await waitFor(() => expect(chosenTicket('account-1')?.uid).toBe('uid-kept'));
    view.unmount();
    mockChat.supportIssue = ticket({ uid: 'uid-kept', messages: [] });
    await show('support-ticket');
    fireEvent.change(composer(), { target: { value: 'Again' } });
    await click('Send');
    await answer(-1, true);
    view.unmount();
    expect(stored()).toEqual(before);
  });

  // A chat left while it reads the file of a Send sends nothing.
  it('sends nothing when the chat goes while the file of a send is read', async () => {
    chooseTicket('account-1', 'a');
    mockChat.supportIssue = ticket({ messages: [] });
    const fileOfSend = deferred<string | undefined>();
    const read = jest.spyOn(utils, 'toBase64').mockImplementationOnce(() => fileOfSend.promise);
    await show('support-ticket');
    fireEvent.change(composer(), { target: { value: 'See the file' } });
    await choose(screen.getByTestId('wallet-support-chat-file'), [png('photo.png')]);
    await click('Send');
    expect(read).toHaveBeenCalledTimes(1);
    view.unmount();
    await act(async () => fileOfSend.resolve('data:image/png;base64,'));
    expect(mockChat.submitMessage).not.toHaveBeenCalled();
    read.mockRestore();
  });

  // Only the newest choice of a file counts: the check of an earlier one that answers later is dropped.
  it('keeps the newest file when the check of an earlier choice answers last', async () => {
    chooseTicket('account-1', 'a');
    mockChat.supportIssue = ticket({ messages: [] });
    const firstCheck = deferred<File | undefined>();
    const check = jest.spyOn(attachment, 'toAttachment').mockImplementationOnce(() => firstCheck.promise);
    await show('support-ticket');
    const input = screen.getByTestId('wallet-support-chat-file');
    await choose(input, [png('first.png')]);
    await choose(input, [png('second.png')]);
    expect(screen.getByText('second.png')).toBeInTheDocument();
    await act(async () => firstCheck.resolve(png('first.png')));
    expect(screen.getByText('second.png')).toBeInTheDocument();
    expect(screen.queryByText('first.png')).not.toBeInTheDocument();
    check.mockRestore();
  });

  // A Send drops the choice of a file still checked: its file does not join the input line after the message went.
  it('drops the file of a choice still checked when Send starts', async () => {
    chooseTicket('account-1', 'a');
    mockChat.supportIssue = ticket({ messages: [] });
    const lateCheck = deferred<File | undefined>();
    const check = jest.spyOn(attachment, 'toAttachment').mockImplementationOnce(() => lateCheck.promise);
    await show('support-ticket');
    await choose(screen.getByTestId('wallet-support-chat-file'), [png('late.png')]);
    fireEvent.change(composer(), { target: { value: 'Hello' } });
    await click('Send');
    expect(mockChat.submitMessage).toHaveBeenLastCalledWith('Hello', []);
    await act(async () => lateCheck.resolve(png('late.png')));
    expect(screen.queryByText('late.png')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove attachment' })).not.toBeInTheDocument();
    check.mockRestore();
  });

  // The chat gives the hold back when it goes while a message is on its way, so the page frame never stays held.
  it('frees the way back of the page frame when the chat goes while a message is on its way', async () => {
    chooseTicket('account-1', 'a');
    mockChat.supportIssue = ticket({ messages: [] });
    await show('support-ticket');
    expect(heading()).toHaveTextContent('Generic issue');
    fireEvent.change(composer(), { target: { value: 'Hello' } });
    await click('Send');
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    current = { ...current, page: 'support' };
    await act(async () => view.rerender(tree()));
    expect(screen.getByRole('heading', { name: 'Your tickets' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
    // The frame takes the route's title again, without the ticket's name and state.
    expect(heading()).toHaveTextContent('route:support');
    expect(screen.queryByText('Open')).not.toBeInTheDocument();
  });

  it('saves an attachment from the page memory, loading it first when needed', async () => {
    chooseTicket('account-1', 'a');
    const loadFile = deferred();
    mockChat.loadFileData = jest
      .fn()
      .mockImplementationOnce(() => loadFile.promise)
      .mockResolvedValue(undefined);
    mockChat.supportIssue = ticket({
      messages: [
        { id: 1, fileName: 'Beleg.pdf', created: new Date(2026, 11, 17, 9, 21) },
        {
          id: 2,
          fileName: 'shot.png',
          file: { url: 'blob:http://localhost/123', type: 'image/png', size: 10, file: '' },
          created: new Date(2026, 11, 17, 9, 22),
        },
      ],
    });
    await show('support-ticket');
    const link = screen.getByRole('link', { name: /shot\.png/ });
    expect(link).toHaveAttribute('href', 'blob:http://localhost/123');
    // A click saves the file under its name; it opens no tab.
    expect(link).toHaveAttribute('download', 'shot.png');
    expect(link).not.toHaveAttribute('target');
    // At rest only the symbol and the name show; the action is named for a screen reader only.
    expect(link).toHaveAccessibleName('shot.png Download file');
    expect(within(link).getByText('Download file')).toHaveClass('sr-only');

    const load = screen.getByRole('button', { name: 'Beleg.pdf Load' });
    expect(within(load).getByText('Load')).toHaveClass('sr-only');
    await act(async () => fireEvent.click(load));
    expect(mockChat.loadFileData).toHaveBeenCalledWith(1);
    expect(within(load).getByText('Loading…')).not.toHaveClass('sr-only');
    expect(load).toBeDisabled();
    await act(async () => loadFile.reject(new Error('404')));
    expect(within(load).getByText('Download failed')).not.toHaveClass('sr-only');
    expect(load).not.toHaveTextContent('Load');
    await act(async () => fireEvent.click(load));
    expect(within(load).getByText('Load')).toHaveClass('sr-only');
  });

  it('announces a new message of the support and follows the end unless the customer reads further up', async () => {
    chooseTicket('account-1', 'a');
    const messages = [{ id: 1, message: 'Hello', created: new Date(2026, 11, 17, 9, 0) }];
    mockChat.supportIssue = ticket({ messages });
    await show('support-ticket');
    const box = screen.getByTestId('wallet-support-frame').firstElementChild as HTMLDivElement;
    Object.defineProperty(box, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(box, 'clientHeight', { configurable: true, value: 300 });
    const live = document.querySelector('[aria-live="polite"]') as HTMLElement;
    expect(live).toHaveTextContent('');

    await update({
      supportIssue: ticket({
        messages: [
          ...messages,
          { id: 2, author: 'Anna', message: 'We answered.', created: new Date(2026, 11, 17, 9, 5) },
        ],
      }),
    });
    expect(live).toHaveTextContent('New message from support: We answered.');
    expect(box.scrollTop).toBe(1000);

    // Reading further up: a new message does not move the chat.
    box.scrollTop = 100;
    fireEvent.scroll(box);
    await update({
      supportIssue: ticket({
        messages: [
          ...messages,
          { id: 2, author: 'Anna', message: 'We answered.', created: new Date(2026, 11, 17, 9, 5) },
          { id: 3, author: 'Anna', fileName: 'Answer.pdf', created: new Date(2026, 11, 17, 9, 6) },
        ],
      }),
    });
    expect(live).toHaveTextContent('New message from support: Answer.pdf');
    expect(box.scrollTop).toBe(100);

    // Back at the end, it follows again; a message of the customer is not announced.
    box.scrollTop = 690;
    fireEvent.scroll(box);
    await update({
      supportIssue: ticket({
        messages: [
          ...messages,
          { id: 2, author: 'Anna', message: 'We answered.', created: new Date(2026, 11, 17, 9, 5) },
          { id: 3, author: 'Anna', fileName: 'Answer.pdf', created: new Date(2026, 11, 17, 9, 6) },
          { id: 4, message: 'Thanks', created: new Date(2026, 11, 17, 9, 7) },
          { id: 5, author: 'Anna', created: new Date(2026, 11, 17, 9, 8) },
        ],
      }),
    });
    expect(live).toHaveTextContent('New message from support:');
    expect(box.scrollTop).toBe(1000);
    await update({
      supportIssue: ticket({
        messages: [
          ...messages,
          { id: 2, author: 'Anna', message: 'We answered.', created: new Date(2026, 11, 17, 9, 5) },
          { id: 3, author: 'Anna', fileName: 'Answer.pdf', created: new Date(2026, 11, 17, 9, 6) },
          { id: 4, message: 'Thanks', created: new Date(2026, 11, 17, 9, 7) },
          { id: 5, author: 'Anna', created: new Date(2026, 11, 17, 9, 8) },
          { id: 6, message: 'Bye', created: new Date(2026, 11, 17, 9, 9) },
        ],
      }),
    });
    expect(live).toHaveTextContent(/^New message from support:$/);
  });

  it('moves to the end when the customer sends, also while reading further up', async () => {
    chooseTicket('account-1', 'a');
    const messages = [{ id: 1, author: 'Anna', message: 'Hello', created: new Date(2026, 11, 17, 9, 0) }];
    mockChat.supportIssue = ticket({ messages });
    await show('support-ticket');
    const box = screen.getByTestId('wallet-support-frame').firstElementChild as HTMLDivElement;
    Object.defineProperty(box, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(box, 'clientHeight', { configurable: true, value: 300 });
    box.scrollTop = 100;
    fireEvent.scroll(box);
    fireEvent.change(composer(), { target: { value: 'My answer' } });
    await act(async () => fireEvent.click(send()));
    // The SDK shows the sent message at once: the chat follows it to the end.
    expect(screen.getByText('My answer')).toBeInTheDocument();
    expect(box.scrollTop).toBe(1000);
  });
});

describe('the slot the desk frames (components/home/wallet-support.tsx)', () => {
  it('loads the support pages and shows the asked one', async () => {
    const given = actions();
    render(<WalletSupport page="support" actions={given} />);
    expect(await screen.findByRole('heading', { name: 'Your tickets' })).toBeInTheDocument();
    await waitFor(() => expect(mockChat.loadTickets).toHaveBeenCalled());
  });

  // Only the chat reads a ticket: the list and the form read none, also while a chosen ticket is in the page memory.
  it.each(['support', 'support-new'] as const)('reads no ticket on %s while a ticket is chosen', async (page) => {
    chooseTicket('account-1', 'a');
    await show(page);
    expect(mockChat.loadTickets).toHaveBeenCalled();
    expect(mockChat.loadSupportIssue).not.toHaveBeenCalled();
  });

  // The wallet requests the code on arrival (walletSupportCode), and the slot then uses that same request.
  it('requests the code of the support pages once', async () => {
    const first = preloadWalletSupport();
    expect(preloadWalletSupport()).toBe(first);
    expect((await first).default).toBe(WalletSupportScreen);
  });
});
