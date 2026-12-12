import { storageGet, storageRemove, storageSet } from '../util/safe-storage';

export interface SessionStoreItem<T> {
  get: () => T | undefined;
  set: (item: T) => void;
  remove: () => void;
}

export interface SessionStoreInterface {
  supportIssueUid: SessionStoreItem<string>;
  paymentLinkApiUrlStore: SessionStoreItem<string>;
  // the in-app wallet's transfer whose report the API has not confirmed yet (JSON)
  paymentLinkReportStore: SessionStoreItem<string>;
  editMailReturn: SessionStoreItem<string>;
}

enum SessionStoreKey {
  SUPPORT_ISSUE_UID = 'dfx.supportIssueUid',
  PAYMENT_LINK_API_URL = 'dfx.paymentLinkApiUrl',
  PAYMENT_LINK_REPORT = 'dfx.paymentLinkReport',
  EDIT_MAIL_RETURN = 'dfx.editMailReturn',
}

export function useSessionStore(): SessionStoreInterface {
  function set(key: SessionStoreKey, value: string) {
    storageSet('sessionStorage', key, value);
  }

  function get(key: SessionStoreKey): string | undefined {
    return storageGet('sessionStorage', key);
  }

  function remove(key: SessionStoreKey) {
    storageRemove('sessionStorage', key);
  }

  return {
    supportIssueUid: {
      get: () => get(SessionStoreKey.SUPPORT_ISSUE_UID),
      set: (value: string) => set(SessionStoreKey.SUPPORT_ISSUE_UID, value),
      remove: () => remove(SessionStoreKey.SUPPORT_ISSUE_UID),
    },
    paymentLinkApiUrlStore: {
      get: () => get(SessionStoreKey.PAYMENT_LINK_API_URL),
      set: (value: string) => set(SessionStoreKey.PAYMENT_LINK_API_URL, value),
      remove: () => remove(SessionStoreKey.PAYMENT_LINK_API_URL),
    },
    paymentLinkReportStore: {
      get: () => get(SessionStoreKey.PAYMENT_LINK_REPORT),
      set: (value: string) => set(SessionStoreKey.PAYMENT_LINK_REPORT, value),
      remove: () => remove(SessionStoreKey.PAYMENT_LINK_REPORT),
    },
    editMailReturn: {
      get: () => get(SessionStoreKey.EDIT_MAIL_RETURN),
      set: (value: string) => set(SessionStoreKey.EDIT_MAIL_RETURN, value),
      remove: () => remove(SessionStoreKey.EDIT_MAIL_RETURN),
    },
  };
}
