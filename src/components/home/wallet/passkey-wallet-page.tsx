import { PropsWithChildren, useEffect, useRef } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';

interface PasskeyWalletPageProps {
  // Already translated: it is the visible heading and the start of the document title.
  title: string;
  busy?: boolean;
  titleInContent?: boolean;
  fit?: boolean;
  onBack: () => void;
}

// One wallet subpage (Receive, Send and the flows behind them). The page names itself in the document
// title and moves focus to its heading, so a screen reader announces the new page after navigation.
export default function PasskeyWalletPage({
  title,
  busy,
  titleInContent = false,
  fit = false,
  onBack,
  children,
}: PropsWithChildren<PasskeyWalletPageProps>): JSX.Element {
  const { translate } = useSettingsContext();
  const section = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    // The heading is mounted when this runs.
    const target = titleInContent ? section.current?.querySelector<HTMLHeadingElement>('h1') : heading.current;
    target?.focus();
  }, [titleInContent]);

  useEffect(() => {
    const previous = document.title;
    document.title = `${title} · DFX ${translate('screens/home', 'Wallet')}`;
    return () => {
      document.title = previous;
    };
  }, [title]);

  return (
    <section
      ref={section}
      aria-labelledby="passkey-wallet-page-title"
      className={`${fit ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : ''} text-left text-dfxBlue-800`}
    >
      <div className="relative z-10 flex items-center gap-2 py-3">
        <button
          className="grid min-h-[44px] min-w-[44px] place-items-center rounded focus-visible:outline focus-visible:outline-2"
          aria-label={translate('screens/home', 'Back')}
          disabled={busy}
          onClick={onBack}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="h-6 w-6"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M15 6l-6 6 6 6" />
          </svg>
        </button>
        {!titleInContent ? (
          <h1
            id="passkey-wallet-page-title"
            ref={heading}
            tabIndex={-1}
            className="text-[20px] font-bold focus:outline-none"
          >
            {title}
          </h1>
        ) : null}
      </div>
      <div className={fit ? 'flex min-h-0 flex-1 flex-col pb-2' : 'pb-8'}>{children}</div>
    </section>
  );
}
