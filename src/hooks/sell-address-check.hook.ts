import { Blockchain, SellAddressCheckResult, useAuthContext, useSell } from '@dfx.swiss/react';
import { useEffect, useState } from 'react';

// The text of the warning when deposits from the signed-in address will likely be returned.
export const SELL_ADDRESS_CHECK_WARNING =
  'Warning: According to our blockchain analysis, cryptocurrencies sent from this wallet address will most likely not be processed but returned to you.';

// Whether DFX's analysis says deposits from the signed-in address on `blockchain` will most likely be returned. The
// check runs in parallel to the sell and never blocks it: a pending, failed or other answer is false. The app's sell
// form (SellAddressCheckHint) and the passkey wallet's own sale read it here.
export function useSellAddressCheck(blockchain?: Blockchain): boolean {
  const { session } = useAuthContext();
  const { checkAddress } = useSell();
  const [likelyReturn, setLikelyReturn] = useState(false);

  const address = session?.address;
  const canCheck = Boolean(address && blockchain && session?.blockchains?.includes(blockchain));

  useEffect(() => {
    setLikelyReturn(false);
    if (!canCheck || !blockchain) return;

    let active = true;
    checkAddress(blockchain)
      .then(({ result }) => {
        if (active) setLikelyReturn(result === SellAddressCheckResult.LIKELY_RETURN);
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, [address, blockchain, canCheck, checkAddress]);

  return likelyReturn;
}
