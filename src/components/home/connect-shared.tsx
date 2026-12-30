import { Blockchain } from '@dfx.swiss/react';
import type { RefObject, JSX } from 'react';
import { BitcoinAddressType } from '../../config/key-path';
import { useSettingsContext } from '../../contexts/settings.context';
import { WalletType } from '../../contexts/wallet.context';
import { useReportDisplayedError } from '../../hooks/report-displayed-error.hook';
import { SignInfo } from '../../hooks/sign-in-challenge.hook';
import { mapWalletErrorMessage } from '../../util/pending-wallet-request';

export type Account =
  | {
      address: string;
      signature?: string;
      // the sign info the given signature was made for
      signInfo?: SignInfo;
      key?: string;
      accountIndex?: number;
      index?: number;
      type?: BitcoinAddressType;
    }
  | { session: string };

export interface Address {
  address: string;
  index: number;
}

export interface ConnectProps {
  rootRef: RefObject<HTMLDivElement | null>;
  scrollRef?: RefObject<HTMLDivElement | null>;
  wallet: WalletType;
  blockchain?: Blockchain;
  isConnect: boolean;
  onLogin: () => void;
  onCancel: () => void;
  onSwitch: (wallet: WalletType) => void;
  // Only on /login/passkey: where the passkey sign-in to the DFX account leads. The prompt opens at once, and the open
  // passkey signs in to DFX and goes on there (ConnectPasskey, PasskeyLoginAccount). The screen hands
  // down how to read the target, so the wallet imports nothing of it and still gets the one of that moment.
  loginReturn?: () => string;
}

export interface ConnectContentProps {
  rootRef: RefObject<HTMLDivElement | null>;
  back: () => void;
  connect: (chain?: Blockchain) => Promise<void>;
  isConnecting: boolean;
  error?: string;
  onSwitch: (wallet: WalletType) => void;
}

export function ConnectError({ error: rawError }: { error: string }): JSX.Element {
  const error = mapWalletErrorMessage(rawError);
  useReportDisplayedError(error);
  const { translate } = useSettingsContext();

  return (
    <div>
      <h2 className="text-dfxGray-700">{translate('screens/home', 'Connection failed!')}</h2>
      <p className="text-dfxRed-150">{translate('screens/home', error)}</p>
    </div>
  );
}

export function ConnectInstructions({
  steps,
  params,
  img,
}: {
  steps: string[];
  params: Record<string, string>;
  img?: string;
}): JSX.Element {
  const { translate } = useSettingsContext();

  return (
    <>
      <ol className="text-dfxBlue-800 text-left font-bold list-decimal ml-6 max-w-sm">
        {steps.map((s, i) => (
          <li key={i}>{translate('screens/home', s, params)}</li>
        ))}
      </ol>

      {img && <img src={img} className="w-full max-w-sm" />}
    </>
  );
}
