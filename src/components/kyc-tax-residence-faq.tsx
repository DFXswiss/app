import { StyledCollapsible, StyledVerticalStack } from '@dfx.swiss/react-components';
import { type JSX } from 'react';
import { useSettingsContext } from '../contexts/settings.context';
import { carfReceivingStates, countryLabel } from '../util/country.util';

interface TaxResidenceFaqEntry {
  question: string;
  answer: string[];
  // the list of the states that receive data stands after the paragraph with this index
  statesAfter?: number;
}

// The questions and answers; the keys are the English texts of the catalogs. The German texts are the ones Compliance
// approves (they are written first), the others are their translations.
export const TaxResidenceFaqs: TaxResidenceFaqEntry[] = [
  {
    question: 'Why does DFX ask for my tax residence?',
    answer: [
      'The automatic exchange of information on crypto-assets applies in Switzerland from 1 January 2027. Providers of crypto services such as DFX must therefore obtain a tax self-certification. Since 1 January 2027, we have been asking new customers for it.',
      'The question does not depend on the country in which you are liable to tax. On its own, it does not mean that your data is transmitted to another country.',
    ],
  },
  {
    question: 'What is a tax residence?',
    answer: [
      'Your tax residence is the country in which you are liable to tax as a resident under its law, for example because you live there or spend most of your time there. For most people it is the country they live in.',
      'What counts is your tax residence, not your nationality: if you hold an Austrian passport but are resident for tax purposes only in Switzerland, enter only Switzerland.',
      'You can be resident for tax purposes in several countries. In that case, enter all of them. An organisation is usually resident for tax purposes where it has its registered office or where it is actually managed.',
    ],
  },
  {
    question: 'What is a TIN and where do I find it?',
    answer: [
      'The TIN (tax identification number) is the number under which the tax authority of a country keeps your records. It has a different name in each country; in Germany, for example, it is the tax identification number (IdNr.).',
      'You usually find it on your tax assessment, in your tax return or in letters from your tax authority. The form only asks for a TIN where one is needed.',
    ],
  },
  {
    question: 'What happens with my data?',
    answer: [
      'DFX checks your information and keeps it for as long as the law requires.',
      'Only if you are liable to tax in one of the states that receive data from Switzerland does DFX report your information and a summary of your crypto transactions to the Swiss Federal Tax Administration (FTA) once a year. The FTA passes this data on to the tax authority of that state.',
    ],
  },
  {
    question: 'Which states receive transaction data?',
    answer: [
      'The automatic transmission of transaction data concerns only customers who are liable to tax in one of the following states:',
      'If you are not liable to tax in any of these states, your transaction data is not transmitted automatically. For a passive entity, the tax residences of its controlling persons count as well.',
      'If an organisation declares that it has no tax residence, the country in which it is actually managed or in which it has its address counts.',
      'The list shows the current status. It can change when Switzerland agrees the exchange with further states.',
    ],
    statesAfter: 0,
  },
  {
    question: 'What do I have to observe when I give this information?',
    answer: [
      'You must complete the self-certification truthfully and in full. Anyone who intentionally gives false information or does not report a change can be fined under Swiss law.',
      'If something changes, for example because you move to another country, inform DFX within 30 days and provide a new self-certification.',
    ],
  },
];

// The legal background of the tax self-certification as a FAQ below its form: every answer is closed until its question
// is clicked, as in the FAQ of the recommendation step (kyc.screen.tsx). The states that receive data come from the
// country list of the API. Without any (an API that does not send the settings), the FAQ is not shown at all: it never
// stands without the list its statement on the transmission refers to.
export function KycTaxResidenceFaq(): JSX.Element | null {
  const { translate, countries, language } = useSettingsContext();

  const states = carfReceivingStates(countries, language?.symbol);
  if (!states.length) return null;

  return (
    <StyledVerticalStack gap={2} full>
      <p className="text-base font-bold text-dfxBlue-800">{translate('screens/kyc', 'FAQ')}</p>
      {TaxResidenceFaqs.map(({ question, answer, statesAfter }) => (
        <StyledCollapsible
          key={question}
          full
          titleContent={
            // a button, so the question also opens with the keyboard: its click reaches the header that opens it
            <button type="button" className="w-full text-dfxBlue-800 font-semibold text-left">
              {translate('screens/kyc', question)}
            </button>
          }
        >
          <div className="flex flex-col gap-2 text-dfxGray-700 text-sm text-left">
            {answer.map((text, i) => (
              <div key={text}>
                <p>{translate('screens/kyc', text)}</p>
                {i === statesAfter && (
                  <ul className="list-disc ml-5 mt-2 columns-2">
                    {states.map((state) => (
                      <li key={state.id}>{countryLabel(state, language?.symbol)}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </StyledCollapsible>
      ))}
    </StyledVerticalStack>
  );
}
