import { Department } from '@dfx.swiss/react';
import { useMemo } from 'react';
import { useGuardedApi } from './guarded-api.hook';

// re-exported for existing call sites; canonical definition lives in the pure stats module
export { CustomerAuthor } from 'src/util/support-stats';

export const ASSIGNABLE_DEPARTMENTS: Department[] = [Department.SUPPORT, Department.COMPLIANCE];

// The customer-waiting tiers the API answers (SupportWaitTier in DFXswiss/backend).
export type SupportWaitTierKey = 'New' | '12h' | '24h';

export interface SupportWaitTier {
  key: SupportWaitTierKey;
  minHours: number;
  maxHours?: number; // absent: open-ended
  escalation: boolean;
}

// The app a ticket was opened from, as the API answers it (ClientSource in DFXswiss/backend).
export type SupportIssueSource = 'DFX' | 'RealUnit';

export interface SupportIssueListItem {
  id: number;
  uid: string;
  type: string;
  reason: string;
  state: string;
  name: string;
  clerk?: string;
  department?: string;
  source?: SupportIssueSource; // missing from an API that predates the field
  isVipCustomer?: boolean; // missing from the RealUnit routes and from an API that predates the field
  created: string;
  updated?: string;
  messageCount: number;
  lastMessageDate?: string;
  lastMessageAuthor?: string;
  // whose turn it is and how long the customer waits, decided by the API at the time of the answer
  needsReply: boolean;
  unassigned: boolean;
  customerWaitingSince?: string;
  waitTiers: SupportWaitTierKey[]; // every tier the waiting time falls into, ascending severity
  escalated: boolean;
  customerOrigins?: string[]; // through whom the customer came to DFX; missing if directly or from an API without the field
}

export interface SupportIssueListPage {
  data: SupportIssueListItem[];
  total: number;
  waitTiers: SupportWaitTier[]; // ascending severity
}

export interface SupportIssueInternalAccountData {
  id: number;
  status: string;
  verifiedName?: string;
  completeName?: string;
  accountType?: string;
  kycLevel: string;
  depositLimit?: number;
  annualVolume: number;
  isVipCustomer?: boolean; // missing from the RealUnit routes and from an API that predates the field
  kycHash: string;
  country?: { name: string };
  language?: { name?: string; symbol?: string };
  customerOrigins?: string[]; // as in SupportIssueListItem
}

export interface SupportIssueInternalTransactionData {
  id: number;
  sourceType: string;
  type: string;
  amlCheck?: string;
  amlReason?: string;
  comment?: string;
  inputAmount?: number;
  inputAsset?: string;
  inputBlockchain?: string;
  outputAmount?: number;
  outputAsset?: string;
  outputBlockchain?: string;
  wallet?: { name: string; amlRules: string; isKycClient: boolean };
  isComplete?: boolean;
}

export interface SupportIssueInternalLimitRequestData {
  id: number;
  limit: number;
  acceptedLimit?: number;
  investmentDate: string;
  fundOrigin: string;
  fundOriginText?: string;
  decision?: string;
}

export interface SupportIssueInternalTransactionMissingData {
  senderIban?: string;
  receiverIban?: string;
  date?: string;
}

export interface SupportIssueInternalData {
  id: number;
  created: string;
  uid: string;
  type: string;
  department?: string;
  reason: string;
  state: string;
  name: string;
  clerk?: string;
  account: SupportIssueInternalAccountData;
  transaction?: SupportIssueInternalTransactionData;
  limitRequest?: SupportIssueInternalLimitRequestData;
  transactionMissing?: SupportIssueInternalTransactionMissingData;
}

/**
 * A proposed answer offered to the clerk. Suggestions are submitted through the API only — this
 * app reads them and records the decision, it never writes one. Only what the screen reads is typed;
 * the API also answers `state` and `handled`.
 */
export interface SupportReplySuggestion {
  /** the message the suggestion answers — and the id it is addressed by */
  messageId: number;
  text: string;
  /** the answered message is no longer the newest one — the conversation has moved on */
  isStale: boolean;
  created: string;
}

export interface SupportMessageInfo {
  id: number;
  author: string;
  message?: string;
  fileName?: string;
  created: string;
  origin?: 'InApp' | 'Email';
  // Set once a clerk transferred the attachment into the customer's KYC file.
  kycFileId?: number;
  kycFileName?: string;
}

export interface UserSearchResult {
  id: number;
  kycStatus: string;
  accountType?: string;
  mail?: string;
  name?: string;
}

export interface SupportStatBucket {
  key: string; // "YYYY-MM-DD" (daily) or "YYYY-MM" (monthly)
  count: number;
}

export interface SupportResolutionBucket {
  key: string; // issue type
  avgHours: number;
  count: number;
}

export interface SupportStatisticsPeriod {
  days: number;
  unit: 'Day' | 'Month'; // the calendar unit of the trend buckets
  count: number; // number of trend buckets
}

export interface SupportStatisticsDto {
  periodDays: number;
  total: number;
  avgMessages: number;
  perDay: number;
  granularity: 'day' | 'month';
  trend: SupportStatBucket[]; // oldest first, Europe/Zurich calendar days or months
  avgResolutionHours: number;
  resolutionByType: SupportResolutionBucket[];
  periods: SupportStatisticsPeriod[]; // the periods the API answers for
}

export function useSupportDashboard() {
  // staff endpoints answer with HTTP 403 { code: 'TFA_REQUIRED' } when the session still needs 2FA;
  // useGuardedApi routes that into the bearer-based 2FA flow instead of surfacing a raw error
  const { call: guardedCall } = useGuardedApi();

  async function getIssueList(params?: {
    department?: string;
    states?: string;
    type?: string;
    take?: number;
    skip?: number;
    query?: string;
  }): Promise<SupportIssueListPage> {
    const queryParts = Object.entries(params ?? {})
      .filter(([, v]) => v != null && v !== '')
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
    const queryString = queryParts.length ? `?${queryParts.join('&')}` : '';

    return guardedCall<SupportIssueListPage>({
      url: `support/issue/list${queryString}`,
      method: 'GET',
    });
  }

  async function getIssueCounts(): Promise<Record<string, number>> {
    return guardedCall<Record<string, number>>({
      url: 'support/issue/counts',
      method: 'GET',
    });
  }

  async function getIssueActivity(since?: Date): Promise<{ count: number; latestAt?: string }> {
    const query = since ? `?since=${encodeURIComponent(since.toISOString())}` : '';
    return guardedCall<{ count: number; latestAt?: string }>({
      url: `support/issue/activity${query}`,
      method: 'GET',
    });
  }

  // Without a period the API answers its default period.
  async function getIssueStatistics(periodDays?: number): Promise<SupportStatisticsDto> {
    return guardedCall<SupportStatisticsDto>({
      url: periodDays == null ? 'support/issue/statistics' : `support/issue/statistics?days=${periodDays}`,
      method: 'GET',
    });
  }

  async function getClerks(): Promise<string[]> {
    return guardedCall<string[]>({
      url: 'support/issue/clerks',
      method: 'GET',
    });
  }

  // the clerk name mapped to the logged-in support account (null if unmapped)
  async function getMyClerk(): Promise<string | undefined> {
    const result = await guardedCall<{ clerk: string | null }>({
      url: 'support/issue/clerk',
      method: 'GET',
    });
    return result.clerk?.trim() || undefined;
  }

  async function getIssueData(issueId: number): Promise<SupportIssueInternalData> {
    return guardedCall<SupportIssueInternalData>({
      url: `support/issue/${issueId}/data`,
      method: 'GET',
    });
  }

  async function updateIssue(
    issueId: number,
    data: { state?: string; clerk?: string; department?: string },
  ): Promise<void> {
    return guardedCall<void>({
      url: `support/issue/${issueId}`,
      method: 'PUT',
      data,
    });
  }

  async function sendMessage(
    issueId: number,
    data: { author: string; message?: string; file?: string; fileName?: string },
  ): Promise<SupportMessageInfo> {
    return guardedCall<SupportMessageInfo>({
      url: `support/issue/${issueId}/message`,
      method: 'POST',
      data,
    });
  }

  async function createIssue(
    userDataId: number,
    data: {
      type: string;
      reason: string;
      name: string;
      department?: string;
      author: string;
      message?: string;
      file?: string;
      fileName?: string;
    },
  ): Promise<void> {
    return guardedCall<void>({
      url: `support/issue/support?userDataId=${userDataId}`,
      method: 'POST',
      data,
    });
  }

  async function searchUsers(key: string): Promise<UserSearchResult[]> {
    const result = await guardedCall<{ userDatas: UserSearchResult[] }>({
      url: `support?key=${encodeURIComponent(key)}`,
      method: 'GET',
    });
    return result.userDatas ?? [];
  }

  async function getIssueMessages(issueUid: string, fromMessageId?: number): Promise<SupportMessageInfo[]> {
    const query = fromMessageId ? `?fromMessageId=${fromMessageId}` : '';
    const result = await guardedCall<{ messages: SupportMessageInfo[] }>({
      url: `support/issue/${issueUid}${query}`,
      method: 'GET',
    });
    return result.messages;
  }

  // the newest suggestion still awaiting a decision (undefined when there is none)
  async function getReplySuggestion(issueId: number): Promise<SupportReplySuggestion | undefined> {
    const result = await guardedCall<{ suggestion: SupportReplySuggestion | null }>({
      url: `support/issue/${issueId}/suggestion`,
      method: 'GET',
    });
    return result.suggestion ?? undefined;
  }

  async function acceptReplySuggestion(issueId: number, messageId: number): Promise<SupportReplySuggestion> {
    return guardedCall<SupportReplySuggestion>({
      url: `support/issue/${issueId}/suggestion/${messageId}/accept`,
      method: 'PUT',
    });
  }

  async function rejectReplySuggestion(issueId: number, messageId: number): Promise<SupportReplySuggestion> {
    return guardedCall<SupportReplySuggestion>({
      url: `support/issue/${issueId}/suggestion/${messageId}/reject`,
      method: 'PUT',
    });
  }

  async function getMessageFile(
    issueId: string,
    messageId: number,
    access: 'View' | 'Download' = 'View',
  ): Promise<{ data: { type: string; data: number[] }; contentType: string }> {
    return guardedCall<{ data: { type: string; data: number[] }; contentType: string }>({
      url: `support/issue/${issueId}/message/${messageId}/file?access=${access}`,
      method: 'GET',
    });
  }

  // Copies a message attachment server-side into the customer's KYC file (Compliance role). The
  // title becomes the descriptive part of the stored file name; the API answers with the updated message.
  async function transferMessageFileToKycFile(
    issueId: string,
    messageId: number,
    title: string,
  ): Promise<SupportMessageInfo> {
    return guardedCall<SupportMessageInfo>({
      url: `support/issue/${issueId}/message/${messageId}/kycFile`,
      method: 'PUT',
      data: { title },
    });
  }

  return useMemo(
    () => ({
      getIssueList,
      getIssueCounts,
      getIssueActivity,
      getIssueStatistics,
      getClerks,
      getMyClerk,
      getIssueData,
      updateIssue,
      sendMessage,
      createIssue,
      getIssueMessages,
      getMessageFile,
      transferMessageFileToKycFile,
      searchUsers,
      getReplySuggestion,
      acceptReplySuggestion,
      rejectReplySuggestion,
    }),
    [guardedCall],
  );
}
