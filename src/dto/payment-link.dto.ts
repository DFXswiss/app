import { Asset, Blockchain, PaymentLinkPaymentStatus, TransferMethod } from '@dfx.swiss/react';

// the page state of a link without an active payment; the API never sends it as a status
export enum NoPaymentLinkPaymentStatus {
  NO_PAYMENT = 'NoPayment',
}

export type ExtendedPaymentLinkStatus = PaymentLinkPaymentStatus | NoPaymentLinkPaymentStatus;

export interface WalletInfo {
  id: number;
  name: string;
  websiteUrl?: string;
  iconUrl: string;
  deepLink?: string;
  hasActionDeepLink?: boolean;
  appStoreUrl?: string;
  playStoreUrl?: string;
  recommended?: boolean;
  supportedMethods: TransferMethod[];
  supportedAssets?: Asset[];
  semiCompatible?: boolean;
  active?: boolean;
}

export enum PaymentLinkWalletPaymentState {
  PAYABLE = 'Payable',
  SENT = 'Sent',
  UNSUPPORTED_BLOCKCHAIN = 'UnsupportedBlockchain',
  INSUFFICIENT_BALANCE = 'InsufficientBalance',
}

// the API's answer for the wallet of the in-app wallet browser (GET lnurlp/wallet/:id)
export interface PaymentLinkWalletPayment {
  state: PaymentLinkWalletPaymentState;
  blockchain?: Blockchain;
  asset?: string;
  amount?: number;
  transaction?: {
    chainId: string;
    from: string;
    to: string;
    data: string;
    value: string;
  };
  txId?: string;
}
