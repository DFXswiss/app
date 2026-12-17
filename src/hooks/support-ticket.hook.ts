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

export interface SupportTicket {
  // Creates the ticket (or adds to the one the DFX API joins) with its first message and the file, which goes as a
  // data URL with its name. Resolves with the uid of the ticket.
  createTicket: (request: Omit<CreateSupportIssue, 'file' | 'fileName'>, file?: File) => Promise<string>;
}

// createSupportIssue of the chat context adds the new message to whatever ticket the context still holds. That is right
// only when the DFX API adds the message to exactly that ticket (ticketJoinedBy): the chat then shows it at once, since
// the SDK does not load a ticket it holds again. For every other ticket the SDK's plain request (useSupportChat) is
// used, which leaves the held ticket as it is (otherwise the message would stay there, also marked as not sent after a
// refusal), and the chat loads the new ticket by its uid.
export function useSupportTicket(): SupportTicket {
  const { createIssue } = useSupportChat();
  const { supportIssue, createSupportIssue } = useSupportChatContext();

  async function createTicket(request: Omit<CreateSupportIssue, 'file' | 'fileName'>, file?: File): Promise<string> {
    const withFile: CreateSupportIssue = {
      ...request,
      file: file && (await toBase64(file)),
      fileName: file?.name,
    };
    const joinsHeld =
      supportIssue !== undefined &&
      !request.transaction &&
      ticketJoinedBy([supportIssue], request.type, request.reason) !== undefined;
    if (joinsHeld) return createSupportIssue(withFile, file);
    return (await createIssue(withFile)).uid;
  }

  return { createTicket };
}
