import type { CSSProperties } from 'react';

const mockCopy = jest.fn();

jest.mock('copy-to-clipboard', () => ({
  __esModule: true,
  default: (value: string) => mockCopy(value),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  CopyButton: ({ onCopy }: { onCopy: () => void }) => (
    <button type="button" onClick={onCopy}>
      Copy
    </button>
  ),
}));

jest.mock('react-qr-code', () => ({
  __esModule: true,
  default: ({
    value,
    fgColor,
    bgColor,
    className,
    style,
  }: {
    value: string;
    fgColor?: string;
    bgColor?: string;
    className?: string;
    style?: CSSProperties;
  }) => (
    <svg data-testid="qr" data-value={value} data-fg={fgColor} data-bg={bgColor} className={className} style={style} />
  ),
}));

import { fireEvent, render, screen } from '@testing-library/react';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { QrBasic, QrCopy } from '../components/payment/qr-code';

describe('QrBasic', () => {
  it('keeps the framed SVG rendering', () => {
    render(<QrBasic data="<svg><path /></svg>" />);

    const image = screen.getByRole('img', { name: 'Swiss QR Bill' });
    expect(image).toHaveAttribute('src', expect.stringContaining('data:image/svg+xml;utf8,'));
    expect(image.parentElement).toHaveClass('p-2', 'border-dfxGray-500');
  });

  it('keeps the framed QR rendering and loading appearance', () => {
    const view = render(<QrBasic data="bitcoin:address" />);
    expect(screen.getByTestId('qr')).toHaveAttribute('data-fg', '#072440');
    expect(screen.getByTestId('qr')).toHaveClass('rounded-sm');

    view.rerender(<QrBasic data="bitcoin:address" isLoading />);
    expect(screen.getByTestId('qr')).toHaveAttribute('data-fg', '#0000000A');
    expect(screen.getByTestId('qr').parentElement).toHaveClass('animate-pulse', 'border-dfxGray-300');
  });

  it('renders only the full-size QR when the frame is disabled', () => {
    const { container } = render(<QrBasic data="bc1qaddress" frame={false} />);

    const qr = screen.getByTestId('qr');
    expect(container.firstElementChild).toBe(qr);
    expect(qr).toHaveAttribute('data-fg', '#072440');
    expect(qr).toHaveAttribute('data-bg', '#ffffff');
    expect(qr).toHaveStyle({ width: '100%', height: '100%' });
  });

  it('keeps a white square free in the middle for a mark', () => {
    const { container } = render(<QrBasic data="bc1qaddress" frame={false} mark={<i data-testid="mark" />} />);
    const place = screen.getByTestId('mark').parentElement as HTMLElement;
    expect(place).toHaveClass('bg-white');
    expect(place.style.width).toBe(place.style.height);
    expect(container.firstElementChild).toContainElement(place);
    expect(container.firstElementChild).toContainElement(screen.getByTestId('qr'));
  });

  it.each([true, false])('draws pure black codes in the glass design of the wallet (frame %s)', (frame) => {
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <QrBasic data="bc1qaddress" frame={frame} />
      </GlassDesignContext.Provider>,
    );
    expect(screen.getByTestId('qr')).toHaveAttribute('data-fg', '#000000');
  });

  // A Swiss QR bill comes as a finished SVG: drawn as a QR code it would encode the SVG text instead of the payment.
  it('shows a Swiss QR bill without the frame as the image it is', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><path /></svg>';
    const { container } = render(<QrBasic data={svg} frame={false} />);

    const image = screen.getByRole('img', { name: 'Swiss QR Bill' });
    expect(container.firstElementChild).toBe(image);
    expect(image).toHaveAttribute('src', `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`);
    expect(image).toHaveClass('h-full', 'w-full');
    expect(screen.queryByTestId('qr')).not.toBeInTheDocument();
  });
});

describe('QrCopy', () => {
  it('copies the framed QR value', () => {
    render(<QrCopy data="copy-me" />);

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(mockCopy).toHaveBeenCalledWith('copy-me');
    expect(screen.getByTestId('qr').parentElement).toHaveClass('p-2');
  });
});
