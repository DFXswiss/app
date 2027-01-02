import { useSessionContext } from '@dfx.swiss/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { TransactionListEntry, useCompliance } from 'src/hooks/compliance.hook';
import { todayAsString } from 'src/util/compliance-helpers';
import { COMMA_QUOTED_CSV, downloadCsv, toCsv } from 'src/util/semicolon-csv';
import { formatSwissDate } from 'src/util/utils';

export function formatDate(dateString?: string): string {
  return dateString ? formatSwissDate(dateString) : '-';
}

export function formatChf(value?: number): string {
  if (value == null) return '-';
  return value.toFixed(2);
}

// The list of /compliance/transactions with its filters and its export, for both looks of the page. It asks for the list
// once when it is shown, and then only with `loadData`.
export function useTransactionList() {
  const { getTransactionList } = useCompliance();
  const { isLoggedIn } = useSessionContext();

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [data, setData] = useState<TransactionListEntry[]>([]);

  // Filter state
  const today = todayAsString();
  const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  const [createdFrom, setCreatedFrom] = useState<string>(threeDaysAgo);
  const [createdTo, setCreatedTo] = useState<string>(today);
  const [outputFrom, setOutputFrom] = useState<string>(threeDaysAgo);
  const [outputTo, setOutputTo] = useState<string>(today);
  const [onlyWithKycFile, setOnlyWithKycFile] = useState<boolean>(false);

  const filteredData = useMemo(
    () => (onlyWithKycFile ? data.filter((e) => e.kycFileId && e.kycFileId > 0) : data),
    [data, onlyWithKycFile],
  );

  function exportCsv() {
    const headers = [
      'Id',
      'Type',
      'AccountId',
      'KycFileId',
      'Name',
      'Domizil',
      'Created',
      'Transaktionsdatum',
      'Output Datum',
      'Assets',
      'CHF Value',
      'TMER',
    ];
    const rows = filteredData.map((entry) => [
      entry.id,
      entry.type ?? '',
      entry.accountId ?? '',
      entry.kycFileId ?? '',
      entry.name ?? '',
      entry.domicile ?? '',
      formatDate(entry.created),
      formatDate(entry.eventDate),
      formatDate(entry.outputDate),
      entry.assets ?? '',
      formatChf(entry.amountInChf),
      entry.highRisk ? 'Ja' : 'Nein',
    ]);

    downloadCsv(`transaction-list-${todayAsString()}.csv`, toCsv(headers, rows, COMMA_QUOTED_CSV), { bom: false });
  }

  const loadData = useCallback(() => {
    if (!isLoggedIn) return;

    setIsLoading(true);
    setError(undefined);

    const params = {
      createdFrom: createdFrom || undefined,
      createdTo: createdTo || undefined,
      outputFrom: outputFrom || undefined,
      outputTo: outputTo || undefined,
    };

    getTransactionList(params)
      .then(setData)
      .catch((e) => setError(e.message))
      .finally(() => setIsLoading(false));
  }, [isLoggedIn, getTransactionList, createdFrom, createdTo, outputFrom, outputTo]);

  useEffect(() => {
    loadData();
  }, [isLoggedIn]);

  return {
    isLoading,
    error,
    data,
    filteredData,
    createdFrom,
    setCreatedFrom,
    createdTo,
    setCreatedTo,
    outputFrom,
    setOutputFrom,
    outputTo,
    setOutputTo,
    onlyWithKycFile,
    setOnlyWithKycFile,
    loadData,
    exportCsv,
  };
}
