import { StyledButton, StyledButtonColor, StyledButtonWidth, StyledVerticalStack } from '@dfx.swiss/react-components';
import { PropsWithChildren, useState } from 'react';
import { useSettingsContext } from 'src/contexts/settings.context';
import {
  getPendingUrlLogin,
  keepCurrentLogin,
  LoginIdentity,
  PendingUrlLogin,
  switchToUrlLogin,
} from 'src/util/url-login';

const SECTION = 'components/url-login';

/**
 * Holds the app while a link that logs in to another account waits for the visitor's decision (url-login.ts): keep
 * the current account and continue without the link, or switch and load the link as a new launch.
 */
export function UrlLoginGate({ children }: PropsWithChildren): JSX.Element {
  const [pending, setPending] = useState(getPendingUrlLogin);

  if (!pending) return <>{children}</>;

  function keep() {
    keepCurrentLogin();
    setPending(undefined);
  }

  return <UrlLoginPrompt pending={pending} onKeep={keep} />;
}

function UrlLoginPrompt({ pending, onKeep }: { pending: PendingUrlLogin; onKeep: () => void }): JSX.Element {
  const { translate } = useSettingsContext();

  return (
    <section aria-labelledby="url-login-title" className="p-6 max-w-md mx-auto text-left">
      <StyledVerticalStack full center gap={6}>
        <h2 id="url-login-title" className="text-lg font-semibold text-dfxBlue-800">
          {translate(SECTION, 'Switch account?')}
        </h2>
        <p className="text-dfxBlue-800">
          {translate(
            SECTION,
            'This link signs you in to another DFX account. Your current account stays signed in unless you switch.',
          )}
        </p>
        <Identity label={translate(SECTION, 'Signed in now')} identity={pending.current} />
        <Identity label={translate(SECTION, 'Account in the link')} identity={pending.target} />
        <StyledButton
          label={translate(SECTION, 'Keep current account')}
          onClick={onKeep}
          width={StyledButtonWidth.FULL}
          color={StyledButtonColor.BLUE}
        />
        <StyledButton
          label={translate(SECTION, 'Switch account')}
          onClick={switchToUrlLogin}
          width={StyledButtonWidth.FULL}
          color={StyledButtonColor.STURDY_WHITE}
        />
      </StyledVerticalStack>
    </section>
  );
}

function Identity({ label, identity }: { label: string; identity: LoginIdentity }): JSX.Element {
  const { translate } = useSettingsContext();

  return (
    <div className="w-full text-dfxBlue-800">
      <p className="text-sm text-dfxGray-700">{label}</p>
      {identity.address && <p className="font-semibold break-all">{identity.address}</p>}
      {identity.account !== undefined && (
        <p className="text-sm">{translate(SECTION, 'Account {{account}}', { account: identity.account })}</p>
      )}
    </div>
  );
}
