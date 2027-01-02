// Unit tests for the star that marks the ticket of a VIP customer: the API's boolean alone decides it, and the
// tooltip and the accessible name are the same translated text.

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (namespace: string, key: string) => `${namespace}:${key}` }),
}));

import { render, screen } from '@testing-library/react';
import { VipStar } from 'src/components/support/vip-star';

describe('VipStar', () => {
  it('shows one star with the translated tooltip and accessible name', () => {
    render(<VipStar isVipCustomer />);

    const star = screen.getByRole('img', { name: 'screens/support:VIP customer' });
    expect(star).toHaveAttribute('title', 'screens/support:VIP customer');
    expect(star.querySelectorAll('svg')).toHaveLength(1);
    expect(star.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it.each([false, undefined])('shows nothing for %s', (isVipCustomer) => {
    const { container } = render(<VipStar isVipCustomer={isVipCustomer} />);

    expect(container).toBeEmptyDOMElement();
  });
});
