// The `code` the DFX API sends next to `statusCode` and `message` when it refuses a mail, an account merge or a 2FA
// setup. The screens decide on it, never on the message text, which is only shown.
export enum AccountErrorCode {
  // the mail belongs to another account and no merge request was sent
  ACCOUNT_EXISTS = 'ACCOUNT_EXISTS',
  // the mail belongs to another account and a merge request mail is on its way to it
  ACCOUNT_MERGE_REQUESTED = 'ACCOUNT_MERGE_REQUESTED',
  MERGE_REQUEST_EXPIRED = 'MERGE_REQUEST_EXPIRED',
  MERGE_ACCOUNTS_CHANGED = 'MERGE_ACCOUNTS_CHANGED',
  TFA_ALREADY_SET_UP = 'TFA_ALREADY_SET_UP',
}
