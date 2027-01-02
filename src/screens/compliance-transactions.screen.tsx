import { lazy } from 'react';
import { useLocation } from 'react-router-dom';
import { Button, CheckBox, Column, DataTable, FilterBar, ICONS, Page, TextField } from 'src/components/design';
import { ErrorNotice } from 'src/components/error-notice';
import { isWalletArea } from 'src/components/home/wallet/passkey-wallet-routes';
import { openPageOrAccount } from 'src/config/internal-pages';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useWalletDesign } from 'src/contexts/wallet-design.context';
import { formatChf, formatDate, useTransactionList } from 'src/hooks/compliance-transaction-list.hook';
import { TransactionListEntry } from 'src/hooks/compliance.hook';
import { useComplianceGuard } from 'src/hooks/guard.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { relativeUrl } from 'src/util/utils';

const OldTransactionListScreen = lazy(() => import('./compliance-transaction-list.screen'));

export default function ComplianceTransactionsScreen(): JSX.Element {
  const isStandalone = useWalletDesign();
  const { pathname } = useLocation();
  return isStandalone && !isWalletArea(pathname) ? <TransactionListPage /> : <OldTransactionListScreen />;
}

// The look of the standalone app (DESIGN.md, "Staff list"). The way back and the menu are in the header of the app.
function TransactionListPage(): JSX.Element {
  useComplianceGuard();

  const { translate } = useSettingsContext();
  const { search } = useLocation();
  const {
    isLoading,
    error,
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
  } = useTransactionList();
  const text = (key: string) => translate('screens/compliance', key);

  useLayoutOptions({ title: text('Transaction List'), noMaxWidth: true, hasPageHeading: true, noPadding: true });

  const dates = [
    { label: 'Created von', value: createdFrom, set: setCreatedFrom },
    { label: 'Created bis', value: createdTo, set: setCreatedTo },
    { label: 'Output Datum von', value: outputFrom, set: setOutputFrom },
    { label: 'Output Datum bis', value: outputTo, set: setOutputTo },
  ];

  const columns: Column<TransactionListEntry>[] = [
    { key: 'id', head: text('Id'), cell: ({ id }) => id, numeric: true },
    { key: 'type', head: text('Type'), cell: ({ type }) => type ?? '-' },
    { key: 'accountId', head: text('AccountId'), cell: ({ accountId }) => accountId ?? '-', numeric: true },
    { key: 'kycFileId', head: text('KycFileId'), cell: ({ kycFileId }) => kycFileId ?? '-', numeric: true },
    { key: 'name', head: text('Name'), cell: ({ name }) => name ?? '-', wrap: true },
    { key: 'domicile', head: text('Domizil'), cell: ({ domicile }) => domicile ?? '-' },
    { key: 'created', head: text('Created'), cell: ({ created }) => formatDate(created) },
    { key: 'eventDate', head: text('Transaktionsdatum'), cell: ({ eventDate }) => formatDate(eventDate) },
    { key: 'outputDate', head: text('Output Datum'), cell: ({ outputDate }) => formatDate(outputDate) },
    { key: 'assets', head: text('Assets'), cell: ({ assets }) => assets ?? '-' },
    { key: 'amountInChf', head: text('CHF Value'), cell: ({ amountInChf }) => formatChf(amountInChf), numeric: true },
    { key: 'highRisk', head: text('TMER'), cell: ({ highRisk }) => (highRisk ? 'Ja' : 'Nein') },
  ];

  // The address a press on the row has always opened: the parameters of this page stay.
  function linkOf({ accountId }: TransactionListEntry): string | undefined {
    if (!accountId) return undefined;
    return relativeUrl({
      path: openPageOrAccount(`compliance/user/${accountId}`),
      params: new URLSearchParams(search),
    });
  }

  // Without entries the table says what happens. A count of 0 beside an error would read as an empty list.
  function results(): string {
    if (!filteredData.length && (isLoading || error)) return '';
    return isLoading ? text('Loading...') : `${filteredData.length} ${text('entries')}`;
  }

  return (
    <Page
      wide
      title={text('Transaction List')}
      end={
        <Button
          small
          kind="secondary"
          icon={ICONS.download}
          title={text('Export CSV')}
          disabled={filteredData.length === 0}
          onClick={exportCsv}
        >
          {text('Export CSV')}
        </Button>
      }
    >
      <FilterBar
        onSearch={loadData}
        onReset={() => dates.forEach(({ set }) => set(''))}
        searchesOnEnter={false}
        searchLabel={translate('general/actions', 'Search')}
        resetLabel={text('Reset')}
        loading={isLoading}
        set={[...dates.map(({ value }) => value), onlyWithKycFile].filter(Boolean).length}
        results={results()}
      >
        {dates.map(({ label, value, set }) => (
          <TextField
            key={label}
            type="date"
            label={text(label)}
            value={value}
            onChange={(event) => set(event.target.value)}
          />
        ))}
        <CheckBox
          label={text('Nur mit KYC-File')}
          checked={onlyWithKycFile}
          onChange={(event) => setOnlyWithKycFile(event.target.checked)}
        />
      </FilterBar>
      <DataTable
        name={text('Transaction List')}
        columns={columns}
        rows={filteredData}
        rowKey={({ id }) => `${id}`}
        linkOf={linkOf}
        loading={isLoading}
        loadingText={text('Loading...')}
        error={error && <ErrorNotice message={error} />}
        empty={text('No entries found')}
      />
    </Page>
  );
}
