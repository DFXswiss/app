import { Abi, AbiFunction, decodeFunctionResult, encodeFunctionData, getAddress, parseEther, stringToHex } from 'viem';
import ERC20_ABI from '../../static/erc20.abi.json';
import { isPendingWalletRequest } from '../../util/pending-wallet-request';
import { USER_REJECTED_CODE } from '../../util/user-rejection';

// The JSON-RPC requests to the injected EVM wallet (window.ethereum). They carry the parameters web3 1.x sent and give
// the results and errors web3 1.x gave, so neither the wallet nor the screens see a difference since web3 was removed.

type Callback = (error: unknown, response?: any) => void;

export interface InjectedProvider {
  request?: (args: { method: string; params: unknown[] }) => Promise<any>;
  sendAsync?: (payload: unknown, callback: Callback) => void;
  send?: (payload: unknown, callback: Callback) => void;
}

export interface Receipt {
  transactionHash: string;
  blockHash?: string | null;
  status?: boolean | null;
  [key: string]: unknown;
}

const ERC20 = ERC20_ABI as unknown as Abi;
const HEX = /^(-)?0x[0-9a-f]*$/i;
const ADDRESS = /^(0x)?[0-9a-f]{40}$/i;
const NO_TOKEN_ADDRESS = "This contract object doesn't have address set yet, please set an address first.";
const NO_SENDER = 'The send transactions "from" field must be defined!';
const NO_TOKEN_SENDER = 'No "from" address specified in neither the given options, nor the default options.';
const SAFE_LIMIT = 2n ** 53n;

// web3 polled for the receipt every second and gave up after 750 polls
export const RECEIPT_POLL_INTERVAL = 1000;
export const RECEIPT_POLL_LIMIT = 750;

let messageId = 0;

// --- errors --- //

// A rejection by the user keeps its EIP-1193 code, and a request the wallet is still processing keeps its text, so
// that it shows the pending-request hint. A rejection without any value becomes an Error, as web3's
// util.callbackify made it.
function fromRequest(e: any): unknown {
  if (!e) return Object.assign(new Error('Promise was rejected with a falsy value'), { reason: e });
  const isKept = e.code === USER_REJECTED_CODE || (typeof e.message === 'string' && isPendingWalletRequest(e.message));
  if (!(e instanceof Error) && isKept) return Object.assign(new Error(e.message), e);
  return e;
}

// How web3 passed a failure on: an Error as it is, a plain object with data as a new Error with the data on new lines.
// A failure that wraps another one in its error field is that other one, and a text becomes an Error.
function web3Error(e: any): unknown {
  if (e?.error) e = e.error;
  if (e && typeof e === 'object' && !(e instanceof Error) && e.data) {
    const data = typeof e.data === 'object' ? JSON.stringify(e.data, null, 2) : e.data;
    e = `${e.message}\n${data}`;
  }
  return typeof e === 'string' ? new Error(e) : e;
}

// --- transport --- //

// web3 called the wallet right away, outside any promise: what request, sendAsync or send throws there leaves the call
// at once and unchanged, without the formatting below. A missing provider or send method, a rejection and the error of
// a legacy callback come back as a rejected promise.
function send(provider: InjectedProvider | undefined, method: string, params: unknown[]): Promise<any> {
  if (!provider) return Promise.reject(new Error('Provider not set or invalid'));

  if (typeof provider.request === 'function') {
    const answer = provider.request({ method, params });
    return Promise.resolve(answer).catch((e) => {
      throw fromRequest(e);
    });
  }

  // a wallet from before EIP-1193
  const legacySend = provider.sendAsync ?? provider.send;
  if (typeof legacySend !== 'function') {
    return Promise.reject(new Error('Provider does not have a request or send method to use.'));
  }

  const payload = { jsonrpc: '2.0', id: ++messageId, method, params };
  let resolve!: (result: unknown) => void;
  let reject!: (error: unknown) => void;
  const answer = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  legacySend.call(provider, payload, (error, response) => {
    if (response?.id && response.id !== payload.id) {
      return reject(
        new Error(`Wrong response id ${response.id} (expected: ${payload.id}) in ${JSON.stringify(payload)}`),
      );
    }
    if (error) return reject(error);
    if (response?.error) {
      const message = response.error.message || JSON.stringify(response);
      return reject(Object.assign(new Error(`Returned error: ${message}`), { data: response.error.data || null }));
    }
    if (response?.jsonrpc !== '2.0' || !response.id || response.result === undefined) {
      return reject(new Error(`Invalid JSON RPC response: ${JSON.stringify(response)}`));
    }
    resolve(response.result);
  });
  return answer;
}

// web3 formats every item of an array result, and a result that is not empty
function formatOutput<T>(result: any, format: (value: any) => T): any {
  if (Array.isArray(result)) return result.map((item) => (item ? format(item) : item));
  return result ? format(result) : result;
}

function rpc(
  provider: InjectedProvider | undefined,
  method: string,
  params: unknown[],
  format?: (value: any) => unknown,
): Promise<any> {
  return send(provider, method, params)
    .then((result) => (format ? formatOutput(result, format) : result))
    .catch((e) => {
      throw web3Error(e);
    });
}

// web3 refused a wrong argument with a rejection, before it asked the wallet
function withInput<T>(input: () => T, request: (value: T) => Promise<any>): Promise<any> {
  let value: T;
  try {
    value = input();
  } catch (e) {
    return Promise.reject(e);
  }
  return request(value);
}

// --- formatters --- //

export function toChecksumAddress(address: string): string {
  if (!ADDRESS.test(address)) throw new Error(`Given address "${address}" is not a valid Ethereum address.`);
  return getAddress(`0x${address.toLowerCase().replace(/^0x/, '')}`);
}

function isAddress(address: string): boolean {
  if (!ADDRESS.test(address)) return false;
  if (/^(0x|0X)?[0-9a-f]{40}$/.test(address) || /^(0x|0X)?[0-9A-F]{40}$/.test(address)) return true;
  return toChecksumAddress(address) === `0x${address.slice(-40)}`;
}

function inputAddress(address: string): string {
  if (isAddress(address)) return `0x${address.toLowerCase().replace('0x', '')}`;
  throw new Error(
    `Provided address ${address} is invalid, the capitalization checksum test failed, or it's an indirect IBAN address which can't be converted.`,
  );
}

/** Throws web3's error for an address no request takes, at once, as web3 threw it before it returned a promise. */
export function checkAddress(address: string): void {
  inputAddress(address);
}

// web3 read the value with toBN and gave it as a number only while BN.js could, below 2^53 either side of 0
function hexToNumber(value: any): any {
  if (!value) return value;
  if (typeof value === 'string' && !HEX.test(value))
    throw new Error(`Given value "${value}" is not a valid hex string.`);
  const number = toBigInt(value);
  if (number >= SAFE_LIMIT || number <= -SAFE_LIMIT) throw new Error('Number can only safely store up to 53 bits');
  return Number(number);
}

function numberToBnError(value: unknown): Error {
  return new Error(
    `Error: [number-to-bn] while converting number ${JSON.stringify(value)} to BN.js instance, error: invalid number value. Value must be an integer, hex string, BN or BigNumber instance. Note, decimals are not supported. Given value: "${value}"`,
  );
}

/**
 * A number as web3's toBN read it: hex with 0x, decimal, or hex digits that are no decimal number; empty is 0. Of
 * everything else only a BN or BigNumber object with an integer value is a number.
 */
export function toBigInt(value: unknown): bigint {
  if (typeof value !== 'string' && typeof value !== 'number') {
    // web3's toBN asked null for its toString and passed the TypeError on with the value
    if (value === null) {
      throw new Error(`TypeError: Cannot read properties of null (reading 'toString') Given value: "null"`);
    }
    const object = value as any;
    const isNumberObject =
      typeof object === 'object' &&
      !object.pop &&
      !object.push &&
      (object.mul || object.dividedToIntegerBy) &&
      /^-?[0-9]+$/.test(object.toString(10));
    if (!isNumberObject) throw numberToBnError(value);
    return BigInt(object.toString(10));
  }

  const text = String(value).toLowerCase().trim();
  const hexPrefixed = text.startsWith('0x') || text.startsWith('-0x');
  let digits = text.replace(/^0x/, '');
  const negative = digits.startsWith('-');
  if (negative) digits = digits.slice(1).replace(/^0x/, '');
  digits = digits || '0';

  const decimal = /^-?[0-9]+$/.test(digits);
  const hex = /^[0-9a-f]+$/.test(digits);
  let number: bigint;
  if (hex && (!decimal || hexPrefixed)) {
    number = BigInt(`0x${digits}`);
  } else if (decimal && !hexPrefixed) {
    number = BigInt(digits);
  } else {
    throw numberToBnError(value);
  }
  return negative ? -number : number;
}

// --- ABI arguments, checked as ethers 5.8 did for web3 --- //

function invalidArgument(reason: string, argument: string, value: unknown, version: string): Error {
  const details = `argument=${JSON.stringify(argument)}, value=${JSON.stringify(value)}, code=INVALID_ARGUMENT`;
  return Object.assign(new Error(`${reason} (${details}, version=${version})`), {
    reason,
    code: 'INVALID_ARGUMENT',
    argument,
    value,
  });
}

function abiAddress(address: unknown, argument: string): string {
  const prefixed = typeof address === 'string' && /^[0-9a-fA-F]{40}$/.test(address) ? `0x${address}` : address;

  let failure: Error | undefined;
  if (typeof prefixed !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(prefixed)) {
    failure = invalidArgument('invalid address', 'address', address, 'address/5.8.0');
  } else if (/([A-F].*[a-f])|([a-f].*[A-F])/.test(prefixed) && getAddress(prefixed.toLowerCase()) !== prefixed) {
    failure = invalidArgument('bad address checksum', 'address', prefixed, 'address/5.8.0');
  }
  if (failure) throw invalidArgument(failure.message, argument, address, 'abi/5.8.0');

  return getAddress((prefixed as string).toLowerCase());
}

// web3 padded a uint argument longer than 32 characters to 256 digits before ethers checked it
function web3Pad(value: string): string {
  if (value.length <= 32) return value;

  const negative = value.startsWith('-');
  const unsigned = negative ? value.slice(1) : value;
  const prefix = /^0x/i.test(unsigned) ? '0x' : '';
  return `${negative ? '-' : ''}${prefix}${unsigned.replace(/^0x/i, '').padStart(256, '0')}`;
}

function abiUint(argumentValue: string, argument: string): bigint {
  const value = web3Pad(argumentValue);
  if (!/^-?0x[0-9a-f]+$/i.test(value) && !/^-?[0-9]+$/.test(value)) {
    throw invalidArgument('invalid BigNumber string', 'value', value, 'bignumber/5.8.0');
  }
  const number = value.startsWith('-') ? -BigInt(value.slice(1)) : BigInt(value);
  if (number < 0n || number >= 2n ** 256n) throw invalidArgument('value out-of-bounds', argument, value, 'abi/5.8.0');
  return number;
}

// the token functions take only addresses and amounts
function abiArgs(functionName: string, args: unknown[]): unknown[] {
  const fn = ERC20.find((item) => item.type === 'function' && item.name === functionName) as AbiFunction;
  if (args.length !== fn.inputs.length) {
    throw new Error(
      `Invalid number of parameters for "${functionName}". Got ${args.length} expected ${fn.inputs.length}!`,
    );
  }
  return fn.inputs.map((input, i) =>
    input.type === 'address'
      ? abiAddress(args[i], input.name as string)
      : abiUint(String(args[i]), input.name as string),
  );
}

function numberToHex(value: any): any {
  if (value === null || value === undefined) return value;
  if (!isFinite(value) && !HEX.test(value)) throw new Error(`Given input "${value}" is not a number.`);
  const number = toBigInt(value);
  return number < 0n ? `-0x${(-number).toString(16)}` : `0x${number.toString(16)}`;
}

/** An amount in ether as a decimal string, in wei. */
export function toWei(ether: string): string {
  if (!/^-?[0-9.]+$/.test(ether)) {
    throw new Error(
      `while converting number to string, invalid number value '${ether}', should be a number matching (^-?[0-9.]+).`,
    );
  }
  if ((ether.split('.')[1]?.length ?? 0) > 18) {
    throw new Error(`[ethjs-unit] while converting number ${ether} to wei, too many decimal places`);
  }
  return parseEther(ether).toString();
}

function signInput(data: string): string {
  // web3 left out \u0000 padding on either side of a text
  return HEX.test(data) ? data : stringToHex(data.replace(/^\u0000+/, '').replace(/\u0000+$/, ''));
}

// As web3's formatter: the recipient and the numbers first, then the sender, which is left as it is when it is a
// number or an object and must not be empty.
function inputTransaction(transaction: Record<string, unknown>): Record<string, unknown> {
  const options = { ...transaction };
  if (options.to) options.to = inputAddress(options.to as string);
  for (const key of ['gasPrice', 'value', 'maxPriorityFeePerGas', 'maxFeePerGas']) {
    if (options[key] !== undefined) options[key] = numberToHex(options[key]);
  }

  const from = options.from;
  if (typeof from !== 'number' && !(from && typeof from === 'object')) {
    if (!from) throw new Error(NO_SENDER);
    options.from = inputAddress(from as string);
  }
  return options;
}

// web3's contract send refused a sender that is no address with the address error (the caller checks that before it
// encodes the function, with checkAddress, as web3 did) and an empty one with the contract's error
function checkTokenSender(from: unknown): void {
  if (!from) throw new Error(NO_TOKEN_SENDER);
  inputAddress(from as string);
}

// A reverted transaction has no logs, and of a successful one only the hash is used, so the logs stay as they came.
function formatReceipt(receipt: any): Receipt {
  if (typeof receipt !== 'object') throw new Error(`Received receipt is invalid: ${receipt}`);

  const formatted = { ...receipt };
  if (formatted.blockNumber !== null) formatted.blockNumber = hexToNumber(formatted.blockNumber);
  if (formatted.transactionIndex !== null) formatted.transactionIndex = hexToNumber(formatted.transactionIndex);
  formatted.cumulativeGasUsed = hexToNumber(formatted.cumulativeGasUsed);
  formatted.gasUsed = hexToNumber(formatted.gasUsed);
  if (formatted.effectiveGasPrice) formatted.effectiveGasPrice = hexToNumber(formatted.effectiveGasPrice);
  if (formatted.contractAddress) formatted.contractAddress = toChecksumAddress(formatted.contractAddress);
  if (formatted.status !== undefined && formatted.status !== null)
    formatted.status = Boolean(parseInt(formatted.status));
  return formatted;
}

// --- requests --- //

export function getAccounts(provider?: InjectedProvider): Promise<string[]> {
  return rpc(provider, 'eth_accounts', [], toChecksumAddress);
}

export function requestAccounts(provider?: InjectedProvider): Promise<string[]> {
  return rpc(provider, 'eth_requestAccounts', [], toChecksumAddress);
}

// EIP-1474 'method not found' and EIP-1193 'unsupported method': a wallet without wallet_requestPermissions.
const METHOD_NOT_FOUND_CODES = [-32601, 4200];

/**
 * Asks the wallet to confirm the account for this site again (EIP-2255 `wallet_requestPermissions`), which opens its
 * connection window even while the site is connected, and returns the accounts it then shares. MetaMask 13 applies the
 * confirmed account to every network the site may use, also to one it has just added without accounts. A wallet without
 * the method is asked for its accounts the usual way.
 */
export async function reconfirmAccounts(provider?: InjectedProvider): Promise<string[]> {
  try {
    await send(provider, 'wallet_requestPermissions', [{ eth_accounts: {} }]);
  } catch (e) {
    if (!METHOD_NOT_FOUND_CODES.includes((e as { code?: unknown } | undefined)?.code as number)) throw web3Error(e);
  }
  return requestAccounts(provider);
}

export function getChainId(provider?: InjectedProvider): Promise<number> {
  return rpc(provider, 'eth_chainId', [], hexToNumber);
}

/** The balance in wei as a decimal string. */
export function getBalance(provider: InjectedProvider | undefined, address: string): Promise<string> {
  return withInput(
    () => inputAddress(address),
    (owner) => rpc(provider, 'eth_getBalance', [owner, 'latest'], (balance) => toBigInt(balance).toString()),
  );
}

export function personalSign(
  provider: InjectedProvider | undefined,
  message: string,
  address: string,
): Promise<string> {
  return withInput(
    () => [signInput(message), inputAddress(address), ''],
    (params) => rpc(provider, 'personal_sign', params),
  );
}

/** Calls a read function of an ERC-20 token; numbers come back as decimal strings, an empty answer as it came. */
export function callToken(
  provider: InjectedProvider | undefined,
  token: string | undefined,
  functionName: 'symbol' | 'decimals' | 'balanceOf',
  args: unknown[] = [],
): Promise<any> {
  return withInput(
    () => {
      // web3 checked a token address when it created the contract, then the arguments, and only then whether it had one
      const to = token ? inputAddress(token) : undefined;
      const data = encodeFunctionData({ abi: ERC20, functionName, args: abiArgs(functionName, args) });
      if (!to) throw new Error(NO_TOKEN_ADDRESS);
      // the empty fields are the ones web3 handed over, too
      return { data, from: undefined, gasPrice: undefined, gas: undefined, to };
    },
    (call) => rpc(provider, 'eth_call', [call, 'latest']).then((result) => decodeToken(functionName, result)),
  );
}

function decodeToken(functionName: 'symbol' | 'decimals' | 'balanceOf', result: string): any {
  if (!result) return result;
  if (result.length <= 2) {
    throw new Error(
      "Returned values aren't valid, did it run Out of Gas? You might also see this error if you are not using the correct ABI for the contract you are retrieving data from, requesting data from a block number that does not exist, or querying a node which is not fully synced.",
    );
  }

  const value = decodeFunctionResult({ abi: ERC20, functionName, data: result as `0x${string}` });
  return typeof value === 'string' ? value : String(value);
}

/** The address of an ERC-20 token, which every request to it needs. */
export function tokenAddress(token: string | undefined): string {
  if (!token) throw new Error(NO_TOKEN_ADDRESS);
  return inputAddress(token);
}

export function encodeTransfer(to: string, amount: string): string {
  return encodeFunctionData({ abi: ERC20, functionName: 'transfer', args: abiArgs('transfer', [to, amount]) });
}

/**
 * Hands the transaction to the wallet and waits until it is mined, like web3; returns the hash of the receipt. The
 * receipt of a token transaction (`token`) carries its events instead of its logs, as web3's contract send gave it.
 */
export function sendTransaction(
  provider: InjectedProvider | undefined,
  transaction: Record<string, unknown>,
  token = false,
): Promise<string> {
  return withInput(
    () => {
      if (token) checkTokenSender(transaction.from);
      return inputTransaction(transaction);
    },
    (options) =>
      rpc(provider, 'eth_sendTransaction', [options])
        .then((hash) => waitForReceipt(provider, hash, token))
        .then((receipt) => receipt.transactionHash),
  );
}

/**
 * Hands a transaction the API built (hex quantities) to the wallet as it is and returns the hash the wallet answers,
 * without waiting until it is mined. A failure comes back as the wallet gave it, without web3's formatting.
 */
export function submitTransaction(provider: InjectedProvider | undefined, transaction: object): Promise<string> {
  return send(provider, 'eth_sendTransaction', [transaction]);
}

// While web3 looked for the receipt, a wallet that threw right away left the transaction pending forever, or failed
// it, depending on the wallet; here that is a failed look like any other.
async function getReceipt(provider: InjectedProvider | undefined, hash: string): Promise<Receipt | null> {
  return rpc(provider, 'eth_getTransactionReceipt', [hash], formatReceipt);
}

// Only a failed transaction shows its receipt, and a failed transaction has no logs, so its events are empty.
function withEvents(receipt: Receipt, token: boolean): Receipt {
  if (!token || !Array.isArray(receipt.logs) || receipt.logs.length) return receipt;

  const formatted: Receipt = { ...receipt, events: {} };
  delete formatted.logs;
  return formatted;
}

async function waitForReceipt(provider: InjectedProvider | undefined, hash: string, token: boolean): Promise<Receipt> {
  // a failure of the first look only starts the polling
  const first = await getReceipt(provider, hash).catch(() => undefined);
  if (first?.blockHash) return checkReceipt(withEvents(first, token));

  for (let poll = 1; ; poll++) {
    await new Promise((resolve) => setTimeout(resolve, RECEIPT_POLL_INTERVAL));

    let receipt: Receipt | null;
    try {
      receipt = await getReceipt(provider, hash);
    } catch (e) {
      throw web3Error({ message: 'Failed to check for transaction receipt:', data: e });
    }
    if (receipt?.blockHash) return checkReceipt(withEvents(receipt, token));

    if (poll > RECEIPT_POLL_LIMIT) {
      throw Object.assign(
        new Error(
          `Transaction was not mined within ${RECEIPT_POLL_LIMIT} seconds, please make sure your transaction was properly sent. Be aware that it might still be mined!`,
        ),
        { receipt: undefined },
      );
    }
  }
}

function checkReceipt(receipt: Receipt): Receipt {
  if (receipt.status === true || receipt.status === undefined) return receipt;

  const message =
    receipt.status === false
      ? 'Transaction has been reverted by the EVM:'
      : 'Transaction ran out of gas. Please provide more gas:';
  throw Object.assign(new Error(`${message}\n${JSON.stringify(receipt, null, 2)}`), { receipt });
}
