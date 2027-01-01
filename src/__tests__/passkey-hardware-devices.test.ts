// The devices the hardware wallet page holds open, with the device replaced at its transport.
const mockOpen = jest.fn();
const mockClose = jest.fn();
jest.mock('../hardware/device-transport', () => ({
  ...jest.requireActual('../hardware/device-transport'),
  openDeviceTransport: (...args: unknown[]) => mockOpen(...args),
  closeDeviceTransport: (...args: unknown[]) => mockClose(...args),
}));
jest.mock('../components/home/wallet/passkey-host', () => ({ walletEnvForHost: () => 'loc' }));

import { act, renderHook } from '@testing-library/react';
import {
  EARLIER_REQUEST_AFTER_MS,
  resetRequestGivenUp,
  useHardwareDevices,
  type ConnectedDevice,
} from '../components/home/wallet/passkey-hardware-devices';
import type { DeviceSigner } from '../hardware/hardware-signer';

const BITBOX = { device: 'bitbox02', transport: 'webhid', supported: true } as const;
const LEDGER = { device: 'ledger', transport: 'webhid', supported: true } as const;

type Options = { onPairingCode: (code: string) => void; onClose: () => void; signal: AbortSignal };
const signer = (name: string) => ({ name }) as unknown as DeviceSigner;

function setup(scope: string | undefined = 'a') {
  return renderHook(({ current }: { current: string | undefined }) => useHardwareDevices(current), {
    initialProps: { current: scope },
  });
}

async function connect(view: ReturnType<typeof setup>, entry: typeof BITBOX | typeof LEDGER = BITBOX) {
  let device: ConnectedDevice | undefined;
  await act(async () => {
    device = await view.result.current.open(entry, 'regtest');
  });
  return device as ConnectedDevice;
}

beforeEach(() => {
  jest.resetAllMocks();
  resetRequestGivenUp();
  mockClose.mockResolvedValue(undefined);
  mockOpen.mockImplementation(async () => signer('one'));
});

afterEach(() => jest.useRealTimers());

describe('the devices of the hardware wallet page', () => {
  it('opens a device for the open network and holds it for a wallet until it is closed', async () => {
    const view = setup();
    const device = await connect(view);
    expect(mockOpen).toHaveBeenCalledWith(
      'bitbox02',
      'webhid',
      expect.objectContaining({ bitcoinNetwork: 'regtest', env: 'loc' }),
    );
    expect(view.result.current.connecting).toBeUndefined();
    expect(view.result.current.of('w1')).toBeUndefined();
    await act(async () => view.result.current.hold('w1', device));
    expect(view.result.current.of('w1')).toBe(device);
    await act(async () => view.result.current.close(device));
    expect(view.result.current.of('w1')).toBeUndefined();
    expect(mockClose.mock.calls).toEqual([[device.signer]]);
  });

  it('closes the device a wallet had before, and a held device of the same kind before it opens it again', async () => {
    const view = setup();
    const first = await connect(view);
    await act(async () => view.result.current.hold('w1', first));
    mockOpen.mockResolvedValueOnce(signer('ledger'));
    const ledger = await connect(view, LEDGER);
    expect(mockClose).not.toHaveBeenCalled();
    await act(async () => view.result.current.hold('w1', ledger));
    expect(mockClose.mock.calls).toEqual([[first.signer]]);
    expect(view.result.current.of('w1')).toBe(ledger);

    await connect(view, LEDGER);
    expect(mockClose).toHaveBeenLastCalledWith(ledger.signer);
    expect(mockClose.mock.invocationCallOrder[1]).toBeLessThan(mockOpen.mock.invocationCallOrder[2]);
    expect(view.result.current.of('w1')).toBeUndefined();
  });

  it('forgets a device that was unplugged, without closing it', async () => {
    const view = setup();
    const device = await connect(view);
    await act(async () => view.result.current.hold('w1', device));
    act(() => (mockOpen.mock.calls[0][2] as Options).onClose());
    expect(view.result.current.of('w1')).toBeUndefined();
    expect(mockClose).not.toHaveBeenCalled();
  });

  it('closes the device of a wallet that is named no more, and keeps the one of another wallet', async () => {
    const view = setup();
    const first = await connect(view);
    await act(async () => view.result.current.hold('w1', first));
    mockOpen.mockResolvedValueOnce(signer('ledger'));
    const ledger = await connect(view, LEDGER);
    await act(async () => view.result.current.hold('w2', ledger));
    await act(async () => view.result.current.closeOthers(['w1', 'w2']));
    expect(mockClose).not.toHaveBeenCalled();
    await act(async () => view.result.current.closeOthers(['w2']));
    expect(mockClose.mock.calls).toEqual([[first.signer]]);
    expect(view.result.current.of('w1')).toBeUndefined();
    expect(view.result.current.of('w2')).toBe(ledger);
  });

  it('closes every device when its scope changes and when the page is left', async () => {
    const view = setup();
    const first = await connect(view);
    await act(async () => view.result.current.hold('w1', first));
    await act(async () => view.rerender({ current: 'b' }));
    expect(mockClose.mock.calls).toEqual([[first.signer]]);
    expect(view.result.current.of('w1')).toBeUndefined();
    mockOpen.mockResolvedValueOnce(signer('two'));
    const second = await connect(view);
    await act(async () => view.result.current.hold('w1', second));
    view.unmount();
    expect(mockClose).toHaveBeenLastCalledWith(second.signer);
  });

  it('shows the pairing code while the connect waits, and none of a scope that was left', async () => {
    let resolve!: (value: DeviceSigner) => void;
    mockOpen.mockReturnValueOnce(new Promise((done) => (resolve = done)));
    const view = setup();
    let opening!: Promise<ConnectedDevice | undefined>;
    await act(async () => {
      opening = view.result.current.open(BITBOX, 'regtest');
    });
    expect(view.result.current.connecting).toEqual({ device: 'bitbox02', earlierRequest: false });
    const { onPairingCode } = mockOpen.mock.calls[0][2] as Options;
    act(() => onPairingCode('ABCD'));
    expect(view.result.current.connecting).toEqual({ device: 'bitbox02', pairingCode: 'ABCD', earlierRequest: false });

    await act(async () => view.rerender({ current: 'b' }));
    expect(view.result.current.connecting).toBeUndefined();
    act(() => onPairingCode('EFGH'));
    expect(view.result.current.connecting).toBeUndefined();
    const late = signer('late');
    await act(async () => resolve(late));
    await expect(opening).resolves.toBeUndefined();
    expect(mockClose.mock.calls).toEqual([[late]]);
  });

  it('opens nothing when the scope is left while an earlier device still closes', async () => {
    const view = setup();
    const first = await connect(view);
    await act(async () => view.result.current.hold('w1', first));
    let closed!: () => void;
    mockClose.mockReturnValueOnce(new Promise<void>((done) => (closed = done)));
    let opening!: Promise<ConnectedDevice | undefined>;
    await act(async () => {
      opening = view.result.current.open(BITBOX, 'regtest');
    });
    await act(async () => view.rerender({ current: 'b' }));
    await act(async () => closed());
    await expect(opening).resolves.toBeUndefined();
    expect(mockOpen).toHaveBeenCalledTimes(1);
  });

  it('hands on why a device did not open, but not to a scope that was left', async () => {
    const view = setup();
    const busy = new Error('busy');
    mockOpen.mockRejectedValueOnce(busy);
    let seen: unknown;
    await act(async () => {
      await view.result.current.open(BITBOX, 'regtest').catch((error) => (seen = error));
    });
    expect(seen).toBe(busy);
    expect(view.result.current.connecting).toBeUndefined();

    let reject!: (error: unknown) => void;
    mockOpen.mockReturnValueOnce(new Promise((_, fail) => (reject = fail)));
    let opening!: Promise<ConnectedDevice | undefined>;
    await act(async () => {
      opening = view.result.current.open(BITBOX, 'regtest');
    });
    await act(async () => view.rerender({ current: 'b' }));
    await act(async () => reject(busy));
    await expect(opening).resolves.toBeUndefined();
  });

  // A device is open from the moment it answered, not from the moment a wallet holds it: a registration that waits for
  // wallet-api has one no wallet holds yet.
  it.each([
    ['the scope is left', (view: ReturnType<typeof setup>) => view.rerender({ current: 'b' })],
    ['the page is left', (view: ReturnType<typeof setup>) => view.unmount()],
  ])('closes a device no wallet holds yet when %s, and keeps and asks it no more', async (_name, leave) => {
    const view = setup();
    const { hold, ask, life } = view.result.current;
    const shown = life();
    const device = await connect(view);
    expect(shown()).toBe(true);
    await act(async () => leave(view));
    expect(shown()).toBe(false);
    expect(mockClose.mock.calls).toEqual([[device.signer]]);
    await act(async () => hold('w1', device));
    expect(view.result.current.of('w1')).toBeUndefined();
    const request = jest.fn();
    await expect(ask(device, request)).rejects.toMatchObject({ code: 'failed' });
    expect(request).not.toHaveBeenCalled();
    // Closed once: a second close finds nothing.
    await view.result.current.close(device);
    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it('drops what a device answers after it was closed', async () => {
    const view = setup();
    const device = await connect(view);
    let answer!: (value: string) => void;
    const asked = view.result.current.ask(device, () => new Promise((resolve) => (answer = resolve)));
    await act(async () => view.result.current.close(device));
    answer('signed');
    await expect(asked).rejects.toMatchObject({ code: 'failed' });
  });

  it.each<[string, string | undefined, (view: ReturnType<typeof setup>) => unknown]>([
    // What the hook answered last stays in the view of a page that is gone.
    ['the page is left', 'bitbox02', (view) => view.unmount()],
    ['the scope changes', undefined, (view) => view.rerender({ current: 'b' })],
    ['it is given up', undefined, (view) => view.result.current.giveUpConnect()],
    ['another one begins', 'ledger', (view) => void view.result.current.open(LEDGER, 'regtest')],
  ])('ends a connect at once when %s, without waiting for the device', async (_name, connecting, leave) => {
    mockOpen.mockReturnValue(new Promise(() => undefined));
    const view = setup();
    let opening!: Promise<ConnectedDevice | undefined>;
    await act(async () => {
      opening = view.result.current.open(BITBOX, 'regtest');
    });
    const { signal, onClose } = mockOpen.mock.calls[0][2] as Options;
    // The device goes before it was open: nothing to forget.
    act(() => onClose());
    expect(signal.aborted).toBe(false);
    await act(async () => {
      leave(view);
    });
    expect(signal.aborted).toBe(true);
    await expect(opening).resolves.toBeUndefined();
    expect(view.result.current.connecting?.device).toBe(connecting);
  });

  // The BitBox02 keeps a request on its screen after the tab gave it up and answers no connect until it is ended there.
  describe('after a request was given up', () => {
    async function giveUp(view: ReturnType<typeof setup>, entry: typeof BITBOX | typeof LEDGER): Promise<void> {
      const device = await connect(view, entry);
      let fail!: (error: unknown) => void;
      const asked = view.result.current
        .ask(device, () => new Promise((_, reject) => (fail = reject)))
        .catch(() => undefined);
      await act(async () => view.result.current.close(device));
      fail(new Error('closed'));
      await asked;
    }

    async function waitForHint(view: ReturnType<typeof setup>, entry: typeof BITBOX | typeof LEDGER) {
      jest.useFakeTimers();
      let resolve!: (value: DeviceSigner) => void;
      mockOpen.mockReturnValueOnce(new Promise((done) => (resolve = done)));
      let opening!: Promise<ConnectedDevice | undefined>;
      await act(async () => {
        opening = view.result.current.open(entry, 'regtest');
      });
      expect(view.result.current.connecting?.earlierRequest).toBe(false);
      act(() => {
        jest.advanceTimersByTime(EARLIER_REQUEST_AFTER_MS);
      });
      const hinted = view.result.current.connecting?.earlierRequest;
      await act(async () => {
        resolve(signer('again'));
        await opening;
      });
      jest.useRealTimers();
      return hinted;
    }

    it('says that the BitBox02 may still show it, once a connect gets no answer, until one connected', async () => {
      const view = setup();
      await giveUp(view, BITBOX);
      // Kept beyond the page: after a lock the visitor comes back to a new one.
      view.unmount();
      const next = setup();
      expect(await waitForHint(next, BITBOX)).toBe(true);
      expect(await waitForHint(next, BITBOX)).toBe(false);
    });

    // Another BitBox02 than the one that kept the request: it answers with its code, which the visitor compares slowly.
    it('keeps the pairing code on the screen however long the visitor compares it', async () => {
      const view = setup();
      await giveUp(view, BITBOX);
      jest.useFakeTimers();
      mockOpen.mockReturnValueOnce(new Promise(() => undefined));
      await act(async () => {
        void view.result.current.open(BITBOX, 'regtest');
      });
      const { onPairingCode } = mockOpen.mock.calls[1][2] as Options;
      act(() => onPairingCode('ABCD'));
      act(() => {
        jest.advanceTimersByTime(EARLIER_REQUEST_AFTER_MS * 2);
      });
      expect(view.result.current.connecting).toEqual({
        device: 'bitbox02',
        pairingCode: 'ABCD',
        earlierRequest: false,
      });
    });

    it('says nothing of it for another device, or when no request was given up', async () => {
      const view = setup();
      const device = await connect(view);
      await expect(view.result.current.ask(device, async () => 'signed')).resolves.toBe('signed');
      await act(async () => view.result.current.close(device));
      expect(await waitForHint(view, BITBOX)).toBe(false);
      await giveUp(view, LEDGER);
      expect(await waitForHint(view, BITBOX)).toBe(false);
      await giveUp(view, BITBOX);
      expect(await waitForHint(view, LEDGER)).toBe(false);
    });
  });
});
