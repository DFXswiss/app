import { AssetIconSize, AssetIconVariant, DfxAssetIcon } from '@dfx.swiss/react-components';
import type { JSX } from 'react';

export type QrSign = 'onchain' | 'lightning' | 'spark';

// The signs of the networks, white on a black disc (24×24 viewBox): a chain, a bolt and the asterisk of Spark.
const SIGNS: Record<QrSign, JSX.Element> = {
  onchain: (
    <path
      transform="translate(5.4 5.4) scale(.55)"
      fill="none"
      stroke="#ffffff"
      strokeWidth="2.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      d="M10 13a5 5 0 007.07 0l3-3a5 5 0 00-7.07-7.07l-1.5 1.5M14 11a5 5 0 00-7.07 0l-3 3a5 5 0 007.07 7.07l1.5-1.5"
    />
  ),
  lightning: (
    <path
      transform="translate(12 12) scale(.47) translate(-27 -27)"
      fill="#ffffff"
      d="M26.1738 22.5742C26.1738 22.5742 26.1211 22.7499 26.1562 22.8377C26.1913 23.0134 26.3319 23.2769 26.7359 23.2769H39.1211C39.4373 23.2769 39.5778 23.6634 39.3494 23.8742L21.7819 43.462C21.5184 43.7607 21.0265 43.5675 21.0265 43.181C21.0265 43.1107 21.0265 43.0404 21.0616 42.9877L27.3332 29.5661C27.5792 29.0039 27.1575 28.3715 26.5427 28.3715H15.2467C14.6319 28.3715 14.2981 27.6337 14.7197 27.1769L29.8102 10.6283C29.9684 10.4702 30.1792 10.3647 30.39 10.3647C30.6535 10.3647 30.8467 10.6283 30.7413 10.8742C30.0562 12.7188 27.6846 19.0256 26.1738 22.5566V22.5742Z"
    />
  ),
  spark: (
    <path
      transform="translate(12 12) scale(.205) translate(-33.65 -32.57)"
      fill="#ffffff"
      fillRule="evenodd"
      clipRule="evenodd"
      d="M39.7159 25.248L40.8727 0.570312H26.4219L27.5787 25.2483L4.46555 16.5221L0 30.2656L23.8282 36.7915L8.38717 56.0763L20.0781 64.5703L33.6483 43.9245L47.2179 64.5695L58.9089 56.0755L43.4679 36.7909L67.2937 30.2657L62.8281 16.5221L39.7159 25.248ZM33.6472 33.6013L33.647 33.6007H33.6466L33.6462 33.6021L33.6472 33.6013Z"
    />
  ),
};

// The middle of a receive code: the Bitcoin logo with the sign of the network at its lower right. It says at a glance
// what the code takes. QrBasic keeps the place under it free of modules and picks a code that stays readable.
export default function PasskeyQrMark({ sign }: { sign: QrSign }): JSX.Element {
  return (
    <span className="passkey-qr-mark" data-testid="passkey-qr-mark" data-sign={sign} aria-hidden="true">
      <DfxAssetIcon asset={AssetIconVariant.BTC} size={AssetIconSize.MD} />
      <svg viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="12" fill="#000000" />
        {SIGNS[sign]}
      </svg>
    </span>
  );
}
