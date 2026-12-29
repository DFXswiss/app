import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import GlassSwitch from '../components/home/wallet/passkey-glass/switch';

const originalMedia = window.matchMedia;
let frames: Map<number, FrameRequestCallback>;
let now: number;
let reduced: boolean;
const onToggle = jest.fn();
const onSettled = jest.fn();

function Choice({ initial = true, disabled = false }: { initial?: boolean; disabled?: boolean }) {
  const [checked, setChecked] = useState(initial);
  return (
    <GlassSwitch
      labelledBy="title"
      className="choices"
      choiceClass={(selected) => (selected ? 'selected' : 'plain')}
      labels={['Off', 'On']}
      checked={checked}
      disabled={disabled}
      onToggle={() => {
        onToggle();
        setChecked(!checked);
      }}
      onSettled={onSettled}
    />
  );
}

// Two options of 100px: their centres are at 50 and 150.
function show(props: { initial?: boolean; disabled?: boolean } = {}) {
  const view = render(<Choice {...props} />);
  screen.getAllByRole('button').forEach((option, index) => {
    option.getBoundingClientRect = () => ({ left: index * 100, width: 100 }) as DOMRect;
  });
  onSettled.mockClear();
  return view;
}

function frame(passed: number) {
  now += passed;
  const due = Array.from(frames.values());
  frames.clear();
  act(() => due.forEach((callback) => callback(now)));
}

function run(milliseconds: number) {
  for (let passed = 0; passed < milliseconds; passed += 10) frame(10);
}

function shown(name: 'at' | 'strength' | 'lift') {
  return Number(screen.getByRole('group').style.getPropertyValue(`--glass-switch-${name}`));
}

function point(type: string, clientX: number, init: object = {}) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 });
  Object.assign(event, { pointerId: 1, isPrimary: true, ...init });
  fireEvent(screen.getByRole('group'), event);
}

const option = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  jest.useFakeTimers();
  frames = new Map();
  now = 1000;
  reduced = false;
  let id = 0;
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    id += 1;
    frames.set(id, callback);
    return id;
  });
  jest.spyOn(window, 'cancelAnimationFrame').mockImplementation((handle) => void frames.delete(handle));
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: reduced }) });
  onToggle.mockClear();
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: originalMedia });
});

it.each([
  [true, 1],
  [false, 0],
])('rests at its end without a movement (%s)', (initial, place) => {
  show({ initial });
  expect([shown('at'), shown('strength'), shown('lift')]).toEqual([place, place, 0]);
  expect(frames.size).toBe(0);
  expect(option(initial ? 'On' : 'Off')).toHaveAttribute('aria-pressed', 'true');
  expect(option(initial ? 'On' : 'Off')).toHaveClass('selected');
});

it('travels in 500ms with an even start and end, and is clear glass from the middle on', () => {
  show({ initial: false });
  fireEvent.click(option('On'));
  expect(onToggle).toHaveBeenCalledTimes(1);
  frame(10);
  expect(shown('at')).toBe(0);
  run(100);
  expect(shown('at')).toBeCloseTo(0.104, 3);
  expect(shown('strength')).toBeCloseTo(0.1118, 3);
  run(150);
  expect(shown('at')).toBeCloseTo(0.5, 6);
  expect(shown('strength')).toBeCloseTo(1, 6);
  expect(shown('lift')).toBe(1);
  run(240);
  expect(shown('at')).toBeLessThan(1);
  expect(onSettled).not.toHaveBeenCalled();
  run(10);
  expect([shown('at'), shown('strength'), shown('lift')]).toEqual([1, 1, 0]);
  expect(onSettled).toHaveBeenCalledTimes(1);
  expect(frames.size).toBe(0);
});

it('starts its clock with the first frame and counts at most 20ms for one frame', () => {
  show({ initial: false });
  fireEvent.click(option('On'));
  frame(300);
  expect(shown('at')).toBe(0);
  frame(50);
  const first = 20 / 500;
  expect(shown('at')).toBeCloseTo(first * first * (3 - 2 * first), 6);
});

it('switches at once with reduced motion, and takes no drag', () => {
  reduced = true;
  show();
  point('pointerdown', 150);
  point('pointermove', 60);
  expect(shown('at')).toBe(1);
  fireEvent.click(option('Off'));
  expect([shown('at'), shown('strength')]).toEqual([0, 0]);
  expect(onSettled).toHaveBeenCalledTimes(1);
  expect(frames.size).toBe(0);
});

it('travels where the browser knows no media queries', () => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: undefined });
  show();
  fireEvent.click(option('Off'));
  expect(shown('at')).toBe(1);
  expect(frames.size).toBe(1);
});

it('follows the finger and chooses the nearer end when it lets go', () => {
  show();
  point('pointerdown', 160);
  run(200);
  expect(shown('lift')).toBe(1);
  point('pointermove', 158);
  expect(shown('at')).toBe(1);
  point('pointermove', 110);
  expect(shown('at')).toBeCloseTo(0.5, 6);
  point('pointermove', 85);
  expect(shown('at')).toBeCloseTo(0.25, 6);
  expect(shown('strength')).toBeCloseTo(0.5, 6);
  point('pointermove', -50);
  expect(shown('at')).toBe(0);
  point('pointermove', 85);
  // Another finger changes nothing.
  point('pointermove', 160, { pointerId: 2 });
  point('pointerup', 160, { pointerId: 2 });
  point('pointerdown', 160, { pointerId: 2 });
  expect(shown('at')).toBeCloseTo(0.25, 6);
  point('pointerup', 85);
  // The click the browser reports after the drag does not choose again.
  fireEvent.click(option('On'));
  expect(onToggle).toHaveBeenCalledTimes(1);
  run(520);
  expect([shown('at'), shown('lift')]).toEqual([0, 0]);
  expect(option('Off')).toHaveAttribute('aria-pressed', 'true');
  act(() => void jest.runAllTimers());
  fireEvent.click(option('On'));
  expect(onToggle).toHaveBeenCalledTimes(2);
});

it('brings the pill to a finger beside it, and back after a short or a cancelled drag', () => {
  show();
  point('pointerdown', 40);
  point('pointermove', 60);
  expect(shown('at')).toBeCloseTo(0.1, 6);
  point('pointercancel', 60);
  run(520);
  expect(shown('at')).toBe(1);
  point('pointerdown', 150);
  point('pointermove', 120);
  point('pointerup', 120);
  run(520);
  expect(shown('at')).toBe(1);
  expect(onToggle).not.toHaveBeenCalled();
});

it('comes down again after a tap on the chosen option', () => {
  show();
  point('pointerdown', 150);
  run(60);
  expect(shown('lift')).toBeGreaterThan(0.3);
  point('pointerup', 150);
  fireEvent.click(option('On'));
  run(200);
  expect([shown('at'), shown('lift')]).toEqual([1, 0]);
  expect(onToggle).not.toHaveBeenCalled();
});

it('comes down when a pressed pointer leaves the choice without a drag', () => {
  show();
  point('pointerdown', 150);
  run(60);
  // React listens to pointerout for this event.
  point('pointerout', 151);
  run(200);
  expect([shown('at'), shown('lift')]).toEqual([1, 0]);
  expect(onToggle).not.toHaveBeenCalled();
});

it.each([
  { disabled: true, init: {} },
  { disabled: false, init: { button: 2 } },
  { disabled: false, init: { isPrimary: false } },
])('takes no drag here: %j', ({ disabled, init }) => {
  show({ disabled });
  const event = { ...init };
  const down = new MouseEvent('pointerdown', { bubbles: true, clientX: 150, button: 'button' in event ? 2 : 0 });
  Object.assign(down, { pointerId: 1, isPrimary: true }, 'isPrimary' in event ? { isPrimary: false } : {});
  fireEvent(screen.getByRole('group'), down);
  point('pointermove', 60);
  expect(shown('at')).toBe(1);
  expect(frames.size).toBe(0);
});

it('reports its rest also when it leaves the page on its way', () => {
  const { unmount } = show();
  fireEvent.click(option('Off'));
  frame(10);
  expect(onSettled).not.toHaveBeenCalled();
  unmount();
  expect(onSettled).toHaveBeenCalledTimes(1);
  expect(frames.size).toBe(0);
});
