import { render, screen } from '@testing-library/react';
import { HardwareKeyIllustration } from 'src/components/hardware-key/hardware-key-illustration';

// The drawing of the YubiKey 5C Nano on the staff sign-in: decorative, same outer size as before, a key that waits in
// front of the port until it is plugged in, and colours only from classes of the Tailwind theme.
describe('HardwareKeyIllustration', () => {
  function svg(): SVGSVGElement {
    return screen.getByTestId('hardware-key-illustration') as unknown as SVGSVGElement;
  }

  it('is decorative and keeps its outer size', () => {
    render(<HardwareKeyIllustration />);

    expect(svg()).toHaveAttribute('aria-hidden', 'true');
    expect(svg()).toHaveAttribute('focusable', 'false');
    expect(svg()).toHaveAttribute('width', '168');
    expect(svg()).toHaveAttribute('height', '72');
    expect(svg()).toHaveAttribute('viewBox', '0 0 168 72');
  });

  it('draws a 5C Nano without a key ring hole and without a fixed colour', () => {
    const { container } = render(<HardwareKeyIllustration plugged />);

    // the old USB-A key had a white circle as key ring hole; the Nano has no circle at all
    expect(container.querySelector('circle')).toBeNull();
    // every shape takes its colour from a theme class, none from a written colour value
    expect(container.querySelector('[fill^="#"], [stroke^="#"]')).toBeNull();
    expect(screen.getByTestId('hardware-key-port')).toHaveClass('fill-dfxGray-500');
  });

  it('shows the key in front of the port with a blue contact and no touch hint when it is not plugged in', () => {
    render(<HardwareKeyIllustration />);

    expect(screen.getByTestId('hardware-key-nano')).toHaveAttribute('transform', 'translate(40 0)');
    expect(screen.getByTestId('hardware-key-contact')).toHaveClass('fill-dfxBlue-300');
    expect(screen.getByTestId('hardware-key-contact')).not.toHaveClass('fill-dfxGreen-100');
    expect(screen.queryByTestId('hardware-key-touch')).toBeNull();
  });

  it('shows the key in the port with a green contact and the touch hint when it is plugged in', () => {
    render(<HardwareKeyIllustration plugged />);

    expect(screen.getByTestId('hardware-key-nano')).not.toHaveAttribute('transform');
    expect(screen.getByTestId('hardware-key-contact')).toHaveClass('fill-dfxGreen-100');
    expect(screen.getByTestId('hardware-key-contact')).not.toHaveClass('fill-dfxBlue-300');
    expect(screen.getByTestId('hardware-key-touch')).toHaveClass('stroke-dfxGreen-100');
  });

  it('treats plugged={false} like the default', () => {
    render(<HardwareKeyIllustration plugged={false} />);

    expect(screen.getByTestId('hardware-key-nano')).toHaveAttribute('transform', 'translate(40 0)');
    expect(screen.queryByTestId('hardware-key-touch')).toBeNull();
  });
});
