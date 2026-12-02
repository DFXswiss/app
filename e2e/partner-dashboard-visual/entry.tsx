import { createRoot } from 'react-dom/client';
import { PartnerDashboard } from '../../src/partner-wallets/partner-dashboard';
import type { Language } from '../../src/partner-wallets/types';
import { createFixtureProvider, isScenario } from './fixture';
import type { FixtureResponses, PeriodInputs } from './fixture';
import './preview.css';

function language(value: string | null): Language {
  return value === 'en' || value === 'fr' || value === 'it' ? value : 'de';
}

async function main(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const scenarioParam = params.get('scenario');
  if (!isScenario(scenarioParam)) throw new Error('Unknown or missing visual scenario');

  const [fixtureResponse, periodResponse] = await Promise.all(
    ['/fixture-responses.json', '/period-inputs.json'].map((path) =>
      fetch(path, { cache: 'no-store', credentials: 'omit' }),
    ),
  );
  if (!fixtureResponse.ok) throw new Error(`Unable to load fixture responses: HTTP ${fixtureResponse.status}`);
  if (!periodResponse.ok) throw new Error(`Unable to load period inputs: HTTP ${periodResponse.status}`);
  const fixtures = (await fixtureResponse.json()) as FixtureResponses;
  const periodInputs = (await periodResponse.json()) as PeriodInputs;
  const provider = createFixtureProvider(fixtures, periodInputs, scenarioParam);

  document.documentElement.lang = language(params.get('language'));
  const mount = document.getElementById('partner-dashboard-preview');
  if (!mount) throw new Error('Preview mount is missing');

  createRoot(mount).render(
    <>
      <header className="partner-preview-chrome" data-testid="partner-preview-chrome">
        <img src="/logo.svg" width="74" height="23" alt="DFX" />
        <span className="partner-preview-menu" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" focusable="false">
            <path d="M3 18h18v-2H3v2Zm0-5h18v-2H3v2Zm0-7v2h18V6H3Z" />
          </svg>
        </span>
      </header>
      <div className="partner-preview-scroll" data-testid="partner-preview-scroll">
        <div className="partner-preview-content">
          <div className="partner-preview-column">
            <PartnerDashboard
              load={provider.load}
              getRate={provider.getRate}
              initialLanguage={language(params.get('language'))}
              previewLabel="Lokale Demo"
            />
          </div>
        </div>
      </div>
    </>,
  );
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  document.body.textContent = `Partner dashboard preview failed: ${message}`;
  document.body.dataset.previewBootstrapError = message;
});
