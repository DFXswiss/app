// The API decides the customer KYC gates and returns them in the capabilities of every UserV2 answer
// (GET /v2/user) and, for the KYC flow, as facts of the KYC info and session answers (docs/api-capability-design.md
// of DFXswiss/backend). The app keeps no KYC level threshold of its own: it reads these fields and maps them to UI.
// The SDK types do not declare all of them yet, and an older API leaves them out; each reader below states what a
// missing or malformed value means, always the answer that shows no wrong state and sends no request the API would
// refuse.

/** The single prerequisite of a discoverable action, as the API names it (`MissingPrerequisite`). */
export enum MissingPrerequisite {
  EMAIL = 'Email',
  KYC = 'Kyc',
}

export type DiscoverableCapability =
  { available: true } | { available: false; missingPrerequisite?: MissingPrerequisite | string };

export interface CustomerKycCapabilities {
  /** The account is not identified yet: its transactions are processed only after the name screening. */
  screeningNoticeRequired: boolean;
  /** The account may create recommendations (POST /v1/recommendation). */
  canRecommend: boolean;
  /** POST /v1/support/issue; missing `Email` means the mail is to be captured first. */
  createSupportTicket: DiscoverableCapability;
  /** A LimitRequest ticket; missing `Kyc` means the KYC flow is to be continued to the level the API requires. */
  requestLimitIncrease: DiscoverableCapability;
}

type RawCapabilities = Partial<Record<keyof CustomerKycCapabilities, unknown>>;

function readDiscoverable(value: unknown, whenMissing: DiscoverableCapability): DiscoverableCapability {
  if (typeof value !== 'object' || value === null) return whenMissing;
  const { available, missingPrerequisite } = value as { available?: unknown; missingPrerequisite?: unknown };
  if (available === true) return { available: true };
  if (available === false) {
    return typeof missingPrerequisite === 'string' ? { available: false, missingPrerequisite } : { available: false };
  }
  return whenMissing;
}

export function customerKycCapabilities(user: object | undefined): CustomerKycCapabilities {
  const capabilities = (user as { capabilities?: RawCapabilities } | undefined)?.capabilities;
  return {
    // a missing value shows no notice: the hint is informative only, the screening runs on the server anyway
    screeningNoticeRequired: capabilities?.screeningNoticeRequired === true,
    // a missing value hides the section: the API would refuse the recommendation without its KYC level
    canRecommend: capabilities?.canRecommend === true,
    // a missing or malformed value counts as not available and names no prerequisite: the app offers neither action
    // and sends nobody to a capture flow the API did not name
    createSupportTicket: readDiscoverable(capabilities?.createSupportTicket, { available: false }),
    requestLimitIncrease: readDiscoverable(capabilities?.requestLimitIncrease, { available: false }),
  };
}

// The SDK's user context keeps the user of the previous session when a signed-in session replaces another one (see
// src/contexts/session-user.context.tsx), and its answer names no session. A user answer counts for the current session
// only while it belongs to the session's account, as buy.screen.tsx binds the customer's data; otherwise there is no
// user to read capabilities from until the user of this account arrives, so nothing is decided on another account's
// answer.
export function sessionCustomer<T extends object>(user: T | undefined, sessionAccount: unknown): T | undefined {
  const accountId = (user as { accountId?: unknown } | undefined)?.accountId;
  return typeof sessionAccount === 'number' && accountId === sessionAccount ? user : undefined;
}

/** True when the action is blocked by exactly this prerequisite. */
export function isMissing(capability: DiscoverableCapability, prerequisite: MissingPrerequisite): boolean {
  return !capability.available && capability.missingPrerequisite === prerequisite;
}

export interface KycDataFacts {
  /** The contact data step is completed (contact completion; an account link has nothing to do). */
  contactDataComplete: boolean;
  /** The personal data step is completed (profile completion; an account link reached it through a merge). */
  personalDataComplete: boolean;
}

// A missing value counts as not complete: the contact and profile completion then go on with the KYC flow, which
// shows the API's next step, instead of leaving it early.
export function kycDataFacts(info: object | undefined): KycDataFacts {
  const facts = info as Partial<Record<keyof KycDataFacts, unknown>> | undefined;
  return {
    contactDataComplete: facts?.contactDataComplete === true,
    personalDataComplete: facts?.personalDataComplete === true,
  };
}
