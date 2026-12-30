import { AssetIconSize, AssetIconVariant, DfxAssetIcon } from '@dfx.swiss/react-components';
import type { JSX } from 'react';

export type QrSign = 'onchain' | 'lightning' | 'spark';

// The signs of the networks, drawn in black (24×24 viewBox).
const SIGNS: Record<QrSign, string> = {
  onchain:
    'M10 13a5 5 0 007.07 0l3-3a5 5 0 00-7.07-7.07l-1.5 1.5M14 11a5 5 0 00-7.07 0l-3 3a5 5 0 007.07 7.07l1.5-1.5',
  lightning: 'M13 3L5 14h6l-1 7 8-11h-6z',
  spark: 'M12 12V4M12 12l7.6-2.5M12 12l4.7 6.5M12 12l-4.7 6.5M12 12L4.4 9.5',
};

// The middle of a receive code: the Bitcoin logo with the sign of the network at its lower right. It says at a glance
// what the code takes; the code itself stays readable (markLevel of qr-code.tsx).
export default function PasskeyQrMark({ sign }: { sign: QrSign }): JSX.Element {
  return (
    <span className="passkey-qr-mark" data-testid="passkey-qr-mark" data-sign={sign} aria-hidden="true">
      <DfxAssetIcon asset={AssetIconVariant.BTC} size={AssetIconSize.MD} />
      <span>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="#000000"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d={SIGNS[sign]} />
        </svg>
      </span>
    </span>
  );
}
