import {
  ApiError,
  Asset,
  AuthUrl,
  Blockchain,
  Buy,
  BuyPaymentInfo,
  BuyUrl,
  Jwt,
  Sell,
  SellPaymentInfo,
  SellUrl,
  useApi,
  useAuthContext,
  User,
  UserUrl,
} from '@dfx.swiss/react';
import { jwtDecode } from 'jwt-decode';
import { useEffect, useMemo, useRef } from 'react';
import { useSessionUser } from '../../../contexts/session-user.context';
import { webWalletType } from '../../../util/wallet-type-capability.util';
import type { WalletEvmPayment, WalletEvmPayments, WalletTradeEvm } from '../wallet/passkey-desk';
import { saleRequest, type EvmSaleCheck } from '../wallet/passkey-sale';
import { checkEvmSale, evmChains, evmLinkFault, type EvmLoginFault } from './evm-trade';

// The wallet's EVM address could not be used for an order (`fault`, EvmLoginFault): nothing was ordered.
export class EvmLoginError extends Error {
  constructor(readonly fault: EvmLoginFault) {
    super(`The EVM address of this wallet could not be used with DFX (${fault}).`);
    this.name = 'EvmLoginError';
  }
}

// The two bounds of the wallet's own guard, for a DFX API that does not report `canAddLoginAddress` (signIn below).
// How long the wallet's DFX session must still be valid when the address is added with it.
export const SESSION_MARGIN_MS = 60_000;
// How long the proof of the session may take: an older one proves nothing for the request that follows it.
export const SESSION_PROOF_MS = 10_000;

export interface EvmTrade {
  // The EVM networks the wallet offers; none while wallet-api does not enable the family.
  networks: Blockchain[];
  address?: string;
  // The payments of the last EVM side the wallet named: a sale that was paid is followed also while the wallet reads its
  // configuration again. New sales need a network of `networks` too.
  payments?: WalletEvmPayments;
  // The quote and confirmation of an order bound to the wallet's EVM address.
  receiveBuy: (info: BuyPaymentInfo) => Promise<Buy>;
  confirmBuy: (id: number) => Promise<void>;
  receiveSell: (info: SellPaymentInfo) => Promise<Sell>;
  // Whether the wallet can pay the order as it is, its network fee included; nothing is signed.
  check: (order: Sell, asset: Asset | undefined, amount: number) => Promise<EvmSaleCheck | undefined>;
  // Pays a sale from the wallet after its last check against DFX's asset list (`asset`) and the amount confirmed.
  pay: (order: Sell, asset: Asset | undefined, amount: number) => Promise<string>;
  resubmit: (failure: unknown) => Promise<string>;
  // What became of a payment that is kept because its outcome is unknown (WalletEvmPayments.outcome).
  outcome: WalletEvmPayments['outcome'];
}

// `wallet`: the id of the wallet (partner) the address of the session belongs to; the SDK's type does not name it.
type SessionClaims = Partial<Jwt & { wallet: number }>;

function claims(token: string | undefined): SessionClaims {
  try {
    return jwtDecode<SessionClaims>(token as string);
  } catch {
    return {};
  }
}

// Whether the session may add a login address to its account, as GET /v2/user says; undefined where the DFX API does not
// report it (a version without the field, or a value that is no boolean). The SDK's types do not know the field yet.
function mayAddAddress(user: unknown): boolean | undefined {
  const allowed = (user as { capabilities?: { canAddLoginAddress?: unknown } } | undefined)?.capabilities
    ?.canAddLoginAddress;
  return typeof allowed === 'boolean' ? allowed : undefined;
}

// The DFX API binds an order to the address of the session that asks for it: a purchase pays out to that address, and
// its confirmation needs the same one. The wallet's DFX session is signed in with its Bitcoin address and stays that;
// for orders of EVM assets this hook holds a second token of the same DFX account, signed in with the EVM address.
//
// `POST auth` with the session's token is the DFX API's own way to add an address: an unknown address joins the
// account of that token, one that is in it already signs in, and one of another account is refused with 409. The API
// merges nothing here, and the wallet asks for no merge. With `accountId` the API does so for exactly that account and a
// valid session of it, or refuses with a code and creates nothing. It reports that way as
// `capabilities.canAddLoginAddress` of GET /v2/user; an API without it drops the unknown field, so there the wallet
// proves the session itself.
//
// The token is asked for with the first EVM order, lives in this page's memory only, and never becomes the app's session.
export function useEvmTrade(evm: WalletTradeEvm | undefined): EvmTrade {
  const { call } = useApi();
  const { getAuthToken } = useAuthContext();
  const { user: sessionUser } = useSessionUser();
  // The last EVM side the wallet named: an order that is open stays usable while the wallet reads its configuration again.
  const last = useRef(evm);
  if (evm !== undefined) last.current = evm;
  const login = useRef<{ session: string; address: string; token: Promise<string> } | undefined>(undefined);

  const list = evmChains(evm?.networks).join(',');
  const networks = useMemo(() => (list ? (list.split(',') as Blockchain[]) : []), [list]);

  // The session as the page knows it now, also inside a request that began in an earlier render.
  const authToken = useRef(getAuthToken);
  authToken.current = getAuthToken;
  const addsByAccount = useRef(false);
  addsByAccount.current = mayAddAddress(sessionUser) === true;

  // Leaving the page ends what is pending: a late answer signs, adds and orders nothing any more.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Whether the page is still open and the wallet and its DFX session are the ones an order began with.
  function unchanged(session: string, side: WalletTradeEvm): boolean {
    return mounted.current && authToken.current() === session && last.current?.address === side.address;
  }

  async function signIn(session: string, side: WalletTradeEvm): Promise<string> {
    const { address, signLogin } = side;
    const { account, exp, wallet } = claims(session);
    if (typeof account !== 'number' || typeof exp !== 'number') throw new EvmLoginError('failed');
    const lasts = () => exp * 1000 - Date.now() > SESSION_MARGIN_MS;
    // A session about to end is over for this order, and reads as the API's own refusal of it. Where the API decides on
    // the session together with the address, the wallet leaves that to it.
    if (!addsByAccount.current && !lasts())
      throw Object.assign(new Error('The DFX session is about to end.'), { statusCode: 401 });

    const signInfo = await call<{ message: string }>({
      url: `${AuthUrl.signMessage}?address=${encodeURIComponent(address)}`,
      method: 'GET',
      token: false,
    });
    if (!unchanged(session, side)) throw new EvmLoginError('failed');
    let signature: string;
    try {
      signature = signLogin(signInfo.message);
    } catch {
      // DFX sent another text than the login text of this address: nothing was signed.
      throw new EvmLoginError('failed');
    }

    // Without `accountId` the API takes a request whose token it does not accept as one without a session, and would then
    // open a second account for a new address. So the session is proven with the last request before the one that adds
    // the address, and only a fresh proof of a session that does not end meanwhile counts.
    const asked = Date.now();
    const user = await call<User>({ url: UserUrl.get, version: 'v2', method: 'GET', token: session });
    const fresh = Date.now() - asked <= SESSION_PROOF_MS && lasts();
    if (user?.accountId !== account || !unchanged(session, side)) throw new EvmLoginError('failed');

    // The API lets this session add no address: only one its account has already signs in, and none is added.
    const allowed = mayAddAddress(user);
    const known = user.addresses?.some((item) => item.address.toLowerCase() === address.toLowerCase());
    if (allowed === false && !known) throw new EvmLoginError('denied');
    // With `accountId` the API itself checks the session together with the address, however old the proof is.
    const named = allowed === true;
    if (!named && !fresh) throw new EvmLoginError('failed');

    // Never the SDK's authenticate(): it answers a 409 by signing in without the session, as the other account. No
    // refusal is followed by a request without the session either.
    const answer = await call<{ accessToken?: string } | undefined>({
      url: AuthUrl.auth,
      method: 'POST',
      // The address gets the wallet (partner) of the wallet's own login address, so both have the same terms. It goes by
      // the id: `GET user` answers a wallet's display name, which the API does not find as a name, and an unknown name
      // gets the default wallet. The type is that of the passkey wallet's own sign-in, and like there
      // it goes only to an API that names it (webWalletType).
      data: {
        address,
        signature,
        walletId: wallet,
        walletType: webWalletType(signInfo),
        ...(named ? { accountId: account } : {}),
      },
      token: session,
      skipAuthHandling: true,
    }).catch((error: ApiError) => {
      // A refusal of the address says nothing about the order that asked for it nor, as a 401, about the wallet's own
      // login: it never reads as either.
      const fault = evmLinkFault(error, named);
      // The wallet cannot tell by itself that this session is over: its token still names its own address and time. A
      // refusal that comes after the page was left is not reported: it would sign in again under the page open now, or
      // keep that one. The next EVM order meets it again.
      if ((fault === 'session' || fault === 'merged') && unchanged(session, side)) side.sessionEnded(session);
      throw fault === undefined ? error : new EvmLoginError(fault);
    });

    const issued = claims(answer?.accessToken);
    if (issued.account !== account || issued.address?.toLowerCase() !== address.toLowerCase()) {
      throw new EvmLoginError('failed');
    }
    return answer?.accessToken as string;
  }

  // The sign-in this page holds for exactly this session and wallet.
  function heldLogin(session: string, side: WalletTradeEvm) {
    const held = login.current;
    return held?.session === session && held.address === side.address ? held : undefined;
  }

  function orderToken(session: string, side: WalletTradeEvm): Promise<string> {
    const held = heldLogin(session, side);
    if (held) return held.token;
    const own = { session, address: side.address, token: signIn(session, side) };
    login.current = own;
    own.token.catch(() => {
      if (login.current === own) login.current = undefined;
    });
    return own.token;
  }

  // One request of an order, bound to the wallet and the DFX session it began with: once either is another one, nothing
  // is signed, added or ordered any more. A token from before that DFX refuses is dropped and asked for once more; the
  // refusal of a new one is the EVM address's own ('refused'). Where the proof of the wallet's DFX session is refused,
  // the sign-in ends with that 401 and the page says that the login has expired.
  // `confirms`: a sign-in that failed for any reason is an EvmLoginError, so it never reads as an unknown confirmation.
  async function ordered<T>(config: { url: string; data?: unknown }, confirms = false): Promise<T> {
    const session = authToken.current();
    const side = last.current;
    // The session of another account, which another tab may have signed in, never gets this wallet's address.
    if (!session || !side || claims(session).address !== side.loginAddress) throw new EvmLoginError('failed');

    const send = async (): Promise<T> => {
      const token = await orderToken(session, side).catch((error: unknown) => {
        throw confirms && !(error instanceof EvmLoginError) ? new EvmLoginError('failed') : error;
      });
      if (!unchanged(session, side)) throw new EvmLoginError('failed');
      return call<T>({ ...config, method: 'PUT', token, skipAuthHandling: true }).catch((error: ApiError) => {
        throw error.statusCode === 401 ? new EvmLoginError('refused') : error;
      });
    };

    const used = heldLogin(session, side);
    try {
      return await send();
    } catch (error) {
      if (used === undefined || !(error instanceof EvmLoginError) || error.fault !== 'refused') throw error;
      if (!unchanged(session, side)) throw new EvmLoginError('failed');
      if (login.current === used) login.current = undefined;
      return send();
    }
  }

  function payments(): WalletEvmPayments {
    const own = last.current?.payments;
    if (own === undefined) throw new Error('This wallet cannot send EVM payments.');
    return own;
  }

  // The payment of an order that is exactly the sale: this asset and amount, to an address the wallet can pay.
  function payment(order: Sell, asset: Asset | undefined, amount: number): WalletEvmPayment {
    const check = asset && checkEvmSale({ order, asset, amount, ownAddress: last.current?.address as string });
    if (check === undefined || 'fault' in check) throw new Error('The order does not match the sale.');
    return {
      ...check.payment,
      sale: saleRequest({
        currency: order.currency?.name,
        estimatedAmount: order.estimatedAmount,
        iban: order.beneficiary?.iban,
      }),
    };
  }

  return {
    networks,
    address: evm?.address,
    payments: last.current?.payments,
    receiveBuy: (data) => ordered<Buy>({ url: BuyUrl.receive, data }),
    confirmBuy: (id) => ordered<void>({ url: BuyUrl.confirm(id) }, true),
    receiveSell: (data) => ordered<Sell>({ url: SellUrl.receive, data }),
    check: async (order, asset, amount) => payments().check(payment(order, asset, amount)),
    pay: async (order, asset, amount) => payments().send(payment(order, asset, amount)),
    resubmit: async (failure) => payments().resubmit(failure),
    outcome: async (failure) => payments().outcome(failure),
  };
}
