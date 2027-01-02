import {
  createContext,
  PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type ReactNode,
} from 'react';
import { useLayoutContext } from '../../../contexts/layout.context';
import { useSettingsContext } from '../../../contexts/settings.context';
import { GlassDesignContext } from './passkey-glass/context';

// The heading of the page, which takes the focus when a step of the page has no field.
export const WALLET_PAGE_TITLE = 'passkey-wallet-page-title';

interface PasskeyWalletPageProps {
  // Already translated. Accessible page name and the start of the document title.
  title: string;
  // Visible heading when it should differ from the accessible page name. Omit to show the title.
  heading?: string;
  busy?: boolean;
  titleInContent?: boolean;
  fit?: boolean;
  // The wallet's buy page /wallet/buy (owner decision of 2026-12-17): Back as a round 40px button with a navy ring, no
  // fill.
  ringBack?: boolean;
  onBack: () => void;
  // Told every change of the hold of a step (SendPageStep.setBusy).
  onBusy?: (busy: boolean) => void;
}

// Send steps report an English source key and replace the route heading in this bar.
// `null` removes the bar (the sent result has none). `undefined` restores the route heading.
// `inset` drops the camera flush and uses the desk stage inset. A step may replace Back.
// `title` names a step without a bar in the document title, already translated: the sent result shows its own heading,
// which says more than «Payment sent» once the outcome is open or the payment is being or was cancelled.
export interface SendPageStep {
  report: (heading: string | null | undefined, options?: { inset?: boolean; title?: string }) => void;
  setBack: (handler: (() => void) | undefined) => void;
  barHidden: boolean;
  // A step after the camera shows (amount, review, the sent result): the Testnet notice of the page (switch
  // walletExpertMode) steps aside and the fitted stage keeps its height.
  formShown: boolean;
  // A step whose request changes something holds the page: its way back waits until the step's answer, so that result
  // (a refusal, the next step) is never left behind. Exactly these steps set it: Waystone's payment steps (checked or
  // confirmed); the support's e-mail step, while it saves the first address (Confirm) and while it signs in again and
  // reads the account after the merge mail (I have confirmed); the support's ticket form, while it sends a new ticket;
  // and the support's chat, while a message of the customer is on its way: the SDK shows it at once as Sent (with a
  // file, once it has read the file; the chat holds from Send until then) and settles it when the DFX API answered, as
  // received or as Not sent with Try again, and Try again of a message not sent waits for that answer. The SDK's send
  // resolves before the API answers, so the chat holds by the message's state, not by that call; the held way back
  // keeps a Not sent mark in view. Bitcoin's send holds the page through the desk's `busy` instead. The support's reads
  // do not set it (the account and the tickets read by the page of a new ticket, the list, the ticket of the chat, the
  // file of a message): they change nothing, and a page left before their answer drops it and reads again on the next
  // visit.
  setBusy?: (busy: boolean) => void;
  // A page that names itself after its content (a support ticket by its type, a step of the support's e-mail) names
  // the bar and the document title with an already translated text, and may put a note beside it (the ticket's
  // state). The heading takes the focus again, so a screen reader announces the new name. `undefined` restores the
  // route's title.
  name: (title: string | undefined, aside?: ReactNode) => void;
}

export const SendPageStepContext = createContext<SendPageStep | undefined>(undefined);

export function useSendPageStep(): SendPageStep | undefined {
  return useContext(SendPageStepContext);
}

// Shows the top of the app's scroll container when the caller opens, and again each time `step` changes: a page keeps one
// scroll position for all its steps, so a step opened from further down would show with its top cut off.
export function useStartAtTop(step?: string | null): void {
  // Undefined outside the app layout (an embedded component).
  const scrollRef = useLayoutContext()?.scrollRef;
  useEffect(() => {
    scrollRef?.current?.scrollTo?.(0, 0);
  }, [scrollRef, step]);
}

// One wallet subpage (Receive, Send and the flows behind them). The page names itself in the document
// title and moves focus to its heading, so a screen reader announces the new page after navigation.
export default function PasskeyWalletPage({
  title,
  heading: headingText,
  busy,
  titleInContent = false,
  fit = false,
  ringBack = false,
  onBack,
  onBusy,
  children,
}: PropsWithChildren<PasskeyWalletPageProps>): JSX.Element {
  const glass = useContext(GlassDesignContext);
  const { translate } = useSettingsContext();
  const section = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [stepHeading, setStepHeading] = useState<string | null | undefined>(undefined);
  const [stepInset, setStepInset] = useState(false);
  const [stepBack, setStepBackState] = useState<(() => void) | undefined>(undefined);
  const [stepBusy, setStepBusy] = useState(false);
  const setBusy = useCallback(
    (next: boolean) => {
      setStepBusy(next);
      onBusy?.(next);
    },
    [onBusy],
  );
  const sendBarHidden = stepHeading === null;
  const [stepTitle, setStepTitle] = useState<string>();
  const reportSendStep = useCallback(
    (next: string | null | undefined, options?: { inset?: boolean; title?: string }) => {
      setStepHeading(next);
      setStepInset(options?.inset === true || next === 'Check the payment' || next === null);
      setStepTitle(next === null ? options?.title : undefined);
    },
    [],
  );
  const setStepBack = useCallback((handler: (() => void) | undefined) => {
    // Store the handler. Passing it straight to setState would run it as an updater.
    setStepBackState(() => handler);
  }, []);
  const formShown = stepHeading !== undefined && stepInset;
  // The name a page gave itself (SendPageStep.name), already translated, and the note beside it.
  const [ownName, setOwnName] = useState<{ title: string; aside?: ReactNode }>();
  const nameStep = useCallback((next: string | undefined, aside?: ReactNode) => {
    setOwnName(next === undefined ? undefined : { title: next, aside });
  }, []);
  const sendPageStep = useMemo(
    () => ({
      report: reportSendStep,
      setBack: setStepBack,
      barHidden: sendBarHidden,
      formShown,
      setBusy,
      name: nameStep,
    }),
    [reportSendStep, setStepBack, sendBarHidden, formShown, setBusy, nameStep],
  );
  const shownTitle =
    ownName?.title ??
    (stepHeading === undefined
      ? title
      : stepHeading === null
        ? (stepTitle ?? translate('screens/home', 'Payment sent'))
        : translate('screens/home', stepHeading));
  const visibleHeading = ownName?.title ?? headingText ?? title;
  // The column is already inset by the page padding (--dfx-page-padding-*, 20px without the standalone
  // design). From sm, amount, review and the sent result move down by what the top padding lacks to the
  // 24px desktop inset (4px at 20px, none at the 24px of the standalone design). Camera stays put;
  // Receive has its own offset in wallet-transfer.css, from the same padding.
  const deskStageInset = stepHeading !== undefined && stepInset;
  const titleLeading = fit || (deskStageInset && stepHeading !== null);
  // aria-labelledby wins over aria-label, so a shorter visible heading names the page from the title alone.
  const splitName = headingText !== undefined && headingText !== title;

  // A page opened from a scrolled desk starts at the top, so a fitted page (Receive) fills the screen exactly
  // instead of keeping the desk's scroll offset.
  useStartAtTop();

  useEffect(() => {
    const target = titleInContent ? section.current?.querySelector<HTMLHeadingElement>('h1') : heading.current;
    target?.focus();
  }, [titleInContent, ownName?.title]);

  useEffect(() => {
    const previous = document.title;
    document.title = `${shownTitle} · DFX Web Wallet`;
    return () => {
      document.title = previous;
    };
  }, [shownTitle]);

  return (
    <SendPageStepContext.Provider value={sendPageStep}>
      <section
        ref={section}
        {...(splitName ? { 'aria-label': title } : { 'aria-labelledby': WALLET_PAGE_TITLE })}
        className={`passkey-page${fit ? ' flex min-h-0 flex-1 flex-col overflow-x-hidden' : ''}${
          deskStageInset ? ' sm:mt-[calc(24px_-_var(--dfx-page-padding-top,20px))]' : ''
        } text-left text-dfxBlue-800`}
      >
        {sendBarHidden ? null : (
          <div
            className={`passkey-page-head relative z-10 flex min-h-[52px] items-center gap-2 px-2${
              fit ? ' shrink-0' : ' max-sm:[.p-5_&]:-mx-[var(--dfx-page-padding-inline,1.25rem)]'
            }`}
          >
            <button
              data-glass={glass ? 'back' : undefined}
              className={
                ringBack
                  ? // Ring: navy #072440 at 28 %, 1.5px, inside the 40px circle (the hit area); disabled it fades.
                    'grid h-10 w-10 shrink-0 place-items-center rounded-full bg-transparent shadow-[inset_0_0_0_1.5px_rgba(7,36,64,0.28)] focus-visible:outline focus-visible:outline-2 disabled:opacity-40'
                  : 'grid h-11 w-11 place-items-center rounded-[12px] focus-visible:outline focus-visible:outline-2'
              }
              data-ring={ringBack || undefined}
              aria-label={translate('screens/home', 'Back')}
              disabled={busy || stepBusy}
              onClick={stepBack ?? onBack}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="h-[18px] w-[18px]"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M15 6l-6 6 6 6" />
              </svg>
            </button>
            {/* The title takes the wallet font on every page of this frame, whatever its content shows (the network
                choice, a camera, a form or only a note), so it never falls back to the regular weight of the app font. */}
            {!titleInContent ? (
              <h1
                id={WALLET_PAGE_TITLE}
                ref={heading}
                tabIndex={-1}
                aria-label={splitName && !ownName ? title : undefined}
                className={`text-[20px] font-bold [font-family:var(--passkey-font)] focus:outline-none${
                  titleLeading ? ' leading-[1.3]' : ''
                }${ownName ? ' min-w-0 flex-1 leading-[1.3] max-[359px]:text-[18px]' : ''}`}
              >
                {stepHeading === undefined ? visibleHeading : shownTitle}
              </h1>
            ) : null}
            {!titleInContent && ownName?.aside ? <span className="mr-3 shrink-0">{ownName.aside}</span> : null}
          </div>
        )}
        <div className={fit ? 'flex min-h-0 flex-1 flex-col' : 'pb-8'}>{children}</div>
      </section>
    </SendPageStepContext.Provider>
  );
}
