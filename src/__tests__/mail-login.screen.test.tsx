// A failed mail login hands its message to the error screen in router state: a message in the URL
// would be indistinguishable from one a foreign link put there.

const mockCall = jest.fn();
jest.mock('@dfx.swiss/react', () => ({ useApi: () => ({ call: mockCall }) }));
jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: () => null,
  StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));
const mockNavigate = jest.fn();
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

import { render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MailLoginScreen from 'src/screens/mail-login.screen';

describe('MailLoginScreen', () => {
  beforeEach(() => jest.clearAllMocks());

  it('hands a failed login to the error screen in router state, not in the URL', async () => {
    mockCall.mockRejectedValue({ statusCode: 500, message: 'Service unavailable' });

    render(
      <MemoryRouter initialEntries={['/mail-login?otp=abc']}>
        <MailLoginScreen />
      </MemoryRouter>,
    );

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/error' }, { state: { msg: 'Service unavailable' } }),
    );
  });
});
