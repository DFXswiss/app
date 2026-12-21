import { sparkSendResume } from '@dfx.swiss/core';
import type { WalletSparkSend } from '@dfx.swiss/core';
import type { SparkWalletInterface } from '@dfx.swiss/react';
import { useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { shortMiddle } from './passkey-bitcoin';
import { PASSKEY_ERROR_SEND_SIGNED } from './passkey-error-text';
import { NETWORK_UNAVAILABLE } from './passkey-network-receive';
import { sparkNetworkFor, usePasskeySpark } from './passkey-spark';
import { PRIMARY, QUIET } from './passkey-spark-receive';
import { DangerNotice } from './passkey-transfer';

// The Lightning payments of the account that have not ended yet, as wallet-api lists them (`sends.open` of
// useSparkWallet, read from GET /v1/wallet/spark/sends when the session starts and with every refresh). Owner decision
// of 2026-12-11: this list is the source of truth for an unfinished payment. The device keeps of a payment only the
// package's record of what the user started on this device (`sendRecords` of wallet-client.ts; CONTRIBUTING.md, "The
// device never stores wallet data", item 4): a row is taken up only with that record. What can be done with a row is
// what the package answers for it (`sparkSendResume`): a signed send is only followed, an unsigned one with a request
// id and a record of this device is taken up again, and every other one can only be declined or left to expire. wallet-api declines only a prepared send. A row the
// package marks `deviceSigned` (this device signed a package of that payment before) is decline-only with a warning
// that the earlier payment may still complete.

export const SPARK_OPEN_HINT = 'A Lightning payment is unfinished';
export const SPARK_OPEN_TITLE = 'Unfinished Lightning payments';
export const SPARK_OPEN_NONE = 'No Lightning payment is unfinished.';
export const SPARK_OPEN_LOADING = 'Loading the unfinished payments…';
export const SPARK_OPEN_FAILED = 'The unfinished payments could not be updated.';

// An unsigned payment this device cannot bind to a code scanned here: it was started on another device or in another
// browser profile, this device no longer holds its code, or wallet-api lists a payment the user never started. The
// package lists it without its request id (`declineOnly`) and pays it only when the code is scanned again.
export const SPARK_OPEN_UNBOUND =
  'This payment cannot be continued here: this device does not hold the code it was started with. Decline it, or scan the code again to pay.';
export const SPARK_OPEN_SCAN_AGAIN = 'Scan the code again';
// An unsigned payment of which this device signed a package before (`deviceSigned` of the package's list): wallet-api
// lists it as not signed, but the earlier package may still be paid. It is never signed again; a new scan is a new
// payment.
export const SPARK_OPEN_SIGNED = PASSKEY_ERROR_SEND_SIGNED;

// What the wallet says about a row, by the package's answer for it.
const RESUME_TEXTS: Record<string, string> = {
  follow: 'This payment is on its way. It is only checked, never paid again.',
  takeUp: 'This payment was started but not confirmed yet.',
  declineOnly: SPARK_OPEN_UNBOUND,
};

// The hint of the wallet home was followed: the send page opens on the list instead of the camera. This is only the
// memory of the running page (a reload forgets it, and the hint is there again); it says nothing about a payment.
let listAsked = false;

export function askSparkOpenSends(asked: boolean): void {
  listAsked = asked;
}

export function sparkOpenSendsAsked(): boolean {
  return listAsked;
}

// Whether the list names the send and the package answers `takeUp` for its row: it is unsigned and carries its
// request id, so `resumeSend` asks wallet-api for the same send again. Only while wallet-api offers the network the send
// pays on (`networks`, sparkNetworkFor).
export function sparkSendCanBeTakenUp(open: WalletSparkSend[], sendId: string, networks: SparkSendNetworks): boolean {
  const listed = open.find((send) => send.id === sendId);
  return listed !== undefined && sparkSendResume(listed) === 'takeUp' && networks[sparkNetworkFor(listed)] === true;
}

// Whether the list names the send as one this device can only decline (no code of it held here, or signed before).
export function sparkSendDeclineOnly(open: WalletSparkSend[], sendId: string): boolean {
  const listed = open.find((send) => send.id === sendId);
  return listed !== undefined && sparkSendResume(listed) === 'declineOnly';
}

// Whether the list names the send as one of which this device signed a package before (`deviceSigned`).
export function sparkSendDeviceSigned(open: WalletSparkSend[], sendId: string): boolean {
  return open.find((send) => send.id === sendId)?.deviceSigned === true;
}

// What the wallet says about a row.
function resumeText(send: WalletSparkSend, resume: string): string {
  return send.deviceSigned === true ? SPARK_OPEN_SIGNED : RESUME_TEXTS[resume];
}

// The hint that a Lightning payment is unfinished, on the wallet home and on the send page. It renders nothing
// while Lightning is off or the list names no open send.
export function PasskeySparkOpenHint({ onShow }: { onShow: () => void }): JSX.Element | null {
  const { translate } = useSettingsContext();
  const spark = usePasskeySpark();
  if (!spark || spark.status !== 'open' || spark.wallet.sends.open.length === 0) return null;
  return (
    <div
      role="status"
      data-testid="passkey-spark-open-hint"
      className="mt-3 flex min-h-[52px] items-center justify-between gap-3 rounded-[16px] bg-[#fcf6e1] px-4 py-2 text-sm text-dfxBlue-800"
    >
      <span className="min-w-0 font-semibold">{translate('screens/home', SPARK_OPEN_HINT)}</span>
      <button type="button" className="min-h-[44px] shrink-0 px-2 font-semibold underline" onClick={onShow}>
        {translate('screens/home', 'Show')}
      </button>
    </div>
  );
}

function amountOf(send: WalletSparkSend, sats: string): string | undefined {
  if (send.amountFiat) return `${send.amountFiat.amount} ${send.amountFiat.currency.toUpperCase()}`;
  return send.amountSats === null ? undefined : `${send.amountSats} ${sats}`;
}

// The networks of wallet-api's `networks` that the Spark session may pay on (sparkNetworkFor): a Spark address needs
// Spark, every other send Lightning.
export type SparkSendNetworks = Readonly<Record<'Spark' | 'Lightning', boolean>>;

// The list itself: the send view shows it when it has no destination to pay. A send whose network wallet-api no
// longer offers (`networks`, also a list read before the switch changed) is never taken up again here: the row says
// that network is not available, and only checking a signed send and declining a prepared one stay.
export function PasskeySparkOpenSends({
  wallet,
  networks,
  onBack,
}: {
  wallet: SparkWalletInterface;
  networks: SparkSendNetworks;
  onBack: () => void;
}): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  // The row whose decline is on its way: its buttons wait for wallet-api's answer.
  const [declining, setDeclining] = useState<string>();
  const { sends } = wallet;

  const decline = (id: string): void => {
    setDeclining(id);
    void wallet.declineOpenSend(id).finally(() => setDeclining(undefined));
  };

  return (
    <div className="grid gap-3" data-testid="passkey-spark-open-sends">
      <h2 className="text-base font-semibold text-dfxBlue-800">{t(SPARK_OPEN_TITLE)}</h2>
      {sends.errorCode !== undefined ? <DangerNotice title={t(SPARK_OPEN_FAILED)} /> : null}
      {sends.open.length === 0 ? (
        <p role="status" className="py-4 text-center text-dfxGray-800">
          {t(sends.loadedAt === null && sends.errorCode === undefined ? SPARK_OPEN_LOADING : SPARK_OPEN_NONE)}
        </p>
      ) : (
        <ul className="grid gap-3">
          {sends.open.map((send) => {
            const resume = sparkSendResume(send);
            const amount = amountOf(send, t('sats'));
            const busy = declining !== undefined;
            const network = sparkNetworkFor(send);
            const refused = resume === 'takeUp' && networks[network] !== true;
            return (
              <li
                key={send.id}
                data-testid="passkey-spark-open-send"
                data-resume={resume}
                data-device-signed={send.deviceSigned === true ? 'true' : undefined}
                data-refused={refused ? network : undefined}
                className="grid gap-2 rounded-[16px] bg-dfxGray-300 p-4"
              >
                <p className="break-words font-semibold text-dfxBlue-800">
                  {shortMiddle(send.destination, 14, 10)}
                  {amount === undefined ? '' : ` · ${amount}`}
                </p>
                <p className="text-sm text-dfxBlue-400">{new Date(send.createdAt).toLocaleString(locale)}</p>
                <p className="text-sm leading-[1.43] text-dfxBlue-800">
                  {refused
                    ? translate('screens/home', NETWORK_UNAVAILABLE, { network: t(network) })
                    : t(resumeText(send, resume))}
                </p>
                {resume === 'declineOnly' || refused ? null : (
                  <button
                    type="button"
                    className={PRIMARY}
                    disabled={busy}
                    onClick={() => void wallet.resumeSend(send.id)}
                  >
                    {t(resume === 'follow' ? 'Check this payment' : 'Continue this payment')}
                  </button>
                )}
                {resume !== 'follow' && send.status === 'prepared' ? (
                  <button type="button" className={QUIET} disabled={busy} onClick={() => decline(send.id)}>
                    {t('Decline this payment')}
                  </button>
                ) : null}
                {resume === 'declineOnly' ? (
                  // A new scan pays it again, bound to the code on this device.
                  <button type="button" className={QUIET} onClick={onBack}>
                    {t(SPARK_OPEN_SCAN_AGAIN)}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <button type="button" className={QUIET} onClick={onBack}>
        {t('Back')}
      </button>
    </div>
  );
}
