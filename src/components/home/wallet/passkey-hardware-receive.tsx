import { useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { RECEIVE_ADDRESS_MOVED, type HardwareReceive } from './passkey-hardware-api';
import { HARDWARE_ALERT, HARDWARE_PRIMARY, HARDWARE_TEXT } from './passkey-hardware-style';
import { ReceiveDeposit } from './passkey-transfer';

export const CHECK_ON_BITBOX = 'Check on BitBox02';
export const CHECK_ON_DEVICE = 'Check the address on the device';
export const CONNECT_TO_CHECK = 'Connect the device of this account to check the address on it.';
export const ONLY_DEVICE_PROVES = 'Only the check on the device of this account proves this address.';
export const NOT_CHECKABLE = 'This address cannot be checked on a device here.';
export const DEVICE_SHOWS_SAME = 'The device shows the same address.';
export const DEVICE_SHOWS_OTHER = 'The device shows another address. Do not use this address.';
export const COMPARE_ON_DEVICE = 'Compare the address on the device with the one shown here.';

/** What a check on the device found; undefined when the page gave the check up. */
export type AddressCheck = { matched: boolean } | { error: string } | undefined;

interface CheckState {
  address: string;
  result?: Exclude<AddressCheck, undefined>;
}

interface PasskeyHardwareReceiveProps {
  receive: HardwareReceive;
  // The check this account offers now: the text of its button, or the line that says why there is none.
  action: { label: string } | { line: string };
  busy: boolean;
  // The device showed another address for this one in its last answer about it, also before this view was opened.
  refused?: boolean;
  // Has the device show the address at `index` and compares it with `address`.
  onCheck: (address: string, index: number) => Promise<AddressCheck>;
}

// The receive address of one account of the hardware wallet page. It follows wallet-api's answer: a higher index means
// that the address before was used, a lower one that its payment was replaced or dropped. A check counts only for the
// address it was asked for, so an address that came meanwhile has the notice again.
export default function PasskeyHardwareReceive({
  receive,
  action,
  busy,
  refused = false,
  onCheck,
}: PasskeyHardwareReceiveProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const address = 'address' in receive ? receive.address : undefined;
  const [seen, setSeen] = useState<{ address: string; index: number; moved: boolean }>();
  const [check, setCheck] = useState<CheckState>();
  if ('address' in receive && receive.address !== seen?.address) {
    setSeen({
      address: receive.address,
      index: receive.index,
      moved: seen !== undefined && receive.index > seen.index,
    });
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
  const checking = shown !== undefined && result === undefined;
  // The device showed another address: in the answer shown here, or in its last one about this address. A check that
  // failed or was given up leaves that standing; only one that matches takes it away.
  const other = !matched && (refused || (result !== undefined && 'matched' in result));
  // An address the device is still checking, or showed differently, is handed to nobody: no Copy and no Share.
  const locked = checking || other;

  async function start(asked: string, index: number): Promise<void> {
    setCheck({ address: asked });
    const found = await onCheck(asked, index);
    // Only the newest check of the address it was asked for is shown.
    setCheck((now) => (now?.address !== asked ? now : found && { address: asked, result: found }));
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
        locked={locked}
        notice={
          <div className="grid gap-3" data-testid="hardware-receive-check">
            {!receive.checkable ? (
              <p className={HARDWARE_TEXT}>{t(NOT_CHECKABLE)}</p>
            ) : (
              <>
                {!matched && <p className={HARDWARE_TEXT}>{t(ONLY_DEVICE_PROVES)}</p>}
                {'label' in action ? (
                  <button
                    type="button"
                    className={HARDWARE_PRIMARY}
                    disabled={busy}
                    onClick={() => void start(receive.address, receive.index)}
                  >
                    {t(action.label)}
                  </button>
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
                {other && !checking && (
                  <p role="alert" className={HARDWARE_ALERT}>
                    {t(DEVICE_SHOWS_OTHER)}
                  </p>
                )}
                {result && 'error' in result && (
                  <p role="alert" className={HARDWARE_ALERT}>
                    {t(result.error)}
                  </p>
                )}
              </>
            )}
          </div>
        }
      />
    </div>
  );
}
