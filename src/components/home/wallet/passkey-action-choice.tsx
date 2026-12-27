import { useLayoutEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import PasskeySheet from './passkey-sheet';
import type { WalletAction } from './passkey-wallet-actions';
import {
  GLASS_BANK_ICON,
  GLASS_BUY_ICON,
  GLASS_CONTACT_ICON,
  GLASS_RECEIVE_ICON,
  GLASS_SEND_ICON,
} from './passkey-wallet-icons';

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

export default function PasskeyActionChoice({
  action,
  trigger,
  onAction,
  onBank,
  onClose,
}: {
  action: WalletAction;
  trigger: HTMLButtonElement;
  onAction: (action: WalletAction) => void;
  onBank: () => void;
  onClose: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const receive = action === 'Receive';
  const [closing, setClosing] = useState(false);
  const [opening, setOpening] = useState(true);
  const timer = useRef<number | undefined>(undefined);
  const bankAction = useRef(onBank);
  bankAction.current = onBank;

  useLayoutEffect(() => {
    trigger.setAttribute('data-choice-pressed', '');
    const release = window.setTimeout(() => trigger.removeAttribute('data-choice-pressed'), 90);
    // A second dock tap can hit Buy before the labels have faded in.
    const ready = window.setTimeout(() => setOpening(false), reducedMotion() ? 150 : 430);
    return () => {
      window.clearTimeout(ready);
      window.clearTimeout(release);
      trigger.removeAttribute('data-choice-pressed');
      window.clearTimeout(timer.current);
    };
  }, [trigger]);

  function close(then?: () => void): void {
    if (timer.current !== undefined) return;
    setClosing(true);
    trigger.focus();
    timer.current = window.setTimeout(
      () => {
        onClose();
        then?.();
      },
      reducedMotion() ? 150 : 330,
    );
  }

  function row(icon: string, label: string, subtitle: string, choose?: () => void): JSX.Element {
    return (
      <button
        type="button"
        disabled={!choose}
        className="flex min-h-[72px] w-full items-center gap-3 px-4 py-3 text-left disabled:text-dfxGray-700"
        onClick={choose && (() => close(choose))}
      >
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[12px] bg-dfxGray-300">
          <svg
            viewBox="0 0 24 24"
            className="h-6 w-6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d={icon} />
          </svg>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold">{t(label)}</span>
          <span className="block text-sm text-dfxGray-800">{t(subtitle)}</span>
        </span>
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" aria-hidden="true">
          <path d="M9 6l6 6-6 6" />
        </svg>
      </button>
    );
  }

  return (
    <PasskeySheet title={t(action)} choice={{ trigger, closing }} returnFocus={trigger} onClose={() => close()}>
      <div className="passkey-action-choice" inert={opening}>
        {row(
          receive ? GLASS_RECEIVE_ICON : GLASS_SEND_ICON,
          receive ? 'Receive Bitcoin' : 'Send Bitcoin',
          receive ? 'Show address and QR code' : 'To an address, by scan or paste',
          () => onAction(action),
        )}
        {row(
          receive ? GLASS_BUY_ICON : GLASS_BANK_ICON,
          receive ? 'Buy' : 'Sell',
          receive ? 'By bank transfer' : 'To your bank account',
          () => bankAction.current(),
        )}
        {!receive && row(GLASS_CONTACT_ICON, 'Send to a contact', 'Available soon')}
      </div>
    </PasskeySheet>
  );
}
