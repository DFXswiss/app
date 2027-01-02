// How the places that show contacts read the list again (passkey-contacts-reading.ts): a reading an occasion announced
// is owed until one answers, and nothing of another session is taken.
const mockRequest = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  walletContactRequest: (...args: unknown[]) => mockRequest(...args),
}));

import { act, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { chooseContact, forgetChosenContact } from '../components/home/wallet/passkey-contact-choice';
import type { Contact, ContactBook } from '../components/home/wallet/passkey-contacts-api';
import {
  CONTACT_RETRY_MS,
  useContactReading,
  useShownContact,
} from '../components/home/wallet/passkey-contacts-reading';
import { publishLiveVersion } from '../components/home/wallet/passkey-live';

const TOKEN = 'wallet-token';
const ADDRESS = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const limits = { contacts: 200, addressesPerContact: 10, nameLength: 64 };
const book = (name?: string): ContactBook => ({
  contacts: name
    ? [
        {
          id: 'c1',
          name,
          version: `v-${name}`,
          addresses: [{ id: 'a1', address: ADDRESS } as Contact['addresses'][number]],
        },
      ]
    : [],
  limits,
});
const failure = (statusCode: number) => Object.assign(new Error(`status ${statusCode}`), { statusCode });
const ALL_DELAYS = CONTACT_RETRY_MS.reduce((sum, delay) => sum + delay, 0);

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const event = () => act(async () => publishLiveVersion());
const pass = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
const readings = () => mockRequest.mock.calls.length;

beforeEach(() => {
  jest.useFakeTimers();
  mockRequest.mockReset().mockResolvedValue(book('Anna'));
  forgetChosenContact();
});

afterEach(() => {
  jest.useRealTimers();
});

// The name beside the address of a payment: the place whose reading has no button to ask again.
describe('the name of the contact of a payment', () => {
  function Name({ token }: { token?: string }): JSX.Element {
    const contact = useShownContact(token);
    return <p data-testid="name">{contact ? `${contact.name} ${contact.address}` : 'none'}</p>;
  }
  const name = () => screen.getByTestId('name').textContent;

  async function shown() {
    chooseContact(TOKEN, { name: 'Anna', address: ADDRESS });
    const view = render(<Name token={TOKEN} />);
    await act(async () => undefined);
    expect(name()).toBe(`Anna ${ADDRESS}`);
    expect(readings()).toBe(0);
    return view;
  }

  it.each([0, 500, 503, 429, 408])(
    'is read again after the reading of an event failed with %s, without a further event',
    async (statusCode) => {
      await shown();
      // Another device renamed the contact. The one reading its event starts does not get through.
      mockRequest.mockRejectedValueOnce(failure(statusCode));
      mockRequest.mockResolvedValue(book('Annette'));
      await event();
      expect(readings()).toBe(1);
      expect(name()).toBe(`Anna ${ADDRESS}`);
      await pass(CONTACT_RETRY_MS[0] - 1);
      expect(readings()).toBe(1);
      await pass(1);
      expect(readings()).toBe(2);
      expect(name()).toBe(`Annette ${ADDRESS}`);
      // The reading answered: nothing is read any more, however long the page stays.
      await pass(10 * ALL_DELAYS);
      expect(readings()).toBe(2);
    },
  );

  it('repeats the owed reading once after each delay, then after the last one, until it answers', async () => {
    await shown();
    mockRequest.mockRejectedValue(failure(0));
    await event();
    for (const [position, delay] of CONTACT_RETRY_MS.entries()) {
      expect(readings()).toBe(position + 1);
      await pass(delay - 1);
      expect(readings()).toBe(position + 1);
      await pass(1);
    }
    expect(readings()).toBe(CONTACT_RETRY_MS.length + 1);
    // The list does not answer for longer than all the delays: the reading goes on, once per last delay, with no event.
    const last = CONTACT_RETRY_MS[CONTACT_RETRY_MS.length - 1];
    await pass(last - 1);
    expect(readings()).toBe(CONTACT_RETRY_MS.length + 1);
    await pass(1);
    expect(readings()).toBe(CONTACT_RETRY_MS.length + 2);
    for (let round = 0; round < 3; round++) await pass(last);
    expect(readings()).toBe(CONTACT_RETRY_MS.length + 5);
    expect(name()).toBe(`Anna ${ADDRESS}`);
    // The list answers again: the change the event announced shows, and nothing is read after it.
    mockRequest.mockResolvedValue(book('Annette'));
    await pass(last);
    expect(readings()).toBe(CONTACT_RETRY_MS.length + 6);
    expect(name()).toBe(`Annette ${ADDRESS}`);
    await pass(10 * ALL_DELAYS);
    expect(readings()).toBe(CONTACT_RETRY_MS.length + 6);
  });

  it('repeats nothing while the browser is offline', async () => {
    await shown();
    const onLine = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    mockRequest.mockRejectedValue(failure(0));
    await event();
    await pass(10 * ALL_DELAYS);
    expect(readings()).toBe(1);
    // Online again is an occasion (passkey-live.ts raises the version): the owed reading is made up.
    onLine.mockRestore();
    mockRequest.mockResolvedValue(book('Annette'));
    await event();
    expect(name()).toBe(`Annette ${ADDRESS}`);
  });

  it.each([400, 401, 403])('does not repeat a refusal that says the same the next time (%s)', async (statusCode) => {
    await shown();
    mockRequest.mockRejectedValueOnce(failure(statusCode));
    mockRequest.mockResolvedValue(book('Annette'));
    await event();
    await pass(10 * ALL_DELAYS);
    expect(readings()).toBe(1);
    expect(name()).toBe(`Anna ${ADDRESS}`);
    await event();
    expect(name()).toBe(`Annette ${ADDRESS}`);
  });

  it('shows the address alone once no contact has it, and reads nothing when the page is gone', async () => {
    const view = await shown();
    mockRequest.mockRejectedValueOnce(failure(0));
    mockRequest.mockResolvedValue(book());
    await event();
    await pass(CONTACT_RETRY_MS[0]);
    expect(name()).toBe('none');
    mockRequest.mockRejectedValue(failure(0));
    chooseContact(TOKEN, { name: 'Anna', address: ADDRESS });
    view.rerender(<Name token={TOKEN} />);
    await event();
    const before = readings();
    view.unmount();
    await pass(10 * ALL_DELAYS);
    expect(readings()).toBe(before);
  });
});

describe('the reading of a place', () => {
  type Reading = ReturnType<typeof useContactReading>;
  const take = jest.fn();
  const fail = jest.fn();
  let reading: Reading;

  function Place({ live }: { live?: string }): null {
    reading = useContactReading(live, take, fail);
    return null;
  }

  async function place(live?: string) {
    const view = render(<Place live={live} />);
    await act(async () => undefined);
    return { ...view, at: (next?: string) => act(async () => view.rerender(<Place live={next} />)) };
  }

  beforeEach(() => {
    take.mockReset();
    fail.mockReset();
  });

  it.each(['answers', 'fails'])('drops a reading of the session before that %s late', async (end) => {
    const { at } = await place('one');
    const late = deferred<ContactBook>();
    mockRequest.mockReturnValueOnce(late.promise);
    await act(async () => void reading.read('one'));
    await at('two');
    await act(async () => (end === 'answers' ? late.resolve(book('Anna')) : late.reject(failure(0))));
    expect(take).not.toHaveBeenCalled();
    expect(fail).not.toHaveBeenCalled();
    // Nothing of the session before is read again either.
    await pass(10 * ALL_DELAYS);
    expect(mockRequest.mock.calls.map(([token]) => token)).toEqual(['one']);
  });

  it('forgets what an event announced for the session before', async () => {
    const { at } = await place('one');
    mockRequest.mockRejectedValueOnce(failure(0));
    await event();
    expect(fail).toHaveBeenCalledTimes(1);
    await at('two');
    await pass(10 * ALL_DELAYS);
    expect(readings()).toBe(1);
  });

  it('keeps the reading the place began for the new session', async () => {
    const view = render(<Place live="one" />);
    await act(async () => undefined);
    const first = deferred<ContactBook>();
    mockRequest.mockReturnValueOnce(first.promise);
    await act(async () => {
      void reading.read('two');
      view.rerender(<Place live="two" />);
    });
    await act(async () => first.resolve(book('Anna')));
    expect(take).toHaveBeenCalledWith(book('Anna'));
  });

  it('reads nothing during a pause and makes the announced reading up after it', async () => {
    const { at } = await place('one');
    await at(undefined);
    await event();
    expect(readings()).toBe(0);
    await at('one');
    expect(readings()).toBe(1);
    expect(take).toHaveBeenCalledTimes(1);
    // Made up once: the next pause without an event reads nothing.
    await at(undefined);
    await at('one');
    expect(readings()).toBe(1);
  });

  it('does not read twice when the place reads itself on the way back from a pause', async () => {
    const view = render(<Place live="one" />);
    await act(async () => undefined);
    await act(async () => view.rerender(<Place />));
    await event();
    await act(async () => {
      void reading.read('one');
      view.rerender(<Place live="one" />);
    });
    expect(readings()).toBe(1);
    expect(take).toHaveBeenCalledTimes(1);
  });

  it('owes nothing for an event before it showed anything', async () => {
    const { at } = await place(undefined);
    await event();
    await at('one');
    await pass(10 * ALL_DELAYS);
    expect(readings()).toBe(0);
  });

  it('waits with a repetition that falls into a pause until the place is back', async () => {
    const { at } = await place('one');
    mockRequest.mockRejectedValueOnce(failure(0));
    await event();
    await at(undefined);
    await pass(CONTACT_RETRY_MS[0]);
    expect(readings()).toBe(1);
    await at('one');
    expect(readings()).toBe(2);
    expect(take).toHaveBeenCalledTimes(1);
  });

  it('leaves a repetition that waits alone when the place comes back before it', async () => {
    const { at } = await place('one');
    mockRequest.mockRejectedValueOnce(failure(0));
    await event();
    await at(undefined);
    await at('one');
    expect(readings()).toBe(1);
    await pass(CONTACT_RETRY_MS[0]);
    expect(readings()).toBe(2);
  });

  it('still owes a reading of an event that the place dropped', async () => {
    await place('one');
    const dropped = deferred<ContactBook>();
    mockRequest.mockReturnValueOnce(dropped.promise);
    await event();
    let isNewest: () => boolean = () => false;
    act(() => {
      isNewest = reading.begin();
    });
    expect(isNewest()).toBe(true);
    await act(async () => dropped.resolve(book('Old')));
    expect(take).not.toHaveBeenCalled();
    await pass(CONTACT_RETRY_MS[0]);
    expect(isNewest()).toBe(false);
    expect(readings()).toBe(2);
    expect(take).toHaveBeenCalledWith(book('Anna'));
  });

  // The offer of "Save as contact" ends the reading of its place when it leaves, which React runs after the end of the
  // place itself: the owed reading must not start a wait then that nothing ends.
  it('reads nothing after it was left, also when a part of it ends the owed reading while leaving', async () => {
    function Part({ end }: { end: () => void }): null {
      useEffect(() => end, []);
      return null;
    }
    function Holder(): JSX.Element {
      const { begin } = useContactReading('one', take, fail);
      return <Part end={() => void begin()} />;
    }
    const view = render(<Holder />);
    await act(async () => undefined);
    // A refusal that is not repeated: the reading of the event stays owed, and no wait runs.
    mockRequest.mockRejectedValueOnce(failure(400));
    await event();
    expect(readings()).toBe(1);
    view.unmount();
    await pass(10 * ALL_DELAYS);
    expect(readings()).toBe(1);
  });

  it('repeats nothing for a reading no occasion announced', async () => {
    await place('one');
    mockRequest.mockRejectedValueOnce(failure(0));
    await act(async () => void reading.read('one'));
    expect(fail).toHaveBeenCalledTimes(1);
    act(() => void reading.begin());
    await pass(10 * ALL_DELAYS);
    expect(readings()).toBe(1);
  });
});
