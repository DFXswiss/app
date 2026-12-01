const mockUseAdminGuard = jest.fn();
jest.mock('src/hooks/guard.hook', () => ({
  useAdminGuard: () => mockUseAdminGuard(),
}));

const mockUseLayoutOptions = jest.fn();
jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => mockUseLayoutOptions(options),
}));

const mockNavigate = jest.fn();
jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

import { fireEvent, render, screen } from '@testing-library/react';
import DashboardScreen from 'src/screens/dashboard.screen';

describe('DashboardScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('guards the screen and sets its title', () => {
    render(<DashboardScreen />);

    expect(mockUseAdminGuard).toHaveBeenCalled();
    expect(mockUseLayoutOptions).toHaveBeenCalledWith({ title: 'Dashboard' });
  });

  it.each([
    ['Financial', 'Balance overview, history, liquidity & expenses', '/dashboard/financial'],
    [
      'Newsletter',
      'Delivery, opens, clicks and unsubscribes of each newsletter, and the dry run before a send',
      '/dashboard/newsletter',
    ],
  ])('opens %s', (title, description, path) => {
    render(<DashboardScreen />);

    expect(screen.getByText(description)).toBeInTheDocument();
    fireEvent.click(screen.getByText(title));

    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith(path);
  });
});
