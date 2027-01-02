// Error reporting of the optional emails switch with the real ErrorHint and the real useReportDisplayedError; only
// reportClientError (the outbound report), the API hook and the session are replaced. The translate mock returns
// `<language>:<section>:<text>`, so a report that carried UI-language text would show the language prefix.

const mockGetMailPreference = jest.fn();
const mockSetMailPreference = jest.fn();
const mockReportClientError = jest.fn();
let mockLanguage = 'EN';

jest.mock('@dfx.swiss/react', () => ({
  useSessionContext: () => ({ isLoggedIn: true }),
  useUserContext: () => ({ user: { accountId: 123456 } }),
}));
jest.mock('src/dto/safe.dto', () => ({}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { SM: 'SMALL' },
  StyledButtonColor: { GRAY_OUTLINE: 'gray' },
  StyledButton: ({ label }: { label: string }) => <button>{label}</button>,
  StyledLoadingSpinner: () => <div>loading</div>,
  StyledVerticalStack: ({ children }: { children: import('react').ReactNode }) => <div>{children}</div>,
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (section: string, text: string) => `${mockLanguage}:${section}:${text}`,
  }),
}));

jest.mock('src/hooks/mail-preference.hook', () => ({
  useMailPreference: () => ({ getMailPreference: mockGetMailPreference, setMailPreference: mockSetMailPreference }),
}));

jest.mock('src/util/client-error', () => ({
  ...jest.requireActual('src/util/client-error'),
  reportClientError: (...args: unknown[]) => mockReportClientError(...args),
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { OptionalMailsSetting } from 'src/components/settings/optional-mails-setting';
import { LOAD_ERROR, OPTIONAL_MAILS_LABEL, SAVE_ERROR } from 'src/hooks/optional-mails.hook';

const GENERIC = 'Something went wrong. Please try again. If the issue persists please reach out to our support.';

function ui(): JSX.Element {
  return (
    <MemoryRouter initialEntries={['/settings']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <OptionalMailsSetting />
    </MemoryRouter>
  );
}

async function clickSwitch(): Promise<void> {
  const checkbox = await screen.findByRole('checkbox', { name: `EN:screens/settings:${OPTIONAL_MAILS_LABEL}` });
  await act(async () => {
    fireEvent.click(checkbox);
  });
}

// renders the screen again in another UI language and lets every effect run
async function changeLanguage(rerender: (ui: JSX.Element) => void, language: string): Promise<void> {
  mockLanguage = language;
  await act(async () => {
    rerender(ui());
  });
}

function expectOneReport(message: string): void {
  expect(mockReportClientError).toHaveBeenCalledTimes(1);
  const [error, pathname, accountId] = mockReportClientError.mock.calls[0];
  expect(error).toBeInstanceOf(Error);
  expect(error).toMatchObject({ message, name: 'HandledError' });
  expect(pathname).toBe('/settings');
  expect(accountId).toBe(123456);
}

describe('OptionalMailsSetting error reporting', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLanguage = 'EN';
    mockGetMailPreference.mockResolvedValue({ optionalMails: true });
  });

  it('reports nothing while there is no error', async () => {
    render(ui());
    await screen.findByRole('checkbox');

    expect(mockReportClientError).not.toHaveBeenCalled();
  });

  it("reports the API's own save message once, also across a language change", async () => {
    mockSetMailPreference.mockRejectedValue(new Error('Mail preference not saved'));
    const { rerender } = render(ui());

    await clickSwitch();
    await waitFor(() => expect(mockReportClientError).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('alert')).toHaveTextContent(`EN:general/errors:${GENERIC}`);
    expect(screen.getByRole('alert')).toHaveTextContent('Mail preference not saved');

    await changeLanguage(rerender, 'DE');

    expect(screen.getByRole('alert')).toHaveTextContent(`DE:general/errors:${GENERIC}`);
    expectOneReport('Mail preference not saved');
  });

  it('reports a save error without a message once, untranslated, across a language change', async () => {
    mockSetMailPreference.mockRejectedValue(new Error(''));
    const { rerender } = render(ui());

    await clickSwitch();
    await waitFor(() => expect(mockReportClientError).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('alert')).toHaveTextContent(`EN:screens/settings:${SAVE_ERROR}`);
    expect(screen.queryByText(`EN:general/errors:${GENERIC}`)).not.toBeInTheDocument();

    await changeLanguage(rerender, 'DE');
    await changeLanguage(rerender, 'FR');

    expect(screen.getByRole('alert')).toHaveTextContent(`FR:screens/settings:${SAVE_ERROR}`);
    expectOneReport(SAVE_ERROR);
  });

  it('reports a read error without a message once, untranslated, across a language change', async () => {
    mockGetMailPreference.mockRejectedValue(undefined);
    const { rerender } = render(ui());

    await waitFor(() => expect(mockReportClientError).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('alert')).toHaveTextContent(`EN:screens/settings:${LOAD_ERROR}`);

    await changeLanguage(rerender, 'IT');

    expect(screen.getByRole('alert')).toHaveTextContent(`IT:screens/settings:${LOAD_ERROR}`);
    expectOneReport(LOAD_ERROR);
  });

  it('reports a second failure again after a success cleared the first one', async () => {
    mockSetMailPreference
      .mockRejectedValueOnce(new Error(''))
      .mockResolvedValueOnce({ optionalMails: false })
      .mockRejectedValueOnce(new Error(''));
    render(ui());

    await clickSwitch();
    await clickSwitch();
    expect(screen.getByRole('alert')).toBeEmptyDOMElement();
    await clickSwitch();

    await waitFor(() => expect(mockReportClientError).toHaveBeenCalledTimes(2));
    expect(mockReportClientError.mock.calls.map(([error]) => error.message)).toEqual([SAVE_ERROR, SAVE_ERROR]);
  });
});
