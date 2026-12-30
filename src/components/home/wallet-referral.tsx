import { CreateRecommendation, Recommendation, RecommendationStatus, Referral, Utils, useUser } from '@dfx.swiss/react';
import { useContext, useEffect, useId, useRef, useState, type JSX, type ReactNode } from 'react';
import { useForm, type UseFormRegisterReturn } from 'react-hook-form';
import { useSettingsContext } from '../../contexts/settings.context';
import { recommendationRules, useRecommendationList } from '../../hooks/recommendation-list.hook';
import { invitationLink, referralLink } from '../../util/referral-link';
import { formatSwissDate } from '../../util/utils';
import { COPY_FAILED, COPY_FEEDBACK_MS, writeClipboard } from './wallet/passkey-copy';
import { GlassDesignContext } from './wallet/passkey-glass/context';
import { GlassReveal } from './wallet/passkey-glass/reveal';
import PasskeySheet, { SheetPageContext } from './wallet/passkey-sheet';
import { WalletReferralSkeleton } from './wallet-referral-skeleton';

// The referral link and the invitations of the DFX account on the passkey wallet's own page /wallet/referral (switch
// walletReferral). It is the referral and recommendation system of the account page (/account), with the same fields,
// words, links and requests, in the design of the wallet. It runs on the DFX API, so it lives outside the wallet folder:
// connect-wrapper.tsx hands it to the wallet, which shows it only over the wallet's own DFX session (WalletReferralSlot).
// It keeps nothing on the device. The DFX API decides who may invite whom and answers a refusal; the page shows it.

// The minimum KYC level of the recommendations, copied from the account page (account.screen.tsx, isKycLevel50), which
// shows the recommendations only from this level: a declared deviation of "Where the logic lives" (pull request #2181).
// It goes once the DFX API says itself whether the account may invite (for example a field of GET /v2/user/ref).
const RECOMMENDATION_KYC_LEVEL = 50;

export const NOT_VERIFIED = 'Invitations and your referral link are available once your account is verified.';

// The known refusals of POST recommendation (HTTP 400, English text of the DFX API) and the sentence each shows. The page
// checks none of these rules itself; an unknown message shows as the API sent it, as on the account page.
export const RECOMMENDATION_ERRORS: Record<string, string> = {
  'Missing KYC': 'For an invitation, your account must be verified first.',
  'Trade approval date missing': 'For an invitation, your account must be approved for trading first.',
  'Trade history required': 'For an invitation, you first need a purchase or sale with DFX.',
  'Account is already approved': 'This account is already approved.',
  'Another active recommendation for this account exists': 'There is already an active invitation for this account.',
  'Another active recommendation for this mail exists':
    'There is already an active invitation for this e-mail address.',
  'Max amount of recommendations for this mail reached':
    'This e-mail address has reached the maximum number of invitations.',
};

// The colour of each status: created and pending yellow, completed green, expired neutral, rejected red.
const STATUS_TONE: Record<RecommendationStatus, string> = {
  [RecommendationStatus.CREATED]: 'bg-[#fcf6e1] text-dfxYellow-700',
  [RecommendationStatus.PENDING]: 'bg-[#fcf6e1] text-dfxYellow-700',
  [RecommendationStatus.COMPLETED]: 'bg-dfxGreen-50 text-dfxGreen-300',
  [RecommendationStatus.EXPIRED]: 'bg-dfxGray-400 text-dfxGray-800',
  [RecommendationStatus.REJECTED]: 'bg-[#f7ecef] text-dfxRedBlue-400',
};

const card = 'overflow-hidden rounded-[16px] bg-dfxGray-300';
// The heading of a group: closer to the page title for the first group, as the settings sheet has it.
const groupHeading = (first: boolean) =>
  `mb-2 ${first ? 'mt-3' : 'mt-6'} text-sm font-semibold leading-[1.43] text-dfxGray-800`;
const rowLine = 'flex min-h-[60px] w-full items-center gap-3 border-dfxGray-400 px-4 py-2 text-left [&+*]:border-t';
const rowButton = `${rowLine} border-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800`;
const primary =
  'min-h-[52px] w-full rounded-[12px] bg-dfxBlue-800 px-4 text-base font-semibold text-white disabled:bg-dfxGray-400 disabled:text-dfxGray-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800';
const requestButton =
  'grid min-h-11 place-items-center rounded-[12px] px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800 disabled:opacity-60';
// The fields of the sheet look like the wallet's other fields (PasskeyPasswordField of passkey-password.tsx): a label of
// its own, 8 px above a 52 px input in regular weight, and the error under the input, linked to it.
const field =
  'h-[52px] w-full rounded-[12px] border bg-white px-4 text-base font-normal leading-[1.5] text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800';

function InviteField({
  id,
  label,
  placeholder,
  error,
  input,
  type = 'text',
}: {
  id: string;
  label: string;
  placeholder: string;
  error?: string;
  input: UseFormRegisterReturn;
  type?: 'text' | 'email';
}): JSX.Element {
  const glass = useContext(GlassDesignContext);
  return (
    <div className="mt-4 grid gap-2 text-left">
      <label
        htmlFor={id}
        className={`text-sm font-semibold leading-[1.43] ${glass ? 'text-dfxGray-800' : 'text-dfxBlue-800'}`}
      >
        {label}
      </label>
      <input
        id={id}
        type={type}
        inputMode={type === 'email' ? 'email' : undefined}
        autoCapitalize={type === 'email' ? 'none' : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={`${field} ${error ? 'border-dfxRedBlue-400' : 'border-dfxGray-500 focus-visible:border-dfxBlue-800'}`}
        {...input}
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm leading-[1.43] text-dfxRedBlue-400">
          {error}
        </p>
      )}
    </div>
  );
}

type PageState =
  { status: 'loading' } | { status: 'failed' } | { status: 'loaded'; referral?: Referral; level50: boolean };

function Disclosure({ open }: { open: boolean }): JSX.Element {
  const glass = useContext(GlassDesignContext);
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={`h-[18px] w-[18px] shrink-0 text-dfxBlue-400 ${glass ? 'passkey-turn' : open ? 'rotate-180' : ''}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

// A copy control of the page: it copies at once (inside the tap) and says afterwards, visibly and to screen readers,
// whether the value is on the clipboard.
function CopyControl({ value, label }: { value: string; label: string }): JSX.Element {
  const { translate } = useSettingsContext();
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy(): Promise<void> {
    clearTimeout(timer.current);
    const ok = await writeClipboard(value);
    setState(ok ? 'copied' : 'failed');
    timer.current = setTimeout(() => setState('idle'), COPY_FEEDBACK_MS);
  }

  const name =
    state === 'copied'
      ? translate('screens/home', 'Copied')
      : state === 'failed'
        ? translate('screens/home', COPY_FAILED)
        : label;
  return (
    <>
      <button
        type="button"
        aria-label={name}
        title={name}
        onClick={() => void copy()}
        className={`grid h-11 w-11 shrink-0 place-items-center rounded-[12px] bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800 ${
          state === 'failed' ? 'text-dfxRedBlue-400' : 'text-dfxBlue-800'
        }`}
      >
        <svg
          viewBox="0 0 24 24"
          className="h-5 w-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path
            d={
              state === 'copied'
                ? 'M5 12l5 5 9-10'
                : state === 'failed'
                  ? 'M12 7v6M12 17h.01'
                  : 'M9 9h10v10H9zM5 15V5h10'
            }
          />
        </svg>
      </button>
      <span role="status" className="sr-only">
        {state === 'idle' ? '' : name}
      </span>
    </>
  );
}

// The open part of a row: a white box of label and value lines, the value right, semibold and shortened. In the glass
// design the lines unfold inside the card itself, like every other row of the wallet that opens.
function Details({ id, open, children }: { id: string; open: boolean; children: ReactNode }): JSX.Element | null {
  const glass = useContext(GlassDesignContext);
  if (glass) {
    return (
      <GlassReveal id={id} open={open} late>
        <dl className="px-4 pb-2">{children}</dl>
      </GlassReveal>
    );
  }
  if (!open) return null;
  return (
    <dl id={id} className="mx-3 mb-3 rounded-[12px] border border-dfxGray-400 bg-white px-3">
      {children}
    </dl>
  );
}

// `keepFrom`: the position from which the end of the value always shows whole (a code, or the code at the end of an
// invitation link); only the part before it is shortened, so the value is shortened once, in the middle, never at its
// end. Its copy control stays beside it: where both do not fit beside the label (a narrow phone), they move below the
// label together instead of covering it. A value without `keepFrom` is shortened at its end, as the draft has it.
function Detail({
  label,
  value,
  copy,
  keepFrom,
}: {
  label: string;
  value: string;
  copy?: ReactNode;
  keepFrom?: number;
}): JSX.Element {
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-x-3 border-dfxGray-400 py-1 text-sm leading-[1.43] [&+div]:border-t">
      <dt className="shrink-0">{label}</dt>
      {keepFrom !== undefined ? (
        <dd className="flex flex-1 items-center justify-end gap-3 font-semibold">
          <span className="flex min-w-0 flex-1 justify-end" title={value}>
            <span className="w-0 flex-1 truncate text-right">{value.slice(0, keepFrom)}</span>
            <span className="shrink-0 whitespace-nowrap">{value.slice(keepFrom)}</span>
          </span>
          {copy}
        </dd>
      ) : (
        <dd className="min-w-0 flex-1 truncate text-right font-semibold" title={value}>
          {value}
        </dd>
      )}
    </div>
  );
}

export default function WalletReferral(): JSX.Element {
  const { translate, translateError } = useSettingsContext();
  const { getUser, getRef } = useUser();
  const list = useRecommendationList();
  const idBase = useId();

  const [state, setState] = useState<PageState>({ status: 'loading' });
  const [open, setOpen] = useState<string>();
  const [inviting, setInviting] = useState(false);
  const attempt = useRef(0);
  // The sheet gives the focus back to the button that opened it, also where a tap does not focus a button.
  const createButton = useRef<HTMLButtonElement>(null);

  const glass = useContext(GlassDesignContext);
  const t = (key: string) => translate('screens/home', key);
  const r = (key: string) => translate('screens/recommendation', key);
  const apiText = (message: string) => {
    const known = RECOMMENDATION_ERRORS[message];
    return known ? r(known) : message;
  };

  // The account's user (its KYC level), its ref data and, from KYC level 50 as on the account page, its
  // recommendations: all from the DFX session the wallet signed in, loaded anew on every opening of the page.
  async function load(): Promise<void> {
    const own = ++attempt.current;
    setState({ status: 'loading' });
    try {
      const [user, referral] = await Promise.all([getUser(), getRef()]);
      const level50 = (user?.kyc.level ?? 0) >= RECOMMENDATION_KYC_LEVEL;
      const listed = level50 ? await list.load() : true;
      if (own !== attempt.current) return;
      setState(listed ? { status: 'loaded', referral, level50 } : { status: 'failed' });
    } catch {
      if (own === attempt.current) setState({ status: 'failed' });
    }
  }

  useEffect(() => {
    void load();
    return () => {
      attempt.current += 1;
    };
  }, []);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isValid },
  } = useForm<CreateRecommendation>({ mode: 'onTouched' });
  const rules = recommendationRules() as Record<keyof CreateRecommendation, Parameters<typeof register>[1]>;

  function openInvite(): void {
    list.clearError();
    setInviting(true);
  }

  function closeInvite(): void {
    setInviting(false);
    reset();
    list.clearError();
  }

  // An empty e-mail field sends no address, as the untouched field of the account page sends none.
  function submitInvite({ recommendedAlias, recommendedMail }: CreateRecommendation): void {
    void list.create({ recommendedAlias, ...(recommendedMail ? { recommendedMail } : {}) }, closeInvite);
  }

  // A reload after an action that failed is no empty list: the page shows the failure with Try again.
  if (state.status === 'loading') return <WalletReferralSkeleton />;
  if (state.status === 'failed' || (state.level50 && list.loadFailed)) {
    return (
      <div className={`grid gap-4${glass ? '' : ' px-4 pt-4'}`} data-testid="wallet-referral-failed">
        <div role="alert" className="rounded-[16px] bg-[#f7ecef] p-3 text-left text-dfxRedBlue-400">
          <strong className="mb-1 block text-base font-semibold leading-[24px]">{t('DFX could not be reached')}</strong>
          <p className="text-sm font-normal leading-[20px] text-dfxBlue-800">
            {t('Your wallet is fine. Try again in a moment.')}
          </p>
        </div>
        <button type="button" className={primary} onClick={() => void load()}>
          {t('Try again')}
        </button>
      </div>
    );
  }

  const { referral, level50 } = state;
  const code = referral?.code;

  // Not verified yet (no ref code and below KYC level 50, the conditions of the account page): only the hint. It offers
  // no way to the KYC: the wallet leads nowhere into the main app, and a way to a KYC page of the wallet itself is
  // added together with that page.
  if (!code && !level50) {
    return (
      <div className={glass ? undefined : 'px-4'}>
        <p
          className="mt-3 rounded-[16px] bg-dfxBlue-100 px-4 py-[14px] text-base leading-[1.5] text-dfxBlue-800"
          data-testid="wallet-referral-not-verified"
        >
          {r(NOT_VERIFIED)}
        </p>
      </div>
    );
  }

  const toggle = (id: string) => setOpen((current) => (current === id ? undefined : id));
  const statsOpen = open === 'stats';
  // The sheet shows only the refusal of the invitation, never that of a confirm or reject.
  const createError = inviting ? list.createError : undefined;

  const inviteForm = (
    <form noValidate className={glass ? 'flex flex-1 flex-col' : undefined} onSubmit={handleSubmit(submitInvite)}>
      <p className={glass ? 'passkey-lead' : 'text-base leading-[1.5] text-dfxGray-800'}>
        {r('Who would you like to invite?')}
      </p>
      {/* The glass design groups the two fields in one white card. */}
      <div className={glass ? 'passkey-step-card mt-3 px-4 pb-4' : undefined}>
        <InviteField
          id={`${idBase}-name`}
          label={t('Name')}
          placeholder={translate('screens/kyc', 'John Doe')}
          error={errors.recommendedAlias?.message && translateError(errors.recommendedAlias.message)}
          input={register('recommendedAlias', rules.recommendedAlias)}
        />
        <InviteField
          id={`${idBase}-mail`}
          type="email"
          label={t(glass ? 'Email (optional)' : 'Email')}
          placeholder={translate('screens/kyc', 'example@mail.com')}
          error={errors.recommendedMail?.message && translateError(errors.recommendedMail.message)}
          input={register('recommendedMail', rules.recommendedMail)}
        />
      </div>
      {createError && (
        <p
          role="alert"
          className="mt-4 break-words rounded-[12px] bg-[#f7ecef] px-4 py-3 text-sm leading-[1.43] text-dfxRedBlue-400"
        >
          {apiText(createError)}
        </p>
      )}
      <div className={glass ? 'passkey-step-actions passkey-step-foot grid' : 'mt-5'}>
        <button
          type="submit"
          className={`${primary} grid place-items-center`}
          disabled={!isValid || list.creating}
          aria-busy={list.creating || undefined}
        >
          {r('Create Invitation')}
        </button>
      </div>
    </form>
  );

  // The glass design invites on a page of its own: its bar has the title and the way back.
  if (glass && inviting) {
    return (
      <SheetPageContext.Provider value>
        <PasskeySheet title={r('Create Invitation')} onClose={closeInvite} onBack={closeInvite} busy={list.creating}>
          {inviteForm}
        </PasskeySheet>
      </SheetPageContext.Provider>
    );
  }

  const heading = (first: boolean) => (glass ? 'passkey-step-label' : groupHeading(first));
  const factLabel = `min-w-0 flex-1 ${glass ? 'text-sm font-semibold text-dfxGray-800' : 'text-base font-medium'}`;
  const createInvitation = (
    <button
      ref={createButton}
      type="button"
      className={`${primary} ${glass ? '' : !code && list.pendingRequests.length === 0 ? 'mt-3' : 'mt-5'}`}
      onClick={openInvite}
      disabled={list.processingId !== undefined}
    >
      {r('Create Invitation')}
    </button>
  );

  return (
    <div className={glass ? 'flex flex-1 flex-col' : 'px-4'} data-testid="wallet-referral">
      {referral && code && (
        <>
          <h2 className={heading(true)}>{t(glass ? 'Your referral link' : 'Referral')}</h2>
          <div className={card}>
            <div className={`${rowLine} pr-2`}>
              <span className={factLabel}>{t('Referral link')}</span>
              <span className={`shrink-0 ${glass ? 'font-mono text-sm' : 'font-semibold'}`}>{code}</span>
              <CopyControl value={referralLink(code)} label={r('Copy referral link')} />
            </div>
            <div className={rowLine}>
              <span className={factLabel}>{t('Referral commission')}</span>
              <span className={`shrink-0 font-semibold${glass ? ' text-sm' : ''}`}>
                {(referral.commission * 100).toFixed(2)}%
              </span>
            </div>
            <button
              type="button"
              className={rowButton}
              aria-expanded={statsOpen}
              aria-controls={`${idBase}-stats`}
              onClick={() => toggle('stats')}
            >
              <span className={`min-w-0 flex-1 text-base ${glass ? 'font-semibold' : 'font-medium'}`}>
                {t('Your referral stats')}
              </span>
              <Disclosure open={statsOpen} />
            </button>
            <Details id={`${idBase}-stats`} open={statsOpen}>
              <Detail label={t('Volume')} value={`${Utils.formatAmount(referral.volume)} EUR`} />
              <Detail label={t('Credit')} value={`${Utils.formatAmount(referral.credit)} EUR`} />
              <Detail label={t('Paid credit')} value={`${Utils.formatAmount(referral.paidCredit)} EUR`} />
              <Detail label={t('User count')} value={referral.userCount.toString()} />
              <Detail label={t('Active user count')} value={referral.activeUserCount.toString()} />
            </Details>
          </div>
        </>
      )}

      {level50 && (
        <>
          {list.pendingRequests.length > 0 && (
            <>
              <h2 className={heading(!code)}>{r('Pending Requests')}</h2>
              <div className="grid gap-3">
                {list.pendingRequests.map((request) => (
                  <PendingRequest
                    key={request.id}
                    request={request}
                    processing={list.processingId === request.id}
                    confirming={list.confirming}
                    disabled={list.processingId !== undefined}
                    error={list.errorId === request.id && list.error !== undefined ? apiText(list.error) : undefined}
                    onAct={(confirm) => void list.act(request, confirm)}
                  />
                ))}
              </div>
            </>
          )}

          {/* Above the invitations, so it stays in reach however many there are; the first thing on the page without a
              ref code and requests, at the distance of a first group. The glass design holds it at the lower edge. */}
          {!glass && createInvitation}

          {list.invitations.length > 0 && (
            <>
              <h2 className={heading(false)}>{r('Your Invitations')}</h2>
              <div className={card}>
                {list.invitations.map((invitation) => {
                  const id = `invitation-${invitation.id}`;
                  const shown = open === id;
                  const codeLink =
                    shown && invitation.code
                      ? { code: invitation.code, link: invitationLink(invitation.code) }
                      : undefined;
                  return (
                    <div key={invitation.id} className="border-dfxGray-400 [&+div]:border-t">
                      <button
                        type="button"
                        className={rowButton}
                        aria-expanded={shown}
                        aria-controls={`${idBase}-${id}`}
                        onClick={() => toggle(id)}
                      >
                        <span className="min-w-0 flex-1 break-words text-base font-medium">
                          {invitation.name ?? ''}
                        </span>
                        <span
                          className={`inline-flex shrink-0 ${
                            glass ? 'rounded-full' : 'rounded-[6px]'
                          } px-2 py-1 text-xs font-semibold leading-[1.33] ${STATUS_TONE[invitation.status]}`}
                        >
                          {r(invitation.status)}
                        </span>
                        <Disclosure open={shown} />
                      </button>
                      <Details id={`${idBase}-${id}`} open={shown}>
                        {invitation.mail && <Detail label={t('Email')} value={invitation.mail} />}
                        {codeLink && (
                          <>
                            <Detail
                              label={r('Code')}
                              value={codeLink.code}
                              keepFrom={0}
                              copy={<CopyControl value={codeLink.code} label={r('Copy code')} />}
                            />
                            <Detail
                              label={translate('screens/payment', 'Link')}
                              value={codeLink.link}
                              keepFrom={codeLink.link.lastIndexOf('=') + 1}
                              copy={<CopyControl value={codeLink.link} label={t('Copy link')} />}
                            />
                          </>
                        )}
                        {invitation.expirationDate && (
                          <Detail
                            label={translate('screens/payment', 'Expiry date')}
                            value={formatSwissDate(invitation.expirationDate)}
                          />
                        )}
                      </Details>
                    </div>
                  );
                })}
              </div>
            </>
          )}
          {glass && <div className="passkey-step-actions passkey-step-foot grid">{createInvitation}</div>}
        </>
      )}

      {inviting && (
        <PasskeySheet
          title={r('Create Invitation')}
          // While the DFX API creates the invitation the sheet stays open: Escape and a tap beside it do nothing, as the
          // X is held, so the answer, a refusal too, shows in the sheet.
          onClose={() => {
            if (!list.creating) closeInvite();
          }}
          busy={list.creating}
          returnFocus={createButton.current}
        >
          {inviteForm}
        </PasskeySheet>
      )}
    </div>
  );
}

// A busy button keeps its label, disabled and aria-busy, like Continue on the send page: a spinner on these buttons is
// hard to see and leaves the button without a name.
function PendingRequest({
  request,
  processing,
  confirming,
  disabled,
  error,
  onAct,
}: {
  request: Recommendation;
  processing: boolean;
  confirming: boolean;
  disabled: boolean;
  error?: string;
  onAct: (confirm: boolean) => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const glass = useContext(GlassDesignContext);
  const a = (key: string) => translate('general/actions', key);
  const confirm = (
    <button
      key="confirm"
      type="button"
      className={`${requestButton} bg-dfxBlue-800 text-white`}
      disabled={disabled}
      aria-busy={(processing && confirming) || undefined}
      onClick={() => onAct(true)}
    >
      {a('Confirm')}
    </button>
  );
  const reject = (
    <button
      key="reject"
      type="button"
      className={glass ? 'passkey-step-button' : `${requestButton} border border-dfxGray-500 bg-white text-dfxBlue-800`}
      disabled={disabled}
      aria-busy={(processing && !confirming) || undefined}
      onClick={() => onAct(false)}
    >
      {a('Reject')}
    </button>
  );
  return (
    <section aria-label={request.name} className="rounded-[16px] bg-dfxGray-300 p-4">
      <b className="block break-words text-base font-semibold">{request.name}</b>
      {request.mail && <span className="block break-all text-sm leading-[1.43] text-dfxBlue-400">{request.mail}</span>}
      <div className="mt-3 grid grid-cols-2 gap-2">{glass ? [reject, confirm] : [confirm, reject]}</div>
      {error && (
        <p role="alert" className="mt-2 break-words text-sm leading-[1.43] text-dfxRedBlue-400">
          {error}
        </p>
      )}
    </section>
  );
}
