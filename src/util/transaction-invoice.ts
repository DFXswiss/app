import { openPdfFromString } from './utils';

// Whether a transaction offers a PDF invoice is the API's decision: it sends `invoiceAvailable` on the
// transactions of GET /v1/transaction/detail only (an unassigned credit never carries it and stays
// without the button). PUT /v1/transaction/:uid/invoice runs further checks of its own (the
// account-status guard, the buy route lookup, the bank resolution) and can still refuse an offered
// invoice. The SDK type does not know the field yet, so it is read here; an absent or non-boolean
// value hides the button (fail closed).
export function canOpenInvoice(tx: object | undefined): boolean {
  return (tx as { invoiceAvailable?: unknown } | undefined)?.invoiceAvailable === true;
}

export function revealInvoicePdf(pdf: string, preview: Window | null): void {
  if (preview && !preview.closed) {
    const byteArray = Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0));
    const file = new Blob([byteArray], { type: 'application/pdf' });
    preview.location.href = URL.createObjectURL(file);
    return;
  }
  openPdfFromString(pdf, false);
}
