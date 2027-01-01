const mockRequest = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  walletContactRequest: (...args: unknown[]) => mockRequest(...args),
}));

import { ApiException } from '@dfx.swiss/core';
import { chooseContact, chosenContact, forgetChosenContact } from '../components/home/wallet/passkey-contact-choice';
import {
  CONTACT_CHANGED,
  CONTACT_DELETE_CHANGED,
  CONTACT_GONE,
  CONTACT_OTHER_NETWORK,
  CONTACT_UNSUPPORTED,
  contactAnswerLost,
  contactChanged,
  contactKind,
  contactListStale,
  contactOf,
  contactReadingPasses,
  contactReason,
  contactRefusal,
  contactUsable,
  createContact,
  deleteContact,
  entryRefusal,
  loadContacts,
  updateContact,
  withContact,
  type Contact,
} from '../components/home/wallet/passkey-contacts-api';
import de from '../translations/languages/de.json';

const TOKEN = 'wallet-token';
const refusal = (code: string, more: object = {}, statusCode = 400) =>
  Object.assign(new Error(code), { statusCode, code, userMessage: `wallet-api: ${code}`, retryable: false, ...more });
const contact = (id: string, name: string, ...addresses: string[]): Contact => ({
  id,
  name,
  addresses: addresses.map((address) => ({
    id: `${id}-${address}`,
    address,
    kind: 'bitcoinAddress',
    family: 'bitcoin',
    network: 'Bitcoin',
    usable: true,
    created: '2026-12-30T10:00:00.000Z',
  })),
});
const book = (...contacts: Contact[]) => ({
  contacts,
  limits: { contacts: 200, addressesPerContact: 10, nameLength: 64 },
});

beforeEach(() => {
  mockRequest.mockReset();
  forgetChosenContact();
});

describe('the routes', () => {
  it('reads, creates, changes and deletes with the session token; the text goes as typed', async () => {
    mockRequest.mockResolvedValue({ id: 'c1' });
    await loadContacts(TOKEN);
    expect(mockRequest).toHaveBeenLastCalledWith(TOKEN, { url: 'wallet/contacts', method: 'GET' });
    await createContact(TOKEN, { name: 'Anna', addresses: ['bc1q', 'a@b.ch'] }, false);
    const data = { name: 'Anna', addresses: [{ address: 'bc1q' }, { address: 'a@b.ch' }] };
    expect(mockRequest).toHaveBeenLastCalledWith(TOKEN, { url: 'wallet/contacts', method: 'POST', data });
    await updateContact(TOKEN, 'c/1', { name: 'Anna', addresses: ['bc1q', 'a@b.ch'] });
    expect(mockRequest).toHaveBeenLastCalledWith(TOKEN, { url: 'wallet/contacts/c%2F1', method: 'POST', data });
    // A field that did not change is not sent, not even as undefined.
    await updateContact(TOKEN, 'c1', { name: 'Anne' });
    expect(mockRequest.mock.calls.at(-1)?.[1].data).toStrictEqual({ name: 'Anne' });
    await updateContact(TOKEN, 'c1', { addresses: ['bc1q'] });
    expect(mockRequest.mock.calls.at(-1)?.[1].data).toStrictEqual({ addresses: [{ address: 'bc1q' }] });
    await deleteContact(TOKEN, 'c1');
    expect(mockRequest).toHaveBeenLastCalledWith(TOKEN, { url: 'wallet/contacts/c1/delete', method: 'POST' });
    // Without a version the delete has no body at all, as a wallet-api that knows none expects it.
    expect(Object.keys(mockRequest.mock.calls.at(-1)?.[1])).toEqual(['url', 'method']);
  });

  it('sends the version of the contact a delete was made from, and hands the refusal of an old one on', async () => {
    mockRequest.mockResolvedValue(undefined);
    await deleteContact(TOKEN, 'c1', 'v1');
    expect(mockRequest).toHaveBeenLastCalledWith(TOKEN, {
      url: 'wallet/contacts/c1/delete',
      method: 'POST',
      data: { version: 'v1' },
    });
    const changed = refusal('ContactChanged', {}, 409);
    mockRequest.mockRejectedValueOnce(changed);
    await expect(deleteContact(TOKEN, 'c1', 'v1')).rejects.toBe(changed);
    expect(contactChanged(changed)).toBe(true);
    expect(CONTACT_DELETE_CHANGED).toBe(
      'This contact was changed on another device. It was not deleted. Check it and delete again.',
    );
    expect((de['screens/home'] as Record<string, string>)[CONTACT_DELETE_CHANGED]).toMatch(/nicht gelöscht/);
  });

  it('takes a contact that is gone already as deleted, and hands every other refusal on', async () => {
    mockRequest.mockRejectedValueOnce(refusal('ContactNotFound', {}, 404));
    await expect(deleteContact(TOKEN, 'c1')).resolves.toBeUndefined();
    const limited = refusal('ContactsRateLimited', {}, 429);
    mockRequest.mockRejectedValueOnce(limited);
    await expect(deleteContact(TOKEN, 'c1')).rejects.toBe(limited);
  });

  describe('a duplicate when a contact is created', () => {
    const duplicate = refusal('ContactAddressDuplicate', {}, 409);
    const entry = { name: ' Anna ', addresses: ['bc1q', 'a@b.ch'] };

    it('is a refusal on the first attempt, without a look at the list', async () => {
      mockRequest.mockRejectedValueOnce(duplicate);
      await expect(createContact(TOKEN, entry, false)).rejects.toBe(duplicate);
      expect(mockRequest).toHaveBeenCalledTimes(1);
    });

    it('is the created contact after a lost answer when the list shows exactly the entry', async () => {
      const anna = contact('c1', 'Anna', 'a@b.ch', 'bc1q');
      mockRequest.mockRejectedValueOnce(duplicate).mockResolvedValueOnce(book(contact('c2', 'Ben', 'x'), anna));
      await expect(createContact(TOKEN, entry, true)).resolves.toBe(anna);
    });

    it('stays a refusal after a lost answer when an older contact of the name has only one of the addresses', async () => {
      const list = book(contact('c1', 'Anna', 'bc1q'));
      mockRequest.mockRejectedValueOnce(duplicate).mockResolvedValue(list);
      await expect(createContact(TOKEN, entry, true)).rejects.toBe(duplicate);
      // What the form shows then: the older contact, with the way to open it.
      await expect(entryRefusal(TOKEN, duplicate, entry)).resolves.toEqual({
        text: 'This address is already saved in another contact.',
        index: 0,
        owner: { id: 'c1', name: 'Anna' },
      });
    });

    it.each([
      ['another name', contact('c1', 'Ben', 'bc1q', 'a@b.ch')],
      ['another address', contact('c1', 'Anna', 'bc1q', 'other')],
      ['one address more', contact('c1', 'Anna', 'bc1q', 'a@b.ch', 'other')],
      ['an address in another form', contact('c1', 'Anna', 'BC1Q', 'a@b.ch')],
    ])('stays a refusal after a lost answer when the contact has %s', async (_difference, saved) => {
      mockRequest.mockRejectedValueOnce(duplicate).mockResolvedValueOnce(book(saved));
      await expect(createContact(TOKEN, entry, true)).rejects.toBe(duplicate);
    });

    it('stays a refusal when an address was entered twice, or the list cannot be read', async () => {
      const twice = { name: 'Anna', addresses: ['bc1q', 'bc1q'] };
      mockRequest.mockRejectedValueOnce(duplicate).mockResolvedValueOnce(book(contact('c1', 'Anna', 'bc1q', 'other')));
      await expect(createContact(TOKEN, twice, true)).rejects.toBe(duplicate);
      mockRequest.mockRejectedValueOnce(duplicate).mockRejectedValueOnce(new Error('offline'));
      await expect(createContact(TOKEN, entry, true)).rejects.toBe(duplicate);
    });

    it('is not looked for when a repeated attempt is refused for another reason', async () => {
      const full = refusal('ContactLimit', {}, 409);
      mockRequest.mockRejectedValueOnce(full);
      await expect(createContact(TOKEN, entry, true)).rejects.toBe(full);
      expect(mockRequest).toHaveBeenCalledTimes(1);
    });
  });

  it('knows an answer that was lost from a refusal', () => {
    expect(contactAnswerLost(new ApiException(0, 'Network error: x'))).toBe(true);
    // A failing server or gateway does not say what became of the change.
    expect(contactAnswerLost(new ApiException(502, 'Bad Gateway'))).toBe(true);
    expect(contactAnswerLost(refusal('InternalServerError', {}, 500))).toBe(true);
    expect(contactAnswerLost(refusal('BadRequest'))).toBe(false);
    expect(contactAnswerLost(new Error('no status'))).toBe(false);
    expect(contactAnswerLost(null)).toBe(false);
  });

  it.each<[string, unknown, boolean]>([
    ['a lost answer', new ApiException(0, 'Network error: x'), true],
    ['a failing gateway', new ApiException(502, 'Bad Gateway'), true],
    ['a contact that is gone', refusal('ContactNotFound', {}, 404), true],
    ['an address that is saved already', refusal('ContactAddressDuplicate', {}, 409), true],
    ['a full book', refusal('ContactLimit', {}, 409), true],
    ['a code that is not known', refusal('ContactNew'), true],
    ['an error without a code', undefined, true],
    ['the name', refusal('ContactNameInvalid'), false],
    ['no address', refusal('ContactAddressesInvalid'), false],
    ['too many addresses', refusal('ContactAddressLimit'), false],
    ['a text that is no address', refusal('ContactAddressUnrecognized'), false],
    ['an address for one payment', refusal('ContactAddressNotReusable'), false],
    ['a kind of address', refusal('ContactAddressUnsupported'), false],
    ['too many changes', refusal('ContactsRateLimited', {}, 429), false],
    ['a secret', refusal('PlaintextSecretRefused'), false],
  ])('knows whether the list read before is in doubt after %s', (_reason, error, stale) => {
    expect(contactListStale(error)).toBe(stale);
  });
});

describe('the texts', () => {
  it('names the kinds and the reasons it knows', () => {
    expect(['bitcoinAddress', 'sparkAddress', 'lightningAddress', 'bolt11', 'constructor'].map(contactKind)).toEqual([
      'Bitcoin address',
      'Spark address',
      'Lightning address',
      undefined,
      undefined,
    ]);
    expect(contactReason('otherNetwork')).toBe(CONTACT_OTHER_NETWORK);
    expect(contactReason('unsupported')).toBe(CONTACT_UNSUPPORTED);
    expect(contactReason(undefined)).toBe(CONTACT_UNSUPPORTED);
  });

  it.each([
    'ContactNameInvalid',
    'ContactAddressesInvalid',
    'ContactAddressLimit',
    'ContactAddressUnrecognized',
    'ContactAddressNotReusable',
    'ContactAddressUnsupported',
    'ContactAddressDuplicate',
    'ContactLimit',
    'ContactNotFound',
    'ContactsRateLimited',
    'PlaintextSecretRefused',
  ])('has a translated sentence of its own for %s', (code) => {
    const { text, name } = contactRefusal(refusal(code));
    expect(text).not.toContain('wallet-api');
    // The caps are wallet-api's: no sentence names one.
    expect(text).not.toMatch(/\d/);
    expect((de['screens/home'] as Record<string, string>)[text]).toBeTruthy();
    expect(name).toBe(code === 'ContactNameInvalid' ? true : undefined);
  });

  it("shows wallet-api's own sentence for a code it does not know", () => {
    expect(contactRefusal(refusal('ContactNew')).text).toBe('wallet-api: ContactNew');
    expect(contactRefusal(undefined).text).toBeTruthy();
  });

  it('reads the position and the other contact where the client passes them on', () => {
    const owner = { id: 'c2', name: 'Ben' };
    expect(contactRefusal(refusal('ContactAddressDuplicate', { index: 1, contact: owner }))).toEqual({
      text: 'This address is already saved in another contact.',
      index: 1,
      owner,
    });
  });
});

describe('the address a refusal is about', () => {
  const entry = (...addresses: string[]) => ({ name: 'Anna', addresses });

  it('keeps the position wallet-api named, and a refusal that is about no address', async () => {
    await expect(
      entryRefusal(TOKEN, refusal('ContactAddressUnrecognized', { index: 1 }), entry('a', 'b')),
    ).resolves.toMatchObject({ index: 1 });
    const limit = await entryRefusal(TOKEN, refusal('ContactLimit'), entry('a'));
    expect(limit.index).toBeUndefined();
    await expect(entryRefusal(TOKEN, undefined, entry('a'))).resolves.not.toHaveProperty('index');
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('is the only new address, and unknown with several new ones', async () => {
    const wrong = refusal('ContactAddressUnrecognized');
    expect((await entryRefusal(TOKEN, wrong, entry('a'))).index).toBe(0);
    expect((await entryRefusal(TOKEN, wrong, entry('A', 'b'), contact('c1', 'Anna', 'a'))).index).toBe(1);
    expect((await entryRefusal(TOKEN, wrong, entry('a', 'b'))).index).toBeUndefined();
  });

  it('is the address entered twice', async () => {
    const twice = await entryRefusal(TOKEN, refusal('ContactAddressDuplicate'), entry('a', 'b', 'A'));
    expect(twice).toMatchObject({ index: 2 });
    expect(twice.owner).toBeUndefined();
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('is the address of another contact in the list, never of the contact itself', async () => {
    const own = contact('c1', 'Anna', 'a');
    mockRequest.mockResolvedValueOnce(book(own, contact('c2', 'Ben', 'x', 'b')));
    await expect(entryRefusal(TOKEN, refusal('ContactAddressDuplicate'), entry('a', 'c', 'B'), own)).resolves.toEqual({
      text: 'This address is already saved in another contact.',
      index: 2,
      owner: { id: 'c2', name: 'Ben' },
    });
    // The list does not show it, or cannot be read: the only new address stays marked, without a contact.
    mockRequest.mockResolvedValueOnce(book(own)).mockRejectedValueOnce(new Error('offline'));
    for (let turn = 0; turn < 2; turn += 1) {
      const answer = await entryRefusal(TOKEN, refusal('ContactAddressDuplicate'), entry('a', 'b'), own);
      expect(answer).toEqual({ text: 'This address is entered twice or already saved.', index: 1 });
    }
  });
});

it.each([
  [true, true],
  [false, false],
  ['false', false],
  ['true', false],
  [1, false],
  [{}, false],
  [null, false],
  [undefined, false],
])('an address with usable %p can be paid: %p', (usable, paid) => {
  const [address] = contact('c1', 'Anna', 'a').addresses;
  expect(contactUsable({ ...address, usable: usable as boolean })).toBe(paid);
});

it('puts a contact into the list in the order of wallet-api, once, and changes no other one', () => {
  const list = book(contact('c2', 'anna', 'a'), contact('c4', 'Ben', 'b'), contact('c6', 'Élodie', 'e'));
  const order = (saved: Contact) => withContact(list, saved).contacts.map(({ id }) => id);
  expect(order(contact('c5', 'Clara', 'c'))).toEqual(['c2', 'c4', 'c5', 'c6']);
  expect(order(contact('c5', 'Zoe', 'z'))).toEqual(['c2', 'c4', 'c6', 'c5']);
  // The same name without regard to case: the id decides.
  expect(order(contact('c1', 'ANNA', 'x'))).toEqual(['c1', 'c2', 'c4', 'c6']);
  expect(order(contact('c3', 'ANNA', 'x'))).toEqual(['c2', 'c3', 'c4', 'c6']);
  // A changed contact takes the place of the old one, or that of its new name.
  const changed = contact('c4', 'Ben', 'new');
  expect(withContact(list, changed)).toEqual({ ...list, contacts: [list.contacts[0], changed, list.contacts[2]] });
  expect(order(contact('c4', 'Zoe', 'b'))).toEqual(['c2', 'c6', 'c4']);
  expect(list.contacts).toHaveLength(3);
});

it('finds the contact of an address letter by letter and normalises nothing', () => {
  const ben = contact('c2', 'Ben', 'x', 'bc1q');
  const contacts = [contact('c1', 'Anna', 'a'), ben];
  expect(contactOf(contacts, 'bc1q')).toBe(ben);
  for (const other of ['BC1Q', ' bc1q', 'bitcoin:bc1q', 'bc1', '']) expect(contactOf(contacts, other)).toBeUndefined();
  expect(contactOf([], 'bc1q')).toBeUndefined();
});

describe('the version of a change', () => {
  it('goes with the changed fields when wallet-api answered one, and as no key at all when it did not', async () => {
    mockRequest.mockResolvedValue({ id: 'c1' });
    await updateContact(TOKEN, 'c1', { addresses: ['bc1q'] }, 'v1');
    expect(mockRequest.mock.calls.at(-1)?.[1].data).toStrictEqual({ addresses: [{ address: 'bc1q' }], version: 'v1' });
    await updateContact(TOKEN, 'c1', { name: 'Anne' }, 'v2');
    expect(mockRequest.mock.calls.at(-1)?.[1].data).toStrictEqual({ name: 'Anne', version: 'v2' });
    // A wallet-api that does not know the field refuses it as an unknown one: nothing of it is sent.
    await updateContact(TOKEN, 'c1', { name: 'Anne' }, undefined);
    expect(mockRequest.mock.calls.at(-1)?.[1].data).toStrictEqual({ name: 'Anne' });
    // A new contact has none.
    await createContact(TOKEN, { name: 'Anna', addresses: ['bc1q'] }, false);
    expect(mockRequest.mock.calls.at(-1)?.[1].data).toStrictEqual({ name: 'Anna', addresses: [{ address: 'bc1q' }] });
  });

  it('tells the refusal of a contact that was changed elsewhere, which leaves the list in doubt', async () => {
    const changed = refusal('ContactChanged', {}, 409);
    expect(contactChanged(changed)).toBe(true);
    expect(contactListStale(changed)).toBe(true);
    expect(contactRefusal(changed)).toEqual({ text: CONTACT_CHANGED });
    expect(await entryRefusal(TOKEN, changed, { name: 'Anna', addresses: ['a', 'b'] })).toEqual({
      text: CONTACT_CHANGED,
    });
    expect(CONTACT_CHANGED).toBe(
      'This contact was changed on another device. Nothing was saved. Check it and save again.',
    );
    expect((de['screens/home'] as Record<string, string>)[CONTACT_CHANGED]).toMatch(/anderen Gerät/);
    for (const other of [refusal('ContactNotFound', {}, 404), new Error('offline'), undefined, null]) {
      expect(contactChanged(other)).toBe(false);
    }
  });
});

it.each<[unknown, boolean]>([
  [Object.assign(new Error('Network error'), { statusCode: 0 }), true],
  [refusal('InternalServerError', {}, 500), true],
  [refusal('BadGateway', {}, 502), true],
  [refusal('ContactsRateLimited', {}, 429), true],
  [refusal('SessionInvalid', {}, 401), false],
  [refusal('WalletFeatureDisabled', {}, 403), false],
  [refusal('BadRequest'), false],
  [new Error('no status'), false],
  [undefined, false],
  [null, false],
])('a failed reading of the list %p passes: %p', (error, passes) => {
  expect(contactReadingPasses(error)).toBe(passes);
});

it('keeps the chosen contact in memory for its own session only, until it is forgotten', () => {
  const anna = { name: 'Anna', address: 'bc1q' };
  expect(chosenContact(TOKEN)).toBeUndefined();
  chooseContact(TOKEN, anna);
  expect(chosenContact(TOKEN)).toBe(anna);
  expect(chosenContact('other')).toBeUndefined();
  expect(chosenContact(undefined)).toBeUndefined();
  forgetChosenContact();
  expect(chosenContact(TOKEN)).toBeUndefined();
  expect(CONTACT_GONE).toBe('This contact no longer exists.');
});
