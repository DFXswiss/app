import { expect, test, type Page } from '@playwright/test';
import { runSwitchSet } from './feature-switches';
import { backToDesk, chooseDeskAction, glassOn, walletPage } from './passkey-wallet';

/**
 * Whether the loc app (http://localhost:3001) of this run serves the regtest chain of the harness on Receive and Send.
 * Its wallet-api offers one network, BitcoinRegtest, and the app shows a regtest chain as Bitcoin Onchain only in a build
 * whose environment never deploys (`localChain` of src/components/home/wallet/passkey-desk.tsx). A build of the test
 * switch set is one. A build of another set takes the name of that set as its environment and treats regtest as a hosted
 * build does (CONTRIBUTING.md, "The switch set of a run"). An isolated loc build of DEV's profile offers several
 * networks and is not concerned.
 *
 * The answer is recorded on the case as the annotation `loc chain`. While the chain is refused this proves it on the open
 * desk: Receive says that Bitcoin Onchain is not available, shows no address and offers no purchase from this page. A case that
 * needs an address or a payment on the loc app ends there.
 */
export async function followLocChain(page: Page): Promise<boolean> {
  const served = runSwitchSet() === 'test';
  test.info().annotations.push({ type: 'loc chain', description: `regtest=${served ? 'served' : 'refused'}` });
  if (served) return true;
  await chooseDeskAction(page, 'Receive');
  const receive = walletPage(page, 'Receive');
  await expect(receive.getByTestId('passkey-deposit-unavailable')).toHaveText(
    'Bitcoin Onchain is not available for this wallet right now.',
    { timeout: 60_000 },
  );
  await expect(receive.getByTestId('passkey-receive-address')).toHaveCount(0);
  // The glass design has no bank purchase on this page.
  const purchase = receive.getByRole('button', { name: 'Bank purchase' });
  if (glassOn()) await expect(purchase).toHaveCount(0);
  else await expect(purchase).toBeDisabled();
  await backToDesk(page, 'Receive');
  return false;
}
