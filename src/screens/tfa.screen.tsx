import {
  ApiError,
  TfaLevel,
  TfaSetup,
  TfaType,
  Utils,
  Validations,
  useAuth,
  useKyc,
  useUserContext,
} from '@dfx.swiss/react';
import {
  CopyButton,
  Form,
  SpinnerSize,
  StyledButton,
  StyledButtonWidth,
  StyledInput,
  StyledLoadingSpinner,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { useContext, useEffect, useRef, useState, type JSX } from 'react';
import { useForm } from 'react-hook-form';
import QRCode from 'react-qr-code';
import { useLocation } from 'react-router-dom';
import { BadgeType } from 'src/util/app-store-badges';
import { useMergedAccount } from 'src/hooks/merged-account.hook';
import { AccountErrorCode } from 'src/util/account-error-code';
import { AppStoreBadge } from '../components/app-store-badge';
import { ErrorHint } from '../components/error-hint';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { useSettingsContext } from '../contexts/settings.context';
import { useClipboard } from '../hooks/clipboard.hook';
import { useUserGuard } from '../hooks/guard.hook';
import { useLayoutOptions } from '../hooks/layout-config.hook';
import { useNavigation } from '../hooks/navigation.hook';

const IOS_AUTHENTICATOR_URL = 'https://apps.apple.com/de/app/google-authenticator/id388497605';
const ANDROID_AUTHENTICATOR_URL =
  'https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2';

// The two-factor step inside the passkey wallet's KYC page /wallet/kyc (kyc.screen.tsx frames this screen there, as the
// wallet frames the KYC flow): the KYC code comes from the flow, the screen sets no app layout and asks no sign-in of
// the app, and a verified code hands back to the flow instead of going back in the browser. For a wallet account with a
// mail address the DFX API sends a mail code (tfa.service.ts `setup`), which it logs as strict. The authenticator app
// is the factor of staff accounts only; the wallet does not set it up and says so (WALLET_TFA_APP_HINT).
export interface TfaWalletMode {
  kycCode: string;
  onDone: () => void;
}

export const WALLET_TFA_APP_HINT =
  'This step needs an authenticator app, which the wallet does not set up. Your entries so far are saved.';

export default function TfaScreen({ wallet }: { wallet?: TfaWalletMode } = {}): JSX.Element {
  const { translate, translateError } = useSettingsContext();
  const { setup2fa: kycSetup2fa, verify2fa: kycVerify2fa } = useKyc();
  const { setup2fa: authSetup2fa, verify2fa: authVerify2fa } = useAuth();
  const { user } = useUserContext();
  const { search, state } = useLocation();
  const { copy } = useClipboard();
  const { goBack } = useNavigation();
  const { handleMergedError } = useMergedAccount();

  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string>();
  const [tokenInvalid, setTokenInvalid] = useState(false);

  const [setupInfo, setSetupInfo] = useState<TfaSetup>();
  const isMounted = useRef(true);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  const params = new URLSearchParams(search);
  const urlCode = params.get('code');
  // kyc 2FA resolves its code from the url or the logged-in user's kyc hash (unchanged for edit-mail/kyc flows).
  // In the wallet the flow names the code of its own account.
  const kycCode = wallet ? wallet.kycCode : (urlCode ?? user?.kyc.hash);
  // Session mode (staff, reached from the support dashboard) is opt-in via an explicit navigation flag and uses
  // the bearer-based auth/2fa endpoints. Everything else stays on the kyc-code-based endpoints as before.
  const isSessionMode = !wallet && state?.sessionMode === true;
  const tfaLevel: TfaLevel | undefined = wallet ? undefined : state?.level;

  useUserGuard('/login', !wallet && (isSessionMode || !kycCode));

  // A merged account leaves for its master code in the app; in the wallet the flow's next request ends the merged-away
  // session itself (kyc.screen.tsx), so the screen only shows the error.
  const mergedHandled = (e: ApiError): boolean => !wallet && handleMergedError(e);

  useEffect(() => {
    // Local per-run flag, not a ref: a ref shared across effect re-runs would be reset to
    // false by a newer run while an older run's request is still in flight, un-cancelling it.
    let cancelled = false;

    async function load(): Promise<void> {
      if (!isSessionMode && !kycCode) return;
      return (isSessionMode ? authSetup2fa(tfaLevel) : kycSetup2fa(kycCode as string, tfaLevel))
        .then((info) => {
          if (cancelled) return;
          setSetupInfo(info);
        })
        .catch((error: ApiError) => {
          if (cancelled) return;
          if (mergedHandled(error)) return;
          if (error.code !== AccountErrorCode.TFA_ALREADY_SET_UP) {
            setError(error.message ?? 'Unknown error');
          }
        })
        .finally(() => {
          if (cancelled) return;
          setIsLoading(false);
        });
    }

    load();

    return () => {
      cancelled = true;
    };
  }, [isSessionMode, kycCode]);

  const {
    control,
    handleSubmit,
    formState: { isValid, errors },
  } = useForm<{ token: string }>({ mode: 'onTouched' });

  const rules = Utils.createRules({
    token: [Validations.Required, Validations.Custom((v: string) => (v?.length === 6 ? true : 'pattern'))],
  });

  async function onSubmit(data: { token: string }) {
    setError(undefined);
    setTokenInvalid(false);
    setIsSubmitting(true);

    (isSessionMode ? authVerify2fa(data.token) : kycVerify2fa(kycCode as string, data.token))
      // In the wallet a verification that ends after Back closed this screen hands nothing back to the flow.
      .then(() => (wallet ? isMounted.current && wallet.onDone() : goBack()))
      .catch((e: ApiError) => {
        if (mergedHandled(e)) return;
        if (e.statusCode === 403) {
          setTokenInvalid(true);
        } else {
          setError(e.message ?? 'Unknown error');
        }
      })
      .finally(() => setIsSubmitting(false));
  }

  useLayoutOptions({ title: translate('screens/2fa', '2FA') }, !wallet);

  // In the wallet only the mail code is offered; an authenticator app (new or already set up) is a factor of staff.
  const walletAppFactor = wallet !== undefined && !isLoading && !error && setupInfo?.type !== TfaType.MAIL;

  // In the glass design of the wallet the name of the code stands above the field, and the field shows its form.
  const glassCode = useContext(GlassDesignContext) !== null && wallet !== undefined;
  const codeName = translate('screens/2fa', setupInfo?.type === TfaType.MAIL ? 'Email code' : 'Authenticator code');
  const codeInput = (placeholder: string): JSX.Element => (
    <StyledInput
      name="token"
      type="number"
      placeholder={placeholder}
      forceError={tokenInvalid}
      forceErrorMessage={tokenInvalid ? translate('screens/2fa', 'Invalid or expired code') : undefined}
      full
    />
  );

  return (
    <>
      {isLoading ? (
        <StyledLoadingSpinner size={SpinnerSize.LG} />
      ) : walletAppFactor ? (
        <p role="alert" className="w-full text-left text-dfxGray-700" data-testid="wallet-tfa-app">
          {translate('screens/2fa', WALLET_TFA_APP_HINT)}
        </p>
      ) : (
        <Form
          control={control}
          rules={rules}
          errors={errors}
          onSubmit={handleSubmit(onSubmit)}
          translate={translateError}
        >
          <div className="text-left">
            <StyledVerticalStack gap={10} full>
              <>
                {setupInfo?.uri && (
                  <>
                    {/* step 1 */}
                    <StyledVerticalStack gap={4} full>
                      <h2 className="text-dfxGray-700">
                        <span className="text-dfxGray-800">
                          {translate('screens/2fa', 'Step {{step}}', { step: 1 })}
                          {': '}
                        </span>
                        <span className="font-medium">
                          {translate(
                            'screens/2fa',
                            'Install Google Authenticator or another 2FA app on your smartphone',
                          )}
                        </span>
                      </h2>
                      <div className="flex flex-row gap-3 w-full justify-center pt-4 pb-2">
                        <AppStoreBadge type={BadgeType.PLAY_STORE} url={ANDROID_AUTHENTICATOR_URL} />
                        <AppStoreBadge type={BadgeType.APP_STORE} url={IOS_AUTHENTICATOR_URL} />
                      </div>
                    </StyledVerticalStack>

                    {/* step 2 */}
                    <StyledVerticalStack gap={4} full>
                      <h2 className="text-dfxGray-700">
                        <span className="text-dfxGray-800">
                          {translate('screens/2fa', 'Step {{step}}', { step: 2 })}
                          {': '}
                        </span>
                        <span className="font-medium">{translate('screens/2fa', 'Set up the 2FA authenticator')}</span>
                      </h2>
                      <p className="text-dfxGray-700">
                        {translate(
                          'screens/2fa',
                          'Click + in Google Authenticator to add a new account. You can scan the QR code or enter the secret provided to create your account in Google Authenticator.',
                        )}
                      </p>
                      <QRCode
                        className="mx-auto h-auto w-full max-w-[15rem]"
                        value={setupInfo.uri}
                        size={128}
                        fgColor={'#072440'}
                      />
                      <StyledVerticalStack full center>
                        <p className="text-dfxGray-800 italic">{translate('screens/2fa', 'Secret')}:</p>
                        <div className="flex flex-row items-center gap-2 px-4">
                          <p className="text-dfxGray-800 italic break-all">{setupInfo.secret}</p>
                          <CopyButton onCopy={() => copy(setupInfo.secret)} />
                        </div>
                      </StyledVerticalStack>
                    </StyledVerticalStack>
                  </>
                )}

                <StyledVerticalStack gap={4} full>
                  <h2 className="text-dfxGray-700">
                    {/* step 3 */}
                    {setupInfo?.uri && (
                      <span className="text-dfxGray-800">
                        {translate('screens/2fa', 'Step {{step}}', { step: 3 })}
                        {': '}
                      </span>
                    )}
                    <span className="font-medium">
                      {translate(
                        'screens/2fa',
                        setupInfo?.type === TfaType.MAIL
                          ? 'We have emailed you a 6-digit code. Please enter it here.'
                          : 'Enter the 6-digit dynamic code from your authenticator app',
                      )}
                    </span>
                  </h2>
                  {glassCode ? (
                    // The label holds the input, so it names it; StyledInput ties its own label to nothing.
                    <label className="passkey-kyc-code">
                      <span>{codeName}</span>
                      {codeInput('000-000')}
                    </label>
                  ) : (
                    codeInput(codeName)
                  )}

                  <StyledVerticalStack gap={2} full center>
                    <StyledButton
                      type="submit"
                      width={StyledButtonWidth.MIN}
                      label={translate('general/actions', 'Next')}
                      onClick={handleSubmit(onSubmit)}
                      isLoading={isSubmitting}
                      disabled={!isValid}
                    />
                  </StyledVerticalStack>
                </StyledVerticalStack>
              </>
              {error && (
                <StyledVerticalStack full center>
                  <ErrorHint message={error} />
                </StyledVerticalStack>
              )}
            </StyledVerticalStack>
          </div>
        </Form>
      )}
    </>
  );
}
