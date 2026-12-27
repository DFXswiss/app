import { render } from '@testing-library/react';
import PasskeyGlassFilter from '../components/home/wallet/passkey-glass/filter';

it('defines local displacement maps for the round controls and the selection lens', () => {
  const { container } = render(<PasskeyGlassFilter />);
  const svg = container.querySelector('svg');
  expect(svg).toHaveAttribute('aria-hidden', 'true');
  expect(svg).toHaveAttribute('width', '0');
  expect(svg).toHaveAttribute('height', '0');

  for (const [id, channels] of [
    ['lg-optics', 1],
    ['lg-lens-optics', 3],
  ] as const) {
    const filter = svg?.querySelector(`#${id}`);
    const image = filter?.getElementsByTagName('feImage')[0];
    expect(image).toHaveAttribute('href', expect.stringMatching(/^data:image\/png;base64,iVBORw0KGgo/));
    expect(image).toHaveAttribute('preserveAspectRatio', 'none');
    expect(filter).toHaveAttribute('primitiveUnits', 'objectBoundingBox');
    expect(filter?.getElementsByTagName('feDisplacementMap')).toHaveLength(channels);
  }
});
