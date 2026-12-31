import { CopyButton } from '@dfx.swiss/react-components';
import copy from 'copy-to-clipboard';
import ErrorCorrectLevel from 'qr.js/lib/ErrorCorrectLevel';
import QrEncoder from 'qr.js/lib/QRCode';
import { useContext, useMemo, type JSX, type ReactNode } from 'react';
import QRCode from 'react-qr-code';
import { GlassDesignContext } from '../home/wallet/passkey-glass/context';

interface QrCopyProps {
  data: string;
  isLoading?: boolean;
}

interface QrBasicProps extends QrCopyProps {
  frame?: boolean;
  // A small sign in the middle of a code without frame; it fills a white square there.
  mark?: ReactNode;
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

type MarkLevel = 'H' | 'Q' | 'M';

// A mark covers about 6 to 7.5 % of the code, and every level of a marked code repairs at least 15 %. A code of 45 to 57
// modules has an alignment pattern under the mark, which some readers need: the strongest level whose code stays below
// comes first, then the weakest whose code is above, and the strongest one where every level falls in between.
export function markedCode(data: string): { level: MarkLevel; size: number } {
  const codes = (['H', 'Q', 'M'] as const).map((level) => {
    const code = new QrEncoder(-1, ErrorCorrectLevel[level]);
    code.addData(data);
    code.make();
    return { level, size: code.modules.length };
  });
  return codes.find(({ size }) => size <= 41) ?? codes.filter(({ size }) => size >= 61).pop() ?? codes[0];
}

// The place of the mark in a code of `size` modules: whole modules and an odd number, so it sits exactly in the middle.
function markModules(size: number): number {
  return 2 * Math.round(size * 0.11) + 1;
}

export function QrBasic({ data, isLoading, frame = true, mark }: QrBasicProps): JSX.Element {
  const isSVG = stringIsSVG(data);
  // The wallet's glass design draws its codes in pure black.
  const ink = useContext(GlassDesignContext) ? '#000000' : '#072440';
  const hasMark = Boolean(mark);
  const marked = useMemo(() => (hasMark ? markedCode(data) : undefined), [data, hasMark]);
  const markShare = marked && `${(100 * markModules(marked.size)) / marked.size}%`;
  if (!frame) {
    // Without the frame the code fills its container: a finished Swiss QR bill (SVG) as it is, a payment text (a
    // GiroCode) drawn as a QR code.
    if (isSVG) {
      return (
        <img
          className="h-full w-full"
          src={`data:image/svg+xml;utf8,${encodeURIComponent(data)}`}
          alt="Swiss QR Bill"
        />
      );
    }
    const code = (
      <QRCode
        value={data}
        level={marked?.level}
        fgColor={ink}
        bgColor="#ffffff"
        style={{ width: '100%', height: '100%' }}
      />
    );
    return markShare ? (
      <div className="relative h-full w-full">
        {code}
        <div className="absolute inset-0 m-auto bg-white" style={{ width: markShare, height: markShare }}>
          {mark}
        </div>
      </div>
    ) : (
      code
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
