// The read-only receiving address that buy and swap show when an embedding partner hides the address
// selection (SEC-074): the customer sees the whole address, never a shortened one.

// the component reaches @dfx.swiss/react through src/util/lnurl -> src/util/utils; the package ships ES modules
// that Jest does not load, and the receiving address uses none of it
jest.mock('@dfx.swiss/react', () => ({}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => `t:${key}` }),
}));

import { render, screen } from '@testing-library/react';
import { ReceivingAddress } from '../components/order/receiving-address';
import { Lnurl } from '../util/lnurl';

describe('ReceivingAddress', () => {
  it('shows the translated label, the whole address and the blockchain', () => {
    const address = '0x1234567890abcdef1234567890abcdef12345678';

    render(<ReceivingAddress address={address} blockchain="Ethereum" />);

    const line = screen.getByTestId('receiving-address');
    expect(line).toHaveTextContent('t:Receiving address');
    expect(screen.getByText(address)).toBeInTheDocument();
    expect(line).not.toHaveTextContent('...');
    expect(line).toHaveTextContent('Ethereum');
  });

  it('shows a long address without the 0x prefix in full as well', () => {
    const address = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdqbc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';

    render(<ReceivingAddress address={address} blockchain="Bitcoin" />);

    expect(screen.getByText(address)).toBeInTheDocument();
  });

  it('shows the Lightning address of an LNURL', () => {
    const lnurl = Lnurl.addressToLnurl('customer@example.com');

    render(<ReceivingAddress address={lnurl} blockchain="Lightning" />);

    expect(screen.getByText('customer@example.com')).toBeInTheDocument();
    expect(screen.queryByText(lnurl)).not.toBeInTheDocument();
  });
});
