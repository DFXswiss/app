import { useLayoutEffect, useMemo, useRef, type JSX, type PointerEvent, type RefObject } from 'react';

// The way of the pill from one end to the other, with an even start and end.
const TRAVEL = 500;
// How long the pill takes to rise or to come down. It comes down in the last quarter of its way.
const LIFT = 125;
// One frame counts at most this long: the change of the mode itself holds up the first frame (about 50 ms on an iPhone),
// and the pill would skip the half of its way where the glass appears.
const FRAME = 20;
const DRAG = 4;

function clamp(value: number, max: number): number {
  return Math.min(max, Math.max(0, value));
}

function ease(part: number): number {
  return part * part * (3 - 2 * part);
}

function pillMotion(group: RefObject<HTMLDivElement | null>, settled: RefObject<() => void>) {
  let at = 0;
  let lift = 0;
  let trip: { from: number; to: number; elapsed: number } | null = null;
  let grip: { id: number; x: number; offset: number; dragged: boolean } | null = null;
  let frame = 0;
  let last: number | undefined;

  const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  function paint() {
    const style = group.current?.style;
    style?.setProperty('--glass-switch-at', String(at));
    // Clear glass from the middle on; from there to the left it fades with the place of the pill.
    style?.setProperty('--glass-switch-strength', String(ease(Math.min(1, 2 * at))));
    style?.setProperty('--glass-switch-lift', String(lift));
  }

  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    last = undefined;
  }

  function tick(now: number) {
    // The clock starts with the first frame, not with the tap.
    const passed = last === undefined ? 0 : clamp(now - last, FRAME);
    last = now;
    let raised = Number(grip !== null);
    if (trip) {
      trip.elapsed += passed;
      const part = Math.min(1, trip.elapsed / TRAVEL);
      at = trip.from + (trip.to - trip.from) * ease(part);
      raised = Number(part < 0.75);
      if (part === 1) {
        trip = null;
        settled.current();
      }
    }
    lift = raised ? Math.min(1, lift + passed / LIFT) : Math.max(0, lift - passed / LIFT);
    paint();
    if (trip || lift !== raised) frame = requestAnimationFrame(tick);
    else stop();
  }

  function run() {
    if (!frame) frame = requestAnimationFrame(tick);
  }

  function place(to: number) {
    stop();
    trip = null;
    at = to;
    lift = 0;
    paint();
    settled.current();
  }

  function travel(to: number) {
    if (reduced()) {
      place(to);
      return;
    }
    trip = { from: at, to, elapsed: 0 };
    run();
  }

  // The centres of the two options: between them the finger moves the pill.
  function ends(options: Element[]) {
    return options.map((option) => {
      const { left, width } = option.getBoundingClientRect();
      return left + width / 2;
    });
  }

  function optionsOf(element: HTMLElement) {
    return Array.from(element.querySelectorAll('button'));
  }

  return {
    place,
    travel,
    stop,
    down(event: PointerEvent<HTMLDivElement>) {
      if (grip || event.button !== 0 || !event.isPrimary || reduced()) return;
      const [first, second] = ends(optionsOf(event.currentTarget));
      const pill = first + (second - first) * at;
      // A finger on the pill keeps its place on it. Beside the pill, the pill comes to the finger.
      const onPill = Math.abs(event.clientX - pill) <= (second - first) / 2;
      grip = { id: event.pointerId, x: event.clientX, offset: onPill ? event.clientX - pill : 0, dragged: false };
      run();
    },
    move(event: PointerEvent<HTMLDivElement>) {
      if (grip?.id !== event.pointerId) return;
      if (!grip.dragged) {
        if (Math.abs(event.clientX - grip.x) < DRAG) return;
        grip.dragged = true;
        // Only a drag takes the pointer: a tap must still reach its option.
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }
      const [first, second] = ends(optionsOf(event.currentTarget));
      trip = null;
      at = clamp((event.clientX - grip.offset - first) / (second - first), 1);
      paint();
      run();
    },
    // The end the pill was let go at (true: On); undefined after a tap.
    release(id: number): boolean | undefined {
      if (grip?.id !== id) return undefined;
      const { dragged } = grip;
      grip = null;
      run();
      return dragged ? at >= 0.5 : undefined;
    },
  };
}

// The choice of the glass effect, Off and On. Its pill is the only sample of the material: plain white on Off, clear glass
// on On, and between them as much glass as its place says. A drag follows the finger, a tap travels.
export default function GlassSwitch({
  labelledBy,
  className,
  choiceClass,
  labels,
  checked,
  disabled,
  onToggle,
  onSettled,
}: {
  labelledBy: string;
  className: string;
  choiceClass: (selected: boolean) => string;
  labels: [off: string, on: string];
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
  // The pill rests at the chosen end, or the choice left the page.
  onSettled: () => void;
}): JSX.Element {
  const group = useRef<HTMLDivElement>(null);
  const settled = useRef(onSettled);
  const motion = useMemo(() => pillMotion(group, settled), []);
  const shown = useRef(checked);
  // The browser reports a click after a drag; the drag has already chosen.
  const chosen = useRef(false);

  useLayoutEffect(() => {
    settled.current = onSettled;
  }, [onSettled]);

  useLayoutEffect(() => {
    motion.place(Number(shown.current));
    return () => {
      motion.stop();
      settled.current();
    };
  }, [motion]);

  useLayoutEffect(() => {
    if (shown.current === checked) return;
    shown.current = checked;
    motion.travel(Number(checked));
  }, [checked, motion]);

  function letGo(event: PointerEvent<HTMLDivElement>, choose: boolean) {
    const end = motion.release(event.pointerId);
    if (end === undefined) return;
    chosen.current = true;
    window.setTimeout(() => (chosen.current = false), 0);
    if (choose && end !== checked) onToggle();
    else motion.travel(Number(checked));
  }

  return (
    <div
      ref={group}
      role="group"
      aria-labelledby={labelledBy}
      data-glass-switch=""
      className={className}
      onPointerDown={(event) => {
        if (!disabled) motion.down(event);
      }}
      onPointerMove={motion.move}
      onPointerUp={(event) => letGo(event, true)}
      onPointerCancel={(event) => letGo(event, false)}
      onPointerLeave={(event) => letGo(event, false)}
      onClickCapture={(event) => {
        if (chosen.current) event.stopPropagation();
      }}
    >
      {[false, true].map((value) => (
        <button
          key={String(value)}
          aria-pressed={checked === value}
          disabled={disabled}
          className={choiceClass(checked === value)}
          onClick={() => {
            if (checked !== value) onToggle();
          }}
        >
          {labels[Number(value)]}
        </button>
      ))}
      <span data-glass-switch-pill="" aria-hidden="true" />
    </div>
  );
}
