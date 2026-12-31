// The one BitBox02 the own-key views hold, with the device replaced at its transport.
const mockOpen = jest.fn();
const mockClose = jest.fn();
jest.mock('../hardware/multisig-transport', () => ({
  ...jest.requireActual('../hardware/multisig-transport'),
  openMultisigTransport: (...args: unknown[]) => mockOpen(...args),
  closeMultisigTransport: (...args: unknown[]) => mockClose(...args),
}));

import { act, renderHook } from '@testing-library/react';
import { PASSKEY_ERROR_NOT_IN_WALLET } from '../components/home/wallet/passkey-error-text';
import { THREE_DEVICES, bitbox, coded } from '../test-utils/multisig';
import {
  EARLIER_REQUEST_AFTER_MS,
  GivenUpError,
  resetRequestGivenUp,
  useMultisigDevice,
  useMultisigRun,
  useViewDevice,
} from '../components/home/wallet/passkey-hardware-multisig-device';

type Options = { onPairingCode: (code: string) => void; onClose: () => void; signal: AbortSignal };

function setup(scope: string | undefined = 'a') {
  return renderHook(({ current }: { current: string | undefined }) => useMultisigDevice(current), {
    initialProps: { current: scope } as { current: string | undefined },
  });
}
type View = ReturnType<typeof setup>;

const options = (call = 0) => mockOpen.mock.calls[call][0] as Options;

async function connect(view: View): Promise<unknown> {
  let answer: unknown;
  await act(async () => {
    answer = await view.result.current.connect('mainnet').catch((error) => error);
  });
  return answer;
}

// A connect that waits for the device until it is settled.
async function connecting(view: View) {
  let settle!: { resolve: (signer: unknown) => void; reject: (error: unknown) => void };
  mockOpen.mockReturnValueOnce(new Promise((resolve, reject) => (settle = { resolve, reject })));
  let outcome!: Promise<unknown>;
  await act(async () => {
    outcome = view.result.current.connect('mainnet').catch((error) => error);
  });
  return { ...settle, outcome };
}

beforeEach(() => {
  jest.resetAllMocks();
  resetRequestGivenUp();
  mockClose.mockResolvedValue(undefined);
});
afterEach(() => jest.useRealTimers());

describe('the BitBox02 of the own-key views', () => {
  it('opens a device once and hands out the same one until it is closed', async () => {
    const [first, second] = [bitbox(0), bitbox(1)];
    mockOpen.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const view = setup();
    expect(view.result.current).toMatchObject({ connected: false, asked: false, connecting: undefined });
    expect(await connect(view)).toBe(first);
    expect(mockOpen).toHaveBeenCalledWith(expect.objectContaining({ bitcoinNetwork: 'mainnet' }));
    expect(view.result.current).toMatchObject({ connected: true, connecting: undefined });
    expect(await connect(view)).toBe(first);
    expect(mockOpen).toHaveBeenCalledTimes(1);

    await act(async () => view.result.current.close());
    expect(mockClose.mock.calls).toEqual([[first]]);
    expect(view.result.current.connected).toBe(false);
    expect(await connect(view)).toBe(second);
    await act(async () => view.result.current.close());
    await act(async () => view.result.current.close());
    expect(mockClose).toHaveBeenCalledTimes(2);
  });

  it('shows the pairing code while it connects, and none once the view was left', async () => {
    const view = setup();
    const { resolve, outcome } = await connecting(view);
    expect(view.result.current.connecting).toEqual({});
    act(() => options().onPairingCode('ABCD'));
    expect(view.result.current.connecting).toEqual({ pairingCode: 'ABCD' });
    await act(async () => view.rerender({ current: 'b' }));
    expect(view.result.current.connecting).toBeUndefined();
    act(() => options().onPairingCode('EFGH'));
    expect(view.result.current.connecting).toBeUndefined();
    // The device that answers late is closed again and held by nobody.
    const late = bitbox(0);
    await act(async () => resolve(late));
    expect(await outcome).toBeInstanceOf(GivenUpError);
    expect(mockClose.mock.calls).toEqual([[late]]);
    expect(view.result.current.connected).toBe(false);
  });

  it('hands on why no device connected, but not to a view that was left', async () => {
    const view = setup();
    const busy = coded('busy');
    mockOpen.mockRejectedValueOnce(busy);
    expect(await connect(view)).toBe(busy);
    expect(view.result.current.connecting).toBeUndefined();

    const { reject, outcome } = await connecting(view);
    await act(async () => view.rerender({ current: undefined }));
    await act(async () => reject(busy));
    expect(await outcome).toBeInstanceOf(GivenUpError);
  });

  it('forgets a device that was unplugged, and no other one', async () => {
    const [first, second] = [bitbox(0), bitbox(1)];
    mockOpen.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const view = setup();
    await connect(view);
    act(() => options().onClose());
    expect(view.result.current.connected).toBe(false);
    expect(mockClose).not.toHaveBeenCalled();
    await connect(view);
    act(() => options(0).onClose());
    expect(view.result.current.connected).toBe(true);
  });

  it('fails the next request of an action whose device was unplugged, until it is closed or another one connects', async () => {
    const second = bitbox(1);
    mockOpen.mockResolvedValueOnce(bitbox(0)).mockResolvedValueOnce(second).mockResolvedValueOnce(bitbox(2));
    const view = setup();
    await connect(view);
    act(() => options().onClose());
    // A second report of the same device changes nothing.
    act(() => options().onClose());
    await expect(view.result.current.ask(async () => 'x')).rejects.toMatchObject({ code: 'hardware-device-error' });
    await connect(view);
    await act(async () => {
      await expect(view.result.current.ask(async (signer) => signer)).resolves.toBe(second);
    });
    await act(async () => view.result.current.close());
    act(() => options(1).onClose());
    await expect(view.result.current.ask(async () => 'x')).rejects.toBeInstanceOf(GivenUpError);
    await connect(view);
    act(() => options(2).onClose());
    await act(async () => view.result.current.close());
    await expect(view.result.current.ask(async () => 'x')).rejects.toBeInstanceOf(GivenUpError);
  });

  it('says that the device has a request while one runs, and hands on its failure', async () => {
    mockOpen.mockResolvedValue(bitbox(0));
    const view = setup();
    await connect(view);
    let fail!: (error: unknown) => void;
    let outcome!: Promise<unknown>;
    act(() => {
      outcome = view.result.current.ask(() => new Promise((_, reject) => (fail = reject))).catch((error) => error);
    });
    expect(view.result.current.asked).toBe(true);
    const declined = coded('hardware-cancelled');
    await act(async () => fail(declined));
    expect(await outcome).toBe(declined);
    expect(view.result.current).toMatchObject({ asked: false, connected: true });
  });

  it('ends a request nobody waits for any more, and asks nothing without a device', async () => {
    mockOpen.mockResolvedValue(bitbox(0));
    const view = setup();
    await expect(view.result.current.ask(async () => 'x')).rejects.toBeInstanceOf(GivenUpError);
    await connect(view);
    let fail!: (error: unknown) => void;
    let outcome!: Promise<unknown>;
    act(() => {
      outcome = view.result.current.ask(() => new Promise((_, reject) => (fail = reject))).catch((error) => error);
    });
    await act(async () => view.result.current.close());
    expect(view.result.current.asked).toBe(false);
    await act(async () => fail(coded('hardware-device-error')));
    expect(await outcome).toBeInstanceOf(GivenUpError);
  });

  // The maker's library can wait for a device for good: whoever waits is told at the close, not by the device.
  it('ends the wait for a connect and for a request with the close, also when the device never answers', async () => {
    const view = setup();
    const { outcome } = await connecting(view);
    await act(async () => view.result.current.close());
    expect(await outcome).toBeInstanceOf(GivenUpError);

    mockOpen.mockResolvedValueOnce(bitbox(0));
    await connect(view);
    let asked!: Promise<unknown>;
    act(() => {
      asked = view.result.current.ask(() => new Promise(() => undefined)).catch((error) => error);
    });
    await act(async () => view.result.current.close());
    expect(await asked).toBeInstanceOf(GivenUpError);
    expect(view.result.current).toMatchObject({ connected: false, asked: false, connecting: undefined });
  });

  // The BitBox02 keeps a request on its screen after the tab gave it up and answers no connect until it is ended there.
  it('hints at an earlier request when a connect gets no answer after one was given up', async () => {
    mockOpen.mockResolvedValueOnce(bitbox(0));
    const view = setup();
    await connect(view);
    act(() => void view.result.current.ask(() => new Promise(() => undefined)).catch(() => undefined));
    await act(async () => view.result.current.close());

    jest.useFakeTimers();
    const left = await connecting(view);
    await act(async () => view.result.current.close());
    act(() => {
      jest.advanceTimersByTime(EARLIER_REQUEST_AFTER_MS);
    });
    expect(view.result.current.connecting).toBeUndefined();
    await act(async () => left.reject(coded('closed')));

    const { resolve } = await connecting(view);
    act(() => {
      jest.advanceTimersByTime(EARLIER_REQUEST_AFTER_MS);
    });
    expect(view.result.current.connecting).toEqual({ earlierRequest: true });
    await act(async () => resolve(bitbox(0)));
    expect(view.result.current.connecting).toBeUndefined();

    await act(async () => view.result.current.close());
    await connecting(view);
    act(() => {
      jest.advanceTimersByTime(EARLIER_REQUEST_AFTER_MS);
    });
    expect(view.result.current.connecting).toEqual({});
  });

  it('keeps the pairing code of a device that has answered, with no hint at an earlier request', async () => {
    mockOpen.mockResolvedValueOnce(bitbox(0));
    const view = setup();
    await connect(view);
    act(() => void view.result.current.ask(() => new Promise(() => undefined)).catch(() => undefined));
    await act(async () => view.result.current.close());
    jest.useFakeTimers();
    await connecting(view);
    act(() => options(1).onPairingCode('ABCD'));
    act(() => {
      jest.advanceTimersByTime(EARLIER_REQUEST_AFTER_MS);
    });
    expect(view.result.current.connecting).toEqual({ pairingCode: 'ABCD' });
  });

  it('names the key of the wallet the device holds, and closes a device that holds none', async () => {
    const [member, stranger] = [bitbox(0), bitbox(3)];
    mockOpen.mockResolvedValueOnce(member).mockResolvedValueOnce(stranger);
    const view = setup();
    await connect(view);
    await act(async () => {
      expect(await view.result.current.member(THREE_DEVICES)).toEqual(member.key());
    });
    await act(async () => view.result.current.close());
    await connect(view);
    await act(async () => {
      await expect(view.result.current.member(THREE_DEVICES)).rejects.toMatchObject({
        code: 'multisig-signer-unknown',
      });
    });
    expect(mockClose).toHaveBeenLastCalledWith(stranger);
    expect(view.result.current.connected).toBe(false);
  });

  it('ends a connect on its way at the transport with the close, the next connect and the end of the page', async () => {
    const signal = (call: number) => options(call).signal;
    const view = setup();
    await connecting(view);
    expect(signal(0).aborted).toBe(false);
    await act(async () => view.result.current.close());
    expect(signal(0).aborted).toBe(true);
    await connecting(view);
    await connecting(view);
    expect([signal(1).aborted, signal(2).aborted]).toEqual([true, false]);
    view.unmount();
    expect(signal(2).aborted).toBe(true);
  });

  it('is closed with the view that uses it, whatever the page shows next', async () => {
    const device = bitbox(0);
    mockOpen.mockResolvedValue(device);
    const view = setup();
    const user = renderHook(() => useViewDevice(view.result.current));
    await connect(view);
    user.rerender();
    expect(mockClose).not.toHaveBeenCalled();
    act(() => user.unmount());
    expect(mockClose.mock.calls).toEqual([[device]]);
    expect(view.result.current.connected).toBe(false);
  });

  it('closes the device when the page is left', async () => {
    const device = bitbox(0);
    mockOpen.mockResolvedValue(device);
    const view = setup();
    await connect(view);
    view.unmount();
    expect(mockClose.mock.calls).toEqual([[device]]);
  });
});

describe('one action of the visitor on it', () => {
  const setupRun = () => renderHook(() => useMultisigRun('mainnet'));

  it('is busy while it runs and shows why it failed until the next one', async () => {
    const view = setupRun();
    let fail!: (error: unknown) => void;
    act(() => void view.result.current.run(() => new Promise((_, reject) => (fail = reject))));
    expect(view.result.current).toMatchObject({ busy: true, alert: undefined });
    await act(async () => fail(coded('multisig-signer-unknown')));
    expect(view.result.current).toMatchObject({ busy: false, alert: PASSKEY_ERROR_NOT_IN_WALLET });
    await act(async () => view.result.current.run(async (check) => check()));
    expect(view.result.current).toMatchObject({ busy: false, alert: undefined });
  });

  it('shows nothing of a request that was given up', async () => {
    const view = setupRun();
    await act(async () => view.result.current.run(() => Promise.reject(new GivenUpError())));
    expect(view.result.current).toMatchObject({ busy: false, alert: undefined });
  });

  it('is over with its end: neither busy nor failed, and what it still answers is dropped', async () => {
    const view = setupRun();
    await act(async () => view.result.current.run(() => Promise.reject(coded('multisig-signer-unknown'))));
    expect(view.result.current.alert).toBe(PASSKEY_ERROR_NOT_IN_WALLET);
    act(() => view.result.current.end());
    expect(view.result.current).toMatchObject({ busy: false, alert: undefined });

    let fail!: (error: unknown) => void;
    act(() => void view.result.current.run(() => new Promise((_, reject) => (fail = reject))));
    act(() => view.result.current.end());
    expect(view.result.current.busy).toBe(false);
    await act(async () => fail(coded('multisig-signer-unknown')));
    expect(view.result.current).toMatchObject({ busy: false, alert: undefined });
  });

  it('goes no further once the view was left or another action started', async () => {
    const view = setupRun();
    let go!: () => void;
    const after = jest.fn();
    let running!: Promise<void>;
    act(() => {
      running = view.result.current.run(async (check) => {
        await new Promise<void>((resolve) => (go = resolve));
        check();
        after();
      });
    });
    await act(async () => view.result.current.run(async () => undefined));
    await act(async () => go());
    await running;
    expect(after).not.toHaveBeenCalled();
    expect(view.result.current).toMatchObject({ busy: false, alert: undefined });
  });
});
