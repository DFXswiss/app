import { followSwitch, followWalletApiFeature } from './feature-switches';
import { walletApiFeatures, type WalletApiEnv } from './wallet-api';

/**
 * Which history the desk shows and under which address its rows open their pages, followed from the switches of the
 * run and the wallet-api the build calls (read at runtime), never assumed:
 * - `merged`: the merged history while the app switch walletBusinessHistory and wallet-api's feature dfxHistory are on
 *   (its rows «Received» and «Sent», a pending row named by its state «Pending» or «Processing», the entry page with
 *   the txid under «Chain transactions»); otherwise the Bitcoin history («Received Bitcoin», «Sent Bitcoin», a pending
 *   row «Unconfirmed», the Bitcoin page with its facts);
 * - `apiOpaque`: wallet-api's feature opaqueHistoryIds. A row of the merged history opens its entry under the id
 *   wallet-api gives it (passkey-desk.tsx, openHistoryRow -> walletTxPath(entry.id)): `h-…` while this feature is on,
 *   `c-<network id>-<txid>` while it is off; the app switch walletOpaqueTxIds has no effect on it;
 * - `opaque`: the app switch walletOpaqueTxIds and wallet-api's opaqueHistoryIds both on (opaqueTxLinks of
 *   passkey-bitcoin.ts). A row of the Bitcoin history and the Bitcoin page of a payment wallet-api still sends or could
 *   not send (in either history) open under `h-…` while it is true, under the txid while it is false.
 * The positions where a feature is off are proven in passkey-tx-links.spec.ts (the link form) and
 * passkey-business-history.spec.ts (the merged history unreachable).
 */
export type HistoryForm = {
  merged: boolean;
  apiOpaque: boolean;
  opaque: boolean;
  /** The title of a received payment's row and of its page. */
  received: string;
  /** The title of a sent payment's row and of its page once it is in the history. */
  sent: string;
  /** The text of a pending row of the chain: «Unconfirmed», or the state of a merged entry. */
  pending: RegExp;
};

export async function historyForm(env: WalletApiEnv = 'loc'): Promise<HistoryForm> {
  const features = await walletApiFeatures(env);
  const appMerged = followSwitch('walletBusinessHistory');
  const merged = followWalletApiFeature(features, 'dfxHistory') && appMerged;
  const appOpaque = followSwitch('walletOpaqueTxIds');
  const apiOpaque = followWalletApiFeature(features, 'opaqueHistoryIds');
  return {
    merged,
    apiOpaque,
    opaque: apiOpaque && appOpaque,
    received: merged ? 'Received' : 'Received Bitcoin',
    sent: merged ? 'Sent' : 'Sent Bitcoin',
    pending: merged ? /Pending|Processing/ : /Unconfirmed/,
  };
}

const OPAQUE_PAGE = /\/wallet\/tx\/h-[A-Za-z0-9_-]{22}(\?|$)/;

/**
 * The address of the page a history row of the chain transaction `txid` opens: in the merged history the entry page
 * (h-… with wallet-api's opaqueHistoryIds, else c-<network id>-<txid>), in the Bitcoin history the Bitcoin page (h-…
 * with `opaque`, else the txid).
 */
export function historyRowUrl(form: HistoryForm, txid: string): RegExp {
  if (form.merged) return form.apiOpaque ? OPAQUE_PAGE : new RegExp(`/wallet/tx/c-[^/?]+-${txid}(\\?|$)`);
  return paymentPageUrl(form, txid);
}

/**
 * The address of the Bitcoin page of a payment wallet-api still sends or could not send, which its row opens in either
 * history (passkey-desk.tsx, openPayment with txPageId): h-… with `opaque`, else the txid.
 */
export function paymentPageUrl(form: HistoryForm, txid: string): RegExp {
  return form.opaque ? OPAQUE_PAGE : new RegExp(`/wallet/tx/${txid}(\\?|$)`);
}
