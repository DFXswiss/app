import type { JSX } from 'react';
import { StyledLink } from '@dfx.swiss/react-components';
import { Trans } from 'react-i18next';
import { url } from 'src/util/utils';

interface UnknownRecipientHintProps {
  recipient: string;
}

// Renders the name itself and ignores the inner text Trans hands over for the <strong> tag.
function RecipientName({ name }: { name: string; children?: React.ReactNode }): JSX.Element {
  return <strong>{name}</strong>;
}

// The recipient is what the visitor typed or what a shared link put into the address bar. It never
// goes through i18next: Trans interpolates the text again after it parsed its <strong> and <link>
// tags, so a name passed in the values that reads `{{supportLink}}` was replaced by that (empty) value.
// The name is rendered by its own component and stays exactly what was typed.
export function UnknownRecipientHint({ recipient }: UnknownRecipientHintProps): JSX.Element {
  return (
    <p className="text-dfxGray-800 text-sm">
      <Trans
        i18nKey="general/errors.invoice"
        defaults="DFX does not recognize a recipient with the name <strong>{{recipient}}</strong>. This service can only be used for recipients who have an active account with DFX and are activated for the invoicing service. If you wish to register as a recipient with DFX, please contact support at <link>{{supportLink}}</link>."
        values={{ recipient: '', supportLink: '' }}
        components={{
          strong: <RecipientName name={recipient} />,
          link: <StyledLink label={`app.dfx.swiss/support`} url={url({ path: '/support' })} dark />,
        }}
      />
    </p>
  );
}
