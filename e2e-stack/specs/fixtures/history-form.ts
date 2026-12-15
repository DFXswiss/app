import { followSwitch, followWalletApiFeature } from './feature-switches';
import { walletApiFeatures, type WalletApiEnv } from './wallet-api';

/**
 * Which history the desk shows and how its rows link to their pages, followed from the switches of the run and the
 * wallet-api the build calls (read at runtime), never assumed:
 * - `merged`: the merged history while the app switch walletBusinessHistory and wallet-api's feature dfxHistory are on
 *   (its rows «Received» and «Sent», a pending row named by its state «Pending» or «Processing», the entry page with
 *   the txid under «Chain transactions»); otherwise the Bitcoin history («Received Bitcoin», «Sent Bitcoin», a pending
 *   row «Unconfirmed», the Bitcoin page with its facts);
 * - `opaque`: the transaction pages open under wallet-api's opaque history id (/wallet/tx/h-…) while the app switch
 *   walletOpaqueTxIds and wallet-api's feature opaqueHistoryIds are on; otherwise under the txid.
 * The positions where a feature is off are proven in passkey-tx-links.spec.ts (the link form and the history wallet-api
 * refuses) and passkey-business-history.spec.ts (the merged history unreachable).
 */
export type HistoryForm = {
  merged: boolean;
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
  const opaque = followWalletApiFeature(features, 'opaqueHistoryIds') && appOpaque;
  return {
    merged,
    opaque,
    received: merged ? 'Received' : 'Received Bitcoin',
    sent: merged ? 'Sent' : 'Sent Bitcoin',
    pending: merged ? /Pending|Processing/ : /Unconfirmed/,
  };
}

/**
 * The address of the transaction page of `txid` in this form: /wallet/tx/<txid>, or with opaque links
 * /wallet/tx/<wallet-api's opaque history id>, which names no txid.
 */
export function txPageUrl(form: HistoryForm, txid: string): RegExp {
  return form.opaque ? /\/wallet\/tx\/h-[A-Za-z0-9_-]{22}(\?|$)/ : new RegExp(`/wallet/tx/${txid}(\\?|$)`);
}
