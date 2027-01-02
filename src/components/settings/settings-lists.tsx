import { BankAccount, useBankAccountContext, UserAddress, useUserContext, Utils } from '@dfx.swiss/react';
import copy from 'copy-to-clipboard';
import { useId, useState, type JSX } from 'react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FoldLine,
  IconButton,
  ICONS,
  ListRow,
  LoadingLine,
  OverflowMenu,
  Rows,
  Section,
} from 'src/components/design';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useWindowContext } from 'src/contexts/window.context';
import { useNavigation } from 'src/hooks/navigation.hook';
import { useSettingsAddresses } from 'src/hooks/settings-page.hook';
import { displayWalletAddress } from 'src/util/lnurl';
import { blankedAddress } from 'src/util/utils';

const EDIT = 'M4 20h4L19 9l-4-4L4 16v4zM13 7l4 4';
const BIN = 'M5 7h14M9 7V5h6v2M7 7l1 12h8l1-12';
const STAR = 'M12 4l2.5 5 5.5.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.5-.8z';
const OPEN = 'M14 5h5v5M19 5l-8 8M17 14v5H5V7h5';

interface BankAccountListProps {
  onAdd: () => void;
  onEdit: (account: BankAccount) => void;
  onDelete: (account: BankAccount) => void;
}

/** "Your Bank Accounts": each with its small actions, and the way to one more. */
export function BankAccountList({ onAdd, onEdit, onDelete }: BankAccountListProps): JSX.Element | null {
  const { translate } = useSettingsContext();
  const { width } = useWindowContext();
  const { bankAccounts, updateAccount, isLoading } = useBankAccountContext();
  // The account that becomes the default one.
  const [changing, setChanging] = useState<number>();

  if (!bankAccounts && !isLoading) return null;

  const addLabel = translate('general/actions', 'Add bank account');

  function makeDefault(id: number): void {
    setChanging(id);
    updateAccount(id, { default: true }).finally(() => setChanging(undefined));
  }

  function rowOf(account: BankAccount): JSX.Element {
    const title = account.label ?? `${account.iban.slice(0, 2)} ${account.iban.slice(-4)}`;
    return (
      <ListRow
        key={account.id}
        title={title}
        detail={blankedAddress(Utils.formatIban(account.iban) ?? account.iban, { width })}
        end={
          <>
            {account.default && <Badge>{translate('screens/settings', 'Default')}</Badge>}
            <OverflowMenu
              label={translate('screens/settings', 'Actions for {{name}}', { name: title })}
              loading={changing === account.id}
              actions={[
                {
                  label: translate('general/actions', 'Copy'),
                  icon: ICONS.copy,
                  onPress: () => copy(account.iban),
                },
                { label: translate('general/actions', 'Edit'), icon: EDIT, onPress: () => onEdit(account) },
                ...(account.default
                  ? []
                  : [
                      {
                        label: translate('general/actions', 'Set default'),
                        icon: STAR,
                        onPress: () => makeDefault(account.id),
                      },
                    ]),
                {
                  label: translate('general/actions', 'Delete'),
                  icon: BIN,
                  danger: true,
                  onPress: () => onDelete(account),
                },
              ]}
            />
          </>
        }
      />
    );
  }

  return (
    <Section
      title={translate('screens/iban', 'Your Bank Accounts')}
      end={!!bankAccounts?.length && <IconButton raised label={addLabel} icon={ICONS.add} onClick={onAdd} />}
    >
      {!bankAccounts ? (
        <Card>
          <LoadingLine />
        </Card>
      ) : bankAccounts.length ? (
        <Rows label={translate('screens/iban', 'Your Bank Accounts')}>{bankAccounts.map(rowOf)}</Rows>
      ) : (
        <EmptyState
          action={
            <Button kind="secondary" onClick={onAdd}>
              {addLabel}
            </Button>
          }
        >
          {translate('general/errors', 'No entries yet')}
        </EmptyState>
      )}
    </Section>
  );
}

interface AddressListProps {
  onRename: (address: UserAddress) => void;
  onDelete: (address: UserAddress) => void;
}

/** "Your Addresses": those in use, and behind a fold line the deleted ones. */
export function AddressList({ onRename, onDelete }: AddressListProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { width } = useWindowContext();
  const { navigate } = useNavigation();
  const { user, isUserLoading } = useUserContext();
  const addresses = useSettingsAddresses();
  const [showDeleted, setShowDeleted] = useState(false);
  const listId = useId();

  const title = translate('screens/settings', 'Your Addresses');
  const connectLabel = translate('screens/home', 'Connect your wallet');
  const isDeleted = ({ address }: UserAddress) => user?.disabledAddresses.some((d) => d.address === address) ?? false;
  const connect = () => navigate('/connect');
  const isLoading = isUserLoading && !user;

  function rowOf(address: UserAddress): JSX.Element {
    const deleted = isDeleted(address);
    const name = address.label ?? address.wallet;
    return (
      <ListRow
        key={address.address}
        title={deleted ? <span className="text-ds-secondary">{name}</span> : name}
        detail={displayWalletAddress(address.address, { width })}
        end={
          <>
            {address.address === user?.activeAddress?.address && (
              <Badge>{translate('screens/settings', 'Active')}</Badge>
            )}
            <OverflowMenu
              label={translate('screens/settings', 'Actions for {{name}}', { name })}
              actions={[
                {
                  label: translate('general/actions', 'Copy'),
                  icon: ICONS.copy,
                  onPress: () => copy(address.address),
                },
                {
                  label: translate('general/actions', 'Open Explorer'),
                  icon: OPEN,
                  onPress: () => window.open(address.explorerUrl, '_blank'),
                },
                ...(deleted
                  ? []
                  : [
                      {
                        label: translate('general/actions', 'Rename'),
                        icon: EDIT,
                        onPress: () => onRename(address),
                      },
                      {
                        label: translate('general/actions', 'Delete'),
                        icon: BIN,
                        danger: true,
                        onPress: () => onDelete(address),
                      },
                    ]),
              ]}
            />
          </>
        }
      />
    );
  }

  return (
    <Section
      title={title}
      end={
        !isLoading &&
        !!addresses.length && <IconButton raised label={connectLabel} icon={ICONS.add} onClick={connect} />
      }
    >
      {isLoading ? (
        <Card>
          <LoadingLine />
        </Card>
      ) : addresses.length ? (
        <div id={listId}>
          <Rows label={title}>
            {addresses.filter((address) => showDeleted || !isDeleted(address)).map(rowOf)}
            {addresses.some(isDeleted) && (
              <FoldLine
                key="deleted"
                expanded={showDeleted}
                controls={listId}
                onToggle={() => setShowDeleted((shown) => !shown)}
              >
                {showDeleted
                  ? translate('screens/settings', 'Hide deleted addresses')
                  : translate('screens/settings', 'Show deleted addresses')}
              </FoldLine>
            )}
          </Rows>
        </div>
      ) : (
        <EmptyState
          action={
            <Button kind="secondary" onClick={connect}>
              {connectLabel}
            </Button>
          }
        >
          {translate('general/errors', 'No entries yet')}
        </EmptyState>
      )}
    </Section>
  );
}
