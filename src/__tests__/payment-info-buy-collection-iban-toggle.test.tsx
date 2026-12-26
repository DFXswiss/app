// Focused unit test for the collection-account toggle in PaymentInformationContent.
// Mounts the REAL component (not mocked) so the toggle button and the displayed/copied account
// are exercised. The API decides whether a quote offers the collection account and which one it is
// (`collectionAccount` with its `collectionPaymentRequest`); the app holds no IBAN of its own and
// offers nothing when the API names none, also for an older API.

const mockCopy = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  Utils: {
    formatIban: (iban: string) => iban,
  },
}));

jest.mock('@dfx.swiss/react-components', () => {
  // babel-plugin-jest-hoist moves this factory above the module's imports, so React is not
  // yet in scope here and must be required directly instead.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');

  return {
    AlignContent: { RIGHT: 'right' },
    CopyButton: ({ onCopy }: any) => (
      <button data-testid="copy" onClick={onCopy}>
        copy
      </button>
    ),
    DfxIcon: ({ icon }: any) => <span data-testid={'icon-' + icon} />,
    IconColor: { BLUE: 'blue', RED: 'red' },
    IconVariant: { SEPA_INSTANT: 'sepa', SWAP: 'SWAP' },
    StyledDataTable: ({ children, label }: any) => (
      <div data-testid={label ? `table-${label}` : 'table'}>{children}</div>
    ),
    StyledDataTableRow: ({ label, children, infoText }: any) => (
      <div data-testid={`row-${label}`}>
        <span data-testid={`row-label-${label}`}>{label}</span>
        <span data-testid={`row-value-${label}`}>{children}</span>
        {infoText != null && infoText !== '' && <span data-testid={`row-info-${label}`}>{infoText}</span>}
      </div>
    ),
    StyledInfoText: ({ children }: any) => <div>{children}</div>,
    StyledTabContainer: ({ tabs }: any) => {
      const [active, setActive] = React.useState(0);
      return (
        <div>
          {tabs?.map((tab: any, index: number) => (
            <button key={index} data-testid={`tab-${index}`} onClick={() => setActive(index)}>
              {tab.title}
            </button>
          ))}
          <div>{tabs?.[active]?.content}</div>
        </div>
      );
    },
    StyledVerticalStack: ({ children }: any) => <div>{children}</div>,
  };
});

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string, params?: Record<string, string>) => {
      if (params) {
        let result = key;
        for (const [k, v] of Object.entries(params)) {
          result = result.replace(`{{${k}}}`, v);
        }
        return result;
      }
      return key;
    },
  }),
}));

jest.mock('../hooks/clipboard.hook', () => ({
  useClipboard: () => ({ copy: mockCopy }),
}));

jest.mock('../components/payment/payment-qr-code', () => ({
  PaymentQrCode: ({ value, collectionAccount }: any) => (
    <div
      data-testid="qr-value"
      data-collection={collectionAccount ? 'true' : 'false'}
      data-has-value={String(value !== undefined)}
    >
      {value}
    </div>
  ),
}));

import { fireEvent, render, screen, within } from '@testing-library/react';
import { PaymentInformationContent } from '../components/payment/payment-info-buy';

const PERSONAL_IBAN = 'LI21088110102979K002E';
// test values only: the app knows no collection IBAN, every one comes from the quote
const COLLECTION_IBAN = 'LI00000000000000K000X';
const COLLECTION_BIC = 'COLLBIC22';
const PERSONAL_PAYLOAD = 'PERSONAL-PAYLOAD';
const COLLECTION_PAYLOAD = 'COLLECTION-PAYLOAD';

function collectionAccount(overrides: Record<string, unknown> = {}) {
  return { iban: COLLECTION_IBAN, bic: COLLECTION_BIC, bank: 'Collection Bank', sepaInstant: true, ...overrides };
}

function baseInfo(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    amount: 100,
    currency: { name: 'EUR' },
    iban: PERSONAL_IBAN,
    bic: 'BFRILI22',
    bank: 'Bank Frick',
    name: 'DFX AG',
    street: 'Main',
    number: '1',
    zip: '9490',
    city: 'Vaduz',
    country: 'LI',
    sepaInstant: false,
    remittanceInfo: 'DFX-BUY-1',
    isPersonalIban: true,
    collectionAccount: collectionAccount(),
    ...overrides,
  } as any;
}

const DISCOVERABILITY_HINT =
  'Your bank does not accept this IBAN? Use the swap symbol to switch to our collection account.';
const COLLECTION_HINT =
  'This is the collection account of DFX AG. Please be sure to enter the remittance info below, otherwise we cannot assign your payment.';

describe('PaymentInformationContent collection-account toggle', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('toggles the displayed and copied IBAN, BIC and bank between the two accounts the API names', () => {
    render(<PaymentInformationContent info={baseInfo()} showBank />);

    const ibanRow = screen.getByTestId('row-value-IBAN');
    expect(ibanRow).toHaveTextContent(PERSONAL_IBAN);
    expect(screen.getByTestId('row-value-BIC')).toHaveTextContent('BFRILI22');
    expect(screen.getByTestId('row-value-Bank')).toHaveTextContent('Bank Frick');

    fireEvent.click(within(ibanRow).getByRole('button', { name: 'Show collection IBAN' }));

    expect(ibanRow).toHaveTextContent(COLLECTION_IBAN);
    expect(screen.getByTestId('row-value-BIC')).toHaveTextContent(COLLECTION_BIC);
    expect(screen.getByTestId('row-value-Bank')).toHaveTextContent('Collection Bank');
    fireEvent.click(within(ibanRow).getByTestId('copy'));
    expect(mockCopy).toHaveBeenLastCalledWith(COLLECTION_IBAN);
    fireEvent.click(within(screen.getByTestId('row-value-BIC')).getByTestId('copy'));
    expect(mockCopy).toHaveBeenLastCalledWith(COLLECTION_BIC);

    fireEvent.click(within(ibanRow).getByRole('button', { name: 'Show personal IBAN' }));

    expect(ibanRow).toHaveTextContent(PERSONAL_IBAN);
    expect(screen.getByTestId('row-value-BIC')).toHaveTextContent('BFRILI22');
    fireEvent.click(within(ibanRow).getByTestId('copy'));
    expect(mockCopy).toHaveBeenLastCalledWith(PERSONAL_IBAN);
  });

  it('shows the SEPA instant icon of the account shown', () => {
    render(<PaymentInformationContent info={baseInfo({ sepaInstant: false })} />);

    const ibanRow = screen.getByTestId('row-value-IBAN');
    expect(within(ibanRow).queryByTestId('icon-sepa')).toBeNull();

    fireEvent.click(within(ibanRow).getByRole('button', { name: 'Show collection IBAN' }));
    expect(within(ibanRow).getByTestId('icon-sepa')).toBeInTheDocument();
  });

  it('shows the SEPA Instant icon of the personal IBAN when sepaInstant is true', () => {
    render(<PaymentInformationContent info={baseInfo({ sepaInstant: true })} />);

    expect(within(screen.getByTestId('row-value-IBAN')).getByTestId('icon-sepa')).toBeInTheDocument();
  });

  it('does not offer provider-switch labels when only the collection account is available', () => {
    render(<PaymentInformationContent info={baseInfo()} />);

    expect(screen.getByRole('button', { name: 'Show collection IBAN' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show legacy Yapeal IBAN' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show Bank Frick IBAN' })).not.toBeInTheDocument();
  });

  // Denied cases: whatever the currency or bank, nothing is offered unless the API names a usable account.
  it.each([
    ['the API names no collection account (older API)', { collectionAccount: undefined }],
    ['the customer already sees the collection account', { isPersonalIban: false }],
    ['the quote has no remittance reference', { remittanceInfo: undefined }],
    ['the remittance reference is blank', { remittanceInfo: '   ' }],
    ['the named account has no IBAN', { collectionAccount: collectionAccount({ iban: undefined }) }],
    ['the named IBAN is blank', { collectionAccount: collectionAccount({ iban: '  ' }) }],
    ['the named account has no BIC', { collectionAccount: collectionAccount({ bic: '' }) }],
    ['the named account is no object', { collectionAccount: 'LI00000000000000K000X' }],
    ['the named account is null', { collectionAccount: null }],
    [
      'the named IBAN is the personal IBAN',
      { collectionAccount: collectionAccount({ iban: 'li21 0881 1010 2979 k002 e' }) },
    ],
    ['the quote has no IBAN', { iban: undefined }],
  ])('offers no collection account when %s', (_, overrides) => {
    render(<PaymentInformationContent info={baseInfo(overrides)} />);

    expect(screen.queryByRole('button', { name: 'Show collection IBAN' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('row-info-IBAN')).not.toBeInTheDocument();
  });

  it('offers the account the API names for any currency', () => {
    render(<PaymentInformationContent info={baseInfo({ currency: { name: 'GBP' } })} />);

    fireEvent.click(screen.getByRole('button', { name: 'Show collection IBAN' }));
    expect(screen.getByTestId('row-value-IBAN')).toHaveTextContent(COLLECTION_IBAN);
  });

  it('shows the discoverability hint first and the remittance hint after switching', () => {
    render(<PaymentInformationContent info={baseInfo()} />);

    expect(screen.getByTestId('row-info-IBAN')).toHaveTextContent(DISCOVERABILITY_HINT);
    fireEvent.click(screen.getByRole('button', { name: 'Show collection IBAN' }));
    expect(screen.getByTestId('row-info-IBAN')).toHaveTextContent(COLLECTION_HINT);
    expect(screen.getByTestId('row-info-IBAN')).not.toHaveTextContent(DISCOVERABILITY_HINT);
  });

  it('exposes the toggle as a plain action button with the swap icon', () => {
    render(<PaymentInformationContent info={baseInfo()} />);

    const button = screen.getByRole('button', { name: 'Show collection IBAN' });
    expect(button).not.toHaveAttribute('aria-pressed');
    expect(within(button).getByTestId('icon-SWAP')).toBeInTheDocument();

    fireEvent.click(button);
    expect(screen.getByRole('button', { name: 'Show personal IBAN' })).not.toHaveAttribute('aria-pressed');
  });

  it('shows the personal payment request first and the API payload of the collection account after the toggle', () => {
    render(
      <PaymentInformationContent
        info={baseInfo({ paymentRequest: PERSONAL_PAYLOAD, collectionPaymentRequest: COLLECTION_PAYLOAD })}
      />,
    );

    fireEvent.click(screen.getByTestId('tab-1'));
    expect(screen.getByTestId('qr-value')).toHaveTextContent(PERSONAL_PAYLOAD);
    expect(screen.getByTestId('qr-value')).toHaveAttribute('data-collection', 'false');

    fireEvent.click(screen.getByTestId('tab-0'));
    fireEvent.click(screen.getByRole('button', { name: 'Show collection IBAN' }));
    fireEvent.click(screen.getByTestId('tab-1'));

    const qrValue = screen.getByTestId('qr-value');
    expect(qrValue).toHaveTextContent(COLLECTION_PAYLOAD);
    expect(qrValue).not.toHaveTextContent(PERSONAL_PAYLOAD);
    expect(qrValue).toHaveAttribute('data-collection', 'true');
    expect(qrValue).toHaveAttribute('data-has-value', 'true');
  });

  it.each([
    ['without a collection payment request', {}],
    ['with an empty collection payment request', { collectionPaymentRequest: '' }],
    ['with a collection payment request that is no text', { collectionPaymentRequest: 42 }],
  ])('shows no QR code for the collection account %s, never the personal one', (_, overrides) => {
    const { container } = render(
      <PaymentInformationContent info={baseInfo({ paymentRequest: PERSONAL_PAYLOAD, ...overrides })} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Show collection IBAN' }));
    fireEvent.click(screen.getByTestId('tab-1'));

    const qrValue = screen.getByTestId('qr-value');
    expect(qrValue).toHaveAttribute('data-has-value', 'false');
    expect(qrValue).toHaveAttribute('data-collection', 'true');
    expect(container.textContent).not.toContain(PERSONAL_PAYLOAD);
  });

  it('returns to the personal account when a new quote no longer offers the collection account', () => {
    const { rerender } = render(
      <PaymentInformationContent
        info={baseInfo({ paymentRequest: PERSONAL_PAYLOAD, collectionPaymentRequest: COLLECTION_PAYLOAD })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Show collection IBAN' }));
    fireEvent.click(screen.getByTestId('tab-1'));
    expect(screen.getByTestId('qr-value')).toHaveTextContent(COLLECTION_PAYLOAD);

    rerender(
      <PaymentInformationContent
        info={baseInfo({
          paymentRequest: PERSONAL_PAYLOAD,
          collectionAccount: undefined,
          collectionPaymentRequest: undefined,
        })}
      />,
    );

    const qrValue = screen.getByTestId('qr-value');
    expect(qrValue.textContent).toBe(PERSONAL_PAYLOAD);
    expect(qrValue).toHaveAttribute('data-collection', 'false');
    fireEvent.click(screen.getByTestId('tab-0'));
    expect(screen.getByTestId('row-value-IBAN')).toHaveTextContent(PERSONAL_IBAN);
    expect(screen.getByTestId('row-value-BIC')).toHaveTextContent('BFRILI22');
  });
});
