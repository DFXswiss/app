// Component test of the optional e-mails switch on the settings screen. The API hook is replaced; the real test
// runs in the full-stack harness (e2e-stack/specs/account.spec.ts, "/settings turns optional e-mails off and back on").
// The ErrorHint mock renders the message without any role, so the live region asserted below is the component's own.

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
  ErrorHint: ({ message }: { message: string }) => <p data-testid="error-hint">{message}</p>,
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_section: string, text: string) => `T:${text}` }),
}));

jest.mock('src/hooks/mail-preference.hook', () => ({
  useMailPreference: () => ({ getMailPreference: mockGetMailPreference, setMailPreference: mockSetMailPreference }),
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  LOAD_ERROR,
  MANDATORY_MAILS_NOTE,
  OPTIONAL_MAILS_LABEL,
  OptionalMailsSetting,
  SAVE_ERROR,
} from 'src/components/settings/optional-mails-setting';
import de from 'src/translations/languages/de.json';
import fr from 'src/translations/languages/fr.json';
import itLang from 'src/translations/languages/it.json';

const LABEL = `T:${OPTIONAL_MAILS_LABEL}`;
const NOTE = `T:${MANDATORY_MAILS_NOTE}`;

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

async function click(checkbox: HTMLElement): Promise<void> {
  await act(async () => {
    fireEvent.click(checkbox);
  });
}

describe('OptionalMailsSetting', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsLoggedIn = true;
  });

  it('names every optional and every mandatory kind of e-mail', () => {
    expect(OPTIONAL_MAILS_LABEL).toBe(
      'Optional e-mails (newsletters, marketing, announcements, community invitations)',
    );
    expect(MANDATORY_MAILS_NOTE).toBe(
      'E-mails about your transactions and payouts, KYC and compliance, login and security, and legally required notices are always sent.',
    );
    expect(LOAD_ERROR).toBe('Your e-mail setting could not be loaded.');
    expect(SAVE_ERROR).toBe('Your e-mail setting could not be saved.');
  });

  it('waits for the session and shows the title, a spinner, the note and an empty live region', () => {
    mockIsLoggedIn = false;

    render(<OptionalMailsSetting />);

    expect(mockGetMailPreference).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'T:E-mails' })).toBeInTheDocument();
    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeEmptyDOMElement();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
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
  });

  it('keeps the checkbox focusable while saving, marks it busy and ignores further clicks', async () => {
    const save = deferred<{ optionalMails: boolean }>();
    mockSetMailPreference.mockReturnValue(save.promise);
    const checkbox = await renderLoaded(false);
    checkbox.focus();

    fireEvent.click(checkbox);

    expect(mockSetMailPreference).toHaveBeenCalledWith(true);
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
  });

  it('shows what the API stored, not what was clicked', async () => {
    mockSetMailPreference.mockResolvedValue({ optionalMails: false });
    const checkbox = await renderLoaded(false);

    await click(checkbox);

    expect(mockSetMailPreference).toHaveBeenCalledWith(true);
    expect(checkbox).toHaveProperty('checked', false);
  });

  it('turns optional e-mails off', async () => {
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
    expect(checkbox).toHaveProperty('checked', false);
    expect(checkbox).toHaveAttribute('aria-busy', 'false');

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
  ])('shows the translated save error for a rejection with %s', async (_case, rejection) => {
    mockSetMailPreference.mockRejectedValue(rejection);
    const checkbox = await renderLoaded(true);

    await click(checkbox);

    expect(screen.getByRole('alert')).toHaveTextContent(`T:${SAVE_ERROR}`);
    expect(checkbox).toHaveProperty('checked', true);
  });

  it('announces a read error instead of the switch', async () => {
    mockGetMailPreference.mockRejectedValue(new Error('Unauthorized'));

    render(<OptionalMailsSetting />);

    expect(await screen.findByText('Unauthorized')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Unauthorized');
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

    expect(await screen.findByText(`T:${LOAD_ERROR}`)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(`T:${LOAD_ERROR}`);
    expect(screen.queryByText('loading')).not.toBeInTheDocument();
  });

  it.each([
    [
      'de',
      de,
      {
        'E-mails': 'E-Mails',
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
        'E-mails': 'E-mails',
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
        'E-mails': 'E-mail',
        [OPTIONAL_MAILS_LABEL]: 'E-mail facoltative (newsletter, marketing, annunci, inviti della community)',
        [MANDATORY_MAILS_NOTE]:
          'Le e-mail sulle tue transazioni e sui pagamenti, su KYC e compliance, su login e sicurezza e le comunicazioni previste dalla legge vengono sempre inviate.',
        [LOAD_ERROR]: 'Non è stato possibile caricare la tua impostazione e-mail.',
        [SAVE_ERROR]: 'Non è stato possibile salvare la tua impostazione e-mail.',
      },
    ],
  ])('has its texts in %s', (_lang, translations, expected: Record<string, string>) => {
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
