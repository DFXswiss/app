import { useWalletApi } from '@dfx.swiss/react';
import { useEffect, useRef, useState, useSyncExternalStore, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { useNavigation } from '../../../hooks/navigation.hook';
import {
  runWaystoneDemo,
  runWaystoneExperiment,
  WAYSTONE_FEATURE,
  waystoneApiAvailable,
  waystoneDemoAssumptions,
  waystoneDemoAvailable,
  waystoneDemoKeyTypes,
  waystoneExperimentAvailable,
  type WaystoneCheck,
  type WaystoneDemoErrorCode,
  type WaystoneDemoKeyType,
  type WaystoneDemoOutcome,
  type WaystoneErrorCode,
  type WaystoneOutcome,
  type WaystoneRegtestReport,
} from '../../../util/waystone-experiment';
import { getOpenPasskey, subscribeOpenPasskey } from './passkey-session';
import { loadedWalletConfig, useWalletFeature } from './passkey-wallet-features';
import PasskeyWalletPage from './passkey-wallet-page';

// /wallet/waystone: the Waystone experiment on Bitcoin regtest (wallet-api's switch waystoneRegtest). The page states
// the limits first, runs the experiment of @dfx.swiss/wallet on the visitor's click through the adapter
// (util/waystone-experiment.ts) and shows its report. The experiment uses a disposable key the package makes for the
// run, never a key of the wallet, so a session opened with a passkey with PRF, a password or an e-mail address runs it
// alike. Nothing is signed for the wallet, sent or broadcast.

export const WAYSTONE_TITLE = 'Waystone experiment (regtest)';

// The limits, stated before the run.
export const WAYSTONE_LIMITS = [
  'Runs on Bitcoin regtest only, a local test network.',
  'Uses a disposable test key made for this run, not your wallet.',
  'Nothing is sent or broadcast, and no real coins are involved.',
  'Tests P2MR (BIP-360) only.',
  'The Waystone key types (secp521r1, SHRINCS and hybrids) are not implemented, because they are not specified yet.',
  'No Bitcoin network supports this today.',
];

export const WAYSTONE_ERROR_TEXT: Record<WaystoneErrorCode, string> = {
  'waystone-regtest-unavailable': 'This environment has no Bitcoin regtest network, so the experiment cannot run here.',
  'waystone-feature-disabled': 'The experiment is switched off. Nothing was run.',
  'waystone-prepare-mismatch': 'The answer of the DFX server did not match this run, so the experiment stopped.',
  'waystone-request-failed':
    'The request to the DFX server failed, for example because of too many runs. Please try again in a moment.',
  'unavailable-in-app': 'The experiment is not available in this version of the app.',
  failed: 'The experiment failed. Nothing was sent.',
};

// The parts of Waystone the experiment does not run, by the package's names.
export const WAYSTONE_UNSUPPORTED_TEXT: Record<string, string> = {
  waystoneLeafType: 'The Waystone leaf type',
  secp521r1Schnorr: 'Schnorr signatures on secp521r1',
  shrincs: 'SHRINCS signatures',
  hybridKeys: 'Hybrid keys',
  consensus: 'Support by the consensus of a Bitcoin network',
};

// The experimental offline signing demo (DFXswiss/packages#376): synthetic keys and assumed values where Waystone has no
// rules yet, run on this device without any request.
export const WAYSTONE_DEMO_TITLE = 'Experimental offline demo (assumptions, not Waystone)';

export const WAYSTONE_DEMO_WARNING =
  'This is an experimental demo with assumed values. It agrees only with itself: it is not Waystone, it works with nothing else, no Bitcoin network accepts it, and nothing is sent.';

export const WAYSTONE_DEMO_KEY_TYPE_TEXT: Record<WaystoneDemoKeyType, string> = {
  secp521r1: 'secp521r1 only',
  'secp256k1+secp521r1': 'Hybrid: secp256k1 and secp521r1',
};

export const WAYSTONE_DEMO_ERROR_TEXT: Record<WaystoneDemoErrorCode, string> = {
  'waystone-feature-disabled': 'The experiment is switched off. Nothing was run.',
  'waystone-regtest-unavailable': 'This environment has no Bitcoin regtest network, so the demo cannot run here.',
  'waystone-demo-invalid-key-type': 'The demo does not know this key type. Nothing was run.',
  'waystone-demo-failed': 'The demo could not sign or check its own example. Nothing was sent.',
  'unavailable-in-app': 'The offline demo is not available in this version of the app.',
  failed: 'The demo failed. Nothing was sent.',
};

const button =
  'min-h-[52px] rounded-[12px] px-4 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800 disabled:bg-dfxGray-400 disabled:text-dfxGray-800';
const note = 'mt-4 rounded-[16px] bg-dfxGray-300 p-4 text-sm leading-[1.43]';

type Translate = (key: string, params?: Record<string, string>) => string;

// The label of a key type: translated for the two the contract names, the package's name for any other.
function keyTypeLabel(keyType: string, t: Translate): string {
  return Object.hasOwn(WAYSTONE_DEMO_KEY_TYPE_TEXT, keyType)
    ? t(WAYSTONE_DEMO_KEY_TYPE_TEXT[keyType as WaystoneDemoKeyType])
    : keyType;
}

type RunState = { step: 'idle' } | { step: 'running' } | { step: 'done'; outcome: WaystoneOutcome };

function Check({ valid, text }: { valid: boolean; text: string }): JSX.Element {
  return <li className={`text-sm leading-[1.43] ${valid ? 'text-dfxGreen-300' : 'text-dfxRedBlue-400'}`}>{text}</li>;
}

function tamperTexts(tampered: {
  device: WaystoneCheck;
  walletApi: WaystoneCheck;
}): { valid: boolean; text: string }[] {
  if (!tampered.device.valid && !tampered.walletApi.valid) {
    return [{ valid: true, text: 'A tampered signature was rejected by this device and by the DFX server.' }];
  }
  return [
    tampered.device.valid
      ? { valid: false, text: 'This device accepted a tampered signature.' }
      : { valid: true, text: 'This device rejected a tampered signature.' },
    tampered.walletApi.valid
      ? { valid: false, text: 'The DFX server accepted a tampered signature.' }
      : { valid: true, text: 'The DFX server rejected a tampered signature.' },
  ];
}

function Report({ report, t }: { report: WaystoneRegtestReport; t: (key: string) => string }): JSX.Element {
  const value = 'mt-1 break-all font-mono text-sm leading-[1.43]';
  const label = 'mt-3 text-sm font-semibold leading-[1.43] text-dfxGray-800';
  const checks = [
    {
      valid: report.device.valid,
      text: report.device.valid ? 'This device verified the signature.' : 'This device could not verify the signature.',
    },
    {
      valid: report.walletApi.valid,
      text: report.walletApi.valid
        ? 'The DFX server verified the signature.'
        : 'The DFX server could not verify the signature.',
    },
    ...tamperTexts(report.tamperedSignature),
  ];
  return (
    <section aria-labelledby="waystone-report-title" className="mt-6 rounded-[16px] bg-dfxGray-300 p-4">
      <h2 id="waystone-report-title" className="text-base font-bold">
        {t('Result of the run')}
      </h2>
      <dl>
        <dt className={label}>{t('P2MR address (regtest)')}</dt>
        <dd className={value}>{report.address}</dd>
        <dt className={label}>{t('Merkle root')}</dt>
        <dd className={value}>{report.merkleRoot}</dd>
      </dl>
      <h3 className={label}>{t('Checks')}</h3>
      <ul className="mt-1 space-y-1">
        {checks.map((check) => (
          <Check key={check.text} valid={check.valid} text={t(check.text)} />
        ))}
        <li className="text-sm leading-[1.43]">{t('Nothing was broadcast.')}</li>
      </ul>
      <h3 className={label}>{t('Not implemented')}</h3>
      <ul className="mt-1 list-disc pl-5">
        {report.unsupported.map(({ part }) => (
          <li key={part} className="text-sm leading-[1.43]">
            {WAYSTONE_UNSUPPORTED_TEXT[part] ? t(WAYSTONE_UNSUPPORTED_TEXT[part]) : part}
          </li>
        ))}
      </ul>
    </section>
  );
}

// The offline demo, set apart from the experiment above: its warning first, a key type, the run on this device and its
// result. The assumptions are the package's own English sentences, technical facts of the demo, shown as they are. The
// demo gets wallet-api's config this tab loaded and checks the switch in it itself.
function DemoSection({ available, t }: { available: boolean; t: Translate }): JSX.Element {
  const keyTypes = waystoneDemoKeyTypes();
  const [keyType, setKeyType] = useState<string>(keyTypes[0]);
  const [outcome, setOutcome] = useState<WaystoneDemoOutcome>();
  const report = outcome?.kind === 'report' ? outcome.report : undefined;
  const assumptions = report ? report.assumptions : waystoneDemoAssumptions();
  const label = 'mt-3 text-sm font-semibold leading-[1.43] text-dfxGray-800';
  const value = 'mt-1 break-all font-mono text-sm leading-[1.43]';
  return (
    <section aria-labelledby="waystone-demo-title" className="mt-8 border-t-2 border-dfxGray-400 pt-6">
      <h2 id="waystone-demo-title" className="text-base font-bold">
        {t(WAYSTONE_DEMO_TITLE)}
      </h2>
      <p
        role="note"
        className="mt-3 rounded-[16px] border-2 border-dfxRedBlue-400 p-4 text-sm font-semibold leading-[1.43] text-dfxRedBlue-400"
      >
        {t(WAYSTONE_DEMO_WARNING)}
      </p>
      {!available ? (
        <p role="status" className={note}>
          {t(WAYSTONE_DEMO_ERROR_TEXT['unavailable-in-app'])}
        </p>
      ) : (
        <>
          <fieldset className="mt-4">
            <legend className="text-sm font-semibold leading-[1.43]">{t('Key type')}</legend>
            {keyTypes.map((type) => (
              <label key={type} className="mt-2 flex min-h-11 items-center gap-3 text-base">
                <input
                  type="radio"
                  name="waystone-demo-key-type"
                  value={type}
                  checked={keyType === type}
                  onChange={() => setKeyType(type)}
                />
                {keyTypeLabel(type, t)}
              </label>
            ))}
          </fieldset>
          <button
            className={`${button} mt-4 w-full bg-dfxBlue-800 text-white`}
            onClick={() => setOutcome(runWaystoneDemo(keyType, loadedWalletConfig()))}
          >
            {t('Run the offline demo')}
          </button>
          {outcome?.kind === 'error' && (
            <p role="alert" className="mt-3 text-sm leading-[1.43] text-dfxRedBlue-400">
              {t(WAYSTONE_DEMO_ERROR_TEXT[outcome.code])}
            </p>
          )}
          {report && (
            <section aria-labelledby="waystone-demo-result-title" className="mt-6 rounded-[16px] bg-dfxGray-300 p-4">
              <h3 id="waystone-demo-result-title" className="text-base font-bold">
                {t('Result of the demo')}
              </h3>
              <dl>
                <dt className={label}>{t('Key type')}</dt>
                <dd className="mt-1 text-sm leading-[1.43]">{keyTypeLabel(report.keyType, t)}</dd>
                <dt className={label}>{t('Demo address (regtest)')}</dt>
                <dd className={value}>{report.address}</dd>
                <dt className={label}>{t('Public key size')}</dt>
                <dd className="mt-1 text-sm leading-[1.43]">
                  {t('{{bytes}} bytes', { bytes: String(report.publicKeyBytes) })}
                </dd>
                <dt className={label}>{t('Signature size')}</dt>
                <dd className="mt-1 text-sm leading-[1.43]">
                  {t('{{bytes}} bytes', { bytes: String(report.signatureBytes) })}
                </dd>
              </dl>
              <h4 className={label}>{t('Checks')}</h4>
              <ul className="mt-1 space-y-1">
                <Check
                  valid={report.check.valid}
                  text={t(
                    report.check.valid
                      ? 'The demo verified its own signature.'
                      : 'The demo could not verify its own signature.',
                  )}
                />
                {report.negatives.map((negative) => (
                  <Check
                    key={negative.name}
                    valid={!negative.valid}
                    text={t(negative.valid ? 'Accepted, which is wrong: {{name}}' : 'Refused: {{name}}', {
                      name: negative.name,
                    })}
                  />
                ))}
                <li className="text-sm leading-[1.43]">{t('Nothing was broadcast.')}</li>
              </ul>
            </section>
          )}
          {assumptions.length > 0 && (
            <section aria-labelledby="waystone-demo-assumptions-title" className={note}>
              <h3 id="waystone-demo-assumptions-title" className="font-semibold">
                {t('Assumptions of the demo (technical, in English)')}
              </h3>
              <ul lang="en" className="mt-2 list-disc space-y-1 pl-5 font-mono text-xs leading-[1.5]">
                {assumptions.map((assumption) => (
                  <li key={assumption}>{assumption}</li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </section>
  );
}

export default function PasskeyWaystonePage(): JSX.Element {
  const { translate } = useSettingsContext();
  const { navigate } = useNavigation();
  const t: Translate = (key, params) => translate('screens/home', key, params);
  const open = useSyncExternalStore(subscribeOpenPasskey, getOpenPasskey, getOpenPasskey);
  const sessionKey = open ? JSON.stringify([open.token, open.credentialId]) : undefined;
  const walletApi = useWalletApi(open?.token);
  const switchedOn = useWalletFeature(WAYSTONE_FEATURE);
  const [run, setRun] = useState<RunState>({ step: 'idle' });
  // Counts the sessions and the mounts this page has left; a new session starts at the button, without the result of
  // the session before.
  const generation = useRef(0);

  useEffect(() => {
    setRun({ step: 'idle' });
    const left = generation;
    return () => {
      left.current += 1;
    };
  }, [sessionKey]);

  // A run that ends after the page or the session was left (a sign-out, another sign-in) shows nothing.
  async function start(): Promise<void> {
    const started = generation.current;
    setRun({ step: 'running' });
    const outcome = await runWaystoneExperiment(walletApi);
    if (generation.current === started) setRun({ step: 'done', outcome });
  }

  const running = run.step === 'running';
  const experimentAvailable = waystoneExperimentAvailable() && waystoneApiAvailable(walletApi);
  const demoAvailable = waystoneDemoAvailable();

  return (
    <PasskeyWalletPage title={t(WAYSTONE_TITLE)} busy={running} onBack={() => navigate('/wallet')}>
      {!experimentAvailable && !demoAvailable ? (
        <p role="status" className={note}>
          {t(WAYSTONE_ERROR_TEXT['unavailable-in-app'])}
        </p>
      ) : !switchedOn ? (
        <p role="status" className={note}>
          {t(WAYSTONE_ERROR_TEXT['waystone-feature-disabled'])}
        </p>
      ) : (
        <>
          <p className="mt-2 text-sm leading-[1.43] text-dfxGray-800">
            {t('A test of a Bitcoin output that a post-quantum signature could spend one day.')}
          </p>
          <h2 className="mt-4 text-base font-bold">{t('Limits of this experiment')}</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-[1.43]">
            {WAYSTONE_LIMITS.map((limit) => (
              <li key={limit}>{t(limit)}</li>
            ))}
          </ul>
          {!experimentAvailable ? (
            <p role="status" className={note}>
              {t(WAYSTONE_ERROR_TEXT['unavailable-in-app'])}
            </p>
          ) : !open ? (
            <div className={note}>
              <p className="text-base leading-[1.5]">{t('Open your wallet first to run the experiment.')}</p>
              <button className={`${button} mt-4 w-full bg-dfxBlue-800 text-white`} onClick={() => navigate('/wallet')}>
                {t('Open wallet')}
              </button>
            </div>
          ) : (
            <>
              <button
                className={`${button} mt-6 w-full bg-dfxBlue-800 text-white`}
                disabled={running}
                onClick={() => void start()}
              >
                {t('Run the experiment')}
              </button>
              {running && (
                <p role="status" className="mt-3 text-sm leading-[1.43]">
                  {t('The experiment is running.')}
                </p>
              )}
              {run.step === 'done' && run.outcome.kind === 'error' && (
                <p role="alert" className="mt-3 text-sm leading-[1.43] text-dfxRedBlue-400">
                  {t(WAYSTONE_ERROR_TEXT[run.outcome.code])}
                </p>
              )}
              {run.step === 'done' && run.outcome.kind === 'report' && <Report report={run.outcome.report} t={t} />}
            </>
          )}
          <DemoSection available={demoAvailable} t={t} />
        </>
      )}
    </PasskeyWalletPage>
  );
}
