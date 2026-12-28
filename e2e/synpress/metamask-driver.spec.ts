/**
 * Proof of the MetaMask driver (metamask-driver.ts) against the real MetaMask 11.9.1 in Chrome 126
 * and a local anvil chain, with no service outside this machine.
 *
 * Prerequisites: npm run synpress:setup (Chrome 126 and MetaMask 11.9.1) and anvil of Foundry on the
 * PATH or in ANVIL_PATH. Chrome runs headed (Manifest V2 extensions need it), on Linux under xvfb-run.
 *
 * Run: npm run test:e2e:metamask-driver
 */

import { expect, test as base, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'child_process';
import { JsonRpcProvider, verifyMessage, verifyTypedData } from 'ethers';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import {
  chromePath,
  CHROME_VERSION,
  defineWalletSetup,
  findExtensionId,
  launchMetaMaskContext,
  MetaMask,
  metaMaskFixtures,
} from './metamask-driver';

// Foundry's and Hardhat's public test mnemonic: its first account holds 10 000 ETH on anvil.
const SEED_12 = 'test test test test test test test test test test test junk';
const ACCOUNT_12 = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
// The public BIP-39 test vector of 24 words.
const SEED_24 = `${'abandon '.repeat(23)}art`;
const ACCOUNT_24 = '0xF278cF59F82eDcf871d630F28EcC8056f25C1cdb';
const RECIPIENT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const PASSWORD = 'Tester@1234';
// MetaMask 11.9.1 lists no local network: the page adds the anvil chain as a dapp does.
const ANVIL_PORT = 8545;
const ANVIL_CHAIN_ID = 1337;
const ANVIL_NETWORK = 'Anvil';
// Approve of MetaMask 11.9.1's "Add network" and "Switch network" confirmations.
const CONFIRMATION_APPROVE = '.confirmation-footer__actions button.btn-primary';

type Ethereum = { request(args: { method: string; params?: unknown[] }): Promise<unknown> };
declare global {
  interface Window {
    ethereum: Ethereum;
  }
}

const DAPP_PORT = 5799;
const dappUrl = `http://127.0.0.1:${DAPP_PORT}/`;

let anvil: ChildProcess | undefined;
let dapp: http.Server | undefined;

async function startAnvil(): Promise<void> {
  const binary = process.env.ANVIL_PATH ?? 'anvil';
  anvil = spawn(binary, ['--port', String(ANVIL_PORT), '--chain-id', String(ANVIL_CHAIN_ID), '--silent'], {
    stdio: 'ignore',
  });
  const provider = new JsonRpcProvider(`http://127.0.0.1:${ANVIL_PORT}`, ANVIL_CHAIN_ID, { staticNetwork: true });
  await expect
    .poll(() => provider.getBlockNumber().then(() => 'up', () => 'down'), { timeout: 20_000 })
    .toBe('up');
}

async function startDapp(): Promise<void> {
  dapp = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end('<!doctype html><title>dapp</title><p>dapp</p>');
  });
  await new Promise<void>((resolve) => dapp?.listen(DAPP_PORT, '127.0.0.1', resolve));
}

base.beforeAll(async () => {
  await startAnvil();
  await startDapp();
});

base.afterAll(async () => {
  anvil?.kill();
  dapp?.closeAllConnections();
  await new Promise<void>((resolve) => (dapp ? dapp.close(() => resolve()) : resolve()));
});

const test12 = metaMaskFixtures(
  defineWalletSetup(PASSWORD, async (context, walletPage) => {
    await new MetaMask(context, walletPage, PASSWORD).importWallet(SEED_12);
  }),
);

const test24 = metaMaskFixtures(
  defineWalletSetup(PASSWORD, async (context, walletPage) => {
    await new MetaMask(context, walletPage, PASSWORD).importWallet(SEED_24);
  }),
);

base.describe('browser start', () => {
  base('names the Chrome of every platform the setup script installs', () => {
    const root = path.join(process.cwd(), 'chrome');
    const app = 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
    expect(chromePath('darwin', 'arm64', {})).toBe(
      path.join(root, `mac_arm-${CHROME_VERSION}`, 'chrome-mac-arm64', app),
    );
    expect(chromePath('darwin', 'x64', {})).toBe(path.join(root, `mac-${CHROME_VERSION}`, 'chrome-mac-x64', app));
    expect(chromePath('linux', 'x64', {})).toBe(path.join(root, `linux-${CHROME_VERSION}`, 'chrome-linux64', 'chrome'));
    expect(chromePath('win32', 'x64', { METAMASK_CHROME_PATH: '/opt/chrome' })).toBe('/opt/chrome');
    expect(() => chromePath('win32', 'x64', {})).toThrow('No Chrome 126.0.6478.0 for MetaMask on win32 x64');
    // Chrome for Testing has no Linux build for arm64.
    expect(() => chromePath('linux', 'arm64', {})).toThrow('No Chrome 126.0.6478.0 for MetaMask on linux arm64');
  });

  base('refuses to start without the MetaMask extension', async () => {
    await expect(launchMetaMaskContext({ extensionPath: '/nonexistent/metamask' })).rejects.toThrow(
      'MetaMask 11.9.1 is missing at /nonexistent/metamask',
    );
  });

  base('findExtensionId names the extensions when MetaMask is not among them', async () => {
    const extensionPath = fs.mkdtempSync(path.join(os.tmpdir(), 'other-extension-'));
    fs.writeFileSync(
      path.join(extensionPath, 'manifest.json'),
      JSON.stringify({ manifest_version: 2, name: 'Other', version: '1.0' }),
    );
    const context = await launchMetaMaskContext({ extensionPath });
    try {
      await expect(findExtensionId(context)).rejects.toThrow('MetaMask is not installed. Extensions: Other');
    } finally {
      await context.close();
      fs.rmSync(extensionPath, { recursive: true, force: true });
    }
  });
});

test12.describe('MetaMask driver with a 12-word wallet', () => {
  test12.describe.configure({ timeout: 240_000 });

  test12('connects, signs, sends and switches networks', async ({ context, page, metamask, metamaskPage, extensionId }) => {
    expect(page.url()).toBe('about:blank');
    await page.goto(dappUrl);

    await test12.step('a request window needs the extension id', async () => {
      await expect(new MetaMask(context, metamaskPage, PASSWORD).connectToDapp()).rejects.toThrow(
        'MetaMask extension id is missing',
      );
    });

    await test12.step('connectToDapp approves the connection', async () => {
      const accounts = page.evaluate(() => window.ethereum.request({ method: 'eth_requestAccounts' }));
      await metamask.connectToDapp();
      expect(((await accounts) as string[]).map((a) => a.toLowerCase())).toEqual([ACCOUNT_12.toLowerCase()]);
    });

    await test12.step('the page adds the anvil chain (approved here, not by the driver)', async () => {
      const added = page.evaluate(
        ([chainId, rpcUrl, chainName]) =>
          window.ethereum.request({
            method: 'wallet_addEthereumChain',
            params: [{ chainId, rpcUrls: [rpcUrl], chainName, nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 } }],
          }),
        ['0x539', `http://127.0.0.1:${ANVIL_PORT}`, ANVIL_NETWORK],
      );
      const isNotification = (candidate: Page): boolean =>
        candidate.url().startsWith(`chrome-extension://${extensionId}/notification.html`);
      const dialog =
        context.pages().find(isNotification) ?? (await context.waitForEvent('page', { predicate: isNotification }));
      // "Add network", then "Switch network".
      await dialog.locator(CONFIRMATION_APPROVE).click();
      await dialog.locator(CONFIRMATION_APPROVE).click();
      expect(await added).toBeNull();
      expect(await page.evaluate(() => window.ethereum.request({ method: 'eth_chainId' }))).toBe('0x539');
    });

    await test12.step('switchNetwork shows the test networks and switches between networks', async () => {
      await metamask.switchNetwork('Sepolia', true);
      // The test networks are shown already: the toggle stays as it is.
      await metamask.switchNetwork('Sepolia', true);
      await expect(metamask.switchNetwork('No Such Network')).rejects.toThrow(
        'MetaMask has no network named No Such Network. Networks: Ethereum Mainnet',
      );
      await metamaskPage.keyboard.press('Escape');
      await metamask.switchNetwork(ANVIL_NETWORK);
      expect(await page.evaluate(() => window.ethereum.request({ method: 'eth_chainId' }))).toBe('0x539');
    });

    await test12.step('confirmSignature signs a personal message', async () => {
      const message = 'Sign in to the dapp';
      const signature = page.evaluate(
        ([text, account]) => window.ethereum.request({ method: 'personal_sign', params: [text, account] }),
        [message, ACCOUNT_12],
      );
      await metamask.confirmSignature();
      expect(verifyMessage(message, (await signature) as string)).toBe(ACCOUNT_12);
    });

    await test12.step('confirmSignature scrolls a long typed-data request and signs it', async () => {
      const domain = { name: 'Driver', version: '1', chainId: ANVIL_CHAIN_ID };
      // Long enough that MetaMask asks to scroll to the end before it enables Sign.
      const types = {
        Note: Array.from({ length: 30 }, (_, index) => ({ name: `line${index}`, type: 'string' })),
      };
      const value = Object.fromEntries(types.Note.map(({ name }) => [name, `${name} of the note to sign`]));
      const typedData = {
        domain,
        types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }], ...types },
        primaryType: 'Note',
        message: value,
      };
      const signature = page.evaluate(
        ([account, data]) => window.ethereum.request({ method: 'eth_signTypedData_v4', params: [account, data] }),
        [ACCOUNT_12, JSON.stringify(typedData)],
      );
      await metamask.confirmSignature();
      expect(verifyTypedData(domain, types, value, (await signature) as string)).toBe(ACCOUNT_12);
    });

    await test12.step('confirmTransaction sends the transaction to the chain', async () => {
      const provider = new JsonRpcProvider(`http://127.0.0.1:${ANVIL_PORT}`, ANVIL_CHAIN_ID, { staticNetwork: true });
      const before = await provider.getBalance(RECIPIENT);
      const hash = page.evaluate(
        ([from, to]) =>
          window.ethereum.request({ method: 'eth_sendTransaction', params: [{ from, to, value: '0xde0b6b3a7640000' }] }),
        [ACCOUNT_12, RECIPIENT],
      );
      await metamask.confirmTransaction();
      const receipt = await provider.waitForTransaction((await hash) as string, 1, 60_000);
      expect(receipt?.status).toBe(1);
      expect((await provider.getBalance(RECIPIENT)) - before).toBe(10n ** 18n);
    });

    await test12.step('switchNetwork selects a main network', async () => {
      await metamask.switchNetwork('Ethereum Mainnet');
      expect(extensionId).toMatch(/^[a-p]{32}$/);
    });

    await test12.step('a confirmation without a waiting request fails with the selector it looked for', async () => {
      await expect(metamask.confirmTransaction()).rejects.toThrow(
        'MetaMask shows no request window with [data-testid="page-container-footer-next"]',
      );
    });
  });
});

test24.describe('MetaMask driver with a 24-word wallet', () => {
  test24.describe.configure({ timeout: 240_000 });
  test24.use({ baseURL: dappUrl });

  test24('imports the wallet and opens the base URL', async ({ page, metamask }) => {
    expect(page.url()).toBe(dappUrl);
    const accounts = page.evaluate(() => window.ethereum.request({ method: 'eth_requestAccounts' }));
    await metamask.connectToDapp();
    expect(((await accounts) as string[]).map((a) => a.toLowerCase())).toEqual([ACCOUNT_24.toLowerCase()]);
  });
});
