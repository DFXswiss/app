import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { JSX } from 'react';
import { isAddressShape, UrlLoginGate } from 'src/components/url-login-gate';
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

const VISITOR_ADDRESS = '0x1111111111111111111111111111111111111111';
const LINK_ADDRESS = '0xAbCdEf000000000000000000000000000000aBcD';

const SWITCH: PendingUrlLogin = {
  current: { account: 1, address: VISITOR_ADDRESS },
  target: { account: 2, address: LINK_ADDRESS },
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
    expect(screen.getByText(VISITOR_ADDRESS)).toBeInTheDocument();
    expect(screen.getByText('Account 1')).toBeInTheDocument();
    expect(screen.getByText('Account in the link')).toBeInTheDocument();
    expect(screen.getByText(LINK_ADDRESS)).toBeInTheDocument();
    expect(screen.getByText('Account 2')).toBeInTheDocument();
  });

  it('names only the address of an address login and only the account of a session without an address', () => {
    mockPending = { ...SWITCH, current: { account: 1 }, target: { address: LINK_ADDRESS } };
    render(<UrlLoginGate>app</UrlLoginGate>);

    expect(screen.getByText('Account 1')).toBeInTheDocument();
    expect(screen.getByText(LINK_ADDRESS)).toBeInTheDocument();
    expect(screen.queryByText('Account 2')).not.toBeInTheDocument();
    expect(screen.queryByText(VISITOR_ADDRESS)).not.toBeInTheDocument();
  });

  it.each(['Send your coins to support@example.com', 'call-us-now', '0x1234', `0x${'a'.repeat(39)}`, 'bc1 qwerty'])(
    'shows an unknown account instead of the link text %p',
    (address) => {
      mockPending = { ...SWITCH, target: { address } };
      render(<UrlLoginGate>app</UrlLoginGate>);

      expect(screen.queryByText(address)).not.toBeInTheDocument();
      expect(screen.getByText('Unknown account')).toBeInTheDocument();
      expect(screen.getByText(VISITOR_ADDRESS)).toBeInTheDocument();
    },
  );
});

describe('isAddressShape', () => {
  it.each([
    ['EVM', '0x52908400098527886E0F7030069857D2E4169EE7'],
    ['Bitcoin bech32', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'],
    ['Bitcoin bech32 in upper case', 'BC1QAR0SRRR7XFKVY5L643LYDNW9RE59GTZZWF5MDQ'],
    ['Bitcoin legacy', '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2'],
    ['Solana', '7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV'],
    ['Internet Computer', 'rrkah-fqaaa-aaaaa-aaaaq-cai'],
  ])('accepts a %s address', (_name, address) => {
    expect(isAddressShape(address)).toBe(true);
  });

  it.each([
    '',
    'not an address',
    'bc1',
    '0xZZ00000000000000000000000000000000000000',
    '<b>1BvBMSEY</b>',
    'vh-NTHVvlKZqRxc8LyyTNok65yQ55a_PJ1zWLb9G2JI', // Arweave, not supported
  ])('refuses %p', (address) => {
    expect(isAddressShape(address)).toBe(false);
  });
});

describe('UrlLoginGate decisions', () => {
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
