// Unit tests for the reply suggestion of SupportDashboardIssueScreen: what the clerk is offered, what Accept and
// Discard do to the composer and to the panel, and which late answers must not reach the screen. The panel is the
// real one; everything else of the screen is replaced by small stand-ins.

const mockGetIssueData = jest.fn();
const mockGetIssueMessages = jest.fn();
const mockSendMessage = jest.fn();
const mockGetReplySuggestion = jest.fn();
const mockAcceptReplySuggestion = jest.fn();
const mockRejectReplySuggestion = jest.fn();

const mockParams: { id?: string } = { id: '1' };
let mockStaffUser: { capabilities?: Record<string, unknown> } | undefined;

jest.mock('@dfx.swiss/react', () => ({
  Department: { SUPPORT: 'Support', COMPLIANCE: 'Compliance' },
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
  InfoPanel: () => null,
  InfoRow: () => null,
  SupportMessageList: () => null,
  LinkedText: ({ text }: { text: string }) => <span>{text}</span>,
}));
jest.mock('src/components/compliance/file-preview-panel', () => ({ FilePreviewPanel: () => null }));
jest.mock('src/components/compliance/limit-request-decision-form', () => ({ LimitRequestDecisionForm: () => null }));
jest.mock('src/components/support/ticket-note-panel', () => ({ TicketNotePanel: () => null }));
jest.mock('src/components/support-templates/template-picker-modal', () => ({ TemplatePickerModal: () => null }));
jest.mock('src/components/support-templates/template-array-picker-modal', () => ({
  TemplateArrayPickerModal: () => null,
}));
jest.mock('src/components/compliance/staff-identity', () => ({
  STAFF_NAME_MISSING: 'Staff name missing',
  staffNameLoadError: (error: string) => error,
}));
jest.mock('src/contexts/session-user.context', () => ({ useSessionUser: () => ({ user: mockStaffUser }) }));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, value: string) => value }),
}));
jest.mock('src/hooks/guard.hook', () => ({ useSupportDashboardGuard: () => undefined }));
jest.mock('src/hooks/support-dashboard.hook', () => {
  const getClerks = async () => ['Rita'];
  return {
    ASSIGNABLE_DEPARTMENTS: ['Support'],
    useSupportDashboard: () => ({
      getIssueData: mockGetIssueData,
      getIssueMessages: mockGetIssueMessages,
      getClerks,
      sendMessage: mockSendMessage,
      getReplySuggestion: mockGetReplySuggestion,
      acceptReplySuggestion: mockAcceptReplySuggestion,
      rejectReplySuggestion: mockRejectReplySuggestion,
    }),
  };
});
jest.mock('src/hooks/compliance.hook', () => ({
  LimitRequestFinalDecisions: [],
  useCompliance: () => ({ getUserData: jest.fn() }),
}));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));
jest.mock('src/hooks/split-pane.hook', () => ({
  useSplitPane: () => ({ containerRef: { current: null }, splitPercent: 70, handleSplitDrag: jest.fn() }),
}));
jest.mock('src/hooks/staff-verified-name.hook', () => ({
  useStaffVerifiedName: () => ({ name: 'Rita', isLoading: false }),
}));
jest.mock('src/hooks/support-templates.hook', () => {
  const api = { resolveTemplate: jest.fn(), checkPlaceholders: async () => [] };
  return { useTemplates: () => api };
});
jest.mock('react-router-dom', () => ({ useParams: () => mockParams }));
jest.mock('src/util/compliance-helpers', () => ({
  formatDateTime: (value: string) => value,
  statusBadge: (status: string) => status,
}));
jest.mock('src/util/support-helpers', () => ({ reasonLabel: String, typeLabel: String }));
jest.mock('src/util/utils', () => ({ saveBufferedFile: jest.fn(), toBase64: jest.fn() }));
jest.mock('src/util/message-composer', () => ({ isSendShortcut: (e: { key: string }) => e.key === 'Enter' }));

import { act, fireEvent, render, RenderResult, screen, waitFor } from '@testing-library/react';
import { SupportReplySuggestion } from 'src/hooks/support-dashboard.hook';
import SupportDashboardIssueScreen from 'src/screens/support-dashboard-issue.screen';
import { readDraft } from 'src/util/support-draft';

const SUGGESTION: SupportReplySuggestion = {
  messageId: 2,
  text: 'The transfer arrived, please check again.',
  isStale: false,
  created: '2026-08-01T09:20:00.000Z',
};
const POLL_MS = 15000;

function deferred<T = void>(): { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void } {
  let resolve: (v: T) => void = () => undefined;
  let reject: (e: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const composer = (): HTMLTextAreaElement => screen.getByPlaceholderText(/Type a message/);
const button = (name: string): HTMLElement => screen.getByRole('button', { name });
const panel = (): HTMLElement | null => screen.queryByText('Suggested reply');
const settle = (): Promise<void> => act(async () => undefined);

async function renderScreen(): Promise<RenderResult> {
  const view = render(<SupportDashboardIssueScreen />);
  await screen.findByRole('button', { name: 'Send' });
  await settle();
  return view;
}

// react-router only changes the parameter; the screen stays mounted.
async function openTicket(view: RenderResult, id: string): Promise<void> {
  mockParams.id = id;
  view.rerender(<SupportDashboardIssueScreen />);
  await screen.findByRole('button', { name: 'Send' });
  await settle();
}

async function click(name: string): Promise<void> {
  fireEvent.click(button(name));
  await settle();
}

describe('SupportDashboardIssueScreen reply suggestion', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    sessionStorage.clear();
    mockParams.id = '1';
    mockStaffUser = { capabilities: { canHandleReplySuggestions: true } };
    mockGetIssueData.mockReset().mockImplementation(async (id: number) => ({
      id,
      uid: `SI-${id}`,
      created: '2026-08-01T09:00:00.000Z',
      type: 'GenericIssue',
      department: 'Support',
      reason: 'Other',
      state: 'Pending',
      name: `Ticket ${id}`,
      account: { id: 8, status: 'Active', kycLevel: '50', annualVolume: 0, kycHash: 'h' },
    }));
    mockGetIssueMessages.mockReset().mockResolvedValue([]);
    mockSendMessage.mockReset().mockResolvedValue(undefined);
    mockGetReplySuggestion.mockReset().mockResolvedValue(SUGGESTION);
    mockAcceptReplySuggestion.mockReset().mockResolvedValue(undefined);
    mockRejectReplySuggestion.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  async function poll(): Promise<void> {
    await act(async () => {
      jest.advanceTimersByTime(POLL_MS);
    });
  }

  it('offers the suggestion that awaits a decision', async () => {
    await renderScreen();

    expect(panel()).toBeInTheDocument();
    expect(screen.getByText(SUGGESTION.text)).toBeInTheDocument();
    expect(mockGetReplySuggestion).toHaveBeenCalledWith(1);
  });

  it('shows nothing when none awaits a decision', async () => {
    mockGetReplySuggestion.mockResolvedValue(undefined);
    await renderScreen();

    expect(panel()).not.toBeInTheDocument();
  });

  it('asks for no suggestion without a ticket id', async () => {
    mockParams.id = undefined;
    render(<SupportDashboardIssueScreen />);
    await settle();

    expect(mockGetReplySuggestion).not.toHaveBeenCalled();
  });

  it.each([
    ['is not loaded yet', undefined],
    ['comes from an API without the signal', { capabilities: {} }],
    ['says off', { capabilities: { canHandleReplySuggestions: false } }],
  ])('neither asks for a suggestion nor names an error while the session %s', async (_name, user) => {
    mockStaffUser = user;
    mockGetReplySuggestion.mockRejectedValue(new Error('Cannot GET /v1/support/issue/1/suggestion'));
    await renderScreen();
    await poll();

    expect(mockGetReplySuggestion).not.toHaveBeenCalled();
    expect(panel()).not.toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('follows the signal when it arrives and when it goes', async () => {
    const user = mockStaffUser;
    mockStaffUser = undefined;
    const view = await renderScreen();
    expect(panel()).not.toBeInTheDocument();

    mockStaffUser = user;
    view.rerender(<SupportDashboardIssueScreen />);
    await settle();
    expect(panel()).toBeInTheDocument();

    mockStaffUser = undefined;
    view.rerender(<SupportDashboardIssueScreen />);
    expect(panel()).not.toBeInTheDocument();
  });

  function setSignal(view: RenderResult, isOn: boolean): Promise<void> {
    mockStaffUser = { capabilities: { canHandleReplySuggestions: isOn } };
    view.rerender(<SupportDashboardIssueScreen />);
    return settle();
  }

  it.each([
    ['answer', (late: ReturnType<typeof deferred<SupportReplySuggestion>>) => late.resolve(SUGGESTION)],
    ['failure', (late: ReturnType<typeof deferred<SupportReplySuggestion>>) => late.reject(new Error('load boom'))],
  ])('drops the late %s of a load the signal has overtaken', async (_name, finish) => {
    const late = deferred<SupportReplySuggestion>();
    mockGetReplySuggestion.mockReturnValueOnce(late.promise);
    const view = await renderScreen();
    await setSignal(view, false);
    await act(async () => finish(late));
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();

    // the signal is back: only the new load counts
    mockGetReplySuggestion.mockReturnValue(new Promise(() => undefined));
    await setSignal(view, true);
    expect(panel()).not.toBeInTheDocument();
  });

  it('shows no suggestion of before when the signal comes back', async () => {
    const view = await renderScreen();
    await setSignal(view, false);
    mockGetReplySuggestion.mockReturnValue(new Promise(() => undefined));
    await setSignal(view, true);

    expect(panel()).not.toBeInTheDocument();
  });

  it('asks for no suggestion after a refused decision once the signal is gone', async () => {
    const decision = deferred();
    mockAcceptReplySuggestion.mockReturnValue(decision.promise);
    const view = await renderScreen();
    await click('Accept');
    await setSignal(view, false);
    expect(mockGetReplySuggestion).toHaveBeenCalledTimes(1);

    await act(async () => decision.reject(new Error('decision boom')));
    expect(mockGetReplySuggestion).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('error-hint')).toHaveTextContent('decision boom');
    expect(panel()).not.toBeInTheDocument();
  });

  it('puts an accepted suggestion below what the clerk already wrote', async () => {
    await renderScreen();
    fireEvent.change(composer(), { target: { value: 'Hi Max' } });
    await click('Accept');

    expect(mockAcceptReplySuggestion).toHaveBeenCalledWith(1, 2);
    expect(composer().value).toBe(`Hi Max\n${SUGGESTION.text}`);
    expect(panel()).not.toBeInTheDocument();
  });

  it('makes an accepted suggestion the draft of an empty composer', async () => {
    await renderScreen();
    await click('Accept');

    expect(composer().value).toBe(SUGGESTION.text);
    expect(readDraft('1')).toBe(SUGGESTION.text);
  });

  it('records a discarded suggestion and leaves the composer alone', async () => {
    await renderScreen();
    await click('Discard');

    expect(mockRejectReplySuggestion).toHaveBeenCalledWith(1, 2);
    expect(panel()).not.toBeInTheDocument();
    expect(composer().value).toBe('');
  });

  it('picks up a suggestion that arrives while the ticket is open', async () => {
    mockGetReplySuggestion.mockResolvedValueOnce(undefined);
    await renderScreen();
    expect(panel()).not.toBeInTheDocument();

    await poll();
    expect(panel()).toBeInTheDocument();
  });

  it('polls the messages but no suggestion while a decision is in flight, and holds back the send', async () => {
    const decision = deferred();
    mockAcceptReplySuggestion.mockReturnValue(decision.promise);
    await renderScreen();
    fireEvent.change(composer(), { target: { value: 'Hi Max' } });
    await click('Accept');
    const messageLoads = mockGetIssueMessages.mock.calls.length;

    await poll();
    expect(mockGetReplySuggestion).toHaveBeenCalledTimes(1);
    expect(mockGetIssueMessages.mock.calls.length).toBe(messageLoads + 1);
    expect(button('Accept')).toBeDisabled();
    expect(button('Discard')).toBeDisabled();
    expect(button('Send')).toBeDisabled();
    fireEvent.keyDown(composer(), { key: 'Enter' });
    await settle();
    expect(mockSendMessage).not.toHaveBeenCalled();

    await act(async () => decision.resolve());
    expect(composer().value).toBe(`Hi Max\n${SUGGESTION.text}`);
    expect(button('Send')).toBeEnabled();
  });

  it('takes no decision while a message is being sent', async () => {
    const send = deferred();
    mockSendMessage.mockReturnValue(send.promise);
    await renderScreen();
    fireEvent.change(composer(), { target: { value: 'Hi Max' } });
    await click('Send');

    expect(button('Accept')).toBeDisabled();
    expect(button('Discard')).toBeDisabled();

    await act(async () => send.resolve());
    expect(button('Accept')).toBeEnabled();
  });

  it('drops the answer of a load that was in flight when the decision was taken', async () => {
    await renderScreen();
    const late = deferred<SupportReplySuggestion>();
    mockGetReplySuggestion.mockReturnValue(late.promise);
    await poll();

    await click('Discard');
    await act(async () => late.resolve(SUGGESTION));

    expect(panel()).not.toBeInTheDocument();
  });

  it('drops the answer of a load a later one has overtaken', async () => {
    const late = deferred<SupportReplySuggestion>();
    mockGetReplySuggestion.mockReturnValueOnce(late.promise).mockResolvedValue(undefined);
    await renderScreen();
    await poll();

    await act(async () => late.resolve(SUGGESTION));
    expect(panel()).not.toBeInTheDocument();
  });

  it.each([
    ['answer', (late: ReturnType<typeof deferred<SupportReplySuggestion>>) => late.resolve(SUGGESTION)],
    ['failure', (late: ReturnType<typeof deferred<SupportReplySuggestion>>) => late.reject(new Error('load boom'))],
  ])('drops the late %s of a load of the ticket the clerk left', async (_name, finish) => {
    const late = deferred<SupportReplySuggestion>();
    mockGetReplySuggestion.mockReturnValueOnce(late.promise).mockResolvedValue(undefined);
    const view = await renderScreen();
    await openTicket(view, '2');

    await act(async () => finish(late));
    expect(panel()).not.toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('takes the suggestion of the ticket the clerk left off the screen', async () => {
    const view = await renderScreen();
    mockGetReplySuggestion.mockReturnValue(new Promise(() => undefined));
    await openTicket(view, '2');

    expect(panel()).not.toBeInTheDocument();
  });

  it('keeps an accepted text in the draft of its own ticket when the clerk has moved on', async () => {
    const decision = deferred();
    mockAcceptReplySuggestion.mockReturnValue(decision.promise);
    const view = await renderScreen();
    fireEvent.change(composer(), { target: { value: 'Hi Max' } });
    await click('Accept');
    await openTicket(view, '2');

    expect(button('Accept')).toBeEnabled();
    await act(async () => decision.resolve());

    expect(composer().value).toBe('');
    expect(panel()).toBeInTheDocument();
    expect(readDraft('1')).toBe(`Hi Max\n${SUGGESTION.text}`);
  });

  it('keeps a failed decision of the ticket the clerk left to itself', async () => {
    const decision = deferred();
    mockRejectReplySuggestion.mockReturnValue(decision.promise);
    const view = await renderScreen();
    await click('Discard');
    await openTicket(view, '2');

    await act(async () => decision.reject(new Error('decision boom')));

    expect(panel()).toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('offers no second decision after leaving and coming back while the first is in flight', async () => {
    const decision = deferred();
    mockAcceptReplySuggestion.mockReturnValue(decision.promise);
    const view = await renderScreen();
    await click('Accept');
    await openTicket(view, '2');
    await openTicket(view, '1');

    expect(button('Accept')).toBeDisabled();
    await act(async () => decision.resolve());

    expect(panel()).not.toBeInTheDocument();
    expect(composer().value).toBe(SUGGESTION.text);
  });

  // The list and the customer profile are other routes: the screen is unmounted and a new one opened on the way back.
  it('shows the accepted text in the composer of a screen opened again while the decision was in flight', async () => {
    const decision = deferred();
    mockAcceptReplySuggestion.mockReturnValue(decision.promise);
    const view = await renderScreen();
    await click('Accept');
    view.unmount();
    await renderScreen();

    expect(button('Accept')).toBeDisabled();
    expect(button('Discard')).toBeDisabled();
    fireEvent.change(composer(), { target: { value: 'Hi Max' } });
    expect(button('Send')).toBeDisabled();

    mockGetReplySuggestion.mockResolvedValue(undefined);
    await act(async () => decision.resolve());
    await settle();

    expect(composer().value).toBe(`Hi Max\n${SUGGESTION.text}`);
    expect(readDraft('1')).toBe(`Hi Max\n${SUGGESTION.text}`);
    expect(panel()).not.toBeInTheDocument();
    expect(button('Send')).toBeEnabled();
  });

  // The browser may refuse the storage (it is full): the draft then stays behind what the composer holds.
  it.each([
    ['an accepted', 'Accept', false, `Newer text\n${SUGGESTION.text}`],
    ['a discarded', 'Discard', false, 'Newer text'],
    ['a refused', 'Accept', true, 'Newer text'],
  ])('keeps text the storage refused after %s suggestion of a left screen', async (_name, action, isRefused, text) => {
    const decision = deferred();
    mockAcceptReplySuggestion.mockReturnValue(decision.promise);
    mockRejectReplySuggestion.mockReturnValue(decision.promise);
    const view = await renderScreen();
    fireEvent.change(composer(), { target: { value: 'Old draft' } });
    await click(action);
    view.unmount();
    await renderScreen();

    const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    fireEvent.change(composer(), { target: { value: 'Newer text' } });
    await act(async () => (isRefused ? decision.reject(new Error('decision boom')) : decision.resolve()));
    await settle();
    setItem.mockRestore();

    expect(composer().value).toBe(text);
    expect(button('Send')).toBeEnabled();
  });

  it('adds the accepted text once when the session is read again meanwhile', async () => {
    const decision = deferred();
    mockAcceptReplySuggestion.mockReturnValue(decision.promise);
    const first = await renderScreen();
    await click('Accept');
    first.unmount();
    const user = mockStaffUser;
    mockStaffUser = undefined;
    const view = await renderScreen();
    mockStaffUser = user;
    view.rerender(<SupportDashboardIssueScreen />);
    await act(async () => decision.resolve());
    await settle();

    expect(composer().value).toBe(SUGGESTION.text);
    expect(button('Send')).toBeEnabled();
  });

  it('opens the buttons of that screen again after a refusal, once the server was read', async () => {
    const decision = deferred();
    const reload = deferred<SupportReplySuggestion>();
    mockRejectReplySuggestion.mockReturnValue(decision.promise);
    const view = await renderScreen();
    await click('Discard');
    view.unmount();
    await renderScreen();

    mockGetReplySuggestion.mockReturnValue(reload.promise);
    await act(async () => decision.reject(new Error('decision boom')));
    expect(button('Accept')).toBeDisabled();
    await act(async () => reload.resolve(SUGGESTION));

    expect(button('Accept')).toBeEnabled();
    expect(composer().value).toBe('');
  });

  it('takes the panel off that screen when the server cannot be read after the decision', async () => {
    const decision = deferred();
    mockRejectReplySuggestion.mockReturnValue(decision.promise);
    const view = await renderScreen();
    await click('Discard');
    view.unmount();
    await renderScreen();

    mockGetReplySuggestion.mockRejectedValue(new Error('reload boom'));
    await act(async () => decision.resolve());
    await settle();

    expect(panel()).not.toBeInTheDocument();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('reload boom');
  });

  it.each([
    ['before the decision ended', false],
    ['while the server was read again', true],
  ])('leaves another ticket alone when the clerk moved on %s', async (_name, isReading) => {
    const decision = deferred();
    const reload = deferred<SupportReplySuggestion>();
    mockAcceptReplySuggestion.mockReturnValue(decision.promise);
    const first = await renderScreen();
    await click('Accept');
    first.unmount();
    const view = await renderScreen();
    if (isReading) {
      mockGetReplySuggestion.mockReturnValueOnce(reload.promise);
      await act(async () => decision.resolve());
    }
    await openTicket(view, '2');
    await act(async () => (isReading ? reload.reject(new Error('reload boom')) : decision.resolve()));

    expect(composer().value).toBe('');
    expect(button('Accept')).toBeEnabled();
    expect(readDraft('1')).toBe(SUGGESTION.text);
    expect(readDraft('2')).toBe('');
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('keeps an error the clerk still has to read when the poll cannot load the suggestion', async () => {
    mockSendMessage.mockRejectedValue(new Error('send boom'));
    await renderScreen();
    fireEvent.change(composer(), { target: { value: 'Hi Max' } });
    await click('Send');
    mockGetReplySuggestion.mockRejectedValue(new Error('load boom'));
    await poll();

    expect(screen.getByTestId('error-hint')).toHaveTextContent('send boom');
  });

  it.each([
    [new Error('load boom'), 'load boom'],
    [{}, 'Failed to load reply suggestion'],
  ])('reports a failed load (%#)', async (error, message) => {
    mockGetReplySuggestion.mockRejectedValue(error);
    await renderScreen();

    expect(screen.getByTestId('error-hint')).toHaveTextContent(message);
  });

  it('keeps the buttons closed after a refused decision until the server was read again', async () => {
    const reload = deferred<SupportReplySuggestion>();
    mockGetReplySuggestion.mockResolvedValueOnce(SUGGESTION).mockReturnValueOnce(reload.promise);
    mockAcceptReplySuggestion.mockRejectedValue(new Error('decision boom'));
    await renderScreen();
    await click('Accept');

    expect(button('Accept')).toBeDisabled();
    await act(async () => reload.resolve(SUGGESTION));

    expect(button('Accept')).toBeEnabled();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('decision boom');
    expect(composer().value).toBe('');
  });

  it('keeps the outcome of that reading away from the ticket the clerk moved to', async () => {
    const reload = deferred<SupportReplySuggestion>();
    mockGetReplySuggestion.mockResolvedValueOnce(SUGGESTION).mockReturnValueOnce(reload.promise);
    mockAcceptReplySuggestion.mockRejectedValue(new Error('decision boom'));
    const view = await renderScreen();
    await click('Accept');
    await openTicket(view, '2');

    await act(async () => reload.reject(new Error('reload boom')));
    expect(panel()).toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('takes the panel off the screen when that reading fails as well, and names the refusal', async () => {
    mockGetReplySuggestion.mockResolvedValueOnce(SUGGESTION).mockRejectedValue(new Error('reload boom'));
    mockRejectReplySuggestion.mockRejectedValue('nope');
    await renderScreen();
    await click('Discard');

    await waitFor(() => expect(panel()).not.toBeInTheDocument());
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Suggestion update failed');
  });
});
