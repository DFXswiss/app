// The payment block of an order (bank transfer, card and swap) and the bank details it shows. The display
// components of the package are replaced by plain elements, the types and enums are those of the SDK.

const mockCopy = jest.fn();
const mockSetPaymentNameForm = jest.fn();
let mockFlags: string[] | undefined;

type MockChildren = { children?: React.ReactNode };

jest.mock('@dfx.swiss/react-components', () => ({
  AlignContent: {},
  IconColor: {},
  IconVariant: { SEPA_INSTANT: 'sepa-instant' },
  SpinnerSize: {},
  StyledButtonColor: {},
  StyledButtonWidth: {},
  CopyButton: ({ onCopy }: { onCopy: () => void }) => <button onClick={onCopy}>copy</button>,
  DfxIcon: ({ icon }: { icon: string }) => <i data-testid={icon} />,
  StyledButton: ({ label, onClick, isLoading }: { label: string; onClick: () => void; isLoading?: boolean }) => (
    <button data-loading={String(!!isLoading)} onClick={onClick}>
      {label}
    </button>
  ),
  StyledDataTable: ({ children }: MockChildren) => <div>{children}</div>,
  StyledDataTableRow: ({ label, children }: MockChildren & { label: string }) => (
    <div data-testid={`row ${label}`}>{children}</div>
  ),
  StyledInfoText: ({ children }: MockChildren) => <p>{children}</p>,
  StyledLink: ({ label }: { label: string }) => <a href="#terms">{label}</a>,
  StyledLoadingSpinner: () => <div data-testid="spinner" />,
  StyledTabContainer: ({ tabs }: { tabs: { title: string; content: React.ReactNode }[] }) => (
    <div data-testid="tabs">
      {tabs.map((tab) => (
        <section key={tab.title}>{tab.content}</section>
      ))}
    </div>
  ),
  StyledVerticalStack: ({ children }: MockChildren) => <div>{children}</div>,
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, value: string) => value }),
}));
jest.mock('src/contexts/order-ui.context', () => ({
  useOrderUIContext: () => ({ setPaymentNameForm: mockSetPaymentNameForm }),
}));
jest.mock('src/hooks/app-params.hook', () => ({ useAppParams: () => ({ flags: mockFlags }) }));
jest.mock('src/hooks/clipboard.hook', () => ({ useClipboard: () => ({ copy: mockCopy }) }));
jest.mock('src/hooks/order.hook', () => ({ OrderType: { BUY: 'buy', SWAP: 'swap', DEPOSIT: 'deposit' } }));
jest.mock('src/components/exchange-rate', () => ({ ExchangeRate: () => <div data-testid="exchange-rate" /> }));
jest.mock('src/components/private-asset-hint', () => ({
  PrivateAssetHint: ({ asset }: { asset: { name: string } }) => <div>private {asset.name}</div>,
}));
jest.mock('src/components/quote-error-hint', () => ({
  QuoteErrorHint: ({ error }: { error: string }) => <div>quote error {error}</div>,
}));
jest.mock('src/components/sanction-hint', () => ({ SanctionHint: () => null }));
jest.mock('src/components/payment/payment-qr-code', () => ({
  PaymentQrCode: ({ value, txId }: { value: string; txId: number }) => (
    <div data-testid="qr">
      {value} {txId}
    </div>
  ),
}));

import { Asset, CustodyOrderPaymentInfo, Fiat, FiatPaymentMethod, TransactionError } from '@dfx.swiss/react';
import { fireEvent, render, screen } from '@testing-library/react';
import { PaymentInfo, PaymentInfoProps } from 'src/components/order/payment-info';
import { OrderType } from 'src/hooks/order.hook';

const EUR = { id: 1, name: 'EUR' } as Fiat;
const ZCHF = { id: 2, name: 'ZCHF', chainId: '0x1', category: 'Public' } as unknown as Asset;
const PRIVATE = { id: 3, name: 'SHARE', chainId: '0x2', category: 'Private' } as unknown as Asset;

const BUY_INFOS = {
  iban: 'CH9300762011623852957',
  bic: 'BICCHZZ',
  name: 'DFX AG',
  street: 'Bahnhofstrasse',
  number: '7',
  zip: '6300',
  city: 'Zug',
  country: 'Switzerland',
};

const TRANSFER_DONE = 'Click here once you have issued the transfer';

function info(values: Partial<CustodyOrderPaymentInfo> = {}): CustodyOrderPaymentInfo {
  return {
    id: 12,
    amount: 100,
    estimatedAmount: 99,
    sourceAsset: 'EUR',
    targetAsset: 'ZCHF',
    isValid: true,
    buyInfos: BUY_INFOS,
    ...values,
  } as CustodyOrderPaymentInfo;
}

const retry = jest.fn();
const confirmPayment = jest.fn().mockResolvedValue(undefined);

function show(props: Partial<PaymentInfoProps> = {}): void {
  render(
    <PaymentInfo
      orderType={OrderType.DEPOSIT}
      isLoading={false}
      paymentInfo={info()}
      paymentMethod={FiatPaymentMethod.BANK}
      sourceAsset={EUR}
      targetAsset={ZCHF}
      retry={retry}
      confirmPayment={confirmPayment}
      {...props}
    />,
  );
}

const row = (label: string): HTMLElement => screen.getByTestId(`row ${label}`);

beforeAll(() => {
  Element.prototype.scrollIntoView = jest.fn();
});

beforeEach(() => {
  mockFlags = undefined;
  mockCopy.mockClear();
  mockSetPaymentNameForm.mockClear();
  retry.mockClear();
  confirmPayment.mockClear();
  window.location.hash = '';
});

describe('PaymentInfo', () => {
  it('shows a spinner only while the first order is priced', () => {
    show({ isLoading: true, paymentInfo: undefined });
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
  });

  it('keeps the shown order while it is priced again', () => {
    show({ isLoading: true });
    expect(screen.queryByTestId('spinner')).not.toBeInTheDocument();
    expect(screen.getByTestId('exchange-rate')).toBeInTheDocument();
  });

  it('shows nothing of an order before there is one', () => {
    show({ paymentInfo: undefined });
    expect(screen.queryByTestId('exchange-rate')).not.toBeInTheDocument();
  });

  it('names a KYC reason instead of the order', () => {
    show({ kycError: TransactionError.KYC_REQUIRED });
    expect(screen.getByText(`quote error ${TransactionError.KYC_REQUIRED}`)).toBeInTheDocument();
    expect(screen.queryByTestId('exchange-rate')).not.toBeInTheDocument();
  });

  it('names an error and offers another try instead of the order', () => {
    show({ errorMessage: 'price boom' });
    expect(screen.getByText('price boom')).toBeInTheDocument();
    expect(screen.queryByTestId('exchange-rate')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Retry'));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('hides the order for an amount outside the limits', () => {
    show({ amountError: { key: 'k', defaultValue: 'too low', hideInfos: true } });
    expect(screen.queryByTestId('exchange-rate')).not.toBeInTheDocument();
  });

  it('shows the hint of a private asset in place of the order, unless the flag opens it', () => {
    show({ targetAsset: PRIVATE });
    expect(screen.getByText('private SHARE')).toBeInTheDocument();
    expect(screen.queryByTestId('exchange-rate')).not.toBeInTheDocument();
  });

  it('shows the order of a private asset with the flag', () => {
    mockFlags = ['private'];
    show({ targetAsset: PRIVATE });
    expect(screen.queryByText('private SHARE')).not.toBeInTheDocument();
    expect(screen.getByTestId('exchange-rate')).toBeInTheDocument();
  });

  it('confirms a bank transfer', () => {
    show();
    fireEvent.click(screen.getByText(TRANSFER_DONE));
    expect(confirmPayment).toHaveBeenCalledTimes(1);
  });

  it('confirms with the label the order interface sets', () => {
    show({ confirmButtonLabel: 'Withdraw', paymentInfo: info({ buyInfos: undefined }) });
    fireEvent.click(screen.getByText('Withdraw'));
    expect(confirmPayment).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Payment Information')).not.toBeInTheDocument();
  });

  it('confirms a swap without bank details', () => {
    show({ orderType: OrderType.SWAP });
    fireEvent.click(screen.getByText('Confirm swap'));
    expect(confirmPayment).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Payment Information')).not.toBeInTheDocument();
  });

  it('opens the payment page of a card payment', () => {
    show({
      paymentMethod: FiatPaymentMethod.CARD,
      paymentInfo: info({ buyInfos: { ...BUY_INFOS, paymentLink: '#card-payment' } }),
    });
    fireEvent.click(screen.getByText('Next'));

    expect(window.location.hash).toBe('#card-payment');
    expect(screen.getByText('Next')).toHaveAttribute('data-loading', 'true');
  });

  it('asks for the name a card payment needs', () => {
    show({
      paymentMethod: FiatPaymentMethod.CARD,
      paymentInfo: info({ error: TransactionError.NAME_REQUIRED, isValid: false }),
    });
    fireEvent.click(screen.getByText('Next'));
    expect(mockSetPaymentNameForm).toHaveBeenCalledWith(true);
  });

  it.each([
    ['is not valid', { isValid: false, buyInfos: { ...BUY_INFOS, paymentLink: '#card-payment' } }],
    ['has no payment page', {}],
  ])('stays on the page for a card payment that %s', (_name, values) => {
    show({ paymentMethod: FiatPaymentMethod.CARD, paymentInfo: info(values) });
    fireEvent.click(screen.getByText('Next'));

    expect(window.location.hash).toBe('');
    expect(mockSetPaymentNameForm).not.toHaveBeenCalled();
  });
});

describe('PaymentInfoContent', () => {
  it('shows and copies every bank detail', () => {
    show({ paymentInfo: info({ buyInfos: { ...BUY_INFOS, remittanceInfo: 'REF-1', sepaInstant: true } }) });

    expect(row('IBAN')).toHaveTextContent('CH93 0076 2011 6238 5295 7');
    expect(screen.getByTestId('sepa-instant')).toBeInTheDocument();
    expect(row('Address')).toHaveTextContent('Bahnhofstrasse 7');
    expect(screen.getByText(/The remittance info is important!/)).toBeInTheDocument();

    screen.getAllByText('copy').forEach((button) => fireEvent.click(button));
    expect(mockCopy.mock.calls.map(([value]) => value)).toEqual([
      '100',
      BUY_INFOS.iban,
      BUY_INFOS.bic,
      'REF-1',
      BUY_INFOS.name,
      'Bahnhofstrasse 7',
      BUY_INFOS.zip,
      BUY_INFOS.city,
      BUY_INFOS.country,
    ]);
  });

  it('leaves out the remittance info and the instant mark an order does not have', () => {
    show();
    expect(screen.queryByTestId('row Remittance info')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sepa-instant')).not.toBeInTheDocument();
    expect(screen.getByText(/no remittance info is required/)).toBeInTheDocument();
  });

  it('offers the QR code of an order with a transaction request', () => {
    show({ paymentInfo: info({ paymentRequest: 'SPC' }) });
    expect(screen.getByTestId('qr')).toHaveTextContent('SPC 12');
  });

  it('shows only the text for an order without a transaction request', () => {
    show({ paymentInfo: info({ paymentRequest: 'SPC', id: undefined }) });
    expect(screen.queryByTestId('tabs')).not.toBeInTheDocument();
    expect(row('IBAN')).toBeInTheDocument();
  });
});
