import { expect, test, type Locator, type Page } from './visual/fixtures';
import {
  BITCOIN_ONLY,
  installDeskRoutes,
  installLoginRoutes,
  openDesk,
  registerThroughGuidance,
} from './helpers/passkey-wallet';
import {
  LIVE_FEE_SATS,
  WaystoneStandIn,
  destinationAddress,
  installSeededRandom,
  liveOutput,
  seedRandom,
  waystone,
  type StandInOptions,
} from './helpers/waystone';

// Baselines of /wallet/waystone (wallet-api's switch waystoneRegtest, never in production): the Settings entry, the
// experiment, the offline demo and the live regtest wallet, on a phone and, for the main states, on the desktop. Every
// state is listed in e2e/visual/passkey-catalog.json.
//
// The page runs the real published @dfx.swiss/wallet 1.2.0-beta.4 (with @dfx.swiss/waystone 0.2.0-beta.1): it makes its
// disposable keys, addresses, scripts, transactions and signatures itself. Its randomness is seeded
// (installSeededRandom), so it makes the same bytes on every runner. wallet-api is the stand-in of helpers/waystone.ts,
// which computes its answers from the device's key with the same library and checks every byte the device sends: each
// test expects no refused byte check where the device behaves, the address the page shows to be the one the stand-in
// recomputed from the device's public key, and a signed payment to pass the stand-in's signature check before its txid
// is listed.

test.describe.configure({ mode: 'parallel' });

const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 720 };

const WAYSTONE_CONFIG = { ...BITCOIN_ONLY, features: { ...BITCOIN_ONLY.features, waystoneRegtest: true } };

const DESTINATION = destinationAddress();

function liveSection(page: Page): Locator {
  return page.getByTestId('waystone-live');
}

function demoSection(page: Page): Locator {
  return page.getByRole('region', { name: 'Experimental offline demo (assumptions, not Waystone)' });
}

/** Opens the passkey wallet with wallet-api's switch waystoneRegtest on and the stand-in answering its routes. */
async function openWallet(page: Page, standIn: WaystoneStandIn, viewport = MOBILE): Promise<void> {
  await page.setViewportSize(viewport);
  await installSeededRandom(page);
  await openDesk(page, 'unlocked', true, { config: WAYSTONE_CONFIG });
  await standIn.install(page);
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
}

/** Settings, its Experiments entry, and /wallet/waystone; the randomness is seeded from here on. */
async function openWaystone(page: Page, standIn: WaystoneStandIn, viewport = MOBILE): Promise<void> {
  await openWallet(page, standIn, viewport);
  await seedRandom(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /Waystone experiment \(regtest\)/ }).click();
  await expect(page.getByRole('heading', { name: 'Waystone experiment (regtest)', level: 1 })).toBeVisible();
}

/** The page with the live wallet's address registered: the byte check of the registration held. */
async function openRegistered(page: Page, standIn: WaystoneStandIn, viewport = MOBILE): Promise<void> {
  await openWaystone(page, standIn, viewport);
  await expectRegistered(page, standIn);
}

async function expectRegistered(page: Page, standIn: WaystoneStandIn): Promise<void> {
  await expect(page.getByTestId('waystone-live-balance')).not.toHaveText('–');
  const registered = standIn.registered;
  expect(registered, 'the device registered its address').toBeDefined();
  expect(standIn.mismatches).toEqual([]);
  // The address the page shows is the one wallet-api's computation gives for the device's public key, and its
  // scriptPubKey is the one the address decodes to.
  await expect(page.getByTestId('waystone-live-address')).toHaveText(String(registered?.address));
  const decoded = waystone.decodeP2mrAddress(String(registered?.address));
  expect(decoded.network).toBe('regtest');
  expect(waystone.bytesToHex(waystone.p2mrScriptPubKey(decoded.merkleRoot))).toBe(
    waystone.bytesToHex(registered?.scriptPubKey ?? new Uint8Array()),
  );
  const again = liveOutput(String(registered?.keyType), waystone.hexToBytes(String(registered?.publicKey)));
  expect(waystone.bytesToHex(again.leafScript)).toBe(waystone.bytesToHex(registered?.leafScript ?? new Uint8Array()));
}

/** Sends `amount` sats to DESTINATION through the form; resolves once the page says the payment is queued. */
async function send(page: Page, standIn: WaystoneStandIn, amount: number): Promise<string> {
  const before = standIn.payments.length;
  await page.getByTestId('waystone-live-destination').fill(DESTINATION);
  await page.getByTestId('waystone-live-amount').fill(String(amount));
  await page.getByTestId('waystone-live-send').click();
  await expect(liveSection(page).getByText('The payment is queued.')).toBeVisible();
  expect(standIn.mismatches).toEqual([]);
  expect(standIn.payments.length).toBe(before + 1);
  return standIn.payments[0].txid;
}

/** Waits for the next account read after a change of the stand-in (the page reads it every 5 seconds). */
async function waitForStatus(page: Page, txid: string, status: string): Promise<void> {
  await expect(page.locator(`[data-testid="waystone-live-payment"][data-status="${status}"]`)).toContainText(txid, {
    timeout: 15000,
  });
}

/**
 * Grows the viewport to the height of the content, at the same width, so a screenshot shows the whole state. The
 * wallet scrolls inside an inner container, and Chromium paints only its visible part: an element or full-page
 * screenshot taller than the viewport would show blank space and cut the state off (visual-update run 50289128343).
 */
async function fitViewport(page: Page): Promise<void> {
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error('the viewport is missing');
  const hidden = await page.evaluate(() =>
    Array.from(document.querySelectorAll('*')).reduce((most, node) => {
      if (!(node instanceof HTMLElement)) return most;
      const overflow = getComputedStyle(node).overflowY;
      const scrolls = overflow === 'auto' || overflow === 'scroll';
      return scrolls ? Math.max(most, node.scrollHeight - node.clientHeight) : most;
    }, 0),
  );
  const height = viewport.height + hidden;
  if (height > 5000) throw new Error(`the state is ${height}px high, more than a screenshot should show`);
  if (hidden > 0) await page.setViewportSize({ width: viewport.width, height });
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    document.querySelectorAll('*').forEach((node) => {
      if (node instanceof HTMLElement) node.scrollTop = 0;
    });
  });
  // Nothing scrolls any more: the whole state is inside the viewport.
  expect(
    await page.evaluate(() =>
      Array.from(document.querySelectorAll('*')).some((node) => {
        if (!(node instanceof HTMLElement)) return false;
        const overflow = getComputedStyle(node).overflowY;
        return (overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight + 1;
      }),
    ),
    'a container still scrolls after the viewport grew',
  ).toBe(false);
}

async function liveShot(page: Page, name: string): Promise<void> {
  await fitViewport(page);
  await expect(liveSection(page)).toHaveScreenshot(name);
}

async function pageShot(page: Page, name: string): Promise<void> {
  await fitViewport(page);
  await expect(page).toHaveScreenshot(name, { fullPage: true });
}

test.describe('Waystone entry and page', () => {
  test('shows the Experiments entry in the settings', async ({ page }) => {
    await openWallet(page, new WaystoneStandIn());
    await page.getByRole('button', { name: 'Settings' }).click();
    const sheet = page.getByRole('dialog', { name: 'Settings' });
    const entry = sheet.getByRole('button', { name: /Waystone experiment \(regtest\)/ });
    await entry.scrollIntoViewIfNeeded();
    await expect(sheet.getByRole('heading', { name: 'Experiments' })).toBeVisible();
    await expect(sheet).toHaveScreenshot('waystone-settings-entry.png');
  });

  test('shows the page before the wallet is open', async ({ page }) => {
    const standIn = new WaystoneStandIn();
    await page.setViewportSize(MOBILE);
    await installLoginRoutes(page);
    await installDeskRoutes(page, { config: WAYSTONE_CONFIG });
    await standIn.install(page);
    await page.goto('/wallet/waystone?lang=en');
    await expect(page.getByText('Open your wallet first to run the experiment.')).toBeVisible();
    await expect(liveSection(page).getByText('Open your wallet first to use the live regtest wallet.')).toBeVisible();
    await pageShot(page, 'waystone-closed.png');
    await liveShot(page, 'waystone-live-closed.png');
  });

  for (const [name, viewport] of [
    ['waystone-limits', MOBILE],
    ['waystone-limits-desktop', DESKTOP],
  ] as const) {
    test(`shows the limits, the demo and the live wallet with the wallet open (${name})`, async ({ page }) => {
      const standIn = new WaystoneStandIn();
      await openRegistered(page, standIn, viewport);
      await expect(page.getByRole('button', { name: 'Run the experiment' })).toBeEnabled();
      await pageShot(page, `${name}.png`);
    });
  }
});

test.describe('Waystone experiment', () => {
  test('shows the experiment while it runs', async ({ page }) => {
    const standIn = new WaystoneStandIn({ hold: { experiment: ['prepare'] } });
    await openRegistered(page, standIn);
    await page.getByRole('button', { name: 'Run the experiment' }).click();
    await expect(page.getByText('The experiment is running.')).toBeVisible();
    await pageShot(page, 'waystone-running.png');
  });

  for (const [name, viewport] of [
    ['waystone-report', MOBILE],
    ['waystone-report-desktop', DESKTOP],
  ] as const) {
    test(`shows the report of a run whose checks held (${name})`, async ({ page }) => {
      const standIn = new WaystoneStandIn();
      await openRegistered(page, standIn, viewport);
      await page.getByRole('button', { name: 'Run the experiment' }).click();
      await expect(
        page.getByText('A tampered signature was rejected by this device and by the DFX server.'),
      ).toBeVisible();
      // The device accepted wallet-api's prepare only because it was byte for byte its own computation; the report
      // shows the address the stand-in computed for the device's key.
      expect(standIn.mismatches).toEqual([]);
      await expect(page.getByText(String(standIn.experimentAddress), { exact: true })).toBeVisible();
      await pageShot(page, `${name}.png`);
    });
  }

  test('shows a run whose server accepted the tampered signature', async ({ page }) => {
    const standIn = new WaystoneStandIn({ verifyAcceptsAll: true });
    await openRegistered(page, standIn);
    await page.getByRole('button', { name: 'Run the experiment' }).click();
    await expect(page.getByText('The DFX server accepted a tampered signature.')).toBeVisible();
    await pageShot(page, 'waystone-report-failed-checks.png');
  });

  for (const [name, options, text] of [
    [
      'waystone-error-regtest-unavailable',
      { refuse: { experiment: { prepare: { status: 403, code: 'WaystoneRegtestUnavailable' } } } },
      'regtest',
    ],
    [
      'waystone-error-feature-disabled',
      { refuse: { experiment: { prepare: { status: 403, code: 'WalletFeatureDisabled' } } } },
      'switched off',
    ],
    ['waystone-error-prepare-mismatch', { tamperExperiment: true }, 'did not match'],
    [
      'waystone-error-request-failed',
      { refuse: { experiment: { prepare: { status: 500, code: 'InternalError' } } } },
      'request to the DFX server failed',
    ],
  ] as [string, StandInOptions, string][]) {
    test(`shows the run's refusal (${name})`, async ({ page }) => {
      const standIn = new WaystoneStandIn(options);
      await openRegistered(page, standIn);
      await page.getByRole('button', { name: 'Run the experiment' }).click();
      await expect(
        page
          .getByRole('alert')
          .filter({ hasText: new RegExp(text) })
          .first(),
      ).toBeVisible();
      await pageShot(page, `${name}.png`);
    });
  }
});

test.describe('Waystone offline demo', () => {
  test('shows the demo before a run', async ({ page }) => {
    await openRegistered(page, new WaystoneStandIn());
    await expect(demoSection(page).getByRole('button', { name: 'Run the offline demo' })).toBeVisible();
    await fitViewport(page);
    await expect(demoSection(page)).toHaveScreenshot('waystone-demo-idle.png');
  });

  for (const [name, label] of [
    ['waystone-demo-report-secp521r1', 'secp521r1 only'],
    ['waystone-demo-report-hybrid', 'Hybrid: secp256k1 and secp521r1'],
  ] as const) {
    test(`shows the demo's report (${name})`, async ({ page }) => {
      await openRegistered(page, new WaystoneStandIn());
      const demo = demoSection(page);
      await demo.getByRole('radio', { name: label }).check();
      await demo.getByRole('button', { name: 'Run the offline demo' }).click();
      await expect(demo.getByText('The demo verified its own signature.')).toBeVisible();
      await fitViewport(page);
      await expect(demo).toHaveScreenshot(`${name}.png`);
    });
  }
});

test.describe('Waystone live regtest wallet', () => {
  test('shows the section while the address is registered', async ({ page }) => {
    await openWaystone(page, new WaystoneStandIn({ hold: { live: ['address'] } }));
    await expect(page.getByTestId('waystone-live-address')).toHaveText('Registering the test address …');
    await liveShot(page, 'waystone-live-registering.png');
  });

  test('shows that the address could not be registered, with Try again', async ({ page }) => {
    await openWaystone(
      page,
      new WaystoneStandIn({ refuse: { live: { address: { status: 500, code: 'InternalError' } } } }),
    );
    await expect(liveSection(page).getByTestId('waystone-live-retry')).toBeVisible();
    await liveShot(page, 'waystone-live-address-error.png');
  });

  for (const [name, viewport] of [
    ['waystone-live-account', MOBILE],
    ['waystone-live-account-desktop', DESKTOP],
  ] as const) {
    test(`shows the isolated account with confirmed, rejected and queued payments (${name})`, async ({ page }) => {
      const standIn = new WaystoneStandIn({ coins: [150_000, 120_000, 90_000] });
      await openRegistered(page, standIn, viewport);
      const confirmed = await send(page, standIn, 20_000);
      const rejected = await send(page, standIn, 30_000);
      standIn.confirm(confirmed);
      standIn.reject(rejected, 'bad-txns-inputs-missingorspent');
      const queued = await send(page, standIn, 40_000);
      await waitForStatus(page, confirmed, 'confirmed');
      await waitForStatus(page, rejected, 'rejected');
      await waitForStatus(page, queued, 'queued');
      // Three payments, each signed by the device and checked by the stand-in, one input each.
      expect(standIn.verifiedInputs).toBe(3);
      const row = page.locator(`[data-testid="waystone-live-payment"][data-status="confirmed"]`);
      await expect(row.getByTestId('waystone-live-payment-tx-link')).toHaveAttribute(
        'href',
        `http://127.0.0.1:3002/tx/${confirmed}`,
      );
      await expect(page.getByTestId('waystone-live-faucet')).toBeEnabled();
      await liveShot(page, `${name}.png`);
    });
  }

  test('shows an account without an explorer: no links', async ({ page }) => {
    await openRegistered(page, new WaystoneStandIn({ explorerUrl: null }));
    await expect(liveSection(page).getByTestId('waystone-live-faucet-request')).toBeVisible();
    await expect(liveSection(page).getByRole('link')).toHaveCount(0);
    await liveShot(page, 'waystone-live-account-no-explorer.png');
  });

  for (const [name, viewport] of [
    ['waystone-live-shared', MOBILE],
    ['waystone-live-shared-desktop', DESKTOP],
  ] as const) {
    test(`shows the shared mode: no faucet, the operator note, a payment confirmed on waystone.info (${name})`, async ({
      page,
    }) => {
      const standIn = new WaystoneStandIn({ mode: 'shared' });
      await openRegistered(page, standIn, viewport);
      await expect(page.getByTestId('waystone-live-faucet')).toHaveCount(0);
      await expect(page.getByTestId('waystone-live-faucet-operator')).toHaveText(
        'Test coins on the shared Waystone network come only from the operator.',
      );
      const txid = await send(page, standIn, 25_000);
      standIn.confirm(txid);
      await waitForStatus(page, txid, 'confirmed');
      expect(standIn.verifiedInputs).toBe(1);
      const row = page.locator(`[data-testid="waystone-live-payment"][data-status="confirmed"]`);
      await expect(row.getByTestId('waystone-live-payment-tx-link')).toHaveAttribute(
        'href',
        `https://waystone.info/tx/${txid}`,
      );
      await liveShot(page, `${name}.png`);
    });
  }

  test('shows no faucet without a known mode, with the general note', async ({ page }) => {
    await openRegistered(page, new WaystoneStandIn({ mode: null }));
    await expect(page.getByTestId('waystone-live-faucet')).toHaveCount(0);
    await expect(page.getByTestId('waystone-live-faucet-none')).toHaveText('The faucet is not available here.');
    await liveShot(page, 'waystone-live-faucet-none.png');
  });

  test('shows that the node cannot be reached, with Try again', async ({ page }) => {
    await openRegistered(page, new WaystoneStandIn({ node: 'unavailable' }));
    await expect(page.getByTestId('waystone-live-node-unavailable')).toBeVisible();
    await liveShot(page, 'waystone-live-node-unavailable.png');
  });

  test('shows a queued faucet request', async ({ page }) => {
    await openRegistered(page, new WaystoneStandIn());
    await page.getByTestId('waystone-live-faucet').click();
    await expect(liveSection(page).getByText('The faucet payment is queued.')).toBeVisible();
    await expect(page.locator('[data-testid="waystone-live-faucet-request"][data-status="queued"]')).toBeVisible();
    await liveShot(page, 'waystone-live-faucet-queued.png');
  });

  test('shows the faucet limit and the time of the next payment', async ({ page }) => {
    await openRegistered(page, new WaystoneStandIn({ faucetRemaining: 0, faucetNextAt: '2026-12-18T12:00:00.000Z' }));
    await expect(page.getByTestId('waystone-live-faucet')).toBeDisabled();
    await expect(page.getByTestId('waystone-live-faucet-remaining')).toContainText('Next faucet payment possible from');
    await liveShot(page, 'waystone-live-faucet-exhausted.png');
  });

  test('stops for a refusal no retry changes, keeps the account and disables everything', async ({ page }) => {
    await openRegistered(
      page,
      new WaystoneStandIn({ refuse: { live: { faucet: { status: 403, code: 'WalletFeatureDisabled' } } } }),
    );
    await page.getByTestId('waystone-live-faucet').click();
    await expect(page.getByTestId('waystone-live-error')).toBeVisible();
    await expect(page.getByTestId('waystone-live-send')).toBeDisabled();
    // The key types are a fieldset, which Playwright does not judge itself: the fieldset is disabled, and so is each of
    // its radio buttons.
    const keyTypes = page.getByTestId('waystone-live-key-type');
    await expect(keyTypes).toHaveAttribute('disabled', '');
    await expect(keyTypes.getByRole('radio')).toHaveCount(2);
    for (const radio of await keyTypes.getByRole('radio').all()) {
      await expect(radio).toBeDisabled();
    }
    await liveShot(page, 'waystone-live-stopped.png');
  });

  test('marks a refused amount and describes it', async ({ page }) => {
    await openRegistered(page, new WaystoneStandIn());
    await page.getByTestId('waystone-live-destination').fill(DESTINATION);
    await page.getByTestId('waystone-live-amount').fill('999');
    await page.getByTestId('waystone-live-send').click();
    await expect(page.getByTestId('waystone-live-amount')).toHaveAttribute('aria-invalid', 'true');
    await liveShot(page, 'waystone-live-send-invalid-field.png');
  });

  test('shows a payment that was sent: queued, form cleared', async ({ page }) => {
    const standIn = new WaystoneStandIn();
    await openRegistered(page, standIn);
    const txid = await send(page, standIn, 50_000);
    expect(standIn.verifiedInputs).toBe(1);
    await waitForStatus(page, txid, 'queued');
    await expect(page.getByTestId('waystone-live-destination')).toHaveValue('');
    // The balance falls by the spent coin; the change of a queued payment is no coin yet.
    await expect(page.getByTestId('waystone-live-balance')).toHaveText('0 sats');
    await liveShot(page, 'waystone-live-send-queued.png');
  });

  // Each refusal, produced as wallet-api or the package produces it, in the screen's sentence.
  const refusals: [string, StandInOptions, (page: Page, standIn: WaystoneStandIn) => Promise<void>][] = [
    [
      'waystone-feature-disabled',
      { refuse: { live: { account: { status: 403, code: 'WalletFeatureDisabled' } } } },
      noAction,
    ],
    [
      'waystone-regtest-unavailable',
      { refuse: { live: { account: { status: 403, code: 'WaystoneRegtestUnavailable' } } } },
      noAction,
    ],
    [
      'waystone-faucet-limited',
      { refuse: { live: { faucet: { status: 429, code: 'WaystoneFaucetLimited', retryAfter: 90 } } } },
      clickFaucet,
    ],
    [
      'waystone-live-no-address',
      { refuse: { live: { faucet: { status: 409, code: 'WaystoneAddressMissing' } } } },
      clickFaucet,
    ],
    // The form refuses an address that is no regtest P2MR address before anything is sent.
    [
      'waystone-live-destination-invalid',
      {},
      (page) => sendRaw(page, 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080', '5000'),
    ],
    // wallet-api's bound: more than 21 million BTC.
    ['waystone-live-amount-invalid', {}, (page) => sendRaw(page, DESTINATION, '2100000000000001')],
    ['waystone-live-insufficient-funds', {}, (page) => sendRaw(page, DESTINATION, '500000')],
    // The first prepare is refused by the device (tampered), its coin stays locked: the second finds it locked.
    [
      'waystone-live-utxo-locked',
      { tamperPrepareOnce: true },
      async (page) => {
        await sendRaw(page, DESTINATION, '5000');
        await expect(page.getByTestId('waystone-live-error')).toBeVisible();
        await sendRaw(page, DESTINATION, '5000');
      },
    ],
    [
      'waystone-live-prepare-expired',
      { refuse: { live: { submit: { status: 410, code: 'WaystonePrepareExpired' } } } },
      sendValid,
    ],
    [
      'waystone-live-prepare-used',
      { refuse: { live: { submit: { status: 409, code: 'WaystonePrepareUsed' } } } },
      sendValid,
    ],
    [
      'waystone-live-submit-refused',
      { refuse: { live: { submit: { status: 400, code: 'WaystoneTransactionMismatch' } } } },
      sendValid,
    ],
    ['waystone-live-prepare-mismatch', { tamperPrepareOnce: true }, sendValid],
    ['waystone-request-failed', { refuse: { live: { submit: { status: 500, code: 'InternalError' } } } }, sendValid],
  ];

  for (const [code, options, act] of refusals) {
    test(`shows the refusal ${code}`, async ({ page }) => {
      const standIn = new WaystoneStandIn(options);
      if (act === noAction) await openWaystone(page, standIn);
      else await openRegistered(page, standIn);
      await act(page, standIn);
      await expect(page.getByTestId('waystone-live-error')).toBeVisible();
      await liveShot(page, `waystone-live-error-${code}.png`);
    });
  }

  test('shows the refusal waystone-live-address-mismatch', async ({ page }) => {
    const standIn = new WaystoneStandIn({
      refuse: { live: { address: { status: 400, code: 'WaystoneAddressMismatch' } } },
    });
    await openWaystone(page, standIn);
    await expect(page.getByTestId('waystone-live-error')).toBeVisible();
    await liveShot(page, 'waystone-live-error-waystone-live-address-mismatch.png');
  });
});

async function noAction(): Promise<void> {
  // The refusal comes with the first account read.
}

async function clickFaucet(page: Page): Promise<void> {
  await page.getByTestId('waystone-live-faucet').click();
}

async function sendRaw(page: Page, destination: string, amount: string): Promise<void> {
  await page.getByTestId('waystone-live-destination').fill(destination);
  await page.getByTestId('waystone-live-amount').fill(amount);
  await page.getByTestId('waystone-live-send').click();
}

async function sendValid(page: Page): Promise<void> {
  await sendRaw(page, DESTINATION, String(5000 + LIVE_FEE_SATS));
}
