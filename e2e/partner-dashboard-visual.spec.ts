import { expect, test, type Locator, type Page } from '@playwright/test';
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
const sectionReferenceDir = join(referenceDir, 'sections');
const screenshotOptions = { animations: 'disabled', caret: 'hide', fullPage: true } as const;
const elementScreenshotOptions = { animations: 'disabled', caret: 'hide' } as const;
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

interface PngComparison {
  actual: { height: number; width: number };
  expected: { height: number; width: number };
  firstDifferentPixel: number | null;
  differentPixels: number;
}

interface SectionCapture {
  locator: Locator;
  name: 'breakdown' | 'referral';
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

async function loadFonts(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.fonts].map((face) => face.load()));
    await document.fonts.ready;
  });
}

async function stableFullPageScreenshot(page: Page): Promise<Buffer> {
  let previous: Buffer | undefined;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const current = await page.screenshot(screenshotOptions);
    if (previous?.equals(current)) return current;
    previous = current;
    await page.waitForTimeout(100);
  }

  throw new Error('Partner dashboard screenshot did not stabilize after five captures');
}

async function compareDecodedPngs(
  page: Page,
  actual: Buffer,
  expected: Buffer,
): Promise<PngComparison> {
  return page.evaluate(
    async ({ actualBase64, expectedBase64 }) => {
      const decode = async (base64: string) => {
        const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Unable to create PNG comparison canvas');
        context.drawImage(bitmap, 0, 0);
        const rgba = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
        bitmap.close();
        return { height: canvas.height, pixels: new Uint32Array(rgba.buffer), width: canvas.width };
      };

      const [actualImage, expectedImage] = await Promise.all([decode(actualBase64), decode(expectedBase64)]);
      let firstDifferentPixel: number | null = null;
      let differentPixels = 0;
      const commonLength = Math.min(actualImage.pixels.length, expectedImage.pixels.length);

      for (let index = 0; index < commonLength; index += 1) {
        if (actualImage.pixels[index] === expectedImage.pixels[index]) continue;
        firstDifferentPixel ??= index;
        differentPixels += 1;
      }
      differentPixels += Math.abs(actualImage.pixels.length - expectedImage.pixels.length);

      return {
        actual: { height: actualImage.height, width: actualImage.width },
        expected: { height: expectedImage.height, width: expectedImage.width },
        firstDifferentPixel,
        differentPixels,
      };
    },
    { actualBase64: actual.toString('base64'), expectedBase64: expected.toString('base64') },
  );
}

async function captureSections(page: Page, slug: string, visualCase: Case): Promise<void> {
  if (visualCase.scenario === 'error') return;

  const stem = slug.replace(/\.png$/, '');
  const captures: SectionCapture[] = [
    { name: 'breakdown', locator: page.locator('.partner-breakdown-grid') },
    { name: 'referral', locator: page.getByTestId('referral-block') },
  ];
  const sectionOutputDir = outputDir ? join(outputDir, 'sections') : undefined;

  if (sectionOutputDir) await mkdir(sectionOutputDir, { recursive: true });

  for (const capture of captures) {
    const fileName = `${stem}-${capture.name}.png`;
    const actual = await capture.locator.screenshot(elementScreenshotOptions);

    if (sectionOutputDir) await writeFile(join(sectionOutputDir, fileName), actual);
    if (!existsSync(sectionReferenceDir)) continue;

    const referencePath = join(sectionReferenceDir, fileName);
    if (!existsSync(referencePath)) throw new Error(`Missing immutable section reference: ${referencePath}`);
    const comparison = await compareDecodedPngs(page, actual, readFileSync(referencePath));

    expect.soft(comparison, `${capture.name} section ${slug}`).toEqual({
      actual: comparison.expected,
      expected: comparison.expected,
      firstDifferentPixel: null,
      differentPixels: 0,
    });
  }
}

for (const slug of REFERENCE_SLUGS) {
  test(slug, async ({ page }) => {
    const visualCase = parseSlug(slug);
    const pngPath = join(referenceDir, slug);
    if (!existsSync(pngPath)) throw new Error(`Missing immutable visual reference: ${pngPath}`);

    await page.setViewportSize({ width: visualCase.width, height: visualCase.height });
    await page.clock.setFixedTime(new Date('2026-12-02T11:00:00.000Z'));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`/?scenario=${visualCase.scenario}&language=${visualCase.language}`);

    const dashboard = page.getByTestId('partner-dashboard-root');
    await dashboard.waitFor({ state: 'visible' });

    await page.getByTestId(`theme-${visualCase.theme}`).click();
    if (visualCase.currency !== 'CHF') {
      await page
        .getByTestId('currency-switcher')
        .getByRole('button', { name: visualCase.currency, exact: true })
        .click();
    }
    if (visualCase.scenario === 'error') {
      await page.getByTestId('dashboard-error').waitFor({ state: 'visible' });
    } else {
      await page.getByTestId('referral-block').waitFor({ state: 'visible' });
      await page.waitForFunction(() =>
        document.querySelector<HTMLElement>('[data-testid="currency-status"]')?.innerText.includes('2026'),
      );

      await loadFonts(page);
      const chartTabs = page.getByTestId('partner-metric-chart').getByRole('tab');
      await chartTabs.nth(1).click();
      await page.waitForTimeout(300);
      if (visualCase.metric === 'volume') {
        await chartTabs.nth(0).click();
        await page.waitForTimeout(300);
      }
    }

    await loadFonts(page);
    await page.mouse.move(0, 0);
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      window.scrollTo(0, 0);
      document.querySelector<HTMLElement>('[data-testid="partner-preview-scroll"]')?.scrollTo(0, 0);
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
              text: element.innerText,
            },
          ];
        }),
      );
      return {
        width: window.innerWidth,
        height: document.documentElement.scrollHeight,
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        items,
      };
    }, Object.keys(expectedGeometry.items));

    const actualPng = await stableFullPageScreenshot(page);

    if (regenerate && outputDir) {
      await mkdir(outputDir, { recursive: true });
      await Promise.all([
        writeFile(join(outputDir, basename(slug)), actualPng),
        writeFile(
          join(outputDir, basename(slug).replace(/\.png$/, '.json')),
          `${JSON.stringify(actualGeometry, null, 2)}\n`,
        ),
      ]);
    }

    expect.soft(actualGeometry).toEqual(expectedGeometry);
    expect.soft(await compareDecodedPngs(page, actualPng, readFileSync(pngPath))).toEqual({
      actual: { height: expectedGeometry.height, width: expectedGeometry.width },
      expected: { height: expectedGeometry.height, width: expectedGeometry.width },
      firstDifferentPixel: null,
      differentPixels: 0,
    });
    await captureSections(page, slug, visualCase);
  });
}
