// The support logic the app's support screens and the passkey wallet's support pages share
// (src/hooks/support-ticket.hook.ts). @dfx.swiss/react is mocked: its ESM build does not load under this repo's test
// command.

import { act, renderHook } from '@testing-library/react';
import {
  SUPPORT_FILE_ACCEPT,
  SUPPORT_MESSAGE_MAX_LENGTH,
  isClosedTicket,
  newestTicketsFirst,
  supportAttachments,
  ticketJoinedBy,
  useSupportTicket,
} from '../hooks/support-ticket.hook';

const mockCreateSupportIssue = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  SupportIssueState: { CREATED: 'Created', PENDING: 'Pending', COMPLETED: 'Completed', CANCELED: 'Canceled' },
  // The plain request of the SDK, the only way the hook creates a ticket.
  useSupportChat: () => ({ createIssue: mockCreateSupportIssue }),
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

  // support-issue.screen.tsx reads the file before its last check, then sends with no await after that check.
  it('sends a request whose file its caller read as it is, with nothing awaited before the call', async () => {
    mockCreateSupportIssue.mockResolvedValue({ uid: 'uid-3', messages: [] });
    const { result } = renderHook(() => useSupportTicket());
    const request = {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      type: 'GenericIssue' as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      reason: 'Other' as any,
      name: 'Generic issue',
      message: 'Hello',
      file: 'data:application/pdf;base64,JVBERi0=',
      fileName: 'read.pdf',
    };
    let created: Promise<string> | undefined;
    act(() => {
      created = result.current.createTicket(request);
    });
    expect(mockCreateSupportIssue).toHaveBeenCalledWith(request);
    await act(async () => {
      expect(await created).toBe('uid-3');
    });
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
