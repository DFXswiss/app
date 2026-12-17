import { openPdfFromString } from './utils';

// Whether a transaction offers a PDF invoice is the API's decision: it sends `invoiceAvailable` on
// every transaction of GET /v1/transaction/detail and /unassigned, computed by the same rule that
// PUT /v1/transaction/:uid/invoice enforces. The SDK type does not know the field yet, so it is
// read here; an absent or non-boolean value hides the button (fail closed).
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
