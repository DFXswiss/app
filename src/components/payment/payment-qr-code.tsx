import {
  IconColor,
  SpinnerSize,
  SpinnerVariant,
  StyledInfoText,
  StyledLoadingSpinner,
} from '@dfx.swiss/react-components';
import { RiExternalLinkFill } from 'react-icons/ri';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useBuyInvoice } from 'src/hooks/buy-invoice.hook';
import { ErrorHint } from '../error-hint';
import { QrBasic } from './qr-code';

interface GiroCodeProps {
  /** When absent (the API sent no payment request for this account), no QR image is shown but the PDF invoice stays available. */
  value?: string;
  txId: number;
  /** When true, request the PDF against the DFX collection account (API query flag). Omit otherwise. */
  collectionAccount?: boolean;
}

export function PaymentQrCode({ value, txId, collectionAccount = false }: GiroCodeProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { openInvoice, isLoading, errorMessage } = useBuyInvoice(txId, collectionAccount);

  return (
    <>
      {value !== undefined ? (
        <div className="flex flex-col items-center py-4 gap-1.5">
          <QrBasic data={value} />
          <p className="text-dfxBlue-800 font-semibold text-base">
            {value.includes('<svg') ? translate('screens/buy', 'QR-bill') : 'GiroCode'}
          </p>
        </div>
      ) : (
        <StyledInfoText iconColor={IconColor.BLUE}>
          {translate(
            'screens/payment',
            'No QR code is available for the collection account. Please enter the IBAN and the remittance info manually.',
          )}
        </StyledInfoText>
      )}
      <div className="flex flex-col items-center gap-1.5">
        <button
          type="button"
          onClick={openInvoice}
          disabled={isLoading}
          className="flex flex-row rounded-md px-2.5 py-1.5 items-center gap-1.5 text-dfxBlue-800 font-semibold text-sm cursor-pointer bg-dfxGray-400 hover:bg-dfxGray-500 disabled:bg-dfxGray-400 disabled:cursor-default disabled:text-dfxGray-600 disabled:hover:bg-dfxGray-400"
        >
          <>
            {isLoading && <StyledLoadingSpinner variant={SpinnerVariant.LIGHT_MODE} size={SpinnerSize.MD} />}
            {translate('screens/buy', 'PDF Invoice')}
            <RiExternalLinkFill className="-ml-0.5 text-base" />
          </>
        </button>
        {errorMessage !== undefined && <ErrorHint message={errorMessage} />}
      </div>
    </>
  );
}
