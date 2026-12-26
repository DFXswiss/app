export const KnownRejectionType = 'KnownRejection';

// The stable `code` the DFX API adds to its refusals of a bank account (DFXswiss/backend, BankAccountErrorCode).
export const BankAccountRejectionCode = {
  MULTI_ACCOUNT_IBAN: 'MULTI_ACCOUNT_IBAN',
  KYC_ONLY_ACCOUNT: 'KYC_ONLY_ACCOUNT',
  BIC_NOT_ALLOWED: 'BIC_NOT_ALLOWED',
} as const;

// What the app reads of an API refusal.
export interface ApiRejection {
  code?: string;
  message?: string;
}

// A refusal the app explains with its own hint. A refusal the API sends with a code is found by that code only.
// `validationMessage` is the text of a request validation error of the API, which carries no code (its body is the
// list of failed constraints); only a refusal without a code is matched by it.
export interface KnownRejection {
  apiCode?: string;
  validationMessage: RegExp;
  hint: string;
}

export const BlockedBankRejection: KnownRejection & { apiCode: string } = {
  apiCode: BankAccountRejectionCode.BIC_NOT_ALLOWED,
  // IsDfxIbanValidator of the API: "<field> BIC not allowed"
  validationMessage: /\S+ BIC not allowed/,
  hint: 'This bank is not supported by DFX. Please use an account at a different bank.',
};

const KnownRejections: KnownRejection[] = [
  {
    // IsSwissPaymentTextValidator of the API: "<field> must only contain characters permitted in Swiss payment systems"
    validationMessage: /must only contain characters permitted in Swiss payment systems/,
    hint: 'Your name or address contains characters that our bank payments do not support. Please replace them with simple letters (e.g. l instead of ł) and try again.',
  },
  BlockedBankRejection,
];

// The `code` of a thrown API refusal (the SDK's ApiException carries the code of the response body), if it has one.
export function apiRejectionCode(error: unknown): string | undefined {
  const code = typeof error === 'object' && error !== null ? (error as ApiRejection).code : undefined;
  return typeof code === 'string' ? code : undefined;
}

export function isApiRejection(error: ApiRejection | undefined, code: string): boolean {
  return !!error?.code && error.code === code;
}

export function findKnownRejection(message: string, code?: string): KnownRejection | undefined {
  return KnownRejections.find((r) => (code ? r.apiCode === code : r.validationMessage.test(message)));
}
