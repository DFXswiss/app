// Component tests for the support chat (src/screens/chat.screen.tsx): loading the conversation, the
// messages with their replies, reactions, states and files, the linked transaction and the message input.
//
// @dfx.swiss/react and @dfx.swiss/react-components are fully mocked (their ESM build does not load under
// this repo's test command), as are the app hooks the screen reads its session and layout from.

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { JSX } from 'react';
import ChatScreen from 'src/screens/chat.screen';

const mockNavigate = jest.fn();
const mockSetSync = jest.fn();
const mockLoadSupportIssue = jest.fn();
const mockHandleEmojiClick = jest.fn();
const mockSubmitMessage = jest.fn();
const mockLoadFileData = jest.fn();
const mockGetTransactionByUid = jest.fn();
const mockStoreSet = jest.fn();
const mockUseLayoutOptions = jest.fn();

const mockState: {
  supportIssue?: any;
  isLoading: boolean;
  params: { id?: string };
  storedUid?: string;
} = { isLoading: false, params: {} };

jest.mock('@dfx.swiss/react', () => ({
  SupportMessageStatus: { SENT: 'Sent', RECEIVED: 'Received', FAILED: 'Failed' },
  TransactionState: { UNASSIGNED: 'Unassigned', COMPLETED: 'Completed' },
  TransactionType: { BUY: 'Buy', SELL: 'Sell' },
  useSupportChatContext: () => ({
    supportIssue: mockState.supportIssue,
    isLoading: mockState.isLoading,
    loadSupportIssue: mockLoadSupportIssue,
    handleEmojiClick: mockHandleEmojiClick,
    setSync: mockSetSync,
    submitMessage: mockSubmitMessage,
    loadFileData: mockLoadFileData,
  }),
  useTransaction: () => ({ getTransactionByUid: mockGetTransactionByUid }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  AssetIconVariant: { BTC: 'BTC', ETH: 'ETH' },
  DfxAssetIcon: ({ asset }: { asset: string }) => <span>asset-icon {asset}</span>,
  DfxIcon: () => <span>help-icon</span>,
  IconSize: { LG: 'LG' },
  IconVariant: { HELP: 'Help' },
  SpinnerSize: { MD: 'MD', LG: 'LG' },
  SpinnerVariant: { LIGHT_MODE: 'LightMode' },
  StyledCollapsible: ({ titleContent, children }: { titleContent: JSX.Element; children: JSX.Element }) => (
    <div>
      {titleContent}
      {children}
    </div>
  ),
  StyledLoadingSpinner: () => <span>spinner</span>,
  StyledVerticalStack: ({ children }: { children: JSX.Element }) => <div>{children}</div>,
}));

jest.mock('react-router-dom', () => ({ useParams: () => mockState.params }));
jest.mock('src/config/labels', () => ({
  IssueTypeLabels: { GenericIssue: 'Generic issue' },
  toPaymentStateLabel: (state: string) => `state ${state}`,
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en',
    translate: (_ns: string, key: string) => key,
    translateError: (key: string) => `error ${key}`,
  }),
}));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('src/hooks/session-store.hook', () => ({
  useSessionStore: () => ({ supportIssueUid: { get: () => mockState.storedUid, set: mockStoreSet } }),
}));
jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => mockUseLayoutOptions(options),
}));
jest.mock('src/screens/transaction.screen', () => ({ TxInfo: () => <div>tx-info</div> }));

const scrollIntoView = jest.fn();

function message(overrides: Record<string, unknown>) {
  return {
    id: 1,
    author: 'Customer',
    message: 'text',
    created: new Date('2026-01-05T10:00:00Z'),
    status: 'Received',
    ...overrides,
  };
}

function issue(messages: unknown[], overrides: Record<string, unknown> = {}) {
  return { uid: 'issue-uid', type: 'GenericIssue', messages, ...overrides };
}

function textarea(): HTMLTextAreaElement {
  return screen.getByPlaceholderText('Write a message...') as HTMLTextAreaElement;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeAll(() => {
  // jsdom does not lay out, so it has no scrollIntoView; the screen scrolls to the newest message.
  Element.prototype.scrollIntoView = scrollIntoView;
});

beforeEach(() => {
  jest.clearAllMocks();
  mockLoadSupportIssue.mockResolvedValue(undefined);
  mockState.supportIssue = issue([]);
  mockState.isLoading = false;
  mockState.params = {};
  mockState.storedUid = 'issue-uid';
});

describe('ChatScreen loading', () => {
  it('stores the issue of the link and moves to the plain chat route', () => {
    mockState.params = { id: 'linked-uid' };
    mockState.storedUid = undefined;

    render(<ChatScreen />);

    expect(mockStoreSet).toHaveBeenCalledWith('linked-uid');
    expect(mockNavigate).toHaveBeenCalledWith('/support/chat', { replace: true });
    expect(mockLoadSupportIssue).not.toHaveBeenCalled();
  });

  it('loads the stored issue and stops syncing when it closes', () => {
    const { unmount } = render(<ChatScreen />);

    expect(mockSetSync).toHaveBeenCalledWith(true);
    expect(mockLoadSupportIssue).toHaveBeenCalledWith('issue-uid');

    unmount();
    expect(mockSetSync).toHaveBeenLastCalledWith(false);
  });

  it('goes to the issue form when the stored issue cannot be loaded', async () => {
    mockLoadSupportIssue.mockRejectedValue(new Error('not found'));

    render(<ChatScreen />);

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/support/issue', { replace: true }));
  });

  // The chat of a mail link: one failed answer that can pass (a network error or a 5xx) must not send the customer to
  // the form of a new issue.
  it('asks for the stored issue again after a failed answer that can pass, and stays in the chat', async () => {
    mockLoadSupportIssue.mockRejectedValueOnce({ statusCode: 503, message: 'Service Unavailable' });

    render(<ChatScreen />);

    await waitFor(() => expect(mockLoadSupportIssue).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(mockLoadSupportIssue).toHaveBeenLastCalledWith('issue-uid');
    expect(mockNavigate).not.toHaveBeenCalledWith('/support/issue', { replace: true });
  });

  it('asks once after a refusal and goes to the issue form', async () => {
    mockLoadSupportIssue.mockRejectedValue({ statusCode: 403, message: 'Forbidden' });

    render(<ChatScreen />);

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/support/issue', { replace: true }));
    expect(mockLoadSupportIssue).toHaveBeenCalledTimes(1);
  });

  it('goes nowhere when the stored issue fails after the chat was left', async () => {
    let fail: (error: unknown) => void = () => undefined;
    mockLoadSupportIssue.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
    const { unmount } = render(<ChatScreen />);
    expect(mockLoadSupportIssue).toHaveBeenCalledTimes(1);

    unmount();
    mockNavigate.mockClear();
    await act(async () => fail({ statusCode: 403, message: 'Forbidden' }));

    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('goes to the issue form without an issue', () => {
    mockState.storedUid = undefined;

    render(<ChatScreen />);

    expect(mockNavigate).toHaveBeenCalledWith('/support/issue', { replace: true });
    expect(mockLoadSupportIssue).not.toHaveBeenCalled();
  });

  it.each([
    ['while loading', true, issue([])],
    ['without an issue', false, undefined],
  ])('shows a spinner %s', (_label, isLoading, supportIssue) => {
    mockState.isLoading = isLoading;
    mockState.supportIssue = supportIssue;

    render(<ChatScreen />);

    expect(screen.getByText('spinner')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Write a message...')).not.toBeInTheDocument();
  });

  it('titles the screen with the issue type and goes back to the tickets', () => {
    render(<ChatScreen />);

    const options = mockUseLayoutOptions.mock.calls[0][0];
    expect(options.title).toBe('Generic issue');
    expect(options.noPadding).toBe(true);

    options.onBack();
    expect(mockNavigate).toHaveBeenCalledWith('/support/tickets');
  });

  it('has no title without an issue', () => {
    mockState.supportIssue = undefined;

    render(<ChatScreen />);

    expect(mockUseLayoutOptions.mock.calls[0][0].title).toBeUndefined();
  });

  it('scrolls to the newest message', () => {
    mockState.supportIssue = issue([message({})]);

    render(<ChatScreen />);

    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth' });
  });
});

describe('ChatScreen messages', () => {
  it('shows the author once per sender and a date tag when the day changes', () => {
    mockState.supportIssue = issue([
      message({ id: 1, author: 'Support', message: 'first' }),
      message({ id: 2, author: 'Support', message: 'second' }),
      message({ id: 3, author: undefined, message: 'third', created: new Date('2026-01-06T10:00:00Z') }),
    ]);

    render(<ChatScreen />);

    expect(screen.getAllByText('Support')).toHaveLength(1);
    expect(screen.getByText('first')).toBeInTheDocument();
    expect(screen.getByText('second')).toBeInTheDocument();
    expect(screen.getByText('third')).toBeInTheDocument();
    expect(screen.getByText('Tue, Jan 6')).toBeInTheDocument();
  });

  it('shows the message a reply refers to, with its image or as media', () => {
    mockState.supportIssue = issue([
      message({ id: 1, author: 'Support', message: 'original', file: { url: 'blob:original', type: 'image/png' } }),
      message({ id: 2, message: undefined, fileName: undefined }),
      message({ id: 3, message: 'answer', replyTo: 1 }),
      message({ id: 4, message: 'answer to media', replyTo: 2 }),
      message({ id: 5, message: 'answer to nothing', replyTo: 99 }),
    ]);

    render(<ChatScreen />);

    expect(screen.getAllByText('original')).toHaveLength(2);
    expect(screen.getAllByAltText('Media')).toHaveLength(1);
    expect(screen.getByText('Media')).toBeInTheDocument();
    expect(screen.getByText('answer to nothing')).toBeInTheDocument();
  });

  it.each([
    ['failed', 'Failed', 'opacity-60'],
    ['sent', 'Sent', ''],
    ['received', 'Received', ''],
  ])('shows a %s message', (_label, status, className) => {
    mockState.supportIssue = issue([message({ status, message: 'state message' })]);

    render(<ChatScreen />);

    const bubble = screen.getByText('state message').parentElement as HTMLElement;
    expect(bubble.className.includes('opacity-60')).toBe(className === 'opacity-60');
  });

  it('counts the reactions and sends a click on one', () => {
    mockState.supportIssue = issue([
      message({
        id: 7,
        reactions: [
          { emoji: '👍', users: ['a', 'b'] },
          { emoji: '❤️', users: [] },
        ],
      }),
    ]);

    render(<ChatScreen />);

    expect(screen.getByText('2')).toBeInTheDocument();
    fireEvent.click(screen.getByText('❤️'));
    expect(mockHandleEmojiClick).toHaveBeenCalledWith(7, '❤️');
  });

  it('ignores a reaction on a message without an id', () => {
    mockState.supportIssue = issue([message({ id: 0, reactions: [{ emoji: '👍', users: ['a'] }] })]);

    render(<ChatScreen />);

    fireEvent.click(screen.getByText('👍'));
    expect(mockHandleEmojiClick).not.toHaveBeenCalled();
  });
});

describe('ChatScreen files', () => {
  it('loads a file that is not loaded yet', async () => {
    const load = deferred<void>();
    mockLoadFileData.mockReturnValue(load.promise);
    mockState.supportIssue = issue([message({ id: 3, fileName: 'statement.pdf', message: undefined })]);

    render(<ChatScreen />);

    expect(screen.getByText('Download')).toBeInTheDocument();
    fireEvent.click(screen.getByText('statement.pdf'));

    expect(mockLoadFileData).toHaveBeenCalledWith(3);
    expect(screen.getByText('Downloading...')).toBeInTheDocument();
    expect(screen.getByText('spinner')).toBeInTheDocument();

    await act(async () => load.resolve());
    expect(screen.getByText('Download')).toBeInTheDocument();
  });

  it('says so when a file cannot be loaded', async () => {
    mockLoadFileData.mockRejectedValue(new Error('failed'));
    mockState.supportIssue = issue([message({ id: 3, fileName: 'statement.pdf' })]);

    render(<ChatScreen />);

    fireEvent.click(screen.getByText('statement.pdf'));
    expect(await screen.findByText('Download failed')).toBeInTheDocument();
  });

  it('opens a loaded document in a new tab', () => {
    const open = jest.spyOn(window, 'open').mockImplementation(() => null);
    mockState.supportIssue = issue([
      message({
        fileName: 'statement.pdf',
        file: { url: 'blob:statement', type: 'application/pdf', size: 2048 },
      }),
    ]);

    render(<ChatScreen />);

    expect(screen.getByText('Document · 2 KB')).toBeInTheDocument();
    fireEvent.click(screen.getByText('statement.pdf'));
    expect(open).toHaveBeenCalledWith('blob:statement', '_blank');

    open.mockRestore();
  });

  it('treats a loaded file of another kind as a document', () => {
    mockState.supportIssue = issue([
      message({ fileName: 'notes.txt', file: { url: 'blob:notes', type: 'text/plain', size: 10 } }),
    ]);

    render(<ChatScreen />);

    expect(screen.getByText('Document · 10 Bytes')).toBeInTheDocument();
  });

  it('shows a loaded image and opens and closes its preview', () => {
    mockState.supportIssue = issue([
      message({
        author: 'Support',
        fileName: 'photo.png',
        file: { url: 'blob:photo', type: 'image/png', size: 10 },
      }),
    ]);

    render(<ChatScreen />);

    expect(screen.queryByText('Support')).not.toBeInTheDocument();
    fireEvent.click(screen.getByAltText('photo.png'));
    expect(screen.getAllByAltText('photo.png')).toHaveLength(2);

    const overlay = screen.getByRole('dialog', { name: 'photo.png' });
    // A click on the image keeps the viewer open.
    fireEvent.click(screen.getAllByAltText('photo.png')[1]);
    expect(screen.getAllByAltText('photo.png')).toHaveLength(2);
    fireEvent.click(overlay.querySelector('button') as HTMLButtonElement);
    expect(screen.getAllByAltText('photo.png')).toHaveLength(1);
  });

  it('closes the image preview with Escape and with a click beside the image', () => {
    mockState.supportIssue = issue([
      message({ fileName: 'photo.png', file: { url: 'blob:photo', type: 'image/png', size: 10 } }),
    ]);

    render(<ChatScreen />);

    fireEvent.click(screen.getByAltText('photo.png'));
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(screen.getByRole('dialog', { name: 'photo.png' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByAltText('photo.png'));
    fireEvent.click(screen.getByRole('dialog', { name: 'photo.png' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('ChatScreen transaction', () => {
  function withTransaction(): void {
    mockState.supportIssue = issue([], { transaction: { uid: 'tx-uid' } });
  }

  it('shows the transaction while and after it loads', async () => {
    const load = deferred<unknown>();
    mockGetTransactionByUid.mockReturnValue(load.promise);
    withTransaction();

    render(<ChatScreen />);

    expect(mockGetTransactionByUid).toHaveBeenCalledWith('tx-uid');
    expect(screen.getByText('Loading transaction...')).toBeInTheDocument();

    await act(async () =>
      load.resolve({
        type: 'Buy',
        state: 'Completed',
        inputAsset: 'EUR',
        inputAmount: 100,
        outputAsset: 'BTC',
        outputAmount: 0.001,
      }),
    );

    expect(screen.getByText('asset-icon BTC')).toBeInTheDocument();
    expect(screen.getByText('Buy')).toBeInTheDocument();
    expect(screen.getByText('state Completed')).toBeInTheDocument();
    expect(screen.getByText('100 EUR → 0.001 BTC')).toBeInTheDocument();
    expect(screen.getByText('tx-info')).toBeInTheDocument();
  });

  it('shows the input asset of a sale as its icon', async () => {
    mockGetTransactionByUid.mockResolvedValue({
      type: 'Sell',
      state: 'Completed',
      inputAsset: 'dETH',
      outputAsset: 'CHF',
    });
    withTransaction();

    render(<ChatScreen />);

    expect(await screen.findByText('asset-icon ETH')).toBeInTheDocument();
    expect(screen.getByText('dETH → CHF')).toBeInTheDocument();
  });

  it('shows the help icon for an unassigned transaction', async () => {
    mockGetTransactionByUid.mockResolvedValue({ type: 'Buy', state: 'Unassigned', inputAsset: 'EUR' });
    withTransaction();

    render(<ChatScreen />);

    expect(await screen.findByText('help-icon')).toBeInTheDocument();
    expect(screen.getByText('state Unassigned').className).toContain('text-dfxRed-100');
    expect(screen.getByText('EUR')).toBeInTheDocument();
  });

  it('shows the help icon for an asset without an icon and no amounts without assets', async () => {
    mockGetTransactionByUid.mockResolvedValue({ type: 'Buy', state: 'Completed', outputAsset: 'XYZ' });
    withTransaction();

    render(<ChatScreen />);

    expect(await screen.findByText('help-icon')).toBeInTheDocument();
    expect(screen.getByText('XYZ')).toBeInTheDocument();
  });

  it.each([
    ['its message', { message: 'Transaction not found' }, 'Transaction not found'],
    ['a fallback', {}, 'Unknown error'],
  ])('shows %s when the transaction cannot be loaded', async (_label, error, text) => {
    mockGetTransactionByUid.mockRejectedValue(error);
    withTransaction();

    render(<ChatScreen />);

    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByText('spinner')).not.toBeInTheDocument();
  });
});

describe('ChatScreen input', () => {
  it('sends the message and empties the input', () => {
    render(<ChatScreen />);

    fireEvent.input(textarea(), { target: { value: 'hello' } });
    fireEvent.change(textarea(), { target: { value: 'hello' } });
    fireEvent.keyDown(textarea(), { key: 'Enter' });

    expect(mockSubmitMessage).toHaveBeenCalledWith('hello', []);
    expect(textarea().value).toBe('');
  });

  it('sends the message with the send button', () => {
    render(<ChatScreen />);

    fireEvent.change(textarea(), { target: { value: 'hello' } });
    fireEvent.click(screen.getAllByRole('button').at(-1) as HTMLButtonElement);

    expect(mockSubmitMessage).toHaveBeenCalledWith('hello', []);
  });

  it('sends nothing without text', () => {
    render(<ChatScreen />);

    fireEvent.keyDown(textarea(), { key: 'Enter' });

    expect(mockSubmitMessage).not.toHaveBeenCalled();
  });

  it('adds a line break with shift and enter', () => {
    render(<ChatScreen />);

    fireEvent.keyDown(textarea(), { key: 'Enter', shiftKey: true });
    expect(textarea().value).toBe('');

    fireEvent.change(textarea(), { target: { value: 'line' } });
    fireEvent.keyDown(textarea(), { key: 'Enter', shiftKey: true });
    expect(textarea().value).toBe('line\n');
    expect(mockSubmitMessage).not.toHaveBeenCalled();
  });

  it('ignores other keys', () => {
    render(<ChatScreen />);

    fireEvent.change(textarea(), { target: { value: 'hello' } });
    fireEvent.keyDown(textarea(), { key: 'a' });

    expect(mockSubmitMessage).not.toHaveBeenCalled();
  });

  it('refuses a message that is too long until it is shortened', () => {
    render(<ChatScreen />);

    fireEvent.change(textarea(), { target: { value: 'x'.repeat(4001) } });
    expect(screen.getByText('error message_length')).toBeInTheDocument();

    fireEvent.keyDown(textarea(), { key: 'Enter' });
    expect(mockSubmitMessage).not.toHaveBeenCalled();

    fireEvent.change(textarea(), { target: { value: 'x'.repeat(4000) } });
    expect(screen.queryByText('error message_length')).not.toBeInTheDocument();

    fireEvent.change(textarea(), { target: { value: 'short' } });
    fireEvent.keyDown(textarea(), { key: 'Enter' });
    expect(mockSubmitMessage).toHaveBeenCalledWith('short', []);
  });

  it('removes a chosen file and empties the file input', async () => {
    jest.useFakeTimers();
    render(<ChatScreen />);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'a.png');

    fireEvent.change(input, { target: { files: [png] } });
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
    jest.useRealTimers();

    expect(await screen.findByText('a.png')).toBeInTheDocument();
    expect(input.value).toBe('');

    fireEvent.click(screen.getByText('a.png').nextElementSibling as Element);
    expect(screen.queryByText('a.png')).not.toBeInTheDocument();
  });

  // A file that is no PDF, JPG or PNG by its content is left out and said so; the accepted one stays and is sent.
  it('keeps only the accepted file of a choice with a refused one, and sends only it', async () => {
    render(<ChatScreen />);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const pdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])], 'a.pdf');
    const page = new File(['<!DOCTYPE html><html></html>'], 'b.html');

    fireEvent.change(input, { target: { files: [pdf, page] } });

    expect(await screen.findByText('error file_type')).toBeInTheDocument();
    expect(screen.getByText('a.pdf')).toBeInTheDocument();
    expect(screen.queryByText('b.html')).not.toBeInTheDocument();

    fireEvent.change(textarea(), { target: { value: 'hello' } });
    fireEvent.keyDown(textarea(), { key: 'Enter' });
    expect(mockSubmitMessage).toHaveBeenCalledTimes(1);
    const [, sent] = mockSubmitMessage.mock.calls[0] as [string, File[]];
    expect(sent.map((file) => file.name)).toEqual(['a.pdf']);
  });

  it('ignores a file change without files', () => {
    render(<ChatScreen />);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;

    fireEvent.change(input, { target: { files: [] } });

    fireEvent.change(textarea(), { target: { value: 'hello' } });
    fireEvent.keyDown(textarea(), { key: 'Enter' });
    expect(mockSubmitMessage).toHaveBeenCalledWith('hello', []);
  });
});
