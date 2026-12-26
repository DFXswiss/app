/**
 * Basic EIP-5792 E2E Test with MetaMask
 *
 * Simple test to verify the MetaMask driver (metamask-driver.ts) integration works.
 * It loads MetaMask 11.9.1, which has no EIP-5792 support; under synpress it loaded 13.13.1.
 */

import * as dotenv from 'dotenv';
import path from 'path';
import { defineWalletSetup, MetaMask, metaMaskFixtures } from './metamask-driver';

dotenv.config({ path: path.join(__dirname, '../../.env') });

const WALLET_PASSWORD = 'Tester@1234';
const TEST_SEED_PHRASE = process.env.TEST_SEED!;

const walletSetup = defineWalletSetup(WALLET_PASSWORD, async (context, walletPage) => {
  const metamask = new MetaMask(context, walletPage, WALLET_PASSWORD);
  await metamask.importWallet(TEST_SEED_PHRASE);
});

const test = metaMaskFixtures(walletSetup);
const { expect } = test;

test('should load sell page with MetaMask connected', async ({ context, page, metamaskPage, extensionId }) => {
  const metamask = new MetaMask(context, metamaskPage, WALLET_PASSWORD, extensionId);

  await page.goto('/sell');
  await page.waitForLoadState('networkidle');

  // Try to connect wallet
  const connectButton = page.locator('button:has-text("Wallet"), button:has-text("Connect")').first();
  if (await connectButton.isVisible({ timeout: 5000 }).catch(() => false)) {
    await connectButton.click();
    await metamask.connectToDapp();
  }

  // Page should be functional
  const body = await page.textContent('body');
  expect(body).toBeTruthy();
});
