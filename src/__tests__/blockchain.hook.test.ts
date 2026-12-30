import { Blockchain } from '@dfx.swiss/react';
import { renderHook } from '@testing-library/react';
import { Protocol, useBlockchain } from '../hooks/blockchain.hook';

function hook() {
  return renderHook(() => useBlockchain()).result.current;
}

describe('useBlockchain', () => {
  it.each([
    [Blockchain.ETHEREUM, 'Ethereum', 'Ethereum mainnet · ERC-20 token', Protocol.ERC_20, 'ETH'],
    [Blockchain.SEPOLIA, 'Sepolia Testnet', 'Ethereum sepolia · ERC-20 token', Protocol.ERC_20, 'ETH'],
    [Blockchain.BINANCE_SMART_CHAIN, 'BNB Chain', 'BNB Chain · BEP-20 token', Protocol.BEP_20, 'BNB'],
    [Blockchain.ARBITRUM, 'Arbitrum', 'Arbitrum One · ERC-20 token', Protocol.ERC_20, 'ETH'],
    [Blockchain.OPTIMISM, 'Optimism', 'Optimism · ERC-20 token', Protocol.ERC_20, 'ETH'],
    [Blockchain.POLYGON, 'Polygon', 'Polygon · ERC-20 token', Protocol.ERC_20, 'MATIC'],
    [Blockchain.BASE, 'Base', 'Base · ERC-20 token', Protocol.ERC_20, 'ETH'],
    [Blockchain.GNOSIS, 'Gnosis', 'Gnosis · ERC-20 token', Protocol.ERC_20, 'xDAI'],
    [Blockchain.HAQQ, 'Haqq', 'Haqq · ERC-20 token', Protocol.ERC_20, 'ISLM'],
    [Blockchain.CITREA, 'Citrea', 'Citrea · ERC-20 token', Protocol.ERC_20, 'cBTC'],
    [Blockchain.CITREA_TESTNET, 'Citrea Testnet', 'Citrea Testnet · ERC-20 token', Protocol.ERC_20, 'cBTC'],
  ])('gives name, heading, protocol and main token of %s', (blockchain, name, heading, protocol, mainToken) => {
    const { toString, toHeader, toProtocol, toMainToken } = hook();

    expect(toString(blockchain)).toBe(name);
    expect(toHeader(blockchain)).toBe(heading);
    expect(toProtocol(blockchain)).toBe(protocol);
    expect(toMainToken(blockchain)).toBe(mainToken);
  });

  it.each([
    [Blockchain.BITCOIN, 'Bitcoin'],
    [Blockchain.LIGHTNING, 'Lightning'],
    [Blockchain.DEFICHAIN, 'DeFiChain'],
    [Blockchain.CARDANO, 'Cardano'],
    [Blockchain.FIRO, 'Firo'],
    [Blockchain.MONERO, 'Monero'],
    [Blockchain.ZANO, 'Zano'],
    [Blockchain.INTERNET_COMPUTER, 'Internet Computer'],
    [Blockchain.SOLANA, 'Solana'],
    [Blockchain.TRON, 'Tron'],
    [Blockchain.SPARK, 'Spark'],
    [Blockchain.ARKADE, 'Arkade'],
  ])('gives only a name for %s, which has no token protocol here', (blockchain, name) => {
    const { toString, toHeader, toProtocol, toMainToken } = hook();

    expect(toString(blockchain)).toBe(name);
    expect(toHeader(blockchain)).toBeUndefined();
    expect(toProtocol(blockchain)).toBeUndefined();
    expect(toMainToken(blockchain)).toBeUndefined();
  });

  it('knows no Arweave, which DFX does not support', () => {
    const { toString, toHeader, toProtocol, toMainToken } = hook();
    const unsupported = 'Arweave' as Blockchain;

    expect(toString(unsupported)).toBeUndefined();
    expect(toHeader(unsupported)).toBeUndefined();
    expect(toProtocol(unsupported)).toBeUndefined();
    expect(toMainToken(unsupported)).toBeUndefined();
  });

  it('keeps its functions over a new render', () => {
    const { result, rerender } = renderHook(() => useBlockchain());
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
  });
});
