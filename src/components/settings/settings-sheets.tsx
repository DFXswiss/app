import {
  ApiError,
  BankAccount,
  CreateBankAccount,
  Fiat,
  SupportIssueType,
  useBankAccountContext,
  useFiatContext,
  UserAddress,
  useUserContext,
  Utils,
  Validations,
} from '@dfx.swiss/react';
import { useState, type JSX, type MouseEvent, type ReactNode } from 'react';
import { Controller, useForm, type Control, type FieldValues, type Path, type RegisterOptions } from 'react-hook-form';
import { Trans } from 'react-i18next';
import { Button, Notice, Sheet, TextField } from 'src/components/design';
import { ErrorNotice } from 'src/components/error-notice';
import { addressLabel } from 'src/config/labels';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useWindowContext } from 'src/contexts/window.context';
import { useNavigation } from 'src/hooks/navigation.hook';
import { useSettingsDeletions } from 'src/hooks/settings-page.hook';
import { BankAccountRejectionCode, isApiRejection } from 'src/util/known-rejections';
import { displayWalletAddress } from 'src/util/lnurl';
import { blankedAddress } from 'src/util/utils';
import { SettingChoice } from './setting-choice';

export const DELETE_ACCOUNT_NOTE =
  'Deleting your account ends our business relationship. Under Swiss law we are required to retain all data for 10 years and then permanently delete it.';

// What lies over the settings page: one short task or one confirmation at a time.
export type SettingsDialog =
  | { kind: 'delete-account' | 'add-bank-account' }
  | { kind: 'delete-address' | 'rename-address'; address: UserAddress }
  | { kind: 'delete-bank-account' | 'edit-bank-account'; account: BankAccount };

const TITLES: Record<SettingsDialog['kind'], string> = {
  'delete-account': 'Delete account',
  'add-bank-account': 'Add bank account',
  'delete-address': 'Delete address',
  'rename-address': 'Rename address',
  'delete-bank-account': 'Delete bank account',
  'edit-bank-account': 'Edit bank account',
};

interface SheetProps {
  title: string;
  onClose: () => void;
}

export function SettingsSheet({ dialog, onClose }: { dialog: SettingsDialog; onClose: () => void }): JSX.Element {
  const { translate } = useSettingsContext();
  const sheet = { title: `${translate('general/actions', TITLES[dialog.kind])}?`, onClose };

  switch (dialog.kind) {
    case 'delete-account':
      return <DeleteAccountSheet {...sheet} />;
    case 'add-bank-account':
      return <AddBankAccountSheet {...sheet} />;
    case 'delete-address':
      return <DeleteAddressSheet {...sheet} address={dialog.address} />;
    case 'rename-address':
      return <RenameAddressSheet {...sheet} address={dialog.address} />;
    case 'delete-bank-account':
      return <DeleteBankAccountSheet {...sheet} account={dialog.account} />;
    case 'edit-bank-account':
      return <EditBankAccountSheet {...sheet} account={dialog.account} />;
  }
}

// One action of a sheet: it closes the sheet once it is done, and its failure stays in the sheet.
function useSheetAction(onClose: () => void) {
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string>();

  function run(action: () => Promise<unknown>): void {
    setIsRunning(true);
    setError(undefined);
    action()
      .then(onClose)
      .catch((e: ApiError) => setError(e.message ?? 'Unknown error'))
      .finally(() => setIsRunning(false));
  }

  return { isRunning, error, run };
}

// --- Confirmations of a deletion --- //

interface DeletionSheetProps extends SheetProps {
  onConfirm: () => Promise<void>;
  children: ReactNode;
}

function DeletionSheet({ title, onClose, onConfirm, children }: DeletionSheetProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { isRunning, error, run } = useSheetAction(onClose);

  return (
    <Sheet isOpen title={title} onClose={onClose} busy={isRunning}>
      <p>{children}</p>
      {error && <ErrorNotice message={error} />}
      <Button kind="danger" loading={isRunning} onClick={() => run(onConfirm)}>
        {translate('general/actions', 'Delete')}
      </Button>
      <Button kind="secondary" disabled={isRunning} onClick={onClose}>
        {translate('general/actions', 'Cancel')}
      </Button>
    </Sheet>
  );
}

function DeleteAccountSheet(sheet: SheetProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { deleteAccount } = useSettingsDeletions();

  return (
    <DeletionSheet {...sheet} onConfirm={deleteAccount}>
      {translate('screens/settings', DELETE_ACCOUNT_NOTE)}
    </DeletionSheet>
  );
}

function DeleteAddressSheet({ address, ...sheet }: SheetProps & { address: UserAddress }): JSX.Element {
  const { width } = useWindowContext();
  const { deleteAddress } = useSettingsDeletions();
  const shown = displayWalletAddress(addressLabel(address), { width });

  return (
    <DeletionSheet {...sheet} onConfirm={() => deleteAddress(address)}>
      <Trans i18nKey="screens/settings.delete" values={{ address: shown }}>
        Are you sure you want to delete the address <strong>{shown}</strong> from your DFX account? This action is
        irreversible.
      </Trans>
    </DeletionSheet>
  );
}

function DeleteBankAccountSheet({ account, ...sheet }: SheetProps & { account: BankAccount }): JSX.Element {
  const { width } = useWindowContext();
  const { deleteBankAccount } = useSettingsDeletions();
  const shown = blankedAddress(Utils.formatIban(account.iban) ?? account.iban, { width });

  return (
    <DeletionSheet {...sheet} onConfirm={() => deleteBankAccount(account.id)}>
      <Trans i18nKey="screens/settings.delete_iban" values={{ address: shown }}>
        Are you sure you want to delete the bank account <strong>{shown}</strong> from your DFX account?
      </Trans>
    </DeletionSheet>
  );
}

// --- Forms --- //

// The fields of a sheet and below them its two buttons; the Enter key saves as well.
function SheetForm({ onSubmit, children }: { onSubmit: () => void; children: ReactNode }): JSX.Element {
  return (
    <form
      noValidate
      className="flex flex-col gap-ds-group"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
    </form>
  );
}

interface FormFieldProps<T extends FieldValues> {
  control: Control<T>;
  name: Path<T>;
  label: string;
  placeholder: string;
  // the name of the field in the page, by which a browser remembers its entries
  entry: string;
  rules?: Pick<RegisterOptions<T, Path<T>>, 'required' | 'validate' | 'pattern'>;
}

function FormField<T extends FieldValues>({ control, name, rules, entry, ...field }: FormFieldProps<T>): JSX.Element {
  const { translateError } = useSettingsContext();
  return (
    <Controller
      control={control}
      name={name}
      rules={rules}
      render={({ field: { value, onChange, onBlur, ref }, fieldState: { error } }) => (
        <TextField
          {...field}
          ref={ref}
          name={entry}
          value={value ?? ''}
          onChange={onChange}
          onBlur={onBlur}
          error={error?.message && translateError(error.message)}
        />
      )}
    />
  );
}

function FormButtons({
  isRunning,
  disabled,
  onClose,
}: {
  isRunning: boolean;
  disabled: boolean;
  onClose: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <>
      <Button type="submit" disabled={disabled} loading={isRunning}>
        {translate('general/actions', 'Save')}
      </Button>
      <Button kind="secondary" disabled={isRunning} onClick={onClose}>
        {translate('general/actions', 'Cancel')}
      </Button>
    </>
  );
}

function RenameAddressSheet({ address, title, onClose }: SheetProps & { address: UserAddress }): JSX.Element {
  const { translate } = useSettingsContext();
  const { renameAddress } = useUserContext();
  const { isRunning, error, run } = useSheetAction(onClose);
  const {
    control,
    handleSubmit,
    formState: { isValid },
  } = useForm<{ label: string }>({ mode: 'onTouched', defaultValues: { label: address.label ?? address.wallet } });
  const rules = Utils.createRules({ label: Validations.Required });
  const label = translate('screens/settings', 'Address name');

  return (
    <Sheet isOpen title={title} onClose={onClose} busy={isRunning}>
      <SheetForm onSubmit={handleSubmit((data) => run(() => renameAddress(address.address, data.label)))}>
        <FormField
          control={control}
          name="label"
          entry="address-label"
          label={label}
          placeholder={label}
          rules={rules.label}
        />
        {error && <ErrorNotice message={error} />}
        <FormButtons isRunning={isRunning} disabled={!isValid} onClose={onClose} />
      </SheetForm>
    </Sheet>
  );
}

function EditBankAccountSheet({ account, title, onClose }: SheetProps & { account: BankAccount }): JSX.Element {
  const { translate } = useSettingsContext();
  const { updateAccount } = useBankAccountContext();
  const { currencies } = useFiatContext();
  const { isRunning, error, run } = useSheetAction(onClose);
  const { control, handleSubmit, watch } = useForm<{ label: string; preferredCurrency: Fiat }>({
    mode: 'onChange',
    defaultValues: { label: account.label, preferredCurrency: account.preferredCurrency },
  });
  const { label, preferredCurrency } = watch();
  const isUnchanged = label === account.label && preferredCurrency === account.preferredCurrency;
  const labelText = translate('screens/settings', 'Label');

  return (
    <Sheet isOpen title={title} onClose={onClose} busy={isRunning}>
      <SheetForm onSubmit={handleSubmit(() => run(() => updateAccount(account.id, { label, preferredCurrency })))}>
        <FormField control={control} name="label" entry="label" label={labelText} placeholder={labelText} />
        <Controller
          control={control}
          name="preferredCurrency"
          render={({ field: { value, onChange } }) => (
            <SettingChoice
              label={translate('screens/settings', 'Currency')}
              options={(currencies ?? []).map(({ id, name }) => ({ value: `${id}`, label: name }))}
              value={value && `${value.id}`}
              onChange={(id) => onChange(currencies?.find((currency) => `${currency.id}` === id))}
            />
          )}
        />
        {error && <ErrorNotice message={error} />}
        <FormButtons isRunning={isRunning} disabled={isUnchanged} onClose={onClose} />
      </SheetForm>
    </Sheet>
  );
}

// A way out in a sentence, to a page of the app. Its text is a property, because `Trans` empties the content of an
// element whose place in the translation has none.
function TextLink({ label, href, onPress }: { label: string; href: string; onPress: () => void }): JSX.Element {
  return (
    <a
      href={href}
      className="text-ds-ink underline"
      onClick={(event: MouseEvent) => {
        event.preventDefault();
        onPress();
      }}
    >
      {label}
    </a>
  );
}

type Refusal = { kind: 'multi-account' | 'kyc-only' } | { kind: 'other'; message: string; code?: string };

function refusalOf(e: ApiError): Refusal {
  const isRefused = (code: string) => e.statusCode === 400 && isApiRejection(e, code);
  if (isRefused(BankAccountRejectionCode.MULTI_ACCOUNT_IBAN)) return { kind: 'multi-account' };
  if (isRefused(BankAccountRejectionCode.KYC_ONLY_ACCOUNT)) return { kind: 'kyc-only' };
  return { kind: 'other', message: e.message ?? 'Unknown error', code: e.code };
}

// Why the account was not added. Two refusals name the way out.
function RefusalNotice({ refusal }: { refusal: Refusal }): JSX.Element {
  const { translate } = useSettingsContext();
  const { navigate } = useNavigation();

  if (refusal.kind === 'other') return <ErrorNotice message={refusal.message} code={refusal.code} />;
  if (refusal.kind === 'multi-account') {
    const support = new URL('support', process.env.REACT_APP_PUBLIC_URL).href;
    const issue = `/support/issue?issue-type=${SupportIssueType.GENERIC_ISSUE}`;
    return (
      <Notice
        kind="error"
        title={
          <Trans i18nKey="general/errors.iban">
            {`This is a multi-account IBAN and cannot be added as a personal account. Please open a support ticket at `}
            <TextLink label={support} href={issue} onPress={() => navigate(issue)} />
            {` and attach the bank transaction confirmation as a PDF.`}
          </Trans>
        }
      />
    );
  }
  return (
    <Notice
      kind="error"
      title={
        <Trans i18nKey="general/errors.ibanKycOnly">
          {`A bank account can only be added once a wallet is linked to this account. `}
          <TextLink
            label={translate('screens/home', 'Connect your wallet')}
            href="/connect"
            onPress={() => navigate('/connect', { setRedirect: true })}
          />
        </Trans>
      }
    />
  );
}

function AddBankAccountSheet({ title, onClose }: SheetProps): JSX.Element {
  const { translate, allowedCountries } = useSettingsContext();
  const { createAccount } = useBankAccountContext();
  const [isRunning, setIsRunning] = useState(false);
  const [isAdded, setIsAdded] = useState(false);
  const [refusal, setRefusal] = useState<Refusal>();
  const {
    control,
    handleSubmit,
    formState: { isValid },
  } = useForm<CreateBankAccount>({ mode: 'onTouched' });
  const rules = Utils.createRules({ iban: [Validations.Required, Validations.Iban(allowedCountries)] });

  function add(newAccount: CreateBankAccount): void {
    setRefusal(undefined);
    setIsRunning(true);
    createAccount(newAccount)
      .then(() => setIsAdded(true))
      .catch((e: ApiError) => setRefusal(refusalOf(e)))
      .finally(() => setIsRunning(false));
  }

  return (
    <Sheet isOpen title={title} onClose={onClose} busy={isRunning}>
      {isAdded ? (
        <>
          <Notice
            kind="success"
            title={translate(
              'screens/iban',
              'The bank account has been added, all transactions from this IBAN will now be associated with your account.',
            )}
          />
          <Button onClick={onClose}>{translate('general/actions', 'OK')}</Button>
        </>
      ) : (
        <SheetForm onSubmit={handleSubmit(add)}>
          <FormField
            control={control}
            name="iban"
            entry="iban"
            label={translate('screens/payment', 'IBAN')}
            placeholder="XX XXXX XXXX XXXX XXXX X"
            rules={rules.iban}
          />
          <FormField
            control={control}
            name="label"
            entry="iban-label"
            label={translate('screens/sell', 'Optional - Account Designation')}
            placeholder={translate('screens/sell', 'e.g. Deutsche Bank')}
          />
          {refusal && <RefusalNotice refusal={refusal} />}
          <Button type="submit" disabled={!isValid} loading={isRunning}>
            {translate('general/actions', 'Add bank account')}
          </Button>
        </SheetForm>
      )}
    </Sheet>
  );
}
