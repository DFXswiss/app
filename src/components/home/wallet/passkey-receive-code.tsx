import { useState, type JSX, type ReactNode } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { Lnurl } from '../../../util/lnurl';
import { QrBasic } from '../../payment/qr-code';
import { addressGroups, shortMiddle } from './passkey-bitcoin';
import { COPY_REFUSED_TILE, type CopyFeedback } from './passkey-copy';

// Plain buttons, without glass (wallet-glass.css, .passkey-receive-button).
const BUTTON =
  'passkey-receive-button flex min-h-[52px] min-w-0 flex-1 items-center justify-center gap-2 px-4 text-base font-semibold';

function ButtonIcon({ path }: { path: string }): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-5 w-5 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

// The deposit view of the glass design, the same for On-Chain, Spark and Lightning: the QR code with the address in one
// line, which shows the whole address when tapped, then Copy and, where the browser shares, Share. `whole`: the address
// reads as one word (a Lightning address), and its QR code holds the payment link, as in ReceiveDeposit.
export default function PasskeyReceiveCode({
  address,
  whole,
  copied,
  onCopy,
  notice,
}: {
  address: string;
  whole: boolean;
  copied: CopyFeedback | undefined;
  onCopy: () => void;
  // Stands between the card and the buttons.
  notice?: ReactNode;
}): JSX.Element {
  const { translate } = useSettingsContext();
  // The address that shows in full; another address starts in one line again.
  const [opened, setOpened] = useState<string>();
  const open = opened === address;
  const share = (navigator as Partial<Pick<Navigator, 'share'>>).share;
  const shown = open ? addressGroups(address) : [shortMiddle(address, 8, 8)];
  return (
    <>
      <div className="passkey-receive-card" data-testid="passkey-receive-card">
        <div className="passkey-receive-qr" data-testid="passkey-receive-qr">
          {address !== '' ? (
            <QrBasic data={whole ? Lnurl.addressToPaymentLink(address) : address} frame={false} />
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
      </div>
      {notice}
      <div className="passkey-receive-buttons">
        <button type="button" className={`${BUTTON} passkey-receive-copy`} onClick={onCopy}>
          <ButtonIcon path="M9 9h10v10H9zM5 15V5h10" />
          {translate('screens/home', copied === undefined ? 'Copy' : copied.ok ? 'Copied' : COPY_REFUSED_TILE)}
        </button>
        {typeof share === 'function' ? (
          <button
            type="button"
            className={BUTTON}
            onClick={() => void share.call(navigator, { text: address }).catch(() => undefined)}
          >
            <ButtonIcon path="M12 3v12M8 7l4-4 4 4M5 12v7a1 1 0 001 1h12a1 1 0 001-1v-7" />
            {translate('screens/home', 'Share')}
          </button>
        ) : null}
      </div>
    </>
  );
}
