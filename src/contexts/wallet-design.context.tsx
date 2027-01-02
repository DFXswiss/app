import { createContext, PropsWithChildren, useContext } from 'react';

const WalletDesignContext = createContext(false);
const AppDesignContext = createContext(false);

export function useWalletDesign(): boolean {
  return useContext(WalletDesignContext);
}

/** Whether a migrated page shows the look of DESIGN.md: in the standalone DFX app, outside the wallet area. */
export function useAppDesign(): boolean {
  return useContext(AppDesignContext);
}

export function WalletDesignProvider({
  children,
  enabled,
  inWalletArea = false,
}: PropsWithChildren<{ enabled: boolean; inWalletArea?: boolean }>): JSX.Element {
  return (
    <WalletDesignContext.Provider value={enabled}>
      <AppDesignContext.Provider value={enabled && !inWalletArea}>{children}</AppDesignContext.Provider>
    </WalletDesignContext.Provider>
  );
}
