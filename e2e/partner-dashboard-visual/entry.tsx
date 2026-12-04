import '@fontsource-variable/inter';
import { type ReactNode, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { Layout } from '../../src/components/layout';
import { LayoutConfigProvider } from '../../src/contexts/layout-config.context';
import { LayoutContextProvider } from '../../src/contexts/layout.context';
import { useLayoutOptions } from '../../src/hooks/layout-config.hook';
import { dashboardCopy } from '../../src/partner-wallets/copy';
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

function PreviewPage({ children, language }: { children: ReactNode; language: Language }): JSX.Element {
  useLayoutOptions({ title: dashboardCopy(language).title, noMaxWidth: true });
  return <Layout>{children}</Layout>;
}

function PreviewApp({ children, language }: { children: ReactNode; language: Language }): JSX.Element {
  const modalRootRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  return (
    <MemoryRouter initialEntries={['/partner-dashboard']}>
      <LayoutConfigProvider>
        <LayoutContextProvider modalRootRef={modalRootRef} scrollRef={scrollRef} rootRef={rootRef}>
          <PreviewPage language={language}>{children}</PreviewPage>
        </LayoutContextProvider>
      </LayoutConfigProvider>
    </MemoryRouter>
  );
}

async function main(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const view = params.get('view') ?? 'dashboard';
  if (view !== 'dashboard' && view !== 'sign-in') throw new Error('Unknown visual view');

  const response = await fetch('/fixture-responses.json', { cache: 'no-store', credentials: 'omit' });
  if (!response.ok) throw new Error(`Unable to load fixture responses: HTTP ${response.status}`);
  const fixtureData = (await response.json()) as FixtureData;

  const previewLanguage = language(params.get('language'));
  document.documentElement.lang = previewLanguage;
  const mount = document.getElementById('partner-dashboard-preview');
  if (!mount) throw new Error('Preview mount is missing');

  let content: JSX.Element;
  if (view === 'sign-in') {
    const state = params.get('state');
    if (!isSignInState(state)) throw new Error('Unknown or missing sign-in state');
    const fixture = createSignInFixture(fixtureData, state);
    content = (
      <PartnerDashboardController
        language={previewLanguage}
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
        initialLanguage={previewLanguage}
        onSignOut={() => undefined}
      />
    );
  }

  createRoot(mount).render(<PreviewApp language={previewLanguage}>{content}</PreviewApp>);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  document.body.textContent = `Partner dashboard preview failed: ${message}`;
  document.body.dataset.previewBootstrapError = message;
});
