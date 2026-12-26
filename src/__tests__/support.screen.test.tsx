import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

const mockNavigate = jest.fn();
const mockUseLayoutOptions = jest.fn();
let mockLanguage: { symbol: string } | undefined;

jest.mock('@dfx.swiss/react-components', () => ({
  DfxIcon: ({ icon }: { icon: string }) => <span data-testid={`icon-${icon}`} />,
  IconColor: { BLUE: 'blue', RED: 'red' },
  IconVariant: { ARROW_RIGHT: 'arrow-right' },
  StyledInfoText: ({ children, iconColor }: { children: ReactNode; iconColor: string }) => (
    <div data-icon-color={iconColor}>{children}</div>
  ),
  StyledVerticalStack: ({ children, className }: { children: ReactNode; className: string }) => (
    <div className={className}>{children}</div>
  ),
}));

jest.mock('react-icons/io', () => ({ IoMdHelpCircle: () => <span data-testid="help-icon" /> }));
jest.mock('react-icons/md', () => ({ MdEditSquare: () => <span data-testid="ticket-icon" /> }));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    language: mockLanguage,
    translate: (scope: string, value: string) => `${scope}:${value}`,
  }),
}));

jest.mock('../hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => mockUseLayoutOptions(options),
}));
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

import SupportScreen from '../screens/support.screen';

describe('SupportScreen', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockUseLayoutOptions.mockReset();
    mockLanguage = undefined;
    jest.useFakeTimers().setSystemTime(new Date('2026-01-15T12:00:00Z'));
    jest.spyOn(window, 'open').mockImplementation(() => null);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('shows the dated notice, uses the selected documentation language and opens tickets', () => {
    mockLanguage = { symbol: 'DE' };
    render(<SupportScreen />);

    expect(screen.getByText(/existing EUR IBAN/)).toBeInTheDocument();
    expect(screen.getByTestId('help-icon')).toBeInTheDocument();
    expect(screen.getByTestId('ticket-icon')).toBeInTheDocument();
    expect(screen.getAllByTestId('icon-arrow-right')).toHaveLength(2);
    expect(mockUseLayoutOptions).toHaveBeenCalledWith({ title: 'navigation/links:Support', onBack: undefined });

    fireEvent.click(screen.getByText('screens/support:FAQ').closest('.dfx-wallet-support-tile') as HTMLElement);
    expect(window.open).toHaveBeenCalledWith('https://docs.dfx.swiss/de/faq.html', '_blank');

    fireEvent.click(
      screen.getByText('screens/support:Support tickets').closest('.dfx-wallet-support-tile') as HTMLElement,
    );
    expect(mockNavigate).toHaveBeenCalledWith('/support/tickets');
  });

  it('hides the expired notice and falls back to English documentation', () => {
    jest.setSystemTime(new Date('2026-02-03T00:00:00Z'));
    render(<SupportScreen />);

    expect(screen.queryByText(/existing EUR IBAN/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('screens/support:Search now'));
    expect(window.open).toHaveBeenCalledWith('https://docs.dfx.swiss/en/faq.html', '_blank');
  });
});
