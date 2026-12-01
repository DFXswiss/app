import type { KeyRing } from '@dfx.swiss/wallet';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useLayoutContext } from '../../../contexts/layout.context';
import { useSettingsContext } from '../../../contexts/settings.context';
import { useClipboard } from '../../../hooks/clipboard.hook';
import { QrBasic } from '../../payment/qr-code';
import PasskeyAddressBook, { type PasskeyAddressBookSource } from './passkey-address-book';
import { coveredIndex, formatBtc, parseSats, receiveAddress as bitcoinReceiveAddress } from './passkey-bitcoin';
import { passkeyMessage } from './passkey-host';
import PasskeySheet from './passkey-sheet';

export type ReceiveFamily = 'evm' | 'bitcoin' | 'spark';
export const RECEIVE_FAMILIES: ReceiveFamily[] = ['evm', 'bitcoin', 'spark'];

// Bitcoin uses the device's BIP-84 receive index from discovery, never beyond the last address the
// account query covers; EVM and Spark have one address each.
export function receiveAddress(keys: KeyRing, family: ReceiveFamily, bitcoinIndex = 0): string {
  if (family === 'evm') return keys.evm(0).address;
  if (family === 'spark') return keys.sparkIdentity().address;
  return bitcoinReceiveAddress(keys, coveredIndex(bitcoinIndex));
}

export type FeeChoice = 'fast' | 'normal' | 'slow';
export const FEE_CHOICES: FeeChoice[] = ['fast', 'normal', 'slow'];
const FEE_LABELS: Record<FeeChoice, string> = { fast: 'Fast', normal: 'Normal', slow: 'Slow' };

export interface SendFees {
  rates: Record<FeeChoice, number>;
}

export interface SendInput {
  destination: string;
  amount: string;
  feeRate: FeeChoice;
}

// The prepared payment as wallet-api returned it and the SDK verified it. Amounts are whole sats.
export interface SendReview {
  destination: string;
  amount: number | string;
  fee: number | string;
  feeRate: number | string;
  change: number | string;
}

export interface SendResult {
  txid: string;
  alreadySubmitted?: boolean;
}

export type SendPayment = (input: SendInput, confirm: (review: SendReview) => Promise<boolean>) => Promise<SendResult>;

export type SendProgress =
  | { status: 'submitting'; input: SendInput; review: SendReview }
  | { status: 'done'; input: SendInput; review: SendReview; result: SendResult }
  | { status: 'failed'; input: SendInput; review: SendReview; error: string };

export interface DetectedBarcode {
  rawValue: string;
}

export interface BarcodeDetectorLike {
  detect: (source: CanvasImageSource) => Promise<DetectedBarcode[]>;
}

type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

const PASTE_UNAVAILABLE = 'Paste is not available in this browser.';
const CLIPBOARD_EMPTY = 'The clipboard is empty.';
const SCAN_UNAVAILABLE = 'QR scanning is not available in this browser.';
const CAMERA_BLOCKED = 'Camera access is blocked. Allow it in your browser settings or choose another way below.';

// Shared by the blocked and live camera footers. The fill is the same blue as dfxBlue-800 at 72%.
const CAMERA_TILE =
  'grid min-h-[72px] place-content-center justify-items-center gap-1 rounded-[16px] border border-white/20 bg-[rgba(7,36,64,0.72)] px-2 text-sm font-semibold text-white backdrop-blur-[8px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';

// Width and height come from the layout scrollport, not the host viewport. Layout p-5 is cancelled
// only when the padded column reaches that edge. 16px stays under the panel. A negative
// margin-bottom removes page padding that would otherwise stick out past that gap and grow a scrollbar.
const CAMERA_BOTTOM_GAP = 16;
const CAMERA_SURFACE =
  'relative flex min-h-0 w-full flex-col overflow-x-hidden overflow-y-auto bg-[#04121f] text-white max-sm:rounded-none sm:rounded-[20px]';

function cameraPx(value: number): string {
  return `${Math.round(value)}px`;
}

function paddedColumn(panel: HTMLElement, scroll: HTMLElement): HTMLElement | null {
  let node = panel.parentElement;
  while (node) {
    if (node.classList.contains('p-5')) return node;
    if (node === scroll) return null;
    node = node.parentElement;
  }
  return null;
}

function paddingPx(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

// Measured box for the camera stage only. Amount, review and result do not render this surface.
export function cameraSurfaceStyle(
  scroll: HTMLElement,
  panel: HTMLElement,
): { marginLeft: string; width: string; height: string; maxWidth: string } {
  const scrollRect = scroll.getBoundingClientRect();
  const height = cameraPx(Math.max(0, scrollRect.bottom - panel.getBoundingClientRect().top - CAMERA_BOTTOM_GAP));
  const parent = panel.parentElement;
  const padded = paddedColumn(panel, scroll);
  if (!parent || !padded) return { marginLeft: '0px', width: '100%', height, maxWidth: '100%' };
  const padStyle = getComputedStyle(padded);
  const padLeft = paddingPx(padStyle.paddingLeft);
  const padRight = paddingPx(padStyle.paddingRight);
  const parentRect = parent.getBoundingClientRect();
  const bleedWidth = parentRect.width + padLeft + padRight;
  if (bleedWidth < scrollRect.width - 1) return { marginLeft: '0px', width: '100%', height, maxWidth: '100%' };
  return {
    marginLeft: cameraPx(scrollRect.left - parentRect.left),
    width: cameraPx(scrollRect.width),
    height,
    maxWidth: 'none',
  };
}

export function bindCameraSurface(scroll: HTMLElement | null | undefined, panel: HTMLElement | null): () => void {
  if (!scroll || !panel) return () => undefined;
  const apply = (): void => {
    // Reset first so the overflow below is the real one, not a correction already applied.
    panel.style.marginBottom = '0px';
    const next = cameraSurfaceStyle(scroll, panel);
    panel.style.marginLeft = next.marginLeft;
    panel.style.width = next.width;
    panel.style.height = next.height;
    panel.style.maxWidth = next.maxWidth;
    const overflow = scroll.scrollHeight - scroll.clientHeight;
    panel.style.marginBottom = cameraPx(-Math.max(0, overflow));
  };
  apply();
  if (typeof ResizeObserver !== 'function') return () => undefined;
  const observer = new ResizeObserver(apply);
  observer.observe(scroll);
  return () => observer.disconnect();
}

function CameraSurface({ children }: { children: ReactNode }): JSX.Element {
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useLayoutContext()?.scrollRef;
  useLayoutEffect(() => bindCameraSurface(scrollRef?.current, panelRef.current), [scrollRef]);
  return (
    <div data-testid="passkey-send-camera" ref={panelRef} className={CAMERA_SURFACE}>
      {children}
    </div>
  );
}

function addressGroups(address: string): string[] {
  return address.match(/.{1,4}/g) ?? [];
}

export function PasskeyReceivePanel({
  families,
  bitcoinLabel,
  receiveIndex,
  readReceive,
  onReceiveError,
}: {
  // Only the families GET /v1/wallet/config enables.
  families: ReceiveFamily[];
  bitcoinLabel: string;
  receiveIndex?: number;
  readReceive: (family: ReceiveFamily) => string;
  onReceiveError: (message?: string) => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const { copy, isCopying } = useClipboard();
  const [family, setFamily] = useState<ReceiveFamily>();
  const [address, setAddress] = useState<string>();
  const readReceiveRef = useRef(readReceive);
  const onReceiveErrorRef = useRef(onReceiveError);
  readReceiveRef.current = readReceive;
  onReceiveErrorRef.current = onReceiveError;

  useEffect(() => {
    if (family === undefined) {
      setAddress(undefined);
      return;
    }
    try {
      setAddress(readReceiveRef.current(family));
      onReceiveErrorRef.current(undefined);
    } catch (caught) {
      setAddress(undefined);
      onReceiveErrorRef.current(passkeyMessage(caught));
    }
  }, [family, receiveIndex]);

  const familyLabel: Record<ReceiveFamily, string> = {
    evm: 'EVM',
    bitcoin: bitcoinLabel,
    spark: 'Spark',
  };
  useEffect(() => {
    if (family !== undefined && families.includes(family)) return;
    setFamily(families.length === 1 ? families[0] : undefined);
  }, [families, family]);

  const share = (navigator as Partial<Pick<Navigator, 'share'>>).share;

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col gap-3 overflow-hidden pt-1">
      {families.length > 1 ? (
        <div className="flex shrink-0 items-center justify-center gap-2">
          {families.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={family === item}
              onClick={() => {
                if (item === family) return;
                setFamily(item);
                setAddress(undefined);
              }}
              className={
                family === item
                  ? 'min-h-[44px] rounded-full bg-dfxBlue-800 px-4 py-2 text-sm text-white'
                  : 'min-h-[44px] rounded-full border border-dfxGray-500 bg-white px-4 py-2 text-sm text-dfxBlue-800'
              }
            >
              {translate('screens/home', familyLabel[item])}
            </button>
          ))}
        </div>
      ) : null}
      {family !== undefined && address !== undefined ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 rounded-[16px] border border-dfxGray-400 bg-white px-4 py-3">
            <div
              data-testid="passkey-receive-qr"
              className="flex aspect-square min-h-[120px] w-auto max-w-full flex-1 items-center justify-center [&>div]:h-full [&>div]:max-h-[232px] [&>div]:max-w-[232px]"
            >
              <QrBasic data={address} />
            </div>
            <p
              data-testid="passkey-receive-address"
              aria-label={address}
              className="flex max-w-full flex-wrap justify-center gap-x-3 font-mono text-[15px] leading-6 text-dfxBlue-800 [font-feature-settings:'calt'_0]"
            >
              {addressGroups(address).map((group, index) => (
                <span key={`${index}:${group}`}>{group}</span>
              ))}
            </p>
          </div>
          <div className={`grid shrink-0 gap-2 ${typeof share === 'function' ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <button
              type="button"
              onClick={() => copy(address)}
              className="min-h-[52px] rounded-xl border border-dfxGray-400 bg-white px-4 font-semibold text-dfxBlue-800"
            >
              {translate('screens/home', isCopying ? 'Copied' : 'Copy')}
            </button>
            {typeof share === 'function' ? (
              <button
                type="button"
                onClick={() => void share.call(navigator, { text: address }).catch(() => undefined)}
                className="min-h-[52px] rounded-xl bg-dfxBlue-800 px-4 font-semibold text-white"
              >
                {translate('screens/home', 'Share')}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

type SendStage = 'camera' | 'amount' | 'preparing' | 'review' | 'submitting' | 'done';

export const SEND_MAX_HOLD_MS = 1200;
export const SEND_AMOUNT_FONT_SIZE =
  'clamp(20px, min(14.5cqw, calc((100cqw - 52px) / (var(--chars) * 0.62))), 60px)';

function shortAddress(address: string): string {
  if (address.length <= 24) return address;
  return `${address.slice(0, 12)}…${address.slice(-10)}`;
}

export function PasskeySendPanel({
  loadFees,
  send,
  progress,
  addressBook,
  onDone = () => undefined,
}: {
  loadFees: () => Promise<SendFees>;
  send: SendPayment;
  progress?: SendProgress;
  addressBook?: PasskeyAddressBookSource;
  onDone?: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string, values?: Record<string, string | number>) => translate('screens/home', key, values);
  const [destination, setDestination] = useState(progress?.review.destination ?? '');
  const [manualOpen, setManualOpen] = useState(false);
  const [addressBookOpen, setAddressBookOpen] = useState(false);
  const [amount, setAmount] = useState(
    progress === undefined || progress.input.amount === 'max' ? '' : progress.input.amount,
  );
  const [sendMax, setSendMax] = useState(progress?.input.amount === 'max');
  const [holding, setHolding] = useState(false);
  const [feeRate, setFeeRate] = useState<FeeChoice>(progress?.input.feeRate ?? 'normal');
  const [fees, setFees] = useState<SendFees>();
  const [feesFailed, setFeesFailed] = useState(false);
  const [stage, setStage] = useState<SendStage>(() => {
    if (progress?.status === 'submitting') return 'submitting';
    if (progress?.status === 'done') return 'done';
    if (progress?.status === 'failed') return 'amount';
    return 'camera';
  });
  const [review, setReview] = useState<SendReview | undefined>(progress?.review);
  const [result, setResult] = useState<SendResult | undefined>(
    progress?.status === 'done' ? progress.result : undefined,
  );
  const [sendError, setSendError] = useState<string | undefined>(
    progress?.status === 'failed' ? progress.error : undefined,
  );
  const [panelMessage, setPanelMessage] = useState<string>();
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraBlocked, setCameraBlocked] = useState(false);
  const [refreshingReview, setRefreshingReview] = useState(false);
  const decideRef = useRef<(accepted: boolean) => void>();
  const sendGenerationRef = useRef(0);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const holdCompletedRef = useRef(false);
  const amountInputRef = useRef<HTMLInputElement>(null);
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null);
  const doneHeadingRef = useRef<HTMLHeadingElement>(null);
  const addressBookButtonRef = useRef<HTMLButtonElement>(null);
  const loadFeesRef = useRef(loadFees);
  const progressStatusRef = useRef(progress?.status);
  loadFeesRef.current = loadFees;

  useEffect(() => {
    if (progress?.status === 'done' && progressStatusRef.current === 'submitting') {
      setFeeRate(progress.input.feeRate);
      setSendMax(progress.input.amount === 'max');
      setAmount(progress.input.amount === 'max' ? '' : progress.input.amount);
      setReview(progress.review);
      setResult(progress.result);
      setSendError(undefined);
      setStage('done');
    } else if (progress?.status === 'failed' && progressStatusRef.current === 'submitting') {
      setFeeRate(progress.input.feeRate);
      setSendMax(progress.input.amount === 'max');
      setAmount(progress.input.amount === 'max' ? '' : progress.input.amount);
      setReview(progress.review);
      setResult(undefined);
      setSendError(progress.error);
      setStage('amount');
    }
    progressStatusRef.current = progress?.status;
  }, [progress]);

  useEffect(() => {
    let alive = true;
    loadFeesRef.current().then(
      (next) => {
        if (alive) setFees(next);
      },
      () => {
        if (alive) setFeesFailed(true);
      },
    );
    return () => {
      alive = false;
      sendGenerationRef.current += 1;
      decideRef.current?.(false);
      decideRef.current = undefined;
      if (holdTimerRef.current !== undefined) clearTimeout(holdTimerRef.current);
    };
  }, []);

  const satsAmount = sendMax ? 'max' : parseSats(amount);
  const canContinue = destination.trim() !== '' && satsAmount !== undefined && stage === 'amount';

  useEffect(() => {
    if (stage === 'amount') amountInputRef.current?.focus();
    else if (stage === 'review') reviewHeadingRef.current?.focus();
    else if (stage === 'done') doneHeadingRef.current?.focus();
  }, [stage]);

  async function prepareSend(choice: FeeChoice, requested: string, keepReview = false): Promise<void> {
    const generation = ++sendGenerationRef.current;
    setSendError(undefined);
    setRefreshingReview(keepReview);
    if (!keepReview) {
      cancelHold();
      setStage('preparing');
    }
    try {
      const sent = await send({ destination: destination.trim(), amount: requested, feeRate: choice }, (prepared) => {
        if (generation !== sendGenerationRef.current) return Promise.resolve(false);
        setReview(prepared);
        setRefreshingReview(false);
        setStage('review');
        return new Promise<boolean>((resolve) => {
          decideRef.current = resolve;
        });
      });
      if (generation !== sendGenerationRef.current) return;
      setResult(sent);
      setStage('done');
    } catch (caught) {
      if (generation !== sendGenerationRef.current) return;
      setRefreshingReview(false);
      setSendError(passkeyMessage(caught));
      setStage('amount');
    }
  }

  function decide(accepted: boolean): void {
    const resolve = decideRef.current;
    decideRef.current = undefined;
    if (!accepted) {
      sendGenerationRef.current += 1;
      setReview(undefined);
      setRefreshingReview(false);
      setStage('amount');
    } else {
      setStage('submitting');
    }
    resolve?.(accepted);
  }

  function changeFee(choice: FeeChoice): void {
    if (choice === feeRate) return;
    const resolve = decideRef.current;
    decideRef.current = undefined;
    resolve?.(false);
    setFeeRate(choice);
    void prepareSend(choice, (sendMax ? 'max' : parseSats(amount)) as string, true);
  }

  function selectDestination(value: string): void {
    pasteGenRef.current += 1;
    setDestination(value);
    setPanelMessage(undefined);
    stopScan();
    setManualOpen(false);
    setAddressBookOpen(false);
    setStage('amount');
  }

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream>();
  const frameIdRef = useRef<number>();
  const cancelledRef = useRef(true);
  const scanGenRef = useRef(0);
  const pasteGenRef = useRef(0);

  function stopScan(): void {
    scanGenRef.current += 1;
    cancelledRef.current = true;
    if (frameIdRef.current !== undefined) {
      cancelAnimationFrame(frameIdRef.current);
      frameIdRef.current = undefined;
    }
    const media = streamRef.current;
    streamRef.current = undefined;
    media?.getTracks().forEach((track) => track.stop());
    const video = videoRef.current;
    if (video) {
      try {
        video.srcObject = null;
      } catch {
        // Some browsers expose a read-only srcObject; the tracks above still stop the camera.
      }
    }
    setCameraOpen(false);
  }

  useEffect(() => {
    return () => {
      scanGenRef.current += 1;
      pasteGenRef.current += 1;
      cancelledRef.current = true;
      if (frameIdRef.current !== undefined) cancelAnimationFrame(frameIdRef.current);
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  useEffect(() => {
    if (!cameraOpen) return;
    const source = videoRef.current;
    const Detector = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
    if (!source || Detector === undefined) {
      stopScan();
      setCameraBlocked(true);
      return;
    }
    const video: HTMLVideoElement = source;
    const media = streamRef.current as MediaStream;
    try {
      video.srcObject = media;
    } catch {
      // Detection can still work when a test browser rejects assigning the stream.
    }
    let alive = true;
    const detector = new Detector({ formats: ['qr_code'] });
    async function frame(): Promise<void> {
      if (!alive || cancelledRef.current) return;
      let found: string | undefined;
      try {
        const codes = await detector.detect(video);
        found = codes.find((code) => code.rawValue.trim() !== '')?.rawValue;
      } catch {
        // A failed frame does not close a camera that can recover on the next one.
      }
      if (!alive || cancelledRef.current) return;
      if (found !== undefined) {
        selectDestination(found);
        return;
      }
      frameIdRef.current = requestAnimationFrame(() => void frame());
    }
    try {
      void Promise.resolve(video.play()).catch(() => undefined);
    } catch {
      // Detection is the deciding capability, not autoplay.
    }
    void frame();
    return () => {
      alive = false;
    };
  }, [cameraOpen]);

  async function onPaste(): Promise<void> {
    const generation = ++pasteGenRef.current;
    const clipboard = navigator.clipboard;
    if (clipboard === undefined || clipboard.readText === undefined) {
      setPanelMessage(PASTE_UNAVAILABLE);
      return;
    }
    try {
      const text = await clipboard.readText();
      if (generation !== pasteGenRef.current) return;
      if (text.trim() === '') {
        setPanelMessage(CLIPBOARD_EMPTY);
        return;
      }
      selectDestination(text);
    } catch {
      if (generation !== pasteGenRef.current) return;
      setPanelMessage(PASTE_UNAVAILABLE);
    }
  }

  async function onScan(): Promise<void> {
    stopScan();
    const Detector = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
    const devices = navigator.mediaDevices;
    if (Detector === undefined || devices === undefined || devices.getUserMedia === undefined) {
      setCameraBlocked(true);
      setPanelMessage(SCAN_UNAVAILABLE);
      return;
    }
    const generation = scanGenRef.current;
    let media: MediaStream;
    try {
      media = await devices.getUserMedia({ video: { facingMode: 'environment' } });
    } catch {
      if (generation !== scanGenRef.current) return;
      setCameraBlocked(true);
      setPanelMessage(SCAN_UNAVAILABLE);
      return;
    }
    if (generation !== scanGenRef.current) {
      media.getTracks().forEach((track) => track.stop());
      return;
    }
    cancelledRef.current = false;
    streamRef.current = media;
    setCameraBlocked(false);
    setPanelMessage(undefined);
    setCameraOpen(true);
  }

  useEffect(() => {
    if (progress === undefined) void onScan();
  }, []);

  function cancelHold(): void {
    if (holdTimerRef.current !== undefined) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = undefined;
    }
    setHolding(false);
  }

  function openManual(): void {
    pasteGenRef.current += 1;
    stopScan();
    setManualOpen(true);
  }

  function closeManual(): void {
    setManualOpen(false);
    void onScan();
  }

  function openAddressBook(): void {
    pasteGenRef.current += 1;
    stopScan();
    setAddressBookOpen(true);
  }

  function closeAddressBook(): void {
    setAddressBookOpen(false);
    void onScan();
  }

  function startHold(): void {
    if (holding) return;
    holdCompletedRef.current = false;
    setHolding(true);
    holdTimerRef.current = setTimeout(() => {
      holdTimerRef.current = undefined;
      holdCompletedRef.current = true;
      setHolding(false);
      setSendMax(true);
    }, SEND_MAX_HOLD_MS);
  }

  const primary =
    'min-h-[52px] w-full rounded-xl bg-dfxBlue-800 px-5 py-3 font-semibold text-white disabled:bg-dfxGray-400';
  const quiet = 'min-h-[44px] w-full rounded-xl px-5 py-2 font-semibold text-dfxBlue-800 disabled:text-dfxGray-700';

  if (stage === 'done' && result && review) {
    return (
      <div className="flex min-h-[calc(100dvh-12rem)] w-full flex-col" data-testid="passkey-send-done">
        <div className="grid flex-1 place-content-center justify-items-center gap-2 text-center">
          <span className="grid h-[72px] w-[72px] place-items-center rounded-full bg-[#e9f7ef] text-[#196f3d]">
            <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M5 12l4 4L19 6" />
            </svg>
          </span>
          <h2
            ref={doneHeadingRef}
            tabIndex={-1}
            className="pt-2 text-base font-semibold text-dfxBlue-800 focus:outline-none"
          >
            <span role="status">{t('Sent')}</span>
          </h2>
          <p className="text-[36px] font-bold leading-tight text-dfxBlue-800">{formatBtc(review.amount)}</p>
          {result.alreadySubmitted ? <p>{t('This payment was already submitted.')}</p> : null}
          <p className="pt-2 text-sm text-dfxGray-800">{t('Transaction ID')}</p>
          <p data-testid="passkey-send-txid" className="max-w-full select-all break-all font-mono text-sm">
            {result.txid}
          </p>
          <p className="max-w-sm text-sm text-dfxGray-700">
            {t('It appears in the history once the network has seen it.')}
          </p>
        </div>
        <div className="grid gap-1">
          <button type="button" className={primary} onClick={onDone}>
            {t('Done')}
          </button>
          {addressBook ? (
            <button type="button" className={quiet} onClick={() => addressBook.save(review.destination)}>
              {t('Save address to address book')}
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  if ((stage === 'review' || stage === 'submitting') && review) {
    const disabled = stage === 'submitting' || refreshingReview;
    const rows: [string, string][] = [
      [t('Network fee'), `${formatBtc(review.fee)} (${t('{{rate}} sat/vB', { rate: review.feeRate })})`],
      [t('Change back to your wallet'), formatBtc(review.change)],
    ];
    return (
      <div className="flex w-full flex-col gap-4 pt-2" data-testid="passkey-send-review">
        <h2
          ref={reviewHeadingRef}
          tabIndex={-1}
          className="text-center text-[20px] font-bold text-dfxBlue-800 focus:outline-none"
        >
          {t('Check the payment')}
        </h2>
        <div className="grid justify-items-center gap-1 py-5 text-center">
          <p className="text-[36px] font-bold leading-tight text-dfxBlue-800">{formatBtc(review.amount)}</p>
          <p className="max-w-full break-all font-mono text-sm text-dfxGray-800">{review.destination}</p>
        </div>
        <fieldset disabled={disabled}>
          <legend className="mb-2 text-sm font-semibold text-dfxBlue-800">{t('Speed')}</legend>
          <div className="grid grid-cols-3 gap-1 rounded-[16px] bg-dfxGray-300 p-1">
            {FEE_CHOICES.map((choice) => (
              <button
                key={choice}
                type="button"
                aria-pressed={feeRate === choice}
                onClick={() => changeFee(choice)}
                className={
                  feeRate === choice
                    ? 'min-h-[56px] rounded-xl bg-dfxBlue-800 px-1 text-sm text-white'
                    : 'min-h-[56px] rounded-xl px-1 text-sm text-dfxBlue-800'
                }
              >
                <span className="block font-semibold">{t(FEE_LABELS[choice])}</span>
                {fees ? <small className="block">{t('{{rate}} sat/vB', { rate: fees.rates[choice] })}</small> : null}
              </button>
            ))}
          </div>
        </fieldset>
        <dl className="overflow-hidden rounded-[16px] bg-dfxGray-300">
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4 border-b border-white px-4 py-3 last:border-b-0">
              <dt className="text-sm text-dfxGray-800">{label}</dt>
              <dd className="text-right text-dfxBlue-800">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-auto grid gap-1">
          <button type="button" className={primary} disabled={disabled} onClick={() => decide(true)}>
            {t(stage === 'submitting' ? 'Sending…' : 'Send')}
          </button>
          <button type="button" className={quiet} disabled={disabled} onClick={() => decide(false)}>
            {t('Cancel')}
          </button>
        </div>
      </div>
    );
  }

  if (stage === 'amount' || stage === 'preparing') {
    return (
      <div className="flex min-h-[calc(100dvh-12rem)] w-full flex-col gap-4 pt-2">
        <div className="flex items-center gap-3 rounded-[16px] bg-dfxGray-300 px-4 py-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.75">
              <path d="M12 12a4 4 0 100-8 4 4 0 000 8zM5 21a7 7 0 0114 0" />
            </svg>
          </span>
          <span className="min-w-0 font-mono text-sm">{shortAddress(destination)}</span>
        </div>
        <div className="my-auto grid w-full min-w-0 justify-items-center gap-2 py-6 [container-type:inline-size]">
          <label className="inline-flex max-w-full min-w-0 items-baseline justify-center gap-2">
            <span className="sr-only">{t('Amount (sats)')}</span>
            <input
              type="text"
              ref={amountInputRef}
              inputMode="numeric"
              aria-label={t('Amount (sats)')}
              value={sendMax ? '' : amount}
              size={Math.max(1, (sendMax ? t('Everything spendable') : amount).length)}
              readOnly={sendMax}
              disabled={stage === 'preparing'}
              placeholder={sendMax ? t('Everything spendable') : '0'}
              onChange={(event) => setAmount(event.target.value)}
              style={
                {
                  '--chars': Math.max((sendMax ? t('Everything spendable') : amount).length, 1),
                  fontSize: SEND_AMOUNT_FONT_SIZE,
                } as CSSProperties & { '--chars': number }
              }
              className="min-w-[1ch] max-w-full border-0 bg-transparent text-center font-bold leading-[1.1] tabular-nums text-dfxBlue-800 [field-sizing:content] placeholder:text-dfxGray-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-dfxBlue-800 disabled:bg-transparent"
            />
            <span className="shrink-0 text-xl font-semibold text-dfxGray-800">sats</span>
          </label>
        </div>
        <div className="grid justify-items-center gap-1">
          <button
            type="button"
            aria-describedby="passkey-send-max-hint"
            disabled={stage === 'preparing'}
            className={`relative min-h-[44px] min-w-[220px] touch-none select-none overflow-hidden rounded-xl border border-dfxGray-400 bg-white px-4 font-semibold text-dfxBlue-800 disabled:cursor-not-allowed disabled:bg-dfxGray-300 disabled:text-dfxGray-700 ${
              sendMax ? 'is-done' : holding ? 'is-holding' : ''
            }`}
            onPointerDown={() => {
              if (sendMax) setSendMax(false);
              else startHold();
            }}
            onPointerUp={cancelHold}
            onPointerLeave={cancelHold}
            onPointerCancel={cancelHold}
            onBlur={cancelHold}
            onContextMenu={(event) => event.preventDefault()}
            onClick={() => {
              if (holdCompletedRef.current) holdCompletedRef.current = false;
            }}
            onKeyDown={(event) => {
              if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) {
                event.preventDefault();
                if (sendMax) setSendMax(false);
                else startHold();
              }
            }}
            onKeyUp={(event) => {
              if (event.key === ' ' || event.key === 'Enter') cancelHold();
            }}
          >
            <span
              aria-hidden="true"
              className={`absolute inset-0 origin-left bg-dfxBlue-800/15 motion-reduce:transition-none ${
                sendMax
                  ? 'scale-x-100'
                  : holding
                    ? 'scale-x-100 transition-transform duration-[1200ms] ease-linear'
                    : 'scale-x-0 transition-transform duration-200'
              }`}
            />
            <span className="relative">{t(sendMax ? 'Everything spendable' : 'Send everything')}</span>
          </button>
          <span id="passkey-send-max-hint" className="text-center text-xs text-dfxGray-700">
            {t('Hold until the bar is full')}
          </span>
        </div>
        {feesFailed ? <p className="text-sm text-dfxGray-700">{t('Fee estimates are not available.')}</p> : null}
        {sendError ? (
          <p role="alert" className="break-words text-dfxRed-150">
            {t(sendError)}
          </p>
        ) : null}
        <button
          type="button"
          className={primary}
          disabled={!canContinue}
          onClick={() => void prepareSend(feeRate, satsAmount as string)}
        >
          {t(stage === 'preparing' ? 'Preparing the payment…' : 'Continue')}
        </button>
      </div>
    );
  }

  return (
    <CameraSurface>
      {cameraOpen ? (
        <video
          ref={videoRef}
          data-testid="passkey-send-scan"
          autoPlay
          muted
          playsInline
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : null}
      <div className="relative z-10 flex min-h-0 w-full flex-1 flex-col">
        {cameraBlocked ? (
          <>
            <div aria-hidden="true" className="min-h-0 w-full flex-[0_1_22%]" />
            <p role="alert" className="shrink-0 px-6 text-center text-[20px] font-semibold leading-[1.3]">
              {t(CAMERA_BLOCKED)}
            </p>
          </>
        ) : (
          <>
            <p className="shrink-0 px-6 pt-6 text-center text-sm">{t('Point the camera at a QR code')}</p>
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden px-6">
              <div className="relative aspect-square w-[min(68vw,260px)] max-h-full max-w-full" aria-hidden="true">
                <i className="absolute left-0 top-0 h-10 w-10 border-l-4 border-t-4 border-white" />
                <i className="absolute right-0 top-0 h-10 w-10 border-r-4 border-t-4 border-white" />
                <i className="absolute bottom-0 left-0 h-10 w-10 border-b-4 border-l-4 border-white" />
                <i className="absolute bottom-0 right-0 h-10 w-10 border-b-4 border-r-4 border-white" />
              </div>
            </div>
          </>
        )}
        {panelMessage ? <p role="status" className="mt-3 shrink-0 px-6 text-center text-sm">{t(panelMessage)}</p> : null}
        <div className={`mt-auto grid w-full shrink-0 gap-2 px-4 pb-4 ${addressBook ? 'grid-cols-3' : 'grid-cols-2'}`}>
          <button type="button" onClick={() => void onPaste()} className={CAMERA_TILE}>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.75">
              <path d="M9 5h6M9 3h6v4H9zM7 5H5v16h14V5h-2" />
            </svg>
            {t('Paste')}
          </button>
          <button type="button" onClick={openManual} className={CAMERA_TILE}>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.75">
              <path d="M4 6h16v12H4zM7 10h1m3 0h1m3 0h1M7 14h10" />
            </svg>
            {t('Enter')}
          </button>
          {addressBook ? (
            <button ref={addressBookButtonRef} type="button" onClick={openAddressBook} className={CAMERA_TILE}>
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.75">
                <path d="M5 4h14v16H5zM9 4v16M12 9h4M12 13h4" />
              </svg>
              {t('Address book')}
            </button>
          ) : null}
        </div>
      </div>
      {manualOpen ? (
        <PasskeySheet title={t('Enter recipient')} onClose={closeManual}>
          <div className="grid gap-5">
            <label className="grid gap-2 text-sm font-semibold">
              {t('Address or payment request')}
              <input
                autoFocus
                value={destination}
                aria-label={t('Address or payment request')}
                onChange={(event) => setDestination(event.target.value)}
                className="min-h-[52px] rounded-xl border border-dfxGray-500 px-4 text-base font-normal"
              />
            </label>
            <button
              type="button"
              className={primary}
              disabled={destination.trim() === ''}
              onClick={() => {
                selectDestination(destination);
              }}
            >
              {t('Continue')}
            </button>
          </div>
        </PasskeySheet>
      ) : null}
      {addressBookOpen && addressBook ? (
        <PasskeyAddressBook
          entries={addressBook.entries}
          returnFocus={addressBookButtonRef.current}
          onClose={closeAddressBook}
          onSelect={selectDestination}
        />
      ) : null}
    </CameraSurface>
  );
}
