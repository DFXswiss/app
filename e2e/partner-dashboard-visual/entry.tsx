import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import { setupLanguages } from '../../src/translations';
import { PartnerDashboardController } from '../../src/partner-wallets/partner-dashboard-controller';
import { PartnerDashboard } from '../../src/partner-wallets/partner-dashboard';
import type { Language } from '../../src/partner-wallets/types';
import { createFixtureProvider, createSignInFixture, isScenario, isSignInState, type FixtureData } from './fixture';
import './preview.css';

setupLanguages();

function language(value: string | null): Language {
  return value === 'en' || value === 'fr' || value === 'it' ? value : 'de';
}

function pendingUntilAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(new DOMException('The operation was aborted.', 'AbortError'));
    else
      signal.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')), {
        once: true,
      });
  });
}

async function main(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const view = params.get('view') ?? 'dashboard';
  if (view !== 'dashboard' && view !== 'sign-in') throw new Error('Unknown visual view');

  const response = await fetch('/fixture-responses.json', { cache: 'no-store', credentials: 'omit' });
  if (!response.ok) throw new Error(`Unable to load fixture responses: HTTP ${response.status}`);
  const fixtureData = (await response.json()) as FixtureData;

  document.documentElement.lang = language(params.get('language'));
  const mount = document.getElementById('partner-dashboard-preview');
  if (!mount) throw new Error('Preview mount is missing');

  let content: JSX.Element;
  if (view === 'sign-in') {
    const state = params.get('state');
    if (!isSignInState(state)) throw new Error('Unknown or missing sign-in state');
    const fixture = createSignInFixture(fixtureData, state);
    content = (
      <PartnerDashboardController
        language={language(params.get('language'))}
        getCompanyChallenge={fixture.getCompanyChallenge}
        getPayments={fixture.getPayments}
        signInCompany={fixture.signInCompany}
        wallet={fixture.wallet}
      />
    );
  } else {
    const scenarioParam = params.get('scenario');
    if (!isScenario(scenarioParam)) throw new Error('Unknown or missing visual scenario');
    const provider = createFixtureProvider(fixtureData, scenarioParam);
    const presentation = params.get('presentation');
    const loadPayments: typeof provider.loadPayments = async (period, signal) => {
      if (presentation === 'loading') return pendingUntilAbort(signal);
      const result = await provider.loadPayments(period, signal);
      return presentation === 'no-data' ? { ...result, payments: [] } : result;
    };
    content = (
      <PartnerDashboard
        loadPayments={loadPayments}
        initialLanguage={language(params.get('language'))}
        onSignOut={() => undefined}
      />
    );
  }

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
          <div className="partner-preview-column">{content}</div>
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
