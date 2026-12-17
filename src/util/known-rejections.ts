export const KnownRejectionType = 'KnownRejection';

// The stable `code` the DFX API adds to its refusals of a bank account (DFXswiss/backend, BankAccountErrorCode).
export const BankAccountRejectionCode = {
  MULTI_ACCOUNT_IBAN: 'MultiAccountIban',
  KYC_ONLY_ACCOUNT: 'KycOnlyAccount',
  BIC_NOT_ALLOWED: 'BicNotAllowed',
} as const;

// What the app reads of an API refusal.
export interface ApiRejection {
  code?: string;
  message?: string;
}

export interface KnownRejection {
  apiCode?: string;
  apiMessage: string;
  hint: string;
}

export const BlockedBankRejection: KnownRejection & { apiCode: string } = {
  apiCode: BankAccountRejectionCode.BIC_NOT_ALLOWED,
  apiMessage: 'BIC not allowed',
  hint: 'This bank is not supported by DFX. Please use an account at a different bank.',
};

const KnownRejections: KnownRejection[] = [
  {
    apiMessage: 'must only contain characters permitted in Swiss payment systems',
    hint: 'Your name or address contains characters that our bank payments do not support. Please replace them with simple letters (e.g. l instead of ł) and try again.',
  },
  BlockedBankRejection,
];

// A refusal is decided on its code. The message is read only for a refusal without a code: a request
// validation error of the API (it carries no code) and an API that does not send the code yet.
export function isApiRejection(error: ApiRejection | undefined, code: string, messageFallback: string): boolean {
  if (!error) return false;
  if (error.code) return error.code === code;
  return error.message?.includes(messageFallback) ?? false;
}

// A rejection without an API code (the Swiss payment text check is a request validation error) is found by its
// message.
export function findKnownRejection(message: string, code?: string): KnownRejection | undefined {
  return KnownRejections.find((r) =>
    r.apiCode ? isApiRejection({ code, message }, r.apiCode, r.apiMessage) : message.includes(r.apiMessage),
  );
}
