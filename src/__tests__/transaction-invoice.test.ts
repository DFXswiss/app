jest.mock('../util/utils', () => ({
  openPdfFromString: jest.fn(),
}));

import { canOpenInvoice, revealInvoicePdf } from '../util/transaction-invoice';
import { openPdfFromString } from '../util/utils';

const mockOpenPdfFromString = openPdfFromString as jest.Mock;

describe('canOpenInvoice', () => {
  it('returns true when the API offers the invoice', () => {
    expect(canOpenInvoice({ type: 'Buy', state: 'Completed', inputAsset: 'CHF', invoiceAvailable: true })).toBe(true);
  });

  it('returns false when the API refuses the invoice', () => {
    expect(canOpenInvoice({ type: 'Buy', state: 'Completed', inputAsset: 'CHF', invoiceAvailable: false })).toBe(
      false,
    );
  });

  it('follows only the API field, never type, state or currency', () => {
    // A transaction the old local rule would have offered stays hidden without the field ...
    expect(canOpenInvoice({ type: 'Buy', state: 'Completed', inputAsset: 'EUR' })).toBe(false);
    // ... and one it would have hidden shows the button when the API offers the invoice.
    expect(canOpenInvoice({ type: 'Sell', state: 'Failed', inputAsset: 'BTC', invoiceAvailable: true })).toBe(true);
  });

  it('fails closed when the field is absent, e.g. against an API without it', () => {
    expect(canOpenInvoice({})).toBe(false);
  });

  it('fails closed for a non-boolean value', () => {
    for (const invoiceAvailable of ['true', 1, null, {}, []]) {
      expect(canOpenInvoice({ invoiceAvailable })).toBe(false);
    }
  });

  it('fails closed without a transaction', () => {
    expect(canOpenInvoice(undefined)).toBe(false);
  });
});

describe('revealInvoicePdf', () => {
  const pdf = btoa('pdf');
  const originalCreateObjectURL = (global.URL as any).createObjectURL;

  beforeEach(() => {
    mockOpenPdfFromString.mockClear();
    (global.URL as any).createObjectURL = jest.fn(() => 'blob:invoice');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (originalCreateObjectURL) {
      (global.URL as any).createObjectURL = originalCreateObjectURL;
    } else {
      delete (global.URL as any).createObjectURL;
    }
  });

  it('sets location.href to a blob URL for a live preview window and does not call openPdfFromString', () => {
    const preview = {
      closed: false,
      close: jest.fn(),
      location: { href: '' },
    };

    revealInvoicePdf(pdf, preview as unknown as Window);

    expect(preview.location.href).toBe('blob:invoice');
    expect((global.URL as any).createObjectURL).toHaveBeenCalled();
    expect(mockOpenPdfFromString).not.toHaveBeenCalled();
  });

  it('calls openPdfFromString(pdf, false) when preview is null', () => {
    revealInvoicePdf(pdf, null);

    expect(mockOpenPdfFromString).toHaveBeenCalledWith(pdf, false);
  });

  it('calls openPdfFromString(pdf, false) when preview is already closed', () => {
    const preview = {
      closed: true,
      close: jest.fn(),
      location: { href: '' },
    };

    revealInvoicePdf(pdf, preview as unknown as Window);

    expect(mockOpenPdfFromString).toHaveBeenCalledWith(pdf, false);
    expect(preview.location.href).toBe('');
  });
});
