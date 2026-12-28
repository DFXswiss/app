import { render, screen } from '@testing-library/react';

jest.mock('../App', () => {
  const { useThemeContext } = jest.requireActual<typeof import('../contexts/theme.context')>(
    '../contexts/theme.context',
  );
  return {
    __esModule: true,
    default: function AppStub() {
      return <div data-testid="app-stub">{useThemeContext().isDark ? 'dark' : 'light'}</div>;
    },
  };
});

jest.mock('../components/boot-error-boundary', () => ({
  StorageBlockedBanner: function StorageBlockedBannerStub() {
    return <div data-testid="storage-banner" />;
  },
}));

import Main from '../Main';

describe('Main', () => {
  it('renders StorageBlockedBanner and App', () => {
    render(<Main />);
    expect(screen.getByTestId('storage-banner')).toBeInTheDocument();
    expect(screen.getByTestId('app-stub')).toHaveTextContent('light');
  });

  it('gives the App the stored dark mode', () => {
    window.localStorage.setItem('dfx.srv.darkMode', 'true');
    render(<Main />);
    expect(screen.getByTestId('app-stub')).toHaveTextContent('dark');
    window.localStorage.clear();
  });
});
