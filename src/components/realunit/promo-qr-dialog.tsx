import { useRef } from 'react';
import QRCode from 'react-qr-code';
import { Modal } from 'src/components/modal';
import { downloadQrRaster, downloadQrSvg, promoQrFilename } from 'src/util/promo-landing-url';

interface PromoQrDialogProps {
  code: string;
  url: string;
  translate: (ns: string, key: string) => string;
  onClose: () => void;
}

// The QR code of a promo code. Its way back is the close control of Modal at the top left, Escape and the backdrop
// (CONTRIBUTING.md, "Overlays" and "Navigation: the way back").
export function PromoQrDialog({ code, url, translate, onClose }: PromoQrDialogProps): JSX.Element {
  const frameRef = useRef<HTMLDivElement>(null);
  const title = `${translate('screens/referral', 'QR code')} — ${code}`;

  function svg(): SVGSVGElement | undefined {
    return frameRef.current?.querySelector('svg') ?? undefined;
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      variant="dialog"
      label={title}
      maxWidthClass="max-w-sm"
      title={<h3 className="text-dfxGray-700 font-semibold">{title}</h3>}
    >
      <div className="px-4 pb-4 flex flex-col gap-3 text-left">
        <div ref={frameRef} className="bg-white p-3 flex justify-center" data-testid="promo-qr">
          <QRCode value={url} size={192} />
        </div>
        <a
          className="text-sm text-dfxBlue-800 underline break-all"
          href={url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {url}
        </a>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="text-sm text-dfxBlue-800 underline"
            onClick={() => {
              const image = svg();
              if (image) downloadQrSvg(image, promoQrFilename(code, 'svg'));
            }}
          >
            {translate('screens/referral', 'Download SVG')}
          </button>
          <button
            type="button"
            className="text-sm text-dfxBlue-800 underline"
            onClick={() => {
              const image = svg();
              if (image) downloadQrRaster(image, promoQrFilename(code, 'png'), 'image/png');
            }}
          >
            {translate('screens/referral', 'Download PNG')}
          </button>
          <button
            type="button"
            className="text-sm text-dfxBlue-800 underline"
            onClick={() => {
              const image = svg();
              if (image) downloadQrRaster(image, promoQrFilename(code, 'jpg'), 'image/jpeg');
            }}
          >
            {translate('screens/referral', 'Download JPG')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
