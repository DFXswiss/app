const mockLayoutOptions = jest.fn();

jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => mockLayoutOptions(options),
}));
jest.mock('src/components/home/wallet/passkey-waystone-page', () => ({
  __esModule: true,
  default: () => <div>waystone page</div>,
}));

import { render, screen } from '@testing-library/react';
import WaystoneExperimentScreen from 'src/screens/waystone-experiment.screen';

describe('WaystoneExperimentScreen', () => {
  it('shows the Waystone experiment page with its own heading', () => {
    render(<WaystoneExperimentScreen />);

    expect(screen.getByText('waystone page')).toBeInTheDocument();
    expect(mockLayoutOptions).toHaveBeenCalledWith({ hasPageHeading: true, noHeader: true });
  });
});
