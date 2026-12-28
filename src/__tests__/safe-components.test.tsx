// The parts of the Safe screen: account selector, value chart, asset list, activity, and the forms to receive and to
// send. The display components of the package are replaced by plain elements; the form library, the SDK's types and the
// app's own helpers are the real ones.

const mockCopy = jest.fn();
const mockSetCompletionType = jest.fn();
const mockSafe: Record<string, unknown> = {};
let mockUser: { addresses: unknown[] } | undefined;

type MockChildren = { children?: React.ReactNode };
type MockChartProps = { series: { data: unknown[] }[]; options: { yaxis: { max: number } } };

jest.mock('copy-to-clipboard', () => ({
  __esModule: true,
  default: (...args: unknown[]) => mockCopy(...args),
}));
jest.mock('react-apexcharts', () => ({
  __esModule: true,
  default: ({ series, options }: MockChartProps) => (
    <div data-testid="chart" data-max={options.yaxis.max}>
      {JSON.stringify(series[0].data)}
    </div>
  ),
}));
jest.mock('@dfx.swiss/react', () => ({
  ...jest.requireActual('@dfx.swiss/react'),
  useUserContext: () => ({ user: mockUser }),
}));
jest.mock('@dfx.swiss/react-components', () => {
  const { createContext, useContext } = jest.requireActual('react');
  const { useController } = jest.requireActual('react-hook-form');
  const FormControl = createContext(undefined);

  function StyledDropdown({
    name,
    items,
    labelFunc,
    descriptionFunc,
  }: {
    name: string;
    items: unknown[];
    labelFunc: (item: unknown) => string;
    descriptionFunc: (item: unknown) => string;
  }) {
    const { field } = useController({ control: useContext(FormControl), name });
    return (
      <ul data-testid={name}>
        {items.map((item, index) => (
          <li key={index} aria-current={JSON.stringify(item) === JSON.stringify(field.value)}>
            <button onClick={() => field.onChange(item)}>{labelFunc(item)}</button>
            <span>{descriptionFunc(item)}</span>
          </li>
        ))}
      </ul>
    );
  }

  return {
    AlignContent: {},
    AssetIconSize: {},
    AssetIconVariant: { ZCHF: 'ZCHF' },
    IconColor: {},
    SpinnerSize: {},
    StyledButtonWidth: {},
    CopyButton: ({ onCopy }: { onCopy: () => void }) => <button onClick={onCopy}>copy</button>,
    DfxAssetIcon: ({ asset }: { asset: string }) => <i data-testid="icon">{asset}</i>,
    Form: ({ control, children }: MockChildren & { control: unknown }) => (
      <FormControl.Provider value={control}>{children}</FormControl.Provider>
    ),
    StyledButton: ({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) => (
      <button onClick={onClick} disabled={disabled}>
        {label}
      </button>
    ),
    StyledDataTable: ({ children }: MockChildren) => <div>{children}</div>,
    StyledDataTableExpandableRow: ({
      children,
      expansionContent,
    }: MockChildren & { expansionContent: JSX.Element }) => (
      <div>
        {children}
        {expansionContent}
      </div>
    ),
    StyledDataTableRow: ({ children }: MockChildren) => <div data-testid="row">{children}</div>,
    StyledDropdown,
    StyledInfoText: ({ children }: MockChildren) => <p>{children}</p>,
    StyledLoadingSpinner: () => <div data-testid="spinner" />,
    StyledVerticalStack: ({ children }: MockChildren) => <div>{children}</div>,
  };
});
jest.mock('src/components/order/asset-input', () => {
  const { useController } = jest.requireActual('react-hook-form');
  return {
    AssetInput: ({
      control,
      name,
      availableItems,
      assetRules,
      amountRules,
      balanceFunc,
      onMaxButtonClick,
      onAmountChange,
    }: {
      control: unknown;
      name: string;
      availableItems: { name: string }[];
      assetRules: unknown;
      amountRules: unknown;
      balanceFunc: (asset: { name: string }) => string;
      onMaxButtonClick?: (value: number) => void;
      onAmountChange?: () => void;
    }) => {
      const asset = useController({ control, name, rules: assetRules });
      const amount = useController({ control, name: name.replace('Asset', 'Amount'), rules: amountRules });
      return (
        <div>
          {availableItems.map((item) => (
            <button key={item.name} onClick={() => asset.field.onChange(item)}>
              {`${item.name} ${balanceFunc(item)}`.trim()}
            </button>
          ))}
          <input
            aria-label="amount"
            value={amount.field.value ?? ''}
            onChange={(e) => {
              amount.field.onChange(e.target.value);
              onAmountChange?.();
            }}
          />
          <button onClick={() => onMaxButtonClick?.(1.5)}>max</button>
        </div>
      );
    },
  };
});
jest.mock('src/components/payment/qr-code', () => ({
  QrBasic: ({ data }: { data: string }) => <div data-testid="qr">{data}</div>,
}));
jest.mock('src/contexts/layout.context', () => ({ useLayoutContext: () => ({ rootRef: { current: null } }) }));
jest.mock('src/contexts/order-ui.context', () => ({
  useOrderUIContext: () => ({ setCompletionType: mockSetCompletionType }),
}));
jest.mock('src/contexts/settings.context', () => {
  const settings = { locale: 'en', translate: (_namespace: string, value: string) => value, translateError: String };
  return { useSettingsContext: () => settings };
});
jest.mock('src/contexts/window.context', () => ({ useWindowContext: () => ({ width: 2000 }) }));
jest.mock('src/hooks/blockchain.hook', () => ({ useBlockchain: () => ({ toString: (b: string) => `chain ${b}` }) }));
jest.mock('src/contexts/safe.context', () => ({ useSafeForm: () => mockSafe }));

import type { JSX } from 'react';
import {
  CustodyAccessLevel,
  CustodyAccount,
  CustodyAssetBalance,
  CustodyHistoryEntry,
  CustodyOrderHistory,
  CustodyOrderHistoryStatus,
  CustodyOrderType,
} from '@dfx.swiss/react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { AccountSelector } from 'src/components/safe/account-selector';
import { PriceChart } from 'src/components/safe/chart';
import { Portfolio } from 'src/components/safe/portfolio';
import { ReceiveInterface } from 'src/components/safe/receive-interface';
import { SendInterface } from 'src/components/safe/send-interface';
import { TransactionHistory } from 'src/components/safe/transaction-history';
import { FiatCurrency, SafeOperationType } from 'src/dto/safe.dto';

const ZCHF = { id: 1, name: 'ZCHF', blockchain: 'Ethereum' };
const ADDRESS = '0x1111111111111111111111111111111111111111';
const DAY_MS = 24 * 60 * 60 * 1000;

describe('AccountSelector', () => {
  const own: CustodyAccount = {
    id: 1,
    title: 'Own',
    isLegacy: false,
    accessLevel: CustodyAccessLevel.WRITE,
    isOwner: true,
  };
  const shared: CustodyAccount = {
    id: 2,
    title: 'Shared',
    isLegacy: false,
    accessLevel: CustodyAccessLevel.READ,
    isOwner: false,
  };

  it('is not shown for a single account', () => {
    const { container } = render(<AccountSelector accounts={[own]} selected={own} onSelect={jest.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('marks an account without write access and hands over the chosen one', () => {
    const onSelect = jest.fn();
    render(<AccountSelector accounts={[own, shared]} selected={own} onSelect={onSelect} />);

    const [ownItem, sharedItem] = screen.getAllByRole('listitem');
    expect(ownItem).toHaveAttribute('aria-current', 'true');
    expect(within(ownItem).queryByText('View only')).not.toBeInTheDocument();
    expect(within(sharedItem).getByText('View only')).toBeInTheDocument();
    expect(onSelect).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Shared'));
    expect(onSelect).toHaveBeenCalledWith(shared);
  });
});

describe('PriceChart', () => {
  const at = (daysAgo: number): string => new Date(Date.now() - daysAgo * DAY_MS).toISOString();
  const history: CustodyHistoryEntry[] = [
    { date: at(20), value: { chf: 10, eur: 11, usd: 12 } },
    { date: at(5), value: { chf: 40, eur: 41, usd: 42 } },
    { date: at(0.1), value: { chf: 20, eur: 21, usd: 22 } },
  ];
  const values = (): number[] =>
    JSON.parse(screen.getByTestId('chart').textContent as string).map(([, value]: number[]) => value);

  it('shows a spinner while the history loads', () => {
    render(<PriceChart isLoading history={[]} currency={FiatCurrency.CHF} />);
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
  });

  it('draws the values of the currency and leaves room above the highest', () => {
    render(<PriceChart isLoading={false} history={history} currency={FiatCurrency.EUR} />);
    expect(values()).toEqual([11, 41, 21]);
    expect(screen.getByTestId('chart')).toHaveAttribute('data-max', '61.5');
  });

  it('keeps to the chosen time frame, with the value before it when only one is left', () => {
    render(<PriceChart isLoading={false} history={history} currency={FiatCurrency.CHF} />);

    fireEvent.click(screen.getByText('1W'));
    expect(values()).toEqual([40, 20]);
    fireEvent.click(screen.getByText('24h'));
    expect(values()).toEqual([40, 20]);
  });

  it('draws a history of one value alone', () => {
    render(<PriceChart isLoading={false} history={history.slice(2)} currency={FiatCurrency.CHF} />);
    expect(values()).toEqual([20]);
  });
});

describe('Portfolio', () => {
  const balance: CustodyAssetBalance = {
    asset: { name: 'ZCHF', description: 'Frankencoin' },
    balance: 5,
    value: { chf: 12.5, eur: 13.5, usd: 14.5 },
  };

  it('shows a spinner while the balances load', () => {
    render(<Portfolio isLoading portfolio={[balance]} currency={FiatCurrency.CHF} />);
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
    expect(screen.queryByText('Assets')).not.toBeInTheDocument();
  });

  it('shows nothing without a balance', () => {
    const { container } = render(<Portfolio isLoading={false} portfolio={[]} currency={FiatCurrency.CHF} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows each asset with its balance and its value in the currency', () => {
    render(<Portfolio isLoading={false} portfolio={[balance]} currency={FiatCurrency.EUR} />);
    expect(screen.getByText('Frankencoin')).toBeInTheDocument();
    expect(screen.getByText('5')).toBeInTheDocument();
    expect(screen.getByText('13.50 EUR')).toBeInTheDocument();
  });
});

describe('TransactionHistory', () => {
  function order(values: Partial<CustodyOrderHistory>): CustodyOrderHistory {
    return { type: CustodyOrderType.SWAP, status: CustodyOrderHistoryStatus.PROCESSING, ...values };
  }
  const created = '2026-12-01T12:00:00.000Z' as unknown as Date;
  const completedAt = '2026-12-03T12:00:00.000Z' as unknown as Date;
  const rows = (): string[] => screen.getAllByTestId('row').map((row) => row.textContent as string);

  it('shows a spinner while the orders load', () => {
    render(<TransactionHistory isLoading transactions={[]} />);
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
  });

  it('shows nothing without an order', () => {
    const { container } = render(<TransactionHistory isLoading={false} transactions={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows both sides, one side or neither', () => {
    render(
      <TransactionHistory
        isLoading={false}
        transactions={[
          order({ inputAmount: 5, inputAsset: 'ZCHF', outputAmount: 4, outputAsset: 'EUR' }),
          order({ inputAmount: 6, inputAsset: 'ZCHF' }),
          order({ outputAmount: 7, outputAsset: 'EUR' }),
          order({ inputAmount: 8 }),
        ]}
      />,
    );

    const [both, input, output, none] = rows();
    expect(both).toMatch(/4.* EUR → 5.* ZCHF$/);
    expect(input).toMatch(/6.* ZCHF$/);
    expect(input).not.toContain('→');
    expect(output).toMatch(/7.* EUR$/);
    expect(none).toBe('SwapProcessing-');
    expect(screen.getAllByTestId('icon').map((icon) => icon.textContent)).toEqual(['ZCHF', 'ZCHF', 'EUR']);
  });

  it('dates a completed order by its valuta, every other one by its creation', () => {
    const { COMPLETED, FAILED } = CustodyOrderHistoryStatus;
    render(
      <TransactionHistory
        isLoading={false}
        transactions={[
          order({ status: COMPLETED, created, completedAt }),
          order({ status: COMPLETED, created }),
          order({ status: FAILED, created, completedAt }),
        ]}
      />,
    );

    const [valuta, fallback, failed] = rows();
    expect(valuta).toContain('Completed · 03.12.2026');
    expect(fallback).toContain('Completed · 01.12.2026');
    expect(failed).toContain('Failed · 01.12.2026');
  });
});

describe('order forms', () => {
  const typeAmount = (value: string): void => {
    fireEvent.change(screen.getByLabelText('amount'), { target: { value } });
  };
  // the forms ask half a second after the last input
  const settle = async (): Promise<void> => {
    await act(async () => undefined);
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    await act(async () => undefined);
  };

  beforeEach(() => {
    jest.useFakeTimers();
    mockUser = undefined;
    Object.keys(mockSafe).forEach((key) => delete mockSafe[key]);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('ReceiveInterface', () => {
    const fetchReceiveInfo = jest.fn();
    const confirmReceive = jest.fn();
    const request = (paymentRequest?: string) => Promise.resolve({ paymentInfo: { paymentRequest } });

    beforeEach(() => {
      Object.assign(mockSafe, { receiveableAssets: [ZCHF], fetchReceiveInfo, confirmReceive });
    });

    async function fill(): Promise<void> {
      render(<ReceiveInterface />);
      fireEvent.click(screen.getByText('ZCHF'));
      typeAmount('5');
      await settle();
    }

    it('orders the deposit and shows the address to send to', async () => {
      fetchReceiveInfo.mockReturnValue(request(`ethereum:${ADDRESS}@1?value=5`));
      await fill();

      expect(fetchReceiveInfo).toHaveBeenCalledTimes(1);
      expect(fetchReceiveInfo).toHaveBeenCalledWith(
        expect.objectContaining({ sourceAsset: ZCHF, targetAsset: ZCHF, sourceAmount: '5', targetAmount: undefined }),
      );
      expect(screen.getByTestId('qr')).toHaveTextContent(ADDRESS);
      expect(screen.getByText('chain Ethereum')).toBeInTheDocument();
      fireEvent.click(screen.getByText('copy'));
      expect(mockCopy).toHaveBeenCalledWith(ADDRESS);

      fireEvent.click(screen.getByText('Next'));
      expect(mockSetCompletionType).toHaveBeenCalledWith(SafeOperationType.RECEIVE);
      expect(confirmReceive).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['names no payment request', () => request()],
      ['names a request that is no address', () => request('unknown')],
      ['fails without a message', () => Promise.reject({})],
    ])('shows no address when the order %s', async (_name, answer) => {
      fetchReceiveInfo.mockImplementation(answer);
      await fill();

      expect(fetchReceiveInfo).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('qr')).not.toBeInTheDocument();
    });

    it('orders nothing before an asset and an amount are given', async () => {
      mockSafe.receiveableAssets = undefined;
      render(<ReceiveInterface />);
      typeAmount('5');
      await settle();

      expect(fetchReceiveInfo).not.toHaveBeenCalled();
      expect(screen.getByText('Next')).toBeDisabled();
    });
  });

  describe('SendInterface', () => {
    const CONFIRM = 'Click here to confirm the withdrawal';
    const fetchSendInfo = jest.fn();
    const confirmSend = jest.fn();
    const target = { address: ADDRESS, blockchains: ['Ethereum'], isCustody: false };

    beforeEach(() => {
      mockUser = {
        addresses: [
          { address: '0xCustody', blockchains: ['Ethereum'], isCustody: true },
          { address: '0xBitcoin', blockchains: ['Bitcoin'], isCustody: false },
          target,
        ],
      };
      fetchSendInfo.mockResolvedValue({ paymentInfo: { amount: 5, sourceAsset: 'ZCHF' } });
      confirmSend.mockResolvedValue(true);
      Object.assign(mockSafe, {
        sendableAssets: [ZCHF],
        fetchSendInfo,
        confirmSend,
        portfolio: { balances: [{ asset: { name: 'ZCHF' }, balance: 9 }] },
        custodyBlockchains: ['Ethereum'],
      });
    });

    it('offers only own addresses on a chain of the Safe', async () => {
      render(<SendInterface />);
      await settle();

      expect(screen.getAllByRole('listitem')).toHaveLength(1);
      expect(screen.getByRole('listitem')).toHaveTextContent(`${ADDRESS}Ethereum`);
      expect(screen.getByRole('listitem')).toHaveAttribute('aria-current', 'true');
    });

    it('prices the withdrawal, shows it for a check and confirms it', async () => {
      render(<SendInterface />);
      typeAmount('5');
      await settle();

      expect(fetchSendInfo).toHaveBeenCalledWith({ asset: ZCHF, amount: '5', address: ADDRESS });
      expect(screen.getAllByTestId('row').map((row) => row.textContent)).toEqual(['5 ZCHF', ADDRESS, 'Ethereum']);

      fireEvent.click(screen.getByText(CONFIRM));
      await act(async () => undefined);
      expect(confirmSend).toHaveBeenCalledTimes(1);
      expect(mockSetCompletionType).toHaveBeenCalledWith(SafeOperationType.SEND);
      expect(screen.queryByTestId('row')).not.toBeInTheDocument();
    });

    it('takes the whole balance with max', async () => {
      render(<SendInterface />);
      fireEvent.click(screen.getByText('max'));
      await settle();
      expect(fetchSendInfo).toHaveBeenCalledWith(expect.objectContaining({ amount: '1.5' }));
    });

    it('drops the priced withdrawal as soon as the amount changes', async () => {
      render(<SendInterface />);
      typeAmount('5');
      await settle();
      expect(screen.getByText(CONFIRM)).toBeEnabled();

      typeAmount('6');
      expect(screen.getByText(CONFIRM)).toBeDisabled();
    });

    it.each([
      [new Error('quote boom'), 'quote boom'],
      [{}, 'Unknown error'],
    ])('shows why a withdrawal has no price (%#)', async (error, message) => {
      fetchSendInfo.mockRejectedValue(error);
      render(<SendInterface />);
      typeAmount('5');
      await settle();

      expect(screen.getByText(message)).toBeInTheDocument();
      expect(screen.getByText(CONFIRM)).toBeDisabled();
    });

    it('prices nothing without an asset and an address', async () => {
      mockUser = undefined;
      mockSafe.sendableAssets = undefined;
      render(<SendInterface />);
      typeAmount('5');
      await settle();

      expect(fetchSendInfo).not.toHaveBeenCalled();
      expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
    });
  });
});
