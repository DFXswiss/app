import {
  CreateSupportIssue,
  SupportIssue,
  SupportIssueReason,
  SupportIssueState,
  SupportIssueType,
  useSupportChat,
  useSupportChatContext,
} from '@dfx.swiss/react';
import { toAttachment } from '../util/attachment-type';
import { toBase64 } from '../util/utils';

// The support logic the customer's support screens share: the support issue form and the chat of the app
// (support-issue.screen.tsx, chat.screen.tsx) and the passkey wallet's own support pages (src/components/wallet-support/).
// The SDK (useSupportChatContext) talks to the DFX API; this hook only prepares what it sends.

// The longest message the DFX API takes (POST support/issue and its messages).
export const SUPPORT_MESSAGE_MAX_LENGTH = 4000;

// The files the DFX API takes as an attachment, by their content (util/attachment-type.ts).
export const SUPPORT_FILE_ACCEPT = '.pdf, .jpeg, .jpg, .png';

// A ticket the support closed or cancelled; every other state is still open. A new message of the customer opens a
// closed ticket again (the DFX API).
export function isClosedTicket(state: SupportIssueState): boolean {
  return state === SupportIssueState.COMPLETED || state === SupportIssueState.CANCELED;
}

// The ticket the DFX API adds a new ticket's message to instead of creating one (POST support/issue): one of the same
// type and reason without a transaction, also a closed one. Undefined when it creates a new ticket.
export function ticketJoinedBy(
  tickets: SupportIssue[],
  type: SupportIssueType,
  reason: SupportIssueReason,
): SupportIssue | undefined {
  return tickets.find((ticket) => ticket.type === type && ticket.reason === reason && !ticket.transaction);
}

// Newest first, by the time each ticket was created.
export function newestTicketsFirst(tickets: SupportIssue[]): SupportIssue[] {
  return [...tickets].sort((a, b) => new Date(b.created).getTime() - new Date(a.created).getTime());
}

export interface Attachments {
  accepted: File[];
  // At least one file is no PDF, JPG or PNG by its content and was left out.
  refused: boolean;
}

// Keeps the files that are a PDF, JPG or PNG by their content, typed as what they are.
export async function supportAttachments(files: File[]): Promise<Attachments> {
  const checked = await Promise.all(files.map(toAttachment));
  const accepted = checked.filter((file): file is File => file !== undefined);
  return { accepted, refused: accepted.length < files.length };
}

// The DFX API refused a message that joins the ticket the chat context holds. The SDK keeps that message in the
// ticket, marked as not sent; its chat sends it again with Try again (retryMessage).
export class HeldTicketNotSent extends Error {
  constructor(
    readonly uid: string,
    readonly cause: unknown,
  ) {
    super('The message was not sent; it waits in its ticket.');
    this.name = 'HeldTicketNotSent';
  }
}

export interface SupportTicket {
  // Creates the ticket (or adds to the one the DFX API joins) with its first message and the file, which goes as a
  // data URL with its name. `accountTickets`: the tickets the caller loaded for the signed-in account, if it did.
  // Resolves with the uid of the ticket.
  createTicket: (
    request: Omit<CreateSupportIssue, 'file' | 'fileName'>,
    file?: File,
    accountTickets?: SupportIssue[],
  ) => Promise<string>;
}

// createSupportIssue of the chat context adds the new message to whatever ticket the context still holds, which the SDK
// keeps across sessions (also one of another DFX account). That is right only when the DFX API adds the message to
// exactly that ticket: the chat then shows it at once, since the SDK does not load a ticket it holds again. So it is
// used only when the caller hands the ticket list it loaded for the signed-in account and that list names the held
// ticket as the one the message joins (ticketJoinedBy). Otherwise the SDK's plain request (useSupportChat) is used,
// which leaves the held ticket as it is (otherwise the message would stay there, also marked as not sent after a
// refusal), and the chat loads the ticket by its uid (a message that joins the held ticket then shows with the next
// sync).
export function useSupportTicket(): SupportTicket {
  const { createIssue } = useSupportChat();
  const { supportIssue, createSupportIssue } = useSupportChatContext();

  async function createTicket(
    request: Omit<CreateSupportIssue, 'file' | 'fileName'>,
    file?: File,
    accountTickets?: SupportIssue[],
  ): Promise<string> {
    const withFile: CreateSupportIssue = {
      ...request,
      file: file && (await toBase64(file)),
      fileName: file?.name,
    };
    const joinsHeld =
      supportIssue !== undefined &&
      accountTickets !== undefined &&
      !request.transaction &&
      ticketJoinedBy(accountTickets, request.type, request.reason)?.uid === supportIssue.uid;
    if (joinsHeld) {
      const held = supportIssue.uid;
      // A refusal leaves the message in the held ticket, marked as not sent with its Try again: sending it anew from
      // the form would send it twice, so the caller learns which chat holds it.
      return createSupportIssue(withFile, file).catch((error: unknown) => {
        throw new HeldTicketNotSent(held, error);
      });
    }
    return (await createIssue(withFile)).uid;
  }

  return { createTicket };
}
