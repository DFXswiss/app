import { Dispatch, SetStateAction, useEffect, useState } from 'react';
import type { TransactionInfo } from 'src/hooks/compliance.hook';

type TxIdSet = ReadonlySet<number>;

/**
 * The rows of the compliance transactions tab that wait for a reload, or whose reload failed. The screen keeps them,
 * because it stays mounted while the tab is switched away; the tab only reads and sets them.
 */
export interface TransactionReloadMarks {
  /** Every transaction whose stop is still running or whose list and detail still reload. */
  stopsInFlight: TxIdSet;
  setStopsInFlight: Dispatch<SetStateAction<TxIdSet>>;
  /** Every transaction whose resume is still running or whose list and detail still reload. */
  resumesInFlight: TxIdSet;
  setResumesInFlight: Dispatch<SetStateAction<TxIdSet>>;
  /** Every transaction refunded on this screen whose list and detail still reload. */
  refundsInFlight: TxIdSet;
  setRefundsInFlight: Dispatch<SetStateAction<TxIdSet>>;
  /** Every transaction whose route change is still running or whose list and detail still reload. */
  routeChangesInFlight: TxIdSet;
  setRouteChangesInFlight: Dispatch<SetStateAction<TxIdSet>>;
  /** Every transaction whose list reload after an action failed: the shown list is older than that action. */
  staleTxIds: TxIdSet;
  setStaleTxIds: Dispatch<SetStateAction<TxIdSet>>;
}

/**
 * `shownList` changes exactly when a newer list is shown: the screen passes a counter it raises when a load shows a
 * dossier; a table without the screen passes its list.
 */
export function useTransactionReloadMarks(shownList: number | TransactionInfo[]): TransactionReloadMarks {
  const [stopsInFlight, setStopsInFlight] = useState<TxIdSet>(new Set());
  const [resumesInFlight, setResumesInFlight] = useState<TxIdSet>(new Set());
  const [refundsInFlight, setRefundsInFlight] = useState<TxIdSet>(new Set());
  const [routeChangesInFlight, setRouteChangesInFlight] = useState<TxIdSet>(new Set());
  const [staleTxIds, setStaleTxIds] = useState<TxIdSet>(new Set());

  // A newly shown list is newer than every failed reload.
  useEffect(() => {
    setStaleTxIds((prev) => (prev.size > 0 ? new Set() : prev));
  }, [shownList]);

  return {
    stopsInFlight,
    setStopsInFlight,
    resumesInFlight,
    setResumesInFlight,
    refundsInFlight,
    setRefundsInFlight,
    routeChangesInFlight,
    setRouteChangesInFlight,
    staleTxIds,
    setStaleTxIds,
  };
}
