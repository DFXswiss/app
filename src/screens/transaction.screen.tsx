import {
  ApiError,
  Country,
  CryptoPaymentMethod,
  DetailTransaction,
  ExportFormat,
  FiatPaymentMethod,
  PdfDocument,
  SupportIssueReason,
  SupportIssueType,
  Transaction,
  TransactionFailureReason,
  TransactionRefundData,
  TransactionState,
  TransactionTarget,
  TransactionType,
  Utils,
  Validations,
  useSessionContext,
  useTransaction,
  useUserContext,
} from '@dfx.swiss/react';
import {
  AlignContent,
  AssetIconVariant,
  CopyButton,
  DfxAssetIcon,
  DfxIcon,
  Form,
  IconSize,
  IconVariant,
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledCollapsible,
  StyledDataTable,
  StyledDataTableExpandableRow,
  StyledDataTableRow,
  StyledDropdown,
  StyledHorizontalStack,
  StyledIconButton,
  StyledInput,
  StyledLink,
  StyledLoadingSpinner,
  StyledSearchDropdown,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import copy from 'copy-to-clipboard';
import { useEffect, useRef, useState, type JSX } from 'react';
import { useForm } from 'react-hook-form';
import { useLocation, useParams } from 'react-router-dom';
import CoinTracking from 'src/components/cointracking';
import { SubmitReason } from 'src/components/submit-reason';
import { useLayoutContext } from 'src/contexts/layout.context';
import { useWindowContext } from 'src/contexts/window.context';
import { ErrorHint } from '../components/error-hint';
import { PaymentFailureReasons, PaymentMethodLabels, toPaymentStateLabel } from '../config/labels';
import { useSettingsContext } from '../contexts/settings.context';
import { useBlockchain } from '../hooks/blockchain.hook';
import { useCountryField } from '../hooks/country-field.hook';
import { useUserGuard } from '../hooks/guard.hook';
import { useLayoutOptions } from '../hooks/layout-config.hook';
import { useNavigation } from '../hooks/navigation.hook';
import { useReportDisplayedError } from '../hooks/report-displayed-error.hook';
import { useTransactionGuest } from '../hooks/transaction-guest.hook';
import {
  BankAccountRejectionCode,
  BlockedBankRejection,
  findKnownRejection,
  isApiRejection,
  KnownRejectionType,
} from '../util/known-rejections';
import { getStoredPaymentDetailErrorMessage } from '../util/personal-iban';
import { canOpenInvoice, revealInvoicePdf } from '../util/transaction-invoice';
import { blankedAddress, formatSwissDateTimeWithSeconds } from '../util/utils';
import { ZipValidation } from '../util/validation-rules';

export enum ExportType {
  COMPACT = 'Compact',
  COIN_TRACKING = 'CoinTracking',
  CHAIN_REPORT = 'ChainReport',
}

export default function TransactionScreen(): JSX.Element {
  const { id, secret } = useParams();
  const { user } = useUserContext();
  const { isLoggedIn } = useSessionContext();
  const { pathname } = useLocation();
  const { navigate } = useNavigation();
  const { translate } = useSettingsContext();
  const { getTransactionCsv, getTransactionHistory } = useTransaction();
  const rootRef = useRef<HTMLDivElement>(null);

  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showCoinTracking, setShowCoinTracking] = useState(false);
  const [isCsvLoading, setIsCsvLoading] = useState<ExportType>();
  const [error, setError] = useState<string>();

  const transactionId = id && (id.startsWith('T') || id.startsWith('Q')) ? id : undefined;
  const actionSecret = secret && /^[0-9a-f]{64}$/.test(secret) ? secret : undefined;
  const isTransaction = transactionId != null;
  // Logged-in list refund opens /tx/:uid/refund without a mail secret; guest mail stays secret-only.
  const refundRoute =
    transactionId && pathname.includes('/refund') && (actionSecret || isLoggedIn)
      ? { id: transactionId, secret: actionSecret }
      : undefined;
  // isAssign stays secret-only (list assign already uses /tx/:numericId/assign)
  const assignRoute =
    transactionId && actionSecret && pathname.includes('/assign')
      ? { id: transactionId, secret: actionSecret }
      : undefined;

  async function exportCsv(type: ExportType) {
    if (!user) return;

    try {
      setIsCsvLoading(type);
      switch (type) {
        case ExportType.COMPACT:
          await getTransactionCsv().then((url) => window.open(url, '_blank'));
          break;
        case ExportType.COIN_TRACKING:
        case ExportType.CHAIN_REPORT:
          await getTransactionHistory(type, {
            userAddress: user.activeAddress?.address,
            format: ExportFormat.CSV,
          }).then((response) => {
            const blob = new Blob([response], { type: 'text/csv' });
            const url = URL.createObjectURL(blob);

            window.open(url, '_blank');
          });
      }
    } catch (e) {
      setError((e as ApiError).message ?? 'Unknown error');
    } finally {
      setIsCsvLoading(undefined);
      setShowExportMenu(false);
    }
  }

  const title = refundRoute
    ? translate('screens/payment', 'Transaction refund')
    : assignRoute
      ? translate('screens/payment', 'Assign transaction')
      : isTransaction
        ? translate('screens/payment', 'Transaction status')
        : showCoinTracking
          ? translate('screens/payment', 'Cointracking Link (read rights)')
          : translate('screens/payment', 'Transactions');

  const onBack =
    assignRoute || refundRoute
      ? () => {
          setError(undefined);
          navigate(`/tx/${transactionId}`);
        }
      : isTransaction || error
        ? () => {
            setError(undefined);
            navigate('/tx');
          }
        : showCoinTracking
          ? () => setShowCoinTracking(false)
          : undefined;

  useLayoutOptions({ title, onBack });

  return (
    <>
      {error ? (
        <ErrorHint message={error} />
      ) : refundRoute ? (
        <TransactionRefund id={refundRoute.id} secret={refundRoute.secret} setError={setError} />
      ) : assignRoute ? (
        <TransactionAssign id={assignRoute.id} secret={assignRoute.secret} setError={setError} />
      ) : isTransaction ? (
        <TransactionStatus setError={setError} />
      ) : showCoinTracking ? (
        <CoinTracking rootRef={rootRef} />
      ) : (
        <>
          <StyledButton
            color={StyledButtonColor.STURDY_WHITE}
            width={StyledButtonWidth.FULL}
            label={translate('screens/payment', 'Cointracking')}
            onClick={() => setShowCoinTracking(!showCoinTracking)}
          />
          <StyledButton
            color={StyledButtonColor.STURDY_WHITE}
            width={StyledButtonWidth.FULL}
            label={translate('screens/payment', 'Export CSV')}
            icon={showExportMenu ? IconVariant.EXPAND_LESS : IconVariant.EXPAND_MORE}
            iconAfterLabel
            onClick={() => setShowExportMenu((prev) => !prev)}
          />
          {!!showExportMenu && (
            <StyledVerticalStack full gap={2} className="border-2 rounded-md border-dfxGray-300 p-2">
              <StyledButton
                color={StyledButtonColor.WHITE}
                width={StyledButtonWidth.FULL}
                label={translate('screens/payment', 'Compact')}
                isLoading={isCsvLoading === ExportType.COMPACT}
                onClick={() => exportCsv(ExportType.COMPACT)}
              />
              <StyledButton
                color={StyledButtonColor.WHITE}
                width={StyledButtonWidth.FULL}
                label={translate('screens/payment', 'CoinTracking')}
                isLoading={isCsvLoading === ExportType.COIN_TRACKING}
                onClick={() => exportCsv(ExportType.COIN_TRACKING)}
                hidden={!user?.activeAddress}
              />
              <StyledButton
                color={StyledButtonColor.WHITE}
                width={StyledButtonWidth.FULL}
                label={translate('screens/payment', 'Chain-Report')}
                isLoading={isCsvLoading === ExportType.CHAIN_REPORT}
                onClick={() => exportCsv(ExportType.CHAIN_REPORT)}
                hidden={!user?.activeAddress}
              />
            </StyledVerticalStack>
          )}

          <TransactionList isSupport={false} setError={setError} />
        </>
      )}
    </>
  );
}

interface TransactionStatusProps {
  setError: (error: string) => void;
}

// The first load of the status page is asked again by itself after a failed answer that can pass (a network error or a
// 5xx): once after each of these waits, never after another answer, and no more once the page is gone or shows another
// transaction. Every later read of the status keeps its one attempt.
export const STATUS_FIRST_LOAD_RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000, 4_000, 8_000, 15_000];

function canPass(error: unknown): boolean {
  const status = (error as { statusCode?: unknown } | undefined)?.statusCode;
  return status === 0 || (typeof status === 'number' && status >= 500 && status < 600);
}

// Resolves with the first answer of `read` and rejects with its last failure while `isWanted` says so. Afterwards it
// asks no more and stays open: neither an answer nor a failure reaches a page that is gone.
async function firstLoad<T>(read: () => Promise<T>, isWanted: () => boolean): Promise<T> {
  const dropped = new Promise<never>(() => undefined);

  for (let attempt = 0; ; attempt++) {
    try {
      const answer = await read();
      return isWanted() ? answer : dropped;
    } catch (error) {
      if (!isWanted()) return dropped;
      const delay = STATUS_FIRST_LOAD_RETRY_DELAYS_MS[attempt];
      if (delay === undefined || !canPass(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
      if (!isWanted()) return dropped;
    }
  }
}

function TransactionStatus({ setError }: TransactionStatusProps): JSX.Element {
  const { navigate } = useNavigation();
  const { translate } = useSettingsContext();
  const { id, secret } = useParams();
  const { getTransactionByUid } = useTransaction();
  const { user } = useUserContext();

  const hasActionSecret = !!secret && /^[0-9a-f]{64}$/.test(secret);
  const isRealUnit = user?.activeAddress?.wallet?.startsWith('RealUnit') ?? false;

  const [transaction, setTransaction] = useState<Transaction>();
  // the first load of the transaction shown: every read shares it until it has answered
  const first = useRef<{ id: string; load: Promise<Transaction> } | undefined>(undefined);
  // the transaction whose first load has answered
  const loaded = useRef<string | undefined>(undefined);
  const shown = useRef(id);
  shown.current = id;
  const isThere = useRef(true);
  useEffect(() => {
    isThere.current = true;
    return () => {
      isThere.current = false;
    };
  }, []);

  function readStatus(uid: string): Promise<Transaction> {
    if (loaded.current === uid) return getTransactionByUid(uid);

    if (first.current?.id !== uid) {
      const isWanted = () => isThere.current && shown.current === uid;
      const load = firstLoad(() => getTransactionByUid(uid), isWanted).then((answer) => {
        loaded.current = uid;
        return answer;
      });
      first.current = { id: uid, load };
    }
    return first.current.load;
  }

  useEffect(() => {
    const fetchTransaction = () => {
      if (id && transaction?.state !== TransactionState.COMPLETED && transaction?.state !== TransactionState.RETURNED) {
        readStatus(id)
          .then(setTransaction)
          .catch((error: ApiError) => setError(error.message ?? 'Unknown error'));
      }
    };

    fetchTransaction();
    const interval = setInterval(fetchTransaction, 10000);

    return () => clearInterval(interval);
  }, [id, transaction?.state]);

  function handleTransactionNavigation(path: string) {
    navigate(path);
  }

  return transaction ? (
    <StyledVerticalStack gap={6} full>
      <TxInfo tx={transaction} showUserDetails={false} />

      <StyledVerticalStack gap={4} full>
        {transaction.state === TransactionState.UNASSIGNED && hasActionSecret && (
          <StyledButton
            label={translate('screens/payment', 'Assign transaction')}
            onClick={() => handleTransactionNavigation(`/tx/${transaction.uid}/${secret}/assign`)}
            width={StyledButtonWidth.FULL}
          />
        )}
        {[
          TransactionState.FAILED,
          TransactionState.CHECK_PENDING,
          TransactionState.KYC_REQUIRED,
          TransactionState.LIMIT_EXCEEDED,
          TransactionState.UNASSIGNED,
        ].includes(transaction.state) &&
          ![TransactionFailureReason.BANK_RELEASE_PENDING, TransactionFailureReason.INPUT_NOT_CONFIRMED].includes(
            transaction.reason,
          ) &&
          !transaction.chargebackAmount &&
          !isRealUnit && (
            <>
              {hasActionSecret && (
                <StyledButton
                  className="dfx-wallet-danger"
                  label={translate(
                    'general/actions',
                    transaction.state === TransactionState.FAILED ? 'Confirm refund' : 'Request refund',
                  )}
                  onClick={() => handleTransactionNavigation(`/tx/${transaction.uid}/${secret}/refund`)}
                />
              )}
              <StyledButton
                label={translate('general/actions', 'Create support ticket')}
                onClick={() =>
                  handleTransactionNavigation(`/support/issue?issue-type=TransactionIssue&tx=${transaction.uid}`)
                }
                color={StyledButtonColor.STURDY_WHITE}
              />
            </>
          )}
      </StyledVerticalStack>
    </StyledVerticalStack>
  ) : (
    <StyledLoadingSpinner size={SpinnerSize.LG} />
  );
}

interface RefundDetails extends TransactionRefundData {
  refundTarget?: string;
}

interface FormData {
  refundAddress: string;
  iban: string;
  creditorName: string;
  creditorStreet: string;
  creditorHouseNumber: string;
  creditorZip: string;
  creditorCity: string;
  creditorCountry: Country;
}

interface TransactionRefundProps {
  id: string;
  secret?: string;
  setError: (error: string) => void;
}

function TransactionRefund({ id, secret, setError }: TransactionRefundProps): JSX.Element {
  const { state } = useLocation();
  const { navigate } = useNavigation();
  const { translate, translateError, allowedCountries } = useSettingsContext();
  const countryField = useCountryField(allowedCountries);
  const { rootRef } = useLayoutContext();
  const { isLoggedIn } = useSessionContext();
  const { getTransactionByUid, getTransactionRefund, setTransactionRefundTarget } = useTransaction();
  const { getRefund, setRefund } = useTransactionGuest();
  const refetchTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const [isLoading, setIsLoading] = useState(false);
  const [refundDetails, setRefundDetails] = useState<RefundDetails>();
  const [transaction, setTransaction] = useState<Transaction>();
  const [localError, setLocalError] = useState<string>();
  const [rejectionMessage, setRejectionMessage] = useState<string>();

  useReportDisplayedError(rejectionMessage, KnownRejectionType);

  const isBuy = transaction?.type === TransactionType.BUY;
  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitted },
  } = useForm<FormData>({ mode: 'onTouched', defaultValues: { iban: state?.newIban } });

  useEffect(() => {
    if (!transaction) {
      getTransactionByUid(id)
        .then(setTransaction)
        .catch((error: ApiError) => setError(error.message ?? 'Unknown error'));
    }
  }, [id, transaction]);

  useEffect(() => {
    async function fetchRefund(refundId: string, tx: Transaction) {
      // Guest money APIs require a valid action secret; do not fall through without one.
      const loadRefund = secret
        ? getRefund(refundId, secret)
        : isLoggedIn && typeof tx.id === 'number'
          ? getTransactionRefund(tx.id)
          : undefined;

      if (!loadRefund) return;

      loadRefund
        .then((response) => {
          setRefundDetails(response);
          if (response.expiryDate) {
            const timeout = new Date(response.expiryDate).getTime() - Date.now();
            if (refetchTimeout.current) clearTimeout(refetchTimeout.current);
            refetchTimeout.current = setTimeout(() => fetchRefund(refundId, tx), timeout > 0 ? timeout : 0);
          }
        })
        .catch((error: ApiError) => setError(error.message ?? 'Unknown error'));
    }

    if (transaction) fetchRefund(id, transaction);

    return () => {
      if (refetchTimeout.current) clearTimeout(refetchTimeout.current);
    };
  }, [transaction, id, secret, isLoggedIn]);

  // Bank refund = BUY transaction with non-card payment method
  const isBankRefund = isBuy && transaction?.inputPaymentMethod !== FiatPaymentMethod.CARD;

  // Validation rules based on refund type:
  // - refundAddress: only required for crypto refunds (not isBuy)
  // - iban/creditorName: only required for bank refunds if not already fixed from bankTx
  // - creditorStreet/zip/city/country: only required for bank refunds
  const rules = Utils.createRules({
    refundAddress: !isBuy && !refundDetails?.refundTarget ? Validations.Required : undefined,
    iban: !isBankRefund || refundDetails?.refundTarget ? undefined : Validations.Required,
    creditorName:
      !isBankRefund || (refundDetails?.bankDetails?.name?.trim() && refundDetails?.refundTarget)
        ? undefined
        : Validations.Required,
    creditorStreet: isBankRefund ? Validations.Required : undefined,
    creditorZip: isBankRefund ? ZipValidation : undefined,
    creditorCity: isBankRefund ? Validations.Required : undefined,
    creditorCountry: isBankRefund ? Validations.Required : undefined,
  });

  async function onSubmit(data: FormData) {
    setIsLoading(true);
    setLocalError(undefined);

    try {
      const formTarget = isBuy ? (data.iban ?? '') : data.refundAddress;

      const refundName = !refundDetails?.refundTarget
        ? data.creditorName
        : (refundDetails?.bankDetails?.name ?? data.creditorName);

      const payload = {
        refundTarget: !isBuy || (isBankRefund && !refundDetails?.refundTarget) ? formTarget : undefined,
        creditorData: isBankRefund
          ? {
              name: refundName,
              address: data.creditorStreet,
              houseNumber: data.creditorHouseNumber || undefined,
              zip: data.creditorZip,
              city: data.creditorCity,
              country: data.creditorCountry?.symbol,
            }
          : undefined,
      };

      if (secret) {
        await setRefund(id, secret, payload);
      } else if (isLoggedIn && typeof transaction?.id === 'number') {
        await setTransactionRefundTarget(transaction.id, payload);
      } else {
        // Guest money APIs require a valid action secret; do not fall through without one.
        return;
      }
      navigate(`/tx/${id}`);
    } catch (e) {
      const error = e as ApiError;
      const isBlockedBank = findKnownRejection(error.message ?? '', error.code) === BlockedBankRejection;
      setRejectionMessage(isBlockedBank ? error.message : undefined);

      if (isApiRejection(error, BankAccountRejectionCode.MULTI_ACCOUNT_IBAN)) {
        // Use local error to keep the form visible (setError would replace the entire form)
        setLocalError(
          translate('screens/payment', 'This IBAN cannot be used for refunds. Please select a personal bank account.'),
        );
      } else if (isBlockedBank) {
        setLocalError(translate('general/errors', BlockedBankRejection.hint));
      } else {
        setError(error.message ?? 'Unknown error');
      }
    } finally {
      setIsLoading(false);
    }
  }

  return refundDetails && transaction ? (
    <StyledVerticalStack gap={6} full>
      <StyledDataTable alignContent={AlignContent.RIGHT} showBorder minWidth={false}>
        <StyledDataTableRow label={translate('screens/payment', 'Transaction amount')}>
          <p>
            {refundDetails.inputAmount} {refundDetails.inputAsset.name}
          </p>
        </StyledDataTableRow>
        <StyledDataTableRow label={translate('screens/payment', 'DFX fee')}>
          <p>
            {refundDetails.fee.dfx} {refundDetails.refundAsset.name}
          </p>
        </StyledDataTableRow>
        <StyledDataTableRow label={translate('screens/payment', 'Bank fee')}>
          <p>
            {refundDetails.fee.bank} {refundDetails.refundAsset.name}
          </p>
        </StyledDataTableRow>
        <StyledDataTableRow label={translate('screens/payment', 'Network fee')}>
          <p>
            {refundDetails.fee.network} {refundDetails.refundAsset.name}
          </p>
        </StyledDataTableRow>
        <StyledDataTableRow
          label={translate('screens/payment', 'Refund amount')}
          infoText={translate('screens/payment', 'Refund amount is the transaction amount minus the fee.')}
        >
          <p>
            {refundDetails.refundAmount} {refundDetails.refundAsset.name}
          </p>
        </StyledDataTableRow>
        {refundDetails.bankDetails?.name && (
          <StyledDataTableRow label={translate('screens/payment', 'Name')}>
            <p>{refundDetails.bankDetails.name}</p>
          </StyledDataTableRow>
        )}
        {(refundDetails.bankDetails?.address || refundDetails.bankDetails?.houseNumber) && (
          <StyledDataTableRow label={translate('screens/payment', 'Address')}>
            <p>
              {[refundDetails.bankDetails.address, refundDetails.bankDetails.houseNumber].filter(Boolean).join(' ')}
            </p>
          </StyledDataTableRow>
        )}
        {(refundDetails.bankDetails?.zip || refundDetails.bankDetails?.city) && (
          <StyledDataTableRow label={translate('screens/payment', 'City')}>
            <p>{[refundDetails.bankDetails.zip, refundDetails.bankDetails.city].filter(Boolean).join(' ')}</p>
          </StyledDataTableRow>
        )}
        {refundDetails.bankDetails?.country && (
          <StyledDataTableRow label={translate('screens/payment', 'Country')}>
            <p>{refundDetails.bankDetails.country}</p>
          </StyledDataTableRow>
        )}
        {refundDetails.bankDetails?.iban && (
          <StyledDataTableRow label={translate('screens/payment', 'IBAN')}>
            <p>{Utils.formatIban(refundDetails.bankDetails.iban) ?? refundDetails.bankDetails.iban}</p>
          </StyledDataTableRow>
        )}
        {refundDetails.bankDetails?.bic && (
          <StyledDataTableRow label={translate('screens/payment', 'BIC')}>
            <p>{refundDetails.bankDetails.bic}</p>
          </StyledDataTableRow>
        )}
      </StyledDataTable>
      <Form control={control} rules={rules} errors={errors} translate={translateError}>
        <StyledVerticalStack gap={6} full>
          {!refundDetails.refundTarget && !isBuy && (
            <StyledInput
              name="refundAddress"
              label={translate('screens/payment', 'Chargeback address')}
              placeholder={translate('screens/payment', 'Chargeback address')}
              full
            />
          )}
          {transaction.inputPaymentMethod !== FiatPaymentMethod.CARD && isBuy && (
            <>
              {!refundDetails.refundTarget && (
                <StyledInput
                  name="iban"
                  autocomplete="iban"
                  label={translate('screens/payment', 'Chargeback IBAN')}
                  placeholder="XX XXXX XXXX XXXX XXXX X"
                  full
                />
              )}
              {/* Name input only when no fixed bankDetails.name OR when IBAN override needed */}
              {(!refundDetails.bankDetails?.name || !refundDetails.refundTarget) && (
                <StyledInput
                  name="creditorName"
                  autocomplete="name"
                  label={translate('screens/kyc', 'Name')}
                  placeholder={translate('screens/kyc', 'John Doe')}
                  full
                  smallLabel
                />
              )}
              {/* Address fields are always required for bank refunds */}
              <StyledHorizontalStack gap={2}>
                <StyledInput
                  name="creditorStreet"
                  autocomplete="street"
                  label={translate('screens/kyc', 'Street')}
                  placeholder={translate('screens/kyc', 'Street')}
                  full
                  smallLabel
                />
                <StyledInput
                  name="creditorHouseNumber"
                  autocomplete="house-number"
                  label={translate('screens/kyc', 'House nr.')}
                  placeholder="xx"
                  small
                  smallLabel
                />
              </StyledHorizontalStack>
              <StyledHorizontalStack gap={2}>
                <StyledInput
                  name="creditorZip"
                  autocomplete="zip"
                  label={translate('screens/kyc', 'ZIP code')}
                  placeholder="12345"
                  small
                  smallLabel
                />
                <StyledInput
                  name="creditorCity"
                  autocomplete="city"
                  label={translate('screens/kyc', 'City')}
                  placeholder={translate('screens/kyc', 'City')}
                  full
                  smallLabel
                />
              </StyledHorizontalStack>
              <StyledSearchDropdown<Country>
                rootRef={rootRef}
                name="creditorCountry"
                autocomplete="country"
                label={translate('screens/kyc', 'Country')}
                placeholder={translate('general/actions', 'Select') + '...'}
                {...countryField}
                smallLabel
              />
            </>
          )}
          {localError && <p className="text-dfxRed-100 text-center">{localError}</p>}
          <SubmitReason isSubmitted={isSubmitted} errors={errors} />
          <StyledButton
            className="dfx-wallet-danger"
            type="submit"
            label={translate(
              'general/actions',
              transaction.state === TransactionState.FAILED ? 'Confirm refund' : 'Request refund',
            )}
            onClick={handleSubmit((data) => onSubmit(data))}
            width={StyledButtonWidth.FULL}
            isLoading={isLoading}
          />
        </StyledVerticalStack>
      </Form>
    </StyledVerticalStack>
  ) : (
    <StyledLoadingSpinner size={SpinnerSize.LG} />
  );
}

interface TransactionAssignProps extends TransactionStatusProps {
  id: string;
  secret: string;
}

function TransactionAssign({ id, secret, setError }: TransactionAssignProps): JSX.Element {
  const { navigate } = useNavigation();
  const { translate } = useSettingsContext();
  const { rootRef } = useLayoutContext();
  const { toString } = useBlockchain();
  const { width } = useWindowContext();
  const { getTargets, setTarget } = useTransactionGuest();

  const [targets, setTargets] = useState<TransactionTarget[]>();
  const [isSubmitting, setIsSubmitting] = useState(false);

  const {
    control,
    handleSubmit,
    setValue,
    formState: { isValid, errors },
  } = useForm<{ target: TransactionTarget }>();

  const rules = Utils.createRules({
    target: Validations.Required,
  });

  useEffect(() => {
    getTargets(id, secret)
      .then((list) => {
        setTargets(list);
        if (list.length === 1) setValue('target', list[0]);
      })
      .catch((error: ApiError) => setError(error.message ?? 'Unknown error'));
  }, [id, secret]);

  async function onSubmit({ target }: { target: TransactionTarget }) {
    setIsSubmitting(true);
    try {
      await setTarget(id, secret, target.id);
      navigate(`/tx/${id}`);
    } catch (error) {
      setError((error as ApiError).message ?? 'Unknown error');
    } finally {
      setIsSubmitting(false);
    }
  }

  return targets ? (
    <Form control={control} errors={errors} rules={rules}>
      <StyledVerticalStack gap={3} full>
        <p className="text-dfxGray-700">{translate('screens/payment', 'Remittance info')}</p>
        <StyledDropdown<TransactionTarget>
          rootRef={rootRef}
          items={targets}
          labelFunc={(item) => `${item.bankUsage}`}
          placeholder={translate('general/actions', 'Select') + '...'}
          descriptionFunc={(item) =>
            `${toString(item.asset.blockchain)}/${item.asset.name} ${blankedAddress(item.address, { width })}`
          }
          full
          name="target"
        />
        <StyledButton
          type="submit"
          isLoading={isSubmitting}
          disabled={!isValid}
          label={translate('screens/payment', 'Assign transaction')}
          onClick={handleSubmit(onSubmit)}
        />
      </StyledVerticalStack>
    </Form>
  ) : (
    <StyledLoadingSpinner size={SpinnerSize.LG} />
  );
}

interface TransactionListProps extends TransactionStatusProps {
  isSupport: boolean;
  onSelectTransaction?: (txUid: string, state: TransactionState) => void;
}

export function TransactionList({ isSupport, setError, onSelectTransaction }: TransactionListProps): JSX.Element {
  useUserGuard('/login');

  const { navigate } = useNavigation();
  const { translate } = useSettingsContext();
  const { getDetailTransactions, getUnassignedTransactions, getTransactionTargets, setTransactionTarget } =
    useTransaction();
  const { isLoggedIn } = useSessionContext();
  const { user } = useUserContext();
  const { id } = useParams();
  const { toString } = useBlockchain();
  const { pathname } = useLocation();
  const { rootRef } = useLayoutContext();
  const { getTransactionInvoice, getTransactionReceipt } = useTransaction();

  const isRealUnit = user?.activeAddress?.wallet?.startsWith('RealUnit') ?? false;

  const { width } = useWindowContext();
  const txRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const [transactions, setTransactions] = useState<Record<string, DetailTransaction[]>>();
  const [transactionTargets, setTransactionTargets] = useState<TransactionTarget[]>();
  const [isTargetsLoading, setIsTargetsLoading] = useState(false);
  const [isTransactionLoading, setIsTransactionLoading] = useState(false);
  const [editTransaction, setEditTransaction] = useState<number>();
  const [isInvoiceLoading, setIsInvoiceLoading] = useState<string>();
  const [isReceiptLoading, setIsReceiptLoading] = useState<number>();
  // Visible error for invoice/receipt PDF loads (must not be silently swallowed).
  // Keyed by tx.uid (invoice) or String(tx.id) (receipt) so the hint only shows on the row that failed.
  const [documentError, setDocumentError] = useState<{ key: string; message: string }>();

  useEffect(() => {
    if (id) setTimeout(() => txRefs.current[id]?.scrollIntoView());
  }, [id, transactions]);

  useEffect(() => {
    if (isLoggedIn)
      loadTransactions().then(() => {
        if (id && pathname.includes('/assign')) assignTransaction(+id);
      });
  }, [isLoggedIn]);

  function loadTransactions(): Promise<void> {
    setTransactions(undefined);

    return Promise.all([getDetailTransactions(), getUnassignedTransactions()])
      .then((tx) => {
        const list = tx.flat().sort((a, b) => (new Date(b.date) > new Date(a.date) ? 1 : -1)) as DetailTransaction[];
        const map = list.reduce(
          (map, tx) => {
            const date = new Date(tx.date);
            const key = `${date.getFullYear()} - ${date.getMonth() + 1}`;
            map[key] = (map[key] ?? []).concat(tx);
            return map;
          },
          {} as Record<string, DetailTransaction[]>,
        );
        setTransactions(map);
      })
      .catch((error: ApiError) => setError(error.message ?? 'Unknown error'));
  }

  const {
    control,
    handleSubmit,
    reset,
    setValue,
    formState: { isValid, errors },
  } = useForm<{ target: TransactionTarget }>();

  const rules = Utils.createRules({
    target: Validations.Required,
  });

  async function assignTransaction(txId: number) {
    let targets = transactionTargets;

    if (!targets) {
      setIsTargetsLoading(true);
      try {
        targets = await getTransactionTargets();
        setTransactionTargets(targets);
      } catch (error) {
        setError((error as ApiError).message ?? 'Unknown error');
        return;
      } finally {
        setIsTargetsLoading(false);
      }
    }

    // the cached list outlives the reset() of a previous assignment, so the single-target
    // preselection has to run on every open, not only on the fetch
    if (targets.length === 1) setValue('target', targets[0]);

    setEditTransaction(txId);
  }

  async function submitAssignment({ target }: { target: TransactionTarget }, txId: number) {
    setIsTransactionLoading(true);
    setTransactionTarget(txId, target.id)
      .then(() => {
        loadTransactions();
        setEditTransaction(undefined);
        reset();
      })
      .catch((error: ApiError) => setError(error.message ?? 'Unknown error'))
      .finally(() => setIsTransactionLoading(false));
  }

  const transactionList = transactions && Object.entries(transactions);

  return (
    <StyledVerticalStack gap={4} full center>
      <StyledButton
        className="dfx-wallet-danger"
        label={translate('screens/payment', 'My transaction is missing')}
        onClick={() =>
          navigate(
            `/support/issue?issue-type=${SupportIssueType.TRANSACTION_ISSUE}&reason=${SupportIssueReason.TRANSACTION_MISSING}`,
          )
        }
        width={StyledButtonWidth.FULL}
      />
      <StyledVerticalStack full center className="pt-2.5">
        <div className="relative w-full">
          <h2 className="text-dfxGray-700 mb-2 flex-1">{translate('screens/payment', 'Your Transactions')}</h2>

          {transactions && (
            <div className="absolute right-0 top-1">
              <StyledIconButton onClick={loadTransactions} icon={IconVariant.RELOAD} />
            </div>
          )}
        </div>

        {transactionList ? (
          transactionList.length === 0 ? (
            <p className="text-dfxGray-700">{translate('screens/payment', 'No transactions found')}</p>
          ) : (
            transactionList.map(([date, list]) => (
              <div key={date} className="w-full mb-2">
                <p className="text-dfxGray-700">{date}</p>
                <StyledVerticalStack gap={2} full>
                  {list.map((tx) => {
                    const isUnassigned = tx.state === TransactionState.UNASSIGNED;
                    const txId = tx.id;

                    const icon = isUnassigned
                      ? undefined
                      : (tx.type === TransactionType.SELL
                          ? [tx.inputAsset, tx.outputAsset]
                          : [tx.outputAsset, tx.inputAsset]
                        )
                          .map((a) =>
                            Object.values(AssetIconVariant).find((icon) => a === icon || a?.replace(/^d/, '') === icon),
                          )
                          .find((a) => a);

                    return (
                      <div
                        key={tx.uid}
                        ref={(el) => {
                          tx.id && (txRefs.current[tx.id] = el);
                          txRefs.current[tx.uid] = el;
                        }}
                      >
                        <StyledCollapsible
                          full
                          isExpanded={id ? [`${tx.id}`, tx.uid].includes(id) : undefined}
                          titleContent={
                            <div className="flex flex-row gap-2 items-center">
                              {icon ? (
                                <DfxAssetIcon asset={icon} />
                              ) : (
                                <DfxIcon icon={IconVariant.HELP} size={IconSize.LG} />
                              )}
                              <div className="flex flex-col items-start text-left">
                                <div className="font-bold leading-none">{translate('screens/payment', tx.type)}</div>
                                <div className={`leading-none ${isUnassigned && 'text-dfxRed-100'}`}>
                                  {translate('screens/payment', toPaymentStateLabel(tx.state))}
                                </div>
                              </div>
                              <div className="ml-auto">
                                {tx.inputAsset ? `${tx.inputAmount ?? ''} ${tx.inputAsset}` : ''}
                                {tx.inputAsset && tx.outputAsset ? ' → ' : ''}
                                {tx.outputAsset ? `${tx.outputAmount ?? ''} ${tx.outputAsset}` : ''}
                              </div>
                            </div>
                          }
                        >
                          <StyledVerticalStack full gap={4}>
                            <TxInfo tx={tx} showUserDetails={true} />

                            {/* The SDK types id as optional: without this guard, undefined === undefined
                                would open the form on the first render. */}
                            {isUnassigned &&
                              (txId != null && editTransaction === txId && transactionTargets ? (
                                <Form control={control} errors={errors} rules={rules}>
                                  <StyledVerticalStack gap={3} full>
                                    <p className="text-dfxGray-700 mt-4">
                                      {translate('screens/payment', 'Remittance info')}
                                    </p>
                                    <StyledDropdown<TransactionTarget>
                                      rootRef={rootRef}
                                      items={transactionTargets}
                                      labelFunc={(item) => `${item.bankUsage}`}
                                      placeholder={translate('general/actions', 'Select') + '...'}
                                      descriptionFunc={(item) =>
                                        `${toString(item.asset.blockchain)}/${item.asset.name} ${blankedAddress(
                                          item.address,
                                          { width },
                                        )}`
                                      }
                                      full
                                      name="target"
                                    />
                                    <StyledButton
                                      type="submit"
                                      isLoading={isTransactionLoading}
                                      disabled={!isValid}
                                      label={translate('screens/payment', 'Assign transaction')}
                                      onClick={handleSubmit((data) => submitAssignment(data, txId))}
                                    />
                                  </StyledVerticalStack>
                                </Form>
                              ) : (
                                <StyledButton
                                  isLoading={isTargetsLoading}
                                  label={translate('screens/payment', 'Assign transaction')}
                                  onClick={() => tx.id && assignTransaction(tx.id)}
                                />
                              ))}
                            <StyledButton
                              label={translate('screens/payment', 'Show on block explorer')}
                              onClick={() => window.open(tx.outputTxUrl, '_blank', 'noreferrer')}
                              hidden={!tx.outputTxUrl}
                            />
                            <StyledButton
                              label={translate('general/actions', 'Open invoice')}
                              onClick={() => {
                                const preview = window.open('about:blank');
                                setIsInvoiceLoading(tx.uid);
                                setDocumentError(undefined);
                                getTransactionInvoice(tx.uid)
                                  .then((response: PdfDocument) => {
                                    revealInvoicePdf(response.pdfData, preview);
                                  })
                                  .catch((error: ApiError) => {
                                    preview?.close();
                                    const storedDetailErrorText = getStoredPaymentDetailErrorMessage(error.message);
                                    setDocumentError({
                                      key: tx.uid,
                                      message: storedDetailErrorText
                                        ? translate('screens/payment', storedDetailErrorText)
                                        : error.message,
                                    });
                                  })
                                  .finally(() => setIsInvoiceLoading(undefined));
                              }}
                              isLoading={isInvoiceLoading === tx.uid}
                              color={StyledButtonColor.STURDY_WHITE}
                              hidden={isSupport || !canOpenInvoice(tx)}
                            />
                            {typeof txId === 'number' && (
                              <StyledButton
                                label={translate('general/actions', 'Open receipt')}
                                onClick={() => {
                                  const preview = window.open('about:blank');
                                  setIsReceiptLoading(txId);
                                  setDocumentError(undefined);
                                  getTransactionReceipt(txId)
                                    .then((response: PdfDocument) => {
                                      revealInvoicePdf(response.pdfData, preview);
                                    })
                                    .catch((error: ApiError) => {
                                      preview?.close();
                                      const storedDetailErrorText = getStoredPaymentDetailErrorMessage(error.message);
                                      setDocumentError({
                                        key: String(txId),
                                        message: storedDetailErrorText
                                          ? translate('screens/payment', storedDetailErrorText)
                                          : error.message,
                                      });
                                    })
                                    .finally(() => setIsReceiptLoading(undefined));
                                }}
                                hidden={isSupport || tx.state !== TransactionState.COMPLETED}
                                isLoading={isReceiptLoading === tx.id}
                                color={StyledButtonColor.STURDY_WHITE}
                              />
                            )}
                            {documentError && (documentError.key === tx.uid || documentError.key === String(tx.id)) && (
                              <ErrorHint message={documentError.message} />
                            )}
                            <StyledButton
                              label={translate(
                                'general/actions',
                                tx.state === TransactionState.FAILED ? 'Confirm refund' : 'Request refund',
                              )}
                              color={StyledButtonColor.STURDY_WHITE}
                              onClick={() => navigate(`/tx/${tx.uid}/refund`)}
                              hidden={
                                ![
                                  TransactionState.FAILED,
                                  TransactionState.CHECK_PENDING,
                                  TransactionState.KYC_REQUIRED,
                                  TransactionState.LIMIT_EXCEEDED,
                                  TransactionState.UNASSIGNED,
                                ].includes(tx.state) ||
                                [
                                  TransactionFailureReason.BANK_RELEASE_PENDING,
                                  TransactionFailureReason.INPUT_NOT_CONFIRMED,
                                ].includes(tx.reason) ||
                                !!tx.chargebackAmount ||
                                isRealUnit
                              }
                            />
                            <StyledButton
                              label={translate('screens/kyc', 'Increase limit')}
                              color={StyledButtonColor.STURDY_WHITE}
                              onClick={() => navigate(`/support/issue?issue-type=LimitRequest`)}
                              hidden={tx.state !== TransactionState.LIMIT_EXCEEDED || isSupport}
                            />
                            {tx.state === TransactionState.KYC_REQUIRED && (
                              <StyledButton
                                label={translate('screens/kyc', 'Complete KYC')}
                                onClick={() => navigate('/kyc')}
                              />
                            )}
                            {isSupport && (
                              <StyledButton
                                color={StyledButtonColor.STURDY_WHITE}
                                label={translate('general/actions', 'Select')}
                                onClick={() => onSelectTransaction && onSelectTransaction(tx.uid, tx.state)}
                              />
                            )}
                          </StyledVerticalStack>
                        </StyledCollapsible>
                      </div>
                    );
                  })}
                </StyledVerticalStack>
              </div>
            ))
          )
        ) : (
          <StyledLoadingSpinner size={SpinnerSize.LG} />
        )}
      </StyledVerticalStack>
    </StyledVerticalStack>
  );
}

interface TxInfoProps {
  tx: DetailTransaction;
  showUserDetails: boolean;
}

export function TxInfo({ tx, showUserDetails }: TxInfoProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { toString } = useBlockchain();
  const { width } = useWindowContext();
  const { user } = useUserContext();

  const paymentMethod = [tx.inputPaymentMethod, tx.outputPaymentMethod].find(
    (p) => p !== CryptoPaymentMethod.CRYPTO,
  ) as FiatPaymentMethod;

  const type = tx.type === TransactionType.SELL ? 'sell' : 'buy';
  const exchangeRateInfo = translate(
    `screens/${type}`,
    type === 'buy'
      ? 'Output amount = (Input amount - DFX fee - Network fee) ÷ Base rate.'
      : 'Output amount = Input amount × Base rate - DFX fee - Network fee.',
  );

  const baseRateInfo = tx.priceSteps
    ?.map((step) =>
      translate('screens/payment', '{{from}} to {{to}} at {{price}} {{from}}/{{to}} ({{source}}, {{timestamp}})', {
        source: step.source,
        from: step.from,
        to: step.to,
        price: step.price,
        // Typed Date, but a raw ISO string at runtime: the API layer parses JSON without a
        // reviver, so this hits String.prototype.toLocaleString() and renders the string
        // unchanged, in UTC and independent of any locale. Not part of the defect this fixes.
        timestamp: step.timestamp.toLocaleString(),
      }),
    )
    .join('\n');
  const chargebackTarget =
    tx.type === TransactionType.BUY ? Utils.formatIban(tx.chargebackTarget) : tx.chargebackTarget;

  const rateItems = [];
  tx.exchangeRate != null &&
    rateItems.push({
      label: translate('screens/payment', 'Base rate'),
      text: `${tx.exchangeRate} ${tx.inputAsset}/${tx.outputAsset}`,
      infoText: baseRateInfo,
    });
  tx.fees?.total != null &&
    rateItems.push({
      label: translate('screens/payment', 'Total fee'),
      text: `${tx.fees.total} ${tx.inputAsset}`,
    });
  tx.fees?.dfx != null &&
    rateItems.push({
      label: translate('screens/payment', 'DFX fee'),
      text: `${tx.fees.dfx} ${tx.inputAsset} (${(tx.fees.rate * 100).toFixed(2)}%)`,
    });
  tx.fees?.platform != null &&
    tx.fees.platform > 0 &&
    rateItems.push({
      label: translate('screens/payment', 'Platform fee'),
      text: `${tx.fees.platform} ${tx.inputAsset}`,
    });
  tx.fees?.network != null &&
    rateItems.push({
      label: translate('screens/payment', 'Network fee'),
      text: `${tx.fees.network} ${tx.inputAsset}`,
    });
  tx.fees?.bankFixed != null &&
    rateItems.push({
      label: translate('screens/payment', 'Bank fee (fixed)'),
      text: `${tx.fees.bankFixed} ${tx.inputAsset}`,
    });
  tx.fees?.bankVariable != null &&
    rateItems.push({
      label: translate('screens/payment', 'Bank fee (percent)'),
      text: `${tx.fees.bankVariable} ${tx.inputAsset}`,
    });
  tx.fees?.bank != null &&
    tx.fees?.bankFixed == null &&
    tx.fees?.bankVariable == null &&
    rateItems.push({
      label: translate('screens/payment', 'Bank fee'),
      text: `${tx.fees.bank} ${tx.inputAsset}`,
    });
  tx?.fees?.networkStart &&
    rateItems.push({
      label: translate('screens/payment', 'Network start fee'),
      text: `${tx?.fees?.networkStart} ${tx.inputAsset}`,
    });

  return (
    <StyledDataTable alignContent={AlignContent.RIGHT} showBorder minWidth={false}>
      {tx.id && (
        <StyledDataTableRow label={translate('screens/payment', 'ID')}>
          <p>{tx.id}</p>
        </StyledDataTableRow>
      )}
      <StyledDataTableRow label={translate('screens/payment', 'Date')}>
        <p>{formatSwissDateTimeWithSeconds(tx.date)}</p>
      </StyledDataTableRow>
      <StyledDataTableRow label={translate('screens/payment', 'Type')}>
        <p>{translate('screens/payment', tx.type)}</p>
      </StyledDataTableRow>
      <StyledDataTableRow label={translate('screens/payment', 'State')}>
        <p>{translate('screens/payment', toPaymentStateLabel(tx.state))}</p>
      </StyledDataTableRow>
      {tx.reason && (
        <StyledDataTableRow label={translate('screens/payment', 'Failure reason')}>
          <p className="text-right">
            {translate('screens/payment', PaymentFailureReasons[tx.reason])}
            {showUserDetails && tx.reason === TransactionFailureReason.PHONE_VERIFICATION_NEEDED && user?.phone && (
              <>
                <br />({translate('screens/payment', 'we will call you at {{phone}}', { phone: user.phone })})
              </>
            )}
          </p>
        </StyledDataTableRow>
      )}
      {paymentMethod && (
        <StyledDataTableRow label={translate('screens/payment', 'Payment method')}>
          <p className="text-right">{translate('screens/payment', PaymentMethodLabels[paymentMethod])}</p>
        </StyledDataTableRow>
      )}
      {tx.inputAsset && (
        <StyledDataTableRow label={translate('screens/payment', 'Input')}>
          <p>
            {tx.inputAmount ?? ''} {tx.inputAsset}
            {tx.inputBlockchain ? ` (${toString(tx.inputBlockchain)})` : ''}
          </p>
        </StyledDataTableRow>
      )}
      {tx.sourceAccount && (
        <StyledDataTableRow label={translate('screens/payment', 'Input Account')}>
          <p>{blankedAddress(tx.sourceAccount, { width })}</p>
        </StyledDataTableRow>
      )}
      {tx.inputTxId && (
        <StyledDataTableRow label={translate('screens/payment', 'Input TX')}>
          {tx.inputTxUrl ? (
            <StyledLink label={blankedAddress(tx.inputTxId, { width })} url={tx.inputTxUrl} dark />
          ) : (
            <p>{blankedAddress(tx.inputTxId, { width })}</p>
          )}
        </StyledDataTableRow>
      )}
      {tx.outputAsset && ![TransactionState.RETURN_PENDING, TransactionState.RETURNED].includes(tx.state) && (
        <StyledDataTableRow label={translate('screens/payment', 'Output')}>
          <p>
            {tx.outputAmount ?? ''} {tx.outputAsset}
            {tx.outputBlockchain ? ` (${toString(tx.outputBlockchain)})` : ''}
          </p>
        </StyledDataTableRow>
      )}
      {tx.targetAccount && (
        <StyledDataTableRow label={translate('screens/payment', 'Output Account')}>
          <p>{blankedAddress(tx.targetAccount, { width })}</p>
        </StyledDataTableRow>
      )}
      {tx.outputTxId && (
        <StyledDataTableRow label={translate('screens/payment', 'Output TX')}>
          {tx.outputTxUrl ? (
            <StyledLink label={blankedAddress(tx.outputTxId, { width })} url={tx.outputTxUrl} dark />
          ) : (
            <p>{blankedAddress(tx.outputTxId, { width })}</p>
          )}
        </StyledDataTableRow>
      )}
      {tx.rate != null && (
        <StyledDataTableExpandableRow
          label={translate('screens/payment', 'Exchange rate')}
          expansionItems={rateItems}
          infoText={exchangeRateInfo}
        >
          <p>
            {tx.rate} {tx.inputAsset}/{tx.outputAsset}
          </p>
        </StyledDataTableExpandableRow>
      )}

      {tx.networkStartTx && (
        <>
          <StyledDataTableExpandableRow
            label={translate('screens/payment', 'Output 2')}
            expansionItems={[
              {
                label: translate('screens/payment', 'TX'),
                // url: tx.networkStartTx.txUrl, // TODO: link item?
                text: blankedAddress(tx.networkStartTx.txId, { width }),
              },
              {
                label: translate('screens/payment', 'Exchange rate'),
                text: `${tx.networkStartTx.exchangeRate} ${tx.inputAsset}/${tx.networkStartTx.asset}`,
              },
            ]}
            infoText={translate(`screens/payment`, 'Native coin to cover future transaction fees')}
          >
            <p>
              {tx.networkStartTx.amount ?? ''} {tx.networkStartTx.asset}
              {tx.outputBlockchain ? ` (${toString(tx.outputBlockchain)})` : ''}
            </p>
          </StyledDataTableExpandableRow>
        </>
      )}

      {tx.chargebackAmount && (
        <StyledDataTableRow label={translate('screens/payment', 'Chargeback amount')}>
          <p>
            {tx.chargebackAmount} {tx.chargebackAsset}
          </p>
        </StyledDataTableRow>
      )}
      {chargebackTarget && (
        <StyledDataTableRow
          label={
            tx.type === TransactionType.BUY
              ? translate('screens/payment', 'Chargeback IBAN')
              : translate('screens/payment', 'Chargeback address')
          }
        >
          <p>{blankedAddress(chargebackTarget, { width, scale: 0.65 })}</p>
          <CopyButton onCopy={() => copy(chargebackTarget)} />
        </StyledDataTableRow>
      )}
      {tx.chargeBackTxId && (
        <StyledDataTableRow label={translate('screens/payment', 'Chargeback TX')}>
          {tx.chargeBackTxUrl ? (
            <StyledLink label={blankedAddress(tx.chargeBackTxId, { width })} url={tx.chargeBackTxUrl} dark />
          ) : (
            <p>{blankedAddress(tx.chargeBackTxId, { width })}</p>
          )}
        </StyledDataTableRow>
      )}
      {tx.chargebackDate && (
        <StyledDataTableRow label={translate('screens/payment', 'Chargeback date')}>
          <p>{formatSwissDateTimeWithSeconds(tx.chargebackDate)}</p>
        </StyledDataTableRow>
      )}
    </StyledDataTable>
  );
}
