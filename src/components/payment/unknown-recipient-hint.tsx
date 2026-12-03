import { StyledLink } from '@dfx.swiss/react-components';
import { Trans } from 'react-i18next';
import { url } from 'src/util/utils';

interface UnknownRecipientHintProps {
  recipient: string;
}

// The recipient is what the visitor typed or what a shared link put into the address bar. The app
// interpolates values unescaped, and Trans parses the result for its own <strong> and <link> tags, so
// the value is escaped here and unescaped again only as text: a tag in it stays visible text.
export function UnknownRecipientHint({ recipient }: UnknownRecipientHintProps): JSX.Element {
  return (
    <p className="text-dfxGray-800 text-sm">
      <Trans
        i18nKey="general/errors.invoice"
        defaults="DFX does not recognize a recipient with the name <strong>{{recipient}}</strong>. This service can only be used for recipients who have an active account with DFX and are activated for the invoicing service. If you wish to register as a recipient with DFX, please contact support at <link>{{supportLink}}</link>."
        values={{ recipient, supportLink: '' }}
        tOptions={{ interpolation: { escapeValue: true } }}
        shouldUnescape
        components={{
          strong: <strong />,
          link: <StyledLink label={`app.dfx.swiss/support`} url={url({ path: '/support' })} dark />,
        }}
      />
    </p>
  );
}
