// Building and sending a Solana or Tron transaction: the requests to the API and what the app makes of its answers.
const mockCreateTransaction = jest.fn();
const mockBroadcastTransaction = jest.fn();
const mockTransactionFrom = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { SOLANA: 'Solana', TRON: 'Tron' },
  useBlockchain: () => ({
    createTransaction: mockCreateTransaction,
    broadcastTransaction: mockBroadcastTransaction,
  }),
}));
jest.mock('@solana/web3.js', () => ({ Transaction: { from: (bytes: Uint8Array) => mockTransactionFrom(bytes) } }));

import { Asset, Blockchain } from '@dfx.swiss/react';
import { renderHook } from '@testing-library/react';
import { useBlockchainTransaction } from '../hooks/blockchain-transaction.hook';

const FROM = 'example-sender';
const TO = 'example-recipient';
const TOKEN = { id: 7, name: 'USDT' } as Asset;

describe('useBlockchainTransaction', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('builds a Solana transaction from the base64 answer of the API', async () => {
    const transaction = { feePayer: FROM };
    mockCreateTransaction.mockResolvedValue({ rawTransaction: 'AQID', encoding: 'base64' });
    mockTransactionFrom.mockReturnValue(transaction);
    const { result } = renderHook(() => useBlockchainTransaction());

    await expect(result.current.createSolanaTransaction(FROM, TO, 1.5, TOKEN)).resolves.toBe(transaction);
    expect(mockCreateTransaction).toHaveBeenCalledWith({
      blockchain: Blockchain.SOLANA,
      fromAddress: FROM,
      toAddress: TO,
      amount: 1.5,
      assetId: 7,
    });
    expect(Array.from(mockTransactionFrom.mock.calls[0][0])).toEqual([1, 2, 3]);
  });

  it('builds a Tron transaction from the JSON answer of the API', async () => {
    mockCreateTransaction.mockResolvedValue({ rawTransaction: '{"txID":"example"}', encoding: 'hex' });
    const { result } = renderHook(() => useBlockchainTransaction());

    await expect(result.current.createTronTransaction(FROM, TO, 20, TOKEN)).resolves.toEqual({ txID: 'example' });
    expect(mockCreateTransaction).toHaveBeenCalledWith({
      blockchain: Blockchain.TRON,
      fromAddress: FROM,
      toAddress: TO,
      amount: 20,
      assetId: 7,
    });
  });

  it('names no asset for the coin of the blockchain', async () => {
    mockCreateTransaction.mockResolvedValue({ rawTransaction: '{}', encoding: 'hex' });
    const { result } = renderHook(() => useBlockchainTransaction());

    await result.current.createSolanaTransaction(FROM, TO, 1);
    await result.current.createTronTransaction(FROM, TO, 1);

    expect(mockCreateTransaction.mock.calls.map(([data]) => data.assetId)).toEqual([undefined, undefined]);
  });

  it('sends a signed transaction and answers with its hash', async () => {
    mockBroadcastTransaction.mockResolvedValue({ txHash: 'example-hash' });
    const { result } = renderHook(() => useBlockchainTransaction());

    await expect(result.current.broadcastTransaction(Blockchain.TRON, 'signed')).resolves.toBe('example-hash');
    expect(mockBroadcastTransaction).toHaveBeenCalledWith({ blockchain: Blockchain.TRON, signedTransaction: 'signed' });
  });
});
