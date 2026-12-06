import { KycStatus, Utils, Validations } from '@dfx.swiss/react';
import {
  Form,
  IconColor,
  IconSize,
  IconVariant,
  StyledButton,
  StyledButtonWidth,
  StyledIconButton,
  StyledInfoText,
  StyledInput,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useLocation } from 'react-router-dom';
import { CallQueuesSection } from 'src/components/compliance/call-queues-section';
import { PendingReviewsSection } from 'src/components/compliance/pending-reviews-section';
import { PendingTransactionsSection } from 'src/components/compliance/pending-transactions-section';
import { QuickLinksSection } from 'src/components/compliance/quick-links-section';
import { ErrorHint } from 'src/components/error-hint';
import { useSettingsContext } from 'src/contexts/settings.context';
import { CallQueueSummaryEntry, PendingReviewSummaryEntry } from '@dfx.swiss/react';
import {
  BankTxSearchResult,
  ComplianceSearchResult,
  PendingTransactionInfo,
  UserSearchResult,
  useCompliance,
} from 'src/hooks/compliance.hook';
import { useComplianceGuard } from 'src/hooks/guard.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { useNavigation } from 'src/hooks/navigation.hook';
import { cacheBankTx } from 'src/util/bank-tx-cache';
import { formatSwissDate } from 'src/util/utils';
import type { JSX } from 'react';

interface FormData {
  key: string;
}

interface TransactionSearchResult {
  id: number;
  uid: string;
  type?: string;
  sourceType: string;
  userDataId?: number;
  verifiedName?: string;
  amountInChf?: number;
  amlCheck?: string;
  created: string;
}

type SearchResult = ComplianceSearchResult & { transactions?: TransactionSearchResult[] };

export default function ComplianceScreen(): JSX.Element {
  useComplianceGuard();

  const { translate, translateError } = useSettingsContext();
  const { search, downloadUserFiles, getPendingReviews, getPendingTransactions, getCallQueues, getTaggedUsers } =
    useCompliance();
  const { navigate } = useNavigation();
  const { search: query } = useLocation();

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [dashboardError, setDashboardError] = useState<string>();
  const [searchResult, setSearchResult] = useState<SearchResult>();
  const [showInfo, setShowInfo] = useState(false);
  const [downloadingUserId, setDownloadingUserId] = useState<number>();
  const [pendingReviews, setPendingReviews] = useState<PendingReviewSummaryEntry[]>([]);
  const [pendingTransactions, setPendingTransactions] = useState<PendingTransactionInfo[]>([]);
  const [callQueues, setCallQueues] = useState<CallQueueSummaryEntry[]>([]);
  const latestRequest = useRef(0);
  const getTaggedUsersRef = useRef(getTaggedUsers);
  getTaggedUsersRef.current = getTaggedUsers;

  const paramSearch = new URLSearchParams(query).get('search') || undefined;
  const paramTag = new URLSearchParams(query).get('tag') || undefined;

  useEffect(() => {
    Promise.all([getPendingReviews(), getPendingTransactions(), getCallQueues()])
      .then(([reviews, transactions, queues]) => {
        setPendingReviews(reviews);
        setPendingTransactions(transactions);
        setCallQueues(queues);
      })
      .catch((e) => setDashboardError(e.message));
  }, []);

  const {
    control,
    handleSubmit,
    formState: { isValid, errors },
  } = useForm<FormData>({ mode: 'onChange', defaultValues: { key: paramSearch } });

  const onSubmit = useCallback(
    (data: FormData) => {
      navigate({ search: `search=${data.key}` });

      const request = ++latestRequest.current;
      setIsLoading(true);
      setError(undefined);
      setSearchResult(undefined);

      search(data.key)
        .then((result) => request === latestRequest.current && setSearchResult(result))
        .catch((e) => request === latestRequest.current && setError(e.message))
        .finally(() => request === latestRequest.current && setIsLoading(false));
    },
    [navigate, search],
  );

  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;

  useEffect(() => {
    if (paramSearch) onSubmitRef.current({ key: paramSearch });
  }, [paramSearch]);

  useEffect(() => {
    if (paramSearch) return;

    const request = ++latestRequest.current;
    if (!paramTag) {
      setIsLoading(false);
      setError(undefined);
      setSearchResult(undefined);
      return;
    }

    setIsLoading(true);
    setError(undefined);
    setSearchResult(undefined);

    getTaggedUsersRef
      .current(paramTag)
      .then((result) => request === latestRequest.current && setSearchResult(result))
      .catch((e) => request === latestRequest.current && setError(e.message))
      .finally(() => request === latestRequest.current && setIsLoading(false));
  }, [paramTag, paramSearch]);

  function handleDownloadUserData(userId: number) {
    setDownloadingUserId(userId);
    setError(undefined);

    downloadUserFiles([userId])
      .catch((e) => setError(e.message))
      .finally(() => setDownloadingUserId(undefined));
  }

  const rules = Utils.createRules({ key: Validations.Required });

  const searchExamples = [
    { label: 'ID', example: '1' },
    { label: 'Email', example: 'user@example.com' },
    { label: 'Phone', example: '+xxxxxxxxxxx' },
    { label: 'IP address', example: '192.168.1.1' },
    { label: 'KYC hash', example: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx' },
    { label: 'Bank reference', example: 'xxxx-xxxx-xxxx' },
    { label: 'Referral code', example: 'xxx-xxx' },
    { label: 'Blockchain address', example: '0x... or bc1... etc.' },
    { label: 'Transaction ID', example: 'Blockchain TX hash' },
    { label: 'Name', example: 'Min. 2 characters' },
  ];

  const userTableData = [
    {
      key: 'userId',
      label: translate('screens/compliance', 'ID'),
      render: (u: UserSearchResult) => u.id,
    },
    {
      key: 'accountType',
      label: translate('screens/kyc', 'Account Type'),
      render: (u: UserSearchResult) => u.accountType ?? '-',
    },
    {
      key: 'kycLevel',
      label: translate('screens/compliance', 'KYC Level'),
      render: (u: UserSearchResult) => u.kycLevel ?? '-',
    },
    {
      key: 'name',
      label: translate('screens/kyc', 'Name'),
      render: (u: UserSearchResult) => u.name ?? '-',
    },
    {
      key: 'email',
      label: translate('screens/compliance', 'Email'),
      cellClassName: 'break-all',
      render: (u: UserSearchResult) => u.mail ?? '-',
    },
    {
      key: 'actions',
      label: '',
      cellClassName: 'whitespace-nowrap',
      render: (u: UserSearchResult) => (
        <div className="flex gap-2 justify-end items-center">
          <StyledIconButton
            icon={IconVariant.FILE}
            color={IconColor.BLUE}
            size={IconSize.SM}
            onClick={() => handleDownloadUserData(u.id)}
            isLoading={downloadingUserId === u.id}
          />
          <button
            className="px-2 py-1 text-xs font-medium text-white rounded transition-colors bg-dfxBlue-800 hover:bg-dfxBlue-800/80"
            onClick={() => navigate(`compliance/user/${u.id}/kyc`)}
          >
            KYC
          </button>
          <button
            className="px-2 py-1 text-xs font-medium bg-dfxBlue-800 text-white rounded hover:bg-dfxBlue-800/80 transition-colors"
            onClick={() => navigate(`compliance/user/${u.id}`)}
          >
            Details
          </button>
        </div>
      ),
    },
  ];

  const bankTxTableData = [
    {
      key: 'id',
      label: translate('screens/compliance', 'ID'),
      render: (b: BankTxSearchResult) => b.id,
    },
    {
      key: 'type',
      label: translate('screens/compliance', 'Type'),
      render: (b: BankTxSearchResult) => b.type,
    },
    {
      key: 'accountServiceRef',
      label: translate('screens/compliance', 'Account Service Ref'),
      render: (b: BankTxSearchResult) => b.accountServiceRef,
    },
    {
      key: 'amount',
      label: translate('screens/compliance', 'Amount'),
      render: (b: BankTxSearchResult) => `${b.amount} ${b.currency}`,
    },
    {
      key: 'name',
      label: translate('screens/compliance', 'User name'),
      render: (b: BankTxSearchResult) => b.name ?? '-',
    },
    {
      key: 'actions',
      label: '',
      render: (b: BankTxSearchResult) => (
        <div className="flex gap-2 justify-end items-center">
          <StyledIconButton
            icon={IconVariant.FORWARD}
            color={IconColor.BLUE}
            size={IconSize.SM}
            onClick={() => {
              cacheBankTx(b);
              navigate(`compliance/bank-tx/${b.id}`);
            }}
          />
        </div>
      ),
    },
  ];

  const transactionTableData = [
    {
      key: 'id',
      label: translate('screens/compliance', 'ID'),
      render: (t: TransactionSearchResult) => t.id,
    },
    {
      key: 'userDataId',
      label: translate('screens/compliance', 'UserData ID'),
      render: (t: TransactionSearchResult) => t.userDataId ?? '-',
    },
    {
      key: 'verifiedName',
      label: translate('screens/compliance', 'Verified name'),
      render: (t: TransactionSearchResult) => t.verifiedName ?? '-',
    },
    {
      key: 'type',
      label: translate('screens/compliance', 'Type'),
      render: (t: TransactionSearchResult) => t.type ?? t.sourceType,
    },
    {
      key: 'amountInChf',
      label: translate('screens/compliance', 'Amount (CHF)'),
      render: (t: TransactionSearchResult) => t.amountInChf ?? '-',
    },
    {
      key: 'amlCheck',
      label: translate('screens/compliance', 'AML check'),
      render: (t: TransactionSearchResult) => t.amlCheck ?? '-',
    },
    {
      key: 'created',
      label: translate('screens/compliance', 'Date'),
      render: (t: TransactionSearchResult) => formatSwissDate(t.created),
    },
    {
      key: 'actions',
      label: '',
      render: (t: TransactionSearchResult) =>
        t.userDataId != null ? (
          <div className="flex gap-2 justify-end items-center">
            <button
              className="px-2 py-1 text-xs font-medium bg-dfxBlue-800 text-white rounded hover:bg-dfxBlue-800/80 transition-colors"
              onClick={() => navigate(`compliance/user/${t.userDataId}`)}
            >
              {translate('screens/compliance', 'Customer')}
            </button>
          </div>
        ) : null,
    },
  ];

  useLayoutOptions({ title: translate('screens/compliance', 'Compliance') });

  return (
    <Form control={control} rules={rules} errors={errors} onSubmit={handleSubmit(onSubmit)} translate={translateError}>
      <StyledVerticalStack gap={6} full center>
        <div className="w-full">
          <div className="flex items-center gap-2 mb-1 pl-3">
            <label className="text-base font-semibold text-dfxBlue-800">
              {translate('screens/compliance', 'Database search')}
            </label>
            <StyledIconButton
              icon={showInfo ? IconVariant.INFO : IconVariant.INFO_OUTLINE}
              color={IconColor.DARK_GRAY}
              size={IconSize.SM}
              onClick={() => setShowInfo(!showInfo)}
            />
          </div>
          {showInfo && (
            <div className="mb-2">
              <StyledInfoText iconColor={IconColor.BLUE}>
                <div className="text-left">
                  <strong>Search by:</strong>
                  <ul className="mt-1 ml-4 list-disc text-left text-sm">
                    {searchExamples.map((e) => (
                      <li key={e.label}>
                        <strong>{e.label}:</strong> {e.example}
                      </li>
                    ))}
                  </ul>
                </div>
              </StyledInfoText>
            </div>
          )}
          <StyledInput
            name="key"
            type="text"
            hideLabel
            placeholder={translate('screens/kyc', 'example@mail.com')}
            full
          />
        </div>

        {error && (
          <div>
            <ErrorHint message={error} />
          </div>
        )}

        <StyledButton
          type="submit"
          label={translate('general/actions', 'Search')}
          onClick={handleSubmit(onSubmit)}
          width={StyledButtonWidth.FULL}
          disabled={!isValid}
          isLoading={isLoading}
        />
        {searchResult &&
          (searchResult.userDatas.length + searchResult.bankTx.length + (searchResult.transactions?.length ?? 0) > 0 ? (
            <>
              <div>
                <h1 className="text-dfxGray-700">{translate('screens/compliance', 'Matching Entries')}</h1>
                <p className="text-dfxGray-700">
                  ({translate('screens/compliance', 'found by {{type}}', { type: searchResult.type })})
                </p>
              </div>

              {searchResult.userDatas.length > 0 && (
                <div className="w-full">
                  <h2 className="text-dfxGray-700">{translate('screens/compliance', 'Customers')}</h2>
                  <div className="w-full overflow-x-auto">
                    <table className="w-full border-collapse bg-white rounded-lg shadow-sm">
                      <thead>
                        <tr className="bg-dfxGray-300">
                          {userTableData.map((column) => (
                            <th key={column.key} className="px-4 py-3 text-left text-sm font-semibold text-dfxBlue-800">
                              {column.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {searchResult.userDatas.map((u) => {
                          const isRedRow = [KycStatus.CHECK, KycStatus.REJECTED].includes(u.kycStatus);
                          return (
                            <tr
                              key={u.id}
                              className={`border-b border-dfxGray-300 transition-colors ${
                                isRedRow ? 'bg-dfxRed-100 hover:bg-dfxRed-150' : 'hover:bg-dfxGray-300'
                              }`}
                            >
                              {userTableData.map((column) => (
                                <td
                                  key={column.key}
                                  className={`px-4 py-3 text-left text-sm text-dfxBlue-800 ${
                                    'cellClassName' in column ? column.cellClassName : ''
                                  }`}
                                >
                                  {column.render(u)}
                                </td>
                              ))}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {searchResult.transactions && searchResult.transactions.length > 0 && (
                <div className="w-full">
                  <h2 className="text-dfxGray-700">{translate('screens/compliance', 'Transactions')}</h2>
                  <div className="w-full overflow-x-auto">
                    <table className="w-full border-collapse bg-white rounded-lg shadow-sm">
                      <thead>
                        <tr className="bg-dfxGray-300">
                          {transactionTableData.map((column) => (
                            <th key={column.key} className="px-4 py-3 text-left text-sm font-semibold text-dfxBlue-800">
                              {column.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {searchResult.transactions.map((t) => (
                          <tr key={t.id} className="border-b border-dfxGray-300 transition-colors hover:bg-dfxGray-300">
                            {transactionTableData.map((column) => (
                              <td key={column.key} className="px-4 py-3 text-left text-sm text-dfxBlue-800">
                                {column.render(t)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {searchResult.bankTx.length > 0 && (
                <div className="w-full">
                  <h2 className="text-dfxGray-700">{translate('screens/compliance', 'Bank Transactions')}</h2>
                  <div className="w-full overflow-x-auto">
                    <table className="w-full border-collapse bg-white rounded-lg shadow-sm">
                      <thead>
                        <tr className="bg-dfxGray-300">
                          {bankTxTableData.map((column) => (
                            <th key={column.key} className="px-4 py-3 text-left text-sm font-semibold text-dfxBlue-800">
                              {column.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {searchResult.bankTx.map((u) => (
                          <tr key={u.id} className="border-b border-dfxGray-300 transition-colors hover:bg-dfxGray-300">
                            {bankTxTableData.map((column) => (
                              <td key={column.key} className="px-4 py-3 text-left text-sm text-dfxBlue-800">
                                {column.render(u)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          ) : (
            <p className="text-dfxGray-700">{translate('screens/compliance', 'No entries found')}</p>
          ))}

        {dashboardError && <ErrorHint message={dashboardError} />}

        <PendingReviewsSection entries={pendingReviews} />
        <PendingTransactionsSection entries={pendingTransactions} />
        <CallQueuesSection entries={callQueues} />
        <QuickLinksSection />
      </StyledVerticalStack>
    </Form>
  );
}
