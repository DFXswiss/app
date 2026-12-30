// The slot of the support pages (src/components/home/wallet-support.tsx) when their code does not load: React keeps a
// failed load of a lazy component, so the slot shows the failure inside the wallet's page with Try again, and a new
// load (Try again, or the next support page) requests the code again. The code of the support pages is replaced here by
// a module whose first two loads fail, as a lost connection fails a request of a chunk. Once it loads, each support page
// gets the SDK's support provider afresh.

let mockLoads = 0;
jest.mock('../components/wallet-support/wallet-support', () => {
  mockLoads += 1;
  if (mockLoads <= 2) throw new Error('offline');
  const { createElement } = jest.requireActual('react');
  return {
    __esModule: true,
    default: ({ page }: { page: string }) => {
      if (page === 'broken') throw new Error('the page broke');
      return createElement('p', null, `support page ${page}`);
    },
  };
});
// The slot gives the SDK's support state and starts the page's first reads (wallet-support-reads.test.tsx tests them).
// Every mount of the SDK's provider is counted.
let mockProviderMounts = 0;
jest.mock('@dfx.swiss/react', () => ({
  SupportChatContextProvider: ({ children }: { children: unknown }) => {
    jest.requireActual('react').useEffect(() => {
      mockProviderMounts += 1;
    }, []);
    return children;
  },
  useSupportChatContext: () => ({ loadTickets: () => Promise.resolve(), loadSupportIssue: () => Promise.resolve() }),
  useUser: () => ({ getUser: () => Promise.resolve(undefined) }),
}));
jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'LG' },
  StyledLoadingSpinner: () => <div data-testid="spinner" />,
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import { Component, type ReactNode } from 'react';
import { WalletSupport } from '../components/home/wallet-support';
import type { SupportPage, WalletSupportActions } from '../components/home/wallet/passkey-desk';

const actions: WalletSupportActions = {
  account: 'account-1',
  open: jest.fn(),
  replace: jest.fn(),
  renewSignIn: jest.fn(),
};

// Stands for the app's error screen above the wallet: it catches what the slot does not.
class Outer extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }
  render(): ReactNode {
    return this.state.error ? <p>app error: {this.state.error.message}</p> : this.props.children;
  }
}

async function slot(page: SupportPage | 'broken') {
  const view = render(
    <Outer>
      <WalletSupport page={page as SupportPage} actions={actions} />
    </Outer>,
  );
  await act(async () => undefined);
  return view;
}

describe('the slot of the support pages when their code does not load', () => {
  let logged: jest.SpyInstance;
  beforeEach(() => {
    // React reports every error a boundary catches on the console.
    logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => logged.mockRestore());

  it('shows the failure in the page with Try again, and a new load requests the code again', async () => {
    const first = await slot('support');
    expect(await screen.findByRole('alert')).toHaveTextContent('The support could not be loaded.');
    expect(screen.queryByText(/app error/)).not.toBeInTheDocument();
    expect(mockLoads).toBe(1);

    // The next support page requests the code again instead of failing with the kept load (here it fails once more).
    first.unmount();
    await slot('support-new');
    expect(await screen.findByRole('alert')).toHaveTextContent('The support could not be loaded.');
    expect(mockLoads).toBe(2);

    // Try again requests it once more; this time it loads, and the page shows.
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
    expect(await screen.findByText('support page support-new')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mockLoads).toBe(3);
  });

  it('leaves an error of a support page itself to the app, and loads the code once', async () => {
    await slot('support-ticket');
    expect(await screen.findByText('support page support-ticket')).toBeInTheDocument();
    await slot('broken');
    expect(await screen.findByText('app error: the page broke')).toBeInTheDocument();
    expect(screen.queryByText('The support could not be loaded.')).not.toBeInTheDocument();
    expect(mockLoads).toBe(3);
  });
});

// Runs after the cases above, once the code loads.
describe('the slot of the support pages once their code loads', () => {
  // The SDK's support state of one page (its tickets, its chosen ticket) never shows on the next one.
  it('gives each support page a provider of its own, also when the slot stays mounted', async () => {
    const view = await slot('support');
    expect(await screen.findByText('support page support')).toBeInTheDocument();
    const mounts = mockProviderMounts;
    view.rerender(
      <Outer>
        <WalletSupport page="support-new" actions={actions} />
      </Outer>,
    );
    expect(await screen.findByText('support page support-new')).toBeInTheDocument();
    expect(mockProviderMounts).toBe(mounts + 1);
  });
});
