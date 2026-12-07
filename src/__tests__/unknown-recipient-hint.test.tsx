// The invoice and sticker screens name a recipient DFX does not know. That name is what the visitor
// typed or what a shared link put into the address bar, so it must render as text: a tag in it must
// not become a link, bold text or any other markup of the hint around it.

const mockGetPaymentRecipient = jest.fn();
jest.mock('@dfx.swiss/react', () => ({
  Utils: { createRules: (rules: unknown) => rules },
  Validations: { Required: {} },
  usePaymentRoutes: () => ({ getPaymentRecipient: mockGetPaymentRecipient, getPaymentStickers: jest.fn() }),
}));
jest.mock('@dfx.swiss/react-components', () => ({
  DfxIcon: () => null,
  IconColor: { BLUE: 'blue' },
  IconSize: { MD: 'md' },
  IconVariant: { CHECK: 'check' },
  Form: ({ children }: { children: React.ReactNode }) => <form>{children}</form>,
  StyledButton: () => null,
  StyledButtonColor: { STURDY_WHITE: 'white' },
  StyledButtonWidth: { FULL: 'full' },
  StyledDropdown: () => null,
  StyledInput: () => null,
  StyledLink: ({ label, url }: { label: string; url: string }) => <a href={url}>{label}</a>,
  StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string) => key,
    translateError: (key: string) => key,
    language: undefined,
    availableStickerLanguages: [],
  }),
}));
jest.mock('src/config/api', () => ({ Api: { url: 'https://api.example.com', version: 'v1' } }));
jest.mock('src/contexts/layout.context', () => ({ useLayoutContext: () => ({ rootRef: { current: null } }) }));
jest.mock('src/components/error-hint', () => ({ ErrorHint: () => null }));
jest.mock('src/components/payment/qr-code', () => ({ QrBasic: () => null }));
jest.mock('src/hooks/debounce.hook', () => ({ __esModule: true, default: (value: unknown) => value }));
jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));

import { render, screen } from '@testing-library/react';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import InvoiceScreen from 'src/screens/invoice.screen';
import StickersScreen from 'src/screens/stickers.screen';

const PUBLIC_URL = process.env.REACT_APP_PUBLIC_URL;

beforeAll(() => {
  process.env.REACT_APP_PUBLIC_URL = 'https://app.example.com';
  // The app's own settings (src/translations/index.ts): values are not HTML-escaped by i18next, and
  // namespaces are separated by '>'.
  return i18n
    .use(initReactI18next)
    .init({ lng: 'en', resources: {}, interpolation: { escapeValue: false }, nsSeparator: '>' });
});

afterAll(() => {
  process.env.REACT_APP_PUBLIC_URL = PUBLIC_URL;
});

const MARKUP = '<link>Pay here</link> <strong>now</strong> & <i>x</i>';

describe.each([
  ['invoice', <InvoiceScreen key="invoice" />, 'recipient'],
  ['stickers', <StickersScreen key="stickers" />, 'route'],
])('%s screen: unknown recipient', (_name, element, param) => {
  beforeEach(() => {
    mockGetPaymentRecipient.mockReset();
    mockGetPaymentRecipient.mockRejectedValue(new Error('not found'));
  });

  function renderWith(recipient: string): void {
    render(<MemoryRouter initialEntries={[`/?${param}=${encodeURIComponent(recipient)}`]}>{element}</MemoryRouter>);
  }

  it('renders a recipient that carries markup as text', async () => {
    renderWith(MARKUP);

    const strong = await screen.findByText(MARKUP);
    expect(strong.tagName).toBe('STRONG');
    // The only link is the support link of the hint itself.
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.getByRole('link')).toHaveTextContent('app.dfx.swiss/support');
    expect(screen.queryByText('Pay here')).not.toBeInTheDocument();
  });

  // i18next placeholders and nesting in the name must not be resolved: the name is shown as typed.
  it.each(['{{supportLink}}', '{{recipient}}', '$t(general/errors.invoice)', '$t(supportLink)'])(
    'renders a recipient named %j verbatim',
    async (recipient) => {
      renderWith(recipient);

      const strong = await screen.findByText(recipient);
      expect(strong.tagName).toBe('STRONG');
      expect(screen.getAllByRole('link')).toHaveLength(1);
    },
  );

  it('still names a plain recipient', async () => {
    renderWith(`Jane & O'Brien / "Söhne"`);

    expect(await screen.findByText(`Jane & O'Brien / "Söhne"`)).toBeInTheDocument();
  });
});
