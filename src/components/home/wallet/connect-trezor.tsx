import { Blockchain, useAuthContext } from '@dfx.swiss/react';
import {
  Form,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledDropdown,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { useEffect, useState, type JSX } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { BitcoinAddressType } from '../../../config/key-path';
import { useSettingsContext } from '../../../contexts/settings.context';
import { WalletBlockchains, WalletType, useWalletContext } from '../../../contexts/wallet.context';
import { useBlockchain } from '../../../hooks/blockchain.hook';
import { useDeferredPromise } from '../../../hooks/deferred-promise.hook';
import { TrezorWallet, useTrezor } from '../../../hooks/wallets/trezor.hook';
import { AbortError } from '../../../util/abort-error';
import { ConnectBase } from '../connect-base';
import {
  Account,
  Address,
  ConnectContentProps,
  ConnectError,
  ConnectInstructions,
  ConnectProps,
} from '../connect-shared';

interface Props extends ConnectProps {
  wallet: TrezorWallet;
}

export default function ConnectTrezor(props: Props): JSX.Element {
  const { isSupported, defaultAddressType, connect, signMessage, fetchAddresses } = useTrezor();
  const { session } = useAuthContext();
  const { activeWallet } = useWalletContext();

  const [addresses, setAddresses] = useState<string[]>();
  const [addressLoading, setAddressLoading] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  const [createAddressPromise, addressPromise] = useDeferredPromise<Account>();
  const [selectedType, setSelectedType] = useState<BitcoinAddressType>();
  const [selectedAccountIndex, setSelectedAccountIndex] = useState<number>();

  async function getAccount(wallet: WalletType, _b: Blockchain, isReconnect: boolean): Promise<Account> {
    if (isReconnect && session?.address) return { address: session.address };

    const address = await connect(wallet as TrezorWallet, defaultAddressType);
    setAddresses([address]);

    return createAddressPromise();
  }

  function onAddressSelect(accountIndex: number, type: BitcoinAddressType, address: Address) {
    addressPromise?.resolve({ accountIndex, ...address, type });
    setAddresses(undefined);
  }

  // A failed load ends the spinner: a cancel in Trezor Suite keeps the list as it is, any other error is shown.
  async function onLoadAddresses(accountIndex: number, type: BitcoinAddressType) {
    setAddressLoading(true);
    setLoadError(undefined);
    if (type !== selectedType) setAddresses([]);
    if (accountIndex !== selectedAccountIndex) setAddresses([]);

    try {
      const loadAddresses = await fetchAddresses(
        props.wallet,
        type !== selectedType || !addresses || accountIndex !== selectedAccountIndex ? 0 : addresses.length,
        10,
        accountIndex,
        type,
      );

      setSelectedType(type);
      setSelectedAccountIndex(accountIndex);
      setAddresses((a) => a?.concat(...loadAddresses));
    } catch (e) {
      if (!(e instanceof AbortError)) setLoadError((e as Error).message);
    } finally {
      setAddressLoading(false);
    }
  }

  return (
    <ConnectBase
      isSupported={isSupported}
      getAccount={getAccount}
      signMessage={(msg, _a, _b, accountIndex, index, type) =>
        signMessage(msg, props.wallet, accountIndex ?? 0, index ?? 0, type ?? defaultAddressType)
      }
      renderContent={(p) => (
        <Content
          addresses={addresses}
          onLoadAddresses={onLoadAddresses}
          onAddressSelect={onAddressSelect}
          addressLoading={addressLoading}
          wallet={props.wallet}
          blockchain={props.blockchain}
          {...p}
          error={p.error ?? loadError}
        />
      )}
      autoConnect={activeWallet === props.wallet}
      {...props}
    />
  );
}

interface ContentProps extends ConnectContentProps {
  addressLoading: boolean;
  wallet: WalletType;
  blockchain?: Blockchain;
  addresses?: string[];
  onAddressSelect: (accountIndex: number, type: BitcoinAddressType, address: Address) => void;
  onLoadAddresses: (accountIndex: number, type: BitcoinAddressType) => void;
}

function Content({
  rootRef,
  connect,
  isConnecting,
  addresses,
  onAddressSelect,
  onLoadAddresses,
  addressLoading,
  error,
  wallet,
  blockchain: blockchainProp,
  onSwitch,
}: ContentProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { addressTypes, defaultAddressType } = useTrezor();
  const { toString } = useBlockchain();

  // WalletBlockchains lists the chains of both Trezor wallets
  const blockchainOptions = [WalletType.TREZOR_BTC, WalletType.TREZOR_ETH].flatMap(
    (w) => WalletBlockchains[w] as Blockchain[],
  );
  const defaultBlockchain =
    blockchainOptions.find((b) => b === blockchainProp) ??
    (wallet === WalletType.TREZOR_BTC ? blockchainOptions[0] : blockchainOptions[1]);

  // form
  const { control, setValue } = useForm<{
    type: BitcoinAddressType;
    address?: Address;
    accountIndex: number;
    blockchain: Blockchain;
  }>({
    defaultValues: { type: defaultAddressType, accountIndex: 0, blockchain: defaultBlockchain },
  });

  const selectedBlockchain = useWatch({ control, name: 'blockchain' });

  const selectedType = useWatch({ control, name: 'type' });
  const selectedAddress = useWatch({ control, name: 'address' });
  const selectedAccountIndex = useWatch({ control, name: 'accountIndex' });

  useEffect(() => {
    if (addresses?.length == 1) setValue('address', { address: addresses[0], index: 0 });
  }, [addresses]);

  useEffect(() => {
    if (addresses?.length) {
      setValue('address', undefined);
      onLoadAddresses(selectedAccountIndex, selectedType);
    }
  }, [selectedAccountIndex, selectedType]);
  const steps = [
    'Connect your {{device}} with your computer',
    'Click on "Continue in Trezor Suite"',
    'Follow the steps in Trezor Suite (desktop app, or Suite Web in a Chromium browser such as Chrome)',
    'Confirm "Sign message" on your {{device}}',
  ];

  return (
    <>
      <Form control={control} errors={{}}>
        <StyledVerticalStack gap={5} center full>
          {!addresses && (
            <StyledDropdown<Blockchain>
              rootRef={rootRef}
              name="blockchain"
              items={blockchainOptions}
              labelFunc={(item) => toString(item)}
              full
              disabled={isConnecting}
              label={translate('screens/home', 'Blockchain')}
            />
          )}

          {addresses ? (
            <>
              {wallet === WalletType.TREZOR_BTC && (
                <StyledDropdown<BitcoinAddressType>
                  rootRef={rootRef}
                  label={translate('screens/home', 'Address type')}
                  name="type"
                  items={addressTypes}
                  labelFunc={(item) => item}
                  full
                  disabled={addressLoading}
                />
              )}
              <StyledDropdown<number>
                rootRef={rootRef}
                name="accountIndex"
                items={[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]}
                labelFunc={(item) => item.toString()}
                full
                disabled={addressLoading}
                placeholder={translate('general/actions', 'Select') + '...'}
                label={translate('screens/home', 'Account index')}
              />
              <StyledDropdown<Address>
                rootRef={rootRef}
                name="address"
                items={addresses.map((a, i) => ({ address: a, index: i }))}
                labelFunc={(item) => item.address}
                descriptionFunc={(item) => `Index ${item.index}`}
                full
                disabled={addressLoading}
                placeholder={translate('general/actions', 'Select') + '...'}
                label={translate('screens/home', 'Address index')}
              />

              <StyledButton
                width={StyledButtonWidth.MIN}
                label={translate('screens/home', 'Load more addresses')}
                onClick={() => onLoadAddresses(selectedAccountIndex, selectedType)}
                caps={false}
                className="my-4"
                isLoading={addressLoading}
                color={StyledButtonColor.STURDY_WHITE}
              />
            </>
          ) : (
            <ConnectInstructions
              steps={steps}
              params={{ device: 'Trezor' }}
              img="https://dfx.swiss/images/app/trezorready_en.jpg"
            />
          )}

          {error && <ConnectError error={error} />}

          <StyledButton
            label={translate('general/actions', 'Continue in Trezor Suite')}
            onClick={
              addresses
                ? selectedAddress
                  ? () => onAddressSelect(selectedAccountIndex, selectedType, selectedAddress)
                  : () => undefined
                : () => {
                    const targetWallet =
                      selectedBlockchain === Blockchain.BITCOIN ? WalletType.TREZOR_BTC : WalletType.TREZOR_ETH;
                    if (targetWallet !== wallet) {
                      onSwitch(targetWallet);
                    } else {
                      connect(selectedBlockchain);
                    }
                  }
            }
            width={StyledButtonWidth.MIN}
            className="self-center"
            isLoading={isConnecting && !addresses}
            disabled={addresses && !selectedAddress}
          />
        </StyledVerticalStack>
      </Form>
    </>
  );
}
