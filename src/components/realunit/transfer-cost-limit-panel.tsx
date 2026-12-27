import { ApiError } from '@dfx.swiss/react';
import { StyledButton, StyledButtonColor, StyledButtonSize, StyledButtonWidth } from '@dfx.swiss/react-components';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { ErrorHint } from 'src/components/error-hint';
import { useRealunitApi } from 'src/hooks/realunit-api.hook';

interface TransferCostLimitPanelProps {
  translate: (ns: string, key: string) => string;
}

// Plain digits, or digits in correct Swiss thousands grouping with one kind of apostrophe throughout, as in
// parseOnboardingFeeAmount (src/util/onboarding-fee.util.ts). A comma or a point as grouping stays refused.
const LIMIT_PATTERN = /^(?:0|[1-9]\d*|[1-9]\d{0,2}(['’])\d{3}(?:\1\d{3})*)(?:\.(\d+))?$/;
const GROUP_SEPARATOR = /['’]/g;
const ETH_MAX_FRACTION_DIGITS = 18;
const CHF_MAX_FRACTION_DIGITS = 2;

// The limit as the API takes it (digits and a decimal point), or undefined for input that is no valid limit.
function parseLimit(raw: string, maxFractionDigits: number): string | undefined {
  const trimmed = raw.trim();
  const match = LIMIT_PATTERN.exec(trimmed);
  if (!match || (match[2] ?? '').length > maxFractionDigits) return undefined;
  return trimmed.replace(GROUP_SEPARATOR, '');
}

function displayChf(value: string | null): string {
  return value ?? '';
}

// The API stores the ETH value with 18 decimals and returns them all ("0.020000000000000000").
function displayEth(value: string | null): string {
  if (value == null) return '';
  return value.includes('.') ? value.replace(/\.?0+$/, '') : value;
}

export function RealunitTransferCostLimitPanel({ translate }: TransferCostLimitPanelProps): JSX.Element {
  const { getTransferCostLimit, updateTransferCostLimit } = useRealunitApi();

  const [ethInput, setEthInput] = useState('');
  const [chfInput, setChfInput] = useState('');
  const [loadError, setLoadError] = useState<string>();
  const [saveError, setSaveError] = useState<string>();
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isNotAvailable, setIsNotAvailable] = useState(false);
  const isSubmittingRef = useRef(false);
  const loadGenRef = useRef(0);

  useEffect(() => {
    loadLimit();
  }, []);

  function loadLimit(): void {
    const gen = ++loadGenRef.current;
    setIsLoading(true);
    setLoadError(undefined);
    getTransferCostLimit()
      .then((limit) => {
        if (gen !== loadGenRef.current) return;
        setHasLoaded(true);
        setEthInput(displayEth(limit.maxEthPerTransfer));
        setChfInput(displayChf(limit.maxChfPerCustomerMonth));
      })
      .catch((e: ApiError) => {
        if (gen !== loadGenRef.current) return;
        // The API serves this route only while its switch realUnit is on; otherwise it answers 404.
        if (e.statusCode === 404) {
          setIsNotAvailable(true);
          return;
        }
        setHasLoaded(false);
        setEthInput('');
        setChfInput('');
        setLoadError(e.message ?? translate('screens/realunit', 'Failed to load transfer cost limits.'));
      })
      .finally(() => {
        if (gen !== loadGenRef.current) return;
        setIsLoading(false);
      });
  }

  const ethLimit = parseLimit(ethInput, ETH_MAX_FRACTION_DIGITS);
  const chfLimit = parseLimit(chfInput, CHF_MAX_FRACTION_DIGITS);
  const canSave =
    !isLoading && !isSubmitting && !loadError && hasLoaded && ethLimit !== undefined && chfLimit !== undefined;

  function onSubmit(event?: FormEvent): void {
    event?.preventDefault();
    if (isSubmittingRef.current || !canSave) return;
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setSaveError(undefined);
    updateTransferCostLimit({ maxEthPerTransfer: ethLimit, maxChfPerCustomerMonth: chfLimit })
      .then((saved) => {
        setEthInput(displayEth(saved.maxEthPerTransfer));
        setChfInput(displayChf(saved.maxChfPerCustomerMonth));
        setLoadError(undefined);
      })
      .catch((e: Error) => setSaveError(e.message ?? translate('screens/realunit', 'Unknown error')))
      .finally(() => {
        isSubmittingRef.current = false;
        setIsSubmitting(false);
      });
  }

  if (isNotAvailable) {
    return (
      <div
        className="bg-white rounded-lg shadow-sm p-4 flex flex-col gap-3 text-left w-full"
        data-testid="transfer-cost-limit-panel"
      >
        {['Max ETH per transfer', 'Max CHF per customer per month'].map((title) => (
          <div key={title} className="flex flex-col gap-1">
            <h2 className="text-base font-semibold text-dfxBlue-800">{translate('screens/realunit', title)}</h2>
            <p className="text-sm text-dfxGray-700">{translate('screens/realunit', 'Not available')}</p>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      className="bg-white rounded-lg shadow-sm p-4 flex flex-col gap-3 text-left w-full"
      data-testid="transfer-cost-limit-panel"
    >
      <p className="text-sm text-dfxGray-700">
        {translate('screens/realunit', 'Both values are required. Until they are saved, transfers are not possible.')}
      </p>

      {isLoading && <div data-testid="transfer-cost-limit-loading">{translate('screens/realunit', 'Loading')}</div>}
      {loadError && !isLoading && (
        <div className="flex flex-wrap items-center gap-3">
          <ErrorHint message={loadError} />
          <StyledButton
            label={translate('general/actions', 'Retry')}
            onClick={loadLimit}
            size={StyledButtonSize.SMALL}
            width={StyledButtonWidth.MIN}
            color={StyledButtonColor.BLUE}
            deactivateMargin
            caps={false}
            disabled={isSubmitting}
          />
        </div>
      )}
      {saveError && <ErrorHint message={saveError} />}

      <form className="flex flex-col gap-3" onSubmit={onSubmit}>
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold text-dfxBlue-800">
            {translate('screens/realunit', 'Max ETH per transfer')}
          </h2>
          <p className="text-sm text-dfxGray-700">
            {translate('screens/realunit', 'If the current Ethereum fee is higher, the transfer is refused.')}
          </p>
          <label className="flex flex-col gap-1 text-sm text-dfxBlue-800 w-full max-w-xs">
            {translate('screens/realunit', 'Max ETH per transfer')}
            <input
              className="h-10 border border-dfxGray-400 rounded-md px-3 bg-white disabled:opacity-60"
              type="text"
              inputMode="decimal"
              value={ethInput}
              onChange={(e) => setEthInput(e.target.value)}
              disabled={isLoading || isSubmitting}
            />
          </label>
        </div>
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold text-dfxBlue-800">
            {translate('screens/realunit', 'Max CHF per customer per month')}
          </h2>
          <p className="text-sm text-dfxGray-700">
            {translate(
              'screens/realunit',
              'Cap on what transfer gas may cost this customer in a calendar month. Pay is not included.',
            )}
          </p>
          <label className="flex flex-col gap-1 text-sm text-dfxBlue-800 w-full max-w-xs">
            {translate('screens/realunit', 'Max CHF per customer per month')}
            <input
              className="h-10 border border-dfxGray-400 rounded-md px-3 bg-white disabled:opacity-60"
              type="text"
              inputMode="decimal"
              value={chfInput}
              onChange={(e) => setChfInput(e.target.value)}
              disabled={isLoading || isSubmitting}
            />
          </label>
        </div>
        <StyledButton
          label={translate('screens/realunit', 'Save')}
          onClick={() => onSubmit()}
          size={StyledButtonSize.SMALL}
          width={StyledButtonWidth.MIN}
          color={StyledButtonColor.BLUE}
          deactivateMargin
          caps={false}
          className="self-start h-10"
          disabled={!canSave}
          isLoading={isSubmitting}
        />
      </form>
    </div>
  );
}
