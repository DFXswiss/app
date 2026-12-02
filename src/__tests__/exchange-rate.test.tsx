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

function renderRate(overrides: Record<string, unknown> = {}) {
  return render(
    <ExchangeRate
      exchangeRate={50000}
      rate={49000}
      fees={{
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
      } as any}
      feeCurrency={fiat}
      from={fiat}
      to={bitcoin}
      steps={[]}
      amountIn={100}
      amountOut={0.00204081}
      type={TransactionType.BUY}
      walletDesign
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

  it('is collapsed by default, leads with the quoted total and expands through native details', () => {
    renderRate();

    const details = document.querySelector('details.dfx-wallet-rate-details') as HTMLDetailsElement;
    const summary = within(details).getByText('Details').closest('summary') as HTMLElement;
    expect(details).not.toHaveAttribute('open');

    const summaryMetrics = summary.querySelectorAll('.dfx-wallet-rate-metric');
    expect(summaryMetrics[0]).toHaveTextContent('Total fee9.99 EUR');
    expect(summaryMetrics[1]).toHaveTextContent('Exchange rate49000 EUR/BTC');
    expect(within(summary).getByTestId('rate-chevron-icon')).toHaveAttribute('data-icon', 'expand-more');
    expect(within(summary).getByTestId('rate-chevron-icon')).toHaveAttribute('data-size', 'lg');

    fireEvent.click(summary);
    expect(details).toHaveAttribute('open');
  });

  it('orders grouped quoted fees before quote details and prefers the authoritative bank subtotal', () => {
    renderRate();

    const details = document.querySelector('details.dfx-wallet-rate-details') as HTMLDetailsElement;
    const disclosure = within(details);
    const feeBreakdown = details.querySelector('.dfx-wallet-rate-fees') as HTMLElement;
    const quoteBlock = details.querySelector('.dfx-wallet-rate-quote-block') as HTMLElement;
    const layerTwoHint = disclosure.getByText(
      'Use Lightning as a Layer 2 solution to benefit from lower transaction fees',
    );

    expect(feeLabels(feeBreakdown)).toEqual([
      'DFX fee',
      'Platform fee',
      'Bank fee',
      'Network fee',
      'Total fee',
    ]);
    expect(disclosure.getByText('DFX fee').nextElementSibling).toHaveTextContent('1 EUR (1.00%)');
    expect(disclosure.getByText('Platform fee').nextElementSibling).toHaveTextContent('0 EUR');
    expect(disclosure.getByText('Bank fee').nextElementSibling).toHaveTextContent('4.5 EUR');
    expect(disclosure.getByText('Network fee').nextElementSibling).toHaveTextContent('0.75 EUR');
    expect(disclosure.queryByText('Bank fee (fixed)')).not.toBeInTheDocument();
    expect(disclosure.queryByText('Bank fee (percent)')).not.toBeInTheDocument();
    expect(disclosure.queryByText('Network start fee')).not.toBeInTheDocument();
    expect(disclosure.getAllByText('9.99 EUR')).toHaveLength(2);
    expect(feeBreakdown.nextElementSibling).toBe(quoteBlock);
    expect(quoteBlock.nextElementSibling).toBe(layerTwoHint);
    expect(layerTwoHint.nextElementSibling).toBe(disclosure.getByTestId('rate-info'));
    expect(details).not.toHaveTextContent('The output amount is computed');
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

    const fallbackDisclosure = within(
      document.querySelector('details.dfx-wallet-rate-details') as HTMLDetailsElement,
    );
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

  it('uses the actual Sell amount units, exact fee order, and preserves zero and small crypto quote values', () => {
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
    expect(disclosure.getByText('You spend').nextElementSibling).toHaveTextContent('0.00000001 BTC');
    expect(disclosure.getByText('You get about').nextElementSibling).toHaveTextContent('0 EUR');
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
    expect(feeLabels(feeBreakdown)).toEqual([
      'DFX fee',
      'Platform fee',
      'Network fee',
      'Total fee',
    ]);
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

  it('keeps the fee disclosure discoverable without a quote only in standalone wallet design', () => {
    const { rerender } = render(<UnavailableFeeDisclosure />);

    const details = document.querySelector('details.dfx-wallet-rate-details') as HTMLDetailsElement;
    const summary = within(details).getByText('Details').closest('summary') as HTMLElement;
    expect(details.closest('.dfx-wallet-rate-card')).toHaveClass('dfx-wallet-rate-card-inline');
    expect(summary.querySelectorAll('.dfx-wallet-rate-metric')[0]).toHaveTextContent('Total fee—');
    expect(summary.querySelectorAll('.dfx-wallet-rate-metric')).toHaveLength(1);
    expect(summary).not.toHaveTextContent('Exchange rate');
    expect(details).not.toHaveAttribute('open');

    fireEvent.click(summary);
    expect(details).toHaveAttribute('open');
    expect(details).toHaveTextContent('Fees are shown as soon as an offer is available.');

    mockWalletDesign = false;
    rerender(<UnavailableFeeDisclosure />);
    expect(document.querySelector('details.dfx-wallet-rate-details')).not.toBeInTheDocument();
  });
});
