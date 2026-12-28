jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string) => text,
    availableLanguages: [],
    language: undefined,
    changeLanguage: jest.fn(),
  }),
}));
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));

import { act, fireEvent, render, screen } from '@testing-library/react';
import { Suspense, use, useState, type JSX } from 'react';
import PasskeyBalanceChart from '../components/home/wallet/passkey-balance-chart';
import type { WalletPeriod } from '../components/home/wallet/passkey-chart';
import { useShownChoice } from '../components/home/wallet/passkey-glass/shown-choice';
import PasskeyPortfolioChart from '../components/home/wallet/passkey-portfolio-chart';
import type { WalletCurrency } from '../components/home/wallet/passkey-price';
import PasskeySettingsSheet from '../components/home/wallet/passkey-settings-sheet';
import { FeatureFlags } from '../config/feature-flags';

const none = jest.fn();

interface ControlProps {
  value: string;
  onChange: (value: string) => void;
}

function Buttons({ value, onChange }: ControlProps): JSX.Element {
  const [shown, choose] = useShownChoice(value, onChange);
  return (
    <>
      {['1W', '1M'].map((option) => (
        <button key={option} aria-pressed={shown === option} onClick={() => choose(option)}>
          {option}
        </button>
      ))}
    </>
  );
}

const period = { '1W': '1w', '1M': '1m' } as Record<string, WalletPeriod>;
const label = { '1w': '1W', '1m': '1M' } as Record<string, string>;

const controls: Record<string, { from: string; to: string; Control: (props: ControlProps) => JSX.Element }> = {
  'the hook': { from: '1W', to: '1M', Control: Buttons },
  'the chart of the balance': {
    from: '1W',
    to: '1M',
    Control: ({ value, onChange }) => (
      <PasskeyBalanceChart currency="CHF" period={period[value]} onPeriodChange={(next) => onChange(label[next])} />
    ),
  },
  'the chart of the portfolio': {
    from: '1W',
    to: '1M',
    Control: ({ value, onChange }) => (
      <PasskeyPortfolioChart currency="CHF" period={period[value]} onPeriodChange={(next) => onChange(label[next])} />
    ),
  },
  'the currency of the settings': {
    from: 'CHF',
    to: 'EUR',
    Control: ({ value, onChange }) => (
      <PasskeySettingsSheet
        busy={false}
        currency={value as WalletCurrency}
        onCurrencyChange={onChange}
        onWords={none}
        onImports={none}
        onRefresh={none}
        onStatus={none}
        onDiagnostics={none}
        onAnotherPasskey={none}
        onSignOut={none}
        onRevoke={none}
        onClose={none}
      />
    ),
  },
};

const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed');

describe('A choice whose value lives above its buttons', () => {
  it.each(Object.entries(controls))(
    'shows the new option at once while the page behind it still renders: %s',
    async (_name, { from, to, Control }) => {
      let ready: () => void = none;
      const pages: Record<string, Promise<void>> = {
        [from]: Promise.resolve(),
        [to]: new Promise((resolve) => (ready = resolve)),
      };
      // The page needs time for a new value, as the whole wallet does: it is not finished before `ready`.
      function Page({ value }: { value: string }): JSX.Element {
        use(pages[value]);
        return <p data-testid="page">{value}</p>;
      }
      function Wallet(): JSX.Element {
        const [value, setValue] = useState(from);
        return (
          <>
            <Control value={value} onChange={setValue} />
            <Suspense fallback={<p>Page held back the choice</p>}>
              <Page value={value} />
            </Suspense>
          </>
        );
      }
      await act(async () => {
        render(<Wallet />);
      });
      expect([pressed(from), pressed(to)]).toEqual(['true', 'false']);

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: to }));
      });
      expect([pressed(from), pressed(to)]).toEqual(['false', 'true']);
      expect(screen.getByTestId('page')).toBeVisible();
      expect(screen.getByTestId('page')).toHaveTextContent(from);

      await act(async () => ready());
      expect([pressed(from), pressed(to)]).toEqual(['false', 'true']);
      expect(screen.getByTestId('page')).toHaveTextContent(to);
    },
  );

  it('renders the page with the choice, as before, without the glass design', async () => {
    const glass = FeatureFlags.walletGlassDesign;
    FeatureFlags.walletGlassDesign = false;
    try {
      const drawing = new Promise<void>(none);
      const Page = ({ value }: { value: string }): JSX.Element => {
        if (value === '1M') use(drawing);
        return <p data-testid="page">{value}</p>;
      };
      const Wallet = (): JSX.Element => {
        const [value, setValue] = useState('1W');
        return (
          <>
            <Buttons value={value} onChange={setValue} />
            <Suspense fallback={<p>Drawn with the choice</p>}>
              <Page value={value} />
            </Suspense>
          </>
        );
      };
      render(<Wallet />);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '1M' }));
      });
      expect([pressed('1W'), pressed('1M')]).toEqual(['false', 'true']);
      expect(screen.getByText('Drawn with the choice')).toBeInTheDocument();
    } finally {
      FeatureFlags.walletGlassDesign = glass;
    }
  });

  it('returns to the kept option when the page does not take the new one', async () => {
    const onChange = jest.fn();
    render(<Buttons value="1W" onChange={onChange} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '1M' }));
    });
    expect(onChange).toHaveBeenCalledWith('1M');
    expect([pressed('1W'), pressed('1M')]).toEqual(['true', 'false']);
  });
});
