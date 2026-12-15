import { BankAccount, useBankAccount, useBankAccountContext, Utils, Validations } from '@dfx.swiss/react';
import { StyledModalButton, StyledVerticalStack } from '@dfx.swiss/react-components';
import React, { useEffect, useState } from 'react';
import { AddBankAccount } from 'src/components/payment/add-bank-account';
import { BankAccountParamConfirmation } from 'src/components/payment/bank-account-param-confirmation';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useWindowContext } from 'src/contexts/window.context';
import { useAppParams } from 'src/hooks/app-params.hook';
import { blankedAddress } from 'src/util/utils';
import ActionableList from '../actionable-list';
import { Modal } from '../modal';

interface BankAccountSelectorProps {
  value?: BankAccount;
  onChange: (account: BankAccount) => void;
  placeholder: string;
  isModalOpen: boolean;
  onModalToggle: (isOpen: boolean) => void;
  className?: string;
  // 'dialog' on the passkey wallet's sell page: the wallet has no app header with a Back for a full-screen list, so
  // the list opens as a dialog with its own title and close control that a click beside it or Escape closes too.
  modalVariant?: 'fullscreen' | 'dialog';
  // The accounts to offer when the page loaded them itself (the sell screen, see there); otherwise the app-wide ones.
  accounts?: BankAccount[];
}

export const BankAccountSelector: React.FC<BankAccountSelectorProps> = ({
  value,
  onChange,
  placeholder,
  isModalOpen = false,
  onModalToggle,
  className = '',
  modalVariant = 'fullscreen',
  accounts,
}) => {
  const { translate } = useSettingsContext();
  const { allowedCountries } = useSettingsContext();
  const { bankAccounts: contextAccounts } = useBankAccountContext();
  const bankAccounts = accounts ?? contextAccounts;
  const { getAccount } = useBankAccount();
  const { bankAccount } = useAppParams();
  const { width } = useWindowContext();

  const [confirmedIban, setConfirmedIban] = useState<string>();
  const isDialog = modalVariant === 'dialog';
  const dialogTitle = translate('screens/sell', 'Select payment account');

  // The `bank-account` link parameter is unsigned. It is only a default for an empty selection and never replaces an
  // account the customer chose; an IBAN that is not on the account is added only after the customer confirms it.
  useEffect(() => {
    if (!bankAccounts || value) return;

    const fromParam = bankAccount ? getAccount(bankAccounts, bankAccount) : undefined;
    const fallback = bankAccounts.find((a) => a.default) ?? (bankAccounts.length === 1 ? bankAccounts[0] : undefined);
    const account = fromParam ?? fallback;

    if (account) onChange(account);
  }, [bankAccount, getAccount, bankAccounts, value, onChange]);

  const paramIbanToConfirm =
    bankAccount &&
    bankAccounts &&
    bankAccount !== confirmedIban &&
    !getAccount(bankAccounts, bankAccount) &&
    Validations.Iban(allowedCountries).validate(bankAccount) === true
      ? bankAccount
      : undefined;

  return (
    <>
      <StyledModalButton
        onClick={() => onModalToggle(true)}
        onBlur={() => undefined}
        placeholder={translate('screens/sell', placeholder)}
        value={Utils.formatIban(value?.iban) ?? undefined}
        description={value?.label}
      />

      {paramIbanToConfirm && (
        <BankAccountParamConfirmation
          key={paramIbanToConfirm}
          iban={paramIbanToConfirm}
          onConfirmed={(account) => {
            setConfirmedIban(paramIbanToConfirm);
            onChange(account);
          }}
        />
      )}

      <Modal
        isOpen={isModalOpen}
        onClose={() => onModalToggle(false)}
        className={className}
        variant={modalVariant}
        maxWidthClass={isDialog ? 'max-w-lg' : undefined}
        label={dialogTitle}
        // The app's header names the full-screen list already; the wallet's dialog has no header and names it here.
        title={isDialog ? <h2 className="text-lg font-semibold">{dialogTitle}</h2> : undefined}
      >
        {/* In the dialog a padding of its own replaces the wide side margin of the full-screen list. */}
        <div className={isDialog ? 'px-6 pb-6' : undefined}>
          <StyledVerticalStack gap={6} center marginX={isDialog ? 0 : 9}>
            <ActionableList
              items={bankAccounts?.map((account) => {
                return {
                  key: account.id,
                  label: account.label ?? `${account.iban.slice(0, 2)} ${account.iban.slice(-4)}`,
                  subLabel: blankedAddress(Utils.formatIban(account.iban) ?? account.iban, { width }),
                  tag: account.default ? translate('screens/settings', 'Default').toUpperCase() : undefined,
                  onClick: () => {
                    onChange(account);
                    onModalToggle(false);
                  },
                };
              })}
            />

            <AddBankAccount
              onSubmit={(account) => {
                onChange(account);
                onModalToggle(false);
              }}
            />
          </StyledVerticalStack>
        </div>
      </Modal>
    </>
  );
};
