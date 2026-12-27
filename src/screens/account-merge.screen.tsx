import {
  AccountMergeConfirmation,
  AccountMergePreview,
  AccountMergeReason,
  AccountMergeStatus,
  ApiError,
  useAuth,
  useAuthContext,
} from '@dfx.swiss/react';
import {
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledLoadingSpinner,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ErrorHint } from 'src/components/error-hint';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { useNavigation } from 'src/hooks/navigation.hook';
import { AccountErrorCode } from 'src/util/account-error-code';
import { LOGIN_PARAMS } from 'src/util/login-params';

// `loginKey`: a key pair of one of the two accounts opens the account that remains. Not part of the package type; an
// API that does not send it has no such login.
type MergePreview = AccountMergePreview & { loginKey?: boolean };

// A state the page ends in: no buttons, nothing left to do on this link.
type FinalState =
  | AccountMergeStatus.COMPLETED
  | AccountMergeStatus.REJECTED
  | AccountMergeStatus.EXPIRED
  | 'Unknown'
  | 'Used'
  | 'AccountsChanged'
  | 'Unavailable';

type View =
  | { kind: 'Loading' }
  | { kind: 'LoadFailed'; message: string }
  | { kind: 'Open'; preview: MergePreview; code: string }
  | { kind: 'Merged'; result: AccountMergeConfirmation }
  | { kind: 'RejectedNow' }
  | { kind: 'Final'; state: FinalState };

type Action = 'confirm' | 'reject';

// The request mail links to the review (the default) and to the rejection prompt (`action=reject`). Both only read
// the request; each mode acts on an explicit click alone.
type Mode = 'review' | 'reject';

function sameOriginUrl(value: string | null): URL | undefined {
  if (!value) return undefined;

  const { origin } = (window as Window).location;
  try {
    const target = new URL(value, origin);
    return target.origin === origin ? target : undefined;
  } catch {
    return undefined;
  }
}

function previewView(preview: MergePreview, code: string): View {
  switch (preview.status) {
    case AccountMergeStatus.OPEN:
      return { kind: 'Open', preview, code };

    case AccountMergeStatus.COMPLETED:
    case AccountMergeStatus.REJECTED:
    case AccountMergeStatus.EXPIRED:
      return { kind: 'Final', state: preview.status };

    // A status this page does not know says nothing about what happened, only that there is nothing to confirm.
    default:
      return { kind: 'Final', state: 'Unavailable' };
  }
}

// Maps an answer that ends the request to its final state. Anything else (e.g. a merge that failed for
// another reason) leaves the code usable, so the page stays on the preview and shows the message.
function finalStateOf(error: ApiError): FinalState | undefined {
  if (error.statusCode === 404) return 'Unknown';
  if (error.statusCode === 409) return 'Used';
  if (error.code === AccountErrorCode.MERGE_REQUEST_EXPIRED) return AccountMergeStatus.EXPIRED;
  if (error.code === AccountErrorCode.MERGE_ACCOUNTS_CHANGED) return 'AccountsChanged';

  return undefined;
}

export default function AccountMergeScreen(): JSX.Element {
  const { translate } = useSettingsContext();
  const { setAuthToken } = useAuthContext();
  const { getMergePreview, confirmMerge, rejectMerge } = useAuth();
  const { navigate } = useNavigation();

  const [urlParams] = useSearchParams();
  const [view, setView] = useState<View>({ kind: 'Loading' });
  const [running, setRunning] = useState<Action>();
  const [actionError, setActionError] = useState<string>();
  const isCancelled = useRef(false);
  const isRunning = useRef(false);

  const [otp] = useState(() => urlParams.get('otp'));
  const [returnUrl] = useState(() => sameOriginUrl(urlParams.get('return-url')));
  const [mode, setMode] = useState<Mode>(() => (urlParams.get('action') === 'reject' ? 'reject' : 'review'));

  // Opening the link only reads the request: nothing is merged or rejected before a button is clicked.
  useEffect(() => {
    // `isCancelled` tells the button calls that the screen is gone. The cleanup sets it, so a second invocation on
    // the same instance (StrictMode double-invokes effects) re-arms it. The preview answer is bound to its own
    // invocation instead: an answer of an earlier invocation must not replace the state of a later one.
    isCancelled.current = false;
    let isStale = false;

    if (!otp) {
      navigate('/kyc');
      return;
    }

    getMergePreview(otp)
      .then((preview) => {
        if (!isStale) setView(previewView(preview, otp));
      })
      .catch((error: ApiError) => {
        if (isStale) return;

        setView(
          error.statusCode === 404
            ? { kind: 'Final', state: 'Unknown' }
            : { kind: 'LoadFailed', message: error.message },
        );
      });

    return () => {
      isStale = true;
      isCancelled.current = true;
    };
  }, []);

  async function run(action: Action, code: string): Promise<void> {
    // one call per click: a second click while a call runs is ignored
    if (isRunning.current) return;
    isRunning.current = true;

    setRunning(action);
    setActionError(undefined);

    try {
      if (action === 'confirm') {
        const result = await confirmMerge(code);
        if (isCancelled.current) return;

        setAuthToken(result.accessToken);
        setView({ kind: 'Merged', result });
      } else {
        await rejectMerge(code);
        if (isCancelled.current) return;

        setView({ kind: 'RejectedNow' });
      }
    } catch (e) {
      if (isCancelled.current) return;

      const error = e as ApiError;
      const state = finalStateOf(error);
      if (state) setView({ kind: 'Final', state });
      else setActionError(error.message);
    } finally {
      isRunning.current = false;
      if (!isCancelled.current) setRunning(undefined);
    }
  }

  // The return page is loaded anew, so its start reads the page parameters and the partner redirect URI from the
  // URL; the session goes along as `session`, which that start applies and removes from the address bar.
  // The return-url comes from whoever started the merge, so any login parameters in it are dropped first: the
  // start would otherwise sign in with a foreign `address`+`signature` or apply a foreign `session`.
  // Only a confirmation that issued an access token (the caller was signed in) continues to the return-url.
  function continueToAccount({ kycHash, accessToken }: AccountMergeConfirmation): void {
    if (!returnUrl || !accessToken) {
      navigate(`/account?code=${kycHash}`);
      return;
    }

    const target = new URL(returnUrl.href);
    LOGIN_PARAMS.forEach((name) => target.searchParams.delete(name));
    target.searchParams.set('session', accessToken);
    (window as Window).location.assign(target.href);
  }

  function reasonText(reason?: AccountMergeReason): string | undefined {
    switch (reason) {
      case AccountMergeReason.MAIL:
        return translate('screens/kyc', 'Both accounts use the same email address.');
      case AccountMergeReason.IBAN:
        return translate('screens/kyc', 'Both accounts use the same IBAN.');
      case AccountMergeReason.IDENT_DOCUMENT:
        return translate('screens/kyc', 'Both accounts were verified with the same identity document.');
      default:
        return undefined;
    }
  }

  function introText({ addresses, accountMail }: AccountMergePreview): string {
    const count = addresses?.length ?? 0;
    const mail = { mail: accountMail ?? '' };

    if (count === 0)
      return accountMail
        ? translate('screens/kyc', 'Another account will be added to the account {{mail}}.', mail)
        : translate('screens/kyc', 'Another account will be added to an existing account.');

    if (count === 1)
      return accountMail
        ? translate('screens/kyc', 'This wallet address will be added to the account {{mail}}:', mail)
        : translate('screens/kyc', 'This wallet address will be added to an existing account:');

    return accountMail
      ? translate('screens/kyc', 'These wallet addresses will be added to the account {{mail}}:', mail)
      : translate('screens/kyc', 'These wallet addresses will be added to an existing account:');
  }

  function loginKeyText({ accountMail }: MergePreview): string {
    return accountMail
      ? translate(
          'screens/kyc',
          'One of the two accounts has a login key. Whoever holds this key can log in to the account {{mail}} after the merge.',
          { mail: accountMail },
        )
      : translate(
          'screens/kyc',
          'One of the two accounts has a login key. Whoever holds this key can log in to the account after the merge.',
        );
  }

  function finalTexts(state: FinalState): [string, string] {
    switch (state) {
      case AccountMergeStatus.COMPLETED:
        return [
          translate('screens/kyc', 'Request already confirmed'),
          translate('screens/error', 'This address has already been added'),
        ];
      case AccountMergeStatus.REJECTED:
        return [translate('screens/kyc', 'Request rejected'), translate('screens/kyc', 'Nothing was merged.')];
      case AccountMergeStatus.EXPIRED:
        return [
          translate('screens/kyc', 'Link expired'),
          translate('screens/kyc', 'Nothing was merged. Please request the merge again.'),
        ];
      case 'Unknown':
        return [
          translate('screens/error', 'Invalid link'),
          translate('screens/kyc', 'Please check the link in your email.'),
        ];
      case 'Used':
        return [
          translate('screens/kyc', 'Link already used'),
          translate('screens/kyc', 'This request has already been confirmed or rejected.'),
        ];
      case 'AccountsChanged':
        return [
          translate('screens/kyc', 'Accounts changed'),
          translate(
            'screens/kyc',
            'The accounts have changed since the request. Nothing was merged. Please request the merge again.',
          ),
        ];
      case 'Unavailable':
        return [
          translate('screens/kyc', 'Link no longer available'),
          translate('screens/kyc', 'This request can no longer be confirmed or rejected.'),
        ];
    }
  }

  useLayoutOptions({});

  function message(title: string, text: string): JSX.Element {
    return (
      <div>
        <h2 className="text-dfxBlue-800">{title}</h2>
        <p className="text-dfxGray-700">{text}</p>
      </div>
    );
  }

  function content(): JSX.Element {
    switch (view.kind) {
      case 'Loading':
        return <StyledLoadingSpinner size={SpinnerSize.LG} />;

      case 'LoadFailed':
        return <ErrorHint message={view.message} />;

      case 'Open': {
        const { preview, code } = view;
        const reason = reasonText(preview.reason);
        // Without a listed address the request adds another account, so the buttons name no address.
        const hasAddresses = !!preview.addresses?.length;

        const summary = (
          <>
            <h2 className="text-dfxBlue-800">{translate('screens/kyc', 'Account merge request')}</h2>
            <p className="text-dfxGray-700">{introText(preview)}</p>
            {!!preview.addresses?.length && (
              <ul className="text-dfxBlue-800 font-semibold break-all">
                {preview.addresses.map((address) => (
                  <li key={address}>{address}</li>
                ))}
              </ul>
            )}
            {preview.loginKey && <p className="text-dfxGray-700">{loginKeyText(preview)}</p>}
            {reason && <p className="text-dfxGray-700">{reason}</p>}
          </>
        );

        // The rejection prompt: its only action is the explicit, final rejection. Review switches to the preview
        // on this page without any call.
        if (mode === 'reject')
          return (
            <>
              <div className="flex flex-col gap-2 text-left w-full">
                {summary}
                <p className="text-dfxGray-700">
                  {translate(
                    'screens/kyc',
                    'Rejecting stops this request. Nothing is merged, and the link can no longer be used.',
                  )}
                </p>
                <p className="text-dfxBlue-800 font-semibold">
                  {translate('screens/kyc', 'If you did not make this request, reject it. Never confirm it.')}
                </p>
              </div>

              {actionError && <ErrorHint message={actionError} />}

              <StyledButton
                label={translate('screens/kyc', 'Reject request')}
                onClick={() => run('reject', code)}
                width={StyledButtonWidth.FULL}
                isLoading={running === 'reject'}
                disabled={!!running}
              />
              <StyledButton
                label={translate('screens/kyc', 'Review request')}
                onClick={() => setMode('review')}
                width={StyledButtonWidth.FULL}
                color={StyledButtonColor.STURDY_WHITE}
                disabled={!!running}
              />
            </>
          );

        return (
          <>
            <div className="flex flex-col gap-2 text-left w-full">
              {summary}
              <p className="text-dfxGray-700">
                {translate('screens/kyc', 'Afterwards, everything belongs to one single account.')}
              </p>
              <p className="text-dfxGray-700">
                {translate('screens/kyc', 'If you do not recognize this request, reject it.')}
              </p>
            </div>

            {actionError && <ErrorHint message={actionError} />}

            <StyledButton
              label={
                hasAddresses ? translate('screens/kyc', 'Add wallet address') : translate('general/actions', 'Confirm')
              }
              onClick={() => run('confirm', code)}
              width={StyledButtonWidth.FULL}
              isLoading={running === 'confirm'}
              disabled={!!running}
            />
            <StyledButton
              label={
                hasAddresses
                  ? translate('screens/kyc', 'Reject wallet address')
                  : translate('general/actions', 'Reject')
              }
              onClick={() => run('reject', code)}
              width={StyledButtonWidth.FULL}
              color={StyledButtonColor.STURDY_WHITE}
              isLoading={running === 'reject'}
              disabled={!!running}
            />
          </>
        );
      }

      case 'Merged': {
        const { result } = view;
        return (
          <>
            {message(
              translate('screens/kyc', 'Wallet address added'),
              translate('screens/kyc', 'You can now access your account.'),
            )}
            <StyledButton label={translate('screens/kyc', 'My account')} onClick={() => continueToAccount(result)} />
          </>
        );
      }

      case 'RejectedNow':
        return message(
          translate('screens/kyc', 'Request rejected'),
          translate('screens/kyc', 'Nothing was merged. The accounts stay separate.'),
        );

      case 'Final':
        return message(...finalTexts(view.state));
    }
  }

  return (
    <StyledVerticalStack center gap={5} marginY={5}>
      {content()}
    </StyledVerticalStack>
  );
}
