import type { JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';

// Switch walletSourceLinks: the public source code of the wallet on its login card, so that a visitor of /wallet finds
// it without a wallet (the open wallet has the same links in its settings). Each repository opens on github.com in a
// new tab, another site, not the main app; the targets are literals so that wallet-no-main-app-links.test.ts reads them.
export default function PasskeySourceLinks(): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const link =
    'inline-flex min-h-11 items-center text-sm leading-[1.43] text-dfxBlue-800 underline focus-visible:outline focus-visible:outline-2';
  return (
    <nav
      aria-label={t('Open source')}
      data-testid="passkey-source-links"
      className="flex flex-wrap justify-center gap-x-4"
    >
      <a className={link} href="https://github.com/DFXswiss/app" target="_blank" rel="noopener noreferrer">
        {t('Source code of the wallet app')}
      </a>
      <a className={link} href="https://github.com/DFXswiss/wallet-api" target="_blank" rel="noopener noreferrer">
        {t('Source code of the wallet API')}
      </a>
    </nav>
  );
}
