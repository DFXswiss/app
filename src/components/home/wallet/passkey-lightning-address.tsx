import type { WalletSparkLightningAddress } from '@dfx.swiss/core';
import type { KeyRing } from '@dfx.swiss/wallet';
import { useEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';

// The wallet's own Lightning address `<name>@<domain>` on the Receive screen (wallet-api docs/lightning-address.md,
// sections 6 and 7, step L5). wallet-api's sync service registers it at the wallet's first Spark session; the wallet
// reads it from wallet-api only (`WalletApi.sparkLightningAddress` of @dfx.swiss/core) and shows it only when it equals
// the device's own derivation (`lightningAddressOf` of @dfx.swiss/wallet), never a name it computed before wallet-api
// answered it `registered`.

// GET <api>/v1/wallet/spark/lightning-address as WalletApi.sparkLightningAddress answers it: `pending` before the address
// is registered, `registered` with the address, `failed` with the short code of the last attempt.
export type LightningAddressAnswer = WalletSparkLightningAddress;

// What the Receive screen shows (`SparkLightningAddressState` of @dfx.swiss/wallet, DFXswiss/packages#363): `off` hides
// the address, `pending` says it is being set up, `registered` shows it, `failed` says it is not available right now.
export type LightningAddressState =
  | { status: 'off' }
  | { status: 'pending' }
  | { status: 'registered'; address: string }
  | { status: 'failed'; errorCode: string };

// The calls the address needs, under their names in the packages (DFXswiss/packages#363).
export interface LightningAddressSource {
  // WalletApi.sparkLightningAddress of @dfx.swiss/core, with the wallet session token.
  sparkLightningAddress: (token?: string) => Promise<LightningAddressAnswer>;
  // lightningAddressOf of @dfx.swiss/wallet: the address the device derives from its Spark identity for a domain.
  lightningAddressOf: (domain: string, identityPublicKey: string) => string;
  // LIGHTNING_ADDRESS_DOMAINS of @dfx.swiss/wallet for the build's environment; null where it has no address domain.
  domain: string | null;
}

// The code of a registered address that is not the device's own derivation (`LIGHTNING_ADDRESS_MISMATCH` of
// @dfx.swiss/wallet).
export const LIGHTNING_ADDRESS_MISMATCH = 'address-mismatch';

// wallet-api's answers that the address is switched off: its feature `lightningAddress`, the spark family before it, or
// the network Lightning (`networks`, 403 WalletNetworkDisabled, DFXswiss/wallet-api#233).
const OFF_CODES = ['WalletFeatureDisabled', 'WalletFamilyDisabled', 'WalletNetworkDisabled'];

const OFF: LightningAddressState = { status: 'off' };

export const LIGHTNING_ADDRESS_PENDING = 'Your Lightning address is being set up.';
export const LIGHTNING_ADDRESS_PENDING_HINT = 'You can already receive with your Spark address.';
export const LIGHTNING_ADDRESS_FAILED = 'Your Lightning address is not available right now.';
export const LIGHTNING_ADDRESS_FAILED_HINT = 'You can still receive with your Spark address.';

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function codeOf(error: unknown): unknown {
  return (error as { code?: unknown } | null)?.code;
}

// Reads the wallet's Lightning address and checks a registered one against the device's own derivation, like
// SparkDeviceSession.lightningAddress of @dfx.swiss/wallet. Without a source or an address domain it is off and sends
// no request; wallet-api's 403 `WalletFeatureDisabled` (or `WalletFamilyDisabled`) is off as well. Any other failure is
// thrown. Unlike the package, it does not check the answered row (`isLightningAddressRow`) and sets no read timeout: an
// unknown status shows the pending note, and a read that never settles shows the Spark address without a note. Neither
// case ever shows an address other than the device's own derivation.
export async function readLightningAddress(
  source: LightningAddressSource | undefined,
  token: string,
  keys: Pick<KeyRing, 'sparkIdentity'>,
): Promise<LightningAddressState> {
  const domain = source?.domain;
  if (!source || !domain) return OFF;
  let answer: LightningAddressAnswer;
  try {
    answer = await source.sparkLightningAddress(token);
  } catch (error) {
    if (OFF_CODES.includes(codeOf(error) as string)) return OFF;
    throw error;
  }
  if (answer.status === 'registered') {
    const own = source.lightningAddressOf(domain, hex(keys.sparkIdentity().publicKey));
    return answer.address === own
      ? { status: 'registered', address: own }
      : { status: 'failed', errorCode: LIGHTNING_ADDRESS_MISMATCH };
  }
  if (answer.status === 'failed') return { status: 'failed', errorCode: answer.errorCode };
  return { status: 'pending' };
}

// The address while `read` is given (the Spark family is open): read once each time it opens, undefined until the answer
// and when the read fails, so nothing of the address shows then.
export function useLightningAddress(
  read: (() => Promise<LightningAddressState>) | undefined,
): LightningAddressState | undefined {
  const [state, setState] = useState<LightningAddressState>();
  const readRef = useRef(read);
  readRef.current = read;
  const active = read !== undefined;
  useEffect(() => {
    setState(undefined);
    const current = readRef.current;
    if (current === undefined) return undefined;
    let alive = true;
    current().then(
      (next) => {
        if (alive) setState(next);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [active]);
  return active ? state : undefined;
}

const KIND_ON = 'min-h-[36px] rounded-full bg-dfxBlue-800 px-3 py-1.5 text-sm text-white';
const KIND_OFF = 'min-h-[36px] rounded-full border border-dfxGray-500 bg-white px-3 py-1.5 text-sm text-dfxBlue-800';

// The choice between the Spark address and the Lightning address of the Spark family, once the Lightning address is
// registered.
export function LightningAddressSwitch({
  lightning,
  onChange,
}: {
  lightning: boolean;
  onChange: (lightning: boolean) => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <div className="flex shrink-0 items-center justify-center gap-2 px-5 pb-3" data-testid="passkey-receive-kind">
      <button
        type="button"
        aria-pressed={!lightning}
        onClick={() => onChange(false)}
        className={lightning ? KIND_OFF : KIND_ON}
      >
        {translate('screens/home', 'Spark address')}
      </button>
      <button
        type="button"
        aria-pressed={lightning}
        onClick={() => onChange(true)}
        className={lightning ? KIND_ON : KIND_OFF}
      >
        {translate('screens/home', 'Lightning address')}
      </button>
    </div>
  );
}

// What the Receive screen says while the Lightning address is not there: being set up, or not available right now.
// Nothing while it is off, registered or not read yet.
export function LightningAddressNote({ state }: { state: LightningAddressState | undefined }): JSX.Element | null {
  const { translate } = useSettingsContext();
  if (state?.status !== 'pending' && state?.status !== 'failed') return null;
  const [title, hint] =
    state.status === 'pending'
      ? [LIGHTNING_ADDRESS_PENDING, LIGHTNING_ADDRESS_PENDING_HINT]
      : [LIGHTNING_ADDRESS_FAILED, LIGHTNING_ADDRESS_FAILED_HINT];
  return (
    <div
      role="status"
      data-testid="passkey-lightning-address-note"
      data-state={state.status}
      className="w-full rounded-[16px] bg-dfxGray-300 p-3 text-left text-dfxBlue-800"
    >
      <strong className="mb-1 block text-base font-semibold leading-[24px]">{translate('screens/home', title)}</strong>
      <p className="text-sm font-normal leading-[20px]">{translate('screens/home', hint)}</p>
    </div>
  );
}
