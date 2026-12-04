// Component tests for the attachments of the support chat (src/screens/chat.screen.tsx): a file reaches
// the message only when its first bytes are a PDF, JPEG or PNG, and it is sent with the detected type.
//
// @dfx.swiss/react and @dfx.swiss/react-components are fully mocked (their ESM build does not load under
// this repo's test command), as are the app hooks the screen reads its session and layout from.

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ChatScreen from 'src/screens/chat.screen';

const mockSubmitMessage = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  SupportMessageStatus: { SENT: 'Sent', RECEIVED: 'Received', FAILED: 'Failed' },
  TransactionState: { UNASSIGNED: 'Unassigned' },
  TransactionType: { BUY: 'Buy', SELL: 'Sell', SWAP: 'Swap' },
  useSupportChatContext: () => ({
    supportIssue: { uid: 'issue-uid', type: 'GenericIssue', messages: [] },
    isLoading: false,
    loadSupportIssue: jest.fn().mockResolvedValue(undefined),
    handleEmojiClick: jest.fn(),
    setSync: jest.fn(),
    submitMessage: mockSubmitMessage,
    loadFileData: jest.fn(),
  }),
  useTransaction: () => ({ getTransactionByUid: jest.fn() }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  AssetIconVariant: {},
  DfxAssetIcon: () => null,
  DfxIcon: () => null,
  IconSize: {},
  IconVariant: {},
  SpinnerSize: {},
  SpinnerVariant: {},
  StyledCollapsible: () => null,
  StyledLoadingSpinner: () => <div>loading</div>,
  StyledVerticalStack: () => null,
}));

jest.mock('react-router-dom', () => ({ useParams: () => ({}) }));
jest.mock('src/config/labels', () => ({ IssueTypeLabels: {}, toPaymentStateLabel: (state: string) => state }));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en',
    translate: (_ns: string, key: string) => key,
    translateError: (key: string) =>
      ({
        message_length: 'Maximum allowed characters: 4000',
        file_type: 'Allowed formats: PDF, JPG, JPEG, PNG',
      })[key] ?? key,
  }),
}));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('src/hooks/session-store.hook', () => ({
  useSessionStore: () => ({ supportIssueUid: { get: () => 'issue-uid', set: jest.fn() } }),
}));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: jest.fn() }));
jest.mock('src/screens/transaction.screen', () => ({ TxInfo: () => null }));

const FILE_TYPE_ERROR = 'Allowed formats: PDF, JPG, JPEG, PNG';

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d];
const HTML = '<!DOCTYPE html><html><body>x</body></html>';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';

function file(bytes: number[] | string, name: string, type: string): File {
  return new File([typeof bytes === 'string' ? bytes : new Uint8Array(bytes)], name, { type });
}

function bytesOf(blob: Blob): Promise<number[]> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(Array.from(new Uint8Array(reader.result as ArrayBuffer)));
    reader.readAsArrayBuffer(blob);
  });
}

function fileInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('file input not found');
  return input;
}

function choose(...files: File[]): void {
  fireEvent.change(fileInput(), { target: { files } });
}

function send(text: string): void {
  const textarea = screen.getByPlaceholderText('Write a message...');
  fireEvent.change(textarea, { target: { value: text } });
  fireEvent.keyDown(textarea, { key: 'Enter' });
}

function sentFiles(): File[] {
  expect(mockSubmitMessage).toHaveBeenCalledTimes(1);
  return mockSubmitMessage.mock.calls[0][1];
}

beforeAll(() => {
  // jsdom does not lay out, so it has no scrollIntoView; the screen scrolls to the newest message.
  Element.prototype.scrollIntoView = jest.fn();
});

beforeEach(() => {
  mockSubmitMessage.mockReset();
});

describe('ChatScreen attachments', () => {
  it.each([
    ['an HTML file', HTML],
    ['an SVG file', SVG],
  ])('refuses %s named x.png with type image/png and says so', async (_label, content) => {
    render(<ChatScreen />);

    choose(file(content, 'x.png', 'image/png'));

    expect(await screen.findByText(FILE_TYPE_ERROR)).toBeInTheDocument();
    expect(screen.queryByText('x.png')).not.toBeInTheDocument();

    send('hello');
    expect(sentFiles()).toEqual([]);
  });

  it.each([
    ['an empty file', [] as number[], 'empty.png', 'image/png'],
    ['a file shorter than the PNG signature', PNG.slice(0, 7), 'short.png', 'image/png'],
    ['a file shorter than the PDF signature', PDF.slice(0, 4), 'short.pdf', 'application/pdf'],
  ])('refuses %s', async (_label, bytes, name, type) => {
    render(<ChatScreen />);

    choose(file(bytes, name, type));

    expect(await screen.findByText(FILE_TYPE_ERROR)).toBeInTheDocument();
    expect(screen.queryByText(name)).not.toBeInTheDocument();
  });

  it.each([
    ['PDF', PDF, 'doc.pdf', 'application/pdf', 'application/pdf'],
    ['JPEG', JPEG, 'photo.jpg', 'image/jpeg', 'image/jpeg'],
    ['PNG', PNG, 'image.png', 'image/png', 'image/png'],
    ['PNG with a wrong type', PNG, 'image.png', 'application/pdf', 'image/png'],
    ['JPEG with an empty type', JPEG, 'photo.jpg', '', 'image/jpeg'],
    ['PDF with a wrong type', PDF, 'doc.pdf', 'image/png', 'application/pdf'],
  ])('accepts a %s and sends it with the detected type', async (_label, bytes, name, type, expected) => {
    render(<ChatScreen />);

    choose(file(bytes, name, type));

    expect(await screen.findByText(name)).toBeInTheDocument();
    expect(screen.queryByText(FILE_TYPE_ERROR)).not.toBeInTheDocument();

    send('hello');
    const [sent] = sentFiles();
    expect(sent.name).toBe(name);
    expect(sent.type).toBe(expected);
    expect(await bytesOf(sent)).toEqual(bytes);
  });

  it('adds the accepted files of a mixed selection and refuses the others', async () => {
    render(<ChatScreen />);

    choose(file(PNG, 'a.png', 'image/png'), file(HTML, 'b.png', 'image/png'), file(PDF, 'c.pdf', ''));

    expect(await screen.findByText(FILE_TYPE_ERROR)).toBeInTheDocument();
    expect(screen.getByText('a.png')).toBeInTheDocument();
    expect(screen.getByText('c.pdf')).toBeInTheDocument();
    expect(screen.queryByText('b.png')).not.toBeInTheDocument();

    send('hello');
    expect(sentFiles().map((f) => [f.name, f.type])).toEqual([
      ['a.png', 'image/png'],
      ['c.pdf', 'application/pdf'],
    ]);
  });

  it('clears the message when the next selection is accepted', async () => {
    render(<ChatScreen />);

    choose(file(SVG, 'x.png', 'image/png'));
    expect(await screen.findByText(FILE_TYPE_ERROR)).toBeInTheDocument();

    choose(file(JPEG, 'photo.jpg', 'image/jpeg'));
    expect(await screen.findByText('photo.jpg')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(FILE_TYPE_ERROR)).not.toBeInTheDocument());
  });

  it('keeps the message text sendable after a refused file', async () => {
    render(<ChatScreen />);

    choose(file(HTML, 'x.png', 'image/png'));
    expect(await screen.findByText(FILE_TYPE_ERROR)).toBeInTheDocument();

    await act(async () => send('hello'));
    expect(mockSubmitMessage).toHaveBeenCalledWith('hello', [], undefined);
  });
});
