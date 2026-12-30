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
import { useMemo, useRef } from 'react';
import type { WalletEvmPayments, WalletTradeEvm } from '../wallet/passkey-desk';
import { saleRequest } from '../wallet/passkey-sale';
import { checkEvmSale, evmChains } from './evm-trade';

// The wallet's EVM address could not be used for an order. `taken`: it already belongs to another DFX account.
export class EvmLoginError extends Error {
  constructor(readonly taken: boolean) {
    super(
      taken
        ? 'The EVM address of this wallet belongs to another DFX account.'
        : 'The EVM address of this wallet was not added to the DFX account.',
    );
    this.name = 'EvmLoginError';
  }
}

export interface EvmTrade {
  // The EVM networks the wallet offers; none while wallet-api does not enable the family.
  networks: Blockchain[];
  address?: string;
  payments?: WalletEvmPayments;
  // The quote and confirmation of an order bound to the wallet's EVM address.
  receiveBuy: (info: BuyPaymentInfo) => Promise<Buy>;
  confirmBuy: (id: number) => Promise<void>;
  receiveSell: (info: SellPaymentInfo) => Promise<Sell>;
  // Pays a sale from the wallet after its last check against DFX's asset list (`asset`) and the amount confirmed.
  pay: (order: Sell, asset: Asset | undefined, amount: number) => Promise<string>;
  resubmit: (failure: unknown) => Promise<string>;
}

function claims(token: string | undefined): Partial<Jwt> {
  try {
    return jwtDecode<Jwt>(token as string);
  } catch {
    return {};
  }
}

// The DFX API binds an order to the address of the session that asks for it: a purchase pays out to that address, and
// its confirmation needs the same one. The wallet's DFX session is signed in with its Bitcoin address and stays that;
// for orders of EVM assets this hook holds a second token of the same DFX account, signed in with the EVM address.
//
// `POST auth` with the session's token is the DFX API's own way to add an address: an unknown address joins the
// account of that token, one that is in it already signs in, and one of another account is refused with 409. The API
// merges nothing here, and the wallet asks for no merge.
//
// The token is asked for with the first EVM order, lives in this page's memory only, and never becomes the app's session.
export function useEvmTrade(evm: WalletTradeEvm | undefined): EvmTrade {
  const { call } = useApi();
  const { getAuthToken } = useAuthContext();
  // The last EVM side the wallet named: an order that is open stays usable while the wallet reads its configuration again.
  const last = useRef(evm);
  if (evm !== undefined) last.current = evm;
  const login = useRef<{ session: string; address: string; token: Promise<string> } | undefined>(undefined);

  const list = evmChains(evm?.networks).join(',');
  const networks = useMemo(() => (list ? (list.split(',') as Blockchain[]) : []), [list]);

  async function signIn(session: string, { address, signLogin }: WalletTradeEvm): Promise<string> {
    const { account } = claims(session);
    // The API takes a request whose token it does not accept as one without a session, and would then open a second
    // account for a new address. So the session is proven first, right before the address is added.
    const [user, { message }] = await Promise.all([
      call<User>({ url: UserUrl.get, version: 'v2', method: 'GET', token: session }),
      call<{ message: string }>({
        url: `${AuthUrl.signMessage}?address=${encodeURIComponent(address)}`,
        method: 'GET',
        token: false,
      }),
    ]);
    if (typeof account !== 'number' || user?.accountId !== account) throw new EvmLoginError(false);
    let signature: string;
    try {
      signature = signLogin(message);
    } catch {
      // DFX sent another text than the login text of this address: nothing was signed.
      throw new EvmLoginError(false);
    }
    if (getAuthToken() !== session) throw new EvmLoginError(false);

    // Never the SDK's authenticate(): it answers a 409 by signing in without the session, as the other account.
    const answer = await call<{ accessToken?: string } | undefined>({
      url: AuthUrl.auth,
      method: 'POST',
      // The address gets the wallet (partner) of the address it joins, so both have the same terms.
      data: { address, signature, wallet: user.activeAddress?.wallet },
      token: session,
      skipAuthHandling: true,
    }).catch((error: ApiError) => {
      const status = error.statusCode ?? 0;
      // A refusal of the address says nothing about the order that asked for it, so it never reads as the order's own.
      throw status >= 400 && status < 500 && status !== 401 ? new EvmLoginError(status === 409) : error;
    });

    const issued = claims(answer?.accessToken);
    if (issued.account !== account || issued.address?.toLowerCase() !== address.toLowerCase()) {
      throw new EvmLoginError(false);
    }
    return answer?.accessToken as string;
  }

  function orderToken(): Promise<string> {
    const session = getAuthToken();
    const side = last.current;
    if (!session || !side) return Promise.reject(new EvmLoginError(false));
    if (login.current?.session === session && login.current.address === side.address) return login.current.token;
    const own = { session, address: side.address, token: signIn(session, side) };
    login.current = own;
    own.token.catch(() => {
      if (login.current === own) login.current = undefined;
    });
    return own.token;
  }

  // One request of an order. A refused token is dropped and asked for once more; where the wallet's DFX session itself
  // is no longer accepted, that sign-in answers 401 and the page says that the login has expired.
  async function ordered<T>(config: { url: string; data?: unknown }): Promise<T> {
    const send = async () =>
      call<T>({ ...config, method: 'PUT', token: await orderToken(), skipAuthHandling: true });
    const used = login.current;
    try {
      return await send();
    } catch (error) {
      if ((error as ApiError)?.statusCode !== 401 || used === undefined) throw error;
      if (login.current === used) login.current = undefined;
      return send();
    }
  }

  function payments(): WalletEvmPayments {
    const own = last.current?.payments;
    if (own === undefined) throw new Error('This wallet cannot send EVM payments.');
    return own;
  }

  return {
    networks,
    address: evm?.address,
    payments: evm?.payments,
    receiveBuy: (data) => ordered<Buy>({ url: BuyUrl.receive, data }),
    confirmBuy: (id) => ordered<void>({ url: BuyUrl.confirm(id) }),
    receiveSell: (data) => ordered<Sell>({ url: SellUrl.receive, data }),
    pay: async (order, asset, amount) => {
      const own = payments();
      const check = asset && checkEvmSale({ order, asset, amount, ownAddress: last.current?.address as string });
      if (check === undefined || 'fault' in check) throw new Error('The order does not match the sale.');
      return own.send({
        ...check.payment,
        sale: saleRequest({
          currency: order.currency?.name,
          estimatedAmount: order.estimatedAmount,
          iban: order.beneficiary?.iban,
        }),
      });
    },
    resubmit: async (failure) => payments().resubmit(failure),
  };
}
