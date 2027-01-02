import { TransactionType } from '@dfx.swiss/react';
import type { JSX } from 'react';
import { Urls } from '../../config/urls';
import { useSettingsContext } from '../../contexts/settings.context';
import type { BuyPageState } from '../../hooks/buy-page.hook';
import { useCustomerUser } from '../../hooks/customer-user.hook';
import { useKycHelper } from '../../hooks/kyc-helper.hook';
import { useNavigation } from '../../hooks/navigation.hook';
import {
  QUOTE_ERROR_ACTION_LABELS,
  quoteErrorAction,
  useQuoteErrorActions,
  useQuoteErrorText,
} from '../../hooks/quote-error.hook';
import { useReportDisplayedError } from '../../hooks/report-displayed-error.hook';
import { useTradeNavigation } from '../../hooks/trade-navigation.hook';
import { customerKycCapabilities } from '../../util/customer-kyc-capability.util';
import { isProvisionalApproval } from '../../util/provisional-approval';
import { Button, Card, LoadingLine, Notice, Page, TabLine } from '../design';
import { BuyForm } from './buy-form';
import { PaymentInformation } from './payment-information';
import { PrivateAssetAction, PrivateAssetText } from './private-asset';
import { RequestErrorNotice } from './request-error-notice';

/** The page before the transfer is confirmed: the form, and below it the offer or what stands in its way. */
export function BuyOffer({ buy }: { buy: BuyPageState }): JSX.Element {
  const { translate } = useSettingsContext();
  const { availableCurrencies, availableAssets, selectedAsset, paymentInfo, kycError, errorMessage } = buy;

  const isReady = Boolean(availableCurrencies && availableAssets);
  const isOfferLoading = Boolean(buy.isLoading) && !paymentInfo;
  const showsState = isReady && !isOfferLoading;
  const offer = showsState && !kycError && !errorMessage && !buy.customAmountError ? paymentInfo : undefined;
  const privateAsset = offer && buy.isHiddenPrivateAsset ? selectedAsset : undefined;
  const needsAcknowledgement = offer && !privateAsset && buy.needsPersonalIbanAcknowledgement;
  const payable = privateAsset || needsAcknowledgement ? undefined : offer;

  // At most one of them, so the page has one main action.
  const action =
    showsState && kycError ? (
      <QuoteErrorAction buy={buy} error={kycError} />
    ) : privateAsset ? (
      <PrivateAssetAction asset={privateAsset} />
    ) : payable && !isProvisionalApproval(payable) ? (
      <Button onClick={buy.onConfirm} disabled={!buy.isQuoteFinal} loading={buy.isConfirming}>
        {translate('screens/buy', 'Click here once you have issued the transfer')}
      </Button>
    ) : undefined;

  return (
    <form className="w-full" onSubmit={buy.handleFormSubmit}>
      <Page title={buy.title} action={action}>
        <TradeTabs />
        {isReady ? (
          <BuyForm buy={buy} />
        ) : (
          <Card>
            <LoadingLine />
          </Card>
        )}

        {isReady && isOfferLoading && (
          <Card>
            <LoadingLine>{translate('screens/buy', 'Loading offer')}</LoadingLine>
          </Card>
        )}

        {showsState && kycError && <QuoteErrorNotice error={kycError} message={buy.kycMessageOverride} />}
        {showsState && errorMessage && <RequestErrorNotice buy={buy} message={errorMessage} />}

        {privateAsset && <PrivateAssetText asset={privateAsset} />}
        {needsAcknowledgement && (
          <Notice
            title={
              buy.personalIbanProviderVerificationFailed
                ? translate(
                    'screens/payment',
                    'The personal IBAN response could not be verified for this offer. You can continue with the standard payment details, or cancel.',
                  )
                : buy.personalIbanMismatch
            }
            action={
              <Button kind="text" onClick={buy.onContinueWithoutPersonalIban}>
                {translate('screens/payment', 'Continue without personal IBAN')}
              </Button>
            }
          />
        )}
        {payable && (
          <>
            <PaymentInformation
              info={payable}
              showBank={buy.showBank}
              personalIbanProviderSwitch={buy.personalIbanProviderSwitch}
            />
            <OfferNotices buy={buy} />
            <p className="text-ds-detail text-ds-secondary">
              <a className="underline" href={Urls.termsAndConditions} target="_blank" rel="noopener noreferrer">
                {translate(
                  'screens/payment',
                  'Please note that by using this service you automatically accept our terms and conditions. The effective exchange rate is fixed when the money is received and processed by DFX.',
                )}
              </a>
            </p>
          </>
        )}
      </Page>
    </form>
  );
}

// Buy, Sell and Swap are pages with an address each. Leaving one drops what was entered in it.
function TradeTabs(): JSX.Element {
  const { href, onClick } = useTradeNavigation();
  const { translate } = useSettingsContext();
  const tabs = [
    { path: '/buy', label: translate('navigation/links', 'Buy') },
    { path: '/sell', label: translate('navigation/links', 'Sell') },
    { path: '/swap', label: translate('navigation/links', 'Swap') },
  ];

  return (
    <TabLine
      label={tabs.map(({ label }) => label).join(', ')}
      tabs={tabs.map(({ path, label }) => ({
        to: href(path),
        label,
        current: path === '/buy',
        onClick: (event) => onClick(event, path),
      }))}
    />
  );
}

// What an offer needs first. Missing user data has no sentence; its button says it.
function QuoteErrorNotice({
  error,
  message,
}: {
  error: NonNullable<BuyPageState['kycError']>;
  message?: string;
}): JSX.Element | null {
  const textOf = useQuoteErrorText(TransactionType.BUY);
  const text = message ?? textOf(error);
  useReportDisplayedError(text != null ? text || String(error) : undefined, 'QuoteError');

  return text ? <Notice kind="warning" title={text} /> : null;
}

// The step that solves it, where there is one, and the way for a customer who was verified before.
function QuoteErrorAction({
  buy,
  error,
}: {
  buy: BuyPageState;
  error: NonNullable<BuyPageState['kycError']>;
}): JSX.Element | null {
  const { translate } = useSettingsContext();
  const { navigate } = useNavigation();
  const { canRequestLimitIncrease } = useKycHelper();
  const textOf = useQuoteErrorText(TransactionType.BUY);
  const runAction = useQuoteErrorActions();

  const action = quoteErrorAction(error, canRequestLimitIncrease);
  if (action === 'none' || (buy.kycMessageOverride ?? textOf(error)) === undefined) return null;

  const canLink =
    ['kyc', 'limit', 'userData'].includes(action) && buy.hasAuthenticatedCustomer && buy.canLinkVerifiedAccount;
  return (
    <div className="flex flex-col gap-ds-close">
      <Button onClick={() => runAction(action)}>{translate('screens/kyc', QUOTE_ERROR_ACTION_LABELS[action])}</Button>
      {canLink && (
        <Button kind="secondary" onClick={() => navigate('/link', { setRedirect: true })}>
          {translate('screens/kyc', 'I am already verified with DFX')}
        </Button>
      )}
    </div>
  );
}

// What the customer should know about this offer, and the offer of a personal IBAN.
function OfferNotices({ buy }: { buy: BuyPageState }): JSX.Element {
  const { translate } = useSettingsContext();
  const { user } = useCustomerUser();
  const { paymentInfo } = buy;

  return (
    <>
      {isProvisionalApproval(paymentInfo) && (
        <Notice
          kind="warning"
          title={translate(
            'screens/payment',
            'Your account is only provisionally approved. This allows you to make a deposit, but your crypto assets will only be delivered once your onboarding is complete.',
          )}
        />
      )}
      {customerKycCapabilities(user).screeningNoticeRequired && (
        <Notice
          title={translate(
            'screens/kyc',
            'Note: Your account is not verified. Your transaction will only be processed if you do not have the same name as a sanctioned or politically exposed person.',
          )}
        />
      )}
      {buy.showsFrickKycFallbackHint && (
        <Notice
          title={translate(
            'screens/payment',
            'Your new Bank Frick IBAN requires KYC level 50 - we are showing your existing IBAN instead.',
          )}
        />
      )}
      {buy.showsPersonalIbanMismatch && <Notice title={buy.personalIbanMismatch} />}
      {buy.offersPersonalIban && paymentInfo && (
        <Notice
          title={translate('screens/payment', 'New: Personal IBAN in your own name!')}
          action={
            <Button kind="text" onClick={() => buy.onCreatePersonalIban(paymentInfo.currency.name)}>
              {translate('screens/payment', 'Generate personal IBAN')}
            </Button>
          }
        >
          {translate(
            'screens/payment',
            'Personal IBANs are in your own name, which means you make the transfer to yourself instead of DFX AG. Such transactions are often processed faster and more reliably by banks.',
          )}
        </Notice>
      )}
    </>
  );
}
