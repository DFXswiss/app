import type { PaymentSummary, PaymentSummaryQuery } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { type JSX, useCallback, useRef, useState } from 'react';
import logo from 'src/static/assets/logo-dark.svg';
import { canViewPaymentSummary } from 'src/util/payment-summary-capability.util';
import { hasUserRejectedCode } from 'src/util/user-rejection';
import { useDashboardCopy } from './copy';
import { WalletPartnerDashboard } from './wallet-partner-dashboard';
import type { Currency, Granularity, Language, Period } from './types';

type SignInError = 'no-wallet' | 'connection-rejected' | 'not-registered' | 'signature-rejected' | 'failed';

export interface WalletPartnerDashboardControllerProps {
  language: Language;
  onLanguageChange: (language: Language) => void;
  getCompanyChallenge: (address: string) => Promise<string>;
  getPaymentSummary: (token: string, query: PaymentSummaryQuery) => Promise<PaymentSummary>;
  signInCompany: (address: string, signature: string) => Promise<{ accessToken: string }>;
  // the API did not grant the statistics to this company session (canViewPaymentSummary missing, false or malformed)
  onUnavailable: () => void;
  wallet: {
    isInstalled: () => boolean;
    requestAccount: () => Promise<string | undefined>;
    sign: (address: string, message: string) => Promise<string>;
  };
}

export function dashboardLanguage(symbol: string | undefined): Language {
  const language = symbol?.toLowerCase();
  return language === 'de' || language === 'fr' || language === 'it' ? language : 'en';
}

function statusCode(error: unknown): number | undefined {
  return error && typeof error === 'object' && 'statusCode' in error
    ? (error as { statusCode?: number }).statusCode
    : undefined;
}

interface SignedInWalletPartnerDashboardProps {
  getPaymentSummary: WalletPartnerDashboardControllerProps['getPaymentSummary'];
  language: Language;
  onLanguageChange: WalletPartnerDashboardControllerProps['onLanguageChange'];
  onSessionExpired: () => void;
  onSignOut: () => void;
  token: string;
}

function SignedInWalletPartnerDashboard({
  getPaymentSummary,
  language,
  onLanguageChange,
  onSessionExpired,
  onSignOut,
  token,
}: SignedInWalletPartnerDashboardProps): JSX.Element {
  const loadPaymentSummary = useCallback(
    async (
      period: Period,
      currency: Currency,
      granularity: Granularity,
      signal: AbortSignal,
    ): Promise<PaymentSummary> => {
      try {
        const summary = await getPaymentSummary(token, { days: period, currency, granularity });
        if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
        return summary;
      } catch (loadError) {
        if (!signal.aborted && statusCode(loadError) === 401) onSessionExpired();
        throw loadError;
      }
    },
    [getPaymentSummary, onSessionExpired, token],
  );
  return (
    <WalletPartnerDashboard
      loadPaymentSummary={loadPaymentSummary}
      language={language}
      onLanguageChange={onLanguageChange}
      onSignOut={onSignOut}
    />
  );
}

export function WalletPartnerDashboardController({
  language,
  onLanguageChange,
  getCompanyChallenge,
  getPaymentSummary,
  signInCompany,
  onUnavailable,
  wallet,
}: WalletPartnerDashboardControllerProps): JSX.Element {
  const copy = useDashboardCopy(language);
  const [token, setToken] = useState<string>();
  const [error, setError] = useState<SignInError>();
  const [expired, setExpired] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const signingInRef = useRef(false);

  const signIn = async (): Promise<void> => {
    if (signingInRef.current) return;
    if (!wallet.isInstalled()) {
      setError('no-wallet');
      return;
    }

    signingInRef.current = true;
    setSigningIn(true);
    setError(undefined);
    setExpired(false);
    try {
      let address: string | undefined;
      try {
        address = await wallet.requestAccount();
      } catch (connectionError) {
        // EIP-1193 code 4001 while asking for the account: the user refused the connection, which is no failure of DFX
        if (hasUserRejectedCode(connectionError)) {
          setError('connection-rejected');
          return;
        }
        throw connectionError;
      }
      if (!address) throw new Error('Wallet returned no address');

      let challenge: string;
      try {
        challenge = await getCompanyChallenge(address);
      } catch (challengeError) {
        if (statusCode(challengeError) === 400) {
          setError('not-registered');
          return;
        }
        throw challengeError;
      }

      let signature: string;
      try {
        signature = await wallet.sign(address, challenge);
      } catch (signatureError) {
        if (hasUserRejectedCode(signatureError)) {
          setError('signature-rejected');
          return;
        }
        throw signatureError;
      }

      const companySession = await signInCompany(address, signature);
      // The statistics open only on the API's signal; without it the token is dropped and no summary is requested.
      if (!canViewPaymentSummary(companySession)) {
        onUnavailable();
        return;
      }
      setToken(companySession.accessToken);
    } catch {
      setError('failed');
    } finally {
      signingInRef.current = false;
      setSigningIn(false);
    }
  };

  const sessionExpired = useCallback(() => {
    setToken(undefined);
    setExpired(true);
    setError(undefined);
  }, []);
  const signOut = useCallback(() => {
    setToken(undefined);
    setExpired(false);
  }, []);
  const errorMessage = error
    ? {
        'no-wallet': copy.noWallet,
        'connection-rejected': copy.connectionRejected,
        'not-registered': copy.addressNotRegistered,
        'signature-rejected': copy.signatureRejected,
        failed: copy.signInFailed,
      }[error]
    : expired
      ? copy.sessionExpired
      : undefined;

  if (token) {
    return (
      <SignedInWalletPartnerDashboard
        getPaymentSummary={getPaymentSummary}
        language={language}
        onLanguageChange={onLanguageChange}
        onSessionExpired={sessionExpired}
        onSignOut={signOut}
        token={token}
      />
    );
  }

  return (
    <section
      className="wallet-partner-sign-in-root w-full flex flex-grow items-center justify-center bg-dfxGray-300 p-5"
      // light in dark mode as well, like the dashboard behind it (src/styles/dark-mode.css)
      data-dfx-theme="light"
      lang={language}
    >
      <div className="wallet-partner-sign-in-card w-full max-w-md rounded-lg border border-dfxGray-500 bg-white p-8 text-center shadow-dfx">
        <img className="mx-auto mb-6 h-8 w-auto" src={logo} alt="DFX" />
        <h1 className="mb-3 text-2xl font-semibold text-dfxBlue-800">{copy.title}</h1>
        <p className="mb-6 text-sm text-dfxGray-800">{copy.signInIntro}</p>
        {errorMessage ? (
          <p className="mb-4 text-sm text-dfxRed-150" role="alert">
            {errorMessage}
          </p>
        ) : null}
        <button
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded bg-dfxBlue-800 px-5 py-3 font-semibold text-white transition-colors hover:bg-dfxBlue-700 disabled:cursor-not-allowed disabled:opacity-50"
          type="button"
          onClick={signIn}
          disabled={signingIn}
          aria-busy={signingIn}
        >
          {signingIn ? <StyledLoadingSpinner size={SpinnerSize.SM} /> : null}
          {copy.signIn}
        </button>
      </div>
    </section>
  );
}
