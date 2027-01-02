import { useEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { formatBtc } from './passkey-bitcoin';
import PasskeyHardwareMultisig, { type OwnKeysStart } from './passkey-hardware-multisig';
import { KEYS_CHANGED, useOwnKeys } from './passkey-hardware-multisig-account';
import { AlertLine } from './passkey-hardware-multisig-parts';
import { useOnline } from './passkey-offline';
import type { OpenPasskey } from './passkey-session';
import { useSendPageStep, useStartAtTop } from './passkey-wallet-page';

// DFX Ultra: the separate high-security wallets beside the passkey wallet, each a 2-of-3 multisig. Two setups have a key
// of DFX (Bitcoin and Ethereum), two are of the user's own keys only (Bitcoin).
// This page explains the model and lets the customer choose a setup. It holds no rule of its own: who may sign
// what is enforced by wallet-api and the DFX co-signer; the texts only describe it. The setups with a key of DFX are
// explained and not activated yet. The wallets of own keys (passkey-hardware-multisig.tsx) are offered once wallet-api's
// answer names them (`ownKeys`, useOwnKeys); without it the page is as it was before them.

export type UltraSetup = 'two-devices' | 'device-and-passkey';

// The summary exists only with a chosen setup.
type OwnSetup = Extract<OwnKeysStart, string>;
type UltraStep =
  | { name: 'intro' }
  | { name: 'setup'; setup?: UltraSetup | OwnSetup }
  | { name: 'summary'; setup: UltraSetup }
  | { name: 'own'; start: OwnKeysStart };

const OWN_SETUPS: Record<OwnSetup, { title: string; text: string }> = {
  'three-devices': {
    title: 'Three BitBox02',
    text: 'Any two of three BitBox02 send. DFX holds no key of this wallet.',
  },
  'two-devices-and-wallet': {
    title: 'Two BitBox02 and this wallet',
    text: 'Two BitBox02 and your DFX Web Wallet hold one key each. Any two of them send. DFX holds no key of this wallet.',
  },
  existing: {
    title: 'Add an existing multisig wallet',
    text: 'A 2-of-3 wallet you use in another app already, by its descriptor.',
  },
};

function isOwnSetup(setup: UltraSetup | OwnSetup): setup is OwnSetup {
  return setup in OWN_SETUPS;
}

const SETUPS: UltraSetup[] = ['two-devices', 'device-and-passkey'];

const SETUP_TITLE: Record<UltraSetup, string> = {
  'two-devices': 'DFX key + two hardware wallets',
  'device-and-passkey': 'DFX key + one hardware wallet + your DFX Web Wallet',
};

const SETUP_TEXT: Record<UltraSetup, string> = {
  'two-devices':
    'Two independent hardware wallets, ideally from different makers: Ledger, Trezor or BitBox. Two devices from the same maker are allowed too. Different makers lower the risk that one fault or attack affects both keys.',
  'device-and-passkey': 'Your DFX Web Wallet takes the place of the second hardware wallet.',
};

const BELOW_STANDARD = 'This setup does not meet the recommended maximum security standard.';

// The three keys of each setup, in the order the summary lists them.
const SETUP_KEYS: Record<UltraSetup, string[]> = {
  'two-devices': [
    'Hardware wallet 1 (Ledger, Trezor or BitBox)',
    'Hardware wallet 2 (Ledger, Trezor or BitBox)',
    'DFX key',
  ],
  'device-and-passkey': ['Hardware wallet (Ledger, Trezor or BitBox)', 'Your DFX Web Wallet', 'DFX key'],
};

const RULES: { title: string; text: string }[] = [
  { title: 'Receive', text: 'Coins can always be sent to your Ultra wallet. Receiving needs no signature.' },
  { title: 'Send to any address', text: 'Both of your own keys sign. DFX does not sign transfers.' },
  {
    title: 'Sell with payout to your bank account',
    text: 'One of your keys signs together with DFX. DFX co-signs only a sale paid out to your own bank account.',
  },
];

const card = 'rounded-[16px] bg-dfxGray-300 p-4';
const stepHeading = 'mt-2 text-[20px] font-bold leading-[1.3] focus:outline-none';
const primary =
  'mt-6 min-h-[52px] w-full rounded-[12px] bg-dfxBlue-800 px-4 text-base font-semibold text-white disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800';
const secondary =
  'mt-3 min-h-[52px] w-full rounded-[12px] border border-dfxGray-500 bg-white px-4 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800';

function KeyChip({ label }: { label: string }): JSX.Element {
  return (
    <li className="flex min-h-11 flex-1 items-center justify-center rounded-[12px] bg-white px-2 text-center text-sm font-semibold leading-[1.43]">
      {label}
    </li>
  );
}

// The step before this one, for the Back button of the page; the explanation has none, so Back leaves Ultra.
function previousStep(step: UltraStep): UltraStep | undefined {
  if (step.name === 'summary') return { name: 'setup', setup: step.setup };
  if (step.name === 'setup') return { name: 'intro' };
  return undefined;
}

interface PasskeyUltraProps {
  session: OpenPasskey;
  // Whether a payment of an own-key wallet is being sent here, or its outcome shows: the desk keeps the page then.
  onHeld: (held: boolean) => void;
}

export default function PasskeyUltra({ session, onHeld }: PasskeyUltraProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string, params?: Record<string, string>) => translate('screens/home', key, params);
  const pageStep = useSendPageStep();
  const online = useOnline();
  const keys = useOwnKeys(session, online);
  // Own-key wallets show no balance and offer nothing without internet.
  const ownShown = keys.offered && online;
  const ownSetups = (Object.keys(OWN_SETUPS) as OwnSetup[]).filter(
    (setup) => setup !== 'two-devices-and-wallet' || session.keys !== undefined,
  );
  const [step, setStep] = useState<UltraStep>({ name: 'intro' });
  const [held, setHeld] = useState(false);
  // wallet-api offers the own-key wallets no longer: their views close, except the one of a payment that is being sent or
  // whose outcome shows.
  if (step.name === 'own' && !keys.offered && !held) setStep({ name: 'intro' });
  // How a payment ended whose view closed with the wallet, until the visitor goes on.
  const [ended, setEnded] = useState<string>();
  const heading = useRef<HTMLHeadingElement>(null);
  const opened = useRef(false);

  // On the first render the page heading takes the focus; each later step names itself by its own heading,
  // which every step renders; the views of the own-key wallets focus theirs themselves.
  useEffect(() => {
    if (opened.current) heading.current?.focus();
    opened.current = true;
  }, [step.name]);
  useStartAtTop(step.name);

  // Back on the page returns to the step before this one.
  useEffect(() => {
    // The own-key wallets have steps of their own and set Back themselves.
    if (step.name === 'own') return;
    const previous = previousStep(step);
    pageStep?.setBack(previous && (() => setStep(previous)));
  }, [pageStep, step]);

  function goTo(next: UltraStep): void {
    setEnded(undefined);
    setStep(next);
  }

  function hold(next: boolean): void {
    setHeld(next);
    onHeld(next);
  }

  if (step.name === 'intro') {
    return (
      <div className="px-4" data-testid="passkey-ultra-intro">
        <AlertLine text={ended} />
        <h2 ref={heading} tabIndex={-1} className={stepHeading}>
          {t('A separate high-security wallet')}
        </h2>
        <p className="mt-2">
          {t(
            'DFX Ultra is a separate high-security wallet for Bitcoin and Ethereum. Your DFX Web Wallet stays as it is.',
          )}
        </p>
        <div className={`mt-4 ${card}`}>
          <h3 className="font-semibold">{t('2 of 3 keys')}</h3>
          <ul className="mt-3 flex gap-2" aria-label={t('The three keys')}>
            <KeyChip label={t('Your key 1')} />
            <KeyChip label={t('Your key 2')} />
            <KeyChip label={t('DFX key')} />
          </ul>
          <p className="mt-3 text-sm leading-[1.43] text-dfxBlue-400">
            {t(
              'Three keys protect your Ultra wallet. Any two of them are needed to move funds. No single key can move them, not even the DFX key.',
            )}
          </p>
        </div>
        <h3 className="mb-2 mt-6 text-sm font-semibold leading-[1.43] text-dfxGray-800">{t('Who signs what')}</h3>
        <ul className="overflow-hidden rounded-[16px] bg-dfxGray-300">
          {RULES.map((rule) => (
            <li key={rule.title} className="border-dfxGray-400 px-4 py-3 [&+li]:border-t">
              <b className="block font-semibold">{t(rule.title)}</b>
              <span className="text-sm leading-[1.43] text-dfxBlue-400">{t(rule.text)}</span>
            </li>
          ))}
        </ul>
        {ownShown && keys.failed && (
          <p role="alert" className="mt-4 text-sm leading-[1.43] text-dfxRed-100">
            {t('Your multisig wallets could not be loaded again. The data shown is older.')}
          </p>
        )}
        <AlertLine text={ownShown && keys.changed.length > 0 ? KEYS_CHANGED : undefined} />
        {ownShown && keys.wallets.length > 0 && (
          <section aria-labelledby="passkey-ultra-own-title" className="mt-6">
            <h3 id="passkey-ultra-own-title" className="mb-2 text-sm font-semibold leading-[1.43] text-dfxGray-800">
              {t('Your multisig wallets')}
            </h3>
            <ul className="flex flex-col gap-2">
              {keys.wallets.map((wallet) => (
                <li key={wallet.id}>
                  <button
                    className={`${card} w-full text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800`}
                    data-key-set={wallet.id}
                    onClick={() => goTo({ name: 'own', start: { id: wallet.id } })}
                  >
                    <b className="block font-semibold">
                      {t('Multisig wallet {{checksum}}', { checksum: wallet.descriptor.slice(-8) })}
                    </b>
                    <span className="block text-sm leading-[1.43] text-dfxGray-800">
                      {formatBtc(wallet.balance.total)}
                      {wallet.bound ? '' : ` · ${t('Not confirmed yet')}`}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <button className={primary} onClick={() => goTo({ name: 'setup' })}>
          {t('Choose your setup')}
        </button>
      </div>
    );
  }

  if (step.name === 'setup') {
    const { setup } = step;
    // A choice among the own keys counts only while they are offered.
    const chosen = setup !== undefined && isOwnSetup(setup) && !ownShown ? undefined : setup;
    const next = (choice: UltraSetup | OwnSetup): UltraStep =>
      isOwnSetup(choice) ? { name: 'own', start: choice } : { name: 'summary', setup: choice };
    return (
      <div className="px-4" data-testid="passkey-ultra-setup">
        <h2 id="passkey-ultra-setup-title" ref={heading} tabIndex={-1} className={stepHeading}>
          {t('Choose your setup')}
        </h2>
        {/* One pressed button per setup, like the currency and language choices of the settings. */}
        <div role="group" aria-labelledby="passkey-ultra-setup-title" className="mt-4 flex flex-col gap-3">
          {SETUPS.map((option) => {
            const selected = setup === option;
            const recommended = option === 'two-devices';
            // An unchosen card's border has the card's own colour: the theme has no `transparent`.
            return (
              <button
                key={option}
                aria-pressed={selected}
                className={`${card} border-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800 ${
                  selected ? 'border-dfxBlue-800' : 'border-dfxGray-300'
                }`}
                onClick={() => setStep({ name: 'setup', setup: option })}
              >
                <span className="flex flex-wrap items-center gap-2">
                  <b className="font-semibold">{t(SETUP_TITLE[option])}</b>
                  {recommended && (
                    <span className="rounded-[6px] bg-[#e9f7ef] px-2 py-1 text-xs font-semibold leading-[1.33] text-dfxGreen-300">
                      {t('Recommended')}
                    </span>
                  )}
                </span>
                <span className="mt-1 block text-sm leading-[1.43] text-dfxBlue-400">{t(SETUP_TEXT[option])}</span>
                {!recommended && (
                  <span className="mt-2 block text-sm font-semibold leading-[1.43] text-dfxRedBlue-400">
                    {t(BELOW_STANDARD)}
                  </span>
                )}
              </button>
            );
          })}
          {ownShown && (
            <>
              <h3 className="mt-3 font-semibold">{t('Your own keys only')}</h3>
              {ownSetups.map((option) => (
                <button
                  key={option}
                  aria-pressed={setup === option}
                  className={`${card} border-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800 ${
                    setup === option ? 'border-dfxBlue-800' : 'border-dfxGray-300'
                  }`}
                  onClick={() => setStep({ name: 'setup', setup: option })}
                >
                  <span className="block">
                    <b className="font-semibold">{t(OWN_SETUPS[option].title)}</b>
                  </span>
                  <span className="mt-1 block text-sm leading-[1.43] text-dfxBlue-400">
                    {t(OWN_SETUPS[option].text)}
                  </span>
                </button>
              ))}
            </>
          )}
        </div>
        <button
          className={primary}
          disabled={chosen === undefined}
          // Disabled until a setup is chosen, so a click always has one.
          onClick={() => setStep(next(chosen as UltraSetup | OwnSetup))}
        >
          {t('Continue')}
        </button>
      </div>
    );
  }

  if (step.name === 'own') {
    return (
      <PasskeyHardwareMultisig
        session={session}
        keys={keys}
        online={online}
        start={step.start}
        onHeld={hold}
        onEnded={setEnded}
        onLeave={() => setStep({ name: 'intro' })}
      />
    );
  }

  const { setup } = step;
  return (
    <div className="px-4" data-testid="passkey-ultra-summary">
      <h2 ref={heading} tabIndex={-1} className={stepHeading}>
        {t('Your setup')}
      </h2>
      <div className={`mt-4 ${card}`}>
        <b className="block font-semibold">{t(SETUP_TITLE[setup])}</b>
        {setup === 'device-and-passkey' && (
          <p role="note" className="mt-1 text-sm font-semibold leading-[1.43] text-dfxRedBlue-400">
            {t(BELOW_STANDARD)}
          </p>
        )}
        <ol className="mt-3 list-decimal pl-5 text-sm leading-[1.43]">
          {SETUP_KEYS[setup].map((key) => (
            <li key={key}>{t(key)}</li>
          ))}
        </ol>
      </div>
      <p className="mt-4 text-dfxGray-800">{t('Activating DFX Ultra is not available yet.')}</p>
      <button className={primary} disabled>
        {t('Activate DFX Ultra')}
      </button>
      <button className={secondary} onClick={() => setStep({ name: 'setup', setup })}>
        {t('Change setup')}
      </button>
    </div>
  );
}
