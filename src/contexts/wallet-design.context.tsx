import { createContext, PropsWithChildren, useContext, type JSX } from 'react';

const WalletDesignContext = createContext(false);

export function useWalletDesign(): boolean {
  return useContext(WalletDesignContext);
}

export function WalletDesignProvider({
  children,
  enabled,
}: PropsWithChildren<{ enabled: boolean }>): JSX.Element {
  return <WalletDesignContext.Provider value={enabled}>{children}</WalletDesignContext.Provider>;
}
