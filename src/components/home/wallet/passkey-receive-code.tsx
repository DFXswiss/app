import { useState, type JSX, type ReactNode } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { Lnurl } from '../../../util/lnurl';
import { QrBasic } from '../../payment/qr-code';
import { addressGroups, formatBtc, shortMiddle } from './passkey-bitcoin';
import { COPY_REFUSED_TILE, type CopyFeedback } from './passkey-copy';
import { PRICES_NOT_CURRENT } from './passkey-fiat-value';
import { GlassIcon } from './passkey-glass/page-parts';
import PasskeyQrMark, { type QrSign } from './passkey-qr-mark';
import type { ReceiveRequest } from './passkey-receive-request';
import { TEST_VALUE_HINT } from './passkey-wallet-card';

// The deposit view of the glass design, the same for On-Chain, Spark and Lightning: one card with the QR code, the
// address in one line, which shows the whole address when tapped, then Copy and, where the browser shares, Share.
// `whole`: the address reads as one word (a Lightning address), and its QR code holds the payment link, as in
// ReceiveDeposit. With an asked amount (`request`) the card shows the amount, its value and the note above the code, and
// the code, Copy and Share carry the payment link of it.
export default function PasskeyReceiveCode({
  address,
  whole,
  sign,
  request,
  copied,
  onCopy,
  notice,
  locked = false,
}: {
  // The address is not to be handed on now: no code is drawn, and Copy and Share are off.
  locked?: boolean;
  address: string;
  whole: boolean;
  sign?: QrSign;
  request?: ReceiveRequest;
  copied: CopyFeedback | undefined;
  onCopy: () => void;
  // Stands below the card.
  notice?: ReactNode;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  // The address that shows in full; another address starts in one line again.
  const [opened, setOpened] = useState<string>();
  const open = opened === address;
  const share = (navigator as Partial<Pick<Navigator, 'share'>>).share;
  const shown = open ? addressGroups(address) : [shortMiddle(address, 8, 8)];
  const code = request ? request.payload : whole ? Lnurl.addressToPaymentLink(address) : address;
  return (
    <>
      <div className="passkey-receive-card" data-testid="passkey-receive-card">
        {/* Always there: a screen reader reads only what changes in a live region it already knows. */}
        <div className="contents" aria-live="polite">
          {request ? (
            <div className="passkey-receive-asked" data-testid="passkey-receive-asked">
              <p>{formatBtc(request.sats)}</p>
              {request.value ? <p>{request.value.text}</p> : null}
              {request.value?.stale ? <p>{t(PRICES_NOT_CURRENT)}</p> : null}
              {request.value?.testValue ? <p>{t(TEST_VALUE_HINT)}</p> : null}
              {request.note === undefined ? null : <p className="passkey-receive-note">{request.note}</p>}
            </div>
          ) : null}
        </div>
        <div className="passkey-receive-qr" data-testid="passkey-receive-qr">
          {address !== '' && !locked ? (
            <QrBasic data={code} frame={false} mark={sign && <PasskeyQrMark sign={sign} />} />
          ) : null}
        </div>
        <button
          type="button"
          className="passkey-receive-line"
          data-testid="passkey-receive-address"
          aria-label={address}
          aria-expanded={open}
          onClick={() => setOpened(open ? undefined : address)}
        >
          {whole ? (
            <span className={open ? 'break-all' : 'truncate'}>{address}</span>
          ) : (
            shown.map((group, index) => <span key={`${index}:${group}`}>{group}</span>)
          )}
        </button>
        <div className="passkey-receive-buttons">
          <button type="button" className="passkey-glass-button" disabled={locked} onClick={onCopy}>
            <GlassIcon path="M9 9h10v10H9zM5 15V5h10" className="h-5 w-5 shrink-0" />
            {t(copied === undefined ? 'Copy' : copied.ok ? 'Copied' : COPY_REFUSED_TILE)}
          </button>
          {typeof share === 'function' ? (
            <button
              type="button"
              className="passkey-glass-button"
              disabled={locked}
              onClick={() =>
                void share.call(navigator, { text: request ? request.payload : address }).catch(() => undefined)
              }
            >
              <GlassIcon
                path="M12 3v12M8 7l4-4 4 4M5 12v7a1 1 0 001 1h12a1 1 0 001-1v-7"
                className="h-5 w-5 shrink-0"
              />
              {t('Share')}
            </button>
          ) : null}
        </div>
      </div>
      {notice}
    </>
  );
}
