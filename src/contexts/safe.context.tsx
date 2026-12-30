import { createContext, ReactNode, useContext, useEffect, type JSX } from 'react';
import { UseSafeResult } from 'src/hooks/safe.hook';

const SafeContext = createContext<UseSafeResult>(undefined as any);

/** The Safe of the screen, for the order forms below it: they all act on the account selected there. */
export function useSafeContext(): UseSafeResult {
  return useContext(SafeContext);
}

/**
 * The Safe of the screen for one order form. An order belongs to the form that placed it: when the form goes (another
 * operation, another account), its order goes with it, and an answer that arrives later is never confirmed elsewhere.
 */
export function useSafeForm(): UseSafeResult {
  const safe = useSafeContext();
  const { endOrderForm } = safe;

  useEffect(() => endOrderForm, [endOrderForm]);

  return safe;
}

export function SafeContextProvider({ safe, children }: { safe: UseSafeResult; children: ReactNode }): JSX.Element {
  return <SafeContext.Provider value={safe}>{children}</SafeContext.Provider>;
}
