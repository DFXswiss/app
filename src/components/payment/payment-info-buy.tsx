import { Buy, Utils } from '@dfx.swiss/react';
import {
  AlignContent,
  CopyButton,
  DfxIcon,
  IconColor,
  IconVariant,
  StyledDataTable,
  StyledDataTableRow,
  StyledInfoText,
  StyledTabContainer,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { useState, type JSX } from 'react';
import { useSettingsContext } from '../../contexts/settings.context';
import { useClipboard } from '../../hooks/clipboard.hook';
import {
  applyIbanSwitchTarget,
  ibanSwitchLabelKey,
  nextIbanSwitchTarget,
  type PersonalIbanProviderSwitch,
} from '../../util/iban-switch';
import { getOfferableCollectionAccount, OfferedCollectionAccount } from '../../util/personal-iban';
import { PaymentQrCode } from './payment-qr-code';

export {
  applyIbanSwitchTarget,
  ibanSwitchLabelKey,
  nextIbanSwitchTarget,
  type IbanSwitchTarget,
} from '../../util/iban-switch';

interface PaymentInformationContentProps {
  info: Buy;
  /**
   * Show the Bank row only for a verified Bank Frick personal-IBAN offer.
   * Must not be derived from generic `isPersonalIban` — legacy Yapeal virtual IBANs also set
   * that flag, and selector-free customers must keep the pre-change presentation.
   */
  showBank?: boolean;
  /** Renders a provider toggle and requests a fresh quote pinned to its target. */
  personalIbanProviderSwitch?: PersonalIbanProviderSwitch;
}

interface PaymentInformationTextProps {
  info: Buy;
  showBank?: boolean;
  showCollectionIban: boolean;
  offerCollectionIban: boolean;
  collectionAccount: OfferedCollectionAccount | undefined;
  ibanSwitch?: {
    label: string;
    onClick: () => void;
  };
}

export function PaymentInformationContent({
  info,
  showBank,
  personalIbanProviderSwitch,
}: PaymentInformationContentProps): JSX.Element {
  const { translate } = useSettingsContext();
  const [showCollectionIban, setShowCollectionIban] = useState(false);
  // The API names the collection account and its payment request; without them no alternative account is offered.
  const collectionAccount = getOfferableCollectionAccount(info);
  const offerCollectionIban = collectionAccount !== undefined;

  let ibanSwitch: PaymentInformationTextProps['ibanSwitch'];
  const nextTarget = nextIbanSwitchTarget(collectionAccount, showCollectionIban, personalIbanProviderSwitch);
  if (nextTarget !== undefined) {
    ibanSwitch = {
      label: translate('screens/payment', ibanSwitchLabelKey(nextTarget)),
      onClick: () => applyIbanSwitchTarget(nextTarget, setShowCollectionIban),
    };
  }

  const textContent = (
    <PaymentInformationText
      info={info}
      showBank={showBank}
      showCollectionIban={showCollectionIban}
      offerCollectionIban={offerCollectionIban}
      collectionAccount={collectionAccount}
      ibanSwitch={ibanSwitch}
    />
  );

  // Same expression as the Text-branch display: QR image and invoice must not diverge.
  const showCollectionAccount = collectionAccount !== undefined && showCollectionIban;

  const qrTabContent = (() => {
    if (!info.paymentRequest) return null;
    if (!showCollectionAccount) {
      return <PaymentQrCode value={info.paymentRequest} txId={info.id} />;
    }

    // the API's own payload of the collection account; without one the QR tab says so and the invoice stays
    return <PaymentQrCode value={collectionAccount?.paymentRequest} txId={info.id} collectionAccount />;
  })();

  return (
    <>
      <StyledVerticalStack gap={3}>
        <h2 className="text-dfxBlue-800 text-center">{translate('screens/payment', 'Payment Information')}</h2>

        <StyledInfoText iconColor={IconColor.BLUE}>
          {info.remittanceInfo
            ? translate(
                'screens/buy',
                'Please transfer the purchase amount using this information via your banking application. The remittance info is important!',
              )
            : translate(
                'screens/buy',
                'Please transfer the purchase amount using this information via your banking application. This IBAN is unique to this asset, no remittance info is required.',
              )}
        </StyledInfoText>

        {info.paymentRequest ? (
          <StyledTabContainer
            tabs={[
              {
                title: translate('screens/payment', 'Text'),
                content: textContent,
              },
              {
                title: translate('screens/payment', 'QR Code'),
                content: qrTabContent,
              },
            ]}
            darkTheme
            spread
            small
          />
        ) : (
          textContent
        )}
      </StyledVerticalStack>
    </>
  );
}

function PaymentInformationText({
  info,
  showBank,
  showCollectionIban,
  offerCollectionIban,
  collectionAccount,
  ibanSwitch,
}: PaymentInformationTextProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { copy } = useClipboard();
  // IBAN, BIC, bank and SEPA instant always come from one account: the quote's or the collection account's
  const shown = showCollectionIban && collectionAccount !== undefined ? collectionAccount : undefined;
  const displayedIban = shown?.iban ?? info.iban;
  const displayedBic = shown?.bic ?? info.bic;
  const displayedBank = shown ? shown.bank : info.bank;
  const displayedSepaInstant = shown ? shown.sepaInstant : info.sepaInstant;

  return (
    <>
      <StyledDataTable alignContent={AlignContent.RIGHT} showBorder minWidth={false}>
        <StyledDataTableRow
          label={translate('screens/payment', 'Amount in {{currency}}', { currency: info.currency.name })}
        >
          {info.amount}
          <CopyButton onCopy={() => copy(`${info.amount}`)} />
        </StyledDataTableRow>
        <StyledDataTableRow
          label={translate('screens/payment', 'IBAN')}
          infoText={
            offerCollectionIban
              ? showCollectionIban
                ? translate(
                    'screens/payment',
                    'This is the collection account of DFX AG. Please be sure to enter the remittance info below, otherwise we cannot assign your payment.',
                  )
                : translate(
                    'screens/payment',
                    'Your bank does not accept this IBAN? Use the swap symbol to switch to our collection account.',
                  )
              : undefined
          }
        >
          <div>
            <p>{Utils.formatIban(displayedIban)}</p>
            {displayedSepaInstant && (
              <div className="text-white">
                <DfxIcon icon={IconVariant.SEPA_INSTANT} color={IconColor.RED} />
              </div>
            )}
          </div>
          {ibanSwitch !== undefined && (
            <button
              type="button"
              className="flex h-full hover:scale-110 transition ease-in-out delay-100 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dfxRed-100"
              onClick={ibanSwitch.onClick}
              aria-label={ibanSwitch.label}
              title={ibanSwitch.label}
            >
              <DfxIcon icon={IconVariant.SWAP} />
            </button>
          )}
          <CopyButton onCopy={() => copy(displayedIban)} />
        </StyledDataTableRow>
        <StyledDataTableRow label={translate('screens/payment', 'BIC')}>
          {displayedBic}
          <CopyButton onCopy={() => copy(displayedBic)} />
        </StyledDataTableRow>
        {showBank && displayedBank && (
          <StyledDataTableRow label={translate('screens/payment', 'Bank')}>
            {displayedBank}
            <CopyButton onCopy={() => copy(displayedBank)} />
          </StyledDataTableRow>
        )}
        {info.remittanceInfo && (
          <StyledDataTableRow
            label={translate('screens/payment', 'Remittance info')}
            infoText={translate(
              'screens/buy',
              'The remittance info remains identical for the selected asset and can be used for recurring payments and standing orders',
            )}
          >
            {info.remittanceInfo}
            <CopyButton onCopy={() => copy(info.remittanceInfo)} />
          </StyledDataTableRow>
        )}
      </StyledDataTable>

      <div className="mt-3">
        <StyledDataTable
          label={translate('screens/payment', 'Recipient')}
          alignContent={AlignContent.RIGHT}
          showBorder
          minWidth={false}
        >
          <StyledDataTableRow label={translate('screens/buy', 'Name')}>
            {info.name}
            <CopyButton onCopy={() => copy(`${info.name}`)} />
          </StyledDataTableRow>
          <StyledDataTableRow label={translate('screens/buy', 'Address')}>
            {`${info.street} ${info.number}`}
            <CopyButton onCopy={() => copy(`${info.street} ${info.number}`)} />
          </StyledDataTableRow>
          <StyledDataTableRow label={translate('screens/kyc', 'ZIP code')}>
            {info.zip}
            <CopyButton onCopy={() => copy(`${info.zip}`)} />
          </StyledDataTableRow>
          <StyledDataTableRow label={translate('screens/kyc', 'City')}>
            {info.city}
            <CopyButton onCopy={() => copy(`${info.city}`)} />
          </StyledDataTableRow>
          <StyledDataTableRow label={translate('screens/kyc', 'Country')}>
            {info.country}
            <CopyButton onCopy={() => copy(`${info.country}`)} />
          </StyledDataTableRow>
        </StyledDataTable>
      </div>
    </>
  );
}
