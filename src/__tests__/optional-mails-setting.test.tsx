// Component test of the optional emails switch on the settings screen. The API hook is replaced; the real test
// runs in the full-stack harness (e2e-stack/specs/account.spec.ts, "/settings turns optional e-mails off and back on").
// The ErrorHint mock renders the message without any role, so the live region asserted below is the component's own.
// The translate mock returns `<language>:<section>:<text>`, so the section and a language change are visible.
// The report hook is mocked here to assert what the component itself reports; optional-mails-setting-reporting.test.tsx
// runs the real ErrorHint and the real hook.

const mockGetMailPreference = jest.fn();
const mockSetMailPreference = jest.fn();
const mockReportDisplayedError = jest.fn();
let mockIsLoggedIn = true;
let mockLanguage = 'T';

jest.mock('@dfx.swiss/react', () => ({
  useSessionContext: () => ({ isLoggedIn: mockIsLoggedIn }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { SM: 'SMALL' },
  StyledLoadingSpinner: () => <div>loading</div>,
  StyledVerticalStack: ({ children }: { children: import('react').ReactNode }) => <div>{children}</div>,
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <p data-testid="error-hint">{message}</p>,
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (section: string, text: string) => `${mockLanguage}:${section}:${text}`,
  }),
}));

jest.mock('src/hooks/mail-preference.hook', () => ({
  useMailPreference: () => ({ getMailPreference: mockGetMailPreference, setMailPreference: mockSetMailPreference }),
}));

jest.mock('src/hooks/report-displayed-error.hook', () => ({
  useReportDisplayedError: (...args: unknown[]) => mockReportDisplayedError(...args),
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { OptionalMailsSetting } from 'src/components/settings/optional-mails-setting';
import {
  LOAD_ERROR,
  MANDATORY_MAILS_NOTE,
  OPTIONAL_MAILS_LABEL,
  OPTIONAL_MAILS_TITLE,
  SAVE_ERROR,
} from 'src/hooks/optional-mails.hook';
import de from 'src/translations/languages/de.json';
import fr from 'src/translations/languages/fr.json';
import itLang from 'src/translations/languages/it.json';

const t = (text: string, language = 'T') => `${language}:screens/settings:${text}`;
const LABEL = t(OPTIONAL_MAILS_LABEL);
const NOTE = t(MANDATORY_MAILS_NOTE);

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function renderLoaded(optionalMails: boolean): Promise<HTMLElement> {
  mockGetMailPreference.mockResolvedValue({ optionalMails });
  render(<OptionalMailsSetting />);
  return screen.findByRole('checkbox', { name: LABEL });
}

// every value the component handed to the report hook over all renders, without the renders that report nothing
function reported(): unknown[] {
  return Array.from(new Set(mockReportDisplayedError.mock.calls.map(([message]) => message))).filter(
    (message) => message !== undefined,
  );
}

function lastReported(): unknown {
  return mockReportDisplayedError.mock.calls[mockReportDisplayedError.mock.calls.length - 1][0];
}

async function click(checkbox: HTMLElement): Promise<void> {
  await act(async () => {
    fireEvent.click(checkbox);
  });
}

describe('OptionalMailsSetting', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsLoggedIn = true;
    mockLanguage = 'T';
  });

  it('names every optional and every mandatory kind of email', () => {
    expect(OPTIONAL_MAILS_TITLE).toBe('Emails');
    expect(OPTIONAL_MAILS_LABEL).toBe('Optional emails (newsletters, marketing, announcements, community invitations)');
    expect(MANDATORY_MAILS_NOTE).toBe(
      'Emails about your transactions and payouts, KYC and compliance, login and security, and legally required notices are always sent.',
    );
    expect(LOAD_ERROR).toBe('Your email setting could not be loaded.');
    expect(SAVE_ERROR).toBe('Your email setting could not be saved.');
  });

  it('waits for the session and shows the title, a spinner, the note and an empty live region', () => {
    mockIsLoggedIn = false;

    render(<OptionalMailsSetting />);

    expect(mockGetMailPreference).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: t(OPTIONAL_MAILS_TITLE) })).toBeInTheDocument();
    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    // #65728A on white (about 4.9:1) meets WCAG AA for small text; dfxGray-700 (#9AA5B8, about 2.5:1) does not
    expect(screen.getByText(NOTE)).toHaveClass('text-dfxGray-800');
    expect(screen.getByRole('alert')).toBeEmptyDOMElement();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(mockReportDisplayedError).toHaveBeenCalledWith(undefined);
    expect(reported()).toEqual([]);
  });

  it('reads the preference once when the login completes after the first render', async () => {
    mockIsLoggedIn = false;
    mockGetMailPreference.mockResolvedValue({ optionalMails: true });
    const { rerender } = render(<OptionalMailsSetting />);
    expect(mockGetMailPreference).not.toHaveBeenCalled();

    mockIsLoggedIn = true;
    rerender(<OptionalMailsSetting />);

    expect(await screen.findByRole('checkbox', { name: LABEL })).toBeChecked();
    rerender(<OptionalMailsSetting />);
    expect(mockGetMailPreference).toHaveBeenCalledTimes(1);
  });

  it('tells the screen once that the first read ended with the stored value, not before', async () => {
    const read = deferred<{ optionalMails: boolean }>();
    mockGetMailPreference.mockReturnValue(read.promise);
    const onLoaded = jest.fn();
    const { rerender } = render(<OptionalMailsSetting onLoaded={onLoaded} />);
    expect(onLoaded).not.toHaveBeenCalled();

    await act(async () => read.resolve({ optionalMails: true }));

    expect(screen.getByRole('checkbox', { name: LABEL })).toBeChecked();
    expect(onLoaded).toHaveBeenCalledTimes(1);
    rerender(<OptionalMailsSetting onLoaded={onLoaded} />);
    expect(onLoaded).toHaveBeenCalledTimes(1);
  });

  it('tells the screen that the first read ended when it failed', async () => {
    mockGetMailPreference.mockRejectedValue(new Error('Unauthorized'));
    const onLoaded = jest.fn();

    render(<OptionalMailsSetting onLoaded={onLoaded} />);

    expect(await screen.findByText('Unauthorized')).toBeInTheDocument();
    expect(onLoaded).toHaveBeenCalledTimes(1);
  });

  it('tells the screen nothing while the session has not logged in', () => {
    mockIsLoggedIn = false;
    const onLoaded = jest.fn();

    render(<OptionalMailsSetting onLoaded={onLoaded} />);

    expect(onLoaded).not.toHaveBeenCalled();
  });

  it.each([true, false])('shows the stored preference optionalMails = %p, described by the note', async (value) => {
    const checkbox = await renderLoaded(value);

    expect(checkbox).toHaveProperty('checked', value);
    expect(checkbox).toBeEnabled();
    expect(checkbox).toHaveAttribute('aria-disabled', 'false');
    expect(checkbox).toHaveAttribute('aria-busy', 'false');
    expect(checkbox).toHaveAccessibleDescription(NOTE);
    expect(screen.getByText(NOTE).id).toBe(checkbox.getAttribute('aria-describedby'));
    expect(screen.queryByText('loading')).not.toBeInTheDocument();
    expect(screen.queryByTestId('optional-mails-saving')).not.toBeInTheDocument();
    expect(checkbox.closest('label')).toHaveClass('cursor-pointer');
    expect(checkbox.closest('label')).not.toHaveClass('opacity-60');
  });

  it('shows a busy state, keeps the checkbox focusable and ignores further clicks while saving', async () => {
    const save = deferred<{ optionalMails: boolean }>();
    mockSetMailPreference.mockReturnValue(save.promise);
    const checkbox = await renderLoaded(false);
    checkbox.focus();

    fireEvent.click(checkbox);

    expect(mockSetMailPreference).toHaveBeenCalledWith(true);
    expect(within(screen.getByTestId('optional-mails-saving')).getByText('loading')).toBeInTheDocument();
    expect(screen.getByTestId('optional-mails-saving')).toHaveAttribute('aria-hidden', 'true');
    expect(checkbox.closest('label')).toHaveClass('opacity-60', 'cursor-wait');
    expect(checkbox).toBeEnabled();
    expect(checkbox).toHaveFocus();
    expect(checkbox).toHaveAttribute('aria-disabled', 'true');
    expect(checkbox).toHaveAttribute('aria-busy', 'true');
    expect(checkbox).toHaveProperty('checked', false);

    fireEvent.click(checkbox);
    expect(mockSetMailPreference).toHaveBeenCalledTimes(1);
    expect(checkbox).toHaveProperty('checked', false);

    await act(async () => save.resolve({ optionalMails: true }));

    expect(checkbox).toHaveProperty('checked', true);
    expect(checkbox).toHaveFocus();
    expect(checkbox).toHaveAttribute('aria-disabled', 'false');
    expect(checkbox).toHaveAttribute('aria-busy', 'false');
    expect(screen.queryByTestId('optional-mails-saving')).not.toBeInTheDocument();
    expect(checkbox.closest('label')).not.toHaveClass('opacity-60');
  });

  it('shows what the API stored, not what was clicked', async () => {
    mockSetMailPreference.mockResolvedValue({ optionalMails: false });
    const checkbox = await renderLoaded(false);

    await click(checkbox);

    expect(mockSetMailPreference).toHaveBeenCalledWith(true);
    expect(checkbox).toHaveProperty('checked', false);
  });

  it('turns optional emails off', async () => {
    mockSetMailPreference.mockResolvedValue({ optionalMails: false });
    const checkbox = await renderLoaded(true);

    await click(checkbox);

    expect(mockSetMailPreference).toHaveBeenCalledWith(false);
    expect(checkbox).toHaveProperty('checked', false);
  });

  it('announces a save error in the live region, keeps the stored value and clears it on the next success', async () => {
    mockSetMailPreference
      .mockRejectedValueOnce(new Error('Save failed'))
      .mockResolvedValueOnce({ optionalMails: true });
    const checkbox = await renderLoaded(false);
    const liveRegion = screen.getByRole('alert');

    await click(checkbox);

    expect(screen.getByRole('alert')).toBe(liveRegion);
    expect(liveRegion).toHaveTextContent('Save failed');
    expect(within(liveRegion).getByTestId('error-hint')).toHaveTextContent(/^Save failed$/);
    // the API's own message is reported by ErrorHint, not a second time by the component
    expect(reported()).toEqual([]);
    expect(checkbox).toHaveProperty('checked', false);
    expect(checkbox).toHaveAttribute('aria-busy', 'false');
    expect(screen.queryByTestId('optional-mails-saving')).not.toBeInTheDocument();

    await click(checkbox);

    expect(liveRegion).toBeEmptyDOMElement();
    expect(checkbox).toHaveProperty('checked', true);
  });

  it.each([
    ['an empty message', new Error('')],
    ['a blank message', new Error('   ')],
    ['no message', {}],
    ['a message that is not text', { message: 42 }],
    ['nothing', undefined],
  ])(
    'shows the translated save error and reports the untranslated one for a rejection with %s',
    async (_case, rejection) => {
      mockSetMailPreference.mockRejectedValue(rejection);
      const checkbox = await renderLoaded(true);

      await click(checkbox);

      const fallback = within(screen.getByRole('alert')).getByText(t(SAVE_ERROR));
      expect(screen.getByRole('alert')).toHaveTextContent(new RegExp(`^${t(SAVE_ERROR)}$`));
      // #C54863 on white (about 4.7:1) meets WCAG AA for small text
      expect(fallback).toHaveClass('text-dfxRedBlue-300', 'text-sm');
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
      expect(reported()).toEqual([SAVE_ERROR]);
      expect(lastReported()).toBe(SAVE_ERROR);
      expect(checkbox).toHaveProperty('checked', true);
    },
  );

  it('clears a save error without a message on the next success and reports nothing any more', async () => {
    mockSetMailPreference.mockRejectedValueOnce(new Error('')).mockResolvedValueOnce({ optionalMails: false });
    const checkbox = await renderLoaded(true);

    await click(checkbox);
    expect(screen.getByRole('alert')).toHaveTextContent(t(SAVE_ERROR));

    await click(checkbox);

    expect(screen.getByRole('alert')).toBeEmptyDOMElement();
    expect(lastReported()).toBeUndefined();
    expect(checkbox).toHaveProperty('checked', false);
  });

  it('announces a read error instead of the switch', async () => {
    mockGetMailPreference.mockRejectedValue(new Error('Unauthorized'));

    render(<OptionalMailsSetting />);

    expect(await screen.findByText('Unauthorized')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/^Unauthorized$/);
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Unauthorized');
    expect(reported()).toEqual([]);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText('loading')).not.toBeInTheDocument();
  });

  it.each([
    ['an empty message', new Error('')],
    ['no message', {}],
    ['nothing', undefined],
  ])('shows the translated read error, not a lasting spinner, for a rejection with %s', async (_case, rejection) => {
    mockGetMailPreference.mockRejectedValue(rejection);

    render(<OptionalMailsSetting />);

    expect(await screen.findByText(t(LOAD_ERROR))).toHaveClass('text-dfxRedBlue-300', 'text-sm');
    expect(screen.getByRole('alert')).toHaveTextContent(new RegExp(`^${t(LOAD_ERROR)}$`));
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(reported()).toEqual([LOAD_ERROR]);
    expect(screen.queryByText('loading')).not.toBeInTheDocument();
  });

  it('translates a save error in the new language after a language change', async () => {
    mockGetMailPreference.mockResolvedValue({ optionalMails: true });
    mockSetMailPreference.mockRejectedValue(new Error(''));
    const { rerender } = render(<OptionalMailsSetting />);
    await click(await screen.findByRole('checkbox', { name: LABEL }));
    expect(screen.getByRole('alert')).toHaveTextContent(t(SAVE_ERROR));

    mockLanguage = 'DE';
    rerender(<OptionalMailsSetting />);

    expect(screen.getByRole('alert')).toHaveTextContent(t(SAVE_ERROR, 'DE'));
    expect(mockSetMailPreference).toHaveBeenCalledTimes(1);
    expect(reported()).toEqual([SAVE_ERROR]);
  });

  it('translates a read error in the new language after a language change', async () => {
    mockGetMailPreference.mockRejectedValue(undefined);
    const { rerender } = render(<OptionalMailsSetting />);
    expect(await screen.findByText(t(LOAD_ERROR))).toBeInTheDocument();

    mockLanguage = 'FR';
    rerender(<OptionalMailsSetting />);

    expect(screen.getByRole('alert')).toHaveTextContent(t(LOAD_ERROR, 'FR'));
    expect(screen.queryByText(t(LOAD_ERROR))).not.toBeInTheDocument();
    expect(reported()).toEqual([LOAD_ERROR]);
  });

  it.each([
    [
      'de',
      de,
      {
        [OPTIONAL_MAILS_TITLE]: 'E-Mails',
        [OPTIONAL_MAILS_LABEL]: 'Optionale E-Mails (Newsletter, Marketing, Ankündigungen, Community-Einladungen)',
        [MANDATORY_MAILS_NOTE]:
          'E-Mails zu Deinen Transaktionen und Auszahlungen, zu KYC und Compliance, zu Login und Sicherheit sowie gesetzlich vorgeschriebene Mitteilungen werden immer gesendet.',
        [LOAD_ERROR]: 'Deine E-Mail-Einstellung konnte nicht geladen werden.',
        [SAVE_ERROR]: 'Deine E-Mail-Einstellung konnte nicht gespeichert werden.',
      },
    ],
    [
      'fr',
      fr,
      {
        [OPTIONAL_MAILS_TITLE]: 'E-mails',
        [OPTIONAL_MAILS_LABEL]: 'E-mails facultatifs (newsletters, marketing, annonces, invitations de la communauté)',
        [MANDATORY_MAILS_NOTE]:
          'Les e-mails concernant vos transactions et versements, le KYC et la conformité, la connexion et la sécurité ainsi que les avis exigés par la loi sont toujours envoyés.',
        [LOAD_ERROR]: "Votre préférence d'e-mails n'a pas pu être chargée.",
        [SAVE_ERROR]: "Votre préférence d'e-mails n'a pas pu être enregistrée.",
      },
    ],
    [
      'it',
      itLang,
      {
        [OPTIONAL_MAILS_TITLE]: 'E-mail',
        [OPTIONAL_MAILS_LABEL]: 'E-mail facoltative (newsletter, marketing, annunci, inviti della community)',
        [MANDATORY_MAILS_NOTE]:
          'Le e-mail sulle tue transazioni e sui pagamenti, su KYC e compliance, su login e sicurezza e le comunicazioni previste dalla legge vengono sempre inviate.',
        [LOAD_ERROR]: 'Non è stato possibile caricare la tua impostazione e-mail.',
        [SAVE_ERROR]: 'Non è stato possibile salvare la tua impostazione e-mail.',
      },
    ],
  ])('has its texts in %s under screens/settings', (_lang, translations, expected: Record<string, string>) => {
    const settings = (translations as unknown as Record<string, Record<string, string>>)['screens/settings'];

    for (const [text, translation] of Object.entries(expected)) {
      expect(settings[text]).toBe(translation);
    }
  });

  it('addresses the customer informally in German', () => {
    const settings = (de as unknown as Record<string, Record<string, string>>)['screens/settings'];

    for (const text of [MANDATORY_MAILS_NOTE, LOAD_ERROR, SAVE_ERROR]) {
      expect(settings[text]).not.toMatch(/\b(Sie|Ihre[nmrs]?)\b/);
    }
  });
});
