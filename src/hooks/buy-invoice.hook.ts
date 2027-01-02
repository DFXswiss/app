import { ApiError, useApiSession, useBuy, useUserContext } from '@dfx.swiss/react';
import { useLayoutEffect, useRef, useState } from 'react';
import { useSettingsContext } from 'src/contexts/settings.context';
import { getStoredPaymentDetailErrorMessage } from 'src/util/personal-iban';
import { revealInvoicePdf } from 'src/util/transaction-invoice';
import { useNavigation } from './navigation.hook';

interface BuyInvoice {
  openInvoice: () => Promise<void>;
  isLoading: boolean;
  /** What to show of the last failure, translated where the app knows it. */
  errorMessage?: string;
}

/** The PDF invoice of a buy offer; with `collectionAccount` the one for the DFX collection account. */
export function useBuyInvoice(txId: number, collectionAccount: boolean): BuyInvoice {
  const { invoiceFor } = useBuy();
  const { user } = useUserContext();
  const { session } = useApiSession();
  const { navigate } = useNavigation();
  const { translate } = useSettingsContext();
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [invoiceError, setInvoiceError] = useState<ApiError>();
  const invoiceGeneration = useRef(0);

  // Stale-response guard (same pattern as the quote generation in buy-page.hook.ts): a PDF must
  // never open for a mode the UI has left — including unmount via logout navigation. The layout
  // effect runs synchronously on commit, so a response arriving before the passive-effect flush
  // cannot slip past the guard. Session identity is part of the mode — a deep-link param swap
  // replaces the session without an unmount (wallet.context.tsx applies it in place), and a PDF
  // from the previous session must not open after it. The signal is the session, not the user:
  // the session changes synchronously with an in-place token swap (deep-link param push or
  // connect flow), while the user context can lag behind and keep serving the previous account.
  // Both session identity fields (`account` and `user`) are tracked so a token swap that keeps
  // one but changes the other still re-arms the guard.
  useLayoutEffect(() => {
    invoiceGeneration.current += 1;
    setInvoiceError(undefined);
    setIsLoading(false);
    return () => {
      invoiceGeneration.current += 1;
    };
  }, [txId, collectionAccount, session?.account, session?.user]);

  async function openInvoice(): Promise<void> {
    if (!user?.kyc.dataComplete) {
      navigate('/profile', { setRedirect: true });
      return;
    }
    const preview = window.open('about:blank');
    const generation = invoiceGeneration.current;
    try {
      setIsLoading(true);
      setInvoiceError(undefined);
      const response = await invoiceFor(txId, collectionAccount);
      if (generation !== invoiceGeneration.current) {
        preview?.close();
        return;
      }
      revealInvoicePdf(response.pdfData, preview);
    } catch (err) {
      preview?.close();
      if (generation !== invoiceGeneration.current) return;
      setInvoiceError(err as ApiError);
    } finally {
      if (generation === invoiceGeneration.current) setIsLoading(false);
    }
  }

  const storedDetailErrorText = getStoredPaymentDetailErrorMessage(invoiceError?.message);

  return {
    openInvoice,
    isLoading,
    errorMessage:
      invoiceError &&
      (storedDetailErrorText ? translate('screens/payment', storedDetailErrorText) : invoiceError.message),
  };
}
