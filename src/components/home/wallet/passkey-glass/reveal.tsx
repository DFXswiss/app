import type { ComponentProps, JSX } from 'react';
import { Reveal } from '../../../design/unfolding';

// What a row of the glass wallet unfolds below itself. Every such row uses it, so all of them open and close with one
// duration and one curve (wallet-glass.css, .passkey-reveal), and at once with reduced motion. It is the shared panel in
// the look of the wallet.
export function GlassReveal(panel: Omit<ComponentProps<typeof Reveal>, 'look'>): JSX.Element {
  return <Reveal {...panel} look="passkey-reveal" />;
}
