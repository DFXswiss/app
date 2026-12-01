// Component test of the admin newsletter list. The newsletter hook is replaced; this is not the real test of the
// screen (that one runs in the full-stack harness, e2e-stack/specs/dashboard-newsletter.spec.ts).

const mockUseAdminGuard = jest.fn();
const mockUseLayoutOptions = jest.fn();
const mockNavigate = jest.fn();
const mockGetNewsletters = jest.fn();
let mockIsLoggedIn = true;

jest.mock('@dfx.swiss/react', () => ({
  useSessionContext: () => ({ isLoggedIn: mockIsLoggedIn }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'LARGE' },
  StyledLoadingSpinner: () => <div>loading</div>,
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div role="alert">{message}</div>,
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_section: string, text: string) => `T:${text}` }),
}));

jest.mock('src/hooks/guard.hook', () => ({ useAdminGuard: () => mockUseAdminGuard() }));
jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => mockUseLayoutOptions(options),
}));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('src/hooks/newsletter.hook', () => ({
  useNewsletter: () => ({ getNewsletters: mockGetNewsletters }),
}));

import { fireEvent, render, screen } from '@testing-library/react';
import DashboardNewsletterScreen from 'src/screens/dashboard-newsletter.screen';

describe('DashboardNewsletterScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsLoggedIn = true;
  });

  it('guards the screen, sets the translated title and waits for the session', () => {
    mockIsLoggedIn = false;

    render(<DashboardNewsletterScreen />);

    expect(mockUseAdminGuard).toHaveBeenCalled();
    expect(mockUseLayoutOptions).toHaveBeenCalledWith({ title: 'T:Newsletters', noMaxWidth: true });
    expect(mockGetNewsletters).not.toHaveBeenCalled();
    expect(screen.getByText('loading')).toBeInTheDocument();
  });

  it('lists each newsletter with its translated status and opens it', async () => {
    mockGetNewsletters.mockResolvedValue([
      { key: 'security-incident', status: 'Completed' },
      { key: 'a/b', status: 'NotStarted' },
      { key: 'running-one', status: 'Running' },
      { key: 'stopped-one', status: 'Stopped' },
    ]);

    render(<DashboardNewsletterScreen />);

    expect(await screen.findByText('security-incident')).toBeInTheDocument();
    expect(screen.getByText('T:Newsletter')).toBeInTheDocument();
    expect(screen.getByText('T:Status')).toBeInTheDocument();
    expect(screen.getByText('T:Completed')).toBeInTheDocument();
    expect(screen.getByText('T:Not started')).toBeInTheDocument();
    expect(screen.getByText('T:Running')).toBeInTheDocument();
    expect(screen.getByText('T:Stopped')).toBeInTheDocument();
    expect(screen.queryByText('loading')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('a/b'));
    expect(mockNavigate).toHaveBeenCalledWith('/dashboard/newsletter/a%2Fb');
  });

  it('says so when there is no newsletter', async () => {
    mockGetNewsletters.mockResolvedValue([]);

    render(<DashboardNewsletterScreen />);

    expect(await screen.findByText('T:No newsletters')).toBeInTheDocument();
  });

  it('shows the error of the API', async () => {
    mockGetNewsletters.mockRejectedValue(new Error('Forbidden resource'));

    render(<DashboardNewsletterScreen />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Forbidden resource');
    expect(screen.queryByText('loading')).not.toBeInTheDocument();
  });
});
