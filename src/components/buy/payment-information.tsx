import { Buy, Utils } from '@dfx.swiss/react';
import { useState, type JSX } from 'react';
import QRCode from 'react-qr-code';
import { useSettingsContext } from '../../contexts/settings.context';
import { useBuyInvoice } from '../../hooks/buy-invoice.hook';
import {
  applyIbanSwitchTarget,
  ibanSwitchLabelKey,
  nextIbanSwitchTarget,
  type PersonalIbanProviderSwitch,
} from '../../util/iban-switch';
import { getOfferableCollectionAccount } from '../../util/personal-iban';
import { stringIsSVG } from '../../util/qr-content';
import {
  Amount,
  Badge,
  Button,
  Card,
  CopyButton,
  ListRow,
  Notice,
  Rows,
  Section,
  SegmentedTabs,
  ValueRow,
} from '../design';
import { ErrorNotice } from './request-error-notice';

const SWAP_ICON = 'M7 4v15M3.5 15.5L7 19l3.5-3.5M17 20V5M13.5 8.5L17 5l3.5 3.5';
const OPEN_ICON = 'M14 5h5v5M19 5l-8 8M17 14v5H5V7h5';

interface PaymentInformationProps {
  info: Buy;
  // Only for a verified offer of Bank Frick; `isPersonalIban` is also set for the older IBANs of Yapeal.
  showBank: boolean;
  personalIbanProviderSwitch?: PersonalIbanProviderSwitch;
}

/** What the customer needs for the transfer: the amount, then the bank details as text or as a QR code. */
export function PaymentInformation({
  info,
  showBank,
  personalIbanProviderSwitch,
}: PaymentInformationProps): JSX.Element {
  const { translate } = useSettingsContext();
  const [view, setView] = useState('text');
  const [showsCollection, setShowsCollection] = useState(false);

  // The API names the collection account and its payment request; without them no other account is offered.
  const offeredCollection = getOfferableCollectionAccount(info);
  const collection = showsCollection ? offeredCollection : undefined;
  const nextTarget = nextIbanSwitchTarget(offeredCollection, showsCollection, personalIbanProviderSwitch);
  const copyOf = (name: string, text: string) => ({
    name: translate('screens/payment', 'Copy {{name}}', { name }),
    text,
  });

  const transferHint = (
    <Notice
      title={
        info.remittanceInfo
          ? translate(
              'screens/buy',
              'Please transfer the purchase amount using this information via your banking application. The remittance info is important!',
            )
          : translate(
              'screens/buy',
              'Please transfer the purchase amount using this information via your banking application. This IBAN is unique to this asset, no remittance info is required.',
            )
      }
    />
  );

  // IBAN, BIC, bank and instant transfer always come from one account: that of the offer or the collection account.
  const { iban, bic, bank, sepaInstant } = collection ?? info;
  const remittanceLabel = translate('screens/payment', 'Remittance info');
  const details = (
    <div className="flex flex-col gap-ds-group">
      {transferHint}
      {collection && (
        <Notice
          kind="warning"
          title={translate(
            'screens/payment',
            'This is the collection account of DFX AG. Please be sure to enter the remittance info below, otherwise we cannot assign your payment.',
          )}
        />
      )}
      <Rows label={translate('screens/payment', 'Payment Information')}>
        <ValueRow
          code
          name={
            <span className="inline-flex items-center gap-ds-close">
              {translate('screens/payment', 'IBAN')}
              {sepaInstant && <Badge>SEPA Instant</Badge>}
            </span>
          }
          value={Utils.formatIban(iban)}
          copy={iban ? copyOf('IBAN', iban) : undefined}
        />
        {nextTarget && (
          <ListRow
            icon={SWAP_ICON}
            title={translate('screens/payment', ibanSwitchLabelKey(nextTarget))}
            detail={
              offeredCollection &&
              !collection &&
              translate(
                'screens/payment',
                'Your bank does not accept this IBAN? Use the swap symbol to switch to our collection account.',
              )
            }
            onPress={() => applyIbanSwitchTarget(nextTarget, setShowsCollection)}
          />
        )}
        <ValueRow code name={translate('screens/payment', 'BIC')} value={bic} copy={copyOf('BIC', bic)} />
        {showBank && bank && (
          <ValueRow
            name={translate('screens/payment', 'Bank')}
            value={bank}
            copy={copyOf(translate('screens/payment', 'Bank'), bank)}
          />
        )}
        {info.remittanceInfo && (
          <ValueRow
            code
            highlighted
            name={remittanceLabel}
            value={info.remittanceInfo}
            copy={copyOf(remittanceLabel, info.remittanceInfo)}
          />
        )}
      </Rows>
      {info.remittanceInfo && (
        <p className="text-ds-caption text-ds-secondary">
          {translate(
            'screens/buy',
            'The remittance info remains identical for the selected asset and can be used for recurring payments and standing orders',
          )}
        </p>
      )}
      <Recipient info={info} copyOf={copyOf} />
    </div>
  );

  return (
    <Section main title={translate('screens/payment', 'Payment Information')}>
      <Card>
        <Amount
          label={translate('screens/payment', 'Amount in {{currency}}', { currency: info.currency.name })}
          value={info.amount}
          unit={
            <>
              {info.currency.name}
              <CopyButton {...copyOf(translate('screens/payment', 'Amount'), `${info.amount}`)} />
            </>
          }
        />
      </Card>
      {info.paymentRequest ? (
        <SegmentedTabs
          label={translate('screens/payment', 'Payment Information')}
          value={view}
          onChange={setView}
          options={[
            { value: 'text', label: translate('screens/payment', 'Text'), content: details },
            {
              value: 'qr',
              label: translate('screens/payment', 'QR Code'),
              content: (
                <div className="flex flex-col gap-ds-group">
                  {transferHint}
                  <QrCode
                    // the API's own payload of the collection account; without one the tab says so
                    value={collection ? collection.paymentRequest : info.paymentRequest}
                    txId={info.id}
                    isCollection={collection !== undefined}
                  />
                </div>
              ),
            },
          ]}
        />
      ) : (
        details
      )}
    </Section>
  );
}

function Recipient({
  info,
  copyOf,
}: {
  info: Buy;
  copyOf: (name: string, text: string) => { name: string; text: string };
}): JSX.Element {
  const { translate } = useSettingsContext();
  // The API leaves out what an address does not have, for example the house number.
  const rows = [
    { name: translate('screens/buy', 'Name'), value: info.name },
    { name: translate('screens/buy', 'Address'), value: [info.street, info.number].filter(Boolean).join(' ') },
    { name: translate('screens/kyc', 'ZIP code'), value: info.zip },
    { name: translate('screens/kyc', 'City'), value: info.city },
    { name: translate('screens/kyc', 'Country'), value: info.country },
  ];

  return (
    <Section title={translate('screens/payment', 'Recipient')}>
      <Rows label={translate('screens/payment', 'Recipient')}>
        {rows.map(({ name, value }) => (
          <ValueRow key={name} name={name} value={value} copy={value ? copyOf(name, value) : undefined} />
        ))}
      </Rows>
    </Section>
  );
}

// A phone reads the code only black on white: src/styles/dark-mode.css gives every code its white ground in dark mode.
// An element with data-dfx-theme='light' would turn the whole page light. The padding of the code is not smaller than
// its radius, which would otherwise cut off the corners.
function QrCode({ value, txId, isCollection }: { value?: string; txId: number; isCollection: boolean }): JSX.Element {
  const { translate } = useSettingsContext();
  const { openInvoice, isLoading, errorMessage } = useBuyInvoice(txId, isCollection);

  return (
    <Card>
      <div className="flex flex-col items-center gap-ds-group">
        {value === undefined ? (
          <Notice
            onCard
            title={translate(
              'screens/payment',
              'No QR code is available for the collection account. Please enter the IBAN and the remittance info manually.',
            )}
          />
        ) : (
          <>
            <div className="w-full max-w-60 p-ds-close">
              {stringIsSVG(value) ? (
                <img
                  className="w-full rounded-ds-field p-ds-group"
                  src={`data:image/svg+xml;utf8,${encodeURIComponent(value)}`}
                  alt="Swiss QR Bill"
                />
              ) : (
                <QRCode className="h-auto w-full rounded-ds-field p-ds-group" value={value} />
              )}
            </div>
            <p className="text-ds-label">{value.includes('<svg') ? translate('screens/buy', 'QR-bill') : 'GiroCode'}</p>
          </>
        )}
        {errorMessage !== undefined && <ErrorNotice message={errorMessage} />}
        <Button small kind="secondary" icon={OPEN_ICON} loading={isLoading} onClick={() => void openInvoice()}>
          {translate('screens/buy', 'PDF Invoice')}
        </Button>
      </div>
    </Card>
  );
}
