// Component-level: the CLI wallet uses the real ConnectBase with replaced contexts and controls.

import type { JSX } from 'react';
import { Control, FieldValues } from 'react-hook-form';

const mockLogin = jest.fn();
const mockSwitchBlockchain = jest.fn();
const mockLogout = jest.fn();
const mockSetSession = jest.fn();
const mockGetSignMessage = jest.fn();
// the check each request for the sign info came with, in the order of the requests
const mockSignInfoChecks: ((() => boolean) | undefined)[] = [];
// how each request for the sign info treats the session, in the order of the requests
const mockSignInfoSessions: { withoutSession?: boolean; leavesSession?: boolean }[] = [];
const mockCopy = jest.fn();
const mockSetParams = jest.fn();
const mockOnSwitch = jest.fn();
let mockActiveWallet: string | undefined;
let mockSession: { address?: string } | undefined;
// a live DFX session (isLoggedIn): a sign-in outside connect then replaces it (SEC-275)
let mockIsLoggedIn = false;
let mockLanguage: { symbol: string } | undefined;
const mockReportDisplayedError = jest.fn();
let mockApplyRules = true;

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: {
    BITCOIN: 'Bitcoin',
    LIGHTNING: 'Lightning',
    ETHEREUM: 'Ethereum',
    FIRO: 'Firo',
    MONERO: 'Monero',
    ZANO: 'Zano',
    INTERNET_COMPUTER: 'InternetComputer',
    CARDANO: 'Cardano',
    SOLANA: 'Solana',
    TRON: 'Tron',
    SPARK: 'Spark',
    ARKADE: 'Arkade',
  },
  Utils: {
    createRules: (rules: Record<string, object | object[] | undefined>) =>
      Object.fromEntries(
        Object.entries(rules).map(([name, rule]) => [name, Array.isArray(rule) ? Object.assign({}, ...rule) : rule]),
      ),
  },
  Validations: {
    Required: { required: { value: true, message: 'required' } },
    Custom: (validate: unknown) => ({ validate }),
  },
  useAuthContext: () => ({ session: mockSession }),
  useSessionContext: () => ({ logout: mockLogout, isLoggedIn: mockIsLoggedIn }),
}));

jest.mock('@dfx.swiss/react-components', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useController } = require('react-hook-form');
  const FormControl = React.createContext(null);
  // The attributes the real StyledInput passes on to its input (its spread of further props, and `type`).
  const INPUT_ATTRIBUTES = ['type', 'autoComplete', 'autoCapitalize', 'autoCorrect', 'spellCheck', 'style'];
  const Field = ({
    name,
    label,
    items,
    ...props
  }: { name: string; label: string; items?: string[] } & Record<string, unknown>) => {
    const attributes: Record<string, unknown> = Object.fromEntries(
      Object.entries(props).filter(([key]) => INPUT_ATTRIBUTES.includes(key) || key.startsWith('data-')),
    );
    // jsdom drops -webkit-text-security from the style, so the stand-in shows the masking as an attribute.
    const textSecurity = (props.style as { WebkitTextSecurity?: string } | undefined)?.WebkitTextSecurity;
    if (textSecurity) attributes['data-text-security'] = textSecurity;
    const { control, rules } = React.useContext(FormControl) as {
      control: Control<FieldValues>;
      rules: Record<string, object | undefined>;
    };
    const { field, fieldState } = useController({ name, control, rules: mockApplyRules ? rules[name] : undefined });
    if (fieldState.error) {
      return (
        <>
          <input aria-label={label} {...attributes} {...field} value={field.value ?? ''} />
          <span>{`${name} error: ${fieldState.error.message}`}</span>
        </>
      );
    }
    return items ? (
      <select aria-label={label} {...field} value={field.value ?? ''}>
        {items.map((item) => (
          <option key={item} value={item}>
            {item}
          </option>
        ))}
      </select>
    ) : (
      <input aria-label={label} {...attributes} {...field} value={field.value ?? ''} />
    );
  };
  return {
    Form: ({
      control,
      rules,
      children,
      onSubmit,
    }: {
      control: Control<FieldValues>;
      rules: Record<string, object | undefined>;
      children: JSX.Element;
      onSubmit: () => void;
    }) => (
      <FormControl.Provider value={{ control, rules }}>
        <form onSubmit={onSubmit}>{children}</form>
      </FormControl.Provider>
    ),
    StyledInput: Field,
    StyledDropdown: Field,
    StyledButton: ({
      label,
      onClick,
      disabled,
      isLoading,
    }: {
      label: string;
      onClick: () => void;
      disabled: boolean;
      isLoading: boolean;
    }) => (
      <button type="button" onClick={onClick} disabled={disabled}>
        {label}
        {isLoading && ' loading'}
      </button>
    ),
    StyledButtonWidth: { MIN: 'min' },
    StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    StyledHorizontalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    StyledLink: ({ url }: { url: string }) => <a href={url}>Instructions</a>,
    CopyButton: ({ onCopy }: { onCopy: () => void }) => (
      <button type="button" onClick={onCopy}>
        Copy
      </button>
    ),
    SpinnerSize: { LG: 'lg' },
    StyledLoadingSpinner: () => <div>loading</div>,
  };
});

jest.mock('../contexts/wallet.context', () => {
  const WalletType = {
    CLI_BTC: 'BTC',
    CLI_LN: 'LN',
    CLI_ETH: 'ETH',
    CLI_FIRO: 'FIRO',
    CLI_XMR: 'XMR',
    CLI_ZANO: 'ZANO',
    CLI_ICP: 'ICP',
    CLI_ADA: 'ADA',
    CLI_SOL: 'SOL',
    CLI_TRX: 'TRX',
    CLI_SPARK: 'SPARK',
    CLI_ARK: 'ARK',
    MAIL: 'Mail',
  };
  const WalletBlockchains: Record<string, string[]> = {
    BTC: ['Bitcoin'],
    LN: ['Lightning'],
    ETH: ['Ethereum'],
    FIRO: ['Firo'],
    XMR: ['Monero'],
    ZANO: ['Zano'],
    ICP: ['InternetComputer'],
    ADA: ['Cardano'],
    SOL: ['Solana'],
    TRX: ['Tron'],
    SPARK: ['Spark'],
    ARK: ['Arkade'],
  };
  return {
    WalletType,
    WalletBlockchains,
    supportsBlockchain: (wallet: string, chain: string) => WalletBlockchains[wallet]?.includes(chain),
    useWalletContext: () => ({
      activeWallet: mockActiveWallet,
      login: mockLogin,
      setSession: mockSetSession,
      switchBlockchain: mockSwitchBlockchain,
    }),
  };
});

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string) => key,
    translateError: (key: string) => key,
    language: mockLanguage,
  }),
}));
jest.mock('../hooks/app-params.hook', () => ({ useAppParams: () => ({ setParams: mockSetParams }) }));
jest.mock('../hooks/blockchain.hook', () => ({ useBlockchain: () => ({ toString: (chain: string) => chain }) }));
jest.mock('../hooks/clipboard.hook', () => ({ useClipboard: () => ({ copy: mockCopy }) }));
// mockGetSignMessage answers the sign info: a text is the static message of an API without a challenge
jest.mock('../hooks/sign-in-challenge.hook', () => ({
  signsStaticMessage: jest.requireActual('../hooks/sign-in-challenge.hook').signsStaticMessage,
  useSignInChallenge: () => ({
    getSignInfo: (address: string, withoutSession?: boolean, isCurrent?: () => boolean, leavesSession?: boolean) => {
      mockSignInfoChecks.push(isCurrent);
      mockSignInfoSessions.push({ withoutSession, leavesSession });
      return mockGetSignMessage(address).then((info: string | object) =>
        typeof info === 'string' ? { message: info } : info,
      );
    },
  }),
}));
jest.mock('../util/lnurl', () => ({ Lnurl: { addressToLnurl: (address: string) => `encoded:${address}` } }));
jest.mock('../components/home/install-hint', () => ({ InstallHint: () => <div>install</div> }));
jest.mock('../components/home/sign-hint', () => ({ SignHint: () => <div>sign hint</div> }));
jest.mock('../hooks/report-displayed-error.hook', () => ({
  useReportDisplayedError: (...args: unknown[]) => mockReportDisplayedError(...args),
}));

import { Blockchain } from '@dfx.swiss/react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ComponentProps, createRef } from 'react';
import ConnectCli from '../components/home/wallet/connect-cli';
import { WalletType } from '../contexts/wallet.context';
import { FeatureFlags } from '../config/feature-flags';

// These cases pin the login arguments of the earlier path; connect-base.test.tsx covers the bounded path of the switch
// walletLoginResilience, which hands the login its steps as one more argument.
const resilience = FeatureFlags.walletLoginResilience;
beforeAll(() => {
  FeatureFlags.walletLoginResilience = false;
});
afterAll(() => {
  FeatureFlags.walletLoginResilience = resilience;
});

function renderCli(overrides: Partial<ComponentProps<typeof ConnectCli>> = {}) {
  return render(
    <ConnectCli
      rootRef={createRef<HTMLDivElement>()}
      wallet={WalletType.CLI_BTC}
      blockchain={Blockchain.BITCOIN}
      isConnect={false}
      onLogin={jest.fn()}
      onCancel={jest.fn()}
      onSwitch={mockOnSwitch}
      {...overrides}
    />,
  );
}

async function ready(overrides: Partial<ComponentProps<typeof ConnectCli>> = {}) {
  await act(async () => {
    renderCli(overrides);
  });
  await waitFor(() => expect(screen.queryByText('loading')).not.toBeInTheDocument());
}

async function change(label: string, value: string) {
  await act(async () => {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  });
}

async function blur(label: string) {
  await act(async () => {
    fireEvent.blur(screen.getByLabelText(label));
  });
}

const btcAddress = `1${'A'.repeat(25)}`;
const btcSignature = `H${'A'.repeat(86)}=`;
const lnSignature = 'd'.repeat(104);
// the sign info of an API without the single-use challenge
const STATIC_INFO = { message: 'sign this' };

async function clickLogin() {
  await act(async () => {
    fireEvent.click(screen.getByText('Login'));
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockActiveWallet = undefined;
  mockSession = { address: 'session-address' };
  mockIsLoggedIn = false;
  mockLanguage = undefined;
  mockApplyRules = true;
  mockLogin.mockResolvedValue(undefined);
  mockSwitchBlockchain.mockResolvedValue(undefined);
  mockLogout.mockResolvedValue(undefined);
  mockGetSignMessage.mockResolvedValue('sign this');
});

describe('ConnectCli auto-connect', () => {
  it('has no login, switch, logout, pending connection or connection error after mount on connect with the active wallet', async () => {
    mockActiveWallet = WalletType.CLI_BTC;
    await ready({ isConnect: true });
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockSwitchBlockchain).not.toHaveBeenCalled();
    expect(mockLogout).not.toHaveBeenCalled();
    expect(screen.queryByText('Connection failed!')).not.toBeInTheDocument();
    expect(screen.queryByText('Login loading')).not.toBeInTheDocument();
  });

  it('switches blockchain without logging in outside connect with the active wallet', async () => {
    mockActiveWallet = WalletType.CLI_BTC;
    await ready();
    await waitFor(() => expect(mockSwitchBlockchain).toHaveBeenCalledWith(Blockchain.BITCOIN));
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('does not connect outside connect when another wallet is active', async () => {
    mockActiveWallet = WalletType.CLI_ETH;
    await ready();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockSwitchBlockchain).not.toHaveBeenCalled();
    expect(mockLogout).not.toHaveBeenCalled();
  });
});

describe('ConnectCli content', () => {
  it('uses the default blockchain and language when none is provided', async () => {
    await ready({ blockchain: undefined });
    expect(screen.getByLabelText('Blockchain')).toHaveValue(Blockchain.BITCOIN);
    expect(screen.getByText('Instructions')).toHaveAttribute(
      'href',
      'https://docs.dfx.swiss/en/faq.html#command-line-login',
    );
  });

  it('uses the selected language in the instructions link', async () => {
    mockLanguage = { symbol: 'DE' };
    await ready();
    expect(screen.getByText('Instructions')).toHaveAttribute(
      'href',
      'https://docs.dfx.swiss/de/faq.html#command-line-login',
    );
  });

  it('does not request a sign message for a wallet without an address pattern', async () => {
    await ready({ wallet: WalletType.MAIL });
    await change('Address', `1${'A'.repeat(25)}`);
    expect(mockGetSignMessage).not.toHaveBeenCalled();
  });

  it.each<[WalletType, Blockchain, string]>([
    [WalletType.CLI_BTC, Blockchain.BITCOIN, `1${'A'.repeat(25)}`],
    [WalletType.CLI_LN, Blockchain.LIGHTNING, 'alice@example.com'],
    [WalletType.CLI_ETH, Blockchain.ETHEREUM, `0x${'a'.repeat(40)}`],
    [WalletType.CLI_FIRO, Blockchain.FIRO, `a${'A'.repeat(33)}`],
    [WalletType.CLI_XMR, Blockchain.MONERO, `40${'A'.repeat(93)}`],
    [WalletType.CLI_ZANO, Blockchain.ZANO, `Z${'a'.repeat(96)}`],
    [WalletType.CLI_ICP, Blockchain.INTERNET_COMPUTER, 'aaaaa-bbbbb'],
    [WalletType.CLI_ADA, Blockchain.CARDANO, 'addr1abc'],
    [WalletType.CLI_SOL, Blockchain.SOLANA, 'A'.repeat(43)],
    [WalletType.CLI_TRX, Blockchain.TRON, `T${'A'.repeat(32)}`],
    [WalletType.CLI_SPARK, Blockchain.SPARK, 'spark1abcdef'],
    [WalletType.CLI_ARK, Blockchain.ARKADE, 'ark1abcdef'],
  ])(
    'requests a sign message for a valid %s address but not an invalid address',
    async (wallet, blockchain, address) => {
      await ready({ wallet, blockchain });
      if (screen.queryByLabelText('Key')) await change('Key', 'key');
      await change('Address', 'invalid');
      expect(mockGetSignMessage).not.toHaveBeenCalled();
      await change('Address', address);
      await waitFor(() =>
        expect(mockGetSignMessage).toHaveBeenCalledWith(wallet === WalletType.CLI_LN ? `encoded:${address}` : address),
      );
    },
  );

  it.each<[WalletType, Blockchain, string]>([
    [WalletType.CLI_ICP, Blockchain.INTERNET_COMPUTER, 'aaaaa-bbbbb'],
    [WalletType.CLI_ADA, Blockchain.CARDANO, 'addr1abc'],
  ])('requires a key before requesting a sign message for %s', async (wallet, blockchain, address) => {
    await ready({ wallet, blockchain });
    await change('Address', address);
    expect(mockGetSignMessage).not.toHaveBeenCalled();
    await change('Key', 'public-key');
    await waitFor(() => expect(mockGetSignMessage).toHaveBeenCalledWith(address));
    // The key is no username or password of this origin either.
    const key = screen.getByLabelText('Key');
    expect(key).toHaveAttribute('autocomplete', 'off');
    expect(key).toHaveAttribute('data-1p-ignore', 'true');
    expect(key).toHaveAttribute('data-lpignore', 'true');
    expect(key).toHaveAttribute('data-form-type', 'other');
  });

  it('switches wallets and updates params when the selected blockchain changes', async () => {
    await ready();
    expect(mockOnSwitch).not.toHaveBeenCalled();
    expect(mockSetParams).not.toHaveBeenCalled();
    await change('Blockchain', Blockchain.ETHEREUM);
    await waitFor(() => expect(mockOnSwitch).toHaveBeenCalledWith(WalletType.CLI_ETH));
    expect(mockSetParams).toHaveBeenCalledWith({ blockchain: Blockchain.ETHEREUM });
  });

  it('shows and copies the loaded sign message', async () => {
    let resolveMessage: (message: string) => void = () => undefined;
    mockGetSignMessage.mockReturnValue(new Promise<string>((resolve) => (resolveMessage = resolve)));
    await ready();
    await change('Address', `1${'A'.repeat(25)}`);
    expect(screen.getByText('Login loading')).toBeInTheDocument();
    await act(async () => resolveMessage('sign this'));
    expect(screen.getByText('sign this')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Copy'));
    expect(mockCopy).toHaveBeenCalledWith('sign this');
  });

  // Chrome saved the address and the signature as a login of this origin and later offered to update it with the
  // password of a passkey wallet: the CLI login has no username and no password field.
  it('keeps the address and the signature out of the password manager', async () => {
    await ready({ wallet: WalletType.CLI_BTC, blockchain: Blockchain.BITCOIN, isConnect: true });
    await change('Address', btcAddress);
    await screen.findByText('sign this');
    expect(document.querySelector('input[type="password"]')).toBeNull();
    const signature = screen.getByLabelText('Signature');
    expect(signature).toHaveAttribute('type', 'text');
    // Masked by style instead: the signature field also takes a custody provider key.
    expect(signature).toHaveAttribute('data-text-security', 'disc');
    expect(signature).toHaveStyle({ paddingLeft: '12px', paddingRight: '12px' });
    expect(screen.getByLabelText('Address')).not.toHaveAttribute('data-text-security');
    for (const field of [screen.getByLabelText('Address'), signature]) {
      expect(field).toHaveAttribute('autocomplete', 'off');
      expect(field).toHaveAttribute('data-1p-ignore', 'true');
      expect(field).toHaveAttribute('data-lpignore', 'true');
      expect(field).toHaveAttribute('data-form-type', 'other');
    }
  });

  it.each<[WalletType, Blockchain, string, string, string]>([
    [WalletType.CLI_BTC, Blockchain.BITCOIN, btcAddress, btcAddress, btcSignature],
    [WalletType.CLI_LN, Blockchain.LIGHTNING, 'alice@example.com', 'encoded:alice@example.com', lnSignature],
  ])('submits the form values for %s to login', async (wallet, blockchain, address, encoded, signature) => {
    await ready({ wallet, blockchain, isConnect: true });
    await change('Address', address);
    await screen.findByText('sign this');
    await change('Signature', signature);
    await clickLogin();
    await waitFor(() =>
      expect(mockLogin).toHaveBeenCalledWith(
        wallet,
        encoded,
        blockchain,
        expect.any(Function),
        undefined,
        STATIC_INFO,
        false,
      ),
    );
    await expect(mockLogin.mock.calls[0][3](encoded, 'message')).resolves.toBe(signature);
  });

  // SEC-084: an API with the single-use challenge verifies the signature over it, so the CLI shows the challenge to
  // sign and the login sends the sign info of that very text with the pasted signature.
  it('shows the challenge the API issues to sign and logs in with its sign info', async () => {
    const info = { message: 'sign this', challenge: 'sign this_Nonce:_abc', challengeExpiryDate: 'later' };
    mockGetSignMessage.mockResolvedValue(info);
    await ready({ isConnect: true });
    await change('Address', btcAddress);
    expect(await screen.findByText('sign this_Nonce:_abc')).toBeInTheDocument();
    expect(screen.queryByText('sign this')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Copy'));
    expect(mockCopy).toHaveBeenCalledWith('sign this_Nonce:_abc');

    await change('Signature', btcSignature);
    await clickLogin();
    await waitFor(() =>
      expect(mockLogin).toHaveBeenCalledWith(
        WalletType.CLI_BTC,
        btcAddress,
        Blockchain.BITCOIN,
        expect.any(Function),
        undefined,
        info,
        false,
      ),
    );
  });

  it('logs in with the entered address and signature without logging out when the wallet is active on connect', async () => {
    mockActiveWallet = WalletType.CLI_LN;
    mockSession = { address: 'session-address' };
    await ready({ wallet: WalletType.CLI_LN, blockchain: Blockchain.LIGHTNING, isConnect: true });
    await change('Address', 'alice@example.com');
    await screen.findByText('sign this');
    await change('Signature', lnSignature);
    await clickLogin();
    await waitFor(() =>
      expect(mockLogin).toHaveBeenCalledWith(
        WalletType.CLI_LN,
        'encoded:alice@example.com',
        Blockchain.LIGHTNING,
        expect.any(Function),
        undefined,
        STATIC_INFO,
        false,
      ),
    );
    await expect(mockLogin.mock.calls[0][3]('encoded:alice@example.com', 'message')).resolves.toBe(lnSignature);
    expect(mockLogout).not.toHaveBeenCalled();
  });

  it('logs in with the entered address and signature outside connect when another wallet is active', async () => {
    mockActiveWallet = WalletType.CLI_ETH;
    mockSession = { address: 'session-address' };
    await ready();
    const address = `1${'A'.repeat(25)}`;
    await change('Address', address);
    await screen.findByText('sign this');
    await change('Signature', btcSignature);
    await clickLogin();
    await waitFor(() =>
      expect(mockLogin).toHaveBeenCalledWith(
        WalletType.CLI_BTC,
        address,
        Blockchain.BITCOIN,
        expect.any(Function),
        undefined,
        STATIC_INFO,
        false,
      ),
    );
    await expect(mockLogin.mock.calls[0][3](address, 'message')).resolves.toBe(btcSignature);
  });

  // SEC-275: outside connect over a live session, the sign-in logs that session out and replaces it
  it('marks the sign-in outside connect over a live session as replacing it', async () => {
    mockActiveWallet = WalletType.CLI_ETH;
    mockIsLoggedIn = true;
    await ready();
    await change('Address', btcAddress);
    await screen.findByText('sign this');
    await change('Signature', btcSignature);
    await clickLogin();
    await waitFor(() =>
      expect(mockLogin).toHaveBeenCalledWith(
        WalletType.CLI_BTC,
        btcAddress,
        Blockchain.BITCOIN,
        expect.any(Function),
        undefined,
        STATIC_INFO,
        true,
      ),
    );
    expect(mockLogout).toHaveBeenCalled();
  });

  it('submits form values when the active wallet has no session address', async () => {
    mockActiveWallet = WalletType.CLI_BTC;
    mockSession = undefined;
    await ready({ isConnect: true });
    const address = `1${'A'.repeat(25)}`;
    await change('Address', address);
    await screen.findByText('sign this');
    await change('Signature', btcSignature);
    await clickLogin();
    await waitFor(() =>
      expect(mockLogin).toHaveBeenCalledWith(
        WalletType.CLI_BTC,
        address,
        Blockchain.BITCOIN,
        expect.any(Function),
        undefined,
        STATIC_INFO,
        false,
      ),
    );
  });

  it('shows the error when a login requests a signature from the CLI wallet', async () => {
    // the form rules never let an empty signature through, so they are bypassed to reach the wallet sign call
    mockApplyRules = false;
    mockLogin.mockImplementation((_wallet, address, _blockchain, sign) => sign(address, 'message'));
    await ready({ isConnect: true });
    await change('Address', `1${'A'.repeat(25)}`);
    await screen.findByText('sign this');
    await clickLogin();
    expect(await screen.findByText('Invalid signature call')).toBeInTheDocument();
  });
});

// SEC-084: the sign info of the command-line login.
describe('ConnectCli sign-in challenge', () => {
  const challengeInfo = (challenge: string, challengeExpiryDate?: string) => ({
    message: 'sign this',
    challenge,
    challengeExpiryDate,
  });

  function deferred<T>() {
    let resolve: (value: T) => void = () => undefined;
    let reject: (reason?: unknown) => void = () => undefined;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  // The API compares a custodial Lightning signature with the stored one, made over the static message.
  it.each(['alice@example.com', `LNURL${'A'.repeat(30)}`, `LNDHUB${'A'.repeat(30)}`])(
    'shows the static message for the custodial Lightning address %s and logs in without the challenge',
    async (address) => {
      mockGetSignMessage.mockResolvedValue(challengeInfo('sign this_Nonce:_abc', '2999-01-01T00:00:00.000Z'));
      await ready({ wallet: WalletType.CLI_LN, blockchain: Blockchain.LIGHTNING, isConnect: true });
      await change('Address', address);
      expect(await screen.findByText('sign this')).toBeInTheDocument();
      expect(screen.queryByText('sign this_Nonce:_abc')).not.toBeInTheDocument();

      await change('Signature', 'e'.repeat(140));
      await clickLogin();
      await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1));
      expect(mockLogin.mock.calls[0][5]).toEqual({ message: 'sign this' });
    },
  );

  it('shows the challenge for a Lightning node id', async () => {
    const info = challengeInfo('sign this_Nonce:_node');
    mockGetSignMessage.mockResolvedValue(info);
    await ready({ wallet: WalletType.CLI_LN, blockchain: Blockchain.LIGHTNING, isConnect: true });
    const address = `LNNID${'A'.repeat(66)}`;
    await change('Address', address);
    expect(await screen.findByText('sign this_Nonce:_node')).toBeInTheDocument();

    await change('Signature', lnSignature);
    await clickLogin();
    await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1));
    expect(mockLogin.mock.calls[0][5]).toEqual(info);
  });

  it('loads a new challenge at the expiry of the shown one and clears the signature made for it', async () => {
    mockGetSignMessage
      .mockResolvedValueOnce(challengeInfo('challenge-1', new Date(Date.now() + 300).toISOString()))
      .mockResolvedValueOnce(challengeInfo('challenge-2', '2999-01-01T00:00:00.000Z'));
    await ready({ isConnect: true });
    await change('Address', btcAddress);
    expect(await screen.findByText('challenge-1')).toBeInTheDocument();
    await change('Signature', btcSignature);
    expect(screen.getByLabelText('Signature')).toHaveValue(btcSignature);

    expect(await screen.findByText('challenge-2', undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(mockGetSignMessage).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Signature')).toHaveValue('');
    expect(screen.getByText('Login')).toBeDisabled();
  });

  // an expiry in the past means a clock ahead of the API's: reloading would repeat without end
  it('does not reload a challenge whose expiry already lies in the past by the local clock', async () => {
    mockGetSignMessage.mockResolvedValue(challengeInfo('challenge-old', '2000-01-01T00:00:00.000Z'));
    await ready({ isConnect: true });
    await change('Address', btcAddress);
    expect(await screen.findByText('challenge-old')).toBeInTheDocument();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(mockGetSignMessage).toHaveBeenCalledTimes(1);
  });

  it('keeps a challenge without an expiry and the signature for the same text', async () => {
    mockGetSignMessage.mockResolvedValue(challengeInfo('challenge-1'));
    await ready({ isConnect: true });
    await change('Address', btcAddress);
    await screen.findByText('challenge-1');
    await change('Signature', btcSignature);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(mockGetSignMessage).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Signature')).toHaveValue(btcSignature);
  });

  it('loads a new challenge after a failed sign-in and clears the signature', async () => {
    mockGetSignMessage
      .mockResolvedValueOnce(challengeInfo('challenge-1', '2999-01-01T00:00:00.000Z'))
      .mockResolvedValueOnce(challengeInfo('challenge-2', '2999-01-01T00:00:00.000Z'));
    mockLogin.mockRejectedValue(new Error('Invalid signature'));
    await ready({ isConnect: true });
    await change('Address', btcAddress);
    await screen.findByText('challenge-1');
    await change('Signature', btcSignature);
    await clickLogin();

    expect(await screen.findByText('Invalid signature')).toBeInTheDocument();
    expect(await screen.findByText('challenge-2')).toBeInTheDocument();
    expect(mockGetSignMessage).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Signature')).toHaveValue('');
  });

  it('keeps the static message after a failed sign-in without a challenge', async () => {
    mockLogin.mockRejectedValue(new Error('Invalid signature'));
    await ready({ isConnect: true });
    await change('Address', btcAddress);
    await screen.findByText('sign this');
    await change('Signature', btcSignature);
    await clickLogin();

    expect(await screen.findByText('Invalid signature')).toBeInTheDocument();
    expect(mockGetSignMessage).toHaveBeenCalledTimes(1);
  });

  it('ignores the late answer of a request for an earlier address', async () => {
    const first = deferred<object>();
    const second = deferred<object>();
    mockGetSignMessage.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await ready({ isConnect: true });
    const otherAddress = `1${'B'.repeat(25)}`;
    await change('Address', btcAddress);
    await change('Address', otherAddress);

    await act(async () => second.resolve(challengeInfo('challenge-other')));
    expect(screen.getByText('challenge-other')).toBeInTheDocument();
    await act(async () => first.resolve(challengeInfo('challenge-first')));
    expect(screen.queryByText('challenge-first')).not.toBeInTheDocument();
    expect(screen.getByText('challenge-other')).toBeInTheDocument();
    expect(screen.queryByText('Login loading')).not.toBeInTheDocument();

    await change('Signature', btcSignature);
    await clickLogin();
    await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1));
    expect(mockLogin.mock.calls[0][1]).toBe(otherAddress);
    expect(mockLogin.mock.calls[0][5]).toEqual(challengeInfo('challenge-other'));
  });

  it('tells the request for an earlier address that it is no longer the current one', async () => {
    const first = deferred<object>();
    mockGetSignMessage.mockReturnValueOnce(first.promise).mockResolvedValueOnce(challengeInfo('challenge-other'));
    mockSignInfoChecks.length = 0;
    await ready({ isConnect: true });
    await change('Address', btcAddress);
    expect(mockSignInfoChecks[0]?.()).toBe(true);

    await change('Address', `1${'B'.repeat(25)}`);
    await screen.findByText('challenge-other');

    expect(mockSignInfoChecks[0]?.()).toBe(false);
    expect(mockSignInfoChecks[1]?.()).toBe(true);
  });

  it('asks for the sign info with the open session and leaves the stored session as it is', async () => {
    mockGetSignMessage.mockResolvedValue(challengeInfo('challenge-one'));
    mockSignInfoSessions.length = 0;
    await ready({ isConnect: true });
    await change('Address', btcAddress);
    await screen.findByText('challenge-one');

    expect(mockSignInfoSessions).not.toHaveLength(0);
    for (const session of mockSignInfoSessions) {
      expect(session).toEqual({ withoutSession: undefined, leavesSession: true });
    }
  });

  it('tells the request that it is no longer the current one when the screen closes', async () => {
    mockGetSignMessage.mockReturnValueOnce(deferred<object>().promise);
    mockSignInfoChecks.length = 0;
    let view: ReturnType<typeof renderCli> | undefined;
    await act(async () => {
      view = renderCli({ isConnect: true });
    });
    await change('Address', btcAddress);
    expect(mockSignInfoChecks[0]?.()).toBe(true);

    view?.unmount();

    expect(mockSignInfoChecks[0]?.()).toBe(false);
  });

  it('ignores the late rejection of a superseded request', async () => {
    const first = deferred<object>();
    mockGetSignMessage.mockReturnValueOnce(first.promise).mockResolvedValueOnce(challengeInfo('challenge-other'));
    await ready({ isConnect: true });
    await change('Address', btcAddress);
    await change('Address', `1${'B'.repeat(25)}`);
    await screen.findByText('challenge-other');

    await act(async () => first.reject(new Error('Too late')));
    expect(screen.queryByText('Too late')).not.toBeInTheDocument();
    expect(screen.getByText('challenge-other')).toBeInTheDocument();
  });

  it('stops loading when the address becomes invalid while a request is pending', async () => {
    const first = deferred<object>();
    mockGetSignMessage.mockReturnValueOnce(first.promise);
    await ready({ isConnect: true });
    await change('Address', btcAddress);
    expect(screen.getByText('Login loading')).toBeInTheDocument();
    await change('Address', 'invalid');
    expect(screen.queryByText('Login loading')).not.toBeInTheDocument();
    await act(async () => first.resolve(challengeInfo('challenge-first')));
    expect(screen.queryByText('challenge-first')).not.toBeInTheDocument();
  });

  it.each<[string, unknown, string]>([
    ['an error', new Error('Network down'), 'Network down'],
    ['nothing', undefined, 'Unknown error'],
  ])('shows a visible error when the sign info request rejects with %s', async (_name, reason, text) => {
    mockGetSignMessage.mockRejectedValue(reason);
    await ready({ isConnect: true });
    await change('Address', btcAddress);

    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.getByText('Connection failed!')).toBeInTheDocument();
    expect(screen.queryByLabelText('Signature')).not.toBeInTheDocument();
    expect(screen.queryByText('Login loading')).not.toBeInTheDocument();
  });

  it('removes the error of a rejected request when the next one succeeds', async () => {
    mockGetSignMessage.mockRejectedValueOnce(new Error('Network down')).mockResolvedValueOnce(STATIC_INFO);
    await ready({ isConnect: true });
    await change('Address', btcAddress);
    await screen.findByText('Network down');
    await change('Address', `1${'B'.repeat(25)}`);

    expect(await screen.findByText('sign this')).toBeInTheDocument();
    expect(screen.queryByText('Network down')).not.toBeInTheDocument();
  });

  it('stops the expiry timer when the screen closes', async () => {
    const clearSpy = jest.spyOn(global, 'clearTimeout');
    mockGetSignMessage.mockResolvedValue(challengeInfo('challenge-1', '2999-01-01T00:00:00.000Z'));
    let view: ReturnType<typeof renderCli> | undefined;
    await act(async () => {
      view = renderCli({ isConnect: true });
    });
    await change('Address', btcAddress);
    await screen.findByText('challenge-1');
    clearSpy.mockClear();
    view?.unmount();
    expect(clearSpy).toHaveBeenCalledWith(expect.anything());
    clearSpy.mockRestore();
  });
});

describe('ConnectCli signature format', () => {
  const armoredSignature = [
    '-----BEGIN BITCOIN SIGNED MESSAGE-----',
    'sign this',
    '-----BEGIN SIGNATURE-----',
    btcAddress,
    btcSignature,
    '-----END BITCOIN SIGNED MESSAGE-----',
  ].join('\n');
  const eoaSignature = `0x${'ab'.repeat(65)}`;
  const smartWalletSignature = `0x${'Cd'.repeat(65 + 32 * 6)}`;
  const masterKey = '0a1b2c3d-4e5f-6a7b-8c9d-0e1f2a3b4c5d';

  async function enterSignature(wallet: WalletType, blockchain: Blockchain, address: string, signature: string) {
    await ready({ wallet, blockchain, isConnect: true });
    if (screen.queryByLabelText('Key')) await change('Key', 'public-key');
    await change('Address', address);
    await screen.findByText('sign this');
    await change('Signature', signature);
    await blur('Signature');
  }

  it('logs in with the trimmed signature when it is pasted with surrounding whitespace', async () => {
    await enterSignature(WalletType.CLI_BTC, Blockchain.BITCOIN, btcAddress, `  \n${btcSignature}\t\n `);
    expect(screen.queryByText('signature error: pattern')).not.toBeInTheDocument();
    await clickLogin();
    await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1));
    await expect(mockLogin.mock.calls[0][3](btcAddress, 'message')).resolves.toBe(btcSignature);
  });

  it.each<[string, string]>([
    ['an armored signed message', armoredSignature],
    ['text with inner spaces', 'not a signature'],
    ['only whitespace', '   '],
  ])('shows the field error for %s without logging in or reporting', async (_name, signature) => {
    await enterSignature(WalletType.CLI_BTC, Blockchain.BITCOIN, btcAddress, signature);
    expect(await screen.findByText(/^signature error: (pattern|required)$/)).toBeInTheDocument();
    expect(screen.getByText('Login')).toBeDisabled();
    await clickLogin();
    expect(mockLogin).not.toHaveBeenCalled();
    expect(screen.queryByText('Connection failed!')).not.toBeInTheDocument();
    expect(mockReportDisplayedError.mock.calls.filter(([error]) => error)).toEqual([]);
  });

  it.each<[WalletType, Blockchain, string, string, string]>([
    [
      WalletType.CLI_BTC,
      Blockchain.BITCOIN,
      btcAddress,
      btcSignature,
      `${btcSignature.slice(0, 40)} ${btcSignature.slice(40)}`,
    ],
    [WalletType.CLI_SPARK, Blockchain.SPARK, 'spark1abcdef', 'ab'.repeat(64), `${'ab'.repeat(64)} x`],
    [WalletType.CLI_ARK, Blockchain.ARKADE, 'ark1abcdef', 'ab'.repeat(64), '-'.repeat(128)],
    [WalletType.CLI_FIRO, Blockchain.FIRO, `a${'A'.repeat(33)}`, btcSignature, `${btcSignature}!`],
    [WalletType.CLI_LN, Blockchain.LIGHTNING, 'alice@example.com', lnSignature, 'd'.repeat(105)],
    [WalletType.CLI_LN, Blockchain.LIGHTNING, 'alice@example.com', 'e'.repeat(140), 'E'.repeat(140)],
    [WalletType.CLI_ETH, Blockchain.ETHEREUM, `0x${'a'.repeat(40)}`, eoaSignature, `0x${'ab'.repeat(64)}`],
    [WalletType.CLI_ETH, Blockchain.ETHEREUM, `0x${'a'.repeat(40)}`, smartWalletSignature, `0x${'g'.repeat(130)}`],
    [WalletType.CLI_ETH, Blockchain.ETHEREUM, `0x${'a'.repeat(40)}`, 'ab'.repeat(65), `0y${'ab'.repeat(65)}`],
    [WalletType.CLI_TRX, Blockchain.TRON, `T${'A'.repeat(32)}`, eoaSignature, btcSignature],
    [WalletType.CLI_XMR, Blockchain.MONERO, `40${'A'.repeat(93)}`, `SigV2${'a'.repeat(88)}`, `SigV2${'a'.repeat(87)}`],
    [WalletType.CLI_ZANO, Blockchain.ZANO, `Z${'a'.repeat(96)}`, 'f'.repeat(128), 'f'.repeat(127)],
    [WalletType.CLI_ICP, Blockchain.INTERNET_COMPUTER, 'aaaaa-bbbbb', 'f'.repeat(144), 'f'.repeat(145)],
    [WalletType.CLI_ADA, Blockchain.CARDANO, 'addr1abc', 'a0'.repeat(80), 'z0'.repeat(80)],
    [WalletType.CLI_SOL, Blockchain.SOLANA, 'A'.repeat(43), 'A'.repeat(88), 'O'.repeat(88)],
    [WalletType.CLI_BTC, Blockchain.BITCOIN, btcAddress, masterKey, `${masterKey}-`],
    [WalletType.CLI_LN, Blockchain.LIGHTNING, 'alice@example.com', masterKey, masterKey.replace(/-/g, ' ')],
  ])(
    'accepts a well-formed %s signature and rejects a malformed one',
    async (wallet, blockchain, address, valid, malformed) => {
      await enterSignature(wallet, blockchain, address, malformed);
      expect(await screen.findByText('signature error: pattern')).toBeInTheDocument();
      expect(screen.getByText('Login')).toBeDisabled();

      await change('Signature', valid);
      await waitFor(() => expect(screen.queryByText('signature error: pattern')).not.toBeInTheDocument());
      expect(screen.getByText('Login')).toBeEnabled();
      await clickLogin();
      await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1));
      await expect(mockLogin.mock.calls[0][3](address, 'message')).resolves.toBe(valid);
    },
  );
});
