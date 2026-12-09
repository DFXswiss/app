import { useEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { useSendPageStep } from './passkey-wallet-page';

// DFX Ultra: the separate high-security wallet of the passkey wallet (Bitcoin and Ethereum), a 2-of-3 multisig.
// This page explains the model and lets the customer choose a setup. It holds no rule of its own: who may sign
// what is enforced by wallet-api and the DFX co-signer; the texts only describe it.

export type UltraSetup = 'two-devices' | 'device-and-passkey';

// The summary exists only with a chosen setup.
type UltraStep = { name: 'intro' } | { name: 'setup'; setup?: UltraSetup } | { name: 'summary'; setup: UltraSetup };

const SETUPS: UltraSetup[] = ['two-devices', 'device-and-passkey'];

const SETUP_TITLE: Record<UltraSetup, string> = {
  'two-devices': 'DFX key + two hardware wallets',
  'device-and-passkey': 'DFX key + one hardware wallet + your passkey wallet',
};

const SETUP_TEXT: Record<UltraSetup, string> = {
  'two-devices':
    'Two independent hardware wallets, ideally from different makers: Ledger, Trezor or BitBox. Two devices from the same maker are allowed too. Different makers lower the risk that one fault or attack affects both keys.',
  'device-and-passkey': 'Your passkey wallet takes the place of the second hardware wallet.',
};

const BELOW_STANDARD = 'This setup does not meet the recommended maximum security standard.';

// The three keys of each setup, in the order the summary lists them.
const SETUP_KEYS: Record<UltraSetup, string[]> = {
  'two-devices': [
    'Hardware wallet 1 (Ledger, Trezor or BitBox)',
    'Hardware wallet 2 (Ledger, Trezor or BitBox)',
    'DFX key',
  ],
  'device-and-passkey': ['Hardware wallet (Ledger, Trezor or BitBox)', 'Your passkey wallet', 'DFX key'],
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

export default function PasskeyUltra(): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const pageStep = useSendPageStep();
  const [step, setStep] = useState<UltraStep>({ name: 'intro' });
  const heading = useRef<HTMLHeadingElement>(null);
  const opened = useRef(false);

  // On the first render the page heading takes the focus; each later step names itself by its own heading,
  // which every step renders.
  useEffect(() => {
    if (opened.current) (heading.current as HTMLHeadingElement).focus();
    opened.current = true;
  }, [step.name]);

  // Back on the page returns to the step before this one.
  useEffect(() => {
    const previous = previousStep(step);
    pageStep?.setBack(previous && (() => setStep(previous)));
  }, [pageStep, step]);

  if (step.name === 'intro') {
    return (
      <div className="px-4" data-testid="passkey-ultra-intro">
        <h2 ref={heading} tabIndex={-1} className={stepHeading}>
          {t('A separate high-security wallet')}
        </h2>
        <p className="mt-2">
          {t(
            'DFX Ultra is a separate high-security wallet for Bitcoin and Ethereum. Your passkey wallet stays as it is.',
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
        <button className={primary} onClick={() => setStep({ name: 'setup' })}>
          {t('Choose your setup')}
        </button>
      </div>
    );
  }

  if (step.name === 'setup') {
    const { setup } = step;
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
        </div>
        <button
          className={primary}
          disabled={setup === undefined}
          // Disabled until a setup is chosen, so a click always has one.
          onClick={() => setStep({ name: 'summary', setup: setup as UltraSetup })}
        >
          {t('Continue')}
        </button>
      </div>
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
