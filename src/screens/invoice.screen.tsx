import { ApiError, hasPaymentQuote, usePaymentRoutes, Utils, Validations } from '@dfx.swiss/react';
import {
  DfxIcon,
  Form,
  IconColor,
  IconSize,
  IconVariant,
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledInput,
  StyledLoadingSpinner,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import copy from 'copy-to-clipboard';
import { addYears } from 'date-fns';
import { type JSX, useEffect, useId, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { parsePath, useSearchParams } from 'react-router-dom';
import { ErrorHint } from 'src/components/error-hint';
import { QrBasic } from 'src/components/payment/qr-code';
import { UnknownRecipientHint } from 'src/components/payment/unknown-recipient-hint';
import { FeatureFlags } from 'src/config/feature-flags';
import { useSettingsContext } from 'src/contexts/settings.context';
import useDebounce from 'src/hooks/debounce.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { useNavigation } from 'src/hooks/navigation.hook';
import { relativeUrl, url } from 'src/util/utils';

interface FormData {
  recipient: string;
  invoiceId: string;
  amount: number;
}

const relativeBaseUrl = '/pl';

// The values of `pay` that open the page for the payer; with any other value it stays the merchant's page.
const PAY_VALUES = ['1', 'true', 'yes'];

const MAX_ROUTE_ID = 2147483647;

// The API reads digits in the range of its IDs as a route ID and everything else as a label, such as `1e3`.
function isRouteId(recipient: string): boolean {
  return /^\d+$/.test(recipient.trim()) && Number(recipient) >= 1 && Number(recipient) <= MAX_ROUTE_ID;
}

function formKey({ recipient, invoiceId, amount }: Partial<FormData>): string {
  return JSON.stringify([recipient, invoiceId, amount]);
}

export default function InvoiceScreen(): JSX.Element {
  const [urlParams] = useSearchParams();

  // Read from the URL on every render, so that no frame shows the merchant's words to the payer.
  const isPayer = FeatureFlags.invoicePayerMode && PAY_VALUES.includes(urlParams.get('pay') ?? '');

  // A page of its own for each of the two: an answer the merchant's page still waits for never reaches the payer's.
  return <InvoicePage key={isPayer ? 'payer' : 'merchant'} isPayer={isPayer} />;
}

function InvoicePage({ isPayer }: { isPayer: boolean }): JSX.Element {
  const { translate, translateError } = useSettingsContext();
  const { getInvoicePayment, getPaymentRecipient } = usePaymentRoutes();
  const { navigate } = useNavigation();

  const recipientFieldRef = useRef<HTMLInputElement>(null);
  const recipientRequest = useRef(0);
  const paymentRequest = useRef(0);
  const paymentChecks = useRef(new Map<string, ReturnType<typeof requestPayment>>());
  const merchantLabelId = useId();
  const merchantErrorId = useId();

  const [urlParams, setUrlParams] = useSearchParams();
  const [currency, setCurrency] = useState<string>();
  const [callback, setCallback] = useState<string>();
  const [checkedKey, setCheckedKey] = useState<string>();
  const [errorPayment, setErrorPayment] = useState<string>();
  const [refusalStatus, setRefusalStatus] = useState<number>();
  const [errorRecipient, setErrorRecipient] = useState<string>();
  const [errorLookup, setErrorLookup] = useState<{ recipient: string; message: string }>();
  const [isLoadingPayment, setIsLoadingPayment] = useState(false);
  const [isLoadingRecipient, setIsLoadingRecipient] = useState(false);
  const [validatedRecipient, setValidatedRecipient] = useState<string>();

  const printedRecipient = isPayer ? urlParams.get('recipient') : null;

  const {
    watch,
    control,
    setValue,
    resetField,
    formState: { errors, isValid },
  } = useForm<FormData>({
    mode: 'onTouched',
  });

  const form = watch();
  const data = useDebounce(form, 500);

  // Nobody types a printed recipient, so its lookup does not wait for the end of the typing.
  const lookupRecipient = printedRecipient || data?.recipient;

  // A code, a link or an error belongs to the values it was checked for and counts only while the form shows these.
  const isChecked = checkedKey === formKey(form);
  const paymentLink = isChecked ? callback : undefined;
  const paymentError = isChecked ? errorPayment : undefined;

  // The same holds for the answer about the merchant: it counts only for the merchant the form shows.
  const isShown = (recipient?: string) => recipient === form.recipient;
  const foundRecipient = isShown(validatedRecipient) ? validatedRecipient : undefined;
  const unknownRecipient = isShown(errorRecipient) ? errorRecipient : undefined;
  const lookupError = isShown(errorLookup?.recipient) ? errorLookup?.message : undefined;

  // The check opens the invoice. Right after a change of the merchant the debounced values are still those typed for
  // the one before, while the form is empty again.
  const isSettled = formKey(data ?? {}) === formKey(form);

  useEffect(() => {
    const recipient = urlParams.get('recipient');
    if (recipient) setValue('recipient', recipient);
    // replaces the entry: a pushed second entry of /invoice made the way back of the page lead to the page itself
    // (CONTRIBUTING.md, "Navigation: the way back"); the payer keeps the two parameters of the printed code, so that
    // a reload shows the same page
    const keptParams = [...urlParams].filter(([key]) => isPayer && ['recipient', 'pay'].includes(key));
    setUrlParams(new URLSearchParams(keptParams), { replace: true });
    setTimeout(() => recipientFieldRef.current?.focus(), 200);
  }, []);

  // another printed code can open while the page stays mounted
  useEffect(() => {
    if (printedRecipient) setValue('recipient', printedRecipient);
  }, [printedRecipient]);

  useEffect(() => {
    recipientRequest.current++;
    setValidatedRecipient(undefined);
    setErrorRecipient(undefined);
    setErrorLookup(undefined);
    setErrorPayment(undefined);
    setCallback(undefined);
    setCurrency(undefined);
    setIsLoadingRecipient(false);
    resetField('invoiceId');
    resetField('amount');
    // The currency can be another one after the new lookup, so a check from before it counts no more. The payer keeps
    // it: a second check would open the invoice again.
    if (!isPayer) {
      paymentRequest.current++;
      setCheckedKey(undefined);
      setIsLoadingPayment(false);
    }
  }, [lookupRecipient]);

  useEffect(() => {
    if (lookupRecipient) validateRecipient(lookupRecipient);
  }, [lookupRecipient]);

  useEffect(() => {
    // Values typed back before the debounce passed need no second check: their link is there or on its way.
    if (!isSettled || paymentLink || (isChecked && isLoadingPayment)) return;
    if (validatedRecipient && validatedRecipient === data?.recipient && data.invoiceId && data.amount)
      validatePayment(data);
  }, [data?.recipient, data?.invoiceId, data?.amount, validatedRecipient, isSettled]);

  async function validateRecipient(recipient: string) {
    const request = recipientRequest.current;
    const isStale = () => request !== recipientRequest.current;

    setValidatedRecipient(undefined);
    setErrorRecipient(undefined);
    setErrorPayment(undefined);
    setCurrency(undefined);
    setIsLoadingRecipient(true);

    // The SDK puts the recipient into the URL as it is, so `A+B` would ask for `A B`.
    getPaymentRecipient(isPayer ? encodeURIComponent(recipient) : recipient)
      .then(({ currency }) => {
        if (isStale()) return;
        setErrorRecipient(undefined);
        setCurrency(currency.name);
        setValidatedRecipient(recipient);
      })
      .catch((error: ApiError) => {
        if (isStale()) return;
        if (isPayer && error.statusCode !== 404)
          setErrorLookup({ recipient, message: error.message || 'Unknown Error' });
        else setErrorRecipient(recipient);
      })
      .finally(() => !isStale() && setIsLoadingRecipient(false));
  }

  function requestPayment(data: FormData) {
    const expiryDate = addYears(new Date(), 1);
    const isId = isPayer ? isRouteId(data.recipient) : !isNaN(Number(data.recipient));
    const payment = {
      [isId ? 'routeId' : 'route']: data.recipient,
      amount: data.amount.toString(),
      message: data.invoiceId,
    };
    const searchParams = new URLSearchParams({ ...payment, expiryDate: expiryDate.toISOString() });

    return { searchParams, answer: getInvoicePayment({ ...payment, expiryDate }) };
  }

  async function validatePayment(data: FormData) {
    const key = formKey(data);
    const request = ++paymentRequest.current;
    const isStale = () => request !== paymentRequest.current;

    setErrorPayment(undefined);
    setRefusalStatus(undefined);
    setErrorRecipient(undefined);
    setCallback(undefined);
    setCheckedKey(key);
    setIsLoadingPayment(true);

    // The payer who returns to values under check or with a payment gets that answer, also when it arrived while other
    // values were shown: a second check would open the invoice again. Only a check without a payment is repeated.
    const { searchParams, answer } = (isPayer && paymentChecks.current.get(key)) || requestPayment(data);
    paymentChecks.current.set(key, { searchParams, answer });

    answer
      .then((response) => {
        const isPayable = response && hasPaymentQuote(response);
        if (!isPayable) paymentChecks.current.delete(key);
        if (isStale()) return;
        if (isPayable) {
          setCallback(relativeUrl({ path: relativeBaseUrl, params: searchParams }));
        } else {
          setErrorPayment(response?.message ?? 'Unknown Error');
        }
      })
      .catch((error: ApiError) => {
        paymentChecks.current.delete(key);
        if (isStale()) return;
        setRefusalStatus(error.statusCode);
        // Without an answer the SDK puts its own words before the message of the browser, which the merchant reads alone.
        const isPrefixed = !isPayer && error.statusCode === 0;
        const message = isPrefixed ? error.message.replace(/^Network error: /, '') : error.message;
        setErrorPayment(message || 'Unknown Error');
      })
      .finally(() => !isStale() && setIsLoadingPayment(false));
  }

  // What the payer reads when the API refuses the invoice; no answer (0) and a server fault are technical errors.
  function payerRefusal(statusCode = 0): string | undefined {
    if (statusCode === 429)
      return translate(
        'screens/payment',
        'Too many invoices are being opened right now. Please reload the page in a few minutes.',
      );
    if (statusCode >= 400 && statusCode < 500)
      return translate(
        'screens/payment',
        'This invoice is already paid or cannot be paid here. Please check the invoice number and the amount, or contact the merchant.',
      );
  }

  function openPayment() {
    if (!paymentLink) return;
    if (!isPayer) return navigate(paymentLink);

    // The payment page gets the checked payment and nothing else of the opened URL: a `lightning` in it would be
    // resolved before the invoice and lead to another payment.
    const target = parsePath(paymentLink);
    const paymentParams = new URLSearchParams(target.search);
    navigate(target, { clearParams: [...urlParams.keys()].filter((key) => !paymentParams.has(key)) });
  }

  const rules = Utils.createRules({
    recipient: Validations.Required,
    invoiceId: Validations.Required,
    amount: Validations.Required,
  });

  useLayoutOptions({ title: translate('screens/payment', isPayer ? 'Pay invoice' : 'Create Invoice') });

  const recipientLabel = translate('screens/payment', isPayer ? 'Merchant' : 'Recipient');
  const invoiceIdLabel = translate('screens/payment', isPayer ? 'Invoice number' : 'Invoice ID');
  const refusal = isPayer ? payerRefusal(refusalStatus) : undefined;
  const checkIcon = <DfxIcon icon={IconVariant.CHECK} size={IconSize.MD} color={IconColor.BLUE} />;
  const payerCheckIcon = (
    <span role="img" aria-label={translate('screens/payment', 'Merchant found')}>
      {checkIcon}
    </span>
  );

  return (
    <StyledVerticalStack gap={6} full center>
      {isPayer ? (
        <p className="text-dfxGray-700 text-base pt-3">
          {translate(
            'screens/payment',
            'Enter the invoice number and the amount exactly as they are printed on your invoice.',
          )}
        </p>
      ) : (
        <div className="flex flex-col gap-2 w-48 my-3">
          <QrBasic data={url({ path: paymentLink })} isLoading={!paymentLink} />
          <StyledButton
            label={translate('general/actions', 'Copy Link')}
            onClick={() => copy(url({ path: paymentLink }))}
            color={StyledButtonColor.STURDY_WHITE}
            width={StyledButtonWidth.FULL}
            disabled={!paymentLink}
          />
        </div>
      )}
      <Form control={control} rules={rules} errors={errors} translate={translateError}>
        <StyledVerticalStack gap={6} full center>
          {printedRecipient ? (
            <div
              role="group"
              aria-labelledby={merchantLabelId}
              aria-describedby={unknownRecipient || lookupError ? merchantErrorId : undefined}
              aria-busy={isLoadingRecipient}
              className="w-full text-start pl-3"
            >
              <p id={merchantLabelId} className="text-dfxBlue-800 text-sm font-semibold">
                {recipientLabel}
              </p>
              <div className="flex flex-row items-center gap-2">
                <p className={`text-base break-all ${unknownRecipient ? 'text-dfxRed-100' : 'text-dfxBlue-800'}`}>
                  {form.recipient ?? printedRecipient}
                </p>
                {isLoadingRecipient && <StyledLoadingSpinner size={SpinnerSize.SM} />}
                {foundRecipient && payerCheckIcon}
              </div>
            </div>
          ) : (
            <div className="relative w-full">
              <StyledInput
                name="recipient"
                autocomplete="name"
                label={recipientLabel}
                placeholder={isPayer ? recipientLabel : translate('screens/kyc', 'John Doe')}
                full
                smallLabel
                forceError={!!unknownRecipient}
                loading={isLoadingRecipient}
                ref={recipientFieldRef}
              />
              {foundRecipient && (
                <div className="absolute bottom-[19px] right-5">{isPayer ? payerCheckIcon : checkIcon}</div>
              )}
            </div>
          )}
          <StyledInput
            name="invoiceId"
            autocomplete="invoice-id"
            label={invoiceIdLabel}
            placeholder={invoiceIdLabel}
            full
            smallLabel
            disabled={!foundRecipient}
          />
          <StyledInput
            type="number"
            name="amount"
            label={translate('screens/payment', 'Amount')}
            placeholder={translate('screens/payment', 'Amount')}
            full
            smallLabel
            prefix={foundRecipient && currency}
            disabled={!foundRecipient}
          />
          <StyledButton
            label={translate('general/actions', isPayer ? 'Continue to payment' : 'Open invoice')}
            onClick={openPayment}
            width={StyledButtonWidth.FULL}
            disabled={!isValid || !paymentLink}
            isLoading={isLoadingPayment}
          />
          {unknownRecipient &&
            (isPayer ? (
              <p id={merchantErrorId} role="alert" className="text-dfxGray-800 text-sm">
                {translate(
                  'screens/payment',
                  'DFX does not know this merchant. Please check your invoice or contact the merchant.',
                )}
              </p>
            ) : (
              <UnknownRecipientHint recipient={unknownRecipient} />
            ))}
          {lookupError && (
            <div id={merchantErrorId} role="alert">
              <ErrorHint message={lookupError} />
            </div>
          )}
          {paymentError &&
            (refusal ? (
              <p role="alert" className="text-dfxGray-800 text-sm">
                {refusal}
              </p>
            ) : (
              <div role={isPayer ? 'alert' : undefined}>
                <ErrorHint message={paymentError} />
              </div>
            ))}
        </StyledVerticalStack>
      </Form>
    </StyledVerticalStack>
  );
}
