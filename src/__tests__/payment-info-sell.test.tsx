// Unit test of PaymentInformationContent for sell and swap: mounts the real component and decides the
// QR tab with the wallet's answer for the order kind (the passkey wallet pays no swap).

const mockCopy = jest.fn();
const mockCanSendTransaction = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  Utils: { formatAmountCrypto: (amount: number) => `fmt:${amount}` },
}));

jest.mock('@dfx.swiss/react-components', () => ({
  AlignContent: { RIGHT: 'right' },
  CopyButton: ({ onCopy }: any) => (
    <button type="button" data-testid="copy" onClick={onCopy}>
      copy
    </button>
  ),
  IconColor: { BLUE: 'blue', DARK_GRAY: 'dark-gray' },
  IconSize: { SM: 'sm' },
  IconVariant: { COPY: 'copy', OPEN_IN_NEW: 'open-in-new', INFO: 'info', INFO_OUTLINE: 'info-outline' },
  StyledDataTable: ({ children }: any) => <div data-testid="table">{children}</div>,
  StyledDataTableRow: ({ label, children }: any) => <div data-testid={`row-${label}`}>{children}</div>,
  StyledHorizontalStack: ({ children }: any) => <div data-testid="contract">{children}</div>,
  StyledIconButton: ({ icon, onClick }: any) => (
    <button type="button" data-testid={`icon-${icon}`} onClick={onClick}>
      {icon}
    </button>
  ),
  StyledInfoText: ({ children }: any) => <div data-testid="info-text">{children}</div>,
  StyledTabContainer: ({ tabs }: any) => (
    <div data-testid="tabs">
      {tabs.map((tab: any) => (
        <section key={tab.title} aria-label={tab.title}>
          {tab.content}
        </section>
      ))}
    </div>
  ),
  StyledVerticalStack: ({ children }: any) => <div>{children}</div>,
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));

jest.mock('src/contexts/window.context', () => ({
  useWindowContext: () => ({ width: undefined }),
}));

jest.mock('src/hooks/blockchain.hook', () => ({
  useBlockchain: () => ({ toString: (blockchain: string) => `chain:${blockchain}` }),
}));

jest.mock('src/hooks/clipboard.hook', () => ({
  useClipboard: () => ({ copy: mockCopy }),
}));

jest.mock('src/hooks/tx-helper.hook', () => ({
  useTxHelper: () => ({ canSendTransaction: (...args: unknown[]) => mockCanSendTransaction(...args) }),
}));

jest.mock('src/components/payment/qr-code', () => ({
  QrCopy: ({ data }: { data: string }) => <div data-testid="qr">{data}</div>,
}));

import { fireEvent, render, screen } from '@testing-library/react';
import { PaymentInformationContent } from '../components/payment/payment-info-sell';

const asset = {
  name: 'USDT',
  blockchain: 'Ethereum',
  chainId: '0xdac17f958d2ee523a2206206994597c13d831ec7',
  explorerUrl: 'https://explorer.example/token',
};

function sell(patch: Record<string, unknown> = {}): any {
  return { amount: 1.5, depositAddress: 'deposit-address', asset, paymentRequest: 'ethereum:pay', ...patch };
}

function swap(patch: Record<string, unknown> = {}): any {
  return {
    amount: 0.001,
    depositAddress: 'bcrt1qdeposit',
    sourceAsset: { name: 'BTC', blockchain: 'Bitcoin' },
    paymentRequest: 'bitcoin:bcrt1qdeposit?amount=0.001',
    ...patch,
  };
}

describe('PaymentInformationContent', () => {
  beforeEach(() => {
    mockCopy.mockReset();
    mockCanSendTransaction.mockReset();
  });

  it('shows the QR tab when the wallet cannot pay this swap and asks the wallet for a swap', () => {
    mockCanSendTransaction.mockImplementation((order?: string) => order !== 'swap');
    render(<PaymentInformationContent info={swap()} infoText="Send the swap" order="swap" />);

    expect(mockCanSendTransaction).toHaveBeenCalledWith('swap');
    expect(screen.getByTestId('tabs')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'QR Code' })).toHaveTextContent('Pay with your wallet');
    expect(screen.getByTestId('qr')).toHaveTextContent('bitcoin:bcrt1qdeposit?amount=0.001');
    expect(screen.getByRole('region', { name: 'Text' })).toHaveTextContent('Send the swap');
    expect(screen.getByTestId('row-Blockchain')).toHaveTextContent('chain:Bitcoin');
  });

  it('shows only the text when the wallet pays the sell itself, asking without an order kind', () => {
    mockCanSendTransaction.mockReturnValue(true);
    render(<PaymentInformationContent info={sell()} infoText="Sell" />);

    expect(mockCanSendTransaction).toHaveBeenCalledWith(undefined);
    expect(screen.queryByTestId('tabs')).not.toBeInTheDocument();
    expect(screen.queryByTestId('qr')).not.toBeInTheDocument();
    expect(screen.getByTestId('info-text')).toHaveTextContent('Sell');
  });

  it('shows only the text without a payment request', () => {
    mockCanSendTransaction.mockReturnValue(false);
    render(<PaymentInformationContent info={sell({ paymentRequest: undefined })} />);

    expect(screen.queryByTestId('tabs')).not.toBeInTheDocument();
    expect(mockCanSendTransaction).not.toHaveBeenCalled();
  });

  it('copies the deposit address and leaves the amount out unless asked for', () => {
    mockCanSendTransaction.mockReturnValue(true);
    render(<PaymentInformationContent info={sell()} />);

    expect(screen.queryByTestId('row-Amount')).not.toBeInTheDocument();
    expect(screen.queryByTestId('row-Asset')).not.toBeInTheDocument();
    expect(screen.getByTestId('row-Address')).toHaveTextContent('deposit-address');
    fireEvent.click(screen.getByTestId('copy'));
    expect(mockCopy).toHaveBeenCalledWith('deposit-address');
    expect(screen.getByTestId('row-Blockchain')).toHaveTextContent('chain:Ethereum');
  });

  it('shows the amount and the asset, and toggles the contract with copy and explorer', () => {
    mockCanSendTransaction.mockReturnValue(true);
    const open = jest.spyOn(window, 'open').mockImplementation(() => null);
    render(<PaymentInformationContent info={sell()} showAmount />);

    expect(screen.getByTestId('row-Amount')).toHaveTextContent('fmt:1.5');
    fireEvent.click(screen.getAllByTestId('copy')[0]);
    expect(mockCopy).toHaveBeenCalledWith('1.5');
    expect(screen.getByTestId('row-Asset')).toHaveTextContent('USDT');
    expect(screen.queryByTestId('contract')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('icon-info-outline'));
    expect(screen.getByTestId('contract')).toBeInTheDocument();
    expect(screen.queryByText('USDT')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('icon-copy'));
    expect(mockCopy).toHaveBeenCalledWith(asset.chainId);
    fireEvent.click(screen.getByTestId('icon-open-in-new'));
    expect(open).toHaveBeenCalledWith(asset.explorerUrl, '_blank');

    fireEvent.click(screen.getByTestId('icon-info'));
    expect(screen.queryByTestId('contract')).not.toBeInTheDocument();
    open.mockRestore();
  });

  it('shows the contract without an explorer link, and no toggle for an asset without a contract', () => {
    mockCanSendTransaction.mockReturnValue(true);
    const view = render(
      <PaymentInformationContent info={sell({ asset: { ...asset, explorerUrl: undefined } })} showAmount />,
    );
    fireEvent.click(screen.getByTestId('icon-info-outline'));
    expect(screen.getByTestId('contract')).toBeInTheDocument();
    expect(screen.queryByTestId('icon-open-in-new')).not.toBeInTheDocument();
    view.unmount();

    render(<PaymentInformationContent info={swap()} showAmount />);
    expect(screen.getByTestId('row-Asset')).toHaveTextContent('BTC');
    expect(screen.queryByTestId('icon-info-outline')).not.toBeInTheDocument();
  });
});
