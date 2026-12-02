import { expect, test } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';

const REFERENCE_SLUGS = [
  '1024-850-CHF-light-de-filled-volume.png',
  '1440-1000-CHF-dark-en-filled-transactions.png',
  '1440-1000-CHF-light-de-empty-volume.png',
  '1440-1000-CHF-light-de-filled-volume.png',
  '1440-1000-USD-light-de-filled-volume.png',
  '1920-1080-CHF-light-de-filled-volume.png',
  '320-720-CHF-light-de-filled-volume.png',
  '320-720-CHF-light-it-filled-volume.png',
  '360-800-CHF-light-de-filled-volume.png',
  '390-844-CHF-light-de-error-volume.png',
  '390-844-CHF-light-de-filled-volume.png',
  '390-844-CHF-light-de-suppressed-volume.png',
  '390-844-CHF-light-fr-filled-volume.png',
  '390-844-EUR-light-de-filled-volume.png',
  '580-900-CHF-light-de-filled-volume.png',
  '581-900-CHF-light-de-filled-volume.png',
  '760-900-CHF-light-de-filled-volume.png',
  '761-900-CHF-light-de-filled-volume.png',
] as const;

const root = resolve(__dirname, '..');
const referenceDir = resolve(root, process.env.PARTNER_DASHBOARD_VISUAL_REFERENCE_DIR ?? '.visual-reference');
const regenerate = process.env.PARTNER_DASHBOARD_VISUAL_REGENERATE === '1';
const outputDirValue = process.env.PARTNER_DASHBOARD_VISUAL_OUTPUT_DIR;
const outputDir = outputDirValue ? resolve(root, outputDirValue) : undefined;
const GEOMETRY_TEST_IDS = new Set([
  'partner-dashboard-root',
  'partner-header',
  'partner-title',
  'currency-switcher',
  'currency-status',
  'lang-de',
  'lang-en',
  'lang-fr',
  'lang-it',
  'theme-light',
  'theme-dark',
  'kpi-grid',
  'kpi-secondary-grid',
  'kpi-volume',
  'kpi-transactions',
  'kpi-active-users',
  'kpi-avg',
  'kpi-new-users',
  'partner-metric-chart',
  'bars-assets',
  'bars-fiat',
  'bars-blockchains',
  'bars-payment-methods',
  'referral-block',
  'referral-volume',
  'referral-earned',
  'referral-paid',
  'referral-open',
  'dashboard-error',
]);

if (regenerate && !outputDir) {
  throw new Error('PARTNER_DASHBOARD_VISUAL_OUTPUT_DIR is required when regeneration is enabled');
}
if (outputDir) {
  const relativeToReference = relative(referenceDir, outputDir);
  if (outputDir === referenceDir || (!relativeToReference.startsWith(`..${sep}`) && relativeToReference !== '..')) {
    throw new Error('Generated screenshots must be written outside the immutable reference directory');
  }
}

interface Case {
  width: number;
  height: number;
  currency: 'CHF' | 'EUR' | 'USD';
  theme: 'light' | 'dark';
  language: 'de' | 'en' | 'fr' | 'it';
  scenario: 'filled' | 'empty' | 'suppressed' | 'error';
  metric: 'volume' | 'transactions';
}

interface GeometryItem {
  box: [number, number, number, number];
  text: string;
}

interface GeometryReference {
  width: number;
  height: number;
  overflow: boolean;
  items: Record<string, GeometryItem>;
}

function parseSlug(slug: string): Case {
  const match = /^(\d+)-(\d+)-(CHF|EUR|USD)-(light|dark)-(de|en|fr|it)-(filled|empty|suppressed|error)-(volume|transactions)\.png$/.exec(
    slug,
  );
  if (!match) throw new Error(`Invalid partner dashboard reference slug: ${slug}`);
  return {
    width: Number(match[1]),
    height: Number(match[2]),
    currency: match[3] as Case['currency'],
    theme: match[4] as Case['theme'],
    language: match[5] as Case['language'],
    scenario: match[6] as Case['scenario'],
    metric: match[7] as Case['metric'],
  };
}

function geometryReference(slug: string): GeometryReference {
  const path = join(referenceDir, slug.replace(/\.png$/, '.json'));
  if (!existsSync(path)) throw new Error(`Missing geometry reference: ${path}`);
  return JSON.parse(readFileSync(path, 'utf8')) as GeometryReference;
}

for (const slug of REFERENCE_SLUGS) {
  test(slug, async ({ page }) => {
    const visualCase = parseSlug(slug);
    const pngPath = join(referenceDir, slug);
    if (!existsSync(pngPath)) throw new Error(`Missing immutable visual reference: ${pngPath}`);

    await page.setViewportSize({ width: visualCase.width, height: visualCase.height });
    await page.clock.setFixedTime(new Date('2026-12-02T11:00:00.000Z'));
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: visualCase.theme });
    await page.goto(`/?scenario=${visualCase.scenario}&language=${visualCase.language}`);

    const dashboard = page.getByTestId('partner-dashboard-root');
    await expect(dashboard).toBeVisible();

    if (visualCase.theme === 'dark') await page.getByTestId('theme-dark').click();
    if (visualCase.currency !== 'CHF') {
      await page
        .getByTestId('currency-switcher')
        .getByRole('button', { name: visualCase.currency, exact: true })
        .click();
    }
    if (visualCase.metric === 'transactions') {
      await page.getByTestId('partner-metric-chart').getByRole('tab').nth(1).click();
    }

    if (visualCase.scenario === 'error') {
      await expect(page.getByTestId('dashboard-error')).toBeVisible();
    } else {
      await expect(page.getByTestId('kpi-volume')).toBeVisible();
    }
    await page.evaluate(async () => {
      await document.fonts.ready;
    });

    const expectedGeometry = geometryReference(slug);
    expectedGeometry.items = Object.fromEntries(
      Object.entries(expectedGeometry.items).filter(([key]) => GEOMETRY_TEST_IDS.has(key)),
    );
    const actualGeometry = await page.evaluate((expectedKeys) => {
      const items = Object.fromEntries(
        expectedKeys.map((key) => {
          const matches = [...document.querySelectorAll<HTMLElement>(`[data-testid="${CSS.escape(key)}"]`)];
          const element = matches.at(-1);
          if (!element) throw new Error(`Missing geometry element: ${key}`);
          const rect = element.getBoundingClientRect();
          return [
            key,
            {
              box: [rect.x, rect.y, rect.width, rect.height],
              text: element.innerText.trim(),
            },
          ];
        }),
      );
      return {
        width: window.innerWidth,
        height: window.innerHeight,
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        items,
      };
    }, Object.keys(expectedGeometry.items));

    expect(actualGeometry).toEqual(expectedGeometry);

    if (regenerate && outputDir) {
      await mkdir(outputDir, { recursive: true });
      await writeFile(join(outputDir, basename(slug)), await page.screenshot({ animations: 'disabled', caret: 'hide' }));
    }

    await expect(page).toHaveScreenshot(slug, {
      animations: 'disabled',
      caret: 'hide',
      maxDiffPixels: 0,
      threshold: 0,
    });
  });
}
