import { useLayoutEffect } from 'react';

const ultraSetup = '[aria-labelledby="passkey-ultra-setup-title"]';
// The choice of two or three options of the trade kit (Segment of wallet-trade-kit/trade-parts.tsx).
const tradeSegment = '.wtk-seg';
const selectionButtons = [
  '[data-glass="segment"]',
  '[data-glass="switch"]',
  // The choice of the glass effect moves its own pill (passkey-glass/switch.tsx).
  '[aria-labelledby^="passkey-settings-"][role="group"]:not([data-glass-switch])',
  '[data-testid="passkey-network-choice"]',
  '[data-testid="passkey-receive-kind"]',
  '[data-testid="passkey-receive-stage"] > .flex.shrink-0.justify-center',
  '[data-testid="passkey-spark-receive"] > .flex.shrink-0.justify-center',
  '[data-testid="passkey-spark-receive-unit"]',
  '[data-testid="passkey-spark-send-entry"] > .flex.justify-center',
  'header [role="group"].auto-cols-fr',
  '.passkey-review-speeds',
  tradeSegment,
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
    'button[class~="bg-[#1e6ef7]"]:not([aria-pressed]):not([aria-checked]), .wtk-primary',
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
  tradeSegment,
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
const rest = [1, 0, 0, 0, 1, 18, 0, 0, 0];
const restingLightSize = 90;
const pressLightSize = 145;
const press = { duration: 200, damping: 1 };
const glowIn = { duration: 250, damping: 1 };
const release = { duration: 300, damping: 1 };
const hover = { duration: 150, damping: 0.86 };
const rubber = { duration: 300, damping: 0.7 };
// The travel of a selection after its choice changed: 200ms to the new option, 80ms lifted above it, 250ms down into the
// resting pill, which fades in during the second half of the landing. 530ms in all, whatever the frame rate.
const travel = { duration: 200, damping: 1 };
// Without optics the plain pill slides, a little slower: nothing else shows the change.
const slide = { duration: 250, damping: 1 };
const hold = 80;
const land = { duration: 250, damping: 1 };
const fade = land.duration / 2;
// The lifted lens: 24px wider, 18px higher, its content 8% larger (20% on the tile rows). At this speed (px per ms; the
// peak of a travel of about 105px) it is stretched most: 35% wider, 8% flatter.
const lifted = { width: 24, height: 18, zoom: 0.08, tileZoom: 0.2 };
const stretch = { speed: 1.2, width: 0.35, height: 0.08 };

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
      return { value, velocity, settled };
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
  const choiceLabels = new Map<Element, HTMLElement>();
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
      if (group.matches(glassMotionSelectors.tradeSegment)) {
        // The option carries its currency's flag beside the name.
        label.replaceChildren(...Array.from(button.childNodes, (child) => child.cloneNode(true)));
        label.style.display = style.display;
        label.style.justifyContent = style.justifyContent;
        label.style.alignItems = style.alignItems;
        label.style.gap = style.gap;
      }
      choiceLabels.set(button, label);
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
  return { layer: lens, scene, labels, choiceLabels, tileObserver };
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

// The moving part of one selection. `flat` is the design without optics: the pill itself slides to the new option, with
// the same timing. Every frame writes only the transform and the opacity of the lens's own layers, never a property the
// options inherit, so no frame restyles the group.
function lensAt(group: HTMLElement, initial: Element, flat: boolean) {
  let track = group.getBoundingClientRect();
  const tiles = group.matches(glassMotionSelectors.tileRows);
  const content = flat ? null : lensContent(group, track, tiles);
  const layer = content?.layer ?? lensLayer('pill');
  const trip = flat ? slide : travel;
  const state = flat ? 'data-glass-sliding' : 'data-glass-lifted';
  const bounds = initial.getBoundingClientRect();
  const boxOf = (choice: Element) => {
    track = group.getBoundingClientRect();
    const { left, top, width, height } = choice.getBoundingClientRect();
    return [left - track.left, top - track.top, width, height];
  };
  const start = boxOf(initial);
  const box = springState(start);
  const raise = springState([0]);
  let destination = initial;
  // The time the landing starts; null while a finger holds the lens.
  let landAt: number | null = null;
  let landing = false;
  let committedAt = -Infinity;
  let shown = 1;
  let last = 0;

  function paint([left, top, width, height]: number[], speed: number, raised: number) {
    const pull = clamp(Math.abs(speed) / stretch.speed, 0, 1) * raised;
    const shownWidth = Math.min(track.width, (width + lifted.width * raised) * (1 + stretch.width * pull));
    const shownHeight = (height + lifted.height * raised) * (1 - stretch.height * pull);
    const x = clamp(left + (width - shownWidth) / 2, 0, track.width - shownWidth);
    const y = top + (height - shownHeight) / 2;
    const scaleX = shownWidth / bounds.width;
    const scaleY = shownHeight / bounds.height;
    layer.style.transform = `translate(${x}px, ${y}px) scale(${scaleX}, ${scaleY})`;
    if (!content) return;
    layer.style.opacity = String(tiles ? raised : shown);
    // The snapshots use track coordinates: undo the scale of the clip, then enlarge around the lens's own centre.
    const zoom = 1 + (tiles ? lifted.tileZoom : lifted.zoom) * raised;
    const offsetX = (1 - zoom) * (x + shownWidth / 2) - x;
    const offsetY = (1 - zoom) * (y + shownHeight / 2) - y;
    const transform = `scale(${1 / scaleX}, ${1 / scaleY}) translate(${offsetX}px, ${offsetY}px) scale(${zoom})`;
    content.scene.style.transform = transform;
    content.labels.style.transform = transform;
  }

  layer.style.width = `${bounds.width}px`;
  layer.style.height = `${bounds.height}px`;
  paint(start, 0, 0);
  group.setAttribute(state, '');
  group.append(layer);

  return {
    group,
    lift() {
      landAt = null;
      landing = false;
      raise.aim([Number(!flat)], press);
    },
    // The choice changed: from the painted place and speed to the new option. A finger that drags keeps the lens.
    // `drawn`: the lens was copied after the change (no press before it, as with the keyboard), so its texts are right.
    choose(choice: Element, held: boolean, dragged: boolean, drawn: boolean) {
      const from = content?.choiceLabels.get(destination)?.style;
      const to = content?.choiceLabels.get(choice)?.style;
      if (from && to && from !== to && !drawn) {
        [from.fontWeight, to.fontWeight] = [to.fontWeight, from.fontWeight];
        [from.color, to.color] = [to.color, from.color];
      }
      destination = choice;
      committedAt = performance.now();
      this.lift();
      if (!dragged) box.aim(boxOf(choice), trip);
      if (!held) landAt = committedAt + trip.duration + hold;
    },
    // The finger moves the lens from `origin`, the option it started at, along the bar (over the tiles in both axes).
    drag(origin: number[], dx: number, dy: number, over: Element) {
      if (tiles) destination = over;
      box.aim([origin[0] + dx, origin[1] + (tiles ? dy : 0), origin[2], origin[3]], travel);
    },
    // A row of tiles has no selected option: the lens belongs over the pressed tile, also while it still lands on another.
    press(tile: Element) {
      destination = tile;
      box.aim(boxOf(tile), travel);
    },
    origin: () => boxOf(destination),
    release(dragged: boolean, cancelled: boolean) {
      const now = performance.now();
      const travels = dragged && !tiles;
      if (travels) box.aim(boxOf(destination), travel);
      const rested = now + (cancelled ? 0 : hold + (travels ? travel.duration : 0));
      landAt = Math.max(rested, committedAt + travel.duration + hold);
    },
    // Paints the frame; false when the selection rests again and the lens can go.
    step(now: number): boolean {
      if (landAt !== null && now >= landAt && !landing) {
        if (flat) return false;
        landing = true;
        box.animate(landAt);
        raise.animate(landAt);
        box.aim(boxOf(destination), land, land, landAt);
        raise.aim([0], land, land, landAt);
      }
      const sinceLanding = landing ? now - (landAt as number) : 0;
      if (sinceLanding >= land.duration) return false;
      const fading = sinceLanding >= fade;
      if (!tiles) group.toggleAttribute('data-glass-landing', fading);
      shown = clamp(shown + (fading ? -Math.min(now - last, sinceLanding - fade) : now - last) / fade, 0, 1);
      last = now;
      const place = box.animate(now);
      paint(place.value, place.velocity[0], raise.animate(now).value[0]);
      return true;
    },
    clear() {
      content?.tileObserver?.disconnect();
      layer.remove();
      group.removeAttribute(state);
      group.removeAttribute('data-glass-landing');
    },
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

interface GlassSurface {
  control: HTMLElement;
  hadStyle: boolean;
  bounds: DOMRect;
  lightBounds: DOMRect;
  animation: ReturnType<typeof springState>;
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
// `lens` is the glass effect; `slide` is the opaque design, where only the pill of a selection moves.
export function useGlassMotion(mode: 'lens' | 'slide' | null): void {
  useLayoutEffect(() => {
    if (!mode) return;
    const node = document.body;
    const flat = mode === 'slide';
    const preference = window.matchMedia?.('(prefers-reduced-motion: reduce)');

    let active: GlassSurface | null = null;
    let frame = 0;
    let fading = false;
    const lenses = new Map<HTMLElement, ReturnType<typeof lensAt>>();
    // The press on an option of a selection. The selection has no pressed surface of its own: the lens is the feedback.
    let grip: {
      id: number;
      x: number;
      y: number;
      control: HTMLElement;
      lens: ReturnType<typeof lensAt>;
      origin: number[];
      dragged: boolean;
    } | null = null;

    function clear() {
      if (!active) return;
      active.control.removeAttribute('data-glass-pressed');
      clearProperties(active.control, controlProperties, active.hadStyle);
      active = null;
    }

    function drop(lens: ReturnType<typeof lensAt>) {
      lens.clear();
      lenses.delete(lens.group);
    }

    function letGo(held: NonNullable<typeof grip>, cancelled: boolean) {
      held.control.removeAttribute('data-glass-pressed');
      held.lens.release(held.dragged, cancelled);
      grip = null;
      schedule();
    }

    function lensOf(group: HTMLElement, from: Element) {
      const lens = lenses.get(group) ?? lensAt(group, from, flat);
      lenses.set(group, lens);
      return lens;
    }

    // Whether the pressed or hovered control still moves.
    function tickControl(now: number, { control, animation }: GlassSurface): boolean {
      if (!node.contains(control)) {
        clear();
        return false;
      }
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
      if (settled && fading) clear();
      return !settled;
    }

    function tick(now: number) {
      frame = 0;
      for (const lens of lenses.values()) {
        if (!node.contains(lens.group) || !lens.step(now)) drop(lens);
      }
      const moving = active !== null && tickControl(now, active);
      if (moving || lenses.size > 0) schedule();
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(tick);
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
      clear();
      active = {
        control,
        hadStyle: control.hasAttribute('style'),
        bounds,
        lightBounds,
        animation: springState(rest),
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

    // The lens lifts at once, whole, at the option that is selected now. It travels when the choice changes.
    function takeHold(event: PointerEvent, control: HTMLElement, group: HTMLElement) {
      const { width, height } = control.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;
      const selected = choicesIn(group).find((choice) => choice.matches(glassMotionSelectors.selected)) ?? control;
      const lens = lensOf(group, selected);
      lens.lift();
      if (control.matches(tileButtons)) lens.press(control);
      control.setAttribute('data-glass-pressed', '');
      const { pointerId: id, clientX: x, clientY: y } = event;
      grip = { id, x, y, control, lens, origin: lens.origin(), dragged: false };
      schedule();
    }

    function down(event: PointerEvent) {
      if (active && !node.contains(active.control)) clear();
      if (grip && !node.contains(grip.control)) letGo(grip, true);
      if (active?.held || grip || event.button !== 0 || !event.isPrimary) return;
      const control = controlAt(event.target);
      if (!control) return;
      const group = lensGroup(control);
      if (group) {
        clear();
        takeHold(event, control, group);
        return;
      }
      const selected = surface(control);
      if (!selected) return;
      const { lightBounds, animation } = selected;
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
      const [lightX, lightY] = lightPoint(lightBounds, event);
      animation.place(5, lightX);
      animation.place(6, lightY);
      animation.place(7, 0);
      control.style.setProperty('--glass-light-x', `${lightX}%`);
      control.style.setProperty('--glass-light-y', `${lightY}%`);
      control.style.setProperty('--glass-light-size', '0%');
      animation.aim([scale, 0, 0, 0, scale, lightX, lightY, 1, 1], press, glowIn);
      schedule();
    }

    function move(event: PointerEvent) {
      if (grip) {
        if (grip.id !== event.pointerId) return;
        const dx = event.clientX - grip.x;
        const dy = event.clientY - grip.y;
        if (!grip.dragged && Math.hypot(dx, dy) < 4) return;
        grip.dragged = true;
        const over = nearestTile(grip.lens.group, grip.control, event.clientX, event.clientY);
        grip.lens.drag(grip.origin, dx, dy, over);
        schedule();
        return;
      }
      if (active?.held) {
        const { held, lightBounds, animation } = active;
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
        held.lastX = event.clientX;
        held.lastY = event.clientY;
        held.lastTime = now;
        schedule();
        return;
      }
      if (event.pointerType !== 'mouse' || event.buttons !== 0) return;
      const control = controlAt(event.target);
      if (!control || lensGroup(control)) return;
      const selected = surface(control);
      if (!selected) return;
      fading = false;
      selected.animation.aim(
        [1, 0, 0, 0, 1, ...lightPoint(selected.lightBounds, event), restingLightSize / pressLightSize, 0.2],
        hover,
      );
      schedule();
    }

    function end(event: PointerEvent) {
      if (grip?.id === event.pointerId) {
        letGo(grip, event.type !== 'pointerup');
        return;
      }
      if (!active?.held || active.held.id !== event.pointerId) return;
      const { control, animation, held } = active;
      control.removeAttribute('data-glass-pressed');
      animation.aim(rest, held.dragged ? rubber : release);
      active.held = null;
      fading = true;
      schedule();
    }

    function out(event: PointerEvent) {
      if (!active || active.held || controlAt(event.relatedTarget) === active.control) return;
      active.animation.aim(rest, hover);
      fading = true;
      schedule();
    }

    const observer = new MutationObserver((records) => {
      const previous = new Map<HTMLElement, HTMLElement>();
      const committed = new Map<HTMLElement, HTMLElement>();
      // Compare the first value in a batch with the rendered value after React's commit.
      const seen = new Set<HTMLElement>();
      for (const { target, attributeName, oldValue } of records) {
        if (!(target instanceof HTMLElement) || seen.has(target)) continue;
        // The SDK marks its committed tab with a background class.
        const tabChange = attributeName === 'class';
        if (!target.matches(tabChange ? tabChoices : selectionButtons)) continue;
        const group = choiceGroup(target);
        if (!group || !node.contains(group)) continue;
        seen.add(target);
        const wasSelected = tabChange ? activeTabClass.test(oldValue ?? '') : oldValue === 'true';
        const isSelected = target.matches(glassMotionSelectors.selected);
        if (wasSelected === isSelected) continue;
        if (wasSelected) previous.set(group, target);
        else committed.set(group, target);
      }
      for (const [group, control] of committed) {
        // The cards of the Ultra setup carry their own surface and border; without the lens nothing slides over them.
        if (flat && group.matches(ultraSetup)) continue;
        const from = previous.get(group) ?? control;
        if (from.getBoundingClientRect().width <= 0) continue;
        const held = grip?.lens.group === group;
        const drawn = !lenses.has(group);
        lensOf(group, from).choose(control, held, held && Boolean(grip?.dragged), drawn);
        schedule();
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
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      grip?.control.removeAttribute('data-glass-pressed');
      grip = null;
      lenses.forEach(drop);
      clear();
    }

    function updateMotion() {
      if (preference?.matches) {
        detach();
        return;
      }
      if (!flat) {
        Object.entries(listeners).forEach(([type, listener]) =>
          node.addEventListener(type, listener as EventListener, options),
        );
        node.addEventListener('pointerleave', end, { passive: true });
      }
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
  }, [mode]);
}
