// The balances of an address: the request to the API and the join of its answer with the asset list.
const mockGetBalances = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { SOLANA: 'Solana' },
  useBlockchain: () => ({ getBalances: mockGetBalances }),
}));

import { Asset, Blockchain } from '@dfx.swiss/react';
import { renderHook } from '@testing-library/react';
import { useBlockchainBalance } from '../hooks/blockchain-balance.hook';

const ADDRESS = 'example-address';
const COIN = { id: 1, name: 'SOL' } as Asset;
const TOKEN = { id: 2, name: 'USDC' } as Asset;

describe('useBlockchainBalance', () => {
  beforeEach(() => {
    mockGetBalances.mockReset();
  });

  it('asks for the given assets by id and answers with the assets themselves', async () => {
    mockGetBalances.mockResolvedValue({
      balances: [
        { assetId: 2, balance: 25.5 },
        { assetId: 1, balance: 0 },
      ],
    });
    const { result } = renderHook(() => useBlockchainBalance());

    await expect(result.current.getAddressBalances([COIN, TOKEN], ADDRESS, Blockchain.SOLANA)).resolves.toEqual([
      { asset: TOKEN, amount: 25.5 },
      { asset: COIN, amount: 0 },
    ]);
    expect(mockGetBalances).toHaveBeenCalledWith({ address: ADDRESS, blockchain: Blockchain.SOLANA, assetIds: [1, 2] });
  });

  it('leaves out a balance of an asset nobody asked for', async () => {
    mockGetBalances.mockResolvedValue({ balances: [{ assetId: 99, balance: 3 }] });
    const { result } = renderHook(() => useBlockchainBalance());

    await expect(result.current.getAddressBalances([COIN], ADDRESS, Blockchain.SOLANA)).resolves.toEqual([]);
  });

  it('passes a refusal of the API on', async () => {
    const error = { statusCode: 400, message: 'Invalid address' };
    mockGetBalances.mockRejectedValue(error);
    const { result } = renderHook(() => useBlockchainBalance());

    await expect(result.current.getAddressBalances([COIN], ADDRESS, Blockchain.SOLANA)).rejects.toBe(error);
  });
});
