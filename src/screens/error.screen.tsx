import { useUserContext } from '@dfx.swiss/react';
import { IconVariant, StyledButton, StyledButtonColor, StyledVerticalStack } from '@dfx.swiss/react-components';
import { useEffect, useRef } from 'react';
import { useLocation, useRouteError, useSearchParams } from 'react-router-dom';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { useNavigation } from 'src/hooks/navigation.hook';
import { isChunkLoadError, isEmbedded, reloadOnceForChunkError, reportClientError } from 'src/util/client-error';
import { isWalletArea, WALLET_ROOT } from '../components/home/wallet/passkey-wallet-routes';
import { useSettingsContext } from '../contexts/settings.context';

export interface ErrorScreenState {
  msg: string;
}

function errorStateMessage(state: unknown): string | undefined {
  const msg = (state as Partial<ErrorScreenState> | null)?.msg;
  return typeof msg === 'string' && msg.length > 0 ? msg : undefined;
}

// The texts the backend's mail-login redirect puts into /error?msg=. Matched exactly, and shown as
// the app's own translation, never as the URL's text.
function knownUrlMessage(
  msg: string | null,
  translate: (namespace: string, key: string) => string,
): string | undefined {
  switch (msg) {
    case 'Login link expired':
      return translate('screens/error', 'Login link expired');
    case 'User data is merged':
      return translate('screens/error', 'User data is merged');
    case 'The country of IP address is not allowed':
      return translate('screens/error', 'The country of IP address is not allowed');
    default:
      return undefined;
  }
}

export default function ErrorScreen(): JSX.Element {
  const { translate } = useSettingsContext();
  const { navigate } = useNavigation();
  const [params] = useSearchParams();
  const routeError = useRouteError();
  // Not window.location: the widget and library builds run on a memory router, where the browser
  // URL is the host page's and never reflects the screen the customer was actually on.
  const { pathname, state } = useLocation();
  // Read here rather than kept in the reporting module: this screen belongs to the tree that
  // failed, so the account it sees is the one whose screen broke.
  const { user } = useUserContext();
  const hasReported = useRef(false);

  // App screens hand their message over in router state, which no link can set. A message in the
  // URL may come from anyone, so it is shown only when it is one of the backend's known texts; it
  // is still reported as before.
  const stateMessage = errorStateMessage(state);
  const error = stateMessage ?? params.get('msg');
  const shownMessage = stateMessage ?? knownUrlMessage(params.get('msg'), translate);

  // Embedded, the app must not reload the host's page, so a stale chunk is not recovered for the
  // customer. Telling them to reload is then the only way out: the support screen is lazy-loaded
  // like every other, so it would fail on the very same chunk and leave them going in circles.
  const needsManualReload = !error && isEmbedded() && isChunkLoadError(routeError);
  const walletArea = isWalletArea(pathname);

  // This screen is the router's errorElement, so it is the only place where the error that broke
  // the render is still available. Report it before it is discarded — otherwise the failure exists
  // nowhere but in the customer's browser console.
  useEffect(() => {
    if (hasReported.current) return;
    hasReported.current = true;

    // Screens navigate here with an explicit message. That path has no route of its own, so the
    // router reports a 404 that says nothing about what actually went wrong — report the message.
    const reportedError = error ? Object.assign(new Error(error), { name: 'HandledError' }) : routeError;
    if (reportedError == null) return;

    reportClientError(reportedError, pathname, user?.accountId);

    // A chunk left stale by a deploy recovers on its own once the app reloads. React hands the
    // failed import to this boundary, so this is where it can be caught — a window listener never
    // sees it.
    if (!error && isChunkLoadError(routeError)) reloadOnceForChunkError(routeError);
    // The account is listed for completeness only. The report goes out once, as soon as the failure
    // is known, so a session that finishes loading after that no longer reaches it — waiting for
    // one would risk losing the report on a page that is already breaking.
  }, [routeError, error, pathname, user?.accountId]);

  useLayoutOptions({});

  return (
    <>
      <StyledVerticalStack center gap={5} marginY={5}>
        <div>
          <h2 className="text-dfxBlue-800">{translate('screens/error', 'Oh, sorry, something went wrong')}</h2>
          <p className="text-dfxGray-700">
            {shownMessage ??
              (needsManualReload
                ? translate(
                    'screens/error',
                    'Please reload this page. If this problem persists, please contact our support.',
                  )
                : translate(
                    'screens/error',
                    'Please return to the previous page. If this problem persists, please contact our support.',
                  ))}
          </p>
        </div>

        {!needsManualReload && walletArea && (
          // The wallet is a product of its own: its error page leads back into the wallet, not to the main app.
          <StyledButton
            label={translate('screens/home', 'Back to wallet')}
            color={StyledButtonColor.GRAY_OUTLINE}
            onClick={() => navigate(WALLET_ROOT)}
          />
        )}
        {!needsManualReload && !walletArea && (
          <StyledButton
            icon={IconVariant.HELP}
            label={translate('navigation/links', 'Support')}
            color={StyledButtonColor.GRAY_OUTLINE}
            onClick={() => navigate('/support')}
          />
        )}
      </StyledVerticalStack>
    </>
  );
}
