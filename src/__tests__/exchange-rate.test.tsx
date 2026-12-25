import { fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';

let mockWalletDesign = true;

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum' },
  TransactionType: { BUY: 'Buy', SELL: 'Sell', SWAP: 'Swap' },
  Utils: {
    formatAmount: (value: number) => String(value),
    formatAmountCrypto: (value: number) => String(value),
  },
  useFiat: () => ({ toSymbol: (fiat: { name: string }) => ` ${fiat.name}` }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  DfxIcon: ({ icon, size }: { icon: string; size: string }) => (
    <svg data-testid="rate-chevron-icon" data-icon={icon} data-size={size} />
  ),
  IconColor: { GRAY: 'gray' },
  IconSize: { LG: 'lg' },
  IconVariant: { EXPAND_MORE: 'expand-more' },
  StyledCollapsible: ({ label, title, children }: any) => (
    <div data-testid="legacy-rate">
      {label} {title}
      {children}
    </div>
  ),
  StyledInfoText: ({ children }: any) => <div data-testid="rate-info">{children}</div>,
  StyledVerticalStack: ({ children }: any) => <div>{children}</div>,
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_scope: string, value: string, interpolation?: Record<string, string | number>) =>
      Object.entries(interpolation ?? {}).reduce(
        (text, [key, replacement]) => text.split(`{{${key}}}`).join(String(replacement)),
        value,
      ),
  }),
}));

jest.mock('../contexts/wallet-design.context', () => ({
  useWalletDesign: () => mockWalletDesign,
}));

import { TransactionType } from '@dfx.swiss/react';
import { ExchangeRate, UnavailableFeeDisclosure } from '../components/exchange-rate';

const fiat = { name: 'EUR' } as any;
const bitcoin = { name: 'BTC', blockchain: 'Bitcoin' } as any;
const ethereum = { name: 'ETH', blockchain: 'Ethereum' } as any;
const solana = { name: 'SOL', blockchain: 'Solana' } as any;

function renderRate(overrides: Record<string, unknown> = {}, includeWalletDesign = true) {
  return render(
    <ExchangeRate
      exchangeRate={50000}
      rate={49000}
      fees={
        {
          // Deliberately differs from the components: the UI must trust the quoted subtotals.
          total: 9.99,
          dfx: 1,
          rate: 0.01,
          min: 0,
          bank: 4.5,
          bankFixed: 1,
          bankVariable: 0.25,
          network: 0.75,
          networkStart: 0,
          platform: 0,
        } as any
      }
      feeCurrency={fiat}
      from={fiat}
      to={bitcoin}
      steps={[]}
      amountIn={100}
      amountOut={0.00204081}
      type={TransactionType.BUY}
      {...(includeWalletDesign ? { walletDesign: true } : {})}
      {...overrides}
    />,
  );
}

function feeLabels(container: ParentNode): Array<string | null> {
  return Array.from(container.querySelectorAll('.dfx-wallet-rate-fee-label')).map((label) => label.textContent);
}

describe('ExchangeRate standalone disclosure', () => {
  beforeEach(() => {
    mockWalletDesign = true;
  });

  it('is collapsed by default, leads with the exchange rate and expands through native details', () => {
    renderRate();

    const details = document.querySelector('details.dfx-wallet-rate-details') as HTMLDetailsElement;
    const summary = within(details).getByText('Details').closest('summary') as HTMLElement;
    expect(details).not.toHaveAttribute('open');

    const summaryMetrics = summary.querySelectorAll('.dfx-wallet-rate-metric');
    expect(summaryMetrics).toHaveLength(1);
    expect(summaryMetrics[0]).toHaveTextContent('Exchange rate49000 EUR/BTC');
    expect(summary).not.toHaveTextContent('Total fee');
    expect(within(summary).getByTestId('rate-chevron-icon')).toHaveAttribute('data-icon', 'expand-more');
    expect(within(summary).getByTestId('rate-chevron-icon')).toHaveAttribute('data-size', 'lg');

    fireEvent.click(summary);
    expect(details).toHaveAttribute('open');
  });

  it('orders grouped quoted fees immediately before the existing notices and omits duplicate quote details', () => {
    renderRate({ steps: [{ source: 'Kraken', from: 'EUR', to: 'BTC', price: 50000 }] });

    const details = document.querySelector('details.dfx-wallet-rate-details') as HTMLDetailsElement;
    const disclosure = within(details);
    const feeBreakdown = details.querySelector('.dfx-wallet-rate-fees') as HTMLElement;
    const layerTwoHint = disclosure.getByText(
      'Use Lightning as a Layer 2 solution to benefit from lower transaction fees',
    );
    const disclaimer = disclosure.getByText(
      'This exchange rate is not guaranteed. The effective rate will be determined once the transactions have been received by DFX and the crypto assets can be delivered.',
    );

    expect(feeLabels(feeBreakdown)).toEqual(['DFX fee', 'Platform fee', 'Bank fee', 'Network fee', 'Total fee']);
    expect(disclosure.getByText('DFX fee').nextElementSibling).toHaveTextContent('1 EUR (1.00%)');
    expect(disclosure.getByText('Platform fee').nextElementSibling).toHaveTextContent('0 EUR');
    expect(disclosure.getByText('Bank fee').nextElementSibling).toHaveTextContent('4.5 EUR');
    expect(disclosure.getByText('Network fee').nextElementSibling).toHaveTextContent('0.75 EUR');
    expect(disclosure.queryByText('Bank fee (fixed)')).not.toBeInTheDocument();
    expect(disclosure.queryByText('Bank fee (percent)')).not.toBeInTheDocument();
    expect(disclosure.queryByText('Network start fee')).not.toBeInTheDocument();
    expect(disclosure.getAllByText('9.99 EUR')).toHaveLength(1);
    expect(feeBreakdown.nextElementSibling).toBe(layerTwoHint);
    expect(layerTwoHint.nextElementSibling).toBe(disclaimer);
    expect(details.querySelector('.dfx-wallet-rate-quote-block')).not.toBeInTheDocument();
    expect(disclosure.queryByText('You spend')).not.toBeInTheDocument();
    expect(disclosure.queryByText('You get about')).not.toBeInTheDocument();
    expect(disclosure.queryByText('Base rate')).not.toBeInTheDocument();
    expect(details).not.toHaveTextContent('EUR to BTC at 50000 EUR/BTC on Kraken');
    expect(details).not.toHaveTextContent('The output amount is computed');
  });

  it('names the minimum of the DFX fee', () => {
    renderRate({
      fees: { total: 3, dfx: 2.5, rate: 0.01, min: 2.5, bank: 0, network: 0.5, networkStart: 0, platform: 0 },
    });
    const details = within(document.querySelector('details.dfx-wallet-rate-details') as HTMLDetailsElement);
    expect(details.getByText('DFX fee').nextElementSibling).toHaveTextContent('2.5 EUR (1.00%, min. 2.5 EUR)');
  });

  it.each([
    ['both bank components', { bankFixed: 0.1, bankVariable: 0.2 }, '0.3 EUR'],
    ['only the fixed bank component', { bankFixed: 0.1 }, '0.1 EUR'],
    ['only the percentage bank component', { bankVariable: 0.2 }, '0.2 EUR'],
  ])('falls back to the precision-safe sum of %s', (_case, bankComponents, expectedBankFee) => {
    renderRate({
      fees: {
        total: 0.6,
        dfx: 0,
        rate: 0,
        min: 0,
        ...bankComponents,
        network: 0.1,
        networkStart: 0.2,
      },
    });

    const fallbackDisclosure = within(document.querySelector('details.dfx-wallet-rate-details') as HTMLDetailsElement);
    expect(fallbackDisclosure.getByText('Bank fee').nextElementSibling).toHaveTextContent(expectedBankFee);
    expect(fallbackDisclosure.getByText('Network fee').nextElementSibling).toHaveTextContent('0.3 EUR');
    expect(fallbackDisclosure.queryByText('Bank fee (fixed)')).not.toBeInTheDocument();
    expect(fallbackDisclosure.queryByText('Bank fee (percent)')).not.toBeInTheDocument();
    expect(fallbackDisclosure.queryByText('Network start fee')).not.toBeInTheDocument();
    expect(feeLabels(document.querySelector('.dfx-wallet-rate-fees') as HTMLElement)).toEqual([
      'DFX fee',
      'Bank fee',
      'Network fee',
      'Total fee',
    ]);
  });

  it('keeps the exact Sell fee order and preserves zero fee values without repeating quote amounts', () => {
    renderRate({
      type: TransactionType.SELL,
      amountIn: 1e-8,
      amountOut: 0,
      fees: {
        total: 0,
        dfx: 0,
        rate: 0,
        min: 0,
        bank: 0,
        bankFixed: 2,
        bankVariable: 3,
        network: 0,
      },
    });

    const details = document.querySelector('details.dfx-wallet-rate-details') as HTMLDetailsElement;
    const disclosure = within(details);
    expect(disclosure.queryByText('You spend')).not.toBeInTheDocument();
    expect(disclosure.queryByText('You get about')).not.toBeInTheDocument();
    expect(disclosure.getByText('Bank fee').nextElementSibling).toHaveTextContent('0 EUR');
    expect(disclosure.getByText('Network fee').nextElementSibling).toHaveTextContent('0 EUR');
    expect(feeLabels(details.querySelector('.dfx-wallet-rate-fees') as HTMLElement)).toEqual([
      'DFX fee',
      'Bank fee',
      'Network fee',
      'Total fee',
    ]);
  });

  it('omits the standalone bank row when neither a subtotal nor components are quoted', () => {
    renderRate({
      fees: {
        total: 0,
        dfx: 0,
        rate: 0,
        min: 0,
        network: 0,
      },
    });

    const feeBreakdown = document.querySelector('.dfx-wallet-rate-fees') as HTMLElement;
    expect(within(feeBreakdown).queryByText('Bank fee')).not.toBeInTheDocument();
    expect(feeLabels(feeBreakdown)).toEqual(['DFX fee', 'Network fee', 'Total fee']);
  });

  it('omits bank rows from the exact Swap fee order even when bank fields are populated', () => {
    renderRate({ type: TransactionType.SWAP });

    const feeBreakdown = document.querySelector('.dfx-wallet-rate-fees') as HTMLElement;
    expect(feeLabels(feeBreakdown)).toEqual(['DFX fee', 'Platform fee', 'Network fee', 'Total fee']);
    expect(within(feeBreakdown).getByText('Network fee').nextElementSibling).toHaveTextContent('0.75 EUR');
    expect(within(feeBreakdown).queryByText('Bank fee')).not.toBeInTheDocument();
  });

  it('keeps the legacy formula and collapsible semantics outside standalone wallet design', () => {
    renderRate({
      walletDesign: false,
      fees: {
        total: 9.99,
        dfx: 1,
        rate: 0.01,
        min: 0,
        bank: 1.25,
        bankFixed: 1,
        bankVariable: 0.25,
        network: 0.75,
        networkStart: 0.2,
        platform: 0,
      },
    });

    expect(document.querySelector('details.dfx-wallet-rate-details')).not.toBeInTheDocument();
    const legacy = screen.getByTestId('legacy-rate');
    expect(legacy).toHaveTextContent('The output amount is computed');
    expect(within(legacy).getByText('Bank fee (fixed)').nextElementSibling).toHaveTextContent('1 EUR');
    expect(within(legacy).getByText('Bank fee (percent)').nextElementSibling).toHaveTextContent('0.25 EUR');
    expect(within(legacy).getByText('Network start fee').nextElementSibling).toHaveTextContent('0.2 EUR');
  });

  it('uses the legacy default with crypto fee units, precision steps and the Sell formula', () => {
    renderRate(
      {
        exchangeRate: 2,
        rate: Number.MAX_VALUE,
        feeCurrency: bitcoin,
        from: bitcoin,
        to: fiat,
        type: TransactionType.SELL,
        steps: [{ source: 'Kraken', from: 'BTC', to: 'EUR', price: 50000 }],
        fees: {
          total: 4,
          dfx: 1,
          rate: 0.01,
          min: 0.5,
          bank: 2,
          network: 1,
          platform: 0.25,
        },
      },
      false,
    );

    const legacy = screen.getByTestId('legacy-rate');
    expect(legacy).toHaveTextContent('∞ BTC/EUR');
    expect(within(legacy).getByText('DFX fee').nextElementSibling).toHaveTextContent('1 BTC (1.00%, min. 0.5 BTC)');
    expect(within(legacy).getByText('Platform fee').nextElementSibling).toHaveTextContent('0.25 BTC');
    expect(within(legacy).getByText('Bank fee').nextElementSibling).toHaveTextContent('2 BTC');
    expect(legacy).toHaveTextContent('BTC to EUR at 50000 BTC/EUR on Kraken');
    expect(legacy).toHaveTextContent('The output amount is computed as the input amount times the base rate');
    expect(legacy).not.toHaveTextContent('Layer 2 solution');
  });

  it('formats a finite effective and base rate in the legacy crypto-source disclosure', () => {
    renderRate(
      {
        exchangeRate: 50123.456,
        rate: 49876.543,
        from: bitcoin,
        to: fiat,
      },
      false,
    );

    const legacy = screen.getByTestId('legacy-rate');
    expect(legacy).toHaveTextContent('Exchange rate 49876.543 BTC/EUR');
    expect(within(legacy).getByText('Base rate').nextElementSibling).toHaveTextContent('50123.456 BTC/EUR');
  });

  it('uses the Swap legacy formula and the Ethereum layer-two hint', () => {
    renderRate({ walletDesign: false, type: TransactionType.SWAP, to: ethereum });

    const legacy = screen.getByTestId('legacy-rate');
    expect(legacy).toHaveTextContent('The output amount is computed as the input amount minus the DFX fee');
    expect(legacy).toHaveTextContent('Use Arbitrum / Optimism as a Layer 2 solution');
    expect(within(legacy).queryByText('Bank fee')).not.toBeInTheDocument();
  });

  it('omits standalone quote details and leaves only the disclaimer when a layer-two hint does not apply', () => {
    renderRate({
      to: solana,
      steps: [{ source: 'Jupiter', from: 'EUR', to: 'SOL', price: 120 }],
    });

    const details = document.querySelector('details.dfx-wallet-rate-details') as HTMLDetailsElement;
    const feeBreakdown = details.querySelector('.dfx-wallet-rate-fees') as HTMLElement;
    const disclaimer = within(details).getByText(
      'This exchange rate is not guaranteed. The effective rate will be determined once the transactions have been received by DFX and the crypto assets can be delivered.',
    );
    expect(details).not.toHaveTextContent('EUR to SOL at 120 EUR/SOL on Jupiter');
    expect(within(details).queryByText('Base rate')).not.toBeInTheDocument();
    expect(details).not.toHaveTextContent('Layer 2 solution');
    expect(feeBreakdown.nextElementSibling).toBe(disclaimer);
  });

  it('keeps the fee disclosure discoverable without a quote only in standalone wallet design', () => {
    const { rerender } = render(<UnavailableFeeDisclosure />);

    const details = document.querySelector('details.dfx-wallet-rate-details') as HTMLDetailsElement;
    const summary = within(details).getByText('Details').closest('summary') as HTMLElement;
    expect(details.closest('.dfx-wallet-rate-card')).toHaveClass('dfx-wallet-rate-card-inline');
    expect(summary.querySelectorAll('.dfx-wallet-rate-metric')[0]).toHaveTextContent('Exchange rate—');
    expect(summary.querySelectorAll('.dfx-wallet-rate-metric')).toHaveLength(1);
    expect(summary).not.toHaveTextContent('Total fee');
    expect(details).not.toHaveAttribute('open');

    fireEvent.click(summary);
    expect(details).toHaveAttribute('open');
    expect(details).toHaveTextContent('Fees are shown as soon as an offer is available.');

    mockWalletDesign = false;
    rerender(<UnavailableFeeDisclosure />);
    expect(document.querySelector('details.dfx-wallet-rate-details')).not.toBeInTheDocument();
  });
});
