// The support logic the app's support screens and the passkey wallet's support pages share
// (src/hooks/support-ticket.hook.ts). @dfx.swiss/react is mocked: its ESM build does not load under this repo's test
// command.

import { act, renderHook } from '@testing-library/react';
import {
  HeldTicketNotSent,
  SUPPORT_FILE_ACCEPT,
  SUPPORT_MESSAGE_MAX_LENGTH,
  isClosedTicket,
  newestTicketsFirst,
  supportAttachments,
  ticketJoinedBy,
  useSupportTicket,
} from '../hooks/support-ticket.hook';

const mockCreateSupportIssue = jest.fn();
const mockContextCreate = jest.fn();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let mockHeld: any;

jest.mock('@dfx.swiss/react', () => ({
  SupportIssueState: { CREATED: 'Created', PENDING: 'Pending', COMPLETED: 'Completed', CANCELED: 'Canceled' },
  // The plain request of the SDK, and the chat context with the ticket it holds.
  useSupportChat: () => ({ createIssue: mockCreateSupportIssue }),
  useSupportChatContext: () => ({ supportIssue: mockHeld, createSupportIssue: mockContextCreate }),
}));

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00];
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31];

function file(bytes: number[] | string, name: string, type: string): File {
  return new File([typeof bytes === 'string' ? bytes : new Uint8Array(bytes)], name, { type });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function ticket(fields: Record<string, unknown>): any {
  return {
    uid: 'u',
    type: 'GenericIssue',
    reason: 'Other',
    state: 'Created',
    created: '2026-12-16T10:00:00Z',
    ...fields,
  };
}

beforeEach(() => {
  mockCreateSupportIssue.mockReset();
  mockContextCreate.mockReset();
  mockHeld = undefined;
});

describe('support ticket logic', () => {
  it('names the limits the DFX API sets', () => {
    expect(SUPPORT_MESSAGE_MAX_LENGTH).toBe(4000);
    expect(SUPPORT_FILE_ACCEPT).toBe('.pdf, .jpeg, .jpg, .png');
  });

  it.each([
    ['Created', false],
    ['Pending', false],
    ['Completed', true],
    ['Canceled', true],
  ])('counts a ticket in state %s as closed: %s', (state, closed) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(isClosedTicket(state as any)).toBe(closed);
  });

  it('finds the ticket the DFX API adds to: same kind and reason, no transaction, also a closed one', () => {
    const closed = ticket({ uid: 'closed', state: 'Completed' });
    const tickets = [
      ticket({ uid: 'tx', transaction: { uid: 't', url: 'x' } }),
      ticket({ uid: 'bug', type: 'BugReport' }),
      ticket({ uid: 'reason', reason: 'DataRequest' }),
      closed,
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(ticketJoinedBy(tickets, 'GenericIssue' as any, 'Other' as any)).toBe(closed);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(ticketJoinedBy(tickets, 'KycIssue' as any, 'Other' as any)).toBeUndefined();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(ticketJoinedBy([tickets[0]], 'GenericIssue' as any, 'Other' as any)).toBeUndefined();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(ticketJoinedBy([tickets[2]], 'GenericIssue' as any, 'Other' as any)).toBeUndefined();
  });

  it('lists the newest ticket first and leaves the list it got as it was', () => {
    const tickets = [
      ticket({ uid: 'old', created: '2026-12-01T10:00:00Z' }),
      ticket({ uid: 'new', created: new Date('2026-12-16T10:00:00Z') }),
      ticket({ uid: 'mid', created: '2026-12-10T10:00:00Z' }),
    ];
    expect(newestTicketsFirst(tickets).map((t) => t.uid)).toEqual(['new', 'mid', 'old']);
    expect(tickets.map((t) => t.uid)).toEqual(['old', 'new', 'mid']);
  });

  it('keeps the PDF, JPG and PNG files by their content and says when it left one out', async () => {
    const result = await supportAttachments([
      file(PNG, 'a.pdf', 'application/pdf'),
      file('<html></html>', 'b.png', 'image/png'),
      file(PDF, 'c.pdf', ''),
    ]);
    expect(result.refused).toBe(true);
    expect(result.accepted.map((f) => [f.name, f.type])).toEqual([
      ['a.pdf', 'image/png'],
      ['c.pdf', 'application/pdf'],
    ]);
    expect(await supportAttachments([file(PDF, 'c.pdf', '')])).toEqual({
      accepted: [expect.any(File)],
      refused: false,
    });
  });

  it('creates a ticket with the file as a data URL and its name', async () => {
    mockCreateSupportIssue.mockResolvedValue({ uid: 'uid-1', messages: [] });
    const { result } = renderHook(() => useSupportTicket());
    const attachment = file(PNG, 'shot.png', 'image/png');
    let uid: string | undefined;
    await act(async () => {
      uid = await result.current.createTicket(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { type: 'GenericIssue' as any, reason: 'Other' as any, name: 'Generic issue', message: 'Hello' },
        attachment,
      );
    });
    expect(uid).toBe('uid-1');
    expect(mockCreateSupportIssue).toHaveBeenCalledWith({
      type: 'GenericIssue',
      reason: 'Other',
      name: 'Generic issue',
      message: 'Hello',
      file: expect.stringMatching(/^data:image\/png;base64,/),
      fileName: 'shot.png',
    });
  });

  it('creates a ticket without a file', async () => {
    mockCreateSupportIssue.mockResolvedValue({ uid: 'uid-2', messages: [] });
    const { result } = renderHook(() => useSupportTicket());
    await act(async () => {
      await result.current.createTicket({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        type: 'BugReport' as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        reason: 'Other' as any,
        name: 'Bug report',
        message: 'Broken',
      });
    });
    expect(mockCreateSupportIssue).toHaveBeenCalledWith({
      type: 'BugReport',
      reason: 'Other',
      name: 'Bug report',
      message: 'Broken',
      file: undefined,
      fileName: undefined,
    });
  });

  // The chat context holds ticket G: a message the DFX API adds to G goes through the context, so the open chat of G
  // shows it at once; any other ticket leaves G untouched.
  it('creates through the chat context exactly when the DFX API adds the message to the ticket it holds', async () => {
    mockHeld = ticket({ uid: 'held', type: 'GenericIssue', reason: 'Other' });
    mockContextCreate.mockResolvedValue('held');
    mockCreateSupportIssue.mockResolvedValue({ uid: 'other', messages: [] });
    const attachment = file(PNG, 'shot.png', 'image/png');
    const { result } = renderHook(() => useSupportTicket());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const generic = { reason: 'Other', name: 'x', message: 'y', type: 'GenericIssue' } as any;
    const own = [ticket({ uid: 'kyc', type: 'KycIssue' }), mockHeld];

    await expect(result.current.createTicket(generic, attachment, own)).resolves.toBe('held');
    expect(mockContextCreate).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'GenericIssue', fileName: 'shot.png' }),
      attachment,
    );
    expect(mockCreateSupportIssue).not.toHaveBeenCalled();

    // The plain request: another kind; a request with a transaction (always a ticket of its own); no list of the
    // signed-in account; a list without the held ticket (one of another account); a list naming another ticket.
    await expect(result.current.createTicket({ ...generic, type: 'KycIssue' }, undefined, own)).resolves.toBe('other');
    await expect(result.current.createTicket({ ...generic, transaction: { uid: 't' } }, undefined, own)).resolves.toBe(
      'other',
    );
    await expect(result.current.createTicket(generic)).resolves.toBe('other');
    await expect(result.current.createTicket(generic, undefined, [own[0]])).resolves.toBe('other');
    await expect(
      result.current.createTicket(generic, undefined, [ticket({ uid: 'older', type: 'GenericIssue' }), mockHeld]),
    ).resolves.toBe('other');
    expect(mockContextCreate).toHaveBeenCalledTimes(1);
    expect(mockCreateSupportIssue).toHaveBeenCalledTimes(5);
  });

  it('names the held ticket when a message that joins it is refused, since the message waits there', async () => {
    mockHeld = ticket({ uid: 'held', type: 'GenericIssue', reason: 'Other' });
    const refusal = new Error('500');
    mockContextCreate.mockRejectedValue(refusal);
    const { result } = renderHook(() => useSupportTicket());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const generic = { reason: 'Other', name: 'x', message: 'y', type: 'GenericIssue' } as any;
    const failure = await result.current.createTicket(generic, undefined, [mockHeld]).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(HeldTicketNotSent);
    expect(failure).toMatchObject({ uid: 'held', cause: refusal, name: 'HeldTicketNotSent' });
    expect(mockCreateSupportIssue).not.toHaveBeenCalled();
  });

  it('hands a refusal of the DFX API on', async () => {
    mockCreateSupportIssue.mockRejectedValue(new Error('refused'));
    const { result } = renderHook(() => useSupportTicket());
    await expect(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      result.current.createTicket({ type: 'KycIssue' as any, reason: 'Other' as any, name: 'KYC issue', message: 'x' }),
    ).rejects.toThrow('refused');
  });
});
