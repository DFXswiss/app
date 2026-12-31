// The FAQ below the form of the tax self-certification: closed by default, opened by its question, and the list of the
// states that receive data, which follows the country list of the API in the language of the app.

jest.mock('@dfx.swiss/react-components', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  return {
    StyledVerticalStack: ({ children }: any) => React.createElement('div', null, children),
    // as the real one: the header opens and closes the content, which is not rendered while it is closed
    StyledCollapsible: ({ titleContent, children }: any) => {
      const [isExpanded, setIsExpanded] = React.useState(false);
      return React.createElement(
        'div',
        null,
        React.createElement('div', { onClick: () => setIsExpanded((e: boolean) => !e) }, titleContent),
        isExpanded && React.createElement('div', null, children),
      );
    },
  };
});

const mockSettings: {
  countries: object[];
  language?: { symbol: string };
  translate: (ns: string, key: string) => string;
} = { countries: [], translate: (_namespace, key) => key };
jest.mock('../contexts/settings.context', () => ({ useSettingsContext: () => mockSettings }));

import { fireEvent, render, screen } from '@testing-library/react';
import { KycTaxResidenceFaq, TaxResidenceFaqs } from '../components/kyc-tax-residence-faq';
import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import it_ from '../translations/languages/it.json';

const country = (id: number, symbol: string, name: string, carf: object = {}) => ({ id, symbol, name, ...carf });
const both = { carfEnable: true, carfReciprocal: true };

const COUNTRIES = [
  country(1, 'NO', 'Norway', both),
  country(2, 'AT', 'Austria', both),
  // takes part and receives nothing, is no CARF state, has no setting, and comes from an API without the settings
  country(3, 'KY', 'Cayman Islands', { carfEnable: true, carfReciprocal: false }),
  country(4, 'US', 'United States', { carfEnable: false, carfReciprocal: true }),
  country(5, 'BR', 'Brazil', { carfEnable: null, carfReciprocal: null }),
  country(6, 'CH', 'Switzerland'),
  country(7, 'LI', 'Liechtenstein', both),
];

const STATEMENT =
  'The automatic transmission of transaction data concerns only customers who are liable to tax in one of the following states:';
const STATES_QUESTION = 'Which states receive transaction data?';
const catalogs = { DE: de, FR: fr, IT: it_ } as unknown as Record<string, Record<string, Record<string, string>>>;

const states = () => screen.getAllByRole('listitem').map((item) => item.textContent);

beforeEach(() => {
  mockSettings.countries = COUNTRIES;
  mockSettings.language = { symbol: 'EN' };
});

it('shows only the questions until one is clicked, and closes it again', () => {
  render(<KycTaxResidenceFaq />);

  expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(
    TaxResidenceFaqs.map(({ question }) => question),
  );
  for (const { question, answer } of TaxResidenceFaqs) {
    for (const text of answer) expect(screen.queryByText(text)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: question }));
    for (const text of answer) expect(screen.getByText(text)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: question }));
    for (const text of answer) expect(screen.queryByText(text)).not.toBeInTheDocument();
  }
});

it('lists right after the statement only the states with both settings, sorted', () => {
  render(<KycTaxResidenceFaq />);
  fireEvent.click(screen.getByRole('button', { name: STATES_QUESTION }));

  expect(states()).toEqual(['Austria', 'Liechtenstein', 'Norway']);
  expect(screen.getByText(STATEMENT).nextElementSibling).toBe(screen.getByRole('list'));
});

it('names the states in the language of the app, and in English without a language', () => {
  mockSettings.language = { symbol: 'DE' };
  const { rerender } = render(<KycTaxResidenceFaq />);
  fireEvent.click(screen.getByRole('button', { name: STATES_QUESTION }));
  expect(states()).toEqual(['Liechtenstein', 'Norwegen', 'Österreich']);

  mockSettings.language = undefined;
  rerender(<KycTaxResidenceFaq />);
  expect(states()).toEqual(['Austria', 'Liechtenstein', 'Norway']);
});

it.each([
  ['an API without the settings', [COUNTRIES[5]]],
  ['a list without a receiving state', COUNTRIES.slice(2, 6)],
  ['a list that is not loaded', []],
])('shows nothing for %s, so the statement never stands without its list', (_case, countries) => {
  mockSettings.countries = countries;
  const { container } = render(<KycTaxResidenceFaq />);
  expect(container).toBeEmptyDOMElement();
});

// The API asks new customers; an account from before its cut-off date is not asked before the deadline, and can open the
// step and read this FAQ all the same.
it('says that new customers are asked, never that everyone is', () => {
  const [reason, scope] = TaxResidenceFaqs[0].answer;
  const sentences = {
    EN: 'Since 1 January 2027, we have been asking new customers for it.',
    DE: 'Seit dem 1. Januar 2027 fragen wir neue Kundinnen und Kunden danach.',
    FR: 'Depuis le 1er janvier 2027, nous la demandons aux nouveaux clients.',
    IT: 'Dal 1° gennaio 2027 la chiediamo ai nuovi clienti.',
  };
  for (const [language, sentence] of Object.entries(sentences)) {
    const texts = [reason, scope].map((key) => (language === 'EN' ? key : catalogs[language]['screens/kyc'][key]));
    expect(texts[0]).toContain(sentence);
    expect(texts.join(' ')).not.toMatch(/everyone|all (their|our) customers|\ballen?\b|tout le monde|tous|tutti/i);
  }
});

it.each(Object.keys(catalogs))('has every text in the %s catalog', (language) => {
  const texts = catalogs[language]['screens/kyc'];
  const keys = [
    ...TaxResidenceFaqs.flatMap(({ question, answer }) => [question, ...answer]),
    'I have no tax residence',
    'The organisation has no tax residence',
    'This person has no tax residence',
  ];
  for (const key of keys) {
    expect(texts[key]).toBeTruthy();
    expect(texts[key]).not.toBe(key);
  }
});
