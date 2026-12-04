import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UrlLoginGate } from 'src/components/url-login-gate';
import type { PendingUrlLogin } from 'src/util/url-login';

let mockPending: PendingUrlLogin | undefined;
const mockKeepCurrentLogin = jest.fn();
const mockSwitchToUrlLogin = jest.fn();

jest.mock('src/util/url-login', () => ({
  getPendingUrlLogin: () => mockPending,
  keepCurrentLogin: () => mockKeepCurrentLogin(),
  switchToUrlLogin: () => mockSwitchToUrlLogin(),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  StyledButtonWidth: { FULL: 'full' },
  StyledButtonColor: { BLUE: 'blue', STURDY_WHITE: 'sturdy-white' },
  StyledVerticalStack: ({ children }: { children?: unknown }) => <div>{children as JSX.Element}</div>,
  StyledButton: ({ label, onClick }: { label: string; onClick?: () => void }) => (
    <button onClick={onClick}>{label}</button>
  ),
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_key: string, value: string, interpolation?: Record<string, string | number>) =>
      Object.entries(interpolation ?? {}).reduce((text, [name, val]) => text.replace(`{{${name}}}`, `${val}`), value),
  }),
}));

const SWITCH: PendingUrlLogin = {
  current: { account: 1, address: '0xvisitor' },
  target: { account: 2, address: '0xlinkauthor' },
  switchUrl: 'https://app.example/buy?session=token',
};

beforeEach(() => {
  mockPending = undefined;
  mockKeepCurrentLogin.mockReset();
  mockSwitchToUrlLogin.mockReset();
});

afterEach(cleanup);

describe('UrlLoginGate', () => {
  it('renders the app when no link waits for a decision', () => {
    render(<UrlLoginGate>app</UrlLoginGate>);

    expect(screen.getByText('app')).toBeInTheDocument();
    expect(screen.queryByText('Switch account?')).not.toBeInTheDocument();
  });

  it('holds the app and names both accounts while a link of another account waits', () => {
    mockPending = SWITCH;
    render(<UrlLoginGate>app</UrlLoginGate>);

    expect(screen.queryByText('app')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Switch account?' })).toBeInTheDocument();
    expect(screen.getByText('Signed in now')).toBeInTheDocument();
    expect(screen.getByText('0xvisitor')).toBeInTheDocument();
    expect(screen.getByText('Account 1')).toBeInTheDocument();
    expect(screen.getByText('Account in the link')).toBeInTheDocument();
    expect(screen.getByText('0xlinkauthor')).toBeInTheDocument();
    expect(screen.getByText('Account 2')).toBeInTheDocument();
  });

  it('names only the address of an address login and only the account of a session without an address', () => {
    mockPending = { ...SWITCH, current: { account: 1 }, target: { address: '0xlinkauthor' } };
    render(<UrlLoginGate>app</UrlLoginGate>);

    expect(screen.getByText('Account 1')).toBeInTheDocument();
    expect(screen.getByText('0xlinkauthor')).toBeInTheDocument();
    expect(screen.queryByText('Account 2')).not.toBeInTheDocument();
    expect(screen.queryByText('0xvisitor')).not.toBeInTheDocument();
  });

  it('keeps the current account and shows the app', async () => {
    mockPending = SWITCH;
    render(<UrlLoginGate>app</UrlLoginGate>);

    await userEvent.click(screen.getByRole('button', { name: 'Keep current account' }));

    expect(mockKeepCurrentLogin).toHaveBeenCalledTimes(1);
    expect(mockSwitchToUrlLogin).not.toHaveBeenCalled();
    expect(screen.getByText('app')).toBeInTheDocument();
  });

  it('switches to the account of the link', async () => {
    mockPending = SWITCH;
    render(<UrlLoginGate>app</UrlLoginGate>);

    await userEvent.click(screen.getByRole('button', { name: 'Switch account' }));

    expect(mockSwitchToUrlLogin).toHaveBeenCalledTimes(1);
    expect(mockKeepCurrentLogin).not.toHaveBeenCalled();
  });
});
