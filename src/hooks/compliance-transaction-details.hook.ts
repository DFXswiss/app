import type { Transaction } from '@dfx.swiss/react';
import { Dispatch, RefObject, SetStateAction, useEffect, useRef, useState } from 'react';

/**
 * The loaded details of the rows of the compliance transactions tab, by transaction uid. The screen keeps them, because
 * it also keeps which row is expanded and stays mounted while the tab is switched away; the tab loads and shows them.
 */
export interface TransactionDetails {
  txDetailCache: ReadonlyMap<string, Transaction>;
  setTxDetailCache: Dispatch<SetStateAction<ReadonlyMap<string, Transaction>>>;
  /** The transaction whose row shows the spinner of its first load. */
  txDetailLoading: string | undefined;
  setTxDetailLoading: Dispatch<SetStateAction<string | undefined>>;
  txDetailErrors: ReadonlyMap<string, string>;
  setTxDetailErrors: Dispatch<SetStateAction<ReadonlyMap<string, string>>>;
  /** The newest load of each transaction while it runs: an answer of any other load is dropped. */
  newestLoadsRef: RefObject<Map<string, symbol>>;
}

/** An account switch drops the details of the previous account, and with them the answers of its running loads. */
export function useTransactionDetails(userDataId: number | string | undefined): TransactionDetails {
  const [txDetailCache, setTxDetailCache] = useState<ReadonlyMap<string, Transaction>>(new Map());
  const [txDetailLoading, setTxDetailLoading] = useState<string>();
  const [txDetailErrors, setTxDetailErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const newestLoadsRef = useRef<Map<string, symbol>>(new Map());

  useEffect(() => {
    newestLoadsRef.current.clear();
    setTxDetailCache((prev) => (prev.size > 0 ? new Map() : prev));
    setTxDetailLoading(undefined);
    setTxDetailErrors((prev) => (prev.size > 0 ? new Map() : prev));
  }, [userDataId]);

  return {
    txDetailCache,
    setTxDetailCache,
    txDetailLoading,
    setTxDetailLoading,
    txDetailErrors,
    setTxDetailErrors,
    newestLoadsRef,
  };
}
