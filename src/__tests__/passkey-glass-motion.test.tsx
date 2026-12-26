import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type JSX } from 'react';
import { glassMotionSelectors, useGlassMotion } from '../components/home/wallet/passkey-glass-motion';

function Controls({
  enabled,
  mounted = true,
  selected = true,
  secondSelected = false,
  onClick = () => undefined,
}: {
  enabled: boolean;
  mounted?: boolean;
  selected?: boolean;
  secondSelected?: boolean;
  onClick?: () => void;
}): JSX.Element {
  useGlassMotion(enabled);
  return (
    <div data-testid="root" className={enabled ? 'dfx-wallet-glass' : undefined}>
      {mounted && (
        <button data-glass="action" onClick={onClick} style={{ color: 'red' }}>
          <span aria-hidden="true" data-testid="send-glass">
            <svg data-testid="send-icon" />
          </span>
          Send
        </button>
      )}
      <button data-glass="back">Back</button>
      <button data-glass="close" disabled>
        Disabled
      </button>
      <button data-glass="card-control" aria-disabled="true">
        Unavailable
      </button>
      <button className="dfx-wallet-primary-action" aria-busy="true">
        Busy
      </button>
      <button>Plain</button>
      <div role="dialog" aria-label="Wallets">
        <button className="min-h-[52px] w-full bg-dfxBlue-800 text-white">Save</button>
        <button className="min-h-[52px] w-full bg-dfxBlue-800 text-white">Add wallet</button>
        <button className="min-h-[52px] w-full bg-white text-dfxBlue-800">Secondary</button>
      </div>
      <div role="group" data-glass="segment">
        <button aria-pressed={selected}>One</button>
        <button aria-pressed={secondSelected} onClick={onClick}>
          Two
        </button>
      </div>
    </div>
  );
}

let time: number;
let nextFrame: number;
const frames = new Map<number, FrameRequestCallback>();
let preference: PropertyDescriptor | undefined;

function step(ms: number) {
  time += ms;
  const queued = Array.from(frames.values());
  frames.clear();
  queued.forEach((callback) => callback(time));
}

function motionPreference(matches: boolean) {
  const media = new EventTarget();
  const add = jest.spyOn(media, 'addEventListener');
  const remove = jest.spyOn(media, 'removeEventListener');
  const query = Object.assign(media, { matches });
  const matchMedia = jest.fn(() => query);
  Object.defineProperty(window, 'matchMedia', { value: matchMedia, configurable: true });
  return {
    matchMedia,
    add,
    remove,
    change(reduced: boolean) {
      query.matches = reduced;
      media.dispatchEvent(new Event('change'));
    },
  };
}

function point(
  target: HTMLElement | SVGElement,
  type: string,
  init: MouseEventInit & { pointerType?: string; pointerId?: number; isPrimary?: boolean } = {},
) {
  const { pointerId = 1, isPrimary = true, pointerType = 'mouse', ...mouse } = init;
  const event = new MouseEvent(type, {
    bubbles: type !== 'pointerleave',
    cancelable: true,
    clientX: 22,
    clientY: 22,
    ...mouse,
  });
  Object.defineProperties(event, {
    pointerId: { value: pointerId },
    isPrimary: { value: isPrimary },
    pointerType: { value: pointerType },
  });
  fireEvent(target, event);
  return event;
}

function size(element: HTMLElement, width = 44, height = 44, left = 0, top = 0) {
  return jest.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    width,
    height,
    left,
    top,
    x: left,
    y: top,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  });
}

function measureSelection(secondWidth = 84) {
  const group = screen.getByRole('group');
  const first = screen.getByRole('button', { name: 'One' });
  const second = screen.getByRole('button', { name: 'Two' });
  size(group, 88 + secondWidth, 44);
  size(first, 84, 44);
  size(second, secondWidth, 44, 88);
  return { group, first, second };
}

beforeEach(() => {
  time = 0;
  nextFrame = 0;
  frames.clear();
  preference = Object.getOwnPropertyDescriptor(window, 'matchMedia');
  motionPreference(false);
  jest.spyOn(performance, 'now').mockImplementation(() => time);
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const id = ++nextFrame;
    frames.set(id, callback);
    return id;
  });
  jest.spyOn(window, 'cancelAnimationFrame').mockImplementation((frame) => {
    frames.delete(frame);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  if (preference) Object.defineProperty(window, 'matchMedia', preference);
  else Reflect.deleteProperty(window, 'matchMedia');
});

it('keeps every named motion selector flat and parseable by the DOM', () => {
  const failures: string[] = [];
  for (const [name, selector] of Object.entries(glassMotionSelectors)) {
    if (/:(?:is|where|has)\(|:scope(?:[.#:]|\[)|:not\([^)]*,/.test(selector)) {
      failures.push(`${name}: ${selector}`);
    }
    try {
      document.querySelector(selector);
      document.body.matches(selector);
    } catch (error) {
      failures.push(`${name}: ${String(error)}`);
    }
  }
  expect(failures).toEqual([]);
});

it('counts the main buttons of the support pages as controls, but no checkbox in the accent colour', () => {
  const main = document.createElement('button');
  main.className = 'flex min-h-[52px] w-full bg-[#1e6ef7] text-white';
  const send = document.createElement('button');
  send.className = 'grid h-12 w-12 bg-[#1e6ef7] text-white';
  const checked = document.createElement('button');
  checked.className = 'border-[#1e6ef7] bg-[#1e6ef7] text-white';
  checked.setAttribute('aria-checked', 'true');
  const pressed = document.createElement('button');
  pressed.className = 'bg-[#1e6ef7] text-white';
  pressed.setAttribute('aria-pressed', 'true');
  const bubble = document.createElement('div');
  bubble.className = 'self-end bg-[#1e6ef7] text-white';

  expect(main.matches(glassMotionSelectors.controls)).toBe(true);
  expect(send.matches(glassMotionSelectors.controls)).toBe(true);
  expect(checked.matches(glassMotionSelectors.controls)).toBe(false);
  expect(pressed.matches(glassMotionSelectors.controls)).toBe(false);
  expect(bubble.matches(glassMotionSelectors.controls)).toBe(false);
});

it.each([
  ['Receive', 'dock-action'],
  ['Scan', 'primary'],
  ['Send', 'dock-action'],
])('paints pointer feedback on the glass dock %s button', (name, glass) => {
  render(<Controls enabled />);
  const { container } = render(<button data-glass={glass}>{name}</button>);
  const dockAction = within(container).getByRole('button', { name });
  size(dockAction);
  point(dockAction, 'pointerdown');
  step(40);
  expect(dockAction).toHaveAttribute('data-glass-pressed', '');
  expect(Number(dockAction.style.getPropertyValue('--glass-scale'))).toBeGreaterThan(1);
  point(dockAction, 'pointerup');
  step(1000);
  expect(dockAction).not.toHaveAttribute('data-glass-pressed');
});

it('adds delegated pointer listeners on enable and removes the same listeners and pending work on disable', () => {
  const observe = jest.spyOn(MutationObserver.prototype, 'observe');
  const disconnect = jest.spyOn(MutationObserver.prototype, 'disconnect');
  const view = render(<Controls enabled={false} />);
  const button = screen.getByRole('button', { name: 'Send' });
  const add = jest.spyOn(document.body, 'addEventListener');
  const remove = jest.spyOn(document.body, 'removeEventListener');
  const localAdd = jest.spyOn(button, 'addEventListener');
  size(button);

  point(button, 'pointerdown');
  expect(button).not.toHaveAttribute('data-glass-pressed');
  expect(observe).not.toHaveBeenCalled();
  view.rerender(<Controls enabled />);
  expect(add.mock.calls.map(([type]) => type)).toEqual([
    'pointerdown',
    'pointermove',
    'pointerup',
    'pointercancel',
    'pointerout',
    'pointerleave',
  ]);
  expect(observe).toHaveBeenCalledTimes(1);
  expect(observe).toHaveBeenCalledWith(
    document.body,
    expect.objectContaining({ subtree: true, attributeFilter: ['aria-pressed', 'class'] }),
  );
  expect(localAdd).not.toHaveBeenCalled();

  point(button, 'pointerdown');
  step(40);
  expect(button).toHaveAttribute('data-glass-pressed', '');
  expect(button.style.getPropertyValue('--glass-scale')).not.toBe('');
  const [pending] = frames.keys();
  view.rerender(<Controls enabled={false} />);
  expect(remove.mock.calls.map(([type, listener]) => [type, listener])).toEqual(
    add.mock.calls.map(([type, listener]) => [type, listener]),
  );
  expect(window.cancelAnimationFrame).toHaveBeenCalledWith(pending);
  expect(disconnect).toHaveBeenCalledTimes(1);
  expect(frames.size).toBe(0);
  expect(button).not.toHaveAttribute('data-glass-pressed');
  expect(button.style.length).toBe(1);
  expect(button.style.color).toBe('red');
  point(button, 'pointerdown');
  expect(button).not.toHaveAttribute('data-glass-pressed');
});

it('does not attach pointer listeners or observe selection while reduced motion is requested', () => {
  const { matchMedia } = motionPreference(true);
  const view = render(<Controls enabled={false} />);
  const add = jest.spyOn(document.body, 'addEventListener');
  const observe = jest.spyOn(MutationObserver.prototype, 'observe');
  expect(matchMedia).not.toHaveBeenCalled();
  view.rerender(<Controls enabled />);
  expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
  expect(add).not.toHaveBeenCalled();
  expect(observe).not.toHaveBeenCalled();
  point(screen.getByRole('button', { name: 'Send' }), 'pointerdown');
  expect(window.requestAnimationFrame).not.toHaveBeenCalled();
});

it('clears a lifted lens when reduced motion is enabled and follows the pointer again when it is disabled', () => {
  const media = motionPreference(false);
  const view = render(<Controls enabled />);
  const { group, second } = measureSelection();
  const add = jest.spyOn(document.body, 'addEventListener');
  const remove = jest.spyOn(document.body, 'removeEventListener');
  point(second, 'pointerdown');
  step(40);
  expect(group).toHaveAttribute('data-glass-lifted');
  expect(media.add).toHaveBeenCalledWith('change', expect.any(Function));

  media.change(true);
  expect(remove).toHaveBeenCalledTimes(6);
  expect(second).not.toHaveAttribute('data-glass-pressed');
  expect(second).not.toHaveAttribute('style');
  expect(group).not.toHaveAttribute('style');
  expect(group).not.toHaveAttribute('data-glass-lifted');
  expect(group.querySelector('[data-glass-lens-layer]')).toBeNull();
  expect(frames.size).toBe(0);
  point(second, 'pointerdown');
  expect(frames.size).toBe(0);

  media.change(false);
  expect(add).toHaveBeenCalledTimes(6);
  point(second, 'pointerdown');
  step(40);
  expect(second).toHaveAttribute('data-glass-pressed');
  expect(group).toHaveAttribute('data-glass-lifted');
  view.unmount();
  expect(media.remove.mock.calls).toEqual(media.add.mock.calls);
});

it('animates the confirmation sheet outside the wallet root while enabled', () => {
  const view = render(<Controls enabled />);
  const onClick = jest.fn();
  const sheet = render(
    <div role="dialog" aria-label="Confirm the payment">
      <button className="w-full bg-dfxBlue-800 text-white" onClick={onClick}>
        Confirm
      </button>
    </div>,
  );
  const confirm = screen.getByRole('button', { name: 'Confirm' });
  expect(sheet.container.parentElement).toBe(document.body);
  expect(screen.getByTestId('root')).not.toContainElement(confirm);
  size(confirm, 240, 52);

  point(confirm, 'pointerdown');
  expect(confirm).toHaveAttribute('data-glass-pressed', '');
  step(40);
  expect(Number(confirm.style.getPropertyValue('--glass-scale'))).toBeGreaterThan(1);
  point(confirm, 'pointerup');
  fireEvent.click(confirm);
  expect(onClick).toHaveBeenCalledTimes(1);
  point(confirm, 'pointerdown');
  view.rerender(<Controls enabled={false} />);
  expect(confirm).not.toHaveAttribute('data-glass-pressed');
  expect(confirm).not.toHaveAttribute('style');
  point(confirm, 'pointerdown');
  expect(confirm).not.toHaveAttribute('data-glass-pressed');
  expect(frames.size).toBe(0);
});

it('animates the primary retry buttons and the receive and send tiles', () => {
  render(<Controls enabled />);
  render(
    <>
      <div data-testid="passkey-config-failed">
        <button className="bg-dfxBlue-800 text-white">Retry loading</button>
      </div>
      <div data-testid="passkey-offline">
        <div>
          <button className="bg-dfxBlue-800 text-white">Retry connection</button>
          <button className="bg-white text-dfxBlue-800">Sign out</button>
        </div>
      </div>
      <button className="passkey-receive-tile">Copy</button>
      <button className="passkey-send-tile">Paste</button>
    </>,
  );

  for (const name of ['Retry loading', 'Retry connection', 'Copy', 'Paste']) {
    const button = screen.getByRole('button', { name });
    size(button, 111, 72);
    point(button, 'pointerdown');
    expect(button).toHaveAttribute('data-glass-pressed', '');
    step(40);
    expect(Number(button.style.getPropertyValue('--glass-scale'))).toBeGreaterThan(1);
    point(button, 'pointerup');
    step(1500);
    expect(button).not.toHaveAttribute('style');
  }
  const secondary = screen.getByRole('button', { name: 'Sign out' });
  size(secondary);
  point(secondary, 'pointerdown');
  expect(secondary).not.toHaveAttribute('data-glass-pressed');
});

it('animates the full-width primary actions outside the auth and trade wrappers', () => {
  render(<Controls enabled />);
  for (const name of ['Save', 'Add wallet']) {
    const button = screen.getByRole('button', { name });
    size(button, 230, 52);
    point(button, 'pointerdown');
    step(40);
    expect(Number(button.style.getPropertyValue('--glass-scale'))).toBeGreaterThan(1);
    point(button, 'pointerup');
    step(1500);
    expect(button).not.toHaveAttribute('style');
  }
  const secondary = screen.getByRole('button', { name: 'Secondary' });
  size(secondary, 230, 52);
  point(secondary, 'pointerdown');
  expect(frames.size).toBe(0);
});

it('animates Apply only while the custom fee fieldset can be used', () => {
  const apply = jest.fn();
  function FeeField({ busy }: { busy: boolean }): JSX.Element {
    useGlassMotion(true);
    return (
      <fieldset disabled={busy}>
        <div className="passkey-custom-fee">
          <input aria-label="Fee rate" />
          <button type="button" className="bg-dfxBlue-800 text-white" onClick={apply}>
            Apply
          </button>
        </div>
      </fieldset>
    );
  }
  const view = render(<FeeField busy />);
  const button = screen.getByRole('button', { name: 'Apply' });
  size(button, 82, 48);
  point(button, 'pointerdown');
  expect(button).toBeDisabled();
  expect(button).not.toHaveAttribute('data-glass-pressed');
  expect(frames.size).toBe(0);

  view.rerender(<FeeField busy={false} />);
  point(button, 'pointerdown');
  step(40);
  expect(Number(button.style.getPropertyValue('--glass-scale'))).toBeGreaterThan(1);
  point(button, 'pointerup');
  fireEvent.click(button);
  expect(apply).toHaveBeenCalledTimes(1);
});

it('allows a disabled fieldset’s first legend and still checks outer fieldsets', () => {
  render(
    <>
      <Controls enabled />
      <fieldset disabled>
        <legend>
          <span>
            <button data-glass="back">First legend</button>
          </span>
        </legend>
        <legend>
          <button data-glass="back">Later legend</button>
        </legend>
        <fieldset disabled>
          <legend>
            <button data-glass="back">Inner legend</button>
          </legend>
        </fieldset>
      </fieldset>
    </>,
  );
  for (const name of ['Later legend', 'Inner legend']) {
    const button = screen.getByRole('button', { name });
    size(button);
    point(button, 'pointerdown');
    expect(button).not.toHaveAttribute('data-glass-pressed');
  }
  expect(frames.size).toBe(0);

  const first = screen.getByRole('button', { name: 'First legend' });
  size(first);
  point(first, 'pointerdown');
  step(40);
  expect(first).toHaveAttribute('data-glass-pressed');
  expect(Number(first.style.getPropertyValue('--glass-scale'))).toBeGreaterThan(1);
});

it.each(['aria-disabled', 'aria-busy'] as const)('leaves a control alone while its group is %s', (attribute) => {
  render(
    <>
      <Controls enabled />
      <div {...{ [attribute]: 'true' }}>
        <button data-glass="close">Close sheet</button>
      </div>
    </>,
  );
  const close = screen.getByRole('button', { name: 'Close sheet' });
  size(close);
  point(close, 'pointerdown');
  point(close, 'pointermove');
  expect(close).not.toHaveAttribute('data-glass-pressed');
  expect(close).not.toHaveAttribute('style');
  expect(frames.size).toBe(0);
});

it('animates the Buy account switch and lets one click change the displayed account once', () => {
  const switched = jest.fn();
  function BuyAccount(): JSX.Element {
    const [collection, setCollection] = useState(false);
    useGlassMotion(true);
    return (
      <div className="dfx-wallet-trade-stack">
        <p>{collection ? 'Collection account' : 'Personal account'}</p>
        <button
          type="button"
          className="flex h-full hover:scale-110 transition ease-in-out delay-100 rounded"
          aria-label={collection ? 'Show personal account' : 'Show collection account'}
          onClick={() => {
            switched();
            setCollection(!collection);
          }}
        >
          <svg aria-hidden="true" data-testid="account-switch-icon" />
        </button>
      </div>
    );
  }
  render(<BuyAccount />);
  const button = screen.getByRole('button', { name: 'Show collection account' });
  size(button);
  expect(screen.getByText('Personal account')).toBeVisible();
  expect(point(screen.getByTestId('account-switch-icon'), 'pointerdown').defaultPrevented).toBe(false);
  step(40);
  expect(button).toHaveAttribute('data-glass-pressed');
  expect(Number(button.style.getPropertyValue('--glass-scale'))).toBeGreaterThan(1);
  expect(point(button, 'pointerup').defaultPrevented).toBe(false);
  fireEvent.click(button);
  expect(switched).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Collection account')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Show personal account' })).toBe(button);
});

it.each([
  ['passkey-receive-tiles', 'passkey-receive-tile', 'Copy'],
  ['passkey-send-tiles', 'passkey-send-tile', 'Paste'],
])('magnifies the icon and label in %s without taking the tile click', (rowClass, tileClass, name) => {
  const click = jest.fn();
  render(<Controls enabled />);
  render(
    <div className={rowClass} data-testid="tiles">
      <button className={tileClass} onClick={click}>
        <svg aria-hidden="true" viewBox="0 0 24 24">
          <path d="M5 5h14v14H5z" />
        </svg>
        {name}
      </button>
    </div>,
  );
  const row = screen.getByTestId('tiles');
  const tile = screen.getByRole('button', { name });
  const icon = tile.querySelector('svg');
  size(row, 232, 72);
  size(tile, 111, 72, 0, 0);

  expect(point(tile, 'pointerdown', { clientX: 55 }).defaultPrevented).toBe(false);
  step(1500);
  const clip = row.querySelector('[data-glass-lens-layer="clip"]');
  expect(clip).toHaveAttribute('aria-hidden', 'true');
  expect(clip).toHaveAttribute('inert');
  const labels = clip?.querySelector<HTMLElement>('[data-glass-lens-layer="labels"]');
  const copiedIcon = labels?.querySelector('svg');
  expect(copiedIcon).toBeInTheDocument();
  expect(copiedIcon).not.toBe(icon);
  expect(copiedIcon?.querySelector('path')).toHaveAttribute('d', 'M5 5h14v14H5z');
  expect(labels).toHaveTextContent(name);
  expect(labels?.style.transform).toMatch(/scale\(1\.2\)$/);
  expect(row.style.getPropertyValue('--glass-lens-width')).toBe('111px');
  expect(screen.getAllByRole('button', { name })).toEqual([tile]);

  point(tile, 'pointermove', { clientX: 100 });
  step(1500);
  expect(parseFloat(row.style.getPropertyValue('--glass-lens-x'))).toBeGreaterThan(0);
  expect(row.style.getPropertyValue('--glass-lens-width')).toBe('111px');
  expect(click).not.toHaveBeenCalled();
  expect(point(tile, 'pointerup', { clientX: 100 }).defaultPrevented).toBe(false);
  fireEvent.click(tile);
  expect(click).toHaveBeenCalledTimes(1);
  step(80);
  step(1500);
  expect(row).not.toHaveAttribute('data-glass-lifted');
});

it.each([
  ['passkey-receive-tiles', 'passkey-receive-tile'],
  ['passkey-send-tiles', 'passkey-send-tile'],
])('lands the lens on the nearest tile in %s while the native click stays with its target', (rowClass, tileClass) => {
  const clickFirst = jest.fn();
  const clickSecond = jest.fn();
  render(<Controls enabled />);
  render(
    <div className={rowClass} data-testid="tiles">
      <button className={tileClass} onClick={clickFirst}>
        First tile
      </button>
      <button className={tileClass} onClick={clickSecond}>
        Second tile
      </button>
    </div>,
  );
  const row = screen.getByTestId('tiles');
  const first = screen.getByRole('button', { name: 'First tile' });
  const second = screen.getByRole('button', { name: 'Second tile' });
  size(row, 232, 150);
  size(first, 111, 72);
  size(second, 111, 72, 121, 78);

  point(first, 'pointerdown', { clientX: 55, clientY: 36 });
  point(first, 'pointermove', { clientX: 30, clientY: 32 });
  point(first, 'pointermove', { clientX: 175, clientY: 115 });
  step(120);
  expect(point(first, 'pointerup', { clientX: 175, clientY: 115 }).defaultPrevented).toBe(false);
  fireEvent.click(first);
  expect(clickFirst).toHaveBeenCalledTimes(1);
  expect(clickSecond).not.toHaveBeenCalled();

  step(80);
  step(180);
  expect(parseFloat(row.style.getPropertyValue('--glass-lens-x'))).toBeGreaterThan(115);
  expect(parseFloat(row.style.getPropertyValue('--glass-lens-y'))).toBeGreaterThan(75);
  step(1500);
  expect(row).not.toHaveAttribute('data-glass-lifted');
});

it('refreshes the lifted Receive label and artwork after the native copy action', async () => {
  function ReceiveTiles(): JSX.Element {
    const [copied, setCopied] = useState(false);
    useGlassMotion(true);
    return (
      <div className="passkey-receive-tiles" data-testid="tiles">
        <button className="passkey-receive-tile" onClick={() => setCopied(true)}>
          <svg key={String(copied)} aria-hidden="true">
            <path d={copied ? 'M0 0h8' : 'M0 0h4'} />
          </svg>
          {copied ? 'Copied' : 'Copy'}
        </button>
        <button className="passkey-receive-tile">Share</button>
      </div>
    );
  }
  render(<ReceiveTiles />);
  const row = screen.getByTestId('tiles');
  const copy = screen.getByRole('button', { name: 'Copy' });
  size(row, 232, 72);
  size(copy, 111, 72);
  size(screen.getByRole('button', { name: 'Share' }), 111, 72, 121);

  point(copy, 'pointerdown');
  step(40);
  const labels = row.querySelector('[data-glass-lens-layer="labels"]');
  expect(labels).toHaveTextContent(/^CopyShare$/);
  expect(labels?.querySelector('path')).toHaveAttribute('d', 'M0 0h4');
  point(copy, 'pointerup');
  await act(async () => {
    fireEvent.click(copy);
  });
  expect(screen.getByRole('button', { name: 'Copied' })).toBe(copy);
  expect(labels).toHaveTextContent(/^CopiedShare$/);
  expect(labels?.querySelector('path')).toHaveAttribute('d', 'M0 0h8');
  expect(row.querySelector('[data-glass-lens-layer="labels"]')).toBe(labels);
});

it('grows a stationary round button evenly and spreads the light outward from the contact point', () => {
  render(<Controls enabled />);
  const button = screen.getByRole('button', { name: 'Back' });
  size(button);
  point(button, 'pointerdown', { clientX: 11, clientY: 33 });
  expect(button.style.getPropertyValue('--glass-light-size')).toBe('0%');
  step(40);
  expect(Number(button.style.getPropertyValue('--glass-scale'))).toBeGreaterThan(1);
  expect(button.style.getPropertyValue('--glass-squash')).toBe(button.style.getPropertyValue('--glass-scale'));
  expect(button.style.getPropertyValue('--glass-light-x')).toBe('25%');
  expect(button.style.getPropertyValue('--glass-light-y')).toBe('75%');
  const radius = parseFloat(button.style.getPropertyValue('--glass-light-size'));
  expect(radius).toBeGreaterThan(0);
  expect(radius).toBeLessThan(145);
  step(1500);
  expect(button.style.getPropertyValue('--glass-light-size')).toBe('145%');
  expect(button.style.getPropertyValue('--glass-squash')).toBe(button.style.getPropertyValue('--glass-scale'));
});

it('animates a press on a nested icon without intercepting the click or changing focus itself', () => {
  const onClick = jest.fn();
  Reflect.deleteProperty(window, 'matchMedia');
  render(<Controls enabled onClick={onClick} />);
  const button = screen.getByRole('button', { name: 'Send' });
  const other = screen.getByRole('button', { name: 'Plain' });
  other.focus();
  size(button);

  expect(point(screen.getByTestId('send-icon'), 'pointerdown').defaultPrevented).toBe(false);
  expect(button).toHaveAttribute('data-glass-pressed', '');
  step(40);
  expect(Number(button.style.getPropertyValue('--glass-scale'))).toBeGreaterThan(1);
  expect(Number(button.style.getPropertyValue('--glass-scale'))).toBeLessThan(1.37);
  expect(point(button, 'pointerup').defaultPrevented).toBe(false);
  expect(button).not.toHaveAttribute('data-glass-pressed');
  fireEvent.click(button);
  expect(onClick).toHaveBeenCalledTimes(1);
  expect(other).toHaveFocus();
  step(1500);
  expect(button.style.getPropertyValue('--glass-scale')).toBe('');
  expect(frames.size).toBe(0);
});

it('positions the hover, press and drag light inside the action icon surface', () => {
  render(<Controls enabled />);
  const button = screen.getByRole('button', { name: 'Send' });
  const icon = screen.getByTestId('send-glass');
  size(button, 80, 90);
  size(icon, 56, 56, 12, 4);

  point(button, 'pointermove', { clientX: 26, clientY: 32 });
  step(1500);
  expect(button.style.getPropertyValue('--glass-light-x')).toBe('25%');
  expect(button.style.getPropertyValue('--glass-light-y')).toBe('50%');
  point(icon, 'pointerdown', { clientX: 54, clientY: 18 });
  expect(button).toHaveAttribute('data-glass-pressed', '');
  expect(button.style.getPropertyValue('--glass-light-x')).toBe('75%');
  expect(button.style.getPropertyValue('--glass-light-y')).toBe('25%');
  point(button, 'pointermove', { clientX: 40, clientY: 46 });
  step(1500);
  expect(button.style.getPropertyValue('--glass-light-x')).toBe('50%');
  expect(button.style.getPropertyValue('--glass-light-y')).toBe('75%');
  point(button, 'pointermove', { clientX: 80, clientY: 78 });
  step(1500);
  expect(button.style.getPropertyValue('--glass-light-x')).toBe('100%');
  expect(button.style.getPropertyValue('--glass-light-y')).toBe('100%');
});

it('remeasures an action icon on hover and press after its layout moves', () => {
  render(<Controls enabled />);
  const button = screen.getByRole('button', { name: 'Send' });
  const icon = screen.getByTestId('send-glass');
  size(button, 100, 120);
  size(icon, 50, 50, 20, 10);
  point(button, 'pointermove', { clientX: 45, clientY: 35 });
  step(1500);
  expect(button.style.getPropertyValue('--glass-light-x')).toBe('50%');

  size(icon, 50, 50, 5, 15);
  point(button, 'pointermove', { clientX: 45, clientY: 35 });
  step(1500);
  expect(button.style.getPropertyValue('--glass-light-x')).toBe('80%');
  expect(button.style.getPropertyValue('--glass-light-y')).toBe('40%');

  size(icon, 40, 40, 15, 25);
  point(icon, 'pointerdown', { clientX: 45, clientY: 35 });
  expect(button.style.getPropertyValue('--glass-light-x')).toBe('75%');
  expect(button.style.getPropertyValue('--glass-light-y')).toBe('25%');
  step(1500);
  expect(Number(button.style.getPropertyValue('--glass-scale'))).toBe(1.4);
});

it('follows a mouse hover, preserves the light within a control, then removes it after the pointer leaves', () => {
  render(<Controls enabled />);
  const button = screen.getByRole('button', { name: 'Send' });
  const icon = screen.getByTestId('send-icon');
  const root = screen.getByTestId('root');
  size(button);
  point(root, 'pointerout');
  point(root, 'pointermove');
  point(button, 'pointermove', { pointerType: 'touch' });
  point(button, 'pointermove', { buttons: 1 });
  expect(frames.size).toBe(0);
  point(button, 'pointermove', { clientX: 44, clientY: 22 });
  step(1500);
  expect(button.style.getPropertyValue('--glass-light-x')).toBe('100%');
  expect(button.style.getPropertyValue('--glass-glow')).toBe('0.2');
  point(button, 'pointerout', { relatedTarget: icon });
  expect(frames.size).toBe(0);
  point(button, 'pointerout');
  step(1500);
  expect(button.style.length).toBe(1);
});

it('ignores a non-primary or secondary press, unavailable controls and unmeasurable controls', () => {
  render(<Controls enabled />);
  const button = screen.getByRole('button', { name: 'Send' });
  size(button);
  point(button, 'pointerdown', { isPrimary: false });
  point(button, 'pointerdown', { button: 2 });
  for (const name of ['Disabled', 'Unavailable', 'Busy', 'Plain', 'Back']) {
    point(screen.getByRole('button', { name }), 'pointerdown');
  }
  point(screen.getByRole('button', { name: 'Back' }), 'pointermove');
  expect(frames.size).toBe(0);
  expect(screen.getByTestId('root').querySelector('[data-glass-pressed]')).toBeNull();

  const back = screen.getByRole('button', { name: 'Back' });
  size(back, 44, 0);
  point(back, 'pointerdown');
  expect(frames.size).toBe(0);
});

it('bounds drag motion, ignores other pointers and releases the active pointer on cancel', () => {
  render(<Controls enabled />);
  const button = screen.getByRole('button', { name: 'Send' });
  const back = screen.getByRole('button', { name: 'Back' });
  size(button);
  size(back);
  point(button, 'pointerdown');
  point(back, 'pointerdown', { pointerId: 2 });
  point(button, 'pointerup', { pointerId: 2 });
  point(button, 'pointermove', { pointerId: 2, clientX: 400 });
  point(button, 'pointermove', { clientX: 23 });
  point(button, 'pointerout', { relatedTarget: back });
  step(1500);
  expect(back).not.toHaveAttribute('data-glass-pressed');
  expect(button).toHaveAttribute('data-glass-pressed', '');
  expect(button.style.getPropertyValue('--glass-shift-x')).toBe('0px');

  point(back, 'pointermove', { clientX: 400, clientY: -100 });
  step(1500);
  expect(button.style.getPropertyValue('--glass-shift-x')).toBe('12px');
  expect(button.style.getPropertyValue('--glass-shift-y')).toBe('-12px');
  expect(button.style.getPropertyValue('--glass-light-x')).toBe('100%');
  expect(button.style.getPropertyValue('--glass-light-y')).toBe('0%');
  expect(Number(button.style.getPropertyValue('--glass-scale'))).toBeGreaterThan(
    Number(button.style.getPropertyValue('--glass-squash')),
  );
  point(back, 'pointermove', { clientX: 400, clientY: -100 });
  step(1500);
  expect(button.style.getPropertyValue('--glass-shift-x')).toBe('12px');
  expect(button.style.getPropertyValue('--glass-squash')).toBe(button.style.getPropertyValue('--glass-scale'));
  point(button, 'pointercancel');
  expect(button).not.toHaveAttribute('data-glass-pressed');
  step(1500);
  expect(button.style.length).toBe(1);
});

it.each([true, false])('keeps selection native while the lens moves with an initial selection of %s', (selected) => {
  const onClick = jest.fn();
  const view = render(<Controls enabled selected={selected} onClick={onClick} />);
  const group = screen.getByRole('group');
  const first = screen.getByRole('button', { name: 'One' });
  const second = screen.getByRole('button', { name: 'Two' });
  group.style.backgroundColor = 'rgb(225, 225, 230)';
  size(group, 172, 44);
  size(first, 84, 44);
  size(second, 84, 44, 88);

  point(second, 'pointerdown', { clientX: 130 });
  expect(group).toHaveAttribute('data-glass-lifted', '');
  expect(group.style.getPropertyValue('--glass-lens-width')).toBe('84px');
  const clip = group.querySelector('[data-glass-lens-layer="clip"]');
  expect(clip).toHaveAttribute('inert');
  expect(clip).toHaveAttribute('aria-hidden', 'true');
  const optics = clip?.querySelector('[data-glass-lens-layer="optics"]');
  const scene = optics?.querySelector<HTMLElement>('[data-glass-lens-layer="scene"]');
  expect(
    Array.from(scene?.querySelectorAll<HTMLElement>('[data-glass-lens-layer="background"]') ?? []).some(
      (layer) => layer.style.backgroundColor === group.style.backgroundColor,
    ),
  ).toBe(true);
  expect(optics).not.toHaveTextContent('One');
  expect(optics).not.toHaveTextContent('Two');
  const labels = clip?.querySelector<HTMLElement>('[data-glass-lens-layer="labels"]');
  expect(labels).toHaveTextContent('OneTwo');
  expect(labels?.querySelector<HTMLElement>('[data-glass-lens-layer="label"]:last-child')?.style.left).toBe('88px');
  step(40);
  const left = parseFloat(group.style.getPropertyValue('--glass-lens-x'));
  if (selected) expect(left).toBeLessThan(64);
  else expect(left).toBeGreaterThan(64);
  const scale = Number(group.style.getPropertyValue('--glass-lens-scale-x'));
  expect(scale).toBeGreaterThan(1);
  const transform = scene?.style.transform;
  expect(transform).toMatch(/^translate\(.+\) scale\(1\.08\)$/);
  const shift = parseFloat(transform?.slice('translate('.length) ?? '');
  const center = left + (84 * scale) / 2;
  expect(shift + center * 1.08).toBeCloseTo(center - left, 6);
  expect(labels?.style.transform).toBe(transform);
  point(second, 'pointermove', { clientX: 10 });
  step(1500);
  expect(group.style.getPropertyValue('--glass-lens-x')).toBe('0px');
  expect(second).toHaveAttribute('aria-pressed', 'false');
  expect(onClick).not.toHaveBeenCalled();
  point(second, 'pointerup', { clientX: 130 });
  fireEvent.click(second);
  expect(onClick).toHaveBeenCalledTimes(1);
  step(40);
  expect(group).toHaveAttribute('data-glass-lifted', '');
  step(40);
  step(1500);
  expect(group).not.toHaveAttribute('data-glass-lifted');

  point(second, 'pointerdown');
  step(40);
  view.unmount();
  expect(group.style.length).toBe(1);
  expect(group.querySelector('[data-glass-lens-layer]')).toBeNull();
  expect(group).not.toHaveAttribute('data-glass-lifted');
  expect(second).not.toHaveAttribute('data-glass-pressed');
  expect(frames.size).toBe(0);
});

it('retargets an already landing lens when the selection commits after the click promise', async () => {
  let resolveSave: () => void = () => undefined;
  const saved = new Promise<void>((resolve) => {
    resolveSave = resolve;
  });
  const onClick = jest.fn();
  function Settings(): JSX.Element {
    const [selected, setSelected] = useState(false);
    return (
      <Controls
        enabled
        selected={!selected}
        secondSelected={selected}
        onClick={() => {
          onClick();
          void saved.then(() => setSelected(true));
        }}
      />
    );
  }
  render(<Settings />);
  const { group, first, second } = measureSelection(96);
  second.focus();
  expect(point(second, 'pointerdown', { clientX: 130 }).defaultPrevented).toBe(false);
  step(1500);
  expect(point(second, 'pointerup', { clientX: 130 }).defaultPrevented).toBe(false);
  fireEvent.click(second);
  step(100);
  step(35);
  const beforeCommit = group.style.getPropertyValue('--glass-lens-x');
  expect(onClick).toHaveBeenCalledTimes(1);
  expect(first).toHaveAttribute('aria-pressed', 'true');
  expect(second).toHaveAttribute('aria-pressed', 'false');

  await act(async () => resolveSave());
  expect(first).toHaveAttribute('aria-pressed', 'false');
  expect(second).toHaveAttribute('aria-pressed', 'true');
  expect(group.style.getPropertyValue('--glass-lens-x')).toBe(beforeCommit);
  step(100);
  expect(parseFloat(group.style.getPropertyValue('--glass-lens-x'))).toBeGreaterThan(70);
  expect(parseFloat(group.style.getPropertyValue('--glass-lens-x'))).toBeLessThan(88);
  step(180);
  expect(parseFloat(group.style.getPropertyValue('--glass-lens-x'))).toBeGreaterThan(87);
  expect(second).toHaveFocus();
  step(1500);
  expect(group).not.toHaveAttribute('data-glass-lifted');
  expect(second).toHaveAttribute('aria-pressed', 'true');
});

it('continues the same lens when a sibling is pressed during landing', () => {
  render(<Controls enabled />);
  const { group, first, second } = measureSelection(96);
  point(first, 'pointerdown');
  step(100);
  point(first, 'pointerup');
  step(80);
  step(40);

  const clip = group.querySelector('[data-glass-lens-layer="clip"]');
  const glow = group.style.getPropertyValue('--glass-lens-glow');
  expect(clip).toBeInTheDocument();
  expect(Number(glow)).toBeGreaterThan(0.5);
  expect(first.style.getPropertyValue('--glass-scale')).not.toBe('');

  point(second, 'pointerdown', { clientX: 130 });
  expect(group.querySelector('[data-glass-lens-layer="clip"]')).toBe(clip);
  expect(group.style.getPropertyValue('--glass-lens-glow')).toBe(glow);
  expect(first).not.toHaveAttribute('style');
  expect(first).not.toHaveAttribute('data-glass-pressed');
  expect(second).toHaveAttribute('data-glass-pressed');
  step(40);
  expect(parseFloat(group.style.getPropertyValue('--glass-lens-x'))).toBeGreaterThan(0);

  point(second, 'pointerup', { clientX: 130 });
  const back = screen.getByRole('button', { name: 'Back' });
  size(back);
  point(back, 'pointerdown');
  expect(back).toHaveAttribute('data-glass-pressed');
  expect(clip).not.toBeInTheDocument();
  expect(group).not.toHaveAttribute('data-glass-lifted');
});

it('lands the wallet trade lens on the SDK tab committed by a click or Enter', async () => {
  const activated = jest.fn();
  function PaymentTabs(): JSX.Element {
    const [active, setActive] = useState('Text');
    useGlassMotion(true);
    return (
      <div className="dfx-wallet-trade-stack">
        <ul className="flex bg-dfxGray-400" role="tablist" data-testid="payment-tabs">
          {['Text', 'QR Code'].map((tab) => (
            <li key={tab} className="flex-1">
              <a
                href="#"
                role="tablist"
                data-toggle="tab"
                className={tab === active ? 'bg-dfxGray-500' : undefined}
                onClick={(event) => {
                  event.preventDefault();
                  activated(tab);
                  setActive(tab);
                }}
              >
                {tab}
              </a>
            </li>
          ))}
        </ul>
        <p>{active === 'Text' ? 'Payment details' : 'Payment QR'}</p>
      </div>
    );
  }
  render(<PaymentTabs />);
  const group = screen.getByTestId('payment-tabs');
  const text = screen.getByText('Text');
  const qr = screen.getByText('QR Code');
  size(group, 172, 44);
  size(text, 84, 44);
  size(qr, 84, 44, 88);

  expect(point(qr, 'pointerdown', { clientX: 130 }).defaultPrevented).toBe(false);
  const clip = group.querySelector('[data-glass-lens-layer="clip"]');
  expect(clip?.querySelector('[data-glass-lens-layer="labels"]')).toHaveTextContent('TextQR Code');
  expect(group.style.getPropertyValue('--glass-lens-x')).toBe('0px');
  expect(screen.getByText('Payment details')).toBeVisible();
  point(qr, 'pointerup', { clientX: 130 });
  await act(async () => {
    fireEvent.click(qr);
  });
  expect(screen.getByText('Payment QR')).toBeVisible();
  expect(group.querySelector('[data-glass-lens-layer="clip"]')).toBe(clip);
  step(80);
  step(180);
  expect(parseFloat(group.style.getPropertyValue('--glass-lens-x'))).toBeGreaterThan(80);
  step(1500);
  expect(group).not.toHaveAttribute('data-glass-lifted');

  text.focus();
  await act(async () => {
    userEvent.keyboard('{Enter}');
  });
  expect(activated.mock.calls).toEqual([['QR Code'], ['Text']]);
  expect(text).toHaveFocus();
  expect(screen.getByText('Payment details')).toBeVisible();
  expect(group.style.getPropertyValue('--glass-lens-x')).toBe('88px');
  step(200);
  step(130);
  expect(parseFloat(group.style.getPropertyValue('--glass-lens-x'))).toBeLessThan(12);
  step(1500);
  expect(group).not.toHaveAttribute('data-glass-lifted');
});

it.each([0, 100])('paints a lift when a tap commits before the first frame after %s ms', async (delay) => {
  function Settings(): JSX.Element {
    const [selected, setSelected] = useState(false);
    return <Controls enabled selected={!selected} secondSelected={selected} onClick={() => setSelected(true)} />;
  }
  render(<Settings />);
  const { group, first, second } = measureSelection();
  point(second, 'pointerdown', { clientX: 130 });
  time += delay;
  point(second, 'pointerup', { clientX: 130 });
  await act(async () => {
    fireEvent.click(second);
  });
  expect(first).toHaveAttribute('aria-pressed', 'false');
  expect(second).toHaveAttribute('aria-pressed', 'true');
  expect(group.style.getPropertyValue('--glass-lens-glow')).toBe('0');
  step(40);
  expect(Number(group.style.getPropertyValue('--glass-lens-glow'))).toBeGreaterThan(0);
  expect(Number(group.style.getPropertyValue('--glass-lens-scale-x'))).toBeGreaterThan(1);
  step(40);
  step(180);
  expect(parseFloat(group.style.getPropertyValue('--glass-lens-x'))).toBeGreaterThan(80);
  step(1500);
  expect(group).not.toHaveAttribute('data-glass-lifted');
});

it.each([84, 96])('lifts the lens from the old selection on keyboard activation at width %s', async (width) => {
  const clicked = jest.fn();
  function Settings(): JSX.Element {
    const [selected, setSelected] = useState(false);
    return (
      <Controls
        enabled
        selected={!selected}
        secondSelected={selected}
        onClick={() => {
          clicked();
          setSelected(true);
        }}
      />
    );
  }
  render(<Settings />);
  const { group, second } = measureSelection(width);
  second.focus();
  await act(async () => {
    userEvent.keyboard('{Enter}');
  });
  expect(clicked).toHaveBeenCalledTimes(1);
  expect(second).toHaveFocus();
  expect(second).toHaveAttribute('aria-pressed', 'true');
  expect(second).not.toHaveAttribute('data-glass-pressed');
  step(0);
  expect(group.style.getPropertyValue('--glass-lens-x')).toBe('0px');
  step(60);
  const left = parseFloat(group.style.getPropertyValue('--glass-lens-x'));
  expect(left).toBeGreaterThan(0);
  expect(left).toBeLessThan(88);
  expect(parseFloat(group.style.getPropertyValue('--glass-lens-scale-x'))).toBeGreaterThan(1);
  step(1500);
  expect(group).not.toHaveAttribute('data-glass-lifted');
});

it('lifts the lens at the first choice after native keyboard activation', async () => {
  const clicked = jest.fn();
  function Settings(): JSX.Element {
    const [selected, setSelected] = useState(false);
    return (
      <Controls
        enabled
        selected={false}
        secondSelected={selected}
        onClick={() => {
          clicked();
          setSelected(true);
        }}
      />
    );
  }
  render(<Settings />);
  const { group, second } = measureSelection();
  second.focus();
  await act(async () => {
    userEvent.keyboard('{Enter}');
  });
  expect(clicked).toHaveBeenCalledTimes(1);
  expect(second).toHaveFocus();
  expect(second).toHaveAttribute('aria-pressed', 'true');
  expect(group).toHaveAttribute('data-glass-lifted', '');
  expect(group.style.getPropertyValue('--glass-lens-x')).toBe('88px');
  expect(group.style.getPropertyValue('--glass-lens-glow')).toBe('1');
  step(60);
  expect(Number(group.style.getPropertyValue('--glass-lens-scale-x'))).toBeGreaterThan(1);
  step(140);
  step(1500);
  expect(group).not.toHaveAttribute('data-glass-lifted');
  expect(second).toHaveAttribute('aria-pressed', 'true');
});

it('lifts the family picker lens on the first keyboard selection', async () => {
  function Receive(): JSX.Element {
    useGlassMotion(true);
    const [selected, setSelected] = useState<string>();
    return (
      <div className="passkey-receive-stage" data-testid="passkey-receive-stage">
        <div className="flex shrink-0 items-center justify-center gap-2 px-5 pb-3">
          {['Bitcoin', 'Lightning'].map((family) => (
            <button key={family} type="button" aria-pressed={selected === family} onClick={() => setSelected(family)}>
              {family}
            </button>
          ))}
        </div>
      </div>
    );
  }
  render(<Receive />);
  const stage = screen.getByTestId('passkey-receive-stage');
  const group = stage.querySelector<HTMLElement>('.shrink-0') as HTMLElement;
  const bitcoin = screen.getByRole('button', { name: 'Bitcoin' });
  const lightning = screen.getByRole('button', { name: 'Lightning' });
  size(group, 172, 44);
  size(bitcoin, 84, 44);
  size(lightning, 84, 44, 88);
  expect(bitcoin).toHaveAttribute('aria-pressed', 'false');
  expect(lightning).toHaveAttribute('aria-pressed', 'false');

  lightning.focus();
  await act(async () => {
    userEvent.keyboard('{Enter}');
  });
  expect(lightning).toHaveFocus();
  expect(lightning).toHaveAttribute('aria-pressed', 'true');
  expect(group).toHaveAttribute('data-glass-lifted');
  expect(group.style.getPropertyValue('--glass-lens-x')).toBe('88px');
  step(60);
  expect(Number(group.style.getPropertyValue('--glass-lens-scale-x'))).toBeGreaterThan(1);
  step(140);
  step(1500);
  expect(group).not.toHaveAttribute('data-glass-lifted');
});

it.each(['passkey-spark-receive', 'passkey-spark-receive-unit', 'passkey-spark-send-entry'])(
  'lifts the directly rendered Spark picker in %s',
  (id) => {
    render(<Controls enabled />);
    render(
      <div data-testid={id} className={id.endsWith('-unit') ? 'flex items-center justify-center gap-2' : undefined}>
        {id.endsWith('-unit') ? (
          <button aria-pressed="false">CHF</button>
        ) : (
          <div className="flex shrink-0 items-center justify-center gap-2">
            <button aria-pressed="false">CHF</button>
          </div>
        )}
      </div>,
    );
    const button = screen.getByRole('button', { name: 'CHF' });
    const group = button.parentElement as HTMLElement;
    size(group, 172, 44);
    size(button, 84, 44);
    point(button, 'pointerdown');
    expect(group).toHaveAttribute('data-glass-lifted');
    step(40);
    expect(Number(group.style.getPropertyValue('--glass-lens-scale-x'))).toBeGreaterThan(1);
  },
);

it('lands an existing pointer lens when the first choice commits after release', async () => {
  const view = render(<Controls enabled selected={false} />);
  const { group, second } = measureSelection();
  point(second, 'pointerdown', { clientX: 130 });
  step(1500);
  expect(Number(group.style.getPropertyValue('--glass-lens-scale-x'))).toBeGreaterThan(1);
  const clip = group.querySelector('[data-glass-lens-layer="clip"]');
  point(second, 'pointerup', { clientX: 130 });
  await act(async () => view.rerender(<Controls enabled selected={false} secondSelected />));
  expect(group.querySelector('[data-glass-lens-layer="clip"]')).toBe(clip);
  step(60);
  expect(parseFloat(group.style.getPropertyValue('--glass-lens-x'))).toBeGreaterThan(64);
  expect(Number(group.style.getPropertyValue('--glass-lens-scale-x'))).toBeLessThan(108 / 84);
  step(1500);
  expect(group).not.toHaveAttribute('data-glass-lifted');
  expect(second).toHaveAttribute('aria-pressed', 'true');
});

it('ignores unrelated or reverted pressed attributes and unmeasurable choices', async () => {
  const view = render(<Controls enabled selected={false} />);
  const { group, first, second } = measureSelection();
  const plain = screen.getByRole('button', { name: 'Plain' });
  await act(async () => {
    plain.setAttribute('aria-pressed', 'true');
    screen.getByTestId('send-icon').setAttribute('aria-pressed', 'true');
    first.setAttribute('aria-pressed', 'true');
    first.setAttribute('aria-pressed', 'false');
    second.setAttribute('aria-pressed', 'mixed');
  });
  expect(frames.size).toBe(0);
  size(second, 0, 44);
  await act(async () => {
    view.rerender(<Controls enabled selected={false} secondSelected />);
  });
  expect(second).toHaveAttribute('aria-pressed', 'true');
  expect(group).not.toHaveAttribute('data-glass-lifted');
  expect(frames.size).toBe(0);
});

it('magnifies the fee name and rate in separate unfiltered lines', () => {
  render(<Controls enabled />);
  render(
    <fieldset>
      <legend>Network fee</legend>
      <div className="passkey-review-speeds" data-testid="fee-options">
        <button aria-pressed="true">
          <span style={{ fontSize: '16px' }}>Fast</span>
          <small style={{ fontSize: '14px' }}>12 sat/vB</small>
        </button>
        <button aria-pressed="false">
          <span>Custom</span>
        </button>
      </div>
    </fieldset>,
  );
  const group = screen.getByTestId('fee-options');
  const fast = screen.getByRole('button', { name: /^Fast/ });
  size(group, 172, 64, 10, 20);
  size(fast, 84, 56, 14, 24);
  size(screen.getByText('Fast'), 64, 24, 24, 29);
  size(screen.getByText('12 sat/vB'), 64, 20, 24, 57);
  size(screen.getByRole('button', { name: 'Custom' }), 84, 56, 98, 24);
  size(screen.getByText('Custom'), 64, 24, 108, 40);

  point(fast, 'pointerdown');
  step(40);
  expect(group).toHaveAttribute('data-glass-lifted', '');
  const optics = group.querySelector('[data-glass-lens-layer="optics"]');
  expect(optics).not.toHaveTextContent('Fast');
  expect(optics).not.toHaveTextContent('12 sat/vB');
  const labels = group.querySelector<HTMLElement>('[data-glass-lens-layer="labels"]');
  expect(labels?.style.transform).toMatch(/scale\(1\.08\)$/);
  const lines = Array.from(labels?.children ?? []);
  expect(lines).toHaveLength(3);
  expect(lines[0]).toHaveTextContent(/^Fast$/);
  expect(lines[0]).toHaveStyle({ top: '9px', fontSize: '16px' });
  expect(lines[1]).toHaveTextContent(/^12 sat\/vB$/);
  expect(lines[1]).toHaveStyle({ top: '37px', fontSize: '14px' });
  expect(lines[2]).toHaveTextContent(/^Custom$/);
});

it('lifts the Ultra setup selection and keeps the separate text of the option card', () => {
  render(<Controls enabled />);
  render(
    <>
      <h2 id="passkey-ultra-setup-title">Choose your setup</h2>
      <div role="group" aria-labelledby="passkey-ultra-setup-title">
        <button aria-pressed="true">
          <span className="flex">
            <b>Two devices</b>
            <span>Recommended</span>
          </span>
          <span className="block">Use a second device</span>
        </button>
      </div>
    </>,
  );
  const group = screen.getByRole('group', { name: 'Choose your setup' });
  const card = screen.getByRole('button', { name: /Two devices/ });
  size(group, 280, 216);
  size(card, 280, 100);
  point(card, 'pointerdown');
  step(40);

  const labels = group.querySelector('[data-glass-lens-layer="labels"]');
  expect(Array.from(labels?.children ?? []).map((label) => label.textContent)).toEqual([
    'Two devices',
    'Recommended',
    'Use a second device',
  ]);
  expect(Number(group.style.getPropertyValue('--glass-lens-scale-y'))).toBeGreaterThan(1);
  expect(card).toHaveAttribute('aria-pressed', 'true');
});

it('ignores choices whose group is removed before the observer sees a commit', async () => {
  render(<Controls enabled />);
  const root = screen.getByTestId('root');
  const { group, first, second } = measureSelection();
  await act(async () => {
    first.setAttribute('aria-pressed', 'false');
    second.setAttribute('aria-pressed', 'true');
    first.remove();
    group.remove();
  });
  expect(group).not.toHaveAttribute('data-glass-lifted');
  expect(frames.size).toBe(0);
  group.prepend(first);
  root.append(group);
});

it('keeps the held lens under the pointer when the choice commits before release', async () => {
  const view = render(<Controls enabled />);
  const { group, second } = measureSelection();
  render(
    <div data-glass="segment">
      <button aria-pressed="false">Another choice</button>
    </div>,
  );
  const other = screen.getByRole('button', { name: 'Another choice' });
  size(other, 84, 44);
  point(second, 'pointerdown', { clientX: 130 });
  point(second, 'pointermove', { clientX: 10 });
  step(1500);
  await act(async () => {
    other.setAttribute('aria-pressed', 'true');
    view.rerender(<Controls enabled selected={false} secondSelected />);
  });
  expect(other.parentElement).not.toHaveAttribute('data-glass-lifted');
  step(1500);
  expect(group.style.getPropertyValue('--glass-lens-x')).toBe('0px');
  point(second, 'pointerup', { clientX: 130 });
  point(second, 'pointermove');
  step(100);
  step(100);
  expect(parseFloat(group.style.getPropertyValue('--glass-lens-x'))).toBeGreaterThan(60);
  step(1500);
  expect(group).not.toHaveAttribute('data-glass-lifted');
});

it('clears a press if the control loses its parent during measurement', () => {
  render(<Controls enabled />);
  const { group, second } = measureSelection();
  const bounds = second.getBoundingClientRect();
  jest.spyOn(second, 'getBoundingClientRect').mockImplementationOnce(() => {
    second.remove();
    return bounds;
  });
  point(second, 'pointerdown');
  expect(group).not.toHaveAttribute('data-glass-lifted');
  step(40);
  expect(second).not.toHaveAttribute('data-glass-pressed');
  expect(second).not.toHaveAttribute('style');
  group.append(second);
});

it('ends a cancelled lens and releases a stale press when a new control is pressed', () => {
  const view = render(<Controls enabled />);
  const group = screen.getByRole('group');
  const first = screen.getByRole('button', { name: 'One' });
  const second = screen.getByRole('button', { name: 'Two' });
  size(group, 172, 44);
  size(first, 84, 44);
  size(second, 84, 44, 88);
  point(second, 'pointerdown', { clientX: 130 });
  step(1500);
  point(second, 'pointerup', { clientX: 130 });
  step(40);
  point(second, 'pointerdown', { clientX: 130 });
  step(1500);
  group.style.setProperty('color', 'red');
  point(second, 'pointercancel');
  step(0);
  step(1500);
  expect(group).not.toHaveAttribute('data-glass-lifted');
  expect(group.style.length).toBe(1);
  expect(group.style.color).toBe('red');
  expect(second).not.toHaveAttribute('data-glass-pressed');

  const send = screen.getByRole('button', { name: 'Send' });
  size(send);
  point(send, 'pointerdown');
  step(1500);
  view.rerender(<Controls enabled mounted={false} />);
  point(second, 'pointerdown', { clientX: 130 });
  expect(second).toHaveAttribute('data-glass-pressed', '');
  expect(send).not.toHaveAttribute('data-glass-pressed');
});

it('releases on leaving the body and clears decoration on a control removed during a frame', () => {
  const view = render(<Controls enabled />);
  const button = screen.getByRole('button', { name: 'Send' });
  size(button);
  point(button, 'pointerup');
  point(button, 'pointerdown');
  point(document.body, 'pointerleave');
  expect(button).not.toHaveAttribute('data-glass-pressed');
  step(1500);

  point(button, 'pointermove');
  point(button, 'pointerdown');
  step(40);
  view.rerender(<Controls enabled mounted={false} />);
  step(40);
  expect(button).not.toHaveAttribute('data-glass-pressed');
  expect(button.style.length).toBe(1);
  expect(frames.size).toBe(0);
});
