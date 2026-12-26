const mockLayoutOptions = jest.fn();

jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => mockLayoutOptions(options),
}));
jest.mock('src/components/home/wallet/passkey-hardware-page', () => ({
  __esModule: true,
  default: () => <div>hardware page</div>,
}));

import { render, screen } from '@testing-library/react';
import HardwareWalletScreen from 'src/screens/hardware-wallet.screen';

describe('HardwareWalletScreen', () => {
  it('shows the hardware wallet page with its own heading', () => {
    render(<HardwareWalletScreen />);

    expect(screen.getByText('hardware page')).toBeInTheDocument();
    expect(mockLayoutOptions).toHaveBeenCalledWith({ hasPageHeading: true, noHeader: true });
  });
});
