import {
  ApiError,
  Asset,
  PaymentLink,
  PaymentLinkMode,
  PaymentLinkPaymentStatus,
  PaymentLinkPayRequest,
  PaymentLinkPayResponse,
  PaymentStandard,
  PaymentStandardType,
  useApi,
  useAssetContext,
  Utils,
  Validations,
} from '@dfx.swiss/react';
import { FeatureFlags } from 'src/config/feature-flags';
import { Urls } from 'src/config/urls';
import {
  AlignContent,
  CopyButton,
  DfxIcon,
  Form,
  IconColor,
  IconSize,
  IconVariant,
  SpinnerSize,
  SpinnerVariant,
  StyledButton,
  StyledButtonColor,
  StyledButtonSize,
  StyledButtonWidth,
  StyledCollapsible,
  StyledDataTable,
  StyledDataTableExpandableRow,
  StyledDataTableRow,
  StyledDropdown,
  StyledHorizontalStack,
  StyledIconButton,
  StyledInfoText,
  StyledInfoTextSize,
  StyledInput,
  StyledLink,
  StyledLoadingSpinner,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import copy from 'copy-to-clipboard';
import { type JSX, useEffect, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { LazyLoadImage } from 'react-lazy-load-image-component';
import 'react-lazy-load-image-component/src/effects/opacity.css';
import { useSearchParams } from 'react-router-dom';
import { ErrorHint } from 'src/components/error-hint';
import { QrBasic } from 'src/components/payment/qr-code';
import { SparPlaceMap } from 'src/components/payment/spar-place-map';
import PaymentStatusTile from 'src/components/pl/payment-status-tile';
import { useLayoutContext } from 'src/contexts/layout.context';
import { usePaymentLinkContext } from 'src/contexts/payment-link.context';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useWindowContext } from 'src/contexts/window.context';
import { NoPaymentLinkPaymentStatus, PaymentLinkWalletPaymentState, WalletInfo } from 'src/dto/payment-link.dto';
import { useClipboard } from 'src/hooks/clipboard.hook';
import { useIsHandheld } from 'src/hooks/device.hook';
import { useNavigation } from 'src/hooks/navigation.hook';
import { usePaymentLinkWallets } from 'src/hooks/payment-link-wallets.hook';
import { useWeb3 } from 'src/hooks/web3.hook';
import { BadgeType } from 'src/util/app-store-badges';
import { Evm } from 'src/util/evm';
import { Lnurl } from 'src/util/lnurl';
import { OpenCryptoPayUtils } from 'src/util/open-crypto-pay';
import { TransferMethodInfo, Wallet } from 'src/util/payment-link-wallet';
import { blankedAddress, formatAmountForDisplay, formatLocationAddress, formatUnits } from 'src/util/utils';
import { AppStoreBadge } from '../components/app-store-badge';
import { useLayoutOptions } from '../hooks/layout-config.hook';

interface FormData {
  paymentStandard: PaymentStandard;
  asset?: string;
}

// The page of /pl: the Lightning address of a passkey wallet when the link is the QR code of its Receive screen
// (`lightningAddress` of the payment-link context), otherwise the payment link. The address page mounts none of the
// payment page's hooks, so it loads nothing.
export default function PaymentLinkScreen(): JSX.Element {
  const { lightningAddress } = usePaymentLinkContext();
  return lightningAddress ? <LightningAddressPage address={lightningAddress} /> : <PaymentLinkPage />;
}

// A passkey wallet's own Lightning address `name@domain`, opened from the QR code of its Receive screen with a phone
// camera: the address, a button that opens it in a Lightning wallet (the `lightning:` URI of its LNURL, LUD-01) and one
// that copies it. The amount is entered in that wallet. The page asks the address domain nothing and does not check
// whether the address exists.
function LightningAddressPage({ address }: { address: string }): JSX.Element {
  const { translate } = useSettingsContext();
  const { copy: copyAddress, isCopying } = useClipboard();
  const lightningUri = `lightning:${Lnurl.addressToLnurl(address)}`;

  useLayoutOptions({ backButton: false, smallMenu: true });

  return (
    <StyledVerticalStack full gap={6} center className="pt-8">
      <div className="flex flex-col w-full gap-6 justify-center" data-testid="pl-lightning-address">
        <p className="text-dfxBlue-800 font-bold text-xl">{translate('screens/home', 'Lightning address')}</p>
        <div className="w-full h-[1px] bg-gradient-to-r bg-dfxGray-500 from-white via-dfxGray-500 to-white" />
        <p className="text-dfxBlue-800 font-semibold text-lg break-all" data-testid="pl-lightning-address-value">
          {address}
        </p>
        <p className="text-base text-dfxGray-700">
          {translate(
            'screens/payment',
            'Open or paste this address in a Lightning wallet, where you enter the amount.',
          )}
        </p>
      </div>
      <StyledVerticalStack full gap={3} center>
        <StyledButton
          label={translate('screens/payment', 'Open in a Lightning wallet')}
          onClick={() => window.open(lightningUri, '_self')}
          color={StyledButtonColor.RED}
          size={StyledButtonSize.DOUBLE}
          width={StyledButtonWidth.FULL}
        />
        <StyledButton
          label={translate('screens/home', isCopying ? 'Copied' : 'Copy address')}
          onClick={() => copyAddress(address)}
          color={StyledButtonColor.STURDY_WHITE}
          width={StyledButtonWidth.FULL}
        />
      </StyledVerticalStack>
    </StyledVerticalStack>
  );
}

function PaymentLinkPage(): JSX.Element {
  const [searchParams, setSearchParams] = useSearchParams();
  const { translate } = useSettingsContext();
  const { toBlockchain } = useWeb3();
  const { width } = useWindowContext();
  const { assets } = useAssetContext();
  const { rootRef } = useLayoutContext();
  const {
    error,
    merchant,
    merchantInfo,
    payRequest,
    timer,
    paymentLinkApiUrl,
    callbackUrl,
    paymentStandards,
    paymentIdentifier,
    isLoadingPaymentIdentifier,
    paymentStatus,
    isLoadingMetaMask,
    metaMaskPayment,
    metaMaskError,
    isMetaMaskPaying,
    isMetaMaskReportHeld,
    isMerchantMode,
    showAssets,
    showMap,
    paymentHasQuote,
    setSessionApiUrl,
    setPaymentIdentifier,
    fetchPayRequest,
    fetchPaymentIdentifier,
    payWithMetaMask,
    reportMetaMaskPaymentAgain,
  } = usePaymentLinkContext();

  const {
    recommendedWallets,
    otherWallets,
    semiCompatibleWallets,
    getDeeplinkByWalletId,
    isLoading: isLoadingWallets,
    error: walletsError,
  } = usePaymentLinkWallets();

  const [assetObject, setAssetObject] = useState<Asset>();
  const [showContract, setShowContract] = useState(false);
  const [walletData, setWalletData] = useState<WalletInfo>();
  const [isLoadingDeeplink, setIsLoadingDeeplink] = useState(false);
  const mapRef = useRef<HTMLDivElement>(null);

  const errorToDisplay = walletsError ?? error;
  // what the page shows: a payment request, or the read-only merchant info on the merchant page
  const pageInfo = payRequest ?? merchantInfo;

  const {
    control,
    setValue,
    formState: { errors },
  } = useForm<FormData>({
    mode: 'onTouched',
  });

  const selectedPaymentStandard = useWatch({ control, name: 'paymentStandard' });
  const selectedAsset = useWatch({ control, name: 'asset' });

  // a wallet chosen for one merchant is closed when the URL opens another merchant;
  // it runs before the wallet-id effect, so a wallet-id in the new URL is still read
  useEffect(() => {
    setWalletData(undefined);
  }, [merchant]);

  // the wallet list loads asynchronously and is filtered by the page's payment methods, so a wallet-id in a URL
  // opened directly is resolved once both have loaded; when the URL opens another merchant, it waits until the
  // provider has switched to that merchant, so the wallet comes from the new merchant's page
  const urlMerchant = searchParams.get('merchant');
  const isSwitchingMerchant = !!merchant && !!urlMerchant && urlMerchant !== merchant;
  const canSelectWallet = !isLoadingWallets && !!pageInfo && !isSwitchingMerchant;

  useEffect(() => {
    if (!canSelectWallet) return;
    const walletIdParam = searchParams.get('wallet-id');
    const walletId = walletIdParam ? parseInt(walletIdParam, 10) : undefined;
    const wallet = walletId
      ? [...recommendedWallets, ...otherWallets, ...semiCompatibleWallets].find((w) => w.id === walletId)
      : undefined;
    if (wallet) {
      setWalletData(wallet);

      const newParams = new URLSearchParams(searchParams);
      newParams.delete('wallet-id');
      setSearchParams(newParams);
    }
  }, [searchParams, canSelectWallet]);

  // the deeplink is built from the payment identifier, so it is resolved again when that arrives or changes;
  // a cleanup runs whenever another wallet is selected or the wallet is closed, so a late answer is dropped
  useEffect(() => {
    const wallet = walletData;
    if (!wallet) return;
    let isCurrent = true;

    setIsLoadingDeeplink(true);
    getDeeplinkByWalletId(wallet.id)
      .then((deepLink) => {
        if (isCurrent) setWalletData({ ...wallet, deepLink });
      })
      .finally(() => {
        if (isCurrent) setIsLoadingDeeplink(false);
      });

    return () => {
      isCurrent = false;
      setIsLoadingDeeplink(false);
    };
  }, [walletData?.id, paymentIdentifier]);

  useEffect(() => {
    if (
      [PaymentLinkPaymentStatus.CANCELLED, PaymentLinkPaymentStatus.EXPIRED].includes(
        paymentStatus as PaymentLinkPaymentStatus,
      )
    ) {
      setWalletData(undefined);
    }
  }, [paymentStatus]);

  useEffect(() => {
    if (!paymentHasQuote(payRequest)) return;

    const currUrlStandard = new URL(paymentLinkApiUrl.current).searchParams.get('standard');

    if (!currUrlStandard || (selectedPaymentStandard && currUrlStandard !== selectedPaymentStandard?.id)) {
      const url = new URL(paymentLinkApiUrl.current);
      url.searchParams.set('standard', selectedPaymentStandard?.id ?? payRequest.standard);

      setSessionApiUrl(url.toString());
      fetchPayRequest(url.toString());

      setPaymentIdentifier(undefined);
      callbackUrl.current = undefined;
      setValue('asset', undefined);
      setAssetObject(undefined);
    } else {
      fetchPaymentIdentifier(
        payRequest,
        selectedPaymentStandard?.blockchain,
        selectedAsset ??
          payRequest.transferAmounts.find((item) => item.method === selectedPaymentStandard?.blockchain)?.assets?.[0]
            ?.asset,
      );
    }
  }, [payRequest, selectedPaymentStandard, selectedAsset]);

  useEffect(() => {
    if (!paymentHasQuote(payRequest)) return;

    const paymentStandard = paymentStandards?.find((item) => item.id === payRequest.standard);
    if (!selectedPaymentStandard && paymentStandard) {
      setValue('paymentStandard', paymentStandard);
    }

    const assets = payRequest.transferAmounts.find(
      (item) => item.method === selectedPaymentStandard?.blockchain,
    )?.assets;

    if ((!selectedAsset || !assets?.find((item) => item.asset === selectedAsset)) && assets?.length) {
      setValue('asset', assets[0].asset);
    }
  }, [payRequest, paymentStandards, selectedPaymentStandard, selectedAsset]);

  useEffect(() => {
    if (selectedAsset && selectedPaymentStandard?.blockchain) {
      setAssetObject(assets.get(selectedPaymentStandard?.blockchain)?.find((item) => item.name === selectedAsset));
    } else {
      setAssetObject(undefined);
    }
  }, [selectedAsset, selectedPaymentStandard]);

  useEffect(() => {
    if (showMap && pageInfo) scrollToMap();
  }, [showMap, pageInfo]);

  const handleBackButton = () => {
    setWalletData(undefined);
  };

  const scrollToMap = () => {
    setTimeout(() => mapRef.current?.scrollIntoView({ behavior: 'smooth' }), 100);
  };

  const assetsList =
    paymentHasQuote(payRequest) &&
    payRequest.transferAmounts.find((item) => item.method === selectedPaymentStandard?.blockchain)?.assets;

  const parsedEvmUri =
    selectedPaymentStandard?.id === PaymentStandardType.PAY_TO_ADDRESS && paymentIdentifier
      ? Evm.decodeUri(paymentIdentifier)
      : undefined;

  // With the switch on, the device decides where the QR code is: large on a desktop, in the payment details on a phone
  // or tablet, whose payer cannot scan the own screen; displayQr makes it large on every device. It encodes the
  // OpenCryptoPay link, so a payment in another standard shows none; until the form has a standard, the quote names it.
  const isHandheld = useIsHandheld();
  const isQrByDevice = FeatureFlags.paymentPageQrByDevice;
  const paymentStandardId =
    selectedPaymentStandard?.id ?? (isQrByDevice && paymentHasQuote(payRequest) ? payRequest.standard : undefined);
  const isOpenCryptoPay = !paymentStandardId || paymentStandardId === PaymentStandardType.OPEN_CRYPTO_PAY;
  const showsOpenCryptoPay = isOpenCryptoPay && !isMetaMaskReportHeld && !metaMaskPayment && !metaMaskError;
  const showsLargeQr =
    paymentHasQuote(payRequest) &&
    (isQrByDevice ? showsOpenCryptoPay && (payRequest.displayQr || !isHandheld) : payRequest.displayQr);
  const showsQrRow = paymentHasQuote(payRequest) && !showsLargeQr && (isOpenCryptoPay || !isQrByDevice);
  const hasWallets = [recommendedWallets, otherWallets, semiCompatibleWallets].some((wallets) => wallets.length > 0);

  useLayoutOptions({ backButton: false, smallMenu: true });

  return (
    <>
      {errorToDisplay ? (
        <p className="text-dfxGray-800 text-sm mt-4">{errorToDisplay}</p>
      ) : !pageInfo || isLoadingMetaMask || isLoadingWallets ? (
        <StyledLoadingSpinner size={SpinnerSize.LG} />
      ) : (
        <StyledVerticalStack full gap={4} center className="pt-8">
          <div className="flex flex-col w-full gap-6 justify-center">
            <p className="text-dfxBlue-800 font-bold text-xl">{pageInfo.displayName ?? merchant}</p>
            <div className="w-full h-[1px] bg-gradient-to-r bg-dfxGray-500 from-white via-dfxGray-500 to-white" />
            {!merchant && (
              <>
                {paymentHasQuote(payRequest) ? (
                  <>
                    <p className="text-xl font-bold text-dfxBlue-800 mb-8">
                      <span className="text-[18px]">{payRequest.requestedAmount.asset} </span>
                      {formatAmountForDisplay(payRequest.requestedAmount.amount)}
                    </p>
                    {payRequest.mode === PaymentLinkMode.PUBLIC &&
                      ![PaymentLinkPaymentStatus.COMPLETED, PaymentLinkPaymentStatus.EXPIRED].includes(
                        paymentStatus as PaymentLinkPaymentStatus,
                      ) && <EditPublicPaymentForm paymentRequest={payRequest} />}
                  </>
                ) : payRequest?.mode === PaymentLinkMode.PUBLIC &&
                  paymentStatus === NoPaymentLinkPaymentStatus.NO_PAYMENT ? (
                  <CreatePublicPaymentForm paymentRequest={payRequest} />
                ) : [PaymentLinkPaymentStatus.PENDING, NoPaymentLinkPaymentStatus.NO_PAYMENT].includes(
                    paymentStatus,
                  ) ? (
                  <div className="flex w-full justify-center mb-8" hidden={!isLoadingPaymentIdentifier}>
                    <StyledLoadingSpinner variant={SpinnerVariant.LIGHT_MODE} size={SpinnerSize.MD} />
                  </div>
                ) : null}
              </>
            )}
          </div>
          <PaymentStatusTile
            status={paymentStatus}
            filterStatuses={
              pageInfo.mode === PaymentLinkMode.PUBLIC
                ? [PaymentLinkPaymentStatus.CANCELLED, NoPaymentLinkPaymentStatus.NO_PAYMENT]
                : []
            }
          />

          {([PaymentLinkPaymentStatus.PENDING, NoPaymentLinkPaymentStatus.NO_PAYMENT].includes(paymentStatus) ||
            pageInfo.mode === PaymentLinkMode.PUBLIC) && (
            <>
              {(paymentHasQuote(payRequest) || pageInfo.recipient) && (
                <StyledCollapsible
                  full
                  titleContent={
                    <div className="flex flex-col items-start gap-1.5 text-left -my-1">
                      <div className="flex flex-col items-start text-left">
                        <div className="font-semibold leading-none">
                          {translate('screens/payment', 'Payment details')}
                        </div>
                      </div>
                      <div className="leading-none text-dfxGray-800 text-xs">
                        {`${translate('screens/payment', 'Your payment details at a glance')}`}
                      </div>
                    </div>
                  }
                  isExpanded={selectedPaymentStandard?.id === PaymentStandardType.PAY_TO_ADDRESS || showAssets}
                >
                  <StyledVerticalStack full gap={4} className="text-left">
                    {paymentStatus === PaymentLinkPaymentStatus.PENDING &&
                      paymentHasQuote(payRequest) &&
                      paymentStandards &&
                      paymentStandards.length > 0 &&
                      !(metaMaskPayment || metaMaskError) && (
                        <Form control={control} errors={errors}>
                          <StyledVerticalStack full gap={4} center>
                            <StyledDropdown<PaymentStandard>
                              rootRef={rootRef}
                              name="paymentStandard"
                              items={paymentStandards}
                              labelFunc={(item) =>
                                translate('screens/payment', item.label, {
                                  blockchain: item.blockchain?.toString() ?? '',
                                })
                              }
                              descriptionFunc={(item) =>
                                translate('screens/payment', item.description, {
                                  blockchain: item.blockchain?.toString() ?? '',
                                })
                              }
                              smallLabel
                              full
                            />

                            {assetsList && (
                              <StyledDropdown<string>
                                rootRef={rootRef}
                                name="asset"
                                items={assetsList.map((item) => item.asset)}
                                labelFunc={(item) => item}
                                descriptionFunc={() => selectedPaymentStandard?.blockchain ?? ''}
                                full
                                smallLabel
                              />
                            )}
                          </StyledVerticalStack>
                        </Form>
                      )}
                    <StyledDataTable alignContent={AlignContent.RIGHT} showBorder minWidth={false}>
                      {payRequest?.externalId && (
                        <StyledDataTableExpandableRow
                          label={translate('screens/payment', 'External ID')}
                          expansionItems={
                            [
                              {
                                label: translate('screens/support', 'ID'),
                                text: payRequest.id,
                              },
                              {
                                label: translate('screens/home', 'Mode'),
                                text: payRequest.mode,
                              },
                              {
                                label: translate('screens/payment', 'Tag'),
                                text: paymentHasQuote(payRequest) && payRequest.tag,
                              },
                              {
                                label: translate('screens/payment', 'Route'),
                                text: payRequest.route,
                              },
                              {
                                label: translate('screens/payment', 'Callback'),
                                text: blankedAddress((payRequest as PaymentLinkPayRequest).callback ?? '', { width }),
                                onClick: () => copy((payRequest as PaymentLinkPayRequest).callback),
                                isCopy: true,
                              },
                            ].filter((item) => item.text) as any
                          }
                        >
                          <p>{blankedAddress(payRequest.externalId, { width, scale: 0.9 })}</p>
                        </StyledDataTableExpandableRow>
                      )}
                      {paymentHasQuote(payRequest) && (
                        <>
                          {parsedEvmUri && (
                            <>
                              {parsedEvmUri.amount && (
                                <StyledDataTableRow
                                  label={translate('screens/payment', 'Amount')}
                                  isLoading={isLoadingPaymentIdentifier}
                                >
                                  <p>{formatUnits(parsedEvmUri.amount, assetObject?.decimals)}</p>
                                  <CopyButton onCopy={() => copy(parsedEvmUri.amount as string)} />
                                </StyledDataTableRow>
                              )}

                              {assetObject && (
                                <StyledDataTableRow label={translate('screens/sell', 'Asset')}>
                                  {showContract && assetObject.chainId ? (
                                    <StyledHorizontalStack gap={2}>
                                      <span>{blankedAddress(assetObject.chainId, { width, scale: 0.75 })}</span>
                                      <StyledIconButton
                                        icon={IconVariant.COPY}
                                        onClick={() => copy(assetObject.chainId as string)}
                                        size={IconSize.SM}
                                      />
                                      {assetObject.explorerUrl && (
                                        <StyledIconButton
                                          icon={IconVariant.OPEN_IN_NEW}
                                          onClick={() => window.open(assetObject.explorerUrl, '_blank')}
                                          size={IconSize.SM}
                                        />
                                      )}
                                    </StyledHorizontalStack>
                                  ) : (
                                    <p>{assetObject.name}</p>
                                  )}
                                  {assetObject.chainId && (
                                    <StyledIconButton
                                      icon={showContract ? IconVariant.INFO : IconVariant.INFO_OUTLINE}
                                      color={IconColor.DARK_GRAY}
                                      onClick={() => setShowContract(!showContract)}
                                    />
                                  )}
                                </StyledDataTableRow>
                              )}

                              {parsedEvmUri.address && (
                                <StyledDataTableRow
                                  label={translate('screens/home', 'Address')}
                                  isLoading={isLoadingPaymentIdentifier}
                                >
                                  <p>{blankedAddress(parsedEvmUri.address, { width, scale: 0.8 })}</p>
                                  <CopyButton onCopy={() => copy(parsedEvmUri.address as string)} />
                                </StyledDataTableRow>
                              )}

                              {toBlockchain(parsedEvmUri.chainId as string) && (
                                <StyledDataTableRow
                                  label={translate('screens/home', 'Blockchain')}
                                  isLoading={isLoadingPaymentIdentifier}
                                >
                                  <p>{toBlockchain(parsedEvmUri.chainId as string)}</p>
                                  <CopyButton
                                    onCopy={() => copy(toBlockchain(parsedEvmUri.chainId as string) as string)}
                                  />
                                </StyledDataTableRow>
                              )}
                            </>
                          )}
                        </>
                      )}
                      {pageInfo.recipient && (
                        <StyledDataTableExpandableRow
                          label={translate('screens/payment', 'Recipient')}
                          expansionItems={
                            [
                              {
                                label: translate('screens/support', 'Name'),
                                text: pageInfo.recipient.name,
                              },
                              {
                                label: translate('screens/home', 'Address'),
                                text:
                                  formatLocationAddress({ ...pageInfo.recipient.address, country: undefined }) ?? '',
                              },
                              {
                                label: translate('screens/home', 'Country'),
                                text: pageInfo.recipient.address?.country ?? '',
                              },
                              {
                                label: translate('screens/kyc', 'Phone number'),
                                text: pageInfo.recipient.phone,
                              },
                              {
                                label: translate('screens/kyc', 'Email address'),
                                text: !pageInfo.recipient.mail?.endsWith('@dfx.swiss') && pageInfo.recipient.mail,
                              },
                              {
                                label: translate('screens/kyc', 'Website'),
                                text: pageInfo.recipient.website,
                                onClick: () => {
                                  const url =
                                    pageInfo.recipient?.website?.startsWith('http://') ||
                                    pageInfo.recipient?.website?.startsWith('https://')
                                      ? pageInfo.recipient?.website
                                      : `https://${pageInfo.recipient?.website}`;

                                  window.open(url, '_blank');
                                },
                              },
                            ].filter((item) => item.text) as any
                          }
                        >
                          <p>{pageInfo.recipient.name}</p>
                        </StyledDataTableExpandableRow>
                      )}
                      {paymentHasQuote(payRequest) && (
                        <StyledDataTableExpandableRow
                          label={translate('screens/payment', 'Expiry date')}
                          isLoading={isLoadingPaymentIdentifier || !paymentIdentifier}
                          expansionItems={
                            [
                              {
                                label: translate('screens/support', 'Quote ID'),
                                text: payRequest.quote.id,
                              },
                              {
                                label: translate('screens/home', 'Quote Payment'),
                                text: payRequest.quote.payment,
                              },
                            ].filter((item) => item.text) as any
                          }
                        >
                          <p>{new Date(payRequest.quote.expiration).toLocaleString()}</p>
                        </StyledDataTableExpandableRow>
                      )}
                      {showsQrRow && (
                        <StyledDataTableExpandableRow
                          label={translate('screens/payment', 'QR Code')}
                          expansionContent={
                            <div className="flex w-full items-center justify-center">
                              <div className="w-48 my-3">
                                <QrBasic
                                  data={OpenCryptoPayUtils.getOcpUrlByUniqueId(payRequest.id)}
                                  isLoading={isLoadingPaymentIdentifier}
                                />
                              </div>
                            </div>
                          }
                        />
                      )}
                      {('transferAmounts' in pageInfo || isMerchantMode) && (
                        <StyledDataTableExpandableRow
                          isExpanded={showAssets}
                          label={translate('screens/payment', 'Payment Methods')}
                          expansionContent={<TransferMethodsContent transferAmounts={pageInfo.transferAmounts} />}
                        />
                      )}
                    </StyledDataTable>
                    {paymentHasQuote(payRequest) && selectedPaymentStandard?.blockchain && (
                      <StyledInfoText
                        textSize={StyledInfoTextSize.XS}
                        iconColor={IconColor.GRAY}
                        isLoading={!(timer.minutes > 0 || timer.seconds > 0)}
                        discreet
                      >
                        {translate(
                          'screens/payment',
                          'The exchange rate of {{rate}} {{currency}}/{{asset}} is fixed for {{timer}}, after which it will be recalculated.',
                          {
                            rate: (() => {
                              // the API sends the quoted amounts as decimal strings
                              const transferAmount = Number(
                                payRequest.transferAmounts
                                  .find((item) => item.method === selectedPaymentStandard?.blockchain)
                                  ?.assets.find((item) => item.asset === selectedAsset)?.amount,
                              );

                              return transferAmount > 0 && payRequest.requestedAmount.amount
                                ? Utils.formatAmount(payRequest.requestedAmount.amount / transferAmount)
                                : 'N/A';
                            })(),
                            currency: payRequest.requestedAmount.asset,
                            asset: selectedAsset ?? '',
                            timer: `${timer.minutes}m ${timer.seconds}s`,
                          },
                        )}
                      </StyledInfoText>
                    )}
                  </StyledVerticalStack>
                  <StyledButton
                    label={translate('screens/payment', 'Learn more about OpenCryptoPay')}
                    onClick={() => window.open('https://opencryptopay.io', '_blank')}
                    color={StyledButtonColor.STURDY_WHITE}
                    width={StyledButtonWidth.FULL}
                    className="mt-2"
                  />
                </StyledCollapsible>
              )}
              {metaMaskError && (
                <p className="text-dfxRed-100 font-bold my-6">{translate('screens/payment', metaMaskError)}</p>
              )}
              {/* the API decides whether the wallet can pay; a failed payment attempt keeps its Pay button, a sent
                  transfer whose report did not reach the API is reported again instead */}
              {isMetaMaskReportHeld ? (
                <StyledButton
                  label={translate('screens/payment', 'Report the payment again')}
                  onClick={reportMetaMaskPaymentAgain}
                  color={StyledButtonColor.RED}
                  className="mb-5"
                  isLoading={isMetaMaskPaying}
                />
              ) : metaMaskPayment?.state === PaymentLinkWalletPaymentState.PAYABLE ? (
                <>
                  <p className="text-base pt-3 text-dfxGray-700">
                    {translate(
                      'screens/payment',
                      'Complete this payment using {{amount}} {{asset}} on {{blockchain}}.',
                      // the API names all three for a payable wallet
                      {
                        amount: metaMaskPayment.amount,
                        asset: metaMaskPayment.asset,
                        blockchain: metaMaskPayment.blockchain,
                      } as Record<string, string | number>,
                    )}
                  </p>
                  <StyledButton
                    label={translate('screens/payment', 'Pay')}
                    onClick={payWithMetaMask}
                    color={StyledButtonColor.RED}
                    className="mb-5"
                    isLoading={isMetaMaskPaying}
                  />
                </>
              ) : metaMaskPayment?.state === PaymentLinkWalletPaymentState.SENT ? (
                <p className="text-base pt-3 pb-5 text-dfxGray-700">
                  {translate('screens/payment', 'Payment sent, waiting for its confirmation.')}
                </p>
              ) : metaMaskPayment?.state === PaymentLinkWalletPaymentState.UNSUPPORTED_BLOCKCHAIN ? (
                <p className="text-dfxRed-100 font-bold my-6">
                  {translate('screens/payment', 'Selected blockchain is not supported')}
                </p>
              ) : metaMaskPayment?.state === PaymentLinkWalletPaymentState.INSUFFICIENT_BALANCE ? (
                <p className="text-dfxRed-100 font-bold my-6">
                  {translate(
                    'screens/payment',
                    'Your wallet does not hold enough funds for this payment on its current network.',
                  )}
                </p>
              ) : metaMaskPayment ? null /* a state the page does not know: no Pay and no text */ : (
                showsOpenCryptoPay && (
                  <StyledVerticalStack full gap={8} center>
                    {paymentHasQuote(payRequest) ? (
                      <div className="flex flex-col w-full items-center justify-center">
                        {showsLargeQr && (
                          <div className="w-48 my-3">
                            <QrBasic
                              data={OpenCryptoPayUtils.getOcpUrlByUniqueId(payRequest.id)}
                              isLoading={isLoadingPaymentIdentifier}
                            />
                          </div>
                        )}
                        {showsLargeQr || !isQrByDevice ? (
                          <p className="text-base pt-3 text-dfxGray-700">
                            {translate(
                              'screens/payment',
                              'Scan the QR-Code with a compatible app to complete the payment.',
                            )}
                          </p>
                        ) : (
                          !walletData && (
                            <p className="text-base pt-3 text-dfxGray-700">
                              {translate(
                                'screens/payment',
                                hasWallets
                                  ? 'Choose your wallet to open the payment.'
                                  : 'The QR code of this payment is in the payment details.',
                              )}
                            </p>
                          )
                        )}
                      </div>
                    ) : pageInfo.mode === PaymentLinkMode.PUBLIC ? (
                      <p className="text-base pt-3 text-dfxGray-700" />
                    ) : (
                      <p className="text-base pt-3 text-dfxGray-700">
                        {translate(
                          'screens/payment',
                          isQrByDevice
                            ? 'Tell the cashier that you want to pay with crypto to start the payment.'
                            : 'Tell the cashier that you want to pay with crypto and then scan the QR-Code with a compatible app to complete the payment.',
                        )}
                      </p>
                    )}
                    {walletData ? (
                      <StyledVerticalStack full gap={4} center>
                        <div className="relative flex flex-col items-center w-full gap-6">
                          <DividerWithHeader header={walletData.name} />
                          <button
                            className="absolute top-[88px] left-14 bg-dfxGray-400 w-9 h-9 pl-1.5 rounded-full flex items-center justify-center"
                            onClick={handleBackButton}
                          >
                            <DfxIcon icon={IconVariant.BACK} size={IconSize.SM} color={IconColor.BLUE} />
                          </button>
                          <WalletLogo wallet={walletData} size={128} />

                          <StyledVerticalStack full gap={3} center className="pt-2 px-4">
                            {('transferAmounts' in pageInfo || isMerchantMode) && (
                              <StyledDataTable alignContent={AlignContent.RIGHT} showBorder minWidth={false}>
                                <StyledCollapsible
                                  full
                                  isExpanded={true}
                                  titleContent={
                                    <div className="flex flex-col items-start gap-1.5 text-left -my-1">
                                      <div className="flex flex-col items-start text-left">
                                        <div className="font-semibold leading-none">
                                          {translate('screens/payment', 'Payment Methods')}
                                        </div>
                                      </div>
                                      <div className="leading-none text-dfxGray-800 text-xs">
                                        {translate('screens/payment', 'Supported cryptocurrencies and blockchains')}
                                      </div>
                                    </div>
                                  }
                                >
                                  <TransferMethodsContent
                                    transferAmounts={pageInfo.transferAmounts}
                                    walletData={walletData}
                                  />
                                </StyledCollapsible>
                              </StyledDataTable>
                            )}
                            {isLoadingDeeplink && walletData.active ? (
                              <StyledLoadingSpinner variant={SpinnerVariant.LIGHT_MODE} size={SpinnerSize.MD} />
                            ) : (
                              <StyledButton
                                label={translate(
                                  'screens/home',
                                  walletData.hasActionDeepLink ? 'Pay in app' : 'Open app and scan QR code again',
                                )}
                                onClick={() => window.open(walletData.deepLink, '_blank')}
                                color={StyledButtonColor.GREEN}
                                size={StyledButtonSize.DOUBLE}
                                width={StyledButtonWidth.FULL}
                                hidden={
                                  !walletData.deepLink ||
                                  !paymentIdentifier ||
                                  !paymentHasQuote(payRequest) ||
                                  !walletData.active
                                }
                              />
                            )}
                            <StyledButton
                              label={translate('screens/home', 'Open website')}
                              onClick={() => window.open(walletData.websiteUrl, '_blank')}
                              color={StyledButtonColor.STURDY_WHITE}
                              width={StyledButtonWidth.FULL}
                              hidden={!walletData.websiteUrl || pageInfo.mode === PaymentLinkMode.PUBLIC}
                            />
                            <div
                              className="flex flex-row gap-3 w-full justify-center pt-5 pb-2"
                              hidden={!walletData.playStoreUrl && !walletData.appStoreUrl}
                            >
                              <AppStoreBadge type={BadgeType.PLAY_STORE} url={walletData.playStoreUrl} />
                              <AppStoreBadge type={BadgeType.APP_STORE} url={walletData.appStoreUrl} />
                            </div>
                          </StyledVerticalStack>
                        </div>
                      </StyledVerticalStack>
                    ) : (
                      <>
                        {(pageInfo.mode !== PaymentLinkMode.PUBLIC || paymentHasQuote(payRequest)) && (
                          <>
                            <WalletGrid
                              wallets={recommendedWallets}
                              header={translate('screens/payment', 'Recommended apps')}
                            />
                            <WalletGrid
                              wallets={otherWallets}
                              header={translate('screens/payment', 'Compatible apps')}
                            />
                            <WalletGrid
                              wallets={semiCompatibleWallets}
                              header={translate('screens/payment', 'Semi compatible apps')}
                            />
                          </>
                        )}
                      </>
                    )}
                  </StyledVerticalStack>
                )
              )}
            </>
          )}
          {merchant === 'SPAR' && (
            <div data-testid="spar-locations" className="flex w-full flex-col">
              <DividerWithHeader header={translate('screens/payment', 'Locations').toUpperCase()} />
              <div ref={mapRef} className="flex flex-col gap-4 w-full">
                <div className="w-full h-96 rounded-md overflow-clip">
                  <SparPlaceMap />
                </div>
              </div>
            </div>
          )}

          <div className="p-1 w-full leading-none">
            <StyledLink
              label={translate(
                'screens/payment',
                'By using this service, the outstanding claim of the above-mentioned company against DFX is assigned, and the General Terms and Conditions of DFX AG apply.',
              )}
              url={Urls.termsAndConditions}
              small
              dark
            />
          </div>
        </StyledVerticalStack>
      )}
    </>
  );
}

interface TransferMethodsContentProps {
  transferAmounts: TransferMethodInfo[];
  walletData?: WalletInfo;
}

function TransferMethodsContent({ transferAmounts: transferAmountsProp, walletData }: TransferMethodsContentProps) {
  // Merchant mode still opens this row when the key is absent. The type says the
  // list is present; a missing list used to throw on filter or map.
  const transferAmounts = Array.isArray(transferAmountsProp) ? transferAmountsProp : [];
  const filteredTransferAmounts = walletData
    ? Wallet.filterTransferInfoByWallet(walletData, transferAmounts)
    : transferAmounts;
  const supportedMethods = filteredTransferAmounts.filter((ta) => ta.available !== false);

  const assetMap = new Map<string, { amount?: string; methods: string[] }>();
  supportedMethods.forEach((transferMethod) => {
    transferMethod.assets.forEach((asset) => {
      let data = assetMap.get(asset.asset);
      if (!data) {
        data = {
          amount: asset.amount != null ? String(asset.amount) : undefined,
          methods: [],
        };
        assetMap.set(asset.asset, data);
      }
      data.methods.push(transferMethod.method);
    });
  });

  // the merchant info carries no amounts, so the merchant page lists assets only
  const showAmounts = Array.from(assetMap.values()).some((data) => data.amount != null);

  return (
    assetMap.size > 0 && (
      <div className="flex flex-col gap-2.5">
        {Array.from(assetMap.entries()).map(([assetName, data]) => {
          return (
            <div
              key={assetName}
              className="flex flex-col justify-start sm:flex-row sm:justify-between text-sm px-2 py-2 even:bg-dfxGray-300/40 rounded"
            >
              <div className="flex items-baseline gap-2">
                {showAmounts && data.amount && (
                  <span className="text-dfxBlue-800 font-medium">{data.amount.replace(/\.$/, '')}</span>
                )}
                <span className="text-dfxBlue-800">{assetName}</span>
              </div>
              <div className="flex items-center gap-2 text-xs text-left text-dfxGray-700">
                {data.methods.join(', ')}
              </div>
            </div>
          );
        })}
      </div>
    )
  );
}

interface WalletGridProps {
  wallets: WalletInfo[];
  header?: string;
}

function WalletGrid({ wallets, header }: WalletGridProps): JSX.Element {
  const { navigate } = useNavigation();

  if (!wallets.length) return <></>;

  return (
    <div className="flex flex-col w-full gap-4 px-4">
      {header && <DividerWithHeader header={header.toUpperCase()} />}
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(60px, 1fr))' }}>
        {wallets.map((wallet) => {
          return (
            <div
              key={wallet.name}
              className="flex flex-col items-center gap-2 max-w-[120px] min-w-0 cursor-pointer"
              onClick={() => navigate({ pathname: '/pl', search: `?wallet-id=${wallet.id}` })}
            >
              <WalletLogo wallet={wallet} size={60} />
              <p className="text-center font-semibold text-dfxGray-600 w-full text-xs truncate">{wallet.name}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DividerWithHeader({ header }: { header: string }): JSX.Element {
  return (
    <div className="flex flex-row items-center gap-2 w-full">
      <div className="flex-grow bg-gradient-to-r from-white to-dfxGray-600 h-[1px]" />
      <p className="text-xs font-medium text-dfxGray-600 whitespace-nowrap">{header}</p>
      <div className="flex-grow bg-gradient-to-r from-dfxGray-600 to-white h-[1px]" />
    </div>
  );
}

function WalletLogo({ wallet, size }: { wallet: WalletInfo; size: number }): JSX.Element {
  return (
    <LazyLoadImage
      className="border border-dfxGray-400 shadow-md bg-white rounded-md"
      src={wallet.iconUrl}
      alt={wallet.name}
      effect="opacity"
      width={size}
      height={size}
      placeholderSrc={`data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${size} ${size}'%3E%3Crect width='${size}' height='${size}' fill='%23f4f5f6'/%3E%3C/svg%3E`}
    />
  );
}

// the query that names the link of a public payment; the route is sent only when the API named one
function publicPaymentQuery({ externalId, route }: PaymentLinkPayResponse): string {
  return new URLSearchParams({ externalLinkId: externalId as string, ...(route && { route }) }).toString();
}

// Creating and cancelling a public payment: the SDK sends no `route` for these two yet.
function CreatePublicPaymentForm({ paymentRequest }: { paymentRequest: PaymentLinkPayResponse }): JSX.Element {
  const { call } = useApi();
  const { translate, translateError } = useSettingsContext();
  const [isActivating, setIsActivating] = useState(false);
  const [error, setError] = useState<string>();

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<{ amount: number }>({
    mode: 'onTouched',
  });

  const rules = Utils.createRules({
    amount: [Validations.Required],
  });

  const currency = paymentRequest.currency ?? '';

  const activate = (data: { amount: number }) => {
    setIsActivating(true);

    return call<PaymentLink>({
      url: `paymentLink/payment?${publicPaymentQuery(paymentRequest)}`,
      method: 'POST',
      data: {
        amount: +data.amount,
        externalId: Math.random().toString(36).substring(2, 15),
      },
    }).catch((error: ApiError) => {
      setError(error.message ?? 'Unknown error');
      setIsActivating(false);
    });
  };

  return (
    <div className="w-full mb-3">
      <Form
        control={control}
        rules={rules}
        errors={errors}
        translate={translateError}
        onSubmit={handleSubmit(activate)}
      >
        <StyledVerticalStack full gap={4} center>
          <p className="text-base text-dfxGray-700">
            {translate('screens/payment', 'Insert the amount to active the payment.')}
          </p>
          <StyledInput
            label={translate('screens/payment', 'Amount in {{currencyName}}', {
              currencyName: currency,
            })}
            name="amount"
            control={control}
            type="number"
            placeholder={`10 ${currency}`.trim()}
            full
          />
          <StyledButton
            type="submit"
            width={StyledButtonWidth.FULL}
            size={StyledButtonSize.DOUBLE}
            color={StyledButtonColor.GREEN}
            label={translate('screens/payment', 'Activate')}
            onClick={handleSubmit(activate)}
            isLoading={isActivating}
          />
          {error && <ErrorHint message={error} />}
        </StyledVerticalStack>
      </Form>
    </div>
  );
}

function EditPublicPaymentForm({ paymentRequest }: { paymentRequest: PaymentLinkPayResponse }): JSX.Element {
  const { call } = useApi();
  const { translate, translateError } = useSettingsContext();
  const [isEditing, setIsEditing] = useState(false);
  const [error, setError] = useState<string>();

  const { control, handleSubmit } = useForm<{ amount: number }>({
    mode: 'onTouched',
  });

  const edit = () => {
    setIsEditing(true);

    return call<PaymentLink>({
      url: `paymentLink/payment?${publicPaymentQuery(paymentRequest)}`,
      method: 'DELETE',
    }).catch((error: ApiError) => {
      setError(error.message ?? 'Unknown error');
      setIsEditing(false);
    });
  };

  return (
    <div className="w-full mb-3">
      <Form control={control} errors={{}} translate={translateError} onSubmit={handleSubmit(edit)}>
        <StyledVerticalStack full gap={4} center>
          <StyledButton
            type="submit"
            width={StyledButtonWidth.FULL}
            label={translate('general/actions', 'Edit')}
            onClick={handleSubmit(edit)}
            isLoading={isEditing}
          />
          {error && <ErrorHint message={error} />}
        </StyledVerticalStack>
      </Form>
    </div>
  );
}
