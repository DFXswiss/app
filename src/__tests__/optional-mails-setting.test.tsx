// Component test of the optional e-mails switch on the settings screen. The API hook is replaced; the real test
// runs in the full-stack harness (e2e-stack/specs/account.spec.ts, "/settings turns optional e-mails off and back on").

const mockGetMailPreference = jest.fn();
const mockSetMailPreference = jest.fn();
let mockIsLoggedIn = true;

jest.mock('@dfx.swiss/react', () => ({
  useSessionContext: () => ({ isLoggedIn: mockIsLoggedIn }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { SM: 'SMALL' },
  StyledLoadingSpinner: () => <div>loading</div>,
  StyledVerticalStack: ({ children }: { children: import('react').ReactNode }) => <div>{children}</div>,
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div role="alert">{message}</div>,
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_section: string, text: string) => `T:${text}` }),
}));

jest.mock('src/hooks/mail-preference.hook', () => ({
  useMailPreference: () => ({ getMailPreference: mockGetMailPreference, setMailPreference: mockSetMailPreference }),
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import { OptionalMailsSetting } from 'src/components/settings/optional-mails-setting';
import de from 'src/translations/languages/de.json';
import fr from 'src/translations/languages/fr.json';
import itLang from 'src/translations/languages/it.json';

const LABEL = 'T:Optional e-mails (newsletters, announcements, invitations)';
const NOTE = 'T:E-mails about your transactions, KYC and security, and legally required notices are always sent.';

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (reason: unknown) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('OptionalMailsSetting', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsLoggedIn = true;
  });

  it('waits for the session and shows the title, a spinner and the note on mandatory e-mails', () => {
    mockIsLoggedIn = false;

    render(<OptionalMailsSetting />);

    expect(mockGetMailPreference).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'T:E-mails' })).toBeInTheDocument();
    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it.each([true, false])('shows the stored preference optionalMails = %p', async (optionalMails: boolean) => {
    mockGetMailPreference.mockResolvedValue({ optionalMails });

    render(<OptionalMailsSetting />);

    const checkbox = await screen.findByRole('checkbox', { name: LABEL });
    expect(checkbox).toHaveProperty('checked', optionalMails);
    expect(checkbox).toBeEnabled();
    expect(screen.queryByText('loading')).not.toBeInTheDocument();
  });

  it('turns optional e-mails back on and shows what the API stored', async () => {
    mockGetMailPreference.mockResolvedValue({ optionalMails: false });
    const save = deferred<{ optionalMails: boolean }>();
    mockSetMailPreference.mockReturnValue(save.promise);
    render(<OptionalMailsSetting />);
    const checkbox = await screen.findByRole('checkbox', { name: LABEL });

    fireEvent.click(checkbox);

    expect(mockSetMailPreference).toHaveBeenCalledWith(true);
    expect(checkbox).toBeDisabled();
    expect(checkbox).toHaveProperty('checked', false);

    await act(async () => save.resolve({ optionalMails: true }));

    expect(checkbox).toHaveProperty('checked', true);
    expect(checkbox).toBeEnabled();
  });

  it('shows what the API stored, not what was clicked', async () => {
    mockGetMailPreference.mockResolvedValue({ optionalMails: false });
    mockSetMailPreference.mockResolvedValue({ optionalMails: false });
    render(<OptionalMailsSetting />);
    const checkbox = await screen.findByRole('checkbox', { name: LABEL });

    await act(async () => {
      fireEvent.click(checkbox);
    });

    expect(mockSetMailPreference).toHaveBeenCalledWith(true);
    expect(checkbox).toHaveProperty('checked', false);
  });

  it('turns optional e-mails off', async () => {
    mockGetMailPreference.mockResolvedValue({ optionalMails: true });
    mockSetMailPreference.mockResolvedValue({ optionalMails: false });
    render(<OptionalMailsSetting />);
    const checkbox = await screen.findByRole('checkbox', { name: LABEL });

    await act(async () => {
      fireEvent.click(checkbox);
    });

    expect(mockSetMailPreference).toHaveBeenCalledWith(false);
    expect(checkbox).toHaveProperty('checked', false);
  });

  it('keeps the stored value, shows the error and clears it on the next successful change', async () => {
    mockGetMailPreference.mockResolvedValue({ optionalMails: false });
    mockSetMailPreference
      .mockRejectedValueOnce(new Error('Save failed'))
      .mockResolvedValueOnce({ optionalMails: true });
    render(<OptionalMailsSetting />);
    const checkbox = await screen.findByRole('checkbox', { name: LABEL });

    await act(async () => {
      fireEvent.click(checkbox);
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Save failed');
    expect(checkbox).toHaveProperty('checked', false);
    expect(checkbox).toBeEnabled();

    await act(async () => {
      fireEvent.click(checkbox);
    });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(checkbox).toHaveProperty('checked', true);
  });

  it('shows the error instead of the switch when the preference cannot be read', async () => {
    mockGetMailPreference.mockRejectedValue(new Error('Unauthorized'));

    render(<OptionalMailsSetting />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Unauthorized');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText('loading')).not.toBeInTheDocument();
  });

  it.each([
    ['de', de],
    ['fr', fr],
    ['it', itLang],
  ])('has its texts in %s', (_lang, translations) => {
    const settings = (translations as unknown as Record<string, Record<string, string>>)['screens/settings'];

    for (const text of [
      'E-mails',
      'Optional e-mails (newsletters, announcements, invitations)',
      'E-mails about your transactions, KYC and security, and legally required notices are always sent.',
    ]) {
      expect(settings[text]?.trim()).toBeTruthy();
    }
  });
});
