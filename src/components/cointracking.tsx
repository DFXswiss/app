import { ApiError, ApiKeyInfo, ApiKeyType, TransactionFilterKey, useUserContext } from '@dfx.swiss/react';
import {
  AlignContent,
  Form,
  IconVariant,
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledDataTable,
  StyledDataTableRow,
  StyledDropdown,
  StyledDropdownMultiChoice,
  StyledIconButton,
  StyledLoadingSpinner,
  StyledSpacer,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import copy from 'copy-to-clipboard';
import { useEffect, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useWindowContext } from 'src/contexts/window.context';
import { useAppParams } from 'src/hooks/app-params.hook';
import { historyApiKeyListCapability } from 'src/util/cointracking-key-list-capability.util';
import { blankedAddress, formatSwissDateTime } from 'src/util/utils';
import { ErrorHint } from './error-hint';
import { ConfirmationOverlay } from './overlay/confirmation-overlay';

interface FilterMode {
  key: 'all' | 'filtered';
  label: string;
  value: string;
}

interface Filter {
  key: TransactionFilterKey;
  label: string;
  value: string;
}

interface FormData {
  filterMode?: FilterMode;
  filter?: Filter[];
}

const equalKeys = (a: TransactionFilterKey[] | undefined, b: TransactionFilterKey[] | undefined) =>
  !(a || b) || (a && b && a.length === b.length && a.every((v) => b.includes(v)));

// One key of the list: the account has at most one account key, and each wallet address at most one wallet key.
const isSameKey = (a: ApiKeyInfo, b: ApiKeyInfo) => a.type === b.type && a.address === b.address;

export default function CoinTracking({ rootRef }: { rootRef: React.RefObject<HTMLDivElement | null> }) {
  const { user, filterCT, keyCT, generateKeyCT, deleteKeyCT, updateFilterCT, getKeysCT, deleteChosenKeyCT } =
    useUserContext();
  const { lang } = useAppParams();
  const { translate } = useSettingsContext();
  const { width } = useWindowContext();
  const [error, setError] = useState<string>();
  const [isKeyLoading, setIsKeyLoading] = useState(false);
  const [showNotification, setShowNotification] = useState(false);
  const [apiSecret, setApiSecret] = useState<string | undefined>(undefined);
  // The DFX API's switch historyApiKeyList, which the app follows through the capability canManageHistoryApiKeys of the
  // user: every history key of the account with a delete per key, instead of the one key of keyCT. Off while the API
  // has not said it is on (no user yet, a failed load, an older API). `keys` is undefined until the first list arrived.
  const showKeyList = historyApiKeyListCapability(user);
  // The list, its error and an open confirmation belong to the account they were loaded for while the API reports the
  // switch on. Without the switch (off, withdrawn, an older API) there is no scope, and nothing of them shows or acts.
  const keyListScope = showKeyList ? `account:${user?.accountId ?? ''}` : undefined;
  const keyListScopeRef = useRef(keyListScope);
  keyListScopeRef.current = keyListScope;
  const [keys, setKeys] = useState<ApiKeyInfo[]>();
  const [keysError, setKeysError] = useState<string>();
  const [keyToDelete, setKeyToDelete] = useState<{ key: ApiKeyInfo; scope: string }>();
  const keysRequest = useRef(0);

  const filterOptions = [
    {
      key: 'all',
      label: 'All',
      value: 'Transfer all data',
    },
    {
      key: 'filtered',
      label: 'Filtered',
      value: 'Transfer filtered data',
    },
  ] as FilterMode[];

  const filterTypes = [
    {
      key: 'buy',
      label: 'Buy',
      value: 'Buy transactions',
    },
    {
      key: 'sell',
      label: 'Sell',
      value: 'Sell transactions',
    },
    {
      key: 'staking',
      label: 'Staking',
      value: 'Staking transactions',
    },
    {
      key: 'ref',
      label: 'Referral',
      value: 'Referral rewards',
    },
  ] as Filter[];

  const {
    control,
    formState: { errors },
    setValue,
  } = useForm<FormData>({ mode: 'onTouched' });

  const filterMode = useWatch({ control, name: 'filterMode' })?.key;
  const filter = useWatch({ control, name: 'filter' })?.map((f) => f.key);

  useEffect(() => {
    if (!filterMode) {
      setValue('filterMode', filterOptions[filterCT?.length ? 1 : 0]);
      setValue(
        'filter',
        filterTypes.filter((f) => filterCT?.includes(f.key)),
      );
    }
  }, [filterMode, filterCT]);

  useEffect(() => {
    if (filterMode === 'all' && filterCT?.length) {
      setValue('filter', undefined);
      updateFilter();
    }
  }, [filterMode, filterCT]);

  useEffect(() => {
    if (filter && !equalKeys(filterCT, filter)) {
      updateFilter(filter);
    }
  }, [filter, filterCT]);

  const toggleNotification = () => {
    setShowNotification(true);
    setTimeout(() => setShowNotification(false), 2000);
  };

  const onOpenCt = () => {
    let url = 'https://cointracking.info/?ref=D270827';
    url += lang ? `&language=${lang.toLowerCase()}` : '';
    window.open(url, '_blank');
  };

  const onGenerateKey = () => {
    setIsKeyLoading(true);
    generateKeyCT(filterCT)
      .then((keys) => setApiSecret(keys?.secret))
      .catch((error: ApiError) => setError(error.message ?? 'Unknown error'))
      .finally(() => setIsKeyLoading(false));
  };

  const onDeleteKey = () => {
    setIsKeyLoading(true);
    deleteKeyCT()
      .catch((error: ApiError) => setError(error.message ?? 'Unknown error'))
      .finally(() => setIsKeyLoading(false));
  };

  const updateFilter = (types?: TransactionFilterKey[]) => {
    updateFilterCT(types)
      .then(() => toggleNotification())
      .catch((error: ApiError) => setError(error.message ?? 'Unknown error'));
  };

  // Every change of the user (the first load, and the reload after a key was generated or deleted or the filter was
  // saved) loads the list again; only the answer of the newest request is shown.
  // A new scope (the switch withdrawn or given, another account) drops the list, its error and the confirmation, and
  // no answer or error of a request made before it is applied any more.
  useEffect(() => {
    keysRequest.current++;
    setKeys(undefined);
    setKeysError(undefined);
    setKeyToDelete(undefined);
  }, [keyListScope]);

  useEffect(() => {
    if (!keyListScope) return;

    const request = ++keysRequest.current;
    getKeysCT()
      .then((list) => {
        if (request !== keysRequest.current) return;
        setKeys(list ?? []);
        setKeysError(undefined);
      })
      .catch((error: ApiError) => request === keysRequest.current && setKeysError(error.message ?? 'Unknown error'));
  }, [keyListScope, user]);

  async function onDeleteChosenKey({ key, scope }: { key: ApiKeyInfo; scope: string }): Promise<void> {
    // No delete once the API withdrew the switch or another account signed in since the confirmation opened.
    if (scope !== keyListScopeRef.current) {
      setKeyToDelete(undefined);
      return;
    }

    await deleteChosenKeyCT(key);
    if (scope !== keyListScopeRef.current) return;

    // The key is gone, also when the reload of the user fails; a reload that arrives refreshes the whole list.
    setKeys((list) => list?.filter((k) => !isSameKey(k, key)));
    if (key.type === ApiKeyType.ACCOUNT) setApiSecret(undefined);
    setKeyToDelete(undefined);
  }

  function walletName(key: ApiKeyInfo): string {
    return key.label || blankedAddress(key.address ?? '', { width });
  }

  function filterName(filter?: TransactionFilterKey[]): string {
    return filter?.length
      ? filter.map((f) => translate('screens/payment', filterTypes.find((t) => t.key === f)?.label ?? f)).join(', ')
      : translate('screens/payment', 'All');
  }

  // A confirmation shows only in the scope it was opened in.
  const confirmation = keyToDelete && keyToDelete.scope === keyListScope ? keyToDelete : undefined;

  if (confirmation) {
    return (
      <ConfirmationOverlay
        message={
          confirmation.key.type === ApiKeyType.WALLET
            ? translate(
                'screens/payment',
                'Do you really want to delete the API key of the wallet {{wallet}}? A tax tool that uses this key can no longer download your transactions with it.',
                { wallet: walletName(confirmation.key) },
              )
            : translate(
                'screens/payment',
                'Do you really want to delete the API key of your account? A tax tool that uses this key can no longer download your transactions with it.',
              )
        }
        cancelLabel={translate('general/actions', 'Cancel')}
        confirmLabel={translate('general/actions', 'Delete')}
        destructive
        onCancel={() => setKeyToDelete(undefined)}
        onConfirm={() => onDeleteChosenKey(confirmation)}
      />
    );
  }

  const generateButton = (
    <StyledVerticalStack gap={3} full>
      <StyledButton
        label={translate('screens/payment', 'Generate API key')}
        onClick={onGenerateKey}
        isLoading={isKeyLoading}
      />
    </StyledVerticalStack>
  );

  // A failed list shows its message in the place of the list; link, generate and the import filter stay usable.
  const keyList = keysError ? (
    <div>
      <ErrorHint message={keysError} />
    </div>
  ) : keys === undefined ? (
    <StyledLoadingSpinner size={SpinnerSize.LG} />
  ) : (
    <StyledVerticalStack gap={6} full>
      {keys.some((k) => k.type === ApiKeyType.WALLET) && (
        <p className="text-sm">
          {translate(
            'screens/payment',
            'Keys of a wallet are old keys from before 2022. You can view and delete them, but not change them.',
          )}
        </p>
      )}
      {keys.map((key) => (
        <StyledVerticalStack key={`${key.type}:${key.address ?? ''}`} gap={2} full>
          <p className="font-semibold">
            {translate(
              'screens/payment',
              key.type === ApiKeyType.WALLET ? 'API key of a wallet' : 'API key of your account',
            )}
          </p>
          <StyledDataTable alignContent={AlignContent.RIGHT} minWidth={false}>
            {key.type === ApiKeyType.WALLET && (
              <StyledDataTableRow label={translate('screens/payment', 'Wallet')}>
                <p>{walletName(key)}</p>
              </StyledDataTableRow>
            )}
            <StyledDataTableRow label={translate('screens/payment', 'API key')}>
              <div className="flex flex-row gap-2">
                <p>{blankedAddress(key.key, { width })}</p>
                <StyledIconButton icon={IconVariant.COPY} onClick={() => copy(key.key)} />
              </div>
            </StyledDataTableRow>
            {key.type === ApiKeyType.ACCOUNT && apiSecret && (
              <StyledDataTableRow label={translate('screens/payment', 'API secret')}>
                <p>{blankedAddress(apiSecret, { width })}</p>
                <StyledIconButton icon={IconVariant.COPY} onClick={() => copy(apiSecret)} />
              </StyledDataTableRow>
            )}
            <StyledDataTableRow label={translate('screens/payment', 'Import filter')}>
              <p>{filterName(key.filter)}</p>
            </StyledDataTableRow>
            {key.lastUsed && (
              <StyledDataTableRow label={translate('screens/payment', 'Last used')}>
                <p>{formatSwissDateTime(key.lastUsed)}</p>
              </StyledDataTableRow>
            )}
          </StyledDataTable>
          <StyledButton
            label={translate('screens/payment', 'Delete API key')}
            onClick={() => keyListScope && setKeyToDelete({ key, scope: keyListScope })}
          />
        </StyledVerticalStack>
      ))}
    </StyledVerticalStack>
  );

  return (
    <StyledVerticalStack gap={4} full className="text-dfxBlue-700">
      {error ? (
        <div>
          <ErrorHint message={error} />
        </div>
      ) : (
        <>
          <p>{translate('screens/payment', 'You can link your DFX account to your Cointracking account.')}</p>
          <StyledButton
            label={translate('screens/payment', 'Cointracking homepage')}
            onClick={onOpenCt}
            color={StyledButtonColor.STURDY_WHITE}
          />
          {showKeyList ? (
            <>
              {keyCT == null && generateButton}
              {keyList}
            </>
          ) : keyCT == null ? (
            generateButton
          ) : (
            <StyledVerticalStack gap={4} full>
              <StyledDataTable alignContent={AlignContent.RIGHT} minWidth={false}>
                <StyledDataTableRow label={translate('screens/payment', 'API key')}>
                  <div className="flex flex-row gap-2">
                    <p>{blankedAddress(keyCT, { width })}</p>
                    <StyledIconButton icon={IconVariant.COPY} onClick={() => copy(keyCT)} />
                  </div>
                </StyledDataTableRow>
                {apiSecret && (
                  <StyledDataTableRow label={translate('screens/payment', 'API secret')}>
                    <p>{blankedAddress(apiSecret, { width })}</p>
                    <StyledIconButton icon={IconVariant.COPY} onClick={() => copy(apiSecret)} />
                  </StyledDataTableRow>
                )}
              </StyledDataTable>

              <StyledButton
                label={translate('screens/payment', 'Delete API key')}
                onClick={onDeleteKey}
                isLoading={isKeyLoading}
              />
            </StyledVerticalStack>
          )}
          <StyledSpacer spacing={0} />

          <Form control={control} errors={errors}>
            <StyledVerticalStack gap={4} full className="relative">
              <div
                className={`absolute text-sm text-dfxRed-100 text-right w-full pr-4 transition-opacity duration-100 ${
                  showNotification ? 'opacity-100' : 'opacity-0'
                }`}
              >
                {translate('screens/payment', 'Saved')}!
              </div>
              <StyledDropdown
                label={translate('screens/payment', 'Import filter')}
                name="filterMode"
                rootRef={rootRef}
                placeholder={translate('general/actions', 'Select') + '...'}
                items={filterOptions}
                labelFunc={(item) => translate('screens/payment', item.label)}
                descriptionFunc={(item) => translate('screens/payment', item.value)}
              />
              {filterMode === 'filtered' && (
                <StyledDropdownMultiChoice
                  name="filter"
                  rootRef={rootRef}
                  placeholder={translate('general/actions', 'Select data to import...')}
                  items={filterTypes}
                  labelFunc={(item) => translate('screens/payment', item.label)}
                  descriptionFunc={(item) => translate('screens/payment', item.value)}
                />
              )}
            </StyledVerticalStack>
          </Form>
        </>
      )}
    </StyledVerticalStack>
  );
}
