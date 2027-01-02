// The contact book of the wallet (passkey-contacts.tsx) on its page, and "Save as contact" (passkey-contact-save.tsx),
// in both designs. The contact book needs no key, so nothing here knows what kind of account is open; the desk's cases
// (passkey-desk.test.tsx) run it for every kind.
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
  }),
}));
const mockRequest = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  walletContactRequest: (...args: unknown[]) => mockRequest(...args),
}));
let mockSpark: unknown;
jest.mock('../components/home/wallet/passkey-spark', () => ({ usePasskeySpark: () => mockSpark }));
// The wallet's one event stream: a case opens it and sends its events.
let mockSendEvent: (event: { event: string; data: string }) => void;
jest.mock('../util/wallet-event-stream', () => ({
  ...jest.requireActual('../util/wallet-event-stream'),
  openWalletEventStream: (_token: string, handlers: { onOpen: () => void; onEvent: typeof mockSendEvent }) => {
    handlers.onOpen();
    mockSendEvent = handlers.onEvent;
    return new Promise(() => undefined);
  },
}));

import type { WalletDestination } from '@dfx.swiss/core';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import {
  PasskeyContactName,
  PasskeyContactSaving,
  PasskeySaveContact,
} from '../components/home/wallet/passkey-contact-save';
import PasskeySaveSparkContact from '../components/home/wallet/passkey-contact-spark';
import PasskeyContacts from '../components/home/wallet/passkey-contacts';
import type { Contact } from '../components/home/wallet/passkey-contacts-api';
import { CONTACT_RETRY_MS } from '../components/home/wallet/passkey-contacts-reading';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { LIVE_DEBOUNCE_MS, publishLiveVersion, startLiveUpdates } from '../components/home/wallet/passkey-live';
import { SheetPageContext } from '../components/home/wallet/passkey-sheet';
import PasskeyWalletPage from '../components/home/wallet/passkey-wallet-page';

const TOKEN = 'wallet-token';
const BTC = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const SPARK = 'spark1pgssyuuuhnrrdjswal5c3s3rafw9w3y5dd4cjy3duxlf7hjzkp0rqx6dj6mrhu';
type Row = Contact['addresses'][number];
const address = (text: string, more: Partial<Row> = {}): Row => ({
  id: `id-${text}`,
  address: text,
  kind: 'bitcoinAddress',
  family: 'bitcoin',
  network: 'Bitcoin',
  usable: true,
  created: '2026-12-30T10:00:00.000Z',
  ...more,
});
// The version wallet-api answers with a contact; a case that follows versions sets its own.
const V = 'v';
const ANNA: Contact = { id: 'c1', name: 'Anna', version: V, addresses: [address(BTC)] };
const BEN: Contact = {
  id: 'c2',
  name: 'Ben',
  version: V,
  addresses: [
    address('ben@dfx.swiss', { kind: 'lightningAddress', family: 'spark', network: 'Lightning' }),
    address('bcrt1qben', { usable: false, reason: 'otherNetwork' }),
    address(SPARK, { kind: 'sparkAddress', family: 'spark', network: 'Spark', usable: false, reason: 'unsupported' }),
    address('new-kind', { kind: 'somethingNew' }),
  ],
};
const CLOSED: Contact = {
  id: 'c3',
  name: 'Clara',
  version: V,
  addresses: [address('bcrt1qclara', { usable: false, reason: 'otherNetwork' })],
};
const NONE: Contact = { id: 'c4', name: 'Dora', version: V, addresses: [] };
const limits = { contacts: 200, addressesPerContact: 3, nameLength: 64 };

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const refusal = (code: string, more: object = {}) => Object.assign(new Error(code), { statusCode: 400, code, ...more });

// wallet-api with a list that a case sets; every change goes through `change`, which answers the contact with the fields
// that were sent and the others as they were, and every reading of the list through `read`.
let contacts: Contact[];
let read: () => Promise<unknown>;
const change = jest.fn();
interface Change {
  url: string;
  data?: { name?: string; addresses?: { address: string }[]; version?: string };
}
// Every contact wallet-api answers has a version: one a case built without gets V.
const versioned = (value: unknown): unknown =>
  typeof value === 'object' && value !== null && 'addresses' in value && !('version' in value)
    ? { ...value, version: V }
    : value;
const stamped = (answer: unknown): unknown => {
  const list = (answer as { contacts?: unknown } | null)?.contacts;
  return Array.isArray(list) ? { ...(answer as object), contacts: list.map(versioned) } : versioned(answer);
};
beforeEach(() => {
  contacts = [ANNA, BEN, CLOSED, NONE];
  mockSpark = undefined;
  const changed = new Map<string, Contact>();
  change.mockReset().mockImplementation(async ({ url, data }: Change) => {
    // A delete answers nothing.
    if (!data || url.endsWith('/delete-unchanged')) return undefined;
    const id = url.split('/')[2] ?? 'new';
    const before = changed.get(id) ?? contacts.find((contact) => contact.id === id);
    const contact = {
      id,
      name: data.name ?? before?.name,
      addresses: data.addresses?.map((item) => address(item.address)) ?? before?.addresses,
    } as Contact;
    changed.set(id, contact);
    return contact;
  });
  read = () => Promise.resolve({ contacts, limits });
  mockRequest.mockReset().mockImplementation((token: string, request: { method: string }) => {
    expect(token).toBe(TOKEN);
    return Promise.resolve(request.method === 'GET' ? read() : change(request)).then(stamped);
  });
});

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
const type = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const heading = () => screen.getByRole('heading', { level: 1 });

function design(glass: boolean, content: ReactNode): JSX.Element {
  return (
    <GlassDesignContext.Provider value={glass ? { current: new Set<string>() } : null}>
      {content}
    </GlassDesignContext.Provider>
  );
}

describe.each([
  ['the glass design', true],
  ['the design without glass', false],
])('the contact book in %s', (_design, glass) => {
  async function open(props: Partial<Parameters<typeof PasskeyContacts>[0]> = {}) {
    const onChoose = jest.fn();
    const onClose = jest.fn();
    const at = (more: typeof props) =>
      design(
        glass,
        <PasskeyWalletPage title="Contacts" onBack={onClose}>
          <SheetPageContext.Provider value>
            <PasskeyContacts token={TOKEN} onChoose={onChoose} {...more} />
          </SheetPageContext.Provider>
        </PasskeyWalletPage>,
      );
    const view = render(at(props));
    await act(async () => undefined);
    return { ...view, at, onChoose, onClose };
  }
  const readings = () => mockRequest.mock.calls.filter(([, request]) => request.method === 'GET').length;

  it('lists the contacts in the order of wallet-api and leaves by Back', async () => {
    const { onClose } = await open();
    const rows = within(screen.getByRole('list', { name: 'Contacts' })).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/^Annabc1q/),
      'Ben4 addresses',
      expect.stringContaining('Belongs to a network that is not in use now.'),
      'Dora',
    ]);
    // The one address of a contact stands there whole, not shortened: the name alone does not say who is paid.
    expect(rows[0].textContent).toBe(`Anna${BTC}`);
    expect(rows[2]).toHaveTextContent('Clarabcrt1qclara');
    expect(heading()).toHaveTextContent('Contacts');
    expect(heading()).toHaveFocus();
    await press('Back');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('chooses the only address of a contact at once, by one press', async () => {
    const { onChoose } = await open();
    await press(/^Anna/);
    expect(onChoose).toHaveBeenCalledWith({ name: 'Anna', address: BTC });
  });

  it('asks which of several addresses and says in words why one cannot be paid', async () => {
    const { onChoose } = await open();
    await press(/^Ben/);
    expect(heading()).toHaveTextContent('Choose an address');
    expect(heading()).toHaveFocus();
    const rows = within(screen.getByRole('list', { name: 'Addresses' })).getAllByRole('button');
    expect(rows.map((row) => [row.textContent, (row as HTMLButtonElement).disabled])).toEqual([
      ['Lightning addressben@dfx.swiss', false],
      ['Bitcoin addressbcrt1qbenBelongs to a network that is not in use now.', true],
      [`Spark address${SPARK}Cannot be paid from this wallet at the moment.`, true],
      ['new-kind', false],
    ]);
    await act(async () => void fireEvent.click(rows[1]));
    expect(onChoose).not.toHaveBeenCalled();
    await act(async () => void fireEvent.click(rows[0]));
    expect(onChoose).toHaveBeenCalledWith({ name: 'Ben', address: 'ben@dfx.swiss' });
    await press('Edit contact');
    expect(heading()).toHaveTextContent('Edit contact');
    await press('Back');
    expect(heading()).toHaveTextContent('Contacts');
  });

  it('shows the only address of a contact with its reason instead of choosing it', async () => {
    const { onChoose } = await open();
    await press(/^Clara/);
    expect(button(/^Bitcoin address/)).toBeDisabled();
    expect(onChoose).not.toHaveBeenCalled();
    await press('Back');
    await press(/^Dora/);
    expect(heading()).toHaveTextContent('Choose an address');
  });

  it('chooses nothing while the wallet cannot send', async () => {
    await open({ onChoose: undefined });
    await press(/^Anna/);
    expect(button(/^Bitcoin address/)).toBeDisabled();
  });

  it('searches names and addresses in the page, announces the count and says when there is none', async () => {
    await open();
    const status = screen.getAllByRole('status')[0];
    expect(status).toBeEmptyDOMElement();
    type('Search contacts', ' BEN@ ');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(status).toHaveTextContent('Contacts found: 1');
    type('Search contacts', 'a');
    expect(status).toHaveTextContent('Contacts found: 4');
    type('Search contacts', 'zzz');
    expect(screen.getByText('No contact found')).toHaveAttribute('role', 'status');
    expect(screen.queryByRole('list')).toBeNull();
    // Searching asks wallet-api nothing.
    expect(mockRequest).toHaveBeenCalledTimes(1);
  });

  it('invites to add the first contact, and creates it', async () => {
    contacts = [];
    await open();
    expect(screen.getByTestId('passkey-contacts-empty')).toHaveTextContent('No contacts yet');
    expect(screen.queryByRole('searchbox')).toBeNull();
    await press('Add contact');
    expect(heading()).toHaveTextContent('Add contact');
    expect(button('Save')).toBeDisabled();
    // How long a name may be is wallet-api's answer: the field cuts nothing off.
    expect(screen.getByLabelText('Name')).not.toHaveAttribute('maxlength');
    type('Name', 'Anna');
    expect(button('Save')).toBeDisabled();
    type('Address', `  ${BTC} `);
    const answer = deferred<unknown>();
    change.mockReturnValueOnce(answer.promise);
    await press('Save');
    expect(button('Saving…')).toBeDisabled();
    expect(button('Back')).toBeDisabled();
    contacts = [ANNA];
    await act(async () => answer.resolve(ANNA));
    expect(change).toHaveBeenCalledWith({
      url: 'wallet/contacts',
      method: 'POST',
      data: { name: 'Anna', addresses: [{ address: BTC }] },
    });
    expect(screen.getByText('Contact saved.')).toHaveAttribute('role', 'status');
    expect(button(/^Anna/)).toBeVisible();
    // The next search takes the result away.
    type('Search contacts', 'a');
    expect(screen.queryByText('Contact saved.')).toBeNull();
  });

  it('changes a contact: adds up to the limit, removes an address, sends the whole list and no name', async () => {
    await open();
    await press('Edit Anna');
    expect(screen.getByLabelText('Name')).toHaveValue('Anna');
    expect(screen.queryByRole('button', { name: /^Remove address/ })).toBeNull();
    await press('Add another address');
    expect(screen.getByLabelText('Address 2')).toHaveFocus();
    type('Address 2', 'ben@dfx.swiss');
    await press('Add another address');
    expect(screen.queryByRole('button', { name: 'Add another address' })).toBeNull();
    type('Address 3', 'third');
    await press('Remove address 1');
    expect(screen.getAllByRole('textbox')).toHaveLength(3);
    type('Address 2', ' ');
    await press('Save');
    // An empty field is no address.
    expect(change).toHaveBeenCalledWith({
      url: 'wallet/contacts/c1',
      method: 'POST',
      data: { addresses: [{ address: 'ben@dfx.swiss' }], version: V },
    });
  });

  it('sends nothing when nothing was changed, also after a change was taken back', async () => {
    await open();
    await press('Edit Anna');
    type('Name', 'Anne');
    type('Name', 'Anna');
    type('Address', 'bc1qnew');
    type('Address', BTC);
    await press('Save');
    expect(heading()).toHaveTextContent('Contacts');
    expect(screen.getByText('Contact saved.')).toBeVisible();
    expect(change).not.toHaveBeenCalled();
  });

  // A contact is saved, and the reading after it answers only while the form of Ben is open: Ben has a newer state there.
  describe('when the list shows a newer state of the contact in the open form', () => {
    const OLD = 'bc1qold';
    const NEWER = 'bc1qnewer';
    const ben = (name: string, ...addresses: string[]): Contact => ({
      id: 'c2',
      name,
      addresses: addresses.map((text) => address(text)),
    });
    async function editBen(now: Contact, typing: () => void = () => undefined) {
      contacts = [ANNA, ben('Ben', OLD)];
      const { onChoose } = await open();
      const reading = deferred<unknown>();
      read = () => reading.promise;
      await press('Edit Anna');
      type('Name', 'Anne');
      await press('Save');
      await press('Edit Ben');
      expect(screen.getByLabelText('Address')).toHaveValue(OLD);
      typing();
      contacts = [{ ...ANNA, name: 'Anne' }, now];
      await act(async () => reading.resolve({ contacts, limits }));
      change.mockClear();
      // What the page lists after the save is wallet-api's answer to it alone.
      read = () => new Promise(() => undefined);
      return onChoose;
    }
    const overtaken = () => screen.queryByTestId('passkey-contact-overtaken');
    // Array.from: `mock.calls` and what its map answers are arrays of Jest's own realm, which toStrictEqual refuses.
    const sent = () => Array.from(change.mock.calls, ([request]) => [request.url, request.data]);

    it.each(['before', 'after'])(
      'keeps the newer address when only the name is changed %s it arrives',
      async (when) => {
        const rename = () => type('Name', 'Benno');
        const onChoose = await editBen(ben('Ben', NEWER), when === 'before' ? rename : undefined);
        if (when === 'after') rename();
        expect(screen.getByLabelText('Name')).toHaveValue('Benno');
        expect(screen.getByLabelText('Address')).toHaveValue(NEWER);
        expect(overtaken()).toBeNull();
        await press('Save');
        expect(sent()).toStrictEqual([['wallet/contacts/c2', { name: 'Benno', version: V }]]);
        read = () => Promise.resolve({ contacts: [ben('Benno', NEWER)], limits });
        await press(/^Benno/);
        expect(onChoose.mock.calls).toEqual([[{ name: 'Benno', address: NEWER }]]);
      },
    );

    it('keeps a changed address, says what is saved now and replaces it only by the save', async () => {
      await editBen(ben('Ben', NEWER), () => type('Address', 'bc1qmine'));
      expect(screen.getByLabelText('Address')).toHaveValue('bc1qmine');
      const notice = overtaken();
      expect(notice).toHaveAttribute('role', 'alert');
      expect(notice).toHaveTextContent('This contact was changed in the meantime.');
      expect(within(notice as HTMLElement).getByText(NEWER)).toBeVisible();
      expect(notice).not.toHaveTextContent('Ben');
      expect(change).not.toHaveBeenCalled();
      await press('Save');
      expect(sent()).toStrictEqual([['wallet/contacts/c2', { addresses: [{ address: 'bc1qmine' }], version: V }]]);
    });

    it('sends no address once the user takes the one that is saved now', async () => {
      await editBen(ben('Ben', NEWER), () => type('Address', 'bc1qmine'));
      type('Address', NEWER);
      expect(overtaken()).toBeNull();
      type('Name', 'Benno');
      await press('Save');
      expect(sent()).toStrictEqual([['wallet/contacts/c2', { name: 'Benno', version: V }]]);
    });

    it('keeps a changed name, says the one that is saved now and shows every newer address', async () => {
      await editBen(ben('Benjamin', NEWER, 'bc1qmore'), () => type('Name', 'Benno'));
      expect(screen.getByLabelText('Name')).toHaveValue('Benno');
      expect(screen.getByLabelText('Address 1')).toHaveValue(NEWER);
      expect(screen.getByLabelText('Address 2')).toHaveValue('bc1qmore');
      expect(overtaken()).toHaveTextContent('Benjamin');
      expect(overtaken()).not.toHaveTextContent(NEWER);
      await press('Save');
      expect(sent()).toStrictEqual([['wallet/contacts/c2', { name: 'Benno', version: V }]]);
    });

    it('shows a newer name where the user changed the address alone, and does not send it', async () => {
      await editBen(ben('Benjamin', OLD), () => type('Address', 'bc1qmine'));
      expect(screen.getByLabelText('Name')).toHaveValue('Benjamin');
      expect(overtaken()).toBeNull();
      await press('Save');
      expect(sent()).toStrictEqual([['wallet/contacts/c2', { addresses: [{ address: 'bc1qmine' }], version: V }]]);
    });

    it('asks to delete the contact by its newest name', async () => {
      await editBen(ben('Benjamin', NEWER));
      await press('Delete contact');
      expect(screen.getByText('Delete Benjamin?')).toBeVisible();
      await press('Cancel');
      expect(screen.getByLabelText('Address')).toHaveValue(NEWER);
    });
  });

  // wallet-api answers a version with each contact and makes a change only while the contact still has the version the
  // change names (409 ContactChanged): the later of two devices that start from one state overwrites nothing.
  describe('when another device saved a change of the contact that has not arrived here', () => {
    const MINE = 'bc1qmine';
    const THEIRS = 'bc1qtheirs';
    const START: Contact = { ...ANNA, version: 'v0' };
    const SAVED: Contact = { ...ANNA, version: 'v1', addresses: [address(BTC), address(THEIRS)] };
    const CONFLICT = 'This contact was changed on another device. Nothing was saved. Check it and save again.';
    const changedElsewhere = () => refusal('ContactChanged', { statusCode: 409 });
    const lost = () => Object.assign(new Error('Network error: x'), { statusCode: 0 });
    const sent = () => Array.from(change.mock.calls, ([request]) => request.data);
    const overtaken = () => screen.queryByTestId('passkey-contact-overtaken');
    const list = (...texts: string[]) => texts.map((text) => ({ address: text }));

    // Both devices read the contact with its one address. This one adds an address and saves after the other did.
    async function addMine() {
      contacts = [START];
      const view = await open();
      await press('Edit Anna');
      await press('Add another address');
      type('Address 2', MINE);
      change.mockRejectedValueOnce(changedElsewhere());
      contacts = [SAVED];
      await press('Save');
      return view;
    }

    it('saves nothing over it, keeps the entry and names what a save would replace', async () => {
      await addMine();
      // The save named the version it was made from, and wallet-api refused it.
      expect(sent()).toStrictEqual([{ addresses: list(BTC, MINE), version: 'v0' }]);
      expect(heading()).toHaveTextContent('Edit contact');
      expect(screen.getByText(CONFLICT).parentElement).toHaveAttribute('role', 'alert');
      expect(screen.queryByText('Contact saved.')).toBeNull();
      // The entry is as the user typed it.
      expect(screen.getByLabelText('Name')).toHaveValue('Anna');
      expect(screen.getByLabelText('Address 1')).toHaveValue(BTC);
      expect(screen.getByLabelText('Address 2')).toHaveValue(MINE);
      // The list was read at once, without an event: the form shows the address of the other device.
      expect(readings()).toBe(2);
      expect(within(overtaken() as HTMLElement).getByText(THEIRS)).toBeVisible();
    });

    it('lets the user take the other change in and saves from the state that is saved now', async () => {
      await addMine();
      await press('Add another address');
      type('Address 3', THEIRS);
      await press('Save');
      expect(sent()[1]).toStrictEqual({ addresses: list(BTC, MINE, THEIRS), version: 'v1' });
      expect(screen.getByText('Contact saved.')).toBeVisible();
    });

    it('replaces the other change only by a second save the user decides on', async () => {
      await addMine();
      await press('Save');
      expect(sent()[1]).toStrictEqual({ addresses: list(BTC, MINE), version: 'v1' });
      expect(screen.getByText('Contact saved.')).toBeVisible();
    });

    it('shows the other change in a field the user left alone and sends only the own field again', async () => {
      contacts = [START];
      await open();
      await press('Edit Anna');
      type('Name', 'Anne');
      change.mockRejectedValueOnce(changedElsewhere());
      contacts = [SAVED];
      await press('Save');
      expect(screen.getByText(CONFLICT)).toBeVisible();
      expect(screen.getByLabelText('Name')).toHaveValue('Anne');
      expect(screen.getByLabelText('Address 2')).toHaveValue(THEIRS);
      expect(overtaken()).toBeNull();
      await press('Save');
      expect(sent()).toStrictEqual([
        { name: 'Anne', version: 'v0' },
        { name: 'Anne', version: 'v1' },
      ]);
    });

    it('ends the form when the contact is gone by then', async () => {
      contacts = [START];
      await open();
      await press('Edit Anna');
      type('Name', 'Anne');
      change.mockRejectedValueOnce(changedElsewhere());
      contacts = [BEN];
      await press('Save');
      expect(heading()).toHaveTextContent('Contacts');
      expect(screen.getByRole('alert')).toHaveTextContent('This contact no longer exists.');
    });

    it('keeps the entry when the list cannot be read after the refusal, and reads it on the way back', async () => {
      contacts = [START];
      await open();
      await press('Edit Anna');
      type('Name', 'Anne');
      change.mockRejectedValueOnce(changedElsewhere());
      read = () => Promise.reject(refusal('ContactsRateLimited', { statusCode: 429 }));
      await press('Save');
      expect(screen.getByText(CONFLICT)).toBeVisible();
      expect(screen.getByLabelText('Name')).toHaveValue('Anne');
      expect(readings()).toBe(2);
      read = () => Promise.resolve({ contacts: [SAVED], limits });
      await press('Back');
      expect(readings()).toBe(3);
      expect(button(/^Anna/)).toHaveTextContent('2 addresses');
    });

    it('repeats a save whose answer was lost with the same version', async () => {
      contacts = [START];
      await open();
      await press('Edit Anna');
      type('Name', 'Anne');
      change.mockRejectedValueOnce(lost());
      await press('Save');
      expect(screen.getByRole('alert')).toBeVisible();
      // wallet-api answers the repeated request with the contact when the first one arrived.
      await press('Save');
      expect(sent()).toStrictEqual([
        { name: 'Anne', version: 'v0' },
        { name: 'Anne', version: 'v0' },
      ]);
      expect(screen.getByText('Contact saved.')).toBeVisible();
    });

    it('keeps the entry when the repeated save finds the contact changed by another device', async () => {
      contacts = [START];
      await open();
      await press('Edit Anna');
      type('Address', MINE);
      change.mockRejectedValueOnce(lost());
      await press('Save');
      change.mockRejectedValueOnce(changedElsewhere());
      contacts = [SAVED];
      await press('Save');
      expect(screen.getByText(CONFLICT)).toBeVisible();
      expect(screen.getByLabelText('Address')).toHaveValue(MINE);
      expect(within(overtaken() as HTMLElement).getByText(THEIRS)).toBeVisible();
      expect(screen.queryByText('Contact saved.')).toBeNull();
    });

    // An instance of wallet-api without versions refuses the unknown field (a rolling deployment or a rollback).
    it('saves nothing when the instance that answers knows no version, and sends no change without one', async () => {
      contacts = [START];
      await open();
      await press('Edit Anna');
      type('Name', 'Anne');
      change.mockRejectedValueOnce(refusal('BadRequest'));
      await press('Save');
      expect(sent()).toStrictEqual([{ name: 'Anne', version: 'v0' }]);
      expect(heading()).toHaveTextContent('Edit contact');
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Your contacts cannot be changed at the moment. Please try again later.',
      );
      expect(screen.getByLabelText('Name')).toHaveValue('Anne');
      expect(screen.queryByText('Contact saved.')).toBeNull();
      // The next attempt names the version again.
      await press('Save');
      expect(sent()[1]).toStrictEqual({ name: 'Anne', version: 'v0' });
      expect(change.mock.calls.every(([request]) => request.data.version === 'v0')).toBe(true);
    });

    // A delete names the version of the contact the question showed, as a change does.
    describe('and this device deletes the contact', () => {
      const NOT_DELETED = 'This contact was changed on another device. It was not deleted. Check it and delete again.';
      const deletes = () =>
        Array.from(
          change.mock.calls.filter(([request]) => request.url.endsWith('/delete-unchanged')),
          ([request]) => request.data,
        );
      // The unconditional delete of wallet-api is never asked for.
      afterEach(() => {
        expect(change.mock.calls.filter(([request]) => request.url.endsWith('/delete'))).toEqual([]);
      });
      const asked = () =>
        within(screen.getByRole('list', { name: 'Addresses' }))
          .getAllByRole('listitem')
          .map((row) => row.textContent);

      // Both devices read the contact with its one address. The other adds one; this one deletes what it sees.
      async function deleteMine() {
        contacts = [START];
        const view = await open();
        await press('Edit Anna');
        await press('Delete contact');
        expect(asked()).toEqual([BTC]);
        change.mockRejectedValueOnce(changedElsewhere());
        contacts = [SAVED];
        await press('Delete');
        return view;
      }

      it('deletes nothing, says so and asks again with the addresses that are saved now', async () => {
        await deleteMine();
        // The delete named the version of the contact the question showed, and wallet-api refused it.
        expect(deletes()).toStrictEqual([{ version: 'v0' }]);
        expect(heading()).toHaveTextContent('Delete contact');
        expect(screen.getByRole('alert')).toHaveTextContent(NOT_DELETED);
        expect(screen.queryByText('Contact deleted.')).toBeNull();
        // The list was read at once, without an event: the question lists the address of the other device too.
        expect(readings()).toBe(2);
        expect(asked()).toEqual([BTC, THEIRS]);
        expect(button('Delete')).toBeEnabled();
      });

      it('deletes the contact by a second decision, with the version that is saved now', async () => {
        await deleteMine();
        change.mockResolvedValueOnce(undefined);
        contacts = [];
        await press('Delete');
        expect(deletes()).toStrictEqual([{ version: 'v0' }, { version: 'v1' }]);
        expect(screen.getByText('Contact deleted.')).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Edit Anna' })).toBeNull();
      });

      it('keeps the contact when the user cancels after the refusal', async () => {
        await deleteMine();
        await press('Cancel');
        expect(deletes()).toHaveLength(1);
        expect(button(/^Anna/)).toHaveTextContent('2 addresses');
      });

      it('ends the question when the contact is gone by then', async () => {
        contacts = [START];
        await open();
        await press('Edit Anna');
        await press('Delete contact');
        change.mockRejectedValueOnce(changedElsewhere());
        contacts = [BEN];
        await press('Delete');
        expect(heading()).toHaveTextContent('Contacts');
        expect(screen.getByRole('alert')).toHaveTextContent('This contact no longer exists.');
      });

      it('keeps the question when the list cannot be read after the refusal, and deletes nothing old', async () => {
        contacts = [START];
        await open();
        await press('Edit Anna');
        await press('Delete contact');
        change.mockRejectedValueOnce(changedElsewhere());
        read = () => Promise.reject(refusal('ContactsRateLimited', { statusCode: 429 }));
        await press('Delete');
        expect(screen.getByRole('alert')).toHaveTextContent(NOT_DELETED);
        expect(readings()).toBe(2);
        // A second press still names the old version, which wallet-api refuses again; the list is read again.
        change.mockRejectedValueOnce(changedElsewhere());
        read = () => Promise.resolve({ contacts: [SAVED], limits });
        await press('Delete');
        expect(deletes()).toStrictEqual([{ version: 'v0' }, { version: 'v0' }]);
        expect(readings()).toBe(3);
        expect(asked()).toEqual([BTC, THEIRS]);
        // The way back reads the list before it offers a contact.
        await press('Cancel');
        expect(readings()).toBe(4);
        expect(button(/^Anna/)).toHaveTextContent('2 addresses');
      });

      it('takes a delete that is repeated after a lost answer as done when the contact is gone', async () => {
        contacts = [START];
        await open();
        await press('Edit Anna');
        await press('Delete contact');
        change.mockRejectedValueOnce(lost());
        await press('Delete');
        expect(screen.getByRole('alert')).toBeVisible();
        change.mockRejectedValueOnce(refusal('ContactNotFound', { statusCode: 404 }));
        contacts = [];
        await press('Delete');
        expect(deletes()).toStrictEqual([{ version: 'v0' }, { version: 'v0' }]);
        expect(screen.getByText('Contact deleted.')).toBeVisible();
      });

      // An instance of wallet-api without the conditional delete has no such route (a rolling deployment or a rollback).
      it('deletes nothing when the instance that answers has no conditional delete, and asks for no other', async () => {
        contacts = [START];
        await open();
        await press('Edit Anna');
        await press('Delete contact');
        const noRoute = Object.assign(new Error('Cannot POST /v1/wallet/contacts/c1/delete-unchanged'), {
          statusCode: 404,
        });
        change.mockRejectedValueOnce(noRoute);
        await press('Delete');
        expect(Array.from(change.mock.calls, ([request]) => [request.url, request.data])).toStrictEqual([
          ['wallet/contacts/c1/delete-unchanged', { version: 'v0' }],
        ]);
        expect(heading()).toHaveTextContent('Delete contact');
        const alert = screen.getByRole('alert');
        expect(alert).toHaveTextContent('Your contacts cannot be changed at the moment. Please try again later.');
        expect(alert).not.toHaveTextContent('Cannot POST');
        expect(screen.queryByText('Contact deleted.')).toBeNull();
        // The contact is still there after the way back, which reads the list.
        await press('Cancel');
        expect(button(/^Anna/)).toBeVisible();
      });
    });
  });

  it('marks the field a refusal is about, names it and gives it the focus', async () => {
    await open();
    await press('Edit Anna');
    await press('Add another address');
    type('Address 2', 'nonsense');
    change.mockRejectedValueOnce(refusal('ContactAddressUnrecognized'));
    await press('Save');
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('This is not a Bitcoin, Spark or Lightning address.');
    const wrong = screen.getByLabelText('Address 2');
    expect(wrong).toBeInvalid();
    expect(wrong).toHaveAttribute('aria-describedby', alert.id);
    expect(wrong).toHaveFocus();
    expect(screen.getByLabelText('Address 1')).toBeValid();

    change.mockRejectedValueOnce(refusal('ContactNameInvalid'));
    await press('Save');
    expect(screen.getByRole('alert')).toHaveTextContent('This name is too long or not valid. Enter another name.');
    expect(screen.getByLabelText('Name')).toBeInvalid();
    expect(screen.getByLabelText('Name')).toHaveFocus();
    expect(screen.getByLabelText('Address 2')).toBeValid();

    change.mockRejectedValueOnce(refusal('ContactsRateLimited', { statusCode: 429 }));
    await press('Save');
    expect(screen.getByRole('alert')).toHaveTextContent('Too many changes in a short time.');
    expect(screen.getByLabelText('Name')).toBeValid();
  });

  it('names the contact that has an address already and opens it', async () => {
    await open();
    await press('Add contact');
    type('Name', 'Someone');
    type('Address', BTC);
    change.mockRejectedValue(refusal('ContactAddressDuplicate', { statusCode: 409 }));
    await press('Save');
    expect(screen.getByRole('alert')).toHaveTextContent('This address is already saved in another contact.');
    expect(screen.getByLabelText('Address')).toBeInvalid();

    // The list cannot be read, then the contact is gone, then it opens.
    mockRequest.mockRejectedValueOnce(refusal('ContactsRateLimited', { statusCode: 429 }));
    await press('Open Anna');
    expect(screen.getByRole('alert')).toHaveTextContent('Too many changes in a short time.');
    await press('Save');
    contacts = [BEN];
    await press('Open Anna');
    expect(screen.getByRole('alert')).toHaveTextContent('This contact no longer exists.');
    contacts = [ANNA];
    await press('Save');
    // The contact opens as wallet-api answers it now, not as the list showed it before.
    contacts = [{ ...ANNA, name: 'Annette', addresses: [address('bc1qnow')] }];
    await press('Open Anna');
    expect(heading()).toHaveTextContent('Edit contact');
    expect(screen.getByLabelText('Name')).toHaveValue('Annette');
    expect(screen.getByLabelText('Address')).toHaveValue('bc1qnow');
    await press('Back');
    expect(button('Edit Annette')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Edit Anna' })).toBeNull();
  });

  it('names the contact of a duplicate as the list knows it now, and not at all once it is gone', async () => {
    await open();
    await press('Add contact');
    type('Name', 'Someone');
    type('Address', BTC);
    change.mockRejectedValue(refusal('ContactAddressDuplicate', { statusCode: 409 }));
    await press('Save');
    expect(button('Open Anna')).toBeVisible();

    // Another device renames the contact under the open form.
    contacts = [{ ...ANNA, name: 'Annette' }, BEN];
    await act(async () => publishLiveVersion());
    expect(button('Open Annette')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Open Anna' })).toBeNull();

    // And deletes it: the refusal holds no longer.
    contacts = [BEN];
    await act(async () => publishLiveVersion());
    expect(screen.queryByRole('button', { name: /^Open / })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('Address')).toBeValid();
    expect(screen.getByLabelText('Name')).toHaveValue('Someone');
  });

  it('names the contact that has the address of a duplicate now, and none once the address is free', async () => {
    await open();
    await press('Add contact');
    type('Name', 'Someone');
    type('Address', BTC);
    change.mockRejectedValue(refusal('ContactAddressDuplicate', { statusCode: 409 }));
    await press('Save');
    expect(button('Open Anna')).toBeVisible();

    // Another device moves the address to another contact: the one that had it still exists.
    const other = { ...ANNA, addresses: [address('bc1qother')] };
    contacts = [other, { ...BEN, addresses: [address(BTC)] }];
    await act(async () => publishLiveVersion());
    expect(button('Open Ben')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Open Anna' })).toBeNull();

    // And takes it out of that one too.
    contacts = [other, BEN];
    await act(async () => publishLiveVersion());
    expect(screen.queryByRole('button', { name: /^Open / })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('Address')).toBeValid();
  });

  it('names the contact of a duplicate as it is now when the list of the refusal answers after a newer one', async () => {
    await open();
    await press('Add contact');
    type('Name', 'Someone');
    type('Address', BTC);
    change.mockRejectedValue(refusal('ContactAddressDuplicate', { statusCode: 409 }));
    // The list the refusal reads for its contact answers late.
    const lookup = deferred<unknown>();
    const now = read;
    read = () => lookup.promise;
    await press('Save');
    // Meanwhile another device renames the contact, and the list of that event is here first.
    contacts = [{ ...ANNA, name: 'Annette' }, BEN];
    read = now;
    await act(async () => publishLiveVersion());
    await act(async () => lookup.resolve({ contacts: [ANNA, BEN], limits }));
    await act(async () => undefined);
    expect(button('Open Annette')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Open Anna' })).toBeNull();
  });

  it('never names a contact of a duplicate that a list already shown no longer has', async () => {
    await open();
    await press('Add contact');
    type('Name', 'Someone');
    type('Address', BTC);
    change.mockRejectedValue(refusal('ContactAddressDuplicate', { statusCode: 409 }));
    const lookup = deferred<unknown>();
    const now = read;
    read = () => lookup.promise;
    await press('Save');
    // Another device deletes the contact, and its list is shown before the list of the refusal answers.
    contacts = [BEN];
    read = now;
    await act(async () => publishLiveVersion());
    // No later reading can put it right: the next one would fail.
    read = () => Promise.reject(refusal('ContactsRateLimited', { statusCode: 429 }));
    await act(async () => lookup.resolve({ contacts: [ANNA, BEN], limits }));
    await act(async () => undefined);
    expect(screen.queryByRole('button', { name: /^Open / })).toBeNull();
    expect(screen.getByLabelText('Name')).toHaveValue('Someone');
  });

  it('does not open a contact of a duplicate that was deleted while it was read', async () => {
    await open();
    await press('Add contact');
    type('Name', 'Someone');
    type('Address', BTC);
    change.mockRejectedValue(refusal('ContactAddressDuplicate', { statusCode: 409 }));
    await press('Save');
    const late = deferred<unknown>();
    const now = read;
    read = () => late.promise;
    await press('Open Anna');
    // The deletion of another device is shown first, then the older list of Open answers.
    contacts = [BEN];
    read = now;
    await act(async () => publishLiveVersion());
    await act(async () => late.resolve({ contacts: [ANNA, BEN], limits }));
    await act(async () => undefined);
    expect(heading()).toHaveTextContent('Add contact');
    expect(screen.getByRole('alert')).toHaveTextContent('This contact no longer exists.');
    expect(screen.getByLabelText('Name')).toHaveValue('Someone');
  });

  it('reads the list until it answers after a save whose answer is older than a list shown already', async () => {
    jest.useFakeTimers();
    try {
      contacts = [BEN];
      await open();
      await press('Add contact');
      type('Name', 'Someone');
      type('Address', 'bc1qnew');
      const late = deferred<unknown>();
      change.mockReturnValueOnce(late.promise);
      await press('Save');
      // Another device deleted the new contact meanwhile, and the reading after the save fails in a passing way.
      read = () => Promise.reject(refusal('ContactsRateLimited', { statusCode: 429 }));
      await act(async () => late.resolve({ id: 'c9', name: 'Someone', addresses: [address('bc1qnew')] }));
      await act(async () => undefined);
      const known = readings();
      read = () => Promise.resolve({ contacts, limits });
      await act(async () => void jest.advanceTimersByTime(CONTACT_RETRY_MS[0]));
      await act(async () => undefined);
      expect(readings()).toBe(known + 1);
      expect(screen.queryByRole('button', { name: 'Edit Someone' })).toBeNull();
      expect(button('Edit Ben')).toBeVisible();
    } finally {
      jest.useRealTimers();
    }
  });

  // The reading of the list that follows every change.
  describe.each<[string, () => Promise<unknown>]>([
    ['is not answered yet', () => new Promise(() => undefined)],
    ['fails', () => Promise.reject(refusal('ContactsRateLimited', { statusCode: 429 }))],
  ])('while the reading after a change %s', (_state, reading) => {
    const names = () =>
      within(screen.getByRole('list', { name: 'Contacts' }))
        .getAllByRole('button', { name: /^Edit / })
        .map((item) => item.getAttribute('aria-label'));

    it('lists, offers and changes a contact with its new address only', async () => {
      const { onChoose } = await open();
      read = reading;
      await press('Edit Anna');
      type('Address', 'bc1qnew');
      await press('Save');
      expect(heading()).toHaveTextContent('Contacts');
      expect(names()).toEqual(['Edit Anna', 'Edit Ben', 'Edit Clara', 'Edit Dora']);
      type('Search contacts', BTC);
      expect(screen.getByText('No contact found')).toBeVisible();
      type('Search contacts', '');
      // It is paid only once the list was read.
      await press(/^Anna/);
      expect(onChoose).not.toHaveBeenCalled();
      const now = [{ ...ANNA, addresses: [address('bc1qnew')] }, BEN, CLOSED, NONE];
      read = () => Promise.resolve({ contacts: now, limits });
      await press(/^Anna/);
      expect(onChoose.mock.calls).toEqual([[{ name: 'Anna', address: 'bc1qnew' }]]);
      read = reading;

      await press('Edit Anna');
      expect(screen.getByLabelText('Address')).toHaveValue('bc1qnew');
      type('Name', 'Zora');
      await press('Save');
      expect(change).toHaveBeenLastCalledWith({
        url: 'wallet/contacts/c1',
        method: 'POST',
        data: { name: 'Zora', version: V },
      });
      expect(names()).toEqual(['Edit Ben', 'Edit Clara', 'Edit Dora', 'Edit Zora']);
    });

    it('lists and offers a created contact in the order of the list', async () => {
      const { onChoose } = await open();
      read = reading;
      await press('Add contact');
      type('Name', 'Carl');
      type('Address', 'bc1qcarl');
      await press('Save');
      expect(names()).toEqual(['Edit Anna', 'Edit Ben', 'Edit Carl', 'Edit Clara', 'Edit Dora']);
      const carl = { id: 'new', name: 'Carl', addresses: [address('bc1qcarl')] };
      read = () => Promise.resolve({ contacts: [ANNA, carl], limits });
      await press(/^Carl/);
      expect(onChoose).toHaveBeenCalledWith({ name: 'Carl', address: 'bc1qcarl' });
    });

    it('lists a deleted contact no more', async () => {
      await open();
      read = reading;
      await press('Edit Anna');
      await press('Delete contact');
      await press('Delete');
      expect(heading()).toHaveTextContent('Contacts');
      expect(names()).toEqual(['Edit Ben', 'Edit Clara', 'Edit Dora']);
      type('Search contacts', BTC);
      expect(screen.getByText('No contact found')).toBeVisible();
    });
  });

  it('goes on with the newest state of a contact that is read while a step of it is open', async () => {
    await open();
    const first = deferred<unknown>();
    read = () => first.promise;
    await press('Edit Anna');
    await press('Save');
    await press(/^Ben/);
    contacts = [{ ...BEN, addresses: [address('bc1qnow'), address('bc1qmore')] }];
    await act(async () => first.resolve({ contacts, limits }));
    const rows = within(screen.getByRole('list', { name: 'Addresses' })).getAllByRole('button');
    expect(rows.map((row) => row.textContent)).toEqual(['Bitcoin addressbc1qnow', 'Bitcoin addressbc1qmore']);
    await press('Edit contact');
    expect(screen.getByLabelText('Address 1')).toHaveValue('bc1qnow');

    // Without a contact the form to add one stays, whatever the list answers.
    const second = deferred<unknown>();
    read = () => second.promise;
    await press('Save');
    await press('Add contact');
    type('Name', 'Emil');
    await act(async () => second.resolve({ contacts: [], limits }));
    expect(heading()).toHaveTextContent('Add contact');
    expect(screen.getByLabelText('Name')).toHaveValue('Emil');
  });

  // Ben is deleted on another device while a step of Ben is open here and an earlier reading of the list is under way.
  describe.each(['Edit contact', 'Delete contact'])('when the contact of the open step "%s" is gone', (step) => {
    const GONE = 'This contact no longer exists.';
    const noBen = () => expect(screen.queryByRole('button', { name: /Ben/ })).toBeNull();
    async function openBen() {
      const { onChoose } = await open();
      const reading = deferred<unknown>();
      read = () => reading.promise;
      await press('Edit Anna');
      await press('Save');
      await press('Edit Ben');
      if (step === 'Delete contact') await press('Delete contact');
      expect(heading()).toHaveTextContent(step);
      return { onChoose, reading };
    }

    it.each<[string, () => Promise<unknown>]>([
      ['is not answered yet', () => new Promise(() => undefined)],
      ['fails', () => Promise.reject(refusal('ContactsRateLimited', { statusCode: 429 }))],
    ])('ends the step, says why and offers the contact no more while the next reading %s', async (_state, next) => {
      const { onChoose, reading } = await openBen();
      await act(async () => reading.resolve({ contacts: [ANNA], limits }));
      expect(heading()).toHaveTextContent('Contacts');
      expect(screen.getByRole('alert')).toHaveTextContent(GONE);
      // That reading followed the save of Anna, whose result would read as one of Ben.
      expect(screen.queryByText('Contact saved.')).toBeNull();
      expect(screen.queryByRole('button', { name: /^(Save|Delete)/ })).toBeNull();
      noBen();

      // A save without a change reads the list again and brings nothing back.
      read = next;
      await press('Edit Anna');
      await press('Save');
      expect(screen.queryByText(GONE)).toBeNull();
      expect(button('Edit Anna')).toBeVisible();
      noBen();
      expect(change).not.toHaveBeenCalled();
      expect(onChoose).not.toHaveBeenCalled();
    });

    it('keeps the step when that reading fails, and ends without the contact after the next one', async () => {
      const { reading } = await openBen();
      await act(async () => reading.reject(refusal('ContactsRateLimited', { statusCode: 429 })));
      expect(heading()).toHaveTextContent(step);
      if (step === 'Delete contact') await press('Cancel');
      read = () => Promise.resolve({ contacts: [ANNA], limits });
      await press('Save');
      expect(heading()).toHaveTextContent('Contacts');
      expect(button('Edit Anna')).toBeVisible();
      noBen();
      expect(change).not.toHaveBeenCalled();
    });
  });

  it('keeps the contact opened from a duplicate when an older reading does not know it yet', async () => {
    await open();
    const older = deferred<unknown>();
    read = () => older.promise;
    await press('Edit Anna');
    await press('Save');
    await press('Add contact');
    type('Name', 'Someone');
    type('Address', 'bc1qemil');
    change.mockRejectedValueOnce(refusal('ContactAddressDuplicate', { statusCode: 409 }));
    const emil = { id: 'c5', name: 'Emil', addresses: [address('bc1qemil')] };
    read = () => Promise.resolve({ contacts: [ANNA, emil], limits });
    await press('Save');
    await press('Open Emil');
    await act(async () => older.resolve({ contacts: [ANNA], limits }));
    expect(heading()).toHaveTextContent('Edit contact');
    expect(screen.getByLabelText('Name')).toHaveValue('Emil');
  });

  it.each(['answers the old list', 'fails'])('drops a reading that %s only after a second change', async (end) => {
    const { onChoose } = await open();
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    const newest = () => {
      expect(screen.queryByRole('alert')).toBeNull();
      expect(button('Edit Anna Two')).toBeVisible();
      expect(screen.queryByRole('button', { name: /^Edit Anna( One)?$/ })).toBeNull();
    };
    read = () => first.promise;
    await press('Edit Anna');
    type('Name', 'Anna One');
    type('Address', 'bc1qone');
    await press('Save');
    read = () => second.promise;
    await press('Edit Anna One');
    type('Name', 'Anna Two');
    type('Address', 'bc1qtwo');
    await press('Save');
    newest();
    const before = { ...ANNA, name: 'Anna One', addresses: [address('bc1qone')] };
    await act(async () =>
      end === 'fails'
        ? first.reject(refusal('ContactsRateLimited', { statusCode: 429 }))
        : first.resolve({ contacts: [before], limits }),
    );
    newest();
    await press(/^Anna Two/);
    expect(onChoose).not.toHaveBeenCalled();
    // The reading after the second change counts.
    const now = { ...ANNA, name: 'Anna Two', addresses: [address('bc1qtwo')] };
    await act(async () => second.resolve({ contacts: [now, BEN], limits }));
    expect(onChoose.mock.calls).toEqual([[{ name: 'Anna Two', address: 'bc1qtwo' }]]);
    newest();
    expect(screen.queryByRole('button', { name: 'Edit Dora' })).toBeNull();
  });

  it('offers the addresses of an open contact no more once the list shows that it is gone', async () => {
    const { onChoose } = await open();
    const reading = deferred<unknown>();
    read = () => reading.promise;
    await press('Edit Anna');
    await press('Save');
    await press(/^Ben/);
    expect(heading()).toHaveTextContent('Choose an address');
    await act(async () => reading.resolve({ contacts: [ANNA], limits }));
    expect(heading()).toHaveTextContent('Contacts');
    expect(screen.getByRole('alert')).toHaveTextContent('This contact no longer exists.');
    expect(screen.queryByRole('button', { name: /ben@dfx\.swiss/ })).toBeNull();
    expect(button('Edit Anna')).toBeVisible();
    expect(onChoose).not.toHaveBeenCalled();
  });

  // Each result the page announces, with the reading after it answered only after a newer change.
  describe.each(['answers', 'fails'])('when the reading after a change %s only after a newer change', (end) => {
    const save = async (name: string) => {
      await press(`Edit ${name}`);
      await press('Save');
    };
    const remove = async (name: string) => {
      await press(`Edit ${name}`);
      await press('Delete contact');
      await press('Delete');
    };
    it.each([
      ['Contact saved.', save, 'Contact deleted.', remove],
      ['Contact deleted.', remove, 'Contact saved.', save],
    ])('announces no more: %s', async (older, first, newer, second) => {
      await open();
      const readings = [deferred<unknown>(), deferred<unknown>()];
      const pending = [...readings];
      read = () => (pending.shift() as (typeof readings)[number]).promise;
      const settle = (reading: (typeof readings)[number]) =>
        act(async () =>
          end === 'fails'
            ? reading.reject(refusal('ContactsRateLimited', { statusCode: 429 }))
            : reading.resolve({ contacts: [CLOSED], limits }),
        );
      await first('Anna');
      await second('Ben');
      await settle(readings[0]);
      expect(screen.queryByText(older)).toBeNull();
      expect(screen.queryByText(newer)).toBeNull();
      await settle(readings[1]);
      expect(screen.queryByText(older)).toBeNull();
      expect(screen.getByText(newer)).toHaveAttribute('role', 'status');
    });

    it('announces no saved contact while a newer delete is under way', async () => {
      await open();
      const reading = deferred<unknown>();
      read = () => reading.promise;
      await save('Anna');
      const deleting = deferred<unknown>();
      change.mockReturnValueOnce(deleting.promise);
      await remove('Ben');
      await act(async () =>
        end === 'fails' ? reading.reject(new Error('late')) : reading.resolve({ contacts, limits }),
      );
      read = () => Promise.resolve({ contacts: [ANNA], limits });
      await act(async () => deleting.resolve(undefined));
      expect(screen.queryByText('Contact saved.')).toBeNull();
      expect(screen.getByText('Contact deleted.')).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Edit Ben' })).toBeNull();
    });
  });

  describe('after a change whose answer was lost', () => {
    const lost = () => Object.assign(new Error('Network error: x'), { statusCode: 0 });
    const nothingOffered = () => {
      expect(heading()).toHaveTextContent('Contacts');
      expect(screen.queryByRole('list')).toBeNull();
      expect(screen.queryByRole('button', { name: /^Edit / })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Add contact' })).toBeNull();
    };

    // What the user did, and the list as wallet-api has it after that.
    const NEW_ANNA: Contact = { ...ANNA, addresses: [address('bc1qnew')] };
    const EMIL: Contact = { id: 'c5', name: 'Emil', addresses: [address('bc1qemil')] };
    const cases: [string, () => Promise<void>, Contact[], RegExp, string][] = [
      [
        'change',
        async () => {
          await press('Edit Anna');
          type('Address', 'bc1qnew');
        },
        [NEW_ANNA, BEN],
        /^Anna/,
        'bc1qnew',
      ],
      [
        'create',
        async () => {
          await press('Add contact');
          type('Name', 'Emil');
          type('Address', 'bc1qemil');
        },
        [ANNA, BEN, EMIL],
        /^Emil/,
        'bc1qemil',
      ],
    ];

    it.each(cases)('reads the list again on Back from a %s', async (_change, fill, stored, name, paid) => {
      const { onChoose } = await open();
      await fill();
      change.mockRejectedValueOnce(lost());
      await press('Save');
      expect(screen.getByRole('alert')).toBeVisible();
      const answer = deferred<unknown>();
      read = () => answer.promise;
      await press('Back');
      nothingOffered();
      expect(screen.getByText('Loading…')).toHaveAttribute('role', 'status');
      await act(async () => answer.resolve({ contacts: stored, limits }));
      expect(readings()).toBe(2);
      await press(name);
      expect(onChoose.mock.calls).toEqual([[expect.objectContaining({ address: paid })]]);
      expect(readings()).toBe(3);
    });

    it.each(cases)('says when that reading fails after a %s', async (_change, fill, stored, name, paid) => {
      const { onChoose } = await open();
      await fill();
      change.mockRejectedValueOnce(lost());
      await press('Save');
      read = () => Promise.reject(refusal('ContactsRateLimited', { statusCode: 429 }));
      await press('Back');
      nothingOffered();
      expect(screen.getByRole('alert')).toHaveTextContent('Too many changes in a short time.');
      read = () => Promise.resolve({ contacts: stored, limits });
      await press('Try again');
      await press(name);
      expect(onChoose.mock.calls).toEqual([[expect.objectContaining({ address: paid })]]);
    });

    it('shows the list only as read again when another save follows', async () => {
      await open();
      await press('Add contact');
      type('Name', 'Emil');
      type('Address', 'bc1qemil');
      change.mockRejectedValueOnce(lost());
      await press('Save');
      type('Name', 'Fritz');
      type('Address', 'bc1qfritz');
      const answer = deferred<unknown>();
      read = () => answer.promise;
      await press('Save');
      nothingOffered();
      const fritz = { id: 'c6', name: 'Fritz', addresses: [address('bc1qfritz')] };
      await act(async () => answer.resolve({ contacts: [EMIL, fritz], limits }));
      expect(screen.getByText('Contact saved.')).toBeVisible();
      expect(button('Edit Emil')).toBeVisible();
      expect(button('Edit Fritz')).toBeVisible();
    });

    it.each(['Save', 'Delete'])('leads from the delete step to the list, not to an old form (%s)', async (step) => {
      await open();
      await press('Edit Anna');
      if (step === 'Save') {
        type('Name', 'Anne');
        change.mockRejectedValueOnce(lost());
        await press('Save');
      }
      await press('Delete contact');
      if (step === 'Delete') {
        change.mockRejectedValueOnce(lost());
        await press('Delete');
        expect(screen.getByRole('alert')).toBeVisible();
        // A refusal after it does not make the list known again.
        change.mockRejectedValueOnce(refusal('ContactsRateLimited', { statusCode: 429 }));
        await press('Delete');
      }
      contacts = [BEN];
      await press('Cancel');
      expect(heading()).toHaveTextContent('Contacts');
      expect(button('Edit Ben')).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Edit Anna' })).toBeNull();
    });

    // Refusals that speak of the list: wallet-api has another one than the page.
    it.each<[string, string, number]>([
      ['Save', 'ContactNotFound', 404],
      ['Save', 'ContactAddressDuplicate', 409],
      ['Save', 'InternalServerError', 500],
      ['Delete', 'InternalServerError', 500],
    ])('offers nothing after %s answers %s until the list is read again', async (step, code, statusCode) => {
      await open();
      await press('Edit Anna');
      if (step === 'Delete') await press('Delete contact');
      else type('Name', 'Anne');
      change.mockRejectedValueOnce(refusal(code, { statusCode }));
      await press(step);
      expect(screen.getByRole('alert')).toBeVisible();
      const answer = deferred<unknown>();
      read = () => answer.promise;
      await press('Back');
      nothingOffered();
      await act(async () => answer.reject(refusal('ContactsRateLimited', { statusCode: 429 })));
      nothingOffered();
      read = () => Promise.resolve({ contacts: [BEN], limits });
      await press('Try again');
      expect(button('Edit Ben')).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Edit Anna' })).toBeNull();
    });

    it.each(['is not answered yet', 'fails'])(
      'lists a contact that was gone before its delete no more while the reading %s',
      async (state) => {
        await open();
        await press('Edit Anna');
        await press('Delete contact');
        change.mockRejectedValueOnce(refusal('ContactNotFound', { statusCode: 404 }));
        read = () =>
          state === 'fails'
            ? Promise.reject(refusal('ContactsRateLimited', { statusCode: 429 }))
            : new Promise(() => undefined);
        await press('Delete');
        expect(heading()).toHaveTextContent('Contacts');
        expect(button('Edit Ben')).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Edit Anna' })).toBeNull();
      },
    );

    it('sends a field again after a lost answer, also when it reads as before, and still nothing else', async () => {
      await open();
      await press('Edit Anna');
      type('Address', 'bc1qnew');
      change.mockRejectedValueOnce(lost());
      await press('Save');
      type('Address', BTC);
      await press('Save');
      expect(Array.from(change.mock.calls, ([request]) => request.data)).toStrictEqual([
        { addresses: [{ address: 'bc1qnew' }], version: V },
        { addresses: [{ address: BTC }], version: V },
      ]);
    });

    it('reads nothing again on Back after a refusal of the entry', async () => {
      await open();
      await press('Edit Anna');
      type('Name', 'Anne');
      change.mockRejectedValueOnce(refusal('ContactNameInvalid'));
      await press('Save');
      await press('Back');
      expect(button('Edit Anna')).toBeVisible();
      expect(readings()).toBe(1);
    });
  });

  it.each(['false', 'true', 1, {}, null, undefined])(
    'takes an address as payable only when wallet-api says true, not %p',
    async (usable) => {
      const broken = (text: string) => address(text, { usable: usable as boolean });
      contacts = [
        { ...ANNA, addresses: [broken(BTC)] },
        { ...BEN, addresses: [broken('one'), address('two')] },
      ];
      const { onChoose } = await open();
      const reason = 'Cannot be paid from this wallet at the moment.';
      expect(button(/^Anna/)).toHaveTextContent(reason);
      await press(/^Anna/);
      expect(button(/^Bitcoin address/)).toBeDisabled();
      expect(button(/^Bitcoin address/)).toHaveTextContent(reason);
      await press('Back');
      await press(/^Ben/);
      const rows = within(screen.getByRole('list', { name: 'Addresses' })).getAllByRole('button');
      expect(rows.map((row) => (row as HTMLButtonElement).disabled)).toEqual([true, false]);
      expect(rows[1]).not.toHaveTextContent(reason);
      expect(onChoose).not.toHaveBeenCalled();
    },
  );

  it('takes the duplicate of a repeated save as saved when the answer of the first was lost', async () => {
    contacts = [];
    await open();
    await press('Add contact');
    type('Name', 'Anna');
    type('Address', BTC);
    change.mockRejectedValueOnce(Object.assign(new Error('Network error: x'), { statusCode: 0 }));
    await press('Save');
    expect(screen.getByRole('alert')).toBeVisible();
    contacts = [ANNA];
    change.mockRejectedValueOnce(refusal('ContactAddressDuplicate', { statusCode: 409 }));
    await press('Save');
    expect(screen.getByText('Contact saved.')).toBeVisible();
  });

  it('deletes only after the confirmation in the page', async () => {
    await open();
    await press('Edit Anna');
    await press('Delete contact');
    expect(heading()).toHaveTextContent('Delete contact');
    expect(screen.getByText('Delete Anna?')).toBeVisible();
    // The question shows every address of the contact in full, so the user sees which one goes.
    const shown = () =>
      within(screen.getByRole('list', { name: 'Addresses' }))
        .getAllByRole('listitem')
        .map((item) => item.textContent);
    expect(shown()).toEqual([BTC]);
    await press('Cancel');
    await press('Back');
    await press('Edit Ben');
    await press('Delete contact');
    expect(shown()).toEqual(['ben@dfx.swiss', 'bcrt1qben', SPARK, 'new-kind']);
    await press('Cancel');
    await press('Back');
    await press('Edit Anna');
    await press('Delete contact');
    await press('Cancel');
    expect(heading()).toHaveTextContent('Edit contact');
    expect(change).not.toHaveBeenCalled();
    await press('Delete contact');
    change.mockRejectedValueOnce(refusal('ContactsRateLimited', { statusCode: 429 }));
    await press('Delete');
    expect(screen.getByRole('alert')).toHaveTextContent('Too many changes in a short time.');
    const answer = deferred<unknown>();
    change.mockReturnValueOnce(answer.promise);
    await press('Delete');
    expect(button('Deleting…')).toBeDisabled();
    expect(button('Back')).toBeDisabled();
    contacts = [BEN];
    await act(async () => answer.resolve(undefined));
    expect(change).toHaveBeenLastCalledWith({
      url: 'wallet/contacts/c1/delete-unchanged',
      method: 'POST',
      data: { version: V },
    });
    expect(screen.getByText('Contact deleted.')).toHaveAttribute('role', 'status');
    expect(screen.queryByRole('button', { name: /^Anna/ })).toBeNull();
    expect(button('Back')).toBeEnabled();
  });

  it('says when the list cannot be read and reads it again', async () => {
    const answer = deferred<unknown>();
    mockRequest.mockReturnValueOnce(answer.promise);
    await open();
    expect(screen.getByText('Loading…')).toHaveAttribute('role', 'status');
    expect(screen.queryByRole('button', { name: 'Add contact' })).toBeNull();
    await act(async () => answer.reject(refusal('ContactsRateLimited', { statusCode: 429 })));
    expect(screen.getByRole('alert')).toHaveTextContent('Too many changes in a short time.');
    await press('Try again');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(button(/^Anna/)).toBeVisible();
  });

  // wallet-api sends the event `contacts` for every change of a contact (DFXswiss/wallet-api#474): a change of another
  // device is read on it, and on every occasion on which an event may have been missed.
  describe('when another device changed the contacts', () => {
    const LIMITED = 'Too many changes in a short time.';
    const limited = () => Promise.reject(refusal('ContactsRateLimited', { statusCode: 429 }));
    const ANNETTE: Contact = { ...ANNA, name: 'Annette', addresses: [address('bc1qnow')] };
    const event = () => act(async () => publishLiveVersion());

    it.each<[string, () => void]>([
      ['the window gets the focus', () => window.dispatchEvent(new Event('focus'))],
      ['the page shows again', () => document.dispatchEvent(new Event('visibilitychange'))],
      ['the browser is online again', () => window.dispatchEvent(new Event('online'))],
      ['the event stream starts again', () => mockSendEvent({ event: 'ready', data: '{}' })],
      [
        'the event stream names the contacts',
        () => mockSendEvent({ event: 'changed', data: '{"kinds":["contacts"]}' }),
      ],
      [
        'the event stream names the contacts among other kinds',
        () => mockSendEvent({ event: 'changed', data: '{"kinds":["chain","contacts"]}' }),
      ],
      ['the event stream names a change it cannot read', () => mockSendEvent({ event: 'changed', data: '' })],
    ])('shows the list as it is now once %s', async (_occasion, occur) => {
      await open();
      jest.useFakeTimers();
      const stop = startLiveUpdates(TOKEN, true);
      try {
        contacts = [ANNETTE];
        expect(readings()).toBe(1);
        occur();
        await act(async () => void jest.advanceTimersByTime(LIVE_DEBOUNCE_MS));
        expect(readings()).toBe(2);
        expect(button('Edit Annette')).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Edit Anna' })).toBeNull();
      } finally {
        stop();
        jest.useRealTimers();
      }
    });

    it('is not read for an event of another kind: a payment on the chain is no change of a contact', async () => {
      await open();
      jest.useFakeTimers();
      const stop = startLiveUpdates(TOKEN, true);
      try {
        contacts = [ANNETTE];
        mockSendEvent({ event: 'changed', data: '{"kinds":["chain","history"]}' });
        await act(async () => void jest.advanceTimersByTime(LIVE_DEBOUNCE_MS));
        expect(readings()).toBe(1);
        expect(button('Edit Anna')).toBeVisible();
      } finally {
        stop();
        jest.useRealTimers();
      }
    });

    it('is read by no timer: the safety poll of the wallet leaves the contacts alone', async () => {
      await open();
      await act(async () => publishLiveVersion(true));
      expect(readings()).toBe(1);
    });

    it('keeps the list and says so when that reading fails, until one answers', async () => {
      await open();
      read = limited;
      await event();
      expect(screen.getByRole('alert')).toHaveTextContent(LIMITED);
      expect(button('Edit Anna')).toBeVisible();
      // A reading nobody asked for changes nothing on the page before its answer.
      const quiet = deferred<unknown>();
      read = () => quiet.promise;
      await event();
      expect(screen.getByRole('alert')).toHaveTextContent(LIMITED);
      expect(screen.queryByText('Loading…')).toBeNull();
      // One the user asks for says that it runs; the list stays below it.
      const asked = deferred<unknown>();
      read = () => asked.promise;
      await press('Try again');
      expect(screen.getByText('Loading…')).toHaveAttribute('role', 'status');
      expect(screen.queryByRole('alert')).toBeNull();
      expect(button('Edit Anna')).toBeVisible();
      await act(async () => quiet.resolve({ contacts: [BEN], limits }));
      expect(button('Edit Anna')).toBeVisible();
      expect(screen.getByText('Loading…')).toBeVisible();
      await act(async () => asked.resolve({ contacts: [ANNETTE], limits }));
      expect(screen.queryByText('Loading…')).toBeNull();
      expect(button('Edit Annette')).toBeVisible();
    });

    it('takes the alert away once a reading nobody asked for answers', async () => {
      await open();
      read = limited;
      await event();
      read = () => Promise.resolve({ contacts: [ANNETTE], limits });
      await event();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(button('Edit Annette')).toBeVisible();
    });

    it('announces a saved contact also when a newer reading takes the place of the one after the save', async () => {
      await open();
      read = () => new Promise(() => undefined);
      await press('Edit Anna');
      await press('Save');
      expect(screen.queryByText('Contact saved.')).toBeNull();
      read = () => Promise.resolve({ contacts, limits });
      await event();
      expect(screen.getByText('Contact saved.')).toHaveAttribute('role', 'status');
    });

    it('reads the list again on Back when a reading failed behind the form', async () => {
      await open();
      await press('Edit Ben');
      read = limited;
      await event();
      expect(heading()).toHaveTextContent('Edit contact');
      read = () => Promise.resolve({ contacts: [ANNETTE], limits });
      await press('Back');
      expect(readings()).toBe(3);
      expect(button('Edit Annette')).toBeVisible();
    });

    it('reads nothing while a contact is being deleted, and the list after it', async () => {
      await open();
      await press('Edit Anna');
      await press('Delete contact');
      const answer = deferred<unknown>();
      change.mockReturnValueOnce(answer.promise);
      await press('Delete');
      await event();
      expect(readings()).toBe(1);
      await act(async () => answer.reject(refusal('ContactsRateLimited', { statusCode: 429 })));
      expect(screen.getByRole('alert')).toHaveTextContent(LIMITED);
      expect(button('Delete')).toBeEnabled();
      // A reading that answers now leaves the refusal of the delete where it is.
      contacts = [ANNETTE];
      await event();
      expect(screen.getByRole('alert')).toHaveTextContent(LIMITED);
      expect(screen.getByText('Delete Annette?')).toBeVisible();
      await press('Cancel');
      await press('Back');
      expect(button('Edit Annette')).toBeVisible();
    });

    // The way to the send page: from the list for a contact with one address, else from the choice of its addresses.
    describe.each<[string, Contact, RegExp | undefined]>([
      ['the list', ANNA, undefined],
      ['its addresses', { ...ANNA, addresses: [address(BTC), address('bc1qmore')] }, /^Bitcoin address bc1qw508/],
    ])('and an address is chosen from %s', (_from, anna, row) => {
      const pressed = () => button(row ?? /^Anna/);
      async function choose() {
        contacts = [anna, BEN];
        const view = await open();
        if (row) await press(/^Anna/);
        const answer = deferred<unknown>();
        read = () => answer.promise;
        await press(row ?? /^Anna/);
        return { ...view, answer };
      }
      const answered = (answer: { resolve: (value: unknown) => void }, ...now: Contact[]) =>
        act(async () => answer.resolve({ contacts: now, limits }));

      it('hands it on only once the list is read, with the name of now', async () => {
        const { onChoose, answer } = await choose();
        expect(onChoose).not.toHaveBeenCalled();
        expect(pressed()).toHaveTextContent('Loading…');
        expect(screen.getAllByRole('status')[0]).toHaveTextContent('Loading…');
        await answered(answer, { ...anna, name: 'Annette' }, BEN);
        expect(onChoose.mock.calls).toEqual([[{ name: 'Annette', address: BTC }]]);
        expect(screen.queryByText('Loading…')).toBeNull();
      });

      it('pays no address that vanished: it says so and shows the ones of now', async () => {
        const { onChoose, answer } = await choose();
        await answered(answer, { ...anna, addresses: [address('bc1qnow')] }, BEN);
        expect(onChoose).not.toHaveBeenCalled();
        expect(heading()).toHaveTextContent('Choose an address');
        expect(screen.getByRole('alert')).toHaveTextContent(
          'This address is no longer saved in this contact. Choose an address.',
        );
        const rows = within(screen.getByRole('list', { name: 'Addresses' })).getAllByRole('button');
        expect(rows.map((item) => item.textContent)).toEqual(['Bitcoin addressbc1qnow']);
        expect(document.body).not.toHaveTextContent(BTC);
      });

      it('pays no address of a contact that is gone', async () => {
        const { onChoose, answer } = await choose();
        await answered(answer, BEN);
        expect(onChoose).not.toHaveBeenCalled();
        expect(heading()).toHaveTextContent('Contacts');
        expect(screen.getByRole('alert')).toHaveTextContent('This contact no longer exists.');
        expect(screen.queryByRole('button', { name: /Anna/ })).toBeNull();
      });

      it('pays no address that cannot be paid any more, and says why', async () => {
        const { onChoose, answer } = await choose();
        await answered(answer, { ...anna, addresses: [address(BTC, { usable: false, reason: 'otherNetwork' })] });
        expect(onChoose).not.toHaveBeenCalled();
        expect(button(/^Bitcoin address/)).toBeDisabled();
        expect(button(/^Bitcoin address/)).toHaveTextContent('Belongs to a network that is not in use now.');
        expect(screen.queryByRole('alert')).toBeNull();
      });

      it('pays nothing when the list cannot be read, says why, and tries again on the next press', async () => {
        const { onChoose, answer } = await choose();
        await act(async () => answer.reject(refusal('ContactsRateLimited', { statusCode: 429 })));
        expect(onChoose).not.toHaveBeenCalled();
        expect(screen.getByRole('alert')).toHaveTextContent(LIMITED);
        expect(pressed()).not.toHaveTextContent('Loading…');
        read = () => Promise.resolve({ contacts: [anna], limits });
        await press(row ?? /^Anna/);
        expect(onChoose.mock.calls).toEqual([[{ name: 'Anna', address: BTC }]]);
      });

      it('pays nothing once the wallet cannot send any more', async () => {
        const { onChoose, answer, rerender, at } = await choose();
        rerender(at({ onChoose: undefined }));
        await answered(answer, anna);
        expect(onChoose).not.toHaveBeenCalled();
        expect(heading()).toHaveTextContent('Choose an address');
        expect(button(/^Bitcoin address bc1qw508/)).toBeDisabled();
      });

      it('follows the newest reading when an event comes meanwhile', async () => {
        const { onChoose, answer } = await choose();
        const newer = deferred<unknown>();
        read = () => newer.promise;
        await event();
        await answered(answer, anna);
        expect(onChoose).not.toHaveBeenCalled();
        await answered(newer, { ...anna, addresses: [address('bc1qnow')] });
        expect(onChoose).not.toHaveBeenCalled();
        expect(button(/^Bitcoin address bc1qnow/)).toBeVisible();
      });

      it('forgets the choice when the user goes elsewhere before the answer', async () => {
        const { onChoose, answer } = await choose();
        await press(row ? 'Edit contact' : 'Edit Anna');
        await answered(answer, anna);
        expect(onChoose).not.toHaveBeenCalled();
        expect(heading()).toHaveTextContent('Edit contact');
      });
    });
  });

  it('drops every answer that arrives after the page was left', async () => {
    const list = deferred<unknown>();
    mockRequest.mockReturnValueOnce(list.promise);
    (await open()).unmount();
    await act(async () => list.resolve({ contacts, limits }));

    const failing = deferred<unknown>();
    mockRequest.mockReturnValueOnce(failing.promise);
    (await open()).unmount();
    await act(async () => failing.reject(new Error('late')));

    for (const settle of ['resolve', 'reject'] as const) {
      const saved = deferred<unknown>();
      const view = await open();
      await press('Edit Anna');
      type('Name', 'Anne');
      change.mockReturnValueOnce(saved.promise);
      await press('Save');
      view.unmount();
      await act(async () => saved[settle](new Error('late')));

      const deleted = deferred<unknown>();
      const second = await open();
      await press('Edit Anna');
      await press('Delete contact');
      change.mockReturnValueOnce(deleted.promise);
      await press('Delete');
      second.unmount();
      await act(async () => deleted[settle](new Error('late')));
    }

    const owner = deferred<unknown>();
    const view = await open();
    await press('Add contact');
    type('Name', 'Someone');
    type('Address', BTC);
    change.mockRejectedValueOnce(refusal('ContactAddressDuplicate'));
    await press('Save');
    mockRequest.mockReturnValueOnce(owner.promise);
    await press('Open Anna');
    view.unmount();
    await act(async () => owner.resolve({ contacts, limits }));
    expect(document.body.textContent).toBe('');
  });

  it('keeps nothing of a contact on the device', async () => {
    const stored = jest.spyOn(Storage.prototype, 'setItem');
    await open();
    await press('Edit Anna');
    type('Name', 'Annabel');
    await press('Save');
    expect(change).toHaveBeenCalledTimes(1);
    expect(stored).not.toHaveBeenCalled();
    expect(window.location.href).not.toContain('Anna');
    stored.mockRestore();
  });

  describe('Save as contact', () => {
    const offer = (text = 'bc1qnew', token: string | undefined = TOKEN) =>
      render(
        design(
          glass,
          <PasskeyContactSaving token={token}>
            <PasskeySaveContact address={text} />
          </PasskeyContactSaving>,
        ),
      );
    const settle = () => act(async () => undefined);

    it('offers an address no contact has, with the address filled in, and names the result', async () => {
      offer();
      await settle();
      button('Save as contact').focus();
      await press('Save as contact');
      const sheet = screen.getByRole('dialog', { name: 'Add contact' });
      expect(within(sheet).getByLabelText('Address')).toHaveValue('bc1qnew');
      // Escape closes the sheet and the focus is back on the button.
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(button('Save as contact')).toHaveFocus();

      await press('Save as contact');
      const answer = deferred<unknown>();
      change.mockReturnValueOnce(answer.promise);
      type('Name', 'Emil');
      await press('Save');
      // While it is saved the sheet stays.
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.getByRole('dialog')).toBeVisible();
      // The list that is read after the save has the contact.
      contacts = [...contacts, { id: 'c9', name: 'Emil', version: V, addresses: [address('bc1qnew')] }];
      await act(async () => answer.resolve({ id: 'c9', name: 'Emil', addresses: [address('bc1qnew')] }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Save as contact' })).toBeNull();
      expect(screen.getByRole('status')).toHaveTextContent('Contact saved.');
      expect(screen.getByRole('status')).toHaveFocus();
    });

    it('takes the duplicate of a repeated save as saved when the answer of the first was lost', async () => {
      contacts = [];
      offer(BTC);
      await settle();
      await press('Save as contact');
      type('Name', 'Anna');
      change.mockRejectedValueOnce(Object.assign(new Error('Network error: x'), { statusCode: 0 }));
      await press('Save');
      expect(screen.getByRole('alert')).toBeVisible();
      contacts = [ANNA];
      change.mockRejectedValueOnce(refusal('ContactAddressDuplicate', { statusCode: 409 }));
      await press('Save');
      expect(screen.getByRole('status')).toHaveTextContent('Contact saved.');
    });

    it('names the paid address as saved only when the stored contact has it', async () => {
      offer();
      await settle();
      button('Save as contact').focus();
      await press('Save as contact');
      type('Name', 'Emil');
      type('Address', 'bc1qother');
      await press('Save');
      // Only the other address is saved: the paid one is offered as before.
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.queryByText('Contact saved.')).toBeNull();
      expect(button('Save as contact')).toHaveFocus();
      // The list is read after every save: it says whether the address is saved.
      expect(readings()).toBe(2);

      await press('Save as contact');
      expect(within(screen.getByRole('dialog')).getByLabelText('Address')).toHaveValue('bc1qnew');
      type('Name', 'Emil');
      type('Address', 'bc1qother');
      await press('Add another address');
      type('Address 2', 'bc1qnew');
      contacts = [
        ...contacts,
        { id: 'new', name: 'Emil', version: V, addresses: [address('bc1qother'), address('bc1qnew')] },
      ];
      await press('Save');
      expect(screen.getByRole('status')).toHaveTextContent('Contact saved.');
      expect(screen.queryByRole('button', { name: 'Save as contact' })).toBeNull();
    });

    it.each<[string, Error, string]>([
      ['a lost answer', Object.assign(new Error('Network error: x'), { statusCode: 0 }), 'Close'],
      ['a duplicate', refusal('ContactAddressDuplicate', { statusCode: 409 }), 'Close'],
      ['a lost answer and another address', Object.assign(new Error('x'), { statusCode: 0 }), 'Save'],
    ])('reads the list again after %s, which may show the address by now', async (_reason, error, way) => {
      for (const state of ['saved', 'new', 'unknown']) {
        contacts = [BEN];
        read = () => Promise.resolve({ contacts, limits });
        const view = offer(BTC);
        await settle();
        button('Save as contact').focus();
        await press('Save as contact');
        type('Name', 'Anna');
        change.mockRejectedValueOnce(error);
        await press('Save');
        if (state === 'saved') contacts = [ANNA, BEN];
        if (state === 'unknown') read = () => Promise.reject(new Error('offline'));
        if (way === 'Save') type('Address', 'bc1qother');
        const known = readings();
        await press(way);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByText('Contact saved.')).toBeNull();
        expect(readings()).toBe(known + 1);
        const again = screen.queryByRole('button', { name: 'Save as contact' });
        if (state === 'new') expect(again).toHaveFocus();
        else expect(again).toBeNull();
        view.unmount();
      }
    });

    it('starts without a list for another address', async () => {
      const view = offer();
      await settle();
      expect(button('Save as contact')).toBeVisible();
      read = () => new Promise(() => undefined);
      view.rerender(
        design(
          glass,
          <PasskeyContactSaving token={TOKEN}>
            <PasskeySaveContact address={BTC} />
          </PasskeyContactSaving>,
        ),
      );
      expect(screen.queryByRole('button', { name: 'Save as contact' })).toBeNull();
    });

    it('opens the contact that has the address meanwhile', async () => {
      contacts = [];
      offer(BTC);
      await settle();
      await press('Save as contact');
      type('Name', 'Someone');
      contacts = [ANNA];
      change.mockRejectedValueOnce(refusal('ContactAddressDuplicate'));
      await press('Save');
      await press('Open Anna');
      expect(within(screen.getByRole('dialog', { name: 'Edit contact' })).getByLabelText('Name')).toHaveValue('Anna');
    });

    // The offer and its sheet follow the list on the event of the contacts and at the occasions the page of the contacts
    // has, by the same reading (passkey-contacts-reading.ts).
    describe('when another device changed the contacts', () => {
      const MORE = 'bc1qmore';
      const event = () => act(async () => publishLiveVersion());
      const offered = () => screen.queryByRole('button', { name: 'Save as contact' });
      const answers = (...now: Contact[]) => {
        contacts = now;
        read = () => Promise.resolve({ contacts: now, limits });
      };

      it('names the contact of a duplicate as the list knows it now, and not at all once it is gone', async () => {
        answers();
        offer(BTC);
        await settle();
        await press('Save as contact');
        type('Name', 'Someone');
        answers(ANNA);
        change.mockRejectedValueOnce(refusal('ContactAddressDuplicate'));
        await press('Save');
        expect(button('Open Anna')).toBeVisible();
        answers({ ...ANNA, name: 'Annette' });
        await event();
        expect(button('Open Annette')).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Open Anna' })).toBeNull();
        // The contact stays, without the address.
        answers({ ...ANNA, name: 'Annette', addresses: [address(MORE)] });
        await event();
        expect(screen.queryByRole('button', { name: /^Open / })).toBeNull();
        expect(screen.getByLabelText('Name')).toHaveValue('Someone');
      });

      it('does not open a contact of a duplicate that was deleted while it was read', async () => {
        answers();
        offer(BTC);
        await settle();
        await press('Save as contact');
        type('Name', 'Someone');
        answers(ANNA);
        change.mockRejectedValueOnce(refusal('ContactAddressDuplicate'));
        await press('Save');
        const late = deferred<unknown>();
        read = () => late.promise;
        await press('Open Anna');
        answers();
        await event();
        await act(async () => late.resolve({ contacts: [ANNA], limits }));
        await act(async () => undefined);
        expect(screen.queryByRole('dialog', { name: 'Edit contact' })).toBeNull();
        expect(screen.getByRole('alert')).toHaveTextContent('This contact no longer exists.');
      });

      it('takes the offer away once the address is saved, and brings it back once it is not', async () => {
        answers(BEN);
        offer(BTC);
        await settle();
        answers(ANNA, BEN);
        // The safety poll of the wallet leaves the contacts alone.
        await act(async () => publishLiveVersion(true));
        expect(readings()).toBe(1);
        expect(offered()).toBeVisible();
        await event();
        expect(readings()).toBe(2);
        expect(offered()).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
        answers(BEN);
        await event();
        expect(offered()).toBeVisible();
      });

      it('counts only the newest reading', async () => {
        answers(BEN);
        offer(BTC);
        await settle();
        const old = deferred<unknown>();
        read = () => old.promise;
        await event();
        answers(BEN);
        await event();
        await act(async () => old.resolve({ contacts: [ANNA, BEN], limits }));
        expect(offered()).toBeVisible();
      });

      it('keeps what it shows when the reading fails, and offers once one answers', async () => {
        read = () => Promise.reject(new Error('offline'));
        offer(BTC);
        await settle();
        expect(offered()).toBeNull();
        answers(BEN);
        await event();
        expect(offered()).toBeVisible();
        read = () => Promise.reject(new Error('offline'));
        await event();
        expect(offered()).toBeVisible();
        expect(screen.queryByRole('alert')).toBeNull();
      });

      it('drops the answer of the session before', async () => {
        const late = deferred<unknown>();
        mockRequest.mockImplementation((token: string) =>
          token === TOKEN ? late.promise : Promise.resolve({ contacts: [ANNA, BEN], limits }),
        );
        const at = (token: string) =>
          design(
            glass,
            <PasskeyContactSaving token={token}>
              <PasskeySaveContact address={BTC} />
            </PasskeyContactSaving>,
          );
        const view = render(at(TOKEN));
        view.rerender(at('other-token'));
        await settle();
        expect(mockRequest).toHaveBeenLastCalledWith('other-token', expect.anything());
        await act(async () => late.resolve({ contacts: [BEN], limits }));
        expect(offered()).toBeNull();
        await event();
        expect(mockRequest).toHaveBeenLastCalledWith('other-token', expect.anything());
      });

      it('names the address as saved until a list requested after the save lacks it', async () => {
        answers(BEN);
        offer(BTC);
        await settle();
        await press('Save as contact');
        type('Name', 'Anna');
        const before = deferred<unknown>();
        read = () => before.promise;
        await event();
        // The list that is read after the save has the contact.
        answers(ANNA, BEN);
        await press('Save');
        expect(screen.getByRole('status')).toHaveTextContent('Contact saved.');
        await act(async () => before.resolve({ contacts: [BEN], limits }));
        expect(screen.getByRole('status')).toHaveTextContent('Contact saved.');
        await event();
        expect(screen.getByRole('status')).toHaveTextContent('Contact saved.');
        answers(BEN);
        await event();
        expect(screen.queryByText('Contact saved.')).toBeNull();
        expect(offered()).toBeVisible();
      });

      it('offers the address again when the list read after the save lacks the contact', async () => {
        answers();
        offer(BTC);
        await settle();
        await press('Save as contact');
        type('Name', 'Someone');
        // Another device deleted the contact before the answer of the save arrived: the list of now is without it.
        const known = readings();
        await press('Save');
        expect(readings()).toBe(known + 1);
        expect(screen.queryByText('Contact saved.')).toBeNull();
        expect(offered()).toBeVisible();
      });

      it('reads nothing for the session before when a save ends after the session changed', async () => {
        answers();
        const view = offer(BTC);
        await settle();
        await press('Save as contact');
        type('Name', 'Someone');
        const late = deferred<unknown>();
        change.mockReturnValueOnce(late.promise);
        await press('Save');
        // The requests of the other session never answer here.
        mockRequest.mockImplementation(() => new Promise(() => undefined));
        view.rerender(
          design(
            glass,
            <PasskeyContactSaving token="other-token">
              <PasskeySaveContact address={BTC} />
            </PasskeyContactSaving>,
          ),
        );
        await settle();
        const known = mockRequest.mock.calls.length;
        await act(async () => late.reject(refusal('ContactAddressDuplicate')));
        await settle();
        expect(mockRequest.mock.calls.slice(known)).toEqual([]);
      });

      it('leaves the sheet of a new contact as it was typed', async () => {
        answers(BEN);
        offer(BTC);
        await settle();
        await press('Save as contact');
        type('Name', 'Someone');
        answers(ANNA, BEN);
        await event();
        expect(within(screen.getByRole('dialog', { name: 'Add contact' })).getByLabelText('Name')).toHaveValue(
          'Someone',
        );
        await press('Close');
        expect(offered()).toBeNull();
      });

      describe('with the contact opened in the sheet', () => {
        // The address was saved meanwhile, so the sheet opens the contact that has it. `until` runs before that.
        async function openAnna(until: () => Promise<void> = async () => undefined) {
          answers(BEN);
          const view = offer(BTC);
          await settle();
          button('Save as contact').focus();
          await press('Save as contact');
          type('Name', 'Someone');
          answers(ANNA, BEN);
          change.mockRejectedValueOnce(refusal('ContactAddressDuplicate', { statusCode: 409 }));
          await press('Save');
          await until();
          await press('Open Anna');
          expect(screen.getByRole('dialog', { name: 'Edit contact' })).toBeVisible();
          change.mockClear();
          return view;
        }
        const both: Contact = { ...ANNA, addresses: [address(BTC), address(MORE)] };
        const overtaken = () => screen.queryByTestId('passkey-contact-overtaken');
        const sent = () => Array.from(change.mock.calls, ([request]) => [request.url, request.data]);

        it('shows an address that was added, and a save of the name leaves it alone', async () => {
          await openAnna();
          answers(both, BEN);
          await event();
          expect(screen.getByLabelText('Address 2')).toHaveValue(MORE);
          expect(overtaken()).toBeNull();
          type('Name', 'Annabel');
          await press('Save');
          expect(sent()).toEqual([['wallet/contacts/c1', { name: 'Annabel', version: V }]]);
          expect(screen.getByRole('status')).toHaveTextContent('Contact saved.');
        });

        it('says what a save would replace when the addresses were changed on both', async () => {
          await openAnna();
          await press('Add another address');
          type('Address 2', 'bc1qown');
          answers({ ...both, name: 'Annette' }, BEN);
          await event();
          expect(screen.getByLabelText('Name')).toHaveValue('Annette');
          expect(screen.getByLabelText('Address 2')).toHaveValue('bc1qown');
          expect(overtaken()).toHaveTextContent(MORE);
          expect(overtaken()).toHaveAttribute('role', 'alert');
          await press('Save');
          expect(sent()).toEqual([
            ['wallet/contacts/c1', { addresses: [{ address: BTC }, { address: 'bc1qown' }], version: V }],
          ]);
        });

        it('reads the list at once when wallet-api refuses a save made from an older state', async () => {
          await openAnna();
          type('Name', 'Annabel');
          change.mockRejectedValueOnce(refusal('ContactChanged', { statusCode: 409 }));
          answers({ ...both, name: 'Annette' }, BEN);
          const known = readings();
          await press('Save');
          // No event has come: the sheet read the list itself, keeps the entry and names what a save would replace.
          expect(readings()).toBe(known + 1);
          expect(screen.getByRole('dialog', { name: 'Edit contact' })).toBeVisible();
          expect(screen.getByText(/^This contact was changed on another device\./)).toBeVisible();
          expect(screen.getByLabelText('Name')).toHaveValue('Annabel');
          expect(screen.getByLabelText('Address 2')).toHaveValue(MORE);
          expect(overtaken()).toHaveTextContent('Annette');
        });

        it('ends when the contact is gone, says so and offers the address again', async () => {
          await openAnna();
          type('Name', 'Annabel');
          answers(BEN);
          await event();
          expect(screen.queryByRole('dialog')).toBeNull();
          expect(screen.getByRole('alert')).toHaveTextContent('This contact no longer exists.');
          expect(offered()).toHaveFocus();
          expect(change).not.toHaveBeenCalled();
          await press('Save as contact');
          expect(screen.queryByText('This contact no longer exists.')).toBeNull();
          expect(within(screen.getByRole('dialog', { name: 'Add contact' })).getByLabelText('Name')).toHaveValue('');
        });

        it('reads nothing for the session before when the save of a sheet that ended answers in another session', async () => {
          const view = await openAnna();
          type('Name', 'Annabel');
          const late = deferred<unknown>();
          change.mockReturnValueOnce(late.promise);
          await press('Save');
          // The contact is deleted on another device: the sheet ends while its save is on the way.
          answers(BEN);
          await event();
          expect(screen.queryByRole('dialog')).toBeNull();
          // The requests of the other session never answer here.
          mockRequest.mockImplementation(() => new Promise(() => undefined));
          view.rerender(
            design(
              glass,
              <PasskeyContactSaving token="other-token">
                <PasskeySaveContact address={BTC} />
              </PasskeyContactSaving>,
            ),
          );
          await settle();
          const known = mockRequest.mock.calls.length;
          await act(async () => late.reject(refusal('ContactChanged', { statusCode: 409 })));
          await settle();
          expect(mockRequest.mock.calls.slice(known)).toEqual([]);
        });

        it('keeps the contact when a reading fails or was requested before it was opened', async () => {
          const before = deferred<unknown>();
          await openAnna(async () => {
            read = () => before.promise;
            await event();
            answers(ANNA, BEN);
          });
          await act(async () => before.resolve({ contacts: [BEN], limits }));
          read = () => Promise.reject(new Error('offline'));
          await event();
          expect(within(screen.getByRole('dialog', { name: 'Edit contact' })).getByLabelText('Name')).toHaveValue(
            'Anna',
          );
          expect(screen.queryByRole('alert')).toBeNull();
        });

        it('ends with the result it belongs to, and reads nothing after', async () => {
          const view = await openAnna();
          view.rerender(design(glass, <PasskeyContactSaving token={TOKEN}>{null}</PasskeyContactSaving>));
          expect(screen.queryByRole('dialog')).toBeNull();
          const known = readings();
          await event();
          expect(readings()).toBe(known);
        });
      });
    });

    it('offers nothing for a saved address, without the list and without the contact book', async () => {
      const saved = offer(BTC);
      await settle();
      expect(screen.queryByRole('button')).toBeNull();
      saved.unmount();
      mockRequest.mockRejectedValueOnce(new Error('offline'));
      offer().unmount();
      await settle();
      mockRequest.mockRejectedValueOnce(new Error('offline'));
      offer();
      await settle();
      expect(screen.queryByRole('button')).toBeNull();
      mockRequest.mockClear();
    });

    it('asks no route while wallet-api offers no contact book', async () => {
      render(
        design(
          glass,
          <PasskeyContactSaving>
            <PasskeySaveContact address="bc1qnew" />
          </PasskeyContactSaving>,
        ),
      );
      await settle();
      expect(screen.queryByRole('button')).toBeNull();
      expect(mockRequest).not.toHaveBeenCalled();
    });

    // A config read again switches the contact book off and on under the send page.
    it('ends its sheet and its result with the contact book, and leaves the page around them as it is', async () => {
      const at = (token?: string) =>
        design(
          glass,
          <PasskeyContactSaving token={token}>
            <input aria-label="Amount" />
            <PasskeySaveContact address="bc1qnew" />
          </PasskeyContactSaving>,
        );
      const view = render(at());
      const amount = screen.getByLabelText('Amount');
      type('Amount', '15000');
      const show = async (token?: string) => {
        view.rerender(at(token));
        await settle();
        expect(screen.getByLabelText('Amount')).toBe(amount);
        expect(amount).toHaveValue('15000');
      };
      const nothing = () => {
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByRole('button')).toBeNull();
        expect(screen.queryByRole('status')).toBeNull();
      };
      nothing();
      await show(TOKEN);
      await press('Save as contact');
      type('Name', 'Emil');
      await show();
      nothing();
      // The offer comes back with the contact book, the sheet does not.
      await show(TOKEN);
      expect(screen.queryByRole('dialog')).toBeNull();
      await press('Save as contact');
      expect(screen.getByLabelText('Name')).toHaveValue('');
      type('Name', 'Emil');
      contacts = [{ id: 'new', name: 'Emil', addresses: [address('bc1qnew')] }];
      await press('Save');
      expect(screen.getByRole('status')).toHaveTextContent('Contact saved.');
      await show();
      nothing();
      await show(TOKEN);
      nothing();
    });

    it('offers the address of a Lightning payment when the contact book came only during the payment', async () => {
      const at = (token?: string) =>
        design(
          glass,
          <PasskeyContactSaving token={token}>
            <PasskeySaveSparkContact destination={{ kind: 'sparkAddress', family: 'spark', normalized: 'spark1new' }} />
          </PasskeyContactSaving>,
        );
      mockSpark = { status: 'open', wallet: { sending: { stage: 'idle' } } };
      const view = render(at());
      mockSpark = { status: 'open', wallet: { sending: { stage: 'done', result: { outcome: 'published' } } } };
      view.rerender(at());
      await settle();
      expect(screen.queryByRole('button')).toBeNull();
      expect(mockRequest).not.toHaveBeenCalled();
      view.rerender(at(TOKEN));
      await settle();
      expect(button('Save as contact')).toBeVisible();
    });

    it('drops a list that arrives after the page was left', async () => {
      const list = deferred<unknown>();
      mockRequest.mockReturnValueOnce(list.promise);
      offer().unmount();
      await act(async () => list.resolve({ contacts, limits }));
      expect(document.body.textContent).toBe('');
    });

    it('follows a Lightning payment to its end: only an own published payment to a reusable address', async () => {
      const destination = (kind: string): WalletDestination => ({ kind, family: 'spark', normalized: 'spark1new' });
      const show = (kind = 'sparkAddress') =>
        design(
          glass,
          <PasskeyContactSaving token={TOKEN}>
            <PasskeySaveSparkContact destination={destination(kind)} />
          </PasskeyContactSaving>,
        );
      const sending = (state: object) => (mockSpark = { status: 'open', wallet: { sending: state } });
      const paid = { stage: 'done', result: { outcome: 'published' } };
      const view = render(show());
      const again = async (kind?: string) => {
        view.rerender(show(kind));
        await settle();
        return screen.queryByRole('button', { name: 'Save as contact' });
      };
      mockSpark = { status: 'starting' };
      expect(await again()).toBeNull();
      // The end of an earlier payment shows first: it is not the one to this address.
      sending(paid);
      expect(await again()).toBeNull();
      sending({ stage: 'idle' });
      expect(await again()).toBeNull();
      sending({ stage: 'done', result: { outcome: 'failed' } });
      expect(await again()).toBeNull();
      sending(paid);
      expect(await again('bolt11')).toBeNull();
      expect(mockRequest).not.toHaveBeenCalled();
      expect(await again()).toBeVisible();
    });

    // wallet-api answers a Lightning address with the URL behind it as `normalized`; a contact keeps the address itself.
    const lightning = (name: string): WalletDestination => ({
      kind: 'lightningAddress',
      family: 'spark',
      normalized: `https://dfx.swiss/.well-known/lnurlp/${name}`,
      resolver: 'device',
      address: `${name}@dfx.swiss`,
    });
    it.each<[string, WalletDestination, string | undefined]>([
      ['offers a new Lightning address, not its URL', lightning('new'), 'new@dfx.swiss'],
      ['knows a saved Lightning address', lightning('ben'), undefined],
      ['offers a new Spark address', { kind: 'sparkAddress', family: 'spark', normalized: 'spark1new' }, 'spark1new'],
      ['knows a saved Spark address', { kind: 'sparkAddress', family: 'spark', normalized: SPARK }, undefined],
    ])('%s after the payment', async (_case, destination, offered) => {
      const show = () =>
        design(
          glass,
          <PasskeyContactSaving token={TOKEN}>
            <PasskeySaveSparkContact destination={destination} />
          </PasskeyContactSaving>,
        );
      mockSpark = { status: 'open', wallet: { sending: { stage: 'idle' } } };
      const view = render(show());
      mockSpark = { status: 'open', wallet: { sending: { stage: 'done', result: { outcome: 'published' } } } };
      view.rerender(show());
      await settle();
      expect(mockRequest).toHaveBeenCalledTimes(1);
      if (offered === undefined) {
        expect(screen.queryByRole('button', { name: 'Save as contact' })).toBeNull();
        return;
      }
      await press('Save as contact');
      const dialog = within(screen.getByRole('dialog', { name: 'Add contact' }));
      expect(dialog.getByLabelText('Address')).toHaveValue(offered);
    });
  });
});

it('shows the name of the chosen contact as text', () => {
  render(<PasskeyContactName name="Anna <b>" />);
  expect(screen.getByTestId('passkey-send-contact')).toHaveTextContent('Anna <b>');
});
