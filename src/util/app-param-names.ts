import type { AppParams } from '../contexts/app-handling.context';

// The URL name of each parameter a standalone page start reads into the app-handling params (extractUrlParams).
// `personalIban` is not part of the params state; its URL name is `personal-iban`.
export const APP_PARAM_URL_NAMES: Record<Exclude<keyof AppParams, 'personalIban'>, string> = {
  headless: 'headless',
  borderless: 'borderless',
  hideTargetSelection: 'hide-target-selection',
  flags: 'flags',
  lang: 'lang',
  address: 'address',
  signature: 'signature',
  pubkey: 'pubkey',
  mail: 'mail',
  accountType: 'account-type',
  firstName: 'first-name',
  lastName: 'last-name',
  street: 'street',
  houseNumber: 'house-number',
  zip: 'zip',
  city: 'city',
  country: 'country',
  organizationName: 'organization-name',
  organizationStreet: 'organization-street',
  organizationHouseNumber: 'organization-house-number',
  organizationZip: 'organization-zip',
  organizationCity: 'organization-city',
  organizationCountry: 'organization-country',
  phone: 'phone',
  invite: 'invite',
  wallet: 'wallet',
  wallets: 'wallets',
  refcode: 'refcode',
  specialCode: 'special-code',
  recommendationCode: 'recommendation-code',
  session: 'session',
  redirect: 'redirect',
  type: 'type',
  redirectUri: 'redirect-uri',
  autoStart: 'auto-start',
  mode: 'mode',
  blockchain: 'blockchain',
  blockchains: 'blockchains',
  balances: 'balances',
  amountIn: 'amount-in',
  amountOut: 'amount-out',
  assets: 'assets',
  assetIn: 'asset-in',
  assetOut: 'asset-out',
  paymentMethod: 'payment-method',
  bankAccount: 'bank-account',
  externalTransactionId: 'external-transaction-id',
};

// The wallet name a DFX sign-in sends: an invitation link names its wallet in `invite`, which is kept in the stored
// params like `wallet` and wins over it, so the account it opens belongs to that invitation.
export function walletParam(params: Pick<AppParams, 'invite' | 'wallet'>): string | undefined {
  return params.invite || params.wallet;
}

export const TRADE_RESET: {
  queryParam: string;
  queryValue: string;
  paths: string[];
  urlParams: string[];
  appParams: Partial<AppParams>;
} = {
  queryParam: 'dfx-trade-reset',
  queryValue: '1',
  paths: ['/buy', '/sell', '/swap'],
  urlParams: [
    'amount',
    'amount-in',
    'amount-out',
    'asset',
    'assets',
    'asset-in',
    'asset-out',
    'currency',
    'blockchain',
    'payment-method',
    'bank-account',
    'external-transaction-id',
    'personal-iban',
    'lightning',
    'key',
    // Never copy credentials, customer data or supplied balances into a generated cross-trade link.
    'address',
    'signature',
    'pubkey',
    'mail',
    'account-type',
    'first-name',
    'last-name',
    'street',
    'house-number',
    'zip',
    'city',
    'country',
    'organization-name',
    'organization-street',
    'organization-house-number',
    'organization-zip',
    'organization-city',
    'organization-country',
    'phone',
    'session',
    'special-code',
    'balances',
  ],
  appParams: {
    blockchain: undefined,
    amountIn: undefined,
    amountOut: undefined,
    assets: undefined,
    assetIn: undefined,
    assetOut: undefined,
    paymentMethod: undefined,
    bankAccount: undefined,
    externalTransactionId: undefined,
    personalIban: undefined,
  },
};
