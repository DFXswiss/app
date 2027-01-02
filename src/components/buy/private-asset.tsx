import type { Asset } from '@dfx.swiss/react';
import { useState, type JSX } from 'react';
import { Trans } from 'react-i18next';
import { PrivateAssets } from '../../config/private-assets';
import { useSettingsContext } from '../../contexts/settings.context';
import { Button, Card } from '../design';

/** What stands in place of an offer for an asset DFX does not sell. */
export function PrivateAssetText({ asset }: { asset: Asset }): JSX.Element {
  const { translate } = useSettingsContext();
  const token = asset.name;
  const website = PrivateAssets[token];

  return (
    <Card>
      <div className="flex flex-col gap-ds-group">
        <p>
          {translate(
            'screens/home',
            'Unfortunately, DFX.swiss does not offer the purchase and sale of {{token}} tokens.',
            { token },
          )}{' '}
          {website ? (
            <Trans i18nKey={'screens/home.private'}>
              If you are still interested, you can visit the website{' '}
              <a className="underline" href={website.url}>
                {website.urlText}
              </a>{' '}
              using the button below.
            </Trans>
          ) : (
            translate('screens/home', 'If you are still interested, you can visit their website.')
          )}
        </p>
        {website && (
          <p>
            {translate(
              'screens/home',
              'The website allows you to interact with the {{name}} smart contract and trade {{symbol}} tokens. Please note that this is not an offer from DFX, it is not a recommendation and it is in no way a solicitation to trade. With this message DFX only points out that this technical possibility exists, nothing more. It is imperative that you inform yourself about all the details beforehand and always be aware that you are always trading on your own responsibility.',
              { symbol: token, name: website.name },
            )}
          </p>
        )}
      </div>
    </Card>
  );
}

export function PrivateAssetAction({ asset }: { asset: Asset }): JSX.Element | null {
  const { translate } = useSettingsContext();
  const [isLoading, setIsLoading] = useState(false);
  const website = PrivateAssets[asset.name];
  if (!website) return null;

  return (
    <Button
      loading={isLoading}
      onClick={() => {
        setIsLoading(true);
        window.open(website.url, '_self');
      }}
    >
      {translate('screens/home', 'Open website')}
    </Button>
  );
}
