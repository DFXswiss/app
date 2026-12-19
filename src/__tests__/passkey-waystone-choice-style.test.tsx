// The look of the Waystone network choice of a Receive or Send page (PasskeyWaystoneChoice of passkey-waystone.tsx):
// the wallet font for the choice and its sheet, and both chips with a centred label. Its behaviour is tested in
// passkey-waystone.test.tsx; here the Waystone wallet never answers, so its sheet stays open while it loads.
const mockAllowed = jest.fn();

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));
jest.mock('../util/waystone-wallet', () => ({
  ...jest.requireActual('../util/waystone-wallet'),
  waystoneEnvironmentAllowed: () => mockAllowed(),
  openWaystoneWallet: () => ({
    kind: 'open',
    wallet: {
      ownAddress: 'bcrt1zqpzry9x8gf2tvdw0s3jn54khce6mua7l',
      address: () => new Promise(() => undefined),
      account: () => new Promise(() => undefined),
      send: () => new Promise(() => undefined),
      dispose: () => undefined,
    },
  }),
}));
jest.mock('../components/home/wallet/passkey-wallet-features', () => ({
  useWalletFeature: () => true,
  loadedWalletConfig: () => ({ families: {}, features: { waystoneRegtest: true } }),
  refreshWalletFeatures: async () => undefined,
}));
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({
    waystoneConfirmation: () => async () => ({ signature: 'confirmation' }),
    waystoneConfirmationRejected: async () => undefined,
  }),
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { setWaystoneReady } from '../components/home/wallet/passkey-waystone-entry';
import { PasskeyWaystoneChoice } from '../components/home/wallet/passkey-waystone';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';

const KEYS = { wiped: false } as unknown as NonNullable<OpenPasskey['keys']>;
const SESSION: OpenPasskey = { token: 'token-1', credentialId: 'cred', bitcoinNetwork: 'regtest', keys: KEYS };

beforeEach(() => {
  mockAllowed.mockReturnValue(true);
  // The home section verified this session's Waystone: the page offers the choice at once.
  act(() => setWaystoneReady(SESSION.token));
});

afterEach(() => {
  act(() => setWaystoneReady(undefined));
});

describe('the look of the Waystone network choice', () => {
  it('draws the choice and its sheet in the wallet font, both chips with a centred label', async () => {
    render(
      <PasskeyWaystoneChoice open={SESSION} walletApi={{}} sheet="send" bitcoinLabel="Bitcoin Regtest" />,
    );
    const group = screen.getByRole('group', { name: 'Network' });
    // A Receive or Send page is outside the font scope of /wallet: the group sets the wallet font for itself and its sheet.
    expect(group).toHaveClass('[font-family:var(--passkey-font)]');
    for (const chip of [
      within(group).getByText('Bitcoin Regtest'),
      within(group).getByRole('button', { name: 'Waystone' }),
    ]) {
      expect(chip).toHaveClass('inline-flex', 'items-center', 'justify-center', 'min-h-[44px]');
    }
    await act(async () => {
      fireEvent.click(within(group).getByRole('button', { name: 'Waystone' }));
    });
    expect(group).toContainElement(screen.getByRole('dialog', { name: 'Send on Waystone' }));
  });
});
