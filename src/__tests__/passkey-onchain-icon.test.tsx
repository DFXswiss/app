import { render, screen } from '@testing-library/react';
import PasskeyOnchainIcon, { ONCHAIN } from '../components/home/wallet/passkey-onchain-icon';
import { FeatureFlags } from '../config/feature-flags';

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (section: string, key: string) => `${section}:${key}` }),
}));

describe('PasskeyOnchainIcon', () => {
  const original = FeatureFlags.walletOnchainIcon;
  afterEach(() => {
    FeatureFlags.walletOnchainIcon = original;
  });

  it('shows a small chain in the muted colour, named and titled On-chain, while walletOnchainIcon is on', () => {
    FeatureFlags.walletOnchainIcon = true;
    render(<PasskeyOnchainIcon className="ml-1" />);
    const icon = screen.getByRole('img', { name: 'screens/home:On-chain' });
    // The name is the text On-chain of the home screen's catalog.
    expect(ONCHAIN).toBe('On-chain');
    expect(icon).toHaveAttribute('title', 'screens/home:On-chain');
    expect(icon).toHaveAttribute('data-testid', 'passkey-onchain-icon');
    expect(icon).toHaveClass('inline-flex', 'text-dfxGray-800', 'ml-1');
    const svg = icon.querySelector('svg');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveClass('h-[0.75em]', 'w-[0.75em]');
    expect(svg?.querySelectorAll('path')).toHaveLength(2);
    // The name is an attribute, not text: the text of the line beside it stays as it is.
    expect(icon).toHaveTextContent('');
  });

  it('takes no class of its own when none is given', () => {
    FeatureFlags.walletOnchainIcon = true;
    render(<PasskeyOnchainIcon />);
    const icon = screen.getByTestId('passkey-onchain-icon');
    expect(icon).toHaveClass('inline-flex', 'shrink-0', 'text-dfxGray-800');
    expect(icon).not.toHaveClass('ml-1');
    expect(icon.className).not.toMatch(/undefined/);
  });

  it('shows nothing while walletOnchainIcon is off', () => {
    FeatureFlags.walletOnchainIcon = false;
    const { container } = render(<PasskeyOnchainIcon />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole('img')).toBeNull();
  });
});
