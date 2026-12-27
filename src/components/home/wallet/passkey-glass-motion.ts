import { useLayoutEffect } from 'react';

const ultraSetup = '[aria-labelledby="passkey-ultra-setup-title"]';
const selectionButtons = [
  '[data-glass="segment"]',
  '[data-glass="switch"]',
  '[aria-labelledby^="passkey-settings-"][role="group"]',
  '[data-testid="passkey-network-choice"]',
  '[data-testid="passkey-receive-kind"]',
  '[data-testid="passkey-receive-stage"] > .flex.shrink-0.justify-center',
  '[data-testid="passkey-spark-receive"] > .flex.shrink-0.justify-center',
  '[data-testid="passkey-spark-receive-unit"]',
  '[data-testid="passkey-spark-send-entry"] > .flex.justify-center',
  'header [role="group"].auto-cols-fr',
  '.passkey-review-speeds',
  ultraSetup,
]
  .map((group) => `${group} > button[aria-pressed]`)
  .join(', ');

const tileButtons = 'button.passkey-receive-tile, button.passkey-send-tile';
const tabGroup = '.dfx-wallet-trade-stack ul[role="tablist"].bg-dfxGray-400';
const tabAnchor = `${tabGroup} > li > a[role="tablist"][data-toggle="tab"]`;
const tabChoices = `${tabAnchor}:not(.cursor-default)`;
const activeTabClass = /(?:^|\s)bg-dfxGray-500(?:\s|$)/;

// Keep DOM selector lists flat so both browsers and the Jest DOM can use them.
export const glassMotionSelectors = {
  selectionButtons,
  tileButtons,
  tabGroup,
  tabChoices,
  tileRows: '.passkey-receive-tiles, .passkey-send-tiles',
  controls: [
    '[data-glass="back"], [data-glass="close"], [data-glass="action"], [data-glass="card-control"]',
    '[data-glass="dock-action"]',
    '[data-glass="primary"], .dfx-wallet-primary-action, button.bg-dfxBlue-800.text-white:not([aria-pressed])',
    '.dfx-wallet-content button.bg-primary-blue:not([aria-pressed])',
    '.dfx-wallet-content button.bg-primary-red:not([aria-pressed])',
    'button.bg-dfxRedBlue-400.text-white',
    'button.border.border-dfxGray-500:not([aria-pressed]):not(.text-white)',
    'a[href].border.border-dfxGray-500:not([aria-pressed]):not(.text-white)',
    'button.bg-white.text-dfxBlue-800.font-semibold:not([aria-pressed])',
    'button.w-full.border-0.px-4.py-1.text-dfxBlue-800',
    'button.grid.h-11.w-11.place-items-center.bg-white, .passkey-amount-unit',
    'main .flex.items-start.justify-between > button.rounded-lg[aria-label]',
    'main button.-ml-2.items-center.gap-1',
    '[data-testid="passkey-send-camera-off"] button.bg-white',
    'section[aria-labelledby="passkey-fiat-title"] button.bg-white',
    '.dfx-wallet-amount-row > h2 + * > :last-child button',
    '.dfx-wallet-amount-row > h2 + * > :last-child [role="button"]',
    '.dfx-wallet-trade-stack button.flex.h-full.rounded[aria-label]',
    '[data-testid="passkey-exit-watch"] button[aria-pressed]',
    '[data-testid="passkey-flow-back"] > button',
    '.passkey-custom-fee > button',
    tileButtons,
    '.dfx-modal-header > button',
    '.dfx-wallet-trade-stack button.bg-dfxBlue-400.text-white',
    // The main button of the support pages (SUPPORT_BUTTON, the chat's send button), in the wallet's accent blue.
    'button[class~="bg-[#1e6ef7]"]:not([aria-pressed]):not([aria-checked])',
    'button.w-full.border-dfxGray-400.text-left',
    'a[href].w-full.border-dfxGray-400.text-left',
    '[data-testid="passkey-asset-row"] > button[aria-expanded]',
    'button[aria-expanded][aria-controls^="passkey-settings-"], .dfx-wallet-rate-details > summary',
    '.dfx-wallet-auth-choices > button',
    selectionButtons,
    tabChoices,
  ].join(', '),
  choice: 'button[aria-pressed]',
  selected: `button[aria-pressed="true"], ${tabAnchor}.bg-dfxGray-500`,
  ariaUnavailable: '[aria-disabled="true"], [aria-busy="true"]',
  disabledFieldset: 'fieldset[disabled]',
  glassRoot: '.dfx-wallet-glass',
  feeGroup: '.passkey-review-speeds',
  feeLines: 'span, small',
  ultraSetup,
  ultraLines: 'b, span.flex > span, span.block',
  tileIcon: 'svg[aria-hidden="true"]',
  action: '[data-glass="action"]',
  actionIcon: 'span[aria-hidden="true"]',
} as const;

const controlProperties = [
  '--glass-scale',
  '--glass-shift-x',
  '--glass-shift-y',
  '--glass-angle',
  '--glass-squash',
  '--glass-light-x',
  '--glass-light-y',
  '--glass-light-size',
  '--glass-glow',
];
const lensProperties = [
  '--glass-lens-x',
  '--glass-lens-y',
  '--glass-lens-scale-x',
  '--glass-lens-scale-y',
  '--glass-lens-glow',
];
const rest = [1, 0, 0, 0, 1, 18, 0, 0, 0];
const restingLightSize = 90;
const pressLightSize = 145;
const lensZoom = 1.08;
const press = { duration: 200, damping: 1 };
const glowIn = { duration: 250, damping: 1 };
const release = { duration: 300, damping: 1 };
const hover = { duration: 150, damping: 0.86 };
const rubber = { duration: 300, damping: 0.7 };
const land = { duration: 250, damping: 1 };
const releaseLiftDelay = 80;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// The pod's closed-form mass-one spring. Retargeting keeps the last painted velocity.
function solve(displacement: number, velocity: number, { duration, damping }: typeof press, elapsed: number) {
  const omega = (2 * Math.PI) / duration;
  const decay = omega * damping;
  const envelope = Math.exp(-decay * elapsed);
  if (damping === 1) {
    const rate = velocity + omega * displacement;
    const position = displacement + rate * elapsed;
    return [position * envelope, (rate - omega * position) * envelope];
  }
  const frequency = omega * Math.sqrt(1 - damping ** 2);
  const sin = Math.sin(frequency * elapsed);
  const cos = Math.cos(frequency * elapsed);
  const amplitude = (velocity + decay * displacement) / frequency;
  const position = displacement * cos + amplitude * sin;
  return [position * envelope, ((amplitude * cos - displacement * sin) * frequency - decay * position) * envelope];
}

function springState(initial: number[]) {
  let value = initial;
  let velocity = initial.map(() => 0);
  let target = initial;
  let spring = press;
  let finalSpring = press;
  let last = 0;
  return {
    place(index: number, position: number) {
      value = value.slice();
      value[index] = position;
      velocity[index] = 0;
    },
    aim(next: number[], preset: typeof press, lastChannel = preset, start = performance.now()) {
      target = next;
      spring = preset;
      finalSpring = lastChannel;
      last = start;
    },
    animate(now: number) {
      const elapsed = Math.max(0, now - last);
      last = now;
      const intervals = value.map((position, index) =>
        solve(position - target[index], velocity[index], index >= value.length - 2 ? finalSpring : spring, elapsed),
      );
      const settled = intervals.every(([distance, speed]) => Math.abs(distance) < 0.0007 && Math.abs(speed) < 0.00006);
      value = settled ? target : intervals.map(([distance], index) => target[index] + distance);
      velocity = intervals.map(([, speed]) => speed * Number(!settled));
      return { value, settled };
    },
  };
}

function setProperties(element: HTMLElement, properties: string[], values: string[]) {
  properties.forEach((name, index) => element.style.setProperty(name, values[index]));
}

function clearProperties(element: HTMLElement, properties: string[], hadStyle: boolean) {
  properties.forEach((name) => element.style.removeProperty(name));
  if (!hadStyle && element.style.length === 0) element.removeAttribute('style');
}

function choiceGroup(control: HTMLElement) {
  return control.closest<HTMLElement>(tabGroup) ?? control.parentElement;
}

function choicesIn(group: HTMLElement) {
  return group.matches(tabGroup)
    ? Array.from(group.querySelectorAll(tabChoices))
    : Array.from(group.children).filter((child) => child.matches(glassMotionSelectors.choice));
}

function lensGroup(control: HTMLElement) {
  const group = choiceGroup(control);
  return group &&
    (control.matches(selectionButtons) ||
      control.matches(tabChoices) ||
      (control.matches(tileButtons) && group.matches(glassMotionSelectors.tileRows)))
    ? group
    : null;
}

function lensLayer(kind: string) {
  const layer = document.createElement('span');
  layer.setAttribute('data-glass-lens-layer', kind);
  return layer;
}

function placeLensLayer(layer: HTMLElement, box: DOMRect, track: DOMRect, style: CSSStyleDeclaration) {
  layer.style.left = `${box.left - track.left}px`;
  layer.style.top = `${box.top - track.top}px`;
  layer.style.width = `${box.width}px`;
  layer.style.height = `${box.height}px`;
  layer.style.borderRadius = style.borderRadius;
}

function copyLensBackground(box: DOMRect, track: DOMRect, style: CSSStyleDeclaration) {
  const layer = lensLayer('background');
  placeLensLayer(layer, box, track, style);
  layer.style.backgroundColor = style.backgroundColor;
  layer.style.backgroundImage = style.backgroundImage;
  layer.style.backgroundSize = style.backgroundSize;
  layer.style.backgroundPosition = style.backgroundPosition;
  layer.style.backgroundRepeat = style.backgroundRepeat;
  layer.style.backgroundBlendMode = style.backgroundBlendMode;
  return layer;
}

function copyLensLabel(source: Element, box: DOMRect, track: DOMRect, style: CSSStyleDeclaration) {
  const label = lensLayer('label');
  placeLensLayer(label, box, track, style);
  label.textContent = source.textContent;
  label.style.color = style.color;
  label.style.fontFamily = style.fontFamily;
  label.style.fontSize = style.fontSize;
  label.style.fontWeight = style.fontWeight;
  label.style.lineHeight = style.lineHeight;
  label.style.letterSpacing = style.letterSpacing;
  label.style.whiteSpace = style.whiteSpace;
  label.style.padding = style.padding;
  return label;
}

function copyTileContents(button: Element, label: HTMLElement) {
  label.textContent = button.textContent;
  // Only decorative artwork enters the inert layer.
  label.prepend(
    ...Array.from(button.children)
      .filter((child) => child.matches(glassMotionSelectors.tileIcon))
      .map((icon) => icon.cloneNode(true)),
  );
}

function lensContent(group: HTMLElement, track: DOMRect, tiles: boolean) {
  const lens = lensLayer('clip');
  lens.setAttribute('aria-hidden', 'true');
  lens.setAttribute('inert', '');
  const optics = lensLayer('optics');
  const scene = lensLayer('scene');
  const labels = lensLayer('labels');
  const tileLabels = new Map<Element, HTMLElement>();
  // Use the rendered wallet surfaces in paint order. Only the background and track enter the refracting layer.
  for (let surface: HTMLElement | null = group; surface; surface = surface.parentElement) {
    scene.prepend(copyLensBackground(surface.getBoundingClientRect(), track, getComputedStyle(surface)));
    if (surface.matches(glassMotionSelectors.glassRoot)) break;
  }
  const { feeGroup, feeLines, ultraSetup, ultraLines } = glassMotionSelectors;
  const lines = group.matches(feeGroup) ? feeLines : group.matches(ultraSetup) ? ultraLines : null;
  const buttons = tiles ? Array.from(group.children).filter((child) => child.matches(tileButtons)) : choicesIn(group);
  for (const button of buttons) {
    const box = button.getBoundingClientRect();
    const style = getComputedStyle(button);
    scene.append(copyLensBackground(box, track, style));
    // Keep the separately styled text of fee options and Ultra cards in its original layout.
    if (lines) {
      for (const line of button.querySelectorAll(lines)) {
        labels.append(copyLensLabel(line, line.getBoundingClientRect(), track, getComputedStyle(line)));
      }
    } else {
      const label = copyLensLabel(button, box, track, style);
      if (tiles) {
        label.style.alignContent = style.alignContent;
        label.style.justifyItems = style.justifyItems;
        label.style.rowGap = style.rowGap;
        label.style.opacity = style.opacity;
        label.style.hyphens = style.hyphens;
        label.style.overflowWrap = style.overflowWrap;
        copyTileContents(button, label);
        tileLabels.set(button, label);
      }
      labels.append(label);
    }
  }
  const tileObserver = tiles
    ? new MutationObserver((records) => {
        for (const [button, label] of tileLabels) {
          if (records.some(({ target }) => button.contains(target))) copyTileContents(button, label);
        }
      })
    : undefined;
  if (tileObserver) {
    for (const button of tileLabels.keys()) {
      tileObserver.observe(button, { childList: true, characterData: true, subtree: true });
    }
  }
  optics.append(scene);
  lens.append(optics, labels);
  return { lens, scene, labels, tileObserver };
}

function nearestTile(group: HTMLElement, current: Element, x: number, y: number) {
  let nearest = current;
  let distance = Infinity;
  for (const tile of Array.from(group.children)) {
    if (!tile.matches(tileButtons)) continue;
    const box = tile.getBoundingClientRect();
    const next = Math.hypot(Math.max(box.left - x, x - box.right, 0), Math.max(box.top - y, y - box.bottom, 0));
    if (next < distance) {
      distance = next;
      nearest = tile;
    }
  }
  return nearest;
}

function lensAt(group: HTMLElement, bounds: DOMRect, initial: Element, opacity: number) {
  const track = group.getBoundingClientRect();
  const tiles = group.matches(glassMotionSelectors.tileRows);
  const zoom = tiles ? 1.2 : lensZoom;
  const { lens: layer, scene, labels, tileObserver } = lensContent(group, track, tiles);
  const hadStyle = group.hasAttribute('style');
  group.setAttribute('data-glass-lifted', '');
  group.style.setProperty('--glass-lens-width', `${bounds.width}px`);
  group.style.setProperty('--glass-lens-height', `${bounds.height}px`);
  function restingAt(selected: Element) {
    const currentTrack = group.getBoundingClientRect();
    const box = selected.getBoundingClientRect();
    return [
      box.left - currentTrack.left,
      box.top - currentTrack.top,
      box.width / bounds.width,
      box.height / bounds.height,
      0,
    ];
  }
  function paint([left, top, scaleX, scaleY, glow]: number[]) {
    setProperties(group, lensProperties, [
      `${left}px`,
      `${top}px`,
      String(scaleX),
      String(scaleY),
      String(clamp(glow, 0, 1)),
    ]);
    // The snapshots use track coordinates. Follow the moving centre while keeping labels out of the optics filter.
    const centerX = left + (bounds.width * scaleX) / 2;
    const centerY = top + (bounds.height * scaleY) / 2;
    const x = (1 - zoom) * centerX - left;
    const y = (1 - zoom) * centerY - top;
    const transform = `translate(${x}px, ${y}px) scale(${zoom})`;
    scene.style.transform = transform;
    labels.style.transform = transform;
  }
  const initialBox = [...restingAt(initial).slice(0, 4), opacity];
  paint(initialBox);
  group.append(layer);
  return {
    group,
    layer,
    hadStyle,
    tiles,
    tileObserver,
    destination: initial,
    liftUntil: 0,
    hasPaintedLift: false,
    landing: null as { time: number; startOnFrame: boolean } | null,
    paint,
    restingAt,
    liftedAt(origin: DOMRect, offset: number, stretch: number, verticalOffset: number) {
      const maxLift = Math.max(0, track.width - origin.width);
      const width = Math.min(origin.width + maxLift, (origin.width + 24) * (1 + 0.35 * stretch));
      const height = (origin.height + 18) * (1 - 0.08 * stretch);
      const grown = width - origin.width;
      return [
        clamp(origin.left - track.left + offset - grown / 2, 0, maxLift - grown),
        origin.top - track.top + verticalOffset - (height - origin.height) / 2,
        width / bounds.width,
        height / bounds.height,
        1,
      ];
    },
    animation: springState(initialBox),
  };
}

function unavailable(control: HTMLElement): boolean {
  if (control.hasAttribute('disabled') || control.closest(glassMotionSelectors.ariaUnavailable)) return true;
  for (let ancestor = control.parentElement; ancestor; ancestor = ancestor.parentElement) {
    if (!ancestor.matches(glassMotionSelectors.disabledFieldset)) continue;
    const firstLegend = Array.from(ancestor.children).find((child) => child.tagName === 'LEGEND');
    if (!firstLegend?.contains(control)) return true;
  }
  return false;
}

function controlAt(target: EventTarget | null): HTMLElement | null {
  const control = target instanceof Element ? target.closest(glassMotionSelectors.controls) : null;
  return control instanceof HTMLElement && !unavailable(control) ? control : null;
}

function clearLens({ group, layer, hadStyle, tileObserver }: ReturnType<typeof lensAt>) {
  tileObserver?.disconnect();
  layer.remove();
  group.removeAttribute('data-glass-lifted');
  clearProperties(group, [...lensProperties, '--glass-lens-width', '--glass-lens-height'], hadStyle);
}

interface GlassSurface {
  control: HTMLElement;
  hadStyle: boolean;
  bounds: DOMRect;
  lightBounds: DOMRect;
  animation: ReturnType<typeof springState>;
  lens: ReturnType<typeof lensAt> | null;
  held: {
    id: number;
    x: number;
    y: number;
    scale: number;
    dragged: boolean;
    lastX: number;
    lastY: number;
    lastTime: number;
  } | null;
}

// Delegate from the body so the wallet and the payment confirmation sheet share the same pointer feedback.
// The backgrounds move independently of the hit targets, so clicks, focus and native scrolling keep their timing.
export function useGlassMotion(enabled: boolean): void {
  useLayoutEffect(() => {
    if (!enabled) return;
    const node = document.body;
    const preference = window.matchMedia?.('(prefers-reduced-motion: reduce)');

    let active: GlassSurface | null = null;
    let frame = 0;
    let fading = false;

    function clear(preservedLens: GlassSurface['lens'] = null) {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (!active) return;
      active.control.removeAttribute('data-glass-pressed');
      clearProperties(active.control, controlProperties, active.hadStyle);
      if (active.lens && active.lens !== preservedLens) clearLens(active.lens);
      active = null;
    }

    function tick(now: number, surface: GlassSurface) {
      frame = 0;
      if (!node.contains(surface.control)) {
        clear();
        return;
      }
      const { control, animation, lens } = surface;
      const { value, settled } = animation.animate(now);
      const [scale, x, y, angle, squash, lightX, lightY, reach, glow] = value;
      setProperties(control, controlProperties, [
        String(scale),
        `${x}px`,
        `${y}px`,
        `${angle}rad`,
        String(squash),
        `${lightX}%`,
        `${lightY}%`,
        `${pressLightSize * clamp(reach, 0, 1)}%`,
        String(clamp(glow, 0, 1)),
      ]);
      let lensSettled = true;
      if (lens) {
        if (lens.landing && now >= lens.landing.time) {
          const start = lens.landing.startOnFrame ? now : lens.landing.time;
          lens.animation.animate(start);
          lens.animation.aim(lens.restingAt(lens.destination), land, land, start);
          lens.landing = null;
        }
        const lensFrame = lens.animation.animate(now);
        lensSettled = lensFrame.settled && lens.landing === null;
        lens.paint(lensFrame.value);
        lens.hasPaintedLift = lensFrame.value[4] > 0;
        if (lensSettled && !surface.held) {
          clearLens(lens);
          surface.lens = null;
        }
      }
      if (!settled || !lensSettled) schedule(surface);
      else if (fading) clear();
    }

    function schedule(surface: GlassSurface) {
      if (!frame) frame = requestAnimationFrame((now) => tick(now, surface));
    }

    function surface(control: HTMLElement) {
      const bounds = control.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) {
        clear();
        return null;
      }
      const icon = control.matches(glassMotionSelectors.action)
        ? Array.from(control.children).find((child) => child.matches(glassMotionSelectors.actionIcon))
        : undefined;
      const iconBounds = icon?.getBoundingClientRect();
      const lightBounds = iconBounds && Math.min(iconBounds.width, iconBounds.height) > 0 ? iconBounds : bounds;
      if (active?.control === control) {
        active.bounds = bounds;
        active.lightBounds = lightBounds;
        return active;
      }
      const lens = active?.lens;
      const preservedLens = lens && lens.group === lensGroup(control) ? lens : null;
      clear(preservedLens);
      active = {
        control,
        hadStyle: control.hasAttribute('style'),
        bounds,
        lightBounds,
        animation: springState(rest),
        lens: preservedLens,
        held: null,
      };
      return active;
    }

    function lightPoint(bounds: DOMRect, event: PointerEvent) {
      return [
        clamp(((event.clientX - bounds.left) / bounds.width) * 100, 0, 100),
        clamp(((event.clientY - bounds.top) / bounds.height) * 100, 0, 100),
      ];
    }

    function down(event: PointerEvent) {
      if (active && !node.contains(active.control)) clear();
      if (active?.held || event.button !== 0 || !event.isPrimary) return;
      const control = controlAt(event.target);
      if (!control) return;
      const selected = surface(control);
      if (!selected) return;
      const { bounds, lightBounds, animation } = selected;
      const scale = Math.min(1 + 16 / Math.max(lightBounds.width, lightBounds.height), 1.4);
      selected.held = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        scale,
        dragged: false,
        lastX: event.clientX,
        lastY: event.clientY,
        lastTime: performance.now(),
      };
      fading = false;
      control.setAttribute('data-glass-pressed', '');
      const group = lensGroup(control);
      if (group) {
        const destination = choicesIn(group).find((choice) => choice.matches(glassMotionSelectors.selected)) ?? control;
        const lens = selected.lens ?? lensAt(group, bounds, destination, 0);
        selected.lens = lens;
        lens.destination = destination;
        lens.liftUntil = performance.now() + releaseLiftDelay;
        lens.hasPaintedLift = false;
        lens.landing = null;
        lens.animation.aim(lens.liftedAt(bounds, 0, 0, 0), press);
      }
      const [lightX, lightY] = lightPoint(lightBounds, event);
      animation.place(5, lightX);
      animation.place(6, lightY);
      animation.place(7, 0);
      control.style.setProperty('--glass-light-x', `${lightX}%`);
      control.style.setProperty('--glass-light-y', `${lightY}%`);
      control.style.setProperty('--glass-light-size', '0%');
      animation.aim([scale, 0, 0, 0, scale, lightX, lightY, 1, 1], press, glowIn);
      schedule(selected);
    }

    function move(event: PointerEvent) {
      if (active?.held) {
        const { held, bounds, lightBounds, animation, lens } = active;
        if (held.id !== event.pointerId) return;
        const dx = event.clientX - held.x;
        const dy = event.clientY - held.y;
        const distance = Math.hypot(dx, dy);
        if (!held.dragged && distance < 4) return;
        held.dragged = true;
        const now = performance.now();
        const speed =
          Math.hypot(event.clientX - held.lastX, event.clientY - held.lastY) / Math.max(1, now - held.lastTime);
        const pull = clamp(speed / 12, 0, 1);
        const [lightX, lightY] = lightPoint(lightBounds, event);
        animation.place(5, lightX);
        animation.place(6, lightY);
        animation.aim(
          [
            held.scale * (1 + 0.06 * pull),
            clamp(dx * 0.15, -12, 12),
            clamp(dy * 0.15, -12, 12),
            Math.atan2(dy, dx),
            held.scale * (1 - 0.03 * pull),
            lightX,
            lightY,
            1,
            1,
          ],
          press,
        );
        if (lens) {
          if (lens.tiles) lens.destination = nearestTile(lens.group, active.control, event.clientX, event.clientY);
          lens.animation.aim(lens.liftedAt(bounds, dx, pull, lens.tiles ? dy : 0), press);
        }
        held.lastX = event.clientX;
        held.lastY = event.clientY;
        held.lastTime = now;
        schedule(active);
        return;
      }
      if (active?.lens || event.pointerType !== 'mouse' || event.buttons !== 0) return;
      const control = controlAt(event.target);
      if (!control) return;
      const selected = surface(control);
      if (!selected) return;
      fading = false;
      selected.animation.aim(
        [1, 0, 0, 0, 1, ...lightPoint(selected.lightBounds, event), restingLightSize / pressLightSize, 0.2],
        hover,
      );
      schedule(selected);
    }

    function end(event: PointerEvent) {
      if (!active?.held || active.held.id !== event.pointerId) return;
      const { control, lens, animation, held } = active;
      control.removeAttribute('data-glass-pressed');
      animation.aim(rest, held.dragged ? rubber : release);
      if (lens) {
        lens.landing = {
          time: performance.now() + (event.type === 'pointerup' ? releaseLiftDelay : 0),
          startOnFrame: true,
        };
      }
      active.held = null;
      fading = true;
      schedule(active);
    }

    function out(event: PointerEvent) {
      if (!active || active.held || controlAt(event.relatedTarget) === active.control) return;
      active.animation.aim(rest, hover);
      fading = true;
      schedule(active);
    }

    const observer = new MutationObserver((records) => {
      const previous = new Map<HTMLElement, HTMLElement>();
      const committed = new Map<HTMLElement, HTMLElement>();
      // Compare the first value in a batch with the rendered value after React's commit.
      const seen = new Set<HTMLElement>();
      for (const { target, attributeName, oldValue } of records) {
        if (!(target instanceof HTMLElement) || seen.has(target)) continue;
        const group = choiceGroup(target);
        if (!group || !node.contains(group)) continue;
        // The SDK marks its committed tab with a background class.
        const tabChange = attributeName === 'class';
        if (!target.matches(tabChange ? tabChoices : selectionButtons)) continue;
        seen.add(target);
        const wasSelected = tabChange ? activeTabClass.test(oldValue ?? '') : oldValue === 'true';
        const isSelected = target.matches(glassMotionSelectors.selected);
        if (wasSelected === isSelected) continue;
        if (wasSelected) previous.set(group, target);
        else committed.set(group, target);
      }
      for (const [group, control] of committed) {
        const from = previous.get(group);
        if (active?.held && active.lens?.group !== group) continue;
        const selected = active?.lens?.group === group ? active : surface(from ?? control);
        if (!selected) continue;
        const now = performance.now();
        if (selected.lens) {
          const lens = selected.lens;
          lens.destination = control;
          // A fast native commit supplies the destination while the lift is still being painted.
          if (!selected.held && lens.hasPaintedLift && now >= lens.liftUntil) {
            lens.landing = null;
            lens.animation.aim(lens.restingAt(control), land);
          }
        } else {
          const { bounds } = selected;
          const lens = lensAt(group, bounds, selected.control, 1);
          const destination = control.getBoundingClientRect();
          lens.destination = control;
          lens.liftUntil = now + press.duration;
          lens.landing = { time: lens.liftUntil, startOnFrame: false };
          const dx = destination.left - bounds.left;
          const dy = destination.top - bounds.top;
          lens.animation.aim(lens.liftedAt(bounds, dx, 0, dy), press);
          selected.lens = lens;
        }
        fading = !selected.held;
        schedule(selected);
      }
    });
    const listeners = { pointerdown: down, pointermove: move, pointerup: end, pointercancel: end, pointerout: out };
    const options = { capture: true, passive: true };
    function detach() {
      observer.disconnect();
      Object.entries(listeners).forEach(([type, listener]) =>
        node.removeEventListener(type, listener as EventListener, options),
      );
      node.removeEventListener('pointerleave', end);
      clear();
    }

    function updateMotion() {
      if (preference?.matches) {
        detach();
        return;
      }
      Object.entries(listeners).forEach(([type, listener]) =>
        node.addEventListener(type, listener as EventListener, options),
      );
      node.addEventListener('pointerleave', end, { passive: true });
      observer.observe(node, {
        attributes: true,
        subtree: true,
        attributeFilter: ['aria-pressed', 'class'],
        attributeOldValue: true,
      });
    }

    updateMotion();
    preference?.addEventListener('change', updateMotion);
    return () => {
      preference?.removeEventListener('change', updateMotion);
      detach();
    };
  }, [enabled]);
}
