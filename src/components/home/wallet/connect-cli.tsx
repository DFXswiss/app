import { Blockchain, Utils, Validations, useAuthContext } from '@dfx.swiss/react';
import {
  CopyButton,
  Form,
  StyledButton,
  StyledButtonWidth,
  StyledDropdown,
  StyledHorizontalStack,
  StyledInput,
  StyledLink,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { useEffect, useRef, useState, type JSX } from 'react';
import { UseFormReturn, useForm, useWatch } from 'react-hook-form';
import { useSettingsContext } from '../../../contexts/settings.context';
import { WalletBlockchains, WalletType, useWalletContext } from '../../../contexts/wallet.context';
import { useAppParams } from '../../../hooks/app-params.hook';
import { useBlockchain } from '../../../hooks/blockchain.hook';
import { useClipboard } from '../../../hooks/clipboard.hook';
import { SignInfo, signsStaticMessage, useSignInChallenge } from '../../../hooks/sign-in-challenge.hook';
import { Lnurl } from '../../../util/lnurl';
import { ConnectBase } from '../connect-base';
import { Account, ConnectContentProps, ConnectError, ConnectProps } from '../connect-shared';

interface FormData {
  blockchain: Blockchain;
  address: string;
  signature: string;
  key?: string;
  // the sign info of the text shown to sign, which the login sends with the signature
  signInfo?: SignInfo;
}

const Wallets = [
  WalletType.CLI_BTC,
  WalletType.CLI_LN,
  WalletType.CLI_ETH,
  WalletType.CLI_FIRO,
  WalletType.CLI_XMR,
  WalletType.CLI_ZANO,
  WalletType.CLI_ICP,
  WalletType.CLI_ADA,
  WalletType.CLI_SOL,
  WalletType.CLI_TRX,
  WalletType.CLI_SPARK,
  WalletType.CLI_ARK,
];

const SupportedBlockchains = Wallets.map((w) => WalletBlockchains[w])
  .filter((c) => c)
  .flat() as Blockchain[];

// The CLI login holds no password: the address is no username and the signature (or a custody provider key) must
// never land in a password manager, where it would be saved as a login of this origin and later offered for other
// passwords. StyledInput's `autocomplete` only sets the field's name; these attributes reach the input through its
// spread of further props.
const NO_PASSWORD_MANAGER = {
  autoComplete: 'off',
  autoCapitalize: 'off',
  autoCorrect: 'off',
  spellCheck: false,
  'data-1p-ignore': 'true',
  'data-lpignore': 'true',
  'data-form-type': 'other',
} as const;

// Masked by style, not a password field: browsers ignore autocomplete="off" on password fields and offer to save them.
// StyledInput's style is replaced as a whole, so its default padding (12px without prefix or button) is kept here.
const MASKED_SIGNATURE = {
  ...NO_PASSWORD_MANAGER,
  type: 'text',
  style: { paddingLeft: 12, paddingRight: 12, WebkitTextSecurity: 'disc' },
} as const;

// a custody provider key is accepted in place of a signature for any address
const masterKeyFormat = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const bitcoinSignatureFormat = '.{87}=|[A-Za-z0-9+/]+={0,2}';
// smart contract wallet signatures (ERC-1271, ERC-6492) are longer than 65 bytes
const evmSignatureFormat = '(0x)?[a-fA-F0-9]{130,}';

function signatureFormat(format: string): RegExp {
  return new RegExp(`^(${masterKeyFormat}|${format})$`);
}

const signatureRegex: { [wallet in WalletType]?: RegExp } = {
  [WalletType.CLI_BTC]: signatureFormat(bitcoinSignatureFormat),
  [WalletType.CLI_SPARK]: signatureFormat(bitcoinSignatureFormat),
  [WalletType.CLI_ARK]: signatureFormat(bitcoinSignatureFormat),
  [WalletType.CLI_FIRO]: signatureFormat(bitcoinSignatureFormat),
  [WalletType.CLI_LN]: signatureFormat('[a-z0-9]{104}|[a-z0-9]{140,146}'),
  [WalletType.CLI_XMR]: signatureFormat('SigV\\d[0-9a-zA-Z]{88}'),
  [WalletType.CLI_ETH]: signatureFormat(evmSignatureFormat),
  [WalletType.CLI_TRX]: signatureFormat(evmSignatureFormat),
  [WalletType.CLI_ADA]: signatureFormat('[a-fA-F0-9]+'),
  [WalletType.CLI_SOL]: signatureFormat('[1-9A-HJ-NP-Za-km-z]{87,88}'),
  [WalletType.CLI_ZANO]: signatureFormat('[a-fA-F0-9]{128}'),
  [WalletType.CLI_ICP]: signatureFormat('[a-fA-F0-9]{128,144}'),
};

// the longest delay setTimeout keeps; a longer one would fire at once
const MAX_TIMER_MS = 2 ** 31 - 1;

function encodeAddress(address: string): string {
  return /^\S+@\S+\.\S+$/.test(address) ? Lnurl.addressToLnurl(address) : address;
}

export default function ConnectCli(props: ConnectProps): JSX.Element {
  const { session } = useAuthContext();
  const { activeWallet } = useWalletContext();

  const form = useForm<FormData>({
    mode: 'onTouched',
    defaultValues: { blockchain: props.blockchain ?? SupportedBlockchains[0] },
  });

  async function getAccount(_w: WalletType, _b: Blockchain, isReconnect: boolean): Promise<Account> {
    if (isReconnect && session?.address && !props.isConnect) return { address: session.address };

    const values = form.getValues();
    values.address = encodeAddress(values.address);
    values.signature = values.signature?.trim();
    return values;
  }

  async function getSignature(): Promise<never> {
    throw new Error('Invalid signature call');
  }

  return (
    <ConnectBase
      isSupported={() => true}
      getAccount={getAccount}
      signMessage={getSignature}
      renderContent={(p) => <Content wallet={props.wallet} form={form} {...p} />}
      autoConnect={activeWallet === props.wallet && !props.isConnect}
      {...props}
    />
  );
}

interface ContentProps extends ConnectContentProps {
  wallet: WalletType;
  form: UseFormReturn<FormData>;
}

function Content({ wallet, isConnecting, connect, error, form, onSwitch, rootRef }: ContentProps): JSX.Element {
  const { translate, translateError, language } = useSettingsContext();
  const { copy } = useClipboard();
  const { getSignInfo } = useSignInChallenge();
  const { toString } = useBlockchain();

  const addressRegex: { [wallet in WalletType]?: RegExp } = {
    [WalletType.CLI_BTC]: /^([13]|bc1)[a-zA-HJ-NP-Z0-9]{25,62}$/,
    [WalletType.CLI_LN]: /^((LNURL|LNDHUB)[A-Z0-9]{25,250}|LNNID[A-Z0-9]{66}|\S+@\S+\.\S+)$/,
    [WalletType.CLI_FIRO]: /^a[a-zA-HJ-NP-Z0-9]{33}$/,
    [WalletType.CLI_XMR]: /^[48][0-9AB][1-9A-HJ-NP-Za-km-z]{93}$/,
    [WalletType.CLI_ZANO]: /^(Z[a-zA-Z0-9]{96}|iZ[a-zA-Z0-9]{106})$/,
    [WalletType.CLI_ICP]: /^[a-z0-9]{5}(-[a-z0-9]{5}){1,10}(-[a-z0-9]{3})?$/,
    [WalletType.CLI_ETH]: /^0x\w{40}$/,
    [WalletType.CLI_ADA]: /^(stake[a-z0-9]+|addr1[a-z0-9]+)$/,
    [WalletType.CLI_SOL]: /^[1-9A-HJ-NP-Za-km-z]{43,44}$/,
    [WalletType.CLI_TRX]: /^T[1-9A-HJ-NP-Za-km-z]{32,34}$/,
    [WalletType.CLI_SPARK]: /^spark1[a-z0-9]{6,250}$/,
    [WalletType.CLI_ARK]: /^ark1[a-z0-9]{6,500}$/,
  };

  function validateAddress(address: string): true | string {
    const regex = addressRegex[wallet];
    return regex && regex.test(address) ? true : 'pattern';
  }

  function validateSignature(signature: string): true | string {
    return signatureRegex[wallet]?.test(signature.trim()) ? true : 'pattern';
  }

  const {
    control,
    handleSubmit,
    trigger,
    formState: { isValid, errors },
  } = form;
  const blockchain = useWatch({ control, name: 'blockchain' });
  const address = useWatch({ control, name: 'address' });
  const key = useWatch({ control, name: 'key' });
  const addressValid = validateAddress(address) === true;
  const { setParams } = useAppParams();

  const [signMessage, setSignMessage] = useState<string>();
  const [signInfoError, setSignInfoError] = useState<string>();
  const [isLoading, setIsLoading] = useState(false);
  // raised to load a new sign info for the same address: at the challenge's expiry and after a failed sign-in
  const [refresh, setRefresh] = useState(0);
  const signMessageRef = useRef<string | undefined>(undefined);

  const requiresKey = [Blockchain.CARDANO, Blockchain.INTERNET_COMPUTER].includes(blockchain);
  const hasKey = !requiresKey || key;

  useEffect(() => {
    const newWallet = Wallets.find((w) => WalletBlockchains[w]?.includes(blockchain));
    if (newWallet && newWallet !== wallet) {
      onSwitch(newWallet);
      setParams({ blockchain });
    }
  }, [blockchain]);

  function showSignMessage(text?: string, info?: SignInfo) {
    // a signature made for another text cannot sign in, so a new text clears the signature field
    if (text !== signMessageRef.current) form.resetField('signature');
    signMessageRef.current = text;
    setSignMessage(text);
    form.setValue('signInfo', info);
  }

  useEffect(() => {
    address && hasKey && trigger();

    // an answer that arrives after the address, wallet or key changed, or after a newer request, is ignored
    let isSuperseded = false;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;

    setSignInfoError(undefined);
    if (!addressValid || !hasKey) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    // the read of a sign-in: it goes with the open session and leaves the stored session as it is, whatever the answer
    getSignInfo(encodeAddress(address), undefined, () => !isSuperseded, true)
      .then((info) => {
        if (isSuperseded) return;

        // A custodial Lightning address signs the static message (its stored signature was made over it); every
        // other address signs the single-use challenge when the API issues one, otherwise the static message.
        const challenge = signsStaticMessage(address) ? undefined : info.challenge;
        showSignMessage(challenge ?? info.message, challenge ? info : { message: info.message });

        // The challenge is valid until its expiry only: then a new one replaces it. A challenge that looks expired
        // already means a clock that runs ahead of the API's; reloading it would only repeat, so it stays until a
        // failed sign-in replaces it.
        const validMs = challenge && info.challengeExpiryDate ? Date.parse(info.challengeExpiryDate) - Date.now() : 0;
        if (validMs > 0) expiryTimer = setTimeout(() => setRefresh((r) => r + 1), Math.min(validMs, MAX_TIMER_MS));
      })
      .catch((e?: Error) => {
        if (isSuperseded) return;
        showSignMessage(undefined, undefined);
        setSignInfoError(e?.message || 'Unknown error');
      })
      .finally(() => {
        if (!isSuperseded) setIsLoading(false);
      });

    return () => {
      isSuperseded = true;
      clearTimeout(expiryTimer);
    };
  }, [address, wallet, hasKey, refresh]);

  // A failed sign-in may have spent the challenge, so the next attempt signs a new one.
  useEffect(() => {
    if (error && form.getValues('signInfo')?.challenge) setRefresh((r) => r + 1);
  }, [error]);

  const rules = Utils.createRules({
    blockchain: Validations.Required,
    address: [Validations.Required, Validations.Custom(validateAddress)],
    signature: [Validations.Required, Validations.Custom(validateSignature)],
    key: requiresKey ? Validations.Required : undefined,
  });

  async function submit(): Promise<void> {
    await connect(blockchain);
  }

  return (
    <Form control={control} rules={rules} errors={errors} onSubmit={handleSubmit(submit)} translate={translateError}>
      <StyledVerticalStack gap={6} full>
        <StyledDropdown
          rootRef={rootRef}
          name="blockchain"
          label={translate('screens/home', 'Blockchain')}
          disabled={isConnecting}
          full
          smallLabel
          items={SupportedBlockchains}
          labelFunc={toString}
        />

        <StyledInput
          name="address"
          autocomplete="address"
          label={translate('screens/home', 'Address')}
          disabled={isConnecting}
          full
          smallLabel
          {...NO_PASSWORD_MANAGER}
        />

        {requiresKey && (
          <StyledInput
            name="key"
            autocomplete="publickey"
            label={translate('screens/home', 'Key')}
            disabled={isConnecting}
            full
            smallLabel
            {...NO_PASSWORD_MANAGER}
          />
        )}

        {addressValid && signMessage && (
          <>
            <div>
              <p className="text-dfxBlue-800 font-semibold text-sm">{translate('screens/home', 'Sign message')}</p>
              <StyledHorizontalStack gap={2} center>
                <p className="text-dfxBlue-800 min-w-0 break-words">{signMessage}</p>
                <CopyButton onCopy={() => copy(signMessage)} />
              </StyledHorizontalStack>
            </div>

            <StyledInput
              name="signature"
              // StyledInput puts this into the input's name only: the stable selector of the signature field.
              autocomplete="signature"
              label={translate('screens/home', 'Signature')}
              disabled={isConnecting}
              full
              smallLabel
              {...MASKED_SIGNATURE}
            />
          </>
        )}

        {error && <ConnectError error={error} />}
        {signInfoError && <ConnectError error={signInfoError} />}

        <StyledButton
          type="submit"
          disabled={!isValid}
          label={translate('general/actions', 'Login')}
          onClick={handleSubmit(submit)}
          width={StyledButtonWidth.MIN}
          className="self-center"
          isLoading={isConnecting || isLoading}
        />

        <StyledLink
          label={translate('screens/home', 'Instructions')}
          url={`https://docs.dfx.swiss/${language?.symbol.toLowerCase() ?? 'en'}/faq.html#command-line-login`}
          dark
        />
      </StyledVerticalStack>
    </Form>
  );
}
