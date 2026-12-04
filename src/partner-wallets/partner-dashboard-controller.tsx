import type { ClientPayment } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { useCallback, useMemo, useRef, useState } from 'react';
import logo from 'src/static/assets/logo-dark.svg';
import { hasUserRejectedCode } from 'src/util/user-rejection';
import { paymentRange } from './aggregate';
import { dashboardCopy } from './copy';
import { PartnerDashboard } from './partner-dashboard';
import { loadPayments } from './payments-loader';
import type { Language, LoadedPartnerPayments, Period } from './types';

type SignInError = 'no-wallet' | 'not-registered' | 'signature-rejected' | 'failed';

interface PaymentQuery {
  from: Date;
  to: Date;
  limit: number;
}

export interface PartnerDashboardControllerProps {
  language: Language;
  onLanguageChange: (language: Language) => void;
  getCompanyChallenge: (address: string) => Promise<string>;
  getPayments: (token: string, query: PaymentQuery) => Promise<ClientPayment[]>;
  signInCompany: (address: string, signature: string) => Promise<{ accessToken: string }>;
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

export function decodeJwtRole(token: string): unknown {
  const payload = token.split('.')[1];
  if (!payload) throw new Error('Invalid JWT');
  const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  return (JSON.parse(window.atob(padded)) as { role?: unknown }).role;
}

function statusCode(error: unknown): number | undefined {
  return error && typeof error === 'object' && 'statusCode' in error
    ? (error as { statusCode?: number }).statusCode
    : undefined;
}

interface SignedInPartnerDashboardProps {
  getPayments: PartnerDashboardControllerProps['getPayments'];
  language: Language;
  onLanguageChange: PartnerDashboardControllerProps['onLanguageChange'];
  onSessionExpired: () => void;
  onSignOut: () => void;
  token: string;
}

function SignedInPartnerDashboard({
  getPayments,
  language,
  onLanguageChange,
  onSessionExpired,
  onSignOut,
  token,
}: SignedInPartnerDashboardProps): JSX.Element {
  const loadPartnerPayments = useCallback(
    async (period: Period, signal: AbortSignal): Promise<LoadedPartnerPayments> => {
      const { from, to } = paymentRange(new Date(), period);
      try {
        const payments = await loadPayments((query) => getPayments(token, query), from, to, signal);
        return { payments, from, to };
      } catch (loadError) {
        if (!signal.aborted && statusCode(loadError) === 401) onSessionExpired();
        throw loadError;
      }
    },
    [getPayments, onSessionExpired, token],
  );
  return (
    <PartnerDashboard
      loadPayments={loadPartnerPayments}
      language={language}
      onLanguageChange={onLanguageChange}
      onSignOut={onSignOut}
    />
  );
}

export function PartnerDashboardController({
  language,
  onLanguageChange,
  getCompanyChallenge,
  getPayments,
  signInCompany,
  wallet,
}: PartnerDashboardControllerProps): JSX.Element {
  const copy = useMemo(() => dashboardCopy(language), [language]);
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
      const address = await wallet.requestAccount();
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
      const role = decodeJwtRole(companySession.accessToken);
      if (role !== 'ClientCompany' && role !== 'KycClientCompany') throw new Error('Wrong role');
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
        'not-registered': copy.addressNotRegistered,
        'signature-rejected': copy.signatureRejected,
        failed: copy.signInFailed,
      }[error]
    : expired
      ? copy.sessionExpired
      : undefined;

  if (token) {
    return (
      <SignedInPartnerDashboard
        getPayments={getPayments}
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
      className="partner-sign-in-root w-full flex flex-grow items-center justify-center bg-dfxGray-300 p-5"
      lang={language}
    >
      <div className="partner-sign-in-card w-full max-w-md rounded-lg border border-dfxGray-500 bg-white p-8 text-center shadow-dfx">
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
