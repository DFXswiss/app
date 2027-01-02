import {
  BankAccount,
  Language,
  PhoneCallTime,
  useBankAccountContext,
  useFiatContext,
  UserAddress,
  useUserContext,
  Utils,
} from '@dfx.swiss/react';
import {
  DfxIcon,
  Form,
  IconSize,
  IconVariant,
  SpinnerSize,
  StyledButton,
  StyledButtonWidth,
  StyledDropdown,
  StyledDropdownMultiChoice,
  StyledLoadingSpinner,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import copy from 'copy-to-clipboard';
import { useRef, useState } from 'react';
import { Trans } from 'react-i18next';
import ActionableList from 'src/components/actionable-list';
import { ConfirmationOverlay } from 'src/components/overlay/confirmation-overlay';
import { EditBankAccount } from 'src/components/overlay/edit-bank-overlay';
import { EditOverlay } from 'src/components/overlay/edit-overlay';
import { AddBankAccount } from 'src/components/payment/add-bank-account';
import { OptionalMailsSetting } from 'src/components/settings/optional-mails-setting';
import { FeatureFlags } from 'src/config/feature-flags';
import { addressLabel, PhoneCallTimeLabels } from 'src/config/labels';
import { useAppHandlingContext } from 'src/contexts/app-handling.context';
import { useLayoutContext } from 'src/contexts/layout.context';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useWindowContext } from 'src/contexts/window.context';
import { useAnchor } from 'src/hooks/anchor.hook';
import { useUserGuard } from 'src/hooks/guard.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { useNavigation } from 'src/hooks/navigation.hook';
import {
  useAsksForCall,
  useSettingsAddresses,
  useSettingsDeletions,
  useSettingsForm,
} from 'src/hooks/settings-page.hook';
import { appOrigin } from 'src/util/app-origin';
import { displayWalletAddress } from 'src/util/lnurl';
import { blankedAddress } from 'src/util/utils';

export enum OverlayType {
  NONE,
  DELETE_ADDRESS,
  DELETE_ACCOUNT,
  RENAME_ADDRESS,
  EDIT_BANK_ACCOUNT,
  ADD_BANK_ACCOUNT,
  DELETE_BANK_ACCOUNT,
}

const OverlayHeader: { [key in OverlayType]: string } = {
  [OverlayType.NONE]: '',
  [OverlayType.DELETE_ADDRESS]: 'Delete address',
  [OverlayType.DELETE_ACCOUNT]: 'Delete account',
  [OverlayType.RENAME_ADDRESS]: 'Rename address',
  [OverlayType.EDIT_BANK_ACCOUNT]: 'Edit bank account',
  [OverlayType.ADD_BANK_ACCOUNT]: 'Add bank account',
  [OverlayType.DELETE_BANK_ACCOUNT]: 'Delete bank account',
};

// Irreversible account actions. A third-party page can frame the app (README, iframe integration) or embed it as
// the widget and show this screen, by in-app navigation or a direct load (public/_headers sends no framing header
// for /settings, see there); it could then lay a decoy over these buttons (clickjacking). Embedded, they are not
// offered: a link opens the settings in their own tab.
const FRAME_REFUSED_OVERLAYS = [
  OverlayType.DELETE_ADDRESS,
  OverlayType.DELETE_ACCOUNT,
  OverlayType.DELETE_BANK_ACCOUNT,
];

export const SETTINGS_FRAMED_BODY =
  'Deleting your account, an address or a bank account does not work inside another page. Open the settings in their own tab to do it.';
export const SETTINGS_FRAMED_LINK = 'Open settings in their own tab';

// The link is absolute because the widget runs on the integrator's host.
function SettingsFrameNote(): JSX.Element {
  const { translate } = useSettingsContext();

  return (
    <StyledVerticalStack full gap={2} center>
      <p className="text-dfxGray-700 text-sm text-center">{translate('screens/settings', SETTINGS_FRAMED_BODY)}</p>
      <a
        href={`${appOrigin()}/settings`}
        target="_blank"
        rel="noopener"
        className="text-center font-bold text-dfxBlue-800 underline"
      >
        {translate('screens/settings', SETTINGS_FRAMED_LINK)}
      </a>
    </StyledVerticalStack>
  );
}

// The look of /settings where it is embedded; the standalone app shows settings-page.screen.tsx, which loads this one.
export default function SettingsScreen(): JSX.Element {
  const { translate, availableLanguages } = useSettingsContext();
  const { currencies } = useFiatContext();
  const { user, isUserLoading } = useUserContext();
  const { width } = useWindowContext();
  const { navigate } = useNavigation();
  const { rootRef } = useLayoutContext();
  const { bankAccounts, updateAccount, isLoading: isLoadingBankAccounts } = useBankAccountContext();
  const { isEmbedded } = useAppHandlingContext();

  // The anchor scroll waits until every section that loads on its own has its final height: the bank accounts
  // above the anchor and the Emails section below it. A section that grows after the scroll moves the anchor, or,
  // at the end of a short page, leaves the scroll short of the place it can reach.
  const [isMailsLoaded, setIsMailsLoaded] = useState(!FeatureFlags.optionalMails);
  const verificationCallRef = useRef<HTMLHeadingElement>(null);
  useAnchor('call', verificationCallRef, !isUserLoading && !isLoadingBankAccounts && isMailsLoaded);

  const [overlayData, setOverlayData] = useState<UserAddress | BankAccount>();
  const [overlayType, setOverlayType] = useState<OverlayType>(OverlayType.NONE);
  const [open, setOpen] = useState(false);

  useUserGuard('/login');

  const { control, errors, acceptCall, languageSaved, currencySaved } = useSettingsForm();
  const addressesList = useSettingsAddresses();
  const asksForCall = useAsksForCall();

  function onCloseOverlay(): void {
    setOverlayType(OverlayType.NONE);
    setOverlayData(undefined);
  }

  const title = OverlayHeader[overlayType]
    ? `${translate('general/actions', OverlayHeader[overlayType])}?`
    : translate('screens/settings', 'Settings');

  useLayoutOptions({ title, onBack: overlayType ? () => onCloseOverlay() : undefined });

  return (
    <>
      {overlayType ? (
        <SettingsOverlay type={overlayType} data={overlayData} onClose={onCloseOverlay} />
      ) : (
        <StyledVerticalStack full gap={8}>
          <StyledVerticalStack full gap={4}>
            <div className="relative w-full">
              <div
                data-testid="settings-saved-language"
                className={`absolute text-sm text-dfxRed-100 text-right w-full pr-4 pointer-events-none transition-opacity duration-100 ${
                  languageSaved ? 'opacity-100' : 'opacity-0'
                }`}
              >
                {translate('screens/payment', 'Saved')}!
              </div>
              <Form control={control} errors={errors}>
                <StyledDropdown<Language>
                  rootRef={rootRef}
                  name="language"
                  label={translate('screens/settings', 'Language')}
                  smallLabel={true}
                  placeholder={translate('general/actions', 'Select') + '...'}
                  items={availableLanguages}
                  labelFunc={(item) => item.name}
                  descriptionFunc={(item) => item.foreignName}
                />
              </Form>
            </div>

            <div className="relative w-full">
              <div
                data-testid="settings-saved-currency"
                className={`absolute text-sm text-dfxRed-100 text-right w-full pr-4 pointer-events-none transition-opacity duration-100 ${
                  currencySaved ? 'opacity-100' : 'opacity-0'
                }`}
              >
                {translate('screens/payment', 'Saved')}!
              </div>
              <Form control={control} errors={errors}>
                <StyledDropdown
                  rootRef={rootRef}
                  name="currency"
                  label={translate('screens/settings', 'Currency')}
                  smallLabel={true}
                  placeholder={translate('general/actions', 'Select') + '...'}
                  items={currencies ?? []}
                  labelFunc={(item) => item.name}
                />
              </Form>
            </div>
          </StyledVerticalStack>

          {isLoadingBankAccounts ? (
            <div className="flex mt-4 w-full justify-center items-center">
              <StyledLoadingSpinner size={SpinnerSize.LG} />
            </div>
          ) : (
            bankAccounts && (
              <StyledVerticalStack full gap={2}>
                <ActionableList
                  label={translate('screens/iban', 'Your Bank Accounts')}
                  addButtonOnClick={() => setOverlayType(OverlayType.ADD_BANK_ACCOUNT)}
                  noItemsHint={true}
                  items={bankAccounts.map((account) => {
                    return {
                      key: account.id,
                      label: account.label ?? `${account.iban.slice(0, 2)} ${account.iban.slice(-4)}`,
                      subLabel: blankedAddress(Utils.formatIban(account.iban) ?? account.iban, { width }),
                      tag: account.default ? translate('screens/settings', 'Default').toUpperCase() : undefined,
                      menuItems: [
                        {
                          label: translate('general/actions', 'Copy'),
                          onClick: () => copy(account.iban),
                          closeOnClick: true,
                        },
                        {
                          label: translate('general/actions', 'Edit'),
                          onClick: () => {
                            setOverlayData(account);
                            setOverlayType(OverlayType.EDIT_BANK_ACCOUNT);
                          },
                        },
                        ...(isEmbedded
                          ? []
                          : [
                              {
                                label: translate('general/actions', 'Delete'),
                                // onClick: () => updateAccount(account.id, { active: false }),
                                onClick: () => {
                                  setOverlayData(account);
                                  setOverlayType(OverlayType.DELETE_BANK_ACCOUNT);
                                },
                                closeOnClick: true,
                              },
                            ]),
                      ].concat(
                        !account.default
                          ? {
                              label: translate('general/actions', 'Set default'),
                              onClick: () => updateAccount(account.id, { default: true }),
                              closeOnClick: true,
                            }
                          : [],
                      ),
                    };
                  })}
                />
              </StyledVerticalStack>
            )
          )}

          {!isUserLoading && (
            <ActionableList
              label={translate('screens/settings', 'Your Addresses')}
              addButtonOnClick={() => navigate('/connect')}
              hideItemsText={translate('screens/settings', 'Hide deleted addresses')}
              showItemsText={translate('screens/settings', 'Show deleted addresses')}
              noItemsHint={true}
              items={addressesList.map((address) => {
                const isDisabled = user?.disabledAddresses.some((d) => d.address === address.address) ?? false;

                return {
                  key: address.address,
                  label: address.label ?? address.wallet,
                  subLabel: displayWalletAddress(address.address, { width }),
                  isDisabled,
                  tag:
                    address.address === user?.activeAddress?.address
                      ? translate('screens/settings', 'Active').toUpperCase()
                      : undefined,
                  menuItems: [
                    {
                      label: translate('general/actions', 'Copy'),
                      onClick: () => copy(address.address),
                      closeOnClick: true,
                    },
                    {
                      label: translate('general/actions', 'Open Explorer'),
                      onClick: () => window.open(address.explorerUrl, '_blank'),
                      closeOnClick: true,
                    },
                    {
                      label: translate('general/actions', 'Rename'),
                      onClick: () => {
                        setOverlayData(address);
                        setOverlayType(OverlayType.RENAME_ADDRESS);
                      },
                      hidden: isDisabled,
                    },
                    {
                      label: translate('general/actions', 'Delete'),
                      onClick: () => {
                        setOverlayData(address);
                        setOverlayType(OverlayType.DELETE_ADDRESS);
                      },
                      hidden: isDisabled || isEmbedded,
                    },
                  ],
                };
              })}
            />
          )}

          {asksForCall && (
            <StyledVerticalStack full gap={2}>
              <h1
                ref={verificationCallRef}
                className="text-dfxGray-800 font-semibold text-base flex justify-center items-center"
              >
                {translate('screens/settings', 'Verification Call')}
              </h1>

              <StyledVerticalStack full gap={4}>
                <p className="text-dfxGray-800 text-sm text-center">
                  {translate('screens/settings', 'Verification may require a phone call. Should we call you?')}
                </p>

                <Form control={control} errors={errors}>
                  <StyledDropdown<boolean>
                    rootRef={rootRef}
                    name="acceptCall"
                    label={translate('screens/settings', 'Phone verification')}
                    smallLabel={true}
                    placeholder={translate('general/actions', 'Select') + '...'}
                    items={[true, false]}
                    labelFunc={(item) =>
                      item
                        ? translate('screens/settings', 'Yes, call me')
                        : translate('screens/settings', "No, don't call me")
                    }
                  />
                </Form>

                {acceptCall && (
                  <Form control={control} errors={errors}>
                    <StyledDropdownMultiChoice<PhoneCallTime>
                      rootRef={rootRef}
                      name="preferredPhoneTimes"
                      label={translate('screens/settings', 'Preferred call time')}
                      smallLabel={true}
                      placeholder={translate('general/actions', 'Select') + '...'}
                      items={Object.values(PhoneCallTime)}
                      labelFunc={(item) => translate('screens/settings', PhoneCallTimeLabels[item])}
                    />
                  </Form>
                )}
              </StyledVerticalStack>
            </StyledVerticalStack>
          )}

          {/* off: no section and no request to /v1/mailPreference */}
          {FeatureFlags.optionalMails && <OptionalMailsSetting onLoaded={() => setIsMailsLoaded(true)} />}

          <StyledVerticalStack full gap={2}>
            <button
              type="button"
              className="text-dfxGray-800 font-semibold text-base flex justify-center items-center gap-1 w-full"
              aria-expanded={open}
              onClick={() => setOpen((current) => !current)}
            >
              {translate('screens/settings', 'Danger Zone')}
              <DfxIcon icon={open ? IconVariant.EXPAND_LESS : IconVariant.EXPAND_MORE} size={IconSize.LG} />
            </button>
            {open && isEmbedded && <SettingsFrameNote />}
            {open && !isEmbedded && (
              <StyledVerticalStack full gap={4}>
                <p className="text-dfxGray-800 text-sm text-center">
                  {translate(
                    'screens/settings',
                    'Deleting your account ends our business relationship. Under Swiss law we are required to retain all data for 10 years and then permanently delete it.',
                  )}
                </p>
                <StyledButton
                  className="dfx-wallet-danger"
                  width={StyledButtonWidth.FULL}
                  label={translate('general/actions', 'Delete account')}
                  onClick={() => setOverlayType(OverlayType.DELETE_ACCOUNT)}
                />
              </StyledVerticalStack>
            )}
          </StyledVerticalStack>
        </StyledVerticalStack>
      )}
    </>
  );
}

interface SettingsOverlayProps {
  type: OverlayType;
  data?: UserAddress | BankAccount;
  onClose: () => void;
}

export function SettingsOverlay({ type, data, onClose }: SettingsOverlayProps): JSX.Element {
  const { width } = useWindowContext();
  const { translate } = useSettingsContext();
  const { renameAddress } = useUserContext();
  const { deleteAddress, deleteAccount, deleteBankAccount } = useSettingsDeletions();
  const { isEmbedded } = useAppHandlingContext();

  if (isEmbedded && FRAME_REFUSED_OVERLAYS.includes(type)) return <SettingsFrameNote />;

  switch (type) {
    case OverlayType.DELETE_ADDRESS:
      const formattedAddress = displayWalletAddress(data ? addressLabel(data as UserAddress) : '', { width });

      return (
        <ConfirmationOverlay
          messageContent={
            <p className="text-dfxBlue-800 mb-2">
              <Trans i18nKey="screens/settings.delete" values={{ address: formattedAddress }}>
                Are you sure you want to delete the address <strong>{formattedAddress}</strong> from your DFX account?
                This action is irreversible.
              </Trans>
            </p>
          }
          cancelLabel={translate('general/actions', 'Cancel')}
          confirmLabel={translate('general/actions', 'Delete')}
          destructive
          onCancel={onClose}
          onConfirm={async () => {
            if (data) await deleteAddress(data as UserAddress);
            onClose();
          }}
        />
      );
    case OverlayType.DELETE_ACCOUNT:
      return (
        <ConfirmationOverlay
          message={translate(
            'screens/settings',
            'Deleting your account ends our business relationship. Under Swiss law we are required to retain all data for 10 years and then permanently delete it.',
          )}
          cancelLabel={translate('general/actions', 'Cancel')}
          confirmLabel={translate('general/actions', 'Delete')}
          destructive
          onCancel={onClose}
          onConfirm={async () => {
            await deleteAccount();
            onClose();
          }}
        />
      );
    case OverlayType.RENAME_ADDRESS:
      const userAddress = data as UserAddress;
      return (
        <EditOverlay
          label={translate('screens/settings', 'Address name')}
          autocomplete="address-label"
          prefill={userAddress?.label ?? userAddress?.wallet}
          placeholder={translate('screens/settings', 'Address name')}
          onCancel={onClose}
          onEdit={async (result) => {
            if (userAddress) await renameAddress(userAddress.address, result);
            onClose();
          }}
        />
      );
    case OverlayType.EDIT_BANK_ACCOUNT:
      return <EditBankAccount bankAccount={data as BankAccount} onClose={onClose} />;
    case OverlayType.ADD_BANK_ACCOUNT:
      return (
        <AddBankAccount
          onSubmit={(_) => onClose()}
          confirmationText={translate(
            'screens/iban',
            'The bank account has been added, all transactions from this IBAN will now be associated with your account.',
          )}
        />
      );
    case OverlayType.DELETE_BANK_ACCOUNT:
      const bankAccount = data as BankAccount;
      const formattedBankAccount = blankedAddress(Utils.formatIban(bankAccount.iban) ?? bankAccount.iban, { width });

      return (
        <ConfirmationOverlay
          messageContent={
            <p className="text-dfxBlue-800 mb-2">
              <Trans i18nKey="screens/settings.delete_iban" values={{ address: formattedBankAccount }}>
                Are you sure you want to delete the bank account <strong>{formattedBankAccount}</strong> from your DFX
                account?
              </Trans>
            </p>
          }
          cancelLabel={translate('general/actions', 'Cancel')}
          confirmLabel={translate('general/actions', 'Delete')}
          destructive
          onCancel={onClose}
          onConfirm={async () => {
            await deleteBankAccount(bankAccount.id);
            onClose();
          }}
        />
      );
    default:
      return <></>;
  }
}
