import { useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { RECEIVE_ADDRESS_MOVED, type NamedReceive } from './passkey-hardware-multisig-api';
import { CompareKeys, HARDWARE_ALERT, HARDWARE_PRIMARY, HARDWARE_TEXT } from './passkey-hardware-multisig-parts';
import { ReceiveDeposit } from './passkey-transfer';

export const CHECK_ON_BITBOX = 'Check on BitBox02';
export const ONLY_DEVICE_PROVES = 'Only the check on the device of this account proves this address.';
export const DEVICE_SHOWS_SAME = 'The device shows the same address.';
export const DEVICE_SHOWS_OTHER = 'The device shows another address. Do not use this address.';
export const COMPARE_ON_DEVICE = 'Compare the address on the device with the one shown here.';

/** What a check on the device found; undefined when the page gave the check up. */
export type AddressCheck = { matched: boolean } | { error: string } | undefined;

interface CheckState {
  address: string;
  result?: Exclude<AddressCheck, undefined>;
}

interface KeySetReceiveProps {
  receive: NamedReceive;
  // The check this wallet offers now: the text of its button, or the line that says why there is none.
  action: { label: string } | { line: string };
  busy: boolean;
  // Has the device show the address at `index` and compares it with `address`.
  onCheck: (address: string, index: number) => Promise<AddressCheck>;
}

// The receive address of a 2-of-3 wallet of own keys. It follows wallet-api's answer: a higher index means
// that the address before was used, a lower one that its payment was replaced or dropped. A check counts only for the
// address it was asked for, so an address that came meanwhile has the notice again.
export default function KeySetReceive({ receive, action, busy, onCheck }: KeySetReceiveProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const address = 'address' in receive ? receive.address : undefined;
  const [seen, setSeen] = useState<{ address: string; index: number; moved: boolean }>();
  const [check, setCheck] = useState<CheckState>();
  // The check that counts: every change of the address and every new check takes the turn of the one before, so a result
  // that was asked for an address which left and came back (A, B, A) is not shown for it.
  const turn = useRef(0);
  const shownAddress = useRef(address);
  if (shownAddress.current !== address) {
    shownAddress.current = address;
    turn.current += 1;
  }
  if ('address' in receive && receive.address !== seen?.address) {
    setSeen({
      address: receive.address,
      index: receive.index,
      moved: seen !== undefined && receive.index > seen.index,
    });
    if (check !== undefined) setCheck(undefined);
  }

  if (!('address' in receive)) {
    return (
      <p role="status" className={`mt-4 ${HARDWARE_TEXT}`} data-testid="hardware-receive-missing">
        {t(receive.line)}
      </p>
    );
  }

  const shown = check?.address === address ? check : undefined;
  const result = shown?.result;
  const matched = result !== undefined && 'matched' in result && result.matched;

  async function start(asked: string, index: number): Promise<void> {
    const own = ++turn.current;
    setCheck({ address: asked });
    const found = await onCheck(asked, index);
    // Only the newest check is shown, and only while the address it was asked for has stayed the one on the screen.
    if (turn.current !== own) return;
    setCheck(found && { address: asked, result: found });
  }

  return (
    <div className="mt-2" data-testid="hardware-receive">
      {seen?.moved && (
        <p
          role="status"
          className="mb-3 px-5 text-sm font-semibold leading-[1.43]"
          data-testid="hardware-receive-moved"
        >
          {t(RECEIVE_ADDRESS_MOVED)}
        </p>
      )}
      <ReceiveDeposit
        shown={address}
        whole={false}
        notice={
          <div className="grid gap-3" data-testid="hardware-receive-check">
            {!matched && <p className={HARDWARE_TEXT}>{t(ONLY_DEVICE_PROVES)}</p>}
            {'label' in action ? (
              <>
                <CompareKeys />
                <button
                  type="button"
                  className={HARDWARE_PRIMARY}
                  disabled={busy}
                  onClick={() => void start(receive.address, receive.index)}
                >
                  {t(action.label)}
                </button>
              </>
            ) : (
              <p className={HARDWARE_TEXT}>{t(action.line)}</p>
            )}
            {shown && !result && (
              <p role="status" className="text-sm leading-[1.43]">
                {t(COMPARE_ON_DEVICE)}
              </p>
            )}
            {matched && (
              <p role="status" className="text-sm font-semibold leading-[1.43]">
                {t(DEVICE_SHOWS_SAME)}
              </p>
            )}
            {result && !matched && (
              <p role="alert" className={HARDWARE_ALERT}>
                {t('error' in result ? result.error : DEVICE_SHOWS_OTHER)}
              </p>
            )}
          </div>
        }
      />
    </div>
  );
}
