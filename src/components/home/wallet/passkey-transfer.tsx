import type { KeyRing } from '@dfx.swiss/wallet';
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import QRCode from 'react-qr-code';
import { useLayoutContext } from '../../../contexts/layout.context';
import { useSettingsContext } from '../../../contexts/settings.context';
import { useClipboard } from '../../../hooks/clipboard.hook';
import PasskeyAddressBook, { type PasskeyAddressBookSource } from './passkey-address-book';
import './passkey-camera.css';
import './passkey-receive.css';
import './passkey-send-amount.css';
import './passkey-send-done.css';
import './passkey-send-review.css';
import { coveredIndex, formatBtc, parseSats, receiveAddress as bitcoinReceiveAddress } from './passkey-bitcoin';
import { passkeyMessage } from './passkey-host';
import PasskeySheet from './passkey-sheet';
import { useSendPageStep } from './passkey-wallet-page';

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

// Four equal slots across a stage of at most 560px: 16px inset on each side and three 8px gaps.
// The row already carries the 16px inset, so the query width is the content box (at most 528px).
// Camera and send footers only. Receive tile widths live in passkey-receive.css.
export const PASSKEY_ACTION_TILE_WIDTH = 'clamp(72px, calc((min(100cqi, 528px) - 24px) / 4), 126px)';

const PASSKEY_TILE_STYLE: CSSProperties = { width: PASSKEY_ACTION_TILE_WIDTH, maxWidth: '100%' };

const ACTION_TILE =
  'grid min-h-[72px] min-w-0 shrink-0 content-start justify-items-center gap-1 rounded-[16px] px-1 pb-2 pt-[14px] text-center text-sm font-semibold leading-[1.25] break-words [hyphens:auto] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';

// Shared by the blocked and live camera footers. The fill is the same blue as dfxBlue-800 at 72%.
const CAMERA_TILE = `${ACTION_TILE} border border-white/20 bg-[rgba(7,36,64,0.72)] text-white backdrop-blur-[8px] focus-visible:outline-white`;

const RECEIVE_TILE = `${ACTION_TILE} border border-dfxGray-500 bg-white text-dfxBlue-800 focus-visible:outline-dfxBlue-800`;

const ACTION_ROW = 'flex flex-wrap items-stretch justify-center gap-2 px-4 [container-type:inline-size]';

const TILE_ICON = 'block h-6 w-6 shrink-0';

function BankMark(): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      className={TILE_ICON}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 10l9-6 9 6M5 10v8M19 10v8M9 10v8M15 10v8M3 20h18" />
    </svg>
  );
}

// Width and height come from the layout scrollport, not the host viewport. Layout p-5 is cancelled
// only when the padded column reaches that edge. A phone scrollport (under 640px) runs the camera
// through the bottom edge; the tiles keep their own 16px inset. A desk scrollport starts the page
// 24px down and stops the camera 24px above the bottom. A negative margin-bottom removes page
// padding that would otherwise stick out past that edge and grow a scrollbar.
const CAMERA_DESK_INSET = 24;
const CAMERA_PHONE_MAX_WIDTH = 640;
const CAMERA_SURFACE =
  'passkey-camera-surface relative flex min-h-0 w-full flex-col overflow-x-hidden overflow-y-auto bg-[#04121f] text-white max-sm:rounded-none sm:rounded-[20px]';

// The stage is the size container. Below 440px the 46% finder and the 22% warning meet the footer,
// so those anchors drop into the column and the footer stops using the free-space margin.
const CAMERA_STAGE = 'relative flex min-h-0 w-full flex-1 flex-col overflow-y-auto [container-type:size]';
const CAMERA_FINDER_LAYER = [
  'pointer-events-none absolute inset-0 z-[1] overflow-hidden',
  '[@container(max-height:440px)]:!static',
  '[@container(max-height:440px)]:!inset-auto',
  '[@container(max-height:440px)]:flex',
  '[@container(max-height:440px)]:min-h-0',
  '[@container(max-height:440px)]:flex-1',
  '[@container(max-height:440px)]:items-center',
  '[@container(max-height:440px)]:justify-center',
].join(' ');
const CAMERA_FINDER = [
  'absolute left-1/2 top-[46%] aspect-square w-[min(236px,55cqh,62cqw)] -translate-x-1/2 -translate-y-1/2 rounded-[22px]',
  'sm:w-[min(220px,40cqh)]',
  '[@container(max-height:440px)]:!relative',
  '[@container(max-height:440px)]:!left-auto',
  '[@container(max-height:440px)]:!top-auto',
  '[@container(max-height:440px)]:!translate-x-0',
  '[@container(max-height:440px)]:!translate-y-0',
  '[@container(max-height:440px)]:!h-auto',
  '[@container(max-height:440px)]:!max-h-full',
  '[@container(max-height:440px)]:!max-w-full',
  '[@container(max-height:440px)]:!w-[min(100%,168px,60cqmin)]',
].join(' ');
const CAMERA_WARNING = [
  'absolute left-6 right-6 top-[22%] z-10 text-center',
  '[@container(max-height:440px)]:!static',
  '[@container(max-height:440px)]:!inset-auto',
  '[@container(max-height:440px)]:shrink-0',
  '[@container(max-height:440px)]:px-6',
  '[@container(max-height:440px)]:pt-5',
].join(' ');
const CAMERA_HINT = [
  'passkey-camera-hint absolute inset-x-0 top-0 z-10 bg-gradient-to-b from-black/60 to-transparent px-6 pb-8 pt-5 text-center text-[20px] font-semibold leading-[1.3]',
  '[@container(max-height:440px)]:!static',
  '[@container(max-height:440px)]:!inset-auto',
  '[@container(max-height:440px)]:shrink-0',
  '[@container(max-height:440px)]:bg-none',
  '[@container(max-height:440px)]:pb-3',
].join(' ');
const CAMERA_STATUS =
  'relative z-10 mt-auto shrink-0 px-6 pb-2 text-center text-sm leading-[1.43] [@container(max-height:440px)]:!mt-0';
const CAMERA_SHORT_SPACER =
  'pointer-events-none hidden min-h-0 [@container(max-height:440px)]:block [@container(max-height:440px)]:flex-1';
const CAMERA_ACTIONS = `passkey-camera-tools ${ACTION_ROW} relative z-20 shrink-0 pb-4 [@container(max-height:440px)]:!mt-0`;
// A short viewport traps the sheet in the camera scrollport. A tall one leaves it on the window.
const MANUAL_SHEET_ANCHOR = [
  '[@media(max-height:440px)]:absolute',
  '[@media(max-height:440px)]:inset-0',
  '[@media(max-height:440px)]:z-50',
  '[@media(max-height:440px)]:overflow-y-auto',
  '[@media(max-height:440px)]:[transform:translateZ(0)]',
  '[@media(max-height:440px)]:[&_[role=dialog]]:max-h-full',
].join(' ');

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

function cameraPhone(scrollRect: Pick<DOMRect, 'width'>): boolean {
  return scrollRect.width < CAMERA_PHONE_MAX_WIDTH;
}

// The send page main owns the heading. Only the camera stage mounts this surface, so amount, review
// and the sent result keep the page's own margin. The offset is from the scrollport, not the window:
// a narrow widget inside a wide viewport stays a phone.
export function cameraHeaderStyle(scroll: HTMLElement, host: HTMLElement): { marginTop: string } {
  const scrollRect = scroll.getBoundingClientRect();
  const hostRect = host.getBoundingClientRect();
  const desiredTop = scrollRect.top + (cameraPhone(scrollRect) ? 0 : CAMERA_DESK_INSET);
  const marginTop = paddingPx(getComputedStyle(host).marginTop) + (desiredTop - hostRect.top);
  return { marginTop: cameraPx(marginTop) };
}

function cameraPageHost(panel: HTMLElement): HTMLElement | null {
  const host = panel.closest('main');
  return host instanceof HTMLElement ? host : null;
}

// Measured box for the camera stage only. Amount, review and result do not render this surface.
export function cameraSurfaceStyle(
  scroll: HTMLElement,
  panel: HTMLElement,
): { marginLeft: string; width: string; height: string; maxWidth: string } {
  const scrollRect = scroll.getBoundingClientRect();
  const endInset = cameraPhone(scrollRect) ? 0 : CAMERA_DESK_INSET;
  const height = cameraPx(Math.max(0, scrollRect.bottom - panel.getBoundingClientRect().top - endInset));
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

// Receive uses the viewport, not the scrollport width: a narrow shell inside a desk viewport stays a desk.
const RECEIVE_PHONE_MEDIA = '(max-width: 639px)';
const RECEIVE_DESK_TOP = 24;

function receivePhone(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(RECEIVE_PHONE_MEDIA).matches;
}

export interface ReceiveMainFrame {
  marginTop: string;
  marginLeft: string;
  marginRight: string;
  width: string;
  height: string;
  maxWidth: string;
}

// Height follows the layout scrollport. On a phone, both inline margins cancel the shell's measured
// padding when that padding is a real length and the padded column reaches the scrollport. One side
// alone shifts a centered column. A borderless or short parent keeps the CSS width. Desk stays inset
// 24px from the scrollport top and does not bleed, even when the scrollport itself is narrow.
export function receiveMainStyle(scroll: HTMLElement, main: HTMLElement): ReceiveMainFrame {
  const scrollRect = scroll.getBoundingClientRect();
  const mainRect = main.getBoundingClientRect();
  const phone = receivePhone();
  const desiredTop = scrollRect.top + (phone ? 0 : RECEIVE_DESK_TOP);
  const marginTop = paddingPx(getComputedStyle(main).marginTop) + (desiredTop - mainRect.top);
  const frame: ReceiveMainFrame = {
    marginTop: cameraPx(marginTop),
    marginLeft: '',
    marginRight: '',
    width: '',
    height: cameraPx(Math.max(0, scrollRect.bottom - desiredTop)),
    maxWidth: '',
  };
  if (!phone) return frame;
  const parent = main.parentElement;
  const padded = paddedColumn(main, scroll);
  if (!parent || !padded) return frame;
  const padStyle = getComputedStyle(padded);
  const padLeft = paddingPx(padStyle.paddingLeft);
  const padRight = paddingPx(padStyle.paddingRight);
  if (padLeft <= 0 || padRight <= 0) return frame;
  const parentRect = parent.getBoundingClientRect();
  if (parentRect.width + padLeft + padRight < scrollRect.width - 1) return frame;
  return {
    ...frame,
    marginLeft: cameraPx(-padLeft),
    marginRight: cameraPx(-padRight),
    width: cameraPx(scrollRect.width),
    maxWidth: 'none',
  };
}

export function clearReceiveMainFrame(main: HTMLElement | null): void {
  if (!main) return;
  main.style.removeProperty('margin-top');
  main.style.removeProperty('margin-right');
  main.style.removeProperty('margin-bottom');
  main.style.removeProperty('margin-left');
  main.style.removeProperty('width');
  main.style.removeProperty('max-width');
  main.style.removeProperty('height');
}

export function bindReceiveMain(scroll: HTMLElement | null | undefined, main: HTMLElement | null): () => void {
  if (!scroll || !main) return () => undefined;
  const apply = (): void => {
    clearReceiveMainFrame(main);
    const next = receiveMainStyle(scroll, main);
    main.style.marginTop = next.marginTop;
    if (next.marginLeft !== '') main.style.marginLeft = next.marginLeft;
    if (next.marginRight !== '') main.style.marginRight = next.marginRight;
    if (next.width !== '') main.style.width = next.width;
    if (next.maxWidth !== '') main.style.maxWidth = next.maxWidth;
    main.style.height = next.height;
    const overflow = scroll.scrollHeight - scroll.clientHeight;
    main.style.marginBottom = cameraPx(-Math.max(0, overflow));
  };
  apply();
  if (typeof ResizeObserver !== 'function') return () => undefined;
  const observer = new ResizeObserver(apply);
  observer.observe(scroll);
  return () => observer.disconnect();
}

// Amount, review and sent fill the layout scrollport from the stage's own top. The action row's
// padding is the 24px bottom inset. Done uses that measurement at every width, so a short host does
// not keep a 100dvh stage: on a desktop page the stage already starts 24px down, and the measured
// remainder is the old calc(100dvh - 24px) when the scrollport is the viewport. A wide host at least
// 720px tall is a normal desktop window. Amount and review then leave the inline size unset and set
// data-send-desk, which turns the fixed spacers back on for the measured 1280×720 coordinates.
// A negative margin-bottom removes blank scroll below the stage. Taller content scrolls inside it.
// A software keyboard can shrink only the visual viewport on Android, iOS and iPadOS. When scale is 1
// and offsetTop + height clips the scrollport, the stage stops at that visual bottom in layout
// coordinates and the negative margin is cleared so the page can still scroll. Pinch zoom is ignored.
const SEND_DESK_HOST_HEIGHT = 720;

function sendStagePhone(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(RECEIVE_PHONE_MEDIA).matches;
}

function sendHostIsDesk(scroll: HTMLElement): boolean {
  return !sendStagePhone() && scroll.clientHeight >= SEND_DESK_HOST_HEIGHT;
}

function sendStageMeasures(stage: HTMLElement, desk: boolean): boolean {
  return stage.dataset.testid === 'passkey-send-done' || !desk;
}

// Layout-viewport coordinates: getBoundingClientRect() of the unpanned page, plus the visual
// viewport's own offsetTop. The bottom is offsetTop + height, not height alone, so a browser pan
// keeps the visible edge. Scale other than 1 is pinch zoom and does not clip.
function sendStageFrameBox(scroll: HTMLElement, stage: HTMLElement): { available: number; clipped: boolean } {
  const scrollRect = scroll.getBoundingClientRect();
  const stageRect = stage.getBoundingClientRect();
  const scrollBottom = scrollRect.top + scroll.clientHeight;
  const viewport = window.visualViewport;
  let bottom = scrollBottom;
  let clipped = false;
  if (viewport && viewport.scale === 1 && Math.round(viewport.height) < window.innerHeight) {
    const visualBottom = viewport.offsetTop + viewport.height;
    if (Math.round(visualBottom) < Math.round(scrollBottom)) {
      bottom = visualBottom;
      clipped = true;
    }
  }
  return { available: Math.max(0, bottom - stageRect.top), clipped };
}

export function sendStageMinHeight(scroll: HTMLElement, stage: HTMLElement): string {
  const frame = sendStageFrameBox(scroll, stage);
  const desk = !frame.clipped && sendHostIsDesk(scroll);
  return sendStageMeasures(stage, desk) ? cameraPx(frame.available) : '';
}

export function clearSendStageFrame(stage: HTMLElement | null): void {
  if (!stage) return;
  stage.style.removeProperty('min-height');
  stage.style.removeProperty('max-height');
  stage.style.removeProperty('margin-bottom');
  stage.style.removeProperty('overflow-y');
}

export function bindSendStageFrame(scroll: HTMLElement | null | undefined, stage: HTMLElement | null): () => void {
  if (!scroll || !stage) return () => undefined;
  const apply = (): void => {
    // Drop the previous correction only. Clearing min-height moves the measured top and loops.
    stage.style.marginBottom = '0px';
    const frame = sendStageFrameBox(scroll, stage);
    const desk = !frame.clipped && sendHostIsDesk(scroll);
    if (desk) stage.dataset.sendDesk = '';
    else delete stage.dataset.sendDesk;
    if (!sendStageMeasures(stage, desk)) {
      clearSendStageFrame(stage);
      return;
    }
    const minHeight = cameraPx(frame.available);
    stage.style.minHeight = minHeight;
    const available = Number.parseFloat(minHeight);
    if (stage.scrollHeight > available + 1) {
      stage.style.maxHeight = minHeight;
      stage.style.overflowY = 'auto';
    } else {
      stage.style.removeProperty('max-height');
      stage.style.removeProperty('overflow-y');
    }
    if (frame.clipped) return;
    const overflow = scroll.scrollHeight - scroll.clientHeight;
    stage.style.marginBottom = cameraPx(-Math.max(0, overflow));
  };
  apply();
  let observer: ResizeObserver | undefined;
  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(apply);
    observer.observe(scroll);
  }
  const viewport = window.visualViewport;
  const onVisual = (): void => apply();
  viewport?.addEventListener('resize', onVisual);
  viewport?.addEventListener('scroll', onVisual);
  return () => {
    observer?.disconnect();
    viewport?.removeEventListener('resize', onVisual);
    viewport?.removeEventListener('scroll', onVisual);
  };
}

function SendStageFrame({
  className,
  testId,
  children,
}: {
  className: string;
  testId?: string;
  children: ReactNode;
}): JSX.Element {
  const stageRef = useRef<HTMLDivElement>(null);
  const scrollRef = useLayoutContext()?.scrollRef;
  const barHidden = useSendPageStep()?.barHidden;
  useLayoutEffect(() => bindSendStageFrame(scrollRef?.current, stageRef.current), [className, scrollRef, barHidden]);
  return (
    <div ref={stageRef} className={`group ${className}`} data-testid={testId}>
      {children}
    </div>
  );
}

export function bindCameraSurface(scroll: HTMLElement | null | undefined, panel: HTMLElement | null): () => void {
  if (!scroll || !panel) return () => undefined;
  // Captured while the panel is still mounted. Cleanup runs after React detaches it, so closest()
  // would no longer see the page main and the heading margin would stick into amount and review.
  const host = cameraPageHost(panel);
  const apply = (): void => {
    // Reset first so the overflow below is the real one, not a correction already applied.
    panel.style.marginBottom = '0px';
    host?.style.removeProperty('margin-top');
    if (host) host.style.marginTop = cameraHeaderStyle(scroll, host).marginTop;
    const next = cameraSurfaceStyle(scroll, panel);
    panel.style.marginLeft = next.marginLeft;
    panel.style.width = next.width;
    panel.style.height = next.height;
    panel.style.maxWidth = next.maxWidth;
    const overflow = scroll.scrollHeight - scroll.clientHeight;
    panel.style.marginBottom = cameraPx(-Math.max(0, overflow));
  };
  apply();
  let observer: ResizeObserver | undefined;
  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(apply);
    observer.observe(scroll);
  }
  return () => {
    observer?.disconnect();
    host?.style.removeProperty('margin-top');
  };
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
  onBuy,
  buyDisabled = false,
}: {
  // Only the families GET /v1/wallet/config enables.
  families: ReceiveFamily[];
  bitcoinLabel: string;
  receiveIndex?: number;
  readReceive: (family: ReceiveFamily) => string;
  onReceiveError: (message?: string) => void;
  onBuy?: () => void;
  buyDisabled?: boolean;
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
    <div className="passkey-receive-stage" data-testid="passkey-receive-stage">
      {families.length > 1 ? (
        <div className="flex shrink-0 items-center justify-center gap-2 px-5 pb-3">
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
        <div className="passkey-receive-fit">
          <div className="passkey-receive-card" data-testid="passkey-receive-card">
            <div className="passkey-receive-qr" data-testid="passkey-receive-qr">
              {address !== '' ? (
                <QRCode
                  value={address}
                  fgColor="#072440"
                  bgColor="#ffffff"
                  style={{ width: '100%', height: '100%' }}
                />
              ) : null}
            </div>
            <p className="passkey-receive-address" data-testid="passkey-receive-address" aria-label={address}>
              {addressGroups(address).map((group, index) => (
                <span key={`${index}:${group}`}>{group}</span>
              ))}
            </p>
          </div>
          <div className="passkey-receive-tiles justify-center" data-columns={typeof share === 'function' ? 3 : 2}>
            <button type="button" onClick={() => copy(address)} className={`passkey-receive-tile ${RECEIVE_TILE}`}>
              <svg
                viewBox="0 0 24 24"
                className={TILE_ICON}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M9 9h10v10H9zM5 15V5h10" />
              </svg>
              {translate('screens/home', isCopying ? 'Copied' : 'Copy')}
            </button>
            {typeof share === 'function' ? (
              <button
                type="button"
                onClick={() => void share.call(navigator, { text: address }).catch(() => undefined)}
                className={`passkey-receive-tile ${RECEIVE_TILE}`}
              >
                <svg
                  viewBox="0 0 24 24"
                  className={TILE_ICON}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M12 3v12M8 7l4-4 4 4M5 12v7a1 1 0 001 1h12a1 1 0 001-1v-7" />
                </svg>
                {translate('screens/home', 'Share')}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => onBuy?.()}
              disabled={buyDisabled}
              className={`passkey-receive-tile ${RECEIVE_TILE}`}
            >
              <BankMark />
              {translate('screens/home', 'Bank purchase')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

type SendStage = 'camera' | 'amount' | 'preparing' | 'review' | 'submitting' | 'done';

// One visible page heading. Camera and recipient entry stay on Send. The sent result has no page bar.
function sendStepHeading(stage: SendStage): 'Send' | 'Amount' | 'Check the payment' | null {
  if (stage === 'done') return null;
  if (stage === 'review' || stage === 'submitting') return 'Check the payment';
  if (stage === 'camera') return 'Send';
  return 'Amount';
}

export const SEND_MAX_HOLD_MS = 1200;
export const SEND_AMOUNT_FONT_SIZE =
  'clamp(20px, min(14.5cqw, calc((100cqw - 52px) / (var(--chars) * 0.62))), 60px)';

const INSUFFICIENT_FUNDS = 'Insufficient funds';
const SMALLER_AMOUNT_HINT = 'Enter a smaller amount.';

function InsufficientFundsNotice({ id, title, hint }: { id: string; title: string; hint: string }): JSX.Element {
  return (
    <div
      id={id}
      role="alert"
      className="grid w-[min(100%,350px)] grid-cols-[auto_1fr] items-start gap-3 break-words rounded-[16px] bg-[#f7ecef] p-4 text-left text-[#ae445f] max-sm:row-start-3"
    >
      <svg
        viewBox="0 0 24 24"
        className="mt-0.5 h-5 w-5 shrink-0"
        aria-hidden="true"
        focusable="false"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 8v4m0 4h.01" />
      </svg>
      <div className="min-w-0">
        <strong className="mb-1 block text-base font-semibold leading-[24px]">{title}</strong>
        <p className="text-sm font-normal leading-[20px] text-dfxBlue-800">{hint}</p>
      </div>
    </div>
  );
}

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
  onSell,
  sellDisabled = false,
}: {
  loadFees: () => Promise<SendFees>;
  send: SendPayment;
  progress?: SendProgress;
  addressBook?: PasskeyAddressBookSource;
  onDone?: () => void;
  onSell?: () => void;
  sellDisabled?: boolean;
}): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string, values?: Record<string, string | number>) => translate('screens/home', key, values);
  const sendPageStep = useSendPageStep();
  const reportSendStep = sendPageStep?.report;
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
  const sendErrorId = useId();
  const feeHelpId = useId();
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null);
  const doneHeadingRef = useRef<HTMLHeadingElement>(null);
  const addressBookButtonRef = useRef<HTMLButtonElement>(null);
  const enterButtonRef = useRef<HTMLButtonElement>(null);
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

  useLayoutEffect(() => {
    reportSendStep?.(sendStepHeading(stage));
  }, [stage, reportSendStep]);

  useLayoutEffect(() => {
    if (!reportSendStep) return undefined;
    return () => reportSendStep(undefined);
  }, [reportSendStep]);

  useEffect(() => {
    if (!reportSendStep || stage !== 'review') return;
    document.getElementById('passkey-wallet-page-title')?.focus();
  }, [stage, reportSendStep]);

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
      // Wallet API uses the error code as Error.message. Normalize it to the localized notice title.
      const message = passkeyMessage(caught);
      setSendError(message === 'InsufficientFunds' ? INSUFFICIENT_FUNDS : message);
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
      setPanelMessage(undefined);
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
    'min-h-[52px] w-full rounded-[12px] border border-[transparent] bg-dfxBlue-800 px-4 py-2 text-base font-semibold leading-[1.5] text-white disabled:border-dfxGray-400 disabled:bg-dfxGray-400 disabled:text-dfxGray-800';
  const quiet =
    'min-h-[44px] w-full rounded-[12px] border-0 bg-[transparent] px-4 py-1 text-sm font-semibold leading-[1.43] text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800 disabled:text-dfxGray-800';
  const flow = 'mx-auto flex w-full max-w-[520px] flex-col';
  const actions =
    'mt-auto grid gap-2 bg-[linear-gradient(180deg,rgba(255,255,255,0),#ffffff_24%)] pt-4 pb-6 group-data-[send-desk]:mt-0 group-data-[send-desk]:bg-none group-data-[send-desk]:pt-5';

  if (stage === 'done' && result && review) {
    return (
      <SendStageFrame
        className={`${flow} passkey-send-done data-[send-desk]:justify-center data-[send-desk]:gap-0`}
        testId="passkey-send-done"
      >
        <div className="passkey-send-done-content grid flex-1 place-content-center justify-items-center gap-2 px-0 text-center [container-type:inline-size] group-data-[send-desk]:flex-none group-data-[send-desk]:place-content-start">
          <span className="grid h-[72px] w-[72px] place-items-center rounded-full bg-[#e9f7ef] text-dfxGreen-300">
            <svg viewBox="0 0 24 24" className="passkey-send-done-check h-9 w-9" fill="none" stroke="currentColor" strokeWidth="2.25">
              <path d="M5 12l5 5 9-10" />
            </svg>
          </span>
          <div className="grid justify-items-center gap-1 pb-2 pt-4 text-center">
            <h2
              ref={doneHeadingRef}
              id={sendPageStep?.barHidden ? 'passkey-wallet-page-title' : undefined}
              tabIndex={-1}
              className="text-base font-normal leading-[1.5] text-dfxBlue-800 focus:outline-none"
            >
              <span role="status">{t('Sent')}</span>
            </h2>
            <p className="passkey-send-done-amount font-bold leading-[1.1] tabular-nums text-dfxBlue-800">
              {formatBtc(review.amount)}
            </p>
            <p className="max-w-full break-all font-mono text-sm leading-[1.43] text-dfxGray-800">{review.destination}</p>
          </div>
          {result.alreadySubmitted ? (
            <p className="text-sm leading-[1.43] text-dfxBlue-800">{t('This payment was already submitted.')}</p>
          ) : null}
          <p className="pt-2 text-sm leading-[1.43] text-dfxGray-800">{t('Transaction ID')}</p>
          <p data-testid="passkey-send-txid" className="max-w-full select-all break-all font-mono text-sm leading-[1.43]">
            {result.txid}
          </p>
          <p className="max-w-sm text-sm leading-[1.43] text-dfxGray-800">
            {t('It appears in the history once the network has seen it.')}
          </p>
        </div>
        <div className={`passkey-send-done-actions ${actions}`}>
          <button type="button" className={primary} onClick={onDone}>
            {t('Done')}
          </button>
          {addressBook ? (
            <button type="button" className={quiet} onClick={() => addressBook.save(review.destination)}>
              {t('Save address to address book')}
            </button>
          ) : null}
        </div>
      </SendStageFrame>
    );
  }

  if ((stage === 'review' || stage === 'submitting') && review) {
    const disabled = stage === 'submitting' || refreshingReview;
    const rows: [string, string][] = [
      [t('Network fee'), `${formatBtc(review.fee)} (${t('{{rate}} sat/vB', { rate: review.feeRate })})`],
      [t('Change back to your wallet'), formatBtc(review.change)],
    ];
    return (
      <SendStageFrame
        className={`${flow} passkey-send-review gap-4 [container-type:inline-size] data-[send-desk]:min-h-0 data-[send-desk]:gap-0`}
        testId="passkey-send-review"
      >
        {sendPageStep ? null : (
          <h2
            ref={reviewHeadingRef}
            tabIndex={-1}
            className="text-[20px] font-bold leading-[1.3] text-dfxBlue-800 focus:outline-none"
          >
            {t('Check the payment')}
          </h2>
        )}
        <div className="grid justify-items-center gap-1 pb-6 pt-8 text-center group-data-[send-desk]:min-h-[163px] group-data-[send-desk]:content-start">
          <p className="passkey-review-value font-bold leading-[1.1] tabular-nums text-dfxBlue-800">
            {formatBtc(review.amount)}
          </p>
          <p className="passkey-review-address max-w-full break-all font-mono text-sm leading-[1.43] text-dfxGray-800">{review.destination}</p>
        </div>
        <fieldset disabled={disabled} className="m-0 min-w-0 border-0 p-0 group-data-[send-desk]:mt-4">
          <legend className="mb-2 text-sm font-semibold leading-[1.43] text-dfxBlue-800 group-data-[send-desk]:mb-4">
            {t('Speed')}
          </legend>
          <div className="passkey-review-speeds grid grid-cols-3 gap-0 rounded-[16px] bg-dfxGray-300 p-1">
            {FEE_CHOICES.map((choice) => (
              <button
                key={choice}
                type="button"
                aria-pressed={feeRate === choice}
                onClick={() => changeFee(choice)}
                className={`grid h-[56px] place-content-center gap-1 rounded-[12px] px-2 text-sm font-semibold leading-[1.43] disabled:cursor-not-allowed disabled:text-dfxGray-700 ${
                  feeRate === choice ? 'bg-dfxBlue-800 text-white' : 'bg-transparent text-dfxBlue-400'
                }`}
              >
                <span className="block font-semibold">{t(FEE_LABELS[choice])}</span>
                {fees ? (
                  <small className="block text-sm font-normal leading-[1.43]">
                    {t('{{rate}} sat/vB', { rate: fees.rates[choice] })}
                  </small>
                ) : null}
              </button>
            ))}
          </div>
        </fieldset>
        <dl className="overflow-hidden rounded-[16px] bg-dfxGray-300 group-data-[send-desk]:mt-4">
          {rows.map(([label, value]) => (
            <div
              key={label}
              className="grid min-h-[52px] grid-cols-[1fr_auto] items-center gap-3 border-t border-dfxGray-400 px-4 py-3 first:border-t-0"
            >
              <dt className="text-base text-dfxBlue-400">{label}</dt>
              <dd className="text-right text-base font-semibold text-dfxBlue-800">{value}</dd>
            </div>
          ))}
        </dl>
        <div className={`passkey-review-actions ${actions}`}>
          <button type="button" className={primary} disabled={disabled} onClick={() => decide(true)}>
            {t(stage === 'submitting' ? 'Sending…' : 'Send')}
          </button>
          <button type="button" className={quiet} disabled={disabled} onClick={() => decide(false)}>
            {t('Cancel')}
          </button>
        </div>
      </SendStageFrame>
    );
  }

  if (stage === 'amount' || stage === 'preparing') {
    const resting = stage === 'amount' && sendError === undefined;
    const useAmountStyle = stage === 'amount' && sendError !== INSUFFICIENT_FUNDS;
    const recipientName = resting ? addressBook?.entries.find((entry) => entry.address === destination)?.name : undefined;
    const recipientAddress = (
      <span className="passkey-amount-address block min-w-0 truncate font-mono text-sm font-normal leading-[1.43] text-dfxBlue-400">
        {shortAddress(destination)}
      </span>
    );
    return (
      <SendStageFrame
        className={`${flow} gap-4 data-[send-desk]:min-h-0 data-[send-desk]:gap-0 ${useAmountStyle ? 'passkey-amount-view' : ''}`}
        testId="passkey-send-amount"
      >
        <div className="grid min-h-[68px] grid-cols-[40px_1fr] items-center gap-3 rounded-[16px] bg-dfxGray-300 px-4 py-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[12px] bg-white" aria-hidden="true">
            <svg viewBox="0 0 24 24" className="passkey-amount-person h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.75">
              <path d="M12 4a4 4 0 110 8 4 4 0 010-8zM4.5 20c1.2-3.3 4-5 7.5-5s6.3 1.7 7.5 5" />
            </svg>
          </span>
          {recipientName ? (
            <span className="min-w-0">
              <span className="hidden truncate text-base font-medium leading-[1.5] group-data-[send-desk]:block">
                {recipientName}
              </span>
              {recipientAddress}
            </span>
          ) : (
            recipientAddress
          )}
        </div>
        {/* 218px and the 53px before the hold keep the desktop reference gaps. A prepare error is its own content-sized row directly under the number, inside that reserved block, so the hold and Continue stay put. The insufficient-funds notice is 80px and, with the 8px gap and the 66px amount, fills that block. On a phone the neutral number area stays 1fr / auto / 2fr so the hold meets the footer. A mounted error adds an auto row under the number and keeps those flexible spacers; the stage scrollport carries the whole message. The notice is at most 350px, the full width inside the 20px phone gutters. Fiat, the unit switch and the available balance are omitted. */}
        <div
          className={`my-auto grid w-full min-w-0 justify-items-center gap-2 py-6 [container-type:inline-size] max-sm:my-0 max-sm:flex-1 ${
            sendError
              ? 'max-sm:grid-rows-[minmax(0,1fr)_auto_auto_minmax(0,2fr)]'
              : 'max-sm:grid-rows-[minmax(0,1fr)_auto_minmax(0,2fr)]'
          } group-data-[send-desk]:mb-0 group-data-[send-desk]:mt-4 group-data-[send-desk]:min-h-[218px] group-data-[send-desk]:content-start group-data-[send-desk]:py-8`}
        >
          <label className="inline-flex max-w-full min-w-0 items-baseline justify-center gap-2 max-sm:row-start-2">
            <span className="sr-only">{t('Amount (sats)')}</span>
            <input
              type="text"
              ref={amountInputRef}
              inputMode="numeric"
              aria-label={t('Amount (sats)')}
              aria-invalid={sendError ? true : undefined}
              aria-describedby={
                [sendError ? sendErrorId : undefined, feesFailed ? feeHelpId : undefined]
                  .filter((id): id is string => id !== undefined)
                  .join(' ') || undefined
              }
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
            <span
              className="shrink-0 text-xl font-semibold text-dfxGray-800"
              style={{ fontSize: 'clamp(20px, 6cqw, 28px)' }}
            >
              sats
            </span>
          </label>
          {sendError ? (
            sendError === INSUFFICIENT_FUNDS ? (
              <InsufficientFundsNotice id={sendErrorId} title={t(sendError)} hint={t(SMALLER_AMOUNT_HINT)} />
            ) : (
              <p
                id={sendErrorId}
                role="alert"
                className="w-full min-w-0 break-words text-center text-dfxRed-150 max-sm:row-start-3"
              >
                {t(sendError)}
              </p>
            )
          ) : null}
        </div>
        <div className="grid justify-items-center gap-4 max-sm:mb-4 group-data-[send-desk]:mt-[53px]">
          <button
            type="button"
            aria-describedby="passkey-send-max-hint"
            disabled={stage === 'preparing'}
            className={`passkey-amount-hold relative isolate min-h-[44px] min-w-[220px] touch-none select-none overflow-hidden rounded-[12px] border border-dfxGray-500 bg-white px-4 py-1 text-sm font-semibold leading-[1.43] text-dfxBlue-800 disabled:cursor-not-allowed disabled:border-dfxGray-400 disabled:bg-dfxGray-300 disabled:text-dfxGray-700 ${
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
              className={`absolute inset-0 z-[-1] origin-left motion-reduce:transition-none ${
                sendMax
                  ? 'scale-x-100 bg-dfxBlue-800/[0.22]'
                  : holding
                    ? 'scale-x-100 bg-dfxBlue-800/[0.14] transition-transform duration-[1200ms] ease-linear'
                    : 'scale-x-0 bg-dfxBlue-800/[0.14] transition-transform duration-200'
              }`}
            />
            <span className="relative">{t(sendMax ? 'Everything spendable' : 'Send everything')}</span>
          </button>
          <span id="passkey-send-max-hint" className="text-center text-sm leading-[1.43] text-dfxGray-800">
            {t('Hold until the bar is full')}
          </span>
        </div>
        {feesFailed ? (
          <p id={feeHelpId} className="text-sm leading-[1.43] text-dfxGray-800 group-data-[send-desk]:mt-4">
            {t('Fee estimates are not available.')}
          </p>
        ) : null}
        <div className={`passkey-amount-actions ${actions} max-sm:mt-0`}>
          <button
            type="button"
            className={`${primary} passkey-amount-continue`}
            disabled={!canContinue}
            onClick={() => void prepareSend(feeRate, satsAmount as string)}
          >
            {t(stage === 'preparing' ? 'Preparing the payment…' : 'Continue')}
          </button>
        </div>
      </SendStageFrame>
    );
  }

  const pinActions = cameraBlocked || !panelMessage;

  return (
    <CameraSurface>
      <div className={CAMERA_STAGE}>
        {!cameraBlocked ? (
          <div
            aria-hidden="true"
            data-testid="passkey-send-radial"
            className="passkey-camera-backdrop pointer-events-none absolute inset-0"
          />
        ) : null}
        {cameraOpen ? (
          <video
            ref={videoRef}
            data-testid="passkey-send-scan"
            autoPlay
            muted
            playsInline
            className="absolute inset-0 z-0 h-full w-full object-cover"
          />
        ) : null}
        {cameraBlocked ? (
          <div className={CAMERA_WARNING}>
            <p role="alert" className="passkey-camera-text text-[20px] font-semibold leading-[1.3]">
              {t(CAMERA_BLOCKED)}
            </p>
            {panelMessage ? (
              <p role="status" className="mt-3 text-sm leading-[1.43]">
                {t(panelMessage)}
              </p>
            ) : null}
          </div>
        ) : (
          <p className={CAMERA_HINT}>{t('Point the camera at a QR code')}</p>
        )}
        {!cameraBlocked ? (
          <div className={CAMERA_FINDER_LAYER}>
            <div
              aria-hidden="true"
              data-testid="passkey-send-finder"
              className={CAMERA_FINDER}
              style={{ boxShadow: '0 0 0 999px rgba(0, 0, 0, 0.35)' }}
            >
              <i className="absolute left-0 top-0 h-11 w-11 rounded-tl-[22px] border-l-4 border-t-4 border-white" />
              <i className="absolute right-0 top-0 h-11 w-11 rounded-tr-[22px] border-r-4 border-t-4 border-white" />
              <i className="absolute bottom-0 left-0 h-11 w-11 rounded-bl-[22px] border-b-4 border-l-4 border-white" />
              <i className="absolute bottom-0 right-0 h-11 w-11 rounded-br-[22px] border-b-4 border-r-4 border-white" />
            </div>
          </div>
        ) : (
          <div aria-hidden="true" className={CAMERA_SHORT_SPACER} />
        )}
        {!cameraBlocked && panelMessage ? <p role="status" className={CAMERA_STATUS}>{t(panelMessage)}</p> : null}
        <div className={`${CAMERA_ACTIONS}${pinActions ? ' mt-auto' : ''}`} lang={locale}>
          <button type="button" onClick={() => void onPaste()} className={CAMERA_TILE} style={PASSKEY_TILE_STYLE}>
            <svg
              viewBox="0 0 24 24"
              className={TILE_ICON}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9 4h6v3H9zM7 5H5v15h14V5h-2" />
            </svg>
            {t('Paste')}
          </button>
          <button
            ref={enterButtonRef}
            type="button"
            onClick={openManual}
            className={CAMERA_TILE}
            style={PASSKEY_TILE_STYLE}
          >
            <svg
              viewBox="0 0 24 24"
              className={TILE_ICON}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3 7a1 1 0 011-1h16a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1zM7 10h.01M11 10h.01M15 10h.01M7 14h10" />
            </svg>
            {t('Enter')}
          </button>
          {addressBook ? (
            <button
              ref={addressBookButtonRef}
              type="button"
              onClick={openAddressBook}
              className={CAMERA_TILE}
              style={PASSKEY_TILE_STYLE}
            >
              <svg
                viewBox="0 0 24 24"
                className={TILE_ICON}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M6 3h12a1 1 0 011 1v16a1 1 0 01-1 1H6a1 1 0 01-1-1V4a1 1 0 011-1zM12 8.5a2 2 0 110 4 2 2 0 010-4zM8.5 16.5c.7-1.6 2-2.4 3.5-2.4s2.8.8 3.5 2.4M3 7h2M3 12h2M3 17h2" />
              </svg>
              {t('Address book')}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => onSell?.()}
            disabled={sellDisabled}
            className={CAMERA_TILE}
            style={PASSKEY_TILE_STYLE}
          >
            <BankMark />
            {t('Bank account')}
          </button>
        </div>
      </div>
      {manualOpen ? (
        <div className={`passkey-camera-sheet ${MANUAL_SHEET_ANCHOR}`}>
          <PasskeySheet title={t('Enter recipient')} onClose={closeManual} returnFocus={enterButtonRef.current}>
            <div className="grid gap-5">
              <label className="grid gap-2 text-sm font-semibold leading-[1.43] text-dfxBlue-800">
                {t('Address or payment request')}
                <input
                  autoFocus
                  value={destination}
                  aria-label={t('Address or payment request')}
                  onChange={(event) => setDestination(event.target.value)}
                  className="h-[52px] w-full rounded-[12px] border border-dfxGray-500 bg-white px-4 text-base font-normal leading-[1.5] text-dfxBlue-800 focus-visible:border-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800"
                />
              </label>
              <button
                type="button"
                className={`${primary} passkey-manual-submit`}
                disabled={destination.trim() === ''}
                onClick={() => {
                  selectDestination(destination);
                }}
              >
                {t('Continue')}
              </button>
            </div>
          </PasskeySheet>
        </div>
      ) : null}
      {addressBookOpen && addressBook ? (
        <div className="passkey-camera-sheet">
          <PasskeyAddressBook
            entries={addressBook.entries}
            returnFocus={addressBookButtonRef.current}
            onClose={closeAddressBook}
            onSelect={selectDestination}
          />
        </div>
      ) : null}
    </CameraSurface>
  );
}
