import { CopyButton } from '@dfx.swiss/react-components';
import copy from 'copy-to-clipboard';
import { useContext, type JSX } from 'react';
import QRCode from 'react-qr-code';
import { GlassDesignContext } from '../home/wallet/passkey-glass/context';

interface QrCopyProps {
  data: string;
  isLoading?: boolean;
}

interface QrBasicProps extends QrCopyProps {
  frame?: boolean;
}

export function QrCopy({ data }: QrCopyProps): JSX.Element {
  return (
    <div className="relative flex justify-center w-full max-w-[20rem]">
      <div
        className="absolute bg-white border p-1 rounded-sm top-1/2 left-1/2"
        style={{ transform: 'translate(-50%, -50%)' }}
      >
        <CopyButton onCopy={() => copy(data)} />
      </div>
      <QrBasic data={data} />
    </div>
  );
}

function stringIsSVG(value: string): boolean {
  const parser = new DOMParser();
  const doc = parser.parseFromString(value, 'image/svg+xml');
  const svgElement = doc.getElementsByTagName('svg')[0];
  return svgElement !== undefined && svgElement.nodeName === 'svg';
}

export function QrBasic({ data, isLoading, frame = true }: QrBasicProps): JSX.Element {
  const isSVG = stringIsSVG(data);
  // The wallet's glass design draws its codes in pure black.
  const ink = useContext(GlassDesignContext) ? '#000000' : '#072440';
  if (!frame) {
    // Without the frame the code fills its container: a finished Swiss QR bill (SVG) as it is, a payment text (a
    // GiroCode) drawn as a QR code.
    return isSVG ? (
      <img className="h-full w-full" src={`data:image/svg+xml;utf8,${encodeURIComponent(data)}`} alt="Swiss QR Bill" />
    ) : (
      <QRCode value={data} fgColor={ink} bgColor="#ffffff" style={{ width: '100%', height: '100%' }} />
    );
  }

  return (
    <div
      className={`p-2 h-auto w-full max-w-[15rem] border border-dfxGray-500 rounded-md flex justify-center items-center ${
        isLoading ? 'animate-pulse border-dfxGray-300' : ''
      }`}
    >
      {isSVG ? (
        <img
          className="h-full w-full rounded-sm"
          src={`data:image/svg+xml;utf8,${encodeURIComponent(data)}`}
          alt="Swiss QR Bill"
        />
      ) : (
        <QRCode className="h-full w-full rounded-sm" value={data} fgColor={isLoading ? '#0000000A' : ink} />
      )}
    </div>
  );
}
