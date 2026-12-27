import { Blockchain, SellAddressCheckResult, useAuthContext, useSell } from '@dfx.swiss/react';
import { useEffect, useState } from 'react';

// The text of the warning when deposits from the signed-in address will likely be returned.
export const SELL_ADDRESS_CHECK_WARNING =
  'Warning: According to our blockchain analysis, cryptocurrencies sent from this wallet address will most likely not be processed but returned to you.';

// While the API answers Pending (it screens an address without a stored verdict in the background instead of waiting
// for the provider inside the request), the check asks again, a bounded number of times.
export const SELL_ADDRESS_CHECK_RETRY_MS = 5000;
export const SELL_ADDRESS_CHECK_RETRIES = 12;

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

    const chain = blockchain;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function check(attempt: number): void {
      checkAddress(chain)
        .then(({ result }) => {
          if (!active) return;
          setLikelyReturn(result === SellAddressCheckResult.LIKELY_RETURN);
          if (result === SellAddressCheckResult.PENDING && attempt < SELL_ADDRESS_CHECK_RETRIES)
            timer = setTimeout(() => check(attempt + 1), SELL_ADDRESS_CHECK_RETRY_MS);
        })
        .catch(() => undefined);
    }
    check(0);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [address, blockchain, canCheck, checkAddress]);

  return likelyReturn;
}
