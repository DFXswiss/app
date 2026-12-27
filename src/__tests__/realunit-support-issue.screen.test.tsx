// Component tests for RealunitSupportIssueScreen: one RealUnit support ticket with its info panels, the update form,
// the composer (text, files, shortcut, staff name), message polling, the file preview and every error path. Access
// is decided by RealunitAccessGate in the layout, so the screen is rendered directly. Child components are replaced
// by small stand-ins that expose their callbacks, so each branch of the screen is driven the way a clerk would.

const mockGetIssueData = jest.fn();
const mockGetIssueMessages = jest.fn();
const mockGetClerks = jest.fn();
const mockUpdateIssue = jest.fn();
const mockCreateMessage = jest.fn();
const mockGetFile = jest.fn();
const mockNavigate = jest.fn();
const mockClearDraft = jest.fn();
const mockToBase64 = jest.fn();
const mockSaveBufferedFile = jest.fn();
const mockWriteDraft = jest.fn();

const mockParams: { id?: string } = { id: '1' };
const mockStaff: { name?: string; isLoading: boolean; error?: string } = { name: 'Rita', isLoading: false };
let mockDraftText = '';

jest.mock('@dfx.swiss/react', () => ({
  SupportIssueInternalState: { CREATED: 'Created', PENDING: 'Pending', COMPLETED: 'Completed' },
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { SM: 'sm', LG: 'lg' },
  StyledLoadingSpinner: () => <div data-testid="loading-spinner" />,
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));

jest.mock('src/components/support/info-panel', () => ({
  InfoPanel: ({ title, children }: { title: string; children?: React.ReactNode }) => (
    <table aria-label={title}>
      <tbody>{children}</tbody>
    </table>
  ),
  InfoRow: ({ label, value }: { label: string; value?: React.ReactNode }) => (
    <tr data-testid={`row-${label}`}>
      <td>{value}</td>
    </tr>
  ),
  SupportMessageList: ({
    messages,
    onOpenFile,
  }: {
    messages?: { id: number; message?: string }[];
    onOpenFile?: (msg: unknown) => void;
  }) => (
    <div data-testid="message-list">
      {messages?.map((message) => (
        <div key={message.id}>{message.message}</div>
      ))}
      <button type="button" onClick={() => onOpenFile?.({ id: 99, fileName: 'a.pdf' })}>
        open-file
      </button>
      <button type="button" onClick={() => onOpenFile?.({ id: 98 })}>
        open-no-file
      </button>
    </div>
  ),
}));

jest.mock('src/components/compliance/file-preview-panel', () => ({
  FilePreviewPanel: ({
    preview,
    onClose,
    onDownload,
  }: {
    preview?: { name: string; url: string; contentType: string };
    onClose: () => void;
    onDownload: () => void;
  }) => (
    <div data-testid="file-preview">
      {preview?.name}
      <span data-testid="preview-source">{preview ? `${preview.url}|${preview.contentType}` : ''}</span>
      <button type="button" onClick={onClose}>
        close-preview
      </button>
      <button type="button" onClick={onDownload}>
        download-preview
      </button>
    </div>
  ),
}));

jest.mock('src/components/compliance/staff-identity', () => ({
  STAFF_NAME_MISSING: 'Staff name missing',
  staffNameLoadError: (error: string) => `Staff name error: ${error}`,
}));

jest.mock('src/hooks/realunit-support.hook', () => ({
  useRealunitSupport: () => ({
    getIssueData: mockGetIssueData,
    getIssueMessages: mockGetIssueMessages,
    getClerks: mockGetClerks,
    updateIssue: mockUpdateIssue,
    createMessage: mockCreateMessage,
    getFile: mockGetFile,
  }),
}));

jest.mock('src/hooks/support-dashboard.hook', () => ({
  ASSIGNABLE_DEPARTMENTS: ['Support', 'Compliance'],
}));

jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));
jest.mock('src/hooks/split-pane.hook', () => ({
  useSplitPane: () => ({ containerRef: { current: null }, splitPercent: 70, handleSplitDrag: jest.fn() }),
}));

jest.mock('src/hooks/support-draft.hook', () => {
  const { useState } = jest.requireActual('react') as typeof import('react');
  return {
    useSupportDraft: () => {
      const [text, setText] = useState(mockDraftText);
      return [text, setText, mockClearDraft];
    },
  };
});

jest.mock('src/hooks/staff-verified-name.hook', () => ({ useStaffVerifiedName: () => mockStaff }));
jest.mock('react-router-dom', () => ({ useParams: () => mockParams }));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, value: string) => value }),
}));
jest.mock('src/util/compliance-helpers', () => ({
  formatDateTime: (value: string) => `at ${value}`,
  statusBadge: (status: string) => <span>{status}</span>,
}));
jest.mock('src/util/support-helpers', () => ({
  reasonLabel: (reason: string) => reason,
  typeLabel: (type: string) => type,
}));
jest.mock('src/util/support-draft', () => ({ writeDraft: (...args: unknown[]) => mockWriteDraft(...args) }));
jest.mock('src/util/utils', () => ({
  saveBufferedFile: (...args: unknown[]) => mockSaveBufferedFile(...args),
  toBase64: (...args: unknown[]) => mockToBase64(...args),
}));
jest.mock('src/util/message-composer', () => ({
  isSendShortcut: (e: { key: string; metaKey: boolean }) => e.key === 'Enter' && e.metaKey,
}));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import RealunitSupportIssueScreen from 'src/screens/realunit-support-issue.screen';

function issue(id: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    created: '2026-01-01T00:00:00Z',
    uid: 'SI-' + id,
    type: 'GenericIssue',
    department: 'Support',
    reason: 'Other',
    state: 'Pending',
    clerk: 'Rita',
    name: 'Ticket ' + id,
    account: { id: 8, status: 'Active', kycLevel: '50', annualVolume: 1000, kycHash: 'h' },
    ...extra,
  };
}

function rowText(label: string): string | null {
  return screen.getByTestId(`row-${label}`).textContent;
}

function composer(): HTMLElement {
  return screen.getByPlaceholderText(/Type a message/);
}

function fileInput(): HTMLInputElement {
  return document.querySelector('input[type="file"]') as HTMLInputElement;
}

async function pressSendShortcut(): Promise<void> {
  await act(async () => fireEvent.keyDown(composer(), { key: 'Enter', metaKey: true }));
}

async function renderLoaded(): Promise<ReturnType<typeof render>> {
  const view = render(<RealunitSupportIssueScreen />);
  expect(await screen.findByTestId('row-UID')).toBeInTheDocument();
  await waitFor(() => expect(mockGetIssueMessages).toHaveBeenCalled());
  // lets the clerk and message loads that the first render started settle inside act
  await act(async () => undefined);
  return view;
}

const pdf = { data: { type: 'Buffer', data: Array.from(Buffer.from('%PDF-1.7\n')) }, contentType: 'application/pdf' };

beforeAll(() => {
  if (typeof URL.createObjectURL !== 'function') {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: jest.fn() });
  }
  if (typeof URL.revokeObjectURL !== 'function') {
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: jest.fn() });
  }
});

beforeEach(() => {
  jest.clearAllMocks();
  mockParams.id = '1';
  mockStaff.name = 'Rita';
  mockStaff.isLoading = false;
  mockStaff.error = undefined;
  mockDraftText = '';
  mockGetIssueData.mockImplementation((id: number) => Promise.resolve(issue(id)));
  mockGetIssueMessages.mockResolvedValue([{ id: 1, message: 'first message' }]);
  mockGetClerks.mockResolvedValue(['Rita', 'Tom']);
  mockUpdateIssue.mockResolvedValue(undefined);
  mockCreateMessage.mockResolvedValue(undefined);
  mockToBase64.mockImplementation((file: File) => Promise.resolve(`b64-${file.name}`));
  jest.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview');
  jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('RealunitSupportIssueScreen panels', () => {
  it('shows a spinner while there is no ticket id', async () => {
    mockParams.id = undefined;
    render(<RealunitSupportIssueScreen />);
    await act(async () => undefined);

    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    expect(mockGetIssueData).not.toHaveBeenCalled();
  });

  it.each([
    [new Error('ticket gone'), 'ticket gone'],
    [{}, 'Unknown error'],
  ])('shows the load error of the ticket %#', async (error, expected) => {
    mockGetIssueData.mockRejectedValue(error);
    render(<RealunitSupportIssueScreen />);

    expect(await screen.findByTestId('error-hint')).toHaveTextContent(expected);
    expect(screen.queryByTestId('row-UID')).not.toBeInTheDocument();
  });

  it('shows the issue and account data with every optional field present', async () => {
    mockGetIssueData.mockResolvedValue(
      issue(1, {
        account: {
          id: 8,
          status: 'Active',
          verifiedName: 'Alice Muster',
          completeName: 'Alice M.',
          accountType: 'Personal',
          kycLevel: '50',
          annualVolume: 1000,
          kycHash: 'h',
          country: { name: 'Switzerland' },
          language: { name: 'English', symbol: 'EN' },
        },
      }),
    );
    await renderLoaded();

    expect(rowText('ID')).toBe('1');
    expect(rowText('UID')).toBe('SI-1');
    expect(rowText('Name')).toBe('Ticket 1');
    expect(rowText('Type')).toBe('GenericIssue');
    expect(rowText('Reason')).toBe('Other');
    expect(rowText('State')).toBe('Pending');
    expect(rowText('Department')).toBe('Support');
    expect(rowText('Created')).toBe('at 2026-01-01T00:00:00Z');
    expect(rowText('Status')).toBe('Active');
    expect(rowText('Verified Name')).toBe('Alice Muster');
    expect(rowText('DFX Name')).toBe('Alice M.');
    expect(rowText('Account Type')).toBe('Personal');
    expect(rowText('KYC Level')).toBe('50');
    expect(rowText('Country')).toBe('Switzerland');
    expect(rowText('Language')).toBe('English (EN)');
    expect(screen.getByText('first message')).toBeInTheDocument();
    expect(screen.getByText('Messages (1)', { exact: false })).toBeInTheDocument();
  });

  it('shows dashes for missing fields and a language without symbol', async () => {
    mockGetIssueData.mockResolvedValue(
      issue(1, {
        department: undefined,
        clerk: undefined,
        account: {
          id: 8,
          status: 'Active',
          kycLevel: '50',
          annualVolume: 1000,
          kycHash: 'h',
          language: { name: 'German' },
        },
      }),
    );
    await renderLoaded();

    expect(rowText('Verified Name')).toBe('-');
    expect(rowText('DFX Name')).toBe('-');
    expect(rowText('Account Type')).toBe('-');
    expect(rowText('Country')).toBe('-');
    expect(rowText('Language')).toBe('German');
    expect(rowText('Department')).toBe('-');
    // an unassigned department and clerk get an empty choice
    expect(screen.getAllByRole('option', { name: '-' })).toHaveLength(2);
  });

  it('shows a dash for an account without language and no empty choices for an assigned ticket', async () => {
    await renderLoaded();

    expect(rowText('Language')).toBe('-');
    expect(screen.queryByRole('option', { name: '-' })).not.toBeInTheDocument();
  });

  it('opens the customer in the RealUnit compliance dossier', async () => {
    await renderLoaded();

    fireEvent.click(within(screen.getByTestId('row-Customer ID')).getByRole('button', { name: '8' }));

    expect(mockNavigate).toHaveBeenCalledWith('/realunit/compliance/user/8');
  });
});

describe('RealunitSupportIssueScreen update form', () => {
  it('sends the chosen state, department and clerk, including a clerk outside the list, and reloads', async () => {
    mockGetIssueData.mockResolvedValue(issue(1, { clerk: 'Former Clerk' }));
    await renderLoaded();

    expect(screen.getByRole('option', { name: 'Former Clerk' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Tom' })).toBeInTheDocument();
    const [stateSelect, departmentSelect, clerkSelect] = screen.getAllByRole('combobox');
    fireEvent.change(stateSelect, { target: { value: 'Completed' } });
    fireEvent.change(departmentSelect, { target: { value: 'Compliance' } });
    fireEvent.change(clerkSelect, { target: { value: 'Tom' } });

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Update' })));

    expect(mockUpdateIssue).toHaveBeenCalledWith(1, { state: 'Completed', department: 'Compliance', clerk: 'Tom' });
    expect(mockGetIssueData).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Update' })).toBeEnabled();
  });

  it('shows Updating while the update runs', async () => {
    let resolveUpdate: () => void = () => undefined;
    mockUpdateIssue.mockImplementationOnce(() => new Promise<void>((resolve) => (resolveUpdate = resolve)));
    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'Update' }));
    expect(screen.getByRole('button', { name: 'Updating...' })).toBeDisabled();

    await act(async () => resolveUpdate());
    expect(screen.getByRole('button', { name: 'Update' })).toBeEnabled();
  });

  it('sends empty choices as unset', async () => {
    mockGetIssueData.mockResolvedValue(issue(1, { state: '', department: undefined, clerk: undefined }));
    await renderLoaded();

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Update' })));

    expect(mockUpdateIssue).toHaveBeenCalledWith(1, { state: undefined, department: undefined, clerk: undefined });
  });

  it('shows the update error, also when it is not an Error', async () => {
    mockUpdateIssue.mockRejectedValueOnce(new Error('No access')).mockRejectedValueOnce('nope');
    await renderLoaded();

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Update' })));
    expect(screen.getByTestId('error-hint')).toHaveTextContent('No access');

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Update' })));
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Update failed');
  });

  it('keeps the clerk list empty when it cannot be loaded', async () => {
    mockGetClerks.mockRejectedValue(new Error('down'));
    mockGetIssueData.mockResolvedValue(issue(1, { clerk: undefined }));
    await renderLoaded();

    expect(screen.queryByRole('option', { name: 'Tom' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('neither updates nor sends once the route lost its ticket id', async () => {
    mockDraftText = 'hello';
    const { rerender } = await renderLoaded();

    mockParams.id = undefined;
    rerender(<RealunitSupportIssueScreen />);

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Update' })));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));

    expect(mockUpdateIssue).not.toHaveBeenCalled();
    expect(mockCreateMessage).not.toHaveBeenCalled();
  });
});

describe('RealunitSupportIssueScreen messages', () => {
  it.each([
    [new Error('messages down'), 'messages down'],
    [{}, 'Failed to load messages'],
  ])('shows the message load error %#', async (error, expected) => {
    mockGetIssueMessages.mockRejectedValueOnce(error);
    await renderLoaded();

    expect(screen.getByTestId('error-hint')).toHaveTextContent(expected);
  });

  it('announces new messages on poll and loads them on request', async () => {
    jest.useFakeTimers();
    await renderLoaded();
    expect(screen.getByText('first message')).toBeInTheDocument();

    mockGetIssueMessages.mockResolvedValueOnce([{ id: 1 }, { id: 2 }]);
    await act(async () => jest.advanceTimersByTime(15000));
    expect(screen.getByRole('button', { name: '1 new message — load' })).toBeInTheDocument();

    mockGetIssueMessages.mockResolvedValueOnce([{ id: 1 }, { id: 2 }, { id: 3 }]);
    await act(async () => jest.advanceTimersByTime(15000));
    expect(screen.getByRole('button', { name: '2 new messages — load' })).toBeInTheDocument();

    mockGetIssueMessages.mockResolvedValueOnce([
      { id: 1, message: 'first message' },
      { id: 2, message: 'second' },
      { id: 3, message: 'third' },
    ]);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '2 new messages — load' })));
    expect(screen.getByText('third')).toBeInTheDocument();
    expect(mockGetIssueMessages).toHaveBeenLastCalledWith(1);
    expect(screen.queryByRole('button', { name: /new message/ })).not.toBeInTheDocument();

    // a poll without unseen messages leaves the badge away
    mockGetIssueMessages.mockResolvedValueOnce([{ id: 1 }, { id: 2 }, { id: 3 }]);
    await act(async () => jest.advanceTimersByTime(15000));
    expect(screen.queryByRole('button', { name: /new message/ })).not.toBeInTheDocument();
  });

  it('shows a poll error and its fallback', async () => {
    jest.useFakeTimers();
    await renderLoaded();

    mockGetIssueMessages.mockRejectedValueOnce(new Error('poll down'));
    await act(async () => jest.advanceTimersByTime(15000));
    expect(screen.getByTestId('error-hint')).toHaveTextContent('poll down');

    mockGetIssueMessages.mockRejectedValueOnce({});
    await act(async () => jest.advanceTimersByTime(15000));
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Failed to load messages');
  });

  it('polls nothing before the ticket is loaded', async () => {
    jest.useFakeTimers();
    let resolveIssue: (value: unknown) => void = () => undefined;
    mockGetIssueData.mockImplementationOnce(() => new Promise((resolve) => (resolveIssue = resolve)));
    render(<RealunitSupportIssueScreen />);

    await act(async () => jest.advanceTimersByTime(15000));
    expect(mockGetIssueMessages).not.toHaveBeenCalled();
    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();

    await act(async () => resolveIssue(issue(1)));
    expect(screen.getByText('first message')).toBeInTheDocument();
  });
});

describe('RealunitSupportIssueScreen composer', () => {
  it('sends a text message on the shortcut, ignores other keys and reloads the thread', async () => {
    mockDraftText = 'hello';
    await renderLoaded();

    fireEvent.keyDown(composer(), { key: 'Enter' });
    expect(mockCreateMessage).not.toHaveBeenCalled();

    await pressSendShortcut();

    expect(mockClearDraft).toHaveBeenCalled();
    expect(mockCreateMessage).toHaveBeenCalledWith(1, { author: 'Rita', message: 'hello' });
    expect(mockGetIssueMessages).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
  });

  it('shows the sending state and starts no second send while one is in flight', async () => {
    mockDraftText = 'hello';
    mockCreateMessage.mockReturnValue(new Promise(() => undefined));
    await renderLoaded();

    await pressSendShortcut();
    expect(screen.getByRole('button', { name: '...' })).toBeDisabled();
    expect(composer()).toBeDisabled();
    expect(screen.getByTitle('Attach file')).toBeDisabled();

    await pressSendShortcut();
    expect(mockCreateMessage).toHaveBeenCalledTimes(1);
  });

  it('starts one send on a double trigger before the screen re-rendered', async () => {
    mockDraftText = 'hello';
    mockCreateMessage.mockReturnValue(new Promise(() => undefined));
    await renderLoaded();

    await act(async () => {
      fireEvent.keyDown(composer(), { key: 'Enter', metaKey: true });
      fireEvent.keyDown(composer(), { key: 'Enter', metaKey: true });
    });

    expect(mockCreateMessage).toHaveBeenCalledTimes(1);
  });

  it('sends nothing without text or files', async () => {
    await renderLoaded();
    fireEvent.change(composer(), { target: { value: '   ' } });

    await pressSendShortcut();

    expect(mockCreateMessage).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('grows the composer with the lines of the text', async () => {
    await renderLoaded();

    fireEvent.change(composer(), { target: { value: 'a\nb\nc' } });
    expect(composer()).toHaveAttribute('rows', '3');

    fireEvent.change(composer(), { target: { value: Array.from({ length: 12 }, () => 'x').join('\n') } });
    expect(composer()).toHaveAttribute('rows', '8');
  });

  it('waits for the staff name before sending', async () => {
    mockDraftText = 'hello';
    mockStaff.isLoading = true;
    await renderLoaded();

    expect(screen.getByTitle('Author')).toHaveTextContent('…');
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    await pressSendShortcut();

    expect(mockCreateMessage).not.toHaveBeenCalled();
  });

  it('refuses to send without a staff name and names the reason', async () => {
    mockDraftText = 'hello';
    mockStaff.name = undefined;
    const { unmount } = await renderLoaded();

    expect(screen.getByTitle('Author')).toHaveTextContent('—');
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Staff name missing');
    await pressSendShortcut();
    expect(screen.getAllByTestId('error-hint')[0]).toHaveTextContent('Staff name missing');
    unmount();

    mockStaff.error = 'lookup failed';
    await renderLoaded();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Staff name error: lookup failed');
    await pressSendShortcut();
    expect(screen.getAllByTestId('error-hint')[0]).toHaveTextContent('Staff name error: lookup failed');
    expect(mockCreateMessage).not.toHaveBeenCalled();
  });

  it('attaches files, removes one and sends the rest with the text on the last file', async () => {
    mockDraftText = 'see attached';
    await renderLoaded();
    const click = jest.spyOn(fileInput(), 'click').mockImplementation(() => undefined);

    fireEvent.click(screen.getByTitle('Attach file'));
    expect(click).toHaveBeenCalled();

    const files = [new File(['a'], 'a.pdf'), new File(['b'], 'b.pdf'), new File(['c'], 'c.pdf')];
    fireEvent.change(fileInput(), { target: { files } });
    expect(screen.getByText('c.pdf')).toBeInTheDocument();

    fireEvent.click(within(screen.getByText('b.pdf').parentElement as HTMLElement).getByRole('button'));
    expect(screen.queryByText('b.pdf')).not.toBeInTheDocument();

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));

    expect(mockCreateMessage).toHaveBeenNthCalledWith(1, 1, {
      author: 'Rita',
      message: undefined,
      file: 'b64-a.pdf',
      fileName: 'a.pdf',
    });
    expect(mockCreateMessage).toHaveBeenNthCalledWith(2, 1, {
      author: 'Rita',
      message: 'see attached',
      file: 'b64-c.pdf',
      fileName: 'c.pdf',
    });
    expect(screen.queryByText('a.pdf')).not.toBeInTheDocument();
    expect(screen.queryByText('c.pdf')).not.toBeInTheDocument();
  });

  it('sends a file without text', async () => {
    await renderLoaded();
    fireEvent.change(fileInput(), { target: { files: [new File(['a'], 'a.pdf')] } });

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));

    expect(mockCreateMessage).toHaveBeenCalledWith(1, {
      author: 'Rita',
      message: undefined,
      file: 'b64-a.pdf',
      fileName: 'a.pdf',
    });
  });

  it('accepts a file selection without files', async () => {
    await renderLoaded();

    fireEvent.change(fileInput(), { target: { files: null } });

    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('finishes a file send after the screen unmounted', async () => {
    let resolveSend: () => void = () => undefined;
    mockCreateMessage.mockImplementationOnce(() => new Promise<void>((resolve) => (resolveSend = resolve)));
    const { unmount } = await renderLoaded();
    fireEvent.change(fileInput(), { target: { files: [new File(['a'], 'a.pdf')] } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));

    unmount();
    await act(async () => resolveSend());

    expect(mockCreateMessage).toHaveBeenCalledTimes(1);
  });

  it('keeps the files and the text after a failed send', async () => {
    await renderLoaded();
    fireEvent.change(fileInput(), { target: { files: [new File(['a'], 'a.pdf'), new File(['b'], 'b.pdf')] } });
    mockCreateMessage.mockResolvedValueOnce(undefined).mockRejectedValueOnce('broken');

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));

    expect(screen.getByTestId('error-hint')).toHaveTextContent('Send failed');
    expect(screen.getByText('a.pdf')).toBeInTheDocument();
    expect(screen.getByText('b.pdf')).toBeInTheDocument();
    expect(mockWriteDraft).toHaveBeenCalledWith('1', '');
  });

  it('restores the text after a failed text send', async () => {
    mockDraftText = 'hello';
    mockCreateMessage.mockRejectedValueOnce(new Error('server down'));
    await renderLoaded();

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));

    expect(screen.getByTestId('error-hint')).toHaveTextContent('server down');
    expect(composer()).toHaveValue('hello');
    expect(mockWriteDraft).toHaveBeenCalledWith('1', 'hello');
  });

  it('leaves ticket B alone when the send of ticket A finishes after the clerk switched', async () => {
    mockDraftText = 'hello';
    let resolveSend: () => void = () => undefined;
    mockCreateMessage.mockImplementationOnce(() => new Promise<void>((resolve) => (resolveSend = resolve)));
    const { rerender } = await renderLoaded();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));

    mockParams.id = '2';
    rerender(<RealunitSupportIssueScreen />);
    expect(await screen.findByText('Ticket 2')).toBeInTheDocument();
    const loadsBefore = mockGetIssueMessages.mock.calls.length;

    await act(async () => resolveSend());

    expect(mockGetIssueMessages).toHaveBeenCalledTimes(loadsBefore);
    expect(mockCreateMessage).toHaveBeenCalledWith(1, { author: 'Rita', message: 'hello' });
  });

  it('stores the draft of ticket A but shows no error on ticket B when the send of A fails after a switch', async () => {
    mockDraftText = 'hello';
    let rejectSend: (e: unknown) => void = () => undefined;
    mockCreateMessage.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (rejectSend = reject)));
    const { rerender } = await renderLoaded();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));

    mockParams.id = '2';
    rerender(<RealunitSupportIssueScreen />);
    expect(await screen.findByText('Ticket 2')).toBeInTheDocument();

    await act(async () => rejectSend(new Error('send failed')));

    expect(mockWriteDraft).toHaveBeenCalledWith('1', 'hello');
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });
});

describe('RealunitSupportIssueScreen file preview', () => {
  it('opens an attachment, replaces it, downloads it and closes the preview', async () => {
    mockGetFile.mockResolvedValue(pdf);
    await renderLoaded();

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'open-file' })));
    expect(mockGetFile).toHaveBeenCalledWith(1, 99, 'View');
    expect(screen.getByTestId('file-preview')).toHaveTextContent('a.pdf');
    expect(screen.getByTestId('preview-source')).toHaveTextContent('blob:preview|application/pdf');

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'open-file' })));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'download-preview' })));
    expect(mockGetFile).toHaveBeenLastCalledWith(1, 99, 'Download');
    expect(mockSaveBufferedFile).toHaveBeenCalledWith(pdf.data, 'application/pdf', 'a.pdf');

    fireEvent.click(screen.getByRole('button', { name: 'close-preview' }));
    expect(screen.getByTestId('file-preview')).not.toHaveTextContent('a.pdf');
  });

  it('does nothing for a message without a file, and closes or downloads nothing without a preview', async () => {
    await renderLoaded();

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'open-no-file' })));
    fireEvent.click(screen.getByRole('button', { name: 'close-preview' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'download-preview' })));

    expect(mockGetFile).not.toHaveBeenCalled();
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  });

  it('refuses an attachment that is not a buffer', async () => {
    mockGetFile
      .mockResolvedValueOnce({ data: undefined, contentType: 'x' })
      .mockResolvedValueOnce({ data: { type: 'Other', data: [] }, contentType: 'x' })
      .mockResolvedValueOnce({ data: { type: 'Buffer', data: 'x' }, contentType: 'x' });
    await renderLoaded();

    for (let i = 0; i < 3; i++) {
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'open-file' })));
      expect(screen.getByTestId('error-hint')).toHaveTextContent('Invalid file type');
    }
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('shows the error of an attachment that cannot be loaded', async () => {
    mockGetFile.mockRejectedValueOnce(new Error('file gone')).mockRejectedValueOnce('nope');
    await renderLoaded();

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'open-file' })));
    expect(screen.getByTestId('error-hint')).toHaveTextContent('file gone');

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'open-file' })));
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Error loading file');
  });

  it('refuses a download that is not a buffer and shows a download error', async () => {
    mockGetFile
      .mockResolvedValueOnce(pdf)
      .mockResolvedValueOnce({ data: undefined, contentType: 'x' })
      .mockResolvedValueOnce({ data: { type: 'Other', data: [] }, contentType: 'x' })
      .mockResolvedValueOnce({ data: { type: 'Buffer', data: 'x' }, contentType: 'x' })
      .mockRejectedValueOnce(new Error('download failed'))
      .mockRejectedValueOnce('nope');
    await renderLoaded();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'open-file' })));

    for (const expected of ['Invalid file type', 'Invalid file type', 'Invalid file type', 'download failed']) {
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'download-preview' })));
      expect(screen.getByTestId('error-hint')).toHaveTextContent(expected);
    }
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'download-preview' })));
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Error downloading file');
    expect(mockSaveBufferedFile).not.toHaveBeenCalled();
  });

  it('revokes the preview URL when the screen unmounts', async () => {
    mockGetFile.mockResolvedValue(pdf);
    const { unmount } = await renderLoaded();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'open-file' })));

    unmount();

    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');
  });
});
